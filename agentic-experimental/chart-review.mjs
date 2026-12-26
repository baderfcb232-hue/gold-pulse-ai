import {routeReview} from './strategy-routes.mjs';
// Closed-candle review for the isolated Demo. No model or broker calls.
// This subset of the intent checks may disqualify a reading, never authorize one.
export const frames = {M5:300,M15:900,H1:3600,H4:14400};
const keys = Object.keys(frames);
const valid = Number.isFinite;
export function technicalBlock(features, trend, spread, limit) {
  const m = features?.M5;
  if (!m?.ema200Verified || keys.some(tf=>features[tf]?.status!=='INDICATORS_AVAILABLE'))
    return 'HISTORY_NOT_VERIFIED';
  if (!['UP','DOWN'].includes(trend) || keys.some(tf=>features[tf].emaDirection!==trend) ||
      !valid(m.ema200) || !valid(m.lastClose) ||
      (trend==='UP' ? m.lastClose<=m.ema200 : m.lastClose>=m.ema200)) return 'TREND_CONFLICT';
  if (!valid(m.rsi14) || (trend==='UP' ? m.rsi14<52||m.rsi14>70 : m.rsi14<30||m.rsi14>48))
    return 'RSI_UNFAVORABLE';
  if (!valid(m.atr14) || m.atr14<=0) return 'ATR_MISSING';
  if (!valid(spread)||spread<=0||!valid(limit)||spread>limit||spread>m.atr14*.25)
    return 'SPREAD_LIMIT';
  return null;
}

// The breakout and its test are judged against the same frozen prior 20 bars.
// A wick alone cannot confirm a break. A close back inside cancels it.
export function priceStructure(bars, m) {
  const a = bars.slice(-22);
  if (a.length!==22 || a.some((b,i)=>i>0 && b.time-a[i-1].time!==300))
    return 'M5_GAP';
  const prior=a.slice(0,20), prev=a[20], last=a[21], atr=m.atr14;
  if (!(atr>0)) return 'NO_RANGE';
  const hi=Math.max(...prior.map(b=>b.high)), lo=Math.min(...prior.map(b=>b.low));
  if (prev.close>hi && last.close<=hi) return 'FAILED_UP_BREAK';
  if (prev.close<lo && last.close>=lo) return 'FAILED_DOWN_BREAK';
  if (prev.close>hi && last.low<=hi+.15*atr && last.low>=hi-.35*atr && last.close>hi)
    return 'UP_RETEST';
  if (prev.close<lo && last.high>=lo-.15*atr && last.high<=lo+.35*atr && last.close<lo)
    return 'DOWN_RETEST';
  if (last.close>m.prior20High) return 'UP_BREAK';
  if (last.close<m.prior20Low) return 'DOWN_BREAK';
  if (last.high>m.prior20High && last.low<m.prior20Low) return 'BOTH_SIDES_REJECTED';
  if (last.high>m.prior20High) return 'HIGH_REJECTED';
  if (last.low<m.prior20Low) return 'LOW_REJECTED';
  if (last.low<=m.ema21 && last.close>m.ema8 && last.close>prev.high && last.close>last.open)
    return 'UP_PULLBACK';
  if (last.high>=m.ema21 && last.close<m.ema8 && last.close<prev.low && last.close<last.open)
    return 'DOWN_PULLBACK';
  return 'INSIDE_RANGE';
}

export function reviewChart(bars,features,spread,limit,routed=false) {
  const directions=Object.fromEntries(keys.map(k=>[k,features[k].emaDirection]));
  const short=directions.M5===directions.M15 ? directions.M5 : 'MIXED';
  const higher=directions.H1===directions.H4 ? directions.H1 : 'MIXED';
  const trend=short===higher && ['UP','DOWN'].includes(short) ? short : null;
  const structure=priceStructure(bars,features.M5);
  if(routed){
    const route=routeReview(bars,features,structure,spread,limit);
    return {directions,short,higher,structure,route,blocker:route.blocker,
      priority:!!route.choice&&route.choice.name!=='TREND',advisoryOnly:true};
  }
  const gate=technicalBlock(features,trend,spread,limit);
  // The mechanical gate deliberately groups both conditions. Explain the
  // actual conflict separately when all four EMA8/21 pairs already agree.
  const blocker=gate==='TREND_CONFLICT' && trend ? 'EMA200_CONFLICT' : gate;
  const priority=!blocker && [trend+'_RETEST',trend+'_PULLBACK'].includes(structure);
  return {directions,short,higher,structure,blocker,priority,advisoryOnly:true};
}

