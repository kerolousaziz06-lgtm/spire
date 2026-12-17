# Accounting Lab Expansion: Chart of Accounts and Transaction Mechanics

**Status:** Phase 5E.1 proposal. §§4.1–4.5 were built in Phase 5E.2 (ACCOUNTING_LAB_SPEC §15) and §§4.6–4.10 in Phase 5E.3 (§16, which lists where the build departs from this design); the rest is not implemented. The as-built chart (21 accounts), catalogue (19 kinds) and rules are in [ACCOUNTING_LAB_SPEC.md](../product/ACCOUNTING_LAB_SPEC.md) §§10–12, and remain the source of truth until a phase is built. Product context and decisions: [ACCOUNTING_LAB_EXPANSION_SPEC.md](../product/ACCOUNTING_LAB_EXPANSION_SPEC.md).

## 1. Conventions

- **Framework.** US GAAP for recognition, measurement, presentation and cash flow classification. IFRS differences are mentioned only where they teach something (LIFO).
- **Labels.** Each mechanic below is tagged **GAAP** (the Lab does what US GAAP requires, at the level of detail modeled), **Simplified** (an educational policy that differs from or narrows US GAAP; shown in the Assumptions tab) or **Comparison only** (not GAAP; used only inside a labelled experiment).
- **Existing identifiers are permanent.** No existing `AccountId`, `CashFlowLineId`, `TransactionKind` or input field is renamed or removed, because saved documents store them. Display names may change.
- **Money.** The Phase 5A policy applies: integer cents, rates in parts per million, a derived amount rounded once when it becomes a journal line, and cumulative rounding for every schedule so the parts add up exactly to the whole (`records.ts` `scheduleShare`).
- **Rejections.** New limits follow decision 11 of ACCOUNTING_LAB_SPEC §11.2: a transaction that would take a balance below what exists is refused with a code and the engine's figure, and leaves the document unchanged.
- **Worked examples** are hand calculations to become test benchmarks; each must be re-derived independently in the test file when implemented (TESTING_STRATEGY §1 rules).

---

## 2. Concept classification

Value: how much the concept teaches about the relationship between activity, profit, cash and the balance sheet. Complexity: engine work, not screen work.

| Concept | Value | Complexity | Depends on | Tier | Single period? |
|---|---|---|---|---|---|
| Accrued wages and operating expenses | High | Low | — | 1 | Yes |
| Deferred revenue (contract liabilities) | High | Low (mirrors prepaid) | — | 1 | Yes (coverage in months) |
| Customer deposits | Medium | Low | — | 1 | Yes |
| Allowance for credit losses, write-offs, recoveries | High | Medium | — | 1 | Yes |
| Asset disposals, gains and losses | High | Low–medium | Asset records | 1 | Yes |
| Share issuance (exists) and repurchases | Medium | Low | — | 1 | Yes |
| Inventory quantities and cost layers (FIFO, LIFO, weighted average) | High | High (new subledger, changes `sale`) | Policies as settings | 2 | Yes |
| Sales returns and discounts | Medium | Medium | Inventory layers | 2 | Yes |
| Additional depreciation methods | High (for comparisons) | Medium | Policies as settings | 2 | Yes |
| Changes in useful life or salvage (prospective) | Medium | Medium | Depreciation methods | 2 | Yes |
| Land (not depreciated) | Medium | Low | — | 2 | Yes |
| Intangible assets and amortization | Medium | Low (mirrors PP&E) | — | 2 | Yes |
| Asset impairment (ASC 360) | Medium | Medium | Asset records | 2 | Yes |
| Period-end adjustments and closing entries | High | High | Periods | 3 | No |
| Bonds, premiums and discounts | Medium | High | Periods, schedules | 3 | No |
| Leases (lessee, ASC 842) | Medium | High | Periods, schedules | 3 | No |
| Deferred taxes (one temporary difference) | Medium | High | Periods, tax basis per asset | 3 | No |
| Over-time revenue (construction) | Medium | High | Periods, contracts | 4 | No |
| Manufacturing inventory and production costs | Medium | High | Inventory layers | 4 | Partly |
| Business acquisitions and goodwill | Medium | High | Intangibles, impairment | 4 | Yes, but cross-module |

