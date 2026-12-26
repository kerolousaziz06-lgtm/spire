# Spire educational content specification

**Status:** Phase 2 standard. The shared framework with a Vantage pilot (Phase 4A) and Portfolio Stress Test coverage (Phase 4B) are implemented (§11); other modules are not. Explanations must describe the **corrected** methods in [CALCULATION_SPEC.md](../finance/CALCULATION_SPEC.md); content for a calculation ships only after its correction (see REMEDIATION_PLAN §B).

---

## 1. Principles

1. **Learning comes from experimenting.** Content supports the student's own exploration. No lessons, quizzes, required reading, progress tracking or prescribed order.
2. **Short by default, deeper on request.** A card never carries a textbook. One line is always visible; more is one click away.
3. **True to the math.** An explanation must describe what the code actually does, including its simplifications. If the two disagree, the content is wrong.
4. **Explain the number in front of the student.** Prefer "this company keeps 24¢ of each sales dollar" over "net margin is net income divided by revenue". The existing Vantage "meaning" sentences already do this well and are the model.
5. **Say when not to trust it.** Every important metric states its limitations and when it should not be read normally.
6. **No invented benchmarks.** Thresholds and "typical" values are either sourced or called rules of thumb. Never present a convention as a fact.
7. **No investment advice.** Valuation outputs are "what your assumptions imply", never "buy" or "sell".

---

## 2. Content layers

| Layer | Where | Length | Content |
|---|---|---|---|
| **0. Label** | Metric name | 1–4 words | Plain name; abbreviations expanded on first use in a card ("Return on equity (ROE)") |
| **1. Live meaning** | Under the value, always visible | One sentence, ≤ 30 words | What this value means for this company or portfolio, using the actual number |
| **2. Deeper context** | Expandable panel ("How this works") | 6 fields (§3), each 1–3 sentences | The content standard |
| **3. Try this** (optional) | Inside the deeper panel | One sentence | A suggested experiment: "Raise leverage to 6× and watch where the IRR comes from." An invitation, never a task |

The deeper panel must work with keyboard and screen readers (a disclosure button with `aria-expanded`, as `TickerFill.tsx` already does for withheld fields).

---

## 3. The content standard

Every important metric carries these six fields in its deeper panel:

| Field | Question it answers | Example (net margin) |
|---|---|---|
| **Measures** | What does this tell you? | How much of each sales dollar becomes profit after all costs, interest and taxes. |
| **Calculation / source** | How is it computed, or where does it come from? | Net income ÷ revenue, for the same period (TTM where available). |
| **High or low can indicate** | What might a high or low value suggest? | High: pricing power or a lean cost base. Low: a thin-margin model (e.g. grocery) or cost pressure. |
| **Limitations** | What can mislead? | One-off gains or charges move it; it says nothing about how much capital the business needs. |
| **Assumptions** | What choices influence the value? | Period basis (TTM vs fiscal year); figures as reported, not adjusted. |
| **Not normal when** | When should it not be read the usual way? | Revenue near zero; banks and insurers, whose "revenue" is defined differently. |

Rules:
- Each field is 1–3 sentences.
- The calculation field shows the formula in words; symbols only where the formula is the point (DuPont, DCF).
- "High or low can indicate" uses "can" or "may". Never "means" for an interpretation that depends on context.
- The "Not normal when" field must match the Not meaningful rules in CALCULATION_SPEC exactly.

---

## 4. Value-state messages

The four states from CALCULATION_SPEC §1.1 use consistent wording:

| State | Template | Example |
|---|---|---|
| Not available | "Not available: needs {input}." | "Not available: needs interest expense." |
| Not meaningful | "Not meaningful: {one-line reason}." | "Not meaningful: shareholders' equity is negative, so ratios that divide by equity have no normal reading." |
| Not defined | "Not defined: {condition}." | "Not defined: the discount rate must be higher than long-term growth." |
| Information notice | "{Condition}. {What it means}." | "Negative equity. Liabilities exceed assets, often after large share buybacks." |

These states are never coloured as good or bad.

---

## 5. Required concept explanations

Each entry below gives the six fields. Wording is a draft for review; final copy may be shortened but must not lose any field.

### 5.1 Volatility and volatility drag

