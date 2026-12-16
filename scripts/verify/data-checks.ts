// ============================================================
// data-checks.ts -- integrity checks on an exported dataset.
//
// Runs on the files the site serves (screener.json, sectors.json,
// growth.json, companies/*.json), after export and before anything is
// committed or published. Every rule is one assertion over the whole
// dataset, so the assertion count is fixed and a failing rule names every
// offending company instead of producing hundreds of lines.
//
// The checks are lettered as in docs/finance/TESTING_STRATEGY.md section
// 4.5 (Phase 3B):
//
//   A  cross-export consistency   E  provenance          I  sector benchmarks
//   B  staleness                  F  ratio reconciliation
//   C  TTM window                 G  growth/CAGR span    R  Phase 1 regression cases
//   D  negative equity            H  universe            M  market data
//                                                          U  universe lifecycle
//
// Database-level TTM integrity (four distinct, consecutive, non-overlapping
// quarters) cannot be seen in the export; ingest/validate_pipeline.py checks
// it in the database before export. C here checks what the export can show:
// the window each row says it covers.
//
// Pure: takes parsed JSON, returns the harness. No I/O, so the self-test
// (scripts/verify-data-selftest.ts) can feed it broken datasets.
// ============================================================
import { createHarness } from './harness';

/** Same constant as ingest/resolver.py, schema.sql and api/_lib/mapCompany.ts. */
export const STALE_DAYS = 400;
/** Flow and balance figures in one ratio: ending balance of the same quarter. */
export const FLOW_BALANCE_DAYS = 100;
/** Four quarters on a 52/53-week calendar: 364 or 371 days. */
export const TTM_SPAN = [350, 380] as const;
/** Three fiscal years: 1095 days, +/- 45 for 53-week years and moved year-ends. */
export const CAGR_SPAN = [1050, 1140] as const;
export const YOY_SPAN = [335, 395] as const;
/** Smallest group a percentile or median is computed over. */
export const MIN_PEERS = 3;
/**
 * Reconciliation tolerance. Every ratio is recomputed from the inputs in the
 * same file; both sides are IEEE doubles produced from Postgres NUMERIC, so
 * agreement should be exact to rounding. 1e-9 relative allows the last few
 * bits and nothing a real error could hide in.
 */
export const REL_TOL = 1e-9;
/** Market data: share of companies that must have a current price, price
 *  history (volatility, beta) and sector, and how old "current" may be.
 *  Same values as ingest/validate_pipeline.py. */
export const MARKET_MIN_COVERAGE = 0.95;
export const MARKET_MAX_AGE_DAYS = 7;
/** Sector statistics from fewer eligible companies than this are flagged. */
export const SMALL_SAMPLE_BELOW = 10;
/** How resolver.py may choose a tag other than the filer's first priority. */
const SOURCE_METHODS = ['replacement', 'component_sum', 'eps_verified', 'derived_parent'];
/** schema concept -> company-file field, for source notes. */
const CONCEPT_FIELD: Record<string, string> = {
  revenue: 'revenue', gross_profit: 'grossProfit', operating_income: 'operatingIncome',
  net_income: 'netIncome', interest_expense: 'interestExpense', total_assets: 'totalAssets',
  current_assets: 'currentAssets', inventory: 'inventory', cash: 'cash',
  total_liabilities: 'totalLiabilities', current_liabilities: 'currentLiabilities',
  total_debt: 'totalDebt', shareholders_equity: 'shareholdersEquity',
  operating_cash_flow: 'operatingCashFlow', capex: 'capex',
  depreciation_amortization: 'depreciationAmortization', shares_outstanding: 'sharesOutstanding',
};

/** DATA_COVERAGE_SPEC §6.5 and ingest/universe.py: quarantined plus
 *  under-investigation companies may not exceed 2% of the expected universe. */
export const QUARANTINE_CEILING = 0.02;
export const QUARANTINE_REASONS = ['unmapped', 'ticker_change_unverified', 'identity_conflict',
  'retrieval_failed', 'incomplete_history', 'truncated_history', 'history_unverified'];
export const allowedHeldBack = (expected: number) => Math.floor(expected * QUARANTINE_CEILING + 1e-9);

/** A row of ingest/universe.csv. A plain ticker list means every entry is active. */
export type RegistryEntry = {
  cik?: string; ticker: string; status: 'active' | 'inactive' | 'investigate';
  since?: string; reason?: string; evidence?: string; former?: string[];
  /** Other listed common-share classes of the company (Phase 3I). */
  others?: string[];
};
/** universe.json: what the run did with each registry company. */
export type UniverseRow = {
  cik: string | null; ticker: string; registry_status: string; outcome: string;
  reason: string | null; detail: string | null; since: string | null; evidence: string | null;
  former_tickers: string | null; checked_at: string; archive: string | null;
};
export type UniverseFile = {
  generated: string; count: number; expected: number; ceiling: number;
  allowed_held_back: number; counts: Record<string, number>; companies: UniverseRow[];
};

/** Parse ingest/universe.csv (# comments, quoted fields). */
export function parseRegistry(text: string): RegistryEntry[] {
  const lines = text.split('\n').filter((l) => l.trim() && !l.trimStart().startsWith('#'));
  const split = (l: string) => {
    const out: string[] = []; let cur = ''; let q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out.map((v) => v.trim());
  };
  const head = split(lines[0]);
  return lines.slice(1).map((l) => {
    const v = Object.fromEntries(split(l).map((x, i) => [head[i], x]));
    return { cik: v.cik, ticker: v.ticker.toUpperCase(), status: v.status as RegistryEntry['status'],
      since: v.since || undefined, reason: v.reason || undefined, evidence: v.evidence || undefined,
      former: (v.former_tickers || '').split(';').map((t: string) => t.trim()).filter(Boolean),
      others: (v.other_tickers || '').split(';').map((t: string) => t.trim().toUpperCase()).filter(Boolean) };
  });
}

