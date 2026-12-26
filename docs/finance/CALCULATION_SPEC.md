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

**Status: Implemented in Phase 3D for the Vantage ratios and the Screener** (`src/lib/analysis.ts` `ValueState`, `src/components/MetricRow.tsx`; tests: `npm run verify:ratios`). Only an available metric carries a value; the other three carry no number and no rating, and show the state and its reason. A zero denominator is Not defined (no finite answer); a sign that inverts the reading is Not meaningful. The DCF, LBO and Monte Carlo states belong to their own phases. **Phase 6C.2A.4 uses the same states in M&A** (§7.4).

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

**Status: Replaced in Phase 3G** (see §2.14 for the rules as built). The description below is the engine before Phase 3G. The engine simulated annual log returns for each asset:

```
r_log[a,t] = (μ_a − σ_a²/2) + σ_a · z[a,t]
value[a,t] = value[a,t−1] · exp(r_log[a,t])
```

where `z` is a correlated draw: independent Student-t draws (degrees of freedom from the tail-severity setting, rescaled to unit variance) multiplied by the Cholesky factor of the repaired correlation matrix (nearest positive-semidefinite, eigenvalue floor 0.01). Long-run asset-class assumptions in `assets.ts` remain the baseline (product decision: risk assumptions).

### 2.2 What "expected return" means (M1)

**Status: Implemented in Phase 3G, option B** (approved in the Phase 3G instruction). Drift `ln(1 + m) − σ²/2`; the 100% S&P benchmark moves from 6.03% to the analytic 5.72% (§2.14). The per-asset sourcing question below remains open.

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

**Status: Implemented in Phase 3G (disclosure).** The Settings table headers say so, and the risk panel now shows the exact one-year volatility of simple returns (§2.14), so a single S&P holding shows 16.69%, not the 15.5% log input. σ is the standard deviation of annual **log** returns. The standard deviation of simple returns is slightly larger. The UI must call it "volatility (annual standard deviation of returns)" and the deeper explanation must state that it is measured on log returns.

### 2.4 Fat tails (M2)

**Status: Resolved in Phase 3G by retiring the Student-t draws** (option not in the list below: a lognormal baseline). An exponentiated Student-t has no finite mean for any degrees of freedom, so no drift can calibrate it; the investigation item is closed on that analytic ground. The saved `tailSeverity` value is revived and ignored; Settings explains why. A heavy-tailed model with a finite mean (for example a normal mixture or regime switch, or a multivariate t on simple returns with truncation) is a future improvement, **not specified**. The text below describes the retired behaviour.

- The t draws are rescaled to unit variance, so σ keeps its meaning. Correct.
- The −σ²/2 drift correction makes the mean exact only for normal draws. For Student-t draws, `E[exp(σT)]` is infinite in theory; in a finite simulation the sample mean is finite but unstable. **Needs investigation:** measure the realised mean of simulated simple returns at each tail setting (seeded, large path count) and record the bias. If it is material, options are (a) disclose, (b) truncate draws at a stated bound, (c) calibrate the drift numerically per setting. No option is chosen yet.
- Draws are independent across assets before correlation is applied, so extreme years do not cluster across assets (no tail dependence). This is a model limitation; disclose it in the deeper explanation. A model with tail dependence (e.g. a multivariate t with a shared scaling variable) is a possible future improvement, **not specified**.
- Tails are symmetric: the "Severe" setting adds extreme up-years as well as crashes. Disclose.

### 2.5 Rebalancing (M3)

**Status: Implemented in Phase 3G; default annual** (approved in the Phase 3G instruction). Both modes are in Settings and on the risk card; the risk panel describes the starting weights in both, which yearly rebalancing restores; buy-and-hold shows the median drift of the asset that moved most.

**Current behaviour.** The simulation is buy-and-hold (each asset compounds separately). The risk panel's volatility and Sharpe ratio assume constant weights, which is equivalent to continuous rebalancing. The two panels describe different portfolios.

**Intended behaviour.** Add a rebalancing setting with two values:

| Mode | Simulation | Risk panel |
|---|---|---|
| Buy and hold | Current behaviour | Must state it describes the starting weights only |
| Rebalance annually | At each year-end, reset holdings to target weights: `V_t = V_{t−1} · Σ_a w_a · exp(r_log[a,t])` | Consistent with the simulation |

**Decision needed:** which mode is the default. Recommendation: annual rebalancing, because it makes the fan chart and the risk panel describe the same portfolio. Transaction costs and taxes on rebalancing are not modelled; disclose.

### 2.6 Percentiles and outcome labels (M5)

**Status: Implemented in Phase 3G.**

- **Correction (Phase 3G):** the code never used nearest-rank. It interpolated linearly between order statistics, the type-7 definition of Hyndman and Fan (the default in R and NumPy). Phase 3G keeps type 7 (`quantileSorted`) and documents it here and in the code; tests use hand cases computed with the same definition.
- Labels: "5th percentile" and "95th percentile", each with the plain-language line "1 in 20 simulated paths ended below this" and "1 in 20 ended above this". The words "worst case" and "best case" must not be used.
- The 5th percentile is close to a value-at-risk figure; the deeper explanation may say so but must not label it VaR without stating horizon and confidence.

### 2.7 Probability of loss (M6)

**Status: Implemented (nominal in Phase 3G; real in Phase 3H, see §2.15).** Labelled "Chance of a nominal loss: paths ending below today's value, before inflation, fees and taxes". The Stress Test has no contributions or withdrawals, so ending below the starting value is the right test there; with cash flows (Ledger, Phase 3H) the comparison must be against money put in. `probLoss = (paths with final value < starting value) / paths`. This is a **nominal** loss probability. When an inflation assumption is set (see §6.2), also show a **real** loss probability: final value < starting value × (1 + i)^years. Label both explicitly.

### 2.8 Maximum drawdown (M4)

**Status: Label implemented in Phase 3G; monthly investigated, not adopted.** The engine accepts `stepsPerYear` (tests only): at 12 steps the median drawdown of a single S&P holding rises by more than 2 points, and 13 assets × 30 years × 10,000 paths takes about 2.0 s against 0.2 s annually in Node, too slow to rerun on every slider move. The UI stays annual and says falls within a year would be deeper.

- Current method: for each path, the largest peak-to-trough fall measured on **year-end values**; the figure shown is the median across paths. This understates intra-year falls.
- Intended: rename to "Median year-end drawdown" and explain that intra-year falls are larger.
- A monthly-step simulation would give a truer drawdown at about 12× the computation. **Needs investigation:** performance at 10,000 paths × 30 years × 12 months × 13 assets in the browser.

### 2.9 Sharpe ratio

**Status: Corrected in Phase 3G.** σ_p is now the exact standard deviation of the one-year simple return (§2.14), not √(wᵀΣw) over log volatilities, so the panel and the simulation share one covariance. Labelled "Sharpe ratio (expected)"; n/a when volatility is 0. The formula below is the pre-3G one.

```
Sharpe = (E[R_p] − r_f) / σ_p
E[R_p] = Σ w_a · expReturn_a          (arithmetic, from starting weights)
σ_p    = sqrt(wᵀ Σ w)                 (repaired correlation matrix)
```

It is an ex-ante figure built from assumptions, not a measured historical ratio. The risk-free rate comes from Settings (default 2%, already in the repo). If option B of §2.2 is adopted, `expReturn` keeps its arithmetic meaning and the formula is unchanged.

### 2.10 Efficient frontier (M9)

**Status: Labelling and sampling implemented in Phase 3G; exact optimisation still needs approval.** Corners, every pair in 10% steps and 800 seeded random mixes; the line is the non-dominated set of the sample plus the current portfolio, so nothing plotted sits above it; the axes span every plotted point with padding proportional to the range. Against a brute-force 0.5% grid over three assets, no mix is more than 5.7 bp above the line as drawn.

- Current: about 800 random portfolios (Dirichlet weights) plus a line through the best return in each of 24 risk buckets. The user's portfolio can plot above this line because the sample misses corner portfolios.
- Intended now: label the line "best of the sampled portfolios", not "efficient frontier"; include the single-asset corner portfolios in the sample so the line cannot sit below them; fix the y-axis scaling so it works with negative returns (`min*0.9` breaks when min < 0).
- **Needs approval:** replacing the sampled line with an exact long-only mean-variance frontier (quadratic programming). This would need either a hand-written solver or a new dependency.

### 2.11 Randomness (M7)

**Status: Implemented in Phase 3G.** mulberry32, one stream per path seeded by a hash of (seed, path index); the seed, horizon and path count persist (`spire:montevue.sim`); "New sample" draws a new seed; the frontier has its own fixed seed. Use a seeded generator so that the same scenario always gives the same numbers, and changing only the horizon or path count reuses the same random draws (common random numbers). The seed is per scenario and can be re-rolled by the user with an explicit control. `verify:math` already uses a seeded PRNG; the app should use the same generator.

### 2.12 Crash replay (M8)

**Status: Illustrative mode implemented in Phase 3H (§2.15), using the recommended no-recovery rule; decline values still unsourced; historical mode needs investigation.** The "current behaviour" paragraph below describes the code before Phase 3H.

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

### 2.14 Phase 3G rules as built

Files: `src/lib/montecarlo.ts`, `src/lib/risk.ts`, `src/lib/assets.ts` (`correlationMatrixInfo`), `src/lib/settings.ts`, `src/modules/StressTest.tsx`, `src/components/EfficientFrontier.tsx`, `src/components/FanChart.tsx`. Tests: `npm run verify:portfolio` (147 assertions).

**Inputs.** For each asset, `m` is the expected (arithmetic mean) simple annual return and `σ` the standard deviation of annual log returns; correlations are of annual log returns.

**Returns.** Lognormal. For a step of `1/k` year: `log drift = (ln(1 + m) − σ²/2) / k`, `log volatility = σ / √k`. Then `E[1 + R_year] = 1 + m` exactly for any k. The UI uses k = 1.

| Quantity, one asset over T years | Formula | S&P (7%, 15.5%), 10 years |
|---|---|---|
| Arithmetic mean annual return | m | 7.00% |
| Expected log return per year | ln(1 + m) − σ²/2 | 5.5646% |
| Median annualised return (CAGR) | (1 + m)·e^(−σ²/2) − 1 | 5.7224% |
| Expected terminal wealth | V₀(1 + m)^T | 196,715 per 100,000 |
| Median terminal wealth | V₀·e^(T(ln(1+m) − σ²/2)) | 174,449 |
| 5th / 95th percentile | V₀·e^(T·μ_log ± 1.6449·σ√T) | 77,898 / 390,669 |
| Chance of a nominal loss | Φ(−√T·(ln(1+m) − σ²/2)/σ) | 12.81% |

The median CAGR is below the arithmetic mean by about σ²/2 (volatility drag); the expected terminal wealth compounds at the arithmetic mean and sits above the median because a few paths end very high.

**Correlation.** The per-mix submatrix of the table is checked (square, finite, within [−1, 1], symmetric, unit diagonal); when it is not positive semidefinite it is repaired (nearest correlation matrix, unchanged from before), and the Stress Test discloses the largest change (0.16 for all 13 assets; none for the default mix). Factorisation is a semidefinite Cholesky: a zero pivot gives a zero column when consistent, so ρ = ±1 and zero-volatility assets are exact; a pivot below −1e-10 is refused (`state: 'invalid'` with a reason and no figures). Invalid inputs (horizon not an integer from 1 to 100, paths not from 1 to 100,000, m ≤ −100%, σ negative, above 5 or not finite, negative holdings) are refused the same way.

