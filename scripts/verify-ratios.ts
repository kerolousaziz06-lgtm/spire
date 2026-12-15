// ============================================================
// verify-ratios.ts -- Phase 3D: financial ratio correctness.
//
//   npm run verify:ratios
//
// Deterministic: fixtures only, plus the committed public/data files read
// from disk. No network, no clock, no randomness. Exit codes as the other
// suites: 0 pass, 1 any failure or too few assertions, 2 could not run.
//
// Every case checks the figure AND its interpretation state: a value that
// is not available, not meaningful or not defined must carry no number and
// no rating, and so can neither earn "strong" nor pass a Screener filter.
//
// Sections (CALCULATION_SPEC §1.1, §3, §9; TESTING_STRATEGY §5):
//   S  value states: no NaN or Infinity, no rating without a value
//   Q  negative equity: ratios (T-V2) and DuPont
//   R  reconciliation: negative equity is information, A = L + E (T-V3)
//   C  cash conversion and earnings/cash-flow signs (T-V4)
//   I  interest coverage and net interest income (T-V5)
//   O  ROIC tax proxy and invested capital (T-V6)
//   V  valuation multiples on non-positive denominators; legitimate zeros
//   F  financial-sector applicability by SIC (T-D5)
//   X  Screener: negative equity and financial rows in filters (T-S1)
//   P  peer samples and risk labels (§9.6, §9.9, D4)
// ============================================================
import { readFileSync } from 'node:fs';
import { createHarness, EXIT_ABORTED } from './verify/harness';
import {
  assessProfitability, assessLiquidity, assessLeverage, assessEfficiency, assessMultiples, assessQuality,
  dupont, reconcile, unratableFields, profitability, SAMPLE_INPUT,
  type CompanyInput, type Metric,
} from '../src/lib/analysis';
import { financialGroupOf, rateable, reviveProfile, FINANCIAL_REASON, GUIDELINE_NOTE, UNCLASSIFIED_REASON } from '../src/lib/financialSector';
import { descriptiveOnly, EMPTY_QUERY, markNotMeaningful, METRIC_BY_KEY, runQuery, type ScreenerRow } from '../src/lib/screener';
import { reviveRow, reviveSector } from '../src/lib/screenerData';
import { reviveFetched } from '../src/lib/tickerFetch';

const MIN_ASSERTIONS = 150;
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean) => console.log(`  ${h.check(name, ok)}  ${name}`);
const close = (a: number | null, b: number, tol = 1e-12) =>
  a !== null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

const all = (c: CompanyInput, group: Parameters<typeof financialGroupOf>[0] = null): Metric[] => {
  const ctx = { group: financialGroupOf(group) };
  return [...assessProfitability(c, ctx), ...assessLiquidity(c, ctx), ...assessLeverage(c, ctx),
    ...assessEfficiency(c, ctx), ...assessMultiples(c, ctx)];
};
const get = (ms: Metric[], k: string) => {
  const m = ms.find((x) => x.key === k);
  if (!m) throw new Error(`metric ${k} missing from the list`);
  return m;
};
const unrated = (m: Metric) => m.health === null && m.value === null;

// MCD-shaped (billions): equity -2.5, debt 40, net income 8.2, and a
// balance sheet that balances: 55 = 57.5 + (-2.5).
const MCD: CompanyInput = {
  revenue: 25.9, grossProfit: 14.7, operatingIncome: 11.6, netIncome: 8.2, interestExpense: 1.5,
  totalAssets: 55, currentAssets: 4.6, inventory: 0.05, cash: 1.1, totalLiabilities: 57.5,
  currentLiabilities: 3.9, totalDebt: 40, shareholdersEquity: -2.5,
  operatingCashFlow: 9.4, capex: 2.6, depreciationAmortization: 2.1,
  sharesOutstanding: 0.715, sharePrice: 290,
};

