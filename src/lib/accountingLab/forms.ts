// ============================================================
// forms.ts -- the Accounting Lab's transaction menu and its inputs.
//
// Each engine transaction kind gets a plain-language label, a group, a
// one-line description and a list of fields. A form holds what the
// student typed (money in dollars, rates as decimals, months as whole
// numbers, a record id for a linked transaction); toTransaction() turns
// it into an engine Transaction, converting dollars to integer cents once
// with the engine's own toCents() (half away from zero).
//
// This file only checks that each field has been filled with the right
// kind of value. Whether the transaction is allowed (enough inventory,
// a loan that exists, months left) is the engine's decision alone.
// ============================================================
import {
  ACCOUNTS, CASH_FLOW_LINES, fromCents, toCents,
  type AccountId, type CashFlowLineId, type JournalLine, type Side, type Transaction, type TransactionKind,
} from '../accounting';

export type FieldValue = number | string | null;
export type FormValues = Record<string, FieldValue>;
export type RecordType = 'asset' | 'loan' | 'prepaid' | 'dividend' | 'contract' | 'deposit';
export type FieldKind = 'money' | 'months' | 'years' | 'rate' | 'choice' | 'record';

export interface FieldSpec {
  key: string;
  label: string;
  kind: FieldKind;
  help?: string;
  options?: readonly { value: string; label: string }[];
  record?: RecordType;
  min?: number;
  max?: number;
  /** Shown (and required) only when another field has this value. */
  when?: { key: string; equals: string };
  /** May be left blank; a blank optional field is left out of the transaction. */
  optional?: boolean;
  /** Shown only when the business has this balance (or the field already holds a value). */
  onlyWith?: 'allowance';
}

export interface KindSpec {
  kind: TransactionKind;
  label: string;
  group: string;
  /** What the transaction does, in plain words, before any debit or credit. */
  summary: string;
  fields: FieldSpec[];
  defaults: FormValues;
  /** The record a linked transaction acts on. */
  needs?: RecordType;
  advanced?: boolean;
}

export const RECORD_NOUN: Record<RecordType, string> = {
  asset: 'equipment', loan: 'loan', prepaid: 'prepayment', dividend: 'declared dividend', contract: 'advance payment', deposit: 'customer deposit',
};

const natures = [{ value: 'wages', label: 'Wages' }, { value: 'other', label: 'Another expense (utilities, repairs…)' }] as const;
const allowanceRelease = (help: string, onlyWith?: 'allowance'): FieldSpec => ({ key: 'allowanceRelease', label: 'Allowance to release (optional)', kind: 'money', optional: true, help, ...(onlyWith ? { onlyWith } : {}) });

const debtClass = [
  { value: 'noncurrent', label: 'Noncurrent (due after a year)' },
  { value: 'current', label: 'Current (due within a year)' },
] as const;

