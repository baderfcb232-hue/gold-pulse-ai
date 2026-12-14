// NABD XAUUSD research only. No order I/O or model-provider calls.
// Epoch seconds encode MT5 wall time (offset=0); no inferred London/NY timezone.
import {minimumOnly} from './gold-research-size.mjs';
import {parseExport} from './chart-replay.mjs';
import {setup as legacySetup,decision as legacyDecision,fit,path as legacyPath} from './desk-v11.mjs';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const DAY=86400, HOUR=3600;
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
import {standard,positionRisk,morning,quality,openingFeatures} from './gold-open-policy.mjs';
const clamp=x=>Math.max(-2,Math.min(2,x));
const strength=x=>x>.2?1:x<-.2?-1:0;
const round=x=>Number(x.toFixed(4));
const score=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const range=a=>Math.max(...a.map(b=>b.high))-Math.min(...a.map(b=>b.low));
const eligible=(now,stamp)=>stamp<now&&stamp>=now-180*DAY;
export const windows={full:[Date.UTC(2025,1,1)/1000,Date.UTC(2026,10,24)/1000],dev:[Date.UTC(2025,1,1)/1000,Date.UTC(2026,4,24)/1000],
 test:[Date.UTC(2026,4,24)/1000,Date.UTC(2026,10,24)/1000],forward:[Date.UTC(2026,11,14)/1000,Infinity]};
