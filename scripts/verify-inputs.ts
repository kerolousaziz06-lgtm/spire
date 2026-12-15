// ============================================================
// verify-inputs.ts -- Phase 3C: input parsing, units and dates.
//
//   npm run verify:inputs
//
// Deterministic: no network, no clock (every "today" is fixed), no
// randomness. Time-zone cases set process.env.TZ explicitly. Exit codes as
// the other suites: 0 pass, 1 any failure or too few assertions, 2 could
// not run.
//
// Sections:
//   P  number parsing (CALCULATION_SPEC §8.1, T-V1), both number formats
//   E  empty versus zero, partial entries, field rules, percentages
//   F  formatters and unit labels (T-A1, T-V16)
//   U  unit conversion and economic value (§8.2)
//   M  M&A monetary scale
//   D  dates and runtime price age (§8.3, T-D2)
// ============================================================
import { readFileSync } from 'node:fs';
import { createHarness, EXIT_ABORTED } from './verify/harness';
import { decide, editString, fractionBetween, nonNegative, parseFinal, parseNumber, positive, anySign } from '../src/lib/numberInput';
import { fieldUnitLabel, fmtPerShare, fmtStatement, moneyUnitLabel, setDisplaySettings, editValue } from '../src/lib/format';
import { DEFAULT_DISPLAY, type DisplaySettings, type Units } from '../src/lib/settings';
import { convertCompanyInput, convertMnaState, convertUnits } from '../src/lib/units';
import { dupont, SAMPLE_INPUT, SAMPLE_UNITS, type CompanyInput } from '../src/lib/analysis';
import { runMna, type MnaCompany, type MnaDeal } from '../src/lib/mna';
import { runDcf } from '../src/lib/dcf';
import { ageOf, daysBetween, describeAge, isoOf, localToday, parseIsoDate, PRICE_STALE_DAYS } from '../src/lib/dates';
import { reviveFetched, scaleToDisplayUnits } from '../src/lib/tickerFetch';
import { latestPriceDate } from '../src/lib/screenerData';

const MIN_ASSERTIONS = 176;
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean) => console.log(`  ${h.check(name, ok)}  ${name}`);
const display = (p: Partial<DisplaySettings>) => setDisplaySettings({ ...DEFAULT_DISPLAY, ...p });
const close = (a: number, b: number, tol = 1e-12) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

// ---- P. parsing ------------------------------------------------------
h.section('P. number parsing (T-V1)');
console.log('P. number parsing');
const valueOf = (raw: string, o = {}) => { const r = parseNumber(raw, o); return r.kind === 'value' ? r.value : r.kind; };
const US: [string, number][] = [
  ['1500', 1500], ['1,500', 1500], ['1,500.00', 1500], ['$1,500', 1500], ['-1,500', -1500],
  ['-$1,500', -1500], ['$-1,500', -1500], ['(4,200)', -4200], ['($4,200)', -4200], ['−12.5', -12.5],
  ['331,839', 331839], ['1,234,567', 1234567], ['1,234,567.891', 1234567.891], ['  1,500  ', 1500],
  ['.5', 0.5], ['12.', 12], ['0', 0], ['0.045', 0.045], ['+5', 5], ['€1,500', 1500], ['£ 2,000', 2000],
  [' 1,500 ', 1500], ['$ 1,500', 1500],
];
for (const [raw, want] of US) say(`us "${raw}" -> ${want}`, valueOf(raw) === want);
const BAD = ['1,2345', '12,34,567', '1.2.3', '1,500.00.0', 'abc', '12a', '1e5', 'Infinity', 'NaN',
  '1 500', '--5', '(-5)', '5%', '$5%', '$$5', '1,500-', '0x10', '9'.repeat(400)];
for (const raw of BAD) {
  const r = parseNumber(raw);
  say(`us "${raw.length > 12 ? raw.slice(0, 12) + '…' : raw}" is invalid, not a number`, r.kind === 'invalid');
}
for (const raw of ['-', '$', '(', '-$', '1,', '1,2', '1,23', '(4,200', '.']) {
  say(`us "${raw}" is a partial entry while typing`, parseNumber(raw).kind === 'partial');
}
say('us "1,2" is invalid once finished', parseFinal('1,2').kind === 'invalid');
say('us "12,5" is invalid once finished (not a group of 3)', parseFinal('12,5').kind === 'invalid');
say('empty and blank are empty, not 0', parseNumber('').kind === 'empty' && parseNumber('   ').kind === 'empty');
say('the invalid message names the expected format', (() => { const r = parseNumber('1.2.3'); return r.kind === 'invalid' && r.message.includes('1,234.5'); })());

