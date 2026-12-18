# Economics Playground: product and calculation specification

**Status:** Phase 6A, implemented. An independent Economics module with two categories (Microeconomics, Macroeconomics) and four experiments. It is not connected to any other module; cross-module scenarios are Phase 6B.

**Related documents**
- [PRODUCT_SPEC.md](PRODUCT_SPEC.md) §2.11 (the module decision) and §2.12 (the revised roadmap)
- [EDUCATIONAL_CONTENT_SPEC.md](EDUCATIONAL_CONTENT_SPEC.md) §11.7c (how the playground explains)
- [../finance/TESTING_STRATEGY.md](../finance/TESTING_STRATEGY.md) §4.16 (verification)
- [REMEDIATION_PLAN.md](REMEDIATION_PLAN.md) §F (roadmap Phases 6A–8)

---

## 1. Purpose and philosophy

The playground lets a student change one economic assumption and see what a simple, stated model implies. Spire teaches through curiosity, not curriculum: there are no lessons, quizzes, scores or required order. It is not a forecasting tool and holds no live data.

Each experiment has:
- **one question** (for example "If a coffee shop raises its price, does it earn more?");
- **an interactive chart** that redraws as an assumption moves;
- **a few primary assumptions** (at most four), each a slider with a typed number field;
- **immediate consequences**: the key figures, before and after;
- **a short reading** generated from the figures, stating what changed and why within the model.

Secondary assumptions ("More assumptions"), the method ("How it is calculated"), the model's assumptions and omissions, and definitions are behind closed disclosures.

**What it does not do:** fetch Federal Reserve or other live data; forecast rates, inflation or prices; estimate elasticities or curves from data; recommend a price, an investment or a policy; econometrics or DSGE models.

## 2. Structure

| Category | Experiment | Question |
|---|---|---|
| Microeconomics | Supply and demand | When something shifts demand or supply, where do the price and the quantity settle? |
| Microeconomics | Price elasticity and pricing | If a coffee shop raises its price, does it earn more? |
| Macroeconomics | Interest rates and monetary policy | If the benchmark interest rate moves, how much does a company's interest bill change? |
| Macroeconomics | Inflation and purchasing power | What will savings be worth in today's purchasing power? |

**Navigation.** Sidebar entry "Economics" and landing card 07 ("Markets, rates and prices"). Category tabs follow the ARIA tab pattern (arrow keys, Home, End, roving tab index). Experiment buttons use `aria-pressed`.

**Persistence.** `spire:economics.playground` (schema version 1): the open experiment, each experiment's own values, and the fixed-cost toggle. On load every stored value is validated against its variable's bounds; an invalid or unknown value is dropped and its default used, never clamped to a bound. Clear all data resets it.

## 3. Architecture

- `src/lib/economics/`: the pure engine. No React, storage or network. Its only import outside the folder is `realReturn` and `toReal` from `src/lib/retirement.ts`, the retirement planner's verified inflation helpers (reused, not duplicated).
  - `core.ts`: variable definitions (`EconVariable`: key, label, unit, bounds, step, default, whether primary, help), validation, `compute` (no calculation runs on invalid inputs), `Measure` (available or not defined, with a reason), basis-point conversion, `allFinite`.
  - `rates.ts`, `inflation.ts`, `market.ts`, `pricing.ts`: one experiment each; inputs, the calculation, notices, assumptions and definitions.
  - `catalogue.ts`: categories, experiments, saved choices and their strict reviver.
  - `format.ts`: presentation only (US dollars, typographic minus, no "−0"). Figures keep full precision until formatted.
  - `interpret.ts`: the readings, and `ECON_BANNED` (words that would judge, advise or predict).
