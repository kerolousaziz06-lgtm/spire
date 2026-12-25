// ============================================================
// financialSector.ts — which standard ratios do not describe a
// financial company (CALCULATION_SPEC §3.6, finding D5).
//
// Detection is by the SEC SIC code in every company file. Ranges checked
// against the SIC Manual (Division H):
//   6021-6036  commercial banks and savings institutions   (major group 60)
//   6200-6289  brokers, dealers, exchanges, investment advice (group 62;
//              EDGAR also files companies under the group code 6200)
//   6300-6411  insurance carriers and agents (groups 63, 64), including
//              6324 hospital and medical service plans
// Every other 6xxx code (credit cards, payment networks, real estate) keeps
// the standard metrics, as the specification sets out.
//
// This only says which standard ratios are NOT meaningful. Bank and insurer
// measures (net interest margin, efficiency ratio, capital ratios, combined
// ratio) are not computed: they need data the pipeline does not collect.
// ============================================================

import { parseIsoDate } from './dates';

export type FinancialGroup = 'bank' | 'insurer' | 'broker';

export function financialGroupOf(sic: string | number | null | undefined): FinancialGroup | null {
  if (sic === null || sic === undefined || sic === '') return null;
  const n = typeof sic === 'number' ? sic : Number.parseInt(String(sic), 10);
  if (!Number.isInteger(n)) return null;
  if (n >= 6020 && n <= 6036) return 'bank';
  if (n >= 6200 && n <= 6289) return 'broker';
  if (n >= 6300 && n <= 6411) return 'insurer';
  return null;
}

export const FINANCIAL_REASON =
  "Banks' and insurers' balance sheets are built from deposits, loans and policy reserves, so this standard industrial ratio does not describe their health.";

export const UNCLASSIFIED_REASON =
  'Brokers, exchanges and asset managers often file an unclassified balance sheet (no current assets or liabilities), so liquidity ratios do not apply.';

// The general guideline thresholds were set for industrial companies. For a
// bank or insurer they are not a fair yardstick even where the ratio itself
// can be read, so values are shown without a strong/weak rating.
export const GUIDELINE_NOTE =
  'Shown without a rating: the general guideline thresholds are set for industrial companies, not banks or insurers.';

/** Vantage metric keys that are Not meaningful for each group. Brokers lose
 *  liquidity ratios only when the balance sheet is unclassified (handled in
 *  analysis.ts, which knows whether current figures were reported). */
export const NOT_MEANINGFUL: Record<FinancialGroup, ReadonlySet<string>> = {
  bank: new Set(['grossMargin', 'currentRatio', 'quickRatio', 'cashRatio', 'debtToEquity',
    'evEbitda', 'fcfMargin', 'cashConversion']),
  insurer: new Set(['grossMargin', 'currentRatio', 'quickRatio', 'cashRatio', 'evEbitda']),
  broker: new Set<string>(),
};

/** Whether the group's remaining ratios may carry a guideline rating. */
export function rateable(group: FinancialGroup | null): boolean {
  return group !== 'bank' && group !== 'insurer';
}

export function groupLabel(group: FinancialGroup): string {
  return group === 'bank' ? 'a bank' : group === 'insurer' ? 'an insurer' : 'a broker, exchange or asset manager';
}

// ---- Which company is on screen ------------------------------------------
//
// Saved beside the figures (persist.ts, `vantage.profile`), so a bank filled
// from its ticker is still treated as a bank after switching modules or
// reloading. Cleared when the figures stop describing that company: reset
// to the sample, a saved company loaded, all data cleared. Editing a figure
// keeps it -- it is still the same company.
/** The date each side of the balance sheet was filed for, when the figures
 *  came from a ticker and have not been edited since. */
export type BalanceField = 'totalAssets' | 'totalLiabilities' | 'shareholdersEquity';
export const BALANCE_FIELDS: readonly BalanceField[] = ['totalAssets', 'totalLiabilities', 'shareholdersEquity'];
export type BalanceDates = Partial<Record<BalanceField, string>>;

export type CompanyProfile = {
  ticker: string; sic: string | null;
  /** The filed dates behind the balance sheet check, kept only while those
   *  three figures are the filed ones (Vantage drops them on an edit). */
  balanceDates?: BalanceDates;
};

export function reviveProfile(raw: unknown): CompanyProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.ticker !== 'string' || !r.ticker) return null;
  const sic = typeof r.sic === 'string' && /^\d{3,4}$/.test(r.sic) ? r.sic : null;
  const raws = r.balanceDates && typeof r.balanceDates === 'object' ? r.balanceDates as Record<string, unknown> : {};
  const dates: BalanceDates = {};
  for (const f of BALANCE_FIELDS) if (parseIsoDate(raws[f])) dates[f] = raws[f] as string;
  return { ticker: r.ticker, sic, ...(Object.keys(dates).length ? { balanceDates: dates } : {}) };
}