// ---- S. value states ----------------------------------------------------
h.section('S. value states');
console.log('S. value states');
{
  // A grid of awkward inputs: zeros, negatives and blanks in every field.
  const fields = Object.keys(SAMPLE_INPUT) as (keyof CompanyInput)[];
  let available = 0, bad: string[] = [], ratedAbsent: string[] = [], shown: string[] = [];
  for (const f of fields) {
    for (const v of [0, -1, null] as (number | null)[]) {
      for (const g of [null, '6021', '6324', '6211']) {
        for (const m of all({ ...SAMPLE_INPUT, [f]: v }, g)) {
          if (m.state === 'available') {
            available++;
            if (m.value === null || !Number.isFinite(m.value)) bad.push(`${f}=${v} ${m.key}`);
          } else {
            if (m.value !== null || m.health !== null) ratedAbsent.push(`${f}=${v} ${m.key}`);
          }
          if (/NaN|Infinity/.test(m.display + m.meaning)) shown.push(`${f}=${v} ${m.key}`);
        }
      }
    }
  }
  say(`every available value over ${available} grid cases is finite`, bad.length === 0);
  say('no metric outside "available" carries a value or a rating', ratedAbsent.length === 0);
  say('no display or meaning text shows NaN or Infinity', shown.length === 0);
  const blank = all({ ...SAMPLE_INPUT, netIncome: null });
  const roe = get(blank, 'roe');
  say('a missing input is Not available, naming it', roe.state === 'na' && !!roe.missing?.includes('netIncome') && /net income/.test(roe.reason ?? ''));
  say('a missing input is never replaced by zero (ROE has no value)', roe.value === null);
  say('the available-only lists omit it, as before Phase 3D', !profitability({ ...SAMPLE_INPUT, netIncome: null }).some((m) => m.key === 'roe'));
  const q = assessQuality(MCD);
  say('assessQuality covers profitability, liquidity, leverage and efficiency (15 metrics)', q.length === 15);
}

// ---- Q. negative equity (T-V2) --------------------------------------------
h.section('Q. negative equity (T-V2)');
console.log('Q. negative equity');
{
  const m = all(MCD);
  for (const k of ['roe', 'debtToEquity', 'pb']) {
    const x = get(m, k);
    say(`equity -2.5: ${k} is Not meaningful, unrated, with the reason`, x.state === 'nm' && unrated(x) && /equity is negative/.test(x.reason ?? ''));
  }
  say('equity -2.5: D/E no longer -16.0x "strong"', get(m, 'debtToEquity').verdict === 'n/m');
  for (const k of ['roa', 'debtToAssets', 'interestCoverage', 'netMargin', 'operatingMargin', 'grossMargin']) {
    const x = get(m, k);
    say(`equity -2.5: ${k} stays available and rated`, x.state === 'available' && x.health !== null);
  }
  say('equity -2.5: ROA = 8.2 / 55', close(get(m, 'roa').value, 8.2 / 55));
  say('equity -2.5: debt-to-assets = 40 / 55', close(get(m, 'debtToAssets').value, 40 / 55));
  const zero = all({ ...MCD, shareholdersEquity: 0, totalLiabilities: 55 });
  say('equity exactly 0: ROE, D/E and P/B are Not meaningful', ['roe', 'debtToEquity', 'pb'].every((k) => get(zero, k).state === 'nm'));
  const pos = all(SAMPLE_INPUT);
  say('positive equity unchanged: ROE = 94 / 57', close(get(pos, 'roe').value, 94 / 57) && get(pos, 'roe').health === 'good');
  say('positive equity unchanged: D/E = 107 / 57, rated', close(get(pos, 'debtToEquity').value, 107 / 57) && get(pos, 'debtToEquity').health === 'ok');
  const loss = all({ ...SAMPLE_INPUT, netIncome: -10 });
  say('a loss with positive equity: ROE is a real negative value, rated weak', close(get(loss, 'roe').value, -10 / 57) && get(loss, 'roe').health === 'bad');

  const dp = dupont(MCD);
  say('DuPont, equity -2.5: margin and turnover shown', !!dp && close(dp.netMargin, 8.2 / 25.9) && close(dp.assetTurnover, 25.9 / 55));
  say('DuPont, equity -2.5: equity multiplier and ROE not meaningful (null)', !!dp && dp.equityMultiplier === null && dp.roe === null && dp.roeReported === null);
  say('DuPont, equity -2.5: the reason is given', !!dp && /not meaningful/.test(dp.driver));
  const dps = dupont(SAMPLE_INPUT);
  say('DuPont, positive equity: margin x turnover x multiplier = ROE', !!dps && dps.roe !== null && close(dps.roe, 94 / 57, 1e-9));
}

