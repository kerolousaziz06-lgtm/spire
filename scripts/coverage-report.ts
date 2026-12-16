// ============================================================
// coverage-report.ts: what a dataset actually covers (Phase 3I).
//
//   npm run coverage:report -- <dataset dir> [--json out.json]
//
// Reads an exported dataset (public/data or a DATA_OUT candidate) and
// reports, using the app's own code wherever the app makes the decision:
//   - universe counts by outcome; securities vs companies
//   - each CompanyInput field: available / stale / not reported, over the
//     companies for which the field is meaningful (banks and insurers are
//     not counted as missing a gross margin)
//   - DCF and LBO eligibility exactly as Valuation and the LBO module
//     decide it (valueCompany, lboForCompany at default assumptions)
//   - Screener ratio coverage with the missing cause of each blank
//   - sectors, SIC groups, reporting freshness, file sizes and parse time
//
// It reads; it never edits a dataset. Nothing here is a gate: the gates are
// ingest/validate_pipeline.py and scripts/validate-data.ts.
// ============================================================
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import type { CompanyInput } from '../src/lib/analysis';
import { valueCompany, deriveTaxRate, DEFAULT_DCF_ASSUMPTIONS } from '../src/lib/dcf';
import { lboForCompany, DEFAULT_LBO_ASSUMPTIONS } from '../src/lib/lbo';
import { financialGroupOf, type FinancialGroup } from '../src/lib/financialSector';

