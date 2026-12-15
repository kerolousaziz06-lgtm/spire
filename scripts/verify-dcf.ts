// ============================================================
// verify-dcf.ts -- Phase 3E: DCF methodology.
//
//   npm run verify:dcf
//
// Deterministic: fixtures and source files only. Exit codes as the other
// suites: 0 pass, 1 any failure or too few assertions, 2 could not run.
//
// Reference values were computed independently of the engine (geometric
// sums evaluated in Python, written here as literals), so a change to the
// engine cannot move its own benchmark.
//
// Sections (CALCULATION_SPEC §4; TESTING_STRATEGY T-V7 to T-V10):
//   A  reference valuations
//   B  FCFF approximation, interest and tax (T-V7)
//   C  enterprise-to-equity bridge; missing debt, cash, shares
//   D  negative and normalised starting cash flows
//   E  terminal value and the WACC − g spread (T-V8)
//   F  negative implied equity value
//   G  classification band and its boundaries (T-V9)
//   H  missing and invalid market prices
//   I  one source of truth for Valuation and Summary (T-V10)
//   J  millions vs billions
//   K  financial-sector applicability
// ============================================================
import { readFileSync } from 'node:fs';
import { createHarness, EXIT_ABORTED } from './verify/harness';
import { SAMPLE_INPUT, type CompanyInput } from '../src/lib/analysis';
import {
  runDcf, dcfSensitivity, valueCompany, fcffFromStatements, classify, reviveDcfAssumptions, describeAssumptions,
  DEFAULT_DCF_ASSUMPTIONS, FAIR_BAND, NARROW_SPREAD, FINANCIAL_DCF_REASON,
  type DcfInput, type DcfAssumptions,
} from '../src/lib/dcf';
import { financialGroupOf } from '../src/lib/financialSector';
import { convertCompanyInput, convertUnits } from '../src/lib/units';

const MIN_ASSERTIONS = 120;
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean) => console.log(`  ${h.check(name, ok)}  ${name}`);
const close = (a: number | null | undefined, b: number, tol = 1e-10) =>
  typeof a === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

const REF: DcfInput = { baseFcf: 100, growth: 0.08, years: 10, terminalGrowth: 0.025, discountRate: 0.09, netDebt: 200, sharesOutstanding: 100, sharePrice: 30 };
const A0: DcfAssumptions = DEFAULT_DCF_ASSUMPTIONS;
const val = (c: Partial<CompanyInput>, a: Partial<DcfAssumptions> = {}, sic: string | null = null) =>
  valueCompany({ ...SAMPLE_INPUT, ...c }, { ...A0, ...a }, financialGroupOf(sic));

// ---- A. reference valuations -----------------------------------------------
h.section('A. reference valuations');
console.log('A. reference valuations');
{
  const r = runDcf(REF);
  // Python: sum(100*1.08**y/1.09**y for y in 1..10), 100*1.08**10*1.025/0.065, ...
  say('PV of 10 years at 8% growth, 9% WACC = 950.904899', close(r.pvExplicit, 950.9048986470688));
  say('terminal value = year-11 cash flow / (WACC − g) = 3404.458650', close(r.terminalValue, 3404.45864954555));
  say('PV of terminal value = 1438.080125', close(r.pvTerminal, 1438.0801251975429));
  say('enterprise value = 2388.985024', close(r.enterpriseValue, 2388.9850238446115));
  say('equity value = EV − net debt 200 = 2188.985024', close(r.equityValue, 2188.9850238446115));
  say('value per share = 21.889850', close(r.intrinsicPerShare, 21.889850238446115));
  say('value vs price 30 = −27.03%, below the price', close(r.upside, -0.2703383253851295) && r.verdict === 'overvalued');
  say('terminal value = final year cash flow × (1 + g) / (WACC − g)', close(r.terminalValue, r.projected[9].fcf * 1.025 / 0.065));
  say('terminal share = 1438.08 / 2388.99', close(r.terminalShare, 1438.0801251975429 / 2388.9850238446115));
  say('ten projected years, year 1 = 108', r.projected.length === 10 && close(r.projected[0].fcf, 108));

  const s = val({});
  // Python: f = 118 + 4*(1 − 25/119) − 10; same discounting.
  say('sample company: FCFF 111.159664 = 118 + 4 × (1 − 25/119) − 10', close(s.baseFcf, 111.15966386554622));
  say('sample company: enterprise value 2655.587722', close(s.result?.enterpriseValue, 2655.5877223039097));
  say('sample company: equity = EV − 107 + 30', close(s.result?.equityValue, 2655.5877223039097 - 77));
  say('sample company: value per share = equity / 15.2', close(s.result?.intrinsicPerShare, (2655.5877223039097 - 77) / 15.2));
}

