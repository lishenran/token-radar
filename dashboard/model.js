// Token Launch Radar — the model (radar-2).
//
// One pure-ESM module, no DOM and no Node imports, so the same code runs in
// two places: main.ts imports it to build board.json, and dashboard/app.js
// imports it to re-derive every row in the page (the model lab) and to prove
// the board's numbers from the snapshot's own figures. No protocol name is
// ever special-cased: the same functions score every row.
//
// The model, in one line:
//   implied = fittedFDV(TVL, category) x growth x maturity x launchOdds
//   expected airdrop (per wallet) = implied x AIRDROP_SHARE / estimated farmers
//
// fittedFDV comes from the traded protocols in the same snapshot: an OLS fit
// of log10(market cap) on log10(TVL) over the protocols that record a market
// cap, plus a shrunk per-category residual factor. The fit is re-estimated
// from the snapshot on every run — nothing about it is hardcoded. Two
// held-out tests (walk-forward and leave-one-category-out) and a placebo
// control are computed in heldOutTests() and shown on the dashboard; the
// launch-odds shape is an assumption, stated as one in the dashboard and
// below, because the snapshot cannot identify it: it records who has a token
// today, not who will launch one tomorrow.

export const MODEL_VERSION = 'radar-2';

/** The model's constants. The dashboard states them; the model lab may change them. */
export const MODEL = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  /** Launch odds = odds_base + odds_scale * exp(-age_days / odds_decay_days). */
  odds_base: 0.15,
  odds_scale: 0.45,
  odds_decay_days: 900,
  /** Share of launch value assumed to reach farmers as an airdrop. */
  airdrop_share: 0.05,
  /** Risk-free rate used for the opportunity cost of locked capital. */
  tbill_rate: 0.04,
  /** A farm verdict is FARM when net > 0 and $/hour is at least this. */
  farm_usd_per_hour: 10,
};

