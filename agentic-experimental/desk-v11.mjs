// Offline research only. Times are MT5 server wall-clock seconds, parsed with offset 0.
import {parseExport} from './chart-replay.mjs';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const day=86400, horizon=48;
const clip=x=>Math.min(3,Math.max(-3,x));
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
const markets=['XAUUSD','BTCUSD'];
export function setup(rows,i,symbol,multiplier=1){
 if(!markets.includes(symbol)||!Number.isFinite(multiplier)||multiplier<1)throw Error('parameters');
 const bar=rows[i],t=bar.time+300,hour=t%day/3600;
 if(i<576||t%3600!==1800||hour<1.5||hour>18.5||!bar.spread)return null;
 const gold=symbol==='XAUUSD',session=gold&&hour===1.5;
 const a=rows.slice(i-47,i+1),last=a.slice(-6);
 if(t-last[0].time!==1800||(!session&&t-a[0].time>5*3600))return null;
 const vol=mean(a.map(b=>b.high-b.low)),d=vol*5,s=bar.spread*multiplier;
 if(!(d>0)||s/d>.08||s>(gold?2.5:80))return null;
 const c=bar.close,ret=n=>(c-rows[i-n].close)/d;
 const high=Math.max(...a.map(b=>b.high)),low=Math.min(...a.map(b=>b.low));
 const impulse=ret(6),swing=ret(48),drift=ret(288),long=ret(576);
 const position=(c-low)/(high-low);
 const rv=mean(last.map(b=>b.high-b.low))/vol;
 if(rv>2.5)return null;
 const trend=Math.sign(drift);
 const follow=trend*long>0&&trend*swing>.4&&trend*impulse>0&&Math.abs(impulse)<1.2?trend:0;
 const fade=position>.8&&swing>1&&impulse<0?-1:position<.2&&swing< -1&&impulse>0?1:0;
 const x=[1,impulse,swing,drift/3,long/4,2*position-1,rv-1,s/d*10,
  Math.sin(hour*Math.PI/12),Math.cos(hour*Math.PI/12),+session,follow,fade,
  impulse*(rv-1),swing*(rv-1),Math.sign(drift)*swing].map(clip);
 return {t,x,d,follow,fade,session:session?1:0,up:session&&drift>0&&long>0?1:0,spread:s};
}
// Stop is evaluated before target within an ambiguous bar. A new trail only
// applies to subsequent bars. Both the fixed and managed arms use the same risk.
export function path(rows,i,sign,d,mode='managed',m=1){
 if(![1,-1].includes(sign)||!(d>0)||!['fixed','managed','trail'].includes(mode)||!Number.isFinite(m)||m<1)throw Error('path');
 const t=rows[i].time,spread=rows[i].spread*m;
 if(!rows[i+1]||!spread)return null;
 const buy=sign===1,entry=rows[i+1].open+(buy?spread:0);
 let stop=-1,left=1,net=-.05*m-.1*spread/d,partial=false,mae=0;
 for(let j=i+1;j<=i+horizon;j++){
  const b=rows[j];
  if(!b||b.time!==t+300*(j-i)||!(b.spread>0))return null;
  const ask=buy?0:m*Math.max(b.spread,rows[j-1].spread);
  const R=p=>sign*(p+ask-entry)/d;
  const worst=R(buy?b.low:b.high),best=R(buy?b.high:b.low);
  const fee=.1*m*b.spread/d;
  const hit=worst<=stop,fill=Math.min(stop,R(b.open));
  mae=Math.min(mae,net+left*((hit?fill:worst)-fee));
  if(hit)return {r:net+left*(fill-fee),exit:j,why:stop===-1?'stop':'protected',partial,mae};
  if(mode==='managed'&&!partial&&best>=1){
   net+=.5*(1-fee);left=.5;partial=true;stop=0;
  }
  if(best>=3)return {r:net+left*(3-fee),exit:j,why:'target',partial,mae};
  if(j===i+horizon)return {r:net+left*(R(b.close)-fee),exit:j,why:'time',partial,mae};
  if(mode!=='fixed'&&best>=1.5)stop=Math.max(stop,best-1.25);
 }
}
// Ridge on completed, net-of-cost outcomes for each direction. Daily refit,
// prior 180 calendar days. No current-day labels or incomplete future paths.
export function fit(samples,now,side){
 const train=samples.filter(z=>z.end<now&&z.end>=now-180*day);
 if(train.length<500)return null;
 const n=train[0].x.length;
 const a=Array.from({length:n},(_,i)=>Array.from({length:n+1},(_,j)=>i===j?(i===0?1:100):0));
 for(const z of train)for(let i=0;i<n;i++){
  for(let j=0;j<n;j++)a[i][j]+=z.x[i]*z.x[j];
  a[i][n]+=z.x[i]*clip(z[side]);
 }
 for(let i=0;i<n;i++){
  const p=a[i][i];
  for(let k=i;k<=n;k++)a[i][k]/=p;
  for(let j=0;j<n;j++)if(j!==i){
   const f=a[j][i];
   for(let k=i;k<=n;k++)a[j][k]-=f*a[i][k];
  }
 }
 return a.map(row=>row[n]);
}
export function decision(q,model){
 const scores=model?.[1]&&model?.[-1]?[dot(q.x,model[1]),dot(q.x,model[-1])]:null;
 const best=scores&&Math.max(...scores)>.10&&Math.abs(scores[0]-scores[1])>.15?(scores[0]>scores[1]?1:-1):0;
 const votes=[q.session,q.follow,q.fade].filter(Boolean);
 const agrees=best&&votes.length&&votes.every(v=>v===best);
 return {scores,signal:{asia:q.session,asiaTrend:q.up,trend:q.follow,reversal:q.fade,model:best,
  consensus:agrees?best:0},reason:!scores?'WARMUP':!best?'INSUFFICIENT_EDGE':!agrees?'NO_CONFIRMATION':'CONFIRMED',
  executionAllowed:false};
}
const modes=['fixed','trail','managed'];
export function replay(rows,symbol,m=1,fillCost=m){
 let date=-1,model={},samples=[],decisions=0,missing=0;
 const trades=[];
 for(let i=576;i<rows.length-1;i++){
  const q=setup(rows,i,symbol,m);if(!q)continue;
  const midnight=q.t-q.t%day;
  if(midnight!==date){
   date=midnight;samples=samples.filter(z=>z.end>=date-180*day);
   model={1:fit(samples,date,1),[-1]:fit(samples,date,-1)};
  }
  const {signal}=decision(q,model);decisions++;
  const label={x:q.x,end:q.t+horizon*300};
  for(const side of [1,-1]){
   const out=path(rows,i,side,q.d,'managed',m);
   if(out)label[side]=out.r;
   for(const [name,dir] of Object.entries(signal))if(dir===side){
    for(const mode of modes){
     const result=mode==='managed'&&fillCost===m?out:path(rows,i,dir,q.d,mode,fillCost);
     trades.push({name,mode,dir,symbol,t:q.t,end:result?rows[result.exit].time+300:label.end,result});
    }
   }
  }
  if(Number.isFinite(label[1])&&Number.isFinite(label[-1]))samples.push(label);else missing++;
 }
 return {trades,decisions,missing};
}
const round=x=>Number(x.toFixed(3));
export function book(trades,start,end){
 let capital=2000,peak=capital,wins=0,n=0,loss=0,gain=0,dd=0,until=0,open=capital,date=-1,count=0,missing=0;
 const exits={},months={};let partial=0,buys=0;
 for(const {t,end:exit,result:r,dir,symbol} of trades){
  if(t<start||t>=end||t<until||t+14400>end)continue;
  const dayId=Math.floor(t/day);
  if(date!==dayId){open=capital;date=dayId;count=0;}
  if(count>=(symbol==='BTCUSD'?6:8)||capital<=open*.98)continue;
  until=exit;
  if(!r){missing++;continue;}
  const delta=capital*.004*r.r;
  dd=Math.max(dd,1-capital*(1+.004*r.mae)/peak);
  capital+=delta;peak=Math.max(peak,capital);count++;n++;
  if(delta>0){gain+=delta;wins++;}else loss-=delta;
  const month=new Date(t*1000).toISOString().slice(0,7);
  months[month]=(months[month]||0)+delta;
  exits[r.why]=(exits[r.why]||0)+1;partial+=+r.partial;buys+=+(dir===1);
 }
 return {n,buys,wins,win:n?round(100*wins/n):null,pf:loss?round(gain/loss):null,
  pct:round((capital/2000-1)*100),dd:round(dd*100),missing,partial,exits,
  monthlyUSD:Object.fromEntries(Object.entries(months).map(([k,v])=>[k,round(v)]))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [symbol,file,cost='1',phase='dev',fillCost=cost]=process.argv.slice(2);
 if(!['dev','test','forward'].includes(phase))throw Error('phase');
 const split=Date.UTC(2026,4,24)/1000;
 const freeze=Date.UTC(2026,11,14)/1000;
 const rows=parseExport(readFileSync(file,'utf8'),0).filter(b=>phase==='forward'||b.time<(phase==='dev'?split:Date.UTC(2026,10,24)/1000));
 const {trades,decisions,missing}=replay(rows,symbol,Number(cost),Number(fillCost));
 const start=phase==='dev'?Date.UTC(2025,1,1)/1000:phase==='forward'?freeze:split,end=rows.at(-1).time+300;
 if(end<=start)throw Error('NO_DATA_AFTER_START');
 const stats={};
 for(const name of ['asia','asiaTrend','trend','reversal','model','consensus'])for(const mode of modes){
  if(symbol==='BTCUSD'&&name.startsWith('asia'))continue;
  stats[name+'_'+mode]=book(trades.filter(r=>r.name===name&&r.mode===mode),start,end);
 }
 console.log(JSON.stringify({symbol,phase,cost,fillCost,decisions,missing,start,end,stats},null,2));
}
