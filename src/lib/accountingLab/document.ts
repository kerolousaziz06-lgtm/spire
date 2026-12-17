// ============================================================
// document.ts -- the Accounting Lab's working state, outside React.
//
// The Lab's state is a document: the opening position, the settings and
// the ordered list of ACCEPTED transactions. Everything the screen shows
// (journal, records, statements, checks) is the engine's replay of that
// document (src/lib/accounting, replay()). Nothing here computes a
// statement figure.
//
// Rules this file guarantees:
//
//   - A document in the Lab always replays with every transaction
//     accepted. Every action (add, edit, delete, move, change settings,
//     change the opening position) replays the edited document first and
//     is refused, with the engine's reason, if any step would be rejected.
//     A refused action returns no document, so the accepted state cannot
//     change.
//   - Undo and redo move between documents that were valid when they were
//     current. Because replay is deterministic, restoring a document
//     restores exactly the state it had.
//   - Persisted data (the working document and saved scenarios) is
//     rebuilt field by field from a whitelist, then replayed, before it is
//     used. Anything that fails is dropped, never repaired by guessing.
//
// Pure functions; the only memory is a WeakMap cache of replays keyed by
// the (immutable) document object.
// ============================================================
import {
  account, isAccountId, isCashFlowLineId, isCents, postTransaction, replay,
  COST_FLOWS, DEFAULT_OPENING, DEFAULT_SETTINGS, DEPRECIATION_METHODS, ILLUSTRATIVE_TAX_RATE, MAX_LINE_CENTS, MAX_UNITS, TRANSACTION_KINDS,
  type AccountId, type Issue, type JournalLine, type LedgerRun, type LedgerSettings,
  type OpeningPosition, type Transaction, type TransactionKind,
} from '../accounting';

/**
 * The Lab's own schema version (decision D12; ACCOUNTING_LAB_PERIODS_SPEC §8).
 * 1: Phases 5C–5E.1. 2: Phase 5E.2 (Tier 1 transactions, new opening
 * records, `allowanceRelease` on collections). 3: Phase 5E.3 (Tier 2
 * transactions, units on inventory transactions, depreciation methods,
 * inventory layers, land and intangibles in the opening position, the
 * inventory cost flow setting). Stored under separate keys (storage.ts);
 * the global persist.ts version is never bumped for the Lab.
 */
export const LAB_SCHEMA_VERSION = 3;
export type LabSchema = 1 | 2 | 3;
/** Bounded so storage and replay time can never become the failure mode. */
export const MAX_LAB_TRANSACTIONS = 200;
export const MAX_UNDO = 50;
export const LAB_NAME_MAX = 40;
const MAX_JOURNAL_LINES = 12;
const MAX_ID = 64;
const MAX_TEXT = 200;
const MAX_RECORDS = 20;

export interface LabDocument {
  /** The business's display name. */
  name: string;
  opening: OpeningPosition;
  settings: LedgerSettings;
  /** Accepted transactions, in order. */
  transactions: Transaction[];
}

export type LabRun = Extract<LedgerRun, { ok: true }>;

export type Evaluation =
  | { ok: true; run: LabRun }
  /** failedAt: index of the first rejected transaction, or null when the opening or settings fail. */
  | { ok: false; errors: Issue[]; failedAt: number | null };

export type ActionResult =
  | { ok: true; doc: LabDocument; warnings: Issue[] }
  /** candidate: the document that was tried and refused (for explaining the refusal; never applied). */
  | { ok: false; errors: Issue[]; failedAt: number | null; candidate: LabDocument };

// ---- sample positions --------------------------------------------------------------------------

/** The illustrative starting company of ACCOUNTING_LAB_SPEC §3: 100,000 of cash funded by shares. */
export const SIMPLE_DOCUMENT: LabDocument = {
  name: 'Simple company',
  opening: { balances: { ...DEFAULT_OPENING.balances } },
  settings: { incomeTax: { enabled: false, rate: ILLUSTRATIVE_TAX_RATE } },
  transactions: [],
};

/**
 * A fictional bike workshop part-way through its life, so that every
 * linked transaction has something to act on from the start: equipment to
 * depreciate, a loan to pay interest on, insurance paid in advance, a
 * dividend declared last year and not yet paid. Round numbers, not data.
 *
 *   Assets: cash 40,000 + receivables 6,000 + inventory 12,000 + prepaid 3,000
 *           + equipment 50,000 − accumulated depreciation 10,000 = 101,000
 *   Liabilities: payables 5,000 + loan 30,000 (6,000 current) + dividends 2,000 = 37,000
 *   Equity: paid-in capital 50,000 + retained earnings 14,000 = 64,000
 */
