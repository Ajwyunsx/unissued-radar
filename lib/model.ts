// The scoring model behind Unissued: a pre-token launch radar over a sealed DefiLlama snapshot.
//
// Everything in this file is a pure function of the snapshot bytes. No clock, no unseeded random
// source, no locale-dependent formatting: the same input writes the same board on every run.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  peer_min_mcap: number;
  bootstrap_draws: number;
  bootstrap_seed: number;
  airdrop_share: number;
  campaign_weeks: number;
  value_ceiling: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.35,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.7,
  maturity_range: 0.45,
  maturity_days: 600,
  unknown_age_days: 365,
  peer_min_mcap: 1_000_000,
  bootstrap_draws: 200,
  bootstrap_seed: 20_261_210,
  airdrop_share: 0.06,
  campaign_weeks: 104,
  value_ceiling: 100_000_000_000_000,
};

export const MODEL_VERSION = 'unissued-1.2b';

export const BOARD_ROWS = 198;
export const EARLY_ROWS = 158;
export const LIVE_ROWS = 12;

export interface ValueCurve {
  b0: number;
  b1: number;
  scale: number;
  residuals: number[];
  n: number;
  n_all: number;
  excluded: number;
  mode: 'curated' | 'global';
  r2: number;
  mape: number;
  r2_all: number;
  mape_all: number;
  median_miss: number;
  folds: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  token_status: 'pre-token';
  implied_value_usd: number;
  base_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  tvl_rank: number;
  p10_rank: number;
  p90_rank: number;
  watchlist: boolean;
  verdict: string;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: ModelConstants;
  curve: {
    b0: number;
    b1: number;
    n: number;
    n_all: number;
    excluded: number;
    mode: 'curated' | 'global';
    r2: number;
    mape: number;
    r2_all: number;
    mape_all: number;
    median_miss: number;
    folds: number;
  };
  counts: { protocols: number; watchlist: number; board: number; early: number; live: number; peers: number };
  rows: BoardRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

// ---------------------------------------------------------------- small numeric helpers

const DAY_MS = 86_400_000;

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function round(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.floor(q * (sorted.length - 1));
  return sorted[clamp(index, 0, sorted.length - 1)]!;
}

// ---------------------------------------------------------------- identity and randomness

function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const now = Date.parse(`${asOf}T00:00:00Z`);
  const then = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(now) || !Number.isFinite(then)) return null;
  return Math.max(0, Math.floor((now - then) / DAY_MS));
}

function hashSlug(slug: string): number {
  let hash = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    hash ^= slug.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- classification

function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSION_TAIL.test(p.name);
}

const MARKET_TRACKED_CATEGORIES = new Set<string>([
  'lending',
  'cdp',
  'cdp manager',
  'collateral management',
  'collateral markets',
  'uncollateralized lending',
  'dexs',
  'yield',
  'yield aggregator',
  'farm',
  'leveraged farming',
  'basis trading',
  'derivatives',
  'options',
  'options vault',
  'interest rate derivatives',
  'synthetics',
  'insurance',
  'onchain capital allocator',
  'risk curators',
  'indexes',
  'prediction market',
  'nft marketplace',
]);

function isMarketTracked(category: string | null): boolean {
  return MARKET_TRACKED_CATEGORIES.has((category ?? '').toLowerCase());
}

function peersOf(snapshot: Snapshot, model: ModelConstants): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd >= model.peer_min_mcap && p.tvl_usd > 0,
  );
}

// ---------------------------------------------------------------- the value curve

interface HuberFit {
  b0: number;
  b1: number;
  residuals: number[];
  scale: number;
}

function weightedOls(xs: number[], ys: number[], ws: number[]): { b0: number; b1: number } {
  let sw = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < xs.length; i++) {
    const w = ws[i]!;
    sw += w;
    sx += w * xs[i]!;
    sy += w * ys[i]!;
  }
  if (sw === 0) return { b0: 0, b1: 0 };
  const mx = sx / sw;
  const my = sy / sw;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < xs.length; i++) {
    const w = ws[i]!;
    sxx += w * (xs[i]! - mx) * (xs[i]! - mx);
    sxy += w * (xs[i]! - mx) * (ys[i]! - my);
  }
  const b1 = sxx === 0 ? 0 : sxy / sxx;
  return { b0: my - b1 * mx, b1 };
}

