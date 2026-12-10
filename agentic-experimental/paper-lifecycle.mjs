// Independent simulated lifecycle; no broker order, model invocation, or network I/O.
import {scenarioRead} from './scenario-analyst.mjs';
const MARKETS=['XAUUSD','BTCUSD'];
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const int=x=>Number.isSafeInteger(x)&&x>0;
const COST_POLICY=Object.freeze({commissionRiskFraction:.05,slippageEntrySpreadFractionPerSide:.1,maxGapSeconds:30,assumed:true});
const bank=()=>({lastQuote:null,lastBar:null,scenario:null,open:null,reviews:[],counts:{analyzed:0,wait:0,opened:0,scored:0,unverified:0,skippedWhileOpen:0}});
const noExecution={ordersCreated:0,executionAllowed:false,simulationOnly:true,mode:'ISOLATED_DEMO_PAPER_ONLY'};
export function createPaperLifecycle(){
 const markets=Object.fromEntries(MARKETS.map(s=>[s,bank()]));
 function review(m,result){
  m.reviews.unshift({...m.open,result});m.reviews.length=Math.min(m.reviews.length,50);m.open=null;
  m.counts[result.status==='SCORED'?'scored':'unverified']++;
 }
 function observe(snapshot,now,news,goldMacro){
  const s=snapshot,m=markets[s?.symbol];
  if(!m||s.accountType!=='DEMO'||s.executionEnabled!==false||s.environment!=='EXPERIMENTAL_NABD_AGENTIC'||
     !int(now)||!int(s.timestamp)||s.timestamp>now||now-s.timestamp>6||
     !finite(s.bid)||!finite(s.ask)||s.bid<=0||s.ask<=s.bid) return;
  if(m.lastQuote!==null&&s.timestamp<=m.lastQuote)return;
  m.lastQuote=s.timestamp;
  const p=m.open,bar=s.candlesM5?.at(-1)?.time;
  if(p){
   if(s.timestamp-p.lastQuoteAt>COST_POLICY.maxGapSeconds){
    review(m,{status:'UNVERIFIED',reason:'QUOTE_GAP',at:s.timestamp,netR:null});
   }else{
    const isLong=p.side==='LONG',price=isLong?s.bid:s.ask;
    const stop=isLong?price<=p.stop:price>=p.stop,target=isLong?price>=p.target:price<=p.target;
    const horizon=s.timestamp>=p.expiresAt;
    if(horizon||stop||target){
     const gross=isLong?price-p.entry:p.entry-price;
     const cost=COST_POLICY.commissionRiskFraction*p.riskDistance+2*COST_POLICY.slippageEntrySpreadFractionPerSide*p.entrySpread;
     review(m,{status:'SCORED',reason:horizon?'HORIZON':stop?'STOP':'TARGET',
      at:s.timestamp,exit:price,estimatedCostPerUnit:cost,netR:(gross-cost)/p.riskDistance});
    }else{
     p.lastQuoteAt=s.timestamp;p.management='HOLD_WITH_ORIGINAL_STOP_AND_TARGET';
    }
   }
   // Never open a new simulated trade using the same quote that managed/closed the old one.
   if(int(bar)&&(m.lastBar===null||bar>m.lastBar)){m.lastBar=bar;m.counts.skippedWhileOpen++;}
   return;
  }
  if(!int(bar)||(m.lastBar!==null&&bar<=m.lastBar))return;
  const v=scenarioRead(s,now,{news,goldMacro});
  // Incomplete inputs may fill in later; do not consume a candle while its data isn't ready.
  if(!v.asOf)return;
  m.lastBar=bar;m.scenario=v;m.counts.analyzed++;
  if(v.decision!=='PAPER_LONG'&&v.decision!=='PAPER_SHORT'){m.counts.wait++;return;}
  m.open={...v.paper,symbol:s.symbol,side:v.decision==='PAPER_LONG'?'LONG':'SHORT',
   openedAt:s.timestamp,lastQuoteAt:s.timestamp,closedBarAt:bar,entrySpread:s.ask-s.bid,
   management:'HOLD_WITH_ORIGINAL_STOP_AND_TARGET'};m.counts.opened++;
 }
 function report(symbol,now){
  const m=markets[symbol];if(!m)return null;
  const fresh=int(now)&&m.lastQuote!==null&&now>=m.lastQuote&&now-m.lastQuote<=6;
  return structuredClone({...noExecution,costPolicy:COST_POLICY,
   retention:'LATEST_50_REVIEWS_IN_MEMORY_RESETS_ON_RESTART',
   sourceStatus:fresh?'OBSERVED':'NOT_FRESH',lastQuoteAt:m.lastQuote,lastDecision:m.scenario,
   open:m.open,counts:m.counts,reviews:m.reviews,actualBrokerProfitability:false});
 }
 return {observe,report};
}


