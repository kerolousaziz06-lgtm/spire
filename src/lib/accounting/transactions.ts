// ============================================================
// transactions.ts -- the Phase 5A foundational transaction set.
//
// Each transaction type is a function from its inputs to journal entries
// (ACCOUNTING_LAB_SPEC §2). Statements are derived from the entries only.
// This is the minimum set that exercises every part of the engine: cash,
// revenue, expenses, asset purchases, liabilities and equity, cash and
// noncash variants, every cash flow activity, and a raw journal entry for
// the engine tests. The full catalogue (interest, prepaid expenses,
// depreciation linked to a purchase, explanations, ...) is Phase 5B.
//
// Three kinds of rule, kept apart:
//
//   Input validation (here, buildEntries): an amount the transaction cannot
//     mean, e.g. a negative "amount raised" (that would be a buyback, a
//     different transaction) or salvage above cost. Rejected.
//   Business constraints (here, transactionConstraints): a rule the spec
//     states for a transaction against the current balances. Only one in
//     5A: debt repaid cannot exceed debt outstanding (§5.8). Rejected.
//   Warnings (ledger.ts): a legitimate but unusual result, e.g. negative
//     cash (§4.4, L1), collecting more than is receivable (§5.7), selling
//     more inventory than is on hand (§5.6). Accepted, with the warning.
//
// Negative accounting values (a net loss, an accumulated deficit, negative
// equity) are never rejected for being negative.
//
// A zero amount produces no line: a transaction whose amounts are all zero
// is accepted with no journal entry and no effect.
// ============================================================
import type { AccountId, CashFlowLineId, Side } from './chart';
import type { Issue, JournalEntry, JournalLine } from './journal';
import { isCents, MAX_LINE_CENTS, prorate, type Cents } from './money';

interface Base { id: string }

export type Transaction =
  | (Base & { kind: 'issueEquity'; amount: Cents })
  | (Base & { kind: 'borrow'; amount: Cents })
  | (Base & { kind: 'repayDebt'; amount: Cents })
  | (Base & { kind: 'purchaseEquipment'; cost: Cents; payment: 'cash' | 'credit' })
  | (Base & { kind: 'depreciate'; cost: Cents; salvage: Cents; usefulLifeYears: number; months: number })
  | (Base & { kind: 'purchaseInventory'; cost: Cents; payment: 'cash' | 'account' })
  | (Base & { kind: 'paySupplier'; amount: Cents })
  | (Base & { kind: 'sale'; price: Cents; costOfGoods: Cents; payment: 'cash' | 'credit' })
  | (Base & { kind: 'collectReceivable'; amount: Cents })
  | (Base & { kind: 'payOperatingExpense'; amount: Cents })
  | (Base & { kind: 'dividend'; amount: Cents; settlement: 'paid' | 'declared' })
  | (Base & { kind: 'payIncomeTax'; amount: Cents })
  | (Base & { kind: 'journal'; memo: string; lines: JournalLine[] });

export type TransactionKind = Transaction['kind'];

export const TRANSACTION_KINDS: readonly TransactionKind[] = Object.freeze([
  'issueEquity', 'borrow', 'repayDebt', 'purchaseEquipment', 'depreciate', 'purchaseInventory',
  'paySupplier', 'sale', 'collectReceivable', 'payOperatingExpense', 'dividend', 'payIncomeTax', 'journal',
] as TransactionKind[]);

export interface BuildResult {
  entries: JournalEntry[];
  /** Dividends this transaction declares (for the retained earnings reconciliation). */
  dividendsDeclared: Cents;
  errors: Issue[];
}

/** Longest useful life accepted, in years. */
export const MAX_USEFUL_LIFE_YEARS = 100;

type L = [AccountId, Side, Cents, CashFlowLineId?];

/** One entry from [account, side, amount, cashFlow?] tuples; zero-amount lines are dropped. */
function makeEntry(tx: Transaction, n: number, memo: string, lines: L[], purpose: JournalEntry['purpose'] = 'transaction'): JournalEntry | null {
  const kept: JournalLine[] = lines
    .filter(([, , amount]) => amount !== 0)
    .map(([account, side, amount, cashFlow]) => (cashFlow ? { account, side, amount, cashFlow } : { account, side, amount }));
  if (kept.length === 0) return null;
  return { id: `${tx.id}#${n}`, transactionId: tx.id, memo, purpose, lines: kept };
}

function checkAmount(errors: Issue[], field: string, v: unknown): v is Cents {
  if (!isCents(v)) {
    errors.push({ code: 'INVALID_INPUT', message: `${field} must be a whole number of cents` });
    return false;
  }
  if (v < 0) {
    errors.push({ code: 'NEGATIVE_INPUT', message: `${field} cannot be negative for this transaction` });
    return false;
  }
  if (v > MAX_LINE_CENTS) {
    errors.push({ code: 'AMOUNT_TOO_LARGE', message: `${field} exceeds the largest supported amount` });
    return false;
  }
  return true;
}