function huberFit(xs: number[], ys: number[]): HuberFit {
  let weights = xs.map(() => 1);
  let residuals: number[] = [];
  let scale = 1;
  for (let pass = 0; pass < 3; pass++) {
    const fit = weightedOls(xs, ys, weights);
    residuals = ys.map((y, i) => y - (fit.b0 + fit.b1 * xs[i]!));
    const centre = median(residuals);
    const mad = median(residuals.map((r) => Math.abs(r - centre)));
    scale = Math.max(1.4826 * mad, 1e-9);
    const k = 1.345 * scale;
    weights = residuals.map((r) => (Math.abs(r) <= k ? 1 : k / Math.abs(r)));
  }
  const final = weightedOls(xs, ys, weights);
  residuals = ys.map((y, i) => y - (final.b0 + final.b1 * xs[i]!));
  const centre = median(residuals);
  const mad = median(residuals.map((r) => Math.abs(r - centre)));
  scale = Math.max(1.4826 * mad, 1e-9);
  return { b0: final.b0, b1: final.b1, residuals, scale };
}

interface HoldoutScore {
  r2: number;
  mape: number;
  median_miss: number;
}

function holdoutScore(
  peers: SnapshotProtocol[],
  folds: number,
  trainOn: (p: SnapshotProtocol) => boolean,
): HoldoutScore {
  const predictions = peers.map(() => 0);
  for (let fold = 0; fold < folds; fold++) {
    const trainX: number[] = [];
    const trainY: number[] = [];
    const testAt: number[] = [];
    for (let i = 0; i < peers.length; i++) {
      const peer = peers[i]!;
      if (hashSlug(peer.slug) % folds === fold) {
        testAt.push(i);
      } else if (trainOn(peer)) {
        trainX.push(Math.log(peer.tvl_usd));
        trainY.push(Math.log(peer.mcap_usd as number));
      }
    }
    const fit = huberFit(trainX, trainY);
    for (const i of testAt) predictions[i] = fit.b0 + fit.b1 * Math.log(peers[i]!.tvl_usd);
  }
  const observed = peers.map((p) => Math.log(p.mcap_usd as number));
  const centre = mean(observed);
  let sse = 0;
  let sst = 0;
  let ape = 0;
  const misses: number[] = [];
  for (let i = 0; i < peers.length; i++) {
    const y = observed[i]!;
    const predicted = predictions[i]!;
    sse += (y - predicted) * (y - predicted);
    sst += (y - centre) * (y - centre);
    const ratio = Math.exp(predicted) / (peers[i]!.mcap_usd as number);
    ape += Math.abs(ratio - 1);
    misses.push(Math.max(ratio, 1 / ratio));
  }
  return {
    r2: sst === 0 ? 0 : 1 - sse / sst,
    mape: peers.length === 0 ? 0 : (ape / peers.length) * 100,
    median_miss: median(misses),
  };
}

export function fitValueCurve(snapshot: Snapshot): ValueCurve {
  const allPeers = peersOf(snapshot, MODEL);
  const curated = allPeers.filter((p) => isMarketTracked(p.category));
  const globalScore = holdoutScore(allPeers, 5, () => true);
  const curatedScore = holdoutScore(allPeers, 5, (p) => isMarketTracked(p.category));
  const useCurated = curated.length >= 20 && curatedScore.mape < globalScore.mape;
  const train = useCurated ? curated : allPeers;
  const fit = huberFit(
    train.map((p) => Math.log(p.tvl_usd)),
    train.map((p) => Math.log(p.mcap_usd as number)),
  );
  const chosen = useCurated ? curatedScore : globalScore;
  const other = useCurated ? globalScore : curatedScore;
  return {
    b0: fit.b0,
    b1: fit.b1,
    scale: fit.scale,
    residuals: fit.residuals,
    n: train.length,
    n_all: allPeers.length,
    excluded: allPeers.length - curated.length,
    mode: useCurated ? 'curated' : 'global',
    r2: round(chosen.r2, 3),
    mape: round(chosen.mape, 1),
    r2_all: round(other.r2, 3),
    mape_all: round(other.mape, 1),
    median_miss: round(chosen.median_miss, 2),
    folds: 5,
  };
}

function baseValue(tvl: number, curve: ValueCurve): number {
  return Math.exp(curve.b0 + curve.b1 * Math.log(Math.max(1, tvl)));
}

function tvlRanks(protocols: SnapshotProtocol[]): Map<string, number> {
  const ordered = protocols.slice().sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const ranks = new Map<string, number>();
  for (let i = 0; i < ordered.length; i++) {
    if (!ranks.has(ordered[i]!.slug)) ranks.set(ordered[i]!.slug, i + 1);
  }
  return ranks;
}

