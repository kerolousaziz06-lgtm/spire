// ============================================================
// ledger.ts -- opening position, posting, rejection and replay.
//
// The accounting state is the opening position, the settings, the ordered
// list of accepted journal entries and the subledger records those
// transactions built. Everything else (balances, statements, invariants)
// is derived by statements.ts.
//
// postTransaction() is pure. It returns either a new, frozen state, or the
// *same* state object with the reasons for rejection. A transaction is
// accepted only if every step passes:
//
//   1. its id is a non-empty string not already used by a transaction or
//      a record;
//   2. its inputs are valid, the records it names exist, it stays within
//      the available balances, and it builds journal entries
//      (transactions.ts);
//   3. each entry passes the structural rules (journal.ts);
//   4. no non-cash asset or liability would fall below zero (the
//      available-balance rule as a backstop for every path, raw journal
//      entries included);
//   5. after tentatively posting it, every accounting invariant holds on
//      the complete, tax-adjusted statements, including the reconciliation
//      of the records to the ledger (statements.ts).
//
// replay() runs a transaction list from the opening position through
// postTransaction and keeps the state after each step. Nothing depends on
// the clock or on randomness, so the same inputs always give the same
// history and the same records, and the state after step k equals
// replaying the first k transactions.
// ============================================================
import { ACCOUNTS, account, isAccountId, type AccountId } from './chart';
import { validateEntry, type Issue, type JournalEntry } from './journal';
import { formatCents, isCents, MAX_LINE_CENTS, rateToPpm, type Cents } from './money';
import { applyEntries, zeroBalances, type Balances } from './balances';
import { allRecordIds, openingRecords, recordTotals, COST_FLOWS, type OpeningRecords, type Records } from './records';
import {
  buildReport,
  type LedgerSettings, type OpeningEquityAdjustment, type Report, type ResolvedSettings,
} from './statements';
import { buildEntries, type Transaction } from './transactions';

/** Opening balances in normal-balance terms. Balance sheet accounts only; omitted accounts are zero. */
export type OpeningBalances = Partial<Record<AccountId, Cents>>;

/**
 * The opening position: balances as stated, explicit equity adjustments,
 * and the records behind every subledger balance (an opening PP&E balance
 * needs its assets, notes payable their loans, and so on).
 */
export interface OpeningPosition extends OpeningRecords {
  balances: OpeningBalances;
  equityAdjustments?: OpeningEquityAdjustment[];
}

/** The illustrative starting company (ACCOUNTING_LAB_SPEC §3): 100,000 of cash funded by shares. */
export const DEFAULT_OPENING: Readonly<OpeningPosition> = Object.freeze({ balances: Object.freeze({ cash: 10_000_000, commonStockAndApic: 10_000_000 }) });

/** Illustrative, editable income tax rate when tax is turned on (approved for Phase 5B). */
export const ILLUSTRATIVE_TAX_RATE = 0.25;

/** Tax off by default (§4.3); 25% when the student turns it on. */
export const DEFAULT_SETTINGS: Readonly<LedgerSettings> = Object.freeze({ incomeTax: Object.freeze({ enabled: false, rate: ILLUSTRATIVE_TAX_RATE }) });

export interface LedgerState {
  /** Opening balances after the explicit equity adjustments. */
  readonly opening: Balances;
  readonly openingAdjustments: readonly OpeningEquityAdjustment[];
  readonly settings: ResolvedSettings;
  /** Accepted transaction entries in order (the engine's tax entries are in report.journal only). */
  readonly entries: readonly JournalEntry[];
  /** Subledger records built from the opening records and the accepted transactions. */
  readonly records: Records;
  /** Dividends declared by accepted transactions (from their inputs). */
  readonly dividendsDeclared: Cents;
  /** Ids of accepted transactions, in order. */
  readonly accepted: readonly string[];
  /** Statements and invariants for this state. */
  readonly report: Report;
}