// ---- R. reconciliation (T-V3) ----------------------------------------------
h.section('R. reconciliation (T-V3)');
console.log('R. reconciliation');
{
  const issues = reconcile(MCD);
  say('negative equity that balances: one information note', issues.filter((i) => i.severity === 'info').length === 1);
  say('negative equity that balances: no error', !issues.some((i) => i.severity === 'error'));
  say('information never withholds a rating', unratableFields(issues).size === 0);
  const q = assessQuality(MCD);
  const rated = q.filter((m) => m.health !== null);
  say(`negative equity: ${rated.length} rated metrics, enough for a verdict (>= 4)`, rated.length >= 4);
  const lie = { ...MCD, shareholdersEquity: 10 };
  const li = reconcile(lie);
  say('equity +10 typed with liabilities above assets: the identity error remains', li.some((i) => i.id === 'identity' && i.severity === 'error'));
  say('...and no negative-equity note claims the typed equity is negative', !li.some((i) => i.severity === 'info'));
  const noEq = reconcile({ ...MCD, shareholdersEquity: null });
  say('liabilities above assets with equity blank: information, not an error', noEq.some((i) => i.severity === 'info') && !noEq.some((i) => i.severity === 'error'));
  const unbalanced = reconcile({ ...SAMPLE_INPUT, shareholdersEquity: 80 });
  say('a positive-equity sheet off by more than 1%: identity error', unbalanced.some((i) => i.id === 'identity'));
  const within = reconcile({ ...SAMPLE_INPUT, shareholdersEquity: 57 + 365 * 0.009 });
  say('within the 1% tolerance: no identity error', !within.some((i) => i.id === 'identity'));
  const before = JSON.stringify(lie);
  reconcile(lie); assessQuality(lie);
  say('figures are never altered to make the sheet balance', JSON.stringify(lie) === before);
  const err = assessQuality(lie);
  say('an identity error withholds ratings that use equity', get(err, 'debtToEquity').health === null);
}

// ---- C. cash conversion (T-V4) ---------------------------------------------
h.section('C. cash conversion (T-V4)');
console.log('C. cash conversion');
{
  const cc = (ni: number, ocf: number) => get(all({ ...SAMPLE_INPUT, netIncome: ni, operatingCashFlow: ocf }), 'cashConversion');
  const both = cc(-5, -10);
  say('NI -5, OCF -10: Not meaningful, not "2.00x strong"', both.state === 'nm' && unrated(both));
  say('NI -5, OCF +10: Not meaningful', cc(-5, 10).state === 'nm');
  const cashless = cc(10, -5);
  say('NI +10, OCF -5: a real -0.50x, rated weak', close(cashless.value, -0.5) && cashless.health === 'bad');
  say('NI 0: Not defined', cc(0, 10).state === 'nd');
  say('NI +94, OCF +118: 1.26x, rated strong', close(cc(94, 118).value, 118 / 94) && cc(94, 118).health === 'good');
  const fcf = get(all({ ...SAMPLE_INPUT, operatingCashFlow: -20 }), 'fcfMargin');
  say('negative free cash flow stays a real negative margin, rated weak', close(fcf.value, (-20 - 10) / 391) && fcf.health === 'bad');
}

