// ============================================================
// verify-economics.ts — the Economics Playground engine (Phase 6A).
//
// Independent benchmarks: each expected figure is worked out here by a
// different route from the engine (repeated multiplication instead of
// Math.pow, logs instead of powers, closed forms solved by hand in the
// comments), then compared with the engine. Plus boundary cases, invalid
// inputs, unit conversions, extreme assumptions, seeded properties, the
// stored-choices reviver, the readings' wording and the rendered module.
// Run: npm run verify:economics
// ============================================================
import { readFileSync, readdirSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createHarness, EXIT_ABORTED } from './verify/harness';
import { mulberry32 } from '../src/lib/montecarlo';
import { realReturn as retirementRealReturn } from '../src/lib/retirement';
import {
  allFinite, atPrice, bpToRate, chokePrice, compute, curvePoints, defaultsOf, equilibrium, experimentById, fmtBp, fmtPercent, fmtUsdMillions,
  fmtVariableValue, inflationEffect, interestCurve, marketOf, minimumSupplyPrice, pricingEffect, quantityDemanded, quantitySupplied, rateShockEffect,
  rateToBp, readInflation, readMarket, readPricing, readRates, reviveEconPrefs, runInflation, runMarket, runPricing, runRates, validate, valuesOf,
  DEFAULT_ECON_PREFS, ECON_BANNED, ECON_CATEGORIES, ECON_EXPERIMENTS, INFLATION_VARIABLES, MARKET_BASE, MARKET_VARIABLES, PRICING_VARIABLES, RATE_VARIABLES,
  type DebtProfile, type EconPrefs, type Market, type PricingInputs, type Values,
  assumptionsFor, companyKeyOf, companyRateScenario, dealRateScenario, reviveCompanyRateAssumptions, reviveEconScenarioPrefs,
  DEFAULT_COMPANY_RATE_ASSUMPTIONS, DEFAULT_DEAL_RATE_ASSUMPTIONS, IMPLEMENTED_SCENARIO_MODULES,
  type CompanyRateAssumptions, type CompanyRateBaseline, type DealInputs, type FiledFigure, type ScenarioOutcome,
} from '../src/lib/economics';
import { Economics } from '../src/modules/Economics';
import { runMna } from '../src/lib/mna';
import { SAMPLE_INPUT } from '../src/lib/analysis';
import { STORAGE_KEYS } from '../src/lib/persist';
import { HealthTab } from '../src/modules/HealthTab';
import { Mna, DEFAULT_MNA } from '../src/modules/Mna';
import { CompanyRateExperiment, CompanyRatePanel } from '../src/components/economics/CompanyRateExperiment';
import { DealRatePanel } from '../src/components/economics/DealRateExperiment';

// 95 assertions at Phase 6A, 143 at Phase 6B, 151 at Phase 6C.2A.2. Raise it when checks are added; a drop means a check was removed or skipped.
const MIN_ASSERTIONS = 151;
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean, detail = '') => console.log(`  ${h.check(name, ok)}  ${name}${ok || !detail ? '' : `   [${detail}]`}`);
const json = (x: unknown) => JSON.stringify(x);
/** Relative closeness (absolute near zero). */
const close = (a: number | null | undefined, b: number, tol = 1e-12) => typeof a === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
/** x multiplied by itself n times, without Math.pow: an independent route to compounding. */
const repeat = (x: number, n: number) => { let p = 1; for (let i = 0; i < n; i++) p *= x; return p; };
const section = (name: string) => { console.log(name); h.section(name); };

// ------------------------------------------------------------------
section('A  units, validation and determinism');
{
  say('basis points: 25 bp = 0.0025, 1 bp = 0.0001, 100 bp = 0.01, and back', bpToRate(25) === 0.0025 && bpToRate(1) === 0.0001 && bpToRate(100) === 0.01 && close(rateToBp(0.0025), 25));
  say('…a negative change keeps its sign: −50 bp = −0.005', bpToRate(-50) === -0.005);
  const v = RATE_VARIABLES.find((x) => x.key === 'floatingShare')!;
  const yrs = INFLATION_VARIABLES.find((x) => x.key === 'years')!;
  say('validation refuses a missing value, NaN and infinity, in words', validate([v], {}).floatingShare === 'Share of debt at a floating rate needs a number.'
    && !!validate([v], { floatingShare: NaN }).floatingShare && !!validate([v], { floatingShare: Infinity }).floatingShare);
  say('…a value outside its bounds, naming them in the unit typed (0% and 100%)', validate([v], { floatingShare: 1.2 }).floatingShare === 'Share of debt at a floating rate must be between 0% and 100%.');
  say('…and a fractional number of years', validate([yrs], { years: 2.5 }).years === 'Time horizon must be a whole number.' && !validate([yrs], { years: 60 }).years && !!validate([yrs], { years: 61 }).years);
  let ran = false;
  const o = compute([v], { floatingShare: -0.1 }, () => { ran = true; return 1; });
  say('nothing is computed from invalid inputs: the calculation is not even called', !o.ok && !ran);
  say('every experiment’s defaults are valid and every default sits inside its bounds', ECON_EXPERIMENTS.every((e) => Object.keys(validate(e.variables, defaultsOf(e.variables))).length === 0));
  say('each experiment shows at most four primary assumptions; the rest are behind “More assumptions”', ECON_EXPERIMENTS.every((e) => e.variables.filter((x) => x.primary).length <= 4));
  const a = json(runRates(defaultsOf(RATE_VARIABLES))), b = json(runRates(defaultsOf(RATE_VARIABLES)));
  say('deterministic: the same inputs give byte-identical results', a === b && json(runPricing(defaultsOf(PRICING_VARIABLES), true)) === json(runPricing(defaultsOf(PRICING_VARIABLES), true)));
  say('the slider announces values in words: +25 bp = +0.25%, 60%, $1,000 million, −1.2',
    fmtVariableValue(RATE_VARIABLES[0], 25) === '+25 bp = +0.25%' && fmtVariableValue(v, 0.6) === '60%' && fmtVariableValue(RATE_VARIABLES[2], 1000) === '$1,000 million'
    && fmtVariableValue(PRICING_VARIABLES[1], -1.2) === '−1.2');
  say('presentation rounds only at the end: $1.50 million, 5.75%, −50 bp, and never “−0”',
    fmtUsdMillions(1_500_000.0000000002) === '$1.50 million' && fmtPercent(0.0575) === '5.75%' && fmtBp(-50) === '−50 bp' && fmtPercent(-1e-12) === '0.00%');
}

