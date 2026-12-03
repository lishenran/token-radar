// Token Radar dashboard: renders window.RADAR (written by main.ts from the
// sealed snapshot) with no network. The board, the detail view, the live
// view, the model lab and the method page are all in this file; the model
// itself lives in model.js, which main.ts also imports — so the page
// re-derives every row it shows with the same impliedValue() and farmPlan().

import { impliedValue, farmPlan, MODEL } from './model.js';

const R = window.RADAR;
if (!R) throw new Error('RADAR data missing: run main.ts first');

const $ = (s) => document.querySelector(s);
const money = (n) => {
  if (n === null || n === undefined) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Math.round(n)}`;
};
const money2 = (n) => (n < 0 ? '−$' : '$') + Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
const pct = (n) => (n === null || n === undefined ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(1)}%`);
const days = (n) => (n === null || n === undefined ? 'unknown' : `${n}d`);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------------------------------------------------------------- header

function kpi(label, value) {
  return `<div><dt>${label}</dt><dd>${value}</dd></div>`;
}
$('#kpis').innerHTML =
  kpi('Protocols scanned', R.accounting.total) +
  kpi('Watchlist', R.watchlist_size) +
  kpi('Ranked', R.board_size) +
  kpi('Early (below floor)', R.early_size) +
  kpi('Comps fitted', R.fit.n) +
  kpi('FARM verdicts', R.verdicts.FARM);
const a = R.accounting;
$('#integrity').innerHTML =
  `Every one of the <b>${a.total}</b> protocols is accounted for: <b>${a.ranked}</b> ranked ` +
  `(${a.watchlist} watchlist + ${a.early} early below the floor) + <b>${a.live_shown}</b> live tokens shown + ` +
  `<b>${a.traded_set_aside}</b> traded set aside + <b>${a.pretoken_set_aside}</b> pre-token set aside as wrapped, ` +
  `staked, bridged, versioned or exchange products = <b>${a.total}</b>. Snapshot ${esc(R.as_of)}.`;
$('#source').textContent = `Source: ${R.source}. Floor $${R.floor_usd.toLocaleString('en-US')}. Model ${R.model_version}: ` +
  `log10(mcap) = ${R.fit.intercept} + ${R.fit.slope} × log10(TVL) fitted on ${R.fit.n} traded protocols.`;

// ---------------------------------------------------------------- tabs

const views = ['board', 'live', 'lab', 'method'];
function show(view) {
  for (const v of views) {
    $(`#view-${v}`).hidden = v !== view;
    document.querySelector(`[data-view="${v}"]`).classList.toggle('on', v === view);
  }
  if (view === 'board') $('#view-detail').hidden = true;
  if (view !== 'board') $('#view-detail').hidden = true;
}
for (const b of document.querySelectorAll('.tabs button')) {
  b.addEventListener('click', () => { show(b.dataset.view); history.replaceState(null, '', '#'); });
}
$('#back').addEventListener('click', () => { show('board'); history.replaceState(null, '', '#'); });

// ---------------------------------------------------------------- board

const bySlug = new Map(R.rows.map((r) => [r.slug, r]));
const catSel = $('#f-cat');
for (const c of R.categories) catSel.insertAdjacentHTML('beforeend', `<option>${esc(c)}</option>`);
const chainSel = $('#f-chain');
for (const c of R.chains) chainSel.insertAdjacentHTML('beforeend', `<option>${esc(c)}</option>`);

let sortKey = 'implied';
const sorts = {
  implied: (x, y) => y.implied_value_usd - x.implied_value_usd,
  rank: (x, y) => x.rank - y.rank,
  tvl: (x, y) => y.tvl_usd - x.tvl_usd,
  growth: (x, y) => (y.change_7d ?? -1e9) - (x.change_7d ?? -1e9),
  age: (x, y) => (y.age_days ?? -1) - (x.age_days ?? -1),
  perhour: (x, y) => y.farm.usd_per_hour - x.farm.usd_per_hour,
  airdrop: (x, y) => y.expected_airdrop_usd - x.expected_airdrop_usd,
  name: (x, y) => (x.name < y.name ? -1 : 1),
};
const headerKeys = { rank: 'rank', name: 'name', category: 'name', chains: 'name', tvl: 'tvl', growth: 'growth', age: 'age', implied: 'implied', airdrop: 'airdrop', perhour: 'perhour', verdict: 'perhour' };

