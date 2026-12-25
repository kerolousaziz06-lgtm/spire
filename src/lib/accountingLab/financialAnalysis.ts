// ============================================================
// financialAnalysis.ts -- single-period financial analysis of a Lab
// business (Phase 5E.4B; ACCOUNTING_LAB_ANALYSIS_SPEC §3).
//
// Four layers, all deterministic and read only:
//
//   1. Metrics. The Vantage formulas and value states (src/lib/analysis.ts)
//      applied to an adapter over the engine's report. Vantage's health
//      ratings, verdicts, guideline bands and "what this tells you" texts are
//      not used: the Lab's businesses are fictional, and a rating would be a
//      universal health score. Lab additions: working capital, operating and
//      free cash flow, and average-balance variants labelled as such.
//   2. Attribution. A linear figure's change between two points of the same
//      replay is the sum of the per-step changes, each the difference between
//      consecutive engine reports, so it closes exactly. The part caused by
//      the engine's income tax entry is shown apart where it can be isolated.
//   3. Ratio decomposition (numerator first, order stated) and bridges, each
//      of which closes exactly against the statements.
//   4. Interpretation: a fixed table of rules. Each finding separates what
//      the figures show, the accounting relationship, a possible reading,
//      and the information the Lab does not have.
//
// Nothing here posts, saves or touches storage; every function takes
// reports or a replay and returns new values.
// ============================================================
import { ACCOUNTS, stateAt, type AccountId, type AmountLine, type Cents, type Report } from '../accounting';
import {
  assessEfficiency, assessLeverage, assessLiquidity, assessProfitability, STATE_LABEL,
  type CompanyInput, type Metric as VantageMetric, type ValueState,
} from '../analysis';
import { evaluate, loadScenario, type LabDocument, type LabRun, type LabScenario } from './document';
import { previewExperiment, type ChangeKind, type ExperimentContext, type ExperimentDefinition, type Values } from './experimentFramework';
import { fmtCents } from './view';

// ---- report fields -----------------------------------------------------------------------------

const lineOf = <K extends string>(lines: readonly AmountLine<K>[], key: K): Cents => lines.find((l) => l.key === key)?.amount ?? 0;
const bsAsset = (r: Report, k: AccountId) => lineOf(r.balanceSheet.assets, k);
const bsLiab = (r: Report, k: AccountId) => lineOf(r.balanceSheet.liabilities, k);
const bsEquity = (r: Report, k: AccountId) => lineOf(r.balanceSheet.equity, k);

export const interestExpenseOf = (r: Report): Cents => lineOf(r.incomeStatement.nonOperatingExpenses, 'interestExpense');
export const debtOf = (r: Report): Cents => bsLiab(r, 'notesPayableCurrent') + bsLiab(r, 'notesPayableNoncurrent');
export const workingCapitalOf = (r: Report): Cents => r.balanceSheet.totalCurrentAssets - r.balanceSheet.totalCurrentLiabilities;
/** Cash spent on property, equipment, land and intangibles (a positive amount). */
export const capexOf = (r: Report): Cents =>
  -(lineOf(r.cashFlow.investing.lines, 'purchaseOfEquipment') + lineOf(r.cashFlow.investing.lines, 'purchaseOfLand') + lineOf(r.cashFlow.investing.lines, 'purchaseOfIntangibles'));
export const freeCashFlowOf = (r: Report): Cents => r.cashFlow.operatingIndirect.total - capexOf(r);
const depreciationAmortizationOf = (r: Report): Cents =>
  lineOf(r.incomeStatement.operatingExpenses, 'depreciationExpense') + lineOf(r.incomeStatement.operatingExpenses, 'amortizationExpense');
const taxesPaidOf = (r: Report): Cents => -lineOf(r.cashFlow.operatingDirect.lines, 'incomeTaxesPaid');

/**
 * The report as Vantage's `CompanyInput` (ANALYSIS_SPEC §3.2). Amounts stay in integer cents: every
 * metric used is a ratio, so the unit cancels, and no amount is converted or rounded. Market fields are
 * empty, so no multiple is computed.
 */
export function labCompanyInput(r: Report): CompanyInput {
  const is = r.incomeStatement, bs = r.balanceSheet;
  return {
    revenue: is.totalRevenue, grossProfit: is.grossProfit, operatingIncome: is.operatingIncome, netIncome: is.netIncome,
    interestExpense: interestExpenseOf(r),
    totalAssets: bs.totalAssets, currentAssets: bs.totalCurrentAssets, inventory: bsAsset(r, 'inventory'), cash: bsAsset(r, 'cash'),
    totalLiabilities: bs.totalLiabilities, currentLiabilities: bs.totalCurrentLiabilities, totalDebt: debtOf(r), shareholdersEquity: bs.totalEquity,
    operatingCashFlow: r.cashFlow.operatingIndirect.total, capex: capexOf(r), depreciationAmortization: depreciationAmortizationOf(r),
    sharesOutstanding: null, sharePrice: null,
  };
}

// ---- layer 1: metrics --------------------------------------------------------------------------

export type MetricGroup = 'profitability' | 'liquidity' | 'leverage' | 'cashFlow' | 'efficiency';
export const METRIC_GROUPS: readonly { id: MetricGroup; label: string }[] = [
  { id: 'profitability', label: 'Profitability' },
  { id: 'liquidity', label: 'Liquidity and working capital' },
  { id: 'leverage', label: 'Leverage' },
  { id: 'cashFlow', label: 'Cash flow' },
  { id: 'efficiency', label: 'Efficiency' },
];

/** What a metric's figures are measured over: a flow since the opening, a balance at the point, or the average of the opening and that balance. */
export type Basis = 'flow' | 'ending' | 'flowOverEnding' | 'flowOverAverage' | 'endingOverEnding';
export const BASIS_LABEL: Record<Basis, string> = {
  flow: 'flow since the opening',
  ending: 'balance at this point',
  flowOverEnding: 'flow ÷ balance at this point',
  flowOverAverage: 'flow ÷ average of opening and this point',
  endingOverEnding: 'balances at this point',
};

export interface LabMetric {
  key: string;
  label: string;
  group: MetricGroup;
  basis: Basis;
  format: 'pct' | 'mult' | 'money';
  state: ValueState;
  /** For `available` only. A ratio as a plain number (0.25 is 25%); money in cents. */
  value: number | null;
  display: string;
  formula: string;
  /** Why the value is not available, meaningful or defined. */
  reason: string | null;
  /** The figures it was computed from, in cents. */
  inputs: { label: string; value: Cents }[];
  /** Where the formula comes from: Vantage's (reused) or the Lab's own. */
  source: 'vantage' | 'lab';
}

/** A ratio whose numerator and denominator are linear report figures, so it can be decomposed and attributed. */
export interface RatioSpec {
  key: string;
  label: string;
  group: MetricGroup;
  basis: Basis;
  format: 'pct' | 'mult';
  numerator: { label: string; read: (r: Report) => Cents };
  denominator: { label: string; read: (r: Report) => Cents };
  formula: string;
}

const N = {
  revenue: { label: 'Revenue', read: (r: Report) => r.incomeStatement.totalRevenue },
  grossProfit: { label: 'Gross profit', read: (r: Report) => r.incomeStatement.grossProfit },
  operatingIncome: { label: 'Operating income', read: (r: Report) => r.incomeStatement.operatingIncome },
  netIncome: { label: 'Net income', read: (r: Report) => r.incomeStatement.netIncome },
  interest: { label: 'Interest expense', read: interestExpenseOf },
  assets: { label: 'Total assets', read: (r: Report) => r.balanceSheet.totalAssets },
  equity: { label: 'Total equity', read: (r: Report) => r.balanceSheet.totalEquity },
  currentAssets: { label: 'Current assets', read: (r: Report) => r.balanceSheet.totalCurrentAssets },
  quickAssets: { label: 'Current assets less inventory', read: (r: Report) => r.balanceSheet.totalCurrentAssets - bsAsset(r, 'inventory') },
  cash: { label: 'Cash', read: (r: Report) => bsAsset(r, 'cash') },
  currentLiabilities: { label: 'Current liabilities', read: (r: Report) => r.balanceSheet.totalCurrentLiabilities },
  debt: { label: 'Notes payable (debt)', read: debtOf },
  operatingCash: { label: 'Operating cash flow', read: (r: Report) => r.cashFlow.operatingIndirect.total },
  freeCash: { label: 'Free cash flow', read: freeCashFlowOf },
};