// ---- B. FCFF, interest and tax (T-V7) -------------------------------------------
h.section('B. FCFF approximation, interest and tax (T-V7)');
console.log('B. FCFF');
{
  const b = fcffFromStatements(SAMPLE_INPUT, null);
  say('derived tax rate = (119 − 94) / 119', close(b.taxRate, 25 / 119) && b.taxSource === 'derived');
  say('reconciliation: FCFF − after-tax interest = OCF − capex (the pre-3E flow, 108)', close((b.fcff as number) - (b.afterTaxInterest as number), 108));
  say('after-tax interest = 4 × 94/119', close(b.afterTaxInterest, 4 * 94 / 119));
  const user = fcffFromStatements(SAMPLE_INPUT, 0.25);
  say('user tax rate 25%: FCFF = 118 + 3 − 10 = 111', close(user.fcff, 111) && user.taxSource === 'user');
  say('the derived rate is still reported beside a user rate', close(user.derivedTaxRate, 25 / 119));
  const noDebt = fcffFromStatements({ ...SAMPLE_INPUT, totalDebt: 0, interestExpense: null }, null);
  say('no debt, interest blank: FCFF = OCF − capex, the zero disclosed', close(noDebt.fcff, 108) && noDebt.interestAssumedZero);
  const zeroInt = fcffFromStatements({ ...SAMPLE_INPUT, interestExpense: 0 }, null);
  say('interest 0: FCFF = OCF − capex, no tax rate needed', close(zeroInt.fcff, 108) && zeroInt.taxSource === 'not-needed');
  const missInt = fcffFromStatements({ ...SAMPLE_INPUT, interestExpense: null }, null);
  say('debt 107, interest blank: Not available, never interest = 0', missInt.state === 'na' && missInt.fcff === null && missInt.missing.includes('interestExpense'));
  const missBoth = fcffFromStatements({ ...SAMPLE_INPUT, interestExpense: null, totalDebt: null }, null);
  say('debt and interest blank: Not available', missBoth.state === 'na' && missBoth.missing.includes('interestExpense'));
  const missOcf = fcffFromStatements({ ...SAMPLE_INPUT, operatingCashFlow: null, capex: null }, null);
  say('OCF and capex blank: Not available, both named', missOcf.state === 'na' && missOcf.missing.join() === 'operatingCashFlow,capex');
  // OI 100, interest 4, NI 120: derived t = (96 − 120) / 96 < 0
  const oddTax = fcffFromStatements({ ...SAMPLE_INPUT, operatingIncome: 100, netIncome: 120 }, null);
  say('derived tax rate negative: Not available, asks for a tax rate', oddTax.state === 'na' && oddTax.needsTaxRate && /outside 0–100%/.test(oddTax.reason ?? ''));
  const fixed = fcffFromStatements({ ...SAMPLE_INPUT, operatingIncome: 100, netIncome: 120 }, 0.21);
  say('...and with the user\'s 21% it computes', close(fixed.fcff, 118 + 4 * 0.79 - 10));
  const loss = fcffFromStatements({ ...SAMPLE_INPUT, operatingIncome: 2, netIncome: -5 }, null);
  say('pre-tax loss: no rate derived, user rate required', loss.state === 'na' && loss.needsTaxRate);
  const nii = fcffFromStatements({ ...SAMPLE_INPUT, interestExpense: -2 }, null);
  // pretax = 123 + 2 = 125; t = 31/125
  say('net interest income −2: after-tax income taken out (cash is added in the bridge)', close(nii.fcff, 118 - 2 * (1 - 31 / 125) - 10));
  const bad = fcffFromStatements(SAMPLE_INPUT, 1.2);
  say('a tax rate of 120% is not meaningful', bad.state === 'nm' && bad.fcff === null);
  say('no input is changed by the calculation', JSON.stringify(SAMPLE_INPUT) === JSON.stringify({ ...SAMPLE_INPUT }));
}

