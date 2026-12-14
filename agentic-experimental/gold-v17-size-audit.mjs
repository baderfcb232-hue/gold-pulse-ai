// Count-only audit. Keep the original V16 ledger fixed. No V17 outcome paths.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseExport} from './chart-replay.mjs';
import {timeline,fills,scenarios} from './gold-v13.mjs';
import {reclaim} from './gold-v16.mjs';
import {coverage} from './gold-v16-two-years.mjs';
import {positionRisk,standard} from './gold-open-policy.mjs';
import {dailyLossFraction,minimumOnly,maxMinimumUSD,maxMinimumFraction} from './gold-research-size.mjs';
import {historicalSHA} from './gold-v17.mjs';

export function audit(rows,signals,ledger){
 const saved=new Map(ledger.map(x=>[Date.parse(x.signal+'Z')/1000,x]));
 const entries=signals.map(z=>reclaim(rows,z,1)).filter(Boolean);
 // Reconstruct only the duration of entries already in the old ledger.
 const old=entries.filter(z=>saved.has(z.t));
 const fixed=fills(rows,old,scenarios.base,false,3,true);
 const trail=fills(rows,old,scenarios.base,true,3,true);
 const ends=new Map(fixed.map((z,i)=>[z.t,(z.source==='OPEN'?z:trail[i]).end]));
 let day=-1,equity=2000,opening=2000,until=0,n=0,intra=0,won=false;
 const counts={dailyLossFraction,maxMinimumUSD,maxMinimumFraction,signals:signals.length,failedConfirmation:signals.length-entries.length,
  overlap:0,dayLimit:0,reentry:0,filled:0,sizeBlocked:0,withinMinimumCap:0,stillTooLarge:0};
 for(const z of entries){
  const today=Math.floor(z.t/86400);
  if(today!==day){day=today;opening=equity;n=0;intra=0;won=false;}
  if(z.t<until){counts.overlap++;continue;}
  // Keep the observed V16 ledger's original 2% gate for reconciliation.
  // Only the hypothetical V17 sizing decision uses its new daily headroom.
  if(n>=8||equity<=.98*opening){counts.dayLimit++;continue;}
  const daytime=z.source==='INTRADAY';
  if(daytime&&intra&&(!won||intra>=2)){counts.reentry++;continue;}
  const args=[Math.min(equity,2000),z.d,rows[z.index].spread,1,standard];
  if(!positionRisk(...args)){
   counts.sizeBlocked++;
   if(minimumOnly(...args,equity-(1-dailyLossFraction)*opening))counts.withinMinimumCap++;
   else counts.stillTooLarge++;
   continue;
  }
  const prior=saved.get(z.t);
  if(!prior||prior.source!==z.source||!ends.has(z.t))throw Error('LEDGER_MISMATCH');
  until=ends.get(z.t);
  if(daytime){intra++;won=prior.netUSD>0;}
  equity=prior.balanceUSD;
  counts.filled++;n++;
 }
 if(counts.filled!==ledger.length)throw Error('LEDGER_COUNT_MISMATCH');
 return counts;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const raw=readFileSync(process.argv[2]);
 if(createHash('sha256').update(raw).digest('hex')!==historicalSHA)throw Error('DIFFERENT_V16_EXPORT');
 const {data}=coverage(parseExport(raw.toString('utf8'),0));
 const lines=readFileSync(new URL('./gold-v16-two-years.csv',import.meta.url),'utf8').trim().split(/\r?\n/);
 const ledger=lines.slice(1).map(line=>{
  const [signal,,source,,,net,balance]=line.split(',');
  return {signal,source,netUSD:Number(net),balanceUSD:Number(balance)};
 });
 console.log(JSON.stringify(audit(data,timeline(data),ledger),null,2));
}
