/* Unissued — the page reads window.RADAR (written by main.ts) and renders three routes:
   #/ the board, #/protocol/<slug> a detail view, #/filter/watchlist|growth a preset view.
   No network, no framework, no clock: everything is a function of the data. */
(() => {
  'use strict';

  const R = window.RADAR;
  const view = document.getElementById('view');
  const toolbar = document.getElementById('toolbar');
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  const state = { q: '', cat: 'all', chain: 'all', minTvl: 0, watch: false, band: 'all', sort: 'value', preset: '' };

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function moneyShort(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    const a = Math.abs(v);
    if (a >= 1e12) return `$${(v / 1e12).toFixed(2)}T`;
    if (a >= 1e9) return `$${(v / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B`;
    if (a >= 1e6) return `$${(v / 1e6).toFixed(a >= 1e8 ? 0 : 1)}M`;
    if (a >= 1e3) return `$${(v / 1e3).toFixed(0)}K`;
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
  function ageText(days) {
    if (days === null || days === undefined) return '—';
    if (days >= 365) return `${(days / 365).toFixed(1)}y`;
    if (days >= 60) return `${Math.round(days / 30)}mo`;
    return `${days}d`;
  }
  function catText(c) { return c === null || c === undefined || c === '' ? '—' : esc(c); }
  function verdictShort(v) { return v.replace(' per $100k at a ', ' / $100k · '); }
  function chainText(chains) {
    if (!chains || chains.length === 0) return '—';
    const more = chains.length > 1 ? ` +${chains.length - 1}` : '';
    return `<span title="${esc(chains.join(', '))}">${esc(chains[0])}${more}</span>`;
  }
  function slugOf(hash) {
    const m = /^#\/protocol\/(.+)$/.exec(hash);
    return m ? decodeURIComponent(m[1]) : null;
  }
  function presetOf(hash) {
    const m = /^#\/filter\/([a-z-]+)$/.exec(hash);
    return m ? m[1] : '';
  }

  // ---------------------------------------------------------------- masthead + footer

  function mast() {
    document.getElementById('asof').textContent = R.as_of;
    document.getElementById('modelver').textContent = R.model_version;
    const stats = [
      ['Value miss', `×${R.curve.median_miss.toFixed(1)}`, 'held-out median'],
      ['Held-out R²', R.curve.r2.toFixed(2), `${R.curve.n} peers, 5 folds`],
      ['Held-out MAPE', `${Math.round(R.curve.mape)}%`, 'every peer scored'],
      ['Pre-token rows', String(R.counts.board), `${R.counts.watchlist} watchlist + ${R.counts.early} early`],
      ['Market-capped', String(R.counts.live), `of ${R.counts.protocols}, never ranked`],
      ['Watchlist', `${R.counts.watchlist}/${R.counts.watchlist}`, 'every slug covered'],
    ];
    document.getElementById('evidence').innerHTML =
      `<p class="ev-lead"><b>Value</b> — Huber size curve on ${R.curve.n} market-tracked peers, scored on ${R.curve.folds} deterministic folds: held-out R² ${R.curve.r2.toFixed(2)}, median miss ×${R.curve.median_miss.toFixed(1)}.<br><b>Record</b> — ${R.counts.live} of ${R.counts.protocols} protocols carry a market cap; they are listed apart and never ranked.<br><b>No odds column</b> — a boosted-tree test for token status lands at chance out of sample, so this board prices the record, not a future issue.</p>` +
      stats.map(([k, v, sub]) => `<div class="stat"><span class="k">${k}</span><span class="v">${v}<em>${sub}</em></span></div>`).join('');
    // The method footer quotes the same numbers the data carries; nothing there is hand-typed.
    const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
    set('f-peers', String(R.curve.n));
    set('f-excluded', String(R.curve.excluded));
    set('f-peers-all', String(R.curve.n_all));
    set('m-r2', R.curve.r2.toFixed(2));
    set('m-mape', `${Math.round(R.curve.mape)}%`);
    set('m-r2-all', R.curve.r2_all.toFixed(2));
    set('m-mape-all', `${Math.round(R.curve.mape_all)}%`);
    set('m-miss', R.curve.median_miss.toFixed(1));
    set('m-proto', String(R.counts.protocols));
    set('m-live', String(R.counts.live));
    set('m-board', String(R.counts.board));
    set('f-source', `Snapshot: ${R.source} — as of ${R.as_of}. ${R.counts.protocols} protocols at or above $5M of TVL; the floor is ${money.format(R.floor_usd)}.`);
  }

  // ---------------------------------------------------------------- board

  function bandTest(v) {
    if (state.band === 'small') return v < 1e7;
    if (state.band === 'mid') return v >= 1e7 && v < 5e7;
    if (state.band === 'large') return v >= 5e7 && v < 2e8;
    if (state.band === 'mega') return v >= 2e8;
    return true;
  }

  const SORTS = [
    ['value', 'Implied value'],
    ['tvl', 'TVL'],
    ['growth', '7d change'],
    ['age', 'Age'],
    ['tvlrank', 'TVL rank'],
    ['name', 'Name'],
  ];

  function filtered() {
    const q = state.q.trim().toLowerCase();
    let rows = R.rows.filter((r) => {
      if (state.watch && !r.watchlist) return false;
      if (state.cat !== 'all' && (r.category ?? '—') !== state.cat) return false;
      if (state.chain !== 'all' && !r.chains.includes(state.chain)) return false;
      if (state.minTvl > 0 && r.tvl_usd < state.minTvl) return false;
      if (!bandTest(r.implied_value_usd)) return false;
      if (q) {
        const hay = `${r.name} ${r.slug} ${r.category ?? ''} ${r.chains.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    rows = rows.slice().sort((a, b) => {
      if (state.sort === 'tvl') return b.tvl_usd - a.tvl_usd || a.rank - b.rank;
      if (state.sort === 'growth') return (b.change_7d ?? -1e9) - (a.change_7d ?? -1e9) || a.rank - b.rank;
      if (state.sort === 'age') return (b.age_days ?? -1) - (a.age_days ?? -1) || a.rank - b.rank;
      if (state.sort === 'tvlrank') return a.tvl_rank - b.tvl_rank || a.rank - b.rank;
      if (state.sort === 'name') return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      return a.rank - b.rank;
    });
    return rows;
  }

  function toolbarHTML() {
    const cats = new Map();
    const chains = new Map();
    for (const r of R.rows) {
      const c = r.category ?? '—';
      cats.set(c, (cats.get(c) || 0) + 1);
      for (const ch of r.chains) chains.set(ch, (chains.get(ch) || 0) + 1);
    }
    const catOpts = [...cats.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 28);
    const chainOpts = [...chains.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 28);
    const bands = [
      ['all', 'All'],
      ['small', '<$10M'],
      ['mid', '$10–50M'],
      ['large', '$50–200M'],
      ['mega', '$200M+'],
    ];
    return `
      <label class="field search"><span>Search</span><input id="f-q" type="search" placeholder="name, slug, chain" value="${esc(state.q)}" autocomplete="off"></label>
      <label class="field"><span>Category</span><select id="f-cat">
        <option value="all">All categories</option>
        ${catOpts.map(([c, n]) => `<option value="${esc(c)}"${state.cat === c ? ' selected' : ''}>${esc(c)} (${n})</option>`).join('')}
      </select></label>
      <label class="field"><span>Chain</span><select id="f-chain">
        <option value="all">All chains</option>
        ${chainOpts.map(([c, n]) => `<option value="${esc(c)}"${state.chain === c ? ' selected' : ''}>${esc(c)} (${n})</option>`).join('')}
      </select></label>
      <label class="field tvl"><span>Min TVL $</span><input id="f-tvl" type="number" min="0" step="1000000" value="${state.minTvl || ''}" placeholder="0"></label>
      <label class="toggle"><input id="f-watch" type="checkbox"${state.watch ? ' checked' : ''}> Watchlist only</label>
      <div class="chips" role="group" aria-label="Value band">
        ${bands.map(([k, label]) => `<button class="chip" data-band="${k}" aria-pressed="${state.band === k}">${label}</button>`).join('')}
      </div>
      <label class="field"><span>Sort</span><select id="f-sort">
        ${SORTS.map(([k, label]) => `<option value="${k}"${state.sort === k ? ' selected' : ''}>${label}</option>`).join('')}
      </select></label>
      <span class="count" id="f-count"></span>`;
  }

  const TH = [
    ['rank', 'Rank', 'c-rank'],
    ['name', 'Protocol', 'c-name'],
    ['category', 'Category', 'c-cat'],
    ['chains', 'Chains', 'c-chains'],
    ['tvl', 'TVL', 'c-tvl'],
    ['growth', '7d', 'c-d7'],
    ['age', 'Age', 'c-age'],
    ['value', 'Implied value', 'c-val'],
    ['tvlrank', 'TVL rank', 'c-tvlrank'],
    ['verdict', 'Farm verdict', 'c-verdict'],
  ];

  function tableHTML(rows) {
    const maxVal = Math.max(...R.rows.map((r) => r.implied_value_usd));
    const logMax = Math.log(maxVal || 1);
    const head = TH.map(([key, label, cls]) => {
      const sortable = key !== 'rank' && key !== 'verdict';
      const active = state.sort === key;
      const aria = active ? (key === 'name' ? 'ascending' : 'descending') : 'none';
      return `<th class="${cls}${sortable ? ' sortable' : ''}"${sortable ? ` data-sort="${key}" role="button" tabindex="0" aria-sort="${aria}"` : ''}>${label}${active ? '<span class="arrow">↓</span>' : ''}</th>`;
    }).join('');
    const body = rows
      .map((r) => {
        const bar = Math.max(2, Math.min(100, (Math.log(Math.max(1, r.implied_value_usd)) / logMax) * 100));
        const pos = (v) => ((Math.max(1, Math.min(R.counts.board, v)) - 1) / Math.max(1, R.counts.board - 1)) * 100;
        const left = pos(r.p10_rank);
        const right = pos(r.p90_rank);
        return `<tr data-slug="${esc(r.slug)}" tabindex="0">
          <td class="c-rank"><div class="rk"><b>${r.rank}</b><span class="whisk" title="Bootstrap rank P10 ${r.p10_rank} – P90 ${r.p90_rank}"><i style="left:${left}%;width:${Math.max(2, right - left)}%"></i><u style="left:${pos(r.rank)}%"></u></span><small>${r.p10_rank}–${r.p90_rank}</small></div></td>
          <td class="c-name"><div class="p-name">${esc(r.name)}</div><div class="p-sub">${r.watchlist ? '<span class="wl">watchlist</span>' : 'early radar'} · #${r.rank} of ${R.counts.board}</div></td>
          <td class="c-cat"><span class="cat">${catText(r.category)}</span></td>
          <td class="c-chains"><span class="chains">${chainText(r.chains)}</span></td>
          <td class="c-tvl"><span class="tv">${moneyShort(r.tvl_usd)}</span></td>
          <td class="c-d7"><span class="d7">${pct(r.change_7d)}</span></td>
          <td class="c-age"><span class="age">${ageText(r.age_days)}</span></td>
          <td class="c-val"><div class="value"><b>${moneyShort(r.implied_value_usd)}</b><span class="bar"><i style="width:${bar}%"></i></span></div></td>
          <td class="c-tvlrank" title="TVL rank among the ${R.counts.protocols} protocols in the snapshot"><span class="tr">#${r.tvl_rank}</span></td>
          <td class="c-verdict"><div class="verdict" title="${esc(r.verdict)}">${esc(verdictShort(r.verdict))}</div></td>
        </tr>`;
      })
      .join('');
    return `<table class="ledger"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
  }

  function tapeHTML() {
    const items = R.live.slice(0, 8);
    return `<div class="tape-label"><b>Already trading</b><em>${R.counts.live} with a market cap · not ranked</em></div><div class="tape-items">${items
      .map((c) => `<div class="tape-item"><div class="n">${esc(c.name)}</div><div class="m">${moneyShort(c.mcap_usd)}</div><div class="r">${catText(c.category)}</div></div>`)
      .join('')}</div>`;
  }

  function presetNote() {
    if (state.preset === 'watchlist') {
      return `<p class="preset">Watchlist view — all ${R.counts.watchlist} protocols at or above ${moneyShort(R.floor_usd)} that record no token, in rank order. Every one is ranked in the ledger below.</p>`;
    }
    if (state.preset === 'growth') {
      return `<p class="preset">Growth view — the ledger sorted by seven-day TVL change. Fast movers first; the implied-value ranking is #1 to #${R.counts.board}.</p>`;
    }
    return '';
  }

  function legendHTML() {
    return `<p class="legend"><b>Implied value</b> is the Huber size curve at the row's TVL, times its seven-day growth and its maturity without a token. <b>#</b> under the value is the row's TVL rank among all ${R.counts.protocols} protocols in the snapshot — how big it is, not where it ranks here. No odds are claimed: token status is not predictable from these fields, so the board prices the record it can see.</p>`;
  }
  function renderBoard() {
    toolbar.style.display = '';
    document.getElementById('tape').style.display = '';
    document.getElementById('tape').innerHTML = tapeHTML();
    toolbar.innerHTML = toolbarHTML();
    view.innerHTML = `${presetNote()}${state.preset ? '' : legendHTML()}<div class="panel-wrap"><div class="table-wrap" id="tw"></div></div>`;
    bindToolbar();
    renderRows();
  }

  function renderRows() {
    const rows = filtered();
    const tw = document.getElementById('tw');
    tw.innerHTML = rows.length ? tableHTML(rows) : '<p class="empty">No row matches these filters. Clear one and the ledger returns.</p>';
    const count = document.getElementById('f-count');
    if (count) count.innerHTML = `<b>${rows.length}</b> of ${R.counts.board} rows · ${R.counts.watchlist} watchlist + ${R.counts.early} early`;
    const sortSel = document.getElementById('f-sort');
    if (sortSel) sortSel.value = state.sort;
    tw.onclick = (e) => {
      const th = e.target.closest('th[data-sort]');
      if (th) {
        state.sort = th.getAttribute('data-sort');
        renderRows();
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
        state.sort = th.getAttribute('data-sort');
        renderRows();
        return;
      }
      const tr = e.target.closest('tr[data-slug]');
      if (tr) {
        e.preventDefault();
        location.hash = `#/protocol/${encodeURIComponent(tr.getAttribute('data-slug'))}`;
      }
    };
  }

  function bindToolbar() {
    const q = document.getElementById('f-q');
    q.addEventListener('input', () => { state.q = q.value; renderRows(); });
    const cat = document.getElementById('f-cat');
    cat.addEventListener('change', () => { state.cat = cat.value; renderRows(); });
    const chain = document.getElementById('f-chain');
    chain.addEventListener('change', () => { state.chain = chain.value; renderRows(); });
    const tvl = document.getElementById('f-tvl');
    tvl.addEventListener('input', () => { state.minTvl = Math.max(0, Number(tvl.value) || 0); renderRows(); });
    const watch = document.getElementById('f-watch');
    watch.addEventListener('change', () => { state.watch = watch.checked; renderRows(); });
    for (const chip of toolbar.querySelectorAll('[data-band]')) {
      chip.addEventListener('click', () => {
        state.band = chip.getAttribute('data-band');
        for (const c of toolbar.querySelectorAll('[data-band]')) c.setAttribute('aria-pressed', String(c === chip));
        renderRows();
      });
    }
    const sort = document.getElementById('f-sort');
    sort.addEventListener('change', () => { state.sort = sort.value; renderRows(); });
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
      .sort((a, b) => a.d - b.d || (a.c.slug < b.c.slug ? -1 : a.c.slug > b.c.slug ? 1 : 0))
      .slice(0, 4)
      .map((x) => x.c);
  }

  function stepParts(step) {
    const m = /^(.*?)\s*Cost:\s*(.*?)\s*Time:\s*(.*)\.$/.exec(step);
    if (!m) return { txt: step, cost: '', time: '' };
    return { txt: m[1], cost: m[2], time: m[3] };
  }

  function pos(v) {
    return ((Math.max(1, Math.min(R.counts.board, v)) - 1) / Math.max(1, R.counts.board - 1)) * 100;
  }

  function rangeCard(r) {
    const tick = (v) => Math.min(92, Math.max(8, pos(v)));
    return `<div class="range">
      <div class="axis" aria-label="Bootstrap rank range P10 ${r.p10_rank} to P90 ${r.p90_rank}">
        <span class="band" style="left:${pos(r.p10_rank)}%;width:${Math.max(1.5, pos(r.p90_rank) - pos(r.p10_rank))}%"></span>
        <span class="dot" style="left:${pos(r.rank)}%"></span>
        <span class="tick" style="left:${tick(r.p10_rank)}%">P10 · ${r.p10_rank}</span>
        <span class="tick" style="left:${tick(r.p90_rank)}%">P90 · ${r.p90_rank}</span>
      </div>
      <div class="ends"><span>rank 1</span><span>rank ${R.counts.board}</span></div>
    </div>`;
  }

  function renderDetail(slug) {
    const r = detailRow(slug);
    toolbar.style.display = 'none';
    document.getElementById('tape').style.display = 'none';
    if (!r) {
      view.innerHTML = `<div class="detail"><a class="back" href="#/">← The ledger</a><p class="empty">No protocol on this ledger has the slug “${esc(slug)}”.</p></div>`;
      return;
    }
    const peersList = comps(r);
    const growthNote = r.change_7d === null ? 'no seven-day report: neutral' : `${r.change_7d >= 0 ? '+' : ''}${r.change_7d.toFixed(2)}% over seven days`;
    const ageNote = r.age_days === null ? 'age unknown: neutral 1.00' : `${ageText(r.age_days)} since ${r.listed_at}`;
    // Sensitivity is arithmetic on this row's own factors: no new claim, just the slope of the curve.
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
        return `<li><div><div class="txt">${esc(p.txt)}</div><div class="chips2"><span class="tag cost">Cost: ${esc(p.cost)}</span><span class="tag time">Time: ${esc(p.time)}</span></div></div></li>`;
      })
      .join('');
    view.innerHTML = `
      <div class="detail">
        <a class="back" href="#/">← The ledger</a>
        <div class="d-head">
          <div>
            <div class="eyebrow">Rank ${r.rank} of ${R.counts.board} ${r.watchlist ? '· watchlist' : '· early radar'}</div>
            <h1>${esc(r.name)}</h1>
            <div class="d-meta"><span>${catText(r.category)}</span><span class="dot">·</span><span>${esc(r.chains.join(', ') || 'no chain recorded')}</span><span class="dot">·</span><span>${r.listed_at ? `tracked since ${r.listed_at}` : 'listing date unknown'}</span><span class="dot">·</span><span>records no token</span></div>
          </div>
          <div class="d-value"><div class="lab">Implied value</div><div class="big">${moneyShort(r.implied_value_usd)}</div><div class="sub">${money.format(r.implied_value_usd)} · model estimate, not a forecast</div></div>
        </div>
        <div class="stats">
          <div class="s"><span class="k">TVL</span><span class="v">${moneyShort(r.tvl_usd)}</span></div>
          <div class="s"><span class="k">7d TVL change</span><span class="v">${r.change_7d === null ? '—' : `${r.change_7d >= 0 ? '+' : ''}${r.change_7d.toFixed(2)}%`}</span></div>
          <div class="s"><span class="k">Age without a token</span><span class="v">${ageText(r.age_days)} <small>${r.age_days === null ? 'unknown' : 'tracked'}</small></span></div>
          <div class="s"><span class="k">TVL rank</span><span class="v">#${r.tvl_rank} <small>of ${R.counts.protocols}</small></span></div>
          <div class="s"><span class="k">Base from peers</span><span class="v">${moneyShort(r.base_value_usd)}</span></div>
          <div class="s"><span class="k">Bootstrap rank</span><span class="v">${r.p10_rank}–${r.p90_rank} <small>P10–P90</small></span></div>
        </div>
        <div class="cols">
          <div class="card">
            <h2>The value, in three factors</h2>
            <div class="break">
              <div class="row"><div class="lab">Peer curve at ${moneyShort(r.tvl_usd)} of TVL<small>log mcap = ${R.curve.b0} + ${R.curve.b1} × log TVL, Huber fit on ${R.curve.n} market-tracked peers</small></div><div class="fig">${moneyShort(r.base_value_usd)}</div></div>
              <div class="row"><div class="lab">× Growth<small>${growthNote}, clamped to −50%/+100%</small></div><div class="fig">×${r.growth_multiplier.toFixed(2)}</div></div>
              <div class="row"><div class="lab">× Maturity<small>${ageNote}</small></div><div class="fig">×${r.maturity_multiplier.toFixed(2)}</div></div>
              <div class="row total"><div class="lab">Implied value<small>whole dollars, this ledger's claim</small></div><div class="fig">${moneyShort(r.implied_value_usd)}</div></div>
            </div>
          </div>
          <div class="card">
            <h2>Where the rank could land</h2>
            ${rangeCard(r)}
            <div class="note">Two hundred seeded draws resample the peer residuals of the curve and re-rank every row. The band is the middle 80% of this row's rank; its width is the fit's honest uncertainty, not a trading range.</div>
            <div class="sens-block">
              <div class="ob-head"><span class="k">What would move it</span><span class="v">now ${moneyShort(r.implied_value_usd)}</span></div>
              <table class="sens"><tbody>${sens}</tbody></table>
              <div class="note">Each line moves one factor and holds the other two: arithmetic on this row's curve and multipliers, not a forecast. The TVL lines use the curve's exponent, ${R.curve.b1.toFixed(3)}.</div>
            </div>
          </div>
        </div>
        <div class="plan">
          <div class="plan-head"><h2>The farm plan</h2><div class="v">${esc(r.verdict)}</div></div>
          <ol class="steps">${steps}</ol>
        </div>
        <div class="comps">
          <h2>Nearest live-token comparisons</h2>
          <table><thead><tr><th>Protocol</th><th>Category</th><th class="r">TVL</th><th class="r">Market cap</th><th class="r">Mkt / TVL</th><th class="r">7d</th></tr></thead>
          <tbody>${peersList
            .map((c) => `<tr><td>${esc(c.name)} <span class="sl">${esc(c.slug)}</span></td><td>${catText(c.category)}</td><td class="r">${moneyShort(c.tvl_usd)}</td><td class="r">${moneyShort(c.mcap_usd)}</td><td class="r ratio">${(c.mcap_usd / Math.max(1, c.tvl_usd)).toFixed(2)}×</td><td class="r">${pct(c.change_7d)}</td></tr>`)
            .join('')}</tbody></table>
          <p class="note">Closest by TVL, with a same-category preference. Their market cap over TVL is the market's own multiple; the curve above is the fit of that multiple across ${R.curve.n} market-tracked trading protocols. A ratio far from the peers is a question, not a promise.</p>
        </div>
      </div>`;
  }

  // ---------------------------------------------------------------- router

  function applyPreset() {
    state.preset = presetOf(location.hash);
    state.q = '';
    state.cat = 'all';
    state.chain = 'all';
    state.minTvl = 0;
    state.band = 'all';
    state.watch = false;
    state.sort = 'value';
    if (state.preset === 'watchlist') {
      state.watch = true;
    } else if (state.preset === 'growth') {
      state.sort = 'growth';
    }
  }

  function route() {
    const hash = location.hash || '#/';
    const slug = slugOf(hash);
    if (slug !== null) {
      renderDetail(slug);
      return;
    }
    applyPreset();
    renderBoard();
  }

  mast();
  window.addEventListener('hashchange', route);
  route();
})();
