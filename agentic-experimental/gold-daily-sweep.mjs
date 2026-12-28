// Native closed MT5 bid bars. Input has already passed the DEMO sensor.
// No positions, timestamps from later candles, outcomes or model scores.
const labels={
 H1_LEVEL:'حاجز الساعة أقرب من مسافة مخاطرة تقديرية واحدة',
 M15_STRUCTURE:'القمم والقيعان على ربع الساعة لا تتقدم معًا في اتجاه الفرصة',
 M5_REJECTION:'السعر اخترق الحد السابق ثم أغلق داخله مجددًا'
};
const top=a=>Math.max(...a.map(b=>b.h));
const bottom=a=>Math.min(...a.map(b=>b.l));
function windowOf(bars,n,seconds,end,d,contiguous=n){
 const a=bars?.slice(-n);
 if(a?.length!==n||a.at(-1).time+seconds!==Math.floor(end/seconds)*seconds)return null;
 for(const [i,b] of a.entries()){
  if(!Number.isSafeInteger(b.time)||b.time%seconds||b.time<end-8*86400||
     (i&&(a[i-1].time>=b.time||(i>n-contiguous&&b.time-a[i-1].time!==seconds)))||
     ![b.low,b.high,b.close].every(Number.isFinite)||b.low<=0||b.low>b.close||b.close>b.high)return null;
 }
 return a.map(b=>({t:b.time,h:d*(d>0?b.high:b.low),l:d*(d>0?b.low:b.high),c:d*b.close}));
}
function beforeEntry(s,features,chart){
 const wait=(reason,summaryAr)=>({verdict:'WAIT',reason,warnings:[],summaryAr});
 if(chart?.blocker)return wait(chart.blocker,'شروط نبض الأساسية لم تكتمل.');
 const side=chart?.route?chart.route.choice?.side:chart?.short;
 const d=side==='UP'?1:side==='DOWN'?-1:0;
 if(!d||!chart||chart.blocker!==null)return wait('NO_SETUP','بانتظار فرصة محددة الاتجاه.');
 const end=s.candlesM5?.at(-1)?.time+300;
 const atr=features?.H1?.atr14,q=features?.M15?.atr14;
 if(!Number.isSafeInteger(end)||!Number.isSafeInteger(s.timestamp)||end>s.timestamp||
    s.timestamp>=end+300||![atr,q].every(x=>Number.isFinite(x)&&x>0))
   return wait('INPUT','التوقيت أو قياس التذبذب غير صالح.');
 const h=windowOf(s.candlesH1,48,3600,end,d,1);
 // The oldest M15 contributes to the risk estimate only. Compare two contiguous groups of four.
 const m=windowOf(s.candlesM15,9,900,end,d,8);
 const b=windowOf(s.candlesM5,15,300,end,d);
 if(!h||!m||!b)return wait(!h?'H1_GAP':!m?'M15_GAP':'M5_GAP','سجل الشموع المغلقة غير مكتمل.');
 const z=b.at(-1).c;
 const risk=Math.max(1.5*atr,z-bottom(m.slice(0,-1))+.25*q);
 let nearest=Infinity;
 // A pivot needs two closed bars on either side, and no later close through it.
 for(let i=2;i<h.length-2;i++){
  const edge=h[i].h;
  if(edge<=z||h[i+2].t-h[i-2].t!==14400||
     h.slice(i-2,i+3).some((x,k)=>k!==2&&x.h>=edge)||
     h.slice(i+1).some(x=>x.c>edge))continue;
  nearest=Math.min(nearest,edge);
 }
 const room=nearest===Infinity?null:(nearest-z)/risk;
 const last=m.slice(-4),prev=m.slice(-8,-4);
 const weak=top(last)<=top(prev)||bottom(last)<=bottom(prev);
 const prior=top(b.slice(0,-3));
 const rejection=top(b.slice(-3))>prior&&z<=prior-.1*atr;
 const warnings=[room!==null&&room<1&&'H1_LEVEL',weak&&'M15_STRUCTURE',rejection&&'M5_REJECTION'].filter(Boolean);
 const pass=warnings.length<2;
 return {verdict:pass?'PASS':'WAIT',reason:pass?'CHART_READY':'CHART_CONFLICT',warnings,
  roomR:room===null?null:Number(room.toFixed(4)),
  summaryAr:[pass?'اجتازت المراجعة الفنية':'انتظار',...warnings.map(x=>labels[x])].join(' • ')};
}

