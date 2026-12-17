// ============================================================
// statements.ts -- everything the Lab shows, derived from one ledger.
//
// Input: opening balances, the accepted journal and settings. Output: the
// adjusted trial balance, income statement, balance sheet, cash flow
// statement (indirect and direct), statement of retained earnings, and
// the invariant results. No statement is stored or edited: each is
// recomputed from the balances and journal, and every subtotal is the sum
// of the lines shown above it.
//
// Income tax (ACCOUNTING_LAB_SPEC §4.3) is a period-end adjusting entry
// the engine writes: Dr Income tax expense / Cr Income tax payable for
// max(0, pre-tax income) × rate, rounded once (money.ts). It is recomputed
// for the period to date whenever the journal changes, so the statements
// after any transaction are complete statements for the period so far.
// With tax off there is no tax entry.
//
// Because the accrual is recomputed, a later loss can reduce it below tax
// already paid. The excess is then not a negative liability but a
// recoverable asset: the engine writes a second entry, Dr Income tax
// receivable / Cr Income tax payable, for it (ACCOUNTING_LAB_SPEC §10.11).
// A payment can never exceed what is payable when it is made
// (transactions.ts), so this is the only way the excess arises.
//
// Opening equity adjustments (§10.11) are part of the opening position:
// they are disclosed, and they never pass through income, the journal or
// the cash flow statement.
//
// Balances are reported in normal-balance terms: positive means the
// account's normal side (a debit for Cash, a credit for Notes payable).
//
// Phase 5E.2. The indirect method is built from journal lines: each
// account's line is the sum of the cash effects of its operating lines,
// and an income statement line classified elsewhere (a gain or loss on
// disposal, investing) is removed from net income as an adjustment. With
// no tagged lines this equals each account's change in balance, the
// Phase 5A method. Accounts and cash flow lines introduced in Phase 5E.2
// are listed only once the business uses them (chart.ts `optional`).
// ============================================================
import {
  ACCOUNTS, CASH_FLOW_LINES, account,
  type AccountId, type Activity, type CashFlowLineId, type IsGroup,
} from './chart';
import { entryFlows, lineActivityOf, signedDebit, validateEntry, type JournalEntry } from './journal';
import { applyRatePpm, isCents, type Cents } from './money';
import { applyEntries, asDebit, type Balances } from './balances';
import { carryingAmount, inventoryOnHand, reconcileRecords, type CostFlow, type InterestAccrual, type Records } from './records';
export type { Balances } from './balances';


export interface LedgerSettings {
  incomeTax: { enabled: boolean; rate: number };
  /**
   * Phase 5E.3: the inventory cost flow, a policy for the whole period (decision D9). Absent: FIFO. Changing it
   * re-measures the period's sales; the business activity (what was bought and sold) does not change.
   */
  inventoryCostFlow?: CostFlow;
}

/** Settings after validation: the rate held in parts per million. */
export interface ResolvedSettings {
  incomeTaxEnabled: boolean;
  incomeTaxRatePpm: number;
  inventoryCostFlow: CostFlow;
}

export interface AmountLine<K extends string = string> {
  key: K;
  label: string;
  amount: Cents;
}

export interface TrialBalanceRow {
  account: AccountId;
  label: string;
  debit: Cents;
  credit: Cents;
}

export interface TrialBalance {
  rows: TrialBalanceRow[];
  totalDebits: Cents;
  totalCredits: Cents;
}

export interface IncomeStatement {
  revenue: AmountLine<AccountId>[];
  totalRevenue: Cents;
  costOfSales: AmountLine<AccountId>[];
  totalCostOfSales: Cents;
  grossProfit: Cents;
  operatingExpenses: AmountLine<AccountId>[];
  totalOperatingExpenses: Cents;
  /** Phase 5E.2: gains and losses on disposal of assets, inside operating income (ASC 360-10-45-5), apart from revenue. */
  otherOperating: AmountLine<AccountId>[];
  totalOtherOperating: Cents;
  /** Gross profit − operating expenses + other operating income (expense). */
  operatingIncome: Cents;
  nonOperatingExpenses: AmountLine<AccountId>[];
  totalNonOperatingExpenses: Cents;
  pretaxIncome: Cents;
  incomeTax: AmountLine<AccountId>[];
  totalIncomeTax: Cents;
  netIncome: Cents;
}

export interface BalanceSheet {
  /** Contra-assets carry a negative amount here, so the lines add to the total. Current lines first. */
  assets: AmountLine<AccountId>[];
  totalCurrentAssets: Cents;
  totalNoncurrentAssets: Cents;
  totalAssets: Cents;
  liabilities: AmountLine<AccountId>[];
  totalCurrentLiabilities: Cents;
  totalNoncurrentLiabilities: Cents;
  totalLiabilities: Cents;
  /** Retained earnings here is closing: the ledger balance plus net income for the period. */
  equity: AmountLine<AccountId>[];
  totalEquity: Cents;
  totalLiabilitiesAndEquity: Cents;
}

