// Shared by clients on a single provider key in this process. No sleeps,
// automatic resubmission, raw error logging or replay of expired quotes.
export function createProviderPause(){
 let until=0,streak=0,code=null;
 // Retain only documented machine codes. Never relay provider messages.
 const quotaCodes=new Set(['insufficient_quota','credit_balance_exhausted',
   'organization_spend_limit_exceeded','project_spend_limit_exceeded',
   'api_key_spend_limit_exceeded','organization_usage_limit_exceeded']);
 const rateCodes=new Set(['rate_limit_exceeded','rate_limit_error']);
 function classify(value){
  if(quotaCodes.has(value))return {cause:value,quota:true};
  return {cause:rateCodes.has(value)?value:'unspecified_429',quota:false};
 }
 function status(now){
  return now<until?{reason:code,retryAt:until}:null;
 }
 function rejected(response,now,quota=false){
  const header=response.headers?.get?.('retry-after')?.trim()||'';
  const seconds=/^\d+(\.\d+)?$/.test(header)?Math.ceil(Number(header)):
    Math.ceil(Date.parse(header)/1000)-now;
  const backoff=Math.min(3600,300*2**Math.min(streak++,4));
  const wait=Math.max(quota?3600:backoff,Number.isSafeInteger(seconds)?seconds:0);
  if(now+wait>=until){
   until=now+wait;
   code=quota?'AI_QUOTA_PAUSED':'AI_RATE_PAUSED';
  }
 }
 function success(now){if(now>=until)streak=0;}
 return {status,rejected,success,classify};
}