**Not recommended for the expansion:** consolidation of subsidiaries and noncontrolling interests, foreign currency, pensions, stock-based compensation, investments in securities, hedging, contingencies, stock dividends and splits, sales and use tax, payroll taxes, and interim tax under the estimated annual effective rate (ASC 740-270). Earnings per share needs share counts that the Lab does not track; it is a candidate for a later phase, not part of this plan.

---

## 3. Proposed chart of accounts

Existing accounts (unchanged ids) are marked **E**. New classifications needed: `contraLiability`, `contraEquity`, `contraRevenue`. New income statement group: `otherOperating`. Cash flow roles stay per account, but a transaction may override the activity of individual journal lines (§3.2).

| Id | Name | Class | Section | Cash flow role | Subledger | Tier |
|---|---|---|---|---|---|---|
| `cash` | Cash | asset | current | cash | | E |
| `accountsReceivable` | Accounts receivable (gross) | asset | current | working capital | | E |
| `allowanceForCreditLosses` | Allowance for credit losses | contraAsset | current | working capital (with receivables, §4.3) | | 1 |
| `inventory` | Inventory (merchandise) | asset | current | working capital | inventory layers (Tier 2) | E |
| `prepaidExpenses` | Prepaid expenses | asset | current | working capital | prepaid | E |
| `incomeTaxReceivable` | Income tax receivable | asset | current | working capital | system | E |
| `land` | Land | asset | noncurrent | investing | asset | 2 |
| `propertyPlantEquipment` | Property, plant and equipment (gross) | asset | noncurrent | investing | asset | E |
| `accumulatedDepreciation` | Accumulated depreciation and impairment | contraAsset | noncurrent | noncash adjustment | asset | E (renamed display) |
| `intangibleAssets` | Intangible assets (gross) | asset | noncurrent | investing | intangible | 2 |
| `accumulatedAmortization` | Accumulated amortization | contraAsset | noncurrent | noncash adjustment | intangible | 2 |
| `operatingLeaseAssets` | Operating lease right-of-use assets | asset | noncurrent | working capital (indirect group "operating leases, net") | lease | 3 |
| `financeLeaseAssets`, `accumulatedAmortizationFinanceLeases` | Finance lease right-of-use assets (gross, accumulated amortization) | asset, contraAsset | noncurrent | investing; noncash adjustment | lease | 3 |
| `deferredTaxAsset` | Deferred tax asset | asset | noncurrent | noncash adjustment | system | 3 |
| `goodwill` | Goodwill | asset | noncurrent | noncash adjustment (impairment only) | acquisition | 4 |
| `rawMaterials`, `workInProcess`, `finishedGoods` | Manufacturing inventories | asset | current | working capital | production | 4 |
| `contractAssets` | Contract assets | asset | current | working capital | contract | 4 |
| `accountsPayable` | Accounts payable | liability | current | working capital | | E |
| `accruedLiabilities` | Accrued wages and other expenses | liability | current | working capital | | 1 |
| `interestPayable` | Interest payable | liability | current | working capital | loan | E |
| `incomeTaxPayable` | Income tax payable | liability | current | working capital | | E |
| `deferredRevenue` | Deferred revenue (contract liabilities) | liability | current | working capital | contract | 1 |
| `customerDeposits` | Customer deposits | liability | current | working capital | deposit | 1 |
| `dividendsPayable` | Dividends payable | liability | current | financing | dividend | E |
| `notesPayableCurrent`, `notesPayableNoncurrent` | Notes payable | liability | current / noncurrent | financing | loan | E |
| `operatingLeaseLiabilitiesCurrent`, `operatingLeaseLiabilitiesNoncurrent` | Operating lease liabilities | liability | current / noncurrent | working capital (indirect group "operating leases, net") | lease | 3 |
| `financeLeaseLiabilitiesCurrent`, `financeLeaseLiabilitiesNoncurrent` | Finance lease liabilities | liability | current / noncurrent | financing | lease | 3 |
| `bondsPayable` | Bonds payable (face) | liability | noncurrent | financing | bond | 3 |
| `bondDiscount` | Unamortized bond discount | contraLiability | noncurrent | noncash adjustment | bond | 3 |
| `bondPremium` | Unamortized bond premium | liability | noncurrent | noncash adjustment | bond | 3 |
| `deferredTaxLiability` | Deferred tax liability | liability | noncurrent | noncash adjustment | system | 3 |
| `commonStockAndApic` | Common stock and additional paid-in capital | equity | equity | financing | | E |
| `treasuryStock` | Treasury stock | contraEquity | equity | financing | | 1 |
| `retainedEarnings` | Retained earnings | equity | equity | financing (see PERIODS_SPEC §4.3) | | E |
| `revenue` | Revenue | revenue | IS revenue | net income | | E |
| `salesReturnsAndDiscounts` | Sales returns and discounts | contraRevenue | IS revenue | net income | | 2 |
| `costOfGoodsSold` | Cost of goods sold | expense | IS cost of sales | net income | | E |
| `wagesExpense` | Wages and salaries | expense | IS operating | net income | | 1 |
| `depreciationExpense` | Depreciation expense | expense | IS operating | net income | | E |
| `amortizationExpense` | Amortization expense | expense | IS operating | net income | | 2 |
| `creditLossExpense` | Credit loss expense | expense | IS operating | net income | | 1 |
| `operatingLeaseCost` | Operating lease cost | expense | IS operating | net income | | 3 |
| `impairmentLoss` | Impairment loss | expense | IS operating | net income | | 2 |
| `operatingExpense` | Other operating expense (display rename of "Insurance and other operating expense") | expense | IS operating | net income | | E |
| `gainLossOnDisposal` | Gain (loss) on disposal of assets | revenue (either sign) | IS other operating | net income; its lines are tagged investing (§3.2) | | 1 |
| `interestExpense` | Interest expense | expense | IS non-operating | net income | | E |
| `incomeTaxExpense` | Income tax expense (current and deferred) | expense | IS income tax | net income | system | E |

