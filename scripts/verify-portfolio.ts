// ============================================================
// verify-portfolio.ts -- Phase 3G: Portfolio Stress Test engine.
//
//   npm run verify:portfolio
//
// Deterministic: fixed seeds, no network. Exit codes as the other suites:
// 0 pass, 1 any failure or too few assertions, 2 could not run.
//
// References are analytic (lognormal formulas, evaluated in Python and
// written here as literals, or written out in this file independently of
// the engine) or independent numerical checks (a brute-force simplex grid
// for the frontier). Statistical checks use fixed seeds and a tolerance of
// four standard errors, stated next to each one; none requires a sample
// statistic to equal its expectation exactly.
//
// Sections (CALCULATION_SPEC §2; TESTING_STRATEGY T-M1 to T-M9):
//   A  calibration: arithmetic mean, median CAGR, quantiles, loss (T-M1)
//   B  annual-to-period conversion
//   C  zero volatility, zero return, deterministic cases
//   D  correlation: perfect ±1, invalid, near-singular, repair disclosure
//   E  covariance consistency: risk panel = simulation (T-M3)
//   F  rebalancing vs buy-and-hold, weight drift
//   G  maximum drawdown
//   H  percentiles and loss probability
//   I  seeds, common random numbers, deliberate resimulation (T-M7)
//   J  efficient frontier: constraints, dominance, references (T-M9)
//   K  invalid and extreme inputs, finiteness
//   L  saved settings compatibility
//   M  interface source checks and performance
// ============================================================
import { readFileSync } from 'node:fs';
import { createHarness, EXIT_ABORTED } from './verify/harness';
import { runRetirement } from '../src/lib/retirement';
import {
  runSimulation, simulateModel, sampleFirstYearLogReturns, periodParams, choleskyPsd, correlationProblem,
  quantileSorted, maxDrawdown, newSeed, reviveSimState, modelFor, DEFAULT_SIM_STATE,
  type SimModel, type SimulationResult,
} from '../src/lib/montecarlo';
import { computeRiskProfile, computeFrontier, simpleCovariance, nonDominated } from '../src/lib/risk';
import { correlationMatrixInfo, ASSETS, type Holding } from '../src/lib/assets';
import { DEFAULT_ASSUMPTIONS, DEFAULT_SETTINGS, reviveSettings, type Assumptions } from '../src/lib/settings';

const MIN_ASSERTIONS = 147;
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean) => console.log(`  ${h.check(name, ok)}  ${name}`);
const close = (a: number, b: number, tol = 1e-12) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const H = (xs: [string, number][]): Holding[] => xs.map(([assetId, dollars]) => ({ assetId, dollars }));
const A = (o: Partial<Assumptions>): Assumptions => ({ ...DEFAULT_ASSUMPTIONS, ...o });
const one = (m: number, s: number, v = 100000): SimModel => ({ values: [v], arithMean: [m], logVol: [s], corr: [[1]] });
const two = (m: [number, number], s: [number, number], rho: number, v: [number, number] = [50000, 50000]): SimModel =>
  ({ values: v, arithMean: m, logVol: s, corr: [[1, rho], [rho, 1]] });
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)); };
const corr = (xs: number[], ys: number[]) => {
  const mx = mean(xs), my = mean(ys); let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  return sxy / Math.sqrt(sxx * syy);
};
const numericFields = (r: SimulationResult) => [r.startValue, r.median, r.p5, r.p25, r.p75, r.p95, r.meanFinal, r.expectedFinal,
  r.cagrP5, r.cagrMedian, r.cagrP95, r.probLoss, r.totalReturnPct, r.medianMaxDrawdown, r.p95MaxDrawdown,
  ...r.bands.flatMap((b) => [b.p5, b.p25, b.p50, b.p75, b.p95]), ...r.targetWeights, ...r.medianFinalWeights];

// ---- A. calibration ---------------------------------------------------------------
h.section('A. calibration');
console.log('A. calibration of the expected return (lognormal, arithmetic input)');
{
  const N = 20000, T = 10;
  const r = runSimulation({ holdings: H([['us_stocks', 100000]]), years: T, numPaths: N });
  // Python: d = ln 1.07 − 0.155²/2 = 0.0556461; median CAGR = e^d − 1.
  // SE of the sample median of ln V_T = 1.2533·σ√T/√N = 0.00434; in CAGR ≈ 0.00043; 4 SE = 0.0018.
  say('S&P 10y: median annualised return ≈ 5.7224% (1.07·e^(−σ²/2) − 1), within 4 SE (old: 6.03%)', Math.abs(r.cagrMedian - 0.05722351738570253) < 0.0018);
  say('… and the median CAGR is well below the 7% arithmetic input', r.cagrMedian < 0.065);
  say('expected terminal value is exactly 100000 × 1.07^10 = 196715.136', close(r.expectedFinal, 196715.13572895664, 1e-12));
  // sd(V_T) = 102512.37 (Python); SE of the mean over 20000 paths = 724.9; 4 SE = 2900.
  say('sample mean terminal value = 196715 within 4 SE (2900)', Math.abs(r.meanFinal - 196715.13572895664) < 2900);
  // Quantile SE in log space: √(p(1−p))/φ(z)/√N · σ√T = 0.0073 at p = 0.05; 4 SE ≈ 0.03.
  say('5th percentile ≈ 77898.1 (analytic lognormal), |log ratio| < 0.03', Math.abs(Math.log(r.p5 / 77898.10834941268)) < 0.03);
  say('95th percentile ≈ 390669.4, |log ratio| < 0.03', Math.abs(Math.log(r.p95 / 390669.39761767874)) < 0.03);
  say('median ≈ 174448.9, |log ratio| < 0.0174 (4 SE)', Math.abs(Math.log(r.median / 174448.8666183353)) < 0.0174);
  // P(loss) = Φ(−T·d/(σ√T)) = 0.128129; binomial SE √(p(1−p)/N) = 0.00236; 4 SE = 0.0095.
  say('chance of a nominal loss ≈ 12.81% within 4 SE', Math.abs(r.probLoss - 0.12812877699300151) < 0.0095);

  const y1 = sampleFirstYearLogReturns(one(0.07, 0.155), 100000);
  const lr = y1.map((x) => x[0]);
  // mean log return d: SE σ/√N = 0.00049; 4 SE = 0.002. sd: SE σ/√(2N) = 0.00035; 4 SE = 0.0014.
  say('first-year log return: mean = ln 1.07 − σ²/2 = 0.055646 within 4 SE', Math.abs(mean(lr) - 0.05564614847381486) < 0.002);
  say('first-year log return: sd = σ = 0.155 within 4 SE', Math.abs(sd(lr) - 0.155) < 0.0014);
  // Mean simple return: sd of simple return 0.16685 (Python); SE 0.00053; 4 SE = 0.0021.
  say('first-year mean SIMPLE return = 7% within 4 SE (the input means what it says)', Math.abs(mean(lr.map(Math.expm1)) - 0.07) < 0.0021);
  say('… and NOT the old 7.25% (e^0.07 − 1): distinguishable at this sample size', Math.abs(mean(lr.map(Math.expm1)) - Math.expm1(0.07)) > 0.0021);
  const neg = sampleFirstYearLogReturns(one(-0.1, 0.3), 100000).map((x) => Math.expm1(x[0]));
  // sd of simple return = 0.9·√(e^0.09 − 1) = 0.2774; SE 0.00088; 4 SE = 0.0035.
  say('a −10% expected return with 30% volatility: mean simple return −10% within 4 SE', Math.abs(mean(neg) + 0.1) < 0.0035);
  say('every simulated simple return is above −100% (lognormal)', neg.every((x) => x > -1));
}