- `src/components/economics/`: `EconChart` (a dependency-free SVG chart: series, markers, guides, spans, arrows, an HTML legend and a text alternative), `EconControl` (slider plus typed field), `EconViews` (each experiment's chart, figures and reading).
- `src/modules/Economics.tsx` and `Economics.css`: the module. It holds no calculation.

**Reusable inputs.** Each experiment's inputs are a plain typed object (`DebtProfile` + `RateShock`, `InflationInputs`, `Market`, `PricingInputs`) built from validated variables, so a later phase can feed the same functions from another module. No such connection exists in 6A.

**Units.** Money in dollars inside the engine (debt is entered in $ millions and converted once). Rates and shares are decimals (0.04 = 4%). Basis points are converted only at the edge: 1 bp = 0.0001 = 0.01 percentage point.

## 4. Calculations

### 4.1 Interest rates and monetary policy

Inputs: total debt D, floating share s, fixed rate r_f, benchmark rate B, floating spread m, benchmark change Δ (bp), pass-through k (0–100%).

- Floating debt F = D × s; fixed debt X = D − F.
- Change in the floating borrowing rate δ = (Δ ÷ 10,000) × k.
- Interest before = X × r_f + F × (B + m). Interest after = X × r_f + F × (B + m + δ).
- Change = F × δ. Per basis point of benchmark change: F × k ÷ 10,000.
- Average borrowing cost = interest ÷ D; **not defined** when D = 0 (shown as such, not 0%).

**The specification's example.** +25 bp on $600 million of floating-rate debt, one-for-one pass-through, unchanged principal: 600,000,000 × 0.0025 = **$1,500,000** more interest a year.

**Defaults, by hand** (D = $1,000M, s = 60%, r_f = 5%, B = 4%, m = 1.75%, Δ = +25 bp, k = 100%): fixed 400M × 5% = 20.0M; floating 600M × 5.75% = 34.5M; before 54.5M; after 600M × 6.00% = 36.0M, total 56.0M; change +1.5M; $60,000 per basis point; average cost 5.45% → 5.60%.

**Benchmark versus contractual rate.** The benchmark (a policy or reference rate) is not the rate the company pays. The floating contractual rate is benchmark + spread, and only the pass-through share of a benchmark move reaches it in this model.

**Notices.** A benchmark pushed below zero (floors are not modeled); a floating contractual rate below zero; all debt fixed with a nonzero change; zero pass-through.

**Assumptions disclosed on screen:** one year on an unchanged principal (no repayment, new borrowing or refinancing); immediate pass-through, whereas real loans reset on set dates; fixed-rate debt keeps its rate until refinanced; constant credit spread; no hedging (swaps, caps, floors); no loan floors; interest expense only (no tax, revenue, cost or debt-value effect).

### 4.2 Inflation and purchasing power

Inputs: amount A, assumed inflation i (constant), nominal return n (constant), whole years t.

- Future nominal value = A × (1 + n)^t.
- Value in today's purchasing power = A × (1 + n)^t ÷ (1 + i)^t (`toReal`).
- Real return = (1 + n) ÷ (1 + i) − 1, exact (the Fisher relation (1 + n) = (1 + r)(1 + i)); not the approximation n − i (`realReturn`).
- Cash earning nothing: nominal A; purchasing power A ÷ (1 + i)^t; change 1 ÷ (1 + i)^t − 1.
- Price level after t years = (1 + i)^t (today = 1).

**Defaults, by hand** ($10,000, i = 3%, n = 4%, 10 years): 1.04^10 = 1.480244, so $14,802.44 nominal; 1.03^10 = 1.343916, so $11,014.41 in today's purchasing power; real return 1.04 ÷ 1.03 − 1 = 0.9709% (not 1%); cash $10,000 buys what $7,440.94 buys today, −25.59%.

**Edge cases.** Zero inflation: real = nominal every year. Deflation: cash gains purchasing power ($10,000 at −2% for 10 years = $12,238.81), with a notice. Return equal to inflation: real return exactly 0. A horizon of 0 years: every value equals the amount, with a note. Inflation of −100% or below cannot be entered (the bounds are −5% to 20%).

**Assumed, not observed.** The inflation rate is an assumption the student sets, held constant; it is not measured inflation (such as CPI) and not a forecast. The playground's inflation is independent of the Settings inflation used by Ledger and Portfolio.

### 4.3 Supply and demand

Linear curves: demand Qd = a − bP, supply Qs = c + dP (b, d > 0). Illustrative base: Qd = 120 − 2P, Qs = −20 + 2P (units per week, dollars). A demand shift adds to a; a supply shift adds to c. Slopes are secondary assumptions.

- **Domain.** Quantities cannot be negative: Qd = max(0, a − bP), Qs = max(0, c + dP). The choke price a ÷ b is where demand reaches zero; the minimum supply price −c ÷ d is where supply starts.
- **Equilibrium.** P* = (a − c) ÷ (b + d), Q* = a − bP*. Reported as an **interior equilibrium only when P* > 0 and Q* > 0**.
- **No valid equilibrium** is reported, never clamped or invented:
  - *No positive price* (P* ≤ 0): at any positive price sellers offer more than buyers want; the text names the quantities at a price near zero.
  - *No trade* (Q* ≤ 0): the highest price any buyer pays (the choke price) is at or below the lowest price any seller accepts; the lines meet at a negative quantity.
- **At a chosen price:** shortage = Qd − Qs when positive; surplus = Qs − Qd when positive.

**By hand.** Base: 140 = 4P, P* = 35, Q* = 50. Demand +20: 140 − 2P = −20 + 2P, P* = 40, Q* = 60. Supply +20: P* = 30, Q* = 60. Both +20: P* = 35, Q* = 70. Demand slope 4: P* = 140 ÷ 6 = 23.33, Q* = 26.67. At $25 in the base: 70 wanted, 30 offered, shortage 40. Demand −100 and supply +100: P* = (20 − 80) ÷ 4 = −15, no positive price. Both −100: choke $10, minimum supply price $60, no trade.

**Three distinctions shown on screen.** *Movement along a curve*: the price slider changes quantities demanded and supplied, not the curves. *A shift*: drawn as the old curve (dashed) and the new one, with an arrow "+20 at every price". *A change in equilibrium*: the before and after points and the figure "Change in equilibrium".

**Fixed chart domain** (quantity 0–240, price 0–100) so the axes do not jump while a slider moves.

### 4.4 Price elasticity and business pricing

A fictional coffee shop. Constant-elasticity demand Q = Q0 × (P ÷ P0)^E with E ≤ 0, an assumption the student sets, not an estimate.

- P1 = P0 × (1 + price change); Q1 = Q0 × (P1 ÷ P0)^E.
- Revenue = P × Q. Contribution profit = (P − variable cost per unit) × Q.
- Operating profit = contribution − fixed costs, **shown only when fixed costs are included**; otherwise "Not modeled". Operating profit is not net income (no interest or tax).
- Revenue rule under constant elasticity: a price rise raises revenue when −1 < E ≤ 0, leaves it unchanged at E = −1, and lowers it when E < −1. Profit depends on the variable cost as well.

**Defaults, by hand** (P0 = $4.00, Q0 = 1,000 a week, +10%, E = −1.2, variable cost $1.20, fixed $1,500): 1.1^−1.2 = 0.891926, so Q1 = 891.93; revenue $4,000.00 → $3,924.47 (−$75.53); contribution 2.80 × 1,000 = $2,800.00 → 3.20 × 891.93 = $2,854.16 (+$54.16); operating profit, when included, $1,300.00 → $1,354.16. A higher price lowered revenue and raised contribution profit. At E = −3 the same rise lowers contribution profit too ($2,800 → $2,404).

**Bounds.** Price change −50% to +100% (a price of zero or below cannot be entered); E from −5 to 0. Notices: a price below the variable cost; a change of 30% or more (constant elasticity is less reliable far from the starting price); E = 0.

**No pricing recommendation.** The reading states consequences within the model; it never says which price to choose.

## 5. Readings

Generated from the figures (`interpret.ts`), so they cannot disagree with the screen. They state the change and the within-model reason; they never judge (good, bad, better, safe, healthy, strong, weak), advise (should, recommend) or predict (will rise or fall). "Good" as the economist's noun ("the good's own price") is allowed. Examples at the defaults:

- Rates: "A +25 bp benchmark change adds $1.50 million a year to interest expense: $54.50 million → $56.00 million."
- Inflation: "$10,000 earning 4.0% a year becomes $14,802 in 10 years, worth $11,014 in today's purchasing power."
- Market (demand +20): "The equilibrium moves from $35.00 and 50 units to $40.00 and 60 units: price +$5.00, quantity +10 units."
- Pricing: "A +10% price ($4.00 → $4.40) sells 10.8% fewer coffees: revenue falls by $75.53 a week and contribution profit rises by $54.16."

## 6. Sources

The formulas are standard introductory results. They were checked against the following references from the author's knowledge of them; **no source was fetched online during Phase 6A**, and page or section numbers are not cited for that reason. A reviewer should confirm them against the editions to hand.

- OpenStax, *Principles of Economics* (3rd ed.): demand and supply, equilibrium, shifts versus movements along a curve, shortages and surpluses; elasticity and total revenue (the unit-elastic case); inflation, price indexes and real versus nominal values; monetary policy and interest rates.
- N. Gregory Mankiw, *Principles of Economics*: the same topics at introductory level; the Fisher relation between nominal and real interest rates.
- Pindyck and Rubinfeld, *Microeconomics*: constant-elasticity (isoelastic) demand Q = kP^E, whose point elasticity equals E everywhere.
- Irving Fisher, *The Theory of Interest* (1930): the exact relation (1 + nominal) = (1 + real)(1 + inflation).
- Basis point: one hundredth of a percentage point (0.0001), standard market usage.
- The interest-rate example in the Phase 6A brief (25 bp on $600 million = $1.5 million) is reproduced exactly.

## 7. Limitations

- Every model is deliberately simple and static: one year, one market, constant rates and elasticities, straight-line curves.
- Illustrative numbers (the base market, the coffee shop, the company's debt) describe no real market, company or economy.
- Rates: no reset dates, refinancing, maturity profile, hedging, floors or spread changes; interest expense only.
- Inflation: constant inflation and return; no taxes or fees; no distribution of outcomes.
- Market: competitive, linear, isolated; no time to adjust, taxes or price controls.
- Pricing: constant elasticity is a convenience, less plausible for large changes; no competitors' reactions, capacity limits or demand shifts.
- The playground is independent of the other modules and of the Settings inflation. Linking them is Phase 6B.
- Interface: the shared `NumericInput` commits each valid keystroke, so while typing "250" into a field bounded at 100 the value passes through 2 and 25 before 250 is refused; 25 stays in use and the message says so.
