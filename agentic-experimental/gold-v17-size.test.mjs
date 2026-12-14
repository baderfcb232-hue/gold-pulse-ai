import test from 'node:test';
import assert from 'node:assert/strict';
import {positionRisk,standard} from './gold-open-policy.mjs';
import {minimumOnly} from './gold-research-size.mjs';
import {compare} from './gold-v17.mjs';
import {audit} from './gold-v17-size-audit.mjs';

const size=(d,b=2000,remaining=100,m=1)=>minimumOnly(b,d,.2,m,standard,remaining);
const t=Date.UTC(2025,1,3)/1000;
const trade=(time,d,r)=>({t:time,dir:1,source:'INTRADAY',d,spread:.2,fill:1,
 hold:7200,end:time+600,result:{r,mae:Math.min(0,r),why:'time'}});
const study=(a,on=true)=>compare({v17:a,reclaim:a,reclaimBoth:a},true,on).results;

test('only fund the minimum when the ordinary budget is insufficient',()=>{
 assert.equal(positionRisk(2000,8,.2),0);
 assert.equal(size(8),8);
 assert.equal(size(9),9);
 assert.equal(size(9.5),9.5);
 assert.equal(size(4),4); // no increase on a previously affordable order
 assert.equal(size(15,1800),0);
 assert.equal(size(16,2000,40,1.5),0);
 assert.equal(size(9,2000,9),0);
 assert.equal(size(16.16,2400),0);
});
test('exact USD 17 with costs is permitted, not a cent more, and the daily remainder wins',()=>{
 assert.equal(minimumOnly(2000,16,1,1,standard,40),16);
 assert.equal(minimumOnly(2000,16,1.05,1,standard,40),0);
 assert.equal(minimumOnly(2000,16,1,1,standard,16.99),0);
 assert.equal(size(16.15),16.15);
 assert.equal(size(16.16),0);
 assert.equal(size(16.15,1999),0);
 assert.equal(size(16.16,2400),0);
});
test('newly affordable position is included only in the increased-cap simulation',()=>{
 const tape=[trade(t,16,-1)];
 assert.equal(study(tape).v17.summary.minimumLotEntries,1);
 assert.equal(study(tape,false).v17.summary.n,0);
 assert.equal(study([trade(t,16.16,-1)]).v17.summary.n,0);
});
test('USD reserve includes both charges, never upsizes a previously affordable fill',()=>{
 for(const b of [1600,1800,2000])for(const m of [1,1.5]){
  for(let i=1;i<2200;i++){
   const d=i/100,base=positionRisk(b,d,.2,m),actual=size(d,b,40,m);
   if(base){assert.equal(actual,base);continue;}
   if(actual){
    assert.equal(actual,d);
    assert.ok(d*(1+.05*m)+.04*m<=Math.min(b*.0085,17));
   }
  }
 }
});
test('original replay stays available and the higher cap covers all study arms equally',()=>{
 const a=[trade(t,9,-1),trade(t+3600,4,1)];
 for(const v of Object.values(study(a))){
  assert.equal(v.summary.minimumLotEntries,1);
  assert.equal(v.summary.n,1); // first loss blocks the second signal
  assert.equal(v.endingUSD,1991);
 }
 const old=study(a,false).v17;
 assert.equal(old.summary.skipped,1);
 assert.equal(old.endingUSD,2004);
 assert.equal(old.summary.minimumLotEntries,undefined);
});
test('an exception still respects open positions, session reset and the two entries rule',()=>{
 const a=[0,300,3600,7200,86400].map(x=>trade(t+x,9,1));
 const v=study(a).v17;
 assert.equal(v.summary.n,3);
 assert.equal(v.summary.minimumLotEntries,3);
 assert.equal(v.endingUSD,2027);
});
test('audit counts eligible signals without needing future candles or hypothetical outcomes',()=>{
 const rows=Array.from({length:6},(_,i)=>({time:t+i*300,open:100,high:101,low:99,close:100,spread:.2}));
 const signal={index:5,t:t+1800,d:9,dir:1,source:'OPEN'};
 const counts=audit(rows,[signal],[]);
 assert.equal(counts.sizeBlocked,1);
 assert.equal(counts.withinMinimumCap,1);
 assert.equal(counts.filled,0);
 assert.equal(audit(rows,[{...signal,d:17}],[]).stillTooLarge,1);
 assert.throws(()=>audit(rows,[{...signal,d:4}],[]),/LEDGER_MISMATCH/);
});

// Synthetic adverse gaps exercise daily boundaries independently of lot size.
const gap=(loss,offset=0)=>({...trade(t+offset,4,-loss/4),source:'OPEN'});
test('V17 uses 5% of opening balance, historical controls keep 2%',()=>{
 const a=[gap(40),trade(t+3600,15,1)];
 const active=compare({v17:a,reclaim:a,reclaimBoth:a},true);
 assert.equal(active.dailyLossFraction,.05);
 assert.equal(active.results.v17.summary.n,2);
 assert.equal(study(a,false).v17.summary.n,1);
});
test('USD 100 loss stops entries, next broker day resets at the lower balance',()=>{
 const a=[gap(100),trade(t+3600,4,1),gap(95,86400),trade(t+90000,4,1),trade(t+172800,4,1)];
 const v=study(a).v17;
 assert.equal(v.summary.n,3);
 assert.equal(v.endingUSD,1809);
});
test('remaining budget reserves costs for both ordinary and minimum lots',()=>{
 assert.equal(study([gap(96),trade(t+3600,4,1)]).v17.summary.n,1);
 assert.equal(study([gap(95),trade(t+3600,4,1)]).v17.summary.n,2);
 assert.equal(study([gap(85),trade(t+3600,15,1)]).v17.summary.n,1);
 assert.equal(study([gap(84),trade(t+3600,15,1)]).v17.summary.n,2);
});
