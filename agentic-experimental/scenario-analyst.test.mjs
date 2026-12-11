import test from 'node:test';
import assert from 'node:assert/strict';
import {scenarioRead,scenarioGoldShortFrameResearch,reviewPaper} from './scenario-analyst.mjs';
import {createObservatory} from './observatory.mjs';
const t=1796940010;
const frames={M5:300,M15:900,H1:3600,H4:14400};
const make=({short=false,hold=true}={})=>{
 const p=short?-1:1;
 const s={symbol:'XAUUSD',accountType:'DEMO',environment:'EXPERIMENTAL_NABD_AGENTIC',
  executionEnabled:false,multiTimeframeVerified:true,timestamp:t,receivedAt:t};
 for(const [tf,seconds] of Object.entries(frames)){
  const end=Math.floor(t/seconds)*seconds;
  s['candles'+tf]=Array.from({length:240},(_,i)=>{
   const v=1000+p*i*.2;
   return {time:end-(240-i)*seconds,open:v,high:v+.2,low:v-.2,close:v};
  });
 }
 const q=s.candlesM5;
 const side=short?'low':'high';
 const level=q[237][side];
 const c=level+p*.2;
 q[238]={...q[238],open:c,close:c,low:c-.05,high:c+.05};
 q[239]={...q[239],open:c,close:c,low:short?c-.05:level,high:short?level:c+.05};
 if(!hold)q[239]={...q[239],low:short?c-.05:level-2,high:short?level+2:c+.05};
 const mid=c+p*.01;
 return {...s,bid:mid-.01,ask:mid+.01};
};
test('distinct long and short cases on frozen real-format candles, no execution route',()=>{
 for(const [short,result] of [[false,'PAPER_LONG'],[true,'PAPER_SHORT']]){
  const p=scenarioRead(make({short}),t);
  assert.equal(p.decision,result); assert.equal(p.scenarios.length,2);
  assert.equal(p.executionAllowed,false); assert.ok(p.paper);
 }
});
test('reject invalidation, stale input, missing history, gaps, and high spread',()=>{
 const base=make();
 assert.equal(scenarioRead(make({hold:false}),t).decision,'WAIT');
 assert.equal(scenarioRead(base,t+7).reason,'NO_FRESH_VERIFIED_DEMO_INPUT');
 assert.equal(scenarioRead({...base,candlesH4:base.candlesH4.slice(-199)},t).reason,'INCOMPLETE_OR_STALE_HISTORY');
 assert.equal(scenarioRead({...base,candlesM5:base.candlesM5.filter((_,i)=>i!==233)},t).reason,'M5_SETUP_SPANS_DATA_GAP');
 assert.equal(scenarioRead({...base,ask:base.bid+4},t).reason,'SPREAD_TOO_WIDE');
});
test('one refuses future candles and LIVE accounts',()=>{
 const s=make();s.candlesM5.at(-1).time+=300;
 assert.equal(scenarioRead(s,t).reason,'INCOMPLETE_OR_STALE_HISTORY');
 assert.equal(scenarioRead({...make(),accountType:'LIVE'},t).decision,'WAIT');
});
test('paper review uses executable side, observed price and explicit costs',()=>{
 const p=scenarioRead(make(),t),tick={symbol:p.symbol,timestamp:t+2,bid:p.paper.target+.1,ask:p.paper.target+.2};
 const r=reviewPaper(p,[tick],{commissionPerUnit:.05,slippagePerSide:.03});
 assert.equal(r.exitType,'TARGET');assert.equal(r.executionVerified,false);
 assert.ok(Math.abs(r.netR-(tick.bid-p.paper.entry-.11)/p.paper.riskDistance)<1e-10);
 assert.equal(reviewPaper(p,[tick],{}).status,'COSTS_OR_GAP_POLICY_UNVERIFIED');
 assert.equal(reviewPaper(p,[{...tick,timestamp:t+80}],{commissionPerUnit:0,slippagePerSide:0}).status,'QUOTE_GAP');
 assert.equal(reviewPaper(p,[{...tick,symbol:'BTCUSD'}],{commissionPerUnit:0,slippagePerSide:0}).status,'INVALID_QUOTE_SEQUENCE');
});
test('authenticated observatory projection can display candidate without a solver or order writer',async()=>{
 const o=createObservatory({clock:()=>t*1000});o.observe(make(),{scheduled:false});
 const r=await o.read({sensor:{},trade:{}});
 assert.equal(r.markets.XAUUSD.scenarioDesk.decision,'PAPER_LONG');
 assert.equal(r.markets.XAUUSD.scenarioDesk.simulationOnly,true);
 assert.equal(r.markets.BTCUSD.scenarioDesk,null);
});

test('short-frame gold research can test a retest despite higher-frame disagreement without touching the strict policy',async()=>{
 const s=make(), opposite=make({short:true});
 s.candlesH1=opposite.candlesH1;s.candlesH4=opposite.candlesH4;
 assert.equal(scenarioRead(s,t).decision,'WAIT');
 const candidate=scenarioGoldShortFrameResearch(s,t);
 assert.equal(candidate.decision,'PAPER_LONG');
 assert.equal(candidate.executionAllowed,false);
 const o=createObservatory({clock:()=>t*1000});o.observe(s,{scheduled:false});
 const {goldFramePaper,scenarioDesk,pairedPerformance}=(await o.read({sensor:{},trade:{}})).markets.XAUUSD;
 assert.equal(goldFramePaper.counts.started,1);
 assert.equal(scenarioDesk.decision,'WAIT');
 assert.equal(pairedPerformance.counts.started,0);
 assert.equal(goldFramePaper.ordersCreated,0);
});
test('alternative still rejects invalidated breaks, Bitcoin and live accounts',()=>{
 const failed=make({hold:false});assert.equal(scenarioGoldShortFrameResearch(failed,t).decision,'WAIT');
 assert.equal(scenarioGoldShortFrameResearch({...make(),symbol:'BTCUSD'},t).reason,'GOLD_RESEARCH_ONLY');
 assert.equal(scenarioGoldShortFrameResearch({...make(),accountType:'LIVE'},t).decision,'WAIT');
});