// ---- I. interest coverage (T-V5) --------------------------------------------
h.section('I. interest coverage (T-V5)');
console.log('I. interest coverage');
{
  const ic = (interest: number | null, debt: number | null, oi = 123) =>
    get(all({ ...SAMPLE_INPUT, interestExpense: interest, totalDebt: debt, operatingIncome: oi }), 'interestCoverage');
  const nii = ic(-1, 107);
  say('interest -1: Not meaningful (net interest income)', nii.state === 'nm' && unrated(nii));
  say('interest -1: labelled net interest income, not "no debt cost"', /net interest income/.test(nii.reason ?? '') && !/no debt cost/i.test(nii.display + nii.meaning));
  const none = ic(0, 0);
  say('interest 0, debt 0: "No interest expense", unrated', none.display === 'No interest expense' && unrated(none));
  say('interest 0, debt blank: "No interest expense", unrated', ic(0, null).display === 'No interest expense' && unrated(ic(0, null)));
  const odd = ic(0, 50);
  say('interest 0, debt 50: Not meaningful, check the figure', odd.state === 'nm' && /check the figure/.test(odd.reason ?? ''));
  const miss = ic(null, 107);
  say('interest blank: Not available, naming it', miss.state === 'na' && !!miss.missing?.includes('interestExpense'));
  say('interest 4: 123 / 4 = 30.75x, rated strong', close(ic(4, 107).value, 30.75) && ic(4, 107).health === 'good');
  const neg = ic(4, 107, -8);
  say('operating loss: coverage -2.0x is real and rated weak', close(neg.value, -2) && neg.health === 'bad');
}

// ---- O. ROIC (T-V6) -----------------------------------------------------------
h.section('O. ROIC (T-V6)');
console.log('O. ROIC');
{
  const roic = (c: Partial<CompanyInput>) => get(all({ ...SAMPLE_INPUT, ...c }), 'roic');
  const base = roic({});
  const t = 25 / 119;
  say('hand case: NOPAT 123 x (1 - 25/119) over invested capital 134', close(base.value, (123 * (1 - t)) / 134));
  say('the tax rate is disclosed as an approximation', /approximated as 21\.0%/.test(base.meaning) && /one-off/.test(base.meaning));
  // OI 100, interest 0, NI -20 -> t = 120/100 = 1.2
  const t12 = roic({ operatingIncome: 100, interestExpense: 0, netIncome: -20 });
  say('derived tax rate 120%: Not meaningful, unrated', t12.state === 'nm' && unrated(t12) && /120\.0%/.test(t12.reason ?? ''));
  say('derived tax rate negative (NI above pre-tax): Not meaningful', roic({ netIncome: 200 }).state === 'nm');
  say('pre-tax income <= 0: Not meaningful', roic({ operatingIncome: 4, interestExpense: 4 }).state === 'nm');
  const ic = roic({ totalDebt: 0, shareholdersEquity: 10, cash: 500 });
  say('invested capital <= 0: Not meaningful', ic.state === 'nm' && /Invested capital/.test(ic.reason ?? ''));
  const miss = roic({ interestExpense: null });
  say('interest blank: Not available, and no tax rate is assumed', miss.state === 'na' && /no rate is assumed/.test(miss.reason ?? ''));
  say('cash blank: Not available, never cash = 0', roic({ cash: null }).state === 'na');
  const negEq = roic({ shareholdersEquity: -5, totalDebt: 200, cash: 30, totalLiabilities: 370 });
  say('negative equity but positive invested capital (165): ROIC stays a value', close(negEq.value, (123 * (1 - t)) / 165));
  say('net interest income: pre-tax is OI + income, so ROIC still has a value', roic({ interestExpense: -2 }).state === 'available');
}

