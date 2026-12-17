// ============================================================
// transactions.ts -- the Accounting Lab transaction catalogue
// (ACCOUNTING_LAB_SPEC §5, Phase 5B).
//
// Each transaction type is a function from its inputs, the current
// balances and the subledger records to journal entries and the updated
// records (§2). Statements are derived from the entries only.
//
// Linked transactions name the record they act on: depreciation names an
// asset (bought by `purchaseEquipment` or supplied in the opening
// position), interest and repayment a loan, recognition a prepayment,
// payment a dividend declaration. A record's id is the id of the
// transaction that created it, or the id given in the opening position.
//
// Kinds of rule, kept apart:
//
//   Input validation: an input the transaction cannot mean (a negative
//     "amount raised", salvage above cost, 13 months). Rejected.
//   Available-balance constraints (sandbox business rules, approved for
//     Phase 5B): a transaction may not use more than is there. Collecting
//     more than is receivable, selling more inventory than is on hand,
//     paying more than is owed to a supplier, the tax authority, a lender
//     or shareholders, repaying more principal than is outstanding,
//     depreciating beyond depreciable cost, recognising more prepaid
//     expense than remains. Rejected. Cash is the exception: negative cash
//     is accepted with a warning (L1, ledger.ts).
//   Accounting identities: checked after posting (statements.ts).
//
// Negative accounting results (a net loss, an accumulated deficit,
// negative equity) are never rejected for being negative.
//
// A transaction whose monetary effect is zero writes no entry. Time-based
// usage (months of depreciation or prepaid coverage, and months of interest
// on a positive principal) is still recorded when months > 0, so the
// period's months cannot be used twice.
//
// Phase 5E.2 (Tier 1, ACCOUNTS_SPEC §4.1–4.5): accrued wages and other
// expenses; deferred revenue for service transferred evenly over stated
// months; customer deposits received before a contract exists; credit
// losses by the allowance method; disposals of equipment; treasury stock at
// cost. Rules the student should see, each refused with its own code rather
// than adjusted silently:
//
//   - the allowance never exceeds gross receivables: a collection or a
//     recovery that would leave it too large must carry an explicit
//     `allowanceRelease`, a re-estimate written as its own entry
//     (Dr allowance / Cr credit loss expense);
//   - a write-off is limited to the allowance ("increase the estimate
//     first"); the direct write-off method is not a posting method;
//   - a recovery is recorded when the cash is received, never before;
//   - a reissue of treasury shares below cost is charged to paid-in capital
//     from earlier treasury reissuance gains, then to retained earnings
//     (ASC 505-30-30-10), never to other paid-in capital.
//
// Phase 5E.3 (Tier 2, ACCOUNTS_SPEC §§4.6–4.10):
//
//   - inventory by units in cost layers (inventory.ts), costed by the
//     document's cost flow policy (FIFO, LIFO or moving average). A business
//     tracks inventory either at a stated cost (the cost of each sale typed
//     in, as before) or by units; the first use fixes which, and the two are
//     never mixed (INVENTORY_MODE_MIXED), so the layers always reconcile to
//     the inventory account;
//   - returns of unit-tracked sales and prompt-payment discounts, through a
//     contra revenue account; a write-down of inventory below cost (lower of
//     cost and NRV, or lower of cost or market under LIFO);
//   - declining balance and units-of-production depreciation, chosen per
//     asset at purchase; prospective changes of estimate; land (never
//     depreciated); purchased finite-lived intangibles and their
//     amortization; impairment of equipment and intangibles (ASC 360-10).
//     A recoverable asset is a result of the test, recorded, not an error.
// ============================================================
import type { AccountId, Activity, CashFlowLineId, Side } from './chart';
import type { Balances } from './balances';
import type { Issue, JournalEntry, JournalLine } from './journal';
import { applyRatePpm, formatCents, isCents, MAX_LINE_CENTS, prorate, rateToPpm, type Cents } from './money';
import {
  carryingAmount, interestFor, inventoryOnHand, scheduleShare, DEPRECIATION_METHODS, MAX_PREPAID_MONTHS, MAX_UNITS, MAX_USEFUL_LIFE_YEARS, PERIOD_MONTHS,
  type AccruedNature, type AssetRecord, type CostFlow, type DepreciationMethod, type Records,
} from './records';
import { decliningBalanceCumulative, unitsOfProductionCumulative } from './depreciation';
import { addToInventory, lifoMarket, poolForFlow, takeFromInventory, writeDownInventory } from './inventory';

export { MAX_USEFUL_LIFE_YEARS } from './records';

interface Base { id: string }
export type DebtClass = 'current' | 'noncurrent';
export interface LoanTerms { classification: DebtClass; annualRate: number }
/** Phase 5E.3: how purchased equipment is depreciated. Absent: straight line. */
export interface EquipmentMethod {
  method?: DepreciationMethod;
  /** Units of production: the units the asset is expected to produce over its life. */
  totalUnits?: number;
  /** Declining balance: multiple of the straight-line rate (2 = double-declining). Default 2. */
  decliningFactor?: number;
}

export type Transaction =
  | (Base & { kind: 'issueEquity'; amount: Cents })
  | (Base & { kind: 'borrow'; amount: Cents; classification: DebtClass; annualRate: number })
  | (Base & { kind: 'repayDebt'; loanId: string; portion: DebtClass; amount: Cents })
  | (Base & { kind: 'reclassifyDebt'; loanId: string; amount: Cents })
  | (Base & { kind: 'accrueInterest'; loanId: string; principal: Cents; months: number; settlement: 'accrued' | 'paid' })
  | (Base & { kind: 'payInterest'; loanId: string; amount: Cents })
  | (Base & EquipmentMethod & { kind: 'purchaseEquipment'; cost: Cents; salvage: Cents; usefulLifeYears: number; payment: 'cash' })
  | (Base & EquipmentMethod & { kind: 'purchaseEquipment'; cost: Cents; salvage: Cents; usefulLifeYears: number; payment: 'credit'; loan: LoanTerms })
  /** units: units of production assets only (5E.3). */
  | (Base & { kind: 'depreciate'; assetId: string; months: number; units?: number })
  /** units (5E.3): the purchase becomes a cost layer of that many units. */
  | (Base & { kind: 'purchaseInventory'; cost: Cents; payment: 'cash' | 'account'; units?: number })
  | (Base & { kind: 'paySupplier'; amount: Cents })
  /** units (5E.3): cost of goods sold comes from the layers by the cost flow; costOfGoods must then be 0. */
  | (Base & { kind: 'sale'; price: Cents; costOfGoods: Cents; payment: 'cash' | 'credit'; units?: number })
  /** discount (5E.3): a prompt-payment discount the customer takes; it settles receivables without cash. */
  | (Base & { kind: 'collectReceivable'; amount: Cents; allowanceRelease?: Cents; discount?: Cents })
  | (Base & { kind: 'payOperatingExpense'; amount: Cents })
  | (Base & { kind: 'prepayExpense'; amount: Cents; coverageMonths: number })
  | (Base & { kind: 'recognizePrepaid'; prepaidId: string; months: number })
  | (Base & { kind: 'dividend'; amount: Cents; settlement: 'paid' | 'declared' })
  | (Base & { kind: 'payDividend'; declarationId: string; amount: Cents })
  | (Base & { kind: 'payIncomeTax'; amount: Cents })
  | (Base & { kind: 'journal'; memo: string; lines: JournalLine[] })
  // Phase 5E.2, Tier 1.
  | (Base & { kind: 'accrueExpense'; nature: AccruedNature; amount: Cents })
  | (Base & { kind: 'payAccrued'; nature: AccruedNature; amount: Cents })
  | (Base & { kind: 'payWages'; amount: Cents })
  | (Base & { kind: 'receiveAdvance'; amount: Cents; coverageMonths: number })
  | (Base & { kind: 'recognizeDeferred'; contractId: string; months: number })
  | (Base & { kind: 'receiveDeposit'; amount: Cents })
  | (Base & { kind: 'applyDeposit'; depositId: string; amount: Cents; costOfGoods: Cents; units?: number })
  | (Base & { kind: 'refundDeposit'; depositId: string; amount: Cents })
  | (Base & { kind: 'estimateCreditLosses'; expectedLossRate: number })
  | (Base & { kind: 'writeOffReceivable'; amount: Cents })
  | (Base & { kind: 'recoverReceivable'; amount: Cents; allowanceRelease?: Cents })
  | (Base & { kind: 'disposeAsset'; assetId: string; proceeds: Cents })
  | (Base & { kind: 'repurchaseShares'; amount: Cents })
  | (Base & { kind: 'reissueTreasuryShares'; cost: Cents; proceeds: Cents })
  // Phase 5E.3, Tier 2.
  /** refund: cash paid back; the rest of the returned revenue reduces receivables (a credit sale only). */
  | (Base & { kind: 'returnSale'; saleId: string; units: number; refund: Cents; allowanceRelease?: Cents })
  /** Per unit. Replacement cost and normal profit are used only under LIFO (lower of cost or market). */
  | (Base & { kind: 'writeDownInventory'; netRealizableValuePerUnit: Cents; replacementCostPerUnit?: Cents; normalProfitPerUnit?: Cents })
  /** Prospective: the schedule restarts from the carrying amount; nothing recorded before changes. */
  | (Base & { kind: 'changeEstimate'; assetId: string; remainingLifeMonths?: number; salvage?: Cents; remainingUnits?: number })
  | (Base & { kind: 'purchaseLand'; cost: Cents; payment: 'cash' })
  | (Base & { kind: 'purchaseLand'; cost: Cents; payment: 'credit'; loan: LoanTerms })
  | (Base & { kind: 'purchaseIntangible'; cost: Cents; usefulLifeYears: number })
  | (Base & { kind: 'amortize'; intangibleId: string; months: number })
  | (Base & { kind: 'testImpairment'; assetId: string; undiscountedCashFlows: Cents; fairValue: Cents });

