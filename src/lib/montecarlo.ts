// ============================================================
// montecarlo.ts — the Portfolio Stress Test simulation engine.
//
// CALCULATION_SPEC §2 is the methodology. In short (Phase 3G):
//
//   RETURNS   each asset's expected return m is the ARITHMETIC mean of
//             its simple annual return: E[1 + R] = 1 + m. Its volatility
//             σ is the standard deviation of its annual LOG return.
//             Log returns are normal (a lognormal baseline):
//               ln(1 + R) ~ N(ln(1 + m) − σ²/2, σ²)
//             so E[1 + R] = 1 + m exactly, and the median annual growth
//             is (1 + m)·e^(−σ²/2) − 1, below m (volatility drag).
//   STEPS     annual by default. With k steps a year, each step has log
//             drift (ln(1 + m) − σ²/2)/k and log volatility σ/√k, which
//             compound back to the same annual distribution.
//   CORRELATION  of log returns, applied through a (semi-definite)
//             Cholesky factor of the correlation matrix.
//   PORTFOLIO annual rebalancing to the starting (target) weights by
//             default, or buy-and-hold, where weights drift.
//   RANDOMNESS seeded: path i draws from its own stream, derived from
//             (seed, i), so the same seed gives the same numbers, and a
//             longer horizon or more paths keeps the earlier draws
//             (common random numbers).
//
// Before Phase 3G: the 7% input was used as the log drift (so the mean
// simple return was 7.25%), draws were exponentiated Student-t values (no
// finite expected return exists for those), the simulation was
// buy-and-hold while the risk panel assumed fixed weights, randomness was
// unseeded, and the 5th/95th percentiles were called worst/best case.
// ============================================================

import { ASSET_BY_ID, correlationMatrixInfo, statsFor, type Holding } from './assets';
import { DEFAULT_ASSUMPTIONS, type Assumptions, type Rebalancing, type ValueBasis } from './settings';
export type { Holding, Rebalancing };

export const DEFAULT_SEED = 1;
export const MAX_PATHS = 100_000;
export const MAX_YEARS = 100;

// ------------------------------------------------------------------
// Random numbers: mulberry32 (a small 32-bit generator, the same one the
// verify scripts use), one stream per path. The per-path seed is a
// splitmix-style hash of (seed, path index), so streams do not overlap in
// any way that matters at these sample sizes. Not cryptographic.
// ------------------------------------------------------------------
export function mulberry32(a: number): () => number {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pathSeed(seed: number, path: number): number {
  let z = (Math.imul(seed | 0, 0x9E3779B1) ^ Math.imul(path + 1, 0x85EBCA77)) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x7FEB352D) >>> 0;
  z = Math.imul(z ^ (z >>> 15), 0x846CA68B) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

/** Standard normal by Box–Muller (one value per pair of uniforms). */
function normal(rand: () => number): number {
  let u = 0, v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** A fresh seed for an explicit "new sample" action. */
export function newSeed(): number {
  const buf = new Uint32Array(1);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(buf);
  else buf[0] = Math.floor(Math.random() * 0xFFFFFFFF);
  return (buf[0] % 2_147_483_646) + 1;
}

// ------------------------------------------------------------------
// Annual assumptions → one simulation step.
// ------------------------------------------------------------------
export function periodParams(arithMean: number, logVol: number, stepsPerYear = 1): { logDrift: number; logVol: number } {
  return {
    logDrift: (Math.log1p(arithMean) - 0.5 * logVol * logVol) / stepsPerYear,
    logVol: logVol / Math.sqrt(stepsPerYear),
  };
}

// ------------------------------------------------------------------
// Correlation checks and a semi-definite Cholesky factor.
// ------------------------------------------------------------------
export const PSD_TOLERANCE = 1e-10;

export function correlationProblem(m: number[][]): string | null {
  const n = m.length;
  if (m.some((r) => r.length !== n)) return 'The correlation matrix is not square.';
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const v = m[i][j];
      if (!Number.isFinite(v)) return 'A correlation is not a number.';
      if (v < -1 - 1e-12 || v > 1 + 1e-12) return 'A correlation lies outside −1 to 1.';
      if (Math.abs(v - m[j][i]) > 1e-12) return 'The correlation matrix is not symmetric.';
    }
    if (Math.abs(m[i][i] - 1) > 1e-12) return 'A diagonal correlation is not 1.';
  }
  return null;
}

