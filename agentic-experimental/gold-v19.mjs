// Gold V19: offline. Distinguish a signal's confirmation wait from a
// subsequent delay in execution. Decisions use no fill-bar H/L/C fields.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseExport} from './chart-replay.mjs';
import {timeline,scenarios,fills} from './gold-v13.mjs';
import {cutoff} from './gold-v14.mjs';
import {differences,months} from './gold-v15.mjs';
import {reclaim} from './gold-v16.mjs';
import {coverage,replay} from './gold-v16-two-years.mjs';
import {historicalSHA,profitFloor} from './gold-v17.mjs';
import {windowsFor,fresh} from './gold-v18.mjs';
import {dailyLossFraction,maxMinimumUSD} from './gold-research-size.mjs';

export function latencyReview(rows,z,{delay,fill}){
 const {index:i,t,dir,d}=z;
 if(![0,1].includes(delay)||!Number.isFinite(fill)||fill<1||
    ![1,-1].includes(dir)||!Number.isFinite(d)||d<=0||
    !Number.isInteger(i)||i<0||rows[i]?.time!==t-300)throw Error('BAD_DECISION');
 if(!delay)return 'ON_TIME';
 const signal=rows[i],wait=rows[i+1],quote=rows[i+2];
 if(wait?.time!==t||quote?.time!==t+300||
    ![signal.spread,wait.spread,wait.open,wait.high,wait.low,wait.close,signal.high,signal.low,quote.open].every(n=>Number.isFinite(n)&&n>0))
  return 'NO_QUOTE';
 const buy=dir===1,ask=fill*Math.max(signal.spread,wait.spread);
 const planned=wait.open+(buy?fill*signal.spread:0);
 const actual=quote.open+(buy?fill*wait.spread:0);
 const adverse=buy?wait.low:wait.high+ask;
 const favorable=buy?wait.high:wait.low+ask;
 const currentExit=quote.open+(buy?0:fill*wait.spread);
 if(Math.min(dir*(adverse-planned),dir*(currentExit-planned))<=-d)return 'STOP_PASSED';
 if(fill*wait.spread>Math.min(.08*d,2.5)||wait.spread>2*signal.spread)return 'SPREAD';
 if(Math.max(dir*(favorable-planned),dir*(currentExit-planned))>=d)return 'PROTECTION_PASSED';
 if(dir*(actual-planned)>.25*d)return 'CHASE';
 return 'VALID';
}

// For a late buy, invalidate a close below the signal low (mirror for sells).
// Credit only the positive part of the move already spent, up to half
// a stop distance. No early change to the entry price, size, SL or target.
export function context(rows,z,scenario,status){
 if(status==='ON_TIME')return {broken:false,credit:0};
 if(!['VALID','CHASE'].includes(status))return {broken:true,credit:0};
 const signal=rows[z.index],wait=rows[z.index+1],next=rows[z.index+2];
 const buy=z.dir===1;
 const move=z.dir*(next.open-wait.open+(buy?scenario.fill*(wait.spread-signal.spread):0));
 return {broken:buy?wait.close<signal.low:wait.close>signal.high,
  credit:Math.max(0,Math.min(.5,move/z.d))};
}
export function adjustedFloor(credit){
 if(!Number.isFinite(credit)||credit<0||credit>.5)throw Error('INVALID_CREDIT');
 if(credit===0)return profitFloor;
 return bar=>{
  if(bar.best>=1||bar.stop>=.25)return profitFloor(bar);
  if(bar.best+credit>=1)return .25;
  return bar.stop;
 };
}
export function prepare(rows,signals,slots,model){
 const all=[],quiet=[];
 for(const s of signals){
  const q=slots.get(s.index);
  if(q?.t!==s.t||q.d!==s.d||!Number.isFinite(q.relative))throw Error('SLOT_MISMATCH');
  const z=reclaim(rows,s,model);
  if(!z)continue;
  all.push(z);
  if(z.source==='OPEN'||q.relative<=1.5)quiet.push(z);
 }
 return {all,quiet};
}