const ar={UP:'صاعد',DOWN:'هابط',MIXED:'متباين',FLAT:'أفقي',UNVERIFIED:'غير مؤكّد'};
const notes={
  AWAIT_RETEST:'ظهر كسر أولي. ننتظر تأكيدًا من شمعة مغلقة قبل طلب التحليل.',
  ROUTE_CONFLICT:'يوجد تعارض بين اتجاهات النماذج المؤكدة.',
  NO_CONFIRMED_SETUP:'لم تكتمل شروط أي نمط دخول حتى الآن.',
  TREND_CONFLICT:'اتجاه متوسطَي ٨ و٢١ غير موحّد على الفترات الأربع.',
  EMA200_CONFLICT:'الإغلاق على الخمس دقائق لم يؤكّد الاتجاه بالنسبة لمتوسط ٢٠٠.',
  SPREAD_LIMIT:'تكلفة السبريد مرتفعة بالنسبة للحركة المتاحة.',
  RSI_UNFAVORABLE:'مؤشر القوة النسبية خارج النطاق المقبول.',
  ATR_MISSING:'قياس التذبذب غير متاح.',
  HISTORY_NOT_VERIFIED:'سجل الشموع غير مكتمل.'
};
export function describeChart(r) {
  const context='الاتجاه على ٥ و١٥ دقيقة '+ar[r.short]+'، وعلى الساعة و٤ ساعات '+ar[r.higher]+'. ';
  if(r.route)return context+(notes[r.blocker]||'اكتمل فحص نمط '+r.route.choice.name+' الفني، ويحتاج إلى مراجعة المحلّل.');
  const risk = r.structure==='M5_GAP' ? 'فيه انقطاع في الشموع الأخيرة. ننتظر تسلسلًا متصلًا.'
    : r.structure.startsWith('FAILED_') ? 'رجع الإغلاق داخل النطاق بعد الكسر. ننتظر تأكيدًا جديدًا.'
    : r.blocker==='EMA200_CONFLICT' ? (r.short==='UP'?
      'الاتجاهات متفقة لكن آخر إغلاق لخمس دقائق لم يتجاوز متوسط ٢٠٠ صعودًا.':
      'الاتجاهات متفقة لكن آخر إغلاق لخمس دقائق لم ينزل تحت متوسط ٢٠٠.')
    : r.priority ? 'ظهرت إعادة اختبار أو عودة مع الاتجاه تستحق مراجعة المحلّل.'
    : notes[r.blocker] || 'المؤشرات متوافقة. ما زالت الفرصة بحاجة لمراجعة المحلّل.';
  return context+risk;
}

const iso=t=>new Date(t*1000).toISOString();
const feed=s=>JSON.stringify([s.brokerServer,s.brokerSymbol,s.accountLogin]);
const directionLabels=['UP','DOWN','FLAT','MIXED','UNVERIFIED'];
const patterns=['M5_GAP','NO_RANGE','FAILED_UP_BREAK','FAILED_DOWN_BREAK','UP_RETEST','DOWN_RETEST',
  'UP_BREAK','DOWN_BREAK','BOTH_SIDES_REJECTED','HIGH_REJECTED','LOW_REJECTED','UP_PULLBACK','DOWN_PULLBACK','INSIDE_RANGE'];
export function chartAudit(r) {
  if(!r||!directionLabels.includes(r.short)||!directionLabels.includes(r.higher)||
    !patterns.includes(r.structure)||(r.blocker!==null&&!Object.hasOwn(notes,r.blocker)))
    throw Error('INVALID_CHART_AUDIT');
  return {short:r.short,higher:r.higher,structure:r.structure,blocker:r.blocker};
}

