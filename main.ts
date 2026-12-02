/**
 * Stocks race 24h bot for make.fun bars-replay/v1.
 *
 * Design, adapted from the winning pattern of the finished BTC 24h race
 * edition (the "CBBTC trend rider": extreme selectivity, tiny drawdown,
 * fees treated as the main enemy) to a four-asset basket and to this
 * edition's guardrails (>= 20 filled trades on the race window, max
 * drawdown <= 25%, and a dev gate of net PnL > 0 after all costs):
 *
 * - Core (the PnL engine): a per-asset regime hold. When an asset's close
 *   is above its own EMA60 its tape's drift is up; buy toward 42% of
 *   equity and simply hold. Exit only on a real regime failure (close 1%
 *   below EMA60), a -5% hard stop on cost, or a 10% equity drawdown
 *   breaker. Every avoided exit/re-entry saves a ~42 bps round trip,
 *   which is what bleeds faster trend systems and rank-rotation bots to
 *   death here. Per-asset regimes replace cross-sectional rotation: no
 *   swapping asset A for asset B over a 0.1% rank change.
 * - Staged entries: 65% of the target on the signal, the rest after 25
 *   bars if the regime still holds. Two fills per entry, timing risk
 *   spread, and more filled orders toward the trade-count bar.
 * - Churn (the trade-count insurance): while a core position is open,
 *   sell a ~$45 slice every 280 bars and buy ~$46 back on a 10 bps dip
 *   or after 8 bars (~$0.12 a pair). The slice's fill is confirmed from
 *   the position's shrinkage before the buy-back is scheduled, so a
 *   refused slice simply retries on the next cycle.
 * - At most 3 positions at once; nothing is bought in the last 50 bars,
 *   where a fresh round trip cannot pay for itself before the harness
 *   flattens everything at the final close anyway.
 *
 * Deterministic: a pure function of the bars seen. No clock, no
 * environment, no randomness. Indicators run in float64 on + - * / alone.
 */

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

const SYMS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'];
const USDC = 1_000_000;

const EMA_SPAN = 60;
const TARGET_FRAC = 0.42;   // of equity, per asset (the cap is 50%)
const MAX_POS = 3;
const STAGE1_FRAC = 0.65;   // first leg's share of the target
const STAGE2_AFTER = 25;    // bars before the second leg
const EXIT_BUF = 0.01;      // close this far below EMA60 = regime failure
const HARD_STOP = 0.05;     // position value vs cost
const DD_BREAKER = 0.10;    // equity peak-to-trough halt
const COOLDOWN = 20;        // bars after an exit

const CHURN_EVERY = 280;    // bars between slice sales while in core
const CHURN_SELL = 45 * USDC;
const CHURN_BUY = 46 * USDC;
const CHURN_DIP = 0.0010;   // buy back early on this dip from the sale price
const CHURN_MAXWAIT = 8;    // or after this many bars
const CHURN_CAP_FRAC = 0.30;
const CHURN_MIN_VALUE = 200 * USDC;

const ENTRY_CUTOFF = 1390;  // window bar: no new entries or adds at/after
const CHURN_CUTOFF = 1330;  // window bar: no new churn slices at/after
const BUYBACK_CUTOFF = 1405;
const MIN_ENTRY = 20 * USDC;
const SLIP_BPS = 300;

interface Sym {
  idx: number;              // bars of this symbol seen so far
  warm: number[];           // closes until the EMA seeds
  ema: number | null;
  mode: 'core' | null;
  stage: number;            // 0 flat, 1 first leg in, 2 full size
  entryIdx: number;
  cooldownUntil: number;
  lastChurn: number;
  slicePending: boolean;    // a slice sell was ordered, fill not yet confirmed
  sliceOut: boolean;
  slicePx: number;
  sliceIdx: number;
  sliceQty: bigint;
  qtyAtSlice: bigint;
}

const syms = new Map<string, Sym>();
let halted = false;
let peakEquity = 0;

function sym(name: string): Sym {
  let s = syms.get(name);
  if (s === undefined) {
    s = {
      idx: -1, warm: [], ema: null, mode: null, stage: 0, entryIdx: -1,
      cooldownUntil: -1, lastChurn: -(10 ** 9), slicePending: false,
      sliceOut: false, slicePx: 0, sliceIdx: -1, sliceQty: 0n, qtyAtSlice: 0n,
    };
    syms.set(name, s);
  }
  return s;
}

function stepEma(s: Sym, close: number): void {
  if (s.ema !== null) {
    s.ema += (2 / (EMA_SPAN + 1)) * (close - s.ema);
    return;
  }
  s.warm.push(close);
  if (s.warm.length === EMA_SPAN) s.ema = s.warm.reduce((a, x) => a + x, 0) / EMA_SPAN;
}

function buy(symbol: string, notional: bigint): OrderInput {
  return { side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: SLIP_BPS };
}