// A 2-hour study, evaluated at the next open. All levels are relative to the
// executable price. No benefit from adjusting a stop inside the trigger candle.
export function exitPath(rows,i,side,d,m=1,trail=true,target=2,protect=false){
 if(!Number.isFinite(target)||target<=0||![1,-1].includes(side)||!Number.isFinite(d)||d<=0||!Number.isFinite(m)||m<1)throw Error('PATH_INPUT');
 const start=rows[i],first=rows[i+1],buy=side===1;
 if(!first||!(start.spread>0))return null;
 const entry=first.open+(buy?m*start.spread:0);
 let stop=-1,mae=0;
 for(let k=1;k<=24;k++){
  const b=rows[i+k],p=rows[i+k-1];
  if(!b||b.time!==start.time+k*300||!(b.spread>0))return null;
  const s=buy?0:m*Math.max(b.spread,p.spread);
  const R=x=>side*(x+s-entry)/d;
  const worst=R(buy?b.low:b.high),best=R(buy?b.high:b.low);
  const fee=.05*m+.1*m*(start.spread+b.spread)/d;
  const hit=worst<=stop,fill=Math.min(stop,R(b.open));
  mae=Math.min(mae,(hit?fill:worst)-fee);
  if(hit||best>=target||k===24){
   const r=(hit?fill:best>=target?target:R(b.close))-fee;
   return {r,mae:Math.min(mae,r),exit:i+k,why:hit?(stop===-1?'stop':'protected'):best>=target?'target':'time'};
  }
  // V16 optional floor. Active only on the next bar, with adverse
  // gaps still filled at the worse open. It cannot loosen a tighter stop.
  // A research policy receives just this completed bar, in signed R units.
  // It cannot move a stop backwards or act before the stop/target check.
  if(typeof protect==='function'){
   const next=protect({stop,open:R(b.open),worst,best,close:R(b.close)});
   if(!Number.isFinite(next)||next < -1||next>=target)throw Error('INVALID_NEXT_STOP');
   stop=Math.max(stop,next);
  }else if(protect&&best>=1)stop=Math.max(stop,.5);
  if(trail&&best>=1.5)stop=Math.max(stop,best-1);
 }
 return null;
}
// Clock-specific normalization. Each observation is compared only with earlier
// days in the same MT5 slot. The opening half hour may follow a weekend gap.
export function makeClock({byOpen=false}={}){
 const history=new Map(),daily=[];
 let prevDay=-1;
 let last=0;
 return function observe(rows,i){
  const bar=rows[i],t=bar.time+300,h=t%DAY;
  if(t<=last)throw Error('NON_MONOTONIC');
  last=t;
  const day=bar.time-bar.time%DAY;
  if(prevDay!==day){
   prevDay=day;
   let k=i-1;
   while(k>=0&&rows[k].time>=day)k--;
   if(k>=0)daily.push({session:day,prev:rows[k].close,start:rows[k+1].time,
    gap:rows[k+1].time-rows[k].time});
  }
  if(i<6||!daily.length)return null;
  if(byOpen){
   const session=daily.at(-1);
   if(t!==session.start+1800||session.gap<2100||session.start-day>3600)return null;
  }else if(h%HOUR!==1800||h<5400||h>18.5*HOUR)return null;
  const slot=byOpen?0:h;
  const prior=daily.at(-1).prev,block=rows.slice(i-5,i+1);
  if(block[0].time!==t-1800||!(bar.spread>0))return null;
  const impulse=bar.close-block[0].open;
  const width=range(block),vol=mean(block.map(b=>b.high-b.low));
  if(!(width>0&&vol>0))return null;
  const old=(history.get(slot)||[]).filter(b=>b.t>=t-90*DAY).slice(-39);
  history.set(slot,[...old,{t,width,vol,spread:bar.spread}]);
  if(old.length<20||daily.length<21)return null;
  const {d,relative,spreadRef,trend5,trend20}=openingFeatures({close:bar.close,vol,spread:bar.spread,prev5:daily.at(-5).prev,prev20:daily.at(-20).prev,old});
  const momentum=strength(impulse/d),opening=byOpen||h===5400;
  const follow=trend5===trend20&&trend5===momentum?trend5:0;
  const pullback=trend5===trend20&&momentum===-trend5?trend5:0;
  const location=2*(bar.close-Math.min(...block.map(b=>b.low)))/width-1;
  const spread=bar.spread;
  const x=[1,impulse/d,(bar.close-prior)/(d*3),location,relative-1,
   trend5,trend20,follow,pullback,+opening,spread/d*10,
   Math.sin(h/DAY*2*Math.PI),Math.cos(h/DAY*2*Math.PI),momentum*(relative-1),
   momentum*Number(opening),trend5*Number(opening)].map(clamp);
  return {t,h,d,x,spread,spreadRef,relative,
    byOpen,opening,trend5,trend20,momentum,follow,pullback};
 };
}
// Average a pooled ridge fit with a partially pooled time-of-day forecast.
// Both outcomes and both coefficients are estimated independently per side.
export function train(samples,midnight){
 const past=samples.filter(s=>eligible(midnight,s.end)),slots=new Map();
 for(const z of past){
  const c=slots.get(z.h)||{n:0,1:0,[-1]:0};
  c.n++;c[1]+=clamp(z[1]);c[-1]+=clamp(z[-1]);slots.set(z.h,c);
 }
 return {1:fit(past,midnight,1),[-1]:fit(past,midnight,-1),slots,n:past.length,midnight};
}
export function assess(q,model,m=1){
 const wait=reason=>({side:0,reason,executionAllowed:false});
 const gate=quality(q,m);
 if(gate!=='OK')return wait(gate);
 const slot=model?.slots?.get(q.h);
 if(!model?.[1]||!model[-1]||model.midnight!==q.t-q.h||!slot||slot.n<20)return wait('WARMUP');
 const pair=[1,-1].map(s=>(score(q.x,model[s])+slot[s]/(slot.n+40))/2);
 if(!pair.every(Number.isFinite))return wait('INVALID_MODEL');
 const side=pair[0]>pair[1]?1:-1;
 const enough=Math.max(...pair)>.05&&Math.abs(pair[0]-pair[1])>.1;
 const confirmed=q.follow===side||q.pullback===side;
 return {side:enough&&confirmed?side:0,forecast:enough?side:0,
  reason:!enough?'LOW_EDGE':!confirmed?'TREND_CONFLICT':q.follow?'CONTINUATION':'PULLBACK',
  longR:pair[0],shortR:pair[1],slotDays:slot.n,executionAllowed:false};
}

// Primary pre-comparison candidate is openTrend. Challenger uses a trailing
// conditional mean across aligned mornings, independently of the hourly fit.
export const strategies=['v11','matched','pool','v12','follow','pullback','openTrend','openModel',
 'openAdaptive','openNarrow','openDelayed','openFixed','session30'];