/** An explicitly identified adjustment to opening equity (§10.11). */
export interface OpeningEquityAdjustment {
  id: string;
  account: 'commonStockAndApic' | 'retainedEarnings';
  /** Added to the stated opening balance of the account (negative reduces it). */
  amount: Cents;
  reason: string;
}

export interface RetainedEarningsStatement {
  /** Opening retained earnings as stated in the opening balances. */
  openingAsStated: Cents;
  /** Explicit opening adjustments to retained earnings. */
  openingAdjustments: Cents;
  /** openingAsStated + openingAdjustments. */
  opening: Cents;
  netIncome: Cents;
  dividendsDeclared: Cents;
  /**
   * Phase 5E.2: treasury shares reissued below cost, the part of the
   * shortfall that earlier reissuance gains could not absorb (ASC 505-30).
   * Zero for a business that has not reissued treasury shares.
   */
  treasuryReissuanceCharges: Cents;
  /** opening + net income − dividends declared − treasury reissuance charges. */
  closing: Cents;
}

export interface NoncashActivity {
  entryId: string;
  memo: string;
  /** Investing activity not settled in cash (negative: an asset acquired). */
  investing: Cents;
  /** Financing activity not settled in cash (positive: an obligation or equity issued). */
  financing: Cents;
}

export interface CashFlowStatement {
  operatingIndirect: {
    netIncome: Cents;
    noncashAdjustments: AmountLine<AccountId>[];
    workingCapital: AmountLine<AccountId>[];
    total: Cents;
  };
  operatingDirect: { lines: AmountLine<CashFlowLineId>[]; total: Cents };
  investing: { lines: AmountLine<CashFlowLineId>[]; total: Cents };
  financing: { lines: AmountLine<CashFlowLineId>[]; total: Cents };
  /** Operating (indirect) + investing + financing. */
  netChange: Cents;
  openingCash: Cents;
  closingCash: Cents;
  /** Supplemental disclosure: investing and financing activities with no cash. */
  noncash: { items: NoncashActivity[]; investing: Cents; financing: Cents };
  /**
   * Supplemental disclosure, separate from financing cash flows: dividends
   * declared this period (retained earnings down, dividends payable up, no
   * cash), how much of them was paid in cash, and how much is unpaid at the
   * end of the period. Payments of earlier declarations are cash flows only.
   */
  dividends: { declared: Cents; paidInCash: Cents; unpaidAtEnd: Cents };
}

export interface InvariantResult {
  id: InvariantId;
  ok: boolean;
  detail: string;
}

export type InvariantId =
  | 'safe-integers'
  | 'balanced-entries'
  | 'trial-balance'
  | 'statement-arithmetic'
  | 'accounting-equation'
  | 'earnings-link'
  | 'cash-link'
  | 'category-totals'
  | 'method-agreement'
  | 'noncash-neutral'
  | 'income-tax'
  | 'subledger-reconciliation'
  // Phase 5E.2 (ACCOUNTS_SPEC §5).
  | 'allowance-bounds'
  | 'treasury-bounds'
  | 'gain-loss-neutrality'
  // Phase 5E.3 (ACCOUNTS_SPEC §5).
  | 'inventory-conservation'
  | 'long-lived-asset-bounds'
  | 'addback-neutrality';

export interface Report {
  /** Accepted transaction entries, then the engine's income tax entry if any. */
  journal: JournalEntry[];
  balances: Balances;
  trialBalance: TrialBalance;
  incomeStatement: IncomeStatement;
  balanceSheet: BalanceSheet;
  cashFlow: CashFlowStatement;
  retainedEarnings: RetainedEarningsStatement;
  /** Asset, loan, prepayment and dividend records, reconciled to the ledger. */
  subledgers: Records;
  disclosures: {
    /** The calculation basis of every interest accrual. */
    interest: InterestAccrual[];
    openingAdjustments: OpeningEquityAdjustment[];
  };
  /** Dividends declared by accepted transactions, from their inputs. */
  dividendsDeclared: Cents;
  invariants: InvariantResult[];
}

export interface ReportInput {
  /** Opening balances after the explicit equity adjustments. */
  opening: Balances;
  openingAdjustments: readonly OpeningEquityAdjustment[];
  entries: readonly JournalEntry[];
  settings: ResolvedSettings;
  dividendsDeclared: Cents;
  records: Records;
}

export const INCOME_TAX_ENTRY_ID = 'system:income-tax';
export const TAX_RECLASSIFICATION_ENTRY_ID = 'system:income-tax-receivable';

