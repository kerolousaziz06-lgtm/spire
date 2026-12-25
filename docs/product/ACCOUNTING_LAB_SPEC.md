# Accounting Lab proposal

**Status:** Phase 2 proposal, approved. **Phase 5A: the core engine is implemented** (`src/lib/accounting/`, tests `npm run verify:accounting`); the as-built rules are in §10. **Phase 5B: the transaction catalogue (§5) is implemented** with linked asset, loan, prepayment and dividend records, under the approved decisions in §11.2; §11 records what was built and where it amends §§2–9. **Phase 5C: the interactive Lab is implemented** (`src/modules/AccountingLab.tsx`, `src/components/accounting/`, `src/lib/accountingLab/`; tests `npm run verify:accounting-lab`), with the approved C2, C5 and C6 policies recorded as sandbox policies; §12 records what was built. **Phase 5D: optional explanations, optional experiments and browser checks in CI are implemented**; §13 records them. **Phase 5E.1 (proposal, not implemented):** the expansion is specified in separate documents listed in §14; this document stays the record of what is built. **Phase 5E.2: persistence v2, line-level cash flows and Tier 1 transactions are implemented**; §15 records them. **Phase 5E.3: inventory cost layers, returns and discounts, depreciation methods, land, intangibles and impairment are implemented**; §16 records them.

**Goal.** A playground where a student changes an individual transaction and immediately sees its effect on the income statement, balance sheet and cash flow statement, with the accounting equation visibly holding after every change.

It is not a bookkeeping course. There are no exercises to complete. The student builds and edits a sequence of transactions and observes.

---

## 1. Experience

- **Start:** a simple company with an opening balance sheet (§3). The student can reset to it at any time.
- **Transactions:** the student adds transactions from a menu (§5), edits their amounts and options, reorders or deletes them.
- **Statements:** the three statements update after every change. Lines affected by the selected transaction are highlighted with the change amount.
- **Accounting equation:** Assets = Liabilities + Equity is shown continuously, with both sides' totals. It always balances; if the engine ever produces an imbalance, that is a bug (§8).
- **Explanation:** selecting a transaction shows its journal entry and a short explanation generated from its amounts (§6).
- **Toggles:** income tax on/off (§4.3); cash flow view indirect (default) or direct (deeper view).
- **Scenarios:** a transaction sequence can be saved as a named scenario (uses the scenario store from REMEDIATION_PLAN Phase 4a).

Visual layout is out of scope here (redesign is roadmap Phase 7). The interaction requirements above are the specification.

---

## 2. Architecture

Following Spire's existing pattern:

- `src/lib/accounting.ts`: a pure engine. Input: opening balances, a list of transactions, settings. Output: journal, trial balance, three statements, invariant checks. No React. **As built (Phase 5A):** a folder, `src/lib/accounting/`, imported as `src/lib/accounting` (§10.1).
- `src/modules/AccountingLab.tsx`: the screen.
- State: the transaction list and settings persisted in App-level state like other modules.
- Each transaction type is a function that returns one or more **journal entries** (lists of debit and credit lines). Statements are derived from the journal only; no statement is edited directly. This guarantees consistency.

### Chart of accounts (initial)

| Account | Type | Statement |
|---|---|---|
| Cash | Asset | BS |
| Accounts receivable | Asset | BS |
| Inventory | Asset | BS |
| Prepaid expenses | Asset | BS |
| Income tax receivable (engine only) | Asset | BS |
| Property, plant and equipment (gross) | Asset | BS |
| Accumulated depreciation | Contra-asset | BS |
| Accounts payable | Liability | BS |
| Interest payable | Liability | BS |
| Income tax payable | Liability | BS |
| Dividends payable | Liability | BS |
| Notes payable, current | Liability | BS |
| Notes payable, noncurrent | Liability | BS |
| Common stock and additional paid-in capital | Equity | BS |
| Retained earnings | Equity | BS |
| Revenue | Income | IS |
| Cost of goods sold | Expense | IS |
| Depreciation expense | Expense | IS |
| Insurance (or other operating) expense | Expense | IS |
| Interest expense | Expense | IS |
| Income tax expense | Expense | IS |

Common stock and paid-in capital are combined to keep the first version simple (assumption, disclosed).

**Amended in Phase 5B (§11.2):** notes payable is split into current and noncurrent (decision 2), and the engine adds an income tax receivable for tax paid in excess of the period's tax (§11.3, C2). 21 accounts.

---

## 3. Opening position

Illustrative starting company (round numbers chosen for readability, not data):

| Balance sheet | |
|---|---|
| Cash | 100,000 |
| **Total assets** | **100,000** |
| Common stock and paid-in capital | 100,000 |
| **Total liabilities and equity** | **100,000** |

The student can edit opening balances, subject to the equation balancing (the editor offers a balancing equity entry).

**As built (Phase 5B, decision 1):** the balancing entry is an explicitly identified opening equity adjustment (to paid-in capital or retained earnings, with a stated reason). It is disclosed in the retained earnings statement as "opening as stated, adjustment, adjusted opening" and never passes through income, the journal or the cash flow statement. Opening PP&E, notes, interest payable, prepaid expenses and dividends payable must be backed by records (assets with cost, accumulated depreciation, salvage and remaining life; loans with classification, rate and accrued interest; prepayments with remaining months; unpaid declarations) that add up to the balances (§11.5).

---

## 4. Global assumptions

These are shown in the Lab's assumptions panel.

### 4.1 Accounting basis
- Accrual accounting, following US GAAP classification conventions.
- One reporting period (a year). Prepaid expenses and interest can be recognised for a stated number of months within it.
- Perpetual inventory: cost of goods sold is recorded at the time of each sale, using the cost the student specifies.

### 4.2 Cash flow statement classification (US GAAP)
- **Operating:** cash from customers, cash paid to suppliers and for expenses, **interest paid**, income taxes paid.
- **Investing:** purchases and sales of equipment.
- **Financing:** issuing and repaying debt, issuing shares, **dividends paid**.
- IFRS allows interest paid and dividends paid to be classified differently. The deeper panel mentions this; the Lab uses US GAAP only. (**Open question:** whether to add an IFRS toggle.)
- **Indirect method** is the default view: net income, add back non-cash expenses, adjust for changes in working capital. A **direct method** view lists cash receipts and payments. Both must give the same operating cash flow (§8).

### 4.3 Income tax
- **Off by default**, so each transaction's effect is easy to see.
- **When on:** a flat tax rate set by the student, applied to pre-tax income for the period. Tax expense is recorded as **current tax** and accrued as income tax payable. A separate "pay income taxes" transaction moves cash.
- **Not modelled:** deferred taxes (book depreciation is assumed equal to tax depreciation), tax losses carried forward, refunds. If pre-tax income is negative, tax expense is zero (no refund). (**Open question:** whether to model a tax benefit on losses.)
- **As built (Phase 5B, decision 6):** off by default; 25% is the illustrative, editable rate when tax is turned on. A tax payment may not exceed tax payable. If a later loss lowers the period's tax below what was already paid, the excess is shown as an income tax receivable (a recoverable asset), not as a negative liability; this is not a loss benefit (§11.3, C2).

### 4.4 Other
- No interest earned on cash.
- No currency or inflation effects.
- Equipment has zero salvage value unless the student sets one.
- **Negative cash:** **Open question.** Recommendation: allow it but show a warning ("A negative cash balance would really be an overdraft, a liability"), because blocking a transaction mid-experiment is frustrating. **As built:** allowed with the warning (L1); limitations in §11.7.

---

## 5. Transactions

Each transaction gives: the journal entry, the effect on each statement, its assumptions, and the explanation shown. Amounts are illustrative defaults the student can change. Tax is off unless stated.

Notation: Dr = debit, Cr = credit. "NI" = net income. Changes are shown as +/−.

### 5.1 Equity issuance

| | |
|---|---|
| Inputs | Amount raised (default 50,000) |
| Journal entry | Dr Cash 50,000 / Cr Common stock and paid-in capital 50,000 |
| Income statement | No effect |
| Balance sheet | Cash +50,000; Equity +50,000 |
| Cash flow statement | Financing: proceeds from issuing shares +50,000 |
| Assumptions | No issuance costs; par value and paid-in capital combined |
| Explanation | "The company sold new shares for 50,000. Cash and shareholders' equity both rise. Raising money is not income, so profit does not change." |

### 5.2 Debt issuance

| | |
|---|---|
| Inputs | Amount borrowed (default 40,000), interest rate (used by 5.9) |
| Journal entry | Dr Cash 40,000 / Cr Notes payable 40,000 |
| Income statement | No effect |
| Balance sheet | Cash +40,000; Liabilities +40,000 |
| Cash flow statement | Financing: proceeds from borrowing +40,000 |
| Assumptions | No fees; full amount received in cash |
| Explanation | "Borrowing brings in cash and creates an equal obligation to repay. Assets and liabilities rise by the same amount; equity is unchanged." |

### 5.3 Equipment purchase

| | |
|---|---|
| Inputs | Cost (default 30,000); payment: cash (default) or on credit; useful life and salvage (used by 5.4) |
| Journal entry (cash) | Dr PP&E 30,000 / Cr Cash 30,000 |
| Income statement | No effect: the cost is spread over the equipment's life through depreciation |
| Balance sheet | PP&E +30,000; Cash −30,000 |
| Cash flow statement | Investing: purchase of equipment −30,000 |
| On-credit variant | Dr PP&E / Cr Notes payable. No cash flow line; shown as a non-cash investing activity note |
| Explanation | "The company swapped 30,000 of cash for equipment. Total assets are unchanged and there is no expense yet. The cost reaches the income statement gradually as depreciation." |

### 5.4 Depreciation

| | |
|---|---|
| Inputs | Uses the equipment's cost, salvage (default 0) and useful life (default 5 years); method straight-line; months in period (default 12) |
| Calculation | (30,000 − 0) ÷ 5 × 12/12 = 6,000 |
| Journal entry | Dr Depreciation expense 6,000 / Cr Accumulated depreciation 6,000 |
| Income statement | Depreciation expense −6,000; NI −6,000 |
| Balance sheet | Net PP&E −6,000; Retained earnings −6,000 |
| Cash flow statement (indirect) | NI −6,000; add back depreciation +6,000; operating cash flow **0** |
| With tax on | Tax expense falls by 6,000 × rate, so NI falls by only 6,000 × (1 − rate). Income tax payable is lower, so less cash is paid when taxes are paid: the "tax shield" |
| Assumptions | Straight-line; book = tax depreciation |
| Explanation | "Depreciation spreads the equipment's cost over its life. It lowers profit by 6,000 but uses no cash, which is why it is added back in the cash flow statement." |

### 5.5 Inventory purchase

| | |
|---|---|
| Inputs | Cost (default 20,000); payment: on account (default) or cash |
| Journal entry (on account) | Dr Inventory 20,000 / Cr Accounts payable 20,000 |
| Income statement | No effect: inventory becomes an expense (COGS) only when sold |
| Balance sheet | Inventory +20,000; Accounts payable +20,000 |
| Cash flow statement (indirect) | Increase in inventory −20,000; increase in payables +20,000; operating cash flow **0** |
| Cash variant | Dr Inventory / Cr Cash; operating −20,000 (indirect: increase in inventory −20,000) |
| Supporting transaction: pay supplier | Dr Accounts payable / Cr Cash; operating −amount (indirect: decrease in payables) |
| Explanation | "Buying inventory on credit adds goods and a bill of the same size. Nothing is expensed until the goods are sold, and no cash moves until the supplier is paid." |

### 5.6 Sale on credit

| | |
|---|---|
| Inputs | Sale price (default 18,000); cost of the goods sold (default 12,000, cannot exceed inventory on hand without a warning; **Phase 5B: rejected**, decision 11) |
| Journal entries | Dr Accounts receivable 18,000 / Cr Revenue 18,000; Dr COGS 12,000 / Cr Inventory 12,000 |
| Income statement | Revenue +18,000; COGS −12,000; gross profit +6,000; NI +6,000 |
| Balance sheet | Accounts receivable +18,000; Inventory −12,000; Retained earnings +6,000 |
| Cash flow statement (indirect) | NI +6,000; increase in receivables −18,000; decrease in inventory +12,000; operating cash flow **0** |
| With tax on | Tax expense +6,000 × rate; NI +6,000 × (1 − rate); income tax payable rises |
| Assumptions | Revenue recognised when goods are delivered; perpetual inventory at the stated cost; no bad debts |
| Explanation | "The company earned 6,000 of profit, but no cash has arrived yet: the customer owes 18,000. Profit and cash are different things, and receivables are the gap." |

### 5.7 Accounts receivable collection

| | |
|---|---|
| Inputs | Amount collected (default 15,000; cannot exceed receivables without a warning; **Phase 5B: rejected**, decision 11) |
| Journal entry | Dr Cash 15,000 / Cr Accounts receivable 15,000 |
| Income statement | No effect: the revenue was recognised at the sale |
| Balance sheet | Cash +15,000; Accounts receivable −15,000 |
| Cash flow statement | Operating +15,000 (indirect: decrease in receivables +15,000) |
| Explanation | "Collecting from a customer turns a receivable into cash. Profit doesn't change, because it was counted when the sale was made, but operating cash flow rises." |

### 5.8 Debt repayment

| | |
|---|---|
| Inputs | Principal repaid (default 10,000; cannot exceed debt outstanding) |
| Journal entry | Dr Notes payable 10,000 / Cr Cash 10,000 |
| Income statement | No effect: repaying principal is not an expense |
| Balance sheet | Cash −10,000; Notes payable −10,000 |
| Cash flow statement | Financing: repayment of debt −10,000 |
| Explanation | "Repaying the loan's principal reduces cash and debt equally. Only interest is an expense; the principal is just returning borrowed money." |

### 5.9 Interest expense