/** The ending-basis ratios, with the Vantage key each matches. Order is display order within a group. */
export const RATIOS: readonly RatioSpec[] = [
  { key: 'grossMargin', label: 'Gross margin', group: 'profitability', basis: 'flow', format: 'pct', numerator: N.grossProfit, denominator: N.revenue, formula: 'Gross profit ÷ revenue' },
  { key: 'operatingMargin', label: 'Operating margin', group: 'profitability', basis: 'flow', format: 'pct', numerator: N.operatingIncome, denominator: N.revenue, formula: 'Operating income ÷ revenue' },
  { key: 'netMargin', label: 'Net margin', group: 'profitability', basis: 'flow', format: 'pct', numerator: N.netIncome, denominator: N.revenue, formula: 'Net income ÷ revenue' },
  { key: 'roa', label: 'Return on assets', group: 'profitability', basis: 'flowOverEnding', format: 'pct', numerator: N.netIncome, denominator: N.assets, formula: 'Net income ÷ total assets at this point' },
  { key: 'roe', label: 'Return on equity', group: 'profitability', basis: 'flowOverEnding', format: 'pct', numerator: N.netIncome, denominator: N.equity, formula: 'Net income ÷ total equity at this point' },
  { key: 'currentRatio', label: 'Current ratio', group: 'liquidity', basis: 'endingOverEnding', format: 'mult', numerator: N.currentAssets, denominator: N.currentLiabilities, formula: 'Current assets ÷ current liabilities' },
  { key: 'quickRatio', label: 'Quick ratio', group: 'liquidity', basis: 'endingOverEnding', format: 'mult', numerator: N.quickAssets, denominator: N.currentLiabilities, formula: '(Current assets − inventory) ÷ current liabilities' },
  { key: 'cashRatio', label: 'Cash ratio', group: 'liquidity', basis: 'endingOverEnding', format: 'mult', numerator: N.cash, denominator: N.currentLiabilities, formula: 'Cash ÷ current liabilities' },
  { key: 'debtToEquity', label: 'Debt to equity', group: 'leverage', basis: 'endingOverEnding', format: 'mult', numerator: N.debt, denominator: N.equity, formula: 'Notes payable ÷ total equity' },
  { key: 'debtToAssets', label: 'Debt to assets', group: 'leverage', basis: 'endingOverEnding', format: 'pct', numerator: N.debt, denominator: N.assets, formula: 'Notes payable ÷ total assets' },
  { key: 'interestCoverage', label: 'Interest coverage', group: 'leverage', basis: 'flow', format: 'mult', numerator: N.operatingIncome, denominator: N.interest, formula: 'Operating income ÷ interest expense' },
  { key: 'fcfMargin', label: 'Free cash flow margin', group: 'cashFlow', basis: 'flow', format: 'pct', numerator: N.freeCash, denominator: N.revenue, formula: '(Operating cash flow − capital expenditure) ÷ revenue' },
  { key: 'cashConversion', label: 'Cash conversion', group: 'cashFlow', basis: 'flow', format: 'mult', numerator: N.operatingCash, denominator: N.netIncome, formula: 'Operating cash flow ÷ net income' },
  { key: 'assetTurnover', label: 'Asset turnover', group: 'efficiency', basis: 'flowOverEnding', format: 'mult', numerator: N.revenue, denominator: N.assets, formula: 'Revenue ÷ total assets at this point' },
];
export const ratioSpec = (key: string): RatioSpec | undefined => RATIOS.find((x) => x.key === key);

export const fmtRatio = (x: number, f: 'pct' | 'mult') => (f === 'pct' ? `${(x * 100).toFixed(1)}%` : `${x.toFixed(2)}×`);
const fmtValue = (x: number, f: LabMetric['format']) => (f === 'money' ? fmtCents(x, { symbol: true }) : fmtRatio(x, f));

/**
 * Vantage reasons that assume a filed statement and do not fit the Lab, replaced by the Lab's own.
 * Each is matched on Vantage's exact text, so a change there shows up as a failing test, not a silent miss.
 */
const LAB_REASONS: { key: string; vantage: string; state: ValueState; text: string }[] = [
  { key: 'interestCoverage', vantage: 'Debt is reported but interest expense is zero; check the figure.', state: 'nd',
    text: 'No interest expense has been recorded (the loan may carry no interest, or none has been accrued yet), so there is no interest to cover.' },
  { key: 'interestCoverage', vantage: 'The company reports no interest expense, so there is no interest bill to cover. Not rated.', state: 'nd',
    text: 'No interest expense has been recorded, so there is no interest to cover.' },
];

function fromVantage(spec: RatioSpec, v: VantageMetric, r: Report): LabMetric {
  const inputs = [{ label: spec.numerator.label, value: spec.numerator.read(r) }, { label: spec.denominator.label, value: spec.denominator.read(r) }];
  const base = { key: spec.key, label: spec.label, group: spec.group, basis: spec.basis, format: spec.format, formula: spec.formula, inputs, source: 'vantage' as const };
  if (v.state === 'available' && v.value !== null) return { ...base, state: 'available', value: v.value, display: fmtRatio(v.value, spec.format), reason: null };
  const lab = LAB_REASONS.find((x) => x.key === spec.key && x.vantage === v.reason);
  const state = lab ? lab.state : v.state;
  return { ...base, state, value: null, display: STATE_LABEL[state as Exclude<ValueState, 'available'>], reason: lab ? lab.text : (v.reason ?? null) };
}

function money(key: string, label: string, group: MetricGroup, basis: Basis, value: Cents, formula: string, inputs: LabMetric['inputs']): LabMetric {
  return { key, label, group, basis, format: 'money', state: 'available', value, display: fmtCents(value, { symbol: true }), formula, reason: null, inputs, source: 'lab' };
}

/** An average-balance ratio: the flow over the mean of the opening and the current balance. */
function averaged(key: string, label: string, group: MetricGroup, format: 'pct' | 'mult', num: { label: string; value: Cents },
  open: Cents, close: Cents, balanceLabel: string, signed: boolean): LabMetric {
  const avg = (open + close) / 2;
  const inputs = [num, { label: `${balanceLabel} at the opening`, value: open }, { label: `${balanceLabel} at this point`, value: close }];
  const base = { key, label, group, basis: 'flowOverAverage' as const, format, formula: `${num.label} ÷ ((${balanceLabel.toLowerCase()} at the opening + at this point) ÷ 2)`, inputs, source: 'lab' as const };
  if (signed && (open <= 0 || close <= 0)) {
    return { ...base, state: 'nm', value: null, display: STATE_LABEL.nm, reason: `${balanceLabel} is zero or negative at the opening or at this point, so an average of the two has no normal reading.` };
  }
  if (avg <= 0) return { ...base, state: 'nd', value: null, display: STATE_LABEL.nd, reason: `The average of ${balanceLabel.toLowerCase()} is not above zero, so the ratio is not defined.` };
  const value = num.value / avg;
  return { ...base, state: 'available', value, display: fmtRatio(value, format), reason: null };
}

/**
 * Every metric of the report at one point. `opening` is the report of the opening position (the start of
 * the period), used only by the average-balance variants. Flows count everything recorded since the opening.
 */
