// Verified Demo input only. Persist a bounded summary per eligible morning.
// No trade intents, no model calls, no price series in public diagnostics.
import {createHash} from 'node:crypto';
import {morning,openingFeatures,positionRisk} from './gold-open-policy.mjs';
const VERSION='GOLD_OPEN_0130_M5_V12',DAY=86400;
const clockZone=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Europe/Helsinki'});
const positive=n=>Number.isFinite(n)&&n>0;
const hash=q=>createHash('sha256').update(JSON.stringify([q.brokerServer,q.accountLogin,q.brokerSymbol])).digest('hex');
const valid=(q,now)=>q?.environment==='EXPERIMENTAL_NABD_AGENTIC'&&q.executionEnabled===false&&q.accountType==='DEMO'&&
 q.multiTimeframeVerified===true&&q.symbol==='XAUUSD'&&/^XAUUSD([._-][a-z0-9]+)?$/i.test(q.brokerSymbol)&&
 /^JustMarkets.*demo/i.test(q.brokerServer)&&Number.isSafeInteger(q.accountLogin)&&q.accountLogin>0&&
 Number.isSafeInteger(q.timestamp)&&q.timestamp>0&&q.timestamp<=now&&now-q.timestamp<=5&&
 positive(q.bid)&&positive(q.ask)&&q.ask>q.bid&&positive(q.contractSize)&&positive(q.tickValue)&&positive(q.tickSize);