- **Measures:** how widely yearly returns swing around their average. Spire uses the annual standard deviation of log returns.
- **Calculation / source:** Portfolio: from each asset's long-run assumption and the correlations between assets. Screener: measured from about 2 years of daily prices.
- **High or low can indicate:** high volatility means a wider range of outcomes, both good and bad.
- **Limitations:** it treats up and down swings the same, and a single number hides how often extreme years happen (see fat tails).
- **Assumptions:** constant over time in the simulation.
- **Not normal when:** the history used is short or includes a one-off event.
- **Volatility drag (deeper panel addition):** when returns swing, the typical (median) compound growth is lower than the average yearly return. A +20% year followed by −20% leaves you at 0.96, not 1.00. Roughly, compound growth ≈ average return − volatility² ÷ 2. This is why the median projected value grows more slowly than the expected return.
- **Try this:** set the same asset's volatility to 5% and then 25% in Settings; compare the median line.

### 5.2 Arithmetic vs geometric return

- **Measures:** arithmetic: the average of yearly returns. Geometric (compound annual growth rate): the steady yearly rate that gives the same ending value.
- **Calculation:** arithmetic = sum of yearly returns ÷ years. Geometric = (ending ÷ starting)^(1/years) − 1.
- **High or low can indicate:** a large gap between the two indicates high volatility.
- **Limitations:** quoting one without saying which is a common source of confusion.
- **Assumptions:** Spire's "expected return" input is the arithmetic average (per CALCULATION_SPEC §2.2, once approved).
- **Not normal when:** the period is short; a few years can produce any gap.

### 5.3 Percentiles

- **Measures:** the 5th percentile is the value that 5% of simulated outcomes fall below; the 50th is the median.
- **Calculation:** sort all simulated ending values; read the value at that position.
- **High or low can indicate:** a wide gap between the 5th and 95th percentiles means high uncertainty.
- **Limitations:** the 5th percentile is **not** the worst case. One in twenty simulated paths ends lower, and the model can't capture every real-world risk.
- **Assumptions:** depends entirely on the return, volatility and tail assumptions.
- **Not normal when:** the path count is small (1,000 paths gives only 50 below the 5th percentile).

### 5.4 Maximum drawdown

- **Measures:** the largest fall from a peak to a later low before a new peak.
- **Calculation:** Spire measures it on year-end values for each simulated path and shows the median across paths.
- **High or low can indicate:** a large drawdown means a long, painful decline is plausible, which matters if you might need to sell.
- **Limitations:** year-end values miss falls within a year, so real drawdowns are usually larger than shown.
- **Assumptions:** annual steps; no withdrawals.
- **Not normal when:** the horizon is very short (one or two year-ends).

### 5.5 Diversification and correlation

- **Measures:** correlation (−1 to +1) is how closely two assets move together. Diversification is the reduction in portfolio volatility from combining assets that don't move perfectly together.
- **Calculation:** portfolio volatility = √(wᵀΣw), where Σ combines each asset's volatility and the correlations.
- **High or low can indicate:** low or negative correlation between holdings lowers portfolio volatility without necessarily lowering expected return.
- **Limitations:** in real crises correlations often rise, so diversification helps less exactly when needed. Spire's simulation keeps correlations constant and does not cluster extreme years across assets.
- **Assumptions:** Spire's correlation table is an assumption, repaired to the nearest mathematically valid matrix (Settings → About explains the repair).
- **Not normal when:** the portfolio holds one asset, or assets in the same category.
- **Try this:** add bonds to an all-stock portfolio and watch volatility fall faster than expected return.

### 5.6 Sharpe ratio

- **Measures:** expected return above the risk-free rate per unit of volatility.
- **Calculation:** (expected return − risk-free rate) ÷ volatility.
- **High or low can indicate:** higher means more expected return for each unit of risk taken.
- **Limitations:** it penalises upside swings as much as downside; it is built from assumptions, not measured history.
- **Assumptions:** risk-free rate from Settings; constant weights.
- **Not normal when:** volatility is near zero (the ratio becomes unstable).

### 5.7 Nominal vs real

- **Measures:** nominal amounts are in future dollars; real amounts are in today's purchasing power.
- **Calculation:** real value = nominal value ÷ (1 + inflation)^years.
- **High or low can indicate:** a large nominal balance can buy much less than it sounds.
- **Limitations:** inflation is an assumption and varies over time.
- **Assumptions:** one constant inflation rate from Settings.
- **Not normal when:** comparing figures from different years without adjusting.

