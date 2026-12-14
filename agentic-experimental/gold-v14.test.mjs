import test from 'node:test';
import assert from 'node:assert/strict';
import {account} from './gold-v12.mjs';
import {fills,scenarios} from './gold-v13.mjs';
import {comparisons,robustness,cutoff,evaluate} from './gold-v14.mjs';

const trade=(t,r,source='INTRADAY')=>({t,dir:1,source,d:4,spread:.18,fill:1,
 hold:7200,end:t+600,result:r===null?null:{r,mae:Math.min(0,r),why:'time'}});
const ledger=tape=>account(tape,0,172800,undefined,2000,{capInitial:true,secondAfterWin:true});

test('loss, flat and missing path each lock out a second daytime trade until tomorrow',()=>{
 for(const r of [-1,0,null]){
  const {accepted,summary}=ledger([trade(300,r),trade(1200,1),trade(86700,1)]);
  assert.deepEqual(accepted.map(z=>z.t),r===null?[86700]:[300,86700]);
  assert.equal(summary.missing,Number(r===null));
 }
});
test('open does not consume a daytime slot, overlap cannot borrow a future win, third is blocked',()=>{
 const tape=[trade(300,-1,'OPEN'),trade(900,.1),trade(1200,1),trade(1500,1),trade(2100,1)];
 assert.deepEqual(ledger(tape).accepted.map(z=>z.t),[300,900,1500]);
 assert.equal(account(tape,0,172800).summary.n,4);
});
test('below minimum lot is not a fill and does not count against re-entry',()=>{
 const {summary}=ledger([{...trade(300,-1),d:20},trade(900,1),trade(1500,1)]);
 assert.equal(summary.skipped,1);
 assert.equal(summary.n,2);
});
test('hybrid policies choose by source only, with identical entries',()=>{
 const tape=[trade(300,1,'OPEN'),trade(1200,1),trade(2100,1)];
 const fixed=[trade(300,-1,'OPEN'),trade(1200,-1),trade(2100,1)];
 const x=comparisons(tape,fixed,0,86400);
 assert.equal(x.fixedOpenSecond.usd,4);
 assert.equal(x.fixedDaySecond.usd,0);
 assert.equal(x.fixedDaySecond.n,2);
 assert.equal(x.v13.usd,12);
 assert.equal(x.fixed.longestLossRun,2);
 assert.throws(()=>comparisons(tape,fixed.slice(1),0,86400),/ENTRY_STREAM_MISMATCH/);
 assert.throws(()=>comparisons(tape,[{...fixed[0],dir:-1},...fixed.slice(1)],0,86400),/ENTRY_STREAM_MISMATCH/);
});
test('fixed stop stays in place after 1.5R while trailing exit waits until the next candle',()=>{
 const rows=[{}, {high:107,low:99}, {high:109,low:100}].map((z,i)=>({
  time:300+300*i,open:100,spread:.2,...z}));
 const decisions=[{...trade(600,1,'OPEN'),index:0}];
 const run=trail=>fills(rows,decisions,scenarios.base,trail)[0].result;
 assert.equal(run().why,'protected');
 assert.equal(run(false).why,'target');
});
test('month sensitivity aligns months with zero activity and excludes ties',()=>{
 const x=robustness({v13:{usd:2,monthly:{a:2}},fixedOpenSecond:{usd:5,monthly:{a:2,b:3}}});
 assert.deepEqual(x,{deltaUSD:3,monthsWithActivity:2,leadsAfterExclusion:1,minDeltaUSD:0,maxDeltaUSD:3});
});
test('old history cannot be presented as a forward run',()=>{
 assert.equal(cutoff,Date.UTC(2026,11,15)/1000);
 assert.throws(()=>evaluate([{time:cutoff-300}],'forward'),/NO_NEW_COMPLETE_WINDOW/);
 assert.throws(()=>evaluate([],'other'),/INVALID_MODE/);
});
