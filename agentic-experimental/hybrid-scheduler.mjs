// Pure shadow-only event scheduler. No network access, MT5, or trading actions.
export class HybridScheduler {
  constructor({dailyLimit=60,perSymbolLimit=35,minGapSec=60,newsCooldownSec=180,paced=false,opportunityPaced=false}={}) {
    this.config={dailyLimit,perSymbolLimit,minGapSec,newsCooldownSec,paced,opportunityPaced};
    this.slotsPerSymbol=paced?Math.min(perSymbolLimit,Math.floor(dailyLimit/2),288):null;
    if(paced&&(!Number.isSafeInteger(this.slotsPerSymbol)||this.slotsPerSymbol<1))throw Error('INVALID_PACED_BUDGET');
    this.diagnostics={};this.timeouts=new Map();
    this.day=null;this.total=0;this.counts={};this.state=new Map();
  }
  // Only the next ordinary 48-minute window can review a timeout. Never
  // retry the paid call or reuse the failed bar. DB claims remain mandatory.
  noteTimeout({symbol,slotStart,closedBarTime,failedAt}){
    if(this.slotsPerSymbol!==30||!this.config.opportunityPaced||!['XAUUSD','BTCUSD'].includes(symbol)||
       ![slotStart,closedBarTime,failedAt].every(x=>Number.isSafeInteger(x)&&x>0)||
       slotStart%2880||closedBarTime%300||failedAt<slotStart||failedAt>=slotStart+2940||
       closedBarTime+300>failedAt||failedAt-closedBarTime>660)return;
    if((this.timeouts.get(symbol)?.failedAt||0)<failedAt)
      this.timeouts.set(symbol,{slotStart,closedBarTime,failedAt});
  }
  consider({symbol,now,quote,bars,news=[],atrM5,chart}={}) {
    const stop=(reason)=>{if(['XAUUSD','BTCUSD'].includes(symbol)&&Number.isSafeInteger(now)&&now>0)this.diagnostics[symbol]={reason,at:now};return {callAI:false,reason};};
    if(!['XAUUSD','BTCUSD'].includes(symbol))return stop('UNSUPPORTED_SYMBOL');
    if(!Number.isSafeInteger(now)||now<=0)return stop('INVALID_TIME');
    if(!quote||![quote.bid,quote.ask].every(Number.isFinite)||quote.bid<=0||
        quote.ask<quote.bid||!Number.isSafeInteger(quote.time)||
        quote.time>now||now-quote.time>8)return stop('INVALID_OR_STALE_QUOTE');
    for(const [tf,secs] of Object.entries({M5:300,M15:900,H1:3600,H4:14400})){
      const a=bars?.[tf];
      if(!Array.isArray(a)||a.length<2)return stop('MISSING_'+tf);
      if(a.some((b,i)=>!Number.isSafeInteger(b.time)||b.time<=0||
        b.time+secs>now||!['open','high','low','close'].every(k=>Number.isFinite(b[k])&&b[k]>0)||
        b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)||
        (i>0&&b.time<=a[i-1].time)))return stop('INVALID_'+tf);
      if(a.at(-1).time-a.at(-2).time!==secs||
          now-a.at(-1).time-secs>secs+90)return stop('STALE_'+tf);
    }
    const day=new Date(now*1000).toISOString().slice(0,10);
    if(day!==this.day){this.day=day;this.total=0;this.counts={};}
    const prior=this.state.get(symbol)||{};
    const last=bars.M5.at(-1),m5=last.time;
    if (prior.m5!=null && m5<prior.m5) return stop('REGRESSED_M5');
    const freshM5=prior.m5!==m5;
    const verified=news.filter(n=>n&&typeof n.id==='string'&&n.id.length<=128&&
      Number.isSafeInteger(n.publishedAt)&&n.publishedAt<=now&&now-n.publishedAt<=600&&
      n.highImpact===true&&n.verified===true&&(n.symbol===symbol||n.symbol==='ALL'));
    const event=verified.find(n=>!(prior.seen||[]).includes(n.id));
    const spike=Number.isFinite(atrM5)&&atrM5>0&&
      last.high-last.low>=1.8*atrM5;
    const spikeKey=spike?m5+':'+Math.floor((last.high-last.low)/atrM5*10):null;
    const newSpike=spike&&prior.spike!==spikeKey;
    const reason=event?'HIGH_IMPACT_NEWS':freshM5?'M5_CLOSED':newSpike?'VOLATILITY_SPIKE':null;
    if(!reason)return stop('NO_NEW_TRIGGER');
    // Equal non-transferable UTC slots; missed slots expire, never accumulate.
    // With 30 per market, each gets one opportunity every 48 minutes.
    const dayStart=Math.floor(now/86400)*86400;
    const slot=this.config.paced?Math.floor((now-dayStart)*this.slotsPerSymbol/86400):null;
    const slotStart=this.config.paced?dayStart+Math.ceil(slot*86400/this.slotsPerSymbol):null;
    if(this.config.paced&&prior.slotStart===slotStart)return stop('PACED_SLOT_USED');
    // Spend an existing slot preferentially on observable closed-bar events.
    // This is scheduling, NOT a proven entry rule or a directional recommendation.
    // A late-slot fallback preserves regular market review when no event occurs.
    let schedulingEvidence='REGULAR_REVIEW';
    if(this.config.paced&&this.config.opportunityPaced){
      const a=bars.M5;
      if(a.length<21)return stop('WAITING_OPPORTUNITY_HISTORY');
      const prior=a.slice(-21,-1),p=prior.at(-1);
      const high=Math.max(...prior.map(b=>b.high)),low=Math.min(...prior.map(b=>b.low));
      const ranges=prior.slice(-14).map((b,i)=>{const prev=prior[prior.length-15+i].close;return Math.max(b.high-b.low,Math.abs(b.high-prev),Math.abs(b.low-prev));});
      const atr=ranges.reduce((v,x)=>v+x,0)/ranges.length;
      const channel=last.close>high||last.close<low;
      const impulse=atr>0&&Math.abs(last.close-last.open)>=atr&&Math.abs(last.close-p.close)>=atr;
      const rejection=(last.high>high&&last.close<high)||(last.low<low&&last.close>low);
      const slotEnd=dayStart+Math.ceil((slot+1)*86400/this.slotsPerSymbol);
      const fallback=now>=slotEnd-Math.min(600,Math.floor(86400/this.slotsPerSymbol/3));
      schedulingEvidence=event?'VERIFIED_NEWS':channel?'CHANNEL_BREAK':impulse?'VOLATILITY_IMPULSE':rejection?'CHANNEL_REJECTION':fallback?'LATE_SLOT_REVIEW':null;
      // Offline challenger only. No chart argument is supplied to the active scheduler.
      if(chart && !event){
        if(chart.priority) schedulingEvidence='STRUCTURE_REVIEW';
        else if(chart.blocker || chart.structure==='M5_GAP' || chart.structure.startsWith('FAILED_'))
          schedulingEvidence=fallback?'LATE_SLOT_REVIEW':null;
      }
      const missed=this.timeouts.get(symbol);
      if(missed && slotStart===missed.slotStart+2880 && m5>missed.closedBarTime &&
         now-missed.failedAt>=this.config.minGapSec && m5+300<=quote.time && now-m5<600 && !event)
        schedulingEvidence='NEW_BAR_AFTER_TIMEOUT';
      if(!schedulingEvidence)return stop('WAITING_OPPORTUNITY_OR_SLOT_FALLBACK');
    }
    if(this.total>=this.config.dailyLimit||(this.counts[symbol]||0)>=this.config.perSymbolLimit)
      return stop('DAILY_BUDGET_EXHAUSTED');
    if(prior.lastCall!=null&&now-prior.lastCall<this.config.minGapSec)return stop('RATE_LIMITED');
    if(event&&prior.lastNewsCall!=null&&now-prior.lastNewsCall<this.config.newsCooldownSec&&
       !freshM5)return stop('NEWS_COOLDOWN');
    this.total++;this.counts[symbol]=(this.counts[symbol]||0)+1;
    this.state.set(symbol,{m5,slotStart,lastCall:now,lastNewsCall:event?now:prior.lastNewsCall,
      seen:[...(prior.seen||[]),...verified.map(e=>e.id)].slice(-100),
      spike:spikeKey||prior.spike});
    this.diagnostics[symbol]={reason,at:now,schedulingEvidence};
    return {callAI:true,reason,symbol,slotStart,schedulingEvidence,referenceOnly:true,tradingEnabled:false,
      closedBarTime:m5,dataAsOf:now,requestsToday:this.counts[symbol]};
  }
  // Recover only before a model call has been attempted. The database claim
  // is still mandatory, even when a previous claim response was lost.
  releaseUnspent(trigger){
    if(!this.config.paced||!trigger||trigger.slotStart==null)return false;
    const prior=this.state.get(trigger.symbol);
    if(!prior||prior.slotStart!==trigger.slotStart||prior.lastCall!==trigger.dataAsOf||
       this.day!==new Date(trigger.dataAsOf*1000).toISOString().slice(0,10))return false;
    this.state.set(trigger.symbol,{...prior,m5:null,slotStart:null});
    this.total=Math.max(0,this.total-1);
    this.counts[trigger.symbol]=Math.max(0,(this.counts[trigger.symbol]||0)-1);
    return true;
  }
  report(){
    return {experimental:true,tradingEnabled:false,marketAdapter:'not_connected',
      newsAdapter:'not_connected',analysisMode:'shadow_only',
      scheduling:'event_driven',dailyLimit:this.config.dailyLimit,
      perSymbolLimit:this.config.perSymbolLimit,callsToday:this.total,utcDay:this.day,counts:{...this.counts},
      paced:this.config.paced,opportunityPaced:this.config.opportunityPaced,slotsPerSymbol:this.slotsPerSymbol,slotSeconds:this.config.paced?86400/this.slotsPerSymbol:null,
      lastBySymbol:{...this.diagnostics},durableReservationRequired:this.config.paced};
  }
}
