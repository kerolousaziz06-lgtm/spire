// ============================================================
// records.ts -- subledger records: assets, loans, prepayments and dividend
// declarations (ACCOUNTING_LAB_SPEC §10.11).
//
// A record holds the terms a linked transaction needs (an asset's useful
// life, a loan's rate and classification, a prepayment's coverage) and its
// running balances. Records never replace the general ledger:
//
//   - every journal line on a subledger account names its record (`ref`);
//   - the records' balances must equal the ledger accounts they detail,
//     both in total and record by record (opening amount + the journal
//     lines carrying the record's ref). The check is an invariant
//     (`subledger-reconciliation`, statements.ts), so a transaction that
//     would desynchronise a record is rejected;
//   - records are a pure function of the opening records and the accepted
//     transactions, in order, so replay reconstructs them exactly.
//
// Depreciation and prepaid recognition use cumulative rounding: after n of
// N months the cumulative amount is round(base × n / N), and each
// transaction takes the difference from the previous cumulative amount.
// The parts therefore add up exactly to the base: after the last month the
// total is the base, with no rounding residue, and it can never exceed it.
//
// Phase 5E.2 adds contracts (deferred revenue), customer deposits, accrued
// liabilities by nature, credit-loss counters, treasury stock and asset
// disposals. Contracts, deposits and accrued natures reconcile line by
// line like the others; treasury stock and its paid-in capital reconcile in
// total and to the retained earnings charges in the journal.
// ============================================================
import { account, type AccountId } from './chart';
import { normalDelta } from './balances';
import type { Issue, JournalEntry } from './journal';
import { isCents, MAX_LINE_CENTS, prorate, rateToPpm, type Cents } from './money';

/** One accrual of interest, kept as the disclosed calculation basis. */
export interface InterestAccrual {
  entryId: string;
  loanId: string;
  principal: Cents;
  annualRatePpm: number;
  months: number;
  /** round(principal × rate × months ÷ 12). */
  amount: Cents;
}

export interface AssetRecord {
  id: string;
  origin: 'opening' | 'purchase';
  cost: Cents;
  salvage: Cents;
  /** Depreciable amount when the current schedule started: cost − salvage − accumulated depreciation then. */
  scheduleBase: Cents;
  /** Months of useful life remaining when the schedule started. */
  scheduleMonths: number;
  /** Months depreciated on this schedule so far (opening assets start at 0). */
  monthsTaken: number;
  /** Months depreciated in this period (at most 12). */
  periodMonths: number;
  accumulatedDepreciation: Cents;
  opening: { cost: Cents; accumulatedDepreciation: Cents };
  /** Phase 5E.2: set when the asset is disposed of; cost and accumulated depreciation are then 0. */
  disposal?: AssetDisposal;
}

/** What a disposal removed and what it was sold for (ASC 360-10-40: gain or loss = proceeds − carrying amount). */
export interface AssetDisposal {
  entryId: string;
  proceeds: Cents;
  cost: Cents;
  accumulatedDepreciation: Cents;
  carryingAmount: Cents;
  /** Positive for a gain, negative for a loss. */
  gainLoss: Cents;
}

export interface LoanRecord {
  id: string;
  origin: 'opening' | 'borrowing' | 'equipmentPurchase';
  annualRatePpm: number;
  current: Cents;
  noncurrent: Cents;
  accruedInterest: Cents;
  /** Highest principal outstanding in the period; interest cannot be charged on more. */
  peakPrincipal: Cents;
  /** Months of interest accrued in this period (at most 12). */
  interestMonths: number;
  accruals: InterestAccrual[];
  opening: { current: Cents; noncurrent: Cents; accruedInterest: Cents };
}

export interface PrepaidRecord {
  id: string;
  origin: 'opening' | 'payment';
  /** Amount spread over the schedule: the payment, or the opening balance. */
  scheduleBase: Cents;
  scheduleMonths: number;
  monthsRecognized: number;
  remaining: Cents;
  opening: { remaining: Cents };
}

