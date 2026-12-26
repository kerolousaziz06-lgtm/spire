// ============================================================
// verify-scenarios.ts: Phase 3H, stress scenarios and retirement.
//
//   npm run verify:scenarios
//
// Deterministic: fixed seeds, no network. Exit codes as the other suites:
// 0 pass, 1 any failure or too few assertions, 2 could not run.
//
// References: closed forms and loops evaluated independently in Python
// (literals below, with the formula beside each), hand-worked cases, and
// for probabilities analytic lognormal values with a 4-standard-error
// tolerance stated next to each check.
//
//   S  stress scenarios: classification, no forced recovery, shocks,
//      drawdown, rebalancing, the 2008 benchmark (T-M8)
//   T  cash-flow timing and deterministic retirement cases
//   Q  sequence of returns
//   D  depletion, shortfall and unfunded spending
//   I  inflation: nominal and real (T-L1)
//   P  success probability against an analytic case; monotonicity
//   E  emergency fund exclusion and plan links
//   L  real loss probability in the Stress Test (T-M6)
//   R  seeds, invalid inputs, saved plans, finiteness, performance
//   U  interface source checks
// ============================================================
import { existsSync, readFileSync } from 'node:fs';
import { createHarness, EXIT_ABORTED } from './verify/harness';
import { CRASH_EVENTS, replayCrash, assetDecline, assetMultiple } from '../src/lib/crashes';
import {
  projectPath, runRetirement, realReturn, toNominal, toReal, inPlanBasis, resolvePlan, revivePlan,
  linksFor, projectPlan, DEFAULT_PLAN, type RetirementInputs,
} from '../src/lib/retirement';
import { runSimulation, inBasis, maxDrawdown, modelFor, type SimModel } from '../src/lib/montecarlo';
import { ASSETS, ASSET_BY_ID, type Holding } from '../src/lib/assets';
import { DEFAULT_ASSUMPTIONS, DEFAULT_SETTINGS, reviveSettings, type Assumptions } from '../src/lib/settings';
import { SAMPLE_BUDGET, rateCategory, rateSavings, computeMonth, SAMPLE_MONTH } from '../src/lib/budget';

const MIN_ASSERTIONS = 92;
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean) => console.log(`  ${h.check(name, ok)}  ${name}`);
const close = (a: number, b: number, tol = 1e-12) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const H = (xs: [string, number][]): Holding[] => xs.map(([assetId, dollars]) => ({ assetId, dollars }));
const A = (o: Partial<Assumptions>): Assumptions => ({ ...DEFAULT_ASSUMPTIONS, ...o });
const base: RetirementInputs = { startingBalance: 0, annualContribution: 0, yearsToRetire: 0, yearsInRetirement: 1,
  annualSpending: 0, otherIncome: 0, inflation: 0 };
const I = (o: Partial<RetirementInputs>): RetirementInputs => ({ ...base, ...o });
const constant = (g: number) => () => g;
const seqGrowth = (gs: number[]) => (y: number) => gs[y];
const one = (m: number, s: number): SimModel => ({ values: [1], arithMean: [m], logVol: [s], corr: [[1]] });
const ev = (id: string) => CRASH_EVENTS.find((e) => e.id === id)!;
const DIVERSIFIED = H([['us_stocks', 50000], ['nasdaq', 20000], ['bonds', 20000], ['cash', 10000]]);