export const KIND_SPECS: readonly KindSpec[] = [
  // ---- funding and debt
  { kind: 'issueEquity', group: 'Funding and debt', label: 'Raise money from shareholders', summary: 'Shareholders pay cash for new shares.',
    fields: [{ key: 'amount', label: 'Cash raised', kind: 'money' }], defaults: { amount: 50000 } },
  { kind: 'borrow', group: 'Funding and debt', label: 'Borrow from a lender', summary: 'A lender pays cash now; the business owes it back.',
    fields: [
      { key: 'amount', label: 'Amount borrowed', kind: 'money' },
      { key: 'classification', label: 'When it is due', kind: 'choice', options: debtClass, help: 'You say when it falls due; the Lab has no maturity dates.' },
      { key: 'annualRate', label: 'Annual interest rate', kind: 'rate' },
    ], defaults: { amount: 50000, classification: 'noncurrent', annualRate: 0.08 } },
  { kind: 'accrueInterest', group: 'Funding and debt', label: 'Record interest on a loan', summary: 'Interest for the months that have passed becomes an expense, owed or paid.', needs: 'loan',
    fields: [
      { key: 'loanId', label: 'Loan', kind: 'record', record: 'loan' },
      { key: 'principal', label: 'Interest-bearing principal', kind: 'money', help: 'The amount you assume was owed for every one of these months.' },
      { key: 'months', label: 'Months of interest', kind: 'months', min: 0, max: 12 },
      { key: 'settlement', label: 'Paid now?', kind: 'choice', options: [{ value: 'accrued', label: 'No, owe it (interest payable)' }, { value: 'paid', label: 'Yes, pay it in cash now' }] },
    ], defaults: { loanId: null, principal: null, months: 3, settlement: 'accrued' } },
  { kind: 'payInterest', group: 'Funding and debt', label: 'Pay interest owed', summary: 'Cash settles interest already recorded as owed.', needs: 'loan',
    fields: [{ key: 'loanId', label: 'Loan', kind: 'record', record: 'loan' }, { key: 'amount', label: 'Interest paid', kind: 'money' }], defaults: { loanId: null, amount: null } },
  { kind: 'reclassifyDebt', group: 'Funding and debt', label: 'Move loan principal to current', summary: 'Principal that now falls due within a year moves to current liabilities. No cash moves.', needs: 'loan',
    fields: [{ key: 'loanId', label: 'Loan', kind: 'record', record: 'loan' }, { key: 'amount', label: 'Principal now due within a year', kind: 'money' }], defaults: { loanId: null, amount: null } },
  { kind: 'repayDebt', group: 'Funding and debt', label: 'Repay loan principal', summary: 'Cash pays back part of what was borrowed. Not an expense.', needs: 'loan',
    fields: [
      { key: 'loanId', label: 'Loan', kind: 'record', record: 'loan' },
      { key: 'portion', label: 'Which part', kind: 'choice', options: [{ value: 'current', label: 'Current portion' }, { value: 'noncurrent', label: 'Noncurrent portion' }] },
      { key: 'amount', label: 'Principal repaid', kind: 'money' },
    ], defaults: { loanId: null, portion: 'current', amount: null } },

  // ---- buying and selling
  { kind: 'purchaseInventory', group: 'Buying and selling', label: 'Buy inventory', summary: 'Goods to sell arrive, paid in cash or owed to the supplier.',
    fields: [
      { key: 'cost', label: 'Cost of the goods', kind: 'money' },
      { key: 'payment', label: 'Payment', kind: 'choice', options: [{ value: 'account', label: 'On account (pay the supplier later)' }, { value: 'cash', label: 'Cash now' }] },
    ], defaults: { cost: 20000, payment: 'account' } },
  { kind: 'sale', group: 'Buying and selling', label: 'Sell goods', summary: 'Customers buy goods; their cost leaves inventory.',
    fields: [
      { key: 'price', label: 'Selling price', kind: 'money' },
      { key: 'costOfGoods', label: 'Cost of the goods sold', kind: 'money', help: 'What those goods cost when bought (taken out of inventory).' },
      { key: 'payment', label: 'Payment', kind: 'choice', options: [{ value: 'credit', label: 'On credit (customer pays later)' }, { value: 'cash', label: 'Cash now' }] },
    ], defaults: { price: 15000, costOfGoods: 9000, payment: 'credit' } },
  { kind: 'collectReceivable', group: 'Buying and selling', label: 'Collect from customers', summary: 'Customers pay what they owe for earlier credit sales.',
    fields: [{ key: 'amount', label: 'Cash collected', kind: 'money' },
      allowanceRelease('Needed only if the allowance for credit losses would be larger than what customers still owe after this collection. Releasing it is a re-estimate: it reduces credit loss expense, as its own journal entry.', 'allowance')],
    defaults: { amount: 10000, allowanceRelease: null } },
  { kind: 'paySupplier', group: 'Buying and selling', label: 'Pay suppliers', summary: 'Cash settles amounts owed to suppliers.',
    fields: [{ key: 'amount', label: 'Cash paid', kind: 'money' }], defaults: { amount: 10000 } },
  { kind: 'payOperatingExpense', group: 'Buying and selling', label: 'Pay an operating expense', summary: 'Cash pays a cost of running the business this period, such as rent or insurance used.',
    fields: [{ key: 'amount', label: 'Expense paid', kind: 'money' }], defaults: { amount: 5000 } },

  // ---- employees and accrued expenses (Phase 5E.2)
  { kind: 'payWages', group: 'Wages and amounts owed', label: 'Pay wages', summary: 'Employees are paid in cash for work done this period.',
    fields: [{ key: 'amount', label: 'Wages paid', kind: 'money' }], defaults: { amount: 8000 } },
  { kind: 'accrueExpense', group: 'Wages and amounts owed', label: 'Record wages or expenses owed', summary: 'Work done or a cost incurred this period, not yet paid: an expense now and a liability until paid. No cash moves.',
    fields: [{ key: 'nature', label: 'What is owed', kind: 'choice', options: natures }, { key: 'amount', label: 'Amount owed', kind: 'money' }],
    defaults: { nature: 'wages', amount: 8000 } },
  { kind: 'payAccrued', group: 'Wages and amounts owed', label: 'Pay wages or expenses owed', summary: 'Cash settles an amount recorded as owed. Not an expense again: it was recorded when incurred.',
    fields: [{ key: 'nature', label: 'What is paid', kind: 'choice', options: natures }, { key: 'amount', label: 'Cash paid', kind: 'money' }],
    defaults: { nature: 'wages', amount: null } },

  // ---- equipment
  { kind: 'purchaseEquipment', group: 'Equipment', label: 'Buy equipment', summary: 'A long-lived asset is bought for cash or with a loan from the seller.',
    fields: [
      { key: 'cost', label: 'Cost', kind: 'money' },
      { key: 'salvage', label: 'Expected value at the end of its life', kind: 'money' },
      { key: 'usefulLifeYears', label: 'Useful life (years)', kind: 'years', min: 1, max: 100 },
      { key: 'payment', label: 'Payment', kind: 'choice', options: [{ value: 'cash', label: 'Cash now' }, { value: 'credit', label: 'With a loan (note payable)' }] },
      { key: 'loanClassification', label: 'When the loan is due', kind: 'choice', options: debtClass, when: { key: 'payment', equals: 'credit' } },
      { key: 'loanRate', label: 'Loan interest rate', kind: 'rate', when: { key: 'payment', equals: 'credit' } },
    ], defaults: { cost: 36000, salvage: 0, usefulLifeYears: 5, payment: 'cash', loanClassification: 'noncurrent', loanRate: 0.08 } },
  { kind: 'depreciate', group: 'Equipment', label: 'Record depreciation', summary: 'Part of a piece of equipment’s cost becomes an expense for the months it was used. No cash moves.', needs: 'asset',
    fields: [{ key: 'assetId', label: 'Equipment', kind: 'record', record: 'asset' }, { key: 'months', label: 'Months of use', kind: 'months', min: 0, max: 12 }],
    defaults: { assetId: null, months: 12 } },
  { kind: 'disposeAsset', group: 'Equipment', label: 'Sell or scrap equipment', summary: 'Equipment leaves the business. Gain or loss = proceeds − carrying amount (cost − accumulated depreciation). The proceeds are investing cash.', needs: 'asset',
    fields: [
      { key: 'assetId', label: 'Equipment', kind: 'record', record: 'asset' },
      { key: 'proceeds', label: 'Cash received for it', kind: 'money', help: 'Enter 0 if it is scrapped. Record depreciation up to the sale first: the Lab uses the carrying amount as recorded.' },
    ], defaults: { assetId: null, proceeds: 0 } },

  // ---- prepaid expenses
  { kind: 'prepayExpense', group: 'Prepaid expenses', label: 'Pay an expense in advance', summary: 'Cash pays for months not yet used, such as a year of insurance. It is an asset until used.',
    fields: [{ key: 'amount', label: 'Cash paid', kind: 'money' }, { key: 'coverageMonths', label: 'Months it covers', kind: 'months', min: 1, max: 12 }],
    defaults: { amount: 12000, coverageMonths: 12 } },
  { kind: 'recognizePrepaid', group: 'Prepaid expenses', label: 'Use up a prepaid expense', summary: 'Months that have passed move from the prepaid asset to expense. No cash moves.', needs: 'prepaid',
    fields: [{ key: 'prepaidId', label: 'Prepayment', kind: 'record', record: 'prepaid' }, { key: 'months', label: 'Months used', kind: 'months', min: 0, max: 12 }],
    defaults: { prepaidId: null, months: 3 } },

  // ---- customers paying in advance (Phase 5E.2)
  { kind: 'receiveAdvance', group: 'Customers paying ahead', label: 'Receive payment for future service', summary: 'A customer pays now for service you will provide evenly over the coming months. Until then you owe the service: deferred revenue, a contract liability.',
    fields: [
      { key: 'amount', label: 'Cash received', kind: 'money' },
      { key: 'coverageMonths', label: 'Months of service', kind: 'months', min: 1, max: 12, help: 'The arrangement modelled here transfers the service evenly over these months, so revenue is recognised month by month. That follows from this arrangement; it is not a rule for every contract.' },
    ], defaults: { amount: 12000, coverageMonths: 12 } },
  { kind: 'recognizeDeferred', group: 'Customers paying ahead', label: 'Provide service paid for in advance', summary: 'Months of service provided turn deferred revenue into revenue. No cash moves.', needs: 'contract',
    fields: [{ key: 'contractId', label: 'Advance payment', kind: 'record', record: 'contract' }, { key: 'months', label: 'Months of service provided', kind: 'months', min: 0, max: 12 }],
    defaults: { contractId: null, months: 3 } },
  { kind: 'receiveDeposit', group: 'Customers paying ahead', label: 'Receive a customer deposit', summary: 'A customer pays before any contract exists, for example to hold an order. A liability, not revenue, until it is applied to a sale or refunded.',
    fields: [{ key: 'amount', label: 'Deposit received', kind: 'money' }], defaults: { amount: 5000 } },
  { kind: 'applyDeposit', group: 'Customers paying ahead', label: 'Deliver goods paid by a deposit', summary: 'Goods are delivered and the deposit pays for them: revenue now, no cash now. Their cost leaves inventory.', needs: 'deposit',
    fields: [
      { key: 'depositId', label: 'Deposit', kind: 'record', record: 'deposit' },
      { key: 'amount', label: 'Part of the deposit used', kind: 'money' },
      { key: 'costOfGoods', label: 'Cost of the goods delivered', kind: 'money' },
    ], defaults: { depositId: null, amount: null, costOfGoods: 0 } },
  { kind: 'refundDeposit', group: 'Customers paying ahead', label: 'Refund a customer deposit', summary: 'Cash returns an unused deposit. No revenue and no expense.', needs: 'deposit',
    fields: [{ key: 'depositId', label: 'Deposit', kind: 'record', record: 'deposit' }, { key: 'amount', label: 'Cash refunded', kind: 'money' }],
    defaults: { depositId: null, amount: null } },

  // ---- credit losses (Phase 5E.2)
  { kind: 'estimateCreditLosses', group: 'Customers who may not pay', label: 'Estimate credit losses', summary: 'Set the allowance for receivables you expect not to collect: your expected loss rate × gross receivables. The change is credit loss expense, or a reversal of it. No cash moves.',
    fields: [{ key: 'expectedLossRate', label: 'Expected loss rate', kind: 'rate', help: 'Simplified: one rate for all receivables, chosen by you. US GAAP (the CECL model) uses the company’s own estimate, usually by groups of similar receivables.' }],
    defaults: { expectedLossRate: 0.05 } },
  { kind: 'writeOffReceivable', group: 'Customers who may not pay', label: 'Write off a receivable', summary: 'A customer balance judged uncollectible is removed against the allowance. No expense now (it was estimated earlier) and no cash.',
    fields: [{ key: 'amount', label: 'Amount written off', kind: 'money' }], defaults: { amount: null } },
  { kind: 'recoverReceivable', group: 'Customers who may not pay', label: 'Collect an amount written off', summary: 'A customer pays an amount written off earlier this year. Recorded when the cash arrives: the receivable is reinstated, then collected.',
    fields: [{ key: 'amount', label: 'Cash received', kind: 'money' },
      allowanceRelease('Needed only if, after the recovery, the allowance would be larger than what customers still owe. Releasing it is a re-estimate that reduces credit loss expense.')],
    defaults: { amount: null, allowanceRelease: null } },

  // ---- shareholders
  { kind: 'dividend', group: 'Shareholders', label: 'Declare a dividend', summary: 'Part of retained earnings is given to shareholders. Not an expense.',
    fields: [
      { key: 'amount', label: 'Dividend', kind: 'money' },
      { key: 'settlement', label: 'Paid now?', kind: 'choice', options: [{ value: 'declared', label: 'No, declare it now and pay later' }, { value: 'paid', label: 'Yes, declare and pay in cash now' }] },
    ], defaults: { amount: 5000, settlement: 'declared' } },
  { kind: 'payDividend', group: 'Shareholders', label: 'Pay a declared dividend', summary: 'Cash settles a dividend declared earlier.', needs: 'dividend',
    fields: [{ key: 'declarationId', label: 'Declaration', kind: 'record', record: 'dividend' }, { key: 'amount', label: 'Cash paid', kind: 'money' }],
    defaults: { declarationId: null, amount: null } },
  { kind: 'repurchaseShares', group: 'Shareholders', label: 'Buy back shares', summary: 'The company pays cash for its own shares. They become treasury stock, a reduction of equity: not an asset, not an expense.',
    fields: [{ key: 'amount', label: 'Cash paid', kind: 'money' }], defaults: { amount: 10000 } },
  { kind: 'reissueTreasuryShares', group: 'Shareholders', label: 'Reissue treasury shares', summary: 'Treasury shares are sold again. Never income: above cost, the excess is paid-in capital; below cost, the shortfall reduces paid-in capital from earlier treasury sales, then retained earnings.',
    fields: [
      { key: 'cost', label: 'What the company paid for these shares', kind: 'money' },
      { key: 'proceeds', label: 'Cash received now', kind: 'money' },
    ], defaults: { cost: null, proceeds: null } },

  // ---- tax
  { kind: 'payIncomeTax', group: 'Income tax', label: 'Pay income tax', summary: 'Cash settles income tax already owed. Tax itself is accrued automatically when tax is on.',
    fields: [{ key: 'amount', label: 'Tax paid', kind: 'money' }], defaults: { amount: null } },

  // ---- advanced
  { kind: 'journal', group: 'Advanced', label: 'Manual journal entry', summary: 'Write the debits and credits yourself, on a limited set of accounts.', fields: [], defaults: {}, advanced: true },
];

