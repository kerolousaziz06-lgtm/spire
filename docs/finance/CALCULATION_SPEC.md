# Spire calculation specification

**Status:** Phase 2 specification. Nothing in this document is implemented yet. It describes the methodology each calculation must follow once corrected, and records the current behaviour it replaces.

**Source of findings:** the Phase 1 audit (`SPIRE-PHASE-1-AUDIT.md`). Finding IDs (D1, V1, M1 …) refer to that report.

**Related documents:** [REMEDIATION_PLAN.md](../product/REMEDIATION_PLAN.md) (what changes, in what order), [TESTING_STRATEGY.md](TESTING_STRATEGY.md) (how each change is verified), [EDUCATIONAL_CONTENT_SPEC.md](../product/EDUCATIONAL_CONTENT_SPEC.md) (how results are explained).

## How to read this document

Each calculation is given a status:

| Status | Meaning |
|---|---|
| **Correct** | Current implementation is right. Only disclosure or labelling changes, if any. |
| **Specified** | The intended method is decided and written here. Ready to implement. |
| **Needs approval** | Alternatives are documented and one is recommended, but the choice changes results students see. Do not implement until the product owner approves the recommendation. |
| **Needs investigation** | The correct behaviour depends on facts not yet established (data availability, licensing, source values). Do not implement until the investigation is done. |

Benchmarks and default values: this document **does not set** any financial benchmark or default (inflation rate, equity risk premium, sector thresholds, verdict bands) that the repository does not already contain. Where one is needed, the spec says so and marks it **Needs approval**, with the requirement that the chosen value cite a source.

---

## 1. Conventions that apply everywhere

### 1.1 Value states

Every computed figure is in exactly one of four states. The UI must show them differently and never substitute 0 for the last three.

| State | When | Display | Example |
|---|---|---|---|
| **Available** | Inputs present and the result is interpretable | The number, plus rating if rated | Net margin 24.0% |
| **Not available** | A required input is missing | "Not available" + which input is missing | ROIC with no interest expense |
| **Not meaningful** | The arithmetic works but the result cannot be interpreted normally | "Not meaningful" + one-line reason | Debt-to-equity when equity is negative |
| **Not defined** | The formula has no finite answer | "Not defined" + reason | Gordon terminal value when discount rate ≤ terminal growth |

"Not meaningful" and "Not defined" are never rated (no strong / average / weak), are excluded from scores and verdicts, and are excluded from Screener numeric filters and sorts (sorted last, like nulls today).

### 1.2 Units, currency and periods

- **Money in Vantage and M&A** is in the user's display unit (ones, thousands, millions, billions) and currency symbol from Settings. Every money figure on screen carries its unit suffix and currency symbol from one shared formatter (see §8). No hard-coded `$` or `B`.
- **Money in the Screener** comes from the pipeline in US dollars (ones) and is formatted with automatic suffixes (K, M, B, T). This is already the case and is correct.
- **Rates** are stored as decimals (0.07) and displayed as percentages (7.0%).
- **Every flow figure carries a period label:** TTM (trailing twelve months, sum of the four latest quarters), FY (latest fiscal year), or "annual" when a TTM was unavailable and the annual figure was used. Every balance-sheet figure carries an "as of" date.

### 1.3 Signs

- Capital expenditure is entered as a positive number (current convention, kept).
- Interest expense is entered as a positive number. A negative entry means net interest income (see §3.4).
- Accounting-style parentheses `(4,200)` mean −4,200 (see §8).

---

## 2. Portfolio Stress Test

Files: `src/lib/montecarlo.ts`, `src/lib/risk.ts`, `src/lib/assets.ts`, `src/lib/crashes.ts`, `src/lib/retirement.ts`, `src/lib/settings.ts`, `src/modules/StressTest.tsx`, `src/components/RetirementCard.tsx`.

### 2.1 Monte Carlo engine: what stays

**Status: Correct (keep).** The engine simulates annual log returns for each asset:

```
r_log[a,t] = (μ_a − σ_a²/2) + σ_a · z[a,t]
value[a,t] = value[a,t−1] · exp(r_log[a,t])
```

where `z` is a correlated draw: independent Student-t draws (degrees of freedom from the tail-severity setting, rescaled to unit variance) multiplied by the Cholesky factor of the repaired correlation matrix (nearest positive-semidefinite, eigenvalue floor 0.01). Long-run asset-class assumptions in `assets.ts` remain the baseline (product decision: risk assumptions).

### 2.2 What "expected return" means (M1)

**Status: Needs approval.**

**Current behaviour.** The input `expReturn` (e.g. 0.07) is used as μ in the formula above. Under normal draws, `E[exp(r_log)] = e^μ`, so the arithmetic mean annual return is `e^0.07 − 1 = 7.25%`, not 7%. The median compound annual growth rate is `e^(μ − σ²/2) − 1`; for the S&P 500 assumption (7%, σ 15.5%) that is about 5.9%. Settings → About calls the 7% "the arithmetic input", which is approximately but not exactly true.

**Alternatives.**

| Option | Definition of the 7% input | Formula change | Effect |
|---|---|---|---|
| A. Keep as is, relabel | Continuously compounded expected log-growth of the mean (μ) | None | Arithmetic mean shown to users is 7.25%. The label must say so, which is hard to explain to students. |
| **B. Arithmetic mean of simple annual returns (recommended)** | `E[1 + R] = 1.07` | `μ = ln(1 + expReturn)` before the formula | The label "expected (average) annual return 7%" becomes exactly true. Median CAGR becomes `(1.07)·e^(−σ²/2) − 1`. All projected values fall slightly. |
| C. Geometric (median) return | `median CAGR = 7%` | `μ − σ²/2 = ln(1.07)` | Asset table values would need re-sourcing, because published long-run figures are usually arithmetic or CAGR and must be matched to the right definition. |