// One symbol per instance. Only the current reading, counters and previous
// persisted decision are retained. Never feed free-form model text back in.
export function createChartWatch(routed=false) {
  let source=null,latest=null,previous=null,count=0,missed=0,lastSeen=0,unavailable=null;
  let firstReadCounts={},routeCounts={},reasonCounts={};
  function track(s,now,features,limit){
    if (source!==feed(s)) {
      source=feed(s);previous=null;latest=null;count=0;missed=0;firstReadCounts={};routeCounts={};reasonCounts={};
    }
    const bar=s.candlesM5.at(-1).time;
    lastSeen=s.timestamp;
    if(latest && bar<latest.bar){unavailable='REGRESSED_M5';return {error:unavailable};}
    for(const [k,d] of Object.entries(frames)){
      const a=s['candles'+k],end=a.at(-1).time+d;
      if(end>s.timestamp||now-end>=d||a.at(-1).time-a.at(-2).time!==d) {
        unavailable='WAITING_CURRENT_'+k;
        return {error:unavailable};
      }
    }
    unavailable=null;
    const chart=reviewChart(s.candlesM5,features,s.ask-s.bid,limit,routed);
    if (!latest||bar!==latest.bar) {
      const key=chart.blocker||'TECHNICAL_CHECKS_PASSED';
      firstReadCounts[key]=(firstReadCounts[key]||0)+1;
      if(chart.route){
        const {shared,choice,checks}=chart.route;
        if(choice)routeCounts[choice.name]=(routeCounts[choice.name]||0)+1;
        // Count every relevant reason once per first reading. Unrelated
        // missing patterns must not dominate the blocker counters.
        const causes=new Set(shared);
        for(const c of checks)if(!c.reasons.includes('PATTERN_ABSENT'))
          for(const code of c.reasons)causes.add(c.name+'_'+c.side+'_'+code);
        for(const code of causes)reasonCounts[code]=(reasonCounts[code]||0)+1;
      }
      if(latest)missed+=(bar-latest.bar)/300-1;
      count++;
    }
    latest={bar,chart};
    const prior=previous && bar>previous.bar && bar-previous.bar<=5400 ? previous : null;
    let sinceLastDecision=null;
    if(prior) {
      const n=(bar-prior.bar)/300, bars=s.candlesM5.slice(-n);
      if(bars.length===n&&bars.every((b,i)=>b.time===prior.bar+(i+1)*300)) {
        const closes=bars.map(b=>b.close);
        sinceLastDecision={stance:prior.stance,closedBars:n,priorStructure:prior.structure,
          directionChanged:keys.filter(k=>prior.directions[k]!==chart.directions[k]),
          closedAbovePriorRange:closes.some(c=>c>prior.high),closedBelowPriorRange:closes.some(c=>c<prior.low),
          endedInsidePriorRange:closes.at(-1)<=prior.high&&closes.at(-1)>=prior.low,
          changeInPriorAtr:prior.atr>0?Number(((closes.at(-1)-prior.close)/prior.atr).toFixed(3)):null};
      }
    }
    return {chart,sinceLastDecision};
  }
  function remember(s,features,chart,stance) {
    if (!chart||feed(s)!==source) return;
    const f=features.M5;
    previous={bar:f.lastClosedBarStart,stance,structure:chart.structure,directions:{...chart.directions},
      high:f.prior20High,low:f.prior20Low,close:f.lastClose,atr:f.atr14};
  }
  function report(now) {
    const age=lastSeen?now-lastSeen:null;
    const status=!lastSeen?'WAITING_FOR_DATA':age<0||age>10?'STALE_QUOTE':unavailable||
      (!latest||now>=latest.bar+600?'WAITING_CURRENT_M5':'OBSERVING');
    const fresh=status==='OBSERVING';
    return {status,reviewedBars:count,firstReadCounts:{...firstReadCounts},unobservedIntervals:missed,quoteAgeSeconds:age,
      ...(routed?{eligibleBySetup:{...routeCounts},observedReasons:{...reasonCounts}}:{}),
      lastClosedAt:latest?iso(latest.bar+300):null,nextCloseDueAt:fresh?iso(latest.bar+600):null,
      current:fresh?structuredClone(latest.chart):null,
      summaryAr:fresh?describeChart(latest.chart):status==='STALE_QUOTE'?
        'السعر متأخر. ننتظر تحديثًا جديدًا من المنصة.':'بانتظار سعر حديث وشموع مغلقة ومتتابعة من المنصة.',
      scope:'CURRENT_PROCESS_AND_FEED',executionAllowed:false};
  }
  return {track,remember,report};
}
