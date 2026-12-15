// Research-only: same V19 signal set, sessions, latency policy and risk sizing.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseExport} from './chart-replay.mjs';
import {timeline,scenarios,fills} from './gold-v13.mjs';
import {cutoff} from './gold-v14.mjs';
import {differences,months} from './gold-v15.mjs';
import {coverage,replay} from './gold-v16-two-years.mjs';
import {historicalSHA,profitFloor} from './gold-v17.mjs';
import {windowsFor,fresh} from './gold-v18.mjs';
import {prepare,latencyReview,bucket} from './gold-v19.mjs';
import {dailyLossFraction,maxMinimumUSD} from './gold-research-size.mjs';

export function intact(rows,z){
 const b=rows.slice(z.index-5,z.index+1);
 if(b.length!==6||b.some((x,i)=>x.time!==z.t-(6-i)*300))return false;
 const prev=b.slice(0,3);
 return z.dir===1?b[5].close>=Math.min(...prev.map(x=>x.low)):
  b[5].close<=Math.max(...prev.map(x=>x.high));
}

// One closure per position. The engine invokes this only after checking
// that the just-completed candle did not already hit the active stop/target.
export function guard(mode,late){
 if(!['normal','fade','touch','aging'].includes(mode))throw Error('UNKNOWN_GUARD');
 let bars=0,peak=-Infinity;
 return bar=>{
  bars++;
  peak=Math.max(peak,bar.best);
  const baseline=late?bar.stop:profitFloor(bar);
  if(mode==='normal'||baseline>=.2||bar.close<=.2)return baseline;
  const fading=bar.close<bar.open&&peak-bar.close>=.25;
  const protect=mode==='touch'?peak>=.75:
   mode==='fade'?peak>=.75&&fading:bars>=12&&peak>=.5&&fading;
  return protect ? .2 : baseline;
 };
}
export function entriesFor(rows,entries,scenario){
 const out=[];
 for(const z of entries){
  const delay=typeof scenario.delay==='function'?scenario.delay(z.t):scenario.delay;
  const status=latencyReview(rows,z,{delay,fill:scenario.fill});
  if(!['VALID','ON_TIME','CHASE'].includes(status))continue;
  out.push({z,delay,intact:intact(rows,z)});
 }
 return out;
}
export function portfolios(rows,entries,scenario){
 const orders=entriesFor(rows,entries,scenario);
 const make=mode=>orders.map(({z,delay})=>{
  const moving=z.source==='INTRADAY';
  const policy=mode==='normal'?(delay?false:profitFloor):guard(mode,delay===1);
  return fills(rows,[z],{fill:scenario.fill,delay},moving,3,policy)[0];
 });
 const v19=make('normal'),fade=make('fade'),touch=make('touch'),aging=make('aging');
 const filter=tape=>tape.filter((z,i)=>orders[i].intact);
 return {v19,fade,touch,aging,intact:filter(v19),combined:filter(fade),filteredTouch:filter(touch),filteredAging:filter(aging)};
}
const pairs=r=>r.ledger.map(x=>({t:Date.parse(x.signal+'Z')/1000,delta:x.netUSD}));
export function audit(ref,cur){
 const old=pairs(ref),next=pairs(cur),prior=new Map(old.map(x=>[x.t,x.delta]));
 let recovered=0,lost=0,shared=0;
 for(const {t,delta} of next){
  if(!prior.has(t))continue;
  shared++;
  if(prior.get(t)<=0&&delta>0)recovered++;
  if(prior.get(t)>0&&delta<=0)lost++;
 }
 return {...differences(old,next),months:months(ref.summary,cur.summary),shared,recovered,lost};
}
export function evaluate(rows,entries,scenario,forward=false,keep=false){
 const results={},vs={};
 for(const [name,tape] of Object.entries(portfolios(rows,entries,scenario))){
  const v=forward?fresh(tape,rows.at(-1).time+300):replay(tape,true,true,dailyLossFraction);
  results[name]=v;
  if(name!=='v19')vs[name]=audit(results.v19,v);
 }
 if(!keep)for(const r of Object.values(results))delete r.ledger;
 return {results,vs};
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
  if(!cache.has(s.model))cache.set(s.model,prepare(data,timeline(data,s.model),slots,s.model).quiet);
  studies[key]=evaluate(data,cache.get(s.model),s,forward,key==='base'||!!s.delay);
 }
 const mixed=Array.from({length:4},(_,offset)=>({offset,
  ...evaluate(data,cache.get(1),{...scenarios.base,delay:t=>Number(bucket(t)===offset)},forward)}));
 return {executionAllowed:false,mode,sha256,maxMinimumUSD,dailyLossFraction,rows:data.length,...info,studies,mixed};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
 console.log(JSON.stringify(run(readFileSync(process.argv[2]),process.argv[3]),null,2));
