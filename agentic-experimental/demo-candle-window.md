# NABD Demo: recover complete candle history
Offline test: `node --test agentic-experimental/demo-candle-window.test.mjs`.
The existing observer's object payload is still accepted, so the receiver and
observer can be rolled out separately. The new observer uses signed compact
rows, at most 240 candles/frame, one symbol per request, alternating every 2s
(4s per symbol if the terminal keeps pace). It uses the existing Demo sensor
credential and does not support account orders. The existing 120 KB body bound,
freshness requirement and auth checks remain. No execution gates changed.

Release checklist (not executed by tests):
1. Use isolated Demo and prevent order submission during testing. Compile the
   observer in MetaEditor, and back up the current .mq5/.ex5. Keep the active
   installed observer and key until the replacement is ready.
2. Deploy the receiver only in Demo, verify that the existing observer still
   gets 202 and that its reported history remains truthful. Then install the
   updated observer with the existing Demo key (never store it in repo or chat).
   Do not run both observers for the same symbols.
3. Check HTTP 202 plus demoAccountVerified and candleCounts by symbol, quote
   age and no increased reject counts. Require at least 200 real closed bars in
   each timeframe for both symbols, then verify the next stored research cycle
   for each has a comparable baseline, not just a green service status.
4. H4 still uses completed sets of four contiguous H1 broker bars; verify H4
   time alignment against actual broker samples including any timezone change,
   and record any history gaps. No fabricated candles.
5. Roll back by restoring the old observer first, then the old receiver if
   necessary. No change is required to trading settings to verify candle flow.