export const SAMPLE_BUSINESS_DOCUMENT: LabDocument = {
  name: 'Harbor Street Bikes',
  opening: {
    balances: {
      cash: 4_000_000, accountsReceivable: 600_000, inventory: 1_200_000, prepaidExpenses: 300_000,
      propertyPlantEquipment: 5_000_000, accumulatedDepreciation: 1_000_000,
      accountsPayable: 500_000, notesPayableCurrent: 600_000, notesPayableNoncurrent: 2_400_000, dividendsPayable: 200_000,
      commonStockAndApic: 5_000_000, retainedEarnings: 1_400_000,
    },
    assets: [{ id: 'Workshop tools', cost: 5_000_000, accumulatedDepreciation: 1_000_000, salvage: 500_000, remainingLifeMonths: 84 }],
    loans: [{ id: 'Bank loan', current: 600_000, noncurrent: 2_400_000, annualRate: 0.06, accruedInterest: 0 }],
    prepaids: [{ id: 'Shop insurance', remaining: 300_000, remainingMonths: 3 }],
    dividends: [{ id: 'Last year’s dividend', unpaid: 200_000 }],
  },
  settings: { incomeTax: { enabled: false, rate: ILLUSTRATIVE_TAX_RATE } },
  transactions: [],
};

export const DEFAULT_LAB_DOCUMENT = SIMPLE_DOCUMENT;

// ---- evaluation --------------------------------------------------------------------------------

const cache = new WeakMap<LabDocument, Evaluation>();

/** Replays the document through the engine. Never throws. */
export function evaluate(doc: LabDocument): Evaluation {
  const hit = cache.get(doc);
  if (hit) return hit;
  let out: Evaluation;
  try {
    const run = replay({ opening: doc.opening, settings: doc.settings, transactions: doc.transactions });
    if (!run.ok) out = { ok: false, errors: run.errors, failedAt: null };
    else {
      const bad = run.history.find((h) => h.status === 'rejected');
      out = bad ? { ok: false, errors: bad.errors, failedAt: bad.index } : { ok: true, run };
    }
  } catch (e) {
    out = { ok: false, errors: [{ code: 'ENGINE_ERROR', message: `The engine could not replay this document (${String(e)})` }], failedAt: null };
  }
  cache.set(doc, out);
  return out;
}

/** The replay of a document the Lab already holds (always valid). Throws if it is not. */
export function runOf(doc: LabDocument): LabRun {
  const e = evaluate(doc);
  if (!e.ok) throw new Error(`Lab document does not replay: ${e.errors.map((x) => x.message).join('; ')}`);
  return e.run;
}

function attempt(doc: LabDocument): ActionResult {
  const e = evaluate(doc);
  if (!e.ok) return { ok: false, errors: e.errors, failedAt: e.failedAt, candidate: doc };
  const last = e.run.history[e.run.history.length - 1];
  return { ok: true, doc, warnings: last ? last.warnings : e.run.openingWarnings };
}

// ---- ids ---------------------------------------------------------------------------------------

function openingRecordIds(o: OpeningPosition): string[] {
  return [...(o.assets ?? []), ...(o.loans ?? []), ...(o.prepaids ?? []), ...(o.dividends ?? []), ...(o.contracts ?? []), ...(o.deposits ?? [])].map((r) => r.id);
}

/** The next free transaction id: t1, t2, ... never reusing a transaction or opening record id. */
export function nextTransactionId(doc: LabDocument): string {
  const used = new Set([...doc.transactions.map((t) => t.id), ...openingRecordIds(doc.opening)]);
  let n = doc.transactions.reduce((m, t) => {
    const k = /^t(\d+)$/.exec(t.id);
    return k ? Math.max(m, Number(k[1])) : m;
  }, 0) + 1;
  while (used.has(`t${n}`)) n++;
  return `t${n}`;
}

// ---- actions -----------------------------------------------------------------------------------

/**
 * Posts one transaction after the last. The engine decides: a rejected
 * transaction returns its reasons and no document.
 */
