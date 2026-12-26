import test from 'node:test';
import assert from 'node:assert/strict';
import {frames,reviewChart} from './chart-review.mjs';
import {HybridScheduler} from './hybrid-scheduler.mjs';
import {createDemoAutoBrain} from './demo-auto-brain.mjs';
import {createDemoTradeIntents} from './demo-trade-intents.mjs';
import {createResearchBrain} from './research-brain.mjs';
import {createResearchJournal} from './research-journal-pg.mjs';
import {createProviderPause} from './provider-pause.mjs';
import {multiTimeframeFeatures} from './market-features.mjs';
const start=1800000000-28800+9*14400+300; // five minutes into a slot
function snapshot(t=start){
 const s={environment:'EXPERIMENTAL_NABD_AGENTIC',accountType:'DEMO',executionEnabled:false,
  symbol:'XAUUSD',brokerServer:'Fixture-Demo',brokerSymbol:'XAUUSD.m',accountLogin:987654,
  timestamp:t,bid:102,ask:102.1,tickSize:.01,tickValue:1,contractSize:100};
 for(const [tf,d] of Object.entries(frames)){
  s['candles'+tf]=Array.from({length:240},(_,i)=>{
   const c=100+(i-239)*.05+.5*Math.sin(i*.8);
   return {time:t-t%d-(240-i)*d,open:c-.1,high:c+.6,low:c-.6,close:c};
  });
 }
 const a=s.candlesM5;
 if(t>start){a.shift();for(const b of a)b.time-=300;}
 const ceiling=Math.max(...a.slice(-21,-1).map(b=>b.high));
 Object.assign(a.at(-1),{open:100,high:ceiling+1,low:99.9,close:ceiling+.4});
 if(t>start)a.push({time:t-300,open:ceiling+.4,high:ceiling+.6,low:ceiling,close:ceiling+.2});
 return s;
}
function data(){
 const s=snapshot(start+300),f=multiTimeframeFeatures(s),bars=s.candlesM5;
 return {s,f,bars,read:(spread=.1)=>reviewChart(bars,f,spread,2.5,true)};
}
const scheduler=()=>new HybridScheduler({dailyLimit:60,perSymbolLimit:30,paced:true,opportunityPaced:true});
test('retest remains valid through an H4 disagreement and extended RSI, with strict limits',()=>{
 const {f,read}=data();
 f.H4.emaDirection='DOWN';f.M5.rsi14=74;
 assert.deepEqual(read().route.choice,{name:'RETEST',side:'UP'});
 f.M5.rsi14=79;assert.equal(read().route.choice,null);
 f.M5.rsi14=74;f.H1.emaDirection='DOWN';assert.equal(read().route.choice,null);
});
test('pullback can reclaim before a crossover without inheriting trend RSI or H4',()=>{
 const {bars,f,read}=data();
 Object.assign(bars.at(-2),{open:99,low:98,high:100,close:99});
 Object.assign(bars.at(-1),{open:99,low:98,high:101,close:100.1});
 Object.assign(f.M5,{ema8:99,ema21:100,emaDirection:'DOWN',rsi14:46,lastClose:100.1,prior20High:105});
 f.H4.emaDirection='DOWN';
 assert.equal(read().route.choice?.name,'PULLBACK');
 assert.equal(read().route.checks.find(x=>x.name==='TREND'&&x.side==='UP').reasons.includes('H4_CONFLICT'),true);
});
test('band reentry requires a quiet mixed market and the previous closed band',()=>{
 const {bars,f,read}=data();
 for(const b of bars.slice(-22))Object.assign(b,{open:100,low:99,high:101,close:100});
 Object.assign(bars.at(-2),{open:100,low:94,high:101,close:95});
 Object.assign(bars.at(-1),{open:98,low:97,high:100,close:99});
 Object.assign(f.M5,{lastClose:99,rsi14:42,prior20High:101,prior20Low:94});
 Object.assign(f.M15,{ema8:99.98,ema21:100,emaDirection:'DOWN'});
 assert.equal(read().route.choice?.name,'BAND_REENTRY');
 f.M15.ema8=95;assert.equal(read().route.choice,null);
});
test('spread, history and ATR are independent shared blockers, with diagnostics',()=>{
 const {bars,f,read}=data();
 assert.equal(read(1).blocker,'SPREAD_LIMIT');
 bars.at(-6).time--;f.M5.atr14=0;
 assert.deepEqual(read(5).route.shared,['HISTORY_NOT_VERIFIED','ATR_MISSING','SPREAD_LIMIT']);
 assert.equal(read(5).route.choice,null);
});
test('a new break spends no slot, a retest is persisted once and rechecked at the gate',async()=>{
 let t=start,current=snapshot(t),calls=0,claims=0,summary,p;
 const journal=createResearchJournal({query:async(sql,args)=>{
  if(sql.startsWith('SELECT current_database'))return {rows:[{database_name:'nabd_agentic_research_test'}]};
  summary=JSON.parse(args[8]);return {rowCount:1};
 }});
 await journal.verify();
 const ai=createDemoAutoBrain({enabled:true,routed:true,clock:()=>t,scheduler:scheduler(),
  latestSnapshot:()=>current,journalProvider:()=>({reservePrimarySlot:async()=>{claims++;return {inserted:true};},saveAnalysis:journal.saveAnalysis}),
  brains:{XAUUSD:{analyze:async ctx=>{calls++;return {status:'RESEARCH_ANALYSIS_ONLY',
   plan:{stance:'BUY_WATCH',confidence:.88,timeHorizonMinutes:20,evidence:[ctx.setup.name]}};}}},
  onPlan:x=>{p=x;}});
 assert.equal(ai.onSnapshot(current).reason,'AWAIT_RETEST');
 assert.equal(claims,0);
 t+=300;current=snapshot(t);
 assert.equal(ai.onSnapshot(current).scheduled,true);
 await ai.flush();
 assert.equal(ai.onSnapshot(current).reason,'NO_NEW_TRIGGER');
 assert.equal(calls,1);assert.equal(claims,1);
 assert.equal(summary.decisionPolicyVersion,'V11_STRATEGY_ROUTES');
 assert.equal(summary.researchEvidence.setup.name,'RETEST');
 const gate=createDemoTradeIntents({enabled:true,routed:true,secret:'x'.repeat(40),clock:()=>t,quoteProvider:()=>current});
 const tryPlan=change=>gate.consider({...p,...change});
 assert.equal(tryPlan({setup:null}).reason,'HISTORY_NOT_VERIFIED');
 assert.equal(tryPlan({setup:{name:'TREND',side:'UP'}}).reason,'MODEL_SETUP_MISMATCH');
 assert.equal(tryPlan({plan:{stance:'SELL_WATCH',confidence:.99}}).reason,'MODEL_SETUP_MISMATCH');
 assert.equal(tryPlan({plan:{stance:'WAIT',confidence:.99}}).reason,'NO_AI_WATCH');
 assert.equal(tryPlan({plan:{stance:'BUY_WATCH',confidence:.81}}).reason,'LOW_CONFIDENCE');
 current.ask=103;assert.equal(tryPlan({}).reason,'SPREAD_LIMIT');current.ask=102.1;
 t+=7;assert.equal(tryPlan({}).reason,'STALE_BROKER_QUOTE');current.timestamp=t;
 current.candlesM5.at(-1).close+=.1;
 assert.equal(tryPlan({}).reason,'ANALYSIS_INPUT_CHANGED');current=snapshot(start+300);current.timestamp=t;
 assert.equal(tryPlan({}).created,true);
 assert.equal(tryPlan({}).reason,'DUPLICATE_M5_INTENT');
});
test('mirrored series can pass a downward retest on either asset',()=>{
 const {s}=data();
 for(const tf of Object.keys(frames))for(const b of s['candles'+tf]){
  const {open,low,high,close}=b;
  Object.assign(b,{open:200-open,high:200-low,low:200-high,close:200-close});
 }
 const features=multiTimeframeFeatures(s),reviewBars=s.candlesM5.slice(-22);
 const setup=reviewChart(reviewBars,features,.1,2.5,true).route.choice;
 assert.deepEqual(setup,{name:'RETEST',side:'DOWN'});
 for(const symbol of ['BTCUSD','XAUUSD']){
  const quote={...s,symbol,brokerSymbol:symbol+'.m',bid:98,ask:98.1};
  const gate=createDemoTradeIntents({routed:true,enabled:true,secret:'x'.repeat(40),
   quoteProvider:()=>quote,clock:()=>s.timestamp});
  const v=gate.consider({symbol,plan:{stance:'SELL_WATCH',confidence:.82},setup,
   features,reviewBars,closedBarTime:reviewBars.at(-1).time});
  assert.equal(v.created,true);assert.equal(v.brokerExecution,false);
 }
});
test('the shared provider pause leaves the next slot free, honors retry-after and rejects old data',async()=>{
 let t=start+300,calls=0,claims=0;
 const pause=createProviderPause(),clock=()=>t;
 const make=()=>createResearchBrain({routed:true,pause,clock,key:'fixture',fetcher:async()=>{
  calls++;
  return {status:429,ok:false,headers:{get:()=> '3300'},json:async()=>({error:{message:'secret-text'}})};
 }});
 const main=make(),sibling=make(),ctx={symbol:'XAUUSD',feedType:'MT5_DEMO_BROKER',observedAt:t,
  bid:100,ask:100.1,spreadLimit:2.5,candlesVerified:true,multiTimeframeVerified:true,accountType:'DEMO'};
 assert.deepEqual((await main.analyze(ctx)).reasons,['AI_RATE_LIMITED']);
 assert.equal(sibling.pauseStatus().retryAt,t+3300);
 assert.equal(JSON.stringify(main.report()).includes('secret-text'),false);
 const ai=createDemoAutoBrain({routed:true,clock,enabled:true,brains:{XAUUSD:sibling},scheduler:scheduler(),
  journalProvider:()=>({reservePrimarySlot:async()=>{claims++;return {inserted:true};}})});
 assert.equal(ai.onSnapshot(snapshot(t)).reason,'AI_RATE_PAUSED');
 await ai.flush();assert.equal(claims,0);
 t+=3299;assert.deepEqual((await sibling.analyze({...ctx,observedAt:t})).reasons,['AI_RATE_PAUSED']);
 t++;assert.equal(sibling.pauseStatus(),null);
 assert.deepEqual((await sibling.analyze(ctx)).reasons,['BROKER_MARKET_CONTEXT_STALE']);
 assert.equal(calls,1);
 await sibling.analyze({...ctx,observedAt:t});assert.equal(calls,2);
});
test('quota and burst limits are distinct, malformed headers use bounded backoff',async()=>{
 const pause=createProviderPause();
 const brain=createResearchBrain({clock:()=>start,key:'fixture',pause,fetcher:async()=>({
  status:429,ok:false,json:async()=>({error:{code:'insufficient_quota'}})})});
 await brain.analyze({symbol:'BTCUSD',feedType:'MT5_DEMO_BROKER',observedAt:start,
  bid:100,ask:100.1,spreadLimit:80,candlesVerified:true,multiTimeframeVerified:true,accountType:'DEMO'});
 assert.deepEqual(brain.pauseStatus(),{reason:'AI_QUOTA_PAUSED',retryAt:start+3600});
 const p=createProviderPause();
 p.rejected({headers:{get:()=> 'invalid'}},start);
 assert.equal(p.status(start).retryAt,start+300);
 p.rejected({},start+300);assert.equal(p.status(start+300).retryAt,start+900);
 p.success(start+900);
 p.rejected({headers:{get:()=>new Date((start+1500)*1000).toUTCString()}},start+900);
 assert.equal(p.status(start+900).retryAt,start+1500);
});
test('a WAIT, opposed model or unpersisted decision cannot silently become a matching intent',async()=>{
 for(const [stance,inserted,reason] of [['WAIT',true,'NO_AI_WATCH'],['SELL_WATCH',true,'MODEL_SETUP_MISMATCH'],['BUY_WATCH',false,null]]){
  const {s}=data(),clock=()=>s.timestamp;
  let denied=null;
  const gate=createDemoTradeIntents({enabled:true,routed:true,secret:'x'.repeat(40),clock,quoteProvider:()=>s});
  const ai=createDemoAutoBrain({enabled:true,routed:true,clock,scheduler:scheduler(),
   journalProvider:()=>({reservePrimarySlot:async()=>({inserted:true}),saveAnalysis:async()=>({inserted})}),
   brains:{XAUUSD:{analyze:async()=>({status:'RESEARCH_ANALYSIS_ONLY',plan:{stance,confidence:.9}})}},
   onPlan:p=>{denied=gate.consider(p).reason;}});
  assert.equal(ai.onSnapshot(s).scheduled,true);await ai.flush();
  assert.equal(denied??ai.report().lastBySymbol.XAUUSD.reason??null,reason);
  assert.equal(gate.report().created,0);
 }
});
test('a missing range-only statistic never vetoes a verified retest',()=>{
 const {read,f}=data();f.M15.atr14=null;
 assert.equal(read().route.choice?.name,'RETEST');
 assert.ok(read().route.checks.filter(c=>c.name==='BAND_REENTRY').every(c=>c.reasons.includes('RANGE_UNVERIFIED')));
});
test('stale observations report a cause without making any provider or journal call',()=>{
 const {s}=data();
 const ai=createDemoAutoBrain({enabled:true,routed:true,scheduler:scheduler(),clock:()=>s.timestamp+4});
 assert.equal(ai.onSnapshot(s).reason,'INVALID_BROKER_SNAPSHOT');
 assert.ok(ai.report().scheduleDiagnostics.XAUUSD.snapshotIssues.includes('QUOTE_TOO_OLD'));
 assert.equal(ai.report().scheduled,0);
});
test('a matching trend is still available, while a trend-only H4 mismatch is explained',()=>{
 const {bars,f,read}=data();
 Object.assign(bars.at(-2),{open:100,low:99,high:101,close:100});
 Object.assign(bars.at(-1),{open:100,low:99,high:101,close:100.5});
 Object.assign(f.M5,{lastClose:100.5,prior20High:102,prior20Low:95,rsi14:60});
 assert.equal(read().route.choice?.name,'TREND');
 f.H4.emaDirection='DOWN';
 assert.equal(read().route.choice,null);
 assert.deepEqual(read().route.checks.find(c=>c.name==='TREND'&&c.side==='UP').reasons,['H4_CONFLICT']);
});
test('diagnostic totals count a close once and reset for a new feed',async()=>{
 const {s}=data();
 const ai=createDemoAutoBrain({enabled:true,routed:true,clock:()=>s.timestamp,scheduler:scheduler()});
 const view=()=>ai.report().chartWatch.XAUUSD;
 ai.onSnapshot(s);ai.onSnapshot(s);await ai.flush();
 assert.equal(view().eligibleBySetup.RETEST,1);
 s.accountLogin++;s.ask=s.bid+1;
 ai.onSnapshot(s);ai.onSnapshot(s);
 assert.equal(view().observedReasons.SPREAD_LIMIT,1);
 assert.deepEqual(view().eligibleBySetup,{});
});
test('model gets one setup and no global strategy preference, with no automatic directional answer',async()=>{
 const {s}=data();
 let request;
 const b=createResearchBrain({routed:true,key:'fixture',clock:()=>s.timestamp,fetcher:async(_,opts)=>{
  request=JSON.parse(opts.body);return {ok:false,status:503};
 }});
 const result=await b.analyze({symbol:s.symbol,feedType:'MT5_DEMO_BROKER',observedAt:s.timestamp,
  bid:100,ask:100.1,spreadLimit:2.5,candlesVerified:true,multiTimeframeVerified:true,accountType:'DEMO',
  setup:{name:'BAND_REENTRY',side:'DOWN'}});
 assert.match(request.instructions,/Do not require unrelated strategies/);
 assert.doesNotMatch(request.instructions,/Prefer assessing trend pullbacks/);
 assert.equal(JSON.parse(request.input).setup.name,'BAND_REENTRY');
 assert.equal(result.plan,null);assert.equal(result.tradeAllowed,false);
});