### 5.8 WACC and discount rates

- **Measures:** the return investors require for the risk of the cash flows being valued. WACC (weighted average cost of capital) blends the required return of shareholders and the after-tax cost of debt.
- **Calculation:** WACC = E/(D+E) × cost of equity + D/(D+E) × cost of debt × (1 − tax rate). In Spire it is entered directly as an assumption.
- **High or low can indicate:** a higher discount rate means future cash is worth less today, so value falls.
- **Limitations:** small changes swing the result a lot (see the sensitivity grid); estimating the cost of equity requires further assumptions.
- **Assumptions:** constant over the projection.
- **Not normal when:** the discount rate is at or below long-term growth (the model breaks; see 5.10).

### 5.9 FCFF vs FCFE

- **Measures:** free cash flow to the firm (FCFF) is cash available to everyone who funded the business, lenders and shareholders. Free cash flow to equity (FCFE) is what is left for shareholders after lenders are paid.
- **Calculation:** FCFF = operating cash flow + after-tax interest − capital spending. FCFE = operating cash flow − capital spending + net new borrowing.
- **High or low can indicate:** consistently positive FCFF means the business funds itself.
- **Limitations:** a single year can be distorted by working-capital swings or unusual investment.
- **Assumptions:** under US accounting, interest paid sits in operating cash flow, which is why FCFF adds it back.
- **Not normal when:** the starting cash flow is negative; a constant-growth projection would then project growing losses.
- **Pairing rule (deeper panel):** FCFF is discounted at WACC and gives enterprise value; subtract net debt to reach equity. FCFE is discounted at the cost of equity and gives equity value directly; subtracting debt again would count it twice.

### 5.10 Terminal value

- **Measures:** the value of all cash flows after the projection years.
- **Calculation:** last year's cash flow × (1 + long-term growth) ÷ (discount rate − long-term growth).
- **High or low can indicate:** when it is most of the total value, the result depends heavily on long-term assumptions.
- **Limitations:** extremely sensitive when the discount rate and growth are close.
- **Assumptions:** the business grows at a constant rate forever.
- **Not normal when:** the discount rate is at or below long-term growth: the formula has no answer, and Spire shows "Not defined".

### 5.11 Enterprise value vs equity value

- **Measures:** enterprise value is what the whole business is worth to all funders. Equity value is the part belonging to shareholders.
- **Calculation:** equity value = enterprise value − debt + cash.
- **High or low can indicate:** a big gap means heavy debt (or large cash).
- **Limitations:** "debt" choices (leases, pensions) and "cash" choices (short-term investments) change the gap. Spire's definitions are stated in the assumptions panel.
- **Assumptions:** book value of debt.
- **Not normal when:** banks, whose deposits and loans are operating items, not financing.

### 5.12 IRR vs MOIC

- **Measures:** MOIC (multiple on invested capital) is how many times the money came back. IRR (internal rate of return) is the yearly rate that turns the investment into that result.
- **Calculation:** MOIC = money out ÷ money in. With one payment in and one out, IRR = MOIC^(1/years) − 1.
- **High or low can indicate:** a high MOIC over many years can be a modest IRR; a fast flip can have a high IRR on a small MOIC.
- **Limitations:** IRR ignores the size of the gain; MOIC ignores time.
- **Assumptions:** Spire's LBO has one investment at entry and one payout at exit.
- **Not normal when:** the equity is wiped out (MOIC 0×, IRR −100%).

### 5.13 TTM vs fiscal year

- **Measures:** TTM (trailing twelve months) sums the four most recent quarters. Fiscal year is the company's last full reported year.
- **Calculation / source:** TTM from quarterly filings; fiscal year from the annual report.
- **High or low can indicate:** TTM is more current; fiscal year is audited and comparable across years.
- **Limitations:** mixing them in one ratio compares different periods.
- **Assumptions:** Spire labels each figure's basis.
- **Not normal when:** a quarter is missing or older than the rest; Spire then leaves the figure out.

### 5.14 Industry-relative performance