// ---- B. annual to period ----------------------------------------------------------------
h.section('B. period conversion');
console.log('B. annual-to-period conversion');
{
  const a = periodParams(0.07, 0.155, 1), m = periodParams(0.07, 0.155, 12);
  say('annual step: drift ln 1.07 − σ²/2, volatility σ', close(a.logDrift, 0.05564614847381486) && a.logVol === 0.155);
  say('monthly: 12 × drift = annual drift', close(12 * m.logDrift, a.logDrift));
  say('monthly: volatility × √12 = annual volatility', close(m.logVol * Math.sqrt(12), 0.155));
  say('monthly: E[annual growth] = exp(12·(drift + vol²/2)) = 1.07', close(Math.exp(12 * (m.logDrift + m.logVol ** 2 / 2)), 1.07));
  const yr = sampleFirstYearLogReturns(one(0.07, 0.155), 50000, 7, 12).map((x) => x[0]);
  // SE of mean 0.155/√50000 = 0.00069 → 4 SE 0.0028; SE of sd 0.00049 → 4 SE 0.002.
  say('12 monthly steps compound to the annual log mean within 4 SE', Math.abs(mean(yr) - 0.05564614847381486) < 0.0028);
  say('… and to the annual log volatility within 4 SE', Math.abs(sd(yr) - 0.155) < 0.002);
  say('… and to a 7% mean simple annual return within 4 SE', Math.abs(mean(yr.map(Math.expm1)) - 0.07) < 0.003);
  const m2 = two([0.07, 0.035], [0.155, 0.055], 0.6);
  const yr2 = sampleFirstYearLogReturns(m2, 50000, 3, 12);
  // SE of a correlation estimate (1 − ρ²)/√N = 0.0029; 4 SE = 0.0115.
  say('monthly steps keep the annual log-return correlation 0.6 within 4 SE', Math.abs(corr(yr2.map((x) => x[0]), yr2.map((x) => x[1])) - 0.6) < 0.0115);
}

// ---- C. deterministic cases --------------------------------------------------------------------
h.section('C. zero volatility and zero return');
console.log('C. zero volatility, zero return');
{
  const cash = runSimulation({ holdings: H([['cash', 100000]]), years: 10, numPaths: 500 });
  say('cash (0% return, 0% volatility): every band exactly 100000', cash.bands.every((b) => b.p5 === 100000 && b.p95 === 100000));
  say('cash: no loss, no drawdown, 0% a year', cash.probLoss === 0 && cash.medianMaxDrawdown === 0 && cash.cagrMedian === 0);
  const up = simulateModel(one(0.05, 0), { years: 10, numPaths: 300 });
  say('5% with zero volatility: every path ends at 100000 × 1.05^10', up.bands[10].p5 === up.bands[10].p95 && close(up.median, 100000 * 1.05 ** 10, 1e-12));
  say('… CAGR exactly 5%, no drawdown, no loss', close(up.cagrMedian, 0.05, 1e-12) && up.medianMaxDrawdown === 0 && up.probLoss === 0);
  const down = simulateModel(one(-0.05, 0), { years: 10, numPaths: 300 });
  say('−5% with zero volatility: drawdown = 1 − 0.95^10 = 40.13%', close(down.medianMaxDrawdown, 1 - 0.95 ** 10, 1e-12));
  say('… every path loses: chance of loss 100%', down.probLoss === 1);
  const zeroRet = simulateModel(one(0, 0.2), { years: 5, numPaths: 20000 });
  // E[V_T] = V0 exactly; sd = V0·√(e^(5·0.04) − 1) = 47056; SE 333; 4 SE 1330.
  say('0% expected return, 20% volatility: expected value stays 100000, sample mean within 4 SE', zeroRet.expectedFinal === 100000 && Math.abs(zeroRet.meanFinal - 100000) < 1330);
  say('… but the median falls (volatility drag): median < 100000', zeroRet.median < 100000);
  const mixed = simulateModel({ values: [50000, 50000], arithMean: [0.07, 0], logVol: [0.155, 0], corr: [[1, 0], [0, 1]] }, { years: 10, numPaths: 2000 });
  say('a zero-volatility asset beside a risky one: finite, and less spread than the risky asset alone',
    numericFields(mixed).every(Number.isFinite) && mixed.p95 - mixed.p5 < runSimulation({ holdings: H([['us_stocks', 100000]]), years: 10, numPaths: 2000 }).p95 - runSimulation({ holdings: H([['us_stocks', 100000]]), years: 10, numPaths: 2000 }).p5);
}