// ---- S. stress scenarios ---------------------------------------------------------------
h.section('S. stress scenarios');
console.log('S. stress scenarios (illustrative)');
{
  say('every scenario is classified illustrative (no licensed historical series is held)', CRASH_EVENTS.every((e) => e.kind === 'illustrative'));
  say('no scenario name claims to be a historical replay', CRASH_EVENTS.every((e) => /-style/.test(e.name) && !/replay|historical/i.test(e.name)));
  let flat = true;
  for (const e of CRASH_EVENTS) for (const r of ['annual', 'buyhold'] as const) {
    const c = replayCrash(H([['cash', 1000]]), e, r);
    if (!c.path.every((p) => p.value === 1000)) flat = false;
  }
  say('cash (no assumed change) stays at exactly its start in every scenario and mode', flat);
  let noForced = true;
  for (const e of CRASH_EVENTS) for (const a of ASSETS) {
    const c = replayCrash(H([[a.id, 1000]]), e);
    const end = c.endValue / 1000, expected = 1 - assetDecline(a, e);
    if (!close(end, expected, 1e-12)) noForced = false;
  }
  say('no forced recovery: every asset ends each scenario at 1 − its assumed decline (39 cases)', noForced);
  say('the old +2% floor is gone: S&P ends the 2008-style shock at 0.45 of its start, not ≥ 1.02',
    close(replayCrash(H([['us_stocks', 1]]), ev('2008')).endValue, 0.45, 1e-12));
  say('each scenario ends at its assumed bottom (path length = shock months + 1)', CRASH_EVENTS.every((e) => replayCrash(DIVERSIFIED, e).path.length === e.months + 1));
  say('shock curve: multiple 1 at the start, 1 − decline at the bottom, (m/months)² in between',
    assetMultiple(0.55, 0, 17) === 1 && close(assetMultiple(0.55, 17, 17), 0.45) && close(assetMultiple(0.55, 6, 17), 1 - 0.55 * (6 / 17) ** 2));
  // 2008 benchmark: Python, w = [0.5, 0.2, 0.2, 0.1], declines [0.55, 0.54, 0.05, 0].
  say('2008-style, 100% S&P: trough 55.00% (the assumed decline)', close(replayCrash(H([['us_stocks', 1e5]]), ev('2008')).troughDrop, 0.55, 1e-12));
  say('2008-style, default mix, buy-and-hold: 39.30% = 0.5·55% + 0.2·54% + 0.2·5% + 0.1·0%', close(replayCrash(DIVERSIFIED, ev('2008'), 'buyhold').troughDrop, 0.393, 1e-12));
  say('2008-style, default mix, yearly rebalancing at month 12: 41.2419% (Python)', close(replayCrash(DIVERSIFIED, ev('2008'), 'annual').troughDrop, 0.412418811613371, 1e-12));
  say('the "−23%" figure is not produced by either convention', [replayCrash(DIVERSIFIED, ev('2008'), 'buyhold'), replayCrash(DIVERSIFIED, ev('2008'), 'annual')].every((c) => Math.abs(c.troughDrop - 0.23) > 0.1));
  say('shorter than a year (2022-style, 10 months): rebalancing never acts, both modes identical',
    JSON.stringify(replayCrash(DIVERSIFIED, ev('2022'), 'annual').path) === JSON.stringify(replayCrash(DIVERSIFIED, ev('2022'), 'buyhold').path));
  const all13 = H(ASSETS.map((a) => [a.id, 1000] as [string, number]));
  // Python: mean of the 13 assumed 2020 changes = 2.32 / 13.
  say('13 assets equally weighted, 2020-style: trough = mean assumed decline 17.846%', close(replayCrash(all13, ev('2020')).troughDrop, 2.32 / 13, 1e-12));
  const goldOnly = replayCrash(H([['gold', 1000]]), ev('2008'));
  say('a rising asset (gold +5% assumed in 2008): no fall, drawdown 0, ends at 1.05', goldOnly.troughDrop === 0 && goldOnly.maxDrawdown === 0 && close(goldOnly.endValue, 1050));
  const d = replayCrash(DIVERSIFIED, ev('2008'));
  say('drawdown is measured from the start as a peak, on the monthly path', close(d.maxDrawdown, maxDrawdown(d.path.map((p) => p.value))) && close(d.maxDrawdown, d.troughDrop));
  say('disclosed per-asset assumptions match the table (S&P 0.55, Nasdaq 0.54, bonds 0.05, cash 0)',
    JSON.stringify(d.assets.map((a) => a.decline)) === JSON.stringify([0.55, 0.54, 0.05, 0]));
  say('deterministic on repeat', JSON.stringify(replayCrash(DIVERSIFIED, ev('2008'))) === JSON.stringify(replayCrash(DIVERSIFIED, ev('2008'))));
  say('empty portfolio: zero values, no NaN', (() => { const c = replayCrash([], ev('2008')); return c.startValue === 0 && [c.troughDrop, c.maxDrawdown, c.endValue].every(Number.isFinite); })());
}

