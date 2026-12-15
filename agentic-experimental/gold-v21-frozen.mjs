// Read-only, paired ledger evidence. Broker clock encoded as ISO wall time.
export const start=Date.UTC(2026,11,16)/1000;
const usd=micro=>micro/1e6;
const micro=n=>Math.round(n*1e6);
const valid=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(x)&&
 Number.isFinite(Date.parse(x+'Z'))&&new Date(x+'Z').toISOString().slice(0,16)===x&&Date.parse(x+'Z')%300000===0;
function parse(raw,header){
 const [h,...rows]=raw.trim().split(/\r?\n/);
 if(h!==header)throw Error('HEADER_MISMATCH');
 return rows.map(line=>{
  const fields=line.split(',');
  if(fields.length!==header.split(',').length)throw Error('INVALID_RECORD');
  return fields;
 });
}
function ledger(raw){
 let balance=2000e6;
 return parse(raw,'signal,side,source,reason,exit,netUSD,balanceUSD').map(([signal,side,source,reason,exit,pnl,total])=>{
  if(!pnl||!total||!['BUY','SELL'].includes(side)||!['OPEN','INTRADAY'].includes(source))throw Error('BAD_TRADE');
  balance+=micro(Number(pnl));
  if(balance!==micro(Number(total)))throw Error('BALANCE_MISMATCH');
  return {signal,side,source,reason,exit,netUSD:Number(pnl)};
 });
}
function index(rows){
 const map=new Map();
 let last='';
 for(const x of rows){
  if(!valid(x.signal)||x.signal<=last||!Number.isSafeInteger(micro(x.netUSD))||
     typeof x.netUSD!=='number')throw Error('INVALID_OR_UNORDERED_TRADE');
  last=x.signal;map.set(last,x);
 }
 return map;
}
function summary(rows){
 let wins=0,gains=0,losses=0,run=0,longest=0,tiny=0;
 for(const x of rows){
  const amount=micro(x.netUSD);
  if(amount>0){wins++;gains+=amount;if(amount<=1e6)tiny++;}
  if(amount<0)losses-=amount;
  run=amount<0?run+1:0;
  longest=Math.max(longest,run);
 }
 return {n:rows.length,wins,win:rows.length?100*wins/rows.length:null,tiny,
  net:usd(gains-losses),pf:losses?gains/losses:null,longest};
}
export function compare(control,candidate){
 const a=index(control),b=index(candidate),days=new Map(),months=new Map();
 let common=0,shared=0,recovered=0,lost=0,extra=0,removed=0;
 const changes=[];
 for(const signal of [...new Set([...a.keys(),...b.keys()])].sort()){
  const x=a.get(signal),y=b.get(signal);
  const p=micro(x?.netUSD??0),q=micro(y?.netUSD??0),delta=q-p;
  if(x&&y){
   if(x.side!==y.side||x.source!==y.source||x.reason!==y.reason)throw Error('ENTRY_MISMATCH');
   common++;shared+=delta;
   if(p<=0&&q>0)recovered++;
   if(q<=0&&p>0)lost++;
  }else if(y)extra+=q;else removed+=p;
  if(!x||!y||p!==q||x.exit!==y.exit)changes.push([signal,x?.netUSD??null,y?.netUSD??null,usd(delta)]);
  const d=signal.slice(0,10),m=signal.slice(0,7);
  days.set(d,(days.get(d)??0)+delta);
  months.set(m,(months.get(m)??0)+delta);
 }
 const net=shared+extra-removed;
 const monthValues=[...months.values()];
 const withoutBestDay=usd(net-Math.max(0,...days.values()));
 return {v20:summary(control),v21:summary(candidate),common,recovered,lost,
  sharedUSD:usd(shared),additionalUSD:usd(extra),removedUSD:usd(removed),netUSD:usd(net),
  withoutBestDay,withoutBestMonth:usd(net-Math.max(0,...monthValues)),
  ahead:monthValues.filter(z=>z>0).length,behind:monthValues.filter(z=>z<0).length,
  active:months.size,changes};
}
export function verifyHistory(before,after,diff){
 const r=compare(ledger(before),ledger(after));
 const expected=parse(diff,'signal,entry,beforeUSD,afterUSD,deltaUSD').map(([s,e,a,b,d])=>{
  if(s!==e||!d)throw Error('BAD_CHANGE');
  return [s,a===''?null:Number(a),b===''?null:Number(b),Number(d)];
 });
 if(JSON.stringify(r.changes)!==JSON.stringify(expected)||r.common!==288||
    r.v20.net!==455.387||r.v21.net!==473.3855||r.v21.wins!==186||
    r.v20.wins!==177||r.v21.n!==290||r.v20.n!==288)throw Error('EVIDENCE_MISMATCH');
 return {status:'HISTORICAL_ONLY',executionAllowed:false,...r};
}
// Explicit broker-clock cutoff. Drop the current open candle and all later rows.
export function eligibleRows(rows,asOf){
 if(!valid(asOf))throw Error('EXPECTED_BROKER_M5_TIME');
 const until=Date.parse(asOf+'Z')/1000;
 const data=rows.filter(x=>x.time+300<=until);
 if(!data.length||data.at(-1).time+300<start+7500)throw Error('NO_NEW_COMPLETED_WINDOW');
 if(data[0].time>start-180*86400)throw Error('SHORT_WARMUP');
 for(let i=1;i<data.length;i++){
  const a=data[i-1].time,b=data[i].time;
  if(b<=a||b-a>4*86400)throw Error('DISCONTINUOUS_EXPORT');
  if(b>=start&&Math.floor(a/86400)===Math.floor(b/86400)&&b-a!==300)
   throw Error('INTRADAY_GAP');
 }
 return data;
}
export function verdict(report,stress,missing){
 if(missing)return 'INCOMPLETE';
 if(!report.v20.n||!report.v21.n||!stress.v20.n||!stress.v21.n)return 'NO_COMPARABLE_TRADES';
 if(report.v21.win<=report.v20.win||report.netUSD<=0||report.sharedUSD<=0||
   report.withoutBestDay<=0||report.withoutBestMonth<=0||stress.netUSD<=0)
  return 'ADVANTAGE_NOT_ROBUST';
 return 'RESEARCH_REVIEW_ONLY';
}