// ---- D. correlation ------------------------------------------------------------------------------
h.section('D. correlation');
console.log('D. correlation: perfect, invalid, near-singular, repair');
{
  const p1 = sampleFirstYearLogReturns(two([0.07, 0.07], [0.155, 0.155], 1), 2000);
  say('ρ = +1: both assets draw identical log returns on every path', p1.every((x) => x[0] === x[1]));
  const m1 = sampleFirstYearLogReturns(two([0.07, 0.07], [0.155, 0.155], -1), 2000);
  const d = Math.log(1.07) - 0.155 ** 2 / 2;
  say('ρ = −1: deviations from the drift are exact mirror images', m1.every((x) => Math.abs((x[0] - d) + (x[1] - d)) < 1e-12));
  const ident = simulateModel(two([0.07, 0.07], [0.155, 0.155], 1), { years: 10, numPaths: 20000 });
  say('ρ = +1, identical assets: same analytic median as one asset (|log ratio| < 0.0174)', Math.abs(Math.log(ident.median / 174448.8666183353)) < 0.0174);
  const hedge = simulateModel(two([0.07, 0.07], [0.155, 0.155], -1), { years: 10, numPaths: 2000 });
  // With ρ = −1 each year's growth is 1.07·e^(−σ²/2)·cosh(σz) ≥ 1.07·e^(−σ²/2) = 1.0572: an exact floor.
  const floor = 100000 * (1.07 * Math.exp(-(0.155 ** 2) / 2)) ** 10;
  say('ρ = −1, 50/50 rebalanced: no path ends below 100000·(1.07·e^(−σ²/2))^10 = 174449', hedge.bands[10].p5 >= floor * (1 - 1e-12) && hedge.probLoss === 0);

  const mats: [string, number[][]][] = [
    ['not symmetric', [[1, 0.5], [0.4, 1]]], ['diagonal not 1', [[1, 0.2], [0.2, 0.9]]],
    ['outside −1 to 1', [[1, 1.2], [1.2, 1]]], ['not a number', [[1, NaN], [NaN, 1]]],
  ];
  for (const [label, m] of mats) {
    const r = simulateModel({ values: [1, 1], arithMean: [0.05, 0.05], logVol: [0.1, 0.1], corr: m }, { years: 5, numPaths: 100 });
    say(`invalid correlation (${label}): not simulated, with a reason`, r.state === 'invalid' && !!r.reason && correlationProblem(m) !== null);
  }
  const notPsd = [[1, 0.9, 0.9], [0.9, 1, -0.9], [0.9, -0.9, 1]];
  let threw = false; try { choleskyPsd(notPsd); } catch { threw = true; }
  say('a valid-looking but impossible matrix (0.9, 0.9, −0.9) is refused, not silently used', threw &&
    simulateModel({ values: [1, 1, 1], arithMean: [0, 0, 0], logVol: [0.1, 0.1, 0.1], corr: notPsd }, { years: 2, numPaths: 10 }).state === 'invalid');
  const near = [[1, 0.999999], [0.999999, 1]];
  const L = choleskyPsd(near);
  say('near-singular ρ = 0.999999: L·Lᵀ reconstructs the matrix to 1e-12', Math.abs(L[1][0] * L[0][0] - 0.999999) < 1e-12 && Math.abs(L[1][0] ** 2 + L[1][1] ** 2 - 1) < 1e-12);
  const nr = simulateModel(two([0.07, 0.05], [0.155, 0.1], 0.999999), { years: 10, numPaths: 1000 });
  say('… and simulates with finite results', nr.state === 'available' && numericFields(nr).every(Number.isFinite));

  const all = correlationMatrixInfo(ASSETS.map((a) => a.id));
  const n = all.matrix.length;
  let sym = true, diag = true, bounds = true;
  for (let i = 0; i < n; i++) { if (all.matrix[i][i] !== 1) diag = false; for (let j = 0; j < n; j++) { if (all.matrix[i][j] !== all.matrix[j][i]) sym = false; if (Math.abs(all.matrix[i][j]) > 1) bounds = false; } }
  say('13-asset table: repaired, and the repair is reported (largest change > 0)', all.repaired && all.maxChange > 0.01);
  say('… repaired matrix symmetric, unit diagonal, within ±1', sym && diag && bounds);
  let psd = true; try { choleskyPsd(all.matrix); } catch { psd = false; }
  say('… and positive semi-definite (Cholesky succeeds)', psd && correlationProblem(all.matrix) === null);
  const four = correlationMatrixInfo(['us_stocks', 'nasdaq', 'bonds', 'cash']);
  say('default 4-asset mix: not repaired, change 0 (table values used as they are)', !four.repaired && four.maxChange === 0);
  say('modelFor passes the same repaired matrix and the disclosure', modelFor(H(ASSETS.map((a) => [a.id, 1000] as [string, number]))).repaired);
}

