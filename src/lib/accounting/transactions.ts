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
// ============================================================
import type { AccountId, Activity, CashFlowLineId, Side } from './chart';
import type { Balances } from './balances';
import type { Issue, JournalEntry, JournalLine } from './journal';
import { applyRatePpm, formatCents, isCents, MAX_LINE_CENTS, rateToPpm, type Cents } from './money';
import {
  interestFor, scheduleShare, MAX_PREPAID_MONTHS, MAX_USEFUL_LIFE_YEARS, PERIOD_MONTHS,
  type AccruedNature, type Records,
} from './records';

export { MAX_USEFUL_LIFE_YEARS } from './records';

interface Base { id: string }
export type DebtClass = 'current' | 'noncurrent';
export interface LoanTerms { classification: DebtClass; annualRate: number }

export type Transaction =
  | (Base & { kind: 'issueEquity'; amount: Cents })
  | (Base & { kind: 'borrow'; amount: Cents; classification: DebtClass; annualRate: number })
  | (Base & { kind: 'repayDebt'; loanId: string; portion: DebtClass; amount: Cents })
  | (Base & { kind: 'reclassifyDebt'; loanId: string; amount: Cents })
  | (Base & { kind: 'accrueInterest'; loanId: string; principal: Cents; months: number; settlement: 'accrued' | 'paid' })
  | (Base & { kind: 'payInterest'; loanId: string; amount: Cents })
  | (Base & { kind: 'purchaseEquipment'; cost: Cents; salvage: Cents; usefulLifeYears: number; payment: 'cash' })
  | (Base & { kind: 'purchaseEquipment'; cost: Cents; salvage: Cents; usefulLifeYears: number; payment: 'credit'; loan: LoanTerms })
  | (Base & { kind: 'depreciate'; assetId: string; months: number })
  | (Base & { kind: 'purchaseInventory'; cost: Cents; payment: 'cash' | 'account' })
  | (Base & { kind: 'paySupplier'; amount: Cents })
  | (Base & { kind: 'sale'; price: Cents; costOfGoods: Cents; payment: 'cash' | 'credit' })
  | (Base & { kind: 'collectReceivable'; amount: Cents; allowanceRelease?: Cents })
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
  | (Base & { kind: 'applyDeposit'; depositId: string; amount: Cents; costOfGoods: Cents })
  | (Base & { kind: 'refundDeposit'; depositId: string; amount: Cents })
  | (Base & { kind: 'estimateCreditLosses'; expectedLossRate: number })
  | (Base & { kind: 'writeOffReceivable'; amount: Cents })
  | (Base & { kind: 'recoverReceivable'; amount: Cents; allowanceRelease?: Cents })
  | (Base & { kind: 'disposeAsset'; assetId: string; proceeds: Cents })
  | (Base & { kind: 'repurchaseShares'; amount: Cents })
  | (Base & { kind: 'reissueTreasuryShares'; cost: Cents; proceeds: Cents });

export type TransactionKind = Transaction['kind'];

export const TRANSACTION_KINDS: readonly TransactionKind[] = Object.freeze([
  'issueEquity', 'borrow', 'repayDebt', 'reclassifyDebt', 'accrueInterest', 'payInterest',
  'purchaseEquipment', 'depreciate', 'purchaseInventory', 'paySupplier', 'sale', 'collectReceivable',
  'payOperatingExpense', 'prepayExpense', 'recognizePrepaid', 'dividend', 'payDividend', 'payIncomeTax', 'journal',
  // Phase 5E.2 (Tier 1). Appended, so the first 19 are the kinds of Lab schema 1.
  'accrueExpense', 'payAccrued', 'payWages', 'receiveAdvance', 'recognizeDeferred', 'receiveDeposit', 'applyDeposit', 'refundDeposit',
  'estimateCreditLosses', 'writeOffReceivable', 'recoverReceivable', 'disposeAsset', 'repurchaseShares', 'reissueTreasuryShares',
] as TransactionKind[]);

