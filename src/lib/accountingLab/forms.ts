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
//
// Phase 5E.3: some fields depend on the business (FormContext): units
// appear when the business tracks inventory by units (or has not decided
// yet), a stated cost of goods when it does not; units produced for
// equipment depreciated by units of production; replacement cost and
// normal profit only under LIFO.
// ============================================================
import {
  ACCOUNTS, CASH_FLOW_LINES, fromCents, toCents, MAX_UNITS,
  type AccountId, type CashFlowLineId, type CostFlow, type JournalLine, type Report, type Side, type Transaction, type TransactionKind,
} from '../accounting';

export type FieldValue = number | string | null;
export type FormValues = Record<string, FieldValue>;
export type RecordType = 'asset' | 'loan' | 'prepaid' | 'dividend' | 'contract' | 'deposit' | 'sale' | 'longLived' | 'intangible';
export type FieldKind = 'money' | 'months' | 'years' | 'rate' | 'choice' | 'record' | 'units';

/** Phase 5E.3: when a field applies, given the business (see isShown). */
export type ShowRule = 'unitsInventory' | 'statedInventory' | 'lifo' | 'unitsAsset' | 'timeAsset' | 'equipmentAsset';

/** What the forms need to know about the business. */
export interface FormContext {
  /** How the business tracks inventory: by units in cost layers, at a stated cost, or not decided yet. */
  inventory: 'cost' | 'units' | null;
  costFlow: CostFlow;
  /** Equipment depreciated by units of production. */
  unitsAssets: ReadonlySet<string>;
  intangibles: ReadonlySet<string>;
}

export const DEFAULT_FORM_CONTEXT: FormContext = Object.freeze({ inventory: null, costFlow: 'fifo', unitsAssets: new Set<string>(), intangibles: new Set<string>() });

export function formContext(r: Report, costFlow: CostFlow | undefined): FormContext {
  const s = r.subledgers;
  return {
    inventory: s.inventory.mode,
    costFlow: costFlow ?? 'fifo',
    unitsAssets: new Set(s.assets.filter((a) => a.method === 'unitsOfProduction').map((a) => a.id)),
    intangibles: new Set(s.intangibles.map((a) => a.id)),
  };
}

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
  /** Phase 5E.3: shown only when this rule holds for the business. */
  show?: ShowRule;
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
  sale: 'sale with units to return', longLived: 'equipment or intangible asset', intangible: 'intangible asset',
};

