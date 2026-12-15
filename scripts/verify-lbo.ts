// ============================================================
// verify-lbo.ts -- Phase 3F: LBO methodology.
//
//   npm run verify:lbo
//
// Deterministic: no network, no database. Exit codes as the other suites:
// 0 pass, 1 any failure or too few assertions, 2 could not run.
//
// Reference values come from a separate Python model written from
// CALCULATION_SPEC §5 (not translated from lbo.ts) and are written here as
// literals, so a change to the engine cannot move its own benchmark.
//
// Sections (CALCULATION_SPEC §5; TESTING_STRATEGY T-V11 to T-V15):
//   A  reference deals: leveraged, debt-free, holding periods
//   B  entry EBITDA = operating income + D&A; missing D&A; user figure (T-V11)
//   C  sources and uses
//   D  annual debt and cash schedule: reconciliation, no over-repayment,
//      excess cash (T-V12)
//   E  cash shortfalls: revolver, unfunded, infeasible (T-V12b)
//   F  exit bridge and limited liability; complete loss (T-V14)
//   G  returns: MOIC, annualised return, invalid equity and holding period
//   H  value-creation attribution reconciles (T-V13)
//   I  millions vs billions
//   J  financial sector
//   K  saved assumptions
//   L  interface source checks: holding-period label, no 1.15 proxy (T-V15)
// ============================================================
import { readFileSync } from 'node:fs';
import { createHarness, EXIT_ABORTED } from './verify/harness';
import { SAMPLE_INPUT, type CompanyInput } from '../src/lib/analysis';
import {
  runLbo, lboForCompany, reviveLboAssumptions, SAMPLE_LBO, DEFAULT_LBO_ASSUMPTIONS,
  NONPOSITIVE_EBITDA_REASON, NO_EQUITY_REASON, FINANCIAL_LBO_REASON,
  type LboInput, type LboAssumptions,
} from '../src/lib/lbo';
import { financialGroupOf } from '../src/lib/financialSector';
import { convertCompanyInput, convertUnits } from '../src/lib/units';

const MIN_ASSERTIONS = 140;
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean) => console.log(`  ${h.check(name, ok)}  ${name}`);
const close = (a: number | null | undefined, b: number, tol = 1e-10) =>
  typeof a === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const run = (p: Partial<LboInput>) => runLbo({ ...SAMPLE_LBO, ...p });
const A0: LboAssumptions = DEFAULT_LBO_ASSUMPTIONS;
const company = (c: Partial<CompanyInput>, a: Partial<LboAssumptions> = {}, sic: string | null = null) =>
  lboForCompany({ ...SAMPLE_INPUT, ...c }, { ...A0, ...a }, financialGroupOf(sic));

// A grid of deals for the identities (sections D and H).
const GRID: LboInput[] = [];
for (const leverage of [0, 1, 4, 6.5])
  for (const ebitdaGrowth of [-0.1, 0, 0.08, 0.2])
    for (const years of [1, 3, 7])
      for (const exitMultiple of [4, 8, 12])
        for (const revolverCapacity of [0, 1.5])
          GRID.push({ ...SAMPLE_LBO, leverage, ebitdaGrowth, years, exitMultiple, revolverCapacity, interestRate: 0.12 });

