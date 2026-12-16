// ============================================================
// verify-data-selftest.ts -- do the data checks catch what they claim to?
//
//   npm run verify:data
//
// Two parts, both deterministic and offline:
//
//   1. scripts/verify/data-checks.ts against synthetic datasets. A small
//      valid dataset must pass every rule; then each known fault from the
//      Phase 1 audit is injected into a copy, one at a time, and the rule
//      meant to catch it must fail (and the run must exit 1). A validator
//      that passed everything would fail here.
//   2. api/_lib/mapCompany.ts on fixture rows: the company-file side of
//      the staleness, basis and derivation rules.
//
// The database side (TTM view, resolver) is covered by
// ingest/test_pipeline.py, which needs Postgres.
// ============================================================
import { createHarness, EXIT_ABORTED, EXIT_FAIL, EXIT_PASS } from './verify/harness';
import { expectedChecks, validate, type Dataset, type Row } from './verify/data-checks';
import { blankFlows, CASES, dataset, REF, registryOf, UNIVERSE, type Lifecycle } from './verify/fixture-dataset';
import { mapCompany, type FactRow } from '../api/_lib/mapCompany';

const MIN_ASSERTIONS = 92;
// An exception means verification did not run, not that it passed or failed.
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean) => console.log(`  ${h.check(name, ok)}  ${name}`);

function run(d: Dataset, extra: Partial<Parameters<typeof validate>[1]> = {}) {
  const opt = { universe: UNIVERSE, cases: CASES, ...extra };
  const s = validate(d, opt).finish(expectedChecks(opt));
  return { s, failed: new Set(s.failures.map((f) => f.name)) };
}

console.log('1. data checks on synthetic datasets');
h.section('1. data checks catch each known fault');
{
  const { s } = run(dataset());
  say('valid dataset passes every rule', s.exitCode === EXIT_PASS && s.failed === 0);
  if (s.failed) for (const f of s.failures) console.log(`          ${f.name}`);
  say('valid dataset records the expected number of rules', s.total === expectedChecks({}));
  const sectorSolo = dataset().screener.rows.find((r) => r.ticker === 'EEE')!;
  say('a sector of one gets no in-sector percentile', sectorSolo.net_margin_pct_in_sector === null);
}

