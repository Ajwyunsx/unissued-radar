# unissued-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Ajwyunsx/unissued-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Ajwyunsx/unissued-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Unissued — a pre-token ledger. It reads the sealed snapshot of every protocol DefiLlama tracks, fits a Huber-reweighted log-log value curve on the protocols whose token already trades, and ranks the 198 protocols that record no token by what one would be worth if the record held still. Each row carries a bootstrap rank range and a farm plan priced in dollars and days; the detail page adds its TVL rank, a one-factor-at-a-time sensitivity table and the nearest live-token comparisons.

The page is a paper ledger — warm paper, near-black ink, one vermillion accent, Georgia for the voice and ui-monospace for the figures, hairline rules on a 4/8px grid. The board is a table with sortable columns (the active sort carries ▲/▼), a search field, sector and minimum-TVL filters, a watchlist toggle and a sector distribution for whatever is in view. No network, no framework, no clock: every figure is a function of the data.

## The model (v1.2b)

- **Implied value** — a Huber (three-pass, 1.345σ) log-log curve, `log mcap = b₀ + b₁ log TVL`, fit on the 51 market-tracked peers among 110 token records; CEX, bridges, liquid staking/restaking, stablecoins, RWA wrappers and chains are held out of the fit but kept in the held-out score. Five folds by slug hash: held-out R² 0.16, MAPE 176%, median miss ×2.8 (the prediction is off by that factor, up or down). Growth and maturity multipliers stay as stated on the page.
- **No token-odds column, on purpose.** v1.2 shipped a gradient-boosted model for token status and reported AUC 0.729 on the snapshot. That number was leaked: 731 of the 758 snapshot slugs are also in the training fetch (`extdata/llama-protocols.json`, 1,131 protocols ≥ $1M TVL), so the model had already seen the rows it was scored on. Remove every shared slug and 400 training rows remain; the honest out-of-sample score is **AUC 0.526, Brier 0.156** — chance, and worse than the 0.140 Brier of simply predicting the base rate. Token status is not recoverable from TVL, its square, the TVL percentile, seven-day change, chain count and category id, so the column was deleted rather than shipped with a number that does not survive its own test. `python3 tools/fit_odds.py` reproduces the audit.
- **Ranks and plans** — 200 seeded bootstrap draws (mulberry32) give P10–P90 rank ranges; every farm plan is six costed, timed steps derived only from category, TVL, chains and age.

No protocol name is special-cased anywhere: every row is scored by the same functions from the snapshot's ten fields.

## Verify

```sh
python3 tools/fit_odds.py     # the retired odds model: 400 train rows, snapshot AUC 0.526
node tools/audit_gate.mjs     # caps: dossier <= 1.5 MiB, text <= 64 KiB, dashboard <= 400 files / 4 MiB
```

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
node tools/shoot.mjs out screenshots    # 1440px shots, trimmed with python3 + Pillow
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=hfnymkb8&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
