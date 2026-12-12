import test from 'node:test';
import assert from 'node:assert/strict';
import {btcIntradayContext,btcContextAudit} from './btc-intraday-context.mjs';
const t=1800000000;
function bars(n,step){const end=Math.floor(t/step)*step;return Array.from({length:n},(_,i)=>({time:end-(n-i)*step,close:100+i,high:102+i,low:98+i,tickVolume:i>=n-6?40:20,realVolume:0}));}
function setup(){return {symbol:'BTCUSD',timestamp:t,candlesM5:bars(36,300),candlesH1:bars(49,3600)};}
test('BTC uses tick activity without treating it as real volume, and rolling H1 not D1',()=>{
 const x=btcIntradayContext(setup());assert.equal(x.activity.ratio,2);
 assert.equal(x.activity.source,'BROKER_TICK_ACTIVITY_PROXY');assert.equal(x.volatility.source,'CLOSED_BROKER_H1_ROLLING_NOT_SESSION_D1');
 assert.ok(x.volatility.latestPercent>0&&x.volatility.previousPercent>0);assert.equal(btcContextAudit(x).volatility,'AVAILABLE');
});
test('real volume is preferred only when complete across both windows',()=>{
 const s=setup();s.candlesM5.forEach(b=>{b.realVolume=12;});
 assert.equal(btcIntradayContext(s).activity.source,'BROKER_REPORTED_REAL_VOLUME');
 s.candlesM5[1].realVolume=0;assert.equal(btcIntradayContext(s).activity.source,'BROKER_TICK_ACTIVITY_PROXY');
});
test('no lookahead, missing timestamps, or stale proxy upgrades',()=>{
 const s=setup();s.candlesM5.pop();s.candlesH1.at(-1).time+=3600;
 const x=btcIntradayContext(s);assert.equal(x.activity,null);assert.equal(x.volatility,null);
 const other=setup();other.candlesM5[0].tickVolume=0;
 assert.equal(btcIntradayContext(other).activityStatus,'NO_CONSISTENT_BROKER_VOLUME');
 assert.equal(btcIntradayContext({...setup(),symbol:'XAUUSD'}),null);
});