// ---- income statement ------------------------------------------------------------------------

/** Which optional accounts and cash flow lines a business uses: an opening balance or a journal line. */
export interface Usage { accounts: ReadonlySet<AccountId>; cashFlows: ReadonlySet<CashFlowLineId> }

export function usageOf(opening: Balances, journal: readonly JournalEntry[]): Usage {
  const accounts = new Set<AccountId>(ACCOUNTS.filter((a) => opening[a.id] !== 0).map((a) => a.id));
  const cashFlows = new Set<CashFlowLineId>();
  for (const e of journal) for (const l of e.lines) { accounts.add(l.account); if (l.cashFlow) cashFlows.add(l.cashFlow); }
  return { accounts, cashFlows };
}

const ALL_USED: Usage = { accounts: new Set(ACCOUNTS.map((a) => a.id)), cashFlows: new Set(CASH_FLOW_LINES.map((l) => l.id)) };
const shownAccount = (u: Usage) => (a: (typeof ACCOUNTS)[number]) => !a.optional || u.accounts.has(a.id);

function isLines(b: Balances, group: IsGroup, u: Usage): AmountLine<AccountId>[] {
  // A contra revenue account (5E.3) is a deduction from revenue: total revenue is then net revenue.
  return ACCOUNTS.filter((a) => a.statement === 'IS' && a.isGroup === group && shownAccount(u)(a))
    .map((a) => ({ key: a.id, label: a.name, amount: a.classification === 'contraRevenue' ? -b[a.id] : b[a.id] }));
}

const sum = (xs: readonly { amount: Cents }[]) => xs.reduce((s, x) => s + x.amount, 0);

function incomeStatementOf(b: Balances, u: Usage = ALL_USED): IncomeStatement {
  const revenue = isLines(b, 'revenue', u);
  const costOfSales = isLines(b, 'costOfSales', u);
  const operatingExpenses = isLines(b, 'operatingExpense', u);
  const otherOperating = isLines(b, 'otherOperating', u);
  const nonOperatingExpenses = isLines(b, 'nonOperatingExpense', u);
  const incomeTax = isLines(b, 'incomeTax', u);
  const totalRevenue = sum(revenue);
  const totalCostOfSales = sum(costOfSales);
  const grossProfit = totalRevenue - totalCostOfSales;
  const totalOperatingExpenses = sum(operatingExpenses);
  const totalOtherOperating = sum(otherOperating);
  const operatingIncome = grossProfit - totalOperatingExpenses + totalOtherOperating;
  const totalNonOperatingExpenses = sum(nonOperatingExpenses);
  const pretaxIncome = operatingIncome - totalNonOperatingExpenses;
  const totalIncomeTax = sum(incomeTax);
  const netIncome = pretaxIncome - totalIncomeTax;
  return {
    revenue, totalRevenue, costOfSales, totalCostOfSales, grossProfit,
    operatingExpenses, totalOperatingExpenses, otherOperating, totalOtherOperating, operatingIncome,
    nonOperatingExpenses, totalNonOperatingExpenses, pretaxIncome,
    incomeTax, totalIncomeTax, netIncome,
  };
}

/** Pre-tax income from balances that do not yet include the tax entry. */
export function pretaxIncomeOf(b: Balances): Cents {
  return incomeStatementOf(b).pretaxIncome;
}

/** max(0, pre-tax income) × rate, rounded once; 0 with tax off (§4.3; no benefit on a loss, L3). */
export function incomeTaxFor(pretaxIncome: Cents, s: ResolvedSettings): Cents {
  if (!s.incomeTaxEnabled) return 0;
  return applyRatePpm(Math.max(0, pretaxIncome), s.incomeTaxRatePpm);
}

// ---- report ----------------------------------------------------------------------------------

