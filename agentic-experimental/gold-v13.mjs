// Gold V13, research only. No provider requests, orders or MT5 connections.
// Reuse the frozen V12 features, exits, admission and portfolio accounting.
// Timestamps encode the broker's wall clock. Every slot has just one owner.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseExport} from './chart-replay.mjs';
import {windows,account,train,makeClock,exitPath,assess} from './gold-v12.mjs';
import {morning,quality,standard} from './gold-open-policy.mjs';
const DAY=86400, HOLD=7200;
export const scenarios=Object.freeze({
 base:{model:1,fill:1,delay:0},
 fillStress:{model:1,fill:1.5,delay:0},
 allStress:{model:1.5,fill:1.5,delay:0},
 oneBarLate:{model:1,fill:1,delay:1},
 lateStress:{model:1.5,fill:1.5,delay:1}
});

export function review(slot,model,cost=1){
 const none=reason=>({source:'NONE',side:0,reason,executionAllowed:false});
 const gate=quality(slot,cost);
 if(gate!=='OK')return none(gate);
 if(!Number.isSafeInteger(slot.t)||slot.t<=0||slot.t%DAY!==slot.h||
   slot.h<5400||slot.h>66600||slot.h%3600!==1800||slot.opening!==(slot.h===5400)||slot.byOpen)
  return none('INVALID_SLOT');
 if(slot.opening){
  // As in V12 openTrend, no extra intraday bet or fallback in this slot.
  const {side,reason}=morning(slot,[],cost);
  return {source:'OPEN',side,reason:side?'ALIGNED_5_20':reason,executionAllowed:false};
 }
 if(!Array.isArray(slot.x)||!slot.x.every(Number.isFinite))return none('INVALID_FEATURES');
 const a=assess(slot,model,cost);
 return {source:'INTRADAY',side:a.side,reason:a.reason,executionAllowed:false};
}

// Refit at the start of the trading day. Outcomes are built only when their
// entire two-hour observation horizon has passed. Same-day labels stay out.
export function timeline(rows,m=1){
 const clock=makeClock();
 let pending=[],past=[],date=-1,model=null;
 const decisions=[];
 for(let i=6;i<rows.length;i++){
  const q=clock(rows,i);
  if(!q||quality(q,m)!=='OK')continue;
  const midnight=q.t-q.h;
  if(date!==midnight){
   date=midnight;
   past=past.filter(z=>z.end>=date-180*DAY);
   const keep=[];
   for(const prior of pending){
    const {index,d,end,h,x}=prior;
    if(end>=date){keep.push(prior);continue;}
    if(end<date-180*DAY||index+24>=i)continue;
    const a=exitPath(rows,index,1,d,m),b=exitPath(rows,index,-1,d,m);
    if(a&&b)past.push({x,h,end,1:a.r,[-1]:b.r});
   }
   pending=keep;
   model=train(past,date);
  }
  const decision=review(q,model,m);
  if(decision.side)decisions.push({index:i,t:q.t,dir:decision.side,d:q.d,source:decision.source,why:decision.reason});
  pending.push({index:i,d:q.d,end:q.t+HOLD,x:q.x,h:q.h});
 }
 return decisions;
}

export function fills(rows,decisions,{fill,delay},trail=true,target=2,protect=false){
 if(![0,1].includes(delay)||!Number.isFinite(fill)||fill<1)throw Error('INVALID_EXECUTION_SCENARIO');
 let last=0;
 return decisions.map(z=>{
  if(z.t<=last||rows[z.index]?.time+300!==z.t)throw Error('DUPLICATE_OR_UNORDERED');
  last=z.t;
  const i=z.index+delay;
  const intact=rows[i]?.time===z.t-300+delay*300;
  // In a latency shock use the last known spread immediately before the
  // delayed open, with the original direction and stop distance still frozen.
  const spread=intact&&rows[i].spread>0?rows[i].spread:rows[z.index].spread;
  const result=intact?exitPath(rows,i,z.dir,z.d,fill,trail,target,protect):null;
  const hold=HOLD+300*delay;
  return {...z,result,spread,hold,fill,end:result?rows[result.exit].time+300:z.t+hold};
 });
}
export function compare(tape,start,end,balance=2000,contract=standard){
 const run=(entries,limits)=>{
  const {summary,accepted}=account(entries,start,end,contract,balance,limits);
  const open=accepted.filter(z=>z.why==='ALIGNED_5_20');
  const openProfit=open.reduce((s,z)=>s+z.delta,0);
  return {...summary,openTrades:open.length,openProfit:+openProfit.toFixed(4),
    intradayTrades:accepted.length-open.length,intradayProfit:+(summary.usd-openProfit).toFixed(4)};
 };
 return {v12:run(tape.filter(z=>z.source==='OPEN')),v13:run(tape),
  capped:run(tape,{capInitial:true}),once:run(tape,{oneIntraday:true}),
  cappedOnce:run(tape,{capInitial:true,oneIntraday:true})};
}
export function verify(rows,{forward=false}={}){
 const data=forward?rows:rows.filter(z=>z.time<windows.full[1]);
 const limit=data.at(-1)?.time+300;
 if(!(limit>(forward?windows.forward:windows.test)[0]+HOLD))throw Error('INSUFFICIENT_NEW_DATA');
 const phases=forward?['forward']:['dev','test','full'];
 const result={executionAllowed:false,rows:data.length,throughExclusive:limit,forward,studies:{}};
 const cached=new Map();
 for(const [name,scenario] of Object.entries(scenarios)){
  const m=scenario.model;
  if(!cached.has(m))cached.set(m,timeline(data,m));
  const tape=fills(data,cached.get(m),scenario);
  const study=result.studies[name]={};
  for(const phase of phases){
   const [start,stop]=windows[phase];
   study[phase]=compare(tape,start,Math.min(stop,limit));
  }
  if(name==='base'){
   const start=forward?windows.forward[0]:windows.full[0];
   result.sensitivity={smaller:compare(tape,start,limit,1800),larger:compare(tape,start,limit,2200),
    fractional:compare(tape,start,limit,2000,{contract:100,step:.001,min:.001})};
  }
 }
 return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [file,phase='historical']=process.argv.slice(2);
 if(!['historical','forward'].includes(phase))throw Error('INVALID_PHASE');
 const raw=readFileSync(file);
 console.log(JSON.stringify({sha256:createHash('sha256').update(raw).digest('hex'),
  ...verify(parseExport(raw.toString('utf8'),0),{forward:phase==='forward'})},null,2));
}
