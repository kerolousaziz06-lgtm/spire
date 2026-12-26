// ============================================================
// verify-math.ts — re-verification harness for the pure engines.
//
//   npm run verify:math
//
// CLAUDE.md requires that any formula change be re-verified against
// hand-computed cases with the numbers shown. This runs the real engines
// in node (bundled by esbuild, no browser) and prints those cases.
//
// Math.random is replaced with a seeded PRNG, so two runs are directly
// comparable and a change in output means a change in the maths.
//
// Section D is the one that matters most: it checks every one of the 8178
// portfolios a user can actually build, not just the default.
//
// Pass/fail: every assertion goes through check() (scripts/verify/harness.ts),
// which records it by name and returns the PASS/FAIL text printed inline.
// The process exits 0 only if every assertion passed and at least
// MIN_ASSERTIONS ran; 1 if any failed or too few ran; 2 if an unexpected
// exception stopped the run. Lines printed WITHOUT check() are diagnostics
// (values, tables, the pre-repair Cholesky scan) and cannot fail a run.
// ============================================================
import { createHarness, EXIT_ABORTED } from './verify/harness';
import { ASSETS, ASSET_BY_ID, correlation, correlationMatrix, type Holding } from '../src/lib/assets';
import { runSimulation } from '../src/lib/montecarlo';
import { DEFAULT_ASSUMPTIONS, TAIL_SEVERITIES, type Assumptions } from '../src/lib/settings';
import { computeRiskProfile, computeFrontier } from '../src/lib/risk';
import { CRASH_EVENTS, replayCrash } from '../src/lib/crashes';
import { dupont, multiples, profitability, SAMPLE_INPUT } from '../src/lib/analysis';
import { runDcf } from '../src/lib/dcf';
import { runLbo, SAMPLE_LBO } from '../src/lib/lbo';
import { runMna, type MnaCompany, type MnaDeal } from '../src/lib/mna';
import { runQuery, coverage as scrCoverage, EMPTY_QUERY, type ScreenerRow } from '../src/lib/screener';
import { SAMPLE_MONTH as SAMPLE_MONTH_K, computeMonth, buildFlow, flowImbalance, emptyMonth, computeSeries, annualSavings, applyWhatIf, computeWhatIf, whatIfLines, rateSavings, rateCategory, runway, reviveBudget, SAMPLE_BUDGET, type MonthEntry } from '../src/lib/budget';

function mulberry32(a: number) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seed = (s: number) => { (Math as any).random = mulberry32(s); };

// ---------- assertion bookkeeping ----------
// The number of assertions this script is expected to run. Raise it when
// checks are added; never lower it to make a run pass. Baseline before the
// harness existed: 120 PASS/FAIL checks (A 5, E 1, F 12, G 26, H 8, I 6,
// J 29, K 25, L 8). Section D's three post-repair counts were printed but
// not asserted; they are now asserted, giving 123.
const MIN_ASSERTIONS = 141;
const harness = createHarness();
const check = harness.check;

// An exception anywhere below means verification did not complete. That is
// a failure, never a pass, and never silently swallowed.
process.on('uncaughtException', (err) => {
  console.error('\n' + '='.repeat(74));
  console.error('VERIFICATION ABORTED: unexpected exception');
  console.error('='.repeat(74));
  console.error(err);
  console.error(`\n${harness.outcomes().length} assertions had run before the exception.`);
  console.error('RESULT: FAIL');
  process.exit(EXIT_ABORTED);
});
process.on('unhandledRejection', (err) => {
  throw err instanceof Error ? err : new Error(String(err));
});

const f = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : String(x));
const pct = (x: number, d = 2) => (Number.isFinite(x) ? (x * 100).toFixed(d) + '%' : String(x));

// ---------- independent, STRICT cholesky: no clamping, reports failure ----------
function strictChol(m: number[][]): { ok: boolean; failAt?: number; failVal?: number } {
  const n = m.length;
  const L = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = 0;
      for (let k = 0; k < j; k++) s += L[i][k] * L[j][k];
      if (i === j) {
        const d = m[i][i] - s;
        if (d <= 0) return { ok: false, failAt: i, failVal: d };
        L[i][j] = Math.sqrt(d);
      } else L[i][j] = (m[i][j] - s) / L[j][j];
    }
  }
  return { ok: true };
}

// ---------- Jacobi eigenvalues for a symmetric matrix ----------
function eigSym(mIn: number[][]): { values: number[]; vectors: number[][] } {
  const n = mIn.length;
  const a = mIn.map((r) => r.slice());
  let v = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] * a[i][j];
    if (off < 1e-18) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(a[p][q]) < 1e-18) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) {
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < n; k++) {
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < n; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  return { values: a.map((r, i) => r[i]), vectors: v };
}

const corrMatrix = (ids: string[]) => ids.map((x) => ids.map((y) => (x === y ? 1 : correlation(x, y))));

const H = (pairs: [string, number][]): Holding[] => pairs.map(([assetId, dollars]) => ({ assetId, dollars }));

console.log('='.repeat(74));
console.log('A. CLAUDE.md verified cases');
console.log('='.repeat(74));
harness.section('A. CLAUDE.md verified cases');

seed(12345);
const spx = runSimulation({ holdings: H([['us_stocks', 100000]]), years: 10, numPaths: 20000 });
const annualized = Math.pow(spx.median / 100000, 1 / 10) - 1;
console.log(`100% S&P, 10y, 20k paths`);
console.log(`  median            $${spx.median.toFixed(0)}`);
console.log(`  annualized        ${pct(annualized)}   (Phase 3G analytic: 1.07*exp(-0.155^2/2)-1 = ${pct(1.07 * Math.exp(-0.155 * 0.155 / 2) - 1)}; was 6.03% when 7% was the log drift and draws were Student-t; see verify:portfolio A)`);
console.log(`  medianMaxDrawdown ${pct(spx.medianMaxDrawdown)}`);
console.log(`  probLoss          ${pct(spx.probLoss)}`);

seed(12345);
const cashOnly = runSimulation({ holdings: H([['cash', 100000]]), years: 10, numPaths: 5000 });
console.log(`100% cash, 10y      median $${cashOnly.median.toFixed(0)}  (CLAUDE.md: stays flat)`);

// drawdowns scale with risk
seed(999);
const lowRisk = runSimulation({ holdings: H([['bonds', 100000]]), years: 10, numPaths: 5000 });
seed(999);
const highRisk = runSimulation({ holdings: H([['emerging', 100000]]), years: 10, numPaths: 5000 });
console.log(`drawdown scaling    bonds ${pct(lowRisk.medianMaxDrawdown)} < emerging ${pct(highRisk.medianMaxDrawdown)}  -> ${check('drawdown scales with risk: bonds < emerging', lowRisk.medianMaxDrawdown < highRisk.medianMaxDrawdown)}`);

const allStocks = H([['us_stocks', 100000]]);
const diversified = H([['us_stocks', 50000], ['nasdaq', 20000], ['bonds', 20000], ['cash', 10000]]);
const c2008 = CRASH_EVENTS.find((e) => e.id.includes('2008')) ?? CRASH_EVENTS[0];
const r1 = replayCrash(allStocks, c2008), r2 = replayCrash(diversified, c2008, 'buyhold');
const r1b = replayCrash(allStocks, c2008);
const r2a = replayCrash(diversified, c2008, 'annual');
console.log(`\n2008-style stress scenario (illustrative: assumed declines, not market data; asserted in verify:scenarios)`);
console.log(`  100% stocks       ${pct(r1.troughDrop)}   (assumed stock decline 55%)`);
console.log(`  diversified, buy-and-hold  ${pct(r2.troughDrop)}   (= 0.5*55% + 0.2*54% + 0.2*5% + 0.1*0%; the old "-23%" note had no basis)`);
console.log(`  diversified, yearly rebalancing  ${pct(r2a.troughDrop)}   (rebalanced at month 12 of the 17-month shock)`);
console.log(`  deterministic     ${check('2008 replay deterministic on repeat', r1.troughDrop === r1b.troughDrop, 'PASS (identical on repeat)')}`);

const dp = dupont(SAMPLE_INPUT);
if (!dp) throw new Error('dupont returned null for the complete SAMPLE_INPUT');
const dpProduct = dp.netMargin * dp.assetTurnover * dp.equityMultiplier!;   // positive equity: never null
console.log(`\nDuPont              margin*turnover*leverage = ${f(dpProduct, 8)}  vs reported ROE ${f(dp.roeReported!, 8)}  -> ${check('DuPont factors multiply back to reported ROE', Math.abs(dpProduct - dp.roeReported!) < 1e-9)}`);

