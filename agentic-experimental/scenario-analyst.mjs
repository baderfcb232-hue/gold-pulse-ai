// A candidate research policy only. No broker, API, model, or order write path.
import {multiTimeframeFeatures} from './market-features.mjs';
const TF={M5:300,M15:900,H1:3600,H4:14400};
const num=x=>typeof x==='number'&&Number.isFinite(x);
const stamp=x=>Number.isSafeInteger(x)&&x>0;
const symbols=['XAUUSD','BTCUSD'];
const view=(x={})=>({version:'RETEST_SCENARIOS_SHADOW_V1',decision:'WAIT',reason:null,scenarios:[],
 hypothesisNotPrediction:true,executionAllowed:false,simulationOnly:true,...x});
const quote=q=>stamp(q?.timestamp)&&num(q.bid)&&num(q.ask)&&q.bid>0&&q.ask>q.bid;

export function scenarioRead(snapshot,at,context={}){
 return readScenario(snapshot,at,context,false);
}
// Gold-only paper research; no strategy or execution reads this result.
export function scenarioGoldShortFrameResearch(snapshot,at,context={}){
 if(snapshot?.symbol!=='XAUUSD')return view({reason:'GOLD_RESEARCH_ONLY'});
 return readScenario(snapshot,at,context,true);
}
function readScenario(snapshot,at,{news=null,goldMacro=null}={},shortFramesOnly){
 const s=snapshot;
 if(s?.accountType!=='DEMO'||s?.executionEnabled!==false||s?.environment!=='EXPERIMENTAL_NABD_AGENTIC'||
    !symbols.includes(s?.symbol)||!quote(s)||!stamp(at)||s.timestamp>at||at-s.timestamp>6)
  return view({reason:'NO_FRESH_VERIFIED_DEMO_INPUT'});
 if(s.multiTimeframeVerified!==true) return view({reason:'UNVERIFIED_TIMEFRAMES'});
 const features=multiTimeframeFeatures(s);
 if(Object.entries(TF).some(([k,seconds])=>{
  const f=features[k], end=f.lastClosedBarStart+seconds;
  return f.status!=='INDICATORS_AVAILABLE'||!f.ema200Verified||end>s.timestamp||s.timestamp-end>2*seconds;
 }))return view({reason:'INCOMPLETE_OR_STALE_HISTORY'});
 const bars=s.candlesM5;
 const [br,retest]=bars.slice(-2);
 const range=bars.slice(-22,-2);
 const contiguous=[...range,br,retest].every((bar,i,a)=>!i||bar.time-a[i-1].time===300);
 if(!contiguous)return view({reason:'M5_SETUP_SPANS_DATA_GAP'});
 const hi=Math.max(...range.map(x=>x.high)),lo=Math.min(...range.map(x=>x.low));
 const atr=features.M5.atr14,spread=s.ask-s.bid;
 if(!num(atr)||atr<=0)return view({reason:'INSUFFICIENT_VOLATILITY_EVIDENCE'});
 const horizonMinutes=30;
 const bounds=dir=>{
  const long=dir==='LONG', side=long?'UP':'DOWN',level=long?hi:lo;
  const aligned=(shortFramesOnly?['M5','M15']:['M5','M15','H1','H4']).every(tf=>features[tf].emaDirection===side);
  const beyond=x=>long?x>level:x<level;
  const crossed=beyond(br.close)&&beyond(retest.close);
  const tested=long?retest.low<=level+atr*.15:retest.high>=level-atr*.15;
  const invalidated=long?retest.low<level-atr*.35:retest.high>level+atr*.35;
  const liveHeld=beyond(long?s.bid:s.ask);
  return {direction:dir,level,invalidation:long?level-atr*.35:level+atr*.35,
   confirm:shortFramesOnly?'CLOSED_M5_BREAK_AND_RETEST_WITH_M5_M15_ALIGNMENT':'CLOSED_M5_BREAK_AND_RETEST_WITH_ALIGNED_TREND',checks:{aligned,crossed,tested,invalidated,liveHeld},
   status:aligned&&crossed&&tested&&!invalidated&&liveHeld?'CONFIRMED_IN_SHADOW':'UNCONFIRMED'};
 };
 const scenarios=[bounds('LONG'),bounds('SHORT')];
 const ready=scenarios.filter(x=>x.status==='CONFIRMED_IN_SHADOW');
 const higher=[features.H1,features.H4];
 const rangeMarket=higher.every(x=>Number.isFinite(x.atr14)&&
  Math.abs(x.ema8-x.ema21)<=x.atr14*.25);
 const regime=rangeMarket?'RANGE_LIKE':higher.every(x=>x.emaDirection==='UP')?'HIGHER_TREND_UP':
  higher.every(x=>x.emaDirection==='DOWN')?'HIGHER_TREND_DOWN':'HIGHER_TREND_MIXED';
 const upcoming=news?.near; 
 const eventWindow=news?.state==='SCHEDULED_HIGH_IMPACT_WINDOW'&&
   ['US_CPI','US_PAYROLLS','US_PPI'].includes(upcoming?.code)&&upcoming?.source==='US_BLS_OFFICIAL_SCHEDULE'&&
   stamp(upcoming?.at)&&at>=upcoming.at-1800&&at<=upcoming.at+900;
 const newsContext={state:eventWindow?'SCHEDULED_HIGH_IMPACT_WINDOW':
   news?.state==='NO_NEARBY_BLS_EVENT'?'NO_NEARBY_BLS_EVENT':'SCHEDULE_UNVERIFIED',
   scope:'US_CPI_PPI_PAYROLLS_ONLY',event:eventWindow?upcoming.code:null,liveNewsVerified:false};
 const goldDesk=s.symbol==='XAUUSD'?goldMacro:null;
 const fedAt=goldDesk?.fedPostReleaseWindow?.publishedAt;
 const fedWindow=goldDesk?.fedPostReleaseWindow?.timestampSource==='OFFICIAL_FED_RSS_PUBDATE'&&
  stamp(fedAt)&&fedAt<=at&&at-fedAt<=900;
 const identity={regime,newsContext,goldDesk,symbol:s.symbol,asOf:s.timestamp,closedBarAt:retest.time,horizonMinutes,scenarios};
 if(fedWindow)return view({...identity,reason:'WAIT_AFTER_OFFICIAL_FOMC_STATEMENT'});
 if(eventWindow)return view({...identity,reason:'WAIT_FOR_SCHEDULED_MACRO_RISK_WINDOW'});
 if(rangeMarket)return view({...identity,reason:'WAIT_RANGE_NOT_A_TREND_RETEST'});
 if(spread>atr*.25||spread>(s.symbol==='BTCUSD'?80:2.5))return view({...identity,reason:'SPREAD_TOO_WIDE'});
 if(ready.length!==1)return view({...identity,reason:'NO_UNAMBIGUOUS_CONFIRMED_RETEST'});
 const long=ready[0].direction==='LONG',entry=long?s.ask:s.bid,d=Math.max(atr*1.5,spread*4);
 const stop=long?entry-d:entry+d,target=long?entry+2*d:entry-2*d;
 if(stop<=0||target<=0)return view({...identity,reason:'INVALID_PAPER_LEVELS'});
 return view({...identity,decision:long?'PAPER_LONG':'PAPER_SHORT',reason:'SHADOW_RETEST_CONFIRMED',
   paper:{entry,stop,target,expiresAt:s.timestamp+horizonMinutes*60,riskDistance:d}});
}

