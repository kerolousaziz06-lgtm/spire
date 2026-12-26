# Spire pre-redesign functional audit

**Phase:** 6C.1 (audit and documentation only). **Audited commit:** `178586d`. **Audit date:** 2026-12-24.
**Status:** for owner review. Nothing in this document has been implemented. No code, test, dataset or interface was changed.

## 1. Summary

The calculation engines are sound. Monte Carlo, retirement, M&A, inventory costing and the economics formulas matched independent calculations. The problems are in what surrounds the engines: the sentences that interpret a number, the thresholds that rate it, the assumptions fed in, and the committed dataset.

The findings that matter most, because a student would learn something false:

1. **Vantage says 26 real filings cannot be right** (V-01). It has no place for noncontrolling interests, the likely cause, so it reports an error and withholds the verdict.
2. **The Screener and Vantage disagree about the same company** (D-01). Costco's gross margin is 5.4% in one and 12.8% in the other.
3. **Some revenues are partial figures** (D-02). Humana shows $7.1B; the project's own records give a filed total of $129.7B. Six more companies are listed under the same fault.
4. **Vantage's DuPont sentence praises losses and invents debt** (V-02). A −30% ROE is called "Impressive".
5. **One set of thresholds rates every industry** (V-03). No utility is rated healthy and 13 are "Financially strained".
6. **MonteVue's CD assumption beats bonds on both return and risk** (MV-01), so diversifying into bonds looks pointless.
7. **The Ledger what-if slider shows the wrong amount and disappears at zero** (L-01).
8. **M&A shows a 0.0% premium when there is no price, and a negative breakeven price** (M-01, M-02).

There are **30 confirmed defects** (11 high, 14 medium, 5 low) and **13 potential concerns**. No finding is critical: nothing crashes, loses saved work or corrupts an engine.

All 2,835 automated assertions and 336 browser checks pass at this commit. They catch none of the eight problems above; the separate data gate catches the dataset ones. The tests check that code does what the specification says; most of these defects are in wording, thresholds or data the specification did not question.

## 2. Method and limits

| Method | What was done |
|---|---|
| Specifications | Read in full: development workflow, remediation plan, calculation spec, product spec. Read in part: data coverage, educational content, economics, testing strategy. The Accounting Lab specs were used for reference only. |
| Code | Read the engines, interpretation text and main screens of all seven modules. The Accounting Lab posting code was sampled, not read line by line. |
| Independent calculation | Separate implementations or closed forms for Monte Carlo, retirement, accretion and three inventory cost flows. |
| Real-company sweep | All 189 committed companies run through the Vantage checks, ratios, DCF and LBO at default assumptions. |
| Browser | Scripted use of every module in Chrome: extreme and invalid entries, reloads, corrupted saved state, module switching, and widths of 375 and 768 px. |
| Sources | See §9. Several accounting points rest on secondary sources, and this is marked. |

**Not done.** No finance or accounting professional reviewed this. No student testing. No screen-reader test. No check of company figures against original filings; where a filed total is quoted, it comes from the project's own Phase 3I evidence. The expanded dataset candidate could not be inspected (§7.2).

### Independent checks that agreed

| Check | Spire | Independent |
|---|---|---|
| S&P 500, 10 years, 100,000 paths: median | $174,358 | $174,449 (closed form) |
| Same: 5th percentile | $77,573 | $77,898 |
| Same: 95th percentile | $392,399 | $390,669 |
| Same: mean | $196,870 | $196,715 |
| Retirement success, 60/40, 10 years saving, 25 years spending | 30.65% | 30.58% (separate simulation) |
| M&A pro forma EPS and accretion | $4.93382, −1.3235% | identical by hand |
| Lab net income: FIFO, LIFO, moving average | $27,900, $18,900, $23,400 | identical by hand |

Corrupted saved data did not break any module. A valid M&A offer survived a reload. No console error appeared in any browser run.

## 3. How to read a finding

**Severity**
- **High:** a student is shown a wrong figure, or a false conclusion, in ordinary use.
- **Medium:** misleading in a less common case, or a control that misbehaves but can be recovered.
- **Low:** imprecise wording or a small inconsistency.

**Complexity:** S (one place, hours), M (several files with new tests), L (pipeline, or a method needing approval).

**Phase:** 6C.2 (before the redesign), Data (the dataset release, before public release), 7 (redesign), Future.

**Evidence:** *browser* (seen in the running app), *engine* (run in code), *code* (read in the source).

## 4. Confirmed defects

### 4.1 Vantage

#### V-01. Filed balance sheets are reported as wrong
- **Severity:** High. **Complexity:** S for wording, L to collect the missing figure. **Phase:** 6C.2, then Data.
- **Evidence (browser, engine):** fill KMI. Vantage says "1 figure cannot be right… The balance sheet does not balance", with equity "entered" as $31.6B against $32.8B implied. The same happens for 26 of 189 companies: AEP, APD, BEN, BLK, CVX, D, EQT, FANG, FE, GPN, IVZ, KMI, LIN, LNG, MPC, NEE, PLD, PM, PSX, SLB, SO, SPGI, THC, TROW, TW, VIRT. `src/lib/analysis.ts:319`.
- **Expected:** assets = liabilities + parent equity + noncontrolling interests. A gap that could be noncontrolling interest is a caution, not an error.
- **Actual:** any gap over the tolerance is an error. Ratings and the verdict are withheld.
- **Why noncontrolling interest is the likely cause:** every one of the 26 gaps is positive, which is the direction noncontrolling interest produces. The individual filings were not checked. SO also has balance dates that differ.
- **Consequence:** the student is told a real filing is impossible, and misses a core consolidation idea.
- **Correction:** for a positive gap, explain that it is consistent with noncontrolling interests, keep the ratings, and say which equity is used. Keep the error for negative gaps. Later, collect noncontrolling interest in the pipeline.
- **Remediation status (added later; the evidence above is unchanged):** wording corrected in Phase 6C.2A.2. The check, its tolerance and the withheld ratings are unchanged by owner decision, so the proposal above to keep the ratings was not adopted. Collecting noncontrolling interests is still open (Data).

