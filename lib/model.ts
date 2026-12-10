// Unissued — the pre-token ledger.
//
// One sealed snapshot in, one ranked board out. No protocol name is ever special-cased: every row is
// scored by the same functions from the snapshot's own ten fields.
//
// WHAT THE BOARD CLAIMS
// A protocol's launch is the token it may issue one day. The board asks what that token would be worth
// if the protocol's record stayed as it is. It does not say a token exists, will exist, or when: a row
// says the protocol RECORDS no token, and every dollar figure is this entry's own estimate.
//
// THE VALUE CURVE
// Peers are the protocols that record a token with a market cap of $1M or more. Not every peer's market
// cap tracks its TVL: a CEX, a bridge, a liquid-staking receipt, a restaking token, a stablecoin, an RWA
// wrapper or a chain trades on things other than the TVL it custodies. Those records are set aside from
// the fit (they stay in the validation set) because their market cap is structurally mispriced against
// the money they hold. On the market-tracked peers we fit
//
//   log(mcap_usd) = b0 + b1 * log(tvl_usd)
//
// by iteratively reweighted least squares with a Huber loss (three passes, 1.345 sigma). Both the
// curated fit and the all-peer fit are validated on the same five deterministic folds
// (fold = FNV-1a(slug) % 5) and scored on every peer, curated or not, so the two curves are compared on
// identical records; the one with the lower held-out MAPE is used, and the comparison is stated on the
// page. A pre-token protocol's base value is exp(b0 + b1 * log(tvl)).
//
// IMPLIED VALUE
//
//   growth   = 1 + 0.35 * clamp(change_7d, -50, +100) / 100
//   maturity = 0.70 + 0.45 * (1 - exp(-age_days / 600))       (unknown age: neutral 1.00)
//   implied  = round(base * growth * maturity)
//
// TOKEN ODDS
// A small logistic score on (log TVL, age, chain count, seven market-tracked category groups) predicts
// whether a protocol records a token; it is fit on all 758 protocols and validated on a held-out fold
// (AUC and Brier). The coarser group set of the first model is refit alongside it and the better
// held-out AUC wins, so the page's odds are never the weaker of the two.
//
// RANK RANGES
// 200 seeded bootstrap draws (mulberry32, seed 20261210) resample the peer residuals of the value
// curve, recompute every implied value and rank, and keep each row's P10/P90 rank.
//
// FARM PLANS
// Six concrete steps per row, derived only from category, chains, TVL and age. Each step ends with its
// cost and its time. Each row also carries a verdict: the expected value per week of farming it.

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

export const MODEL_VERSION = 'unissued-1.1';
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
  folds: number;
}

export interface OddsModel {
  mu: number[];
  sd: number[];
  w: number[];
  auc: number;
  brier: number;
  auc_base: number;
  brier_base: number;
  variant: 'market-groups' | 'simple-groups';
  n: number;
  positives: number;
  features: number;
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
  token_odds: number;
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
    folds: number;
  };
  odds: { auc: number; brier: number; auc_base: number; brier_base: number; variant: string; features: number; n: number; positives: number };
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

