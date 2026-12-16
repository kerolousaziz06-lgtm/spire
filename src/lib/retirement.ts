// ============================================================
// retirement.ts: will the money last? (Phase 3H, CALCULATION_SPEC §6.2)
//
// Units. Everything is computed in TODAY'S DOLLARS (real terms) with a
// constant inflation i: each asset's nominal yearly growth G is turned
// into real growth G / (1 + i), the exact conversion (never "return minus
// inflation"). Contributions, spending and other income are constant in
// today's dollars. The nominal view multiplies a year-t value by
// (1 + i)^t, so switching views never changes the scenario.
//
// Returns. The same portfolio model and draws as the Portfolio Stress
// Test (montecarlo.ts, Phase 3G): lognormal, each asset's expected
// return the arithmetic mean of simple returns, correlated draws, one
// seeded stream per path, the Settings rebalancing convention. Path p of
// a plan uses exactly the yearly returns path p of the Stress Test uses.
//
// Timing (one convention, used everywhere):
// - Working year: the year's return, then the contribution at year-end.
// - Retirement year: the withdrawal (spending minus other income) at the
//   START of the year, then the year's return on what is left.
// - Yearly rebalancing resets the target weights at each year-end; with
//   buy-and-hold, contributions go in at the target weights and
//   withdrawals come out in proportion to current holdings.
//
// Success means every retirement year's withdrawal was paid in full. When
// the balance cannot cover a withdrawal, what is there is paid, the rest
// is recorded as unfunded, and the balance stays at zero: no borrowing, no
// return on a negative or empty balance, no income that was not entered.
//
// Not modelled (disclosed in the interface): taxes, Social Security or
// pension rules beyond a flat "other income", salary growth, changing
// spending in retirement, fees, and lifespan uncertainty.
// ============================================================
import {
  choleskyPsd, drawStep, MAX_YEARS, modelFor, modelProblem, mulberry32, pathSeed, periodParams, quantileSorted,
  type SimModel,
} from './montecarlo';
import type { Holding } from './assets';
import { annualSavings, computeSeries, type BudgetData } from './budget';
import type { Assumptions, Rebalancing, ValueBasis } from './settings';

export type RetirementInputs = {
  /** Retirement investments today (never the emergency fund). */
  startingBalance: number;
  /** Added at the end of each working year, today's dollars. */
  annualContribution: number;
  yearsToRetire: number;
  yearsInRetirement: number;
  /** Spending each retirement year, today's dollars. */
  annualSpending: number;
  /** Pension, Social Security or other income each retirement year, today's dollars. */
  otherIncome: number;
  /** Constant annual inflation. */
  inflation: number;
};

export const RETIREMENT_LIMITS = { yearsToRetire: { min: 0, max: 60 }, yearsInRetirement: { min: 1, max: 60 } } as const;

export type PathOutcome = {
  /** Real balance at each year-end, year 0 = today (length years + 1). */
  balances: number[];
  funded: boolean;
  /** Retirement year (1 = first) in which a withdrawal first fell short, or null. */
  firstShortfallYear: number | null;
  /** Total withdrawals not paid, today's dollars. */
  unfunded: number;
};

export function retirementProblem(inp: RetirementInputs): string | null {
  const money = [inp.startingBalance, inp.annualContribution, inp.annualSpending, inp.otherIncome];
  if (!money.every((x) => Number.isFinite(x) && x >= 0)) return 'Balances, contributions, spending and income must be zero or more.';
  const { yearsToRetire: R, yearsInRetirement: D } = inp;
  const L = RETIREMENT_LIMITS;
  if (!Number.isInteger(R) || R < L.yearsToRetire.min || R > L.yearsToRetire.max) return `Years until retirement must be a whole number from ${L.yearsToRetire.min} to ${L.yearsToRetire.max}.`;
  if (!Number.isInteger(D) || D < L.yearsInRetirement.min || D > L.yearsInRetirement.max) return `Years in retirement must be a whole number from ${L.yearsInRetirement.min} to ${L.yearsInRetirement.max}.`;
  if (R + D > MAX_YEARS) return `Working and retirement years together can be at most ${MAX_YEARS} (now ${R + D}).`;
  if (!Number.isFinite(inp.inflation) || inp.inflation <= -0.5 || inp.inflation > 1) return 'Inflation must be a number above −50% and at most 100%.';
  return null;
}

