// Isolated forward paper comparison. Never imports or returns execution interfaces.
import {scenarioRead,reviewPaperTick} from './scenario-analyst.mjs';
const num=Number.isFinite, stamp=t=>Number.isSafeInteger(t)&&t>0;
const valid=(s,now)=>s?.symbol==='XAUUSD'&&s.accountType==='DEMO'&&s.executionEnabled===false&&
 s.environment==='EXPERIMENTAL_NABD_AGENTIC'&&s.multiTimeframeVerified===true&&
 stamp(s.timestamp)&&stamp(now)&&s.timestamp<=now&&now-s.timestamp<=6&&num(s.bid)&&num(s.ask)&&s.bid>0&&s.ask>s.bid;
const wait=reason=>({side:'WAIT',reason});
export function goldHourSignal(s){
 const bars=s.candlesH1;
 if(!Array.isArray(bars)||bars.length<60)return wait('H1_WARMUP');
 if(bars.some((b,i)=>!stamp(b?.time)||b.time%3600||i>0&&b.time<=bars[i-1].time||
   ![b.open,b.high,b.low,b.close].every(x=>num(x)&&x>0)||b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)))return wait('BAD_H1_BARS');
 const n=bars.length,b=bars[n-1],prior=bars[n-2];
 if(b.time+3600>s.timestamp||b.time-prior.time!==3600)return wait('H1_GAP');
 let e20=bars[0].close,e50=e20,es=[];
 for(const x of bars){e20+=(x.close-e20)*2/21;e50+=(x.close-e50)*2/51;es.push(e20);}
 let atr=0;for(let i=n-14;i<n;i++){const x=bars[i],c=bars[i-1].close;atr+=Math.max(x.high-x.low,Math.abs(x.high-c),Math.abs(x.low-c))/14;}
 const long=e20>e50&&e20>es[n-4]&&prior.close<=es[n-2]&&b.close>e20&&b.close>b.open;
 const short=e20<e50&&e20<es[n-4]&&prior.close>=es[n-2]&&b.close<e20&&b.close<b.open;
 return {side:long?'LONG':short?'SHORT':'WAIT',atr,reason:long||short?'H1_TREND_RECLAIM':'NO_H1_TREND_RECLAIM'};
}
const NAMES=['prior','hourly'];
export function createGoldHourPaper({onAudit=()=>{},selection=goldHourSignal,baseline=scenarioRead}={}){
 const send=x=>{try{onAudit(x);}catch{}};
 const arms=Object.fromEntries(NAMES.map(k=>[k,{day:null,open:null,trades:0,incomplete:0,netR:0}]));
 let lastWindow=null,windows=0;
 function observe(s,now,contextProvider=()=>({})){
  if(!valid(s,now))return;
  for(const k of NAMES){
   const a=arms[k],p=a.open;if(!p||s.timestamp<=p.lastAt)continue;
   if(s.timestamp-p.lastAt>60){a.open=null;a.incomplete++;send({stage:'INCOMPLETE',arm:k,bar:p.bar,reason:'QUOTE_GAP'});continue;}
   p.lastAt=s.timestamp;
   const z=reviewPaperTick(p.plan,s,p.costs);
   if(z.status==='PENDING_FUTURE_QUOTES')continue;
   a.open=null;
   if(z.status!=='PAPER_SCORED'){a.incomplete++;send({stage:'INCOMPLETE',arm:k,bar:p.bar,reason:z.status});continue;}
   a.trades++;a.netR+=z.netR;send({stage:'SCORED',arm:k,bar:p.bar,netR:z.netR,exit:z.exitType});
  }
  const win=Math.floor(s.timestamp/3600)*3600;
  if(lastWindow!==null&&win<=lastWindow||s.timestamp-win>10)return;
  const h=new Date(win*1000),hour=h.getUTCHours(),day=h.toISOString().slice(0,10);
  if(hour<8||hour>15||[0,6].includes(h.getUTCDay()))return;
  if(s.candlesH1?.at(-1)?.time!==win-3600||s.candlesM5?.at(-1)?.time!==win-300)return;
  const challenger=selection(s),spread=s.ask-s.bid;
  if(!num(challenger.atr)||challenger.atr<=0||spread>.25*challenger.atr||spread>2.5)return;
  lastWindow=win;windows++;
  const ctx=contextProvider()||{}, strict=baseline(s,now,ctx)??{};
  const blocked=['WAIT_AFTER_OFFICIAL_FOMC_STATEMENT','WAIT_FOR_SCHEDULED_MACRO_RISK_WINDOW'].includes(strict.reason);
  const prior=strict.decision==='PAPER_LONG'?'LONG':strict.decision==='PAPER_SHORT'?'SHORT':'WAIT';
  const sides={prior:blocked?'WAIT':prior,hourly:blocked?'WAIT':challenger.side};
  send({stage:'WINDOW',bar:win,sides,priorReason:strict.reason??null,hourlyReason:blocked?strict.reason:challenger.reason});
  for(const k of NAMES){
   const a=arms[k],side=sides[k];if(a.day===day||a.open||!['LONG','SHORT'].includes(side))continue;
   const long=side==='LONG',entry=long?s.ask:s.bid,d=Math.max(1.5*challenger.atr,4*spread),dir=long?1:-1;
   a.day=day;a.open={lastAt:s.timestamp,bar:win,
    plan:{symbol:s.symbol,asOf:s.timestamp,decision:long?'PAPER_LONG':'PAPER_SHORT',
     paper:{entry,stop:entry-dir*d,target:entry+dir*1.5*d,riskDistance:d,expiresAt:s.timestamp+21600}},
    costs:{commissionPerUnit:.05*d,slippagePerSide:.1*spread}};
   send({stage:'OPEN_PAPER',arm:k,bar:win,side});
  }
 }
 return {observe,report:()=>({version:'GOLD_H1_RECLAIM_V1',windows,executionAllowed:false,comparison:'COMMON_H1_WINDOWS_AND_PAPER_COSTS',costsAssumed:true,arms:Object.fromEntries(NAMES.map(k=>[k,{trades:arms[k].trades,incomplete:arms[k].incomplete,netR:arms[k].trades?arms[k].netR:null,pending:!!arms[k].open}]))})};
}