function filtered() {
  const q = $('#q').value.trim().toLowerCase();
  const cat = catSel.value, chain = chainSel.value, verdict = $('#f-verdict').value;
  const watch = $('#f-watch').checked;
  const min = Number($('#f-min').value) || 0;
  let rows = R.rows.filter((r) =>
    (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q)) &&
    (!cat || (r.category ?? 'Uncategorised') === cat) &&
    (!chain || r.chains.includes(chain)) &&
    (!verdict || r.farm.verdict === verdict) &&
    (!watch || r.watchlist) &&
    r.implied_value_usd >= min);
  rows.sort(sorts[sortKey] || sorts.implied);
  return rows;
}

function renderBoard() {
  const rows = filtered();
  $('#count').textContent = `${rows.length} of ${R.board_size} ranked protocols` +
    (rows.length !== R.board_size ? ` — filtered from ${R.board_size}` : '');
  $('#rows').innerHTML = rows.map((r) => `<tr data-slug="${esc(r.slug)}">
    <td>${r.rank}</td>
    <td><b>${esc(r.name)}</b><span class="sub">${esc(r.slug)}</span>${r.watchlist ? '<span class="wl">WATCHLIST</span>' : ''}</td>
    <td>${esc(r.category ?? '—')}</td><td>${esc(r.chains.slice(0, 2).join(', '))}${r.chains.length > 2 ? ` +${r.chains.length - 2}` : ''}</td>
    <td class="num">${money(r.tvl_usd)}</td><td class="num">${pct(r.change_7d)}</td>
    <td class="num">${days(r.age_days)}</td><td class="num"><b>${money(r.implied_value_usd)}</b></td>
    <td class="num">${money(r.expected_airdrop_usd)}</td><td class="num">${r.farm.usd_per_hour >= 0 ? '' : '−'}$${Math.abs(r.farm.usd_per_hour).toFixed(0)}/h</td>
    <td><span class="badge ${r.farm.verdict}">${r.farm.verdict}</span></td></tr>`).join('');
  for (const tr of document.querySelectorAll('#rows tr')) {
    tr.addEventListener('click', () => openDetail(tr.dataset.slug));
  }
}
for (const el of ['#q', '#f-cat', '#f-chain', '#f-verdict', '#f-watch', '#f-min']) {
  $(el).addEventListener('input', renderBoard);
}
$('#f-sort').addEventListener('change', (e) => { sortKey = e.target.value; renderBoard(); });
for (const th of document.querySelectorAll('#board th')) {
  th.addEventListener('click', () => { sortKey = headerKeys[th.dataset.k] || 'implied'; renderBoard(); });
}

// ---------------------------------------------------------------- detail

function protoOf(row) {
  return { slug: row.slug, name: row.name, category: row.category, chains: row.chains, tvl_usd: row.tvl_usd, change_7d: row.change_7d, mcap_usd: null, listed_at: row.listed_at, gecko_id: null, symbol: null };
}

