// Experimental broker DEMO read-only ingestion. No order commands and no credentials.
// Wire this only to an isolated sensor; never share secrets with production.
import {createHmac,timingSafeEqual,createHash} from 'node:crypto';
import {validateIsolatedDemoSnapshot} from './mt5-demo-sensor.mjs';
const safeNow=()=>Math.floor(Date.now()/1000);
const hex=/^[a-f0-9]{64}$/;
function hmac(secret,ts,body){return createHmac('sha256',secret).update(ts+'\n').update(body).digest('hex')}
export function signDemoEnvelope(secret,timestamp,body){
 if(typeof secret!=='string'||!secret)throw Error('SIGNING_SECRET_MISSING');
 return hmac(secret,String(timestamp),body);
}
export function createDemoIngest({secret='',clock=safeNow}={}){
 const configured=typeof secret==='string'&&Buffer.byteLength(secret,'utf8')>=32;
 const recent=new Map(),latest=new Map(),marketInput=new Map();
 let accepted=0,rejected=0,lastReceipt=null,lastReject=null;
 // Keep only fixed validator reason codes and market names; never expose quotes,
 // account logins, payloads, signatures or credentials on a public status URL.
 const rejectCounts=Object.create(null),invalidSnapshotCounts=Object.create(null);
 let lastInvalidSnapshot=null,partialMarketSkips=0;
 const noteInvalid=(items,at)=>{
  for(const {symbol,errors} of items){
   if(!['XAUUSD','BTCUSD'].includes(symbol))continue;
   const reasons=errors.filter(x=>typeof x==='string'&&/^[A-Z0-9_]{1,64}$/.test(x)).slice(0,8);
   for(const reason of reasons)invalidSnapshotCounts[reason]=(invalidSnapshotCounts[reason]||0)+1;
   lastInvalidSnapshot={symbol,reasons,at:new Date(at*1000).toISOString()};
  }
 };
 const deny=(code)=>{
  rejected++;lastReject=code;rejectCounts[code]=(rejectCounts[code]||0)+1;
  return {status:'REJECTED',code};
 };
 function report(){
  const now=clock(),markets={};
  for(const [symbol,s] of latest){
   const age=now-s.receivedAt;
   markets[symbol]={status:age>=0&&age<=10?'SENSOR_OBSERVED':'STALE',
    brokerServer:s.brokerServer,quoteAgeSeconds:now-s.timestamp,
    observedAt:new Date(s.timestamp*1000).toISOString(),
    receivedAt:new Date(s.receivedAt*1000).toISOString(),
    multiTimeframeVerified:s.multiTimeframeVerified,
    candleCounts:Object.fromEntries(['M5','M15','H1','H4'].map(tf=>[tf,s['candles'+tf].length])),
    ema200HistoryReady:['M5','M15','H1','H4'].every(tf=>s['candles'+tf].length>=200)};
  }
  const fresh=Object.values(markets).some(x=>x.status==='SENSOR_OBSERVED');
  return {status:!configured?'AUTH_SECRET_NOT_CONFIGURED':fresh?'OBSERVING_ISOLATED_DEMO':accepted?'STALE_SENSOR':'AWAITING_SENSOR',
   authentication:configured?'HMAC_SHA256_CONFIGURED':'DISABLED',
   transport:'TLS_REQUIRED',maxBytes:120000,accepted,rejected,lastReceipt,lastReject,
   rejectCounts:{...rejectCounts},invalidSnapshotCounts:{...invalidSnapshotCounts},
   lastInvalidSnapshot,partialMarketSkips,
   markets,marketInput:Object.fromEntries(marketInput),brokerOrderRoutes:false,allowTrading:false,aiAutoInvocation:false};
 }
 function receive({body,timestamp,signature,secure=true}={}){
  if(!configured)return deny('INGEST_DISABLED');
  if(!secure)return deny('HTTPS_REQUIRED');
  if(typeof body!=='string'||Buffer.byteLength(body,'utf8')>120000||body.length===0)
   return deny('BODY_INVALID_OR_TOO_LARGE');
  if(typeof timestamp!=='string'||!/^\d{10}$/.test(timestamp))
   return deny('TIMESTAMP_INVALID');
  const ts=Number(timestamp),now=clock();
  if(!Number.isSafeInteger(ts)||Math.abs(now-ts)>10)return deny('REQUEST_TOO_OLD');
  if(typeof signature!=='string'||!hex.test(signature))return deny('SIGNATURE_INVALID');
  const expected=hmac(secret,timestamp,body);
  if(!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(expected,'hex')))
   return deny('SIGNATURE_INVALID');
  const digest=createHash('sha256').update(timestamp).update(body).digest('hex');
  for(const [k,expiry] of recent)if(expiry<now)recent.delete(k);
  if(recent.has(digest))return deny('REPLAY_DETECTED');
  let record;
  try{record=JSON.parse(body)}catch{return deny('JSON_INVALID')}
  if(!record||record.source!=='ISOLATED_MT5_DEMO_SENSOR'||
     record.ordersSupported!==false||!Number.isSafeInteger(record.capturedAt)||
     Math.abs(now-record.capturedAt)>10||!record.symbols||
     Object.keys(record.symbols).some(x=>!['XAUUSD','BTCUSD'].includes(x)))
   return deny('ISOLATION_PROVENANCE_INVALID');
  let count=0;
  const entries=[],invalid=[];
  for(const symbol of Object.keys(record.symbols)){
   const snapshot=record.symbols[symbol];
   if(snapshot?.status==='BLOCKED'){marketInput.set(symbol,{status:'SENSOR_REPORTED_BLOCKED',at:new Date(now*1000).toISOString()});continue;}
   if(snapshot?.symbol!==symbol||snapshot?.brokerServer==='SYNTHETIC-Demo')
    return deny('BROKER_IDENTITY_UNVERIFIED');
   const result=validateIsolatedDemoSnapshot(snapshot,now);
   if(result.status!=='VALIDATED_RESEARCH_SENSOR'||!result.safe?.multiTimeframeVerified){
    invalid.push({symbol,errors:result.errors?.length?result.errors:['MULTI_TIMEFRAME_NOT_VERIFIED']});
    marketInput.set(symbol,{status:'INVALID_SNAPSHOT',at:new Date(now*1000).toISOString(),reasons:invalid.at(-1).errors});
    // Never promote the invalid symbol, but do not discard a different,
    // independently validated market in the same signed DEMO envelope.
    continue;
   }
   const old=latest.get(symbol);
   // Timeline errors are local to this feed. The envelope itself, provenance
   // and authentication still have to pass as a whole.
   if(old&&(snapshot.timestamp<old.timestamp||
     (old.brokerServer===result.safe.brokerServer&&old.accountLogin===result.safe.accountLogin&&
      old.brokerSymbol===result.safe.brokerSymbol&&result.safe.candlesM5.at(-1).time<old.candlesM5.at(-1).time))){
    const errors=[snapshot.timestamp<old.timestamp?'OUT_OF_ORDER_BROKER_QUOTE':'REGRESSED_M5'];
    invalid.push({symbol,errors});
    marketInput.set(symbol,{status:'INVALID_SNAPSHOT',at:new Date(now*1000).toISOString(),reasons:errors});
    continue;
   }
   entries.push({symbol,safe:result.safe});count++;
  }
  if(invalid.length)noteInvalid(invalid,now);
  if(count===0&&invalid.length&&invalid.every(i=>i.errors[0]==='OUT_OF_ORDER_BROKER_QUOTE'))
   return deny('OUT_OF_ORDER_BROKER_QUOTE');
  if(count===0)return deny(invalid.length?'MARKET_SNAPSHOT_INVALID':'NO_VALID_MARKET_SNAPSHOTS');
  if(invalid.length)partialMarketSkips+=invalid.length;
  recent.set(digest,now+20);
  for(const {symbol,safe} of entries){
   latest.set(symbol,{...safe,receivedAt:now});
   marketInput.set(symbol,{status:'ACCEPTED',at:new Date(now*1000).toISOString()});
  }
  accepted++;lastReceipt=new Date(now*1000).toISOString();lastReject=null;
  return {status:'OBSERVED',symbols:entries.map(x=>x.symbol),
   skippedSymbols:invalid.map(x=>x.symbol),ordersCreated:0,
   modelCalled:false,tradeAllowed:false};
 }
 // Return only the validated research snapshot; never expose this over public GET.
 function getLatest(symbol){
  const safe=latest.get(symbol);
  return safe?structuredClone({...safe,executionEnabled:false}):null;
 }
 return {receive,report,getLatest};
}

