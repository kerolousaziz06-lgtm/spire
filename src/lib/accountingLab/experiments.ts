// ============================================================
// experiments.ts -- optional experiments for the Accounting Lab (Phase 5D).
//
// An experiment is only a starting position and some suggested
// transactions. It posts nothing by itself: each suggestion fills the
// ordinary transaction form, where the student can change any amount, skip
// it or do something else, and the engine accepts or refuses what is
// recorded. There is no progress, scoring or required order.
//
// Fixtures are fixed data, so every experiment behaves the same each time.
// ============================================================
import type { Report, TransactionKind } from '../accounting';
import { SIMPLE_DOCUMENT, type LabDocument } from './document';
import { kindSpec, type FormValues } from './forms';
import { fmtCents, recordChoices, suggestionsFor } from './view';

export interface ExperimentStep {
  title: string;
  /** Qualitative on purpose: the student may change the amounts. */
  notice: string;
  kind: TransactionKind;
  values: FormValues;
}

export interface Experiment {
  id: 'cashPoor' | 'depreciation' | 'borrowing' | 'prepaid' | 'dividends' | 'creditLosses' | 'revenueTiming';
  title: string;
  question: string;
  start: LabDocument;
  steps: ExperimentStep[];
}

const step = (title: string, kind: TransactionKind, values: FormValues, notice: string): ExperimentStep => ({ title, kind, values, notice });
const company = (name: string, cash: number): LabDocument => ({
  ...SIMPLE_DOCUMENT,
  name,
  opening: { balances: { cash, commonStockAndApic: cash } },
});

export const EXPERIMENTS: readonly Experiment[] = [
  {
    id: 'cashPoor',
    title: 'Profitable but cash-poor',
    question: 'Can a business make a profit and still run short of cash?',
    start: company('Cash-poor experiment', 3_000_000),
    steps: [
      step('Stock up on account', 'purchaseInventory', { cost: 20000, payment: 'account' }, 'Stock and the bill arrive together: profit and cash are unmoved.'),
      step('Make a credit sale', 'sale', { price: 35000, costOfGoods: 20000, payment: 'credit' }, 'Compare net income with the change in cash.'),
      step('Pay the supplier', 'paySupplier', { amount: 20000 }, 'Cash leaves while profit stays where it was.'),
      step('Pay running costs', 'payOperatingExpense', { amount: 5000 }, 'Both profit and cash fall by this cost.'),
      step('Collect part of the money', 'collectReceivable', { amount: 10000 }, 'Cash rises without any new profit.'),
    ],
  },
  {
    id: 'depreciation',
    title: 'The depreciation effect',
    question: 'What does wearing out equipment do to profit and to cash?',
    start: company('Depreciation experiment', 10_000_000),
    steps: [
      step('Buy equipment', 'purchaseEquipment', { cost: 36000, salvage: 6000, usefulLifeYears: 5, payment: 'cash' }, 'Cash leaves through investing, but profit is unchanged.'),
      step('Record a year of depreciation', 'depreciate', {}, 'Profit falls and no cash moves. Look at the indirect add-back.'),
    ],
  },
  {
    id: 'borrowing',
    title: 'Borrowing isn’t revenue',
    question: 'Where do borrowed money, its interest and its repayment show up?',
    start: company('Borrowing experiment', 10_000_000),
    steps: [
      step('Borrow', 'borrow', { amount: 50000, classification: 'noncurrent', annualRate: 0.08 }, 'Cash rises, revenue does not.'),
      step('Record a year of interest', 'accrueInterest', { months: 12, settlement: 'accrued' }, 'Profit falls before any cash moves.'),
      step('Pay the interest', 'payInterest', {}, 'Cash falls; profit was already charged.'),
      step('Repay part of the loan', 'repayDebt', { portion: 'noncurrent', amount: 10000 }, 'Debt and cash fall together, with no expense.'),
    ],
  },
  {
    id: 'prepaid',
    title: 'Pay now, expense later',
    question: 'When does money paid in advance become an expense?',
    start: company('Prepayment experiment', 10_000_000),
    steps: [
      step('Pay for cover in advance', 'prepayExpense', { amount: 12000, coverageMonths: 12 }, 'Cash falls and an asset appears, with no expense.'),
      step('Use three months', 'recognizePrepaid', { months: 3 }, 'Part of the asset becomes expense, with no cash.'),
      step('Use the rest', 'recognizePrepaid', {}, 'The asset runs out as the last of it is expensed.'),
    ],
  },
  {
    id: 'dividends',
    title: 'Where did the profits go?',
    question: 'What happens to retained earnings and cash when profit is paid out?',
    start: company('Dividend experiment', 10_000_000),
    steps: [
      step('Buy stock for cash', 'purchaseInventory', { cost: 20000, payment: 'cash' }, 'Cash becomes stock; profit is unchanged.'),
      step('Make a cash sale', 'sale', { price: 40000, costOfGoods: 20000, payment: 'cash' }, 'Profit appears in retained earnings.'),
      step('Declare a dividend', 'dividend', { amount: 8000, settlement: 'declared' }, 'Retained earnings fall before any cash does.'),
      step('Pay the dividend', 'payDividend', {}, 'Cash falls through financing, and profit is untouched.'),
    ],
  },
  // Phase 5E.2.
  {
    id: 'creditLosses',
    title: 'Customers who may not pay',
    question: 'Does a bad debt reduce profit when it is expected, or when the business gives up on it?',
    start: company('Credit loss experiment', 1_000_000),
    steps: [
      step('Bill customers on credit', 'sale', { price: 40000, costOfGoods: 0, payment: 'credit' }, 'Revenue and receivables rise; no cash yet.'),
      step('Estimate credit losses', 'estimateCreditLosses', { expectedLossRate: 0.05 }, 'Profit falls now, for losses expected later. No cash moves.'),
      step('Write off one customer', 'writeOffReceivable', { amount: 1500 }, 'Receivables and the allowance fall together: no new expense, no cash.'),
      step('Collect from the others', 'collectReceivable', { amount: 30000 }, 'Cash rises; profit does not.'),
      step('A written-off customer pays after all', 'recoverReceivable', { amount: 500 }, 'Recorded only when the cash arrives.'),
    ],
  },
  {
    id: 'revenueTiming',
    title: 'Cash first, revenue later',
    question: 'Is money received from a customer revenue?',
    start: company('Revenue timing experiment', 1_000_000),
    steps: [
      step('Receive a year of subscription fees', 'receiveAdvance', { amount: 12000, coverageMonths: 12 }, 'Cash rises; revenue does not. The business owes the service.'),
      step('Provide three months of service', 'recognizeDeferred', { months: 3 }, 'Revenue appears as the service is provided; no cash moves.'),
      step('Take a deposit for an order', 'receiveDeposit', { amount: 2000 }, 'A deposit before any contract exists is a liability too.'),
      step('Refund the deposit', 'refundDeposit', {}, 'Cash goes back: no revenue and no expense.'),
    ],
  },
];

