import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoAutoBrain} from './demo-auto-brain.mjs';
import {createDemoIngest,signDemoEnvelope} from './demo-ingest.mjs';
import {HybridScheduler} from './hybrid-scheduler.mjs';

const now=1800000000,secret='isolated-tests-hmac-secret-32-bytes-12345';
function bars(duration,count){
 const t=Math.floor((now-10)/duration)*duration-duration;
 return Array.from({length:count},(_,i)=>({time:t-(count-i-1)*duration,
  open:100,high:101,low:99,close:100.4}));
}
function snapshot(symbol='XAUUSD'){
 return {environment:'EXPERIMENTAL_NABD_AGENTIC',accountType:'DEMO',
  executionEnabled:false,symbol,brokerServer:'Independent-JustMarkets-Demo',
  timestamp:now-1,bid:100,ask:100.2,tickSize:0.01,tickValue:1,contractSize:1,
  candlesM5:bars(300,220),candlesM15:bars(900,64),candlesH1:bars(3600,48),candlesH4:bars(14400,32)};
}
function ingress(input={}){
 const source={source:'ISOLATED_MT5_DEMO_SENSOR',capturedAt:now,
  ordersSupported:false,symbols:{XAUUSD:snapshot(),...input}};
 const body=JSON.stringify(source);
 const ingest=createDemoIngest({secret,clock:()=>now});
 const verdict=ingest.receive({body,timestamp:String(now),
  signature:signDemoEnvelope(secret,now,body),secure:true});
 return {ingest,verdict};
}
function fakeBrain(log){
 return {analyze:async(ctx)=>{
  log.push(ctx);
  return {status:'RESEARCH_ANALYSIS_ONLY',plan:{stance:'WAIT',confidence:0.6}};}};
}
function runner({brains,enabled=true,spreadLimits}={}){
 return createDemoAutoBrain({brains,scheduler:new HybridScheduler(),
  clock:()=>now,enabled,spreadLimits});
}
test('authenticated real-shape Demo snapshot automatically invokes AI research once per closed M5',async()=>{
 const called=[],{ingest,verdict}=ingress();
 assert.equal(verdict.status,'OBSERVED');
 const ai=runner({brains:{XAUUSD:fakeBrain(called)}});
 const safe=ingest.getLatest('XAUUSD');
 assert.equal(safe.executionEnabled,false);
 assert.equal(ai.onSnapshot(safe).scheduled,true);
 await ai.flush();
 assert.equal(called.length,1);assert.equal(called[0].accountType,'DEMO');
 assert.equal(called[0].candlesH4.length,24);
 assert.equal(called[0].technicalEvidence.M5.ema200Verified,true);
 assert.equal(called[0].technicalEvidence.H4.ema21!==null,true);
 assert.equal(called[0].news.classification,'NONE');
 assert.equal(ai.report().lastBySymbol.XAUUSD.stance,'WAIT');
 assert.equal(ai.onSnapshot(safe).reason,'NO_NEW_TRIGGER');
 assert.equal(ai.report().completed,1);
 assert.equal(ai.report().ordersCreated,0);
 assert.equal(ai.report().executionAllowed,false);
});
test('gold and Bitcoin broker snapshots can analyze concurrently without shared busy guard',async()=>{
 const calledG=[],calledB=[];
 const {ingest,verdict}=ingress({BTCUSD:snapshot('BTCUSD')});
 assert.deepEqual(verdict.symbols,['XAUUSD','BTCUSD']);
 const ai=runner({brains:{XAUUSD:fakeBrain(calledG),BTCUSD:fakeBrain(calledB)}});
 assert.equal(ai.onSnapshot(ingest.getLatest('XAUUSD')).scheduled,true);
 assert.equal(ai.onSnapshot(ingest.getLatest('BTCUSD')).scheduled,true);
 await ai.flush();
 assert.equal(calledG.length,1);assert.equal(calledB.length,1);
 assert.equal(ai.report().completed,2);
});
test('disabled auto-research never invokes a model',async()=>{
 const called=[],{ingest}=ingress();
 const ai=runner({brains:{XAUUSD:fakeBrain(called)},enabled:false});
 assert.equal(ai.onSnapshot(ingest.getLatest('XAUUSD')).reason,'AUTO_RESEARCH_DISABLED');
 await ai.flush();assert.equal(called.length,0);
});
test('broker spread is independently capped and cannot be justified by model output',async()=>{
 const called=[],{ingest}=ingress();
 const ai=runner({brains:{XAUUSD:fakeBrain(called)},spreadLimits:{XAUUSD:0.1,BTCUSD:80}});
 assert.equal(ai.onSnapshot(ingest.getLatest('XAUUSD')).scheduled,true);
 await ai.flush();
 assert.equal(called.length,0);
 assert.equal(ai.report().lastBySymbol.XAUUSD.reason,'BROKER_SPREAD_TOO_WIDE');
});
test('a signed 2-bar heartbeat is accepted but never spends an AI call',async()=>{
 const called=[],ai=runner({brains:{XAUUSD:fakeBrain(called)}});
 const heartbeat=snapshot();
 for(const frame of ['M5','M15','H1','H4'])
  heartbeat['candles'+frame]=heartbeat['candles'+frame].slice(-2);
 assert.equal(ai.onSnapshot(heartbeat).reason,'WAITING_DEEP_CLOSED_BARS');
 assert.equal(ai.onSnapshot(snapshot()).scheduled,true);
 await ai.flush();assert.equal(called.length,1);
});

