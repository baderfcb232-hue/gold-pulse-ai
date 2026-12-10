import test from 'node:test';
import assert from 'node:assert/strict';
import {makeAnalystBrief} from './analyst-brief.mjs';
import {createObservatory} from './observatory.mjs';
const n=1796933500000, now=new Date(n).toISOString();
const market={status:'SENSOR_OBSERVED',candleCounts:{M5:240,M15:240,H1:240,H4:240}};
const latestQuote={at:now};
const plan={stance:'WAIT',confidence:.8,thesis:'Weak follow through',alternative:'Trend can resume',
 invalidation:'Break and hold above prior high',riskNotes:'Review once M15 closes above that level',horizon:30,fromJournal:true};
test('WAIT reports thesis, opposing case and next check without treating it as a win or fill',()=>{
 const b=makeAnalystBrief({cycle:{...plan,evaluation:{status:'SCORED',hit:true}},market,latestQuote,now});
 assert.equal(b.analysis.nextReview,plan.riskNotes);
 assert.equal(b.analysis.counterThesis,plan.alternative);
 assert.equal(b.analysis.journalEvidence,'JOURNAL_RECORD');
 assert.deepEqual(b.analysis.evidenceGaps,[]);
 assert.equal(b.review.state,'WAIT_NOT_DIRECTIONALLY_SCORED'); assert.equal(b.review.directionHit,null);
 assert.equal(b.executionAllowed,false);
});
test('old price and incomplete history are visible and are not fabricated into evidence',()=>{
 const inputs={market:{...market,candleCounts:{...market.candleCounts,H4:199}},now};
 assert.equal(makeAnalystBrief({...inputs,latestQuote}).market.state,'INCOMPLETE_EMA200_HISTORY');
 const b=makeAnalystBrief({...inputs,latestQuote:{at:new Date(n-9_000).toISOString()},cycle:{stance:'WAIT'}});
 assert.equal(b.market.state,'CURRENT_FEED_UNVERIFIED');
 assert.ok(b.analysis.evidenceGaps.includes('MISSING_COUNTERTHESIS'));
 assert.ok(b.analysis.evidenceGaps.includes('MISSING_WAIT_REASSESSMENT'));
});
test('an unpersisted analysis and a reported ACK cannot become a confirmed trade',()=>{
 const b=makeAnalystBrief({cycle:{...plan,stance:'BUY_WATCH',fromJournal:false,
  analysisIssue:{stage:'PERSISTENCE_FAILED'},risk:{status:'ACCEPTED'},ack:{status:'FILLED',deal:'999'},fill:{lot:1}}});
 assert.equal(b.analysis.state,'NOT_PERSISTED');
 assert.equal(b.analysis.journalEvidence,'NOT_VERIFIED_BY_THIS_VIEW');
 assert.equal(b.execution.ack,'FILLED'); assert.ok(!('fill' in b.execution));
 assert.equal(b.review.state,'DIRECTION_OUTCOME_UNVERIFIED');
});
test('the protected observatory read includes briefs for archived decisions and unseen markets',async()=>{
 const o=createObservatory({clock:()=>n});
 const bar=Math.floor(n/1000)-300;
 const response=await o.read({sensor:{markets:{XAUUSD:market}},trade:{},
  journal:{viewDecisions:async()=>[{symbol:'XAUUSD',bar,analyzed_at:now,stance:'WAIT',
   plan_summary:{thesis:plan.thesis,counterThesis:plan.alternative,riskNotes:plan.riskNotes,
   invalidation:plan.invalidation,timeHorizonMinutes:30}}]}});
 assert.equal(response.markets.XAUUSD.analystBrief.analysis.journalEvidence,'JOURNAL_RECORD');
 assert.equal(response.markets.XAUUSD.cycles[0].analystBrief.analysis.nextReview,plan.riskNotes);
 assert.equal(response.markets.BTCUSD.analystBrief.analysis.state,'NO_ANALYSIS_OBSERVED');
 assert.equal(response.markets.BTCUSD.analystBrief.executionAllowed,false);
});