// ---- T. timing and deterministic retirement ----------------------------------------------
h.section('T. timing and deterministic cases');
console.log('T. cash-flow timing and deterministic retirement');
{
  // Accumulation: FV = P·1.06^20 + C·(1.06^20 − 1)/0.06 (end-of-year contributions).
  const acc = projectPath([1], I({ startingBalance: 10000, annualContribution: 5000, yearsToRetire: 20, yearsInRetirement: 1 }), 'annual', constant(1.06));
  say('accumulation: 10,000 + 5,000 a year for 20 years at 6% = 215,999.31', close(acc.balances[20], 215999.31073986582, 1e-12));
  say('contributions at year-end: start 0, +1,000 in a year that doubles = 1,000 (earns nothing that year)',
    projectPath([1], I({ annualContribution: 1000, yearsToRetire: 1, yearsInRetirement: 1 }), 'annual', constant(2)).balances[1] === 1000);
  say('withdrawals at the start of the year: 1,000, take 500, then double = 1,000',
    projectPath([1], I({ startingBalance: 1000, annualSpending: 500 }), 'annual', constant(2)).balances[1] === 1000);
  // Annuity due: B_30 = 500,000·1.04^30 − 30,000·1.04·(1.04^30 − 1)/0.04 is negative, so it must deplete.
  const w = projectPath([1], I({ startingBalance: 500000, yearsInRetirement: 30, annualSpending: 30000 }), 'annual', constant(1.04));
  say('500,000 at 4% paying 30,000 at each year start cannot last 30 years (closed form −128,151): shortfall reported',
    !w.funded && w.firstShortfallYear !== null && w.balances.every((b) => b >= 0));
  const fund = projectPath([1], I({ startingBalance: 500000, yearsInRetirement: 20, annualSpending: 30000 }), 'annual', constant(1.04));
  // Closed form for 20 years: 500,000·1.04^20 − 30,000·1.04·(1.04^20 − 1)/0.04.
  const b20 = 500000 * 1.04 ** 20 - 30000 * 1.04 * (1.04 ** 20 - 1) / 0.04;
  say(`… but lasts 20 years, ending at the annuity-due closed form ${b20.toFixed(2)}`, fund.funded && close(fund.balances[20], b20, 1e-12));
  const imm = projectPath([1], I({ startingBalance: 100000, annualSpending: 10000 }), 'annual', constant(1.1));
  say('immediate retirement: 100,000 − 10,000 at once, then +10% = 99,000', close(imm.balances[1], 99000) && imm.funded);
  const inc = projectPath([1], I({ startingBalance: 100000, annualSpending: 40000, otherIncome: 15000 }), 'annual', constant(1));
  say('other income reduces the withdrawal: 40,000 spending − 15,000 income = 25,000 taken', close(inc.balances[1], 75000));
  const noNeed = projectPath([1], I({ startingBalance: 0, annualSpending: 20000, otherIncome: 30000, yearsInRetirement: 10 }), 'annual', constant(1));
  say('income above spending: nothing withdrawn, success with a zero balance', noNeed.funded && noNeed.unfunded === 0);
  const zeroAll = projectPath([1], I({ yearsInRetirement: 5 }), 'annual', constant(1.05));
  say('zero balance, zero contributions, zero spending: funded, stays 0', zeroAll.funded && zeroAll.balances.every((b) => b === 0));
  const two = projectPath([0.6, 0.4], I({ startingBalance: 1000, annualContribution: 100, yearsToRetire: 2, yearsInRetirement: 1 }), 'buyhold',
    (_y, a) => (a === 0 ? 1.1 : 1.0));
  // Buy-and-hold by hand: y1: 660 + 400 = 1060, +100 → 1160 (66/40 split +60/40 of 100);
  // y2: (660+60)·1.1 + (400+40) = 792 + 440 = 1232, +100 = 1332.
  say('buy-and-hold with contributions at target weights: 1,000 → 1,160 → 1,332 (worked by hand)', close(two.balances[1], 1160) && close(two.balances[2], 1332));
}

