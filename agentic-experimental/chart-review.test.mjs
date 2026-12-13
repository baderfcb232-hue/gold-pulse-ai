import test from 'node:test';
import assert from 'node:assert/strict';
import {createChartWatch,chartAudit,frames,priceStructure,technicalBlock} from './chart-review.mjs';
import {multiTimeframeFeatures} from './market-features.mjs';
import {createDemoAutoBrain} from './demo-auto-brain.mjs';
import {HybridScheduler} from './hybrid-scheduler.mjs';
import {createResearchBrain,validateAnalysisPlan} from './research-brain.mjs';
import {parseExport,simulate,closedFrames} from './chart-replay.mjs';
import {h4Setup} from './gold-h4-research.mjs';

const start=1800000000-8*3600;
function snapshot(time,symbol='BTCUSD'){
 const s={symbol,accountType:'DEMO',executionEnabled:false,environment:'EXPERIMENTAL_NABD_AGENTIC',
  brokerServer:'Fixture-Demo',brokerSymbol:symbol+'.m',accountLogin:987654,timestamp:time,bid:100,ask:100.2,
  tickSize:.01,tickValue:1,contractSize:100};
 for(const [k,d] of Object.entries(frames)){
  const end=time-time%d;
  s['candles'+k]=Array.from({length:240},(_,i)=>({time:end-(240-i)*d,
    open:100,high:101,low:99,close:100,tickVolume:12}));
 }
 return s;
}
const plan={stance:'WAIT',confidence:.65,timeHorizonMinutes:20,thesis:'Flat market',counterThesis:'An impulse could develop',
 evidence:['Horizontal closes'],invalidation:'Range break',riskNotes:'Wait for closed breakout'};