/** Lower-triangular L with L·Lᵀ = m for a positive SEMI-definite m (a
 *  perfectly correlated pair gives a zero column). Throws when m has a
 *  negative direction beyond PSD_TOLERANCE: such a matrix describes no
 *  possible market and must be repaired, visibly, before use. */
export function choleskyPsd(m: number[][]): number[][] {
  const n = m.length;
  const L: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let k = 0; k < j; k++) s += L[j][k] * L[j][k];
    const d = m[j][j] - s;
    if (d < -PSD_TOLERANCE) throw new Error(`correlation matrix is not positive semi-definite (pivot ${j} = ${d})`);
    if (d <= PSD_TOLERANCE) {
      // Column j adds nothing new: every later row must agree with that.
      for (let i = j + 1; i < n; i++) {
        let t = 0;
        for (let k = 0; k < j; k++) t += L[i][k] * L[j][k];
        if (Math.abs(m[i][j] - t) > 1e-7) throw new Error(`correlation matrix is not positive semi-definite (column ${j})`);
      }
      continue;
    }
    L[j][j] = Math.sqrt(d);
    for (let i = j + 1; i < n; i++) {
      let t = 0;
      for (let k = 0; k < j; k++) t += L[i][k] * L[j][k];
      L[i][j] = (m[i][j] - t) / L[j][j];
    }
  }
  return L;
}