export function buildReport(input: ReportInput): Report {
  const { opening, entries, settings, dividendsDeclared, records } = input;
  const pre = applyEntries(opening, entries);
  const tax = incomeTaxFor(pretaxIncomeOf(pre), settings);
  const journal: JournalEntry[] = [...entries];
  if (tax !== 0) {
    journal.push({
      id: INCOME_TAX_ENTRY_ID, transactionId: null, memo: 'Income tax for the period (current tax)', purpose: 'incomeTax', origin: 'system',
      lines: [
        { account: 'incomeTaxExpense', side: 'debit', amount: tax },
        { account: 'incomeTaxPayable', side: 'credit', amount: tax },
      ],
    });
  }
  const afterTax = applyEntries(pre, journal.slice(entries.length));
  if (afterTax.incomeTaxPayable < 0) {
    journal.push({
      id: TAX_RECLASSIFICATION_ENTRY_ID, transactionId: null, purpose: 'taxReclassification', origin: 'system',
      memo: 'Tax paid exceeds the tax for the period: the excess is recoverable',
      lines: [
        { account: 'incomeTaxReceivable', side: 'debit', amount: -afterTax.incomeTaxPayable },
        { account: 'incomeTaxPayable', side: 'credit', amount: -afterTax.incomeTaxPayable },
      ],
    });
  }
  const balances = applyEntries(pre, journal.slice(entries.length));
  const usage = usageOf(opening, journal);
  const shown = shownAccount(usage);

  // Trial balance: each account in the column of its actual side.
  const rows: TrialBalanceRow[] = ACCOUNTS.filter(shown).map((a) => {
    const d = asDebit(a.id, balances[a.id]);
    return { account: a.id, label: a.name, debit: d > 0 ? d : 0, credit: d < 0 ? -d : 0 };
  });
  const trialBalance: TrialBalance = {
    rows,
    totalDebits: rows.reduce((s, r) => s + r.debit, 0),
    totalCredits: rows.reduce((s, r) => s + r.credit, 0),
  };

  const incomeStatement = incomeStatementOf(balances, usage);
  const netIncome = incomeStatement.netIncome;

  // Balance sheet, current lines before noncurrent.
  const bsLine = (a: (typeof ACCOUNTS)[number]) => ({ key: a.id, label: a.name, amount: a.classification === 'contraAsset' || a.classification === 'contraEquity' ? -balances[a.id] : balances[a.id] });
  const inSection = (sec: string) => ACCOUNTS.filter((a) => a.section === sec && shown(a)).map(bsLine);
  const currentAssets = inSection('currentAsset');
  const noncurrentAssets = inSection('noncurrentAsset');
  const currentLiabilities = inSection('currentLiability');
  const noncurrentLiabilities = inSection('noncurrentLiability');
  const assets = [...currentAssets, ...noncurrentAssets];
  const liabilities = [...currentLiabilities, ...noncurrentLiabilities];
  const equity = ACCOUNTS.filter((a) => a.section === 'equity' && shown(a))
    .map((a) => (a.id === 'retainedEarnings' ? { key: a.id, label: a.name, amount: balances[a.id] + netIncome } : bsLine(a)));
  const totalAssets = sum(assets);
  const totalLiabilities = sum(liabilities);
  const totalEquity = sum(equity);
  const balanceSheet: BalanceSheet = {
    assets, totalCurrentAssets: sum(currentAssets), totalNoncurrentAssets: sum(noncurrentAssets), totalAssets,
    liabilities, totalCurrentLiabilities: sum(currentLiabilities), totalNoncurrentLiabilities: sum(noncurrentLiabilities), totalLiabilities,
    equity, totalEquity,
    totalLiabilitiesAndEquity: totalLiabilities + totalEquity,
  };

  // Retained earnings reconciliation: from the statement inputs, not the ledger balance.
  const reAdjust = input.openingAdjustments.filter((x) => x.account === 'retainedEarnings').reduce((t, x) => t + x.amount, 0);
  // From the journal, not the records: the records are reconciled to this figure separately (subledger-reconciliation).
  const treasuryReissuanceCharges = journal.filter((e) => e.purpose === 'treasuryReissuance')
    .reduce((t, e) => t + e.lines.filter((l) => l.account === 'retainedEarnings' && l.side === 'debit').reduce((u, l) => u + l.amount, 0), 0);
  const retainedEarnings: RetainedEarningsStatement = {
    openingAsStated: opening.retainedEarnings - reAdjust,
    openingAdjustments: reAdjust,
    opening: opening.retainedEarnings,
    netIncome,
    dividendsDeclared,
    treasuryReissuanceCharges,
    closing: opening.retainedEarnings + netIncome - dividendsDeclared - treasuryReissuanceCharges,
  };

  // Cash flow statement.
  const direct = new Map<CashFlowLineId, Cents>(CASH_FLOW_LINES.map((l) => [l.id, 0]));
  for (const e of journal) for (const l of e.lines) {
    if (l.cashFlow) direct.set(l.cashFlow, (direct.get(l.cashFlow) ?? 0) + signedDebit(l));
  }
  const directLines = (act: Activity) => CASH_FLOW_LINES.filter((l) => l.activity === act && (!l.optional || usage.cashFlows.has(l.id)))
    .map((l) => ({ key: l.id, label: l.label, amount: direct.get(l.id) ?? 0 }));
  // Indirect: the cash effect of each operating line (minus its signed debit), by account; an income statement
  // line whose cash belongs to another activity is taken back out of net income (ACCOUNTS_SPEC §3.2).
  const opEffect = new Map<AccountId, Cents>();
  const isAdjustment = new Map<AccountId, Cents>();
  for (const e of journal) for (const l of e.lines) {
    const act = lineActivityOf(l);
    if (act === null) continue;
    const eff = -signedDebit(l);
    if (account(l.account).statement === 'IS') { if (act !== 'operating') isAdjustment.set(l.account, (isAdjustment.get(l.account) ?? 0) - eff); }
    else if (act === 'operating') opEffect.set(l.account, (opEffect.get(l.account) ?? 0) + eff);
  }
  const grouped = (a: (typeof ACCOUNTS)[number]) => ACCOUNTS.filter((m) => m.indirectGroup === a.id);
  const noncashAdjustments = [
    ...ACCOUNTS.filter((a) => a.cashFlowRole === 'noncashAdjustment' && shown(a))
      .map((a) => ({ key: a.id, label: a.indirectLabel ?? a.name, amount: opEffect.get(a.id) ?? 0 })),
    ...ACCOUNTS.filter((a) => a.statement === 'IS' && a.lineActivity !== undefined && a.lineActivity !== 'operating' && shown(a))
      .map((a) => ({ key: a.id, label: a.indirectLabel ?? a.name, amount: isAdjustment.get(a.id) ?? 0 })),
  ];
  const workingCapital = ACCOUNTS.filter((a) => a.cashFlowRole === 'workingCapital' && !a.indirectGroup && shown(a))
    .map((a) => {
      const members = grouped(a);
      const amount = [a, ...members].reduce((t, m) => t + (opEffect.get(m.id) ?? 0), 0);
      const label = members.some(shown) ? a.indirectLabelGrouped ?? a.indirectLabel ?? a.name : a.indirectLabel ?? a.name;
      return { key: a.id, label, amount };
    });
  const operatingIndirectTotal = netIncome + sum(noncashAdjustments) + sum(workingCapital);
  const opDirect = directLines('operating');
  const inv = directLines('investing');
  const fin = directLines('financing');
  const investingTotal = sum(inv);
  const financingTotal = sum(fin);
  const netChange = operatingIndirectTotal + investingTotal + financingTotal;

  const items: NoncashActivity[] = [];
  for (const e of journal) {
    const f = entryFlows(e);
    const investing = f.implied.investing - f.direct.investing;
    const financing = f.implied.financing - f.direct.financing;
    if (investing !== 0 || financing !== 0) items.push({ entryId: e.id, memo: e.memo, investing, financing });
  }

  const cashFlow: CashFlowStatement = {
    operatingIndirect: { netIncome, noncashAdjustments, workingCapital, total: operatingIndirectTotal },
    operatingDirect: { lines: opDirect, total: sum(opDirect) },
    investing: { lines: inv, total: investingTotal },
    financing: { lines: fin, total: financingTotal },
    netChange,
    openingCash: opening.cash,
    closingCash: opening.cash + netChange,
    noncash: { items, investing: sum(items.map((i) => ({ amount: i.investing }))), financing: sum(items.map((i) => ({ amount: i.financing }))) },
    dividends: (() => {
      const period = records.dividends.filter((d) => d.origin === 'period');
      const declared = period.reduce((t, d) => t + d.declared, 0);
      const unpaidAtEnd = period.reduce((t, d) => t + d.unpaid, 0);
      return { declared, paidInCash: declared - unpaidAtEnd, unpaidAtEnd };
    })(),
  };

  const report: Report = {
    journal, balances, trialBalance, incomeStatement, balanceSheet, cashFlow, retainedEarnings,
    subledgers: records,
    disclosures: { interest: records.loans.flatMap((l) => l.accruals), openingAdjustments: [...input.openingAdjustments] },
    dividendsDeclared,
    invariants: [],
  };
  report.invariants = checkInvariants(report, settings);
  return report;
}