// Each fault: [what, which rule must fail, how to break a valid dataset].
type Fault = [string, string, (d: Dataset) => void];
const R = (d: Dataset, t: string) => d.screener.rows.find((r) => r.ticker === t)!;
const C = (d: Dataset, t: string) => d.companies.get(t)!;
const faults: Fault[] = [
  ['negative debt-to-equity exported (audit S1)', 'no negative debt-to-equity is exported',
    (d) => { const r = R(d, 'AAA'); r.equity = -500; r.debt_to_equity = r.total_debt / r.equity; }],
  ['ROE on negative equity', 'equity <= 0: no D/E, no ROE, no ROE rank, flagged',
    (d) => { const r = R(d, 'AAA'); r.equity = -500; r.debt_to_equity = null; r.roe = -0.2; r.negative_equity = true; }],
  ['negative equity not flagged', 'equity <= 0: no D/E, no ROE, no ROE rank, flagged',
    (d) => { const r = R(d, 'AAA'); r.equity = 0; r.debt_to_equity = null; r.roe = null; r.roe_pct_in_sector = null; }],
  ['stale TTM window behind a current reference (audit D1)', 'TTM windows within 400 days of the reference date',
    (d) => { R(d, 'BBB').net_income_as_of = '2014-03-31'; }],
  ['company stopped filing', 'reference date within 400 days of the export date',
    (d) => { R(d, 'BBB').reference_date = '2024-06-30'; }],
  ['stale debt in D/E', 'balance dates within 400 days of the reference date',
    (d) => { R(d, 'CCC').debt_equity_as_of = '2019-12-31'; }],
  ['stale value in a company file', 'company files: every value within 400 days of the reference date',
    (d) => { C(d, 'CCC').meta.asOf.netIncome = '2011-12-31'; }],
  ['Screener uses an input the company file withholds as stale', 'no Screener metric uses an input the company file withholds as stale',
    (d) => { const c = C(d, 'AAA'); c.input.netIncome = null; delete c.meta.asOf.netIncome;
      c.meta.blanked.push({ field: 'netIncome', reason: 'last reported 2014-03-31, 4566 days behind the rest of the filing' }); }],
  ['different reference dates in the two exports', 'one reference date per company in both exports',
    (d) => { C(d, 'DDD').meta.referenceDate = '2026-10-31'; }],
  ['different revenue for the same TTM in the two exports', 'same figure in both exports wherever both carry it on the same basis',
    (d) => { C(d, 'DDD').input.revenue = 123; }],
  ['three quarters sold as TTM', 'TTM window spans 350-380 days (four quarters)',
    (d) => { R(d, 'AAA').flows_from = '2026-01-01'; }],
  ['five quarters summed (overlap)', 'TTM window spans 350-380 days (four quarters)',
    (d) => { R(d, 'AAA').flows_from = '2025-07-01'; }],
  ['ratio not computed from its inputs', 'every ratio recomputes from its exported inputs (rel. tol. 1e-9)',
    (d) => { R(d, 'BBB').net_margin *= 1.01; }],
  ['ROE pairs net income with a balance a year away', 'every ratio recomputes from its exported inputs (rel. tol. 1e-9)',
    (d) => { R(d, 'BBB').balance_as_of = '2025-09-30'; }],
  ['P/E on a loss', 'every ratio recomputes from its exported inputs (rel. tol. 1e-9)',
    (d) => { const r = R(d, 'BBB'); r.net_income = -5; r.net_margin = -5 / r.revenue; r.roe = -5 / r.equity; r.roa = -5 / r.total_assets; r.pe = r.market_cap / -5; }],
  ['ratio without its window date', 'flow metrics carry the reference date and the date of their TTM window',
    (d) => { R(d, 'CCC').cash_flow_as_of = null; }],
  ['market metric without a price date', 'market metrics carry the price date',
    (d) => { R(d, 'CCC').price_as_of = null; }],
  ['gross margin without basis', 'gross margin says whether gross profit was reported or derived',
    (d) => { R(d, 'CCC').gross_profit_basis = null; }],
  ['unexplained unavailable input', 'every unavailable input carries a reason',
    (d) => { R(d, 'CCC').input_status = { revenue: 'missing for some reason' }; }],
  ['company-file value without a date', 'company files: reference date and a date for every value',
    (d) => { delete C(d, 'AAA').meta.asOf.cash; }],
  ['field both withheld and present', 'company files: reference date and a date for every value',
    (d) => { C(d, 'AAA').meta.blanked.push({ field: 'grossProfit', reason: 'not reported' }); }],
  ['CAGR over four years (missing fiscal year, audit D3)', '3-year CAGR spans 1050-1140 days',
    (d) => { const g = d.growth.rows.find((x) => x.ticker === 'AAA' && x.cagr_3y !== null)!; g.revenue_3y_ago_end = '2021-12-31'; }],
  ['YoY across a missing year', 'YoY growth compares fiscal years 335-395 days apart',
    (d) => { const g = d.growth.rows.find((x) => x.ticker === 'AAA' && x.period_end === '2025-12-31')!; g.prev_period_end = '2023-12-31'; }],
  ['duplicate fiscal year in growth', 'one growth row per company and fiscal year end',
    (d) => { d.growth.rows.push({ ...d.growth.rows[0] }); }],
  ['sector median from two observations', 'sector medians use eligible observations only, and only where >= 3',
    (d) => { const s = d.sectors.sectors[0]; s.pe_median = 12; for (const r of d.screener.rows.filter((x) => x.sector === 'Tech').slice(0, 2)) r.pe = null; }],
  ['sector count includes ineligible rows', 'sector table: one row per sector of at least 3 companies, counts match',
    (d) => { d.sectors.sectors[0].with_ev_ebitda += 1; }],
  ['percentile diluted by NULL peers', 'in-sector percentiles rank eligible peers only, and only where >= 3',
    (d) => { R(d, 'AAA').net_margin_pct_in_sector = 0.25; }],
  ['percentile for a sector of one', 'in-sector percentiles rank eligible peers only, and only where >= 3',
    (d) => { R(d, 'EEE').net_margin_pct_in_sector = 0; }],
  ['company dropped from the universe', 'universe matches the registry: every active company published or quarantined, nothing else published',
    (d) => { d.screener.rows.splice(4, 1); d.companies.delete('EEE'); }],
  ['company file missing', 'every screener row has a company file',
    (d) => { d.companies.delete('DDD'); }],
  ['Phase 1 case still stale', 'each stale Phase 1 input is now current or explicitly withheld',
    (d) => { C(d, 'AAA').meta.asOf.netIncome = '2014-03-31'; }],
  ['Phase 1 case blank with no reason', 'each stale Phase 1 input is now current or explicitly withheld',
    (d) => { const c = C(d, 'AAA'); c.input.netIncome = null; delete c.meta.asOf.netIncome; }],
  // Market data (Phase 3B finalisation): a failed upstream fetch must not
  // publish, and an old price must not pass for a current one.
  ['market data fetch failed: no prices at all', 'a price observed within 7 days of the export, for at least 95% of companies',
    (d) => { for (const r of d.screener.rows) { r.price_as_of = null; r.market_cap = null; } }],
  ['prices retained from a month ago presented as current', 'a price observed within 7 days of the export, for at least 95% of companies',
    (d) => { for (const r of d.screener.rows) r.price_as_of = '2026-11-15'; }],
  ['price dated after the export', 'no market date after the export date',
    (d) => { R(d, 'BBB').price_as_of = '2026-12-20'; }],
  ['sector classification lost (market fetch failed)', 'a sector for at least 95% of companies',
    (d) => { for (const r of d.screener.rows) r.sector = null; }],
  ['volatility and beta lost (price history failed)', 'volatility and beta for at least 95% of companies',
    (d) => { for (const r of d.screener.rows) { r.annual_volatility = null; r.beta_vs_universe = null; } }],
  ['company-file price age misreported', 'company files: price date and age agree with the Screener and the export date',
    (d) => { C(d, 'CCC').meta.price!.ageDays = 30; }],
  ['substituted source without its evidence', 'substituted sources carry their method and evidence, the same in both exports',
    (d) => { R(d, 'AAA').source_notes = { net_income: { tag: 'us-gaap:ProfitLoss', method: 'eps_verified', note: '' } }; }],
  ['substituted source missing from the company file', 'substituted sources carry their method and evidence, the same in both exports',
    (d) => { R(d, 'AAA').source_notes = { net_income: { tag: 'us-gaap:ProfitLoss', method: 'eps_verified', note: 'equals EPS x shares' } }; }],
  ['small sector sample not flagged', 'statistics from 3-9 eligible companies are flagged as small samples, and only those',
    (d) => { d.sectors.sectors[0].small_sample = []; }],
];
for (const [what, ruleName, breakIt] of faults) {
  const d = dataset();
  breakIt(d);
  const { s, failed } = run(d);
  say(`catches: ${what}`, s.exitCode === EXIT_FAIL && failed.has(ruleName));
  if (!failed.has(ruleName)) console.log(`          expected "${ruleName}" to fail; failed: ${[...failed].join(' | ') || 'nothing'}`);
}
{
  const base = dataset();
  const d = dataset();
  d.screener.rows.splice(0, 1);
  d.companies.delete('AAA');
  const { failed } = run(d, { baseline: base, universe: UNIVERSE.slice(1) });
  say('catches: company lost against the baseline with no recorded outcome',
    failed.has('no company lost against the baseline without a recorded lifecycle outcome'));
}
{
  // Decision C9 (Phase 3I): a processed company with no current revenue,
  // net income or market cap is published, blank with reasons, and the
  // gate passes it. Leaving it out of either export is still refused.
  const blank = () => dataset((rows) => blankFlows(rows.find((r) => r.ticker === 'DDD')!));
  const ok = run(blank());
  say('C9: a company published with its flows blank and reasons given passes the gate', ok.s.exitCode === EXIT_PASS);
  if (ok.s.failed) for (const f of ok.s.failures) console.log(`          ${f.name}`);
  const d = blank();
  say('C9: ...its Screener row and company file both exist, figures blank',
    d.screener.rows.some((r) => r.ticker === 'DDD' && r.revenue === null && r.market_cap === null)
    && d.companies.get('DDD')?.input.revenue === null
    && !!d.companies.get('DDD')?.meta.blanked.some((x) => x.field === 'revenue' && x.reason));
  const noFile = blank(); noFile.companies.delete('DDD');
  say('C9: the same company with no company file is refused (the old export_static skip)',
    (({ s, failed }) => s.exitCode === EXIT_FAIL && failed.has('every screener row has a company file'))(run(noFile)));
  const noRow = blank(); noRow.screener.rows = noRow.screener.rows.filter((r) => r.ticker !== 'DDD');
  say('C9: the same company with no Screener row is refused (the old Screener filter)',
    run(noRow).failed.has('the Screener, company files and index hold exactly the processed companies'));
  // Resolver rule 7: a contradicted revenue mapping is withheld as
  // 'unresolved' -- a stated code, not a gap the gate tolerates silently.
  const unres = () => dataset((rows) => { const r = rows.find((x) => x.ticker === 'DDD')!; blankFlows(r);
    r.input_status = { ...(r.input_status as object), revenue: 'unresolved' }; });
  const okU = run(unres());
  say('rule 7: revenue withheld as "unresolved" (contradicted mapping) passes as a stated reason', okU.s.exitCode === EXIT_PASS);
  if (okU.s.failed) for (const f of okU.s.failures) console.log(`          ${f.name}`);
  const badU = dataset((rows) => { const r = rows.find((x) => x.ticker === 'DDD')!; blankFlows(r);
    r.input_status = { ...(r.input_status as object), revenue: 'unresolved: mapping' }; });
  say('rule 7: a free-text variant of the code is still refused', run(badU).s.exitCode === EXIT_FAIL);
}
{
  const { s } = run(dataset(), { cases: [] });
  say('an empty regression list fails rather than passing vacuously', s.exitCode === EXIT_FAIL);
}
{
  // Partial market coverage within tolerance publishes; beyond it does not.
  const noPrice = (r: Row) => { r.price_as_of = null; r.market_cap = null; r.pe = null; r.ps = null;
    r.ev_ebitda = null; r.ev_revenue = null; r.enterprise_value = null; };
  const wide = (n: number) => dataset((rows) => rows.slice(-n).forEach(noPrice), 15);
  const all = wide(1).screener.rows.map((r) => r.ticker as string);
  const one = run(wide(1), { universe: all });
  say('one of 20 companies without a price (95%): partial coverage, passes', one.s.exitCode === EXIT_PASS);
  if (one.s.failed) for (const f of one.s.failures) console.log(`          ${f.name}`);
  const two = run(wide(2), { universe: all });
  say('two of 20 without a price (90%): failed fetch, does not pass',
    two.failed.has('a price observed within 7 days of the export, for at least 95% of companies'));
}