export function addTransaction(doc: LabDocument, tx: Transaction): ActionResult {
  if (doc.transactions.length >= MAX_LAB_TRANSACTIONS) {
    return { ok: false, errors: [{ code: 'LAB_FULL', message: `The Lab holds at most ${MAX_LAB_TRANSACTIONS} transactions. Delete some or reset.` }], failedAt: null, candidate: doc };
  }
  const run = runOf(doc);
  const r = postTransaction(run.final, tx);
  if (r.status === 'rejected') return { ok: false, errors: r.errors, failedAt: doc.transactions.length, candidate: { ...doc, transactions: [...doc.transactions, tx] } };
  const next: LabDocument = { ...doc, transactions: [...doc.transactions, tx] };
  // Extend the cached replay instead of replaying from the start: replay is
  // deterministic, so this is the same run replay() would return.
  cache.set(next, {
    ok: true,
    run: { ...run, history: [...run.history, { index: doc.transactions.length, transaction: tx, status: 'accepted', entries: r.entries, errors: [], warnings: r.warnings, state: r.state }], final: r.state },
  });
  return { ok: true, doc: next, warnings: r.warnings };
}

/** Replaces transaction `index`, keeping its id so records created by it keep their name. */
export function replaceTransaction(doc: LabDocument, index: number, tx: Transaction): ActionResult {
  if (!Number.isInteger(index) || index < 0 || index >= doc.transactions.length) return outOfRange(doc, index);
  const kept = { ...tx, id: doc.transactions[index].id } as Transaction;
  const transactions = doc.transactions.map((t, i) => (i === index ? kept : t));
  return attempt({ ...doc, transactions });
}

export function removeTransaction(doc: LabDocument, index: number): ActionResult {
  if (!Number.isInteger(index) || index < 0 || index >= doc.transactions.length) return outOfRange(doc, index);
  return attempt({ ...doc, transactions: doc.transactions.filter((_, i) => i !== index) });
}

export function moveTransaction(doc: LabDocument, from: number, to: number): ActionResult {
  const n = doc.transactions.length;
  if (!Number.isInteger(from) || from < 0 || from >= n) return outOfRange(doc, from);
  if (!Number.isInteger(to) || to < 0 || to >= n) return outOfRange(doc, to);
  const transactions = [...doc.transactions];
  const [t] = transactions.splice(from, 1);
  transactions.splice(to, 0, t);
  return attempt({ ...doc, transactions });
}

export function changeSettings(doc: LabDocument, settings: LedgerSettings): ActionResult {
  // Phase 5E.3: the cost flow is kept only when set, so a document that never chose one is unchanged.
  const flow = settings.inventoryCostFlow;
  return attempt({ ...doc, settings: { incomeTax: { enabled: settings.incomeTax.enabled, rate: settings.incomeTax.rate }, ...(flow ? { inventoryCostFlow: flow } : {}) } });
}

/** A new opening position, replaying the existing transactions on it. */
export function changeOpening(doc: LabDocument, opening: OpeningPosition, name = doc.name): ActionResult {
  return attempt({ ...doc, name: cleanName(name, doc.name), opening });
}

/** Back to the opening position: the transactions are cleared, opening and settings kept. */
export function resetTransactions(doc: LabDocument): LabDocument {
  return { ...doc, transactions: [] };
}

function outOfRange(doc: LabDocument, i: number): ActionResult {
  return { ok: false, errors: [{ code: 'NO_SUCH_TRANSACTION', message: `There is no transaction #${i + 1}` }], failedAt: null, candidate: doc };
}

function cleanName(name: unknown, fallback: string): string {
  const s = typeof name === 'string' ? name.trim().slice(0, LAB_NAME_MAX) : '';
  return s || fallback;
}

// ---- undo / redo -------------------------------------------------------------------------------

export interface LabSession {
  doc: LabDocument;
  past: LabDocument[];
  future: LabDocument[];
}

export const sessionOf = (doc: LabDocument): LabSession => ({ doc, past: [], future: [] });

/** Makes `doc` current; the previous document becomes undoable and redo is cleared. */
export function commit(s: LabSession, doc: LabDocument): LabSession {
  if (doc === s.doc) return s;
  return { doc, past: [...s.past, s.doc].slice(-MAX_UNDO), future: [] };
}

export function undo(s: LabSession): LabSession {
  if (s.past.length === 0) return s;
  return { doc: s.past[s.past.length - 1], past: s.past.slice(0, -1), future: [s.doc, ...s.future] };
}

export function redo(s: LabSession): LabSession {
  if (s.future.length === 0) return s;
  return { doc: s.future[0], past: [...s.past, s.doc].slice(-MAX_UNDO), future: s.future.slice(1) };
}

// ---- reviving persisted data -------------------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown, max = MAX_ID): x is string => typeof x === 'string' && x.trim() !== '' && x.length <= max;
const cents = (x: unknown): x is number => isCents(x) && Math.abs(x) <= MAX_LINE_CENTS;
const int = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && Math.abs(x) <= 10_000;
/** Phase 5E.3: units of inventory or production, up to the engine's limit. */
const units = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= MAX_UNITS;
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const oneOf = <T extends string>(x: unknown, xs: readonly T[]): x is T => typeof x === 'string' && (xs as readonly string[]).includes(x);