// ------------------------------------------------------------------
section('B  interest rates and monetary policy');
{
  const P = (o: Partial<DebtProfile> = {}): DebtProfile => ({ totalDebt: 1e9, floatingShare: 0.6, fixedRate: 0.05, benchmarkRate: 0.04, floatingSpread: 0.0175, ...o });
  // The specification's example: +25 bp on $600 million of floating debt, one-for-one: 600,000,000 × 0.0025 = 1,500,000.
  const ex = rateShockEffect(P({ totalDebt: 600e6, floatingShare: 1 }), { shockBp: 25, passThrough: 1 });
  say('the specification’s example: +25 bp on $600 million of floating debt adds $1.5 million a year', close(ex.interestChange, 1_500_000, 1e-12));
  // Defaults by hand: fixed 400M × 5% = 20M; floating 600M × 5.75% = 34.5M; total 54.5M. After: 600M × 6.00% = 36M; total 56M.
  const d = rateShockEffect(P(), { shockBp: 25, passThrough: 1 });
  say('defaults: interest 54.5M before (20M fixed + 34.5M floating) and 56.0M after, +1.5M',
    close(d.fixedInterest, 20e6) && close(d.floatingInterestBefore, 34.5e6) && close(d.interestBefore, 54.5e6) && close(d.interestAfter, 56e6) && close(d.interestChange, 1.5e6));
  say('…the floating borrowing rate is the benchmark plus the spread: 4.00% + 1.75% = 5.75% → 6.00%; the benchmark itself goes 4.00% → 4.25%',
    close(d.floatingRateBefore, 0.0575) && close(d.floatingRateAfter, 0.06) && close(d.benchmarkAfter, 0.0425));
  say('…average borrowing cost 5.45% → 5.60%, and $60,000 of interest per basis point', close(d.averageRateBefore.value, 0.0545) && close(d.averageRateAfter.value, 0.056) && close(d.perBasisPoint, 60000));
  const fixed = rateShockEffect(P({ floatingShare: 0 }), { shockBp: 300, passThrough: 1 });
  say('zero floating-rate exposure: +300 bp changes this year’s interest by exactly $0, and says why', fixed.interestChange === 0 && fixed.notices.some((n) => n.includes('fixed rate')));
  const full = rateShockEffect(P({ floatingShare: 1 }), { shockBp: 100, passThrough: 1 });
  say('full floating-rate exposure: +100 bp on $1 billion adds $10 million', close(full.interestChange, 10e6));
  const half = rateShockEffect(P(), { shockBp: 100, passThrough: 0.5 }), none = rateShockEffect(P(), { shockBp: 100, passThrough: 0 });
  say('pass-through 50%: the borrowing rate moves 0.50 points for a 1.00-point benchmark move (+$3.0M); 0% moves it not at all, said in words',
    close(half.borrowingRateChange, 0.005) && close(half.interestChange, 3e6) && none.interestChange === 0 && none.notices.some((n) => n.includes('no pass-through')));
  const cut = rateShockEffect(P(), { shockBp: -100, passThrough: 1 });
  say('a cut of 100 bp reduces interest by $6 million on $600 million floating', close(cut.interestChange, -6e6));
  const noDebt = rateShockEffect(P({ totalDebt: 0 }), { shockBp: 50, passThrough: 1 });
  say('no debt: interest 0 and the average borrowing cost is not defined (not 0%)', noDebt.interestBefore === 0 && noDebt.averageRateBefore.state === 'nd' && noDebt.averageRateAfter.value === null);
  const neg = rateShockEffect(P({ benchmarkRate: 0.005, floatingSpread: 0 }), { shockBp: -200, passThrough: 1 });
  say('a benchmark pushed below zero is computed as specified and flagged (floors not modeled), and so is a negative contractual rate',
    close(neg.benchmarkAfter, -0.015) && neg.notices.some((n) => n.includes('below zero')) && neg.notices.some((n) => n.includes('lender would be paying')));
  // Seeded properties.
  const rnd = mulberry32(6101);
  let lin = true, add = true, fixedSame = true, mono = true, finite = true;
  for (let i = 0; i < 500; i++) {
    const prof = P({ totalDebt: rnd() * 5e9, floatingShare: rnd(), fixedRate: rnd() * 0.12, benchmarkRate: -0.01 + rnd() * 0.12, floatingSpread: rnd() * 0.06 });
    const pt = rnd(), s1 = Math.round(-500 + rnd() * 1000), s2 = Math.round(-250 + rnd() * 500);
    const e1 = rateShockEffect(prof, { shockBp: s1, passThrough: pt }), e2 = rateShockEffect(prof, { shockBp: s2, passThrough: pt }), e12 = rateShockEffect(prof, { shockBp: s1 + s2, passThrough: pt });
    if (!close(e1.interestChange, e1.perBasisPoint * s1, 1e-9)) lin = false;
    if (!close(e12.interestChange, e1.interestChange + e2.interestChange, 1e-9)) add = false;
    if (e1.fixedInterest !== rateShockEffect(prof, { shockBp: 0, passThrough: pt }).fixedInterest || !close(e1.interestAfter, e1.interestBefore + e1.interestChange, 1e-12)) fixedSame = false;
    const more = rateShockEffect({ ...prof, floatingShare: Math.min(1, prof.floatingShare + 0.1) }, { shockBp: s1, passThrough: pt });
    if (s1 > 0 && pt > 0 && prof.totalDebt > 0 && !(more.interestChange >= e1.interestChange)) mono = false;
    if (!allFinite(e1) || !allFinite(e12)) finite = false;
  }
  say('500 seeded profiles (seed 6101): the change equals the per-basis-point exposure × the shock', lin);
  say('…changes add up: the effect of two shocks together equals the sum of each', add);
  say('…fixed-rate interest never moves, and interest after = before + change', fixedSame);
  say('…more floating-rate debt never means a smaller effect from a rise', mono);
  say('…and every figure is finite', finite);
  say('the banned-word check still catches judgments (“good for savers”, “rates will rise”, “you should”) but not the noun “the good’s own price”', ECON_BANNED.test('This is good for savers') && ECON_BANNED.test('rates will rise') && ECON_BANNED.test('you should raise prices') && !ECON_BANNED.test('the good’s own price'));
  const curve = interestCurve(P(), 1, -500, 500, 41);
  say('the chart’s curve: 41 points from −500 to +500 bp, a straight line through the current figure',
    curve.length === 41 && curve[0].bp === -500 && curve[40].bp === 500 && close(curve[20].interest, d.interestBefore) && close(curve[21].interest - curve[20].interest, 25 * d.perBasisPoint, 1e-9));
  const bad = runRates({ ...defaultsOf(RATE_VARIABLES), floatingShare: 1.2, shockBp: 900 });
  say('invalid inputs are refused with every reason, and no result', !bad.ok && Object.keys(bad.errors).length === 2 && bad.errors.shockBp.includes('−500 bp and 500 bp'));
  const ok = runRates({ ...defaultsOf(RATE_VARIABLES), totalDebtMillions: 600, floatingShare: 1 });
  say('the experiment converts $ millions to dollars exactly once: 600 → $600,000,000', ok.ok && ok.result.profile.totalDebt === 600e6 && close(ok.result.effect.interestChange, 1.5e6));
}

// ------------------------------------------------------------------
section('C  inflation and purchasing power');
{
  const x = { amount: 10000, inflation: 0.03, nominalReturn: 0.04, years: 10 };
  const r = inflationEffect(x);
  // Independent route: repeated multiplication. 1.04^10 = 1.48024428…, 1.03^10 = 1.34391637…
  const nom = 10000 * repeat(1.04, 10), prices = repeat(1.03, 10);
  say('defaults: $10,000 at 4% for 10 years = $14,802.44 nominal', close(r.nominalFuture, nom, 1e-12) && Math.abs(r.nominalFuture - 14802.44) < 0.005);
  say('…= $11,014.41 in today’s purchasing power (÷ 1.03^10 = 1.343916)', close(r.realFuture, nom / prices, 1e-12) && Math.abs(r.realFuture - 11014.41) < 0.005 && Math.abs(r.priceLevel - 1.343916) < 1e-6);
  say('real return exactly (1.04 ÷ 1.03) − 1 = 0.970874%, not the approximation 1%', close(r.realReturn, 1.04 / 1.03 - 1) && Math.abs(r.realReturn - 0.01) > 2e-4);
  say('…the same function the retirement planner uses (reused, not duplicated)', r.realReturn === retirementRealReturn(0.04, 0.03)
    && /from '\.\.\/retirement'/.test(readFileSync('src/lib/economics/inflation.ts', 'utf8')) && !/\(1 \+ \w+\) \/ \(1 \+ \w+\) - 1/.test(readFileSync('src/lib/economics/inflation.ts', 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '')));
  say('cash earning nothing keeps $10,000 in dollars but buys what $7,440.94 buys today: −25.59% purchasing power',
    r.cashNominal === 10000 && Math.abs(r.cashReal - 7440.94) < 0.005 && Math.abs(r.purchasingPowerChange + 0.2559) < 5e-5);
  const z = inflationEffect({ ...x, inflation: 0 });
  say('zero inflation: real equals nominal in every year, and cash keeps its purchasing power', z.path.every((p) => p.real === p.nominal && p.cashReal === 10000) && z.purchasingPowerChange === 0);
  const def = inflationEffect({ ...x, inflation: -0.02, nominalReturn: 0 });
  say('deflation of 2%: cash earning nothing gains purchasing power, $10,000 ÷ 0.98^10 = $12,238.81', Math.abs(def.cashReal - 10000 / repeat(0.98, 10)) < 1e-9 && Math.abs(def.cashReal - 12238.81) < 0.005 && def.purchasingPowerChange > 0 && def.notices.some((n) => n.includes('deflation')));
  const eq = inflationEffect({ ...x, nominalReturn: 0.03 });
  say('a return equal to inflation: real return exactly 0 and purchasing power unchanged', eq.realReturn === 0 && close(eq.realFuture, 10000, 1e-12) && eq.notices.length === 1);
  const y0 = inflationEffect({ ...x, years: 0 });
  say('a horizon of 0 years: every value equals the starting amount', y0.nominalFuture === 10000 && y0.realFuture === 10000 && y0.cashReal === 10000 && y0.path.length === 1);
  const zeroAmt = inflationEffect({ ...x, amount: 0 });
  say('a starting amount of 0: every value 0, and real growth reported as 0 rather than 0 ÷ 0', zeroAmt.realFuture === 0 && zeroAmt.realGrowth === 0 && allFinite(zeroAmt));
  const rnd = mulberry32(6102);
  let fisher = true, path = true, finite = true;
  for (let i = 0; i < 400; i++) {
    const v = { amount: rnd() * 1e6, inflation: -0.05 + rnd() * 0.25, nominalReturn: -0.1 + rnd() * 0.3, years: Math.floor(rnd() * 61) };
    const e = inflationEffect(v);
    if (!close(e.realFuture, v.amount * Math.pow(1 + e.realReturn, v.years), 1e-10)) fisher = false;
    if (e.path.length !== v.years + 1 || !e.path.every((p, t) => close(p.real * Math.pow(1 + v.inflation, t), p.nominal, 1e-12))) path = false;
    if (!allFinite(e)) finite = false;
  }
  say('400 seeded cases (seed 6102): the real value equals the amount compounded at the real return (exact Fisher relation)', fisher);
  say('…every year’s real value × the price level gives back the nominal value', path);
  say('…extremes included (−5% to 20% inflation, −10% to 20% returns, 0 to 60 years), every figure finite', finite);
  const bad = runInflation({ ...defaultsOf(INFLATION_VARIABLES), inflation: -1, years: 10.5 });
  say('inflation of −100% (prices to zero) and fractional years are refused before any division', !bad.ok && !!bad.errors.inflation && !!bad.errors.years);
}

