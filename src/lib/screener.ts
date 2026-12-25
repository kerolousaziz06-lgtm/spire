// ============================================================
// screener.ts — filtering and ranking over the stored universe.
//
// Pure: no React, no fetch, no DOM. The heavy lifting already happened in
// SQL (ingest/analytics.sql) -- ratios, sector medians, percentile ranks
// and measured volatility are all computed there, over the whole universe
// at once. This file only does what a user's live interaction needs:
// narrow a list and sort it.
//
// That split is deliberate. Recomputing a sector median in the browser
// would mean two implementations of the same statistic, and the one the
// screen shows would be the one nobody verified.
// ============================================================

import { FINANCIAL_REASON, financialGroupOf, type FinancialGroup } from './financialSector';

/** One row of the screener view, as exported to /data/screener.json. */
export type ScreenerRow = {
  ticker: string;
  name: string;
  sector: string | null;
  industry: string | null;
  revenue: number | null;
  net_income: number | null;
  market_cap: number | null;
  gross_margin: number | null;
  operating_margin: number | null;
  net_margin: number | null;
  roe: number | null;
  roa: number | null;
  debt_to_equity: number | null;
  free_cash_flow: number | null;
  yoy_growth: number | null;
  cagr_3y: number | null;
  pe: number | null;
  ps: number | null;
  ev_ebitda: number | null;
  ev_revenue: number | null;
  annual_volatility: number | null;
  beta_vs_universe: number | null;
  net_margin_pct_in_sector: number | null;
  growth_pct_in_sector: number | null;
  cheapness_pct_in_sector: number | null;
  roe_pct_in_sector: number | null;
  sector_size: number | null;
  /** SEC SIC code: exported since Phase 3D, looked up from the company
   *  file for older exports (screenerData.ts). */
  sic: string | null;
  /** Equity <= 0: D/E and ROE are not meaningful (CALCULATION_SPEC §9.2). */
  negative_equity: boolean;
  /** Metrics set to null because they are not meaningful for this row,
   *  with the reason. Null, so filters exclude them and sorts put them
   *  last; the reason is shown as "n/m" in the table. */
  not_meaningful: Partial<Record<Metric, string>>;
};

export type SectorComp = {
  sector: string;
  companies: number;
  with_ev_ebitda: number;
  ev_ebitda_q1: number | null;
  ev_ebitda_median: number | null;
  ev_ebitda_q3: number | null;
  pe_median: number | null;
  ps_median: number | null;
  ev_revenue_median: number | null;
  /** Eligible companies behind each statistic. Exports before Phase 3B
   *  carry only with_ev_ebitda; the rest are then null (unknown). */
  with_pe: number | null;
  with_ps: number | null;
  with_ev_revenue: number | null;
  /** Metrics whose statistic rests on 3 to 9 eligible companies; null when
   *  the export predates the flag (CALCULATION_SPEC §9.9). */
  small_sample: string[] | null;
};

/** Numeric columns a user may filter or sort on. */
export type Metric =
  | 'market_cap' | 'revenue' | 'net_income'
  | 'gross_margin' | 'operating_margin' | 'net_margin'
  | 'roe' | 'roa' | 'debt_to_equity' | 'free_cash_flow'
  | 'yoy_growth' | 'cagr_3y'
  | 'pe' | 'ps' | 'ev_ebitda' | 'ev_revenue'
  | 'annual_volatility' | 'beta_vs_universe';

export type MetricSpec = {
  key: Metric;
  label: string;
  /** How to render it. Percentages are stored as fractions. */
  kind: 'pct' | 'ratio' | 'money';
  /** A one-line meaning, because no number appears here without one. */
  meaning: string;
  /** true when a LOWER value is the better one (cheap multiples). */
  lowerIsBetter?: boolean;
};