const lbo2 = runLbo({ ...SAMPLE_LBO, leverage: 2.0 });
const lbo5 = runLbo({ ...SAMPLE_LBO, leverage: 5.0 });
const impliedIrr = Math.pow(lbo2.moic!, 1 / SAMPLE_LBO.years) - 1;
console.log(`LBO 2.0x            IRR ${pct(lbo2.irr!)}  MOIC ${f(lbo2.moic!)}  MOIC^(1/${SAMPLE_LBO.years})-1 = ${pct(impliedIrr)}  -> ${check('LBO 2.0x IRR equals MOIC^(1/years)-1', Math.abs(lbo2.irr! - impliedIrr) < 1e-6)}`);
console.log(`LBO leverage        2.0x IRR ${pct(lbo2.irr!)} -> 5.0x IRR ${pct(lbo5.irr!)}   (CLAUDE.md: 13.6% -> 20.6%; Phase 3F keeps cash left after the debt is repaid: 15.6% -> 20.6%, see verify:lbo A)`);
const dcf = runDcf({ baseFcf: 100, growth: 0.08, years: 10, terminalGrowth: 0.025, discountRate: 0.09, netDebt: 200, sharesOutstanding: 100, sharePrice: 30 });
console.log(`DCF                 EV ${f(dcf.enterpriseValue ?? NaN)}  equity ${f(dcf.equityValue ?? NaN)}  perShare ${f(dcf.intrinsicPerShare ?? NaN)}  finite=${check('DCF intrinsic value per share is finite', Number.isFinite(dcf.intrinsicPerShare))}`);

console.log('\n' + '='.repeat(74));
console.log('B. Is the correlation matrix positive definite?');
console.log('='.repeat(74));
harness.section('B. Is the correlation matrix positive definite?');
const order = ASSETS.map((a) => a.id);
for (let n = 2; n <= order.length; n++) {
  const ids = order.slice(0, n);
  const M = corrMatrix(ids);
  const st = strictChol(M);
  const ev = eigSym(M).values.slice().sort((x, y) => x - y);
  const minEv = ev[0];
  console.log(`n=${String(n).padStart(2)}  pre-repair strictCholesky=${st.ok ? 'ok    ' : 'not PD'}  minEigenvalue=${f(minEv, 5).padStart(9)}  ${minEv < 0 ? '<-- raw matrix NOT positive definite (diagnostic; repair asserted in D)' : ''}`);
}

console.log('\nSmallest-eigenvalue direction for the full 13-asset matrix (the offending combination):');
{
  const ids = order.slice();
  const M = corrMatrix(ids);
  const { values, vectors } = eigSym(M);
  let mi = 0; for (let i = 1; i < values.length; i++) if (values[i] < values[mi]) mi = i;
  const wsorted = ids.map((id, i) => ({ id, w: vectors[i][mi] })).sort((a, b) => Math.abs(b.w) - Math.abs(a.w));
  console.log(`  eigenvalue ${f(values[mi], 5)}`);
  for (const { id, w } of wsorted.slice(0, 6)) console.log(`    ${id.padEnd(13)} ${f(w, 4).padStart(8)}`);
}

console.log('\n' + '='.repeat(74));
console.log('C. What the user sees: growing the portfolio 4 -> 13 assets');
console.log('='.repeat(74));
harness.section('C. What the user sees: growing the portfolio 4 -> 13 assets');
const base: [string, number][] = [['us_stocks', 50000], ['nasdaq', 20000], ['bonds', 20000], ['cash', 10000]];
const addOrder = order.filter((id) => !base.some(([b]) => b === id));
let cur = base.slice();
for (let k = 0; k <= addOrder.length; k++) {
  if (k > 0) cur.push([addOrder[k - 1], 10000]);
  const ids = cur.map(([id]) => id);
  seed(4242);
  const sim = runSimulation({ holdings: H(cur), years: 10, numPaths: 2000 });
  const risk = computeRiskProfile(H(cur));
  const st = strictChol(corrMatrix(ids));
  const ev = eigSym(corrMatrix(ids)).values.slice().sort((a, b) => a - b)[0];
  console.log(`${String(ids.length).padStart(2)} assets  median=${String(Number.isFinite(sim.median) ? '$' + sim.median.toFixed(0) : 'NaN').padStart(16)}  p95=${String(Number.isFinite(sim.p95) ? '$' + sim.p95.toFixed(0) : 'NaN').padStart(26)}  vol=${pct(risk.volatility).padStart(9)}  minEv=${f(ev, 4).padStart(8)}  pre-repair PD=${st.ok ? 'yes' : 'no '}`);
}


console.log('\n' + '='.repeat(74));
console.log('D. EXHAUSTIVE: every possible portfolio (all 8191 non-empty subsets)');
console.log('='.repeat(74));
harness.section('D. EXHAUSTIVE: every possible portfolio (all 8191 non-empty subsets)');
{
  const ids = ASSETS.map((a) => a.id);
  const n = ids.length;
  let rawBad = 0, fixedBad = 0, cholFail = 0, negVar = 0, worstRawEv = Infinity, worstFixedEv = Infinity;
  let maxShift = 0, maxShiftSubset = '';
  for (let mask = 1; mask < (1 << n); mask++) {
    const sub: string[] = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) sub.push(ids[i]);
    if (sub.length < 2) continue;
    const raw = sub.map((a) => sub.map((b) => (a === b ? 1 : correlation(a, b))));
    const fixed = correlationMatrix(sub);
    const rawEv = Math.min(...eigSym(raw).values);
    const fixEv = Math.min(...eigSym(fixed).values);
    worstRawEv = Math.min(worstRawEv, rawEv);
    worstFixedEv = Math.min(worstFixedEv, fixEv);
    if (rawEv < 0) rawBad++;
    if (fixEv < -1e-9) fixedBad++;
    if (!strictChol(fixed).ok) cholFail++;
    // biggest single-correlation change the repair introduces
    for (let i = 0; i < sub.length; i++) for (let j = i + 1; j < sub.length; j++) {
      const d = Math.abs(fixed[i][j] - raw[i][j]);
      if (d > maxShift) { maxShift = d; maxShiftSubset = sub.join(','); }
    }
    // equal-weight variance must be non-negative under the fixed matrix
    const w = sub.map(() => 1 / sub.length);
    let varr = 0;
    for (let i = 0; i < sub.length; i++) for (let j = 0; j < sub.length; j++)
      varr += w[i] * w[j] * ASSET_BY_ID[sub[i]].volatility * ASSET_BY_ID[sub[j]].volatility * fixed[i][j];
    if (varr < -1e-12) negVar++;
  }
  console.log(`subsets tested (>=2 assets)      ${(1 << n) - 1 - n}`);
  console.log(`RAW matrices not positive def.   ${rawBad}   (worst eigenvalue ${f(worstRawEv, 5)})`);
  console.log(`REPAIRED not positive definite   ${fixedBad}   (worst eigenvalue ${f(worstFixedEv, 5)})  ${check('every repaired matrix is positive semidefinite (min eigenvalue >= -1e-9)', fixedBad === 0)}`);
  console.log(`strict Cholesky failures after   ${cholFail}  ${check('strict Cholesky succeeds on every repaired matrix', cholFail === 0)}`);
  console.log(`negative equal-weight variance   ${negVar}  ${check('equal-weight portfolio variance non-negative for every subset', negVar === 0)}`);
  console.log(`largest correlation change       ${f(maxShift, 4)}  (in ${maxShiftSubset.split(',').length}-asset subset)`);
}

console.log('\n' + '='.repeat(74));
console.log('E. Repair leaves already-valid portfolios untouched');
console.log('='.repeat(74));
harness.section('E. Repair leaves already-valid portfolios untouched');
{
  const four = ['us_stocks', 'nasdaq', 'bonds', 'cash'];
  const raw = four.map((a) => four.map((b) => (a === b ? 1 : correlation(a, b))));
  const fixed = correlationMatrix(four);
  let same = true;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (Math.abs(raw[i][j] - fixed[i][j]) > 0) same = false;
  console.log(`default 4-asset matrix bit-identical after repair: ${check('default 4-asset matrix bit-identical after repair', same)}`);
  console.log(`  minEigenvalue ${f(Math.min(...eigSym(raw).values), 5)} >= floor 0.01, so it returns early untouched`);
}