const UNITS_HELP = 'Give units to track inventory in cost layers: the cost of each sale then comes from the layers by the cost flow policy (Assumptions). A business tracks all its inventory by units, or none of it.';
const unitsField = (key: string, label: string): FieldSpec => ({ key, label, kind: 'units', min: 1, max: MAX_UNITS, optional: true, show: 'unitsInventory', help: UNITS_HELP });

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
      unitsField('units', 'Units bought'),
      { key: 'payment', label: 'Payment', kind: 'choice', options: [{ value: 'account', label: 'On account (pay the supplier later)' }, { value: 'cash', label: 'Cash now' }] },
    ], defaults: { cost: 20000, units: null, payment: 'account' } },
  { kind: 'sale', group: 'Buying and selling', label: 'Sell goods', summary: 'Customers buy goods; their cost leaves inventory.',
    fields: [
      { key: 'price', label: 'Selling price', kind: 'money' },
      unitsField('units', 'Units sold'),
      { key: 'costOfGoods', label: 'Cost of the goods sold', kind: 'money', help: 'What those goods cost when bought (taken out of inventory).', show: 'statedInventory' },
      { key: 'payment', label: 'Payment', kind: 'choice', options: [{ value: 'credit', label: 'On credit (customer pays later)' }, { value: 'cash', label: 'Cash now' }] },
    ], defaults: { price: 15000, units: null, costOfGoods: 9000, payment: 'credit' } },
  { kind: 'returnSale', group: 'Buying and selling', label: 'Take back goods a customer returns', summary: 'Goods from a sale tracked by units come back. The revenue they carried is reversed (sales returns) and they go back into inventory at the cost they left at.', needs: 'sale',
    fields: [
      { key: 'saleId', label: 'Sale', kind: 'record', record: 'sale' },
      { key: 'units', label: 'Units returned', kind: 'units', min: 1, max: MAX_UNITS },
      { key: 'refund', label: 'Cash refunded', kind: 'money', help: 'A cash sale is refunded in cash: the revenue the returned units carried. For a sale on credit, whatever is not refunded comes off what the customer owes.' },
      allowanceRelease('Needed only if, after the return reduces receivables, the allowance for credit losses would be larger than what customers still owe.', 'allowance'),
    ], defaults: { saleId: null, units: 1, refund: 0, allowanceRelease: null } },
  { kind: 'collectReceivable', group: 'Buying and selling', label: 'Collect from customers', summary: 'Customers pay what they owe for earlier credit sales.',
    fields: [{ key: 'amount', label: 'Cash collected', kind: 'money' },
      { key: 'discount', label: 'Discount for paying early (optional)', kind: 'money', optional: true, help: 'A prompt-payment discount the customer takes: it settles part of what is owed without cash and reduces revenue (sales returns and discounts).' },
      allowanceRelease('Needed only if the allowance for credit losses would be larger than what customers still owe after this collection. Releasing it is a re-estimate: it reduces credit loss expense, as its own journal entry.', 'allowance')],
    defaults: { amount: 10000, discount: null, allowanceRelease: null } },
  { kind: 'writeDownInventory', group: 'Buying and selling', label: 'Write inventory down below cost', summary: 'When goods on hand are worth less than they cost, their cost is reduced to that value and the loss goes to cost of goods sold. Needs inventory tracked by units. Never reversed.',
    fields: [
      { key: 'netRealizableValuePerUnit', label: 'Net realizable value per unit', kind: 'money', help: 'Expected selling price, less the costs to complete and sell.' },
      { key: 'replacementCostPerUnit', label: 'Replacement cost per unit', kind: 'money', show: 'lifo', help: 'Under LIFO the test is lower of cost or market: market is replacement cost, but not above net realizable value and not below it less a normal profit.' },
      { key: 'normalProfitPerUnit', label: 'Normal profit per unit', kind: 'money', show: 'lifo' },
    ], defaults: { netRealizableValuePerUnit: null, replacementCostPerUnit: null, normalProfitPerUnit: null } },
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
      { key: 'method', label: 'Depreciation method', kind: 'choice', options: [
        { value: 'straightLine', label: 'Straight line (the same each month)' },
        { value: 'decliningBalance', label: 'Double-declining balance (more in early years)' },
        { value: 'unitsOfProduction', label: 'Units of production (by use)' },
      ], optional: true, help: 'Chosen for this asset now and kept for its life. Left blank, straight line.' },
      { key: 'totalUnits', label: 'Units it is expected to produce over its life', kind: 'units', min: 1, max: MAX_UNITS, when: { key: 'method', equals: 'unitsOfProduction' } },
      { key: 'payment', label: 'Payment', kind: 'choice', options: [{ value: 'cash', label: 'Cash now' }, { value: 'credit', label: 'With a loan (note payable)' }] },
      { key: 'loanClassification', label: 'When the loan is due', kind: 'choice', options: debtClass, when: { key: 'payment', equals: 'credit' } },
      { key: 'loanRate', label: 'Loan interest rate', kind: 'rate', when: { key: 'payment', equals: 'credit' } },
    ], defaults: { cost: 36000, salvage: 0, usefulLifeYears: 5, method: 'straightLine', totalUnits: null, payment: 'cash', loanClassification: 'noncurrent', loanRate: 0.08 } },
  { kind: 'depreciate', group: 'Equipment', label: 'Record depreciation', summary: 'Part of a piece of equipment’s cost becomes an expense for the months it was used. No cash moves.', needs: 'asset',
    fields: [
      { key: 'assetId', label: 'Equipment', kind: 'record', record: 'asset' },
      { key: 'months', label: 'Months of use', kind: 'months', min: 0, max: 12 },
      { key: 'units', label: 'Units produced', kind: 'units', min: 0, max: MAX_UNITS, show: 'unitsAsset', help: 'This equipment is depreciated by units of production: the expense depends on the units, the months only count toward the year.' },
    ], defaults: { assetId: null, months: 12, units: null } },
  { kind: 'changeEstimate', group: 'Equipment', label: 'Revise useful life or salvage', summary: 'A new estimate applies from now on: the carrying amount is spread over the new remaining life. Depreciation already recorded is not changed. No entry now.', needs: 'longLived',
    fields: [
      { key: 'assetId', label: 'Asset', kind: 'record', record: 'longLived' },
      { key: 'remainingLifeMonths', label: 'Remaining useful life (months)', kind: 'months', min: 0, max: 1200, optional: true, show: 'timeAsset' },
      { key: 'remainingUnits', label: 'Units still expected', kind: 'units', min: 0, max: MAX_UNITS, optional: true, show: 'unitsAsset' },
      { key: 'salvage', label: 'Expected value at the end of its life', kind: 'money', optional: true, show: 'equipmentAsset' },
    ], defaults: { assetId: null, remainingLifeMonths: null, remainingUnits: null, salvage: null } },
  { kind: 'testImpairment', group: 'Equipment', label: 'Test for impairment', summary: 'If the cash an asset is expected to bring in (undiscounted) no longer covers its carrying amount, it is written down to fair value. If it does, nothing is recorded: the asset is recoverable.', needs: 'longLived',
    fields: [
      { key: 'assetId', label: 'Asset', kind: 'record', record: 'longLived' },
      { key: 'undiscountedCashFlows', label: 'Future cash flows it is expected to bring in (undiscounted)', kind: 'money' },
      { key: 'fairValue', label: 'Fair value now', kind: 'money', help: 'Used only if the asset fails the first test.' },
    ], defaults: { assetId: null, undiscountedCashFlows: null, fairValue: null } },
  { kind: 'disposeAsset', group: 'Equipment', label: 'Sell or scrap equipment', summary: 'Equipment leaves the business. Gain or loss = proceeds − carrying amount (cost − accumulated depreciation). The proceeds are investing cash.', needs: 'asset',
    fields: [
      { key: 'assetId', label: 'Equipment', kind: 'record', record: 'asset' },
      { key: 'proceeds', label: 'Cash received for it', kind: 'money', help: 'Enter 0 if it is scrapped. Record depreciation up to the sale first: the Lab uses the carrying amount as recorded.' },
    ], defaults: { assetId: null, proceeds: 0 } },

  // ---- land and intangibles (Phase 5E.3)
  { kind: 'purchaseLand', group: 'Land and intangibles', label: 'Buy land', summary: 'Land is a long-lived asset that is never depreciated: its useful life is not limited.',
    fields: [
      { key: 'cost', label: 'Cost', kind: 'money' },
      { key: 'payment', label: 'Payment', kind: 'choice', options: [{ value: 'cash', label: 'Cash now' }, { value: 'credit', label: 'With a loan (note payable)' }] },
      { key: 'loanClassification', label: 'When the loan is due', kind: 'choice', options: debtClass, when: { key: 'payment', equals: 'credit' } },
      { key: 'loanRate', label: 'Loan interest rate', kind: 'rate', when: { key: 'payment', equals: 'credit' } },
    ], defaults: { cost: 50000, payment: 'cash', loanClassification: 'noncurrent', loanRate: 0.06 } },
  { kind: 'purchaseIntangible', group: 'Land and intangibles', label: 'Buy an intangible asset', summary: 'A purchased right with a limited life, such as a licence or a customer list, bought for cash. Its cost is amortized evenly over that life.',
    fields: [
      { key: 'cost', label: 'Cost', kind: 'money' },
      { key: 'usefulLifeYears', label: 'Useful life (years)', kind: 'years', min: 1, max: 100 },
    ], defaults: { cost: 12000, usefulLifeYears: 4 } },
  { kind: 'amortize', group: 'Land and intangibles', label: 'Record amortization', summary: 'Part of an intangible asset’s cost becomes an expense for the months it was used. No cash moves.', needs: 'intangible',
    fields: [{ key: 'intangibleId', label: 'Intangible asset', kind: 'record', record: 'intangible' }, { key: 'months', label: 'Months of use', kind: 'months', min: 0, max: 12 }],
    defaults: { intangibleId: null, months: 12 } },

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
      unitsField('units', 'Units delivered'),
      { key: 'costOfGoods', label: 'Cost of the goods delivered', kind: 'money', show: 'statedInventory' },
    ], defaults: { depositId: null, amount: null, units: null, costOfGoods: 0 } },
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

