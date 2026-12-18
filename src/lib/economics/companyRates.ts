// ============================================================
// economics/companyRates.ts — interest rate exposure for a Vantage company (Phase 6B).
//
// The Playground's rate engine (rates.ts, exposureChange) applied to one
// company's debt. What the company reports and what the student assumes are
// kept apart:
//   - the debt balance is reported (a filed figure, unchanged, with its date),
//     entered (a Vantage figure not matched to a filing, the sample included),
//     or hypothetical (typed here; the company's data is never changed);
//   - the floating-rate share and the pass-through are always the student's
//     assumptions. They are never inferred from the industry, the size of the
//     debt or the company's name, and nothing is calculated until both are
//     entered;
//   - assumptions are stamped with the company they were entered for and are
//     never applied to another company.
// The result is one year's change in interest expense on an unchanged
// principal. It changes nothing else: not WACC, the DCF, the share price,
// growth, or any saved assumption. An effect on net income is shown only when
// net income is available, a tax rate is supplied, and the debt and net income
// are from compatible periods.
// ============================================================
import { exposureChange, type Exposure } from './rates';
import { SHOCK_BP_BOUNDS, within, type ScenarioEntry, type ScenarioOutcome, type ScenarioReport } from './scenario';
import { daysBetween, parseIsoDate } from '../dates';
import type { FinancialGroup } from '../financialSector';

/** A figure as a filing has it: a value with its period-end date, withheld with a reason, or absent (no filing loaded). */
export type FiledFigure = { value: number; asOf: string } | { withheld: string } | null;

/** One company figure as Vantage holds it, with what the filing says (in the same display unit). */
export type FigureInputs = { inVantage: number | null; filed: FiledFigure };

export type FigureSource =
  | { kind: 'reported'; value: number; asOf: string }
  | { kind: 'entered'; value: number }
  | { kind: 'missing'; reason: string };

/** Reported only when the Vantage figure is the filed figure, unchanged. An edited or sample figure is "entered". */
export function figureSource(f: FigureInputs, label: string): FigureSource {
  if (f.inVantage === null || !Number.isFinite(f.inVantage)) {
    if (f.filed && 'withheld' in f.filed) return { kind: 'missing', reason: `${label} is withheld from the filing data: ${f.filed.withheld}.` };
    return { kind: 'missing', reason: `${label} is not entered in Vantage.` };
  }
  if (f.filed && 'value' in f.filed && Math.abs(f.inVantage - f.filed.value) <= 1e-9 * Math.max(1, Math.abs(f.filed.value))) {
    return { kind: 'reported', value: f.inVantage, asOf: f.filed.asOf };
  }
  return { kind: 'entered', value: f.inVantage };
}

/** Everything the experiment reads from Vantage. Money in the display unit, as Vantage holds it. */
export type CompanyRateBaseline = {
  /** Which company these figures belong to (see companyKeyOf). */
  companyKey: string;
  companyName: string | null;
  group: FinancialGroup | null;
  debt: FigureInputs;
  interestExpense: FigureInputs;
  netIncome: FigureInputs;
};

/** The student's assumptions for one company. Rates and shares are decimals; hypothetical debt is in the display unit. */
export type CompanyRateAssumptions = {
  /** The company these were entered for. Assumptions for another key are never applied. */
  companyKey: string | null;
  shockBp: number;
  floatingShare: number | null;
  passThrough: number | null;
  /** Use a hypothetical debt balance instead of the company's figure. */
  useHypotheticalDebt: boolean;
  hypotheticalDebt: number | null;
  /** Optional: only needed for the effect on net income. */
  taxRate: number | null;
};

export const DEFAULT_COMPANY_RATE_ASSUMPTIONS: CompanyRateAssumptions = {
  companyKey: null, shockBp: 100, floatingShare: null, passThrough: null, useHypotheticalDebt: false, hypotheticalDebt: null, taxRate: null,
};

/** A company's identity for the purpose of keeping assumptions apart: its ticker when filled from one, otherwise the figures typed or loaded in Vantage. */
export function companyKeyOf(ticker: string | null | undefined): string {
  return ticker ? `ticker:${ticker.toUpperCase()}` : 'vantage:manual';
}

/** Assumptions that may be applied to this company: its own, or a fresh set stamped with its key. */
export function assumptionsFor(a: CompanyRateAssumptions, companyKey: string): CompanyRateAssumptions {
  return a.companyKey === companyKey ? a : { ...DEFAULT_COMPANY_RATE_ASSUMPTIONS, companyKey };
}

/** Debt and net income further apart than this are not treated as one period (a quarter plus a filing lag). */
export const MAX_PERIOD_GAP_DAYS = 100;
export const TAX_BOUNDS = { min: 0, max: 0.6 } as const;