type Num = number | null | undefined;
export type Row = Record<string, any>;
export type Company = {
  ticker: string;
  /** Other listed share classes of the same company (Phase 3I). */
  otherTickers?: string[];
  input: Record<string, number | null>;
  meta: {
    asOf: Record<string, string>;
    blanked: { field: string; reason: string }[];
    derived: { field: string; from: string }[];
    annualBasis: string[];
    referenceDate?: string | null;
    sourceNotes?: Record<string, { tag: string; method: string; note: string }>;
    price?: { value: number; asOf: string; ageDays: number } | null;
  };
};
export type Dataset = {
  screener: { generated: string; rows: Row[] };
  sectors: { sectors: Row[]; min_peers?: number; small_sample_below?: number };
  growth: { rows: Row[] };
  companies: Map<string, Company>;
  /** universe.json; null when the export predates it. */
  universe?: UniverseFile | null;
  /** archive/<CIK>.json, by CIK. */
  archive?: Map<string, any>;
  /** companies/index.json tickers, when present. */
  index?: string[] | null;
  /** companies/index.json share-class aliases: primary ticker -> other classes. */
  aliases?: Record<string, string[]> | null;
};
export type Options = {
  /** The registry (ingest/universe.csv), or a plain list of active tickers. */
  universe?: (string | RegistryEntry)[];
  /** The previous dataset, for universe and coverage comparison. */
  baseline?: Dataset | null;
  /** Phase 1 regression cases: company-file fields that were stale. */
  cases?: { ticker: string; field: string }[];
  /** Override MARKET_MIN_COVERAGE (tests only). */
  marketMinCoverage?: number;
  log?: (line: string) => void;
};

// Screener metric -> company-file inputs it is computed from.
export const DEPENDS: Record<string, string[]> = {
  revenue: ['revenue'], net_income: ['netIncome'],
  gross_margin: ['grossProfit', 'revenue'], operating_margin: ['operatingIncome', 'revenue'],
  net_margin: ['netIncome', 'revenue'], roe: ['netIncome', 'shareholdersEquity'],
  roa: ['netIncome', 'totalAssets'], debt_to_equity: ['totalDebt', 'shareholdersEquity'],
  free_cash_flow: ['operatingCashFlow', 'capex'], pe: ['netIncome'], ps: ['revenue'],
  ev_ebitda: ['operatingIncome', 'depreciationAmortization', 'totalDebt', 'cash'],
  ev_revenue: ['revenue', 'totalDebt', 'cash'],
};
const FLOW_METRICS = ['revenue', 'net_income', 'gross_margin', 'operating_margin',
  'net_margin', 'roe', 'roa', 'free_cash_flow', 'pe', 'ps', 'ev_ebitda', 'ev_revenue'];
// Which exported window date each flow metric is computed over.
const FLOW_DATE: Record<string, string> = {
  revenue: 'flows_as_of', gross_margin: 'flows_as_of', operating_margin: 'flows_as_of',
  net_margin: 'flows_as_of', ps: 'flows_as_of', ev_revenue: 'flows_as_of',
  net_income: 'net_income_as_of', roe: 'net_income_as_of', roa: 'net_income_as_of',
  pe: 'net_income_as_of', free_cash_flow: 'cash_flow_as_of', ev_ebitda: 'ebitda_as_of',
};
const FLOW_DATE_KEYS = ['flows_as_of', 'net_income_as_of', 'cash_flow_as_of', 'ebitda_as_of'];
const RANKS: [string, string, 'asc' | 'desc'][] = [
  ['net_margin_pct_in_sector', 'net_margin', 'asc'],
  ['growth_pct_in_sector', 'yoy_growth', 'asc'],
  ['cheapness_pct_in_sector', 'ev_ebitda', 'desc'],
  ['roe_pct_in_sector', 'roe', 'asc'],
];
const SECTOR_COUNTS: [string, string][] = [
  ['with_ev_ebitda', 'ev_ebitda'], ['with_pe', 'pe'], ['with_ps', 'ps'],
  ['with_ev_revenue', 'ev_revenue'], ['with_net_margin', 'net_margin'],
  ['with_roe', 'roe'], ['with_yoy_growth', 'yoy_growth'],
];
const SECTOR_MEDIANS: [string, string, number][] = [
  ['ev_ebitda_q1', 'ev_ebitda', 0.25], ['ev_ebitda_median', 'ev_ebitda', 0.5],
  ['ev_ebitda_q3', 'ev_ebitda', 0.75], ['pe_median', 'pe', 0.5],
  ['ps_median', 'ps', 0.5], ['ev_revenue_median', 'ev_revenue', 0.5],
];

const STALE_REASON = /days behind/;

