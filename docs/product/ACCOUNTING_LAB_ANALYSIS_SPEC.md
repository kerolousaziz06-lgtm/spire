# Accounting Lab Expansion: Accounting Experiments and Financial Analysis

**Status:** Phase 5E.1 proposal. §2 (the experiment framework and the experiments of §2.5 that need no periods) is implemented in Phase 5E.4A, as built in [ACCOUNTING_LAB_SPEC.md](ACCOUNTING_LAB_SPEC.md) §19, with the deviations listed there. §3 (financial analysis) is implemented in Phase 5E.4B for a single period, as built in [ACCOUNTING_LAB_SPEC.md](ACCOUNTING_LAB_SPEC.md) §20, with the deviations listed there (the adapter keeps cents; days measures and ROIC excluded). The Phase 5D experiments (five fixed experiments that prefill the form) are recorded in [ACCOUNTING_LAB_SPEC.md](ACCOUNTING_LAB_SPEC.md) §13.2. Product context and decisions: [ACCOUNTING_LAB_EXPANSION_SPEC.md](ACCOUNTING_LAB_EXPANSION_SPEC.md).

## 1. Principles

1. **Every figure comes from the engine.** An experiment or analysis builds candidate documents and reads the engine's reports. It never computes a statement figure itself. Analysis computes only ratios, differences and sums of report fields, each with a stated formula and a test.
2. **Nothing posts by accident.** Previews, sliders and comparisons evaluate documents in memory. Only an explicit "Apply" commits, through the ordinary document actions (undoable).
3. **Explicit baselines.** Every comparison names what it compares against ("compared with: your business as recorded", "compared with: FIFO").
4. **Direction is not desirability.** "Net income up 1,400" says nothing about whether that is good. Words such as "healthy", "strong", "weak", "safe" and "risky" are not used.
5. **Optional.** No experiment has a correct answer, a score or an end.

---

## 2. Experiment framework

### 2.1 Definition

An experiment is data:

