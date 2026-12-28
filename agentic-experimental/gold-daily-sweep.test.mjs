import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes} from 'node:crypto';
import {frames,reviewChart} from './chart-review.mjs';
import {createDemoTradeIntents} from './demo-trade-intents.mjs';
import {multiTimeframeFeatures} from './market-features.mjs';
import {goldPolicy} from './gold-daily-sweep.mjs';

function fixture(side='BUY'){
 let now=1800000000;
 const q={environment:'EXPERIMENTAL_NABD_AGENTIC',accountType:'DEMO',executionEnabled:false,
  symbol:'XAUUSD',brokerServer:'Fixture-Demo',brokerSymbol:'XAUUSD.m',accountLogin:987654,
  timestamp:now,bid:101.4,ask:101.5,tickSize:.01,tickValue:1,contractSize:100};
 for(const [tf,d] of Object.entries(frames)){
  q['candles'+tf]=Array.from({length:240},(_,i)=>{
   const c=100+(i-239)*(tf==='M5'?.04:.2)+(tf==='M5'?Math.sin(i*.8)*.5:0),w=tf==='H1'?2:.8;
   return {time:now-now%d-(240-i)*d,open:c-.1,high:c+w,low:c-w,close:c};
  });
 }
 const a=q.candlesM5;
 Object.assign(a.at(-3),{open:100,high:100.7,low:99.9,close:100.2});
 Object.assign(a.at(-2),{open:100,high:101.6,low:99.9,close:101.4});
 Object.assign(a.at(-1),{open:101.3,high:101.7,low:101.1,close:101.68});
 if(side==='SELL'){
  q.bid=98.5;q.ask=98.6;
  for(const tf of Object.keys(frames))for(const b of q['candles'+tf]){
   const {open,low,high,close}=b;
   Object.assign(b,{open:200-open,high:200-low,low:200-high,close:200-close});
  }
 }
 const features=multiTimeframeFeatures(q),reviewBars=a.slice(-22);
 const setup=reviewChart(reviewBars,features,q.ask-q.bid,2.5,true).route.choice;
 assert.equal(setup?.name,'RETEST');
 const secret=randomBytes(32).toString('hex');
 const d=createDemoTradeIntents({enabled:true,routed:true,secret,clock:()=>now,quoteProvider:s=>s==='XAUUSD'?q:null});
 const req={symbol:'XAUUSD',plan:{stance:side+'_WATCH',confidence:.9},features,reviewBars,setup,closedBarTime:now-300};
 function sign(extra={},heartbeat=false){
  const body=JSON.stringify({source:'ISOLATED_DEMO_TRADE_EXECUTOR',accountType:'DEMO',accountLogin:q.accountLogin,
   brokerServer:q.brokerServer,symbols:['XAUUSD','BTCUSD'],brokerSymbols:{XAUUSD:q.brokerSymbol,BTCUSD:'BTCUSD.m'},
   capturedAt:now,...(extra.goldPolicy?{version:'1.26',armed:true}:{}),...extra});
  return {body,timestamp:String(now),secure:true,mac:createHmac('sha256',secret)
   .update((heartbeat?'NABD_HEARTBEAT_V1\n':'')+now+'\n'+body).digest('hex')};
 }
 return {q,d,req,sign,advance:()=>{now+=31;q.timestamp=now}};
}
test('read-only heartbeat and mismatched account cannot switch V11',()=>{
 const {d,q,req,sign}=fixture();
 const h=d.heartbeat(sign({source:'ISOLATED_DEMO_EXECUTOR_HEARTBEAT',version:'1.26',armed:false},true));
 assert.equal(h.executionPermission,false);
 assert.equal(d.report().heartbeat.version,'1.26');
 assert.equal(d.pull(sign({goldPolicy,accountLogin:12345})).status,'WRONG_DEMO_ACCOUNT');
 assert.equal(d.pull(sign({goldPolicy,armed:false})).wire,null);
 assert.equal(d.report().goldStrategy.selected,'V11');
 assert(d.consider(req,q).created);
 const wire=d.pull(sign()).wire.split('|');
 assert.equal(wire[0],'V1');
 assert(Math.abs((wire[9]-wire[7])/(wire[7]-wire[8])-2)<1e-6);
});
for(const side of ['BUY','SELL'])test('paired '+side+' requires authenticated demo poll, deep bars and matching plan',()=>{
 const {d,q,req,sign}=fixture(side);
 assert.equal(d.pull(sign({goldPolicy})).wire,null);
 assert.equal(d.report().goldStrategy.selected,goldPolicy);
 assert.equal(d.consider({...req,plan:{stance:'WAIT',confidence:.9}},q).created,false);
 assert.equal(d.consider({...req,plan:{...req.plan,confidence:.81}},q).created,false);
 assert.equal(d.consider(req,{...q,accountType:'LIVE'}).created,false);
 assert.equal(d.consider(req,{...q,candlesH1:q.candlesH1.slice(-21)}).created,false);
 const result=d.consider(req,q);
 assert.equal(result.created,true,result.reason);
 assert.equal(d.pull(sign()).wire,null);
 const fields=d.pull(sign({goldPolicy})).wire.split('|');
 assert.equal(fields[0],'V126');assert.equal(fields[3],side);
 const [entry,stop,target,risk]=fields.slice(7,11).map(Number);
 assert.equal(risk,.4);assert(Math.abs((target-entry)/(entry-stop)-3)<1e-6);
 assert.equal(d.pull(sign({goldPolicy})).wire,null);
 assert.equal(d.report().filledAcks,0);assert.equal(d.report().liveTrading,false);
});
test('switch discards pending old gold and does not downgrade on a stale poll',()=>{
 const {d,q,req,sign,advance}=fixture();
 assert(d.consider(req,q).created);
 assert.equal(d.pull(sign({goldPolicy})).wire,null);
 assert.equal(d.pull(sign()).wire,null);
 advance();
 assert.equal(d.report().goldStrategy.dailyExecutorFresh,false);
 assert.equal(d.report().goldStrategy.selected,goldPolicy);
});
