// ============================================================
// opening.ts -- the opening position editor's draft.
//
// The student types dollars; the engine takes an OpeningPosition in
// integer cents. A draft holds the typed figures for the accounts that
// have no detailed records, and lists of records (equipment, loans,
// prepayments, unpaid dividends; since Phase 5E.2 also advance payments,
// customer deposits and wages and expenses owed; since Phase 5E.3 inventory
// cost layers, land and intangible assets). The balances of record-backed accounts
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
/**
 * Phase 5E.2: typed accounts shown under "More accounts". Each is the balance itself, not a record total: the
 * allowance is an estimate over all receivables; treasury stock and its paid-in capital are one class of shares.
 */
export const MORE_TYPED_ACCOUNTS: readonly AccountId[] = ['allowanceForCreditLosses', 'paidInCapitalTreasury', 'treasuryStock'];

type Dollars = number | null;
export interface DraftAsset { id: string; cost: Dollars; accumulatedDepreciation: Dollars; salvage: Dollars; remainingLifeMonths: number | null }
export interface DraftLoan { id: string; current: Dollars; noncurrent: Dollars; annualRate: number | null; accruedInterest: Dollars }
export interface DraftPrepaid { id: string; remaining: Dollars; remainingMonths: number | null }
export interface DraftDividend { id: string; unpaid: Dollars }
export interface DraftContract { id: string; remaining: Dollars; remainingMonths: number | null }
export interface DraftDeposit { id: string; unapplied: Dollars }
/** Phase 5E.3. */
export interface DraftLayer { id: string; units: number | null; cost: Dollars }
export interface DraftLand { id: string; cost: Dollars }
export interface DraftIntangible { id: string; cost: Dollars; accumulatedAmortization: Dollars; remainingLifeMonths: number | null }

export interface OpeningDraft {
  name: string;
  balances: Partial<Record<AccountId, Dollars>>;
  assets: DraftAsset[];
  loans: DraftLoan[];
  prepaids: DraftPrepaid[];
  dividends: DraftDividend[];
  /** Phase 5E.2: service paid for in advance (deferred revenue), customer deposits, and wages and expenses owed. */
  contracts: DraftContract[];
  deposits: DraftDeposit[];
  accrued: { wages: Dollars; other: Dollars };
  /**
   * Phase 5E.3: inventory by units in cost layers (when any are listed, the inventory balance is their total and
   * the typed inventory figure is not used), land, and purchased intangible assets. Optional, so a draft made
   * before 5E.3 still converts.
   */
  inventoryLayers?: DraftLayer[];
  land?: DraftLand[];
  intangibles?: DraftIntangible[];
  adjustments: OpeningEquityAdjustment[];
}

/** Phase 5E.3: true when the draft tracks its opening inventory by units, so the typed inventory figure is not used. */
export const draftUsesLayers = (d: OpeningDraft) => (d.inventoryLayers ?? []).length > 0;

/** True when the draft uses any Phase 5E.2 opening account, so the editor shows them without being asked. */
export function draftUsesMoreAccounts(d: OpeningDraft): boolean {
  return MORE_TYPED_ACCOUNTS.some((a) => (d.balances[a] ?? 0) !== 0) || d.contracts.length > 0 || d.deposits.length > 0 || (d.accrued.wages ?? 0) !== 0 || (d.accrued.other ?? 0) !== 0
    || (d.inventoryLayers ?? []).length > 0 || (d.land ?? []).length > 0 || (d.intangibles ?? []).length > 0;
}

const d = (c: Cents | undefined): Dollars => fromCents(c ?? 0);