import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const sourceCommit='b2726d167d195447051055d5c76b3933425a4762';
const pins={
 "chart-replay.mjs": "e414fad782f8b0d4434bd51c2f532532d31e7d91",
 "chart-review.mjs": "5d54240e27073bff46a73607cf8a6ca417193a52",
 "desk-v11.mjs": "aeb78c1612c3cdde1c01b72213315f1291234d48",
 "gold-open-policy.mjs": "912208f5524f4014e16689316a8e2657ac37f5e0",
 "gold-research-size.mjs": "13046a3f70f963bc1e6b4d064f440dba7481609a",
 "gold-v12.mjs": "305ccb5c6f80e6b5e6174620f59bdc7126ee9115",
 "gold-v13.mjs": "800080f087d65e302dd31bb727032db61a1a3421",
 "gold-v14.mjs": "5cca6645bce5925da4fe9675b0a7b48e58df5315",
 "gold-v15.mjs": "a0b80cb5c8722472827eaa6fb0904ff4342927f5",
 "gold-v16-two-years.mjs": "47a2ce71eadae3f8b0348fbbf73cbf605e0bee46",
 "gold-v16.mjs": "a9334818501bb6b25808c82a58ea98fc165c81ba",
 "gold-v17.mjs": "a4b215c187e25abcd325c0d1ab16c4581edb2f18",
 "gold-v18.mjs": "61ae58a00800795113b92ddb5922275aa05bd515",
 "gold-v19.mjs": "30131927110c7d463f40fb58582372483285257e",
 "gold-v20-aging.csv": "05221cca7fa59c263d28db850967d962f1ac12e4",
 "gold-v20.mjs": "c8faaabc9f45f66d15b338c94fbd7caa857d12c8",
 "gold-v21-changes.csv": "4e70374bec419ba0c12855e5a03d0d04c9d4971f",
 "gold-v21-trades.csv": "a9679b45c51df1a5b81947e4d8481222fccb3527",
 "gold-v21.mjs": "39d025ae23e668407038bd4a867ac6959afae508",
 "hybrid-scheduler.mjs": "cb6f46009469efaa348a5636d04c8d85221dddab",
 "market-features.mjs": "aac19f497bb98dd1271956602d7084aca0b290d6"
};
const file=name=>readFileSync(new URL(name,import.meta.url),'utf8').replaceAll('\r\n','\n');
export function checkPins(read=file){
 for(const [name,sha] of Object.entries(pins)){
  const content=read(name);
  const id=createHash('sha1').update('blob '+Buffer.byteLength(content)+'\0').update(content).digest('hex');
  if(id!==sha)throw Error('VERSION_DRIFT '+name);
 }
 return Object.keys(pins).length;
}
export function proof(){
 const pinned=checkPins();
 const r=verifyHistory(...['gold-v20-aging.csv','gold-v21-trades.csv','gold-v21-changes.csv'].map(file));
 return {sourceCommit,pinned,...r};
}
export async function forward(raw,asOf){
 checkPins();
 const {parseExport}=await import('./chart-replay.mjs');
 const {timeline,scenarios}=await import('./gold-v13.mjs');
 const {windowsFor,fresh}=await import('./gold-v18.mjs');
 const {prepare}=await import('./gold-v19.mjs');
 const {entriesFor}=await import('./gold-v20.mjs');
 const {simulate}=await import('./gold-v21.mjs');
 const rows=eligibleRows(parseExport(raw.toString('utf8'),0),asOf);
 const end=rows.at(-1).time+300,slots=windowsFor(rows);
 const entries=prepare(rows,timeline(rows,1),slots,1).quiet.filter(x=>x.t>=start);
 const report={};
 let missing=0;
 for(const key of ['base','fillStress']){
  const s=scenarios[key],orders=entriesFor(rows,entries,s);
  const books=['v20','v21'].map(name=>{
   const {tape}=simulate(rows,orders,s.fill,name);
   return fresh(tape,end);
  });
  const [a,b]=books;
  missing+=a.summary.missing+b.summary.missing;
  report[key]={...compare(a.ledger,b.ledger),drawdownPct:[a.summary.dd,b.summary.dd]};
 }
 return {sourceCommit,executionAllowed:false,asOf,firstEligible:'2026-12-16T00:00',
  inputSHA256:createHash('sha256').update(raw).digest('hex'),
  throughExclusive:new Date(end*1000).toISOString().slice(0,16),missing,
  status:verdict(report.base,report.fillStress,missing),...report};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [command,path,asOf,...rest]=process.argv.slice(2);
 if(command==='proof'&&!path)console.log(JSON.stringify(proof(),null,2));
 else if(command==='forward'&&/^XAUUSD(\.m)?_M5_[\w.-]+\.csv$/i.test(path?.split(/[\\/]/).at(-1)??'')&&asOf&&!rest.length)
  console.log(JSON.stringify(await forward(readFileSync(path),asOf),null,2));
 else throw Error('USE proof OR forward XAUUSD.m_M5_updated.csv YYYY-MM-DDTHH:MM');
}
