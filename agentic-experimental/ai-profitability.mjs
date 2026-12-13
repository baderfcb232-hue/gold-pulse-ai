// Prospective shadow simulation only. No broker calls or position instructions.
// Fixed-horizon executable quote returns, not intrabar SL/TP or actual account P&L.
import {createHash} from 'node:crypto';
const symbols=['XAUUSD','BTCUSD'];
const positive=x=>Number.isFinite(x)&&x>0;
const epoch=x=>Number.isSafeInteger(x)&&x>0;
const fingerprint=q=>typeof q?.brokerServer==='string'&&q.brokerServer.toLowerCase().includes('demo')&&!q.brokerServer.toLowerCase().includes('synthetic')&&typeof q.brokerSymbol==='string'&&q.brokerSymbol.length>0&&epoch(q.accountLogin)?createHash('sha256').update(JSON.stringify([q.brokerServer,q.brokerSymbol,q.accountLogin])).digest('hex'):null;
const verified=(q,now)=>q?.environment==='EXPERIMENTAL_NABD_AGENTIC'&&q.accountType==='DEMO'&&q.executionEnabled===false&&symbols.includes(q.symbol)&&epoch(q.timestamp)&&q.timestamp<=now&&now-q.timestamp<=5&&positive(q.bid)&&positive(q.ask)&&q.ask>q.bid&&!!fingerprint(q);
export function paperOutcome({stance,entryBid,entryAsk,exitBid,exitAsk,riskDistance,commissionR=.05,slippageFraction=.1}={}){
 if(!['BUY_WATCH','SELL_WATCH','WAIT'].includes(stance)||![entryBid,entryAsk,exitBid,exitAsk,riskDistance].every(positive)||entryAsk<=entryBid||exitAsk<=exitBid||!Number.isFinite(commissionR)||commissionR<0||!Number.isFinite(slippageFraction)||slippageFraction<0)throw Error('INVALID_PAPER_OUTCOME');
 const friction=slippageFraction*((entryAsk-entryBid)+(exitAsk-exitBid))/riskDistance+commissionR;
 return {buyR:(exitBid-entryAsk)/riskDistance-friction,sellR:(entryBid-exitAsk)/riskDistance-friction,
  netR:stance==='WAIT'?null:stance==='BUY_WATCH'?(exitBid-entryAsk)/riskDistance-friction:(entryBid-exitAsk)/riskDistance-friction};
}
export function createProfitabilityStore({query,clock=()=>Math.floor(Date.now()/1000)}){
 async function save({symbol,closedBarTime,plan,features,broker}={}){
  const now=clock(),atr=features?.M5?.atr14;
  if(!verified(broker,now)||broker.symbol!==symbol||!epoch(closedBarTime)||closedBarTime+300>now||now-closedBarTime>750||!positive(atr)||!['BUY_WATCH','SELL_WATCH','WAIT'].includes(plan?.stance)||!Number.isFinite(plan.confidence)||plan.confidence<0||plan.confidence>1||!Number.isInteger(plan.timeHorizonMinutes)||plan.timeHorizonMinutes<1||plan.timeHorizonMinutes>60)return {inserted:false,reason:'INVALID_PAPER_BASELINE'};
  const spread=broker.ask-broker.bid;
  if(spread>atr*.25||spread>(symbol==='XAUUSD'?2.5:80))return {inserted:false,reason:'PAPER_SPREAD_LIMIT'};
  const r=await query(`INSERT INTO agentic_research.ai_paper_outcomes
   (symbol,bar_at,anchor_at,tick_at,due_at,feed_fingerprint,stance,confidence,entry_bid,entry_ask,risk_distance)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING RETURNING symbol`,
   [symbol,closedBarTime,now,broker.timestamp,now+plan.timeHorizonMinutes*60,fingerprint(broker),plan.stance,plan.confidence,broker.bid,broker.ask,Math.max(1.5*atr,4*spread)]);
  return {inserted:r.rowCount===1};
 }
 async function observe(q){
  const now=clock();if(!verified(q,now))return {scored:0,expired:0};
  const r=await query(`UPDATE agentic_research.ai_paper_outcomes SET
   state=CASE WHEN $3<=due_at+120 THEN 'SCORED' ELSE 'EXPIRED' END,
   exit_at=$3,exit_bid=CASE WHEN $3<=due_at+120 THEN $4::double precision ELSE NULL END,
   exit_ask=CASE WHEN $3<=due_at+120 THEN $5::double precision ELSE NULL END
   WHERE symbol=$1 AND feed_fingerprint=$2 AND state='PENDING' AND $3>=due_at AND $3>tick_at RETURNING state`,[q.symbol,fingerprint(q),q.timestamp,q.bid,q.ask]);
  return {scored:r.rows.filter(x=>x.state==='SCORED').length,expired:r.rows.filter(x=>x.state==='EXPIRED').length};
 }
 async function report(){
  const r=await query(`SELECT p.symbol,p.stance,p.state,p.entry_bid,p.entry_ask,p.exit_bid,p.exit_ask,p.risk_distance,
   p.anchor_at,p.exit_at,d.plan_summary #> '{researchEvidence,chart}' AS chart
   FROM agentic_research.ai_paper_outcomes p
   LEFT JOIN agentic_research.shadow_analysis_decisions d ON d.symbol=p.symbol AND d.closed_bar_at=to_timestamp(p.bar_at)
     AND d.stance=p.stance AND d.analyzed_at<=to_timestamp(p.anchor_at)
     AND d.plan_summary->>'decisionPolicyVersion'='V10_CHART_REVIEW'
   ORDER BY p.anchor_at DESC,p.symbol LIMIT 2000`,[]);
  const markets={};
  for(const symbol of symbols){
   const rows=r.rows.filter(x=>x.symbol===symbol),scored=rows.filter(x=>x.state==='SCORED');
   let grossProfitR=0,grossLossR=0,wait=0,waitBothNegative=0,waitEitherPositive=0,wins=0,trades=0;
   // Compare WAIT to sides fixed when the decision was recorded, never
   // to whichever side won afterwards. Both use the same spread and horizon.
   const waiting={shortFrames:{samples:0,wins:0,netR:0},fourFrames:{samples:0,wins:0,netR:0}};
   for(const x of scored){
    const o=paperOutcome({stance:x.stance,entryBid:Number(x.entry_bid),entryAsk:Number(x.entry_ask),exitBid:Number(x.exit_bid),exitAsk:Number(x.exit_ask),riskDistance:Number(x.risk_distance)});
    if(o.netR===null && ['UP','DOWN'].includes(x.chart?.short)){
     const hypothetical=x.chart.short==='UP'?o.buyR:o.sellR;
     const add=b=>{b.samples++;if(hypothetical>0)b.wins++;b.netR+=hypothetical;};
     add(waiting.shortFrames);
     if(x.chart.short===x.chart.higher && x.chart.blocker===null && x.chart.structure!=='M5_GAP')
       add(waiting.fourFrames);
    }
    if(o.netR===null){wait++;if(o.buyR<=0&&o.sellR<=0)waitBothNegative++;if(o.buyR>0||o.sellR>0)waitEitherPositive++;continue;}
    trades++;if(o.netR>0){wins++;grossProfitR+=o.netR;}else grossLossR-=o.netR;
   }
   for(const b of Object.values(waiting))b.winRate=b.samples>=30?b.wins/b.samples:null;
   markets[symbol]={waitReview:{...waiting,policy:'V10_CHART_REVIEW',sideKnownBeforeOutcome:true},recorded:rows.length,pending:rows.filter(x=>x.state==='PENDING').length,expired:rows.filter(x=>x.state==='EXPIRED').length,scored:scored.length,directionalSamples:trades,wins,
    netR:grossProfitR-grossLossR,profitFactor:trades>=30&&grossLossR>0?grossProfitR/grossLossR:null,minimumSamples:30,wait,waitBothNegative,waitEitherPositive};
  }
  const now=clock();
  const totals=await query(`SELECT d.symbol,count(*)::int AS attempts,
    count(*) FILTER(WHERE d.stance='WAIT')::int AS waits,
    count(*) FILTER(WHERE d.stance IN ('BUY_WATCH','SELL_WATCH'))::int AS watches,
    count(*) FILTER(WHERE d.stance IS NULL)::int AS blocked,
    count(*) FILTER(WHERE 'AI_REQUEST_TIMEOUT'=ANY(d.reason_codes))::int AS timeouts,
    count(p.bar_at)::int AS anchored,
    count(*) FILTER(WHERE d.stance IS NOT NULL AND p.bar_at IS NULL)::int AS unanchored,
    max(d.analyzed_at) AS latest
    FROM agentic_research.shadow_analysis_decisions d
    LEFT JOIN agentic_research.ai_paper_outcomes p ON p.symbol=d.symbol AND p.bar_at=extract(epoch FROM d.closed_bar_at)::bigint
    WHERE d.analyzed_at>to_timestamp($1) AND d.analyzed_at<=to_timestamp($2)
    GROUP BY d.symbol`,[now-86400,now]);
  const last24h={through:new Date(now*1000).toISOString(),source:'PERSISTED_ANALYSES_ALL_POLICIES',
   markets:Object.fromEntries(symbols.map(k=>[k,totals.rows.find(t=>t.symbol===k)??null]))};
  return {version:'AI_PAPER_FIXED_HORIZON_V1',markets,last24h,retainedWindow:2000,commissionAssumedR:.05,slippageAssumedSpreadFractionPerSide:.1,spreadIncluded:true,actualBrokerProfitability:false,slTpSimulated:false,portfolioDrawdownMeasured:false,overlappingSamplesPossible:true,waitCounterfactualUsesBothDirections:true,waitCounterfactualNotTradableStrategy:true,executionPermission:false,ordersCreated:0};
 }
 return {save,observe,report};
}