export function labMetrics(r: Report, opening: Report): LabMetric[] {
  const c = labCompanyInput(r);
  const vantage = [...assessProfitability(c), ...assessLiquidity(c), ...assessLeverage(c), ...assessEfficiency(c)];
  const byKey = new Map(vantage.map((m) => [m.key, m]));
  const out: LabMetric[] = [];
  for (const spec of RATIOS) {
    const v = byKey.get(spec.key);
    if (!v) throw new Error(`Vantage metric ${spec.key} is missing`);
    out.push(fromVantage(spec, v, r));
  }
  const ni = { label: 'Net income', value: r.incomeStatement.netIncome };
  out.push(averaged('roaAverage', 'Return on average assets', 'profitability', 'pct', ni, opening.balanceSheet.totalAssets, r.balanceSheet.totalAssets, 'Total assets', false));
  out.push(averaged('roeAverage', 'Return on average equity', 'profitability', 'pct', ni, opening.balanceSheet.totalEquity, r.balanceSheet.totalEquity, 'Total equity', true));
  out.push(averaged('assetTurnoverAverage', 'Asset turnover on average assets', 'efficiency', 'mult', { label: 'Revenue', value: r.incomeStatement.totalRevenue }, opening.balanceSheet.totalAssets, r.balanceSheet.totalAssets, 'Total assets', false));
  out.push(money('workingCapital', 'Working capital', 'liquidity', 'ending', workingCapitalOf(r), 'Current assets − current liabilities',
    [{ label: 'Current assets', value: r.balanceSheet.totalCurrentAssets }, { label: 'Current liabilities', value: r.balanceSheet.totalCurrentLiabilities }]));
  out.push(money('operatingCashFlow', 'Operating cash flow', 'cashFlow', 'flow', r.cashFlow.operatingIndirect.total, 'From the cash flow statement',
    [{ label: 'Net income', value: r.incomeStatement.netIncome }]));
  out.push(money('freeCashFlow', 'Free cash flow', 'cashFlow', 'flow', freeCashFlowOf(r), 'Operating cash flow − capital expenditure',
    [{ label: 'Operating cash flow', value: r.cashFlow.operatingIndirect.total }, { label: 'Capital expenditure', value: capexOf(r) }]));
  return out;
}

/** Measures the Lab does not compute, and why (ANALYSIS_SPEC §3.2, §3.10). */
export const EXCLUDED_METRICS: readonly { label: string; reason: string }[] = [
  { label: 'Valuation multiples (P/E, EV/EBITDA, price to book)', reason: 'The Lab has no share price or share count, and a fictional business has no market value.' },
  { label: 'Return on invested capital', reason: 'It needs a tax rate assumption that is not defined for the Lab (CALCULATION_SPEC §3.3).' },
  { label: 'Days sales outstanding, days inventory, days payables', reason: 'The Lab records no dates; days would need an assumed 365-day year. They wait for dated mode (5E.5).' },
  { label: 'Growth rates and trends', reason: 'There is one period and no earlier one to grow from. Trends wait for dated mode (5E.5).' },
  { label: 'Health scores, credit ratings, default predictions (such as the Altman Z-score)', reason: 'Not provided: they would turn figures into a verdict the Lab cannot support.' },
  { label: 'Industry averages and benchmarks', reason: 'Not provided: the businesses are fictional and have no industry peers.' },
];

export const PERIOD_NOTE = 'Flows (revenue, profit, cash flows) are totals of everything recorded since the opening position, not a year. Ratios that divide a flow by a balance (returns, turnover) therefore grow with the activity recorded; they are not annual rates.';

// ---- layer 2: attribution ----------------------------------------------------------------------

export type FigureKey =
  | 'revenue' | 'grossProfit' | 'operatingIncome' | 'interestExpense' | 'pretaxIncome' | 'incomeTax' | 'netIncome'
  | 'cash' | 'operatingCash' | 'investingCash' | 'financingCash'
  | 'totalAssets' | 'totalLiabilities' | 'totalEquity' | 'retainedEarnings'
  | 'workingCapital' | 'receivables' | 'inventory' | 'payables' | 'debt' | 'taxPayable';

/** How the engine's recalculated income tax entry enters the figure: not at all, as minus the change in tax expense, as all of it, or mixed with other entries. */
type TaxEffect = 'none' | 'minusExpense' | 'expense' | 'mixed';

export interface FigureSpec { key: FigureKey; label: string; group: string; read: (r: Report) => Cents; tax: TaxEffect }

export const FIGURES: readonly FigureSpec[] = [
  { key: 'revenue', label: 'Revenue', group: 'Profit', read: (r) => r.incomeStatement.totalRevenue, tax: 'none' },
  { key: 'grossProfit', label: 'Gross profit', group: 'Profit', read: (r) => r.incomeStatement.grossProfit, tax: 'none' },
  { key: 'operatingIncome', label: 'Operating income', group: 'Profit', read: (r) => r.incomeStatement.operatingIncome, tax: 'none' },
  { key: 'interestExpense', label: 'Interest expense', group: 'Financing', read: interestExpenseOf, tax: 'none' },
  { key: 'pretaxIncome', label: 'Pre-tax income', group: 'Profit', read: (r) => r.incomeStatement.pretaxIncome, tax: 'none' },
  { key: 'incomeTax', label: 'Income tax expense', group: 'Tax', read: (r) => r.incomeStatement.totalIncomeTax, tax: 'expense' },
  { key: 'netIncome', label: 'Net income', group: 'Profit', read: (r) => r.incomeStatement.netIncome, tax: 'minusExpense' },
  { key: 'cash', label: 'Cash', group: 'Cash', read: (r) => r.cashFlow.closingCash, tax: 'none' },
  { key: 'operatingCash', label: 'Operating cash flow', group: 'Cash', read: (r) => r.cashFlow.operatingIndirect.total, tax: 'none' },
  { key: 'investingCash', label: 'Investing cash flow', group: 'Cash', read: (r) => r.cashFlow.investing.total, tax: 'none' },
  { key: 'financingCash', label: 'Financing cash flow', group: 'Cash', read: (r) => r.cashFlow.financing.total, tax: 'none' },
  { key: 'totalAssets', label: 'Total assets', group: 'Position', read: (r) => r.balanceSheet.totalAssets, tax: 'mixed' },
  { key: 'totalLiabilities', label: 'Total liabilities', group: 'Position', read: (r) => r.balanceSheet.totalLiabilities, tax: 'mixed' },
  { key: 'totalEquity', label: 'Total equity', group: 'Position', read: (r) => r.balanceSheet.totalEquity, tax: 'minusExpense' },
  { key: 'retainedEarnings', label: 'Retained earnings', group: 'Position', read: (r) => bsEquity(r, 'retainedEarnings'), tax: 'minusExpense' },
  { key: 'workingCapital', label: 'Working capital', group: 'Working capital', read: workingCapitalOf, tax: 'minusExpense' },
  { key: 'receivables', label: 'Receivables, net', group: 'Working capital', read: (r) => bsAsset(r, 'accountsReceivable') + bsAsset(r, 'allowanceForCreditLosses'), tax: 'none' },
  { key: 'inventory', label: 'Inventory', group: 'Working capital', read: (r) => bsAsset(r, 'inventory'), tax: 'none' },
  { key: 'payables', label: 'Accounts payable', group: 'Working capital', read: (r) => bsLiab(r, 'accountsPayable'), tax: 'none' },
  { key: 'debt', label: 'Notes payable (debt)', group: 'Financing', read: debtOf, tax: 'none' },
  { key: 'taxPayable', label: 'Income tax payable', group: 'Tax', read: (r) => bsLiab(r, 'incomeTaxPayable'), tax: 'mixed' },
];
export const figureSpec = (key: FigureKey): FigureSpec => FIGURES.find((f) => f.key === key)!;

export interface StepContribution {
  /** 1-based transaction number. */
  step: number;
  /** The whole change of the figure at this step: the report after it minus the report before it. */
  change: Cents;
  /** The part from the engine's income tax entry, recalculated after this transaction; null where it cannot be isolated. */
  taxPart: Cents | null;
}

export interface Attribution {
  figure: string;
  /** 0 is the opening position; k is the point after transaction k. */
  from: number;
  to: number;
  start: Cents;
  end: Cents;
  steps: StepContribution[];
}

export const reportAt = (run: LabRun, k: number): Report => stateAt(run, k).report;

/** Checks a range of points on a replay of n transactions. */
export function validRange(n: number, from: number, to: number): string | null {
  if (!Number.isInteger(from) || !Number.isInteger(to)) return 'The baseline and the current point must be whole transaction numbers.';
  if (from < 0 || to > n) return `The points must lie between the opening (0) and the last transaction (${n}).`;
  if (from > to) return 'The baseline must come before the current point.';
  return null;
}

/** Per-step changes of any linear figure between two points of one replay; they add up to end − start exactly. */
export function attribute(run: LabRun, from: number, to: number, read: (r: Report) => Cents, tax: TaxEffect = 'mixed', figure = ''): Attribution {
  const err = validRange(run.history.length, from, to);
  if (err) throw new Error(err);
  const steps: StepContribution[] = [];
  let prev = reportAt(run, from);
  for (let k = from + 1; k <= to; k++) {
    const cur = reportAt(run, k);
    const dTax = cur.incomeStatement.totalIncomeTax - prev.incomeStatement.totalIncomeTax;
    const taxPart = tax === 'none' ? 0 : tax === 'expense' ? dTax : tax === 'minusExpense' ? -dTax : null;
    steps.push({ step: k, change: read(cur) - read(prev), taxPart });
    prev = cur;
  }
  return { figure, from, to, start: read(reportAt(run, from)), end: read(reportAt(run, to)), steps };
}

