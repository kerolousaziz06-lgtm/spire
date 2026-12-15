# Spire: Phase 1 audit report

**Branch:** `claude/git-checkpoint-979e14` at commit `6ccabda` (tag `checkpoint-2026-12-15`). No tracked file was changed by the audit.

**What was run:** `npm run verify:math` (all checks pass), `tsc -b` (clean), throwaway probe scripts that call the real calculation code on edge cases, read-only queries of `public/data/*.json`, and a walk-through of the live site (spire-pi.vercel.app).

**Labels:** each finding is marked Confirmed (reproduced, or read directly in code or data) or Likely / Needs investigation, with a confidence level.

---

## PART I: Executive summary

**Overall state.** Spire is a polished app that runs entirely in the browser with no server. It has five modules plus a weekly pipeline that builds 189 company files from SEC filings. The engineering discipline is better than usual: missing values are left blank rather than faked, inputs are checked for contradictions before ratings are shown, saved state is versioned, and there is a seeded math harness. Most core formulas are right. The problems are in edge cases, in modelling choices a student would misread, and in a data issue that affects about 40 companies.

**Biggest strengths**
- Clean code structure: calculations live in `src/lib/*`, separate from the screens.
- Careful handling of bad data: blanks, contradictory inputs and negative denominators are mostly handled honestly.
- Real data from SEC EDGAR filings with restatement handling.
- Good metric explanations: every Vantage metric has a plain-English "meaning" sentence; DuPont, the sensitivity grid and the value bridge teach well.
- Sliders update results immediately, which rewards experimenting.

**Biggest weaknesses**
1. **Stale earnings in the Screener (Confirmed).** For about 40 companies, ratios mix today's price with figures that are years out of date. Mastercard's P/E uses 2014 earnings (183x), Caterpillar's uses 2011 earnings, Broadcom's P/E of 494x uses 2019 earnings.
2. **Vantage rates some impossible numbers "strong".** Negative-equity companies get debt-to-equity rated strong (seen live: MCD -116.54x "STRONG"). Losses on both net income and operating cash flow give a cash conversion rated strong.
3. **Models that teach the wrong idea.** The DCF counts debt twice. Ledger retirement spending is never inflated. Crash replays always "recover". The LBO loses cash after the debt is repaid.
4. **Labels contradict the math.** The LBO tab says "5-YEAR IRR" at a 7-year hold (seen live). The Summary verdict ignores the Valuation sliders it tells you to tune. Some units are hard-coded or missing ("$...B", "$132").
5. **Thin test coverage.** The math harness isn't in CI; no UI tests; nothing tests the pipeline.

**Most important opportunities**
- Make hidden assumptions visible and adjustable: LBO cash conversion and fees, inflation, rebalancing, which "7%" is meant.
- Rate companies against their sector instead of universal thresholds (the data exists).
- Connect modules: MonteVue portfolio into the Ledger retirement plan; Valuation sliders into the Summary verdict.
- Use data already exported but never shown: within-sector percentile ranks, measured volatility and beta.

---

## PART II: Technical architecture

### Stack and structure

| Layer | What | Evidence |
|---|---|---|
| Frontend | Vite 5, React 18, TypeScript (strict), plain CSS, hand-made SVG charts | package.json |
| Runtime dependencies | `react`, `react-dom`, **`pg`** (only used by `api/`) | package.json:15 |
| Calculation code | `src/lib/*.ts`, plain functions with no React | montecarlo, risk, crashes, retirement, assets, analysis, dcf, lbo, mna, budget, screener |
| Screens | `src/modules/*.tsx`, `src/components/*` | StressTest, Vantage (Health, Valuation, LBO, Summary), Mna, Ledger, Screener, Settings, Landing |
| Data | `public/data/companies/<T>.json` x189, `screener.json`, `sectors.json`, `risk.json`, `growth.json` | static files |
| "API" | `api/company.ts`, `peers.ts`, `tickers.ts`, `api/_lib/mapCompany.ts` | used only during the data export (via `ingest/devapi.mjs`), not at request time |
| Pipeline | Python 3.12 (EDGAR XBRL, yfinance) into Postgres 16 views, exported to JSON | `ingest/*` |
| Deploy | Vercel static site; GitHub Actions refreshes data weekly (Mon 06:17 UTC), runs `npm run build`, commits | .github/workflows/refresh-data.yml:135 |

