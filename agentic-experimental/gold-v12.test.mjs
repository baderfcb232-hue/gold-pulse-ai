import test from 'node:test';
import assert from 'node:assert/strict';
import {makeClock,assess,account,train,exitPath,experiment} from './gold-v12.mjs';
const day=86400;
function days(){
 const rows=[];
 for(let j=1;j<=25;j++){
  const dayOpen=day*j+(j===25?0:3600);
  for(let i=0;i<26;i++)rows.push({time:dayOpen+i*300,open:2000+j,close:2000+j,high:2001+j,low:1999+j,spread:.18});
 }
 return rows;
}
test('server slot and actual session comparator handle early openings; future data is irrelevant',()=>{
 const rows=days(),i=24*26+5;
 const scan=byOpen=>{
  const clock=makeClock({byOpen}),out=[];
  for(let j=6;j<rows.length;j++){const q=clock(rows,j);if(q)out.push(q);}
  return out.find(q=>q.t>=25*day);
 };
 const fixed=scan(false),session=scan(true);
 assert.equal(fixed.h,5400);assert.equal(session.h,1800);
 rows[i+1].high=99999;
 assert.deepEqual(scan(true),session);
 rows.splice(i-2,1);
 assert.equal(scan(true),undefined);
});
test('model training ignores observations not completed before the cut',()=>{
 const now=day*220;
 const sample={end:now-3600,h:5400,x:[1],1:.35,[-1]:-.31};
 const past=Array.from({length:501},()=>({...sample}));
 const a=train(past,now),b=train([...past,{...sample,end:now,1:-3},{...sample,end:now+86400,1:-2}],now);
 assert.deepEqual(a,b);
 const q={d:4,relative:1,spread:.18,spreadRef:.18,x:[1],t:now+5400,h:5400,follow:1};
 assert.equal(assess(q,a).side,1);assert.equal(assess({...q,follow:-1},a).side,0);
 assert.equal(assess(q,a).executionAllowed,false);
});
test('exits model gaps, unfavorable ambiguity, incomplete paths and cost stress',()=>{
 const rows=days().slice(0,26);
 for(const side of [-1,1]){
  assert.equal(exitPath(rows,0,side,4).exit,24);
  assert.ok(exitPath(rows,0,side,4,1.5).r<exitPath(rows,0,side,4).r);
 }
 rows[2].high+=15;rows[2].low-=15;
 assert.equal(exitPath(rows,0,1,4).why,'stop');assert.equal(exitPath(rows,0,-1,4).why,'stop');
 rows[2].open-=10;assert.ok(exitPath(rows,0,1,4).r< -2);
 rows[2].time+=300;assert.equal(exitPath(rows,0,1,4),null);
});
test('book enforces overlap limits, minimum lots, completed windows and day stop',()=>{
 const a={t:100,end:120,hold:7200,dir:1,spread:.18,fill:1,d:4,result:{r:-1.2,mae:-1.2}};
 const b=account([a,a,{...a,t:150,d:8},{...a,t:180}],0,7370);
 assert.equal(b.summary.n,1);assert.equal(b.summary.skipped,1);
 const stops=account(Array.from({length:10},(_,i)=>({...a,t:100+i*300,end:200+i*300})),0,86400,null);
 assert.equal(stops.summary.n,5);
 assert.throws(()=>experiment(days(),'forward'),/NO_NEW_DATA/);
});
