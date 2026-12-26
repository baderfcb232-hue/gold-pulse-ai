// Local diagnostic only. Run node route-replay.mjs old-mt5.tsv 0 2026
// Offset affects slot clocks ONLY. Rebuild bars on the MT5 export's wall clock.
// One tick per close, no claims on the provider, no synthetic AI or fills.
import {readFileSync} from 'node:fs';
import {parseExport,closedFrames} from './chart-replay.mjs';
import {reviewChart} from './chart-review.mjs';
import {HybridScheduler} from './hybrid-scheduler.mjs';
const [file,offset='0',year='2026']=process.argv.slice(2);
if(!file||!/^\d{4}$/.test(year)||!Number.isInteger(+offset)||Math.abs(+offset)>14)
 throw Error('EXPECTED_MT5_EXPORT_CLOCK_OFFSET_AND_YEAR');
const rows=parseExport(readFileSync(file,'utf8'),0),update=closedFrames();
const make=()=>new HybridScheduler({dailyLimit:60,perSymbolLimit:30,paced:true,opportunityPaced:true});
const original=make(),routed=make();
function stats(){return {calls:0,passV10:0,passV11:0,bySetup:{}};}
const report={year,slotOffsetHours:+offset,exportLast:new Date(rows.at(-1).time*1000).toISOString().slice(0,10),
 bars:0,passBoth:0,originalOnly:0,routedOnly:0,neither:0,V10:stats(),V11:stats()};
for(let i=0;i<rows.length;i++){
 const {time,spread,close}=rows[i],v=update(rows,i);
 if(!v||new Date(time*1000).getUTCFullYear()!==+year||spread<=0)continue;
 const a=reviewChart(v.bars,v.technical,spread,2.5);
 if(a.structure==='M5_GAP')continue;
 const b=reviewChart(v.bars,v.technical,spread,2.5,true);
 report.bars++;
 report[a.blocker?(b.blocker?'neither':'routedOnly'):(b.blocker?'originalOnly':'passBoth')]++;
 const now=time+300-offset*3600;
 const bars=Object.fromEntries(Object.entries(v.windows).map(([tf,list])=>[tf,list.slice(tf==='M5'?-22:-2)
  .map(bar=>({...bar,time:bar.time-offset*3600}))]));
 const input={symbol:'XAUUSD',now,bars,quote:{time:now,bid:close,ask:close+spread}};
 for(const [k,scheduled] of [['V10',original.consider(input).callAI],
    ['V11',!b.blocker&&routed.consider({...input,chart:b}).callAI]]){
  if(!scheduled)continue;
  const stats=report[k];stats.calls++;
  if(!a.blocker)stats.passV10++;
  if(!b.blocker){
   stats.passV11++;
   const route=b.route.choice.name;
   stats.bySetup[route]=(stats.bySetup[route]||0)+1;
  }
 }
}
console.log(JSON.stringify(report));