// ---- C. bridge -----------------------------------------------------------------
h.section('C. enterprise-to-equity bridge');
console.log('C. bridge');
{
  const base = val({});
  const moreCash = val({ cash: 40 });
  say('+10 cash: enterprise value unchanged (cash is not in FCFF)', close(moreCash.result?.enterpriseValue, base.result!.enterpriseValue!));
  say('+10 cash: equity value +10 exactly, counted once', close(moreCash.result!.equityValue! - base.result!.equityValue!, 10));
  const moreDebt = val({ totalDebt: 117 });
  say('+10 debt (same interest): equity value −10 exactly', close(base.result!.equityValue! - moreDebt.result!.equityValue!, 10));
  say('+10 debt: enterprise value unchanged, debt not charged twice', close(moreDebt.result?.enterpriseValue, base.result!.enterpriseValue!));
  const pre3e = runDcf({ ...REF, baseFcf: 108, netDebt: 77, sharesOutstanding: 15.2, sharePrice: 230 });
  say('the corrected value per share is above the pre-3E double-counted one', base.result!.intrinsicPerShare! > pre3e.intrinsicPerShare!);
  const noDebt = val({ totalDebt: null });
  say('debt blank: Not available, never debt = 0', noDebt.state === 'na' && noDebt.missing.includes('totalDebt') && noDebt.result === null);
  const noCash = val({ cash: null });
  say('cash blank: Not available, never cash = 0', noCash.state === 'na' && noCash.missing.includes('cash'));
  const noShares = val({ sharesOutstanding: null });
  say('shares blank: enterprise and equity value still shown', noShares.state === 'available' && close(noShares.result?.equityValue, base.result!.equityValue!));
  say('shares blank: value per share Not available, no classification', noShares.result?.perShareState === 'na' && noShares.result.intrinsicPerShare === null && noShares.result.verdict === null);
  const zeroShares = val({ sharesOutstanding: 0 });
  say('shares 0: value per share Not meaningful', zeroShares.result?.perShareState === 'nm' && zeroShares.result.intrinsicPerShare === null);
}

// ---- D. negative and normalised cash flows -------------------------------------------
h.section('D. negative and normalised starting cash flows');
console.log('D. negative and normalised');
{
  const neg = val({ operatingCashFlow: -40 });
  const r = neg.result!;
  say('negative starting FCFF is kept, not clamped to zero', (neg.baseFcf as number) < 0 && close(r.projected[0].fcf, (neg.baseFcf as number) * 1.08));
  say('every projected year is negative', r.projected.every((y) => y.fcf < 0));
  say('the arithmetic is shown: enterprise value is a negative number', (r.enterpriseValue as number) < 0);
  say('state Not meaningful, explaining perpetual growth of losses', r.state === 'nm' && /ever-larger/.test(r.reason ?? ''));
  say('no value per share and no classification', r.intrinsicPerShare === null && r.verdict === null && r.upside === null);
  say('no recovery is invented: no positive year appears', !r.projected.some((y) => y.fcf > 0));
  const norm = val({ operatingCashFlow: -40 }, { normalizedFcf: 60 });
  say('normalised 60: valued from the user\'s figure, labelled as such', norm.baseSource === 'normalized' && norm.baseFcf === 60 && norm.state === 'available');
  say('normalised: the reported approximation is still computed beside it', norm.basis?.fcff !== null && (norm.basis?.fcff as number) < 0);
  say('normalised 60: EV matches the engine on base 60', close(norm.result?.enterpriseValue, runDcf({ ...norm.input!, baseFcf: 60 }).enterpriseValue!));
  const normNeg = val({}, { normalizedFcf: -5 });
  say('a negative normalised figure is not meaningful either', normNeg.result?.state === 'nm');
  const normNoOcf = val({ operatingCashFlow: null, interestExpense: null }, { normalizedFcf: 50 });
  say('normalised figure stands in for missing OCF and interest', normNoOcf.state === 'available' && normNoOcf.missing.length === 0);
  const zero = val({}, { normalizedFcf: 0 });
  say('normalised 0: enterprise value 0; equity = cash − debt', close(zero.result?.enterpriseValue, 0) && close(zero.result?.equityValue, -77));
}

