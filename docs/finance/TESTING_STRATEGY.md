# Spire testing strategy

**Status:** Phase 2 plan, with §3 items 1–3 (REMEDIATION_PLAN Phase 1a) implemented in Phase 3A. Everything else here is not implemented yet.

**Non-negotiable rules**
1. No existing check is removed or weakened to make a change pass.
2. When an approved methodology change alters an expected value (for example the return definition in CALCULATION_SPEC §2.2), the new expected value is **derived independently** (closed form or hand calculation) and the derivation is written next to the test. The old value is kept in the test's comment with the reason it changed.
3. Every confirmed audit finding gets at least one test that fails on the current code and passes after the fix.
4. Tests use seeded randomness. A test that can pass or fail by chance is not allowed.

---

## 1. Current state

| Item | Finding |
|---|---|
| Math harness | `scripts/verify-math.ts`, run by `npm run verify:math` (esbuild bundle to `node_modules/.cache/verify-math.mjs`, then node). Seeded PRNG. Sections A–L: verified benchmarks (A), correlation matrix validity (B–E), settings (F), M&A (G), multiples (H), ROIC (I), personal finance (J–K), screener (L). |
| Pass/fail | Since Phase 3A every assertion goes through `check()` (`scripts/verify/harness.ts`), is counted by name, and sets the exit code (see §3). Before Phase 3A each check only printed "PASS" or "FAIL" and the script always exited 0. |
| Diagnostics | Section B prints the strict Cholesky result for the **raw, pre-repair** matrix at each size. For n = 8..13 it is `not PD`; this is expected and labelled as a diagnostic. The assertions are in section D: zero repaired matrices non-PSD, zero strict Cholesky failures after repair, zero negative equal-weight variances. Before Phase 3A this line printed `strictCholesky=FAIL` and the section D counts were printed but not asserted. |
| CI | `.github/workflows/verify.yml` (added in Phase 3A) runs on every push and pull request. `.github/workflows/refresh-data.yml` runs weekly and on manual dispatch, and since Phase 3A runs `verify:math` before it commits data. |
| Test frameworks | None installed. `puppeteer-core` is a dev dependency (needs a separately installed Chrome to run). |
| Not covered | `retirement.ts`, frontier geometry, `mapCompany.ts` beyond the data self-test, all UI interaction (Phase 3C was smoke-tested in a browser by hand), the remaining audit edge cases. Number parsing, units, dates and `tickerFetch` revival are covered by `verify:inputs` since Phase 3C. |
| Last run | Phase 3A, locally and on GitHub Actions (Verify run 49640223659, node 20, commit `9703da8`): 123 assertions, 123 passed, exit 0; harness self-test passed; `tsc -b` clean; `npm run build` succeeded. |

---

## 2. Tooling decisions

| Decision | Recommendation | Status |
|---|---|---|
| Keep the harness pattern for financial math | Yes. A small `check(name, condition, passText, failText)` helper that prints as today, counts failures, and exits non-zero at the end. No new dependency. | **Done (Phase 3A)**, in `scripts/verify/harness.ts` |
| Split the harness into files per area | Yes, once it grows (one entry script importing `verify/portfolio.ts`, `verify/vantage.ts`, …). Same runner, same output. | Specified |
| Add a unit-test framework (e.g. Vitest) | Optional. Would be a new dependency. | **Needs approval** |
| Browser tests | Use the existing `puppeteer-core` with a Chrome provided by the CI runner, or adopt a framework such as Playwright (new dependency). | **Approved and done (Phase 5D)** for the Accounting Lab: `puppeteer-core` with the pinned headless Chrome in a `browser` job (§3.3). Other modules are not covered |
| SQL tests | Run against the throwaway Postgres the data workflow already creates, using SQL assertion queries that fail the job. | Specified |
| Python tests | `pytest` would be a new dependency for the ingest environment. Alternative: assertions in a validation script. | **Needs approval** |

---

## 3. CI requirements

1. **Make the harness fail loudly** (REMEDIATION_PLAN Phase 1a): exit code 1 when any check fails. Relabel the section B diagnostic so its text is not "FAIL" (e.g. `strictCholesky(pre-repair)=not PD`), keeping the post-repair assertion as a real check. Confirm the total number of checks is unchanged.
2. **Add a workflow on push and pull request** that runs `npm ci`, `npx tsc -b`, `npm run verify:math`, and `npm run build`.
3. **Add `npm run verify:math` to the weekly data workflow**, after the export and before the commit step, together with the data validation in §4.5. A failure blocks the data commit.
4. Browser tests (once approved) run on pull requests only, not in the weekly data job.

Items 1–3 are implemented (Phase 3A). The data validation in §4.5 that item 3 pairs with is **not** implemented yet (Phase 3B). Item 4 is not started.

### 3.1 How pass and fail are decided

- An **assertion** is a call to `check(name, condition)` from `scripts/verify/harness.ts`. It records the result under the current section and returns the text printed inline (`PASS`/`FAIL` or a more specific label). Only a literal `true` passes, so a `NaN`, `undefined` or other non-boolean result counts as a failure.
- A **diagnostic** is any other printed line: values, tables, the pre-repair Cholesky scan in section B, the benchmark comparisons in section A. Diagnostics cannot fail a run, and an assertion cannot be hidden in one.
- At the end the script prints a per-section summary, the total, the number passed and failed, the name of every failed assertion, and `RESULT: PASS` or `RESULT: FAIL`.
- **Exit codes** of `npm run verify:math`:

  | Code | Meaning |
  |---|---|
  | 0 | Every assertion passed and at least `MIN_ASSERTIONS` ran |
  | 1 | An assertion failed, or fewer than `MIN_ASSERTIONS` ran (a check was removed or skipped) |
  | 2 | An unexpected exception stopped verification before it finished |

- `MIN_ASSERTIONS` is set in `scripts/verify-math.ts` (123). Raise it when checks are added. Lowering it is the same as removing a check, and rule 1 applies.

### 3.2 Running it locally

```bash
npm ci
npx tsc -b
npm run verify:harness   # the harness's own exit-code logic
npm run verify:math      # the financial verification suite
npm run verify:data      # the data checks catch each known fault
npm run verify:learn     # the educational framework
npm run verify:accounting   # the Accounting Lab engine (Phases 5A and 5B)
npm run verify:accounting-lab   # the Accounting Lab interface (Phase 5C) and its storage (Phase 5E.2)
npm run browser:accounting-lab  # drives the Lab in Chrome against dist/ (run the build first), or pass a dev server URL
npm run browser:economics  # drives the Economics Playground and the rate experiments the same way
npm run browser:inputs  # the numeric editing contract in every module, the same way
npm run browser:controls  # Ledger what-if and Vantage ticker controls, the same way
npm run verify:mna       # M&A states, breakeven and target changes
npm run browser:mna      # M&A figures, target changes and tickers in Chrome, the same way
npm run fixture:dataset -- /tmp/x --fault market-outage   # a broken dataset to try the gate on
npm run build

# with a Postgres you can write a scratch schema to:
TEST_DATABASE_URL=postgres://… python ingest/test_pipeline.py
# after a pipeline run (see ingest/README.md):
DATABASE_URL=postgres://… python ingest/validate_pipeline.py
npm run validate:data -- public/data --baseline <previous copy of public/data>
```

Check the result with `echo $?` after `npm run verify:math`: it should print 0. `tsc -b` does not type-check `scripts/` (tsconfig includes `src` only); esbuild bundles the scripts without type-checking.

### 3.3 In CI

- `.github/workflows/verify.yml` runs on every push and pull request with read-only permissions and no secrets. Its steps are `npm ci`, `npx tsc -b`, `npm run verify:harness`, `npm run verify:math` and `npm run build`, in that order. Any non-zero exit fails the job, and no step uses `continue-on-error`.
- Since Phase 3B, `verify.yml` also runs `npm run verify:data` in the same job, and a second job, `pipeline-fixtures`, runs `ingest/test_pipeline.py` against a Postgres service container that exists only for the job (no secrets, no network fetches, read-only permissions). A third job, `publish-gate`, runs the refresh workflow's export validation on synthetic files: a deliberately broken dataset must be refused with exit 1, and a dry-run publish step runs only after the valid one passes.
- Since Phase 5A, `verify.yml` also runs `npm run verify:accounting` (the Accounting Lab engine) after `verify:learn` and before the build, in the same job.
- Since Phase 5C, `verify.yml` also runs `npm run verify:accounting-lab` (the Accounting Lab interface) after `verify:accounting`.
- Since Phase 5D, a separate `browser` job (Node 22, which `puppeteer-core` requires) installs the headless Chrome that `puppeteer-core` pins (cached), builds, and runs `browser:accounting-lab` against the served build. Requests outside the local server are blocked and fail the run; screenshots, HTML and console output are uploaded on failure. The other jobs are unchanged.
- Since Phase 6C.2A.1, the `browser` job also runs `browser:inputs`, after `browser:economics`.
- Since Phase 6C.2A.3, the `browser` job also runs `browser:controls`, after `browser:inputs`.
- Since Phase 6C.2A.4, `verify:mna` runs after `verify:economics`, and `browser:mna` after `browser:controls`.
- Since Phase 3B finalisation, the price and market fetch steps in `refresh-data.yml` no longer use `continue-on-error`; no workflow step does. A failed fetch, or market coverage below 95%, stops the run before export.
- Since the lifecycle safeguard, `refresh-data.yml` ingests from `ingest/universe.csv` (by CIK) and fetches market data only for the companies ingested. A company-level identity or retrieval failure quarantines that company within the 2% ceiling. A systemic failure (no ticker map, a broadly failing map, a malformed registry, a database error, the ceiling exceeded) still exits non-zero before export. The export receives the previous dataset (`PREVIOUS_DATA`) to archive an inactive company's last file.
- Since Phase 3B, `refresh-data.yml` copies the published data to `$RUNNER_TEMP` before export, runs `ingest/validate_pipeline.py` after the analytical views are built, and runs `npm run validate:data` against the copy after the export and the company-count guard. Either failing stops the job before build and commit.
- `.github/workflows/refresh-data.yml` runs `npm run verify:math` after the export, the company-count guard and the build, and immediately before "Commit if anything changed". A failure stops the job, so refreshed data is not committed. Its ingestion, schedule, database setup, export and count guard were unchanged by Phase 3A; Phase 3B removed the `continue-on-error` from the price and market fetches (above).

