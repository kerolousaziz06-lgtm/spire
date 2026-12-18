# Spire product specification

**Status:** Phase 2. Defines what Spire is, the product decisions in force, and their technical implications. Nothing here is implemented yet unless stated as "current".

**Related documents**
- [REMEDIATION_PLAN.md](REMEDIATION_PLAN.md): the prioritised changes, module specifications, cross-module plan and roadmap
- [EDUCATIONAL_CONTENT_SPEC.md](EDUCATIONAL_CONTENT_SPEC.md): how every metric and result is explained
- [ACCOUNTING_LAB_SPEC.md](ACCOUNTING_LAB_SPEC.md): the proposed new module
- [ECONOMICS_SPEC.md](ECONOMICS_SPEC.md): the Economics Playground (Phase 6A) and its first integrations (Phase 6B)
- [../finance/CALCULATION_SPEC.md](../finance/CALCULATION_SPEC.md): formulas and methodology
- [../finance/TESTING_STRATEGY.md](../finance/TESTING_STRATEGY.md): verification

**Existing documentation reused:** `README.md` (overview, data layer, run instructions) and `ingest/README.md` (pipeline). Both stay authoritative for setup and the pipeline. `README.md` is out of date in places (it calls the app "two modules" and links a missing `EXPLAINER.md`); updating it is part of Phase 3 of the roadmap. The project's local `CLAUDE.md` in the main checkout is git-ignored and is not repository documentation; its verified benchmarks were used as inputs to the audit only.

---

## 1. Product identity

Spire is an **interactive financial playground for students**. It builds intuition for finance, accounting, valuation, investing and personal financial decisions through hands-on experimentation.

Spire is **not** a course. There are no mandatory lessons, quizzes, assignments, grades, progress tracking or prescribed order. Learning comes from changing an assumption and seeing what happens.

### What a student can do

- Change financial assumptions and see results update immediately.
- Build and compare scenarios.
- See how one metric moves when another input changes.
- Understand how concepts relate (margin × turnover × leverage = ROE; enterprise value vs equity value; nominal vs real).
- Explore real companies and their own finances independently.

### Product principles

1. **Correct before clever.** A rigorous calculation with a plain explanation beats a sophisticated one that is wrong at the edges.
2. **Never confidently wrong.** When a figure is missing, cannot be interpreted, or has no defined value, say so (see the four value states in CALCULATION_SPEC §1.1). Never substitute zero, and never rate a figure that cannot be interpreted.
3. **Assumptions are visible.** Every result can show the assumptions behind it, and the important ones are adjustable.
4. **Explain the change, not just the number.** Where practical, the interface says why a result moved.
5. **Accessible words, rigorous math.** Short explanations by default; optional deeper context for those who want it.
6. **Sourced or labelled.** Benchmarks and historical figures are either sourced or clearly labelled as illustrative. Spire does not invent data.
7. **Exploration over instruction.** Content invites experiments ("try raising leverage") rather than assigning them.

### Audience

Primarily university students and motivated high-school students learning finance, accounting and investing. Assume familiarity with percentages and basic algebra, not with finance terminology. Practitioners may use Spire, but the defaults and explanations are written for learners.

---

## 2. Product decisions

These are the working decisions. Each lists the technical implication and anything that cannot be implemented without further investigation.

### 2.1 Audience level

**Decision:** accessible explanations with financially rigorous calculations; optional deeper explanations for complex concepts.

**Implications**
- Calculation methods follow standard finance practice (CALCULATION_SPEC), even where the explanation simplifies.
- Content has two layers: a one-line explanation always visible, and a deeper panel on demand (EDUCATIONAL_CONTENT_SPEC §2).
- No "simplified mode" with different math. Simplification happens in words, not formulas.

### 2.2 Inflation

**Decision:** make nominal and inflation-adjusted outcomes distinguishable. Retirement projections communicate future purchasing power clearly. Never mix nominal returns with real spending.