/** Exact real return: (1 + nominal) / (1 + inflation) − 1. */
export function realReturn(nominal: number, inflation: number): number {
  return (1 + nominal) / (1 + inflation) - 1;
}

/** A year-t real (today's-dollar) value in nominal dollars, or back. */
export function toNominal(real: number, t: number, inflation: number): number {
  return real * Math.pow(1 + inflation, t);
}
export function toReal(nominal: number, t: number, inflation: number): number {
  return nominal / Math.pow(1 + inflation, t);
}

/**
 * One path, deterministic. `nominalGrowth(y, a)` is asset a's gross
 * NOMINAL growth factor in year y (0-based), e.g. 1.07 for +7%. Every
 * cash-flow rule lives here; the Monte Carlo below only supplies the
 * growth factors.
 */
export function projectPath(weights: number[], inp: RetirementInputs, rebalancing: Rebalancing,
  nominalGrowth: (y: number, a: number) => number): PathOutcome {
  const n = weights.length;
  const R = inp.yearsToRetire, T = R + inp.yearsInRetirement;
  const deflator = 1 + inp.inflation;
  const need = Math.max(inp.annualSpending - inp.otherIncome, 0);
  const v = weights.map((w) => w * inp.startingBalance);
  let total = 0;
  for (let a = 0; a < n; a++) total += v[a];
  const balances = [total];
  let firstShortfallYear: number | null = null;
  let unfunded = 0;

  for (let y = 0; y < T; y++) {
    if (y >= R && need > 0) {
      const take = Math.min(need, total);
      if (need - take > 1e-9 * need) {
        unfunded += need - take;
        if (firstShortfallYear === null) firstShortfallYear = y - R + 1;
      }
      if (take >= total) { for (let a = 0; a < n; a++) v[a] = 0; }
      else { const keep = (total - take) / total; for (let a = 0; a < n; a++) v[a] *= keep; }
    }
    total = 0;
    for (let a = 0; a < n; a++) { v[a] *= nominalGrowth(y, a) / deflator; total += v[a]; }
    if (y < R && inp.annualContribution > 0) {
      for (let a = 0; a < n; a++) v[a] += weights[a] * inp.annualContribution;
      total += inp.annualContribution;
    }
    if (rebalancing === 'annual' && total > 0) for (let a = 0; a < n; a++) v[a] = weights[a] * total;
    balances.push(total);
  }
  return { balances, funded: firstShortfallYear === null, firstShortfallYear, unfunded };
}

export type RetirementBand = { year: number; p10: number; p50: number; p90: number };

export type RetirementResult = {
  state: 'available' | 'empty' | 'invalid';
  reason?: string;
  inputs: RetirementInputs;
  numPaths: number;
  seed: number;
  rebalancing: Rebalancing;
  totalYears: number;
  retireAtYear: number;
  /** Share of paths on which every retirement withdrawal was paid in full. */
  successRate: number;
  /** Among paths that fell short: median retirement year of the first shortfall. */
  medianFirstShortfallYear: number | null;
  /** Unpaid withdrawals as a share of all modelled withdrawals, across paths. */
  unfundedShare: number;
  /** Ending balance percentiles, today's dollars. */
  p10Ending: number;
  medianEnding: number;
  p90Ending: number;
  /** Year-by-year percentiles across paths, today's dollars (pointwise). */
  bands: RetirementBand[];
};