export const METRICS: MetricSpec[] = [
  { key: 'market_cap',        label: 'Market cap',       kind: 'money',
    meaning: 'What the market says the equity is worth today.' },
  { key: 'revenue',           label: 'Revenue (TTM)',    kind: 'money',
    meaning: 'Sales over the last twelve months.' },
  { key: 'net_income',        label: 'Net income (TTM)', kind: 'money',
    meaning: 'What was left after every cost, over the last twelve months.' },
  { key: 'yoy_growth',        label: 'Revenue growth',   kind: 'pct',
    meaning: 'Latest full year against the one before it.' },
  { key: 'cagr_3y',           label: 'Growth, 3y',       kind: 'pct',
    meaning: 'Compound annual revenue growth over three years — not an average of yearly rates.' },
  { key: 'gross_margin',      label: 'Gross margin',     kind: 'pct',
    meaning: 'What survives the direct cost of the product.' },
  { key: 'operating_margin',  label: 'Operating margin', kind: 'pct',
    meaning: 'What survives running the whole business.' },
  { key: 'net_margin',        label: 'Net margin',       kind: 'pct',
    meaning: 'What survives everything, including tax and interest.' },
  { key: 'roe',               label: 'Return on equity', kind: 'pct',
    meaning: 'Net income per dollar of shareholders’ equity. A small equity base raises it.' },
  { key: 'roa',               label: 'Return on assets', kind: 'pct',
    meaning: 'Net income per dollar of total assets. Interest is deducted first, so borrowing costs lower it.' },
  { key: 'debt_to_equity',    label: 'Debt / equity',    kind: 'ratio',
    meaning: 'Borrowed capital against owners’ capital.', lowerIsBetter: true },
  { key: 'free_cash_flow',    label: 'Free cash flow',   kind: 'money',
    meaning: 'Operating cash left after capital spending.' },
  { key: 'pe',                label: 'P/E',              kind: 'ratio',
    meaning: 'Price per dollar of earnings. Blank on losses, where it is not meaningful.', lowerIsBetter: true },
  { key: 'ps',                label: 'P/S',              kind: 'ratio',
    meaning: 'Price per dollar of sales.', lowerIsBetter: true },
  { key: 'ev_ebitda',         label: 'EV / EBITDA',      kind: 'ratio',
    meaning: 'Enterprise value against operating income before depreciation and amortization.', lowerIsBetter: true },
  { key: 'ev_revenue',        label: 'EV / Revenue',     kind: 'ratio',
    meaning: 'Whole-company value against sales.', lowerIsBetter: true },
  // Labels say what is actually computed (finding D4, CALCULATION_SPEC §9.6;
  // ingest/analytics.sql company_risk). The benchmark is NOT the S&P 500.
  { key: 'annual_volatility', label: 'Volatility (2y daily)', kind: 'pct',
    meaning: 'Sample standard deviation of daily price returns over about the last two years, annualised by √252. Measured, not assumed; needs at least 120 trading days.' },
  { key: 'beta_vs_universe',  label: 'Beta vs Spire universe', kind: 'ratio',
    meaning: 'Beta against the equal-weighted average daily return of the companies in this universe (not the S&P 500), over about two years. 1.0 moves like the average company here.' },
];

export const METRIC_BY_KEY: Record<Metric, MetricSpec> =
  Object.fromEntries(METRICS.map((m) => [m.key, m])) as Record<Metric, MetricSpec>;

/** A single numeric constraint. Either bound may be left open. */
export type Filter = { metric: Metric; min: number | null; max: number | null };

export type Query = {
  sectors: string[];          // empty = every sector
  filters: Filter[];
  sortBy: Metric;
  sortDir: 'asc' | 'desc';
  search: string;
};

export const EMPTY_QUERY: Query = {
  sectors: [], filters: [], sortBy: 'market_cap', sortDir: 'desc', search: '',
};

/**
 * Apply a query. A row whose value for a filtered metric is NULL is
 * EXCLUDED, never treated as zero.
 *
 * That is the whole reason this is worth stating: a company with no
 * usable EV/EBITDA is not "infinitely cheap", and coercing its NULL to 0
 * would float it to the top of a cheapest-first list — the exact class of
 * confidently wrong answer the rest of this codebase is built to avoid.
 * The SQL takes the same position, which is why the multiple is NULL
 * rather than negative for a loss-making company.
 */