export function initialOpen(){
 return {version:VERSION,feed:null,last:0,slot:0,observations:[],status:'AWAITING_OPENING_WINDOW',
  equity:2000,closed:0,wins:0,gains:0,loss:0,invalidated:0,skipped:0,resets:0,paper:null};
}
export function openingWindow(t){
 const slot=t-t%300;
 return t-slot<=30&&slot%3600===1800&&clockZone.format(new Date(slot*1000))==='01:30';
}
// Only completed M5 bars before the first fresh observation. Find the last close
// before the daily maintenance gap or weekend, even when opening shifted an hour.
export function openingBlock(q,slot){
 const bars=q.candlesM5;
 if(!Array.isArray(bars)||bars.length<7||bars.length>240||bars.at(-1)?.time!==slot-300)return null;
 const last=bars.slice(-6);
 if(last.some((b,j)=>!b||b.time!==slot-1800+j*300||![b.close,b.open,b.high,b.low].every(positive)||
    b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)))return null;
 let prev=null,prevTime=null;
 for(let j=bars.length-6;j>0;j--){
  const start=bars[j].time;
  if(start<slot-5400)break;
  if(bars[j-1].time<=start-2100){prev=bars[j-1].close;prevTime=bars[j-1].time;break;}
 }
 const vol=last.reduce((v,b)=>v+(b.high-b.low),0)/6;
 return positive(prev)&&positive(vol)&&Number.isSafeInteger(prevTime)?{t:slot,prev,prevTime,vol,spread:q.ask-q.bid,close:last.at(-1).close}:null;
}
function invalidate(s,reason){
 s.invalidated++;s.status=reason;s.paper=null;
}
function mark(s,q){
 const p=s.paper,side=p.side,now=q.timestamp;
 if(now-p.last>60||now>p.until+30){invalidate(s,'OBSERVATION_GAP');return;}
 const r=side*((side===1?q.bid:q.ask)-p.entry)/p.d;
 const bucket=now-now%300;
 // Only completed sampling intervals move the protective stop.
 if(bucket>p.bucket){
  if(p.best>=1.5)p.stop=Math.max(p.stop,p.best-1);
  p.bucket=bucket;
 }
 p.best=Math.max(p.best,r);p.last=now;
 if(r>p.stop&&r<2&&now<p.until)return;
 const delta=p.risk*(Math.min(2,r)-.05-.1*(p.spread+q.ask-q.bid)/p.d);
 s.closed++;s.equity+=delta;
 if(delta>0){s.wins++;s.gains+=delta;}else s.loss-=delta;
 s.status='PAPER_CLOSED';s.paper=null;
}
export function observeOpen(state,q,now){
 if(state.version!==VERSION)throw Error('POLICY_MISMATCH');
 if(!valid(q,now)||q.timestamp<=state.last)return state;
 const id=hash(q);
 if(state.feed&&state.feed!==id)return state;
 if(!state.paper&&!openingWindow(q.timestamp))return state;
 const tick=q.timestamp,slot=tick-tick%300;
 const s=structuredClone(state);
 if(s.paper){
  s.last=tick;mark(s,q);
  if(s.paper||!openingWindow(tick)||s.slot===slot)return s;
 }
 if(s.slot===slot)return state;
 const block=openingBlock(q,slot);
 if(!block)return s.last===tick?s:state;
 const {close,prevTime,...daily}=block;
 s.last=tick;s.slot=slot;s.feed=id;
 // A missed weekday cannot be silently treated as a consecutive day.
 const previous=s.observations.at(-1)?.t;
 if(previous){
  // Previous close is a UTC evening. Associate it with the prior
  // observed broker date, also across holidays and seasonal clock changes.
  if(Math.floor(prevTime/DAY)!==Math.floor((previous+3*3600)/DAY)){s.observations=[];s.resets++;}
 }
 const old=s.observations.slice(-39);
 s.observations=[...old,daily];s.status='WARMING_UP';
 if(old.length<20)return s;
 const f=openingFeatures({...block,old,prev5:s.observations.at(-5).prev,prev20:s.observations.at(-20).prev});
 if(!f){s.status='INVALID_FEATURES';return s;}
 const plan=morning({...f,opening:true,h:5400,t:slot},[]);
 if(!plan.side){s.status=plan.reason;return s;}
 if(q.contractSize!==100||Math.abs(q.tickValue/q.tickSize-100)>.01){s.status='CONTRACT_MISMATCH';return s;}
 const risk=positionRisk(s.equity,f.d,f.spread);
 if(!risk){s.skipped++;s.status='LOT_TOO_LARGE';return s;}
 s.status='PAPER_OBSERVING';
 s.paper={side:plan.side,risk,entry:plan.side===1?q.ask:q.bid,spread:f.spread,d:f.d,
   best:0,stop:-1,until:slot+7200,last:tick,bucket:slot};
 return s;
}
export function summarizeOpen(s){
 return {version:VERSION,status:s.status,sessions:s.observations.length,requiredPriorSessions:20,
  remainingPriorSessions:Math.max(0,20-s.observations.length),lastSlot:s.slot||null,
  resets:s.resets,closed:s.closed,open:!!s.paper,invalidated:s.invalidated,lotSkipped:s.skipped,wins:s.wins,
  netUsd:s.closed&&s.invalidated===0?Number((s.equity-2000).toFixed(2)):null,
  profitFactor:s.closed>=30&&!s.invalidated&&s.loss>0?s.gains/s.loss:null,
  clockAssumption:'01:30 Europe/Helsinki',lotStepAssumed:.01,sampledQuotes:true,
  simulated:true,profitabilityEstablished:false,executionAllowed:false,ordersCreated:0};
}
export function createOpenStore({query,clock=()=>Math.floor(Date.now()/1000)}){
 async function read(){
  const r=await query('SELECT revision,state FROM agentic_research.gold_open_v12 WHERE id=1',[]);
  return r.rows[0]??{revision:null,state:initialOpen()};
 }
 async function observe(q){
  if(!valid(q,clock()))return;
  for(let attempt=0;attempt<3;attempt++){
   const {state,revision}=await read();
   if(state.feed&&state.feed!==hash(q))return {status:'FEED_CHANGED',active:false};
   const next=observeOpen(state,q,clock());
   if(state===next)return {status:state.status,active:!!state.paper};
   const saved=revision===null?
    await query('INSERT INTO agentic_research.gold_open_v12(id,state) VALUES(1,$1::jsonb) ON CONFLICT DO NOTHING',[JSON.stringify(next)]):
    await query('UPDATE agentic_research.gold_open_v12 SET state=$1::jsonb, revision=revision+1 WHERE id=1 AND revision=$2',[JSON.stringify(next),revision]);
   if(saved.rowCount===1)return {status:next.status,active:!!next.paper};
  }
  throw Error('OBSERVATION_WRITE_CONFLICT');
 }
 return {observe,report:async()=>summarizeOpen((await read()).state)};
}
