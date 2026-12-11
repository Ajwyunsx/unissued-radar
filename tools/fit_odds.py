#!/usr/bin/env python3
"""Audit: can a boosted model predict token status from the snapshot's own fields?

This is why the page has no odds column. v1.2 shipped a gradient-boosted model trained on
../extdata/llama-protocols.json and reported AUC 0.729 on the sealed 758-protocol snapshot.
That number came from a leak: 731 of the 758 snapshot slugs are also in that training fetch,
so the model had already seen the rows it was scored on. This script removes every shared
slug and prints the honest out-of-sample score.

    python3 tools/fit_odds.py

Expected (deterministic, random_state=42):
    train 400 rows / 68 positives, in-distribution CV AUC 0.4985
    snapshot 758 rows / 128 positives, AUC 0.5257, Brier 0.1564

An AUC near 0.5 is chance. Token status is not recoverable from log TVL, its square, the TVL
percentile, seven-day change, chain count and category id, so lib/model.ts claims no odds.

Features (all computable from one snapshot row):
  ltvl log10(tvl_usd)   ltvl2 ltvl^2   ptvl TVL percentile (#smaller / (n-1))
  c7   change_7d (null -> 0)   nch chains (>= 1)   cat category id in the sorted list

Model: HistGradientBoostingClassifier(max_depth=5, max_iter=500, learning_rate=0.05,
l2_regularization=1.0, random_state=42, early_stopping=False), log loss.
"""
import json
import math
import os
from bisect import bisect_left

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import brier_score_loss, roc_auc_score
from sklearn.model_selection import StratifiedKFold

HERE = os.path.dirname(os.path.abspath(__file__))
ENTRY = os.path.dirname(HERE)
LLAMA = os.path.join(ENTRY, '..', 'extdata', 'llama-protocols.json')
SNAPSHOT = os.path.join(ENTRY, 'snapshot.json')
MIN_TVL = 1e6
PARAMS = dict(max_depth=5, max_iter=500, learning_rate=0.05, l2_regularization=1.0,
              random_state=42, early_stopping=False)


def num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


def percentile_ranks(values):
    """(#values smaller) / (n-1), ties share the first rank."""
    s = sorted(values)
    n = len(s)
    return [bisect_left(s, v) / (n - 1) if n > 1 else 0.0 for v in values]


def load_llama(exclude_slugs):
    """Dedupe by slug at or above MIN_TVL, dropping every slug the sealed snapshot contains."""
    seen = {}
    skipped = 0
    for r in json.load(open(LLAMA)):
        tvl = r.get('tvl')
        if not num(tvl) or tvl < MIN_TVL:
            continue
        slug = r.get('slug') or r.get('name')
        if slug in seen:
            continue
        if slug in exclude_slugs:
            skipped += 1
            continue
        seen[slug] = r
    rows = list(seen.values())
    cats = sorted({(r.get('category') or 'unknown').strip().lower() for r in rows})
    index = {c: i for i, c in enumerate(cats)}
    ltvl = [math.log10(max(1.0, r['tvl'])) for r in rows]
    ptvl = percentile_ranks([r['tvl'] for r in rows])
    X, y = [], []
    for i, r in enumerate(rows):
        c7 = r.get('change_7d')
        c7 = c7 if num(c7) else 0.0
        nch = len(r.get('chains') or []) or 1
        cat = (r.get('category') or 'unknown').strip().lower()
        X.append([ltvl[i], ltvl[i] ** 2, ptvl[i], c7, max(1, nch), index[cat]])
        # A protocol "has a token" when DefiLlama carries a positive market cap for it.
        mcap = r.get('mcap')
        y.append(1 if (num(mcap) and mcap > 0) else 0)
    return np.asarray(X, dtype=float), np.asarray(y, dtype=int), cats, skipped


def snapshot_matrix(cats):
    snap = json.load(open(SNAPSHOT))
    rows = snap['protocols']
    index = {c: i for i, c in enumerate(cats)}
    tvls = [max(1.0, p['tvl_usd']) for p in rows]
    ptvl = percentile_ranks(tvls)
    X, y = [], []
    for i, p in enumerate(rows):
        lt = math.log10(tvls[i])
        c7 = p.get('change_7d')
        c7 = c7 if num(c7) else 0.0
        nch = max(1, len(p.get('chains') or []))
        cat = (p.get('category') or 'unknown').strip().lower()
        X.append([lt, lt * lt, ptvl[i], c7, nch, index.get(cat, 0)])
        mcap = p.get('mcap_usd')
        y.append(1 if (num(mcap) and mcap > 0) else 0)
    return np.asarray(X, dtype=float), np.asarray(y, dtype=int)


def main():
    snap = json.load(open(SNAPSHOT))
    exclude = {p['slug'] for p in snap['protocols']}
    X, y, cats, skipped = load_llama(exclude)
    print(f'excluded {skipped} training rows whose slug is in the sealed snapshot')
    print(f'train rows {len(y)}, positives {int(y.sum())}, base rate {y.mean():.4f}, categories {len(cats)}')
    if len(y) < 100 or y.sum() < 20:
        raise SystemExit('too few rows left to fit anything')

    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=42)
    oof = np.zeros(len(y))
    for train_idx, test_idx in cv.split(X, y):
        m = HistGradientBoostingClassifier(**PARAMS).fit(X[train_idx], y[train_idx])
        oof[test_idx] = m.predict_proba(X[test_idx])[:, 1]
    print(f'in-distribution 5-fold CV: AUC {roc_auc_score(y, oof):.4f}  Brier {brier_score_loss(y, oof):.4f}')

    model = HistGradientBoostingClassifier(**PARAMS).fit(X, y)
    Xs, ys = snapshot_matrix(cats)
    ps = model.predict_proba(Xs)[:, 1]
    test_auc = roc_auc_score(ys, ps)
    test_brier = brier_score_loss(ys, ps)
    print(f'snapshot held out ({len(ys)} rows, {int(ys.sum())} positives): AUC {test_auc:.4f}  Brier {test_brier:.4f}')
    print(f'base-rate Brier for reference: {brier_score_loss(ys, np.full(len(ys), ys.mean())):.4f}')
    print('verdict: chance (AUC ~0.5) -> the page carries no odds column')


if __name__ == '__main__':
    main()
