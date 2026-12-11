// Server-owned context only, never a trade trigger or release surprise.
const time=x=>Number.isSafeInteger(x)&&x>0;
const eventCodes=['US_CPI','US_PPI','US_PAYROLLS'];
const safeDay=(s,at)=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&s<=new Date(at*1000).toISOString().slice(0,10);
const numeric=x=>typeof x==='number'&&Number.isFinite(x);
function daily(x,id,at,maxDays){
 if(x?.series!==id||x.frequency!=='DAILY_NOT_INTRADAY'||!safeDay(x.day,at)||
    !time(x.observedByNabdAt)||x.observedByNabdAt>at||at-x.observedByNabdAt>maxDays*86400||
    !numeric(x.value)||(id==='DFII10'?Math.abs(x.value)>30:x.value<=0||x.value>500))return null;
 const day=Date.parse(x.day+'T00:00:00Z');
 if(!Number.isFinite(day)||new Date(day).toISOString().slice(0,10)!==x.day)return null;
 const ageDays=Math.floor(at/86400)-Math.floor(day/86400000);
 if(ageDays>maxDays)return null;
 const p=safeDay(x.previousDay,at)&&x.previousDay<x.day?x.previousDay:null;
 return {series:id,day:x.day,value:x.value,previousDay:p,change:p&&numeric(x.change)?x.change:null,ageDays,frequency:'DAILY_NOT_INTRADAY'};
}
export function buildGoldAnalystContext(calendar,macro,at){
 if(!time(at))return null;
 const cal=calendar?.source==='US_BLS_OFFICIAL_SCHEDULE'&&time(calendar.calendarCheckedAt)&&calendar.calendarCheckedAt<=at&&at-calendar.calendarCheckedAt<=86400;
 const e=calendar?.near;
 const near=cal&&eventCodes.includes(e?.code)&&e.source==='US_BLS_OFFICIAL_SCHEDULE'&&time(e.at)&&e.at-at<=1800&&at-e.at<=900?
  {code:e.code,scheduledAt:e.at,phase:e.at>at?'UPCOMING':'SCHEDULED_TIME_PASSED',source:'US_BLS_OFFICIAL_SCHEDULE'}:null;
 const f=macro?.fedPostReleaseWindow;
 const fed=f?.code==='FED_FOMC_STATEMENT_PUBLISHED'&&f.timestampSource==='OFFICIAL_FED_RSS_PUBDATE'&&time(f.publishedAt)&&
  f.publishedAt<=at&&at-f.publishedAt<=900?{code:f.code,publishedAt:f.publishedAt,source:'OFFICIAL_FED_RSS_PUBDATE'}:null;
 const usd=daily(macro?.usdBroadDaily,'DTWEXBGS',at,10);
 const yield10=daily(macro?.realYield10yDaily,'DFII10',at,7);
 return {version:'GOLD_OFFICIAL_ADVISORY_V1',asOf:at,policy:'CONTEXT_ONLY_NO_DIRECTIONAL_NEWS',
  blsSchedule:{status:near?'SCHEDULED_EVENT_WINDOW':cal&&calendar.state==='NO_NEARBY_BLS_EVENT'?'NO_NEARBY_TRACKED_EVENT':'UNVERIFIED',event:near},
  fedPublication:fed,usdBroadDaily:usd,realYield10yDaily:yield10,
  dailyInputsAligned:!!usd&&!!yield10&&usd.day===yield10.day&&usd.previousDay===yield10.previousDay&&usd.change!==null&&yield10.change!==null,
  verifiedReleaseSurprise:false,liveHeadlineDirectionAvailable:false};
}
export function goldContextAudit(x){
 return x?{version:x.version,bls:x.blsSchedule.status,fedPublished:!!x.fedPublication,
  usdDaily:!!x.usdBroadDaily,realYieldDaily:!!x.realYield10yDaily,liveNews:false}:null;
}
