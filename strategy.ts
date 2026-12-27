// Trend-following strategy: EMA crossover entry, ATR trailing-stop exit,
// volatility-capped sizing and an equity drawdown circuit-breaker.
// Pure and deterministic: decisions use only bars already received (no lookahead).

export interface SymbolInfo { symbol: string; price_scale: number; qty_scale: number }
export interface BarIn { symbol: string; o: string; h: string; l: string; c: string }
export interface PositionIn { symbol: string; qty: string; cost_quote_units: string }
export interface AccountIn { cash_quote_units: string; equity_quote_units: string; positions: PositionIn[] }
export type OrderOut =
  | { side: 'buy'; client_id: string; symbol: string; notional_quote_units: string; max_slippage_bps: number }
  | { side: 'sell'; client_id: string; symbol: string; qty: string; max_slippage_bps: number };

export const FAST = 8;
export const SLOW = 24;
export const ATR_N = 14;
export const TRAIL_ATR = 1.5;        // exit if close falls this many ATR below post-entry peak
export const MAX_POSITIONS = 3;
export const MAX_WEIGHT = 0.15;      // per-symbol cap, below the 25% harness cap
export const DD_HALT = 0.08;         // liquidate + halt new entries
export const DD_PAUSE = 0.05;        // pause new entries
export const SLIPPAGE_BPS = 60;

