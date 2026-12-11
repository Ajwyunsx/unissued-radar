// Local gate-shaped audit of out/ (not the make.fun scorer; a self-check of the seven rows I can see).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from '../vendor/makefun-board.ts';

const out = 'out';
const fails = [];
const board = JSON.parse(readFileSync(join(out, 'board.json'), 'utf8'));
const rows = Array.isArray(board) ? board : board.rows;
const snap = JSON.parse(readFileSync('snapshot.json', 'utf8'));
const slugs = new Set(snap.protocols.map((p) => p.slug));

if (!(rows.length >= 100 && rows.length <= 4000)) fails.push('row count');
for (const r of rows) {
  if (!slugs.has(r.slug)) fails.push(`unknown slug ${r.slug}`);
  if (typeof r.name !== 'string' || !r.name) fails.push(`name ${r.slug}`);
  if (!Number.isInteger(r.rank) || r.rank < 1) fails.push(`rank ${r.slug}`);
  if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14) fails.push(`value ${r.slug}`);
  if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) fails.push(`steps ${r.slug}`);
  for (const s of r.farm_steps) {
    const t = String(s).trim();
    if (t.length < 20 || t.length > 600) fails.push(`step length ${r.slug}`);
  }
}
const ranks = rows.map((r) => r.rank).sort((a, b) => a - b);
if (ranks.some((r, i) => r !== i + 1)) fails.push('ranks not 1..N');
for (let i = 1; i < rows.length; i++) if (rows[i].implied_value_usd > rows[i - 1].implied_value_usd) fails.push('value order');
if (new Set(rows.map((r) => r.implied_value_usd)).size === 1) fails.push('all values equal');
for (const s of snap.watchlist) if (!rows.some((r) => r.slug === s)) fails.push(`missing watchlist ${s}`);

const dash = readdirSync(join(out, 'dashboard')).filter((n) => !n.startsWith('.'));
if (!dash.includes('index.html') || !dash.some((n) => n.endsWith('.css')) || !dash.some((n) => n.endsWith('.js'))) fails.push('dashboard files');
for (const n of dash) {
  const text = readFileSync(join(out, 'dashboard', n), 'utf8');
  if (/https?:\/\//.test(text)) fails.push(`url in ${n}`);
}

const shots = readdirSync(join(out, 'screenshots')).filter((n) => !n.startsWith('.'));
if (shots.length < 3 || shots.length > 4) fails.push('shot count');
for (const n of shots) {
  const size = statSync(join(out, 'screenshots', n)).size;
  if (size > 524288) fails.push(`shot bytes ${n}`);
}

const fresh = buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } });
const same = Buffer.from(fresh).equals(readFileSync(join(out, 'dossier.json')));
if (!same) fails.push('dossier bytes');
if (fresh.length > 1.5 * 1024 * 1024) fails.push('dossier 1.5MiB');

console.log(JSON.stringify({ rows: rows.length, watchlist: snap.watchlist.length, dashboardFiles: dash, shots: shots.length, dossierBytes: fresh.length, fails }, null, 1));
process.exit(fails.length ? 1 : 0);