class Invalid extends Error {}
function need<T>(ok: boolean, v: T): T {
  if (!ok) throw new Invalid();
  return v;
}

type FieldType = 'cents' | 'int' | 'units' | 'rate' | 'id' | readonly string[];

const FIELDS: Record<Exclude<TransactionKind, 'journal' | 'purchaseEquipment' | 'purchaseLand'>, Record<string, FieldType>> = {
  issueEquity: { amount: 'cents' },
  borrow: { amount: 'cents', classification: ['current', 'noncurrent'], annualRate: 'rate' },
  repayDebt: { loanId: 'id', portion: ['current', 'noncurrent'], amount: 'cents' },
  reclassifyDebt: { loanId: 'id', amount: 'cents' },
  accrueInterest: { loanId: 'id', principal: 'cents', months: 'int', settlement: ['accrued', 'paid'] },
  payInterest: { loanId: 'id', amount: 'cents' },
  depreciate: { assetId: 'id', months: 'int' },
  purchaseInventory: { cost: 'cents', payment: ['cash', 'account'] },
  paySupplier: { amount: 'cents' },
  sale: { price: 'cents', costOfGoods: 'cents', payment: ['cash', 'credit'] },
  collectReceivable: { amount: 'cents' },
  payOperatingExpense: { amount: 'cents' },
  prepayExpense: { amount: 'cents', coverageMonths: 'int' },
  recognizePrepaid: { prepaidId: 'id', months: 'int' },
  dividend: { amount: 'cents', settlement: ['paid', 'declared'] },
  payDividend: { declarationId: 'id', amount: 'cents' },
  payIncomeTax: { amount: 'cents' },
  // Schema 2 (Phase 5E.2).
  accrueExpense: { nature: ['wages', 'other'], amount: 'cents' },
  payAccrued: { nature: ['wages', 'other'], amount: 'cents' },
  payWages: { amount: 'cents' },
  receiveAdvance: { amount: 'cents', coverageMonths: 'int' },
  recognizeDeferred: { contractId: 'id', months: 'int' },
  receiveDeposit: { amount: 'cents' },
  applyDeposit: { depositId: 'id', amount: 'cents', costOfGoods: 'cents' },
  refundDeposit: { depositId: 'id', amount: 'cents' },
  estimateCreditLosses: { expectedLossRate: 'rate' },
  writeOffReceivable: { amount: 'cents' },
  recoverReceivable: { amount: 'cents' },
  disposeAsset: { assetId: 'id', proceeds: 'cents' },
  repurchaseShares: { amount: 'cents' },
  reissueTreasuryShares: { cost: 'cents', proceeds: 'cents' },
  // Schema 3 (Phase 5E.3).
  returnSale: { saleId: 'id', units: 'units', refund: 'cents' },
  writeDownInventory: { netRealizableValuePerUnit: 'cents' },
  changeEstimate: { assetId: 'id' },
  purchaseIntangible: { cost: 'cents', usefulLifeYears: 'int' },
  amortize: { intangibleId: 'id', months: 'int' },
  testImpairment: { assetId: 'id', undiscountedCashFlows: 'cents', fairValue: 'cents' },
};

/** Optional fields, from the schema that introduced them: kept when present, never added. */
const OPTIONAL_FIELDS: Partial<Record<TransactionKind, Record<string, FieldType>>> = {
  collectReceivable: { allowanceRelease: 'cents' },
  recoverReceivable: { allowanceRelease: 'cents' },
};
/** Phase 5E.3 optional fields (schema 3 only). */
const OPTIONAL_FIELDS_V3: Partial<Record<TransactionKind, Record<string, FieldType>>> = {
  collectReceivable: { discount: 'cents' },
  depreciate: { units: 'units' },
  purchaseInventory: { units: 'units' },
  sale: { units: 'units' },
  applyDeposit: { units: 'units' },
  purchaseEquipment: { method: DEPRECIATION_METHODS, totalUnits: 'units', decliningFactor: 'rate' },
  returnSale: { allowanceRelease: 'cents' },
  writeDownInventory: { replacementCostPerUnit: 'cents', normalProfitPerUnit: 'cents' },
  changeEstimate: { remainingLifeMonths: 'int', salvage: 'cents', remainingUnits: 'units' },
};