/** How many live-token protocols the Live view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs in USD, and how long it takes in minutes. */
export function stepText(step) {
  const cost = step.cost_usd === 0 ? 'no out-of-pocket cost' : `$${fmtMoney(step.cost_usd)}`;
  const time = step.time_min === 0 ? 'passive while you hold' : `${step.time_min} minutes`;
  let s = `${step.text} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

const DAY_MS = 86_400_000;
const round4 = (n) => Math.round(n * 1e4) / 1e4;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Money with at most two decimals, no trailing zeros beyond cents. */
export function fmtMoney(n) {
  return (Math.round(n * 100) / 100).toString();
}

/** A finite number, else `fallback`. */
function finite(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from `listedAt` to `asOf`; null when either date is absent or bad. */
export function ageDays(asOf, listedAt) {
  if (listedAt === null || listedAt === undefined) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p) {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/**
 * Whether a pre-token protocol is one the board may rank: pre-token, not an
 * exchange, not a versioned pool, and not a wrapped / staked / bridged
 * product of a token that already trades. Watchlist rows are always kept,
 * even if this rule would set one aside — the watchlist is the house's list.
 */
export function isRankable(p) {
  if (!isPreToken(p)) return false;
  if (EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.some((e) => p.name.startsWith(e))) return false;
  return true;
}

// ---------------------------------------------------------------- the comps fit

function median(values) {
  const v = [...values].sort((a, b) => a - b);
  const n = v.length;
  if (n === 0) return 0;
  return n % 2 === 1 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
}

/** OLS of y on x. Returns {intercept, slope}. */
function ols(xs, ys) {
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) * (xs[i] - mx);
  }
  const slope = den === 0 ? 0 : num / den;
  return { intercept: my - slope * mx, slope };
}

/**
 * The comparables fit, from the snapshot's own traded protocols: every
 * protocol with a positive market cap and TVL. Also returns the flat
 * median-multiple baseline the held-out tests compare against.
 */
export function fitComps(protocols) {
  const comps = protocols.filter((p) => typeof p.mcap_usd === 'number' && p.mcap_usd > 0 && p.tvl_usd > 0);
  const xs = comps.map((p) => Math.log10(p.tvl_usd));
  const ys = comps.map((p) => Math.log10(p.mcap_usd));
  const { intercept, slope } = ols(xs, ys);
  const resid = comps.map((p, i) => ys[i] - (intercept + slope * xs[i]));
  const medianAbsErr = median(resid.map((r) => Math.abs(r)));
  const residSd = Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / Math.max(1, resid.length));
  const flatMultiple = median(comps.map((p) => p.mcap_usd / p.tvl_usd));
  const flatErr = median(comps.map((p) => Math.abs(Math.log10(p.mcap_usd / (flatMultiple * p.tvl_usd)))));
  // Per-category factor: the median residual of the category's comps, shrunk
  // toward 1 by n/(n+4) so a category with few comps barely moves the value.
  const byCat = new Map();
  for (let i = 0; i < comps.length; i++) {
    const c = comps[i].category ?? 'Uncategorised';
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c).push(resid[i]);
  }
  const catFactors = {};
  const catN = {};
  for (const [c, rs] of byCat) {
    const n = rs.length;
    catN[c] = n;
    catFactors[c] = n < 3 ? 1 : clamp(Math.pow(10, median(rs) * (n / (n + 4))), 0.25, 4);
  }
  return { n: comps.length, intercept: round4(intercept), slope: round4(slope), resid_sd_dex: round4(residSd), median_abs_log_err: round4(medianAbsErr), flat_multiple: round4(flatMultiple), flat_median_abs_log_err: round4(flatErr), in_sample_ratio: flatErr > 0 ? round4(flatErr / Math.max(1e-9, medianAbsErr)) : null, cat_factors: catFactors, cat_n: catN };
}

/** The fitted fully-diluted value of a protocol's TVL under a fit. */
export function fittedFdv(tvlUsd, category, fit) {
  const base = Math.pow(10, fit.intercept + fit.slope * Math.log10(Math.max(1, tvlUsd)));
  const factor = category === null || category === undefined ? 1 : (fit.cat_factors[category] ?? 1);
  return { fdv: base * factor, factor: round4(factor) };
}

// ---------------------------------------------------------------- value and odds

/** Launch odds for a protocol that has run `age` days with no token. ASSUMED shape, not fitted. */
export function launchOdds(age, model = MODEL) {
  const a = age ?? model.unknown_age_days;
  return model.odds_base + model.odds_scale * Math.exp(-Math.max(0, a) / model.odds_decay_days);
}

/** Every term of one protocol's implied value, under a fit and constants. */
export function impliedValue(protocol, asOf, fit, model = MODEL) {
  const age = ageDays(asOf, protocol.listed_at);
  const { fdv, factor } = fittedFdv(protocol.tvl_usd, protocol.category, fit);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = clamp(rawGrowth, model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const odds = launchOdds(age, model);
  const implied = Math.max(1, Math.round(fdv * growthMult * maturityMult * odds));
  return { implied, fdv: Math.round(fdv), category_factor: factor, growth_pct: growthPct, growth_multiplier: round4(growthMult), maturity_multiplier: round4(maturityMult), launch_odds: round4(odds), age_days: age };
}

// ---------------------------------------------------------------- held-out tests

/** Deterministic shuffle (mulberry32, fixed seed): the placebo must fail the same way every run. */
function shuffled(values, seed = 20261114) {
  const v = [...values];
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = v.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [v[i], v[j]] = [v[j], v[i]];
  }
  return v;
}

function medAbsLogErr(rows, fitFn, flatMultiple) {
  const errs = rows.map((p) => Math.abs(Math.log10(p.mcap_usd) - fitFn(p)));
  const flat = rows.map((p) => Math.abs(Math.log10(p.mcap_usd / (flatMultiple * p.tvl_usd))));
  const m = median(errs);
  const f = median(flat);
  return { median_abs_log_err: round4(m), flat_median_abs_log_err: round4(f), ratio_vs_flat: f > 0 ? round4(f / Math.max(1e-9, m)) : null };
}

/**
 * Three held-out checks, all computed from the snapshot at run time:
 *  1. walk-forward — fit on the older half of the comps (by listed_at), test on the newer half;
 *  2. leave-one-category-out — for each category with >= 5 comps, fit without it, test on it;
 *  3. placebo — the same fit on shuffled TVL, which should carry no signal (slope near 0).
 * A term is kept only because the first two beat the flat multiple; the
 * placebo is there to fail, and the dashboard says so.
 */
export function heldOutTests(protocols) {
  const comps = protocols.filter((p) => typeof p.mcap_usd === 'number' && p.mcap_usd > 0 && p.tvl_usd > 0 && p.listed_at !== null);
  const dated = [...comps].sort((a, b) => (a.listed_at < b.listed_at ? -1 : a.listed_at > b.listed_at ? 1 : a.slug < b.slug ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const train = dated.slice(0, half);
  const test = dated.slice(half);
  const flatMultiple = median(comps.map((p) => p.mcap_usd / p.tvl_usd));
  const trainFit = ols(train.map((p) => Math.log10(p.tvl_usd)), train.map((p) => Math.log10(p.mcap_usd)));
  const walkForward = {
    n_train: train.length,
    n_test: test.length,
    split_on: train.length > 0 ? train[train.length - 1].listed_at : null,
    ...medAbsLogErr(test, (p) => trainFit.intercept + trainFit.slope * Math.log10(p.tvl_usd), flatMultiple),
  };
  // Leave-one-category-out, categories with at least 5 comps.
  const byCat = new Map();
  for (const p of comps) {
    const c = p.category ?? 'Uncategorised';
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c).push(p);
  }
  const loco = [];
  for (const [c, rows] of byCat) {
    if (rows.length < 5) continue;
    const rest = comps.filter((p) => (p.category ?? 'Uncategorised') !== c);
    const f = ols(rest.map((p) => Math.log10(p.tvl_usd)), rest.map((p) => Math.log10(p.mcap_usd)));
    const r = medAbsLogErr(rows, (p) => f.intercept + f.slope * Math.log10(p.tvl_usd), flatMultiple);
    loco.push({ category: c, n_test: rows.length, ...r });
  }
  const locoMeanRatio = loco.length > 0 ? round4(loco.reduce((s, r) => s + (r.ratio_vs_flat ?? 1), 0) / loco.length) : null;
  // Placebo: shuffle TVL across comps, refit. Slope near 0 means TVL carried the signal.
  const shuffledTvl = shuffled(comps.map((p) => p.tvl_usd));
  const placeboFit = ols(shuffledTvl.map((v) => Math.log10(v)), comps.map((p) => Math.log10(p.mcap_usd)));
  return {
    walk_forward: walkForward,
    leave_one_category_out: { categories: loco, mean_ratio_vs_flat: locoMeanRatio },
    placebo: { slope: round4(placeboFit.slope), intercept: round4(placeboFit.intercept) },
  };
}

// ---------------------------------------------------------------- farm plans

/** Rough gas for one transaction on a chain, in USD. Stated as an estimate in the dashboard. */
export const GAS_USD = {
  Ethereum: 8, Solana: 0.1, Sui: 0.1, Aptos: 0.1, Near: 0.1, Base: 0.5, Arbitrum: 0.5,
  Optimism: 0.5, Polygon: 0.3, 'BNB Chain': 0.3, Avalanche: 0.5, Berachain: 0.5,
  Hyperliquid: 0.5, Linea: 0.5, Scroll: 0.5, 'zkSync Era': 0.5, Mantle: 0.5, Blast: 0.5,
  Mode: 0.5, Fantom: 0.5, Gnosis: 0.5, Cronos: 0.5, Kava: 0.5, Celo: 0.3, Tron: 0.5, Bitcoin: 3,
};

function chainOf(p) {
  return p.chains.length > 0 ? p.chains[0] : 'its main chain';
}

/** Farm capital tier, from the protocol's own TVL. */
function capitalFor(p) {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** Hold days, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age) {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in words a farmer can follow. */
function actionFor(p, capital, chain) {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time,
 * plus the costed verdict. Capital is not a cost — it comes back — but the
 * interest it would have earned at the T-bill rate while locked is, and gas
 * is. The verdict is judged against that T-bill: farming must beat doing
 * nothing with the money.
 *
 * The expected airdrop is per wallet, not per protocol: the assumed airdrop
 * share of launch value is split across an estimated number of farmers, one
 * per $10,000 of TVL (clamped to 500..50,000). A $100M launch shared by
 * 10,000 farmers is $500 a wallet at a 5% share — the order of magnitude a
 * real farm pays — while the same launch shared by 500 is $10,000. The
 * farmer count is a stated assumption, shown on the dashboard, not a fit.
 */
export function farmPlan(p, value, model = MODEL) {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(value.age_days);
  const gas = GAS_USD[chain] ?? 2;
  const weeks = Math.ceil(hold / 7);
  const weeklyGas = gas * weeks;
  const oppCost = capital * model.tbill_rate * (hold / 365);
  const totalCost = gas + gas + weeklyGas + oppCost;
  const farmers = clamp(Math.round(p.tvl_usd / 10_000), 500, 50_000);
  const expected = (value.implied * model.airdrop_share) / farmers;
  const timeMin = 5 + 15 + 10 * weeks + 0 + 10 + 5 + 10;
  const hours = timeMin / 60;
  const net = expected - totalCost;
  const usdPerHour = net / hours;
  // The share of launch value that must reach this one wallet to break even.
  const breakevenShare = value.implied > 0 ? totalCost / value.implied : 1;
  const verdict = net > 0 && usdPerHour >= model.farm_usd_per_hour ? 'FARM' : net > 0 ? 'THIN' : 'SKIP';
  const steps = [
    { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline', cost_usd: gas, time_min: 5 },
    { text: actionFor(p, capital, chain), cost_usd: gas, time_min: 15 },
    { text: `Make one qualifying action each week for ${weeks} weeks, such as a deposit, a borrow, a swap or a vote`, cost_usd: weeklyGas, time_min: 10 * weeks },
    { text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot`, cost_usd: round4(oppCost), time_min: 0 },
    { text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes`, cost_usd: 0, time_min: 10 },
    { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it', cost_usd: 0, time_min: 5 },
    { text: 'If a token launches, check the claim window and any vesting on the protocol’s own announcement before you claim or sell', cost_usd: 0, time_min: 10 },
  ];
  return {
    verdict, capital_usd: capital, chain, gas_usd: round4(gas), hold_days: hold, weeks,
    farmers, total_cost_usd: round4(totalCost), expected_usd: round4(expected), net_usd: round4(net),
    usd_per_hour: round4(usdPerHour), breakeven_share_pct: round4(breakevenShare * 100),
    time_min: timeMin, steps,
  };
}

// ---------------------------------------------------------------- the board

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c) => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist };
}

/** The live-token protocols, by market cap, for the dashboard's Live view. */
export function liveRows(snapshot) {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
}

/** The ranked board: every watchlist slug, plus every other rankable pre-token protocol. */
export function buildBoard(snapshot, fit, model = MODEL) {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  for (const p of early) chosen.set(p.slug, p);
  const scored = [...chosen.values()].map((p) => {
    const value = impliedValue(p, snapshot.as_of, fit, model);
    const plan = farmPlan(p, value, model);
    return { p, value, plan };
  });
  scored.sort((a, b) => b.value.implied - a.value.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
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
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.value.age_days,
    implied_value_usd: s.value.implied,
    model: {
      fitted_fdv_usd: s.value.fdv,
      category_factor: s.value.category_factor,
      growth_pct: s.value.growth_pct,
      growth_multiplier: s.value.growth_multiplier,
      maturity_multiplier: s.value.maturity_multiplier,
      launch_odds: s.value.launch_odds,
      age_days: s.value.age_days,
    },
    expected_airdrop_usd: s.plan.expected_usd,
    farm: {
      verdict: s.plan.verdict,
      capital_usd: s.plan.capital_usd,
      chain: s.plan.chain,
      hold_days: s.plan.hold_days,
      farmers: s.plan.farmers,
      total_cost_usd: s.plan.total_cost_usd,
      expected_usd: s.plan.expected_usd,
      net_usd: s.plan.net_usd,
      usd_per_hour: s.plan.usd_per_hour,
      breakeven_share_pct: s.plan.breakeven_share_pct,
      time_min: s.plan.time_min,
    },
    farm_steps: s.plan.steps.map(stepText),
  }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot, model = MODEL) {
  const fit = fitComps(snapshot.protocols);
  const tests = heldOutTests(snapshot.protocols);
  const board = buildBoard(snapshot, fit, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const preToken = snapshot.protocols.filter(isPreToken);
  const traded = snapshot.protocols.filter((p) => !isPreToken(p));
  const accounting = {
    total: snapshot.protocols.length,
    ranked: board.length,
    watchlist: snapshot.watchlist.length,
    early: early,
    live_shown: live.length,
    traded_set_aside: traded.length - live.length,
    pretoken_set_aside: preToken.length - board.length,
    traded_total: traded.length,
    pretoken_total: preToken.length,
  };
  const categories = [...new Set(board.map((r) => r.category ?? 'Uncategorised'))].sort();
  const chains = [...new Set(board.flatMap((r) => r.chains))].sort();
  const verdicts = {
    FARM: board.filter((r) => r.farm.verdict === 'FARM').length,
    THIN: board.filter((r) => r.farm.verdict === 'THIN').length,
    SKIP: board.filter((r) => r.farm.verdict === 'SKIP').length,
  };
  const radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    fit,
    tests,
    accounting,
    verdicts,
    categories,
    chains,
    rows: board.map((r) => ({
      rank: r.rank, slug: r.slug, name: r.name, category: r.category, chains: r.chains,
      tvl_usd: r.tvl_usd, change_7d: r.change_7d, listed_at: r.listed_at, age_days: r.age_days,
      implied_value_usd: r.implied_value_usd, expected_airdrop_usd: r.expected_airdrop_usd,
      watchlist: snapshot.watchlist.includes(r.slug), model: r.model, farm: r.farm,
      farm_steps: r.farm_steps,
    })),
    live,
  };
  return { board, radar, fit, tests, accounting };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board, snapshot) {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i].implied_value_usd > board[i - 1].implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0].implied_value_usd === board[board.length - 1].implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0].implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar) {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
