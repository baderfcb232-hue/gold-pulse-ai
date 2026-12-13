import test from 'node:test';
import assert from 'node:assert/strict';
import {paperOutcome,createProfitabilityStore} from './ai-profitability.mjs';
const base={entryBid:100,entryAsk:101,exitBid:103,exitAsk:104,riskDistance:4};
test('paper returns use executable sides and explicit assumed friction',()=>{
 const o=paperOutcome({...base,stance:'BUY_WATCH'});
 assert.ok(Math.abs(o.netR-.4)<1e-10);assert.ok(Math.abs(o.sellR+1.1)<1e-10);
 assert.equal(paperOutcome({...base,stance:'WAIT'}).netR,null);
 assert.ok(paperOutcome({...base,stance:'SELL_WATCH'}).netR<0);
 assert.throws(()=>paperOutcome({...base,stance:'BUY_WATCH',riskDistance:0}),/INVALID_PAPER_OUTCOME/);
});
test('invalid live or stale quote cannot reach journal',async()=>{
 const store=createProfitabilityStore({query:async()=>{throw Error('unexpected query')},clock:()=>1800000000});
 assert.equal((await store.save({broker:{accountType:'REAL'}})).inserted,false);
 assert.deepEqual(await store.observe({accountType:'REAL'}),{scored:0,expired:0});
});

import {createPaperAnchors} from './ai-profitability.mjs';
const at=1800000000;
const quote=(timestamp=at-8)=>({timestamp,symbol:'BTCUSD',accountType:'DEMO',executionEnabled:false,accountLogin:321,
 brokerSymbol:'BTCUSD.m',brokerServer:'Fixture-Demo',environment:'EXPERIMENTAL_NABD_AGENTIC',bid:100,ask:100.1,candlesM5:[{time:at-300}]});
const input={symbol:'BTCUSD',plan:{stance:'WAIT',confidence:.6,timeHorizonMinutes:30},features:{M5:{atr14:1}},
 closedBarTime:at-300,broker:quote()};
test('stale initial quote never prices paper entry, first subsequent matching quote is final',()=>{
 let t=at;const captured=[];
 const a=createPaperAnchors({clock:()=>t,submit:(x,done)=>{captured.push(x);done({inserted:true});}});
 a.start(input);a.observe(quote(at-1));
 assert.equal(captured.length,0);t+=3;a.observe(quote(t));a.observe(quote(t));a.start(input);
 assert.equal(captured.length,1);assert.equal(captured[0].broker.timestamp,at+3);
 assert.equal(a.report().counts.SAVED,1);assert.equal(a.report().executionAllowed,false);
 assert.ok(!JSON.stringify(a.report()).includes('321'));
});
test('paper evaluation drops late, cross-account, live and changed-bar ticks without repricing',()=>{
 for(const change of [{accountLogin:322},{accountType:'LIVE'},{candlesM5:[{time:at}]},{delay:16}]){
  let t=at,n=0;
  const a=createPaperAnchors({clock:()=>t,submit:()=>n++});
  a.start(input);t+=change.delay||1;a.observe({...quote(t),...change});a.observe(quote(t));
  assert.equal(n,0);assert.deepEqual(a.report().awaiting,[]);
 }
});
test('first eligible paper snapshot with excessive spread cannot be replaced by a cheaper one',()=>{
 let t=at,n=0;
 const a=createPaperAnchors({clock:()=>t,submit:(x,done)=>{n++;done({inserted:false,reason:'PAPER_SPREAD_LIMIT'});}});
 a.start(input);t++;a.observe({...quote(t),ask:110});t++;a.observe(quote(t));
 assert.equal(n,1);assert.equal(a.report().counts.PAPER_SPREAD_LIMIT,1);
});