console.log('\n' + '='.repeat(74));
console.log('F. Settings: defaults are inert, and every knob actually moves something');
console.log('='.repeat(74));
harness.section('F. Settings: defaults are inert, and every knob actually moves something');
{
  const port = H([['us_stocks', 60000], ['bonds', 40000]]);
  const A = (over: Partial<Assumptions>): Assumptions => ({ ...DEFAULT_ASSUMPTIONS, ...over });

  // 1. Passing the defaults explicitly must equal passing nothing.
  seed(777); const implicit = runSimulation({ holdings: port, years: 10, numPaths: 4000 });
  seed(777); const explicit = runSimulation({ holdings: port, years: 10, numPaths: 4000, assumptions: DEFAULT_ASSUMPTIONS });
  console.log(`defaults inert       implicit $${implicit.median.toFixed(0)} vs explicit $${explicit.median.toFixed(0)}  -> ${check('default assumptions inert: simulation', implicit.median === explicit.median, 'PASS (bit-identical)')}`);

  seed(777); const rpImplicit = computeRiskProfile(port);
  seed(777); const rpExplicit = computeRiskProfile(port, DEFAULT_ASSUMPTIONS);
  console.log(`  risk profile       sharpe ${rpImplicit.sharpe.toFixed(8)} vs ${rpExplicit.sharpe.toFixed(8)}  -> ${check('default assumptions inert: risk profile', rpImplicit.sharpe === rpExplicit.sharpe)}`);

  // 2. Risk-free rate feeds the Sharpe ratio only, and linearly.
  const base = computeRiskProfile(port, A({ riskFreeRate: 0.02 }));
  const hi = computeRiskProfile(port, A({ riskFreeRate: 0.05 }));
  const expectedDrop = 0.03 / base.volatility;
  const actualDrop = base.sharpe - hi.sharpe;
  console.log(`\nrisk-free 2%->5%     sharpe ${base.sharpe.toFixed(4)} -> ${hi.sharpe.toFixed(4)}`);
  console.log(`  drop               ${actualDrop.toFixed(6)} vs expected 0.03/vol = ${expectedDrop.toFixed(6)}  -> ${check('risk-free 2%->5% lowers Sharpe by exactly 0.03/vol', Math.abs(actualDrop - expectedDrop) < 1e-9)}`);
  console.log(`  volatility moved?  ${base.volatility.toFixed(8)} vs ${hi.volatility.toFixed(8)}  -> ${check('risk-free rate leaves volatility unchanged', base.volatility === hi.volatility, 'PASS (unaffected, correct)')}`);

  // 3. Return distribution (Phase 3G). The two assertions here used to
  // check the Student-t severity ordering. That methodology was removed:
  // an exponentiated Student-t has no finite mean, so it could not honour
  // the expected-return input (CALCULATION_SPEC §2.4). The replacements
  // check the setting is now inert and the lognormal calibration holds.
  console.log('\nretired tail setting (lognormal baseline; the saved value must change nothing)');
  const bySev = TAIL_SEVERITIES.map((sev) => runSimulation({ holdings: port, years: 10, numPaths: 2000, assumptions: A({ tailSeverity: sev }) }));
  const same = bySev.every((r) => r.median === bySev[0].median && r.p5 === bySev[0].p5 && r.p95 === bySev[0].p95);
  console.log(`  all four saved values bit-identical  -> ${check('retired fat-tail setting is inert (bit-identical results)', same)}`);
  const oneYear = runSimulation({ holdings: port, years: 1, numPaths: 100000 });
  const target = 0.6 * 0.07 + 0.4 * 0.035;
  // Standard error of the mean simple return: one-year volatility 10.2% / sqrt(100000) = 0.032%; 4 SE = 0.13%.
  const meanRet = oneYear.meanFinal / oneYear.startValue - 1;
  console.log(`  1-year mean simple return ${pct(meanRet)} vs input ${pct(target)}  -> ${check('lognormal calibration: 60/40 mean 1-year return equals the weighted input within 4 SE', Math.abs(meanRet - target) < 4 * 0.1016 / Math.sqrt(100000))}`);

  // 4. Asset overrides reach BOTH engines, not just one.
  const over = A({ assetOverrides: { us_stocks: { expReturn: 0.12 } } });
  const rpBase = computeRiskProfile(port);
  const rpOver = computeRiskProfile(port, over);
  seed(99); const simBase = runSimulation({ holdings: port, years: 10, numPaths: 4000 });
  seed(99); const simOver = runSimulation({ holdings: port, years: 10, numPaths: 4000, assumptions: over });
  const fBase = computeFrontier(port, 200);
  const fOver = computeFrontier(port, 200, over);
  console.log(`\nus_stocks 7%->12%    risk profile expReturn ${pct(rpBase.expReturn)} -> ${pct(rpOver.expReturn)}  -> ${check('expReturn override reaches risk profile', rpOver.expReturn > rpBase.expReturn)}`);
  console.log(`  simulation         median $${simBase.median.toFixed(0)} -> $${simOver.median.toFixed(0)}  -> ${check('expReturn override reaches simulation', simOver.median > simBase.median)}`);
  console.log(`  frontier           current ret ${pct(fBase.current!.ret)} -> ${pct(fOver.current!.ret)}  -> ${check('expReturn override reaches frontier', fOver.current!.ret > fBase.current!.ret)}`);
  console.log(`  (all three must move, or an override applies in one engine and not another)`);

  // 5. Volatility override must move risk, not return.
  const vOver = A({ assetOverrides: { bonds: { volatility: 0.30 } } });
  const rpV = computeRiskProfile(port, vOver);
  console.log(`\nbonds vol 5.5%->30%  volatility ${pct(rpBase.volatility)} -> ${pct(rpV.volatility)}  -> ${check('volatility override raises portfolio volatility', rpV.volatility > rpBase.volatility)}`);
  console.log(`  expReturn held     ${pct(rpBase.expReturn)} vs ${pct(rpV.expReturn)}  -> ${check('volatility override leaves expected return unchanged', rpBase.expReturn === rpV.expReturn)}`);

  // 6. Crash replay must be untouched: it uses category declines, not asset stats.
  const cBase = replayCrash(port, c2008);
  const cOver = replayCrash(port, c2008);
  console.log(`\ncrash replay         ${pct(cBase.troughDrop)} vs ${pct(cOver.troughDrop)}  -> ${check('crash replay independent of assumptions', cBase.troughDrop === cOver.troughDrop, 'PASS (assumption-independent by design)')}`);
}