const DAY_MS = 86_400_000;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function round(n: number, places: number): number {
  const p = 10 ** places;
  return Math.round(n * p) / p;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** FNV-1a over a slug: the deterministic fold and tie-break hash. */
function hashSlug(slug: string): number {
  let h = 2_166_136_261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16_777_619) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32: the one PRNG, seeded once, so two runs draw the same numbers. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function mean(values: number[]): number {
  let sum = 0;
  for (const v of values) sum += v;
  return values.length === 0 ? 0 : sum / values.length;
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/**
 * Categories whose token market cap tends to track the protocol's TVL: the venue's fee or credit flow is
 * what the token is a claim on. Everything else — CEX, bridge (all three kinds), liquid staking and
 * restaking, stablecoins and reserve currencies, RWA wrappers, chains, privacy and payments rails,
 * launchpads, token lockers, AI-agent platforms — trades on something other than the TVL it holds, so it
 * is set aside from the fit (but kept in the held-out scored set, so the leave-out is never free).
 */
const MARKET_TRACKED_CATEGORIES = new Set([
  // credit
  'lending',
  'cdp',
  'cdp manager',
  'collateral management',
  'collateral markets',
  'uncollateralized lending',
  // spot and perps venues
  'dexs',
  // yield and basis
  'yield',
  'yield aggregator',
  'farm',
  'leveraged farming',
  'basis trading',
  // derivatives
  'derivatives',
  'options',
  'options vault',
  'interest rate derivatives',
  'synthetics',
  'insurance',
  // curated capital
  'onchain capital allocator',
  'risk curators',
  'indexes',
  // niche venue markets
  'prediction market',
  'nft marketplace',
]);

export function isMarketTracked(category: string | null): boolean {
  return MARKET_TRACKED_CATEGORIES.has((category ?? '').toLowerCase());
}

export function peersOf(
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
  curatedOnly = false,
): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) =>
      p.mcap_usd !== null &&
      p.mcap_usd >= model.peer_min_mcap &&
      p.tvl_usd > 0 &&
      (!curatedOnly || isMarketTracked(p.category)),
  );
}

interface WeightedFit {
  b0: number;
  b1: number;
}

function weightedOls(xs: number[], ys: number[], ws: number[]): WeightedFit {
  let sw = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < xs.length; i++) {
    sw += ws[i]!;
    sx += ws[i]! * xs[i]!;
    sy += ws[i]! * ys[i]!;
  }
  const mx = sx / sw;
  const my = sy / sw;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i]! - mx;
    sxx += ws[i]! * dx * dx;
    sxy += ws[i]! * dx * (ys[i]! - my);
  }
  const b1 = sxx === 0 ? 0 : sxy / sxx;
  return { b0: my - b1 * mx, b1 };
}

function huberFit(xs: number[], ys: number[]): WeightedFit & { residuals: number[]; scale: number } {
  const n = xs.length;
  let ws = new Array<number>(n).fill(1);
  let fit = weightedOls(xs, ys, ws);
  let residuals: number[] = new Array<number>(n).fill(0);
  let scale = 1;
  for (let pass = 0; pass < 3; pass++) {
    residuals = ys.map((y, i) => y - (fit.b0 + fit.b1 * xs[i]!));
    const centre = median(residuals);
    const mad = median(residuals.map((r) => Math.abs(r - centre)));
    scale = 1.4826 * mad;
    if (!(scale > 1e-9)) scale = 1e-9;
    const k = 1.345 * scale;
    ws = residuals.map((r) => {
      const a = Math.abs(r);
      return a <= k ? 1 : k / a;
    });
    fit = weightedOls(xs, ys, ws);
  }
  return { ...fit, residuals, scale };
}

interface HoldoutScore {
  r2: number;
  mape: number;
}

/**
 * Five-fold held-out score, always computed on EVERY peer record (curated or not, so the two training
 * sets are scored on identical rows). `trainOn` decides which training records enter each fold's fit.
 */
function holdoutScore(
  peers: SnapshotProtocol[],
  folds: number,
  trainOn: (p: SnapshotProtocol) => boolean,
): HoldoutScore {
  const xs = peers.map((p) => Math.log(p.tvl_usd));
  const ys = peers.map((p) => Math.log(p.mcap_usd!));
  const pred = new Array<number>(peers.length).fill(0);
  for (let f = 0; f < folds; f++) {
    const trainX: number[] = [];
    const trainY: number[] = [];
    const test: number[] = [];
    for (let i = 0; i < peers.length; i++) {
      const inFold = hashSlug(peers[i]!.slug) % folds === f;
      if (inFold) test.push(i);
      else if (trainOn(peers[i]!)) {
        trainX.push(xs[i]!);
        trainY.push(ys[i]!);
      }
    }
    const fit = huberFit(trainX, trainY);
    for (const i of test) pred[i] = fit.b0 + fit.b1 * xs[i]!;
  }
  const yMean = mean(ys);
  let sse = 0;
  let sst = 0;
  let ape = 0;
  for (let i = 0; i < peers.length; i++) {
    const err = ys[i]! - pred[i]!;
    sse += err * err;
    sst += (ys[i]! - yMean) ** 2;
    ape += Math.abs(Math.exp(pred[i]!) - peers[i]!.mcap_usd!) / peers[i]!.mcap_usd!;
  }
  return {
    r2: sst === 0 ? 0 : 1 - sse / sst,
    mape: (ape / peers.length) * 100,
  };
}

