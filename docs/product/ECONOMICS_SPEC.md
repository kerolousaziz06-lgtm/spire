# Economics Playground: product and calculation specification

**Status:** Phase 6A and Phase 6B, implemented. An Economics module with two categories (Microeconomics, Macroeconomics) and four experiments. Phase 6B connects its interest rate engine, optionally, to Vantage and M&A (§8). No other module is connected.

**Related documents**
- [PRODUCT_SPEC.md](PRODUCT_SPEC.md) §2.11 (the module decision) and §2.12 (the revised roadmap)
- [EDUCATIONAL_CONTENT_SPEC.md](EDUCATIONAL_CONTENT_SPEC.md) §11.7c (how the playground explains)
- [../finance/TESTING_STRATEGY.md](../finance/TESTING_STRATEGY.md) §4.16 (verification), §4.17 (Phase 6B)
- [../finance/CALCULATION_SPEC.md](../finance/CALCULATION_SPEC.md) §3.9 and §7.5 (the integrations' formulas)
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

**Large price changes (Phase 6C.2A.2, audit E-01).** The reading used to say that the percentage change in quantity was larger than the percentage change in price. That holds for a very small change only: at −1.2, +50% sells 38.5% fewer. The reading now gives the multipliers of the model itself:

- Price × (1 + Δ); quantity × (1 + Δ)^E; revenue × (1 + Δ)^(1 + E).
- At −1.2 and +50%: 1.500 × 0.615 = 0.922, so revenue falls. At −0.5 and −20%: 0.800 × 1.118 = 0.894. At −1 the two cancel.
- The direction of revenue depends only on whether E is below, at or above −1, for any size of change.
- The midpoint (arc) formula is not used: over a large change it does not equal the constant E of this model.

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

Phase 6A cited these from knowledge. **Phase 6B checked them online (2026-12-17)** and corrected what could not be supported. Every on-screen claim was compared with the verified sources below; none needed changing.

| Claim used in Spire | Verified against | Result |
|---|---|---|
| Below equilibrium price, quantity demanded exceeds quantity supplied (shortage); above it, a surplus; shifts versus movements along a curve | OpenStax, *Principles of Economics* 3e, ch. 3 (3.1–3.3 and "Key Concepts and Summary"), openstax.org/books/principles-economics-3e | Supported |
| Unit elasticity leaves total revenue unchanged; elastic demand: a price cut raises revenue; inelastic: a price rise raises revenue | OpenStax 3e, 5.3 "Elasticity and Pricing" (and 5 "Key Terms") | Supported |
| Real value = nominal value ÷ (price index ÷ 100) | OpenStax 3e, 19.2 "Adjusting Nominal Values to Real Values"; inflation tracking in ch. 22 | Supported. Phase 6A placed both under one chapter heading; the chapters are 19 and 22 |
| Exact real-return relation (1 + i) = (1 + r)(1 + π); r ≈ i − π is an approximation that worsens as inflation rises | Standard algebra, as set out in Wikipedia "Fisher equation" and Saylor *Macroeconomics: Theory through Applications* 16.14 | Supported |
| Attribution to Irving Fisher | Fisher, *The Theory of Interest* (1930), econlib.org: real rate = money rate less the rate of change of the price level, "one point … for every one per cent" | **Corrected.** The 1930 book states the subtractive rule of thumb, not the exact multiplicative form; Spire now attributes the nominal/real distinction to Fisher and the exact form to the standard algebra. Laidler ("The Fisher Relation", UWO) notes the distinction itself goes back to Marshall (1887) |
| Constant-elasticity demand Q = kP^E has the same point elasticity E everywhere, and is the only form that does | CORE Econ, *The Economy*, Leibniz 7.8.1; Wikipedia "Isoelastic function" | Supported. **Pindyck and Rubinfeld removed as a citation**: the passage was not found |
| Arc (midpoint) elasticity is a separate measure from the point elasticity of a constant-elasticity curve | Saylor, *Principles of Economics* 5.1, saylordotorg.github.io/text_principles-of-economics-v2.0/s08-01-the-price-elasticity-of-demand.html (read 2026-12-25) | Supported. The multipliers above are derived from the model, not quoted |
| Mankiw, *Principles of Economics* | — | **Removed**: not checked against a copy; the claims it was cited for are covered above |
| A basis point is one hundredth of a percentage point (0.0001); 100 bp = 1 percentage point | Cornell LII Wex "basis point"; Wikipedia "Basis point" | Supported |
| Floating-rate loans reset on set dates (commonly quarterly or semi-annually) to a benchmark such as SOFR plus a fixed spread | Wikipedia "Floating interest rate"; Corporate Finance Institute "Floating interest rate"; AFP "SOFR loans are here" | Supported. Spire never names a live benchmark value |
| The interest-rate example in the Phase 6A brief (25 bp on $600 million = $1.5 million) | Arithmetic | Reproduced exactly |

## 7. Limitations

- Every model is deliberately simple and static: one year, one market, constant rates and elasticities, straight-line curves.
- Illustrative numbers (the base market, the coffee shop, the company's debt) describe no real market, company or economy.
- Rates: no reset dates, refinancing, maturity profile, hedging, floors or spread changes; interest expense only.
- Inflation: constant inflation and return; no taxes or fees; no distribution of outcomes.
- Market: competitive, linear, isolated; no time to adjust, taxes or price controls.
- Pricing: constant elasticity is a convenience, less plausible for large changes; no competitors' reactions, capacity limits or demand shifts.
- The playground is independent of the Settings inflation. Phase 6B links only its rate engine, and only to Vantage and M&A, through each module's own optional experiment (§8).
- Integrations: one year, no reset dates or part-year effects, no hedging, spreads held, principal constant; floating share and pass-through are the student's assumptions, never data.
- Interface: the shared `NumericInput` previews each valid keystroke, so while typing "250" into a field bounded at 100 the value passes through 2 and 25; 250 is refused and the value from before the edit returns, as the message says (CALCULATION_SPEC §8.1.1; before Phase 6C.2A.1, 25 stayed).

## 8. Integrations (Phase 6B)

Two modules use the playground's rate engine. Each integration is optional and closed by default. It changes nothing outside its own assumptions.

### 8.1 Shared scenario interface (`src/lib/economics/scenario.ts`)

- `EconShock`: one kind for now, `{ kind: 'benchmarkRate', shockBp }`, bounded to −500…+500 bp.
- `ScenarioOutcome<R>`: `ready` (result plus report), `needsInput` (what is missing, in words) or `unavailable` (why the case is not modeled). A calculation never runs on missing or invalid assumptions. Invalid values are asked for again and never clamped.
- `ScenarioReport`: what changed, what stayed constant, the user's assumptions, what was calculated, and what the model cannot establish. Each entry carries a provenance: `reported` (the filing's figure, unchanged, with its date), `entered` (a figure in the module that does not match a filing), `assumed` (supplied by the student), `held` or `calculated`.
- `ScenarioModule` names Vantage and M&A as implemented, and Accounting Lab, MonteVue, Ledger and Screener as future users. Nothing is wired to those four.
- **There is no global shock.** Each module keeps its own assumptions under `spire:economics.scenarios`: `{ vantage, mna }`, revived strictly. Neither adapter reads the Playground's stored choices, and changing one module's scenario never changes another's.
- Both adapters reuse the engine rather than copy it. `exposureChange` and `borrowingRateChangeOf` in `rates.ts` now also back the Playground's own rate experiment. M&A uses the existing `runMna` unchanged.

### 8.2 Vantage: interest rate exposure (`companyRates.ts`, `CompanyRateExperiment.tsx`)

The experiment sits on the Health tab, inside the Leverage card, as a closed disclosure.

```
borrowing rate change = shock (bp) ÷ 10,000 × pass-through
floating debt         = debt × floating share          fixed debt = debt − floating debt
Δ interest a year     = floating debt × borrowing rate change
per basis point       = floating debt × pass-through ÷ 10,000
scenario interest     = interest expense + Δ interest       (only when interest expense is available; hypothetical)
Δ net income          = −Δ interest × (1 − tax rate)        (only with a tax rate, available net income, and the debt and net-income dates ≤ 100 days apart)
```

- **Exposure is never inferred.** The floating share and the pass-through start empty for every company. The result reads "Not calculated yet" until the student types both. Neither industry, debt size nor company name sets them.
- **Provenance.** When the company came from a ticker, the panel reads the same local filing file Vantage fills from. A figure is "reported" only if Vantage's value equals the filed value, and it carries the filing date (a balance is "at" a date, a flow is "for the period to" it). A figure the student has edited is "entered". A figure withheld by the data pipeline (for example AAPL interest expense, last reported 1,119 days before the rest of the filing) is shown as unavailable, with the pipeline's reason.
- **While the filing is loading**, the panel says so and shows no figure or source label.
- **Missing debt.** The experiment asks for a clearly labelled hypothetical balance. A student may also choose a hypothetical balance over reported debt. It is stored only with the experiment's assumptions; the company's figures are never written.
- **Missing interest expense.** The change is still shown, but no "scenario interest expense" is produced.
- **Not applied** to banks, insurers and broker-dealers: rates move their asset income as well, and their funding is not ordinary debt.
- **Nothing else moves:** not the statements, WACC, the DCF, the LBO, the share price, growth or saved assumptions. The report says so.
- **Isolation.** Assumptions are stamped with the company key (`ticker:XYZ`, or `vantage:manual`). They are cleared whenever another company loads (ticker, preset, reset). Assumptions stamped for another company are never applied, even if storage is edited. A unit change in Settings converts the hypothetical balance like every other statement figure. Clear all data removes it.

### 8.3 M&A: financing rate sensitivity (`dealRates.ts`, `DealRateExperiment.tsx`)

The experiment sits in its own full-width row below the deal and result, as a closed disclosure.

```
Δ debt rate  = shock ÷ 10,000 × pass-through to debt       (default 100%)
Δ cash rate  = shock ÷ 10,000 × pass-through to cash       (default 0%: the return given up on cash is held)
scenario deal = original deal with only debtRate and cashRate replaced; runMna(acquirer, target, scenario deal)
reconciliation: Δ pre-tax cost = debt consideration × Δ debt rate + cash consideration × Δ cash rate
                Δ earnings = −Δ pre-tax cost × (1 − tax rate);  Δ EPS = Δ earnings ÷ pro-forma shares
                (equals the difference between the two engine runs; shares and offer value do not change)
```

- **Defaults, by hand.** The offer is 25 × 0.5 = 12.5. Debt 2.5 at 6% → 7%, so financing cost goes from 0.225 to 0.250. EPS 5.1833 → 5.1667, and accretion +3.67% → +3.33%. The EPS change is −0.0167 = −0.025 × 0.75 ÷ 1.125.
- **What is held:** the offer, the financing mix, synergies, the tax rate, both companies' figures, and the return on cash unless its own pass-through is raised. The original deal is never modified, and there is no "apply" button.
- **Edge cases:**
  - Zero debt: no change, with a notice.
  - A structurally invalid deal: unavailable, with the engine's own reason.
  - A rate pushed below zero: not modeled.
  - Accretion withheld in either run (acquirer EPS ≤ 0, or a pro-forma loss): EPS still reconciles and is compared in money, with the true reason. The accretion change is null, never zero.
  - A missing market price for the target does not matter here. A missing net income, share count or offer makes the experiment unavailable (CALCULATION_SPEC §7.4).
  - A verdict flip is described as EPS arithmetic, not a change in the deal's value.
- The panel states that accretion measures EPS, not value creation.

### 8.4 Remaining integration ideas (not implemented)

- **Accounting Lab:** post the hypothetical interest change as an accrual in a scenario workspace, so the student sees it reach the three statements.
- **MonteVue:** a rate scenario applied to the bond sleeve through duration (needs a duration assumption per holding).
- **Ledger:** the Playground's inflation assumption reaching the real value of a savings goal (E1, E2).
- **Screener:** list companies by interest coverage after a hypothetical shock. This would still need a disclosed floating share per company, which the data does not have, so it would remain user-entered.
- **Vantage DCF:** an explicit, opt-in link from the benchmark change to the risk-free rate in WACC. Deliberately not done: 6B must not change valuations.
- **M&A:** a refinancing-date schedule (part-year effect), and the target's own floating debt.
