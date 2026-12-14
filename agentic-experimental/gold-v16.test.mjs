import test from 'node:test';
import assert from 'node:assert/strict';
import {exitPath} from './gold-v12.mjs';
import {scenarios} from './gold-v13.mjs';
import {cutoff} from './gold-v14.mjs';
import {checks,reclaim,build,analyse,evaluate} from './gold-v16.mjs';

const signal={index:5,t:1800,d:4,dir:1,source:'OPEN',why:'ALIGNED_5_20'};
function bars(){
 const values=Array.from({length:34},(_,i)=>({time:i*300,open:100,low:99,high:101,close:100,spread:.2}));
 Object.assign(values[5],{high:102,close:101});
 Object.assign(values[6],{high:104,close:103});
 return values;
}
function mirror(rows){
 return rows.map(b=>({...b,open:200-b.open,close:200-b.close,low:200-b.high,high:200-b.low}));
}

test('failed break needs a strict close through the wick, mirrored for shorts',()=>{
 for(const dir of [1,-1]){
  const s={...signal,dir},rows=dir===1?bars():mirror(bars());
  assert.equal(checks(rows,s).noFailedBreak,false);
  assert.equal(reclaim(rows.slice(0,6),s),null);
  assert.deepEqual(reclaim(rows,s),{...s,index:6,t:2100});
  rows[6].close=100+dir*2;
  assert.equal(reclaim(rows,s),null);
  rows[5].close=100+dir*1.5;
  assert.equal(reclaim(rows.slice(0,6),s),s);
 }
});
test('gaps or poor confirmation spread do not authorize a retry',()=>{
 for(const patch of [{time:2100},{spread:.21},{spread:0},{close:NaN}]){
  const rows=bars();
  Object.assign(rows[6],patch);
  assert.equal(reclaim(rows,signal),null);
 }
 const rows=bars();
 rows[2].time++;
 assert.throws(()=>checks(rows,signal),/MISSING_SIGNAL_BARS/);
 assert.throws(()=>checks(rows,{...signal,dir:0}),/INVALID_DECISION/);
});
test('execution comes after confirmation and latency does not affect qualification',()=>{
 const rows=bars();
 Object.assign(rows[7],{open:103,high:120,low:103});
 const normal=build(rows,[signal],scenarios.base);
 assert.equal(normal.noFailedBreak.length,0);
 assert.equal(normal.reclaim[0].result.exit,7);
 assert.equal(normal.reclaim[0].result.why,'target');
 const late=build(rows,[signal],scenarios.oneBarLate);
 assert.equal(late.reclaim[0].index,6);
 assert.equal(late.reclaim[0].result.exit,31);
 assert.equal(late.reclaim[0].result.why,'time');
});
test('floor triggers on the next bar, pays costs and respects worse gap prices',()=>{
 for(const dir of [1,-1]){
  for(const gap of [false,true]){
   const rows=bars();
   Object.assign(rows[1],{high:105,low:98,close:104});
   Object.assign(rows[2],{open:gap?99:104,low:98,high:105});
   const z=exitPath(dir===1?rows:mirror(rows),0,dir,4,1,false,3,true);
   assert.equal(z.exit,2);
   assert.equal(z.why,'protected');
   assert.ok(Math.abs(z.r-(gap?-.36:.44))<1e-8);
  }
 }
});
test('profit floor cannot loosen trailing protection or supersede initial stop',()=>{
 const rows=bars();
 Object.assign(rows[1],{high:108.2,low:98,close:108});
 Object.assign(rows[2],{open:108,low:103,high:109});
 const run=()=>exitPath(rows,0,1,4,1,true,3,true);
 assert.ok(Math.abs(run().r-.94)<1e-8);
 rows[1].low=95;
 assert.equal(run().why,'stop');
});
test('protection can be scoped to only one entry source',()=>{
 const rows=bars();
 rows[5].high=101;
 Object.assign(rows[6],{high:105,low:99,close:104});
 Object.assign(rows[7],{open:104,high:105,low:100});
 for(const source of ['OPEN','INTRADAY']){
  const t=build(rows,[{...signal,source}],scenarios.base);
  const out=analyse(t,0,86400);
  assert.equal(out.reclaimBoth.wins,1);
  assert.equal(out.v15.wins,0);
  assert.equal(out.reclaimOpen.wins,Number(source==='OPEN'));
  assert.equal(out.reclaimDay.wins,Number(source==='INTRADAY'));
 }
});
test('empty tape preserves all comparison groups and never reports a hit rate',()=>{
 const out=analyse(build([],[],scenarios.base),0,86400);
 assert.equal(Object.keys(out).length,18);
 for(const v of Object.values(out))assert.equal(v.win,null);
});
test('no historical export is treated as forward evidence',()=>{
 assert.throws(()=>evaluate([{time:cutoff-300}],'forward'),/NO_NEW_COMPLETE_WINDOW/);
 assert.throws(()=>evaluate([{time:cutoff+86400}],'forward'),/INSUFFICIENT_HISTORY/);
 assert.throws(()=>evaluate([],'other'),/INVALID_MODE/);
});
