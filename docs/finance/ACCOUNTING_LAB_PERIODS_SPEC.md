# Accounting Lab Expansion: Multi-Period Architecture and Persistence Migration

**Status:** Phase 5E.1 proposal for approval. Nothing here is implemented. Today the Lab has one undated reporting year (ACCOUNTING_LAB_SPEC §11.11, policy C6 in §12.3). Product context: [ACCOUNTING_LAB_EXPANSION_SPEC.md](../product/ACCOUNTING_LAB_EXPANSION_SPEC.md). Accounts and mechanics: [ACCOUNTING_LAB_ACCOUNTS_SPEC.md](ACCOUNTING_LAB_ACCOUNTS_SPEC.md).

## 1. Goals and non-goals

Goals: transaction dates and chronological order; monthly and annual statements; opening and closing periods; retained earnings roll-forward; historical statements and comparatives; recurring transactions; schedules for depreciation, debt, interest, prepayments and deferred revenue; receivable and payable aging; period-end adjustments; deterministic replay and reconstruction of any past period; existing documents keep working.

Non-goals: real calendar dates, days, business days or day-count conventions; interim tax under the estimated annual effective rate; fiscal years other than twelve months; more than three years in one document (D13); multiple entities or currencies.

---

## 2. Time model (decision D3)

- A **period** is a month in a relative calendar: `{ year: 1..3, month: 1..12 }`, shown as "Year 1, March". A fiscal year is twelve months starting with month 1. Real dates are not used: they add time zones, leap years and day counts without teaching anything the Lab needs, and a fictional business has no real calendar.
- A dated transaction carries `period`. Within a month, order is the order in the document. The document list must be non-decreasing by period (invariant `chronological-order`); inserting a transaction places it at the end of its month unless the student moves it within the month.
- A document has a **horizon**: first period (opening) and last period, at most 36 months.
- Elapsed time for schedules is whole months: interest is principal × annual rate × months ÷ 12 (30/360 in effect, disclosed); depreciation, amortization, prepaid and deferred revenue recognize whole months.

---

## 3. Two document modes

| Mode | Meaning | Kinds that measure time |
|---|---|---|
| `undated` (every document saved before this phase) | One reporting year, no dates. Exactly today's behavior | `depreciate`, `accrueInterest`, `recognizePrepaid` (and Tier 1 `recognizeDeferred`) take a month count, at most 12 per record (C6) |
| `dated` | A horizon of months; every transaction has a period | The same kinds, but the months come from the period: the engine proposes "depreciation for Year 1, March", and the month count is derived, not typed |

- Both modes run through the same engine. The mode is part of the document, so a v1 document replays exactly as before.
- **Conversion** (`undated` → `dated`) is explicit and creates a new document (the original is kept, and undo restores it). Every transaction is placed in Year 1, month 12, in its existing order; stated month counts are kept as recorded; records carry their months taken. Acceptance test: for every converted document, the Year 1 annual report equals the undated report on every figure (all benchmarks, the sample business, 300 oracle sequences).
- No conversion `dated` → `undated`.

---

## 4. Periods, statements and closing

### 4.1 Reports for a range

- The ledger stays one ordered journal across the horizon. A report covers a **range of whole months** (a month, a quarter, a fiscal year) and a balance sheet is as at the end of a month.
- Derivation reuses the existing engine: `report(range) = buildReport(opening = balances at the start of the range, journal = entries dated in the range)`. The single-period engine's "opening position" becomes "the position at the start of the range". Nothing about statement arithmetic changes.
- Comparatives: two ranges side by side (Year 2 against Year 1, March against February), each a separate report. The difference column is computed from the two reports only.

### 4.2 Opening and closing a fiscal year

- The opening of Year 1 is the document's opening position (as today, with opening records and equity adjustments).
- At the end of each fiscal year the close is **virtual**: income statement balances roll into retained earnings in the opening balances of the next year. No closing entry is posted to the ledger.
- For teaching, the Lab can show the closing entries that a manual system would record (revenue and expense balances to an income summary, then to retained earnings), generated from the year's report and labelled "for illustration, not posted".
- Retained earnings roll-forward per year: opening + net income − dividends declared = closing.

### 4.3 Why the close is virtual

Retained earnings has the financing role today because a dividend declaration is the only posting to it (ACCOUNTS_SPEC §3.2). Posting closing entries into the journal would put net income through a financing account, and every year's cash flow statement would need to exclude them. A virtual close keeps the journal free of closing entries, keeps the cash flow derivation unchanged, and still lets the student see them.