#### V-02. The DuPont sentence ignores losses and mistakes liabilities for debt
- **Severity:** High. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (browser, engine):** GILD has an ROE of about −30% and reads "heavily leverage-driven… with a lot of debt… Impressive ROE". `src/lib/analysis.ts:781`. Six companies with a negative ROE get a driver sentence written for profits (BAX, GILD, GPN, INTC, IVZ, XRAY). Ten with little debt are told they have "a lot of debt" (BEN, BLK, CME, COR, ICE, RJF, SCHW, SF, VIRT, WMT). CME's debt is 0% of assets.
- **Expected:** no praise for a loss. The equity multiplier is assets ÷ equity, so it reflects all liabilities, including payables and customer balances.
- **Actual:** the text looks only at the multiplier.
- **Consequence:** teaches that a high multiplier means borrowing, and that a loss can be impressive.
- **Correction:** add a loss branch; say "liabilities" rather than "debt"; mention debt only when total debt supports it; drop "Impressive" and "riskier than it looks".
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.2. Phase 6C.2A.3 confirmed that the debt share uses the debt figure, and added a note where that figure is 0 beside interest expense.

#### V-03. One set of thresholds rates every industry
- **Severity:** High. **Complexity:** M, and the method needs approval. **Phase:** 6C.2.
- **Evidence (browser, engine):** DUK reads "Financially strained". Of 25 utilities, none is rated healthy, 7 are mixed, 13 are strained and 5 are withheld. Asset turnover below 0.5 is rated weak for 96% of utilities. The committed median is 0.19 for utilities and 1.21 for consumer cyclicals.
- **Expected:** a low turnover in a capital-heavy industry is a feature of the industry. Damodaran's January 2026 table shows sales to invested capital of 0.30 for general utilities, 0.37 for power and 3.51 for general retail.
- **Actual:** the page does say the rating uses general rules of thumb, but the headline is still a verdict of strain.
- **Consequence:** the student concludes that regulated utilities are in financial trouble.
- **Correction:** the smallest honest change is a neutral headline ("3 of 13 above general guidelines") with the sector median beside each ratio. Also withhold the overall word where the guideline does not fit the sector.

#### V-04. ROIC and ROA sentences draw conclusions the numbers do not support
- **Severity:** High. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (browser, engine):**
  - DUK: "most of that headline number is borrowed money", with ROE 9.4% and ROIC 6.1%. The gap is 35% of ROE, not most. The same happens for 12 companies, including HON, UPS and VZ.
  - "Here the two are close" appears for 16 companies whose ROE is well above ROIC (LIN 18% and 12%, SPGI 25% and 17%).
  - ROA is described as something debt cannot flatter. With the same operations and 8% debt, ROA falls from 7.50% to 5.70% to 3.90% as debt goes from 0 to 300 to 600. Net income is after interest, so financing does change ROA. The Screener repeats the claim.
  - `src/lib/analysis.ts:523`, `:524`, `:542`; `src/lib/screener.ts:117`.
- **Expected:** describe the gap, and list its causes: financing, cash, tax and one-off items. The Explain panel on the same tab already says the gap is not all leverage.
- **Actual:** the ratio text contradicts the panel.
- **Consequence:** wrong reasoning about leverage, a central topic in corporate finance.
- **Correction:** rewrite the three sentences. For ROA: more borrowing usually lowers it, because interest reduces net income.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.2, in Vantage and the Screener.

#### V-05. A real filing is rejected because operating income exceeds gross profit
- **Severity:** Medium. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (browser):** BA has gross profit of $8.94B and operating income of $9.74B. The message says operating income "cannot be higher". `src/lib/analysis.ts:266`.
- **Expected:** a caution. Operating income can exceed gross profit when it includes gains or other operating income.
- **Actual:** an error, and gross margin is unrated.
- **Consequence:** a student learns a rule that is not a rule.
- **Correction:** make it a caution and name the usual cause.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.2. It is a caution, so BA is rated again.

#### V-06. A second ticker is added to the first
- **Severity:** Medium. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (browser):** type DUK, press Enter, click the field, type GILD. The field reads DUKGILD and the result is "DUKGILD is not in the data set." `src/components/TickerFill.tsx:101`.
- **Expected:** typing replaces the old ticker, as the code comment intends.
- **Actual:** the text is selected only when the field gains focus. After Enter it never loses focus.
- **Consequence:** comparing two companies looks broken. Meanwhile the first company's figures stay on screen with its name removed.
- **Correction:** select the text after a successful fill, and test two fills in a row.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.3. The text is selected when it is sent, not when the company arrives. An older request can no longer replace a newer choice (CALCULATION_SPEC §8.1.2).

#### V-07. Losing equity removes evidence against a company
- **Severity:** Medium. **Complexity:** M. **Phase:** 6C.2.
- **Evidence (engine):** 11 companies have negative equity. MCD, MO and BKNG are rated healthy. Their equity ratios are not meaningful, so they simply leave the count.
- **Expected:** the headline should state that equity-based leverage could not be judged.
- **Actual:** a note exists on the page, but the headline counts only the ratios that remain.
- **Consequence:** the companies with the most unusual capital structures can look the safest.
- **Correction:** add the missing dimension to the headline sentence. Do not turn negative equity into a penalty; it often follows buybacks.

#### V-08. Several definitions are imprecise
- **Severity:** Medium. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (browser, code):**

| Text | Problem | Better |
|---|---|---|
| High gross margin "means pricing power" | Mix, cost position and accounting policy also raise it | "can reflect pricing power, low direct costs or product mix" |
| EBITDA as "yearly cash operating profit"; the Screener's "operating cash earnings" | EBITDA ignores working capital, taxes and capital spending | "operating income before depreciation and amortization" |
| Quick ratio covers the "truly liquid" assets | The formula removes only inventory, so prepaid expenses stay in. OpenStax counts only cash, short-term investments and receivables | State that prepaid expenses are included |
| P/E of 38 means 38 years of earnings "buys the company outright" | Earnings are not paid out, and they change | "38 times one year's earnings" |
| Lower leverage is "safer" or "sturdier" | Depends on the industry and the stability of cash flow | Say what it measures |

