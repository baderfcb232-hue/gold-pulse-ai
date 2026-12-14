import test from 'node:test';
import assert from 'node:assert/strict';
import {initialOpen,openingWindow,observeOpen,openingBlock,summarizeOpen,createOpenStore} from './gold-open-paper.mjs';
import {quality,morning,positionRisk} from './gold-open-policy.mjs';
import {connectResearchJournal,createResearchJournal} from './research-journal-pg.mjs';
const at=Date.UTC(2026,11,14,23,30)/1000;
function quote(slot=at){
 const bar=t=>({time:t,open:2000,close:2000,high:2001,low:1999});
 return {symbol:'XAUUSD',brokerSymbol:'XAUUSD.m',accountType:'DEMO',executionEnabled:false,
  environment:'EXPERIMENTAL_NABD_AGENTIC',brokerServer:'JustMarkets-Demo',accountLogin:100,
  timestamp:slot+1,bid:2000,ask:2000.18,contractSize:100,tickSize:.01,tickValue:1,multiTimeframeVerified:true,
  candlesM5:[bar(slot-5700),...Array.from({length:6},(_,j)=>bar(slot-1800+j*300))]};
}
function warmed(direction=1){
 return {...initialOpen(),observations:Array.from({length:20},(_,i)=>({t:at-86400*(20-i),
  prev:2000-30*direction,spread:.18,vol:2}))};
}
test('clock switches season and never admits late or early observations',()=>{
 for(const t of [at,Date.UTC(2026,6,2,22,30)/1000]){
  assert.equal(openingWindow(t),true);assert.equal(openingWindow(t+30),true);
  assert.equal(openingWindow(t+31),false);assert.equal(openingWindow(t-1),false);
  assert.equal(openingWindow(t+3600),false);
 }
});
test('lot rounding reserves fees, never forces minimum size',()=>{
 assert.equal(positionRisk(2000,8,.18),0);assert.equal(positionRisk(2000,4,.18),4);
 assert.equal(positionRisk(2000,12,.18,1,null),8);
 assert.throws(()=>positionRisk(2000,NaN,.18));assert.throws(()=>positionRisk(2000,4,.18,1,{step:0,min:.01,contract:100}));
});
test('quality and trend conflicts veto analysis, no path authorizes execution',()=>{
 const base={d:4,relative:1,spread:.18,spreadRef:.18,t:at,h:5400,opening:true,trend5:1,trend20:-1};
 assert.equal(quality({...base,relative:2.9}),'VOLATILITY');
 assert.equal(quality({...base,spread:1}),'SPREAD');
 assert.equal(morning(base,[]).side,0);
 const ok=morning({...base,trend20:1},[{end:at+100,withTrend:1,againstTrend:-1}]);
 assert.equal(ok.n,0);assert.equal(ok.side,1);assert.equal(ok.executionAllowed,false);
});
test('invalid, synthetic, old, wrong symbol, out-of-order and missing candles cannot update',()=>{
 const q=quote(),s=initialOpen();
 for(const patch of [{timestamp:at-7},{brokerServer:'synthetic-demo'},{symbol:'BTCUSD'},{executionEnabled:true},{accountType:'LIVE'},
  {candlesM5:q.candlesM5.slice(1)},{bid:NaN},{timestamp:at+2},{multiTimeframeVerified:false}]){
  assert.equal(observeOpen(s,{...q,...patch},at+1),s);
 }
 q.candlesM5[3].time-=300;assert.equal(openingBlock(q,at),null);
});
test('warm-up is durable, missing session resets, a real weekend is not a gap',()=>{
 const s=observeOpen(initialOpen(),quote(),at+1);
 assert.equal(s.status,'WARMING_UP');assert.equal(s.observations.length,1);
 assert.equal(observeOpen(s,quote(),at+1),s);
 const next=quote(at+86400*3);
 assert.equal(observeOpen(s,next,next.timestamp).resets,1);
 next.candlesM5[0].time=at+80000;
 assert.equal(observeOpen(s,next,next.timestamp).observations.length,2);
 assert.equal(observeOpen(s,{...next,accountLogin:101},next.timestamp),s);
});
test('long and short pay friction, position survives restart, duplicated tick cannot score twice',()=>{
 for(const dir of [1,-1]){
  const q=quote(),s=observeOpen(warmed(dir),q,at+1);
  assert.equal(s.paper.side,dir);assert.equal(s.paper.risk,4);
  const tick={...q,timestamp:at+14,bid:2000+dir*10,ask:2000.18+dir*10};
  const closed=observeOpen(JSON.parse(JSON.stringify(s)),tick,at+14);
  assert.equal(closed.closed,1);assert.ok(closed.equity>2007&&closed.equity<2008);
  assert.equal(observeOpen(closed,tick,at+14),closed);
  assert.equal(summarizeOpen(closed).profitFactor,null);
  const publicData=JSON.stringify(summarizeOpen(s));
  for(const term of ['2000.18','JustMarkets',s.feed,'accountLogin','observations','entry'])assert.ok(!publicData.includes(term));
 }
});
test('sample gap invalidates open observation; early marks cannot move the stop inside a bar',()=>{
 let s=observeOpen(warmed(),quote(),at+1);
 const missed=observeOpen(s,{...quote(),timestamp:at+80},at+80);
 assert.equal(missed.invalidated,1);assert.equal(missed.closed,0);assert.equal(summarizeOpen(missed).netUsd,null);
 for(let j=1;j<=5;j++){
  const tick={...quote(),timestamp:at+55*j,bid:2007,ask:2007.18};
  s=observeOpen(s,tick,tick.timestamp);assert.equal(s.paper.stop,-1);
 }
 const end=observeOpen(s,{...quote(),timestamp:at+300},at+300);
 assert.equal(end.closed,1);assert.ok(end.equity<2000);
});
test('unknown contracts, oversize stops, no mixed feeds; writes require verified journal',async()=>{
 const q=quote();assert.equal(observeOpen(warmed(),{...q,contractSize:1},at+1).status,'CONTRACT_MISMATCH');
 q.candlesM5.slice(1).forEach(b=>{b.high=2002;b.low=1998;});
 assert.equal(observeOpen(warmed(),q,at+1).status,'LOT_TOO_LARGE');
 const journal=createResearchJournal({query:async()=>{throw Error('UNEXPECTED_QUERY')}});
 await assert.rejects(journal.openObserve(q),/JOURNAL_NOT_VERIFIED/);
 const st=createOpenStore({clock:()=>at+1,query:async()=>({rows:[{state:{...initialOpen(),feed:'other'},revision:2}]})});
 assert.equal((await st.observe(q)).status,'FEED_CHANGED');
});
// Only exercise the real isolated adapter against a disposable local database.
const testUrl=process.env.NABD_TEST_RESEARCH_DATABASE_URL;
test('local PostgreSQL preserves the slot once across concurrent writers and reconnects',
 {skip:!testUrl||new URL(testUrl).hostname!=='127.0.0.1'||process.env.NABD_OPEN_DISPOSABLE_DB!=='yes'},async()=>{
 const opts={url:testUrl,clock:()=>at+1};
 const conn=await connectResearchJournal(opts);
 assert.equal(conn.status,'CONNECTED');
 try{
  await Promise.all([conn.journal.openObserve(quote()),conn.journal.openObserve(quote())]);
  assert.equal((await conn.journal.openReport()).sessions,1);
 }finally{await conn.close();}
 const next=await connectResearchJournal(opts);
 try{
  assert.equal((await next.journal.openReport()).sessions,1);
  await next.journal.openObserve(quote());
  assert.equal((await next.journal.openReport()).remainingPriorSessions,19);
 }finally{await next.close();}
});