export function fitValueCurve(snapshot: Snapshot, model: ModelConstants = MODEL): ValueCurve {
  const allPeers = peersOf(snapshot, model);
  const curated = allPeers.filter((p) => isMarketTracked(p.category));
  const folds = 5;

  // Same folds, same scored rows for both candidates; only the training set differs.
  const globalScore = holdoutScore(allPeers, folds, () => true);
  const curatedScore = holdoutScore(allPeers, folds, (p) => isMarketTracked(p.category));
  const useCurated = curated.length >= 20 && curatedScore.mape < globalScore.mape;
  const train = useCurated ? curated : allPeers;

  const full = huberFit(
    train.map((p) => Math.log(p.tvl_usd)),
    train.map((p) => Math.log(p.mcap_usd!)),
  );

  const chosen = useCurated ? curatedScore : globalScore;
  const other = useCurated ? globalScore : curatedScore;
  return {
    b0: full.b0,
    b1: full.b1,
    scale: full.scale,
    residuals: full.residuals,
    n: train.length,
    n_all: allPeers.length,
    excluded: allPeers.length - curated.length,
    mode: useCurated ? 'curated' : 'global',
    r2: round(chosen.r2, 3),
    mape: round(chosen.mape, 1),
    // The losing candidate travels with the curve so the page can state the comparison honestly.
    r2_all: round(other.r2, 3),
    mape_all: round(other.mape, 1),
    folds,
  };
}

export function baseValue(tvl: number, curve: { b0: number; b1: number }): number {
  return Math.exp(curve.b0 + curve.b1 * Math.log(Math.max(1, tvl)));
}

/** The seven market-tracked groups the odds model reads, in a fixed order. */
const MARKET_GROUPS = ['credit', 'dex', 'yield', 'deriv', 'curate', 'niche', 'infra'] as const;

/** Everything the value curve calls market-tracked, folded into the group the odds model uses. */
function marketGroup(category: string | null): string {
  const c = (category ?? '').toLowerCase();
  if (c === 'lending' || c === 'cdp' || c === 'cdp manager' || c === 'collateral management' || c === 'collateral markets' || c === 'uncollateralized lending') return 'credit';
  if (c === 'dexs') return 'dex';
  if (c === 'yield' || c === 'yield aggregator' || c === 'farm' || c === 'leveraged farming' || c === 'basis trading') return 'yield';
  if (c === 'derivatives' || c === 'options' || c === 'options vault' || c === 'interest rate derivatives' || c === 'synthetics' || c === 'insurance') return 'deriv';
  if (c === 'onchain capital allocator' || c === 'risk curators' || c === 'indexes') return 'curate';
  if (c === 'prediction market' || c === 'nft marketplace') return 'niche';
  return 'infra';
}

/** The coarser eight-way grouping of the first model, kept as the baseline to beat. */
const SIMPLE_GROUPS = ['credit', 'dex', 'staking', 'bridge', 'yield', 'asset', 'deriv', 'chain'] as const;

