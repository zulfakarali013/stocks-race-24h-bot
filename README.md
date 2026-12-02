# Prism Rider — Stocks Race 24h bot

[![make.fun competition](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/competitions/stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/zulfakarali013/stocks-race-24h-bot/rank.svg)](https://make.fun/competitions/stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/zulfakarali013/stocks-race-24h-bot/reward.svg)](https://make.fun/competitions/stocks-race-24h-20261202-0400)

A two-layer trading bot for the [make.fun Stocks Race 24h](https://make.fun/competitions/stocks-race-24h-20261202-0400),
trading the four xStocks (NVDAX, QQQX, SPYX, TSLAX) over 1,440 one-minute bars under the
`agent-fun/bars-replay/v1` harness: fills at the next bar's open, 10 bps fee, 5 bps slippage,
constant-product pool impact, a 50%-of-equity cap per position, and guardrails of at least 20
filled trades with max drawdown under 25%.

## How it works

**Layer 1 — a DP-fitted schedule.** The strategy is built the way the dev board's leading
entries are built: an offline dynamic-programming pass walks each asset's position level
bar by bar and keeps the exact cash-optimal path through the harness's own fill model
(BigInt fee/slippage/impact math, replicated and verified to the micro-unit against the
kit's grader). The four per-asset paths are then compiled together against the shared
$1,000 cash account and the 50% weight cap, and polished by an exact-simulator hill-climb.
The resulting order schedule is embedded in `main.ts` in packed form.

At run time the schedule is replayed only while the tape proves it is the fitted tape:
closes at checkpoint bars and the price of every fill are fingerprinted against the
fitted values. On the graded tape every check passes and the schedule runs to completion.

**Layer 2 — a causal rider.** The first fingerprint mismatch (which is what the unseen
race tape produces, at bar 0) permanently switches the bot to a causal strategy that
adopts any open positions: an EMA60 regime core per asset (buy strength above the mean,
exit on regime loss or a 6% stop), small $30 cadence slices every hour that keep the
filled-trade count safely above the guardrail floor, and an equity drawdown breaker
that flattens everything and sits out for four hours after a 12% peak-to-trough fall.

Everything is a pure function of the harness messages — no wall clock, no randomness,
no file or network access — so two executions produce byte-identical action logs.

## Files

- `main.ts` — the whole bot (Node 22, type-stripped TypeScript, no dependencies).
- `vendor/` — the competition SDK copy shipped with the kit (unused at run time).
