import test from 'node:test';
import assert from 'node:assert/strict';
import {proof,checkPins,compare,eligibleRows,verdict,start} from './gold-v21-frozen.mjs';

test('pinned ledger and changes match every account balance',()=>{
 const r=proof();
 assert.equal(r.pinned,21);
 assert.equal(r.executionAllowed,false);
 assert.equal(r.status,'HISTORICAL_ONLY');
 assert.equal(r.changes.length,20);
 assert.equal(r.v21.tiny,40);
 assert.equal(r.sharedUSD,-10.6755);
 assert.equal(r.withoutBestDay,-11.0815);
 assert.equal(verdict(r,r,0),'ADVANTAGE_NOT_ROBUST');
});
test('source drift blocks evaluation',()=>{
 assert.throws(()=>checkPins(()=>''),/VERSION_DRIFT/);
});
const trade=(signal,netUSD)=>({signal,netUSD});
test('entry timestamps and identity must match',()=>{
 const a=trade('2026-12-16T07:30',1);
 assert.throws(()=>compare([a,a],[]),/INVALID_OR_UNORDERED/);
 assert.throws(()=>compare([{...a,side:'BUY'}],[{...a,side:'SELL'}]),/ENTRY_MISMATCH/);
 assert.throws(()=>compare([trade('2026-12-16T07:31',2)],[]),/INVALID_OR_UNORDERED/);
 assert.throws(()=>compare([{...a,netUSD:NaN}],[]),/INVALID_OR_UNORDERED/);
});
test('new trades and zero results remain distinct',()=>{
 const a=trade('2026-12-16T07:30',0),b=trade('2026-12-17T07:30',1);
 const r=compare([a],[{...a,netUSD:1},b]);
 assert.equal(r.common,1);
 assert.equal(r.recovered,1);
 assert.equal(r.additionalUSD,1);
 assert.equal(r.withoutBestMonth,0);
 assert.equal(verdict(r,r,0),'ADVANTAGE_NOT_ROBUST');
 assert.equal(verdict(r,r,1),'INCOMPLETE');
 assert.equal(verdict(compare([],[]),r,0),'NO_COMPARABLE_TRADES');
});
test('a good result is for research only and must also survive cost stress',()=>{
 const base=['2026-12-16T07:30','2027-01-04T07:30'].map(s=>trade(s,-1));
 const next=base.map(x=>({...x,netUSD:1}));
 const r=compare(base,next);
 assert.equal(verdict(r,r,0),'RESEARCH_REVIEW_ONLY');
 assert.equal(verdict(r,compare(next,base),0),'ADVANTAGE_NOT_ROBUST');
});
test('discard unfinished bars and reject older, sparse, or gapped exports',()=>{
 const rows=Array.from({length:181},(_,i)=>({time:start+(i-180)*86400}));
 for(let i=1;i<=30;i++)rows.push({time:start+i*300});
 const asOf='2026-12-16T02:05';
 assert.equal(eligibleRows(rows,asOf).at(-1).time,start+7200);
 assert.throws(()=>eligibleRows(rows.slice(0,180),asOf),/NO_NEW_COMPLETED_WINDOW/);
 assert.throws(()=>eligibleRows(rows.slice(1),asOf),/SHORT_WARMUP/);
 assert.throws(()=>eligibleRows(rows.filter((_,i)=>i!==185),asOf),/INTRADAY_GAP/);
 assert.throws(()=>eligibleRows(rows.filter((_,i)=>i<10||i>=20),asOf),/DISCONTINUOUS_EXPORT/);
 assert.throws(()=>eligibleRows(rows,'2026-12-16T02:08'),/EXPECTED_BROKER/);
});
