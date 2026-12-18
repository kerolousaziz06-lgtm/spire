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
} from '../src/lib/economics';
import { Economics } from '../src/modules/Economics';

// 95 assertions at Phase 6A. Raise it when checks are added; a drop means a check was removed or skipped.
const MIN_ASSERTIONS = 95;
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
  say('the engine is independent: no React, storage, network or other module; only the retirement engine’s exact inflation helpers',
    json([...new Set(imports)]) === json(['../retirement']) && !/localStorage|fetch\(|XMLHttpRequest|react/.test(files));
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

const summary = h.finish(MIN_ASSERTIONS);
console.log('');
for (const l of summary.lines) console.log(l);
process.exit(summary.exitCode);
