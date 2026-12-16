// ============================================================
// legacy-report.ts -- the Accounting Lab report as it was before Phase 5E.2.
//
// The 21 original accounts, the original statement fields and the 12
// original invariants (id and result). Phase 5E.2 adds accounts, lines and
// fields; for a business that uses none of them this projection must be
// byte-identical to what the Phase 5D engine produced (regression
// equivalence of the line-level cash flow classification).
// ============================================================
import type { Report } from '../../src/lib/accounting';

const LEGACY_ACCOUNTS = ['cash', 'accountsReceivable', 'inventory', 'prepaidExpenses', 'incomeTaxReceivable', 'propertyPlantEquipment',
  'accumulatedDepreciation', 'accountsPayable', 'interestPayable', 'incomeTaxPayable', 'dividendsPayable', 'notesPayableCurrent',
  'notesPayableNoncurrent', 'commonStockAndApic', 'retainedEarnings', 'revenue', 'costOfGoodsSold', 'depreciationExpense',
  'operatingExpense', 'interestExpense', 'incomeTaxExpense'] as const;
const LEGACY_INVARIANTS = ['safe-integers', 'balanced-entries', 'trial-balance', 'statement-arithmetic', 'accounting-equation', 'earnings-link',
  'cash-link', 'category-totals', 'method-agreement', 'noncash-neutral', 'income-tax', 'subledger-reconciliation'];
export function legacyProjection(r: Report): unknown {
  const is = r.incomeStatement;
  const re = r.retainedEarnings;
  const sl = r.subledgers;
  return {
    journal: r.journal.map((e) => ({ id: e.id, transactionId: e.transactionId, memo: e.memo, purpose: e.purpose, origin: e.origin, lines: e.lines })),
    balances: LEGACY_ACCOUNTS.map((k) => r.balances[k]),
    trialBalance: r.trialBalance,
    incomeStatement: [is.revenue, is.totalRevenue, is.costOfSales, is.totalCostOfSales, is.grossProfit, is.operatingExpenses, is.totalOperatingExpenses,
      is.operatingIncome, is.nonOperatingExpenses, is.totalNonOperatingExpenses, is.pretaxIncome, is.incomeTax, is.totalIncomeTax, is.netIncome],
    balanceSheet: r.balanceSheet,
    cashFlow: r.cashFlow,
    retainedEarnings: [re.openingAsStated, re.openingAdjustments, re.opening, re.netIncome, re.dividendsDeclared, re.closing],
    subledgers: [sl.assets, sl.loans, sl.prepaids, sl.dividends],
    disclosures: r.disclosures,
    dividendsDeclared: r.dividendsDeclared,
    invariants: r.invariants.filter((i) => LEGACY_INVARIANTS.includes(i.id)).map((i) => [i.id, i.ok]),
  };
}