**Rebalancing.** Annual (default): at each year-end, `v_a = w_a · total`, with no costs or taxes. Buy-and-hold: never traded. Expected terminal value: annual `V₀(1 + Σ w_a m_a)^T`; buy-and-hold `Σ v_a (1 + m_a)^T`. Weights reported: target (starting) weights and the median final weights (buy-and-hold: drifted weights; annual: drift within the last year only).

**Risk panel.** One year at the starting weights, exact for lognormal returns: `E[G_a] = 1 + m_a`, `Cov(G_a, G_b) = E[G_a]·E[G_b]·(e^(ρσ_aσ_b) − 1)`, volatility `√(wᵀ Cov w)`, Sharpe `(Σ w_a m_a − r_f) / volatility`. This is the simulation's first-year distribution, the same under both modes. The earlier `√(wᵀΣw)` over log volatilities is kept only as `legacyLogVolatility`, the Ledger retirement input, so retirement results do not change before Phase 3H.

**Percentiles.** Type 7 on each year's sorted path values (pointwise bands: no single path follows a band). Terminal and annualised-return percentiles are the final year's; drawdown percentiles are over each path's own maximum drawdown.

**Drawdown.** Per path, the largest fall from a running peak to a later observation; the starting value is an eligible peak; observations are year-ends (every step when k > 1); no interpolation. Shown as the median across paths, with the 95th percentile in the tooltip.

**Randomness.** See §2.11. Common random numbers: a longer horizon keeps the earlier years of every path, more paths keep the earlier paths, and changing only m scales every path by the same factor.

**Distribution choice.** Normal log returns are the only model whose drift can be calibrated in closed form and whose mean is finite. They describe ordinary years; they do not produce fat tails or joint crashes, and the UI says so ("Normal markets only: use the crash replays for extremes"). See §2.4.

**Before and after (seed 1, 20,000 paths, 10 years).**

| Portfolio | Figure | Before (Student-t, μ = m, buy-and-hold) | After (lognormal, option B, annual) | Analytic after |
|---|---|---|---|---|
| 100% S&P | Median CAGR | 6.00% (verify-math: 6.03%) | 5.73% | 5.72% |
| 100% S&P | Chance of loss | 11.38% | 12.72% | 12.81% |
| 100% S&P | Median year-end drawdown | 17.88% | 20.38% | — |
| 100% S&P | Volatility / Sharpe | 15.50% / 0.323 | 16.69% / 0.300 | 16.69% / 0.300 |
| 60/40 | Median | 164,748 | 163,769 (buy-and-hold 160,863) | — |
| 60/40 | Volatility / Sharpe | 9.45% / 0.381 | 10.16% / 0.354 | 10.156% / 0.354 |
| Default four assets | Median / 5th / 95th | 167,361 / 93,552 / 342,721 | 164,645 / 90,907 / 305,471 | — |

The "before" figures were unseeded and vary between runs. The differences come from the drift correction (about −0.25 points a year on the S&P), the thinner normal tails, and annual rebalancing (narrower upper tail).

**Shared engine effects.** Crash replays do not use this engine and are unchanged (Phase 3H). Retirement (`retirement.ts`) is unchanged and receives the same volatility number as before.

### 2.15 Phase 3H rules as built

**Scenario classes.** Spire holds no licensed month-by-month market series, so every stress scenario is **illustrative** (`kind: 'illustrative'`): a hypothetical shock named "2008-style …", "2020-style …", "2022-style …", described as "modelled on" a period. Nothing is called a historical replay. Simulated futures (the lognormal baseline) are a separate class and the fan chart says "Normal markets only: see the stress scenarios for extremes"; the baseline does not claim to capture joint crashes.

**Shock path.** Each asset with assumed decline `d` follows `1 − d·(m/M)²` for months `m = 0…M` (M = 17, 1, 10). The scenario ends at the bottom: no recovery and no end level are assumed (the old `max(1.02, 1 + 0.15·d)` floor is removed). Every asset bottoms in the same month (joint shock by construction, stated). Monthly observations; the user's rebalancing setting applies at months 12, 24, … (only the 17-month scenario is long enough to rebalance). Settings return overrides do not apply; values are nominal. Drawdown is measured from the starting value as the first peak. The per-asset decline table is unchanged and **unsourced** (round numbers), which is why the scenarios stay illustrative.

**2008 benchmark resolution.** The default mix (50% S&P, 20% Nasdaq, 20% bonds, 10% cash) falls exactly **39.30%** under buy-and-hold: every asset bottoms in the same month, so the trough is the weighted sum 0.5·55% + 0.2·54% + 0.2·5% + 0.1·0%. With yearly rebalancing (the default since 3G) the month-12 rebalance moves money back into stocks before the last five months of the fall, so the trough is **41.2419%** (Python reference). The "−23%" figure once noted in CLAUDE.md has no derivation in either convention and is retracted; neither figure is a historical result, because the declines are assumed. Both are now assertions in `verify:scenarios`.

