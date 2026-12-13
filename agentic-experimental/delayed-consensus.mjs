// Optional public delayed calendar research. Helious no-key tier is delayed, not live.
// No autonomous execution. Data accuracy/provenance not independently confirmed.
import {parseComparable} from './news-surprise.mjs';
const url='https://api.helious.io/v1/calendar?days_back=1&days_ahead=7&country=US';
export function parseDelayedCalendar(payload,{now=Math.floor(Date.now()/1000)}={}){
 if(!payload||!Array.isArray(payload.data?.events))throw Error('DELAYED_CALENDAR_SCHEMA_INVALID');
 const delay=Number(payload.meta?.delay_sec);
 // Free tier may be delayed by roughly one hour; never assert real-time even if metadata is missing/zero.
 const events=payload.data.events.slice(0,250).filter(x=>x?.country==='US'&&x?.impact==='High'&&typeof x?.title==='string').map(x=>{
  const scheduledAt=Date.parse(x.datetime_utc)/1000;
  if(!Number.isFinite(scheduledAt)||scheduledAt>now+10*86400||scheduledAt<now-3*86400)return null;
  const a=parseComparable(String(x.actual??'')),f=parseComparable(String(x.forecast??'')),p=parseComparable(String(x.previous??''));
  const comparable=!!a&&!!f&&a.unit===f.unit;
  return {title:x.title.slice(0,160),scheduledAt,
    actualRaw:typeof x.actual==='string'||typeof x.actual==='number'?String(x.actual).slice(0,50):null,
    forecastRaw:typeof x.forecast==='string'||typeof x.forecast==='number'?String(x.forecast).slice(0,50):null,
    previousRaw:typeof x.previous==='string'||typeof x.previous==='number'?String(x.previous).slice(0,50):null,
    status:x.status==='printed'?'PRINTED_REFERENCE':'SCHEDULED_REFERENCE',
    comparison:comparable?{difference:a.value-f.value,unit:a.unit,direction:a.value>f.value?'ABOVE_FORECAST':a.value<f.value?'BELOW_FORECAST':'IN_LINE'}:null,
    previousComparable:!!p&&!!a&&p.unit===a.unit,
    consensusSource:'THIRD_PARTY_UNVERIFIED',source:'HELIOUS_DELAYED_REFERENCE',
    forecastPointInTimeVerified:false,firstPublicationVerified:false,
    marketImpact:'UNKNOWN',tradeEligible:false};
 }).filter(Boolean).slice(0,60);
 return {source:'HELIOUS_DELAYED_REFERENCE',events,
  reportedDelaySeconds:Number.isFinite(delay)&&delay>=0?delay:null,
  live:false,researchOnly:true,autoTradeEnabled:false};
}
export async function fetchDelayedCalendar({fetcher=fetch,now=Math.floor(Date.now()/1000)}={}){
 const r=await fetcher(url,{headers:{accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)});
 if(!r.ok){
  const error=Error('DELAYED_CALENDAR_HTTP_'+r.status);
  const retry=r.headers?.get?.('retry-after')?.trim();
  if(retry){
   const until=/^\d+$/.test(retry)?now+Number(retry):Math.ceil(Date.parse(retry)/1000);
   if(Number.isSafeInteger(until)&&until>now&&until<8640000000000)error.retryAt=until;
  }
  throw error;
 }
 return parseDelayedCalendar(await r.json(),{now});
}
export function createDelayedCalendarMonitor({load=fetchDelayedCalendar,clock=()=>Math.floor(Date.now()/1000)}={}){
 let status='NOT_CHECKED',lastSuccess=null,lastError=null,events=[],reportedDelaySeconds=null;
 let nextAttemptAt=0,rateLimits=0;
 const count=(list)=>{
  const actual=list.filter(x=>x.actualRaw!==null&&parseComparable(x.actualRaw)).length;
  const forecast=list.filter(x=>x.forecastRaw!==null&&parseComparable(x.forecastRaw)).length;
  const previous=list.filter(x=>x.previousRaw!==null&&parseComparable(x.previousRaw)).length;
  const complete=list.filter(x=>{
    const a=parseComparable(x.actualRaw),f=parseComparable(x.forecastRaw),p=parseComparable(x.previousRaw);
    return !!a&&!!f&&!!p&&a.unit===f.unit&&a.unit===p.unit;
  }).length;
  return {events:list.length,actualPresent:actual,forecastPresent:forecast,previousPresent:previous,allThreeComparable:complete,
   delayedProviderVerified:status==='OBSERVING_DELAYED_REFERENCE',officialIndependentVerification:false,realTimeVerified:false};
 };
 async function poll(){
  if(clock()<nextAttemptAt)return {status,eventCount:0,evidence:count([])};
  try{
   const data=await load({now:clock()});
   if(data.source!=='HELIOUS_DELAYED_REFERENCE'||data.autoTradeEnabled!==false||!Array.isArray(data.events))throw Error('UNSAFE_DELAYED_CALENDAR');
   events=data.events;reportedDelaySeconds=data.reportedDelaySeconds;
   nextAttemptAt=0;rateLimits=0;status='OBSERVING_DELAYED_REFERENCE';lastSuccess=new Date(clock()*1000).toISOString();lastError=null;
  }catch(e){
   status='FEED_ERROR';events=[];reportedDelaySeconds=null;
   lastError=/^DELAYED_CALENDAR_(HTTP_[0-9]{3}|SCHEMA_INVALID)$/.test(e?.message)?e.message:'DELAYED_CALENDAR_UNAVAILABLE';
   if(lastError==='DELAYED_CALENDAR_HTTP_429'){
    rateLimits++;
    nextAttemptAt=Math.max(clock()+3600*2**Math.min(rateLimits-1,3),e.retryAt||0);
   }else nextAttemptAt=0;
  }
  return {status,eventCount:events.length,evidence:count(events)};
 }
 return {poll,report:()=>({status,source:'HELIOUS_DELAYED_REFERENCE',lastSuccess,lastError,events,
   retryNotBefore:nextAttemptAt?new Date(nextAttemptAt*1000).toISOString():null,
   evidence:count(events),verificationLevel:'VENDOR_OBSERVATION_ONLY',
   reportedDelaySeconds,realTime:false,researchOnly:true,
   forecastPointInTimeVerified:false,independentActualVerification:false,
   tradingEnabled:false,newsTriggerEnabled:false})};
}