// ---- E. covariance consistency ---------------------------------------------------------------------
h.section('E. covariance consistency');
console.log('E. risk panel and simulation describe the same portfolio');
{
  const port = H([['us_stocks', 60000], ['bonds', 40000]]);
  const rp = computeRiskProfile(port);
  // Python: E[G_i]E[G_j](e^(ρσσ) − 1) with 7%/15.5%, 3.5%/5.5%, ρ −0.05.
  say('60/40 expected one-year return = 5.6% (weighted arithmetic means)', close(rp.expReturn, 0.056, 1e-12));
  say('60/40 one-year volatility = 10.1562% (exact lognormal covariance)', close(rp.volatility, 0.10156215338580815, 1e-12));
  say('60/40 Sharpe = (5.6% − 2%)/10.1562% = 0.35446', close(rp.sharpe, 0.3544627481779102, 1e-10));
  say('single S&P: one-year simple volatility 16.685% (log volatility input 15.5%)', close(computeRiskProfile(H([['us_stocks', 1]])).volatility, 0.16685114044881846, 1e-12));
  // Phase 3H: the Ledger no longer takes a separate (log) volatility; its
  // retirement projection draws from this same model. No cash flows and no
  // inflation must then reproduce the Stress Test's terminal values.
  {
    const m60 = modelFor(port).model;
    const sim1 = simulateModel(m60, { years: 10, numPaths: 400, seed: 11, keepPaths: 400 });
    const ret1 = runRetirement(m60, { startingBalance: 100000, annualContribution: 0, yearsToRetire: 10, yearsInRetirement: 1,
      annualSpending: 0, otherIncome: 0, inflation: 0 }, { numPaths: 400, seed: 11, rebalancing: 'annual' });
    const simTen = sim1.samplePaths.map((p) => p[10]).sort((a, b) => a - b);
    const sameMedian = close(ret1.bands[10].p50, quantileSorted(simTen, 0.5), 1e-12);
    say('Ledger retirement uses the same draws: zero flows reproduce the simulation\'s year-10 median', sameMedian);
  }
  const y1 = runSimulation({ holdings: port, years: 1, numPaths: 100000 });
  const paths = simulateModel(modelFor(port).model, { years: 1, numPaths: 100000, keepPaths: 100000 }).samplePaths.map((p) => p[1] / p[0] - 1);
  // T-M3. SE of the sample sd ≈ σ/√(2N) = 0.00023 (plus excess kurtosis); 4 SE ≈ 0.001.
  say('T-M3: simulated one-year return sd = panel volatility within 0.001', Math.abs(sd(paths) - rp.volatility) < 0.001);
  say('T-M3: simulated one-year mean = panel expected return within 4 SE (0.0013)', Math.abs(y1.meanFinal / y1.startValue - 1 - rp.expReturn) < 0.0013);
  const s2 = sampleFirstYearLogReturns(two([0.07, 0.035], [0.155, 0.055], -0.05), 100000);
  const cov = simpleCovariance([0.07, 0.035], [0.155, 0.055], [[1, -0.05], [-0.05, 1]]);
  const a = s2.map((x) => Math.expm1(x[0])), b = s2.map((x) => Math.expm1(x[1]));
  const ma = mean(a), mb = mean(b);
  const sampleCov = a.reduce((acc, x, i) => acc + (x - ma) * (b[i] - mb), 0) / (a.length - 1);
  // SE of the covariance ≈ σaσb/√N = 0.0000290; 4 SE = 0.000116.
  say('simple-return covariance formula = sampled covariance within 4 SE', Math.abs(sampleCov - cov[0][1]) < 0.000116);
  say('log-return correlation of the draws = −0.05 within 4 SE (0.0126)', Math.abs(corr(s2.map((x) => x[0]), s2.map((x) => x[1])) + 0.05) < 0.0126);
  const big = H(ASSETS.map((x) => [x.id, 1000] as [string, number]));
  const c = simpleCovariance(modelFor(big).model.arithMean, modelFor(big).model.logVol, modelFor(big).model.corr);
  let covPsd = true; try { choleskyPsd(c.map((row, i) => row.map((v, j) => (c[i][i] > 0 && c[j][j] > 0 ? v / Math.sqrt(c[i][i] * c[j][j]) : i === j ? 1 : 0)))); } catch { covPsd = false; }
  say('13-asset simple-return covariance is positive semi-definite', covPsd);
}

// ---- F. rebalancing ------------------------------------------------------------------------------------
h.section('F. rebalancing');
console.log('F. rebalancing vs buy-and-hold');
{
  const det: SimModel = { values: [50000, 50000], arithMean: [0.10, 0], logVol: [0, 0], corr: [[1, 0], [0, 1]] };
  const reb = simulateModel(det, { years: 10, numPaths: 10, rebalancing: 'annual' });
  const bh = simulateModel(det, { years: 10, numPaths: 10, rebalancing: 'buyhold' });
  say('deterministic 10%/0%, rebalanced yearly: 100000 × 1.05^10 = 162889.46', close(reb.median, 162889.4626777442, 1e-12));
  say('deterministic, buy and hold: 50000 × 1.1^10 + 50000 = 179687.12', close(bh.median, 179687.12300500012, 1e-12));
  say('buy and hold: the growing asset drifts to 72.17% of the portfolio', close(bh.medianFinalWeights[0], 0.7217385466257998, 1e-12));
  say('rebalanced: weights reset each year, so the final-year drift is only 10%/5% of a year', close(reb.medianFinalWeights[0], 0.55 / 1.05, 1e-12));
  say('expected values: rebalanced (1 + Σwm)^T, buy and hold Σ v(1 + m)^T', close(reb.expectedFinal, 162889.4626777442) && close(bh.expectedFinal, 179687.12300500012));
  const port = H([['us_stocks', 60000], ['bonds', 40000]]);
  const r1 = runSimulation({ holdings: port, years: 1, numPaths: 3000, rebalancing: 'annual' });
  const b1 = runSimulation({ holdings: port, years: 1, numPaths: 3000, rebalancing: 'buyhold' });
  say('over one year the two modes are identical (no rebalance has happened yet)', r1.median === b1.median && r1.p5 === b1.p5 && r1.p95 === b1.p95);
  const r10 = runSimulation({ holdings: port, years: 10, numPaths: 20000, rebalancing: 'annual' });
  const b10 = runSimulation({ holdings: port, years: 10, numPaths: 20000, rebalancing: 'buyhold' });
  say('60/40 expected values: rebalanced 100000 × 1.056^10, buy and hold 60000·1.07^10 + 40000·1.035^10',
    close(r10.expectedFinal, 100000 * 1.056 ** 10) && close(b10.expectedFinal, 60000 * 1.07 ** 10 + 40000 * 1.035 ** 10));
  // sd of rebalanced V_10 ≈ 41000 (√(E[G²]^10 − E[G]^20)·V0); SE over 20000 ≈ 290; 4 SE ≈ 1200.
  say('rebalanced sample mean = expected value within 1200 (4 SE)', Math.abs(r10.meanFinal - r10.expectedFinal) < 1200);
  say('buy and hold: stocks drift above their 60% target (median > 0.6)', b10.medianFinalWeights[0] > 0.62);
  say('buy and hold has the wider 5th–95th range (the stock share grows)', b10.p95 - b10.p5 > r10.p95 - r10.p5);
  say('the mode is reported with the result', r10.rebalancing === 'annual' && b10.rebalancing === 'buyhold');
  say('default mode is annual rebalancing', runSimulation({ holdings: port, years: 2, numPaths: 10 }).rebalancing === 'annual' && DEFAULT_ASSUMPTIONS.rebalancing === 'annual');
  const viaSettings = runSimulation({ holdings: port, years: 10, numPaths: 2000, assumptions: A({ rebalancing: 'buyhold' }) });
  say('the Settings choice reaches the simulation', viaSettings.rebalancing === 'buyhold' && viaSettings.median === runSimulation({ holdings: port, years: 10, numPaths: 2000, rebalancing: 'buyhold' }).median);
}

