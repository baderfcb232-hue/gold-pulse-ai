// Offline gold research. Compare exits on the same frozen V13 signal stream.
// No brokerage, publishing or model-provider credentials are used.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseExport} from './chart-replay.mjs';
import {account,windows} from './gold-v12.mjs';
import {scenarios,timeline,fills} from './gold-v13.mjs';
import {standard} from './gold-open-policy.mjs';

const round=x=>Number(x.toFixed(4));
export function metrics(tape,start,end,contract=standard,balance=2000,limits={}){
 const {summary,accepted}=account(tape,start,end,contract,balance,{...limits,capInitial:true});
 let run=0,longest=0;
 for(const z of accepted){
  run=z.delta<0?run+1:0;
  longest=Math.max(longest,run);
 }
 const months=Object.values(summary.monthly).sort((a,b)=>b-a);
 const topTwo=months.slice(0,2).reduce((a,x)=>a+Math.max(0,x),0);
 return {...summary,longestLossRun:longest,withoutTwoBestUSD:round(summary.usd-topTwo),
  worstMonthUSD:Math.min(0,...months),activeMonths:months.length};
}
export function comparisons(regular,fixed,start,end,contract=standard,balance=2000){
 const run=(tape,rule={})=>metrics(tape,start,end,contract,balance,rule);
 if(regular.length!==fixed.length||regular.some((z,i)=>z.t!==fixed[i].t||
      z.dir!==fixed[i].dir||z.source!==fixed[i].source||z.d!==fixed[i].d))
  throw Error('ENTRY_STREAM_MISMATCH');
 // Exploratory attribution by entry source, selected before inspecting the
 // current trade's outcome. Recompute eligibility on the combined ledger.
 const fixedOpen=regular.map((z,i)=>z.source==='OPEN'?fixed[i]:z);
 const fixedDay=regular.map((z,i)=>z.source==='INTRADAY'?fixed[i]:z);
 return {v13:run(regular),one:run(regular,{oneIntraday:true}),
   second:run(regular,{secondAfterWin:true}),fixed:run(fixed),
   fixedOne:run(fixed,{oneIntraday:true}),fixedSecond:run(fixed,{secondAfterWin:true}),
   fixedOpen:run(fixedOpen),fixedDay:run(fixedDay),
   fixedOpenSecond:run(fixedOpen,{secondAfterWin:true}),
   fixedDaySecond:run(fixedDay,{secondAfterWin:true})};
}
// Sensitivity only: subtract a single month's realised P&L on each side.
// This does not refit the model, compound a different path or estimate future odds.
export function robustness({v13, fixedOpenSecond:candidate}){
 const months=new Set([...Object.keys(v13.monthly),...Object.keys(candidate.monthly)]);
 const deltas=[...months].map(k=>(candidate.monthly[k]||0)-(v13.monthly[k]||0));
 const delta=candidate.usd-v13.usd;
 return {deltaUSD:round(delta),monthsWithActivity:deltas.length,
  leadsAfterExclusion:deltas.filter(x=>delta-x>0).length,
  minDeltaUSD:deltas.length?round(delta-Math.max(...deltas)):null,
  maxDeltaUSD:deltas.length?round(delta-Math.min(...deltas)):null};
}
// First complete broker day after the policy was fixed. Do not reclassify
// the 14 December observations made during development as forward results.
export const cutoff=Date.UTC(2026,11,15)/1000;
export function evaluate(rows,mode='historical'){
 if(!['historical','forward'].includes(mode))throw Error('INVALID_MODE');
 const forward=mode==='forward',data=forward?rows:rows.filter(b=>b.time<windows.full[1]);
 const start=forward?cutoff:windows.full[0],end=data.at(-1)?.time+300;
 if(!(end>(forward?start:windows.test[0])+7500))throw Error('NO_NEW_COMPLETE_WINDOW');
 const cache=new Map(),studies={},sensitivity={};
 for(const [key,scenario] of Object.entries(scenarios)){
  const m=scenario.model;
  if(!cache.has(m))cache.set(m,timeline(data,m));
  const signals=cache.get(m);
  const a=fills(data,signals,scenario),b=fills(data,signals,scenario,false);
  const study=studies[key]={};
  for(const phase of forward?['forward']:['full','dev','test']){
   const [from,to]=forward?[cutoff,Infinity]:windows[phase];
   study[phase]=comparisons(a,b,from,Math.min(to,end));
  }
  if(key==='base'){
   sensitivity.smaller=comparisons(a,b,start,end,standard,1800);
   sensitivity.larger=comparisons(a,b,start,end,standard,2200);
   sensitivity.fractional=comparisons(a,b,start,end,{contract:100,min:.001,step:.001});
  }
 }
 const checks=Object.fromEntries(Object.entries(studies.base).map(([k,v])=>[k,robustness(v)]));
 return {executionAllowed:false,mode,start,end,rows:data.length,studies,sensitivity,checks};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [path,mode]=process.argv.slice(2);
 const raw=readFileSync(path);
 const result=evaluate(parseExport(raw.toString('utf8'),0),mode);
 console.log(JSON.stringify({sha256:createHash('sha256').update(raw).digest('hex'),...result},null,2));
}
