// Frozen research candidate. Offline only. No orders or network calls.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {timeline,scenarios,fills} from './gold-v13.mjs';
import {differences,months} from './gold-v15.mjs';
import {reclaim} from './gold-v16.mjs';
import {coverage,replay} from './gold-v16-two-years.mjs';
import {dailyLossFraction,maxMinimumUSD,maxMinimumFraction} from './gold-research-size.mjs';
import {parseExport} from './chart-replay.mjs';

// Price coordinates already include direction: a stronger short has a
// larger positive close. Half-R is the V16 floor after touching 1R.
// The only relaxation is on the *first* lock, never on an existing stop.
export function profitFloor({stop,open,worst,best,close}){
 if(![stop,open,worst,best,close].every(Number.isFinite)||
    worst>Math.min(open,close)||best<Math.max(open,close)||stop< -1)
  throw Error('INVALID_PROTECTION_BAR');
 if(stop>=.5)return stop;
 if(best>=1.5)return .5;
 if(stop===.25)return close<1 ? .5 : .25;
 if(best<1)return stop;
 const strong=close>=1&&close>open&&(best-close)<=(best-worst)/4;
 return Math.max(stop,strong ? .25 : .5);
}

// Every variant uses exactly the same pre-fill decisions, delay and sizing.
// Later admissions are replayed separately, as holding time may change.
export function tapes(rows,signals,scenario){
 const entries=signals.map(s=>reclaim(rows,s,scenario.model)).filter(Boolean);
 if(entries.some(z=>!['OPEN','INTRADAY'].includes(z.source)))throw Error('UNKNOWN_SESSION');
 function withProtection(rule){
  const opening=fills(rows,entries,scenario,false,3,rule);
  const day=fills(rows,entries,scenario,true,3,rule);
  return opening.map((z,i)=>z.source==='OPEN'?z:day[i]);
 }
 return {reclaimBoth:withProtection(true),reclaim:withProtection(false),v17:withProtection(profitFloor)};
}

const round=x=>Number(x.toFixed(6));
function stats(ledger){
 const outcomes=ledger.map(x=>x.netUSD);
 const mean=a=>a.length?round(a.reduce((sum,x)=>sum+x,0)/a.length):null;
 return {meanUSD:mean(outcomes),meanWinUSD:mean(outcomes.filter(x=>x>0)),
  meanLossUSD:mean(outcomes.filter(x=>x<0))};
}
export function compare(tape,includeLedger=false,minimumLotOnly=true){
 const results={},paired={};
 for(const key of ['reclaimBoth','reclaim','v17']){
  const {ledger,...result}=replay(tape[key],true,minimumLotOnly,minimumLotOnly?dailyLossFraction:.02);
  paired[key]=ledger.map(x=>({t:Date.parse(x.signal+'Z')/1000,delta:x.netUSD}));
  results[key]={...result,...stats(ledger),...(includeLedger?{ledger}:{})};
 }
 const vs={};
 for(const ref of ['reclaimBoth','reclaim']){
  const before=results[ref].summary,after=results.v17.summary;
  vs[ref]={...differences(paired[ref],paired.v17),months:months(before,after),
   winChangePoints:before.n&&after.n?round(after.win-before.win):null,
   drawdownChangePoints:round(after.dd-before.dd),
   complete:before.n>0&&after.n>0&&!before.missing&&!after.missing};
 }
 return {dailyLossFraction:minimumLotOnly?dailyLossFraction:.02,results,vs};
}

// Explicit invocation only, using the same broker export as the V16 report.
export const historicalSHA='e1e2054182e8423fdbb3843edd1a2cb5c0da42525728c8c52c8e77a42eb88127';
export function twoYears(raw){
 const sha256=createHash('sha256').update(raw).digest('hex');
 if(sha256!==historicalSHA)throw Error('DIFFERENT_V16_EXPORT');
 const {data,...info}=coverage(parseExport(raw.toString('utf8'),0));
 const cache=new Map(),studies={},fixedRiskControl={};
 for(const [name,scenario] of Object.entries(scenarios)){
  if(!cache.has(scenario.model))cache.set(scenario.model,timeline(data,scenario.model));
  // Apply the same sizing rule to both references, and preserve the exact
  // original 0.4% replay separately so the two effects remain measurable.
  const tape=tapes(data,cache.get(scenario.model),scenario);
  studies[name]=compare(tape,name==='base',true);
  fixedRiskControl[name]=compare(tape,name==='base',false);
 }
 return {executionAllowed:false,dailyLossFraction,maxMinimumUSD,maxMinimumFraction,sha256,rows:data.length,...info,studies,fixedRiskControl};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const path=process.argv[2];
 if(!path)throw Error('V16_EXPORT_REQUIRED');
 console.log(JSON.stringify(twoYears(readFileSync(path)),null,2));
}