`gainLossOnDisposal` is the one account allowed to carry either sign, presented as a gain or a loss. All other accounts keep the rule that a normal balance is non-negative except cash (ACCOUNTING_LAB_SPEC §11.7) and retained earnings.

### 3.1 New cash flow lines

| Id | Activity | Direction | Counterparts | Tier |
|---|---|---|---|---|
| `paymentsToEmployees` | operating | outflow | `wagesExpense`, `accruedLiabilities` | 1 |
| `refundsToCustomers` | operating | outflow | `customerDeposits`, `salesReturnsAndDiscounts` | 1 |
| `proceedsFromSaleOfAssets` | investing | inflow | `propertyPlantEquipment`, `land`, `intangibleAssets` | 1 |
| `purchaseOfIntangibles` | investing | outflow | `intangibleAssets` | 2 |
| `repurchaseOfShares` | financing | outflow | `treasuryStock` | 1 |
| `proceedsFromReissuingShares` | financing | inflow | `treasuryStock` | 1 |
| `operatingLeasePayments` | operating | outflow | operating lease liabilities | 3 |
| `financeLeasePrincipal` | financing | outflow | finance lease liabilities | 3 |
| `proceedsFromIssuingBonds`, `repaymentOfBonds` | financing | inflow / outflow | `bondsPayable` | 3 |
| `acquisitionNetOfCashAcquired` | investing | outflow | `goodwill` and acquired accounts | 4 |

ASC 842 presents operating and finance lease assets and liabilities apart from each other, hence separate accounts.

`purchaseOfEquipment` keeps its id; its label becomes "Purchase of property and equipment" when land exists. `receiptsFromCustomers` gains the counterparts `deferredRevenue` and `customerDeposits`.

### 3.2 Required engine extension: line-level cash flow classification

Today the indirect method is derived from each account's change in balance, using one fixed role per account (`statements.ts`), and every entry must give the same operating cash flow by both methods (`journal.ts`). That works for the 19 existing kinds. It fails for:

- **Disposals:** the accumulated depreciation removed belongs to investing, not to the depreciation add-back, and the gain or loss must be taken out of operating cash flow.
- **Acquisitions:** acquired receivables, inventory and payables are not changes in working capital.
- **Closing entries:** posting net income to retained earnings is not a financing flow (PERIODS_SPEC §4.3).

Proposal (Phase 5E.2, before disposals): every journal line carries an activity, defaulting to its account's role. A transaction kind may tag specific lines with another activity (a disposal tags its accumulated depreciation and gain or loss lines investing). The indirect lines become the per-account sums of operating-tagged line effects rather than balance changes; an income statement line tagged investing becomes an adjustment that removes it from net income. With no overrides this gives exactly today's statements, which is the regression test: every existing benchmark, oracle sequence and stored document must produce identical reports. The `method-agreement` invariant then holds per entry and per period.

Some accounts are grouped into one indirect line ("indirect group") so that amounts that offset inside a transaction do not appear as two large lines: allowance with receivables (§4.3), operating lease assets with operating lease liabilities (§4.12).

---

## 4. Transaction mechanics

Each block: inputs, entries, cash flow, records, rejections, classification. Amounts in dollars.

### 4.1 Accrued wages and other expenses (Tier 1, GAAP)

- `accrueExpense` {nature: 'wages' | 'other', amount}: Dr `wagesExpense` or `operatingExpense` / Cr `accruedLiabilities`. No cash.
- `payAccrued` {nature, amount}: Dr `accruedLiabilities` / Cr cash (`paymentsToEmployees` or `paymentsForOperatingExpenses`). Refused beyond the accrued balance of that nature (`ACCRUAL_OVERPAID`); the balance by nature is kept in a small record so the limit is per nature.
- `payWages` {amount}: Dr `wagesExpense` / Cr cash, for wages paid as earned.
- Indirect method: "Increase (decrease) in accrued liabilities".
- Example: accrue 8,000 of wages; pay 5,000. Net income −8,000; cash −5,000; accrued liabilities 3,000; operating cash −5,000 by both methods (indirect: −8,000 + 3,000).

### 4.2 Deferred revenue and customer deposits (Tier 1)

- `receiveAdvance` {amount, coverageMonths 1–12}: Dr cash (`receiptsFromCustomers`) / Cr `deferredRevenue`; creates a contract record. **GAAP** for a contract whose performance obligation is satisfied over time (ASC 606); **Simplified:** recognition is straight-line over the stated months (single period), by dates once periods exist.
- `recognizeDeferred` {contractId, months}: Dr `deferredRevenue` / Cr `revenue`, cumulative rounding as for prepaid expenses. Refused beyond the coverage (`DEFERRAL_EXCEEDS_REMAINING`).
- `receiveDeposit` {amount}: Dr cash (`receiptsFromCustomers`) / Cr `customerDeposits`; creates a deposit record. **Simplified:** the student states that no contract exists yet (ASC 606 Step 1 not met), which is why it is a deposit and not a contract liability.
- `applyDeposit` {depositId, amount, and the sale fields}: a sale whose consideration is settled by the deposit: Dr `customerDeposits` / Cr `revenue`; cost of goods as for `sale`. `refundDeposit` {depositId, amount}: Dr `customerDeposits` / Cr cash (`refundsToCustomers`). Each refused beyond the unapplied deposit.
- Not modeled: billing in advance on credit (a receivable against deferred revenue), multiple performance obligations, variable consideration, significant financing components.
- Example: receive 12,000 for 12 months of service; recognize 3 months. Revenue 3,000; cash +12,000 (operating); deferred revenue 9,000. Indirect: net income 3,000 + increase in deferred revenue 9,000 = 12,000.

### 4.3 Credit losses (Tier 1)