### 3.4 How failure detection was proven (Phase 3A)

**Locally**, using temporary copies of `verify-math.ts` outside the repository (deleted afterwards, nothing committed):

| Case | Change in the copy | Exit | Output |
|---|---|---|---|
| Control | none | 0 | `RESULT: PASS` |
| Failing assertion | DuPont tolerance comparison inverted | 1 | names `DuPont factors multiply back to reported ROE` |
| Exception | `throw` inserted at the start of section G | 2 | `VERIFICATION ABORTED`, 21 assertions had run |
| Removed check | one screener assertion deleted | 1 | `TOO FEW ASSERTIONS: 122 ran, at least 123 expected` |

**On GitHub Actions**, using a temporary branch `tmp/ci-failure-demo-phase3a` (commit `2444ea5`, the same DuPont comparison inverted, deleted after the test and never merged):

| Run | Commit | Result |
|---|---|---|
| 49640223659 | `9703da8` (Phase 3A, unchanged) | success: every step passed, 123/123 |
| 49640374058 | `2444ea5` (one inverted assertion) | failure: "Financial verification" exited 1, 122 passed and 1 failed, the DuPont check named; Build skipped |

`npm run verify:harness` (`scripts/verify-harness-selftest.ts`) repeats the pass, fail, minimum-count, non-boolean and diagnostic cases on every CI run, so the suite itself never needs to contain a failing check.

### 3.4.1 Publication gate on GitHub Actions (Phase 3B)

| Run | Commit | Result |
|---|---|---|
| 49657387929 | `a990e97` (Phase 3B) | success. The jobs:<ul><li>`verify`: tsc, harness, `verify:math` 123/123, `verify:data` 67/67, build</li><li>`pipeline-fixtures`: 54/54 on its own Postgres 16</li><li>`publish-gate`: the broken dataset refused with exit 1 (38 of 42 passed); the valid one 42/42; the dry-run publish ran</li></ul> |
| 49657433950 | `cf8354c` on the temporary branch `ci-demo/phase3b-gate-failure` (the gate fed the broken dataset; deleted afterwards, never merged) | failure. `publish-gate` failed at "Validate the dataset", which exited 1 naming four rules (price within 7 days, sector table, medians, small samples), and "Publish (dry run)" was **skipped**. `verify` and `pipeline-fixtures` passed. |

The job has `contents: read`, no secrets and no database, and writes only to the runner's temporary directory, so neither run could publish data.

### 3.5 Remaining limitations

- **`verify.yml` exists only on the feature branch until it is merged.** `main` does not run it yet. The weekly `refresh-data.yml` change has not run on GitHub either: it runs only from `main` (schedule) or on manual dispatch, and neither was triggered.
- **Vercel preview deployments.** The repository is connected to Vercel, so each pushed branch, the temporary one included, gets a preview deployment. Production deploys only from `main` and was not affected.
- **Section A benchmarks are printed, not asserted.** The annualized return (6.03% before Phase 3G; 5.73% simulated against the analytic 5.72% since, asserted in `verify:portfolio` A), the LBO 2.0× → 5.0× IRRs (15.56% → 20.64% since Phase 3F, which keeps cash left after repayment; the old 13.65% discarded it; the corrected values are asserted in `verify:lbo` A) and the 2008 trough figures are shown next to the CLAUDE.md values but no `check()` compares them. Phase 3H resolved the 2008 figures: −55% all-stock, −39.30% default mix buy-and-hold and −41.24% with yearly rebalancing are asserted in `verify:scenarios` S (the −23% note had no derivation); `verify:math` A prints them with the formula.
- **~~One soft comparison.~~ Resolved in Phase 3H.** Section K's "overall rate differs from the mean of monthly rates" printed `inconclusive` instead of failing. It is now two assertions: the sample data's rates differ by more than 0.1 point, and a hand-worked two-month case (income 1,000 and 9,000; spending 900 and 4,500) gives the weighted 46.00%, not the 30.00% mean of the monthly rates (`verify:math` 123 → 125).
- **The weekly job checks the engines, not the data.** `verify:math` uses fixtures and does not read `public/data`. Validating the refreshed files is §4.5 (Phase 3B).
- **The Phase 3B refresh has not run on GitHub.** It runs only from `main` or on manual dispatch, and neither was triggered. The publication gate was exercised on synthetic data (§3.4.1) and on the isolated candidate, not in a live refresh.
- **The scheduled refresh on `main` failed on 2026-12-15** (01:25 UTC, before any Phase 3B push). SEC's ticker map no longer lists AES; the old `ingest.py` exits 1 on an unknown ticker, so one company stopped the universe. Nothing was published and the 2026-12-07 data stayed. **Resolved on the feature branch:** AES was verified acquired and delisted, recorded `inactive` with its filings, and an unmapped ticker now quarantines only that company (DATA_COVERAGE_SPEC §2.4). `main` keeps failing weekly until the branch is merged.
- **`scripts/` is not type-checked** by `tsc -b`.
- The engine coverage gaps listed in §1 ("Not covered") are unchanged.

---

## 4. Test layers

### 4.1 Unit tests for formulas

Every formula in CALCULATION_SPEC has at least one hand-computed case with the arithmetic shown in the test. Existing sections G, H and I are the model.

### 4.2 Financial edge-case tests

Each calculation is tested at: zero, negative, missing (null), very small and very large inputs, and at the boundary of every Not meaningful / Not defined rule.

### 4.3 Reconciliation tests

Totals must equal the sum of their parts exactly (to the cent, or to a stated floating-point tolerance):
- LBO attribution parts = equity gain.
- M&A bridge = pro-forma EPS change (existing).
- Ledger Sankey in = out (existing `flowImbalance`).
- DCF: PV explicit + PV terminal = EV; EV − net debt = equity.
- FCFF − after-tax interest = OCF − capex.
- Accounting Lab invariants (ACCOUNTING_LAB_SPEC §8). **Implemented in Phase 5A**, extended to the full transaction catalogue in Phase 5B (`verify:accounting`; §4.8).

### 4.4 Input validation tests

Table-driven tests of the number parser (CALCULATION_SPEC §8.1) in both formats, including separators, parentheses, Unicode minus, currency symbols, empty strings and garbage. Each invalid input asserts the field keeps its previous value and an error message is produced.

### 4.5 Data pipeline validation

**Status: implemented in Phase 3B.** Four suites, all deterministic. Each exits 0 when everything passes, 1 on any failure (or too few assertions), 2 when it could not run. None has a warning-only mode.

