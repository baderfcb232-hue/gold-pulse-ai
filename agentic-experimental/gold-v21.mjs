// Isolated M5 replay. V20 aging stays in force, including for all late V21 fills.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseExport} from './chart-replay.mjs';
import {timeline,scenarios,fills} from './gold-v13.mjs';
import {cutoff} from './gold-v14.mjs';
import {coverage,replay} from './gold-v16-two-years.mjs';
import {historicalSHA} from './gold-v17.mjs';
import {windowsFor,fresh} from './gold-v18.mjs';
import {prepare,bucket} from './gold-v19.mjs';
import {guard,entriesFor,audit} from './gold-v20.mjs';
import {dailyLossFraction,maxMinimumUSD} from './gold-research-size.mjs';

// Keep the exploratory controls visible. Only v21 is the primary candidate.
const variants=['v20','v21','allFills','lower','higher','loose40','loose50',
 'loose60','adverse','wick','two','broken','stall','mature'];
const thresholds={lower:.4,higher:.6,loose40:.4,loose60:.6};
const lock=.15;
export function protection(name,late,observe=()=>{}){
 if(!variants.includes(name)||typeof late!=='boolean')throw Error('INVALID_POLICY');
 const original=guard('aging',late);
 const threshold=thresholds[name]??.5;
 let count=0,peak=-Infinity,highestClose=-Infinity,previous;
 return bar=>{
  const floor=original(bar),prior=previous;
  previous=bar;
  count++;
  peak=Math.max(peak,bar.best);
  highestClose=Math.max(highestClose,bar.close);
  // No exit candle is passed to this callback. All prices are signed R,
  // using the executable side of the market in the shared V12 simulator.
  observe({count,peak,highestClose});
  if(name==='v20'||count>=12||floor>=lock||bar.close<=lock||
     peak<threshold||peak-bar.close<.25)return floor;
  if(name.startsWith('loose'))return lock;
  if(bar.close>=bar.open)return floor;
  switch(name){
   case 'adverse':return lock;
   case 'wick':return bar.best===peak?lock:floor;
   case 'two':return prior&&prior.close<prior.open?lock:floor;
   case 'broken':return prior&&bar.close<prior.worst?lock:floor;
   case 'stall':return prior&&prior.close>bar.close&&prior.best>bar.best?lock:floor;
   case 'mature':return count>=6?lock:floor;
   default:
    if(late&&name!=='allFills')return floor;
    return highestClose<threshold?lock:floor;
  }
 };
}

const stamp=t=>new Date(t*1000).toISOString().slice(0,16);
export function simulate(rows,orders,fill,name){
 const traces=new Map();
 const tape=orders.map(({z,delay})=>{
  const trace={peak:null,highestClose:null,entry:stamp(z.t+delay*300)};
  const policy=protection(name,delay===1,observation=>Object.assign(trace,observation));
  const x=fills(rows,[z],{fill,delay},z.source==='INTRADAY',3,policy)[0];
  traces.set(stamp(z.t),trace);
  return x;
 });
 return {tape,traces};
}

// This audit is post-trade only. Independent of the signal and sizing code.
export function review(before,after,traces){
 const index=items=>new Map(items.map(x=>[x.signal,x]));
 const old=index(before),next=index(after);
 const losses=before.filter(x=>x.netUSD<0);
 const stats={losses:losses.length,touched:0,confirmed:0};
 for(const x of losses){
  const t=traces.get(x.signal);
  if(t.peak>=.5)stats.touched++;
  if(t.highestClose>=.5)stats.confirmed++;
 }
 const changes=[];
 for(const signal of [...new Set([...old.keys(),...next.keys()])].sort()){
  const a=old.get(signal),b=next.get(signal);
  if(a&&b&&a.netUSD===b.netUSD&&a.exit===b.exit)continue;
  changes.push({signal,entry:traces.get(signal).entry,beforeUSD:a?.netUSD??null,
   afterUSD:b?.netUSD??null,deltaUSD:+((b?.netUSD??0)-(a?.netUSD??0)).toFixed(6)});
 }
 return {stats,changes};
}
export function evaluate(rows,entries,s,forward=false,keep=false){
 const orders=entriesFor(rows,entries,s),results={},vs={};
 let ref,detail;
 for(const name of variants){
  const {tape,traces}=simulate(rows,orders,s.fill,name);
  const v=forward?fresh(tape,rows.at(-1).time+300):replay(tape,true,true,dailyLossFraction);
  if(name==='v20')ref=traces;
  else vs[name]=audit(results.v20,v);
  if(name==='v21')detail=review(results.v20.ledger,v.ledger,ref);
  if(name!=='v20'&&!(keep&&name==='v21'))delete v.ledger;
  results[name]=v;
 }
 if(!keep)delete results.v20.ledger;
 return {results,vs,detail};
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