// ---- Q. sequence of returns ----------------------------------------------------------------
h.section('Q. sequence of returns');
console.log('Q. sequence of returns');
{
  const g = [1.3, 0.7, 1.2, 0.8, 1.1];
  const noFlow = (gs: number[]) => projectPath([1], I({ startingBalance: 100000, yearsInRetirement: 5 }), 'annual', seqGrowth(gs)).balances[5];
  say('no cash flows: reversing the same five returns leaves the ending value unchanged', close(noFlow(g), noFlow([...g].reverse()), 1e-12));
  const flows = (gs: number[]) => projectPath([1], I({ startingBalance: 100000, annualSpending: 20000, yearsInRetirement: 5 }), 'annual', seqGrowth(gs));
  const fwd = flows(g), rev = flows([...g].reverse());
  // Python: forward ends at 1,372.80 fully funded; reversed runs short in year 5 by 5,104.
  say('with 20,000 withdrawals: forward order ends at 1,372.80, every year funded', close(fwd.balances[5], 1372.8, 1e-10) && fwd.funded);
  say('reversed order runs short in year 5, 5,104 unpaid', !rev.funded && rev.firstShortfallYear === 5 && close(rev.unfunded, 5104, 1e-10));
  const lossFirst = flows([0.7, 0.8, 1.1, 1.2, 1.3]), gainFirst = flows([1.3, 1.2, 1.1, 0.8, 0.7]);
  say('losses first: short from year 4 (30,320 unpaid); gains first: 24,572.80 left', lossFirst.firstShortfallYear === 4 && close(lossFirst.unfunded, 30320, 1e-10) && close(gainFirst.balances[5], 24572.8, 1e-10));
  const accFwd = projectPath([1], I({ startingBalance: 0, annualContribution: 10000, yearsToRetire: 5 }), 'annual', seqGrowth(g));
  const accRev = projectPath([1], I({ startingBalance: 0, annualContribution: 10000, yearsToRetire: 5 }), 'annual', seqGrowth([...g].reverse()));
  say('contributions make order matter in accumulation too (late gains favour the saver)', Math.abs(accFwd.balances[5] - accRev.balances[5]) > 1000);
}

// ---- D. depletion -------------------------------------------------------------------------
h.section('D. depletion');
console.log('D. depletion and unfunded spending');
{
  const p = projectPath([1], I({ startingBalance: 100000, annualSpending: 30000, yearsInRetirement: 10 }), 'annual', constant(1));
  say('100,000 paying 30,000 a year at 0%: years 1–3 paid, year 4 gets 10,000, first shortfall year 4', p.firstShortfallYear === 4 && !p.funded);
  say('unfunded = 20,000 (year 4) + 6 × 30,000 = 200,000', close(p.unfunded, 200000));
  say('balances 100k, 70k, 40k, 10k, then 0 and never negative', JSON.stringify(p.balances.slice(0, 5)) === JSON.stringify([100000, 70000, 40000, 10000, 0]) && p.balances.every((b) => b >= 0));
  const q = projectPath([1], I({ startingBalance: 100000, annualSpending: 30000, yearsInRetirement: 10 }), 'annual', constant(1.5));
  say('a depleted balance earns nothing: with 50% returns it stays at 0 after running out', (() => {
    const i0 = q.balances.findIndex((b, y) => y > 0 && b === 0);
    return i0 < 0 || q.balances.slice(i0).every((b) => b === 0);
  })());
  const exact = projectPath([1], I({ startingBalance: 60000, annualSpending: 30000, yearsInRetirement: 2 }), 'annual', constant(1));
  say('a balance that exactly covers the last withdrawal counts as funded', exact.funded && exact.balances[2] === 0);
}

// ---- I. inflation ----------------------------------------------------------------------------
h.section('I. inflation');
console.log('I. nominal and real');
{
  say('exact real return: (1.07 / 1.03) − 1 = 3.8835%, not 7% − 3% = 4%', close(realReturn(0.07, 0.03), 1.07 / 1.03 - 1) && Math.abs(realReturn(0.07, 0.03) - 0.04) > 0.001);
  say('real value at year t = nominal / (1 + i)^t, and back', close(toReal(toNominal(1234.5, 17, 0.025), 17, 0.025), 1234.5) && close(toReal(1000, 10, 0.02), 1000 / 1.02 ** 10));
  // Python: real r = 1.06 / 1.02 − 1; FV with r = 169,267.66; independent nominal loop with contributions 5,000·1.02^t = 251,522.83.
  const real = projectPath([1], I({ startingBalance: 10000, annualContribution: 5000, yearsToRetire: 20, yearsInRetirement: 1, inflation: 0.02 }), 'annual', constant(1.06));
  say('accumulation in today\'s dollars at 6% nominal, 2% inflation: 169,267.66', close(real.balances[20], 169267.6572015677, 1e-12));
  say('… equals the independent nominal calculation (contributions grown by inflation) deflated: 251,522.83', close(toNominal(real.balances[20], 20, 0.02), 251522.83444202616, 1e-12));
  // Python: start 400,000, 5 working years of 10,000, 20 years of 30,000 − 5,000 income, 5%, 3% inflation; nominal loop 225,392.44.
  const full = projectPath([1], I({ startingBalance: 400000, annualContribution: 10000, yearsToRetire: 5, yearsInRetirement: 20,
    annualSpending: 30000, otherIncome: 5000, inflation: 0.03 }), 'annual', constant(1.05));
  say('full plan: real model × 1.03^25 = independent nominal model with inflated spending (225,392.44)', close(toNominal(full.balances[25], 25, 0.03), 225392.44071481845, 1e-12));
  const zeroI = projectPath([1], I({ startingBalance: 400000, annualContribution: 10000, yearsToRetire: 5, yearsInRetirement: 20, annualSpending: 30000 }), 'annual', constant(1.05));
  say('zero inflation: real and nominal views identical', zeroI.balances.every((b, t) => inPlanBasis(b, t, 0, 'nominal') === inPlanBasis(b, t, 0, 'real')));
  say('display basis is a conversion only: nominal view = real × (1 + i)^t', close(inPlanBasis(1000, 10, 0.03, 'nominal'), 1000 * 1.03 ** 10) && inPlanBasis(1000, 10, 0.03, 'real') === 1000);
}