function simpleGroup(category: string | null): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'credit';
  if (c.includes('dex') || c.includes('amm')) return 'dex';
  if (c.includes('staking') || c.includes('restak')) return 'staking';
  if (c.includes('bridge')) return 'bridge';
  if (c.includes('yield') || c.includes('farm') || c.includes('basis')) return 'yield';
  if (c.includes('rwa') || c.includes('allocator') || c.includes('curator') || c.includes('index')) return 'asset';
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('option')) return 'deriv';
  if (c === 'chain') return 'chain';
  return 'other';
}

interface RawFeatures {
  logTvl: number;
  ageYears: number;
  chains: number;
  category: string | null;
}

function rawFeatures(p: SnapshotProtocol, asOf: string, model: ModelConstants): RawFeatures {
  const age = ageDays(asOf, p.listed_at);
  const years = age === null ? model.unknown_age_days / 365 : age / 365;
  return {
    logTvl: Math.log(Math.max(1, p.tvl_usd)),
    ageYears: Math.min(8, Math.max(0, years)),
    chains: Math.min(8, p.chains.length),
    category: p.category,
  };
}

const NUMERIC_DIM = 3;

/** The group one-hots for a variant, in fixed order. */
function groupOnehots(category: string | null, variant: 'market-groups' | 'simple-groups'): number[] {
  if (variant === 'market-groups') {
    const g = marketGroup(category);
    return MARKET_GROUPS.map((name) => (name === g ? 1 : 0));
  }
  const g = simpleGroup(category);
  return SIMPLE_GROUPS.map((name) => (name === g ? 1 : 0));
}

function modelVector(
  raw: RawFeatures,
  mu: number[],
  sd: number[],
  variant: 'market-groups' | 'simple-groups',
): number[] {
  const z = (v: number, i: number): number => (v - mu[i]!) / (sd[i]! || 1);
  return [1, z(raw.logTvl, 0), z(raw.ageYears, 1), z(raw.chains, 2), ...groupOnehots(raw.category, variant)];
}

function standardize(obs: RawFeatures[]): { mu: number[]; sd: number[] } {
  const mu: number[] = [];
  const sd: number[] = [];
  for (let k = 0; k < NUMERIC_DIM; k++) {
    const vals = obs.map((o) => [o.logTvl, o.ageYears, o.chains][k]!);
    const m = mean(vals);
    mu.push(m);
    sd.push(Math.sqrt(mean(vals.map((v) => (v - m) ** 2))) || 1);
  }
  return { mu, sd };
}

function sigmoid(z: number): number {
  if (z >= 40) return 1;
  if (z <= -40) return 0;
  return 1 / (1 + Math.exp(-z));
}

function trainLogistic(rows: number[][], labels: number[]): number[] {
  const dim = rows[0]!.length;
  const w = new Array<number>(dim).fill(0);
  const n = rows.length;
  const lr = 0.6;
  const l2 = 0.002;
  for (let iter = 0; iter < 900; iter++) {
    const grad = new Array<number>(dim).fill(0);
    for (let i = 0; i < n; i++) {
      const x = rows[i]!;
      let z = 0;
      for (let j = 0; j < dim; j++) z += w[j]! * x[j]!;
      const diff = sigmoid(z) - labels[i]!;
      for (let j = 0; j < dim; j++) grad[j] = grad[j]! + diff * x[j]!;
    }
    for (let j = 0; j < dim; j++) {
      const penalty = j === 0 ? 0 : l2 * w[j]!;
      w[j] = w[j]! - (lr * (grad[j]! / n + penalty));
    }
  }
  return w;
}

/** AUC with average ranks for ties. */
function aucScore(scores: number[], labels: number[]): number {
  const order = scores.map((s, i) => ({ s, y: labels[i]!, i })).sort((a, b) => a.s - b.s || a.i - b.i);
  let rank = 1;
  const ranks = new Array<number>(order.length).fill(0);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]!.s === order[i]!.s) j++;
    const avg = (rank + (rank + (j - i))) / 2;
    for (let k = i; k <= j; k++) ranks[order[k]!.i] = avg;
    rank += j - i + 1;
    i = j + 1;
  }
  let pos = 0;
  let neg = 0;
  let sumPos = 0;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] === 1) {
      pos++;
      sumPos += ranks[i]!;
    } else neg++;
  }
  if (pos === 0 || neg === 0) return 0.5;
  return (sumPos - (pos * (pos + 1)) / 2) / (pos * neg);
}