function field(raw: Obj, key: string, t: FieldType): unknown {
  const v = raw[key];
  if (t === 'cents') return need(cents(v), v);
  if (t === 'int') return need(int(v), v);
  if (t === 'units') return need(units(v), v);
  if (t === 'rate') return need(finite(v), v);
  if (t === 'id') return need(str(v), v);
  return need(oneOf(v, t), v);
}

function copyFields(raw: Obj, spec: Record<string, FieldType>): Obj {
  const out: Obj = {};
  for (const [k, t] of Object.entries(spec)) out[k] = field(raw, k, t);
  return out;
}

function reviveLine(raw: unknown): JournalLine {
  if (!isObj(raw)) throw new Invalid();
  const line: JournalLine = {
    account: need(isAccountId(raw.account), raw.account as AccountId),
    side: need(oneOf(raw.side, ['debit', 'credit'] as const), raw.side as 'debit' | 'credit'),
    amount: need(cents(raw.amount), raw.amount as number),
  };
  if (raw.cashFlow !== undefined) line.cashFlow = need(isCashFlowLineId(raw.cashFlow), raw.cashFlow as JournalLine['cashFlow']);
  if (raw.ref !== undefined) line.ref = need(str(raw.ref), raw.ref as string);
  return line;
}

/** The 19 kinds of schema 1. A schema 1 payload may use only these, with their schema 1 fields. */
export const V1_TRANSACTION_KINDS: readonly TransactionKind[] = Object.freeze(TRANSACTION_KINDS.slice(0, 19));
/** The 33 kinds of schema 2 (Phase 5E.2). */
export const V2_TRANSACTION_KINDS: readonly TransactionKind[] = Object.freeze(TRANSACTION_KINDS.slice(0, 33));
const KINDS_OF: Record<LabSchema, readonly TransactionKind[]> = { 1: V1_TRANSACTION_KINDS, 2: V2_TRANSACTION_KINDS, 3: TRANSACTION_KINDS };

/** Optional fields a payload of this schema may carry for this kind. */
function optionalFields(kind: TransactionKind, schema: LabSchema): Record<string, FieldType> {
  if (schema === 1) return {};
  return { ...(OPTIONAL_FIELDS[kind] ?? {}), ...(schema === 3 ? OPTIONAL_FIELDS_V3[kind] ?? {} : {}) };
}

/** One transaction rebuilt from its whitelist of fields. Throws Invalid. */
function reviveTransaction(raw: unknown, schema: LabSchema): Transaction {
  if (!isObj(raw)) throw new Invalid();
  const id = need(str(raw.id), raw.id as string);
  const kind = need(oneOf(raw.kind, KINDS_OF[schema]), raw.kind as TransactionKind);
  // Phase 5E.3: the whitelisted fields keep the order they were stored in, so a document read back from JSON is
  // identical to the one written (fields such as units sit where the form put them). Only the order can differ:
  // the set of keys and every value are exactly the whitelist's.
  const extra = (out: Obj): Obj => {
    for (const [k, t] of Object.entries(optionalFields(kind, schema))) if (raw[k] !== undefined) out[k] = field(raw, k, t);
    const ordered: Obj = {};
    for (const k of Object.keys(raw)) if (k in out) ordered[k] = out[k];
    for (const k of Object.keys(out)) if (!(k in ordered)) ordered[k] = out[k];
    return ordered;
  };
  if (kind === 'journal') {
    const lines = need(Array.isArray(raw.lines) && raw.lines.length <= MAX_JOURNAL_LINES, raw.lines as unknown[]).map(reviveLine);
    const memo = typeof raw.memo === 'string' ? raw.memo.slice(0, MAX_TEXT) : '';
    return { id, kind, memo, lines };
  }
  if (kind === 'purchaseEquipment' || kind === 'purchaseLand') {
    const base = copyFields(raw, kind === 'purchaseEquipment'
      ? { cost: 'cents', salvage: 'cents', usefulLifeYears: 'int', payment: ['cash', 'credit'] }
      : { cost: 'cents', payment: ['cash', 'credit'] });
    if (base.payment === 'credit') {
      const loan = need(isObj(raw.loan), raw.loan as Obj);
      return extra({ id, kind, ...base, loan: copyFields(loan, { classification: ['current', 'noncurrent'], annualRate: 'rate' }) }) as unknown as Transaction;
    }
    return extra({ id, kind, ...base }) as unknown as Transaction;
  }
  return extra({ id, kind, ...copyFields(raw, FIELDS[kind]) }) as unknown as Transaction;
}