const EU: [string, number | string][] = [
  ['1.234,56', 1234.56], ['331,839', 331.839], ['(4,200)', -4.2], ['12,5', 12.5], ['1.234.567', 1234567],
  ['-1.500', -1500], ['€1.500,00', 1500], ['1,234,567', 'invalid'],
];
for (const [raw, want] of EU) say(`eu "${raw}" -> ${want}`, valueOf(raw, { format: 'eu' }) === want);
say('eu "−12.5" is not a number once finished', parseFinal('−12.5', { format: 'eu' }).kind === 'invalid');
say('percent "7.5" and "7.5%" read 7.5', valueOf('7.5', { percent: true }) === 7.5 && valueOf('7.5%', { percent: true }) === 7.5);
say('percent field refuses a currency symbol', parseNumber('$7.5', { percent: true }).kind === 'invalid');
say('configured symbol "C$" is accepted', valueOf('C$1,500', { currency: 'C$' }) === 1500);
say('"-0" reads as 0, not -0', Object.is(valueOf('-0'), 0));

// ---- E. empty / zero / rules / percent --------------------------------
h.section('E. empty versus zero, partial entries, field rules, percentages');
console.log('E. empty versus zero');
const d = (raw: string, o: Parameters<typeof decide>[1] = {}) => decide(raw, o);
say('optional field: empty commits null', JSON.stringify(d('', { allowEmpty: true })) === JSON.stringify({ action: 'commit', value: null }));
say('optional field: "0" commits 0, distinct from empty', JSON.stringify(d('0', { allowEmpty: true })) === JSON.stringify({ action: 'commit', value: 0 }));
say('required field: empty while typing waits (keeps the last value)', d('').action === 'wait');
say('required field: empty when finished is refused with a reason', (() => { const x = d('', { final: true }); return x.action === 'reject' && x.message === 'A value is required.'; })());
say('a partial entry never commits', d('1,2').action === 'wait' && d('-').action === 'wait' && d('(4,200').action === 'wait');
say('an unreadable entry is refused, never 0', d('abc').action === 'reject' && d('1.2.3').action === 'reject');
say('a negative in a non-negative field is refused', (() => { const x = d('-5', { validate: nonNegative }); return x.action === 'reject' && x.message === 'Cannot be negative.'; })());
say('a negative where allowed (earnings) commits', JSON.stringify(d('-1,500', { validate: anySign })) === JSON.stringify({ action: 'commit', value: -1500 }));
say('zero shares refused by the positive rule', d('0', { validate: positive }).action === 'reject');
say('parsing and the field rule are separate: "-5" parses fine', valueOf('-5') === -5);
say('percent "7.5" is stored as 0.075', JSON.stringify(d('7.5', { percent: true })) === JSON.stringify({ action: 'commit', value: 0.075 }));
say('percent "150" refused for a 0-100% field', d('150', { percent: true, validate: fractionBetween(0, 1) }).action === 'reject');
say('percent "100" accepted at the boundary', JSON.stringify(d('100', { percent: true, validate: fractionBetween(0, 1) })) === JSON.stringify({ action: 'commit', value: 1 }));
for (const v of [0.075, 0.06, 0.025, 0.0725, 0.33]) {
  const back = d(editString(v * 100), { percent: true });
  say(`percent round trip ${v}: shown "${editString(v * 100)}", stored again as ${v}`, back.action === 'commit' && back.value !== null && close(back.value, v, 1e-15));
}
for (const v of [391.035, 1e-7, 123456789.125, -4200, 0.045, 39.544]) {
  const us = parseNumber(editString(v, 'us'));
  const eu = parseNumber(editString(v, 'eu'), { format: 'eu' });
  say(`edit text for ${v} parses back unchanged (us "${editString(v, 'us')}", eu)`, us.kind === 'value' && us.value === v && eu.kind === 'value' && eu.value === v);
}
say('edit text never uses an exponent', !/e/i.test(editString(1e-7)) && !/e/i.test(editString(1e21)));
display({ numberFormat: 'eu' });
say('focused-field text follows the number format (eu: "391,035")', editValue(391.035) === '391,035');
display({});