type Company = {
  ticker: string; name: string; cik: string; sic: string | null;
  securities?: { ticker: string }[];
  input: CompanyInput;
  meta: { blanked: { field: keyof CompanyInput; reason: string }[]; referenceDate: string | null;
    sourceNotes?: Record<string, { method: string }>; price: { ageDays: number } | null;
    tax?: { effectiveRate: number | null } | null };
};

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith('--'));
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
if (!dir || !existsSync(join(dir, 'companies'))) {
  console.error('usage: coverage-report <dataset dir with companies/> [--json out.json]');
  process.exit(2);
}
const today = process.env.REPORT_DATE ?? new Date().toISOString().slice(0, 10);
const days = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);
const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)}%` : 'n/a');

// ---- load -------------------------------------------------------------------
const files = readdirSync(join(dir, 'companies')).filter((f) => f.endsWith('.json') && f !== 'index.json');
const companies: Company[] = files.map((f) => JSON.parse(readFileSync(join(dir, 'companies', f), 'utf8')));
const t0 = performance.now();
const screenerText = readFileSync(join(dir, 'screener.json'), 'utf8');
const screener = JSON.parse(screenerText) as { rows: Record<string, unknown>[] };
const parseMs = performance.now() - t0;
const universe = existsSync(join(dir, 'universe.json')) ? JSON.parse(readFileSync(join(dir, 'universe.json'), 'utf8')) : null;

// ---- applicability -------------------------------------------------------------
// Fields whose ratios CALCULATION_SPEC §3.6 marks Not meaningful for the group,
// so a blank there is not a data gap. Inventory has no eligible denominator
// (many companies legitimately hold none) and is reported for information.
const NOT_APPLICABLE: Record<FinancialGroup, ReadonlySet<keyof CompanyInput>> = {
  bank: new Set(['grossProfit', 'currentAssets', 'currentLiabilities', 'inventory', 'operatingIncome',
    'depreciationAmortization', 'totalDebt', 'capex']),
  insurer: new Set(['grossProfit', 'currentAssets', 'currentLiabilities', 'inventory', 'operatingIncome',
    'depreciationAmortization']),
  broker: new Set([]),
};
const FIELDS: (keyof CompanyInput)[] = ['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'interestExpense',
  'totalAssets', 'currentAssets', 'inventory', 'cash', 'totalLiabilities', 'currentLiabilities', 'totalDebt',
  'shareholdersEquity', 'operatingCashFlow', 'capex', 'depreciationAmortization', 'sharesOutstanding', 'sharePrice'];

const groupOf = (c: Company) => financialGroupOf(c.sic);
const applicable = (c: Company, f: keyof CompanyInput) => {
  const g = groupOf(c);
  return !(g && NOT_APPLICABLE[g].has(f));
};

// ---- fields -------------------------------------------------------------------
type FieldRow = { field: string; eligible: number; available: number; stale: number; missing: number; incomplete: number; unresolved: number; notApplicable: number };
const fieldRows: FieldRow[] = FIELDS.map((f) => {
  const r: FieldRow = { field: f, eligible: 0, available: 0, stale: 0, missing: 0, incomplete: 0, unresolved: 0, notApplicable: 0 };
  for (const c of companies) {
    if (!applicable(c, f)) { r.notApplicable++; continue; }
    r.eligible++;
    if (c.input[f] !== null) { r.available++; continue; }
    // mapCompany's reasons: "last reported … behind" (stale), "incomplete: …"
    // (components never reported together), otherwise not reported.
    const why = c.meta.blanked.find((b) => b.field === f)?.reason ?? '';
    if (why.startsWith('last reported')) r.stale++;
    else if (why.startsWith('incomplete')) r.incomplete++;
    else if (why.startsWith('unresolved')) r.unresolved++;   // resolver rule 7: contradicted mapping
    else r.missing++;
  }
  return r;
});

// ---- effective tax rate (Phase 3I; absent in older datasets) -------------------
const taxKnown = companies.filter((c) => c.meta.tax !== undefined);
const taxAvail = taxKnown.filter((c) => c.meta.tax && c.meta.tax.effectiveRate !== null).length;

// ---- DCF / LBO -------------------------------------------------------------------
const tally = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const dcf = { eligible: 0, available: 0, notMeaningful: 0, needsTax: 0, needsTaxFiledAvailable: 0, otherState: 0, missingBy: new Map<string, number>() };
// The DCF derives its tax rate as (OI - interest - NI) / (OI - interest).
// Beside it, the filed rate (meta.tax): how often they differ, and how often
// the DCF stops for want of a rate the filing actually gives.
const taxGap: number[] = [];
const lbo = { eligible: 0, available: 0, notMeaningful: 0, otherState: 0, missingBy: new Map<string, number>() };
for (const c of companies) {
  const g = groupOf(c);
  const v = valueCompany(c.input, DEFAULT_DCF_ASSUMPTIONS, g);
  if (v.state === 'nm' && (g === 'bank' || g === 'insurer')) dcf.notMeaningful++;
  else {
    dcf.eligible++;
    if (v.result !== null) dcf.available++;            // the model ran (its verdict may still be nm/undefined)
    else if (v.needsTaxRate) { dcf.needsTax++; if (c.meta.tax?.effectiveRate != null) dcf.needsTaxFiledAvailable++; }
    else if (v.missing.length) v.missing.forEach((f) => tally(dcf.missingBy, f));
    else dcf.otherState++;
  }
  const derived = deriveTaxRate(c.input).rate;
  const filed = c.meta.tax?.effectiveRate;
  if (derived !== null && filed != null && !(g === 'bank' || g === 'insurer')) taxGap.push(Math.abs(derived - filed));
  const l = lboForCompany(c.input, DEFAULT_LBO_ASSUMPTIONS, g);
  if (l.state === 'nm' && (g === 'bank' || g === 'insurer')) lbo.notMeaningful++;
  else {
    lbo.eligible++;
    if (l.entryEbitda !== null) lbo.available++;
    else if (l.missing.length) l.missing.forEach((f) => tally(lbo.missingBy, f));
    else lbo.otherState++;
  }
}

// ---- Screener ratios -------------------------------------------------------------
const RATIOS: [string, string[]][] = [
  ['pe', ['net_income']], ['ps', ['revenue']], ['ev_ebitda', ['operating_income', 'depreciation_amortization', 'total_debt', 'cash']],
  ['ev_revenue', ['revenue', 'total_debt', 'cash']], ['gross_margin', ['gross_profit', 'revenue']],
  ['operating_margin', ['operating_income', 'revenue']], ['net_margin', ['net_income', 'revenue']],
  ['roe', ['net_income']], ['roa', ['net_income']], ['debt_to_equity', ['total_debt']],
  ['free_cash_flow', ['operating_cash_flow', 'capex']], ['yoy_growth', ['revenue']],
];
const RATIO_NM: Record<FinancialGroup, ReadonlySet<string>> = {
  bank: new Set(['gross_margin', 'operating_margin', 'debt_to_equity', 'ev_ebitda', 'ev_revenue', 'free_cash_flow']),
  insurer: new Set(['gross_margin', 'operating_margin', 'ev_ebitda']),
  broker: new Set(),
};
type RatioRow = { ratio: string; eligible: number; available: number; causes: Record<string, number> };
const ratioRows: RatioRow[] = RATIOS.map(([ratio, inputs]) => {
  const r: RatioRow = { ratio, eligible: 0, available: 0, causes: {} };
  for (const row of screener.rows) {
    const g = financialGroupOf(row.sic as string | null);
    if (g && RATIO_NM[g].has(ratio)) continue;
    r.eligible++;
    if (row[ratio] !== null && row[ratio] !== undefined) { r.available++; continue; }
    const st = (row.input_status ?? {}) as Record<string, string>;
    let cause = 'other';
    if (row.negative_equity && ['roe', 'debt_to_equity'].includes(ratio)) cause = 'legitimate: equity <= 0';
    else {
      const hit = inputs.find((i) => st[i]);
      if (hit) cause = `${hit}: ${st[hit].startsWith('stale') ? 'stale' : st[hit]}`;
      else if (['pe', 'ps', 'ev_ebitda', 'ev_revenue'].includes(ratio) && row.market_cap === null) cause = 'market cap withheld or missing';
      else if (ratio === 'ev_ebitda' && typeof row.ebitda === 'number' && row.ebitda <= 0) cause = 'legitimate: EBITDA <= 0';
      else if (ratio === 'pe' && typeof row.net_income === 'number' && row.net_income <= 0) cause = 'legitimate: earnings <= 0';
    }
    r.causes[cause] = (r.causes[cause] ?? 0) + 1;
  }
  return r;
});

// ---- classification, freshness, sizes ------------------------------------------
const sectorCounts = new Map<string, number>();
for (const row of screener.rows) tally(sectorCounts, String(row.sector ?? '(none)'));
const sicGroups = new Map<string, number>();
for (const c of companies) tally(sicGroups, c.sic ? c.sic.slice(0, 2) : '(none)');
const refAges = companies.map((c) => (c.meta.referenceDate ? days(today, c.meta.referenceDate) : null));
const freshBands = { '<=120d': 0, '121-200d': 0, '201-400d': 0, '>400d': 0, none: 0 };
for (const a of refAges) {
  if (a === null) freshBands.none++;
  else if (a <= 120) freshBands['<=120d']++;
  else if (a <= 200) freshBands['121-200d']++;
  else if (a <= 400) freshBands['201-400d']++;
  else freshBands['>400d']++;
}
const priced = companies.filter((c) => c.meta.price !== null).length;
const withCap = screener.rows.filter((r) => r.market_cap !== null).length;

function dirSize(p: string): number {
  return readdirSync(p).reduce((s, f) => {
    const q = join(p, f); const st = statSync(q);
    return s + (st.isDirectory() ? dirSize(q) : st.size);
  }, 0);
}
const companySizes = files.map((f) => statSync(join(dir, 'companies', f)).size);
const size = {
  totalBytes: dirSize(dir),
  screenerBytes: screenerText.length,
  screenerGzipBytes: gzipSync(screenerText).length,
  indexBytes: existsSync(join(dir, 'companies', 'index.json')) ? statSync(join(dir, 'companies', 'index.json')).size : null,
  companyMeanBytes: Math.round(companySizes.reduce((a, b) => a + b, 0) / companySizes.length),
  companyMaxBytes: Math.max(...companySizes),
  screenerParseMs: Number(parseMs.toFixed(1)),
};

// ---- reconciliation: universe, securities, aliases, exporters ------------------
// Every count in the coverage report traced to the registry outcome of each
// company, and every company to both exporters (decision C9: published =
// processed in the Screener, the company files and the index).
type URow = { cik: string | null; ticker: string; registry_status: string; outcome: string; reason: string | null;
  other_tickers: string | null; sources: string | null };
const uRows: URow[] = universe?.companies ?? [];
const classes = (u: URow) => (u.other_tickers ?? '').split(';').filter(Boolean);
const indexFile = existsSync(join(dir, 'companies', 'index.json'))
  ? JSON.parse(readFileSync(join(dir, 'companies', 'index.json'), 'utf8')) as { tickers: { ticker: string; aliases?: string[] }[] } : null;
const fileTickers = new Set(companies.map((c) => c.ticker));
const rowTickers = new Set(screener.rows.map((r) => r.ticker as string));
const indexTickers = new Set((indexFile?.tickers ?? []).map((t) => t.ticker));
const processedT = uRows.filter((u) => u.outcome === 'processed').map((u) => u.ticker);
const byOutcome = (o: string) => uRows.filter((u) => u.outcome === o);
const active = uRows.filter((u) => u.registry_status === 'active');
const fromSource = (tag: string) => uRows.filter((u) => (u.sources ?? '').split(';').some((s) => s.startsWith(tag)));
const aliasesIndexed = (indexFile?.tickers ?? []).flatMap((t) => (t.aliases ?? []).map((a) => [a, t.ticker] as const));
const multi = uRows.filter((u) => u.outcome === 'processed' && classes(u).length);
const reconciliation = {
  registry: uRows.length,
  byStatus: Object.fromEntries(['active', 'inactive', 'investigate'].map((s) => [s, uRows.filter((u) => u.registry_status === s).length])),
  byOutcome: Object.fromEntries(['processed', 'quarantined', 'inactive', 'investigate'].map((o) => [o, byOutcome(o).length])),
  quarantined: byOutcome('quarantined').map((u) => `${u.ticker}:${u.reason}`),
  securities: { all: uRows.reduce((n, u) => n + 1 + classes(u).length, 0),
    active: active.reduce((n, u) => n + 1 + classes(u).length, 0),
    processed: byOutcome('processed').reduce((n, u) => n + 1 + classes(u).length, 0) },
  aliases: { registered: uRows.flatMap((u) => classes(u).map((a) => `${a}->${u.ticker}`)), indexed: aliasesIndexed.map(([a, t]) => `${a}->${t}`) },
  sp500: { companies: fromSource('sp500').length, securities: fromSource('sp500').reduce((n, u) => n + 1 + classes(u).length, 0) },
  exported: { companyFiles: fileTickers.size, screenerRows: rowTickers.size, indexEntries: indexTickers.size },
  excluded: {
    processedWithoutFile: processedT.filter((t) => !fileTickers.has(t)),
    processedWithoutRow: processedT.filter((t) => !rowTickers.has(t)),
    processedNotIndexed: indexFile ? processedT.filter((t) => !indexTickers.has(t)) : [],
    publishedNotProcessed: [...new Set([...fileTickers, ...rowTickers])].filter((t) => !processedT.includes(t)),
    aliasWithOwnFile: aliasesIndexed.filter(([a]) => fileTickers.has(a)).map(([a]) => a),
    multiClassWithMarketCap: multi.filter((u) => screener.rows.find((r) => r.ticker === u.ticker)?.market_cap != null).map((u) => u.ticker),
    multiClassWithInputPrice: multi.filter((u) => companies.find((c) => c.ticker === u.ticker)?.input.sharePrice != null).map((u) => u.ticker),
  },
};
const reconciled = !!universe
  && reconciliation.registry === Object.values(reconciliation.byOutcome).reduce((a, b) => a + b, 0)
  && Object.values(reconciliation.excluded).every((l) => l.length === 0)
  && reconciliation.exported.companyFiles === processedT.length
  && reconciliation.exported.screenerRows === processedT.length
  && (!indexFile || reconciliation.exported.indexEntries === processedT.length)
  && reconciliation.aliases.indexed.length === multi.reduce((n, u) => n + classes(u).length, 0);
const securities = reconciliation.securities.processed;
const report = {
  dataset: dir, date: today,
  universe: universe ? { registered: universe.count, expected: universe.expected, counts: universe.counts } : null,
  companies: companies.length, securities, screenerRows: screener.rows.length, reconciliation, reconciled,
  financialGroups: Object.fromEntries((['bank', 'insurer', 'broker'] as const).map((g) => [g, companies.filter((c) => groupOf(c) === g).length])),
  fields: fieldRows,
  effectiveTaxRate: taxKnown.length ? { companies: taxKnown.length, available: taxAvail,
    bothDerivedAndFiled: taxGap.length,
    medianAbsGapPp: taxGap.length ? Number((100 * [...taxGap].sort((a, b) => a - b)[Math.floor(taxGap.length / 2)]).toFixed(2)) : null,
    gapOver5pp: taxGap.filter((x) => x > 0.05).length } : null,
  dcf: { ...dcf, missingBy: Object.fromEntries(dcf.missingBy) },
  lbo: { ...lbo, missingBy: Object.fromEntries(lbo.missingBy) },
  ratios: ratioRows,
  market: { priced, withMarketCap: withCap },
  freshness: freshBands,
  sectors: Object.fromEntries([...sectorCounts].sort((a, b) => b[1] - a[1])),
  sicMajorGroups: sicGroups.size,
  size,
};

// ---- print -----------------------------------------------------------------------
const L: string[] = [];
L.push(`dataset ${dir}  (as of ${today})`);
if (report.universe) L.push(`universe: ${report.universe.registered} registered, ${report.universe.expected} expected; ${JSON.stringify(report.universe.counts)}`);
if (universe) {
  const R = reconciliation;
  L.push(`reconciliation: ${reconciled ? 'BALANCED' : 'DOES NOT BALANCE'}`,
    `  registry ${R.registry} companies = ${Object.entries(R.byOutcome).map(([k, v]) => `${v} ${k}`).join(' + ')}; status ${JSON.stringify(R.byStatus)}`,
    `  securities: ${R.securities.all} registered, ${R.securities.active} active, ${R.securities.processed} processed (companies + share-class aliases)`,
    `  aliases: ${R.aliases.registered.join(', ') || 'none'}; indexed ${R.aliases.indexed.length}`,
    `  from the S&P source: ${R.sp500.companies} companies, ${R.sp500.securities} securities`,
    `  quarantined: ${R.quarantined.join(', ') || 'none'}`,
    `  exported: ${R.exported.companyFiles} company files, ${R.exported.screenerRows} Screener rows, ${R.exported.indexEntries} index entries`,
    ...Object.entries(R.excluded).map(([k, v]) => `  ${k}: ${v.length ? v.join(', ') : 'none'}`));
}
L.push(`companies ${companies.length}, securities ${securities}, screener rows ${screener.rows.length}; banks ${report.financialGroups.bank}, insurers ${report.financialGroups.insurer}, brokers ${report.financialGroups.broker}`);
L.push('', 'field                      eligible  available        stale  not reported  incomplete  unresolved   n/a');
for (const r of fieldRows) {
  L.push(`  ${r.field.padEnd(24)} ${String(r.eligible).padStart(6)}  ${String(r.available).padStart(5)} ${pct(r.available, r.eligible).padStart(6)}  ${String(r.stale).padStart(5)}  ${String(r.missing).padStart(8)}  ${String(r.incomplete).padStart(10)}  ${String(r.unresolved).padStart(10)}  ${String(r.notApplicable).padStart(6)}`);
}
if (report.effectiveTaxRate) {
  const e = report.effectiveTaxRate;
  L.push(`  effective tax rate (filed)  ${taxAvail} of ${taxKnown.length}; beside the DCF's derived rate on ${e.bothDerivedAndFiled}: median gap ${e.medianAbsGapPp} pp, over 5 pp on ${e.gapOver5pp}`);
}
L.push('', `DCF: eligible ${dcf.eligible} (banks/insurers n/m ${dcf.notMeaningful}); model runs ${dcf.available} (${pct(dcf.available, dcf.eligible)}); needs a tax rate ${dcf.needsTax} (a filed rate exists for ${dcf.needsTaxFiledAvailable}); missing ${JSON.stringify(report.dcf.missingBy)}`);
L.push(`LBO: eligible ${lbo.eligible} (n/m ${lbo.notMeaningful}); entry EBITDA from statements ${lbo.available} (${pct(lbo.available, lbo.eligible)}); missing ${JSON.stringify(report.lbo.missingBy)}`);
L.push('', 'ratio              eligible  available   missing causes');
for (const r of ratioRows) {
  const causes = Object.entries(r.causes).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · ');
  L.push(`  ${r.ratio.padEnd(16)} ${String(r.eligible).padStart(6)}  ${String(r.available).padStart(5)} ${pct(r.available, r.eligible).padStart(6)}   ${causes}`);
}
L.push('', `market: priced ${priced}/${companies.length}; market cap ${withCap}/${screener.rows.length}`);
L.push(`reporting freshness (reference date age): ${JSON.stringify(freshBands)}`);
L.push(`sectors (${sectorCounts.size}): ${[...sectorCounts].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
L.push(`SIC major groups represented: ${sicGroups.size}`);
L.push(`size: total ${(size.totalBytes / 1024).toFixed(0)} KB; screener ${(size.screenerBytes / 1024).toFixed(0)} KB (gzip ${(size.screenerGzipBytes / 1024).toFixed(0)} KB, parse ${size.screenerParseMs} ms); company file mean ${(size.companyMeanBytes / 1024).toFixed(1)} KB, max ${(size.companyMaxBytes / 1024).toFixed(1)} KB; index ${size.indexBytes ? (size.indexBytes / 1024).toFixed(1) + ' KB' : 'n/a'}`);
console.log(L.join('\n'));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 2));
// A dataset whose counts do not reconcile is reported, and the exit code says so.
if (universe && !reconciled) process.exitCode = 1;