test('invalid LIVE provenance never schedules model calls',async()=>{
 const ai=runner({brains:{XAUUSD:fakeBrain([])}});
 assert.equal(ai.onSnapshot({...snapshot(),accountType:'LIVE'}).reason,'INVALID_BROKER_SNAPSHOT');
 assert.equal(ai.report().ordersCreated,0);
});
test('AI API failures fail closed and are auditable',async()=>{
 const {ingest}=ingress();
 const ai=runner({brains:{XAUUSD:{analyze:async()=>({status:'BLOCKED',
  reasons:['AI_ANALYSIS_FAILED']})}}});
 ai.onSnapshot(ingest.getLatest('XAUUSD'));await ai.flush();
 assert.equal(ai.report().completed,0);
 assert.equal(ai.report().lastBySymbol.XAUUSD.reason,'AI_ANALYSIS_FAILED');
});


test('paced scheduler requires durable reservation before any model invocation',async()=>{
 const calls=[],ai=createDemoAutoBrain({brains:{XAUUSD:fakeBrain(calls)},scheduler:new HybridScheduler({paced:true,perSymbolLimit:30}),clock:()=>now,enabled:true});
 ai.onSnapshot(snapshot());await ai.flush();
 assert.equal(calls.length,0);assert.equal(ai.report().lastBySymbol.XAUUSD.reason,'DURABLE_BUDGET_UNAVAILABLE');
});
test('paced restart cannot repeat reserved slot; deep diagnostics survive shallow heartbeat',async()=>{
 const calls=[],claims=new Set(),journal={reservePrimarySlot:async ({symbol,slotStart})=>{const k=symbol+slotStart;if(claims.has(k))return {inserted:false};claims.add(k);return {inserted:true}}};
 const make=()=>createDemoAutoBrain({brains:{XAUUSD:fakeBrain(calls)},scheduler:new HybridScheduler({paced:true,perSymbolLimit:30}),clock:()=>now,enabled:true,journalProvider:()=>journal});
 const a=make();a.onSnapshot(snapshot());await a.flush();
 const shallow=snapshot();for(const tf of ['M5','M15','H1','H4'])shallow['candles'+tf]=shallow['candles'+tf].slice(-2);
 a.onSnapshot(shallow);assert.equal(a.report().scheduleDiagnostics.XAUUSD.lastDeepReason,'M5_CLOSED');assert.equal(a.report().scheduleDiagnostics.XAUUSD.lastSnapshotReason,'WAITING_DEEP_CLOSED_BARS');
 const b=make();b.onSnapshot(snapshot());await b.flush();assert.equal(calls.length,1);assert.equal(b.report().lastBySymbol.XAUUSD.reason,'DURABLE_SLOT_OR_DAILY_BUDGET_UNAVAILABLE');
});

test('transient durable failure releases unused local slot, safely retries after cooldown',async()=>{
 let t=now,calls=[],attempts=0;
 const ai=createDemoAutoBrain({brains:{XAUUSD:fakeBrain(calls)},scheduler:new HybridScheduler({paced:true,perSymbolLimit:30}),clock:()=>t,enabled:true,journalProvider:()=>({reservePrimarySlot:async()=>{attempts++;if(attempts===1)throw Error('temporary');return {inserted:true,reason:'RESERVED'}}})});
 ai.onSnapshot(snapshot());await ai.flush();assert.equal(calls.length,0);
 t+=1;assert.equal(ai.onSnapshot({...snapshot(),timestamp:t-1}).reason,'RATE_LIMITED');
 t+=60;assert.equal(ai.onSnapshot({...snapshot(),timestamp:t-1}).scheduled,true);await ai.flush();assert.equal(calls.length,1);assert.equal(attempts,2);
 assert.equal(ai.onSnapshot({...snapshot(),timestamp:t}).reason,'NO_NEW_TRIGGER');
});
test('already reserved slot is not retried or counted as new model use',async()=>{
 const calls=[],ai=createDemoAutoBrain({brains:{XAUUSD:fakeBrain(calls)},scheduler:new HybridScheduler({paced:true,perSymbolLimit:30}),clock:()=>now,enabled:true,journalProvider:()=>({reservePrimarySlot:async()=>({inserted:false,reason:'SLOT_ALREADY_RESERVED'})})});
 ai.onSnapshot(snapshot());await ai.flush();assert.equal(calls.length,0);assert.equal(ai.report().lastBySymbol.XAUUSD.reason,'SLOT_ALREADY_RESERVED');
});