// ---- V. multiples and legitimate zeros ---------------------------------------
h.section('V. multiples and legitimate zeros');
console.log('V. multiples');
{
  const mult = (c: Partial<CompanyInput>, k: string) => get(all({ ...SAMPLE_INPUT, ...c }), k);
  say('P/E on a loss: Not meaningful, not "cheap"', mult({ netIncome: -50 }, 'pe').state === 'nm' && unrated(mult({ netIncome: -50 }, 'pe')));
  say('P/E on zero earnings: Not defined', mult({ netIncome: 0 }, 'pe').state === 'nd');
  say('EV/EBITDA on negative EBITDA: Not meaningful', mult({ operatingIncome: -20 }, 'evEbitda').state === 'nm');
  say('EV/EBITDA on zero EBITDA: Not defined', mult({ operatingIncome: -11 }, 'evEbitda').state === 'nd');
  say('EV/EBITDA with negative enterprise value: Not meaningful', mult({ cash: 5000 }, 'evEbitda').state === 'nm');
  say('P/B on negative equity: Not meaningful', mult({ shareholdersEquity: -1 }, 'pb').state === 'nm');
  say('P/S on zero revenue: Not defined', mult({ revenue: 0 }, 'ps').state === 'nd');
  say('share price 0: multiples Not meaningful, never P/E 0 "strong"', mult({ sharePrice: 0 }, 'pe').state === 'nm' && mult({ sharePrice: 0 }, 'pe').health === null);
  say('D&A blank: EV/EBITDA Not available, not estimated', mult({ depreciationAmortization: null }, 'evEbitda').state === 'na');
  say('hand case kept: P/E = 3496 / 94', close(mult({}, 'pe').value, 3496 / 94));
  const zeroDebt = mult({ totalDebt: 0, totalLiabilities: 308 }, 'debtToEquity');
  say('legitimate zero: debt 0 gives D/E 0.00x, available and rated', zeroDebt.state === 'available' && zeroDebt.value === 0 && zeroDebt.health === 'good');
  const noInv = mult({ inventory: 0 }, 'quickRatio');
  say('legitimate zero: inventory 0 gives a quick ratio', close(noInv.value, 153 / 176));
  say('revenue 0: margins Not defined', ['grossMargin', 'netMargin', 'fcfMargin'].every((k) => mult({ revenue: 0, grossProfit: 0 }, k).state === 'nd'));
  say('current liabilities 0: current ratio Not defined', mult({ currentLiabilities: 0 }, 'currentRatio').state === 'nd');
}