// ---- G. drawdown ------------------------------------------------------------------------------------------
h.section('G. drawdown');
console.log('G. maximum drawdown');
{
  say('[100, 80, 120, 90]: largest fall 120 → 90 = 25%', close(maxDrawdown([100, 80, 120, 90]), 0.25));
  say('[100, 90, 95]: the starting value counts as a peak = 10%', close(maxDrawdown([100, 90, 95]), 0.1));
  say('[100, 110, 120]: rising only = 0', maxDrawdown([100, 110, 120]) === 0);
  say('[100, 50, 200, 100]: two equal falls = 50%', close(maxDrawdown([100, 50, 200, 100]), 0.5));
  say('[100, 0]: total loss = 100%', maxDrawdown([100, 0]) === 1);
  const yearly = simulateModel(one(0.07, 0.155), { years: 10, numPaths: 4000, seed: 5 });
  const monthly = simulateModel(one(0.07, 0.155), { years: 10, numPaths: 4000, seed: 5, stepsPerYear: 12 });
  say('monthly observations find deeper falls than year-end ones (median drawdown)', monthly.medianMaxDrawdown > yearly.medianMaxDrawdown + 0.02);
  say('… while the year-end distribution keeps its calibration (median |log ratio| < 0.04)', Math.abs(Math.log(monthly.median / yearly.median)) < 0.04);
  say('drawdown percentiles ordered: median ≤ 95th', yearly.medianMaxDrawdown <= yearly.p95MaxDrawdown);
  const bonds = runSimulation({ holdings: H([['bonds', 100000]]), years: 10, numPaths: 5000 });
  const em = runSimulation({ holdings: H([['emerging', 100000]]), years: 10, numPaths: 5000 });
  say('drawdown scales with risk: bonds < emerging', bonds.medianMaxDrawdown < em.medianMaxDrawdown);
}

// ---- H. percentiles and loss -----------------------------------------------------------------------------
h.section('H. percentiles');
console.log('H. percentiles and loss probability');
{
  // NumPy/R type 7 (Python reference): [1,2,3,4] → 2.5, 1.15, 3.85; [10..50] at 0.25 → 20.
  say('type-7 quantile: median of [1,2,3,4] = 2.5', quantileSorted([1, 2, 3, 4], 0.5) === 2.5);
  say('type-7 quantile: 5th percentile of [1,2,3,4] = 1.15', close(quantileSorted([1, 2, 3, 4], 0.05), 1.15));
  say('type-7 quantile: 95th percentile of [1,2,3,4] = 3.85', close(quantileSorted([1, 2, 3, 4], 0.95), 3.85));
  say('type-7 quantile: 25th percentile of [10,20,30,40,50] = 20', quantileSorted([10, 20, 30, 40, 50], 0.25) === 20);
  say('quantile of an empty sample is not a number (never 0)', Number.isNaN(quantileSorted([], 0.5)));
  const r = runSimulation({ holdings: H([['us_stocks', 50000], ['nasdaq', 20000], ['bonds', 20000], ['cash', 10000]]), years: 15, numPaths: 3000 });
  say('bands ordered 5th ≤ 25th ≤ median ≤ 75th ≤ 95th in every year', r.bands.every((b) => b.p5 <= b.p25 && b.p25 <= b.p50 && b.p50 <= b.p75 && b.p75 <= b.p95));
  say('terminal statistics are the final year\'s band', r.median === r.bands[15].p50 && r.p5 === r.bands[15].p5 && r.p95 === r.bands[15].p95);
  say('annualised-return percentiles ordered and consistent with the terminal median',
    r.cagrP5 <= r.cagrMedian && r.cagrMedian <= r.cagrP95 && Math.abs(r.cagrMedian - (Math.pow(r.median / r.startValue, 1 / 15) - 1)) < 1e-4);
  const firstPath = r.samplePaths[0];
  say('sample paths are actual paths, not band lines: path 0 is not the median band', firstPath.some((v, y) => v !== r.bands[y].p50));
  say('loss is nominal and strict: a cash portfolio that ends exactly at its start is not a loss', runSimulation({ holdings: H([['cash', 1]]), years: 3, numPaths: 10 }).probLoss === 0);
  const lossCount = simulateModel(modelFor(H([['us_stocks', 100]])).model, { years: 5, numPaths: 2000, keepPaths: 2000 });
  const byHand = lossCount.samplePaths.filter((p) => p[5] < p[0]).length / 2000;
  say('chance of loss = share of paths ending below the start, counted by hand', lossCount.probLoss === byHand);
}