- **Expected versus actual:** the text should define each measure; it adds a claim instead.
- **Consequence:** these are common exam definitions, and a student may repeat them.
- **Correction:** replace the wording as above.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.2, with the same defects in nearby sentences.

#### V-09. Growth and discount rates carry from one company to the next
- **Severity:** Medium. **Complexity:** M. **Phase:** 6C.2.
- **Evidence (browser, code):** fill MSFT, raise growth to 25%, then fill MU. MU opens with 25% growth and no notice. Changing company clears only the tax rate and normalized cash flow; growth and WACC stay. The rate experiment uses a single key, `vantage:manual`, for every hand-typed company (`src/lib/economics/companyRates.ts:81`).
- **Expected:** assumptions chosen for one company are not silently applied to another.
- **Actual:** the next company's verdict uses them with no notice.
- **Consequence:** a valuation can say "undervalued" because of a growth rate meant for another business.
- **Correction:** show "assumptions carried from the previous company" with a reset, or store them per company.

### 4.2 M&A

#### M-01. A missing market price shows as a 0.0% premium
- **Severity:** High. **Complexity:** S. **Phase:** 6C.2. Already recorded as a required correction before release.
- **Evidence (browser):** set the target's share price to 0. The page reads "0.0% premium to the market price", with no warning. `src/lib/mna.ts:152`, `src/modules/Mna.tsx:157`.
- **Expected:** "Not available: needs the target's market price."
- **Actual:** a number that means "no premium".
- **Consequence:** confuses "not measurable" with "zero".
- **Correction:** return no value and show the reason. Fix the explanation text, which currently describes the wrong label.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.4 (CALCULATION_SPEC §7.4). A missing price is "not available" and a price of 0 is "not defined".

#### M-02. A loss-making target gives a negative P/E and a negative breakeven price
- **Severity:** High. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (browser):** set the target's net income to −3. The page shows P/E at offer of −4.2× and a breakeven offer of −$94.49: "Above this the deal turns dilutive."
- **Expected:** P/E "Not meaningful", as Vantage shows. No positive offer price avoids dilution, so say that.
- **Actual:** a negative price is presented as a threshold.
- **Consequence:** a share price cannot be negative. Two modules also treat the same loss differently.
- **Correction:** reuse Vantage's "Not meaningful" state and add a sentence for the breakeven.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.4, with the EPS of 0 shown for an invalid share count (CALCULATION_SPEC §7.4). The breakeven formula was derived again and is unchanged.

#### M-03. Changing the target keeps the old offer price
- **Severity:** Medium. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (browser):** fill the target from "Current Vantage figures". The new target trades at $230, the offer stays $25, and the page shows a −89.1% premium and a large accretion. Filling from a ticker does move the offer. `src/modules/Mna.tsx:304`.
- **Expected:** every way of choosing a target treats the offer the same way.
- **Actual:** two of the three sources leave it stale.
- **Consequence:** a dramatic result that comes from a leftover input.
- **Correction:** use the same handler for all three sources.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.4 (CALCULATION_SPEC §7.6). Without a market price the offer is cleared.

#### M-04. A negative premium is still called a premium
- **Severity:** Low. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (browser):** an offer of $1 for a $20 share reads "−95.0% premium".
- **Expected:** "95.0% discount". **Actual:** a warning uses the right word, but the field label does not.
- **Consequence:** small terminology error.
- **Correction:** switch the word with the sign.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.4.

### 4.3 Ledger

#### L-01. The what-if slider shows the wrong amount and vanishes at zero
- **Severity:** High. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (browser):** in Categories, move Travel & vacation ($900) to 50%. The slider reads $225, while the total correctly uses $450. At 0% the slider disappears, so it cannot be moved back. The list also re-sorts during the change. `src/modules/Ledger.tsx:274`.
- **Expected:** $450 at 50%, $0 at 0%, and a slider that stays in place.
- **Actual:** the label multiplies an amount that is already scaled. The list is built from the scaled totals, where a zero line is dropped.
- **Consequence:** the student sees two different answers to one question. Only Clear undoes a zero.
- **Correction:** build the list and labels from the saved month, not the what-if.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.3 (CALCULATION_SPEC §6.4).

#### L-02. A what-if follows the student to another month
- **Severity:** Medium. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (browser):** in May, set Travel to 50%, then go to April. April also shows a what-if: saved $1,515 becomes $1,988. With a 0% setting the slider is missing too (L-01).
- **Expected:** a what-if belongs to the month it was made in.
- **Actual:** it is stored by category only.
- **Consequence:** another month shows altered figures with no visible control to explain them.
- **Correction:** clear the what-if when the month changes.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.3, for Reset to sample too.

#### L-03. The same retirement plan changes colour between modules
- **Severity:** Medium. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (code):** MonteVue shows green from 85% and amber from 60%. Ledger uses 80% and 50%. An 82% plan is amber in one and green in the other. `src/components/RetirementCard.tsx:40`, `src/modules/Ledger.tsx:446`.
- **Expected:** one shared rule. **Actual:** two.
- **Consequence:** the student cannot tell which judgement to trust.
- **Correction:** share one function and label the bands as illustrative.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.3. The owner chose a neutral presentation with no bands, instead of the shared bands proposed here.

### 4.4 MonteVue

#### MV-01. The CD assumption beats bonds on both return and risk
- **Severity:** High. **Complexity:** M, and the values need approval. **Phase:** 6C.2.
- **Evidence (engine):** CDs are set at 4.5% return and 0.3% volatility, bonds at 3.5% and 5.5%, TIPS at 3.0% and 5.0%, gold at 4.0% and 15%. The risk-free rate is 2%. `src/lib/assets.ts:41`.

