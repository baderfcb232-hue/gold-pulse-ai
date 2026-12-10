// Free official schedule, never live consensus, directional news, or an order source.
export const BLS_ICS='https://www.bls.gov/schedule/news_release/bls.ics';
const zone=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',
 day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const verify=x=>Number.isSafeInteger(x)&&x>0;
const eventCode={
 'Consumer Price Index':'US_CPI','Employment Situation':'US_PAYROLLS','Producer Price Index':'US_PPI'
};
function epoch(v,ny){
 const m=/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
 if(!m||(ny?m[7]==='Z':m[7]!=='Z'))return null;
 const fields=m.slice(1,7).map(Number),[y,mo,d,h,mi,se]=fields;
 const naive=Date.UTC(y,mo-1,d,h,mi,se);
 if(y<2020||y>2100||new Date(naive).toISOString().slice(0,19)!==`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`)return null;
 if(!ny)return naive/1000;
 const template=['year','month','day','hour','minute','second'];
 const matches=[4,5].map(i=>naive+i*3600000).filter(ms=>{
  const parts=Object.fromEntries(zone.formatToParts(ms).map(x=>[x.type,Number(x.value)]));
  return template.every((part,i)=>parts[part]===fields[i]);
 });
 return matches.length===1?matches[0]/1000:null;
}
export function parseBlSSchedule(raw){
 if(typeof raw!=='string'||raw.length>2000000||!raw.includes('BEGIN:VCALENDAR')||!raw.includes('END:VCALENDAR'))
  throw Error('INVALID_OFFICIAL_SCHEDULE');
 const rows=new Map();
 const text=raw.replace(/\r?\n[ \t]/g,'');
 for(const m of text.matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)\r?\nEND:VEVENT/g)){
  const title=/^SUMMARY:(.+)$/m.exec(m[1])?.[1]?.trim();
  const code=Object.hasOwn(eventCode,title)?eventCode[title]:null;
  const datetime=/^DTSTART(?:;TZID=(US-Eastern|America\/New_York))?:(\S+)\s*$/m.exec(m[1]);
  if(!code||!datetime||/^STATUS:CANCELLED\s*$/m.test(m[1]))continue;
  const at=epoch(datetime[2],!!datetime[1]);
  if(at!==null)rows.set(code+':'+at,{code,at,source:'US_BLS_OFFICIAL_SCHEDULE'});
 }
 return [...rows.values()].sort((a,b)=>a.at-b.at);
}
export function createOfficialEventWatch({fetcher=fetch,clock=()=>Math.floor(Date.now()/1000)}={}){
 let checkedAt=null,events=[],error=null,busy=false;
 async function poll(){
  if(busy)return;busy=true;
  try{
   const res=await fetcher(BLS_ICS,{signal:AbortSignal.timeout(6500),redirect:'error',headers:{Accept:'text/calendar'}});
   if(!res.ok)throw Error('SCHEDULE_FETCH_FAILED');
   const parsed=parseBlSSchedule(await res.text());
   if(!parsed.length)throw Error('SCHEDULE_EVENTS_MISSING');
   events=parsed;checkedAt=clock();error=null;
  }catch{error='SCHEDULE_FETCH_OR_PARSE_FAILED';}
  finally{busy=false;}
 }
 function report(now=clock()){
  const fresh=verify(now)&&verify(checkedAt)&&now>=checkedAt&&now-checkedAt<=86400;
  const next=events.find(e=>e.at>=now);
  const near=fresh?events.find(e=>now>=e.at-1800&&now<=e.at+900):null;
  return {state:!fresh?'SCHEDULE_UNVERIFIED':near?'SCHEDULED_HIGH_IMPACT_WINDOW':'NO_NEARBY_BLS_EVENT',
   calendarCheckedAt:checkedAt,source:fresh?'US_BLS_OFFICIAL_SCHEDULE':null,
   next:fresh?next??null:null,near:near??null,lastError:error,scope:'US_CPI_PPI_PAYROLLS_ONLY',
   liveNewsVerified:false,directionFromCalendar:false};
 }
 return {poll,report};
}
