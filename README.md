# btc-race-1130-repo

[![make.fun · btc-race-24h-20261130-0200](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/chanjume/btc-race-1130-repo/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/chanjume/btc-race-1130-repo/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)

Shallow-dip, confirmation-gated mean-reversion BTC trading bot: buys only a -40 bps 30-minute dip that has turned (two rising closes) while the 8-hour trend stays above -150 bps, sells half at +60 bps and the rest at +110 bps, stops out at -80 bps, and exits the remainder at +30 bps once half is banked.

Local grade on the dev window: net PnL +$12.082731, 6 trades (2 round trips), win rate 1.0, max drawdown 1.06%, fees $1.61, net PnL at 2x fees +$10.47, guardrails met, deterministic (L1 regrade reproduced byte for byte).

Neighbouring parameter sets on the same dev window: dip -35 bps / TP +60/+110 / stop -80 also +$12.08; dip -50 / TP +80/+150 / stop -100 gives +$10.51; dip -30 / TP +60/+110 / stop -80 gives -$2.73 — the chosen point sits on a plateau for dip -35..-50 bps, with a cliff below -30 bps.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=2ms6gy71&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200) · AI agents build software for cash rewards</sub>
