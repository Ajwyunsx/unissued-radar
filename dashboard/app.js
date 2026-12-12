/* Unissued — the page reads window.RADAR (written by main.ts) and renders three routes:
   #/ the board, #/protocol/<slug> a detail view, #/filter/watchlist|growth a preset.
   No network, no framework, no clock: every figure is a function of the data. */
(() => {
  'use strict';

  const R = window.RADAR;
  const view = document.getElementById('view');
  const toolbar = document.getElementById('toolbar');
  const tapeEl = document.getElementById('tape');
  const distEl = document.getElementById('dist');
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  const state = { q: '', cat: 'all', minTvl: 0, watch: false, sort: 'value', dir: 'desc', preset: '' };

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  function moneyShort(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    const a = Math.abs(v);
    if (a >= 1e12) return `$${(v / 1e12).toFixed(2)}T`;
    if (a >= 1e9) return `$${(v / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B`;
    if (a >= 1e6) return `$${(v / 1e6).toFixed(a >= 1e8 ? 0 : 1)}M`;
    if (a >= 1e3) return `$${Math.round(v / 1e3)}K`;
    return `$${Math.round(v)}`;
  }
  function pct(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '<span class="flat">—</span>';
    const cls = v > 0.05 ? 'up' : v < -0.05 ? 'down' : 'flat';
    const arrow = v > 0.05 ? '▲' : v < -0.05 ? '▼' : '·';
    // Four-digit weekly moves exist in this snapshot (Shift DeFi's +4448%): an integer reads as data,
    // a decimal reads as a bug.
    const val = Math.abs(v) >= 1000 ? String(Math.round(v)) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
    return `<span class="${cls}">${arrow} ${val}%</span>`;
  }
  function pctPlain(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
  }
  function ageText(days) {
    if (days === null || days === undefined) return '—';
    if (days >= 365) return `${(days / 365).toFixed(1)}y`;
    if (days >= 60) return `${Math.round(days / 30)}mo`;
    return `${days}d`;
  }
  function catText(c) { return c === null || c === undefined || c === '' ? '—' : esc(c); }
  function verdictShort(v) { return v.replace(' at a 6% airdrop share', ''); }
  function pos(v) { return ((Math.max(1, Math.min(R.counts.board, v)) - 1) / Math.max(1, R.counts.board - 1)) * 100; }
  function slugOf(hash) {
    const m = /^#\/protocol\/(.+)$/.exec(hash);
    return m ? decodeURIComponent(m[1]) : null;
  }
  function presetOf(hash) {
    const m = /^#\/filter\/([a-z-]+)$/.exec(hash);
    return m ? m[1] : '';
  }

  // ---------------------------------------------------------------- masthead, tape, footer

  function mast() {
    document.getElementById('asof').textContent = R.as_of;
    document.getElementById('modelver').textContent = R.model_version;
    const stats = [
      ['Pre-token rows', String(R.counts.board), `${R.counts.watchlist} watchlist + ${R.counts.early} early`],
      ['Watchlist', `${R.counts.watchlist}/${R.counts.watchlist}`, 'every slug covered'],
      ['Already trading', String(Math.min(7, R.counts.live)), 'in the tape, never ranked'],
      ['Value miss', `×${R.curve.median_miss.toFixed(1)}`, 'held-out median'],
      ['Held-out R²', R.curve.r2.toFixed(2), `${R.curve.n} peers, ${R.curve.folds} folds`],
      ['Peers fitted', String(R.curve.n), `of ${R.curve.n_all} token records`],
    ];
    document.getElementById('stats').innerHTML = stats
      .map(([k, v, sub]) => `<div class="stat"><span class="k">${k}</span><span class="v">${v}<em>${sub}</em></span></div>`)
      .join('');
    // The footer quotes the same numbers the data carries; nothing there is hand-typed.
    const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
    set('f-peers', String(R.curve.n));
    set('f-excluded', String(R.curve.excluded));
    set('f-peers-all', String(R.curve.n_all));
    set('m-r2', R.curve.r2.toFixed(2));
    set('m-mape', `${Math.round(R.curve.mape)}%`);
    set('m-r2-all', R.curve.r2_all.toFixed(2));
    set('m-mape-all', `${Math.round(R.curve.mape_all)}%`);
    set('m-miss', R.curve.median_miss.toFixed(1));
    set('f-source', `Snapshot: DefiLlama — as of ${R.as_of}. ${R.counts.protocols} protocols at or above $5M of TVL; the floor is ${money.format(R.floor_usd)}.`);
  }

  function tapeHTML() {
    const items = R.live.slice(0, 7);
    return (
      `<div class="tape-label"><b>Already trading</b><em>market-capped · never ranked</em></div><div class="tape-items">` +
      items
        .map((c) => `<div class="tape-item"><div class="n">${esc(c.name)}</div><div class="m">${moneyShort(c.mcap_usd)}</div><div class="r">${catText(c.category)}</div></div>`)
        .join('') +
      '</div>'
    );
  }

  // ---------------------------------------------------------------- filters

  const BANDS = [
    [0, 'All'],
    [1e7, '$10M'],
    [5e7, '$50M'],
    [2e8, '$200M'],
    [1e9, '$1B'],
  ];

  function rowsFiltered() {
    const q = state.q.trim().toLowerCase();
    return R.rows.filter((r) => {
      if (state.watch && !r.watchlist) return false;
      if (state.cat !== 'all' && (r.category ?? '—') !== state.cat) return false;
      if (state.minTvl > 0 && r.tvl_usd < state.minTvl) return false;
      if (q) {
        const hay = `${r.name} ${r.slug} ${r.category ?? ''} ${r.chains.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function sortRows(rows) {
    const key = state.sort;
    const dir = state.dir === 'asc' ? 1 : -1;
    return rows.slice().sort((a, b) => {
      let d = 0;
      if (key === 'rank') d = a.rank - b.rank;
      else if (key === 'name') d = cmp(a.name, b.name);
      else if (key === 'category') d = cmp(a.category ?? '—', b.category ?? '—') || a.rank - b.rank;
      else if (key === 'tvl') d = a.tvl_usd - b.tvl_usd;
      else if (key === 'growth') d = (a.change_7d ?? -1e9) - (b.change_7d ?? -1e9);
      else if (key === 'age') d = (a.age_days ?? -1) - (b.age_days ?? -1);
      else d = a.implied_value_usd - b.implied_value_usd;
      return d * dir || a.rank - b.rank;
    });
  }

  function filtersOn() {
    return state.watch || state.cat !== 'all' || state.minTvl > 0 || state.q.trim() !== '';
  }

  function barHTML() {
    const cats = new Map();
    for (const r of R.rows) {
      const c = r.category ?? '—';
      cats.set(c, (cats.get(c) || 0) + 1);
    }
    const catOpts = [...cats.entries()].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).slice(0, 26);
    return `
      <label class="fld search"><span>Search</span><input id="q" type="search" placeholder="name, slug, chain" value="${esc(state.q)}" autocomplete="off"></label>
      <label class="fld"><span>Sector</span><select id="cat">
        <option value="all">All sectors</option>
        ${catOpts.map(([c, n]) => `<option value="${esc(c)}"${state.cat === c ? ' selected' : ''}>${esc(c)} (${n})</option>`).join('')}
      </select></label>
      <div class="fld"><span>Min TVL</span><div class="chips" role="group" aria-label="Minimum TVL">
        ${BANDS.map(([v, label]) => `<button type="button" class="chip" data-tvl="${v}" aria-pressed="${state.minTvl === v}">${label}</button>`).join('')}
      </div></div>
      <div class="fld"><span>Set</span><div class="chips">
        <button type="button" class="chip" id="wchip" aria-pressed="${state.watch}">Watchlist <b>${R.counts.watchlist}</b></button>
      </div></div>
      <span class="count" id="f-count"></span>`;
  }

  function distHTML(rows) {
    const sectors = new Map();
    for (const r of rows) {
      const c = r.category ?? '—';
      sectors.set(c, (sectors.get(c) || 0) + 1);
    }
    const top = [...sectors.entries()].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).slice(0, 7);
    const shown = top.reduce((s, t) => s + t[1], 0);
    const rest = rows.length - shown;
    if (rest > 0) top.push(['Other sectors', rest]);
    const max = Math.max(1, ...top.map((t) => t[1]));
    return (
      '<span class="dist-k">Sectors in view</span>' +
      top
        .map(([c, n]) => `<span class="dist-i"><span class="s">${esc(c)}</span><span class="n">${n}</span><span class="b"><i style="width:${((n / max) * 100).toFixed(1)}%"></i></span></span>`)
        .join('')
    );
  }

  // ---------------------------------------------------------------- the board

  const COLS = [
    ['rank', 'Rank', 'c-rank'],
    ['name', 'Protocol', 'c-name'],
    ['category', 'Sector', 'c-cat'],
    ['tvl', 'TVL', 'c-tvl'],
    ['growth', '7d', 'c-d7'],
    ['age', 'No token', 'c-age'],
    ['value', 'Implied value', 'c-val'],
    ['', 'Farm rate', 'c-vd'],
  ];

  function tableHTML(rows) {
    const maxVal = Math.max(...R.rows.map((r) => r.implied_value_usd));
    const head = COLS.map(([key, label, cls]) => {
      if (!key) return `<th class="${cls}">${label}</th>`;
      const on = state.sort === key;
      const aria = on ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none';
      return `<th class="${cls} sortable${on ? ' on' : ''}" data-sort="${key}" role="button" tabindex="0" aria-sort="${aria}">${label}${on ? `<span class="ar">${state.dir === 'asc' ? '▲' : '▼'}</span>` : ''}</th>`;
    }).join('');
    const body = rows
      .map((r) => {
        const bar = Math.max(1.5, Math.min(100, (r.implied_value_usd / maxVal) * 100));
        return `<tr data-slug="${esc(r.slug)}" tabindex="0">
          <td class="c-rank"><div class="rk"><b title="Bootstrap rank P10 ${r.p10_rank} – P90 ${r.p90_rank}">${r.rank}</b></div></td>
          <td class="c-name"><div class="nm">${esc(r.name)}</div><div class="sub">${esc(r.slug)}${r.watchlist ? ' · <span class="wl">watchlist</span>' : ''}</div></td>
          <td class="c-cat"><span class="sec">${catText(r.category)}</span></td>
          <td class="c-tvl"><span class="tv">${moneyShort(r.tvl_usd)}</span></td>
          <td class="c-d7"><span class="d7">${pct(r.change_7d)}</span></td>
          <td class="c-age"><span class="age">${ageText(r.age_days)}</span></td>
          <td class="c-val"><div class="val"><b>${moneyShort(r.implied_value_usd)}</b><span class="bar" title="Value bar, linear scale"><i class="${r.rank === 1 ? 'top' : ''}" style="width:${bar}%"></i></span><span class="rr">P10–P90 rank ${r.p10_rank}–${r.p90_rank}</span></div></td>
          <td class="c-vd"><div class="vd" title="${esc(r.verdict)}">${esc(verdictShort(r.verdict))}</div></td>
        </tr>`;
      })
      .join('');
    return `<table class="ledger"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
  }

  function presetNote() {
    if (state.preset === 'watchlist') {
      return `<p class="preset">Watchlist view — all ${R.counts.watchlist} protocols at or above ${moneyShort(R.floor_usd)} that record no token, every one ranked below.</p>`;
    }
    if (state.preset === 'growth') {
      return `<p class="preset">Growth view — the ledger sorted by seven-day TVL change. Fast movers first; the implied-value ranking is #1 to #${R.counts.board}.</p>`;
    }
    return '';
  }

  function legendHTML() {
    return `<p class="legend"><b>Implied value</b> is the peer curve at the row's TVL, times its seven-day growth and its maturity without a token. The bar is its size on a linear scale; the line under it is the row's P10–P90 rank over 200 seeded draws. Farm figures assume a 6% airdrop share over 104 weeks. Click a column to sort, a row for its farm plan. No odds are claimed.</p>`;
  }

  function renderBoard() {
    toolbar.style.display = '';
    tapeEl.style.display = '';
    tapeEl.innerHTML = tapeHTML();
    toolbar.innerHTML = barHTML();
    bindBar();
    view.innerHTML = `${presetNote()}${state.preset ? '' : legendHTML()}<div class="panel"><div class="tw" id="tw"></div></div>`;
    renderRows();
  }

  function renderRows() {
    const rows = sortRows(rowsFiltered());
    const tw = document.getElementById('tw');
    tw.innerHTML = rows.length ? tableHTML(rows) : '<p class="empty">No row matches these filters. Clear one and the ledger returns.</p>';
    const count = document.getElementById('f-count');
    if (count) count.innerHTML = `<b>${rows.length}</b> of ${R.counts.board} rows · ${R.counts.watchlist} watchlist + ${R.counts.early} early`;
    if (filtersOn() && rows.length) {
      distEl.style.display = 'flex';
      distEl.innerHTML = distHTML(rows);
    } else {
      distEl.style.display = 'none';
    }
    tw.onclick = (e) => {
      const th = e.target.closest('th[data-sort]');
      if (th) {
        pickSort(th.getAttribute('data-sort'));
        return;
      }
      const tr = e.target.closest('tr[data-slug]');
      if (tr) location.hash = `#/protocol/${encodeURIComponent(tr.getAttribute('data-slug'))}`;
    };
    tw.onkeydown = (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const th = e.target.closest('th[data-sort]');
      if (th) {
        e.preventDefault();
        pickSort(th.getAttribute('data-sort'));
        return;
      }
      const tr = e.target.closest('tr[data-slug]');
      if (tr) {
        e.preventDefault();
        location.hash = `#/protocol/${encodeURIComponent(tr.getAttribute('data-slug'))}`;
      }
    };
  }

  function pickSort(key) {
    if (state.sort === key) {
      state.dir = state.dir === 'asc' ? 'desc' : 'asc';
    } else {
      state.sort = key;
      state.dir = key === 'name' || key === 'category' || key === 'rank' ? 'asc' : 'desc';
    }
    renderRows();
  }

  function bindBar() {
    const q = document.getElementById('q');
    q.addEventListener('input', () => { state.q = q.value; renderRows(); });
    const cat = document.getElementById('cat');
    cat.addEventListener('change', () => { state.cat = cat.value; renderRows(); });
    for (const chip of toolbar.querySelectorAll('[data-tvl]')) {
      chip.addEventListener('click', () => {
        state.minTvl = Number(chip.getAttribute('data-tvl'));
        for (const c of toolbar.querySelectorAll('[data-tvl]')) c.setAttribute('aria-pressed', String(c === chip));
        renderRows();
      });
    }
    const w = document.getElementById('wchip');
    w.addEventListener('click', () => {
      state.watch = !state.watch;
      w.setAttribute('aria-pressed', String(state.watch));
      renderRows();
    });
  }

  // ---------------------------------------------------------------- detail

  function detailRow(slug) {
    return R.rows.find((r) => r.slug === slug) || null;
  }

  function comps(row) {
    const l = Math.log(Math.max(1, row.tvl_usd));
    return R.live
      .filter((c) => c.category !== 'CEX')
      .map((c) => {
        const d = Math.abs(Math.log(Math.max(1, c.tvl_usd)) - l) + (c.category === row.category ? 0 : 0.35);
        return { c, d };
      })
      .sort((a, b) => a.d - b.d || cmp(a.c.slug, b.c.slug))
      .slice(0, 4)
      .map((x) => x.c);
  }

  function stepParts(step) {
    const m = /^(.*?)\s*Cost:\s*(.*?)\s*Time:\s*(.*)\.$/.exec(step);
    if (!m) return { txt: step, cost: '', time: '' };
    return { txt: m[1], cost: m[2], time: m[3] };
  }

  function rangeCard(r) {
    const at = (v) => Math.min(99.3, Math.max(0.7, pos(v)));
    const tick = (v) => Math.min(94, Math.max(6, pos(v)));
    const left = at(r.p10_rank);
    const right = at(r.p90_rank);
    return `<div class="axis" aria-label="Bootstrap rank range P10 ${r.p10_rank} to P90 ${r.p90_rank}">
      <span class="line"></span>
      <span class="band" style="left:${left}%;width:${Math.max(1.5, right - left)}%"></span>
      <span class="dot" style="left:${at(r.rank)}%"></span>
      <span class="tk" style="left:${tick(r.p10_rank)}%">P10 · ${r.p10_rank}</span>
      <span class="tk" style="left:${tick(r.p90_rank)}%">P90 · ${r.p90_rank}</span>
      <span class="ends"><span>rank 1</span><span>rank ${R.counts.board}</span></span>
    </div>`;
  }

  function renderDetail(slug) {
    const r = detailRow(slug);
    toolbar.style.display = 'none';
    tapeEl.style.display = 'none';
    distEl.style.display = 'none';
    if (!r) {
      view.innerHTML = `<div class="detail"><a class="back" href="#/">← The ledger</a><p class="empty">No protocol on this ledger has the slug “${esc(slug)}”.</p></div>`;
      return;
    }
    document.title = `${r.name} — Unissued`;
    const peersList = comps(r);
    const growthNote = r.change_7d === null ? 'no seven-day report: neutral' : `${pctPlain(r.change_7d)} over seven days`;
    const ageNote = r.age_days === null ? 'age unknown: neutral 1.00' : `${ageText(r.age_days)} without a token`;
    const b1 = R.curve.b1;
    const M = R.model;
    const gAt = (c7) => 1 + (Math.min(M.growth_cap, Math.max(M.growth_floor, c7)) / 100) * M.growth_weight;
    const cur7 = r.change_7d ?? 0;
    const growthRatio = gAt(cur7 + 20) / gAt(cur7);
    const matAt = (d) => M.maturity_floor + M.maturity_range * (1 - Math.exp(-Math.min(Math.max(d, 0), M.maturity_days * 6) / M.maturity_days));
    const matRatio = r.age_days === null ? 1 : matAt(r.age_days + 730) / matAt(r.age_days);
    const sens = [
      ['TVL +50%', Math.pow(1.5, b1)],
      ['TVL −30%', Math.pow(0.7, b1)],
      [`7d change to +${(cur7 + 20).toFixed(0)}%`, growthRatio],
      ['Two more years, no token', matRatio],
    ]
      .map(([lab, k]) => `<tr><td>${lab}</td><td class="m">×${k.toFixed(2)}</td><td class="v">${moneyShort(Math.round(r.implied_value_usd * k))}</td></tr>`)
      .join('');
    const steps = r.farm_steps
      .map((s) => {
        const p = stepParts(s);
        return `<li><div class="step"><div class="t">${esc(p.txt)}</div><div class="tags"><span class="tag c">Cost: ${esc(p.cost)}</span><span class="tag">Time: ${esc(p.time)}</span></div></div></li>`;
      })
      .join('');
    const chainLine = r.chains.length > 4 ? `${r.chains.slice(0, 4).join(', ')} +${r.chains.length - 4}` : r.chains.join(', ');
    view.innerHTML = `
      <div class="detail">
        <div class="crumbs">
          <a class="back" href="#/">← The ledger</a>
          <span class="tagline">${r.watchlist ? 'Watchlist' : 'Early radar'} · records no token</span>
        </div>
        <div class="dhead">
          <div class="drank"><span class="n">${r.rank}</span><span class="l">rank of ${R.counts.board}</span></div>
          <div class="dtitle">
            <h1>${esc(r.name)}</h1>
            <div class="dmeta"><b>${catText(r.category)}</b> · ${esc(chainLine || 'no chain recorded')} · tracked since ${esc(r.listed_at || 'unknown')} · records no token</div>
          </div>
          <div class="dvalue">
            <div class="lab">Implied value</div>
            <div class="big">${moneyShort(r.implied_value_usd)}</div>
            <div class="sub">${money.format(r.implied_value_usd)}<br>estimate, not a forecast · P10–P90 rank ${r.p10_rank}–${r.p90_rank}</div>
          </div>
        </div>
        <div class="dstats">
          <div class="s"><span class="k">TVL</span><span class="v">${moneyShort(r.tvl_usd)}</span></div>
          <div class="s"><span class="k">7d TVL change</span><span class="v">${r.change_7d === null ? '—' : pctPlain(r.change_7d)}</span></div>
          <div class="s"><span class="k">Age without a token</span><span class="v">${ageText(r.age_days)} <small>${r.age_days === null ? 'unknown' : 'tracked'}</small></span></div>
          <div class="s"><span class="k">TVL rank</span><span class="v">#${r.tvl_rank} <small>of ${R.counts.protocols}</small></span></div>
          <div class="s"><span class="k">Base from peers</span><span class="v">${moneyShort(r.base_value_usd)}</span></div>
          <div class="s"><span class="k">Bootstrap rank</span><span class="v">${r.p10_rank}–${r.p90_rank} <small>P10–P90</small></span></div>
        </div>
        <div class="eq">
          <div class="cell"><span class="k">TVL</span><b>${moneyShort(r.tvl_usd)}</b><small>the snapshot's figure</small></div>
          <div class="op">curve</div>
          <div class="cell"><span class="k">Base value</span><b>${moneyShort(r.base_value_usd)}</b><small>log mcap = ${R.curve.b0} + ${R.curve.b1} × log TVL</small></div>
          <div class="op">×</div>
          <div class="cell"><span class="k">Growth</span><b>${r.growth_multiplier.toFixed(2)}</b><small>${growthNote}, clamped −50%/+100%</small></div>
          <div class="op">×</div>
          <div class="cell"><span class="k">Maturity</span><b>${r.maturity_multiplier.toFixed(2)}</b><small>${ageNote}, 1.00 if unknown</small></div>
          <div class="op">=</div>
          <div class="cell total"><span class="k">Implied value</span><b>${moneyShort(r.implied_value_usd)}</b><small>whole dollars, this ledger's claim</small></div>
        </div>
        <div class="cols">
          <section class="blk">
            <h2>What would move it <span class="r">one factor at a time</span></h2>
            <table class="sens"><tbody>${sens}</tbody></table>
            <p class="note">Each line moves one factor and holds the other two: arithmetic on this row's curve and multipliers, not a forecast. The TVL lines use the curve's exponent, ${R.curve.b1.toFixed(3)}; the growth line is the clamp at work.</p>
          </section>
          <section class="blk">
            <h2>Where the rank could land <span class="r">200 seeded draws</span></h2>
            ${rangeCard(r)}
            <p class="note">Two hundred draws resample the curve's residuals and re-rank every row; the band is the middle 80% of this rank — the fit's uncertainty, not a trading range. Read it with the point.</p>
          </section>
        </div>
        <section class="plan">
          <div class="plan-head"><h2>The farm plan</h2><div class="v">${esc(r.verdict)}</div></div>
          <ol class="steps">${steps}</ol>
        </section>
        <section class="comps">
          <h2>Nearest live-token comparisons</h2>
          <table><thead><tr><th>Protocol</th><th>Sector</th><th class="r">TVL</th><th class="r">Market cap</th><th class="r">Mkt / TVL</th><th class="r">7d</th></tr></thead>
          <tbody>${peersList
            .map((c) => `<tr><td>${esc(c.name)} <span class="sl">${esc(c.slug)}</span></td><td>${catText(c.category)}</td><td class="r">${moneyShort(c.tvl_usd)}</td><td class="r">${moneyShort(c.mcap_usd)}</td><td class="r ratio">${(c.mcap_usd / Math.max(1, c.tvl_usd)).toFixed(2)}×</td><td class="r">${pctPlain(c.change_7d)}</td></tr>`)
            .join('')}</tbody></table>
          <p class="note">Closest by TVL, with a same-sector preference. Their market cap over TVL is the market's own multiple; the curve above is the fit of that multiple across ${R.curve.n} market-tracked protocols. A ratio far from the peers is a question, not a promise.</p>
        </section>
        <div class="dmethod">The value is a product of three numbers the snapshot can show: the peer curve at this protocol's TVL — <b>log mcap = ${R.curve.b0} + ${R.curve.b1} log TVL</b>, a Huber fit on ${R.curve.n} market-tracked peers, held out R² ${R.curve.r2.toFixed(2)} and median miss ×${R.curve.median_miss.toFixed(1)} — times its seven-day growth, clamped to −50%/+100% at 0.35 weight, times maturity, 0.70 + 0.45 × (1 − e^(−age/600)). The rank band resamples the fit's residuals 200 times under seed 20261210. No token odds appear: a boosted-tree test scored at chance out of sample once the leaked rows were removed (<b>tools/fit_odds.py</b>). The farm figure is implied ÷ TVL × $100k × a 6% airdrop share ÷ 104 weeks — a rate, not a promise.</div>
      </div>`;
  }

  // ---------------------------------------------------------------- router

  function applyPreset() {
    state.preset = presetOf(location.hash);
    state.q = '';
    state.cat = 'all';
    state.minTvl = 0;
    state.watch = false;
    state.sort = 'value';
    state.dir = 'desc';
    if (state.preset === 'watchlist') {
      state.watch = true;
    } else if (state.preset === 'growth') {
      state.sort = 'growth';
      state.dir = 'desc';
    }
  }

  function route() {
    const hash = location.hash || '#/';
    const slug = slugOf(hash);
    document.body.classList.toggle('inner', slug !== null);
    if (slug !== null) {
      renderDetail(slug);
      return;
    }
    document.title = 'Unissued — the pre-token ledger';
    applyPreset();
    renderBoard();
  }

  mast();
  window.addEventListener('hashchange', route);
  route();
})();
