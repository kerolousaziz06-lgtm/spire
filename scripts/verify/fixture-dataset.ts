// ============================================================
// fixture-dataset.ts -- a small synthetic dataset, valid by construction.
//
// Used by verify-data-selftest.ts (each known fault is injected into a
// copy) and by write-fixture-dataset.ts (files on disk for the CI
// publication-gate job). Never touches public/data.
// ============================================================
import { allowedHeldBack, days, percentileCont, percentRank, type Company, type Dataset,
  type RegistryEntry, type Row, type UniverseFile, type UniverseRow } from './data-checks';

// ------------------------------------------------------------------
// A valid synthetic dataset: four companies in one sector, one alone.
// Every figure is computed from its inputs, so the dataset is
// consistent by construction.
// ------------------------------------------------------------------
export const REF = '2026-09-30';
export function row(ticker: string, sector: string | null, k: number): Row {
  const revenue = 1000 * k, gp = 400 * k + 10 * k * k, oi = 200 * k, ni = 100 * k + k * k;
  const da = 50, ocf = 150 * k, capex = 40 * k;
  const assets = 5000 * k, equity = 2000 * k, debt = 800 * k + 7 * k * k, cash = 300 * k;
  const cap = 20000 * k + 900 * k * k;
  const ebitda = oi + da, ev = cap + debt - cash;
  return {
    ticker, name: ticker, sector, industry: 'X',
    revenue, net_income: ni, market_cap: cap,
    gross_margin: gp / revenue, operating_margin: oi / revenue, net_margin: ni / revenue,
    roe: ni / equity, roa: ni / assets, debt_to_equity: debt / equity,
    free_cash_flow: ocf - capex, yoy_growth: 0.1 * k, cagr_3y: Math.pow(1.1, 1) - 1 + 0.01 * k,
    pe: cap / ni, ps: cap / revenue, ev_ebitda: ev / ebitda, ev_revenue: ev / revenue,
    annual_volatility: 0.2, beta_vs_universe: 1,
    net_margin_pct_in_sector: null, growth_pct_in_sector: null,
    cheapness_pct_in_sector: null, roe_pct_in_sector: null, sector_size: 0,
    reference_date: REF, flows_from: '2025-10-01', flows_as_of: REF,
    net_income_as_of: REF, cash_flow_as_of: REF, ebitda_as_of: REF,
    balance_as_of: REF, assets_as_of: REF, debt_as_of: REF, cash_as_of: REF,
    debt_equity_as_of: REF, ev_balance_as_of: REF, price_as_of: '2026-12-15',
    growth_as_of: '2025-12-31',
    gross_profit: gp, gross_profit_basis: 'reported', operating_income: oi, d_and_a: da,
    ebitda, ocf, capex, total_assets: assets, equity, cash, total_debt: debt,
    enterprise_value: ev, negative_equity: false, input_status: null, source_notes: null,
  };
}
export function company(r: Row): Company {
  const asOf: Record<string, string> = {};
  const input: Record<string, number | null> = {
    revenue: r.revenue, grossProfit: r.gross_profit, operatingIncome: r.operating_income,
    netIncome: r.net_income, shareholdersEquity: r.equity, totalAssets: r.total_assets,
    cash: r.cash, totalDebt: r.total_debt, sharePrice: 10,
  };
  const blanked: { field: string; reason: string }[] = [];
  for (const [k, v] of Object.entries(input)) {
    if (v === null) blanked.push({ field: k, reason: 'no current twelve-month figure: the quarters do not form a TTM' });
    else asOf[k] = k === 'sharePrice' ? '2026-12-15' : REF;
  }
  return {
    ticker: r.ticker, input,
    meta: {
      asOf, blanked, derived: [], annualBasis: [], referenceDate: REF, sourceNotes: {},
      price: r.price_as_of ? { value: 10, asOf: r.price_as_of, ageDays: days('2026-12-15', r.price_as_of) } : null,
    },
  };
}
function rank(rows: Row[]) {
  const RANKS: [string, string, 'asc' | 'desc'][] = [
    ['net_margin_pct_in_sector', 'net_margin', 'asc'], ['growth_pct_in_sector', 'yoy_growth', 'asc'],
    ['cheapness_pct_in_sector', 'ev_ebitda', 'desc'], ['roe_pct_in_sector', 'roe', 'asc'],
  ];
  for (const r of rows) {
    const peers = rows.filter((x) => x.sector && x.sector === r.sector);
    r.sector_size = rows.filter((x) => x.sector === r.sector).length;
    for (const [k, m, dir] of RANKS) {
      const vals = peers.map((x) => x[m]).filter((v): v is number => typeof v === 'number');
      r[k] = r.sector && typeof r[m] === 'number' && vals.length >= 3 ? percentRank(vals, r[m], dir) : null;
    }
  }
}
function sectors(rows: Row[]): Row[] {
  const out: Row[] = [];
  for (const s of [...new Set(rows.map((r) => r.sector).filter(Boolean))]) {
    const m = rows.filter((r) => r.sector === s);
    if (m.length < 3) continue;
    const v = (k: string) => m.map((r) => r[k]).filter((x): x is number => typeof x === 'number').sort((a, b) => a - b);
    const med = (k: string, p: number) => (v(k).length >= 3 ? percentileCont(v(k), p) : null);
    out.push({
      sector: s, companies: m.length,
      with_ev_ebitda: v('ev_ebitda').length, with_pe: v('pe').length, with_ps: v('ps').length,
      with_ev_revenue: v('ev_revenue').length, with_net_margin: v('net_margin').length,
      with_roe: v('roe').length, with_yoy_growth: v('yoy_growth').length,
      ev_ebitda_q1: med('ev_ebitda', 0.25), ev_ebitda_median: med('ev_ebitda', 0.5),
      ev_ebitda_q3: med('ev_ebitda', 0.75), pe_median: med('pe', 0.5),
      ps_median: med('ps', 0.5), ev_revenue_median: med('ev_revenue', 0.5),
      small_sample: ['ev_ebitda', 'pe', 'ps', 'ev_revenue', 'net_margin', 'roe', 'yoy_growth']
        .filter((k) => v(k).length >= 3 && v(k).length < 10),
    });
  }
  return out;
}
function growth(rows: Row[]): Row[] {
  const g: Row[] = [];
  for (const r of rows) {
    // No revenue history to grow from (a blank company): no growth rows.
    if (r.yoy_growth === null) { r.cagr_3y = null; continue; }
    // Four fiscal years; the latest carries the row's growth figures.
    const rev = [1000, 1100, 1210, 1210 * (1 + r.yoy_growth)];
    const ends = ['2022-12-31', '2023-12-31', '2024-12-31', '2025-12-31'];
    r.cagr_3y = Math.pow(rev[3] / rev[0], 1 / 3) - 1;
    for (let i = 3; i >= 0; i--) {
      g.push({
        ticker: r.ticker, period_end: ends[i], revenue: rev[i],
        yoy_growth: i > 0 ? rev[i] / rev[i - 1] - 1 : null,
        cagr_3y: i === 3 ? r.cagr_3y : null,
        prev_period_end: i > 0 ? ends[i - 1] : null,
        revenue_3y_ago_end: i === 3 ? ends[0] : null,
      });
    }
  }
  return g;
}
/** A processed company with no current revenue or net income and no market
 *  cap (CLX, FERG, CHTR in the Phase 3I candidate): published with every
 *  flow figure, and everything computed from one, blank with a reason
 *  (decision C9). Its balance sheet and price stay. */