export const attributeFigure = (run: LabRun, from: number, to: number, key: FigureKey): Attribution => {
  const f = figureSpec(key);
  return attribute(run, from, to, f.read, f.tax, f.label);
};

/** The accounting identity for one step: the change in assets equals the change in liabilities plus the change in equity. */
export function identityAt(run: LabRun, k: number): { assets: Cents; liabilities: Cents; equity: Cents } {
  const a = reportAt(run, k - 1).balanceSheet, b = reportAt(run, k).balanceSheet;
  return { assets: b.totalAssets - a.totalAssets, liabilities: b.totalLiabilities - a.totalLiabilities, equity: b.totalEquity - a.totalEquity };
}

export const IDENTITY_NOTE = 'A contribution is the change the engine recorded for that transaction: how the figure was built, an accounting effect. It does not say why the business made the decision or what it led to.';

// ---- layer 3a: ratio decomposition -------------------------------------------------------------

export type Decomposition =
  | { ok: true; r0: number; r1: number; n0: Cents; d0: Cents; n1: Cents; d1: Cents; numeratorEffect: number; denominatorEffect: number; total: number }
  | { ok: false; reason: string };

export const DECOMPOSITION_NOTE = 'Numerator first: the numerator effect is measured at the old denominator, then the denominator effect at the new numerator. The order is fixed; measuring the denominator first gives different terms with the same total.';

/** The single-ratio state used to decide whether a ratio may be decomposed: Vantage's, through labMetrics. */
function stateFor(spec: RatioSpec, r: Report, opening: Report): LabMetric {
  return labMetrics(r, opening).find((m) => m.key === spec.key)!;
}

/**
 * ΔR = ΔN ÷ D₀ + N₁ × (1 ÷ D₁ − 1 ÷ D₀) (ANALYSIS_SPEC §3.4). Refused when either ratio is not available
 * (zero denominator, negative equity and the other value states) or the denominator changes sign.
 */
export function decompose(spec: RatioSpec, a: Report, b: Report, openingA: Report, openingB: Report): Decomposition {
  const n0 = spec.numerator.read(a), d0 = spec.denominator.read(a), n1 = spec.numerator.read(b), d1 = spec.denominator.read(b);
  const ma = stateFor(spec, a, openingA), mb = stateFor(spec, b, openingB);
  if (ma.state !== 'available') return { ok: false, reason: `At the baseline the ${spec.label.toLowerCase()} is ${STATE_LABEL[ma.state as Exclude<ValueState, 'available'>].toLowerCase()}: ${ma.reason ?? ''}`.trim() };
  if (mb.state !== 'available') return { ok: false, reason: `At the current point the ${spec.label.toLowerCase()} is ${STATE_LABEL[mb.state as Exclude<ValueState, 'available'>].toLowerCase()}: ${mb.reason ?? ''}`.trim() };
  if (d0 === 0 || d1 === 0) return { ok: false, reason: `${spec.denominator.label} is zero at one of the two points, so the change cannot be split.` };
  if (Math.sign(d0) !== Math.sign(d1)) return { ok: false, reason: `${spec.denominator.label} changes sign between the two points, so the two ratios do not measure the same thing.` };
  return { ok: true, n0, d0, n1, d1, ...splitRatio(n0, d0, n1, d1) };
}

/** The two terms of ANALYSIS_SPEC §3.4 for nonzero denominators; numeratorEffect + denominatorEffect = r1 − r0 (up to floating point). */
export function splitRatio(n0: number, d0: number, n1: number, d1: number) {
  const r0 = n0 / d0, r1 = n1 / d1;
  return { r0, r1, numeratorEffect: (n1 - n0) / d0, denominatorEffect: n1 * (1 / d1 - 1 / d0), total: r1 - r0 };
}