function snapshotMetrics(v,side,route){
 const top=a=>Math.max(...a.map(b=>b.high)),bottom=a=>Math.min(...a.map(b=>b.low));

 const {M5:m,M15:f,H1:h,H4:g}=v.technical,a=v.bars,z=a.at(-1),d=side==='UP'?1:-1;
 const pa=v.windows.M15.slice(-21,-1),m15=v.windows.M15.at(-1);
 const prior=v.windows.M15.slice(-9,-1);
 const structural=d===1?bottom(prior)-.25*f.atr14:top(prior)+.25*f.atr14;
 const size=Math.abs(h.ema8-h.ema21)/h.atr14;
 const hi=top(pa),lo=bottom(pa);
 const demand=[lo,lo+.25*f.atr14],supply=[hi-.25*f.atr14,hi];
 const flow=a.slice(-13),move=Math.abs(z.close-flow[0].close);
 const path=flow.slice(1).reduce((s,x,i)=>s+Math.abs(x.close-flow[i].close),0);
 const er=path?move/path:0;
 const shock=z.high-z.low>=2.5*m.atr14;
 const regime=shock?'SPIKE':size<.25?'RANGE':d*(h.ema8-h.ema21)>0?'TREND':'CONFLICT';
 const bos=d===1?m15.close>hi:m15.close<lo;
 const change=d===1?m15.close<lo:m15.close>hi;
 let sweep=false,gap=false,rejected=false;
 for(let j=a.length-3;j<a.length;j++){
  const b=a[j],zone=a.slice(j-12,j),ll=bottom(zone),hh=top(zone),prev=a[j-2];
  if(d===1?b.low<ll&&b.close>ll:b.high>hh&&b.close<hh)sweep=true;
  if(d===1?b.high>hh&&b.close<=hh:b.low<ll&&b.close>=ll)rejected=true;
  if(d===1?b.low>prev.high&&bottom(a.slice(j))>prev.high:b.high<prev.low&&top(a.slice(j))<prev.low)gap=true;
 }
 const higher=d*(g.ema8-g.ema21)>.25*g.atr14;
 const closeLocation=(d===1?z.close-z.low:z.high-z.close)/Math.max(.00001,z.high-z.low);
 const weak=closeLocation<.65;
 const nearWall=d===1?z.close>=supply[0]&&z.close<=hi:z.close<=demand[1]&&z.close>=lo;
 const quality=regime==='TREND'&&!change&&!nearWall&&!rejected&&!weak&&(sweep||gap||bos||route==='RETEST');
 return {route,d,atr:h.atr14,regime,sweep,gap,bos,change,nearWall,rejected,structural,supply,demand,weak,er,higher,quality,
    align:[f,h,g].every(x=>x.emaDirection===side),news:'UNKNOWN',depth:'UNKNOWN'};
}

function entryGate(rows,i,signalTime,atrH1,source='mid'){
 const bad=(reason)=>({allow:false,reason});
 if(!Number.isInteger(i)||i<11||i>=rows.length||!['mid','broker'].includes(source))return bad('INPUT');
 if(!Number.isFinite(atrH1)||atrH1<=0||!Number.isSafeInteger(signalTime))return bad('FEATURE');
 let hi=-Infinity,lo=Infinity,burst;
 for(let k=i-11;k<=i;k++){
  const q=rows[k];
  if(!q||q.time!==signalTime-300*(i-k+1))return bad('GAP');
  if(![q.high,q.low].every(Number.isFinite)||q.high<q.low||q.low<=0)return bad('PRICES');
  const half=source==='broker'?q.spread/2:0;
  if(!Number.isFinite(half)||(source==='broker'&&half<=0))return bad('SPREAD');
  const h=q.high-half,l=q.low-half;
  hi=Math.max(hi,h);lo=Math.min(lo,l);burst=h-l;
 }
 const swing=(hi-lo)/atrH1,shock=burst/atrH1;
 const reason=swing>1.5?'HOUR_RANGE':shock>.65?'LAST_RANGE':'PASS';
 return {allow:reason==='PASS',reason,swing,shock};
}
// Final veto on TREND setups only.
function keepSetup(s) {
 if (!s || !['TREND','PULLBACK','RETEST','BAND_REENTRY'].includes(s.route)) return false;
 return s.route!=='TREND'||s.sweep===true;
}

// Same closed-bar vetoes as Daily Lab. Native bid bars need no mid-to-bid conversion.
// Daily context and stop management belong to the paired DEMO executor.
export const goldPolicy='SWEEP_DAILY_126';
export function dailySweep(s,f,setup,entry){
 const reject=reason=>({allow:false,reason});
 if(!s||!setup||!['UP','DOWN'].includes(setup.side)||!Number.isFinite(entry)||entry<=0)
   return reject('INVALID_INPUT');
 const gate=beforeEntry(s,f,{blocker:null,route:{choice:setup}});
 if(gate.verdict!=='PASS')return reject(gate.reason);
 if(!windowOf(s.candlesM15,21,900,s.candlesM5.at(-1).time+300,1,1))
   return reject('M15_HISTORY');
 const v={technical:f,windows:{M15:s.candlesM15},bars:s.candlesM5};
 const m=snapshotMetrics(v,setup.side,setup.name);
 if(!m.align||!m.quality)return reject('SETUP_QUALITY');
 if(!keepSetup(m))return reject('SWEEP_REQUIRED');
 const range=entryGate(v.bars,v.bars.length-1,v.bars.at(-1).time+300,m.atr);
 if(!range.allow)return reject(range.reason);
 const dist=Math.max(1.5*m.atr,m.d*(entry-m.structural));
 if(!Number.isFinite(dist)||dist<=0||dist>3*m.atr)return reject('STOP_RANGE');
 return {allow:true,dist};
}