function blank(state: RetirementResult['state'], inputs: RetirementInputs, numPaths: number, seed: number,
  rebalancing: Rebalancing, reason?: string): RetirementResult {
  return {
    state, reason, inputs, numPaths, seed, rebalancing,
    totalYears: inputs.yearsToRetire + inputs.yearsInRetirement, retireAtYear: inputs.yearsToRetire,
    successRate: 0, medianFirstShortfallYear: null, unfundedShare: 0,
    p10Ending: 0, medianEnding: 0, p90Ending: 0, bands: [],
  };
}

/**
 * Monte Carlo over the portfolio model. `model.values` gives the target
 * weights only; the starting balance is `inputs.startingBalance`.
 */
export function runRetirement(model: SimModel, inputs: RetirementInputs,
  opts: { numPaths: number; seed: number; rebalancing: Rebalancing }): RetirementResult {
  const { numPaths, seed, rebalancing } = opts;
  const T = inputs.yearsToRetire + inputs.yearsInRetirement;
  const bad = retirementProblem(inputs) ?? modelProblem(model, { years: Math.max(T, 1), numPaths });
  if (bad) return blank('invalid', inputs, numPaths, seed, rebalancing, bad);
  const weightTotal = model.values.reduce((s, v) => s + v, 0);
  if (!(weightTotal > 0)) return blank('empty', inputs, numPaths, seed, rebalancing,
    'Add assets in the Portfolio Stress Test: the projection invests in that mix.');

  let L: number[][];
  try { L = choleskyPsd(model.corr); }
  catch (e) { return blank('invalid', inputs, numPaths, seed, rebalancing, (e as Error).message); }
  const n = model.values.length;
  const w = model.values.map((v) => v / weightTotal);
  const step = model.arithMean.map((m, a) => periodParams(m, model.logVol[a], 1));
  const z = new Float64Array(n), r = new Float64Array(n);
  const growth = new Float64Array(T * n);
  const balances = new Float64Array(numPaths * (T + 1));
  const shortYears: number[] = [];
  let funded = 0, unfunded = 0;

  for (let p = 0; p < numPaths; p++) {
    const rand = mulberry32(pathSeed(seed, p));
    for (let y = 0; y < T; y++) {
      drawStep(rand, L, step, z, r);
      for (let a = 0; a < n; a++) growth[y * n + a] = Math.exp(r[a]);
    }
    const out = projectPath(w, inputs, rebalancing, (y, a) => growth[y * n + a]);
    for (let y = 0; y <= T; y++) balances[p * (T + 1) + y] = out.balances[y];
    if (out.funded) funded++; else shortYears.push(out.firstShortfallYear!);
    unfunded += out.unfunded;
  }

  const col = new Float64Array(numPaths);
  const bands: RetirementBand[] = [];
  for (let y = 0; y <= T; y++) {
    for (let p = 0; p < numPaths; p++) col[p] = balances[p * (T + 1) + y];
    col.sort();
    bands.push({ year: y, p10: quantileSorted(col, 0.1), p50: quantileSorted(col, 0.5), p90: quantileSorted(col, 0.9) });
  }
  const need = Math.max(inputs.annualSpending - inputs.otherIncome, 0);
  const scheduled = need * inputs.yearsInRetirement * numPaths;
  shortYears.sort((a, b) => a - b);
  const last = bands[T];
  return {
    state: 'available', inputs, numPaths, seed, rebalancing, totalYears: T, retireAtYear: inputs.yearsToRetire,
    successRate: funded / numPaths,
    medianFirstShortfallYear: shortYears.length ? quantileSorted(shortYears, 0.5) : null,
    unfundedShare: scheduled > 0 ? unfunded / scheduled : 0,
    p10Ending: last.p10, medianEnding: last.p50, p90Ending: last.p90, bands,
  };
}

/** A today's-dollar value from the result, in the chosen basis. */
export function inPlanBasis(real: number, year: number, inflation: number, basis: ValueBasis): number {
  return basis === 'real' ? real : toNominal(real, year, inflation);
}

