# REFINE-BRIEF v1.2: polish pass on the "Unissued" token radar

You are the refine pass for a make.fun entry at `/root/.openclaw/workspace/makefun/build/token-radar-01/entry/` (repo `unissued-radar`).
A build agent just finished v1.2 (GBM token-odds trained on external DefiLlama data, held-out AUC ~0.71 on the sealed snapshot; Huber value model with held-out median miss). Your job: verify its work end to end, fix what is broken or sloppy, and polish the page. Do NOT run makefun bundle/check/submit, do NOT git commit/push, do NOT create repos — the orchestrator does that.

## Read first
1. `../token-radar-01-kit/RULES.txt` (gates and judge criteria).
2. `BUILD-BRIEF-v12.md` — what v1.2 was supposed to do.
3. `lib/model.ts`, `lib/odds-model.json`, `tools/fit_odds.py`, `tools/check_odds.mjs`, `README.md`.

## Verify (fix anything that fails)
1. `node tools/check_odds.mjs` — TS inference must match sklearn within 1e-6.
2. Determinism: run `node main.ts --input snapshot.json` with output dirs `out` and `out2`; `board.json`, `data.js`, `dossier.json` must be byte-identical between runs.
3. The 198-row board: 40 watchlist + 158 more, implied values non-increasing, every watchlist slug covered. Farm plans present with Cost:/Time: chips.
4. Numbers on the page must be the real computed ones (spot-check 3 rows against model output; no hardcoded showcases).

## Polish (what the judge sees)
1. Screenshots via `tools/shoot.mjs` (headless chrome, hash routes `#/`, `#/protocol/<slug>`, `#/filter/watchlist`). VIEW each PNG with the image tool — at least 3 review rounds. Fix: overlaps, clipped text, cramped spacing, broken number formatting, unreadable contrast, misaligned columns.
2. Evidence strip wording: the odds claim must be immediately legible — "GBM trained on 1,131 live DefiLlama protocols (2026-12-11); this sealed 758-protocol snapshot is the held-out test set: AUC 0.71 / Brier 0.134. In-distribution 5-fold CV AUC 0.544 — token status is genuinely hard; the cross-dataset number is the honest one." Adjust to the actual baked numbers. Same for value: "Huber size curve, held-out median miss ×N.N".
3. Detail page: odds gauge provenance one-liner; farm plan chips readable; comps table clean.
4. README.md: accurate v1.2 description, badges untouched.

## Report back
What you verified (with the check outputs), what you fixed, screenshot rounds done, final state of the evidence numbers. Do not commit — orchestrator commits and submits.
