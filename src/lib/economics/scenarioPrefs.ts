// ============================================================
// economics/scenarioPrefs.ts — the stored scenario assumptions (Phase 6B).
//
// One set per integration. Revived strictly: a value that is missing, not a
// finite number or out of bounds is dropped (the field falls back to empty or
// its default), never clamped. Vantage's set keeps the company key it was
// entered for, so a reload cannot attach it to another company.
// ============================================================
import { DEFAULT_COMPANY_RATE_ASSUMPTIONS, TAX_BOUNDS, type CompanyRateAssumptions } from './companyRates';
import { DEFAULT_DEAL_RATE_ASSUMPTIONS, type DealRateAssumptions } from './dealRates';
import { SHOCK_BP_BOUNDS, within } from './scenario';

export type EconScenarioPrefs = { vantage: CompanyRateAssumptions; mna: DealRateAssumptions };

export const DEFAULT_ECON_SCENARIO_PREFS: EconScenarioPrefs = { vantage: DEFAULT_COMPANY_RATE_ASSUMPTIONS, mna: DEFAULT_DEAL_RATE_ASSUMPTIONS };

const obj = (x: unknown): Record<string, unknown> | null => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const orNull = (x: unknown, min: number, max: number): number | null => (within(x, min, max) ? x : null);
const orDefault = (x: unknown, min: number, max: number, d: number): number => (within(x, min, max) ? x : d);

export function reviveCompanyRateAssumptions(raw: unknown): CompanyRateAssumptions {
  const r = obj(raw);
  if (!r) return DEFAULT_COMPANY_RATE_ASSUMPTIONS;
  const d = DEFAULT_COMPANY_RATE_ASSUMPTIONS;
  return {
    companyKey: typeof r.companyKey === 'string' && r.companyKey.length > 0 && r.companyKey.length <= 60 ? r.companyKey : null,
    shockBp: orDefault(r.shockBp, SHOCK_BP_BOUNDS.min, SHOCK_BP_BOUNDS.max, d.shockBp),
    floatingShare: orNull(r.floatingShare, 0, 1),
    passThrough: orNull(r.passThrough, 0, 1),
    useHypotheticalDebt: r.useHypotheticalDebt === true,
    hypotheticalDebt: orNull(r.hypotheticalDebt, 0, Number.MAX_VALUE),
    taxRate: orNull(r.taxRate, TAX_BOUNDS.min, TAX_BOUNDS.max),
  };
}

export function reviveDealRateAssumptions(raw: unknown): DealRateAssumptions {
  const r = obj(raw);
  const d = DEFAULT_DEAL_RATE_ASSUMPTIONS;
  if (!r) return d;
  return {
    shockBp: orDefault(r.shockBp, SHOCK_BP_BOUNDS.min, SHOCK_BP_BOUNDS.max, d.shockBp),
    passThrough: orDefault(r.passThrough, 0, 1, d.passThrough),
    cashPassThrough: orDefault(r.cashPassThrough, 0, 1, d.cashPassThrough),
  };
}

export function reviveEconScenarioPrefs(raw: unknown): EconScenarioPrefs | null {
  const r = obj(raw);
  if (!r) return null;
  return { vantage: reviveCompanyRateAssumptions(r.vantage), mna: reviveDealRateAssumptions(r.mna) };
}