function growthMultiplier(change7d: number | null, model: ModelConstants = MODEL): number {
  const clamped = clamp(change7d ?? 0, model.growth_floor, model.growth_cap);
  return 1 + (clamped / 100) * model.growth_weight;
}

function maturityMultiplier(age: number | null, model: ModelConstants = MODEL): number {
  if (age === null) return 1;
  const capped = Math.min(Math.max(age, 0), 3600);
  return model.maturity_floor + model.maturity_range * (1 - Math.exp(-capped / model.maturity_days));
}

// ---------------------------------------------------------------- the pitch text

function verdictFor(implied: number, tvl: number): string {
  const ratio = implied / tvl;
  const weekly = ((ratio * 100_000) * 0.06) / 104;
  const perWeek = weekly >= 10 ? `${Math.round(weekly)}` : weekly.toFixed(1);
  return `≈$${perWeek}/wk per $100k at a 6% airdrop share`;
}

function farmPlan(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const capital = p.tvl_usd >= 5_000_000_000 ? 250 : p.tvl_usd >= 1_000_000_000 ? 150 : p.tvl_usd >= 100_000_000 ? 100 : p.tvl_usd >= 25_000_000 ? 75 : 50;
  const hold = age === null ? 30 : age < 120 ? 45 : age < 365 ? 60 : age < 730 ? 45 : 30;
  const gas = capital >= 150 ? 8 : 4;
  const category = (p.category ?? '').toLowerCase();

  let action: string;
  if (/lend|cdp|collateral/.test(category)) {
    action = `Supply USDC as collateral on ${chain} and keep a small borrow open so the wallet reads as a real user`;
  } else if (/dex|amm|liquidity/.test(category)) {
    action = `Provide two-sided liquidity in the deepest pool on ${chain} and let the position sit`;
  } else if (/staking|restak/.test(category)) {
    action = `Stake the native asset through the protocol on ${chain} and leave it staked`;
  } else if (/bridge/.test(category)) {
    action = `Bridge USDC through the protocol onto ${chain} and keep using the destination app`;
  } else if (/yield|farm|basis/.test(category)) {
    action = `Deposit USDC into the protocol's main vault on ${chain} and leave it compounding`;
  } else if (/rwa|allocator|curator|index/.test(category)) {
    action = `Deposit into the vault on ${chain} and keep the shares for the whole season`;
  } else if (/derivative|perpetual|option/.test(category)) {
    action = `Post USDC margin on ${chain} and run a small hedge once a month`;
  } else if (category === 'chain') {
    action = `Bridge USDC onto ${chain} and use its main app every week`;
  } else {
    action = `Deposit USDC on ${chain} and keep the position open through the campaign`;
  }

  const steps: string[] = [
    `Start from a fresh wallet used only for this farm, and write the seed phrase down offline. Cost: $0 beyond the wallet. Time: 10 minutes.`,
    `${action}. Cost: $${capital} of capital plus about $${gas} of gas. Time: 25 minutes.`,
    `Repeat the same deposit every week so the wallet looks like a habit rather than a one-off. Cost: about $2 of gas a week. Time: 10 minutes a week.`,
    `Keep the position open for at least ${hold} days and leave the capital working through the whole window. Cost: the $${capital} stays deposited. Time: ${hold} days.`,
  ];
  if (age !== null && age > 730) {
    steps.push(
      `This protocol has gone ${Math.floor(age / 365)}+ years without a token, so hold one more month in case a late snapshot lands. Cost: nothing extra beyond keeping the position. Time: 30 days.`,
    );
  }
  steps.push(
    `Check the project's own domain and docs before claiming anything, and never pay anyone to claim. Cost: $0 to check; never pay to claim. Time: 10 minutes.`,
    `Log the position and unwind it if the protocol's TVL falls 20% in a week. Cost: gas to exit only. Time: 15 minutes.`,
  );

  return steps.map((step) => {
    let text = step;
    if (text.length > 600) text = `${text.slice(0, 596)}...`;
    if (text.length < 20) text = `${text} Cost: $0. Time: 5 minutes.`;
    return text;
  });
}

// ---------------------------------------------------------------- the board

interface ScoredRow {
  protocol: SnapshotProtocol;
  age: number | null;
  base: number;
  growth: number;
  maturity: number;
  implied: number;
}

