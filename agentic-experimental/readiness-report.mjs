// Aggregated experimental readiness. A connected model is not a trained trading analyst.
export function buildExperimentReadiness({bls={},fred={},brain={},autoBrain={},demo={},execution={},journal={},smoke={},
 fxStreetAuthorized=false,officialReleaseVerified=false,sensor={}}={}){
 const count=v=>Number.isSafeInteger(v)&&v>=0?v:0;
 // A received heartbeat, fresh broker quote and verified context are distinct.
 // Report each market independently; market-hours availability is not inferred.
 const markets=Object.fromEntries(['XAUUSD','BTCUSD'].map(symbol=>{
  const m=sensor.markets?.[symbol],q=execution.sensorFreshness?.[symbol];
  const age=q?.quoteAgeSeconds;
  const status=!m?'NOT_OBSERVED':m.status!=='SENSOR_OBSERVED'?'STALE_SENSOR':
   q?.quoteFresh!==true||!Number.isFinite(age)||age<0||age>6?'QUOTE_NOT_FRESH':
   q?.demoAccountVerified!==true?'DEMO_ACCOUNT_UNVERIFIED':
   m.multiTimeframeVerified!==true?'MULTITIMEFRAME_UNVERIFIED':'READY';
  const persisted=autoBrain.lastPersistedBySymbol?.[symbol];
  return [symbol,{status,quoteAgeSeconds:Number.isFinite(age)?age:null,
   latestAnalysisStage:autoBrain.lastBySymbol?.[symbol]?.stage??null,
   latestPersistedDecision:persisted?{closedBarAt:persisted.closedBarAt,persistedAt:persisted.persistedAt,stance:persisted.stance,decisionPolicyVersion:persisted.decisionPolicyVersion}:null,
   latestIntentState:execution.lastBySymbol?.[symbol]?.state??null}];
 }));
 const bothMarketsReady=Object.values(markets).every(m=>m.status==='READY');
 const steps=[
  {id:'HISTORICAL_ECONOMIC_DATA',status:bls.status==='OBSERVING'?'BLS_DIRECT_READY':fred.status==='OBSERVING_HISTORICAL'?'FRED_REFERENCE_READY':'BLOCKED',
   source:bls.status==='OBSERVING'?'BLS_PUBLIC_DATA_API':fred.status==='OBSERVING_HISTORICAL'?'FRED_BLS_HISTORICAL_REFERENCE':null,
   reason:bls.status==='OBSERVING'?null:fred.status==='OBSERVING_HISTORICAL'?'BLS_DIRECT_UNAVAILABLE_USING_HISTORICAL_REFERENCE':bls.lastError||fred.lastError||'NO_HISTORICAL_SOURCE'},
  {id:'AI_RESEARCH_PLANNER',status:brain.status==='READY_FOR_VERIFIED_DEMO_CONTEXT'?
      (autoBrain.completed>0?'DEMO_AI_ANALYSIS_OBSERVED':autoBrain.enabled?'AWAITING_VERIFIED_M5':'CODE_READY'):'BLOCKED',
   reason:brain.status==='READY_FOR_VERIFIED_DEMO_CONTEXT'?
      (autoBrain.completed>0?null:autoBrain.enabled?'NO_SUCCESSFUL_REAL_DEMO_MODEL_PLAN_YET':'AUTO_RESEARCH_DISABLED'):
      'AI_KEY_NOT_CONFIGURED'},
  {id:'DEMO_BROKER_SENSOR',status:bothMarketsReady?'READY':'BLOCKED',
   reason:bothMarketsReady?null:'ONE_OR_MORE_MARKETS_NOT_VERIFIED'},
  {id:'PERSISTED_AI_DECISION',status:count(autoBrain.persistedDecisions)>0?'OBSERVED':'BLOCKED',
   reason:count(autoBrain.persistedDecisions)>0?null:'NO_PERSISTED_AI_DECISION_OBSERVED'},
  {id:'DEMO_EXECUTOR_AUTH',status:execution.executorOnline===true?'CONNECTED':
     execution.enabled===true?'WAITING_FOR_EXECUTOR_POLL':'BLOCKED',
   reason:execution.executorOnline===true?null:
     execution.enabled===true?'EXECUTOR_NOT_ONLINE_IN_LAST_15_SECONDS':'DEMO_INTENT_CHANNEL_DISABLED'},
  {id:'DEMO_BROKER_FILL_VERIFICATION',status:'UNVERIFIED',
   reason:execution.filledAcks>0?'EA_DEAL_TICKET_REPORTED_NOT_INDEPENDENTLY_VERIFIED':
     'NO_BROKER_DEAL_CONFIRMED_BY_INDEPENDENT_CHECK'},
  {id:'SHADOW_PIPELINE',status:smoke.status==='SYNTHETIC_SELF_TEST_PASSED'?'SYNTHETIC_TEST_PASS':'BLOCKED',
   reason:smoke.status==='SYNTHETIC_SELF_TEST_PASSED'?'NOT_REAL_BROKER_OR_OPENAI_EXECUTION':'SELF_TEST_NOT_PASSING'},
  {id:'ISOLATED_POSTGRES',status:journal.persistenceConnected===true?'READY':'BLOCKED',
   reason:journal.persistenceConnected===true?null:'RESEARCH_JOURNAL_DISCONNECTED'},
  {id:'FXSTREET_LIVE_NEWS',status:fxStreetAuthorized&&officialReleaseVerified?'PENDING_LIVE_TEST':'BLOCKED',
   reason:fxStreetAuthorized&&officialReleaseVerified?'FIRST_RELEASE_LATENCY_NOT_TESTED':'AWAITING_PROVIDER_LICENSE_AND_TIMING'}
 ];
 const blockers=steps.filter(s=>s.status==='BLOCKED').map(s=>s.id);
 return {status:'EXPERIMENTAL_NOT_TRADE_READY',steps,blockers,
  markets,bothMarketsReady,
  observedLifecycle:{scope:'SINCE_CURRENT_PROCESS_START_NOT_DURABLE_TOTALS',modelAnalyses:count(autoBrain.completed),persistedDecisions:count(autoBrain.persistedDecisions),persistenceFailures:count(autoBrain.persistenceFailures),intentsCreated:count(execution.created),intentsDelivered:count(execution.delivered),brokerAcks:count(execution.brokerAcks),eaReportedFills:count(execution.filledAcks),mt5HistoryCrossCheckedFills:count(execution.mt5HistoryCrossCheckedFills),overdueAcks:count(execution.overdueAckCount)},
  codeDeployed:true,productionChanged:false,liveTradeAllowed:false,
  demoTradeAllowed:false,ordersCreated:0,
  autoResearchEnabled:autoBrain.enabled===true,realDemoAnalyses:autoBrain.completed||0,
  demoIntentChannelArmed:execution.enabled===true,
  demoExecutorRecentlyOnline:execution.executorOnline===true,
  eaReportedFillsWithDealReference:execution.filledAcks||0,
  independentlyVerifiedBrokerFills:0,
  notice:'Synthetic testing and model connectivity never authorize market orders'};
}