| Measure | 60/40 with bonds | 60/40 with CDs |
|---|---|---|
| Expected return | 5.6% | 6.0% |
| Volatility | 10.16% | 10.01% |
| Sharpe ratio | 0.354 | 0.400 |
| 5th percentile, 10 years | $100,077 | $105,501 |

  The Sharpe ratio of a CD alone is 7.97. For the S&P 500 it is 0.30.
- **Expected:** a near-riskless asset should earn close to the stated risk-free rate, and the set should be consistent with one period and one source.
- **Actual:** the values appear to mix periods. The file calls them long-run historical approximations but cites nothing.
- **Consequence:** the frontier tells the student to replace bonds with CDs. The case for bonds disappears, and the Sharpe ratio becomes meaningless for cash.
- **Correction:** choose one dated, cited basis for all 13 assets and the risk-free rate. Until then, tie cash-like returns to the risk-free rate and label the set as illustrative.

#### MV-02. The Sharpe ratio is shown but never explained
- **Severity:** Medium. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (code, browser):** the risk card shows a Sharpe ratio with a colour. Volatility, drawdown and rebalancing have explanations; the Sharpe ratio does not, and the 2% risk-free rate is visible only in Settings.
- **Expected:** a definition, the rate used and what the ratio cannot tell you. **Actual:** none of these on the page.
- **Consequence:** a foundational measure is a number without meaning.
- **Correction:** add one explanation in the existing pattern.

### 4.5 Economics

#### E-01. The reason given for the revenue change is false for large price changes
- **Severity:** Medium. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (browser):** at the default elasticity of −1.2, a 50% price rise sells 38.5% fewer coffees. The next sentence says the percentage change in quantity is larger than the percentage change in price. At +20% it is 19.7% against 20%, also false.
- **Expected:** the statement holds for small changes. With a constant elasticity, a large rise in price gives a smaller percentage fall in quantity.
- **Actual:** the small-change rule is stated as a fact about the figures just above it. The direction of revenue is right.
- **Consequence:** the page contradicts its own numbers.
- **Correction:** say that revenue falls because demand is elastic, and that elasticity compares small changes. Mention the midpoint method for large ones.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.2. The reading uses the model's multipliers; the midpoint method is named only as a different measure.

### 4.6 Accounting Lab

#### A-01. A gain on a sale of equipment is explained as timing
- **Severity:** Medium. **Complexity:** S. **Phase:** 6C.2.
- **Evidence (engine):** start from Lantern Books, sell the fittings for $40,000 (a $22,000 gain), then pay $5,000 of costs. Net income is $17,000 and operating cash flow is −$5,000. The analysis says "the timing, not the profit, explains the gap" and that the cash depends on customers and suppliers. `src/lib/accountingLab/financialAnalysis.ts:591`.
- **Expected:** the cash has already arrived. It is in investing activities, so the gain is removed from operating cash flow.
- **Actual:** the rule assumes every gap comes from working capital.
- **Consequence:** a wrong explanation of a standard cash flow topic. The figures themselves are right.
- **Correction:** name the largest reconciling item, and use the timing sentence only when working capital is that item.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.2 with a documented rule for the main driver (ACCOUNTING_LAB_SPEC §20.7).

### 4.7 Shared controls

#### X-01. An invalid entry can replace a good value
- **Severity:** Medium. **Complexity:** M. **Phase:** 6C.2.
- **Evidence (browser):** an M&A offer is 40. Type `1e9`. The page says it could not read the number and is "Still using 1". The offer is now 1. `src/components/NumericInput.tsx:59`.
- **Expected:** a refused entry leaves 40 in place.
- **Actual:** each valid keystroke is saved, so the "1" is kept when the rest is refused.
- **Consequence:** a typing error silently changes the model.
- **Correction:** remember the value from when editing began and restore it if the final entry is refused.
- **Remediation status (added later; the evidence above is unchanged):** corrected in Phase 6C.2A.1 for every field that uses the shared control, in all seven modules. The Settings asset cells, a separate control with a similar fault, were corrected in its supplement (REMEDIATION_PLAN, Phase 6C.2A.1).

### 4.8 Data and the Screener

#### D-01. The Screener and Vantage show different figures for one company
- **Severity:** High. **Complexity:** L. **Phase:** 6C.2 for a warning, Data for the cure.
- **Evidence (browser, engine):** 29 of 189 companies differ by more than 1% on at least one measure.

| Company | Measure | Screener | Vantage |
|---|---|---|---|
| COST | Gross margin | 5.4% | 12.8% |
| CAT | Gross margin | 12.8% | 34.8% |
| NFLX | Gross margin | 19.5% | 50.7% |
| KLAC | Gross margin | 28.6% | 61.5% |
| LLY | P/E | 45.9× | 48.5× |
| AVGO | P/E | 494× | withheld |

  The Screener also shows figures Vantage withholds: EV/EBITDA for 44 companies, debt to equity for 28, operating margin for 12, gross margin for 10 and P/E for 8.
- **Expected:** one value and one reason for each blank, everywhere.
- **Actual:** the Screener file was computed from older inputs. The data gate reports this.
- **Consequence:** a screen can pick a company on a figure that changes when it is opened.
- **Correction:** publish both files from one run. Until then, blank the affected Screener values, or say on the page that the two can differ.

#### D-02. Some revenues are only part of the company's revenue
- **Severity:** High. **Complexity:** L. **Phase:** 6C.2 to withhold, Data to restore.
- **Evidence (engine, project records):** the committed files take a contract-revenue tag that is only a subset. HUM shows $7.1B and a 17.6% net margin; Phase 3I recorded a filed total of $129.7B. VIRT shows $0.70B and a 90% net margin. NTRS shows $5.4B and 45%. BLK, SF, WMB and DHR are listed under the same fault. For DHR the project's evidence is a 2018 comparison, so it is the weakest case.
- **Expected:** total revenue, or a blank with a reason. **Actual:** a wrong figure with no warning.
- **Consequence:** every margin, turnover and P/S for these companies is wrong. HUM is rated on it.
- **Correction:** withhold revenue for the seven now. Restore it after the mapping review (C11).