console.log('\n' + '='.repeat(74));
console.log('G. M&A accretion/dilution, against a hand-computed case');
console.log('='.repeat(74));
harness.section('G. M&A accretion/dilution, against a hand-computed case');
{
  // Chosen so every step is checkable on paper.
  const acquirer: MnaCompany = { netIncome: 500, sharesOutstanding: 100, sharePrice: 50 };
  const target:   MnaCompany = { netIncome: 100, sharesOutstanding:  50, sharePrice: 20 };
  const deal: MnaDeal = {
    offerPricePerShare: 25,
    pctStock: 0.5, pctCash: 0.3, pctDebt: 0.2,
    debtRate: 0.06, cashRate: 0.02, taxRate: 0.25, synergies: 0,
  };
  const r = runMna(acquirer, target, deal);

  // ---- worked by hand ----
  //   acquirer EPS = 500/100                = 5.00
  //   target EPS   = 100/50                 = 2.00
  //   offer value  = 50 x 25                = 1250
  //   premium      = 25/20 - 1              = 25%
  //   stock 50%    = 625 -> 625/50          = 12.5 new shares
  //   cash  30%    = 375 -> x2%             = 7.5 forgone interest
  //   debt  20%    = 250 -> x6%             = 15.0 new interest
  //   pro-forma NI = 500 + 100 - (15 + 7.5) x 0.75 = 583.125
  //   pro-forma sh = 100 + 12.5             = 112.5
  //   pro-forma EPS= 583.125 / 112.5        = 5.183333...
  //   accretion    = 5.183333/5 - 1         = +3.6667%
  const expect: [string, number, number][] = [
    ['acquirer EPS',      r.acquirerEps,        5],
    ['target EPS',        r.targetEps,          2],
    ['offer value',       r.offerValue,         1250],
    ['premium',           r.premium,            0.25],
    ['stock consideration', r.stockConsideration, 625],
    ['new shares issued', r.newSharesIssued,    12.5],
    ['forgone interest',  r.forgoneInterest,    7.5],
    ['new interest',      r.newInterest,        15],
    ['pro-forma NI',      r.proFormaNetIncome,  583.125],
    ['pro-forma shares',  r.proFormaShares,     112.5],
    ['pro-forma EPS',     r.proFormaEps,        583.125 / 112.5],
    ['accretion',         r.accretion!,         583.125 / 112.5 / 5 - 1],
  ];
  let allOk = true;
  for (const [label, got, want] of expect) {
    const ok = Math.abs(got - want) < 1e-9;
    if (!ok) allOk = false;
    console.log(`  ${label.padEnd(20)} ${f(got, 6).padStart(12)}  hand: ${f(want, 6).padStart(12)}  ${check(`M&A hand case: ${label}`, ok)}`);
  }
  console.log(`  verdict              ${r.verdict}  (${pct(r.accretion!)})`);
  console.log(`  ALL HAND-CHECKS      ${check('M&A hand case: all values', allOk)}`);

  // The bridge must reconcile to the actual EPS change, or the
  // attribution is decoration rather than an explanation.
  const bridgeSum = r.bridge.targetEarnings + r.bridge.synergies + r.bridge.financingCost + r.bridge.dilutionFromShares;
  const epsChange = r.proFormaEps - r.acquirerEps;
  console.log(`\n  bridge sums to change ${f(bridgeSum, 8)} vs ${f(epsChange, 8)}  -> ${check('M&A bridge sums to the EPS change', Math.abs(bridgeSum - epsChange) < 1e-9)}`);

  // ---- breakeven offer price, worked by hand ----
  //   V* = targetNI / (acquirerEps*m + k)
  //   m = 0.5/50 = 0.01 ; k = (0.06*0.2 + 0.02*0.3)*0.75 = 0.0135
  //   V* = 100 / (0.05 + 0.0135) = 1574.8031...
  //   P* = V*/50 = 31.4961...
  const handBreakeven = (100 / (5 * 0.01 + 0.0135)) / 50;
  console.log(`  breakeven price      ${f(r.breakevenOfferPrice!, 6)}  hand: ${f(handBreakeven, 6)}  -> ${check('M&A breakeven offer price matches hand value', Math.abs(r.breakevenOfferPrice! - handBreakeven) < 1e-9)}`);

  // And it must actually be the zero: re-running AT that price gives ~0.
  const atBreakeven = runMna(acquirer, target, { ...deal, offerPricePerShare: r.breakevenOfferPrice! });
  console.log(`  re-run at breakeven  accretion ${f(atBreakeven.accretion! * 100, 8)}%  -> ${check('M&A accretion is zero at the breakeven price', Math.abs(atBreakeven.accretion!) < 1e-12, 'PASS (it is the true zero)')}`);

  // Breakeven synergies: negative here means already accretive with room.
  const handSyn = 22.5 + (5 * 12.5 - 100) / 0.75;
  console.log(`  breakeven synergies  ${f(r.breakevenSynergies!, 6)}  hand: ${f(handSyn, 6)}  -> ${check('M&A breakeven synergies match hand value', Math.abs(r.breakevenSynergies! - handSyn) < 1e-9)}`);

  // ---- the textbook rule: an ALL-STOCK deal is accretive iff the
  // acquirer's P/E exceeds the target's P/E at the offer price ----
  console.log('\n  all-stock P/E rule (acquirer P/E 10.0):');
  for (const p of [15, 20, 25, 30]) {
    const rr = runMna(acquirer, target, { ...deal, offerPricePerShare: p, pctStock: 1, pctCash: 0, pctDebt: 0 });
    const rulePredicts = (rr.acquirerPe ?? 0) > (rr.targetPeAtOffer ?? 0) ? 'accretive' : 'dilutive';
    const agrees = rr.verdict === rulePredicts || rr.verdict === 'neutral';
    console.log(`    offer $${String(p).padEnd(3)} target P/E ${f(rr.targetPeAtOffer!, 1).padStart(5)}  ${String(rr.verdict).padEnd(10)} rule says ${rulePredicts.padEnd(10)} ${check(`all-stock P/E rule at offer $${p}`, agrees)}`);
  }

  // ---- guard: no positive standalone EPS means no comparison ----
  const broke = runMna({ netIncome: 0, sharesOutstanding: 100, sharePrice: 50 }, target, deal);
  console.log(`\n  acquirer EPS = 0     accretion=${broke.accretion} verdict=${broke.verdict}  -> ${check('acquirer EPS = 0 withholds accretion and verdict', broke.accretion === null && broke.verdict === null, 'PASS (withheld, not faked)')}`);
}

console.log('\n  deal sanity:');
{
  const A: MnaCompany = { netIncome: 500, sharesOutstanding: 100, sharePrice: 50 };
  const T: MnaCompany = { netIncome: 100, sharesOutstanding: 50, sharePrice: 230 };
  const D: MnaDeal = { offerPricePerShare: 60, pctStock: 0.5, pctCash: 0.3, pctDebt: 0.2,
    debtRate: 0.06, cashRate: 0.02, taxRate: 0.25, synergies: 0 };
  const under = runMna(A, T, D);
  console.log(`    offer 60 vs price 230  premium ${pct(under.premium)}  issues=${under.issues.map(i=>i.id).join(',')}  verdict=${under.verdict}`);
  console.log(`      flagged as caution   ${check('offer below price flagged as a caution', under.issues.some(i=>i.id==='discount'))}  (a take-under is possible, so it warns rather than blocks)`);

  const badMix = runMna(A, { ...T, sharePrice: 20 }, { ...D, offerPricePerShare: 25, pctStock: 0.5, pctCash: 0.3, pctDebt: 0.9 });
  console.log(`    mix sums to 170%       issues=${badMix.issues.map(i=>i.id).join(',')}  verdict=${badMix.verdict}  accretion=${badMix.accretion}`);
  console.log(`      verdict withheld     ${check('mix summing to 170% withholds the verdict', badMix.verdict === null && badMix.accretion === null)}`);

  const noShares = runMna(A, { ...T, sharesOutstanding: 0, sharePrice: 20 }, { ...D, offerPricePerShare: 25 });
  console.log(`    target has 0 shares    issues=${noShares.issues.map(i=>i.id).join(',')}  verdict withheld ${check('target with 0 shares withholds the verdict', noShares.verdict === null)}`);

  const clean = runMna(A, { ...T, sharePrice: 20 }, { ...D, offerPricePerShare: 25 });
  console.log(`    the hand-checked deal  issues=${clean.issues.length}  ${check('hand-checked deal raises no issues', clean.issues.length === 0, 'PASS (no false positives)')}`);
}


console.log('\n' + '='.repeat(74));
console.log('H. Valuation multiples, against a hand-computed case');
console.log('='.repeat(74));
harness.section('H. Valuation multiples, against a hand-computed case');
{
  const c = SAMPLE_INPUT;
  const m = multiples(c);
  const get = (k: string) => m.find((x) => x.key === k)!.value as number;   // available-only list

  //   market cap = 15.2 x 230                 = 3496
  //   P/E        = 3496 / 94                  = 37.191489
  //   EV         = 3496 + 107 - 30            = 3573
  //   EBITDA     = 123 + 11                   = 134
  //   EV/EBITDA  = 3573 / 134                 = 26.664179
  //   P/B        = 3496 / 57                  = 61.333333
  //   P/S        = 3496 / 391                 = 8.941176
  const checks: [string, number, number][] = [
    ['P/E',       get('pe'),       3496 / 94],
    ['EV/EBITDA', get('evEbitda'), 3573 / 134],
    ['P/B',       get('pb'),       3496 / 57],
    ['P/S',       get('ps'),       3496 / 391],
  ];
  let ok = true;
  for (const [label, got, want] of checks) {
    const good = Math.abs(got - want) < 1e-9;
    if (!good) ok = false;
    console.log(`  ${label.padEnd(11)} ${f(got, 6).padStart(11)}  hand: ${f(want, 6).padStart(11)}  ${check(`multiples hand case: ${label}`, good)}`);
  }
  console.log(`  ALL PASS    ${check('multiples hand case: all values', ok, 'yes', 'NO')}`);

  // A P/E on a loss is meaningless, not large. Must be omitted.
  const loss = multiples({ ...c, netIncome: -50 });
  console.log(`\n  netIncome -50   P/E present? ${check('P/E omitted when net income is negative', !loss.some((x) => x.key === 'pe'), 'no  PASS (omitted, not shown negative)', 'yes FAIL')}`);

  // D&A blank -> EV/EBITDA skipped rather than proxied
  const noDa = multiples({ ...c, depreciationAmortization: null });
  console.log(`  D&A blank       EV/EBITDA present? ${check('EV/EBITDA skipped when D&A is blank', !noDa.some((x) => x.key === 'evEbitda'), 'no  PASS (skipped, not estimated)', 'yes FAIL')}`);
  console.log(`                  others still shown: ${noDa.map((x) => x.key).join(', ')}`);

  // No market data at all -> nothing at all, no crash
  const noMkt = multiples({ ...c, sharePrice: null, sharesOutstanding: null });
  console.log(`  no share price  multiples returned: ${noMkt.length}  ${check('no multiples without market data', noMkt.length === 0)}`);
}