export interface DividendRecord {
  id: string;
  /** 'opening': declared in an earlier period; 'period': declared in this one. */
  origin: 'opening' | 'period';
  declared: Cents;
  paid: Cents;
  unpaid: Cents;
  opening: { unpaid: Cents };
}

/** Consideration received for service transferred evenly over stated months (ASC 606 contract liability). */
export interface ContractRecord {
  id: string;
  origin: 'opening' | 'advance';
  scheduleBase: Cents;
  scheduleMonths: number;
  monthsRecognized: number;
  remaining: Cents;
  opening: { remaining: Cents };
}

/** Money received before a contract exists (ASC 606-10-25-8): a liability until applied or refunded. */
export interface DepositRecord {
  id: string;
  origin: 'opening' | 'receipt';
  received: Cents;
  applied: Cents;
  refunded: Cents;
  unapplied: Cents;
  opening: { unapplied: Cents };
}

export type AccruedNature = 'wages' | 'other';
export const ACCRUED_NATURES: readonly AccruedNature[] = Object.freeze(['wages', 'other'] as AccruedNature[]);

/** Accrued liabilities by nature; journal lines carry the nature as their ref. */
export interface AccruedRecord {
  wages: Cents;
  other: Cents;
  opening: { wages: Cents; other: Cents };
}

/** Receivables written off and recovered in this period (a recovery cannot exceed what was written off). */
export interface CreditLossRecord {
  writtenOff: Cents;
  recovered: Cents;
}

/**
 * Treasury stock under the cost method (ASC 505-30-30), one class of
 * shares. `gains` is the cumulative paid-in capital from reissuing treasury
 * shares above cost: the only paid-in capital a later reissue below cost
 * may absorb; any shortfall beyond it is charged to retained earnings.
 */
export interface TreasuryRecord {
  cost: Cents;
  gains: Cents;
  /** Reissuance shortfalls charged to retained earnings in this period. */
  retainedEarningsCharged: Cents;
  opening: { cost: Cents; gains: Cents };
}

export interface Records {
  assets: AssetRecord[];
  loans: LoanRecord[];
  prepaids: PrepaidRecord[];
  dividends: DividendRecord[];
  contracts: ContractRecord[];
  deposits: DepositRecord[];
  accrued: AccruedRecord;
  creditLosses: CreditLossRecord;
  treasury: TreasuryRecord;
}

export const emptyRecords = (): Records => ({
  assets: [], loans: [], prepaids: [], dividends: [], contracts: [], deposits: [],
  accrued: { wages: 0, other: 0, opening: { wages: 0, other: 0 } },
  creditLosses: { writtenOff: 0, recovered: 0 },
  treasury: { cost: 0, gains: 0, retainedEarningsCharged: 0, opening: { cost: 0, gains: 0 } },
});

/** Longest useful life accepted, in years, and the longest prepaid coverage, in months. */
export const MAX_USEFUL_LIFE_YEARS = 100;
export const MAX_PREPAID_MONTHS = 12;
export const PERIOD_MONTHS = 12;

/** Cumulative-rounding share: round(base × (taken + m) ÷ n) − round(base × taken ÷ n). */
export function scheduleShare(base: Cents, taken: number, months: number, scheduleMonths: number): Cents {
  return prorate(base, taken + months, scheduleMonths) - prorate(base, taken, scheduleMonths);
}

/** Interest: round(principal × rate × months ÷ 12), exact (money.ts). */
export function interestFor(principal: Cents, annualRatePpm: number, months: number): Cents {
  return prorate(principal, annualRatePpm * months, 12 * 1_000_000);
}

export function allRecordIds(r: Records): string[] {
  return [...r.assets, ...r.loans, ...r.prepaids, ...r.dividends, ...r.contracts, ...r.deposits].map((x) => x.id);
}

// ---- opening records ---------------------------------------------------------------------

export interface OpeningAsset {
  id: string;
  cost: Cents;
  accumulatedDepreciation: Cents;
  salvage: Cents;
  /** Months of useful life left at the start of the period. */
  remainingLifeMonths: number;
}

