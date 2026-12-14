import test from 'node:test';
import assert from 'node:assert/strict';
import {account,exitPath} from './gold-v12.mjs';
import {scenarios} from './gold-v13.mjs';
import {cutoff} from './gold-v14.mjs';
import {retry,compare,differences,months,evaluate,targetStudy} from './gold-v15.mjs';

const trade=(t,r,why='CONTINUATION')=>({t,dir:1,d:4,spread:.2,source:'INTRADAY',why,
 fill:1,hold:7200,end:t+600,result:r===null?null:{r,mae:Math.min(0,r),why:'time'}});
const ledger=tape=>account(tape,0,172800,undefined,2000,{capInitial:true,allowReentry:retry});

test('re-entry requires a known close, never overlaps, stops after two and resets daily',()=>{
 const tape=[trade(300,-1),trade(600,1,'PULLBACK'),trade(900,1),
  trade(1200,1,'PULLBACK'),trade(1800,1,'PULLBACK'),trade(86700,1),trade(87300,1)];
 assert.deepEqual(ledger(tape).accepted.map(z=>z.t),[300,1200,86700,87300]);
 assert.equal(ledger([trade(300,null),trade(900,1,'PULLBACK')]).summary.n,0);
 assert.equal(ledger([trade(300,1),trade(900,1,'UNKNOWN')]).summary.n,1);
 assert.equal(ledger([trade(300,0),trade(900,1,'PULLBACK')]).summary.n,2);
});
test('only pre-entry facts reach the re-entry rule',()=>{
 let seen;
 account([trade(300,1),trade(900,-1)],0,86400,undefined,2000,{allowReentry:x=>{seen=x;return false;}});
 assert.deepEqual(seen,{intradayCount:1,priorWon:true,why:'CONTINUATION'});
});
test('near, baseline and extended targets for buys and sells include charges',()=>{
 for(const side of [1,-1]){
  const bars=[0,1.4,2.1,3.1].map((r,i)=>({time:i*300,open:100,spread:.2,
   high:side===1?100.2+4*r:101,low:side===1?99:99.8-4*r}));
  for(const [i,target] of [1.3,2,3].entries()){
   const z=exitPath(bars,0,side,4,1,false,target);
   assert.equal(z.exit,i+1);
   assert.ok(Math.abs(z.r-(target-.06))<1e-8);
  }
  assert.deepEqual(exitPath(bars,0,side,4,1,false),exitPath(bars,0,side,4,1,false,2));
 }
});
test('ambiguous bar resolves to stop and a malformed target is rejected',()=>{
 const bars=[{spread:.2,time:0},{spread:.2,time:300,open:100,high:115,low:85}];
 for(const side of [1,-1])for(const r of [1.3,2,3])
  assert.equal(exitPath(bars,0,side,4,1,true,r).why,'stop');
 for(const target of [NaN,Infinity,-1,0])assert.throws(()=>exitPath(bars,0,1,4,1,true,target),/PATH_INPUT/);
});
test('far exit holds the opening trade through a retracement, trails a daytime trade',()=>{
 const rows=[{}, {high:109,low:99}, {high:113,low:99}].map((z,i)=>({
  time:i*300,open:100,spread:.2,...z}));
 const result=source=>targetStudy(rows,[{...trade(300,1),source,index:0}],scenarios.base)(0,86400);
 const open=result('OPEN'),day=result('INTRADAY');
 assert.equal(open.farBoth.usd,11.76);
 assert.equal(open.farOpen.usd,open.farBoth.usd);
 assert.equal(open.farDay.usd,open.v14.usd);
 assert.ok(day.farBoth.usd<day.v14.usd);
 assert.equal(day.farDay.usd,day.farBoth.usd);
 assert.equal(day.farOpen.usd,day.v14.usd);
});
test('day attribution separates added, missed, and shared fills',()=>{
 const x=differences([{t:1,delta:2},{t:2,delta:4}],[{t:2,delta:1},{t:90000,delta:6}]);
 assert.deepEqual(x,{added:1,wins:1,dropped:1,addedUSD:6,droppedUSD:2,sharedDeltaUSD:-3,
  netUSD:1,changedDays:2,withoutBestDayUSD:-5});
 assert.throws(()=>compare([trade(300,1)],[trade(600,1)],0,86400),/ENTRY_STREAM_MISMATCH/);
});
test('exclusions rank relative gains including months absent on either side',()=>{
 assert.deepEqual(months({usd:103,monthly:{a:100,b:3}},{usd:109,monthly:{a:101,c:8}}),
  {active:3,ahead:2,behind:1,withoutBestUSD:-2,withoutBestTwoUSD:-3});
});
test('forward evaluation rejects stale exports or missing history',()=>{
 assert.throws(()=>evaluate([{time:cutoff-300}],'forward'),/NO_NEW_COMPLETE_WINDOW/);
 assert.throws(()=>evaluate([{time:cutoff+86400}],'forward'),/INSUFFICIENT_HISTORY/);
 assert.throws(()=>evaluate([],'other'),/INVALID_MODE/);
});