// ---- F. financial-sector applicability (T-D5) ---------------------------------
h.section('F. financial-sector applicability (T-D5)');
console.log('F. financial sector');
{
  const codes: [string | number | null, string | null][] = [
    ['6021', 'bank'], ['6022', 'bank'], ['6029', 'bank'], ['6036', 'bank'], [6021, 'bank'],
    ['6199', null], ['6141', null], ['6200', 'broker'], ['6211', 'broker'], ['6282', 'broker'],
    ['6311', 'insurer'], ['6324', 'insurer'], ['6331', 'insurer'], ['6411', 'insurer'],
    ['6798', null], ['7372', null], ['5812', null], [null, null], ['', null], ['abc', null],
  ];
  for (const [sic, want] of codes) say(`SIC ${JSON.stringify(sic)} -> ${want ?? 'standard'}`, financialGroupOf(sic) === want);

  // JPM-shaped bank: no current figures, gross profit or capex reported.
  const JPM: CompanyInput = {
    ...SAMPLE_INPUT, revenue: 203, grossProfit: 120, operatingIncome: 80, netIncome: 66, interestExpense: 90,
    totalAssets: 5092, totalLiabilities: 4720, shareholdersEquity: 372, totalDebt: 460, cash: 400,
    currentAssets: 1000, currentLiabilities: 900, inventory: 0, operatingCashFlow: -84, capex: 5,
    depreciationAmortization: 10, sharesOutstanding: 2.66, sharePrice: 315,
  };
  const bank = all(JPM, '6021');
  const bankNm = ['grossMargin', 'currentRatio', 'quickRatio', 'cashRatio', 'debtToEquity', 'evEbitda', 'fcfMargin', 'cashConversion'];
  for (const k of bankNm) {
    const x = get(bank, k);
    say(`bank: ${k} Not meaningful, with the reason`, x.state === 'nm' && unrated(x) && x.reason === FINANCIAL_REASON);
  }
  const rest = bank.filter((m) => m.state === 'available');
  say(`bank: the ${rest.length} remaining values are shown without a guideline rating`, rest.length > 0 && rest.every((m) => m.health === null && m.reason === GUIDELINE_NOTE));
  say('bank: no strong rating anywhere', !bank.some((m) => m.health === 'good'));
  say('bank: ROA still computed as a value (66 / 5092)', close(get(bank, 'roa').value, 66 / 5092));
  const ins = all(JPM, '6324');
  const insNm = ['grossMargin', 'currentRatio', 'quickRatio', 'cashRatio', 'evEbitda'];
  say('insurer (6324): gross margin, liquidity and EV/EBITDA Not meaningful', insNm.every((k) => get(ins, k).state === 'nm'));
  say('insurer: D/E, FCF margin and cash conversion are not suppressed', ['debtToEquity', 'fcfMargin'].every((k) => get(ins, k).state === 'available'));
  say('bank and insurer: no overall verdict (not rateable)', !rateable('bank') && !rateable('insurer'));
  const brokerUnclassified = all({ ...JPM, currentAssets: null, currentLiabilities: null }, '6211');
  say('broker with an unclassified balance sheet: liquidity Not meaningful, not "missing"',
    ['currentRatio', 'quickRatio', 'cashRatio'].every((k) => get(brokerUnclassified, k).state === 'nm' && get(brokerUnclassified, k).reason === UNCLASSIFIED_REASON));
  const brokerClassified = all(JPM, '6211');
  say('broker with current figures: liquidity rated as usual', get(brokerClassified, 'currentRatio').state === 'available' && get(brokerClassified, 'currentRatio').health !== null);
  say('a payment network (SIC 7389) keeps standard, rated metrics', get(all(JPM, '7389'), 'debtToEquity').health !== null);

  const committed = JSON.parse(readFileSync('public/data/companies/JPM.json', 'utf8'));
  const jpm = reviveFetched(committed);
  say('committed JPM file: SIC 6021 read, so bank rules apply', jpm?.sic === '6021' && financialGroupOf(jpm.sic) === 'bank');
  const real = all(jpm!.input, jpm!.sic);
  say('committed JPM: the eight bank-listed ratios are Not meaningful, not "Not available", although JPM files no gross profit or current figures',
    bankNm.every((k) => get(real, k).state === 'nm'));
  say('committed JPM: net margin, ROE and ROA are values without a rating', ['netMargin', 'roe', 'roa'].every((k) => get(real, k).state === 'available' && get(real, k).health === null));
  const noSic = reviveFetched({ ...committed, sic: undefined });
  say('a company file without SIC still loads (standard rules)', !!noSic && noSic.sic === null);
  say('saved profile: ticker and SIC revive', JSON.stringify(reviveProfile({ ticker: 'JPM', sic: '6021' })) === '{"ticker":"JPM","sic":"6021"}');
  say('saved profile: a corrupt SIC is dropped, the ticker kept', reviveProfile({ ticker: 'JPM', sic: 'x' })?.sic === null);
  say('saved profile: no ticker, no profile', reviveProfile({ sic: '6021' }) === null && reviveProfile(null) === null);
}