- `estimateCreditLosses` {expectedLossRate}: target allowance = round(gross receivables × rate); entry for the difference between target and current allowance: Dr `creditLossExpense` / Cr `allowanceForCreditLosses` (or the reverse when the target is lower). **Simplified CECL:** one pool and one rate entered by the student, applied to the current gross balance; no aging pools, forecasts or reasonable-and-supportable period (ASC 326 requires an entity's own estimate; the Lab takes the student's).
- `writeOffReceivable` {amount}: Dr allowance / Cr `accountsReceivable`. No expense, no cash. **Simplified:** refused beyond the allowance (`WRITE_OFF_EXCEEDS_ALLOWANCE`, "increase the estimate first"); in practice an allowance can temporarily go to a debit balance before re-estimation.
- `recoverReceivable` {amount}: Dr `accountsReceivable` / Cr allowance, then the ordinary collection. Refused beyond amounts written off this period.
- Presentation: receivables shown gross, less allowance, = net. Indirect method: **one line**, "(Increase) decrease in accounts receivable, net" (decision D8). A write-off then moves gross and allowance equally and nets to zero, so it can never appear as cash. The expense appears in operating expenses.
- **Comparison only:** the direct write-off method (expense at write-off) exists only inside the credit loss experiment, labelled as not GAAP.
- Invariant: allowance ≤ gross receivables.
- Example: gross receivables 40,000; rate 5% → allowance 2,000 (expense 2,000). Write off 1,500 → gross 38,500, allowance 500, net 38,000, no change in net income or cash.

### 4.4 Asset disposals (Tier 1, GAAP)

- `disposeAsset` {assetId, proceeds ≥ 0}: removes the record's cost and accumulated depreciation. Gain or loss = proceeds − carrying amount. Entry: Dr cash (`proceedsFromSaleOfAssets`, if proceeds > 0), Dr `accumulatedDepreciation`, Dr or Cr `gainLossOnDisposal` / Cr `propertyPlantEquipment` (cost).
- The form suggests recording depreciation up to the disposal first; the engine uses the carrying amount as recorded (**Simplified:** it does not force a final depreciation entry).
- Cash flow: the accumulated depreciation and gain or loss lines are tagged investing (§3.2), so investing shows the proceeds and the indirect method removes the gain or adds back the loss.
- Presentation (D16): inside operating income as "Other operating income (expense)" (US GAAP places gains and losses on disposal of long-lived assets in income from continuing operations; to verify against ASC 360-10-45-5 before implementation).
- Rules: refused for a disposed asset (`ASSET_DISPOSED`); a disposed asset cannot be depreciated, impaired or disposed of again. Proceeds on credit are not modeled.
- Example: equipment 36,000, salvage 6,000, 5 years, 12 months depreciated (6,000); sold for 27,000 → loss 3,000. Investing +27,000; operating: net income −3,000 + loss 3,000 = 0.

### 4.5 Share repurchases (Tier 1)

- `repurchaseShares` {amount}: Dr `treasuryStock` / Cr cash (`repurchaseOfShares`). **GAAP** cost method.
- `reissueTreasuryShares` {cost, proceeds}: Dr cash (`proceedsFromReissuingShares`) / Cr `treasuryStock` (cost) / Cr or Dr paid-in capital (the difference). **Simplified:** a shortfall below cost is charged to paid-in capital, then retained earnings if paid-in capital is insufficient; shares are not counted, so there is no per-share figure.
- Retirement of shares is not modeled.
- Example: repurchase 10,000; reissue that stock for 12,000 → paid-in capital +2,000; financing −10,000 + 12,000; no income.

### 4.6 Inventory quantities and cost flow (Tier 2)

