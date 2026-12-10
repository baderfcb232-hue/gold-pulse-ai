import test from 'node:test';
import assert from 'node:assert/strict';
import {createPaperLifecycle} from './paper-lifecycle.mjs';
import {createObservatory} from './observatory.mjs';
import {make,t} from './scenario-fixtures.mjs';
const move=(s,ts,bid,ask)=>({...s,timestamp:ts,bid,ask});
const view=(p,now=t)=>p.report('XAUUSD',now);
test('analyze, open, hold, reach target, review after costs, no duplicate entry',()=>{
 const p=createPaperLifecycle(),s=make();p.observe(s,t);
 const opened=view(p).open; assert.equal(opened.side,'LONG');
 p.observe(move(s,t+1,s.bid,s.ask),t+1);assert.equal(view(p,t+1).open.management,'HOLD_WITH_ORIGINAL_STOP_AND_TARGET');
 p.observe(move(s,t+2,opened.target+.1,opened.target+.12),t+2);
 const r=view(p,t+2),review=r.reviews[0];assert.equal(r.open,null);
 assert.equal(review.result.reason,'TARGET');assert.equal(review.result.status,'SCORED');
 assert.ok(review.result.netR<(review.result.exit-review.entry)/review.riskDistance);
 p.observe(move(s,t+3,s.bid,s.ask),t+3);assert.equal(view(p,t+3).counts.opened,1);assert.equal(r.ordersCreated,0);
});
test('short stop uses ask and books adverse gap in execution price',()=>{
 const p=createPaperLifecycle(),s=make({short:true});p.observe(s,t);
 const k=view(p).open.stop;
 p.observe(move(s,t+1,k-.02,k+.25),t+1);
 const d=view(p,t+1).reviews[0];assert.equal(d.result.reason,'STOP');
 assert.ok(d.result.netR<-1);
});
test('stale or LIVE data and another market cannot close the paper position',()=>{
 const p=createPaperLifecycle(),s=make();p.observe(s,t);const k=view(p).open.target;
 for(const v of [{...s,accountType:'LIVE'},{...s,symbol:'BTCUSD'},s]){
  p.observe({...v,bid:k+1,ask:k+2},t+12);
 }
 assert.equal(view(p,t+12).sourceStatus,'NOT_FRESH');assert.equal(view(p,t+12).reviews.length,0);
 p.observe(move(s,t+33,k+1,k+2),t+33);
 const d=view(p,t+33).reviews[0].result;assert.equal(d.reason,'QUOTE_GAP');
 assert.equal(d.netR,null);assert.equal(view(p,t+33).counts.scored,0);
});
test('unconfirmed analysis does not open and expiry is observed using continuous quotes',()=>{
 const w=createPaperLifecycle();w.observe(make({hold:false}),t);assert.equal(view(w).counts.wait,1);assert.equal(view(w).open,null);
 const p=createPaperLifecycle(),s=make();p.observe(s,t);
 for(let elapsed=30;elapsed<=1800;elapsed+=30)p.observe(move(s,t+elapsed,s.bid,s.ask),t+elapsed);
 assert.equal(view(p,t+1800).reviews[0].result.reason,'HORIZON');
});
test('private observatory entry point reports shadow lifecycle and no execution permission',async()=>{
 let now=t;const o=createObservatory({clock:()=>now*1000});const s=make();
 o.observe(s,{scheduled:false});
 let v=(await o.read({sensor:{},trade:{}})).markets.XAUUSD;
 assert.equal(v.paperLifecycle.open.side,'LONG');
 now++;
 const k=v.paperLifecycle.open.target;
 o.observe(move(s,now,k+.1,k+.12),{scheduled:false});
 v=(await o.read({sensor:{},trade:{}})).markets.XAUUSD;
 assert.equal(v.paperLifecycle.counts.scored,1);
 assert.equal(v.paperLifecycle.executionAllowed,false);
});