// ---- A. reference deals --------------------------------------------------------
h.section('A. reference deals');
console.log('A. reference deals');
{
  const r = run({});
  // Python: EV 800, fees 20, debt 400, equity 420; sweep at 9% on opening debt.
  say('sample: exit EBITDA = 100 × 1.08^5 = 146.932808', close(r.exitEbitda, 146.93280768000005));
  say('sample: exit EV = 1175.462461', close(r.exitEV, 1175.4624614400004));
  say('sample: exit debt = 203.832066', close(r.exitDebt, 203.83206604599994));
  say('sample: no cash kept while debt is outstanding', r.exitCash === 0);
  say('sample: exit equity = 971.630395', close(r.exitEquity, 971.6303953940005));
  say('sample: MOIC = 2.313406', close(r.moic, 2.3134057033190487));
  say('sample: annualised return = 18.2634%', close(r.irr, 0.18263399957501147));
  say('sample: returns available, deal feasible', r.returnsState === 'available' && r.feasible);

  const l2 = run({ leverage: 2 });
  // Old engine: 13.65% (cash after repayment vanished). Python: 102.0 kept.
  say('2.0× leverage: debt repaid in full during the hold', l2.exitDebt === 0 && l2.repaidInFull);
  say('2.0× leverage: cash kept after repayment = 101.987063', close(l2.exitCash, 101.98706322400011));
  say('2.0× leverage: exit equity = 1277.449525 (was 1175.46 with cash lost)', close(l2.exitEquity, 1277.4495246640006));
  say('2.0× leverage: annualised return = 15.5554% (was 13.65%)', close(l2.irr, 0.15555444349018743));
  const l5 = run({ leverage: 5 });
  say('5.0× leverage: annualised return = 20.6413% (unchanged: debt never repaid)', close(l5.irr, 0.20641305103235608));
  say('5.0× leverage: exit debt = 357.694462', close(l5.exitDebt, 357.69446153599995));

  const l0 = run({ leverage: 0 });
  say('debt-free: no new debt, sponsor funds 820 (EV 800 + fees 20)', l0.entryDebt === 0 && close(l0.entryEquity, 820));
  say('debt-free: no interest in any year', l0.schedule.every((y) => y.interest === 0));
  say('debt-free: all operating cash is kept = 348.476097', close(l0.exitCash, 348.47609702400007));
  say('debt-free: annualised return = 13.1959%', close(l0.irr, 0.13195906316062378));
  say('debt-free: MOIC = 1.858462', close(l0.moic, 1.8584616566634151));

  const h3 = run({ years: 3 }); const h7 = run({ years: 7 });
  say('3-year hold: exit debt 308.22862, annualised return 18.5372%', close(h3.exitDebt, 308.22862) && close(h3.irr, 0.18537188845405717));
  say('3-year hold: MOIC = 1.665574', close(h3.moic, 1.6655737619047624));
  say('7-year hold: exit debt 52.779427, annualised return 17.7512%', close(h7.exitDebt, 52.77942722588605) && close(h7.irr, 0.1775123783996697));
  say('7-year hold: MOIC = 3.138762', close(h7.moic, 3.138761875708882));
}

// ---- B. entry EBITDA ------------------------------------------------------------
h.section('B. entry EBITDA');
console.log('B. entry EBITDA = operating income + D&A');
{
  const d = company({ operatingIncome: 10, depreciationAmortization: 3 });
  say('OI 10 + D&A 3 → entry EBITDA 13, reported', d.entryEbitda === 13 && d.ebitdaSource === 'reported');
  say('the run uses that EBITDA: EV = 13 × 8 = 104', close(d.result?.entryEV, 104));
  const s = company({});
  say('sample company: EBITDA = 123 + 11 = 134 (old: 123 × 1.15 = 141.45)', s.entryEbitda === 134);
  const neg = company({ operatingIncome: -5, depreciationAmortization: 2 });
  say('OI −5 + D&A 2 = −3 → Not meaningful', neg.state === 'nm' && neg.reason === NONPOSITIVE_EBITDA_REASON);
  say('… no figures at all and no floor of 1 (old: max(1, OI × 1.15) = 1)', neg.result === null && neg.entryEbitda === -3);
  const zero = company({ operatingIncome: -2, depreciationAmortization: 2 });
  say('EBITDA exactly 0 → Not meaningful', zero.state === 'nm');
  const noDa = company({ depreciationAmortization: null });
  say('missing D&A → Not available, never read as 0', noDa.state === 'na' && noDa.entryEbitda === null && noDa.result === null);
  say('… names the missing field', noDa.missing.length === 1 && noDa.missing[0] === 'depreciationAmortization');
  say('… the reason offers a user-entered EBITDA', /enter an entry EBITDA of your own/.test(noDa.reason ?? ''));
  const noOi = company({ operatingIncome: null, depreciationAmortization: null });
  say('missing OI and D&A → both named', noOi.state === 'na' && noOi.missing.length === 2);
  const daZero = company({ operatingIncome: 50, depreciationAmortization: 0 });
  say('reported D&A of 0 is a value: EBITDA = OI = 50', daZero.entryEbitda === 50 && daZero.ebitdaSource === 'reported');
  const user = company({ depreciationAmortization: null }, { ebitdaOverride: 140 });
  say('user EBITDA 140 with D&A missing → available, labelled the user\'s', user.state === 'available' && user.ebitdaSource === 'user' && user.entryEbitda === 140);
  say('… no reported EBITDA to show beside it', user.reportedEbitda === null);
  const userOver = company({}, { ebitdaOverride: 150 });
  say('user EBITDA overrides a reported one, which stays visible (134)', userOver.entryEbitda === 150 && userOver.reportedEbitda === 134);
  const userNeg = company({}, { ebitdaOverride: -10 });
  say('a negative user EBITDA → Not meaningful', userNeg.state === 'nm');
  say('reference conversion (FCFF ÷ EBITDA) is shown, not applied', s.referenceConversion !== null && s.input?.fcfConversion === A0.fcfConversion);
}

