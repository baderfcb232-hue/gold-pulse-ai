// Point-in-time, free macro references. Daily data are not contemporaneous ticks.
const urls=Object.freeze({
 FED:'https://www.federalreserve.gov/feeds/press_monetary.xml',
 DFII10:'https://fred.stlouisfed.org/series/DFII10',
 DTWEXBGS:'https://fred.stlouisfed.org/series/DTWEXBGS'
});
const STALE_AFTER={FED:86400,DFII10:7*86400,DTWEXBGS:10*86400};
const valid=x=>Number.isSafeInteger(x)&&x>0;
const take=(body,tag)=>{
 const m=new RegExp('<'+tag+'>\\s*(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]+))\\s*</'+tag+'>','i').exec(body);
 return (m?.[1]??m?.[2]??'').trim();
};
export function parseFedStatements(xml,at){
 if(!valid(at)||typeof xml!=='string'||xml.length>250000||!/<rss\b/i.test(xml))return null;
 const events=[];
 for(const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)){
  if(take(m[1],'title')!=='Federal Reserve issues FOMC statement')continue;
  const uri=take(m[1],'link'),raw=take(m[1],'pubDate');
  if(!/^https:\/\/www\.federalreserve\.gov\/newsevents\/pressreleases\/monetary\d{8}a\.htm$/.test(uri)||
     !/\b(?:GMT|\+0000)$/.test(raw))continue;
  const publishedAt=Date.parse(raw)/1000;
  if(valid(publishedAt)&&publishedAt<=at&&new Date(publishedAt*1000).toISOString().slice(0,10).replaceAll('-','')===uri.match(/monetary(\d{8})a/)[1])
   events.push({code:'FED_FOMC_STATEMENT_PUBLISHED',publishedAt,url:uri,timestampSource:'OFFICIAL_FED_RSS_PUBDATE'});
 }
 return events.sort((a,b)=>b.publishedAt-a.publishedAt)[0]??null;
}
export function parseFredReference(html,id,at){
 if(!valid(at)||!['DFII10','DTWEXBGS'].includes(id)||typeof html!=='string'||html.length>350000)return null;
 const data=/<table\b[^>]*\bid=["']recent-obs["'][^>]*>([\s\S]*?)<\/table>/i.exec(html)?.[1];
 if(!data)return null;
 const rows=new Map();
 for(const r of data.matchAll(/<tr\b[^>]*>\s*<td\b[^>]*>\s*(\d{4}-\d{2}-\d{2}):(?:&nbsp;|\s)*<\/td>\s*<td\b[^>]*\bclass=["']series-obs value["'][^>]*>\s*(-?\d+(?:\.\d+)?)\s*<\/td>/gi)){
  const ts=Date.parse(r[1]+'T00:00:00Z'),v=Number(r[2]);
  if(!Number.isFinite(ts)||new Date(ts).toISOString().slice(0,10)!==r[1]||ts/1000>at||
     !Number.isFinite(v)||(id==='DFII10'?Math.abs(v)>30:v<=0||v>500))continue;
  rows.set(r[1],v);
 }
 const last=[...rows.keys()].sort().reverse(),[day,previousDay]=last;
 if(!day)return null;
 const value=rows.get(day),prev=rows.get(previousDay);
 return {series:id,day,value,previousDay:previousDay??null,change:prev===undefined?null:Number((value-prev).toFixed(4)),
  unit:id==='DFII10'?'PERCENT':'INDEX',sourceUrl:urls[id],frequency:'DAILY_NOT_INTRADAY'};
}
export function goldMacroContext(inputs={},at){
 if(!valid(at))return null;
 const validRecord=(x,k)=>x&&valid(x.receivedAt)&&x.receivedAt<=at&&at-x.receivedAt<=STALE_AFTER[k];
 const readDaily=k=>{
  const x=inputs[k];if(!validRecord(x,k))return null;
  const ageDays=Math.floor(at/86400)-Math.floor(Date.parse(x.value.day+'T00:00:00Z')/86400000);
  if(!Number.isSafeInteger(ageDays)||ageDays<0||ageDays>STALE_AFTER[k]/86400)return null;
  return {...x.value,ageDays,observedByNabdAt:x.receivedAt};
 };
 const usd=readDaily('DTWEXBGS'),realYield=readDaily('DFII10');
 const fed=validRecord(inputs.FED,'FED')?inputs.FED.value:null;
 const event=fed&&valid(fed.publishedAt)&&fed.publishedAt<=at&&at-fed.publishedAt<=900?fed:null;
 return {fed,fedPostReleaseWindow:event,usdBroadDaily:usd,realYield10yDaily:realYield,
   dailyInputsAligned:!!usd&&!!realYield&&usd.day===realYield.day&&usd.previousDay===realYield.previousDay&&usd.change!==null&&realYield.change!==null,
   headlineDirection:'UNVERIFIED',liveDollarOrYieldVerified:false,liveConsensusVerified:false,
   globalResearch:{reference:'WORLD_GOLD_COUNCIL_DEMAND_TRENDS',url:'https://www.gold.org/goldhub/research/gold-demand-trends',
    topics:['CENTRAL_BANKS','CHINA_AND_INDIA','ETF_FLOWS'],automaticallyFetched:false},
   use:'CONTEXT_ONLY_NOT_INTRADAY_CONFIRMATION'};
}
export function createGoldContextMonitor({fetcher=fetch,clock=()=>Math.floor(Date.now()/1000)}={}){
 const data={};let busy=false;
 async function poll({daily=true}={}){
  if(busy)return;busy=true;
  try{await Promise.all(Object.entries(urls).filter(([k])=>daily||k==='FED').map(async([k,url])=>{
   try{
    const r=await fetcher(url,{signal:AbortSignal.timeout(9000),redirect:'error'});
    if(!r.ok)return;
    const body=await r.text(),now=clock(),value=k==='FED'?parseFedStatements(body,now):parseFredReference(body,k,now);
    if(value)data[k]={receivedAt:now,value};
   }catch{/* preserve older reference with its actual observation time */}
  }));}finally{busy=false;}
 }
 return {poll,report:(now=clock())=>goldMacroContext(data,now)};
}
