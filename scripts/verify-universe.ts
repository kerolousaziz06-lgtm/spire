// ============================================================
// verify-universe.ts: Phase 3I, company universe and data coverage.
//
//   npm run verify:universe
//
// Deterministic and offline (fetch is replaced by a fixture server). Exit
// codes as the other suites: 0 pass, 1 any failure or too few assertions,
// 2 could not run. The pipeline side (registry, eligibility, the universe
// builder, resolver tax concepts, quote dates, multi-class market cap in
// SQL) is in ingest/test_pipeline.py section 4.
//
//   S  share classes in the export gate (scripts/verify/data-checks.ts)
//   M  mapCompany: multi-class price withheld, the filed effective tax rate
//   A  search: share-class aliases resolve to the one company file
//   P  peer statistics: eligible n, quartiles, small samples (peers.ts)
//   I  what Vantage says about each of the committed companies (Phase 6C.2A.2)
// ============================================================
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createHarness, EXIT_ABORTED, EXIT_PASS } from './verify/harness';
import { expectedChecks, validate, type Dataset, type RegistryEntry } from './verify/data-checks';
import { CASES, dataset, REF, registryOf, UNIVERSE } from './verify/fixture-dataset';
import { mapCompany, effectiveTax, type FactRow } from '../api/_lib/mapCompany';
import { fetchTicker, fetchLoadedTickers } from '../src/lib/tickerFetch';
import { peerStats, percentileIn, MIN_PEERS, SMALL_SAMPLE_BELOW } from '../src/lib/peers';
import { assessProfitability, assessLiquidity, assessLeverage, assessMultiples, assessEfficiency, assessQuality, dupont, reconcile, unratableFields, type CompanyInput } from '../src/lib/analysis';
import { financialGroupOf } from '../src/lib/financialSector';
import { explainRoe } from '../src/lib/learn/explain';
import { explainCashQuality, explainMargins, explainStatements } from '../src/lib/learn/vantage';
import { valueCompany, DEFAULT_DCF_ASSUMPTIONS } from '../src/lib/dcf';
import { lboForCompany, DEFAULT_LBO_ASSUMPTIONS } from '../src/lib/lbo';

/** Every ratio, state, rating and DuPont figure of the 189 committed companies, computed at 04e2721 before the wording changed. */
const FIGURES_DIGEST = '4f35965c1e5c0781';
const MIN_ASSERTIONS = 74;
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
process.on('unhandledRejection', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean, detail = '') => console.log(`  ${h.check(name, ok)}  ${name}${ok || !detail ? '' : `   [${detail}]`}`);

// ------------------------------------------------------------------
// S  share classes in the export gate
// ------------------------------------------------------------------
console.log('S  share classes in the export gate');
h.section('S  share classes');
const RULE = 'share classes: one company file each, aliases unique and indexed, no multi-class market cap';
const run = (d: Dataset, universe: (string | RegistryEntry)[] = UNIVERSE) => {
  const opt = { universe, cases: CASES };
  const s = validate(d, opt).finish(expectedChecks(opt));
  return { s, failed: new Set(s.failures.map((f) => f.name)) };
};
// A valid multi-class company: AAA also listed as AAX, no market cap or
// anything built on it, the alias in the index.
const multi = () => {
  const d = dataset((rows) => {
    const r = rows.find((x) => x.ticker === 'AAA')!;
    for (const k of ['market_cap', 'enterprise_value', 'pe', 'ps', 'ev_ebitda', 'ev_revenue']) r[k] = null;
  });
  d.companies.get('AAA')!.otherTickers = ['AAX'];
  d.aliases = Object.fromEntries([...d.companies.keys()].map((t) => [t, t === 'AAA' ? ['AAX'] : []]));
  return d;
};
{
  const ok = run(multi());
  say('a multi-class company with one file, an indexed alias and no market cap passes every rule',
    ok.s.exitCode === EXIT_PASS, ok.s.failures.map((f) => f.name).join('; '));
  say('the gate counts the share-class rule', ok.s.total === expectedChecks({}));
  const faults: [string, (d: Dataset) => void][] = [
    ['a share class with a company file of its own', (d) => { d.companies.get('AAA')!.otherTickers = ['BBB']; d.aliases!.AAA = ['BBB']; }],
    ['one alias claimed by two companies', (d) => { d.companies.get('CCC')!.otherTickers = ['AAX']; d.aliases!.CCC = ['AAX']; }],
    ['a market cap on a multi-class company', (d) => { d.screener.rows.find((r) => r.ticker === 'AAA')!.market_cap = 123; }],
    ['index aliases that disagree with the company file', (d) => { d.aliases!.AAA = []; }],
  ];
  for (const [what, breakIt] of faults) {
    const d = multi(); breakIt(d);
    say(`catches: ${what}`, run(d).failed.has(RULE));
  }
  // The registry file declares the classes; the export must agree with it.
  const reg = (others: string[]) => registryOf(multi()).map((e) => (e.ticker === 'AAA' ? { ...e, others } : e));
  say('a registry declaring the same classes passes', !run(multi(), reg(['AAX'])).failed.has(RULE));
  say('catches: a class the registry declares missing from the export', run(multi(), reg(['AAX', 'AAY'])).failed.has(RULE));
  say('catches: a class in the export the registry does not declare', run(multi(), reg([])).failed.has(RULE));
  // ROA is formed on total assets' own date, which may be later than
  // equity's (Phase 3I candidate: HII, HOOD, HSY tag equity only at year end).
  const ROA = 'every ratio recomputes from its exported inputs (rel. tol. 1e-9)';
  const roaOn = (assets: string) => {
    const d = dataset();
    const r = d.screener.rows.find((x) => x.ticker === 'BBB')!;
    r.balance_as_of = '2025-12-31'; r.debt_equity_as_of = null; r.debt_to_equity = null; r.roe = null; r.roe_pct_in_sector = null;
    r.assets_as_of = assets;
    return run(d).failed.has(ROA);
  };
  say('ROA formed on current assets passes although equity is a year-end figure', !roaOn(REF));
  say('catches: ROA on an assets date more than 100 days from the earnings window', roaOn('2025-12-31'));
}

