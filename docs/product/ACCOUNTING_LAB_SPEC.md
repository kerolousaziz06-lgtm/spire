# Accounting Lab proposal

**Status:** Phase 2 proposal, approved. **Phase 5A: the core engine is implemented** (`src/lib/accounting/`, tests `npm run verify:accounting`); the as-built rules are in §10. The screen, the full transaction catalogue (§5) and the explanations (§6) are not implemented (Phase 5B onwards).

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
| Property, plant and equipment (gross) | Asset | BS |
| Accumulated depreciation | Contra-asset | BS |
| Accounts payable | Liability | BS |
| Interest payable | Liability | BS |
| Income tax payable | Liability | BS |
| Dividends payable | Liability | BS |
| Notes payable (debt) | Liability | BS |
| Common stock and additional paid-in capital | Equity | BS |
| Retained earnings | Equity | BS |
| Revenue | Income | IS |
| Cost of goods sold | Expense | IS |
| Depreciation expense | Expense | IS |
| Insurance (or other operating) expense | Expense | IS |
| Interest expense | Expense | IS |
| Income tax expense | Expense | IS |

Common stock and paid-in capital are combined to keep the first version simple (assumption, disclosed).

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

### 4.4 Other
- No interest earned on cash.
- No currency or inflation effects.
- Equipment has zero salvage value unless the student sets one.
- **Negative cash:** **Open question.** Recommendation: allow it but show a warning ("A negative cash balance would really be an overdraft, a liability"), because blocking a transaction mid-experiment is frustrating.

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
| Inputs | Sale price (default 18,000); cost of the goods sold (default 12,000, cannot exceed inventory on hand without a warning) |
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
| Inputs | Amount collected (default 15,000; cannot exceed receivables without a warning) |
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
| Inputs | Rate (from 5.2, default 6%), debt balance basis (opening or average, **open question**), months (default 12); settlement: accrued (default) or paid in cash |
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
| Inputs | Amount prepaid (default 12,000), coverage months (default 12), months elapsed in the period (default 3) |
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
- **Edge cases:** zero amounts; collecting more than receivables (warning, still balanced); selling more inventory than on hand (warning); negative cash (per the decision in §4.4); tax on with a loss.
- **Browser tests:** adding, editing, reordering and deleting a transaction updates all three statements; reset restores the opening position.

Money is stored in integer cents to make equality exact.

---

## 9. Open questions

| # | Question | Recommendation | Phase 5A |
|---|---|---|---|
| L1 | Allow negative cash, or block the transaction? | Allow with a warning | Implemented as recommended (warning `NEGATIVE_CASH`) |
| L2 | Interest on opening or average debt balance? | Opening balance for the first version, stated | Not reached: interest (§5.9) is Phase 5B |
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

Choices the spec does not make. Phase 5A either avoided them or took the least committal option, as stated.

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
