// ============================================================
// economics/rates.ts — interest rates and monetary policy (Phase 6A).
//
// A company's debt is split into fixed-rate and floating-rate parts. The
// floating contractual rate is a benchmark rate plus a credit spread. A
// change in the benchmark (in basis points) reaches the floating
// contractual rate through an explicit pass-through share; fixed-rate debt
// is unaffected because nothing is refinanced inside the year. Everything
// is annual, the principal is unchanged, and the effect is immediate:
// these are the model's assumptions, stated on screen, not a description
// of how any real company or central bank behaves.
// ============================================================
import { available, bpToRate, compute, notDefined, range, type EconVariable, type Measure, type Outcome, type Values } from './core';

/** A borrower's debt, reusable by later modules (the shape of a future cross-module scenario). */
export type DebtProfile = {
  /** Outstanding principal, dollars. */
  totalDebt: number;
  /** Share of the principal at a floating rate, 0..1. */
  floatingShare: number;
  /** Contractual rate on the fixed-rate part, a decimal. */
  fixedRate: number;
  /** The benchmark the floating rate resets from (for example a policy-linked reference rate), a decimal. */
  benchmarkRate: number;
  /** The borrower's credit spread over the benchmark, a decimal. */
  floatingSpread: number;
};

/** A change in the benchmark and how much of it reaches the floating contractual rate. */
export type RateShock = {
  /** Change in the benchmark, basis points (+25 = a quarter of a percentage point). */
  shockBp: number;
  /** Share of the benchmark change passed through to the floating contractual rate, 0..1. */
  passThrough: number;
};

export type RateEffect = {
  fixedDebt: number;
  floatingDebt: number;
  benchmarkBefore: number;
  benchmarkAfter: number;
  /** The change in the floating contractual (borrowing) rate: shock × pass-through. */
  borrowingRateChange: number;
  floatingRateBefore: number;
  floatingRateAfter: number;
  fixedInterest: number;
  floatingInterestBefore: number;
  floatingInterestAfter: number;
  interestBefore: number;
  interestAfter: number;
  interestChange: number;
  /** Interest ÷ principal: the average borrowing cost. Not defined without debt. */
  averageRateBefore: Measure;
  averageRateAfter: Measure;
  /** Annual interest change for each 1 bp move in the benchmark (floating principal × pass-through ÷ 10,000). */
  perBasisPoint: number;
  notices: string[];
};

/**
 * The transmission step every rate scenario shares (Phase 6B): how much of a benchmark change reaches a borrowing rate.
 * shock (bp ÷ 10,000) × pass-through. The Playground, Vantage and M&A all call this one function.
 */
export function borrowingRateChangeOf(s: RateShock): number {
  return bpToRate(s.shockBp) * s.passThrough;
}

/** Fixed and floating parts of a principal and the change in one year's interest on it. Any money unit, used consistently. */
export type Exposure = { fixedDebt: number; floatingDebt: number; borrowingRateChange: number; interestChange: number; perBasisPoint: number };

/** The rate engine's core without rate levels: only the floating part reprices, by the pass-through share of the shock. */
export function exposureChange(totalDebt: number, floatingShare: number, s: RateShock): Exposure {
  const floatingDebt = totalDebt * floatingShare;
  const fixedDebt = totalDebt - floatingDebt;
  const borrowingRateChange = borrowingRateChangeOf(s);
  return { fixedDebt, floatingDebt, borrowingRateChange, interestChange: floatingDebt * borrowingRateChange, perBasisPoint: floatingDebt * s.passThrough / 10000 };
}

/** The effect of a benchmark change on one year's interest expense. Inputs are assumed valid (see RATE_VARIABLES). */
export function rateShockEffect(d: DebtProfile, s: RateShock): RateEffect {
  const { floatingDebt, fixedDebt, borrowingRateChange, perBasisPoint } = exposureChange(d.totalDebt, d.floatingShare, s);
  const shock = bpToRate(s.shockBp);
  const floatingRateBefore = d.benchmarkRate + d.floatingSpread;
  const floatingRateAfter = floatingRateBefore + borrowingRateChange;
  const fixedInterest = fixedDebt * d.fixedRate;
  const floatingInterestBefore = floatingDebt * floatingRateBefore;
  const floatingInterestAfter = floatingDebt * floatingRateAfter;
  const interestBefore = fixedInterest + floatingInterestBefore;
  const interestAfter = fixedInterest + floatingInterestAfter;
  const benchmarkAfter = d.benchmarkRate + shock;
  const notices: string[] = [];
  if (benchmarkAfter < 0) notices.push('The benchmark would be below zero. Negative benchmarks have occurred in some economies; many loan agreements set a floor at zero, which this model does not apply.');
  if (floatingRateAfter < 0 && floatingDebt > 0) notices.push('The floating contractual rate would be below zero, so the lender would be paying interest. Loan floors that prevent this are not modeled.');
  if (floatingDebt === 0 && s.shockBp !== 0) notices.push('All the debt is at a fixed rate, so in this model the benchmark change does not reach this year’s interest expense. It would matter at refinancing, which is not modeled.');
  if (s.passThrough === 0 && s.shockBp !== 0 && floatingDebt > 0) notices.push('With no pass-through, the floating contractual rate does not move even though the benchmark does.');
  const avg = (interest: number): Measure => (d.totalDebt > 0 ? available(interest / d.totalDebt) : notDefined('There is no debt, so there is no average borrowing cost.'));
  return {
    fixedDebt, floatingDebt, benchmarkBefore: d.benchmarkRate, benchmarkAfter, borrowingRateChange,
    floatingRateBefore, floatingRateAfter, fixedInterest, floatingInterestBefore, floatingInterestAfter,
    interestBefore, interestAfter, interestChange: interestAfter - interestBefore,
    averageRateBefore: avg(interestBefore), averageRateAfter: avg(interestAfter),
    perBasisPoint, notices,
  };
}

