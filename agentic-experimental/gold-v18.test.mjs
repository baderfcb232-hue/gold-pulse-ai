import test from 'node:test';
import assert from 'node:assert/strict';
import {maxMinimumUSD,maxMinimumFraction,dailyLossFraction} from './gold-research-size.mjs';
import {reconsider,directional,variants,run,fresh} from './gold-v18.mjs';

const z={index:5,t:1800,dir:1,d:12,source:'OPEN',why:'ALIGNED_5_20'};
const q={t:1800,d:12,relative:2,spread:.2,spreadRef:.2};
function sample(){
 return Array.from({length:12},(_,i)=>({time:300*i,open:100,close:i===11?102:100,
  low:i<6?97:99,high:i<6?103:102,spread:.2}));
}
const mirror=rows=>rows.map(x=>({...x,open:200-x.open,high:200-x.low,low:200-x.high,close:200-x.close}));
test('study freezes USD 10, 0.5 percent, 5 percent and the matching export',()=>{
 assert.equal(maxMinimumUSD,10);
 assert.equal(maxMinimumFraction,.005);
 assert.equal(dailyLossFraction,.05);
 assert.throws(()=>run(Buffer.from('different data')),/DIFFERENT_V16_EXPORT/);
});
test('an affordable signal is not deferred or dependent on future bars',()=>{
 const affordable={...z,d:9};
 assert.equal(reconsider(sample().slice(0,6),affordable,{...q,d:9},1),affordable);
});
test('wide stop needs a complete new half hour and symmetric directional confirmation',()=>{
 for(const dir of [1,-1]){
  const a=dir===1?sample():mirror(sample()),s={...z,dir};
  assert.equal(reconsider(a.slice(0,11),s,q,1),null);
  const later=reconsider(a,s,q,1);
  assert.deepEqual(later,{...s,t:3600,index:11,d:6,why:'RECHECK_ALIGNED_5_20'});
  a[11].close=100;
  assert.equal(reconsider(a,s,q,1),null);
 }
});
test('no budget clipping, stale retry, spread spike or invalidated thesis',()=>{
 for(const [i,change] of [[6,{time:0}],[6,{low:88}],[11,{spread:1}],[8,{spread:0}]]){
  const rows=sample();
  Object.assign(rows[i],change);
  assert.equal(reconsider(rows,z,q,1),null);
 }
 assert.equal(reconsider(sample(),z,{...q,relative:.9},1),null);
 assert.throws(()=>reconsider(sample(),z,{...q,t:0},1),/BAD_SIGNAL_CONTEXT/);
});
test('one original slot can only generate one later opportunity',()=>{
 const result=variants(sample(),[z],new Map([[5,q]]),1);
 assert.equal(result.v17.length,1);
 assert.equal(result.quiet.length,0);
 assert.equal(result.recheck.length,1);
 assert.equal(result.recheck[0].t,3600);
 assert.equal(result.directional.length,0);
});
test('directional filter reads six completed candles with signed travel',()=>{
 const a=sample().slice(0,6).map((x,i)=>({...x,open:100+2*i,close:102+2*i,low:98+2*i,high:104+2*i}));
 assert.equal(directional(a,z),true);
 assert.equal(directional(a,{...z,dir:-1}),false);
 assert.equal(directional(mirror(a),{...z,dir:-1}),true);
 assert.equal(directional(a.slice(0,5),z),false);
 const s={...z,d:8};
 const hot=variants(a,[s],new Map([[5,{...q,d:8}]]),1);
 assert.equal(hot.directional.length,1);
 assert.equal(hot.quiet.length,0);
});
test('isolated volatility filters apply only to the designated session',()=>{
 for(const source of ['OPEN','INTRADAY']){
  const signals=[{...z,d:8,source}];
  const all=variants(sample(),signals,new Map([[5,{...q,d:8}]]),1);
  assert.equal(all.quietOpen.length,Number(source!=='OPEN'));
  assert.equal(all.quietDay.length,Number(source!=='INTRADAY'));
  assert.equal(all.v17.length,1);
  assert.equal(all.quiet.length,0);
 }
});
test('fresh replay excludes past and incomplete trades even when results are supplied',()=>{
 const start=Date.UTC(2026,11,15)/1000;
 const a=[-86400,5400,84000].map(offset=>({...z,t:start+offset,hold:7200,end:start+offset+600,
  d:4,spread:.2,fill:1,result:{r:1,mae:-.5,why:'target'}}));
 const r=fresh(a,start+86400);
 assert.equal(r.summary.n,1);
 assert.equal(r.ledger[0].signal,'2026-12-15T01:30');
 assert.equal(r.summary.usd,4);
 assert.throws(()=>run(Buffer.from(''), 'other'),/UNKNOWN_MODE/);
});