function checkChoice<T extends string>(errors: Issue[], field: string, v: unknown, options: readonly T[]): v is T {
  if (typeof v === 'string' && (options as readonly string[]).includes(v)) return true;
  errors.push({ code: 'INVALID_INPUT', message: `${field} must be one of: ${options.join(', ')}` });
  return false;
}

function checkInt(errors: Issue[], field: string, v: unknown, min: number, max: number): v is number {
  if (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max) return true;
  errors.push({ code: 'INVALID_INPUT', message: `${field} must be a whole number from ${min} to ${max}` });
  return false;
}

/** Depreciation for the period: (cost − salvage) ÷ life × months/12, rounded once (money.ts). */
export function straightLineDepreciation(cost: Cents, salvage: Cents, usefulLifeYears: number, months: number): Cents {
  return prorate(cost - salvage, months, usefulLifeYears * 12);
}

export function buildEntries(tx: Transaction): BuildResult {
  const errors: Issue[] = [];
  const done = (entries: (JournalEntry | null)[], dividendsDeclared = 0): BuildResult =>
    errors.length ? { entries: [], dividendsDeclared: 0, errors } : { entries: entries.filter((e): e is JournalEntry => e !== null), dividendsDeclared, errors };

  switch (tx.kind) {
    case 'issueEquity':
      if (!checkAmount(errors, 'Amount raised', tx.amount)) return done([]);
      return done([makeEntry(tx, 1, 'Issue shares for cash', [
        ['cash', 'debit', tx.amount, 'proceedsFromIssuingShares'],
        ['commonStockAndApic', 'credit', tx.amount],
      ])]);

    case 'borrow':
      if (!checkAmount(errors, 'Amount borrowed', tx.amount)) return done([]);
      return done([makeEntry(tx, 1, 'Borrow cash (note payable)', [
        ['cash', 'debit', tx.amount, 'proceedsFromBorrowing'],
        ['notesPayable', 'credit', tx.amount],
      ])]);

    case 'repayDebt':
      if (!checkAmount(errors, 'Principal repaid', tx.amount)) return done([]);
      return done([makeEntry(tx, 1, 'Repay debt principal', [
        ['notesPayable', 'debit', tx.amount],
        ['cash', 'credit', tx.amount, 'repaymentOfDebt'],
      ])]);

    case 'purchaseEquipment': {
      const okCost = checkAmount(errors, 'Equipment cost', tx.cost);
      const okPay = checkChoice(errors, 'Payment', tx.payment, ['cash', 'credit'] as const);
      if (!okCost || !okPay) return done([]);
      return done([tx.payment === 'cash'
        ? makeEntry(tx, 1, 'Buy equipment for cash', [
            ['propertyPlantEquipment', 'debit', tx.cost],
            ['cash', 'credit', tx.cost, 'purchaseOfEquipment'],
          ])
        : makeEntry(tx, 1, 'Buy equipment with a note payable (noncash)', [
            ['propertyPlantEquipment', 'debit', tx.cost],
            ['notesPayable', 'credit', tx.cost],
          ])]);
    }

    case 'depreciate': {
      const okCost = checkAmount(errors, 'Depreciable cost', tx.cost);
      const okSalvage = checkAmount(errors, 'Salvage value', tx.salvage);
      const okLife = checkInt(errors, 'Useful life (years)', tx.usefulLifeYears, 1, MAX_USEFUL_LIFE_YEARS);
      const okMonths = checkInt(errors, 'Months in period', tx.months, 0, 12);
      if (okCost && okSalvage && tx.salvage > tx.cost) {
        errors.push({ code: 'SALVAGE_EXCEEDS_COST', message: 'Salvage value cannot exceed cost' });
      }
      if (!okCost || !okSalvage || !okLife || !okMonths || errors.length) return done([]);
      const amount = straightLineDepreciation(tx.cost, tx.salvage, tx.usefulLifeYears, tx.months);
      return done([makeEntry(tx, 1, 'Straight-line depreciation', [
        ['depreciationExpense', 'debit', amount],
        ['accumulatedDepreciation', 'credit', amount],
      ])]);
    }

    case 'purchaseInventory': {
      const okCost = checkAmount(errors, 'Inventory cost', tx.cost);
      const okPay = checkChoice(errors, 'Payment', tx.payment, ['cash', 'account'] as const);
      if (!okCost || !okPay) return done([]);
      return done([tx.payment === 'account'
        ? makeEntry(tx, 1, 'Buy inventory on account', [
            ['inventory', 'debit', tx.cost],
            ['accountsPayable', 'credit', tx.cost],
          ])
        : makeEntry(tx, 1, 'Buy inventory for cash', [
            ['inventory', 'debit', tx.cost],
            ['cash', 'credit', tx.cost, 'paymentsToSuppliers'],
          ])]);
    }

    case 'paySupplier':
      if (!checkAmount(errors, 'Amount paid', tx.amount)) return done([]);
      return done([makeEntry(tx, 1, 'Pay supplier (accounts payable)', [
        ['accountsPayable', 'debit', tx.amount],
        ['cash', 'credit', tx.amount, 'paymentsToSuppliers'],
      ])]);

    case 'sale': {
      const okPrice = checkAmount(errors, 'Sale price', tx.price);
      const okCost = checkAmount(errors, 'Cost of goods sold', tx.costOfGoods);
      const okPay = checkChoice(errors, 'Payment', tx.payment, ['cash', 'credit'] as const);
      if (!okPrice || !okCost || !okPay) return done([]);
      const revenue = tx.payment === 'cash'
        ? makeEntry(tx, 1, 'Sale for cash', [
            ['cash', 'debit', tx.price, 'receiptsFromCustomers'],
            ['revenue', 'credit', tx.price],
          ])
        : makeEntry(tx, 1, 'Sale on credit', [
            ['accountsReceivable', 'debit', tx.price],
            ['revenue', 'credit', tx.price],
          ]);
      const cogs = makeEntry(tx, 2, 'Cost of the goods sold', [
        ['costOfGoodsSold', 'debit', tx.costOfGoods],
        ['inventory', 'credit', tx.costOfGoods],
      ]);
      return done([revenue, cogs]);
    }

    case 'collectReceivable':
      if (!checkAmount(errors, 'Amount collected', tx.amount)) return done([]);
      return done([makeEntry(tx, 1, 'Collect from customers', [
        ['cash', 'debit', tx.amount, 'receiptsFromCustomers'],
        ['accountsReceivable', 'credit', tx.amount],
      ])]);

    case 'payOperatingExpense':
      if (!checkAmount(errors, 'Expense paid', tx.amount)) return done([]);
      return done([makeEntry(tx, 1, 'Pay an operating expense in cash', [
        ['operatingExpense', 'debit', tx.amount],
        ['cash', 'credit', tx.amount, 'paymentsForOperatingExpenses'],
      ])]);

    case 'dividend': {
      const okAmount = checkAmount(errors, 'Dividend', tx.amount);
      const okSettle = checkChoice(errors, 'Settlement', tx.settlement, ['paid', 'declared'] as const);
      if (!okAmount || !okSettle) return done([]);
      const declare = makeEntry(tx, 1, 'Declare a cash dividend', [
        ['retainedEarnings', 'debit', tx.amount],
        ['dividendsPayable', 'credit', tx.amount],
      ], 'dividendDeclaration');
      const pay = tx.settlement === 'paid'
        ? makeEntry(tx, 2, 'Pay the dividend', [
            ['dividendsPayable', 'debit', tx.amount],
            ['cash', 'credit', tx.amount, 'dividendsPaid'],
          ])
        : null;
      return done([declare, pay], tx.amount);
    }

    case 'payIncomeTax':
      if (!checkAmount(errors, 'Tax paid', tx.amount)) return done([]);
      return done([makeEntry(tx, 1, 'Pay income taxes', [
        ['incomeTaxPayable', 'debit', tx.amount],
        ['cash', 'credit', tx.amount, 'incomeTaxesPaid'],
      ])]);

    case 'journal': {
      if (!Array.isArray(tx.lines)) {
        errors.push({ code: 'INVALID_INPUT', message: 'A journal entry needs a list of lines' });
        return done([]);
      }
      // Lines are taken as given (no zero filtering): validateEntry rejects a zero line.
      const lines = tx.lines.map((l) => ({ ...l }));
      return done([{ id: `${tx.id}#1`, transactionId: tx.id, memo: String(tx.memo ?? ''), purpose: 'transaction', lines }]);
    }

    default: {
      const kind = (tx as { kind?: unknown }).kind;
      errors.push({ code: 'UNKNOWN_TRANSACTION', message: `Unknown transaction kind "${String(kind)}"` });
      return done([]);
    }
  }
}

/**
 * Business constraints against the balances before the transaction
 * (normal-balance terms). A failure rejects the transaction.
 */
export function transactionConstraints(tx: Transaction, before: Readonly<Record<AccountId, Cents>>): Issue[] {
  if (tx.kind === 'repayDebt' && isCents(tx.amount) && tx.amount > before.notesPayable) {
    return [{
      code: 'REPAYMENT_EXCEEDS_DEBT',
      message: `Principal repaid (${tx.amount}) cannot exceed debt outstanding (${before.notesPayable}) (cents)`,
    }];
  }
  return [];
}