export type PostResult =
  | { status: 'accepted'; state: LedgerState; entries: readonly JournalEntry[]; warnings: Issue[] }
  | { status: 'rejected'; state: LedgerState; errors: Issue[] };

export type Created =
  | { ok: true; state: LedgerState; warnings: Issue[] }
  | { ok: false; errors: Issue[] };

export interface HistoryRecord {
  index: number;
  transaction: Transaction;
  status: 'accepted' | 'rejected';
  entries: readonly JournalEntry[];
  errors: Issue[];
  warnings: Issue[];
  /** State after this step; for a rejected step, the same object as before it. */
  state: LedgerState;
}

export type LedgerRun =
  | { ok: true; initial: LedgerState; openingWarnings: Issue[]; history: HistoryRecord[]; final: LedgerState }
  | { ok: false; errors: Issue[] };

// ---- helpers ---------------------------------------------------------------------------------

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
  }
  return o;
}

/** Signed debit total of balances: assets − (liabilities + equity) for balance sheet accounts. */
function debitTotal(b: Partial<Record<AccountId, Cents>>): Cents {
  let t = 0;
  for (const a of ACCOUNTS) {
    const v = b[a.id] ?? 0;
    t += a.normal === 'debit' ? v : -v;
  }
  return t;
}

/** A plain balances object is accepted wherever an opening position is. */
export function toOpeningPosition(o: OpeningPosition | OpeningBalances): OpeningPosition {
  return o && typeof o === 'object' && 'balances' in o ? (o as OpeningPosition) : { balances: (o ?? {}) as OpeningBalances };
}

/** Assets − (liabilities + equity) of an opening position, adjustments included; 0 when it balances. */
export function openingImbalance(opening: OpeningPosition | OpeningBalances): Cents {
  const p = toOpeningPosition(opening);
  const adj = (p.equityAdjustments ?? []).reduce((t, a) => t + a.amount, 0);
  return debitTotal(p.balances) - adj;
}

/**
 * The opening position plus one explicitly identified equity adjustment
 * that makes it balance (§3 "the editor offers a balancing equity entry";
 * approved decision 1). The adjustment is disclosed; it is not income and
 * not a cash transaction. The caller names the account and the reason.
 */
export function withBalancingEquity(
  opening: OpeningPosition | OpeningBalances,
  equity: 'commonStockAndApic' | 'retainedEarnings',
  reason = 'Balancing adjustment to the opening position',
): OpeningPosition {
  const p = toOpeningPosition(opening);
  const gap = openingImbalance(p);
  if (gap === 0) return p;
  const n = (p.equityAdjustments ?? []).length + 1;
  return { ...p, equityAdjustments: [...(p.equityAdjustments ?? []), { id: `opening-adjustment-${n}`, account: equity, amount: gap, reason }] };
}

export function resolveSettings(settings: LedgerSettings): { ok: true; settings: ResolvedSettings } | { ok: false; errors: Issue[] } {
  const errors: Issue[] = [];
  const tax = settings?.incomeTax;
  if (!tax || typeof tax.enabled !== 'boolean') errors.push({ code: 'INVALID_SETTINGS', message: 'Income tax setting must say whether tax is on' });
  const ppm = tax ? rateToPpm(tax.rate) : null;
  if (ppm === null || ppm < 0 || ppm > 1_000_000) errors.push({ code: 'INVALID_TAX_RATE', message: 'Income tax rate must be between 0% and 100%' });
  // Phase 5E.3: the inventory cost flow, FIFO when absent.
  const flow = settings?.inventoryCostFlow;
  if (flow !== undefined && !(COST_FLOWS as readonly unknown[]).includes(flow)) errors.push({ code: 'INVALID_SETTINGS', message: `Inventory cost flow must be one of: ${COST_FLOWS.join(', ')}` });
  if (errors.length) return { ok: false, errors };
  return { ok: true, settings: { incomeTaxEnabled: tax.enabled, incomeTaxRatePpm: ppm as number, inventoryCostFlow: flow ?? 'fifo' } };
}