// ---- P. success probability -----------------------------------------------------------------
h.section('P. success probability');
console.log('P. success probability');
{
  // Two-year retirement, start 100, spend 48 at each year start: success iff G₁ ≥ 48/52.
  // P = 1 − Φ((ln(48/52) − μ)/σ), μ = ln 1.07 − σ²/2 (Python 0.80933); SE over 20,000 paths 0.0028; 4 SE 0.0111.
  const inp = I({ startingBalance: 100, annualSpending: 48, yearsInRetirement: 2 });
  const r = runRetirement(one(0.07, 0.155), inp, { numPaths: 20000, seed: 3, rebalancing: 'annual' });
  say(`analytic two-year case: success ${(r.successRate * 100).toFixed(2)}% vs 80.93% within 4 SE`, Math.abs(r.successRate - 0.809325106842752) < 0.0111);
  const r3 = runRetirement(one(0.07, 0.155), { ...inp, inflation: 0.03 }, { numPaths: 20000, seed: 3, rebalancing: 'annual' });
  // With 3% inflation μ falls by ln 1.03: 75.32% (Python).
  say(`… with 3% inflation: ${(r3.successRate * 100).toFixed(2)}% vs 75.32% within 4 SE`, Math.abs(r3.successRate - 0.7532365392093775) < 0.0122);
  say('every failure in that case starts in retirement year 2', r.medianFirstShortfallYear === 2);
  const plan = I({ startingBalance: 300000, annualContribution: 10000, yearsToRetire: 15, yearsInRetirement: 30, annualSpending: 40000 });
  const m = modelFor(DIVERSIFIED).model;
  const opts = { numPaths: 3000, seed: 1, rebalancing: 'annual' as const };
  const s0 = runRetirement(m, plan, opts).successRate;
  const sHiSpend = runRetirement(m, { ...plan, annualSpending: 50000 }, opts).successRate;
  const sHiInfl = runRetirement(m, { ...plan, inflation: 0.03 }, opts).successRate;
  say(`T-L1: success falls with more spending (${(s0 * 100).toFixed(1)}% → ${(sHiSpend * 100).toFixed(1)}%) and with higher inflation (→ ${(sHiInfl * 100).toFixed(1)}%)`, sHiSpend < s0 && sHiInfl < s0);
  const zv = runRetirement(one(0.05, 0), I({ startingBalance: 500000, yearsInRetirement: 30, annualSpending: 30000 }), { numPaths: 200, seed: 1, rebalancing: 'annual' });
  const zvDet = projectPath([1], I({ startingBalance: 500000, yearsInRetirement: 30, annualSpending: 30000 }), 'annual', constant(1.05));
  say('zero volatility: every path identical to the deterministic projection (success 0 or 1)',
    zv.successRate === (zvDet.funded ? 1 : 0) && close(zv.medianEnding, zvDet.balances[30], 1e-12) && zv.bands[30].p10 === zv.bands[30].p90);
  const t = runRetirement(m, plan, opts);
  say('per-year bands are ordered 10th ≤ median ≤ 90th in every year', t.bands.every((b) => b.p10 <= b.p50 && b.p50 <= b.p90));
  say('unfunded share in [0, 1] and zero when every path succeeds', t.unfundedShare >= 0 && t.unfundedShare <= 1 && (t.successRate < 1 || t.unfundedShare === 0));
}

