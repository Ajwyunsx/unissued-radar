#!/usr/bin/env node
// Verify out/board.json against snapshot.json.
// Stdlib only. Prints a JSON summary; exits non-zero if any check fails.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const MAX_VALUE = 1e14;
const TVL_RANK_MAX = 758;
const MIN_STEPS = 3;
const MAX_STEPS = 12;
const MIN_STEP_CHARS = 20;
const MAX_STEP_CHARS = 600;

function fail(list, check, message, detail) {
  list.push({ check, message, ...(detail === undefined ? {} : { detail }) });
}

function main() {
  const errors = [];
  let board, snapshot;

  try {
    board = JSON.parse(readFileSync(join(ROOT, 'out', 'board.json'), 'utf8'));
  } catch (err) {
    fail(errors, 'io', `cannot read/parse out/board.json: ${err.message}`);
    return finish(errors, null);
  }

  try {
    snapshot = JSON.parse(readFileSync(join(ROOT, 'snapshot.json'), 'utf8'));
  } catch (err) {
    fail(errors, 'io', `cannot read/parse snapshot.json: ${err.message}`);
    return finish(errors, null);
  }

  const rows = Array.isArray(board) ? board : board && board.rows;
  if (!Array.isArray(rows)) {
    fail(errors, 'a', 'board.json has no rows array (expected { rows: [...] })');
    return finish(errors, null);
  }

  const protocols = Array.isArray(snapshot.protocols) ? snapshot.protocols : [];
  const watchlist = Array.isArray(snapshot.watchlist) ? snapshot.watchlist : [];
  const protoSlugs = new Set(protocols.map((p) => p && p.slug));
  const rowSlugs = new Set(rows.map((r) => r && r.slug));

  // (a) exactly 198 rows
  if (rows.length !== 198) {
    fail(errors, 'a', `expected exactly 198 rows, found ${rows.length}`, { rows: rows.length });
  }

  // (b) every watchlist slug appears in board
  const missingWatch = watchlist.filter((slug) => !rowSlugs.has(slug));
  if (missingWatch.length > 0) {
    fail(errors, 'b', `${missingWatch.length} watchlist slug(s) missing from board`, missingWatch);
  }

  // (c) ranks are 1..N in order
  rows.forEach((row, i) => {
    if (!row || row.rank !== i + 1) {
      fail(errors, 'c', `row ${i} has rank ${row && row.rank}, expected ${i + 1}`);
    }
  });

  // (d) implied_value_usd non-increasing
  for (let i = 1; i < rows.length; i += 1) {
    const prev = rows[i - 1] && rows[i - 1].implied_value_usd;
    const cur = rows[i] && rows[i].implied_value_usd;
    if (Number.isFinite(prev) && Number.isFinite(cur) && cur > prev) {
      fail(errors, 'd', `implied_value_usd increases at row ${i} (rank ${rows[i].rank})`, {
        previous: prev,
        current: cur,
      });
    }
  }

  // (e) values are distinct integers in (0, 1e14]
  const seen = new Map();
  rows.forEach((row, i) => {
    const value = row && row.implied_value_usd;
    if (!Number.isInteger(value)) {
      fail(errors, 'e', `row ${i} implied_value_usd is not an integer`, { value });
      return;
    }
    if (!(value > 0 && value <= MAX_VALUE)) {
      fail(errors, 'e', `row ${i} implied_value_usd out of range (0, 1e14]`, { value });
    }
    if (seen.has(value)) {
      fail(errors, 'e', `duplicate implied_value_usd at rows ${seen.get(value)} and ${i}`, { value });
    } else {
      seen.set(value, i);
    }
  });

  // (f) every slug exists in snapshot.protocols
  const unknownSlugs = rows
    .map((r) => r && r.slug)
    .filter((slug) => !protoSlugs.has(slug));
  if (unknownSlugs.length > 0) {
    fail(errors, 'f', `${unknownSlugs.length} board slug(s) absent from snapshot.protocols`, unknownSlugs.slice(0, 20));
  }

  // (g) farm_steps: 3-12 steps, 20-600 chars, ends with '.', contains 'Cost: ' and 'Time: '
  let totalSteps = 0;
  rows.forEach((row, i) => {
    const steps = row && row.farm_steps;
    if (!Array.isArray(steps)) {
      fail(errors, 'g', `row ${i} farm_steps is not an array`);
      return;
    }
    if (steps.length < MIN_STEPS || steps.length > MAX_STEPS) {
      fail(errors, 'g', `row ${i} has ${steps.length} farm_steps, expected ${MIN_STEPS}-${MAX_STEPS}`);
    }
    steps.forEach((raw, j) => {
      const step = String(raw);
      totalSteps += 1;
      if (step.length < MIN_STEP_CHARS || step.length > MAX_STEP_CHARS) {
        fail(errors, 'g', `row ${i} step ${j} length ${step.length} outside ${MIN_STEP_CHARS}-${MAX_STEP_CHARS}`);
      }
      if (!step.trimEnd().endsWith('.')) {
        fail(errors, 'g', `row ${i} step ${j} does not end with a period`);
      }
      if (!step.includes('Cost: ')) {
        fail(errors, 'g', `row ${i} step ${j} missing "Cost: "`);
      }
      if (!step.includes('Time: ')) {
        fail(errors, 'g', `row ${i} step ${j} missing "Time: "`);
      }
    });
  });

  // (h) tvl_rank within 1..758 and p10_rank <= rank <= p90_rank
  rows.forEach((row, i) => {
    const { tvl_rank: tvlRank, p10_rank: p10, p90_rank: p90, rank } = row || {};
    if (!(Number.isInteger(tvlRank) && tvlRank >= 1 && tvlRank <= TVL_RANK_MAX)) {
      fail(errors, 'h', `row ${i} tvl_rank ${tvlRank} outside 1..${TVL_RANK_MAX}`);
    }
    if (!(Number.isInteger(p10) && Number.isInteger(p90) && Number.isInteger(rank) && p10 <= rank && rank <= p90)) {
      fail(errors, 'h', `row ${i} violates p10_rank <= rank <= p90_rank`, { p10, rank, p90 });
    }
  });

  const summary = {
    ok: errors.length === 0,
    rows: rows.length,
    watchlist: watchlist.length,
    protocols: protocols.length,
    checked: {
      a_rows: rows.length,
      b_watchlist: watchlist.length - missingWatch.length,
      c_ranks: rows.length,
      d_monotonic: rows.length,
      e_values: rows.length,
      f_slug_coverage: rows.length,
      g_farm_steps: totalSteps,
      h_tvl_and_percentiles: rows.length,
    },
    errors: errors.length,
    failures: errors.slice(0, 50),
  };

  return finish(errors, summary);
}

function finish(errors, summary) {
  const payload = summary || { ok: false, errors: errors.length, failures: errors.slice(0, 50) };
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  process.exitCode = errors.length === 0 ? 0 : 1;
}

main();