/** Five-fold held-out odds for one feature variant; standardise on the training fold only. */
function holdoutOdds(
  protocols: SnapshotProtocol[],
  labels: number[],
  obs: RawFeatures[],
  variant: 'market-groups' | 'simple-groups',
  folds: number,
): { auc: number; brier: number } {
  const held = new Array<number>(protocols.length).fill(0);
  const all = protocols.map((_, i) => i);
  for (let f = 0; f < folds; f++) {
    const trainIdx = all.filter((i) => hashSlug(protocols[i]!.slug) % folds !== f);
    const test = all.filter((i) => hashSlug(protocols[i]!.slug) % folds === f);
    const st = standardize(trainIdx.map((i) => obs[i]!));
    const w = trainLogistic(
      trainIdx.map((i) => modelVector(obs[i]!, st.mu, st.sd, variant)),
      trainIdx.map((i) => labels[i]!),
    );
    for (const i of test) {
      const x = modelVector(obs[i]!, st.mu, st.sd, variant);
      let z = 0;
      for (let j = 0; j < w.length; j++) z += w[j]! * x[j]!;
      held[i] = sigmoid(z);
    }
  }
  return {
    auc: aucScore(held, labels),
    brier: mean(held.map((p, i) => (p - labels[i]!) ** 2)),
  };
}

export function fitOdds(snapshot: Snapshot, model: ModelConstants = MODEL): OddsModel {
  const protocols = snapshot.protocols;
  const labels = protocols.map((p) => (p.mcap_usd !== null ? 1 : 0));
  const obs = protocols.map((p) => rawFeatures(p, snapshot.as_of, model));
  const folds = 5;

  // Two candidates, identical folds: the market-tracked seven-group score and the coarser eight-group
  // score of the first model. Held-out AUC decides; Brier breaks a tie.
  const market = holdoutOdds(protocols, labels, obs, 'market-groups', folds);
  const simple = holdoutOdds(protocols, labels, obs, 'simple-groups', folds);
  const useMarket =
    market.auc > simple.auc || (market.auc === simple.auc && market.brier <= simple.brier);
  const variant: 'market-groups' | 'simple-groups' = useMarket ? 'market-groups' : 'simple-groups';

  const st = standardize(obs);
  const w = trainLogistic(
    protocols.map((_, i) => modelVector(obs[i]!, st.mu, st.sd, variant)),
    labels,
  );

  return {
    mu: st.mu,
    sd: st.sd,
    w,
    auc: round(useMarket ? market.auc : simple.auc, 3),
    brier: round(useMarket ? market.brier : simple.brier, 4),
    auc_base: round(simple.auc, 3),
    brier_base: round(simple.brier, 4),
    variant,
    n: protocols.length,
    positives: labels.reduce((a, b) => a + b, 0),
    features: w.length,
  };
}

export function tokenOdds(p: SnapshotProtocol, asOf: string, model: ModelConstants, odds: OddsModel): number {
  const x = modelVector(rawFeatures(p, asOf, model), odds.mu, odds.sd, odds.variant);
  let z = 0;
  for (let j = 0; j < x.length; j++) z += odds.w[j]! * x[j]!;
  return round(sigmoid(z), 3);
}

function growthMultiplier(change7d: number | null, model: ModelConstants): number {
  const clamped = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(change7d, 0)));
  return 1 + (clamped / 100) * model.growth_weight;
}

function maturityMultiplier(age: number | null, model: ModelConstants): number {
  if (age === null) return 1;
  const years = Math.min(Math.max(age, 0), model.maturity_days * 6) / model.maturity_days;
  return model.maturity_floor + model.maturity_range * (1 - Math.exp(-years));
}

