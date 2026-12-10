import test from 'node:test';
import assert from 'node:assert/strict';
import {parseBlSSchedule,createOfficialEventWatch} from './official-event-watch.mjs';
import {scenarioRead} from './scenario-analyst.mjs';
import {make,t} from './scenario-fixtures.mjs';
const ics=(...events)=>['BEGIN:VCALENDAR',...events.flatMap(([time,title,extra])=>
 ['BEGIN:VEVENT','DTSTART;TZID=US-Eastern:'+time,'SUMMARY:'+title,...(extra?[extra]:[]),'END:VEVENT']),
 'END:VCALENDAR'].join('\r\n');
test('BLS date parsing respects both DST offsets, excludes bogus and cancelled entries',()=>{
 const r=parseBlSSchedule(ics(['20260710T083000','Employment Situation'],['20261211T083000','Consumer Price Index'],
 ['20261101T013000','Producer Price Index'],['20261212T083000','Consumer Price Index','STATUS:CANCELLED'],
 ['20260230T083000','Consumer Price Index'],['20261212T083000','Local Jobs']));
 assert.deepEqual(r.map(x=>[x.code,new Date(x.at*1000).toISOString()]),[
 ['US_PAYROLLS','2026-07-10T12:30:00.000Z'],['US_CPI','2026-12-11T13:30:00.000Z']]);
});
test('unknown feed stays unknown, fresh schedule flags time not direction, then expires',async()=>{
 const at=Date.parse('2026-12-11T13:25:00Z')/1000;
 const w=createOfficialEventWatch({clock:()=>at,fetcher:async()=>({ok:true,text:async()=>ics(['20261211T083000','Consumer Price Index'])})});
 assert.equal(w.report().state,'SCHEDULE_UNVERIFIED');await w.poll();
 const view=w.report();
 assert.equal(view.state,'SCHEDULED_HIGH_IMPACT_WINDOW');assert.equal(view.near.code,'US_CPI');
 assert.equal(view.liveNewsVerified,false);assert.equal(view.directionFromCalendar,false);
 assert.equal(w.report(at+86401).state,'SCHEDULE_UNVERIFIED');
});
test('research candidate waits near an official event without treating a forecast as an order',()=>{
 const s=make();
 assert.equal(scenarioRead(s,t).decision,'PAPER_LONG');
 const news={state:'SCHEDULED_HIGH_IMPACT_WINDOW',near:{code:'US_CPI',at:t+120,source:'US_BLS_OFFICIAL_SCHEDULE'}};
 const p=scenarioRead(s,t,{news});
 assert.equal(p.decision,'WAIT');assert.equal(p.reason,'WAIT_FOR_SCHEDULED_MACRO_RISK_WINDOW');
 assert.equal(p.newsContext.liveNewsVerified,false);
 assert.equal(scenarioRead(s,t,{news:{...news,near:{...news.near,source:'UNVERIFIED'}}}).decision,'PAPER_LONG');
});
