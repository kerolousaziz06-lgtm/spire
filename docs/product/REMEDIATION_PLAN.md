# Spire remediation plan

**Status:** Phase 2 plan. Phase 1a (test foundation, Phase 3A), Phase 1b (pipeline data integrity, Phase 3B), Phase 1c (input parsing, units and dates, Phase 3C), Phase 1d (ratio correctness, Phase 3D) Phase 2a–2b (DCF methodology, Phase 3E) Phase 2c (LBO methodology, Phase 3F), Phase 2d (portfolio engine, Phase 3G) and Phases 2e–2f (stress scenarios and retirement, Phase 3H) are implemented on a feature branch, not yet merged; the Phase 3B dataset is verified on an isolated candidate and not yet published. Everything else is not implemented. Coverage and scaling: [DATA_COVERAGE_SPEC.md](../finance/DATA_COVERAGE_SPEC.md). Finding IDs (D1, V1, M1 …) refer to the Phase 1 audit (`SPIRE-PHASE-1-AUDIT.md`). Formulas live in [CALCULATION_SPEC.md](../finance/CALCULATION_SPEC.md); tests in [TESTING_STRATEGY.md](../finance/TESTING_STRATEGY.md); product decisions in [PRODUCT_SPEC.md](PRODUCT_SPEC.md).

**Gate rule.** Items marked **Needs approval** in CALCULATION_SPEC are not implemented until the product owner approves the recommended option. Items marked **Needs investigation** are not implemented until the investigation is recorded in the relevant spec.

**Contents**
- A. Financial accuracy and data integrity (A1–A14)
- B. Financial clarity and explanatory content (summary; full standard in EDUCATIONAL_CONTENT_SPEC)
- C. Module specifications
- D. Accounting Lab (summary; full proposal in ACCOUNTING_LAB_SPEC)
- E. Cross-module functionality
- F. Implementation roadmap

---

## A. Financial accuracy and data integrity

Each item: **Finding · Issue · Principle · Intended behaviour · Files and dependencies · Tests.**

### A1. Stale TTM figures in the Screener

- **Finding:** D1 (Confirmed). 47 metric/company cases, about 40 companies.
- **Issue:** the `ttm` view (`ingest/schema.sql:175`) sums the four latest quarters of whichever XBRL tag won, with no age limit. MA's net income is from 2014, CAT's from 2011, AVGO's from 2019, while prices are current. P/E, margins, ROE and ROA for these rows are wrong. The company files apply a 400-day staleness rule (`api/_lib/mapCompany.ts`, `STALE_DAYS`), so Vantage and the Screener disagree about the same company.
- **Principle:** a ratio must combine figures from the same period, or from periods whose difference is disclosed. A figure older than the rest of the filing by more than the staleness limit is not "the latest" figure; it is missing.
- **Intended behaviour:** CALCULATION_SPEC §9.1. The Screener applies the same staleness rule and reference date as `mapCompany.ts`; stale concepts become NULL; rows export `flows_as_of` and balance `as_of`; the pipeline fails the publish step if the Screener and the company files disagree on which figures are present.
- **Files and dependencies:** `ingest/schema.sql` (`ttm`), `ingest/analytics.sql` (`company_metrics`), `ingest/export_analytics.py`, `api/_lib/mapCompany.ts` (shared definition), `.github/workflows/refresh-data.yml` (validation step). Root-cause work in `ingest/resolver.py` (tag priority) **needs investigation** first, per affected company. Requires a full pipeline run against a Postgres database to verify.
- **Tests:** pipeline cross-consistency check (TESTING_STRATEGY §4.5, T-D1); a fixture test of the `ttm` view with a concept whose latest quarter is older than 400 days; a regression list of the 47 known cases, each asserting NULL or a fresh value.
- **Status (Phase 3B):** implemented and verified on an isolated candidate dataset; **not yet published** (the committed `public/data` is unchanged). Root causes, resolver changes and rules: CALCULATION_SPEC §9.1. Result: 0 Screener metrics computed from stale inputs (195 before, across 85 companies); of the audit's 47 cases, 4 are recovered from a compatible current tag (CAT, BKNG and THC net income; ABBV revenue), 19 gross-profit cases are now revenue − cost of revenue over the same four quarters (in the Screener as in the company files), and 24 are NULL with a reason. Of all 111 stale inputs in the regression list, 27 are now current and 84 withheld. **Phase 3B finalisation:** MA, AVGO and ITW net income are resolved from `ProfitLoss` only because it equals each company's basic EPS × weighted basic shares on every period of the last two years, with the evidence exported; a consolidated figure that does not reconcile stays unavailable (CALCULATION_SPEC §9.1). Zero debt is no longer inferred (§9.10). A failed market fetch now blocks publication (§9.11). Sector statistics from 3–9 companies are flagged as small samples (§9.9). Remaining coverage gaps by cause: DATA_COVERAGE_SPEC §3–4.

### A2. Negative-equity ratios

- **Finding:** V2 (Confirmed live: MCD D/E −116.54× "STRONG", ROE −2,622%, equity multiplier −176.84×).
- **Issue:** ratios dividing by equity are computed and rated when equity is negative. A negative D/E sorts as "low" and is rated strong.
- **Principle:** a ratio whose denominator has changed sign no longer measures what its name says. It is not meaningful and must not be rated.
- **Intended behaviour:** CALCULATION_SPEC §3.2. ROE, D/E, equity multiplier and P/B are Not meaningful when equity ≤ 0, with a stated reason. Other ratios remain rated. DuPont shows margin and turnover, and explains why the leverage factor is not meaningful.
- **Files and dependencies:** `src/lib/analysis.ts` (ratio builders, DuPont), `src/components/MetricRow.tsx` (new state display), `src/modules/HealthTab.tsx`, `src/modules/SummaryTab.tsx` (exclude from score). Depends on the new value state (CALCULATION_SPEC §1.1), which also serves A4, A5, A7 and A14.
- **Tests:** T-V2 (MCD-shaped fixture: D/E, ROE, EM, P/B Not meaningful; ROA, D/A rated); a fixture with equity exactly 0; regression that a positive-equity company is unchanged.
- **Status (Phase 3D): implemented** (`verify:ratios` sections S, Q).

### A3. Negative-equity balance-sheet validation

- **Finding:** V3 (Confirmed). The `tl>ta` rule (`analysis.ts:236`) is an error, which un-rates D/A and ROA and withholds the Summary verdict for 11 legitimate companies.
- **Issue:** liabilities exceeding assets is a real, reportable condition, not an arithmetic impossibility.
- **Principle:** validation errors are for impossibilities (gross profit above revenue, an unbalanced balance sheet). Unusual but real conditions are information.
- **Intended behaviour:** `tl>ta` becomes an `info` issue ("Negative equity") that never withholds ratings or verdicts. The identity check (A = L + E within 1%) remains an error, so a positive equity typed with TL > TA is still caught.
- **Files and dependencies:** `src/lib/analysis.ts` (`ReconSeverity`, `reconcile`), `src/components/ReconNotice.tsx`. Must land with A2, otherwise removing the error would let the meaningless ratios be rated.
- **Tests:** T-V3: MCD-shaped fixture produces one info issue, no error, and a Summary verdict; a fixture with equity +10 and TL > TA still produces the `identity` error.
- **Status (Phase 3D): implemented** (`verify:ratios` section R).

### A4. DCF cash-flow methodology

- **Finding:** V7 (Confirmed). `baseFcf = max(0, OCF − capex)` (`ValuationTab.tsx:47`) is discounted at a WACC and then net debt is subtracted.
- **Issue:** OCF under US GAAP is after interest paid, so the cash flow is already after lenders. Discounting it at WACC and subtracting debt counts debt twice. The zero clamp hides negative cash flow.
- **Principle:** match cash flow to discount rate. FCFF (before interest) is discounted at WACC and gives enterprise value, from which net debt is subtracted. FCFE (after interest and net borrowing) is discounted at the cost of equity and gives equity value directly, with no further debt subtraction.
- **Intended behaviour:** CALCULATION_SPEC §4.2–4.5 documents both. **Recommended (Needs approval):** FCFF = OCF + Interest × (1 − t) − Capex, discounted at WACC, minus net debt. Tax rate, missing-interest and negative-base rules also need approval (§4.4, §4.5).
- **Files and dependencies:** `src/lib/dcf.ts` (input type gains interest and tax rate, or receives a precomputed FCFF), `src/modules/ValuationTab.tsx`, `src/modules/SummaryTab.tsx`. Depends on approval, on the value states (§1.1) and on A13 (units).
- **Tests:** T-V7: hand-computed FCFF case; reconciliation that FCFF − after-tax interest = OCF − capex; negative base produces Not meaningful; zero-debt company gives identical FCFF and old FCF.
- **Status (Phase 3E): implemented** (CALCULATION_SPEC §4.9; `verify:dcf` sections A–D).

### A5. DCF terminal-value edge cases

- **Finding:** V8, V9 (Confirmed by probe: $4.77 × 10¹⁸ per share at WACC 3%, g 3%; r < g cells silently drop the terminal value).
- **Issue:** `denom > 0 ? … : 0` (`dcf.ts:64`) turns an undefined value into a misleadingly low one, and a near-zero spread into an absurd one. Verdict and grid use different fair-value bands (±15% vs ±10%).
- **Principle:** Gordon growth requires r > g. When it fails, the model has no answer; it must say so rather than produce a number.
- **Intended behaviour:** CALCULATION_SPEC §4.6–4.7. Not defined when WACC ≤ g; grid cells show "n/a"; minimum spread and single fair-value band **need approval**.
- **Files and dependencies:** `src/lib/dcf.ts` (`runDcf`, `dcfSensitivity`), `src/modules/ValuationTab.tsx`. Independent of A4 and can land first.
- **Tests:** T-V8: r = g, r < g, and r − g = 1e-12 all return Not defined (or the approved minimum-spread behaviour); grid at slider extremes contains no non-finite or absurd values; one constant drives both verdict and grid colours.
- **Status (Phase 3E): implemented** (no minimum spread; narrow spreads disclosed; ±15% band; `verify:dcf` sections E–H).

