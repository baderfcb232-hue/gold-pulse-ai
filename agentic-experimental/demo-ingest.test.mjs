import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoIngest,signDemoEnvelope} from './demo-ingest.mjs';
const now=1800000000,secret='unit-test-demo-only-32-byte-secret-123456';
const bars=(duration)=>[3,2,1].map(i=>({time:now-duration*i,open:100,high:101,low:99,close:100.3}));
const snapshot={environment:'EXPERIMENTAL_NABD_AGENTIC',accountType:'DEMO',
 executionEnabled:false,symbol:'XAUUSD',brokerServer:'Independent-JustMarkets-Demo',
 timestamp:now-1,bid:100,ask:100.2,tickSize:0.01,tickValue:1,contractSize:1,
 candlesM5:bars(300),candlesM15:bars(900),candlesH1:bars(3600),candlesH4:bars(14400)};
const body=(snap=snapshot)=>JSON.stringify({source:'ISOLATED_MT5_DEMO_SENSOR',
 capturedAt:now,ordersSupported:false,symbols:{XAUUSD:snap}});
const signed=(value)=>({body:value,timestamp:String(now),signature:signDemoEnvelope(secret,now,value)});
test('valid HMAC only accepts fresh dedicated DEMO sensor data',()=>{
 const ingest=createDemoIngest({secret,clock:()=>now});
 const r=ingest.receive(signed(body()));
 assert.equal(r.status,'OBSERVED');assert.equal(r.modelCalled,false);
 assert.equal(ingest.report().markets.XAUUSD.status,'SENSOR_OBSERVED');
 assert.equal(ingest.report().allowTrading,false);
});
test('ingestion disabled without 32-byte secret',()=>{
 const ingest=createDemoIngest({clock:()=>now});
 const r=ingest.receive(signed(body()));
 assert.equal(r.code,'INGEST_DISABLED');
 assert.equal(ingest.report().authentication,'DISABLED');
});
test('rejects unsigned, tampered, stale and HTTP payloads',()=>{
 const ingest=createDemoIngest({secret,clock:()=>now});
 assert.equal(ingest.receive({...signed(body()),signature:'0'.repeat(64)}).code,'SIGNATURE_INVALID');
 assert.equal(ingest.receive({...signed(body()),secure:false}).code,'HTTPS_REQUIRED');
 assert.equal(ingest.receive({...signed(body()),timestamp:String(now-30)}).code,'REQUEST_TOO_OLD');
 assert.equal(ingest.receive({...signed(body()),body:body()+' '}).code,'SIGNATURE_INVALID');
});
test('rejects replay and LIVE account snapshots',()=>{
 const ingest=createDemoIngest({secret,clock:()=>now});
 const request=signed(body());
 assert.equal(ingest.receive(request).status,'OBSERVED');
 assert.equal(ingest.receive(request).code,'REPLAY_DETECTED');
 const live=signed(body({...snapshot,accountType:'LIVE'}));
 assert.equal(ingest.receive(live).code,'MARKET_SNAPSHOT_INVALID');
});
test('rejects out-of-order quotes and a synthetic broker impersonation',()=>{
 let time=now;
 const ingest=createDemoIngest({secret,clock:()=>time});
 assert.equal(ingest.receive(signed(body())).status,'OBSERVED');
 const earlier=signed(body({...snapshot,timestamp:now-2}));
 earlier.timestamp=String(time);
 earlier.signature=signDemoEnvelope(secret,time,earlier.body);
 assert.equal(ingest.receive(earlier).code,'OUT_OF_ORDER_BROKER_QUOTE');
 const fake=signed(body({...snapshot,brokerServer:'SYNTHETIC-Demo'}));
 fake.timestamp=String(time);
 fake.signature=signDemoEnvelope(secret,time,fake.body);
 assert.equal(ingest.receive(fake).code,'BROKER_IDENTITY_UNVERIFIED');
});