// ---- X. Screener (T-S1) ---------------------------------------------------------
h.section('X. Screener (T-S1)');
console.log('X. Screener');
{
  const raw = (t: string, o: Record<string, unknown>) => ({ ticker: t, name: t, sector: 'S', ...o });
  const load = (rows: Record<string, unknown>[]) =>
    rows.map((r) => markNotMeaningful(reviveRow(r) as ScreenerRow));
  const rows = load([
    raw('LEGACYNEG', { debt_to_equity: -116.5, roe: -26.2, roe_pct_in_sector: 0.1, market_cap: 1 }),
    raw('CANDNEG', { debt_to_equity: null, roe: null, negative_equity: true, market_cap: 1 }),
    raw('LOWDEBT', { debt_to_equity: 0.4, roe: 0.2, market_cap: 1 }),
    raw('NODEBT', { debt_to_equity: 0, roe: 0.1, market_cap: 1 }),
    raw('BANK', { debt_to_equity: 1.2, roe: 0.18, gross_margin: 0.5, ev_ebitda: 9, free_cash_flow: -5e9, sic: '6021', market_cap: 1 }),
    raw('INSURER', { debt_to_equity: 0.7, roe: 0.15, ev_ebitda: 13, sic: '6324', market_cap: 1 }),
  ]);
  const by = (t: string) => rows.find((r) => r.ticker === t)!;
  say('legacy row with D/E -116.5: recognised as negative equity', by('LEGACYNEG').negative_equity);
  say('legacy negative equity: D/E and ROE removed, marked n/m', by('LEGACYNEG').debt_to_equity === null && by('LEGACYNEG').roe === null && !!by('LEGACYNEG').not_meaningful.debt_to_equity);
  say('legacy negative equity: no ROE percentile', by('LEGACYNEG').roe_pct_in_sector === null);
  say('candidate row: the negative_equity flag is honoured', by('CANDNEG').negative_equity && !!by('CANDNEG').not_meaningful.roe);
  const maxDe = runQuery(rows, { ...EMPTY_QUERY, filters: [{ metric: 'debt_to_equity', min: null, max: 1 }] });
  say('max D/E 1: exactly the real values at or below 1 pass (insurer D/E is not suppressed)', maxDe.map((r) => r.ticker).sort().join(',') === 'INSURER,LOWDEBT,NODEBT');
  say('max D/E 1: negative equity no longer passes as "low leverage"', !maxDe.some((r) => r.negative_equity));
  say('max D/E 1: a bank D/E is not meaningful, so it does not pass', !maxDe.some((r) => r.ticker === 'BANK'));
  say('legitimate zero D/E passes a maximum filter', maxDe.some((r) => r.ticker === 'NODEBT'));
  const minRoe = runQuery(rows, { ...EMPTY_QUERY, filters: [{ metric: 'roe', min: 0, max: null }] });
  say('min ROE 0: negative-equity rows excluded', !minRoe.some((r) => r.negative_equity));
  const sorted = runQuery(rows, { ...EMPTY_QUERY, sortBy: 'debt_to_equity', sortDir: 'asc' });
  say('sorting by D/E: the 3 not-meaningful rows sort last', sorted.slice(-3).every((r) => r.debt_to_equity === null) && sorted.slice(0, 3).every((r) => r.debt_to_equity !== null));
  say('bank row: gross margin, D/E, EV/EBITDA and FCF n/m', ['gross_margin', 'debt_to_equity', 'ev_ebitda', 'free_cash_flow'].every((k) => by('BANK')[k as 'roe'] === null && !!by('BANK').not_meaningful[k as 'roe']));
  say('bank row: ROE kept (not on the bank list)', by('BANK').roe === 0.18);
  say('insurer row: EV/EBITDA n/m, D/E kept', by('INSURER').ev_ebitda === null && by('INSURER').debt_to_equity === 0.7);
  const maxEv = runQuery(rows, { ...EMPTY_QUERY, filters: [{ metric: 'ev_ebitda', min: null, max: 20 }] });
  say('max EV/EBITDA 20: bank and insurer excluded', maxEv.length === 0);

  const committed = JSON.parse(readFileSync('public/data/screener.json', 'utf8')).rows as Record<string, unknown>[];
  const live = load(committed);
  say('committed data: no negative D/E survives loading', !live.some((r) => r.debt_to_equity !== null && r.debt_to_equity < 0));
  const neg = live.filter((r) => r.negative_equity).map((r) => r.ticker).sort().join(',');
  say(`committed data: the 11 audited negative-equity companies are flagged (${neg})`, neg === 'ABBV,BKNG,CAH,HCA,LOW,MCD,MCK,MO,ORLY,PM,SBUX');
  say('committed data: rows carry no SIC (pre-Phase 3D export)', live.every((r) => r.sic === null));
}