export function runQuery(rows: ScreenerRow[], q: Query): ScreenerRow[] {
  const needle = q.search.trim().toUpperCase();

  const out = rows.filter((r) => {
    if (q.sectors.length && (!r.sector || !q.sectors.includes(r.sector))) return false;
    if (needle && !r.ticker.includes(needle)
        && !(r.name ?? '').toUpperCase().includes(needle)) return false;
    for (const f of q.filters) {
      const v = r[f.metric];
      if (v === null || !Number.isFinite(v)) return false;
      if (f.min !== null && v < f.min) return false;
      if (f.max !== null && v > f.max) return false;
    }
    return true;
  });

  // NULLs sort LAST in both directions. A missing figure is not the
  // smallest figure, and letting it lead an ascending sort would put
  // every unmeasurable company at the top of "cheapest first".
  const dir = q.sortDir === 'asc' ? 1 : -1;
  return out.sort((a, b) => {
    const x = a[q.sortBy], y = b[q.sortBy];
    const xn = x === null || !Number.isFinite(x);
    const yn = y === null || !Number.isFinite(y);
    if (xn && yn) return a.ticker.localeCompare(b.ticker);
    if (xn) return 1;
    if (yn) return -1;
    return (x! - y!) * dir;
  });
}

/** How many rows carry a usable value for each metric — shown so an empty
 *  result reads as "nobody reports this" rather than "the tool is broken". */
export function coverage(rows: ScreenerRow[], metric: Metric): number {
  return rows.reduce((n, r) => {
    const v = r[metric];
    return n + (v !== null && Number.isFinite(v) ? 1 : 0);
  }, 0);
}

export function sectorsOf(rows: ScreenerRow[]): string[] {
  return [...new Set(rows.map((r) => r.sector).filter((s): s is string => !!s))].sort();
}

// ---- Not meaningful values (CALCULATION_SPEC §1.1, §3.6, §9.2) ----------
//
// The SQL already NULLs D/E and ROE on negative equity, but exports before
// Phase 3B do not: there MCD's D/E is -116.5, which passed a "max D/E 1"
// filter as low leverage (finding S1). A negative D/E can only come from
// negative equity (debt is never negative), so the row is recognised from
// it. Bank and insurer metrics are applied here, by SIC, for every export.
export const NEGATIVE_EQUITY_NOTE =
  "Not meaningful: shareholders' equity is negative, so ratios that divide by equity have no normal reading.";

/** The Screener columns that are Not meaningful for each financial group:
 *  the Screener counterparts of the Vantage list (free cash flow stands in
 *  for FCF margin, which rests on the same operating cash flow). */
export const SCREENER_NOT_MEANINGFUL: Record<FinancialGroup, Metric[]> = {
  bank: ['gross_margin', 'debt_to_equity', 'ev_ebitda', 'free_cash_flow'],
  insurer: ['gross_margin', 'ev_ebitda'],
  broker: [],
};

export function markNotMeaningful(row: ScreenerRow): ScreenerRow {
  const out: ScreenerRow = { ...row, not_meaningful: { ...row.not_meaningful } };
  if (out.negative_equity) {
    for (const k of ['debt_to_equity', 'roe'] as const) {
      out[k] = null;
      out.not_meaningful[k] = NEGATIVE_EQUITY_NOTE;
    }
    out.roe_pct_in_sector = null;
  }
  const group = financialGroupOf(out.sic);
  if (group) {
    for (const k of SCREENER_NOT_MEANINGFUL[group]) {
      out[k] = null;
      out.not_meaningful[k] = `Not meaningful: ${FINANCIAL_REASON}`;
    }
    if (out.not_meaningful.ev_ebitda) out.cheapness_pct_in_sector = null;
  }
  return out;
}

/** Whether a sector statistic is descriptive only: it rests on 3 to 9
 *  eligible companies, or the export does not say how many (CALCULATION_SPEC
 *  §9.9). Such a statistic is never used to rate a company. */
export function descriptiveOnly(comp: SectorComp | null, key: string, eligible: number | null): boolean {
  if (!comp) return false;
  if (comp.small_sample) return comp.small_sample.includes(key);
  return eligible === null || eligible < 10;
}