export interface BuildContext {
  /** Current balances (normal-balance terms), the engine's tax entries included. */
  balances: Balances;
  records: Records;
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
      if (!okC || !okS || !okL || !okP || errors.length) return done([]);
      if (tx.cost === 0) return done([]);
      records.assets.push({
        id: tx.id, origin: 'purchase', cost: tx.cost, salvage: tx.salvage, scheduleBase: tx.cost - tx.salvage,
        scheduleMonths: tx.usefulLifeYears * 12, monthsTaken: 0, periodMonths: 0, accumulatedDepreciation: 0,
        opening: { cost: 0, accumulatedDepreciation: 0 },
      });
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
      const asset = find(records.assets, tx.assetId, 'asset');
      const okM = int('Months', tx.months, 0, PERIOD_MONTHS);
      if (!asset || !okM) return done([]);
      if (asset.disposal) { fail('ASSET_DISPOSED', `${asset.id} was disposed of and can no longer be depreciated`); return done([]); }
      if (asset.monthsTaken + tx.months > asset.scheduleMonths) {
        fail('DEPRECIATION_EXCEEDS_DEPRECIABLE_COST', `${asset.id} has ${asset.scheduleMonths - asset.monthsTaken} months of useful life (${asset.scheduleBase - (asset.accumulatedDepreciation - asset.opening.accumulatedDepreciation)} cents of depreciable cost) left; ${tx.months} months would go beyond it`);
      }
      if (asset.periodMonths + tx.months > PERIOD_MONTHS) {
        fail('DEPRECIATION_PERIOD_EXCEEDED', `${asset.id} already has ${asset.periodMonths} months of depreciation this period; ${tx.months} more would exceed ${PERIOD_MONTHS}`);
      }
      if (errors.length) return done([]);
      if (tx.months === 0) return done([]);
      const dep = scheduleShare(asset.scheduleBase, asset.monthsTaken, tx.months, asset.scheduleMonths);
      asset.monthsTaken += tx.months;
      asset.periodMonths += tx.months;
      asset.accumulatedDepreciation += dep;
      return done([makeEntry(tx, 1, `Straight-line depreciation, ${tx.months} months`, [
        dr('depreciationExpense', dep),
        cr('accumulatedDepreciation', dep, { ref: asset.id }),
      ])]);
    }

    case 'purchaseInventory': {
      const okC = amount('Inventory cost', tx.cost);
      const okP = choice('Payment', tx.payment, ['cash', 'account'] as const);
      if (!okC || !okP) return done([]);
      return done([tx.payment === 'account'
        ? makeEntry(tx, 1, 'Buy inventory on account', [dr('inventory', tx.cost), cr('accountsPayable', tx.cost)])
        : makeEntry(tx, 1, 'Buy inventory for cash', [dr('inventory', tx.cost), cr('cash', tx.cost, { cashFlow: 'paymentsToSuppliers' })])]);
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
      if (!okPr || !okC || !okP) return done([]);
      atMost('INVENTORY_OVERSOLD', tx.costOfGoods, b.inventory, 'Cost of the goods sold');
      if (errors.length) return done([]);
      const revenue = tx.payment === 'cash'
        ? makeEntry(tx, 1, 'Sale for cash', [dr('cash', tx.price, { cashFlow: 'receiptsFromCustomers' }), cr('revenue', tx.price)])
        : makeEntry(tx, 1, 'Sale on credit', [dr('accountsReceivable', tx.price), cr('revenue', tx.price)]);
      const cogs = makeEntry(tx, 2, 'Cost of the goods sold', [dr('costOfGoodsSold', tx.costOfGoods), cr('inventory', tx.costOfGoods)]);
      return done([revenue, cogs]);
    }

    case 'collectReceivable': {
      if (!amount('Amount collected', tx.amount)) return done([]);
      const release = tx.allowanceRelease ?? 0;
      if (tx.allowanceRelease !== undefined && !amount('Allowance released', tx.allowanceRelease)) return done([]);
      atMost('RECEIVABLE_OVERCOLLECTED', tx.amount, b.accountsReceivable, 'Collection from customers');
      if (errors.length) return done([]);
      checkAllowance(b.accountsReceivable - tx.amount, b.allowanceForCreditLosses, release, `Collecting ${formatCents(tx.amount)}`);
      if (errors.length) return done([]);
      return done([
        makeEntry(tx, 1, 'Collect from customers', [
          dr('cash', tx.amount, { cashFlow: 'receiptsFromCustomers' }),
          cr('accountsReceivable', tx.amount),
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
      if (!d || !okA || !okC) return done([]);
      atMost('DEPOSIT_EXCEEDS_UNAPPLIED', tx.amount, d.unapplied, `Deposit ${d.id} applied to a sale`);
      atMost('INVENTORY_OVERSOLD', tx.costOfGoods, b.inventory, 'Cost of the goods sold');
      if (errors.length) return done([]);
      d.applied += tx.amount;
      d.unapplied -= tx.amount;
      return done([
        makeEntry(tx, 1, 'Deliver the goods: the deposit pays for the sale (revenue, no cash now)', [
          dr('customerDeposits', tx.amount, { ref: d.id }),
          cr('revenue', tx.amount),
        ]),
        makeEntry(tx, 2, 'Cost of the goods sold', [dr('costOfGoodsSold', tx.costOfGoods), cr('inventory', tx.costOfGoods)]),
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
      const carrying = asset.cost - asset.accumulatedDepreciation;
      const gainLoss = tx.proceeds - carrying;
      asset.disposal = {
        entryId: `${tx.id}#1`, proceeds: tx.proceeds, cost: asset.cost, accumulatedDepreciation: asset.accumulatedDepreciation,
        carryingAmount: carrying, gainLoss,
      };
      const lines: Line[] = [
        dr('cash', tx.proceeds, { cashFlow: 'proceedsFromSaleOfAssets' }),
        dr('accumulatedDepreciation', asset.accumulatedDepreciation, { ref: asset.id, activity: 'investing' }),
        gainLoss < 0 ? dr('gainLossOnDisposal', -gainLoss) : cr('gainLossOnDisposal', gainLoss),
        cr('propertyPlantEquipment', asset.cost, { ref: asset.id }),
      ];
      const result = gainLoss > 0 ? `gain ${formatCents(gainLoss)}` : gainLoss < 0 ? `loss ${formatCents(-gainLoss)}` : 'no gain or loss';
      asset.cost = 0;
      asset.accumulatedDepreciation = 0;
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

    case 'journal': {
      if (!Array.isArray(tx.lines)) {
        fail('INVALID_INPUT', 'A journal entry needs a list of lines');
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
