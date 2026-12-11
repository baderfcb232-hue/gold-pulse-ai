// Compare decision selection on the same observed DEMO samples and cost model.
// No API calls or execution. Runtime-only capture until a durable journal is added.
import {scenarioRead,reviewPaperTick} from './scenario-analyst.mjs';
import {multiTimeframeFeatures} from './market-features.mjs';
const SYMBOLS=['XAUUSD','BTCUSD'];
const POLICY={horizonSeconds:1800,maxGapSeconds:30,minConfidence:.82,rr:2,commissionR:.05,slippageSpreadFractionPerSide:.1};
const validNum=x=>typeof x==='number'&&Number.isFinite(x);
const validStamp=x=>Number.isSafeInteger(x)&&x>0;
const accepted=(s,now)=>SYMBOLS.includes(s?.symbol)&&s?.accountType==='DEMO'&&s?.executionEnabled===false&&
 s?.environment==='EXPERIMENTAL_NABD_AGENTIC'&&s.multiTimeframeVerified===true&&
 validStamp(now)&&validStamp(s.timestamp)&&s.timestamp<=now&&now-s.timestamp<=6&&
 validNum(s.bid)&&validNum(s.ask)&&s.ask>s.bid&&s.bid>0;
const common={retention:'BOUNDED_IN_MEMORY_RESETS_ON_RESTART',executionAllowed:false,ordersCreated:0,
 actualBrokerProfitability:false,comparison:'SIGNAL_SELECTION_ONLY_COMMON_PAPER_EXECUTION',costsAssumed:true};

export function createPairedAnalystReview({onAudit=()=>{},candidatePolicy=scenarioRead}={}){
 const audit=(event)=>{try{onAudit(event);}catch{/* Audit cannot affect research or execution. */}};
 const markets=Object.fromEntries(SYMBOLS.map(s=>[s,{current:null,lastBar:null,rows:[],
  n:{started:0,scored:0,bothWait:0,incomplete:0,skippedOverlap:0,skippedInput:0}}]));
 function finish(m,status,reason,base=null,challenger=null){
  const p=m.current;
  m.rows.unshift({bar:p.bar,at:p.at,decisions:[p.base,p.challenger],challengerReason:p.challengerReason,status,reason,
   baselineNetR:base,challengerNetR:challenger,deltaNetR:base!==null&&challenger!==null?challenger-base:null});
  if(m.rows.length>160)m.rows.pop();
  m.n[status==='SCORED'?'scored':status==='BOTH_WAIT'?'bothWait':'incomplete']++;
  audit({symbol:p.symbol,stage:status,reason,bar:p.bar,decisions:[p.base,p.challenger],
   baselineNetR:base,challengerNetR:challenger});
  m.current=null;
 }
 function record({snapshot:s,now,closedBar,baseline,news,goldMacro}={}){
  const m=markets[s?.symbol];if(!m)return false;
  if(!validStamp(closedBar)||m.lastBar!==null&&closedBar<=m.lastBar)return false;
  if(m.current){m.n.skippedOverlap++;m.lastBar=closedBar;return false;}
  if(!accepted(s,now)||s.candlesM5?.at(-1)?.time!==closedBar||
     !['BUY_WATCH','SELL_WATCH','WAIT'].includes(baseline?.stance)||
     !validNum(baseline.confidence)||baseline.confidence<0||baseline.confidence>1){
   m.n.skippedInput++;return false;
  }
  const candidate=candidatePolicy(s,now,{news,goldMacro});
  if(candidate.asOf!==s.timestamp){m.n.skippedInput++;return false;}
  const atr=multiTimeframeFeatures(s).M5?.atr14;
  const spread=s.ask-s.bid;
  if(!validNum(atr)||atr<=0||spread>Math.min(.25*atr,s.symbol==='BTCUSD'?80:2.5)){
   m.n.skippedInput++;return false;
  }
  const base=baseline.confidence<POLICY.minConfidence?'WAIT':
   baseline.stance==='BUY_WATCH'?'LONG':baseline.stance==='SELL_WATCH'?'SHORT':'WAIT';
  const challenger=candidate.decision==='PAPER_LONG'?'LONG':candidate.decision==='PAPER_SHORT'?'SHORT':'WAIT';
  const risk=Math.max(1.5*atr,4*spread);
  const plan=side=>{
   if(side==='WAIT')return null;
   const long=side==='LONG',entry=long?s.ask:s.bid,sign=long?1:-1;
   return {decision:long?'PAPER_LONG':'PAPER_SHORT',symbol:s.symbol,asOf:s.timestamp,
    paper:{entry,stop:entry-sign*risk,target:entry+sign*POLICY.rr*risk,
     expiresAt:s.timestamp+POLICY.horizonSeconds,riskDistance:risk}};
  };
  m.lastBar=closedBar;m.n.started++;
  m.current={symbol:s.symbol,bar:closedBar,at:s.timestamp,base,challenger,challengerReason:candidate.reason,plans:[plan(base),plan(challenger)],
    reviews:[null,null],expires:s.timestamp+POLICY.horizonSeconds,lastAt:s.timestamp,
    costs:{commissionPerUnit:POLICY.commissionR*risk,slippagePerSide:POLICY.slippageSpreadFractionPerSide*spread,
     maxGapSeconds:POLICY.maxGapSeconds}};
  audit({symbol:s.symbol,stage:'RECORDED',bar:closedBar,decisions:[base,challenger]});
  if(base==='WAIT'&&challenger==='WAIT')finish(m,'BOTH_WAIT','NO_DIRECTIONAL_TRADE');
  return true;
 }
 function observe(s,now){
  const m=markets[s?.symbol],p=m?.current;
  if(!p||!accepted(s,now)||s.timestamp<=p.lastAt)return;
  if(s.timestamp-p.lastAt>POLICY.maxGapSeconds){finish(m,'INCOMPLETE','QUOTE_GAP');return;}
  p.lastAt=s.timestamp;
  // Each plan consumes the same chronological quote sequence. Do not loop over stored ticks.
  for(const [i,plan] of p.plans.entries()){
   if(!plan||p.reviews[i])continue;
   const q={symbol:s.symbol,timestamp:s.timestamp,bid:s.bid,ask:s.ask};
   const one=reviewPaperTick(plan,q,p.costs);
   if(one.status!=='PENDING_FUTURE_QUOTES')p.reviews[i]=one;
  }
  if(p.plans.every((plan,i)=>!plan||p.reviews[i])){
   if(p.reviews.some(x=>x&&x.status!=='PAPER_SCORED')){finish(m,'INCOMPLETE','PAPER_INPUT_INVALID');return;}
   finish(m,'SCORED','PAIRED_PAPER_OUTCOMES',p.reviews[0]?.netR??0,p.reviews[1]?.netR??0);
  }
 }
 function report(symbol){
  const m=markets[symbol];if(!m)return null;
  const scored=m.rows.filter(x=>x.status==='SCORED');
  const sum=scored.reduce((a,x)=>[a[0]+x.baselineNetR,a[1]+x.challengerNetR],[0,0]);
  return structuredClone({...common,policy:POLICY,counts:m.n,pending:m.current!==null,
   retainedScored:scored.length,baselineNetR:scored.length?sum[0]:null,challengerNetR:scored.length?sum[1]:null,
   retainedRows:m.rows,statisticalWinner:null});
 }
 return {record,observe,report};
}