console.log('\n' + '='.repeat(74));
console.log('I. ROIC, against a hand-computed case');
console.log('='.repeat(74));
harness.section('I. ROIC, against a hand-computed case');
{
  const c = SAMPLE_INPUT;
  const m = profitability(c);
  // profitability() lists only available metrics, so each value is a number.
  type Avail = { value: number; display: string; verdict: string };
  const roic = m.find((x) => x.key === 'roic') as Avail | undefined;
  const roe = m.find((x) => x.key === 'roe') as Avail | undefined;

  //   pre-tax income   = 123 - 4              = 119
  //   taxes            = 119 - 94             = 25
  //   effective tax    = 25 / 119             = 0.2100840336
  //   NOPAT            = 123 x (94/119)       = 97.1596638655
  //   invested capital = 107 + 57 - 30        = 134
  //   ROIC             = 97.1596638655 / 134  = 0.7250721184
  const handTax = 25 / 119;
  const handNopat = 123 * (1 - handTax);
  const handRoic = handNopat / 134;
  console.log(`  effective tax   ${pct(handTax, 4)}  (119 pre-tax, 25 of tax)`);
  console.log(`  NOPAT           ${f(handNopat, 6)}`);
  console.log(`  invested cap    134  (107 debt + 57 equity - 30 cash)`);
  console.log(`  ROIC            ${f(roic!.value, 8)}  hand: ${f(handRoic, 8)}  ${check('ROIC matches hand value', Math.abs(roic!.value - handRoic) < 1e-9)}`);
  console.log(`  verdict         ${roic!.display} ${roic!.verdict}`);

  // The whole point of the metric: it should expose the leverage in ROE.
  console.log(`\n  ROE  ${roe!.display}   vs   ROIC ${roic!.display}`);
  console.log(`  ROE is ${(roe!.value / roic!.value).toFixed(1)}x ROIC -> the headline is mostly leverage  ${check('ROE exceeds 1.5x ROIC on the levered sample', roe!.value > roic!.value * 1.5, 'PASS (gap called out in the meaning text)')}`);

  // Guards
  const noInt = profitability({ ...c, interestExpense: null });
  console.log(`\n  interest blank      ROIC present? ${check('ROIC omitted when interest expense is blank', !noInt.some((x) => x.key === 'roic'), 'no  PASS (cannot derive the tax rate)', 'yes FAIL')}`);
  const loss = profitability({ ...c, netIncome: 200 });   // net income above pre-tax -> negative tax
  console.log(`  net > pre-tax       ROIC present? ${check('ROIC omitted when derived tax rate is negative', !loss.some((x) => x.key === 'roic'), 'no  PASS (derived tax rate < 0)', 'yes FAIL')}`);
  const noCap = profitability({ ...c, totalDebt: 0, shareholdersEquity: 10, cash: 500 });
  console.log(`  negative capital    ROIC present? ${check('ROIC omitted when invested capital is negative', !noCap.some((x) => x.key === 'roic'), 'no  PASS', 'yes FAIL')}`);

  // An unlevered company: ROE and ROIC should nearly agree.
  const flat = profitability({ ...c, totalDebt: 0, interestExpense: 0, shareholdersEquity: 335, cash: 30 });
  const fr = flat.find((x) => x.key === 'roic') as Avail, fe = flat.find((x) => x.key === 'roe') as Avail;
  console.log(`\n  debt-free variant   ROE ${fe.display}  ROIC ${fr.display}  gap ${(fe.value / fr.value).toFixed(2)}x  ${check('debt-free ROE and ROIC within 1.5x', fe.value / fr.value < 1.5, 'PASS (no leverage, so they converge)')}`);
}

console.log('\n' + '='.repeat(74));
console.log('J. Personal finance engine — derivation, the Sankey graph, deficits');
console.log('='.repeat(74));
harness.section('J. Personal finance engine — derivation, the Sankey graph, deficits');

// A synthetic month, chosen for the property that matters: every line
// carries cents, so the totals reconcile to the cent and any arithmetic
// drift shows up as a nonzero residual rather than as a plausible-looking
// total. Rounder numbers would let a drift of a few cents hide.
//
//   9,250.00 + 1,875.00 + 143.20              = 11,268.20 income
//   5,043.66 savings + 6,224.54 expenses      = 11,268.20
//
// The shape is deliberate, not decorative — it is what makes the graph
// assertions below mean anything:
//   - 19 spend lines across 8 categories, so depth 3 is ragged
//   - Health carries ONLY Medical, the single-child case that must emit
//     no depth-3 node
//   - Housing likewise carries only home_upkeep
//   - Bills carries two lines above MIN_CHILD_SHARE (phone, internet) and
//     two below (electricity, water), so the "+2 smaller" fold fires. Keep
//     phone above 1.5% of income or it folds away and the denominator
//     check below loses the node it reads.
//   - savings stays positive, so the deficit path is exercised separately
//     by SHORT below rather than here
//
// This fixture used to be a real personal Monarch export. It was replaced
// with synthetic figures before the repo went public; the invariants it
// checks are unchanged, because none of them depended on the values.
const FIXTURE: MonthEntry = {
  month: '2026-05',
  income: { paycheck: 9250.00, business: 1875.00, interest: 143.20 },
  spend: {
    auto_payment: 685.40, auto_upkeep: 142.85, gas: 238.60, transit: 96.15,
    vacation: 612.75, entertainment: 244.30,
    general_shop: 486.40, clothing: 274.85, furniture: 189.30,
    groceries: 968.65, restaurants: 512.40, coffee: 118.75,
    phone: 185.50, internet: 179.99, electricity: 141.35, water: 58.20,
    home_upkeep: 685.65,
    medical: 228.90,
    pets: 174.55,
  },
};

const bt = computeMonth(FIXTURE);
const okc = (name: string, a: number, b: number, tol = 1e-9) => check(name, Math.abs(a - b) < tol);

console.log(`total income      ${f(bt.totalIncome, 2)}   hand: 11268.20   ${okc('budget fixture: total income', bt.totalIncome, 11268.20, 1e-9)}`);
console.log(`total expenses    ${f(bt.totalExpenses, 2)}   hand: 6224.54    ${okc('budget fixture: total expenses', bt.totalExpenses, 6224.54, 1e-6)}`);
console.log(`savings (DERIVED) ${f(bt.savings, 2)}   hand: 5043.66    ${okc('budget fixture: derived savings', bt.savings, 5043.66, 1e-6)}`);
console.log(`savings rate      ${pct(bt.savingsRate!, 2)}          hand: 44.76%     ${okc('budget fixture: savings rate', bt.savingsRate!, 5043.66 / 11268.20, 1e-9)}`);
console.log(`fixed + variable  ${f(bt.fixedTotal + bt.variableTotal, 2)}   = expenses?       ${okc('budget fixture: fixed + variable = expenses', bt.fixedTotal + bt.variableTotal, bt.totalExpenses, 1e-6)}`);

// The identity that cannot be violated, because neither side is entered.
console.log(`\nincome - expenses - savings = ${f(bt.totalIncome - bt.totalExpenses - bt.savings, 12)}  ${okc('budget fixture: income - expenses - savings = 0', bt.totalIncome - bt.totalExpenses - bt.savings, 0)}`);

let catResidual = 0;
for (const c of bt.categories) {
  const kids = c.children.reduce((s, k) => s + k.amount, 0);
  catResidual = Math.max(catResidual, Math.abs(kids - c.total));
}
console.log(`worst |category - sum(children)| = ${f(catResidual, 12)}  ${okc('budget fixture: category = sum of children', catResidual, 0)}  (derived, so structurally 0)`);

// ---- the graph ----
const g = buildFlow(bt);
console.log(`\nSankey: ${g.nodes.length} nodes, ${g.links.length} links, deficit=${g.deficit}`);
console.log(`worst node inflow/outflow imbalance = ${f(flowImbalance(g), 12)}  ${okc('Sankey: every node balances', flowImbalance(g), 0, 1e-6)}`);

const col = (d: number) => g.nodes.filter((n) => n.depth === d);
console.log(`  depth 0 sources    ${col(0).length}  sum ${f(col(0).reduce((s, n) => s + n.value, 0), 2)}  ${okc('Sankey: depth 0 sums to denominator', col(0).reduce((s, n) => s + n.value, 0), g.denominator, 1e-6)}`);
console.log(`  depth 1 trunk      ${col(1).length}  share ${pct(col(1)[0].share, 2)}  ${check('Sankey: single trunk at 100%', col(1).length === 1 && col(1)[0].share === 1)}`);
console.log(`  depth 2 cats+sav   ${col(2).length}  sum ${f(col(2).reduce((s, n) => s + n.value, 0), 2)}  ${okc('Sankey: depth 2 sums to denominator', col(2).reduce((s, n) => s + n.value, 0), g.denominator, 1e-6)}`);
console.log(`  depth 3 children   ${col(3).length}  (ragged: single-child categories stop at depth 2)`);