export function days(later: string, earlier: string): number {
  return Math.round((Date.parse(later) - Date.parse(earlier)) / 86_400_000);
}
const has = (v: Num): v is number => typeof v === 'number' && Number.isFinite(v);
function close(a: Num, b: Num): boolean {
  if (!has(a) || !has(b)) return false;
  const s = Math.max(Math.abs(a), Math.abs(b));
  return s === 0 || Math.abs(a - b) / s <= REL_TOL;
}
/** PostgreSQL PERCENTILE_CONT. */
export function percentileCont(sorted: number[], p: number): number {
  const pos = p * (sorted.length - 1);
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
/** PostgreSQL PERCENT_RANK: (rank - 1) / (n - 1), ties share the lowest rank. */
export function percentRank(values: number[], v: number, dir: 'asc' | 'desc'): number {
  const below = values.filter((x) => (dir === 'asc' ? x < v : x > v)).length;
  return values.length > 1 ? below / (values.length - 1) : 0;
}

export function validate(d: Dataset, opt: Options = {}) {
  const h = createHarness();
  const log = opt.log ?? (() => {});
  const rows = d.screener.rows;
  const generated = d.screener.generated;

  // One assertion per rule; offenders listed beneath it.
  const rule = (name: string, offenders: string[]) => {
    const ok = offenders.length === 0;
    log(`  ${h.check(name, ok)}  ${name}${ok ? '' : `  (${offenders.length})`}`);
    for (const o of offenders.slice(0, 12)) log(`          ${o}`);
    if (offenders.length > 12) log(`          ... and ${offenders.length - 12} more`);
  };
  const each = (pred: (r: Row) => string | null) =>
    rows.map(pred).filter((x): x is string => x !== null);

  // ---------------------------------------------------------------- H
  h.section('H  universe');
  log('H  universe');
  const tickers = rows.map((r) => r.ticker as string);
  rule('every screener ticker is unique',
    tickers.filter((t, i) => tickers.indexOf(t) !== i));
  rule('every screener row has a company file',
    tickers.filter((t) => !d.companies.has(t)));
  rule('every company file has a screener row',
    [...d.companies.keys()].filter((t) => !tickers.includes(t)));
  const registry: RegistryEntry[] = (opt.universe ?? [])
    .map((e) => (typeof e === 'string' ? { ticker: e, status: 'active' as const } : e));
  const uni = d.universe?.companies ?? [];
  const uniOf = (e: RegistryEntry) => uni.find((u) => (e.cik ? u.cik === e.cik : u.ticker === e.ticker));
  const active = registry.filter((e) => e.status === 'active');
  rule('universe matches the registry: every active company published or quarantined, nothing else published',
    opt.universe
      ? [...active.filter((e) => !tickers.includes(e.ticker) && uniOf(e)?.outcome !== 'quarantined')
          .map((e) => `missing ${e.ticker}`),
         ...tickers.filter((t) => !active.some((e) => e.ticker === t)).map((t) => `unexpected ${t}`)]
      : ['no universe list supplied']);
  if (opt.baseline) {
    const before = new Set(opt.baseline.screener.rows.map((r) => r.ticker));
    // A company may leave the published set only with a recorded outcome:
    // quarantined, verified inactive, under investigation, or a verified
    // ticker change whose new ticker is published.
    const accounted = (t: string) => uni.some((u) =>
      (u.ticker === t && u.outcome !== 'processed')
      || (u.outcome === 'processed' && (u.former_tickers ?? '').split(';').includes(t) && tickers.includes(u.ticker)));
    rule('no company lost against the baseline without a recorded lifecycle outcome',
      [...before].filter((t) => !tickers.includes(t) && !accounted(t)));
    log('     coverage against the baseline (non-null rows, before -> after):');
    for (const m of [...Object.keys(DEPENDS), 'yoy_growth', 'cagr_3y']) {
      const b = opt.baseline.screener.rows.filter((r) => has(r[m])).length;
      const a = rows.filter((r) => has(r[m])).length;
      if (a !== b) log(`       ${m.padEnd(18)} ${b} -> ${a}`);
    }
  }

  // ---------------------------------------------------------------- E
  h.section('E  provenance');
  log('E  provenance');
  rule('flow metrics carry the reference date and the date of their TTM window', each((r) => {
    const miss = FLOW_METRICS.filter((m) => has(r[m]) && !r[FLOW_DATE[m]]).map((m) => `${m} (${FLOW_DATE[m]})`);
    if (FLOW_METRICS.some((m) => has(r[m])) && !r.reference_date) miss.push('reference_date');
    if (r.flows_as_of && !r.flows_from) miss.push('flows_from');
    return miss.length ? `${r.ticker}: ${miss.join(', ')}` : null;
  }));
  rule('market metrics carry the price date', each((r) =>
    ['market_cap', 'pe', 'ps', 'ev_ebitda', 'ev_revenue'].some((m) => has(r[m])) && !r.price_as_of
      ? r.ticker : null));
  rule('balance metrics carry their balance-sheet dates', each((r) => {
    const miss = [];
    if (has(r.debt_to_equity) && !r.debt_equity_as_of) miss.push('debt_to_equity');
    if (has(r.ev_ebitda) || has(r.ev_revenue)) if (!r.ev_balance_as_of) miss.push('ev');
    if ((has(r.roe) || has(r.equity)) && !r.balance_as_of) miss.push('equity');
    return miss.length ? `${r.ticker}: ${miss.join(', ')}` : null;
  }));
  rule('growth carries its fiscal year end', each((r) =>
    (has(r.yoy_growth) || has(r.cagr_3y)) && !r.growth_as_of ? r.ticker : null));
  rule('gross margin says whether gross profit was reported or derived', each((r) =>
    has(r.gross_margin) && !['reported', 'derived'].includes(r.gross_profit_basis) ? r.ticker : null));
  rule('every unavailable input carries a reason', each((r) => {
    const s = r.input_status;
    if (s === undefined) return `${r.ticker}: no input_status`;
    if (s === null) return null;
    if (typeof s !== 'object') return `${r.ticker}: input_status is not an object`;
    const bad = Object.entries(s).filter(([, v]) =>
      typeof v !== 'string' || !/^(stale:\d{4}-\d{2}-\d{2}|no_ttm|not_filing|incomplete|unresolved|not_reported)$/.test(v));
    return bad.length ? `${r.ticker}: ${bad.map(([k]) => k).join(', ')}` : null;
  }));
  rule('substituted sources carry their method and evidence, the same in both exports', each((r) => {
    const bad: string[] = [];
    const notes = (r.source_notes ?? {}) as Record<string, any>;
    const c = d.companies.get(r.ticker);
    for (const [concept, n] of Object.entries(notes)) {
      if (!n || typeof n.tag !== 'string' || !n.tag || !SOURCE_METHODS.includes(n.method) || !n.note) {
        bad.push(`${concept}: incomplete note`);
        continue;
      }
      const field = CONCEPT_FIELD[concept];
      if (!c || !field || c.input[field] === null || c.input[field] === undefined) continue;
      const cn = c.meta.sourceNotes?.[field];
      if (!cn || cn.tag !== n.tag || cn.method !== n.method) bad.push(`${concept}: company file says ${cn ? cn.tag : 'nothing'}`);
    }
    for (const [field, cn] of Object.entries(c?.meta.sourceNotes ?? {})) {
      const concept = Object.keys(CONCEPT_FIELD).find((k) => CONCEPT_FIELD[k] === field);
      if (!concept || !notes[concept] || notes[concept].tag !== cn.tag) bad.push(`${field}: not in the Screener's source notes`);
    }
    return bad.length ? `${r.ticker}: ${bad.join('; ')}` : null;
  }));
  rule('company files: reference date and a date for every value', [...d.companies.values()].flatMap((c) => {
    const out: string[] = [];
    if (!c.meta.referenceDate) out.push(`${c.ticker}: no meta.referenceDate`);
    for (const [f, v] of Object.entries(c.input)) {
      if (v !== null && !c.meta.asOf[f]) out.push(`${c.ticker}.${f}: value without a date`);
    }
    for (const b of c.meta.blanked) {
      if (!b.reason) out.push(`${c.ticker}.${b.field}: withheld without a reason`);
      if (c.input[b.field] !== null) out.push(`${c.ticker}.${b.field}: both withheld and present`);
    }
    return out;
  }));

  // ---------------------------------------------------------------- B
  h.section('B  staleness');
  log('B  staleness');
  rule(`reference date within ${STALE_DAYS} days of the export date`, each((r) =>
    FLOW_METRICS.some((m) => has(r[m])) && r.reference_date && days(generated, r.reference_date) > STALE_DAYS
      ? `${r.ticker} ${r.reference_date}` : null));
  rule(`TTM windows within ${STALE_DAYS} days of the reference date`, each((r) => {
    const bad = FLOW_DATE_KEYS.filter((k) => r[k] && r.reference_date && days(r.reference_date, r[k]) > STALE_DAYS);
    return bad.length ? `${r.ticker}: ${bad.map((k) => `${k} ${r[k]}`).join(', ')} ref ${r.reference_date}` : null;
  }));
  rule(`balance dates within ${STALE_DAYS} days of the reference date`, each((r) => {
    const bad = ['balance_as_of', 'assets_as_of', 'debt_as_of', 'cash_as_of', 'debt_equity_as_of', 'ev_balance_as_of']
      .filter((k) => r[k] && r.reference_date && days(r.reference_date, r[k]) > STALE_DAYS);
    return bad.length ? `${r.ticker}: ${bad.map((k) => `${k} ${r[k]}`).join(', ')}` : null;
  }));
  rule(`growth year within ${STALE_DAYS} days of the reference date`, each((r) =>
    r.growth_as_of && r.reference_date && days(r.reference_date, r.growth_as_of) > STALE_DAYS
      ? `${r.ticker} ${r.growth_as_of}` : null));
  rule(`company files: every value within ${STALE_DAYS} days of the reference date`,
    [...d.companies.values()].flatMap((c) => Object.entries(c.meta.asOf)
      .filter(([f, a]) => f !== 'sharePrice' && c.input[f] !== null && c.meta.referenceDate
        && days(c.meta.referenceDate, a) > STALE_DAYS)
      .map(([f, a]) => `${c.ticker}.${f} ${a}`)));

  // ---------------------------------------------------------------- A
  h.section('A  cross-export consistency');
  log('A  cross-export consistency');
  rule('no Screener metric uses an input the company file withholds as stale', each((r) => {
    const c = d.companies.get(r.ticker);
    if (!c) return null;
    const stale = new Set(c.meta.blanked.filter((b) => STALE_REASON.test(b.reason)).map((b) => b.field));
    const bad = Object.entries(DEPENDS)
      .filter(([m, deps]) => has(r[m]) && deps.some((f) => stale.has(f))).map(([m]) => m);
    return bad.length ? `${r.ticker}: ${bad.join(', ')}` : null;
  }));
  rule('one reference date per company in both exports', each((r) => {
    const c = d.companies.get(r.ticker);
    return c && r.reference_date !== undefined && c.meta.referenceDate !== r.reference_date
      ? `${r.ticker} screener ${r.reference_date} file ${c.meta.referenceDate}` : null;
  }));
  // Both exports read the same database views: a TTM flow is the same
  // four-quarter sum, a balance the same latest reading. Where both carry a
  // figure they must agree, except where the company file answers with a
  // fiscal year (annualBasis) because the TTM is unavailable -- a disclosed
  // basis difference, counted and reported rather than failed. The Screener
  // is TTM-only by design (CALCULATION_SPEC section 9.3).
  const pairs: [string, string, boolean][] = [
    ['revenue', 'revenue', true], ['net_income', 'netIncome', true],
    ['operating_income', 'operatingIncome', true], ['gross_profit', 'grossProfit', true],
    ['equity', 'shareholdersEquity', false], ['total_assets', 'totalAssets', false],
    ['cash', 'cash', false], ['total_debt', 'totalDebt', false],
  ];
  rule('same figure in both exports wherever both carry it on the same basis', each((r) => {
    const c = d.companies.get(r.ticker);
    if (!c) return null;
    const bad: string[] = [];
    for (const [s, f, flow] of pairs) {
      if (!has(r[s]) || c.input[f] === null) continue;
      if (flow && c.meta.annualBasis.includes(f)) continue;
      if (!close(r[s], c.input[f])) bad.push(`${f} ${r[s]} vs ${c.input[f]}`);
    }
    return bad.length ? `${r.ticker}: ${bad.join('; ')}` : null;
  }));
  const annualOnly = [...d.companies.values()].reduce((n, c) => n + c.meta.annualBasis.length, 0);
  log(`     disclosed basis differences: ${annualOnly} company-file fields on a fiscal-year basis (Screener: TTM only)`);

  // ---------------------------------------------------------------- C
  h.section('C  TTM window');
  log('C  TTM window');
  rule(`TTM window spans ${TTM_SPAN[0]}-${TTM_SPAN[1]} days (four quarters)`, each((r) => {
    if (!r.flows_as_of) return null;
    if (!r.flows_from) return `${r.ticker}: no window start`;
    const n = days(r.flows_as_of, r.flows_from);
    return n < TTM_SPAN[0] || n > TTM_SPAN[1] ? `${r.ticker}: ${r.flows_from}..${r.flows_as_of} (${n} days)` : null;
  }));

  // ---------------------------------------------------------------- D
  h.section('D  negative equity');
  log('D  negative equity');
  rule('no negative debt-to-equity is exported', each((r) =>
    has(r.debt_to_equity) && r.debt_to_equity < 0 ? `${r.ticker} ${r.debt_to_equity}` : null));
  rule('equity <= 0: no D/E, no ROE, no ROE rank, flagged', each((r) => {
    if (!has(r.equity) || r.equity > 0) return null;
    const bad = [];
    if (has(r.debt_to_equity)) bad.push('debt_to_equity');
    if (has(r.roe)) bad.push('roe');
    if (has(r.roe_pct_in_sector)) bad.push('roe_pct_in_sector');
    if (r.negative_equity !== true) bad.push('negative_equity flag');
    return bad.length ? `${r.ticker} (equity ${r.equity}): ${bad.join(', ')}` : null;
  }));
  rule('negative_equity flag only where equity <= 0', each((r) =>
    r.negative_equity === true && !(has(r.equity) && r.equity <= 0) ? r.ticker : null));
  rule('reported negative equity is preserved in the company file', each((r) => {
    const c = d.companies.get(r.ticker);
    return r.negative_equity === true && c && !has(c.input.shareholdersEquity) ? r.ticker : null;
  }));

  // ---------------------------------------------------------------- F
  h.section('F  ratio reconciliation');
  log('F  ratio reconciliation');
  const recon = (r: Row): string[] => {
    const bad: string[] = [];
    const want = (m: string, v: Num, cond = true) => {
      if (!has(r[m])) return;
      if (!cond) bad.push(`${m} present but its inputs are not compatible`);
      else if (!close(r[m], v)) bad.push(`${m} ${r[m]} != ${v}`);
    };
    want('gross_margin', r.gross_profit / r.revenue);
    want('operating_margin', r.operating_income / r.revenue);
    want('net_margin', r.net_income / r.revenue);
    const niNearBalance = !!r.balance_as_of && !!r.net_income_as_of
      && Math.abs(days(r.net_income_as_of, r.balance_as_of)) <= FLOW_BALANCE_DAYS;
    want('roe', r.net_income / r.equity, r.equity > 0 && niNearBalance);
    // ROA pairs net income with TOTAL ASSETS, whose date is exported as
    // assets_as_of (Phase 3I); older datasets carry only balance_as_of.
    const assetsDate = r.assets_as_of ?? r.balance_as_of;
    const niNearAssets = !!assetsDate && !!r.net_income_as_of
      && Math.abs(days(r.net_income_as_of, assetsDate)) <= FLOW_BALANCE_DAYS;
    want('roa', r.net_income / r.total_assets, r.total_assets > 0 && niNearAssets);
    want('free_cash_flow', r.ocf - r.capex);
    want('pe', r.market_cap / r.net_income, r.net_income > 0);
    want('ps', r.market_cap / r.revenue, r.revenue > 0);
    if (has(r.ebitda) && !close(r.ebitda, r.operating_income + r.d_and_a)) bad.push('ebitda != operating income + D&A');
    if (has(r.enterprise_value) && r.debt_as_of === r.ev_balance_as_of && r.cash_as_of === r.ev_balance_as_of
        && !close(r.enterprise_value, r.market_cap + r.total_debt - r.cash)) bad.push('enterprise value');
    want('ev_ebitda', r.enterprise_value / r.ebitda, r.ebitda > 0);
    want('ev_revenue', r.enterprise_value / r.revenue, r.revenue > 0);
    if (has(r.debt_to_equity) && r.debt_as_of === r.debt_equity_as_of && r.balance_as_of === r.debt_equity_as_of)
      want('debt_to_equity', r.total_debt / r.equity);
    return bad;
  };
  rule(`every ratio recomputes from its exported inputs (rel. tol. ${REL_TOL})`, each((r) => {
    const bad = recon(r);
    return bad.length ? `${r.ticker}: ${bad.join('; ')}` : null;
  }));

  // ---------------------------------------------------------------- G
  h.section('G  growth and CAGR span');
  log('G  growth and CAGR span');
  const byTicker = new Map<string, Row[]>();
  for (const g of d.growth.rows) {
    const list = byTicker.get(g.ticker) ?? [];
    list.push(g);
    byTicker.set(g.ticker, list);
  }
  rule('one growth row per company and fiscal year end', d.growth.rows
    .filter((g, i, all) => all.findIndex((x) => x.ticker === g.ticker && x.period_end === g.period_end) !== i)
    .map((g) => `${g.ticker} ${g.period_end}`));
  // Each growth row names the fiscal year it was measured against. The
  // span is checked on every row; the arithmetic wherever that earlier year
  // is itself in the file (the export keeps recent years only).
  const findRow = (t: string, end: string) => (byTicker.get(t) ?? []).find((x) => x.period_end === end);
  rule(`YoY growth compares fiscal years ${YOY_SPAN[0]}-${YOY_SPAN[1]} days apart`, d.growth.rows
    .filter((g) => has(g.yoy_growth))
    .filter((g) => {
      if (!g.prev_period_end) return true;
      const n = days(g.period_end, g.prev_period_end);
      const p = findRow(g.ticker, g.prev_period_end);
      return n < YOY_SPAN[0] || n > YOY_SPAN[1] || (p && !close(g.yoy_growth, g.revenue / p.revenue - 1));
    })
    .map((g) => `${g.ticker} ${g.period_end} vs ${g.prev_period_end ?? '?'}`));
  rule(`3-year CAGR spans ${CAGR_SPAN[0]}-${CAGR_SPAN[1]} days`, d.growth.rows
    .filter((g) => has(g.cagr_3y))
    .filter((g) => {
      if (!g.revenue_3y_ago_end) return true;
      const n = days(g.period_end, g.revenue_3y_ago_end);
      const p = findRow(g.ticker, g.revenue_3y_ago_end);
      return n < CAGR_SPAN[0] || n > CAGR_SPAN[1]
        || (p && !close(g.cagr_3y, Math.pow(g.revenue / p.revenue, 1 / 3) - 1));
    })
    .map((g) => `${g.ticker} ${g.period_end} from ${g.revenue_3y_ago_end ?? '?'}`));
  rule('Screener growth is the growth row for its fiscal year', each((r) => {
    if (!has(r.yoy_growth) && !has(r.cagr_3y)) return null;
    const g = (byTicker.get(r.ticker) ?? []).find((x) => x.period_end === r.growth_as_of);
    if (!g) return `${r.ticker}: no growth row for ${r.growth_as_of}`;
    const okY = has(r.yoy_growth) ? close(r.yoy_growth, g.yoy_growth) : true;
    const okC = has(r.cagr_3y) ? close(r.cagr_3y, g.cagr_3y) : true;
    return okY && okC ? null : r.ticker;
  }));

  // ---------------------------------------------------------------- I
  h.section('I  sector benchmarks');
  log('I  sector benchmarks');
  const bySector = new Map<string, Row[]>();
  for (const r of rows) {
    if (!r.sector) continue;
    const list = bySector.get(r.sector) ?? [];
    list.push(r);
    bySector.set(r.sector, list);
  }
  rule('sector table: one row per sector of at least 3 companies, counts match', d.sectors.sectors.flatMap((s) => {
    const members = bySector.get(s.sector) ?? [];
    const out: string[] = [];
    if (members.length < MIN_PEERS) out.push(`${s.sector}: ${members.length} companies`);
    if (s.companies !== members.length) out.push(`${s.sector}: companies ${s.companies} vs ${members.length}`);
    for (const [k, m] of SECTOR_COUNTS) {
      const n = members.filter((r) => has(r[m])).length;
      if (s[k] !== n) out.push(`${s.sector}: ${k} ${s[k]} vs ${n} eligible`);
    }
    return out;
  }));
  rule(`sector medians use eligible observations only, and only where >= ${MIN_PEERS}`, d.sectors.sectors.flatMap((s) => {
    const members = bySector.get(s.sector) ?? [];
    return SECTOR_MEDIANS.flatMap(([k, m, p]) => {
      const vals = members.map((r) => r[m]).filter(has).sort((a, b) => a - b);
      if (vals.length < MIN_PEERS) return has(s[k]) ? [`${s.sector}.${k} from ${vals.length} observations`] : [];
      return close(s[k], percentileCont(vals, p)) ? [] : [`${s.sector}.${k} ${s[k]} != ${percentileCont(vals, p)}`];
    });
  }));
  rule(`statistics from ${MIN_PEERS}-${SMALL_SAMPLE_BELOW - 1} eligible companies are flagged as small samples, and only those`,
    d.sectors.sectors.flatMap((s) => {
      const members = bySector.get(s.sector) ?? [];
      const expect = ['ev_ebitda', 'pe', 'ps', 'ev_revenue', 'net_margin', 'roe', 'yoy_growth'].filter((m) => {
        const n = members.filter((r) => has(r[m])).length;
        return n >= MIN_PEERS && n < SMALL_SAMPLE_BELOW;
      });
      const got: string[] = Array.isArray(s.small_sample) ? s.small_sample : [];
      const diff = [...expect.filter((m) => !got.includes(m)).map((m) => `${m} not flagged`),
                    ...got.filter((m) => !expect.includes(m)).map((m) => `${m} flagged`)];
      return diff.length ? [`${s.sector}: ${diff.join(', ')}`] : [];
    }));
  rule(`in-sector percentiles rank eligible peers only, and only where >= ${MIN_PEERS}`, each((r) => {
    const bad: string[] = [];
    for (const [k, m, dir] of RANKS) {
      if (!has(r[k])) continue;
      const peers = (bySector.get(r.sector) ?? []).map((x) => x[m]).filter(has);
      if (!r.sector || !has(r[m]) || peers.length < MIN_PEERS) { bad.push(`${k} without ${MIN_PEERS} eligible peers`); continue; }
      if (!close(r[k], percentRank(peers, r[m], dir)) && !(r[k] === 0 && percentRank(peers, r[m], dir) === 0)) {
        bad.push(`${k} ${r[k]} != ${percentRank(peers, r[m], dir)}`);
      }
    }
    return bad.length ? `${r.ticker}: ${bad.join('; ')}` : null;
  }));

  // ---------------------------------------------------------------- M
  // Market data comes from outside the filings and can fail as a whole.
  // A few tickers missing is partial coverage and is reported; below the
  // threshold it is a failed fetch and the dataset must not be published.
  h.section('M  market data');
  log('M  market data');
  const minCov = opt.marketMinCoverage ?? MARKET_MIN_COVERAGE;
  const coverage = (what: string, ok: (r: Row) => boolean) => {
    const missing = rows.filter((r) => !ok(r)).map((r) => r.ticker as string);
    const share = rows.length ? 1 - missing.length / rows.length : 0;
    if (share < minCov) {
      return [`${rows.length - missing.length}/${rows.length} (${(share * 100).toFixed(1)}%) have ${what}; need ${(minCov * 100).toFixed(0)}%`,
              ...missing.slice(0, 20)];
    }
    if (missing.length) log(`     partial coverage, within tolerance: ${missing.length} without ${what}: ${missing.join(', ')}`);
    return [];
  };
  const fresh = (dt: unknown) => typeof dt === 'string' && days(generated, dt) >= 0 && days(generated, dt) <= MARKET_MAX_AGE_DAYS;
  rule(`a price observed within ${MARKET_MAX_AGE_DAYS} days of the export, for at least ${(minCov * 100).toFixed(0)}% of companies`,
    // The price observation, not the market cap: market.py withholds a cap
    // it cannot reconcile to price x shares (dual-class shares), which is a
    // deliberate exclusion, not a failed fetch.
    coverage('a current price', (r) => fresh(r.price_as_of)));
  rule('no market date after the export date', each((r) =>
    typeof r.price_as_of === 'string' && days(generated, r.price_as_of) < 0 ? `${r.ticker}: ${r.price_as_of}` : null));
  rule(`a sector for at least ${(minCov * 100).toFixed(0)}% of companies`,
    coverage('a sector', (r) => typeof r.sector === 'string' && r.sector.length > 0));
  rule(`volatility and beta for at least ${(minCov * 100).toFixed(0)}% of companies`,
    coverage('volatility and beta', (r) => has(r.annual_volatility) && has(r.beta_vs_universe)));
  rule('company files: price date and age agree with the Screener and the export date', each((r) => {
    const c = d.companies.get(r.ticker);
    if (!c) return null;
    const p = c.meta.price ?? null;
    if (!r.price_as_of) return p ? `${r.ticker}: company file has a price the Screener lacks` : null;
    if (!p) return `${r.ticker}: no price in the company file`;
    if (p.asOf !== r.price_as_of) return `${r.ticker}: price dated ${p.asOf} vs ${r.price_as_of}`;
    if (p.ageDays !== days(generated, p.asOf)) return `${r.ticker}: age ${p.ageDays} days, export says ${days(generated, p.asOf)}`;
    return null;
  }));

  // ---------------------------------------------------------------- R
  // ---------------------------------------------------------------- U
  // The universe accounts for itself: every registry company has exactly
  // one outcome, the published set is exactly the processed companies, the
  // held-back set is bounded, and an inactive company is excluded with its
  // evidence while its last published file is kept unchanged.
  h.section('U  universe lifecycle');
  log('U  universe lifecycle');
  const U = d.universe;
  const allowedOutcome: Record<string, string[]> = {
    active: ['processed', 'quarantined'], inactive: ['inactive'], investigate: ['investigate'] };
  rule('universe.json records every registry company once, with an outcome its status allows',
    !U ? ['universe.json missing'] : !opt.universe ? ['no universe list supplied'] : [
      ...registry.flatMap((e) => {
        const m = uni.filter((u) => (e.cik ? u.cik === e.cik : u.ticker === e.ticker));
        if (m.length !== 1) return [`${e.ticker}: recorded ${m.length} times`];
        const u = m[0];
        return [
          ...(u.ticker !== e.ticker || u.registry_status !== e.status ? [`${e.ticker}: recorded as ${u.ticker}/${u.registry_status}, registry ${e.status}`] : []),
          ...(!allowedOutcome[e.status]?.includes(u.outcome) ? [`${e.ticker}: ${e.status} recorded as ${u.outcome}`] : []),
        ];
      }),
      ...uni.filter((u) => !registry.some((e) => (e.cik ? u.cik === e.cik : u.ticker === e.ticker)))
        .map((u) => `${u.ticker}: in universe.json, not in the registry`),
      ...(U.count !== uni.length ? [`count ${U.count} != ${uni.length} rows`] : []),
      ...(['processed', 'quarantined', 'inactive', 'investigate']
        .filter((k) => (U.counts?.[k] ?? -1) !== uni.filter((u) => u.outcome === k).length)
        .map((k) => `counts.${k} disagrees with the rows`)),
      ...(U.expected !== uni.filter((u) => u.registry_status !== 'inactive').length ? ['expected disagrees with the rows'] : []),
    ]);
  const processed = uni.filter((u) => u.outcome === 'processed').map((u) => u.ticker);
  rule('the Screener, company files and index hold exactly the processed companies',
    !U ? ['universe.json missing'] : [
      ...processed.filter((t) => !tickers.includes(t)).map((t) => `processed ${t} not in the Screener`),
      ...tickers.filter((t) => !processed.includes(t)).map((t) => `${t} published but recorded ${uni.find((u) => u.ticker === t)?.outcome ?? 'nowhere'}`),
      ...[...d.companies.keys()].filter((t) => !processed.includes(t)).map((t) => `company file ${t} not processed`),
      ...(d.index ?? processed).filter((t) => !processed.includes(t)).map((t) => `index lists ${t}`),
      ...(d.index ? processed.filter((t) => !d.index!.includes(t)).map((t) => `index misses ${t}`) : []),
    ]);
  // Share classes (Phase 3I): a company listed in several classes is ONE
  // company with one statement file. Its other classes are aliases in the
  // index, never files of their own and never another company's primary,
  // and with no reconciled per-class price its market cap is withheld.
  const files = [...d.companies.values()];
  const aliasOwners = new Map<string, string[]>();
  for (const c of files) for (const t of c.otherTickers ?? []) aliasOwners.set(t, [...(aliasOwners.get(t) ?? []), c.ticker]);
  // Only a registry file declares share classes; a plain ticker list (dev use) cannot.
  const regOthers = new Map((opt.universe ?? []).filter((e): e is RegistryEntry => typeof e !== 'string')
    .map((e) => [e.ticker, e.others ?? []]));
  const same = (a: string[] = [], b: string[] = []) => [...a].sort().join(';') === [...b].sort().join(';');
  rule('share classes: one company file each, aliases unique and indexed, no multi-class market cap',
    [
      ...[...aliasOwners].filter(([, o]) => o.length > 1).map(([t, o]) => `${t} is a class of ${o.join(' and ')}`),
      ...[...aliasOwners.keys()].filter((t) => d.companies.has(t)).map((t) => `${t} has its own company file and is a share class of ${aliasOwners.get(t)}`),
      ...files.filter((c) => regOthers.has(c.ticker) && !same(regOthers.get(c.ticker), c.otherTickers))
        .map((c) => `${c.ticker}: classes ${(c.otherTickers ?? []).join(';') || 'none'}, registry ${(regOthers.get(c.ticker) ?? []).join(';') || 'none'}`),
      ...(d.aliases ? files.filter((c) => !same(d.aliases![c.ticker], c.otherTickers)).map((c) => `${c.ticker}: index aliases disagree with the company file`) : []),
      ...rows.filter((r) => (d.companies.get(r.ticker)?.otherTickers ?? []).length > 0 && r.market_cap !== null && r.market_cap !== undefined)
        .map((r) => `${r.ticker}: market cap ${r.market_cap} for a multi-class company`),
    ]);
  const held = uni.filter((u) => u.outcome === 'quarantined' || u.outcome === 'investigate');
  const expected = uni.filter((u) => u.registry_status !== 'inactive').length;
  rule(`held-back companies within ${QUARANTINE_CEILING * 100}% of the expected universe, each with its reason`,
    !U ? ['universe.json missing'] : [
      ...(held.length > allowedHeldBack(expected)
        ? [`${held.length} of ${expected} held back, allowed ${allowedHeldBack(expected)}: ${held.map((u) => u.ticker).join(', ')}`] : []),
      ...(U.allowed_held_back !== allowedHeldBack(expected) ? [`allowed_held_back ${U.allowed_held_back} != ${allowedHeldBack(expected)}`] : []),
      ...held.filter((u) => !u.reason || !u.detail).map((u) => `${u.ticker}: no reason or detail`),
      ...held.filter((u) => u.outcome === 'quarantined' && !QUARANTINE_REASONS.includes(u.reason ?? ''))
        .map((u) => `${u.ticker}: unknown quarantine reason ${u.reason}`),
    ]);
  for (const u of held) log(`     held back ${u.ticker} (${u.outcome}: ${u.reason}): ${u.detail}`);
  const inactive = uni.filter((u) => u.outcome === 'inactive');
  const archive = d.archive ?? new Map<string, any>();
  const baseFile = (u: UniverseRow) => {
    if (!opt.baseline) return undefined;
    const prev = opt.baseline.archive?.get(u.cik ?? '');
    if (prev) return prev.last_published;
    for (const t of [u.ticker, ...(u.former_tickers ?? '').split(';').filter(Boolean)]) {
      const c = opt.baseline.companies.get(t);
      if (c) return c;
    }
    return undefined;
  };
  rule('inactive companies: dated evidence, nothing current, last published file archived unchanged',
    !U ? ['universe.json missing'] : [
      ...inactive.filter((u) => !/^\d{4}-\d{2}-\d{2}$/.test(u.since ?? '') || !u.reason || !u.evidence)
        .map((u) => `${u.ticker}: inactive without a date, reason and evidence`),
      ...inactive.filter((u) => tickers.includes(u.ticker) || d.companies.has(u.ticker))
        .map((u) => `${u.ticker}: inactive but published as current`),
      ...[...archive.keys()].filter((cik) => !inactive.some((u) => u.cik === cik))
        .map((cik) => `archive/${cik}.json for a company that is not inactive`),
      ...inactive.filter((u) => u.archive && !archive.has(u.cik ?? '')).map((u) => `${u.ticker}: ${u.archive} missing`),
      ...inactive.flatMap((u) => {
        const a = archive.get(u.cik ?? '');
        if (!a) return [];
        const out = [];
        if (a.status !== 'inactive' || a.ticker !== u.ticker || a.since !== u.since) out.push(`${u.ticker}: archive lifecycle disagrees with universe.json`);
        if (!a.last_published?.input || !a.last_published?.meta) out.push(`${u.ticker}: archive has no last published file`);
        const prev = baseFile(u);
        if (prev && JSON.stringify(prev) !== JSON.stringify(a.last_published)) out.push(`${u.ticker}: archived file differs from the last published one`);
        if (prev && !u.archive) out.push(`${u.ticker}: last published file not archived`);
        return out;
      }),
      ...inactive.filter((u) => !archive.has(u.cik ?? '') && baseFile(u)).map((u) => `${u.ticker}: last published file not archived`),
    ]);

  h.section('R  Phase 1 regression cases');
  log('R  Phase 1 regression cases');
  const cases = opt.cases ?? [];
  rule('regression case list supplied', cases.length ? [] : ['none']);
  rule('each stale Phase 1 input is now current or explicitly withheld', cases.flatMap(({ ticker, field }) => {
    const c = d.companies.get(ticker);
    if (!c) return [`${ticker}: no company file`];
    const v = c.input[field];
    if (v === null) {
      return c.meta.blanked.some((b) => b.field === field && b.reason) ? [] : [`${ticker}.${field}: blank without a reason`];
    }
    const a = c.meta.asOf[field];
    return a && c.meta.referenceDate && days(c.meta.referenceDate, a) <= STALE_DAYS
      ? [] : [`${ticker}.${field}: ${v} as of ${a ?? '?'} (reference ${c.meta.referenceDate ?? '?'})`];
  }));
  rule('no Screener metric is computed from a Phase 1 stale input that is still stale', cases.flatMap(({ ticker, field }) => {
    const r = rows.find((x) => x.ticker === ticker);
    const c = d.companies.get(ticker);
    if (!r || !c) return [];
    const stillStale = c.meta.blanked.some((b) => b.field === field && STALE_REASON.test(b.reason));
    if (!stillStale) return [];
    return Object.entries(DEPENDS).filter(([m, deps]) => deps.includes(field) && has(r[m]))
      .map(([m]) => `${ticker}.${m} uses stale ${field}`);
  }));

  return h;
}

/** Assertions validate() records: 42, plus one with a baseline. A run that
 *  records fewer fails (a rule was skipped or deleted). */
export const expectedChecks = (opt: Options) => 47 + (opt.baseline ? 1 : 0);