### Routing, state and data flow

- **Routing.** No router. `App.tsx` keeps an `activeModule` value and renders a module with a switch. Modules have no URLs: no deep links, and the browser back button doesn't move between modules.
- **State.** `App.tsx` owns all saved state via `usePersistedState` (versioned `spire:*` keys, schema version 1, validated on load): holdings, company inputs, presets, M&A deal, budget, settings.
- **State that resets** when you switch module or tab: DCF and LBO sliders, the "Will my money last?" inputs, MonteVue horizon and path count, Ledger what-if multipliers, Screener filters.
- **Cross-module links:** Screener to Vantage (`pendingTicker`); presets to M&A; MonteVue holdings to Ledger Goals (borrows the portfolio's return and volatility); Settings into every calculation.
- **Units.** The display-unit setting is a label for numbers you type. It is a conversion only when a ticker fill loads data (`scaleToDisplayUnits`).

### Data pipeline

1. `ingest.py` and `resolver.py` load SEC companyfacts and map XBRL tags (in priority order) to 17 figures.
2. `fact_current` resolves restatements.
3. `derive_quarters.sql` derives discrete quarters; the `ttm` view sums the latest four quarters (schema.sql:175).
4. `prices.py` and `market.py` (yfinance) add 2 years of prices, market cap and sector.
5. `analytics.sql` builds views for returns, beta, metrics, multiples, sector comps, growth and the screener.
6. The export writes the JSON files and refuses to publish if more than 10% of companies drop out.

Configuration: `DATABASE_URL` and the `SEC_CONTACT` secret, pipeline only. The frontend needs none.

### Architectural constraints

- No URL routing, so scenarios can't be shared or bookmarked.
- Display units are a label, not a conversion, so mixing units across modules is easy and silent.
- The pipeline is a weekly batch; `growth.json` is exported but unused.
- Duplicated code: `randNormal` (retirement.ts:16, montecarlo.ts:71), percentile logic (montecarlo.ts:227, retirement.ts:83), the `Slider` component (LboTab.tsx:182, ValuationTab.tsx:230), and the DCF run in two places with different inputs.
- Two retirement models: `retirement.ts` is separate from the MonteVue engine.
- Stale docs: README links a missing `EXPLAINER.md` (README.md:75) and says "the two modules" (README.md:68).

---

## PART III: Module-by-module audit

### 1. Portfolio Stress Test ("MonteVue")

Named MonteVue in the sidebar, Landing page and README, but "Portfolio Stress Test" in its own header (StressTest.tsx:89).

**Purpose.** Projects outcome ranges for a portfolio of up to 13 asset types, shows risk and diversification, replays three crises, and runs a separate retirement check.
- Complete: simulation, fan chart, risk panel, correlation heatmap, crash replays, frontier cloud.
- Incomplete: the retirement card isn't connected to the portfolio.
- Missing: inflation, rebalancing, contributions and withdrawals in the main simulation, intra-year risk.

**Controls**

| Control | What it changes |
|---|---|
| Portfolio editor ($ field and slider per asset, add/remove) | Saved holdings (slider max is the larger of the total and $100k, $1k steps) |
| Horizon slider (1-30 years) | Re-runs the simulation |
| Paths (1k / 5k / 10k) | Number of simulated paths |
| Crash rows | Swap the main chart for a replay |
| "Adjust" on Will My Money Last? | Local inputs only; ignores the portfolio |
| Settings: risk-free rate, tail severity, default paths, per-asset return and volatility | All MonteVue calculations except the crash replay |

**Outputs (live default).** Median $165,709 at 10 years; "Worst case (5%)" $93,891; "Best case (95%)" $346,916; chance of loss 7.5%; volatility 11.5%; median max drawdown 13.0%; Sharpe 0.34; retirement card 66%.

**Concepts.** Lognormal returns, fat tails, correlation, efficient frontier, Sharpe, drawdown, sequence risk, percentile bands. Calculation findings are in Part IV (M1-M10).

**Educational view.** Students can learn that outcomes spread out over time and that diversification lowers volatility. They won't learn why the median grows more slowly than the "expected return" (volatility drag is only explained in Settings, About). "Worst/Best case" will mislead. The frontier chart shows a random cloud labelled "Modern Portfolio Theory" with no explanation of the line.

### 2. Vantage

**Purpose.** Four tabs: Health (is it a good business?), Valuation (is it worth the price?), LBO (what could a buyout fund make?), Summary (combined verdict). Health and Valuation are kept separate, which correctly separates business quality from price attractiveness.

**Controls**
- 18 inputs grouped Income, Balance, Cash, Market (6 optional); ticker fill (189 companies); presets; reset to sample.
- Valuation sliders: growth 0-25%, projection years 5-15, terminal growth 0-4%, discount rate 5-15%; sector picker for hand-entered companies.
- LBO sliders: entry and exit multiple 4-14x, leverage 1-7x, EBITDA growth 0-20%, hold 3-7 years, interest rate 4-14%.
- Hidden LBO assumptions: 55% of EBITDA becomes cash flow, fees 2.5% (LboTab.tsx:37).
- Slider values on both tabs reset when you change tabs.

**Outputs.** Health: 15 rated metrics plus DuPont. Valuation: 4 multiples, sector comps (median and interquartile range), DCF value, value bridge, 5x5 sensitivity grid. LBO: IRR, MOIC, value-creation bridge, debt schedule. Summary: one of 9 verdicts.

**Industry context (Confirmed, high confidence).**
- Health uses universal thresholds for every company (for example gross margin strong >=40% / weak <25% at analysis.ts:328; current ratio 1.5/1.0; D/E <=1/<=2).
- No adjustment for industry, business model, maturity or history. A grocer's 25% gross margin is rated weak; a bank is judged on current ratio and EV/EBITDA.
- Only Valuation does any peer comparison (`SectorComps`, SQL sector medians) and only for three multiples. The "average/weak" rating from universal multiple thresholds still appears just above it.
- There are no historical trends; everything is a single snapshot.

**Live check (MCD fill).** "1 figure cannot be right", verdict withheld; D/E -116.54x STRONG; ROE -2,622% WEAK; DuPont equity multiplier -176.84x; DCF value $198.61 against a price of $286.30.

### 3. M&A

**Purpose.** Year-1 EPS accretion or dilution, bridge, break-evens, sanity checks.

**Controls.** For each side: name, net income, shares, price (fill from ticker, preset or current Vantage company). Deal: offer price, stock/cash/debt mix (three linked sliders), debt rate, interest earned on cash, tax rate, synergies.

**Outputs.** EPS and P/E for each side, offer value, premium, funding split, pro-forma EPS, accretion verdict, bridge, break-even offer price and synergies, issues.

**Formulas.** mna.ts:172: adjustments = (synergies - newInterest - forgoneInterest) x (1 - t); new shares = stock$ / acquirer price. Break-even at mna.ts:211. **Both re-derived and correct** (Confirmed, high confidence).

**Gaps.** Target debt, fees, purchase price allocation and integration costs aren't modelled. The premium is measured against the current price, not the undisturbed price. None of this is disclosed in the UI.

### 4. Ledger

**Purpose.** Monthly cash flow: Sankey, savings rate, category ratings, monthly history, what-ifs, emergency-fund runway, retirement projection.

**Controls.** Month picker and add-month; 4 income lines and 28 spending lines; what-if sliders (variable lines only); cash on hand; years-to-retirement slider; reset.

**Live values.** Income $10,334; expenses $8,300; saved $2,034; savings rate 19.7%; runway 2.8 months; retirement 15%.

**Reconciliation.** Category totals are always derived from their lines; the Sankey uses one denominator; the overall savings rate is sum of savings / sum of income, not an average of monthly rates. Summaries reconcile with inputs (Confirmed; harness sections J and K).

**Problems (all Confirmed), Goals tab.**
- Retirement starting balance is `cashOnHand`, the emergency fund (Ledger.tsx:329).
- Spending is `avgExpenses x 12`, never inflated (Ledger.tsx:333).
- The card says "run through MonteVue" (Ledger.tsx:389) but uses `retirement.ts`, not the MonteVue engine.

### 5. Screener

**Purpose.** Filter and sort 189 companies; click through to Vantage.

**Controls.** Text search; sector chips; min/max fields for 15 metrics (percentages typed as fractions, 0.15 = 15%, only explained in the empty state, Screener.tsx:221); money metrics can't be filtered (Screener.tsx:147); sortable columns.

**Columns.** Market cap, revenue (TTM), revenue growth (latest fiscal year), net margin, ROE, EV/EBITDA, P/E. The header shows the data date ("filings and prices as of 2026-12-07"). The `*_pct_in_sector` ranks exist in every row but are never displayed, although the Landing page promises "see where each sits in its sector".

**Data integrity.** See D1 in Part IV.

---

## PART IV: Financial accuracy and data integrity

### Data

**D1. Screener: stale figures in the TTM view** (`ttm` view, schema.sql:175; `company_metrics`, analytics.sql:88)
- Observed: TTM sums the latest four quarters of whichever XBRL tag won, with no check on how old they are. The company files (`mapCompany`) blank any figure more than 400 days behind the rest of the filing; the Screener does not.
- 47 metric/company cases (about 40 companies) show Screener ratios built on figures Vantage rejects as stale. Examples: MA net income last reported 2014 (P/E 182.8x, net margin 8.9%); CAT net income 2011; BKNG 2012; THC 2011; AVGO 2019 (P/E 494x, net margin 3.4%); ABBV and DTE revenue 2018; JNJ, AXP, ETN operating income 2010-15; about 25 gross margins from 2012-2021.
- Why it matters: sorting and filtering on P/E or margins returns badly wrong rankings shown with the same confidence as good rows.
- Status: Confirmed by cross-checking `screener.json` against each `companies/<T>.json` `meta.blanked`. Whether each underlying number is right for its year can't be verified without the source filings.
- Next step: add the same staleness guard to the TTM view (or export `flows_as_of` and filter on it), then re-check tag priority for these companies.

**D2. `price.ageDays`** is written at export time and never recomputed in the browser, so it is always 0 and the stale styling can never appear (TickerFill.tsx:152). The "as of" date is shown, which partly covers this. Confirmed.

**D3. Screener `company_metrics`**
- Flows are TTM-only; companies without four clean quarters lose their margins, while Vantage falls back to annual figures.
- Balance-sheet items are each "latest" independently, so they can come from different dates.
- Cash excludes short-term investments (resolver.py:134), overstating EV for cash-rich companies; the Vantage input hint says to include them.
- The 3-year CAGR uses `LAG(revenue,3)` across rows (analytics.sql:226), so a missing year silently makes it a 4-year CAGR.
- Status: Confirmed from code; size of effect per company needs investigation.

**D4. Beta and volatility.** Beta is measured against an equal-weighted average of the 189 companies (analytics.sql:49), skewed toward Healthcare (44) and Utilities (25), not the S&P 500. Volatility uses only 2 years. Confirmed, medium impact.

**D5. Coverage.** Real Estate has 1 company so gets no sector comps (needs 3); FISV has no sector; JPM has negative operating cash flow and no current assets; 10 of 33 financials get an EV/EBITDA, which isn't meaningful for banks. MU's +256% growth comes from FY2025 revenue $37.4B to latest $133.2B; this is after my knowledge cutoff and can't be verified here.

**Provenance.** The data separates filled / derived / annual-basis fields (`meta`), but the UI shows only a count and the withheld fields. Nothing separates reported figures from calculated ones from estimates (the LBO EBITDA proxy, DCF growth defaults). Sample data (Apple-like Vantage sample, May 2026 Ledger month, $100k MonteVue portfolio) is only identifiable through the "Reset to sample" button.

### Calculations

| ID | Module | File / function | Observed | Status |
|---|---|---|---|---|
| V1 | Vantage | InputSidebar.tsx:86 `setField` (:94) | The last separator is treated as the decimal mark: "331,839" becomes 331.839, "1,234,567" becomes 1.234567, "(4,200)" becomes +4.2 | Confirmed (high) |
| V2 | Vantage | analysis.ts:442 D/E, :345 ROE | No check for equity <= 0. MCD shows D/E -116.54x "STRONG", ROE -2,622%. 11 published companies have negative equity (ABBV, PM, MCD, LOW, MO, SBUX, MCK, BKNG, HCA, ORLY, CAH) | Confirmed live |
| V3 | Vantage | analysis.ts:236 `tl>ta` error | A legitimate negative-equity company is flagged "cannot be right", so its verdict is withheld | Confirmed |
| V4 | Vantage | analysis.ts:498 cash conversion | When NI and OCF are both negative the ratio is positive and rated strong (probed: 2.00x) | Confirmed |
| V5 | Vantage | analysis.ts:459 coverage | Interest <= 0 (net interest income) is described as "no debt cost" | Confirmed |
| V6 | Vantage | analysis.ts:366 ROIC tax rate | Tax = (OI-Int-NI)/(OI-Int) absorbs non-operating items; skipped when interest is blank (for example AAPL) | Confirmed (approximation) |
| V7 | Vantage | ValuationTab.tsx:47 | `baseFcf = max(0, OCF-capex)` is cash flow after interest, discounted at a WACC, then net debt is subtracted: debt counted twice. Negative FCF clamped to 0 | Confirmed |
| V8 | Vantage | dcf.ts:63-64 | When r <= g terminal value silently becomes 0; when r is about g the grid can show $4.77e18 per share (reachable at r=5%, g=4%) | Confirmed by probe |
| V9 | Vantage | dcf.ts:74 vs ValuationTab.tsx:208 | Verdict band is +/-15% but grid colours use +/-10% | Confirmed |
| V10 | Vantage | SummaryTab.tsx:51, :153 | Summary uses fixed 8% / 10y / 2.5% / 9% while saying "Tune these on the Valuation tab" | Confirmed |
| V11 | Vantage | LboTab.tsx:25 | Entry EBITDA = OI x 1.15 even when D&A was entered; floored at 1 | Confirmed |
| V12 | Vantage | lbo.ts:95 | Cash after debt is repaid is discarded; negative FCF never adds debt | Confirmed by probe |
| V13 | Vantage | lbo.ts:82, :118; LboTab.tsx:51 | Bridge parts sum to gain plus fees (live: $86+$52+$0 = $138 vs total gain $135) | Confirmed live |
| V14 | Vantage | lbo.ts:112 | A wiped-out deal gives MOIC -0.92x and IRR 0% (should be -100%) | Confirmed by probe |
| V15 | Vantage | LboTab.tsx:73 | Header hard-coded "5-YEAR IRR"; live at a 7-year hold it still says 5-YEAR | Confirmed live |
| V16 | Vantage | ValuationTab.tsx:148-149, :142 | "$...B" hard-coded regardless of units; "keep below GDP ~3%" is ambiguous between real and nominal | Confirmed |
| M1 | MonteVue | montecarlo.ts:215 | Log return = mu - sigma^2/2 + sigma z. "7%" is the arithmetic mean (about 7.25% simple); median compound growth is about 5.97%. The UI never says which | Confirmed (disclosure issue, not a math error) |
| M2 | MonteVue | montecarlo.ts:106 | Fat-tailed draws are independent per asset then mixed by correlation: no tail dependence. The sigma^2/2 correction is only exact for normal draws; tails are symmetric | Confirmed |
| M3 | MonteVue | montecarlo.ts:184; risk.ts:46 | Simulation is buy-and-hold; Sharpe and volatility assume fixed weights | Confirmed |
| M4 | MonteVue | montecarlo.ts:290 | Drawdown uses year-end values only, understating it | Confirmed |
| M5 | MonteVue | StressTest.tsx:141 | The 5th percentile is labelled "Worst case" | Confirmed |
| M6 | MonteVue | montecarlo.ts:283 | Probability of loss is nominal; no inflation, fees, taxes or contributions | Confirmed |
| M7 | MonteVue | montecarlo.ts:73 | Unseeded random numbers; results jitter between runs | Confirmed |
| M8 | MonteVue | crashes.ts:98, :145, :71 | Every asset is forced to end at >= +2%. Cash "earns" 2% in every crisis; bonds "recover" after 2022; TIPS fall only 2% in 2008; settings ignored | Confirmed by probe |
| M9 | MonteVue | risk.ts:113 | Frontier is about 800 random portfolios; the "efficient" line is best-per-bucket so "you" can sit above it; the axis breaks with negative returns | Confirmed |
| M10 | MonteVue | RetirementCard.tsx:18; retirement.ts:68, :28, :87 | 6%/12% hard-coded; normal distribution only; spending labelled "today's dollars" but never inflated; "median path" is a single path | Confirmed |
| L1 | Ledger | Ledger.tsx:329-333 | Starts from the emergency fund; no inflation (at 2.5%, real spending is about 54% of today's by year 25 and about 26% by year 55); borrows the portfolio's return but not its dollars | Confirmed |
| L2 | Ledger | budget.ts:466 `rateCategory` | "Typical" bands are rules of thumb; spending below the band is rated good for every category, including food and health | Confirmed (subjective benchmarks) |
| A1 | M&A | Mna.tsx:377, `fmtMoney` | Rounded with no unit: after a ticker fill, net income of $132B shows as "$132" | Confirmed |
| A2 | M&A | Mna.tsx:191 | The "missing data" notice always names NI and shares, even when the cause is a mix not summing to 100% or a negative EPS | Confirmed |
| A3 | M&A | Mna.tsx:201 | "Earnings rise by" shows the target's net income only, ignoring financing costs | Confirmed |
| S1 | Screener | analytics.sql:127 | Negative D/E passes a "max D/E" filter as if it were low leverage | Confirmed |

### Testing gaps

- **Covered** by `scripts/verify-math.ts` (sections A-L, seeded): Monte Carlo, risk, crashes, analysis, DCF, LBO, M&A, screener, budget.
- **Not covered:** retirement, frontier geometry, the number parser, `tickerFetch`, `mapCompany`, SQL views, Python, and every edge case above.
- **Not run in CI.** The workflow only runs `npm run build`.
- **No interaction tests**, even though `puppeteer-core` is installed.
- **Benchmark-style checks.** For example, the crash test asserts "-55% for 100% stocks", a property of the model's built-in decline table, not a check against history.

---

## PART V: Educational experience

**What students can learn now.** MonteVue: risk grows with time and diversification lowers volatility. Health: what each ratio means; DuPont shows where ROE comes from. Valuation: DCF value depends heavily on assumptions (the sensitivity grid is excellent). LBO: leverage magnifies returns. M&A: relative P/E drives accretion. Ledger: where money goes and what the savings rate means.

**Where students will get confused.**
- Why "7% expected return" gives a median growing about 6% a year.
- What "Worst case" means.
- Why a negative-equity company shows "strong" leverage.
- Why the Summary verdict doesn't move with the DCF sliders.
- Why the LBO tab says "5-YEAR" at a 7-year hold.
- Why M&A shows "$132".
- Why the Screener wants "0.15" while displaying "15%".
- Why Mastercard's P/E is 183x.

**Missing explanations.** Volatility drag, percentiles, rebalancing, nominal vs real, WACC and where 9% comes from, FCFF vs FCFE, enterprise vs equity value (only a one-liner), IRR vs MOIC and the hidden LBO assumptions, accretion vs value creation, TTM vs fiscal year, beta and what it is measured against, industry context for every rating.

**Does the UI explain why a result changed?** No for MonteVue. Partly for Vantage (DuPont driver text, terminal-value share). Yes for M&A (the bridge). Partly for Ledger (what-if sliders).

**Ideas that fit the exploratory style (no lessons or quizzes).** Side-by-side "pin this scenario"; a "what's assumed here" drawer on each card; "this moved X because..." notes; a real-vs-nominal toggle; a rebalancing on/off toggle; sector-relative badges; a "same company, different industry thresholds" view; historical trend sparklines from `growth.json`.

---

## PART VI: Missing features and improvement opportunities

**Confirmed functional gaps**
- Hard-coded "5-YEAR IRR" (V15); Summary ignores the Valuation sliders (V10).
- Slider state lost when switching tabs.
- RetirementCard not connected to the portfolio.
- Screener sector ranks, volatility and beta not shown; money metrics can't be filtered.
- `risk.json`, `growth.json` and `api/peers.ts` unused.
- No deep links.
- Display units only affect ticker fills.

**Features that look more sophisticated than they are**
- The "efficient frontier" (a random cloud).
- "Historical" crash replay (built from shapes with forced recovery).
- "Run through MonteVue" in Ledger (a different model).
- "Expected return" (which mean isn't stated).

**Opportunities to connect modules**
- MonteVue portfolio dollars into the Ledger retirement plan; Ledger savings into MonteVue contributions.
- The Valuation scenario into the Summary verdict.
- Screener sector ranks into Vantage Health badges.
- Vantage DCF value into the M&A offer price.
- Measured volatility and correlation from `risk.json` into MonteVue assumptions (optional).

---

## PART VII: Prioritized roadmap

**Priority 1: Financial accuracy and data integrity**

| Item | Why | Depends on | Benefit |
|---|---|---|---|
| Staleness guard on TTM (D1) | About 40 companies have badly wrong Screener ratios | Pipeline rerun | Trustworthy rankings |
| Number parser (V1) | Silent 1,000x error on pasted figures | None | Correct typed inputs |
| Negative-equity handling (V2, V3, S1) | "Strong" ratings on impossible numbers | Decision 3 | No false confidence |
| DCF cash-flow definition and r~g guard (V7-V9) | The core valuation lesson is wrong | Decision 4 | A correct DCF |
| LBO cash, attribution, wipeout, label (V12-V15) | Numbers that don't reconcile | None | A coherent LBO |
| Crash replay recovery rule (M8) | Teaches that recovery is guaranteed | Decision 5 | Honest history |
| Ledger retirement inputs (L1) | Overstated success | Decision 2 | A realistic plan |
| Add `verify:math` to CI plus a test per item above | Stops regressions | None | Safety net |

**Priority 2: Essential missing functionality.** Share or persist Valuation and LBO assumptions between tabs (fixes V10). Connect the RetirementCard to the portfolio. Show Screener sector ranks. Make display units consistent (V16, A1). Compute data age in the browser (D2).

**Priority 3: Educational content.** Explain which mean "expected return" is, plus percentiles, drawdown, rebalancing. Show hidden LBO and M&A assumptions. Add industry context to Health ratings. Fix label wording (M5, A2, A3). One name for the module. Update the README.

**Priority 4: New interactive features and Accounting Lab.** Scenario pinning and comparison; real-vs-nominal and rebalancing toggles; historical trends from `growth.json`; cross-module flows; the Accounting Lab (not defined anywhere in the repo; see Decision 7).

**Priority 5: Visual and usability.** Deep links per module; visible ticker/assumption context on each card; shorter Vantage Health scroll (15 cards in one column); accessible names for range inputs (all 6 LBO sliders have none); labelled frontier axes and a legend for the line.

---

## PART VIII: Decisions requiring your approval

1. **Audience level.** Textbook-correct but more complex models (FCFF with a WACC builder, tax-aware LBO), or simplified models with clearly labelled assumptions?
2. **Real vs nominal.** Should MonteVue and Ledger default to inflation-adjusted, nominal, or offer a toggle?
3. **Negative equity and banks.** Special rules, unrated with an explanation, or exclude financials from certain metrics?
4. **Industry-relative ratings.** Switch Health to sector-relative thresholds (data exists for 10 of 11 sectors), keep universal thresholds, or show both?
5. **Crash replays.** Use real historical index paths (needs a data source and licence), or keep synthetic shapes labelled "illustrative" with no forced recovery?
6. **Data scope.** Keep 189 skewed large caps, rebalance the universe, or move to the S&P 500? Refresh more often than weekly?
7. **Accounting Lab.** Nothing in the repo defines it. What should it cover (three-statement links, journal entries, accrual vs cash)?
8. **Module naming.** "MonteVue" or "Portfolio Stress Test"?
9. **Persistence vs exploration.** Should slider assumptions persist across sessions, reset deliberately, or be saved as named scenarios?
10. **Measured vs assumed risk.** Should MonteVue use the pipeline's measured volatility and correlation (2 years of data, individual stocks rather than asset classes), or keep the long-run assumptions?

---

**Limits of this audit.** I did not run `vite build`, the Python pipeline or the database, so SQL behaviour is inferred from code plus the exported JSON. I did no screen-reader or contrast testing. I can't check figures dated after my knowledge cutoff (for example MU FY2026) against outside sources.