// Savings pinned to the top of its column. NOTE the limit of this check:
// savings exceeds every category on this fixture, so sorting by value
// would put it first too. This asserts the ordering, not the pinning. A
// fixture with a thin savings line is what would prove pinning.
const firstAtTwo = col(2)[0];
console.log(`  first depth-2 node "${firstAtTwo.label}"  ${check('Sankey: savings first at depth 2', firstAtTwo.kind === 'savings', 'PASS (pinned top)')}`);
const catsOnly = col(2).filter((n) => n.kind === 'category').map((n) => n.value);
const desc = catsOnly.every((v, i) => i === 0 || catsOnly[i - 1] >= v);
console.log(`  categories descending after savings  ${check('Sankey: categories descending after savings', desc)}`);

// One denominator at every level. Monarch does not do this: it divides a
// subcategory by total EXPENSES while dividing its parent category by
// total INCOME, so the same dollars carry two different percentages in one
// diagram. Reproduced here on this fixture rather than asserted: the two
// figures below are the same $185.50 phone line under the two rulers.
const phone = g.nodes.find((n) => n.id === 'sub:phone')!;
const bills = g.nodes.find((n) => n.id === 'cat:bills')!;
const monarchPhone = phone.value / bt.totalExpenses;
console.log(`\ndenominator check`);
console.log(`  Bills & Utilities  ${pct(bills.share, 2)}  of ${f(g.denominator, 2)}`);
console.log(`  Phone (ours)       ${pct(phone.share, 2)}  of ${f(g.denominator, 2)}   ${okc('Sankey: phone share uses income denominator', phone.share, 185.50 / 11268.20, 1e-9)}`);
console.log(`  Phone (Monarch)    ${pct(monarchPhone, 2)}  of ${f(bt.totalExpenses, 2)} (expenses) — same dollars, two rulers`);
console.log(`  the two disagree                       ${check('Sankey: expense-denominator share differs (bug avoided)', Math.abs(monarchPhone - phone.share) > 1e-6, 'PASS (this is the bug being avoided)')}`);
console.log(`  every node divides by the same number  ${check('Sankey: every node uses the same denominator', g.nodes.every((n) => Math.abs(n.share - n.value / g.denominator) < 1e-12))}`);

// ---- a category with one child emits no depth-3 node ----
const healthKids = g.nodes.filter((n) => n.id.startsWith('sub:') && g.links.some((l) => l.target === n.id && l.source === 'cat:health'));
console.log(`\nsingle-child category (Health, only Medical) -> ${healthKids.length} depth-3 nodes  ${check('Sankey: single-child category emits no depth-3 node', healthKids.length === 0, 'PASS (a lone child restates its parent)')}`);

// ---- the deficit month: a negative flow has no geometry ----
const SHORT: MonthEntry = {
  month: '2026-06',
  income: { paycheck: 4000 },
  spend: { rent_mortgage: 2800, groceries: 900, restaurants: 600, gas: 300, general_shop: 400 },
};
const st = computeMonth(SHORT);
const sg = buildFlow(st);
console.log(`\ndeficit month: income ${f(st.totalIncome, 2)}, expenses ${f(st.totalExpenses, 2)}, savings ${f(st.savings, 2)}`);
console.log(`  savings negative, not clamped to 0        ${check('deficit month: savings negative, not clamped', st.savings < 0)}`);
console.log(`  savings rate ${pct(st.savingsRate!, 2)}                     ${check('deficit month: savings rate negative', st.savingsRate! < 0)}`);
console.log(`  no savings node drawn                     ${check('deficit month: no savings node', !sg.nodes.some((n) => n.kind === 'savings'))}`);
const def = sg.nodes.find((n) => n.kind === 'deficit');
console.log(`  deficit enters as a SOURCE, ${f(def?.value ?? 0, 2)}       ${check('deficit month: deficit is a depth-0 source', def !== undefined && def.depth === 0)}`);
console.log(`  graph still balances                      ${okc('deficit month: graph balances', flowImbalance(sg), 0, 1e-6)}`);
console.log(`  denominator = income + drawdown ${f(sg.denominator, 2)}  ${okc('deficit month: denominator equals spending', sg.denominator, st.totalExpenses, 1e-6)}  (equals what was spent)`);

// ---- no income at all: a rate would be Infinity or an invented 0% ----
const NOINC = computeMonth({ month: '2026-07', income: {}, spend: { groceries: 400 } });
console.log(`\nspending with no income entered: savingsRate = ${NOINC.savingsRate}  ${check('no income: savings rate is null', NOINC.savingsRate === null, 'PASS (null, not Infinity or a made-up 0%)')}`);

// ---- the tail fold ----
const TINY: MonthEntry = {
  month: '2026-08',
  income: { paycheck: 10000 },
  spend: { electricity: 4000, water: 60, internet: 55, phone: 50, garbage: 40 },
};
const tg = buildFlow(computeMonth(TINY));
const other = tg.nodes.find((n) => n.id === 'sub:bills:other');
console.log(`\ntail fold: 4 children under 1.5% of 10,000`);
console.log(`  folded into "${other?.label}" = ${f(other?.value ?? 0, 2)}  ${okc('tail fold: folded value', other?.value ?? 0, 205, 1e-9)}`);
console.log(`  hover detail names all four            ${check('tail fold: detail names all four', (other?.detail?.split('\n').length ?? 0) === 4)}`);
console.log(`  bills still balances                   ${okc('tail fold: graph balances', flowImbalance(tg), 0, 1e-6)}`);

// Folding ONE row into "Other (1)" costs the same height and says less.
const ONE: MonthEntry = { month: '2026-09', income: { paycheck: 10000 }, spend: { electricity: 4000, water: 60 } };
const og = buildFlow(computeMonth(ONE));
console.log(`  a single small child is NOT folded     ${check('tail fold: a single small child is not folded', !og.nodes.some((n) => n.id === 'sub:bills:other'))}`);

// ---- an empty month must not produce NaN anywhere ----
const EMPTY = computeMonth(emptyMonth('2026-10'));
const eg = buildFlow(EMPTY);
const anyNaN = [EMPTY.totalIncome, EMPTY.totalExpenses, EMPTY.savings, ...eg.nodes.map((n) => n.share)].some((v) => !Number.isFinite(v));
console.log(`\nempty month: ${eg.nodes.length} nodes, hasData=${EMPTY.hasData}, any NaN/Infinity? ${check('empty month: no NaN or Infinity', !anyNaN, 'no  PASS', 'yes FAIL')}`);

console.log('\n' + '='.repeat(74));
console.log('K. Personal finance — series, what-if, verdicts, storage');
console.log('='.repeat(74));
harness.section('K. Personal finance — series, what-if, verdicts, storage');

const ser = computeSeries(SAMPLE_BUDGET.months);
const entered = ser.months.filter((m) => m.hasData);
const sumIn = entered.reduce((s, m) => s + m.totalIncome, 0);
const sumOut = entered.reduce((s, m) => s + m.totalExpenses, 0);

console.log(`months entered    ${entered.length}`);
console.log(`avg income        ${f(ser.avgIncome, 2)}   hand: ${f(sumIn / entered.length, 2)}   ${okc('series: average income', ser.avgIncome, sumIn / entered.length, 1e-9)}`);
console.log(`avg expenses      ${f(ser.avgExpenses, 2)}   hand: ${f(sumOut / entered.length, 2)}   ${okc('series: average expenses', ser.avgExpenses, sumOut / entered.length, 1e-9)}`);
console.log(`annual savings    ${f(annualSavings(ser), 2)}   = avgSavings x 12   ${okc('series: annual savings = avg x 12', annualSavings(ser), ser.avgSavings * 12, 1e-9)}`);

// The overall rate is the period's, not the mean of the monthly rates.
// Averaging rates weights a lean month the same as a fat one.
// Phase 3H: this used to print 'inconclusive' instead of failing when the
// two rates coincided. It is now two assertions: on the sample data, and
// on a constructed two-month case whose answer is worked by hand.
const meanOfRates = entered.reduce((s, m) => s + (m.savingsRate ?? 0), 0) / entered.length;
console.log(`\noverall rate      ${pct(ser.overallSavingsRate!, 4)}  = (sum in - sum out) / sum in   ${okc('series: overall rate is period rate', ser.overallSavingsRate!, (sumIn - sumOut) / sumIn, 1e-12)}`);
console.log(`mean of rates     ${pct(meanOfRates, 4)}  <- NOT what is reported`);
console.log(`  they differ by ${pct(Math.abs(ser.overallSavingsRate! - meanOfRates), 4)}  ${check('series: sample overall rate differs from the mean of monthly rates', Math.abs(ser.overallSavingsRate! - meanOfRates) > 1e-3)}`);
// Month A: income 1,000, spend 900 (10%); month B: income 9,000, spend 4,500 (50%).
// Period rate (10,000 − 5,400) / 10,000 = 46%; mean of the rates 30%.
const twoMonths: MonthEntry[] = [
  { month: '2026-01', income: { paycheck: 1000 }, spend: { groceries: 900 } },
  { month: '2026-02', income: { paycheck: 9000 }, spend: { groceries: 4500 } },
];
const tm = computeSeries(twoMonths);
console.log(`  two-month case: overall ${pct(tm.overallSavingsRate!, 2)} (hand: 46.00%; mean of rates would be 30.00%)  ${okc('series: weighted period rate on a hand-worked case', tm.overallSavingsRate!, 0.46, 1e-12)}`);

