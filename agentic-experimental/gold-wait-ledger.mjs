// Observational only: freeze a counterfactual on a bar, then score future demo quotes.
import {scenarioRead, reviewPaperTick} from './scenario-analyst.mjs';
import {multiTimeframeFeatures} from './market-features.mjs';

const finite = Number.isFinite;
const positive = x => finite(x) && x > 0;
const stamp = x => Number.isSafeInteger(x) && x > 0;
const ROUTE = 'EXPERIMENTAL_NABD_AGENTIC';
const MAX_GAP = 30;
const RETAIN = 100;
const policy = Object.freeze({rr:1.3, horizonSeconds:1800, commissionR:.05, slippageSpreadFractionPerSide:.1});
const accepted = (s,now) => s?.symbol === 'XAUUSD' && s.accountType === 'DEMO' &&
  s.environment === ROUTE && s.executionEnabled === false && s.multiTimeframeVerified === true &&
  stamp(s.accountLogin) && typeof s.brokerServer === 'string' && /demo/i.test(s.brokerServer) && !/synthetic/i.test(s.brokerServer) &&
  typeof s.brokerSymbol === 'string' && /^XAUUSD(?:[._-][A-Za-z0-9]{1,16})?$/.test(s.brokerSymbol) &&
  stamp(s.timestamp) && stamp(now) && now >= s.timestamp && now - s.timestamp <= 6 &&
  positive(s.bid) && positive(s.ask) && s.ask > s.bid;
const feed = s => JSON.stringify([s.accountLogin,s.brokerServer,s.brokerSymbol]);
const eligibleReasons = new Set(['SHADOW_RETEST_CONFIRMED','NO_UNAMBIGUOUS_CONFIRMED_RETEST']);

export function createGoldWaitLedger({onAudit=()=>{}}={}){
  const history=[], open=new Map();
  let lastBar=0;
  const counts={observed:0, tracked:0, noCandidate:0, insufficient:0, scored:0, unscored:0};
  function publish(row){
    history.unshift(row);
    if(history.length>RETAIN)history.pop();
    try{onAudit(structuredClone(row));}catch{/* Research never vetoes a decision. */}
  }
  function record({snapshot:s,now,bar,stance,verdict,context}={}){
    if(!stamp(bar)||bar<=lastBar||verdict?.created!==false||
       !['WAIT','BUY_WATCH','SELL_WATCH'].includes(stance))return;
    lastBar=bar; counts.observed++;
    const base={symbol:'XAUUSD',bar,recordedAt:now,stance,
      gate:typeof verdict.reason==='string'&&/^[A-Z0-9_]{1,64}$/.test(verdict.reason)?verdict.reason:null,
      simulationOnly:true,executionAllowed:false};
    const skip=(reason,kind='NO_CANDIDATE',details={})=>{
      counts[kind==='NO_CANDIDATE'?'noCandidate':'insufficient']++;
      publish({...base,stage:kind,reason,...details});
    };
    if(!accepted(s,now)||s.candlesM5?.at(-1)?.time!==bar)
      return skip('FRESH_MATCHING_SIGNAL_BAR_UNAVAILABLE','INSUFFICIENT_EVIDENCE');
    const setup=scenarioRead(s,now,context);
    if(setup.asOf!==s.timestamp)return skip(setup.reason,'INSUFFICIENT_EVIDENCE');
    if(!eligibleReasons.has(setup.reason))return skip(setup.reason);
    const structurallyReady=setup.scenarios.filter(({checks:c})=>c.crossed&&c.tested&&!c.invalidated&&c.liveHeld);
    if(structurallyReady.length!==1)return skip('NO_UNIQUE_CLOSED_RETEST');
    const src=structurallyReady[0];
    if(stance!=='WAIT'&&src.direction!==(stance==='BUY_WATCH'?'LONG':'SHORT'))return skip('BRAIN_AND_SCENARIO_DIFFER');
    // Only a complete retest is scored. A missing trend confirmation is recorded
    // separately from the actual brain/intent verdict and is not inferred from it.
    const long=src.direction==='LONG', sign=long?1:-1;
    const spread=s.ask-s.bid, atr=multiTimeframeFeatures(s).M5?.atr14;
    if(!positive(atr)||spread>Math.min(.25*atr,2.5))return skip('SPREAD_OR_ATR_UNVERIFIED');
    const distance=Math.max(1.5*atr,4*spread);
    const entry=long?s.ask:s.bid, stop=entry-sign*distance, target=entry+sign*policy.rr*distance;
    if(![entry,stop,target].every(positive))return skip('INVALID_PAPER_LEVELS');
    const paper={entry,stop,target,riskDistance:distance,expiresAt:s.timestamp+policy.horizonSeconds};
    const frozen={...base,stage:'FROZEN_PAPER',direction:src.direction,triggerLevel:src.level,
      setupBlocker:src.checks.aligned?null:'TIMEFRAME_ALIGNMENT',quoteAt:s.timestamp,entrySpread:spread,...paper};
    counts.tracked++; publish(frozen);
    open.set(bar,{row:frozen,feed:feed(s),last:s.timestamp,plan:{
      decision:long?'PAPER_LONG':'PAPER_SHORT',symbol:'XAUUSD',asOf:s.timestamp,paper}});
  }
  function observe(s,now){
    if(!accepted(s,now))return;
    for(const [bar,p] of open){
      if(s.timestamp<=p.last)continue;
      let result;
      if(feed(s)!==p.feed||s.timestamp-p.last>MAX_GAP){
        result={status:'UNSCORED',reason:feed(s)!==p.feed?'FEED_CHANGED':'QUOTE_GAP',netR:null};
      }else{
        p.last=s.timestamp;
        result=reviewPaperTick(p.plan,s,{
          commissionPerUnit:p.row.riskDistance*policy.commissionR,
          slippagePerSide:p.row.entrySpread*policy.slippageSpreadFractionPerSide});
        if(result.status==='PENDING_FUTURE_QUOTES')continue;
      }
      const scored=result.status==='PAPER_SCORED';
      counts[scored?'scored':'unscored']++;
      open.delete(bar);
      publish({...p.row,stage:scored?'SCORED_PAPER':'UNSCORED',result});
    }
  }
  // Invalid/missing observations cannot accumulate a pending sample indefinitely.
  function expire(now){
    if(!stamp(now))return;
    for(const [bar,p] of open){
      if(now-p.last<=MAX_GAP)continue;
      open.delete(bar); counts.unscored++;
      publish({...p.row,stage:'UNSCORED',result:{status:'UNSCORED',reason:'QUOTE_GAP',netR:null}});
    }
  }
  return {record,observe,expire,report:()=>structuredClone({mode:'PAPER_ONLY',executionAllowed:false,
    brokerProfitabilityProven:false,retention:'RUNTIME_LAST_100_EVENTS_PLUS_SERVICE_LOGS',policy,counts,
    pending:[...open.values()].map(x=>x.row),recent:history})};
}
