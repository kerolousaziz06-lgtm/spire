// ============================================================
// economics/inflation.ts — inflation and purchasing power (Phase 6A).
//
// A nominal amount grows at a constant nominal return; prices grow at a
// constant assumed inflation rate. Exact compounding throughout, and the
// exact real return (1 + nominal) / (1 + inflation) − 1, reused from the
// retirement engine (retirement.ts, verified in verify:scenarios) rather
// than duplicated. The inflation rate is an assumption the student sets,
// not observed inflation and not a forecast.
// ============================================================
import { realReturn, toReal } from '../retirement';
import { compute, type EconVariable, type Outcome, type Values } from './core';

export type InflationInputs = {
  /** Starting amount, dollars. */
  amount: number;
  /** Assumed annual inflation, a decimal (negative = deflation). */
  inflation: number;
  /** Annual nominal return on the savings or investment, a decimal. */
  nominalReturn: number;
  /** Whole years. */
  years: number;
};

export type InflationPoint = { year: number; nominal: number; real: number; cashNominal: number; cashReal: number; priceLevel: number };

export type InflationResult = {
  inputs: InflationInputs;
  /** Amount × (1 + nominal)^years. */
  nominalFuture: number;
  /** The nominal future value in today’s purchasing power: ÷ (1 + inflation)^years. */
  realFuture: number;
  /** (1 + nominal) / (1 + inflation) − 1, per year. */
  realReturn: number;
  /** Cumulative real growth over the horizon: realFuture / amount − 1 (0 when the amount is 0). */
  realGrowth: number;
  /** Cash earning nothing keeps its nominal value… */
  cashNominal: number;
  /** …but its purchasing power is amount ÷ (1 + inflation)^years. */
  cashReal: number;
  /** Change in the purchasing power of a dollar held as cash: 1 / (1 + inflation)^years − 1. */
  purchasingPowerChange: number;
  /** Prices after `years`: (1 + inflation)^years (1 = today). */
  priceLevel: number;
  path: InflationPoint[];
  notices: string[];
};

export function inflationEffect(x: InflationInputs): InflationResult {
  const grow = (t: number) => x.amount * Math.pow(1 + x.nominalReturn, t);
  const path: InflationPoint[] = Array.from({ length: x.years + 1 }, (_, t) => ({
    year: t, nominal: grow(t), real: toReal(grow(t), t, x.inflation), cashNominal: x.amount, cashReal: toReal(x.amount, t, x.inflation), priceLevel: Math.pow(1 + x.inflation, t),
  }));
  const end = path[x.years];
  const r = realReturn(x.nominalReturn, x.inflation);
  const notices: string[] = [];
  if (x.inflation < 0) notices.push('Prices fall each year (deflation), so a dollar held as cash buys more over time.');
  if (x.nominalReturn === x.inflation) notices.push('The nominal return equals inflation, so purchasing power is unchanged: the real return is exactly 0%.');
  return {
    inputs: x, nominalFuture: end.nominal, realFuture: end.real, realReturn: r,
    realGrowth: x.amount > 0 ? end.real / x.amount - 1 : 0,
    cashNominal: x.amount, cashReal: end.cashReal, purchasingPowerChange: 1 / end.priceLevel - 1, priceLevel: end.priceLevel, path, notices,
  };
}

export const INFLATION_VARIABLES: EconVariable[] = [
  { key: 'inflation', label: 'Assumed inflation per year', unit: 'percent', min: -0.05, max: 0.2, step: 0.001, default: 0.03, primary: true,
    help: 'An assumption you set, held constant every year. It is not measured inflation and not a forecast.' },
  { key: 'nominalReturn', label: 'Nominal return per year', unit: 'percent', min: -0.1, max: 0.2, step: 0.001, default: 0.04, primary: true,
    help: 'What the savings or investment earns in dollars, before considering prices. Constant every year here.' },
  { key: 'years', label: 'Time horizon', unit: 'years', min: 0, max: 60, step: 1, default: 10, integer: true, primary: true,
    help: 'Whole years, compounded once a year.' },
  { key: 'amount', label: 'Starting amount', unit: 'dollars', min: 0, max: 10_000_000, step: 100, default: 10000, primary: true,
    help: 'Dollars today.' },
];

export function runInflation(values: Values): Outcome<InflationResult> {
  return compute(INFLATION_VARIABLES, values, (v) => inflationEffect({ amount: v.amount, inflation: v.inflation, nominalReturn: v.nominalReturn, years: v.years }));
}

export const INFLATION_ASSUMPTIONS = [
  'Inflation and the nominal return are constant every year. Actual inflation and returns vary from year to year.',
  'Compounding is annual. Taxes and fees are not deducted.',
  'Purchasing power is measured against a single average price level. Individual prices (rent, food, tuition) can change at very different rates from the average.',
  'The inflation rate is an assumption. Observed inflation is measured after the fact from price indexes (for example the consumer price index); forecasts are estimates made by others. Neither is used here.',
];

export const INFLATION_DEFINITIONS = [
  'Nominal value: dollars as they will be counted in the future.',
  'Real value (today’s purchasing power): the future dollars divided by how much prices have risen, (1 + inflation)^years.',
  'Real return: (1 + nominal return) ÷ (1 + inflation) − 1. Subtracting inflation from the return (nominal − inflation) is only an approximation.',
];