test('full UTC day reviews all 288 M5 closes per market using only 30 primary slots each',async()=>{
 let t=start;
 const calls=[],claims=new Set();
 const brain={analyze:async ctx=>{calls.push(ctx);return {status:'RESEARCH_ANALYSIS_ONLY',plan};}};
 const journal={reservePrimarySlot:async ({symbol,slotStart})=>{
  const k=symbol+slotStart;assert.ok(!claims.has(k));claims.add(k);return {inserted:true};
 },saveAnalysis:async()=>({inserted:true})};
 const scheduler=new HybridScheduler({paced:true,opportunityPaced:true,perSymbolLimit:30});
 const ai=createDemoAutoBrain({enabled:true,scheduler,brains:{XAUUSD:brain,BTCUSD:brain},clock:()=>t,journalProvider:()=>journal});
 for(let i=0;i<288;i++){
  t=start+i*300+3;
  for(const sym of ['BTCUSD','XAUUSD']){
   const s=snapshot(t,sym);ai.onSnapshot(s);ai.onSnapshot(s);
  }
  await ai.flush();
 }
 const report=ai.report();
 assert.equal(report.persistedDecisions,60);
 assert.equal(report.ordersCreated,0);assert.equal(claims.size,60);
 for(const symbol of ['BTCUSD','XAUUSD']){
  const seen=calls.filter(c=>c.symbol===symbol);
  assert.equal(seen.length,30);
  assert.equal(seen[0].chartReview.sinceLastDecision,null);
  assert.equal(seen[1].chartReview.sinceLastDecision.stance,'WAIT');
  assert.ok(seen[1].chartReview.sinceLastDecision.closedBars>=9);
  assert.equal(report.chartWatch[symbol].reviewedBars,288);
  assert.equal(report.chartWatch[symbol].unobservedIntervals,0);
  assert.equal(report.chartWatch[symbol].current.blocker,'TREND_CONFLICT');
  assert.ok(!JSON.stringify(seen).includes('987654'));
  assert.ok(!JSON.stringify(report).includes('Fixture-Demo'));
 }
 t+=11;
 assert.equal(ai.report().chartWatch.BTCUSD.status,'STALE_QUOTE');
 assert.equal(ai.report().chartWatch.BTCUSD.current,null);
});
test('confirmations use the old range, distinguish failed breaks and refuse a gap',()=>{
 const s=snapshot(start).candlesM5;
 const m={atr14:2,prior20High:101,prior20Low:99};
 Object.assign(s.at(-2),{close:102,high:103});
 Object.assign(s.at(-1),{open:102,low:100.9,high:102,close:101.8});
 assert.equal(priceStructure(s,m),'UP_RETEST');
 Object.assign(s.at(-1),{low:100,close:100.2});
 assert.equal(priceStructure(s,m),'FAILED_UP_BREAK');
 Object.assign(s.at(-2),{close:98,high:100,low:97});
 Object.assign(s.at(-1),{open:98,low:97,high:99.1,close:98.5});
 assert.equal(priceStructure(s,m),'DOWN_RETEST');
 s.splice(-10,1);assert.equal(priceStructure(s,m),'M5_GAP');
});
test('held review expires, never crosses accounts or counts heartbeat duplicates',()=>{
 const w=createChartWatch(),t=start+10,s=snapshot(t);
 const track=q=>w.track(q,q.timestamp,multiTimeframeFeatures(q),80);
 const first=track(s);w.remember(s,multiTimeframeFeatures(s),first.chart,'SELL_WATCH');
 track(s);assert.equal(w.report(t).reviewedBars,1);
 const next=snapshot(t+300);Object.assign(next.candlesM5.at(-1),{low:97,close:98});
 assert.equal(track(next).sinceLastDecision.closedBelowPriorRange,true);
 assert.equal(track({...s,timestamp:t+301}).error,'REGRESSED_M5');
 assert.equal(track(snapshot(t+6000)).sinceLastDecision,null);
 assert.equal(w.report(t+6000).unobservedIntervals,18);
 const other={...snapshot(t+6300),accountLogin:12345};
 assert.equal(track(other).sinceLastDecision,null);assert.equal(w.report(t+6300).reviewedBars,1);
 assert.throws(()=>chartAudit({...first.chart,blocker:'private arbitrary label'}),/INVALID_CHART/);
});
test('unclosed or delayed bars cannot trigger the opportunity scheduler',()=>{
 let now=start+600;
 const ai=createDemoAutoBrain({enabled:true,scheduler:new HybridScheduler({paced:true,opportunityPaced:true}),clock:()=>now});
 assert.equal(ai.onSnapshot({...snapshot(now),timestamp:now-1}).reason,'WAITING_CURRENT_M5');
 const old=snapshot(now);old.candlesM5.pop();
 assert.equal(ai.onSnapshot(old).reason,'WAITING_CURRENT_M5');
 assert.equal(ai.report().scheduled,0);
});
test('market changes during model call cannot reach the intent gate',async()=>{
 const now=start+1200;
 let gates=0;
 const ai=createDemoAutoBrain({enabled:true,scheduler:new HybridScheduler(),clock:()=>now,
  brains:{BTCUSD:{analyze:async()=>({status:'RESEARCH_ANALYSIS_ONLY',plan})}},
  latestSnapshot:()=>({...snapshot(now),accountLogin:789}),
  journalProvider:()=>({saveAnalysis:async()=>({inserted:true})}),onPlan:()=>gates++});
 ai.onSnapshot(snapshot(now));await ai.flush();
 assert.equal(gates,0);assert.equal(ai.report().lastBySymbol.BTCUSD.reason,'ANALYSIS_INPUT_CHANGED');
});
test('a blocked impulse leaves room for an eligible review without borrowing another slot',()=>{
 const s=new HybridScheduler({paced:true,opportunityPaced:true});
 const consider=(t,chart)=>{
  const input=snapshot(t),bars=Object.fromEntries(Object.keys(frames).map(tf=>[tf,input['candles'+tf]]));
  Object.assign(bars.M5.at(-1),{high:105,close:104});
  return s.consider({symbol:'BTCUSD',now:t,quote:{bid:104,ask:104.2,time:t},bars,chart});
 };
 assert.equal(consider(start+300,{blocker:'TREND_CONFLICT',structure:'UP_BREAK'}).callAI,false);
 assert.equal(consider(start+600,{priority:true,structure:'UP_RETEST'}).schedulingEvidence,'STRUCTURE_REVIEW');
 assert.equal(consider(start+900,{priority:true,structure:'UP_RETEST'}).reason,'PACED_SLOT_USED');
 assert.equal(s.report().callsToday,1);
});
test('unspent spread rejection releases only the local slot before a durable claim',async()=>{
 let t=start+2400,called=0;
 const scheduler=new HybridScheduler({paced:true,opportunityPaced:true});
 const ai=createDemoAutoBrain({enabled:true,scheduler,clock:()=>t,brains:{BTCUSD:{analyze:async()=>{called++;return {status:'RESEARCH_ANALYSIS_ONLY',plan};}}},
  journalProvider:()=>({reservePrimarySlot:async()=>({inserted:true})})});
 ai.onSnapshot({...snapshot(t),ask:181});await ai.flush();
 assert.equal(scheduler.report().callsToday,0);assert.equal(called,0);
 t+=60;ai.onSnapshot(snapshot(t));await ai.flush();assert.equal(called,1);
});
test('BTC request excludes gold context and suppressed candidate, keeps independent chart evidence',async()=>{
 const s=snapshot(start),input={...s,feedType:'MT5_DEMO_BROKER',observedAt:start,spreadLimit:80,
  candlesVerified:true,multiTimeframeVerified:true,goldOfficialContext:{},chartReview:{short:'UP'},
  fusionEvidence:{larryWilliams:{},adaptive:{candidate:'WAIT',candidateSuppressed:true}}};
 let sent;
 const brain=createResearchBrain({key:'fixture',clock:()=>start,fetcher:async(_,opts)=>{
   sent=JSON.parse(opts.body);return {ok:true,json:async()=>({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(plan)}]}]})};
 }});
 await brain.analyze(input);const request=JSON.parse(sent.input);
 assert.equal(request.fusionEvidence.larryWilliams,undefined);assert.equal(request.goldOfficialContext,undefined);
 assert.equal(request.fusionEvidence.adaptive.candidate,undefined);assert.equal(request.chartReview.short,'UP');
 assert.equal(input.fusionEvidence.adaptive.candidate,'WAIT');assert.doesNotMatch(sent.instructions,/goldOfficialContext|larryWilliams/);
 assert.match(sent.instructions,/Never cite missing daily/);
 for(const bad of [{invalidation:' '},{counterThesis:''},{evidence:['   ']}])
  assert.throws(()=>validateAnalysisPlan({...plan,stance:'BUY_WATCH',...bad}),/AI_PLAN_INVALID/);
});
test('240 H4 bars now match the gold research window and still validate every row',()=>{
 const a=snapshot(start,'XAUUSD').candlesH4;
 Object.assign(a.at(-1),{high:105,close:104});
 assert.deepEqual(h4Setup(a,start),h4Setup(a.slice(-21),start));
 a[0].high=90;assert.equal(h4Setup(a,start),null);
});
test('mechanical gate rejects invalid numerical evidence and preserves existing limits',()=>{
 const f=multiTimeframeFeatures(snapshot(start));
 for(const x of Object.values(f))x.emaDirection='UP';
 Object.assign(f.M5,{lastClose:102,rsi14:52});
 assert.equal(technicalBlock(f,'UP',.5,80),null);
 assert.equal(technicalBlock(f,'UP',.51,80),'SPREAD_LIMIT');
 assert.equal(technicalBlock(f,'UP',NaN,80),'SPREAD_LIMIT');
 f.M5.lastClose=NaN;assert.equal(technicalBlock(f,'UP',.1,80),'TREND_CONFLICT');
});
test('historical simulation rejects missing paths and uses adverse price if both exits touch',()=>{
 const a=snapshot(start).candlesM5.map(x=>({...x,spread:.2}));
 Object.assign(a[1],{high:108,low:96});
 const r=simulate(a,0,'UP',2,2);
 assert.equal(r.why,'SL');assert.ok(r.r < -1);
 a.splice(1,1);assert.equal(simulate(a,0,'DOWN',2,3).missing,true);
 assert.throws(()=>parseExport('not MT5',2),/MT5/);
});
test('changing a future bar cannot alter the last available multi-frame reading',()=>{
 const rows=Array.from({length:48*205+1},(_,i)=>({time:start+i*300,open:100,high:101,low:99,close:100}));
 const update=closedFrames();let last;
 for(let i=0;i<rows.length-1;i++)last=update(rows,i);
 assert.equal(last.technical.H4.lastClose,100);
 rows.at(-1).high=999;rows.at(-1).close=999;
 assert.equal(update(rows,rows.length-1).technical.H4.lastClose,100);
});