// ---- C. sources and uses ----------------------------------------------------------
h.section('C. sources and uses');
console.log('C. sources and uses');
{
  const su = run({}).sourcesUses!;
  say('uses: EV 800 + fees 20 = 820', su.entryEV === 800 && close(su.fees, 20) && close(su.totalUses, 820));
  say('sources: debt 400 + sponsor equity 420 = 820', su.newDebt === 400 && close(su.sponsorEquity, 420) && close(su.totalSources, 820));
  let balanced = 0;
  for (const g of GRID) { const s = runLbo(g).sourcesUses; if (s && Math.abs(s.totalSources - s.totalUses) < 1e-9) balanced++; }
  say(`sources equal uses on all ${GRID.length} grid deals`, balanced === GRID.length);
  const f0 = run({ transactionFees: 0 }), f5 = run({ transactionFees: 0.05 });
  say('fees are paid by the sponsor: 5% fees add 40 to equity, nothing to debt', close(f5.entryEquity - f0.entryEquity, 40) && f5.entryDebt === f0.entryDebt);
  say('fees are counted once: exit value is the same with or without them', close(f5.exitEV, f0.exitEV) && close(f5.exitDebt, f0.exitDebt));
  say('fees lower the return', (f5.irr as number) < (f0.irr as number));
  const d = company({});
  say('company breakdown: existing debt 107 and cash 30 come from the statements', d.existingDebt === 107 && d.existingCash === 30);
  say('… EV 1072 = debt repaid 107 + paid to shareholders 965; equity value 965 + 30 cash kept = 995', close((d.result?.entryEV ?? NaN) - 107, 965) && close(965 + 30, 1072 - 107 + 30));
  say('opening balances: new debt only, no cash', d.result?.schedule[0].debtStart === d.result?.entryDebt && d.result?.schedule[0].cashStart === 0);
}

// ---- D. debt and cash schedule ------------------------------------------------------
h.section('D. debt and cash schedule');
console.log('D. annual debt and cash schedule');
{
  let debtOk = 0, cashOk = 0, interestOk = 0, overpay = 0, negDebt = 0, sweepOrder = 0, opOk = 0, rows = 0, linked = 0, cashUsedOk = 0;
  for (const g of GRID) {
    const r = runLbo(g);
    let prevDebt = r.entryDebt, prevCash = 0;
    for (const y of r.schedule) {
      rows++;
      if (close(y.debtEnd, y.debtStart + y.revolverDraw - y.revolverRepaid - y.termRepaid, 1e-12)) debtOk++;
      if (close(y.cashEnd, y.cashStart + y.cashAfterInterest + y.revolverDraw - y.revolverRepaid - y.termRepaid, 1e-12)) cashOk++;
      if (close(y.interest, g.interestRate * y.debtStart, 1e-12)) interestOk++;
      if (close(y.operatingCash, g.fcfConversion * y.ebitda, 1e-12) && close(y.cashAfterInterest, y.operatingCash - y.interest, 1e-12)) opOk++;
      if (y.termRepaid > y.debtStart - y.revolverStart + 1e-9 || y.revolverRepaid > y.revolverStart + 1e-9) overpay++;
      if (y.debtEnd < 0 || y.revolverEnd < 0) negDebt++;
      if (y.termRepaid > 0 && y.revolverEnd > 0) sweepOrder++;
      if (y.debtStart === prevDebt && y.cashStart === prevCash) linked++;
      if (y.cashUsed <= Math.max(0, y.cashStart) + 1e-12) cashUsedOk++;
      prevDebt = y.debtEnd; prevCash = y.cashEnd;
    }
  }
  say(`ending debt = opening + borrowed − repaid, every year (${rows} rows)`, debtOk === rows);
  say('ending cash = opening + cash after interest + borrowed − repaid, every year', cashOk === rows);
  say('interest = rate × opening debt (no circularity), every year', interestOk === rows);
  say('operating cash = conversion × EBITDA; after interest = that − interest', opOk === rows);
  say('each year opens where the last closed (debt and cash)', linked === rows);
  say('repayments never exceed what is outstanding', overpay === 0);
  say('debt never goes negative', negDebt === 0);
  say('the revolver is repaid before the term debt', sweepOrder === 0);
  say('cash used for a shortfall never exceeds opening cash', cashUsedOk === rows);

  const t = run({ leverage: 1, ebitdaGrowth: 0.2, years: 7 });
  // T-V12. Python: cumulative cash after interest 839.579664; 100 of debt repaid.
  const cum = t.schedule.reduce((s, y) => s + y.cashAfterInterest, 0);
  say('T-V12: cumulative cash after interest = 839.579664', close(cum, 839.579664));
  say('T-V12: exit cash = cumulative − 100 repaid = 739.579664', close(t.exitCash, 739.579664) && close(t.exitCash, cum - 100));
  say('T-V12: exit equity includes the cash: 2866.54 + 739.58 = 3606.124304', close(t.exitEquity, 3606.1243039999995));
  say('T-V12: annualised return = 25.8805% (old engine: 21.82%)', close(t.irr, 0.2588045782888726));
  const firstClear = t.schedule.findIndex((y) => y.debtEnd === 0);
  say('T-V12: once the debt is gone, interest stops and all cash is kept',
    firstClear >= 0 && t.schedule.slice(firstClear + 1).every((y) => y.interest === 0 && y.termRepaid === 0 && y.cashEnd > y.cashStart));
}

