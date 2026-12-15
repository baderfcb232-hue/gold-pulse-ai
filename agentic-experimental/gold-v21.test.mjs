import test from 'node:test';
import assert from 'node:assert/strict';
import {scenarios} from './gold-v13.mjs';
import {portfolios,entriesFor} from './gold-v20.mjs';
import {protection,simulate,review,evaluate,run} from './gold-v21.mjs';

const weak={open:.375,best:.5,worst:.125,close:.25,stop:-1};
const guard=()=>protection('v21',false);
test('failed move requires an adverse close above the lock and a quarter R pullback',()=>{
 assert.equal(guard()(weak),.15);
 for(const patch of [{close:.15},{open:.25},{best:.499},{close:.251}])
  assert.equal(guard()({...weak,...patch}),-1);
 assert.equal(guard()({...weak,stop:.25}),.5);
 assert.equal(guard()({...weak,best:1}),.5);
});
test('confirmation includes current close, is sticky, and cannot leak between trades',()=>{
 const g=guard();
 assert.equal(g({...weak,open:.625,best:.75,close:.5}),-1);
 assert.equal(g(weak),-1);
 assert.equal(guard()(weak),.15);
});
test('peak carries across candles, and new lock hands off to V20 on candle 12',()=>{
 const g=guard(),start={...weak,open:.125};
 for(let i=0;i<10;i++)assert.equal(g(start),-1);
 assert.equal(g({...weak,best:.375}),.15);
 assert.equal(g({...weak,stop:.15}),.2);
});
test('late fill retains aging protection only',()=>{
 const g=protection('v21',true);
 for(let i=0;i<11;i++)assert.equal(g(weak),-1);
 assert.equal(g(weak),.2);
 assert.equal(protection('allFills',true)(weak),.15);
});
const signal={t:1800,index:5,d:4,dir:1,source:'OPEN'};
function sample(dir){
 const a=Array.from({length:34},(_,i)=>({time:i*300,open:100,close:100,high:101,low:99,spread:.25}));
 Object.assign(a[6],{high:102.25,close:101.75});
 Object.assign(a[7],{open:101.75,high:101.875,low:100,close:101.25});
 Object.assign(a[8],{open:101.25,low:100,high:101.75});
 return dir===1?a:a.map(x=>({...x,open:200-x.open,close:200-x.close,high:200-x.low,low:200-x.high}));
}
test('new lock acts next bar for both directions and respects gaps and costs',()=>{
 for(const dir of [1,-1]){
  const rows=sample(dir);
  const trade=()=>simulate(rows,[{z:{...signal,dir},delay:0}],1,'v21').tape[0].result;
  const x=trade();
  assert.equal(x.exit,8);
  assert.equal(x.why,'protected');
  assert.ok(Math.abs(x.r-.0875)<1e-8);
  rows[8].open=100;
  assert.equal(trade().r,-.125);
 }
});
test('active stop has priority and the exit candle cannot count as a previous peak',()=>{
 const a=sample(1);
 Object.assign(a[6],{high:115,low:95});
 const x=simulate(a,[{z:signal,delay:0}],1,'v21');
 assert.equal(x.tape[0].result.why,'stop');
 assert.equal([...x.traces.values()][0].peak,null);
});
test('V20 and late V21 reproduce the original replay, including the entry filter for latency',()=>{
 const a=sample(1);
 for(const s of [scenarios.base,scenarios.oneBarLate]){
  const ref=portfolios(a,[signal],s).aging;
  const o=[{z:signal,delay:s.delay}];
  assert.deepEqual(simulate(a,o,s.fill,'v20').tape,ref);
  if(s.delay)assert.deepEqual(simulate(a,o,s.fill,'v21').tape,ref);
 }
 a[6].low=95;
 assert.equal(entriesFor(a,[signal],scenarios.oneBarLate).length,0);
 assert.equal(evaluate(a,[signal],scenarios.oneBarLate).detail.changes.length,0);
});
test('review separates new and absent trades from zero pnl',()=>{
 const a=[{signal:'a',netUSD:0},{signal:'b',netUSD:-1}];
 const b=[{signal:'b',netUSD:.1},{signal:'c',netUSD:2}];
 const t=new Map(['a','b','c'].map(k=>[k,{entry:k,peak:.5,highestClose:.4}]));
 const out=review(a,b,t);
 assert.deepEqual(out.stats,{losses:1,touched:1,confirmed:0});
 assert.deepEqual(out.changes.map(x=>[x.beforeUSD,x.afterUSD]),[[0,null],[-1,.1],[null,2]]);
});
test('reject invalid options, altered history and live mode',()=>{
 assert.throws(()=>protection('unknown',false),/INVALID_POLICY/);
 assert.throws(()=>protection('v21',1),/INVALID_POLICY/);
 assert.throws(()=>run(Buffer.from('')),/DIFFERENT_EXPORT/);
 assert.throws(()=>run(Buffer.from(''),'live'),/UNKNOWN_MODE/);
});
