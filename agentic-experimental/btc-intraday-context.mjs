// BTC context from closed broker candles, not vendor volume or an entry rule.
const VERSION='BTC_INTRADAY_CONTEXT_V1';
const average=a=>a.reduce((sum,x)=>sum+x,0)/a.length;
const rnd=x=>Number(x.toPrecision(6));
function window(bars,n,step,at){
 if(!Array.isArray(bars)||bars.length<n)return null;
 const w=bars.slice(-n);
 if(w.some((b,i)=>!Number.isSafeInteger(b?.time)||b.time<=0||b.time%step||
   (i&&b.time-w[i-1].time!==step)))return null;
 const end=w.at(-1).time+step;
 return Number.isSafeInteger(at)&&end<=at&&at-end<step?w:null;
}
export function btcIntradayContext(s){
 if(s?.symbol!=='BTCUSD')return null;
 const at=s.timestamp, a=window(s.candlesM5,36,300,at), h=window(s.candlesH1,49,3600,at);
 let activity=null, volatility=null;
 if(a){
  const key=['realVolume','tickVolume'].find(k=>a.every(b=>Number.isSafeInteger(b[k])&&b[k]>0));
  if(key){
   const recent=average(a.slice(-6).map(b=>b[key])), prior=average(a.slice(0,-6).map(b=>b[key]));
   activity={source:key==='realVolume'?'BROKER_REPORTED_REAL_VOLUME':'BROKER_TICK_ACTIVITY_PROXY',
    recentBars:6,priorBars:30,ratio:rnd(recent/prior),asOf:a.at(-1).time+300};
  }
 }
 if(h&&h.every(b=>[b.close,b.high,b.low].every(p=>Number.isFinite(p)&&p>0)&&b.low<=b.close&&b.high>=b.close)){
  const returns=h.slice(1).map((b,i)=>Math.log(b.close)-Math.log(h[i].close));
  const rv=a=>Math.sqrt(a.reduce((sum,x)=>sum+x*x,0))*100;
  const recent=h.slice(-24),last=recent.at(-1),r=rv(returns.slice(-24)),p=rv(returns.slice(0,24));
  volatility={source:'CLOSED_BROKER_H1_ROLLING_NOT_SESSION_D1',barsPerWindow:24,latestPercent:rnd(r),previousPercent:rnd(p),
   rangePercent:rnd((Math.max(...recent.map(b=>b.high))-Math.min(...recent.map(b=>b.low)))/last.close*100),asOf:last.time+3600};
 }
 return {version:VERSION,activity,volatility,advisoryOnly:true,
  activityStatus:activity?'AVAILABLE':a?'NO_CONSISTENT_BROKER_VOLUME':'M5_WINDOW_UNAVAILABLE',
  volatilityStatus:volatility?'AVAILABLE':'H1_WINDOW_UNAVAILABLE'};
}
export function btcContextAudit(x){
 return x?{version:x.version,activity:x.activityStatus,activitySource:x.activity?.source??null,volatility:x.volatilityStatus}:null;
}