function reviveOpening(raw: unknown, schema: LabSchema): OpeningPosition {
  if (!isObj(raw) || !isObj(raw.balances)) throw new Invalid();
  const balances: OpeningPosition['balances'] = {};
  for (const [k, v] of Object.entries(raw.balances)) {
    // Schema 1 could only hold the Phase 5B accounts; the Tier 1 accounts are schema 2, the Tier 2 accounts schema 3.
    if (!isAccountId(k) || account(k).statement !== 'BS' || !cents(v) || (schema === 1 && account(k).optional) || (schema < 3 && TIER2_ACCOUNTS.has(k))) throw new Invalid();
    balances[k] = v;
  }
  const list = (x: unknown): Obj[] => {
    if (x === undefined) return [];
    if (!Array.isArray(x) || x.length > MAX_RECORDS || !x.every(isObj)) throw new Invalid();
    return x as Obj[];
  };
  const out: OpeningPosition = { balances };
  const adj = list(raw.equityAdjustments).map((a) => ({
    id: need(str(a.id), a.id as string),
    account: need(oneOf(a.account, ['commonStockAndApic', 'retainedEarnings'] as const), a.account as 'commonStockAndApic' | 'retainedEarnings'),
    amount: need(cents(a.amount), a.amount as number),
    reason: need(str(a.reason, MAX_TEXT), a.reason as string),
  }));
  if (adj.length) out.equityAdjustments = adj;
  const assets = list(raw.assets).map((a) => ({ id: need(str(a.id), a.id as string), ...copyFields(a, { cost: 'cents', accumulatedDepreciation: 'cents', salvage: 'cents', remainingLifeMonths: 'int' }) }));
  if (assets.length) out.assets = assets as unknown as OpeningPosition['assets'];
  const loans = list(raw.loans).map((l) => ({ id: need(str(l.id), l.id as string), ...copyFields(l, { current: 'cents', noncurrent: 'cents', annualRate: 'rate', accruedInterest: 'cents' }) }));
  if (loans.length) out.loans = loans as unknown as OpeningPosition['loans'];
  const prepaids = list(raw.prepaids).map((p) => ({ id: need(str(p.id), p.id as string), ...copyFields(p, { remaining: 'cents', remainingMonths: 'int' }) }));
  if (prepaids.length) out.prepaids = prepaids as unknown as OpeningPosition['prepaids'];
  const dividends = list(raw.dividends).map((d) => ({ id: need(str(d.id), d.id as string), ...copyFields(d, { unpaid: 'cents' }) }));
  if (dividends.length) out.dividends = dividends as unknown as OpeningPosition['dividends'];
  if (schema >= 2) {
    const contracts = list(raw.contracts).map((c) => ({ id: need(str(c.id), c.id as string), ...copyFields(c, { remaining: 'cents', remainingMonths: 'int' }) }));
    if (contracts.length) out.contracts = contracts as unknown as OpeningPosition['contracts'];
    const deposits = list(raw.deposits).map((d) => ({ id: need(str(d.id), d.id as string), ...copyFields(d, { unapplied: 'cents' }) }));
    if (deposits.length) out.deposits = deposits as unknown as OpeningPosition['deposits'];
    if (raw.accrued !== undefined) out.accrued = copyFields(need(isObj(raw.accrued), raw.accrued as Obj), { wages: 'cents', other: 'cents' }) as unknown as OpeningPosition['accrued'];
  }
  if (schema === 3) {
    const layers = list(raw.inventoryLayers).map((l) => ({ id: need(str(l.id), l.id as string), ...copyFields(l, { units: 'units', cost: 'cents' }) }));
    if (layers.length) out.inventoryLayers = layers as unknown as OpeningPosition['inventoryLayers'];
    const land = list(raw.land).map((l) => ({ id: need(str(l.id), l.id as string), ...copyFields(l, { cost: 'cents' }) }));
    if (land.length) out.land = land as unknown as OpeningPosition['land'];
    const intangibles = list(raw.intangibles).map((a) => ({ id: need(str(a.id), a.id as string), ...copyFields(a, { cost: 'cents', accumulatedAmortization: 'cents', remainingLifeMonths: 'int' }) }));
    if (intangibles.length) out.intangibles = intangibles as unknown as OpeningPosition['intangibles'];
  } else if (raw.inventoryLayers !== undefined || raw.land !== undefined || raw.intangibles !== undefined) {
    // An earlier schema cannot hold Tier 2 records: ignoring them would misread layered inventory as stated cost.
    throw new Invalid();
  }
  return out;
}

/** Balance sheet accounts added in Phase 5E.3: a schema 1 or 2 opening position cannot hold them. */
const TIER2_ACCOUNTS: ReadonlySet<string> = new Set(['land', 'intangibleAssets', 'accumulatedAmortization', 'accumulatedImpairment']);