// ------------------------------------------------------------------
// M  mapCompany
// ------------------------------------------------------------------
console.log('\nM  mapCompany: share classes and the effective tax rate');
h.section('M  mapCompany');
const f = (concept: string, value: number, as_of: string, basis = 'ttm'): FactRow => ({ concept, value, as_of, basis } as FactRow);
const bal = (concept: string, value: number) => f(concept, value, REF, 'instant');
const BAL = [bal('total_assets', 1000), bal('shareholders_equity', 400), bal('shares_outstanding', 100)];
const MARKET = { price: 50, market_cap: null, as_of: '2026-12-11', age_days: 4 } as never;
{
  const one = mapCompany({ ticker: 'ONE', name: 'One', cik: '0000000001', sic: null }, BAL, MARKET, REF);
  say('single class: the price is a figure (market value can be formed)', one.input.sharePrice === 50 && one.otherTickers === undefined);
  const two = mapCompany({ ticker: 'TWOA', name: 'Two', cik: '0000000002', sic: null, otherTickers: ['TWOB'] }, BAL, MARKET, REF);
  say('several classes: sharePrice withheld, so no market cap, P/E or EV is formed from it', two.input.sharePrice === null);
  say('...with the reason naming every class', two.meta.blanked.some((b) => b.field === 'sharePrice' && /TWOA, TWOB/.test(b.reason)));
  say('...while the observed price and its date stay for display', two.meta.price?.value === 50 && two.meta.price?.asOf === '2026-12-11');
  say('...and the payload lists the other class', JSON.stringify(two.otherTickers) === '["TWOB"]');
  say('...shares outstanding is still the company figure', two.input.sharesOutstanding === 100);
}
{
  const lag0 = () => 0;
  const t = (rows: FactRow[], lag: (r: FactRow) => number = lag0) => effectiveTax(rows, lag);
  const a = t([f('pretax_income', 200, REF), f('income_tax_expense', 42, REF)]);
  say('tax: TTM pre-tax and tax on the same period give the filed rate', a?.effectiveRate === 0.21 && a.basis === 'ttm', JSON.stringify(a));
  const b = t([f('pretax_income', 200, REF), f('income_tax_expense', 42, '2026-06-30'),
    f('pretax_income', 180, '2025-12-31', 'annual'), f('income_tax_expense', 36, '2025-12-31', 'annual')]);
  say('tax: TTM on different periods is not paired; the matching full year is', b?.basis === 'annual' && b.effectiveRate === 0.2, JSON.stringify(b));
  const c = t([f('pretax_income', 200, REF), f('income_tax_expense', 42, '2026-06-30')]);
  say('tax: no pair on one period means no rate at all, never a mixed one', c === null);
  const d = t([f('pretax_income', -50, REF), f('income_tax_expense', 5, REF)]);
  say('tax: a pre-tax loss gives no rate, with the reason', d !== null && d.effectiveRate === null && /loss/.test(d.note ?? ''));
  const e = t([f('pretax_income', 100, REF), f('income_tax_expense', -30, REF)]);
  say('tax: a net tax benefit is outside 0-100%: no rate, with the computed figure', e?.effectiveRate === null && /-30\.0%/.test(e.note ?? ''));
  const g = t([f('pretax_income', 100, REF), f('income_tax_expense', 120, REF)]);
  say('tax: tax above pre-tax income gives no rate', g?.effectiveRate === null);
  const st = t([f('pretax_income', 200, '2020-12-31'), f('income_tax_expense', 42, '2020-12-31')], () => 1000);
  say('tax: a stale pair gives no rate', st === null);
  say('tax: tax without pre-tax income gives nothing', t([f('income_tax_expense', 42, REF)]) === null);
  const p = mapCompany({ ticker: 'T', name: 'T', cik: '0000000001', sic: null },
    [...BAL, f('pretax_income', 200, REF), f('income_tax_expense', 42, REF)], null, REF);
  say('the company file carries meta.tax beside, not inside, the 18 inputs',
    p.meta.tax?.effectiveRate === 0.21 && Object.keys(p.input).length === 18);
}

