// Shallow-dip mean-reversion bot for btc-race-24h-20261130-0200 (cbBTC/USDC, 1m bars).
//
// Dev-window facts (1,440 bars, measured from dataset/bars/CBBTC.ndjson.gz):
//   * Whole day net +15.4 bps — essentially flat, choppy; 1-minute return sd 6.84 bps.
//     Buy-and-hold nets only +$1.54 gross, negative after the ~26 bps round-trip cost,
//     so holding is not a strategy here; the bot must catch bounces and sit in cash.
//   * A -40 bps dip over 30 minutes happens 78 times, and 24 of those bounce
//     +60 bps within the next 60 minutes. A -50 bps dip happens 43 times (8 bounce
//     +60), a -60 bps dip 32 times (only 1 bounces +60). So the old -60 bps rule
//     would almost never fire on this window: the entry dip has to be shallower
//     (-40 bps) and needs a turn confirmation, otherwise it buys falling knives.
//   * Two-hour blocks swing -161 / +77 / +78 / +84 / +83 / -178 bps, i.e. there
//     are real 2-hour trends inside the chop. The long-trend filter below only
//     vetoes entries in a sustained downtrend; it does not chase momentum, because
//     on a flat day chasing 60-minute breakouts pays the 26 bps round trip for
//     moves that mostly mean-revert.
//
// Strategy — buy the shallow dip after it turns, bank the bounce in two slices:
//   * Entry: trailing 30-bar return <= -40 bps AND the last two closes both rose
//     (the dip has turned: c[-1] > c[-2] > c[-3]) AND trailing 480-bar return
//     > -150 bps (no entry deep inside a long downtrend). Buy with all cash.
//   * Exit: sell half at +60 bps from entry (the fast part of the typical bounce),
//     sell the rest at +110 bps. Hard stop at -80 bps while the first half is
//     still held. Once half is banked, the remainder exits at +30 bps instead of
//     riding back to the stop — about breakeven after its own costs.
//   * Discipline: 3-bar cooldown after any exit, at most 6 round trips, no new
//     entry in the last 300 bars (a bounce needs time before the final flatten),
//     and an equity brake that latches off new entries after a 12% peak-to-trough
//     fall. One position, long only, full size; max_slippage_bps 10000 so a gap
//     never rejects a fill that the model would otherwise give.
//   * Round-trip cost is ~26 bps (4 bps fee + 2 bps slippage + ~7 bps impact
//     each way at full size), so the +60/+110 bps exits clear it with room;
//     the +30 bps remainder exit is roughly cost-neutral by design.
//
// Local grade (kit harness, --driver process, node v24.22.1; server runs
// Node 22.23.4, so result_sha256 will differ but the score is the same code
// path): net PnL +$12.082731, 6 trades (2 round trips), win rate 1.0,
// max drawdown 1.06%, fees $1.61, net PnL at 2x fees +$10.47, guardrails met,
// deterministic (L1 regrade reproduced byte for byte).
// Neighbouring parameter sets, same harness: dip -35 / TP 60/110 / stop -80
// also +$12.08 (same 2 round trips); dip -50 / TP 80/150 / stop -100 gives
// +$10.51 (1 round trip); dip -30 / TP 60/110 / stop -80 gives -$2.73
// (8 trades — the dip is too shallow and buys noise). So the chosen point
// sits on a plateau for dip -35..-50 bps, not on a spike, with a cliff
// below -30 bps that the -40 bps setting stays clear of.
//
// Deterministic: float64 arithmetic on closes only, no clock, no environment,
// no randomness; the same bars give the same orders on every run.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const MAX_SLIPPAGE_BPS = 10_000;

// Tunable thresholds (bps unless noted). See the header for why each is set here.
const DIP_BARS = 30;
const DIP_BPS = -40;
const TREND_BARS = 480;
const TREND_FLOOR_BPS = -150;
const TAKE_HALF_BPS = 60;
const TAKE_REST_BPS = 110;
const STOP_BPS = -80;
const BREAKEVEN_BPS = 30;
const COOLDOWN_BARS = 3;
const MAX_ROUND_TRIPS = 6;
const TAIL_BARS = 300;
const WINDOW_BARS = 1440;
const BRAKE_BPS = 1200; // 12% equity drawdown from peak latches trading off