**Recommendation:** B, because the current asset table and Settings text already describe the inputs as arithmetic. **Implication:** the verified benchmark "100% S&P over 10 years annualizes to 6.03%" changes. The new expected value must be derived analytically and recorded in the test, not adjusted until it passes (see TESTING_STRATEGY §5).

**Needs investigation:** whether each value in `assets.ts` was originally sourced as an arithmetic mean or a CAGR. The repo does not record the source of each figure. If any are CAGRs, option B misstates them; document the definition next to each asset.

### 2.3 Volatility

**Status: Correct, needs disclosure.** σ is the standard deviation of annual **log** returns. The standard deviation of simple returns is slightly larger. The UI must call it "volatility (annual standard deviation of returns)" and the deeper explanation must state that it is measured on log returns.

### 2.4 Fat tails (M2)

**Status: Correct as implemented, needs disclosure; one item needs investigation.**

- The t draws are rescaled to unit variance, so σ keeps its meaning. Correct.
- The −σ²/2 drift correction makes the mean exact only for normal draws. For Student-t draws, `E[exp(σT)]` is infinite in theory; in a finite simulation the sample mean is finite but unstable. **Needs investigation:** measure the realised mean of simulated simple returns at each tail setting (seeded, large path count) and record the bias. If it is material, options are (a) disclose, (b) truncate draws at a stated bound, (c) calibrate the drift numerically per setting. No option is chosen yet.
- Draws are independent across assets before correlation is applied, so extreme years do not cluster across assets (no tail dependence). This is a model limitation; disclose it in the deeper explanation. A model with tail dependence (e.g. a multivariate t with a shared scaling variable) is a possible future improvement, **not specified**.
- Tails are symmetric: the "Severe" setting adds extreme up-years as well as crashes. Disclose.

### 2.5 Rebalancing (M3)

**Status: Needs approval.**

**Current behaviour.** The simulation is buy-and-hold (each asset compounds separately). The risk panel's volatility and Sharpe ratio assume constant weights, which is equivalent to continuous rebalancing. The two panels describe different portfolios.

**Intended behaviour.** Add a rebalancing setting with two values:

| Mode | Simulation | Risk panel |
|---|---|---|
| Buy and hold | Current behaviour | Must state it describes the starting weights only |
| Rebalance annually | At each year-end, reset holdings to target weights: `V_t = V_{t−1} · Σ_a w_a · exp(r_log[a,t])` | Consistent with the simulation |

**Decision needed:** which mode is the default. Recommendation: annual rebalancing, because it makes the fan chart and the risk panel describe the same portfolio. Transaction costs and taxes on rebalancing are not modelled; disclose.

### 2.6 Percentiles and outcome labels (M5)

**Status: Specified.**

- Percentiles are computed by nearest-rank on the sorted array of path values for each year (current method in `montecarlo.ts` `percentile`). Keep the method; document it.
- Labels: "5th percentile" and "95th percentile", each with the plain-language line "1 in 20 simulated paths ended below this" and "1 in 20 ended above this". The words "worst case" and "best case" must not be used.
- The 5th percentile is close to a value-at-risk figure; the deeper explanation may say so but must not label it VaR without stating horizon and confidence.

### 2.7 Probability of loss (M6)

**Status: Specified.** `probLoss = (paths with final value < starting value) / paths`. This is a **nominal** loss probability. When an inflation assumption is set (see §6.2), also show a **real** loss probability: final value < starting value × (1 + i)^years. Label both explicitly.

### 2.8 Maximum drawdown (M4)

**Status: Specified (label); monthly simulation needs investigation.**

- Current method: for each path, the largest peak-to-trough fall measured on **year-end values**; the figure shown is the median across paths. This understates intra-year falls.
- Intended: rename to "Median year-end drawdown" and explain that intra-year falls are larger.
- A monthly-step simulation would give a truer drawdown at about 12× the computation. **Needs investigation:** performance at 10,000 paths × 30 years × 12 months × 13 assets in the browser.

### 2.9 Sharpe ratio

**Status: Correct, needs disclosure.**

```
Sharpe = (E[R_p] − r_f) / σ_p
E[R_p] = Σ w_a · expReturn_a          (arithmetic, from starting weights)
σ_p    = sqrt(wᵀ Σ w)                 (repaired correlation matrix)
```

It is an ex-ante figure built from assumptions, not a measured historical ratio. The risk-free rate comes from Settings (default 2%, already in the repo). If option B of §2.2 is adopted, `expReturn` keeps its arithmetic meaning and the formula is unchanged.

### 2.10 Efficient frontier (M9)

**Status: Specified (labelling); exact optimisation needs approval.**

- Current: about 800 random portfolios (Dirichlet weights) plus a line through the best return in each of 24 risk buckets. The user's portfolio can plot above this line because the sample misses corner portfolios.
- Intended now: label the line "best of the sampled portfolios", not "efficient frontier"; include the single-asset corner portfolios in the sample so the line cannot sit below them; fix the y-axis scaling so it works with negative returns (`min*0.9` breaks when min < 0).
- **Needs approval:** replacing the sampled line with an exact long-only mean-variance frontier (quadratic programming). This would need either a hand-written solver or a new dependency.