#### D-03. Figures from different periods are combined without saying so
- **Severity:** Medium. **Complexity:** M. **Phase:** 6C.2 to disclose, Data to reduce.
- **Evidence (engine, code):** in 29 companies, flow figures end more than 100 days apart. AMZN pairs capital spending for 2025 with operating cash flow to September 2026. The files record this as `annualBasis`, but nothing in the app reads it. LLY's interest is from 2025 and its record is empty.
- **Expected:** "capital spending is for fiscal 2025" beside the figure. **Actual:** no disclosure.
- **Consequence:** free cash flow and the DCF mix two years.
- **Correction:** show the period for any figure that differs, and fill the gap in LLY's record.

#### D-04. The committed dataset fails its own gate
- **Severity:** High. **Complexity:** L. **Phase:** Data.
- **Evidence:** `npm run validate:data -- public/data`: 47 assertions, 21 passed, 26 failed. Failures cover provenance, sector benchmarks, the company list, growth and market data.
- **Expected:** a published dataset passes. **Actual:** this one predates the gate.
- **Consequence:** the known errors in D-01 and D-02 stay visible until a new dataset is published.
- **Correction:** complete the release steps in §7.3. Do not refresh before the decisions there are made.

### 4.9 Smaller confirmed items

| ID | Module | Severity | Evidence and actual behavior | Expected | Consequence | Correction | Complexity | Phase |
|---|---|---|---|---|---|---|---|---|
| V-10 | Vantage | Medium | Peer sets differ: Health leaves the company out of its sector median, Valuation includes it (code) | One method, labelled | Two medians for one sector | Exclude the company in both, or label both | M | 6C.2 |
| V-11 | Vantage | Low | A premium to the sector median is coloured as a warning and a discount as good. `SectorComps.tsx:58` | Neutral colour | Suggests cheap is good | Use neutral colours | S | 6C.2 |
| S-01 | Screener | Low | README says the Screener shows where each company ranks within its sector. The ranks are in the data file, but the screen never shows them (code, browser) | The description matches the screen | Promises a comparison the student cannot find | Correct the README now; decide whether to show ranks with the peer method (V-10) | S | 6C.2 |
| X-02 | All | Low | README and several spec headers are out of date: README lists five modules and historical crash replay; the data spec says Phase 3I has not started | Current status | Misleads reviewers | Update the text | S | 6C.2 |
| X-03 | MonteVue | Low | "Crash replay" wording remains in code comments and older notes although scenarios are illustrative | One term | Risk of the claim returning | Rename | S | 6C.2 |

## 5. Potential concerns

These are not proven defects. Each needs a source, a decision or a test.

| ID | Module | Severity if confirmed | Concern and evidence | Consequence | Suggested action | Complexity | Phase |
|---|---|---|---|---|---|---|---|
| PC-01 | MonteVue | Medium | The 2008-style scenario has bonds falling 5%. One secondary source gives the US Aggregate index +5.2% for calendar 2008. The scenario covers 17 months, so the periods differ | May hide the main benefit of high-quality bonds in that crisis | Source each decline or widen the label | M | 6C.2 |
| PC-02 | MonteVue | Medium | Stock and bond correlation is fixed at −0.05. Both fell in 2022 | Overstates diversification in inflation shocks | State the assumption beside the frontier | S | 6C.2 |
| PC-03 | MonteVue | Low | Returns are lognormal with no fat tails; this is disclosed | Extreme losses understated | Keep the disclosure | L | Future |
| PC-04 | MonteVue, Ledger | Medium | With sample data the plan succeeds in 4% of paths (browser) | Discouraging first impression, though honest | Choose a gentler sample | S | 6C.2 |
| PC-05 | Ledger | Low | The slider maximums are shorter than the retirement card allows (45 and 50 years against 60). The limits were seen in the browser; a saved plan above them was not tried | A saved plan may display clamped | Align the ranges | S | 6C.2 |
| PC-06 | Vantage | Medium | The DCF gives a value for 56 of 189 companies at defaults. Missing inputs and an unusable derived tax rate cause most gaps | Many students meet a blank valuation first | Collect filed tax and interest; suggest companies that work | L | Data |
| PC-07 | Vantage | Medium | DCF growth cannot go below 0% | A shrinking business cannot be modelled | Allow negative growth, with tests | S | 6C.2 |
| PC-08 | Vantage | Low | LBO returns are the same for every company at equal assumptions; disclosed | A student may think it values the company | Keep the disclosure prominent | M | 7 |
| PC-09 | Vantage | Medium | Every ratio uses ending balances. OpenStax uses averages for ROE and ROA. ROE's panel says so | Differs from a textbook answer | State it once for all balance-based ratios | S | 6C.2 |
| PC-10 | Vantage | Low | The cash field asks for short-term investments; the pipeline fills cash and equivalents only (C5) | Typed and filled companies differ | Decide C5, then align the hint | S | Data |
| PC-11 | M&A | Low | Figures filled from filings show no date | Old figures look current | Show the dates Vantage shows | S | 6C.2 |
| PC-12 | Accounting Lab | Low | Tax, credit loss and LIFO notes rest on secondary sources here | Citation risk only | Professional review | M | Before release |
| PC-13 | All | Medium | Narrow screens: at 375 px, content in Ledger and Screener extends past 1,100 px and Vantage past 760 px, partly inside scrolling areas | Hard to use on a phone | Design it in the redesign | L | 7 |

## 6. Educational assessment

Yes: a student can answer the question from the page. Partly: possible with effort, or not in every case. No: missing.

| Module | What happened | Why it changed | Which assumption drove it | What it cannot establish | Links to other fields |
|---|---|---|---|---|---|
| MonteVue | Yes | Partly | Partly | Yes | Partly |
| Vantage | Yes | Partly | Partly | Partly: headlines overreach (V-02 to V-04) | Yes |
| M&A | Yes | Yes: the EPS bridge | Yes | Yes | Yes |
| Ledger | Yes | Partly: the what-if misleads (L-01) | Partly | Partly | Yes |
| Screener | Yes | Not applicable | Yes | Yes | Partly |
| Accounting Lab | Yes | Yes | Yes | Yes | Yes |
| Economics | Yes | Partly (E-01) | Yes | Yes | Yes: rate experiments |

