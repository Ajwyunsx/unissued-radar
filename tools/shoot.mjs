// Take the three dossier screenshots with headless Chrome from the local file, no server needed.
//   node main.ts --input snapshot.json  (writes out/)  &&  node tools/shoot.mjs
// 1440 wide is the gate's long-side ceiling; each shot is trimmed to a clean edge by tools/trim.py.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(process.argv[2] || 'out');
const dest = resolve(process.argv[3] || 'screenshots');
mkdirSync(dest, { recursive: true });
const page = `file://${join(root, 'dashboard', 'index.html')}`;

const board = JSON.parse(readFileSync(join(root, 'board.json'), 'utf8'));
const rows = Array.isArray(board) ? board : board.rows;
const topWatch = rows.find((r) => r.watchlist);
if (!topWatch) throw new Error('board.json has no watchlist row');
console.log('detail slug:', topWatch.slug, 'rank', topWatch.rank);

const views = [
  ['1-board.png', '#/', 'rule'],
  ['2-detail.png', `#/protocol/${encodeURIComponent(topWatch.slug)}`, 'content'],
  ['3-filtered.png', '#/filter/watchlist', 'rule'],
];

for (const [name, hash, trim] of views) {
  const out = join(dest, name);
  execFileSync('google-chrome', [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--window-size=1440,1440',
    '--virtual-time-budget=4000',
    `--screenshot=${out}`,
    `${page}${hash}`,
  ], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 90_000 });
  execFileSync('python3', [join(here, 'trim.py'), out, trim], { stdio: 'inherit' });
  console.log(name, statSync(out).size, 'bytes');
}