- New inventory subledger of **layers** {id, units, unitCostCents as a rational total: totalCost and units}. Purchases add a layer: `purchaseInventory` gains optional {units, unitCost}; when units are given, cost = units × unit cost.
- `sale` gains {units} as an alternative to the stated `costOfGoods`; the engine computes cost of goods by the document's **inventory policy** (decision D9): FIFO, LIFO or moving weighted average. **Perpetual** records (D6). The v1 form (`costOfGoods` stated) remains valid for documents without layers (PERIODS_SPEC §8).
- Moving average: the pool's total cost and units; cost of a sale = round(poolCost × unitsSold ÷ poolUnits); the pool keeps the remainder, so layers always sum exactly to the inventory balance.
- LIFO (D7): **GAAP** in the US, labelled "Prohibited under IFRS (IAS 2). A US company using LIFO for tax must also use it in its financial statements (IRC §472(c))." The Lab does not model LIFO reserves, LIFO liquidation disclosures or dollar-value LIFO.
- Lower of cost and net realizable value: `writeDownInventory` {amount}: Dr `costOfGoodsSold` / Cr inventory, applied to the layers by the policy's order. **Simplified:** one test for every method (GAAP applies lower of cost or market to LIFO, ASU 2015-11).
- Rules: refused when units sold exceed units on hand (`INVENTORY_UNITS_EXCEEDED`).
- Example (benchmark): buy 100 at 10, then 100 at 12; sell 150 at 20 (revenue 3,000).

  | Policy | Cost of goods | Gross profit | Ending inventory |
  |---|---|---|---|
  | FIFO | 1,000 + 600 = 1,600 | 1,400 | 50 at 12 = 600 |
  | Moving average | 150 × 11 = 1,650 | 1,350 | 50 at 11 = 550 |
  | LIFO (perpetual) | 1,200 + 500 = 1,700 | 1,300 | 50 at 10 = 500 |

  Cash is identical under all three; cost of goods plus ending inventory = 2,200 in each.
- Periodic FIFO equals perpetual FIFO; periodic LIFO and periodic weighted average can differ from perpetual ones when purchases follow sales. Periodic variants appear only in the inventory comparison experiment (D6).

### 4.7 Sales returns and discounts (Tier 2)

- `returnSale` {saleId, units}: Dr `salesReturnsAndDiscounts` / Cr cash (`refundsToCustomers`) or receivables (the sale's settlement); Dr inventory / Cr `costOfGoodsSold` at the cost the sale removed (stored on the sale's record, so the return reverses exactly that cost). Refused beyond units sold less units already returned.
- `collectWithDiscount` {amount, discount}: Dr cash, Dr `salesReturnsAndDiscounts` / Cr receivables.
- **Simplified:** returns and discounts are recorded when they happen. ASC 606 treats expected returns and discounts as variable consideration, estimated at the sale with a refund liability and a returns asset; that estimate is not modeled and is disclosed.
- Income statement: revenue, less returns and discounts, = net revenue.

### 4.8 Depreciation methods and changes of estimate (Tier 2, GAAP)

- Asset records gain `method`: straight-line (existing), declining balance (rate = factor ÷ life, factor 2 by default, depreciation stops at salvage, optional switch to straight line when it gives more), units of production (total expected units; `depreciate` takes units used).
- Policy default in settings, overridable per asset at purchase (D9).
- `changeEstimate` {assetId, remainingLifeMonths?, salvage?}: prospective (ASC 250): the remaining depreciable amount is spread over the new remaining life. No restatement.
- Example: cost 36,000, salvage 6,000, 5 years. Straight line 6,000 a year. Double-declining: year 1 = 36,000 × 40% = 14,400; year 2 = 21,600 × 40% = 8,640; year 3 = 12,960 × 40% = 5,184; year 4 limited to 7,776 − 6,000 = 1,776; year 5 = 0. Total 30,000 under both. Units of production: 30,000 ÷ 100,000 units = 0.30 a unit; 25,000 units → 7,500.
- Within one period, a month count applies the year's amount pro rata by asset age (months taken so far), so the single-period model still works.
- Sum-of-the-years'-digits is omitted (little added teaching value over declining balance).

### 4.9 Land and intangible assets (Tier 2, GAAP)

- `purchaseLand` {cost, payment}: Dr `land` / Cr cash (`purchaseOfEquipment`) or a loan. Never depreciated.
- `purchaseIntangible` {cost, usefulLifeYears}: Dr `intangibleAssets` / Cr cash (`purchaseOfIntangibles`); record like an asset with salvage 0. `amortize` {intangibleId, months}: Dr `amortizationExpense` / Cr `accumulatedAmortization`; indirect add-back. Indefinite-lived intangibles and internally generated intangibles are not modeled.

### 4.10 Impairment of long-lived assets (Tier 2)