**Implications**
- A single inflation assumption in Settings, shown wherever it is used.
- Ledger retirement computes in real terms and labels results "in today's dollars", with an optional nominal view (CALCULATION_SPEC §6.2).
- The Portfolio module shows nominal results by default with a real (today's dollars) toggle, and real probability of loss when inflation is set (§2.7).
- **Decided (P1):** a 2% default, an adjustable illustrative assumption and not a forecast, citing the Federal Reserve's longer-run PCE goal.

### 2.3 Negative equity and financial companies

**Decision:** mark uninterpretable ratios "Not meaningful" and explain why; recognise that financial sectors need different metrics.

**Implications**
- New value state "Not meaningful", never rated, excluded from scores, filters and sorts (CALCULATION_SPEC §1.1, §3.2).
- The reconciliation rule that treats negative equity as an error becomes an information notice.
- Financial companies detected by SIC code; standard industrial ratios suppressed with a reason (§3.6).
- **Needs investigation:** bank and insurer metrics (net interest margin, efficiency ratio, capital ratios, combined ratio) depend on XBRL concepts the pipeline does not map today, and some (regulatory capital) are generally not in XBRL statements.

### 2.4 Industry context

**Decision:** show absolute performance alongside industry-relative and historical comparisons where data allows; universal thresholds are never the sole basis for a health judgement.

**Implications**
- Each rated metric shows: value, a "general guideline" rating (existing thresholds, labelled as a rule of thumb), the sector median and percentile when available, and history when available (CALCULATION_SPEC §3.7).
- Data today supports sector comparison for multiples and for net margin, ROE and growth percentiles only. Revenue is the only multi-year history.
- **Needs investigation:** exporting sector medians for all rated metrics and multi-year history for all inputs from the existing `fact_current` data.
- **Needs approval:** how the Summary verdict combines guideline, sector and history.

### 2.5 Crash replay

**Decision:** use actual historical data when properly sourced; until then, label synthetic scenarios as illustrative stress scenarios. Never force or imply guaranteed recovery.

**Implications**
- Rename the feature in the UI: "Stress scenarios (illustrative)".
- Remove the forced +2% end level; recovery is reported only if it happens within the window (CALCULATION_SPEC §2.12).
- **Needs investigation:** a historical data source whose licence permits redistribution on a public static site, and mapping Spire's 13 assets to series.
- **Needs approval:** the rule for unsourced end levels (recommendation: no assumed recovery).

### 2.6 Company universe

**Decision:** keep the current 189 companies. Prioritise data integrity, reporting consistency and sector coverage before expanding. Companies leave only through a documented lifecycle change: AES was acquired and delisted in December 2026 and is recorded `inactive`, so 188 are active (DATA_COVERAGE_SPEC §2.4).

**Implications**
- No additions to `ingest/universe.csv` (which replaced `ingest/tickers.txt`) in the near term. A company is never deleted from it: it becomes `inactive` with evidence, and its last published figures are archived, not shown as current.
- Fix stale TTM figures and add pipeline validation first (CALCULATION_SPEC §9).
- Sector coverage gaps (Real Estate 1 company, Basic Materials 3, FISV with no sector) are documented. Every sector statistic exports its eligible count, and those from 3–9 companies are flagged `small_sample`: descriptive only, never called representative, never used for a strong/weak rating. Showing the count in the interface is Phase 3D.
- Expansion is planned as Phase 3I (REMEDIATION_PLAN 1e; DATA_COVERAGE_SPEC): staged growth towards S&P 500 coverage and beyond, only with evidence-based concept mapping, incremental retrieval and per-company quarantine, and without relaxing any integrity rule.

### 2.7 Accounting Lab

**Decision:** propose an interactive accounting environment where transactions flow through the three statements, with the accounting equation and transaction-level explanations.

**Implications:** see [ACCOUNTING_LAB_SPEC.md](ACCOUNTING_LAB_SPEC.md). It is a new module with its own pure engine in `src/lib/`, following the existing architecture. Not implemented in Phase 2. **Phase 5A:** the pure engine is implemented (`src/lib/accounting/`, ACCOUNTING_LAB_SPEC §10). **Phase 5B:** the full transaction catalogue with linked records (§11). **Phase 5C:** the interactive Lab screen (§12). **Phase 5D:** optional explanations and experiments (§13). **Phase 5E.1:** expansion proposals around three pillars (Business Sandbox, Accounting Experiments, Financial Analysis), not implemented: [ACCOUNTING_LAB_EXPANSION_SPEC.md](ACCOUNTING_LAB_EXPANSION_SPEC.md) and the documents it lists.

### 2.8 Module naming

**Decision:** "Portfolio" is the navigation name; "Portfolio Stress Test" is its page title. Naming is consistent everywhere.

**Implications:** every user-facing "MonteVue" is replaced. Occurrences found in the current code:

| File | Use |
|---|---|
| `src/components/Sidebar.tsx:14` | Navigation label |
| `src/modules/Landing.tsx:60` | Landing card title |
| `src/modules/Ledger.tsx:389`, `:413` | "run through MonteVue" and "changing the portfolio in MonteVue" |
| `src/modules/Settings.tsx:125`, `:192` | Risk-free rate and default-paths notes |
| `src/lib/budget.ts:568` | Code comment only (optional) |
| `README.md` lines 5, 8, 68, 75 | Documentation |
| `src/styles/theme.css:39`, `:156` | Comments only (optional) |

Internal identifiers (`stress` module id, `StressTest.tsx`) can stay; they are not user-facing. Persisted storage keys must not change name without a migration.

**Full naming table**

| Module | Navigation name | Page title | Tagline (existing, kept) |
|---|---|---|---|
| Portfolio | Portfolio | Portfolio Stress Test | Simulate thousands of futures. |
| Vantage | Vantage | Vantage | Company fundamentals & valuation |
| M&A | M&A | M&A | Two companies, one deal. |
| Ledger | Ledger | Ledger | Where the money went, and whether it lasts. |
| Screener | Screener | Screener | Rank 189 companies at once. |
| Accounting Lab | Accounting Lab | Accounting Lab | How statements move. |

**Needs approval:** whether "Vantage" and "Ledger" should follow the same descriptive pattern as Portfolio (a plain navigation name plus descriptive title). The decision as given covers only Portfolio.

### 2.9 Persistence

**Decision:** preserve working assumptions when users switch tabs or move within a module. Allow named scenarios and deliberate resets.

**Implications**
- **Working state.** Assumptions currently held in component state and lost on navigation move to App-level persisted state: DCF sliders, LBO sliders, retirement inputs, Portfolio horizon and path count, Ledger what-if multipliers, Screener query. Per-company assumptions (DCF, LBO) are keyed to the company or preset they belong to.
- **Named scenarios.** A scenario is a named snapshot of one module's working state. Users can save, load, rename, duplicate and delete. Vantage presets are an existing, narrower version of this and should become scenarios (with migration of existing presets).
- **Reset.** Each module has an explicit "reset to defaults" with confirmation when it would discard unsaved changes. Nothing resets silently.
- **Storage.** `persist.ts` is versioned (`SCHEMA_VERSION = 1`). New keys require a version bump and a migration that preserves existing user data. Local storage has a size limit (typically about 5 MB per origin); scenario storage must handle quota errors.
- **No accounts.** Persistence stays local to the browser. Sharing scenarios (export/import or URL) is a later option and needs URL routing (see REMEDIATION_PLAN §E).

### 2.10 Risk assumptions

**Decision:** long-term asset-class assumptions remain the Monte Carlo baseline. Historical-data analysis is a separate mode with its source and limitations disclosed.

**Implications**
- `assets.ts` values stay the baseline; their definitions (arithmetic vs CAGR) are documented (CALCULATION_SPEC §2.2).
- The pipeline's `risk.json` (2 years of single-stock data) is not substituted for asset-class assumptions. A historical mode needs asset-class series the pipeline does not collect (**Needs investigation**).

---

### 2.11 Economics Playground

**Decision (Phase 6A):** add a distinct Economics module with Microeconomics and Macroeconomics categories and four experiments: supply and demand, price elasticity and pricing, interest rates and monetary policy, inflation and purchasing power. It teaches through curiosity, not curriculum: no textbook, mandatory course, quizzes or forecasting.

**Implications:** see [ECONOMICS_SPEC.md](ECONOMICS_SPEC.md). A pure engine in `src/lib/economics/` (reusing the retirement planner's exact inflation helpers), a module that holds no calculation, persisted choices under `spire:economics.playground`. Models with stated assumptions, not forecasts: no live or current macroeconomic data (no Federal Reserve data is fetched), no econometrics or DSGE. Not connected to Vantage, MonteVue, M&A, Ledger, Screener or the Accounting Lab, and independent of the Settings inflation; cross-module scenarios are Phase 6B. No existing model or dataset was changed.

### 2.12 Revised roadmap (decided at the start of Phase 6A)

| Phase | Scope |
|---|---|
| 6A | Independent Economics Playground (done) |
| 6B | Economic transmission, first integrations: Vantage interest rate exposure and M&A financing rate sensitivity (done; ECONOMICS_SPEC §8) |
| 6C | Remaining financial functionality and correctness review |
| 7 | Comprehensive design and interaction overhaul |
| 8 | Academic evaluation, final verification and release |

**Deferred accounting ambitions.** Accounting Lab Phases 5E.5 and 5E.6 and the later Tier 4 work are deferred: multi-period accounting, bonds, leases, deferred taxes, manufacturing, acquisitions and goodwill. They remain future ambitions with their specifications kept (ACCOUNTING_LAB_ROADMAP), and are not release prerequisites. REMEDIATION_PLAN §F records the phases in detail.

## 3. Module overview

| Module | Core question | Main concepts |
|---|---|---|
| Portfolio | What range of outcomes could my portfolio have, and what drives the risk? | Return, volatility, volatility drag, correlation, diversification, percentiles, drawdown, Sharpe, rebalancing, stress scenarios |
| Vantage | Is this a good business, and is it a good price? | Margins, returns on capital, liquidity, leverage, efficiency, cash quality, DuPont, multiples, DCF, LBO |
| M&A | Does this deal raise or lower the buyer's earnings per share, and why? | EPS, P/E, premium, financing mix, cost of debt, opportunity cost of cash, synergies, break-even |
| Ledger | Where does my money go, and will my savings last? | Income, expenses, savings rate, fixed vs variable costs, runway, inflation, retirement sustainability |
| Screener | Which companies match what I'm looking for, and how do they compare to their sector? | Ratios across companies, sector percentiles, TTM vs fiscal year, data coverage |
| Accounting Lab | How does one transaction change all three statements? | Accounting equation, double entry, accrual vs cash, the three statements |
| Economics | What does a simple model imply when one economic assumption changes? | Supply, demand and equilibrium; price elasticity, revenue and contribution profit; benchmark and borrowing rates, basis points, pass-through; inflation, real return and purchasing power |

Detailed module specifications: REMEDIATION_PLAN §C.

---

## 4. Data policy

- **Sources.** Company financials: SEC EDGAR XBRL company facts. Prices, market cap and sector: Yahoo Finance via `yfinance`. Asset-class assumptions: Spire's own long-run assumptions in `assets.ts` (sources not recorded; see CALCULATION_SPEC §2.2).
- **Freshness.** Data refreshes weekly. Every company figure shows its period basis (TTM, FY, annual) and date. Price age is computed in the browser.
- **Reported, calculated, estimated.** The interface distinguishes:
  - *Reported*: taken from a filing (e.g. revenue).
  - *Derived*: computed from reported figures by a fixed rule (e.g. gross profit = revenue − cost of revenue, already tracked in `meta.derived`).
  - *Calculated*: a ratio or model output (e.g. ROE, DCF value).
  - *Estimated / assumed*: an assumption or proxy (e.g. LBO cash conversion, DCF growth).
- **Sample data** (the Vantage sample company, the Ledger sample month, the default portfolio) is labelled as sample data on screen.
- **No invented data.** Benchmarks, thresholds and historical figures are either sourced or labelled as conventions or illustrations.
- **Missing is not zero.** A figure a company does not report is shown as unavailable with its reason, never as 0. A zero is shown only when reported, or (planned) when the filing's own statement says so and has been reviewed.
- **Where a figure comes from.** When a figure is not the filer's primary tag (a compatible replacement, a component sum, or consolidated income verified against the filer's own EPS), the data carries the tag, the method and the evidence.
- **Stale prices are not current.** If market data cannot be fetched for at least 95% of companies, the weekly refresh publishes nothing and the previous dataset stays, with its own dates.

---

## 5. Out of scope for this stage

- User accounts, cloud sync, sharing between users.
- Real-time or intraday market data.
- Expanding the company universe beyond 189.
- Lessons, quizzes, curricula, grading, streaks or badges.
- Economic forecasting, live macroeconomic data, econometrics or DSGE models (the Economics Playground shows models with stated assumptions only).
- Visual redesign (Phase 7, before the final evaluation and release in Phase 8; see §2.12).
- Investment advice. Spire never recommends buying or selling a real security; valuation outputs are framed as the result of the student's assumptions.


### 5.1 Approved for later: Financial Motion

An approved Phase 7 design concept for showing how financial values change (REMEDIATION_PLAN, Phase 7). Not implemented.

---

## 6. Open product questions

| # | Question | Where it matters |
|---|---|---|
| P1 | ~~Default inflation value and its source~~ **Decided after Phase 3H, approved at the start of Phase 3I:** 2%, citing the Federal Reserve's longer-run goal for PCE inflation. It is an adjustable illustrative assumption, not a forecast; user-adjustable from −2% to 15% in Settings | Ledger, Portfolio |
| P2 | Naming pattern for Vantage and Ledger | Navigation |
| P3 | How the Summary verdict combines guideline, sector and history | Vantage |
| P4 | Whether to show percentiles for sectors with fewer than, say, 5 peers (current pipeline minimum is 3; 3–9 flagged as small samples since Phase 3B) | Vantage, Screener |
| P5 | Historical data source and licence for crash scenarios and the historical risk mode | Portfolio |
| P6 | Whether scenario sharing (URLs) is wanted, which requires routing | All |
| P7 | Whether the Accounting Lab should connect to Vantage (e.g. load a real company's statements) or stay self-contained at first. *Phase 5E.1 proposal: self-contained; later a one-way export of a fictional Lab business into Vantage, not an import of real statements (ACCOUNTING_LAB_ANALYSIS_SPEC §4).* | Accounting Lab |

The calculation-level open questions are listed in CALCULATION_SPEC §10.
