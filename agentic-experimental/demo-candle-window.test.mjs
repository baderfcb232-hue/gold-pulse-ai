import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoIngest,signDemoEnvelope} from './demo-ingest.mjs';
import {multiTimeframeFeatures} from './market-features.mjs';
import {classifyEmaBaseline} from './phase7-strategy-comparison.mjs';

const now=1796930000, timestamp=String(now), secret='isolated-offline-test-key-not-used-remotely';
const frames={M5:300,M15:900,H1:3600,H4:14400};
const pack=(symbols)=>JSON.stringify({source:'ISOLATED_MT5_DEMO_SENSOR',ordersSupported:false,capturedAt:now,symbols});
function market(symbol,direction,compact=true){
 const snapshot={environment:'EXPERIMENTAL_NABD_AGENTIC',accountType:'DEMO',
  executionEnabled:false,symbol,brokerSymbol:symbol+'.m',brokerServer:'Fixture-Demo',
  accountLogin:1234,timestamp:now,bid:1234,ask:1235,tickSize:.01,tickValue:.01,contractSize:100};
 if(compact)snapshot.candleEncoding='OHLCV_TUPLE_V1';
 for(const [i,[frame,period]] of Object.entries(frames).entries()){
  const length=compact?240:[240,100,80,60][i];
  const end=Math.floor(now/period)*period;
  snapshot['candles'+frame]=Array.from({length},(_,k)=>{
   const mid=100000.12345678+direction*k*0.31415926;
   const row=[end-(length-k)*period,mid,mid+.005,mid-.005,mid,123456];
   return compact?row:Object.fromEntries(['time','open','high','low','close','tickVolume'].map((x,j)=>[x,row[j]]));
  });
 }
 return snapshot;
}
const ingest=()=>createDemoIngest({secret,clock:()=>now});
const send=(ing,symbols)=>{
 const body=pack(symbols);
 return [ing.receive({body,timestamp,signature:signDemoEnvelope(secret,timestamp,body)}),Buffer.byteLength(body)];
};
const baseline=(ing,symbol)=>classifyEmaBaseline(multiTimeframeFeatures(ing.getLatest(symbol)));
test('old observer continues to work, but incomplete EMA cannot be promoted',()=>{
 const ing=ingest(),[r]=send(ing,{XAUUSD:market('XAUUSD',1,false)});
 assert.equal(r.status,'OBSERVED');
 assert.equal(ing.report().markets.XAUUSD.ema200HistoryReady,false);
 assert.equal(baseline(ing,'XAUUSD').stance,'UNVERIFIED');
});
test('two symbols, 240 closed candles each timeframe, real validator and EMA comparator',()=>{
 const ing=ingest();
 for(const [symbol,direction] of [['XAUUSD',1],['BTCUSD',-1]]){
  const [r,bytes]=send(ing,{[symbol]:market(symbol,direction)});
  assert.ok(bytes<120000,'fixture needs '+bytes+' bytes');
  console.log('Signed test payload bytes:',symbol,bytes);
  assert.equal(r.status,'OBSERVED');assert.equal(r.ordersCreated,0);assert.equal(r.tradeAllowed,false);
  assert.deepEqual(ing.report().markets[symbol].candleCounts,{M5:240,M15:240,H1:240,H4:240});
  assert.equal(ing.report().markets[symbol].ema200HistoryReady,true);
  assert.equal(ing.getLatest(symbol).accountLogin,1234);
 }
 assert.equal(baseline(ing,'XAUUSD').stance,'BUY_WATCH');
 assert.equal(baseline(ing,'BTCUSD').stance,'SELL_WATCH');
});
test('tampered, oversized and replayed messages still fail closed',()=>{
 const ing=ingest(),body=pack({BTCUSD:market('BTCUSD',1)});
 const signature=signDemoEnvelope(secret,timestamp,body);
 assert.equal(ing.receive({body:body+' ',timestamp,signature}).code,'SIGNATURE_INVALID');
 assert.equal(ing.receive({body:' '.repeat(120001),timestamp,signature}).code,'BODY_INVALID_OR_TOO_LARGE');
 assert.equal(ing.receive({body,timestamp,signature}).status,'OBSERVED');
 assert.equal(ing.receive({body,timestamp,signature}).code,'REPLAY_DETECTED');
});
test('bad rows, out-of-order bars, non-Demo accounts and stale M5 cannot be promoted',()=>{
 for(const mutate of [x=>x.candlesH4[5]=null,x=>x.candlesM15[5][0]=x.candlesM15[4][0],
  x=>x.accountType='REAL', x=>x.candlesM5.splice(-5),x=>x.candleEncoding='UNKNOWN']){
  const ing=ingest(), bad=market('XAUUSD',1); mutate(bad);
  assert.equal(send(ing,{BTCUSD:market('BTCUSD',-1)})[0].status,'OBSERVED');
  const [r]=send(ing,{XAUUSD:bad});
  assert.equal(r.code,'MARKET_SNAPSHOT_INVALID');
  assert.equal(ing.getLatest('XAUUSD'),null);
  assert.equal(ing.report().markets.BTCUSD.ema200HistoryReady,true);
 }
});
test('partial real history is reported, not padded or considered complete',()=>{
 const ing=ingest(),short=market('XAUUSD',1);
 short.candlesH4=short.candlesH4.slice(-199);
 assert.equal(send(ing,{XAUUSD:short})[0].status,'OBSERVED');
 assert.equal(ing.report().markets.XAUUSD.ema200HistoryReady,false);
 assert.equal(baseline(ing,'XAUUSD').reason,'INCOMPLETE_VERIFIED_TIMEFRAMES');
});