- `testImpairment` {assetId, undiscountedCashFlows, fairValue}: **GAAP two-step test (ASC 360)** with student-entered estimates. If carrying amount ≤ undiscounted cash flows, the asset is recoverable: the transaction is refused with the reason "recoverable: no impairment" (and the comparison shown), so a test with no result never enters the journal. Otherwise loss = carrying amount − fair value: Dr `impairmentLoss` / Cr `accumulatedDepreciation`.
- After an impairment the carrying amount is the new basis: the remaining depreciable amount is (new carrying amount − salvage) over the remaining life, with salvage capped at the new carrying amount. No reversal.
- Indirect: the loss is added back as noncash (through the accumulated depreciation role).
- Example: carrying 30,000; undiscounted 25,000 (fails); fair value 22,000 → loss 8,000; with salvage 6,000 and 48 months left, depreciation becomes (22,000 − 6,000) ÷ 48 = 333.33 a month (cumulative rounding).
- Goodwill and intangible impairment follow §4.15.

### 4.11 Bonds (Tier 3, needs periods)

- `issueBonds` {face, couponRate, marketRate, years, paymentsPerYear}: price = present value of coupons and face at the market rate, computed in exact rational arithmetic and rounded once to the cent. Dr cash (`proceedsFromIssuingBonds`) and Dr `bondDiscount` (or Cr `bondPremium`) / Cr `bondsPayable` (face).
- Interest each payment date by the **effective interest method** (ASC 835-30): expense = round(carrying amount × market rate per period); cash = coupon; the difference amortizes the discount or premium. The final period is trued up so the carrying amount equals face at maturity. Straight-line amortization appears only as a labelled comparison (GAAP allows it only when not materially different).
- Indirect: discount amortization added back as noncash; premium amortization subtracted.
- Example (benchmark): face 100,000; 6% annual coupon; 8% market; 5 years. Price 92,014.58 (discount 7,985.42). Interest expense 7,361.17, 7,470.06, 7,587.66, 7,714.68, 7,851.85 (the last trued up); carrying amount 93,375.75, 94,845.81, 96,433.47, 98,148.15, 100,000.00. Total interest 37,985.42 = coupons 30,000 + discount 7,985.42.
- Not modeled: issuance costs, call options, early extinguishment gains and losses, convertibles.

### 4.12 Leases, lessee (Tier 3, needs periods)

- `beginLease` {classification: 'operating' | 'finance', payment, paymentsPerYear, termPeriods, discountRate}: payments in arrears. Liability = present value of payments (exact rational, rounded once); right-of-use asset = liability (**Simplified:** no initial direct costs, incentives, prepaid rent, variable payments, options or remeasurement). No cash at commencement: a finance lease is disclosed as a noncash investing and financing activity (like equipment bought with a note today); an operating lease's asset and liability offset inside their indirect group.
- Finance lease (**GAAP**): interest = round(liability × rate per period), accrued to interest payable on the lease record, so the liability changes only by principal; amortization of the asset straight-line over the term in `amortizationExpense` through its accumulated amortization; payment splits into interest (`interestPaid`, operating) and principal (`financeLeasePrincipal`, financing).
- Operating lease (**GAAP**): a single straight-line `operatingLeaseCost` = total payments ÷ term; the asset's amortization is the plug between that cost and the liability's accretion; the whole payment is operating (`operatingLeasePayments`).
- Current/noncurrent split of the liability from the schedule (principal due within twelve months).
- Example (benchmark): three annual payments of 10,000 at 5%. Liability and asset 27,232.48. Year 1: interest 1,361.62; principal 8,638.38; liability 18,594.10. Finance lease year 1 expense: amortization 9,077.49 + interest 1,361.62 = 10,439.11. Operating lease year 1 cost 10,000.00, asset amortization 8,638.38, asset 18,594.10. Years 2 and 3 interest 929.71 and 476.19 (the last trued up).

### 4.13 Deferred taxes (Tier 3, needs periods)

