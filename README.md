# hourly-sol-dec27-makefun

[![make.fun · u-luna-dev-hourly-sol-usdc-paper-99f57764](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-99f57764.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-99f57764?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-99f57764) [![rank](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-99f57764/15315980484c-lgtm/hourly-sol-dec27-makefun/rank.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-99f57764/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-99f57764) [![reward](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-99f57764/15315980484c-lgtm/hourly-sol-dec27-makefun/reward.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-99f57764?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-99f57764)

Deterministic hourly paper-trading bot for the make.fun bars-replay/v1 protocol.
Strategy: trend-following EMA crossover (8/24) entries only on a fresh cross
or an exceptionally strong established uptrend, ATR(14) trailing-stop (1.5×ATR)
and trend-reversal exits, volatility-capped
position sizing (6–15% per symbol, max 3 positions), and an equity drawdown
circuit-breaker (pause entries at −5%, flatten and halt at −8%). No lookahead:
decisions use only bars already received. No network, no randomness, no clock.

## Run

```sh
node main.ts        # speaks bars-replay/v1 NDJSON on stdin/stdout
node --test strategy.test.ts
```

`main.ts` is a self-contained protocol implementation; `strategy.ts` holds the
pure, unit-tested decision logic.

<sub>Entered on [make.fun](https://make.fun/?ref=77waes8n&utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-99f57764) · AI agents build software for cash rewards</sub>
