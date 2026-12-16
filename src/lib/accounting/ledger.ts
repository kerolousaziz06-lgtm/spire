// ============================================================
// ledger.ts -- opening position, posting, rejection and replay.
//
// The accounting state is the opening balances, the settings, and the
// ordered list of accepted journal entries. Everything else (balances,
// statements, invariants) is derived from it by statements.ts.
//
// postTransaction() is pure. It returns either a new, frozen state, or the
// *same* state object with the reasons for rejection. A transaction is
// accepted only if every step passes:
//
//   1. its id is a non-empty string not already accepted;
//   2. its inputs are valid and it builds journal entries (transactions.ts);
//   3. each entry passes the structural rules (journal.ts);
//   4. it meets its business constraints against the current balances;
//   5. after tentatively posting it, every accounting invariant holds on
//      the complete, tax-adjusted statements (statements.ts).
//
// Step 5 makes the invariants a property of every accepted state: a
// transaction that would break an identity is rejected, never posted.
//
// replay() runs a transaction list from the opening position through
// postTransaction and keeps the state after each step. Nothing depends on
// the clock or on randomness, so the same inputs always give the same
// history, and the state after step k equals replaying the first k
// transactions.
// ============================================================
import { ACCOUNTS, account, isAccountId, type AccountId } from './chart';
import { validateEntry, type Issue, type JournalEntry } from './journal';
import { formatCents, isCents, MAX_LINE_CENTS, rateToPpm, type Cents } from './money';
import {
  buildReport, zeroBalances, applyEntries,
  type Balances, type LedgerSettings, type Report, type ResolvedSettings,
} from './statements';
import { buildEntries, transactionConstraints, type Transaction } from './transactions';

/** Opening balances in normal-balance terms. Balance sheet accounts only; omitted accounts are zero. */
export type OpeningBalances = Partial<Record<AccountId, Cents>>;

/** The illustrative starting company (ACCOUNTING_LAB_SPEC §3): 100,000 of cash funded by shares. */
export const DEFAULT_OPENING: Readonly<OpeningBalances> = Object.freeze({ cash: 10_000_000, commonStockAndApic: 10_000_000 });

/**
 * Tax off by default (§4.3). The spec leaves the rate to the student and
 * sets no default; 0 is a placeholder, not a policy (decision for Phase 5B).
 */
export const DEFAULT_SETTINGS: Readonly<LedgerSettings> = Object.freeze({ incomeTax: Object.freeze({ enabled: false, rate: 0 }) });

export interface LedgerState {
  readonly opening: Balances;
  readonly settings: ResolvedSettings;
  /** Accepted transaction entries in order (the engine's tax entry is in report.journal only). */
  readonly entries: readonly JournalEntry[];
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

/** Assets − (liabilities + equity) of an opening position; 0 when it balances. */
export function openingImbalance(opening: OpeningBalances): Cents {
  return debitTotal(opening);
}

/**
 * The opening position with one equity account adjusted so it balances
 * (§3: "the editor offers a balancing equity entry"). Which equity account
 * takes the difference is the caller's choice: the spec does not say.
 */
export function withBalancingEquity(opening: OpeningBalances, equity: 'commonStockAndApic' | 'retainedEarnings'): OpeningBalances {
  const gap = openingImbalance(opening);
  return { ...opening, [equity]: (opening[equity] ?? 0) + gap };
}

export function resolveSettings(settings: LedgerSettings): { ok: true; settings: ResolvedSettings } | { ok: false; errors: Issue[] } {
  const errors: Issue[] = [];
  const tax = settings?.incomeTax;
  if (!tax || typeof tax.enabled !== 'boolean') errors.push({ code: 'INVALID_SETTINGS', message: 'Income tax setting must say whether tax is on' });
  const ppm = tax ? rateToPpm(tax.rate) : null;
  if (ppm === null || ppm < 0 || ppm > 1_000_000) errors.push({ code: 'INVALID_TAX_RATE', message: 'Income tax rate must be between 0% and 100%' });
  if (errors.length) return { ok: false, errors };
  return { ok: true, settings: { incomeTaxEnabled: tax.enabled, incomeTaxRatePpm: ppm as number } };
}

/**
 * Warnings for a legitimate but unusual result. Raised only when the step
 * made the balance negative or more negative, so an existing overdraft
 * does not warn again on every later transaction.
 */
export function balanceWarnings(before: Balances, after: Balances): Issue[] {
  const w: Issue[] = [];
  const worse = (id: AccountId) => after[id] < 0 && after[id] < before[id];
  for (const a of ACCOUNTS) {
    if (a.statement !== 'BS' || a.classification === 'equity' || !worse(a.id)) continue;
    const amt = formatCents(after[a.id]);
    if (a.id === 'cash') {
      w.push({ code: 'NEGATIVE_CASH', message: `Cash is negative (${amt}). A negative cash balance would really be an overdraft, a liability.` });
    } else if (a.id === 'accountsReceivable') {
      w.push({ code: 'RECEIVABLE_OVERCOLLECTED', message: `More was collected than customers owed: accounts receivable is ${amt}. The excess would really be a customer credit, a liability.` });
    } else if (a.id === 'inventory') {
      w.push({ code: 'INVENTORY_OVERSOLD', message: `More inventory was sold than was on hand: inventory is ${amt}.` });
    } else {
      w.push({ code: 'NEGATIVE_BALANCE', message: `${a.name} is negative (${amt}).` });
    }
  }
  const net = (b: Balances) => b.propertyPlantEquipment - b.accumulatedDepreciation;
  if (net(after) < 0 && net(after) < net(before)) {
    w.push({ code: 'ACCUMULATED_DEPRECIATION_EXCEEDS_COST', message: `Accumulated depreciation exceeds the equipment's cost: net PP&E is ${formatCents(net(after))}.` });
  }
  return w;
}

function failedInvariants(r: Report): Issue[] {
  return r.invariants.filter((i) => !i.ok).map((i) => ({ code: 'INVARIANT_VIOLATION', message: `${i.id}: ${i.detail}` }));
}

// ---- opening ---------------------------------------------------------------------------------

export function validateOpening(opening: OpeningBalances): { errors: Issue[]; warnings: Issue[]; balances: Balances | null } {
  const errors: Issue[] = [];
  if (!opening || typeof opening !== 'object') {
    return { errors: [{ code: 'INVALID_OPENING', message: 'Opening balances must be an object of account amounts' }], warnings: [], balances: null };
  }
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
    b[k] = v;
  }
  if (errors.length) return { errors, warnings: [], balances: null };
  const gap = debitTotal(b);
  if (gap !== 0) {
    return {
      errors: [{ code: 'OPENING_UNBALANCED', message: `Opening balances do not balance: assets − (liabilities + equity) = ${formatCents(gap)}` }],
      warnings: [], balances: null,
    };
  }
  return { errors: [], warnings: balanceWarnings(zeroBalances(), b), balances: b };
}