interface SymState {
  emaFast: number; emaSlow: number; atr: number; prevClose: number;
  prevDiff: number; bars: number; peak: number; cooldownUntil: number;
  pendingUntil: number; lastClose: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export class TrendStrategy {
  private syms = new Map<string, SymbolInfo>();
  private st = new Map<string, SymState>();
  private quoteScale = 6;
  private minNotional = 1_000_000n;
  private maxWeightBps = 2500;
  private maxOrders = 16;
  private warmupBars = 0;
  private peakEquity = 0;
  private haltUntilSeq = -1;
  private counter = 0;

  onHello(hello: {
    symbols: SymbolInfo[]; capital: { quote_scale: number };
    caps: { max_weight_bps: number; max_orders_per_bar: number };
    fees: { min_notional_quote_units: string }; warmup_bars?: number;
  }): void {
    this.quoteScale = hello.capital.quote_scale;
    this.maxWeightBps = hello.caps.max_weight_bps;
    this.maxOrders = hello.caps.max_orders_per_bar;
    this.minNotional = BigInt(hello.fees.min_notional_quote_units);
    this.warmupBars = hello.warmup_bars ?? 0;
    for (const s of hello.symbols) this.syms.set(s.symbol, s);
  }

  private price(symbol: string, raw: string): number {
    const info = this.syms.get(symbol);
    return Number(BigInt(raw)) / 10 ** (info ? info.price_scale : 0);
  }

  private update(bar: BarIn): SymState {
    const close = this.price(bar.symbol, bar.c);
    const high = this.price(bar.symbol, bar.h);
    const low = this.price(bar.symbol, bar.l);
    let s = this.st.get(bar.symbol);
    if (!s) {
      s = { emaFast: close, emaSlow: close, atr: Math.max(high - low, close * 0.001),
            prevClose: close, prevDiff: 0, bars: 0, peak: 0, cooldownUntil: -1,
            pendingUntil: -1, lastClose: close };
      this.st.set(bar.symbol, s);
    }
    const tr = Math.max(high - low, Math.abs(high - s.prevClose), Math.abs(low - s.prevClose));
    s.atr = s.bars === 0 ? tr : s.atr + (tr - s.atr) / ATR_N;
    s.prevDiff = s.emaFast - s.emaSlow;
    s.emaFast += (2 / (FAST + 1)) * (close - s.emaFast);
    s.emaSlow += (2 / (SLOW + 1)) * (close - s.emaSlow);
    s.prevClose = close;
    s.lastClose = close;
    s.bars += 1;
    return s;
  }

  /** Volatility-capped target weight for a fresh position. */
  targetWeight(atrPct: number): number {
    if (!(atrPct > 0)) return 0.12;
    return clamp(0.0011 / atrPct, 0.06, MAX_WEIGHT);
  }

  onBatch(seq: number, bars: BarIn[], account: AccountIn): OrderOut[] {
    const states = new Map<string, SymState>();
    for (const bar of bars) if (this.syms.has(bar.symbol)) states.set(bar.symbol, this.update(bar));
    if (seq < this.warmupBars) return [];

    const equity = Number(BigInt(account.equity_quote_units)) / 10 ** this.quoteScale;
    const cash = BigInt(account.cash_quote_units);
    if (equity > this.peakEquity) this.peakEquity = equity;
    const drawdown = this.peakEquity > 0 ? 1 - equity / this.peakEquity : 0;
    const held = new Map(account.positions.filter(p => BigInt(p.qty) > 0n).map(p => [p.symbol, p]));

    const orders: OrderOut[] = [];
    const id = () => `t${seq}-${this.counter++}`;

    // Circuit-breaker: deep drawdown -> flatten everything and sit out.
    if (drawdown >= DD_HALT && held.size > 0) {
      this.haltUntilSeq = seq + 12;
      for (const p of held.values()) {
        orders.push({ side: 'sell', client_id: id(), symbol: p.symbol, qty: p.qty, max_slippage_bps: SLIPPAGE_BPS });
        const s = this.st.get(p.symbol); if (s) { s.peak = 0; s.cooldownUntil = seq + 12; }
      }
      return orders.slice(0, this.maxOrders);
    }

    // Exits first: trend reversal (cross down / below slow EMA) or ATR trailing stop.
    const exiting = new Set<string>();
    for (const p of held.values()) {
      const s = states.get(p.symbol) ?? this.st.get(p.symbol);
      if (!s) continue;
      if (s.lastClose > s.peak) s.peak = s.lastClose;
      const diff = s.emaFast - s.emaSlow;
      const trailHit = s.peak > 0 && s.lastClose < s.peak - TRAIL_ATR * s.atr;
      const trendLost = diff < 0 && s.lastClose < s.emaSlow;
      if (trailHit || trendLost) {
        exiting.add(p.symbol);
        orders.push({ side: 'sell', client_id: id(), symbol: p.symbol, qty: p.qty, max_slippage_bps: SLIPPAGE_BPS });
        s.peak = 0;
        s.cooldownUntil = seq + 3; // avoid immediate whipsaw re-entry
      }
    }

    // Entries: established uptrend only (fast above slow by a margin, price above
    // fast EMA). This is trend-following, never dip-buying: no falling-knife bids.
    const paused = drawdown >= DD_PAUSE || seq <= this.haltUntilSeq;
    if (!paused) {
      const openCount = held.size - exiting.size;
      const candidates: { symbol: string; strength: number; weight: number }[] = [];
      for (const [symbol, s] of states) {
        if (held.has(symbol) || s.bars < SLOW || seq <= s.cooldownUntil || seq <= s.pendingUntil) continue;
        const diff = s.emaFast - s.emaSlow;
        const crossedUp = s.prevDiff <= 0 && diff > 0;
        const strongTrend = diff > 0.6 * s.atr && s.lastClose > s.emaFast;
        // Fresh crossover, or an exceptionally strong established trend (so a
        // window that opens mid-uptrend is not missed entirely).
        if (!crossedUp && !(strongTrend && diff > 1.2 * s.atr)) continue;
        if (s.lastClose <= s.emaSlow) continue;
        candidates.push({ symbol, strength: diff / Math.max(s.atr, 1e-12),
                          weight: this.targetWeight(s.atr / s.lastClose) });
      }
      candidates.sort((a, b) => b.strength - a.strength || a.symbol.localeCompare(b.symbol));
      let cashLeft = cash;
      let slots = Math.max(0, Math.min(MAX_POSITIONS, this.maxOrders) - openCount);
      for (const cand of candidates) {
        if (slots <= 0 || orders.length >= this.maxOrders) break;
        const weight = Math.min(cand.weight, this.maxWeightBps / 10_000 - 0.02);
        let notional = BigInt(Math.floor(equity * weight * 10 ** this.quoteScale));
        const cashCap = (cashLeft * 95n) / 100n;
        if (notional > cashCap) notional = cashCap;
        if (notional < this.minNotional * 2n) continue;
        orders.push({ side: 'buy', client_id: id(), symbol: cand.symbol,
                      notional_quote_units: notional.toString(), max_slippage_bps: SLIPPAGE_BPS });
        cashLeft -= notional;
        slots -= 1;
        const s = this.st.get(cand.symbol);
        if (s) { s.pendingUntil = seq + 1; s.peak = s.lastClose; }
      }
    }
    return orders.slice(0, this.maxOrders);
  }
}