// ------------------------------------------------------------------
section('D  supply and demand');
{
  const M = (o: Partial<Market> = {}): Market => ({ ...MARKET_BASE, ...o });
  // Qd = 120 − 2P, Qs = −20 + 2P: 140 = 4P, P* = 35, Q* = 50.
  const e0 = equilibrium(M());
  say('base market: Qd = 120 − 2P and Qs = −20 + 2P clear at P* = 35, Q* = 50', e0.kind === 'interior' && close(e0.price, 35) && close(e0.quantity, 50));
  // Demand +20: 140 − 2P = −20 + 2P → P = 40, Q = 60. Supply +20: 120 − 2P = 2P → P = 30, Q = 60. Both: P = 35, Q = 70.
  const ed = equilibrium(M({ demandIntercept: 140 })), es = equilibrium(M({ supplyIntercept: 0 })), eb = equilibrium(M({ demandIntercept: 140, supplyIntercept: 0 }));
  say('demand +20 at every price: P* 35 → 40, Q* 50 → 60 (both rise)', ed.kind === 'interior' && close(ed.price, 40) && close(ed.quantity, 60));
  say('supply +20 at every price: P* 35 → 30, Q* 50 → 60 (price falls, quantity rises)', es.kind === 'interior' && close(es.price, 30) && close(es.quantity, 60));
  say('both +20: price unchanged at 35, quantity 70', eb.kind === 'interior' && close(eb.price, 35) && close(eb.quantity, 70));
  // Steeper demand b = 4: 120 − 4P = −20 + 2P → P = 140/6 = 23.333…, Q = 120 − 93.333… = 26.666…
  const ek = equilibrium(M({ demandSlope: 4 }));
  say('a steeper demand slope (b = 4): P* = 140 ÷ 6 = 23.33, Q* = 26.67', ek.kind === 'interior' && close(ek.price, 140 / 6) && close(ek.quantity, 80 / 3));
  const s25 = atPrice(M(), 25), s45 = atPrice(M(), 45), s35 = atPrice(M(), 35);
  say('at $25: buyers want 70, sellers offer 30, a shortage of 40', s25.demanded === 70 && s25.supplied === 30 && s25.shortage === 40 && s25.surplus === 0);
  say('at $45: buyers want 30, sellers offer 70, a surplus of 40; at $35 neither', s45.surplus === 40 && s45.shortage === 0 && s35.shortage === 0 && s35.surplus === 0);
  say('quantities never go negative: above the choke price ($60) nobody buys; below $10 nobody sells', quantityDemanded(M(), 80) === 0 && quantitySupplied(M(), 5) === 0 && chokePrice(M()) === 60 && minimumSupplyPrice(M()) === 10);
  const neg = runMarket({ ...defaultsOf(MARKET_VARIABLES), demandShift: -100, supplyShift: 100 });
  say('no positive-price equilibrium (demand −100, supply +100): reported as such with the reason; no equilibrium is invented',
    neg.ok && neg.result.eqAfter.kind === 'noPositivePrice' && close(neg.result.eqAfter.price, -15) && !('quantity' in neg.result.eqAfter) && neg.result.change === null
    && neg.result.eqAfter.reason.includes('sellers would offer 80 units while buyers want 20'));
  const none = runMarket({ ...defaultsOf(MARKET_VARIABLES), demandShift: -100, supplyShift: -100 });
  say('no trade (demand −100, supply −100): buyers pay at most $10, sellers need $60; the lines meet at a negative quantity and that is said',
    none.ok && none.result.eqAfter.kind === 'noTrade' && none.result.eqAfter.chokePrice === 10 && none.result.eqAfter.minimumSupplyPrice === 60 && /negative quantity/.test(none.result.eqAfter.reason));
  const p0 = equilibrium(M({ supplyIntercept: 120 })), q0 = equilibrium(M({ demandIntercept: 20 }));
  say('boundaries are not interior: a price of exactly $0 and a quantity of exactly 0 are reported as no valid equilibrium', p0.kind === 'noPositivePrice' && q0.kind === 'noTrade');
  const r1 = runMarket({ ...defaultsOf(MARKET_VARIABLES), price: 20 }), r2 = runMarket({ ...defaultsOf(MARKET_VARIABLES), price: 50 });
  say('movement along the curves: changing the price looked at changes quantities, not the equilibrium or the curves',
    r1.ok && r2.ok && json(r1.result.eqAfter) === json(r2.result.eqAfter) && json(r1.result.after) === json(r2.result.after) && r1.result.at.demanded !== r2.result.at.demanded);
  const sh = runMarket({ ...defaultsOf(MARKET_VARIABLES), demandShift: 20 });
  say('a shift of a curve: the intercept changes by the shift and the slope does not; the result says demand shifted', sh.ok && sh.result.after.demandIntercept === 140 && sh.result.after.demandSlope === 2 && sh.result.shifted.demand && !sh.result.shifted.supply
    && sh.result.change !== null && close(sh.result.change.price, 5) && close(sh.result.change.quantity, 10));
  const rnd = mulberry32(6103);
  let clear = true, sides = true, statics = true, domain = true, finite = true, n = 0;
  for (let i = 0; i < 600; i++) {
    const v: Values = { demandShift: Math.round(-100 + rnd() * 200), supplyShift: Math.round(-100 + rnd() * 200), price: Math.round(rnd() * 200) / 2, demandSlope: 0.25 + Math.floor(rnd() * 40) * 0.25, supplySlope: 0.25 + Math.floor(rnd() * 40) * 0.25 };
    const o = runMarket(v);
    if (!o.ok) { finite = false; continue; }
    const { after } = marketOf(v), e = o.result.eqAfter;
    if (!allFinite({ ...o.result, eqAfter: e.kind === 'interior' ? e : 0 })) finite = false;
    for (const side of ['demand', 'supply'] as const) for (const p of curvePoints(after, side, 100)) if (p.quantity < -1e-9 || p.price < 0 || p.price > 100) domain = false;
    if (o.result.at.demanded < 0 || o.result.at.supplied < 0) domain = false;
    if (e.kind !== 'interior') continue;
    n++;
    if (!close(quantityDemanded(after, e.price), quantitySupplied(after, e.price), 1e-9) || !close(quantityDemanded(after, e.price), e.quantity, 1e-9)) clear = false;
    if (e.price > 1 && atPrice(after, e.price - 1).shortage <= 0) sides = false;
    if (atPrice(after, e.price + 1).surplus <= 0 && quantityDemanded(after, e.price + 1) > 0) sides = false;
    const up = equilibrium({ ...after, demandIntercept: after.demandIntercept + 5 }), more = equilibrium({ ...after, supplyIntercept: after.supplyIntercept + 5 });
    if (up.kind === 'interior' && !(up.price > e.price && up.quantity > e.quantity)) statics = false;
    if (more.kind === 'interior' && !(more.price < e.price && more.quantity > e.quantity)) statics = false;
  }
  say(`600 seeded markets (seed 6103), ${n} with an interior equilibrium: quantity demanded equals quantity supplied there`, clear && n > 200);
  say('…below the equilibrium price there is a shortage and above it a surplus', sides);
  say('…more demand raises price and quantity; more supply lowers price and raises quantity', statics);
  say('…curves stay in the valid domain (quantity ≥ 0, 0 ≤ price ≤ 100) and every figure is finite', domain && finite);
  const bad = runMarket({ ...defaultsOf(MARKET_VARIABLES), demandSlope: 0 });
  say('a flat or rising demand slope (0) is refused: the model needs demand to fall with price', !bad.ok && !!bad.errors.demandSlope);
}