// ---- I. seeds ----------------------------------------------------------------------------------------------
h.section('I. seeds');
console.log('I. seeds, common random numbers, deliberate resimulation');
{
  const port = H([['us_stocks', 60000], ['bonds', 40000]]);
  const a = runSimulation({ holdings: port, years: 10, numPaths: 2000, seed: 42 });
  const b = runSimulation({ holdings: port, years: 10, numPaths: 2000, seed: 42 });
  say('same inputs and seed: bit-identical results', JSON.stringify(a) === JSON.stringify(b));
  const c = runSimulation({ holdings: port, years: 10, numPaths: 2000, seed: 43 });
  say('a different seed: a different sample', c.median !== a.median);
  const longer = runSimulation({ holdings: port, years: 20, numPaths: 2000, seed: 42 });
  say('T-M7: a longer horizon keeps years 0–10 exactly (common random numbers)', a.bands.every((band, y) => JSON.stringify(band) === JSON.stringify(longer.bands[y])));
  const more = runSimulation({ holdings: port, years: 10, numPaths: 5000, seed: 42 });
  say('more paths keep the first paths exactly', JSON.stringify(more.samplePaths.slice(0, 40)) === JSON.stringify(a.samplePaths));
  const m7 = simulateModel(one(0.07, 0.155), { years: 10, numPaths: 3000, seed: 9 });
  const m8 = simulateModel(one(0.08, 0.155), { years: 10, numPaths: 3000, seed: 9 });
  say('changing only the expected return scales every path by (1.08/1.07)^10: the effect, not noise', close(m8.median / m7.median, (1.08 / 1.07) ** 10, 1e-10) && close(m8.p5 / m7.p5, (1.08 / 1.07) ** 10, 1e-10));
  const re = runSimulation({ holdings: port, years: 10, numPaths: 2000, seed: newSeed() });
  say('a new sample (explicit action) draws a new seed and different results', re.median !== a.median && re.seed !== 42);
  const seeds = new Set(Array.from({ length: 50 }, () => newSeed()));
  say('new seeds are whole numbers in range and do not repeat in 50 draws', seeds.size === 50 && [...seeds].every((s) => Number.isInteger(s) && s >= 1 && s < 2 ** 31));
  say('no hidden randomness: the engine and frontier never call Math.random',
    !/Math\.random/.test(readFileSync('src/lib/risk.ts', 'utf8')) &&
    (readFileSync('src/lib/montecarlo.ts', 'utf8').match(/Math\.random/g) ?? []).length === 1);
  const saved = { seed: 12345, years: 25, numPaths: 10000 };
  // Phase 3H adds the display basis: a pre-3H save gains 'nominal' (the old display), a saved 'real' is kept.
  say('saved seed, horizon and path count revive unchanged (pre-3H save gains basis "nominal"; "real" kept)',
    JSON.stringify(reviveSimState(saved)) === JSON.stringify({ ...saved, basis: 'nominal' }) &&
    reviveSimState({ ...saved, basis: 'real' })!.basis === 'real');
  const badSaved = reviveSimState({ seed: -1, years: 99, numPaths: 2.5 });
  say('invalid saved values fall back (seed 1, 10 years, settings path count)', JSON.stringify(badSaved) === JSON.stringify(DEFAULT_SIM_STATE));
}

