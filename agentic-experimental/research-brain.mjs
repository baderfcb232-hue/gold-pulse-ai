import {createProviderPause} from './provider-pause.mjs';
import {ROUTED_POLICY} from './strategy-routes.mjs';
// Experimental intelligence planner. Never signs orders, generates MT5 commands or
// upgrades Binance/indicative quotes to broker evidence.
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const validTime=x=>Number.isSafeInteger(x)&&x>0;
const fail=(reasons)=>({status:'BLOCKED',reasons,plan:null,tradeAllowed:false,order:null});
const maxEvidenceItems=8;
const maxEvidenceLength=240;
const maxNarrativeLength=1000;
// Use bounded error codes; never expose raw provider messages or credentials.
export function classifyResearchFailure(error) {
 const msg=String(error?.message||'');
 if(error?.name==='TimeoutError'||error?.name==='AbortError'||msg.toLowerCase().includes('timeout'))return 'AI_REQUEST_TIMEOUT';
 if(msg==='AI_HTTP_429')return 'AI_RATE_LIMITED';
 if(/^AI_HTTP_(401|403)$/.test(msg))return 'AI_AUTH_FAILED';
 if(/^AI_HTTP_5\d\d$/.test(msg))return 'AI_PROVIDER_UNAVAILABLE';
 if(/^AI_HTTP_\d{3}$/.test(msg))return 'AI_HTTP_REJECTED';
 if(/^AI_INCOMPLETE_RESPONSE(?:_OUTPUT_LIMIT|_FILTERED)?$/.test(msg))return msg;
 if(msg==='AI_EMPTY_RESPONSE')return 'AI_EMPTY_RESPONSE';
 if(msg==='AI_PLAN_INVALID'||error instanceof SyntaxError)return 'AI_RESPONSE_INVALID';
 return 'AI_ANALYSIS_FAILED';
}
export function validateResearchContext(ctx,now){
 const reasons=[];
 if(!ctx||typeof ctx!=='object')return fail(['NO_MARKET_CONTEXT']);
 if(!['XAUUSD','BTCUSD'].includes(ctx.symbol))reasons.push('UNKNOWN_SYMBOL');
 if(ctx.feedType!=='MT5_DEMO_BROKER')reasons.push('BROKER_PRICE_SOURCE_REQUIRED');
 if(!validTime(ctx.observedAt)||!validTime(now)||ctx.observedAt>now||now-ctx.observedAt>5)
  reasons.push('BROKER_MARKET_CONTEXT_STALE');
 if(!finite(ctx.bid)||!finite(ctx.ask)||ctx.bid<=0||ctx.ask<=ctx.bid)
  reasons.push('INVALID_BID_ASK');
 if(!finite(ctx.spreadLimit)||ctx.spreadLimit<=0||
    (finite(ctx.ask)&&finite(ctx.bid)&&ctx.ask-ctx.bid>ctx.spreadLimit))
  reasons.push('BROKER_SPREAD_TOO_WIDE');
 if(!ctx.candlesVerified||!ctx.multiTimeframeVerified)reasons.push('UNVERIFIED_CHART_CONTEXT');
 if(ctx.news?.classification==='REALTIME'){
  if(!ctx.news.authorized||!ctx.news.releaseTimeVerified||
     !ctx.news.preReleaseForecastCaptured)reasons.push('UNVERIFIED_LIVE_NEWS');
 }else if(ctx.news?.classification==='DELAYED'||ctx.news?.classification==='REFERENCE')
   reasons.push('NEWS_RESEARCH_ONLY');
 if(!['DEMO','PAPER'].includes(ctx.accountType))reasons.push('EXPERIMENTAL_ACCOUNT_ONLY');
 return {status:reasons.length?'BLOCKED':'RESEARCH_CONTEXT_READY',
  reasons,tradeAllowed:false,order:null};
}
export const DECISION_POLICY_VERSION='V10_CHART_REVIEW';
const schema={
 type:'object',additionalProperties:false,
 properties:{
  stance:{type:'string',enum:['BUY_WATCH','SELL_WATCH','WAIT']},
  confidence:{type:'number',minimum:0,maximum:1},
  thesis:{type:'string'},counterThesis:{type:'string'},
  evidence:{type:'array',items:{type:'string'}},
  invalidation:{type:'string'},riskNotes:{type:'string'},
  timeHorizonMinutes:{type:'integer',minimum:1,maximum:60}
 },
 required:['stance','confidence','thesis','counterThesis','evidence','invalidation','riskNotes','timeHorizonMinutes']
};
export function validateAnalysisPlan(plan){
 if(!plan||typeof plan!=='object'||Array.isArray(plan))throw Error('AI_PLAN_INVALID');
 if(!['BUY_WATCH','SELL_WATCH','WAIT'].includes(plan.stance)||
    !finite(plan.confidence)||plan.confidence<0||plan.confidence>1||
    !Number.isSafeInteger(plan.timeHorizonMinutes)||
    plan.timeHorizonMinutes<1||plan.timeHorizonMinutes>60||
    !Array.isArray(plan.evidence)||plan.evidence.some(e=>typeof e!=='string')||
    ['thesis','counterThesis','invalidation','riskNotes'].some(k=>typeof plan[k]!=='string'))
  throw Error('AI_PLAN_INVALID');
 // A schema-valid but empty WATCH has no auditable basis.
 if(plan.stance!=='WAIT' && (!plan.evidence.slice(0,maxEvidenceItems).some(e=>e.slice(0,maxEvidenceLength).trim())||
    ['thesis','counterThesis','invalidation','riskNotes'].some(k=>!plan[k].slice(0,maxNarrativeLength).trim())))
  throw Error('AI_PLAN_INVALID');
 return {stance:plan.stance,confidence:plan.confidence,thesis:plan.thesis.slice(0,maxNarrativeLength),
  counterThesis:plan.counterThesis.slice(0,maxNarrativeLength),
  evidence:plan.evidence.slice(0,maxEvidenceItems).map(item=>item.slice(0,maxEvidenceLength)),
  invalidation:plan.invalidation.slice(0,maxNarrativeLength),riskNotes:plan.riskNotes.slice(0,maxNarrativeLength),
  timeHorizonMinutes:plan.timeHorizonMinutes,
  executionPermission:false,signal:'WAIT'};
}
const legacyPreference='Prefer assessing trend pullbacks for gold and trend-aligned Bollinger reentry for BTC only when present in actual closed bars.';
const commonInstructions=[
  'You are NABD isolated DEMO research analyst.',
  'Read each candle row in the specified candleColumns order, oldest to newest. Null volumes are unavailable.',
  'Evaluate M5, M15, H1, H4 closed broker candles and the provided deterministic technicalEvidence, including EMA8/21/200, RSI14, ATR14 and prior structure only where actually available.',
  'When fusionEvidence is present, compare its prior-channel breakouts, Bollinger mean reversion, MACD, stochastic, Supertrend, rolling VWAP and candle structure against the trend.',
  'When fusionEvidence.sessionStructure is available, assess EMA12, Kaufman efficiency, confirmed swing breaks and retests, NY 09:30 local-clock opening range and anchored VWAP as context.',
  'The NY clock window is not proof of an exchange holiday schedule or gold/BTC opening time.',
  'Chandelier values are raw exit references, never active broker stops.',
  'Relative volume at time requires comparable prior sessions, and daily volatility levels require verified daily OHLC; null is unavailable, not a negative signal.',
  'Do not equate swing OHLC proxies with order flow.',
  'Treat these as advisory observations, not independent votes or execution rules; null means unavailable.',
  'Rolling VWAP is a closed-bar typical-price approximation, and BROKER_TICK_ACTIVITY_PROXY is quote activity, not actual traded volume.',
  'When fusionEvidence.selective is available, treat its V2 historical hypotheses as weak, unvalidated context, not entry or exit rules.',
  legacyPreference,
  'V4 automatic regime entry and adaptive stop/partial trailing failed to establish benefit in replay; do not recommend them as proven.',
  'When fusionEvidence.adaptive is available, assess its market regime as unvalidated research evidence, not a trade instruction.',
  'A breakout candidate is not confirmation; prefer evidence of a retest, consider rejected highs/lows, and identify volatility expansion or conflicting regimes.',
  'OHLC sweep proxies cannot prove actual liquidity.',
  'Explain conflicts and cite actual evidence.',
  'Do not invent missing indicators or infer upcoming economic news.',
  'Compare trend vs reversal, support/resistance, spread, counter-thesis and invalidation.',
  'Assess both bullish and bearish hypotheses using actual values and the intended 1-60 minute horizon.',
  'Distinguish directional bias from a timely, actionable setup; a trend alone or an oversold/overbought reading is not an entry.',
  'Distinguish a temporary countertrend pullback from a genuine unresolved conflict; if a conflict materially undermines the proposed setup, choose WAIT.',
  'Do not automatically treat a missing optional indicator or unavailable live news as proof against a purely technical hypothesis, but disclose the limitation and never infer news.',
  'If there is insufficient verified history, poor spread, a material unresolved conflict or weak evidence, choose WAIT.',
  'For every WAIT identify the specific missing confirmation and what observable closed-bar change would justify reassessment, in riskNotes.',
  'For a WATCH identify the specific observed setup, opposing evidence, an objective invalidation condition, and why the horizon fits.',
  'Confidence is subjective evidence strength, not a calibrated win probability; do not inflate it to overcome downstream risk controls.',
  'Do not target any trade frequency.',
  'State precise evidence limitations.',
  'This is research only: no orders, lot sizing, execution permissions, claims of guaranteed outcomes or profits.',
  'Start with a fresh assessment of the current closed candles. When chartReview is present, compare what changed since the previous recorded review. A past view expires and carries no vote.',
  'Use chartReview.structure to check for a prior break that held, failed or was retested. Explain the most material conflict and a falsifiable next closed-bar condition. Never infer a continuation from timeframe alignment alone.',
  'Treat a null technical blocker as only the absence of a mechanical objection. Neither this flag nor a setup is evidence of profitability.',
  'Keep each narrative to one concise sentence. Start riskNotes with a specific observable reassessment condition. Cite up to four short factual evidence items.'
].join(' ');
const goldInstructions='When fusionEvidence.larryWilliams is available, treat the bidirectional daily momentum breakout as a fixed research hypothesis: positive 20-session momentum permits only upward crossings, negative permits only downward crossings; use the prior daily range and session open, never future daily OHLC. No candidate is an order or proof of profit. Do not treat unavailable D1 as evidence against another technical hypothesis. For goldOfficialContext, a BLS schedule is timing only, not a release or surprise even after scheduled time. A Fed publication timestamp confirms publication only, not the rate decision, surprise, or direction; do not infer any of them. FRED dollar and real-yield data are dated daily references, not live observations. If a reference is unavailable or dates are mismatched, do not invent or combine it. Mention whether official context is missing, daily-only, or highlights scheduled event risk in riskNotes. Never make a directional WATCH from this advisory context alone. ';
const btcInstructions=' Return concise JSON: one sentence each for thesis, counter-thesis, invalidation and risk notes; at most four short factual evidence entries. Treat btcIntradayContext as optional evidence only. Its rolling H1 volatility is not verified daily session OHLC. Its relative M5 activity is broker tick activity unless labeled real volume; never call it market-wide traded volume. A missing volume or daily measure alone does not invalidate a price-confirmed setup. When waiting, give the primary price-structure, trend or execution concern where present, and keep the specific trigger for reassessment. Do not omit any required fields.' +
  ' Exclude gold-specific daily rules and official macro commentary. Evaluate trade timing on the supplied intraday chart. Never cite missing daily data as a reason to wait or compare activity to prior sessions without session data.';

