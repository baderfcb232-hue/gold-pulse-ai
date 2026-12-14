// Offline only. Keep the original time-of-day model, exit and budget.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseExport} from './chart-replay.mjs';
import {account,makeClock} from './gold-v12.mjs';
import {scenarios,timeline} from './gold-v13.mjs';
import {cutoff,metrics} from './gold-v14.mjs';
import {differences,months} from './gold-v15.mjs';
import {coverage,replay} from './gold-v16-two-years.mjs';
import {historicalSHA,tapes} from './gold-v17.mjs';
import {dailyLossFraction,maxMinimumUSD} from './gold-research-size.mjs';
import {standard,quality} from './gold-open-policy.mjs';

const meanRange=a=>a.reduce((sum,b)=>sum+(b.high-b.low),0)/a.length;
const cost=(d,spread,m)=>standard.contract*standard.min*(d*(1+.05*m)+.2*m*spread);

// Use the signal-time cost model, never the later execution spread or fill.
// An otherwise impossible signal gets one new decision, not a second order.
export function reconsider(rows,z,q,m){
 if(q?.t!==z.t||q.d!==z.d||![-1,1].includes(z.dir)||quality(q,m)!=='OK')
  throw Error('BAD_SIGNAL_CONTEXT');
 if(cost(q.d,q.spread,m)<=maxMinimumUSD+1e-10)return z;
 const i=z.index,block=rows.slice(i+1,i+7);
 if(block.length!==6||block.some((b,j)=>b.time!==z.t+j*300||!(b.spread>0)))return null;
 const original=rows[i].close,last=block[5];
 if(block.some(b=>z.dir===1?b.low<=original-z.d:b.high>=original+z.d))return null;
 // Reuse the original slot's historical volatility floor. Never clip the
 // stop to fit a budget. Require a fresh impulse and no large chase.
 const ref=meanRange(rows.slice(i-5,i+1))/q.relative;
 const vol=meanRange(block),d=Math.ceil(200*Math.max(vol,.75*ref))/100;
 if(!(d<z.d)||quality({...q,d,relative:vol/ref,spread:last.spread},m)!=='OK')return null;
 const move=z.dir*(last.close-original);
 if(!(move>.2*d&&move<=d)||cost(d,last.spread,m)>maxMinimumUSD)return null;
 return {...z,index:i+6,t:z.t+1800,d,why:'RECHECK_'+z.why};
}
export function windowsFor(rows){
 const observe=makeClock(),slots=new Map();
 for(let i=6;i<rows.length;i++){
  const q=observe(rows,i);
  if(q)slots.set(i,q);
 }
 return slots;
}
// Keep a high-volatility bar group only if the signed displacement
// in the trade direction covers at least a third of the summed ranges.
export function directional(rows,z){
 const block=rows.slice(z.index-5,z.index+1);
 if(block.length!==6||block.some((b,i)=>b.time!==z.t-(6-i)*300))return false;
 const path=block.reduce((n,b)=>n+(b.high-b.low),0);
 const move=z.dir*(block[5].close-block[0].open);
 return path>0&&3*move>=path;
}
export function variants(rows,signals,slots,m){
 const out={v17:signals,quiet:[],recheck:[],combined:[],directional:[],quietOpen:[],quietDay:[]};
 for(const z of signals){
  const q=slots.get(z.index);
  const next=reconsider(rows,z,q,m);
  if(q.relative<=1.5)out.quiet.push(z);
  if(q.relative<=1.5||z.source!=='OPEN')out.quietOpen.push(z);
  if(q.relative<=1.5||z.source!=='INTRADAY')out.quietDay.push(z);
  if(q.relative<=1.5||directional(rows,z))out.directional.push(z);
  if(next)out.recheck.push(next);
  if(next&&(next!==z||q.relative<=1.5))out.combined.push(next);
 }
 return out;
}
// No inherited positions. Prior rows provide features and causal training
// only. A decision needs its whole two-hour path before being scored.
export function fresh(tape,end){
 const limits={capInitial:true,secondAfterWin:true,minimumLotOnly:true,dailyLossFraction};
 const summary=metrics(tape,cutoff,end,standard,2000,limits);
 const {accepted}=account(tape,cutoff,end,standard,2000,limits);
 const ledger=accepted.map(z=>({signal:new Date(z.t*1000).toISOString().slice(0,16),
  reason:z.why,netUSD:+z.delta.toFixed(6)}));
 return {summary,ledger};
}
export function study(rows,sets,scenario,includeLedger=false,forward=false){
 const results={},delta={};
 for(const [key,signals] of Object.entries(sets)){
  const tape=tapes(rows,signals,scenario).v17;
  results[key]=forward?fresh(tape,rows.at(-1).time+300):replay(tape,true,true,dailyLossFraction);
 }
 const pairs=r=>r.ledger.map(x=>({t:Date.parse(x.signal+'Z')/1000,delta:x.netUSD}));
 const ref=results.v17;
 for(const [key,r] of Object.entries(results)){
  if(key==='v17')continue;
  const rechecked=r.ledger.filter(x=>x.reason.startsWith('RECHECK_'));
  delta[key]={...differences(pairs(ref),pairs(r)),months:months(ref.summary,r.summary),
   rechecked:rechecked.length,recheckedWins:rechecked.filter(x=>x.netUSD>0).length,
   recheckedUSD:Number(rechecked.reduce((a,b)=>a+b.netUSD,0).toFixed(6))};
 }
 if(!includeLedger)for(const x of Object.values(results))delete x.ledger;
 return {results,delta};
}
export function run(raw,mode='historical'){
 if(!['historical','forward'].includes(mode))throw Error('UNKNOWN_MODE');
 const forward=mode==='forward';
 const sha256=createHash('sha256').update(raw).digest('hex');
 if(!forward&&sha256!==historicalSHA)throw Error('DIFFERENT_V16_EXPORT');
 const rows=parseExport(raw.toString('utf8'),0);
 if(forward&&(!(rows.at(-1)?.time+300>cutoff+7500)||rows[0].time>cutoff-180*86400))
  throw Error('NEED_NEW_BARS_AND_HISTORY');
 const {data,...info}=forward?{data:rows,from:cutoff,end:rows.at(-1).time+300}:coverage(rows);
 const slots=windowsFor(data),cache=new Map(),studies={};
 for(const [key,s] of Object.entries(scenarios)){
  if(!cache.has(s.model))cache.set(s.model,variants(data,timeline(data,s.model),slots,s.model));
  studies[key]=study(data,cache.get(s.model),s,key==='base',forward);
 }
 return {executionAllowed:false,mode,sha256,maxMinimumUSD,dailyLossFraction,rows:data.length,...info,studies};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 console.log(JSON.stringify(run(readFileSync(process.argv[2]),process.argv[3]),null,2));
