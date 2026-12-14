import test from 'node:test';
import assert from 'node:assert/strict';
import {scenarios} from './gold-v13.mjs';
import {tapes} from './gold-v17.mjs';
import {latencyReview,context,simulate,prepare,evaluate,patientFloor,adjustedFloor,bucket,run} from './gold-v19.mjs';
const s=scenarios.oneBarLate;
const z={index:5,t:1800,dir:1,d:4,source:'OPEN',why:'ALIGNED_5_20'};
function sample(){
 return Array.from({length:35},(_,i)=>({time:300*i,open:100,low:99,high:101,close:100,spread:.2}));
}
const mirror=a=>a.map(x=>({...x,open:200-x.open,high:200-x.low,low:200-x.high,close:200-x.close}));
test('no future fields needed for an on-time order or a delayed entry quote',()=>{
 const rows=sample();
 assert.equal(latencyReview(rows.slice(0,6),z,scenarios.base),'ON_TIME');
 assert.equal(latencyReview(rows.slice(0,7),z,s),'NO_QUOTE');
 rows[7]={open:100,time:2100};
 assert.equal(latencyReview(rows.slice(0,8),z,s),'VALID');
 assert.throws(()=>latencyReview(rows,z,{...s,delay:2}),/BAD_DECISION/);
});
test('the adverse touch takes priority, and protection and chase are distinct',()=>{
 for(const dir of [1,-1]){
  const a=sample(),status=()=>latencyReview(dir===1?a:mirror(a),{...z,dir},s);
  assert.equal(status(),'VALID');
  a[7].open=101.25;
  assert.equal(status(),'CHASE');
  a[6].high=105;
  assert.equal(status(),'PROTECTION_PASSED');
  a[6].low=96;
  assert.equal(status(),'STOP_PASSED');
 }
});
test('spread, gaps, and reversal are checked before the delayed fill',()=>{
 const a=sample();
 a[6].spread=.5;
 assert.equal(latencyReview(a,z,s),'SPREAD');
 a[6].spread=.2;
 a[7].open=96;
 assert.equal(latencyReview(a,z,s),'STOP_PASSED');
 a[7].open=98;
 a[6].low=97;a[6].close=98;
 assert.equal(context(a,z,s,'VALID').broken,true);
 a[6].time++;
 assert.equal(latencyReview(a,z,s),'NO_QUOTE');
});
test('protection options hold until their threshold and preserve stronger stops',()=>{
 assert.equal(patientFloor({best:1.499,stop:-1}),-1);
 assert.equal(patientFloor({best:1.5,stop:-1}),.5);
 assert.equal(patientFloor({best:1.5,stop:.9}),.9);
 assert.equal(adjustedFloor(.25)({best:.75,stop:-1}),.25);
 assert.throws(()=>adjustedFloor(.6),/INVALID_CREDIT/);
});
test('confirmed entries use the new confirmation timestamp, not the original delay bar',()=>{
 const a=sample();
 a[5].high=102;a[6].high=104;a[6].close=103;
 const sets=prepare(a,[z],new Map([[5,{t:z.t,d:4,relative:1}]]),1);
 assert.equal(sets.quiet[0].t,2100);
 assert.equal(sets.quiet[0].index,6);
 assert.equal(latencyReview(a,sets.quiet[0],s),'VALID');
});
test('unchanged entries reproduce V17 for either session across all execution conditions',()=>{
 for(const scenario of Object.values(scenarios))for(const source of ['OPEN','INTRADAY']){
  const a=sample(),signals=[{...z,source}];
  const result=simulate(a,signals,scenario);
  assert.deepEqual(result,tapes(a,signals,scenario).v17);
  if(!scenario.delay)for(const k of ['patient','standardTrail','early'])
   assert.deepEqual(simulate(a,signals,scenario,k),result);
  assert.throws(()=>simulate(a,[z,z],scenario),/DUPLICATE/);
 }
});
test('late trail keeps initial risk, still takes the initial stop after a reversal',()=>{
 const a=sample();
 Object.assign(a[7],{high:105,close:104.8});
 Object.assign(a[8],{open:104.8,high:105,low:95});
 const old=simulate(a,[z],s)[0],trial=simulate(a,[z],s,'standardTrail')[0];
 assert.equal(old.result.why,'protected');
 assert.equal(trial.result.why,'stop');
 for(const k of ['d','fill','spread','t','hold'])assert.equal(old[k],trial[k]);
});
test('delayed daytime entries still trail after 1.5R',()=>{
 const a=sample();
 Object.assign(a[7],{high:107,close:106});
 Object.assign(a[8],{open:106,high:107,low:95});
 const trial=simulate(a,[{...z,source:'INTRADAY'}],s,'standardTrail')[0];
 assert.equal(trial.result.why,'protected');
});
test('the four delay schedules partition signals, and data checks fail closed',()=>{
 const a=sample();
 const runs=[0,1,2,3].map(i=>simulate(a,[z],{...s,delay:t=>Number(bucket(t)===i)})[0]);
 assert.equal(runs.filter(r=>r.hold===7500).length,1);
 assert.equal(runs.filter(r=>r.hold===7200).length,3);
 const empty=evaluate(a,{all:[],quiet:[]},s);
 assert.equal(empty.results.standardTrail.summary.win,null);
 assert.throws(()=>run(Buffer.from('')),/DIFFERENT_EXPORT/);
 assert.throws(()=>run(Buffer.from(''),'live'),/UNKNOWN_MODE/);
});
test('opening gap beyond the planned protection trigger is caught without reading the future',()=>{
 const a=sample().slice(0,7);
 a.push({time:2100,open:105});
 assert.equal(latencyReview(a,z,s),'PROTECTION_PASSED');
});