// ---- E. emergency fund and links --------------------------------------------------------------
h.section('E. emergency fund');
console.log('E. emergency fund exclusion and plan links');
{
  const links1 = linksFor(DIVERSIFIED, { ...SAMPLE_BUDGET, cashOnHand: 24000 });
  const links2 = linksFor(DIVERSIFIED, { ...SAMPLE_BUDGET, cashOnHand: 5_000_000 });
  say('cash on hand changes nothing the plan links to', JSON.stringify(links1) === JSON.stringify(links2));
  const p1 = projectPlan(DIVERSIFIED, DEFAULT_ASSUMPTIONS, DEFAULT_PLAN, links1, { seed: 1, numPaths: 1000 });
  const p2 = projectPlan(DIVERSIFIED, DEFAULT_ASSUMPTIONS, DEFAULT_PLAN, links2, { seed: 1, numPaths: 1000 });
  say('… so the projection is identical whatever the emergency fund holds', JSON.stringify(p1) === JSON.stringify(p2));
  say('linked starting balance = the portfolio total (100,000), not cash on hand', resolvePlan(DEFAULT_PLAN, links1, 0.02).startingBalance === 100000);
  const deficit = resolvePlan(DEFAULT_PLAN, { portfolioTotal: 1, annualSavings: -5000, annualExpenses: 60000 }, 0.02);
  say('a negative savings run rate contributes 0, never a negative contribution', deficit.annualContribution === 0);
  const own = resolvePlan({ ...DEFAULT_PLAN, startingBalance: 42000, annualContribution: 1234, annualSpending: 50000 }, links1, 0.02);
  say('typed values override the links', own.startingBalance === 42000 && own.annualContribution === 1234 && own.annualSpending === 50000);
  const ledgerSrc = readFileSync('src/modules/Ledger.tsx', 'utf8');
  const goals = ledgerSrc.slice(ledgerSrc.indexOf('function GoalsTab'), ledgerSrc.indexOf('function PlanMoney'));
  say('the Goals tab projection never reads cashOnHand', !/projectPlan\([^)]*cashOnHand/.test(goals) && !/startingBalance:\s*data\.cashOnHand/.test(goals));
}

// ---- L. real loss probability -----------------------------------------------------------------
h.section('L. real loss probability');
console.log('L. Stress Test: nominal and real loss');
{
  const sp = H([['us_stocks', 100000]]);
  const r0 = runSimulation({ holdings: sp, years: 10, numPaths: 20000, assumptions: A({ inflation: 0 }) });
  say('inflation 0: real loss probability = nominal', r0.probRealLoss === r0.probLoss);
  const r2 = runSimulation({ holdings: sp, years: 10, numPaths: 20000, assumptions: A({ inflation: 0.02 }) });
  // Python: Φ((10·ln 1.02 − 10·μ)/(σ√10)) = 23.23%; SE 0.0030; 4 SE 0.012.
  say(`real loss at 2% inflation ${(r2.probRealLoss * 100).toFixed(2)}% vs analytic 23.23% within 4 SE`, Math.abs(r2.probRealLoss - 0.2323065024019439) < 0.012);
  say('nominal loss is unchanged by inflation and real ≥ nominal', r2.probLoss === r0.probLoss && r2.probRealLoss >= r2.probLoss);
  const real = inBasis(r2, 'real');
  say("today's-dollar bands = nominal / 1.02^t exactly; probabilities untouched",
    r2.bands.every((b, t) => close(real.bands[t].p50, b.p50 / 1.02 ** t, 1e-12)) && real.probLoss === r2.probLoss && real.probRealLoss === r2.probRealLoss);
  say('switching to nominal returns the same object (no re-simulation)', inBasis(r2, 'nominal') === r2);
  say('real median CAGR = (1 + nominal) / 1.02 − 1', close(real.cagrMedian, (1 + r2.cagrMedian) / 1.02 - 1, 1e-12));
}

