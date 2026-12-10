import test from 'node:test';
import assert from 'node:assert/strict';
import {buildExperimentReadiness} from './readiness-report.mjs';
test('readiness does not mistake BLS outage or synthetic tests for actual trading',()=>{
 const s=buildExperimentReadiness({bls:{status:'FEED_ERROR',lastError:'BLS_RATE_OR_DAILY_LIMIT'},
  brain:{status:'READY_FOR_VERIFIED_DEMO_CONTEXT'},demo:{brokerConnected:false},
  journal:{persistenceConnected:true},smoke:{status:'SYNTHETIC_SELF_TEST_PASSED'}});
 assert.equal(s.status,'EXPERIMENTAL_NOT_TRADE_READY');
 assert.ok(s.blockers.includes('DEMO_BROKER_SENSOR'));
 assert.ok(s.blockers.includes('FXSTREET_LIVE_NEWS'));
 assert.equal(s.steps.find(x=>x.id==='SHADOW_PIPELINE').status,'SYNTHETIC_TEST_PASS');
 assert.equal(s.liveTradeAllowed,false);
 assert.equal(s.demoTradeAllowed,false);
});
test('all optional inputs present still never authorize trading',()=>{
 const s=buildExperimentReadiness({bls:{status:'OBSERVING'},
  brain:{status:'READY_FOR_VERIFIED_DEMO_CONTEXT'},demo:{brokerConnected:true},
  journal:{persistenceConnected:true},smoke:{status:'SYNTHETIC_SELF_TEST_PASSED'},
  fxStreetAuthorized:true,officialReleaseVerified:true});
 assert.equal(s.ordersCreated,0);
 assert.equal(s.demoTradeAllowed,false);
 assert.equal(s.productionChanged,false);
});

test('working FRED historical substitute does not assert realtime news readiness',()=>{
 const s=buildExperimentReadiness({bls:{status:'FEED_ERROR',lastError:'BLS_AUTHORIZATION_FAILED'},
  fred:{status:'OBSERVING_HISTORICAL'},brain:{status:'READY_FOR_VERIFIED_DEMO_CONTEXT'},
  demo:{brokerConnected:false},journal:{persistenceConnected:true},
  smoke:{status:'SYNTHETIC_SELF_TEST_PASSED'}});
 const historical=s.steps.find(x=>x.id==='HISTORICAL_ECONOMIC_DATA');
 assert.equal(historical.status,'FRED_REFERENCE_READY');
 assert.equal(historical.source,'FRED_BLS_HISTORICAL_REFERENCE');
 assert.ok(s.blockers.includes('FXSTREET_LIVE_NEWS'));
 assert.equal(s.demoTradeAllowed,false);
});

test('demo intent channel armed does not imply broker fill or independent verification',()=>{
 const r=buildExperimentReadiness({brain:{status:'READY_FOR_VERIFIED_DEMO_CONTEXT'},
  autoBrain:{enabled:true,completed:4},demo:{brokerConnected:true},
  execution:{enabled:true,executorOnline:true,filledAcks:1},
  journal:{persistenceConnected:true},smoke:{status:'SYNTHETIC_SELF_TEST_PASSED'}});
 assert.equal(r.steps.find(x=>x.id==='DEMO_EXECUTOR_AUTH').status,'CONNECTED');
 assert.equal(r.steps.find(x=>x.id==='DEMO_BROKER_FILL_VERIFICATION').status,'UNVERIFIED');
 assert.equal(r.demoExecutorRecentlyOnline,true);
 assert.equal(r.eaReportedFillsWithDealReference,1);
 assert.equal(r.independentlyVerifiedBrokerFills,0);
 assert.equal(r.demoTradeAllowed,false);
});
test('registered but offline executor remains blocked in readiness even with active research',()=>{
 const r=buildExperimentReadiness({brain:{status:'READY_FOR_VERIFIED_DEMO_CONTEXT'},
  autoBrain:{enabled:true,completed:12},demo:{brokerConnected:true},
  execution:{enabled:true,executorRegistered:true,executorOnline:false},
  journal:{persistenceConnected:true}});
 const exec=r.steps.find(x=>x.id==='DEMO_EXECUTOR_AUTH');
 assert.equal(exec.status,'WAITING_FOR_EXECUTOR_POLL');
 assert.equal(r.demoExecutorRecentlyOnline,false);
 assert.equal(r.ordersCreated,0);
});