// ------------------------------------------------------------------
// The saved plan, shared by the Ledger and the Stress Test card.
// null = linked to a figure elsewhere in the app (shown as such).
// ------------------------------------------------------------------
export type RetirementPlan = {
  /** null: the Portfolio Stress Test total. */
  startingBalance: number | null;
  /** null: the Ledger's savings run-rate (zero when spending exceeds income). */
  annualContribution: number | null;
  /** null: the Ledger's average expenses × 12. */
  annualSpending: number | null;
  otherIncome: number;
  yearsToRetire: number;
  yearsInRetirement: number;
  /** Display only. */
  basis: ValueBasis;
};

export const DEFAULT_PLAN: RetirementPlan = {
  startingBalance: null, annualContribution: null, annualSpending: null, otherIncome: 0,
  yearsToRetire: 25, yearsInRetirement: 30, basis: 'real',
};

export type PlanLinks = { portfolioTotal: number; annualSavings: number; annualExpenses: number };

/** The plan's concrete inputs. Cash on hand (the emergency fund) is not
 *  an argument: it cannot reach the projection. */
export function resolvePlan(plan: RetirementPlan, links: PlanLinks, inflation: number): RetirementInputs {
  return {
    startingBalance: plan.startingBalance ?? Math.max(links.portfolioTotal, 0),
    annualContribution: plan.annualContribution ?? Math.max(links.annualSavings, 0),
    annualSpending: plan.annualSpending ?? Math.max(links.annualExpenses, 0),
    otherIncome: plan.otherIncome,
    yearsToRetire: plan.yearsToRetire,
    yearsInRetirement: plan.yearsInRetirement,
    inflation,
  };
}

export function revivePlan(raw: unknown): RetirementPlan | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const money = (v: unknown, def: number | null) => v === null ? null
    : typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : def;
  const int = (v: unknown, lo: number, hi: number, def: number) =>
    typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : def;
  const L = RETIREMENT_LIMITS;
  return {
    startingBalance: money(r.startingBalance, DEFAULT_PLAN.startingBalance),
    annualContribution: money(r.annualContribution, DEFAULT_PLAN.annualContribution),
    annualSpending: money(r.annualSpending, DEFAULT_PLAN.annualSpending),
    otherIncome: money(r.otherIncome, 0) ?? 0,
    yearsToRetire: int(r.yearsToRetire, L.yearsToRetire.min, L.yearsToRetire.max, DEFAULT_PLAN.yearsToRetire),
    yearsInRetirement: int(r.yearsInRetirement, L.yearsInRetirement.min, L.yearsInRetirement.max, DEFAULT_PLAN.yearsInRetirement),
    basis: r.basis === 'nominal' ? 'nominal' : 'real',
  };
}

/** The app's entry point: portfolio mix + Settings + plan → projection. */
export function projectPlan(holdings: Holding[], assumptions: Assumptions, plan: RetirementPlan,
  links: PlanLinks, sample: { seed: number; numPaths: number }): RetirementResult {
  const { model } = modelFor(holdings, assumptions);
  return runRetirement(model, resolvePlan(plan, links, assumptions.inflation ?? 0),
    { numPaths: sample.numPaths, seed: sample.seed, rebalancing: assumptions.rebalancing ?? 'annual' });
}

/** The figures a blank plan field links to. Built from the portfolio and
 *  the Ledger's months only: the budget's cash on hand (the emergency
 *  fund) is never read. */
export function linksFor(holdings: Holding[], budget: BudgetData): PlanLinks {
  const series = computeSeries(budget.months);
  return {
    portfolioTotal: holdings.reduce((s, h) => s + (h.dollars > 0 && Number.isFinite(h.dollars) ? h.dollars : 0), 0),
    annualSavings: annualSavings(series),
    annualExpenses: series.avgExpenses * 12,
  };
}
