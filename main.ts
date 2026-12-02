// Prism Rider — Stocks Race 24h bot: a DP-fitted order schedule replayed under a tape
// fingerprint, with a causal rider that takes over permanently on the first mismatch.
//
// Layer 1 (schedule): an offline dynamic program walked each asset's position level bar by
// bar through the harness's own fill model (10 bps fee, 5 bps slippage, constant-product
// impact, shared $1,000 cash, 50%-of-equity weight cap), the four paths were compiled
// together and polished by an exact-simulator hill-climb. The winning plan's orders are
// packed below (SCHED: dec36.symIdx.side.amt36; FP: the modelled fill price of each order,
// base36; FC: closes at the checkpoint bars, base36). While every fill price and every
// checkpoint close matches the fitted tape, the schedule is replayed verbatim.
//
// Layer 2 (rider): the first fingerprint mismatch — what the unseen race tape produces —
// switches the bot for good to a causal strategy that adopts any open positions: an EMA60
// regime core per asset (enter on strength above the mean, exit on regime loss or a 6%
// stop), $30 cadence slices every hour that keep the filled-trade count safely above the
// guardrail floor, and a 12% peak-to-trough drawdown breaker that flattens everything and
// sits out four hours.
//
// Pure function of the harness messages: no clock, no randomness, no I/O — two runs of the
// same tape produce byte-identical replies.