export function draftFromOpening(name: string, o: OpeningPosition): OpeningDraft {
  const balances: OpeningDraft['balances'] = {};
  for (const a of [...TYPED_ACCOUNTS, ...MORE_TYPED_ACCOUNTS]) balances[a] = d(o.balances[a]);
  return {
    name,
    balances,
    assets: (o.assets ?? []).map((a) => ({ id: a.id, cost: d(a.cost), accumulatedDepreciation: d(a.accumulatedDepreciation), salvage: d(a.salvage), remainingLifeMonths: a.remainingLifeMonths })),
    loans: (o.loans ?? []).map((l) => ({ id: l.id, current: d(l.current), noncurrent: d(l.noncurrent), annualRate: l.annualRate, accruedInterest: d(l.accruedInterest) })),
    prepaids: (o.prepaids ?? []).map((p) => ({ id: p.id, remaining: d(p.remaining), remainingMonths: p.remainingMonths })),
    dividends: (o.dividends ?? []).map((x) => ({ id: x.id, unpaid: d(x.unpaid) })),
    contracts: (o.contracts ?? []).map((c) => ({ id: c.id, remaining: d(c.remaining), remainingMonths: c.remainingMonths })),
    deposits: (o.deposits ?? []).map((x) => ({ id: x.id, unapplied: d(x.unapplied) })),
    accrued: { wages: d(o.accrued?.wages), other: d(o.accrued?.other) },
    inventoryLayers: (o.inventoryLayers ?? []).map((l) => ({ id: l.id, units: l.units, cost: d(l.cost) })),
    land: (o.land ?? []).map((l) => ({ id: l.id, cost: d(l.cost) })),
    intangibles: (o.intangibles ?? []).map((a) => ({ id: a.id, cost: d(a.cost), accumulatedAmortization: d(a.accumulatedAmortization), remainingLifeMonths: a.remainingLifeMonths })),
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
  const layered = draftUsesLayers(draft);
  for (const a of [...TYPED_ACCOUNTS, ...MORE_TYPED_ACCOUNTS]) {
    if (a === 'inventory' && layered) continue; // the layers' total, below
    // A draft from before Phase 5E.2 has no figure for the newer accounts: that is zero, not a missing entry.
    const c = cents(draft.balances[a] ?? (MORE_TYPED_ACCOUNTS.includes(a) ? 0 : null), a);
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
  const contracts = (draft.contracts ?? []).map((c) => ({ id: name(c.id, 'advance payment'), remaining: cents(c.remaining, `${c.id || 'Advance payment'} service still owed`), remainingMonths: months(c.remainingMonths, `${c.id || 'Advance payment'} months left`) }));
  const deposits = (draft.deposits ?? []).map((x) => ({ id: name(x.id, 'customer deposit'), unapplied: cents(x.unapplied, `${x.id || 'Deposit'} unapplied`) }));
  const accrued = { wages: cents(draft.accrued?.wages ?? 0, 'Wages owed'), other: cents(draft.accrued?.other ?? 0, 'Other expenses owed') };
  const inventoryLayers = (draft.inventoryLayers ?? []).map((l) => {
    if (typeof l.units !== 'number' || !Number.isInteger(l.units) || l.units < 1) errors.push(`${l.id || 'Layer'} units: enter a whole number of units.`);
    return { id: name(l.id, 'cost layer'), units: l.units ?? 0, cost: cents(l.cost, `${l.id || 'Layer'} cost`) };
  });
  const land = (draft.land ?? []).map((l) => ({ id: name(l.id, 'piece of land'), cost: cents(l.cost, `${l.id || 'Land'} cost`) }));
  const intangibles = (draft.intangibles ?? []).map((a) => ({ id: name(a.id, 'intangible asset'), cost: cents(a.cost, `${a.id || 'Intangible'} cost`), accumulatedAmortization: cents(a.accumulatedAmortization, `${a.id || 'Intangible'} accumulated amortization`), remainingLifeMonths: months(a.remainingLifeMonths, `${a.id || 'Intangible'} remaining life`) }));
  if (errors.length) return { ok: false, errors };
  if (inventoryLayers.length) opening.inventoryLayers = inventoryLayers;
  if (land.length) opening.land = land;
  if (intangibles.length) opening.intangibles = intangibles;
  if (assets.length) opening.assets = assets;
  if (loans.length) opening.loans = loans;
  if (prepaids.length) opening.prepaids = prepaids;
  if (dividends.length) opening.dividends = dividends;
  if (contracts.length) opening.contracts = contracts;
  if (deposits.length) opening.deposits = deposits;
  if (accrued.wages !== 0 || accrued.other !== 0) opening.accrued = accrued;
  if (draft.adjustments.length) opening.equityAdjustments = draft.adjustments;
  // Record-backed balances: the engine's totals of the records (validated in full by validateOpening).
  const rec = openingRecords(opening);
  for (const [k, v] of Object.entries(recordTotals(rec.records)) as [AccountId, Cents][]) if (v !== 0) balances[k] = v;
  return { ok: true, opening };
}