### 4.4 Editing earlier periods (decision D5)

- Every action replays the whole document, as today, so an edit dated in Year 1 recalculates every later period. A visible notice says which periods changed ("This edit changes Year 1 and everything after it").
- Optional, per document: **lock** a fiscal year. A locked year refuses any edit dated inside it (`PERIOD_LOCKED`). Unlocking is one click; locks teach why real books close periods, and are not forced.
- Prior-period adjustments and restatements are not modeled.

### 4.5 Period invariants

Checked after every accepted step, in addition to the existing twelve (each now checked for every reported range):

| Invariant | Rule |
|---|---|
| `chronological-order` | Transactions are non-decreasing by period; every period lies inside the horizon |
| `period-continuity` | The balance sheet at the end of month m equals the opening balances of month m+1, account by account |
| `earnings-rollforward` | For each fiscal year, opening retained earnings + net income − dividends declared = closing, and closing = next year's opening |
| `flow-additivity` | For each fiscal year, the twelve monthly income statements and cash flow statements add up, line by line, to the annual ones (income tax included, §5) |
| `schedule-bounds` | No record has recognized more months than have elapsed since it began (no depreciation before purchase, no interest before borrowing) |
| `range-reconciliation` | A report for a range equals the report built from the months inside it (a quarter equals its three months) |
| Determinism | Replaying the first k transactions gives the state after step k; replaying to the end of month m gives the position the full replay shows at month m |

---

## 5. Income tax across periods (decision D18)

