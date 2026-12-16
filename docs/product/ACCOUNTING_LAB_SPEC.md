# Accounting Lab proposal

**Status:** Phase 2 proposal, approved. **Phase 5A: the core engine is implemented** (`src/lib/accounting/`, tests `npm run verify:accounting`); the as-built rules are in §10. **Phase 5B: the transaction catalogue (§5) is implemented** with linked asset, loan, prepayment and dividend records, under the approved decisions in §11.2; §11 records what was built and where it amends §§2–9. **Phase 5C: the interactive Lab is implemented** (`src/modules/AccountingLab.tsx`, `src/components/accounting/`, `src/lib/accountingLab/`; tests `npm run verify:accounting-lab`), with the approved C2, C5 and C6 policies recorded as sandbox policies; §12 records what was built. **Phase 5D: optional explanations, optional experiments and browser checks in CI are implemented**; §13 records them. **Phase 5E.1 (proposal, not implemented):** the expansion is specified in separate documents listed in §14; this document stays the record of what is built.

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

Proposals for approval, not implemented. They do not change any rule above. When a proposed phase is built, its as-built rules are recorded here in a new section, and that is the source of truth.

| Document | Covers |
|---|---|
| [ACCOUNTING_LAB_EXPANSION_SPEC.md](ACCOUNTING_LAB_EXPANSION_SPEC.md) | Vision and pillars, research with sources, architecture assessment, templates, Phase 7 design direction, decisions D1–D19 |
| [ACCOUNTING_LAB_ACCOUNTS_SPEC.md](../finance/ACCOUNTING_LAB_ACCOUNTS_SPEC.md) | Proposed chart of accounts, transaction mechanics, concept classification, line-level cash flow classification |
| [ACCOUNTING_LAB_PERIODS_SPEC.md](../finance/ACCOUNTING_LAB_PERIODS_SPEC.md) | Multi-period architecture, period invariants, persistence migration |
| [ACCOUNTING_LAB_ANALYSIS_SPEC.md](ACCOUNTING_LAB_ANALYSIS_SPEC.md) | Experiment framework and financial analysis |
| [ACCOUNTING_LAB_ROADMAP.md](ACCOUNTING_LAB_ROADMAP.md) | Phases 5E.2 onward, acceptance criteria, verification |

Findings about the current build, recorded in Phase 5E.1 (no code changed):

- The indirect cash flow is derived from balance changes with one role per account (§10.1, `statements.ts`). Disposals, acquisitions and closing entries cannot be classified correctly that way; line-level classification is proposed before disposals (ACCOUNTS_SPEC §3.2).
- The global storage version in `persist.ts` discards every module's data when bumped; Lab migrations must use `LAB_SCHEMA_VERSION` with a permanent v1 reader (PERIODS_SPEC §8). Scenarios with another `schemaVersion` are refused today, so a v2 writer needs the v1 reader in the same release.