function modelInput(ctx) {
 // Suppressed historical strategies have no vote. Retain the original evidence
 // for the journal, and keep the comparison arm free of FUSION-only fields.
 const input=structuredClone(ctx);
 // Pack only verified chart values. The explicit order retains all closed
 // candles and both volume sources without repeated property names.
 const fields=['time','open','high','low','close','tickVolume','realVolume'];
 for(const tf of ['M5','M15','H1','H4']){
  const k='candles'+tf;
  if(!Array.isArray(input[k]))continue;
  input.candleColumns=fields;
  input[k]=input[k].map(b=>fields.map(f=>b[f]??null));
 }
 for(const k of ['accountLogin','brokerSymbol','brokerServer'])delete input[k];
 if(input.fusionEvidence?.adaptive?.candidateSuppressed)delete input.fusionEvidence.adaptive.candidate;
 if(input.symbol==='BTCUSD'){
  delete input.goldOfficialContext;
  if(input.fusionEvidence)delete input.fusionEvidence.larryWilliams;
 }else delete input.btcIntradayContext;
 return JSON.stringify(input);
}
const setupInstructions=' Evaluate only the confirmed setup.name and setup.side. Check its price evidence independently. TREND uses all four directions. RETEST and PULLBACK use M15 and H1 with H4 as context. A pullback can reclaim EMA8 before the M5 crossover. BAND_REENTRY is a range setup, not a trend trade. Do not require unrelated strategies, indicators or regimes to agree. Opposing material evidence must still be addressed. If the setup is invalid or unclear choose WAIT. Only use WATCH matching setup.side. Never raise confidence to pass a gate.';
export function createResearchBrain({pause=createProviderPause(),routed=false,key,model='gpt-4.1-mini',fetcher=fetch,clock=()=>Math.floor(Date.now()/1000)}={}){
 let lastRateCause=null,lastCompletedAt=null;
 let lastResult=null,lastError=null,lastAttempt=null,runs=0,blocked=0,busy=false;
 let lastDurationMs=null,lastInputBytes=null,timeouts=0;
 async function analyze(ctx){
  const readiness=validateResearchContext(ctx,clock());
  if(readiness.status!=='RESEARCH_CONTEXT_READY'){blocked++;return readiness;}
  if(!key)return fail(['AI_API_KEY_MISSING']);
  const paused=pause.status(clock());
  if(paused)return fail([paused.reason]);
  if(busy)return fail(['AI_ANALYSIS_BUSY']);
  const started=performance.now();
  busy=true;lastAttempt=new Date(clock()*1000).toISOString();
  try{
   lastRateCause=null;
   const input=modelInput(ctx);lastInputBytes=Buffer.byteLength(input);
   const response=await fetcher('https://api.openai.com/v1/responses',{
    method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},
    body:JSON.stringify({model,store:false,max_output_tokens:ctx.symbol==='BTCUSD'?1400:900,
     instructions:(ctx.setup?commonInstructions.replace(legacyPreference,''):commonInstructions)+' '+(ctx.symbol==='BTCUSD'?btcInstructions:goldInstructions)+(ctx.setup?setupInstructions:''),
     input,
     text:{format:{type:'json_schema',name:'isolated_nabd_research_plan',strict:true,schema}}}),
    // Allow bounded provider latency; the independent intent gate still revalidates broker quote and bar.
    signal:AbortSignal.timeout(40000)
   });
   if(response.status===429){
    let detail;
    try{detail=(await response.json()).error;}catch{}
    const classification=pause.classify(detail?.code??detail?.type);
    lastRateCause=classification.cause;
    pause.rejected(response,clock(),classification.quota);
    throw Error('AI_HTTP_429');
   }
   if(!response.ok)throw Error('AI_HTTP_'+response.status);
   const envelope=await response.json();
   if(envelope.status!=='completed'){
    const reason=envelope.incomplete_details?.reason;
    if(reason==='max_output_tokens')throw Error('AI_INCOMPLETE_RESPONSE_OUTPUT_LIMIT');
    if(reason==='content_filter')throw Error('AI_INCOMPLETE_RESPONSE_FILTERED');
    throw Error('AI_INCOMPLETE_RESPONSE');
   }
   const text=envelope.output?.flatMap(x=>x.content||[]).filter(x=>x.type==='output_text')
     .map(x=>x.text).join('');
   if(!text||text.length>10000)throw Error('AI_EMPTY_RESPONSE');
   const plan=validateAnalysisPlan(JSON.parse(text));
   pause.success(clock());
   runs++;lastResult={time:lastAttempt,symbol:ctx.symbol,stance:plan.stance,
     confidence:plan.confidence,executionPermission:false};
   lastError=null;
   return {status:'RESEARCH_ANALYSIS_ONLY',plan,tradeAllowed:false,order:null};
  }catch(e){
   const reason=classifyResearchFailure(e);lastError=reason;blocked++;
   if(reason==='AI_REQUEST_TIMEOUT')timeouts++;
   return fail([reason]);
  }finally{lastCompletedAt=new Date(clock()*1000).toISOString();lastDurationMs=Math.round(performance.now()-started);busy=false;}
 }
 return {analyze,pauseStatus:()=>pause.status(clock()),report:()=>({
  lastCompletedAt,lastRateCause,configured:!!key,inFlight:busy,
  providerPause:pause.status(clock()),status:pause.status(clock())?.reason??(key?'READY_FOR_VERIFIED_DEMO_CONTEXT':'NOT_CONFIGURED'),
  policyVersion:routed?ROUTED_POLICY:DECISION_POLICY_VERSION,chartEncoding:'COLUMNS_V1',runs,blocked,timeouts,lastDurationMs,lastInputBytes,lastAttempt,lastError,lastResult,executionPermission:false,
  signal:'WAIT',orderRoutesAvailable:false})};
}