const blank = (x: FieldValue | undefined) => x === null || x === undefined || x === '';

export function isShown(f: FieldSpec, v: FormValues, ctx: FormContext = DEFAULT_FORM_CONTEXT): boolean {
  if (f.when && v[f.when.key] !== f.when.equals) return false;
  switch (f.show) {
    case undefined: return true;
    case 'unitsInventory': return ctx.inventory !== 'cost';
    // A stated cost applies when the business does not track units, and (while undecided) no units were typed.
    case 'statedInventory': return ctx.inventory !== 'units' && blank(v.units);
    case 'lifo': return ctx.costFlow === 'lifo';
    case 'unitsAsset': return ctx.unitsAssets.has(String(v.assetId));
    case 'timeAsset': return !ctx.unitsAssets.has(String(v.assetId));
    case 'equipmentAsset': return !ctx.intangibles.has(String(v.assetId));
  }
}

export interface FieldError { field: string; message: string }
export type Converted = { ok: true; tx: Transaction } | { ok: false; errors: FieldError[] };

/** Form values to an engine transaction. Checks only that each shown field holds a usable value. */
export function toTransaction(kind: TransactionKind, values: FormValues, id: string, ctx: FormContext = DEFAULT_FORM_CONTEXT): Converted {
  const spec = kindSpec(kind);
  const errors: FieldError[] = [];
  const out: Record<string, unknown> = { id, kind };
  for (const f of spec.fields) {
    if (!isShown(f, values, ctx)) continue;
    const v = values[f.key];
    // Units are required once the business tracks inventory by units.
    const optional = f.optional && !(f.show === 'unitsInventory' && ctx.inventory === 'units');
    if (optional && blank(v)) continue;
    switch (f.kind) {
      case 'units': {
        const lo = f.min ?? 0, hi = f.max ?? MAX_UNITS;
        if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) errors.push({ field: f.key, message: `${f.label}: a whole number from ${lo} to ${hi}.` });
        else out[f.key] = v;
        break;
      }
      case 'money': {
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
  // With units, the cost of goods comes from the layers: the stated cost is 0.
  if ((kind === 'sale' || kind === 'applyDeposit') && out.units !== undefined) out.costOfGoods = 0;
  // Straight line is what an asset without a method means: it is not stored.
  if (kind === 'purchaseEquipment' && out.method === 'straightLine') delete out.method;
  if (kind === 'purchaseEquipment' || kind === 'purchaseLand') {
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
  if ((tx.kind === 'purchaseEquipment' || tx.kind === 'purchaseLand') && tx.payment === 'credit') {
    values.loanClassification = tx.loan.classification;
    values.loanRate = tx.loan.annualRate;
  }
  if (tx.kind === 'purchaseEquipment' && tx.method === undefined) values.method = 'straightLine';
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