**What works.** The M&A EPS bridge, the Lab's four-part findings (figures, relationship, reading, what is unknown) and the Economics limitation lists all let a student explore without being told what to conclude. They are the pattern to copy.

**What works against curiosity.** Vantage's one-word verdicts. They close the question a student should be opening.

**Missing foundational items**, kept to those needed for the modules' own subjects:

1. An explanation of the Sharpe ratio and risk-free rate (MV-02).
2. Noncontrolling interests, at the point where Vantage currently reports an error (V-01).
3. A short "why this changed" note for MonteVue and the DCF when an assumption moves. The content specification already plans it (§11.8).

**Considered and not recommended:** football field charts, multi-tranche LBOs, real-time prices, bond pricing, option models and macro forecasting. Professional software has them; Spire's current questions do not need them.

## 7. Data pipeline review

### 7.1 Committed dataset

Generated 2026-12-07, 189 companies.

| Topic | State | Assessment |
|---|---|---|
| Gate | 21 pass, 26 fail | Not publishable today; it predates the gate |
| Revenue mapping | Seven companies affected in this set | D-02. The expanded candidate withheld 64 |
| Freshness | Revenue is 358 days old for C and ED, and 268 days for ten others, mostly utilities. Share counts reach 327 days (C) | Needs an age shown beside flow figures |
| Prices | All dated 2026-12-07, 17 days old, shown with their date | Disclosed well |
| Eligibility | AES is still listed although recorded as acquired and delisted this month | Needs the lifecycle check in a refresh |
| Debt coverage | 160 of 189 | Main limit on leverage and DCF |
| Interest coverage | 149 of 189; AAPL is missing | Blocks its ROIC and DCF |
| Capital spending | 149 of 189 | Blocks free cash flow |
| D&A | 166 of 189 | Blocks EBITDA and LBO |
| Share classes | GOOGL is the only multi-class case. The project records 18 companies valued from total common shares | Needs C6 |

The interface is candid about blanks and price dates. It is not candid about mixed periods (D-03) or stale Screener inputs (D-01).

### 7.2 Expanded candidate

The unpublished candidate (`export_c3i_v5`) **was not found** in the project folders, the working copies or the temporary folder. Only its written record exists: 508 companies, gate 48 of 48, pipeline fixtures 13 of 13, revenue withheld for 64, interest coverage 75.2%, debt 82.2%, capital spending 74.3%, cash 86.0%.

These numbers **could not be verified in this audit**. The candidate must be built again and pass the gate before anyone relies on it. A pass would not settle everything: the gate cannot see a partial revenue tag when the filing has no total beside it.

### 7.3 Before any dataset is published

| Decision | Subject | Status |
|---|---|---|
| C1 | Right to redistribute the price data | Open. A legal question, and the first blocker |
| C11 | Total revenue or contract revenue, per filer | Open. Affects correctness |
| C5 | Whether cash includes short-term investments | Open |
| C6 | Market value from total common shares | Open |
| C7 | Named reviewer for mappings | Open |
| C10 | Filed tax rate for the DCF and ROIC | Open |
| C2, C3 | IFRS filers; hosting | Open, not blocking for 189 companies |
| C4, C8, C9 | | Decided |

The weekly refresh on `main` will keep failing until the newer pipeline is merged. That is safe: it publishes nothing.

## 8. Backlog classification

Items are grouped where they share one outcome. "Before redesign" means Phase 6C.2.

### Already resolved
| Item | Evidence |
|---|---|
| Multiples hidden when DCF inputs are missing (3D) | JPM shows P/E without a DCF (browser) |
| Retirement volatility uses the old method (3G) | Replaced in 3H |
| Inflation default (P1) | Approved at 2%; matches the Federal Reserve's stated PCE goal |
| Exporter inclusion (C9), successors (C8) | Implemented, by the project record |
| Calculation spec questions 1, 3, 4, 10 to 17, 21, 23 | Implemented in 3D to 3H |
| Lab policies: tax receivable, period limits, interest principal (5B) | Approved and disclosed |
| M&A "earnings rise by" shows only the target's income (3C) | The page now shows the rise after financing and synergies (browser) |
| The −23% claim for a diversified portfolio in 2008 (3H) | Nothing in the branch repeats it |
| Browser tests in CI (5C); typed numbers overwritten (6B) | Added; fixed in `178586d` |

### Required before redesign
| Item | Finding |
|---|---|
| M&A premium with no price | M-01 |
| M&A earnings per share falling back to 0 when shares are invalid | With M-02 |
| Noncontrolling interest in the balance check | V-01 |
| Peer methodology | V-10 |
| Percentiles and small samples (P4); how the summary combines bases (P3) | V-03 |
| Asset assumptions unsourced; arithmetic or compound not recorded | MV-01 |
| Scenario declines unsourced | PC-01 |
| Alarming default retirement plan | PC-04 |
| Per-company DCF assumptions | V-09 (notice or per-company storage) |
| Stale specification headers | X-02 |
| Minimum test counts below the real counts | §11 |
| Academic wording: the corrections in this audit | V-02, V-04, V-08, E-01, A-01 |

### Required before public release
| Item | Reason |
|---|---|
| Finance and accounting review of all explanations by a qualified person | This audit is not a substitute |
| Verification of sources against primary texts | §9 |
| Revenue mapping (C11), redistribution right (C1), reviewer (C7) | §7.3 |
| Cash definition (C5), share classes (C6), filed tax rate (C10) | §7.3 |
| Interest, D&A, debt and noncontrolling interest coverage | PC-06, V-01 |
| Sources for the Ledger spending ranges and the LBO return bands | Shown as illustrative, still unsourced |
| Split-tag series; Screener provenance; unused `ageDays` and `priceNote` fields; new dataset through the gate | D-01 to D-04 |
| Merge to `main`, so production has the typed-number fix | Production still runs older code |