- **Measures:** where a company sits among companies in its sector, as a median comparison or percentile.
- **Calculation / source:** sector medians and percentile ranks from Spire's 189-company universe.
- **High or low can indicate:** a low margin can be normal for its industry (grocers) and a high one normal for another (software).
- **Limitations:** Spire's sectors are broad, and some have few companies (Real Estate has 1). Percentiles from a handful of peers are rough.
- **Assumptions:** sector classification from Yahoo Finance.
- **Not normal when:** the sector has fewer peers than the minimum; Spire then shows no comparison.

### 5.15 General guideline ratings

Every rated metric's deeper panel includes: "Strong / average / weak use general rules of thumb that apply across industries. Compare with the sector figure where shown." This replaces any implication that the thresholds are universal truths.

---

## 6. "Why it changed" notes

When a control changes a headline output, a short note explains the main driver. Rules:

- Shown next to the output, for a few seconds or until the next change; never blocks interaction.
- Generated from the calculation, not from canned text. Example sources: the attribution bars (LBO), the bridge (M&A), DuPont components (ROE), the PV split (DCF).
- Format: "{Output} {rose/fell} from X to Y mainly because {driver}."
- Only where the engine can identify the driver. No note is better than a guessed one.

Initial set:

| Module | Control | Note driven by |
|---|---|---|
| Portfolio | Horizon | Change in median and spread |
| Portfolio | Tail severity | Change in 5th percentile |
| Vantage Valuation | Discount rate, terminal growth | Change in PV of terminal value vs explicit period |
| Vantage LBO | Any slider | Largest change among attribution parts |
| M&A | Mix sliders | Change in new shares vs financing cost |
| Ledger | What-if sliders | Change in savings and savings rate |

---

## 7. Assumptions panel

Each module has a consistent "Assumptions" panel listing every assumption in force, its current value, whether it is adjustable and where, and (for fixed ones) why it is fixed. It includes the "not modelled" list:

| Module | Not modelled (draft) |
|---|---|
| Portfolio | Fees, taxes, transaction costs, intra-year moves, changing correlations, contributions (until E2) |
| Vantage DCF | Mid-year discounting, working-capital forecasts, changing margins, dilution |
| Vantage LBO | Taxes beyond the conversion proxy, minimum cash, multiple debt tranches, dividends to the sponsor |
| M&A | Target debt, fees, purchase-price allocation, integration costs, synergy phase-in |
| Ledger | Taxes on withdrawals, Social Security and pensions, salary growth, spending changes in retirement |

---

## 8. Module content inventory

| Module | Keep (good today) | Missing | Wrong today (fix with the corresponding correction) |
|---|---|---|---|
| Portfolio | Distribution and rebalancing notes in Settings; correlation repair note; heatmap legend; pointwise-band, drawdown and sampled-frontier notes (Phase 3G); illustrative-scenario method note, nominal/today's-dollars switch, real loss line, retirement "not guaranteed" and not-modelled notes (Phase 3H) | Volatility drag, percentiles, rebalancing, what the frontier line is, Sharpe, sequence risk | (Removed in Phase 3H: "Historical Crash Replay", "Recovered in", "On track / Borderline / At risk", "Pessimistic". Removed in Phase 3G: "Worst case (5%)", "Best case (95%)", "efficient frontier" label, the fat-tail note and the 5.9% benchmark text) |
| Vantage Health | Per-metric "meaning" sentences; DuPont intro and driver text; reconciliation messages | Six-field deeper panels; guideline-rating note; sector comparison text; Not meaningful reasons | "Total liabilities exceed total assets … cannot be right" for negative equity; D/E meaning sentence with a negative value ("owes $-116.54"); cash-conversion meaning with losses |
| Vantage Valuation | Multiple meanings; sector comps medians note; sensitivity intro; terminal-value share warning | WACC, FCFF vs FCFE, EV vs equity (deeper), terminal value condition | "keep below GDP ~3%"; "operating cash flow − capex" labelled as the DCF cash flow; "$…B" (all three removed: Phase 3C and 3E) |
| Vantage LBO | Attribution intro | IRR vs MOIC, leverage, conversion and fees explanations | "5-YEAR IRR"; "Entry EBITDA … ~15% D&A add-back" when D&A exists (both removed in Phase 3F: the label follows the hold, EBITDA is OI + D&A as reported) |
| Vantage Summary | Headline structure | Which basis the verdict used | "Tune these on the Valuation tab" (until fixed) |
| M&A | Subtitle; bridge labels; break-even notes | EPS, premium, cost of debt, opportunity cost of cash, accretion ≠ value creation | Missing-data cause; "Earnings rise by" |
| Ledger | Savings-rate bands note; fixed vs variable; emergency fund kept apart from retirement, success-rate meaning, today's-dollars switch, timing and not-modelled notes, illustrative category guides (Phase 3H) | Inflation in depth, sequence risk | (Removed in Phase 3H: "run through MonteVue"; "Every category, judged"; good/bad verdicts on spending bands) |
| Screener | Metric descriptions in the filter list; coverage counts | TTM vs FY, percentile meaning, why some sectors have no comps | Percent filters described only in the empty state |