export type CompanyRateResult = {
  debt: { value: number; source: 'reported' | 'entered' | 'hypothetical'; asOf: string | null };
  exposure: Exposure;
  /** Interest expense as Vantage holds it, and the same with the change added (hypothetical, never reported). */
  interest: { baseline: FigureSource; scenario: number | null };
  /** After-tax effect on net income, when compatible; otherwise the reason it is not shown. */
  earnings: { state: 'shown'; baseline: number; scenario: number; change: number; source: 'reported' | 'entered'; taxRate: number }
    | { state: 'notShown'; reason: string };
  notices: string[];
};

/** Apply a benchmark change to one company. Pure; the baseline and the assumptions are not modified. */
export function companyRateScenario(b: CompanyRateBaseline, raw: CompanyRateAssumptions): ScenarioOutcome<CompanyRateResult> {
  if (b.group) {
    const what = b.group === 'bank' ? 'a bank' : b.group === 'insurer' ? 'an insurer' : 'a broker-dealer';
    return { state: 'unavailable', reason: `This company is ${what}. Interest rates move what it earns on its assets as well as what it pays, and much of its funding is not debt in the usual sense. This experiment models only interest expense on debt, so it is not applied.` };
  }
  // Another company's assumptions are never used: they start empty for this one.
  const a = assumptionsFor(raw, b.companyKey);
  const missing: string[] = [];
  if (!within(a.shockBp, SHOCK_BP_BOUNDS.min, SHOCK_BP_BOUNDS.max)) missing.push('a benchmark change between −500 and +500 basis points');
  if (!within(a.floatingShare, 0, 1)) missing.push('the share of debt at a floating rate (0% to 100%), which the filing data does not provide');
  if (!within(a.passThrough, 0, 1)) missing.push('the pass-through to the borrowing rate (0% to 100%)');

  const company = figureSource(b.debt, 'Total debt');
  let debt: CompanyRateResult['debt'] | null = null;
  if (a.useHypotheticalDebt || company.kind === 'missing') {
    if (within(a.hypotheticalDebt, 0, Number.MAX_VALUE)) debt = { value: a.hypotheticalDebt, source: 'hypothetical', asOf: null };
    else missing.push(company.kind === 'missing' ? `a hypothetical debt balance (${company.reason})` : 'a hypothetical debt balance');
  } else {
    debt = { value: company.value, source: company.kind, asOf: company.kind === 'reported' ? company.asOf : null };
  }
  if (a.taxRate !== null && !within(a.taxRate, TAX_BOUNDS.min, TAX_BOUNDS.max)) missing.push('a tax rate between 0% and 60%, or none');
  if (missing.length > 0 || !debt) return { state: 'needsInput', missing };

  const shock = { shockBp: a.shockBp, passThrough: a.passThrough as number };
  const exposure = exposureChange(debt.value, a.floatingShare as number, shock);

  const interestBase = figureSource(b.interestExpense, 'Interest expense');
  const interest = { baseline: interestBase, scenario: interestBase.kind === 'missing' ? null : interestBase.value + exposure.interestChange };

  const ni = figureSource(b.netIncome, 'Net income');
  let earnings: CompanyRateResult['earnings'];
  if (a.taxRate === null) earnings = { state: 'notShown', reason: 'Enter a tax rate to see the after-tax effect on net income. Interest is deductible, so the effect is smaller than the change in interest.' };
  else if (ni.kind === 'missing') earnings = { state: 'notShown', reason: ni.reason };
  else {
    const gap = periodGap(debt.asOf, ni.kind === 'reported' ? ni.asOf : null);
    if (gap !== null && gap > MAX_PERIOD_GAP_DAYS) {
      earnings = { state: 'notShown', reason: `The debt balance (${debt.asOf}) and net income (${(ni as { asOf: string }).asOf}) are from periods ${gap} days apart, so the change is not applied to that net income.` };
    } else {
      const change = -exposure.interestChange * (1 - a.taxRate);
      earnings = { state: 'shown', baseline: ni.value, scenario: ni.value + change, change, source: ni.kind, taxRate: a.taxRate };
    }
  }

  const notices: string[] = [];
  if (exposure.floatingDebt === 0 && a.shockBp !== 0) notices.push('With no floating-rate debt, this year’s interest expense does not change in the model. Fixed-rate debt would reprice only when refinanced, which is not modeled.');
  if (a.passThrough === 0 && a.shockBp !== 0 && exposure.floatingDebt > 0) notices.push('With no pass-through, the floating borrowing rate does not move even though the benchmark does.');
  if (debt.value === 0) notices.push('With no debt, there is no interest expense for a rate change to reach.');

  const result: CompanyRateResult = { debt, exposure, interest, earnings, notices };
  return { state: 'ready', result, report: companyRateReport(b, a, result) };
}