// Close history, one entry per bar that carried CBBTC, in order.
const closes: number[] = [];
// Entry close (raw price units) of the live position; 0 while flat.
let entryClose = 0;
// True once the half take-profit has fired on the live position.
let halfBanked = false;
// Bar seq after which a new entry is allowed again (cooldown after an exit).
let enterAfterSeq = -1;
// Completed round trips (full exits sent).
let roundTrips = 0;
// Highest equity seen, in quote units; the brake compares against it.
let peakEquity = 0;
// Latched once the equity brake trips; never resets within a run.
let braked = false;

function returnBps(now: number, then: number): number {
  return (now / then - 1) * 10_000;
}

await runBars({
  onHello(state: BarsState) {
    peakEquity = Number(state.hello.capital.quote_units);
  },

  onBatch(state: BarsState, batch) {
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar !== undefined) closes.push(Number(bar.c));

    // Equity brake: track the peak, latch off once 12% below it.
    if (state.equity > BigInt(peakEquity)) peakEquity = Number(state.equity);
    if (!braked && peakEquity > 0) {
      const drawBps = ((peakEquity - Number(state.equity)) / peakEquity) * 10_000;
      if (drawBps >= BRAKE_BPS) braked = true;
    }

    if (state.warmingUp) return [];
    const orders: OrderInput[] = [];
    const n = closes.length;
    if (n === 0) return [];
    const close = closes[n - 1] as number;
    const held = state.positions.get(SYMBOL);
    const holding = held !== undefined && held.qty > 0n;
    // Bars of the scored window seen so far (seq counts from the window start
    // once warm-up batches are excluded).
    const windowBar = state.seq - state.warmupBars;

    if (holding) {
      const gainBps = returnBps(close, entryClose);
      const qty = held.qty;
      if (!halfBanked) {
        if (gainBps >= TAKE_HALF_BPS) {
          // Bank half at the first target; the rest rides to TAKE_REST_BPS.
          const halfQty = qty / 2n;
          if (halfQty > 0n) {
            orders.push({ side: 'sell', symbol: SYMBOL, qty: halfQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
            halfBanked = true;
          }
        } else if (gainBps <= STOP_BPS) {
          // Still falling after entry: exit everything at the stop.
          orders.push({ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
          enterAfterSeq = state.seq + COOLDOWN_BARS;
          roundTrips += 1;
          entryClose = 0;
        }
      } else if (gainBps >= TAKE_REST_BPS || gainBps <= BREAKEVEN_BPS) {
        // Rest of the position: out at the second target, or at breakeven
        // if the bounce fades instead of extending.
        orders.push({ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        enterAfterSeq = state.seq + COOLDOWN_BARS;
        roundTrips += 1;
        entryClose = 0;
        halfBanked = false;
      }
      return orders;
    }

    // Flat: consider an entry.
    halfBanked = false;
    if (braked) return [];
    if (roundTrips >= MAX_ROUND_TRIPS) return [];
    if (state.seq <= enterAfterSeq) return [];
    if (windowBar >= WINDOW_BARS - TAIL_BARS) return [];
    if (state.cash <= 0n) return [];
    if (n <= TREND_BARS || n < DIP_BARS + 2) return [];

    const dipBps = returnBps(close, closes[n - 1 - DIP_BARS] as number);
    if (dipBps > DIP_BPS) return [];
    const trendBps = returnBps(close, closes[n - 1 - TREND_BARS] as number);
    if (trendBps <= TREND_FLOOR_BPS) return [];
    // Turn confirmation: the last two closes both rose.
    if (!(close > (closes[n - 2] as number) && (closes[n - 2] as number) > (closes[n - 3] as number))) return [];

    entryClose = close;
    return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS }];
  },
});
