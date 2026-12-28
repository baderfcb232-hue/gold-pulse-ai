// NABD isolated DEMO -> OpenAI research path. Read-only, fail closed.
// Only accepts snapshots already authenticated + validated by demo-ingest.mjs.
// No MT5 order, signal dispatch, Telegram, or production imports.
import {validateIsolatedDemoSnapshot} from './mt5-demo-sensor.mjs';
import {validateResearchContext,DECISION_POLICY_VERSION} from './research-brain.mjs';
import {createChartWatch,chartAudit} from './chart-review.mjs';
import {multiTimeframeFeatures} from './market-features.mjs';
import {reviewDecision} from './decision-critic.mjs';
import {buildFusionEvidence} from './fusion-evidence.mjs';
import {buildGoldAnalystContext,goldContextAudit} from './gold-analyst-context.mjs';

import {btcIntradayContext,btcContextAudit} from './btc-intraday-context.mjs';

import {ROUTED_POLICY} from './strategy-routes.mjs';
const utc=t=>new Date(t*1000).toISOString();
const noOrders=Object.freeze({executionAllowed:false,ordersCreated:0,tradeAllowed:false});
const durations=Object.freeze({M5:300,M15:900,H1:3600,H4:14400});
export function createDemoAutoBrain({
 routed=false,brains={},scheduler,clock=()=>Math.floor(Date.now()/1000),
 enabled=false,spreadLimits={XAUUSD:2.5,BTCUSD:80},journalProvider=()=>null,latestSnapshot=null,goldAdvisory=()=>({}),onAudit=()=>{},onPlan=()=>{},onComparison=()=>{}
}={}){
 if(!scheduler||typeof scheduler.consider!=='function')throw Error('SCHEDULER_REQUIRED');
 let scheduled=0,completed=0,blocked=0,persistenceFailures=0,persistedDecisions=0;
 const lastPersistedBySymbol={};
 const policy=routed?ROUTED_POLICY:DECISION_POLICY_VERSION;
 const watches={XAUUSD:createChartWatch(routed),BTCUSD:createChartWatch(routed)};
 const watchReport=()=>Object.fromEntries(Object.entries(watches).map(([symbol,w])=>[symbol,w.report(clock())]));
 const active=new Set(),tasks=new Set(),lastBySymbol={},scheduleDiagnostics={};
 const record=(symbol,stage,details={})=>{
  const prior=lastBySymbol[symbol];
  const pending=prior?.stage==='SCHEDULED'||stage==='PERSISTENCE_FAILED';
  lastBySymbol[symbol]={stage,at:utc(clock()),...(pending&&prior?.closedBarAt?{closedBarAt:prior.closedBarAt}:{}),...details};
  if(stage!=='SCHEDULED')try{onAudit(symbol,lastBySymbol[symbol]);}catch{}
 };
 async function analyzeOne(s,trigger,review){
  const symbol=s.symbol,now=clock();
  try{
   // Ingress validation and research-context freshness must BOTH hold.
   const checked=validateIsolatedDemoSnapshot(s,now);
   if(checked.status!=='VALIDATED_RESEARCH_SENSOR'||!checked.safe.multiTimeframeVerified){
    scheduler.releaseUnspent?.(trigger);
    blocked++;record(symbol,'BLOCKED',{reason:'STALE_OR_INVALID_BROKER_SNAPSHOT'});return;
   }
   const clean=checked.safe;
   let gold=null;
   if(symbol==='XAUUSD'){
    let inputs={};
    try{inputs=goldAdvisory(clean.timestamp)??{};}catch{/* Technical analysis remains usable. */}
    gold=buildGoldAnalystContext(inputs.calendar,inputs.macro,clean.timestamp);
   }
   const goldAdvisoryAudit=goldContextAudit(gold);
   const btc=btcIntradayContext(clean),btcAudit=btcContextAudit(btc);
   const technicalEvidence=multiTimeframeFeatures(clean);
   const ctx={symbol,feedType:'MT5_DEMO_BROKER',observedAt:clean.timestamp,
    bid:clean.bid,ask:clean.ask,spreadLimit:spreadLimits[symbol],
    candlesVerified:true,multiTimeframeVerified:clean.multiTimeframeVerified,
    // Model sees recent price structure plus indicators computed from deeper
    // closed-bar history. Do not pay for 200 raw candles per model call.
    candlesM5:clean.candlesM5.slice(-40),candlesM15:clean.candlesM15.slice(-32),
    candlesH1:clean.candlesH1.slice(-24),candlesH4:clean.candlesH4.slice(-24),
    accountType:'DEMO',
    technicalEvidence,...(review.chart?{chartReview:{...chartAudit(review.chart),sinceLastDecision:review.sinceLastDecision}}:{}),
    ...(routed?{setup:structuredClone(review.chart.route.choice)}:{}),
    fusionEvidence:buildFusionEvidence(clean),
    // Unlicensed/late economic headlines never become release-time evidence.
    news:{classification:'NONE'},...(gold?{goldOfficialContext:gold}:{}),...(btc?{btcIntradayContext:btc}:{})};
   const ready=validateResearchContext(ctx,now);
   if(ready.status!=='RESEARCH_CONTEXT_READY'){
    scheduler.releaseUnspent?.(trigger);
    blocked++;record(symbol,'BLOCKED',{reason:ready.reasons.join(',')});return;
   }
   const brain=brains[symbol];
   if(!brain||typeof brain.analyze!=='function'){
    scheduler.releaseUnspent?.(trigger);
    blocked++;record(symbol,'BLOCKED',{reason:'AI_MODEL_NOT_CONFIGURED'});return;
   }
   const pause=brain.pauseStatus?.();
   if(pause){scheduler.releaseUnspent?.(trigger);blocked++;record(symbol,'BLOCKED',pause);return;}
   if(trigger.slotStart!==null&&trigger.slotStart!==undefined){
    try{
     const journal=journalProvider();
     if(!journal?.reservePrimarySlot)throw Error('NO_DURABLE_BUDGET');
     const claim=await journal.reservePrimarySlot({symbol,slotStart:trigger.slotStart});
     if(!claim.inserted){blocked++;record(symbol,'BLOCKED',{reason:claim.reason||'DURABLE_SLOT_OR_DAILY_BUDGET_UNAVAILABLE'});return;}
    }catch{scheduler.releaseUnspent?.(trigger);persistenceFailures++;blocked++;record(symbol,'BLOCKED',{reason:'DURABLE_BUDGET_UNAVAILABLE'});return;}
   }
   const primary=brain.analyze(ctx);
   try{onComparison(ctx,primary);}catch{}
   const result=await primary;
   const critic=reviewDecision(ctx,result.plan);
   if(result.status!=='RESEARCH_ANALYSIS_ONLY'||!result.plan){
    const reason=(result.reasons||['AI_ANALYSIS_FAILED']).join(',');
    if(reason==='AI_REQUEST_TIMEOUT')scheduler.noteTimeout?.({...trigger,failedAt:clock()});
    blocked++;record(symbol,'BLOCKED',{reason,...(reason==='AI_REQUEST_TIMEOUT'?{
     recovery:'NEXT_ELIGIBLE_WINDOW',summaryAr:'انتهت مهلة المحلّل. يستمر فحص الشموع، وتُراجع بيانات جديدة في النافذة التالية.'}:{})});
   }else{
    completed++;
    record(symbol,'ANALYZED',{stance:result.plan.stance,
     confidence:result.plan.confidence,
     timeHorizonMinutes:result.plan.timeHorizonMinutes,
     closedBarAt:utc(trigger.closedBarTime),
     trigger:trigger.reason,schedulingEvidence:trigger.schedulingEvidence||null,decisionPolicyVersion:policy,waitReassessment:result.plan.stance==='WAIT'?(result.plan.riskNotes||'').slice(0,240):null,reasonSummary:(result.plan.thesis||'').slice(0,180),
     evidenceCount:result.plan.evidence?.length||0,fusionEvidenceVersion:ctx.fusionEvidence.version,...(goldAdvisoryAudit?{goldAdvisory:goldAdvisoryAudit}:{}),...(btcAudit?{btcContext:btcAudit}:{}),critic,simulationOnly:true});
   }
   const journal=journalProvider();
   let auditable=false;
   if(journal?.saveAnalysis){
    try{
     const saved=await journal.saveAnalysis({symbol,closedBarAt:trigger.closedBarTime,
      trigger:trigger.reason,status:result.status,decisionPolicyVersion:policy,
      stance:result.plan?.stance||null,
      confidence:result.plan?.confidence??null,
      reasonCodes:result.reasons||[],analyzedAt:clock(),plan:result.plan||null,critic,
      researchEvidence:{...(routed?{setup:ctx.setup}:{}),...(review.chart?{chart:chartAudit(review.chart)}:{}),...(btcAudit?{btcContext:btcAudit}:{}),...(goldAdvisoryAudit?{goldAdvisory:goldAdvisoryAudit}:{}),version:ctx.fusionEvidence.version,regime:ctx.fusionEvidence.adaptive?.regime,candidate:ctx.fusionEvidence.adaptive?.candidate,lwPolicy:ctx.fusionEvidence.larryWilliams?.version,lwStatus:ctx.fusionEvidence.larryWilliams?.status,lwCandidate:ctx.fusionEvidence.larryWilliams?.candidate||null}});
     auditable=saved?.inserted===true;
     if(auditable&&result.status==='RESEARCH_ANALYSIS_ONLY'&&result.plan){
      persistedDecisions++;
      watches[symbol].remember(clean,technicalEvidence,review.chart,result.plan.stance);
      lastPersistedBySymbol[symbol]={closedBarAt:utc(trigger.closedBarTime),persistedAt:utc(clock()),stance:result.plan.stance,decisionPolicyVersion:policy};
     }
    }catch{persistenceFailures++;record(symbol,'PERSISTENCE_FAILED',
       {reason:'ISOLATED_RESEARCH_JOURNAL_WRITE_FAILED'});}
   }
   // Only a successfully persisted, unique, research-only decision can
   // reach the separate DEMO intent gate. A model never calls a broker.
   if(auditable&&result.status==='RESEARCH_ANALYSIS_ONLY'&&result.plan){
    if(routed&&result.plan.stance!=='WAIT'&&result.plan.stance!==
       (review.chart.route.choice.side==='UP'?'BUY_WATCH':'SELL_WATCH')){
     blocked++;record(symbol,'BLOCKED',{reason:'MODEL_SETUP_MISMATCH'});return;
    }
    try{
     if(latestSnapshot){
      const current=latestSnapshot(symbol);
      if(!current||current.symbol!==symbol||current.accountLogin!==clean.accountLogin||
          current.brokerServer!==clean.brokerServer||current.brokerSymbol!==clean.brokerSymbol||
          current.accountType!=='DEMO'||current.environment!==clean.environment||
          current.executionEnabled!==false||current.candlesM5?.at(-1)?.time!==trigger.closedBarTime||
          ['open','high','low','close'].some(k=>current.candlesM5.at(-1)[k]!==clean.candlesM5.at(-1)[k])){
       blocked++;record(symbol,'BLOCKED',{reason:'ANALYSIS_INPUT_CHANGED',closedBarAt:utc(trigger.closedBarTime)});return;
      }
     }
     onPlan({symbol,plan:result.plan,features:ctx.technicalEvidence,
       closedBarTime:trigger.closedBarTime,...(routed?{
        setup:review.chart.route.choice,reviewBars:clean.candlesM5.slice(-22)}:{})},clean);
    }catch{blocked++;record(symbol,'BLOCKED',{reason:'DEMO_INTENT_GATE_FAILED'});}
   }
  }catch{
   blocked++;record(symbol,'BLOCKED',{reason:'RESEARCH_RUNTIME_ERROR'});
  }finally{active.delete(symbol);}
 }
 function onSnapshot(s){
  if(!enabled)return {scheduled:false,reason:'AUTO_RESEARCH_DISABLED',...noOrders};
  if(!s||!['XAUUSD','BTCUSD'].includes(s.symbol))
   return {scheduled:false,reason:'UNSUPPORTED_SYMBOL',...noOrders};
  const symbol=s.symbol,now=clock();
  const diag=scheduleDiagnostics[symbol]??={};
  diag.lastSnapshotAt=utc(now);
  const checked=validateIsolatedDemoSnapshot(s,now);
  diag.snapshotIssues=(checked.errors??[]).filter(code=>/^[A-Z][A-Z0-9_]{1,63}$/.test(code)).slice(0,8);
  if(checked.status!=='VALIDATED_RESEARCH_SENSOR'||!checked.safe.multiTimeframeVerified){
   blocked++;record(symbol,'BLOCKED',{reason:'INVALID_BROKER_SNAPSHOT'});
   diag.lastSnapshotReason='INVALID_BROKER_SNAPSHOT';
   return {scheduled:false,reason:'INVALID_BROKER_SNAPSHOT',...noOrders};
  }
  const depth=checked.safe;
  // The MT5 EA sends a tiny signed heartbeat between complete M5 snapshots.
  // A heartbeat must never spend AI tokens on 2-16 bars or consume a candle trigger.
  diag.depth=Object.fromEntries(Object.keys(durations).map(tf=>[tf,depth['candles'+tf].length]));
  if(depth.candlesM5.length<205||depth.candlesM15.length<30||
     depth.candlesH1.length<30||depth.candlesH4.length<25)
   {diag.lastSnapshotReason='WAITING_DEEP_CLOSED_BARS';return {scheduled:false,reason:'WAITING_DEEP_CLOSED_BARS',...noOrders};}
  diag.lastDeepDepth={...diag.depth};
  diag.lastDeepAt=utc(now);
  diag.lastDeepBarAt=utc(depth.candlesM5.at(-1).time);
  const review=watches[symbol].track(depth,now,multiTimeframeFeatures(depth),spreadLimits[symbol]);
  if(review.error&&(routed||review.error==='REGRESSED_M5'||scheduler.config?.opportunityPaced)){
   diag.lastDeepReason=diag.lastSnapshotReason=review.error;
   return {scheduled:false,reason:review.error,...noOrders};
  }
  if(active.has(symbol)){diag.lastSnapshotReason='MODEL_BUSY_FOR_SYMBOL';return {scheduled:false,reason:'MODEL_BUSY_FOR_SYMBOL',...noOrders};}
  const clean=checked.safe;
  const bars=Object.fromEntries(Object.keys(durations).map(tf=>[tf,clean['candles'+tf]]));
  // Leave the slot free for the first confirmed structure on a fresh close.
  const pause=brains[symbol]?.pauseStatus?.();
  diag.providerPause=pause??null;
  const reason=pause?.reason||(routed?review.chart.blocker:null);
  if(reason){
   diag.lastDeepReason=diag.lastSnapshotReason=reason;
   return {scheduled:false,reason,...noOrders};
  }
  const trigger=scheduler.consider({symbol,now,quote:{bid:clean.bid,ask:clean.ask,
   time:clean.timestamp},bars,news:[],...(routed?{chart:review.chart}:{})});
  diag.lastDeepReason=trigger.reason;diag.lastSnapshotReason=trigger.reason;
  if(trigger.callAI){
   diag.lastSchedulingEvidence=trigger.schedulingEvidence||null;
   diag.lastScheduledBarAt=utc(trigger.closedBarTime);
  }
  if(!trigger.callAI)return {scheduled:false,reason:trigger.reason,...noOrders};
  active.add(symbol);scheduled++;
  record(symbol,'SCHEDULED',{trigger:trigger.reason,closedBarAt:utc(trigger.closedBarTime)});
  const task=Promise.resolve().then(()=>analyzeOne(s,trigger,review));
  tasks.add(task);void task.finally(()=>tasks.delete(task));
  return {scheduled:true,reason:trigger.reason,...noOrders};
 }
 async function flush(){await Promise.allSettled([...tasks]);}
 function report(){
  return {status:!enabled?'DISABLED':completed?'SHADOW_ANALYSIS_OBSERVED':
   active.size?'AWAITING_AI_RESULT':blocked?'ANALYSIS_BLOCKED':'AWAITING_VERIFIED_M5_TRIGGER',
   enabled,decisionPolicyVersion:policy,mode:'AUTHENTICATED_DEMO_SHADOW_ONLY',scheduled,completed,blocked,
   chartWatch:watchReport(),persistenceFailures,persistedDecisions,lastPersistedBySymbol:structuredClone(lastPersistedBySymbol),active:[...active],lastBySymbol,scheduleDiagnostics:structuredClone(scheduleDiagnostics),
   newsTradingEnabled:false,brokerOrderRoutes:false,...noOrders};
 }
 return {onSnapshot,report,flush};
}
