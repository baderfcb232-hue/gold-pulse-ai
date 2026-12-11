import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGoldAnalystContext} from './gold-analyst-context.mjs';
const t=Date.parse('2026-12-11T19:00:00Z')/1000;
const d=(series,value,day='2026-12-10',observedByNabdAt=t-10)=>({series,value,day,observedByNabdAt,previousDay:'2026-12-09',frequency:'DAILY_NOT_INTRADAY',change:0.2});
test('fresh, same-date official daily observations are aligned but not live',()=>{
 const a=buildGoldAnalystContext(null,{usdBroadDaily:d('DTWEXBGS',120),realYield10yDaily:d('DFII10',1.7)},t);
 assert.equal(a.dailyInputsAligned,true);assert.equal(a.usdBroadDaily.frequency,'DAILY_NOT_INTRADAY');
 assert.equal(a.liveHeadlineDirectionAvailable,false);
});
test('stale and future context never becomes evidence',()=>{
 const a=buildGoldAnalystContext({source:'US_BLS_OFFICIAL_SCHEDULE',calendarCheckedAt:t+1,state:'NO_NEARBY_BLS_EVENT'},
 {usdBroadDaily:d('DTWEXBGS',120,'2026-11-01'),realYield10yDaily:d('DFII10',1.7,'2026-12-10',t+1),
 fedPostReleaseWindow:{code:'FED_FOMC_STATEMENT_PUBLISHED',timestampSource:'OFFICIAL_FED_RSS_PUBDATE',publishedAt:t+1}},t);
 assert.equal(a.blsSchedule.status,'UNVERIFIED');assert.equal(a.usdBroadDaily,null);assert.equal(a.realYield10yDaily,null);
 assert.equal(a.fedPublication,null);
});
test('mismatched dated FRED observations remain separate and missing calendar is explicit',()=>{
 const a=buildGoldAnalystContext(null,{usdBroadDaily:d('DTWEXBGS',120,'2026-12-11'),realYield10yDaily:d('DFII10',1.7)},t);
 assert.ok(a.usdBroadDaily&&a.realYield10yDaily);assert.equal(a.dailyInputsAligned,false);
 assert.equal(a.blsSchedule.status,'UNVERIFIED');assert.equal(a.verifiedReleaseSurprise,false);
});
