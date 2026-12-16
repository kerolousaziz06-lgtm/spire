// ============================================================
// chart.ts -- the Accounting Lab chart of accounts (ACCOUNTING_LAB_SPEC §2)
// and the cash flow statement line catalogue (§4.2).
//
// Every account carries everything the statements need, so no statement
// keeps its own list of accounts:
//
//   classification  asset | contraAsset | liability | equity | revenue | expense
//   normal          the side that increases it (debit or credit)
//   statement       BS (balance sheet) or IS (income statement)
//   cashFlowRole    how a change in the account appears in the indirect
//                   cash flow statement:
//                     cash               the cash account itself
//                     netIncome          income statement accounts (via net income)
//                     noncashAdjustment  added back to net income (accumulated depreciation)
//                     workingCapital     operating working capital
//                     investing          investing activities
//                     financing          financing activities (retained earnings
//                                        is here because the only direct posting
//                                        to it is a dividend declaration)
//   isGroup         where an IS account sits in the income statement
//   systemOnly      no transaction may post to it; the engine does
//
// Classification follows US GAAP (§4.1, §4.2): interest paid and income
// taxes paid are operating; dividends paid are financing.
// ============================================================

export type AccountId =
  | 'cash'
  | 'accountsReceivable'
  | 'inventory'
  | 'prepaidExpenses'
  | 'propertyPlantEquipment'
  | 'accumulatedDepreciation'
  | 'accountsPayable'
  | 'interestPayable'
  | 'incomeTaxPayable'
  | 'dividendsPayable'
  | 'notesPayable'
  | 'commonStockAndApic'
  | 'retainedEarnings'
  | 'revenue'
  | 'costOfGoodsSold'
  | 'depreciationExpense'
  | 'operatingExpense'
  | 'interestExpense'
  | 'incomeTaxExpense';

export type Classification = 'asset' | 'contraAsset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type Side = 'debit' | 'credit';
export type StatementKind = 'BS' | 'IS';
export type CashFlowRole = 'cash' | 'netIncome' | 'noncashAdjustment' | 'workingCapital' | 'investing' | 'financing';
export type IsGroup = 'revenue' | 'costOfSales' | 'operatingExpense' | 'nonOperatingExpense' | 'incomeTax';
export type Activity = 'operating' | 'investing' | 'financing';

export interface AccountDef {
  id: AccountId;
  name: string;
  classification: Classification;
  normal: Side;
  statement: StatementKind;
  cashFlowRole: CashFlowRole;
  isGroup?: IsGroup;
  /** Indirect-method label for working-capital and noncash lines. */
  indirectLabel?: string;
  systemOnly?: boolean;
}

