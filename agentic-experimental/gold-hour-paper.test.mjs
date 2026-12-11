import test from 'node:test';
import assert from 'node:assert/strict';
import {createGoldHourPaper,goldHourSignal} from './gold-hour-paper.mjs';
const t=Date.parse('2026-12-14T11:00:00Z')/1000;
const s={symbol:'XAUUSD',accountType:'DEMO',executionEnabled:false,environment:'EXPERIMENTAL_NABD_AGENTIC',
 multiTimeframeVerified:true,timestamp:t,bid:2100,ask:2100.2,candlesH1:[{time:t-3600}],candlesM5:[{time:t-300}]};
const wait=()=>({decision:'WAIT',reason:'BASE_WAIT'});
const long=()=>({side:'LONG',atr:2,reason:'RECLAIM'});
test('a valid hourly reclaim follows prior trend and no signal spans an hourly gap',()=>{
 const candles=Array.from({length:70},(_,i)=>{const close=i===68?2125:2100+.5*i;return {time:t-(70-i)*3600,close,open:close-.25,high:close+1,low:close-1};});
 const x={...s,candlesH1:candles};
 assert.equal(goldHourSignal(x).side,'LONG');
 candles.splice(68,1);
 assert.equal(goldHourSignal(x).reason,'H1_GAP');
});
test('same sample, challenger paper opens, only future bid scores, no live execution',()=>{
 let events=[];const p=createGoldHourPaper({onAudit:e=>events.push(e),selection:long,baseline:wait});
 p.observe({...s,accountType:'REAL'},t);p.observe({...s,executionEnabled:true},t);
 p.observe(s,t);p.observe({...s,bid:2200,ask:2200.2},t);
 assert.equal(events.filter(x=>x.stage==='OPEN_PAPER').length,1);
 assert.equal(p.report().arms.hourly.trades,0);
 p.observe({...s,timestamp:t+2,bid:2105,ask:2105.2},t+2);
 assert.equal(p.report().arms.hourly.trades,1);
 assert.equal(p.report().arms.prior.trades,0);
 assert.equal(p.report().executionAllowed,false);
 assert.equal(p.report().arms.hourly.pending,false);
 const next=t+3600;
 p.observe({...s,timestamp:next,candlesH1:[{time:t}],candlesM5:[{time:next-300}]},next);
 assert.equal(events.filter(x=>x.stage==='OPEN_PAPER').length,1);
});
test('quote gaps are not scored',()=>{
 const p=createGoldHourPaper({selection:long,baseline:wait});
 p.observe(s,t);p.observe({...s,timestamp:t+61,bid:2200,ask:2200.2},t+61);
 assert.equal(p.report().arms.hourly.netR,null);
 assert.equal(p.report().arms.hourly.incomplete,1);
});
test('news veto is common to both arms',()=>{
 const p=createGoldHourPaper({selection:long,baseline:()=>({decision:'WAIT',reason:'WAIT_AFTER_OFFICIAL_FOMC_STATEMENT'})});
 p.observe(s,t);assert.equal(p.report().arms.hourly.pending,false);
});
test('old close, price, weekend and invalid spread do not create a paper entry',()=>{
 const p=createGoldHourPaper({selection:long,baseline:wait});
 p.observe({...s,candlesM5:[{time:t-600}]},t);
 p.observe(s,t+7);
 p.observe({...s,ask:2101},t);
 const weekend=t-86400;
 p.observe({...s,timestamp:weekend,candlesH1:[{time:weekend-3600}],candlesM5:[{time:weekend-300}]},weekend);
 assert.equal(p.report().windows,0);
});
