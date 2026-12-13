import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,fit,path,book,decision} from './desk-v11.mjs';
const series=()=>Array.from({length:640},(_,i)=>({time:5100+i*300,open:100,high:100.25,low:99.75,close:100,spread:.01}));
test('gold requires both positive lookbacks; no future data; no BTC session bias',()=>{
 const r=series();r[0].close=r[288].close=99.9;
 const q=setup(r,576,'XAUUSD');
 assert.equal(q.up,1);assert.equal(setup(r,576,'BTCUSD').session,0);
 r[577].close=500;
 assert.deepEqual(q,setup(r,576,'XAUUSD'));
 r[0].close=100.1;assert.equal(setup(r,576,'XAUUSD').up,0);
 r[576].spread=1;assert.equal(setup(r,576,'XAUUSD'),null);
});
test('no future or expired labels and no model before warm-up',()=>{
 const data=Array.from({length:500},()=>({x:[1],end:20000000,1:.25}));
 assert.equal(fit(data,20000000,1),null);
 assert.equal(fit(data,40000000,1),null);
 const model=fit(data,20000001,1);
 assert.deepEqual(model,fit([...data,{x:[1],end:20000002,1:-2}],20000001,1));
});
test('reject conflicts and require net edge, no execution',()=>{
 const q={x:[1],follow:-1,fade:0,session:1};
 assert.equal(decision(q,{1:[-.1],'-1':[.4]}).signal.consensus,0);
 q.session=0;
 const v=decision(q,{1:[-.1],'-1':[.4]});
 assert.equal(v.signal.consensus,-1);assert.equal(v.executionAllowed,false);
 assert.equal(decision(q,{1:[.2],'-1':[.19]}).signal.model,0);
});
test('gaps and ambiguous touches favor stop for both directions',()=>{
 const r=series();r[1].high=105;r[1].low=94;
 for(const dir of [-1,1])assert.ok(path(r,0,dir,1).r< -1);
 r[2]={...r[1],time:r[2].time,open:97};r[1]=series()[1];assert.ok(path(r,0,1,1).r< -3);
 r[1].time+=300;assert.equal(path(r,0,1,1),null);
});
test('partial once, trail next bar, friction at breakeven, time expiry',()=>{
 const r=series();assert.equal(path(r,0,1,1).exit,48);
 r[1].high=101.2;
 const v=path(r,0,1,1);assert.equal(v.exit,2);assert.ok(v.r>.44&&v.r<.45);
 r[1].high=102;const t=path(r,0,1,1,'trail');
 assert.equal(t.exit,2);assert.ok(t.r<0); // gap back below new stop
 assert.equal(path(r,0,1,1,'fixed').exit,48);
});
test('books suppress overlap and compound at 0.4 percent',()=>{
 const t={t:10,end:100,result:{r:1,mae:-.2,why:'time',partial:false},dir:1,symbol:'BTCUSD'};
 const b=book([t,t],0,20000);assert.equal(b.n,1);assert.equal(b.pct,.4);
});
test('forward rejects pre-freeze history instead of repeating May results',async()=>{
 const {spawnSync}=await import('node:child_process');
 const {fileURLToPath}=await import('node:url');
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const dir=mkdtempSync(tmpdir()+'/desk-');
 try{
  const csv=dir+'/sample.csv';
  writeFileSync(csv,'<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOL>\t<SPREAD>\n2026.11.20\t00:05:00\t10\t11\t9\t10\t1\t0\t10\n');
  const run=spawnSync(process.execPath,[fileURLToPath(new URL('./desk-v11.mjs',import.meta.url)),'BTCUSD',csv,'1','forward'],{encoding:'utf8'});
  assert.match(run.stderr,/Error: NO_DATA_AFTER_START/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