export function study(rows,m=1,fill=m){
 if(![m,fill].every(v=>Number.isFinite(v)&&v>=1))throw Error('INVALID_COST');
 const clock=makeClock(),session=makeClock({byOpen:true}),tape=Object.fromEntries(strategies.map(k=>[k,[]]));
 const mornings=[];
 let samples=[],v11=[],matched=[],day=-1,old,aligned,model,counts={};
 const count=k=>counts[k]=(counts[k]||0)+1;
 for(let i=6;i<rows.length;i++){
  const q=clock(rows,i),opening=session(rows,i),legacy=legacySetup(rows,i,'XAUUSD',m);
  if(!q&&!legacy&&!opening)continue;
  const t=rows[i].time+300,midnight=t-t%DAY;
  if(day!==midnight){
   day=midnight;
   const keep=z=>eligible(day,z.end)||z.end>=day;
   v11=v11.filter(keep);matched=matched.filter(keep);samples=samples.filter(keep);
   const ridge=a=>({1:fit(a,day,1),[-1]:fit(a,day,-1)});
   old=ridge(v11);aligned=ridge(matched);model=train(samples,day);
  }
  function add(k,dir,d,why,original=false){
   if(!dir)return;
   const delay=k==='openDelayed'?1:0;
   const intact=!delay||rows[i+1]?.time===t;
   const result=original?legacyPath(rows,i,dir,d,'trail',fill):
    intact?exitPath(rows,i+delay,dir,d,fill,k!=='openFixed'):null;
   const hold=original?4*HOUR:2*HOUR+delay*300;
   tape[k].push({t,dir,d,spread:rows[i].spread,fill,why,hold,
     end:result?rows[result.exit].time+300:t+hold,result});
  }
  if(opening)add('session30',morning(opening,[],m).side,opening.d,'anchored');
  if(legacy){
   const tag=legacy.session?'session':legacy.follow?'trend':'fade';
   add('v11',legacyDecision(legacy,old).signal.consensus,legacy.d,tag,true);
   add('matched',legacyDecision(legacy,aligned).signal.consensus,legacy.d,tag,true);
   for(const [arr,mode] of [[v11,'managed'],[matched,'trail']]){
    const z={x:legacy.x,end:t+4*HOUR};
    for(const s of [1,-1])z[s]=legacyPath(rows,i,s,legacy.d,mode,m)?.r;
    if(Number.isFinite(z[1])&&Number.isFinite(z[-1]))arr.push(z);
   }
  }
  if(!q)continue;
  const a=assess(q,model,m);count(a.reason);
  if(quality(q,m)!=='OK')continue;
  add('pool',a.forecast,q.d,'forecast');
  add('v12',a.side,q.d,a.reason);
  add('follow',q.follow,q.d,'follow');
  add('pullback',q.pullback,q.d,'pullback');
  if(q.opening){
   const op=morning(q,mornings,m);
   add('openTrend',op.side,q.d,'opening');
   add('openAdaptive',op.filteredSide,q.d,op.reason);
   add('openDelayed',op.side,q.d,'delayed');
   add('openFixed',op.side,q.d,'fixed');
   const narrow=Math.ceil(q.d*50)/100;
   if(quality({...q,d:narrow},m)==='OK')add('openNarrow',op.side,narrow,'narrow');
   if(op.side){
    const a=exitPath(rows,i,op.side,q.d,m),b=exitPath(rows,i,-op.side,q.d,m);
    if(a&&b)mornings.push({end:t+2*HOUR,withTrend:a.r,againstTrend:b.r});
   }
   add('openModel',a.side,q.d,a.reason);
  }
  const label={x:q.x,end:t+2*HOUR,h:q.h};
  for(const s of [1,-1])label[s]=exitPath(rows,i,s,q.d,m)?.r;
  if(Number.isFinite(label[1])&&Number.isFinite(label[-1]))samples.push(label);
 }
 return {tape,counts};
}
export function account(tape,start,end,contract=standard,initialBalance=2000,{capInitial=false,oneIntraday=false,secondAfterWin=false,allowReentry=null,minimumLotOnly=false,dailyLossFraction=.02}={}){
 if(!Number.isFinite(dailyLossFraction)||dailyLossFraction<=0||dailyLossFraction>=1)
  throw Error('INVALID_DAILY_LIMIT');
 if(!Number.isFinite(initialBalance)||initialBalance<=0)throw Error('INVALID_INITIAL_BALANCE');
 let equity=initialBalance,peak=initialBalance,dd=0,until=0,date=-1,opened=initialBalance,count=0,missing=0,skipped=0;
 let intradayCount=0,priorWon=false,unresolved=false;
 let exceptions=0;
 const accepted=[],monthly={};
 for(const z of tape){
  if(z.t<start||z.t+z.hold>end||z.t<until)continue;
  const day=Math.floor(z.t/DAY);
  if(day!==date){date=day;opened=equity;count=0;intradayCount=0;priorWon=false;unresolved=false;}
  const remaining=equity-(1-dailyLossFraction)*opened;
  if(count>=8||remaining<=0)continue;
  // z.t >= until here, so the previous trade's result is already known.
  const intraday=z.source==='INTRADAY';
  if(intraday&&intradayCount>0&&(oneIntraday||
      (secondAfterWin&&(!priorWon||intradayCount>=2))))continue;
  // Restrict the callback to facts known before the new trade. A missing
  // outcome cannot be treated as a loss or as permission to try again.
  if(allowReentry&&intraday&&intradayCount>0&&(unresolved||
      !allowReentry({intradayCount,priorWon,why:z.why})))continue;
  const sizingBalance=capInitial?Math.min(initialBalance,equity):equity;
  const regular=positionRisk(sizingBalance,z.d,z.spread,z.fill,contract);
  const risk=regular||(!minimumLotOnly?0:minimumOnly(
   sizingBalance,z.d,z.spread,z.fill,contract,remaining));
  // Reserve normal stop costs against the same daily budget as minimum lots.
  // Preserve the older reference ledgers when the exception is disabled.
  if(minimumLotOnly&&regular&&regular*(1+.05*z.fill+.2*z.fill*z.spread/z.d)>remaining)continue;
  if(!risk){skipped++;continue;}
  until=z.end;
  if(!z.result){
   missing++;
   if((secondAfterWin||allowReentry)&&intraday){intradayCount++;priorWon=false;unresolved=true;}
   continue;
  }
  if(!regular)exceptions++;
  const delta=risk*z.result.r;
  if(intraday){intradayCount++;priorWon=delta>0;}
  dd=Math.max(dd,1-(equity+risk*z.result.mae)/peak);
  const period=new Date(1000*z.t).toISOString().slice(0,7);
  const change=delta/equity;
  equity+=delta;peak=Math.max(peak,equity);count++;
  monthly[period]=(monthly[period]||0)+delta;
  accepted.push({t:z.t,dir:z.dir,why:z.why,exit:z.result.why,delta,change});
 }
 function totals(a){
  const pos=a.filter(b=>b.delta>0),neg=a.filter(b=>b.delta<0);
  const sum=b=>b.reduce((s,z)=>s+z.delta,0),loss=-sum(neg);
  return {n:a.length,wins:pos.length,win:a.length?round(100*pos.length/a.length):null,
   pf:loss?round(sum(pos)/loss):null,usd:round(sum(a))};
 }
 const summary={...totals(accepted),pct:round(100*(equity/initialBalance-1)),dd:round(100*dd),missing,skipped,
  long:totals(accepted.filter(z=>z.dir===1)),short:totals(accepted.filter(z=>z.dir===-1)),
  monthly:Object.fromEntries(Object.entries(monthly).map(([k,v])=>[k,round(v)])),
  positiveMonths:Object.values(monthly).filter(v=>v>0).length,
  usdWithoutBestMonth:round(equity-initialBalance-Math.max(0,...Object.values(monthly)))};
 if(minimumLotOnly)summary.minimumLotEntries=exceptions;
 return {summary,accepted};
}
export function experiment(rows,phase,m=1,fill=m){
 if(!Object.hasOwn(windows,phase))throw Error('INVALID_PHASE');
 const [start,limit]=windows[phase],input=rows.filter(b=>b.time<limit);
 const end=input.at(-1)?.time+300;
 if(!(end>start))throw Error('NO_NEW_DATA');
 const {tape,counts}=study(input,m,fill),results={};
 for(const k of strategies)results[k]=Object.fromEntries([['continuous',null],['standard',standard]]
  .map(([tag,lot])=>[tag,account(tape[k],start,end,lot).summary]));
 return {phase,start,end,m,fill,counts,results,executionAllowed:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [file,phase='dev',m='1',fill=m]=process.argv.slice(2);
 const rows=parseExport(readFileSync(file,'utf8'),0);
 console.log(JSON.stringify(experiment(rows,phase,Number(m),Number(fill)),null,2));
}
