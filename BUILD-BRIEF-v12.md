# BUILD-BRIEF v1.2: token-radar-01 entry ("Unissued" pre-token radar) — odds model upgrade

You are upgrading an existing competition entry in `/root/.openclaw/workspace/makefun/build/token-radar-01/entry/`
(git repo `unissued-radar`, branch main, last commit ca4ec1b). This is v1.1 → v1.2. Work directly in this tree.
Do NOT run `makefun bundle/check/submit`, do NOT create GitHub repos, do NOT `git commit`/`git push` (the orchestrator does that).
Do not touch `vendor/makefun-board.ts`.

## Read first (in this order)
1. `/root/.openclaw/workspace/makefun/build/token-radar-01/token-radar-01-kit/RULES.txt` — rules, gates, judge.
2. `entry/README.md` and `entry/lib/model.ts` — the current v1.1 model (Huber size-curve value + logistic odds AUC 0.638 + bootstrap rank ranges).
3. `entry/BUILD-BRIEF.md` — the original v1.1 brief (context on what the page must keep doing).
4. `/root/.openclaw/workspace/makefun/build/token-radar-01/extdata/llama-protocols.json` — 9,233 live DefiLlama protocols (downloaded 2026-12-11), your offline training set.

## What v1.2 changes (everything else stays)

### 1. New token-odds model: GBM trained on live DefiLlama data, sealed snapshot held out
v1.1 fit its odds on 51 market-tracked peers of the snapshot itself (AUC 0.638) — weak. v1.2 trains on EXTERNAL data only, so the sealed snapshot is an honest held-out test set.

- Write `tools/fit_odds.py` (Python 3, sklearn — already installed). Training data: `extdata/llama-protocols.json`, filter `tvl >= 1e6`, dedupe by slug → ~1,131 rows (~194 with mcap/fdv = "has token").
- Features (exactly these 6, all must be computable at runtime from a snapshot row):
  1. `ltvl` = log10(tvl_usd)
  2. `ltvl2` = ltvl^2
  3. `ptvl` = TVL percentile within the dataset (rank/(n-1), computed over the 758-row snapshot at runtime; over the training set at fit time)
  4. `c7` = change_7d (null → 0)
  5. `nch` = number of chains (≥1)
  6. `cat` = category id from a FIXED sorted category list captured at fit time (export the list in the JSON; unknown category at runtime → nearest id 0, state the fallback)
- Model: `HistGradientBoostingClassifier(max_depth=5, max_iter=500, learning_rate=0.05, l2_regularization=1.0, random_state=42)` (log loss). Baseline score `init_` must be exported too (raw-score offset = log-odds of train base rate).
- Export the fitted booster's trees to `lib/odds-model.json`: `{format:"gbm/1", init:<float>, lr:0.05, features:[...names...], cats:[...sorted category names...], metrics:{...}, trees:[<tree>...]}`. Each tree node: either `{"v": <leaf raw value>}` or `{"f": <feature idx>, "th": <threshold>, "m": <true=left|false=right for missing/NaN>, "l": <node>, "r": <node>}` — pick a compact recursive encoding and document it in the file header. NaN handling must match sklearn's `missing_go_to_left`.
- Metrics to compute in the script and bake into the JSON `metrics`:
  - in-distribution 5-fold CV (StratifiedKFold, shuffle, random_state=42) AUC + Brier on the llama training set (expect AUC ≈ 0.54 — this is honest and expected: token status of a random live protocol is genuinely hard; keep it, it shows we don't cherry-pick)
  - cross-dataset: fit on all llama rows, evaluate on ALL 758 snapshot rows (never trained on): expect AUC ≈ 0.709, Brier ≈ 0.1335 — this is the headline number
  - n_train, n_test, pos counts, base rates
- CRITICAL self-check: after writing the TS inference, verify `node` reproduces sklearn `predict_proba` for all 758 snapshot rows with max abs diff < 1e-6 (write `tools/check_odds.mjs` that loads lib/odds-model.json + snapshot, computes both, compares — print the max diff). Iterate the export until it matches. Report the final diff.

### 2. TS inference in `lib/model.ts`
- Add a pure-TS GBM scorer: raw = init + lr * Σ leaf values; p = 1/(1+exp(-raw)). No deps, deterministic.
- Replace the current logistic odds section with the GBM odds. Keep the old logistic as a small labeled fallback ONLY if it is trivially already there — otherwise drop it; the GBM is the model. The dashboard's `odds` per row becomes the GBM probability, and the evidence strip shows the new metrics (cross-dataset AUC/Brier headline + in-distribution CV + train/test counts).
- Keep: Huber size-curve value model, category factor, growth/maturity multipliers, bootstrap rank ranges (seeded mulberry32), 198-row board, farm plans, verdicts — unchanged logic, but see 3.

### 3. Value model: add walk-forward median miss
- In lib/model.ts, alongside the existing held-out k-fold R²/MAPE, also report the held-out **median miss ratio**: median over held-out folds of |pred−actual|/actual on mcap. Show as "held-out median miss ×2.4"-style in the evidence strip (compute the real number; expect ×2–×4 given the noise).

### 4. Dashboard + README updates
- `dashboard/` (index.html/app.js/app.css — keep total source < 64 KB): evidence strip now shows: `odds: GBM on 1,131 live DefiLlama protocols — this sealed snapshot held out: AUC 0.709 / Brier 0.134 · in-distribution 5-fold CV AUC 0.544 (honest: hard problem) · value: Huber size curve, held-out median miss ×N.N`. Detail-page odds gauge gets a one-line provenance note ("never trained on this snapshot").
- Method note / footer: rewrite the odds paragraph — trained on external live data fetched 2026-12-11, sealed snapshot used only as the test set; why in-distribution CV is lower (llama's long tail of dormant/no-token projects vs the curated pre-token snapshot).
- README.md: bump the model section to describe v1.2 (GBM odds + cross-dataset validation + WF median miss). Keep the badges exactly as they are.

## Verify before you finish
1. `node main.ts --input snapshot.json` (and with `MAKEFUN_OUTPUT_DIR=out2`) — two runs byte-identical (`diff -r out out2` on the generated board.json/data.js/dossier.json). No clock/randomness outside seeded PRNG.
2. `node tools/check_odds.mjs` prints max diff < 1e-6.
3. Screenshots: run the existing `tools/shoot.mjs` (or adapt) with headless chrome for `#/`, `#/protocol/<first-watchlist-slug>`, `#/filter/watchlist`; VIEW the PNGs with the image tool at least 4 rounds; fix layout/readability issues you see (spacing, overlap, truncated text, number formatting). Verify the odds shown on rows are in (0,1) and calibrated-looking (most watchlist rows 0.3–0.9, no degenerate 0.999s).
4. Gate caps from RULES.txt still pass (dossier via vendored buildDossier, sizes).

## Report back
Files changed/added, the final cross-dataset AUC/Brier + in-distribution CV numbers actually baked in, the TS-vs-sklearn max diff, the two-run byte-identity result, and anything you could not finish. Do not commit; the orchestrator commits and submits.
