// Disabled-by-default isolated Postgres journal adapter.
import {readFile} from 'node:fs/promises';
import {createOpenStore} from './gold-open-paper.mjs';
import {createLWStore,LW_POLICY} from './lw-momentum20.mjs';
import {routes,ROUTED_POLICY} from './strategy-routes.mjs';
import {chartAudit} from './chart-review.mjs';
import {DECISION_POLICY_VERSION} from './research-brain.mjs';
import {createGoldH4Store} from './gold-h4-research.mjs';
import {createPortfolioStore} from './paper-portfolio.mjs';
import {createProfitabilityStore} from './ai-profitability.mjs';
import {statisticalReview} from './statistical-review.mjs';
import {createFusionStore} from './fusion-ab-store.mjs';
import {createDurableForwardStore} from './phase8-durable-forward.mjs';
import {parseComparable} from './news-surprise.mjs';
// Requires explicit isolated DATABASE URL, 'pg' package at runtime and schema migration.
// No automatic connection to any production database.
export const ISOLATED_DB_NAME='nabd_agentic_research_test';
const REPLACEMENT_DB_NAME='nabd_agentic_research_demo_dec11';
const REPLACEMENT_DB_HOST='dpg-dcdqutd6e07s73a33k00-a';
export function verifyResearchDatabaseTarget(parsed){
 const name=parsed.pathname.slice(1);
 if(name===ISOLATED_DB_NAME)return ISOLATED_DB_NAME;
 if(name===REPLACEMENT_DB_NAME&&parsed.hostname===REPLACEMENT_DB_HOST)return REPLACEMENT_DB_NAME;
 throw Error('WRONG_DATABASE_FAIL_CLOSED');
}
export function assertIsolatedDatabase(name,expected=ISOLATED_DB_NAME){
 if(![ISOLATED_DB_NAME,REPLACEMENT_DB_NAME].includes(expected)||name!==expected)throw Error('WRONG_DATABASE_FAIL_CLOSED');
}
export function createResearchJournal({query,clock,expectedDatabase=ISOLATED_DB_NAME}={}){
 if(typeof query!=='function')throw Error('JOURNAL_QUERY_REQUIRED');
 let verified=false;
 const durable=createDurableForwardStore({query,clock});
 const paper=createProfitabilityStore({query,clock});
 const portfolio=createPortfolioStore({query,clock});
 const goldH4=createGoldH4Store({query,clock});
 const lw=createLWStore({query});
 const goldOpen=createOpenStore({query,clock});
 const fusion=createFusionStore({query,clock});
 async function verify(){
  const result=await query('SELECT current_database() AS database_name',[]);
  assertIsolatedDatabase(result?.rows?.[0]?.database_name,expectedDatabase);
  verified=true;
  return {connected:true,database:expectedDatabase};
 }
 function ensure(){if(!verified)throw Error('JOURNAL_NOT_VERIFIED');}
 async function saveForecast({provider,id,scheduledAt,observedAt,raw,unit=null,numeric=null}){
  ensure();
  if(!provider||!id||!raw||!Number.isSafeInteger(scheduledAt)||
     !Number.isSafeInteger(observedAt)||observedAt>=scheduledAt)
     throw Error('INVALID_PRE_RELEASE_FORECAST');
  const result=await query(
   'INSERT INTO agentic_research.forecast_snapshots (event_provider,provider_event_id,scheduled_at,first_observed_at,forecast_raw,forecast_numeric,forecast_unit) VALUES ($1,$2,to_timestamp($3),to_timestamp($4),$5,$6,$7) ON CONFLICT DO NOTHING RETURNING forecast_raw',
   [provider,id,scheduledAt,observedAt,raw,numeric,unit]);
  return {inserted:result?.rowCount===1};
 }
 async function firstForecast({provider,id,scheduledAt}){
  ensure();
  const result=await query(
   'SELECT forecast_raw, EXTRACT(EPOCH FROM first_observed_at)::bigint AS observed_at FROM agentic_research.forecast_snapshots WHERE event_provider=$1 AND provider_event_id=$2 AND scheduled_at=to_timestamp($3)',
   [provider,id,scheduledAt]);
  const row=result?.rows?.[0];return row?{raw:row.forecast_raw,observedAt:Number(row.observed_at)}:null;
 }
 async function firstActual({provider,id,scheduledAt}){
  ensure();
  const result=await query('SELECT actual_raw, EXTRACT(EPOCH FROM first_observed_at)::bigint AS observed_at FROM agentic_research.actual_observations WHERE event_provider=$1 AND provider_event_id=$2 AND scheduled_at=to_timestamp($3)',[provider,id,scheduledAt]);
  const row=result?.rows?.[0];return row?{raw:row.actual_raw,observedAt:Number(row.observed_at)}:null;
 }
 async function saveActual({provider,id,scheduledAt,observedAt,raw,unit=null,numeric=null,previousRaw=null}){
  ensure();
  if(!provider||!id||!raw||!Number.isSafeInteger(scheduledAt)||
     !Number.isSafeInteger(observedAt)||observedAt<scheduledAt||
     (previousRaw!==null&&(typeof previousRaw!=='string'||previousRaw.length>80)))
    throw Error('INVALID_ACTUAL_OBSERVATION');
  const result=await query(
   'INSERT INTO agentic_research.actual_observations (event_provider,provider_event_id,scheduled_at,first_observed_at,actual_raw,actual_numeric,actual_unit,provenance,previous_raw) VALUES ($1,$2,to_timestamp($3),to_timestamp($4),$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING actual_raw',
   [provider,id,scheduledAt,observedAt,raw,numeric,unit,'VENDOR_FIRST_OBSERVED_NOT_OFFICIAL_RELEASE',previousRaw]);
  return {inserted:result?.rowCount===1};
 }

 async function saveAnalysis({symbol,closedBarAt,analyzedAt,trigger,status,stance=null,
  confidence=null,reasonCodes=[],plan=null,researchEvidence=null,critic=null,decisionPolicyVersion=null}={}){
  ensure();
  if(!['XAUUSD','BTCUSD'].includes(symbol)||
     !Number.isSafeInteger(closedBarAt)||closedBarAt<=0||
     !Number.isSafeInteger(analyzedAt)||analyzedAt<closedBarAt||
     typeof trigger!=='string'||trigger.length<1||trigger.length>64||
     typeof status!=='string'||status.length<1||status.length>80||
     (stance!==null&&!['BUY_WATCH','SELL_WATCH','WAIT'].includes(stance))||
     (confidence!==null&&(!Number.isFinite(confidence)||confidence<0||confidence>1))||
     !Array.isArray(reasonCodes)||reasonCodes.length>10||
     reasonCodes.some(x=>typeof x!=='string'||x.length>100))
   throw Error('INVALID_ISOLATED_ANALYSIS');
  const summary=plan&&typeof plan==='object'?{
   thesis:typeof plan.thesis==='string'?plan.thesis.slice(0,1000):null,
   counterThesis:typeof plan.counterThesis==='string'?plan.counterThesis.slice(0,1000):null,
   evidence:Array.isArray(plan.evidence)?plan.evidence.filter(x=>typeof x==='string')
     .slice(0,8).map(x=>x.slice(0,240)):[],
   invalidation:typeof plan.invalidation==='string'?plan.invalidation.slice(0,1000):null,
   riskNotes:typeof plan.riskNotes==='string'?plan.riskNotes.slice(0,1000):null,
   timeHorizonMinutes:Number.isSafeInteger(plan.timeHorizonMinutes)?plan.timeHorizonMinutes:null
  }:{};
  if(decisionPolicyVersion!==null){
   if(!['V6_EVIDENCE_BALANCED','V7_SESSION_STRUCTURE','V8_LW_MOMENTUM20','V9_GOLD_OFFICIAL_ADVISORY',ROUTED_POLICY,DECISION_POLICY_VERSION].includes(decisionPolicyVersion))throw Error('INVALID_DECISION_POLICY_VERSION');
   summary.decisionPolicyVersion=decisionPolicyVersion;
  }
  if(critic){
   const allowed=['INVALID_PLAN','INCOMPLETE_TECHNICAL_EVIDENCE','REGIME_UNVERIFIED','REGIME_CONFLICT','VOLATILITY_EXPANSION','HIGHER_FRAME_COUNTERTREND','OPPOSITE_MARKET_REGIME','PRICE_REJECTION_AGAINST_STANCE','MISSING_MODEL_EVIDENCE','MISSING_COUNTER_THESIS','MISSING_INVALIDATION','SPREAD_OR_ATR_UNFAVORABLE','LIVE_NEWS_NOT_AVAILABLE'];
   if(critic.version!=='CRITIC_V1'||!['UNAVAILABLE','REVIEWED'].includes(critic.status)||!Array.isArray(critic.flags)||critic.flags.length>allowed.length||critic.flags.some(x=>!allowed.includes(x)))throw Error('INVALID_CRITIC_METADATA');
   summary.critic={version:critic.version,status:critic.status,flags:[...new Set(critic.flags)],executionPermission:false};
  }
  // Only bounded, enumerated metadata; no raw market snapshots or account IDs.
  if(researchEvidence){
   const {version,regime,candidate}=researchEvidence;
   if(!['FUSION_STYLE_EVIDENCE_V3','FUSION_STYLE_EVIDENCE_V4','FUSION_STYLE_EVIDENCE_V5'].includes(version)||
    !['UNVERIFIED','VOLATILITY_EXPANSION','TREND_UP','TREND_DOWN','RANGE_OR_MIXED','CONFLICT'].includes(regime)||
    !['WAIT','BREAKOUT_RETEST','TREND_PULLBACK_RESEARCH','RANGE_REJECTION_RESEARCH'].includes(candidate))
    throw Error('INVALID_RESEARCH_EVIDENCE_METADATA');
   summary.researchEvidence={version,regime,candidate};
   if(decisionPolicyVersion===ROUTED_POLICY){
    const {name,side}=researchEvidence.setup??{};
    if(!routes.includes(name)||!['UP','DOWN'].includes(side))throw Error('INVALID_SETUP');
    summary.researchEvidence.setup={name,side};
   }
   if(researchEvidence.chart)summary.researchEvidence.chart=chartAudit(researchEvidence.chart);
   // Preserve bounded advisory availability without copying provider payloads.
   if(researchEvidence.btcContext && symbol==='BTCUSD'){
    const {activity,activitySource,volatility}=researchEvidence.btcContext;
    if(['AVAILABLE','NO_CONSISTENT_BROKER_VOLUME','M5_WINDOW_UNAVAILABLE'].includes(activity)&&
       [null,'BROKER_REPORTED_REAL_VOLUME','BROKER_TICK_ACTIVITY_PROXY'].includes(activitySource)&&
       ['AVAILABLE','H1_WINDOW_UNAVAILABLE'].includes(volatility))
      summary.researchEvidence.btcContext={activity,activitySource,volatility};
   }
   if(researchEvidence.goldAdvisory && symbol==='XAUUSD'){
    const {bls,fedPublished,usdDaily,realYieldDaily}=researchEvidence.goldAdvisory;
    if(['SCHEDULED_EVENT_WINDOW','NO_NEARBY_TRACKED_EVENT','UNVERIFIED'].includes(bls)&&
       [fedPublished,usdDaily,realYieldDaily].every(x=>typeof x==='boolean'))
      summary.researchEvidence.goldAdvisory={bls,fedPublished,usdDaily,realYieldDaily,liveNews:false};
   }
   const {lwPolicy,lwStatus,lwCandidate}=researchEvidence;
   if(lwPolicy!==undefined||lwStatus!==undefined||lwCandidate!==undefined){
    const statuses=['GOLD_RESEARCH_ONLY','WAITING_VERIFIED_BROKER_D1','WAITING_CLOSED_M5','WAITING_CONTIGUOUS_SESSION_M5','D1_M5_OPEN_MISMATCH','INVALID_PREVIOUS_RANGE','INVALID_PROJECTED_LEVELS','NO_ALIGNED_CROSS','OBSERVED_CANDIDATE','CANDIDATE_QUOTE_BLOCKED'];
    const hasCandidate=['OBSERVED_CANDIDATE','CANDIDATE_QUOTE_BLOCKED'].includes(lwStatus);
    if(lwPolicy!==LW_POLICY||!statuses.includes(lwStatus)||(hasCandidate?!['BUY','SELL'].includes(lwCandidate):lwCandidate!==null)||
       (symbol==='BTCUSD'&&lwStatus!=='GOLD_RESEARCH_ONLY')||(symbol==='XAUUSD'&&lwStatus==='GOLD_RESEARCH_ONLY'))
     throw Error('INVALID_LW_RESEARCH_METADATA');
    Object.assign(summary.researchEvidence,{lwPolicy,lwStatus,lwCandidate});
   }
  }
  const r=await query(
   'INSERT INTO agentic_research.shadow_analysis_decisions (symbol,closed_bar_at,analyzed_at,trigger,analysis_status,stance,confidence,reason_codes,plan_summary) VALUES ($1,to_timestamp($2),to_timestamp($3),$4,$5,$6,$7,$8,$9::jsonb) ON CONFLICT DO NOTHING RETURNING symbol',
   [symbol,closedBarAt,analyzedAt,trigger,status,stance,confidence,reasonCodes,JSON.stringify(summary)]);
  return {inserted:r?.rowCount===1};
 }
 async function viewDecisions(id) {
  ensure();
  const cut = id?.lastIndexOf('-') ?? -1;
  const selected = cut > 0 ? id.slice(0,cut) : null;
  const epoch = cut > 0 ? Number(id.slice(cut+1)) : 0;
  const result = await query(`
   WITH recent AS (
    (SELECT * FROM agentic_research.shadow_analysis_decisions WHERE symbol='XAUUSD' ORDER BY closed_bar_at DESC LIMIT 24)
    UNION ALL
    (SELECT * FROM agentic_research.shadow_analysis_decisions WHERE symbol='BTCUSD' ORDER BY closed_bar_at DESC LIMIT 24)
    UNION
    (SELECT * FROM agentic_research.shadow_analysis_decisions WHERE symbol=$1 AND closed_bar_at=to_timestamp($2))
   )
   SELECT d.symbol, EXTRACT(EPOCH FROM d.closed_bar_at)::bigint AS bar, d.analyzed_at, d.trigger,
    d.analysis_status, d.stance, d.confidence, d.reason_codes, d.plan_summary,
    f.ema_stance, f.agreement, f.outcome_status, f.outcome_tick_at, f.direction, f.hit
   FROM recent d LEFT JOIN agentic_research.demo_forward_evaluations f
     ON d.symbol=f.symbol AND d.closed_bar_at=f.closed_bar_at ORDER BY d.analyzed_at DESC`,[selected,epoch]);
  return result.rows;
 }
 async function saveOperationalEvent({source,stage,symbol=null,reason=null,observedAt}={}){
  ensure();
  const code=x=>typeof x==='string'&&/^[A-Z][A-Z0-9_]{1,79}$/.test(x);
  if(!['BRAIN','TRADE','ACK','SENSOR'].includes(source)||!code(stage)||
     (symbol!==null&&!['XAUUSD','BTCUSD'].includes(symbol))||
     (reason!==null&&!code(reason))||
     !Number.isSafeInteger(observedAt)||observedAt<=0)
   throw Error('INVALID_OPERATIONAL_EVENT');
  const result=await query(
   'INSERT INTO agentic_research.demo_operational_events (source,stage,symbol,reason_code,observed_at) VALUES ($1,$2,$3,$4,to_timestamp($5)) RETURNING id',
   [source,stage,symbol,reason,observedAt]);
  return {inserted:result?.rowCount===1};
 }
 async function operationalReport(){
  ensure();
  const [recent,groups]=await Promise.all([
   query('SELECT source,stage,symbol,reason_code,observed_at FROM agentic_research.demo_operational_events ORDER BY id DESC LIMIT 40',[]),
   query('SELECT source,stage,reason_code,COUNT(*)::bigint AS total FROM agentic_research.demo_operational_events GROUP BY source,stage,reason_code ORDER BY source,stage,reason_code',[])
  ]);
  const counts=(groups.rows||[]).map(x=>({source:x.source,stage:x.stage,
   reason:x.reason_code||null,total:Number(x.total)}));
  return {status:'PERSISTED_ISOLATED_AUDIT',storage:'ISOLATED_POSTGRESQL',
   total:counts.reduce((a,b)=>a+b.total,0),counts,
   recent:(recent.rows||[]).map(x=>({source:x.source,stage:x.stage,
    symbol:x.symbol||null,reason:x.reason_code||null,
    at:new Date(x.observed_at).toISOString()})),
   containsAccountIdentifiers:false,containsCredentials:false,
   containsBrokerTickets:false,canTriggerTrades:false};
 }

 async function calendarEvidenceReport(){
  ensure();
  const queryText="SELECT a.provider_event_id AS id,a.scheduled_at,a.first_observed_at AS actual_observed_at,a.actual_raw,a.previous_raw,f.first_observed_at AS forecast_observed_at,f.forecast_raw FROM agentic_research.actual_observations a LEFT JOIN agentic_research.forecast_snapshots f ON f.event_provider=a.event_provider AND f.provider_event_id=a.provider_event_id AND f.scheduled_at=a.scheduled_at WHERE a.event_provider=$1 ORDER BY a.first_observed_at DESC LIMIT 25";
  const r=await query(queryText,['TRADING_ECONOMICS_STREAM']);
  const events=(r.rows||[]).map(e=>{
   const actual=parseComparable(e.actual_raw||''),forecast=parseComparable(e.forecast_raw||''),
    previous=parseComparable(e.previous_raw||'');
   const scheduled=Math.floor(new Date(e.scheduled_at).getTime()/1000);
   const seen=Math.floor(new Date(e.actual_observed_at).getTime()/1000);
   const before=e.forecast_observed_at?
    Math.floor(new Date(e.forecast_observed_at).getTime()/1000):null;
   const comparable=!!actual&&!!forecast&&!!previous&&
     actual.unit===forecast.unit&&actual.unit===previous.unit;
   const pointInTime=comparable&&before!==null&&before<scheduled&&seen>=scheduled;
   return {id:e.id,scheduledAt:new Date(e.scheduled_at).toISOString(),
    firstActualObservedAt:new Date(e.actual_observed_at).toISOString(),
    forecastObservedAt:e.forecast_observed_at?new Date(e.forecast_observed_at).toISOString():null,
    actual:e.actual_raw,forecast:e.forecast_raw||null,previous:e.previous_raw||null,
    dataStatus:pointInTime?'ALL_THREE_WITH_PRE_RELEASE_BASELINE':'INCOMPLETE_OR_NO_PRE_RELEASE_BASELINE',
    difference:pointInTime?actual.value-forecast.value:null,
    observationSecondsAfterScheduled:seen-scheduled,
    independentProviderLatencyVerified:false,officialPublicationTimestampVerified:false};
  });
  return {status:'POINT_IN_TIME_RESEARCH_ARCHIVE',source:'TRADING_ECONOMICS_STREAM',
   observedEvents:events.length,completeEvents:events.filter(e=>e.difference!==null).length,
   events,brokerReactionVerified:false,realTimeTradingAuthorized:false};
 }
 async function saveBrokerHistoryProof({intentId,symbol,dealTicket,observedAt}={}){
  ensure();
  const idValid=typeof intentId==='string' &&
    intentId.startsWith(symbol+'-')&&intentId.length===symbol.length+11&&
    /^[0-9]{10}$/.test(intentId.slice(symbol.length+1));
  if(!['XAUUSD','BTCUSD'].includes(symbol)||!idValid||
     !Number.isSafeInteger(dealTicket)||dealTicket<=0||
     !Number.isSafeInteger(observedAt)||observedAt<=0)
   throw Error('INVALID_BROKER_HISTORY_PROOF');
  const r=await query(
   'INSERT INTO agentic_research.demo_broker_history_proofs (intent_id,symbol,deal_ticket,observed_at) VALUES ($1,$2,$3,to_timestamp($4)) ON CONFLICT DO NOTHING RETURNING intent_id',
   [intentId,symbol,dealTicket,observedAt]);
  return {inserted:r?.rowCount===1};
 }
 async function brokerHistoryProofReport(){
  ensure();
  const rows=await query('SELECT intent_id,symbol,deal_ticket,observed_at FROM agentic_research.demo_broker_history_proofs ORDER BY observed_at DESC LIMIT 25',[]);
  const total=await query('SELECT count(*)::int AS n FROM agentic_research.demo_broker_history_proofs',[]);
  return {status:'ISOLATED_MT5_HISTORY_CROSSCHECK',
   source:'SEPARATE_SIGNED_DEMO_MT5_SENSOR',brokerSigned:false,
   total:total.rows[0]?.n||0,verifiedByIndependentBroker:false,
   recent:rows.rows.map(x=>({intentId:x.intent_id,symbol:x.symbol,
    brokerDealTicket:Number(x.deal_ticket),observedAt:new Date(x.observed_at).toISOString()}))};
 }
 async function reservePrimarySlot({symbol,slotStart}={}){
  ensure();
  const now=(clock||(()=>Math.floor(Date.now()/1000)))();
  if(!['XAUUSD','BTCUSD'].includes(symbol)||!Number.isSafeInteger(slotStart)||slotStart<=0||slotStart%2880!==0||!Number.isSafeInteger(now)||now<slotStart||now>=slotStart+2880)return {inserted:false,reason:'INVALID_SLOT'};
  const r=await query('SELECT agentic_research.claim_primary_analysis_slot_v2($1,$2,$3) AS reason',[symbol,slotStart,now]);
  const reason=r.rows?.[0]?.reason;
  if(!['RESERVED','INVALID_SLOT','SLOT_ALREADY_RESERVED','GLOBAL_DAILY_LIMIT','SYMBOL_DAILY_LIMIT'].includes(reason))throw Error('UNKNOWN_SLOT_CLAIM_RESULT');
  return {inserted:reason==='RESERVED',reason};
 }
 async function recentTimeouts(){
  ensure();
  const now=(clock||(()=>Math.floor(Date.now()/1000)))();
  const current=now-now%2880;
  const r=await query(`SELECT s.symbol,s.slot_start,extract(epoch from d.closed_bar_at)::bigint AS bar,
    extract(epoch from d.analyzed_at)::bigint AS failed
    FROM agentic_research.primary_analysis_slots s
    JOIN agentic_research.shadow_analysis_decisions d ON d.symbol=s.symbol
      AND d.analyzed_at BETWEEN to_timestamp(s.reserved_at) AND to_timestamp(s.reserved_at+60)
    WHERE s.slot_start BETWEEN $1 AND $2 AND d.analysis_status='BLOCKED'
      AND d.reason_codes=ARRAY['AI_REQUEST_TIMEOUT']::text[]
      AND NOT EXISTS (SELECT 1 FROM agentic_research.primary_analysis_slots n
        WHERE n.symbol=s.symbol AND n.slot_start>s.slot_start)`,[current-2880,current]);
  return r.rows.map(x=>({symbol:x.symbol,slotStart:Number(x.slot_start),closedBarTime:Number(x.bar),failedAt:Number(x.failed)}));
 }
 async function primarySlotReport(){
  ensure();const now=(clock||(()=>Math.floor(Date.now()/1000)))();const day=now-now%86400;
  const r=await query('SELECT symbol,count(*)::integer AS attempts FROM agentic_research.primary_analysis_slots WHERE slot_start >= $1 AND slot_start < $2 GROUP BY symbol',[day,day+86400]);
  return {day:new Date(day*1000).toISOString().slice(0,10),counts:Object.fromEntries(['XAUUSD','BTCUSD'].map(s=>[s,r.rows.find(x=>x.symbol===s)?.attempts||0])),limitPerSymbol:30};
 }
 async function saveLifecycleAnchor(a){
  ensure();
  const r=await query('INSERT INTO agentic_research.demo_lifecycle_anchors(intent_id,symbol,feed,entry_ticket,opened_at,side,volume) SELECT $1,$2,$3,$4,$5,$6,$7 WHERE EXISTS (SELECT 1 FROM agentic_research.demo_broker_history_proofs WHERE intent_id=$1 AND symbol=$2 AND deal_ticket=$4::bigint) ON CONFLICT DO NOTHING RETURNING intent_id',[a.intentId,a.symbol,a.feed,a.dealTicket,a.openedAt,a.side,a.volume]);
  return {inserted:r.rowCount===1};
 }
 async function saveClosedPosition(p){
  ensure();
  const r=await query(`INSERT INTO agentic_research.demo_closed_positions(intent_id,feed,position_id,closed_at,currency,gross_profit,commission,swap,fee,net,exit_count)
   SELECT intent_id,feed,$1,$2,$3,$4,$5,$6,$7,$8,$9 FROM agentic_research.demo_lifecycle_anchors
   WHERE symbol=$10 AND feed=$11 AND entry_ticket=$12 AND opened_at=$13 AND side=$14 AND abs(volume-$15::numeric)<=0.00000001 AND opened_at<=$2
   ON CONFLICT DO NOTHING RETURNING intent_id`,[p.positionId,p.closedAt,p.currency,p.grossProfit,p.commission,p.swap,p.fee,p.net,p.exitCount,p.symbol,p.feed,p.entryTicket,p.openedAt,p.side,p.volume]);
  if(r.rowCount===1)return {inserted:true,matched:true};
  const old=await query('SELECT 1 FROM agentic_research.demo_closed_positions c JOIN agentic_research.demo_lifecycle_anchors a USING(intent_id) WHERE a.feed=$1 AND a.entry_ticket=$2 AND c.position_id=$3',[p.feed,p.entryTicket,p.positionId]);
  return {inserted:false,matched:old.rowCount===1};
 }
 async function closedPositionReport(){
  ensure();
  const a=await query('SELECT count(*)::int AS n FROM agentic_research.demo_lifecycle_anchors',[]);
  const r=await query(`SELECT a.symbol,c.currency,count(*)::int AS closed,count(*) FILTER(WHERE c.net>0)::int AS wins,
   sum(c.net)::float8 AS net,sum(c.gross_profit)::float8 AS gross_profit,sum(c.commission)::float8 AS commission,sum(c.swap)::float8 AS swap,sum(c.fee)::float8 AS fee,
   sum(CASE WHEN c.net>0 THEN c.net ELSE 0 END)::float8 AS positive_net,
   sum(CASE WHEN c.net<0 THEN -c.net ELSE 0 END)::float8 AS negative_net
   FROM agentic_research.demo_closed_positions c JOIN agentic_research.demo_lifecycle_anchors a USING(intent_id) GROUP BY a.symbol,c.currency ORDER BY a.symbol,c.currency`,[]);
  return {status:'SIGNED_DEMO_CLOSED_POSITION_COHORT',anchors:a.rows[0].n,markets:r.rows.map(x=>({...x,winRate:x.closed?x.wins/x.closed:null,profitFactor:x.negative_net>0?x.positive_net/x.negative_net:null})),brokerSigned:false,cohortOnly:true,drawdown:null,accountWideCostsIncluded:false,profitabilityEstablished:false};
 }
 return {openObserve:async q=>{ensure();return goldOpen.observe(q)},openReport:async()=>{ensure();return goldOpen.report()},
  lwObserve:async q=>{ensure();return lw.observe(q)},lwReport:async()=>{ensure();return lw.report()},goldH4Observe:async q=>{ensure();return goldH4.observe(q)},goldH4Report:async()=>{ensure();return goldH4.report()},saveLifecycleAnchor,saveClosedPosition,closedPositionReport,reservePrimarySlot,recentTimeouts,primarySlotReport,portfolioSave:async x=>{ensure();return portfolio.save(x)},portfolioObserve:async x=>{ensure();return portfolio.observe(x)},portfolioReport:async()=>{ensure();return portfolio.report()},paperSave:async x=>{ensure();return paper.save(x)},paperObserve:async x=>{ensure();return paper.observe(x)},paperReport:async()=>{ensure();return paper.report()},statisticalReview:async()=>{ensure();return statisticalReview(query)},fusionStore:{reserve:async x=>{ensure();return fusion.reserve(x)},fail:async x=>{ensure();return fusion.fail(x)},save:async x=>{ensure();return fusion.save(x)},observe:async x=>{ensure();return fusion.observe(x)},report:async()=>{ensure();return fusion.report()}},verify,saveForecast,firstForecast,firstActual,saveActual,saveAnalysis,viewDecisions,
  saveOperationalEvent,operationalReport,
  saveBrokerHistoryProof,brokerHistoryProofReport,calendarEvidenceReport,
  saveForward:async x=>{ensure();return durable.save(x)},
  observeForward:async x=>{ensure();return durable.observe(x)},
  forwardReport:async()=>{ensure();return durable.report()},
  status:()=>({verified,database:verified?expectedDatabase:null,
   writesAllowed:verified,persistenceConnected:verified})};
}
export async function connectResearchJournal({url=process.env.NABD_TEST_RESEARCH_DATABASE_URL,clock}={}){
 if(!url)return {status:'NOT_CONFIGURED',journal:null};
 let parsed;try{parsed=new URL(url);}catch{return {status:'INVALID_DATABASE_URL',journal:null};}
 if(!['postgresql:','postgres:'].includes(parsed.protocol)||!parsed.hostname)
  return {status:'INVALID_DATABASE_URL',journal:null};
 let expectedDatabase;try{expectedDatabase=verifyResearchDatabaseTarget(parsed);}catch{return {status:'WRONG_DATABASE_FAIL_CLOSED',journal:null};}
 try{
  const {default:pg}=await import('pg');
  const pool=new pg.Pool({connectionString:url,max:2,connectionTimeoutMillis:5000,
    idleTimeoutMillis:10000,ssl:undefined});
  const journal=createResearchJournal({query:(sql,args)=>pool.query(sql,args),clock,expectedDatabase});
  try{
   await journal.verify(); // Critical: verify exact test DB name before ANY DDL.
   const migration=await readFile(new URL('./sql/001_research_journal.sql',import.meta.url),'utf8');
   const migrationClient=await pool.connect();
   try{await migrationClient.query(migration);}finally{migrationClient.release();}
   await pool.query('SELECT 1 FROM agentic_research.forecast_snapshots LIMIT 0');
   return {status:'CONNECTED',journal,close:()=>pool.end()};
  }
  catch(e){await pool.end();return {status:String(e.message).slice(0,80),journal:null};}
 }catch(e){return {status:e?.code==='ERR_MODULE_NOT_FOUND'?'PG_DRIVER_UNAVAILABLE':'DATABASE_CONNECTION_FAILED',journal:null};}
}