export const KIND_GROUPS: readonly string[] = [...new Set(KIND_SPECS.map((k) => k.group))];

export function kindSpec(kind: TransactionKind): KindSpec {
  const s = KIND_SPECS.find((k) => k.kind === kind);
  if (!s) throw new Error(`No form for ${kind}`);
  return s;
}

export const isShown = (f: FieldSpec, v: FormValues) => !f.when || v[f.when.key] === f.when.equals;

export interface FieldError { field: string; message: string }
export type Converted = { ok: true; tx: Transaction } | { ok: false; errors: FieldError[] };

/** Form values to an engine transaction. Checks only that each shown field holds a usable value. */
export function toTransaction(kind: TransactionKind, values: FormValues, id: string): Converted {
  const spec = kindSpec(kind);
  const errors: FieldError[] = [];
  const out: Record<string, unknown> = { id, kind };
  for (const f of spec.fields) {
    if (!isShown(f, values)) continue;
    const v = values[f.key];
    switch (f.kind) {
      case 'money': {
        if (f.optional && (v === null || v === '')) break;
        const c = typeof v === 'number' ? toCents(v) : null;
        if (c === null) errors.push({ field: f.key, message: `Enter ${f.label.toLowerCase()}.` });
        else if (c < 0) errors.push({ field: f.key, message: `${f.label} cannot be negative.` });
        else out[f.key] = c;
        break;
      }
      case 'months': case 'years': {
        const lo = f.min ?? 0, hi = f.max ?? 12;
        if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) errors.push({ field: f.key, message: `${f.label}: a whole number from ${lo} to ${hi}.` });
        else out[f.key] = v;
        break;
      }
      case 'rate':
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) errors.push({ field: f.key, message: `${f.label}: between 0% and 100%.` });
        else out[f.key] = v;
        break;
      case 'choice':
        if (typeof v !== 'string' || !f.options?.some((o) => o.value === v)) errors.push({ field: f.key, message: `Choose ${f.label.toLowerCase()}.` });
        else out[f.key] = v;
        break;
      case 'record':
        if (typeof v !== 'string' || v === '') errors.push({ field: f.key, message: `Choose the ${RECORD_NOUN[f.record as RecordType]}.` });
        else out[f.key] = v;
        break;
    }
  }
  if (errors.length) return { ok: false, errors };
  if (kind === 'purchaseEquipment') {
    const { loanClassification, loanRate, ...rest } = out;
    return { ok: true, tx: (rest.payment === 'credit' ? { ...rest, loan: { classification: loanClassification, annualRate: loanRate } } : rest) as unknown as Transaction };
  }
  return { ok: true, tx: out as unknown as Transaction };
}