// ---- R. reproducibility, validation, compatibility ------------------------------------------
h.section('R. reproducibility and validation');
console.log('R. seeds, invalid inputs, saved plans, finiteness, performance');
{
  const m = modelFor(DIVERSIFIED).model;
  const plan = I({ startingBalance: 200000, annualContribution: 12000, yearsToRetire: 20, yearsInRetirement: 30, annualSpending: 45000, inflation: 0.02 });
  const a = runRetirement(m, plan, { numPaths: 2000, seed: 42, rebalancing: 'annual' });
  const b = runRetirement(m, plan, { numPaths: 2000, seed: 42, rebalancing: 'annual' });
  const c = runRetirement(m, plan, { numPaths: 2000, seed: 43, rebalancing: 'annual' });
  say('same plan and seed: bit-identical results', JSON.stringify(a) === JSON.stringify(b));
  say('another seed: a different sample (median balance at retirement differs)', c.bands[20].p50 !== a.bands[20].p50);
  const bad: [string, Partial<RetirementInputs>][] = [
    ['negative spending', { annualSpending: -1 }], ['years to retire 2.5', { yearsToRetire: 2.5 }],
    ['0 years in retirement', { yearsInRetirement: 0 }], ['inflation NaN', { inflation: NaN }],
    ['inflation −60%', { inflation: -0.6 }], ['starting balance ∞', { startingBalance: Infinity }],
    ['years to retire 61', { yearsToRetire: 61 }],
    ['60 + 60 years, past the 100-year engine limit', { yearsToRetire: 60, yearsInRetirement: 60 }],
  ];
  for (const [label, o] of bad) {
    const r = runRetirement(m, { ...plan, ...o }, { numPaths: 100, seed: 1, rebalancing: 'annual' });
    say(`invalid (${label}): not projected, reason given, figures finite`, r.state === 'invalid' && !!r.reason &&
      [r.successRate, r.medianEnding, r.p10Ending, r.unfundedShare].every(Number.isFinite));
  }
  const empty = projectPlan([], DEFAULT_ASSUMPTIONS, DEFAULT_PLAN, { portfolioTotal: 0, annualSavings: 0, annualExpenses: 0 }, { seed: 1, numPaths: 100 });
  say('no portfolio: empty state with a reason', empty.state === 'empty' && !!empty.reason);
  const ext = runRetirement(modelFor(H(ASSETS.map((x) => [x.id, 1] as [string, number])), A({ assetOverrides: { us_stocks: { expReturn: 0.3, volatility: 1 } } })).model,
    I({ startingBalance: 1e12, annualContribution: 1e9, yearsToRetire: 40, yearsInRetirement: 60, annualSpending: 1e9, otherIncome: 0, inflation: 0.15 }),
    { numPaths: 500, seed: 9, rebalancing: 'buyhold' });
  say('extremes (13 assets, 100 years, $1 trillion, 15% inflation, 100% volatility): all outputs finite',
    ext.state === 'available' && [ext.successRate, ext.medianEnding, ext.p10Ending, ext.p90Ending, ext.unfundedShare, ...ext.bands.flatMap((x) => [x.p10, x.p50, x.p90])].every(Number.isFinite));
  say('revivePlan: junk → null; partial → defaults; linked (null) fields stay linked',
    revivePlan('x') === null && revivePlan({})!.yearsToRetire === 25 && revivePlan({ startingBalance: null, annualSpending: 50000 })!.startingBalance === null &&
    revivePlan({ annualSpending: 50000 })!.annualSpending === 50000);
  say('revivePlan rejects bad values: negative money, fractional years, unknown basis',
    revivePlan({ annualSpending: -5, yearsToRetire: 2.5, yearsInRetirement: 0, basis: 'x' })!.annualSpending === null &&
    revivePlan({ yearsToRetire: 2.5 })!.yearsToRetire === 25 && revivePlan({ yearsInRetirement: 0 })!.yearsInRetirement === 30 && revivePlan({ basis: 'x' })!.basis === 'real');
  const oldSettings = reviveSettings({ assumptions: { riskFreeRate: 0.03, rebalancing: 'buyhold' } }, DEFAULT_SETTINGS)!;
  say('pre-3H saved settings gain inflation 2% and keep their values', oldSettings.assumptions.inflation === 0.02 && oldSettings.assumptions.riskFreeRate === 0.03 && oldSettings.assumptions.rebalancing === 'buyhold');
  say('saved inflation outside −2%…15% is clamped, not trusted', reviveSettings({ assumptions: { inflation: 0.9 } }, DEFAULT_SETTINGS)!.assumptions.inflation === 0.15);
  const all13 = modelFor(H(ASSETS.map((x) => [x.id, 1000] as [string, number]))).model;
  const t0 = performance.now();
  const heavy = runRetirement(all13, I({ startingBalance: 1e5, annualContribution: 1e4, yearsToRetire: 40, yearsInRetirement: 60, annualSpending: 5e4, inflation: 0.02 }),
    { numPaths: 10000, seed: 1, rebalancing: 'annual' });
  const ms = performance.now() - t0;
  console.log(`    13 assets × 100 years × 10,000 paths: ${ms.toFixed(0)} ms`);
  say('longest plan (13 assets, 100 years, 10,000 paths) runs in under 4 s', heavy.state === 'available' && ms < 4000);
}