test('V10 and V11 never reserve a denied provider slot or submit a revised candle',async()=>{
 for(const routed of [false,true]){
  let pauses=true,claims=0,plans=0;
  const {s}=data(),updated=structuredClone(s);
  updated.candlesM5.at(-1).high+=1;
  const ai=createDemoAutoBrain({routed,enabled:true,clock:()=>s.timestamp,
   scheduler:new HybridScheduler({paced:true,perSymbolLimit:30}),latestSnapshot:()=>updated,
   journalProvider:()=>({reservePrimarySlot:async()=>{claims++;return {inserted:true};},saveAnalysis:async()=>({inserted:true})}),
   brains:{XAUUSD:{pauseStatus:()=>pauses?{reason:'AI_QUOTA_PAUSED'}:null,
    analyze:async()=>({status:'RESEARCH_ANALYSIS_ONLY',plan:{stance:'BUY_WATCH',confidence:.9}})}},
   onPlan:()=>plans++});
  assert.equal(ai.onSnapshot(s).reason,'AI_QUOTA_PAUSED');assert.equal(claims,0);
  pauses=false;assert.equal(ai.onSnapshot(s).scheduled,true);await ai.flush();
  assert.equal(claims,1);assert.equal(plans,0);
  assert.equal(ai.report().lastBySymbol.XAUUSD.reason,'ANALYSIS_INPUT_CHANGED');
 }
});
test('H4 gap on reopen is explicit, and only verified consecutive closes resume analysis',async()=>{
 const {s}=data(),gapped=structuredClone(s);
 for(const h of gapped.candlesH4.slice(0,-1))h.time-=48*3600;
 const ai=createDemoAutoBrain({routed:true,enabled:true,clock:()=>s.timestamp,scheduler:scheduler()});
 assert.equal(ai.onSnapshot(gapped).reason,'WAITING_CURRENT_H4');
 assert.equal(ai.report().scheduled,0);
 assert.equal(ai.onSnapshot(s).scheduled,true);await ai.flush();
 assert.equal(ai.report().ordersCreated,0);
});
const localDb=process.env.NABD_TEST_RESEARCH_DATABASE_URL;
test('V11 setup, unique decision and slot survive an isolated Postgres reconnect',{
 skip:!localDb||new URL(localDb).hostname!=='127.0.0.1'||process.env.NABD_OPEN_DISPOSABLE_DB!=='yes'
},async()=>{
 const {connectResearchJournal}=await import('./research-journal-pg.mjs');
 const s=snapshot(start+300),clock=()=>s.timestamp,bar=s.candlesM5.at(-1).time;
 let calls=0,passed=0;
 for(let attempt=0;attempt<2;attempt++){
  const c=await connectResearchJournal({url:localDb,clock});
  assert.equal(c.status,'CONNECTED');
  try{
   const ai=createDemoAutoBrain({enabled:true,routed:true,clock,scheduler:scheduler(),
    latestSnapshot:()=>s,journalProvider:()=>c.journal,
    brains:{XAUUSD:{analyze:async()=>{calls++;return {status:'RESEARCH_ANALYSIS_ONLY',
     plan:{stance:'WAIT',confidence:.55,timeHorizonMinutes:20,evidence:['fixture']}};}}},
    onPlan:()=>passed++});
   ai.onSnapshot(s);await ai.flush();
   assert.equal(ai.report().persistenceFailures,0);
   const rows=await c.journal.viewDecisions('XAUUSD-'+bar);
   const found=rows.filter(x=>x.symbol==='XAUUSD'&&Number(x.bar)===bar);
   assert.equal(found.length,1);
   assert.deepEqual(found[0].plan_summary.researchEvidence.setup,{name:'RETEST',side:'UP'});
   assert.equal(found[0].plan_summary.decisionPolicyVersion,'V11_STRATEGY_ROUTES');
   assert.equal(found[0].stance,'WAIT');
   assert.equal(ai.report().ordersCreated,0);
  }finally{await c.close();}
 }
 assert.equal(calls,1);assert.equal(passed,1);
});