// ---- E. cash shortfalls --------------------------------------------------------------
h.section('E. cash shortfalls');
console.log('E. cash shortfalls');
{
  const n = run({ leverage: 7, interestRate: 0.14 });
  // Year 1: 0.55 × 108 − 0.14 × 700 = −38.6. No revolver. Old engine: IRR 31.70%.
  say('7× at 14%, no revolver: year-1 cash after interest = −38.6', close(n.schedule[0].cashAfterInterest, 0.55 * 108 - 98));
  say('… the shortfall is not clamped: year-1 cash = −38.6, unfunded 38.6', close(n.schedule[0].cashEnd, -38.6) && close(n.schedule[0].unfunded, 38.6));
  say('… infeasible from year 1, largest gap 141.523903', !n.feasible && n.shortfallYear === 1 && close(n.maxShortfall, 141.523902976));
  say('… no returns and no favourable label (was 31.70%)', n.returnsState === 'nm' && n.moic === null && n.irr === null);
  say('… reason names the year and the missing revolver', /year 1/.test(n.returnsReason ?? '') && /not available/.test(n.returnsReason ?? ''));
  say('… no sponsor equity invented: entry equity unchanged at 120', close(n.entryEquity, 120));
  say('… no attribution for an infeasible deal', n.attribution === null);

  const v = run({ leverage: 7, interestRate: 0.14, revolverCapacity: 2 });
  // Python: revolver of 200 covers the gaps; exit debt 896.264567, IRR 18.3985%.
  say('with a 2× revolver: shortfalls are borrowed, deal feasible', v.feasible && v.schedule.every((y) => y.unfunded === 0));
  say('… exit debt = 896.264567 (term 700 + revolver 196.26)', close(v.exitDebt, 896.264567136));
  say('… revolver drawn = cumulative shortfall 196.264567', close(v.schedule.reduce((s, y) => s + y.revolverDraw - y.revolverRepaid, 0), 196.26456713599998));
  say('… interest charged on the revolver too', close(v.schedule[1].interest, 0.14 * (700 + v.schedule[0].revolverDraw)));
  say('… annualised return 18.3985%, MOIC 2.326649', close(v.irr, 0.1839849405339753) && close(v.moic, 2.326649119200004));

  const c = run({ leverage: 7, interestRate: 0.14, revolverCapacity: 0.5 });
  say('a revolver too small: drawn to its 50 limit, then unfunded', !c.feasible && c.schedule.some((y) => close(y.revolverEnd, 50)) && c.returnsState === 'nm');
  say('… the revolver never exceeds its capacity', c.schedule.every((y) => y.revolverEnd <= 50 + 1e-9));
  say('… reason says the revolver is fully drawn', /fully drawn/.test(c.returnsReason ?? ''));

  const k = run({ leverage: 1, ebitdaGrowth: -0.1, fcfConversion: 0.1, interestRate: 0.14, years: 7, revolverCapacity: 1 });
  // Python: shrinking EBITDA, borrowed each year; exit debt 174.327933, IRR −16.2367%.
  say('shrinking business with a revolver: exit debt 174.327933', close(k.exitDebt, 174.32793320544));
  say('… annualised return −16.2367%, a loss, still a defined return', close(k.irr, -0.16236691472618292) && (k.moic as number) < 1);
}