// ------------------------------------------------------------------
// 1b. Universe lifecycle (ingest/universe.py, DATA_COVERAGE_SPEC §6.1, §6.5)
// ------------------------------------------------------------------
console.log('\n1b. universe lifecycle');
h.section('1b. universe lifecycle and quarantine');
{
  const UNIV = {
    reconcile: 'universe.json records every registry company once, with an outcome its status allows',
    published: 'the Screener, company files and index hold exactly the processed companies',
    ceiling: 'held-back companies within 2% of the expected universe, each with its reason',
    inactive: 'inactive companies: dated evidence, nothing current, last published file archived unchanged',
    lost: 'no company lost against the baseline without a recorded lifecycle outcome',
    registry: 'universe matches the registry: every active company published or quarantined, nothing else published',
  };
  const q = (reason = 'unmapped', detail = 'not in SEC ticker map'): Partial<import('./verify/data-checks').UniverseRow> =>
    ({ outcome: 'quarantined', reason, detail });
  const gone = { registry_status: 'inactive', outcome: 'inactive', reason: 'acquired; delisted',
    detail: 'acquired; delisted', since: '2026-12-02', evidence: '8-K items 2.01/3.01; Form 25-NSE; Form 15-12G' };
  const runL = (lc: Lifecycle, wide = 0, extra: Partial<Parameters<typeof validate>[1]> = {},
                breakIt?: (d: Dataset) => void) => {
    const d = dataset(undefined, wide, lc);
    const registry = registryOf(d);       // the registry, before any fault
    breakIt?.(d);
    return run(d, { universe: registry, ...extra });
  };
  const passes = (r: ReturnType<typeof run>) => r.s.exitCode === EXIT_PASS;
  const show = (r: ReturnType<typeof run>) => { if (r.s.failed) for (const f of r.s.failures) console.log(`          ${f.name}`); };

  // 155 expected companies: 2% allows 3 held back.
  const one = runL({ F001: q() }, 150);
  say('a single missing ticker mapping is quarantined; the rest publish', passes(one)); show(one);
  const three = runL({ F001: q(), F002: q('retrieval_failed', 'SEC returned nothing'), F003: q('incomplete_history', 'shell') }, 150);
  say('three held back of 155 (at the 2% ceiling) publishes', passes(three)); show(three);
  const c8 = runL({ F001: q('truncated_history', 'periodic report 0000000001-26-000003 has no facts'),
    F002: q('history_unverified', 'cited accession not filed by this company') }, 150);
  say('C8: truncated_history and history_unverified are recognised quarantine reasons', passes(c8)); show(c8);
  say('C8: ...and they count against the 2% ceiling like any other',
    runL({ F001: q('truncated_history', 'x'), F002: q('history_unverified', 'y'), F003: q(), F004: q() }, 150).failed.has(UNIV.ceiling));
  const four = runL({ F001: q(), F002: q(), F003: q(), F004: q() }, 150);
  say('four held back of 155 exceeds the ceiling and is refused', four.failed.has(UNIV.ceiling));
  const inv = runL({ F001: q(), F002: q(), F003: q(),
    F004: { registry_status: 'investigate', outcome: 'investigate', reason: 'identity', detail: 'two CIKs claim it' } }, 150);
  say('an unresolved identity counts against the ceiling', inv.failed.has(UNIV.ceiling));
  const small = runL({ AAA: q() });
  say('with 5 companies, 2% allows none: one quarantine is refused', small.failed.has(UNIV.ceiling));
  say('catches: quarantined without a reason',
    runL({ F001: q('unmapped', '') }, 150).failed.has(UNIV.ceiling));
  say('catches: quarantined company still published',
    runL({ F001: q() }, 150, {}, (d) => { d.universe!.companies.find((u) => u.ticker === 'F002')!.outcome = 'quarantined';
      d.universe!.companies.find((u) => u.ticker === 'F002')!.reason = 'unmapped';
      d.universe!.companies.find((u) => u.ticker === 'F002')!.detail = 'x'; d.universe!.counts.processed--; d.universe!.counts.quarantined++; })
      .failed.has(UNIV.published));
  say('catches: registry company with no recorded outcome',
    runL({}, 0, {}, (d) => { d.universe!.companies.pop(); d.universe!.count--; d.universe!.counts.processed--; d.universe!.expected--; })
      .failed.has(UNIV.reconcile));
  say('catches: export without universe.json', runL({}, 0, {}, (d) => { d.universe = null; }).failed.has(UNIV.reconcile));

  // Verified delisting: excluded, evidence kept, last file archived unchanged.
  const base = dataset();
  const withArchive = (d: Dataset) => {
    const u = d.universe!.companies.find((x) => x.ticker === 'EEE')!;
    u.archive = `archive/${u.cik}.json`;
    d.archive!.set(u.cik!, { cik: u.cik, ticker: 'EEE', status: 'inactive', since: gone.since, reason: gone.reason,
      evidence: gone.evidence, archived_on: '2026-12-15', archived_from: 'companies/EEE.json',
      last_published: JSON.parse(JSON.stringify(base.companies.get('EEE'))) });
  };
  const del = runL({ EEE: gone }, 0, { baseline: base }, withArchive);
  say('a verified delisting leaves the active set with its evidence and archive', passes(del)); show(del);
  say('catches: delisting without evidence', runL({ EEE: { ...gone, evidence: null } }, 0, { baseline: base }, withArchive).failed.has(UNIV.inactive));
  say('catches: delisted company still presented as current',
    runL({ EEE: gone }, 0, { baseline: base }, (d) => { withArchive(d); d.companies.set('EEE', base.companies.get('EEE')!); }).failed.has(UNIV.inactive));
  say('catches: archived figures altered',
    runL({ EEE: gone }, 0, { baseline: base }, (d) => { withArchive(d);
      d.archive!.get(d.universe!.companies.find((x) => x.ticker === 'EEE')!.cik!).last_published.input.revenue = 1; }).failed.has(UNIV.inactive));
  say('catches: last published file of a delisted company not archived',
    runL({ EEE: gone }, 0, { baseline: base }).failed.has(UNIV.inactive));
  say('catches: archive for a company that is not inactive',
    runL({}, 0, {}, (d) => { d.archive!.set(d.universe!.companies[0].cik!, { status: 'inactive' }); }).failed.has(UNIV.inactive));
  say('a delisted company missing from the Screener is not "lost"', !del.failed.has(UNIV.lost));

  // Ticker change, same CIK: the new ticker publishes, the old one is accounted for.
  const renamed = runL({ AAA: { ticker: 'ZZZ', former_tickers: 'AAA', since: '2026-11-01',
    reason: 'ticker change', evidence: '8-K item 5.03' } }, 0,
  { baseline: base, cases: [{ ticker: 'BBB', field: 'netIncome' }] }, (d) => {
    const r = d.screener.rows.find((x) => x.ticker === 'AAA')!;
    r.ticker = 'ZZZ';
    const c = d.companies.get('AAA')!; d.companies.delete('AAA'); c.ticker = 'ZZZ'; d.companies.set('ZZZ', c);
    for (const g of d.growth.rows) if (g.ticker === 'AAA') g.ticker = 'ZZZ';
  });
  say('a verified ticker change (same CIK) publishes under the new ticker and passes', passes(renamed));
  if (renamed.s.failed) show(renamed);
}