| Field | Meaning |
|---|---|
| `baseline` | A document (a template, a Phase 5D fixture or the student's own business) |
| `steps` | Suggested transactions, as in Phase 5D (prefill only) |
| `variables` | Adjustable assumptions: each names a target (a setting, a policy, or a field of a named transaction), bounds, a step and a unit |
| `variants` | Alternative policies to show side by side (for example FIFO, moving average, LIFO) |
| `outputs` | Report figure keys to show (the `figures` keys of `view.ts`, extended) |
| `labels` | GAAP / Simplified / Comparison only (ACCOUNTS_SPEC §1) for every variant |

### 2.2 Policies and activity (decision D9)

Comparing "the same business under different measurement policies" requires that transactions record **what happened** and settings record **how it is measured**:

| Activity (transactions) | Policy (document settings, optional per-record override) |
|---|---|
| Units bought at a price; units sold at a price | Inventory cost flow: FIFO, moving average, LIFO |
| Equipment bought: cost, salvage, life | Depreciation method: straight line, declining balance, units of production |
| Credit sales and collections | Expected credit loss rate |
| Pretax activity | Income tax on or off, rate |
| Cash received in advance for service | (No policy choice under GAAP: ratable recognition. An upfront variant exists only as **Comparison only**) |

Then `evaluate(doc with policy P)` and `evaluate(doc with policy Q)` replay identical transactions under each policy, and every difference between the two reports is a measurement effect. A per-record override (one asset on declining balance) is stored on the record and wins over the document policy.

### 2.3 Non-destructive previews

- Moving a slider builds a candidate document from the baseline and the variable values and evaluates it (`runOf`, which is pure and cached by document identity). The session and its undo history are not touched.
- Evaluation is debounced while a slider moves; the last valid preview stays visible if a value makes the candidate refused, with the engine's reason.
- The preview is labelled "Preview: not recorded" with its baseline named.
- **Apply** is a separate button. It turns the candidate into ordinary actions (`changeSettings`, `replaceTransaction`, `addTransaction`) committed as one undo step. Applying to a business other than the untouched default asks first (Phase 5D rule).
- Property test: for any sequence of slider moves, previews and cancellations, the session document is identical (same object) to the one before; only "Apply" changes it, and applying gives the same report as entering the same transactions through the forms.

### 2.4 Comparisons

- **Side by side:** columns Baseline | Variant A | Variant B, with a difference column against the named baseline. Each column is one engine report.
- **Before and after:** the per-step change (exists, `changes(before, after)`) and the cumulative change since the baseline.
- **Branches:** "What if from here": a copy of the document up to step k, followed by different transactions. The two documents share a prefix; their final reports are compared like variants (§3.6).

### 2.5 Proposed experiments

| Experiment | Baseline and steps | Variables | Variants | Outputs | Label | Needs |
|---|---|---|---|---|---|---|
| **Inventory valuation** | Buy 100 units, buy 100 more at a changed price, sell 150 | Price change between purchases (−30% to +30%) | FIFO, moving average, LIFO; periodic variants inside the experiment only | Cost of goods, gross profit, ending inventory, net income, income tax, operating cash | GAAP (LIFO labelled US only) | 5E.3 |
| **Depreciation methods** | Buy equipment, depreciate | Life (3–10 years), salvage (0–40% of cost), units used | Straight line, double-declining, units of production | Depreciation, net income, carrying amount, operating cash (unchanged) | GAAP | 5E.3; multi-year view in 5E.5 |
| **Credit losses** | Credit sales, collections, a customer default | Expected loss rate (0–20%), amount written off | Allowance method; direct write-off | Credit loss expense and its timing, net receivables, net income, cash (unchanged) | GAAP; direct write-off Comparison only | 5E.2 |
| **Revenue timing** | Receive 12,000 for a year of service; recognize monthly | Months elapsed, coverage | Ratable (GAAP); all at receipt | Revenue, deferred revenue, net income, cash (identical) | GAAP; upfront Comparison only | 5E.2 |
| **Financing choices** | Buy 50,000 of equipment | Interest rate (0–15%), share of debt (0–100%) | Pay from cash; borrow; issue shares | Interest, net income, liabilities, equity, debt-to-equity, financing cash flow, cash | GAAP | 5E.2 (exists mostly) |
| **Tax timing** | A profitable year | Tax rate (0–40%), amount paid during the year | Tax off; tax on with payment now; tax on with payment later | Tax expense, tax payable, net income, operating cash | Simplified (statutory rate, no deferred tax) | Exists; deferred tax variant in Tier 3 |
| **Tax depreciation** (later) | Equipment, profitable year | Tax method | Same book method; accelerated tax method | Current and deferred tax, deferred tax liability, total tax (unchanged at a flat rate) | Simplified (one temporary difference) | Tier 3 |

"Needs" is the phase whose mechanics the experiment requires; the slider and comparison framework itself arrives in 5E.4 (ROADMAP §2).

Each experiment ships with hand-derived expected values for its default variable settings and at least two other settings, asserted in tests (ROADMAP §3). Benchmarks for inventory, depreciation, bonds, leases and deferred tax are in ACCOUNTS_SPEC §4.

### 2.6 Rules

- Variable bounds keep candidates inside the engine's limits; a value the engine would refuse is still evaluated and its refusal shown, not hidden.
- An experiment can be left at any point. The student's own business is never modified by entering, previewing or leaving an experiment.
- Static experiment text stays qualitative (the Phase 5D rule); figures come from reports.

---

## 3. Financial analysis

### 3.1 Four layers

| Layer | Produces | Source | May say |
|---|---|---|---|
| 1. Metric calculation | Ratios, margins, turnover, bridges | Report fields, stated formulas | The value, or why it is not available, not meaningful or not defined |
| 2. Attribution | Which transactions changed a figure, and by how much | Per-step reports (replay) | Exact contributions for linear figures; a stated decomposition for ratios |
| 3. Contextual interpretation | Sentences that connect facts | Rules over layers 1 and 2, the journal and disclosed assumptions | What happened and what drove it |
| 4. Evaluation needing more evidence | Questions and limits | Fixed text per topic | What the Lab cannot know |

Layers 1–3 are deterministic and tested. No layer is generated by a language model.

### 3.2 Metrics and reuse of Vantage (decision D10)

- An adapter `labCompanyInput(report)` maps the report to Vantage's `CompanyInput` (`src/lib/analysis.ts`) in dollars: revenue (net of returns), gross profit, operating income, net income, interest expense, total and current assets, inventory, cash, total and current liabilities, total debt (notes and bonds payable; finance lease liabilities once they exist, disclosed), equity, operating cash flow, capital expenditure (purchases of property, equipment and intangibles), depreciation and amortization. Market fields are empty, so multiples are "not available" and hidden.
- Reused from Vantage: the formulas in `assessProfitability`, `assessLiquidity`, `assessLeverage`, `assessEfficiency` and the value states of CALCULATION_SPEC §1.1 (negative equity makes debt-to-equity "not meaningful", zero revenue makes margins "not defined").
- **Not reused:** `health`, `verdict` and the guideline thresholds. Vantage rates real companies against stated guidelines; the Lab's businesses are fictional and small, and a rating would be a universal health score.
- ROIC is excluded until its tax-rate assumption (CALCULATION_SPEC §3.3) is defined for the Lab.
- Lab additions, defined in CALCULATION_SPEC when built: working capital; free cash flow (operating cash flow − capital expenditure); average-balance variants (opening and closing) where both balances exist, labelled; days sales outstanding, days inventory and days payables only in dated mode, using the number of months in the range (undated mode would need an assumed 365-day year and is excluded).
- Ratios are computed from integer cents as numbers and rounded only for display. Amounts are never rounded.

### 3.3 Attribution of linear figures

For any figure that is a sum of balances or flows (net income, cash, any account, working capital, each cash flow line), the change between two points equals the sum of the per-step changes, exactly, because each step's change is the difference between consecutive engine reports. This already holds for the Phase 5C change summary.

- The engine's income tax entry is recalculated after every transaction; its change is attributed to the step that caused it and labelled "tax recalculated after this transaction".
- Invariant for tests (`attribution-closure`): Σ step changes = final − baseline, for every figure, over every oracle sequence.

### 3.4 Ratios (decision D11)

A ratio R = N ÷ D does not split into per-transaction amounts that add up independent of order. The Lab therefore:

1. Shows R before and after, and attributes the numerator change ΔN and the denominator change ΔD exactly by transaction (§3.3).
2. Splits the ratio change into two terms with a stated formula:

   ΔR = ΔN ÷ D₀ (numerator effect at the old denominator) + N₁ × (1 ÷ D₁ − 1 ÷ D₀) (denominator effect at the new numerator).

   The identity is exact. The order (numerator first) is fixed and stated, because the other order gives different terms.
3. Does not decompose when D₀ or D₁ is zero or the ratio is not meaningful at either point (a sign change in equity).
4. Offers, optionally, sequential contributions "in recorded order", labelled as order-dependent.

Example: current assets 100,000 and current liabilities 50,000 (ratio 2.00) become 120,000 and 80,000 (ratio 1.50). Numerator effect 20,000 ÷ 50,000 = +0.40; denominator effect 120,000 × (1 ÷ 80,000 − 1 ÷ 50,000) = −0.90; total −0.50.

Shapley-value or regression attribution is not used: the cost grows exponentially with the number of transactions, and the result cannot be checked by hand.

### 3.5 Bridges

Each bridge is a list of report fields that closes exactly, asserted as an invariant in tests:

| Bridge | From → to |
|---|---|
| Cash | Opening cash → operating (by line, either method) → investing → financing → closing cash (exists in the cash flow statement) |
| Net income to operating cash | Net income → noncash adjustments → working capital → operating cash flow (the indirect method) |
| Retained earnings | Opening (as stated, adjustments) → net income → dividends → closing (exists) |
| Equity | Opening equity → shares issued → treasury stock → net income → dividends → closing |
| Net income by transaction | Baseline net income → each transaction's contribution (§3.3), largest first → current net income |
| Working capital | Opening → by account → closing |

### 3.6 Branches and decision comparison

- A branch is a new document: the first k transactions of the current one, then whatever the student records. It is saved as an ordinary scenario with an optional `parent` reference (scenario name and k), so the existing store and revival rules apply.
- Comparison of two documents shows their reports side by side, the metrics of §3.2 for each and the differences, against the one the student marks as baseline.
- The comparison says what differs in the transactions (the branch point and the different steps), so a difference in results is traceable to a difference in decisions.

### 3.7 Historical trends

- Only in dated mode, only for ranges of equal length (months against months, years against years), and only for periods that exist. No forecast or extrapolation.
- Growth rates follow the value states: a negative or zero base is "not meaningful" or "not defined".

### 3.8 Accounting policy effects

For a document and an alternative policy, the Lab shows both reports and their differences line by line, and states the constant: cash flows before tax are identical, so the differences are measurement. When tax is on, cash differs only through income tax paid, and the Lab says so with the figure.

### 3.9 Contextual interpretation (layer 3)

A fixed table of rules. Each rule has a condition on computed facts, a sentence template filled with report figures, and the figure keys it cites. Examples:

| Condition | Sentence (figures from the report) |
|---|---|
| Net income > 0 and operating cash < 0 | "Net income was 10,000 while operating activities used 15,000. Receivables rose 25,000 and inventory …" (the largest working capital lines) |
| Cash < 0 and all invariants hold | The Phase 5D distress sentence: distress is not an accounting error |
| Dividends declared > net income | "Dividends of 8,000 exceeded net income of 5,000; retained earnings fell 3,000." |
| Operating income < interest expense | "Operating income of 2,000 did not cover interest expense of 4,000." (a fact, not a prediction) |
| Financing inflow > operating cash flow, both nonzero | "More cash came from financing (40,000) than from operations (5,300)." |
| A policy comparison is open | "The two columns record identical activity; the differences come from the cost flow assumption." |

Every rule is tested both where it fires and where it must not. Text passes the Phase 5D content rules and a banned list ("healthy", "strong", "weak", "safe", "risky", "bankrupt", "buy", "sell", "always", "never").

### 3.10 Evaluation needing more evidence (layer 4)

Fixed, optional prompts per topic, for example: "Whether receivables of 25,000 will be collected depends on the customers, which the Lab does not model; the allowance is your estimate." "Whether this level of debt is manageable depends on future cash flows, which the Lab does not forecast."

**Not provided, in any layer:** industry averages or benchmarks, universal financial health scores, bankruptcy or default predictions (Altman Z-score and similar), credit ratings, valuations of the fictional business, or investment conclusions.

---

## 4. Future integration with Vantage and M&A (not to be implemented in Phase 5E)

| Integration | Proposal | Dependencies |
|---|---|---|
| Lab → Vantage | One-way, explicit export of an annual Lab report into Vantage's company input through `labCompanyInput`, labelled "fictional company from the Accounting Lab"; market fields empty; Vantage's sector and history context switched off for it | Phase 6 cross-module scenario envelope (REMEDIATION_PLAN E5); product question P7 (PRODUCT_SPEC §6) |
| Lab → M&A | Use a Lab business as an acquisition target in the M&A module; the acquisition mechanics of ACCOUNTS_SPEC §4.15 show the combined balance sheet and goodwill | Tier 4 acquisitions; Phase 6; M&A premium fix (REMEDIATION_PLAN backlog) |
| Vantage → Lab | Not proposed: a real company's statements cannot be turned into the journal and records the Lab needs |

---

## 5. Verification requirements

- Adapter: every `CompanyInput` field against hand values for the integrated year of ACCOUNTING_LAB_SPEC §11.9; missing fields are `null`, never 0.
- Each metric against a hand calculation, in every value state.
- `attribution-closure` over all oracle sequences; the ratio decomposition identity checked in exact rational arithmetic.
- Bridges close exactly for every benchmark and oracle state.
- Preview non-mutation property test (§2.3); "Apply" equals entering through forms.
- Each experiment's default and two other settings against hand-derived values; variants under identical activity have identical pre-tax cash flows.
- Interpretation rules: fire and do-not-fire cases; banned words; every cited figure equals its report field.