function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL, valueCurve?: ValueCurve): BoardRow[] {
  const bySlug = new Map<string, SnapshotProtocol>();
  for (const protocol of snapshot.protocols) {
    if (!bySlug.has(protocol.slug)) bySlug.set(protocol.slug, protocol);
  }

  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const protocol = bySlug.get(slug);
    if (protocol !== undefined && !chosen.has(slug)) chosen.set(slug, protocol);
  }

  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  let earlyCount = 0;
  for (const protocol of early) {
    if (chosen.has(protocol.slug)) continue;
    chosen.set(protocol.slug, protocol);
    earlyCount++;
  }

  const curve = valueCurve ?? fitValueCurve(snapshot);
  const ranked = tvlRanks(snapshot.protocols);

  const scored: ScoredRow[] = [];
  for (const protocol of chosen.values()) {
    const age = ageDays(snapshot.as_of, protocol.listed_at);
    const base = baseValue(protocol.tvl_usd, curve);
    const growth = growthMultiplier(protocol.change_7d, model);
    const maturity = maturityMultiplier(age, model);
    const implied = Math.min(model.value_ceiling, Math.max(1, Math.round(base * growth * maturity)));
    scored.push({ protocol, age, base, growth, maturity, implied });
  }

  scored.sort((a, b) => b.implied - a.implied || (a.protocol.slug < b.protocol.slug ? -1 : a.protocol.slug > b.protocol.slug ? 1 : 0));

  const draws = model.bootstrap_draws;
  const rankDraws: number[][] = scored.map(() => new Array<number>(draws).fill(0));
  const indexOfSlug = new Map<string, number>();
  for (let i = 0; i < scored.length; i++) indexOfSlug.set(scored[i]!.protocol.slug, i);

  const rng = mulberry32(model.bootstrap_seed);
  const residuals = curve.residuals;
  for (let draw = 0; draw < draws; draw++) {
    const values = scored.map((row) => {
      const residual = residuals[Math.floor(rng() * residuals.length)] ?? 0;
      return Math.exp(Math.log(Math.max(1, row.base)) + residual) * row.growth * row.maturity;
    });
    const order = scored
      .map((row, i) => ({ slug: row.protocol.slug, value: values[i]! }))
      .sort((a, b) => b.value - a.value || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
    for (let k = 0; k < order.length; k++) {
      const at = indexOfSlug.get(order[k]!.slug)!;
      rankDraws[at]![draw] = k + 1;
    }
  }

  return scored.map((row, i) => {
    const rank = i + 1;
    const ranks = rankDraws[i]!.slice().sort((a, b) => a - b);
    const p10 = Math.min(percentile(ranks, 0.1), rank);
    const p90 = Math.max(percentile(ranks, 0.9), rank);
    const protocol = row.protocol;
    return {
      rank,
      slug: protocol.slug,
      name: protocol.name,
      category: protocol.category,
      chains: protocol.chains,
      tvl_usd: protocol.tvl_usd,
      change_7d: protocol.change_7d,
      mcap_usd: protocol.mcap_usd,
      listed_at: protocol.listed_at,
      age_days: row.age,
      token_status: 'pre-token',
      implied_value_usd: row.implied,
      base_value_usd: Math.round(row.base),
      growth_multiplier: round(row.growth, 3),
      maturity_multiplier: round(row.maturity, 3),
      tvl_rank: ranked.get(protocol.slug) ?? 0,
      p10_rank: p10,
      p90_rank: p90,
      watchlist: snapshot.watchlist.includes(protocol.slug),
      verdict: verdictFor(row.implied, protocol.tvl_usd),
      farm_steps: farmPlan(protocol, row.age),
    };
  });
}

function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
    .sort(
      (a, b) =>
        (b.mcap_usd as number) - (a.mcap_usd as number) ||
        b.tvl_usd - a.tvl_usd ||
        (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
    )
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd as number,
      change_7d: p.change_7d,
    }));
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const curve = fitValueCurve(snapshot);
  const board = buildBoard(snapshot, MODEL, curve);
  const live = liveRows(snapshot);
  const earlyCount = board.length - snapshot.watchlist.filter((slug) => board.some((row) => row.slug === slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model: MODEL,
    curve: {
      b0: round(curve.b0, 4),
      b1: round(curve.b1, 4),
      n: curve.n,
      n_all: curve.n_all,
      excluded: curve.excluded,
      mode: curve.mode,
      r2: curve.r2,
      mape: curve.mape,
      r2_all: curve.r2_all,
      mape_all: curve.mape_all,
      median_miss: curve.median_miss,
      folds: curve.folds,
    },
    counts: {
      protocols: snapshot.protocols.length,
      watchlist: snapshot.watchlist.length,
      board: board.length,
      early: earlyCount,
      live: live.length,
      peers: curve.n,
    },
    rows: board,
    live,
  };
  return { board, radar };
}