/**
 * The negative-cash warning (L1). Raised only when the step made cash
 * negative or more negative. Limitations: the overdraft is not
 * reclassified as a liability and bears no interest.
 */
export function balanceWarnings(before: Balances, after: Balances): Issue[] {
  if (after.cash < 0 && after.cash < before.cash) {
    return [{ code: 'NEGATIVE_CASH', message: `Cash is negative (${formatCents(after.cash)}). A negative cash balance would really be an overdraft, a liability.` }];
  }
  return [];
}

/**
 * The available-balance rule: no asset or liability other than cash may be
 * taken below zero by a step (it may only stay where it was or rise).
 * Accumulated depreciation is limited per asset by its record.
 */
export function availableBalanceViolations(before: Balances, after: Balances): Issue[] {
  const out: Issue[] = [];
  for (const a of ACCOUNTS) {
    if (a.statement !== 'BS' || a.id === 'cash' || (a.classification === 'equity' && a.id !== 'paidInCapitalTreasury')) continue;
    if (after[a.id] < 0 && after[a.id] < before[a.id]) {
      out.push({ code: 'INSUFFICIENT_BALANCE', message: `${a.name} would fall to ${formatCents(after[a.id])}; a transaction cannot use more than is there` });
    }
  }
  return out;
}

function failedInvariants(r: Report): Issue[] {
  return r.invariants.filter((i) => !i.ok).map((i) => ({ code: 'INVARIANT_VIOLATION', message: `${i.id}: ${i.detail}` }));
}

// ---- opening ---------------------------------------------------------------------------------