// ---- J. frontier ------------------------------------------------------------------------------------------------
h.section('J. frontier');
console.log('J. risk-return frontier');
{
  const port = H([['us_stocks', 40000], ['nasdaq', 20000], ['bonds', 20000], ['gold', 10000], ['cash', 10000]]);
  const f = computeFrontier(port);
  say('every sampled mix is long-only and fully invested', f.weights.every((w) => w.every((x) => x >= 0) && Math.abs(w.reduce((a, b) => a + b, 0) - 1) < 1e-12));
  say('every single-asset corner is sampled', [0, 1, 2, 3, 4].every((i) => f.weights.some((w) => w[i] === 1)));
  say('the sample count includes corners, pair edges and 800 random mixes', f.sampleCount === 5 + 10 * 9 + 800);
  const dominatedOnLine = f.envelope.some((e) => [...f.cloud, f.current!].some((p) => p.risk < e.risk - 1e-12 && p.ret > e.ret + 1e-12));
  say('no point on the line is beaten on both risk and return by a plotted mix', !dominatedOnLine);
  say('the line rises: risk and return both increase along it', f.envelope.every((p, i) => i === 0 || (p.risk > f.envelope[i - 1].risk && p.ret > f.envelope[i - 1].ret)));
  const above = [...f.cloud, f.current!].some((p) => f.envelope.every((e) => !(e.risk <= p.risk + 1e-12 && e.ret >= p.ret - 1e-12)));
  say('T-M9: no plotted mix (yours included) sits above the line', !above);
  say('the frontier is deterministic (seeded)', JSON.stringify(computeFrontier(port).envelope) === JSON.stringify(f.envelope));
  say('the current portfolio uses the risk panel\'s numbers', close(f.current!.risk, computeRiskProfile(port).volatility) && close(f.current!.ret, computeRiskProfile(port).expReturn));
  say('nonDominated([(1,1),(2,0.5),(2,2),(0.5,0.2)]) keeps (0.5,0.2),(1,1),(2,2)',
    JSON.stringify(nonDominated([{ risk: 1, ret: 1 }, { risk: 2, ret: 0.5 }, { risk: 2, ret: 2 }, { risk: 0.5, ret: 0.2 }])) === JSON.stringify([{ risk: 0.5, ret: 0.2 }, { risk: 1, ret: 1 }, { risk: 2, ret: 2 }]));

  // Two-asset reference, written out independently: S&P and bonds.
  const E1 = 1.07, E2 = 1.035, s1 = 0.155, s2 = 0.055, rho = -0.05;
  const C11 = E1 * E1 * Math.expm1(s1 * s1), C22 = E2 * E2 * Math.expm1(s2 * s2), C12 = E1 * E2 * Math.expm1(rho * s1 * s2);
  const wMvp = (C22 - C12) / (C11 + C22 - 2 * C12);
  const riskAt = (w: number) => Math.sqrt(w * w * C11 + (1 - w) ** 2 * C22 + 2 * w * (1 - w) * C12);
  const f2 = computeFrontier(H([['us_stocks', 50], ['bonds', 50]]));
  const minRisk = f2.envelope[0];
  say(`two assets: minimum-variance stock weight ${wMvp.toFixed(4)} (analytic); sampled minimum within 1e-4 of its risk`, minRisk.risk >= riskAt(wMvp) - 1e-12 && minRisk.risk - riskAt(wMvp) < 1e-4);
  say('two assets: every point on the line lies on the analytic curve', f2.envelope.every((p) => Math.abs(p.risk - riskAt((p.ret - 0.035) / 0.035)) < 1e-12));
  say('two assets: the line starts at the minimum-variance mix, not below it', f2.envelope.every((p) => (p.ret - 0.035) / 0.035 >= wMvp - 0.01));
  say('two assets: the line ends at the all-stock corner', close(f2.envelope[f2.envelope.length - 1].ret, 0.07));

  // Three-asset reference: brute-force simplex grid, step 0.005 (20301 mixes), independent of the sampler.
  const ids = ['us_stocks', 'bonds', 'gold'];
  const mm = modelFor(H(ids.map((id) => [id, 1] as [string, number]))).model;
  const C = simpleCovariance(mm.arithMean, mm.logVol, mm.corr);
  const grid: { risk: number; ret: number }[] = [];
  for (let i = 0; i <= 200; i++) for (let j = 0; i + j <= 200; j++) {
    const w = [i / 200, j / 200, (200 - i - j) / 200];
    let v = 0; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) v += w[a] * w[b] * C[a][b];
    grid.push({ risk: Math.sqrt(v), ret: w[0] * mm.arithMean[0] + w[1] * mm.arithMean[1] + w[2] * mm.arithMean[2] });
  }
  const f3 = computeFrontier(H(ids.map((id) => [id, 1] as [string, number])));
  // Approximation gap: how far a brute-force mix rises above the line as
  // drawn (straight segments between sampled points). The bound, 10 bp,
  // was set before measuring. Measured 5.7 bp. The stricter step measure
  // (best sampled return at no more risk) is 14.3 bp, near the all-stock
  // corner where the pair edges are 10% apart; it is printed, and the
  // limitation is documented.
  const env = f3.envelope;
  let gapLine = 0, gapStep = 0;
  for (const g of grid) {
    let best = -Infinity;
    for (const e of env) if (e.risk <= g.risk + 1e-12) best = Math.max(best, e.ret);
    if (best > -Infinity) gapStep = Math.max(gapStep, g.ret - best);
    if (g.risk < env[0].risk || g.risk > env[env.length - 1].risk) continue;
    let k = 0; while (k < env.length - 2 && env[k + 1].risk < g.risk) k++;
    const line = env[k].ret + (env[k + 1].ret - env[k].ret) * (g.risk - env[k].risk) / (env[k + 1].risk - env[k].risk);
    gapLine = Math.max(gapLine, g.ret - line);
  }
  console.log(`    three assets vs brute-force grid: above the drawn line by at most ${(gapLine * 1e4).toFixed(2)} bp; step measure ${(gapStep * 1e4).toFixed(2)} bp`);
  say('three assets: no brute-force mix is more than 10 bp above the drawn line', gapLine < 0.001);
  say('three assets: no sampled point beats the brute-force frontier by more than grid error', f3.cloud.every((p) => grid.some((g) => g.risk <= p.risk + 2e-3 && g.ret >= p.ret - 2e-4)));
  const negF = computeFrontier(H([['us_stocks', 50], ['bonds', 50]]), 200, A({ assetOverrides: { us_stocks: { expReturn: -0.1 }, bonds: { expReturn: -0.02 } } }));
  say('negative expected returns: finite frontier, line starts at minimum risk', negF.cloud.every((p) => Number.isFinite(p.risk) && Number.isFinite(p.ret)) && negF.envelope.length >= 1);
  const chart = readFileSync('src/components/EfficientFrontier.tsx', 'utf8');
  say('chart axis no longer scales the minimum by 0.9 (which broke below zero)', !/Math\.min\(\.\.\.rets\) \* 0\.9/.test(chart) && /lo - pad/.test(chart));
  say('chart labels the line as sampled, not "efficient frontier"', /best sampled mixes/.test(chart) && !/> efficient frontier</.test(chart));
}