---

## 9. Writing rules

- Plain words first; define a term the first time it appears in a card.
- Second person ("you") for the student's actions; describe companies in the third person.
- Use the actual number in Layer 1 sentences.
- Never "always" or "never" about markets.
- No recommendations to buy, sell or hold any real security.
- Numbers in explanations (e.g. "+20% then −20% leaves 0.96") must be arithmetic examples, not data claims. Data claims need a source.
- Keep sentence-level consistency with labels (same term for the same thing everywhere: "discount rate (WACC)", not sometimes "required return").
- Every interpretation keeps apart what the figures establish, what they may suggest, and what they cannot show (Phase 6C.2A.2). These need not be three paragraphs: one clause is often enough, and detail belongs behind a disclosure.
- Arithmetic is not a cause. "ROE is A × B × C" is a fact; "ROE is driven by C" is a claim that needs evidence.
- Do not praise or blame a figure. Do not call liabilities debt, EBITDA cash, or a failed check a wrong filing.
- When a reason is named, the data must support it. Otherwise give it as one possibility, or say what is missing.

---

## 10. Review checklist

Before content for a metric ships:

- [ ] All six fields present and 1–3 sentences each.
- [ ] Formula in the content matches the code.
- [ ] "Not normal when" matches the Not meaningful rules in CALCULATION_SPEC.
- [ ] No unsourced benchmark presented as fact.
- [ ] Layer 1 sentence uses the live value and reads correctly for negative, zero and extreme values.
- [ ] Works with keyboard and screen reader.
- [ ] Reviewed by someone with finance training.

---

## 11. Shared framework (implemented, Phases 4A to 4D and 5D)

Guiding phrase: "Spire should teach through curiosity, not curriculum." Every explanation is optional; nothing opens by itself, blocks a workflow or tracks what was read.

### 11.1 Architecture

| Piece | File | Role |
|---|---|---|
| Content types | `src/lib/learn/types.ts` | `ConceptContent` (static: the §3 fields, summary, formula, optional "Try this") and `ContextualExplanation` (dynamic) |
| Concept content | `src/lib/learn/concepts.ts` | Static entries and the §5.15 rating note |
| Explainers | `src/lib/learn/explain.ts` | Deterministic text from `Metric`, `DuPont` and `SimulationResult` outputs |
| Disclosure | `src/components/learn/Disclosure.tsx` | A button with `aria-expanded` and `aria-controls`; closed by default; Escape closes and keeps focus |
| Panel | `src/components/learn/Explain.tsx` | "How this works": contextual lines, filled formula, the six fields, rating note, "Try this" |

To add a metric: add a `ConceptContent` entry, write an explainer that only reads calculation outputs, pass `<Explain>` to the existing row or card (`MetricRow learn`, `StatCard extra`), and extend `npm run verify:learn`.

### 11.2 Rules for dynamic explanations

- **One source of numbers.** Explainers read results; they call no calculation function. The only arithmetic re-expresses outputs (a difference, a share). There is no model or network call.
- **Kinds are labelled apart:** result, *Arithmetic* (an exact identity), *What it can indicate* (hedged), *Keep in mind* (assumption or limitation), and value state. An identity is never presented as an economic cause.
- **Interpretation follows the number.** ROE is read as mostly from the multiplier only when its share exceeds half (assets more than twice equity); otherwise as resting more on return on assets. When assets do not exceed equity, no leverage reading is offered.
- **Value states (§4).** Not available, not meaningful and not defined give the state and reason only. Zero and negative values are real values and are explained.
- **Parts that do not reproduce the result** (DuPont against ROE) withhold the breakdown.

### 11.3 Pilot