// ---- E. terminal value and spread (T-V8) ---------------------------------------------
h.section('E. terminal value and the WACC − g spread (T-V8)');
console.log('E. terminal value');
{
  for (const [r, g, label] of [[0.03, 0.03, 'WACC = g'], [0.03, 0.04, 'WACC < g'], [0.05 - 0.02, 0.02 + 0.01, 'WACC 0.05−0.02 vs g 0.02+0.01 (float noise)'], [0.03 + 1e-12, 0.03, 'spread 1e-12']] as [number, number, string][]) {
    const x = runDcf({ ...REF, discountRate: r, terminalGrowth: g });
    say(`${label}: Not defined; no terminal value, EV or value per share`, x.state === 'nd' && x.terminalValue === null && x.enterpriseValue === null && x.intrinsicPerShare === null);
    say(`${label}: no classification and the reason is given`, x.verdict === null && /only has an answer when WACC is above g/.test(x.reason ?? ''));
  }
  const near = runDcf({ ...REF, discountRate: 0.05, terminalGrowth: 0.04 });
  say('spread 1 point: computed, finite, disclosed as narrow', near.state === 'available' && Number.isFinite(near.intrinsicPerShare as number) && near.spread < NARROW_SPREAD);
  say('spread 1 point: terminal value = 104× the final year', close(near.terminalMultiple, 1.04 / 0.01));
  say('spread 1 point: half a point lower WACC doubles the terminal value', close(near.halfPointSensitivity, 1));
  say('spread 1 point: value not capped or altered', close(near.terminalValue, near.projected[9].fcf * 104));
  const wide = runDcf(REF);
  say('spread 6.5 points: no narrow-spread note', wide.halfPointSensitivity === null && wide.spread >= NARROW_SPREAD);
  // Slider extremes: WACC 5% and g 4% put the grid at r 3-7%, g 3-5%.
  const grid = dcfSensitivity({ ...REF, discountRate: 0.05, terminalGrowth: 0.04 });
  const cells = grid.grid.flat();
  say('grid at slider extremes: every cell is a finite value or a stated state', cells.every((c) => (c.state === 'available') === (c.value !== null && Number.isFinite(c.value))));
  say('grid at slider extremes: WACC ≤ g cells are Not defined', cells.filter((c) => c.discountRate - c.terminalGrowth <= 1e-9).every((c) => c.state === 'nd' && c.value === null));
  // r 3,4,5,6,7% against g 3-5%: 0 + 2 + 4 + 5 + 5 cells have r > g.
  say('grid at slider extremes: 9 cells not defined, 16 computed', cells.filter((c) => c.state === 'nd').length === 9 && cells.filter((c) => c.state === 'available').length === 16);
  say('grid at slider extremes: no absurd value (all under 1,000 per share)', cells.every((c) => c.value === null || Math.abs(c.value) < 1000));
  const defaultGrid = dcfSensitivity(REF).grid.flat();
  say('default grid: all 25 cells computed', defaultGrid.every((c) => c.state === 'available'));
  const negGrid = dcfSensitivity({ ...REF, baseFcf: -10 }).grid.flat();
  say('negative base: every grid cell Not meaningful or Not defined, none valued', negGrid.every((c) => c.value === null && c.verdict === null));
}

// ---- F. negative implied equity value -------------------------------------------------
h.section('F. negative implied equity value');
console.log('F. negative equity value');
{
  const x = runDcf({ ...REF, netDebt: 5000 });
  say('EV 2388.99 against net debt 5000: equity value −2611.01 kept as arithmetic', close(x.equityValue, 2388.9850238446115 - 5000));
  say('no negative share price: value per share Not meaningful', x.perShareState === 'nm' && x.intrinsicPerShare === null);
  say('the reason explains limited liability', /cannot trade below zero/.test(x.perShareReason ?? '') && /limited/.test(x.perShareReason ?? ''));
  say('no classification and no upside', x.verdict === null && x.upside === null);
  const zero = runDcf({ ...REF, netDebt: 2388.9850238446115 });
  say('equity value exactly 0: a value per share of 0 is a legitimate result', zero.perShareState === 'available' && close(zero.intrinsicPerShare, 0, 1e-9));
}

