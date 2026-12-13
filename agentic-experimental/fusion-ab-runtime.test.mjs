import test from 'node:test';
import assert from 'node:assert/strict';
import {createFusionRuntime} from './fusion-ab-runtime.mjs';
const result=stance=>({status:'RESEARCH_ANALYSIS_ONLY',plan:{stance,confidence:0.8}});
test('comparison is off by default and never trades',()=>{
 const x=createFusionRuntime();assert.equal(x.start({},Promise.resolve(result('WAIT'))),false);
 assert.equal(x.report().ordersCreated,0);assert.equal(x.report().enabled,false);
});
test('bounded prospective pair uses identical context minus fusion, fresh matched future quote',async()=>{
 let t=1728000000,calls=0;
 const quote=()=>({symbol:'XAUUSD',accountType:'DEMO',environment:'EXPERIMENTAL_NABD_AGENTIC',brokerServer:'JustMarkets-Demo',brokerSymbol:'XAUUSD.m',accountLogin:42,timestamp:t,bid:100,ask:101});
 const ctx={symbol:'XAUUSD',accountType:'DEMO',feedType:'MT5_DEMO_BROKER',observedAt:t,candlesVerified:true,multiTimeframeVerified:true,fusionEvidence:{version:'V2'}};
 const x=createFusionRuntime({enabled:true,clock:()=>t,maxPerDay:1,quoteProvider:quote,brains:{XAUUSD:{analyze:async c=>{calls++;assert.equal(c.fusionEvidence,undefined);return result('WAIT')}}}});
 assert.equal(x.start(ctx,Promise.resolve(result('BUY_WATCH'))),true);
 assert.equal(x.start(ctx,Promise.resolve(result('BUY_WATCH'))),false);
 await new Promise(setImmediate);
 assert.equal(x.report().paired,1);assert.equal(calls,1);
 t+=3599;x.observe({...quote(),bid:110,ask:111});assert.equal(x.report().scored,0);
 t++;x.observe({...quote(),accountLogin:43,bid:110,ask:111});assert.equal(x.report().scored,0);
 x.observe({...quote(),bid:110,ask:111});assert.equal(x.report().scored,1);
 assert.equal(x.report().markets.XAUUSD.fusion.hits,1);assert.equal(x.report().markets.XAUUSD.baseline.wait,1);
 assert.equal(x.start({...ctx,observedAt:t},Promise.resolve(result('BUY_WATCH'))),false);
 assert.equal(x.report().ordersCreated,0);
});

test('durable pair waits for a matching tick after both outputs without another model call',async()=>{
 let t=1728000000,n=0;
 const q={symbol:'BTCUSD',executionEnabled:false,accountType:'DEMO',environment:'EXPERIMENTAL_NABD_AGENTIC',
  brokerServer:'Test-Demo',brokerSymbol:'BTCUSD.m',accountLogin:45,timestamp:t,bid:100,ask:101};
 const ctx={symbol:'BTCUSD',accountType:'DEMO',feedType:'MT5_DEMO_BROKER',observedAt:t,candlesVerified:true,
  multiTimeframeVerified:true,fusionEvidence:{version:'V5'}};
 const saved=[],failed=[],events=[];
 const store={reserve:async()=>true,save:async x=>{saved.push(x);return true;},
  fail:async x=>failed.push(x),observe:async()=>({scored:0}),report:async()=>({})};
 const runtime=createFusionRuntime({enabled:true,clock:()=>t,quoteProvider:()=>q,storeProvider:()=>store,
  onEvent:(_,e)=>events.push(e),brains:{BTCUSD:{analyze:async()=>{n++;t+=6;return result('WAIT');}}}});
 runtime.start(ctx,Promise.resolve(result('SELL_WATCH')));
 await new Promise(setImmediate);
 assert.deepEqual((await runtime.durableReport()).waitingForAnchor,['BTCUSD']);
 runtime.observe(q);assert.equal(saved.length,0);
 t++;runtime.observe({...q,timestamp:t});
 await new Promise(setImmediate);
 assert.equal(n,1);assert.equal(saved.length,1);assert.equal(saved[0].observedAt,t);
 assert.equal(failed.length,0);assert.deepEqual(events,['PAIR_RECORDED']);
 assert.deepEqual((await runtime.durableReport()).waitingForAnchor,[]);
 for(const delay of [1,16]){
  t+=3600;q.timestamp=t;
  runtime.start({...ctx,observedAt:t},Promise.resolve(result('WAIT')));
  await new Promise(setImmediate);
  t+=delay;runtime.observe({...q,accountLogin:delay===1?46:45,timestamp:t});
  await new Promise(setImmediate);
 }
 assert.equal(saved.length,1);assert.equal(failed.length,2);
 assert.equal((await runtime.durableReport()).failureCountsSinceStart.PAIR_NO_FRESH_ANCHOR,2);
});