// ------------------------------------------------------------------
section('E  price elasticity and pricing');
{
  const X = (o: Partial<PricingInputs> = {}): PricingInputs => ({ price0: 4, quantity0: 1000, priceChange: 0.1, elasticity: -1.2, unitCost: 1.2, fixedCosts: 1500, fixedCostsModeled: false, ...o });
  const r = pricingEffect(X());
  // Independent route through logs: Q1 = 1000 × exp(−1.2 × ln 1.1) = 891.92…
  const q1 = 1000 * Math.exp(-1.2 * Math.log(1.1));
  say('defaults: +10% on $4.00 → $4.40 at elasticity −1.2 sells 891.93 coffees (1000 × 1.1^−1.2)', close(r.after.quantity, q1, 1e-12) && Math.abs(r.after.quantity - 891.93) < 0.005 && close(r.after.price, 4.4));
  say('…revenue $4,000.00 → $3,924.47 (falls) while contribution profit $2,800.00 → $2,854.16 (rises)',
    close(r.before.revenue, 4000) && Math.abs(r.after.revenue - 3924.47) < 0.005 && close(r.before.contribution, 2800) && Math.abs(r.after.contribution - 2854.16) < 0.005 && r.revenueChange < 0 && r.contributionChange > 0);
  say('…operating profit is not shown unless fixed costs are modeled; with them: $1,300.00 → $1,354.16',
    r.after.operatingProfit.state === 'nd' && (() => { const f = pricingEffect(X({ fixedCostsModeled: true })); return close(f.before.operatingProfit.value, 1300) && Math.abs((f.after.operatingProfit.value ?? 0) - 1354.16) < 0.005; })());
  const unit = pricingEffect(X({ elasticity: -1 }));
  say('elasticity exactly −1: revenue unchanged by the price change, and the rule says so', close(unit.after.revenue, unit.before.revenue, 1e-12) && unit.revenueRule === 'unchanged');
  const profitFalls = pricingEffect(X({ elasticity: -3 }));
  say('a higher price can lower profit too: at −3, +10% cuts contribution profit ($2,800 → $2,404)', profitFalls.contributionChange < 0 && Math.abs(profitFalls.after.contribution - 3.2 * 1000 * Math.exp(-3 * Math.log(1.1))) < 1e-9);
  const inel = pricingEffect(X({ elasticity: -0.5 }));
  say('inelastic demand (−0.5): a 10% rise raises revenue', inel.revenueChange > 0 && inel.revenueRule === 'rises');
  const zero = pricingEffect(X({ elasticity: 0 }));
  say('elasticity 0: quantity does not change at all, with a note that real demand is rarely like this', zero.after.quantity === 1000 && zero.quantityChange === 0 && zero.notices.some((n) => n.includes('elasticity of 0')));
  const below = pricingEffect(X({ unitCost: 5 }));
  say('a price below variable cost: contribution is negative and the screen says each unit loses money', below.after.contribution < 0 && below.notices.some((n) => n.includes('below the variable cost')));
  const halfOff = runPricing({ ...defaultsOf(PRICING_VARIABLES), priceChange: -0.5 }, false), free = runPricing({ ...defaultsOf(PRICING_VARIABLES), priceChange: -1 }, false);
  say('the price can fall by half ($2.00) but not to zero or below (refused: the model needs a positive price)', halfOff.ok && close(halfOff.result.after.price, 2) && !free.ok);
  const pos = runPricing({ ...defaultsOf(PRICING_VARIABLES), elasticity: 0.5 }, false);
  say('a positive elasticity is refused: the model assumes demand falls as price rises', !pos.ok && !!pos.errors.elasticity);
  const rnd = mulberry32(6104);
  let qc = true, point = true, rule = true, finite = true;
  for (let i = 0; i < 500; i++) {
    const x = X({ price0: 0.5 + rnd() * 49.5, quantity0: 1 + rnd() * 99999, priceChange: -0.5 + rnd() * 1.5, elasticity: -5 + rnd() * 5, unitCost: rnd() * 50, fixedCosts: rnd() * 1e5, fixedCostsModeled: rnd() < 0.5 });
    const e = pricingEffect(x);
    if (!close(e.quantityChange, Math.pow(1 + x.priceChange, x.elasticity) - 1, 1e-9)) qc = false;
    // Point elasticity by a central difference in logs: d ln Q / d ln P = E everywhere on the curve.
    const p = x.price0 * (1 + x.priceChange), hh = 1e-5;
    const el = (Math.log(e.curve.length ? demandAt(p * (1 + hh), x) : 0) - Math.log(demandAt(p * (1 - hh), x))) / (Math.log(1 + hh) - Math.log(1 - hh));
    if (Math.abs(el - x.elasticity) > 1e-6) point = false;
    if (x.priceChange > 0.001) {
      if (x.elasticity > -0.999 && !(e.revenueChange > 0)) rule = false;
      if (x.elasticity < -1.001 && !(e.revenueChange < 0)) rule = false;
    }
    if (!allFinite({ ...e, before: { ...e.before, operatingProfit: 0 }, after: { ...e.after, operatingProfit: 0 } }) || e.curve.length !== 61) finite = false;
  }
  say('500 seeded cases (seed 6104): the quantity change is (1 + price change)^E − 1', qc);
  say('…the point elasticity measured from the curve equals the assumed E everywhere (constant elasticity)', point);
  say('…a price rise raises revenue when E is between −1 and 0 and lowers it below −1', rule);
  say('…and every figure is finite, with 61 points on the chart’s curve', finite);

  // E-01: what a large price change does, said from the model (Phase 6C.2A.2).
  const FALSE_RULE = /percentage change in quantity is (larger|smaller) than the percentage change in price/;
  const words = (o: Partial<PricingInputs>) => { const res = pricingEffect(X(o)); const rd = readPricing(res); return { res, all: [rd.headline, ...rd.lines].join(' ') }; };
  const half = words({ priceChange: 0.5 });
  say('the case the old sentence got wrong: at −1.2, +50% sells 38.5% fewer, a smaller percentage than the price change, yet revenue falls',
    Math.abs(half.res.quantityChange + 0.3853) < 5e-5 && Math.abs(half.res.quantityChange) < 0.5 && half.res.revenueChange < 0);
  say('…so the reading no longer compares the two percentages', !FALSE_RULE.test(half.all), half.all);
  say('…it says elasticity describes a very small change, and shows the multipliers: price 1.500, quantity 0.615, revenue 0.922', /very small/.test(half.all) && /1\.500/.test(half.all) && /0\.615/.test(half.all) && /0\.922/.test(half.all), half.all);
  let shown = true, dirs = true, noFalse = true, seen = 0;
  for (const elasticity of [-3, -1.2, -1.05, -1, -0.95, -0.5, 0]) for (const priceChange of [-0.5, -0.2, -0.01, 0.01, 0.2, 0.5, 1]) {
    const { res, all } = words({ elasticity, priceChange }); seen++;
    const p = 1 + priceChange, q = Math.exp(elasticity * Math.log(p));
    if (FALSE_RULE.test(all)) noFalse = false;
    if (elasticity !== 0 && !(all.includes(p.toFixed(3)) && all.includes(q.toFixed(3)))) shown = false;
    const sign = elasticity === -1 ? 0 : Math.sign((1 + elasticity) * priceChange);
    const said = /revenue is the same at every price/.test(all) ? 0 : /revenue moves opposite to the price/.test(all) ? -Math.sign(priceChange) : /revenue moves with the price/.test(all) ? Math.sign(priceChange) : NaN;
    if (said !== sign || (sign !== 0 && Math.sign(res.revenueChange) !== sign)) dirs = false;
  }
  say(`price rises and cuts, elastic, unit and inelastic (${seen} cases): never the false comparison`, noFalse);
  say('…each shows the model’s own price and quantity multipliers', shown);
  say('…and the direction of revenue it states is the direction the model gives', dirs);
  say('a price cut with elastic demand raises revenue; with inelastic demand it lowers it', words({ priceChange: -0.2 }).res.revenueChange > 0 && words({ priceChange: -0.2, elasticity: -0.5 }).res.revenueChange < 0);
  const def = [PRICING_VARIABLES.find((v) => v.key === 'elasticity')!.help, ...experimentById('pricing').definitions].join(' ');
  say('the definition is point elasticity, told apart from the ratio over a larger change and from the midpoint measure', /very small change in price/.test(def) && /point elasticity/.test(def) && /midpoint/.test(def) && /not (used|the same)/.test(def), def);
}
function demandAt(price: number, x: PricingInputs) { return x.quantity0 * Math.pow(price / x.price0, x.elasticity); }