// Research-only, one observation per persisted decision. A baseline never
// backdates to a stale price or reuses an order callback. The first new quote
// is final, even if the spread guard rejects it. No shopping for a better fill.
export function createPaperAnchors({submit,clock=()=>Math.floor(Date.now()/1000)}){
 const pending=new Map(),lastBars=new Map(),counts={};
 const note=code=>{counts[code]=(counts[code]||0)+1;};
 function expire(){
  const now=clock();
  for(const [symbol,p] of pending)if(now>p.deadline){
   pending.delete(symbol);note('QUOTE_TIMEOUT');
  }
 }
 function start({symbol,plan,features,closedBarTime,broker}){
  expire();
  const at=clock(),feed=fingerprint(broker);
  if(!feed||!symbols.includes(symbol)||broker.symbol!==symbol||broker.accountType!=='DEMO'||
     broker.environment!=='EXPERIMENTAL_NABD_AGENTIC'||broker.executionEnabled!==false||
     !epoch(closedBarTime)||closedBarTime+300>at||at>=closedBarTime+600||
     broker.candlesM5?.at(-1)?.time!==closedBarTime||!epoch(broker.timestamp)||broker.timestamp>at||
     !plan||!['WAIT','BUY_WATCH','SELL_WATCH'].includes(plan.stance)||!positive(features?.M5?.atr14)){
   note('INVALID_DECISION_CONTEXT');return;
  }
  if(closedBarTime<=(lastBars.get(symbol)||0)){note('DUPLICATE');return;}
  if(pending.has(symbol))note('SUPERSEDED');
  lastBars.set(symbol,closedBarTime);
  pending.set(symbol,{at,deadline:at+15,feed,closedBarTime,last:broker.timestamp,
    plan:{stance:plan.stance,confidence:plan.confidence,timeHorizonMinutes:plan.timeHorizonMinutes},
    features:{M5:{atr14:features.M5.atr14}}});
 }
 function observe(broker){
  expire();
  const at=clock(),symbol=broker?.symbol,p=pending.get(symbol);
  if(!p)return;
  if(!verified(broker,at)||p.feed!==fingerprint(broker)||broker.candlesM5?.at(-1)?.time!==p.closedBarTime||
     at>=p.closedBarTime+600){
   pending.delete(symbol);note('FEED_OR_BAR_CHANGED');return;
  }
  if(broker.timestamp<p.at||broker.timestamp<=p.last)return;
  pending.delete(symbol);
  try{
   submit({symbol,plan:p.plan,features:p.features,closedBarTime:p.closedBarTime,broker},result=>{
    note(result?.inserted===true?'SAVED':result?.reason==='PAPER_SPREAD_LIMIT'?'PAPER_SPREAD_LIMIT':'NOT_SAVED');
   });
  }catch{note('SUBMIT_FAILED');}
 }
 function report(){
  expire();
  return {mode:'FIRST_NEW_SAME_FEED_QUOTE',maxWaitSeconds:15,scope:'SINCE_PROCESS_START',
   awaiting:[...pending.keys()],counts:{...counts},executionAllowed:false};
 }
 return {start,observe,report};
}