### 2.11 Randomness (M7)

**Status: Specified.** Use a seeded generator so that the same scenario always gives the same numbers, and changing only the horizon or path count reuses the same random draws (common random numbers). The seed is per scenario and can be re-rolled by the user with an explicit control. `verify:math` already uses a seeded PRNG; the app should use the same generator.

### 2.12 Crash replay (M8)

**Status: Specified (illustrative mode); historical mode needs investigation.**

**Current behaviour** (`crashes.ts`): each asset category falls by a fixed percentage to a trough at a fixed month, then follows an eased curve to an end level of `max(1.02, 1 + 0.15 · decline)`. Every asset therefore ends at least 2% above its start, and "recovered in N years" always exists.

**Intended behaviour (illustrative mode):**

1. Title each scenario "Illustrative stress scenario" with the event name, not "historical replay".
2. Remove the 1.02 floor and the `0.15 · decline` rule. The end level of each category becomes an explicit per-event parameter shown in the assumptions panel. Until a value is sourced, the end level equals the trough level plus a stated partial recovery **that is never forced above the start**. **Needs approval:** the rule for unsourced end levels. Recommendation: end at the trough level (no assumed recovery), so the scenario shows the shock only.
3. Assets with a zero decline and zero return (cash in checking) stay at exactly 1.00. They do not earn anything.
4. Recovery time is reported only if the path reaches its starting value within the scenario window. Otherwise show "Not recovered within the N-month window".
5. Settings overrides do not apply to stress scenarios; say so.

**Values that need sourcing:** the per-category decline table (for example TIPS 2008 is set to 2%, REITs and gold are blended into one "alt" category). The spec does not supply replacement numbers. Each value must be sourced before it is presented as describing the event.

**Historical mode (Needs investigation):** real month-by-month total-return series for each asset class. Requires a data source whose licence allows redistribution in a public static site, and a mapping from Spire's 13 assets to index series.

### 2.13 Historical risk mode

**Status: Needs investigation.** The pipeline already exports measured volatility, return and beta per company (`public/data/risk.json`, 2 years of daily prices). These are single stocks, not asset classes, and 2 years is a short window. A historical mode for the Portfolio module would need asset-class price series (index or fund prices), which the pipeline does not collect. The mode must show its source, window and limitations, and must stay separate from the baseline assumptions (product decision).

---

## 3. Vantage: ratios and company health

Files: `src/lib/analysis.ts`, `src/modules/Vantage.tsx`, `src/modules/HealthTab.tsx`, `src/modules/SummaryTab.tsx`, `src/components/InputSidebar.tsx`, `src/components/SectorComps.tsx`, `src/components/MetricRow.tsx`, `src/components/ReconNotice.tsx`.

### 3.1 Ratio definitions

All flows are for the same period (TTM where the ticker data has it, annual otherwise). Balance-sheet figures are the latest available. Ending (not average) balances are used because only one balance sheet is available; this is disclosed.

| Metric | Formula | Not available when | Not meaningful when | Status |
|---|---|---|---|---|
| Gross margin | GP / Revenue | GP or revenue missing; revenue ≤ 0 | Financial-sector company (§3.6) | Correct |
| Operating margin | OI / Revenue | missing; revenue ≤ 0 | — | Correct |
| Net margin | NI / Revenue | missing; revenue ≤ 0 | — | Correct |
| ROE | NI / Equity | missing | **Equity ≤ 0** | Specified (V2) |
| ROA | NI / Total assets | missing | — | Correct |
| ROIC | OI·(1 − t) / (Debt + Equity − Cash) | interest expense missing (for t) | **Invested capital ≤ 0**; t outside [0, 1) | Specified (§3.3) |
| Current ratio | CA / CL | missing; CL ≤ 0 | Financial-sector company | Correct |
| Quick ratio | (CA − Inventory) / CL | missing | Financial-sector company | Correct |
| Cash ratio | Cash / CL | missing | Financial-sector company | Correct |
| Debt-to-equity | Debt / Equity | missing | **Equity ≤ 0**; bank (deposits make it uninformative) | Specified (V2) |
| Debt-to-assets | Debt / Total assets | missing | — | Correct |
| Interest coverage | OI / Interest expense | missing | **Interest ≤ 0** (§3.4) | Specified (V5) |
| Asset turnover | Revenue / Total assets | missing | — | Correct |
| FCF margin | (OCF − Capex) / Revenue | missing | Bank | Correct |
| Cash conversion | OCF / NI | missing | **NI ≤ 0** | Specified (V4) |
| DuPont | NM × AT × EM, EM = TA / Equity | as components | **Equity ≤ 0** (EM not meaningful) | Specified |
| P/E | Price × Shares / NI | missing | NI ≤ 0 (current: skipped; becomes "Not meaningful") | Specified |
| P/B | Price × Shares / Equity | missing | **Equity ≤ 0** | Specified |
| P/S | Price × Shares / Revenue | missing | — | Correct |
| EV/EBITDA | (Mcap + Debt − Cash) / (OI + D&A) | D&A missing | EBITDA ≤ 0; bank | Correct |

Shares are the cover-page basic count. Diluted shares are not available in the data; disclose that per-share and market-cap figures use basic shares.

### 3.2 Negative equity (V2, V3)

**Status: Specified.**

