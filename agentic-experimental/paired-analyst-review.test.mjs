import test from 'node:test';
import assert from 'node:assert/strict';
import {createPairedAnalystReview} from './paired-analyst-review.mjs';
import {createObservatory} from './observatory.mjs';
import {make,t} from './scenario-fixtures.mjs';
const record=(p,s,stance='BUY_WATCH')=>p.record({snapshot:s,closedBar:s.candlesM5.at(-1).time,now:t,baseline:{stance,confidence:.9}});
const report=p=>p.report('XAUUSD');
test('same entry and management on same side produce identical net outcomes',()=>{
 const p=createPairedAnalystReview(),s=make();
 assert.equal(record(p,s),true); assert.equal(record(p,s),false);
 p.observe({...s,timestamp:t+2,bid:s.ask+5,ask:s.ask+5.01},t+2);
 const r=report(p);
 assert.equal(r.counts.scored,1);assert.equal(r.retainedRows[0].deltaNetR,0);
 assert.equal(r.baselineNetR,r.challengerNetR);assert.equal(r.ordersCreated,0);
 assert.equal(r.statisticalWinner,null);
});
test('both wait is a tracked decision, not a winning or scored position',()=>{
 const p=createPairedAnalystReview();
 assert.equal(record(p,make({hold:false}),'WAIT'),true);
 const r=report(p);assert.equal(r.counts.bothWait,1);assert.equal(r.counts.scored,0);
 assert.equal(r.retainedRows[0].deltaNetR,null);
});
test('a trade versus wait shows opportunity cost, without fabricating a fill',()=>{
 const p=createPairedAnalystReview(),s=make();
 assert.equal(record(p,s,'WAIT'),true);
 p.observe({...s,timestamp:t+2,bid:s.ask+5,ask:s.ask+5.01},t+2);
 const r=report(p);
 assert.equal(r.baselineNetR,0);assert.ok(r.challengerNetR>0);assert.equal(r.actualBrokerProfitability,false);
});
test('out-of-order quotes cannot settle a pair, and a gap is not scored',()=>{
 const p=createPairedAnalystReview(),s=make();record(p,s);
 p.observe({...s,bid:s.ask+4,ask:s.ask+5},t);
 assert.equal(report(p).pending,true);
 p.observe({...s,timestamp:t+31,bid:s.ask+4,ask:s.ask+5},t+31);
 const r=report(p);assert.equal(r.counts.incomplete,1);assert.equal(r.challengerNetR,null);
});
test('private observatory only pairs the exact candle and preserves original risk verdict',async()=>{
 const s=make(),o=createObservatory({clock:()=>t*1000});o.observe(s,{scheduled:false});
 const bar=s.candlesM5.at(-1).time;
 o.decision({symbol:s.symbol,closedBarTime:bar-300,plan:{stance:'WAIT',confidence:.6}}, {reason:'NO_AI_WATCH'});
 let d=(await o.read({sensor:{},trade:{}})).markets.XAUUSD;
 assert.equal(d.pairedPerformance.counts.skippedInput,1);
 o.decision({symbol:s.symbol,closedBarTime:bar,plan:{stance:'WAIT',confidence:.6}}, {reason:'NO_AI_WATCH'});
 d=(await o.read({sensor:{},trade:{}})).markets.XAUUSD;
 assert.equal(d.pairedPerformance.counts.started,1);
 assert.equal(d.cycles.find(x=>x.bar===bar).risk.code,'NO_AI_WATCH');
});

test('private audit reports paired lifecycle without account, credentials, levels or control of execution',()=>{
 const events=[];const p=createPairedAnalystReview({onAudit:x=>{events.push(x);throw new Error('audit unavailable');}});
 const s=make();assert.equal(record(p,s),true);p.observe({...s,timestamp:t+2,bid:s.ask+5,ask:s.ask+5.01},t+2);
 assert.deepEqual(events.map(x=>x.stage),['RECORDED','SCORED']);
 assert.deepEqual(Object.keys(events[1]).sort(),['bar','baselineNetR','challengerNetR','decisions','reason','stage','symbol']);
 assert.equal(report(p).ordersCreated,0);
});