// ------------------------------------------------------------------
section('F  catalogue, saved choices and readings');
{
  say('four experiments: supply and demand and pricing under Microeconomics, rates and inflation under Macroeconomics',
    ECON_EXPERIMENTS.length === 4 && json(ECON_CATEGORIES.map((c) => c.id)) === json(['micro', 'macro'])
    && json(ECON_EXPERIMENTS.filter((e) => e.category === 'micro').map((e) => e.id)) === json(['market', 'pricing'])
    && json(ECON_EXPERIMENTS.filter((e) => e.category === 'macro').map((e) => e.id)) === json(['rates', 'inflation']));
  say('each experiment has one question, a method, assumptions and definitions', ECON_EXPERIMENTS.every((e) => e.question.endsWith('?') && e.method.length > 0 && e.assumptions.length >= 4 && e.definitions.length >= 3));
  say('stored choices: anything but an object falls back to the defaults', reviveEconPrefs(null) === null && reviveEconPrefs([]) === null && reviveEconPrefs('x') === null);
  const rv = reviveEconPrefs({ active: 'rates', fixedCostsModeled: true, values: { rates: { shockBp: 75, floatingShare: 1.5, totalDebtMillions: '600', passThrough: NaN, extra: 3 }, inflation: { years: 7.5, inflation: 0.05 }, unknown: { a: 1 } } })!;
  say('…keeps valid values, drops out-of-bounds, non-numeric, non-finite and unknown ones (never coerced to a bound)',
    json(rv.values.rates) === json({ shockBp: 75 }) && json(rv.values.inflation) === json({ inflation: 0.05 }) && !('unknown' in rv.values) && rv.active === 'rates' && rv.fixedCostsModeled === true);
  say('…an unknown experiment id opens the default; a toggle counts only when stored as true', reviveEconPrefs({ active: 'dsge' })!.active === DEFAULT_ECON_PREFS.active && reviveEconPrefs({ fixedCostsModeled: 'yes' })!.fixedCostsModeled === false);
  const saved: EconPrefs = { active: 'pricing', values: { pricing: { elasticity: -0.8 } }, fixedCostsModeled: true };
  const back = reviveEconPrefs(JSON.parse(JSON.stringify(saved)))!;
  say('…a saved state survives a round trip through JSON, and missing values are filled from the defaults', json(back) === json(saved) && valuesOf(back, 'pricing').elasticity === -0.8 && valuesOf(back, 'pricing').price0 === 4);
  const d = (id: Parameters<typeof experimentById>[0]) => defaultsOf(experimentById(id).variables);
  const rr = runRates(d('rates')), ri = runInflation(d('inflation')), rm = runMarket({ ...d('market'), demandShift: 20 }), rp = runPricing(d('pricing'), false);
  say('readings at the defaults state the figures: +$1.50 million; $11,014 in today’s purchasing power; equilibrium $35 → $40; revenue falls, contribution rises',
    rr.ok && readRates(rr.result).headline.includes('adds $1.50 million a year') && ri.ok && readInflation(ri.result).headline.includes('worth $11,014 in today’s purchasing power')
    && rm.ok && readMarket(rm.result).headline.includes('from $35.00 and 50 units to $40.00 and 60 units') && rp.ok && readPricing(rp.result).headline.includes('revenue falls by $75.53') && readPricing(rp.result).headline.includes('contribution profit rises by $54.16'));
  say('readings distinguish the benchmark from the borrowing rate, movement from shifts, and contribution profit from net income',
    rr.ok && readRates(rr.result).lines.some((l) => l.includes('The benchmark is not the rate the company pays')) && rm.ok && readMarket(rm.result).lines.some((l) => l.includes('moves along the curves; it does not shift them'))
    && rp.ok && readPricing(rp.result).lines.some((l) => l.includes('not net income')));
  const rnd = mulberry32(6105);
  const texts: string[] = [];
  const pick = (vars: typeof RATE_VARIABLES): Values => Object.fromEntries(vars.map((v) => { const x = v.min + rnd() * (v.max - v.min); return [v.key, v.integer ? Math.round(x) : x]; }));
  for (let i = 0; i < 200; i++) {
    const a = runRates(pick(RATE_VARIABLES)), b = runInflation(pick(INFLATION_VARIABLES)), c = runMarket(pick(MARKET_VARIABLES)), e = runPricing(pick(PRICING_VARIABLES), rnd() < 0.5);
    for (const rd of [a.ok && readRates(a.result), b.ok && readInflation(b.result), c.ok && readMarket(c.result), e.ok && readPricing(e.result)]) if (rd) texts.push(rd.headline, ...rd.lines);
    for (const o of [a, b, c, e]) if (o.ok) texts.push(...((o.result as { notices?: string[] }).notices ?? []));
  }
  ECON_EXPERIMENTS.forEach((e) => texts.push(e.question, ...e.method, ...e.assumptions, ...e.definitions, ...e.variables.map((v) => v.help)));
  const banned = texts.filter((t) => ECON_BANNED.test(t));
  say(`no reading, note, help or method text (${texts.length} texts over 200 seeded cases) judges, advises or predicts`, banned.length === 0, banned.slice(0, 2).join(' | '));
  say('no text shows a non-number (NaN, Infinity, undefined)', !texts.some((t) => /NaN|Infinity|undefined/.test(t)));
  say('assumptions are called assumptions, not forecasts or estimates: inflation, elasticity and rates say so',
    experimentById('inflation').variables[0].help.includes('not measured inflation and not a forecast') && experimentById('pricing').variables[1].help.includes('An assumption, not an estimate')
    && experimentById('rates').variables.find((v) => v.key === 'benchmarkRate')!.help.includes('not a current market rate'));
  const files = readdirSync('src/lib/economics').map((f) => readFileSync(`src/lib/economics/${f}`, 'utf8')).join('\n');
  const imports = [...files.matchAll(/from '([^']+)'/g)].map((m) => m[1]).filter((p) => !p.startsWith('./'));
  // Phase 6B adds the scenario adapters: the deal engine (reused, not copied), the shared date helpers and the financial-sector type.
  say('the engine is independent: no React, storage or network; only the retirement helpers and, for the 6B adapters, the deal engine, dates and the sector type',
    json([...new Set(imports)].sort()) === json(['../dates', '../financialSector', '../mna', '../retirement']) && !/localStorage|fetch\(|XMLHttpRequest|react/.test(files));
}

// ------------------------------------------------------------------
section('G  rendered module');
{
  const html = (p: EconPrefs) => renderToStaticMarkup(createElement(Economics, { prefs: p, onPrefs: () => {} }));
  const m = html(DEFAULT_ECON_PREFS);
  say('the module opens on Microeconomics, supply and demand, under a two-tab category bar', /id="ec-tab-micro"[^>]*aria-selected="true"/.test(m) && (m.match(/role="tab"/g) ?? []).length === 2 && m.includes('data-experiment="market"') && m.includes('id="ec-exp-title">Supply and demand<'));
  say('…every assumption (3 shown, 2 behind “More assumptions (2)”) has a slider announcing its value and a typed field (“exact value”)', (m.match(/type="range"/g) ?? []).length === 5 && (m.match(/aria-valuetext=/g) ?? []).length === 5 && (m.match(/, exact value"/g) ?? []).length === 5 && m.includes('More assumptions (2)'));
  say('…the chart is labelled for screen readers, and the method, assumptions and definitions are closed disclosures',
    /role="img" aria-label="Supply and demand, price against quantity\. Equilibrium at \$35\.00 and 50 units\./.test(m) && (m.match(/<details class="ec-more">/g) ?? []).length === 4 && !m.includes('<details open'));
  const each = (['rates', 'inflation', 'pricing'] as const).map((id) => html({ ...DEFAULT_ECON_PREFS, active: id }));
  say('rates, inflation and pricing render with their charts and figures; rates opens under Macroeconomics',
    /id="ec-tab-macro"[^>]*aria-selected="true"/.test(each[0]) && each[0].includes('id="ec-chart-rates"') && each[1].includes('id="ec-chart-inflation"') && each[2].includes('id="ec-chart-pricing"')
    && each.every((x) => x.includes('class="ec-figures"') && x.includes('class="ec-reading"')));
  say('the rates figures at the defaults: $54.50 million → $56.00 million, +$1.50 million, $60,000 per basis point', each[0].includes('$54.50 million') && each[0].includes('+$1.50 million') && each[0].includes('$60,000 per basis point'));
  const noEq = html({ ...DEFAULT_ECON_PREFS, values: { market: { demandShift: -100, supplyShift: 100 } } });
  say('no valid equilibrium renders as “None” with the reason, and no equilibrium marker', noEq.includes('No valid equilibrium') && noEq.includes('no equilibrium at a positive price') && !noEq.includes('data-marker="eqAfter"'));
  const pr = html({ ...DEFAULT_ECON_PREFS, active: 'pricing', fixedCostsModeled: true });
  say('pricing with fixed costs shows operating profit; without, “Not modeled”', pr.includes('$1,300.00 → $1,354.16') && each[2].includes('Not modeled → Not modeled'));
}

// ------------------------------------------------------------------
// Phase 6B: the Vantage and M&A rate scenarios. Hand figures are worked out
// in the comments; the engine is reached only through the adapters.
// ------------------------------------------------------------------
const deepFreeze = <T,>(x: T): T => { if (x && typeof x === 'object') { Object.values(x as object).forEach(deepFreeze); Object.freeze(x); } return x; };
const company = (o: Partial<CompanyRateBaseline> = {}): CompanyRateBaseline => ({
  companyKey: 'ticker:TEST', companyName: 'Test Co', group: null,
  debt: { inVantage: 600, filed: { value: 600, asOf: '2026-09-30' } },
  interestExpense: { inVantage: 30, filed: { value: 30, asOf: '2026-09-30' } },
  netIncome: { inVantage: 100, filed: { value: 100, asOf: '2026-09-30' } }, ...o,
});
const assume = (o: Partial<CompanyRateAssumptions> = {}): CompanyRateAssumptions => ({ ...DEFAULT_COMPANY_RATE_ASSUMPTIONS, companyKey: 'ticker:TEST', ...o });
const ready = <R,>(o: ScenarioOutcome<R>): R | null => (o.state === 'ready' ? o.result : null);

section('H  Vantage interest rate exposure (Phase 6B)');
{
  // 600 of debt, 40% floating = 240; +250 bp with 50% pass-through moves the rate 1.25 points; 240 × 0.0125 = 3.0. Per bp: 240 × 0.5 / 10,000 = 0.012.
  const r = ready(companyRateScenario(company(), assume({ shockBp: 250, floatingShare: 0.4, passThrough: 0.5 })));
  say('hand benchmark: 600 debt, 40% floating, +250 bp, 50% pass-through → +3.0 a year, 0.012 per bp, 240 floating / 360 fixed',
    !!r && close(r.exposure.interestChange, 3) && close(r.exposure.perBasisPoint, 0.012) && close(r.exposure.floatingDebt, 240) && close(r.exposure.fixedDebt, 360) && close(r.exposure.borrowingRateChange, 0.0125));
  say('…interest expense 30 → 33.0, labelled reported for the period to 2026-09-30; debt reported at 2026-09-30',
    !!r && r.interest.baseline.kind === 'reported' && close(r.interest.scenario, 33) && r.debt.source === 'reported' && r.debt.asOf === '2026-09-30');
  // −100 bp, 100% floating, full pass-through on 50: 50 × −0.01 = −0.5.
  const neg = ready(companyRateScenario(company({ debt: { inVantage: 50, filed: null } }), assume({ shockBp: -100, floatingShare: 1, passThrough: 1 })));
  say('negative shock: 50 debt, all floating, −100 bp, full pass-through → −0.5 (a saving), debt “entered”', !!neg && close(neg.exposure.interestChange, -0.5) && neg.debt.source === 'entered');
  const zero = ready(companyRateScenario(company(), assume({ shockBp: 0, floatingShare: 0.7, passThrough: 1 })));
  say('zero shock: no change, scenario interest equals the baseline', !!zero && zero.exposure.interestChange === 0 && zero.interest.scenario === 30);
  const none = ready(companyRateScenario(company(), assume({ shockBp: 300, floatingShare: 0, passThrough: 1 })));
  say('0% floating: no change, all 600 fixed, and a notice says fixed debt reprices only when refinanced', !!none && none.exposure.interestChange === 0 && none.exposure.fixedDebt === 600 && none.notices.some((n) => n.includes('refinanced')));
  const all = ready(companyRateScenario(company(), assume({ shockBp: 300, floatingShare: 1, passThrough: 1 })));
  say('100% floating: 600 × 3.00 points = +18.0', !!all && close(all.exposure.interestChange, 18) && all.exposure.fixedDebt === 0);
  // 25% pass-through of +200 bp = 0.5 points on 600 × 0.5 = 300 → 1.5.
  const part = ready(companyRateScenario(company(), assume({ shockBp: 200, floatingShare: 0.5, passThrough: 0.25 })));
  const noPass = ready(companyRateScenario(company(), assume({ shockBp: 200, floatingShare: 0.5, passThrough: 0 })));
  say('partial pass-through: 25% of +200 bp on 300 floating → +1.5; 0% pass-through → 0 with a notice', !!part && close(part.exposure.interestChange, 1.5) && !!noPass && noPass.exposure.interestChange === 0 && noPass.notices.some((n) => n.includes('pass-through')));

  const blank = companyRateScenario(company(), assume({ shockBp: 100 }));
  say('exposure is never inferred: with no floating share or pass-through entered, nothing is calculated and both are asked for',
    blank.state === 'needsInput' && blank.missing.length === 2 && blank.missing[0].includes('floating') && blank.missing[1].includes('pass-through'));
  say('…the defaults and a revived empty store leave both empty, for any company, debt size or sector',
    DEFAULT_COMPANY_RATE_ASSUMPTIONS.floatingShare === null && DEFAULT_COMPANY_RATE_ASSUMPTIONS.passThrough === null
    && reviveCompanyRateAssumptions({}).floatingShare === null && reviveCompanyRateAssumptions(null).passThrough === null
    && [company({ companyName: 'Floating Rate Holdings' }), company({ debt: { inVantage: 1e6, filed: null } })].every((b) => companyRateScenario(b, assume()).state === 'needsInput'));

  const withheld = company({ debt: { inVantage: null, filed: { withheld: 'last reported 2023-09-30' } } });
  const w = companyRateScenario(withheld, assume({ floatingShare: 0.5, passThrough: 1 }));
  say('missing debt: asks for a hypothetical balance and gives the filing’s reason', w.state === 'needsInput' && w.missing.some((m) => m.includes('hypothetical debt') && m.includes('2023-09-30')));
  const frozen = deepFreeze(company({ debt: { inVantage: null, filed: { withheld: 'last reported 2023-09-30' } } }));
  const hyp = ready(companyRateScenario(frozen, deepFreeze(assume({ floatingShare: 0.5, passThrough: 1, hypotheticalDebt: 80 }))));
  say('…with a hypothetical 80: +0.4, labelled hypothetical, listed as your assumption, and the company’s data still null',
    !!hyp && close(hyp.exposure.interestChange, 0.4) && hyp.debt.source === 'hypothetical' && hyp.debt.asOf === null && frozen.debt.inVantage === null);
  const hypOut = companyRateScenario(company(), assume({ floatingShare: 0.5, passThrough: 1, useHypotheticalDebt: true, hypotheticalDebt: 10 }));
  say('choosing a hypothetical balance over reported debt: uses it, and the report lists it as assumed, not reported',
    hypOut.state === 'ready' && hypOut.result.debt.value === 10 && hypOut.report.supplied.some((e) => e.key === 'debt' && e.provenance === 'assumed') && !hypOut.report.constant.some((e) => e.key === 'debt'));
  const noInt = ready(companyRateScenario(company({ interestExpense: { inVantage: null, filed: { withheld: 'last reported 2023-09-30, 1119 days behind' } } }), assume({ floatingShare: 0.5, passThrough: 1 })));
  say('missing interest expense: the change is still calculated, the baseline is “missing” with the reason, and no scenario interest is invented',
    !!noInt && close(noInt.exposure.interestChange, 3) && noInt.interest.baseline.kind === 'missing' && noInt.interest.baseline.reason.includes('1119 days') && noInt.interest.scenario === null);
  const edited = ready(companyRateScenario(company({ debt: { inVantage: 601, filed: { value: 600, asOf: '2026-09-30' } } }), assume({ floatingShare: 0.5, passThrough: 1 })));
  say('a figure changed in Vantage is “entered”, not reported, even when the filing is loaded', !!edited && edited.debt.source === 'entered' && edited.debt.asOf === null);

  const noTax = ready(companyRateScenario(company(), assume({ floatingShare: 0.5, passThrough: 1 })));
  // +100 bp on 300 floating = 3.0; after 25% tax, net income falls 2.25: 100 → 97.75.
  const tax = ready(companyRateScenario(company(), assume({ floatingShare: 0.5, passThrough: 1, taxRate: 0.25 })));
  const stale = ready(companyRateScenario(company({ netIncome: { inVantage: 100, filed: { value: 100, asOf: '2026-03-31' } } }), assume({ floatingShare: 0.5, passThrough: 1, taxRate: 0.25 })));
  say('earnings: no tax rate → not shown; 25% → 100 → 97.75 (−3.0 × 0.75); net income 183 days from the debt date → not shown',
    noTax?.earnings.state === 'notShown' && tax?.earnings.state === 'shown' && close(tax.earnings.change, -2.25) && close(tax.earnings.scenario, 97.75)
    && stale?.earnings.state === 'notShown' && stale.earnings.reason.includes('183 days'));
  say('a bank, an insurer and a broker-dealer: not applied, with the reason',
    (['bank', 'insurer', 'broker'] as const).every((g) => { const o = companyRateScenario(company({ group: g }), assume({ floatingShare: 0.5, passThrough: 1 })); return o.state === 'unavailable' && o.reason.includes('interest expense'); }));

  // Units: the same company in thousands instead of millions (every money figure × 1000) gives every money output × 1000 and the same rates.
  const k = (b: CompanyRateBaseline): CompanyRateBaseline => {
    const f = (x: { inVantage: number | null; filed: FiledFigure }) => ({ inVantage: x.inVantage === null ? null : x.inVantage * 1000, filed: x.filed && 'value' in x.filed ? { ...x.filed, value: x.filed.value * 1000 } : x.filed });
    return { ...b, debt: f(b.debt), interestExpense: f(b.interestExpense), netIncome: f(b.netIncome) };
  };
  const u1 = ready(companyRateScenario(company(), assume({ floatingShare: 0.4, passThrough: 0.5, shockBp: 250, taxRate: 0.2 })));
  const u2 = ready(companyRateScenario(k(company()), assume({ floatingShare: 0.4, passThrough: 0.5, shockBp: 250, taxRate: 0.2 })));
  say('unit consistency: every money figure × 1000 scales every money output × 1000; the rate change and sources are identical',
    !!u1 && !!u2 && close(u2.exposure.interestChange, u1.exposure.interestChange * 1000) && close(u2.exposure.perBasisPoint, u1.exposure.perBasisPoint * 1000)
    && close(u2.interest.scenario, (u1.interest.scenario as number) * 1000) && u2.earnings.state === 'shown' && u1.earnings.state === 'shown' && close(u2.earnings.change, u1.earnings.change * 1000)
    && u1.exposure.borrowingRateChange === u2.exposure.borrowingRateChange && u1.debt.source === u2.debt.source);

  const b0 = company(), a0 = assume({ floatingShare: 0.4, passThrough: 0.5, taxRate: 0.3 });
  const before = json([b0, a0]);
  let threw = false; try { companyRateScenario(deepFreeze(b0), deepFreeze(a0)); } catch { threw = true; }
  say('no baseline mutation: a deep-frozen company and frozen assumptions run without error and are unchanged', !threw && json([b0, a0]) === before);

  // Company isolation: assumptions entered for AAA do not reach BBB.
  const forA: CompanyRateAssumptions = { ...DEFAULT_COMPANY_RATE_ASSUMPTIONS, companyKey: 'ticker:AAA', floatingShare: 0.9, passThrough: 1, hypotheticalDebt: 5, useHypotheticalDebt: true, taxRate: 0.21 };
  const onB = companyRateScenario(company({ companyKey: 'ticker:BBB' }), forA);
  const fresh = assumptionsFor(forA, 'ticker:BBB');
  say('company isolation: AAA’s 90% floating, pass-through, hypothetical debt and tax are not applied to BBB, which starts empty',
    onB.state === 'needsInput' && fresh.companyKey === 'ticker:BBB' && fresh.floatingShare === null && fresh.passThrough === null && fresh.hypotheticalDebt === null && fresh.taxRate === null && !fresh.useHypotheticalDebt
    && assumptionsFor(forA, 'ticker:AAA') === forA && companyKeyOf('aapl') === 'ticker:AAPL' && companyKeyOf(null) === 'vantage:manual' && companyKeyOf('') === 'vantage:manual');

  const rnd = mulberry32(6201);
  let lin = true, signOk = true, bounded = true;
  for (let i = 0; i < 500; i++) {
    const debt = rnd() * 5000, fs = rnd(), pt = rnd(), bp = Math.round(rnd() * 1000) - 500;
    const o = ready(companyRateScenario(company({ debt: { inVantage: debt, filed: null } }), assume({ shockBp: bp, floatingShare: fs, passThrough: pt })));
    if (!o) { lin = false; continue; }
    // Independent route: the change per basis point times the number of basis points.
    if (!close(o.exposure.interestChange, debt * fs * pt * bp / 10000, 1e-9)) lin = false;
    if (Math.sign(o.exposure.interestChange) !== (debt * fs * pt === 0 ? 0 : Math.sign(bp))) signOk = false;
    if (Math.abs(o.exposure.interestChange) > debt * Math.abs(bp) / 10000 + 1e-9) bounded = false;
  }
  say('500 seeded cases (seed 6201): change = debt × floating share × pass-through × bp ÷ 10,000; sign follows the shock; never more than all debt repricing fully', lin && signOk && bounded);

  const rep = companyRateScenario(company(), assume({ floatingShare: 0.4, passThrough: 0.5, taxRate: 0.25 }));
  say('the report states what changed, what was held (including WACC, DCF and share price), your assumptions, what was calculated and four things it cannot establish',
    rep.state === 'ready' && rep.report.module === 'vantage' && rep.report.changed.length === 2 && rep.report.constant.some((e) => e.key === 'valuation')
    && rep.report.supplied.map((e) => e.key).join() === 'shockBp,floatingShare,passThrough,taxRate' && rep.report.supplied.every((e) => e.provenance === 'assumed')
    && rep.report.calculated.every((e) => e.provenance === 'calculated') && rep.report.cannot.length === 4 && rep.report.cannot[0].includes('Test Co'));
  say('invalid assumptions are asked for again, never clamped: 150% floating, −10% pass-through, 900 bp, 75% tax',
    [assume({ floatingShare: 1.5, passThrough: 1 }), assume({ floatingShare: 0.5, passThrough: -0.1 }), assume({ shockBp: 900, floatingShare: 0.5, passThrough: 1 }), assume({ floatingShare: 0.5, passThrough: 1, taxRate: 0.75 }), assume({ floatingShare: NaN as unknown as number, passThrough: 1 })]
      .every((x) => companyRateScenario(company(), x).state === 'needsInput'));
}

section('I  M&A financing rate sensitivity (Phase 6B)');
{
  const base = (): DealInputs => ({ acquirer: { ...DEFAULT_MNA.acquirer.company }, target: { ...DEFAULT_MNA.target.company }, deal: { ...DEFAULT_MNA.deal } });
  // Default deal: offer 25 × 0.5 shares = 12.5; debt 20% = 2.5 at 6% → 0.15; cash 30% = 3.75 at 2% → 0.075; stock 50% = 6.25 ÷ 50 = 0.125 new shares.
  // Pro-forma NI = 5 + 1 − 0.225 × 0.75 = 5.83125; shares 1.125; EPS 5.18333; accretion 3.667%.
  // +100 bp fully passed to debt: 2.5 × 7% = 0.175 → NI 5.8125 → EPS 5.16667 → 3.333%. EPS change = −0.025 × 0.75 ÷ 1.125 = −0.016667.
  const o = dealRateScenario(base(), DEFAULT_DEAL_RATE_ASSUMPTIONS);
  const r = ready(o);
  say('hand benchmark (default deal, +100 bp, full pass-through to debt, cash held): debt rate 6% → 7%, financing cost 0.225 → 0.250',
    !!r && close(r.scenarioDeal.debtRate, 0.07) && r.scenarioDeal.cashRate === 0.02 && close(r.financingCost.baseline, 0.225) && close(r.financingCost.scenario, 0.25));
  say('…EPS 5.18333 → 5.16667, accretion +3.667% → +3.333%, −0.333 points',
    !!r && close(r.baseline.proFormaEps, 5.83125 / 1.125) && close(r.scenario.proFormaEps, 5.8125 / 1.125) && close(r.baseline.accretion, 5.83125 / 1.125 / 5 - 1) && close(r.accretionChange, (5.8125 - 5.83125) / 1.125 / 5));
  say('reconciliation: 2.5 × 1 point = +0.025 interest; × (1 − 25%) = −0.01875 earnings; ÷ 1.125 shares = −0.016667 EPS, equal to the engine’s own difference',
    !!r && close(r.reconciliation.debtInterestChange, 0.025) && r.reconciliation.cashReturnChange === 0 && close(r.reconciliation.afterTaxEarningsChange, -0.01875)
    && close(r.reconciliation.epsChange, -0.01875 / 1.125) && close(r.reconciliation.engineEpsChange, r.reconciliation.epsChange, 1e-9));
  const zero = ready(dealRateScenario(base(), { ...DEFAULT_DEAL_RATE_ASSUMPTIONS, shockBp: 0 }));
  say('zero shock: the scenario equals the original run exactly (identical outputs when no change is applied)', !!zero && json(zero.scenario) === json(runMna(DEFAULT_MNA.acquirer.company, DEFAULT_MNA.target.company, DEFAULT_MNA.deal)) && json(zero.baseline) === json(zero.scenario));
  // −200 bp, 50% to debt and 100% to cash: debt rate 6% → 5%, cash 2% → 0%. Interest −0.025, interest given up on cash −0.075 → cost −0.1, earnings +0.075.
  const cut = ready(dealRateScenario(base(), { shockBp: -200, passThrough: 0.5, cashPassThrough: 1 }));
  say('negative shock with partial pass-through to debt and full to cash: −0.025 and −0.075, earnings +0.075, EPS +0.0667',
    !!cut && close(cut.scenarioDeal.debtRate, 0.05) && close(cut.scenarioDeal.cashRate, 0) && close(cut.reconciliation.debtInterestChange, -0.025) && close(cut.reconciliation.cashReturnChange, -0.075)
    && close(cut.reconciliation.afterTaxEarningsChange, 0.075) && close(cut.reconciliation.engineEpsChange, 0.075 / 1.125, 1e-9));
  const below = dealRateScenario(base(), { shockBp: -500, passThrough: 1, cashPassThrough: 1 });
  say('a rate pushed below zero is not modeled and says why (no negative borrowing rate)', below.state === 'unavailable' && below.reason.includes('below zero'));
  const noDebt = base(); noDebt.deal = { ...noDebt.deal, pctDebt: 0, pctCash: 0.5 };
  const nd = ready(dealRateScenario(noDebt, DEFAULT_DEAL_RATE_ASSUMPTIONS));
  say('zero debt: no change in EPS or accretion, and a notice says the rate does not reach this deal', !!nd && nd.reconciliation.engineEpsChange === 0 && nd.accretionChange === 0 && nd.notices.some((n) => n.includes('no new debt')));
  const loss = base(); loss.acquirer = { ...loss.acquirer, netIncome: -1 };
  const ls = ready(dealRateScenario(loss, DEFAULT_DEAL_RATE_ASSUMPTIONS));
  say('non-positive acquirer EPS: EPS still changes by the reconciled amount, but accretion is not defined in either run and its change is null',
    !!ls && ls.baseline.accretion === null && ls.scenario.accretion === null && ls.accretionChange === null && close(ls.reconciliation.engineEpsChange, ls.reconciliation.epsChange, 1e-9));
  const bad = base(); bad.deal = { ...bad.deal, pctStock: 0.6 };
  const bd = dealRateScenario(bad, DEFAULT_DEAL_RATE_ASSUMPTIONS);
  const missing = dealRateScenario(base(), { shockBp: 100, passThrough: NaN, cashPassThrough: 2 });
  say('a mix that does not sum to 100% is “unavailable” with the engine’s own reason; invalid pass-through values are asked for, not clamped',
    bd.state === 'unavailable' && bd.reason.length > 40 && missing.state === 'needsInput' && missing.missing.length === 2);

  const d0 = base(), a0 = { ...DEFAULT_DEAL_RATE_ASSUMPTIONS };
  const before = json([d0, a0]);
  let threw = false; try { dealRateScenario(deepFreeze(d0), deepFreeze(a0)); } catch { threw = true; }
  say('the original deal is never modified: a deep-frozen deal runs without error and is unchanged; offer, mix, synergies and tax are held in the scenario deal',
    !threw && json([d0, a0]) === before && !!r && (['offerPricePerShare', 'pctStock', 'pctCash', 'pctDebt', 'taxRate', 'synergies'] as const).every((k) => r.scenarioDeal[k] === DEFAULT_MNA.deal[k]));

  const rnd = mulberry32(6202);
  let rec = true, n = 0;
  for (let i = 0; i < 500; i++) {
    const s = rnd() * 0.6, c = rnd() * (1 - s);
    const d: DealInputs = {
      acquirer: { netIncome: rnd() * 20 - 2, sharesOutstanding: 0.1 + rnd() * 5, sharePrice: 5 + rnd() * 200 },
      target: { netIncome: rnd() * 5 - 1, sharesOutstanding: 0.05 + rnd() * 2, sharePrice: 5 + rnd() * 100 },
      deal: { offerPricePerShare: 5 + rnd() * 150, pctStock: s, pctCash: c, pctDebt: 1 - s - c, debtRate: 0.05 + rnd() * 0.07, cashRate: 0.05 + rnd() * 0.03, taxRate: rnd() * 0.4, synergies: rnd() * 2 },
    };
    const x = ready(dealRateScenario(d, { shockBp: Math.round(rnd() * 1000) - 500, passThrough: rnd(), cashPassThrough: rnd() }));
    if (!x) continue;
    n++;
    // Independent route: the hand reconciliation equals the difference between the two engine runs.
    const hand = -(x.baseline.debtConsideration * x.debtRateChange + x.baseline.cashConsideration * x.cashRateChange) * (1 - d.deal.taxRate) / x.baseline.proFormaShares;
    if (!close(x.reconciliation.engineEpsChange, hand, 1e-9) || x.scenario.proFormaShares !== x.baseline.proFormaShares || x.scenario.offerValue !== x.baseline.offerValue) rec = false;
  }
  say(`500 seeded deals (seed 6202), ${n} evaluable: the EPS change always reconciles to the financing-cost change; shares and offer value never move`, rec && n > 300);

  say('the report holds the offer, mix, synergies and tax constant, and says accretion is not value creation',
    o.state === 'ready' && ['offer', 'mix', 'synergies', 'tax'].every((k) => o.report.constant.some((e) => e.key.toLowerCase().includes(k)))
    && o.report.cannot.some((t) => /value/i.test(t)) && o.report.module === 'mna');
  const flip = base(); flip.deal = { ...flip.deal, offerPricePerShare: 33, pctStock: 0.2, pctCash: 0.1, pctDebt: 0.7 };
  const fl = ready(dealRateScenario(flip, { shockBp: 500, passThrough: 1, cashPassThrough: 0 }));
  say('when the rate change turns accretion into dilution, the notice calls it EPS arithmetic, not a change in value',
    !!fl && fl.baseline.accretion !== null && fl.scenario.accretion !== null && fl.baseline.accretion > 0 && fl.scenario.accretion < 0 && fl.notices.some((t) => t.includes('not in the deal’s value')));
}

section('J  shared scenario architecture and stored assumptions (Phase 6B)');
{
  say('two modules implemented (Vantage, M&A); Accounting Lab, MonteVue, Ledger and Screener are named for later, not wired',
    json(IMPLEMENTED_SCENARIO_MODULES) === json(['vantage', 'mna']) && !/economics\/(companyRates|dealRates|scenario)|CompanyRateExperiment|DealRateExperiment/.test(
      ['AccountingLab', 'MonteVue', 'Ledger', 'Screener'].map((m) => { try { return readFileSync(`src/modules/${m}.tsx`, 'utf8'); } catch { return ''; } }).join('')));
  say('no global shock: neither adapter reads the Playground’s stored choices, and App passes each module only its own assumptions',
    !/economics\.playground|EconPrefs/.test(readFileSync('src/lib/economics/companyRates.ts', 'utf8') + readFileSync('src/lib/economics/dealRates.ts', 'utf8'))
    && /rateAssumptions=\{econScenarios\.vantage\}/.test(readFileSync('src/App.tsx', 'utf8')) && /rateAssumptions=\{econScenarios\.mna\}/.test(readFileSync('src/App.tsx', 'utf8')));
  const good = { vantage: { companyKey: 'ticker:MSFT', shockBp: -75, floatingShare: 0.2, passThrough: 0.8, useHypotheticalDebt: true, hypotheticalDebt: 12.5, taxRate: 0.21 }, mna: { shockBp: 150, passThrough: 0.5, cashPassThrough: 0.25 } };
  say('stored assumptions round-trip exactly', json(reviveEconScenarioPrefs(JSON.parse(json(good)))) === json(good));
  const junk = reviveEconScenarioPrefs({ vantage: { companyKey: 7, shockBp: 9999, floatingShare: 2, passThrough: '1', useHypotheticalDebt: 'yes', hypotheticalDebt: -4, taxRate: 0.9 }, mna: { shockBp: NaN, passThrough: -1, cashPassThrough: 3 } });
  say('corrupt stored values are dropped (empty or default), never clamped; a non-object store is rejected',
    !!junk && json(junk.vantage) === json(DEFAULT_COMPANY_RATE_ASSUMPTIONS) && json(junk.mna) === json(DEFAULT_DEAL_RATE_ASSUMPTIONS)
    && reviveEconScenarioPrefs('x') === null && reviveEconScenarioPrefs([1]) === null && STORAGE_KEYS.econScenarios === 'spire:economics.scenarios');
  const app = readFileSync('src/App.tsx', 'utf8');
  say('Clear all data resets them; a unit change converts the hypothetical debt like the company figures', /resetEconScenarios\(\)/.test(app) && /hypotheticalDebt: convertUnits\(hd, from, to\)/.test(app));
  say('Vantage clears the rate assumptions when another company loads (and they are keyed to the company regardless)',
    /onRateAssumptions\(DEFAULT_COMPANY_RATE_ASSUMPTIONS\)/.test(readFileSync('src/modules/Vantage.tsx', 'utf8')));
  say('the scenario adapters write nothing: no storage, network or setter; Vantage’s panel only fetches the filing to label provenance',
    !/localStorage|fetch\(|set[A-Z]\w*\(/.test(readFileSync('src/lib/economics/companyRates.ts', 'utf8') + readFileSync('src/lib/economics/dealRates.ts', 'utf8'))
    && !/onInput|onDcf|onLbo|onState/.test(readFileSync('src/components/economics/CompanyRateExperiment.tsx', 'utf8') + readFileSync('src/components/economics/DealRateExperiment.tsx', 'utf8')));
}

section('K  rendered integrations (Phase 6B)');
{
  const vHtml = renderToStaticMarkup(createElement(HealthTab, { input: SAMPLE_INPUT, rateExperiment: createElement(CompanyRateExperiment, { input: SAMPLE_INPUT, ticker: null, group: null, assumptions: DEFAULT_COMPANY_RATE_ASSUMPTIONS, onAssumptions: () => {} }) }));
  const vNone = renderToStaticMarkup(createElement(HealthTab, { input: SAMPLE_INPUT }));
  say('Vantage: the experiment is one closed disclosure inside the Leverage card; nothing of it renders until opened',
    (vHtml.match(/>Interest rate experiment<\/button>/g) ?? []).length === 1 && /aria-expanded="false"/.test(vHtml) && !vHtml.includes('data-experiment="vantage-rates"')
    && vHtml.replace(/<button[^>]*lx-trigger[\s\S]*?Interest rate experiment[\s\S]*?<\/button>/, '').length > 0 && vNone.length < vHtml.length);
  const vOpen = renderToStaticMarkup(createElement(CompanyRatePanel, { input: SAMPLE_INPUT, ticker: null, group: null, assumptions: DEFAULT_COMPANY_RATE_ASSUMPTIONS, onAssumptions: () => {} }));
  say('…opened with no exposure entered: “Not calculated yet”, both required fields empty, no dollar result', vOpen.includes('Not calculated yet') && (vOpen.match(/· required/g) ?? []).length === 2 && !/a year</.test(vOpen));
  const vReady = renderToStaticMarkup(createElement(CompanyRatePanel, { input: { ...SAMPLE_INPUT, totalDebt: 600, interestExpense: 30 }, ticker: null, group: null, assumptions: { ...DEFAULT_COMPANY_RATE_ASSUMPTIONS, companyKey: 'vantage:manual', shockBp: 250, floatingShare: 0.4, passThrough: 0.5 }, onAssumptions: () => {} }));
  say('…with exposure entered: one prominent result (+3.00 a year), the exposure bar, baseline against scenario, “Hypothetical”, and closed detail',
    /rx-result-big[^>]*>\+\$3\.00[^<]*a year/.test(vReady) && vReady.includes('rx-exposure') && vReady.includes('With the change (hypothetical)') && vReady.includes('Entered in Vantage')
    && (vReady.match(/aria-expanded="false"/g) ?? []).length === 3);
  const mHtml = renderToStaticMarkup(createElement(Mna, { state: DEFAULT_MNA, onState: () => {}, onReset: () => {}, presets: [], currentCompany: SAMPLE_INPUT, rateAssumptions: DEFAULT_DEAL_RATE_ASSUMPTIONS, onRateAssumptions: () => {} }));
  const mNone = renderToStaticMarkup(createElement(Mna, { state: DEFAULT_MNA, onState: () => {}, onReset: () => {}, presets: [], currentCompany: SAMPLE_INPUT }));
  say('M&A: one closed disclosure in its own full-width row; the deal and result cards render exactly as without it',
    mHtml.includes('class="mna-rates-row"') && (mHtml.match(/>Financing rate experiment<\/button>/g) ?? []).length === 1 && !mHtml.includes('data-experiment="mna-rates"')
    && (() => { const i = mHtml.indexOf('<div class="mna-rates-row">'); return i > 0 && mHtml.slice(0, i) === mNone.slice(0, i) && /^(<\/div>)+$/.test(mNone.slice(i)); })());
  const mOpen = renderToStaticMarkup(createElement(DealRatePanel, { deal: { acquirer: DEFAULT_MNA.acquirer.company, target: DEFAULT_MNA.target.company, deal: DEFAULT_MNA.deal }, assumptions: DEFAULT_DEAL_RATE_ASSUMPTIONS, onAssumptions: () => {} }));
  say('…opened: +3.67% → +3.33%, the reconciliation to −$0.017 per share, and “Accretion measures EPS, not value”',
    /rx-result-big[^>]*>\+3\.67% → \+3\.33%/.test(mOpen) && mOpen.includes('−$0.017') && mOpen.includes('Accretion measures EPS, not value') && mOpen.includes('The deal you built is unchanged'));
  const texts = [vOpen, vReady, mOpen].join(' ').replace(/<[^>]+>/g, ' ');
  say('no rendered text judges, advises or shows a non-number', !ECON_BANNED.test(texts) && !/NaN|Infinity|undefined/.test(texts));
}

const summary = h.finish(MIN_ASSERTIONS);
console.log('');
for (const l of summary.lines) console.log(l);
process.exit(summary.exitCode);