export function validateOpening(input: OpeningPosition | OpeningBalances): {
  errors: Issue[]; warnings: Issue[]; balances: Balances | null; adjustments: OpeningEquityAdjustment[]; records: Records | null;
} {
  const fail = (errors: Issue[]) => ({ errors, warnings: [], balances: null, adjustments: [], records: null });
  if (!input || typeof input !== 'object') return fail([{ code: 'INVALID_OPENING', message: 'The opening position must be an object' }]);
  const p = toOpeningPosition(input);
  const opening = p.balances;
  if (!opening || typeof opening !== 'object') return fail([{ code: 'INVALID_OPENING', message: 'Opening balances must be an object of account amounts' }]);
  const errors: Issue[] = [];
  const b = zeroBalances();
  for (const [k, v] of Object.entries(opening)) {
    if (!isAccountId(k)) { errors.push({ code: 'UNKNOWN_ACCOUNT', message: `Opening balance for unknown account "${k}"` }); continue; }
    const def = account(k);
    if (!isCents(v)) { errors.push({ code: 'INVALID_AMOUNT', message: `Opening ${def.name} must be a whole number of cents` }); continue; }
    if (Math.abs(v) > MAX_LINE_CENTS) { errors.push({ code: 'AMOUNT_TOO_LARGE', message: `Opening ${def.name} exceeds the largest supported amount` }); continue; }
    if (def.statement === 'IS' && v !== 0) {
      errors.push({ code: 'OPENING_INCOME_ACCOUNT', message: `${def.name} must open at zero: the Lab covers one period, so income statement accounts start empty` });
      continue;
    }
    if (def.statement === 'BS' && def.id !== 'cash' && (def.classification !== 'equity' || def.id === 'paidInCapitalTreasury') && v < 0) {
      errors.push({ code: 'OPENING_NEGATIVE_BALANCE', message: `Opening ${def.name} cannot be negative` });
      continue;
    }
    b[k] = v;
  }

  // Explicit equity adjustments.
  const adjustments: OpeningEquityAdjustment[] = [];
  const adjIds = new Set<string>();
  for (const a of p.equityAdjustments ?? []) {
    if (!a || typeof a.id !== 'string' || a.id.trim() === '' || adjIds.has(a.id)) { errors.push({ code: 'INVALID_OPENING_ADJUSTMENT', message: 'Every opening equity adjustment needs a unique id' }); continue; }
    adjIds.add(a.id);
    if (a.account !== 'commonStockAndApic' && a.account !== 'retainedEarnings') { errors.push({ code: 'INVALID_OPENING_ADJUSTMENT', message: `Adjustment ${a.id}: only paid-in capital or retained earnings can be adjusted` }); continue; }
    if (!isCents(a.amount) || a.amount === 0 || Math.abs(a.amount) > MAX_LINE_CENTS) { errors.push({ code: 'INVALID_OPENING_ADJUSTMENT', message: `Adjustment ${a.id}: amount must be non-zero whole cents` }); continue; }
    if (typeof a.reason !== 'string' || a.reason.trim() === '') { errors.push({ code: 'INVALID_OPENING_ADJUSTMENT', message: `Adjustment ${a.id}: state the reason` }); continue; }
    adjustments.push({ id: a.id, account: a.account, amount: a.amount, reason: a.reason });
    b[a.account] += a.amount;
  }

  const rec = openingRecords(p);
  errors.push(...rec.errors);
  if (errors.length) return fail(errors);

  const gap = debitTotal(b);
  if (gap !== 0) {
    return fail([{ code: 'OPENING_UNBALANCED', message: `Opening balances do not balance: assets − (liabilities + equity) = ${formatCents(gap)}. Add an explicit opening equity adjustment if that is intended.` }]);
  }
  // Treasury stock and its paid-in capital have no records to enter: they are taken from the opening balances.
  rec.records.treasury = { cost: b.treasuryStock, gains: b.paidInCapitalTreasury, retainedEarningsCharged: 0, opening: { cost: b.treasuryStock, gains: b.paidInCapitalTreasury } };
  // Phase 5E.3: opening inventory without layers is held at a stated cost; it can never be tracked by units.
  if (rec.records.inventory.mode === null && b.inventory !== 0) rec.records.inventory.mode = 'cost';
  const recon: Issue[] = [];
  if (b.allowanceForCreditLosses > b.accountsReceivable) {
    recon.push({ code: 'OPENING_ALLOWANCE_EXCEEDS_RECEIVABLES', message: `The opening allowance for credit losses (${formatCents(b.allowanceForCreditLosses)}) cannot exceed gross receivables (${formatCents(b.accountsReceivable)})` });
  }
  for (const [id, total] of Object.entries(recordTotals(rec.records)) as [AccountId, Cents][]) {
    if (b[id] !== total) recon.push({ code: 'OPENING_RECORDS_MISMATCH', message: `Opening ${account(id).name} is ${formatCents(b[id])} but its records total ${formatCents(total)}` });
  }
  if (recon.length) return fail(recon);
  return { errors: [], warnings: balanceWarnings(zeroBalances(), b), balances: b, adjustments, records: rec.records };
}

export function createLedger(opening: OpeningPosition | OpeningBalances = DEFAULT_OPENING, settings: LedgerSettings = DEFAULT_SETTINGS): Created {
  const v = validateOpening(opening);
  const rs = resolveSettings(settings);
  const errors = [...v.errors, ...(rs.ok ? [] : rs.errors)];
  if (errors.length || !v.balances || !v.records || !rs.ok) return { ok: false, errors };
  const report = buildReport({ opening: v.balances, openingAdjustments: v.adjustments, entries: [], settings: rs.settings, dividendsDeclared: 0, records: v.records });
  const bad = failedInvariants(report);
  if (bad.length) return { ok: false, errors: bad };
  const state: LedgerState = deepFreeze({
    opening: v.balances, openingAdjustments: v.adjustments, settings: rs.settings, entries: [], records: v.records,
    dividendsDeclared: 0, accepted: [], report,
  });
  return { ok: true, state, warnings: v.warnings };
}