export function blankFlows(r: Row) {
  for (const k of ['revenue', 'net_income', 'market_cap', 'gross_margin', 'operating_margin', 'net_margin',
    'roe', 'roa', 'free_cash_flow', 'yoy_growth', 'cagr_3y', 'pe', 'ps', 'ev_ebitda', 'ev_revenue',
    'gross_profit', 'gross_profit_basis', 'operating_income', 'd_and_a', 'ebitda', 'ocf', 'capex',
    'enterprise_value', 'flows_from', 'flows_as_of', 'net_income_as_of', 'cash_flow_as_of',
    'ebitda_as_of', 'growth_as_of', 'ev_balance_as_of']) r[k] = null;
  r.input_status = { revenue: 'no_ttm', net_income: 'no_ttm', gross_profit: 'no_ttm', operating_income: 'no_ttm',
    depreciation_amortization: 'no_ttm', operating_cash_flow: 'no_ttm', capex: 'no_ttm' };
}

/** Lifecycle outcomes by ticker. A company whose outcome is not
 *  `processed` is left out of the published files, as the export does. */
export type Lifecycle = Record<string, Partial<UniverseRow>>;
export const cikOf = (i: number) => String(1000 + i).padStart(10, '0');

function universeFor(all: string[], lifecycle: Lifecycle, generated: string): UniverseFile {
  const companies: UniverseRow[] = all.map((ticker, i) => ({
    cik: cikOf(i), ticker, registry_status: 'active', outcome: 'processed', reason: null, detail: null,
    since: null, evidence: null, former_tickers: null, checked_at: generated, archive: null,
    ...(lifecycle[ticker] ?? {}),
  }));
  const expected = companies.filter((u) => u.registry_status !== 'inactive').length;
  const counts = Object.fromEntries(['processed', 'quarantined', 'inactive', 'investigate']
    .map((k) => [k, companies.filter((u) => u.outcome === k).length]));
  return { generated, count: companies.length, expected, ceiling: 0.02,
    allowed_held_back: allowedHeldBack(expected), counts, companies };
}

/** The registry a dataset was built from (ingest/universe.csv). */
export function registryOf(d: Dataset): RegistryEntry[] {
  return d.universe!.companies.map((u) => ({
    cik: u.cik ?? undefined, ticker: u.ticker, status: u.registry_status as RegistryEntry['status'],
    since: u.since ?? undefined, reason: u.reason ?? undefined, evidence: u.evidence ?? undefined,
    former: (u.former_tickers ?? '').split(';').filter(Boolean),
  }));
}

/** `wide` adds that many companies in a sector of their own (F01, F02 ...),
 *  for coverage thresholds that a five-company set cannot express. */
export function dataset(mutate?: (rows: Row[]) => void, wide = 0, lifecycle: Lifecycle = {}): Dataset {
  let rows = [row('AAA', 'Tech', 1), row('BBB', 'Tech', 2), row('CCC', 'Tech', 3),
              row('DDD', 'Tech', 4), row('EEE', 'Solo', 5)];
  for (let i = 1; i <= wide; i++) rows.push(row(`F${String(i).padStart(3, '0')}`, 'Wide', 5 + i));
  const all = rows.map((r) => r.ticker as string);
  rows = rows.filter((r) => (lifecycle[r.ticker]?.outcome ?? 'processed') === 'processed');
  mutate?.(rows);
  const g = growth(rows);
  rank(rows);
  return {
    screener: { generated: '2026-12-15', rows },
    sectors: { sectors: sectors(rows) },
    growth: { rows: g },
    companies: new Map(rows.map((r) => [r.ticker, company(r)])),
    universe: universeFor(all, lifecycle, '2026-12-15'),
    archive: new Map(),
    index: null,
  };
}
export const UNIVERSE = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'];
export const CASES = [{ ticker: 'AAA', field: 'netIncome' }];