// ------------------------------------------------------------------
// 2. mapCompany: company-file staleness, basis and derivation.
// ------------------------------------------------------------------
console.log('\n2. mapCompany fixtures');
h.section('2. mapCompany staleness, basis, derivation');
const ID = { ticker: 'T', name: 'T', cik: '0000000001', sic: null };
const f = (concept: string, value: number, as_of: string, basis = 'ttm'): FactRow =>
  ({ concept, value, as_of, basis } as FactRow);
const bal = (concept: string, value: number, as_of = REF) => f(concept, value, as_of, 'instant');
const BAL = [bal('total_assets', 1000), bal('shareholders_equity', 400)];
{
  // Stale TTM, current fiscal year: the fiscal year is used and labelled.
  const p = mapCompany(ID, [...BAL, f('net_income', 50, '2019-08-04'), f('net_income', 70, '2025-12-31', 'annual')], null, REF);
  say('stale TTM with a current annual figure: annual used', p.input.netIncome === 70);
  say('annual fallback is labelled annualBasis', p.meta.annualBasis.includes('netIncome'));
}
{
  const p = mapCompany(ID, [...BAL, f('net_income', 50, '2014-03-31'), f('net_income', 60, '2013-12-31', 'annual')], null, REF);
  say('stale TTM and stale annual: blank, never zero', p.input.netIncome === null);
  say('stale blank carries its date', p.meta.blanked.some((b) => b.field === 'netIncome' && /2014-03-31/.test(b.reason)));
}
{
  const p = mapCompany(ID, [...BAL, f('revenue', 900, REF), f('revenue', 800, '2025-12-31', 'annual')], null, REF);
  say('current TTM is preferred to a current annual figure', p.input.revenue === 900 && !p.meta.annualBasis.includes('revenue'));
}
{
  const p = mapCompany(ID, [...BAL, f('revenue', 900, REF), f('cost_of_revenue', 500, REF)], null, REF);
  say('gross profit derived from revenue and cost over the same window', p.input.grossProfit === 400
    && p.meta.derived.some((d) => d.field === 'grossProfit'));
}
{
  const p = mapCompany(ID, [...BAL, f('revenue', 900, REF), f('cost_of_revenue', 500, '2025-09-30')], null, REF);
  say('no gross profit from revenue and cost of different windows (OXY)', p.input.grossProfit === null);
}
{
  const p = mapCompany(ID, [...BAL, f('revenue', 900, REF), f('cost_of_revenue', 500, REF, 'annual')], null, REF);
  say('no gross profit from TTM revenue and annual cost (WAT)', p.input.grossProfit === null);
}
{
  const p = mapCompany(ID, [...BAL, f('revenue', 900, REF), f('cost_of_revenue', 500, REF),
    f('gross_profit', 380, '2016-07-02')], null, REF);
  say('derived gross profit is not also listed as withheld', p.input.grossProfit === 400
    && !p.meta.blanked.some((b) => b.field === 'grossProfit'));
}
{
  // Without an explicit reference date, the cover-page share count (dated
  // after the period) must not set it.
  const p = mapCompany(ID, [...BAL, f('revenue', 900, '2025-09-30'), bal('shares_outstanding', 10, '2026-11-01')], null);
  say('reference date ignores the cover-page share count', p.meta.referenceDate === REF);
}
{
  const p = mapCompany(ID, [bal('total_assets', 1000), bal('shareholders_equity', -250)], null, REF);
  say('negative equity is preserved as reported', p.input.shareholdersEquity === -250);
}
{
  // NextEra: no debt row and no interest row is not evidence of no debt.
  const p = mapCompany(ID, [...BAL], null, REF);
  say('no debt tag and no interest figure: debt blank, not zero', p.input.totalDebt === null);
  // Tradeweb: immaterial interest (a credit-facility fee) is not evidence of
  // no debt either. Zero is never inferred.
  const q = mapCompany(ID, [...BAL, f('interest_expense', 0.5, REF)], null, REF);
  say('no debt tag and immaterial reported interest: debt blank, not an inferred zero',
    q.input.totalDebt === null && !q.meta.derived.some((d) => d.field === 'totalDebt'));
  const z = mapCompany(ID, [...BAL, bal('total_debt', 0)], null, REF);
  say('a reported debt figure of 0 is shown as 0, not derived',
    z.input.totalDebt === 0 && !z.meta.derived.some((d) => d.field === 'totalDebt'));
  const inc = mapCompany(ID, [...BAL], null, REF, [{ concept: 'total_debt', tag: null, method: 'incomplete',
    note: '2 component(s) reported, never all for the same period in one filing' }]);
  say('debt components never reported together: blank, reason says incomplete',
    inc.input.totalDebt === null && inc.meta.blanked.some((b) => b.field === 'totalDebt' && b.reason.startsWith('incomplete:')));
}
{
  const R6 = [{ concept: 'net_income', tag: 'us-gaap:ProfitLoss', method: 'eps_verified',
    note: 'NetIncomeLoss stale; equals basic EPS x weighted basic shares on 14 of 14 periods' }];
  const p = mapCompany(ID, [...BAL, f('net_income', 70, REF)], null, REF, R6);
  say('an EPS-verified source is named in the company file', p.meta.sourceNotes.netIncome?.tag === 'us-gaap:ProfitLoss'
    && p.meta.sourceNotes.netIncome?.method === 'eps_verified');
  const q = mapCompany(ID, [...BAL], null, REF, R6);
  say('no source note for a figure that is not shown', q.meta.sourceNotes.netIncome === undefined);
}
{
  const p = mapCompany(ID, [...BAL, f('revenue', 900, REF)], null, REF);
  say('a missing input is null, not zero', p.input.netIncome === null && p.input.operatingCashFlow === null);
  say('every blank has a reason', p.meta.blanked.every((b) => !!b.reason)
    && Object.entries(p.input).every(([k, v]) => v !== null || k === 'sharePrice' || p.meta.blanked.some((b) => b.field === k)));
}

const s = h.finish(MIN_ASSERTIONS);
console.log();
for (const l of s.lines) console.log(l);
process.exitCode = s.exitCode;