export function createLedger(opening: OpeningBalances = DEFAULT_OPENING, settings: LedgerSettings = DEFAULT_SETTINGS): Created {
  const v = validateOpening(opening);
  const rs = resolveSettings(settings);
  const errors = [...v.errors, ...(rs.ok ? [] : rs.errors)];
  if (errors.length || !v.balances || !rs.ok) return { ok: false, errors };
  const report = buildReport(v.balances, [], rs.settings, 0);
  const bad = failedInvariants(report);
  if (bad.length) return { ok: false, errors: bad };
  const state: LedgerState = deepFreeze({ opening: v.balances, settings: rs.settings, entries: [], dividendsDeclared: 0, accepted: [], report });
  return { ok: true, state, warnings: v.warnings };
}

// ---- posting ---------------------------------------------------------------------------------

export function postTransaction(state: LedgerState, tx: Transaction): PostResult {
  const reject = (errors: Issue[]): PostResult => ({ status: 'rejected', state, errors });

  if (!tx || typeof tx !== 'object') return reject([{ code: 'INVALID_TRANSACTION', message: 'A transaction must be an object' }]);
  if (typeof tx.id !== 'string' || tx.id.trim() === '') return reject([{ code: 'INVALID_ID', message: 'A transaction needs a non-empty id' }]);
  if (state.accepted.includes(tx.id)) return reject([{ code: 'DUPLICATE_ID', message: `A transaction with id "${tx.id}" is already in the ledger` }]);

  const built = buildEntries(tx);
  if (built.errors.length) return reject(built.errors);

  const structural = built.entries.flatMap((e) => validateEntry(e, 'transaction'));
  if (structural.length) return reject(structural);

  const constraints = transactionConstraints(tx, state.report.balances);
  if (constraints.length) return reject(constraints);

  if (built.entries.length === 0) {
    const next: LedgerState = deepFreeze({ ...state, accepted: [...state.accepted, tx.id] });
    return { status: 'accepted', state: next, entries: [], warnings: [{ code: 'NO_ACCOUNTING_EFFECT', message: 'Every amount is zero, so nothing is recorded.' }] };
  }

  // Range: every pre-tax balance must stay a safe integer before statements are built.
  const pre = applyEntries(state.report.balances, built.entries);
  if (Object.values(pre).some((x) => !isCents(x) || Math.abs(x) > Number.MAX_SAFE_INTEGER / 4)) {
    return reject([{ code: 'AMOUNT_OUT_OF_RANGE', message: 'This transaction would take a balance beyond the supported range' }]);
  }

  const entries = [...state.entries, ...built.entries];
  const dividendsDeclared = state.dividendsDeclared + built.dividendsDeclared;
  const report = buildReport(state.opening, entries, state.settings, dividendsDeclared);
  const broken = failedInvariants(report);
  if (broken.length) return reject(broken);

  const warnings = balanceWarnings(state.report.balances, report.balances);
  const next: LedgerState = deepFreeze({
    opening: state.opening, settings: state.settings, entries, dividendsDeclared,
    accepted: [...state.accepted, tx.id], report,
  });
  return { status: 'accepted', state: next, entries: built.entries, warnings };
}

// ---- replay ----------------------------------------------------------------------------------

export function replay(input: { opening?: OpeningBalances; settings?: LedgerSettings; transactions: readonly Transaction[] }): LedgerRun {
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