// ---- F. exit and limited liability -------------------------------------------------
h.section('F. exit and complete loss');
console.log('F. exit bridge and complete loss');
{
  let bridge = 0, floor = 0;
  for (const g of GRID) {
    const r = runLbo(g);
    if (close(r.residualEquity, r.exitEV - r.exitDebt + r.exitCash, 1e-12) && close(r.exitEV, r.exitEbitda * g.exitMultiple, 1e-12)) bridge++;
    if (r.exitEquity === Math.max(0, r.residualEquity)) floor++;
  }
  say('exit EV = exit EBITDA × multiple; equity = EV − debt + cash (whole grid)', bridge === GRID.length);
  say('proceeds = max(0, equity value) (whole grid)', floor === GRID.length);

  const w = run({ exitMultiple: 4, leverage: 6, ebitdaGrowth: 0 });
  // Python: exit EV 400, debt 594.015289, residual −194.015289.
  say('wipe-out: residual equity = −194.015289 (shown, arithmetic)', close(w.residualEquity, -194.01528939000002));
  say('wipe-out: proceeds 0, not negative', w.exitEquity === 0);
  say('wipe-out: MOIC 0.0× (old engine: −0.88× on this deal)', w.moic === 0);
  say('wipe-out: annualised return −100% (old engine: 0%)', w.irr === -1);
  say('wipe-out: flagged, feasible, returns available', w.wipedOut && w.feasible && w.returnsState === 'available');
  say('wipe-out: attribution withheld with a reason', w.attribution === null && /wiped out/.test(w.attributionReason ?? ''));
  const near = run({ exitMultiple: 4, leverage: 4.5, ebitdaGrowth: 0 });
  say('a deal that loses money but not all of it is not wiped out', !near.wipedOut && (near.moic as number) > 0 && (near.moic as number) < 1 && (near.irr as number) > -1);
}

// ---- G. returns ----------------------------------------------------------------------
h.section('G. returns');
console.log('G. returns');
{
  let identity = 0, nonneg = 0, count = 0;
  for (const g of GRID) {
    const r = runLbo(g);
    if (r.returnsState !== 'available') continue;
    count++;
    if ((r.moic as number) >= 0) nonneg++;
    const expect = r.exitEquity === 0 ? -1 : Math.pow(r.exitEquity / r.entryEquity, 1 / g.years) - 1;
    if (close(r.irr, expect, 1e-12) && close(r.moic, r.exitEquity / r.entryEquity, 1e-12)) identity++;
  }
  say(`MOIC = proceeds ÷ equity; return = MOIC^(1/years) − 1 (${count} deals)`, identity === count && count > 50);
  say('MOIC is never negative', nonneg === count);
  const lev2 = run({ leverage: 2 });
  say('the two-cash-flow IRR: −equity × (1+IRR)^n + proceeds = 0', close(-lev2.entryEquity * Math.pow(1 + (lev2.irr as number), 5) + lev2.exitEquity, 0, 1e-9));

  const z = run({ leverage: 8.2 });
  say('debt = EV + fees → sponsor equity 0 → returns Not defined', close(z.entryEquity, 0) && z.returnsState === 'nd' && z.moic === null && z.irr === null);
  const neg = run({ leverage: 9 });
  say('debt above EV + fees → equity −80, Not defined, reason given', close(neg.entryEquity, -80) && neg.returnsState === 'nd' && neg.returnsReason === NO_EQUITY_REASON);
  say('… the schedule still runs (the arithmetic is shown)', neg.schedule.length === 5 && neg.state === 'available');
  for (const years of [0, -1, 2.5, NaN]) {
    const r = run({ years });
    say(`holding period ${years} rejected: no schedule, no returns`, r.state === 'nd' && r.schedule.length === 0 && r.moic === null && /holding period/.test(r.reason ?? ''));
  }
  say('a non-numeric assumption is rejected', run({ interestRate: NaN }).state === 'nd');
  say('a zero entry multiple is rejected', run({ entryMultiple: 0 }).state === 'nd');
  say('negative leverage is rejected', run({ leverage: -1 }).state === 'nd');
  say('cash conversion above 100% is rejected', run({ fcfConversion: 1.2 }).state === 'nd');
  say('a 1-year hold works: return = MOIC − 1', close(run({ years: 1 }).irr, (run({ years: 1 }).moic as number) - 1));
  let finite = 0;
  for (const g of GRID) { const r = runLbo(g); if ([r.exitEV, r.exitDebt, r.exitCash, r.residualEquity].every(Number.isFinite) && (r.irr === null || Number.isFinite(r.irr))) finite++; }
  say('no NaN or infinity anywhere on the grid', finite === GRID.length);
}