// ------------------------------------------------------------------
// Percentiles: linear interpolation between order statistics (Hyndman
// and Fan type 7, the default in R and NumPy). p in [0, 1].
// ------------------------------------------------------------------
export function quantileSorted(sorted: ArrayLike<number>, p: number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  const idx = (n - 1) * p;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/** Largest fall from a running peak, as a fraction of the peak. The first
 *  observation (the starting value) is an eligible peak. */
export function maxDrawdown(series: ArrayLike<number>): number {
  let peak = series[0], worst = 0;
  for (let i = 0; i < series.length; i++) {
    const v = series[i];
    if (v > peak) peak = v;
    if (peak > 0) worst = Math.max(worst, (peak - v) / peak);
  }
  return worst;
}

// ------------------------------------------------------------------
// The engine, on an explicit model (used directly by the tests).
// ------------------------------------------------------------------
export type SimModel = {
  values: number[];      // starting dollars per asset; target weights = values / total
  arithMean: number[];   // expected simple annual return per asset
  logVol: number[];      // volatility of annual log returns per asset
  corr: number[][];      // correlation of annual log returns
};

export type SimOptions = {
  years: number;
  numPaths: number;
  seed?: number;
  rebalancing?: Rebalancing;
  /** Simulation steps per year (1 = annual observations). */
  stepsPerYear?: number;
  /** How many actual paths to return for drawing. */
  keepPaths?: number;
  /** Constant annual inflation, for the real loss probability only (Phase 3H). Default 0. */
  inflation?: number;
};

export type Band = { year: number; p5: number; p25: number; p50: number; p75: number; p95: number };

export type SimulationResult = {
  state: 'available' | 'empty' | 'invalid';
  reason?: string;
  startValue: number;
  years: number;
  numPaths: number;
  seed: number;
  rebalancing: Rebalancing;
  stepsPerYear: number;
  /** Pointwise percentiles of portfolio value, year by year (no single
   *  path follows a band). */
  bands: Band[];
  /** Percentiles of terminal value. */
  median: number;
  p5: number;
  p25: number;
  p75: number;
  p95: number;
  /** Sample mean of terminal value, and its exact expectation. */
  meanFinal: number;
  expectedFinal: number;
  /** Percentiles of each path's annualised return (CAGR). */
  cagrP5: number;
  cagrMedian: number;
  cagrP95: number;
  /** Share of paths ending below the starting value: a NOMINAL loss,
   *  with no inflation, fees, taxes or cash flows. */
  probLoss: number;
  /** Share of paths ending below the starting value grown by inflation,
   *  start × (1 + i)^years: a loss of purchasing power (Phase 3H). */
  probRealLoss: number;
  /** The inflation the real figures use. */
  inflation: number;
  totalReturnPct: number;
  /** Per-path largest peak-to-trough fall on the simulated observations
   *  (year-end when stepsPerYear = 1): median and 95th percentile. */
  medianMaxDrawdown: number;
  p95MaxDrawdown: number;
  targetWeights: number[];
  /** Median ending weight per asset. Buy-and-hold: the drifted weights.
   *  Annual rebalancing: the drift within the final year only. */
  medianFinalWeights: number[];
  /** A few actual simulated paths (year-end values). */
  samplePaths: number[][];
};

function blank(state: SimulationResult['state'], years: number, numPaths: number, seed: number,
  rebalancing: Rebalancing, stepsPerYear: number, reason?: string): SimulationResult {
  const flat = state === 'empty'
    ? Array.from({ length: Math.max(0, years) + 1 }, (_, y) => ({ year: y, p5: 0, p25: 0, p50: 0, p75: 0, p95: 0 }))
    : [];
  return {
    state, reason, startValue: 0, years, numPaths, seed, rebalancing, stepsPerYear, bands: flat,
    median: 0, p5: 0, p25: 0, p75: 0, p95: 0, meanFinal: 0, expectedFinal: 0,
    cagrP5: 0, cagrMedian: 0, cagrP95: 0, probLoss: 0, probRealLoss: 0, inflation: 0, totalReturnPct: 0,
    medianMaxDrawdown: 0, p95MaxDrawdown: 0, targetWeights: [], medianFinalWeights: [], samplePaths: [],
  };
}

export function modelProblem(model: SimModel, o: SimOptions): string | null {
  const n = model.values.length;
  if (!Number.isInteger(o.years) || o.years < 1 || o.years > MAX_YEARS) return `The horizon must be a whole number of years from 1 to ${MAX_YEARS}.`;
  if (!Number.isInteger(o.numPaths) || o.numPaths < 1 || o.numPaths > MAX_PATHS) return `The number of paths must be a whole number from 1 to ${MAX_PATHS}.`;
  const k = o.stepsPerYear ?? 1;
  if (!Number.isInteger(k) || k < 1 || k > 365) return 'Steps per year must be a whole number from 1 to 365.';
  if (model.arithMean.length !== n || model.logVol.length !== n || model.corr.length !== n) return 'The model inputs have different lengths.';
  if (!model.values.every((v) => Number.isFinite(v) && v >= 0)) return 'Holdings must be zero or more.';
  if (!model.arithMean.every((m) => Number.isFinite(m) && m > -1)) return 'An expected return is not a number above −100%.';
  if (!model.logVol.every((s) => Number.isFinite(s) && s >= 0 && s <= 5)) return 'A volatility is negative, not a number, or above 500%.';
  const i = o.inflation ?? 0;
  if (!Number.isFinite(i) || i <= -0.5 || i > 1) return 'Inflation must be a number above −50% and at most 100%.';
  return correlationProblem(model.corr);
}

/** One step's log return per asset: n fresh normals from the path's
 *  stream, correlated through L, scaled and shifted. The only place
 *  random draws become returns. */
export function drawStep(rand: () => number, L: number[][], step: { logDrift: number; logVol: number }[],
  z: Float64Array, out: Float64Array): void {
  const n = L.length;
  for (let a = 0; a < n; a++) z[a] = normal(rand);
  for (let a = 0; a < n; a++) {
    let x = 0;
    const La = L[a];
    for (let b = 0; b <= a; b++) x += La[b] * z[b];
    out[a] = step[a].logDrift + step[a].logVol * x;
  }
}

/** First-year log return of each asset on each path, from exactly the
 *  draws simulateModel uses (for testing the calibration and correlation). */
export function sampleFirstYearLogReturns(model: SimModel, numPaths: number, seed = DEFAULT_SEED, stepsPerYear = 1): number[][] {
  const L = choleskyPsd(model.corr);
  const n = L.length;
  const step = model.arithMean.map((m, a) => periodParams(m, model.logVol[a], stepsPerYear));
  const z = new Float64Array(n), r = new Float64Array(n);
  const out: number[][] = [];
  for (let p = 0; p < numPaths; p++) {
    const rand = mulberry32(pathSeed(seed, p));
    const acc = new Array(n).fill(0);
    for (let s = 0; s < stepsPerYear; s++) { drawStep(rand, L, step, z, r); for (let a = 0; a < n; a++) acc[a] += r[a]; }
    out.push(acc);
  }
  return out;
}

export function simulateModel(model: SimModel, o: SimOptions): SimulationResult {
  const seed = o.seed ?? DEFAULT_SEED;
  const rebalancing = o.rebalancing ?? 'annual';
  const k = o.stepsPerYear ?? 1;
  const { years, numPaths } = o;
  const bad = modelProblem(model, o);
  if (bad) return blank('invalid', years, numPaths, seed, rebalancing, k, bad);
  const startValue = model.values.reduce((s, v) => s + v, 0);
  if (!(startValue > 0)) return blank('empty', years, numPaths, seed, rebalancing, k);

  let L: number[][];
  try { L = choleskyPsd(model.corr); }
  catch (e) { return blank('invalid', years, numPaths, seed, rebalancing, k, (e as Error).message); }

  const n = model.values.length;
  const w = model.values.map((v) => v / startValue);
  const step = model.arithMean.map((m, a) => periodParams(m, model.logVol[a], k));
  const keep = Math.min(o.keepPaths ?? 40, numPaths);

  const totals = new Float64Array(numPaths * (years + 1));
  const drawdowns = new Float64Array(numPaths);
  const cagrs = new Float64Array(numPaths);
  const finalW: Float64Array[] = Array.from({ length: n }, () => new Float64Array(numPaths));
  const samplePaths: number[][] = [];
  const v = new Float64Array(n);
  const z = new Float64Array(n);
  const r = new Float64Array(n);
  const obs: number[] = [];

  for (let p = 0; p < numPaths; p++) {
    const rand = mulberry32(pathSeed(seed, p));
    for (let a = 0; a < n; a++) v[a] = model.values[a];
    let total = startValue;
    const row = p * (years + 1);
    totals[row] = total;
    obs.length = 0; obs.push(total);
    for (let y = 1; y <= years; y++) {
      for (let s = 0; s < k; s++) {
        drawStep(rand, L, step, z, r);
        total = 0;
        for (let a = 0; a < n; a++) { v[a] *= Math.exp(r[a]); total += v[a]; }
        if (k > 1) obs.push(total);
      }
      if (rebalancing === 'annual' && y < years) for (let a = 0; a < n; a++) v[a] = w[a] * total;
      totals[row + y] = total;
      if (k === 1) obs.push(total);
    }
    drawdowns[p] = maxDrawdown(obs);
    cagrs[p] = Math.pow(total / startValue, 1 / years) - 1;
    for (let a = 0; a < n; a++) finalW[a][p] = total > 0 ? v[a] / total : w[a];
    if (p < keep) samplePaths.push(Array.from(totals.subarray(row, row + years + 1)));
  }

  const col = new Float64Array(numPaths);
  const bands: Band[] = [];
  for (let y = 0; y <= years; y++) {
    for (let p = 0; p < numPaths; p++) col[p] = totals[p * (years + 1) + y];
    col.sort();
    bands.push({ year: y, p5: quantileSorted(col, 0.05), p25: quantileSorted(col, 0.25), p50: quantileSorted(col, 0.5),
      p75: quantileSorted(col, 0.75), p95: quantileSorted(col, 0.95) });
  }
  // col now holds the sorted terminal values.
  const inflation = o.inflation ?? 0;
  const realHurdle = startValue * Math.pow(1 + inflation, years);
  let sum = 0, losses = 0, realLosses = 0;
  for (let p = 0; p < numPaths; p++) {
    sum += col[p];
    if (col[p] < startValue) losses++;
    if (col[p] < realHurdle) realLosses++;
  }
  const last = bands[years];
  drawdowns.sort(); cagrs.sort();
  const expectedFinal = rebalancing === 'annual'
    ? startValue * Math.pow(1 + w.reduce((s, wi, a) => s + wi * model.arithMean[a], 0), years)
    : model.values.reduce((s, va, a) => s + va * Math.pow(1 + model.arithMean[a], years), 0);

  return {
    state: 'available', startValue, years, numPaths, seed, rebalancing, stepsPerYear: k, bands,
    median: last.p50, p5: last.p5, p25: last.p25, p75: last.p75, p95: last.p95,
    meanFinal: sum / numPaths, expectedFinal,
    cagrP5: quantileSorted(cagrs, 0.05), cagrMedian: quantileSorted(cagrs, 0.5), cagrP95: quantileSorted(cagrs, 0.95),
    probLoss: losses / numPaths, probRealLoss: realLosses / numPaths, inflation, totalReturnPct: (last.p50 - startValue) / startValue,
    medianMaxDrawdown: quantileSorted(drawdowns, 0.5), p95MaxDrawdown: quantileSorted(drawdowns, 0.95),
    targetWeights: w, medianFinalWeights: finalW.map((arr) => quantileSorted(arr.sort(), 0.5)),
    samplePaths,
  };
}

// ------------------------------------------------------------------
// The app's entry point: holdings + Settings → model → simulation.
// ------------------------------------------------------------------
export type SimulationInput = {
  holdings: Holding[];
  years: number;
  numPaths: number;
  assumptions?: Assumptions;
  seed?: number;
  /** Overrides assumptions.rebalancing. */
  rebalancing?: Rebalancing;
};

export function modelFor(holdings: Holding[], assumptions: Assumptions = DEFAULT_ASSUMPTIONS):
  { model: SimModel; ids: string[]; repaired: boolean; maxCorrelationChange: number } {
  const active = holdings.filter((h) => h.dollars > 0 && ASSET_BY_ID[h.assetId]);
  const ids = active.map((h) => h.assetId);
  const stats = ids.map((id) => statsFor(ASSET_BY_ID[id], assumptions.assetOverrides));
  const info = correlationMatrixInfo(ids);
  return {
    model: { values: active.map((h) => h.dollars), arithMean: stats.map((s) => s.expReturn), logVol: stats.map((s) => s.volatility), corr: info.matrix },
    ids, repaired: info.repaired, maxCorrelationChange: info.maxChange,
  };
}

export function runSimulation(input: SimulationInput): SimulationResult {
  const { holdings, years, numPaths, assumptions = DEFAULT_ASSUMPTIONS } = input;
  const { model } = modelFor(holdings, assumptions);
  return simulateModel(model, {
    years, numPaths, seed: input.seed ?? DEFAULT_SEED,
    rebalancing: input.rebalancing ?? assumptions.rebalancing ?? 'annual',
    inflation: assumptions.inflation ?? 0,
  });
}

/** The same result in today's dollars: each year-t value divided by
 *  (1 + i)^t. Display only: the scenario, the draws and every percentile
 *  rank are unchanged (dividing by a positive constant keeps the order).
 *  Drawdowns and loss probabilities are not converted; each carries its
 *  own basis. */
export function inBasis(r: SimulationResult, basis: ValueBasis): SimulationResult {
  if (basis === 'nominal' || r.state !== 'available' || r.inflation === 0) return r;
  const d = (t: number) => Math.pow(1 + r.inflation, t);
  const T = r.years, dT = d(T);
  const real = (g: number) => (1 + g) / (1 + r.inflation) - 1;
  return {
    ...r,
    bands: r.bands.map((b) => ({ year: b.year, p5: b.p5 / d(b.year), p25: b.p25 / d(b.year), p50: b.p50 / d(b.year), p75: b.p75 / d(b.year), p95: b.p95 / d(b.year) })),
    median: r.median / dT, p5: r.p5 / dT, p25: r.p25 / dT, p75: r.p75 / dT, p95: r.p95 / dT,
    meanFinal: r.meanFinal / dT, expectedFinal: r.expectedFinal / dT,
    cagrP5: real(r.cagrP5), cagrMedian: real(r.cagrMedian), cagrP95: real(r.cagrP95),
    totalReturnPct: (r.median / dT - r.startValue) / r.startValue,
    samplePaths: r.samplePaths.map((p) => p.map((v, t) => v / d(t))),
  };
}

// ------------------------------------------------------------------
// The Stress Test's own saved state: the sample (seed), horizon and path
// count. Persisted so navigation does not resample or reset them.
// ------------------------------------------------------------------
export type SimState = { seed: number; years: number; numPaths: number | null; basis: ValueBasis };
export const DEFAULT_SIM_STATE: SimState = { seed: DEFAULT_SEED, years: 10, numPaths: null, basis: 'nominal' };

export function reviveSimState(raw: unknown): SimState | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const int = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
  return {
    seed: int(r.seed, 1, 0xFFFFFFFF) ? (r.seed as number) : DEFAULT_SIM_STATE.seed,
    years: int(r.years, 1, 30) ? (r.years as number) : DEFAULT_SIM_STATE.years,
    numPaths: int(r.numPaths, 1, MAX_PATHS) ? (r.numPaths as number) : null,
    basis: r.basis === 'real' ? 'real' : 'nominal',
  };
}