export type TransactionKind = Transaction['kind'];

export const TRANSACTION_KINDS: readonly TransactionKind[] = Object.freeze([
  'issueEquity', 'borrow', 'repayDebt', 'reclassifyDebt', 'accrueInterest', 'payInterest',
  'purchaseEquipment', 'depreciate', 'purchaseInventory', 'paySupplier', 'sale', 'collectReceivable',
  'payOperatingExpense', 'prepayExpense', 'recognizePrepaid', 'dividend', 'payDividend', 'payIncomeTax', 'journal',
  // Phase 5E.2 (Tier 1). Appended, so the first 19 are the kinds of Lab schema 1.
  'accrueExpense', 'payAccrued', 'payWages', 'receiveAdvance', 'recognizeDeferred', 'receiveDeposit', 'applyDeposit', 'refundDeposit',
  'estimateCreditLosses', 'writeOffReceivable', 'recoverReceivable', 'disposeAsset', 'repurchaseShares', 'reissueTreasuryShares',
  // Phase 5E.3 (Tier 2). Appended, so the first 33 are the kinds of Lab schema 2.
  'returnSale', 'writeDownInventory', 'changeEstimate', 'purchaseLand', 'purchaseIntangible', 'amortize', 'testImpairment',
] as TransactionKind[]);

export interface BuildContext {
  /** Current balances (normal-balance terms), the engine's tax entries included. */
  balances: Balances;
  records: Records;
  /** Phase 5E.3: the inventory cost flow policy. Absent: FIFO. */
  costFlow?: CostFlow;
}

const COST_FLOW_NAMES: Record<CostFlow, string> = { fifo: 'FIFO', lifo: 'LIFO', movingAverage: 'moving average' };
const DB_FACTOR_MIN_PPM = 1_000_000;
const DB_FACTOR_MAX_PPM = 4_000_000;

/** Depreciation from the start of the asset's current schedule to `months` months (or units), by its method. */
function scheduleCumulative(a: AssetRecord, months: number, units: number): Cents {
  if (a.method === 'unitsOfProduction') return a.scheduleUnits ? unitsOfProductionCumulative(a.scheduleBase, a.scheduleUnits, units) : 0;
  if (a.scheduleMonths === 0) return 0;
  if (a.method === 'decliningBalance') return decliningBalanceCumulative(a.scheduleStartCarrying as number, a.salvage, a.scheduleMonths, a.factorPpm as number, months);
  return scheduleShare(a.scheduleBase, 0, months, a.scheduleMonths);
}

/** Starts a new schedule from the asset's carrying amount now (change of estimate, impairment). */
function restartSchedule(a: AssetRecord, salvage: Cents, remainingMonths: number, remainingUnits: number | undefined): void {
  const carrying = carryingAmount(a);
  a.salvage = salvage;
  a.scheduleBase = carrying - salvage;
  a.scheduleMonths = remainingMonths;
  a.monthsTaken = 0;
  if (a.method === 'decliningBalance') a.scheduleStartCarrying = carrying;
  if (a.method === 'unitsOfProduction') { a.scheduleUnits = remainingUnits as number; a.unitsTaken = 0; }
}

export interface BuildResult {
  entries: JournalEntry[];
  records: Records;
  /** Dividends this transaction declares (for the retained earnings reconciliation). */
  dividendsDeclared: Cents;
  errors: Issue[];
}

type LineOptions = { cashFlow?: CashFlowLineId; ref?: string; activity?: Activity };
type Line = { account: AccountId; side: Side; amount: Cents } & LineOptions;
const dr = (account: AccountId, amount: Cents, o: LineOptions = {}): Line => ({ account, side: 'debit', amount, ...o });
const cr = (account: AccountId, amount: Cents, o: LineOptions = {}): Line => ({ account, side: 'credit', amount, ...o });

/** One entry; zero-amount lines are dropped and an all-zero entry is omitted. */
function makeEntry(tx: Transaction, n: number, memo: string, lines: Line[], purpose: JournalEntry['purpose'] = 'transaction'): JournalEntry | null {
  const kept: JournalLine[] = lines.filter((l) => l.amount !== 0).map((l) => {
    const out: JournalLine = { account: l.account, side: l.side, amount: l.amount };
    if (l.cashFlow) out.cashFlow = l.cashFlow;
    if (l.ref !== undefined) out.ref = l.ref;
    if (l.activity !== undefined) out.activity = l.activity;
    return out;
  });
  if (kept.length === 0) return null;
  return { id: `${tx.id}#${n}`, transactionId: tx.id, memo, purpose, origin: 'transaction', lines: kept };
}

const notesAccount = (c: DebtClass): AccountId => (c === 'current' ? 'notesPayableCurrent' : 'notesPayableNoncurrent');