test('the first-reading counter separates agreement against EMA200 from disagreement',()=>{
 const w=createChartWatch(),s=snapshot(start),f=multiTimeframeFeatures(s);
 for(const x of Object.values(f))x.emaDirection='UP';
 f.M5.ema200=101;
 const read=w.track(s,start,f,80);
 assert.equal(read.chart.blocker,'EMA200_CONFLICT');
 assert.match(w.report(start).summaryAr,/لم يتجاوز متوسط ٢٠٠/);
 assert.equal(chartAudit(read.chart).blocker,'EMA200_CONFLICT');
 f.H4.emaDirection='DOWN';w.track(s,start,f,80);
 assert.deepEqual(w.report(start).firstReadCounts,{EMA200_CONFLICT:1});
 assert.equal(w.report(start).current.blocker,'TREND_CONFLICT');
});
test('packed requests retain exact candle columns and recover on the next analysis after timeout',async()=>{
 const s=snapshot(start);
 s.candlesH1[1].realVolume=47;
 const input={...s,feedType:'MT5_DEMO_BROKER',observedAt:start,spreadLimit:80,candlesVerified:true,multiTimeframeVerified:true};
 let calls=0,packed;
 const brain=createResearchBrain({key:'fixture',clock:()=>start,fetcher:async(_,opts)=>{
   calls++;packed=JSON.parse(opts.body).input;
   if(calls===1)throw Object.assign(new Error('timed out'),{name:'TimeoutError'});
   return {ok:true,json:async()=>({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(plan)}]}]})};
 }});
 const first=await brain.analyze(input);
 assert.deepEqual(first.reasons,['AI_REQUEST_TIMEOUT']);assert.equal(first.order,null);
 assert.equal(brain.report().timeouts,1);assert.equal(calls,1);
 const response=await brain.analyze(input);
 assert.equal(response.plan.stance,'WAIT');assert.equal(brain.report().lastError,null);
 assert.equal(brain.report().timeouts,1);assert.ok(brain.report().lastDurationMs>=0);
 assert.ok(packed.length<JSON.stringify(input).length*.6);
 const restored=JSON.parse(packed);
 assert.equal(restored.accountLogin,undefined);assert.equal(restored.brokerServer,undefined);
 for(const tf of Object.keys(frames)){
  const field='candles'+tf;
  assert.deepEqual(restored[field],s[field].map(b=>[b.time,b.open,b.high,b.low,b.close,b.tickVolume,b.realVolume??null]));
 }
});