// ---- K. invalid and extreme ----------------------------------------------------------------------------------------
h.section('K. invalid and extreme inputs');
console.log('K. invalid and extreme inputs');
{
  const bad: [string, SimModel, Partial<{ years: number; numPaths: number }>][] = [
    ['horizon 0', one(0.07, 0.15), { years: 0 }], ['horizon 2.5', one(0.07, 0.15), { years: 2.5 }], ['horizon 101', one(0.07, 0.15), { years: 101 }],
    ['0 paths', one(0.07, 0.15), { numPaths: 0 }], ['a million paths', one(0.07, 0.15), { numPaths: 1_000_000 }],
    ['expected return −100%', one(-1, 0.15), {}], ['volatility NaN', one(0.07, NaN), {}], ['negative volatility', one(0.07, -0.1), {}],
    ['negative holding', { ...one(0.07, 0.1), values: [-5] }, {}],
  ];
  for (const [label, model, o] of bad) {
    const r = simulateModel(model, { years: 10, numPaths: 100, ...o });
    say(`${label}: not simulated, reason given, no NaN`, r.state === 'invalid' && !!r.reason && numericFields(r).every(Number.isFinite));
  }
  const empty = runSimulation({ holdings: [], years: 10, numPaths: 100 });
  say('no holdings: empty state, zeros (nothing invested), no NaN', empty.state === 'empty' && numericFields(empty).every(Number.isFinite));
  const extreme = runSimulation({ holdings: H([['us_stocks', 1e12], ['emerging', 1]]), years: 30, numPaths: 10000,
    assumptions: A({ assetOverrides: { us_stocks: { expReturn: 0.30, volatility: 1.0 }, emerging: { expReturn: -0.2, volatility: 1.0 } } }) });
  say('extremes (30% return, 100% volatility, 30 years, $1 trillion): all outputs finite', extreme.state === 'available' && numericFields(extreme).every(Number.isFinite));
  const rpEmpty = computeRiskProfile([]);
  say('empty portfolio risk profile: zeros, finite', [rpEmpty.expReturn, rpEmpty.volatility, rpEmpty.sharpe].every((x) => x === 0));
}

// ---- L. saved settings ---------------------------------------------------------------------------------------------
h.section('L. saved settings');
console.log('L. saved settings compatibility');
{
  const old = { assumptions: { riskFreeRate: 0.03, tailSeverity: 'severe', defaultNumPaths: 10000, assetOverrides: { bonds: { expReturn: 0.04 } } }, display: {} };
  const r = reviveSettings(old, DEFAULT_SETTINGS)!;
  say('pre-3G saved settings load: rate, paths and overrides kept', r.assumptions.riskFreeRate === 0.03 && r.assumptions.defaultNumPaths === 10000 && r.assumptions.assetOverrides.bonds?.expReturn === 0.04);
  say('… the retired tail choice is kept but ignored, and rebalancing defaults to annual', r.assumptions.tailSeverity === 'severe' && r.assumptions.rebalancing === 'annual');
  say('an unknown rebalancing value falls back to annual', reviveSettings({ assumptions: { rebalancing: 'monthly' } }, DEFAULT_SETTINGS)!.assumptions.rebalancing === 'annual');
  say('buy and hold is kept when saved', reviveSettings({ assumptions: { rebalancing: 'buyhold' } }, DEFAULT_SETTINGS)!.assumptions.rebalancing === 'buyhold');
  const port = H([['us_stocks', 60000], ['bonds', 40000]]);
  say('the retired tail setting changes nothing (all four values bit-identical)',
    (['severe', 'realistic', 'mild', 'none'] as const).every((t) => runSimulation({ holdings: port, years: 5, numPaths: 500, assumptions: A({ tailSeverity: t }) }).median === runSimulation({ holdings: port, years: 5, numPaths: 500 }).median));
}

// ---- M. interface and performance ------------------------------------------------------------------------------------
h.section('M. interface and performance');
console.log('M. interface source checks and performance');
{
  const st = readFileSync('src/modules/StressTest.tsx', 'utf8');
  const settings = readFileSync('src/modules/Settings.tsx', 'utf8');
  say('no "Worst case" / "Best case" labels', !/Worst case|Best case/i.test(st));
  say('5th and 95th percentile labels with their meaning', /label="5th percentile"/.test(st) && /label="95th percentile"/.test(st) && /1 in 20 paths ended below/.test(st));
  say('loss is labelled nominal, before inflation, fees and taxes', /Chance of a nominal loss/.test(st) && /before inflation, fees and taxes/.test(st));
  say('drawdown labelled year-end, with the intra-year caveat', /Median year-end drawdown/.test(st) && /falls within a year are not simulated/.test(st));
  say('pointwise bands explained, not guarantees', /no single path follows a band/.test(st) && /not guarantees/.test(st) && /see the stress scenarios for extremes/.test(st));
  say('explicit "New sample" control and the sample number shown', /New sample/.test(st) && /sample #\$\{seed\}/.test(st));
  say('rebalancing mode shown and switchable', /REBALANCING_LABEL\[rebalancing\]/.test(st) && /setRebalancing\(r\)/.test(st));
  say('volatility and Sharpe labelled as one year at starting weights', /Volatility \(1 year\)/.test(st) && /One year at your starting weights/.test(st));
  say('correlation repair disclosed', /adjusted to the nearest valid set/.test(st));
  say('Settings: Student-t severity control gone, distribution and rebalancing explained', !/Fat-tail severity"/.test(settings) && /Return distribution/.test(settings) && /title="Rebalancing"/.test(settings));
  say('Settings: About benchmark updated to 5.72% and LBO to 15.56%', /5\.72%/.test(settings) && /15\.56%/.test(settings) && !/6\.03%/.test(settings) && !/13\.65%/.test(settings));
  const all = H(ASSETS.map((a) => [a.id, 1000] as [string, number]));
  const t0 = performance.now();
  const heavy = runSimulation({ holdings: all, years: 30, numPaths: 10000 });
  const ms = performance.now() - t0;
  console.log(`    13 assets × 30 years × 10,000 paths: ${ms.toFixed(0)} ms`);
  say('largest interactive workload (13 assets, 30 years, 10,000 paths) runs in under 3 s', heavy.state === 'available' && ms < 3000);
}

const s = h.finish(MIN_ASSERTIONS);
console.log();
for (const l of s.lines) console.log(l);
process.exitCode = s.exitCode;
