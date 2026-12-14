import test from 'node:test';
import assert from 'node:assert/strict';
import {review,timeline,scenarios,compare,fills,verify} from './gold-v13.mjs';
import {account} from './gold-v12.mjs';

const D=86400;
const slot={t:100*D+5400,h:5400,opening:true,spread:.18,relative:1,d:4,spreadRef:.18,
 trend5:1,trend20:1,x:[1],follow:1,pullback:0};
const model={midnight:100*D,1:[.4],[-1]:[-.4],slots:new Map([[9000,{n:30,1:4,[-1]:-4}]])};
const event=(t,source='INTRADAY',d=4,r=1)=>({t,source,d,spread:.18,fill:1,hold:7200,end:t+600,dir:1,
 why:source==='OPEN'?'ALIGNED_5_20':'CONTINUATION',result:{r,mae:Math.min(r,-.1),why:'time'}});
test('open belongs exclusively to the original trend rule; no fallback on conflict',()=>{
 assert.deepEqual(review(slot,model),{side:1,source:'OPEN',reason:'ALIGNED_5_20',executionAllowed:false});
 assert.equal(review({...slot,trend20:-1},model).side,0);
 assert.equal(review({...slot,opening:false},model).side,0);
 assert.equal(review({...slot,spread:1},model).side,0);
});
test('later slots require calibrated time, eligible spread and directional confirmation',()=>{
 const q={...slot,opening:false,h:9000,t:100*D+9000};
 assert.equal(review(q,model).side,1);assert.equal(review(q,model).source,'INTRADAY');
 assert.equal(review(q,{}).side,0);assert.equal(review({...q,follow:-1},model).side,0);
 assert.equal(review({...q,t:q.t+300},model).side,0);
 assert.equal(review({...q,spread:.26},model,1.5).side,0);
 assert.equal(review({...q,x:[NaN]},model).side,0);
});
test('single portfolio protects against overlap; a size rejection does not consume a daily opportunity',()=>{
 const a=compare([event(100,'OPEN'),event(300),event(800,'INTRADAY',11),event(1100),event(2400),event(D+100)],0,2*D);
 assert.equal(a.v12.n,1);assert.equal(a.v13.n,4);assert.equal(a.cappedOnce.n,3);
 assert.equal(a.cappedOnce.skipped,1);assert.equal(a.cappedOnce.openTrades,1);assert.equal(a.cappedOnce.intradayTrades,2);
 assert.equal(a.once.n,3);
});
test('cap locks gains out of sizing and still reduces the risk budget during a drawdown',()=>{
 const opts={capInitial:true};
 for(const r of [1,-1]){
  const log=account([event(100,'OPEN',4,r),event(1000)],0,D,null,2000,opts);
  assert.equal(log.accepted[1].delta,Math.min(2000,2000+8*r)*.004);
 }
 assert.throws(()=>account([],0,D,null,0),/INVALID_INITIAL_BALANCE/);
});
test('one-bar delay uses the new spread, does not change the direction, and cannot skip gaps',()=>{
 const rows=Array.from({length:28},(_,i)=>({time:D+i*300,open:2000,low:1999,high:2001,close:2000,spread:i===1?.3:.18}));
 const signal={index:0,t:D+300,dir:1,d:4};
 const z=fills(rows,[signal],scenarios.oneBarLate)[0];
 assert.equal(z.spread,.3);assert.equal(z.dir,1);assert.equal(z.end,signal.t+7500);
 assert.throws(()=>fills(rows,[signal,signal],scenarios.base),/DUPLICATE/);
 rows.splice(1,1);
 assert.equal(fills(rows,[signal],scenarios.oneBarLate)[0].result,null);
});
test('decisions are unchanged when later candles are appended and reused history cannot pass forward cutoff',()=>{
 const rows=[];
 for(let j=1;j<=75;j++){
  for(let i=0;i<270;i++){
   const p=2000+5*j+i*.02;
   rows.push({time:j*D+3600+300*i,open:p,high:p+1,low:p-1,close:p+.01,spread:.12});
  }
 }
 const prefix=rows.slice(0,65*270),seen=timeline(prefix);
 assert.ok(seen.length>10);
 assert.deepEqual(seen,timeline(rows).filter(z=>z.t<=prefix.at(-1).time+300));
 assert.throws(()=>verify(rows,{forward:true}),/INSUFFICIENT_NEW_DATA/);
});
