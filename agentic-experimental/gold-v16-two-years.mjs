// Fixed 730-day cold-start replay. Reuse V16 exactly, including its warmup.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseExport} from './chart-replay.mjs';
import {account,windows} from './gold-v12.mjs';
import {timeline,scenarios} from './gold-v13.mjs';
import {metrics} from './gold-v14.mjs';
import {build} from './gold-v16.mjs';
import {standard} from './gold-open-policy.mjs';

const day=86400, start=Date.UTC(2024,10,24)/1000, split=start+365*day, end=start+730*day;
const stamp=t=>new Date(t*1000).toISOString().slice(0,16);
const rounded=x=>Number(x.toFixed(6));
export function coverage(rows){
 const data=rows.filter(z=>z.time>=start&&z.time<end);
 if(data[0]?.time!==start+day+3600||data.at(-1)?.time!==end-300)
  throw Error('UNEXPECTED_EXPORT_BOUNDARIES');
 const sessions=new Set(data.map(x=>Math.floor(x.time/day)));
 const absentWeekdays=[];
 for(let t=start;t<end;t+=day){
  if(!sessions.has(t/day)&&![0,6].includes(new Date(t*1000).getUTCDay()))absentWeekdays.push(stamp(t).slice(0,10));
 }
 return {data,sessions:sessions.size,absentWeekdays};
}
export function replay(tape,includeLedger=false,minimumLotOnly=false,dailyLossFraction=.02){
 const limits={capInitial:true,secondAfterWin:true,minimumLotOnly,dailyLossFraction};
 const {accepted}=account(tape,start,end,standard,2000,limits);
 const summary=metrics(tape,start,end,standard,2000,limits);
 const years=[[],[]],ledger=[];
 let balance=2000;
 const map=new Map(tape.map(z=>[z.t,z]));
 for(const x of accepted){
  const z=map.get(x.t);
  balance+=x.delta;
  const record={signal:stamp(x.t),side:x.dir===1?'BUY':'SELL',source:z.source,
   reason:x.why,exit:x.exit,netUSD:rounded(x.delta),balanceUSD:rounded(balance)};
  years[Number(x.t>=split)].push(record);
  if(includeLedger)ledger.push(record);
 }
 const firstEnd=years[0].at(-1)?.balanceUSD??2000;
 const annual=years.map((a,i)=>{
  const opening=i?firstEnd:2000,closing=a.at(-1)?.balanceUSD??opening;
  return {opening,closing,trades:a.length,wins:a.filter(x=>x.netUSD>0).length,
   netUSD:rounded(closing-opening),returnPct:rounded(100*(closing/opening-1))};
 });
 return {summary,first:accepted.length?stamp(accepted[0].t):null,last:accepted.length?stamp(accepted.at(-1).t):null,
  endingUSD:rounded(balance),annual,...(includeLedger?{ledger}:{})};
}
export function run(rows){
 const {data,...info}=coverage(rows);
 const models=new Map(),studies={},control={};
 for(const [key,scenario] of Object.entries(scenarios)){
  if(!models.has(scenario.model))models.set(scenario.model,timeline(data,scenario.model));
  const tapes=build(data,models.get(scenario.model),scenario);
  studies[key]={};control[key]={};
  for(const name of ['v15','reclaimBoth','reclaim']){
   studies[key][name]=replay(tapes[name],key==='base');
   control[key][name]=metrics(tapes[name],...windows.full,standard,2000,{secondAfterWin:true});
  }
 }
 return {executionAllowed:false,start:stamp(start),split:stamp(split),endExclusive:stamp(end),
  firstBar:stamp(data[0].time),lastBar:stamp(data.at(-1).time),rows:data.length,...info,studies,control};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const raw=readFileSync(process.argv[2]);
 const result=run(parseExport(raw.toString('utf8'),0));
 console.log(JSON.stringify({sha256:createHash('sha256').update(raw).digest('hex'),...result},null,2));
}
