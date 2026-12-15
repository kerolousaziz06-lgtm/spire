# Spire testing strategy

**Status:** Phase 2. Describes how every financial correction in [REMEDIATION_PLAN.md](../product/REMEDIATION_PLAN.md) is verified. Nothing here is implemented yet.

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
| Pass/fail | Each check **prints** "PASS" or "FAIL". The script **never exits with a non-zero code** on a FAIL (no `process.exit`; one `throw` only for a null DuPont result). A CI step running it today would always succeed. |
| Expected "FAIL" text | Section B prints `strictCholesky=FAIL` for six portfolio sizes (n = 8..13). These are a diagnostic of the matrix **before** repair, not failures; the real assertion is that strict Cholesky failures after repair are zero. |
| CI | `.github/workflows/refresh-data.yml` runs weekly (cron) and on manual dispatch. It runs `npm run build` only. There is no workflow on push or pull request. |
| Test frameworks | None installed. `puppeteer-core` is a dev dependency (needs a separately installed Chrome to run). |
| Not covered | `retirement.ts`, frontier geometry, number parsing, `tickerFetch.ts`, `mapCompany.ts`, SQL views, Python ingest, all UI interaction, all edge cases listed in the audit. |
| Last run | Phase 1: every check passed; `tsc -b` clean. |

---

## 2. Tooling decisions

| Decision | Recommendation | Status |
|---|---|---|
| Keep the harness pattern for financial math | Yes. Add a small `check(name, condition, detail)` helper inside `verify-math.ts` that prints as today, counts failures, and exits non-zero at the end. No new dependency. | Specified |
| Split the harness into files per area | Yes, once it grows (one entry script importing `verify/portfolio.ts`, `verify/vantage.ts`, …). Same runner, same output. | Specified |
| Add a unit-test framework (e.g. Vitest) | Optional. Would be a new dependency. | **Needs approval** |
| Browser tests | Use the existing `puppeteer-core` with a Chrome provided by the CI runner, or adopt a framework such as Playwright (new dependency). | **Needs approval and investigation** (Chrome availability on the runner) |
| SQL tests | Run against the throwaway Postgres the data workflow already creates, using SQL assertion queries that fail the job. | Specified |
| Python tests | `pytest` would be a new dependency for the ingest environment. Alternative: assertions in a validation script. | **Needs approval** |

---

## 3. CI requirements

1. **Make the harness fail loudly** (REMEDIATION_PLAN Phase 1a): exit code 1 when any check fails. Relabel the section B diagnostic so its text is not "FAIL" (e.g. `strictCholesky(pre-repair)=not PD`), keeping the post-repair assertion as a real check. Confirm the total number of checks is unchanged.
2. **Add a workflow on push and pull request** that runs `npm ci`, `npx tsc -b`, `npm run verify:math`, and `npm run build`.
3. **Add `npm run verify:math` to the weekly data workflow**, after the export and before the commit step, together with the data validation in §4.5. A failure blocks the data commit.
4. Browser tests (once approved) run on pull requests only, not in the weekly data job.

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
- Accounting Lab invariants (ACCOUNTING_LAB_SPEC §8).

### 4.4 Input validation tests

Table-driven tests of the number parser (CALCULATION_SPEC §8.1) in both formats, including separators, parentheses, Unicode minus, currency symbols, empty strings and garbage. Each invalid input asserts the field keeps its previous value and an error message is produced.

### 4.5 Data pipeline validation

Run after export, before commit. Each check fails the job:

| Check | Rule |
|---|---|
| T-D1 Cross-consistency | For every ticker, each Screener metric is non-null only if the company file's underlying inputs are non-null (no stale figure used by one but blanked by the other) |
| Staleness | No TTM concept used in `company_metrics` has `as_of` more than `STALE_DAYS` behind the company reference date |
| Negative equity | No exported `debt_to_equity` or `roe` where equity ≤ 0 |
| Dates present | Every Screener row has `flows_as_of`; every company file has `meta.asOf` for each non-null input |
| Ratio sanity | Each ratio equals its numerator ÷ denominator recomputed from exported fields (within floating-point tolerance) |
| CAGR span | Every non-null `cagr_3y` spans three fiscal years within tolerance |
| Universe size | Existing check: refuse to publish if more than 10% of companies are lost (keep) |
| Sector counts | Report (not fail) sectors below the peer minimum |