export interface OpeningLoan {
  id: string;
  current: Cents;
  noncurrent: Cents;
  annualRate: number;
  /** Interest accrued and unpaid at the start of the period. */
  accruedInterest: Cents;
}

export interface OpeningPrepaid {
  id: string;
  remaining: Cents;
  /** Months of coverage left at the start of the period (1 to 12). */
  remainingMonths: number;
}

export interface OpeningDividend {
  id: string;
  /** Declared in an earlier period and unpaid at the start of this one. */
  unpaid: Cents;
}

export interface OpeningContract {
  id: string;
  /** Deferred revenue for this contract at the start of the period. */
  remaining: Cents;
  /** Months of service left to transfer (1 to 12). */
  remainingMonths: number;
}

export interface OpeningDeposit {
  id: string;
  unapplied: Cents;
}

export interface OpeningRecords {
  assets?: OpeningAsset[];
  loans?: OpeningLoan[];
  prepaids?: OpeningPrepaid[];
  dividends?: OpeningDividend[];
  /** Phase 5E.2. */
  contracts?: OpeningContract[];
  deposits?: OpeningDeposit[];
  /** Opening accrued liabilities by nature; together they must equal the opening balance. */
  accrued?: { wages: Cents; other: Cents };
}

const nonNegCents = (v: unknown): v is Cents => isCents(v) && v >= 0 && v <= MAX_LINE_CENTS;
const intIn = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** Validates opening records and builds them. Reconciliation to balances is checked by the caller. */
export function openingRecords(o: OpeningRecords | undefined): { records: Records; errors: Issue[] } {
  const errors: Issue[] = [];
  const records = emptyRecords();
  if (o === undefined) return { records, errors };
  if (!o || typeof o !== 'object') return { records, errors: [{ code: 'INVALID_OPENING', message: 'Opening records must be an object' }] };
  const ids = new Set<string>();
  const idOk = (id: unknown, what: string): id is string => {
    if (typeof id !== 'string' || id.trim() === '') { errors.push({ code: 'INVALID_OPENING_RECORD', message: `Every opening ${what} needs an id` }); return false; }
    if (ids.has(id)) { errors.push({ code: 'DUPLICATE_ID', message: `Opening record id "${id}" is used twice` }); return false; }
    ids.add(id);
    return true;
  };
  const bad = (id: string, msg: string) => errors.push({ code: 'INVALID_OPENING_RECORD', message: `Opening record "${id}": ${msg}` });

  for (const a of o.assets ?? []) {
    if (!idOk(a?.id, 'asset')) continue;
    if (!nonNegCents(a.cost) || !nonNegCents(a.accumulatedDepreciation) || !nonNegCents(a.salvage)) { bad(a.id, 'cost, accumulated depreciation and salvage must be whole, non-negative cents'); continue; }
    if (!intIn(a.remainingLifeMonths, 0, MAX_USEFUL_LIFE_YEARS * 12)) { bad(a.id, `remaining life must be 0 to ${MAX_USEFUL_LIFE_YEARS * 12} months`); continue; }
    if (a.salvage > a.cost) { bad(a.id, 'salvage cannot exceed cost'); continue; }
    const base = a.cost - a.salvage - a.accumulatedDepreciation;
    if (base < 0) { bad(a.id, 'accumulated depreciation cannot exceed cost less salvage'); continue; }
    if (base > 0 && a.remainingLifeMonths === 0) { bad(a.id, 'an asset with depreciable cost left needs remaining life'); continue; }
    records.assets.push({
      id: a.id, origin: 'opening', cost: a.cost, salvage: a.salvage, scheduleBase: base, scheduleMonths: a.remainingLifeMonths,
      monthsTaken: 0, periodMonths: 0, accumulatedDepreciation: a.accumulatedDepreciation,
      opening: { cost: a.cost, accumulatedDepreciation: a.accumulatedDepreciation },
    });
  }
  for (const l of o.loans ?? []) {
    if (!idOk(l?.id, 'loan')) continue;
    if (!nonNegCents(l.current) || !nonNegCents(l.noncurrent) || !nonNegCents(l.accruedInterest)) { bad(l.id, 'principal and accrued interest must be whole, non-negative cents'); continue; }
    const ppm = rateToPpm(l.annualRate);
    if (ppm === null || ppm < 0 || ppm > 1_000_000) { bad(l.id, 'annual rate must be between 0% and 100%'); continue; }
    records.loans.push({
      id: l.id, origin: 'opening', annualRatePpm: ppm, current: l.current, noncurrent: l.noncurrent, accruedInterest: l.accruedInterest,
      peakPrincipal: l.current + l.noncurrent, interestMonths: 0, accruals: [],
      opening: { current: l.current, noncurrent: l.noncurrent, accruedInterest: l.accruedInterest },
    });
  }
  for (const p of o.prepaids ?? []) {
    if (!idOk(p?.id, 'prepayment')) continue;
    if (!nonNegCents(p.remaining) || p.remaining === 0) { bad(p.id, 'remaining amount must be positive whole cents'); continue; }
    if (!intIn(p.remainingMonths, 1, MAX_PREPAID_MONTHS)) { bad(p.id, `remaining coverage must be 1 to ${MAX_PREPAID_MONTHS} months`); continue; }
    records.prepaids.push({
      id: p.id, origin: 'opening', scheduleBase: p.remaining, scheduleMonths: p.remainingMonths, monthsRecognized: 0,
      remaining: p.remaining, opening: { remaining: p.remaining },
    });
  }
  for (const d of o.dividends ?? []) {
    if (!idOk(d?.id, 'dividend')) continue;
    if (!nonNegCents(d.unpaid) || d.unpaid === 0) { bad(d.id, 'unpaid amount must be positive whole cents'); continue; }
    records.dividends.push({ id: d.id, origin: 'opening', declared: 0, paid: 0, unpaid: d.unpaid, opening: { unpaid: d.unpaid } });
  }
  for (const c of o.contracts ?? []) {
    if (!idOk(c?.id, 'contract')) continue;
    if (!nonNegCents(c.remaining) || c.remaining === 0) { bad(c.id, 'deferred revenue must be positive whole cents'); continue; }
    if (!intIn(c.remainingMonths, 1, MAX_PREPAID_MONTHS)) { bad(c.id, `remaining service must be 1 to ${MAX_PREPAID_MONTHS} months`); continue; }
    records.contracts.push({
      id: c.id, origin: 'opening', scheduleBase: c.remaining, scheduleMonths: c.remainingMonths, monthsRecognized: 0,
      remaining: c.remaining, opening: { remaining: c.remaining },
    });
  }
  for (const d of o.deposits ?? []) {
    if (!idOk(d?.id, 'deposit')) continue;
    if (!nonNegCents(d.unapplied) || d.unapplied === 0) { bad(d.id, 'unapplied deposit must be positive whole cents'); continue; }
    records.deposits.push({ id: d.id, origin: 'opening', received: 0, applied: 0, refunded: 0, unapplied: d.unapplied, opening: { unapplied: d.unapplied } });
  }
  if (o.accrued !== undefined) {
    const a = o.accrued;
    if (!a || typeof a !== 'object' || !nonNegCents(a.wages) || !nonNegCents(a.other)) {
      errors.push({ code: 'INVALID_OPENING_RECORD', message: 'Opening accrued wages and other accrued expenses must be whole, non-negative cents' });
    } else {
      records.accrued = { wages: a.wages, other: a.other, opening: { wages: a.wages, other: a.other } };
    }
  }
  return { records, errors };
}