/**
 * A comparison shown beside an experiment, read from the engine's report. Only the credit loss experiment has one:
 * the direct write-off method, described and never posted (decision D8). The Lab records the allowance method only.
 */
export function experimentComparison(e: Experiment, report: Report): string | null {
  if (e.id !== 'creditLosses') return null;
  const writtenOff = report.subledgers.creditLosses.writtenOff;
  const expense = report.balances.creditLossExpense;
  return `For comparison only: under the direct write-off method, which is not US GAAP (it is acceptable only when the amounts are immaterial), expense would be recorded only when a balance is written off: ${fmtCents(writtenOff, { symbol: true })} so far. The allowance method used here has recorded ${fmtCents(expense, { symbol: true })} of credit loss expense, when the losses were expected.`;
}

/**
 * Whether starting an experiment would replace work: anything other than the
 * untouched default business. Starting over such a business needs the
 * student's explicit confirmation.
 */
export function replacesBusiness(current: LabDocument): boolean {
  return JSON.stringify(current) !== JSON.stringify(SIMPLE_DOCUMENT);
}

export type StepFill = { ok: true; values: FormValues } | { ok: false; reason: string };

/**
 * The form values for a suggested step against the business as it now stands.
 * A linked step names the newest matching record, so skipping or changing
 * earlier steps cannot leave it pointing at something that is not there.
 */
export function fillStep(s: ExperimentStep, report: Report, doc: LabDocument): StepFill {
  const spec = kindSpec(s.kind);
  let values: FormValues = { ...spec.defaults, ...s.values };
  const rec = spec.fields.find((f) => f.kind === 'record');
  if (rec) {
    const choices = recordChoices(rec.record!, report, doc);
    const last = choices[choices.length - 1];
    if (!last) return { ok: false, reason: 'There is nothing yet for this step to act on. Record an earlier step first, or choose any transaction you like.' };
    // Suggested figures first (what is there to pay or repay), then anything the step states.
    values = { ...values, [rec.key]: last.id };
    values = { ...values, ...suggestionsFor(s.kind, values, report), ...s.values };
  }
  return { ok: true, values };
}
