// No additional HTTP request, API usage or account information. Distinguish
// the startup probe from subsequent actual per-market research attempts.
export function connectionStatus(reports,startup,checkedAt){
 const markets={};
 let latest=checkedAt,connection=startup;
 for(const symbol of ['XAUUSD','BTCUSD']){
  const r=reports[symbol];
  const at=r.lastCompletedAt;
  const state=r.inFlight?'IN_PROGRESS':!r.configured?'NO_API_KEY':
    !at?'NO_ATTEMPT':r.lastError??'CONNECTED';
  markets[symbol]={lastAttempt:r.lastAttempt,lastCompletedAt:at,state,
   lastSuccess:r.lastResult?.time??null,rateCause:r.lastRateCause,providerPause:r.providerPause};
  if(!r.inFlight&&at&&(!latest||at>latest||(at===latest&&r.lastError))){
   latest=at;connection=state;
  }
 }
 const pause=Object.values(markets).find(m=>m.providerPause)?.providerPause;
 return {model_connection:pause?.reason??connection,last_checked:latest,markets,
  connectionScope:'LATEST_COMPLETED_CHECK_OR_CURRENT_PROVIDER_PAUSE'};
}