// ---- U. interface ---------------------------------------------------------------------------
h.section('U. interface');
console.log('U. interface source checks');
{
  const st = readFileSync('src/modules/StressTest.tsx', 'utf8');
  const card = readFileSync('src/components/RetirementCard.tsx', 'utf8');
  const ledger = readFileSync('src/modules/Ledger.tsx', 'utf8');
  say('Stress Test: scenarios titled illustrative; no "Historical Crash Replay" or "Recovered in"',
    /Stress scenarios \(illustrative\)/.test(st) && !/Historical Crash Replay/.test(st) && !/Recovered in/.test(st));
  say('scenario view discloses: not market data, same-month bottoms, rebalancing, no recovery, overrides ignored',
    /not market data/.test(st) && /bottoms in the\s+same month/.test(st) && /REBALANCING_LABEL\[rebalancing\]/.test(st) && /no\s+recovery is shown/.test(st) && /Settings return assumptions do not apply/.test(st));
  say('real loss shown beside the nominal one', /probRealLoss/.test(st) && /Chance of a nominal loss/.test(st));
  say('retirement card: no fixed 6%/12%, no "On track" badge, success framed as not guaranteed',
    !/0\.06|0\.12/.test(card) && !/On track|Borderline|At risk/.test(card) && /Not guaranteed/.test(card) && /10th percentile/.test(card));
  say('Ledger: no "run through MonteVue", not-modelled list, not a guarantee, emergency fund kept apart',
    !/run through MonteVue/.test(ledger) && /Not modelled/.test(ledger) && /not a guarantee/.test(ledger) && /not used in the projection/.test(ledger));
  // Phase 6C.2A.3 (audit L-03): 84% was green in the Ledger and amber in MonteVue. Neither rule had a source.
  const shared = existsSync('src/components/FundedShare.tsx') ? readFileSync('src/components/FundedShare.tsx', 'utf8') : '';
  say('the funded share has one presentation, used by both modules', /<FundedShare\b/.test(card) && /<FundedShare\b/.test(ledger));
  say('…which grades nothing: no threshold on the share and no gain, warn or loss colour', shared !== '' && [card, ledger, shared].every((x) => !/(successRate|rate)\s*(>|<)=?\s*0?\.\d/.test(x))
    && !/is-(good|ok|bad)|--(gain|warn|loss)/.test(shared) && !/ret-rate--/.test(card + readFileSync('src/components/RetirementCard.css', 'utf8')) && !/ledger-big\.is-/.test(readFileSync('src/modules/Ledger.css', 'utf8')));
  say('…and both say the share depends on the assumptions', /[Dd]epends on the assumptions/.test(card) && /depends on the assumptions/.test(ledger));
  const month = computeMonth(SAMPLE_MONTH);
  const verdicts = month.categories.flatMap((cat) => [0.01, 0.2, 0.9].map((inc) => rateCategory({ ...cat, total: inc * 10000 }, 10000)!));
  say('category guides are neutral positions (never good or bad) and labelled illustrative',
    verdicts.every((v) => v.health === 'neutral' && /illustrative guide/.test(v.meaning)));
  say('savings rate: only a deficit is flagged; the bands are described as a rule of thumb',
    rateSavings(-0.1)!.health === 'bad' && [0.05, 0.15, 0.3].every((r) => rateSavings(r)!.health === 'neutral' && /rules? of thumb/.test(rateSavings(r)!.meaning)));
  say('every asset in the scenarios has a short name for the disclosure', ASSETS.every((x) => !!ASSET_BY_ID[x.id].short));
}

const s = h.finish(MIN_ASSERTIONS);
console.log();
for (const l of s.lines) console.log(l);
process.exitCode = s.exitCode;