1. When shareholders' equity ≤ 0: ROE, debt-to-equity, the DuPont equity multiplier and P/B are **Not meaningful**, with the reason: "Shareholders' equity is negative (liabilities exceed assets), so ratios that divide by equity have no normal interpretation. This is common after large buybacks or accumulated losses."
2. ROA, debt-to-assets, margins and interest coverage remain meaningful and **rated** (they no longer depend on a flagged field).
3. The reconciliation rule `tl>ta` (total liabilities > total assets) is **no longer an error**. It becomes a new **information** severity: "Negative equity". Information issues never withhold ratings or the Summary verdict. The balance-sheet identity check (`identity`, A = L + E within 1%) remains an error and still catches inconsistent entries, including a positive equity entered alongside TL > TA.
4. Code implication: `ReconSeverity` gains a third value `'info'`; `unratableFields` continues to consider only `'error'`.

### 3.3 ROIC tax rate (V6)

**Status: Correct as an approximation; disclose.** `t = (OI − Interest − NI) / (OI − Interest)`. This treats everything between operating income and net income except interest as tax, so it absorbs other income, equity-method income and minority interests. When t is outside [0, 1), ROIC is Not meaningful (currently not guarded). The pipeline does not collect income-tax expense or pretax income; adding them would allow a true effective tax rate (**Needs investigation**: XBRL concept availability, e.g. `IncomeTaxExpenseBenefit`).

### 3.4 Interest coverage (V5)

**Status: Specified.**

| Interest expense entered | Debt | Result |
|---|---|---|
| > 0 | any | OI / Interest, rated |
| = 0 | 0 or missing | "No interest expense": not rated, shown as an information line |
| = 0 | > 0 | Not meaningful: "Debt is reported but interest expense is zero; check the figure" |
| < 0 | any | Not meaningful: "A negative figure means net interest income, so coverage does not apply" |

### 3.5 Cash conversion (V4)

**Status: Specified.** Not meaningful when NI ≤ 0: "Cash conversion compares cash flow to profit; with a loss, the ratio's sign and size are not interpretable."

### 3.6 Financial-sector companies

**Status: Specified (suppression); bank metrics need investigation.**

Detection uses the company's SIC code (present in every company file as `sic`). Ranges must be confirmed against the SEC's published SIC code list before implementation:

| Group | Indicative SIC ranges (to confirm) | Standard ratios to mark Not meaningful |
|---|---|---|
| Banks and thrifts | 6020–6036 | Gross margin, current, quick and cash ratios, debt-to-equity, EV/EBITDA, FCF margin, cash conversion |
| Insurance | 6300–6411 | Gross margin, current, quick and cash ratios, EV/EBITDA |
| Broker-dealers, exchanges, asset managers | 6200–6282 | Current, quick and cash ratios where the balance sheet is unclassified |
| Payment networks and other financial services | other 6xxx | None by default (standard metrics apply) |

Reason text: "Banks' and insurers' balance sheets are built from deposits, loans and policy reserves, so standard industrial ratios do not describe their health."

**Needs investigation:** sector-appropriate metrics (net interest margin, efficiency ratio, capital ratios, combined ratio for insurers). These need XBRL concepts the resolver does not map, and regulatory capital ratios are generally not in XBRL financial statements. Until then, financial companies show fewer rated metrics with the reason above, and no verdict is invented.

### 3.7 Industry-relative and historical context

**Status: Specified (display rules); new data needs investigation; rating combination needs approval.**

Product decision: show absolute performance alongside industry-relative and historical comparisons wherever data supports it; universal thresholds must not be the sole basis for a judgement.

**Data available today:**

| Source | Contents |
|---|---|
| `sectors.json` | Per sector: company count, EV/EBITDA quartiles, median P/E, P/S, EV/Revenue |
| `screener.json` rows | `net_margin_pct_in_sector`, `roe_pct_in_sector`, `growth_pct_in_sector`, `cheapness_pct_in_sector`, `sector_size` |
| `growth.json` | Up to 5 fiscal years of revenue per company |

**Not available:** sector medians for margins, liquidity, leverage, ROIC; any multi-year history other than revenue.

**Intended display for each rated metric:**

1. Absolute value (as today).
2. "General guideline" rating from the existing universal thresholds, labelled as a rule of thumb, not a verdict about the industry.
3. Sector comparison when the company has a sector and the sector has at least the minimum peer count: sector median and the company's percentile, with the peer count. Minimum peer count: the pipeline uses ≥ 3 for sector comps. **Needs approval:** whether 3 is enough to show a percentile (statistically weak); recommendation is to show the count prominently and keep 3.
4. History (when available): direction over the available years.

**Needs approval:** how the Summary combines guideline, sector and history into one judgement. Recommendation: the Summary's quality score uses sector-relative position when available and the guideline only when no sector comparison exists, and the Summary states which basis it used.

**Needs investigation:** extending `analytics.sql` `sector_comps` to export sector medians and quartiles for every rated metric, and exporting multi-year history of each input from `fact_current`.

### 3.8 Summary verdict (V10)

**Status: Specified.** The Summary must use the same DCF inputs as the Valuation tab (shared state; see PRODUCT_SPEC persistence) and display the inputs it used. If the DCF result is Not defined or Not meaningful, the Summary reports "valuation not available" rather than inventing a verdict.

---

## 4. Vantage: discounted cash flow

Files: `src/lib/dcf.ts`, `src/modules/ValuationTab.tsx`, `src/modules/SummaryTab.tsx`.

### 4.1 The methodological problem (V7)