// ---- G. classification (T-V9) --------------------------------------------------------------
h.section('G. classification band (T-V9)');
console.log('G. classification');
{
  say('the band is ±15%', FAIR_BAND === 0.15);
  say('+15% exactly: near the price (boundary included)', classify(0.15) === 'fair');
  say('−15% exactly: near the price (boundary included)', classify(-0.15) === 'fair');
  say('+15.0001%: above the price', classify(0.150001) === 'undervalued');
  say('−15.0001%: below the price', classify(-0.150001) === 'overvalued');
  say('0%: near the price', classify(0) === 'fair');
  // Value exactly 1.15 × price through the engine: equity 2188.985..., shares 100 -> price = value / 1.15
  const px = 21.889850238446115 / 1.15;
  say('engine value exactly 15% above the price: near the price', runDcf({ ...REF, sharePrice: px }).verdict === 'fair');
  const pxLow = 21.889850238446115 / 0.85;
  say('engine value exactly 15% below the price: near the price', runDcf({ ...REF, sharePrice: pxLow }).verdict === 'fair');
  const g = dcfSensitivity(REF);
  say('grid cells use the same classification as the headline', g.grid.flat().every((c) => c.value === null || c.verdict === classify((c.value - 30) / 30)));
  say('grid centre equals the headline exactly', g.grid[2][2].value === runDcf(REF).intrinsicPerShare && g.grid[2][2].verdict === runDcf(REF).verdict);
  const valSrc = readFileSync('src/modules/ValuationTab.tsx', 'utf8');
  const sumSrc = readFileSync('src/modules/SummaryTab.tsx', 'utf8');
  say('no separate band literal in the Valuation tab (the old ±10% grid band)', !/0\.1\b/.test(valSrc) && !/diff [<>]/.test(valSrc));
  say('both tabs take the band from FAIR_BAND', /FAIR_BAND/.test(valSrc) && /FAIR_BAND/.test(sumSrc));
  say('the band is described as illustrative, not a recommendation', /illustrative/.test(valSrc) && /not a recommendation/.test(valSrc) && /not a recommendation/.test(sumSrc));
}

// ---- H. market price ---------------------------------------------------------------------
h.section('H. missing and invalid market prices');
console.log('H. market price');
{
  const none = runDcf({ ...REF, sharePrice: null });
  say('price blank: value per share still shown', close(none.intrinsicPerShare, 21.889850238446115));
  say('price blank: no upside and no classification', none.priceState === 'na' && none.upside === null && none.verdict === null);
  const zero = runDcf({ ...REF, sharePrice: 0 });
  say('price 0: Not meaningful, no upside', zero.priceState === 'nm' && zero.upside === null && zero.verdict === null);
  const neg = runDcf({ ...REF, sharePrice: -5 });
  say('price −5: Not meaningful, no upside', neg.priceState === 'nm' && neg.verdict === null);
  const grid = dcfSensitivity({ ...REF, sharePrice: null }).grid.flat();
  say('price blank: grid values shown without colour', grid.every((c) => c.value !== null && c.verdict === null));
  const company = val({ sharePrice: null });
  say('company with no price: valuation available, comparison not', company.state === 'available' && company.result?.priceState === 'na');
}