| Example | Where |
|---|---|
| Static definition and filled formula | Vantage Health, net margin |
| Dynamic attribution (DuPont) | Vantage Health, ROE |
| Assumption and limitation disclosure tied to path count and value basis | Portfolio, 5th percentile |
| Unavailable / not meaningful / not defined | Net margin and ROE value states |

### 11.4 Portfolio Stress Test (Phase 4B)

Explainers are in `src/lib/learn/portfolio.ts`. Every panel starts closed; triggers name their topic.

| Card | Topics |
|---|---|
| Your Portfolio | Allocation and diversification |
| Median projected value | Median; arithmetic against compound growth; inflation |
| Percentile and loss cards | Percentiles; probability of loss |
| Fan of Possible Futures | Monte Carlo and its assumptions (forecast view only) |
| Risk Profile | Volatility; maximum drawdown; rebalancing |
| Stress scenarios | What the illustrative shocks cannot show |
| Will My Money Last? | Success share and order of returns |
| Frontier; correlation grid | Risk and return trade-off; correlation |

Optional experiments ("Try this") use existing controls: allocation, correlation (by changing holdings), horizon, inflation, rebalancing, New sample and the retirement plan. No text prefers a mix or a strategy. Sequence-of-returns risk is explained in words; Spire does not measure it separately.

### 11.5 Vantage (Phase 4C)

Contextual explainers are in `src/lib/learn/vantage.ts`; peer context is built by `src/lib/peerContext.ts`. Every panel starts closed, one per question rather than one per ratio.

| Place | Topics |
|---|---|
| Health headline | Six different questions; how the statements connect; when there is no number |
| Profitability | Net margin and ROE rows (pilot); margins and returns; growth and sector peers |
| Liquidity, Leverage, Efficiency | Near-term bills; debt and solvency; cash conversion |
| Valuation | What a multiple leaves out; what the DCF value rests on; free cash flow and WACC; terminal value and sensitivity |
| LBO | MOIC and IRR; leverage and repayment; where the gain comes from |
| Summary | Good business or good price |

Rules specific to Vantage:

- Business quality, financial health, growth, capital efficiency, risk and valuation are named as separate questions.
- Banks and insurers get no reading of liquidity, debt, cash-conversion or sector-margin measures, and no gross-margin or ROIC reading.
- Sector margin statistics use `peers.ts`, exclude the company itself, and are descriptive only below 10 peers. A gap between the general rating and the sector position is stated, not resolved.
- A difference between margins or between ROE and ROIC is arithmetic. It is never given as a cause.
- WACC is described as the user's input. DCF and LBO results are model results on assumptions.

Phase 6C.2A.2 applied the same rules to the text outside the panels: ratio sentences, the DuPont text, reconciliation notices and Screener definitions (CALCULATION_SPEC §3.2.1 and §3.2.2).

Sources for those corrections, checked 2026-12-25:

| Claim | Source | Read |
|---|---|---|
| Noncontrolling interests are part of equity, shown apart from the parent's equity; redeemable ones can sit outside permanent equity | Deloitte DART, Noncontrolling Interests roadmap, §8.2 (ASC 810-10-45-16, ASC 480-10-S99-3A): https://dart.deloitte.com/USDART/home/codification/broad-transactions/asc810-10/roadmap-noncontrolling-interests/chapter-8-presentation-disclosure/8-2-balance-sheet-presentation | Search extract |
| EBITDA is an earnings measure; the SEC staff reconcile it to net income | SEC staff, Non-GAAP C&DI 103.01 and 103.02: https://www.sec.gov/rules-regulations/staff-guidance/corporation-finance-interpretations/non-gaap-financial-measures | Page |
| ROA, ROE and the equity multiplier (assets ÷ equity) | OpenStax, *Principles of Finance* 2e, 6.6: https://openstax.org/books/principles-finance-2e/pages/6-6-profitability-ratios-and-the-dupont-method | Page |
| A strict quick ratio leaves out inventory and prepaid expenses | OpenStax, *Principles of Finance* 2e, 6.3: https://openstax.org/books/principles-finance-2e/pages/6-3-liquidity-ratios | Page |
| Value creation compares return on capital with the cost of capital | Damodaran, return measures paper: https://pages.stern.nyu.edu/~adamodar/pdfiles/papers/returnmeasures.pdf | Search extract |

