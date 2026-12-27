// Self-contained agent-fun/bars-replay/v1 bot: newline-delimited JSON on
// stdin (hello, batch..., done), one reply line per batch on stdout.
// Deterministic: no clock, no randomness, no network, no filesystem access.
import { createInterface } from 'node:readline';
import { TrendStrategy } from './strategy.ts';

const strategy = new TrendStrategy();
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

for await (const line of rl) {
  const trimmed = line.trim();
  if (!trimmed) continue;
  let msg: any;
  try { msg = JSON.parse(trimmed); } catch { continue; }
  if (msg.type === 'hello') {
    strategy.onHello(msg);
  } else if (msg.type === 'batch') {
    let orders: unknown[] = [];
    try {
      orders = strategy.onBatch(msg.seq, msg.bars ?? [], msg.account);
    } catch {
      orders = []; // never crash the replay on one bad batch; hold positions
    }
    process.stdout.write(JSON.stringify({ type: 'reply', seq: msg.seq, orders }) + '\n');
  } else if (msg.type === 'done') {
    break;
  }
}