/** In presentation order. The order of this array is the order of every statement. */
export const ACCOUNTS: readonly AccountDef[] = Object.freeze([
  { id: 'cash', name: 'Cash', classification: 'asset', normal: 'debit', statement: 'BS', cashFlowRole: 'cash' },
  { id: 'accountsReceivable', name: 'Accounts receivable', classification: 'asset', normal: 'debit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: '(Increase) decrease in accounts receivable' },
  { id: 'inventory', name: 'Inventory', classification: 'asset', normal: 'debit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: '(Increase) decrease in inventory' },
  { id: 'prepaidExpenses', name: 'Prepaid expenses', classification: 'asset', normal: 'debit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: '(Increase) decrease in prepaid expenses' },
  { id: 'propertyPlantEquipment', name: 'Property, plant and equipment (gross)', classification: 'asset', normal: 'debit', statement: 'BS', cashFlowRole: 'investing' },
  { id: 'accumulatedDepreciation', name: 'Accumulated depreciation', classification: 'contraAsset', normal: 'credit', statement: 'BS', cashFlowRole: 'noncashAdjustment', indirectLabel: 'Depreciation' },
  { id: 'accountsPayable', name: 'Accounts payable', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: 'Increase (decrease) in accounts payable' },
  { id: 'interestPayable', name: 'Interest payable', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: 'Increase (decrease) in interest payable' },
  { id: 'incomeTaxPayable', name: 'Income tax payable', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: 'Increase (decrease) in income tax payable' },
  { id: 'dividendsPayable', name: 'Dividends payable', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'financing' },
  { id: 'notesPayable', name: 'Notes payable (debt)', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'financing' },
  { id: 'commonStockAndApic', name: 'Common stock and additional paid-in capital', classification: 'equity', normal: 'credit', statement: 'BS', cashFlowRole: 'financing' },
  { id: 'retainedEarnings', name: 'Retained earnings', classification: 'equity', normal: 'credit', statement: 'BS', cashFlowRole: 'financing' },
  { id: 'revenue', name: 'Revenue', classification: 'revenue', normal: 'credit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'revenue' },
  { id: 'costOfGoodsSold', name: 'Cost of goods sold', classification: 'expense', normal: 'debit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'costOfSales' },
  { id: 'depreciationExpense', name: 'Depreciation expense', classification: 'expense', normal: 'debit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'operatingExpense' },
  { id: 'operatingExpense', name: 'Insurance and other operating expense', classification: 'expense', normal: 'debit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'operatingExpense' },
  { id: 'interestExpense', name: 'Interest expense', classification: 'expense', normal: 'debit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'nonOperatingExpense' },
  { id: 'incomeTaxExpense', name: 'Income tax expense', classification: 'expense', normal: 'debit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'incomeTax', systemOnly: true },
] as AccountDef[]);

const BY_ID = new Map<string, AccountDef>(ACCOUNTS.map((a) => [a.id, a]));
export const ACCOUNT_IDS: readonly AccountId[] = Object.freeze(ACCOUNTS.map((a) => a.id));

export function isAccountId(x: unknown): x is AccountId {
  return typeof x === 'string' && BY_ID.has(x);
}

export function account(id: AccountId): AccountDef {
  const a = BY_ID.get(id);
  if (!a) throw new Error(`unknown account ${id}`);
  return a;
}

/** Which activity a role's flows belong to; `cash` has none. */
export function activityOfRole(role: CashFlowRole): Activity | null {
  switch (role) {
    case 'netIncome':
    case 'noncashAdjustment':
    case 'workingCapital':
      return 'operating';
    case 'investing':
      return 'investing';
    case 'financing':
      return 'financing';
    case 'cash':
      return null;
  }
}

/** Assets and income-statement debits are debit-normal; everything else credit-normal. */
export function normalSideOf(c: Classification): Side {
  return c === 'asset' || c === 'expense' ? 'debit' : 'credit';
}

// ---- cash flow lines ----------------------------------------------------------------------

/**
 * Every line on which cash can be reported. A journal line that touches
 * Cash must name one (journal.ts); its activity is fixed here. The direct
 * method lists these lines; investing and financing are always presented
 * directly.
 */
export type CashFlowLineId =
  | 'receiptsFromCustomers'
  | 'paymentsToSuppliers'
  | 'paymentsForOperatingExpenses'
  | 'interestPaid'
  | 'incomeTaxesPaid'
  | 'purchaseOfEquipment'
  | 'proceedsFromBorrowing'
  | 'repaymentOfDebt'
  | 'proceedsFromIssuingShares'
  | 'dividendsPaid';

export interface CashFlowLineDef {
  id: CashFlowLineId;
  activity: Activity;
  label: string;
}

export const CASH_FLOW_LINES: readonly CashFlowLineDef[] = Object.freeze([
  { id: 'receiptsFromCustomers', activity: 'operating', label: 'Cash received from customers' },
  { id: 'paymentsToSuppliers', activity: 'operating', label: 'Cash paid to suppliers' },
  { id: 'paymentsForOperatingExpenses', activity: 'operating', label: 'Cash paid for operating expenses' },
  { id: 'interestPaid', activity: 'operating', label: 'Interest paid' },
  { id: 'incomeTaxesPaid', activity: 'operating', label: 'Income taxes paid' },
  { id: 'purchaseOfEquipment', activity: 'investing', label: 'Purchase of equipment' },
  { id: 'proceedsFromBorrowing', activity: 'financing', label: 'Proceeds from borrowing' },
  { id: 'repaymentOfDebt', activity: 'financing', label: 'Repayment of debt' },
  { id: 'proceedsFromIssuingShares', activity: 'financing', label: 'Proceeds from issuing shares' },
  { id: 'dividendsPaid', activity: 'financing', label: 'Dividends paid' },
] as CashFlowLineDef[]);

const LINE_BY_ID = new Map<string, CashFlowLineDef>(CASH_FLOW_LINES.map((l) => [l.id, l]));

export function isCashFlowLineId(x: unknown): x is CashFlowLineId {
  return typeof x === 'string' && LINE_BY_ID.has(x);
}

export function cashFlowLine(id: CashFlowLineId): CashFlowLineDef {
  const l = LINE_BY_ID.get(id);
  if (!l) throw new Error(`unknown cash flow line ${id}`);
  return l;
}
