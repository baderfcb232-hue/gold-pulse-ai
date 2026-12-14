import assert from 'node:assert/strict';
import test from 'node:test';
import {coverage,replay} from './gold-v16-two-years.mjs';

const start=Date.UTC(2024,10,24)/1000,day=86400;
const trade=(t,r,source='OPEN')=>({t,source,dir:1,d:4,spread:.18,fill:1,hold:7200,
 end:t+600,result:{r,mae:Math.min(0,r),why:'time'}});
test('boundaries reject shorter samples and exclude candles outside the period',()=>{
 const first={time:start+day+3600},last={time:start+730*day-300};
 assert.throws(()=>coverage([first]),/UNEXPECTED_EXPORT/);
 assert.throws(()=>coverage([last]),/UNEXPECTED_EXPORT/);
 assert.deepEqual(coverage([{time:start-day},first,last,{time:start+730*day}]).data,[first,last]);
});
test('year two carries the closing balance, without resetting sizing or counting twice',()=>{
 const boundary=start+365*day;
 const r=replay([trade(start-300,1),trade(boundary-day,2),trade(boundary,-1),
  trade(start+730*day-300,1)],true);
 assert.equal(r.summary.n,2);
 assert.equal(r.annual[0].closing,2008);
 assert.equal(r.annual[1].opening,2008);
 assert.equal(r.annual[1].closing,2004);
 assert.equal(r.annual[1].returnPct,Number((-400/2008).toFixed(6)));
 assert.equal(r.ledger.length,2);
});
test('no trades before first entry, and no second daytime bet after loss',()=>{
 const t=start+500*day;
 const r=replay([trade(t,-1,'INTRADAY'),trade(t+3600,1,'INTRADAY')]);
 assert.equal(r.annual[0].trades,0);
 assert.equal(r.annual[1].opening,2000);
 assert.equal(r.summary.n,1);
 assert.equal(r.endingUSD,1996);
 assert.equal(r.ledger,undefined);
});
