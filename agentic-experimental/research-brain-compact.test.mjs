import test from 'node:test';
import assert from 'node:assert/strict';
import {createResearchBrain} from './research-brain.mjs';
const now=1800000000;
const ctx={symbol:'BTCUSD',feedType:'MT5_DEMO_BROKER',observedAt:now-1,bid:100,ask:100.2,spreadLimit:80,candlesVerified:true,multiTimeframeVerified:true,accountType:'DEMO'};
const plan={stance:'WAIT',confidence:0.65,timeHorizonMinutes:15,thesis:'Mixed trend',counterThesis:'Higher frame rising',evidence:['Mixed closed bars'],invalidation:'Confirmed close above range',riskNotes:'Wait for closing confirmation'};
const output=[{content:[{type:'output_text',text:JSON.stringify(plan)}]}];
function mock(envelope){
 const requests=[];
 const brain=createResearchBrain({key:'test-key-only',clock:()=>now,fetcher:async(_,r)=>{
  requests.push(JSON.parse(r.body));return {ok:true,json:async()=>envelope};}});
 return {brain,requests};
}
test('BTC asks for concise output with more headroom, Gold budget unchanged',async()=>{
 const {brain,requests}=mock({status:'completed',output});
 const b=await brain.analyze(ctx),g=await brain.analyze({...ctx,symbol:'XAUUSD'});
 assert.equal(b.plan.stance,'WAIT');assert.equal(g.plan.stance,'WAIT');
 assert.equal(requests[0].max_output_tokens,1400);assert.equal(requests[1].max_output_tokens,900);
 assert.match(requests[0].instructions,/concise JSON/);
 assert.doesNotMatch(requests[1].instructions,/concise JSON/);
 assert.equal(b.tradeAllowed,false);assert.equal(b.order,null);
});
for(const [reason,code] of [['max_output_tokens','AI_INCOMPLETE_RESPONSE_OUTPUT_LIMIT'],['content_filter','AI_INCOMPLETE_RESPONSE_FILTERED'],['untrusted-provider-text','AI_INCOMPLETE_RESPONSE']]){
 test('incomplete response fails closed: '+code,async()=>{
  const {brain,requests}=mock({status:'incomplete',incomplete_details:{reason},output});
  const result=await brain.analyze(ctx);
  assert.equal(requests.length,1);assert.equal(result.plan,null);assert.equal(result.order,null);
  assert.deepEqual(result.reasons,[code]);assert.equal(brain.report().lastError,code);
 });
}
