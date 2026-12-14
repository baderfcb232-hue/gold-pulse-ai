import test from 'node:test';
import assert from 'node:assert/strict';
import {exitPath} from './gold-v12.mjs';
import {scenarios} from './gold-v13.mjs';
import {build} from './gold-v16.mjs';
import {profitFloor,tapes,compare,twoYears} from './gold-v17.mjs';

// Deliberately synthetic, no broker history needed.
const strong={stop:-1,open:0,worst:-.25,best:1.25,close:1.125};
test('quarter lock requires a directional close at >=1R in the upper quartile',()=>{
 assert.equal(profitFloor(strong),.25);
 for(const patch of [{close:.99},{open:1.125},{best:1.49,worst:.5,open:.6},{best:1.5}])
  assert.equal(profitFloor({...strong,...patch}),.5);
 assert.equal(profitFloor({...strong,best:.99,close:.9}),-1);
 assert.throws(()=>profitFloor({...strong,close:NaN}),/INVALID_PROTECTION_BAR/);
 assert.throws(()=>profitFloor({...strong,close:2}),/INVALID_PROTECTION_BAR/);
});
test('weakening close tightens a quarter lock and stronger stops are never reversed',()=>{
 const later={stop:.25,open:1.2,worst:.8,best:1.25,close:.9};
 assert.equal(profitFloor(later),.5);
 assert.equal(profitFloor({...later,close:1}),.25);
 assert.equal(profitFloor({...strong,stop:.5}),.5);
 assert.equal(profitFloor({...strong,stop:1.1}),1.1);
});
const signal={index:5,t:1800,d:4,dir:1,source:'OPEN',why:'ALIGNED_5_20'};
function sample(){
 const rows=Array.from({length:34},(_,i)=>({time:i*300,open:100,high:101,low:99,close:100,spread:.25}));
 rows[6]={...rows[6],high:105.25,low:99.25,close:104.75};
 rows[7]={...rows[7],open:104.75,low:101.75,high:106.25,close:106};
 rows[8]={...rows[8],open:106,low:105,high:113,close:112.25};
 return rows;
}
const mirror=rows=>rows.map(b=>({...b,open:200-b.open,close:200-b.close,low:200-b.high,high:200-b.low}));
const simulate=(rows,dir=1,policy=profitFloor)=>exitPath(rows,5,dir,4,1,false,3,policy);
test('synthetic retracement can survive the new floor for both buys and sells',()=>{
 for(const dir of [1,-1]){
  const rows=dir===1?sample():mirror(sample());
  const candidate=simulate(rows,dir);
  assert.equal(candidate.exit,8);
  assert.equal(candidate.why,'target');
  assert.equal(candidate.r,2.9375);
  assert.equal(simulate(rows,dir,true).r,.4375);
 }
});
test('a reversal can give back profit, including a worse next-open gap',()=>{
 const rows=sample();
 rows[7].low=101;
 assert.equal(simulate(rows).r,.1875);
 assert.equal(simulate(rows,1,true).r,.4375);
 Object.assign(rows[7],{open:99,low:98});
 assert.equal(simulate(rows).r,-.375);
 assert.equal(simulate(mirror(rows),-1).r,-.375);
});
test('initial stop wins ambiguity and the rule cannot change the trigger candle',()=>{
 const rows=sample();
 Object.assign(rows[6],{low:95,high:115});
 assert.equal(simulate(rows,1,()=>{throw Error('premature')}).why,'stop');
 assert.throws(()=>simulate(sample(),1,()=>NaN),/INVALID_NEXT_STOP/);
 assert.equal(simulate(sample().slice(0,7)),null);
});
test('frozen references reproduce both V16 policies and lagged fills on synthetic inputs',()=>{
 for(const scenario of Object.values(scenarios))for(const source of ['OPEN','INTRADAY']){
  const rows=sample(),signals=[{...signal,source}];
  const baseline=build(rows,signals,scenario),study=tapes(rows,signals,scenario);
  for(const name of ['reclaimBoth','reclaim'])assert.deepEqual(study[name],baseline[name]);
  for(const key of ['d','dir','t','fill','spread','hold'])
   assert.equal(study.v17[0][key],baseline.reclaimBoth[0][key]);
 }
});
test('a failed break still requires confirmation, missing paths do not become wins',()=>{
 const rows=sample();
 rows[5].high=102;
 rows[6].close=101;
 assert.equal(tapes(rows,[signal],scenarios.base).v17.length,0);
 rows[6].close=104.75;
 const z=tapes(rows.slice(0,7),[signal],scenarios.base).v17[0];
 assert.equal(z.index,6);
 assert.equal(z.result,null);
});
test('small synthetic comparison carries cost and sizing and detects absent data',()=>{
 const offset=Date.UTC(2025,1,3)/1000;
 const rows=sample().map(b=>({...b,time:b.time+offset}));
 const output=compare(tapes(rows,[{...signal,t:offset+1800}],scenarios.base));
 assert.equal(output.results.v17.meanWinUSD,11.75);
 assert.equal(output.results.v17.meanLossUSD,null);
 assert.equal(output.vs.reclaimBoth.netUSD,10);
 assert.equal(output.vs.reclaimBoth.complete,true);
 assert.equal(output.results.v17.ledger,undefined);
 const empty=compare(tapes([],[],scenarios.base));
 assert.equal(empty.vs.reclaim.complete,false);
 assert.equal(empty.vs.reclaim.winChangePoints,null);
 assert.throws(()=>twoYears(Buffer.from('wrong export')),/DIFFERENT_V16_EXPORT/);
});