### A6. LBO debt repayment, excess cash and negative cash flow

- **Finding:** V11, V12, V13, V15 (Confirmed: $840 of cash against $100 of debt with the surplus lost; bridge parts $86 + $52 + $0 = $138 vs gain $135; "5-YEAR IRR" at a 7-year hold).
- **Issue:** cash after debt repayment disappears; negative cash flow never adds debt; attribution omits fees; entry EBITDA is a proxy even when D&A is present; the header is hard-coded.
- **Principle:** every dollar of cash flow must go somewhere: to debt repayment, to a cash balance, or (when negative) be funded. The value bridge must reconcile to the equity gain exactly.
- **Intended behaviour:** CALCULATION_SPEC §5.2, §5.3, §5.5, §5.6. Cash accumulates; shortfall method (**Needs approval**, recommended: cash first, then revolver); attribution includes a fees bar; EBITDA = OI + D&A (missing-D&A rule **Needs approval**); header "{years}-year IRR"; conversion and fees exposed.
- **Files and dependencies:** `src/lib/lbo.ts` (`LboResult` gains cash and fees in attribution), `src/modules/LboTab.tsx`.
- **Tests:** T-V12 (excess cash reaches exit equity), T-V12b (negative cash flow increases debt under the approved method), T-V13 (attribution sums to gain to the cent across a grid of inputs), T-V15 (label reads the hold period), T-V11 (EBITDA uses D&A when present).
- **Status (Phase 3F): implemented** (CALCULATION_SPEC §5.7; `verify:lbo` sections A–E, H, L).

### A7. LBO returns for wiped-out investments

- **Finding:** V14 (Confirmed: MOIC −0.92×, IRR 0%, exit equity −300).
- **Issue:** a total loss is shown as a 0% return.
- **Principle:** equity holders have limited liability. Proceeds floor at zero; a total loss is MOIC 0× and IRR −100%.
- **Intended behaviour:** CALCULATION_SPEC §5.4.
- **Files and dependencies:** `src/lib/lbo.ts`, `src/modules/LboTab.tsx`. Lands with A6.
- **Tests:** T-V14: wipeout gives MOIC 0, IRR −1, a "wiped out" state; entry equity ≤ 0 gives Not defined.
- **Status (Phase 3F): implemented** (`verify:lbo` sections F–G).

### A8. Monte Carlo assumptions and disclosures