test('sensor report goes stale after ten seconds instead of claiming broker connected',()=>{
 let time=now;
 const ingest=createDemoIngest({secret,clock:()=>time});
 assert.equal(ingest.receive(signed(body())).status,'OBSERVED');
 assert.equal(ingest.report().status,'OBSERVING_ISOLATED_DEMO');
 time=now+11;
 assert.equal(ingest.report().status,'STALE_SENSOR');
 assert.equal(ingest.report().markets.XAUUSD.status,'STALE');
 assert.equal(ingest.report().allowTrading,false);
});

test('bad gold quote cannot discard independently verified Bitcoin in the same signed envelope',()=>{
 const ingest=createDemoIngest({secret,clock:()=>now});
 const data=JSON.stringify({source:'ISOLATED_MT5_DEMO_SENSOR',
  capturedAt:now,ordersSupported:false,symbols:{
   XAUUSD:{...snapshot,timestamp:now-3},
   BTCUSD:{...snapshot,symbol:'BTCUSD'}
  }});
 const r=ingest.receive(signed(data));
 assert.equal(r.status,'OBSERVED');
 assert.deepEqual(r.symbols,['BTCUSD']);
 assert.deepEqual(r.skippedSymbols,['XAUUSD']);
 assert.equal(ingest.getLatest('XAUUSD'),null);
 assert.equal(ingest.getLatest('BTCUSD').symbol,'BTCUSD');
 const status=ingest.report();
 assert.equal(status.rejected,0);
 assert.equal(status.partialMarketSkips,1);
 assert.equal(status.invalidSnapshotCounts.QUOTE_TOO_OLD,1);
 assert.deepEqual(status.lastInvalidSnapshot.reasons,['QUOTE_TOO_OLD']);
 assert.equal(status.lastInvalidSnapshot.symbol,'XAUUSD');
 assert.equal(status.lastInvalidSnapshot.at,new Date(now*1000).toISOString());
 assert.equal(status.allowTrading,false);
 assert.equal(status.brokerOrderRoutes,false);
});

test('fully invalid market payload still fails closed with diagnostic reason',()=>{
 const ingest=createDemoIngest({secret,clock:()=>now});
 const r=ingest.receive(signed(body({...snapshot,timestamp:now-3})));
 assert.equal(r.status,'REJECTED');
 assert.equal(r.code,'MARKET_SNAPSHOT_INVALID');
 assert.equal(ingest.report().accepted,0);
 assert.equal(ingest.report().rejected,1);
 assert.equal(ingest.getLatest('XAUUSD'),null);
 assert.deepEqual(ingest.report().lastInvalidSnapshot.reasons,['QUOTE_TOO_OLD']);
 assert.equal(ingest.report().rejectCounts.MARKET_SNAPSHOT_INVALID,1);
 assert.equal(ingest.report().partialMarketSkips,0);
});

test('successful observation clears lastReject but preserves last invalid snapshot evidence',()=>{
 const ingest=createDemoIngest({secret,clock:()=>now});
 assert.equal(ingest.receive(signed(body({...snapshot,timestamp:now-3}))).code,'MARKET_SNAPSHOT_INVALID');
 assert.equal(ingest.receive(signed(body())).status,'OBSERVED');
 const report=ingest.report();
 assert.equal(report.lastReject,null);
 assert.equal(report.lastInvalidSnapshot.symbol,'XAUUSD');
 assert.deepEqual(report.lastInvalidSnapshot.reasons,['QUOTE_TOO_OLD']);
 assert.equal(report.accepted,1);
 assert.equal(report.rejected,1);
});

