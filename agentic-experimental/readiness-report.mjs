// Aggregated experimental readiness. A connected model is not a trained trading analyst.
export function buildExperimentReadiness({bls={},fred={},models={},brain={},autoBrain={},demo={},execution={},journal={},smoke={},
 fxStreetAuthorized=false,officialReleaseVerified=false,sensor={}}={}){
 const frames=['M5','M15','H1','H4'];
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
  const rawCounts=m?.candleCounts??autoBrain.scheduleDiagnostics?.[symbol]?.depth;
  const candleCounts=Object.fromEntries(frames.map(tf=>[tf,Number.isSafeInteger(rawCounts?.[tf])&&rawCounts[tf]>=0?rawCounts[tf]:null]));
  const historyStatus=status!=='READY'?'MARKET_FEED_NOT_READY':
    frames.some(tf=>candleCounts[tf]===null)?'CANDLE_DEPTH_NOT_REPORTED':
    frames.some(tf=>candleCounts[tf]<200)?'INSUFFICIENT_EMA200_HISTORY':'EMA200_HISTORY_AVAILABLE';
  const persisted=autoBrain.lastPersistedBySymbol?.[symbol];
  const provider=models[symbol]??brain;
  const lastAttempt=provider.lastAttempt??null;
  const lastAnalysis=provider.lastResult?.time??null;
  const pause=provider.providerPause?.reason;
  const reviewState=status!=='READY'?'WAITING_FOR_FEED':
    !autoBrain.enabled?'RESEARCH_DISABLED':pause??(provider.status!=='READY_FOR_VERIFIED_DEMO_CONTEXT'?
    'MODEL_NOT_CONFIGURED':provider.inFlight?'ANALYZING':
    autoBrain.scheduleDiagnostics?.[symbol]?.lastDeepReason??'WAITING_FOR_REVIEW');
  return [symbol,{status,candleCounts,historyStatus,reviewState,
   lastAttempt,lastAnalysis,lastProviderError:provider.lastError??null,
   lastRateCause:provider.lastRateCause??null,
   lastHeartbeatMatch:execution.heartbeat?.marketMatchAtHeartbeat?.[symbol]??null,
   quoteAgeSeconds:Number.isFinite(age)?age:null,
   latestAnalysisStage:autoBrain.lastBySymbol?.[symbol]?.stage??null,
   latestPersistedDecision:persisted?{closedBarAt:persisted.closedBarAt,persistedAt:persisted.persistedAt,stance:persisted.stance,decisionPolicyVersion:persisted.decisionPolicyVersion}:null,
   latestIntentState:execution.lastBySymbol?.[symbol]?.state??null}];
 }));
 const bothMarketsReady=Object.values(markets).every(m=>m.status==='READY');
 const bothMarketsHaveEma200History=Object.values(markets).every(m=>m.historyStatus==='EMA200_HISTORY_AVAILABLE');
 const mt5Proofs=count(execution.mt5HistoryCrossCheckedFills);
 const steps=[
  {id:'HISTORICAL_ECONOMIC_DATA',status:bls.status==='OBSERVING'?'BLS_DIRECT_READY':fred.status==='OBSERVING_HISTORICAL'?'FRED_REFERENCE_READY':'BLOCKED',
   source:bls.status==='OBSERVING'?'BLS_PUBLIC_DATA_API':fred.status==='OBSERVING_HISTORICAL'?'FRED_BLS_HISTORICAL_REFERENCE':null,
   reason:bls.status==='OBSERVING'?null:fred.status==='OBSERVING_HISTORICAL'?'BLS_DIRECT_UNAVAILABLE_USING_HISTORICAL_REFERENCE':bls.lastError||fred.lastError||'NO_HISTORICAL_SOURCE'},
  {id:'AI_RESEARCH_PLANNER',status:brain.status==='READY_FOR_VERIFIED_DEMO_CONTEXT'?
      (autoBrain.completed>0?'DEMO_AI_ANALYSIS_OBSERVED':autoBrain.enabled?'AWAITING_VERIFIED_M5':'CODE_READY'):'BLOCKED',
   reason:brain.status==='READY_FOR_VERIFIED_DEMO_CONTEXT'?
      (autoBrain.completed>0?null:autoBrain.enabled?'NO_SUCCESSFUL_REAL_DEMO_MODEL_PLAN_YET':'AUTO_RESEARCH_DISABLED'):
      brain.providerPause?.reason??'AI_KEY_NOT_CONFIGURED'},
  {id:'DEMO_BROKER_SENSOR',status:bothMarketsReady?'READY':'BLOCKED',
   reason:bothMarketsReady?null:'ONE_OR_MORE_MARKETS_NOT_VERIFIED'},
  {id:'DEMO_CANDLE_HISTORY',status:bothMarketsHaveEma200History?'OBSERVED':'BLOCKED',
   reason:bothMarketsHaveEma200History?null:'EMA200_HISTORY_NOT_VERIFIED_FOR_BOTH_MARKETS'},
  {id:'PERSISTED_AI_DECISION',status:count(autoBrain.persistedDecisions)>0?'OBSERVED':'BLOCKED',
   reason:count(autoBrain.persistedDecisions)>0?null:'NO_PERSISTED_AI_DECISION_OBSERVED'},
  {id:'DEMO_EXECUTOR_AUTH',status:execution.executorOnline===true?'CONNECTED':
     execution.enabled===true?'WAITING_FOR_EXECUTOR_POLL':'BLOCKED',
   reason:execution.executorOnline===true?null:
     execution.enabled===true?'EXECUTOR_NOT_ONLINE_IN_LAST_15_SECONDS':'DEMO_INTENT_CHANNEL_DISABLED'},
  {id:'DEMO_BROKER_FILL_VERIFICATION',status:mt5Proofs>0?'MT5_HISTORY_CROSS_CHECKED':'UNVERIFIED',
   reason:mt5Proofs>0?'SEPARATE_MT5_OBSERVER_NOT_BROKER_SIGNED':execution.filledAcks>0?'EA_DEAL_TICKET_REPORTED_NOT_INDEPENDENTLY_VERIFIED':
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
  markets,bothMarketsReady,bothMarketsHaveEma200History,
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

