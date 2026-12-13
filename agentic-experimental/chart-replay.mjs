// Offline MT5 M5 export replay. No synthetic AI decisions or reconstructed fills.
// node chart-replay.mjs XAUUSD export.csv 2 2026-05-24 [costMultiplier]
// Arguments: fixed broker clock offset from UTC, chronological split, stress.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {calculateClosedCandleFeatures as features} from './market-features.mjs';
import {HybridScheduler} from './hybrid-scheduler.mjs';
import {frames,reviewChart,technicalBlock} from './chart-review.mjs';
const day=86400, iso=t=>new Date(t*1000).toISOString();
export function parseExport(text,offset) {
  if (!Number.isInteger(offset)||Math.abs(offset)>14) throw Error('OFFSET_REQUIRED');
  const [header,...lines]=text.trim().split(/\r?\n/);
  if (header!=='<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOL>\t<SPREAD>')
    throw Error('EXPECTED_MT5_TSV');
  let last=0;
  return lines.map(line=>{
    const [d,t,...values]=line.split('\t');
    const time=Date.parse(d.replaceAll('.','-')+'T'+t+'Z')/1000-offset*3600;
    const [open,high,low,close,tickVolume,,points]=values.map(Number);
    if (!Number.isSafeInteger(time)||time<=last||time%300||values.length!==7||
        ![open,high,low,close].every(x=>Number.isFinite(x)&&x>0)||
        high<Math.max(open,close)||low>Math.min(open,close)||
        !Number.isSafeInteger(points)||points<0) throw Error('INVALID_BAR '+d+' '+t);
    last=time;
    return {time,open,high,low,close,tickVolume,spread:points*.01};
  });
}
// Do not fill missing candles or inspect the still-forming higher frame.
export function closedFrames() {
  const windows={},out={};
  for (const tf of Object.keys(frames)) windows[tf]=[];
  return (rows,i)=>{
    const end=rows[i].time+300;
    for (const [tf,d] of Object.entries(frames)){
      if (end%d!==0) continue;
      const start=i+1-d/300;
      if (start<0 || rows[start].time!==end-d) continue;
      const chunk=rows.slice(start,i+1);
      const a=windows[tf];
      a.push({time:end-d,open:chunk[0].open,high:Math.max(...chunk.map(b=>b.high)),
        low:Math.min(...chunk.map(b=>b.low)),close:rows[i].close});
      if(a.length>240)a.shift();
      if(a.length>=200)out[tf]=features(a);
    }
    if(Object.entries(frames).some(([tf,d])=>!out[tf]||end-out[tf].lastClosedBarStart>=2*d||
       windows[tf].at(-1).time-windows[tf].at(-2).time!==d))return null;
    return {bars:windows.M5,technical:out,windows};
  };
}
export function simulate(rows,i,trend,atr,rr,multiplier=1){
  const buy=trend==='UP',sign=buy?1:-1,first=rows[i+1],spread=rows[i].spread*multiplier;
  if (!first||first.time!==rows[i].time+300||!spread) return {missing:true};
  const ref=first.open+(buy?spread:0),distance=1.5*atr;
  const sl=ref-sign*distance,tp=ref+sign*distance*rr;
  // Observe 12 subsequent M5 bars. The prior recorded spread proxies each
  // next open. A through-stop gap fills at the worse open; ties use SL first.
  for(let j=i+1;j<=i+12;j++){
    const q=rows[j],s=rows[j-1].spread*multiplier;
    if(!s||!q||!q.spread||q.time!==rows[i].time+(j-i)*300) return {missing:true};
    const ask=buy?0:Math.max(s,q.spread*multiplier);
    const stop=buy?q.low<=sl:q.high+ask>=sl;
    const target=buy?q.high>=tp:q.low+ask<=tp;
    if(!stop&&!target&&j!==i+12)continue;
    const price=stop?(buy?Math.min(q.open,sl):Math.max(q.open+s,sl)):target?tp:q.close+ask;
    const cost=.05*multiplier+.1*(spread+q.spread*multiplier)/distance;
    return {r:sign*(price-ref)/distance-cost,exit:j,why:stop?'SL':target?'TP':'TIME'};
  }
}
function paperBook() {
  return {equity:2000,peak:2000,wins:0,n:0,positive:0,negative:0,dd:0,missing:0,until:0,day:null,count:0,dayStart:2000};
}
function record(b,rows,i,trend,atr,symbol,cost) {
  if(i<b.until)return;
  const today=Math.floor((rows[i].time+300)/day);
  if(today!==b.day){b.day=today;b.dayStart=b.equity;b.count=0;}
  if(b.count>=(symbol==='BTCUSD'?6:8)||b.equity<=b.dayStart*.98)return;
  const r=simulate(rows,i,trend,atr,symbol==='BTCUSD'?3:2,cost);
  if(r.missing){b.missing++;b.until=i+12;return;}
  b.until=r.exit;b.count++;b.n++;
  const delta=b.equity*.004*r.r;
  if(delta>0){b.wins++;b.positive+=delta;}else b.negative-=delta;
  b.equity+=delta;b.peak=Math.max(b.peak,b.equity);b.dd=Math.max(b.dd,1-b.equity/b.peak);
}
const round=x=>Number(x.toFixed(3));
function results(b) {
  return {trades:b.n,missing:b.missing,wins:b.wins,winPct:b.n?round(100*b.wins/b.n):null,
    pf:b.negative?round(b.positive/b.negative):null,netPct:round(100*(b.equity/2000-1)),closedDrawdownPct:round(100*b.dd)};
}
export function compare(rows,symbol,split,cost=1) {
  if(!['BTCUSD','XAUUSD'].includes(symbol)||!Number.isSafeInteger(split)||!Number.isFinite(cost)||cost<1||
     !rows.length||split<=rows[0].time||split>=rows.at(-1).time) throw Error('INVALID_REPLAY_PARAMETERS');
  const update=closedFrames(),limit=symbol==='BTCUSD'?80:2.5;
  const timing=()=>new HybridScheduler({dailyLimit:60,perSymbolLimit:30,paced:true,opportunityPaced:true});
  const schedules={originalTiming:timing(),reviewTiming:timing()};
  const books=()=>({short:paperBook(),four:paperBook(),retestOrPullback:paperBook(),
    originalTiming:paperBook(),reviewTiming:paperBook()});
  const stats=()=>({originalTiming:{reviews:0,aligned:0},reviewTiming:{reviews:0,aligned:0}});
  const timingStats={early:stats(),late:stats()};
  const periods={early:books(),late:books()};
  let examined=0;
  for(let i=0;i<rows.length-12;i++){
    const view=update(rows,i);
    if(!view || rows[i].spread<=0 || (rows[i].time+300<split && rows[i+12].time+300>split))continue;
    const f=view.technical,spread=rows[i].spread*cost;
    const r=reviewChart(view.bars,f,spread,limit);
    if(r.structure==='M5_GAP')continue;
    examined++;
    const period=rows[i].time+300<split?'early':'late',book=periods[period];
    // Same single observation per close, budgets, inputs and technical checks.
    // No primary model outputs are reconstructed in either schedule.
    const now=rows[i].time+300;
    const recent={M5:view.bars.slice(-22),M15:view.windows.M15.slice(-2),
      H1:view.windows.H1.slice(-2),H4:view.windows.H4.slice(-2)};
    const quote={time:now,bid:rows[i].close,ask:rows[i].close+spread};
    for(const [key,scheduler] of Object.entries(schedules)){
      const decision=scheduler.consider({symbol,now,quote,bars:recent,chart:key==='reviewTiming'?r:undefined});
      if(!decision.callAI)continue;
      timingStats[period][key].reviews++;
      if(!r.blocker){
        timingStats[period][key].aligned++;
        record(book[key],rows,i,r.short,f.M5.atr14,symbol,cost);
      }
    }
    // Ablation: hold RSI, M5 EMA200, spread and exits fixed, remove only H1/H4 agreement.
    const shortFrames={...f,H1:f.M15,H4:f.M15};
    if(!technicalBlock(shortFrames,r.short,spread,limit))record(book.short,rows,i,r.short,f.M5.atr14,symbol,cost);
    if(!r.blocker)record(book.four,rows,i,r.short,f.M5.atr14,symbol,cost);
    if(r.priority)record(book.retestOrPullback,rows,i,r.short,f.M5.atr14,symbol,cost);
  }
  for(const b of Object.values(periods))for(const k of Object.keys(b))b[k]=results(b[k]);
  return {symbol,rows:rows.length,from:iso(rows[0].time),through:iso(rows.at(-1).time+300),split:iso(split),examined,cost,periods,timingStats,
    assumptions:'M5 Bid OHLC, 0.01 point, previous spread at entry, 0.1 spread slippage per side, 0.05R fees. Independent 2000 USD books, 0.4% theoretical risk, no lot rounding, one at a time, 60 min horizon. Incomplete paths excluded and counted. No AI, ticks or fills.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [symbol,path,offset,split,multiplier='1']=process.argv.slice(2);
  console.log(JSON.stringify({utcOffset:Number(offset),...compare(parseExport(readFileSync(path,'utf8'),Number(offset)),symbol,Date.parse(split+'T00:00:00Z')/1000,Number(multiplier))},null,2));
}
