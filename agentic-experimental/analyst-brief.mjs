// Read-only analyst handover. Never invokes a model or makes an execution decision.
const frames=['M5','M15','H1','H4'];
const stances=['BUY_WATCH','SELL_WATCH','WAIT'];
const clean=x=>typeof x==='string'&&x.trim()?x.trim().slice(0,700):null;
const utc=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?new Date(x).toISOString():null;
const code=x=>typeof x==='string'&&/^[A-Z][A-Z0-9_]{0,63}$/.test(x)?x:null;
export function makeAnalystBrief({cycle,market,latestQuote,now}={}){
 const qa=utc(latestQuote?.at), nq=utc(now);
 const age=qa&&nq?(Date.parse(nq)-Date.parse(qa))/1000:null;
 const hasFreshMarket=market?.status==='SENSOR_OBSERVED'&&age!==null&&age>=0&&age<=6;
 const candleCounts=Object.fromEntries(frames.map(f=>{
  const n=market?.candleCounts?.[f];return [f,Number.isSafeInteger(n)&&n>=0?n:null];
 }));
 const depth=Object.values(candleCounts);
 const marketState=!hasFreshMarket?'CURRENT_FEED_UNVERIFIED':depth.some(n=>n===null)?'CANDLE_DEPTH_UNREPORTED':
  depth.some(n=>n<200)?'INCOMPLETE_EMA200_HISTORY':'EMA200_HISTORY_AVAILABLE';
 const decision=stances.includes(cycle?.stance)?cycle.stance:null;
 const analysisState=cycle?.analysisIssue?.stage==='PERSISTENCE_FAILED'?'NOT_PERSISTED':
  !decision?(cycle?.analysisIssue?'ANALYSIS_BLOCKED':cycle?.scheduledAt?'QUEUED_FOR_ANALYSIS':'NO_ANALYSIS_OBSERVED'):'ANALYZED';
 const thesis=clean(cycle?.thesis), opposite=clean(cycle?.alternative);
 const invalidation=clean(cycle?.invalidation), nextReview=decision==='WAIT'?clean(cycle?.riskNotes):null;
 const horizon=Number.isSafeInteger(cycle?.horizon)&&cycle.horizon>=1&&cycle.horizon<=60?cycle.horizon:null;
 const notes=[];
 if(decision&&!thesis)notes.push('MISSING_THESIS');
 if(decision&&!opposite)notes.push('MISSING_COUNTERTHESIS');
 if(decision&&!invalidation)notes.push('MISSING_INVALIDATION');
 if(decision==='WAIT'&&!nextReview)notes.push('MISSING_WAIT_REASSESSMENT');
 if(decision&&horizon===null)notes.push('MISSING_HORIZON');
 const watch=decision==='BUY_WATCH'||decision==='SELL_WATCH';
 const outcome=cycle?.evaluation;
 const scored=watch&&outcome?.status==='SCORED'&&typeof outcome.hit==='boolean';
 return {
  version:1, market:{state:marketState,latestQuoteAt:qa,latestQuoteAgeSeconds:age,candleCounts,
   note:'CURRENT_FEED_NOT_HISTORICAL_CYCLE_INPUT'},
  analysis:{cycleId:cycle?.id??null,at:utc(cycle?.analyzedAt),state:analysisState,
   journalEvidence:cycle?.fromJournal===true?'JOURNAL_RECORD':'NOT_VERIFIED_BY_THIS_VIEW',
   stance:decision,thesis,counterThesis:opposite,invalidation,nextReview,horizonMinutes:horizon,
   confidence:Number.isFinite(cycle?.confidence)&&cycle.confidence>=0&&cycle.confidence<=1?cycle.confidence:null,
   confidenceMeaning:'EVIDENCE_STRENGTH_NOT_WIN_PROBABILITY',evidenceGaps:notes},
  review:{method:code(cycle?.comparison?.method),agreement:code(cycle?.comparison?.agreement),
   state:decision==='WAIT'?'WAIT_NOT_DIRECTIONALLY_SCORED':scored?'DIRECTION_SCORED':
    watch?'DIRECTION_OUTCOME_UNVERIFIED':'NO_DIRECTIONAL_DECISION',
   directionHit:scored?outcome.hit:null,at:scored?utc(outcome.at):null,profitabilityMeasured:false},
  execution:{gate:cycle?.risk?.status==='ACCEPTED'?'INTENT_ACCEPTED':
    cycle?.risk?.status==='BLOCKED'?'BLOCKED':'NOT_OBSERVED',
   reason:code(cycle?.risk?.code),delivery:code(cycle?.delivery?.status),ack:code(cycle?.ack?.status),
   note:'THIS_REPORT_DOES_NOT_VERIFY_A_FILL_OR_AUTHORIZE_EXECUTION'},
  executionAllowed:false,ordersCreated:0
 };
}