Limits: the Codification itself was not read, and no individual company filing was checked. Spire's EBITDA is operating income plus depreciation and amortization, which can differ from net income plus interest, tax, depreciation and amortization. The text states the formula Spire uses.

Optional experiments use the existing sliders: WACC and growth, terminal growth, leverage and EBITDA growth, exit multiple.

Pilot wording corrected in this phase: liabilities are no longer equated with borrowing, a loss is no longer described as costs exceeding revenue, and the ROE experiment says that net income is held fixed although real borrowing would add interest.

### 11.6 M&A, Ledger and Screener (Phase 4D)

Contextual explainers are in `src/lib/learn/decisions.ts`. They take the outputs of `mna.ts`, `budget.ts`, `retirement.ts` and `screener.ts` as arguments. Every panel starts closed.

| Place | Topics |
|---|---|
| M&A deal card | Premium and consideration; paying with cash, debt or stock |
| M&A result card | Is accretive the same as good; synergies and financing costs; what the model leaves out |
| Ledger header | Income, spending and savings |
| Ledger Categories | Fixed and discretionary spending |
| Ledger Goals | Short-term cash and long-term wealth; compounding and inflation; contributions, withdrawals and success rate |
| Screener results | What passing shows; what each kind of limit tells you; blank and n/m figures; absolute or within a sector |

Rules specific to these modules:

- EPS accretion is never presented as value creation, and no financing method is called better. Both directions are said: a deal can raise EPS and cost more than it is worth, or lower EPS and still be worth its price (Phase 6C.2A.4).
- An offer above the market price is a premium and one below it a discount. Neither is called good or bad, and a withheld premium is explained, not shown as 0%.
- A breakeven price is given only where one exists, with what happens to EPS on both sides of it.
- Budget wording is descriptive: no target, no judgement of a spending choice.
- A success rate is a share of simulated paths, not a personal probability.
- Passing a screen is not suitability or quality. Blank and not-meaningful figures are counted, never treated as zero.

Optional experiments use existing controls: offer price, consideration mix, synergies, a variable-spending slider, today's and future dollars, years to retirement, screen limits and sector.

### 11.7 Accounting Lab (Phase 5D)

