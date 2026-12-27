import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TrendStrategy } from './strategy.ts';

const SCALE = 6;
const raw = (x: number) => String(Math.round(x * 10 ** SCALE));
const bar = (symbol: string, close: number, spread = 0.004) => ({
  symbol, o: raw(close), h: raw(close * (1 + spread)), l: raw(close * (1 - spread)), c: raw(close),
});
const account = (equity = 10_000, positions: any[] = []) => ({
  cash_quote_units: raw(equity), equity_quote_units: raw(equity), positions,
});

function fresh() {
  const s = new TrendStrategy();
  s.onHello({
    symbols: [{ symbol: 'SOL', mint: 'x', price_scale: SCALE, qty_scale: 9 },
              { symbol: 'WIF', mint: 'y', price_scale: SCALE, qty_scale: 6 }],
    capital: { quote_scale: SCALE },
    caps: { max_weight_bps: 2500, max_orders_per_bar: 16 },
    fees: { min_notional_quote_units: '1000000' },
  } as any);
  return s;
}

test('buys into an established uptrend, capped below max weight', () => {
  const s = fresh();
  let orders: any[] = [];
  for (let i = 0; i < 40; i++) orders = s.onBatch(i, [bar('SOL', 100 * 1.01 ** i)], account());
  const buys = orders.filter(o => o.side === 'buy');
  assert.ok(buys.length >= 1, 'expected a trend buy');
  assert.ok(BigInt(buys[0].notional_quote_units) <= BigInt(raw(1500)), 'weight cap 15%');
});

test('never dip-buys a falling market', () => {
  const s = fresh();
  for (let i = 0; i < 40; i++) {
    const orders = s.onBatch(i, [bar('SOL', 100 * 0.99 ** i)], account());
    assert.equal(orders.filter(o => o.side === 'buy').length, 0);
  }
});

test('exits on trend reversal / trailing stop', () => {
  const s = fresh();
  const pos = [{ symbol: 'SOL', qty: '1000000000', cost_quote_units: raw(1500) }];
  let sold = false;
  for (let i = 0; i < 30; i++) s.onBatch(i, [bar('SOL', 100 * 1.01 ** i)], account(10_000, pos));
  for (let i = 30; i < 60 && !sold; i++) {
    const orders = s.onBatch(i, [bar('SOL', 135 * 0.985 ** (i - 29))], account(10_000, pos));
    sold = orders.some(o => o.side === 'sell' && o.qty === '1000000000');
  }
  assert.ok(sold, 'expected a full exit sell');
});

test('drawdown circuit-breaker flattens and pauses entries', () => {
  const s = fresh();
  const pos = [{ symbol: 'SOL', qty: '1000000000', cost_quote_units: raw(1500) }];
  for (let i = 0; i < 25; i++) s.onBatch(i, [bar('SOL', 100 * 1.01 ** i)], account(10_000, pos));
  const orders = s.onBatch(25, [bar('SOL', 128)], account(9_000, pos)); // -10% from peak
  assert.ok(orders.some(o => o.side === 'sell'), 'breaker should liquidate');
  const after = s.onBatch(26, [bar('SOL', 130)], account(9_000, []));
  assert.equal(after.filter(o => o.side === 'buy').length, 0, 'halted after breaker');
});

test('targetWeight is volatility-capped and floored', () => {
  const s = fresh();
  assert.equal(s.targetWeight(0.001), 0.15);
  assert.equal(s.targetWeight(0.05), 0.06);
  assert.ok(s.targetWeight(0.01) > 0.06 && s.targetWeight(0.01) < 0.15);
});

test('warmup batches produce no orders', () => {
  const s = new TrendStrategy();
  s.onHello({ symbols: [{ symbol: 'SOL', mint: 'x', price_scale: SCALE, qty_scale: 9 }],
    capital: { quote_scale: SCALE }, caps: { max_weight_bps: 2500, max_orders_per_bar: 16 },
    fees: { min_notional_quote_units: '1000000' }, warmup_bars: 10 } as any);
  for (let i = 0; i < 10; i++)
    assert.deepEqual(s.onBatch(i, [bar('SOL', 100 * 1.02 ** i)], account()), []);
});