/** An engine transaction back to form values, for editing it. */
export function fromTransaction(tx: Transaction): FormValues {
  const spec = kindSpec(tx.kind);
  const values: FormValues = { ...spec.defaults };
  const t = tx as unknown as Record<string, unknown>;
  for (const f of spec.fields) {
    const v = t[f.key];
    if (f.kind === 'money' && typeof v === 'number') values[f.key] = fromCents(v);
    else if (typeof v === 'number' || typeof v === 'string') values[f.key] = v;
  }
  if (tx.kind === 'purchaseEquipment' && tx.payment === 'credit') {
    values.loanClassification = tx.loan.classification;
    values.loanRate = tx.loan.annualRate;
  }
  return values;
}

// ---- manual journal entries (advanced) ---------------------------------------------------------

export interface ManualLine {
  account: AccountId | '';
  side: Side;
  /** Dollars as typed. */
  amount: number | null;
  cashFlow: CashFlowLineId | '';
}

/** The accounts a manual entry may use (the engine enforces the same list). */
export const MANUAL_ACCOUNTS = ACCOUNTS.filter((a) => a.raw);

/** Cash flow lines that move cash in the direction a cash line on `side` does. */
// 5E.2: the Tier 1 lines (optional) are left out: each is matched only by accounts a manual entry cannot use.
export const cashFlowOptions = (side: Side) => CASH_FLOW_LINES.filter((l) => !l.optional && l.direction === (side === 'debit' ? 'inflow' : 'outflow'));