// ---- F. formatters ----------------------------------------------------
h.section('F. formatters and unit labels (T-A1, T-V16)');
console.log('F. formatters');
display({});
say('T-A1: 132.175 in billions formats as "$132.2B"', fmtStatement(132.175) === '$132.2B');
say('negative statement money "-$4.2B"', fmtStatement(-4.2) === '-$4.2B');
say('no negative zero: -0.04 at 1 dp is "$0.0B"', fmtStatement(-0.04) === '$0.0B');
say('grouping: 3214.4 at 0 dp is "$3,214B"', fmtStatement(3214.4, 0) === '$3,214B');
say('per share keeps cents and no unit: "$214.70"', fmtPerShare(214.7) === '$214.70');
say('per share sensitivity cell at 0 dp: "$215"', fmtPerShare(214.7, 0) === '$215');
display({ units: 'millions' });
say('millions: suffix follows the setting ("$132.2M")', fmtStatement(132.175) === '$132.2M');
display({ units: 'thousands', currencySymbol: '€' });
say('thousands and €: "€1,500.0K"', fmtStatement(1500) === '€1,500.0K');
display({ numberFormat: 'eu' });
say('eu format: "$1.234,5B"', fmtStatement(1234.5) === '$1.234,5B');
display({});
say('unit labels: money "$B", shares "B sh", price "$/sh"',
  moneyUnitLabel() === '$B' && fieldUnitLabel('revenue') === '$B' && fieldUnitLabel('sharesOutstanding') === 'B sh' && fieldUnitLabel('sharePrice') === '$/sh');