// ---- reconciliation --------------------------------------------------------------------------

/** Ledger account totals each subledger must equal. */
export function recordTotals(r: Records): Partial<Record<AccountId, Cents>> {
  const s = <T,>(xs: T[], f: (x: T) => Cents) => xs.reduce((t, x) => t + f(x), 0);
  return {
    propertyPlantEquipment: s(r.assets, (a) => a.cost),
    accumulatedDepreciation: s(r.assets, (a) => a.accumulatedDepreciation),
    notesPayableCurrent: s(r.loans, (l) => l.current),
    notesPayableNoncurrent: s(r.loans, (l) => l.noncurrent),
    interestPayable: s(r.loans, (l) => l.accruedInterest),
    prepaidExpenses: s(r.prepaids, (p) => p.remaining),
    dividendsPayable: s(r.dividends, (d) => d.unpaid),
    deferredRevenue: s(r.contracts, (c) => c.remaining),
    customerDeposits: s(r.deposits, (d) => d.unapplied),
    accruedLiabilities: r.accrued.wages + r.accrued.other,
    treasuryStock: r.treasury.cost,
    paidInCapitalTreasury: r.treasury.gains,
  };
}

/** Each record's balance on each account it details. */
function recordBalances(r: Records): Map<string, Cents> {
  const m = new Map<string, Cents>();
  const put = (account: AccountId, id: string, v: Cents) => m.set(`${account}|${id}`, v);
  for (const a of r.assets) { put('propertyPlantEquipment', a.id, a.cost); put('accumulatedDepreciation', a.id, a.accumulatedDepreciation); }
  for (const l of r.loans) { put('notesPayableCurrent', l.id, l.current); put('notesPayableNoncurrent', l.id, l.noncurrent); put('interestPayable', l.id, l.accruedInterest); }
  for (const p of r.prepaids) put('prepaidExpenses', p.id, p.remaining);
  for (const d of r.dividends) put('dividendsPayable', d.id, d.unpaid);
  for (const c of r.contracts) put('deferredRevenue', c.id, c.remaining);
  for (const d of r.deposits) put('customerDeposits', d.id, d.unapplied);
  for (const n of ACCRUED_NATURES) put('accruedLiabilities', n, r.accrued[n]);
  return m;
}

