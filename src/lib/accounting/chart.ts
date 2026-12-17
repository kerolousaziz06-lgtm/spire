// ============================================================
// chart.ts -- the Accounting Lab chart of accounts (ACCOUNTING_LAB_SPEC §2)
// and the cash flow statement line catalogue (§4.2).
//
// Every account carries everything the statements need, so no statement
// keeps its own list of accounts:
//
//   classification  asset | contraAsset | liability | equity | contraEquity | revenue | expense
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
//   section         balance sheet classification (current / noncurrent)
//   subledger       lines on it must name the record they belong to
//                   (an asset, loan, prepayment or dividend declaration);
//                   the record reconciles to the account (records.ts)
//   raw             a raw journal entry may post to it (the advanced
//                   capability); accounts controlled by a subledger or by
//                   the engine are excluded
//   lineActivity    the activity of every line on the account when it is
//                   not the activity of its role (Phase 5E.2: a gain or loss
//                   on disposal is part of net income, but its cash is the
//                   disposal proceeds, an investing flow)
//   activityOverrides  activities a transaction may tag on an individual
//                   line instead of the default (Phase 5E.2: accumulated
//                   depreciation removed by a disposal is investing, not a
//                   depreciation add-back). Raw entries may never tag.
//   indirectGroup   shown in the indirect method inside another account's
//                   line (the allowance for credit losses inside receivables)
//   optional        introduced in Phase 5E.2: shown in the statements only
//                   once the business uses it (an opening balance or a
//                   posting), so a business that never uses it reports
//                   exactly as before
//
// Line-level cash flow classification (Phase 5E.2, ACCOUNTS_SPEC §3.2):
// every non-cash journal line carries an activity: its tag, else the
// account's lineActivity, else the activity of the account's role. The
// indirect method is the sum of the operating lines' cash effects; with no
// tags it equals the change in each account's balance, as before.
//
// Balance sheet classification follows explicit assumptions, not a
// maturity schedule (ACCOUNTING_LAB_SPEC §10.11): working-capital items and
// accrued liabilities are current; PP&E is noncurrent; notes payable are
// current or noncurrent as the borrowing or a reclassification states.
//
// Classification follows US GAAP (§4.1, §4.2): interest paid and income
// taxes paid are operating; dividends paid are financing.
//
// Phase 5E.3 (Tier 2, ACCOUNTS_SPEC §§4.6–4.10): land (never depreciated),
// purchased finite-lived intangible assets and their amortization, an
// accumulated impairment account for long-lived assets (kept apart from
// accumulated depreciation so the cash flow reconciliation shows the
// impairment loss on its own line), sales returns and discounts (a contra
// revenue account: revenue less returns and discounts is net revenue), and
// amortization and impairment expense. All optional, like the Tier 1 accounts.
// ============================================================

export type AccountId =
  | 'cash'
  | 'accountsReceivable'
  | 'inventory'
  | 'prepaidExpenses'
  | 'incomeTaxReceivable'
  | 'propertyPlantEquipment'
  | 'accumulatedDepreciation'
  | 'accountsPayable'
  | 'interestPayable'
  | 'incomeTaxPayable'
  | 'dividendsPayable'
  | 'notesPayableCurrent'
  | 'notesPayableNoncurrent'
  | 'commonStockAndApic'
  | 'retainedEarnings'
  | 'revenue'
  | 'costOfGoodsSold'
  | 'depreciationExpense'
  | 'operatingExpense'
  | 'interestExpense'
  | 'incomeTaxExpense'
  // Phase 5E.2 (Tier 1, ACCOUNTS_SPEC §3): shown only once used.
  | 'allowanceForCreditLosses'
  | 'accruedLiabilities'
  | 'deferredRevenue'
  | 'customerDeposits'
  | 'paidInCapitalTreasury'
  | 'treasuryStock'
  | 'wagesExpense'
  | 'creditLossExpense'
  | 'gainLossOnDisposal'
  // Phase 5E.3 (Tier 2, ACCOUNTS_SPEC §3): shown only once used.
  | 'land'
  | 'intangibleAssets'
  | 'accumulatedAmortization'
  | 'accumulatedImpairment'
  | 'salesReturnsAndDiscounts'
  | 'amortizationExpense'
  | 'impairmentLoss';