**Current behaviour:** `baseFcf = max(0, OCF − capex)` is discounted at a rate labelled WACC, and net debt is then subtracted to reach equity value.

Under US GAAP, interest paid is included in operating cash flow, so `OCF − capex` is a cash flow **after** payments to lenders. It is close to free cash flow to equity (FCFE), missing only net borrowing. Discounting it at a WACC and then subtracting net debt charges for debt twice: once through the interest already deducted, and again through the debt subtracted. The clamp at zero also hides negative cash flows.

### 4.2 Alternatives

| | **FCFF approach** | **FCFE approach** |
|---|---|---|
| Cash flow | Free cash flow to the firm: cash available to **all** capital providers, before interest | Free cash flow to equity: cash available to shareholders, **after** interest and net borrowing |
| Formula with Spire's inputs | `FCFF = OCF + Interest × (1 − t) − Capex` | `FCFE = OCF − Capex + Net borrowing` |
| Discount rate | WACC (blend of cost of equity and after-tax cost of debt) | Cost of equity |
| Result of discounting | Enterprise value | Equity value directly |
| Bridge to equity | **Subtract net debt** (debt − cash) | **Do not subtract net debt** (already reflected) |
| Inputs Spire has | OCF, capex, interest expense, a tax rate estimate | OCF, capex. **Net borrowing is not collected.** |
| Fits existing UI | Yes: the EV → equity bridge and "Discount rate (WACC)" slider already exist | Needs a new "cost of equity" input and removal of the bridge |
| Teaching value | Shows enterprise vs equity value explicitly, which links to EV/EBITDA and the LBO tab | Simpler, but hides the EV concept |

Both are valid if applied consistently. The current implementation mixes them.

### 4.3 Recommendation: FCFF (Needs approval)

**Recommended method:**

```
t      = tax rate (see 4.4)
FCFF_0 = OCF + InterestExpense × (1 − t) − Capex
FCFF_y = FCFF_0 × (1 + g)^y                       y = 1..N
PV     = Σ FCFF_y / (1 + WACC)^y
TV_N   = FCFF_N × (1 + g_∞) / (WACC − g_∞)        only if WACC > g_∞ (see 4.6)
EV     = PV + TV_N / (1 + WACC)^N
Equity = EV − (Debt − Cash)
Value per share = Equity / Shares
```

Reasons: it matches the existing UI (WACC slider, EV → equity bridge), it connects to EV/EBITDA and the LBO, and Spire has all its inputs except a tax rate. FCFE would need net borrowing, which the pipeline does not collect.

**Do not implement any DCF change until this recommendation is approved.**

### 4.4 Tax rate for the FCFF add-back (Needs approval)

Spire has no income-tax-expense field. Options:

| Option | Rule | Drawback |
|---|---|---|
| a. Derived effective rate | Same as ROIC: `(OI − Int − NI)/(OI − Int)` | Absorbs non-operating items; can fall outside [0, 1) |
| b. User input | A visible "tax rate" slider in the DCF assumptions | Requires a default value, which must be sourced |
| c. a with b as override (recommended) | Default to (a) when it lies in [0, 1); otherwise require the user to set it | Slightly more UI |

Add income-tax expense to the pipeline later (§3.3) to replace (a).

### 4.5 Missing interest expense and negative starting cash flow

**Needs approval.**

- **Interest expense missing** (e.g. AAPL in current data): FCFF cannot be computed exactly. Options: (i) show the DCF as Not available until interest expense is entered; (ii) assume zero interest with a visible warning. Recommendation: (ii) only when total debt is zero or missing; otherwise (i).
- **Negative starting FCFF:** a constant-growth projection from a negative base projects growing losses, and the clamp to zero hides this. Remove the clamp. Recommendation: mark the DCF Not meaningful with the reason, and offer a "normalised starting cash flow" input so the student can enter their own estimate explicitly.

### 4.6 Terminal value edge cases (V8)

**Status: Specified (rules); minimum spread needs approval.**

- The Gordon growth formula is defined only when `WACC > g_∞`. When `WACC ≤ g_∞`, the terminal value is **Not defined**, and so are EV, equity value and value per share. The current behaviour (silently setting TV = 0) must be removed.
- Sensitivity grid cells where `WACC ≤ g_∞` show "n/a" with a tooltip, not a number.
- When `WACC − g_∞` is small and positive, values become very large (probe: $4.77 × 10¹⁸ per share at a 0.0-point spread due to floating point). Options: (a) treat any spread below a minimum as Not defined; (b) show the value but flag it when terminal value exceeds a share of EV (a 75% warning already exists). **Needs approval:** the minimum spread, if any. The spec does not pick a number.
- Slider ranges currently allow WACC 5% and g_∞ 4%, so the grid can reach WACC 3%, g_∞ 5%. Either constrain the grid to valid cells or show them as n/a (recommended: n/a, which teaches the constraint).

### 4.7 Verdict bands (V9)

**Status: Needs approval.** The hero verdict uses ±15% around the price; the sensitivity grid colours use ±10%. One shared constant must drive both. Neither value is sourced; both are conventions. Recommendation: use one value and display it ("within ±X% of the price counts as fair").

### 4.8 Display (V16)

**Status: Specified.** All DCF money figures use the shared formatter with the display unit and currency. The terminal-growth hint must not say "keep below GDP ~3%" without stating whether it means real or nominal GDP. Recommendation: "Long-run growth above the economy's growth rate cannot last forever", with the deeper explanation discussing real vs nominal.

---

## 5. Vantage: leveraged buyout