Plus a fixture test of the `ttm` view with synthetic facts: four fresh quarters (included), a concept whose latest quarter is 500 days old (excluded), a missing quarter (excluded, existing guard).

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
- LBO header updates with the hold slider.
- Filling MCD shows Not meaningful states and a verdict.
- Screener percentage filter "15" filters at 0.15.
- Deeper-explanation panels open with keyboard.
- Every range input has an accessible name.

---

## 5. Test catalogue for confirmed findings

Each test must fail on the current code and pass after the fix. "Fixture" means a synthetic `CompanyInput` or holdings object in the test.

### Data

| ID | Finding | Test |
|---|---|---|
| T-D1 | D1 stale TTM | Pipeline cross-consistency (§4.5); regression list of the 47 known cases each NULL or fresh |
| T-D2 | D2 price age | With `asOf` = 2026-12-07 and a fixed test "today" of 2026-12-20, age is 13 days and the stale style applies |
| T-D3 | D3 CAGR gap | Revenue rows for FY2025, FY2024, FY2022 (FY2023 missing): `cagr_3y` is NULL |
| T-D5 | Bank suppression | Fixture with a bank SIC: current, quick, cash ratios, D/E, EV/EBITDA, gross margin, FCF margin and cash conversion are Not meaningful with the reason |

### Vantage

| ID | Finding | Test |
|---|---|---|
| T-V1 | Number parser | CALCULATION_SPEC §8.1 table, both formats, plus invalid inputs |
| T-V2 | Negative-equity ratios | MCD-shaped fixture (equity −2.5, debt 40, NI 8.2): ROE, D/E, equity multiplier, P/B Not meaningful; ROA, D/A, coverage rated |
| T-V3 | Validation severity | Same fixture: one `info` issue, no `error`, Summary verdict present. Fixture with equity +10 and TL > TA: `identity` error remains |
| T-V4 | Cash conversion | NI −5, OCF −10: Not meaningful, not rated |
| T-V5 | Interest coverage | Interest −1: Not meaningful; interest 0 with debt 0: "No interest expense", unrated; interest 0 with debt 50: Not meaningful |
| T-V6 | ROIC tax rate | Inputs giving t = 1.2: ROIC Not meaningful |
| T-V7 | DCF methodology | Hand-computed FCFF case (after approval); zero-debt company: FCFF = OCF − capex; negative base: Not meaningful |
| T-V8 | Terminal value | r = g, r < g, r − g = 1e-12: Not defined (or the approved minimum-spread rule); sensitivity grid at slider extremes contains only finite values or n/a |
| T-V9 | Verdict band | One constant drives hero verdict and grid colour for a value at exactly the band edge |
| T-V10 | Summary consistency | Changing Valuation assumptions changes the Summary's DCF value identically |
| T-V11 | LBO EBITDA | OI 10, D&A 3: entry EBITDA 13; OI −5, D&A 2: LBO Not meaningful |
| T-V12 | LBO excess cash | Leverage 1×, growth 20%, 7 years: exit equity includes accumulated cash, equal to cumulative cash after interest minus the 100 of debt repaid (computed independently in the test) |
| T-V12b | LBO shortfall | Negative cash flow year: debt (or cash) moves per the approved method; no cash disappears |
| T-V13 | LBO attribution | Over a grid of inputs, EBITDA growth + multiple change + net debt reduction − fees = gain within 1e-9 |
| T-V14 | LBO wipeout | Exit EV below debt: MOIC 0, IRR −1, wiped-out state; entry equity ≤ 0: Not defined |
| T-V15 | LBO label | Hold 7 years: header text "7-year IRR" |
| T-V16 | Units | Every money string produced in Valuation, LBO, Summary and M&A includes the configured unit suffix and currency |