test('observed persisted decision count only advances on unique successful durable journal write',async()=>{
 for(const mode of ['saved','duplicate','failed','absent']){
  const calls=[],gate=[];
  const journal=mode==='absent'?null:{saveAnalysis:async()=>{
   if(mode==='failed')throw Error('test storage failure');
   return {inserted:mode==='saved'};
  }};
  const ai=createDemoAutoBrain({brains:{XAUUSD:fakeBrain(calls)},scheduler:new HybridScheduler(),clock:()=>now,enabled:true,journalProvider:()=>journal,onPlan:x=>gate.push(x)});
  ai.onSnapshot(snapshot());await ai.flush();
  const result=ai.report();
  assert.equal(result.completed,1);
  assert.equal(result.persistedDecisions,mode==='saved'?1:0);
  assert.equal(result.lastPersistedBySymbol.XAUUSD?.stance,mode==='saved'?'WAIT':undefined);
  assert.equal(gate.length,mode==='saved'?1:0);
  assert.equal(result.persistenceFailures,mode==='failed'?1:0);
 }
});

test('official macro context reaches only the primary gold model and is journaled as advisory',async()=>{
 const g=[],b=[],writes=[];
 const {ingest}=ingress({BTCUSD:snapshot('BTCUSD')});
 const ai=createDemoAutoBrain({brains:{XAUUSD:fakeBrain(g),BTCUSD:fakeBrain(b)},scheduler:new HybridScheduler(),
  clock:()=>now,enabled:true,goldAdvisory:at=>({
   calendar:{source:'US_BLS_OFFICIAL_SCHEDULE',calendarCheckedAt:at-60,state:'SCHEDULED_HIGH_IMPACT_WINDOW',
    near:{source:'US_BLS_OFFICIAL_SCHEDULE',code:'US_CPI',at:at-20,actual:999,text:'UNTRUSTED_EXAMPLE'}},
   macro:{fedPostReleaseWindow:{code:'FED_FOMC_STATEMENT_PUBLISHED',timestampSource:'OFFICIAL_FED_RSS_PUBDATE',publishedAt:at-30,text:'UNTRUSTED_EXAMPLE'}}}),
  journalProvider:()=>({saveAnalysis:async row=>{writes.push(row);return {inserted:true}}})});
 ai.onSnapshot(ingest.getLatest('XAUUSD'));ai.onSnapshot(ingest.getLatest('BTCUSD'));
 await ai.flush();
 assert.equal(g.length,1);assert.equal(b.length,1);
 assert.equal(g[0].news.classification,'NONE');assert.equal(b[0].goldOfficialContext,undefined);
 assert.equal(g[0].goldOfficialContext.blsSchedule.event.phase,'SCHEDULED_TIME_PASSED');
 assert.ok(g[0].goldOfficialContext.fedPublication);
 assert.ok(!JSON.stringify(g[0].goldOfficialContext).includes('UNTRUSTED_EXAMPLE'));
 assert.equal(g[0].goldOfficialContext.verifiedReleaseSurprise,false);
 assert.equal(writes.find(x=>x.symbol==='XAUUSD').researchEvidence.goldAdvisory.fedPublished,true);
 assert.equal(ai.report().ordersCreated,0);
});
test('missing advisory inputs do not interrupt technical analysis',async()=>{
 const called=[],{ingest}=ingress();
 const ai=createDemoAutoBrain({brains:{XAUUSD:fakeBrain(called)},scheduler:new HybridScheduler(),clock:()=>now,
  enabled:true,goldAdvisory:()=>{throw Error('test unavailable')}});
 ai.onSnapshot(ingest.getLatest('XAUUSD'));await ai.flush();
 assert.equal(called[0].goldOfficialContext.blsSchedule.status,'UNVERIFIED');
 assert.equal(called[0].goldOfficialContext.fedPublication,null);
 assert.equal(ai.report().completed,1);
});