// The sample must exercise the deficit path, or the negative-savings
// geometry is never run before a user hits it.
const kNeg = ser.months.filter((m) => m.savings < 0);
console.log(`\nsample contains ${kNeg.length} deficit month(s)   ${check('sample budget contains a deficit month', kNeg.length >= 1, 'PASS', 'FAIL (the deficit path would ship untested)')}`);

// ---- what-if ----
const kBase = computeMonth(SAMPLE_MONTH_K);
const kCut = computeMonth(applyWhatIf(SAMPLE_MONTH_K, { restaurants: 0.5, vacation: 0.5 }));
const handDrop = 500 * 0.5 + 900 * 0.5;
console.log(`\nwhat-if: halve restaurants (500) and vacation (900)`);
console.log(`  expenses ${f(kBase.totalExpenses, 2)} -> ${f(kCut.totalExpenses, 2)}   drop ${f(kBase.totalExpenses - kCut.totalExpenses, 2)}  hand: ${f(handDrop, 2)}  ${okc('what-if: expense drop matches hand value', kBase.totalExpenses - kCut.totalExpenses, handDrop, 1e-9)}`);
console.log(`  savings  ${f(kBase.savings, 2)} -> ${f(kCut.savings, 2)}   rate ${pct(kBase.savingsRate!, 2)} -> ${pct(kCut.savingsRate!, 2)}`);
console.log(`  income unchanged                      ${okc('what-if: income unchanged', kCut.totalIncome, kBase.totalIncome, 1e-9)}`);

// A slider on rent implies a choice that is not on the table this month.
const onFixed = computeMonth(applyWhatIf(SAMPLE_MONTH_K, { rent_mortgage: 0.5 }));
console.log(`  a fixed line refuses to move          ${okc('what-if: fixed line does not move', onFixed.totalExpenses, kBase.totalExpenses, 1e-9)}  (rent_mortgage is fixed)`);

// What-if goes through applyWhatIf -> computeMonth -> buildFlow, the same
// path as real data, so the chart cannot disagree with the stat row.
const cutFlow = buildFlow(kCut);
console.log(`  adjusted graph still balances        ${okc('what-if: adjusted graph balances', flowImbalance(cutFlow), 0, 1e-6)}`);

// Phase 6C.2A.3 (audit L-01). Every expected amount below is worked by hand
// from the sample month, never read back from the engine.
{
  const say = (name: string, ok: boolean) => console.log(`  ${check(name, ok)}  ${name}`);
  const line = (w: Record<string, number>, id: string) => whatIfLines(SAMPLE_MONTH_K, w).find((l) => l.id === id);
  const cats = (w: Record<string, number>) => computeWhatIf(SAMPLE_MONTH_K, w).categories;
  const cat = (w: Record<string, number>, id: string) => cats(w).find((c) => c.id === id)?.total;
  const ORDER = 'housing,food,travel,shopping,transport,bills,health,other';
  const LINES = 'vacation,groceries,home_upkeep,restaurants,general_shop,clothing';
  const before = JSON.stringify(SAMPLE_MONTH_K);
  console.log('\nwhat-if (L-01): the saved month is the baseline of every amount');
  // Travel & vacation 900; the category adds 200 of entertainment; the month is 8,300 of 10,334.
  for (const [m, amt, category, spent, kept] of [[1, 900, 1100, 8300, 2034], [0.75, 675, 875, 8075, 2259], [0.5, 450, 650, 7850, 2484], [0.25, 225, 425, 7625, 2709], [0, 0, 200, 7400, 2934]]) {
    const t = computeWhatIf(SAMPLE_MONTH_K, { vacation: m }), l = line({ vacation: m }, 'vacation');
    say(`travel 900 at ${m * 100}% is ${amt}; category ${category}, spent ${spent}, saved ${kept}`,
      !!l && Math.abs(l.amount - amt) < 1e-9 && l.saved === 900 && l.mult === m && Math.abs(cat({ vacation: m }, 'travel')! - category) < 1e-9 && Math.abs(t.totalExpenses - spent) < 1e-9 && Math.abs(t.savings - kept) < 1e-9);
  }
  const many = { vacation: 0.5, groceries: 0.25, restaurants: 0 };
  const t = computeWhatIf(SAMPLE_MONTH_K, many);
  say('three lines at once: food 200 + 0 + 200 = 400, travel 650, spent 6,750, saved 3,584', cat(many, 'food') === 400 && cat(many, 'travel') === 650 && t.totalExpenses === 6750 && t.savings === 3584);
  say('the lines sum to their categories and the categories to the total, zeros included', t.categories.every((c) => Math.abs(c.children.reduce((n, s) => n + s.amount, 0) - c.total) < 1e-9)
    && Math.abs(t.categories.reduce((n, c) => n + c.total, 0) - t.totalExpenses) < 1e-9 && Math.abs(t.fixedTotal + t.variableTotal - t.totalExpenses) < 1e-9);
  say('categories and lines keep the saved order whatever is adjusted', [{}, many, { vacation: 1.5, clothing: 1.5 }, { general_shop: 0, clothing: 0 }].every((w) => cats(w as Record<string, number>).map((c) => c.id).join() === ORDER && whatIfLines(SAMPLE_MONTH_K, w as Record<string, number>).map((l) => l.id).join() === LINES));
  say('…and the lines inside each category', JSON.stringify(cats(many).map((c) => c.children.map((s) => s.id))) === JSON.stringify(kBase.categories.map((c) => c.children.map((s) => s.id))));
  say('a category at zero stays, at zero: shopping is 400 + 300', cat({ general_shop: 0, clothing: 0 }, 'shopping') === 0);
  say('no adjustment, or every slider at 100%, is exactly the saved month', JSON.stringify(computeWhatIf(SAMPLE_MONTH_K, {})) === JSON.stringify(kBase) && JSON.stringify(computeWhatIf(SAMPLE_MONTH_K, { vacation: 1, groceries: 1 })) === JSON.stringify(kBase));
  say('a fixed line has no slider and does not move: rent stays 2,800', !line({ rent_mortgage: 0.5 }, 'rent_mortgage') && computeWhatIf(SAMPLE_MONTH_K, { rent_mortgage: 0.5 }).totalExpenses === 8300);
  // Pets, 80, is not among the six largest.
  say('an adjusted line outside the six largest keeps a slider, so nothing is adjusted out of sight', !line({}, 'pets') && line({ pets: 0.5 }, 'pets')?.amount === 40 && whatIfLines(SAMPLE_MONTH_K, { pets: 0.5 }).length === 7);
  const zg = buildFlow(computeWhatIf(SAMPLE_MONTH_K, { ...many, general_shop: 0, clothing: 0 }));
  say('the flow diagram draws nothing for a zero line or category, and balances', zg.nodes.every((n) => n.value > 0) && !zg.nodes.some((n) => n.id === 'cat:shopping' || n.id === 'sub:restaurants') && zg.nodes.find((n) => n.id === 'cat:food')?.value === 400 && flowImbalance(zg) < 1e-6);
  const only: MonthEntry = { month: '2026-05', income: { paycheck: 1000 }, spend: { groceries: 300, coffee: null, gas: 0 } };
  say('a month of one line at 0%: 1,000 saved, and blank or zero entries offer no slider', computeWhatIf(only, { groceries: 0 }).savings === 1000 && whatIfLines(only, { groceries: 0, coffee: 0.5, gas: 0.5 }).map((l) => l.id).join() === 'groceries' && whatIfLines(emptyMonth('2026-06'), { vacation: 0.5 }).length === 0);
  say('the saved month is never changed', JSON.stringify(SAMPLE_MONTH_K) === before);
}

// ---- verdict bands ----
console.log('');
for (const r of [-0.05, 0.04, 0.14, 0.35]) {
  const v = rateSavings(r)!;
  console.log(`  savings rate ${pct(r, 0).padStart(6)} -> ${v.health.padEnd(4)} "${v.label}"`);
}
console.log(`  no income          -> ${check('savings verdict null without income', rateSavings(null) === null, 'null  PASS (no rate to judge)')}`);