export const blankManualLines = (): ManualLine[] => [
  { account: '', side: 'debit', amount: null, cashFlow: '' },
  { account: '', side: 'credit', amount: null, cashFlow: '' },
];

export function manualToTransaction(id: string, memo: string, lines: ManualLine[]): Converted {
  const errors: FieldError[] = [];
  const out: JournalLine[] = [];
  lines.forEach((l, i) => {
    const n = i + 1;
    if (!l.account) { errors.push({ field: `line${i}`, message: `Line ${n}: choose an account.` }); return; }
    const c = typeof l.amount === 'number' ? toCents(l.amount) : null;
    if (c === null || c <= 0) { errors.push({ field: `line${i}`, message: `Line ${n}: enter an amount above zero.` }); return; }
    const line: JournalLine = { account: l.account, side: l.side, amount: c };
    if (l.account === 'cash') {
      if (!l.cashFlow) { errors.push({ field: `line${i}`, message: `Line ${n}: a cash line must say which cash flow it is.` }); return; }
      line.cashFlow = l.cashFlow;
    }
    out.push(line);
  });
  if (lines.length < 2) errors.push({ field: 'lines', message: 'A journal entry needs at least two lines.' });
  if (errors.length) return { ok: false, errors };
  return { ok: true, tx: { id, kind: 'journal', memo: memo.trim() || 'Manual journal entry', lines: out } };
}

export function manualFromTransaction(tx: Extract<Transaction, { kind: 'journal' }>): { memo: string; lines: ManualLine[] } {
  return {
    memo: tx.memo,
    lines: tx.lines.map((l) => ({ account: l.account, side: l.side, amount: fromCents(l.amount), cashFlow: l.cashFlow ?? '' })),
  };
}

/** Debits and credits typed so far, in cents, so the form can say whether the entry balances yet. */
export function manualTotals(lines: ManualLine[]): { debits: number; credits: number } {
  let debits = 0, credits = 0;
  for (const l of lines) {
    const c = typeof l.amount === 'number' ? toCents(l.amount) : null;
    if (c === null || c <= 0) continue;
    if (l.side === 'debit') debits += c; else credits += c;
  }
  return { debits, credits };
}