- Each asset record gains a tax basis and a **tax depreciation method** (straight line or declining balance; MACRS tables are not modeled). The only temporary difference modeled is depreciation (**Simplified**).
- At each tax computation: deferred tax liability (or asset) = enacted rate × (book carrying amount − tax basis), summed and netted, presented noncurrent (ASU 2015-17). Deferred tax expense = change in the net balance. Current tax = rate × taxable income (pretax book income − (tax depreciation − book depreciation)). Total tax expense = current + deferred.
- Not modeled: permanent differences, valuation allowances, loss carryforwards, rate changes (the rate is a setting; changing it remeasures the balance, which is GAAP but is not explained in the initial phase).
- Example: one asset 36,000, book straight line with salvage 6,000 (6,000), tax double-declining with no salvage (14,400); pretax income 20,000 at 25%. Temporary difference 8,400 → deferred tax liability 2,100. Taxable income 11,600 → current tax 2,900. Total tax expense 5,000 = 25% × 20,000.

### 4.14 Period-end adjustments and closing (Tier 3)

Specified in [ACCOUNTING_LAB_PERIODS_SPEC.md](ACCOUNTING_LAB_PERIODS_SPEC.md) §§4–6.

### 4.15 Acquisitions and goodwill (Tier 4)

- `acquireBusiness` {consideration: cash, new shares and assumed debt; acquired items: fair values by account}: **GAAP acquisition method, simplified** as a merger of the target's net assets into the Lab company (no subsidiary, consolidation or noncontrolling interest). Goodwill = consideration − identifiable net assets at fair value. A negative result is a bargain purchase gain, recorded only after the student confirms the values were reassessed (ASC 805-30).
- Goodwill is not amortized (public-company model, D17); `testGoodwill` {fairValueOfCompany}: loss = carrying amount of the company − fair value, limited to goodwill (single reporting unit). The private-company alternative (amortization over up to 10 years) is explained, not modeled.
- Cash flow: one investing line, acquisition net of cash acquired; acquired accounts are tagged investing (§3.2), so acquired working capital is not part of the period's working capital changes.
- Example: pay 150,000 cash for receivables 20,000, inventory 30,000, equipment 80,000 and payables 10,000 (net 120,000) → goodwill 30,000.

### 4.16 Manufacturing (Tier 4)

- Accounts `rawMaterials`, `workInProcess`, `finishedGoods` and a clearing account for overhead. Transactions: buy materials; issue materials to production; record direct labour into production; apply overhead at a student-set rate per labour dollar; record actual overhead (including factory depreciation); complete units; sell finished units (cost by the inventory policy); close under- or over-applied overhead to cost of goods sold (**Simplified:** no proration).
- Cash flow: depreciation charged to production still adds back in full through accumulated depreciation, and the part sitting in inventory appears in the inventory increase, so operating cash flow stays correct without a special rule.

### 4.17 Over-time revenue (Tier 4)

- Contract record {price, estimated total cost}. Cost incurred → progress = cumulative cost ÷ estimated total cost; revenue to date = round(progress × price), cumulative. Billing creates receivables; the excess of revenue over billing is a contract asset and the reverse a contract liability, netted per contract (ASC 606). **Simplified:** no loss contracts, change orders, retention or variable consideration.

---

## 5. New invariants

| Invariant | Rule |
|---|---|
| `subledger-reconciliation` (extended) | Inventory layers sum to inventory; contracts to deferred revenue; deposits to customer deposits; intangibles to their two accounts; leases to their assets and liabilities; bonds to face, discount and premium |
| `allowance-bounds` | 0 ≤ allowance ≤ gross receivables |
| `inventory-units` | Every layer has non-negative units and cost; cost is zero when units are zero |
| `treasury-bounds` | Treasury stock ≥ 0 |
| `gain-loss-neutrality` | The indirect adjustment for disposals equals the gain or loss, so cash from a disposal appears only in investing |
| `line-classification` | For every entry, operating cash by the direct lines equals the operating-tagged effect; investing and financing direct cash lies between 0 and the tagged effect (the existing rule, now on tags) |
| `schedule-closure` | A finished schedule (bond at maturity, lease at term end, contract fully recognized) leaves zero balances |
| `deferred-tax` | Net deferred tax = rate × Σ (book carrying amount − tax basis) |
| Period invariants | [ACCOUNTING_LAB_PERIODS_SPEC.md](ACCOUNTING_LAB_PERIODS_SPEC.md) §4.5 |

Every invariant joins the existing twelve, checked at the opening position and after every accepted step, and every new rejection code joins the oracle comparison (ROADMAP §3).