test('timeout review uses a different closed bar in the next window and never an extra slot',async()=>{
 let now=start+2400,calls=0;
 const claims=[];
 const scheduler=new HybridScheduler({paced:true,opportunityPaced:true});
 const ai=createDemoAutoBrain({enabled:true,scheduler,clock:()=>now,
  journalProvider:()=>({reservePrimarySlot:async x=>{claims.push(x);return {inserted:true};},saveAnalysis:async()=>({inserted:true})}),
  brains:{BTCUSD:{analyze:async()=>++calls===1?{status:'BLOCKED',reasons:['AI_REQUEST_TIMEOUT']}:{status:'RESEARCH_ANALYSIS_ONLY',plan}}}});
 ai.onSnapshot(snapshot(now));await ai.flush();
 assert.equal(ai.report().lastBySymbol.BTCUSD.recovery,'NEXT_ELIGIBLE_WINDOW');
 now+=300;assert.equal(ai.onSnapshot(snapshot(now)).scheduled,false);
 now=start+3000;assert.equal(ai.onSnapshot(snapshot(now)).scheduled,true);await ai.flush();
 assert.equal(ai.report().lastBySymbol.BTCUSD.schedulingEvidence,'NEW_BAR_AFTER_TIMEOUT');
 now+=300;assert.equal(ai.onSnapshot(snapshot(now)).scheduled,false);
 now=start+6000;assert.equal(ai.onSnapshot(snapshot(now)).scheduled,false);
 assert.equal(calls,2);assert.deepEqual(claims.map(c=>c.slotStart),[start,start+2880]);
 assert.equal(ai.report().persistedDecisions,1);
});
