import test from 'node:test';
import assert from 'node:assert/strict';
import {createGoldWaitLedger} from './gold-wait-ledger.mjs';
import {createObservatory} from './observatory.mjs';
const t=1796940010;
const frames={M5:300,M15:900,H1:3600,H4:14400};
const make=({short=false,hold=true}={})=>{
 const p=short?-1:1;
 const s={symbol:'XAUUSD',accountType:'DEMO',environment:'EXPERIMENTAL_NABD_AGENTIC',accountLogin:12345678,brokerServer:'JustMarkets-Demo',brokerSymbol:'XAUUSD.m',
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
const wait={created:false,reason:'NO_AI_WATCH'};
const bar=s=>s.candlesM5.at(-1).time;
const put=(o,s,extra={})=>o.record({snapshot:s,now:t,bar:bar(s),stance:'WAIT',verdict:wait,...extra});
test('freezes a paper opportunity before any exit tick and keeps actual veto separate',()=>{
 const s=make(), opposite=make({short:true}), o=createGoldWaitLedger();
 s.candlesH1=opposite.candlesH1;s.candlesH4=opposite.candlesH4;
 put(o,s);put(o,s);
 const r=o.report(), p=r.pending[0];
 assert.equal(r.counts.observed,1);
 assert.equal(p.gate,'NO_AI_WATCH');
 assert.equal(p.setupBlocker,'TIMEFRAME_ALIGNMENT');
 assert.ok(p.stop<p.entry&&p.entry<p.target&&p.triggerLevel<p.entry);
 assert.equal(r.executionAllowed,false);
 assert.equal(JSON.stringify(r).includes('12345678'),false);
 const q={...s,timestamp:t+4,bid:p.target+.01,ask:p.target+.03};
 o.observe(q,t+4);
 const scored=o.report().recent[0];
 assert.equal(scored.result.exitType,'TARGET');
 assert.equal(scored.stop,p.stop);
 assert.equal(scored.result.executionVerified,false);
 assert.ok(Math.abs(scored.result.netR-((q.bid-p.entry-p.riskDistance*.05-p.entrySpread*.2)/p.riskDistance))<1e-10);
});
test('short STOP uses ask, losses are recorded with the same policy as wins',()=>{
 const s=make({short:true}),o=createGoldWaitLedger();put(o,s);
 const p=o.report().pending[0];
 assert.equal(p.direction,'SHORT');
 const q={...s,timestamp:t+4,ask:p.stop+.01,bid:p.stop-.01};
 o.observe(q,t+4);
 const result=o.report().recent[0].result;
 assert.equal(result.exitType,'STOP');
 assert.ok(result.netR<-1);
});
test('missed quotes or wrong feed never turn into a target result',()=>{
 const s=make();
 for(const [lag,account,reason] of [[31,s.accountLogin,'QUOTE_GAP'],[4,98765432,'FEED_CHANGED']]){
  const o=createGoldWaitLedger();put(o,s);
  const q={...s,timestamp:t+lag,bid:1100,ask:1100.05,accountLogin:account};
  o.observe(q,t+lag);
  assert.deepEqual(o.report().recent[0].result,{status:'UNSCORED',reason,netR:null});
 }
});
test('stale, live, no retest, and high spreads are not paper positions',()=>{
 for(const [s,x,k] of [[make(),{now:t+7},'INSUFFICIENT_EVIDENCE'],[{...make(),accountType:'LIVE'}, {},'INSUFFICIENT_EVIDENCE'],
 [make({hold:false}), {},'NO_CANDIDATE'],[{...make(),ask:1100}, {},'NO_CANDIDATE']]){
  const o=createGoldWaitLedger();put(o,s,x);
  assert.equal(o.report().recent[0].stage,k);
  assert.equal(o.report().pending.length,0);
 }
});
test('an accepted intent is not treated as a rejected opportunity',()=>{
 const o=createGoldWaitLedger(),s=make();
 put(o,s,{verdict:{created:true},stance:'BUY_WATCH'});
 assert.equal(o.report().counts.observed,0);
});
test('existing protected observatory reports ledger and independent decision without changing verdict',async()=>{
 let now=t;
 const s=make(),events=[],o=createObservatory({clock:()=>now*1000,onGoldWaitAudit:r=>events.push(r)});
 o.observe(s,{scheduled:true,reason:'M5_CLOSED'});
 o.decision({symbol:'XAUUSD',closedBarTime:bar(s),plan:{stance:'WAIT',confidence:.7},features:{}},wait);
 const read=()=>o.read({sensor:{markets:{}},trade:{},requested:'XAUUSD-'+bar(s)});
 const before=await read();
 const p=before.markets.XAUUSD.goldWaitLedger.pending[0];
 assert.equal(before.markets.XAUUSD.cycles[0].risk.code,'NO_AI_WATCH');
 assert.equal(p.stage,'FROZEN_PAPER');
 assert.equal(before.markets.BTCUSD.goldWaitLedger,null);
 now+=5;
 o.observe({...s,timestamp:now,bid:p.target+.01,ask:p.target+.03},{scheduled:false});
 assert.deepEqual(events.map(x=>x.stage),['FROZEN_PAPER','SCORED_PAPER']);
 assert.equal((await read()).markets.XAUUSD.goldWaitLedger.counts.scored,1);
});