// ---------------------------------------------------------------- parsers and self-check

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringsOnly(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new SnapshotError(`snapshot is not valid JSON: ${(error as Error).message}`);
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot must be a JSON object');
  }
  const record = raw as Record<string, unknown>;

  const asOf = record.as_of;
  if (typeof asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
    throw new SnapshotError('snapshot.as_of must be a YYYY-MM-DD date string');
  }
  const source = record.source;
  if (typeof source !== 'string' || source.length === 0) {
    throw new SnapshotError('snapshot.source must be a non-empty string');
  }
  const floor = record.floor_usd;
  if (typeof floor !== 'number' || !Number.isSafeInteger(floor) || floor <= 0) {
    throw new SnapshotError('snapshot.floor_usd must be a positive safe integer');
  }
  if (!Array.isArray(record.protocols)) {
    throw new SnapshotError('snapshot.protocols must be an array');
  }
  if (!Array.isArray(record.watchlist) || record.watchlist.some((slug) => typeof slug !== 'string')) {
    throw new SnapshotError('snapshot.watchlist must be an array of strings');
  }

  const protocols: SnapshotProtocol[] = record.protocols.map((entry, at) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new SnapshotError(`snapshot.protocols[${at}] must be an object`);
    }
    const item = entry as Record<string, unknown>;
    const slug = item.slug;
    const name = item.name;
    if (typeof slug !== 'string' || slug.length === 0) {
      throw new SnapshotError(`snapshot.protocols[${at}].slug must be a non-empty string`);
    }
    if (typeof name !== 'string' || name.length === 0) {
      throw new SnapshotError(`snapshot.protocols[${at}].name must be a non-empty string`);
    }
    const tvl = item.tvl_usd;
    if (typeof tvl !== 'number' || !Number.isFinite(tvl)) {
      throw new SnapshotError(`snapshot.protocols[${at}].tvl_usd must be a finite number`);
    }
    return {
      slug,
      name,
      category: stringOrNull(item.category),
      chains: stringsOnly(item.chains),
      tvl_usd: tvl,
      change_7d: numberOrNull(item.change_7d),
      mcap_usd: numberOrNull(item.mcap_usd),
      listed_at: stringOrNull(item.listed_at),
      gecko_id: stringOrNull(item.gecko_id),
      symbol: stringOrNull(item.symbol),
    };
  });

  return { as_of: asOf, source, floor_usd: floor, protocols, watchlist: record.watchlist as string[] };
}

const FARM_STEP_LINE = /Cost: .+ Time: .+\.$/;

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const seenSlugs = new Set<string>();
  for (const row of board) {
    if (seenSlugs.has(row.slug)) return `the board lists ${row.slug} twice`;
    seenSlugs.add(row.slug);
  }
  for (const slug of snapshot.watchlist) {
    if (!seenSlugs.has(slug)) return `the watchlist slug ${slug} is missing from the board`;
  }

  const seenRanks = new Set<number>();
  for (const row of board) {
    if (!Number.isInteger(row.rank) || row.rank < 1 || row.rank > board.length) {
      return `rank ${row.rank} for ${row.slug} falls outside 1..${board.length}`;
    }
    if (seenRanks.has(row.rank)) return `rank ${row.rank} is used twice`;
    seenRanks.add(row.rank);
  }

  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `values rise again at rank ${board[i]!.rank}`;
    }
  }
  if (board.length >= 2 && new Set(board.map((row) => row.implied_value_usd)).size === 1) {
    return 'every implied value is identical';
  }

  for (const row of board) {
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0 || row.implied_value_usd > 1e14) {
      return `implied value ${row.implied_value_usd} for ${row.slug} is outside the allowed range`;
    }
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `the farm plan for ${row.slug} has ${row.farm_steps.length} steps`;
    }
    for (const step of row.farm_steps) {
      const text = String(step).trim();
      if (text.length < 20 || text.length > 600) return `a farm step for ${row.slug} is ${text.length} characters`;
      if (!FARM_STEP_LINE.test(text)) return `a farm step for ${row.slug} has no cost and time line`;
    }
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