/** Ratio after each step, in recorded order, and the change at each step. Order-dependent; refused if the ratio is not available at any point. */
export function sequentialRatio(run: LabRun, from: number, to: number, spec: RatioSpec):
  { ok: true; points: { step: number; ratio: number; change: number }[] } | { ok: false; reason: string } {
  const opening = reportAt(run, 0);
  const points: { step: number; ratio: number; change: number }[] = [];
  let prev: number | null = null;
  for (let k = from; k <= to; k++) {
    const m = stateFor(spec, reportAt(run, k), opening);
    if (m.state !== 'available' || m.value === null) {
      return { ok: false, reason: `The ${spec.label.toLowerCase()} is ${STATE_LABEL[m.state as Exclude<ValueState, 'available'>].toLowerCase()} ${k === 0 ? 'at the opening' : `after #${k}`}, so the steps cannot be compared in order.` };
    }
    const ratio = spec.numerator.read(reportAt(run, k)) / spec.denominator.read(reportAt(run, k));
    if (prev !== null) points.push({ step: k, ratio, change: ratio - prev });
    prev = ratio;
  }
  return { ok: true, points };
}

// ---- layer 3b: bridges -------------------------------------------------------------------------

export type BridgeId = 'cash' | 'netIncomeToOperatingCash' | 'equity' | 'retainedEarnings' | 'workingCapital' | 'netIncomeByTransaction';

export interface BridgeRow { label: string; amount: Cents; note?: string; step?: number; taxPart?: Cents | null }

export interface Bridge {
  id: BridgeId;
  title: string;
  startLabel: string;
  start: Cents;
  rows: BridgeRow[];
  endLabel: string;
  /** The end as the statements report it (not start plus rows). */
  end: Cents;
  /** start + Σ rows = end, exactly. */
  reconciles: boolean;
  source: string;
}

export const BRIDGES: readonly { id: BridgeId; title: string }[] = [
  { id: 'cash', title: 'Opening cash to closing cash' },
  { id: 'netIncomeToOperatingCash', title: 'Net income to operating cash flow' },
  { id: 'equity', title: 'Opening equity to closing equity' },
  { id: 'retainedEarnings', title: 'Retained earnings' },
  { id: 'workingCapital', title: 'Working capital' },
  { id: 'netIncomeByTransaction', title: 'Net income by transaction' },
];

/** Line-by-line differences of two statements' line lists, in the later list's order, then lines only in the earlier one; zero rows left out. */
function lineDiffs<K extends string>(a: readonly AmountLine<K>[], b: readonly AmountLine<K>[]): BridgeRow[] {
  const keys = [...b.map((l) => l.key), ...a.map((l) => l.key).filter((k) => !b.some((l) => l.key === k))];
  const label = (k: K) => (b.find((l) => l.key === k) ?? a.find((l) => l.key === k))!.label;
  return keys.map((k) => ({ label: label(k), amount: lineOf(b, k) - lineOf(a, k) })).filter((r) => r.amount !== 0);
}

const CURRENT = new Set(ACCOUNTS.filter((x) => x.section === 'currentAsset' || x.section === 'currentLiability').map((x) => x.id));

function close(id: BridgeId, startLabel: string, start: Cents, rows: BridgeRow[], endLabel: string, end: Cents, source: string): Bridge {
  const title = BRIDGES.find((b) => b.id === id)!.title;
  const sum = rows.reduce((s, r) => s + r.amount, 0);
  return { id, title, startLabel, start, rows, endLabel, end, reconciles: start + sum === end, source };
}

/** A bridge between two points of one replay (`from` before `to`); flows are the differences of the cumulative statements. */
export function bridge(run: LabRun, from: number, to: number, id: BridgeId): Bridge {
  const err = validRange(run.history.length, from, to);
  if (err) throw new Error(err);
  const a = reportAt(run, from), b = reportAt(run, to);
  const at = (k: number) => (k === 0 ? 'the opening' : `#${k}`);
  switch (id) {
    case 'cash': {
      const rows = [
        ...lineDiffs(a.cashFlow.operatingDirect.lines, b.cashFlow.operatingDirect.lines).map((r) => ({ ...r, note: 'Operating' })),
        ...lineDiffs(a.cashFlow.investing.lines, b.cashFlow.investing.lines).map((r) => ({ ...r, note: 'Investing' })),
        ...lineDiffs(a.cashFlow.financing.lines, b.cashFlow.financing.lines).map((r) => ({ ...r, note: 'Financing' })),
      ];
      return close(id, `Cash after ${at(from)}`, a.cashFlow.closingCash, rows, `Cash after ${at(to)}`, b.cashFlow.closingCash, 'Closing cash on the cash flow statement (direct method lines)');
    }
    case 'netIncomeToOperatingCash': {
      const ia = a.cashFlow.operatingIndirect, ib = b.cashFlow.operatingIndirect;
      const rows = [
        ...lineDiffs(ia.noncashAdjustments, ib.noncashAdjustments).map((r) => ({ ...r, note: 'No cash moved' })),
        ...lineDiffs(ia.workingCapital, ib.workingCapital).map((r) => ({ ...r, note: 'Working capital' })),
      ];
      return close(id, 'Net income', ib.netIncome - ia.netIncome, rows, 'Operating cash flow', ib.total - ia.total, 'Operating activities on the cash flow statement (indirect method)');
    }
    case 'equity': {
      const rea = a.retainedEarnings, reb = b.retainedEarnings;
      const rows: BridgeRow[] = [
        { label: 'Shares issued (common stock and paid-in capital)', amount: bsEquity(b, 'commonStockAndApic') - bsEquity(a, 'commonStockAndApic') },
        { label: 'Treasury stock bought (−) or reissued (+)', amount: (bsEquity(b, 'treasuryStock') - bsEquity(a, 'treasuryStock')) + (bsEquity(b, 'paidInCapitalTreasury') - bsEquity(a, 'paidInCapitalTreasury')) },
        { label: 'Net income (after the engine’s income tax entry)', amount: reb.netIncome - rea.netIncome },
        { label: 'Dividends declared', amount: -(reb.dividendsDeclared - rea.dividendsDeclared) },
        { label: 'Treasury shares reissued below cost, charged to retained earnings', amount: -(reb.treasuryReissuanceCharges - rea.treasuryReissuanceCharges) },
      ].filter((r) => r.amount !== 0);
      return close(id, `Equity after ${at(from)}`, a.balanceSheet.totalEquity, rows, `Equity after ${at(to)}`, b.balanceSheet.totalEquity, 'Total equity on the balance sheet');
    }
    case 'retainedEarnings': {
      const rea = a.retainedEarnings, reb = b.retainedEarnings;
      const rows: BridgeRow[] = [
        { label: 'Net income', amount: reb.netIncome - rea.netIncome },
        { label: 'Dividends declared', amount: -(reb.dividendsDeclared - rea.dividendsDeclared) },
        { label: 'Treasury shares reissued below cost', amount: -(reb.treasuryReissuanceCharges - rea.treasuryReissuanceCharges) },
      ].filter((r) => r.amount !== 0);
      return close(id, `Retained earnings after ${at(from)}`, rea.closing, rows, `Retained earnings after ${at(to)}`, reb.closing, 'Closing retained earnings (statement of retained earnings)');
    }
    case 'workingCapital': {
      const rows: BridgeRow[] = [];
      for (const acc of ACCOUNTS) {
        if (!CURRENT.has(acc.id)) continue;
        const isAsset = acc.section === 'currentAsset';
        const d = isAsset ? bsAsset(b, acc.id) - bsAsset(a, acc.id) : -(bsLiab(b, acc.id) - bsLiab(a, acc.id));
        if (d !== 0) rows.push({ label: acc.name, amount: d, note: isAsset ? 'Current asset' : 'Current liability (an increase lowers working capital)' });
      }
      return close(id, `Working capital after ${at(from)}`, workingCapitalOf(a), rows, `Working capital after ${at(to)}`, workingCapitalOf(b), 'Current assets − current liabilities on the balance sheet');
    }
    case 'netIncomeByTransaction': {
      const att = attributeFigure(run, from, to, 'netIncome');
      const rows = att.steps.filter((s) => s.change !== 0)
        .sort((x, y) => Math.abs(y.change) - Math.abs(x.change) || x.step - y.step)
        .map((s) => ({ label: `#${s.step}`, amount: s.change, step: s.step, taxPart: s.taxPart }));
      return close(id, `Net income after ${at(from)}`, att.start, rows, `Net income after ${at(to)}`, att.end, 'Net income on the income statement; largest contribution first');
    }
  }
}

// ---- layer 3c and 4: interpretation ------------------------------------------------------------

export type PartKind = 'observation' | 'relationship' | 'interpretation' | 'needed';
export const PART_LABEL: Record<PartKind, string> = {
  observation: 'What the figures show',
  relationship: 'Accounting relationship',
  interpretation: 'A possible reading',
  needed: 'What the Lab cannot tell you',
};

export interface Finding {
  id: string;
  title: string;
  /** Higher first; fixed per rule. */
  priority: number;
  parts: { kind: PartKind; text: string }[];
  /** The report figures the text quotes, so every sentence can be traced. */
  cites: { label: string; value: Cents }[];
}

const $ = (c: Cents) => fmtCents(Math.abs(c), { symbol: true });

/** Plain names for working capital lines of the indirect method. */
const WC_NAME: Partial<Record<AccountId, string>> = {
  accountsReceivable: 'Receivables', inventory: 'Inventory', prepaidExpenses: 'Prepaid expenses', incomeTaxReceivable: 'Income tax receivable',
  accountsPayable: 'Accounts payable', accruedLiabilities: 'Accrued liabilities', interestPayable: 'Interest payable',
  incomeTaxPayable: 'Income tax payable', deferredRevenue: 'Deferred revenue', customerDeposits: 'Customer deposits',
};

/** One working capital line of the indirect method, in words: its amount is its effect on operating cash. */
export function workingCapitalPhrase(key: AccountId, cashEffect: Cents): string {
  const acc = ACCOUNTS.find((a) => a.id === key);
  const name = WC_NAME[key] ?? acc?.name ?? key;
  const asset = acc ? acc.section === 'currentAsset' : true;
  if (asset) return cashEffect < 0 ? `${name} increased by ${$(cashEffect)} and absorbed that much operating cash.` : `${name} decreased by ${$(cashEffect)} and released that much operating cash.`;
  return cashEffect > 0 ? `${name} increased by ${$(cashEffect)}, so that much of the expense or revenue had not yet moved cash.` : `${name} decreased by ${$(cashEffect)}, which used that much operating cash.`;
}

export interface FindingContext {
  /** The baseline and current reports, on one replay. */
  a: Report;
  b: Report;
  /** The opening position of the replay. */
  opening: Report;
}

type Rule = { id: string; title: string; priority: number; run: (x: FindingContext) => Omit<Finding, 'id' | 'title' | 'priority'> | null };

const wcDiffs = (x: FindingContext) => {
  const a = x.a.cashFlow.operatingIndirect.workingCapital, b = x.b.cashFlow.operatingIndirect.workingCapital;
  const keys = [...new Set([...a.map((l) => l.key), ...b.map((l) => l.key)])];
  return keys.map((k) => ({ key: k, amount: lineOf(b, k) - lineOf(a, k) })).filter((l) => l.amount !== 0);
};
const d = (x: FindingContext, read: (r: Report) => Cents) => read(x.b) - read(x.a);
const NI = (r: Report) => r.incomeStatement.netIncome;
const OCF = (r: Report) => r.cashFlow.operatingIndirect.total;

// ---- why operating cash flow differs from net income (Phase 6C.2A.2, A-01) ----------------------

export type GapKind = 'workingCapital' | 'depreciationAmortization' | 'disposal' | 'otherNoncash';
export interface CashGap {
  netIncome: Cents;
  operatingCash: Cents;
  /** Operating cash flow − net income: exactly the sum of the groups. */
  gap: Cents;
  /** The indirect method's own lines, by kind, largest first; kinds that net to zero are left out. */
  groups: { kind: GapKind; amount: Cents }[];
  /** Kinds that lowered, and kinds that raised, operating cash relative to net income (both positive). */
  lowering: Cents;
  raising: Cents;
  /**
   * The one kind that accounts for MORE THAN HALF of everything pushing in the direction of the gap; null when
   * none does, or there is no gap. Kinds pushing the other way are offsets and are reported beside it.
   */
  main: GapKind | null;
}

/** Which kind each noncash line of the indirect method is. Every working capital line, credit losses included
 *  (the engine nets the allowance into receivables), is working capital, as the statement presents it. */
const gapKindOf = (key: AccountId): GapKind =>
  key === 'accumulatedDepreciation' || key === 'accumulatedAmortization' ? 'depreciationAmortization'
    : key === 'gainLossOnDisposal' ? 'disposal' : 'otherNoncash';

/** Splits operating cash flow less net income by kind of reconciling item. Reads the engine's lines; computes no accounting. */
export function cashGap(x: Pick<FindingContext, 'a' | 'b'>): CashGap {
  const ia = x.a.cashFlow.operatingIndirect, ib = x.b.cashFlow.operatingIndirect;
  const totals = new Map<GapKind, Cents>();
  const put = (kind: GapKind, amount: Cents) => totals.set(kind, (totals.get(kind) ?? 0) + amount);
  for (const [sign, side] of [[1, ib], [-1, ia]] as const) {
    for (const l of side.workingCapital) put('workingCapital', sign * l.amount);
    for (const l of side.noncashAdjustments) put(gapKindOf(l.key), sign * l.amount);
  }
  const groups = [...totals].map(([kind, amount]) => ({ kind, amount })).filter((g) => g.amount !== 0)
    .sort((p, q) => Math.abs(q.amount) - Math.abs(p.amount));
  const sumOf = (s: 1 | -1) => groups.filter((g) => Math.sign(g.amount) === s).reduce((t, g) => t + Math.abs(g.amount), 0);
  const lowering = sumOf(-1), raising = sumOf(1);
  const netIncome = NI(x.b) - NI(x.a), operatingCash = OCF(x.b) - OCF(x.a), gap = operatingCash - netIncome;
  const top = groups.find((g) => gap !== 0 && Math.sign(g.amount) === Math.sign(gap));
  return { netIncome, operatingCash, gap, groups, lowering, raising, main: top && Math.abs(top.amount) * 2 > (gap < 0 ? lowering : raising) ? top.kind : null };
}

const GAP_LABEL: Record<GapKind, string> = {
  workingCapital: 'working capital changes', depreciationAmortization: 'depreciation and amortization',
  disposal: 'gains and losses on disposals', otherNoncash: 'other noncash items',
};
const signed = (c: Cents) => `${c < 0 ? '−' : '+'}${$(c)}`;
const gapList = (gs: readonly { kind: GapKind; amount: Cents }[]) => gs.map((g) => `${GAP_LABEL[g.kind]} ${signed(g.amount)}`).join('; ');

export const RULES: readonly Rule[] = [
  {
    id: 'negativeCash', title: 'Cash is below zero', priority: 100,
    run: (x) => {
      const cash = x.b.cashFlow.closingCash;
      if (cash >= 0 || !x.b.invariants.every((i) => i.ok)) return null;
      return {
        parts: [
          { kind: 'observation', text: `Cash is −${$(cash)}.` },
          { kind: 'relationship', text: `The payments recorded exceed the cash the business had. The books still balance: all ${x.b.invariants.length} checks hold, so this is not an accounting error.` },
          { kind: 'interpretation', text: 'A real business would need an overdraft, a loan or new shares to pay this; the Lab records none of them unless you do.' },
          { kind: 'needed', text: 'Whether such funding would be available, and at what cost, is outside what the Lab models.' },
        ],
        cites: [{ label: 'Cash', value: cash }],
      };
    },
  },
  {
    id: 'negativeEquity', title: 'Liabilities exceed assets', priority: 95,
    run: (x) => {
      const e = x.b.balanceSheet.totalEquity;
      if (e >= 0) return null;
      return {
        parts: [
          { kind: 'observation', text: `Total equity is −${$(e)}: liabilities of ${$(x.b.balanceSheet.totalLiabilities)} exceed assets of ${$(x.b.balanceSheet.totalAssets)}.` },
          { kind: 'relationship', text: 'Ratios that divide by equity (return on equity, debt to equity) are not meaningful while equity is negative, so they are not shown as numbers.' },
          { kind: 'needed', text: 'What the owners or lenders would do next is outside what the Lab models.' },
        ],
        cites: [{ label: 'Total equity', value: e }, { label: 'Total liabilities', value: x.b.balanceSheet.totalLiabilities }, { label: 'Total assets', value: x.b.balanceSheet.totalAssets }],
      };
    },
  },
  {
    id: 'profitWithoutCash', title: 'Profit but operating cash went out', priority: 90,
    run: (x) => {
      const ni = d(x, NI), ocf = d(x, OCF);
      if (!(ni > 0 && ocf < 0)) return null;
      // Every reason comes from the statement's own reconciling items; the main one is named by cashGap's rule.
      const g = cashGap(x);
      const wc = g.groups.find((k) => k.kind === 'workingCapital')?.amount ?? 0;
      const gain = g.groups.find((k) => k.kind === 'disposal')?.amount ?? 0;
      const all = wcDiffs(x), lines = wc < 0 ? all.filter((l) => l.amount < 0).sort((p, q) => p.amount - q.amount).slice(0, 2) : [];
      const offsets = g.groups.filter((k) => k.amount > 0);
      const share = g.main === null ? '' : (() => {
        const amount = Math.abs(g.groups.find((k) => k.kind === g.main)!.amount);
        return amount === g.lowering ? `all of the ${$(g.lowering)}` : `${$(amount)} of the ${$(g.lowering)}`;
      })();
      return {
        parts: [
          { kind: 'observation', text: `Net income was ${$(ni)} while operating activities used ${$(ocf)}.` },
          ...lines.map((l) => ({ kind: 'relationship' as const, text: workingCapitalPhrase(l.key, l.amount) })),
          ...(lines.length > 0 && all.length > lines.length ? [{ kind: 'relationship' as const, text: `Together, all working capital changes lowered operating cash by ${$(wc)}.` }] : []),
          ...(gain < 0 ? [{ kind: 'relationship' as const, text: `A net gain of ${$(gain)} on disposals is part of net income, but any cash from the sale is counted under investing activities, so it is taken out of operating cash flow.` }] : []),
          ...(offsets.length ? [{ kind: 'relationship' as const, text: `Working the other way: ${gapList(offsets)}.` }] : []),
          { kind: 'interpretation', text:
            g.main === 'workingCapital' ? `Working capital is ${share} that lowered operating cash below net income: revenue or costs were recorded in a different period from the cash.`
            : g.main === 'disposal' ? `The disposal gain is ${share} that lowered operating cash below net income. That is not a timing difference: the sale is an investing activity.`
            : `No single kind of item is more than half of the ${$(g.lowering)} that lowered operating cash below net income: ${gapList(g.groups.filter((k) => k.amount < 0))}.` },
          { kind: 'needed', text: wc < 0
            ? 'When cash tied up in working capital comes back depends on customers and suppliers, which the Lab does not model.'
            : 'Whether other assets will be sold later is a decision these statements do not show.' },
        ],
        cites: [{ label: 'Net income', value: ni }, { label: 'Operating cash flow', value: ocf }, ...lines.map((l) => ({ label: `Working capital line (${WC_NAME[l.key] ?? l.key})`, value: l.amount })),
          ...g.groups.map((k) => ({ label: `Reconciling items: ${GAP_LABEL[k.kind]}`, value: k.amount }))],
      };
    },
  },
  {
    id: 'netLoss', title: 'A net loss', priority: 85,
    run: (x) => {
      const ni = d(x, NI);
      if (ni >= 0) return null;
      const exp = [...x.b.incomeStatement.costOfSales, ...x.b.incomeStatement.operatingExpenses, ...x.b.incomeStatement.nonOperatingExpenses]
        .map((l) => {
          const before = [...x.a.incomeStatement.costOfSales, ...x.a.incomeStatement.operatingExpenses, ...x.a.incomeStatement.nonOperatingExpenses].find((m) => m.key === l.key)?.amount ?? 0;
          return { label: l.label, amount: l.amount - before };
        })
        .filter((l) => l.amount > 0).sort((p, q) => q.amount - p.amount).slice(0, 2);
      return {
        parts: [
          { kind: 'observation', text: `The business recorded a net loss of ${$(ni)}.` },
          ...(exp.length ? [{ kind: 'relationship' as const, text: `The largest expenses were ${exp.map((e) => `${e.label.toLowerCase()} (${$(e.amount)})`).join(' and ')}, against revenue of ${$(d(x, (r) => r.incomeStatement.totalRevenue))}.` }] : []),
          { kind: 'needed', text: 'Whether the loss continues depends on later periods, which the single-period Lab does not record.' },
        ],
        cites: [{ label: 'Net income', value: ni }, ...exp.map((e) => ({ label: e.label, value: e.amount }))],
      };
    },
  },
  {
    id: 'interestNotCovered', title: 'Operating income below interest', priority: 80,
    run: (x) => {
      const oi = d(x, (r) => r.incomeStatement.operatingIncome), int = d(x, interestExpenseOf);
      if (!(int > 0 && oi < int)) return null;
      return {
        parts: [
          { kind: 'observation', text: `Operating income of ${oi < 0 ? '−' : ''}${$(oi)} did not cover interest expense of ${$(int)}.` },
          { kind: 'relationship', text: 'Interest is a financing cost: it is recorded below operating income, so the gap reduced pre-tax income.' },
          { kind: 'needed', text: 'Whether the debt can be serviced depends on future cash flows, which the Lab does not forecast.' },
        ],
        cites: [{ label: 'Operating income', value: oi }, { label: 'Interest expense', value: int }],
      };
    },
  },
  {
    id: 'dividendsOverIncome', title: 'Dividends above net income', priority: 70,
    run: (x) => {
      const div = x.b.retainedEarnings.dividendsDeclared - x.a.retainedEarnings.dividendsDeclared, ni = d(x, NI);
      if (!(div > 0 && div > ni)) return null;
      const re = x.b.retainedEarnings.closing - x.a.retainedEarnings.closing;
      return {
        parts: [
          { kind: 'observation', text: ni >= 0 ? `Dividends of ${$(div)} exceeded net income of ${$(ni)}; retained earnings fell ${$(re)}.` : `Dividends of ${$(div)} were declared with a net loss of ${$(ni)}; retained earnings fell ${$(re)}.` },
          { kind: 'relationship', text: 'Retained earnings rise with net income and fall with dividends declared, so paying out more than was earned reduces them.' },
          { kind: 'needed', text: 'Whether a dividend of this size is permitted depends on law and agreements the Lab does not model.' },
        ],
        cites: [{ label: 'Dividends declared', value: div }, { label: 'Net income', value: ni }, { label: 'Change in retained earnings', value: re }],
      };
    },
  },
  {
    id: 'financingOverOperations', title: 'More cash from financing than from operations', priority: 60,
    run: (x) => {
      const fin = d(x, (r) => r.cashFlow.financing.total), ocf = d(x, OCF);
      if (!(fin > 0 && ocf !== 0 && fin > ocf)) return null;
      return {
        parts: [
          { kind: 'observation', text: `More cash came from financing (${$(fin)}) than from operations (${ocf < 0 ? '−' : ''}${$(ocf)}).` },
          { kind: 'relationship', text: 'Borrowing and issuing shares bring cash in without revenue; they appear under financing activities, not in profit.' },
          { kind: 'interpretation', text: 'Part of the period’s spending was funded by lenders or owners rather than by operations. This describes the sources of cash, not a judgement on them.' },
          { kind: 'needed', text: 'The cost and terms of that funding beyond what was recorded are outside the Lab.' },
        ],
        cites: [{ label: 'Financing cash flow', value: fin }, { label: 'Operating cash flow', value: ocf }],
      };
    },
  },
  {
    id: 'receivablesRose', title: 'Receivables rose', priority: 55,
    run: (x) => {
      const ar = d(x, (r) => bsAsset(r, 'accountsReceivable') + bsAsset(r, 'allowanceForCreditLosses'));
      if (ar <= 0) return null;
      const allowance = -bsAsset(x.b, 'allowanceForCreditLosses');
      return {
        parts: [
          { kind: 'observation', text: `Receivables, net of the allowance, increased by ${$(ar)}.` },
          { kind: 'relationship', text: `Receivables increased and absorbed operating cash: ${$(ar)} of revenue, net of expected credit losses, had not been collected in cash.` },
          { kind: 'interpretation', text: 'Sales on credit grew faster than collections in this period.' },
          { kind: 'needed', text: allowance > 0
            ? `Whether they will be collected depends on the customers, which the Lab does not model; the allowance of ${$(allowance)} is your estimate.`
            : 'Whether they will be collected depends on the customers, which the Lab does not model; no allowance for credit losses has been estimated.' },
        ],
        cites: [{ label: 'Change in receivables, net', value: ar }, { label: 'Allowance for credit losses', value: allowance }],
      };
    },
  },
  {
    id: 'inventoryRose', title: 'Inventory rose', priority: 52,
    run: (x) => {
      const inv = d(x, (r) => bsAsset(r, 'inventory'));
      if (inv <= 0) return null;
      return {
        parts: [
          { kind: 'observation', text: `Inventory increased by ${$(inv)}.` },
          { kind: 'relationship', text: 'Inventory increased and absorbed operating cash (or created a payable): goods bought and not yet sold are an asset, not an expense.' },
          { kind: 'needed', text: 'Whether, when and at what price the goods will be sold is outside what the Lab models.' },
        ],
        cites: [{ label: 'Change in inventory', value: inv }],
      };
    },
  },
  {
    id: 'cashAhead', title: 'Cash received ahead of revenue', priority: 50,
    run: (x) => {
      const adv = d(x, (r) => bsLiab(r, 'deferredRevenue') + bsLiab(r, 'customerDeposits'));
      if (adv <= 0) return null;
      return {
        parts: [
          { kind: 'observation', text: `Deferred revenue and customer deposits increased by ${$(adv)}.` },
          { kind: 'relationship', text: 'Cash received before the service is provided is a liability, not revenue; it raised operating cash without raising profit.' },
          { kind: 'needed', text: 'The Lab assumes the service will be provided as recorded; it does not model cancellations beyond the refunds you record.' },
        ],
        cites: [{ label: 'Change in deferred revenue and deposits', value: adv }],
      };
    },
  },
  {
    id: 'taxTiming', title: 'Income tax expensed and paid', priority: 45,
    run: (x) => {
      const exp = d(x, (r) => r.incomeStatement.totalIncomeTax), paid = d(x, taxesPaidOf);
      if (exp <= 0 || exp === paid) return null;
      const owed = exp - paid;
      return {
        parts: [
          { kind: 'observation', text: `Income tax expense was ${$(exp)}; taxes paid were ${$(paid)}.` },
          { kind: 'relationship', text: owed > 0
            ? `The engine recalculates the tax after every transaction. The ${$(owed)} not yet paid is income tax payable, so operating cash is ${$(owed)} higher than if it had been paid.`
            : `Taxes paid exceeded the expense by ${$(owed)}; the engine shows the overpayment as income tax receivable.` },
          { kind: 'needed', text: 'Tax is simplified: one rate on pre-tax income, no deferred tax. When the rest is paid is a payment decision, not a measurement.' },
        ],
        cites: [{ label: 'Income tax expense', value: exp }, { label: 'Income taxes paid', value: paid }],
      };
    },
  },
  {
    id: 'noncashExpenses', title: 'Expenses that used no cash in the period', priority: 40,
    run: (x) => {
      const a = x.a.cashFlow.operatingIndirect.noncashAdjustments, b = x.b.cashFlow.operatingIndirect.noncashAdjustments;
      const lines = b.map((l) => ({ kind: gapKindOf(l.key), label: l.label, amount: l.amount - lineOf(a, l.key) })).filter((l) => l.amount > 0);
      const total = lines.reduce((s, l) => s + l.amount, 0);
      if (total <= 0) return null;
      const has = (k: GapKind) => lines.some((l) => l.kind === k);
      const loss = lines.find((l) => l.kind === 'disposal');
      return {
        parts: [
          { kind: 'observation', text: `${lines.map((l) => (l.kind === 'disposal' ? `a net loss of ${$(l.amount)} on disposals` : `${l.label} of ${$(l.amount)}`)).join(' and ').replace(/^a/, 'A')} reduced net income without using operating cash in the period.` },
          ...(has('depreciationAmortization') ? [{ kind: 'relationship' as const, text: 'The cash for an asset is spent when it is bought (investing activities); depreciation and amortization spread its cost over its use, so they are added back to reach operating cash flow.' }] : []),
          ...(has('otherNoncash') ? [{ kind: 'relationship' as const, text: 'An impairment writes an asset down to a lower value. No cash moves when it is recorded, so it is added back.' }] : []),
          ...(loss ? [{ kind: 'relationship' as const, text: 'A disposal loss compares what the sale brought in with the asset’s carrying amount. Any cash from the sale is counted under investing activities, so the loss is added back.' }] : []),
        ],
        cites: lines.map((l) => ({ label: l.label, value: l.amount })),
      };
    },
  },
  {
    id: 'profitAndCash', title: 'Profit and cash over the period', priority: 20,
    run: (x) => {
      const ni = d(x, NI), ocf = d(x, OCF), inv = d(x, (r) => r.cashFlow.investing.total), fin = d(x, (r) => r.cashFlow.financing.total);
      const cash = d(x, (r) => r.cashFlow.closingCash);
      if (ni === 0 && cash === 0 && ocf === 0) return null;
      const g = cashGap(x);
      const sgn = (c: Cents) => `${c < 0 ? '−' : ''}${$(c)}`;
      return {
        parts: [
          { kind: 'observation', text: `Net income was ${sgn(ni)}. Cash changed by ${sgn(cash)}: operating ${sgn(ocf)}, investing ${sgn(inv)}, financing ${sgn(fin)}.` },
          { kind: 'relationship', text: ni !== ocf
            ? `Operating cash flow differs from net income by ${sgn(ocf - ni)}: ${gapList(g.groups)}.`
            : g.groups.length > 0 ? `Operating cash flow equals net income here because the items between them cancel out: ${gapList(g.groups)}.`
            : 'Operating cash flow equals net income here: working capital changes net to zero and there is no noncash item or disposal gain between them.' },
        ],
        cites: [{ label: 'Net income', value: ni }, { label: 'Change in cash', value: cash }, { label: 'Operating cash flow', value: ocf }, { label: 'Investing cash flow', value: inv }, { label: 'Financing cash flow', value: fin }],
      };
    },
  },
];

/** Every rule that holds between the two reports, highest priority first. */
export function findings(x: FindingContext): Finding[] {
  const out: Finding[] = [];
  for (const r of RULES) {
    const f = r.run(x);
    if (f) out.push({ id: r.id, title: r.title, priority: r.priority, ...f });
  }
  return out.sort((p, q) => q.priority - p.priority);
}

/** Words the analysis never uses: ratings, advice and predictions (ANALYSIS_SPEC §3.9, Phase 5D content rules). */
export const ANALYSIS_BANNED = /\b(healthy|unhealthy|strong|weak|safe|risky|bankrupt\w*|buy|sell|always|never|better|worse|good|bad|improve[sd]?|optimal|best|worst|distress\w*|fail\w*|danger\w*|red flag)\b/i;

// ---- comparing two documents -------------------------------------------------------------------

export interface MetricComparison { key: string; label: string; format: LabMetric['format']; a: LabMetric; b: LabMetric; difference: number | null }

/** Metrics of two reports side by side; a difference only where both values are available. */
export function compareMetrics(a: Report, openingA: Report, b: Report, openingB: Report): MetricComparison[] {
  const ma = labMetrics(a, openingA), mb = labMetrics(b, openingB);
  return ma.map((x, i) => ({
    key: x.key, label: x.label, format: x.format, a: x, b: mb[i],
    difference: x.state === 'available' && mb[i].state === 'available' && x.value !== null && mb[i].value !== null ? mb[i].value! - x.value : null,
  }));
}

export const formatMetricValue = fmtValue;

// ---- experiment and scenario comparisons (read only) -------------------------------------------

export interface ComparedSide {
  label: string;
  /** GAAP standing of an experiment column, or 'recorded' / 'scenario'. */
  standing: string;
  doc: LabDocument;
  report: Report;
  opening: Report;
}

export interface Comparison {
  baseline: ComparedSide;
  other: ComparedSide;
  /** What separates the two: real activity, measurement, a counterfactual, or payment timing. */
  change: ChangeKind;
  note: string;
}

export const COMPARISON_NOTE: Record<ChangeKind, string> = {
  activity: 'The two record different activity: differences come from what was done, not from how it is measured.',
  measurement: 'The two record identical activity: every difference comes from how that activity is measured.',
  counterfactual: 'The other column is a comparison only, not GAAP. It shows the figures under a treatment that is not allowed, and it stays out of your business.',
  timing: 'The two record the same activity and the same expense: they differ only in when cash is paid.',
};

const side = (label: string, standing: string, doc: LabDocument): ComparedSide | null => {
  const e = evaluate(doc);
  if (!e.ok) return null;
  return { label, standing, doc, report: e.run.final.report, opening: e.run.initial.report };
};

/**
 * Two columns of an experiment preview, for analysis. The preview is built exactly as the Experiments
 * workspace builds it (same values, same named baseline); nothing is applied.
 */
export function experimentColumnsComparison(def: ExperimentDefinition, values: Values, ctx: ExperimentContext, baselineId: string, otherId: string):
  { ok: true; comparison: Comparison } | { ok: false; reason: string } {
  const p = previewExperiment(def, values, baselineId, ctx);
  if (!p.ok) return { ok: false, reason: p.errors.join(' ') };
  const colA = p.columns.find((c) => c.variant.id === p.baseline), colB = p.columns.find((c) => c.variant.id === otherId);
  if (!colA || !colB) return { ok: false, reason: 'That column is not part of this experiment.' };
  if (!colA.ok) return { ok: false, reason: `${colA.variant.label} is refused by the engine: ${colA.reasons.join(' ')}` };
  if (!colB.ok) return { ok: false, reason: `${colB.variant.label} is refused by the engine: ${colB.reasons.join(' ')}` };
  const a = side(colA.variant.label, colA.variant.standing, colA.doc), b = side(colB.variant.label, colB.variant.standing, colB.doc);
  if (!a || !b) return { ok: false, reason: 'A column could not be replayed.' };
  // The kind of change: the other column's, unless only the baseline is the counterfactual or timing column.
  const change: ChangeKind = colB.variant.change === 'counterfactual' || colA.variant.change === 'counterfactual' ? 'counterfactual'
    : colB.variant.change !== 'measurement' ? colB.variant.change : colA.variant.change;
  return { ok: true, comparison: { baseline: a, other: b, change, note: COMPARISON_NOTE[change] } };
}

/** How many transactions two documents share from the start (the branch point of a scenario). */
export function sharedPrefix(a: LabDocument, b: LabDocument): number {
  let k = 0;
  while (k < a.transactions.length && k < b.transactions.length && JSON.stringify(a.transactions[k]) === JSON.stringify(b.transactions[k])) k++;
  return k;
}

/** Your business against a saved scenario; the scenario is the baseline unless `businessFirst`. */
export function scenarioComparison(doc: LabDocument, s: LabScenario, businessFirst = false):
  { ok: true; comparison: Comparison; shared: number } | { ok: false; reason: string } {
  const loaded = loadScenario(s);
  if (!loaded.ok) return { ok: false, reason: loaded.message };
  const sc = side(`Scenario “${s.name}”`, 'scenario', loaded.doc), mine = side('Your business', 'recorded', doc);
  if (!sc || !mine) return { ok: false, reason: 'One of the two could not be replayed.' };
  const sameSettings = JSON.stringify(loaded.doc.settings) === JSON.stringify(doc.settings);
  const sameOpening = JSON.stringify(loaded.doc.opening) === JSON.stringify(doc.opening);
  const shared = sharedPrefix(loaded.doc, doc);
  const sameTx = shared === doc.transactions.length && shared === loaded.doc.transactions.length;
  // Identical transactions and opening under different settings (a cost flow): a measurement difference. Anything else: activity.
  const change: ChangeKind = sameTx && sameOpening && !sameSettings ? 'measurement' : 'activity';
  const origin = s.parent ? ` (the scenario branched from “${s.parent.name}” after #${s.parent.step})` : '';
  const note = sameTx && sameOpening && sameSettings ? 'The two are identical: the same opening, settings and transactions.'
    : change === 'measurement' ? `${COMPARISON_NOTE.measurement} Only the settings differ.`
    : `${COMPARISON_NOTE.activity} They share the first ${shared} transaction${shared === 1 ? '' : 's'}${origin}.${sameOpening && sameSettings ? '' : ' The opening position or the settings differ as well.'}`;
  return { ok: true, comparison: businessFirst ? { baseline: mine, other: sc, change, note } : { baseline: sc, other: mine, change, note }, shared };
}