// ---- invariants ------------------------------------------------------------------------------

/**
 * The accounting identities (ACCOUNTING_LAB_SPEC §8). Each is recomputed
 * here from the report's own lines, so a statement whose total drifted
 * from its lines, or two statements that disagree, fail a check.
 */
export function checkInvariants(r: Report, s: ResolvedSettings): InvariantResult[] {
  const out: InvariantResult[] = [];
  const add = (id: InvariantId, ok: boolean, detail: string) => out.push({ id, ok, detail });
  const is = r.incomeStatement;
  const bs = r.balanceSheet;
  const cf = r.cashFlow;

  // Every figure is a safe integer number of cents.
  const figures: number[] = [
    ...Object.values(r.balances), r.trialBalance.totalDebits, r.trialBalance.totalCredits,
    is.totalRevenue, is.totalCostOfSales, is.grossProfit, is.totalOperatingExpenses, is.operatingIncome,
    is.totalNonOperatingExpenses, is.pretaxIncome, is.totalIncomeTax, is.netIncome,
    bs.totalAssets, bs.totalLiabilities, bs.totalEquity, bs.totalLiabilitiesAndEquity,
    cf.operatingIndirect.total, cf.operatingDirect.total, cf.investing.total, cf.financing.total,
    cf.netChange, cf.openingCash, cf.closingCash, cf.noncash.investing, cf.noncash.financing,
    r.retainedEarnings.closing,
  ];
  const unsafe = figures.filter((x) => !isCents(x)).length;
  add('safe-integers', unsafe === 0, unsafe === 0 ? 'every amount is a whole number of cents' : `${unsafe} amount(s) are not safe integers`);

  // Every entry balances and is structurally valid (including the engine's own).
  const bad = r.journal.filter((e) => validateEntry(e).length > 0);
  add('balanced-entries', bad.length === 0, bad.length === 0 ? `${r.journal.length} entries, each with debits = credits` : `invalid: ${bad.map((e) => e.id).join(', ')}`);

  add('trial-balance', r.trialBalance.totalDebits === r.trialBalance.totalCredits,
    `debits ${r.trialBalance.totalDebits} = credits ${r.trialBalance.totalCredits}`);

  // Every subtotal is the sum of its lines.
  const arith: [string, boolean][] = [
    ['revenue', is.totalRevenue === sum(is.revenue)],
    ['cost of sales', is.totalCostOfSales === sum(is.costOfSales)],
    ['gross profit', is.grossProfit === is.totalRevenue - is.totalCostOfSales],
    ['operating expenses', is.totalOperatingExpenses === sum(is.operatingExpenses)],
    ['other operating', is.totalOtherOperating === sum(is.otherOperating)],
    ['operating income', is.operatingIncome === is.grossProfit - is.totalOperatingExpenses + is.totalOtherOperating],
    ['non-operating', is.totalNonOperatingExpenses === sum(is.nonOperatingExpenses)],
    ['pre-tax income', is.pretaxIncome === is.operatingIncome - is.totalNonOperatingExpenses],
    ['income tax', is.totalIncomeTax === sum(is.incomeTax)],
    ['net income', is.netIncome === is.pretaxIncome - is.totalIncomeTax],
    ['total assets', bs.totalAssets === sum(bs.assets) && bs.totalAssets === bs.totalCurrentAssets + bs.totalNoncurrentAssets],
    ['current assets', bs.totalCurrentAssets === sum(bs.assets.filter((l) => account(l.key).section === 'currentAsset'))],
    ['total liabilities', bs.totalLiabilities === sum(bs.liabilities) && bs.totalLiabilities === bs.totalCurrentLiabilities + bs.totalNoncurrentLiabilities],
    ['current liabilities', bs.totalCurrentLiabilities === sum(bs.liabilities.filter((l) => account(l.key).section === 'currentLiability'))],
    ['retained earnings opening', r.retainedEarnings.opening === r.retainedEarnings.openingAsStated + r.retainedEarnings.openingAdjustments],
    ['dividend disclosure', r.cashFlow.dividends.declared === r.cashFlow.dividends.paidInCash + r.cashFlow.dividends.unpaidAtEnd],
    ['total equity', bs.totalEquity === sum(bs.equity)],
    ['liabilities and equity', bs.totalLiabilitiesAndEquity === bs.totalLiabilities + bs.totalEquity],
    ['operating (indirect)', cf.operatingIndirect.total === cf.operatingIndirect.netIncome + sum(cf.operatingIndirect.noncashAdjustments) + sum(cf.operatingIndirect.workingCapital)],
    ['operating (direct)', cf.operatingDirect.total === sum(cf.operatingDirect.lines)],
    ['investing', cf.investing.total === sum(cf.investing.lines)],
    ['financing', cf.financing.total === sum(cf.financing.lines)],
    ['closing cash', cf.closingCash === cf.openingCash + cf.netChange],
    ['trial balance debits', r.trialBalance.totalDebits === r.trialBalance.rows.reduce((t, x) => t + x.debit, 0)],
    ['trial balance credits', r.trialBalance.totalCredits === r.trialBalance.rows.reduce((t, x) => t + x.credit, 0)],
  ];
  const arithBad = arith.filter(([, ok]) => !ok).map(([n]) => n);
  add('statement-arithmetic', arithBad.length === 0, arithBad.length === 0 ? 'every subtotal equals the sum of its lines' : `mismatch: ${arithBad.join(', ')}`);

  add('accounting-equation', bs.totalAssets === bs.totalLiabilitiesAndEquity,
    `assets ${bs.totalAssets} = liabilities ${bs.totalLiabilities} + equity ${bs.totalEquity}`);

  const bsRe = bs.equity.find((l) => l.key === 'retainedEarnings')?.amount;
  // Phase 5E.2: the reconciliation's own arithmetic is checked too, so a treasury reissuance charge (or a dividend)
  // cannot be dropped from it while the closing figure is left in place.
  const reStmt = r.retainedEarnings;
  const reArithmetic = reStmt.closing === reStmt.opening + reStmt.netIncome - reStmt.dividendsDeclared - reStmt.treasuryReissuanceCharges;
  add('earnings-link', bsRe === reStmt.closing && reStmt.netIncome === is.netIncome && reArithmetic,
    `retained earnings ${r.retainedEarnings.opening} + net income ${is.netIncome} − dividends declared ${r.retainedEarnings.dividendsDeclared}${r.retainedEarnings.treasuryReissuanceCharges ? ` − treasury reissuance charges ${r.retainedEarnings.treasuryReissuanceCharges}` : ''} = ${r.retainedEarnings.closing}; balance sheet ${bsRe}`);

  const bsCash = bs.assets.find((l) => l.key === 'cash')?.amount;
  add('cash-link', cf.openingCash + cf.netChange === cf.closingCash && cf.closingCash === bsCash,
    `opening cash ${cf.openingCash} + net change ${cf.netChange} = ${cf.closingCash}; balance sheet cash ${bsCash}`);

  const allDirect = cf.operatingDirect.total + cf.investing.total + cf.financing.total;
  add('category-totals', cf.operatingIndirect.total + cf.investing.total + cf.financing.total === cf.netChange && allDirect === cf.netChange,
    `operating ${cf.operatingIndirect.total} + investing ${cf.investing.total} + financing ${cf.financing.total} = ${cf.netChange}`);

  add('method-agreement', cf.operatingIndirect.total === cf.operatingDirect.total,
    `indirect ${cf.operatingIndirect.total} = direct ${cf.operatingDirect.total}`);

  // Noncash activity moves no cash: what is not settled in investing is settled in financing.
  add('noncash-neutral', cf.noncash.investing + cf.noncash.financing === 0,
    `noncash investing ${cf.noncash.investing} + noncash financing ${cf.noncash.financing} = 0`);

  // Records reconcile to the ledger: in total, record by record against the journal, and the
  // dividends declared by transactions equal the declarations recorded this period.
  const recon = reconcileRecords(r.subledgers, r.balances, r.journal);
  const declaredRecords = r.subledgers.dividends.filter((d) => d.origin === 'period').reduce((t, d) => t + d.declared, 0);
  if (declaredRecords !== r.dividendsDeclared) recon.push(`dividends declared ${r.dividendsDeclared}, declarations recorded ${declaredRecords}`);
  if (r.retainedEarnings.dividendsDeclared !== r.dividendsDeclared) recon.push('retained earnings statement dividends differ from the declarations');
  if (r.retainedEarnings.treasuryReissuanceCharges !== r.subledgers.treasury.retainedEarningsCharged) recon.push(`treasury reissuance charges ${r.retainedEarnings.treasuryReissuanceCharges} in the journal, ${r.subledgers.treasury.retainedEarningsCharged} in the treasury record`);
  add('subledger-reconciliation', recon.length === 0,
    recon.length === 0 ? `${r.subledgers.assets.length} assets, ${r.subledgers.loans.length} loans, ${r.subledgers.prepaids.length} prepayments, ${r.subledgers.dividends.length} declarations reconcile to the ledger` : recon.join('; '));

  const expectedTax = incomeTaxFor(is.pretaxIncome, s);
  add('income-tax', is.totalIncomeTax === expectedTax,
    s.incomeTaxEnabled
      ? `tax ${is.totalIncomeTax} = max(0, ${is.pretaxIncome}) × ${s.incomeTaxRatePpm / 1e4}% rounded = ${expectedTax}`
      : `tax off: tax expense ${is.totalIncomeTax} = 0`);

  // Phase 5E.2. The allowance is a contra account: never negative, never more than the receivables it reduces
  // (ACCOUNTS_SPEC §4.3). Nothing clamps it: a transaction that would break this is refused.
  const ar = r.balances.accountsReceivable;
  const allowance = r.balances.allowanceForCreditLosses;
  add('allowance-bounds', allowance >= 0 && allowance <= ar,
    `0 ≤ allowance for credit losses ${allowance} ≤ gross receivables ${ar}`);

  // Treasury stock at cost and the paid-in capital from its reissuance are never negative.
  const ts = r.balances.treasuryStock;
  const apicT = r.balances.paidInCapitalTreasury;
  add('treasury-bounds', ts >= 0 && apicT >= 0,
    `treasury stock ${ts} ≥ 0; paid-in capital from treasury reissuance ${apicT} ≥ 0`);

  // Cash from a disposal is reported only in investing: the indirect method removes exactly the gain or loss, and
  // the depreciation add-back is exactly the period's depreciation expense (none of the depreciation a disposal removes).
  const lineOf = (k: AccountId) => cf.operatingIndirect.noncashAdjustments.find((l) => l.key === k)?.amount ?? 0;
  const gl = r.balances.gainLossOnDisposal;
  const dep = r.balances.depreciationExpense;
  add('gain-loss-neutrality', lineOf('gainLossOnDisposal') === -gl && lineOf('accumulatedDepreciation') === dep,
    `indirect adjustment ${lineOf('gainLossOnDisposal')} = −(gain or loss ${gl}); depreciation add-back ${lineOf('accumulatedDepreciation')} = depreciation expense ${dep}`);

  // Phase 5E.3. Inventory tracked by units is neither created nor destroyed: what is on hand is the opening
  // layers, plus purchases and returns, less sales (and, in cost, less write-downs). Every layer is a real
  // quantity: whole units, cost never negative, and no cost left in a layer without units.
  const inv = r.subledgers.inventory;
  const onHand = inventoryOnHand(inv);
  const sold = inv.sales.reduce((t, x) => ({ units: t.units + x.units, cost: t.cost + x.cost, retUnits: t.retUnits + x.returnedUnits, retCost: t.retCost + x.returnedCost }), { units: 0, cost: 0, retUnits: 0, retCost: 0 });
  const writtenDown = inv.writeDowns.reduce((t, w) => t + w.loss, 0);
  const layersOk = inv.layers.every((l) => Number.isInteger(l.units) && l.units >= 0 && isCents(l.cost) && l.cost >= 0 && (l.units > 0 || l.cost === 0));
  const salesOk = inv.sales.every((x) => x.returnedUnits >= 0 && x.returnedUnits <= x.units && x.returnedCost >= 0 && x.returnedCost <= x.cost
    && x.returnedRevenue >= 0 && x.returnedRevenue <= x.price && (x.returnedUnits < x.units || (x.returnedCost === x.cost && x.returnedRevenue === x.price)));
  const unitsOk = onHand.units === inv.opening.units + inv.purchased.units + sold.retUnits - sold.units;
  const costOk = onHand.cost === inv.opening.cost + inv.purchased.cost + sold.retCost - sold.cost - writtenDown;
  const modeOk = inv.mode === 'units' || (inv.layers.length === 0 && inv.sales.length === 0);
  add('inventory-conservation', layersOk && salesOk && unitsOk && costOk && modeOk,
    inv.mode === 'units'
      ? `on hand ${onHand.units} units, ${onHand.cost} = opening ${inv.opening.units} units, ${inv.opening.cost} + bought ${inv.purchased.units}, ${inv.purchased.cost} + returned ${sold.retUnits}, ${sold.retCost} − sold ${sold.units}, ${sold.cost} − written down ${writtenDown}`
      : 'inventory is not tracked by units: no layers');

  // Equipment and intangibles: nothing negative; the carrying amount never falls below salvage (depreciation and
  // amortization stop there, and an impairment lowers salvage with the carrying amount); schedules never overrun.
  const longLived = [...r.subledgers.assets, ...r.subledgers.intangibles];
  const badAssets = longLived.filter((a) => {
    const imp = a.accumulatedImpairment ?? 0;
    if (a.disposal) return a.cost !== 0 || a.accumulatedDepreciation !== 0 || imp !== 0;
    return a.cost < 0 || a.accumulatedDepreciation < 0 || imp < 0 || a.salvage < 0 || carryingAmount(a) < a.salvage
      || a.monthsTaken > a.scheduleMonths || (a.unitsTaken ?? 0) > (a.scheduleUnits ?? 0);
  }).map((a) => a.id);
  const badLand = r.subledgers.land.filter((l) => l.cost < 0).map((l) => l.id);
  add('long-lived-asset-bounds', badAssets.length === 0 && badLand.length === 0,
    badAssets.length + badLand.length === 0 ? `${longLived.length} depreciable or amortizable assets within cost and salvage; ${r.subledgers.land.length} land records, not depreciated` : `out of bounds: ${[...badAssets, ...badLand].join(', ')}`);

  // Amortization and impairment move no cash: each add-back equals its expense.
  const am = r.balances.amortizationExpense;
  const imp = r.balances.impairmentLoss;
  add('addback-neutrality', lineOf('accumulatedAmortization') === am && lineOf('accumulatedImpairment') === imp,
    `amortization add-back ${lineOf('accumulatedAmortization')} = amortization expense ${am}; impairment add-back ${lineOf('accumulatedImpairment')} = impairment loss ${imp}`);

  return out;
}

