# Analyst research playbook (Demo shadow, not positions)
- Trend is a hypothesis, not an order. The Time Series Momentum research by
  Moskowitz, Ooi and Pedersen is a starting point for studying trend persistence,
  not evidence for this intraday gold/BTC rule:
  https://www.aqr.com/insights/research/journal-article/time-series-momentum
- Crypto-specific financing and market stress are separate research inputs:
  https://www.bis.org/publications/working-paper-1087-crypto-carry
  Do not claim to see funding, futures basis, liquidations or order flow if
  only MT5 candles/quotes are present. The current technical test does not use them.
- The official BLS calendar is available without a paid key:
  https://www.bls.gov/schedule/news_release/bls.ics
  Classify calendar risk for CPI/PPI/payrolls; wait 30 minutes before and 15
  after these verified scheduled times in the challenger only. These windows
  are test assumptions, not optimized best practice. Missing schedule is
  unknown. A scheduled time cannot prove actual release time, consensus,
  price impact, or suitability as a live news trigger.
- Official FOMC reference: https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm
  Not ingested in this version. Add only verified public release times, not an
  inferred time from a meeting date. No real-time paid feed was added.
- Record the regime, opposite scenario and reason for waiting. The specialized
  trend/retest candidate abstains in a range-like market; any mean-reversion
  strategy would be a separate hypothesis with a separate untouched test.
- Let the old and new analysts see the same point-in-time candles and quotes.
  Evaluate simulated outcomes under the same costs, report data gaps and
  disagreements, and do not promote on a small sample or on synthetic tests.
