import test from 'node:test';
import assert from 'node:assert/strict';
import {scenarios} from './gold-v13.mjs';
import {guard,intact,portfolios,audit,run} from './gold-v20.mjs';
const z={t:1800,index:5,d:4,dir:1,source:'OPEN'};
const sample=()=>Array.from({length:34},(_,i)=>({time:i*300,open:100,close:100,high:101,low:99,spread:.25}));
const mirror=a=>a.map(x=>({...x,open:200-x.open,close:200-x.close,high:200-x.low,low:200-x.high}));
const high={stop:-1,open:.4,best:.8,worst:.35,close:.7};
const fade={stop:-1,open:.65,best:.7,worst:.35,close:.45};
test('peak memory persists inside a trade but never carries into another',()=>{
 const g=guard('fade',false);
 assert.equal(g(high),-1);
 assert.equal(g(fade),.2);
 assert.equal(guard('fade',false)(fade),-1);
 assert.equal(guard('touch',false)(high),.2);
 assert.equal(guard('touch',false)({...high,close:.1,worst:0}),-1);
});
test('aging waits a full hour and never weakens a stronger lock',()=>{
 const g=guard('aging',false);
 for(let i=0;i<11;i++)assert.equal(g(fade),-1);
 assert.ok(g({...fade,close:.4})===.2);
 assert.equal(g({...fade,stop:.5}),.5);
 assert.equal(guard('touch',false)({...high,best:1.6}),.5);
 assert.throws(()=>guard('other',false),/UNKNOWN_GUARD/);
});
test('a closed 15-minute break works symmetrically without the next open',()=>{
 const a=sample().slice(0,6);
 a[5].low=98;a[5].close=98;
 assert.equal(intact(a,z),false);
 assert.equal(intact(mirror(a),{...z,dir:-1}),false);
 assert.equal(intact(a,{...z,dir:-1}),true);
 a[5].close=99;
 assert.equal(intact(a,z),true);
 a[1].time+=300;
 assert.equal(intact(a,z),false);
});
test('same-bar adverse low does not trigger new floor, next open respects gap and fees',()=>{
 for(const dir of [1,-1]){
  const a=sample();
  Object.assign(a[6],{high:103.5,low:98,close:102});
  Object.assign(a[7],{open:102,low:100,high:103});
  const fill=()=>portfolios(dir===1?a:mirror(a),[{...z,dir}],scenarios.base).touch[0];
  assert.equal(fill().result.exit,7);
  assert.equal(fill().result.why,'protected');
  assert.ok(Math.abs(fill().result.r-.1375)<1e-8);
  Object.assign(a[7],{open:99,low:98});
  assert.equal(fill().result.r,-.375);
 }
});
test('no early lock supersedes a hit of the original stop',()=>{
 const a=sample();
 Object.assign(a[6],{high:115,low:95});
 for(const x of Object.values(portfolios(a,[z],scenarios.base)))assert.equal(x[0].result.why,'stop');
});
test('delayed entries keep V19 admission checks and unchanged exposure',()=>{
 const a=sample();
 for(const tape of Object.values(portfolios(a,[z],scenarios.oneBarLate))){
  assert.equal(tape[0].hold,7500);assert.equal(tape[0].d,4);
 }
 a[6].low=95;
 for(const tape of Object.values(portfolios(a,[z],scenarios.oneBarLate)))assert.equal(tape.length,0);
});
test('new and dropped entries do not count as recovered or lost shared wins',()=>{
 const mock=deltas=>({summary:{monthly:{},usd:0},ledger:deltas.flatMap((netUSD,i)=>
  netUSD===null?[]:[{signal:'2025-01-01T0'+i+':00',netUSD}])});
 const r=audit(mock([-1,2,3,null]),mock([1,-1,null,2]));
 assert.deepEqual([r.shared,r.recovered,r.lost,r.added,r.dropped],[2,1,1,1,1]);
 assert.throws(()=>run(Buffer.from('')),/DIFFERENT_EXPORT/);
 assert.throws(()=>run(Buffer.from(''),'live'),/UNKNOWN_MODE/);
});
test('the hour starts at the fill, including a delayed fill, and applies next candle',()=>{
 for (const [delay,scenario] of [[0,scenarios.base],[1,scenarios.oneBarLate]]){
  const a=sample(),start=6+delay;
  for(let i=start+1;i<start+12;i++)Object.assign(a[i],{open:102.75,high:103,low:100,close:101.5});
  const r=portfolios(a,[z],scenario);
  assert.equal(r.aging[0].result.exit,start+12);
  assert.equal(r.aging[0].result.why,'protected');
  assert.equal(r.v19[0].result.why,'time');
  assert.deepEqual(r.filteredAging,r.aging);
 }
});
test('entry filter removes only the broken setup from each matched pair',()=>{
 const a=sample();
 Object.assign(a[5],{close:98,low:98});
 const r=portfolios(a,[z],scenarios.base);
 for(const key of ['intact','combined','filteredTouch','filteredAging'])assert.equal(r[key].length,0);
 for(const key of ['v19','fade','touch','aging'])assert.equal(r[key].length,1);
});
