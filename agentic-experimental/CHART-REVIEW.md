# Continuous chart review on the isolated Demo

The observer reads authenticated broker data on M5, M15, H1 and H4. It counts each distinct recent M5 close per feed. A rapid second quote can refresh spread information without incrementing the count. A quote older than 10 seconds, a lagging frame or an incomplete latest pair suppresses the current reading. Missing intervals may include market closures. The chart counter and short-term memory reset on restart or feed change.

The primary scheduler still has one slot per 48-minute UTC window per market and needs a durable reservation. An unused local reservation can be released before an attempt. An actual request or previously claimed database slot cannot be repeated. The FUSION comparison has a separate maximum of eight requests per day. Both results need a fresh quote from the original feed before scoring. The added 15-second wait only affects that comparison.

The model receives a summary of range breaks, retests, failed breaks, direction changes and movement relative to the prior ATR. Only successfully journaled decisions on the same feed contribute context. The maximum comparison window is 90 minutes and requires consecutive intervening M5 closes. Missing reference data stays unavailable. The model cannot send broker commands.

The read-only auto-brain status includes a chartWatch entry per market. The profitability status adds waitReview for V10 decisions. This compares the original WAIT against the M5/M15 direction known at the time and a stricter subset including the higher timeframes and technical gates. Neither uses the future winner to assign the direction. The R figures model the quoted sides, assumed commissions and slippage at the model horizon. They can overlap, omit unscored gaps and do not measure broker profitability. Live news remains unverified.

## Offline check

Run from agentic-experimental using Node 24 and an MT5 tab-separated M5 export with date, time, OHLC, tick volume, volume and spread. The price point is 0.01. Supply a fixed broker offset and a chronological split date. Vary offsets separately when a historical clock mapping is missing.

```sh
node chart-replay.mjs XAUUSD /path/to/gold.csv 2 2026-05-24
node chart-replay.mjs BTCUSD /path/to/bitcoin.csv 2 2026-05-24 1.5
```

The comparison uses only completed higher bars built from consecutive M5 candles and skips warmup, incomplete paths and missing windows. It compares short-frame agreement, four-frame agreement, aligned retests or pullbacks and two review schedules with the same price checks. The alternative review timing is offline only. Each independent book enters at the next M5 open and uses the prior spread as an estimate. Slippage is 10% of spread per side, the round trip fee is 0.05R and risk sizing is 0.4% of the current theoretical balance before costs. The optional multiplier stresses all three costs. Stop distance is 1.5 ATR, target distance is 2R for gold and 3R for Bitcoin, with a maximum of 12 bars. Same-bar ties use the stop first. One position per book, six Bitcoin or eight gold entries per UTC day and a 2% closed-loss cut-off are research assumptions. Each period starts at 2,000 USD. No contract sizing, trade latency, tick sequence, AI predictions or broker executions are recreated. The drawdown is based on closed positions. A chronological split does not make a previously used dataset unseen.
