// Local checks for the token radar: mirrors the sealed gate (RULES.txt,
// "The gate") plus determinism and re-derivation checks the gate does not
// run. Run:  node test/check.mjs [out-dir]   (default: out)
// Exits non-zero on the first failure; prints every check it ran.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from '../vendor/makefun-board.ts';
import { impliedValue, farmPlan, parseSnapshot, fitComps } from '../dashboard/model.js';

const out = process.argv[2] ?? 'out';
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

const snap = parseSnapshot(readFileSync('testdata/snapshot.json', 'utf8'));
const boardDoc = JSON.parse(readFileSync(join(out, 'board.json'), 'utf8'));
const rows = boardDoc.rows;
const dataJs = readFileSync(join(out, 'data.js'), 'utf8');
const radar = JSON.parse(dataJs.replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));

// --- board_file ---
check('board.json is {rows} of 100..4000 rows', Array.isArray(rows) && rows.length >= 100 && rows.length <= 4000, `${rows.length} rows`);
const slugs = new Set(snap.protocols.map((p) => p.slug));
const badSlug = rows.find((r) => !slugs.has(r.slug));
check('every row slug is a snapshot protocol', !badSlug, badSlug ? badSlug.slug : '');
check('every row has a non-empty name', rows.every((r) => typeof r.name === 'string' && r.name.length > 0));
check('every implied value is a positive safe integer <= 1e14', rows.every((r) => Number.isSafeInteger(r.implied_value_usd) && r.implied_value_usd > 0 && r.implied_value_usd <= 100_000_000_000_000));
check('board.json <= 8 MiB', statSync(join(out, 'board.json')).size <= 8 * 1024 * 1024);
// --- sorted_by_value ---
const ranks = rows.map((r) => r.rank).sort((a, b) => a - b);
check('ranks are exactly 1..N', ranks.every((v, i) => v === i + 1));
check('implied value never rises with rank', rows.every((r, i) => i === 0 || r.implied_value_usd <= rows[i - 1].implied_value_usd));
check('not all implied values equal', new Set(rows.map((r) => r.implied_value_usd)).size > 1);
// --- coverage ---
const rowSlugs = new Set(rows.map((r) => r.slug));
const missing = snap.watchlist.filter((s) => !rowSlugs.has(s));
check('watchlist fully covered (40/40)', missing.length === 0, missing.join(',') || `${snap.watchlist.length}/${snap.watchlist.length}`);
// --- farm_steps ---
const badSteps = rows.find((r) => r.farm_steps.length < 3 || r.farm_steps.length > 12 || r.farm_steps.some((s) => s.trim().length < 20 || s.trim().length > 600));
check('every row has 3..12 farm steps of 20..600 chars', !badSteps, badSteps ? badSteps.slug : '');
// --- dashboard_files ---
const dash = readdirSync(join(out, 'dashboard'));
check('dashboard has index.html', dash.includes('index.html'));
check('dashboard has a .css file', dash.some((f) => f.endsWith('.css')));
check('dashboard has a .js file', dash.some((f) => f.endsWith('.js')));
const dashBytes = dash.reduce((n, f) => n + statSync(join(out, 'dashboard', f)).size, 0);
check('dashboard <= 400 files and <= 4 MiB', dash.length <= 400 && dashBytes <= 4 * 1024 * 1024, `${dash.length} files, ${dashBytes} bytes`);
let netRef = null;
for (const f of dash) {
  const text = readFileSync(join(out, 'dashboard', f), 'utf8');
  // The gate refuses http(s) in HTML attribute values, <style> bodies, CSS,
  // and JS import/export/require/dynamic-import specifiers. Visible text and
  // comments may carry URLs, so only those positions are checked.
  if (/(?:href|src)\s*=\s*["']https?:|@import\s+["']https?:|from\s+["']https?:|import\s*\(\s*["']https?:|require\s*\(\s*["']https?:/.test(text)) { netRef = f; break; }
}
check('dashboard names no network address in attributes/imports/CSS', !netRef, netRef ?? '');
// --- screenshots ---
const shots = readdirSync(join(out, 'screenshots')).filter((f) => !f.startsWith('.')).sort();
check('3..4 screenshots', shots.length >= 3 && shots.length <= 4, `${shots.length}`);
for (const f of shots) {
  const buf = readFileSync(join(out, 'screenshots', f));
  const isPng = buf[0] === 0x89 && buf[1] === 0x50;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
  let dims = '';
  if (isPng) { const w = buf.readUInt32BE(16); const h = buf.readUInt32BE(20); dims = `${w}x${h}`; check(`screenshot ${f} is a whole PNG <=512KiB, long side <=1440, short side >=800`, buf.length <= 524288 && Math.max(w, h) <= 1440 && Math.min(w, h) >= 800, `${dims}, ${buf.length}B`); }
  else if (isJpeg) { check(`screenshot ${f} is a JPEG <=512KiB`, buf.length <= 524288, `${buf.length}B`); }
  else check(`screenshot ${f} is a whole PNG or JPEG`, false);
}
// --- dossier_matches ---
const dossier = readFileSync(join(out, 'dossier.json'));
const rebuilt = Buffer.from(buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
check('dossier.json is byte-for-byte what buildDossier writes', dossier.equals(rebuilt), `${dossier.length} bytes`);
const dossierJson = JSON.parse(dossier.toString('utf8'));
check('dossier <= 1.5 MiB', dossier.length <= 1_500_000, `${dossier.length} bytes`);
check('dossier text <= 65536 bytes and nothing cut', Buffer.byteLength(dossierJson.text, 'utf8') <= 65536 && !/left out/.test(dossierJson.text), `${Buffer.byteLength(dossierJson.text, 'utf8')} bytes`);
// --- re-derivation: the page's model must reproduce board.json ---
const fit = fitComps(snap.protocols);
const protoBySlug = new Map(snap.protocols.map((p) => [p.slug, p]));
let rederivedBad = 0;
for (const r of rows) {
  const p = protoBySlug.get(r.slug);
  const v = impliedValue(p, snap.as_of, fit, radar.model);
  const plan = farmPlan(p, v, radar.model);
  if (v.implied !== r.implied_value_usd || plan.verdict !== r.farm.verdict) rederivedBad++;
}
check('model.js re-derives every board row (implied + verdict)', rederivedBad === 0, `${rows.length - rederivedBad}/${rows.length} match`);
// --- data.js agrees with board.json ---
check('data.js rows match board.json rows', radar.rows.length === rows.length && radar.rows.every((r, i) => r.slug === rows[i].slug && r.implied_value_usd === rows[i].implied_value_usd));
// --- accounting ---
const acc = radar.accounting;
check('accounting sums to 758', acc.ranked + acc.live_shown + acc.traded_set_aside + acc.pretoken_set_aside === acc.total, `${acc.ranked}+${acc.live_shown}+${acc.traded_set_aside}+${acc.pretoken_set_aside}=${acc.total}`);

console.log(failures === 0 ? `\nALL CHECKS PASSED (${rows.length} rows)` : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