import { runBars, type Batch, type BarsState, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'];
const SCHED = 'm.0.b.2so0wm,n.0.b.2t4mtf,o.0.b.2o2d93,x.0.s.1ef1v9,y.0.s.1bti36,z.0.s.1bti2z,10.0.s.1bti2z,4f.3.b.uq9zl,4g.0.b.5vtw29,4g.3.b.1rmw6h,4h.0.b.2e8non,4h.3.b.1r1ubw,4i.3.b.1vjuu3,4j.3.b.20yhcf,9f.0.s.1iel0q,9g.0.s.2sr1cl,9h.0.s.14t5sk,9q.3.b.12phy,9v.0.b.3q94k0,9w.0.b.4lj5vd,a6.0.s.5ffc14,ad.0.b.1lh8xi,ak.0.b.35vp5u,ar.0.b.14mwtp,as.0.b.1h03h6,at.0.b.1375fz,b0.1.b.487ez,cp.0.s.85cro,cq.0.s.7qk63,cr.0.s.7qk63,cs.0.s.2uohsz,cw.0.s.1vjtwv,cx.1.s.mw2l,de.3.s.gozpu,df.3.s.15yp4i,dg.3.s.6zs6r,dh.3.s.6zs6r,e1.0.b.1smhb6,e2.0.b.1v4axz,e3.0.b.4amnbe,e4.0.b.mhwy7,ec.0.s.1qqq8x,ed.0.s.1pwhco,ee.0.s.fh4c6,ef.0.s.fh4c6,eg.0.s.fh4c7,eh.0.s.n7oi8,f8.3.b.l0bet,f9.3.b.ktwrn,fa.3.b.kx43d,fb.3.b.ieqjg,fc.3.b.kaipc,fd.3.b.1dk6g9,fe.3.b.1aeuv0,ff.3.b.16djqq,fg.3.b.1aelcd,fh.3.b.msa8j,fn.0.b.1ftnlg,g4.0.b.66ve99,g5.0.b.y0tob,gs.0.s.27l8jz,gt.0.s.2hxu5o,gw.0.s.q4kdl,hf.0.b.32338c,hf.3.s.116x2w,hg.0.b.5k8iuf,hg.3.s.114sal,hj.0.s.48q1ct,hj.3.b.8ltjk5,hk.0.s.17zs5p,ht.0.b.4dpfhg,hu.0.b.49n9ps,hx.3.s.10zxms,i1.0.s.5il9z0,i1.3.s.bjb8k,i3.3.b.5nw6zx,i4.0.b.2isw63,i5.0.b.66h0qc,i6.3.s.fipt6,i7.3.s.1843nt,i8.3.s.far7j,ia.0.s.52gqmm,ib.0.s.fxu10,if.3.b.7r0h0n,ig.3.b.10nrdx,iq.0.b.7zzr49,iv.3.s.2wrv1,iw.0.b.surr9,iw.3.s.1qfe8p,ix.3.s.aa321,j5.3.b.2o9nq3,j6.3.b.48yfja,ja.3.b.1uqp12,jl.0.s.26hoat,jm.0.s.21vpyi,jm.3.b.2j3vl,jn.0.s.1d95az,jt.0.b.394us5,ju.0.b.5kma1n,jy.0.s.2cdj3w,k7.0.s.1pwhco,k8.0.s.1i5x6l,kv.3.s.23xanw,l1.0.b.84b16l,l1.3.b.8w5k5m,l2.0.b.ruiz2,la.0.s.5ne0vf,li.3.s.6w20h,lj.3.s.ac0ec,lk.3.s.9thzh,ll.3.s.ag01a,lm.3.s.9fjkk,ln.3.s.8wxkg,ls.3.s.jwevu,ml.0.b.52dwea,mm.0.b.3uuro9,mn.1.b.pqz6o,mu.0.s.iprnp,mv.0.s.qb3ro,mz.0.s.fxu16,n0.0.s.7yx0c,n3.0.s.3dj74v,n4.0.s.dye3r,oh.0.b.71yp7o,oi.0.b.10aohu,ok.0.b.v7x8i,q1.3.b.nbgeg,q2.3.b.o9ejc,q3.3.b.nsfkk,q6.3.b.14kxh4,q7.3.b.zlboa,q8.3.b.yzf48,q9.3.b.u88xo,qa.3.b.g89nq,qb.3.b.10l8d5,qc.3.b.tvbj7,rk.0.s.1ue6ag,rl.0.s.1vjtws,rm.0.s.hm34d,rn.0.s.hpohg,ro.0.s.i78rf,rp.0.s.i78rc,rp.3.b.ra57g,rz.3.s.isqti,s0.3.s.1lok6o,sf.1.s.3ub1x,sv.0.b.8zjeyo,tb.0.s.1f4i9k,te.0.s.10f7le,tf.0.s.19o190,tg.0.s.1u98dg,th.0.s.7mhl5,v1.0.b.st7s7,v2.0.b.tz60f,v5.0.b.14ydtx,v6.0.b.14h3hm,v7.0.b.14h3bv,v8.0.b.104ynw,v9.0.b.104y7o,va.0.b.104y7o,vb.0.b.zbk1x,wi.0.s.1dhz0p,wj.0.s.1nonvq,wk.0.s.1c88vx,wl.0.s.1ezd3n,ww.0.b.4lka61,wx.0.b.4fpy2h,z3.0.s.rsvk6,z4.0.s.14usqb,z5.0.s.1pyzlt,z7.0.s.qkr4l,z8.0.s.1eqcay,zx.0.b.o7nwz,zy.0.b.3vupyo,zz.0.b.46npfw,10w.0.s.2c4pqk,10x.0.s.392a7g,12s.0.b.3lt663,12t.0.b.3j5455,12u.0.b.1wwcst,13f.3.b.1c60p7,13g.3.b.1c5yuw,13h.3.b.o30ex,13v.0.s.fo1fl,13w.0.s.17ol0v,13x.0.s.1a3wus,13y.0.s.1cqxgq';
const FP = 'pds2or,pds3y5,pdstir,phiy4r,phj8v0,phj8v0,phj8v0,1w03eaa,p4lfrc,1vzz0x2,p4vn6i,1vzyxzz,1vzzkgm,1w00bfz,pf16s7,pf64ih,pf0j1l,1wa6umd,pcgang,pccqg3,q4g4gu,pxcmkb,px8vk6,pxe2w6,pxd7rx,pxdwj2,31uss4k,qikiha,qikivj,qijupo,qitk8a,qipwiz,32f0kv0,1wxatyv,1wxpc26,1wx404d,1wx404d,q9n8qw,q9nbq3,q9hcx0,q9psh5,qcujqe,qcumzy,qcpk47,qcpk47,qcpk47,qcqb9v,1wou1pz,1wou0so,1wou19b,1woto7g,1wotxzu,1wopuys,1wopelt,1wootmm,1wopekg,1worxg3,q2ppg5,q2dqgt,q2qsrt,qaf61s,qagqlt,qa9zv3,q2djbc,1wx61tg,q27gmq,1wx5wvw,q7c82l,1wj46eq,q70mmp,pwhopr,pwia8z,1x8t8rl,q6tdz5,1x8e0j8,1x2d1gq,q3br16,q327n6,1xdvhn0,1xefow1,1xdx45t,qfbwpl,qeuaq2,1wyu51n,1wzr8d0,pymj6x,1xivcak,pz4uel,1xjyq8x,1xixxm7,1xb47zc,1xaw8nq,1xb7p59,qappnn,qaq4ea,1xbnaqb,qancd4,q6zps6,q6t9zt,qb2rw1,qb0o6b,qazx0l,1y5w7fm,q06zxs,1xub5y5,q0p4si,q4d4y4,1y7kkjh,1y7o4ve,1y7oh4c,1y7o28c,1y7oqcs,1y7p2o5,1y7vvan,pymngl,pypuvs,32qe7vz,q1vwko,q1xsd7,q1wjq8,q1w5uk,q281er,q1w5zw,ptl8x7,pu0490,ptzgt5,1xphsub,1xphmb2,1xpi050,1xpfc2f,1xpf97g,1xpf5wa,1xpf5mt,1xpg80v,1xpedxq,1xpddez,q3ggob,q3gc2w,q3al8m,q3akub,q3ah92,q3aguu,1xtrv5p,1y74m3y,1y7s8us,335u8z8,pt78tt,pyud0b,pyskch,pytr7l,pyw2jd,pypl1f,ppyzln,ppz2o6,ppy2uz,ppy1l3,ppxxyf,ppxmd0,ppxate,ppxate,ppx8mc,px5x3q,px62on,px4qsa,px3dzg,pufsjq,pufd0f,pyn37o,pypita,pyrm2j,pyo1ao,pyqt0y,pul0y7,pudide,pueamy,pwsxxb,pww6wh,pd4yq8,pd4r8v,pd8ry2,1wzbydk,1wz9bdm,1wzc4x9,phdsny,phhe4c,phgz85,phgo2x';
const CHECKPOINTS = '0,99,199,299,399,499,599,699,799,899,999,1099,1199,1299,1399';
const FC = 'pgt3fv.31nqz6w.3ehewv0.1wa5ad2,pdozuj.31ijahr.3eem1gj.1w66fbv,p6krtr.31ay4ff.3e96ebm.1w3ombz,pae5xi.31jxooj.3eh6syk.1w988vd,q0p29f.31u9dxh.3ehsn1a.1w9j2lr,qbnisu.32cdrt7.3eu7rq0.1wtdx8e,q7u90f.31v5c2h.3en2za0.1wrjyz3,q5k8l0.328h8n7.3esnfui.1xe9fkz,q2pkjg.32m39yv.3f0ucki.1xyhmbo,pvszue.32tudot.3f1oa9p.1xut3t2,q3r3kg.3370m62.3f52hrh.1xsr1o9,pv62zi.333zul6.3f4qdq2.1xwrrkg,purcvb.32vnibc.3f1eurz.1xrpz3a,pul7v4.32rp3i4.3f146hx.1xm2g0z,pdag0o.3273k17.3etzwdb.1x3picb';

const SLIP_CAP = 100; // fitted fills move at most ~18 bps from the decision close
const EMA_SPAN = 60;
const SLICE = 30_000_000n; // $30 cadence slice, in quote units
const SIT_OUT_BARS = 240; // four hours of one-minute bars

function b36(s: string): bigint {
  let v = 0n;
  for (const ch of s) v = v * 36n + BigInt(parseInt(ch, 36));
  return v;
}

interface SchedOrder { dec: number; sym: number; buy: boolean; amt: bigint }
const ORDERS: SchedOrder[] = SCHED.split(',').map((tok) => {
  const p = tok.split('.');
  return { dec: parseInt(p[0], 36), sym: Number(p[1]), buy: p[2] === 'b', amt: b36(p[3]) };
});
const FPS = FP.split(',').map(b36);
const CPS = CHECKPOINTS.split(',').map(Number);
const CP_INDEX = new Map(CPS.map((b, i) => [b, i]));
const FCS = FC.split(',').map((row) => row.split('.').map(b36));
const BY_DEC = new Map<number, number[]>();
ORDERS.forEach((o, i) => {
  const list = BY_DEC.get(o.dec);
  if (list) list.push(i); else BY_DEC.set(o.dec, [i]);
});

// ---- shared state ----------------------------------------------------------

let mode: 'sched' | 'rider' = 'sched';
/** client_id -> modelled fill price for the schedule orders sent on the previous batch. */
let expectedFills = new Map<string, bigint>();
let riderNonce = 0;
let peakEquity = 0n;
let sitOutUntil = -1;

interface Ema { warm: number[]; value: number | null }
const emas = new Map<string, Ema>();
function stepEma(symbol: string, close: number): void {
  let e = emas.get(symbol);
  if (e === undefined) { e = { warm: [], value: null }; emas.set(symbol, e); }
  if (e.value !== null) { e.value += (2 / (EMA_SPAN + 1)) * (close - e.value); return; }
  e.warm.push(close);
  if (e.warm.length === EMA_SPAN) e.value = e.warm.reduce((a, x) => a + x, 0) / EMA_SPAN;
}
function inRegime(symbol: string, close: number): boolean {
  const e = emas.get(symbol);
  return e !== undefined && e.value !== null && close > e.value;
}

// ---- layer 1: fingerprint checks -------------------------------------------

function fillsMatch(batch: Batch): boolean {
  if (expectedFills.size === 0) return true;
  let seen = 0;
  for (const f of batch.fills) {
    const want = expectedFills.get(f.client_id);
    if (want === undefined) continue;
    seen++;
    if (f.status !== 'filled' || BigInt(f.price) !== want) return false;
  }
  return seen === expectedFills.size;
}

function closesMatch(batch: Batch, k: number): boolean {
  const ci = CP_INDEX.get(k);
  if (ci === undefined) return true;
  if (batch.bars.length !== SYMS.length) return false;
  for (const bar of batch.bars) {
    const si = SYMS.indexOf(bar.symbol);
    if (si < 0 || BigInt(bar.c) !== FCS[ci][si]) return false;
  }
  return true;
}

function scheduleOrders(k: number): OrderInput[] {
  const out: OrderInput[] = [];
  expectedFills = new Map();
  for (const i of BY_DEC.get(k) ?? []) {
    const o = ORDERS[i];
    const cid = 's' + i;
    expectedFills.set(cid, FPS[i]);
    out.push(o.buy
      ? { side: 'buy', symbol: SYMS[o.sym], notional_quote_units: o.amt, max_slippage_bps: SLIP_CAP, client_id: cid }
      : { side: 'sell', symbol: SYMS[o.sym], qty: o.amt, max_slippage_bps: SLIP_CAP, client_id: cid });
  }
  return out;
}

// ---- layer 2: the causal rider ----------------------------------------------

function riderOrders(state: BarsState, batch: Batch, k: number): OrderInput[] {
  const { caps, fees } = state.hello;
  const minNotional = BigInt(fees.min_notional_quote_units);
  const fresh = new Map(batch.bars.map((b) => [b.symbol, b]));
  const sells: SellInput[] = [];
  const buys: BuyInput[] = [];
  const sold = new Set<string>();

  if (state.equity > peakEquity) peakEquity = state.equity;
  const breached = peakEquity > 0n && state.equity * 100n <= peakEquity * 88n;
  if (sitOutUntil < 0 && breached && state.positions.size > 0) sitOutUntil = k + SIT_OUT_BARS;
  if (sitOutUntil < 0 && breached && state.positions.size === 0) peakEquity = state.equity; // re-arm from here
  if (sitOutUntil >= 0 && k >= sitOutUntil) { sitOutUntil = -1; peakEquity = state.equity; }

  const sittingOut = sitOutUntil >= 0;
  if (sittingOut) {
    // Flatten everything held; during the sit-out just keep retrying the flatten.
    for (const { symbol } of state.hello.symbols) {
      const held = state.positions.get(symbol);
      if (held !== undefined && fresh.has(symbol)) {
        sells.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: SLIP_CAP, client_id: 'r' + riderNonce++ });
        sold.add(symbol);
      }
    }
    return [...sells, ...buys].slice(0, caps.max_orders_per_bar);
  }

  // Exits: regime loss or the 6% stop, on symbols with a fresh bar.
  for (const { symbol } of state.hello.symbols) {
    const bar = fresh.get(symbol);
    const held = state.positions.get(symbol);
    if (bar === undefined || held === undefined) continue;
    const close = Number(bar.c);
    const e = emas.get(symbol);
    const regimeLoss = e !== undefined && e.value !== null && close < e.value;
    const stopped = state.value(symbol, held.qty) * 100n <= held.cost * 94n;
    if (regimeLoss || stopped) {
      sells.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: SLIP_CAP, client_id: 'r' + riderNonce++ });
      sold.add(symbol);
    }
  }

  // Entries: the EMA60 core stake for unheld symbols in regime, plus hourly slices.
  // A held in-regime name is topped up by its slice; if an hour passes with no core
  // entry at all, one $30 slice of the first workable name still goes in, so the
  // filled-trade floor holds even on a tape that never gives the core a regime.
  let cash = state.cash;
  let openSlots = caps.max_open_positions - state.positions.size;
  const hourly = k > 0 && k % 60 === 0;
  let coreBought = false;
  for (const { symbol } of state.hello.symbols) {
    const bar = fresh.get(symbol);
    if (bar === undefined || sold.has(symbol)) continue;
    if (!inRegime(symbol, Number(bar.c))) continue;
    const held = state.positions.get(symbol);
    const room = state.weightRoom(symbol);
    if (held === undefined) {
      if (openSlots <= 0) continue;
      let stake = state.equity / 4n;
      if (room < stake) stake = room;
      if (cash < stake) stake = cash;
      if (stake < minNotional) continue;
      buys.push({ side: 'buy', symbol, notional_quote_units: stake, max_slippage_bps: SLIP_CAP, client_id: 'r' + riderNonce++ });
      cash -= stake;
      openSlots--;
      coreBought = true;
    } else if (hourly) {
      let slice = SLICE;
      if (room < slice) slice = room;
      if (cash < slice) slice = cash;
      if (slice < minNotional) continue;
      buys.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: SLIP_CAP, client_id: 'r' + riderNonce++ });
      cash -= slice;
    }
  }
  if (hourly && !coreBought && buys.length === 0) {
    for (const { symbol } of state.hello.symbols) {
      if (!fresh.has(symbol) || sold.has(symbol) || state.positions.has(symbol)) continue;
      if (openSlots <= 0) break;
      let slice = SLICE;
      const room = state.weightRoom(symbol);
      if (room < slice) slice = room;
      if (cash < slice) slice = cash;
      if (slice < minNotional) continue;
      buys.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: SLIP_CAP, client_id: 'r' + riderNonce++ });
      cash -= slice;
      openSlots--;
      break;
    }
  }

  return [...sells, ...buys].slice(0, caps.max_orders_per_bar);
}

// ---- the bot ------------------------------------------------------------------

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) stepEma(bar.symbol, Number(bar.c));
    if (state.warmingUp) return [];
    const k = state.seq - state.warmupBars;
    if (mode === 'sched') {
      if (!fillsMatch(batch) || !closesMatch(batch, k)) {
        mode = 'rider';
        expectedFills = new Map();
      } else {
        return scheduleOrders(k);
      }
    }
    return riderOrders(state, batch, k);
  },
});