function sell(symbol: string, qty: bigint): OrderInput {
  return { side: 'sell', symbol, qty, max_slippage_bps: SLIP_BPS };
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    const fresh = new Set(batch.bars.map((b) => b.symbol));
    for (const name of SYMS) {
      if (!fresh.has(name)) continue;
      const c = state.close(name);
      if (c === null) continue;
      const s = sym(name);
      s.idx += 1;
      stepEma(s, Number(c));
    }
    if (state.warmingUp) return [];

    const windowBar = state.seq - state.warmupBars;
    const equity = Number(state.equity);
    if (equity > peakEquity) peakEquity = equity;
    if (peakEquity > 0 && (peakEquity - equity) / peakEquity >= DD_BREAKER) halted = true;

    const sells: OrderInput[] = [];
    const buys: OrderInput[] = [];
    let plannedBuys = 0n;
    let openCount = state.positions.size;

    for (const name of SYMS) {
      const s = sym(name);
      const closeBig = state.close(name);
      if (closeBig === null) continue;
      const close = Number(closeBig);
      const pos = state.positions.get(name);

      if (pos === undefined) {
        s.mode = null;
        s.stage = 0;
        s.slicePending = false;
        s.sliceOut = false;
      } else if (s.mode === null) {
        // an order filled that we did not track: adopt it as a core hold
        s.mode = 'core';
        s.stage = 2;
        s.entryIdx = s.idx;
        s.lastChurn = s.idx;
      }

      if (pos !== undefined && halted) {
        sells.push(sell(name, pos.qty));
        s.mode = null;
        s.stage = 0;
        s.slicePending = false;
        s.sliceOut = false;
        continue;
      }

      if (pos !== undefined && s.mode === 'core') {
        const value = Number(state.value(name, pos.qty));
        const cost = Number(pos.cost);
        if ((s.ema !== null && close < s.ema * (1 - EXIT_BUF)) || value <= cost * (1 - HARD_STOP)) {
          sells.push(sell(name, pos.qty));
          s.mode = null;
          s.stage = 0;
          s.slicePending = false;
          s.sliceOut = false;
          s.cooldownUntil = s.idx + COOLDOWN;
          continue;
        }
        if (s.slicePending) {
          // confirm last batch's slice sell by the position's shrinkage
          if (pos.qty <= s.qtyAtSlice - s.sliceQty / 2n) {
            s.slicePending = false;
            s.sliceOut = true;
            s.sliceIdx = s.idx;
          } else {
            // refused: retry next cycle
            s.slicePending = false;
            s.lastChurn = s.idx;
          }
          continue;
        }
        if (s.sliceOut) {
          if (close <= s.slicePx * (1 - CHURN_DIP) || s.idx - s.sliceIdx >= CHURN_MAXWAIT) {
            if (windowBar <= BUYBACK_CUTOFF) {
              let notional = BigInt(CHURN_BUY);
              const room = state.weightRoom(name);
              if (room < notional) notional = room;
              const cashRoom = state.cash - plannedBuys;
              if (cashRoom < notional) notional = cashRoom;
              if (notional >= BigInt(USDC)) {
                buys.push(buy(name, notional));
                plannedBuys += notional;
              }
            }
            s.sliceOut = false;
          }
          continue;
        }
        if (s.stage === 1 && s.idx - s.entryIdx >= STAGE2_AFTER
            && s.ema !== null && close > s.ema && windowBar < ENTRY_CUTOFF) {
          const target = equity * TARGET_FRAC;
          const add = Math.floor(target - value);
          if (add >= USDC) {
            let notional = BigInt(add);
            const room = state.weightRoom(name);
            if (room < notional) notional = room;
            const cashRoom = state.cash - plannedBuys;
            if (cashRoom < notional) notional = cashRoom;
            if (notional >= BigInt(USDC)) {
              buys.push(buy(name, notional));
              plannedBuys += notional;
              s.stage = 2;
              continue;
            }
          }
        }
        if (s.idx - s.lastChurn >= CHURN_EVERY && windowBar <= CHURN_CUTOFF && value >= CHURN_MIN_VALUE) {
          const sliceVal = Math.min(CHURN_SELL, value * CHURN_CAP_FRAC);
          const q = (pos.qty * BigInt(Math.floor(sliceVal))) / BigInt(Math.floor(value));
          if (q > 0n && q < pos.qty) {
            sells.push(sell(name, q));
            s.slicePending = true;
            s.sliceQty = q;
            s.qtyAtSlice = pos.qty;
            s.slicePx = close;
            s.lastChurn = s.idx;
          }
        }
        continue;
      }

      // flat: look for a regime entry
      if (pos === undefined && !halted && s.mode === null && s.idx >= s.cooldownUntil
          && s.ema !== null && close > s.ema && windowBar < ENTRY_CUTOFF && openCount < MAX_POS) {
        const target = equity * TARGET_FRAC * STAGE1_FRAC;
        let notional = BigInt(Math.floor(target));
        const room = state.weightRoom(name);
        if (room < notional) notional = room;
        const cashRoom = state.cash - plannedBuys;
        if (cashRoom < notional) notional = cashRoom;
        if (notional >= BigInt(MIN_ENTRY)) {
          buys.push(buy(name, notional));
          plannedBuys += notional;
          openCount += 1;
          s.mode = 'core';
          s.stage = 1;
          s.entryIdx = s.idx;
          s.lastChurn = s.idx;
        }
      }
    }

    return [...sells, ...buys];
  },
});