- Tax is computed **per fiscal year**: year-to-date pretax income × the statutory rate setting, no benefit on a year-to-date loss (today's rule, policy 6 of ACCOUNTING_LAB_SPEC §11.2), applied within each fiscal year separately.
- The system tax entry for month m is the year-to-date tax at m minus at m−1, so monthly tax adds up to the annual figure (`flow-additivity`). A month can show negative tax when a later loss reduces the year-to-date figure; it is labelled.
- The income tax receivable (C2) is assessed per fiscal year. Income tax payable carries into the next year and is paid by `payIncomeTax`.
- **Simplified, disclosed:** no loss carryforward or carryback across years, no estimated annual effective rate for interim periods (ASC 740-270), no deferred tax until Tier 3 (ACCOUNTS_SPEC §4.13).

---

## 6. Schedules, adjustments and recurring transactions

**Rule:** everything that posts is either a stored transaction or a deterministic expansion of a stored rule, and every posted entry records which. Generated outputs are never stored, so they can never go stale after an earlier edit.

### 6.1 Period-end adjustments (decision D4)

- For each record, the engine computes what its schedule says is due by the end of a period and is not yet recorded: depreciation and amortization, prepaid expense used, deferred revenue earned, interest accrued (on the loan's month-by-month principal, §6.3), bond and lease interest, and the credit loss estimate if a rate is set.
- These appear as **proposals** in a period-end list, with amounts, the schedule behind them and a "Record" button each (and "Record all"). Recording one creates an ordinary transaction with `origin: 'adjustment'`, dated at the period end, checked like any other.
- Nothing posts silently and nothing blocks: a student may leave an adjustment unrecorded. The period-end list then states plainly that the statements omit it ("Depreciation for March not recorded: expenses are understated by 500 against the schedule"). This is a disclosure, not an invariant failure, because the books still balance.
- A proposal is a preview: it never changes the document until recorded (Financial Motion rule, REMEDIATION_PLAN Phase 7).

### 6.2 Recurring transactions

- A recurrence rule: {id, kind, values, first period, every n months, last period or count, overrides by period}. Allowed for kinds without a linked record target (rent paid, wages, cash sales, supplier payments, loan repayments of a fixed amount); not for disposals, impairments or acquisitions.
- At replay the rule expands into instances with deterministic ids (`rent@Y1M03`) in period order, placed at the start of their month. An override skips an instance or changes its values; the override is stored on the rule.
- An instance that would be refused (for example a supplier payment for Year 1, June beyond accounts payable) refuses the edit that caused it, naming the instance. Negative cash stays a warning, as today.
- Expanded postings count toward the posting limit (§7).

### 6.3 Interest from the actual principal

In dated mode each loan record keeps its principal by month (borrowings, repayments, reclassifications), so interest for a month uses the principal outstanding that month. This removes the Phase 5C "interest-bearing principal" assumption (ACCOUNTING_LAB_SPEC §12.3) for dated documents; undated documents keep it.

### 6.4 Debt maturity

Dated loans may carry a repayment plan: bullet at a period, or equal principal instalments. The current portion is then computed as principal due within the next twelve months, replacing `reclassifyDebt` in dated mode (it stays valid in undated mode). The plan proposes repayments; recording them is the student's choice, and a missed repayment is shown as overdue rather than refused.

### 6.5 Aging

- In dated mode each credit sale and each purchase on account creates an open item {period, amount, settled}. Collections and payments settle the oldest items first unless the student names one.
- Aging buckets by months outstanding: current, 1, 2, 3 and over 3 months. The aging schedule reconciles to gross receivables and to payables (extension of `subledger-reconciliation`).
- Aging-based credit loss rates (a rate per bucket) are a later option for the credit loss experiment; the Tier 1 estimate uses one rate.

---

## 7. Performance and limits (decision D13)

| Limit | Proposal | Today |
|---|---|---|
| Stored transactions | 200 | 200 |
| Recurrence rules | 20 | — |
| Horizon | 36 months | 1 undated year |
| Postings after expansion | 2,000 | 200 |
| Records of each kind | 50 | 20 |

- **Checkpoints:** the replay keeps the state at each month end. An edit dated in month m replays from the checkpoint before m, rather than from the opening. Checkpoints are a cache keyed by the immutable document prefix, never persisted.
- Every accepted step is still checked against every invariant. Full reports for display are built for the range on screen only.
- Budget, measured in a performance check (not a correctness assertion, because CI machines vary): replaying 2,000 postings with all invariants in under 1 second on a CI runner; a slider preview of a 50-transaction document in under 50 ms. If a budget fails, the phase reports it and the limit is lowered rather than invariants skipped.

---

## 8. Persistence migration (decision D12)

### 8.1 Rules

1. **Never bump the global `SCHEMA_VERSION`** in `src/lib/persist.ts`: it discards every module's saved data.
2. The Lab payload carries its own version: `{ labSchema: 2, doc }` for the working document and `schemaVersion: 2` in each scenario envelope (`LAB_SCHEMA_VERSION`).
3. A v1 reader stays permanently. A v1 payload (no `labSchema` field, or scenario `schemaVersion: 1`) is revived exactly as today, then passed through `migrateV1toV2`, a pure function: it adds `mode: 'undated'`, default policies (straight line, inventory as stated cost), no horizon, no recurrences, no locks. Nothing else changes.
4. The v2 reader is the same whitelist revival as today, extended field by field for each phase's new kinds and settings. Unknown fields are rejected, never ignored.
5. Before the first v2 write over a v1 working document, the raw v1 payload is copied once to `spire:accounting.lab.v1-backup`, cleared by "Clear all data". If a migrated document fails to replay (which the tests are meant to rule out), the Lab falls back to the simple company with a notice and the backup is kept.
6. Writers and readers ship in the same release. A phase that adds a field adds its reviver and its migration tests in the same change.

### 8.2 Compatibility

| Saved before | After the migration |
|---|---|
| Working document (v1) | Opens in `undated` mode with identical statements, journal, records and checks |
| Scenario (v1) | Listed and loadable; written as v2 when saved again |
| Corrupted v1 data | Discarded with a notice, as today |
| A v2 payload opened by an older build | Rejected by the older whitelist and replaced by its fallback; scenarios it cannot read are dropped. Deployments only move forward, so this affects only a user who opens an older deployment URL; disclosed in the release notes |

### 8.3 Migration tests

- Every fixture in `verify:accounting` and `verify:accounting-lab`, the sample business, every template, the 300 oracle sequences and the 600 seeded corruptions, saved as v1 payloads, revived through the v2 reader: identical reports (every statement line, every record, every invariant detail) or, for corruptions, the same rejection.
- Round trip: v2 save then load gives the identical document.
- Undated → dated conversion: Year 1 annual report identical (§3).
- Storage path through `persist.ts` with the in-memory `localStorage`, including the backup key and quota failure.

---

## 9. Risks

| Risk | Mitigation |
|---|---|
| Two time semantics (months typed vs months from dates) confuse students | The form shows which mode the document is in; conversion is explicit; the Assumptions tab explains the mode |
| A recurrence expands into many postings and an early edit refuses because of a late instance | The refusal names the instance and the rule; overrides can skip it |
| Monthly tax lines look odd (negative months) | Labelled as year-to-date recalculation, with the annual figure beside it |
| Students skip adjustments and read unadjusted statements as complete | The period-end list states each omitted adjustment and its size |
| Replay cost grows with horizon | Checkpoints, limits, measured budgets (§7) |
| Migration bug loses saved work | Backup key, golden-corpus tests, no global version bump |