// ---- P. peer samples and risk labels ---------------------------------------------
h.section('P. peer samples and risk labels');
console.log('P. peers and labels');
{
  const cand = reviveSector({ sector: 'Consumer Defensive', companies: 7, with_ev_ebitda: 7, with_pe: 7, with_ps: 7, small_sample: ['ev_ebitda', 'pe', 'ps'], ev_ebitda_median: 12 })!;
  say('candidate sector of 7: small-sample flag read', descriptiveOnly(cand, 'pe', cand.with_pe));
  const big = reviveSector({ sector: 'Healthcare', companies: 44, with_ev_ebitda: 39, with_pe: 39, small_sample: [] })!;
  say('candidate sector of 44: not a small sample', !descriptiveOnly(big, 'pe', big.with_pe));
  const legacy = reviveSector({ sector: 'Industrials', companies: 11, with_ev_ebitda: 9, pe_median: 20 })!;
  say('legacy sector: 9 eligible EV/EBITDA is a small sample', descriptiveOnly(legacy, 'ev_ebitda', legacy.with_ev_ebitda));
  say('legacy sector: an unknown P/E count is descriptive only', legacy.with_pe === null && descriptiveOnly(legacy, 'pe', legacy.with_pe));
  say('legacy sector: no small_sample array is read as unknown, not as none', legacy.small_sample === null);
  const legacyBig = reviveSector({ sector: 'Healthcare', companies: 44, with_ev_ebitda: 30 })!;
  say('legacy sector: 30 eligible EV/EBITDA supports a comparison', !descriptiveOnly(legacyBig, 'ev_ebitda', 30));
  const committedSectors = JSON.parse(readFileSync('public/data/sectors.json', 'utf8')).sectors as unknown[];
  say('committed sectors.json revives (no eligible counts beyond EV/EBITDA)', committedSectors.map(reviveSector).every((s) => !!s && s.with_pe === null));

  const beta = METRIC_BY_KEY.beta_vs_universe, vol = METRIC_BY_KEY.annual_volatility;
  say('beta label names its benchmark (Spire universe)', /Spire universe/.test(beta.label));
  say('beta meaning: equal-weighted universe, not the S&P 500', /equal-weighted/.test(beta.meaning) && /not the S&P 500/.test(beta.meaning));
  say('beta meaning: about two years', /two years/.test(beta.meaning));
  say('volatility label and meaning: two years of daily returns, annualised by √252', /2y daily/.test(vol.label) && /√252/.test(vol.meaning) && /two years/.test(vol.meaning));
  const src = ['src/lib/screener.ts', 'src/modules/Screener.tsx'].map((p) => readFileSync(p, 'utf8')).join('\n');
  say('no source text calls beta a market or S&P 500 measure', !/beta[^\n]*(vs|against) the (S&P|market)/i.test(src));
  const scr = readFileSync('src/modules/Screener.tsx', 'utf8');
  say('outdated guidance "Percentages are fractions here" removed', !/fractions here/.test(scr) && /15 means 15%/.test(scr));
}

const s = h.finish(MIN_ASSERTIONS);
console.log();
for (const l of s.lines) console.log(l);
process.exitCode = s.exitCode;