export type Classification = 'asset' | 'contraAsset' | 'liability' | 'equity' | 'contraEquity' | 'revenue' | 'contraRevenue' | 'expense';
export type Side = 'debit' | 'credit';
export type StatementKind = 'BS' | 'IS';
export type CashFlowRole = 'cash' | 'netIncome' | 'noncashAdjustment' | 'workingCapital' | 'investing' | 'financing';
export type IsGroup = 'revenue' | 'costOfSales' | 'operatingExpense' | 'otherOperating' | 'nonOperatingExpense' | 'incomeTax';
export type Activity = 'operating' | 'investing' | 'financing';
export type BsSection = 'currentAsset' | 'noncurrentAsset' | 'currentLiability' | 'noncurrentLiability' | 'equity';
export type Subledger = 'asset' | 'loan' | 'prepaid' | 'dividend' | 'contract' | 'deposit' | 'accrued' | 'land' | 'intangible';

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
  section?: BsSection;
  subledger?: Subledger;
  raw?: boolean;
  lineActivity?: Activity;
  activityOverrides?: readonly Activity[];
  indirectGroup?: AccountId;
  /** Indirect-method label when a grouped account is shown inside this one. */
  indirectLabelGrouped?: string;
  optional?: boolean;
}

/** In presentation order. The order of this array is the order of every statement. */
export const ACCOUNTS: readonly AccountDef[] = Object.freeze([
  { id: 'cash', name: 'Cash', classification: 'asset', normal: 'debit', statement: 'BS', cashFlowRole: 'cash', section: 'currentAsset', raw: true },
  { id: 'accountsReceivable', name: 'Accounts receivable', classification: 'asset', normal: 'debit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: '(Increase) decrease in accounts receivable', indirectLabelGrouped: '(Increase) decrease in accounts receivable, net', section: 'currentAsset', raw: true },
  { id: 'allowanceForCreditLosses', name: 'Allowance for credit losses', classification: 'contraAsset', normal: 'credit', statement: 'BS', cashFlowRole: 'workingCapital', indirectGroup: 'accountsReceivable', section: 'currentAsset', optional: true },
  { id: 'inventory', name: 'Inventory', classification: 'asset', normal: 'debit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: '(Increase) decrease in inventory', section: 'currentAsset', raw: true },
  { id: 'prepaidExpenses', name: 'Prepaid expenses', classification: 'asset', normal: 'debit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: '(Increase) decrease in prepaid expenses', section: 'currentAsset', subledger: 'prepaid' },
  { id: 'incomeTaxReceivable', name: 'Income tax receivable', classification: 'asset', normal: 'debit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: '(Increase) decrease in income tax receivable', section: 'currentAsset', systemOnly: true },
  { id: 'land', name: 'Land', classification: 'asset', normal: 'debit', statement: 'BS', cashFlowRole: 'investing', section: 'noncurrentAsset', subledger: 'land', optional: true },
  { id: 'propertyPlantEquipment', name: 'Property, plant and equipment (gross)', classification: 'asset', normal: 'debit', statement: 'BS', cashFlowRole: 'investing', section: 'noncurrentAsset', subledger: 'asset' },
  { id: 'accumulatedDepreciation', name: 'Accumulated depreciation', classification: 'contraAsset', normal: 'credit', statement: 'BS', cashFlowRole: 'noncashAdjustment', indirectLabel: 'Depreciation', section: 'noncurrentAsset', subledger: 'asset', activityOverrides: ['investing'] },
  { id: 'intangibleAssets', name: 'Intangible assets (gross)', classification: 'asset', normal: 'debit', statement: 'BS', cashFlowRole: 'investing', section: 'noncurrentAsset', subledger: 'intangible', optional: true },
  { id: 'accumulatedAmortization', name: 'Accumulated amortization', classification: 'contraAsset', normal: 'credit', statement: 'BS', cashFlowRole: 'noncashAdjustment', indirectLabel: 'Amortization', section: 'noncurrentAsset', subledger: 'intangible', optional: true },
  // Impairment of equipment and intangibles (ASC 360-10-35-17). Lines name the asset or intangible record.
  { id: 'accumulatedImpairment', name: 'Accumulated impairment', classification: 'contraAsset', normal: 'credit', statement: 'BS', cashFlowRole: 'noncashAdjustment', indirectLabel: 'Impairment loss', section: 'noncurrentAsset', subledger: 'asset', activityOverrides: ['investing'], optional: true },
  { id: 'accountsPayable', name: 'Accounts payable', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: 'Increase (decrease) in accounts payable', section: 'currentLiability', raw: true },
  { id: 'accruedLiabilities', name: 'Accrued wages and other expenses', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: 'Increase (decrease) in accrued liabilities', section: 'currentLiability', subledger: 'accrued', optional: true },
  { id: 'interestPayable', name: 'Interest payable', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: 'Increase (decrease) in interest payable', section: 'currentLiability', subledger: 'loan' },
  { id: 'incomeTaxPayable', name: 'Income tax payable', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: 'Increase (decrease) in income tax payable', section: 'currentLiability' },
  { id: 'deferredRevenue', name: 'Deferred revenue (contract liabilities)', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: 'Increase (decrease) in deferred revenue', section: 'currentLiability', subledger: 'contract', optional: true },
  { id: 'customerDeposits', name: 'Customer deposits', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'workingCapital', indirectLabel: 'Increase (decrease) in customer deposits', section: 'currentLiability', subledger: 'deposit', optional: true },
  { id: 'dividendsPayable', name: 'Dividends payable', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'financing', section: 'currentLiability', subledger: 'dividend' },
  { id: 'notesPayableCurrent', name: 'Notes payable, current', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'financing', section: 'currentLiability', subledger: 'loan' },
  { id: 'notesPayableNoncurrent', name: 'Notes payable, noncurrent', classification: 'liability', normal: 'credit', statement: 'BS', cashFlowRole: 'financing', section: 'noncurrentLiability', subledger: 'loan' },
  { id: 'commonStockAndApic', name: 'Common stock and additional paid-in capital', classification: 'equity', normal: 'credit', statement: 'BS', cashFlowRole: 'financing', section: 'equity', raw: true },
  { id: 'paidInCapitalTreasury', name: 'Additional paid-in capital, treasury stock', classification: 'equity', normal: 'credit', statement: 'BS', cashFlowRole: 'financing', section: 'equity', optional: true },
  { id: 'retainedEarnings', name: 'Retained earnings', classification: 'equity', normal: 'credit', statement: 'BS', cashFlowRole: 'financing', section: 'equity' },
  { id: 'treasuryStock', name: 'Treasury stock, at cost', classification: 'contraEquity', normal: 'debit', statement: 'BS', cashFlowRole: 'financing', section: 'equity', optional: true },
  { id: 'revenue', name: 'Revenue', classification: 'revenue', normal: 'credit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'revenue', raw: true },
  // Contra revenue: a debit balance shown as a deduction from revenue (net revenue = revenue − returns and discounts).
  { id: 'salesReturnsAndDiscounts', name: 'Sales returns and discounts', classification: 'contraRevenue', normal: 'debit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'revenue', optional: true },
  { id: 'costOfGoodsSold', name: 'Cost of goods sold', classification: 'expense', normal: 'debit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'costOfSales', raw: true },
  { id: 'wagesExpense', name: 'Wages and salaries', classification: 'expense', normal: 'debit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'operatingExpense', optional: true },
  { id: 'depreciationExpense', name: 'Depreciation expense', classification: 'expense', normal: 'debit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'operatingExpense' },
  { id: 'amortizationExpense', name: 'Amortization expense', classification: 'expense', normal: 'debit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'operatingExpense', optional: true },
  { id: 'impairmentLoss', name: 'Impairment loss', classification: 'expense', normal: 'debit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'operatingExpense', optional: true },
  { id: 'operatingExpense', name: 'Insurance and other operating expense', classification: 'expense', normal: 'debit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'operatingExpense', raw: true },
  // Either sign: a reversal of earlier estimates can make the period's expense negative (ASC 326 re-measurement).
  { id: 'creditLossExpense', name: 'Credit loss expense', classification: 'expense', normal: 'debit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'operatingExpense', optional: true },
  // Either sign (a gain is a credit balance). Part of net income, but its cash is the disposal proceeds: every line is investing.
  { id: 'gainLossOnDisposal', name: 'Gain (loss) on disposal of assets', classification: 'revenue', normal: 'credit', statement: 'IS', cashFlowRole: 'netIncome', isGroup: 'otherOperating', lineActivity: 'investing', indirectLabel: '(Gain) loss on disposal of assets', optional: true },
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

/** Assets, expenses, contra-equity and contra-revenue are debit-normal; everything else credit-normal. */
export function normalSideOf(c: Classification): Side {
  return c === 'asset' || c === 'expense' || c === 'contraEquity' || c === 'contraRevenue' ? 'debit' : 'credit';
}

/** Accounts whose balance may have either sign (ACCOUNTS_SPEC §3), besides cash and retained earnings. */
export const EITHER_SIGN: readonly AccountId[] = Object.freeze(['creditLossExpense', 'gainLossOnDisposal'] as AccountId[]);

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
  | 'dividendsPaid'
  // Phase 5E.2 (Tier 1, ACCOUNTS_SPEC §3.1): listed only once used.
  | 'paymentsToEmployees'
  | 'refundsToCustomers'
  | 'proceedsFromSaleOfAssets'
  | 'repurchaseOfShares'
  | 'proceedsFromReissuingShares'
  // Phase 5E.3: listed only once used.
  | 'purchaseOfLand'
  | 'purchaseOfIntangibles';

export interface CashFlowLineDef {
  id: CashFlowLineId;
  activity: Activity;
  label: string;
  /** Inflow lines take a debit to Cash, outflow lines a credit. */
  direction: 'inflow' | 'outflow';
  /** The entry must post to at least one of these accounts (journal.ts). */
  counterparts: readonly AccountId[];
  /** Introduced in Phase 5E.2: listed in the statements only once used. */
  optional?: boolean;
}

export const CASH_FLOW_LINES: readonly CashFlowLineDef[] = Object.freeze([
  // 5E.2: counterparts widened (+deferredRevenue, customerDeposits; +accruedLiabilities). None is a raw account, so no
  // raw entry that was refused before is accepted now.
  { id: 'receiptsFromCustomers', activity: 'operating', label: 'Cash received from customers', direction: 'inflow', counterparts: ['revenue', 'accountsReceivable', 'deferredRevenue', 'customerDeposits'] },
  { id: 'paymentsToSuppliers', activity: 'operating', label: 'Cash paid to suppliers', direction: 'outflow', counterparts: ['inventory', 'accountsPayable'] },
  { id: 'paymentsToEmployees', activity: 'operating', label: 'Cash paid to employees', direction: 'outflow', counterparts: ['wagesExpense', 'accruedLiabilities'], optional: true },
  { id: 'paymentsForOperatingExpenses', activity: 'operating', label: 'Cash paid for operating expenses', direction: 'outflow', counterparts: ['operatingExpense', 'prepaidExpenses', 'accruedLiabilities'] },
  { id: 'interestPaid', activity: 'operating', label: 'Interest paid', direction: 'outflow', counterparts: ['interestPayable', 'interestExpense'] },
  { id: 'incomeTaxesPaid', activity: 'operating', label: 'Income taxes paid', direction: 'outflow', counterparts: ['incomeTaxPayable'] },
  // 5E.3: label was "Deposits refunded to customers"; counterparts + salesReturnsAndDiscounts (refunds for returned goods).
  // Neither is a raw account, so no raw entry that was refused before is accepted now.
  { id: 'refundsToCustomers', activity: 'operating', label: 'Cash refunded to customers', direction: 'outflow', counterparts: ['customerDeposits', 'salesReturnsAndDiscounts'], optional: true },
  { id: 'purchaseOfEquipment', activity: 'investing', label: 'Purchase of equipment', direction: 'outflow', counterparts: ['propertyPlantEquipment'] },
  { id: 'purchaseOfLand', activity: 'investing', label: 'Purchase of land', direction: 'outflow', counterparts: ['land'], optional: true },
  { id: 'purchaseOfIntangibles', activity: 'investing', label: 'Purchase of intangible assets', direction: 'outflow', counterparts: ['intangibleAssets'], optional: true },
  { id: 'proceedsFromSaleOfAssets', activity: 'investing', label: 'Proceeds from sale of equipment', direction: 'inflow', counterparts: ['propertyPlantEquipment'], optional: true },
  { id: 'proceedsFromBorrowing', activity: 'financing', label: 'Proceeds from borrowing', direction: 'inflow', counterparts: ['notesPayableCurrent', 'notesPayableNoncurrent'] },
  { id: 'repaymentOfDebt', activity: 'financing', label: 'Repayment of debt', direction: 'outflow', counterparts: ['notesPayableCurrent', 'notesPayableNoncurrent'] },
  { id: 'proceedsFromIssuingShares', activity: 'financing', label: 'Proceeds from issuing shares', direction: 'inflow', counterparts: ['commonStockAndApic'] },
  { id: 'repurchaseOfShares', activity: 'financing', label: 'Repurchase of shares (treasury stock)', direction: 'outflow', counterparts: ['treasuryStock'], optional: true },
  { id: 'proceedsFromReissuingShares', activity: 'financing', label: 'Proceeds from reissuing treasury shares', direction: 'inflow', counterparts: ['treasuryStock'], optional: true },
  { id: 'dividendsPaid', activity: 'financing', label: 'Dividends paid', direction: 'outflow', counterparts: ['dividendsPayable'] },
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