- **Finding:** M1–M7, M9.
- **Issue:** the meaning of "expected return" is not exact (7% input gives 7.25% arithmetic); fat-tail mean bias unmeasured; no tail dependence; buy-and-hold simulation vs rebalanced risk panel; year-end drawdown; "worst/best case" labels; nominal-only loss probability; unseeded randomness; sampled frontier labelled as efficient.
- **Principle:** a simulation's inputs must mean what their labels say, the panels must describe the same portfolio, and limitations must be visible.
- **Intended behaviour:** CALCULATION_SPEC §2.2–2.11. Return definition (**Needs approval**, recommended μ = ln(1 + r)); rebalancing mode (**Needs approval** for default); seeded generator; renamed percentile and drawdown labels; real loss probability when inflation is set; frontier relabelled with corner portfolios included and axis fixed.
- **Files and dependencies:** `src/lib/montecarlo.ts`, `src/lib/risk.ts`, `src/lib/settings.ts`, `src/modules/StressTest.tsx`, `src/components/EfficientFrontier.tsx`, `src/modules/Settings.tsx` (About text and verified benchmarks). The return-definition change alters verified benchmarks in `verify:math` section A and in Settings → About; both must be updated with derived values, not tuned.
- **Tests:** T-M1 (seeded large-sample mean of simple returns equals the input within tolerance under normal draws), T-M2 (record fat-tail bias), T-M3 (rebalanced mode's simulated volatility matches the risk panel within tolerance), T-M7 (same seed, same results; changing horizon keeps earlier years identical), T-M9 (no sampled portfolio, including corners, plots above the line; axis handles negative returns).
- **Status (Phase 3G, completed in 3H): implemented.** The real loss probability was added in Phase 3H with the inflation setting. Student-t draws retired for a lognormal baseline (CALCULATION_SPEC §2.4, §2.14; `verify:portfolio`).

### A9. Synthetic crash recovery

- **Finding:** M8 (Confirmed by probe: cash ends +2% in every event; bonds "recover" after 2022; gold rises then is pulled back to +2%).
- **Issue:** `endMult = max(1.02, 1 + decline × 0.15)` (`crashes.ts:98`) forces every asset to end above its start, so "recovered" is guaranteed by construction.
- **Principle:** a stress scenario shows a shock; recovery is an outcome, never an assumption. Synthetic scenarios are labelled illustrative.
- **Intended behaviour:** CALCULATION_SPEC §2.12. Remove the floor; explicit per-category end levels (unsourced end-level rule **Needs approval**, recommended no recovery); cash stays at 1.00; "not recovered within window" state; relabel as illustrative. Sourcing of decline values **Needs investigation**.
- **Files and dependencies:** `src/lib/crashes.ts`, `src/components/CrashChart.tsx`, `src/modules/StressTest.tsx`.
- **Tests:** T-M8: cash-only portfolio ends at exactly 1.00 in every scenario; no asset is forced above its start; recovery months are null when the start is not regained; the 2008 all-stock trough remains −55% (existing benchmark, unchanged by this fix).
- **Status (Phase 3H): done** with the recommended rule: each scenario ends at its assumed bottom, so no recovery is shown and the not-recovered state is unnecessary. All scenarios are classified illustrative (CALCULATION_SPEC §2.15). The 2008 benchmark is resolved (39.30% buy-and-hold, 41.24% rebalanced yearly; the −23% figure retracted). Decline values remain unsourced.

### A10. Ledger retirement assumptions and inflation

- **Finding:** L1, M10 (Confirmed: starts from the emergency fund; spending flat in nominal dollars for up to 75 years; 30-year retirement fixed; the Portfolio card hard-codes 6%/12%).
- **Issue:** nominal returns are mixed with spending that is implicitly in today's dollars, which overstates success; the emergency fund is double-counted; the retirement card ignores the portfolio.
- **Principle:** returns, contributions and spending must be in the same units (all real or all nominal). Money set aside for emergencies is not retirement capital.
- **Intended behaviour:** CALCULATION_SPEC §6.2. Real-terms model recommended (**Needs approval**); inflation default and source **Needs approval**; separate starting-savings input (linkable to the Portfolio total); editable retirement length; per-year median chart.
- **Files and dependencies:** `src/lib/retirement.ts` (or consolidation into `montecarlo.ts`, **Needs approval**), `src/modules/Ledger.tsx` (`GoalsTab`), `src/components/RetirementCard.tsx`, `src/lib/settings.ts` (inflation). Depends on A8's return definition.
- **Tests:** T-L1: with zero volatility, real model equals a closed-form annuity calculation; with inflation 0, real and nominal views match; cash on hand does not change the retirement result; with volatility, success rate falls when inflation rises.
- **Status (Phase 3H): done** on the recommended real model in `retirement.ts`, which reuses the Portfolio engine's model and per-path draws rather than a separate generator (the consolidation goal without merging files). Inflation default 2% (Fed longer-run goal), approved after Phase 3H (PRODUCT_SPEC P1). One plan shared by the Ledger and the Stress Test card; cash on hand is never an input.

### A11. Screener negative debt-to-equity filtering

- **Finding:** S1 (Confirmed).
- **Issue:** `debt_to_equity = total_debt / NULLIF(equity, 0)` (`analytics.sql:127`) is negative for 11 companies, which pass "max D/E" filters as low-leverage.
- **Principle:** as A2. Not meaningful values are excluded from numeric comparison.
- **Intended behaviour:** CALCULATION_SPEC §9.2. NULL plus a `negative_equity` flag; ROE likewise; sector ranks exclude these rows; UI shows "n/m".
- **Files and dependencies:** `ingest/analytics.sql`, `ingest/export_analytics.py`, `src/lib/screener.ts`, `src/lib/screenerData.ts`, `src/modules/Screener.tsx`.
- **Tests:** T-S1: fixture row with negative equity is excluded by any D/E or ROE filter and sorts last; pipeline check that no exported D/E is negative.
- **Status (Phase 3B):** pipeline part implemented (NULL D/E and ROE, `negative_equity`, ROE ranks exclude these rows, reported equity kept; 11 companies).
- **Status (Phase 3D):** UI done: "n/m" with the reason; negative equity also recognised in pre-3B exports from a negative D/E (`verify:ratios` section X).

### A12. Data staleness and source dates

- **Finding:** D2, D3, D4.
- **Issue:** price age is frozen at export (always "0 days"); flow and balance dates are not shown per row; the 3-year CAGR ignores gaps; cash definitions differ between the pipeline and the input hint; beta is described as if against the market.
- **Principle:** every figure states its period and date; derived growth rates state their actual span.
- **Intended behaviour:** CALCULATION_SPEC §8.3, §9.3–9.6.
- **Files and dependencies:** `src/components/TickerFill.tsx`, `src/lib/tickerFetch.ts`, `ingest/analytics.sql`, `ingest/export_analytics.py`, `src/modules/Screener.tsx`. Cash definition **Needs approval and investigation**.
- **Tests:** T-D2 (age computed from asOf and a fixed "today" in the test), T-D3 (CAGR NULL when a year is missing), pipeline check that every row has `flows_as_of`.
- **Status (Phase 3B):** pipeline parts implemented: per-row dates and provenance (CALCULATION_SPEC §9.8), date-based YoY and CAGR (§9.4), date-aligned D/E and EV (§9.3). Price age (D2) implemented in Phase 3C (worked out in the browser, CALCULATION_SPEC §8.3). Not done: column labels, beta label, cash definition (needs approval).

### A13. Display units and number parsing

- **Finding:** V1, V16, A1 (Confirmed: "331,839" → 331.839; "(4,200)" → +4.2; "$…B" hard-coded; M&A "$132" for $132B).
- **Issue:** the parser guesses the decimal mark; formatters ignore units in Valuation, LBO and M&A.
- **Principle:** parse according to the user's chosen number format and never store a value different from what the user meant without telling them. Every money figure carries its unit.
- **Intended behaviour:** CALCULATION_SPEC §8.1–8.2. Cross-format paste confirmation and unit-change rescaling **Need approval**.
- **Files and dependencies:** `src/components/InputSidebar.tsx` (`setField`), `src/lib/format.ts` (shared parser and formatter), `src/modules/ValuationTab.tsx`, `src/modules/LboTab.tsx`, `src/modules/Mna.tsx`, `src/modules/SummaryTab.tsx`.
- **Tests:** T-V1 table-driven parser tests (CALCULATION_SPEC §8.1 table plus edge cases); T-V16 every money string in these modules includes the unit suffix (string assertions on formatter output).
- **Status (Phase 3C): implemented.**
  - A format-aware parser with partial, invalid and empty states, used by every financial input (Vantage, M&A, Portfolio, Ledger, Screener limits, retirement).
  - Shared `fmtStatement` and `fmtPerShare` in the analysis text, Valuation, LBO, Summary and M&A.
  - A unit change converts stored figures (option b, CALCULATION_SPEC §8.2).
  - Screener percentage limits fixed.
  - Cross-format paste confirmation: not done (needs approval).

### A14. Other uninterpretable ratios and financial companies

- **Finding:** V4, V5, V6, D5.
- **Issue:** cash conversion is "strong" when both NI and OCF are negative; net interest income is shown as "no debt cost"; ROIC's tax rate can fall outside [0, 1); banks are judged on industrial ratios.
- **Principle:** as A2; and financial companies need metrics that describe their business model.
- **Intended behaviour:** CALCULATION_SPEC §3.3–3.6. Bank and insurer metrics **Need investigation**.
- **Files and dependencies:** `src/lib/analysis.ts`, `src/lib/tickerFetch.ts` (expose `sic`), `src/modules/HealthTab.tsx`.
- **Tests:** T-V4, T-V5, T-V6 fixtures; T-D5: a fixture with a bank SIC code shows the suppressed ratios as Not meaningful with the reason.
- **Status (Phase 3D): implemented** (CALCULATION_SPEC §3.3–3.6; `verify:ratios` sections C, I, O, F). Bank and insurer metrics still need investigation (backlog §G).

---

## B. Financial clarity and explanatory content

The content standard, two-layer format, value-state messages and the required explanations (volatility and drag, arithmetic vs geometric returns, percentiles, drawdown, diversification and correlation, WACC, FCFF vs FCFE, IRR vs MOIC, EV vs equity value, TTM vs fiscal year, industry-relative performance) are in [EDUCATIONAL_CONTENT_SPEC.md](EDUCATIONAL_CONTENT_SPEC.md).

Content work starts only after the calculation it explains is corrected, so the explanation describes the corrected method. The exception is labels that are wrong today regardless of method (M5 "worst case", V15 "5-YEAR", the naming change), which can be fixed in Phase 1.

---

## C. Module specifications

### C1. Portfolio Stress Test

1. **Current functionality.** Up to 13 assets with long-run return and volatility assumptions; correlated fat-tailed annual Monte Carlo (1k–10k paths, 1–30 years, buy-and-hold); fan chart with 5/25/50/75/95 bands; median, 5th/95th percentile, probability of loss; risk panel (volatility, median year-end drawdown, Sharpe); correlation heatmap (repaired matrix); three synthetic crash replays; sampled risk/return cloud; a separate retirement card with hard-coded 6%/12%.
2. **Required corrections.** A8 (return definition, rebalancing, seeding, labels, frontier), A9 (crash scenarios), A10 (retirement card uses the portfolio and the real-terms model).
3. **Missing functionality.** Rebalancing setting; real (today's dollars) view; contributions and withdrawals in the main simulation (needed for E2); scenario save/compare; assumptions panel; historical risk mode (**Needs investigation**).
4. **Inputs and outputs.** Inputs: holdings, horizon, path count, rebalancing mode, view (nominal/real), seed re-roll, Settings (risk-free rate, tail severity, inflation, per-asset overrides). Outputs: as today, with renamed labels, real probability of loss, and an explicit statement of which portfolio (rebalanced or buy-and-hold) each panel describes.
5. **Educational explanations.** Volatility and drag, arithmetic vs geometric return, percentiles, drawdown, correlation and diversification, Sharpe, rebalancing, nominal vs real, fat tails, why the stress scenarios are illustrative. "Why did this change" notes when horizon, tails or rebalancing change.
6. **Financial assumptions.** Long-run nominal asset assumptions (definitions documented); log-normal annual steps with optional Student-t tails; no tail dependence; constant correlation; no fees, taxes or transaction costs; annual steps.
7. **Required tests.** T-M1 to T-M9, T-L1 (card), existing sections A–F of `verify:math` kept.
8. **Connections.** Holdings → Ledger retirement (exists for return/volatility; dollars to add); Ledger savings → contributions (new); Settings inflation shared with Ledger.

### C2. Vantage

1. **Current functionality.** 18 company inputs (ticker fill for 189 companies, presets, sample); Health (15 rated metrics with universal thresholds, DuPont, reconciliation); Valuation (four multiples, sector comps for three, two-stage DCF, value bridge, 5×5 sensitivity); LBO (six sliders, two hidden assumptions, IRR, MOIC, bridge, debt schedule); Summary (quality score × DCF verdict, fixed DCF inputs).
2. **Required corrections.** A2, A3, A4, A5, A6, A7, A13, A14; Summary uses the Valuation tab's assumptions (CALCULATION_SPEC §3.8).
3. **Missing functionality.** Industry-relative display for all rated metrics (pipeline extension **Needs investigation**); history (revenue available now via `growth.json`); persisted DCF and LBO assumptions per company; named scenarios; WACC builder (**Needs approval**: requires sourced equity risk premium); provenance labels (reported, derived, calculated, assumed).
4. **Inputs and outputs.** Inputs: as today, plus DCF tax rate (A4), normalised starting cash flow (A4), entry EBITDA override, cash conversion and fees (A6). Outputs: as today, plus value states, sector median and percentile per metric where available, explicit Summary basis.
5. **Educational explanations.** Every Health metric per the content standard; DuPont; EV vs equity value; FCFF vs FCFE; WACC; terminal value and the r > g condition; IRR vs MOIC; leverage in LBOs; quality vs attractiveness.
6. **Financial assumptions.** Basic shares; ending balances; TTM or annual flows (labelled); FCFF method (pending approval); constant-growth projection; Gordon terminal value; LBO with no taxes beyond the conversion proxy and interest on opening debt.
7. **Required tests.** T-V1 to T-V16, T-D2, T-D5; existing sections H and I kept.
8. **Connections.** Screener → Vantage (exists, `pendingTicker`); Vantage → M&A (exists: current company fills a side); DCF value → M&A offer reference (new); Accounting Lab ↔ Vantage (future, P7).

### C3. M&A

1. **Current functionality.** Acquirer and target (net income, shares, price; fill from ticker, preset or Vantage); offer price; stock/cash/debt mix; debt rate, return on cash, tax rate, synergies; EPS and P/E per side, offer value, premium, funding split, pro-forma EPS, accretion verdict, four-line bridge, break-even offer price and synergies, sanity checks.
2. **Required corrections.** A13 (units); accurate null-cause messages; "earnings rise by" shows net change (CALCULATION_SPEC §7.2).
3. **Missing functionality.** Disclosure of what is not modelled; persisted deal scenarios; optional extensions (target debt, fees, intangible amortisation) **Need approval** and a formula section before work.
4. **Inputs and outputs.** Unchanged, plus visible "not modelled" list and units on all money.
5. **Educational explanations.** EPS, P/E, premium, why relative P/E predicts all-stock accretion, after-tax cost of debt, opportunity cost of cash, synergy risk, accretion ≠ value creation.
6. **Financial assumptions.** Year-1 only; full synergies in year 1; new shares at current acquirer price; target debt ignored; no fees or purchase-price allocation.
7. **Required tests.** Existing section G kept; T-A1 (formatting), T-A2 (each null cause gives its own message), T-A3 (net earnings change equals pro-forma NI − acquirer NI).
8. **Connections.** Vantage company and presets (exist); DCF value as an offer reference (new, E4).

### C4. Ledger

1. **Current functionality.** Months with 4 income sources and 28 subcategories in 8 categories; Sankey; savings rate with bands; category vs typical bands; month-by-month chart; donut; what-if on variable lines; runway; annual savings; retirement projection.
2. **Required corrections.** A10 (retirement inputs and inflation); spending bands relabelled or sourced (CALCULATION_SPEC §6.3, **Needs approval**).
3. **Missing functionality.** Separate retirement-savings input; inflation; editable retirement length; what-if changes flowing into the retirement projection; scenarios.
4. **Inputs and outputs.** Inputs: as today, plus retirement savings, inflation, retirement length, spending-in-retirement override. Outputs: as today, retirement results in today's dollars with optional nominal view.
5. **Educational explanations.** Savings rate, fixed vs variable costs, runway, inflation and purchasing power, real vs nominal, compounding, sequence-of-returns risk, what the success rate does and does not mean.
6. **Financial assumptions.** Take-home income; months with any data count toward averages; spending bands are rules of thumb; retirement excludes Social Security, pensions, taxes and salary growth.
7. **Required tests.** Existing sections J and K kept; T-L1, T-L2.
8. **Connections.** Portfolio return, volatility and (new) dollars; savings → Portfolio contributions (new).

### C5. Screener

1. **Current functionality.** 189 companies; search; sector chips; min/max on 15 non-money metrics (typed as fractions); sortable columns; coverage counts; sector median EV/EBITDA when one sector is selected; ticker opens Vantage.
2. **Required corrections.** A1 (stale TTM), A11 (negative equity), A12 (dates, CAGR gaps, beta label), percentage input (CALCULATION_SPEC §9.7).
3. **Missing functionality.** Display of sector percentile ranks (exported, unused); volatility and beta columns; money-metric filters; per-row dates; financial-company indicators.
4. **Inputs and outputs.** Inputs: as today with percentage entry and money filters. Outputs: as today, plus period-labelled headers, sector rank columns, "n/m" markers, dates on hover.
5. **Educational explanations.** TTM vs fiscal year, why multiples are compared within sectors, what a percentile rank means, why coverage is below 189, why bank multiples are excluded.
6. **Financial assumptions.** TTM flows (four quarters, no staleness beyond the limit), latest balance sheet, basic shares, equal-weighted beta, 2-year volatility.
7. **Required tests.** Existing section L kept; T-S1, T-D1, T-D3; pipeline validation (TESTING_STRATEGY §4.5).
8. **Connections.** Screener → Vantage (exists); sector ranks → Vantage Health (new, uses the same exported data).

---

## D. Accounting Lab

Full proposal: [ACCOUNTING_LAB_SPEC.md](ACCOUNTING_LAB_SPEC.md). Scheduled for roadmap Phase 5, after the existing modules are correct and the content standard exists.

---

## E. Cross-module functionality

| # | Connection | Status today | Practicality | Required changes |
|---|---|---|---|---|
| E1 | Portfolio assumptions → Ledger retirement | **Partly exists.** Ledger uses the portfolio's expected return and volatility (`computeRiskProfile(holdings)`), but not its dollar value; the Portfolio's own retirement card ignores the portfolio | Practical | Pass the holdings total as an optional starting balance (A10); retirement card reads the same inputs. State is already in `App.tsx`, so no architectural change. |
| E2 | Ledger savings → Portfolio projections | Does not exist | Practical with an engine change | `montecarlo.ts` needs annual contributions (and, for retirement, withdrawals). Ledger's `annualSavings()` already exists. A user-visible "use my Ledger savings as contributions" toggle. |
| E3 | Screener → Vantage | **Exists** (`pendingTicker`) | Done | Extend: carry the sector so Vantage shows sector context without a second lookup. |
| E4 | Vantage valuation → M&A | **Partly exists.** The current Vantage company can fill an M&A side (net income, shares, price). DCF value is not passed | Practical after DCF state is persisted | Show the target's DCF value per share next to the offer price as a reference. Requires DCF assumptions to be persisted per company (PRODUCT_SPEC §2.9). |
| E5 | Saved scenarios compared across modules | Does not exist. Only Vantage presets exist | **Architectural change** | A scenario store keyed by module with a common envelope (name, module, created, schema version, state). Comparing within a module is straightforward. Comparing *across* modules needs a defined question (e.g. "plan A vs plan B" spanning Ledger and Portfolio); **Needs approval** on what a cross-module comparison means. Shareable links need URL routing, which the app does not have. |
| E6 | Settings shared across modules | **Exists** for risk-free rate, tail severity, display | Done | Add inflation (A10) and rebalancing default (A8). |
| E7 | Accounting Lab ↔ Vantage | Does not exist | Later | Open question P7. |

Architectural notes:
- All shared state already lives in `App.tsx`, so E1, E2 and E4 are data plumbing, not architecture.
- E5 and any shareable link need a scenario store and URL routing. Introducing routing affects every module's entry point and the Screener → Vantage handoff; it should be planned as its own phase.

---

## F. Implementation roadmap

Each phase is small and single-purpose. A phase is done only when its tests pass in CI and nothing in earlier phases regresses. Approval-gated items are listed; if approval has not arrived, the phase proceeds with its other items and the gated item moves later.

### Phase 1: Data integrity and financial correctness

**1a. Test foundation**
- **Implements:** `verify:math` exits non-zero on any FAIL; the expected pre-repair Cholesky diagnostics are relabelled so they are not counted as failures (their assertion, "0 failures after repair", stays); `verify:math` runs in CI on every push and in the weekly data workflow before commit.
- **Why first:** every later fix needs a test that can fail a build. Today a FAIL prints and the process still exits 0.
- **Dependencies:** none.
- **Done when:** a deliberately broken formula on a scratch branch fails CI; the current code passes.
- **Test before proceeding:** run the harness locally and in CI; confirm the same PASS count as before (no check removed).
- **Status (Phase 3A):** implemented and verified locally and on GitHub Actions: 120 baseline checks preserved, 3 post-repair checks added (123), exit codes proven for pass, failure, exception and a removed check. CI passed on the feature branch (run 49640223659) and failed on a temporary branch with one deliberately inverted assertion (run 49640374058, deleted afterwards). **Open:** not yet merged to `main`, so `main` does not run the Verify workflow yet. Details in [TESTING_STRATEGY.md §3](../finance/TESTING_STRATEGY.md#3-ci-requirements).

**1b. Pipeline data integrity** (A1, A11, A12 pipeline parts)
- **Implements:** staleness guard in `ttm`; `negative_equity` flag and NULL D/E and ROE; CAGR gap check; `flows_as_of` export; a publish-blocking consistency check between `screener.json` and company files.
- **Why now:** wrong data undermines every other module and is the most visible error.
- **Dependencies:** 1a; resolver root-cause investigation for A1 (can follow in a later data release; the guard alone removes the wrong values).
- **Done when:** the 47 known cases are NULL or fresh; the consistency check passes; no exported D/E is negative.
- **Test before proceeding:** full pipeline run against a throwaway Postgres; the new validation; manual spot check of five affected tickers against their filings.
- **Status (Phase 3B):** implemented, including the resolver root-cause work.
  - **Verified:** a full pipeline run against an isolated Postgres on SEC data fetched 2026-12-15, with the export written outside the repository.
  - **Final candidate:** database checks 13/13, export checks 47/47 (with the baseline), 188 companies published and AES recorded inactive.
  - **Committed data:** fails 26 of 46 export checks.
  - **Spot-checked against filings:** CAT, ABBV, WAT, MSFT and MA, plus MA, AVGO and ITW net income against EPS.
  - **Done-when met on the candidate:** the 47 cases are NULL or current, the consistency check passes, no exported D/E is negative.
  - **CI:** passed on the feature branch (run 49657387929, `a990e97`); a `publish-gate` job proves that a broken dataset is refused by the same validation the refresh runs, and a temporary branch showed the dry-run publish skipped when the gate fails (run 49657433950, branch deleted).
  - **Company lifecycle (publication blocker, resolved on the branch):**
    - The 2026-12-15 scheduled refresh failed because AES left SEC's ticker map; one unknown ticker stopped the whole universe.
    - AES was verified acquired and delisted (8-K items 2.01/3.01 and Form 25-NSE on 2026-12-02; Form 15 on 2026-12-14) and recorded `inactive` with that evidence; its last published file is archived.
    - The universe is now keyed by CIK (`ingest/universe.csv`). An isolated identity or retrieval failure quarantines one company within a 2% ceiling, and systemic failures still block (DATA_COVERAGE_SPEC §2.4).
    - `main` keeps failing weekly until this branch is merged.
  - **Open:** the candidate dataset is not committed or published, and a live refresh (SEC and Yahoo fetched in CI) has not been run.

**1c. Input parsing, units and dates** (A13, D2)
- **Implements:** format-aware parser; shared money formatter with units in Valuation, LBO, Summary and M&A; price age computed in the browser.
- **Dependencies:** 1a. Approval for cross-format paste confirmation and unit-change rescaling (can ship without them; behaviour then remains label-only, as today, but documented).
- **Done when:** parser table passes; no hard-coded `$` or `B` remains in those modules.
- **Test before proceeding:** T-V1, T-V16, T-A1, T-D2.
- **Status (Phase 3C): done** on the feature branch: T-V1, T-V16, T-A1 and T-D2 pass in `npm run verify:inputs` (176 assertions, run in CI).

**1d. Ratio correctness** (A2, A3, A14)
- **Implements:** the four value states; negative-equity rules; `info` reconciliation severity; cash conversion, coverage and ROIC guards; financial-company suppression.
- **Dependencies:** 1a. SIC ranges confirmed against the SEC list.
- **Done when:** MCD shows a verdict with D/E, ROE, EM and P/B as Not meaningful; JPM shows suppressed ratios with the reason.
- **Test before proceeding:** T-V2 to T-V6, T-D5; existing sections H and I unchanged.
- **Status (Phase 3D): done** on the feature branch. MCD shows a verdict with D/E, ROE, EM and P/B Not meaningful; JPM shows the suppressed ratios with the reason and no verdict. `verify:ratios` (150 assertions) in CI; `verify:math` sections H and I unchanged (123).

**1e. Company universe expansion and financial data coverage** (Phase 3I; specification in [DATA_COVERAGE_SPEC.md](../finance/DATA_COVERAGE_SPEC.md) §4–8)
- **Implements:**
  - The coverage backlog R1–R12 (debt from current components, operating income and D&A from the filer's own statements, dual-class market cap, a disclosed-zero registry).
  - Extension-tag resolution from filing taxonomy, presentation and calculation information, with two independent pieces of evidence per mapping.
  - Incremental SEC retrieval (bulk `companyfacts`, submissions feed).
  - Per-company quarantine extended to company-level integrity failures (identity and retrieval quarantine, the 2% ceiling and lifecycle states exist since Phase 3B).
  - Off-repository data distribution.
  - Staged universe growth: 189 → S&P 500 → ~1,000 → several thousand.
- **Why later:** integrity rules (1b) must hold first; at 189 companies a missing figure is visible and reviewable, at thousands it is not.
- **Dependencies:** 1b merged and a dataset published from it; decisions C1–C7 (DATA_COVERAGE_SPEC §8).
- **Done when:** each stage meets DATA_COVERAGE_SPEC §7: every Phase 3B check passes, every non-priority mapping has evidence and a fixture, and coverage is reported by cause.
- **Not started.** The universe stays at 189 until then (PRODUCT_SPEC §2.6).

### Phase 2: Financial model edge cases

**2a. DCF terminal value and verdict band** (A5)
- **Implements:** Not defined when WACC ≤ g; grid n/a cells; one fair-value constant.
- **Dependencies:** 1d (value states). Approval: minimum spread, band width.
- **Done when:** no grid cell is non-finite or absurd at any slider combination.
- **Tests:** T-V8, T-V9.
- **Status (Phase 3E): done.**

**2b. DCF methodology** (A4) and Summary consistency (V10)
- **Implements:** FCFF (once approved); tax rate rule; missing-interest and negative-base rules; DCF assumptions lifted to shared state so the Summary uses them.
- **Dependencies:** 2a; **approval of CALCULATION_SPEC §4.3–4.5**. Do not start without it.
- **Done when:** hand-computed FCFF case matches; Summary and Valuation show the same value.
- **Tests:** T-V7, T-V10.
- **Status (Phase 3E): done.** Assumptions are persisted (`vantage.dcf`); company-specific overrides (normalised cash flow, tax rate) clear when another company is loaded.

**2c. LBO** (A6, A7)
- **Implements:** cash accumulation; shortfall method; limited-liability returns; reconciling attribution; EBITDA from D&A; dynamic label; visible assumptions.
- **Dependencies:** 1d. Approval: shortfall method, missing-D&A rule.
- **Done when:** attribution reconciles to the cent across a grid; wipeout shows −100%.
- **Tests:** T-V11 to T-V15.
- **Status (Phase 3F): done.** Assumptions are persisted (`vantage.lbo`); a typed entry EBITDA clears when another company is loaded and converts with the unit setting.

**2d. Portfolio engine** (A8)
- **Implements:** return definition (once approved); seeded generator with common random numbers; rebalancing mode; real loss probability; frontier corners and axis.
- **Dependencies:** 1a. Approval: return definition, default rebalancing. Investigation: fat-tail bias measurement (record result; disclosure can follow in Phase 3).
- **Done when:** T-M1, T-M3, T-M7, T-M9 pass; Settings → About benchmarks updated with derived values.
- **Tests:** T-M1 to T-M9; sections A–F re-baselined only where the approved definition changes the expected value, with the derivation recorded.
- **Status (Phase 3G): done** (T-M6 real loss and T-M8 move with A10 and A9). Seed, horizon and path count persist (`montevue.sim`); rebalancing persists in Settings.

**2e. Stress scenarios** (A9)
- **Implements:** no forced recovery; explicit end levels; cash at 1.00; not-recovered state; illustrative labelling.
- **Dependencies:** approval of the unsourced end-level rule.
- **Done when:** T-M8 passes.
- **Status (Phase 3H): done** (`verify:scenarios` S).

**2f. Ledger retirement** (A10)
- **Implements:** real-terms model; inflation setting; separate starting savings; editable retirement length; per-year median; Portfolio retirement card uses the same engine and inputs.
- **Dependencies:** 2d (return definition, generator); approval of model, inflation default and source, engine consolidation.
- **Done when:** T-L1 passes; cash on hand no longer affects retirement.
- **Status (Phase 3H): done** (`verify:scenarios` T, Q, D, I, P, E, R). L2 spending bands relabelled as neutral illustrative guides in the same phase.

### Phase 3: Content and explanatory accuracy

- **Implements:** the content standard (EDUCATIONAL_CONTENT_SPEC) applied module by module, in this order: Vantage Health, Valuation, LBO, Portfolio, M&A, Ledger, Screener. Naming change to Portfolio / Portfolio Stress Test. "Not modelled" lists. Provenance labels. README updated (remove "two modules", remove or replace the `EXPLAINER.md` link).
- **Why now:** explanations must describe corrected methods.
- **Dependencies:** the corresponding Phase 1–2 item for each module.
- **Done when:** every metric listed in EDUCATIONAL_CONTENT_SPEC §5 has all six content fields; no user-facing "MonteVue"; content review checklist passes.
- **Tests:** content presence tests (each metric has a definition, formula and limitation string); browser smoke tests that deeper-explanation panels open.

### Phase 4: Missing interactions and module functionality

Split into independent pieces:

- **4a. Persistence and scenarios.** Working state moves to persisted App state; named scenarios with save, load, rename, duplicate, delete; deliberate reset; storage migration from schema 1 (Vantage presets become scenarios). Done when switching tabs and modules never loses an assumption, and existing saved data survives migration.
- **4b. Screener features.** Sector rank columns; volatility and beta columns; money filters; percentage entry; per-row dates.
- **4c. Industry-relative Vantage.** Pipeline export of sector medians for all rated metrics (**after investigation**); display per CALCULATION_SPEC §3.7; Summary basis (**after approval**).
- **4d. Historical context.** Revenue history from `growth.json` first; other metrics after the export extension (**Needs investigation**).
- **Dependencies:** 4a before E4 and E5; 4c depends on pipeline work.
- **Tests:** storage migration tests; browser tests for tab switching; Screener filter tests.

### Phase 5: Accounting Lab

- **Implements:** the engine and module described in ACCOUNTING_LAB_SPEC, starting with the core transaction set.
- **Why here:** it is new functionality; existing modules should be trustworthy first, and it reuses the content standard and scenario store.
- **Dependencies:** Phase 3 (content standard), 4a (scenario store), approval of the Lab's open questions.
- **Done when:** every transaction passes the invariant tests (ACCOUNTING_LAB_SPEC §8).
- **Status (Phase 5A): core engine done.** Journal-driven engine in `src/lib/accounting/` with the foundational transaction set, all three statements, retained earnings reconciliation, invariants after every accepted transaction, rejection without side effects, and replay (`verify:accounting`, 249 assertions, in CI). As built: ACCOUNTING_LAB_SPEC §10. - **Status (Phase 5B): transaction mechanics done.** The full transaction catalogue with linked asset, loan, prepayment and dividend records that reconcile to the ledger (a twelfth invariant), current and noncurrent debt, interest with its disclosed basis, prepaid recognition, dividend declaration and payment, tax payment with the recoverable excess, explicit opening equity adjustments, strictly validated raw entries, and available-balance rules that reject over-collection, overselling, overpayment and excess depreciation (`verify:accounting`, 388 assertions, in CI). As built, with the approved decisions, the conflicts reported and the remaining limitations: ACCOUNTING_LAB_SPEC §11.
- **Status (Phase 5C): interactive Lab done.** The Accounting Lab module (sidebar and landing page): sample and editable opening positions, plain-language forms for all 19 transaction kinds with linked records, refusals that leave the business unchanged, live statements with before/change/after columns and both cash flow methods, journal and records with reconciliation, the 12 checks, undo/redo, reset, saved scenarios (E5 envelope, validated on load) and an advanced manual entry; the engine remains the only source of figures (`verify:accounting-lab`, 204 assertions, in CI; a local browser script). C2, C5/C6 and the interest-principal basis are shown as sandbox policies. As built: ACCOUNTING_LAB_SPEC §12. Explanations and experiments followed in Phase 5D.
- **Status (Phase 5D): education and verification done.** Optional explanations for eleven accounting ideas, five optional editable experiments, and browser checks in CI (ACCOUNTING_LAB_SPEC §13).
- **Status (Phase 5E.1): expansion specified, not implemented.** Research, architecture assessment, proposed accounts and mechanics, multi-period architecture, experiments and analysis, and a phased roadmap (5E.2 onward) with acceptance criteria and decisions D1–D19 for approval: [ACCOUNTING_LAB_ROADMAP.md](ACCOUNTING_LAB_ROADMAP.md) and the documents it references.

### Roadmap revision (start of Phase 6A)

Accounting Lab 5E.5 and 5E.6 (multi-period accounting, bonds, leases, deferred taxes) and the Tier 4 work (manufacturing, acquisitions, goodwill) are deferred: future ambitions, not release prerequisites (ACCOUNTING_LAB_ROADMAP). Phase 6 is split into 6A–6C, and Phase 8 is added (PRODUCT_SPEC §2.12).

### Phase 6A: Independent Economics Playground

- **Implements:** a distinct Economics module, Microeconomics and Macroeconomics, four experiments (supply and demand, price elasticity and pricing, interest rates and monetary policy, inflation and purchasing power) on a pure, reusable engine. No connection to other modules; no live data or forecasts.
- **Done when:** `verify:economics` and `browser:economics` pass in CI with every earlier suite.
- **Status (Phase 6A): done.** As built: [ECONOMICS_SPEC.md](ECONOMICS_SPEC.md); verification: TESTING_STRATEGY §4.16 (95 assertions, 62 browser checks).

### Phase 6B: Economic scenarios and cross-module integration

- **Implements:** economic scenarios that feed other modules through the playground's input types (for example a rate scenario reaching a company's interest expense, inflation reaching Ledger and MonteVue), together with the earlier cross-module items: E1 (dollars), E2 (contributions), E4 (DCF reference in M&A), E3 extension (sector), then E5 (comparison) after approval.
- **Dependencies:** 6A; 2d, 2f, 4a; routing decision for sharing.
- **Done when:** integration tests in TESTING_STRATEGY §4.6 pass.
- **Status (Phase 6B): first integrations done**, deliberately limited to Vantage and M&A:
  - Vantage: an interest rate exposure experiment.
  - M&A: a financing rate sensitivity.
  - A shared scenario interface with no global shock.
  - As built: ECONOMICS_SPEC §8. Verification: TESTING_STRATEGY §4.17 (143 assertions, 102 browser checks).
  - The remaining items above (E1–E5, inflation reaching Ledger and MonteVue) are not done; the further ideas are listed in ECONOMICS_SPEC §8.4.

### Phase 6C: Remaining financial functionality and correctness review

- **Implements:** the remaining financial functionality and a correctness review across modules, before the redesign.
- **Phase 6C.1 (audit): done, for owner review.** Findings, grades, the classification of every item in §G and a proposed Phase 6C.2 plan: [PRE_REDESIGN_AUDIT.md](../finance/PRE_REDESIGN_AUDIT.md). Documentation only. Corrections are recorded below and beside each finding.

**Owner decisions for the Phase 6C.2 roadmap (approved 2026-12-25).** Recorded here; each is implemented only in the phase that covers it.

| | Decision | Audit findings |
|---|---|---|
| D1 | Vantage interpretation is neutral and evidence-based, with sector context. Universal health verdicts are removed. | V-03 |
| D2 | MonteVue assumptions use a documented historical calibration over a common 20-year period where available, with transparent illustrative fallbacks. **Still needs separate owner approval:** the sources, period, methodology and numerical defaults. | MV-01 |
| D3 | Conflicting financial figures are withheld with an accessible reason, and left out of the filters and calculations they affect. | D-01, D-02 |
| D4 | An evaluated company is left out of its own peer group, everywhere. | V-10 |
| D5 | Sources are checked independently during development. A qualified external finance and accounting review happens before release, and student usability testing after the redesign. | — |

Limits set with them:
- Retirement sample assumptions are not changed merely to give more encouraging outcomes.
- An unexplained balance sheet discrepancy is not assumed to be noncontrolling interests (V-01).
- No preferred ordering of investment returns and risks is engineered (MV-01).

**Phase 6C.2A.1 (shared numeric input reliability): implemented.** Audit finding X-01 only. The contract is CALCULATION_SPEC §8.1.1; tests are in TESTING_STRATEGY §4.18.
- **Root cause:** each valid keystroke was stored, and nothing kept the value from before the edit, so a refusal kept the last valid keystroke.
- **Affected:** every shared numeric field, in all seven modules (the list is in TESTING_STRATEGY §4.18). Vantage's sidebar had its own copy of the logic with the same fault and now uses the shared control.
- **Found and corrected with it:**
  - Escape kept the live preview instead of restoring the earlier value.
  - A company arriving in M&A undid edits made to the deal while it loaded, because the load put back the state from when it began. Vantage's DCF assumptions had the same path.
  - Previewing "units returned" overwrote a refund typed beside it.
  - Each keystroke in the Lab's tax rate was its own Undo step.
- **Settings, asset return and volatility: corrected in the supplement (Option A, approved 2026-12-25).** These cells were browser number fields that stored every keystroke, moved to the nearest limit. With 8% saved, `1e9` stored 30% and `1e` removed the override, both without a message. A volatility typed as `0.1` was stored as 0.11%. They now use the shared control with the same ranges, units and defaults (CALCULATION_SPEC §8.1.1).
- **"Reset to defaults" (Settings, Data): decided and done in Phase 6C.2A.2.** Option A: it resets only the assumptions its description lists.

**Phase 6C.2A.2 (financial and economic interpretation): implemented.** Audit findings V-01, V-02, V-04, V-05, V-08, E-01 and A-01, and the Settings reset. Specifications: CALCULATION_SPEC §3.2.1, §3.2.2 and §8.1.1; ECONOMICS_SPEC §4.4; ACCOUNTING_LAB_SPEC §20.7. Tests: TESTING_STRATEGY §4.19.
- **No figure, formula, threshold, tolerance or dataset value changed.** Only wording, one severity and what Reset clears.
- **Consequence, approved by the owner (Phase 6C.2A.3):** operating income above gross profit is now a caution, and cautions do not withhold ratings. BA's margins and Health verdict are therefore shown again. No other committed company is affected.
- **Not adopted:** the audit's proposal to keep the ratings when a gap could be noncontrolling interests. The 26 companies stay unrated.
- **Limits:** the data does not record whether a filed equity figure is the parent's or the total, noncontrolling interests are not collected, and no individual filing was checked.

**Phase 6C.2A.3 (Ledger and Vantage controls): implemented.** Audit findings L-01, L-02, L-03 and V-06. Specifications: CALCULATION_SPEC §3.2.2, §6.4 and §8.1.2. Tests: TESTING_STRATEGY §4.20.
- **No engine formula, simulation, sample, range, stored value or dataset changed.**
- **Found and corrected with them:**
  - In Vantage, a second ticker was ignored while the first was loading.
  - A slow lookup could replace a preset, the sample company, or a company chosen on a later visit.
  - A lower-case letter typed in the middle of a ticker sent the caret to the end.
  - Reset to sample kept the Ledger what-if.
- **V-02 debt share:** confirmed as total debt ÷ total assets. A note was added for a debt figure of 0 beside interest expense.
- **Not changed:** what carries over between companies (V-09) and the Health verdict (V-03), both Phase 6C.2C.

**Phase 6C.2A.4 (M&A figures and controls): implemented.** Audit findings M-01 to M-04, the EPS of 0 for an invalid share count, and the M&A ticker fields. Specifications: CALCULATION_SPEC §7.4 and §7.6. Tests: TESTING_STRATEGY §4.21.
- **No formula, financing method, tax treatment, default or dataset changed.** The breakeven formula was derived again and is correct. What changed is when it may be shown, and what the page says about it.
- **Found and corrected with them:**
  - A profit that becomes a loss was shown as a fall of more than 100%. It is now given in money per share.
  - Two companies arriving at the same moment could undo each other.
  - A company with one missing figure could not be loaded. It now loads with that figure blank.
  - The M&A cards were 100px too wide for a 375px phone.
- **Open, recorded for the owner:**
  - An offer typed while a target is loading gives way to the new target's price (the approved contract, CALCULATION_SPEC §8.1.1).
  - Synergies, the financing mix and the rates stay when the target changes. Synergies entered for the previous target may not suit the new one.
  - "Current Vantage company" is a generic name, and is not updated when Vantage moves on.
  - The model still leaves out the target's debt, fees and purchase-price allocation (CALCULATION_SPEC §7.3, Needs approval).

### Phase 7: Visual redesign

- **Implements:** the later redesign phase, informed by usability findings from the audit (deep links, Vantage Health scroll length, slider accessible names, frontier legend).
- **Why last:** layout should be designed around corrected content and complete functionality.
- **Dependencies:** Phases 1–6C.
- **Done when:** defined by the redesign brief (not in scope here). Browser tests from earlier phases must keep passing.

#### Approved design direction (recorded in Phase 5E.1)

- Guide attention without restricting exploration.
- Keep the financial depth while reducing visual overload.
- A clear visual hierarchy and a natural reading order.
- Progressive disclosure and meaningful feedback after each interaction.
- Financial Motion (below).
- Direction of change distinguished from financial desirability.
- Accessibility, including reduced motion.

User feedback recorded with it: the Accounting Lab has substantial useful content but too little visual hierarchy, and the user had difficulty knowing where to look next. Whether a narrow hierarchy pass should come before the Lab expansion adds more controls is decision D14 (ACCOUNTING_LAB_EXPANSION_SPEC §8).

#### Phase 7 backlog: found in the D14 passes (not fixed; Phase 7 is the redesign)

Recorded after the D14 hierarchy pass and its corrective pass (ACCOUNTING_LAB_SPEC §§17-18).

- **Phone layout.** The Accounting Lab is still one long column at 390px, and the app's left navigation takes about a fifth of that width. Reconsider the navigation on a phone and the order and length of the Lab column.
- **Statement presentation.** One statement at a time removes coupling, but a wide screen leaves a long statement sparse, and there is no side-by-side or period comparison view. Consider an optional "compare" layout (for 5E.4's experiments and analysis).
- **Statement summaries.** A fixed set of lines per statement; a student cannot choose which. Consider letting a summary show the lines a transaction actually moved.
- **Header controls.** Eight buttons in four groups wrap on narrow screens; the opening position, assumptions and concepts could be one "business and reference" menu.
- **Template banner and opening editor.** Both are large; the opening editor is still a long form with record rows.
- **Area names and order.** The ten areas are the old group names, in engineering order, not by how often they are used or by the questions a student asks.
- **Field help.** Help now floats beside the focused field and can cover the field below it. Touch users see it only while a field is focused. Consider an explicit help control.
- **Grid coupling elsewhere.** Only MonteVue was audited. Vantage, M&A, Ledger and the Screener were not checked for cards that stretch to a neighbour's height. In MonteVue the frontier card's bottom edge no longer lines up with the risk card's; decide the intended alignment.
- **Stat card layout** (found in Phase 4A, still open): an open explanation in the narrow 5th-percentile card makes the cards beside it tall.
- **Explanations.** The finance review of the educational wording (EDUCATIONAL_CONTENT_SPEC §10) is still outstanding.

#### Phase 7 backlog: figures that move while a number is typed (Phase 6C.2A.1)

Recorded at the owner's request; no preview behaviour was changed.

- Each valid keystroke is previewed, so the figures that depend on a field pass through values nobody intended. Typing 12 for a return shows results for 1% first. Typing 1,250 over 40 shows results for 1, then for 40, then for 1,250.
- The stored value is right once the edit ends. The issue is what a student sees on the way.
- Decide the interaction in the redesign: for example, whether a result is marked as a preview, or updates only when the entry is finished. Keep the editing contract (CALCULATION_SPEC §8.1.1), and do not use a timing delay to decide financial correctness.

#### Financial Motion (approved design concept, not implemented)

Recorded in Phase 5D for Phase 7. It applies across modules (PRODUCT_SPEC §5.1):

- Smooth transitions between numbers.
- Temporary highlights on the financial values affected.
- Signed changes relative to an explicit comparison baseline that the screen names.
- Connected visual movement across the financial statements.
- Use beyond the Accounting Lab, across modules.
- Stable numerical widths, and reduced-motion accessibility (`prefers-reduced-motion`).
- Direction of change shown separately from whether the change is desirable.
- Previews of a transaction and slider movements must never post a journal entry.


### Phase 8: Academic evaluation, final verification and release

- **Implements:** academic evaluation of the content, final verification across every suite and browser check, and the release.
- **Dependencies:** Phase 7.

## G. Backlog found during implementation

Issues found while doing a phase, outside that phase's scope. Each item names the phase it belongs to.

**Required pre-release corrections.** Must be fixed before any public release, whatever phase is current:
- **M&A acquisition premium with no valid target price** (found in Phase 4D, below): `runMna` returns a premium of 0 and the offer field reads "0.0% premium" when no premium can be measured. It must be a missing value ("Not available" with its reason, CALCULATION_SPEC §1.1), never 0. Recorded as required in Phase 5A; not fixed there (outside its scope). **Done in Phase 6C.2A.4.**

**Found in Phase 6C.2A.3 (Ledger and Vantage controls), not fixed:**
- **M&A ticker field.** After a refused ticker the field keeps focus, so a click and new typing add to the old text, as in V-06. A second ticker is ignored while the first loads. A successful fill clears the field, so the usual path works. **Done in Phase 6C.2A.4.**
- **Inferred debt of 0 (Data).** For ALGN, ISRG, TROW and TW the pipeline sets debt to 0 because no debt tag is reported. The company file records this (`derived`), but Vantage does not show it. None of the four reaches the DuPont debt sentence.
- **Debt and assets on different dates.** The debt share can divide a year-end debt by a later quarter's assets (20 of 63 companies). The text does not give the dates.
- **A funded share just under 100%** is shown as 100%, because the figure is rounded to a whole percent. The Ledger text still describes the shortfall.

**Found in Phase 6C.2A.2 (interpretation wording), not fixed:**
- **Derived total liabilities can hide noncontrolling interests (Data).** Where a filer gives no total, the pipeline uses assets − equity. The balance check then passes by construction, and noncontrolling interests are counted as liabilities.
- **Which equity was filed (Data).** The resolver takes parent equity first and total equity second, but the company file does not say which. Record the tag, and collect noncontrolling and redeemable interests.
- **A dated zero for debt (Data).** CME shows total debt of 0 as of 2025-12-31 beside interest expense of $174.4M. The text repeats the figure it is given. Check the debt mapping.
- **Summary with too few ratings (V-03).** With fewer than four ratings and no failed check, Summary names no missing figure. Its verdict wording ("a healthy, well-run business") also belongs to V-03.

**Found in Phase 3C (input parsing, units and dates):**
- **Cross-format paste confirmation (§8.1):** needs approval. In `eu` mode, pasting a US-formatted "331,839" reads as 331.839, as that format defines.
- **Settings, asset return and volatility overrides:** done in the Phase 6C.2A.1 supplement.
- **Retirement years:** fractional years are accepted, as before. Whether the engine should require whole years belongs to the retirement correction (M10).
- **Export `ageDays` and the frozen `priceNote`** ("price is N days old" in `mapCompany`): both are ignored by the UI since Phase 3C. Drop them from the export when the schema next changes (pipeline phase).
- **Large figures in millions or thousands:** Valuation and LBO tables show every digit ("$1,293,763M"). These values are correct, so this is a readability item for the visual redesign (Phase 7).
- **M&A "Earnings rise by":** still shows the target's net income alone (A3, Phase 2). The unit is now shown with it. **Done in Phase 4D:** the change is net of financing costs and synergies.
- **Currency symbol:** cosmetic by design. Published Screener money is always "$" because the data is in US dollars. A real currency setting would need conversion, which is not planned.

**Found in Phase 3D (ratio correctness):**
- **Bank and insurer metrics** (net interest margin, efficiency ratio, capital ratios, combined ratio, medical cost ratio): need XBRL concepts the resolver does not map; until then banks and insurers get no verdict (CALCULATION_SPEC §3.6).
- **Diversified financial companies:** classification uses the primary SIC code only, so a health insurer with a large services business, or a bank with a large asset-management arm, is treated as an insurer or bank as a whole. Segment-level classification needs segment data.
- **ROIC and interest coverage for banks and insurers:** shown unrated, not Not meaningful, because the specification does not list them. Interest is a bank's cost of goods, so coverage says little; decide when bank metrics are specified.
- **True effective tax rate for ROIC:** needs income-tax expense and pre-tax income from the pipeline (`IncomeTaxExpenseBenefit`); the proxy stays disclosed until then.
- **Sector statistics computed before Phase 3B** (the committed data) include negative-equity rows in ROE ranks and banks in the Financial Services EV/EBITDA statistics. The app removes the affected rows' own values and percentiles but cannot recompute the other rows' ranks; a refresh with the Phase 3B pipeline fixes it.
- **Vantage hand-entered companies:** bank or insurer rules apply only to a company filled from its ticker; there is no control to mark a hand-entered company as a bank.
- **Valuation tab for companies without capex or cash** (JPM): the whole tab, multiples included, waits for the DCF inputs. The multiples could be shown on their own.
- **Peer-group methodology and percentile display** (PRODUCT_SPEC P4): small samples are now descriptive only; showing in-sector percentiles in the UI and a peer-group method remain for the educational and peer phases.
- **Benchmark for beta:** an index series (or a cap-weighted universe return) would allow a conventional market beta; the current measure is labelled for what it is.

**Found in Phase 3E (DCF methodology):**
- **Income-tax expense in the pipeline.** At the default assumptions the DCF asks for a tax rate for 36 committed companies: 30 derive a negative rate from `(OI − I − NI)/(OI − I)` (non-operating gains, e.g. AMZN −34.9%, regulated utilities); the other 6 have a pre-tax loss or lack operating or net income. Collecting `IncomeTaxExpenseBenefit` and pre-tax income would replace the proxy (also ROIC, §3.3).
- **Interest expense coverage.** 17 committed companies with debt have no interest figure (AAPL among them), so their DCF waits for one. Resolver coverage of interest concepts, or interest paid from the cash flow statement, would close most of it.
- **Working-capital change and a true EBIT-based FCFF** need two balance sheets; the OCF-based approximation carries one year's working-capital swing and stock-based pay forward.
- **Cash and capital structure:** short-term investments, leases, minority interests, preferred stock and pensions are not in the bridge (the approved inputs are total debt and cash and equivalents); diluted shares are not available.
- **Per-company DCF assumptions** (PRODUCT_SPEC: keyed to the company or preset) and named scenarios: one active set is persisted; overrides clear on a company change.
- **Valuation for banks and insurers** (dividend discount or excess-return model) and a DCF for brokers whose debt is operating.
- **Mid-year discounting, a fade from explicit growth to terminal growth, and a normalised-margin build** were left out to keep the model unchanged beyond the corrections.
- **Valuation tab when the DCF is not available:** the multiples card is unaffected, but the sensitivity grid and build-up are hidden; an explanatory layout belongs to the educational phase.

**Found in Phase 3F (LBO methodology):**
- **Returns do not depend on the company.** Price and debt are multiples of EBITDA and conversion is one fixed rate, so every company gives the same return at the same assumptions (the sample company and MSFT both show 18.3%); the company sets only the scale and the sources-and-uses split. The company's own FCFF ÷ EBITDA (median 0.70 over 65 committed companies) is shown beside the conversion input but not applied. Seeding conversion, leverage capacity or the entry multiple from the company or its sector is a product decision.
- **D&A coverage.** 18 committed companies (13 in the candidate) have operating income but no D&A, so their LBO waits for a typed EBITDA (before Phase 3F they got OI × 1.15); 31 (30) lack operating income. 96 committed companies have D&A above 15% of OI, where the old proxy understated EBITDA (MSFT 202.2 B vs 187.7 B).
- **Fuller operating model.** Taxes with an interest shield and loss carry-forwards, capex and working capital from the statements, revenue-driven projections, multiple tranches with mandatory amortisation, a minimum cash balance, interest on cash, commitment fees, financing fees amortised over the hold, dividends or recapitalisations (which would need a multi-cash-flow IRR), management rollover, and average-balance interest are not modelled (disclosed in the tab).
- **Cash-first shortfall step is unreachable today.** Cash accumulates only after all debt is repaid, when interest is zero and operating cash is positive, so with constant growth no later shortfall can draw on it. The step and its invariant are kept and tested for when year-by-year growth or a minimum cash balance arrives.
- **Purchase price vs market value.** The entry multiple applies to the latest year's EBITDA; the tab does not compare the implied equity value with the market capitalisation (a takeover premium check).
- **Brokers** are computed as other companies although part of their debt is operating (as for the DCF).
- **Return bands** (20% / 12%) stay illustrative; no sourced hurdle rate.

**Found in Phase 3G (portfolio engine):**
- **Asset assumptions are unsourced.** Whether each `assets.ts` return is an arithmetic mean or a CAGR is still unrecorded (CALCULATION_SPEC §2.2); option B treats all as arithmetic.
- **Heavy tails.** The lognormal baseline has no fat tails or joint crashes. A finite-mean heavy-tailed model (normal mixture, regime switching, or a multivariate t with a shared scale applied to bounded simple returns) needs a specification and calibration tests.
- **Monthly steps.** Supported by the engine (`stepsPerYear`) and tested, not exposed: about 2 s for 13 assets × 30 years × 10,000 paths in Node. A Web Worker or a lower path count at monthly resolution would make it interactive.
- **Exact frontier.** Still a sampled approximation (CALCULATION_SPEC §2.10); near the all-stock corner the best sampled mix at a given risk can trail a brute-force mix by up to 14 bp (the drawn line is within 6 bp).
- **Retirement volatility.** ~~The Ledger still receives the old √(wᵀΣw) over log volatilities.~~ Resolved in Phase 3H: `legacyLogVolatility` removed; the Ledger projects on the full portfolio model.
- **Narrow viewports.** At 800 × 600 the lower Stress Test cards overlap (already so in the Phase 3F build); a layout issue, not touched here.
- **Settings default path count** applies until the user picks a count on the Stress Test, which is then remembered with the seed; Reset in Settings does not clear the remembered count.
- **CALCULATION_SPEC header** still says nothing in it is implemented; the per-section statuses are current.

**Found in Phase 3H (stress scenarios and retirement):**
- **Scenario declines are unsourced.** The per-asset table in `crashes.ts` is round numbers (for example TIPS −2% in 2008, REITs and gold in one table). Sourcing each value, or a licensed monthly series for a historical mode, is what would let any scenario be called historical.
- **Inflation default (PRODUCT_SPEC P1).** 2%, citing the Federal Reserve's longer-run PCE goal as a target, not a forecast; bounds −2% to 15%. **Approved after Phase 3H.**
- **CLAUDE.md** in the main checkout (untracked) already drops the −23% diversified 2008 figure; nothing in the branch repeats it.
- **Sequence experiments (Phase 4).** An interactive view that replays one simulated path's returns in a different order, or puts a stress scenario in the first retirement years, would show sequence risk directly. The engine's deterministic core (`projectPath` with any growth function) already supports it.
- **Scenarios inside retirement.** Stress scenarios are not yet applied to the retirement plan (for example a 2008-style shock in the year of retirement).
- **Withdrawal rules.** Only constant real spending is modelled; guardrail or percentage-of-balance rules, and spending that changes during retirement, are not.
- **Linked contribution** assumes the whole savings run rate goes to retirement until the user types a lower amount; the Goals tab says so and shows the remainder.
- **Hero label wrap.** At 1440 px the Stress Test hero label wraps after "REBALANCE" (same text as the 3G build).
- **Default plan reads alarmingly.** With the sample budget the linked spending is $102,787 a year against a $100,000 portfolio, so the default success rate is 4%. It is the honest result of the sample data; Phase 4 content may want a gentler sample.

**Found in Phase 3I (company universe and data coverage):** evidence and counts are in DATA_COVERAGE_SPEC §9.
- **Exporter inclusion rule (C9): decided, publish with blanks; implemented.** Every processed company has a company file and a Screener row with reasons for its blanks. The Stage A gate now passes.
- **Revenue tag defect (C11, review queue Q1): highest priority, and it affects the committed dataset.** When a filer reports both an ASC 606 contract-revenue tag and `Revenues` for the same period, the resolver takes the contract tag, which for many filers is a subset.
  - 44 companies differ from `Revenues` by more than 10% in the same 10-K; 32 candidate company files are affected.
  - In the committed `public/data`: BLK, HUM, NTRS, SF, VIRT, WMB and DHR (DHR on a 2018 comparison).
  - Examples: CHTR $0.889B against $54.774B (FY2025), HUM $5.8B against $129.7B.
  - It also feeds growth: the Screener's CHTR −5.5% comes from the component series.
  - The gate cannot see it, because each figure is consistent with its own tag. A fix changes the resolver's revenue method, so it needs per-filer evidence (which line is the income statement's top line) and fixtures.
  - **Interim, implemented (resolver rule 7):** where the same filing reports `Revenues` for the same period and it disagrees with the chosen tag by more than 0.5%, revenue is withheld as `unresolved` with both values and the accession. 64 candidate companies are affected, CHTR included. This removes the wrong figures; it does not restore revenue. Restoring it per filer is still C11.
  - **Noncritical:** rule 7 also withholds revenue where the difference is legitimate and small (utilities and energy companies whose `Revenues` adds non-contract revenue such as alternative-revenue programmes or derivatives, 0.6–5%). Each needs the per-filer mapping review to publish the right total.
- **Vantage balance check and noncontrolling interests.** CLX: assets − liabilities = $0.121B against parent equity of −$0.039B, so the balance check fails. Since Phase 6C.2A.2 the message says what could account for it, without choosing. The cause is not confirmed; the check can allow for noncontrolling interests once they are collected.
- **Successors and spin-offs (C8): implemented.** A shorter history is accepted only with a reviewed corporate event its own filings confirm (DATA_COVERAGE_SPEC §9.7); the global guard is unchanged and histories are never combined. Remaining, noncritical:
  - SN (20-F to 10-K) waits for C2;
  - each new event file row needs a reviewer, like the mapping registry (C7);
  - at Stage B scale the event file must be built from SEC filing indexes (Form 10 and 8-K12B searches), not by hand.
- **Split-tag series (review queue Q2).** Quarters filed under one tag and the year under another (PPG interest), so no fourth quarter and no TTM. Affects 11 concepts, up to 26 companies each.
- **CHTR revenue (Q1).** Now withheld (rule 7) instead of $0.889B; publishing its $54.774B total needs the income-statement presentation (C11).
- **Coverage report counts.** It now reconciles registry outcomes, securities (companies plus share-class aliases) and both exporters, and exits non-zero when they do not balance.
- **Filed effective tax rate as the DCF default (C10)**, and as the ROIC rate (§3.3): a method change. Valuation only offers it today.
- **Per-class market cap (C6).** Vantage uses price × the filer's total common shares for 18 single-listed companies whose vendor cap disagreed. Verifying equal economic rights per class needs the cover-page class data planned for Stage B.
- **Stage B prerequisites:**
  - share-class classification from `dei:Security12bTitle`;
  - a licensed size ranking;
  - ~11 GB of raw SEC documents, or a streaming parse of the bulk zip;
  - off-repository distribution.
- **Exporter skip message.** Superseded by C9: the only remaining skip is for a missing balance sheet, and its message says the gate will refuse the dataset.
- **Screener at 500 rows.** 793 KB raw, 153 KB gzip, parse 1.7 ms. Fine now; at ~3,000 rows, virtualised rendering and a split file are UI and distribution work (DATA_COVERAGE_SPEC §6.6).

**Found in Phase 4A (educational framework):**
- **Stat card layout (Phase 7):** an open explanation in the narrow 5th-percentile card makes the cards beside it tall.
- **Content review:** the pilot wording still needs the finance review in EDUCATIONAL_CONTENT_SPEC §10.

**Approved future ideas (recorded in Phase 4A; for consideration, not requirements):**
- **Home screen philosophy (Phase 7):** encouraging, curiosity-driven messaging. Keep the phrase "Spire should teach through curiosity, not curriculum."
- **Portfolio presentation:** show nominal projected wealth beside its equivalent in today's dollars, with the inflation assumption visible. Keep the existing nominal/real switch.
- **Asset-specific explanations:** why each asset class behaves as modelled. Examples: zero-interest checking keeps its nominal balance but loses purchasing power under positive inflation; REITs in a financial crisis can be affected by property valuations, financing conditions, leverage and economic activity. Keep REIT performance distinct from residential home prices.
- **Contribution and diversification:** which assets contribute to gains, losses and risk. Keep return attribution separate from risk attribution, and reconcile both to the actual portfolio method, including rebalancing.
- **Cross-module insights:** portfolio return and risk drivers; Vantage performance and peer differences; DCF sensitivities; LBO return drivers; M&A accretion and dilution; Ledger spending and savings outcomes; Accounting Lab transaction effects.
- **"What changed?":** compare results before and after a changed assumption (builds on EDUCATIONAL_CONTENT_SPEC §6).
- **Advanced valuation environment (separate product idea):** integrated operating models, several valuation methods, scenario and sensitivity analysis, football field charts.

**Found in Phase 4B (Portfolio education):**
- **Phone width, Stress Test layout (Phase 7; predates 4B):** at 375 px the grid sizes only three of its seven stacked rows, so cards overlap and the page is 216 px wider than the screen. It happens with the explanations hidden too, and makes open panels hard to read on phones. `grid-template-rows: none; grid-auto-rows: max-content; flex: none` in the mobile rule sized every row when tried in the browser.
- **Page height (Phase 7):** the closed triggers add about 160 px to the Stress Test at 1440×900.

**Found in Phase 4D (M&A, Ledger and Screener education):**
- **Peer comparison methodology (from Phase 4C, to standardize):** the Health tab's sector net-margin median excludes the company itself (`peerContext.ts`), while the Valuation tab's sector and industry tables use published statistics that include it. Choose one method and label it in both places.
- **M&A premium with no target price:** `runMna` returns a premium of 0 and the offer field reads "0.0% premium". The explanation says no premium can be measured; the engine and label are unchanged. It should be a missing value. **Done in Phase 6C.2A.4.**
- **M&A missing EPS:** standalone and pro forma EPS fall back to 0 when a share count is zero or less; accretion is correctly withheld. **Done in Phase 6C.2A.4.**
- **Screener provenance (§9):** rows carry no filing date or stale-input reason, so a blank cannot say why it is blank.
- **Phone width, Ledger (Phase 7; layout predates 4D):** the entry panel leaves almost no room for the content at 375 px.

**Found in Phase 5A (Accounting Lab engine):**
- **Decisions for Phase 5B** are listed in ACCOUNTING_LAB_SPEC §10.9 (balancing equity account, current/noncurrent debt, overpayments, paying declared dividends, linked depreciation, default tax rate, interest basis, cash flow line direction for raw entries, disclosure of unpaid dividends). **Decided and implemented in Phase 5B** (§11.2).

**Found in Phase 5B (Accounting Lab transaction mechanics):**
- **New tax policy to confirm:** tax paid in excess of the period's recomputed tax becomes an income tax receivable (ACCOUNTING_LAB_SPEC §11.3, C2). It follows from decisions 3 and 6 together but was not itself among the decisions.
- **Sandbox period rules to confirm:** at most 12 months of depreciation per asset and of interest per loan in the period; interest principal at most the original principal; prepaid coverage 1–12 months (§11.3, C5 and C6).
- **Interest principal after partial repayment** is trusted within the original principal (§11.11); a month-by-month outstanding-balance check would need dates or a schedule.
- *Phase 5C:* the tax receivable (C2) and the period rules (C5, C6) were approved as sandbox policies, and the interest-principal assumption is disclosed on the interest form, in the Records tab and in Assumptions (ACCOUNTING_LAB_SPEC §12.3).

**Found in Phase 5C (Accounting Lab interface):**
- **Browser tests in CI:** approved and added in Phase 5D (the `browser` job).
- **Undo history** is in memory only; the document itself persists.
- **Phone width:** usable, but every panel stacks in one long column.

**Found in Phase 4C (Vantage education):**
- **Phone width, Vantage (Phase 7; layout predates 4C):** the input sidebar covers the content at 375 px until collapsed, and the content column is then about 200 px wide, so open panels are very long.
- **Historical context:** only revenue growth is published by year; margin, return and leverage trends need multi-year inputs (CALCULATION_SPEC §3.7).
- **Content review:** the Portfolio wording has not had the finance review in EDUCATIONAL_CONTENT_SPEC §10.
