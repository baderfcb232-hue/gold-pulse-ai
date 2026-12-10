import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFedStatements,parseFredReference,goldMacroContext,createGoldContextMonitor} from './gold-context.mjs';
import {scenarioRead} from './scenario-analyst.mjs';
import {createObservatory} from './observatory.mjs';
import {make,t} from './scenario-fixtures.mjs';
const utc=x=>Date.parse(x)/1000, now=utc('2026-12-10T20:00:00Z');
const makeRss=(d='20261209',pub='Wed, 9 Dec 2026 19:00:00 GMT',host='www.federalreserve.gov',title='Federal Reserve issues FOMC statement')=>
 `<rss><channel><item><title>${title}</title><link><![CDATA[https://${host}/newsevents/pressreleases/monetary${d}a.htm]]></link><pubDate><![CDATA[${pub}]]></pubDate></item></channel></rss>`;
const table=(...rows)=>'<table id="recent-obs">'+rows.map(([d,v])=>`<tr><td>${d}:&nbsp;</td><td class="series-obs value">${v}</td></tr>`).join('')+'</table>';
test('only dated official FOMC statements already published are accepted',()=>{
 assert.equal(parseFedStatements(makeRss(),now).publishedAt,utc('2026-12-09T19:00:00Z'));
 assert.equal(parseFedStatements(makeRss('20261211','Fri, 11 Dec 2026 19:00:00 GMT'),now),null);
 assert.equal(parseFedStatements(makeRss(undefined,undefined,'not-fed.example'),now),null);
 assert.equal(parseFedStatements(makeRss(undefined,undefined,undefined,'FOMC minutes'),now),null);
});
test('date-only observations do not become intraday ticks or matching days by assumption',()=>{
 const r=table(['2026-12-12',3],['2026-12-08',2.88],['2026-12-07',2.89]);
 const u=table(['2026-12-04',124],['2026-12-03',123]);
 const y=parseFredReference(r,'DFII10',now),d=parseFredReference(u,'DTWEXBGS',now);
 assert.equal(y.day,'2026-12-08');assert.equal(y.change,-.01);
 const context=goldMacroContext({DFII10:{receivedAt:now,value:y},DTWEXBGS:{receivedAt:now,value:d}},now);
 assert.equal(context.dailyInputsAligned,false);assert.equal(context.liveDollarOrYieldVerified,false);
 assert.equal(context.headlineDirection,'UNVERIFIED');
 assert.equal(goldMacroContext({DFII10:{receivedAt:now,value:y}},now-1).realYield10yDaily,null);
});
test('Fed pause is limited to gold and the verified window; daily proxies cannot create a trade',()=>{
 const x={fedPostReleaseWindow:{publishedAt:t-120,timestampSource:'OFFICIAL_FED_RSS_PUBDATE'}};
 const s=make();
 assert.equal(scenarioRead(s,t,{goldMacro:x}).reason,'WAIT_AFTER_OFFICIAL_FOMC_STATEMENT');
 assert.equal(scenarioRead({...s,symbol:'BTCUSD'},t,{goldMacro:x}).decision,'PAPER_LONG');
 assert.equal(scenarioRead(s,t,{goldMacro:{...x,fedPostReleaseWindow:{...x.fedPostReleaseWindow,publishedAt:t-901}}}).decision,'PAPER_LONG');
 assert.equal(scenarioRead(s,t,{goldMacro:{dailyInputsAligned:true}}).executionAllowed,false);
});
test('monitor fetches only official references; fast poll does not re-fetch daily datasets',async()=>{
 const seen=[];
 const m=createGoldContextMonitor({clock:()=>now,fetcher:async url=>{seen.push(url);
  return {ok:true,text:async()=>url.includes('federalreserve')?makeRss():table(['2026-12-08',2.88],['2026-12-07',2.89])};
 }});
 await m.poll();assert.equal(seen.length,3);
 await m.poll({daily:false});assert.equal(seen.length,4);assert.ok(seen.at(-1).includes('federalreserve.gov'));
 assert.equal(m.report().fed.code,'FED_FOMC_STATEMENT_PUBLISHED');
});
test('gold feed is integrated into the private shadow, not the existing executor',async()=>{
 const o=createObservatory({clock:()=>t*1000,goldContext:()=>({
  fedPostReleaseWindow:{publishedAt:t-60,timestampSource:'OFFICIAL_FED_RSS_PUBDATE'}})});
 const s=make();o.observe(s,{scheduled:false});
 const result=await o.read({sensor:{},trade:{}});
 assert.equal(result.markets.XAUUSD.scenarioDesk.reason,'WAIT_AFTER_OFFICIAL_FOMC_STATEMENT');
 assert.equal(result.markets.XAUUSD.paperLifecycle.ordersCreated,0);
});
