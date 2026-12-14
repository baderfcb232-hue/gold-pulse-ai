// Research only. All entry filters use the six completed M5 bars ending
// at signal time, before the executable open and before any execution lag.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseExport} from './chart-replay.mjs';
import {account,windows} from './gold-v12.mjs';
import {scenarios,timeline,fills} from './gold-v13.mjs';
import {metrics,cutoff} from './gold-v14.mjs';
import {differences,months} from './gold-v15.mjs';
import {standard} from './gold-open-policy.mjs';

export const filters=['confirmed','noStretch','noChase','noShock','noSpike','noRejection','noFailedBreak'];
export function checks(rows,{index:i,t,d,dir}){
 if(!Number.isInteger(i)||i<5||i>=rows.length||![1,-1].includes(dir)||
  !Number.isFinite(d)||d<=0)throw Error('INVALID_DECISION');
 const bars=rows.slice(i-5,i+1);
 if(bars.some((b,j)=>b.time!==t-(6-j)*300))throw Error('MISSING_SIGNAL_BARS');
 const last=bars[5],prior=bars.slice(0,5);
 const edge=b=>dir===1?b.high:-b.low;
 const barrier=Math.max(...prior.map(edge));
 const width=last.high-last.low,body=dir*(last.close-last.open);
 const wick=edge(last)-Math.max(dir*last.close,dir*last.open);
 return {
  confirmed:body>0,
  noStretch:dir*(last.close-bars[0].open)<=d,
  noChase:body<=.5*d,
  noShock:body>=-.5*d,
  noSpike:width<=d,
  noRejection:wick<=width/2,
  noFailedBreak:!(edge(last)>barrier&&dir*last.close<=barrier)
 };
}
const limits={secondAfterWin:true};
// A failed break can be reconsidered only on the following closed candle.
// The original direction and risk distance remain frozen. A missing candle
// or a widened spread fails closed. Execution latency comes after this check.
export function reclaim(rows,signal,modelCost=1){
 if(checks(rows,signal).noFailedBreak)return signal;
 const {index:i,t,dir,d}=signal,next=rows[i+1];
 if(next?.time!==t||!(next.spread>0)||next.spread*modelCost>Math.min(.08*d,2.5)||
    next.spread>rows[i].spread)return null;
 const level=dir===1?rows[i].high:-rows[i].low;
 if(!(dir*next.close>level))return null;
 return {...signal,index:i+1,t:t+300};
}
export function build(rows,signals,scenario){
 const flags=signals.map(s=>checks(rows,s));
 const fixed=fills(rows,signals,scenario,false,3),trail=fills(rows,signals,scenario,true,3);
 const v15=fixed.map((z,i)=>z.source==='OPEN'?z:trail[i]);
 const tapes={v15};
 for(const name of filters)tapes[name]=v15.filter((_,i)=>flags[i][name]);
 const delayed=signals.map(z=>reclaim(rows,z,scenario.model)).filter(Boolean);
 const after=fills(rows,delayed,scenario,false,3),later=fills(rows,delayed,scenario,true,3);
 tapes.reclaim=after.map((z,i)=>z.source==='OPEN'?z:later[i]);
 const protectedAfter=fills(rows,delayed,scenario,false,3,true);
 const protectedLater=fills(rows,delayed,scenario,true,3,true);
 const floorOpen=fills(rows,signals,scenario,false,3,true);
 const floorDay=fills(rows,signals,scenario,true,3,true);
 for(const scope of ['Both','Open','Day']){
  const tape=v15.map((z,i)=>z.source==='OPEN'?(scope==='Day'?z:floorOpen[i]):
    (scope==='Open'?z:floorDay[i]));
  tapes['reclaim'+scope]=tapes.reclaim.map((z,i)=>z.source==='OPEN'?(scope==='Day'?z:protectedAfter[i]):
    (scope==='Open'?z:protectedLater[i]));
  tapes['protect'+scope]=tape;
  tapes['filtered'+scope]=tape.filter((_,i)=>flags[i].noFailedBreak);
 }
 return tapes;
}
export function analyse(tapes,start,end,contract=standard,balance=2000){
 const run=tape=>metrics(tape,start,end,contract,balance,limits);
 const accepted=tape=>account(tape,start,end,contract,balance,{...limits,capInitial:true}).accepted;
 const reference=accepted(tapes.v15),v15=run(tapes.v15),out={v15};
 for(const [key,tape] of Object.entries(tapes)){
  if(key==='v15')continue;
  const summary=run(tape);
  out[key]={...summary,change:differences(reference,accepted(tape)),months:months(v15,summary)};
 }
 return out;
}
// Forward observations are dated by the original signal window. No pre-cutoff
// entry can carry over from the previous day (all slots end before 19:00).
export function evaluate(rows,mode='historical'){
 if(!['historical','forward'].includes(mode))throw Error('INVALID_MODE');
 const forward=mode==='forward',data=forward?rows:rows.filter(x=>x.time<windows.full[1]);
 const start=forward?cutoff:windows.full[0],end=data.at(-1)?.time+300;
 if(!(end>(forward?start:windows.test[0])+7500))throw Error('NO_NEW_COMPLETE_WINDOW');
 if(forward&&data[0].time>cutoff-180*86400)throw Error('INSUFFICIENT_HISTORY');
 const cache=new Map(),studies={},sensitivity={};
 for(const [name,scenario] of Object.entries(scenarios)){
  const m=scenario.model;
  if(!cache.has(m))cache.set(m,timeline(data,m));
  const tapes=build(data,cache.get(m),scenario);
  const study=studies[name]={};
  for(const phase of forward?['forward']:['full','dev','test']){
   const [from,to]=forward?[start,end]:windows[phase];
   study[phase]=analyse(tapes,from,Math.min(to,end));
  }
  if(name==='base'){
   sensitivity.smaller=analyse(tapes,start,end,standard,1800);
   sensitivity.fractional=analyse(tapes,start,end,{contract:100,min:.001,step:.001});
  }
 }
 return {executionAllowed:false,mode,start,end,rows:data.length,studies,sensitivity};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [path,mode]=process.argv.slice(2),raw=readFileSync(path);
 const result=evaluate(parseExport(raw.toString('utf8'),0),mode);
 console.log(JSON.stringify({sha256:createHash('sha256').update(raw).digest('hex'),...result},null,2));
}