function reviveSettings(raw: unknown, schema: LabSchema): LedgerSettings {
  if (!isObj(raw) || !isObj(raw.incomeTax)) throw new Invalid();
  const t = raw.incomeTax;
  const out: LedgerSettings = { incomeTax: { enabled: need(typeof t.enabled === 'boolean', t.enabled as boolean), rate: need(finite(t.rate), t.rate as number) } };
  // Schema 3: the inventory cost flow, kept when present (absent means FIFO).
  if (schema < 3 && raw.inventoryCostFlow !== undefined) throw new Invalid(); // never silently dropped
  if (schema === 3 && raw.inventoryCostFlow !== undefined) out.inventoryCostFlow = need(oneOf(raw.inventoryCostFlow, COST_FLOWS), raw.inventoryCostFlow as NonNullable<LedgerSettings['inventoryCostFlow']>);
  return out;
}

/**
 * A stored document, rebuilt from known fields only and then replayed.
 * Returns null unless every part is well formed and every stored
 * transaction is accepted again, in order. Never throws.
 */
export function reviveLabDocument(raw: unknown, schema: LabSchema = LAB_SCHEMA_VERSION): LabDocument | null {
  try {
    if (!isObj(raw)) return null;
    const txs = raw.transactions;
    if (!Array.isArray(txs) || txs.length > MAX_LAB_TRANSACTIONS) return null;
    const doc: LabDocument = {
      name: cleanName(raw.name, 'Untitled business'),
      opening: reviveOpening(raw.opening, schema),
      settings: reviveSettings(raw.settings, schema),
      transactions: txs.map((t) => reviveTransaction(t, schema)),
    };
    return evaluate(doc).ok ? doc : null;
  } catch {
    return null;
  }
}

/**
 * Schema 1 to schema 2. Every schema 1 document is a valid schema 2 document
 * with the same meaning: the Tier 1 kinds, opening records and the optional
 * `allowanceRelease` are additions, and nothing that existed changed. The
 * migration is therefore a pure copy of the revived content; it exists so
 * that every stored shape goes through one named, tested step, and later
 * schema versions extend it. Same input, same output, no clock.
 */
export function migrateV1toV2(doc: LabDocument): LabDocument {
  return JSON.parse(JSON.stringify(doc)) as LabDocument;
}

/**
 * Schema 2 to schema 3 (Phase 5E.3). The same argument: every schema 2
 * document is a valid schema 3 document with the same meaning. Units,
 * depreciation methods, inventory layers and the cost flow setting are
 * optional additions whose absence means what schema 2 meant (stated-cost
 * inventory, straight-line depreciation, FIFO, which a business without
 * units never uses). A pure copy; same input, same output.
 */
export function migrateV2toV3(doc: LabDocument): LabDocument {
  return JSON.parse(JSON.stringify(doc)) as LabDocument;
}

/** A revived document of an earlier schema, brought to the current one through each named step. */
export function migrateToCurrent(doc: LabDocument, from: LabSchema): LabDocument {
  const v2 = from === 1 ? migrateV1toV2(doc) : doc;
  return from === 3 ? doc : migrateV2toV3(v2);
}

// ---- saved scenarios ---------------------------------------------------------------------------

/**
 * A named, saved document, in the envelope REMEDIATION_PLAN E5 proposes
 * for a scenario store (name, module, created, schema version, state).
 * Spire has no cross-module store yet; this list is the Lab's own.
 */
export interface LabScenario {
  id: string;
  name: string;
  module: 'accountingLab';
  schemaVersion: number;
  savedAt: number;
  state: LabDocument;
  /**
   * Phase 5E.4A: a branch records where it came from (ANALYSIS_SPEC §3.6): the business's name and the number of
   * transactions it kept. Optional; an envelope field, not part of the document, so LAB_SCHEMA_VERSION is unchanged.
   * An earlier build reading the list keeps the scenario and drops this field.
   */
  parent?: ScenarioParent;
}

export interface ScenarioParent { name: string; step: number }

export const MAX_LAB_SCENARIOS = 24;

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Saves under `name`; an existing name is updated rather than duplicated. Newest first. 5E.4A: `parent` marks a
 * branch; saving without one (an ordinary save) removes a parent the name had, since the state no longer is that branch.
 */