| | |
|---|---|
| Inputs | Rate (from 5.2, default 6%), debt balance basis (opening or average, **open question**), months (default 12); settlement: accrued (default) or paid in cash. **Phase 5B (decision 7):** the student states the principal explicitly (at most the loan's original principal); rate from the loan; months within the period; the basis is disclosed |
| Calculation | 40,000 × 6% × 12/12 = 2,400 |
| Journal entry (accrue) | Dr Interest expense 2,400 / Cr Interest payable 2,400 |
| Journal entry (pay) | Dr Interest payable 2,400 / Cr Cash 2,400 |
| Income statement | Interest expense −2,400; NI −2,400 |
| Balance sheet (accrued) | Interest payable +2,400; Retained earnings −2,400 |
| Cash flow statement | Accrued only: NI −2,400, increase in interest payable +2,400, operating **0**. When paid: operating −2,400 (US GAAP) |
| With tax on | NI falls by 2,400 × (1 − rate): interest is tax-deductible |
| Explanation | "Interest is the cost of borrowing, so it reduces profit. Under US rules the cash paid for interest counts as an operating cash outflow, even though the loan itself is financing." |

### 5.10 Dividends

| | |
|---|---|
| Inputs | Amount (default 5,000); declared only, or declared and paid (default) |
| Journal entry (declare) | Dr Retained earnings 5,000 / Cr Dividends payable 5,000 |
| Journal entry (pay) | Dr Dividends payable 5,000 / Cr Cash 5,000 |
| Income statement | **No effect**: dividends are a distribution of profit, not an expense |
| Balance sheet | Declared: Retained earnings −5,000; Dividends payable +5,000. Paid: Dividends payable −5,000; Cash −5,000 |
| Cash flow statement | When paid: Financing −5,000 (US GAAP) |
| Assumptions | Cash dividends only; no legal restriction checks on retained earnings |
| Explanation | "Dividends hand profit back to shareholders. They reduce retained earnings and cash, but they never appear on the income statement." |

### 5.11 Prepaid expenses

| | |
|---|---|
| Inputs | Amount prepaid (default 12,000), coverage months (default 12), months elapsed in the period (default 3). **Phase 5B:** payment and recognition are separate transactions; coverage is 1–12 months (§11.3, C5) |
| Journal entry (payment) | Dr Prepaid expenses 12,000 / Cr Cash 12,000 |
| Journal entry (recognition) | Dr Insurance expense 3,000 / Cr Prepaid expenses 3,000 (12,000 × 3/12) |
| Income statement | Insurance expense −3,000; NI −3,000 |
| Balance sheet | After both: Cash −12,000; Prepaid +9,000; Retained earnings −3,000 |
| Cash flow statement (indirect) | NI −3,000; increase in prepaid −9,000; operating cash flow **−12,000** (all of the cash paid) |
| Assumptions | Straight-line recognition over the coverage months |
| Explanation | "Paying a year of insurance upfront uses 12,000 of cash today, but only the three months already used count as an expense. The rest sits on the balance sheet as an asset until it is used." |

### 5.12 Supporting transactions

Needed to keep sequences realistic; same documentation format to be written at implementation:
- Pay accounts payable (5.5).
- Pay income taxes (tax on).
- Cash sale (Dr Cash / Cr Revenue, with COGS).
- Pay interest (5.9).

---

## 6. Explanations

- Generated from the transaction's actual amounts (as in the examples above), not fixed text.
- Each explanation answers three questions: what happened, why each statement moved (or didn't), and the key idea ("profit is not cash", "principal is not an expense").
- The journal entry is shown with every transaction, labelled "Journal entry (debits = credits)".
- A deeper panel per transaction follows the six-field content standard (EDUCATIONAL_CONTENT_SPEC §3) where it applies.

---

## 7. Teaching links worth surfacing

Without turning them into lessons, the Lab should make these relationships visible when they occur:

- Net income flows into retained earnings (show the link line when NI changes).
- Ending cash on the cash flow statement equals cash on the balance sheet.
- Operating cash flow differs from net income because of non-cash items and working capital.
- Equity changes only through profit or loss, share issuance and dividends.

---

## 8. Invariants and tests

The engine must enforce, and tests must assert, after **every** transaction and for random sequences:

| Invariant | Rule |
|---|---|
| Balanced entries | For each journal entry, total debits = total credits |
| Accounting equation | Total assets = total liabilities + total equity (exact, using integer cents) |
| Earnings link | Change in retained earnings = net income − dividends declared |
| Cash link | Opening cash + net change in cash (CFS) = closing cash (BS) |
| Method agreement | Operating cash flow by the indirect method = by the direct method |
| Category totals | Operating + investing + financing = net change in cash |
| Tax | With tax on, tax expense = max(0, pre-tax income) × rate |

Test types:
- **Per-transaction unit tests:** each example in §5 gives exactly the stated statement changes.
- **Property tests:** random sequences of valid transactions (seeded) always satisfy every invariant.
- **Edge cases:** zero amounts; collecting more than receivables (warning, still balanced); selling more inventory than on hand (warning); negative cash (per the decision in §4.4); tax on with a loss. **Phase 5B (decision 11):** over-collection, overselling, overpayment and excessive depreciation are rejected, not warned; negative cash keeps its warning.
- **Browser tests:** adding, editing, reordering and deleting a transaction updates all three statements; reset restores the opening position.

Money is stored in integer cents to make equality exact.

---

## 9. Open questions

| # | Question | Recommendation | Phase 5A |
|---|---|---|---|
| L1 | Allow negative cash, or block the transaction? | Allow with a warning | Implemented as recommended (warning `NEGATIVE_CASH`) |
| L2 | Interest on opening or average debt balance? | Opening balance for the first version, stated | Not reached in 5A. **5B:** superseded by decision 7, explicit principal (§11.3, C3) |
| L3 | Tax benefit on losses? | No, for the first version; disclose | Implemented as recommended |
| L4 | IFRS classification toggle? | Not in the first version | US GAAP only |
| L5 | Combine common stock and paid-in capital? | Yes, for the first version | One account |
| L6 | Load a real company's statements from Vantage data (PRODUCT_SPEC P7)? | Later; the first version uses the simple opening position | Not reached |
| L7 | Inventory costing methods (FIFO, LIFO, weighted average)? | Later; the first version uses the student-entered cost per sale | Student-entered cost per sale |
| L8 | Multiple periods (closing entries, opening a second year)? | Later | One period only |

Phase 5A treats the recommendations as the approved first-version answers. Questions the spec does not settle, and the choices made for them, are in §10.9.

---

## 10. Phase 5A as built (core engine)

The engine only: no screen, no explanations, and a deliberately small transaction set. Everything here is tested by `npm run verify:accounting` (§10.8), which runs in CI.

### 10.1 Architecture

`src/lib/accounting/`, imported as `src/lib/accounting`. Pure TypeScript: no React, no clock, no randomness, no imports from outside the folder (asserted).

| Module | Responsibility |
|---|---|
| `money.ts` | Integer cents, conversion, the rounding policy (§10.3) |
| `chart.ts` | The 19 accounts of §2 with classification, normal side, statement, cash-flow role and income-statement group; the cash flow line catalogue |
| `journal.ts` | Journal entries and lines; structural validation; each entry's direct and implied cash effects |
| `transactions.ts` | The foundational transaction set (§10.5): inputs to journal entries; input validation; business constraints |
| `statements.ts` | Trial balance, income statement, balance sheet, cash flow statement (indirect and direct), retained earnings reconciliation and the invariant checks, all from one ledger |
| `ledger.ts` | Opening position, settings, posting, rejection, warnings, replay and state reconstruction |

**State.** The accounting state is the opening balances, the settings and the ordered list of accepted journal entries (plus the dividends declared by accepted transactions and their ids). Balances, statements and invariant results (`state.report`) are derived from it; no statement total is stored or edited. Every state is deep-frozen.

**Posting** (`postTransaction(state, tx)`) is pure. It returns a new state, or the same state object with the reasons. A transaction is accepted only if: its id is new; its inputs build journal entries; every entry passes the structural rules; it meets its business constraints; and, after tentatively posting it, every invariant (§10.6) holds on the complete, tax-adjusted statements.

**History.** `replay({ opening, settings, transactions })` posts a list in order and records each step (accepted or rejected, entries, errors, warnings, state after). `stateAt(run, k)` is the state after k steps; it equals replaying the first k transactions. A rejected step keeps the previous state object, so later steps see the ledger as if it had not been entered. Editing, reordering or deleting a transaction is a new replay of the edited list.

### 10.2 Accounting policies and assumptions

- **Basis:** accrual accounting, US GAAP classification, one period, perpetual inventory at the cost the student enters (§4.1).
- **Opening position:** balance sheet accounts only; income statement accounts open at zero (one period). The opening position must balance exactly. Negative opening values are accepted (an accumulated deficit, an overdraft with its warning). `withBalancingEquity` adjusts the equity account the caller names; the spec does not say which (§10.9).
- **Chart of accounts:** §2, unchanged. Common stock and paid-in capital are one account (L5). Notes payable is not split into current and noncurrent, and the balance sheet has no current/noncurrent subtotals: the spec has no maturity information (§10.9). Accumulated depreciation is shown as a negative line among the assets, so the lines add to total assets.
- **Cash flow classification (§4.2, US GAAP):** every line on Cash names its cash flow line (receipts from customers, payments to suppliers, payments for operating expenses, interest paid, income taxes paid, purchase of equipment, borrowing, repayment, share issuance, dividends paid). Interest and income taxes paid are operating; dividends paid are financing.
- **Indirect method:** derived from balance changes by each account's cash-flow role: net income (income statement accounts), noncash add-back (accumulated depreciation), operating working capital (receivables, inventory, prepaid, payables, interest payable, income tax payable), investing (PP&E), financing (notes, dividends payable, shares, retained earnings). **Direct method:** the sum of the cash lines. Investing and financing are always presented directly.
- **Consistency of each entry's classification:** operating cash must equal the change implied by the operating accounts, so the two methods agree entry by entry. Investing and financing cash must lie between zero and what the entry's investing or financing accounts imply; the unsettled part is a **noncash investing or financing activity**, disclosed and never a cash flow (equipment bought with a note: investing −30,000 and financing +30,000 disclosed, no cash line).
- **Income tax (§4.3):** with tax on, the engine writes one adjusting entry for the period to date, Dr Income tax expense / Cr Income tax payable, for max(0, pre-tax income) × rate. It is recomputed whenever the journal changes, so the statements after any transaction are complete. Current tax only; no deferred tax; no benefit on a loss (L3). No transaction may post to income tax expense. Tax off: no entry. A separate transaction pays the tax.
- **Retained earnings:** changes only through net income and declared dividends. Only a dividend declaration may debit it; nothing may credit it directly. The balance sheet shows the ledger balance plus net income for the period (no closing entries in one period). The reconciliation takes dividends declared from the transactions' inputs, independently of the ledger.
- **Dividends:** cash dividends only; declared and paid (two entries), or declared only (a liability). No legal-restriction check on retained earnings (§5.10).

### 10.3 Precision and rounding

1. Every stored amount is an integer number of cents (a JavaScript safe integer). Equality is exact; the engine has no floating-point tolerance (asserted).
2. A dollar value from outside the engine is converted once (`toCents`), rounding half away from zero to the cent, after reducing binary noise to 15 significant digits (1.005 → 1.01).
3. A derived amount (depreciation for part of a year, tax at a rate) is computed exactly in integer (BigInt) arithmetic and rounded once, half away from zero, where it becomes a journal line. It is never rounded again: every total is an exact integer sum.
4. A rate is held in parts per million (six decimal places; 21% = 210,000).
5. Income tax is rounded once for the period, not per transaction (three 1¢ sales at 50% give 2¢, not 3¢).
6. One journal line is at most 10 trillion dollars (10^15 cents); a transaction that would take any balance or total outside the exact range is rejected, never rounded.

### 10.4 Identities, constraints and warnings

| Kind | Examples | Result |
|---|---|---|
| Structural rule (identity or bookkeeping structure) | Debits ≠ credits; fewer than two lines; a zero, negative or fractional line amount; unknown account; a cash line without a cash flow line, or a non-cash line with one; posting to income tax expense; posting to retained earnings outside a dividend; cash classification inconsistent with the entry's accounts | Rejected |
| Input validation | A negative amount where the transaction cannot mean one (a negative "amount raised" would be a buyback); salvage above cost; useful life outside 1–100 years; months outside 0–12; an unknown option | Rejected |
| Business constraint (stated by the spec) | Debt repaid above debt outstanding (§5.8) | Rejected |
| Invariant after posting | Any identity in §10.6 failing on the resulting statements (cannot happen through the API; tested with a corrupted state) | Rejected |
| Unusual but legitimate result | Negative cash (L1); receivables below zero (§5.7); inventory below zero (§5.6); any other asset or liability below zero (payables or tax overpaid); accumulated depreciation above cost | Accepted with a warning, raised only when the step made the balance negative or more negative |
| Negative accounting values | A net loss, an accumulated deficit, negative equity, negative operating cash flow, a dividend beyond retained earnings | Accepted, no warning |

A transaction whose amounts are all zero is accepted with no journal entry and the note `NO_ACCOUNTING_EFFECT`; zero-amount lines inside a transaction are dropped (a sale at zero cost writes only the revenue entry). A raw journal entry with a zero line is rejected.

### 10.5 Foundational transactions

The minimum set that exercises every part of the engine. The full catalogue is Phase 5B.

| Kind | Journal entries | Cash flow line |
|---|---|---|
| `issueEquity` (§5.1) | Dr Cash / Cr Common stock and APIC | Proceeds from issuing shares |
| `borrow` (§5.2) | Dr Cash / Cr Notes payable | Proceeds from borrowing |
| `repayDebt` (§5.8) | Dr Notes payable / Cr Cash | Repayment of debt |
| `purchaseEquipment` (§5.3) cash / credit | Dr PP&E / Cr Cash, or Cr Notes payable | Purchase of equipment, or noncash disclosure |
| `depreciate` (§5.4) | Dr Depreciation expense / Cr Accumulated depreciation; (cost − salvage) ÷ life × months/12 | None (added back) |
| `purchaseInventory` (§5.5) account / cash | Dr Inventory / Cr Accounts payable, or Cr Cash | Payments to suppliers (cash) |
| `paySupplier` (§5.5) | Dr Accounts payable / Cr Cash | Payments to suppliers |
| `sale` (§5.6, §5.12) credit / cash | Dr Receivables or Cash / Cr Revenue; Dr COGS / Cr Inventory | Receipts from customers (cash) |
| `collectReceivable` (§5.7) | Dr Cash / Cr Accounts receivable | Receipts from customers |
| `payOperatingExpense` | Dr Insurance and other operating expense / Cr Cash | Payments for operating expenses |
| `dividend` (§5.10) paid / declared | Dr Retained earnings / Cr Dividends payable; Dr Dividends payable / Cr Cash | Dividends paid |
| `payIncomeTax` (§5.12) | Dr Income tax payable / Cr Cash | Income taxes paid |
| `journal` | Any lines (engine tests and Phase 5B building block) | As tagged, subject to §10.2 |

`depreciate` takes its cost, salvage and life as inputs; linking it to a recorded equipment purchase is Phase 5B. Interest (§5.9) and prepaid expenses (§5.11) are Phase 5B; the tests post interest paid as a raw journal entry to check its operating classification.

### 10.6 Invariants

Checked on the complete statements after every accepted transaction (and at the opening position). A failure rejects the transaction. Each check recomputes from the report's own lines, so a statement that drifted from its lines, or two statements that disagree, fail (§10.8 M).

| Id | Rule |
|---|---|
| `safe-integers` | Every amount is a whole number of cents |
| `balanced-entries` | Every journal entry, the engine's tax entry included, passes the structural rules (debits = credits) |
| `trial-balance` | Total debits = total credits |
| `statement-arithmetic` | Every subtotal equals the sum of its lines (income statement chain, balance sheet totals, each cash flow section, closing cash, trial balance columns) |
| `accounting-equation` | Total assets = total liabilities + total equity |
| `earnings-link` | Balance sheet retained earnings = opening + net income − dividends declared, and the reconciliation's net income = the income statement's |
| `cash-link` | Opening cash + net change = closing cash = balance sheet cash |
| `category-totals` | Operating + investing + financing = net change, by both methods |
| `method-agreement` | Operating cash flow, indirect = direct |
| `noncash-neutral` | Noncash investing + noncash financing = 0 (noncash activity creates no cash flow) |
| `income-tax` | Tax expense = max(0, pre-tax income) × rate, rounded once; 0 with tax off |

### 10.7 Benchmarks

- **Per transaction:** every §5 example the foundational set covers gives exactly the stated statement changes (§5.1–5.8, 5.10, 5.12; 5.4 and 5.6 also with tax on at 25%).
- **Integrated year:** 15 transactions with tax at 25%, hand-calculated in the test: revenue 38,000; net income 7,200; total assets 203,600 = liabilities 51,400 + equity 152,200; operating cash flow 16,600 by both methods; investing −30,000; financing +75,000; closing cash 161,600; noncash equipment for a note 12,000; trial balance 245,400 on each side. The same year with tax off: net income 9,600, operating cash flow 17,600.
- **Independent oracle:** 300 seeded sequences of 30 random transactions (tax on in half, at six rates including 6.5% and 33.3333%), with 10% injected invalid transactions. An oracle written from §5, which never builds a journal entry, predicts 22 balances, statement totals and cash flows after every accepted step; the engine matched it in all 7,776 accepted states, accepted and rejected exactly where it did, rejected all 904 invalid transactions without changing the state, and every invariant held throughout.

### 10.8 Test coverage (`npm run verify:accounting`, 249 assertions)

A money and rounding; B chart of accounts; C opening balances and settings; D rejection of invalid entries and transactions (each asserting the state object and content are unchanged); E per-transaction benchmarks; F integrated year; G seeded property tests against the oracle; H immutability; I rounding in transactions and tax; J zero values; K negative values and warnings; L history, replay and determinism (repeat runs, JSON round trip, every prefix, rejected steps, edits, reordering, deletion, commuting transactions, duplicate ids); M statement reconciliation, and tampered reports each caught by the intended invariant; N engine purity.

Failure detection was checked by mutating the engine in a working copy (restored afterwards): rounding half-even instead of half away (9 failures); interest payable classified as financing (2); a tax benefit on losses (5); dividends paid tagged operating (rejected by the structural rule, run aborted with exit 2); retained earnings on the balance sheet without net income (rejected by the invariant gate, exit 2); the invariant gate removed (1).

### 10.9 Decisions required for Phase 5B

Choices the spec does not make. Phase 5A either avoided them or took the least committal option, as stated. **All were decided for Phase 5B; §11.2 maps each decision to what was built.** Where §10.2–10.5 differ from §11, §11 applies.

1. **Balancing equity account** for an edited opening position (§3): `withBalancingEquity` takes the account from the caller; the editor needs a rule (retained earnings or paid-in capital).
2. **Current and noncurrent classification** of notes payable and any balance sheet subtotals: not presented.
3. **Overpaying payables or taxes:** accepted with a warning, by analogy with §5.7; the spec is silent.
4. **Paying a previously declared dividend** as its own transaction, and whether paying more than is declared is rejected or warned: not implemented.
5. **Depreciation linked to a recorded purchase**, and whether depreciation beyond cost is rejected or warned (warned now); rounding residuals when a cost is spread over several periods (one period only now).
6. **Default tax rate** when the student turns tax on: the spec sets none; the engine's placeholder is 0%.
7. **Interest basis** (L2) and the accrue/pay split (§5.9); prepaid recognition (§5.11).
8. **Cash flow line direction:** a cash line may carry an inflow or outflow on any line of its activity (a net figure), so a raw entry could mislabel within an activity (for example a share issuance tagged "dividends paid"). The foundational transactions tag correctly; whether raw entries are exposed to students at all decides whether a direction rule is needed.
9. **Declared but unpaid dividends** are not listed as a noncash financing activity (they net to zero within financing); US GAAP practice discloses them. Decide with the disclosure panel.
10. **Explanations (§6)** and the deeper panels: not started.

---

## 11. Phase 5B as built (transaction mechanics)

The complete transaction catalogue on the Phase 5A engine. There is still no screen and there are no explanations. Statements are still derived from the journal alone; the records added here detail ledger accounts and never replace them. Everything below is tested by `npm run verify:accounting` (§11.10), which runs in CI.

### 11.1 Modules

Two modules join §10.1: `balances.ts` (account balances from journal lines, split out of `statements.ts`) and `records.ts` (subledger records, opening records, cumulative-rounding schedules and the reconciliation check). `transactions.ts` now builds entries from the current balances and records, and returns the updated records with them. `ledger.ts` holds the records in the state.

**State** is now the opening position (balances after explicit adjustments, the adjustments, opening records), the settings, the accepted entries, the records, the dividends declared and the accepted ids. Records are a pure function of the opening records and the accepted transactions in order; replay rebuilds them exactly (tested for every prefix).

### 11.2 Approved decisions and what was built

| # | Decision | Implementation |
|---|---|---|
| 1 | Opening balances: explicit opening equity adjustments, never income or cash | `OpeningPosition.equityAdjustments` (id, paid-in capital or retained earnings, amount, reason). `withBalancingEquity` returns an adjustment instead of editing balances. The retained earnings statement shows opening as stated, adjustments and adjusted opening; the adjustments are listed in `report.disclosures.openingAdjustments`. No journal entry, no income, no cash flow |
| 2 | Debt current or noncurrent by explicit assumption; no maturity schedules | Two accounts, `notesPayableCurrent` and `notesPayableNoncurrent`. `borrow` and a credit `purchaseEquipment` state the classification; `reclassifyDebt` moves noncurrent principal to current when the student says it falls due within a year; `repayDebt` names the portion. The balance sheet has current and noncurrent subtotals |
| 3 | Reject overpayment of supplier, tax and other payables unless modeled as an advance or recoverable asset | `paySupplier` ≤ accounts payable, `payIncomeTax` ≤ income tax payable, `payInterest` ≤ the loan's accrued interest, `payDividend` ≤ the declaration's unpaid amount, `repayDebt` ≤ the portion outstanding. No advance transaction exists. The only recoverable asset is the engine's income tax receivable (C2) |
| 4 | Dividends: declaration and payment as separate transactions | `dividend` with `settlement: 'declared'` (Dr retained earnings / Cr dividends payable, no cash) and `payDividend` naming the declaration (Dr dividends payable / Cr cash, financing outflow). `settlement: 'paid'` still declares and pays in one step. Opening unpaid declarations can be paid |
| 5 | Depreciation linked to identifiable assets and remaining depreciable cost; opening assets by carrying amount and accumulated depreciation | `purchaseEquipment` creates an asset record (cost, salvage, useful life). `depreciate` names the asset and a number of months. Rejected beyond the remaining useful life (so beyond depreciable cost) and beyond 12 months per asset in the period. Opening assets: cost, accumulated depreciation, salvage, remaining life in months; the remaining depreciable amount is spread over the remaining months. Cumulative rounding (§11.4) |
| 6 | Tax off by default; 25% illustrative and editable; period-end accrual; separate payments; no loss benefit | `DEFAULT_SETTINGS.incomeTax = { enabled: false, rate: 0.25 }` (`ILLUSTRATIVE_TAX_RATE`). The period-to-date accrual of §10.2 is unchanged; `payIncomeTax` is separate; a loss gives tax 0. Excess tax already paid becomes a receivable (C2) |
| 7 | Interest from explicit principal, annual rate and elapsed time; disclose the basis; accrued vs paid; US GAAP classification | Loans carry an annual rate. `accrueInterest` takes the principal and months: round(principal × rate × months ÷ 12), once. `settlement: 'accrued'` credits interest payable; `'paid'` also pays it. `payInterest` pays accrued interest. Every accrual's principal, rate, months and amount are in `report.disclosures.interest` and in the entry memo. Interest paid is operating |
| 8 | Prepaid: cash payment, then recognition; never beyond the remaining balance | `prepayExpense` (amount, coverage 1–12 months; operating outflow) creates a record; `recognizePrepaid` names it and a number of months; rejected beyond the coverage. Cumulative rounding, so the parts add up exactly to the payment |
| 9 | Raw journal entries kept, strictly validated; no bypassing invariants or fictitious cash flows | Raw entries (`origin: 'raw'`) may post only to cash, receivables, inventory, payables, paid-in capital, revenue, COGS and other operating expense. Every cash line must flow in its line's direction (inflow = debit cash) and the entry must contain one of the line's counterpart accounts (receipts from customers need revenue or receivables, and so on). They are subject to every structural rule, the available-balance rule and every invariant |
| 10 | Declared-unpaid dividends disclosed apart from financing cash flows | `cashFlow.dividends = { declared, paidInCash, unpaidAtEnd }` for this period's declarations; financing shows only cash paid (including payments of earlier declarations) |
| 11 | Reject transactions beyond available balances; keep losses, negative equity and distress; keep the negative-cash warning | Each transaction checks its own limit (codes in §11.6); `postTransaction` also rejects any step that takes a non-cash asset or liability below zero (`INSUFFICIENT_BALANCE`, the backstop for raw entries). Losses, deficits, negative equity and dividends beyond retained earnings are accepted. Negative cash: accepted with `NEGATIVE_CASH` (§11.7) |

### 11.3 Conflicts with the earlier specification, as reported

| Id | Where | Conflict | Resolution |
|---|---|---|---|
| C1 | §5.6, §5.7, §8 edge cases, §10.4 | The spec warned on over-collection and overselling, and Phase 5A warned on overpayment and excess depreciation; decisions 3, 5 and 11 reject them | The decisions apply; §5.6, §5.7 and §8 are annotated. The 5A warning codes other than `NEGATIVE_CASH` no longer exist |
| C2 | Decisions 3 and 6 together | Tax is accrued for the period to date and recomputed after every transaction. A payment that was within tax payable when made can exceed the period's tax after a later loss. Decision 3 rejects a negative payable; decision 6 keeps the recomputation and gives no loss benefit | **New policy, flagged:** the engine writes a second system entry (`system:income-tax-receivable`, Dr income tax receivable / Cr income tax payable) for the excess, so tax payable is never negative and the excess is a current, recoverable asset. It equals tax paid minus the period's tax, never more, so it is not a loss benefit. No transaction can post to the receivable; there is no refund transaction |
| C3 | §5.9, L2 | The spec proposed interest on the opening (or average) balance; decision 7 requires an explicit principal | Explicit principal, bounded by the loan's original principal, or for an opening loan its principal at the start of the period (C6) |
| C4 | §2 | One notes payable account | Split current / noncurrent (decision 2) |
| C5 | §5.11 | Coverage months were unbounded | Coverage 1–12 months, so prepaid expenses are always a current asset (sandbox rule, stated) |
| C6 | §4.1, decisions 5 and 7 | One period with no dates: elapsed time must still be bounded | At most 12 months of depreciation per asset and 12 months of interest per loan in the period; interest principal at most the loan's original principal (sandbox rules) |

### 11.4 Transaction catalogue

| Kind | Inputs | Entries | Rejected when |
|---|---|---|---|
| `issueEquity` | amount | Dr Cash / Cr Paid-in capital | — |
| `borrow` | amount, classification, annual rate | Dr Cash / Cr Notes (class), creates a loan | invalid class or rate |
| `repayDebt` | loan, portion, amount | Dr Notes (portion) / Cr Cash | amount > that portion of that loan |
| `reclassifyDebt` | loan, amount | Dr Notes noncurrent / Cr Notes current | amount > the loan's noncurrent principal |
| `accrueInterest` | loan, principal, months 0–12, accrued or paid | Dr Interest expense / Cr Interest payable; if paid, Dr Interest payable / Cr Cash | principal > original principal; months beyond 12 for the loan in the period |
| `payInterest` | loan, amount | Dr Interest payable / Cr Cash | amount > the loan's accrued interest |
| `purchaseEquipment` | cost, salvage, life 1–100 years, cash or credit (+ note class and rate) | Dr PP&E / Cr Cash, or Cr Notes; creates an asset (and a loan) | salvage > cost |
| `depreciate` | asset, months 0–12 | Dr Depreciation / Cr Accumulated depreciation | beyond remaining life; beyond 12 months for the asset in the period |
| `purchaseInventory` | cost, cash or account | Dr Inventory / Cr Cash or Accounts payable | — |
| `paySupplier` | amount | Dr Accounts payable / Cr Cash | amount > accounts payable |
| `sale` | price, cost of goods, cash or credit | Dr Cash or Receivables / Cr Revenue; Dr COGS / Cr Inventory | cost of goods > inventory |
| `collectReceivable` | amount | Dr Cash / Cr Receivables | amount > receivables |
| `payOperatingExpense` | amount | Dr Operating expense / Cr Cash | — |
| `prepayExpense` | amount, coverage 1–12 months | Dr Prepaid / Cr Cash, creates a prepayment | — |
| `recognizePrepaid` | prepayment, months | Dr Operating expense / Cr Prepaid | beyond the remaining coverage |
| `dividend` | amount, declared or paid | Dr Retained earnings / Cr Dividends payable; if paid, Dr Dividends payable / Cr Cash; creates a declaration | — |
| `payDividend` | declaration, amount | Dr Dividends payable / Cr Cash | amount > the declaration's unpaid amount |
| `payIncomeTax` | amount | Dr Income tax payable / Cr Cash | amount > income tax payable |
| `journal` (raw) | lines | as given | §11.2 decision 9 |

A linked transaction naming a record that does not exist is rejected (`UNKNOWN_RECORD`). A record's id is the id of the transaction that created it, or the id given in the opening position; transaction ids may not repeat record ids.

**Cumulative rounding.** Depreciation and prepaid recognition take, at each step, round(base × months done after ÷ schedule months) − round(base × months done before ÷ schedule months). The parts therefore sum exactly to the base, and the cumulative amount can never pass it (an opening asset of 10.00 over 3 months: 3.33, 3.34, 3.33). Interest is rounded once per accrual.

**Zero amounts.** A transaction with no monetary effect writes no entry (§10.4). Months of depreciation, prepaid coverage, or interest on a positive principal are still used when months > 0, so the period's months cannot be counted twice. A zero-amount borrowing, purchase, prepayment or dividend creates no record.

### 11.5 Records and reconciliation

| Record | Details | Ledger accounts |
|---|---|---|
| Asset | cost, salvage, schedule base and months, months taken (in total and in the period), accumulated depreciation | PP&E, accumulated depreciation |
| Loan | annual rate, current and noncurrent principal, accrued interest, original principal, interest months in the period, accruals (the disclosed basis) | Notes current and noncurrent, interest payable |
| Prepayment | schedule base and months, months recognised, remaining balance | Prepaid expenses |
| Dividend declaration | origin (opening or this period), declared, paid, unpaid | Dividends payable |

Every journal line on one of these accounts names its record (`ref`); a line on any other account may not. The twelfth invariant, `subledger-reconciliation`, requires that (a) each account equals the sum of its records, (b) each record equals its opening amount plus the journal lines naming it, and (c) the dividends declared by transactions equal the declarations recorded this period and the retained earnings statement's figure. A transaction that would desynchronise a record is therefore rejected. Tampered records, a record moved between current and noncurrent, and a journal line naming the wrong record are each caught (tests M).

### 11.6 Accounting identities and sandbox rules

| Kind | Rules | Result |
|---|---|---|
| Accounting identities (§10.6 plus `subledger-reconciliation`) | Balanced entries, trial balance, statement arithmetic including current and noncurrent subtotals, accounting equation, earnings link, cash link, category totals, method agreement, noncash neutrality, the tax rule, records reconcile to the ledger | A failure rejects the step; through the API they cannot fail (tested with corrupted states) |
| Bookkeeping structure | §10.4 structural rules; cash flow direction and counterpart; record references; raw entries limited to eight accounts; system-only accounts (income tax expense and receivable) | Rejected |
| Available-balance rules (sandbox business rules, decisions 3, 5, 8, 11) | `RECEIVABLE_OVERCOLLECTED`, `INVENTORY_OVERSOLD`, `PAYABLE_OVERPAID`, `TAX_OVERPAID`, `REPAYMENT_EXCEEDS_DEBT`, `RECLASSIFICATION_EXCEEDS_DEBT`, `INTEREST_PAYMENT_EXCEEDS_ACCRUED`, `DIVIDEND_PAYMENT_EXCEEDS_UNPAID`, `DEPRECIATION_EXCEEDS_DEPRECIABLE_COST`, `PREPAID_RECOGNITION_EXCEEDS_REMAINING`, and the backstop `INSUFFICIENT_BALANCE` | Rejected |
| Period rules (sandbox, C6) | `DEPRECIATION_PERIOD_EXCEEDED`, `INTEREST_PERIOD_EXCEEDED`, `INTEREST_PRINCIPAL_EXCEEDS_LOAN`; prepaid coverage 1–12 months | Rejected |
| Legitimate results | Net loss, accumulated deficit, negative equity, negative operating cash flow, a dividend beyond retained earnings | Accepted |
| Negative cash | Cash below zero | Accepted with `NEGATIVE_CASH` (§11.7) |

The available-balance and period rules are simplifications for a teaching sandbox, not accounting identities: a real company can, for example, hold a customer credit balance or a supplier advance. They exist so that a student cannot reach a balance sheet that the Lab has no way to explain.

### 11.7 Negative cash: policy and limitations

Negative cash is accepted with the warning `NEGATIVE_CASH`, raised only when a step makes cash negative or more negative. Limitations, disclosed: the overdraft stays on the balance sheet as a negative asset and is not reclassified as a liability; it bears no interest; current assets can therefore be understated relative to a real overdraft presentation; nothing stops further spending.

### 11.8 Invariants

The eleven invariants of §10.6, with `statement-arithmetic` extended to the current and noncurrent subtotals, the retained earnings opening (stated + adjustments) and the dividend disclosure (declared = paid in cash + unpaid), plus `subledger-reconciliation` (§11.5). Checked at the opening position and after every accepted transaction.

### 11.9 Benchmarks (hand calculations in the test file)

- **Depreciation:** an asset of 36,000 with salvage 6,000 over 5 years gives 3,500 for 7 months, then 2,500 for 5 months (cumulative 6,000); an opening asset with carrying amount 30,000, salvage 5,000 and 50 months left gives 6,000 for 12 months; 10.00 over 3 months gives exactly 10.00; depreciation stops at the end of life and at 12 months in the period.
- **Debt and interest:** 50,000 at 8% for 3 months is 1,000, accrued and partly paid (600); 46,000 for 9 more months is 2,760; 1,234.57 at 7% for 5 months is 36.01; reclassification, partial repayment of a portion, and every limit.
- **Prepaid:** 12,000 for 12 months, 3 months recognised (3,000), then 9 (prepaid 0); 100.00 over 7 months gives 14.29 and 85.71.
- **Dividends:** 8,000 declared (no cash), 3,000 paid (financing −3,000; disclosure 8,000 / 3,000 / 5,000); an opening declaration paid.
- **Tax:** default 25% on 40,000 is 10,000; 6,000 paid; a later 30,000 expense leaves tax 2,500 and a 3,500 receivable, with operating cash 4,000 by both methods.
- **Integrated year (16 linked transactions, tax 25%):** net income 6,000; total assets 172,800 (current 136,800, noncurrent 36,000) = liabilities 70,800 (current 25,800, noncurrent 45,000) + equity 102,000; operating cash flow 5,300 by both methods; investing −48,000; financing 52,500; closing cash 109,800; dividends declared 4,000, paid 2,500, unpaid 1,500; trial balance 232,800 on each side.
- **The Phase 5A year** (§10.7) gives the same figure on every statement, now with the loan, asset and interest linked (interest t11 is now two entries, accrual and payment, instead of one raw entry).
- **Independent oracle:** 300 seeded sequences of 30 transactions over all 19 kinds (tax on in half; every fifth sequence starts from an opening position with an asset, a loan, a prepayment and an unpaid dividend), with 10% invalid transactions. The oracle, written from the decisions and never building a journal entry, predicts all 21 balances, the statement subtotals, cash flows, the dividend disclosure and every record after each accepted step. The engine matched it in all 5,596 accepted states, agreed on all 2,515 rule rejections (every rule in §11.6 occurred), rejected all 889 invalid transactions without changing the state, and replaying each sequence rebuilt the identical final state.

### 11.10 Test coverage (`npm run verify:accounting`, 388 assertions)

Sections A–N of §10.8, updated for the new shapes (each changed expectation keeps its 5A value in a comment beside the new derivation), and section O for the Phase 5B mechanics: linked depreciation, debt classification, interest, prepaid expenses, dividends, tax and the receivable, opening positions and adjustments, raw entries, the integrated year with replay of every prefix, and deletion of a linked transaction.

Failure detection was checked by mutating the engine in a working copy, restored afterwards. Each of these made the suite fail: the receivable limit removed; per-step instead of cumulative rounding; the reconciliation invariant disabled; the tax receivable reclassification removed; a dividend payment not settling its record; interest computed annually instead of by months; the raw-account restriction off; the available-balance backstop off; the depreciation period limit off; the dividend disclosure misstated; depreciation posted to the wrong asset; the opening-record reconciliation off.

### 11.11 Remaining limitations

- One period with no dates: elapsed time is a number of months, bounded per record; no maturity schedules (reclassification is explicit); no multi-period carry-forward.
- Interest is simple interest on a principal the student states, bounded by the original principal; after a partial repayment the engine does not check that the stated principal matches what was outstanding in each month. No compounding or day counts.
- Assets: straight-line only; no disposals, impairments or changes of estimate.
- Prepaid expenses cover 1–12 months and are always current; no other deferrals or accruals (for example accrued wages) beyond interest and tax.
- Tax: current tax only; no deferred tax, loss carry-forward or carry-back, or refund transaction for the receivable.
- Negative cash as in §11.7. Dividends: cash only, no legal-restriction check.
- Inventory at the student-entered cost per sale (L7). US GAAP classification only (L4).
- No screen, explanations (§6) or browser tests yet. *(Phase 5C added the screen and browser tests, §12; the explanations remain Phase 5D.)*

---

## 12. Phase 5C as built (interactive Lab)

The Lab is the module "Accounting Lab" in the sidebar and on the landing page. A student runs a fictional business, records transactions in plain language and watches the three statements change. The engine (§10, §11) is unchanged and remains the only source of figures.

### 12.1 Layers

| Layer | Where | Role |
|---|---|---|
| Engine | `src/lib/accounting/` | Unchanged. Posts, rejects, replays and reports. |
| Lab document | `src/lib/accountingLab/document.ts` | The working document (`name`, opening position, settings, transactions). Every action (add, edit, delete, move, change settings or opening) builds a candidate document and replays it through the engine; it is accepted only if every transaction is accepted. A refusal returns the engine's reasons and **no document**, so the accepted state cannot change. Undo and redo keep previous documents (at most 50 steps); each is a valid document by construction, so undo needs no recomputation. Replay results are cached per document object. |
| Forms | `forms.ts`, `opening.ts` | Plain-language field specifications for all 19 kinds; dollars typed are converted to cents once (`toCents`, half away from zero). Field errors (a blank amount, months out of range) are caught before the engine. |
| View | `view.ts` | Formatting and labels only. `figures()` keys every reported figure; `changes()` is the difference between two **engine reports** (before and after a step). Statement totals are never computed in components (asserted by the test suite). |
| Screen | `src/modules/AccountingLab.tsx`, `src/components/accounting/` | Form, history, change summary, statements and detail tabs. |

### 12.2 Workflows

- **Start.** The simple company (§3) by default; a sample business ("Harbor Street Bikes": receivables, inventory, a prepayment, equipment with accumulated depreciation, a bank loan split current/noncurrent, an unpaid dividend) one click away under *Opening position*. Opening balances and records are editable; balance-sheet totals for record-backed accounts come from the records. An unbalanced opening is never balanced silently: the student chooses an equity account and states the reason (`withBalancingEquity`, disclosed in the retained earnings reconciliation).
- **Record.** The student chooses what happens (grouped: funding and debt, buying and selling, equipment, prepaid expenses, shareholders, income tax). Linked transactions offer the existing equipment, loans, prepayments and declared dividends by name ("Equipment bought in #2", "Bank loan (opening)") with their engine figures, and suggest what is there to use (months left this year, interest owed, principal outstanding). Available balances are shown for sales, collections and payments.
- **Refusals.** Shown beside the form with the engine figure ("Customers owe only $15,000.00 … A Lab rule: …") and "Nothing in the business has changed." An edit, deletion, reorder or settings change that would invalidate a later transaction is refused and names it ("#4 (Sell goods …) would no longer be accepted: …").
- **Warnings.** Negative cash is accepted with a warning; a zero amount is accepted and noted as having no accounting effect.
- **See the effect.** The selected transaction (the latest by default) shows: the accounts that went up or down in plain language, whether cash moved and on which cash flow line, the income tax recalculation as a separate note ("This is an accrual, not a cash payment"; for the receivable, "assumed recoverable; no refund has been received"), and the change in net income, cash, total assets, liabilities and equity. Debits and credits sit behind a closed "Journal entry (debits = credits)" disclosure.
- **Statements.** Income statement, balance sheet (with the retained earnings reconciliation) and cash flow statement, indirect or direct. Columns: optional *Before #k*, *Change from #k*, and *Year to date after #k* (income statement, cash flows) or *Balance after #k* (balance sheet). Zero lines are hidden unless "Show zero lines" is on. Cash flows show the noncash investing and financing activity and dividends declared, paid and unpaid apart from financing cash flows.
- **History.** Opening row plus every transaction; selecting a row shows the position after it ("Viewing the position after #8 of 16; later transactions are not included"). Edit, move earlier or later, and delete on every row.
- **Reconciliation indicators.** The status bar shows the accounting equation and "N of 12 checks hold" (the engine invariants, §11.8); each statement shows its own checks (equation, earnings link, cash link, both methods agreeing). Tabs: *Journal* (all entries including the system tax entries, and the trial balance), *Records* (equipment, loans with the interest basis, prepayments, dividends, each reconciled to its ledger account), *Checks*, *Assumptions* (the sandbox policies), *Opening position*.
- **Undo, redo, reset.** Buttons and Ctrl/⌘ Z, Shift Ctrl/⌘ Z (outside input fields). *Reset to opening* clears the transactions and keeps the opening position and settings; it is undoable.
- **Saved scenarios.** Save under a name (the same name updates), load, rename, delete; at most 24, newest first, in the common scenario envelope (`module`, `schemaVersion`, `savedAt`, `state`; REMEDIATION_PLAN E5). Loading re-validates and replays the stored document; one that no longer replays is refused with a message.
- **Advanced.** A manual journal entry on the raw accounts the engine allows, with a running debit/credit balance; the engine's raw-entry rules apply (§11.6).
- **Tax.** A switch and an editable rate in the status bar; turning tax on or changing the rate replays every transaction and is refused if that would invalidate one (for example a tax payment above the new tax).

### 12.3 Approved sandbox policies (C2, C5, C6 and the interest basis)

Approved for Phase 5C as **simplified sandbox policies, not universal accounting rules**. They appear in the *Assumptions* tab and where they apply.

| Policy | As shown to the student |
|---|---|
| C2, income tax receivable | Tax is the year-to-date accrual, recalculated after every transaction, with no benefit on a loss. If a later loss brings the year's tax below tax already paid, the excess is an income tax receivable, **assumed recoverable**. No refund has been received and no cash moves. |
| C5, prepaid coverage | Prepaid expenses cover 1 to 12 months and are always current. |
| C6, one period | Everything happens in one reporting year with no dates: at most 12 months of depreciation per asset and 12 months of interest per loan. |
| Interest-bearing principal | Interest = principal × annual rate × months ÷ 12 on the principal the student states, assumed owed for every month entered. After a repayment the student must enter the lower principal for later months: the Lab checks only that it does not exceed the most the loan owed this year, not the month-by-month balance. Shown on the interest form, in the Records tab (each accrual's principal, rate and months) and in Assumptions. |

### 12.4 State and persistence

- The current document is stored under `spire:accounting.lab` and scenarios under `spire:accounting.scenarios`, in the versioned envelope of `src/lib/persist.ts`, and are cleared by "Clear all data". Undo history is in memory only.
- Revival is strict: every field is rebuilt from a whitelist per transaction kind (integer cents, known accounts and choices, at most 200 transactions, 12 lines per manual entry), then the whole document is replayed; any failure discards it. A discarded document falls back to the simple company with a visible notice; scenarios that cannot be read are dropped and counted.

### 12.5 Verification

- `npm run verify:accounting-lab` (`scripts/verify-accounting-lab.ts`, 204 assertions in Phase 5C, 241 since 5D (§13.4), in CI): sample positions; submission and rejection (the document and its report unchanged after every refusal); linked records and suggestions; edit, delete and reorder by replay with the broken step named; undo, redo and reset; settings and the opening position (including C2 reached through a later loss); strict revival with 20 corrupted variants and 600 seeded single-field corruptions (none throw; every kept document replays fully accepted); the real storage path through `persist.ts` with an in-memory `localStorage`; scenarios; form conversion and cents rounding for every kind; the integrated year of §11.9 entered through the forms, with every step's change in cash equal to its own cash lines (tax accruals never move cash) and the plain-language effects matching the statement changes; 40 seeded sessions of 40 random actions checked against independently kept undo stacks; server-rendered markup of the screen (engine totals present, no NaN or undefined, labelled controls); and source checks that no component builds reports or sums amounts. Failure detection: five mutations of the Lab layer (revival without replay, a refusal returning a document, a stale cached run, redo losing history, the change sign reversed) each made the suite fail.
- `npm run browser:accounting-lab` (`scripts/browser-accounting-lab.mjs`, 35 checks in Phase 5C; in CI since 5D, §13.4): types the integrated year into the real forms with tax on and checks the screen against §11.9; a refusal; selecting a step; the direct method; undo and redo by button and keyboard; persistence across reload and recovery from a corrupted stored document; saving, resetting and loading a scenario; the sample business with an opening dividend paid and a manual journal entry; arrow keys between tabs; no sideways scrolling at 390 px; no console errors.

### 12.6 Remaining limitations

- The engine limitations of §11.11 are unchanged.
- Explanations and experiments: added in Phase 5D (§13).
- Edits replay the whole document: fine at the 200-transaction cap, not designed for more.
- Undo history is lost on reload (the document itself is kept).
- Browser checks in CI: added in Phase 5D (§13.4).
- At phone width the Lab is usable but long: the form, history, change summary and statements stack in one column.
- Amounts are US dollars with the app's number format; there is no currency choice in the Lab.

---

## 13. Phase 5D as built (education and verification)

Guiding phrase: "Spire should teach through curiosity, not curriculum."

### 13.1 Explanations

All use the shared `src/lib/learn` framework (EDUCATIONAL_CONTENT_SPEC §11): closed by default, opened only by the student, nothing tracked.

| Where | Trigger | What it shows |
|---|---|---|
| Change summary | "Why did it change?" | The idea for that transaction kind; what changed; what drove it (net income, cash, the indirect-view bridge); noncash and tax-accrual cautions; why it matters; whether the books still check |
| Change summary, opening | "How the statements connect" | Double entry with the opening figures |
| Above the statements | "Direct and indirect cash flow" | Both operating totals and net income from the report |
| Checks tab | "Distress or an accounting error?" | Negative cash, negative equity or a loss are named as distress; only a failing check is called an inconsistency |
| Concepts tab | Eleven ideas | Double entry; cash and accrual; recognition; inventory, receivables and payables; capital spending and depreciation; debt; prepayments; equity and dividends; income tax; direct and indirect cash flow; reconciliation and sandbox limits |

The contextual text (`src/lib/learn/accounting.ts`) reads the engine's report, journal entries and the Lab's before/after figures. It posts, replays and totals nothing. A step with no journal entry is withheld rather than explained.

### 13.2 Experiments

`src/lib/accountingLab/experiments.ts` and `src/components/accounting/Experiments.tsx`. Each is a fixed opening position and suggested transactions:

| Experiment | Opening cash | Suggestions | Result with the suggested amounts (tax off) |
|---|---|---|---|
| Profitable but cash-poor | $30,000 | Buy on account 20,000; credit sale 35,000 (cost 20,000); pay supplier 20,000; expense 5,000; collect 10,000 | Net income 10,000; cash 15,000; receivable 25,000 |
| The depreciation effect | $100,000 | Equipment 36,000 (salvage 6,000, 5 years); 12 months' depreciation | Net income −6,000; operating cash 0; cash 64,000 |
| Borrowing isn't revenue | $100,000 | Borrow 50,000 at 8%; accrue a year; pay interest; repay 10,000 | No revenue; net income −4,000; debt 40,000; cash 136,000 |
| Pay now, expense later | $100,000 | Prepay 12,000; use 3 months; use the rest | Net income −3,000 then −12,000; cash 88,000 throughout |
| Where did the profits go? | $100,000 | Stock 20,000; cash sale 40,000; declare 8,000; pay it | Net income 20,000; retained earnings 12,000; cash 112,000 |

A suggestion only fills the ordinary form. Amounts can be changed, steps skipped or other transactions recorded; a payment step suggests whatever is actually owed. Starting an experiment over anything other than the untouched default business asks for confirmation, and is one undo step. There is no progress, completion or score.

### 13.3 Policy notes

- No accounting calculation was added; the engine is unchanged.
- Experiment text is qualitative so it stays true when amounts change; figures shown beside it come from the report.
- Loading the sample business or a scenario still replaces the current business without asking (undoable until reload), as in Phase 5C.

### 13.4 Verification

- `npm run verify:accounting-lab`: 241 assertions (minimum 241). Sections O and P cover all 19 kinds against the step's own journal cash lines and the engine's net income change, noncash wording, distress against inconsistency, all eleven topics, each experiment through fill, form and engine against hand figures, changed and skipped steps, the confirmation rule and closed-by-default markup. Four mutations (the add-back caveat, the quoted cash figure, the confirmation rule, the distress text) each failed it.
- `npm run verify:learn`: the eleven entries are held to the shared content rules (464 assertions, was 409).
- `npm run browser:accounting-lab`: 72 checks. It serves the production build itself, blocks and fails on any request outside that server, and on failure writes a screenshot, the page HTML and the console log to `browser-artifacts/`.
- CI job `browser` in `verify.yml`: pinned `chrome-headless-shell` from the revision `puppeteer-core` was built against (`scripts/browser-install.mjs`, cached), production build, the checks, artifact upload on failure.

### 13.5 Limitations

- Experiments are five fixed starting points; there is no authoring of new ones.
- An open experiment panel is not saved across reload.
- The explanations have not had the finance review in EDUCATIONAL_CONTENT_SPEC §10.
- The browser job covers the Accounting Lab only, in Chrome only.
- Layout at phone width and bundle size are deferred to Phase 7.

---

## 14. Expansion proposals (Phase 5E.1)

Proposals for approval. Phase 5E.2 has since been built (§15); the later phases are not implemented. The proposals do not change any rule above. When a proposed phase is built, its as-built rules are recorded here in a new section, and that is the source of truth.

| Document | Covers |
|---|---|
| [ACCOUNTING_LAB_EXPANSION_SPEC.md](ACCOUNTING_LAB_EXPANSION_SPEC.md) | Vision and pillars, research with sources, architecture assessment, templates, Phase 7 design direction, decisions D1–D19 |
| [ACCOUNTING_LAB_ACCOUNTS_SPEC.md](../finance/ACCOUNTING_LAB_ACCOUNTS_SPEC.md) | Proposed chart of accounts, transaction mechanics, concept classification, line-level cash flow classification |
| [ACCOUNTING_LAB_PERIODS_SPEC.md](../finance/ACCOUNTING_LAB_PERIODS_SPEC.md) | Multi-period architecture, period invariants, persistence migration |
| [ACCOUNTING_LAB_ANALYSIS_SPEC.md](ACCOUNTING_LAB_ANALYSIS_SPEC.md) | Experiment framework and financial analysis |
| [ACCOUNTING_LAB_ROADMAP.md](ACCOUNTING_LAB_ROADMAP.md) | Phases 5E.2 onward, acceptance criteria, verification |

Findings about the current build, recorded in Phase 5E.1 (no code changed):

- The indirect cash flow is derived from balance changes with one role per account (§10.1, `statements.ts`). Disposals, acquisitions and closing entries cannot be classified correctly that way; line-level classification is proposed before disposals (ACCOUNTS_SPEC §3.2).
- The global storage version in `persist.ts` discards every module's data when bumped; Lab migrations must use `LAB_SCHEMA_VERSION` with a permanent v1 reader (PERIODS_SPEC §8). Scenarios with another `schemaVersion` are refused today, so a v2 writer needs the v1 reader in the same release. (Resolved in Phase 5E.2, §15.2.)


---

## 15. Phase 5E.2 as built (persistence v2, line-level cash flows, Tier 1)

This section is the source of truth for what Phase 5E.2 built. Sections 1–13 still hold except where this section changes them; §14 and the five 5E.1 documents remain proposals for later phases.

### 15.1 What was built

| Area | Where | Summary |
|---|---|---|
| Persistence schema 2 | `accountingLab/storage.ts`, `document.ts`, `persist.ts`, `App.tsx` | Separate schema 2 keys, permanent schema 1 reader, pure `migrateV1toV2`, one-time backups, quarantine of unreadable schema 2 data, paused saving instead of overwriting (§15.2) |
| Line-level cash flow classification | `accounting/chart.ts`, `journal.ts`, `statements.ts` | Each cash line and each noncash reconciling line is classified by the journal line that caused it, not by one role per account. Results for everything that existed before are byte-identical (§15.3) |
| Tier 1 accounts | `chart.ts` | Allowance for credit losses (contra-asset), accrued liabilities, deferred revenue, customer deposits, paid-in capital from treasury stock, treasury stock at cost (contra-equity), wages expense, credit loss expense, gain (loss) on disposal of assets. All optional: they appear only when used |
| Tier 1 transactions | `transactions.ts`, `records.ts` | 14 kinds (§15.4), each with records, availability rules and rejection codes; 33 kinds in all |
| Invariants | `statements.ts` | 15 (was 12): allowance bounds, treasury bounds, gain/loss neutrality; the earnings link now also checks the retained earnings arithmetic |
| Forms | `forms.ts`, `TransactionForm.tsx` | 14 new forms in the kind menu's groups (§15.7), each with record choices, suggestions, a change summary and plain effects |
| Opening position | `opening.ts`, `OpeningEditor.tsx` | The Tier 1 balances and records can be entered under a "More accounts" section, closed unless the business already uses them |
| Templates | `accountingLab/templates.ts` | Lantern Books (retail), Ridgeline Consulting (services), Tidepool Software (subscriptions), each with assumptions (§15.6) |
| Replacement confirmation (D15) | `ReplaceConfirm.tsx` | Loading the sample business, a template or a saved scenario over work asks first, as experiments did in 5D |
| Experiments | `experiments.ts` | "Customers who may not pay" (credit losses) and "Cash first, revenue later" (revenue timing), Phase 5D-style prefills; seven experiments in all |
| Educational content | `learn/accounting.ts`, `view.ts` | Concepts entries (15 in all), "Why did it change?" wording for the new accounts, four new Assumptions entries, Records panel sections shown only when used |

### 15.2 Persistence: migration, rollback and cross-version limits

**Keys.** Schema 2 work is written to `spire:accounting.lab.v2` and `spire:accounting.scenarios.v2` as `{ labSchema: 2, data }`. The schema 1 keys (`spire:accounting.lab`, `spire:accounting.scenarios`) are read but never written by this version. The global `SCHEMA_VERSION` in `persist.ts` is unchanged. Each scenario carries `schemaVersion` 1 or 2; schema 1 scenarios are revived by the schema 1 whitelist and migrated.

**Loading the working document.**
1. Schema 2 key present and readable: use it.
2. Schema 2 key present but unreadable: its raw text is copied once to `…lab.v2-unreadable`, the Lab starts from the simple company and says so. If that copy cannot be made (storage full, or an earlier unreadable copy already kept), saving is paused, so the stored data cannot be overwritten; the Lab still works on screen.
3. Otherwise, schema 1 key present: its raw text is copied once to `…lab.v1-backup` (never overwritten), revived by the schema 1 whitelist, passed through `migrateV1toV2`, and written once to the schema 2 key. If the write fails, the schema 1 data is still there and migrates again next time. If the schema 1 data cannot be revived, the Lab starts from the simple company with a notice, and the original stays where it was.
4. Neither: the simple company.

Scenarios follow the same steps with `…scenarios.v1-backup` and `…scenarios.v2-unreadable`; schema 1 scenarios that cannot be revived are counted and reported, and remain in the backup.

**Writes.** Every write is one `setItem`. A failed write (quota, private mode) is reported and leaves the previous stored value as it was; nothing is thrown and nothing on screen is lost.

**`migrateV1toV2` is the identity** (a deep copy). Schema 2 adds optional accounts, kinds and records; a schema 1 document is already a valid schema 2 document. The `mode: 'undated'` field and default policies proposed in PERIODS_SPEC §8.1 rule 3 belong to 5E.3 and 5E.5 and were not added; they will be added by those phases' migrations.

**Rollback.** An older deployment reads only the schema 1 keys, which this version never writes. Opening an older deployment therefore shows the work as it was before the migration; work done since (schema 2 only) is invisible there but not deleted. The older build cannot overwrite schema 2 keys.

**Cross-version limits (disclosed).**
- After a migration, schema 1 writes made later by an older deployment are kept in the schema 1 key but not loaded by this version, because the schema 2 key takes precedence.
- "Clear all data" in Settings removes the schema 2 keys, the backups and the quarantine copies along with the schema 1 keys.
- Corrupted schema 1 data is no longer discarded (PERIODS_SPEC §8.2 said "discarded with a notice"); it is kept and the notice says so.

### 15.3 Line-level cash flow classification

Every journal line touching cash carries its cash flow line, and the indirect method is built from the journal lines rather than from one role per account. Where a noncash line belongs to another activity (the accumulated depreciation removed in a disposal is investing, not operating), the engine tags that line with its activity when it builds the entry from the transaction kind. Tags are checked like every other part of an entry, and they cannot be used to bypass a check (section P of `verify:accounting`): a raw journal entry may not carry a tag (`ACTIVITY_OVERRIDE_NOT_ALLOWED`, state unchanged); only accounts the chart allows may be tagged; a cash line cannot be tagged, because its activity is its cash flow line; accumulated depreciation is investing only beside the removal of the same asset's cost; and a mislabelled disposal is still refused by the cash classification rules. The direct and indirect operating totals must still agree (an invariant).

Equivalence was proven before any Tier 1 code: `scripts/verify/legacy-report.ts` projects every pre-5E.2 report field to a canonical string and hashes it.

| Fingerprint | Covers | Result |
|---|---|---|
| Engine `21c52fcd…dfa2` (end of section G) | 5,596 states: every benchmark, the integrated year and all 300 oracle sequences | Identical before and after |
| Lab `dc2e8ee2…8fc9` (section G of `verify:accounting-lab`) | The v1 corpus: every step of the rich fixture, the simple company, the sample business and the five 5D experiment starts | Identical before and after |

### 15.4 Tier 1 transactions and policy decisions

| Kind | Entry | Cash flow |
|---|---|---|
| Record wages or expenses owed (`accrueExpense`) | Dr wages or operating expense / Cr accrued liabilities | None |
| Pay wages or expenses owed (`payAccrued`) | Dr accrued liabilities / Cr cash | Operating: payments to employees, or to suppliers |
| Pay wages as earned (`payWages`) | Dr wages expense / Cr cash | Operating: payments to employees |
| Receive payment for future service (`receiveAdvance`) | Dr cash / Cr deferred revenue, with a contract record (1–12 months) | Operating: receipts from customers |
| Recognize revenue earned (`recognizeDeferred`) | Dr deferred revenue / Cr revenue, cumulative so the last month clears the contract | None |
| Receive a customer deposit (`receiveDeposit`) | Dr cash / Cr customer deposits | Operating: receipts from customers |
| Deliver goods paid by a deposit (`applyDeposit`) | Dr customer deposits / Cr revenue, and cost of goods if any | None |
| Refund a deposit (`refundDeposit`) | Dr customer deposits / Cr cash | Operating: refunds to customers |
| Estimate credit losses (`estimateCreditLosses`) | Adjusts the allowance to rate × gross receivables: Dr/Cr credit loss expense | None |
| Write off a receivable (`writeOffReceivable`) | Dr allowance / Cr accounts receivable | None |
| Recover a written-off receivable (`recoverReceivable`) | Dr accounts receivable / Cr allowance, then Dr cash / Cr accounts receivable | Operating: receipts from customers |
| Sell or scrap equipment (`disposeAsset`) | Removes cost and accumulated depreciation; cash for proceeds; the difference to gain (loss) on disposal | Investing: proceeds from sale of assets; the gain or loss is a reconciling item in the indirect method |
| Buy back shares (`repurchaseShares`) | Dr treasury stock / Cr cash | Financing: repurchase of shares |
| Reissue treasury shares (`reissueTreasuryShares`) | Dr cash / Cr treasury stock at cost; difference to paid-in capital from treasury stock, then retained earnings | Financing: proceeds from reissuing shares |

**Credit losses (D8, as corrected).**
- Simplified allowance method: one expected-loss rate chosen by the student, applied to gross receivables. An estimate can raise or lower the allowance; a reduction is a legitimate reversal of credit loss expense.
- Four different events are kept apart: an estimate (expense, no cash), a write-off (allowance and receivables both fall; no expense, no cash, no change in net receivables), a recovery (the balance is reinstated, then collected; cash only when paid) and an ordinary collection.
- A write-off cannot exceed the allowance; the form says so. No provision is made automatically.
- A recovery is limited to amounts written off this year (single period) and is recorded only with the cash.
- Sandbox rule: the allowance stays between zero and gross receivables. Nothing clamps it. When a collection or recovery would push it outside, the transaction is refused with the exact amount to release ("Release at least X of the allowance…"); the student can then add an explicit release, posted as a separate entry (Dr allowance / Cr credit loss expense) with its own explanation. ASC 326 allows a negative allowance for expected recoveries; the Lab does not model that, and the Assumptions tab says so.
- Opening allowances are accepted in the opening position and work with estimates, collections and recoveries.
- The direct write-off method appears only as a "for comparison only" note in the credit losses experiment, labelled as not US GAAP. It is not a posting method.

**Deferred revenue and deposits.** Revenue is recognized as the modelled performance obligation is satisfied. The only modelled arrangement transfers service evenly over 1–12 months, so recognition is ratable for that arrangement; the form, the Assumptions tab and the Tidepool template say this is not a rule for every contract. Deferred revenue is a contract liability (a contract exists, payment came first); a customer deposit is a liability for consideration received before a contract exists, applied to a sale or refunded.

**Disposals (D16).** Proceeds, carrying amount, and gain or loss are separate figures in the form summary, the journal and the records. Gains and losses sit inside operating income on their own line (other operating income and expense), never in revenue. Proceeds are investing cash; the gain or loss is reversed in the indirect method. A disposed asset cannot be disposed of, depreciated or chosen again. Zero proceeds (scrapping) and break-even sales are accepted.

**Treasury stock (cost method, one class).** A repurchase records treasury stock at cost. A reissue above cost credits *paid-in capital from treasury stock*, a separate account, not general paid-in capital. A reissue below cost uses that account first, only up to its balance, then retained earnings directly. Common stock and other paid-in capital never absorb a shortfall. The retained earnings statement gained one line, "Less treasury shares reissued below cost (beyond earlier treasury gains)", and the earnings-link invariant now checks closing = opening + net income − dividends − that charge. Treasury transactions never touch revenue, expenses or net income (checked by the gain/loss-neutrality and earnings invariants and by tamper tests). Share counts and retirement are not modelled.

### 15.5 Standards verification

The Codification was not read directly in this phase. Every rule below was checked against reliable secondary sources (Big Four guides quoting the Codification, and FASB staff materials); none is claimed as direct Codification verification.

| Rule | Lab treatment | Kind | Sources |
|---|---|---|---|
| Write-offs reduce the allowance when deemed uncollectible; recoveries are recorded when received and are limited to amounts previously written off; expected recoveries may be included in the allowance (ASC 326-20-35-8) | Write-off against allowance; recovery only with cash, only for this year's write-offs; allowance kept ≥ 0 | GAAP, simplified (the ≥ 0 bound and single period are Lab rules) | [Deloitte roadmap 4.5](https://dart.deloitte.com/USDART/home/codification/assets/32x/asc326-10/roadmap-credit-losses-cecl/chapter-4-measurement-expected-credit-losses/4-5-write-offs-recoveries); [PwC TRG summary](https://viewpoint.pwc.com/dt/us/en/fasb_financial_accou/trg_memo_credit_loss/trg_memo_credit_loss_US/recoveries_11_US.html); [FASB TRG memo 11](https://storage.fasb.org/TRGCL-TRGm11-Recoveries-2018.06.11.pdf) |
| One expected-loss rate on gross receivables | Student-entered rate | Educational simplification (no pools, aging or forecasts) | — |
| Direct write-off is not US GAAP except when immaterial | Comparison note only | Educational; general textbook statement, no Codification paragraph checked | — |
| Consideration received before transfer is a contract liability (ASC 606-10-45-2) | Deferred revenue | GAAP | [Deloitte roadmap 14.2](https://dart.deloitte.com/USDART/home/codification/revenue/asc606-10/roadmap-revenue-recognition/chapter-14-presentation/14-2-contract-liabilities); [PwC 33.3](https://viewpoint.pwc.com/dt/us/en/pwc/accounting_guides/financial_statement_/financial_statement___18_US/Chapter-33--Revenue-and-contract-costs/33-3-Presenting-contract-related-assets-and-liabilities-ASC-606.html) |
| Even transfer over 1–12 months | Ratable recognition for the modelled arrangement only | Educational simplification | — |
| Consideration received before a contract exists is a liability until the criteria are met or it is refunded (ASC 606-10-25-7, 25-8) | Customer deposits | GAAP, simplified | [Deloitte roadmap 4.6](https://dart.deloitte.com/USDART/home/codification/revenue/asc606-10/roadmap-revenue-recognition/chapter-4-step-1-identify-contract/4-6-consideration-received-when-criteria); [KPMG executive summary](https://kpmg.com/kpmg-us/content/dam/kpmg/frv/pdf/2026/handbook-revenue-recognition-executive-summary.pdf) |
| Gain or loss on sale of a long-lived asset is in income from continuing operations, and within operating income when that subtotal is shown (ASC 360-10-45-5) | Separate line inside operating income | GAAP | [Deloitte roadmap 6.3](https://dart.deloitte.com/USDART/home/codification/presentation/asc205-20/roadmap-disposals-long-lived-assets-discontinued-operations/chapter-6-presentation-disclosure-requirements-for/6-3-income-statement-presentation-for) |
| Proceeds from sale of property, plant and equipment are investing (ASC 230-10-45-12); the indirect method removes gains and losses (ASC 230-10-45-28) | Investing line; reconciling item | GAAP | [Deloitte roadmap 6.1](https://dart.deloitte.com/USDART/home/codification/presentation/asc230-10/roadmap-statement-cash-flow/chapter-6-classification-cash-flows/6-1-investing-activities); [Deloitte roadmap ch. 3](https://dart.deloitte.com/USDART/home/codification/presentation/asc230-10/roadmap-statement-cash-flow/chapter-3-format-presentation?combine) |
| Cost method: reissue above cost to paid-in capital from treasury transactions; below cost first against that paid-in capital for the same class, then retained earnings (ASC 505-30) | Separate paid-in capital account; RE charge | GAAP, one class of shares | [PwC guide 9.3](https://viewpoint.pwc.com/dt/us/en/pwc/accounting_guides/financing_transactio/financing_transactio_US/chapter_9_share_repu_US/93_treasury_stock_US.html); [Deloitte roadmap 10.4](https://dart.deloitte.com/USDART/home/codification/liabilities/asc480-10/roadmap-distinguishing-liabilities-from-equity/chapter-10-equity-transactions-disclosures/10-4-repurchases-reissuances-retirements-common) |
| Repurchase and reissue cash is financing | Financing lines | GAAP; not separately checked against a source in this phase | — |
| Accrued wages and expenses | Liability until paid | Basic accrual accounting; no specific topic checked | — |

### 15.6 Templates

Illustrative starting points with round, made-up figures, not benchmarks or typical results; optional, not levels. Each lists its assumptions under the opening position, and each is a tested fixture (opening balances, records and every invariant).

| Template | Opening position | Lends itself to |
|---|---|---|
| Lantern Books (retail) | Cash 40,000; inventory 60,000; shop fittings 30,000 less 12,000 depreciated (72 months left); payables 15,000; bank note 40,000 at 7%; paid-in 50,000; retained earnings 13,000. Assets 118,000 = liabilities 55,000 + equity 63,000 | Buying and selling stock, interest, disposals |
| Ridgeline Consulting (services) | Cash 35,000; receivables 45,000 less a 2,000 allowance; insurance prepaid 6,000 (6 months); computers 12,000 less 4,000 (24 months left); wages owed 8,000; payables 4,000; paid-in 20,000; retained earnings 60,000. Assets 92,000 = liabilities 12,000 + equity 80,000 | Credit, collections, credit losses, wages owed |
| Tidepool Software (subscriptions) | Cash 250,000; receivables 30,000; computers 24,000 less 8,000 (24 months left); deferred revenue 60,000 (annual plans 48,000 over 8 months, a team plan 12,000 over 3 months); wages owed 10,000; paid-in 300,000; retained earnings −74,000. Assets 296,000 = liabilities 70,000 + equity 226,000 | Deferred revenue, recognition, losses funded by equity |

Tax is off in all three. No template uses a future-phase transaction.

### 15.7 Educational experience

- New forms are grouped in the existing kind menu: "Wages and amounts owed", "Customers paying ahead" and "Customers who may not pay" are new groups; disposals join "Equipment" and treasury stock joins "Shareholders". None is a standalone control. The menu now has 33 kinds in 10 groups (32 options in 9 groups when "Advanced" is off).
- Explanations stay closed by default. Every new kind has a change summary, plain effects ("lowers receivables, net of the allowance", "lowers equity, not through profit") and a "Why did it change?" entry that names the noncash ones as noncash.
- The two new experiments are prefills in the 5D style. There is no slider framework and no counterfactual policy variant; the credit losses experiment's comparison note is text only and is labelled "For comparison only".
- Replacement confirmation: only an untouched simple company is replaced without asking (the 5D rule). The dialog names the business, the number of transactions, and that undo does not survive a reload.

### 15.8 Hand derivation used by the browser check (Ridgeline Consulting)

Start: assets 35,000 + (45,000 − 2,000) + 6,000 + (12,000 − 4,000) = 92,000; liabilities 8,000 + 4,000 = 12,000; equity 80,000.

| # | Transaction | Cash | Effect |
|---|---|---|---|
| 1 | Accrue wages 2,000 | 35,000 | Wages owed 10,000; net income −2,000 |
| 2 | Pay wages owed 10,000 | 25,000 | Wages owed 0 |
| 3 | Pay wages 3,000 | 22,000 | Net income −5,000 |
| 4 | Collect 44,000 (refused without a release: net receivables would be 1,000 with a 2,000 allowance); with a 1,000 release | 66,000 | Receivables 1,000, allowance 1,000; credit loss expense −1,000; net income −4,000 |
| 5 | Dispose of computers for 7,000 (carrying 8,000) | 73,000 | Loss 1,000; net income −5,000 |
| 6 | Buy back shares 5,000 | 68,000 | Treasury stock 5,000 |
| 7 | Reissue them for 4,000 | 72,000 | No treasury gains yet, so retained earnings −1,000 directly |
| 8 | Customer deposit 3,000 | 75,000 | Deposits 3,000 |
| 9 | Deliver against it, cost 0 | 75,000 | Revenue 3,000; deposits 0; net income −2,000 |

End: assets 75,000 + (1,000 − 1,000) + 6,000 = 81,000; liabilities 4,000; equity 20,000 + 60,000 − 2,000 − 1,000 = 77,000. Cash flow: operating −2,000 + 1,000 (loss) + 43,000 (net receivables) − 8,000 (accrued) = 34,000 = direct 44,000 + 3,000 − 13,000; investing 7,000; financing −5,000 + 4,000 = −1,000; change 40,000.

### 15.9 Verification

- `verify:accounting`: 476 assertions (minimum 476, was 388). Section G ends with the pre-5E.2 fingerprint. Section P: classification tags cannot move cash between activities or bypass a check. Section Q: 300 seeded sequences × 30 transactions (seed 5202) over every kind including Tier 1, starting from openings with Tier 1 balances; an independent oracle predicts 30 balances, the income statement and equity, the Tier 1 cash lines and every record without building journal entries; 6,043 accepted, 2,056 rejected by a rule, 901 of 901 injected invalid transactions rejected with the state unchanged; all invariants after every accepted step. Section R: hand benchmarks for ACCOUNTS_SPEC §§4.1–4.5 and each D8 case (partial and complete write-offs, partial and repeated recoveries, collections after estimates, opening receivables and allowances, explicit releases, refused write-offs beyond the allowance), disposals (gain, loss, break-even, zero proceeds, repeated disposal refused), treasury reissues above and below cost with and without earlier gains, and tamper checks for the new invariants.
- `verify:accounting-lab`: 307 assertions (minimum 307, was 241). Section G: the v1 corpus fingerprint and 600 seeded corruptions through the schema 2 reader. Section Q: persistence schema 2 and migration (repeated migration, reload, malformed data, older storage formats and envelopes, backups never overwritten, quarantine, paused saving, failing writes, private mode, scenario migration, "Clear all data"), and a migration corpus: 900 seeded corruptions of schema 1 documents stored as real schema 1 payloads, each giving through the storage path the schema 1 reader's document with an identical report (88) or the same refusal with the original kept (812), with the schema 2 reader agreeing on every one. Section R: templates, Tier 1 forms and records, replacement confirmation, the two experiments, Assumptions and Concepts.
- `verify:learn`: 484 assertions (was 464).
- `browser:accounting-lab`: 104 checks (was 72): migration from a real schema 1 key, the unreadable copy set aside, confirmation for samples, templates and scenarios, template assumptions, the Ridgeline sequence above, the records tab, both new experiments.
- Mutation checks, each in the working copy, restored with `git checkout`, each making a suite fail: credit-loss estimate rounded down instead of to nearest; deferred revenue recognized without the cumulative schedule; repeated disposal allowed; deposit application limit removed; write-off limit removed; disposal accumulated depreciation left untagged; disposal proceeds classified as customer receipts; reissue shortfall not limited to treasury gains; accrued record not reduced on payment; retained earnings arithmetic check removed; migration dropping the optional `allowanceRelease` field; backup overwritten on a second migration; unrevivable schema 1 data reported as a fresh start (caught by the migration corpus).

### 15.10 Deviations from the 5E.1 proposals

- **Paid-in capital from treasury stock** is a separate account (ACCOUNTS_SPEC credited reissue gains to paid-in capital generally), so only treasury gains absorb later shortfalls.
- **`migrateV1toV2` is the identity**; PERIODS_SPEC §8.1 rule 3's `mode` and policy defaults wait for the phases that use them.
- **Envelope** is `{ labSchema: 2, data }` under new keys, rather than `{ labSchema: 2, doc }` under the old key, so older deployments cannot overwrite schema 2 work.
- **Write-offs beyond the allowance are refused**, not provisioned automatically.
- **Allowance release** on collections and recoveries is an explicit, separate entry chosen by the student (D8 correction), not proposed in the 5E.1 documents.

### 15.11 Remaining limitations and issues for the hierarchy pass (D14) and Phase 7

- Single period: recoveries of write-offs from earlier years, aging, and allowance roll-forwards across years wait for 5E.5.
- The opening editor is long, and at a 390px width the equipment record row clips its later fields inside the card (no page-level sideways scroll). The form list has nine groups and 32 options. The Records panel grows with every record type. These are recorded for the narrow hierarchy pass before 5E.4 (D14) and Phase 7; no redesign was done here.
- In the browser script, typing a scenario name into the prefilled field appends to the suggested name (a pre-existing 5C behaviour of the test's typing helper, not of the Lab).
- The explanations have still not had the finance review in EDUCATIONAL_CONTENT_SPEC §10.
- Decisions recorded, not implemented: D13 size limits are provisional pending measured performance (the existing 200-transaction limit is unchanged); D14 hierarchy pass before 5E.4; D17 deferred until the acquisition and goodwill phase is approved; D18 approved as a disclosed educational simplification for 5E.5, not full interim tax accounting; D9 to keep counterfactual comparisons distinct from changes to recorded policies (5E.3–5E.4).

---

## 16. Phase 5E.3 as built (measurement policies, single period)

This section is the source of truth for what Phase 5E.3 built. Sections 1–15 still hold except where this section changes them. ACCOUNTS_SPEC §§4.6–4.10 remain the design; §16.4 lists where the build departs from them and why. Phase 5E.4 (the comparison and slider framework) has not started.

### 16.1 What was built

| Area | Where | Summary |
|---|---|---|
| Inventory by units | `accounting/inventory.ts`, `records.ts`, `transactions.ts` | Perpetual cost layers for one inventory item. Purchases and sales may give units; the first purchase by units (or opening layers) puts inventory in units mode, after which the cost of every sale comes from the layers. FIFO, LIFO and moving weighted average |
| Cost flow policy (D9) | `LedgerSettings.inventoryCostFlow`, `LabPanels.tsx` (Assumptions) | One document setting (default FIFO), applied to every sale of the period by replaying the recorded activity. Changing it never edits a transaction; with sales recorded it asks first, and a change that a recorded transaction cannot satisfy is refused |
| Write-downs | `writeDownInventory` | Lower of cost and net realizable value under FIFO and moving average; lower of cost or market under LIFO (ASC 330-10-35-1B, 1C). Never reversed |
| Returns and discounts | `returnSale`; `collectReceivable.discount` | Returns of sales by units at the revenue and cost the units carried, refunded in cash or taken off receivables; prompt-payment discounts on collection. Both go to sales returns and discounts (contra revenue) |
| Depreciation methods | `accounting/depreciation.ts` | Straight line (unchanged), double-declining balance (factor 1 to 4, default 2, with a switch to straight line) and units of production, chosen per asset at purchase |
| Changes of estimate | `changeEstimate` | Remaining life (or units) and salvage, prospectively from the carrying amount (ASC 250-10-45-17). No entry |
| Land | `purchaseLand` | Never depreciated; refused by depreciation, impairment tests and changes of estimate |
| Intangibles | `purchaseIntangible`, `amortize` | Purchased, finite-lived, straight-line amortization with no residual value |
| Impairment | `testImpairment` | Recoverability against undiscounted cash flows, loss to fair value (ASC 360-10-35-17), a new basis depreciated over the remaining life (35-20). A recoverable test is recorded with no entry |
| Accounts | `chart.ts` | Land, intangible assets, accumulated amortization, accumulated impairment, sales returns and discounts, amortization expense, impairment loss. All appear only when used |
| Cash flow lines | `chart.ts` | Purchase of land and purchase of intangibles (investing); "Cash refunded to customers" (renamed from "Deposits refunded to customers", same key and amounts) carries refunds of both deposits and returns |
| Invariants | `statements.ts` | 18 (was 15): inventory conservation, long-lived asset bounds, add-back neutrality (§16.6) |
| Kinds and forms | `forms.ts`, `view.ts`, `TransactionForm.tsx` | 7 new kinds (40 in all); 39 form options in 10 groups (was 32 in 9). Fields follow the business: units only when inventory can be tracked by units, replacement cost and normal profit only under LIFO, units produced only for units-of-production equipment, salvage never for intangibles |
| Records | `LabPanels.tsx` | Inventory layers (named by cost flow), sales by units, write-downs, equipment methods and impairment, land, intangibles, changes of estimate (with the ASC 250 note) and impairment tests. Each appears only once used |
| Opening position | `opening.ts`, `OpeningEditor.tsx` | Optional inventory cost layers, land and intangibles under "More accounts"; with layers, the typed inventory figure is replaced by their total |
| Template | `templates.ts` | Lantern Books now holds its 60,000 of books as 2,500 at 10 and 2,500 at 14 |
| Persistence schema 3 | `document.ts`, `storage.ts` | New keys; schema 1 and 2 readers kept and never written; `migrateV2toV3` (identity); the stored key order preserved on revival; older readers refuse Tier 2 fields instead of dropping them (§16.7) |
| Education | `learn/concepts.ts`, `learn/accounting.ts`, `view.ts` | Concepts: inventory costing, returns, depreciation methods, impairment (19 in all). "Why did it change?" for every new kind, including no-entry results (a recoverable test, a change of estimate, a write-down with no loss) explained as results, not errors. New Assumptions entries (§16.5) |

### 16.2 Inventory mechanics

- **Modes.** A business's inventory is either at a stated cost (Phases 5B–5E.2: the student types the cost of goods sold) or by units. Units mode starts with the first purchase by units or with opening layers. Mixing is refused (`INVENTORY_MODE_MIXED`): a stated-cost purchase or a sale with a stated cost once units are tracked, units when inventory is at a stated cost, and a manual journal line on inventory in units mode (`INVENTORY_RAW_ENTRY`). A sale with no goods (stated cost 0) stays allowed beside units, for services. Nothing converts one mode to the other, so the cost reconciliation never mixes them.
- **Taking cost.** Taking *u* of a layer's *n* units takes round(cost × *u* ÷ *n*), half away from zero, and the rest stays, so a layer emptied of units is emptied of cost and every cent bought is either in a layer or in cost of goods sold. FIFO takes the oldest layers first, LIFO the newest. Moving average keeps one pool; each purchase joins it, opening layers merge into it on first use.
- **Returns** come back as a new layer (newest) at the cost they left at; under moving average they join the pool. Returned cost and revenue are cumulative shares of the sale (round(cost × returned so far ÷ sold) less what was already returned), so returning every unit reverses the sale exactly.
- **Write-downs.** The item is tested as a whole: loss = max(0, cost on hand − units on hand × market), with market = NRV under FIFO and moving average, and = min(NRV, max(replacement cost, NRV − normal profit)) under LIFO. The loss is spread over the layers in proportion to each layer's excess over market (cumulative rounding), so no layer goes below market. It is charged to cost of goods sold. A later, higher value changes nothing (ASC 330-10-35-14). With no loss the step is accepted and recorded with no entry.
- **Cost flow changes** re-measure every recorded sale, return and write-down from the same activity. Units, prices, refunds and every cash flow are unchanged; cost of goods sold, inventory, income and income tax can change. A change is refused when a recorded transaction would no longer be valid, for example LIFO after a write-down entered without the replacement cost and normal profit LIFO needs. Undo restores the previous policy.

### 16.3 Long-lived asset mechanics

- **Schedules.** Each method is a cumulative schedule D(t) from the start of the asset's current schedule; a transaction takes D(t + n) − D(t). Straight line: round(base × months ÷ N). Units of production: round(base × units ÷ U). Declining balance by life-years: in year *i* with carrying amount V at its start, R months left and M = min(12, R) months in it, year *i* = min(max(round(V × factor × M ÷ N), round((V − salvage) × M ÷ R)), V − salvage); months within a year take their cumulative share. The parts add up exactly to the base and never pass it.
- **Restarts.** A change of estimate and an impairment start a new schedule from the carrying amount then, over the remaining life (or units) with the new salvage. Depreciation already recorded is never recalculated: the change itself posts nothing, and the next depreciation uses the new schedule. A declining-balance restart uses rate = factor ÷ remaining life.
- **Impairment.** Carrying amount = cost − accumulated depreciation − accumulated impairment. If the undiscounted cash flows are at least the carrying amount, the asset is recoverable: no loss, the test recorded. Otherwise loss = max(0, carrying − fair value), debited to impairment loss and credited to accumulated impairment; salvage is capped at the new carrying amount. Never a negative loss, never a write-up, never reversed. Disposal removes cost, accumulated depreciation and accumulated impairment together; gain or loss = proceeds − carrying amount.
- **Intangibles** use the same test and restart; amortization is straight line over the remaining months, credited to accumulated amortization. A residual value is refused (`INTANGIBLE_RESIDUAL_ZERO`).
- **Cash.** Depreciation, amortization and impairment move no cash; each is added back on its own line in the indirect method. Land and intangible purchases are investing outflows on their own lines; land bought with a note is disclosed as noncash investing and financing.

### 16.4 Deviations from ACCOUNTS_SPEC §§4.6–4.10

- **Write-downs take per-unit values** (NRV, plus replacement cost and normal profit under LIFO), not a stated amount, so the Lab can apply LCNRV and LCM correctly (ASC 330 distinguishes them).
- **A recoverable impairment test is accepted and recorded with no entry**, not refused: "no impairment required" is a result.
- **Impairment is credited to a separate accumulated impairment account**, not accumulated depreciation, so the records show it apart. Practice varies; the carrying amount is the same either way.
- **Land uses its own purchase-of-land cash line**, not the equipment line.
- **No settings-level default depreciation method.** The method is chosen per asset at purchase (the record-level policy of D9), so changing a default could never silently re-measure existing assets. Changing an asset's method later is not modelled.
- **`returnSale` has an explicit refund**, so partly collected credit sales work: the refund is the cash paid back, and the rest of the returned revenue comes off receivables. A cash sale must be refunded at exactly the returned revenue.
- **The discount is an optional field on `collectReceivable`**, not a separate kind.
- **Returned goods come back as a new layer** at the cost they left at (moving average: into the pool).
- **No per-record cost flow override.** There is one inventory item, so one pool; D9's optional override has nothing to override yet.
- **No periodic variants.** They belong to the 5E.4 comparison experiment (D6).

### 16.5 Standards verification and disclosures

The Codification was not read directly. As the user approved for this phase, rules were checked against reliable secondary sources (Big Four guides that quote the Codification, IFRS Foundation summaries, the statute for the tax rule); none is claimed as direct Codification verification.

| Rule | Lab treatment | Kind | Sources consulted |
|---|---|---|---|
| FIFO and average cost: lower of cost and net realizable value; LIFO and retail: lower of cost or market, market = replacement cost with ceiling NRV and floor NRV − normal profit (ASC 330-10-35-1B, 1C, as amended by ASU 2015-11) | LCNRV for FIFO and moving average; LCM for LIFO | GAAP, one item tested as a whole | [ASU 2015-11 text (PwC Viewpoint)](https://viewpoint.pwc.com/dt/us/en/fasb_financial_accou/asus_fulltext/2015/asu_201511inventory_/asu_201511inventory__US/asu_201511inventory__US.html); [Deloitte Heads Up 2015-26](https://www.iasplus.com/en/publications/us/heads-up/2015/issue-26); [KPMG, inventory: IFRS vs US GAAP](https://kpmg.com/us/en/articles/2026/inventory-accounting-ifrs-accounting-standards-vs-us-gaap.html); [CPA Journal](https://www.cpajournal.com/2018/06/26/net-realizable-value-is-the-new-market/) |
| A write-down creates a new cost basis, not reversed for later recoveries (ASC 330-10-35-14) | Never reversed | GAAP; interim reversals within a year not modelled (single period) | [PwC inventory guide 3.8](https://viewpoint.pwc.com/dt/us/en/pwc/accounting_guides/inventory/Inventory-Guide/3_chapter_LIFO_inv/38_Low_of_cost1.html) |
| IFRS permits FIFO or weighted average, not LIFO (IAS 2.25) | LIFO labelled "US GAAP only, prohibited under IFRS" | Disclosure | [IAS Plus, IAS 2](https://www.iasplus.com/standard/ias02.htm) |
| LIFO conformity: a taxpayer using LIFO for tax must use it in financial reports (IRC §472(c)) | Disclosed beside the cost flow choice; tax is not modelled by method | Disclosure | [26 U.S.C. 472](https://www.govinfo.gov/link/uscode/26/472); [The Tax Adviser](https://www.thetaxadviser.com/issues/2009/mar/mustlifogotomakewayforifrs.html) |
| Changes in estimate are prospective (ASC 250-10-45-17); a change in depreciation method is a change in estimate effected by a change in principle (45-18, 45-19) | Prospective changes of life and salvage; method changes not modelled | GAAP, narrowed | [Deloitte DART, ASC 250-10-45](https://dart.deloitte.com/USDART/home/codification/presentation/asc250-10/deloitte-guidance/250-10-45-other-presentation-deloitte/change-in-accounting-estimate-effected-by); [PwC 30.5](https://viewpoint.pwc.com/dt/us/en/pwc/accounting_guides/financial_statement_/financial_statement___18_US/chapter_30_accountin_US/305_change_in_accoun_US.html) |
| Recoverability against undiscounted cash flows; loss = carrying − fair value; tested at the lowest level of identifiable cash flows (the asset group) when indicators exist (ASC 360-10-35-17, 35-21, 35-23) | Individual asset; the student decides when to test | GAAP mechanics, simplified (no asset groups, no indicator assessment) | [Deloitte roadmap 2.3](https://dart.deloitte.com/USDART/home/codification/presentation/asc205-20/roadmap-disposals-long-lived-assets-discontinued-operations/chapter-2-long-lived-assets-classified/2-3-grouping-long-lived-assets), [2.4](https://dart.deloitte.com/USDART/home/codification/presentation/asc205-20/roadmap-disposals-long-lived-assets-discontinued-operations/chapter-2-long-lived-assets-classified/2-4-testing-long-lived-assets), [2.5](https://dart.deloitte.com/USDART/home/codification/presentation/asc205-20/roadmap-disposals-long-lived-assets-discontinued-operations/chapter-2-long-lived-assets-classified/2-5-measurement-an-impairment-loss) |
| The adjusted carrying amount is the new basis, depreciated over the remaining life; restoration prohibited (ASC 360-10-35-20) | Restart from the new carrying amount; never reversed | GAAP | [Deloitte roadmap 2.6](https://dart.deloitte.com/USDART/home/codification/presentation/asc205-20/roadmap-disposals-long-lived-assets-discontinued-operations/chapter-2-long-lived-assets-classified/2-6-adjusted-carrying-amount-becomes) |
| Finite-lived intangibles amortized over useful life, residual presumed zero, straight line if the pattern cannot be reliably determined; impairment under ASC 360; indefinite-lived not amortized (ASC 350-30-35) | Purchased finite-lived only, straight line, residual zero | GAAP, narrowed | [Deloitte roadmap 4.3](https://dart.deloitte.com/USDART/home/codification/assets/asc350-20/goodwill/chapter-4-subsequent-accounting-for-intangible/4-3-intangible-assets-subject-amortization), [4.4](https://dart.deloitte.com/USDART/home/codification/assets/asc350-20/goodwill/chapter-4-subsequent-accounting-for-intangible/4-4-intangible-assets-not-subject) |
| Sales with a right of return: revenue net of expected returns, a refund liability and a returns asset (ASC 606-10-55-22 to 29) | Not modelled: returns are recorded when they happen, and the absence of an estimate is disclosed | Educational simplification | [PwC revenue guide 8.2](https://viewpoint.pwc.com/dt/us/en/pwc/accounting_guides/revenue_from_contrac/revenue_from_contrac_US/chapter_8_practical__US/82rights_of_return_US.html); [Deloitte roadmap 14.3](https://dart.deloitte.com/USDART/home/codification/revenue/asc606-10/roadmap-revenue-recognition/chapter-14-presentation/14-3-refund-liabilities) |
| Discounts are variable consideration (ASC 606-10-32-5 to 14) | Recorded when taken, not estimated at the sale | Educational simplification | [Deloitte roadmap 6.3](https://dart.deloitte.com/USDART/home/codification/revenue/asc606-10/roadmap-revenue-recognition/chapter-6-step-3-determine-transaction/6-3-variable-consideration) |
| Land is not depreciated | Refused | General accounting principle; checked against textbook statements only, no Big Four or Codification paragraph found | — |
| Internally developed intangibles | Not modelled | No claim made; the expensing rule was not verified | — |

User-supplied citations accepted for the 5E.2 rows marked "not separately checked" in §15.5: ASC 230-10-45-15(a) for financing classification of share repurchases, and ASC 230-10-45-17(b) for operating classification of ordinary employee compensation (wages).

New Assumptions entries: Inventory (one item, perpetual, the three flows, LIFO's IFRS and tax conformity status, no mixing of stated cost and units), Write-downs (LCNRV and LIFO's LCM, one test for the item, never reversed), Returns and discounts (recorded when they happen; no estimated return liability), Depreciation and amortization (methods, prospective changes, land not depreciated, intangibles with no residual value), Impairment (each asset tested on its own, though US GAAP tests groups of assets that generate cash together; the student chooses when to test; never reversed). "What is not modelled" now names indefinite-lived and internally developed intangibles, goodwill, asset groups, held-for-sale assets and periodic inventory.

### 16.6 Invariants added

- **inventory-conservation.** Layers non-negative and consistent; each sale's returned units at most its units; on hand = opening + bought + returned − sold (units), and on hand = opening + bought + returned − sold − written down (cost); no layers or unit sales outside units mode.
- **long-lived-asset-bounds.** Per equipment record: accumulated depreciation and impairment non-negative and carrying amount at least salvage. Per intangible: amortization within cost and months within the schedule. Land cost non-negative.
- **addback-neutrality.** The indirect-method add-backs for amortization and impairment equal the expense and the loss.
- **subledger-reconciliation** (existing) now also ties land, intangibles, accumulated amortization and accumulated impairment to their records.

### 16.7 Persistence

- Keys `spire:accounting.lab.v3` and `spire:accounting.scenarios.v3`, envelope `{ labSchema: 3, data }`. Schema 2 and schema 1 data are read, migrated once (`migrateV2toV3` is the identity), backed up once under their `-backup` keys and never written. Unreadable schema 3 data is set aside under `….v3-unreadable`.
- The schema 1 and 2 readers refuse documents carrying inventory layers, land, intangibles or a cost flow setting, and transactions of the new kinds, rather than dropping fields they cannot know.
- Revival keeps the stored key order, so a revived Tier 2 document serializes byte-identically.

### 16.8 Hand derivation used by the browser check (Lantern Books)

Opening: cash 40,000, books 60,000 (2,500 at 10 = 25,000 and 2,500 at 14 = 35,000), fittings 30,000 less 12,000 (72 months left, no salvage) = 18,000; payables 15,000 and a 40,000 note; equity 63,000. Assets 118,000 = 55,000 + 63,000.

1. Sell 3,000 books for 90,000 cash. FIFO: 25,000 + 500 × 14 = 32,000. Cash 130,000, books 28,000; assets 176,000 = 55,000 + 121,000.
2. 100 returned, refunded 90,000 × 100 ÷ 3,000 = 3,000; cost back round(32,000 × 100 ÷ 3,000) = 1,066.67. Cost of goods 30,933.33, gross profit 90,000 − 3,000 − 30,933.33 = 56,066.67. Assets 127,000 + 29,066.67 + 18,000 = 174,066.67; equity 119,066.67.
3. Change to LIFO: the sale takes 2,500 × 14 + 500 × 10 = 40,000 and the return brings back round(40,000 × 100 ÷ 3,000) = 1,333.33. Books 60,000 − 40,000 + 1,333.33 = 21,333.33; assets 166,333.33; equity 63,000 + 87,000 − 38,666.67 = 111,333.33. Every cash flow is unchanged (90,000 received, 3,000 refunded, closing cash 127,000).
4. Impairment test with undiscounted flows 20,000 ≥ carrying 18,000: recoverable, nothing changes.
5. Test with undiscounted 15,000 and fair value 12,000: loss 6,000. Assets 160,333.33; equity 105,333.33.
6. Twelve months of depreciation on the new basis: 12,000 × 12 ÷ 72 = 2,000. Assets 158,333.33.

### 16.9 Verification

- `verify:accounting`: 609 assertions (minimum 609, was 476).
  - **Section S** runs 300 seeded sequences × 30 transactions (seed 5303); 200 start from a Tier 2 opening position, and a third run under each cost flow. An independent oracle predicts balances, net revenue, income, every cash flow total and Tier 2 line, inventory layers, sales, assets and intangibles. It does this from the approved rules, with its own rounding, layer taking, write-down, declining-balance, restart and impairment arithmetic, without building journal entries. Results: 5,555 accepted, 2,546 rejected by a rule, and 899 of 899 injected invalid transactions rejected with the state unchanged. Raw entries on land, intangibles, amortization and impairment are among the injected cases. Engine and oracle accept and reject at exactly the same steps, and every Tier 2 rejection rule was exercised. All 18 invariants hold after each accepted step, inventory cost is conserved in the records, and replay reproduces each final state.
  - **Section T** holds hand benchmarks for ACCOUNTS_SPEC §§4.6–4.10, each with its derivation:
    - FIFO 1,600 / 600, moving average 1,650 / 550 and LIFO 1,700 / 500, each adding to 2,200 with identical cash (and, with tax on, tax 350 against 325 with identical cash flows).
    - Partial sales rounding: 3.33, 3.34, 3.33.
    - The declining-balance schedule 14,400; 8,640; 5,184; 1,776; 0, in the module and through the engine over partial periods. Also the 1.5× switch to straight line, and a one-year asset stopping at salvage.
    - Units of production: 7,500 (and 3,000 + 4,500).
    - Straight line restarted after a change of estimate (7,500), with prior entries byte-identical. Also units-of-production and declining-balance restarts.
    - Impairment of 8,000 followed by 333.33 and 666.67 a month (cumulative). A recoverable test, a fair value above carrying, a fair value below salvage, a later recovery not reversed, and disposal after impairment.
    - Returns on cash, credit and partly collected sales: duplicate, excessive and over-refunded returns refused, and a full return reversing the sale exactly. A discount, and a collection with no discount posting exactly the old entry.
    - LCNRV under FIFO, LIFO's LCM at all three positions of market, no reversal, and the loss allocated by layer excess.
    - Land refusals (depreciation, impairment, estimate, disposal). Intangible amortization, the residual refusal, and impairment followed by amortization.
    - Mode-mixing refusals, and a deposit applied by units.
    - Tamper checks for each new invariant and for subledger reconciliation of the new records.
  - **Phase 5E.2 regression fingerprint** (`scripts/verify/tier1-fingerprint.ts`): 120 seeded schema 2 sequences from a plain and a Tier 1 opening, with and without tax, giving 2,273 accepted states and 1,327 rejections. Each report is projected onto its 5E.2 shape by removing only the fields 5E.3 added and mapping the renamed refund line back to its old label. The same file run on commit 14d8039 gave the pinned SHA-256, and the 5E.3 engine reproduces it. The pre-5E.2 fingerprint of section G also still matches.
- `verify:accounting-lab`: 342 assertions (minimum 342, was 307).
  - A 19-transaction Tier 2 fixture covers every new kind through the forms. It round-trips through storage and revival, and both older readers refuse it. Coverage checks span all 40 kinds and the schema 2 kind list. Lantern Books gives FIFO, LIFO and moving average cost of goods of 32,000, 40,000 and 36,000, each adding to 60,000 with identical cash.
  - **Section S** covers:
    - Schema 2 to 3 migration of documents and scenarios, with backups and reloads.
    - A schema 2 migration corpus of 900 seeded corruptions of real schema 2 payloads (the Tier 1 fixture and Ridgeline). Through storage, 102 migrate with identical reports and 798 are refused the same way, with the original and a backup kept. The schema 3 reader agrees with the schema 2 reader on every case.
    - Fields shown per business, and the form refusing a units business's sale without units.
    - The cost flow policy: re-measurement with activity and cash unchanged, the LIFO refusal, and income tax changes keeping the flow.
    - Assumptions markup and disclosures, Records sections shown only when used, descriptions, the recoverable-test explanation, the land refusal message, return suggestions and record choices.
- `verify:learn`: 504 assertions (was 484): the four new Concepts entries under the content rules.
- `browser:accounting-lab`: 126 checks (was 104). The schema 2 migration from a real schema 2 key; the v3 keys; Lantern Books by the unit with a return (§16.8); the cost flow change with its confirmation, "Keep FIFO", identical cash flows, undo and redo; two impairment tests and depreciation on the new basis; the Records tab.
- **Mutation checks.** 18 faults, each applied in the working copy and restored with `git checkout`, each made a suite exit non-zero:
  1. FIFO and LIFO taking from the wrong end.
  2. Layer cost rounded down.
  3. LIFO market without its floor.
  4. Inventory written up.
  5. Returned cost not cumulative.
  6. Returns limited by units sold instead of units left.
  7. Declining balance not limited at salvage.
  8. Declining balance never switching to straight line.
  9. A change of estimate restarting from cost.
  10. Recoverability tested against fair value.
  11. A negative impairment loss allowed.
  12. The land depreciation rule removed.
  13. An intangible residual allowed.
  14. The conservation invariant ignoring cost.
  15. The amortization add-back not checked.
  16. The schema 2 reader keeping a cost flow.
  17. A settings change dropping the cost flow.
  18. The form letting a units business sell without units.

  Faults 1–15 failed `verify:accounting`; 16–18 failed `verify:accounting-lab`; 1, 10 and 12 also failed it.

### 16.10 Remaining limitations

- One inventory item, perpetual records only. No periodic system, LIFO reserve, LIFO liquidation analysis, dollar-value LIFO or retail method. Tax is a flat rate on pre-tax income, so LIFO conformity is disclosed, not modelled.
- No estimated returns (refund liability and returns asset) and no discount estimate at the sale. Returned goods are assumed resaleable at their original cost.
- Depreciation is by whole months within one period. Changing an asset's depreciation method later is not modelled.
- Land cannot be sold, impaired or improved in the Lab.
- Intangibles are purchased and finite-lived only. No indefinite-lived intangibles, no goodwill (D17 deferred), no internally developed intangibles.
- Impairment tests one asset at a time, when the student chooses. No asset groups, indicator assessment or held-for-sale classification.
- Changing the cost flow re-measures the whole period: there is no mid-period change. Counterfactual comparisons of policies are 5E.4 (D9).
- The kind menu has 39 options in 10 groups, and the Records panel and opening editor keep growing. The mobile layout issues recorded in §15.11 remain in the redesign backlog. These are inputs to the D14 hierarchy pass, which is still required before 5E.4; no redesign was done here.
- The explanations have still not had the finance review in EDUCATIONAL_CONTENT_SPEC §10.
- Decisions unchanged: D13 provisional, D14 required before 5E.4, D17 deferred. Disclosed limitations of credit losses and storage accepted in 5E.2 still apply.

---

## 17. D14 hierarchy and usability pass (as built)

A narrow information-architecture pass between Phases 5E.3 and 5E.4, as approved in decision D14. It changed layout, labels and one input control; no accounting mechanics, formulas, datasets, colours, typography or animation, and no 5E.4 features. Every transaction kind, tab, statement, check, warning and error is still present.

### 17.1 Reading order

The screen now reads in this order, and each block carries a small label saying what it is:

| Order | Block | Label |
|---|---|---|
| 1 | Header: business name, undo and reset, explore controls; status bar with the equation and checks | "Accounting Lab · the business you are exploring" |
| 2 | Activity picker: ten areas as buttons, then the activities of the chosen area | "What to do" |
| 3 | The selected activity's inputs | (the form) |
| 4 | Effect of the latest activity (the existing change summary) | "Effect of the latest activity" |
| 5 | The three statements, cumulative | "Where the business stands · cumulative statements" |
| 6 | Journal, records, checks, concepts, assumptions, opening position | "Supporting detail" |

On wide screens the activity and history are a sticky left column and the effect, statements and detail the main column. On narrow screens it is one column in the order above, with the history after the effect (it was before the statements and before the effect). The left column is capped to the screen height and scrolls by itself, so a tall form can no longer trap the history below it.

### 17.2 Progressive disclosure of the 40 kinds

The single select of 39 options in 10 groups is replaced by the same ten groups as buttons ("Area", `aria-pressed`, keyboard reachable) and, for the chosen area, a select of just its activities (one to seven). The manual journal entry stays behind Advanced, as an eleventh area. Every kind is reachable in two steps; the form, suggestions, record choices and validation are unchanged. Areas are disabled while editing, as the kind select was.

### 17.3 Primary feedback

The change summary has a stronger border and heading, the label above, and a note that its figures are this activity's change alone while the statements below are the cumulative position. Its wording is unchanged: "up" and "down" with the amount and an arrow, never gain, loss, good or bad. When an earlier step is selected the label names it.

### 17.4 Less competition

- The toolbar is two groups: "Your changes" (undo, redo, reset) and "Explore" (experiments, scenarios).
- The detail tabs sit under "Supporting detail", with a divider between the tabs that show what happened (Journal, Records, Checks) and those that teach or set up (Concepts, Assumptions, Opening position).
- Nothing was removed or collapsed behind a new control; the checks badge, warnings and errors keep their places.

### 17.5 Spacing and the 390px issues

At 600px and below, the opening editor's record rows are two fields across with the remove button on its own line (they had three columns of which the last two were squeezed to under 40px, so later fields were clipped, the known 5E.2 issue); cards use tighter padding; the tabs use the full width. The browser check requires every field in a record row to be at least 120px wide and no sideways page scroll at 390.

### 17.6 Reserved place for 5E.4

The "Explore" group of the toolbar is where Experiments (5D) and Scenarios already live, and is the place the 5E.4 comparison and analysis entry points attach, with their panels opening between the status bar and the activity as the experiments panel does now. No placeholder control was added.

### 17.7 Verification

- `verify:accounting-lab`: 343 assertions (minimum 343, was 342). The rendered-form check now asserts ten areas covering exactly the 39 standard kinds, no manual entry unless Advanced, and only the chosen area's activities in the select; the old assertion ("39 options in 10 optgroups") is kept in a comment.
- `browser:accounting-lab`: 157 checks (was 126), and every earlier check passes unchanged apart from the kind helper (it chooses the area, then the activity) and the explanation selector (`.al-slot-rest`).
  - Discoverability: ten areas, all 39 kinds reached once, each area's activities and form, one pressed area, all 39 kinds chosen in turn, Advanced adds and removes the journal area.
  - Keyboard: Tab, Enter and Space on areas, focus kept, and every form control reachable.
  - A representative transaction records; the effect is labelled, names the cash movement, says the statements are cumulative, and uses no gain or loss wording.
  - Wide-screen order and 390px order: activity, effect, history, then statements and detail.
  - An oversold sale is refused in an alert that says nothing changed, with the statements unchanged.
  - The three statements, the six tabs and each tab's panel; the Explore group holds only Experiments and Scenarios.
  - 1280×800 and 390 widths with the opening editor: no sideways scroll, nothing clipped, record rows at least 120px wide.
- Screenshots were inspected at 1440×900, 1280×800 and 390 wide, before and after.

### 17.8 Remaining usability limitations

- The whole screen is still long: statements, then detail, below the form on narrow screens. The statements are not collapsible, so the first screen at 390 shows the header, status bar and the top of the form.
- The template banner and the opening position editor are still large. The opening editor remains a tab, not a separate view.
- Area names are the 5E.2 and 5E.3 group names; they were not rewritten or reordered by frequency of use.
- The finance review of the explanations (EDUCATIONAL_CONTENT_SPEC §10), the Phase 7 redesign, D13 limits and D17 are unchanged.


---

## 18. D14 corrective pass (as built)

The owner inspected the section 17 interface and found the improvement marginal: headings, borders and category buttons had been added but
the effect of a transaction was still spread over a journal, three long statements and a tabbed details card. This pass changes what is
on screen, not the accounting: no engine, formula, dataset or persistence change, and no 5E.4 feature. Every figure is still read from
the engine's report; the new summaries show the difference between the report after a transaction and the report before it, as the
change columns already did.

### 18.1 What the first screen now holds

| Place | Content |
|---|---|
| Header | Business name; four labelled control groups: Your changes (undo, redo, reset), Business (opening position and templates, assumptions), Explore (experiments, scenarios), Reference (concepts) |
| Left column | The new-transaction form; below it the activity workspace with two tabs, Transactions (the list, edit, move, delete) and Journal (every entry posted so far) |
| Effect card | Left: the selected transaction's **engine-generated journal entry** (debit and credit columns), the cash note, and the plain-language "What this transaction changed" list. Right: **three statement summaries at once** (income statement, balance sheet, cash flow), each with "This activity" (signed, with an arrow) and "Total" (cumulative), each linking to its full statement |
| Statements card | A tab bar (Income statement, Balance sheet, Cash flow) and the one chosen statement in full |
| Supporting card | Two tabs: Records (supporting business information) and Checks and trial balance (accounting verification) |

The journal entry is shown by default. It was behind a closed disclosure. The three summaries are shown from the opening position on
(totals only until a transaction is selected).

### 18.2 Summaries and statements

- Summary lines: income statement (revenue, net income); balance sheet (assets, liabilities, equity); cash flow (operating, investing, financing, change in cash). "This activity" is `changes(before, after)` for the same keys the full statements use; "Total" is the report's own field. No sum is formed in the interface.
- Signs and units are the engine's. An arrow shows direction only; nothing is coloured as good or bad. A liability going up is "up".
- Statements: one statement is mounted at a time under a tab bar that never moves. Opening the balance sheet, or showing every zero line, therefore cannot push the cash flow tab down, and no statement has to be scrolled past to reach another. Arrow keys, Home and End move between the tabs. A summary's "Full statement" link selects the tab and moves focus to it. The cash flow method (indirect or direct) and its explanation are part of the cash flow tab.
- "Show before" and "Show zero lines" apply to whichever statement is open.

### 18.3 The old details card, separated by purpose

| Before (one card, six tabs) | Now |
|---|---|
| Opening position (with templates) | Business setup: a panel opened from the header ("Opening position and templates") |
| Journal | Activity workspace: a tab beside the transaction list. The trial balance moved out with the checks |
| Records | Supporting information: a tab of the supporting card |
| Checks (and the trial balance in the Journal tab) | Accounting verification: the trial balance and the 18 checks together, one tab of the supporting card; the status bar's checks badge opens it |
| Concepts | Reference: a panel opened from the header, independent of any transaction. Contextual explanations ("Why did it change?") stay where they were |
| Assumptions | Model configuration and methodology: a panel opened from the header |

The header panels (opening position, assumptions, concepts) open one at a time in a card between the status bar and the workspace and close with a Close button or the same header button. Experiments and scenarios open as before.

### 18.4 Progressive disclosure

- Closed until asked for, content unchanged: "What debit and credit mean", "How to read these figures" (the two columns), "About the journal", "What the checks mean".
- A field's help text no longer takes a line under every field. It stays in the page as the field's description, and appears beside the field while the field is in use. It floats rather than pushing the form down: an earlier trial that removed it from the layout moved the Record button between pressing and releasing a click and lost the click, so the browser suite now asserts that showing the help does not move the button.
- Material warnings are untouched: transaction warnings, refusals, the income tax accrual note, and failed checks stay visible.
- Removed duplication: the five-figure KPI strip is replaced by the three summaries; the "Where the business stands" heading, the "Supporting detail" kicker and the "Area" label were removed.

### 18.5 Layout coupling

- Lab: the left column, the effect card and the statements card are separate; a tall statement no longer resizes anything beside it.
- MonteVue: the correlation matrix and the frontier sat in grid rows shared with the retirement card and the risk card, and stretched to the tallest card in the row. Opening the retirement simulator ("Adjust") made the correlation card grow from 292px to 744px. Those two charts now keep their own natural height (`align-self: start`, fixed row height in the matrix). A side effect: the frontier card's bottom edge no longer lines up with the risk card's (Phase 7 backlog).
- Other modules were not audited for the same pattern.

### 18.6 Narrow screens

Header buttons are smaller and pack several to a line below 600px; the equation bar uses a smaller size; the journal table scrolls inside the effect card if it must; the verification grid shrinks to the card instead of forcing 300px columns. At 390px the order is form, effect (journal, then summaries), activity workspace, statements, supporting information.

### 18.7 Verification

- `verify:accounting-lab`: 345 assertions (minimum raised from 343). The static-markup checks that assumed all three statements on one screen now render the other two statements directly; the journal-disclosure assertion was replaced (old text kept in a comment) and two assertions added (summaries; closed disclosures).
- `browser:accounting-lab`: 196 checks (157 before this pass). No check was dropped without a replacement; three section 17 checks (the six-tab list, the "Where the business stands" heading, the "Supporting detail" label) were replaced by their equivalents for the new structure, with the old wording in comments. Other existing checks were adapted only where the structure moved (the helper that opens a statement, tab or panel; the transaction-list helper; selectors). New checks cover: the journal entry on screen by default with debits equal to credits and level with the summaries; three summaries in the first screen at 1440x900, with signs; agreement of each summary with its full statement; the cash flow tab not moving while each statement and "show zero lines" expand; the form and effect card not resizing; the header groups and each panel (business setup, model, reference, verification, records); field help in the page but not showing, appearing on focus, and not moving the Record button; the first screen at 1280x800 and the 390px width; undo, redo and persistence through a reload; and MonteVue: the retirement simulator opening grows only its own card, the correlation matrix, frontier, fan chart and risk card keep their sizes.
- Verified that the MonteVue check detects the old behaviour: with the earlier rules reinstated the correlation card went 292px to 744px.
- Screenshots reviewed at 1440x900, 1280x800 and 390px.

### 18.8 Remaining usability limitations

See REMEDIATION_PLAN Phase 7 backlog, "Found in the D14 passes". In short: the page is still long on a phone, wide screens leave the open statement sparse, statements cannot be compared side by side, the template banner and opening editor are large, and the sidebar takes a fifth of a 390px screen.

## 19. Phase 5E.4A: accounting experiments (as built)

Phase 5E.4 was split in two at approval: **5E.4A accounting experiments** (this section) and **5E.4B financial analysis** (ANALYSIS_SPEC §3: metrics, attribution, bridges, evidence prompts), built afterwards and recorded in §20. 5E.4A builds the experiment framework of ANALYSIS_SPEC §2 and six of its experiments. It adds no transaction kind, invariant or engine rule. Storage schema is unchanged (3). Spire teaches through curiosity here too: there is no course, exercise, score or required order, and every experiment is optional.

### 19.1 Where it lives

| Part | File |
|---|---|
| Framework and catalogue (pure, no React, no storage) | `src/lib/accountingLab/experimentFramework.ts` |
| Workspace | `src/components/accounting/ExperimentWorkspace.tsx` (opened by the Explore group's Experiments button, in the place §17.6 reserved) |
| Wiring | `src/modules/AccountingLab.tsx` (Apply is `commit`, saving a branch is `saveScenario`); `src/App.tsx` (workspace choices) |
| Scenario origin | `src/lib/accountingLab/document.ts` (`ScenarioParent`) |

The Phase 5D walk-throughs (§13) are unchanged and sit behind the workspace's "Guided walk-throughs" choice.

### 19.2 Framework rules

- **An experiment is data.** `ExperimentDefinition`: variables (key, label, unit, min, max, step, default, help, primary or not), variants (id, label, standing, kind of change, note), outputs (each reads one field of the engine's report; a ratio states its formula), `build(variant, values)` that returns a candidate `LabDocument`, an explanation, disclosures (formulas, assumptions, definitions), and how it may be applied (`replace`, `settings` or never).
- **The engine is authoritative.** `previewExperiment` builds each variant's document and calls `evaluate`. Every figure on screen is a report field; a difference is the column's figure minus the baseline's. A column the engine refuses is shown as refused with the engine's reason in words (the same `friendlyErrors` the forms use), prefixed with the step that was refused.
- **Validation before evaluation.** `validateValues` refuses a value outside its bounds, off its step, or not a finite number, naming the bound. Such a preview evaluates nothing.
- **Previews never mutate.** The framework never commits, saves or touches storage. It receives the business as `ctx.doc` and only reads it. Candidate documents are new objects.
- **Last valid preview.** When the current assumptions are invalid, or the baseline (or a variant of an experiment with variables) is refused, the last valid preview stays on screen, marked "Last valid preview (for …)" with the values it was computed for, beside the reason the latest ones cannot be shown.
- **Apply only when safe** (`decideApply`). Refused as: not applicable (no apply mode, comparison only, or counterfactual), stale (no preview, or a preview for other values than the controls show, including while a slider is settling), invalid, refused by the engine, or unchanged (a setting already in use). Otherwise one `commit`: one undo step, redo cleared, Undo returns the same object as before.
  - `replace` (the idea experiments): opens the chosen version as the business; if the business holds work, it asks first (the 5D rule and the shared `ReplaceConfirm`).
  - `settings` (your own inventory under another cost flow): `changeSettings` only; the transactions array is the same object.
- **Explicit baseline.** Every preview names its baseline ("Preview: not recorded. Compared with: FIFO."). The student can choose any column as the baseline; the choice is remembered per experiment.
- **Kinds of change, always stated.** Each experiment lists the kinds its columns differ by: *real economic activity* (financing, the branch), *accounting measurement* (cost flows, depreciation methods, the cost flow of your business), *counterfactual comparison* (direct write-off, revenue at receipt), *payment timing* (tax paid now or later).
- **Standing labels on every column:** GAAP, US GAAP only (LIFO), Simplified (no income tax), Comparison only, not GAAP (direct write-off; "All at receipt (incorrect)"), Recorded (your business). Comparison-only and counterfactual variants are never applicable (`isApplicable`), and the workspace does not offer them for Apply.
- **Wording.** Explanations are generated from the previewed figures and avoid judging or advice words (the list in §19.6). A measurement explanation states that cash is unchanged; the policy note says a policy is chosen because it reflects how the business operates and is applied consistently, not to reach a figure.

### 19.3 Catalogue and hand derivations

All figures below are in dollars; each is asserted in `verify:accounting-lab` section T at the default and at two or more other settings.

| Experiment | Activity (identical in every column) | Variables (default) | Variants | Default figures |
|---|---|---|---|---|
| Inventory cost flow | 100 units at $10, 100 at $10 × (1 + change), sell N at $20, all cash | price change −30..30% (20), units sold 10..200 (150), tax 0..40% (25) | FIFO, moving average (GAAP); LIFO (US GAAP only) | COGS 1,600 / 1,650 / 1,700; ending inventory 600 / 550 / 500; tax 350 / 337.50 / 325; operating cash 800 and cash 100,800 in all |
| Depreciation methods | $50,000 machine for cash, 12 months of depreciation | life 3..10 years (5), salvage 0..40% (10), units used 0..50,000 of 100,000 (25,000) | straight line, double-declining, units of production | 9,000 / 20,000 / 11,250; carrying 41,000 / 30,000 / 38,750; no cash |
| Credit losses | credit sale 40,000, collect 30,000, write off W, recover R; opening cash 10,000 | loss rate 0..20% (5), written off 0..10,000 (1,500), recovered 0..5,000 (500) | allowance (GAAP); direct write-off (comparison only) | expense 2,000 against 1,000; net receivables 7,500 against 8,500; net income 38,000 against 39,000; cash 40,500 in both |
| Revenue timing | receive A in advance for S months; M months provided | amount 1,200..60,000 (12,000), months provided 0..12 (3), service period 1..12 (12) | as the service is provided (GAAP); all at receipt (incorrect, comparison only) | revenue 3,000 and contract liability 9,000 against 12,000 and 0; cash 22,000 in both |
| Financing choices | opening 100,000; buy $50,000 equipment (10 years, no salvage) for cash; a 30,000 cash service sale | share financed 0..100% (100), interest rate 0..15% (8) | pay cash; borrow (noncurrent, 12 months of interest paid); issue shares | net income 30,000 / 26,000 / 30,000; cash 80,000 / 126,000 / 130,000; debt to equity 0.3968 when borrowed |
| Tax timing | sale 40,000 cash, operating expense 10,000 | tax rate 0..40% (25), share paid 0..100% (50) | paid in full; partly paid (timing); no income tax (simplified) | tax expense 7,500 in both taxed columns; paid 7,500 against 3,750; operating cash 22,500 against 26,250 (30,000 untaxed) |
| Your inventory, another cost flow | your recorded business | none | FIFO, moving average, LIFO via `changeSettings` | Available only when inventory is tracked by units and something was sold; otherwise says why |
| What if from here | your business up to transaction k | branch point 0..n−1 | recorded; branch | Applies nothing; "Save branch as a scenario" saves it with its origin |
| Compare with a saved scenario | your business and a saved scenario | the scenario | scenario (baseline); your business | Applies nothing; names the shared transactions and the scenario's origin |

Alternative settings asserted include: inventory at −20% (1,400 / 1,350 / 1,300), +7% (moving average rounds to 1,552.50), all 200 sold at 0% tax (2,070 each, no inventory); depreciation at 10 years and no salvage (5,000 / 10,000 / 12,500) and 3 years with 40% salvage (double-declining stops at salvage, 30,000); credit losses at 10% and 3,000 written off (4,000 against 3,000) and at zero (the methods agree); revenue at 9,600 with 5 of 12 months (4,000), at 1,800 over 7 months with 5 provided (1,285.71, rounding to the cent) and fully provided; financing half at 0% (equal net income, D/E 0.1923) and all at 15% (interest 7,500, D/E 0.4082); tax at 40% with nothing paid (payable 12,000, operating cash 30,000 against 18,000) and 35% paid (2,625 paid, 4,875 owed).

### 19.4 Integrity rules as built

- Measurement experiments record the same transactions in every column; a seeded sweep (240 settings, seed 5404) asserts that cost flows and depreciation methods leave cash before tax unchanged, that counterfactual columns leave cash unchanged, and that tax timing moves operating cash by exactly the tax paid. With tax on, a cost flow changes income tax and so the tax paid; the inventory explanation says so and the figure "Operating cash flow before income tax" shows that pre-tax cash is identical.
- Not implemented here, as instructed: deferred tax, multi-period schedules, leases, bonds, tax depreciation, and the periodic inventory variants that ANALYSIS_SPEC §2.5 placed "inside the experiment only" (deferred; perpetual FIFO, moving average and LIFO are shown).
- Applying an idea experiment opens its documented business rather than splicing transactions into the student's own. Every applicable variant of every experiment, entered transaction by transaction through the ordinary form conversions, gives the identical report (asserted).

### 19.5 Persistence

- **Workspace choices:** new key `spire:accounting.experiments` (`ExperimentPrefs`: active experiment, values per experiment, baseline per experiment, compared scenario). Strict revival keeps only well-formed parts: unknown experiments, non-numeric or non-finite values and non-string baselines are dropped, and a stored value outside a variable's bounds is replaced by its default when read. "Clear all data" removes it.
- **Scenario origin:** a saved scenario may carry `parent: { name, step }` (a branch). It is optional in the existing schema 3 envelope; older scenarios have none. A malformed `parent` means the envelope was changed: that scenario is dropped and counted, like other malformed entries. Saving over a branch without a branch removes the origin. `LAB_SCHEMA_VERSION` stays 3; no migration.

### 19.6 Verification

- `verify:accounting-lab`: 417 assertions (minimum 417, was 345). Section T (72): the benchmarks above; the 240-setting sweep; validation (bounds, step, non-numbers, with the bound in words) before any evaluation; engine refusals shown with reasons; stale and invalid previews never applicable; comparison-only variants never applicable; one-commit apply with exact undo and redo; settings apply keeping the same transactions; your cost flow under each flow (1,600 / 1,650 / 1,700, matching the inventory experiment) and a refused LIFO column on a business whose write-down lacks LIFO's inputs; branches (cash 97,800 against 100,800 after #2); scenario origin through storage, malformed origins dropped; workspace choices through storage; a property test of 400 seeded previews, baseline changes and Apply decisions over every experiment against a deep-frozen session (with undo and redo history) and frozen scenarios, asserting nothing changes; explanations: at least two sentences each, quoting the report's figures, none of the words healthy, strong, weak, safe, risky, bankrupt, buy, sell, always, never, better, worse, good, bad, improve, optimal, best, worst; rendered markup (preview label, labelled sliders with value text and exact number fields, secondary assumptions and figures behind disclosures, closed formula disclosures, comparison-only labels); and source separation (the framework calls no `commit` or `saveScenario` and does not touch storage; the workspace records no transaction or scenario itself).
- `browser:accounting-lab`: 220 checks (was 196). New: the workspace opens labelled "Preview: not recorded" with its baseline; the slider by keyboard updates the number field, its value text and the table (+30%: 1,650 / 1,725 / 1,800); the number field (0%: equal columns, "same"); an invalid value (99%) refused with its bounds, the last valid preview kept and labelled with its values, Apply disabled; Reset; choosing LIFO as the baseline moves every difference; no transaction or statement changed by any preview; Apply asks before replacing work, records one step, Undo restores exactly and Redo reapplies; the direct write-off and "All at receipt (incorrect)" labelled and not offered for Apply; tax timing (same expense, 3,750 more operating cash); Cancel and Close record nothing; experiment, values and baseline restored after a reload (100 sold: FIFO 1,000, LIFO 1,200); no sideways scroll at 390px. Adapted only where the structure moved: the 5D walk-throughs are reached through "Guided walk-throughs", and the form-area chip selectors are scoped to `[data-kinds]` because the workspace's chips share the chip style.
- Other suites unchanged and passing: `verify:accounting` 609, `verify:learn` 504, and the rest of `verify:*`; `tsc -b` and the production build pass.
- **Mutation checks** (each applied to the working copy, run, and restored): a preview writing to the business (caught by the frozen-session property test); `decideApply` ignoring staleness; comparison-only variants applicable; the difference sign reversed; the tax share ignored; a settings apply rewriting transactions; the step check skipped; a malformed scenario origin accepted; prefs revival keeping non-finite values (it survived at first, since JSON cannot carry such values; an assertion was added and it is now caught); the Apply button not disabled for an invalid preview (caught by the browser suite).

### 19.7 Limitations

- Typing in a number field previews each keystroke that is a valid value, so typing 99 previews 9 on the way; when 99 is refused the value from before the edit returns (CALCULATION_SPEC §8.1.1). The preview is labelled with the values it is for.
- Cancel closes the workspace without recording anything; it does not restore the slider values (Reset does).
- Experiments are single period. Multi-year depreciation, tax depreciation and deferred tax wait for 5E.5 and later.
- Periodic inventory variants are not shown.
- Applying an idea experiment replaces the business (undoable, asked first) instead of adding its transactions to the student's business.
- No metrics, ratios beyond debt to equity, attribution or bridges: those are 5E.4B (§20).

## 20. Phase 5E.4B: financial analysis (as built)

The second half of Phase 5E.4. It implements ANALYSIS_SPEC §3 for a single period: metrics, transaction attribution, ratio decomposition, bridges, interpretation rules and evidence prompts, plus analysis of experiment columns and saved scenarios. It adds no transaction kind, invariant, engine rule or storage key; `LAB_SCHEMA_VERSION` stays 3. The analysis is read only: it never commits, saves, applies or writes storage. The aim is to help a student see what happened, which recorded transactions contributed, and what further information a responsible reading would need. It offers no health score, rating, recommendation or causal claim.

### 20.1 Where it lives

| Part | File |
|---|---|
| Metrics, attribution, decomposition, bridges, rules, comparisons (pure, no React, no storage) | `src/lib/accountingLab/financialAnalysis.ts` |
| Workspace | `src/components/accounting/AnalysisWorkspace.tsx`, opened by the Explore group's new **Analysis** button (the place §17.6 reserved), in a card like the experiments workspace |
| Wiring | `src/modules/AccountingLab.tsx` (passes the document, its run, saved scenarios, the experiment choices and the transaction selected in the list; nothing is passed back) |

### 20.2 Metrics

- **Adapter.** `labCompanyInput(report)` maps an engine report onto Vantage's `CompanyInput`: debt = notes payable (current + noncurrent); interest expense = the `interestExpense` line; capex = cash spent on equipment, land and intangibles; depreciation and amortization from the indirect method's noncash lines; market fields (price, shares, market cap) are null. **Deviation:** amounts stay in cents, not dollars as ANALYSIS_SPEC §3.1 wrote. Every ratio is unit-free and no money figure is read from Vantage, so a conversion would add rounding for nothing.
- **Reused from Vantage:** the formulas and value states (available, not defined, not meaningful, not available) of `assessProfitability`, `assessLiquidity`, `assessLeverage` and `assessEfficiency`, and their reasons (for example the negative-equity reason). **Not reused:** `health`, `verdict`, guideline bands and Vantage's "meaning" texts, which judge. The Lab metric type has no field for them.
- **Lab overrides.** Interest coverage with debt and no interest recorded is *not defined* with a Lab reason (no interest expense has been recorded, for example a loan at 0% or interest not yet accrued) instead of Vantage's "check the figure".
- **14 ratios** with an explicit numerator and denominator (`RATIOS`): gross, operating and net margin; return on assets and on equity on the balance at this point; current, quick and cash ratio; debt to equity and to assets; interest coverage; free cash flow margin; cash conversion; asset turnover. At every point of the benchmark business Vantage's value equals numerator ÷ denominator exactly (asserted), so a decomposition explains the very ratio shown.
- **Average-balance variants:** return on assets, return on equity and asset turnover over the average of the opening and this point (not meaningful when either equity is zero or negative). **Money measures:** working capital, operating cash flow, free cash flow.
- **Basis on every row:** flow since the opening, flow ÷ balance at this point, flow ÷ average balance, or balance ÷ balance. The single-period note (`PERIOD_NOTE`) says flows run from the opening to the chosen point and are not annualized.
- **Excluded, with reasons** (`EXCLUDED_METRICS`): market multiples (no market price), return on invested capital (needs a tax-rate assumption on operating income), days measures (the Lab has no dates; ANALYSIS_SPEC leaves them to a dated mode), growth and trends (one period), health scores, credit ratings and the Altman Z-score, and industry benchmarks (the businesses are fictional).

### 20.3 Hand derivations (benchmark business)

The simple company (100,000 of shares, cash) with income tax at 25%: #1 borrow 40,000 noncurrent at 10%; #2 equipment 48,000 cash, 4 years, no salvage; #3 inventory 30,000 on account; #4 credit sale 50,000, cost 20,000; #5 collect 35,000; #6 pay supplier 18,000; #7 12 months of depreciation (12,000); #8 12 months of interest accrued (4,000); #9 operating expense 6,000; #10 dividend 3,000 declared; #11 income tax paid 1,000.

| Figure | Value |
|---|---|
| Revenue, gross profit, operating income | 50,000; 30,000; 12,000 |
| Interest, pre-tax income, tax, net income | 4,000; 8,000; 2,000; 6,000 |
| Cash, receivables, inventory, equipment net | 102,000; 15,000; 10,000; 36,000 |
| Assets = liabilities + equity | 163,000 = 60,000 (payables 12,000, interest 4,000, tax 1,000, dividends 3,000, notes 40,000) + 103,000 |
| Current assets, current liabilities, working capital | 127,000; 20,000; 107,000 |
| Operating, investing, financing cash flow | +10,000 (receipts 35,000, suppliers −18,000, expenses −6,000, tax −1,000); −48,000; +40,000 |
| Margins | 60%, 24%, 12% |
| Current, quick, cash ratio | 6.35, 5.85, 5.10 |
| Debt to equity, to assets; coverage | 0.3883, 24.54%, 3.00 |
| ROA, ROE (ending); average variants | 3.681%, 5.825%; 4.563% on 131,500, 5.911% on 101,500 |
| Free cash flow, its margin; cash conversion; turnover | −38,000, −76%; 1.667; 0.3067 (0.3802 on average assets) |

At the opening margins, coverage, cash conversion and the current ratio (no current liabilities) are not defined.

### 20.4 Attribution

- `attribute(run, from, to, read)` returns, for an explicit baseline point `from` and current point `to`, the start and end values and one contribution per recorded transaction in between: the change in the figure from the state before it to the state after it, as the engine reports them. Contributions sum exactly (integer cents) to end − start. `validRange` refuses a baseline after the current point, a point beyond the last transaction, or a non-integer point, in words.
- `FIGURES` lists 21 figures: revenue, gross profit, operating and pre-tax income, net income, interest expense, debt, income tax expense and payable; cash and the three cash flow totals; total assets, liabilities and equity, retained earnings, working capital, receivables, inventory and payables.
- **Engine-generated tax.** Only the engine posts income tax (`system:income-tax`), recalculated after every transaction. For each step the analysis reports the part of the contribution that comes from that recalculation (`taxPart` = ± the change in income tax expense), so "the sale added 22,500 to net income: 30,000 from the transaction, −7,500 from income tax recalculated after it". For figures where tax is mixed with other lines the part is not split, and the screen says the figure can include the tax entry.
- **Benchmark:** net income by step: the sale +22,500 (tax −7,500), depreciation −9,000 (+3,000), interest −3,000 (+1,000), the expense −4,500 (+1,500), the rest zero. Cash by step: +40,000, −48,000, 0, 0, +35,000, −18,000, 0, 0, −6,000, 0, −1,000; the tax entry never moves cash.
- **Identity, not cause.** `identityAt` shows each step's change in assets equals the change in liabilities plus equity. The Drivers view's "Accounting effect, not cause" note says a contribution is the transaction's accounting effect on the figure, not an economic cause or a judgement of the decision.
- On screen (Drivers): the figure and the transaction (starting on the transaction selected in the Lab's list), a headline with start, end and change, the selected transaction's contribution and the cumulative change since the baseline, bars for the eight largest contributions and one bar for the rest, and a closure line ("the contributions add up exactly to the reported change"). Bars show size and direction only; a rise is not coloured as good.

### 20.5 Ratio decomposition

- Numerator first, as ANALYSIS_SPEC §3.4: ΔR = (N₁ − N₀) / D₀ + N₁ (1/D₁ − 1/D₀). The screen shows the original ratio, the numerator effect, the denominator effect, the total and the updated ratio, each with its arithmetic, and which transactions moved the numerator and the denominator. `DECOMPOSITION_NOTE` says the order is numerator first and that the other order gives different terms with the same total.
- **Refused, in words**, when the ratio is not available at either point (with Vantage's reason: zero revenue, negative equity…), when a denominator is zero at either point, or when it changes sign between them.
- Spec example: 100,000/50,000 → 120,000/80,000 splits into +0.40 and −0.90, total −0.50. Benchmark: current ratio after #3 (122,000 / 30,000 = 4.07) to now (6.35): numerator +0.1667, denominator +2.1167, total +2.2833.
- **Order dependence** is also shown as a sequence (`sequentialRatio`): the ratio after each recorded transaction in order; refused if the ratio does not exist at any point of the sequence.

### 20.6 Bridges

All bridges are computed from the engine's statements at the two points and reconcile exactly; `reconciles` is start + Σ rows = end, and each ends on the statement's own figure.

| Bridge | Rows | Benchmark |
|---|---|---|
| Opening to closing cash | changes in each direct operating, investing and financing line | 100,000 → 102,000 |
| Net income to operating cash flow | change in net income, noncash adjustments, working capital lines | 6,000 → 10,000 (+12,000 depreciation, −15,000 receivables, −10,000 inventory, +12,000 payables, +4,000 interest payable, +1,000 tax payable) |
| Opening to closing equity | shares issued, treasury stock (bought and reissued, net of paid-in capital from treasury sales), net income (after the engine's tax), dividends declared, treasury reissuances charged to retained earnings | 100,000 + 6,000 − 3,000 = 103,000; buy back 10,000 then reissue cost 4,000 for 3,000 and cost 2,000 for 3,000: 100,000 → 96,000 with a 1,000 charge to retained earnings |
| Retained earnings | net income, dividends, treasury charges, ending on the retained earnings statement | |
| Working capital | each current account (liabilities with the opposite sign) | 100,000 → 107,000 |
| Net income by transaction | each step's contribution, largest first, with its tax part | +22,500, −9,000, −4,500, −3,000 |

### 20.7 Interpretation

Rules are deterministic and evaluated between the two points (`findings`). Each finding has a title, a priority and parts of four kinds, shown with these labels:

- **What the figures show** (observation): only figures the finding cites (asserted: every amount in an observation is a cited figure or the sum of two).
- **Accounting relationship**: how the figures relate in the accounts ("Receivables increased and absorbed operating cash: …").
- **A possible reading**: hedged, never presented as fact.
- **What the Lab cannot tell you** (the evidence prompts of ANALYSIS_SPEC §3.6): the information a responsible reading would need, which the Lab does not model (collection, demand, prices, terms, later periods).

| Rule | Fires when |
|---|---|
| Cash below zero | closing cash < 0 and every check holds ("not an accounting error") |
| Equity below zero | total equity < 0 |
| Profit without operating cash | net income rose and operating cash flow fell below zero; names the main kind of reconciling item by the rule below, and the two largest working capital absorbers |
| A net loss | net income < 0; names the largest expenses |
| Interest not covered | interest rose and operating income did not cover it ("did not cover", a fact; serviceability is not forecast) |
| Dividends above net income | dividends declared exceed net income; retained earnings fell |
| Financing above operations | financing cash flow > 0, operating cash flow ≠ 0 and financing > operating |
| Receivables rose | net receivables rose (mentions the allowance as the student's estimate when there is one); collection is named as not modelled |
| Inventory rose | inventory rose; whether, when and at what price it will be sold is not modelled |
| Cash ahead of revenue | contract liabilities or deposits rose |
| Tax expense and tax paid differ | income tax expense > 0 and ≠ tax paid (the payable named; the tax called simplified) |
| Noncash expenses | depreciation, amortization, impairment or a disposal loss reduced profit without operating cash; each is explained separately |
| Profit and cash over the period | any activity: net income, the change in cash by activity, and every kind of item between net income and operating cash flow |

**Why operating cash flow differs from net income (Phase 6C.2A.2, audit A-01).** `cashGap` reads the reconciling lines of the engine's indirect cash flow statement and groups them. It computes no accounting.

| Kind | Lines |
|---|---|
| Working capital changes | every working capital line |
| Depreciation and amortization | accumulated depreciation, accumulated amortization |
| Gains and losses on disposals | gain or loss on disposal |
| Other noncash items | impairment |

- The kinds add up exactly to operating cash flow − net income (asserted over the seeded businesses).
- **Main driver rule:** a kind is the main driver only when it is more than half of everything that pushes in the direction of the gap. Exactly half does not count. If no kind qualifies, the text says so and lists them.
- Kinds that push the other way are named as offsets. Items that cancel are reported as cancelling, not as absent.
- "Recorded in a different period from the cash" is said only of working capital. A disposal gain is described as an investing item.
- Audit example: Lantern Books sells its fittings for 40,000 (gain 22,000) and pays 5,000 of costs. Net income 17,000, operating cash −5,000; all of the 22,000 is the gain.
- Source: OpenStax, *Principles of Financial Accounting* 16.3, https://openstax.org/books/principles-financial-accounting/pages/16-3-prepare-the-statement-of-cash-flows-using-the-indirect-method (read 2026-12-25).
- **Limitation:** the half rule is Spire's own convention, not an accounting standard. Credit loss expense is inside the engine's net receivables line, so it counts as working capital.

The Observations view shows the three highest-priority findings, the rest behind "More observations (n)", and "What this analysis does not provide" (the excluded measures). No text uses the banned list (`ANALYSIS_BANNED`: healthy, unhealthy, strong, weak, safe, risky, bankrupt, buy, sell, always, never, better, worse, good, bad, improve, optimal, best, worst, distress, fail, danger, red flag), none treats a higher margin, lower debt or higher return as desirable, and none quotes an industry average or benchmark; asserted over every finding of the seeded businesses and every metric reason. The rules infer nothing about customers, lenders or managers: "receivables increased and absorbed operating cash", never "customers are in financial difficulty".

### 20.8 Experiments and scenarios

- **Experiment columns** (`experimentColumnsComparison`): the baseline and any other column of an experiment that builds alternative columns (the catalogue entries with an apply mode; their comparison-only columns included), using the assumptions and the baseline last chosen in Experiments; the baseline is named. The comparison states its kind of change (`COMPARISON_NOTE`): activity, measurement, counterfactual (labelled "comparison only, not GAAP") or payment timing. Comparison-only columns are previews built by the experiment framework; they are never posted through the ordinary posting methods and the analysis cannot apply them.
- **Saved scenarios** (`scenarioComparison`): your business against a saved scenario, the scenario as the baseline by default; the note names the shared transactions and a branch's origin, says when the two are identical, and calls a difference *measurement* only when the transactions and opening are the same and the settings differ, otherwise *activity*.
- On screen (Compare): metrics side by side with the change (the main nine, "Show all metrics" for the rest) and a decomposition of any ratio between the two columns. Benchmark: FIFO against LIFO in the inventory experiment, gross margin 1,400 ÷ 3,000 against 1,300 ÷ 3,000, all of the −3.33 points from the numerator.

### 20.9 Interface

- One card, one view at a time under a tab bar that does not move: Observations (default), Drivers, Ratios, Bridges, Compare. Tabs are a `tablist` with arrow keys, Home and End. The baseline and current point are two selects above the views (not in Compare), stated in a status line ("Compared with: the opening position. Current: now (after #11).").
- Ratios are grouped (profitability; liquidity and working capital; leverage; cash flow; efficiency), one group at a time; "Explain the change" opens the decomposition under the table. Bridges are one at a time behind chips.
- Evidence (figures behind a finding, the transactions behind a decomposition, the sequence) is behind closed disclosures. No animation, no new library; existing tokens only. At 390px the page does not scroll sideways.

### 20.10 Verification

- `verify:accounting-lab`: 483 assertions (minimum 483, was 417; 493 since Phase 6C.2A.2). Section U (66): every ratio and money measure of §20.3 by hand; display and basis; no rating fields; Vantage's value = numerator ÷ denominator at every point; value states at the opening, with negative equity, a loss, negative cash and a loan without interest; the excluded list; the adapter; attribution by step for net income (with tax parts) and cash; an explicit baseline; invalid ranges; the identity at every step; attribution closure for all 21 figures over 129 seeded ranges of 43 businesses (seed 5406) and the tax part = the change in pre-tax income; the spec example and the benchmark decomposition; every refusal (opening, zero revenue, negative equity, a denominator crossing zero, a denominator at exactly zero); closure over 1,000+ seeded ratio changes; the sequence; each bridge by hand, treasury stock, the reconciles flag, 800+ seeded bridges reconciling and ending on the statements; every rule firing and not firing, priority order, the baseline changing what fires, traceability of every observation amount, the four kinds, banned words and benchmark wording; experiment and scenario comparisons (baseline, kind of change, comparison-only standing, decomposition between columns, shared transactions, origin, identical copies); 300 seeded analyses of every kind over a deep-frozen session (with undo and redo), frozen scenarios and frozen experiment choices, leaving all unchanged; source checks that the analysis never commits, posts, saves, applies or touches storage; the rendered workspace and the Explore button.
- `browser:accounting-lab`: 234 checks (was 220; 236 since Phase 6C.2A.2). New: Analysis opens read only on observations with the baseline named; at most three findings, each starting with an observation, evidence closed; tabs by arrow keys, Home and End with focus; Drivers bars add up to the headline change after a recorded 2,000 expense, and cash re-attributes; ratios with formulas and no ratings; Explain the change on the current ratio (split closes, or refused in words); all six bridges reconcile on the page; Compare for experiment columns and for a saved scenario (or a plain note when none); nothing recorded or changed; no sideways scroll at 390 (observations and drivers); Close analysis. The Explore group checks now expect Experiments, Scenarios, Analysis.
- Other suites unchanged and passing (all thirteen `verify:*`), `tsc -b` and the production build.
- **Mutation checks** (each applied to the working copy, run, and restored; all caught): the denominator effect using N₀; the tax part's sign reversed; the sign-crossing refusal removed; the zero-denominator refusal at the current point removed (caught after a direct assertion was added); "profit without cash" bounds loosened; "financing above operations" without its operating-cash guard (caught after an assertion was added); `reconciles` made constant (caught after an independent closure check was added); the treasury reissuance row dropped; the updated ratio on the old denominator.

### 20.11 Limitations

- Single period: no trends, growth, days measures or annualization; the average-balance variants average two points only.
- Attribution is by recorded order; a transaction's contribution depends on what came before it (for example the tax recalculated after it). Decomposition is numerator first; the other order gives different terms.
- The rules are a fixed list and say nothing about the businesses' circumstances; the "What the Lab cannot tell you" parts name what is missing rather than supply it.
- Compare reads the experiment's last chosen assumptions; it does not let the student change them in the analysis (that is Experiments' job).
- Days measures, a dated mode, multi-period analysis and economics integration are not started (5E.5 and later).