Eleven concept entries (`lab*` in `concepts.ts`) with their own field labels (`fieldLabels`, since the Lab's ideas are relationships rather than ratios), and two added explanation kinds, "What drove it" and "Why it matters". Explainers are in `src/lib/learn/accounting.ts`; placement and the optional experiments are in ACCOUNTING_LAB_SPEC §13. Proposed expansion (Phase 5E.1, not implemented): each new transaction kind gets a concept entry and an explainer under the same rules, and analysis text adds the rules of ACCOUNTING_LAB_ANALYSIS_SPEC §3.9–3.10 (no ratings, benchmarks or predictions).

### 11.7a Accounting Lab experiments (Phase 5E.4A)

The experiments workspace (ACCOUNTING_LAB_SPEC §19) follows the rules above: optional, no task, no score, no order. Each experiment opens with a question ("Prices changed between two purchases. Which cost goes to the goods sold, and what does that change?"), then the variable, the comparison and the difference from a named baseline, then a short "What this shows" list generated from the previewed figures. Formulas, assumptions, definitions and the notes on each column sit behind closed disclosures. Content rules specific to experiments:

- Every comparison names its baseline and says it is a preview that is not recorded.
- Each experiment states which kind of change separates its columns: real economic activity, accounting measurement, a counterfactual comparison, or payment timing. Measurement explanations say that cash is unchanged; tax timing distinguishes the same tax expense from different tax paid.
- Policies are not presented as choices made to reach a result: a policy reflects how the business operates and is applied consistently.
- Treatments that are not GAAP are labelled "Comparison only, not GAAP" (direct write-off) or "incorrect" (revenue at receipt), and are never applicable. LIFO is labelled US GAAP only, with IFRS and the tax conformity rule disclosed.
- No judging or advice words (healthy, strong, weak, safe, risky, bankrupt, buy, sell, always, never, better, worse, good, bad, improve, optimal, best, worst); asserted in `verify:accounting-lab`.

### 11.7b Accounting Lab financial analysis (Phase 5E.4B)

The analysis workspace (ACCOUNTING_LAB_SPEC §20) helps a student see what happened, which recorded transactions contributed, and what a responsible reading would still need. It is optional and read only, with no task, score or order.

- Observations come first, at most three at a time, each split into what the figures show, the accounting relationship, a possible reading, and what the Lab cannot tell you. Figures and calculations sit behind disclosures.
- Relationships are stated as accounting ("Receivables increased and absorbed operating cash"), never as claims about people ("customers are in financial difficulty"). A possible reading is hedged. A contribution is called an accounting effect, not a cause.
- The gap between net income and operating cash flow is explained from the statement's own reconciling items (ACCOUNTING_LAB_SPEC §20.7). "Timing" is used only for working capital; a disposal gain is not a timing difference.
- No metric is rated. Higher margins, lower debt and higher returns are not called desirable, no industry benchmark is invented for a fictional business, and there is no health score or recommendation. Each metric states its formula and basis (flow, balance at this point, or average).
- Comparisons name their baseline and the kind of difference (activity, measurement, counterfactual, payment timing); comparison-only treatments are labelled as such.
- The banned-word list of §11.7a is extended with distress, fail, danger and "red flag", and is asserted over every analysis text.

### 11.7c Economics Playground (Phase 6A)

The Economics module (ECONOMICS_SPEC) teaches through curiosity, not curriculum: no lessons, quizzes, scores, required order or forecasts. Each experiment is one question, one chart, at most four primary assumptions, the figures before and after, and a short reading. Secondary assumptions, the method, the model's assumptions and omissions, and definitions sit behind closed disclosures. Content rules specific to the playground:

- **Model outputs, not predictions.** The header says the experiments are models with stated assumptions, not forecasts. Readings describe what the model implies ("adds $1.50 million a year to interest expense"), never what will happen. No live or current data is shown or fetched.
- **Assumptions are named as assumptions.** Inflation is "an assumption you set, held constant every year. It is not measured inflation and not a forecast." Elasticity is "an assumption, not an estimate." The benchmark rate is "not a current market rate."
- **Distinctions the screens keep apart:** the benchmark rate and the contractual borrowing rate (with explicit pass-through); fixed and floating exposure; nominal and real values (exact Fisher relation, and the 1% approximation shown not to hold); movement along a curve, a shift of a curve, and a change in equilibrium (drawn differently: the price guide, a dashed old curve with an arrow, two equilibrium points); revenue, contribution profit, operating profit (only when fixed costs are included) and net income (not modeled).
- **Point elasticity and larger changes (Phase 6C.2A.2).** Elasticity is defined for a very small price change. For the change on screen, the reading gives the model's price, quantity and revenue multipliers. The midpoint measure is named only as a different measure that is not used.
- **Honest unavailable states.** A market without a valid interior equilibrium says so and why, with no equilibrium drawn; an average borrowing cost with no debt is "not defined"; operating profit without fixed costs is "Not modeled".
- **No unsupported causal claims or advice.** A reading may give the mechanism inside the model ("each coffee carries $3.20 over its variable cost instead of $2.80, and the number sold changes too"); it does not claim what a central bank, market or business will do, and never recommends a price, investment or policy. The banned list `ECON_BANNED` (good, bad, better, worse, best, worst, optimal, should, must buy, recommend, always, never, guarantee, will rise/fall/happen, safe, risky, healthy, strong, weak) is asserted over every reading, notice, help text, method line, assumption and definition across 200 seeded cases; "good" as the economist's noun ("the good's own price") is allowed.
- **Notices, not warnings.** Unusual settings (deflation, a negative benchmark, a price below variable cost, a large price change for constant elasticity, zero pass-through) add a plain sentence explaining what the model does there.

### 11.8 Limitations

- Settings has no explanations.
- The Screener does not show each figure's filing date or stale-input reason; the dataset rows do not carry them. The Assumptions panel (§7) and "Why it changed" notes (§6) are not built.
- Historical context is revenue growth only (one and three years); there is no multi-year margin, return or leverage history.
- Sector statistics cover net margin only on the Health tab (multiples have their own sector table), and sectors are broad.
- Peer and growth figures need a filled ticker.
- Stale data is described in words; the explainers do not read filing dates.
- Content has not had the finance review in §10.
- Panels are long on narrow screens; layout is deferred to Phase 7.
- Economics Playground: the sources in ECONOMICS_SPEC §6 were not re-checked online in Phase 6A, and the content has not had the review in §10.