function periodGap(a: string | null, b: string | null): number | null {
  const x = parseIsoDate(a), y = parseIsoDate(b);
  return x && y ? Math.abs(daysBetween(x, y)) : null;
}

function companyRateReport(b: CompanyRateBaseline, a: CompanyRateAssumptions, r: CompanyRateResult): ScenarioReport {
  const debtEntry: ScenarioEntry = {
    key: 'debt', label: 'Total debt', value: r.debt.value, unit: 'money',
    provenance: r.debt.source === 'hypothetical' ? 'assumed' : r.debt.source,
    note: r.debt.source === 'reported' ? `balance sheet, ${r.debt.asOf}` : r.debt.source === 'entered' ? 'figure in Vantage, not matched to a filing' : 'hypothetical; the company’s data is unchanged',
  };
  const supplied: ScenarioEntry[] = [
    { key: 'shockBp', label: 'Benchmark change', value: a.shockBp, unit: 'bp', provenance: 'assumed' },
    { key: 'floatingShare', label: 'Share of debt at a floating rate', value: a.floatingShare, unit: 'share', provenance: 'assumed' },
    { key: 'passThrough', label: 'Pass-through to the borrowing rate', value: a.passThrough, unit: 'share', provenance: 'assumed' },
  ];
  if (r.debt.source === 'hypothetical') supplied.push(debtEntry);
  if (a.taxRate !== null) supplied.push({ key: 'taxRate', label: 'Tax rate', value: a.taxRate, unit: 'rate', provenance: 'assumed' });
  const constant: ScenarioEntry[] = [
    ...(r.debt.source === 'hypothetical' ? [] : [{ ...debtEntry, provenance: 'held' as const, note: `${debtEntry.note}; principal unchanged through the year` }]),
    { key: 'fixedRate', label: 'Rate on fixed-rate debt', value: null, unit: 'rate', provenance: 'held', note: 'unchanged until refinanced' },
    { key: 'spread', label: 'Credit spread', value: null, unit: 'rate', provenance: 'held' },
    { key: 'operations', label: 'Revenue, costs and everything else in the statements', value: null, unit: 'none', provenance: 'held' },
    { key: 'valuation', label: 'WACC, DCF, share price, growth and saved Vantage assumptions', value: null, unit: 'none', provenance: 'held', note: 'not changed by this experiment' },
  ];
  const calculated: ScenarioEntry[] = [
    { key: 'floatingDebt', label: 'Floating-rate debt', value: r.exposure.floatingDebt, unit: 'money', provenance: 'calculated' },
    { key: 'fixedDebt', label: 'Fixed-rate debt', value: r.exposure.fixedDebt, unit: 'money', provenance: 'calculated' },
    { key: 'interestChange', label: 'Change in annual interest expense', value: r.exposure.interestChange, unit: 'money', provenance: 'calculated' },
    { key: 'perBasisPoint', label: 'Change per basis point', value: r.exposure.perBasisPoint, unit: 'money', provenance: 'calculated' },
  ];
  if (r.interest.scenario !== null) calculated.push({ key: 'interestScenario', label: 'Interest expense with the change', value: r.interest.scenario, unit: 'money', provenance: 'calculated', note: 'hypothetical, not a reported figure' });
  if (r.earnings.state === 'shown') calculated.push({ key: 'netIncomeChange', label: 'After-tax effect on net income', value: r.earnings.change, unit: 'money', provenance: 'calculated', note: 'hypothetical' });
  return {
    module: 'vantage', shock: { kind: 'benchmarkRate', shockBp: a.shockBp },
    changed: [
      { key: 'benchmark', label: 'Benchmark rate', value: a.shockBp, unit: 'bp', provenance: 'assumed', note: 'the scenario' },
      { key: 'borrowingRate', label: 'Floating borrowing rate', value: r.exposure.borrowingRateChange, unit: 'rate', provenance: 'calculated', note: 'change: benchmark change × pass-through' },
    ],
    constant, supplied, calculated,
    cannot: [
      `What share of ${b.companyName ?? 'this company'}’s debt is floating: that is in the debt footnotes, not in the filing data Spire loads. The share here is your assumption.`,
      'When each loan resets, matures or is refinanced, and whether the company hedges with swaps, caps or floors.',
      'How the credit spread, revenue, costs or the share price would respond to the same change in rates.',
      'Whether the reported interest expense reflects the debt balance shown: the balance is at one date, the expense is for a year.',
    ],
  };
}