test('stale H1 blocks only gold while independent BTC remains usable',()=>{
 const ingest=createDemoIngest({secret,clock:()=>now});
 const staleGold={...snapshot,candlesH1:bars(3600).map(c=>({...c,time:c.time-10800}))};
 const packet=JSON.stringify({source:'ISOLATED_MT5_DEMO_SENSOR',capturedAt:now,
  ordersSupported:false,symbols:{XAUUSD:staleGold,BTCUSD:{...snapshot,symbol:'BTCUSD'}}});
 const result=ingest.receive(signed(packet));
 assert.equal(result.status,'OBSERVED');
 assert.deepEqual(result.symbols,['BTCUSD']);
 assert.deepEqual(result.skippedSymbols,['XAUUSD']);
 assert.equal(ingest.getLatest('XAUUSD'),null);
 assert.equal(ingest.report().invalidSnapshotCounts.STALE_H1_CANDLES,1);
});
test('sensor does not trust fresh quote with missing or misaligned timeframe bars',()=>{
 const ingest=createDemoIngest({secret,clock:()=>now});
 const missing=ingest.receive(signed(body({...snapshot,candlesH4:null})));
 assert.equal(missing.code,'MARKET_SNAPSHOT_INVALID');
 assert.equal(ingest.report().invalidSnapshotCounts.MISSING_H4_CANDLES,1);
 const wrong=ingest.receive(signed(body({...snapshot,
  candlesM15:bars(900).map((bar,i)=>i===0?{...bar,time:bar.time+1}:bar)})));
 assert.equal(wrong.code,'MARKET_SNAPSHOT_INVALID');
 assert.equal(ingest.report().invalidSnapshotCounts.INVALID_M15_CANDLES,1);
});

test('authenticated blocked gold is distinguishable from missing gold and working BTC',()=>{
 const ingest=createDemoIngest({secret,clock:()=>now});
 const packet=JSON.stringify({source:'ISOLATED_MT5_DEMO_SENSOR',capturedAt:now,ordersSupported:false,
 symbols:{XAUUSD:{status:'BLOCKED'},BTCUSD:{...snapshot,symbol:'BTCUSD'}}});
 assert.equal(ingest.receive({...signed(packet),signature:'0'.repeat(64)}).code,'SIGNATURE_INVALID');
 assert.deepEqual(ingest.report().marketInput,{});
 const res=ingest.receive(signed(packet));assert.equal(res.status,'OBSERVED');
 assert.equal(ingest.report().marketInput.XAUUSD.status,'SENSOR_REPORTED_BLOCKED');
 assert.equal(ingest.report().marketInput.BTCUSD.status,'ACCEPTED');
 assert.equal(ingest.getLatest('XAUUSD'),null);
});

test('a late tick for either asset cannot discard a fresh sibling or replace valid history',()=>{
 for(const delayed of ['XAUUSD','BTCUSD']){
  const feed=createDemoIngest({secret,clock:()=>now});
  const pair={XAUUSD:{...snapshot},BTCUSD:{...snapshot,symbol:'BTCUSD'}};
  const send=()=>feed.receive(signed(JSON.stringify({source:'ISOLATED_MT5_DEMO_SENSOR',capturedAt:now,
   ordersSupported:false,symbols:pair})));
  assert.equal(send().status,'OBSERVED');
  const other=delayed==='XAUUSD'?'BTCUSD':'XAUUSD';
  pair[delayed].timestamp=now-2;pair[other].timestamp=now;
  const verdict=send();
  assert.deepEqual(verdict.symbols,[other]);assert.deepEqual(verdict.skippedSymbols,[delayed]);
  assert.equal(feed.getLatest(delayed).timestamp,now-1);
  assert.equal(feed.getLatest(other).timestamp,now);
  assert.equal(send().code,'REPLAY_DETECTED');
  pair[delayed].timestamp=now;pair[delayed].candlesM5=snapshot.candlesM5.slice(0,-1);
  assert.deepEqual(send().skippedSymbols,[delayed]);
  assert.equal(feed.getLatest(delayed).candlesM5.at(-1).time,now-300);
  assert.equal(feed.report().invalidSnapshotCounts.REGRESSED_M5,1);
 }
});
