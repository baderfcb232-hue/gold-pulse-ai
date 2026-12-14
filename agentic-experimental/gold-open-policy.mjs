// Shared research math. No order API and no model calls.
const DAY=86400;
const clamp=x=>Math.max(-2,Math.min(2,x));
const eligible=(now,stamp)=>stamp<now&&stamp>=now-180*DAY;
const median=a=>a.slice().sort((a,b)=>a-b)[Math.floor(a.length/2)];
const strength=x=>x>.2?1:x<-.2?-1:0;
export const standard={contract:100,step:.01,min:.01};
export function positionRisk(balance,d,spread,m=1,lot=standard){
 if(![balance,d,spread,m].every(x=>Number.isFinite(x)&&x>0)||m<1)throw Error('INVALID_RISK');
 if(lot===null)return balance*.004; // legacy comparison before costs
 if(![lot.contract,lot.step,lot.min].every(x=>Number.isFinite(x)&&x>0))throw Error('INVALID_CONTRACT');
 const riskUnit=d*(1+.05*m)+.2*m*spread; // reserve assumed friction, no guarantee on gaps
 const steps=Math.floor(balance*.004/(riskUnit*lot.contract*lot.step));
 if(steps*lot.step+1e-10<lot.min)return 0;
 return steps*lot.step*lot.contract*d;
}
export function quality(q,m=1){
 if(!q||!Number.isFinite(m)||m<1||!Number.isFinite(q.d)||q.d<=0||
     !Number.isFinite(q.relative)||!Number.isFinite(q.spread)||!Number.isFinite(q.spreadRef)||!(q.spread>0&&q.spreadRef>0))return 'INVALID';
 if(q.relative>2.5||q.relative<.4)return 'VOLATILITY';
 if(q.spread*m>Math.min(.08*q.d,2.5)||q.spread>2*q.spreadRef)return 'SPREAD';
 return 'OK';
}
export function morning(q,history,m=1){
 const wait=reason=>({side:0,reason,executionAllowed:false});
 if(!q?.opening||(!q.byOpen&&q.h!==5400))return wait('OUTSIDE_OPEN');
 const gate=quality(q,m);
 if(gate!=='OK')return wait(gate);
 if(![-1,1].includes(q.trend5)||q.trend5!==q.trend20)return wait('TREND_CONFLICT');
 const past=history.filter(z=>eligible(q.t-q.h,z.end));
 const n=past.length;
 const net=n>=20?past.reduce((s,z)=>s+clamp(z.withTrend),0)/(n+20):null;
 const reverse=n>=20?past.reduce((s,z)=>s+clamp(z.againstTrend),0)/(n+20):null;
 const supports=net!==null&&net>0&&net>reverse;
 return {side:q.trend5,filteredSide:supports?q.trend5:0,net,reverse,n,
  reason:n<20?'WARMUP':supports?'POSITIVE_CONTEXT':'WEAK_CONTEXT',executionAllowed:false};
}

export function openingFeatures({close,vol,spread,prev5,prev20,old}){
 if(old.length<20||![close,vol,spread,prev5,prev20].every(x=>Number.isFinite(x)&&x>0))return null;
 const ref=median(old.map(b=>b.vol)),relative=vol/ref;
 const d=Math.ceil(100*2*Math.max(vol,ref*.75))/100;
 return {d,relative,spread,spreadRef:median(old.map(b=>b.spread)),
  trend5:strength((close-prev5)/(d*4)),trend20:strength((close-prev20)/(d*8))};
}