/** Annual interest expense across a range of benchmark changes (for the chart). Linear in the shock. */
export function interestCurve(d: DebtProfile, passThrough: number, fromBp: number, toBp: number, points = 25): { bp: number; interest: number }[] {
  return range(fromBp, toBp, points).map((bp) => ({ bp, interest: rateShockEffect(d, { shockBp: bp, passThrough }).interestAfter }));
}

export const RATE_VARIABLES: EconVariable[] = [
  { key: 'shockBp', label: 'Benchmark rate change', unit: 'bp', min: -500, max: 500, step: 5, default: 25, primary: true,
    help: 'A change in the benchmark the floating rate is linked to. 100 basis points = 1 percentage point.' },
  { key: 'floatingShare', label: 'Share of debt at a floating rate', unit: 'percent', min: 0, max: 1, step: 0.01, default: 0.6, primary: true,
    help: 'Floating-rate debt resets with the benchmark; fixed-rate debt keeps its contractual rate until it is refinanced.' },
  { key: 'totalDebtMillions', label: 'Outstanding debt', unit: 'millions', min: 0, max: 10000, step: 10, default: 1000, primary: true,
    help: 'The principal, assumed unchanged through the year.' },
  { key: 'passThrough', label: 'Pass-through to the borrowing rate', unit: 'percent', min: 0, max: 1, step: 0.05, default: 1, primary: true,
    help: 'How much of the benchmark change reaches the floating contractual rate within the year. 100% = one for one.' },
  { key: 'benchmarkRate', label: 'Benchmark rate before the change', unit: 'percent', min: -0.01, max: 0.15, step: 0.0005, default: 0.04, primary: false,
    help: 'An illustrative reference rate, not a current market rate.' },
  { key: 'floatingSpread', label: 'Credit spread on floating debt', unit: 'percent', min: 0, max: 0.1, step: 0.0005, default: 0.0175, primary: false,
    help: 'The borrower’s margin over the benchmark, set by its loan agreement. Held constant here.' },
  { key: 'fixedRate', label: 'Rate on fixed-rate debt', unit: 'percent', min: 0, max: 0.2, step: 0.0005, default: 0.05, primary: false,
    help: 'The contractual rate agreed when the fixed-rate debt was issued.' },
];

export function debtProfileOf(v: Values): DebtProfile {
  return { totalDebt: v.totalDebtMillions * 1e6, floatingShare: v.floatingShare, fixedRate: v.fixedRate, benchmarkRate: v.benchmarkRate, floatingSpread: v.floatingSpread };
}

export type RatesResult = { profile: DebtProfile; shock: RateShock; effect: RateEffect; curve: { bp: number; interest: number }[] };

export function runRates(values: Values): Outcome<RatesResult> {
  return compute(RATE_VARIABLES, values, (v) => {
    const profile = debtProfileOf(v);
    const shock = { shockBp: v.shockBp, passThrough: v.passThrough };
    return { profile, shock, effect: rateShockEffect(profile, shock), curve: interestCurve(profile, v.passThrough, -500, 500, 41) };
  });
}

export const RATE_ASSUMPTIONS = [
  'One year of interest on an unchanged principal; no repayments, new borrowing or refinancing.',
  'The benchmark change reaches the floating contractual rate immediately, in the share set by pass-through. Real loans reset on set dates (for example every three months), so part of a year may pass at the old rate.',
  'Fixed-rate debt keeps its rate. A change in rates would affect it when it is refinanced, which is outside this one-year view.',
  'The credit spread is held constant. In practice spreads can widen or narrow as conditions and the borrower’s credit change.',
  'No hedging. Interest rate swaps, caps and floors can change a company’s exposure; none is modeled.',
  'No loan floors. Many agreements stop the benchmark or the rate from falling below zero.',
  'Interest expense only: no tax effect, no change in revenue or costs, and no effect on the value of the debt.',
];

export const RATE_DEFINITIONS = [
  'Basis point: one hundredth of a percentage point. 25 bp = 0.25 percentage point = 0.0025 as a decimal.',
  'Benchmark rate: a reference rate that floating-rate loans are linked to. A central bank’s policy rate influences benchmarks, but a benchmark is not the rate a company pays.',
  'Contractual borrowing rate: the rate in the loan agreement, here the benchmark plus the borrower’s credit spread for floating-rate debt, or the agreed rate for fixed-rate debt.',
  'Pass-through: the share of a benchmark change that reaches the borrowing rate.',
];