### Appropriate for Phase 7
Phone layouts in every module; Lab statement presentation, header controls, area names and field help; statement summaries; stat card and grid heights; page length from closed explanations; hero label wrap; large figures in millions; slider names and frontier legend; layout when the DCF is unavailable; Settings explanations, number fields and remembered path count; different pass-through defaults in the Vantage and M&A rate experiments; "What changed?" notes and the Assumptions panel; home screen tone; Financial Motion; naming pattern (P2); browser history and deep links.

### Future functionality
Bank and insurer metrics; valuation for banks and brokers; multi-year margins and trends; fuller LBO operating model and a check of its price against market value; mid-year discounting and growth fade; M&A debt, fees and purchase accounting; fat tails; monthly steps; exact frontier; sequence-of-returns experiments and withdrawal rules; scenarios inside retirement; inflation carried into Ledger and MonteVue; the remaining economics links; attribution of return and risk; index-based beta; larger universe and IFRS filers; Lab periods, bonds, leases, deferred tax and Tier 4; a Lab export to Vantage (P7); shared links (P6); licensed history for crashes (P5).

### Intentionally excluded or unnecessary
| Item | Reason |
|---|---|
| Real currency conversion | The setting changes the symbol only, by design |
| Live prices and forecasts | Outside the product's purpose |
| The cash-first LBO shortfall step | Cannot be reached today; harmless and tested |
| Applying a method that is not GAAP to a Lab business | Shown for comparison only, on purpose |
| Whole-year rule for retirement | Fractional years work |
| Cross-format paste confirmation | The field shows the number it read, and the case is rare |

## 9. Sources