// ------------------------------------------------------------------
// A  search: share-class aliases
// ------------------------------------------------------------------
console.log('\nA  search: share-class aliases');
h.section('A  aliases');
{
  const files: Record<string, unknown> = {
    '/data/companies/index.json': { count: 3, tickers: [
      { ticker: 'GOOGL', name: 'Alphabet Inc.', aliases: ['GOOG'] },
      { ticker: 'MSFT', name: 'Microsoft Corp' },
      { ticker: 'X1', name: 'Ambiguous One', aliases: ['DUP', 'MSFT'] },
      { ticker: 'X2', name: 'Ambiguous Two', aliases: ['DUP'] },
    ] },
    '/data/companies/GOOGL.json': { ticker: 'GOOGL', name: 'Alphabet Inc.', sic: '7370', otherTickers: ['GOOG'],
      input: { revenue: 1 }, meta: { price: { value: 300, asOf: '2026-12-11' },
        tax: { effectiveRate: 0.181, asOf: '2026-09-30', basis: 'ttm' } } },
    // A loss year: the export gives no rate; and a malformed one is refused.
    '/data/companies/MSFT.json': { ticker: 'MSFT', name: 'Microsoft Corp', sic: '7372',
      input: { revenue: 1 }, meta: { price: null, tax: { effectiveRate: null, asOf: '2026-09-30', basis: 'ttm', note: 'loss' } } },
    '/data/companies/X1.json': { ticker: 'X1', name: 'Ambiguous One', sic: '7372',
      input: { revenue: 1 }, meta: { price: null, tax: { effectiveRate: 1.7, asOf: '2026-09-30', basis: 'ttm' } } },
  };
  const requested: string[] = [];
  (globalThis as { fetch: unknown }).fetch = async (url: string) => {
    requested.push(url);
    const body = files[url];
    return body === undefined
      ? new Response('not found', { status: 404 })
      : new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const list = await fetchLoadedTickers();
  say('the suggestion list includes the alias, labelled as a share class of its company',
    list.some((l) => l.ticker === 'GOOG' && l.aliasOf === 'GOOGL' && /share class of GOOGL/.test(l.name)));
  say('an alias claimed by two companies is offered by neither', !list.some((l) => l.ticker === 'DUP'));
  say("an alias that is another company's primary ticker is ignored", list.filter((l) => l.ticker === 'MSFT').length === 1
    && !list.some((l) => l.aliasOf && l.ticker === 'MSFT'));
  const g = await fetchTicker('goog');
  say('GOOG loads the one Alphabet file (no file of its own is requested)',
    g.ok && g.company.ticker === 'GOOGL' && !requested.includes('/data/companies/GOOG.json'));
  say('...and says the price shown is the other class\'s', g.ok && /GOOGL's/.test(g.company.priceNote ?? ''));
  const dup = await fetchTicker('DUP');
  say('an ambiguous alias resolves to nothing rather than a guess', !dup.ok && /not in the data set/.test(dup.error));
  // The filed effective tax rate is read for Valuation to OFFER (Phase 3I);
  // the DCF never applies it on its own.
  say('the filed effective tax rate is read with its period and basis',
    g.ok && g.company.filedTax?.rate === 0.181 && g.company.filedTax.asOf === '2026-09-30' && g.company.filedTax.basis === 'ttm');
  const m = await fetchTicker('MSFT');
  say('no filed rate (a loss year) gives none, not zero', m.ok && m.company.filedTax === null);
  const x = await fetchTicker('X1');
  say('a rate outside 0-100% is refused rather than offered', x.ok && x.company.filedTax === null);
  say('the index is fetched once for all lookups', requested.filter((u) => u.endsWith('index.json')).length === 1);
}

// ------------------------------------------------------------------
// C  decision C9: unavailable is blank with a reason, zero stays zero,
//    and a blank company gets no unsupported valuation, rating or rank
// ------------------------------------------------------------------
console.log('\nC  decision C9: blanks, zeros and what a blank company is not given');
h.section('C  C9 blanks');
{
  const id = { ticker: 'Z', name: 'Z', cik: '0000000009', sic: null };
  const z = mapCompany(id, [...BAL, f('revenue', 500, REF), f('interest_expense', 0, REF), bal('total_debt', 0)], null, REF);
  say('a reported zero interest expense stays 0, not blank', z.input.interestExpense === 0
    && !z.meta.blanked.some((b) => b.field === 'interestExpense'));
  say('a reported zero debt stays 0, not blank', z.input.totalDebt === 0 && !z.meta.blanked.some((b) => b.field === 'totalDebt'));
  const none = mapCompany(id, [...BAL, f('revenue', 500, REF)], null, REF);
  say('an unreported figure is blank (null) with a reason, never 0',
    none.input.interestExpense === null && none.meta.blanked.some((b) => b.field === 'interestExpense' && !!b.reason));
  // Resolver rule 7: the same filing contradicts the chosen revenue tag.
  const ch = mapCompany(id, [...BAL, f('net_income', 50, REF)], null, REF,
    [{ concept: 'revenue', tag: null, method: 'contradicted', note: 'RevenueFromContractWithCustomerIncludingAssessedTax 889,000,000 and Revenues 54,774,000,000 differ by 98.4% in filing 0001091667-26-000017' }]);
  say('a contradicted revenue mapping is withheld: blank, never the subset figure', ch.input.revenue === null);
  say('...with an "unresolved:" reason quoting the filing', ch.meta.blanked.some((b) => b.field === 'revenue'
    && /^unresolved: .*0001091667-26-000017/.test(b.reason)));
  say('...and no source note claims a tag for it', ch.meta.sourceNotes?.revenue === undefined);

  // A company with its flows blank (CLX, FERG in the candidate): balance
  // sheet and price only.
  const blank: CompanyInput = { revenue: null, grossProfit: null, operatingIncome: null, netIncome: null,
    interestExpense: null, totalAssets: 7832, currentAssets: 1931, inventory: null, cash: 184,
    totalLiabilities: 7711, currentLiabilities: 2954, totalDebt: null, shareholdersEquity: -39,
    operatingCashFlow: null, capex: null, depreciationAmortization: null, sharesOutstanding: 123, sharePrice: 110 } as CompanyInput;
  const prof = assessProfitability(blank);
  say('no profitability metric is computed or rated without the flows',
    prof.every((m) => m.state !== 'available' && m.health === null), prof.map((m) => `${m.key}:${m.state}`).join(' '));
  const mult = assessMultiples(blank);
  say('no earnings or sales multiple without the flows (P/E, P/S, EV/EBITDA, EV/revenue)',
    mult.filter((m) => ['pe', 'ps', 'evEbitda', 'evRevenue'].includes(m.key)).every((m) => m.state !== 'available' && m.health === null),
    mult.map((m) => `${m.key}:${m.state}`).join(' '));
  say('no efficiency or quality rating without the flows',
    [...assessEfficiency(blank), ...assessQuality(blank)].every((m) => m.state === 'available' ? m.inputs.every((k) => blank[k] !== null) : m.health === null));
  const dcf = valueCompany(blank, DEFAULT_DCF_ASSUMPTIONS);
  say('no DCF value: it names the missing cash flows', dcf.result === null && dcf.missing.includes('operatingCashFlow'), JSON.stringify(dcf.missing));
  const lbo = lboForCompany(blank, DEFAULT_LBO_ASSUMPTIONS);
  say('no LBO result without operating income or EBITDA', lbo.result === null);
  say('no peer percentile and no place in peer statistics for a blank metric',
    percentileIn(null, [1, 2, 3, 4]) === null && peerStats([null, 1, 2, 3])?.n === 3);
}

// ------------------------------------------------------------------
// P  peer statistics
// ------------------------------------------------------------------
console.log('\nP  peer statistics');
h.section('P  peers');
{
  // Reference: numpy.percentile(..., method='linear') on the same values.
  const s = peerStats([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])!;
  say('quartiles by linear interpolation (numpy linear: 3.25, 5.5, 7.75)',
    s.q1 === 3.25 && s.median === 5.5 && s.q3 === 7.75 && s.n === 10, JSON.stringify(s));
  say('n of 10 is not a small sample', s.smallSample === false && SMALL_SAMPLE_BELOW === 10);
  const small = peerStats([3, 1, 2])!;
  say('n of 3 gives statistics, flagged as a small sample', small.n === 3 && small.median === 2 && small.smallSample);
  say(`fewer than ${MIN_PEERS} eligible peers gives no statistics at all`, peerStats([1, 2]) === null && MIN_PEERS === 3);
  say('blank and non-finite values are not peers (n counts eligible values only)',
    peerStats([1, null, 2, Number.NaN, 3, undefined, Infinity])?.n === 3);
  say('percentile of the middle company of nine is 50 (PERCENT_RANK)', percentileIn(5, [1, 2, 3, 4, 5, 6, 7, 8, 9]) === 50);
  say('percentile at the ends is 0 and 100', percentileIn(1, [1, 2, 3, 4]) === 0 && percentileIn(4, [1, 2, 3, 4]) === 100);
  say('no percentile below the minimum peer count', percentileIn(1, [1, 2]) === null);
  say('no percentile for a company without the value', percentileIn(null, [1, 2, 3]) === null);
}

// ------------------------------------------------------------------
// I  every committed company through the interpretation text
// ------------------------------------------------------------------
console.log('I  interpretation, every committed company');
h.section('I  interpretation');
{
  const DIR = 'public/data/companies';
  const rows = readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'index.json').sort().map((f) => {
    const j = JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8'));
    // Billions, as the app shows them by default.
    const input = Object.fromEntries(Object.entries(j.input).map(([k, v]) => [k, v === null || k === 'sharePrice' ? v : (v as number) / 1e9])) as CompanyInput;
    const group = financialGroupOf(j.sic), a = j.meta.asOf;
    const issues = reconcile(input, { balanceDates: { totalAssets: a.totalAssets, totalLiabilities: a.totalLiabilities, shareholdersEquity: a.shareholdersEquity } });
    const ctx = { group };
    const raw = [...assessProfitability(input, ctx), ...assessLiquidity(input, ctx), ...assessLeverage(input, ctx), ...assessEfficiency(input, ctx), ...assessMultiples(input, ctx)];
    const metrics = [...assessQuality(input, ctx), ...assessMultiples(input, ctx)];
    const by = (k: string) => metrics.find((m) => m.key === k)!;
    const dp = dupont(input);
    const learn = [explainStatements(input, issues), explainMargins(metrics, group), explainCashQuality(metrics, input, group), explainRoe(by('roe'), by('roa'), dp)].flatMap((e) => e.parts.map((p) => p.text));
    const texts = [...issues.flatMap((i) => [i.message, i.short ?? '']), ...metrics.map((m) => m.meaning), dp?.driver ?? '', ...learn];
    return { t: j.ticker as string, input, group, issues, raw, metrics, by, dp, texts };
  });
  say('all 189 committed companies are read', rows.length === 189, String(rows.length));

  // The wording changed; the figures, states and guideline ratings under it did not.
  const figures = rows.map((r) => `${r.t}|${r.raw.map((m) => `${m.key}:${m.state}:${m.value === null ? '' : m.value.toPrecision(12)}:${m.verdict}`).join(',')}|${r.dp ? [r.dp.netMargin, r.dp.assetTurnover, r.dp.equityMultiplier, r.dp.roe].map((x) => (x === null ? '' : x.toPrecision(12))).join(',') : ''}`);
  const digest = createHash('sha256').update(figures.join('\n')).digest('hex').slice(0, 16);
  say('every ratio, state, guideline rating and DuPont figure is the one from before the wording changed', digest === FIGURES_DIGEST, digest);

  const none = (name: string, re: RegExp) => { const x = rows.filter((r) => r.texts.some((s) => re.test(s))).map((r) => r.t); say(name, x.length === 0, `${x.length}: ${x.slice(0, 6).join(' ')}`); };
  none('no filing is called wrong, unbalanced or impossible', /does not balance|cannot be right|must be wrong|cannot be higher|impossib/i);
  none('no praise or blame for a return', /impressive|high-quality|riskier than|borrowed money|operating skill|earned rather than leveraged|a lot of debt|fat margins|sweats|squeez/i);
  none('no measure is said to be beyond debt’s influence', /cannot flatter|can['’]t flatter|flattered/i);
  none('no earnings measure is called cash, and no ratio is called safe or dangerous', /cash operating profit|cash earnings|truly liquid|pure cash|spendable|safer|sturdier|dangerous|red flag|outright/i);
  none('no value creation is claimed', /(creates|created|destroys|destroyed) value(?!.*cost of capital)/i);
  none('no non-number reaches the text', /NaN|Infinity|undefined|null/);
  none('no negative cents', /[-−]\d+(\.\d+)?¢/);

  const IDENTITY = 'AEP APD BEN BLK CVX D EQT FANG FE GPN IVZ KMI LIN LNG MPC NEE PLD PM PSX SLB SO SPGI THC TROW TW VIRT'.split(' ');
  const identity = (r: (typeof rows)[number]) => r.issues.find((i) => i.id === 'identity');
  const gap = rows.filter(identity);
  say('the same 26 companies fail the balance check, still as an error that withholds ratings', JSON.stringify(gap.map((r) => r.t)) === JSON.stringify(IDENTITY)
    && gap.every((r) => identity(r)!.severity === 'error' && unratableFields(r.issues).has('shareholdersEquity') && r.by('roe').health === null && r.by('debtToAssets').health === null));
  say('…each offers causes only as possibilities and says the figures cannot show which', gap.every((r) => /could/.test(identity(r)!.message) && /cannot (show|tell)/.test(identity(r)!.message)));
  say('…and only SO, whose dates differ, is told that they do', JSON.stringify(gap.filter((r) => /\d{4}-\d\d-\d\d/.test(identity(r)!.message)).map((r) => r.t)) === '["SO"]');
  say('BA is the only company with operating income above gross profit, as a caution', JSON.stringify(rows.filter((r) => r.issues.some((i) => i.id === 'oi>gp' && i.severity === 'caution')).map((r) => r.t)) === '["BA"]');

  const neg = rows.filter((r) => r.dp !== null && r.dp.roe !== null && r.dp.roe < 0);
  say('the six negative returns on equity are read as losses', JSON.stringify(neg.map((r) => r.t)) === JSON.stringify(['BAX', 'GILD', 'GPN', 'INTC', 'IVZ', 'XRAY'])
    && neg.every((r) => /net income is negative/i.test(r.dp!.driver) && /lost/.test(r.by('roe').meaning)));
  const levered = rows.filter((r) => r.dp?.roe != null && r.dp.roe > 0 && r.dp.equityMultiplier! >= 3);
  say(`at 3× equity or more (${levered.length} companies), liabilities are not called borrowing, and the debt share or its absence is given`, levered.length > 20 && levered
    .every((r) => /not only borrowing/.test(r.dp!.driver) && (r.input.totalDebt === null ? /no debt figure/.test(r.dp!.driver) : r.dp!.driver.includes(`${((r.input.totalDebt / r.input.totalAssets!) * 100).toFixed(1)}% of assets`))));
  say('the DuPont text and the ROE row agree: neither gives a ROE without the other, and both show the same figure', rows.every((r) => {
    const roe = r.by('roe');
    if (!r.dp) return true;
    if (roe.state !== 'available') return r.dp.roe === null;
    return Math.abs(r.dp.roe! - roe.value!) < 1e-9 && r.dp.driver.includes(roe.display);
  }));
  const long = rows.flatMap((r) => r.metrics.filter((m) => m.state === 'available' && m.key !== 'roic' && m.meaning.split(/\s+/).length > 45).map((m) => `${r.t} ${m.key}`));
  say('every live meaning (ROIC, with its disclosures, aside) stays within 45 words', long.length === 0, long.slice(0, 5).join(', '));
}

const out = h.finish(MIN_ASSERTIONS);
console.log();
for (const l of out.lines) console.log(l);
process.exitCode = out.exitCode;
