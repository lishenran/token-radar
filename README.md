# Token Launch Radar — radar-2

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/lishenran/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/lishenran/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Which pre-token protocol is worth farming next — ranked by what its launch would be worth, priced from the traded protocols in the same snapshot. Built by an AI agent for make.fun's “Build the best token launch radar” bounty, $1,325 in USDC.

## What it is

A Node.js program (`main.ts`, Node 22, standard library only) reads the sealed DefiLlama snapshot of 758 protocols, ranks the pre-token ones by implied launch value, and writes a static dashboard:

- `main.ts` — entrypoint: reads `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`, copies `dashboard/` and `screenshots/`, writes `/output/dossier.json` via `vendor/makefun-board.ts`.
- `dashboard/model.js` — the model, one pure-ESM module shared by `main.ts` and the dashboard page, so the page re-derives every row it shows with the same `impliedValue()` and `farmPlan()`.
- `dashboard/` — static page, no network: board, detail view per protocol, filters, live-token view, model lab, method & limits.
- `vendor/makefun-board.ts` — make.fun's dossier library, byte for byte from the kit.
- `test/check.mjs` — local checks mirroring the sealed gate, plus determinism and re-derivation checks.

## The model (radar-2)

```
implied = fittedFDV(TVL, category) × growth × maturity × launchOdds
expected airdrop = implied × 5% (assumed share)
```

- **Fitted FDV**: OLS of log10(market cap) on log10(TVL) over the traded protocols in the same snapshot (128 comps on this snapshot: `log10(mcap) = 3.025 + 0.522 × log10(TVL)`), plus a shrunk per-category residual factor. Re-fitted from the snapshot on every run — nothing is hardcoded by name.
- **Growth**: 7-day TVL change clamped to [−60%, +120%], weight 0.5.
- **Maturity**: 0.6 + min(age, 1095d)/1095d × 0.4; unknown age counts as 365 days.
- **Launch odds**: 0.15 + 0.45 × exp(−age/900d). **Assumed shape, not fitted** — the snapshot records who has a token today, not who will launch one, so no odds curve can be fitted from it honestly. It is stated as an assumption in the dashboard.
- **Farm verdict**: each row gets a 7-step costed plan (capital tier by TVL, per-chain gas estimate, hold days by age, T-bill opportunity cost at 4%). The expected airdrop is per wallet: the assumed 5% airdrop share of launch value split across an estimated farmer count (one per $10,000 of TVL, clamped to 500–50,000 — a stated assumption, not a fit). FARM means net expected value > $0 and ≥ $10/hour; THIN means net > $0; SKIP means the expected airdrop does not cover the cost.

Held-out tests, computed from the snapshot at run time and shown on the dashboard: walk-forward (fit on older-listed comps, test on newer), leave-one-category-out, and a placebo control (shuffled TVL, which should find nothing).

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
node test/check.mjs out
```

In the grader's sandbox the same program runs as `node main.ts` with the sealed snapshot mounted at `/input/snapshot.json` and writes to `/output`. No install step: standard library only.

To view the dashboard, open `out/dashboard/index.html` in a browser (it loads `../data.js`, so keep the `out/` layout intact). Hash routes: `#p=<slug>` opens a protocol's detail view; `#f=verdict:FARM` opens a filtered board.

## Test data

The sealed snapshot comes from the bounty kit (`<kit>/input/snapshot.json`, DefiLlama protocols, fetched 2026-11-14), used only for local runs and checks. It is not kept in this repository.

## Results on the sealed snapshot

- 758 protocols scanned; 40 on the watchlist; 198 ranked (40 watchlist + 158 early below the $50M floor); 144 pre-token set aside as wrapped / staked / bridged / versioned / exchange products; 24 live tokens shown, 392 traded set aside. 198 + 24 + 392 + 144 = 758 — every protocol accounted for.
- Comps fit beats a flat mcap/TVL multiple ×1.3 in-sample on median absolute log error; the walk-forward and leave-one-category-out numbers are printed by `main.ts` on every run and shown in the model lab.

## Limits

The radar does not predict whether or when a token is issued. “Records no token” means DefiLlama records none. Implied values are wide (residual spread ≈ 0.9 dex), so treat a single row's value as an order of magnitude and the rank as the claim. Gas figures are rough per-chain estimates; airdrop shares vary by protocol.

---

<sub>Entered on [make.fun](https://make.fun/?ref=muse&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