function recordOpenings(r: Records): Map<string, Cents> {
  const m = new Map<string, Cents>();
  const put = (account: AccountId, id: string, v: Cents) => m.set(`${account}|${id}`, v);
  for (const a of r.assets) { put('propertyPlantEquipment', a.id, a.opening.cost); put('accumulatedDepreciation', a.id, a.opening.accumulatedDepreciation); }
  for (const l of r.loans) { put('notesPayableCurrent', l.id, l.opening.current); put('notesPayableNoncurrent', l.id, l.opening.noncurrent); put('interestPayable', l.id, l.opening.accruedInterest); }
  for (const p of r.prepaids) put('prepaidExpenses', p.id, p.opening.remaining);
  for (const d of r.dividends) put('dividendsPayable', d.id, d.opening.unpaid);
  for (const c of r.contracts) put('deferredRevenue', c.id, c.opening.remaining);
  for (const d of r.deposits) put('customerDeposits', d.id, d.opening.unapplied);
  for (const n of ACCRUED_NATURES) put('accruedLiabilities', n, r.accrued.opening[n]);
  return m;
}

/**
 * Differences between the records and the ledger: in total against the
 * account balances, and record by record against opening amount + the
 * journal lines that carry the record's ref. Empty when they reconcile.
 */
export function reconcileRecords(r: Records, balances: Readonly<Record<AccountId, Cents>>, journal: readonly JournalEntry[]): string[] {
  const out: string[] = [];
  for (const [id, total] of Object.entries(recordTotals(r)) as [AccountId, Cents][]) {
    if (balances[id] !== total) out.push(`${account(id).name}: ledger ${balances[id]}, records ${total}`);
  }
  const fromJournal = recordOpenings(r);
  for (const e of journal) for (const l of e.lines) {
    if (!account(l.account).subledger) continue;
    const key = `${l.account}|${l.ref ?? ''}`;
    if (!fromJournal.has(key)) { out.push(`${e.id}: line on ${account(l.account).name} names no known record ("${l.ref ?? ''}")`); continue; }
    fromJournal.set(key, (fromJournal.get(key) as Cents) + normalDelta(l.account, l.side, l.amount));
  }
  for (const [key, v] of recordBalances(r)) {
    if (fromJournal.get(key) !== v) out.push(`record ${key.split('|')[1]} on ${account(key.split('|')[0] as AccountId).name}: journal ${fromJournal.get(key)}, record ${v}`);
  }
  return out;
}