test('one market or a stale broker quote never makes the other market ready',()=>{
 const m={status:'SENSOR_OBSERVED',multiTimeframeVerified:true};
 const q={quoteFresh:true,quoteAgeSeconds:1,demoAccountVerified:true};
 const r=buildExperimentReadiness({sensor:{markets:{XAUUSD:m,BTCUSD:m}},execution:{sensorFreshness:{XAUUSD:q,BTCUSD:{...q,quoteAgeSeconds:100,quoteFresh:false}}}});
 assert.equal(r.markets.XAUUSD.status,'READY');
 assert.equal(r.markets.BTCUSD.status,'QUOTE_NOT_FRESH');
 assert.equal(r.bothMarketsReady,false);
 assert.ok(r.blockers.includes('DEMO_BROKER_SENSOR'));
 const missing=buildExperimentReadiness({sensor:{markets:{XAUUSD:m}},execution:{sensorFreshness:{XAUUSD:q}}});
 assert.equal(missing.markets.BTCUSD.status,'NOT_OBSERVED');
 const both=buildExperimentReadiness({sensor:{markets:{XAUUSD:m,BTCUSD:m}},execution:{sensorFreshness:{XAUUSD:q,BTCUSD:q}}});
 assert.equal(both.bothMarketsReady,true);
 assert.equal(both.demoTradeAllowed,false);
});
test('model output, persistence, delivery, ACK and history are separate observations',()=>{
 const r=buildExperimentReadiness({autoBrain:{completed:3,persistedDecisions:1,persistenceFailures:2,lastPersistedBySymbol:{XAUUSD:{stance:'WAIT',closedBarAt:'a',persistedAt:'b',decisionPolicyVersion:'v'}}},execution:{created:1,delivered:1,brokerAcks:1,filledAcks:1,mt5HistoryCrossCheckedFills:0}});
 assert.equal(r.observedLifecycle.modelAnalyses,3);
 assert.equal(r.observedLifecycle.persistedDecisions,1);
 assert.equal(r.observedLifecycle.persistenceFailures,2);
 assert.equal(r.observedLifecycle.eaReportedFills,1);
 assert.equal(r.observedLifecycle.mt5HistoryCrossCheckedFills,0);
 assert.equal(r.markets.XAUUSD.latestPersistedDecision.stance,'WAIT');
 assert.equal(r.independentlyVerifiedBrokerFills,0);
 assert.equal(r.demoTradeAllowed,false);
});


test('ready quotes do not imply enough EMA200 history on both symbols',()=>{
 const m={status:'SENSOR_OBSERVED',multiTimeframeVerified:true};
 const q={quoteFresh:true,quoteAgeSeconds:4,demoAccountVerified:true};
 const all={M5:240,M15:240,H1:240,H4:240};
 const args={sensor:{markets:{XAUUSD:{...m,candleCounts:all},BTCUSD:{...m,candleCounts:{...all,H4:199}}}},
  execution:{sensorFreshness:{XAUUSD:q,BTCUSD:q}}};
 const incomplete=buildExperimentReadiness(args);
 assert.equal(incomplete.bothMarketsReady,true);
 assert.equal(incomplete.bothMarketsHaveEma200History,false);
 assert.equal(incomplete.markets.BTCUSD.candleCounts.H4,199);
 assert.equal(incomplete.markets.BTCUSD.historyStatus,'INSUFFICIENT_EMA200_HISTORY');
 assert.ok(incomplete.blockers.includes('DEMO_CANDLE_HISTORY'));
 args.sensor.markets.BTCUSD.candleCounts=all;
 const complete=buildExperimentReadiness(args);
 assert.equal(complete.bothMarketsHaveEma200History,true);
 assert.equal(complete.demoTradeAllowed,false);
});

test('an MT5 History match is distinct from a broker-signed attestation',()=>{
 const s=buildExperimentReadiness({execution:{mt5HistoryCrossCheckedFills:1,filledAcks:1}});
 const step=s.steps.find(x=>x.id==='DEMO_BROKER_FILL_VERIFICATION');
 assert.equal(step.status,'MT5_HISTORY_CROSS_CHECKED');
 assert.equal(step.reason,'SEPARATE_MT5_OBSERVER_NOT_BROKER_SIGNED');
 assert.equal(s.independentlyVerifiedBrokerFills,0);
 assert.equal(s.liveTradeAllowed,false);
});