say('non-finite money is a dash, not "NaN"', fmtStatement(NaN) === '—' && fmtPerShare(Infinity) === '—');
// T-V16: no hard-coded "$" or "B" left in the money output of these modules.
for (const f of ['src/modules/ValuationTab.tsx', 'src/modules/LboTab.tsx', 'src/modules/SummaryTab.tsx', 'src/modules/Mna.tsx', 'src/components/TickerFill.tsx']) {
  const src = readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\{\/\*)/.test(l)).join('\n');
  const hard = src.match(/\$\$\{|>\$\{|'-?\$'|toFixed\(\d\)\}?B\b|fmtMoney\(/g) ?? [];
  say(`T-V16: ${f.split('/').pop()} has no hard-coded currency or unit (${hard.length} found)`, hard.length === 0);
}

// ---- U. unit conversion -------------------------------------------------
h.section('U. unit conversion preserves economic value');
console.log('U. unit conversion');
const UNITS: Units[] = ['billions', 'millions', 'thousands'];
const DOLLARS: Record<Units, number> = { billions: 1e9, millions: 1e6, thousands: 1e3 };
say('391.035 billions -> 391,035 millions', convertUnits(391.035, 'billions', 'millions') === 391035);
say('391,035,000 thousands -> 391.035 billions', convertUnits(391035000, 'thousands', 'billions') === 391.035);
say('0.1 billions -> 100 millions exactly (no binary noise)', convertUnits(0.1, 'billions', 'millions') === 100);
for (const v of [391.035, 0.1, 39.544, -4.2, 1234567.891, 0.000123]) {
  let ok = true;
  for (const a of UNITS) for (const b of UNITS) {
    const there = convertUnits(v, a, b);
    if (convertUnits(there, b, a) !== v) ok = false;
    if (!close(there * DOLLARS[b], v * DOLLARS[a], 1e-14)) ok = false;
  }
  say(`${v}: every unit pair round-trips exactly and keeps its dollar value`, ok);
}
{
  let v = 39.544;
  for (let i = 0; i < 100; i++) v = convertUnits(convertUnits(convertUnits(v, 'billions', 'millions'), 'millions', 'thousands'), 'thousands', 'billions');
  say('100 cycles billions -> millions -> thousands -> billions: no drift', v === 39.544);
}
const S = convertCompanyInput(SAMPLE_INPUT, SAMPLE_UNITS, 'millions');
say('company: revenue x1000 in millions', S.revenue === (SAMPLE_INPUT.revenue as number) * 1000);
say('company: share price is per share and unchanged', S.sharePrice === SAMPLE_INPUT.sharePrice);
say('company: shares scale with money, so market cap keeps its dollar value',
  close((S.sharesOutstanding as number) * (S.sharePrice as number) * 1e6,
    (SAMPLE_INPUT.sharesOutstanding as number) * (SAMPLE_INPUT.sharePrice as number) * 1e9));
{
  const withNull: CompanyInput = { ...SAMPLE_INPUT, inventory: null };
  say('company: a blank stays blank (null), never 0', convertCompanyInput(withNull, 'billions', 'thousands').inventory === null);
  const back = convertCompanyInput(convertCompanyInput(SAMPLE_INPUT, 'billions', 'thousands'), 'thousands', 'billions');
  say('company: billions -> thousands -> billions returns every figure exactly',
    (Object.keys(SAMPLE_INPUT) as (keyof CompanyInput)[]).every((k) => back[k] === SAMPLE_INPUT[k]));
  const a = dupont(SAMPLE_INPUT), b = dupont(S);
  say('ratios unchanged by a unit change (DuPont ROE, margin, turnover)', !!a && !!b
    && close(a.roeReported!, b.roeReported!) && close(a.netMargin, b.netMargin) && close(a.assetTurnover, b.assetTurnover));
  const dcf = (c: CompanyInput) => runDcf({ baseFcf: (c.operatingCashFlow as number) - (c.capex as number), growth: 0.06, years: 10,
    terminalGrowth: 0.025, discountRate: 0.09, netDebt: (c.totalDebt as number) - (c.cash as number),
    sharesOutstanding: c.sharesOutstanding as number, sharePrice: c.sharePrice as number });
  const x = dcf(SAMPLE_INPUT), y = dcf(S);
  say('DCF value per share unchanged; enterprise value x1000 (same dollars)',
    close(x.intrinsicPerShare!, y.intrinsicPerShare!, 1e-10) && close(y.enterpriseValue!, x.enterpriseValue! * 1000, 1e-10));
}
display({ units: 'billions' });
{
  const dollars: CompanyInput = { ...SAMPLE_INPUT };
  for (const k of Object.keys(dollars) as (keyof CompanyInput)[]) {
    if (k !== 'sharePrice' && dollars[k] !== null) dollars[k] = (SAMPLE_INPUT[k] as number) * 1e9;
  }
  const inB = scaleToDisplayUnits(dollars);
  display({ units: 'millions' });
  const inM = scaleToDisplayUnits(dollars);
  say('a ticker fill in billions, converted to millions, equals a fill made in millions',
    (Object.keys(inB) as (keyof CompanyInput)[]).every((k) => {
      const a = convertCompanyInput(inB, 'billions', 'millions')[k], b = inM[k];
      return a === null ? b === null : close(a, b as number, 1e-14);
    }));
  display({});
}

// ---- M. M&A ---------------------------------------------------------
h.section('M. M&A monetary scale');
console.log('M. M&A');
const DEAL: MnaDeal = { offerPricePerShare: 25, pctStock: 0.5, pctCash: 0.3, pctDebt: 0.2,
  debtRate: 0.06, cashRate: 0.02, taxRate: 0.25, synergies: 0.2 };
const state = (acq: MnaCompany, tgt: MnaCompany, deal: MnaDeal) => ({
  acquirer: { label: 'A', company: acq }, target: { label: 'T', company: tgt }, deal });
const st = state({ netIncome: 5, sharesOutstanding: 1, sharePrice: 50 }, { netIncome: 1, sharesOutstanding: 0.5, sharePrice: 20 }, DEAL);
const r0 = runMna(st.acquirer.company, st.target.company, st.deal);
for (const to of ['millions', 'thousands'] as Units[]) {
  const c = convertMnaState(st, 'billions', to);
  const r1 = runMna(c.acquirer.company, c.target.company, c.deal);
  const f = to === 'millions' ? 1e3 : 1e6;
  say(`${to}: accretion and pro-forma EPS unchanged`, r0.accretion !== null && r1.accretion !== null
    && close(r0.accretion, r1.accretion, 1e-10) && close(r0.proFormaEps, r1.proFormaEps, 1e-10));
  say(`${to}: offer value and consideration scale by ${f} (same dollars)`, close(r1.offerValue, r0.offerValue * f, 1e-12)
    && close(r1.cashConsideration, r0.cashConsideration * f, 1e-12));
  say(`${to}: prices per share and rates are not converted`, c.deal.offerPricePerShare === 25 && c.deal.debtRate === 0.06
    && c.acquirer.company.sharePrice === 50 && c.target.company.sharePrice === 20);
  say(`${to}: synergies converted with the other aggregates`, c.deal.synergies === 0.2 * f);
  say(`${to}: breakeven offer price per share unchanged`, r0.breakevenOfferPrice !== null && r1.breakevenOfferPrice !== null
    && close(r0.breakevenOfferPrice, r1.breakevenOfferPrice, 1e-10));
}
{
  // The default deal was restated from 500/100 and 100/50 to 5/1 and 1/0.5
  // (billions). Every per-share and percentage outcome must be identical.
  const oldR = runMna({ netIncome: 500, sharesOutstanding: 100, sharePrice: 50 }, { netIncome: 100, sharesOutstanding: 50, sharePrice: 20 }, { ...DEAL, synergies: 0 });
  const newR = runMna({ netIncome: 5, sharesOutstanding: 1, sharePrice: 50 }, { netIncome: 1, sharesOutstanding: 0.5, sharePrice: 20 }, { ...DEAL, synergies: 0 });
  say('restated default deal: same accretion, EPS, premium and verdict', oldR.accretion !== null && newR.accretion !== null
    && close(oldR.accretion, newR.accretion, 1e-12) && close(oldR.proFormaEps, newR.proFormaEps, 1e-12)
    && close(oldR.premium, newR.premium, 1e-12) && oldR.verdict === newR.verdict);
  const src = readFileSync('src/modules/Mna.tsx', 'utf8');
  say('Mna.tsx defaults are the restated figures, declared in billions', /DEFAULT_MNA_UNITS = 'billions'/.test(src)
    && /netIncome: 5, sharesOutstanding: 1, sharePrice: 50/.test(src) && /netIncome: 1, sharesOutstanding: 0\.5, sharePrice: 20/.test(src));
}
display({});
say('M&A money reads with its unit: net income 132.175 -> "$132.2B"', fmtStatement(132.175) === '$132.2B');

// ---- D. dates -------------------------------------------------------
h.section('D. dates and runtime price age (T-D2)');
console.log('D. dates');
const day = (s: string) => parseIsoDate(s)!;
say('valid dates parse', !!parseIsoDate('2026-12-07') && !!parseIsoDate('2028-02-29') && !!parseIsoDate('2026-12-31'));
for (const bad of ['2026-02-29', '2026-13-01', '2026-00-10', '2026-12-32', '2026-04-31', '2026-12-7', '2026/12/07',
  '2026-12-07T00:00:00Z', '', ' 2026-12-07', 'yesterday']) {
  say(`invalid date "${bad}" is rejected`, parseIsoDate(bad) === null);
}
say('non-string dates are rejected', parseIsoDate(null) === null && parseIsoDate(20261207) === null && parseIsoDate(undefined) === null);
say('T-D2: asOf 2026-12-07 on 2026-12-20 is 13 days old and stale',
  JSON.stringify(ageOf('2026-12-07', day('2026-12-20'))) === JSON.stringify({ kind: 'ok', days: 13, stale: true }));
say(`${PRICE_STALE_DAYS} days old is not stale; ${PRICE_STALE_DAYS + 1} is`,
  ageOf('2026-12-13', day('2026-12-20')).kind === 'ok' && !(ageOf('2026-12-13', day('2026-12-20')) as { stale: boolean }).stale
  && (ageOf('2026-12-12', day('2026-12-20')) as { stale: boolean }).stale === true);
say('same day: 0 days, "today"', (ageOf('2026-12-20', day('2026-12-20')) as { days: number }).days === 0 && describeAge(0) === 'today');
say('a future date is flagged, not shown as fresh', JSON.stringify(ageOf('2026-12-21', day('2026-12-20'))) === JSON.stringify({ kind: 'future', days: 1 }));
say('missing date is "missing"', ageOf(null, day('2026-12-20')).kind === 'missing' && ageOf('', day('2026-12-20')).kind === 'missing');
say('malformed date is "invalid"', ageOf('2026-02-30', day('2026-12-20')).kind === 'invalid' && ageOf('12/07/2026', day('2026-12-20')).kind === 'invalid');
say('year boundary: 2026-12-31 to 2027-01-01 is 1 day', daysBetween(day('2026-12-31'), day('2027-01-01')) === 1);
say('leap day: 2028-02-28 to 2028-03-01 is 2 days', daysBetween(day('2028-02-28'), day('2028-03-01')) === 2);
say('across US daylight-saving changes, days stay whole', daysBetween(day('2026-03-07'), day('2026-03-09')) === 2
  && daysBetween(day('2026-10-31'), day('2026-11-02')) === 2);
{
  const saved = process.env.TZ;
  const instant = new Date(Date.UTC(2026, 11, 16, 3, 0));   // 03:00 UTC on 16 Dec
  process.env.TZ = 'America/New_York';
  const ny = localToday(instant);
  const naive = instant.toISOString().slice(0, 10);
  process.env.TZ = 'Asia/Tokyo';
  const tokyo = localToday(instant);
  process.env.TZ = saved;
  if (saved === undefined) delete process.env.TZ;
  say('"today" is the reader\'s calendar date: 22:00 on 15 Dec in New York', isoOf(ny) === '2026-12-15');
  say('... and 12:00 on 16 Dec in Tokyo', isoOf(tokyo) === '2026-12-16');
  say('... where the UTC date would have said 16 Dec for both', naive === '2026-12-16');
  say('a price dated 2026-12-15 is 0 days old in New York at that instant', (ageOf('2026-12-15', ny) as { days: number }).days === 0);
  say('date-only strings never shift with the time zone', daysBetween(day('2026-12-07'), day('2026-12-15')) === 8);
}
// Compatibility with both dataset shapes, and the frozen age ignored.
{
  const committed = JSON.parse(readFileSync('public/data/companies/AAPL.json', 'utf8'));
  const c = reviveFetched(committed);
  say('committed company file (with frozen ageDays 0) still loads', !!c && !!c.price && c.price.asOf === committed.meta.price.asOf);
  say('its age is worked out at reading time, not taken from the file',
    !!c?.price && committed.meta.price.ageDays === 0 && JSON.stringify(ageOf(c.price.asOf, day('2026-12-15'))) === JSON.stringify({ kind: 'ok', days: 8, stale: true }));
  const cand = { ...committed, meta: { ...committed.meta, referenceDate: '2026-12-15', sourceNotes: {},
    price: { value: 329.095, asOf: '2026-12-15', ageDays: 0 } } };
  say('candidate-shaped file (referenceDate, sourceNotes) loads', reviveFetched(cand)?.price?.asOf === '2026-12-15');
  const noAge = { ...committed, meta: { ...committed.meta, price: { value: 10, asOf: '2026-12-15' } } };
  say('a file without ageDays loads (the field is no longer needed)', reviveFetched(noAge)?.price?.value === 10);
  const badDate = { ...committed, meta: { ...committed.meta, price: { value: 10, asOf: '2026-15-40', ageDays: 0 } } };
  const b = reviveFetched(badDate);
  say('a price with an invalid date is not shown, and the note says why', !!b && b.price === null && !!b.priceNote && /date/.test(b.priceNote));
  const noDate = { ...committed, meta: { ...committed.meta, price: { value: 10 } } };
  const n = reviveFetched(noDate);
  say('a price with no date is not shown either', !!n && n.price === null && !!n.priceNote);
  say('Screener: latest price date found among candidate rows', latestPriceDate([{ price_as_of: '2026-12-12' }, { price_as_of: '2026-12-15' }, { price_as_of: null }]) === '2026-12-15');
  say('Screener: committed rows carry no price date, so none is claimed', latestPriceDate(JSON.parse(readFileSync('public/data/screener.json', 'utf8')).rows) === null);
  say('Screener: an invalid price date is ignored', latestPriceDate([{ price_as_of: '2026-13-01' }, { price_as_of: '2026-12-01' }]) === '2026-12-01');
}

const s = h.finish(MIN_ASSERTIONS);
console.log();
for (const l of s.lines) console.log(l);
process.exitCode = s.exitCode;