**Inflation and real values.** `assumptions.inflation`, default 2% (the Federal Reserve's longer-run goal for PCE inflation: a policy target, not a forecast), bounds −2% to 15%. Real value at year t = nominal / (1 + i)^t; real return = (1 + R)/(1 + i) − 1, never R − i. The Stress Test is nominal by default with a "Today's dollars" display switch: switching divides bands, percentiles, mean and paths by (1 + i)^t and converts the CAGR exactly; it never re-simulates and leaves probabilities and drawdowns unchanged. **Real loss probability** = share of paths with final value < start · (1 + i)^years, shown beside the nominal one.

**Retirement engine** (`retirement.ts`). Computed in today's dollars: each year's gross asset growth `exp(r)` (the 3G lognormal draw, same `pathSeed(seed, p)` and `drawStep` as the Stress Test, so path p is the same market in both) is divided by (1 + i). Contributions, spending and other income are constant in today's dollars, equivalent to the nominal model with flows grown by (1 + i)^t (asserted to 1e-12). Timing, one convention: during working years `0…R−1`, growth then a contribution at the year-end; during retirement years `R…R+D−1`, a withdrawal of max(spending − other income, 0) at the start of the year, then growth. Contributions go in at target weights; withdrawals come out pro rata; the rebalancing setting applies at each year-end. Total horizon R + D ≤ 100 years.

**Success and depletion.** A path succeeds only if every retirement year's withdrawal is paid in full (a positive ending balance is not enough). When the balance cannot cover a withdrawal, what is there is paid, the rest is recorded as unfunded, the first shortfall year is kept, and the balance stays at 0: no returns on a zero balance and no borrowing. Outputs: success rate (labelled a modelled probability, not a guarantee), median first shortfall year among failing paths, unfunded spending as a share of all planned spending, 10th/50th/90th percentile balance per year (the chart is the per-year median, labelled so), ending percentiles, all in today's dollars with a nominal display switch.

**Plan and links.** One `RetirementPlan` is saved (`spire:retirement.plan`) and shared by the Ledger Goals tab and the Stress Test card. A blank starting balance links to the Portfolio total, a blank contribution to max(savings run rate, 0), a blank spending to average monthly expenses × 12. **Cash on hand (the emergency fund) is never an input**: it feeds only the runway, and the Goals tab shows it in a separate card. The Ledger shows how much of the savings run rate goes to retirement and how much is left for other goals or cash. The old `legacyLogVolatility` input is removed: the Ledger uses the full portfolio model (asserted: with no flows and no inflation the retirement median equals the Stress Test's).

**Not modelled (disclosed):** taxes, fees, pension and Social Security rules (other income is a flat amount), salary growth, changing spending, sequence-dependent spending rules.

**Before and after (default mix, sample budget, seed 1, 5,000 paths).** Retirement before: starting balance = cash on hand $24,000 (the emergency fund), nominal 5.9% return with the old log volatility, $102,787 nominal spending never inflated, success measured by a positive ending balance. After: starting balance = Portfolio total $100,000, $16,013 a year invested, $102,787 a year in today's dollars at 2% inflation, success = every year paid: 4%, with the first shortfall in retirement year 9 (median). The numbers are not comparable one for one because the inputs were wrong, not just the method. Stress Test nominal outputs at the defaults are unchanged from 3G (the assertions of `verify:portfolio` still hold); the real loss probability at 2% inflation is 20.9% beside the 8.6% nominal one. Scenario troughs at the defaults (yearly rebalancing): 2008-style 41.2% (was shown as 39.3% with a forced recovery to +2%), 2020-style 23.4%, 2022-style 22.1%.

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
| ROE | NI / Equity | missing | **Equity ≤ 0** | Implemented (3D) |
| ROA | NI / Total assets | missing | — | Correct |
| ROIC | OI·(1 − t) / (Debt + Equity − Cash) | interest expense missing (for t) | **Invested capital ≤ 0**; t outside [0, 1) | Specified (§3.3) |
| Current ratio | CA / CL | missing; CL ≤ 0 | Financial-sector company | Correct |
| Quick ratio | (CA − Inventory) / CL | missing | Financial-sector company | Correct |
| Cash ratio | Cash / CL | missing | Financial-sector company | Correct |
| Debt-to-equity | Debt / Equity | missing | **Equity ≤ 0**; bank (deposits make it uninformative) | Implemented (3D) |
| Debt-to-assets | Debt / Total assets | missing | — | Correct |
| Interest coverage | OI / Interest expense | missing | **Interest ≤ 0** (§3.4) | Implemented (3D) |
| Asset turnover | Revenue / Total assets | missing | — | Correct |
| FCF margin | (OCF − Capex) / Revenue | missing | Bank | Correct |
| Cash conversion | OCF / NI | missing | **NI ≤ 0** | Implemented (3D) |
| DuPont | NM × AT × EM, EM = TA / Equity | as components | **Equity ≤ 0** (EM not meaningful) | Implemented (3D) |
| P/E | Price × Shares / NI | missing | NI < 0 Not meaningful; NI = 0 Not defined | Implemented (3D) |
| P/B | Price × Shares / Equity | missing | **Equity ≤ 0** | Implemented (3D) |
| P/S | Price × Shares / Revenue | missing | — | Correct |
| EV/EBITDA | (Mcap + Debt − Cash) / (OI + D&A) | D&A missing | EBITDA ≤ 0; bank | Correct |

Shares are the cover-page basic count. Diluted shares are not available in the data; disclose that per-share and market-cap figures use basic shares.

**Phase 3D additions (same principle, recorded here):**
- A zero denominator (revenue, current liabilities, net income for P/E or cash conversion, EBITDA) is **Not defined**; a negative one is **Not meaningful**. A negative revenue remains a reconciliation error as well.
- EV/EBITDA is Not meaningful when enterprise value is zero or negative (cash above market value plus debt): a negative multiple would rate "strong".
- Every multiple is Not meaningful when the share price or share count is zero or negative: a price of 0 gave P/E 0.00x "strong".
- Legitimate zeros stay values: debt 0 gives D/E 0.00x (rated); inventory 0 gives a quick ratio.
- Example, MCD-shaped figures (equity −2.5, debt 40): before, D/E −16.00x "strong" and ROE −328% "weak"; now both Not meaningful, and the Health verdict is given from the other ratios.

### 3.2 Negative equity (V2, V3)

**Status: Implemented in Phase 3D** as specified below (`reconcile` severity `info`, id `negative-equity`). The figures are never adjusted; A = L + E within 1% stays an error.

1. When shareholders' equity ≤ 0: ROE, debt-to-equity, the DuPont equity multiplier and P/B are **Not meaningful**, with a reason that says equity is negative, or zero. (Phase 6C.2A.2: the reason no longer says "liabilities exceed assets". With noncontrolling interests, parent equity can be negative while assets exceed liabilities, as at CLX.)
2. ROA, debt-to-assets, margins and interest coverage remain meaningful and **rated** (they no longer depend on a flagged field).
3. The reconciliation rule `tl>ta` (total liabilities > total assets) is **no longer an error**. It becomes a new **information** severity: "Negative equity". Information issues never withhold ratings or the Summary verdict. The balance-sheet identity check (`identity`, A = L + E within 1%) remains an error and still catches inconsistent entries, including a positive equity entered alongside TL > TA.
4. Code implication: `ReconSeverity` gains a third value `'info'`; `unratableFields` continues to consider only `'error'`.

### 3.2.1 What a failed check means (Phase 6C.2A.2, audit V-01 and V-05)

**Status: implemented.** No formula, tolerance, threshold or rating changed. The digest in `verify:universe` section I proves that every ratio and DuPont figure of the 189 committed companies is the same as before.

- **`identity`** stays an error with the 1% tolerance, and the ratings that use the three figures stay withheld. The message states both figures and the gap. It does not say that a filing is wrong.
  - *Assets − liabilities above equity.* The equity field is normally the parent's shareholders' equity. What is left after liabilities belongs to all equity interests. Noncontrolling interests or redeemable equity could be the difference; so could a mistyped figure. Spire collects neither of the first two, so it says that it cannot tell which. It never fills the gap.
  - *Equity above assets − liabilities.* Noncontrolling interests usually push the other way, so the message asks for the entries to be checked.
  - *Different filed dates.* A filled company keeps the filed dates of the three figures in its profile (`CompanyProfile.balanceDates`). When they differ (SO), the message names them. An edit to any of the three drops the dates.
- **`oi>gp`** is a caution, not an error. A gain or other operating income recorded below gross profit can lift operating income above it. Cautions never withhold ratings, so BA's margins and Health verdict are rated again. BA is the only committed company affected.
- **`gp>rev`** is still an error.
- **Summary** says the verdict is withheld. It no longer asks for figures that are already present.

### 3.2.2 What the ratio sentences may claim (Phase 6C.2A.2, audit V-02, V-04, V-08)

- **DuPont** text is arithmetic: net margin × asset turnover × equity multiplier. No factor is called the cause and none is praised. A loss is explained as a loss. The multiplier counts every claim ahead of parent equity, so from 3× the text also gives interest-bearing debt as a share of assets, or says that no debt figure is available.
  - **The share is total debt ÷ total assets** (`c.totalDebt / ta` in `dupont`). Total debt is the figure in Vantage: filed, or typed by the user. The multiplier only decides whether the sentence appears; it never supplies the share (confirmed in Phase 6C.2A.3).
  - A missing or negative debt figure gives no share.
  - A debt figure of 0 beside interest expense above 0 adds that the figure may not cover all borrowing (Phase 6C.2A.3). CME is the only committed company this reaches.
  - The debt and asset figures can have different filed dates. This is so for 20 of the 63 committed companies whose text gives a share.
- **ROE and ROIC** use different profit and different capital. The gap can come from financing, cash, tax or one-off items. ROIC says nothing about value creation without a cost of capital, which Spire does not estimate.
- **ROA** is after interest. With the same operating income and assets, more interest means a lower ROA.
- **EBITDA** is operating income before depreciation and amortization, an earnings measure and not cash.
- **Quick ratio** subtracts inventory only, so prepaid expenses and other current assets are still counted.
- A negative value has its own sentence. None says "earned −30¢".

### 3.3 ROIC tax rate (V6)

**Status: Correct as an approximation; disclose.** `t = (OI − Interest − NI) / (OI − Interest)`. This treats everything between operating income and net income except interest as tax, so it absorbs other income, equity-method income and minority interests. When t is outside [0, 1), ROIC is Not meaningful. **Phase 3D:** guarded, with the derived rate in the reason; pre-tax income ≤ 0 and invested capital ≤ 0 are also Not meaningful; a missing interest expense is Not available ("no rate is assumed"); the approximation is stated in the metric's meaning ("Tax rate approximated as 21.0% from …"). Invested capital uses ending balances. Banks and insurers: ROIC is shown without a rating (§3.6). The pipeline does not collect income-tax expense or pretax income; adding them would allow a true effective tax rate (**Needs investigation**: XBRL concept availability, e.g. `IncomeTaxExpenseBenefit`).

### 3.4 Interest coverage (V5)

**Status: Implemented in Phase 3D.** Before, any entry ≤ 0 was shown as "no debt cost" and rated as 99x, so net interest income read as a debt-free company. The "= 0, no debt" case is shown as "No interest expense" in the Not defined state (unrated). The pipeline already excludes net-interest tags from `interest_expense` (resolver.py), so published data never carries a negative.

| Interest expense entered | Debt | Result |
|---|---|---|
| > 0 | any | OI / Interest, rated |
| = 0 | 0 or missing | "No interest expense": not rated, shown as an information line |
| = 0 | > 0 | Not meaningful: "Debt is reported but interest expense is zero; check the figure" |
| < 0 | any | Not meaningful: "A negative figure means net interest income, so coverage does not apply" |

### 3.5 Cash conversion (V4)

**Status: Implemented in Phase 3D** (before: NI −5, OCF −10 gave 2.00x "strong"). NI = 0 is Not defined. A profit with negative operating cash flow stays a value and rates weak. Not meaningful when NI ≤ 0: "Cash conversion compares cash flow to profit; with a loss, the ratio's sign and size are not interpretable."

### 3.6 Financial-sector companies

**Status: Suppression implemented in Phase 3D (`src/lib/financialSector.ts`); bank and insurer metrics still need investigation.**
- **SIC ranges confirmed** against the SIC Manual (Division H): 6021–6036 commercial banks and savings institutions (group 60); 6200–6289 brokers, dealers, exchanges and investment advice (group 62; EDGAR also files under 6200); 6300–6411 insurance carriers and agents (groups 63, 64). Universe: 9 banks (6021/6022), 18 in 62xx, and 5 health insurers under **6324 Hospital and Medical Service Plans** (UNH, CI, ELV, HUM, CNC). Treating 6324 as insurers is **approved**. Credit cards and payment networks (AXP 6199, V, MA) keep the standard metrics.
- **Limitation (backlog):** classification is by the primary SIC code. A diversified company with large non-insurance or non-banking operations (for example a health insurer with a large services business) gets the insurer treatment for the whole company. Segment-level classification needs data the pipeline does not collect.
- **Rules as built:** the listed ratios are Not meaningful even when the company files no such figure (a bank's gross margin is not a data gap). Brokers' liquidity ratios are Not meaningful only when current assets or liabilities are absent (unclassified balance sheet). For banks and insurers, every remaining ratio is shown **without a guideline rating** (the thresholds are industrial), and the Health and Summary verdicts are withheld with the reason. Every other financial company keeps rated standard metrics.
- **Where the code comes from:** company files (`sic`), saved with the company in Vantage (`vantage.profile`) so the rules survive navigation and reloads; Screener rows carry `sic` from Phase 3D exports, and for older exports it is read from the company files of Financial Services and insurance/health-plan rows.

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

**Intended display for each rated metric (**Phase 3D:** the Health headline now states that ratings are against general rules of thumb, not the industry or the company's history, and separates business quality and financial health from valuation; no composite score was added and no sector statistic feeds a rating):**

1. Absolute value (as today).
2. "General guideline" rating from the existing universal thresholds, labelled as a rule of thumb, not a verdict about the industry.
3. Sector comparison when the company has a sector and the sector has at least the minimum peer count: sector median and the company's percentile, with the peer count. Minimum peer count: the pipeline uses ≥ 3 for sector comps. **Needs approval:** whether 3 is enough to show a percentile (statistically weak); recommendation is to show the count prominently and keep 3.
4. History (when available): direction over the available years.

**Needs approval:** how the Summary combines guideline, sector and history into one judgement. Recommendation: the Summary's quality score uses sector-relative position when available and the guideline only when no sector comparison exists, and the Summary states which basis it used.

**Needs investigation:** extending `analytics.sql` `sector_comps` to export sector medians and quartiles for every rated metric, and exporting multi-year history of each input from `fact_current`.

### 3.8 Summary verdict (V10)

**Status: Implemented in Phase 3E** (shared persisted assumptions; §4.9). The Summary must use the same DCF inputs as the Valuation tab (shared state; see PRODUCT_SPEC persistence) and display the inputs it used. If the DCF result is Not defined or Not meaningful, the Summary reports "valuation not available" rather than inventing a verdict.

---

### 3.9 Interest rate exposure experiment (Phase 6B)

**Status: implemented, optional, closed by default.** `src/lib/economics/companyRates.ts`, reusing `exposureChange` from the Economics rate engine. Full rules in ECONOMICS_SPEC §8.2.

```
Δ interest = debt × floating share × (shock bp ÷ 10,000) × pass-through
Δ net income = −Δ interest × (1 − t)     only with t supplied, net income available, and debt/net-income dates ≤ 100 days apart
```

The floating share and pass-through are always the student's inputs, and nothing is calculated without them. Results are labelled hypothetical. Inputs are reported (equal to the filing, with its date), entered, or a hypothetical debt balance. No ratio, DCF, LBO, WACC or company figure is changed.

## 4. Vantage: discounted cash flow

Files: `src/lib/dcf.ts`, `src/modules/ValuationTab.tsx`, `src/modules/SummaryTab.tsx`.

**Phase 3E status (implemented on the feature branch):** the recommendations in §4.3–4.8 are implemented as approved, in `src/lib/dcf.ts` (`valueCompany`, `fcffFromStatements`, `runDcf`, `dcfSensitivity`, `classify`), tested by `npm run verify:dcf` (120 assertions). §4.9 records the rules as built and the before/after values.

### 4.1 The methodological problem (V7)

**Behaviour before Phase 3E:** `baseFcf = max(0, OCF − capex)` is discounted at a rate labelled WACC, and net debt is then subtracted to reach equity value.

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

### 4.3 Recommendation: FCFF (approved; implemented in Phase 3E)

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

Approved for Phase 3E. The terminal value uses the first terminal year's FCFF, `FCFF_N × (1 + g_∞)`, over `WACC − g_∞`. The textbook build `EBIT × (1 − t) + D&A − capex − ΔNWC` is not used: Spire holds one year of balances, so the working-capital change is not available. The OCF-based approximation is disclosed as such in the Valuation tab.

### 4.4 Tax rate for the FCFF add-back (option c, implemented in Phase 3E)

Spire has no income-tax-expense field. Options:

| Option | Rule | Drawback |
|---|---|---|
| a. Derived effective rate | Same as ROIC: `(OI − Int − NI)/(OI − Int)` | Absorbs non-operating items; can fall outside [0, 1) |
| b. User input | A visible "tax rate" slider in the DCF assumptions | Requires a default value, which must be sourced |
| c. a with b as override (recommended) | Default to (a) when it lies in [0, 1); otherwise require the user to set it | Slightly more UI |

Add income-tax expense to the pipeline later (§3.3) to replace (a).

**Phase 3I: filed effective rate, offered not applied.** The pipeline now resolves:
- `pretax_income`: `IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest`, then `…MinorityInterestAndIncomeLossFromEquityMethodInvestments`;
- `income_tax_expense`: `IncomeTaxExpenseBenefit`.

The company file carries `meta.tax`:
- `effectiveRate` = income tax expense ÷ pre-tax income, both from one period;
- `asOf` and `basis` (TTM if both have a current TTM ending on the same date, else the latest common fiscal year);
- a `note` when there is no rate.

Rules for `meta.tax`:
- No rate is given when either figure is stale or missing.
- No rate is given for a pre-tax loss, or for a rate outside [0, 1); the note says why.
- A missing rate is never zero.

Valuation shows the filed rate under the optional tax field with its period, and a "Use it" control that sets the user's rate. The rule in the table below is unchanged: a filed rate applies only when the user chooses it.

In the S&P 500 candidate, a filed rate exists for 45 of the 65 companies whose DCF stops for a rate. On the 203 companies with both rates, the derived and filed rates differ by a median of 3.3 percentage points, and by more than 5 points for 81. Making the filed rate the default (and using it for ROIC, §3.3) is a method change, left to a later phase (REMEDIATION_PLAN §G, Phase 3I).

### 4.5 Missing interest expense and negative starting cash flow

**Implemented in Phase 3E as recommended:** interest is taken as zero only when reported debt is exactly zero (disclosed); otherwise the DCF is Not available until interest is entered. A negative starting FCFF is kept and shown as model arithmetic, with the valuation Not meaningful and the normalised starting cash flow input offered.

- **Interest expense missing** (e.g. AAPL in current data): FCFF cannot be computed exactly. Options: (i) show the DCF as Not available until interest expense is entered; (ii) assume zero interest with a visible warning. Recommendation: (ii) only when total debt is zero or missing; otherwise (i).
- **Negative starting FCFF:** a constant-growth projection from a negative base projects growing losses, and the clamp to zero hides this. Remove the clamp. Recommendation: mark the DCF Not meaningful with the reason, and offer a "normalised starting cash flow" input so the student can enter their own estimate explicitly.

### 4.6 Terminal value edge cases (V8)

**Status: Implemented in Phase 3E.** No minimum spread is imposed: rates within 1e-9 of each other are treated as equal (floating-point equality only; WACC 0.05 − 0.02 and g 0.02 + 0.01 differ by 2e-18 and produced 3.4 × 10¹⁸ per share on the sample company). A spread below 2 points is disclosed with the terminal multiple and the effect of a half-point lower discount rate. Grid cells where WACC ≤ g show "n/d" (Not defined, the state vocabulary of §1.1) with the reason on hover.

- The Gordon growth formula is defined only when `WACC > g_∞`. When `WACC ≤ g_∞`, the terminal value is **Not defined**, and so are EV, equity value and value per share. The current behaviour (silently setting TV = 0) must be removed.
- Sensitivity grid cells where `WACC ≤ g_∞` show "n/a" with a tooltip, not a number.
- When `WACC − g_∞` is small and positive, values become very large (probe: $4.77 × 10¹⁸ per share at a 0.0-point spread due to floating point). Options: (a) treat any spread below a minimum as Not defined; (b) show the value but flag it when terminal value exceeds a share of EV (a 75% warning already exists). **Needs approval:** the minimum spread, if any. The spec does not pick a number.
- Slider ranges currently allow WACC 5% and g_∞ 4%, so the grid can reach WACC 3%, g_∞ 5%. Either constrain the grid to valid cells or show them as n/a (recommended: n/a, which teaches the constraint).

### 4.7 Verdict bands (V9)

**Status: Implemented in Phase 3E with ±15%** (`FAIR_BAND`; boundaries inclusive, so exactly +15% or −15% is "near the price", with a 1e-9 floating-point allowance). One `classify()` drives the Valuation headline, every grid cell and the Summary. The band is displayed and described as illustrative, not a recommendation. No classification without a value per share and a positive price. The hero verdict uses ±15% around the price; the sensitivity grid colours use ±10%. One shared constant must drive both. Neither value is sourced; both are conventions. Recommendation: use one value and display it ("within ±X% of the price counts as fair").

### 4.8 Display (V16)

**Status: Formatter implemented in Phase 3C (§8.2); hint wording changed in Phase 3E** ("growth forever after the projection; above the economy's long-run growth it cannot last"). All DCF money figures use the shared formatter with the display unit and currency. The terminal-growth hint must not say "keep below GDP ~3%" without stating whether it means real or nominal GDP. Recommendation: "Long-run growth above the economy's growth rate cannot last forever", with the deeper explanation discussing real vs nominal.

### 4.9 Rules as built (Phase 3E)

| Case | Result |
|---|---|
| FCFF | `OCF + Interest × (1 − t) − Capex`. Reconciles: FCFF − after-tax interest = OCF − capex (the pre-3E flow). Interest negative (net interest income): its after-tax amount is subtracted, because cash is added in the bridge |
| Tax rate | User rate if entered (0 ≤ t < 1); else derived `(OI − I − NI)/(OI − I)` if in [0, 1); else Not available, asking for a rate. Not needed when interest is 0 |
| Interest blank | Debt exactly 0: taken as 0, disclosed. Otherwise Not available |
| OCF, capex, debt, cash blank | Not available, naming the fields; never read as 0 |
| Normalised starting cash flow | The user's figure replaces the approximation, labelled as the user's estimate, with the approximation shown beside it; converted with the display unit |
| Starting FCFF < 0 | Projection and arithmetic shown, no clamp; valuation Not meaningful, no value per share or classification |
| WACC ≤ g (within 1e-9) | Terminal value, EV, equity value and value per share Not defined |
| Equity value < 0 | Shown as the model result; value per share Not meaningful, explaining limited liability; no classification |
| Shares blank / ≤ 0 | EV and equity value shown; value per share Not available / Not meaningful |
| Price blank / ≤ 0 | Value per share shown; no upside or classification |
| Banks and insurers (§3.6) | Enterprise DCF Not meaningful, with the reason. Brokers keep the DCF |
| Summary | `valueCompany` on the same persisted assumptions as the Valuation tab; prints them; "Valuation not available" with the reason otherwise |

**Before and after (sample company, defaults 8% / 10 years / 2.5% / 9%):** starting cash flow 108.0 → 111.16 (after-tax interest 3.16 added back); value per share $164.68 → $169.64 (−28.4% → −26.2% vs $230). Operating cash flow −40: $−5.07 per share, "Overvalued" → Not meaningful (EV −1,119 shown as arithmetic). WACC 3% with g 4%: $88.01 with the terminal value silently dropped → Not defined. Price 0: "Fair" at 0% → no comparison. Committed data at the defaults: MCD $198.61 → $242.01, MSFT $190.83 → $200.08 per share. Grid colours moved from ±10% to the headline's ±15%.

---

## 5. Vantage: leveraged buyout

Files: `src/lib/lbo.ts`, `src/modules/LboTab.tsx`.

**Phase 3F status (implemented on the feature branch):** §5.2–5.6 are implemented as recommended, with the decisions recorded in §5.7. Engine: `src/lib/lbo.ts` (`runLbo`, `lboForCompany`); interface: `src/modules/LboTab.tsx`; tests: `npm run verify:lbo`.

### 5.1 Model before Phase 3F (kept elements)

Entry EV = entry multiple × entry EBITDA; entry debt = leverage × entry EBITDA; fees = fee rate × entry EV; entry equity = EV − debt + fees. EBITDA grows at a constant rate. Each year, interest = rate × opening debt; cash for debt service = conversion × EBITDA − interest. Exit EV = exit multiple × exit EBITDA. Returns from a two-point cash flow (equity in at entry, out at exit).

### 5.2 Entry EBITDA (V11)

**Status: Implemented in Phase 3F** with option (c) and (b) as the empty state.

- Current: `max(1, OI × 1.15)`, even when D&A was entered.
- Intended: `EBITDA = OI + D&A` when both are present.
- When D&A is missing: options are (a) keep the 1.15 proxy, labelled "estimated" with its assumption shown; (b) mark the LBO Not available until D&A is entered; (c) let the student type entry EBITDA directly. Recommendation: (c) with (b) as the empty state. The pipeline's own views reject the proxy as an invented number (`analytics.sql` comment), so (a) contradicts the data layer.
- When EBITDA ≤ 0: the LBO is Not meaningful (remove the `max(1, …)` floor).

### 5.3 Cash flow, excess cash and shortfalls (V12)

**Status: Implemented in Phase 3F** with option (b), and a revolver whose capacity is a stated input (default none); a shortfall beyond it is shown as unfunded and the deal as infeasible (§5.7).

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

**Status: Implemented in Phase 3F.**

- Equity holders have limited liability: `exit proceeds = max(0, exit EV − debt + cash)`.
- `MOIC = exit proceeds / entry equity` (≥ 0).
- `IRR = MOIC^(1/years) − 1`, which equals −100% when proceeds are 0.
- When proceeds are 0, show "Equity wiped out" with IRR −100% and MOIC 0.0×.
- When entry equity ≤ 0 (leverage plus fees exceed EV), returns are Not defined.

### 5.5 Value-creation attribution (V13)

**Status: Implemented in Phase 3F.** The parts must add exactly to the equity gain:

```
gain = exit equity − entry equity
     = [EBITDA growth at entry multiple]   (EBITDA_exit − EBITDA_entry) × entry multiple
     + [multiple change]                   EBITDA_exit × (exit multiple − entry multiple)
     + [net debt reduction]                (debt_entry − cash_entry) − (debt_exit − cash_exit)
     − [fees]                              fees
```

(Using proceeds = equity before the limited-liability floor; when the floor applies, show the attribution as unavailable with a note.) Fees appear as their own negative bar. A reconciliation test must assert the parts sum to the gain to the cent.

### 5.6 Hidden assumptions and labels (V15)

**Status: Implemented in Phase 3F** (the header reads "{years}-YEAR ANNUALISED RETURN (IRR)"; a revolver input was added beside conversion and fees). The header reads "{years}-year IRR" from the hold slider. Cash conversion (0.55) and fees (2.5%) become visible inputs under an "advanced assumptions" control, with their current values as defaults (these are existing values, not new benchmarks). Disclose: no taxes are modelled separately (interest is not tax-deducted; conversion is an after-tax proxy), interest is charged on opening debt, and there is no minimum cash balance.

### 5.7 Rules as built (Phase 3F)

| Area | Rule |
|---|---|
| Entry EBITDA | Operating income + D&A as reported. D&A missing → Not available, naming the field; the user may type an entry EBITDA under Advanced assumptions, labelled "your figure, not a reported result" with OI + D&A shown beside it when known. A reported D&A of 0 is a value. Missing D&A is never read as 0 and there is no proxy. EBITDA ≤ 0 (reported or typed) → Not meaningful, no figures. A typed figure is in the statement unit, converts with the unit setting and clears when another company is loaded |
| Financial sector | Banks (SIC 6020–6036) and insurers (6300–6411) → Not meaningful, even with a typed EBITDA. Brokers are computed as other companies |
| Entry (sources and uses) | Cash-free, debt-free purchase. Uses = entry EV (multiple × EBITDA) + transaction fees (rate × EV, paid once at closing, from sponsor equity, no tax deduction or amortisation). Sources = new debt (leverage × EBITDA) + sponsor equity (the balance). Sources = uses by construction. The company's existing debt and cash are shown only as a split of the price (debt repaid; EV − debt paid to shareholders; acquisition equity value = EV − debt + cash) and are not added again. The company opens with the new debt and no cash. Financing fees are inside the one fee rate (disclosed) |
| Operations | EBITDA grows at a constant rate. Operating cash = conversion × EBITDA: a stated proxy for cash after taxes, capex and working capital, before interest (default 0.55, the pre-3F value). Revenue, D&A, capex and working capital are not projected separately; the company's own last-year FCFF ÷ EBITDA is shown beside the conversion input as a reference and never applied. Interest gets no separate tax deduction and losses no tax benefit. Revolver draws are financing flows, never operating cash |
| Interest | Rate × opening debt (term + revolver) for the year: non-circular. Cash earns nothing |
| Sweep | Cash after interest repays the revolver, then the term debt; repayments never exceed the balance; the remainder accumulates as cash |
| Shortfall | Opening cash first, then the revolver up to its capacity (multiple of entry EBITDA; default 0 = none), then unfunded. Unfunded cash is shown below zero (not clamped), the row is marked, and the deal is infeasible: returns Not meaningful with the year and the gap, no attribution, no invented sponsor equity. Under this sweep, cash builds only after all debt is repaid, when interest is zero, so the cash-first step is a safeguard that today's constant-growth inputs cannot reach |
| Exit | Exit EV = exit EBITDA × exit multiple; equity value = EV − debt + cash, each once. Proceeds = max(0, equity value) (limited liability). A negative equity value is shown as arithmetic with "cannot fall below zero" |
| Returns | One cash flow in, one out. MOIC = proceeds ÷ sponsor equity (≥ 0). Annualised return = MOIC^(1/years) − 1, which is the IRR of those two flows (stated in the hero). Wipe-out: MOIC 0.00×, −100%, "Total loss", with a note that −100% is the annualised total loss and the IRR equation itself has no finite root. Sponsor equity ≤ 10⁻⁹ × total uses (float noise: 8.2 × 100 leaves 10⁻¹³) → Not defined. Holding period must be a whole number ≥ 1; non-finite or out-of-domain assumptions (multiple ≤ 0, negative leverage or rates, conversion outside 0–100%, growth ≤ −100%) → Not defined |
| Labels | Illustrative bands (≥ 20% strong, ≥ 12% modest) apply only to feasible deals with returns; stated as illustrative |
| Attribution | EBITDA growth × entry multiple + EBITDA_exit × (exit − entry multiple) + net debt reduction (debt_entry − (debt_exit − cash_exit)) − fees = equity value − sponsor equity, exactly. Withheld (with a reason) when the equity value is negative or the deal is infeasible |
| Holding period | Drives the schedule length, interest and cash, exit year ("Exit in Year N"), exit value, returns, the hero label and the attribution |
| State | Assumptions persist in App state (`spire:vantage.lbo`), revived with range checks; reset with "clear data" |

**Before and after (sample deal: EBITDA 100, 8× in and out, 8% growth, 9%, 5 years):**

| Case | Before Phase 3F | After |
|---|---|---|
| 4.0× leverage | 18.26%, MOIC 2.313 | unchanged (debt never fully repaid) |
| 2.0× leverage | 13.65%, MOIC 1.896; 102.0 of cash after repayment discarded | 15.56%, MOIC 2.060; the 102.0 is kept |
| 5.0× leverage | 20.64% | unchanged |
| 1.0×, 20% growth, 7 years (T-V12) | 21.82%, 739.6 of cash discarded | 25.88%, exit equity 3606.1 |
| 7.0× at 14% (year-1 cash after interest −38.6) | 31.70%, shortfall ignored | infeasible, gap 141.5, returns Not meaningful |
| 4× exit, 6× leverage, no growth | MOIC −0.88×, IRR 0% | MOIC 0.00×, −100%, "Total loss" |
| Attribution (4.0×) | 375.5 + 196.2 + 0 = 571.6 vs gain 551.6 | + fees −20.0 = 551.6 |
| Sample company (OI 123, D&A 11) | EBITDA 141.45 (OI × 1.15) | 134 |

---

## 6. Ledger

Files: `src/lib/budget.ts`, `src/modules/Ledger.tsx`, `src/lib/retirement.ts`.

### 6.1 Cash-flow arithmetic

**Status: Correct (keep).** Category total = Σ its subcategories; total income = Σ income sources; savings = income − expenses; savings rate = savings / income (null when income is 0); overall rate across months = Σ savings / Σ income; runway = cash on hand / average monthly expenses. Verified in `verify:math` sections J and K.

### 6.2 Retirement projection (L1, M10)

**Status: Implemented in Phase 3H on the recommended real model, one engine shared with the Portfolio draws (§2.15).** The inflation default (2%) was approved after Phase 3H (PRODUCT_SPEC P1). The "current behaviour" paragraph below describes the code before Phase 3H.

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

**Status: Option (b) implemented in Phase 3H: neutral "below / within / above an illustrative guide" for every category, no good or bad; only a deficit (savings rate below 0) is flagged. Sourcing (a) is still open.** The bands in `budget.ts` are rules of thumb without a cited source (the code says so). Spending below a band is currently rated "good" for every category. Options: (a) source each band; (b) relabel as "rough guide" and show position relative to the band without good/bad verdicts for essential categories (food, health, housing). Recommendation: (b) until (a) is done.

---

### 6.4 What-if sliders and the funded share (Phase 6C.2A.3, audit L-01 to L-03)

**Status: implemented** (`computeWhatIf`, `whatIfLines` in `src/lib/budget.ts`; `src/components/FundedShare.tsx`). Tests: `verify:math` K, `verify:scenarios` U, `browser:controls`.

**The baseline is the saved month.** Every what-if amount is saved amount × slider share. With $900 saved, 50% is $450 and 0% is $0, however many moves came before. 100% is the saved amount exactly.

- The range (0% to 150%), the 5-point step and the rounding for display are unchanged. Fixed lines still have no slider.
- Slider amount, category, donut, flow diagram, totals and savings all come from one calculation.
- Categories, lines and sliders keep the saved month's order. A line or category at 0% stays in the lists at $0. The flow diagram draws nothing for it.
- Sliders cover the six largest variable lines of the saved month, and any other line already adjusted.
- A what-if is never stored. It ends when the month changes, on Clear, on Reset to sample, on leaving the module and on reload.
- The month-by-month chart, Goals and the retirement plan use saved months only. The banner says so.

**The funded share is neutral.** The share of simulated paths that pay every withdrawal has no good or bad colour, in the Ledger or in MonteVue. Both use one component. The earlier cut-offs (80% and 50%; 85% and 60%) had no source, and no others replace them. The text says that the share depends on the assumptions and is not a guarantee, and the shortfall details stay. The engine, sample and inputs are unchanged.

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
Accretion           = Pro-forma EPS / Acquirer EPS − 1   (withheld when acquirer EPS ≤ 0 or pro-forma EPS < 0, §7.4)
Break-even offer    = (T_NI + Syn(1−t)) / (A_EPS·%stock/A_price + (r_d·%debt + r_c·%cash)(1−t))
```

Re-derived in the Phase 1 audit; correct. Verified in `verify:math` section G.

### 7.2 Disclosures and display (A1–A3)

**Status: Implemented in Phase 4D** (the list of what is not modelled and the premium basis are in closed explanation panels).

- State on screen what is not modelled: target's existing debt and its refinancing, transaction and financing fees, purchase-price allocation (amortisation of acquired intangibles, write-ups), integration costs, synergy phase-in. Premium is measured against the current price, not an undisturbed price.
- All money via the shared formatter with units (fixes "$132" for $132B).
- When accretion is null, the message names the actual cause: missing input, deal mix not summing to 100%, or acquirer EPS ≤ 0.
- "Earnings rise by …" must show the net change in earnings after financing costs (= Target NI + Adjustments), not target NI alone.

### 7.3 Extensions

**Status: Not specified.** Target net debt, fees and amortisation of intangibles are the most common reasons a real deal's accretion differs from this model. Adding them is a scope decision (Needs approval); each would need its own formula section here before implementation.

### 7.4 Missing, negative and undefined figures (Phase 6C.2A.4, audit M-01, M-02, M-04)

**Status: implemented.** No formula in §7.1 changed. Every figure `runMna` returns is a finite number, or null with a state (§1.1) and a reason in `withheld`. A null is never read as 0.

| Figure | Not available | Not defined | Not meaningful |
|---|---|---|---|
| EPS | Net income or share count missing | Share count 0 | Share count negative |
| P/E | EPS or price missing | EPS 0 | EPS or price negative, price 0 |
| Premium | Offer or market price missing | Market price 0 | Market price negative; offer 0 or less |
| Accretion % | The deal cannot be evaluated | Standalone EPS 0 | Standalone EPS negative, or pro-forma EPS negative |

- **A loss is a figure.** Net income of −3 on 0.5 shares is EPS of −$6.00. Only the P/E is withheld. Net income of 0 is an EPS of $0.00.
- **The change in EPS** (`epsChange`) is given whenever both EPS figures are, also when the percentage is not.
- **A profit that becomes a loss** is "Dilutive", with the change in money per share. A pro-forma EPS of exactly 0 is a genuine −100%.
- **A loss-making acquirer** gets no verdict. New shares alone make a loss per share smaller, and the page says so.
- **What blocks the result:** missing net income, missing or non-positive shares on either side, a missing or non-positive offer, a mix that is not 100%, or paying in stock without an acquirer price. The target's market price is not needed for EPS, so without it only the premium is withheld.

**Premium wording.** The sign picks the word, and there is never a negative premium. Against a $20 share: $25 is "25.0% premium", $20 is "At the market price", $15 is "25.0% discount" and $1 is "95.0% discount". A difference that would round to 0.0% reads "Less than 0.1%". Neither word carries a judgement.

**Breakeven offer price, derived again.** Let V be the offer value.

```
m = %stock / A_price                      new shares per unit of V
k = (r_d·%debt + r_c·%cash)(1 − t)        after-tax financing cost per unit of V
G = T_NI + Syn(1 − t)                     what the target adds
D = A_EPS·m + k                           what each unit of V costs

Pro-forma EPS − A_EPS = (A_NI + G − kV)/(A_sh + mV) − A_EPS = (G − D·V) / (A_sh + mV)
```

The change is zero at V* = G/D, and the price is V* ÷ target shares: the formula already in §7.1. The denominator is always positive. From a positive standalone EPS, EPS therefore rises below V* and falls above it.

| Outcome | When | Shown |
|---|---|---|
| Finite | G > 0 and D > 0 | The price: "Below this price EPS rises; above it, EPS falls" |
| Not feasible | G ≤ 0 and D > 0 | "None": every offer above zero lowers EPS |
| Undefined | D = 0 and G ≠ 0 (no shares issued, free financing) | "Not defined": every offer changes EPS by the same amount |
| Not unique | D = 0 and G = 0 | "Not unique": EPS is unchanged at every offer |
| Undefined | Standalone EPS 0 or negative | "Not meaningful": there is no positive EPS to hold |
| Insufficient | Any blocking input above | No result |

- **By hand, sample deal:** G = 1, D = 5 × 0.01 + 0.0135 = 0.0635, V* = 15.748, price **$31.50** (as before). With a target loss of 3, G = −3: **none** (before: −$94.49).
- **Why the loss-making acquirer is excluded.** With A_EPS < 0 and stock in the mix, D can be negative, and the direction above and below V* reverses. "Above this, dilutive" would be wrong.
- **Rounding.** G within 1e-12 of its own terms, and D up to 1e-12, count as zero. The smallest real D is about 1e-6.

Tests: `verify:mna`.

### 7.5 Financing rate sensitivity (Phase 6B)

**Status: implemented, optional, closed by default.** `src/lib/economics/dealRates.ts` runs `runMna` twice: on the deal, and on a copy with `debtRate + Δ` and `cashRate + Δcash`, where Δ = shock ÷ 10,000 × pass-through. Everything else is held. The EPS change reconciles exactly to −(debt consideration × Δ + cash consideration × Δcash) × (1 − t) ÷ pro-forma shares, because the share count does not depend on rates. Accretion change is null whenever either run's accretion is withheld; EPS is then compared in money. Full rules in ECONOMICS_SPEC §8.3.

### 7.6 Choosing a company (Phase 6C.2A.4, audit M-03)

**Status: implemented** (`withTarget`, `withAcquirer` in `src/modules/Mna.tsx`). A ticker, the current Vantage figures and a saved company all go through the same function. Before, only the ticker moved the offer.

| | New target | New acquirer | Reset deal |
|---|---|---|---|
| That side's name, net income, shares, price | Replaced | Replaced | Sample |
| Offer per share | Replaced with the new market price; cleared when there is none above 0 | Kept | Sample |
| Consideration mix, rates, tax, synergies | Kept | Kept | Sample |
| The other company | Kept | Kept | Sample |

- Starting the offer at the market price is the existing policy for tickers. No premium is assumed.
- Editing any field, the target's own share price included, never moves the offer.
- **A company with a gap loads** with that figure blank, and the page names it. Before, it could not be loaded. With none of the three figures it is refused.
- **Edits made while a company loads** are kept, except the fields the load replaces: an offer typed while a target loads gives way to the new target's price (§8.1.1).
- **Two companies arriving at the same moment** are both kept.
- Blank figures survive a reload and a unit change. A deal stored before this phase opens unchanged.

**Ticker fields.** Each side follows §8.1.2 on its own: a sent ticker is selected, the caret stays put, a second ticker does not wait, and the newest choice wins over an older answer, a failure included. Reset, another source or leaving M&A drops a lookup that is still running. A refusal says which company is still loaded. A half-typed next ticker is left alone when a company arrives.

---

## 8. Input parsing and display units

Files: `src/components/InputSidebar.tsx`, `src/lib/format.ts`, `src/lib/tickerFetch.ts`, `src/lib/settings.ts`.

### 8.1 Number parsing (V1)

**Status: Implemented in Phase 3C** (`src/lib/numberInput.ts`, `src/components/NumericInput.tsx`; tests: `npm run verify:inputs`, section P).

**Before:** the Vantage parser took the last separator as the decimal mark: "331,839" became 331.839, "-1,500" became -1.5, "$1,500" became 1.5 and "(4,200)" became +4.2. The Ledger and Portfolio parser kept only digits and dots: "-50" became +50, "1.2.3" became 1.2 and "abc" became 0. The M&A, retirement and empty Ledger or Portfolio fields stored 0 for an empty or unreadable entry.

**Now:** one parser follows the Number format setting (`us`: comma groups, dot decimal; `eu`: the reverse) and never guesses.
- **Accepted:** surrounding spaces, one currency symbol ($ € £ ¥ or the configured one) and a sign: "1500", "1,500", "1,500.00", "$1,500", "-1,500", "-$1,500", "$-1,500", "−12.5". A value in parentheses is negative.
- **Rejected:**
  - thousands groups that are not exactly three digits;
  - a second decimal mark;
  - letters, exponents or spaces inside the digits;
  - "Infinity" or "NaN", and digit strings too long to be finite;
  - two signs, or a sign inside parentheses;
  - "%" outside a percentage field, or a currency symbol inside one.
- **Four outcomes:**
  - *empty*: the field was cleared;
  - *value*: a number was read;
  - *partial*: a prefix of a valid number, such as "1,2" on the way to "1,250", or "-" or "(4,200";
  - *invalid*: anything else.

  Nothing becomes 0.
- **Fields.** Each field states three things.
  - **Empty:** either "no value" (Vantage, Ledger and Screener limits) or "keep the last value" (M&A, Portfolio, retirement).
  - **Rule:** may it be negative or zero? Sign rules are separate from parsing. Vantage keeps every sign and lets `reconcile()` flag it.
  - **Percentage:** whether it is typed as a percentage and stored as a decimal.
- **While typing and on leaving:** the editing contract, §8.1.1.
- **Focused field:** shows the stored value at full precision, ungrouped, in the active format, so it reads back unchanged.

| Input | `us` result | `eu` result |
|---|---|---|
| `331,839` | 331839 | 331.839 (comma is the decimal mark) |
| `1,234,567` | 1234567 | invalid |
| `1.234,56` | invalid | 1234.56 |
| `(4,200)` | −4200 | −4.2 |
| `−12.5` | −12.5 | invalid |
| `12,5` | partial while typing; invalid when finished | 12.5 |

**Decided:** in `eu` mode "331,839" is the decimal 331.839, as that format defines. **Still needs approval:** the cross-format paste confirmation ("Did you mean 331,839?"). It is not implemented.

**Screener limits (found in Phase 3C).** A percentage metric was compared in decimal form against the typed number, so a "15" net-margin floor (meaning 15%) excluded every company. Limits on percentage metrics are now typed as percentages and stored as decimals. Against the committed data, a 15% floor matches 93 of 189 companies, as a direct count does.

#### 8.1.1 The editing contract (X-01)

**Status: implemented in Phase 6C.2A.1** (`resolveEdit` in `src/lib/numberInput.ts`; `src/components/NumericInput.tsx`). Tests: `verify:inputs` section X, `browser:inputs`.

**Before:** every valid keystroke was stored and nothing remembered the value from before the edit. "Keep the stored value" therefore kept the last valid keystroke: 1e9 typed over 40 left 1.

**The rule.** Focus records the *baseline*: the value the field holds. While the field is edited, the model holds:
- the number on screen, when the text is a valid value for the field;
- otherwise the baseline.

It never holds anything else, at any keystroke. Nothing has to be put right on leaving, when a module closes or after a reload.

| State | Model holds | Message |
|---|---|---|
| Valid text | That number, as a live preview | None |
| Empty, optional field | No value | None |
| Empty, required field | Baseline | On leaving: "A value is required. Still using 40." |
| Partial ("1,2", "-", ".", "(4,200") | Baseline | On leaving |
| Invalid, or against the field's rule | Baseline | At once; on leaving it also names the value in use |

| Action | Effect |
|---|---|
| Leave the field (Tab, click elsewhere) or Enter | A valid edit stands. Anything else is refused with its reason, and the baseline is shown. Enter on a refused entry does not submit a form. |
| Escape, text changed | Back to the baseline, exactly. Focus stays in the field, and the panel or window around it stays open. |
| Escape, text not changed | Leaves the field, as before. |
| Another company or a reset replaces the value during an edit | The draft and its message are dropped. The new value becomes the baseline. |

- **Zero, empty and the baseline.** An entered 0 is a value. Clearing an optional field is a valid edit once finished. Clearing it and then leaving "-" is an unfinished edit, so the baseline returns.
- **Unchanged text** returns the stored value itself, not a re-reading of the 15 digits shown.
- **Example:** 1,250 typed over 40 previews 1, then 40 while the group is unfinished, then 1,250.
- **Writes.** The model is written only when its value changes. A refused paste writes nothing. A refused entry whose first digits were valid writes twice: the preview and its undoing.
- **State that follows a number.** Where one number changes others, the parent restores them all with the baseline (`onEditStart`): a refund typed beside the units returned, and the Lab's undo history for the tax rate. One edit of that rate is now one Undo step.
- **Accessibility.** The message is announced (`role="alert"`), tied to the field (`aria-describedby`), and the field is marked `aria-invalid`.

**Reset to defaults (Settings, Data; Phase 6C.2A.2, option A approved by the owner).** `resetAssumptions` returns only what the description lists: the risk-free rate, inflation, rebalancing, the default number of paths and every asset override. Units, number format, currency symbol, reduced motion and any other saved value stay as they are.

**Settings, asset return and volatility** (since the Phase 6C.2A.1 supplement). These cells follow the same contract:
- **Ranges, unchanged:** return −20% to 30%, volatility 0.1% to 100%. An entry outside them is refused with the range in the message. It is no longer moved to the nearest limit.
- **Blank** means "use the built-in value". Only clearing the cell and leaving it, or a reset, removes an override. A refused entry in a blank cell says "Still using the built-in 15.5%".
- **Zero** is a valid return. It is below the lowest volatility allowed, so it is refused there. Cash's built-in volatility is 0%; clear the cell to return to it.
- **Reset** on a row restores that asset's two built-in values and ends any edit open on the row.
- Stored overrides are still limited to the ranges when settings load (`reviveSettings`, unchanged). No entry can now store a value outside them.

#### 8.1.2 The ticker field in Vantage (Phase 6C.2A.3, audit V-06), and in M&A (Phase 6C.2A.4, §7.6)

**Status: implemented** (`src/components/TickerFill.tsx`, `selectOnFocus.ts`). Test: `browser:controls`.

- Sending a ticker (Enter or Fill) selects it at once, inside the same event, so typing or pasting replaces it. The next click selects it again; a second click places the caret.
- Any key or edit in between means the ticker is being corrected. A click then places the caret.
- Letters are upper-cased in place, so the caret stays where it was.
- **The newest choice wins.** A second ticker does not wait for the first. An answer that arrives after a newer ticker, preset, reset or a visit to another module is dropped, failures included. Folding the panel away is not a new choice.
- A preset or reset also clears the ticker, name and price note of the company it replaced.
- What carries over from one company to the next (V-09) is unchanged.

### 8.2 Display units (V16, A1)

**Status: Implemented in Phase 3C** (`src/lib/format.ts`, `src/lib/units.ts`; tests: `verify:inputs` sections F, U, M).

- **Statement-scale money** goes through `fmtStatement` in the analysis text, Valuation, LBO, Summary and M&A. It writes the currency symbol, grouping for the active format and the unit suffix: 132.175 in billions is "$132.2B" (T-A1). Per-share amounts use `fmtPerShare` ("$214.70", no unit). No hard-coded "$…B" remains (T-V16 scans the module sources).
- **Three kinds of figure:**
  - aggregate money: revenue, net income, synergies, offer value;
  - share counts: scaled with the money unit, so shares × price stays in that unit and EPS, P/E and per-share DCF value do not depend on it;
  - per-share amounts: share price and offer per share, never scaled.

  Vantage labels each field "$B", "B sh" or "$/sh". M&A labels net income "($B)", shares "(B)" and prices "($/share)".
- **Unit change: option (b), rescale.**
  - Changing the unit in Settings converts every stored statement-scale figure: the live Vantage company, every saved company, and the M&A aggregates (net income, shares, synergies). It never converts prices or rates.
  - Conversion uses an exact power of 1,000, and the result is rounded to 15 significant digits. Every unit pair round-trips exactly, and 100 cycles show no drift.
  - The sample company and the default deal are declared in billions and converted into the active unit when shown or restored.
  - Stored data keeps its format (figures in the active unit), so assumptions saved before Phase 3C load unchanged.
- **Default deal.** It was restated from 500 / 100 / $50 and 100 / 50 / $20 to 5 / 1 / $50 and 1 / 0.5 / $20 (billions), because at billions the old figures described a $5 trillion acquirer. All aggregates moved by the same factor, so accretion, EPS, premium and verdict are identical (tested).
- **Screener money** is published in actual US dollars and is shown as "$394.3B" whatever the Display unit and symbol, which describe hand-entered figures.

### 8.3 Price age and dates (D2)

**Status: Implemented in Phase 3C** (`src/lib/dates.ts`; tests: `verify:inputs` section D).

- **Before:** the price age was the export's `ageDays`, frozen on the day the file was written (always 0), so the stale style never appeared. The Screener said "filings and prices as of" the export date.
- **Four dates, kept apart:**
  - price observation (`meta.price.asOf`);
  - reporting-period end (`meta.asOf.<field>`);
  - dataset generated (`generated`);
  - today.
- **Date-only handling.** Every data date is a calendar date ("YYYY-MM-DD"). It is parsed by hand (a real calendar day, no time), never through `new Date(string)`, which reads it as UTC midnight and moves it a day west of Greenwich. "Today" is the reader's local calendar date. Ages are whole days between two calendar dates, unaffected by daylight-saving changes.
- **Price age** = today − observation date, worked out when shown. More than 7 days (`PRICE_STALE_DAYS`, the existing threshold) is stale. A date after today is flagged "date is after today", not shown as fresh. A price with a missing or malformed date is not shown, and the note says why. The exported `ageDays` is ignored, so committed files (which carry it) and candidate files (with `referenceDate` and `sourceNotes`) both load.
  - Example: committed AAPL priced on 2026-12-07 reads "8 days old" on 2026-12-15, with the stale style. Before, it read as current.
- **Screener header.** It reads "data generated 2026-12-07 (8 days ago)". Where the rows carry price dates (Phase 3B exports), it adds "latest price 2026-12-15 (today)". It no longer presents the export date as the date of the prices and filings.
- **Unchanged:** the pipeline's freshness policy and dates (Phase 3B).

---

## 9. Screener and data pipeline

Files: `ingest/schema.sql`, `ingest/analytics.sql`, `ingest/resolver.py`, `ingest/export_analytics.py`, `api/_lib/mapCompany.ts`, `src/lib/screener.ts`, `src/modules/Screener.tsx`.

### 9.1 Staleness, TTM integrity and the resolver (D1)

**Status: Implemented in Phase 3B** (pipeline and company files; verified on an isolated candidate dataset, not yet published).

**Root causes found** (all 47 audit cases and the 64 related stale inputs traced to the filings, SEC data of 2026-12-15):

1. **Non-statement filings kept legacy tags current.** Proxy statements (DEF 14A, pay-versus-performance tables) tag the year's net income as `NetIncomeLoss`. MA, CAT, BKNG and THC stopped using that tag in their 10-Qs in 2011–2014, but the proxy fact made it the newest candidate, so TTM was built from 2011–2014 quarters. 8-K exhibits did the same for STT's D&A.
2. **A tag current for annual figures only.** ABBV keeps `RevenueFromContractWithCustomer…` in its 10-K but reports quarters under `Revenues`; the resolver judged freshness on any period, so the tag with 2018 quarters won.
3. **The only mapped tag was discontinued.** `GrossProfit` (30 cases), `OperatingIncomeLoss` (10), `PaymentsToAcquirePropertyPlantAndEquipment` (8). No compatible tag exists in the filings for most of these; they stay unavailable unless derivable (gross profit = revenue − cost of revenue).
4. **No staleness rule in the SQL.** The `ttm` view and `company_metrics` used any four quarters, however old.
5. **Component sums mixed periods.** `_sum_components` grouped by period end only. A 10-Q reports the quarter and the year to date with the same end, so a three-month depreciation could be added to a nine-month amortisation (MSFT TTM D&A was 39,000M; the filings give 42,600M).

**Rules now in force:**

| Rule | Where |
|---|---|
| Only 10-K, 10-K/A, 10-Q, 10-Q/A, 10-KT, 10-QT (and amendments) are loaded | `resolver.py` `STATEMENT_FORMS` |
| A tag more than 400 days behind the freshest candidate is not chosen (unchanged) | `resolver.py` |
| A flow tag whose **quarterly** series is stale may be replaced only by a candidate whose quarters are current **and** that agrees with it on at least 2 identical periods within 0.5% | `resolver.py` `COMPAT_*` |
| The component sum is a candidate under the same test; components are summed per (start, end, filing) | `resolver.py` |
| A newer tag is never taken because it is newer; an incompatible one is never combined | `resolver.py` |
| Net income is income attributable to the parent's common shareholders. `ProfitLoss` (consolidated) is admitted only when every parent-attributable tag is stale **and** it equals basic EPS × weighted basic shares on every period of the last two years (at least 4, including the newest), within presentation rounding. Where NCI income is reported, `ProfitLoss` − NCI is tried first under the same test (rule 6) | `resolver.py` |
| **Rule 7 (Phase 3I): a contradicted mapping is withheld.** Where the filing that reports the chosen revenue tag also reports `Revenues` for the same period (same start, end and accession) and the two differ by more than 0.5% (`COMPAT_REL_TOL`), revenue is withheld: method `contradicted`, `input_status` `unresolved`, and the reason quotes both values and the accession. Only filings from the year before the chosen series' newest filing count. The total is never substituted; choosing it is a reviewed per-filer mapping (DATA_COVERAGE_SPEC Q1, decision C11) | `resolver.py` `CONTRADICTION_TOTALS`, `analytics.sql` `flow_status`, `mapCompany.ts` |
| How each concept was resolved, and why a concept is missing, is stored per company and exported | `concept_resolution`, `source_notes`, `meta.sourceNotes` |
| Re-ingesting a company replaces its facts, so two tags never coexist for one concept | `ingest.py` |
| TTM = four quarter-length periods, one per end date (filed before derived), each starting 1–8 days after the previous ends, first start to last end 350–380 days | `schema.sql` `ttm` |
| Reference date = latest statement period end, excluding the cover-page share count | `schema.sql` `company_reference`, used by `mapCompany.ts` |
| A TTM or balance figure more than 400 days behind the reference date is not used; a company whose reference date is more than 400 days old has no current figures | `schema.sql` `ttm_current`, `analytics.sql` |

The 0.5% tolerance was set from measurement: compatible pairs agree within 0.3% (TMO 0.296%, DHR 0.131%, most exactly); incompatible ones differ by 2.4% or more (AVGO net income vs available-to-common 2.37%, LRCX interest 2.44%, most 10–200%).

**Resolution changes** (11 of 3,402 company/concept pairs):

| Company | Concept | Old → new | Evidence |
|---|---|---|---|
| ABBV | revenue | `RevenueFromContract…` → `Revenues` | identical on 20 shared periods |
| BDX, PLD | interest expense | `InterestExpense` → `InterestExpenseNonoperating` | identical on 5 and 9 periods |
| DHR | D&A | combined tag (annual only) → Depreciation + Amortization | within 0.13% on 16 periods |
| RTX | D&A | `DepreciationDepletionAndAmortization` → `DepreciationAmortizationAndAccretionNet` | identical on 15 periods |
| CAT, BKNG, THC | net income | `NetIncomeLoss` (proxy-fresh) → `NetIncomeLossAvailableToCommonStockholdersBasic` | existing fallback; CAT FY2025 8,884 in both |
| NEE, REGN, ZTS | total debt | stale component sum → unresolved | components never reported together in one filing; all were stale and withheld before |

Each is covered by `ingest/test_pipeline.py` (resolver section). 28 further stale concepts have alternatives that failed the test (for example ACN D&A, where the component sum differs by 62%); they stay unavailable and the resolver records why.

**Net income for MA, AVGO and ITW (Phase 3B finalisation).** Resolved with rule 6, with the evidence exported (DATA_COVERAGE_SPEC §2.2):
- **MA:** `NetIncomeLoss` was last used in 2014. `ProfitLoss` equals basic EPS × shares on 14 of 14 periods. MA reports NCI income separately (FY2025 21M, 0.14%), but `ProfitLoss` − NCI fails the same identity on 9 of 14 periods, so the filer's own EPS is computed on `ProfitLoss`.
- **AVGO:** has had no NCI since FY2020. `ProfitLoss` equals `NetIncomeLoss` on every shared period and passes 14 of 14.
- **ITW:** has never reported `NetIncomeLoss`; its NCI balance is $1M; passes 14 of 14.

Historical similarity is not used as evidence. A consolidated figure that does not reconcile to EPS stays unavailable. Measured over 2024–2026: where `ProfitLoss` differs from `NetIncomeLoss` beyond rounding, it reconciled to EPS in only 55 of 1,837 periods, and in no company on every period.

**Not verified:** face-statement labels. The SEC document archive needs a declared contact User-Agent, which was not used.

### 9.2 Negative equity in the Screener (S1)

**Status: Implemented (pipeline Phase 3B, UI Phase 3D).** When equity ≤ 0, `debt_to_equity` and `roe` are NULL, the row carries `negative_equity: true`, reported equity is exported unchanged, and the row has no ROE percentile. **Phase 3D:** the table shows "n/m" with the reason on hover. Exports before Phase 3B (the committed data) still carry a negative D/E for 11 companies; the app recognises negative equity from it (only negative equity can make D/E negative), so a "max D/E 1" limit now matches 103 of 189 companies instead of 118 (11 negative-equity companies and 4 banks no longer pass). Bank and insurer columns are marked n/m by SIC the same way (§3.6).

### 9.3 Periods, alignment and labels (D3)

**Status: Alignment implemented in Phase 3B; header labels not done.**

- A ratio of two flows uses both over the same four quarters (equal `as_of`), else NULL.
- A ratio of two balances uses both on the same date. Debt is often reported only at fiscal year end (47 companies): D/E and EV now use debt, equity and cash on the latest date on which all were reported (within 400 days), exported as `debt_equity_as_of` and `ev_balance_as_of`.
- ROE and ROA need the balance date within 100 days of the net-income window end.
- Market cap is the latest price × shares, divided by trailing figures: the normal valuation convention. `price_as_of` and the flow dates are both exported.
- The Screener is TTM only. The company files fall back to the latest fiscal year when the TTM is stale or unavailable and the fiscal year is current; those fields are listed in `meta.annualBasis` (42 fields in the candidate). This is a disclosed basis difference, not an inconsistency.
- Gross profit: the filed figure if current, otherwise revenue − cost of revenue over the same four quarters (`gross_profit_basis: derived`). The company files now apply the same rule; before, they could subtract a cost from another period (OXY: Sep 2025 cost from Sep 2026 revenue; WAT: annual cost from TTM revenue).

**Not done:** column headers stating the basis ("Revenue (TTM)") are a UI change.

### 9.4 Growth and CAGR span (D3)

**Status: Implemented in Phase 3B.** Growth is computed by date, not by row. YoY needs the fiscal year ending 365 ± 30 days earlier; the 3-year CAGR needs the fiscal year ending 1095 ± 45 days earlier (the ±45-day tolerance was marked "needs approval" in Phase 2 and is in use; it absorbs 53-week years and changed year-ends). Otherwise NULL. One annual figure per fiscal year end (six duplicates existed). The years between the endpoints are not required: FY2025 against FY2022 is a three-year CAGR whether or not FY2023 was filed. A missing endpoint gives NULL. `growth.json` exports `prev_period_end` and `revenue_3y_ago_end`; growth is used only if its fiscal year ends within 400 days of the reference date.

### 9.5 Cash definition for EV (D3)

**Status: Needs approval.** The pipeline prefers cash and equivalents excluding short-term investments; the Vantage input hint tells users to include them. One definition must be chosen and applied in the resolver, the EV formula and the hint. **Needs investigation:** availability of `CashCashEquivalentsAndShortTermInvestments` across the 189 companies.

### 9.6 Beta and volatility (D4)

**Status: Labelled in Phase 3D; calculation unchanged.** Beta is measured against an equal-weighted average of the 189-company universe over about 2 years of daily returns (`company_risk`: COVAR_SAMP / VAR_SAMP of daily simple returns, days with at least 20 companies). Volatility is the sample standard deviation of daily simple returns over the same 2-year price history, annualised by √252, with at least 120 trading days. Screener labels: "Beta vs Spire universe" and "Volatility (2y daily)", each with that method in its description; 1.0 is described as the average company here, not the market.

### 9.7 Percentage filters

**Status: Specified.** Filter inputs for percentage metrics accept percentages as typed ("15" or "15%" = 0.15) and display a `%` suffix. Internally values stay decimals.

---

### 9.8 Provenance exported (Phase 3B)

**Status: Implemented.** Each `screener.json` row adds: `reference_date`; `flows_from` and `flows_as_of` (the revenue window shared by margins); `net_income_as_of`, `cash_flow_as_of`, `ebitda_as_of`; `balance_as_of`, `debt_as_of`, `cash_as_of`, `debt_equity_as_of`, `ev_balance_as_of`; `price_as_of`; `growth_as_of`; the inputs behind each ratio (`gross_profit`, `operating_income`, `d_and_a`, `ebitda`, `ocf`, `capex`, `total_assets`, `equity`, `cash`, `total_debt`, `enterprise_value`); `gross_profit_basis`; `negative_equity`; and `input_status`, a map of unavailable inputs to a code:

| Code | Meaning |
|---|---|
| `stale:<date>` | the latest valid figure ends on that date, more than 400 days before the reference date |
| `no_ttm` | reported, but the latest quarters do not form a valid four-quarter window |
| `not_filing` | the company's own latest statements are more than 400 days old |
| `incomplete` | components are reported but never together for one period in one filing (debt for NEE, REGN, ZTS), so no total can be formed |
| `not_reported` | no tag the resolver accepts |

Rows also carry `source_notes`: for each figure not taken from the filer's first-priority tag, the tag, the method (`replacement`, `component_sum`, `eps_verified`, `derived_parent`) and the evidence (for example "NetIncomeLoss stale; equals basic EPS x weighted basic shares on 14 of 14 periods since 2024-09-30"). Company files carry the same as `meta.sourceNotes`, for the figures they show.

Company files add `meta.referenceDate` and `meta.sourceNotes`; a debt figure withheld because its components are never reported together says `incomplete: …` in `meta.blanked`. Their existing `asOf`, `annualBasis`, `derived` and `blanked` (with reasons) are unchanged in shape. `sectors.json` adds an eligible count per metric (`with_pe`, `with_ps`, `with_ev_revenue`, `with_net_margin`, `with_roe`, `with_yoy_growth`), `small_sample` per sector (§9.9) and, at the top level, `min_peers: 3` and `small_sample_below: 10`. Size: `screener.json` 150 KB → 292 KB raw, 40 KB → 56 KB gzipped (increase approved in Phase 3B finalisation; provenance is not to be trimmed for size); company files 1.4 KB each.

### 9.9 Sector benchmarks (Phase 3B)

**Status: Implemented.** Medians and quartiles use only companies that have the metric, and only where at least 3 do; percentile ranks are computed over companies that have the metric, and only where at least 3 do (before, NULL rows were ranked too, and a sector of one ranked itself). Because they are built from the Screener rows, stale, negative-equity and period-mismatched figures are excluded automatically. Example: Basic Materials had EV/EBITDA quartiles from 2 companies; they are now NULL. The 189-company universe and the sector classification are unchanged.

**Small samples (Phase 3B finalisation).** Three remains the minimum for a descriptive statistic. Every sector row now lists in `small_sample` the metrics whose median or in-sector rank rests on 3 to 9 eligible companies, and keeps the exact eligible count (`with_*`). Rules for any consumer:
- A small-sample statistic is descriptive. It is not "the industry".
- It must not feed a strong/weak or good/bad rating.

The Vantage health ratings use no sector statistic. **Phase 3D:** the sector-comparison card shows the eligible count for each median ("Peers"), and a median from 3 to 9 companies, or from an export that does not give the count (before Phase 3B only EV/EBITDA had one), is labelled "small sample … descriptive only" and loses its premium/discount tone. The Screener's sector median does the same. Rule in `descriptiveOnly()` (`src/lib/screener.ts`).

Candidate: 7 of 10 sector rows flag at least one metric. Consumer Defensive (7 companies), Communication Services (6) and Basic Materials (3) flag nearly all; EV/EBITDA is a small sample in 6 sectors. The final peer-group methodology and rating eligibility are deferred to Phase 3D (PRODUCT_SPEC open question P4).

**Sector-specific limits, for Phase 3D:** Real Estate has 1 company (no benchmarks possible); FISV has no sector; Financial Services has 7 of 33 companies with a usable EV/EBITDA, which is not a meaningful bank metric anyway (§3.6); EV/EBITDA coverage fell from 127 to 89 companies because stale debt, cash, operating income or D&A no longer produce one.

**Industry peers (Phase 3I).** Valuation adds a table for the company's industry: Screener rows with the same sector and industry, using only rows that have the metric (`src/lib/peers.ts`).
- **Statistics:** at least 3 eligible peers. The median and quartiles use linear interpolation (PostgreSQL `PERCENTILE_CONT`, numpy `linear`).
- **Percentile rank:** `PERCENT_RANK` × 100, so the lowest value is 0 and the highest 100.
- **Small samples:** below 10 peers the statistics are flagged as a small sample, the same threshold as sector rows.
- **Ratings:** none, as for sector statistics.

Industry names come from the market-data vendor, as sectors do (licence: DATA_COVERAGE_SPEC §9.1).

### 9.10 Investigated and deferred (Phase 3B)

No methodology was changed for these; each needs a decision with evidence.

| Item | Finding | Recommendation |
|---|---|---|
| Cash for EV (§9.5) | Pipeline uses cash and equivalents; short-term investments are excluded | Decide with §9.5; measure `CashCashEquivalentsAndShortTermInvestments` coverage first |
| Beta benchmark (§9.6) | Equal-weighted 189-company universe, 2 years of daily returns | Keep; label it (UI) |
| Volatility window | 2 years of daily closes | Keep; label it |
| Financial-sector metrics | EV/EBITDA, gross margin and D/E were computed for banks | **Fixed in Phase 3D** (§3.6): Not meaningful by SIC in Vantage and the Screener; bank and insurer metrics remain to be investigated |
| Large growth figures | MU +256% YoY is a real filed change (cyclical recovery), not a data error | No cap; consider showing the two revenue figures |
| Annual fallback vs TTM-only | Company files fall back to a current fiscal year; the Screener does not | Keep and disclose (§9.3); revisit if the UI shows both side by side |
| MA and AVGO net income | **Resolved** (§9.1): EPS-verified `ProfitLoss`, also ITW | — |
| Revenue tag priority (found in Phase 3I) | The resolver takes an ASC 606 contract-revenue tag before `Revenues`. For many filers that tag is a subset. 44 companies differ from the same 10-K's `Revenues` by more than 10%, including HUM, NTRS and BLK in the committed data, and CHTR at $0.889B against $54.774B | Prefer the income statement's top line, with evidence per filer (DATA_COVERAGE_SPEC §9.5, Q1; decision C11). Not changed in Phase 3I |
| Capex tags | `PaymentsToAcquireProductiveAssets` replaces the discontinued PP&E tag for some filers but includes intangibles | Not mapped; would need its own compatibility evidence |
| Zero debt | `mapCompany` derived debt = 0 from absent debt tags plus immaterial interest expense. **Removed in Phase 3B finalisation:** zero is never inferred. ALGN, ISRG, TROW and TW (whose 0 came from this rule) show debt as unavailable; XBRL and full-text evidence for each in DATA_COVERAGE_SPEC §2.3 (TROW reported $404M of long-term debt proceeds in 2026) | A reviewed disclosed-zero registry (DATA_COVERAGE_SPEC §6.4) |
| Market data failure | The refresh continued past a failed price or market fetch (`continue-on-error`), and `market.py` exited 0 even when every ticker failed; the export would have overwritten the published files with no prices, market caps or sectors. **Fixed:** see §9.11 | — |
| Price age (D2) | **Fixed in Phase 3C:** worked out in the browser from the observation date (§8.3). The export still writes `ageDays`, which is now ignored | Drop `ageDays` from the export when the schema next changes |

### 9.11 Market data safeguards (Phase 3B finalisation)

**Status: Implemented.**
- **Fetch steps.** The price and market fetches no longer continue on error. `market.py` exits non-zero when every ticker fails. Partial results are loaded with SQL errors fatal (`ON_ERROR_STOP`, `pipefail`).
- **Database gate.** Before export, `validate_pipeline.py` requires that at least 95% of companies have each of the following. Below that, the run stops before export, so the previous dataset stays published, each figure with its own dates.
  - a price observed within 7 days of the run date;
  - a price history reaching that window;
  - a sector.
- **Partial coverage.** A gap above the threshold is listed and passes. In the candidate: FISV has no sector. (AES, which had no recent price history, was acquired and delisted and is now recorded inactive; market data is fetched only for companies ingested. DATA_COVERAGE_SPEC §2.4.)
- **Export gate.** `validate:data` repeats the coverage checks on the files. It also requires:
  - no price dated after the export;
  - each company file's price date and age to agree with the Screener and the export date.
- **No retained prices.** Last week's prices are deliberately not carried into a new dataset: that would mix observation dates within one export.
- **Market caps.** Withheld where price × shares does not reproduce the vendor figure (9 dual-class or similar companies; 52 of 501 in the Phase 3I S&P 500 candidate). **Phase 3I:** also withheld in the database for every company listed in several share classes, and the observation date is the quote's own market time rather than the fetch date (DATA_COVERAGE_SPEC §9.3–9.4). That is a pre-existing deliberate exclusion, not a failed fetch, so coverage is measured on the price observation.

## 10. Open questions (summary)

| # | Question | Section |
|---|---|---|
| 1 | Definition of the "expected return" input (recommend arithmetic, μ = ln(1+r)) | 2.2 |
| 2 | Source definition (arithmetic or CAGR) of each asset assumption | 2.2 |
| 3 | Fat-tail mean bias: measure, then choose disclosure, truncation or calibration | 2.4 |
| 4 | Default rebalancing mode | 2.5 |
| 5 | Exact frontier optimisation vs labelled sample | 2.10 |
| 6 | Crash scenario decline values (sourcing). End levels resolved in 3H: no recovery assumed | 2.12 |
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
| 17 | Resolved in 3H (real model, shared draws); inflation default 2% approved | 6.2 |
| 18 | Spending band sourcing (relabelled in 3H) | 6.3 |
| 19 | M&A extensions (debt, fees, purchase-price allocation) | 7.3 |
| 20 | Unit-change rescaling; cross-format paste confirmation | 8.1, 8.2 |
| 21 | Resolver tag selection root cause | 9.1 |
| 22 | Cash definition for EV | 9.5 |
| 23 | CAGR period tolerance | 9.4 |