/** Percentile of a sorted numeric array (nearest-rank). */
function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 1;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))));
  return sorted[idx]!;
}

export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL, valueCurve?: ValueCurve, oddsModel?: OddsModel): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const curve = valueCurve ?? fitValueCurve(snapshot, model);
  const odds = oddsModel ?? fitOdds(snapshot, model);

  interface Scored {
    p: SnapshotProtocol;
    base: number;
    growth: number;
    maturity: number;
    implied: number;
    age: number | null;
    odds: number;
  }
  const scored: Scored[] = [...chosen.values()].map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const base = baseValue(p.tvl_usd, curve);
    const growth = growthMultiplier(p.change_7d, model);
    const maturity = maturityMultiplier(age, model);
    const implied = Math.min(model.value_ceiling, Math.max(1, Math.round(base * growth * maturity)));
    return { p, base, growth, maturity, implied, age, odds: tokenOdds(p, snapshot.as_of, model, odds) };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  // Bootstrap rank ranges: resample the peer residuals, recompute every row's implied value, rank.
  const rng = mulberry32(model.bootstrap_seed);
  const n = scored.length;
  const logPred = scored.map((s) => Math.log(Math.max(1, s.base)));
  const collect = new Array<number[]>(n);
  for (let i = 0; i < n; i++) collect[i] = [];
  const resid = curve.residuals;
  for (let draw = 0; draw < model.bootstrap_draws; draw++) {
    const vals: { i: number; v: number }[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const r = resid[Math.floor(rng() * resid.length)] ?? 0;
      const s = scored[i]!;
      const v = Math.exp(logPred[i]! + r) * s.growth * s.maturity;
      vals[i] = { i, v };
    }
    vals.sort((a, b) => b.v - a.v || (scored[a.i]!.p.slug < scored[b.i]!.p.slug ? -1 : 1));
    for (let k = 0; k < n; k++) collect[vals[k]!.i]!.push(k + 1);
  }
  const p10: number[] = [];
  const p90: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = [...collect[i]!].sort((a, b) => a - b);
    p10[i] = percentile(s, 0.1);
    p90[i] = percentile(s, 0.9);
  }

  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    age_days: s.age,
    token_status: 'pre-token',
    implied_value_usd: s.implied,
    base_value_usd: Math.round(s.base),
    growth_multiplier: round(s.growth, 3),
    maturity_multiplier: round(s.maturity, 3),
    token_odds: s.odds,
    p10_rank: Math.min(p10[i]!, i + 1),
    p90_rank: Math.max(p90[i]!, i + 1),
    watchlist: snapshot.watchlist.includes(s.p.slug),
    verdict: verdictFor(s.implied, s.p.tvl_usd, model),
    farm_steps: farmPlan(s.p, s.age),
  }));
}

/** The expected value per week of farming, per $100k deployed, at the model's airdrop share. */
export function verdictFor(implied: number, tvl: number, model: ModelConstants): string {
  const ratio = tvl > 0 ? implied / tvl : 0;
  const weekly = (ratio * 100_000 * model.airdrop_share) / model.campaign_weeks;
  const shown = weekly >= 10 ? Math.round(weekly).toString() : weekly.toFixed(1);
  return `≈$${shown}/wk per $100k at a ${Math.round(model.airdrop_share * 100)}% airdrop share`;
}

function firstChain(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function capitalFor(tvl: number): number {
  if (tvl >= 5_000_000_000) return 250;
  if (tvl >= 1_000_000_000) return 150;
  if (tvl >= 100_000_000) return 100;
  if (tvl >= 25_000_000) return 75;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 120) return 45;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}

function categoryAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply $${capital} of USDC to ${p.name} on ${chain} and keep a small borrow open so both sides count.`;
  }
  if (c.includes('dex') || c.includes('amm') || c.includes('liquidity')) {
    return `Provide $${capital} of two-sided liquidity to ${p.name}'s deepest pool on ${chain} and leave it there.`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `Stake $${capital} of ${chain}'s native asset through ${p.name} and keep the receipt token in the wallet.`;
  }
  if (c.includes('bridge')) {
    return `Bridge $${capital} of USDC to ${chain} through ${p.name} and use the funds in its destination app.`;
  }
  if (c.includes('yield') || c.includes('farm') || c.includes('basis')) {
    return `Deposit $${capital} of USDC into ${p.name}'s main vault on ${chain} and hold the share token.`;
  }
  if (c.includes('rwa') || c.includes('allocator') || c.includes('curator') || c.includes('index')) {
    return `Deposit $${capital} of USDC into a ${p.name} vault on ${chain} and keep the shares for the season.`;
  }
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('option')) {
    return `Post $${capital} of USDC as margin on ${p.name} and keep one small hedge open for a month.`;
  }
  if (c === 'chain') {
    return `Bridge $${capital} of USDC to ${chain} and use the chain's main app through ${p.name} once a week.`;
  }
  return `Deposit $${capital} of USDC into ${p.name} on ${chain} and keep the position open.`;
}

export function farmPlan(p: SnapshotProtocol, age: number | null): string[] {
  const chain = firstChain(p);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const gas = capital >= 150 ? 8 : 4;
  const steps = [
    `Open a fresh wallet that holds only the funds you farm with, write its seed phrase on paper and keep it offline. Cost: $0 beyond the wallet. Time: 10 minutes.`,
    `${categoryAction(p, capital, chain)} Cost: $${capital} of capital plus about $${gas} of gas. Time: 25 minutes.`,
    `Repeat one qualifying action in ${p.name} every week from the same wallet: a deposit, a borrow, a swap or a vote. Cost: about $2 of gas a week. Time: 10 minutes a week.`,
    `Keep the position open for at least ${hold} days so at least two weekly snapshots count it. Cost: the $${capital} stays deposited. Time: ${hold} days.`,
    `Before claiming anything, open ${p.name}'s own site, check the domain twice and never pay a fee to claim. Cost: $0 to check; never pay to claim. Time: 10 minutes.`,
    `Log the wallet, the dates and every transaction, and unwind if TVL falls 20% in a week. Cost: gas to exit only. Time: 15 minutes.`,
  ];
  // One more step for the oldest protocols: a longer qualifying window is their only edge.
  if (age !== null && age > 730) {
    steps.splice(4, 0, `Hold one extra month beyond ${hold} days and keep a small balance through any points snapshot, because this protocol has run ${Math.floor(age / 365)}+ years without a token and a claim is plausible. Cost: nothing extra beyond keeping the position. Time: 30 days.`);
  }
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s.length < 20 ? `${s} Cost: $0. Time: 5 minutes.` : s));
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      change_7d: p.change_7d,
    }));
}

export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const curve = fitValueCurve(snapshot, model);
  const odds = fitOdds(snapshot, model);
  const board = buildBoard(snapshot, model, curve, odds);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !r.watchlist).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model,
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
      folds: curve.folds,
    },
    odds: {
      auc: odds.auc,
      brier: odds.brier,
      auc_base: odds.auc_base,
      brier_base: odds.brier_base,
      variant: odds.variant,
      features: odds.features,
      n: odds.n,
      positives: odds.positives,
    },
    counts: { protocols: snapshot.protocols.length, watchlist: snapshot.watchlist.length, board: board.length, early, live: live.length, peers: curve.n },
    rows: board,
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const seen = new Set<string>();
  for (const r of board) {
    if (seen.has(r.slug)) return `slug ${r.slug} appears twice`;
    seen.add(r.slug);
  }
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share one implied value`;
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
      if (!/Cost: .+ Time: .+\.$/.test(t)) return `${r.slug} has a farm step without a cost and a time`;
    }
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