export function saveScenario(list: LabScenario[], name: string, doc: LabDocument, now: number, id: string, parent?: ScenarioParent): LabScenario[] {
  const clean = name.trim().slice(0, LAB_NAME_MAX);
  if (!clean) return list;
  const p = parent && validParent(parent) ? { parent: { name: parent.name, step: parent.step } } : {};
  const existing = list.find((s) => sameName(s.name, clean));
  if (existing) return list.map((s) => (s.id === existing.id ? { id: s.id, name: clean, module: s.module, schemaVersion: s.schemaVersion, savedAt: now, state: doc, ...p } : s));
  return [{ id, name: clean, module: 'accountingLab' as const, schemaVersion: LAB_SCHEMA_VERSION, savedAt: now, state: doc, ...p }, ...list].slice(0, MAX_LAB_SCENARIOS);
}

/** A well-formed branch origin: a name within the limit and a whole number of transactions within the Lab's cap. */
function validParent(x: unknown): x is ScenarioParent {
  return isObj(x) && str(x.name, LAB_NAME_MAX) && typeof x.step === 'number' && Number.isInteger(x.step) && x.step >= 0 && x.step <= MAX_LAB_TRANSACTIONS
    && Object.keys(x).every((k) => k === 'name' || k === 'step');
}

export function renameScenario(list: LabScenario[], id: string, name: string): LabScenario[] {
  const clean = name.trim().slice(0, LAB_NAME_MAX);
  if (!clean || list.some((s) => s.id !== id && sameName(s.name, clean))) return list;
  return list.map((s) => (s.id === id ? { ...s, name: clean } : s));
}

export function deleteScenario(list: LabScenario[], id: string): LabScenario[] {
  return list.filter((s) => s.id !== id);
}

/**
 * Validates a scenario's state before it is loaded: the same reviver as
 * the working document, so a scenario edited or corrupted in storage is
 * refused rather than reconstructed.
 */
export function loadScenario(s: LabScenario): { ok: true; doc: LabDocument } | { ok: false; message: string } {
  // 5E.3: schema 2 scenarios are read too (by the schema 2 whitelist) and migrated.
  if (s.schemaVersion !== 1 && s.schemaVersion !== 2 && s.schemaVersion !== LAB_SCHEMA_VERSION) return { ok: false, message: `“${s.name}” was saved by an incompatible version of the Lab and cannot be loaded.` };
  const from = s.schemaVersion as LabSchema;
  const revived = reviveLabDocument(s.state, from);
  const doc = revived && migrateToCurrent(revived, from);
  return doc ? { ok: true, doc } : { ok: false, message: `“${s.name}” no longer replays on this engine and cannot be loaded.` };
}

/**
 * Stored scenarios: each is kept only if its envelope and its state are
 * valid. `schema` is the version of the list being read: a list may hold
 * scenarios saved by its own schema or an earlier one (each is read by the
 * whitelist of the schema it was saved with and migrated); a schema 1 list
 * holds only schema 1 scenarios. Kept scenarios come back as the current
 * schema (5E.3: was "as schema 2").
 */
export function reviveScenarios(raw: unknown, schema: LabSchema = LAB_SCHEMA_VERSION): { scenarios: LabScenario[]; dropped: number } {
  if (!Array.isArray(raw)) return { scenarios: [], dropped: 0 };
  const scenarios: LabScenario[] = [];
  let dropped = 0;
  for (const item of raw.slice(0, MAX_LAB_SCENARIOS * 2)) {
    if (!isObj(item) || !str(item.id) || !str(item.name, LAB_NAME_MAX) || item.module !== 'accountingLab'
      || !((item.schemaVersion === 1 || item.schemaVersion === 2 || item.schemaVersion === 3) && item.schemaVersion <= schema) || !finite(item.savedAt) || scenarios.some((s) => s.id === item.id)) { dropped++; continue; }
    const revived = reviveLabDocument(item.state, item.schemaVersion as LabSchema);
    if (!revived) { dropped++; continue; }
    // 5E.4A: a branch origin is kept when well formed; a malformed one means the envelope was changed, so the scenario is dropped.
    if (item.parent !== undefined && !validParent(item.parent)) { dropped++; continue; }
    const state = migrateToCurrent(revived, item.schemaVersion as LabSchema);
    const parent = item.parent !== undefined ? { parent: { name: (item.parent as ScenarioParent).name, step: (item.parent as ScenarioParent).step } } : {};
    scenarios.push({ id: item.id, name: item.name.trim(), module: 'accountingLab', schemaVersion: LAB_SCHEMA_VERSION, savedAt: item.savedAt, state, ...parent });
    if (scenarios.length >= MAX_LAB_SCENARIOS) break;
  }
  return { scenarios, dropped };
}

export { DEFAULT_SETTINGS };
