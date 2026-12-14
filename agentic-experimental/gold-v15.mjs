// Offline comparison on broker-clock M5 bars. No transport or order APIs.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseExport} from './chart-replay.mjs';
import {account,windows} from './gold-v12.mjs';
import {scenarios,timeline,fills} from './gold-v13.mjs';
import {metrics,cutoff} from './gold-v14.mjs';
import {standard} from './gold-open-policy.mjs';

const round=n=>Number(n.toFixed(4));
// PULLBACK is assigned at decision time, before fill. It already requires
// aligned 5/20-session trends and an acceptable directional model forecast.
export function retry({intradayCount,priorWon,why}){
 return intradayCount===1 && (why==='PULLBACK'||(priorWon===true&&why==='CONTINUATION'));
}
const rules={
 v14:{secondAfterWin:true},
 retry:{allowReentry:retry},
 two:{allowReentry:({intradayCount})=>intradayCount===1},
 pullbackOnly:{allowReentry:({intradayCount,why})=>intradayCount===1&&why==='PULLBACK'}
};
export function differences(reference,candidate){
 const map=a=>new Map(a.map(z=>[z.t,z.delta]));
 const old=map(reference),next=map(candidate);
 const days=new Map();
 let added=0,dropped=0,wins=0,extra=0,removed=0,sharedDelta=0;
 for(const t of new Set([...old.keys(),...next.keys()])){
  const delta=(next.get(t)??0)-(old.get(t)??0);
  const day=Math.floor(t/86400);
  days.set(day,(days.get(day)??0)+delta);
  if(!old.has(t)){added++;extra+=delta;if(delta>0)wins++;}
  else if(!next.has(t)){dropped++;removed-=delta;}
  else sharedDelta+=delta;
 }
 const changes=[...days.values()].filter(x=>Math.abs(x)>1e-8);
 const diff=extra-removed+sharedDelta;
 return {added,wins,dropped,addedUSD:round(extra),droppedUSD:round(removed),
  sharedDeltaUSD:round(sharedDelta),netUSD:round(diff),changedDays:changes.length,
  withoutBestDayUSD:round(diff-Math.max(0,...changes))};
}
// Subtract the largest incremental months, not the largest absolute profits.
// Both series stay on their original balance path. No inference of future odds.
export function months(base,candidate){
 const keys=new Set([...Object.keys(base.monthly),...Object.keys(candidate.monthly)]);
 const deltas=[...keys].map(k=>round((candidate.monthly[k]??0)-(base.monthly[k]??0)));
 const improvements=deltas.filter(x=>x>0).sort((a,b)=>b-a);
 const delta=candidate.usd-base.usd;
 return {active:keys.size,ahead:improvements.length,behind:deltas.filter(x=>x<0).length,
  withoutBestUSD:round(delta-(improvements[0]??0)),
  withoutBestTwoUSD:round(delta-(improvements[0]??0)-(improvements[1]??0))};
}
export function compare(a,b,start,end,contract=standard,balance=2000){
 if(a.length!==b.length||a.some((z,i)=>z.t!==b[i].t||z.dir!==b[i].dir||
    z.source!==b[i].source||z.d!==b[i].d||z.why!==b[i].why))throw Error('ENTRY_STREAM_MISMATCH');
 const mixed=a.map((z,i)=>z.source==='OPEN'?b[i]:z);
 const out={v13:metrics(a,start,end,contract,balance)};
 for(const [key,rule] of Object.entries(rules))out[key]=metrics(mixed,start,end,contract,balance,rule);
 const accepted=rule=>account(mixed,start,end,contract,balance,{...rule,capInitial:true}).accepted;
 out.retryChange=differences(accepted(rules.v14),accepted(rules.retry));
 return out;
}
// Compare exit distances on the same V14 entry policy. An earlier exit
// may free a slot, so replay each portfolio rather than swapping P&L.
export function targetStudy(rows,signals,scenario){
 const normal=fills(rows,signals,scenario),fixed=fills(rows,signals,scenario,false);
 const closer=fills(rows,signals,scenario,false,1.3);
 const farFixed=fills(rows,signals,scenario,false,3);
 const farTrail=fills(rows,signals,scenario,true,3);
 const blend=(opening,intraday)=>normal.map((z,i)=>z.source==='OPEN'?opening[i]:intraday[i]);
 const original=blend(fixed,normal);
 const variants={nearBoth:closer,nearOpen:blend(closer,normal),nearDay:blend(fixed,closer),
  farBoth:blend(farFixed,farTrail),farOpen:blend(farFixed,normal),farDay:blend(fixed,farTrail)};
 return (start,end,contract=standard,balance=2000)=>{
  const out=compare(normal,fixed,start,end,contract,balance);
  const run=tape=>metrics(tape,start,end,contract,balance,rules.v14);
  const accepted=tape=>account(tape,start,end,contract,balance,{...rules.v14,capInitial:true}).accepted;
  const ref=accepted(original);
  out.targetChanges={};
  for(const [k,tape] of Object.entries(variants)){
   out[k]=run(tape);
   out.targetChanges[k]={...differences(ref,accepted(tape)),months:months(out.v14,out[k])};
  }
  return out;
 };
}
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
  const signals=cache.get(m);
  const run=targetStudy(data,signals,scenario);
  const study=studies[name]={};
  for(const phase of forward?['forward']:['full','dev','test']){
   const [from,to]=forward?[start,end]:windows[phase];
   study[phase]=run(from,Math.min(to,end));
  }
  if(name==='base'){
   sensitivity.smaller=run(start,end,standard,1800);
   sensitivity.fractional=run(start,end,{contract:100,min:.001,step:.001});
  }
 }
 return {executionAllowed:false,mode,start,end,rows:data.length,studies,sensitivity};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [path,mode]=process.argv.slice(2),raw=readFileSync(path);
 const result=evaluate(parseExport(raw.toString('utf8'),0),mode);
 console.log(JSON.stringify({sha256:createHash('sha256').update(raw).digest('hex'),...result},null,2));
}
