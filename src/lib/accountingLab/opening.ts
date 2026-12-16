// ============================================================
// opening.ts -- the opening position editor's draft.
//
// The student types dollars; the engine takes an OpeningPosition in
// integer cents. A draft holds the typed figures for the accounts that
// have no detailed records, and lists of records (equipment, loans,
// prepayments, unpaid dividends). The balances of record-backed accounts
// are never typed: they are the engine's record totals (recordTotals), so
// a draft can never state a PP&E balance its equipment does not explain.
//
// Whether the result is acceptable (balanced, valid records) is decided by
// the engine's validateOpening. Balancing is never automatic: the student
// asks for an explicit, disclosed equity adjustment (withBalancingEquity).
// ============================================================
import {
  fromCents, openingRecords, recordTotals, toCents,
  type AccountId, type Cents, type OpeningEquityAdjustment, type OpeningPosition,
} from '../accounting';

/** Accounts typed directly; every other balance sheet account is either record-backed or engine-only. */
export const TYPED_ACCOUNTS: readonly AccountId[] = ['cash', 'accountsReceivable', 'inventory', 'accountsPayable', 'incomeTaxPayable', 'commonStockAndApic', 'retainedEarnings'];

type Dollars = number | null;
export interface DraftAsset { id: string; cost: Dollars; accumulatedDepreciation: Dollars; salvage: Dollars; remainingLifeMonths: number | null }
export interface DraftLoan { id: string; current: Dollars; noncurrent: Dollars; annualRate: number | null; accruedInterest: Dollars }
export interface DraftPrepaid { id: string; remaining: Dollars; remainingMonths: number | null }
export interface DraftDividend { id: string; unpaid: Dollars }

export interface OpeningDraft {
  name: string;
  balances: Partial<Record<AccountId, Dollars>>;
  assets: DraftAsset[];
  loans: DraftLoan[];
  prepaids: DraftPrepaid[];
  dividends: DraftDividend[];
  adjustments: OpeningEquityAdjustment[];
}

const d = (c: Cents | undefined): Dollars => fromCents(c ?? 0);

export function draftFromOpening(name: string, o: OpeningPosition): OpeningDraft {
  const balances: OpeningDraft['balances'] = {};
  for (const a of TYPED_ACCOUNTS) balances[a] = d(o.balances[a]);
  return {
    name,
    balances,
    assets: (o.assets ?? []).map((a) => ({ id: a.id, cost: d(a.cost), accumulatedDepreciation: d(a.accumulatedDepreciation), salvage: d(a.salvage), remainingLifeMonths: a.remainingLifeMonths })),
    loans: (o.loans ?? []).map((l) => ({ id: l.id, current: d(l.current), noncurrent: d(l.noncurrent), annualRate: l.annualRate, accruedInterest: d(l.accruedInterest) })),
    prepaids: (o.prepaids ?? []).map((p) => ({ id: p.id, remaining: d(p.remaining), remainingMonths: p.remainingMonths })),
    dividends: (o.dividends ?? []).map((x) => ({ id: x.id, unpaid: d(x.unpaid) })),
    adjustments: [...(o.equityAdjustments ?? [])],
  };
}

export type DraftResult = { ok: true; opening: OpeningPosition } | { ok: false; errors: string[] };

/**
 * A draft to an engine OpeningPosition. Each typed figure is converted to
 * cents once; record-backed balances are the engine's totals of the
 * records. Missing or unreadable figures are reported, not taken as zero.
 */
export function openingFromDraft(draft: OpeningDraft): DraftResult {
  const errors: string[] = [];
  const cents = (v: Dollars, what: string): Cents => {
    const c = typeof v === 'number' ? toCents(v) : null;
    if (c === null) { errors.push(`${what}: enter an amount (0 if none).`); return 0; }
    return c;
  };
  const months = (v: number | null, what: string): number => {
    if (typeof v !== 'number' || !Number.isInteger(v)) { errors.push(`${what}: enter a whole number of months.`); return 0; }
    return v;
  };
  const name = (id: string, what: string) => {
    const s = id.trim();
    if (!s) errors.push(`Every ${what} needs a name.`);
    return s;
  };
  const balances: OpeningPosition['balances'] = {};
  for (const a of TYPED_ACCOUNTS) {
    const c = cents(draft.balances[a] ?? null, a);
    if (c !== 0) balances[a] = c;
  }
  const opening: OpeningPosition = { balances };
  const assets = draft.assets.map((a) => ({ id: name(a.id, 'piece of equipment'), cost: cents(a.cost, `${a.id || 'Equipment'} cost`), accumulatedDepreciation: cents(a.accumulatedDepreciation, `${a.id || 'Equipment'} accumulated depreciation`), salvage: cents(a.salvage, `${a.id || 'Equipment'} salvage`), remainingLifeMonths: months(a.remainingLifeMonths, `${a.id || 'Equipment'} remaining life`) }));
  const loans = draft.loans.map((l) => {
    if (typeof l.annualRate !== 'number' || !Number.isFinite(l.annualRate)) errors.push(`${l.id || 'Loan'} rate: enter a rate.`);
    return { id: name(l.id, 'loan'), current: cents(l.current, `${l.id || 'Loan'} current principal`), noncurrent: cents(l.noncurrent, `${l.id || 'Loan'} noncurrent principal`), annualRate: l.annualRate ?? 0, accruedInterest: cents(l.accruedInterest, `${l.id || 'Loan'} interest owed`) };
  });
  const prepaids = draft.prepaids.map((p) => ({ id: name(p.id, 'prepayment'), remaining: cents(p.remaining, `${p.id || 'Prepayment'} amount left`), remainingMonths: months(p.remainingMonths, `${p.id || 'Prepayment'} months left`) }));
  const dividends = draft.dividends.map((x) => ({ id: name(x.id, 'unpaid dividend'), unpaid: cents(x.unpaid, `${x.id || 'Dividend'} unpaid`) }));
  if (errors.length) return { ok: false, errors };
  if (assets.length) opening.assets = assets;
  if (loans.length) opening.loans = loans;
  if (prepaids.length) opening.prepaids = prepaids;
  if (dividends.length) opening.dividends = dividends;
  if (draft.adjustments.length) opening.equityAdjustments = draft.adjustments;
  // Record-backed balances: the engine's totals of the records (validated in full by validateOpening).
  const rec = openingRecords(opening);
  for (const [k, v] of Object.entries(recordTotals(rec.records)) as [AccountId, Cents][]) if (v !== 0) balances[k] = v;
  return { ok: true, opening };
}