**Directly read** (the page itself, for this audit)
- [OpenStax, Principles of Finance 2e, 6.6](https://openstax.org/books/principles-finance-2e/pages/6-6-profitability-ratios-and-the-dupont-method): ROA is net income over average total assets; the equity multiplier is average assets over average equity. *That interest reduces ROA is an inference from net income, not a statement on the page.*
- [OpenStax, Principles of Finance 2e, 6.3](https://openstax.org/books/principles-finance-2e/pages/6-3-liquidity-ratios): the quick ratio leaves out inventory and prepaid expenses.
- [OpenStax, Principles of Economics 3e, 5.1](https://openstax.org/books/principles-economics-3e/pages/5-1-price-elasticity-of-demand-and-price-elasticity-of-supply): the midpoint method.
- [Damodaran, NYU Stern, Cash Flow Drivers by Sector](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/cfbasics.html), January 2026: sales to invested capital by industry.
- [Federal Reserve FAQ](https://www.federalreserve.gov/faqs/economy_14400.htm): the 2% longer-run PCE inflation goal.

**Secondary** (professional or educational summaries, read as search extracts only)
- [Deloitte, noncontrolling interests](https://dart.deloitte.com/USDART/home/codification/broad-transactions/asc810-10/roadmap-noncontrolling-interests/chapter-8-presentation-disclosure/8-2-balance-sheet-presentation): presented within equity, apart from the parent's (ASC 810-10-45-16).
- [Deloitte, statement of cash flows](https://dart.deloitte.com/USDART/home/codification/presentation/asc230-10/roadmap-statement-cash-flow/chapter-6-classification-cash-flows/6-3-operating-activities) and [Lumen Learning](https://courses.lumenlearning.com/suny-clinton-financialaccounting/chapter/cash-flows-from-operations-indirect-method/): interest paid is operating; disposal gains are removed from operating cash flow.
- [KPMG, IFRS and US GAAP inventory](https://kpmg.com/us/en/articles/2026/inventory-accounting-ifrs-accounting-standards-vs-us-gaap.html): LIFO is allowed under US GAAP and prohibited by IAS 2.
- [Deloitte, credit losses](https://dart.deloitte.com/USDART/home/codification/assets/32x/asc326-10/roadmap-credit-losses-cecl/chapter-4-measurement-expected-credit-losses/4-4-measurement-methods-techniques): expected losses through an allowance.
- [Deloitte, EBIT and EBITDA](https://dart.deloitte.com/USDART/home/accounting/sec/sec-reporting-interpretations-manual/roadmap-non-gaap-financial-measures/chapter-3-disclosures-about-non-gaap/3-5-ebit-ebitda-adjusted-ebit): EBITDA is a non-GAAP measure.
- [Wikipedia, Sharpe ratio](https://en.wikipedia.org/wiki/Sharpe_ratio): definition.
- [Yahoo Finance](https://news.yahoo.com/why-ordinary-investors-got-hit-so-hard-in-2022-morning-brief-110004332.html): US Aggregate index +5.2% in 2008. A single source.

**Not verified**
- Every return, volatility, correlation and scenario decline in MonteVue.
- The LIFO conformity rule, IRC §472(c), cited in the Lab: the statute was not read.
- The Codification paragraphs themselves (ASC 230, 250, 326, 330, 360, 606, 810).
- Vantage and LBO thresholds, the Ledger spending ranges and the 50/30/20 guideline.
- Company figures against original filings.

## 10. Grades

**Rubric**

| Score | Meaning |
|---|---|
| 9 to 10 | Matches independent checks; no known defect that misleads |
| 7 to 8 | Reliable; defects are limited or easily noticed |
| 5 to 6 | Useful, but a student in ordinary use will meet something wrong or misleading |
| 3 to 4 | Wrong often enough that results need checking elsewhere |
| 1 to 2 | Not usable for learning |

*Financial correctness* covers the figures shown, including data. *Academic accuracy* covers words, ratings and assumptions. *Completeness* is judged against the module's own scope. The scores are the auditor's judgement, not a measurement.

| Module | Financial correctness | Academic accuracy | Functional reliability | Educational effectiveness | Completeness | Mean |
|---|---|---|---|---|---|---|
| Accounting Lab | 9 | 8 | 9 | 8 | 8 | 8.4 |
| Economics | 9 | 7 | 9 | 8 | 8 | 8.2 |
| MonteVue | 7 | 6 | 8 | 7 | 8 | 7.2 |
| M&A | 7 | 7 | 6 | 8 | 7 | 7.0 |
| Ledger | 7 | 7 | 5 | 7 | 7 | 6.6 |
| Screener | 4 | 6 | 8 | 7 | 7 | 6.4 |
| Vantage | 6 | 4 | 6 | 7 | 7 | 6.0 |

**Accounting Lab.** *Financial 9:* three cost flows, tax and cash matched by hand, and all invariants held; not every transaction was recomputed. *Academic 8:* precise text and clear GAAP labels, less A-01 and unread primary sources. *Reliability 9:* 483 plus 609 assertions, 234 browser checks, and it survived corrupted storage. *Educational 8:* findings separate fact from reading; there is a lot to take in. *Completeness 8:* one period only, by design.

**Economics.** *Financial 9:* formulas read as correct and results agreed. *Academic 7:* careful limits, but E-01 appears at an ordinary setting. *Reliability 9:* no failure found. *Educational 8:* one question at a time, with assumptions in view. *Completeness 8:* complete for its stated scope.

**MonteVue.** *Financial 7:* the engine is excellent; its inputs are not sourced. *Academic 6:* MV-01 undermines the lesson on diversification, and the Sharpe ratio is unexplained. *Reliability 8:* stable, with one colour conflict with Ledger. *Educational 7:* percentiles and inflation are taught well. *Completeness 8:* covers its subject.

**M&A.** *Financial 7:* accretion is exact; M-01 and M-02 show invalid figures. *Academic 7:* good on why accretive does not mean good. *Reliability 6:* a stale offer after ordinary use (M-03). *Educational 8:* the bridge shows the cause of the result. *Completeness 7:* enough for a first course; exclusions are disclosed.

**Ledger.** *Financial 7:* totals and the projection are right; the slider label is not. *Academic 7:* ranges are presented as guidelines, but unsourced. *Reliability 5:* the main interactive control fails at zero and follows the student between months. *Educational 7:* a clear picture of cash flow. *Completeness 7:* fits its scope.

**Screener.** *Financial 4:* 29 companies disagree with Vantage and seven revenues are doubtful. *Academic 6:* good notes on what a screen proves; the ROA claim is wrong. *Reliability 8:* filters and handoff work. *Educational 7:* the notes on absolute and sector comparison are good, though sector ranks are not shown. *Completeness 7:* suitable for its purpose.

**Vantage.** *Financial 6:* formulas are right, but filed balance sheets are rejected and some revenues are partial. *Academic 4:* four of its interpretation patterns are false for real companies, and one threshold set covers all industries. *Reliability 6:* the ticker field fails on the second company, and assumptions carry over. *Educational 7:* the panels are good; the verdicts undo part of that. *Completeness 7:* broad, though most DCFs are blank.

## 11. Verification record

All run at `178586d`. All passed.

| Suite | Result | Suite | Result |
|---|---|---|---|
| Harness self-test | pass | Scenarios | 89 |
| Math | 125 | Universe | 57 |
| Data self-test | 92 | Learn | 504 |
| Inputs | 176 | Accounting | 609 |
| Ratios | 150 | Accounting Lab | 483 |
| DCF | 120 | Economics | 143 |
| LBO | 140 | Browser: Economics | 102 of 102 |
| Portfolio | 147 | Browser: Accounting Lab | 234 of 234 |

Total: 2,835 assertions and 336 browser checks. TypeScript is clean. The production build succeeds, with a warning that the main script is 962 kB (284 kB compressed). The separate gate on the committed data fails, as recorded in D-04.

**Gaps in the tests**
- No permanent browser tests cover MonteVue, Vantage, M&A, Ledger or the Screener beyond the rate experiments. V-06, M-03, L-01 and X-01 would each have been caught by one.
- No test runs the committed companies through the interpretation text. V-01 to V-05 would have been caught that way.
- Two minimum counts are below the real count (Learn 464 against 504, Universe 56 against 57), so a few tests could disappear unnoticed.

## 12. Proposed Phase 6C.2 plan

For approval. Not started. Each batch should land separately, with a failing test first.

| Order | Batch | Findings | Size |
|---|---|---|---|
| 1 | **Stop false statements.** Vantage wording, balance check, DuPont, ROIC, ROA; pricing and disposal explanations | V-01 (wording), V-02, V-04, V-05, V-08, E-01, A-01 | M |
| 2 | **Fix controls that give wrong results** | L-01, L-02, L-03, V-06, X-01, M-03 | M |
| 3 | **Treat missing and negative values honestly** in M&A | M-01, M-02, M-04 | S |
| 4 | **Contain bad data without a refresh:** withhold the seven revenues, blank or flag conflicting Screener values, show mixed periods | D-01, D-02, D-03 | M |
| 5 | **Decide the methods:** ratings by industry, peer sets, carried assumptions, negative equity | V-03, V-07, V-09, V-10, V-11 | M |
| 6 | **Source the MonteVue assumptions** and explain the Sharpe ratio | MV-01, MV-02, PC-01, PC-02, PC-04 | M |
| 7 | **Tidy up:** documents, small ranges, minimum counts, one test that runs every company through the text | X-02, X-03, S-01, PC-05, PC-07, PC-09, PC-11 | S |

If time is short, batches 1 to 4 remove most of the harm. Batch 4 changes what the app displays, not the dataset files.

**Not in 6C.2:** new modules, new models, layout changes, a data refresh, and anything listed as Future.

**Owner decisions needed first**
1. V-03: neutral headline (recommended), sector-specific thresholds, or withhold the word for unsuitable sectors.
2. MV-01: which period and source to use for asset assumptions. Recommended interim: cash-like returns tied to the risk-free rate.
3. D-01: blank the conflicting Screener values (recommended) or show them with a warning.
4. V-10: leave the company out of its own peer group (recommended) or include it.
5. Who will carry out the finance and accounting review before release.