export function buildEntries(tx: Transaction, ctx: BuildContext): BuildResult {
  const errors: Issue[] = [];
  const records: Records = JSON.parse(JSON.stringify(ctx.records));
  const b = ctx.balances;
  const fail = (code: string, message: string) => { errors.push({ code, message }); };
  const done = (entries: (JournalEntry | null)[], dividendsDeclared = 0): BuildResult =>
    errors.length
      ? { entries: [], records: ctx.records, dividendsDeclared: 0, errors }
      : { entries: entries.filter((e): e is JournalEntry => e !== null), records, dividendsDeclared, errors };

  const amount = (field: string, v: unknown): v is Cents => {
    if (!isCents(v)) { fail('INVALID_INPUT', `${field} must be a whole number of cents`); return false; }
    if (v < 0) { fail('NEGATIVE_INPUT', `${field} cannot be negative for this transaction`); return false; }
    if (v > MAX_LINE_CENTS) { fail('AMOUNT_TOO_LARGE', `${field} exceeds the largest supported amount`); return false; }
    return true;
  };
  const choice = <T extends string>(field: string, v: unknown, options: readonly T[]): v is T => {
    if (typeof v === 'string' && (options as readonly string[]).includes(v)) return true;
    fail('INVALID_INPUT', `${field} must be one of: ${options.join(', ')}`);
    return false;
  };
  const int = (field: string, v: unknown, lo: number, hi: number): v is number => {
    if (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi) return true;
    fail('INVALID_INPUT', `${field} must be a whole number from ${lo} to ${hi}`);
    return false;
  };
  const rate = (field: string, v: unknown): number | null => {
    const p = typeof v === 'number' ? rateToPpm(v) : null;
    if (p === null || p < 0 || p > 1_000_000) { fail('INVALID_INPUT', `${field} must be between 0% and 100%`); return null; }
    return p;
  };
  const find = <T extends { id: string }>(xs: T[], id: unknown, what: string): T | null => {
    const r = typeof id === 'string' ? xs.find((x) => x.id === id) : undefined;
    if (!r) fail('UNKNOWN_RECORD', `No ${what} with id "${String(id)}"`);
    return r ?? null;
  };
  const atMost = (code: string, v: Cents, available: Cents, what: string) => {
    if (v > available) fail(code, `${what}: ${v} exceeds the ${available} available (cents)`);
  };
  /**
   * The allowance after a step must stay within gross receivables. Nothing
   * is clamped: if the student's release is not enough, the step is refused
   * with the figure that would be needed; a release larger than the
   * allowance is refused as well.
   */
  const checkAllowance = (grossAfter: Cents, allowanceBefore: Cents, release: Cents, what: string) => {
    if (release > allowanceBefore) {
      fail('ALLOWANCE_RELEASE_EXCEEDS_ALLOWANCE', `The allowance is ${formatCents(allowanceBefore)}; ${formatCents(release)} cannot be released from it`);
      return;
    }
    const after = allowanceBefore - release;
    if (after > grossAfter) {
      fail('ALLOWANCE_EXCEEDS_RECEIVABLES', `${what} leaves gross receivables of ${formatCents(grossAfter)} below an allowance of ${formatCents(after)}. Release at least ${formatCents(after - grossAfter)} of the allowance with it (a re-estimate, which reduces credit loss expense).`);
    }
  };
  const releaseEntry = (n: number, release: Cents) => (release > 0
    ? makeEntry(tx, n, 'Re-estimate: release allowance no longer needed (reduces credit loss expense)', [
        dr('allowanceForCreditLosses', release),
        cr('creditLossExpense', release),
      ])
    : null);

  // ---- Phase 5E.3 helpers ----
  const flow: CostFlow = ctx.costFlow ?? 'fifo';
  const inv = records.inventory;
  /** Fixes how the business tracks inventory on first use; refuses a mix of stated cost and units. */
  const enterMode = (mode: 'cost' | 'units', what: string): boolean => {
    if (inv.mode === mode) return true;
    if (inv.mode === null) {
      if (mode === 'units' && b.inventory !== 0) {
        fail('INVENTORY_MODE_MIXED', `Inventory of ${formatCents(b.inventory)} is held at a stated cost, without units, so ${what} cannot be tracked by units: the layers would not account for that inventory`);
        return false;
      }
      inv.mode = mode;
      return true;
    }
    fail('INVENTORY_MODE_MIXED', inv.mode === 'units'
      ? `This business tracks inventory by units in cost layers, so ${what} must give the number of units; its cost then comes from the layers by the ${COST_FLOW_NAMES[flow]} cost flow`
      : `This business tracks inventory at a stated cost, without units, so ${what} cannot give units`);
    return false;
  };
  const optionalUnits = (field: string, v: unknown, lo = 1): boolean => v === undefined || int(field, v, lo, MAX_UNITS);
  /** Takes units out of the layers for a sale; records the sale so a return can reverse exactly that. */
  const sellUnits = (units: number, price: Cents, payment: 'cash' | 'credit'): Cents | null => {
    if (!enterMode('units', 'a sale')) return null;
    const onHand = inventoryOnHand(inv).units;
    if (units > onHand) { fail('INVENTORY_UNITS_EXCEEDED', `${units} units cannot be sold: ${onHand} are on hand`); return null; }
    const taken = takeFromInventory(inv, units, flow);
    inv.sales.push({ id: tx.id, units, price, payment, cost: taken.cost, fromLayers: taken.fromLayers, returnedUnits: 0, returnedRevenue: 0, returnedCost: 0 });
    return taken.cost;
  };
  const statedCostOfGoods = (costOfGoods: Cents) => {
    if (inv.mode === 'units' && costOfGoods > 0) { enterMode('cost', 'a sale with a stated cost of goods'); return; }
    atMost('INVENTORY_OVERSOLD', costOfGoods, b.inventory, 'Cost of the goods sold');
    if (!errors.length && costOfGoods > 0) enterMode('cost', 'a sale with a stated cost of goods');
  };
  const cogsMemo = (units: number | undefined) => (units === undefined ? 'Cost of the goods sold' : `Cost of the goods sold: ${units} units by ${COST_FLOW_NAMES[flow]}`);
  /** Equipment or an intangible, by id. Land is named explicitly so the student sees why it is refused. */
  const longLived = (id: unknown, what: string): { asset: AssetRecord; intangible: boolean } | null => {
    const a = typeof id === 'string' ? records.assets.find((x) => x.id === id) : undefined;
    if (a) return { asset: a, intangible: false };
    const i = typeof id === 'string' ? records.intangibles.find((x) => x.id === id) : undefined;
    if (i) return { asset: i, intangible: true };
    if (typeof id === 'string' && records.land.some((l) => l.id === id)) {
      fail('LAND_NOT_SUPPORTED', `${id} is land. Land is not depreciated (its useful life is not limited), and ${what} for land is not modelled in the Lab`);
      return null;
    }
    fail('UNKNOWN_RECORD', `No asset or intangible with id "${String(id)}"`);
    return null;
  };

  switch (tx.kind) {
    case 'issueEquity':
      if (!amount('Amount raised', tx.amount)) return done([]);
      return done([makeEntry(tx, 1, 'Issue shares for cash', [
        dr('cash', tx.amount, { cashFlow: 'proceedsFromIssuingShares' }),
        cr('commonStockAndApic', tx.amount),
      ])]);

    case 'borrow': {
      const okA = amount('Amount borrowed', tx.amount);
      const okC = choice('Classification', tx.classification, ['current', 'noncurrent'] as const);
      const ppm = rate('Annual interest rate', tx.annualRate);
      if (!okA || !okC || ppm === null) return done([]);
      if (tx.amount === 0) return done([]);
      records.loans.push({
        id: tx.id, origin: 'borrowing', annualRatePpm: ppm,
        current: tx.classification === 'current' ? tx.amount : 0, noncurrent: tx.classification === 'noncurrent' ? tx.amount : 0,
        accruedInterest: 0, peakPrincipal: tx.amount, interestMonths: 0, accruals: [],
        opening: { current: 0, noncurrent: 0, accruedInterest: 0 },
      });
      return done([makeEntry(tx, 1, `Borrow cash (${tx.classification} note payable)`, [
        dr('cash', tx.amount, { cashFlow: 'proceedsFromBorrowing' }),
        cr(notesAccount(tx.classification), tx.amount, { ref: tx.id }),
      ])]);
    }

    case 'repayDebt': {
      const loan = find(records.loans, tx.loanId, 'loan');
      const okP = choice('Portion', tx.portion, ['current', 'noncurrent'] as const);
      const okA = amount('Principal repaid', tx.amount);
      if (!loan || !okP || !okA) return done([]);
      atMost('REPAYMENT_EXCEEDS_DEBT', tx.amount, loan[tx.portion], `Principal repaid on the ${tx.portion} portion of ${loan.id}`);
      if (errors.length) return done([]);
      loan[tx.portion] -= tx.amount;
      return done([makeEntry(tx, 1, 'Repay debt principal', [
        dr(notesAccount(tx.portion), tx.amount, { ref: loan.id }),
        cr('cash', tx.amount, { cashFlow: 'repaymentOfDebt' }),
      ])]);
    }

    case 'reclassifyDebt': {
      const loan = find(records.loans, tx.loanId, 'loan');
      const okA = amount('Amount reclassified', tx.amount);
      if (!loan || !okA) return done([]);
      atMost('RECLASSIFICATION_EXCEEDS_DEBT', tx.amount, loan.noncurrent, `Noncurrent principal of ${loan.id} reclassified as current`);
      if (errors.length) return done([]);
      loan.noncurrent -= tx.amount;
      loan.current += tx.amount;
      return done([makeEntry(tx, 1, 'Reclassify debt due within a year as current', [
        dr('notesPayableNoncurrent', tx.amount, { ref: loan.id }),
        cr('notesPayableCurrent', tx.amount, { ref: loan.id }),
      ])]);
    }

    case 'accrueInterest': {
      const loan = find(records.loans, tx.loanId, 'loan');
      const okP = amount('Principal', tx.principal);
      const okM = int('Months', tx.months, 0, PERIOD_MONTHS);
      const okS = choice('Settlement', tx.settlement, ['accrued', 'paid'] as const);
      if (!loan || !okP || !okM || !okS) return done([]);
      atMost('INTEREST_PRINCIPAL_EXCEEDS_LOAN', tx.principal, loan.peakPrincipal, `Interest principal for ${loan.id} (highest principal outstanding this period)`);
      if (loan.interestMonths + tx.months > PERIOD_MONTHS) {
        fail('INTEREST_PERIOD_EXCEEDED', `${loan.id} already has ${loan.interestMonths} months of interest this period; ${tx.months} more would exceed ${PERIOD_MONTHS}`);
      }
      if (errors.length) return done([]);
      if (tx.principal === 0 || tx.months === 0) return done([]);
      const interest = interestFor(tx.principal, loan.annualRatePpm, tx.months);
      loan.interestMonths += tx.months;
      loan.accruals.push({ entryId: `${tx.id}#1`, loanId: loan.id, principal: tx.principal, annualRatePpm: loan.annualRatePpm, months: tx.months, amount: interest });
      if (tx.settlement === 'accrued') loan.accruedInterest += interest;
      const basis = `${tx.principal} × ${loan.annualRatePpm / 10_000}% × ${tx.months}/12`;
      return done([
        makeEntry(tx, 1, `Accrue interest (${basis})`, [
          dr('interestExpense', interest),
          cr('interestPayable', interest, { ref: loan.id }),
        ]),
        tx.settlement === 'paid'
          ? makeEntry(tx, 2, 'Pay the interest', [
              dr('interestPayable', interest, { ref: loan.id }),
              cr('cash', interest, { cashFlow: 'interestPaid' }),
            ])
          : null,
      ]);
    }

    case 'payInterest': {
      const loan = find(records.loans, tx.loanId, 'loan');
      const okA = amount('Interest paid', tx.amount);
      if (!loan || !okA) return done([]);
      atMost('INTEREST_PAYMENT_EXCEEDS_ACCRUED', tx.amount, loan.accruedInterest, `Interest paid on ${loan.id}`);
      if (errors.length) return done([]);
      loan.accruedInterest -= tx.amount;
      return done([makeEntry(tx, 1, 'Pay accrued interest', [
        dr('interestPayable', tx.amount, { ref: loan.id }),
        cr('cash', tx.amount, { cashFlow: 'interestPaid' }),
      ])]);
    }

    case 'purchaseEquipment': {
      const okC = amount('Equipment cost', tx.cost);
      const okS = amount('Salvage value', tx.salvage);
      const okL = int('Useful life (years)', tx.usefulLifeYears, 1, MAX_USEFUL_LIFE_YEARS);
      const okP = choice('Payment', tx.payment, ['cash', 'credit'] as const);
      let ppm: number | null = null;
      let cls: DebtClass | null = null;
      if (okP && tx.payment === 'credit') {
        const loan = (tx as { loan?: LoanTerms }).loan;
        if (!loan || typeof loan !== 'object') fail('INVALID_INPUT', 'A purchase on credit needs the note\'s classification and annual rate');
        else {
          if (choice('Note classification', loan.classification, ['current', 'noncurrent'] as const)) cls = loan.classification;
          ppm = rate('Note annual rate', loan.annualRate);
        }
      }
      if (okC && okS && tx.salvage > tx.cost) fail('SALVAGE_EXCEEDS_COST', 'Salvage value cannot exceed cost');
      // Phase 5E.3: the method is chosen per asset at purchase; absent means straight line.
      const method = tx.method ?? 'straightLine';
      const okMethod = choice('Depreciation method', method, DEPRECIATION_METHODS);
      let factorPpm = 0;
      if (okMethod && method === 'unitsOfProduction') int('Total units expected', tx.totalUnits, 1, MAX_UNITS);
      else if (tx.totalUnits !== undefined) fail('INVALID_INPUT', 'Total units apply only to units-of-production depreciation');
      if (okMethod && method === 'decliningBalance') {
        const f = rateToPpm(tx.decliningFactor ?? 2);
        if (f === null || f < DB_FACTOR_MIN_PPM || f > DB_FACTOR_MAX_PPM) fail('INVALID_INPUT', 'The declining-balance factor must be from 1 to 4 times the straight-line rate');
        else factorPpm = f;
      } else if (tx.decliningFactor !== undefined) fail('INVALID_INPUT', 'A declining-balance factor applies only to declining-balance depreciation');
      if (!okC || !okS || !okL || !okP || errors.length) return done([]);
      if (tx.cost === 0) return done([]);
      const asset: AssetRecord = {
        id: tx.id, origin: 'purchase', cost: tx.cost, salvage: tx.salvage, scheduleBase: tx.cost - tx.salvage,
        scheduleMonths: tx.usefulLifeYears * 12, monthsTaken: 0, periodMonths: 0, accumulatedDepreciation: 0,
        opening: { cost: 0, accumulatedDepreciation: 0 },
      };
      if (method === 'decliningBalance') Object.assign(asset, { method, factorPpm, scheduleStartCarrying: tx.cost });
      if (method === 'unitsOfProduction') Object.assign(asset, { method, scheduleUnits: tx.totalUnits as number, unitsTaken: 0 });
      records.assets.push(asset);
      if (tx.payment === 'cash') {
        return done([makeEntry(tx, 1, 'Buy equipment for cash', [
          dr('propertyPlantEquipment', tx.cost, { ref: tx.id }),
          cr('cash', tx.cost, { cashFlow: 'purchaseOfEquipment' }),
        ])]);
      }
      const c = cls as DebtClass;
      records.loans.push({
        id: tx.id, origin: 'equipmentPurchase', annualRatePpm: ppm as number,
        current: c === 'current' ? tx.cost : 0, noncurrent: c === 'noncurrent' ? tx.cost : 0,
        accruedInterest: 0, peakPrincipal: tx.cost, interestMonths: 0, accruals: [],
        opening: { current: 0, noncurrent: 0, accruedInterest: 0 },
      });
      return done([makeEntry(tx, 1, `Buy equipment with a ${c} note payable (noncash)`, [
        dr('propertyPlantEquipment', tx.cost, { ref: tx.id }),
        cr(notesAccount(c), tx.cost, { ref: tx.id }),
      ])]);
    }

    case 'depreciate': {
      if (typeof tx.assetId === 'string' && records.land.some((l) => l.id === tx.assetId)) {
        fail('LAND_NOT_DEPRECIATED', `${tx.assetId} is land, which is not depreciated: its useful life is not limited`);
        return done([]);
      }
      const asset = find(records.assets, tx.assetId, 'asset');
      const okM = int('Months', tx.months, 0, PERIOD_MONTHS);
      if (!asset || !okM) return done([]);
      const uop = asset.method === 'unitsOfProduction';
      if (uop) int('Units produced', tx.units, 0, MAX_UNITS);
      else if (tx.units !== undefined) fail('INVALID_INPUT', 'Units produced apply only to an asset depreciated by units of production');
      if (errors.length) return done([]);
      if (asset.disposal) { fail('ASSET_DISPOSED', `${asset.id} was disposed of and can no longer be depreciated`); return done([]); }
      const units = uop ? tx.units as number : 0;
      // The remaining depreciable cost is carrying amount − salvage (for a straight-line asset with no change of
      // estimate this is the Phase 5B figure, scheduleBase − depreciation taken on the schedule).
      const left = carryingAmount(asset) - asset.salvage;
      if (uop && (asset.unitsTaken as number) + units > (asset.scheduleUnits as number)) {
        fail('DEPRECIATION_EXCEEDS_DEPRECIABLE_COST', `${asset.id} has ${(asset.scheduleUnits as number) - (asset.unitsTaken as number)} units of expected production (${left} cents of depreciable cost) left; ${units} units would go beyond it`);
      } else if (!uop && asset.monthsTaken + tx.months > asset.scheduleMonths) {
        fail('DEPRECIATION_EXCEEDS_DEPRECIABLE_COST', `${asset.id} has ${asset.scheduleMonths - asset.monthsTaken} months of useful life (${left} cents of depreciable cost) left; ${tx.months} months would go beyond it`);
      }
      if (asset.periodMonths + tx.months > PERIOD_MONTHS) {
        fail('DEPRECIATION_PERIOD_EXCEEDED', `${asset.id} already has ${asset.periodMonths} months of depreciation this period; ${tx.months} more would exceed ${PERIOD_MONTHS}`);
      }
      if (errors.length) return done([]);
      if (tx.months === 0 && units === 0) return done([]);
      const taken = asset.unitsTaken ?? 0;
      const dep = uop
        ? scheduleCumulative(asset, 0, taken + units) - scheduleCumulative(asset, 0, taken)
        : asset.method === 'decliningBalance'
          ? scheduleCumulative(asset, asset.monthsTaken + tx.months, 0) - scheduleCumulative(asset, asset.monthsTaken, 0)
          : scheduleShare(asset.scheduleBase, asset.monthsTaken, tx.months, asset.scheduleMonths);
      if (uop) asset.unitsTaken = taken + units;
      else asset.monthsTaken += tx.months;
      asset.periodMonths += tx.months;
      asset.accumulatedDepreciation += dep;
      const memo = uop ? `Units-of-production depreciation, ${units} units`
        : asset.method === 'decliningBalance' ? `Declining-balance depreciation (${(asset.factorPpm as number) / 1e6}× the straight-line rate), ${tx.months} months`
          : `Straight-line depreciation, ${tx.months} months`;
      return done([makeEntry(tx, 1, memo, [
        dr('depreciationExpense', dep),
        cr('accumulatedDepreciation', dep, { ref: asset.id }),
      ])]);
    }

    case 'purchaseInventory': {
      const okC = amount('Inventory cost', tx.cost);
      const okP = choice('Payment', tx.payment, ['cash', 'account'] as const);
      const okU = optionalUnits('Units bought', tx.units);
      if (!okC || !okP || !okU) return done([]);
      const units = tx.units;
      if (units !== undefined) {
        if (!enterMode('units', 'a purchase')) return done([]);
        addToInventory(inv, { id: tx.id, origin: 'purchase', units, cost: tx.cost }, flow);
        inv.purchased.units += units;
        inv.purchased.cost += tx.cost;
      } else if (tx.cost > 0 && !enterMode('cost', 'a purchase without units')) return done([]);
      const what = units === undefined ? 'inventory' : `${units} units of inventory`;
      return done([tx.payment === 'account'
        ? makeEntry(tx, 1, `Buy ${what} on account`, [dr('inventory', tx.cost), cr('accountsPayable', tx.cost)])
        : makeEntry(tx, 1, `Buy ${what} for cash`, [dr('inventory', tx.cost), cr('cash', tx.cost, { cashFlow: 'paymentsToSuppliers' })])]);
    }

    case 'paySupplier':
      if (!amount('Amount paid', tx.amount)) return done([]);
      atMost('PAYABLE_OVERPAID', tx.amount, b.accountsPayable, 'Payment to suppliers');
      if (errors.length) return done([]);
      return done([makeEntry(tx, 1, 'Pay supplier (accounts payable)', [
        dr('accountsPayable', tx.amount),
        cr('cash', tx.amount, { cashFlow: 'paymentsToSuppliers' }),
      ])]);

    case 'sale': {
      const okPr = amount('Sale price', tx.price);
      const okC = amount('Cost of goods sold', tx.costOfGoods);
      const okP = choice('Payment', tx.payment, ['cash', 'credit'] as const);
      const okU = optionalUnits('Units sold', tx.units);
      if (!okPr || !okC || !okP || !okU) return done([]);
      let cost = tx.costOfGoods;
      if (tx.units !== undefined) {
        if (tx.costOfGoods !== 0) { fail('INVENTORY_COST_FROM_LAYERS', 'When units are given, the cost of goods sold comes from the inventory layers by the cost flow policy, so the stated cost must be 0'); return done([]); }
        const c = sellUnits(tx.units, tx.price, tx.payment);
        if (c === null) return done([]);
        cost = c;
      } else statedCostOfGoods(tx.costOfGoods);
      if (errors.length) return done([]);
      const revenue = tx.payment === 'cash'
        ? makeEntry(tx, 1, 'Sale for cash', [dr('cash', tx.price, { cashFlow: 'receiptsFromCustomers' }), cr('revenue', tx.price)])
        : makeEntry(tx, 1, 'Sale on credit', [dr('accountsReceivable', tx.price), cr('revenue', tx.price)]);
      const cogs = makeEntry(tx, 2, cogsMemo(tx.units), [dr('costOfGoodsSold', cost), cr('inventory', cost)]);
      return done([revenue, cogs]);
    }

    case 'collectReceivable': {
      if (!amount('Amount collected', tx.amount)) return done([]);
      const release = tx.allowanceRelease ?? 0;
      if (tx.allowanceRelease !== undefined && !amount('Allowance released', tx.allowanceRelease)) return done([]);
      // Phase 5E.3: a prompt-payment discount settles part of the receivable without cash.
      const discount = tx.discount ?? 0;
      if (tx.discount !== undefined && !amount('Discount taken', tx.discount)) return done([]);
      const settled = tx.amount + discount;
      atMost('RECEIVABLE_OVERCOLLECTED', settled, b.accountsReceivable, discount ? 'Collection from customers plus the discount taken' : 'Collection from customers');
      if (errors.length) return done([]);
      checkAllowance(b.accountsReceivable - settled, b.allowanceForCreditLosses, release, `Collecting ${formatCents(tx.amount)}${discount ? ` and a discount of ${formatCents(discount)}` : ''}`);
      if (errors.length) return done([]);
      return done([
        makeEntry(tx, 1, discount ? `Collect from customers, who take a prompt-payment discount of ${formatCents(discount)}` : 'Collect from customers', [
          dr('cash', tx.amount, { cashFlow: 'receiptsFromCustomers' }),
          dr('salesReturnsAndDiscounts', discount),
          cr('accountsReceivable', settled),
        ]),
        releaseEntry(2, release),
      ]);
    }

    case 'payOperatingExpense':
      if (!amount('Expense paid', tx.amount)) return done([]);
      return done([makeEntry(tx, 1, 'Pay an operating expense in cash', [
        dr('operatingExpense', tx.amount),
        cr('cash', tx.amount, { cashFlow: 'paymentsForOperatingExpenses' }),
      ])]);

    case 'prepayExpense': {
      const okA = amount('Amount prepaid', tx.amount);
      const okM = int('Coverage (months)', tx.coverageMonths, 1, MAX_PREPAID_MONTHS);
      if (!okA || !okM) return done([]);
      if (tx.amount === 0) return done([]);
      records.prepaids.push({
        id: tx.id, origin: 'payment', scheduleBase: tx.amount, scheduleMonths: tx.coverageMonths, monthsRecognized: 0,
        remaining: tx.amount, opening: { remaining: 0 },
      });
      return done([makeEntry(tx, 1, `Prepay ${tx.coverageMonths} months of expense`, [
        dr('prepaidExpenses', tx.amount, { ref: tx.id }),
        cr('cash', tx.amount, { cashFlow: 'paymentsForOperatingExpenses' }),
      ])]);
    }

    case 'recognizePrepaid': {
      const p = find(records.prepaids, tx.prepaidId, 'prepayment');
      const okM = int('Months', tx.months, 0, MAX_PREPAID_MONTHS);
      if (!p || !okM) return done([]);
      if (p.monthsRecognized + tx.months > p.scheduleMonths) {
        fail('PREPAID_RECOGNITION_EXCEEDS_REMAINING', `${p.id} has ${p.scheduleMonths - p.monthsRecognized} months (${p.remaining} cents) left; ${tx.months} months would go beyond it`);
      }
      if (errors.length) return done([]);
      if (tx.months === 0) return done([]);
      const exp = scheduleShare(p.scheduleBase, p.monthsRecognized, tx.months, p.scheduleMonths);
      p.monthsRecognized += tx.months;
      p.remaining -= exp;
      return done([makeEntry(tx, 1, `Recognise ${tx.months} months of prepaid expense`, [
        dr('operatingExpense', exp),
        cr('prepaidExpenses', exp, { ref: p.id }),
      ])]);
    }

    case 'dividend': {
      const okA = amount('Dividend', tx.amount);
      const okS = choice('Settlement', tx.settlement, ['paid', 'declared'] as const);
      if (!okA || !okS) return done([]);
      if (tx.amount === 0) return done([]);
      const paid = tx.settlement === 'paid' ? tx.amount : 0;
      records.dividends.push({ id: tx.id, origin: 'period', declared: tx.amount, paid, unpaid: tx.amount - paid, opening: { unpaid: 0 } });
      return done([
        makeEntry(tx, 1, 'Declare a cash dividend', [dr('retainedEarnings', tx.amount), cr('dividendsPayable', tx.amount, { ref: tx.id })], 'dividendDeclaration'),
        paid ? makeEntry(tx, 2, 'Pay the dividend', [dr('dividendsPayable', tx.amount, { ref: tx.id }), cr('cash', tx.amount, { cashFlow: 'dividendsPaid' })]) : null,
      ], tx.amount);
    }

    case 'payDividend': {
      const d = find(records.dividends, tx.declarationId, 'dividend declaration');
      const okA = amount('Dividend paid', tx.amount);
      if (!d || !okA) return done([]);
      atMost('DIVIDEND_PAYMENT_EXCEEDS_UNPAID', tx.amount, d.unpaid, `Payment of dividend ${d.id}`);
      if (errors.length) return done([]);
      d.paid += tx.amount;
      d.unpaid -= tx.amount;
      return done([makeEntry(tx, 1, 'Pay a declared dividend', [
        dr('dividendsPayable', tx.amount, { ref: d.id }),
        cr('cash', tx.amount, { cashFlow: 'dividendsPaid' }),
      ])]);
    }

    case 'payIncomeTax':
      if (!amount('Tax paid', tx.amount)) return done([]);
      atMost('TAX_OVERPAID', tx.amount, b.incomeTaxPayable, 'Income tax paid');
      if (errors.length) return done([]);
      return done([makeEntry(tx, 1, 'Pay income taxes', [
        dr('incomeTaxPayable', tx.amount),
        cr('cash', tx.amount, { cashFlow: 'incomeTaxesPaid' }),
      ])]);

    // ---- Phase 5E.2, Tier 1 ------------------------------------------------------------------

    case 'accrueExpense': {
      const okN = choice('Nature', tx.nature, ['wages', 'other'] as const);
      const okA = amount('Amount accrued', tx.amount);
      if (!okN || !okA) return done([]);
      records.accrued[tx.nature] += tx.amount;
      return done([makeEntry(tx, 1, tx.nature === 'wages' ? 'Accrue wages earned but not yet paid' : 'Accrue an expense incurred but not yet paid', [
        dr(tx.nature === 'wages' ? 'wagesExpense' : 'operatingExpense', tx.amount),
        cr('accruedLiabilities', tx.amount, { ref: tx.nature }),
      ])]);
    }

    case 'payAccrued': {
      const okN = choice('Nature', tx.nature, ['wages', 'other'] as const);
      const okA = amount('Amount paid', tx.amount);
      if (!okN || !okA) return done([]);
      atMost('ACCRUAL_OVERPAID', tx.amount, records.accrued[tx.nature], `Payment of accrued ${tx.nature === 'wages' ? 'wages' : 'expenses'}`);
      if (errors.length) return done([]);
      records.accrued[tx.nature] -= tx.amount;
      return done([makeEntry(tx, 1, tx.nature === 'wages' ? 'Pay accrued wages' : 'Pay an accrued expense', [
        dr('accruedLiabilities', tx.amount, { ref: tx.nature }),
        cr('cash', tx.amount, { cashFlow: tx.nature === 'wages' ? 'paymentsToEmployees' : 'paymentsForOperatingExpenses' }),
      ])]);
    }

    case 'payWages':
      if (!amount('Wages paid', tx.amount)) return done([]);
      return done([makeEntry(tx, 1, 'Pay wages as they are earned', [
        dr('wagesExpense', tx.amount),
        cr('cash', tx.amount, { cashFlow: 'paymentsToEmployees' }),
      ])]);

    case 'receiveAdvance': {
      const okA = amount('Amount received', tx.amount);
      const okM = int('Service period (months)', tx.coverageMonths, 1, MAX_PREPAID_MONTHS);
      if (!okA || !okM) return done([]);
      if (tx.amount === 0) return done([]);
      records.contracts.push({
        id: tx.id, origin: 'advance', scheduleBase: tx.amount, scheduleMonths: tx.coverageMonths, monthsRecognized: 0,
        remaining: tx.amount, opening: { remaining: 0 },
      });
      return done([makeEntry(tx, 1, `Receive payment in advance for ${tx.coverageMonths} months of service (contract liability)`, [
        dr('cash', tx.amount, { cashFlow: 'receiptsFromCustomers' }),
        cr('deferredRevenue', tx.amount, { ref: tx.id }),
      ])]);
    }

    case 'recognizeDeferred': {
      const c = find(records.contracts, tx.contractId, 'contract');
      const okM = int('Months of service provided', tx.months, 0, MAX_PREPAID_MONTHS);
      if (!c || !okM) return done([]);
      if (c.monthsRecognized + tx.months > c.scheduleMonths) {
        fail('DEFERRAL_EXCEEDS_REMAINING', `${c.id} has ${c.scheduleMonths - c.monthsRecognized} months (${formatCents(c.remaining)}) of service left; ${tx.months} months would go beyond it`);
      }
      if (errors.length) return done([]);
      if (tx.months === 0) return done([]);
      const rev = scheduleShare(c.scheduleBase, c.monthsRecognized, tx.months, c.scheduleMonths);
      c.monthsRecognized += tx.months;
      c.remaining -= rev;
      return done([makeEntry(tx, 1, `Recognise revenue for ${tx.months} months of service provided`, [
        dr('deferredRevenue', rev, { ref: c.id }),
        cr('revenue', rev),
      ])]);
    }

    case 'receiveDeposit': {
      if (!amount('Deposit received', tx.amount)) return done([]);
      if (tx.amount === 0) return done([]);
      records.deposits.push({ id: tx.id, origin: 'receipt', received: tx.amount, applied: 0, refunded: 0, unapplied: tx.amount, opening: { unapplied: 0 } });
      return done([makeEntry(tx, 1, 'Receive a customer deposit before any contract exists (a liability, not revenue)', [
        dr('cash', tx.amount, { cashFlow: 'receiptsFromCustomers' }),
        cr('customerDeposits', tx.amount, { ref: tx.id }),
      ])]);
    }

    case 'applyDeposit': {
      const d = find(records.deposits, tx.depositId, 'deposit');
      const okA = amount('Deposit applied', tx.amount);
      const okC = amount('Cost of goods sold', tx.costOfGoods);
      const okU = optionalUnits('Units delivered', tx.units);
      if (!d || !okA || !okC || !okU) return done([]);
      atMost('DEPOSIT_EXCEEDS_UNAPPLIED', tx.amount, d.unapplied, `Deposit ${d.id} applied to a sale`);
      let cost = tx.costOfGoods;
      if (tx.units !== undefined) {
        if (tx.costOfGoods !== 0) fail('INVENTORY_COST_FROM_LAYERS', 'When units are given, the cost of goods sold comes from the inventory layers by the cost flow policy, so the stated cost must be 0');
        if (errors.length) return done([]);
        // Paid in advance: a return of these goods would be a refund of cash, recorded like a cash sale.
        const c = sellUnits(tx.units, tx.amount, 'cash');
        if (c === null) return done([]);
        cost = c;
      } else statedCostOfGoods(tx.costOfGoods);
      if (errors.length) return done([]);
      d.applied += tx.amount;
      d.unapplied -= tx.amount;
      return done([
        makeEntry(tx, 1, 'Deliver the goods: the deposit pays for the sale (revenue, no cash now)', [
          dr('customerDeposits', tx.amount, { ref: d.id }),
          cr('revenue', tx.amount),
        ]),
        makeEntry(tx, 2, cogsMemo(tx.units), [dr('costOfGoodsSold', cost), cr('inventory', cost)]),
      ]);
    }

    case 'refundDeposit': {
      const d = find(records.deposits, tx.depositId, 'deposit');
      const okA = amount('Deposit refunded', tx.amount);
      if (!d || !okA) return done([]);
      atMost('DEPOSIT_EXCEEDS_UNAPPLIED', tx.amount, d.unapplied, `Refund of deposit ${d.id}`);
      if (errors.length) return done([]);
      d.refunded += tx.amount;
      d.unapplied -= tx.amount;
      return done([makeEntry(tx, 1, 'Refund a customer deposit', [
        dr('customerDeposits', tx.amount, { ref: d.id }),
        cr('cash', tx.amount, { cashFlow: 'refundsToCustomers' }),
      ])]);
    }

    case 'estimateCreditLosses': {
      const ppm = rate('Expected loss rate', tx.expectedLossRate);
      if (ppm === null) return done([]);
      const target = applyRatePpm(b.accountsReceivable, ppm);
      const diff = target - b.allowanceForCreditLosses;
      const basis = `${ppm / 10_000}% of gross receivables ${formatCents(b.accountsReceivable)} = ${formatCents(target)}`;
      if (diff > 0) {
        return done([makeEntry(tx, 1, `Increase the allowance for credit losses to ${basis}`, [
          dr('creditLossExpense', diff),
          cr('allowanceForCreditLosses', diff),
        ])]);
      }
      return done([makeEntry(tx, 1, `Reduce the allowance for credit losses to ${basis} (a reversal of credit loss expense)`, [
        dr('allowanceForCreditLosses', -diff),
        cr('creditLossExpense', -diff),
      ])]);
    }

    case 'writeOffReceivable': {
      if (!amount('Amount written off', tx.amount)) return done([]);
      atMost('WRITE_OFF_EXCEEDS_RECEIVABLE', tx.amount, b.accountsReceivable, 'Receivable written off');
      if (errors.length) return done([]);
      if (tx.amount > b.allowanceForCreditLosses) {
        fail('WRITE_OFF_EXCEEDS_ALLOWANCE', `Writing off ${formatCents(tx.amount)} needs an allowance at least that large; it is ${formatCents(b.allowanceForCreditLosses)}. Increase the estimate of credit losses first.`);
        return done([]);
      }
      records.creditLosses.writtenOff += tx.amount;
      return done([makeEntry(tx, 1, 'Write off a receivable against the allowance (no expense now, no cash)', [
        dr('allowanceForCreditLosses', tx.amount),
        cr('accountsReceivable', tx.amount),
      ])]);
    }

    case 'recoverReceivable': {
      const okA = amount('Amount recovered', tx.amount);
      const release = tx.allowanceRelease ?? 0;
      if (tx.allowanceRelease !== undefined && !amount('Allowance released', tx.allowanceRelease)) return done([]);
      if (!okA || errors.length) return done([]);
      const left = records.creditLosses.writtenOff - records.creditLosses.recovered;
      if (tx.amount > left) {
        fail('RECOVERY_EXCEEDS_WRITTEN_OFF', `Only ${formatCents(left)} written off this period has not been recovered; ${formatCents(tx.amount)} cannot be recovered`);
        return done([]);
      }
      // Reinstating the receivable raises the allowance by the same amount; gross receivables end where they were.
      checkAllowance(b.accountsReceivable, b.allowanceForCreditLosses + tx.amount, release, `Recovering ${formatCents(tx.amount)}`);
      if (errors.length) return done([]);
      // A zero recovery posts nothing of its own; an explicit release with it still posts (zero lines are dropped).
      records.creditLosses.recovered += tx.amount;
      return done([
        makeEntry(tx, 1, 'Reinstate the receivable written off earlier', [
          dr('accountsReceivable', tx.amount),
          cr('allowanceForCreditLosses', tx.amount),
        ]),
        makeEntry(tx, 2, 'Collect the recovered amount in cash', [
          dr('cash', tx.amount, { cashFlow: 'receiptsFromCustomers' }),
          cr('accountsReceivable', tx.amount),
        ]),
        releaseEntry(3, release),
      ]);
    }

    case 'disposeAsset': {
      const asset = find(records.assets, tx.assetId, 'asset');
      const okP = amount('Sale proceeds', tx.proceeds);
      if (!asset || !okP) return done([]);
      if (asset.disposal) { fail('ASSET_DISPOSED', `${asset.id} was already disposed of`); return done([]); }
      // Phase 5E.3: carrying amount net of any impairment; the accumulated impairment leaves with the asset.
      const carrying = carryingAmount(asset);
      const gainLoss = tx.proceeds - carrying;
      asset.disposal = {
        entryId: `${tx.id}#1`, proceeds: tx.proceeds, cost: asset.cost, accumulatedDepreciation: asset.accumulatedDepreciation,
        carryingAmount: carrying, gainLoss,
      };
      if (asset.accumulatedImpairment !== undefined) asset.disposal.accumulatedImpairment = asset.accumulatedImpairment;
      const lines: Line[] = [
        dr('cash', tx.proceeds, { cashFlow: 'proceedsFromSaleOfAssets' }),
        dr('accumulatedDepreciation', asset.accumulatedDepreciation, { ref: asset.id, activity: 'investing' }),
        dr('accumulatedImpairment', asset.accumulatedImpairment ?? 0, { ref: asset.id, activity: 'investing' }),
        gainLoss < 0 ? dr('gainLossOnDisposal', -gainLoss) : cr('gainLossOnDisposal', gainLoss),
        cr('propertyPlantEquipment', asset.cost, { ref: asset.id }),
      ];
      const result = gainLoss > 0 ? `gain ${formatCents(gainLoss)}` : gainLoss < 0 ? `loss ${formatCents(-gainLoss)}` : 'no gain or loss';
      asset.cost = 0;
      asset.accumulatedDepreciation = 0;
      if (asset.accumulatedImpairment !== undefined) asset.accumulatedImpairment = 0;
      return done([makeEntry(tx, 1, `Dispose of equipment: proceeds ${formatCents(tx.proceeds)} − carrying amount ${formatCents(carrying)} = ${result}`, lines)]);
    }

    case 'repurchaseShares': {
      if (!amount('Amount paid', tx.amount)) return done([]);
      records.treasury.cost += tx.amount;
      return done([makeEntry(tx, 1, 'Buy back shares (treasury stock, at cost)', [
        dr('treasuryStock', tx.amount),
        cr('cash', tx.amount, { cashFlow: 'repurchaseOfShares' }),
      ])]);
    }

    case 'reissueTreasuryShares': {
      const okC = amount('Cost of the shares reissued', tx.cost);
      const okP = amount('Proceeds', tx.proceeds);
      if (!okC || !okP) return done([]);
      const t = records.treasury;
      atMost('TREASURY_REISSUE_EXCEEDS_HELD', tx.cost, t.cost, 'Cost of treasury shares reissued');
      if (tx.cost === 0 && tx.proceeds > 0) fail('TREASURY_COST_REQUIRED', 'State the cost of the treasury shares being reissued');
      if (errors.length) return done([]);
      const diff = tx.proceeds - tx.cost;
      const fromGains = diff < 0 ? Math.min(-diff, t.gains) : 0;
      const toRetained = diff < 0 ? -diff - fromGains : 0;
      t.cost -= tx.cost;
      t.gains += diff > 0 ? diff : -fromGains;
      t.retainedEarningsCharged += toRetained;
      const memo = diff > 0 ? `Reissue treasury shares above cost: ${formatCents(diff)} to paid-in capital, treasury stock`
        : diff < 0 ? `Reissue treasury shares below cost: ${formatCents(-diff)} shortfall${fromGains ? `, ${formatCents(fromGains)} from earlier treasury reissuance gains` : ''}${toRetained ? `, ${formatCents(toRetained)} charged to retained earnings` : ''}`
        : 'Reissue treasury shares at cost';
      return done([makeEntry(tx, 1, memo, [
        dr('cash', tx.proceeds, { cashFlow: 'proceedsFromReissuingShares' }),
        dr('paidInCapitalTreasury', fromGains),
        dr('retainedEarnings', toRetained),
        cr('treasuryStock', tx.cost),
        cr('paidInCapitalTreasury', diff > 0 ? diff : 0),
      ], 'treasuryReissuance')]);
    }

    // ---- Phase 5E.3, Tier 2 ------------------------------------------------------------------

    case 'returnSale': {
      const sale = find(inv.sales, tx.saleId, 'sale tracked by units');
      const okU = int('Units returned', tx.units, 1, MAX_UNITS);
      const okR = amount('Cash refunded', tx.refund);
      const release = tx.allowanceRelease ?? 0;
      if (tx.allowanceRelease !== undefined && !amount('Allowance released', tx.allowanceRelease)) return done([]);
      if (!sale || !okU || !okR) return done([]);
      const left = sale.units - sale.returnedUnits;
      if (tx.units > left) {
        fail('RETURN_EXCEEDS_SOLD', `${sale.id} sold ${sale.units} units and ${sale.returnedUnits} have been returned; ${tx.units} more cannot be returned`);
        return done([]);
      }
      // Cumulative shares of the sale's price and cost: every unit of a fully returned sale reverses it exactly.
      const after = sale.returnedUnits + tx.units;
      const value = prorate(sale.price, after, sale.units) - sale.returnedRevenue;
      const cost = prorate(sale.cost, after, sale.units) - sale.returnedCost;
      let reduce = 0;
      if (sale.payment === 'cash') {
        if (tx.refund !== value) fail('REFUND_MUST_EQUAL_RETURN', `${sale.id} was paid in cash, so the return is refunded in cash: the refund must be the ${formatCents(value)} of revenue the ${tx.units} returned units carried`);
      } else if (tx.refund > value) {
        fail('REFUND_EXCEEDS_RETURN', `The returned units carried ${formatCents(value)} of revenue; a refund of ${formatCents(tx.refund)} would be more than that`);
      } else {
        // What was not refunded in cash reduces what the customer still owes.
        reduce = value - tx.refund;
        atMost('RETURN_EXCEEDS_RECEIVABLE', reduce, b.accountsReceivable, 'Receivable reduced by the return');
        if (!errors.length) checkAllowance(b.accountsReceivable - reduce, b.allowanceForCreditLosses, release, `Reducing receivables by ${formatCents(reduce)}`);
      }
      if (sale.payment === 'cash' && release > 0) fail('INVALID_INPUT', 'A refund of a cash sale does not change receivables, so no allowance is released with it');
      if (errors.length) return done([]);
      sale.returnedUnits = after;
      sale.returnedRevenue += value;
      sale.returnedCost += cost;
      addToInventory(inv, { id: tx.id, origin: 'return', units: tx.units, cost }, flow);
      const how = tx.refund && reduce ? `${formatCents(tx.refund)} refunded, ${formatCents(reduce)} off receivables` : tx.refund ? 'refunded in cash' : 'taken off receivables';
      return done([
        makeEntry(tx, 1, `Customer returns ${tx.units} units: reverse the revenue they carried (${how})`, [
          dr('salesReturnsAndDiscounts', value),
          cr('cash', tx.refund, { cashFlow: 'refundsToCustomers' }),
          cr('accountsReceivable', reduce),
        ]),
        makeEntry(tx, 2, 'Returned goods go back into inventory at the cost they left at', [
          dr('inventory', cost),
          cr('costOfGoodsSold', cost),
        ]),
        releaseEntry(3, release),
      ]);
    }

    case 'writeDownInventory': {
      const okN = amount('Net realizable value per unit', tx.netRealizableValuePerUnit);
      const okR = tx.replacementCostPerUnit === undefined || amount('Replacement cost per unit', tx.replacementCostPerUnit);
      const okP = tx.normalProfitPerUnit === undefined || amount('Normal profit per unit', tx.normalProfitPerUnit);
      if (!okN || !okR || !okP) return done([]);
      if (inv.mode !== 'units') {
        fail('INVENTORY_WRITE_DOWN_NEEDS_UNITS', 'A write-down compares cost with a value per unit, so it needs inventory tracked by units; inventory held at a stated cost cannot be written down here');
        return done([]);
      }
      let market = tx.netRealizableValuePerUnit;
      const lcm = flow === 'lifo';
      if (lcm) {
        // ASC 330-10-35-1C: under LIFO the measure is market, replacement cost between NRV − normal profit and NRV.
        if (tx.replacementCostPerUnit === undefined || tx.normalProfitPerUnit === undefined) {
          fail('LIFO_MARKET_INPUTS_REQUIRED', 'Under LIFO inventory is measured at the lower of cost or market (ASC 330-10-35-1C): give the replacement cost and the normal profit margin per unit as well as the net realizable value');
          return done([]);
        }
        market = lifoMarket(tx.netRealizableValuePerUnit, tx.replacementCostPerUnit, tx.normalProfitPerUnit);
      }
      poolForFlow(inv, flow);
      const wd = writeDownInventory(inv, market);
      inv.writeDowns.push({ transactionId: tx.id, basis: lcm ? 'lowerOfCostOrMarket' : 'lowerOfCostAndNrv', marketPerUnit: market, units: wd.units, costBefore: wd.costBefore, loss: wd.loss });
      const test = lcm ? `lower of cost or market (market ${formatCents(market)} a unit)` : `lower of cost and net realizable value (${formatCents(market)} a unit)`;
      return done([makeEntry(tx, 1, `Write inventory down to the ${test}: cost ${formatCents(wd.costBefore)} for ${wd.units} units`, [
        dr('costOfGoodsSold', wd.loss),
        cr('inventory', wd.loss),
      ])]);
    }

    case 'changeEstimate': {
      const hit = longLived(tx.assetId, 'a change of estimate');
      if (!hit) return done([]);
      const { asset, intangible } = hit;
      const uop = asset.method === 'unitsOfProduction';
      if (asset.disposal) { fail('ASSET_DISPOSED', `${asset.id} was disposed of`); return done([]); }
      if (tx.remainingLifeMonths === undefined && tx.salvage === undefined && tx.remainingUnits === undefined) {
        fail('INVALID_INPUT', 'Give the new remaining useful life, salvage value or expected units');
        return done([]);
      }
      if (tx.remainingLifeMonths !== undefined) {
        if (uop) fail('INVALID_INPUT', 'An asset depreciated by units of production is re-estimated in units, not months');
        else int('Remaining useful life (months)', tx.remainingLifeMonths, 0, MAX_USEFUL_LIFE_YEARS * 12);
      }
      if (tx.remainingUnits !== undefined) {
        if (!uop) fail('INVALID_INPUT', 'Expected units apply only to an asset depreciated by units of production');
        else int('Units still expected', tx.remainingUnits, 0, MAX_UNITS);
      }
      if (tx.salvage !== undefined && amount('Salvage value', tx.salvage) && intangible && tx.salvage !== 0) {
        fail('INTANGIBLE_RESIDUAL_ZERO', 'The Lab presumes no residual value for a finite-lived intangible (ASC 350-30-35-8)');
      }
      if (errors.length) return done([]);
      const carrying = carryingAmount(asset);
      const salvage = tx.salvage ?? asset.salvage;
      const months = tx.remainingLifeMonths ?? asset.scheduleMonths - asset.monthsTaken;
      const units = uop ? tx.remainingUnits ?? (asset.scheduleUnits as number) - (asset.unitsTaken as number) : undefined;
      if (salvage > carrying) fail('SALVAGE_EXCEEDS_CARRYING', `Salvage of ${formatCents(salvage)} would exceed the carrying amount of ${formatCents(carrying)}: a change of estimate cannot raise the asset's value or reverse depreciation already recorded`);
      else if (carrying - salvage > 0 && (uop ? units === 0 : months === 0)) fail('INVALID_INPUT', `${asset.id} still has ${formatCents(carrying - salvage)} to ${intangible ? 'amortize' : 'depreciate'}, so it needs remaining ${uop ? 'units' : 'useful life'}`);
      if (errors.length) return done([]);
      const before = { salvage: asset.salvage, remainingMonths: asset.scheduleMonths - asset.monthsTaken, ...(uop ? { remainingUnits: (asset.scheduleUnits as number) - (asset.unitsTaken as number) } : {}) };
      restartSchedule(asset, salvage, months, units);
      const changes = asset.estimateChanges ?? (asset.estimateChanges = []);
      changes.push({ transactionId: tx.id, before, after: { salvage, remainingMonths: months, ...(uop ? { remainingUnits: units as number } : {}) }, carryingAmount: carrying });
      // Prospective (ASC 250-10-45-17): no entry now; later depreciation follows the new schedule.
      return done([]);
    }

    case 'purchaseLand': {
      const okC = amount('Land cost', tx.cost);
      const okP = choice('Payment', tx.payment, ['cash', 'credit'] as const);
      let ppm: number | null = null;
      let cls: DebtClass | null = null;
      if (okP && tx.payment === 'credit') {
        const loan = (tx as { loan?: LoanTerms }).loan;
        if (!loan || typeof loan !== 'object') fail('INVALID_INPUT', 'A purchase on credit needs the note\'s classification and annual rate');
        else {
          if (choice('Note classification', loan.classification, ['current', 'noncurrent'] as const)) cls = loan.classification;
          ppm = rate('Note annual rate', loan.annualRate);
        }
      }
      if (!okC || !okP || errors.length) return done([]);
      if (tx.cost === 0) return done([]);
      records.land.push({ id: tx.id, origin: 'purchase', cost: tx.cost, opening: { cost: 0 } });
      if (tx.payment === 'cash') {
        return done([makeEntry(tx, 1, 'Buy land for cash (not depreciated)', [
          dr('land', tx.cost, { ref: tx.id }),
          cr('cash', tx.cost, { cashFlow: 'purchaseOfLand' }),
        ])]);
      }
      const c = cls as DebtClass;
      records.loans.push({
        id: tx.id, origin: 'landPurchase', annualRatePpm: ppm as number,
        current: c === 'current' ? tx.cost : 0, noncurrent: c === 'noncurrent' ? tx.cost : 0,
        accruedInterest: 0, peakPrincipal: tx.cost, interestMonths: 0, accruals: [],
        opening: { current: 0, noncurrent: 0, accruedInterest: 0 },
      });
      return done([makeEntry(tx, 1, `Buy land with a ${c} note payable (noncash)`, [
        dr('land', tx.cost, { ref: tx.id }),
        cr(notesAccount(c), tx.cost, { ref: tx.id }),
      ])]);
    }

    case 'purchaseIntangible': {
      const okC = amount('Intangible cost', tx.cost);
      const okL = int('Useful life (years)', tx.usefulLifeYears, 1, MAX_USEFUL_LIFE_YEARS);
      if (!okC || !okL) return done([]);
      if (tx.cost === 0) return done([]);
      records.intangibles.push({
        id: tx.id, origin: 'purchase', cost: tx.cost, salvage: 0, scheduleBase: tx.cost,
        scheduleMonths: tx.usefulLifeYears * 12, monthsTaken: 0, periodMonths: 0, accumulatedDepreciation: 0,
        opening: { cost: 0, accumulatedDepreciation: 0 },
      });
      return done([makeEntry(tx, 1, `Buy a finite-lived intangible asset for cash (amortized over ${tx.usefulLifeYears} years)`, [
        dr('intangibleAssets', tx.cost, { ref: tx.id }),
        cr('cash', tx.cost, { cashFlow: 'purchaseOfIntangibles' }),
      ])]);
    }

    case 'amortize': {
      const a = find(records.intangibles, tx.intangibleId, 'intangible asset');
      const okM = int('Months', tx.months, 0, PERIOD_MONTHS);
      if (!a || !okM) return done([]);
      if (a.monthsTaken + tx.months > a.scheduleMonths) {
        fail('AMORTIZATION_EXCEEDS_COST', `${a.id} has ${a.scheduleMonths - a.monthsTaken} months of useful life (${formatCents(carryingAmount(a) - a.salvage)}) left; ${tx.months} months would go beyond it`);
      }
      if (a.periodMonths + tx.months > PERIOD_MONTHS) {
        fail('AMORTIZATION_PERIOD_EXCEEDED', `${a.id} already has ${a.periodMonths} months of amortization this period; ${tx.months} more would exceed ${PERIOD_MONTHS}`);
      }
      if (errors.length) return done([]);
      if (tx.months === 0) return done([]);
      const amt = scheduleShare(a.scheduleBase, a.monthsTaken, tx.months, a.scheduleMonths);
      a.monthsTaken += tx.months;
      a.periodMonths += tx.months;
      a.accumulatedDepreciation += amt;
      return done([makeEntry(tx, 1, `Straight-line amortization, ${tx.months} months`, [
        dr('amortizationExpense', amt),
        cr('accumulatedAmortization', amt, { ref: a.id }),
      ])]);
    }

    case 'testImpairment': {
      const hit = longLived(tx.assetId, 'an impairment test');
      const okU = amount('Undiscounted future cash flows', tx.undiscountedCashFlows);
      const okF = amount('Fair value', tx.fairValue);
      if (!hit || !okU || !okF) return done([]);
      const { asset } = hit;
      if (asset.disposal) { fail('ASSET_DISPOSED', `${asset.id} was disposed of`); return done([]); }
      const carrying = carryingAmount(asset);
      // ASC 360-10-35-17: recoverable if the undiscounted cash flows cover the carrying amount; then no loss.
      const recoverable = carrying <= tx.undiscountedCashFlows;
      const loss = recoverable ? 0 : Math.max(0, carrying - tx.fairValue);
      const salvageAfter = Math.min(asset.salvage, carrying - loss);
      const tests = asset.impairmentTests ?? (asset.impairmentTests = []);
      tests.push({ transactionId: tx.id, carryingAmount: carrying, undiscountedCashFlows: tx.undiscountedCashFlows, fairValue: tx.fairValue, recoverable, loss, salvageAfter });
      if (loss === 0) return done([]);
      // ASC 360-10-35-20: the reduced carrying amount is the new basis, depreciated over the remaining life; never reversed.
      const remainingMonths = asset.scheduleMonths - asset.monthsTaken;
      const remainingUnits = asset.method === 'unitsOfProduction' ? (asset.scheduleUnits as number) - (asset.unitsTaken as number) : undefined;
      asset.accumulatedImpairment = (asset.accumulatedImpairment ?? 0) + loss;
      restartSchedule(asset, salvageAfter, remainingMonths, remainingUnits);
      return done([makeEntry(tx, 1, `Impairment: carrying amount ${formatCents(carrying)} exceeds undiscounted cash flows ${formatCents(tx.undiscountedCashFlows)}; written down to fair value ${formatCents(tx.fairValue)}`, [
        dr('impairmentLoss', loss),
        cr('accumulatedImpairment', loss, { ref: asset.id }),
      ])]);
    }

    case 'journal': {
      if (!Array.isArray(tx.lines)) {
        fail('INVALID_INPUT', 'A journal entry needs a list of lines');
        return done([]);
      }
      // Phase 5E.3: inventory tracked by units changes only through its layers.
      if (inv.mode === 'units' && tx.lines.some((l) => l && l.account === 'inventory')) {
        fail('INVENTORY_RAW_ENTRY', 'This business tracks inventory by units in cost layers, so a raw entry cannot change inventory: use a purchase, sale, return or write-down');
        return done([]);
      }
      // Lines are taken as given (no zero filtering): validateEntry rejects a zero line.
      const lines = tx.lines.map((l) => ({ ...l }));
      return done([{ id: `${tx.id}#1`, transactionId: tx.id, memo: String(tx.memo ?? ''), purpose: 'transaction', origin: 'raw', lines }]);
    }

    default: {
      const kind = (tx as { kind?: unknown }).kind;
      fail('UNKNOWN_TRANSACTION', `Unknown transaction kind "${String(kind)}"`);
      return done([]);
    }
  }
}