// ---- H. attribution ---------------------------------------------------------------------
h.section('H. attribution');
console.log('H. value-creation attribution');
{
  const r = run({});
  const a = r.attribution!;
  // Python: gain = 971.630395 − 420 = 551.630395.
  say('sample: EBITDA growth = 46.9328 × 8 = 375.462461', close(a.ebitdaGrowth, 375.46246144000036));
  say('sample: multiple change = 0 at 8× → 8×', a.multipleChange === 0);
  say('sample: net debt reduction = 400 − 203.832066 = 196.167934', close(a.netDebtReduction, 196.16793395400006));
  say('sample: fees = −20, their own bar', close(a.fees, -20));
  say('sample: parts sum to the gain 551.630395 (old bridge omitted fees)', close(a.ebitdaGrowth + a.multipleChange + a.netDebtReduction + a.fees, 551.6303953940005) && close(a.total, 551.6303953940005));
  let sums = 0, n = 0;
  for (const g of GRID) {
    const x = runLbo(g); if (!x.attribution) continue; n++;
    const p = x.attribution;
    if (Math.abs(p.ebitdaGrowth + p.multipleChange + p.netDebtReduction + p.fees - (x.exitEquity - x.entryEquity)) < 1e-9) sums++;
  }
  say(`T-V13: parts = equity gain within 1e-9 on ${n} grid deals`, sums === n && n > 50);
  const x = run({ exitMultiple: 10, leverage: 2 }).attribution!;
  say('multiple expansion 8× → 10× on exit EBITDA = 293.865615', close(x.multipleChange, 146.93280768000005 * 2));
  say('net debt reduction counts cash kept: 200 − (0 − 101.987063)', close(x.netDebtReduction, 200 + 101.98706322400011));
}

// ---- I. millions vs billions ---------------------------------------------------------------
h.section('I. units');
console.log('I. millions vs billions');
{
  const b = run({}), m = run({ entryEbitda: 100000 });
  say('EBITDA × 1000: every amount × 1000 (exit debt 203832.066)', close(m.exitDebt, 203832.0660459999) && close(m.exitEquity, b.exitEquity * 1000));
  say('… returns unchanged', close(m.irr, b.irr as number) && close(m.moic, b.moic as number));
  const cb = { ...SAMPLE_INPUT };
  const cm = convertCompanyInput(cb, 'billions', 'millions');
  const rb = lboForCompany(cb, A0), rm = lboForCompany(cm, A0);
  say('company in billions vs millions: EBITDA 134 vs 134000', rb.entryEbitda === 134 && close(rm.entryEbitda, 134000));
  say('… same annualised return and MOIC', close(rm.result?.irr, rb.result!.irr as number) && close(rm.result?.moic, rb.result!.moic as number));
  const ob = lboForCompany(cb, { ...A0, ebitdaOverride: 150 });
  const om = lboForCompany(cm, { ...A0, ebitdaOverride: convertUnits(150, 'billions', 'millions') });
  say('user EBITDA converts with the unit: 150 B = 150000 M, same return', close(om.entryEbitda, 150000) && close(om.result?.irr, ob.result!.irr as number));
}