// ---- posting ---------------------------------------------------------------------------------

export function postTransaction(state: LedgerState, tx: Transaction): PostResult {
  const reject = (errors: Issue[]): PostResult => ({ status: 'rejected', state, errors });

  if (!tx || typeof tx !== 'object') return reject([{ code: 'INVALID_TRANSACTION', message: 'A transaction must be an object' }]);
  if (typeof tx.id !== 'string' || tx.id.trim() === '') return reject([{ code: 'INVALID_ID', message: 'A transaction needs a non-empty id' }]);
  if (state.accepted.includes(tx.id) || allRecordIds(state.records).includes(tx.id)) {
    return reject([{ code: 'DUPLICATE_ID', message: `The id "${tx.id}" is already used by a transaction or record` }]);
  }

  const built = buildEntries(tx, { balances: state.report.balances, records: state.records, costFlow: state.settings.inventoryCostFlow });
  if (built.errors.length) return reject(built.errors);

  const structural = built.entries.flatMap((e) => validateEntry(e));
  if (structural.length) return reject(structural);

  // Range: every pre-tax balance must stay a safe integer before statements are built.
  const pre = applyEntries(state.report.balances, built.entries);
  if (Object.values(pre).some((x) => !isCents(x) || Math.abs(x) > Number.MAX_SAFE_INTEGER / 4)) {
    return reject([{ code: 'AMOUNT_OUT_OF_RANGE', message: 'This transaction would take a balance beyond the supported range' }]);
  }

  const entries = [...state.entries, ...built.entries];
  const dividendsDeclared = state.dividendsDeclared + built.dividendsDeclared;
  const report = buildReport({ opening: state.opening, openingAdjustments: state.openingAdjustments, entries, settings: state.settings, dividendsDeclared, records: built.records });

  const overdrawn = availableBalanceViolations(state.report.balances, report.balances);
  if (overdrawn.length) return reject(overdrawn);
  const broken = failedInvariants(report);
  if (broken.length) return reject(broken);

  const warnings = built.entries.length === 0
    ? [{ code: 'NO_ACCOUNTING_EFFECT', message: 'The monetary effect is zero, so no journal entry is recorded.' }]
    : balanceWarnings(state.report.balances, report.balances);
  const next: LedgerState = deepFreeze({
    opening: state.opening, openingAdjustments: state.openingAdjustments, settings: state.settings, entries, records: built.records,
    dividendsDeclared, accepted: [...state.accepted, tx.id], report,
  });
  return { status: 'accepted', state: next, entries: built.entries, warnings };
}

// ---- replay ----------------------------------------------------------------------------------

export function replay(input: { opening?: OpeningPosition | OpeningBalances; settings?: LedgerSettings; transactions: readonly Transaction[] }): LedgerRun {
  const created = createLedger(input.opening ?? DEFAULT_OPENING, input.settings ?? DEFAULT_SETTINGS);
  if (!created.ok) return { ok: false, errors: created.errors };
  const history: HistoryRecord[] = [];
  let state = created.state;
  input.transactions.forEach((tx, index) => {
    const r = postTransaction(state, tx);
    if (r.status === 'accepted') {
      history.push({ index, transaction: tx, status: 'accepted', entries: r.entries, errors: [], warnings: r.warnings, state: r.state });
      state = r.state;
    } else {
      history.push({ index, transaction: tx, status: 'rejected', entries: [], errors: r.errors, warnings: [], state });
    }
  });
  return { ok: true, initial: created.state, openingWarnings: created.warnings, history, final: state };
}

/** State after the first k steps of a run (k = 0 is the opening position). */
export function stateAt(run: Extract<LedgerRun, { ok: true }>, k: number): LedgerState {
  if (!Number.isInteger(k) || k < 0 || k > run.history.length) throw new RangeError(`step ${k} is outside 0..${run.history.length}`);
  return k === 0 ? run.initial : run.history[k - 1].state;
}