function openDetail(slug) {
  const r = bySlug.get(slug);
  if (!r) return;
  // Re-derive the row in the page: the number on screen is the model's, not a pasted table.
  const value = impliedValue(protoOf(r), R.as_of, R.fit, R.model);
  const plan = farmPlan(protoOf(r), value, R.model);
  const agree = value.implied === r.implied_value_usd && plan.verdict === r.farm.verdict;
  const maxTerm = Math.max(value.fdv * value.growth_multiplier * value.maturity_multiplier * value.launch_odds, 1);
  const bar = (label, v, max) => `<div class="bar"><span>${label}</span><span class="track"><span class="fill" style="display:block;width:${Math.min(100, (v / max) * 100).toFixed(1)}%"></span></span><span class="v">${money(v)}</span></div>`;
  $('#detail').innerHTML = `
    <h2>${esc(r.name)} <span class="sub">#${r.rank} · ${esc(r.slug)}</span>${r.watchlist ? ' <span class="wl">WATCHLIST</span>' : ''}</h2>
    <p>${esc(r.category ?? 'Uncategorised')} · ${esc(r.chains.join(', ') || 'no chain listed')} · TVL ${money(r.tvl_usd)} · 7-day ${pct(r.change_7d)} · tracked ${days(r.age_days)} with no token recorded.</p>
    <p class="note${agree ? '' : ' bad'}">${agree
      ? 'Re-derived in this page by impliedValue(): the implied value below matches board.json exactly.'
      : 'Warning: the page’s re-derived value differs from board.json — do not trust this row.'}</p>
    <div class="grid2">
    <div class="card"><h3>Implied value — ${money(r.implied_value_usd)}</h3>
      ${bar('Fitted value of TVL', value.fdv, maxTerm)}
      ${bar('× growth', value.fdv * value.growth_multiplier, maxTerm)}
      ${bar('× maturity', value.fdv * value.growth_multiplier * value.maturity_multiplier, maxTerm)}
      ${bar('× launch odds', value.implied, maxTerm)}
      <dl class="kv">
        <dt>Fitted FDV of TVL</dt><dd>${money(value.fdv)}</dd>
        <dt>Category factor (${esc(r.category ?? 'none')})</dt><dd>×${value.category_factor}</dd>
        <dt>Growth (7d ${pct(r.change_7d)})</dt><dd>×${value.growth_multiplier}</dd>
        <dt>Maturity (${days(r.age_days)})</dt><dd>×${value.maturity_multiplier}</dd>
        <dt>Launch odds (assumed shape)</dt><dd>×${value.launch_odds}</dd>
        <dt>Expected airdrop (5% split across ~${r.farm.farmers.toLocaleString('en-US')} farmers)</dt><dd>${money(r.expected_airdrop_usd)}</dd>
      </dl></div>
    <div class="card"><h3>Farm verdict — <span class="badge ${r.farm.verdict}">${r.farm.verdict}</span></h3>
      <dl class="kv">
        <dt>Capital at risk</dt><dd>$${r.farm.capital_usd} on ${esc(r.farm.chain)}</dd>
        <dt>Hold</dt><dd>${r.farm.hold_days} days</dd>
        <dt>Total cost (gas + T-bill)</dt><dd>${money2(r.farm.total_cost_usd)}</dd>
        <dt>Expected airdrop</dt><dd>${money2(r.farm.expected_usd)}</dd>
        <dt>Net expected</dt><dd>${money2(r.farm.net_usd)}</dd>
        <dt>Per hour (${r.farm.time_min} min)</dt><dd>${money2(r.farm.usd_per_hour)}/h</dd>
        <dt>Break-even share to this wallet</dt><dd>${r.farm.breakeven_share_pct}% of launch value</dd>
      </dl>
      <p class="hint">FARM means net &gt; $0 and ≥ $${R.model.farm_usd_per_hour}/hour. THIN means net &gt; $0 but below that rate.
      SKIP means the expected airdrop does not cover the cost of farming it.</p></div>
    </div>
    <div class="card" style="margin-top:16px"><h3>Farm plan — 7 steps</h3>
      <ol class="steps">${r.farm_steps.map((s, i) => {
        const st = plan.steps[i] || { cost_usd: 0, time_min: 0 };
        return `<li>${esc(s.split(' Cost:')[0])}<div class="meta">Cost: ${st.cost_usd === 0 ? 'no out-of-pocket cost' : '$' + st.cost_usd} · Time: ${st.time_min === 0 ? 'passive while you hold' : st.time_min + ' minutes'}</div></li>`;
      }).join('')}</ol></div>`;
  show('board');
  $('#view-board').hidden = true;
  $('#view-detail').hidden = false;
  history.replaceState(null, '', `#p=${slug}`);
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- live view

$('#live-rows').innerHTML = R.live.map((p) => `<tr>
  <td><b>${esc(p.name)}</b><span class="sub">${esc(p.slug)}</span></td>
  <td>${esc(p.category ?? '—')}</td><td class="num">${money(p.tvl_usd)}</td>
  <td class="num">${money(p.mcap_usd)}</td>
  <td class="num">${p.mcap_usd ? (p.mcap_usd / p.tvl_usd).toFixed(2) : '—'}×</td>
  <td class="num">${pct(p.change_7d)}</td></tr>`).join('');

// ---------------------------------------------------------------- model lab

const labDefs = [
  ['growth_weight', 'Growth weight', 0, 1, 0.05, 'How much a 7-day TVL move moves the value.'],
  ['odds_decay_days', 'Odds decay (days)', 300, 2400, 50, 'How fast launch odds fall the longer a protocol runs with no token.'],
  ['airdrop_share', 'Airdrop share', 0.01, 0.15, 0.01, 'Share of launch value assumed to reach farmers.'],
  ['tbill_rate', 'T-bill rate', 0, 0.08, 0.005, 'Risk-free rate: the cost of locking capital.'],
];
const labState = { growth_weight: R.model.growth_weight, odds_decay_days: R.model.odds_decay_days, airdrop_share: R.model.airdrop_share, tbill_rate: R.model.tbill_rate };
function renderLab() {
  $('#lab').innerHTML = labDefs.map(([k, label, min, max, step, help]) =>
    `<div class="card"><label for="lab-${k}">${label} — <output>${labState[k]}</output></label>
    <input id="lab-${k}" type="range" min="${min}" max="${max}" step="${step}" value="${labState[k]}">
    <p class="hint">${help}</p></div>`).join('') +
    `<div class="card"><h3>Top 5 re-priced live</h3><div id="lab-top"></div></div>`;
  for (const [k] of labDefs) {
    $(`#lab-${k}`).addEventListener('input', (e) => { labState[k] = Number(e.target.value); renderLabTop(); e.target.previousElementSibling.querySelector('output').textContent = labState[k]; });
  }
  renderLabTop();
}
function renderLabTop() {
  const m = { ...R.model, ...labState };
  const top = R.rows.slice(0, 5).map((r) => {
    const v = impliedValue(protoOf(r), R.as_of, R.fit, m);
    const p = farmPlan(protoOf(r), v, m);
    return `<div class="bar"><span>#${r.rank} ${esc(r.name)}</span><span class="track"><span class="fill" style="display:block;width:${Math.min(100, (v.implied / R.rows[0].implied_value_usd) * 100).toFixed(1)}%"></span></span><span class="v">${money(v.implied)} · ${p.verdict}</span></div>`;
  }).join('');
  const el = $('#lab-top');
  if (el) el.innerHTML = top;
}
renderLab();

const t = R.tests;
$('#tests').innerHTML = `
  <div class="card"><dl class="kv">
  <dt>Comps fit (in-sample)</dt><dd>log10(mcap) = ${R.fit.intercept} + ${R.fit.slope} × log10(TVL), n=${R.fit.n}, median abs error ${R.fit.median_abs_log_err} dex vs flat multiple ${R.fit.flat_median_abs_log_err} — <b>×${R.fit.in_sample_ratio}</b></dd>
  <dt>Walk-forward (older → newer)</dt><dd>train n=${t.walk_forward.n_train}, test n=${t.walk_forward.n_test} (split ${t.walk_forward.split_on}): ${t.walk_forward.median_abs_log_err} dex vs flat ${t.walk_forward.flat_median_abs_log_err} — <b>×${t.walk_forward.ratio_vs_flat}</b></dd>
  <dt>Leave-one-category-out</dt><dd>${t.leave_one_category_out.categories.length} categories, mean <b>×${t.leave_one_category_out.mean_ratio_vs_flat}</b> vs the flat multiple</dd>
  <dt>Placebo (shuffled TVL)</dt><dd>slope ${t.placebo.slope} — TVL shuffled, the fit finds nothing, as it should</dd>
  </dl><p class="hint">“×” is how many times smaller the fitted model’s median error is than a single flat
  mcap/TVL multiple’s. The walk-forward and leave-one-category-out tests are blind: the tested rows were
  never in the fit that priced them.</p></div>`;

const top1 = R.rows[0];
(function moves() {
  const base = impliedValue(protoOf(top1), R.as_of, R.fit, R.model);
  const up = impliedValue({ ...protoOf(top1), tvl_usd: top1.tvl_usd * 1.1 }, R.as_of, R.fit, R.model);
  const g = impliedValue({ ...protoOf(top1), change_7d: (top1.change_7d ?? 0) + 10 }, R.as_of, R.fit, R.model);
  $('#moves').textContent = `For #1 ${top1.name} (${money(top1.implied_value_usd)}): +10% TVL → ${money(up.implied)} ` +
    `(${up.implied >= base.implied ? '+' : ''}${(((up.implied / base.implied) - 1) * 100).toFixed(1)}%); +10 points of 7-day growth → ${money(g.implied)} ` +
    `(${(((g.implied / base.implied) - 1) * 100).toFixed(1)}%). TVL dominates because the fit is sublinear ` +
    `(slope ${R.fit.slope} < 1): doubling TVL multiplies fitted value by about 2^${R.fit.slope} ≈ ${(Math.pow(2, R.fit.slope)).toFixed(2)}×, not 2×.`;
})();

// ---------------------------------------------------------------- method

$('#method').innerHTML = `
<div class="card"><h3>The formula</h3>
<p><code>implied = 10^(a + b·log10 TVL) × category factor × (1 + growth×${R.model.growth_weight}) × maturity × launch odds</code></p>
<p><code>a=${R.fit.intercept}, b=${R.fit.slope}</code> are fitted by OLS on the ${R.fit.n} traded protocols that record a market cap, in the same snapshot. The category factor is the category's median residual, shrunk by n/(n+4) and clamped to [0.25, 4]. Growth is the 7-day TVL change clamped to [${R.model.growth_floor}%, ${R.model.growth_cap}%]. Maturity is ${R.model.maturity_floor} + min(age, ${R.model.maturity_days}d)/${R.model.maturity_days}d × ${R.model.maturity_range}; unknown age counts as ${R.model.unknown_age_days} days.</p>
<p>Launch odds = ${R.model.odds_base} + ${R.model.odds_scale} × exp(−age / ${R.model.odds_decay_days}d). That shape is an <b>assumption</b>, not a fit: the snapshot records who has a token today, not who will launch one, so no odds curve can be fitted from it honestly. It is stated here so a reader can disagree with it.</p></div>
<div class="card"><h3>The ledger — all ${a.total} protocols</h3>
<dl class="kv"><dt>Ranked (watchlist + early)</dt><dd>${a.ranked}</dd><dt>Live tokens shown (top 24 by mcap)</dt><dd>${a.live_shown}</dd>
<dt>Traded, set aside</dt><dd>${a.traded_set_aside}</dd><dt>Pre-token, set aside (wrapped / staked / bridged / versioned / exchange)</dt><dd>${a.pretoken_set_aside}</dd><dt>Total</dt><dd>${a.total}</dd></dl></div>
<div class="card"><h3>What this radar cannot do</h3>
<p>It cannot tell you whether a protocol will issue a token, or when. A protocol with no token on its DefiLlama record may have one the record misses. Implied values are wide: the comps fit's residual spread is ${R.fit.resid_sd_dex} dex (about a factor of ${(Math.pow(10, R.fit.resid_sd_dex)).toFixed(1)}× at one standard deviation), so treat any single row's value as an order of magnitude, and the rank as the claim — the board is for triage, not a price target. Gas figures are rough per-chain estimates, and airdrop shares vary by protocol; the 5% share and the T-bill comparison are stated so you can re-run them with your own numbers in the model lab.</p></div>`;

// ---------------------------------------------------------------- hash routing (also how the screenshots are taken)

function route() {
  const h = location.hash;
  if (h.startsWith('#p=')) { openDetail(decodeURIComponent(h.slice(3))); return; }
  if (h.startsWith('#f=')) {
    const [k, v] = decodeURIComponent(h.slice(3)).split(':');
    if (k === 'verdict') $('#f-verdict').value = v;
    if (k === 'cat') catSel.value = v;
    if (k === 'watch') $('#f-watch').checked = v === '1';
    renderBoard();
  }
}
renderBoard();
route();