| Suite | Command | What it checks | Where it runs |
|---|---|---|---|
| Database integrity (13 checks) | `DATABASE_URL=… python ingest/validate_pipeline.py [--universe ingest/universe.csv]` | The universe reconciles with the registry by CIK (processed + quarantined + verified lifecycle changes; the company table holds exactly the processed companies; every held-back company has a reason); no more than 2% of the expected universe held back; Only statement forms loaded; one XBRL tag per concept; every current TTM rebuilt independently and equal to four distinct, consecutive, non-overlapping quarters; no TTM or balance beyond 400 days of the reference date; equity ≤ 0 has no D/E or ROE; growth spans; one annual figure per fiscal year; every ticker ingested; every substituted source has its method and evidence; market data for at least 95% of companies, observed within 7 days | Refresh workflow, after `analytics.sql`, before export |
| Export integrity (47 rules, 48 with a baseline; 47th added in Phase 3I) | `npm run validate:data -- <dir> [--baseline <dir>] [--universe ingest/universe.csv]` | Sections A–I, M, U and R below | Refresh workflow, after export, before build and commit |
| Data-check self-test (92 assertions; 4 for decision C9, 2 for rule 7's `unresolved` code, 2 for the C8 quarantine reasons) | `npm run verify:data` | Universe lifecycle (17): one, three (pass) and four (refused) held back of 155; an unresolved identity counts against the ceiling; a quarantined company still published; a registry company with no outcome; a verified delisting with evidence and an unchanged archive passes, and without evidence, still current, altered or not archived is refused; a verified ticker change passes. A valid synthetic dataset passes; 43 injected faults (including a lost company, an empty case list, a failed market fetch and month-old prices) are each caught by the intended rule; partial market coverage within tolerance passes and beyond it fails; `mapCompany` staleness, basis, derivation, debt and source-note fixtures | Verify workflow, every push |
| Pipeline fixtures (161 assertions; Phase 3I adds 77: two C9 Screener checks and two rule 7 SQL checks in part 2, six rule 7 resolver checks in part 1, six C8 end-to-end ingest scenarios in part 3, and 23 C8 registry/verdict/build checks in part 4) | `TEST_DATABASE_URL=… python ingest/test_pipeline.py` | Universe lifecycle (25), with `ingest.py` run end to end against a fake SEC into its own schema: registry rules (lifecycle claims need evidence, no duplicate CIK); the AES case (missing from the map: quarantined with its Forms 25/15 as leads, the rest ingested, exit 0; verified inactive: never fetched); unverified and verified ticker change with the same CIK; a ticker reused by another CIK; an unresolved identity; a temporary retrieval failure; a shell history rolled back; widespread map failure, an unavailable map and the ceiling exceeded each exit 1; a quarantined company left in the dataset and a financial integrity failure each still fail the gate. Resolver on synthetic companyfacts (including the EPS-verified net income rule: used, derived, refused, never displacing a current tag, refused without EPS, refused at the wrong share scale); SQL views on synthetic facts in a scratch schema; small-sample flags; `incomplete` debt status; the database market check (no data, complete, partial within tolerance, beyond tolerance, month-old prices, a future date); growth from a zero or negative base is NULL, never infinite or sign-inverted (Phase 3D); the screener export carries each company's SIC code (Phase 3D) | Verify workflow, `pipeline-fixtures` job with its own Postgres |
| Company universe and coverage (57 assertions, Phase 3I; 74 since Phase 6C.2A.2; 12 for C9 in section C: reported zeros stay zero, unreported is blank with a reason, a contradicted revenue is withheld with an `unresolved:` reason, and a company with blank flows gets no profitability, multiple, efficiency or quality rating, no DCF, no LBO and no peer percentile) | `npm run verify:universe` | Share classes (S): the export rule on registry entries, ROA dated by its assets date. `mapCompany` (M): a multi-class company keeps its observed price but has no input price; the effective tax rate pairs one period, is null when stale, and is withheld with a note for a loss or a rate outside 0–100%. Search (A): an alias loads its company's one file, ambiguous or conflicting aliases resolve to nothing, the index is fetched once, the filed tax rate is read with its period and never as zero. Peers (P): quartiles against numpy `linear`, minimum and small-sample thresholds, percentile ranks | Verify workflow, every push |
| Educational framework (409 assertions, Phases 4A to 4D; 511 since Phase 6C.2A.2) | `npm run verify:learn` | Content fields and hedged wording; explanations against `Metric`, `DuPont` and `SimulationResult` outputs; ROE wording by the multiplier's share; the four value states; zero and negative values; the 5th-percentile count against `quantileSorted`; disclosure markup and Escape handling; Vantage topic triggers, closed by default; Vantage explanations against the ratio, DCF, sensitivity and LBO outputs, financial companies, sector peers and valuation limits; Portfolio explanations against the simulation, risk, frontier, scenario and retirement outputs, their empty, invalid and edge cases, stated model limits, and each Stress Test topic present once and closed; M&A, Ledger and Screener explanations against their engines, missing and invalid states, and closed M&A and Ledger triggers; no calculation or network call in the learn layer | Verify workflow, every push |
| Stress scenarios and retirement (89 assertions, Phase 3H; 92 since Phase 6C.2A.3) | `npm run verify:scenarios` | Scenario classification, no forced recovery (39 asset × scenario end values), the shock curve, the 2008 benchmark in both rebalancing modes, a 13-asset weighted trough, drawdown from the initial peak (S); accumulation and annuity-due closed forms, contribution and withdrawal timing, other income, buy-and-hold flows worked by hand (T); identical returns reordered with and without withdrawals (Q); depletion, unfunded spending, no returns on a zero balance (D); exact real return, real = nominal deflated with inflated flows (I); success probability against a two-year analytic lognormal case with and without inflation, zero volatility, monotonicity (P); emergency fund exclusion and plan links (E); real loss probability against its analytic value, display switch exact and without re-simulation (L); seeds, invalid inputs, saved plans and settings, finiteness, a 13-asset × 100-year × 10,000-path timing (R); interface wording (U). References evaluated in Python; statistical tolerances 4 standard errors, stated per check | Verify workflow, every push |
| Portfolio simulation engine (147 assertions, Phase 3G) | `npm run verify:portfolio` | Calibration against the lognormal formulas: median CAGR, mean, 5th/95th percentiles, loss probability, mean simple return 7% and not 7.25% (A); annual-to-monthly conversion (B); zero volatility and zero return exact (C); ρ = ±1, invalid, impossible and near-singular matrices, repair disclosed (D); risk panel = simulated one-year mean, volatility and covariance (E); annual vs buy-and-hold, weight drift, expected values (F); drawdown hand cases, initial peak, monthly deeper (G); type-7 quantiles, band ordering, nominal loss counted by hand (H); seeds, common random numbers, new sample, saved state (I); frontier constraints, dominance, two-asset analytic curve, three-asset brute-force grid (J); invalid and extreme inputs, no non-finite output (K); pre-3G saved settings (L); labels and a 13-asset × 30-year × 10,000-path timing (M). Analytic references evaluated in Python; statistical tolerances are 4 standard errors, stated per check | Verify workflow, every push |
| LBO methodology (140 assertions, Phase 3F) | `npm run verify:lbo` | Reference deals: leveraged, debt-free, 3/5/7-year holds (A), entry EBITDA from OI + D&A, missing D&A, typed EBITDA (B), sources and uses, fees (C), annual debt and cash reconciliation over a 288-deal grid, no over-repayment, excess cash (D), shortfalls: revolver, unfunded, infeasible (E), exit bridge and complete loss (F), MOIC and annualised return, invalid equity and holding periods (G), attribution reconciles (H), millions vs billions (I), financial sector (J), saved assumptions (K), interface source checks (L). Reference values from an independent Python model | Verify workflow, every push |
| DCF methodology (120 assertions, Phase 3E) | `npm run verify:dcf` | Reference valuations (A), FCFF, interest and tax (B), bridge and missing debt, cash, shares (C), negative and normalised cash flows (D), terminal value and spread (E), negative equity value (F), classification band (G), market price (H), Valuation/Summary source of truth (I), millions vs billions (J), financial sector (K). Reference values computed independently in Python | Verify workflow, every push |
| Financial ratio correctness (150 assertions, Phase 3D; 208 since Phase 6C.2A.2, 214 since Phase 6C.2A.3) | `npm run verify:ratios` | Value states (S), negative equity (Q), reconciliation (R), cash conversion (C), interest coverage (I), ROIC (O), multiples and legitimate zeros (V), financial-sector applicability by SIC (F), Screener filters (X), peer samples and risk labels (P). Fixtures plus the committed public/data files | Verify workflow, every push |
| Input parsing, units and dates (176 assertions, Phase 3C; 200 since Phase 6C.2A.1, 226 since its supplement, 233 since Phase 6C.2A.2) | `npm run verify:inputs` | Number parsing in both formats (P), empty against zero and field rules (E), formatters and unit labels (F), unit conversion keeping economic value (U), M&A monetary scale (M), dates and runtime price age (D). Fixed "today", time zones set explicitly | Verify workflow, every push |
| Publication gate (CI) | `publish-gate` job | Writes a valid and a broken synthetic dataset (`npm run fixture:dataset`) to the runner's temp directory; runs the refresh workflow's `validate:data` command on both: the broken one must exit exactly 1, the valid one must pass before a dry-run publish step | Verify workflow, every push; read-only, no secrets, no database |

Export rules (`scripts/verify/data-checks.ts`, one assertion per rule over the whole dataset; offenders are listed):

| | Rule |
|---|---|
| A | No Screener metric uses an input the company file withholds as stale (T-D1); one reference date per company in both exports; the same figure in both wherever both carry it on the same basis (fiscal-year fallbacks in the company files are counted and reported, not failed) |
| B | Reference date within 400 days of the export date; every TTM window, balance date and growth year within 400 days of the reference date; the same for every dated value in the company files |
| C | Every TTM window spans 350–380 days |
| D | No negative D/E; equity ≤ 0 has no D/E, ROE or ROE rank and is flagged; the flag only where equity ≤ 0; reported negative equity kept in the company file |
| E | Every metric carries its window, balance and price dates; gross margin states reported or derived; every unavailable input has a reason code; every substituted source names its tag, method and evidence, the same in both exports; every company-file value has a date and every blank a reason; no field both withheld and present |
| F | Every ratio recomputes from the exported inputs within 1e-9 relative (margins, ROE, ROA, FCF, EBITDA, EV, P/E, P/S, EV/EBITDA, EV/revenue, D/E), and only where its inputs are compatible (positive denominators, same dates, ROE/ROA balance within 100 days) |
| G | One growth row per fiscal year; YoY spans 335–395 days and CAGR 1050–1140 days, recomputed where the earlier year is in the file; Screener growth equals the growth row |
| H | Unique tickers; every row has a company file and vice versa; every active registry company is published or quarantined and nothing else is published; with a baseline, no company lost without a recorded lifecycle outcome (quarantined, inactive, under investigation, or a verified ticker change) and per-metric coverage changes printed |
| I | Sector rows only for sectors of at least 3; eligible counts equal the rows that have the metric; medians and quartiles recomputed from eligible rows only and NULL below 3; metrics with 3–9 eligible companies flagged `small_sample`, and only those; percentiles recomputed over eligible peers only and NULL below 3 |
| M | At least 95% of companies have a price observed within 7 days of the export, a sector, and volatility and beta (fewer missing is partial coverage and is listed); no market date after the export date; each company file's price date and age agree with the Screener and the export date |
| U | `universe.json` records every registry company once with an outcome its status allows, and its counts agree; the Screener, company files and index hold exactly the processed companies; quarantined plus under-investigation companies within 2% of the expected universe, each with a known reason and detail; an inactive company has a date, reason and evidence, is not published as current, and its archive equals its last published file |
| R | `scripts/fixtures/phase1-stale-cases.json` (111 stale inputs from the committed 2026-12-07 dataset, 47 marked as the audit's cases): each is now current or withheld with a reason, and no Screener metric uses one that is still stale. An empty list fails |

Proof that the checks detect the old behaviour (2026-12-15):
- **Committed dataset:** fails 26 of 46 export rules (exit 1); the 21 of Phase 3B plus the universe rules, since it has no `universe.json`. The failures include:
  - the 11 negative D/E values;
  - 85 companies whose Screener metrics used inputs the company file withholds as stale;
  - Basic Materials EV/EBITDA quartiles from 2 observations;
  - percentile ranks diluted by NULL rows;
  - 20 company files listing gross profit as both withheld and present.
- **Old ingest on SEC's 2026-12-15 ticker map** (code at `ad8fc3c`, cached SEC data): exit 1, `unknown ticker(s), skipped: AES`, so the refresh stops. The new ingest on the same map: AES quarantined (registry `active`) or skipped as `inactive` (committed registry), 188 processed, exit 0; database checks 13/13; export checks 47/47 against the committed baseline.
- **Database built by the old code:** fails 8 of the original 10 database checks (148 companies with proxy-statement or 8-K facts; 6 duplicate fiscal years).
- **Pipeline fixtures against the old code:** 25 of the original 37 fail. Among them:
  - a TTM accepted across a gap and across an overlap (4006 each);
  - a 2-year-old TTM used;
  - negative-equity D/E −1.2 and ROE −1.62;
  - a four-year CAGR and a two-year "YoY".

Publication path, demonstrated on the candidate (2026-12-15):
- **Database gate.** A copy of the candidate database with its market data deleted fails the market check (0 of 189 companies with a price, a price history or a sector) with exit 1.
- **Export gate, local.** The synthetic dataset written with `--fault market-outage` or `--fault negative-de` exits 1; the valid one exits 0.
- **Export gate, CI.** The same comparison runs in the `publish-gate` job.

The existing guard that refuses to publish when more than 10% of companies are lost is kept.

### 4.6 Cross-module integration tests

Run against the engines with App-level state wiring (no browser needed where possible):
- Portfolio holdings change → Ledger retirement uses the new return, volatility and (after E1) total.
- Ledger savings change → Portfolio contributions (after E2).
- Screener ticker → Vantage receives the company and sector (E3).
- Vantage DCF assumptions persist per company and appear in Summary and M&A reference (V10, E4).
- Settings inflation changes both Ledger and Portfolio real views.

### 4.7 Browser interaction tests

Once tooling is approved:
- Each module loads with no console errors.
- Switching tabs and modules preserves assumptions (PRODUCT_SPEC §2.9).
- Typing "331,839" in a Vantage field in US format stores 331839.
- LBO header updates with the hold slider. (Phase 3F smoke: 7-year hold relabels the header, schedule and exit year.)
- Filling MCD shows Not meaningful states and a verdict.
- Screener percentage filter "15" filters at 0.15.
- Deeper-explanation panels open with keyboard.
- Every range input has an accessible name.

---

### 4.8 Accounting Lab engine (Phases 5A and 5B)

**Status: implemented in Phase 5A, extended in Phase 5B.** `npm run verify:accounting` (`scripts/verify-accounting.ts`, 388 assertions, minimum 388; 249 after 5A) runs in the `verify` job. It covers ACCOUNTING_LAB_SPEC §8 for the engine; the browser tests listed there wait for the screen. Phase 5B changed some 5A inputs and expected values under the approved decisions (ACCOUNTING_LAB_SPEC §11.2); each change keeps the 5A value in a comment beside its new derivation, and no check was removed (the 5A warning checks became rejection checks with the boundary case accepted).

| Layer | What it checks |
|---|---|
| Unit (formulas) | Integer cents, half-away-from-zero rounding, rates in parts per million, exact BigInt products, straight-line depreciation, tax rounding once per period |
| Per-transaction | Each ACCOUNTING_LAB_SPEC §5 example covered by the foundational set gives exactly its stated statement changes, with tax off and, for 5.4 and 5.6, tax on |
| Reconciliation | A 15-transaction year hand-calculated in the test (full income statement, balance sheet, both cash flow methods, trial balance, retained earnings, noncash disclosure), tax on and off; every invariant after every step |
| Property | 300 seeded sequences × 30 transactions, 10% injected invalid; an independent oracle written from §5 predicts 22 figures after every accepted step; every invalid transaction rejected with the state unchanged |
| Edge cases | Opening-balance validation; zero amounts; negative cash, equity, receivables and inventory (accepted with warnings); tax on with a loss; rejection codes for every structural rule; overflow |
| Replay | Determinism, JSON round trip, every prefix equals the recorded state, rejected steps, edits, reordering, deletion |
| Tamper | A report with one figure altered fails the intended invariant (16 cases, including tampered records and subtotals), so the checker is not tautological |
| Source | The engine imports no React, DOM, storage, clock or randomness, and has no floating-point tolerance |
| Linked mechanics (5B, section O) | Hand-calculated benchmarks for depreciation linked to assets (cumulative rounding, end of life, period limit, opening assets), current and noncurrent debt, interest accrual and payment with its disclosed basis, prepaid recognition, dividend declaration and payment with the disclosure, tax payment and the recoverable excess, opening positions with records and explicit equity adjustments, raw-entry restrictions; a 16-transaction integrated year; replay of every prefix rebuilds state and records |
| Property (5B) | The oracle covers all 19 transaction kinds, the records and every available-balance rule; every fifth sequence starts from an opening position with records; each sequence is replayed and must rebuild the identical final state; all 15 rejection rules must occur |

Failure detection was demonstrated by six engine mutations in Phase 5A and twelve more in Phase 5B, in a working copy (ACCOUNTING_LAB_SPEC §10.8, §11.10): each made the suite exit 1 or 2.

### 4.9 Accounting Lab interface (Phase 5C)

**Status: implemented in Phase 5C.** `npm run verify:accounting-lab` (`scripts/verify-accounting-lab.ts`, 204 assertions, minimum 204) runs in the `verify` job. It is bundled with React external (as `verify:learn`) so it can render the screen with `react-dom/server`, and installs an in-memory `localStorage` (`scripts/verify/fake-storage.ts`) so the real persistence path is exercised. Randomness is seeded (`mulberry32`). Coverage is listed in ACCOUNTING_LAB_SPEC §12.5: interface state, transaction submission and rejection, linked records, persistence and revival of corrupted data, undo, redo and reset, saved scenarios, statement consistency with the engine, rendered markup, and source checks that components do not compute statement figures. Five mutations of the Lab layer each made it fail.

Browser testing: `scripts/browser-accounting-lab.mjs` (35 checks in 5C) drives the real screen in Chrome with `puppeteer-core` through a multi-transaction year (debt, equipment, depreciation, prepaid, inventory, credit sales, collections, interest, reclassification, repayment, dividends, tax), refusal, undo and redo, persistence, scenarios, the sample business, a manual entry, keyboard tab navigation and phone width.

**Phase 5D:** 241 assertions (minimum 241) adding explanations and experiments (ACCOUNTING_LAB_SPEC §13.4); the browser script has 72 checks and runs in CI.

### 4.10 Accounting Lab expansion (Phase 5E.1, proposed)

Phases 5E.2 and 5E.3 are implemented (§4.11, §4.12), and the D14 hierarchy pass (§4.13); later phases are not. Verification requirements for the proposed phases 5E.2 onward (independent oracle per new kind, hand benchmarks, mutation checks, a migration corpus for stored shapes, browser checks in CI, a Codification check per GAAP rule) are in [ACCOUNTING_LAB_ROADMAP.md](../product/ACCOUNTING_LAB_ROADMAP.md) §3, with phase-specific criteria in §2 and analysis tests in ACCOUNTING_LAB_ANALYSIS_SPEC §5. Phase 5E.1 changed documentation only.

### 4.11 Accounting Lab Phase 5E.2 (persistence v2, line-level cash flows, Tier 1)

**Status: implemented.** Coverage and results are in ACCOUNTING_LAB_SPEC §15.9; the rules followed are ACCOUNTING_LAB_ROADMAP §3. No check was removed or weakened. Where an expected value changed because the chart grew (12 → 15 invariants, 18 → 32 form options, 11 → 15 Concepts entries, five → seven experiments), the old value stays in a "5E.2:" comment beside the new one.

| Suite | 5D | 5E.2 | Added |
|---|---|---|---|
| `verify:accounting` | 388 | 476 | Pre-5E.2 fingerprint over 5,596 states (end of G); P: classification tags cannot move cash or bypass a check; Q: independent oracle over 300 seeded sequences × 30 transactions including all Tier 1 kinds and Tier 1 openings (seed 5202; 901 injected invalid transactions all rejected); R: hand benchmarks for ACCOUNTS_SPEC §§4.1–4.5 and the D8 cases, disposals and treasury reissues, tamper checks for the new invariants |
| `verify:accounting-lab` | 241 | 307 | v1 corpus fingerprint (G); a 17-transaction Tier 1 fixture on the taxed sample business; Q: schema 2 storage and migration, failing writes, quarantine, paused saving, scenario migration, and a 900-case migration corpus of corrupted schema 1 payloads; R: templates, Tier 1 forms, records and statements, replacement confirmation, the two experiments |
| `verify:learn` | 464 | 484 | The four new Concepts entries held to the content rules |
| `browser:accounting-lab` | 72 checks | 104 checks | Migration from a real schema 1 key, an unreadable copy set aside, confirmation for samples, templates and scenarios, template assumptions, nine Tier 1 forms on a template (hand-derived in ACCOUNTING_LAB_SPEC §15.8), the records tab, both new experiments |

**Regression equivalence.** Two SHA-256 fingerprints of a canonical projection of every pre-5E.2 report field (`scripts/verify/legacy-report.ts`) were pinned before any 5E.2 code and still match: the engine over 5,596 states, and the Lab over its v1 corpus.

**Mutation checks.** Thirteen deliberate faults, each in the working copy and restored with `git checkout`, each made a suite exit non-zero; they are listed in ACCOUNTING_LAB_SPEC §15.9.

### 4.12 Accounting Lab Phase 5E.3 (measurement policies, single period)

**Status: implemented.** Coverage and results are in ACCOUNTING_LAB_SPEC §16.9; the rules followed are ACCOUNTING_LAB_ROADMAP §3. No check was removed or weakened. Where an expected value changed because the chart grew (15 → 18 invariants, 33 → 40 kinds, 32 → 39 form options in 9 → 10 groups, 15 → 19 Concepts entries, storage schema 2 → 3), the old value stays in a "5E.3:" comment beside the new one.

| Suite | 5E.2 | 5E.3 | Added |
|---|---|---|---|
| `verify:accounting` | 476 | 609 | S: independent Tier 2 oracle over 300 seeded sequences × 30 transactions under all three cost flows, from plain and Tier 2 openings (seed 5303; 899 injected invalid transactions all rejected; every Tier 2 rejection rule exercised); T: hand benchmarks for ACCOUNTS_SPEC §§4.6–4.10, the Phase 5E.2 regression fingerprint, tamper checks for the three new invariants |
| `verify:accounting-lab` | 307 | 342 | A 19-transaction Tier 2 fixture through the forms; Lantern Books under each cost flow; S: schema 3 storage and migration, a 900-case migration corpus of corrupted schema 2 payloads, form context, the cost flow policy, records, disclosures and explanations |
| `verify:learn` | 484 | 504 | The four new Concepts entries held to the content rules |
| `browser:accounting-lab` | 104 checks | 126 checks | Migration from a real schema 2 key, the schema 3 keys, Lantern Books by the unit with a return, the cost flow change with confirmation, undo and redo, impairment and depreciation on the new basis (hand-derived in ACCOUNTING_LAB_SPEC §16.8) |

**Regression equivalence.** Three fingerprints hold. The pre-5E.2 engine fingerprint (5,596 states) and the v1 Lab corpus fingerprint still match. A new Phase 5E.2 fingerprint (`scripts/verify/tier1-fingerprint.ts`, 2,273 accepted states and 1,327 rejections over schema 2 kinds) was computed by the same file on commit 14d8039 and is reproduced byte for byte by the 5E.3 engine, after removing only the fields 5E.3 added and mapping back the one renamed label.

**Mutation checks.** Eighteen deliberate faults, each in the working copy and restored with `git checkout`, each made a suite exit non-zero; they are listed in ACCOUNTING_LAB_SPEC §16.9.

### 4.13 Accounting Lab D14 hierarchy pass

**Status: implemented.** `verify:accounting-lab` 343 (was 342) and `browser:accounting-lab` 157 checks (was 126), listed in ACCOUNTING_LAB_SPEC §17.7. The browser script now covers discoverability of every area and kind, keyboard use of the area buttons, recording and the labelled effect, validation alerts, access to all statements and detail tabs, reading order at wide and 390px widths, and no sideways scroll or clipped opening-editor fields at 1280×800 and 390. No engine or oracle test changed.

**Corrective pass.** `verify:accounting-lab` 345 and `browser:accounting-lab` 196 checks (ACCOUNTING_LAB_SPEC §18.7). The browser suite now also exercises MonteVue (the retirement simulator opening must not resize the correlation matrix, frontier, fan chart or risk card) and was shown to fail against the old layout rules.

### 4.14 Accounting Lab Phase 5E.4A (accounting experiments)

**Status: implemented.** `verify:accounting-lab` 417 (was 345; section T, 72 assertions) and `browser:accounting-lab` 220 checks (was 196), listed in ACCOUNTING_LAB_SPEC §19.6. Every experiment has hand-derived figures at its defaults and at two or more other settings (§19.3). The rules of ANALYSIS_SPEC §2.3 are tested directly: a property test runs 400 seeded previews, baseline changes and Apply decisions against a deep-frozen session and frozen scenarios and asserts nothing changed; Apply is refused for stale, invalid, refused, unchanged and comparison-only candidates; Apply is one undo step, and every applicable variant entered through the ordinary forms gives the identical report. The browser suite drives the slider by keyboard, the number fields, an invalid value with the last valid preview, Reset, the baseline choice, Apply with Undo and Redo, Cancel, Close, persistence through a reload and the 390px width. Ten mutation checks are listed in §19.6; one survived at first and gained an assertion. No engine or oracle test changed; 5D walk-through checks were adapted only to reach the walk-throughs through the workspace.

### 4.15 Accounting Lab Phase 5E.4B (financial analysis)

**Status: implemented.** `verify:accounting-lab` 483 (was 417; section U, 66 assertions) and `browser:accounting-lab` 234 checks (was 220), listed in ACCOUNTING_LAB_SPEC §20.10. Independent benchmarks: a hand-derived business of eleven transactions with every ratio, money measure, bridge and attribution worked out (§20.3), and the ANALYSIS_SPEC §3.4 decomposition example. Property tests (seeds 5406 and 5407): attribution closure for 21 figures, decomposition closure, bridge reconciliation against the statements, and 300 seeded analyses over deep-frozen session, scenarios and experiment choices that must leave them unchanged. Interpretation rules are tested both ways (firing and not firing), for traceability of every amount, for the four kinds of statement, and against the banned-word list. Nine targeted mutations, all caught.

### 4.16 Economics Playground Phase 6A

**Status: implemented.** `verify:economics` (95 assertions, minimum 95) and `browser:economics` (62 checks), both in CI. Expected figures are worked out by a different route from the engine (repeated multiplication instead of `Math.pow`, logarithms, closed forms solved by hand; ECONOMICS_SPEC §4).

- **A Units, validation, determinism:** bp conversion both ways and with sign; refusal of missing, NaN, infinite, out-of-bounds and fractional-year values in words, naming the bounds in the unit typed; no calculation on invalid inputs; byte-identical repeat results; presentation rounding only at the end, no "−0".
- **B Interest rates:** the brief's example (+25 bp on $600M = $1.5M); the defaults by hand; zero and full floating exposure; 0% and 50% pass-through; a cut; no debt (average cost not defined); a negative benchmark and contractual rate flagged; 500 seeded profiles (seed 6101): change = per-bp exposure × shock, additivity of shocks, fixed interest constant, monotone in floating share, all finite; the chart curve; $ millions converted once.
- **C Inflation:** defaults to the cent; exact real return (not 1%); reuse of `realReturn` from the retirement engine (source check that the formula is not duplicated); cash purchasing power; zero inflation; deflation; return equal to inflation; zero years; zero amount; 400 seeded cases (seed 6102) for the Fisher relation and the yearly path at the extremes.
- **D Supply and demand:** base, shifted, both-shifted and steeper-slope equilibria; shortage and surplus; the domain; both no-equilibrium cases reported without inventing one, and the zero-price and zero-quantity boundaries; movement along the curves versus a shift; 600 seeded markets (seed 6103): market clearing, shortage below and surplus above, comparative statics, domain and finiteness; slope 0 refused.
- **E Elasticity and pricing:** the defaults; operating profit only when modeled; E = −1 (revenue unchanged), −3 (profit falls too), −0.5, 0; price below cost; price floor at −50% and refusal of −100%; positive E refused; 500 seeded cases (seed 6104): quantity change, point elasticity measured from the curve equals E, the revenue rule, finiteness.
- **F Catalogue and readings:** categories and experiments; strict reviver (drops, never clamps); JSON round trip; readings at the defaults; the three distinctions in the readings; banned words over 3,000+ texts; no NaN or Infinity in text; assumptions named as assumptions; engine imports nothing but the retirement helpers, and no storage, network or React.
- **G Rendered module:** server-rendered tabs, sliders with value text and typed fields, chart text alternative, closed disclosures, all four experiments, the no-equilibrium state, operating profit "Not modeled".
- **Browser (`scripts/browser-economics.mjs`):** opening from the landing page and the sidebar; category tabs by arrow keys, Home and roving tab index; sliders by keyboard; typed fields; an out-of-bounds entry refused with the bounds and the value still used; the no-equilibrium state; the chart, figures, reading and results keeping their heights while the price moves (space is reserved for wording and font differences between systems, found when CI fonts wrapped a line differently); labels and help on every input; chart text alternative and 12px tick labels; disclosures by keyboard; each experiment's figures against the hand calculations; persistence per experiment after a reload, and a stored invalid value dropped not clamped; one column at 1000px; no sideways scroll at 390px for all four; no external requests; no console errors.
- **Mutations:** removing pass-through from the rate change, removing it from the per-bp figure, accepting a non-interior equilibrium, a perturbed demand curve, and simple instead of compound deflating were all caught. Clamping the intersection quantity at zero survives because it is equivalent: such a market is already reported as no trade.

### 4.17 Economic transmission, first integrations (Phase 6B)

**Status: implemented.**
- `verify:economics`: 143 assertions, minimum 143; 48 are new in sections H–K.
- `browser:economics`: 102 checks; 40 are new (20 of them added by the numeric input correction below).
- Both run in CI. The hand figures are in ECONOMICS_SPEC §8.2–8.3.

**H Vantage**
- Hand benchmark: 600 debt, 40% floating, +250 bp, 50% pass-through gives +3.0 a year and 0.012 per bp.
- Shocks: negative, zero, 0% and 100% floating, partial and zero pass-through.
- Exposure is never inferred: defaults and the reviver leave it empty, for any company name, debt size or sector.
- Missing data:
  - Missing debt gives a hypothetical balance, with the company's data untouched.
  - A hypothetical balance chosen over reported debt is listed as assumed.
  - Missing interest expense still shows the change, with no invented scenario figure.
- Provenance: an edited figure is "entered", not reported.
- Earnings: shown only with a tax rate and compatible periods.
- Banks, insurers and brokers are excluded.
- Unit consistency: every money figure × 1000 gives every output × 1000.
- No baseline mutation: deep-frozen inputs.
- Company isolation: AAA's assumptions are never applied to BBB.
- 500 seeded cases (seed 6201): linearity, sign, bound.
- The five-part report; invalid assumptions asked for again.

**I M&A**
- Hand benchmark at the defaults: financing cost, EPS, accretion and the reconciliation line by line.
- A zero shock gives output identical to `runMna` on the original deal.
- Shocks: negative, with partial pass-through to debt and full to cash.
- Edge cases:
  - A negative rate is not modeled.
  - Zero debt.
  - Non-positive acquirer EPS: accretion null, never 0.
  - An invalid mix.
  - Invalid pass-through.
- The deep-frozen deal is unchanged.
- 500 seeded deals (seed 6202): the EPS change equals the engine difference; shares and offer value never move.
- The report holds offer, mix, synergies and tax.
- A verdict flip is described as arithmetic, not value.

**J Architecture**
- Only Vantage and M&A are wired; the other modules are untouched.
- No global shock (each module gets only its own assumptions).
- Stored round trip; corrupt values dropped.
- Clear all data and the unit conversion.
- Reset on company change.
- The adapters write nothing.

**K Rendered**
- Closed by default in both modules.
- "Not calculated yet" without exposure.
- The prominent result, exposure bar and hypothetical labels.
- The M&A markup above the new row is identical with and without it.
- The opened M&A panel at the defaults.
- No judging words or non-numbers.

**Browser**
- Vantage with AAPL:
  - Closed inside the Leverage card.
  - Enter opens it with no other Health card resizing.
  - "Not calculated yet" until exposure is typed.
  - Reported debt with its balance date.
  - The slider by keyboard.
  - The result equals reported debt × 30% × 1 point.
  - Withheld interest stated.
  - Bar text alternative.
  - A hypothetical balance leaves the stored company untouched.
  - Assumptions stored with the company key.
  - No sideways scroll at 390px.
  - Loading MSFT clears Apple's exposure.
  - Escape closes the panel and returns focus.
- M&A:
  - Closed, in its own row.
  - Opening it resizes no card. The deal and result row is now content-sized; before, it stretched to fill the window, so anything below would have shrunk it.
  - The defaults' accretion and EPS, and the reconciliation.
  - 0 bp equals the deal.
  - The stored deal is unchanged.
  - 390px.

**Numeric input correction (CI run 50199449132).** Two Vantage checks showed “$0.0B a year” in CI and passed locally.
- **Cause:** `NumericInput` and the Vantage sidebar selected the field's text one animation frame after focus. A frame landing after the first keystroke selected what had just been typed, so the next key replaced it, and “100” was stored as 0. Not a calculation fault. It affected every numeric field, not only the new ones, and could also lose a fast user's keystrokes.
- **Correction:** the edit text is written and selected inside the focus event (`src/components/selectOnFocus.ts`); the focusing click's mouse-up is cancelled so it cannot drop the selection.
- **A second race found by the same work:** before the filing had loaded, the experiment called filed figures “not matched to a filing”. It now says it is reading the filing and labels nothing until it has.
- **Browser checks:** typing with animation frames held, so the failing order is exact rather than left to timing; clearing, replacing, rapid and mid-text editing; explicit 0 against empty and incomplete entries; click-to-replace; the loading state with the filing request held open. The Vantage result is also compared with the figure computed from the filing file.

**Mutations.** Ten deliberate faults were each injected in the working copy, run, and restored; every one made `verify:economics` exit 1:
- Pass-through ignored.
- The change applied to all debt.
- Tax shield ignored.
- The period check removed.
- A missing floating share tolerated.
- Financial companies not excluded.
- The cash leg left out of the reconciliation.
- Synergies silently changed in the scenario.
- Undefined accretion treated as zero.
- The reviver clamping instead of dropping.

### 4.18 Shared numeric input reliability (Phase 6C.2A.1, audit X-01)

**Status: implemented.** The contract is CALCULATION_SPEC §8.1.1.

| Suite | Before | Now | New |
|---|---|---|---|
| `verify:inputs` | 176 | 200 (minimum 200) | Section X: the contract keystroke by keystroke |
| `browser:inputs` | — | 135 (minimum 135) | The contract in every module, in Chrome, in CI |
| `browser:economics` | 102 | 103 | See "Existing checks" |
| `browser:accounting-lab` | 234 | 234 | See "Existing checks" |

**Consumers of the shared control.** All had the defect.

| Module | Fields | Exercised in `browser:inputs` |
|---|---|---|
| M&A | Offer, three rates, synergies, both companies' figures; two pass-through fields and the shock in the rate experiment | Offer (in depth), rate on debt, synergies, target shares |
| Vantage | The sidebar's 18 company figures; two DCF overrides; LBO entry EBITDA; five rate experiment fields | Revenue, interest expense, both DCF overrides, entry EBITDA, floating share, shock |
| MonteVue | Holding amounts; the retirement plan's six fields | A holding, spending, years to retire |
| Ledger | Every income and spending line, cash on hand, the plan's amounts | An income line, cash on hand |
| Screener | Minimum and maximum of every limit | A margin floor |
| Accounting Lab | Transaction amounts, manual entry lines, opening balances and records, tax rate, experiment assumptions | An amount, units returned, a balance, the tax rate, an assumption |
| Economics | Every assumption | Price |
| Settings (supplement) | Expected return and volatility of all 13 assets | S&P 500 return and volatility (in depth), a Nasdaq return, Cash volatility |

**What `browser:inputs` covers**
- The audit's example, with the deal result and a reload compared before and after.
- The stored value after each keystroke: invalid characters after a valid prefix, partial decimals, groups and negatives, correcting in place.
- Pasting, replacing a selection, rapid typing, repeated replacement, and the number of storage writes.
- Enter, Escape and leaving; required and optional empty fields; an explicit zero; parentheses, currency and percentages; the European format.
- A module that closes or a page that reloads with a draft open.
- A company that arrives during an edit, with the file request held open so the order is exact. This includes a draft equal to the arriving value.
- No timing delays: every wait is for a state.

**The tests detect the defect.** Run against the build of `ff244c9`, `browser:inputs` fails in every module that uses the control (82 of 129 checks when it had 134; some groups stop early there). Three faults injected into copies of `resolveEdit` each made `verify:inputs` exit 1: keeping the last valid prefix, re-reading unchanged text, and treating a partial entry as empty. One generated check compares 44,440 short entries with the rule.

**Existing checks.** Three encoded X-01 itself and could not hold with the correction. They now state the corrected value just as exactly:
- `browser:economics`: 250 typed over 45 left 25; now 45.
- `browser:accounting-lab`: 99% typed over 0% previewed 9% and $1,545.00; now 0% and $1,500.00.
- `browser:economics`: clearing 30% and leaving "-" left the field empty; now 30%. The original assertion is kept as a second check, with the clearing finished first.

One more (an incomplete "." after clearing) keeps its assertion and now finishes the clearing first. `fillTicker` in `browser:economics` now waits for the ticker field, which appears once the company list has loaded; without that, the suite stopped when three browsers ran at once.

**Supplement: Settings asset return and volatility.** `verify:inputs` 226 (was 200; section S) and `browser:inputs` 203 (was 135; four groups). Both minimums were raised to match. No existing check changed.
- **Covered:**
  - `1e9` and `1e` over a saved 8%, and other unreadable entries.
  - Both limits of each range and values just outside them; an explicit zero.
  - Clearing, against clearing and then leaving something unfinished.
  - Escape, Enter, leaving, a reload during an edit, pasting, rapid replacement and the European format.
  - Row reset during an edit, clicked with the mouse, and the full reset.
- **Downstream:** all the text and chart lines of MonteVue and the text of the Ledger are compared before and after a refused entry. A valid 9% must change them. Section S compares the simulation, risk metrics and retirement projection in the same way.
- **Detects the defect:** on the build of `d6c4a41`, 50 of the 203 browser checks fail.

### 4.19 Interpretation corrections (Phase 6C.2A.2)

**Status: implemented.** Audit V-01, V-02, V-04, V-05, V-08, E-01, A-01 and the Settings reset.

| Suite | Before | Now | New |
|---|---|---|---|
| `verify:ratios` | 150 | 208 | Section W: each audit example; positive, zero, negative and missing inputs |
| `verify:universe` | 57 | 74 | Section I: all 189 companies through the ratio, DuPont, reconciliation and panel text |
| `verify:inputs` | 226 | 233 | Section R: what Reset clears and keeps |
| `verify:economics` | 143 | 151 | 49 cases: seven price changes at seven elasticities |
| `verify:accounting-lab` | 483 | 493 | Kinds of reconciling item, the main driver rule, offsets, exact closure |
| `verify:learn` | 504 | 511 | Health, Summary and panel text agree |
| `browser:inputs` | 203 | 216 | Reset in the page; KMI, SO, BA, GILD and CME |
| `browser:economics` | 103 | 105 | +50% at −1.2 and −20% at −0.5 |
| `browser:accounting-lab` | 234 | 236 | The Lantern Books disposal |

Every minimum in the `verify:*` suites and `browser:inputs` equals the count now.

- **Figures are fixed.** Section I holds a digest of every ratio and DuPont figure of the 189 companies, taken from the source before this phase.
- **The tests detect the defects.** Each new group failed before its correction. Against the build of `04e2721`, the browser suites fail 9, 2 and 2 checks, all of them new.
- **Mutation checks.** 22 faults in copies of the source, all caught. They include naming noncontrolling interests as the cause, ignoring filed dates, praising a multiplier, comparing percentages again, a main driver at exactly half, and a reset that clears the display.

### 4.20 Ledger and Vantage controls (Phase 6C.2A.3)

**Status: implemented.** Audit L-01, L-02, L-03 and V-06, and the source of the V-02 debt share.

| Suite | Before | Now | New |
|---|---|---|---|
| `verify:math` | 125 | 141 | Section K: what-if amounts worked by hand, order, zeros, several lines at once, the saved month unchanged |
| `verify:ratios` | 208 | 214 | Section W: the debt share follows the debt figure, not the multiplier |
| `verify:scenarios` | 89 | 92 | Section U: one shared presentation, no cut-off on the funded share |
| `browser:controls` | — | 105 (minimum 105) | Both modules' controls in Chrome, in CI |

**What `browser:controls` covers**
- Ledger: 0, 25, 50, 75, 100 and 150% by keyboard; mouse drag to 0% and back; repeated moves; three lines at once across two categories; edits to saved figures during a what-if; months with other lines, zeros or nothing; both directions; reload; reset.
- Isolation: storage writes are counted. A what-if writes neither the budget nor the retirement plan.
- Funded share: six plans, one in every band either module used to have.
- Ticker: mouse, keyboard, button, paste, lower case, five fast searches, corrections, the Screener handover.
- Request order: company files are held open and answered in a chosen order, newest first, oldest first or as a failure. No timing delays.
- 375 × 812.

**The tests detect the defects.** On the build of `cc99fbe`, the groups for all four findings fail with the audit's own figures: $225 at 50%, no slider at 0%, April at $1,988, `DUKGILD`, and 84% in two colours.

**Mutation checks.** 24 faults in copies of the source, all caught. They include scaling twice, compounding, saving a what-if, a debt share taken from liabilities, selecting only when the company arrives, and accepting an older answer.

### 4.21 M&A figures, target changes and tickers (Phase 6C.2A.4)

**Status: implemented.** Audit M-01 to M-04, the EPS of 0 for an invalid share count, and the M&A ticker fields.

| Suite | Checks | What it covers |
|---|---|---|
| `verify:mna` | 111 (minimum 111) | Premium and discount; EPS, P/E and accretion states; breakeven; target changes; the rate experiment; wording |
| `browser:mna` | 152 (minimum 152) | The same rules on the page, in CI |

**How `verify:mna` avoids repeating the engine**
- Finite breakevens are worked by hand: all stock $20, all cash $133.33, all debt $44.44, mixed $31.50, and a target loss covered by synergies $40.
- 4,000 seeded deals: the engine is run at, just below and just above every finite breakeven. Where none exists, it is run across a range of prices to confirm the stated direction.
- 1,979 seeded profitable deals give a digest of every figure, verdict and warning equal to the one taken from the engine of `5fd5dc8`.

**What `browser:mna` covers**
- Premium, discount, equal, missing, zero and refused negative prices; losses and zeros; share counts of 0 and missing.
- Each ticker field on its own and both at once, including two companies handed over in the same instant. Company files are held open and answered in a chosen order. No timing delays.
- Replacing the target from Vantage, a ticker and a saved company, with and without a price; edits made while it loads.
- Sliders to every end with the breakeven by hand; the rate experiment; reload, blank and damaged stored deals; 375 × 812.

**The tests detect the defects.** On the build of `5fd5dc8`, 80 browser checks fail (the count includes the minimum-count check), with the audit's own figures: −4.2×, −$94.49, "-95.0% premium", and the $25 offer kept for a $230 target. Before the engine changed, 64 of the 82 calculation checks that could run failed.

**Mutation checks.** 34 faults in copies of the source, all caught. A 35th survived and showed that one layout rule was redundant; the rule was removed.

## 5. Test catalogue for confirmed findings

Each test must fail on the current code and pass after the fix. "Fixture" means a synthetic `CompanyInput` or holdings object in the test.

### Data

| ID | Finding | Test |
|---|---|---|
| T-D1 | D1 stale TTM | **Implemented (Phase 3B):** export rule A and rule R (§4.5) over the 111 stale inputs, including the audit's 47 |
| T-D2 | D2 price age | **Implemented (Phase 3C, `verify:inputs` D):** with `asOf` = 2026-12-07 and a fixed "today" of 2026-12-20, age is 13 days and stale. Also tested: 7 against 8 days, future, missing and malformed dates, year, leap-day and daylight-saving boundaries, the reader's time zone (New York against Tokyo), and both dataset shapes |
| T-D3 | D3 CAGR gap | **Implemented (Phase 3B), revised:** with the fiscal year three years before the latest missing, `cagr_3y` is NULL, and YoY across a missing year is NULL (`ingest/test_pipeline.py`). The original wording (FY2025, FY2024, FY2022 → NULL) was changed: FY2025 against FY2022 is a correct three-year CAGR; the intermediate year is not needed (CALCULATION_SPEC §9.4) |
| T-D5 | Bank suppression | **Implemented (Phase 3D, `verify:ratios` F):** a bank SIC fixture and the committed JPM file: the eight listed ratios Not meaningful with the reason (even where not filed), the rest unrated; insurer (6324) and broker rules; 20 SIC codes classified |

### Vantage

| ID | Finding | Test |
|---|---|---|
| T-V1 | Number parser | **Implemented (Phase 3C, `verify:inputs` P and E):** the §8.1 table in both formats, currency and signs, 18 malformed inputs, partial entries, empty against 0, field rules, percentage round trips |
| T-V2 | Negative-equity ratios | **Implemented (Phase 3D, `verify:ratios` Q):** MCD-shaped fixture (equity −2.5, debt 40, NI 8.2): ROE, D/E, equity multiplier, P/B Not meaningful; ROA, D/A, coverage rated; equity 0; positive equity unchanged |
| T-V3 | Validation severity | **Implemented (Phase 3D, `verify:ratios` R):** one `info` issue, no `error`, enough rated metrics for a verdict; equity +10 with TL > TA keeps the `identity` error; figures never altered |
| T-V4 | Cash conversion | **Implemented (Phase 3D, C):** NI −5, OCF −10: Not meaningful, not rated; NI 0 Not defined; profit with negative OCF rated weak |
| T-V5 | Interest coverage | **Implemented (Phase 3D, I):** Interest −1: Not meaningful (net interest income); interest 0 with debt 0 or blank: "No interest expense", unrated; interest 0 with debt 50: Not meaningful; blank: Not available |
| T-V6 | ROIC tax rate | **Implemented (Phase 3D, O):** t = 1.2, negative t, pre-tax ≤ 0 and invested capital ≤ 0: Not meaningful; interest blank: Not available; approximation disclosed |
| T-V7 | DCF methodology | **Implemented (Phase 3E, `verify:dcf` A–D):** independent reference valuation; sample FCFF 111.16; FCFF − after-tax interest = OCF − capex; zero-debt company: FCFF = OCF − capex; missing interest with debt Not available; derived, user and invalid tax rates; negative base Not meaningful; normalised base |
| T-V8 | Terminal value | **Implemented (Phase 3E, E):** r = g, r < g, float-noise equality and r − g = 1e-12 Not defined; 1-point spread computed and disclosed; grid at slider extremes: 9 Not defined, 16 finite cells |
| T-V9 | Verdict band | **Implemented (Phase 3E, G):** ±15% inclusive at both edges, through `classify` and through the engine; grid and headline share it |
| T-V10 | Summary consistency | **Implemented (Phase 3E, I):** both tabs call `valueCompany` on the same persisted state (source checks), no hidden defaults in Summary, saved assumptions revived unchanged; browser smoke: three slider changes moved both tabs to the same $355.88 |
| T-V11 | LBO EBITDA | **Implemented (Phase 3F, `verify:lbo` B):** OI 10 + D&A 3 → 13; OI −5 + D&A 2 → Not meaningful with no figures; missing D&A → Not available naming the field; typed EBITDA labelled the user's. Spec: OI 10, D&A 3: entry EBITDA 13; OI −5, D&A 2: LBO Not meaningful |
| T-V12 | LBO excess cash | **Implemented (Phase 3F, D):** 1×, 20%, 7 years: cumulative cash after interest 839.58, exit cash 739.58 = that − 100 repaid, exit equity 3606.12; the schedule reconciles every year of a 288-deal grid. Spec: Leverage 1×, growth 20%, 7 years: exit equity includes accumulated cash, equal to cumulative cash after interest minus the 100 of debt repaid (computed independently in the test) |
| T-V12b | LBO shortfall | **Implemented (Phase 3F, E):** 7× at 14%: year-1 cash −38.6 shown unfunded, infeasible, no returns; a 2× revolver funds it (exit debt 896.26); a 0.5× revolver is drawn to its limit, then unfunded. Spec: Negative cash flow year: debt (or cash) moves per the approved method; no cash disappears |
| T-V13 | LBO attribution | **Implemented (Phase 3F, H):** growth + multiple change + net debt reduction − fees = gain within 1e-9 on every feasible grid deal. Spec: Over a grid of inputs, EBITDA growth + multiple change + net debt reduction − fees = gain within 1e-9 |
| T-V14 | LBO wipeout | **Implemented (Phase 3F, F–G):** exit EV 400 vs debt 594: MOIC 0, −100%, wiped-out state, residual −194.02 shown; sponsor equity 0 or −80 → Not defined. Spec: Exit EV below debt: MOIC 0, IRR −1, wiped-out state; entry equity ≤ 0: Not defined |
| T-V15 | LBO label | **Implemented (Phase 3F, L and browser smoke):** label built from the holding period; no "5-YEAR" text. Spec: Hold 7 years: header text "7-year IRR" |
| T-V16 | Units | **Implemented (Phase 3C, `verify:inputs` F):** formatter output per unit, format and currency, plus a source scan that fails on any hard-coded "$" or "B" money text in Valuation, LBO, Summary, M&A and the ticker panel (35 such places before Phase 3C, 0 after) |

### Portfolio

| ID | Finding | Test |
|---|---|---|
| T-M1 | Return definition | **Implemented (Phase 3G, `verify:portfolio` A):** 100,000 seeded one-year paths: mean simple return 7% within 4 SE (0.21 points), and distinguishable from the old 7.25%; also −10%/30%. Spec: Normal draws, seeded, 200,000 one-year paths of one asset: mean simple return within 0.1 percentage points of the input (after approved definition) |
| T-M2 | Fat-tail bias | **Closed (Phase 3G):** the Student-t draws were retired (no finite mean, CALCULATION_SPEC §2.4); the four saved settings give bit-identical results (`verify:portfolio` L, `verify:math` F). Spec: Record realised mean simple return at each tail setting (seeded). Informational until a policy is approved; then assert the policy |
| T-M3 | Rebalancing | **Implemented (Phase 3G, E–F):** simulated one-year sd within 0.001 of the panel's exact 10.156% for 60/40; mean within 4 SE; deterministic rebalanced vs buy-and-hold values exact. Spec: Rebalanced mode: simulated one-year portfolio volatility within tolerance of `computeRiskProfile` volatility |
| T-M4 | Drawdown label | **Implemented (Phase 3G, G and M):** "Median year-end drawdown" with the intra-year caveat; the initial value is a peak. Spec: Output field name and label are "year-end drawdown" |
| T-M5 | Percentile labels | **Implemented (Phase 3G, M):** no "worst case" or "best case"; "5th percentile", "95th percentile", "1 in 20 paths ended below/above". Spec: No output label contains "worst" or "best" |
| T-M6 | Real loss probability | **Implemented (Phase 3H, `verify:scenarios` L):** inflation 0 gives real = nominal; at 2% the real figure matches Φ((T·ln 1.02 − T·μ)/(σ√T)) = 23.23% within 4 SE and is ≥ nominal. Nominal counted by hand in `verify:portfolio` H. Spec: With inflation 0, real and nominal loss probabilities are equal; with inflation > 0, real ≥ nominal |
| T-M7 | Seeding | **Implemented (Phase 3G, I):** bit-identical results for a seed; 10 vs 20 years share years 0–10 exactly; 2,000 vs 5,000 paths share the first paths; a new sample differs. Spec: Same seed and inputs: identical results; horizon 10 vs 11 with the same seed: years 1–10 identical |
| T-M8 | Stress scenarios | **Implemented (Phase 3H, `verify:scenarios` S):** no recovery is assumed, so "recovery months" no longer exist; every asset ends at 1 − its decline. Spec: Cash-only portfolio ends at exactly 1.00 in each scenario; no category ends above its start unless an explicit end level says so; recovery months null when the start is not regained; 2008 all-stock trough still −55% |
| T-M9 | Frontier | **Implemented (Phase 3G, J):** nothing plotted, corners and the current portfolio included, sits above the line; axis spans negative returns. Spec: No sampled portfolio, including single-asset corners, has a return above the line at its risk; axis bounds valid with a −20% return override |

### Ledger

| ID | Finding | Test |
|---|---|---|
| T-L1 | Retirement | **Implemented (Phase 3H, `verify:scenarios` T, I, P, E).** Spec: Zero volatility, real model: ending balance equals the closed-form future-value-of-annuity calculation; inflation 0: real = nominal; changing cash on hand leaves retirement unchanged; higher inflation lowers success rate (seeded) |
| T-L2 | Bands | After the approved option: essential categories below the band are not rated "good" |

### M&A

| ID | Finding | Test |
|---|---|---|
| T-A1 | Units | **Implemented (Phase 3C):** net income 132.175 in billions formats as "$132.2B" |
| T-A2 | Null cause | **Implemented (Phase 6C.2A.4, `verify:mna`):** mix summing to 90%: message names the mix; acquirer NI −1: message names negative EPS; missing NI: message names NI |
| T-A3 | Earnings change | **Implemented (Phases 4D and 6C.2A.4):** "Earnings change" value equals pro-forma NI − acquirer NI |

### Screener

| ID | Finding | Test |
|---|---|---|
| T-S1 | Negative D/E | Fixture row with negative equity: excluded by `max D/E = 1`, excluded by `min ROE = 0`, sorts last. **Pipeline part implemented (Phase 3B):** D/E and ROE are NULL for equity ≤ 0 (export rule D, SQL fixtures). **UI part implemented (Phase 3D, `verify:ratios` X):** legacy and candidate row shapes, bank and insurer rows, the committed data's 11 companies |

---

**Phase 3I additions to the pipeline fixtures (part 4):**
- registry share-class parsing and its four refusals;
- an identity conflict quarantined by `plan()`;
- eligibility (8 cases: periodic, foreign, fund, blank-check, investment vehicle, stale, none);
- `build_universe` (grouping by CIK, existing rows unchanged, a contradicted CIK sent to investigate, exclusions with reasons);
- the dated S&P snapshot;
- the tax concepts;
- the mapping registry contract (every accepted tag listed, rejected tags never accepted);
- `market.fetch` against a fake vendor (observation date, a missing cap not divided);
- SQL: a multi-class market cap withheld, the schema re-run adding `other_tickers`;
- `fetch_sec` argument handling, offline from a cache;
- the export date in UTC under a UTC+14 zone;
- C8: the registry's history columns and five refusals (unknown event, no date, no evidence, a non-accession, an inactive company); `history_verdict` accepting a confirmed spin-off and refusing an accession never filed, the wrong form, a date that is not the earliest cited filing's, no own report since the event, a filed report with no facts (`truncated_history`), and missing core statements; the same company without an event held back as a new registrant; `build_universe --history-events` merging by CIK and refusing an unknown or inactive company; the committed event file listing exactly the six companies, with SN absent; histories never combined (the verdict reads one CIK only).

**Stage A candidate.** Before decision C9, `validate:data` on the S&P 500 candidate exited 1. Two of the failures were defects, fixed with tests: the ROA date check and the export date's time zone. The rest came from the exporters' differing inclusion rules.

After C9 (publish with blanks): exit 0, 48 of 48 rules with the baseline comparison, on 502 companies. The self-test proves that a company with blank flows passes, and that the same company without its file, or without its Screener row, is refused.

**Final correction (C8, rule 7), rebuilt from the same caches:** the six documented companies processed, SN held back; 508 processed. Pipeline checks 13/13. The first export failed the gate's source-note rule on 64 companies: the Screener exported a withheld (`contradicted`) revenue as a substituted source with no tag. That was a bug in the export query, fixed and covered by a fixture; the rule was not changed. Re-exported: `validate:data` exit 0, 48 of 48 with the baseline. `coverage:report` reconciles 510 registry companies (508 processed + 1 quarantined + 1 inactive), 511 published securities, and 508 company files = 508 Screener rows = 508 index entries, with 0 excluded by either exporter.

A passing gate does not prove every figure is the right quantity. Rule 7 now withholds the same-filing contradictions of Q1; a subset tag with no `Revenues` beside it in the same filing would still pass.

## 6. Regression protection for existing behaviour

Existing sections A–L stay. Specific expected changes, all requiring the derivation note in rule 2:

| Section | Expected change | Trigger |
|---|---|---|
| A: "100% S&P over 10 years annualizes 6.03%" | **Changed in Phase 3G:** 5.73% simulated (seed 1, 5,000 paths); analytic 1.07·e^(−0.155²/2) − 1 = 5.7224%. Old derivation: μ = 0.07 used as the log drift with Student-t draws, median CAGR ≈ e^(0.07 − σ²/2) − 1 = 5.97%. Asserted in `verify:portfolio` A within 4 SE | CALCULATION_SPEC §2.2 approval |
| A: "LBO IRR 13.65%; 2.0× → 5.0× lifts it to 20.64%" | **Changed in Phase 3F:** 2.0× is now 15.56% (102.0 of cash after repayment is kept, not discarded); 5.0× unchanged at 20.64%. Both asserted in `verify:lbo` A against the independent model | A6 |
| A: "2008 replay −55.00% all-stocks, −39.30% default mix" | **Resolved in Phase 3H.** −39.30% is exact under buy-and-hold: every asset bottoms in the same month, so the trough is 0.5·55% + 0.2·54% + 0.2·5% + 0.1·0%. The 3G default (yearly rebalancing) rebalances at month 12 of the 17-month shock, giving 41.2419% (Python). Old derivation: the same weighted sum, printed without a rebalancing mode and next to an unsupported −23%. Ending values now equal the trough (no forced recovery to +2%). Asserted in `verify:scenarios` S | A9 |
| F: Settings knobs | **Phase 3G:** the two fat-tail ordering checks became "retired tail setting is inert" and "60/40 mean one-year return equals the weighted input within 4 SE" (count unchanged at 123). Rebalancing reaching the engine is asserted in `verify:portfolio` F; inflation reaching the engine in `verify:scenarios` L and P | A8, A10 |

The same benchmark values appear in Settings → About (`src/modules/Settings.tsx`, "Verified benchmarks"). Those strings must be updated in the same change as the test, so the app never claims a benchmark the harness no longer verifies.

---

## 7. Completion criteria per phase

A roadmap phase (REMEDIATION_PLAN §F) is complete only when:
1. Its catalogue tests (§5) pass in CI.
2. All earlier tests still pass.
3. Total check count has not decreased.
4. Any changed expected value has its derivation recorded.
5. For data phases, the pipeline validation (§4.5) passes on a full export.
