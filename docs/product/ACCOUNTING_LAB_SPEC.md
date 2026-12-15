# Accounting Lab proposal

**Status:** Phase 2 proposal. **Not implemented.** Scheduled for roadmap Phase 5 (REMEDIATION_PLAN §F), after the existing modules are corrected and the content standard exists.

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

- `src/lib/accounting.ts`: a pure engine. Input: opening balances, a list of transactions, settings. Output: journal, trial balance, three statements, invariant checks. No React.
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

| # | Question | Recommendation |
|---|---|---|
| L1 | Allow negative cash, or block the transaction? | Allow with a warning |
| L2 | Interest on opening or average debt balance? | Opening balance for the first version, stated |
| L3 | Tax benefit on losses? | No, for the first version; disclose |
| L4 | IFRS classification toggle? | Not in the first version |
| L5 | Combine common stock and paid-in capital? | Yes, for the first version |
| L6 | Load a real company's statements from Vantage data (PRODUCT_SPEC P7)? | Later; the first version uses the simple opening position |
| L7 | Inventory costing methods (FIFO, LIFO, weighted average)? | Later; the first version uses the student-entered cost per sale |
| L8 | Multiple periods (closing entries, opening a second year)? | Later |