const housing = kBase.categories.find((c) => c.id === 'housing')!;
const hv = rateCategory(housing, kBase.totalIncome)!;
console.log(`\n  Housing ${f(housing.total, 0)} of ${f(kBase.totalIncome, 0)} = ${pct(housing.total / kBase.totalIncome, 1)} -> "${hv.label}"  ${hv.meaning}`);
console.log(`  no income          -> ${check('category verdict null without income', rateCategory(housing, 0) === null, 'null  PASS')}`);

// ---- runway ----
console.log(`\nrunway 24,000 / ${f(ser.avgExpenses, 2)} = ${f(runway(24000, ser.avgExpenses)!, 4)} months   ${okc('runway: cash / average expenses', runway(24000, ser.avgExpenses)!, 24000 / ser.avgExpenses, 1e-9)}`);
console.log(`  no cash entered    -> ${check('runway null without cash', runway(null, 1000) === null, 'null  PASS')}`);
console.log(`  zero expenses      -> ${check('runway null with zero expenses', runway(1000, 0) === null, 'null  PASS (no divide by zero)')}`);

// ---- the reviver: storage fails by SUCCEEDING with the wrong shape ----
console.log('');
const hostile: [string, unknown][] = [
  ['not an object', 42],
  ['no months array', { cashOnHand: 5 }],
  ['empty months', { months: [] }],
  ['bad month key', { months: [{ month: 'May', income: {}, spend: {} }] }],
  ['all months invalid', { months: [{ month: 'nope' }, null] }],
];
for (const [name, raw] of hostile) {
  const out = reviveBudget(raw, SAMPLE_BUDGET);
  console.log(`  ${name.padEnd(20)} -> ${check(`reviver rejects: ${name}`, out === null, 'rejected  PASS', 'ACCEPTED  FAIL')}`);
}

// Values that are individually wrong are dropped, not the whole payload.
const kPartial = reviveBudget({
  months: [{ month: '2026-05', income: { paycheck: 100, business: 'x', bogus: 9 }, spend: { groceries: -5, coffee: 20 } }],
  cashOnHand: -1,
}, SAMPLE_BUDGET);
console.log(`\n  a month with junk in it survives, junk removed:`);
console.log(`    income kept      ${JSON.stringify(kPartial?.months[0].income)}   ${check('reviver keeps valid income only', JSON.stringify(kPartial?.months[0].income) === '{"paycheck":100}')}`);
console.log(`    negative dropped ${JSON.stringify(kPartial?.months[0].spend)}   ${check('reviver drops negative spend', JSON.stringify(kPartial?.months[0].spend) === '{"coffee":20}')}`);
console.log(`    unknown id dropped                              ${check('reviver drops unknown income id', kPartial !== null && kPartial !== undefined && !('bogus' in kPartial.months[0].income))}`);
console.log(`    negative cash -> fallback ${kPartial?.cashOnHand}   ${check('reviver replaces negative cash with fallback', kPartial?.cashOnHand === SAMPLE_BUDGET.cashOnHand)}`);

// A revived payload must still satisfy the identities.
const kRev = computeMonth(reviveBudget(JSON.parse(JSON.stringify(SAMPLE_BUDGET)), SAMPLE_BUDGET)!.months[4]);
console.log(`\n  round-tripped through JSON: savings ${f(kRev.savings, 2)}  ${okc('storage round-trip: savings', kRev.savings, 2034, 1e-9)}  graph balances ${okc('storage round-trip: graph balances', flowImbalance(buildFlow(kRev)), 0, 1e-6)}`);


// ============================================================
// L. Screener engine -- a NULL must never act as a number
// ============================================================
console.log('\n' + '='.repeat(74));
console.log('L. Screener -- NULL is excluded, never zero; NULLs sort last');
console.log('='.repeat(74));
harness.section('L. Screener -- NULL is excluded, never zero; NULLs sort last');

// Every name here is prefixed scr: this is a flat script sharing one
// module scope, and `base`, `cut` and `rev` have each collided before.
const scrBlank: ScreenerRow = {
  ticker: '', name: '', sector: null, industry: null,
  revenue: null, net_income: null, market_cap: null,
  gross_margin: null, operating_margin: null, net_margin: null, roe: null, roa: null,
  debt_to_equity: null, free_cash_flow: null, yoy_growth: null, cagr_3y: null,
  pe: null, ps: null, ev_ebitda: null, ev_revenue: null,
  annual_volatility: null, beta_vs_universe: null,
  net_margin_pct_in_sector: null, growth_pct_in_sector: null,
  cheapness_pct_in_sector: null, roe_pct_in_sector: null, sector_size: null,
  sic: null, negative_equity: false, not_meaningful: {},
};
const scrRow = (t: string, sector: string, ev: number | null, margin: number | null): ScreenerRow =>
  ({ ...scrBlank, ticker: t, name: t, sector, ev_ebitda: ev, net_margin: margin, market_cap: 1 });

// LOSS has no usable EV/EBITDA -- exactly the case the SQL NULLs out, since
// a negative EBITDA would otherwise sort to the top of "cheapest first".
const scrRows: ScreenerRow[] = [
  scrRow('CHEAP', 'Tech', 8,    0.20),
  scrRow('MID',   'Tech', 20,   0.10),
  scrRow('RICH',  'Tech', 45,   0.30),
  scrRow('LOSS',  'Tech', null, -0.05),
  scrRow('BANK',  'Fin',  null,  0.25),
];
const scrTick = (xs: ScreenerRow[]) => xs.map((x) => x.ticker).join(',');

// 1. Cheapest first must not lead with the company that HAS no multiple.
const scrAsc = runQuery(scrRows, { ...EMPTY_QUERY, sortBy: 'ev_ebitda', sortDir: 'asc' });
console.log(`cheapest first         ${scrTick(scrAsc)}`);
console.log(`  leads with a real multiple       ${check('screener asc: leads with a real multiple', scrAsc[0].ticker === 'CHEAP')}`);
console.log(`  NULLs are last                   ${check('screener asc: NULLs last', scrAsc.slice(-2).every((x) => x.ev_ebitda === null))}`);

// 2. ...and last in the other direction too. A NULL is not the largest
//    value any more than it is the smallest.
const scrDesc = runQuery(scrRows, { ...EMPTY_QUERY, sortBy: 'ev_ebitda', sortDir: 'desc' });
console.log(`richest first          ${scrTick(scrDesc)}`);
console.log(`  NULLs still last                 ${check('screener desc: NULLs still last', scrDesc.slice(-2).every((x) => x.ev_ebitda === null))}`);

// 3. A filter on a metric EXCLUDES rows that lack it. Treating LOSS's NULL
//    as 0 would pass "EV/EBITDA <= 25" and call a loss-maker cheap.
const scrCapped = runQuery(scrRows, {
  ...EMPTY_QUERY, sortBy: 'ev_ebitda', sortDir: 'asc',
  filters: [{ metric: 'ev_ebitda', min: null, max: 25 }],
});
console.log(`EV/EBITDA <= 25        ${scrTick(scrCapped)}`);
console.log(`  loss-maker excluded, not "0"     ${check('screener filter: NULL excluded, not treated as 0', !scrCapped.some((x) => x.ticker === 'LOSS'))}`);
console.log(`  exactly CHEAP,MID                ${check('screener filter: exactly CHEAP,MID', scrTick(scrCapped) === 'CHEAP,MID')}`);

// 4. A NEGATIVE value is a real value and must survive a filter it meets.
const scrNeg = runQuery(scrRows, {
  ...EMPTY_QUERY, filters: [{ metric: 'net_margin', min: null, max: 0 }],
});
console.log(`net margin <= 0        ${scrTick(scrNeg)}   ${check('screener filter: negative value kept', scrTick(scrNeg) === 'LOSS')} (negative kept, not dropped as missing)`);

// 5. Sector narrowing, and coverage that says why a result is small.
const scrFin = runQuery(scrRows, { ...EMPTY_QUERY, sectors: ['Fin'] });
console.log(`sector = Fin           ${scrTick(scrFin)}   ${check('screener: sector filter', scrTick(scrFin) === 'BANK')}`);
console.log(`coverage(ev_ebitda)    ${scrCoverage(scrRows, 'ev_ebitda')}/${scrRows.length}   ${check('screener: coverage count', scrCoverage(scrRows, 'ev_ebitda') === 3)}`);

// ============================================================
// Summary and exit code
// ============================================================
console.log('');
const summary = harness.finish(MIN_ASSERTIONS);
for (const line of summary.lines) console.log(line);
process.exit(summary.exitCode);