// Grade with chronological bid/ask only, explicit costs and no claim of a fill.
// Gaps after entry produce unverified outcomes, not optimistic target hits.
export function reviewPaper(plan,ticks,{commissionPerUnit,slippagePerSide,maxGapSeconds=30}={}){
 const l=plan?.decision==='PAPER_LONG', short=plan?.decision==='PAPER_SHORT';
 if(!l&&!short)return {status:'NO_PAPER_ENTRY',netR:null};
 const p=plan.paper,start=plan.asOf;
 if(!p||!stamp(start)||!stamp(p.expiresAt)||p.expiresAt<=start||
   ![p.entry,p.stop,p.target,p.riskDistance].every(v=>num(v)&&v>0)||
   (l?!(p.stop<p.entry&&p.entry<p.target):!(p.target<p.entry&&p.entry<p.stop)))
  return {status:'INVALID_PAPER_PLAN',netR:null};
 if(![commissionPerUnit,slippagePerSide].every(x=>num(x)&&x>=0)||
    !Number.isSafeInteger(maxGapSeconds)||maxGapSeconds<1||maxGapSeconds>60)
  return {status:'COSTS_OR_GAP_POLICY_UNVERIFIED',netR:null};
 if(!Array.isArray(ticks))return {status:'QUOTES_MISSING',netR:null};
 if(ticks.some((q,i)=>!quote(q)||q.symbol!==plan.symbol||q.timestamp<=start||
   (i>0&&q.timestamp<=ticks[i-1].timestamp)))return {status:'INVALID_QUOTE_SEQUENCE',netR:null};
 let prev=start;
 for(const q of ticks){
  if(q.timestamp-prev>maxGapSeconds)return {status:'QUOTE_GAP',netR:null};
  const result=reviewPaperTick(plan,q,{commissionPerUnit,slippagePerSide});
  if(result.status!=='PENDING_FUTURE_QUOTES')return result;
  prev=q.timestamp;
 }
 return {status:'PENDING_FUTURE_QUOTES',netR:null};
}



// Same exit rule for streaming and historical samples, with the original entry timestamp.
export function reviewPaperTick(plan,q,{commissionPerUnit,slippagePerSide}={}){
 const l=plan?.decision==='PAPER_LONG',p=plan?.paper;
 if(!p||(!l&&plan?.decision!=='PAPER_SHORT')||!quote(q)||q.symbol!==plan.symbol||q.timestamp<=plan.asOf||
    ![commissionPerUnit,slippagePerSide].every(x=>num(x)&&x>=0))return {status:'INVALID_PAPER_TICK',netR:null};
  const price=l?q.bid:q.ask;
  const stop=l?price<=p.stop:price>=p.stop, target=l?price>=p.target:price<=p.target;
  const expired=q.timestamp>=p.expiresAt;
  if(stop||target||expired){
   // Exit at observed quote (including adverse drift), never at an invented SL/TP print.
   const exitType=expired?'HORIZON':stop?'STOP':'TARGET';
   const net=(l?price-p.entry:p.entry-price)-commissionPerUnit-2*slippagePerSide;
   return {status:'PAPER_SCORED',exitType,exitAt:q.timestamp,netR:net/p.riskDistance,
    executionVerified:false,profitabilityProven:false};
  }
 return {status:'PENDING_FUTURE_QUOTES',netR:null};
}