// ---- J. financial sector -------------------------------------------------------------------
h.section('J. financial sector');
console.log('J. financial sector');
{
  const bank = company({}, {}, '6021'), ins = company({}, {}, '6331'), broker = company({}, {}, '6211');
  say('bank (6021): Not meaningful, with the reason', bank.state === 'nm' && bank.reason === FINANCIAL_LBO_REASON && bank.result === null);
  say('insurer (6331): Not meaningful', ins.state === 'nm' && ins.result === null);
  say('a user EBITDA does not turn a bank LBO on', company({}, { ebitdaOverride: 100 }, '6021').state === 'nm');
  say('broker (6211): computed as for other companies', broker.state === 'available');
  say('no SIC: computed', company({}).state === 'available');
}

// ---- K. saved assumptions ---------------------------------------------------------------------
h.section('K. saved assumptions');
console.log('K. saved assumptions');
{
  const ok = { ...A0, years: 7, leverage: 2, ebitdaOverride: 140, revolverCapacity: 1 };
  say('a valid saved set revives unchanged', JSON.stringify(reviveLboAssumptions(ok)) === JSON.stringify(ok));
  const r = reviveLboAssumptions({ years: 2.5, leverage: 99, interestRate: 'x', fcfConversion: 0.6, ebitdaOverride: NaN });
  say('out-of-range or non-integer values fall back to defaults', r!.years === A0.years && r!.leverage === A0.leverage && r!.interestRate === A0.interestRate);
  say('valid values are kept', r!.fcfConversion === 0.6);
  say('a non-finite EBITDA override becomes "none", never 0', r!.ebitdaOverride === null);
  say('garbage revives to null (the default is used)', reviveLboAssumptions('x') === null && reviveLboAssumptions(null) === null);
  say('defaults keep the existing 0.55 conversion and 2.5% fees, no revolver',
    A0.fcfConversion === 0.55 && A0.transactionFees === 0.025 && A0.revolverCapacity === 0 && A0.ebitdaOverride === null);
}

// ---- L. interface source checks -----------------------------------------------------------------
h.section('L. interface');
console.log('L. interface source checks');
{
  const tab = readFileSync('src/modules/LboTab.tsx', 'utf8');
  const app = readFileSync('src/App.tsx', 'utf8');
  const vantage = readFileSync('src/modules/Vantage.tsx', 'utf8');
  const lib = readFileSync('src/lib/lbo.ts', 'utf8');
  say('T-V15: no hard-coded "5-YEAR" label', !/5-YEAR/i.test(tab));
  say('T-V15: the return label is built from the holding period', /\{a\.years\}-YEAR/.test(tab));
  say('the exit card names the exit year from the holding period', /Exit in Year \{a\.years\}/.test(tab));
  say('no 1.15 EBITDA proxy and no max(1, …) floor in the tab or engine', !/1\.15/.test(tab) && !/Math\.max\(1,/.test(tab) && !/\*\s*1\.15/.test(lib));
  say('assumptions live in App state, persisted under their own key', /STORAGE_KEYS\.lbo/.test(app) && /reviveLboAssumptions/.test(app));
  say('a unit change converts the user EBITDA', /ebitdaOverride: convertUnits\(lbo\.ebitdaOverride, from, to\)/.test(app));
  say('clearing data resets the LBO assumptions', /setLbo\(DEFAULT_LBO_ASSUMPTIONS\)/.test(app));
  say('loading another company clears the user EBITDA', /ebitdaOverride: null/.test(vantage));
  say('conversion, fees and revolver are visible inputs', /label="Cash conversion"/.test(tab) && /label="Transaction fees"/.test(tab) && /label="Revolver"/.test(tab));
  say('the tab discloses the simplifications', /no separate tax deduction|gets no separate tax deduction/.test(tab) && /cash earns nothing/.test(tab) && /no minimum cash/.test(tab));
  say('the tab shows sources and uses, exit and the shortfall flag', /Sources &amp; Uses/.test(tab) && /Funding shortfall/.test(tab) && /Equity wiped out/.test(tab));
  say('the tab never prints a return when returns are not available', /returnsState !== 'available' \? stateText/.test(tab));
}

// ----------------------------------------------------------------------------------------------
const s = h.finish(MIN_ASSERTIONS);
console.log();
for (const l of s.lines) console.log(l);
process.exitCode = s.exitCode;
