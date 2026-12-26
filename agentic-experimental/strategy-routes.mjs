// One mechanical policy for chart, review timing and the independent demo gate.
// Experimental boundaries, frozen before replay. Eligibility never authorizes a trade.
export const ROUTED_POLICY='V11_STRATEGY_ROUTES';
export const routes=['RETEST','PULLBACK','BAND_REENTRY','TREND'];
const valid=Number.isFinite;
const frames=['M5','M15','H1','H4'];
function bands(bars){
 const c=bars.map(b=>b.close),mid=c.reduce((s,x)=>s+x,0)/20;
 const width=2*Math.sqrt(c.reduce((s,x)=>s+(x-mid)**2,0)/20);
 return {mid,low:mid-width,high:mid+width,width};
}
export function routeReview(bars,f,structure,spread,limit){
 const shared=[],checks=[],m=f?.M5;
 const ready=Array.isArray(bars)&&bars.length>=22&&m?.ema200Verified===true&&
  frames.every(k=>f[k]?.status==='INDICATORS_AVAILABLE'&&['UP','DOWN','FLAT'].includes(f[k].emaDirection))&&
  [m.ema200,m.lastClose,m.rsi14].every(valid)&&
  m.rsi14>=0&&m.rsi14<=100&&bars.at(-1).time===m.lastClosedBarStart&&
  bars.slice(-22).every((b,i,a)=>b&&Number.isSafeInteger(b.time)&&[b.open,b.high,b.low,b.close].every(valid)&&
    b.low>0&&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)&&(!i||b.time-a[i-1].time===300));
 if(!ready)shared.push('HISTORY_NOT_VERIFIED');
 if(!valid(m?.atr14)||m.atr14<=0)shared.push('ATR_MISSING');
 if(!valid(spread)||spread<=0||!valid(limit)||spread>limit||(m?.atr14>0&&spread>m.atr14*.25))shared.push('SPREAD_LIMIT');
 if(ready){
  const last=bars.at(-1),prev=bars.at(-2);
  const prior=bands(bars.slice(-21,-1)),current=bands(bars.slice(-20));
  const quiet=[f.M15.ema8,f.M15.ema21,f.M15.atr14].every(valid)&&f.M15.atr14>0&&
   Math.abs(f.M15.ema8-f.M15.ema21)<=.25*f.M15.atr14;
  const firstBreak=['UP_BREAK','DOWN_BREAK'].includes(structure);
  const failed=structure.startsWith('FAILED_')||structure==='BOTH_SIDES_REJECTED';
  for(const side of ['UP','DOWN']){
   const up=side==='UP',sign=up?1:-1,rsi=up?m.rsi14:100-m.rsi14;
   const withTrend=f.M15.emaDirection===side&&f.H1.emaDirection===side;
   const above=sign*(m.lastClose-m.ema200)>0;
   const impulse=sign*(last.close-last.open)>0;
   const reclaim=valid(m.ema8)&&valid(m.ema21)&&impulse&&sign*(last.close-m.ema8)>0&&
    (up?last.low<=m.ema21&&last.close>prev.high:last.high>=m.ema21&&last.close<prev.low);
   const reentry=prior.width>0&&current.width>0&&impulse&&
    (up?prev.close<prior.low&&last.close>current.low&&last.close<current.mid:
        prev.close>prior.high&&last.close<current.high&&last.close>current.mid);
   const add=(name,pattern,conditions,lo,hi)=>{
    const reasons=[];
    if(!pattern)reasons.push('PATTERN_ABSENT');
    for(const [key,value] of Object.entries(conditions))if(!value)reasons.push(key);
    if(rsi<lo||rsi>hi)reasons.push('RSI_UNFAVORABLE');
    checks.push({name,side,reasons});
   };
   const trend={M15_H1_CONFLICT:withTrend,EMA200_CONFLICT:above};
   add('RETEST',structure===side+'_RETEST',{...trend,M5_CONFLICT:m.emaDirection===side},52,78);
   add('PULLBACK',reclaim&&!firstBreak&&!failed&&!structure.endsWith('_RETEST'),trend,45,65);
   add('BAND_REENTRY',reentry&&!firstBreak&&!structure.endsWith('_RETEST')&&structure!=='BOTH_SIDES_REJECTED',
     {RANGE_UNVERIFIED:quiet&&(f.M15.emaDirection==='FLAT'||f.M15.emaDirection!==f.H1.emaDirection)},30,50);
   add('TREND',structure==='INSIDE_RANGE'&&impulse&&sign*(last.close-prev.close)>0,
     {...trend,M5_CONFLICT:m.emaDirection===side,H4_CONFLICT:f.H4.emaDirection===side},52,70);
  }
 }
 const candidates=checks.filter(c=>!c.reasons.length);
 const conflict=new Set(candidates.map(c=>c.side)).size>1;
 const selected=shared.length||conflict?null:candidates[0]??null;
 const blocker=shared[0]??(conflict?'ROUTE_CONFLICT':selected?null:
   ['UP_BREAK','DOWN_BREAK'].includes(structure)?'AWAIT_RETEST':'NO_CONFIRMED_SETUP');
 return {shared,checks,blocker,choice:selected?{name:selected.name,side:selected.side}:null};
}