// Defer the extra profit lock only for late entries. The original stop,
// target, two-hour expiry and normal daytime trailing rule still apply.
export function patientFloor({best,stop}){
 return best>=1.5?Math.max(stop,.5):stop;
}
export function simulate(rows,entries,scenario,policy='normal'){
 let last=0;
 return entries.map(z=>{
  if(z.t<=last)throw Error('DUPLICATE_OR_UNORDERED');
  last=z.t;
  const delay=typeof scenario.delay==='function'?scenario.delay(z.t):scenario.delay;
  let rule=profitFloor;
  if(delay&&policy==='early')rule=adjustedFloor(z.credit);
  if(delay&&policy==='patient')rule=patientFloor;
  if(delay&&policy==='standardTrail')rule=false;
  return fills(rows,[z],{fill:scenario.fill,delay},z.source!=='OPEN',3,rule)[0];
 });
}
export function evaluate(rows,sets,scenario,forward=false,keep=false){
 const results={},vs={},decisionCounts={};
 function score(entries,policy){
  const tape=simulate(rows,entries,scenario,policy);
  return forward?fresh(tape,rows.at(-1).time+300):replay(tape,true,true,dailyLossFraction);
 }
 const reviewed=sets.quiet.map(z=>{
  const delay=typeof scenario.delay==='function'?scenario.delay(z.t):scenario.delay;
  const status=latencyReview(rows,z,{...scenario,delay});
  if(!forward||z.t>=cutoff)decisionCounts[status]=(decisionCounts[status]||0)+1;
  const {broken,credit}=context(rows,z,scenario,status);
  return {z:{...z,credit},status,broken};
 });
 const allow=extra=>reviewed.filter(x=>['ON_TIME','VALID',...extra].includes(x.status)).map(x=>x.z);
 results.v17=score(sets.all);
 results.v18=score(sets.quiet);
 results.safety=score(allow(['PROTECTION_PASSED','CHASE']));
 results.noRun=score(allow(['CHASE']));
 results.strict=score(allow([]));
 const pairs=r=>r.ledger.map(x=>({t:Date.parse(x.signal+'Z')/1000,delta:x.netUSD}));
 const intact=reviewed.filter(x=>!x.broken).map(x=>x.z);
 results.intact=score(intact);
 results.early=score(allow(['CHASE']),'early');
 results.combined=score(intact,'early');
 results.patient=score(allow(['CHASE']),'patient');
 results.standardTrail=score(allow(['CHASE']),'standardTrail');
 for(const k of Object.keys(results)){
  if(k==='v17'||k==='v18')continue;
  const ref=results.v18,r=results[k];
  vs[k]={...differences(pairs(ref),pairs(r)),months:months(ref.summary,r.summary)};
 }
 if(!keep)for(const v of Object.values(results))delete v.ledger;
 return {results,vs,decisionCounts};
}
// A timestamp belongs to exactly one of the four disjoint latency sets.
// Hashing prevents the opening session from always receiving the same delay.
export function bucket(t){
 return createHash('sha256').update('NABD-V19:'+t).digest()[0]%4;
}
export function run(raw,mode='historical'){
 if(!['historical','forward'].includes(mode))throw Error('UNKNOWN_MODE');
 const sha256=createHash('sha256').update(raw).digest('hex'),forward=mode==='forward';
 if(!forward&&sha256!==historicalSHA)throw Error('DIFFERENT_EXPORT');
 const rows=parseExport(raw.toString('utf8'),0);
 if(forward&&(!(rows.at(-1)?.time+300>cutoff+7500)||rows[0].time>cutoff-180*86400))
  throw Error('NEED_NEW_BARS_AND_HISTORY');
 const {data,...info}=forward?{data:rows,from:cutoff,end:rows.at(-1).time+300}:coverage(rows);
 const slots=windowsFor(data),cache=new Map(),studies={};
 for(const [key,s] of Object.entries(scenarios)){
  if(!cache.has(s.model))cache.set(s.model,prepare(data,timeline(data,s.model),slots,s.model));
  studies[key]=evaluate(data,cache.get(s.model),s,forward,key==='base'||!!s.delay);
 }
 // Delay one of four timestamp groups per replay. Cover every possible
 // offset; the four schedules are sensitivity checks, not independent data.
 const mixed=[];
 for(let offset=0;offset<4;offset++){
  const delay=t=>Number(bucket(t)===offset);
  const study=evaluate(data,cache.get(1),{...scenarios.base,delay},forward);
  mixed.push({offset,...study});
 }
 return {executionAllowed:false,mixed,mode,sha256,maxMinimumUSD,dailyLossFraction,rows:data.length,...info,studies};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 console.log(JSON.stringify(run(readFileSync(process.argv[2]),process.argv[3]),null,2));