Files: `src/lib/lbo.ts`, `src/modules/LboTab.tsx`.

### 5.1 Current model (kept elements)

Entry EV = entry multiple × entry EBITDA; entry debt = leverage × entry EBITDA; fees = fee rate × entry EV; entry equity = EV − debt + fees. EBITDA grows at a constant rate. Each year, interest = rate × opening debt; cash for debt service = conversion × EBITDA − interest. Exit EV = exit multiple × exit EBITDA. Returns from a two-point cash flow (equity in at entry, out at exit).

### 5.2 Entry EBITDA (V11)

**Status: Needs approval.**

- Current: `max(1, OI × 1.15)`, even when D&A was entered.
- Intended: `EBITDA = OI + D&A` when both are present.
- When D&A is missing: options are (a) keep the 1.15 proxy, labelled "estimated" with its assumption shown; (b) mark the LBO Not available until D&A is entered; (c) let the student type entry EBITDA directly. Recommendation: (c) with (b) as the empty state. The pipeline's own views reject the proxy as an invented number (`analytics.sql` comment), so (a) contradicts the data layer.
- When EBITDA ≤ 0: the LBO is Not meaningful (remove the `max(1, …)` floor).

### 5.3 Cash flow, excess cash and shortfalls (V12)

**Status: Needs approval (shortfall method); rest Specified.**

```
CFADS_y = conversion × EBITDA_y − interest_y          (cash after interest)
if CFADS_y ≥ 0:
    repay     = min(CFADS_y, debt_opening)
    debt     -= repay
    cash     += CFADS_y − repay                        (excess cash accumulates)
if CFADS_y < 0:
    shortfall handled by the method below
```

Shortfall alternatives:

| Option | Rule | Effect |
|---|---|---|
| a. Revolver | Borrow the shortfall at the same rate; debt increases | Keeps the two-point return; teaches that losses add debt |
| **b. Cash first, then revolver (recommended)** | Use accumulated cash, then borrow the rest | Same as (a) but uses cash already built up |
| c. Equity injection | Sponsor contributes cash | Requires multi-cash-flow IRR (a root-finder) |

Excess cash earns nothing (assumption, disclosed). Exit: `exit equity = exit EV − debt + cash`.

### 5.4 Returns for wiped-out deals (V14)

**Status: Specified.**

- Equity holders have limited liability: `exit proceeds = max(0, exit EV − debt + cash)`.
- `MOIC = exit proceeds / entry equity` (≥ 0).
- `IRR = MOIC^(1/years) − 1`, which equals −100% when proceeds are 0.
- When proceeds are 0, show "Equity wiped out" with IRR −100% and MOIC 0.0×.
- When entry equity ≤ 0 (leverage plus fees exceed EV), returns are Not defined.

### 5.5 Value-creation attribution (V13)

**Status: Specified.** The parts must add exactly to the equity gain:

```
gain = exit equity − entry equity
     = [EBITDA growth at entry multiple]   (EBITDA_exit − EBITDA_entry) × entry multiple
     + [multiple change]                   EBITDA_exit × (exit multiple − entry multiple)
     + [net debt reduction]                (debt_entry − cash_entry) − (debt_exit − cash_exit)
     − [fees]                              fees
```

(Using proceeds = equity before the limited-liability floor; when the floor applies, show the attribution as unavailable with a note.) Fees appear as their own negative bar. A reconciliation test must assert the parts sum to the gain to the cent.

### 5.6 Hidden assumptions and labels (V15)

**Status: Specified.** The header reads "{years}-year IRR" from the hold slider. Cash conversion (0.55) and fees (2.5%) become visible inputs under an "advanced assumptions" control, with their current values as defaults (these are existing values, not new benchmarks). Disclose: no taxes are modelled separately (interest is not tax-deducted; conversion is an after-tax proxy), interest is charged on opening debt, and there is no minimum cash balance.

---

## 6. Ledger

Files: `src/lib/budget.ts`, `src/modules/Ledger.tsx`, `src/lib/retirement.ts`.

### 6.1 Cash-flow arithmetic

**Status: Correct (keep).** Category total = Σ its subcategories; total income = Σ income sources; savings = income − expenses; savings rate = savings / income (null when income is 0); overall rate across months = Σ savings / Σ income; runway = cash on hand / average monthly expenses. Verified in `verify:math` sections J and K.

### 6.2 Retirement projection (L1, M10)

**Status: Needs approval (model and defaults).**

**Current behaviour:** starting balance = cash on hand (the emergency fund); contribution = current savings run-rate × 12; spending = average monthly expenses × 12, held flat in nominal dollars for up to 75 years; return and volatility = the Portfolio's nominal assumptions; normal draws; 30 years of retirement fixed; spending deducted after the year's return.

**Principle:** do not mix nominal returns with spending in today's dollars (product decision).

**Alternatives:**

| | Real model (recommended) | Nominal model |
|---|---|---|
| Returns | Real: `(1 + R_nominal) / (1 + i) − 1` per year | Nominal |
| Spending and contributions | Constant in today's dollars | Grown by `(1 + i)^t` |
| Results | Shown in today's dollars | Shown in future dollars, plus a deflated value |
| Equivalent? | Yes, when inflation is a fixed assumption | |

Recommendation: compute in real terms, display "in today's dollars" as the primary view, and offer the nominal view as a toggle with both clearly labelled.

**Inputs (intended):**

