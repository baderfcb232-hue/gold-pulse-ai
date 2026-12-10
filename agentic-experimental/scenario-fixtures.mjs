export const t=1796940010;
const frames={M5:300,M15:900,H1:3600,H4:14400};
export const make=({short=false,hold=true}={})=>{
 const p=short?-1:1;
 const s={symbol:'XAUUSD',accountType:'DEMO',environment:'EXPERIMENTAL_NABD_AGENTIC',
  executionEnabled:false,multiTimeframeVerified:true,timestamp:t,receivedAt:t};
 for(const [tf,seconds] of Object.entries(frames)){
  const end=Math.floor(t/seconds)*seconds;
  s['candles'+tf]=Array.from({length:240},(_,i)=>{
   const v=1000+p*i*.2;
   return {time:end-(240-i)*seconds,open:v,high:v+.2,low:v-.2,close:v};
  });
 }
 const q=s.candlesM5;
 const side=short?'low':'high';
 const level=q[237][side];
 const c=level+p*.2;
 q[238]={...q[238],open:c,close:c,low:c-.05,high:c+.05};
 q[239]={...q[239],open:c,close:c,low:short?c-.05:level,high:short?level:c+.05};
 if(!hold)q[239]={...q[239],low:short?c-.05:level-2,high:short?level+2:c+.05};
 const mid=c+p*.01;
 return {...s,bid:mid-.01,ask:mid+.01};
};
