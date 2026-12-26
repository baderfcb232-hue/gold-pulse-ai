import test from 'node:test';
import assert from 'node:assert/strict';
import {createResearchBrain} from './research-brain.mjs';
import {createProviderPause} from './provider-pause.mjs';
import {createIncidentMonitor} from './phase10-incident-monitor.mjs';
import {buildExperimentReadiness} from './readiness-report.mjs';
import {assessIsolatedQuality} from './phase9-quality-monitor.mjs';
import {createIsolatedDecisionAudit} from './phase5-decision-audit.mjs';
import {connectionStatus} from './connection-status.mjs';
const iso=t=>new Date(t*1000).toISOString(),base=1800000000;
const ctx=t=>({symbol:'BTCUSD',feedType:'MT5_DEMO_BROKER',observedAt:t,
 bid:100,ask:100.1,spreadLimit:80,candlesVerified:true,multiTimeframeVerified:true,accountType:'DEMO'});
const plan={stance:'WAIT',confidence:.55,thesis:'fixture',counterThesis:'mixed',
 evidence:['sample'],invalidation:'range',riskNotes:'reassess',timeHorizonMinutes:20};
test('an old connectivity success cannot hide 429, a later fresh WAIT proves API recovery only',async()=>{
 let time=base,calls=0;
 const pause=createProviderPause();
 const brain=createResearchBrain({key:'fixture',clock:()=>time,pause,fetcher:async()=>{
  if(!calls++)return {ok:false,status:429,json:async()=>({error:{code:'credit_balance_exhausted',message:'do-not-print'}})};
  return {ok:true,json:async()=>({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(plan)}]}]})};
 }});
 const idle=createResearchBrain({key:'fixture',clock:()=>time,pause});
 const status=()=>connectionStatus({BTCUSD:brain.report(),XAUUSD:idle.report()},'CONNECTED',iso(base-5000));
 assert.equal((await brain.analyze(ctx(time))).plan,null);
 assert.equal(status().model_connection,'AI_QUOTA_PAUSED');
 assert.equal(status().markets.BTCUSD.rateCause,'credit_balance_exhausted');
 assert.equal(JSON.stringify(status()).includes('do-not-print'),false);
 time+=3601;
 assert.equal(status().model_connection,'AI_RATE_LIMITED');
 const r=await brain.analyze(ctx(time));
 assert.equal(r.plan.stance,'WAIT');assert.equal(r.tradeAllowed,false);
 assert.equal(status().model_connection,'CONNECTED');
 assert.equal(status().last_checked,iso(time));
 assert.equal(status().markets.BTCUSD.rateCause,null);
 assert.equal(status().markets.XAUUSD.state,'NO_ATTEMPT');
 assert.equal(calls,2);
});
test('billing and rate limits are separate and provider details are redacted',()=>{
 const p=createProviderPause();
 for(const code of ['api_key_spend_limit_exceeded','project_spend_limit_exceeded',
  'organization_spend_limit_exceeded','organization_usage_limit_exceeded','insufficient_quota'])
  assert.deepEqual(p.classify(code),{cause:code,quota:true});
 assert.deepEqual(p.classify('rate_limit_exceeded'),{cause:'rate_limit_exceeded',quota:false});
 assert.deepEqual(p.classify('sensitive info'),{cause:'unspecified_429',quota:false});
});
test('multiple reads and observations preceding the fault cannot claim recovery',()=>{
 let now=base;
 const m=createIncidentMonitor({clock:()=>now});
 const ok={status:'READY_TO_OBSERVE_ONLY',reasons:[]};
 const good={markets:{XAUUSD:ok,BTCUSD:ok}};
 m.ingest({markets:{XAUUSD:ok,BTCUSD:{status:'BLOCKED',reasons:['BROKER_QUOTE_STALE']}}});
 now+=5;
 const observe=t=>m.ingest(good,{observations:{BTCUSD:iso(t)}});
 for(const t of [base-2,base-1,base,base+3,base+3,base+1])
  assert.equal(observe(t).active.length,1);
 assert.equal(observe(base+4).active.length,0);
});
test('mixed freshness is reported by market, no implicit order permission',()=>{
 const m={status:'SENSOR_OBSERVED',receivedAt:iso(base),quoteAgeSeconds:2,multiTimeframeVerified:true};
 const q={quoteFresh:true,demoAccountVerified:true,quoteAgeSeconds:2};
 const ready={status:'READY_FOR_VERIFIED_DEMO_CONTEXT',configured:true};
 const input={now:base,sensor:{authentication:'HMAC_SHA256_CONFIGURED',markets:{BTCUSD:m,XAUUSD:{...m,quoteAgeSeconds:7}}},
  models:{BTCUSD:ready,XAUUSD:{...ready,lastError:'AI_RATE_LIMITED'}},brain:ready,
  journal:{status:'CONNECTED',persistenceConnected:true},durable:{},
  autoBrain:{enabled:true,scheduleDiagnostics:{BTCUSD:{lastDeepReason:'PACED_SLOT_USED'}}},
  execution:{sensorFreshness:{BTCUSD:q,XAUUSD:{...q,quoteFresh:false,quoteAgeSeconds:7}}}};
 const health=assessIsolatedQuality(input),report=buildExperimentReadiness(input);
 assert.equal(health.markets.XAUUSD.sensorVerified,false);
 assert.equal(health.markets.BTCUSD.status,'READY_TO_OBSERVE_ONLY');
 assert.equal(report.markets.XAUUSD.reviewState,'WAITING_FOR_FEED');
 assert.equal(report.markets.BTCUSD.reviewState,'PACED_SLOT_USED');
 assert.equal(report.liveTradeAllowed,false);
 input.models.BTCUSD={configured:true,status:'AI_QUOTA_PAUSED',providerPause:{reason:'AI_QUOTA_PAUSED'}};
 assert.deepEqual(assessIsolatedQuality(input).markets.BTCUSD.reasons,['AI_QUOTA_PAUSED']);
});
test('market counters retain valid WAIT and watch totals separately from technical failures',()=>{
 const a=createIsolatedDecisionAudit({limit:1,clock:()=>base});
 a.record('BTCUSD',{stage:'ANALYZED',stance:'WAIT'});
 a.record('XAUUSD',{stage:'ANALYZED',stance:'SELL_WATCH'});
 a.record('XAUUSD',{stage:'BLOCKED',reason:'LOW_CONFIDENCE'});
 const d=a.report();assert.equal(d.decisions.BTCUSD.WAIT,1);
 assert.equal(d.decisions.XAUUSD.SELL_WATCH,1);assert.equal(d.stageCounts.BLOCKED,1);
 d.decisions.XAUUSD.SELL_WATCH=9;assert.equal(a.report().decisions.XAUUSD.SELL_WATCH,1);
});