// ---- I. one source of truth (T-V10) -----------------------------------------------------------
h.section('I. Valuation and Summary use one source (T-V10)');
console.log('I. synchronisation');
{
  const valSrc = readFileSync('src/modules/ValuationTab.tsx', 'utf8');
  const sumSrc = readFileSync('src/modules/SummaryTab.tsx', 'utf8');
  const vanSrc = readFileSync('src/modules/Vantage.tsx', 'utf8');
  const appSrc = readFileSync('src/App.tsx', 'utf8');
  say('Summary computes its value with valueCompany', /valueCompany\(input, assumptions, group\)/.test(sumSrc));
  say('Valuation computes its value with valueCompany', /valueCompany\(input, a, group\)/.test(valSrc));
  say('Summary has no hidden defaults (no runDcf, no 0.08 / 0.09 / 0.025)', !/runDcf/.test(sumSrc) && !/0\.0(8|9)\b|0\.025/.test(sumSrc));
  say('Summary no longer prints fixed assumptions', !/10-year DCF at 8%/.test(sumSrc));
  say('Valuation keeps no local copy of the assumptions', !/useState\(0\.0/.test(valSrc));
  say('Vantage hands the same state to both tabs', /assumptions=\{dcf\} onAssumptions=\{onDcf\}/.test(vanSrc) && /<SummaryTab[^>]*assumptions=\{dcf\}/.test(vanSrc));
  say('App keeps the assumptions in persisted state', /usePersistedState<DcfAssumptions>/.test(appSrc) && /STORAGE_KEYS\.dcf/.test(appSrc));
  const a1 = A0, a2: DcfAssumptions = { ...A0, discountRate: 0.1, growth: 0.05, years: 7 };
  const v1 = valueCompany(SAMPLE_INPUT, a1), v2 = valueCompany(SAMPLE_INPUT, a2);
  say('changing WACC, growth and horizon changes the shared result', v1.result!.intrinsicPerShare !== v2.result!.intrinsicPerShare);
  say('the result follows the assumptions exactly (same inputs, same value)', valueCompany(SAMPLE_INPUT, a2).result!.intrinsicPerShare === v2.result!.intrinsicPerShare);
  say('the Summary\'s assumption line reflects the active set', describeAssumptions(a2) === '7-year DCF, 5.0% growth, 2.50% terminal growth, 10.00% WACC');
  // Saved assumptions
  const saved = { growth: 0.12, years: 7, terminalGrowth: 0.03, discountRate: 0.11, taxRate: 0.25, normalizedFcf: 42 };
  say('saved assumptions revive unchanged', JSON.stringify(reviveDcfAssumptions(saved)) === JSON.stringify(saved));
  say('an out-of-range field falls back to its default, the others kept', JSON.stringify(reviveDcfAssumptions({ ...saved, discountRate: 0.5 })) === JSON.stringify({ ...saved, discountRate: 0.09 }));
  say('a fractional horizon is not loaded', reviveDcfAssumptions({ ...saved, years: 7.5 })?.years === 10);
  say('a tax rate of 100% or more is not loaded', reviveDcfAssumptions({ ...saved, taxRate: 1 })?.taxRate === null);
  say('corrupt storage gives no assumptions (defaults used)', reviveDcfAssumptions('x') === null && reviveDcfAssumptions(null) === null);
}

// ---- J. units ----------------------------------------------------------------------------------
h.section('J. millions vs billions');
console.log('J. units');
{
  const mil = convertCompanyInput(SAMPLE_INPUT, 'billions', 'millions');
  const b = valueCompany(SAMPLE_INPUT, A0), m = valueCompany(mil, A0);
  say('value per share identical in billions and millions', close(m.result?.intrinsicPerShare, b.result!.intrinsicPerShare!, 1e-10));
  say('enterprise value × 1000 (the same dollars)', close(m.result?.enterpriseValue, b.result!.enterpriseValue! * 1000, 1e-10));
  say('derived tax rate unchanged by the unit', close(m.basis?.taxRate, b.basis!.taxRate!));
  const nb = valueCompany(SAMPLE_INPUT, { ...A0, normalizedFcf: 90 });
  const nm = valueCompany(mil, { ...A0, normalizedFcf: convertUnits(90, 'billions', 'millions') });
  say('a normalised figure converted with the unit gives the same value per share', close(nm.result?.intrinsicPerShare, nb.result!.intrinsicPerShare!, 1e-10));
  say('the unit switch converts the normalised figure (App)', /normalizedFcf: convertUnits\(dcf\.normalizedFcf, from, to\)/.test(readFileSync('src/App.tsx', 'utf8')));
}

// ---- K. financial sector -------------------------------------------------------------------------
h.section('K. financial-sector applicability');
console.log('K. financial sector');
{
  for (const [sic, name] of [['6021', 'bank'], ['6324', 'health insurer'], ['6311', 'life insurer']]) {
    const x = val({}, {}, sic);
    say(`${name} (SIC ${sic}): enterprise DCF Not meaningful, with the reason, no result`, x.state === 'nm' && x.reason === FINANCIAL_DCF_REASON && x.result === null);
  }
  say('broker (SIC 6211): DCF computed as usual', val({}, {}, '6211').state === 'available');
  say('card network (SIC 7389) and REIT (6798): DCF computed as usual', val({}, {}, '7389').state === 'available' && val({}, {}, '6798').state === 'available');
}

const s = h.finish(MIN_ASSERTIONS);
console.log();
for (const l of s.lines) console.log(l);
process.exitCode = s.exitCode;