### Portfolio

| ID | Finding | Test |
|---|---|---|
| T-M1 | Return definition | Normal draws, seeded, 200,000 one-year paths of one asset: mean simple return within 0.1 percentage points of the input (after approved definition) |
| T-M2 | Fat-tail bias | Record realised mean simple return at each tail setting (seeded). Informational until a policy is approved; then assert the policy |
| T-M3 | Rebalancing | Rebalanced mode: simulated one-year portfolio volatility within tolerance of `computeRiskProfile` volatility |
| T-M4 | Drawdown label | Output field name and label are "year-end drawdown" |
| T-M5 | Percentile labels | No output label contains "worst" or "best" |
| T-M6 | Real loss probability | With inflation 0, real and nominal loss probabilities are equal; with inflation > 0, real ≥ nominal |
| T-M7 | Seeding | Same seed and inputs: identical results; horizon 10 vs 11 with the same seed: years 1–10 identical |
| T-M8 | Stress scenarios | Cash-only portfolio ends at exactly 1.00 in each scenario; no category ends above its start unless an explicit end level says so; recovery months null when the start is not regained; 2008 all-stock trough still −55% |
| T-M9 | Frontier | No sampled portfolio, including single-asset corners, has a return above the line at its risk; axis bounds valid with a −20% return override |

### Ledger

| ID | Finding | Test |
|---|---|---|
| T-L1 | Retirement | Zero volatility, real model: ending balance equals the closed-form future-value-of-annuity calculation; inflation 0: real = nominal; changing cash on hand leaves retirement unchanged; higher inflation lowers success rate (seeded) |
| T-L2 | Bands | After the approved option: essential categories below the band are not rated "good" |

### M&A

| ID | Finding | Test |
|---|---|---|
| T-A1 | Units | Net income 132.175 in billions formats as "$132.2B" (exact format per the formatter spec) |
| T-A2 | Null cause | Mix summing to 90%: message names the mix; acquirer NI −1: message names negative EPS; missing NI: message names NI |
| T-A3 | Earnings change | "Earnings change" value equals pro-forma NI − acquirer NI |

### Screener

| ID | Finding | Test |
|---|---|---|
| T-S1 | Negative D/E | Fixture row with negative equity: excluded by `max D/E = 1`, excluded by `min ROE = 0`, sorts last |

---

## 6. Regression protection for existing behaviour

Existing sections A–L stay. Specific expected changes, all requiring the derivation note in rule 2:

| Section | Expected change | Trigger |
|---|---|---|
| A: "100% S&P over 10 years annualizes 6.03%" | Value changes if the return definition changes | CALCULATION_SPEC §2.2 approval |
| A: "LBO IRR 13.65%; 2.0× → 5.0× lifts it to 20.64%" | Values may change if excess cash or EBITDA rules change the sample case | A6 |
| A: "2008 replay −55.00% all-stocks, −39.30% default mix" | Trough unchanged; ending values change because recovery is no longer forced. The −39.30% default-mix figure must be rechecked | A9 |
| F: Settings knobs | New settings (inflation, rebalancing) must be added to the "every knob moves something" check | A8, A10 |

The same benchmark values appear in Settings → About (`src/modules/Settings.tsx`, "Verified benchmarks"). Those strings must be updated in the same change as the test, so the app never claims a benchmark the harness no longer verifies.

---

## 7. Completion criteria per phase

A roadmap phase (REMEDIATION_PLAN §F) is complete only when:
1. Its catalogue tests (§5) pass in CI.
2. All earlier tests still pass.
3. Total check count has not decreased.
4. Any changed expected value has its derivation recorded.
5. For data phases, the pipeline validation (§4.5) passes on a full export.
