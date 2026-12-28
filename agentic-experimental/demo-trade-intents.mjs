// NABD isolated DEMO order intents. Broker execution happens ONLY inside a separate
// opt-in DEMO MT5 EA after independent broker/account/lot/stop/drawdown guards.
// No imports from production, no LIVE order route, and no order credentials.
import {technicalBlock,reviewChart} from './chart-review.mjs';
import {createHmac,timingSafeEqual,createHash} from 'node:crypto';
import {dailySweep,goldPolicy} from './gold-daily-sweep.mjs';
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const round=x=>Number(x.toFixed(8));
const signature=(secret,wire)=>createHmac('sha256',secret).update(wire).digest('hex');
const openPosition=Object.freeze({XAUUSD:1,BTCUSD:2});
export function createDemoTradeIntents({
 routed=false,enabled=false,secret='',clock=()=>Math.floor(Date.now()/1000),quoteProvider=()=>null,
 onAudit=()=>{},onAckDiagnostic=()=>{},onBrokerHistoryProof=()=>{},onLifecycleAnchor=()=>{}
}={}){
 const keyReady=typeof secret==='string'&&Buffer.byteLength(secret,'utf8')>=32;
 const queue=new Map(),seen=new Set(),delivered=new Map(),acks=new Map();
 const brokerHistoryMatches=new Map();
 let registeredDemoLogin=null,registeredDemoServer=null,lastExecutorSeen=null,lastAckAt=null;
 let lastExecutorAuthenticatedAt=null,executorWaitingForSensor=0;
 const waits={XAUUSD:0,BTCUSD:0};
 let created=0,pulled=0,rejected=0,brokerFeedMismatch=0;
 const ackRejectCounts=Object.create(null);
 let lastAckRejectReason=null;
 const lastBySymbol={};
 // Process-local: only a verified, armed poll selects 1.26. A heartbeat never switches modes.
 let dailyFeed=null,heartbeatVersion='1.25';
 let heartbeatLast=null,heartbeatMatchedAt=null,heartbeatState=null,heartbeatArmed=null;
 let heartbeatAccepted=0,marketMatchAtHeartbeat={};
 const heartbeatRejects=Object.create(null);
 const heartbeatReplay=new Map();
 function audit(symbol,state,reason=null){
  lastBySymbol[symbol]={at:new Date(clock()*1000).toISOString(),state,reason};
  try{onAudit(symbol,state,reason)}catch{}
 }
 function deny(symbol,reason){
  rejected++;
  audit(symbol,'BLOCKED',reason);
  return {created:false,reason,orderCreated:false};
 }
 function consider({symbol,plan,features,closedBarTime,reviewBars,setup}={},analysisSnapshot=null){
  if(!enabled)return deny(symbol,'DEMO_EXECUTION_DISABLED');
  if(!keyReady)return deny(symbol,'SECRET_NOT_CONFIGURED');
  if(!['XAUUSD','BTCUSD'].includes(symbol))return deny(symbol,'UNVERIFIED_BROKER');
  // The decision audit already counted this as ANALYZED. It never
  // entered risk evaluation and must not count again as a rejection.
  if(plan?.stance==='WAIT'&&finite(plan.confidence)&&plan.confidence>=0&&plan.confidence<=1){
   waits[symbol]++;
   lastBySymbol[symbol]={at:new Date(clock()*1000).toISOString(),state:'WAIT',reason:'NO_AI_WATCH'};
   return {created:false,reason:'NO_AI_WATCH',orderCreated:false,wait:true};
  }
  if(!plan||!['BUY_WATCH','SELL_WATCH'].includes(plan.stance))
   return deny(symbol,'NO_AI_WATCH');
  if(!finite(plan.confidence)||plan.confidence>1||plan.confidence<0.82)return deny(symbol,'LOW_CONFIDENCE');
  const n=clock(),s=quoteProvider(symbol);
  if(!s||s.accountType!=='DEMO'||s.environment!=='EXPERIMENTAL_NABD_AGENTIC'||
    !s.brokerServer?.toLowerCase().includes('demo')||
    !finite(s.bid)||!finite(s.ask)||s.bid<=0||s.ask<=s.bid)
   return deny(symbol,'UNVERIFIED_BROKER');
  if(!Number.isSafeInteger(s.accountLogin)||s.accountLogin<=0)
   return deny(symbol,'SENSOR_ACCOUNT_UNVERIFIED');
  if(typeof s.brokerSymbol!=='string'||!/^[-A-Za-z0-9._]{1,64}$/.test(s.brokerSymbol))
   return deny(symbol,'BROKER_SYMBOL_UNVERIFIED');
  if(registeredDemoLogin!==null&&registeredDemoLogin!==s.accountLogin)
   return deny(symbol,'BROKER_ACCOUNT_MISMATCH');
  if(!Number.isSafeInteger(s.timestamp)||s.timestamp>n||n-s.timestamp>6)
   return deny(symbol,'STALE_BROKER_QUOTE');
  const f=features;
  if(!f||['M5','M15','H1','H4'].some(tf=>f[tf]?.status!=='INDICATORS_AVAILABLE')||
     f.M5.ema200Verified!==true||
     s.candlesM5?.at(-1)?.time!==closedBarTime)
   return deny(symbol,'HISTORY_NOT_VERIFIED');
  const buy=plan.stance==='BUY_WATCH',trend=buy?'UP':'DOWN';
  const atr=f.M5.atr14,spread=s.ask-s.bid,limit=symbol==='BTCUSD'?80:2.5;
  if(routed){
   if(!setup||!Array.isArray(reviewBars)||reviewBars.length!==22||
      reviewBars.at(-1)?.time!==closedBarTime||f.M5.lastClosedBarStart!==closedBarTime||
      reviewBars.some(b=>!b||!['time','open','high','low','close'].every(k=>finite(b[k]))))
    return deny(symbol,'HISTORY_NOT_VERIFIED');
   const latest=s.candlesM5.at(-1);
   if(['open','high','low','close'].some(k=>latest[k]!==reviewBars.at(-1)[k]))
    return deny(symbol,'ANALYSIS_INPUT_CHANGED');
   const checked=reviewChart(reviewBars,f,spread,limit,true);
   if(checked.blocker)return deny(symbol,checked.blocker);
   if(checked.route.choice?.side!==trend||setup.side!==trend||checked.route.choice.name!==setup.name)
    return deny(symbol,'MODEL_SETUP_MISMATCH');
  }else{
   const technicalReason=technicalBlock(f,trend,spread,limit);
   if(technicalReason)return deny(symbol,technicalReason);
  }
  if(!Number.isSafeInteger(closedBarTime)||closedBarTime+300>n||
    n-closedBarTime>750)return deny(symbol,'HISTORY_NOT_VERIFIED');
  const id=symbol+'-'+closedBarTime;
  if(seen.has(id))return deny(symbol,'DUPLICATE_M5_INTENT');
  const pending=queue.get(symbol);
  if(pending && pending.expires<n){queue.delete(symbol);audit(symbol,'EXPIRED_UNPULLED_INTENT');}
  else if(pending)return deny(symbol,'INTENT_ALREADY_PENDING');
  const entry=buy?s.ask:s.bid,daily=symbol==='XAUUSD'&&dailyFeed!==null;
  let dist=1.5*atr;
  if(daily){
   if(!routed||n-dailyFeed.at>30||s.brokerSymbol!==dailyFeed.instrument||
      s.brokerServer!==dailyFeed.server||s.accountLogin!==dailyFeed.login)
    return deny(symbol,'SWEEP_EXECUTOR_UNAVAILABLE');
   const a=analysisSnapshot;
   if(!a||a.accountType!=='DEMO'||a.symbol!==symbol||a.environment!==s.environment||
      a.brokerServer!==s.brokerServer||a.brokerSymbol!==s.brokerSymbol||
      a.accountLogin!==s.accountLogin||a.timestamp>n||n>=closedBarTime+600||
      a.candlesM5?.at(-1)?.time!==closedBarTime||
      ['open','high','low','close'].some(k=>a.candlesM5.at(-1)[k]!==s.candlesM5.at(-1)[k]))
    return deny(symbol,'SWEEP_SNAPSHOT_MISMATCH');
   const result=dailySweep(a,f,setup,entry);
   if(!result.allow)return deny(symbol,'SWEEP_'+result.reason);
   dist=result.dist;
  }
  const rr=symbol==='BTCUSD'||daily?3:2;
  const stop=round(entry+(buy?-dist:dist));
  const target=round(entry+(buy?rr*dist:-rr*dist));
  if(stop<=0||target<=0||(!buy&&(target>=entry||stop<=entry))||
    (buy&&(stop>=entry||target<=entry)))
   return deny(symbol,'UNSAFE_LEVELS');
  // Internal only: bind the pending item to the feed that priced it. Never
  // include these identifiers in public status or the signed intent wire.
  const intent={id,symbol,daily,account:s.accountLogin,server:s.brokerServer,instrument:s.brokerSymbol,side:buy?'BUY':'SELL',bar:closedBarTime,
   issued:n,expires:n+20,entry:round(entry),stop,target,
   barValues:['open','high','low','close'].map(k=>s.candlesM5.at(-1)[k]),
   riskPct:0.4,spreadLimit:limit,atr:round(atr),
   maxPositions:openPosition[symbol]};
  // Set dedupe before returning. One-per-candle and single delivery (fail closed).
  seen.add(id);queue.set(symbol,intent);
  if(seen.size>1000){seen.clear();seen.add(id)}
  created++;audit(symbol,'QUEUED',null);
  return {created:true,id,orderCreated:false,brokerExecution:false};
 }
 function take(symbols=[],brokerServer=null,brokerSymbols=null,daily=false){
  if(!enabled||!keyReady)return null;
  for(const symbol of symbols){
   const p=queue.get(symbol);
   if(!p||(symbol==='XAUUSD'&&(p.daily!==daily||daily!==!!dailyFeed)))continue;
   queue.delete(symbol);
   const n=clock(),fresh=quoteProvider(symbol);
   // An executor on a different DEMO broker must never receive an order,
   // even when it knows the test key and has similar quote prices.
   if(!fresh||fresh.accountType!=='DEMO'||fresh.environment!=='EXPERIMENTAL_NABD_AGENTIC'||
      fresh.accountLogin!==p.account||fresh.brokerServer!==p.server||fresh.brokerSymbol!==p.instrument||
      fresh.brokerServer!==brokerServer||
      fresh.brokerSymbol!==brokerSymbols?.[symbol]){
     brokerFeedMismatch++;audit(symbol,'BLOCKED','BROKER_FEED_IDENTITY_MISMATCH');continue;
   }
   const spread=fresh.ask-fresh.bid;
   if(fresh.candlesM5?.at(-1)?.time!==p.bar||
      p.barValues.some((v,i)=>v!==fresh.candlesM5.at(-1)[['open','high','low','close'][i]])||
      !finite(fresh.ask)||!finite(fresh.bid)||
      spread<=0||spread>Math.min(p.spreadLimit,p.atr*.25)){
    audit(symbol,'BLOCKED','MARKET_CHANGED_BEFORE_DELIVERY');continue;
   }
   if((p.daily&&n>=p.bar+600)||p.expires<n||!Number.isSafeInteger(fresh.timestamp)||fresh.timestamp>n||n-fresh.timestamp>6||
      Math.abs((p.side==='BUY'?fresh.ask:fresh.bid)-p.entry)>Math.max(p.atr*0.25,0.01)){
    audit(symbol,'EXPIRED_OR_PRICE_MOVED');continue;
   }
   const fields=[p.daily?'V126':'V1',p.id,p.symbol,p.side,p.bar,p.issued,p.expires,
    p.entry,p.stop,p.target,p.riskPct,p.spreadLimit,p.maxPositions];
   const base=fields.join('|');
   delivered.set(p.id,{symbol,deliveredAt:n,expires:p.expires,
    accountLogin:fresh.accountLogin,brokerServer:fresh.brokerServer,
    brokerSymbol:fresh.brokerSymbol,side:p.side,stop:p.stop,target:p.target,
    tickSize:fresh.tickSize});
   if(delivered.size>500)delivered.delete(delivered.keys().next().value);
   pulled++;audit(symbol,'DELIVERED_TO_DEMO_EA');
   return base+'|'+signature(secret,base);
  }
  return null;
 }

 // A separate trading-capable EA must authenticate itself. The old read-only
 // observer never requests and never receives execution instructions.
 // Distinct HMAC domain; heartbeat can never register, dequeue, ACK or arm execution.
 function heartbeat({body,timestamp,mac,secure=false}={}){
  const deny=status=>{heartbeatRejects[status]=(heartbeatRejects[status]||0)+1;return {status,executionPermission:false};};
  if(!keyReady||!secure)return deny('HEARTBEAT_DISABLED');
  if(typeof body!=='string'||body.length>2000||typeof timestamp!=='string'||!/^\d{10}$/.test(timestamp)||typeof mac!=='string'||!/^[a-f0-9]{64}$/.test(mac))return deny('HEARTBEAT_ENVELOPE_INVALID');
  const now=clock();
  if(Math.abs(now-Number(timestamp))>10)return deny('HEARTBEAT_EXPIRED');
  const expected=signature(secret,'NABD_HEARTBEAT_V1\n'+timestamp+'\n'+body);
  if(!timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(mac,'hex')))return deny('HEARTBEAT_SIGNATURE_INVALID');
  let x;try{x=JSON.parse(body)}catch{return deny('HEARTBEAT_JSON_INVALID')}
  if(!x||x.source!=='ISOLATED_DEMO_EXECUTOR_HEARTBEAT'||!['1.25','1.26'].includes(x.version)||x.accountType!=='DEMO'||!Number.isSafeInteger(x.accountLogin)||x.accountLogin<=0||
    typeof x.brokerServer!=='string'||x.brokerServer.length>100||!x.brokerServer.toLowerCase().includes('demo')||x.brokerServer.toLowerCase().includes('synthetic')||
    typeof x.armed!=='boolean'||!Number.isSafeInteger(x.capturedAt)||Math.abs(x.capturedAt-Number(timestamp))>2||
    !x.brokerSymbols||typeof x.brokerSymbols!=='object'||Array.isArray(x.brokerSymbols)||
    !['XAUUSD','BTCUSD'].every(k=>typeof x.brokerSymbols[k]==='string'&&/^[-A-Za-z0-9._]{1,64}$/.test(x.brokerSymbols[k]))||
    x.brokerSymbols.XAUUSD===x.brokerSymbols.BTCUSD)return deny('HEARTBEAT_PAYLOAD_INVALID');
  for(const [k,t] of heartbeatReplay)if(now-t>25)heartbeatReplay.delete(k);
  if(heartbeatReplay.has(mac))return deny('HEARTBEAT_REPLAY');
  if(heartbeatReplay.size>=256)return deny('HEARTBEAT_RATE_LIMIT');
  heartbeatReplay.set(mac,now);
  heartbeatVersion=x.version;heartbeatLast=now;heartbeatAccepted++;heartbeatArmed=x.armed;heartbeatMatchedAt=null;
  const quotes=['XAUUSD','BTCUSD'].map(k=>[k,quoteProvider(k)]);
  const fresh=quotes.filter(([k,q])=>q&&q.symbol===k&&Number.isSafeInteger(q.timestamp)&&q.timestamp<=now&&now-q.timestamp<=10);
  const changed=registeredDemoLogin!==null&&(registeredDemoLogin!==x.accountLogin||registeredDemoServer!==x.brokerServer);
  const matches=(k,q)=>q.accountType==='DEMO'&&q.environment==='EXPERIMENTAL_NABD_AGENTIC'&&
    q.executionEnabled===false&&q.accountLogin===x.accountLogin&&q.brokerServer===x.brokerServer&&
    q.brokerSymbol===x.brokerSymbols[k]&&!changed;
  marketMatchAtHeartbeat=Object.fromEntries(quotes.map(([k,q])=>[k,!fresh.some(([name])=>name===k)?
    'WAITING_SENSOR':matches(k,q)?'MATCHED':'MISMATCH']));
  const mismatch=changed||Object.values(marketMatchAtHeartbeat).includes('MISMATCH');
  heartbeatState=mismatch?'HEARTBEAT_FEED_MISMATCH':fresh.length!==2?'HEARTBEAT_WAITING_SENSOR':'HEARTBEAT_MATCHED';
  if(heartbeatState==='HEARTBEAT_MATCHED')heartbeatMatchedAt=now;
  return {status:heartbeatState,authenticated:true,executionPermission:false};
 }

 function pull({body,timestamp,mac,secure=false}={}){
  if(!enabled||!keyReady||!secure)return {status:'DISABLED',wire:null};
  if(typeof body!=='string'||body.length>2000||
     typeof timestamp!=='string'||!/^\d{10}$/.test(timestamp)||
     Math.abs(clock()-Number(timestamp))>10||typeof mac!=='string'||
     !/^[a-f0-9]{64}$/.test(mac))return {status:'REJECTED',wire:null};
  const expected=signature(secret,timestamp+'\n'+body);
  if(!timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(mac,'hex')))
    return {status:'REJECTED',wire:null};
  let x;try{x=JSON.parse(body)}catch{return {status:'REJECTED',wire:null}}
  if(!x||x.source!=='ISOLATED_DEMO_TRADE_EXECUTOR'||
     x.accountType!=='DEMO'||!Number.isSafeInteger(x.accountLogin)||
     x.accountLogin<=0||typeof x.brokerServer!=='string'||
     x.brokerServer.length>100||!x.brokerServer.toLowerCase().includes('demo')||
     !Array.isArray(x.symbols)||x.symbols.length!==2||
     x.symbols[0]!=='XAUUSD'||x.symbols[1]!=='BTCUSD'||
     !x.brokerSymbols||typeof x.brokerSymbols!=='object'||
     Array.isArray(x.brokerSymbols)||!['XAUUSD','BTCUSD'].every(k=>
       typeof x.brokerSymbols[k]==='string'&&
       /^[-A-Za-z0-9._]{1,64}$/.test(x.brokerSymbols[k]))||
     !Number.isSafeInteger(x.capturedAt)||Math.abs(x.capturedAt-Number(timestamp))>2)
    return {status:'REJECTED',wire:null};
  // An authenticated executor can be reachable even when the separately signed
  // market sensor is missing. Never treat this transport signal as permission
  // to deliver an order or as proof of broker/account equality.
  lastExecutorAuthenticatedAt=clock();
  // Both EAs must belong to the SAME independently isolated DEMO account.
  // Legacy read-only snapshots without a signed login may still be used for
  // chart research, but they MUST NEVER authorize broker execution.
  const observed=x.symbols.map(symbol=>quoteProvider(symbol))
    .filter(s=>s&&Number.isSafeInteger(s.timestamp)&&
      s.timestamp<=clock()&&clock()-s.timestamp<=10);
  if(!observed.length){
    executorWaitingForSensor++;
    return {status:'WAITING_FOR_SENSOR',wire:null};
  }
  if(observed.some(s=>s.brokerServer!==x.brokerServer))
    return {status:'BROKER_MISMATCH',wire:null};
  if(observed.some(s=>!Number.isSafeInteger(s.accountLogin)||s.accountLogin<=0))
    return {status:'SENSOR_ACCOUNT_UNVERIFIED',wire:null};
  if(observed.some(s=>s.accountLogin!==x.accountLogin))
    return {status:'WRONG_DEMO_ACCOUNT',wire:null};
  if(observed.some(s=>typeof s.brokerSymbol!=='string'))
    return {status:'SYMBOL_MAPPING_UNVERIFIED',wire:null};
  for(const symbol of x.symbols){
    const s=quoteProvider(symbol);
    if(s&&Number.isSafeInteger(s.timestamp)&&s.timestamp<=clock()&&clock()-s.timestamp<=10&&
       s.brokerSymbol!==x.brokerSymbols[symbol])
      return {status:'BROKER_SYMBOL_MISMATCH',wire:null};
  }
  if(registeredDemoLogin!==null&&
     (registeredDemoLogin!==x.accountLogin||registeredDemoServer!==x.brokerServer))
    return {status:'WRONG_DEMO_ACCOUNT',wire:null};
  if(registeredDemoLogin===null){
    registeredDemoLogin=x.accountLogin;registeredDemoServer=x.brokerServer;
  }
  lastExecutorSeen=clock();
  const daily=x.goldPolicy===goldPolicy&&x.version==='1.26'&&x.armed===true;
  if(x.goldPolicy!==undefined&&!daily)return {status:'REJECTED',wire:null};
  const gold=daily&&quoteProvider('XAUUSD');
  if(daily&&routed&&gold?.accountType==='DEMO'&&gold.environment==='EXPERIMENTAL_NABD_AGENTIC'&&
     gold.accountLogin===x.accountLogin&&gold.brokerServer===x.brokerServer&&
     gold.brokerSymbol===x.brokerSymbols.XAUUSD&&Number.isSafeInteger(gold.timestamp)&&
     clock()>=gold.timestamp&&clock()-gold.timestamp<=6){
   if(!dailyFeed)queue.delete('XAUUSD');
   dailyFeed={at:clock(),instrument:gold.brokerSymbol,server:gold.brokerServer,login:gold.accountLogin};
  }
  const wire=take(x.symbols,x.brokerServer,x.brokerSymbols,daily);
  return {status:wire?'INTENT_DELIVERED':'NO_INTENT',wire,liveTrading:false};
 }

 // Signed HTTP ACK is audit-only; this method never authorizes any additional trade.
 function ack({body,timestamp,mac,secure=false}={}){
  // Rejection diagnostics are fixed labels, never submitted content or credentials.
  const denyAck=(reason)=>{
   ackRejectCounts[reason]=(ackRejectCounts[reason]||0)+1;
   lastAckRejectReason=reason;
   // Persist only diagnostics for an envelope whose signature was already verified.
   // Public malformed/unauthenticated traffic stays in bounded memory counters.
   if(['ACK_JSON_INVALID','ACK_DELIVERY_NOT_FOUND','ACK_ACCOUNT_OR_OUTCOME_INVALID',
       'ACK_OCCURRED_AT_INVALID','ACK_OUTSIDE_DELIVERY_WINDOW'].includes(reason))
    try{onAckDiagnostic(reason)}catch{}
   return {status:'REJECTED'};
  };
  if(!enabled||!keyReady||!secure)return denyAck('ACK_CHANNEL_DISABLED_OR_INSECURE');
  if(typeof body!=='string'||body.length>1000||typeof timestamp!=='string'||
     !/^\d{10}$/.test(timestamp)||typeof mac!=='string'||!/^[a-f0-9]{64}$/.test(mac))
   return denyAck('ACK_ENVELOPE_INVALID');
  if(Math.abs(clock()-Number(timestamp))>10)return denyAck('ACK_REQUEST_EXPIRED');
  const expected=signature(secret,timestamp+'\n'+body);
  if(!timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(mac,'hex')))
   return denyAck('ACK_SIGNATURE_INVALID');
  let parsed;try{parsed=JSON.parse(body)}catch{return denyAck('ACK_JSON_INVALID')}
  if(!parsed||typeof parsed.id!=='string'||!delivered.has(parsed.id))
   return denyAck('ACK_DELIVERY_NOT_FOUND');
  if(!['FILLED','REJECTED','UNCERTAIN'].includes(parsed.status)||
     parsed.accountType!=='DEMO'||!Number.isSafeInteger(parsed.accountLogin)||
     parsed.accountLogin<=0||parsed.accountLogin!==registeredDemoLogin)
   return denyAck('ACK_ACCOUNT_OR_OUTCOME_INVALID');
  if(!Number.isSafeInteger(parsed.occurredAt)||
     Math.abs(parsed.occurredAt-clock())>30)
   return denyAck('ACK_OCCURRED_AT_INVALID');
  if(acks.has(parsed.id))return {status:'DUPLICATE'};
  const deliveredIntent=delivered.get(parsed.id);
  if(parsed.occurredAt<deliveredIntent.deliveredAt-2||
     parsed.occurredAt>deliveredIntent.expires+30)
   return denyAck('ACK_OUTSIDE_DELIVERY_WINDOW');
  const dealTicketValid=Number.isSafeInteger(parsed.brokerDealTicket)&&parsed.brokerDealTicket>0;
  const retcodeValid=[10009,10010].includes(parsed.tradeRetcode);
  const volumeValid=finite(parsed.executedVolume)&&parsed.executedVolume>0&&parsed.executedVolume<=1000;
  const hasBrokerReference=parsed.status==='FILLED'&&dealTicketValid&&retcodeValid&&volumeValid;
  // Authenticated EA claim, NOT independent broker verification.
  const status=parsed.status==='FILLED'?
    (hasBrokerReference?'EA_REPORTED_FILL_WITH_DEAL':'UNVERIFIED_EA_FILL_CLAIM'):
    parsed.status==='REJECTED'?'EA_REPORTED_REJECTION':'EA_UNCERTAIN_BROKER_RESULT';
  acks.set(parsed.id,{status,at:clock(),hasBrokerReference,
   reportedDealTicket:hasBrokerReference?parsed.brokerDealTicket:null,reportedVolume:hasBrokerReference?parsed.executedVolume:null});
  lastAckAt=clock();
  audit(deliveredIntent.symbol,status);
  return {status:'RECORDED'};
 }
 // Cross-check the signed read-only sensor's MT5 history, never the executor's
 // self-reported fill. Neither this API nor the sensor can place broker orders.
 function observeBrokerHistory(deals,broker){
  if(!Array.isArray(deals)||deals.length>25||!broker||
     broker.accountType!=='DEMO'||!Number.isSafeInteger(broker.accountLogin)||
     broker.accountLogin<=0||!['XAUUSD','BTCUSD'].includes(broker.symbol))
   return {matched:0,reason:'INVALID_HISTORY_OR_ACCOUNT'};
  let matched=0;
  const now=clock();
  for(const [id,delivery] of delivered){
   if(delivery.symbol!==broker.symbol||brokerHistoryMatches.has(id)||
      delivery.accountLogin!==broker.accountLogin||
      delivery.brokerServer!==broker.brokerServer||
      delivery.brokerSymbol!==broker.brokerSymbol)continue;
   const ack=acks.get(id);
   if(!ack?.hasBrokerReference||!Number.isSafeInteger(ack.reportedDealTicket))continue;
   for(const d of deals){
    if(!d||typeof d!=='object'||Array.isArray(d)||
       !Number.isSafeInteger(d.dealTicket)||d.dealTicket!==ack.reportedDealTicket||
       !Number.isSafeInteger(d.orderTicket)||d.orderTicket<=0||
       d.brokerSymbol!==delivery.brokerSymbol||d.side!==delivery.side||
       d.entry!=='IN'||!Number.isSafeInteger(d.dealAt)||
       d.dealAt<delivery.deliveredAt-5||d.dealAt>delivery.expires+60||
       d.dealAt>now+2||!finite(d.volume)||d.volume<=0||
       !finite(d.stop)||!finite(d.target)||d.stop<=0||d.target<=0)continue;
    const tick=delivery.tickSize;
    if(!finite(tick)||tick<=0||
       Math.abs(d.stop-delivery.stop)>tick*2.01||
       Math.abs(d.target-delivery.target)>tick*2.01)continue;
    brokerHistoryMatches.set(id,{at:now,symbol:delivery.symbol});
    if(brokerHistoryMatches.size>500)
     brokerHistoryMatches.delete(brokerHistoryMatches.keys().next().value);
    matched++;
    audit(delivery.symbol,'BROKER_HISTORY_CROSSCHECKED');
    try{onBrokerHistoryProof({intentId:id,symbol:delivery.symbol,
     dealTicket:d.dealTicket,observedAt:now});}catch{}
    if(finite(ack.reportedVolume)&&Math.abs(ack.reportedVolume-d.volume)<=1e-8)try{onLifecycleAnchor({intentId:id,symbol:delivery.symbol,dealTicket:d.dealTicket,openedAt:d.dealAt,side:d.side,volume:d.volume,
     feed:createHash('sha256').update(JSON.stringify([broker.brokerServer,broker.brokerSymbol,broker.accountLogin])).digest('hex')});}catch{}
    break;
   }
  }
  return {matched,reason:matched?'MT5_HISTORY_MATCHED':'NO_MATCHING_DEMO_DEAL'};
 }
 function report(){
  // Read-only telemetry. No broker/account IDs, passwords, signatures or prices.
  // Distinguishes a connected executor from a simultaneously fresh broker feed.
  const now=clock(),sensorFreshness={};
  for(const symbol of ['XAUUSD','BTCUSD']){
   const quote=quoteProvider(symbol);
   const age=Number.isSafeInteger(quote?.timestamp)?now-quote.timestamp:null;
   sensorFreshness[symbol]={
    quoteAgeSeconds:age,
    quoteFresh:age!==null&&age>=0&&age<=6,
    demoAccountVerified:quote?.accountType==='DEMO'&&
     Number.isSafeInteger(quote?.accountLogin)&&quote.accountLogin>0&&
     typeof quote?.brokerSymbol==='string'&&quote.brokerSymbol.length>0
   };
  }
  // One-time pickup is NOT a broker send. An unacknowledged pickup can mean
  // network loss, EA parsing/guard rejection or a missing ACK. Never auto-replay.
  const recentDeliveries=[...delivered.entries()].slice(-12).map(([id,item])=>{
   const receivedAck=acks.get(id),ageSeconds=Math.max(0,now-item.deliveredAt);
   return {id,symbol:item.symbol,deliveredAt:new Date(item.deliveredAt*1000).toISOString(),
    ageSeconds,ackStatus:receivedAck?.status||null,
    deliveryState:receivedAck?'ACK_RECEIVED':ageSeconds>=45?'ACK_OVERDUE':'AWAITING_ACK',
    historyProof:brokerHistoryMatches.has(id)?'SIGNED_SENSOR_MT5_HISTORY_MATCH':'NOT_VERIFIED'};
  });
  const unacknowledgedDeliveries=[...delivered.keys()].filter(id=>!acks.has(id));
  const overdueAcks=unacknowledgedDeliveries.filter(id=>
   now-delivered.get(id).deliveredAt>=45).length;
  return {enabled:enabled&&keyReady,status:!enabled?'OFF':!keyReady?'SECRET_NOT_CONFIGURED':'DEMO_INTENTS_ARMED',
   goldStrategy:{selected:dailyFeed?goldPolicy:routed?'V11':'LEGACY',
    dailyExecutorFresh:!!dailyFeed&&now-dailyFeed.at<=30,available:goldPolicy,scope:'DEMO_ONLY'},
   sensorFreshness,unacknowledgedCount:unacknowledgedDeliveries.length,
   overdueAckCount:overdueAcks,recentDeliveries,deliveryNeverRetried:true,
   mode:'ISOLATED_DEMO_ONLY',created,delivered:pulled,rejected,waits:{...waits},
   brokerAcks:acks.size,filledAcks:[...acks.values()].filter(x=>x.hasBrokerReference).length,
   eaUnverifiedFillClaims:[...acks.values()].filter(x=>x.status==='UNVERIFIED_EA_FILL_CLAIM').length,
   brokerIndependentlyVerifiedFills:0,
   mt5HistoryCrossCheckedFills:brokerHistoryMatches.size,
   historyProofMethod:'SEPARATE_SIGNED_READ_ONLY_DEMO_SENSOR_NOT_BROKER_SIGNED',
   uncertainBrokerResults:[...acks.values()].filter(x=>x.status==='EA_UNCERTAIN_BROKER_RESULT').length,
   heartbeat:{version:heartbeatVersion,status:heartbeatState,marketMatchAtHeartbeat:{...marketMatchAtHeartbeat},lastAuthenticatedAt:heartbeatLast===null?null:new Date(heartbeatLast*1000).toISOString(),online:heartbeatLast!==null&&now>=heartbeatLast&&now-heartbeatLast<=40,feedMatched:heartbeatMatchedAt!==null&&now>=heartbeatMatchedAt&&now-heartbeatMatchedAt<=40,eaReportsArmed:heartbeatArmed,accepted:heartbeatAccepted,rejected:{...heartbeatRejects},executionPermission:false},
   queued:[...queue.keys()],lastBySymbol,executorRegistered:registeredDemoLogin!==null,
   executorOnline:lastExecutorSeen!==null&&clock()>=lastExecutorSeen&&clock()-lastExecutorSeen<=15,
   lastExecutorSeenAt:lastExecutorSeen===null?null:new Date(lastExecutorSeen*1000).toISOString(),
   executorTransportOnline:lastExecutorAuthenticatedAt!==null&&now>=lastExecutorAuthenticatedAt&&now-lastExecutorAuthenticatedAt<=15,
   lastAuthenticatedExecutorAt:lastExecutorAuthenticatedAt===null?null:new Date(lastExecutorAuthenticatedAt*1000).toISOString(),
   executorWaitingForSensor,
   lastAckAt:lastAckAt===null?null:new Date(lastAckAt*1000).toISOString(),
   brokerFeedMismatch,
   ackRejectCounts:{...ackRejectCounts},lastAckRejectReason,
   tradeCountVerifiedByBroker:false,
   liveTrading:false,serverPlacesOrders:false,dailyLimitsEnforcedByEA:true};
 }
 return {consider,pull,ack,heartbeat,observeBrokerHistory,report};
}