| Input | Rule |
|---|---|
| Starting retirement savings | A separate input. Can be linked to the Portfolio total. **Never** the emergency fund (cash on hand stays in the runway calculation). |
| Annual contribution | Defaults to the current annual savings run-rate; editable |
| Spending in retirement (today's dollars) | Defaults to current annual expenses; editable |
| Inflation | A visible assumption. **Default value needs approval and must cite a source.** |
| Years in retirement | Editable (currently fixed at 30) |
| Return and volatility | From the Portfolio, using the return definition of §2.2 |

**Engine:** recommendation is to retire `retirement.ts` in favour of the Portfolio engine with contributions and withdrawals added, so the tail-severity setting, rebalancing and seeding apply consistently (Needs approval). If kept separate, it must use the same return definition and random generator.

**Not modelled (disclose):** Social Security or pensions, taxes on withdrawals, salary growth, changes in spending during retirement.

**Outputs:** success rate = share of paths whose balance stays above zero through the last year of retirement; median and 10th-percentile ending balance in today's dollars. The "median path" chart must show the per-year median across paths (not a single path closest to the median ending), labelled accordingly.

### 6.3 Typical spending bands (L2)

**Status: Needs approval.** The bands in `budget.ts` are rules of thumb without a cited source (the code says so). Spending below a band is currently rated "good" for every category. Options: (a) source each band; (b) relabel as "rough guide" and show position relative to the band without good/bad verdicts for essential categories (food, health, housing). Recommendation: (b) until (a) is done.

---

## 7. M&A

Files: `src/lib/mna.ts`, `src/modules/Mna.tsx`.

### 7.1 Formulas

**Status: Correct (keep).**

```
Offer value         = offer price × target shares
Premium             = offer price / target price − 1
Stock $             = offer value × %stock;  Cash $ = × %cash;  Debt $ = × %debt
New shares          = Stock $ / acquirer price
New interest        = Debt $ × debt rate
Forgone interest    = Cash $ × return on cash
Adjustments         = (Synergies − New interest − Forgone interest) × (1 − tax rate)
Pro-forma NI        = Acquirer NI + Target NI + Adjustments
Pro-forma shares    = Acquirer shares + New shares
Pro-forma EPS       = Pro-forma NI / Pro-forma shares
Accretion           = Pro-forma EPS / Acquirer EPS − 1   (null when acquirer EPS ≤ 0)
Break-even offer    = (T_NI + Syn(1−t)) / (A_EPS·%stock/A_price + (r_d·%debt + r_c·%cash)(1−t))
```

Re-derived in the Phase 1 audit; correct. Verified in `verify:math` section G.

### 7.2 Disclosures and display (A1–A3)

**Status: Specified.**

- State on screen what is not modelled: target's existing debt and its refinancing, transaction and financing fees, purchase-price allocation (amortisation of acquired intangibles, write-ups), integration costs, synergy phase-in. Premium is measured against the current price, not an undisturbed price.
- All money via the shared formatter with units (fixes "$132" for $132B).
- When accretion is null, the message names the actual cause: missing input, deal mix not summing to 100%, or acquirer EPS ≤ 0.
- "Earnings rise by …" must show the net change in earnings after financing costs (= Target NI + Adjustments), not target NI alone.

### 7.3 Extensions

**Status: Not specified.** Target net debt, fees and amortisation of intangibles are the most common reasons a real deal's accretion differs from this model. Adding them is a scope decision (Needs approval); each would need its own formula section here before implementation.

---

## 8. Input parsing and display units

Files: `src/components/InputSidebar.tsx`, `src/lib/format.ts`, `src/lib/tickerFetch.ts`, `src/lib/settings.ts`.

### 8.1 Number parsing (V1)

**Status: Specified.**

**Current behaviour:** the last separator in the string is treated as the decimal mark, so "331,839" → 331.839 and "(4,200)" → 4.2.

**Intended behaviour:** parsing follows the **number-format setting** (`us`: comma thousands, dot decimal; `eu`: dot thousands, comma decimal). It never guesses from the string.

1. Trim whitespace; remove the currency symbol and non-breaking spaces.
2. A value in parentheses is negative. A leading `-` or Unicode minus `−` is negative.
3. Remove thousands separators for the active format, but only where they group exactly three digits; otherwise the input is invalid.
4. Convert the decimal mark to `.`.
5. If the result is not a finite number, keep the field's previous value and show an inline message ("Couldn't read this number. Use 1,234.5 format" for `us`). Never silently store a different value.

| Input | `us` result | `eu` result |
|---|---|---|
| `331,839` | 331839 | invalid (comma is the decimal mark, "331,839" = 331.839) |
| `1,234,567` | 1234567 | invalid |
| `1.234,56` | invalid | 1234.56 |
| `(4,200)` | −4200 | −4.2 |
| `−12.5` | −12.5 | invalid |
| `12,5` | invalid (not a group of 3) | 12.5 |

**Needs approval:** in `eu` mode, "331,839" is a valid decimal (331.839). This is correct for that format, but users pasting US-formatted filings in `eu` mode will get a 1,000× error. Recommendation: when a pasted value matches the other format's thousands pattern, show a confirmation ("Did you mean 331,839?").

### 8.2 Display units (V16, A1)

**Status: Specified (formatter); rescaling behaviour needs approval.**

- One formatter, `formatMoney(value, { unit, currency })`, used by Vantage, Valuation, LBO, Summary and M&A. It appends the unit suffix (K, M, B) and currency symbol from Settings.
- Ticker fills already scale figures into the display unit. When the user changes the unit **after** entering figures: options are (a) label only (current: the numbers are reinterpreted, a silent 1,000× change); (b) rescale stored figures; (c) ask. Recommendation: (c).

### 8.3 Price age (D2)

**Status: Specified.** Compute age in the browser: `ageDays = today − price.asOf` (calendar days). Remove reliance on the exported `ageDays`. Show the stale style when age exceeds the existing 7-day threshold already in the code.

---

## 9. Screener and data pipeline

Files: `ingest/schema.sql`, `ingest/analytics.sql`, `ingest/resolver.py`, `ingest/export_analytics.py`, `api/_lib/mapCompany.ts`, `src/lib/screener.ts`, `src/modules/Screener.tsx`.

### 9.1 Stale TTM figures (D1)

**Status: Specified (guard); root cause needs investigation.**

**Current behaviour:** the `ttm` view sums the latest four quarters for each concept with no limit on how old they are. `mapCompany.ts` blanks any figure more than `STALE_DAYS = 400` days behind the rest of the filing; the Screener does not. 47 metric/company cases were found (e.g. MA net income from 2014, AVGO from 2019).

**Intended behaviour:**

1. The screener's flows apply the same staleness rule as `mapCompany.ts`: a concept is excluded when its `as_of` is more than 400 days behind the company's reference date. The reference date must be defined identically in both places (the definition in `mapCompany.ts` is authoritative). One shared constant, documented in both files.
2. Excluded concepts produce NULL, so dependent ratios (P/E, margins, ROE, ROA) become Not available, consistent with Vantage.
3. Export `flows_as_of` and the balance-sheet `as_of` per row so the UI can show dates.
4. **Needs investigation:** why the resolver selects a tag whose latest value is years old (e.g. `NetIncomeLoss` for MA ends in 2014 while a newer tag likely carries current figures). The fix may be in tag priority (prefer the tag with the most recent value among equally valid tags). This must be investigated per affected company before changing `resolver.py`.

### 9.2 Negative equity in the Screener (S1)

**Status: Specified.** When equity ≤ 0, `debt_to_equity` and `roe` are NULL in the export, and the row carries `negative_equity: true`. Numeric filters exclude these rows (as for any NULL); the UI shows "n/m" with a tooltip. Sector percentile ranks for ROE exclude negative-equity rows.

### 9.3 Periods and labels (D3)

**Status: Specified.** Column headers state the basis: "Revenue (TTM)", "Revenue growth (latest FY)", "Net margin (TTM)", "P/E (TTM)". Balance-sheet-based metrics show the balance date on hover.

### 9.4 Three-year CAGR gap (D3)

**Status: Specified.** `cagr_3y` is computed only when the earlier period end is within a tolerance of exactly three fiscal years before the latest (e.g. 3 × 365 ± 45 days; the tolerance needs approval). Otherwise NULL.

### 9.5 Cash definition for EV (D3)

**Status: Needs approval.** The pipeline prefers cash and equivalents excluding short-term investments; the Vantage input hint tells users to include them. One definition must be chosen and applied in the resolver, the EV formula and the hint. **Needs investigation:** availability of `CashCashEquivalentsAndShortTermInvestments` across the 189 companies.

### 9.6 Beta and volatility (D4)

**Status: Correct as computed, needs labelling.** Beta is measured against an equal-weighted average of the 189-company universe over about 2 years of daily returns. Label "Beta vs Spire universe (equal-weighted, 2 years)". Do not describe 1.0 as "the market".

### 9.7 Percentage filters

**Status: Specified.** Filter inputs for percentage metrics accept percentages as typed ("15" or "15%" = 0.15) and display a `%` suffix. Internally values stay decimals.

---

## 10. Open questions (summary)

| # | Question | Section |
|---|---|---|
| 1 | Definition of the "expected return" input (recommend arithmetic, μ = ln(1+r)) | 2.2 |
| 2 | Source definition (arithmetic or CAGR) of each asset assumption | 2.2 |
| 3 | Fat-tail mean bias: measure, then choose disclosure, truncation or calibration | 2.4 |
| 4 | Default rebalancing mode | 2.5 |
| 5 | Exact frontier optimisation vs labelled sample | 2.10 |
| 6 | Crash scenario end levels and decline values (sourcing) | 2.12 |
| 7 | Historical-data sources and licensing (crash replay and risk mode) | 2.12, 2.13 |
| 8 | Minimum sector peer count for percentiles; how the Summary combines bases | 3.7 |
| 9 | Bank and insurer metrics (data availability) | 3.6 |
| 10 | DCF method (recommend FCFF) | 4.3 |
| 11 | DCF tax rate source | 4.4 |
| 12 | DCF with missing interest or negative starting cash flow | 4.5 |
| 13 | Minimum WACC − g spread | 4.6 |
| 14 | Fair-value band width | 4.7 |
| 15 | LBO entry EBITDA when D&A is missing | 5.2 |
| 16 | LBO cash shortfall method | 5.3 |
| 17 | Retirement model (real vs nominal), inflation default and source, engine consolidation | 6.2 |
| 18 | Spending band sourcing or relabelling | 6.3 |
| 19 | M&A extensions (debt, fees, purchase-price allocation) | 7.3 |
| 20 | Unit-change rescaling; cross-format paste confirmation | 8.1, 8.2 |
| 21 | Resolver tag selection root cause | 9.1 |
| 22 | Cash definition for EV | 9.5 |
| 23 | CAGR period tolerance | 9.4 |
