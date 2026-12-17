// ============================================================
// learn/accounting.ts -- contextual explanations for the Accounting Lab
// (Phase 5D).
//
// Same rules as explain.ts: deterministic text from what the engine already
// produced. Every figure is a line of the engine's report, or the change in
// one between the report after a step and the report before it
// (accountingLab/view.changes). Nothing here posts, replays or totals, so a
// number in an explanation cannot disagree with the statements beside it.
//
// Two rules of wording: a noncash entry is never described as bringing in
// cash, and financial distress (negative cash, a loss) is kept apart from
// an accounting inconsistency (a failed check).
// ============================================================
import { account, type JournalEntry, type Report, type Transaction, type TransactionKind } from '../accounting';
import { fmtCents, type Figures } from '../accountingLab/view';
import type { ContextualExplanation, ExplanationKind, ExplanationPart } from './types';
import { CONCEPTS } from './concepts';

export type LabConceptId = Extract<keyof typeof CONCEPTS, `lab${string}`>;

/** Every Lab idea, in the order the Concepts tab lists them. */
export const LAB_CONCEPTS: readonly LabConceptId[] = [
  'labDoubleEntry', 'labAccrual', 'labRecognition', 'labWorkingCapital', 'labCapex', 'labDebt',
  'labPrepaid', 'labEquity', 'labIncomeTax', 'labCashMethods',
  // Phase 5E.2.
  'labDeferredRevenue', 'labCreditLosses', 'labDisposals', 'labTreasury',
  // Phase 5E.3.
  'labInventoryCosting', 'labReturns', 'labDepreciationMethods', 'labImpairment',
  'labReconciliation',
];

const KIND_CONCEPT: Record<TransactionKind, LabConceptId> = {
  issueEquity: 'labEquity', borrow: 'labDebt', repayDebt: 'labDebt', reclassifyDebt: 'labDebt',
  accrueInterest: 'labDebt', payInterest: 'labDebt', purchaseEquipment: 'labCapex', depreciate: 'labCapex',
  purchaseInventory: 'labWorkingCapital', paySupplier: 'labWorkingCapital', sale: 'labRecognition',
  collectReceivable: 'labWorkingCapital', payOperatingExpense: 'labRecognition', prepayExpense: 'labPrepaid',
  recognizePrepaid: 'labPrepaid', dividend: 'labEquity', payDividend: 'labEquity', payIncomeTax: 'labIncomeTax',
  journal: 'labDoubleEntry',
  accrueExpense: 'labAccrual', payAccrued: 'labAccrual', payWages: 'labRecognition',
  receiveAdvance: 'labDeferredRevenue', recognizeDeferred: 'labDeferredRevenue', receiveDeposit: 'labDeferredRevenue',
  applyDeposit: 'labDeferredRevenue', refundDeposit: 'labDeferredRevenue',
  estimateCreditLosses: 'labCreditLosses', writeOffReceivable: 'labCreditLosses', recoverReceivable: 'labCreditLosses',
  disposeAsset: 'labDisposals', repurchaseShares: 'labTreasury', reissueTreasuryShares: 'labTreasury',
  returnSale: 'labReturns', writeDownInventory: 'labInventoryCosting', changeEstimate: 'labDepreciationMethods',
  purchaseLand: 'labDepreciationMethods', purchaseIntangible: 'labDepreciationMethods', amortize: 'labDepreciationMethods',
  testImpairment: 'labImpairment',
};

export const conceptFor = (kind: TransactionKind): LabConceptId => KIND_CONCEPT[kind];

const part = (kind: ExplanationKind, text: string): ExplanationPart => ({ kind, text });
const money = (c: number) => fmtCents(c, { symbol: true });
const signed = (c: number) => fmtCents(c, { symbol: true, signed: true });
const move = (c: number) => `${c > 0 ? 'up' : 'down'} ${money(Math.abs(c))}`;

const INCOME_LINES: [string, string][] = [
  ['is:revenue', 'revenue'], ['is:costOfGoodsSold', 'cost of goods sold'], ['is:depreciationExpense', 'depreciation expense'],
  ['is:operatingExpense', 'operating expense'], ['is:interestExpense', 'interest expense'], ['is:incomeTaxExpense', 'income tax expense'],
  ['is:wagesExpense', 'wages'], ['is:creditLossExpense', 'credit loss expense'], ['is:gainLossOnDisposal', 'gain (loss) on disposal'],
  ['is:salesReturnsAndDiscounts', 'sales returns and discounts'], ['is:amortizationExpense', 'amortization expense'], ['is:impairmentLoss', 'impairment loss'],
];

/** The change in each noncash add-back and working-capital line of the indirect view. */
function bridge(delta: Figures): string[] {
  return Object.keys(delta)
    .filter((k) => (k.startsWith('cf-adj:') || k.startsWith('cf-wc:')) && delta[k] !== 0)
    .map((k) => {
      const id = k.slice(k.indexOf(':') + 1);
      const name = id === 'accumulatedDepreciation' ? 'depreciation added back' : id === 'accumulatedAmortization' ? 'amortization added back'
        : id === 'accumulatedImpairment' ? 'impairment loss added back' : account(id as Parameters<typeof account>[0]).name.toLowerCase();
      return `${name} ${signed(delta[k])}`;
    });
}

/** Why the relationship matters, per kind (and option), in words only. */
function why(tx: Transaction): string {
  switch (tx.kind) {
    case 'issueEquity': return 'Money from shareholders is equity, not revenue, so it raises cash without any profit.';
    case 'borrow': return 'Borrowed money is owed back, so it is a liability and never revenue: cash rises while profit does not.';
    case 'repayDebt': return 'Repaying principal returns borrowed money. It reduces what is owed and is not an expense.';
    case 'reclassifyDebt': return 'Moving principal to current changes only when it falls due, which matters for judging near-term obligations. Nothing is paid.';
    case 'accrueInterest': return tx.settlement === 'paid'
      ? 'Interest is the cost of borrowing, so it is an expense when it arises, whether or not the principal moves.'
      : 'Interest is an expense when it arises, even before it is paid; the unpaid amount is a liability.';
    case 'payInterest': return 'The expense was recorded earlier, so paying it lowers cash and the liability without touching profit again.';
    case 'purchaseEquipment': return tx.payment === 'credit'
      ? 'A long-lived asset is capitalised rather than expensed. Buying it with a loan moves no cash now, so it is listed as a noncash activity.'
      : 'A long-lived asset is capitalised rather than expensed: the cash outflow is investing, and profit is charged later through depreciation.';
    case 'depreciate': return 'Depreciation spreads a past purchase across the periods that use it. It lowers profit and the asset’s book value, and it moves no cash.';
    case 'purchaseInventory': return tx.payment === 'cash'
      ? 'Goods not yet delivered to a customer are an asset, so profit does not change when they arrive, only when they are sold.'
      : 'The goods are an asset and the unpaid bill is a liability. Profit changes only when the goods are delivered to a customer.';
    case 'paySupplier': return 'Paying what is owed lowers cash and the liability together. The cost was already held in inventory or expensed.';
    case 'sale': return tx.payment === 'credit'
      ? 'Revenue counts when the goods are delivered, not when cash arrives, so profit can rise before any money comes in.'
      : 'Revenue and the cost of the goods are recorded together, so profit shows the margin on this sale, not the cash received.';
    case 'collectReceivable': return 'The revenue was recorded at the sale, so collecting turns a receivable into cash without new profit.';
    case 'payOperatingExpense': return 'A cost used in this period lowers profit in this period.';
    case 'prepayExpense': return 'Cash leaves now, but the benefit is still to come, so it is an asset rather than an expense.';
    case 'recognizePrepaid': return 'Using a month turns part of the asset into expense, with no further cash.';
    case 'dividend': return tx.settlement === 'paid'
      ? 'A dividend is a return of profit to owners, taken from retained earnings, not an expense.'
      : 'Declaring a dividend creates an obligation and lowers retained earnings. Cash moves only when it is paid, and it is not an expense.';
    case 'payDividend': return 'The dividend was recorded when declared, so paying it lowers cash and the liability only. It is financing cash flow.';
    case 'payIncomeTax': return 'The tax was recorded as expense when the profit arose, so paying it lowers cash and the liability, not profit.';
    case 'journal': return 'A manual entry must still keep the books balanced: every debit has an equal credit.';
    case 'payWages': return 'Wages for work done this period are an expense of this period; paid at once, the expense and the cash move together.';
    case 'accrueExpense': return 'An expense belongs to the period that used the work or service, so it is recorded now and owed until paid.';
    case 'payAccrued': return 'The expense was recorded when it was incurred, so paying it lowers cash and the liability without touching profit again.';
    case 'receiveAdvance': return 'Cash received for service not yet provided is owed to the customer as service, so it is a liability until the service is provided.';
    case 'recognizeDeferred': return 'Revenue is recognised as the promised service is provided; here service is provided evenly, so each month earns its share. No cash moves now.';
    case 'receiveDeposit': return 'With no contract yet, the business may have to give the money back, so a deposit is a liability and not revenue.';
    case 'applyDeposit': return 'Delivering the goods earns the revenue; the deposit received earlier pays for them, so no cash moves now.';
    case 'refundDeposit': return 'Returning a deposit settles the liability. It was never revenue, so it is not an expense either.';
    case 'estimateCreditLosses': return 'Expected credit losses are recognised before any customer defaults, through the allowance. A lower estimate reverses expense recorded earlier.';
    case 'writeOffReceivable': return 'The loss was expected and expensed through the allowance, so writing off a balance changes neither profit nor cash, and net receivables stay the same.';
    case 'recoverReceivable': return 'A recovery is recorded only when the customer actually pays: the receivable is reinstated, then collected in cash.';
    case 'disposeAsset': return 'A gain or loss on a sale compares the price with the carrying amount. The cash belongs to investing, so operating cash flow removes the gain or adds back the loss.';
    case 'repurchaseShares': return 'Buying back shares returns cash to shareholders. It reduces equity and is financing cash flow; it is neither an asset nor an expense.';
    case 'reissueTreasuryShares': return 'Transactions with the company’s own shareholders never create income: any difference from cost stays in equity.';
    case 'returnSale': return 'A return undoes part of a sale: the revenue the goods carried is reversed and the goods come back at the cost they left at, so no inventory is created or lost.';
    case 'writeDownInventory': return 'Inventory is not carried above what it can bring in. The loss is recognized now, in cost of goods sold, and is not reversed if values recover.';
    case 'changeEstimate': return 'A better estimate changes the future, not the past: depreciation already recorded stays as it was.';
    case 'purchaseLand': return 'Land is capitalised and kept at cost: it is not used up, so it is never depreciated.';
    case 'purchaseIntangible': return 'A purchased right with a limited life is an asset, charged to profit over that life through amortization.';
    case 'amortize': return 'Amortization does for an intangible what depreciation does for equipment: it spreads a past purchase over the periods that use it, with no cash.';
    case 'testImpairment': return 'An asset is written down only when the cash it is expected to bring in no longer covers its carrying amount; then the loss is measured against fair value. No cash moves.';
  }
}

/** Phase 5E.3: transactions that can be accepted without a journal entry, explained as such (not as an error). */
function noEntryExplanation(tx: Transaction): ContextualExplanation | null {
  const none = part('result', 'No journal entry was recorded, so no statement line changed. No cash moved.');
  if (tx.kind === 'changeEstimate') return { status: 'explained', parts: [none,
    part('driver', 'The asset’s record now carries the new estimate: later depreciation or amortization spreads the carrying amount, less salvage, over the new remaining life or units.'),
    part('matters', why(tx)),
  ] };
  if (tx.kind === 'testImpairment') return { status: 'explained', parts: [none,
    part('driver', 'The test found no impairment: the undiscounted future cash flows cover the carrying amount (or fair value is not below it). This is a result of the test, not an error, and it is kept in the asset’s record.'),
    part('matters', why(tx)),
  ] };
  if (tx.kind === 'writeDownInventory') return { status: 'explained', parts: [none,
    part('driver', 'No write-down was needed: the goods on hand are not worth less than they cost by the measure the policy uses.'),
    part('matters', why(tx)),
  ] };
  return null;
}

export function explainTransaction(tx: Transaction, delta: Figures, entries: readonly JournalEntry[], after: Report): ContextualExplanation {
  if (entries.length === 0) return noEntryExplanation(tx) ?? { status: 'withheld', parts: [part('state', 'This transaction’s amount is zero, so no journal entry was recorded and nothing changed.')] };
  const parts: ExplanationPart[] = [];
  const ni = delta['is=netIncome'] ?? 0;
  const cash = delta['bs:cash'] ?? 0;
  const assets = delta['bs=totalAssets'] ?? 0;
  const liab = delta['bs=totalLiabilities'] ?? 0;
  const equity = delta['bs=totalEquity'] ?? 0;
  parts.push(part('result', `Total assets ${assets ? move(assets) : 'unchanged'}, liabilities ${liab ? move(liab) : 'unchanged'}, equity ${equity ? move(equity) : 'unchanged'}. ${cash ? `Cash ${move(cash)}.` : 'No cash moved.'}`));

  const lines = INCOME_LINES.filter(([k]) => (delta[k] ?? 0) !== 0).map(([k, n]) => `${n} ${signed(delta[k])}`);
  parts.push(part('driver', ni !== 0 ? `Net income ${move(ni)}, from ${lines.join(', ')}.`
    : lines.length ? `Net income is unchanged: ${lines.join(', ')} offset each other.` : 'No income statement line changed, so net income is unchanged.'));

  const flows = entries.flatMap((e) => e.lines.filter((l) => l.cashFlow).map((l) => l.cashFlow!));
  const br = bridge(delta);
  if (flows.length) parts.push(part('driver', `Cash on the cash flow statement: ${cash ? signed(cash) : 'no net change'}.`));
  if (br.length) parts.push(part('driver', `The indirect view reconciles net income to cash from operations through: ${br.join(', ')}.`));
  if ((delta['cf-adj:accumulatedDepreciation'] ?? 0) > 0) {
    parts.push(part('assumption', 'Adding depreciation back does not bring in cash: it reverses an expense that used none this period.'));
  }
  if (tx.kind !== 'payIncomeTax' && (delta['is:incomeTaxExpense'] ?? 0) !== 0) {
    parts.push(part('assumption', `Income tax expense ${signed(delta['is:incomeTaxExpense'])} is an accounting charge recalculated for the year: cash for tax moves only when tax is paid.`));
  }
  parts.push(part('matters', why(tx)));
  parts.push(...healthParts(after));
  return { status: 'explained', parts };
}

/** Distress (a fact about the business) kept apart from inconsistency (a fault in the books). */
function healthParts(r: Report): ExplanationPart[] {
  const failing = r.invariants.filter((i) => !i.ok).length;
  const cash = r.balanceSheet.assets.find((l) => l.key === 'cash')?.amount ?? 0;
  const signs: string[] = [];
  if (cash < 0) signs.push(`cash is ${money(cash)}`);
  if (r.balanceSheet.totalEquity < 0) signs.push(`equity is ${money(r.balanceSheet.totalEquity)}`);
  if (r.incomeStatement.netIncome < 0) signs.push(`the year shows a loss of ${money(-r.incomeStatement.netIncome)}`);
  if (failing) return [part('assumption', `${failing} of ${r.invariants.length} accounting checks fail: that is an inconsistency in the books, whatever the business is doing.`)];
  if (!signs.length) return [];
  return [part('assumption', `Financial distress is not an accounting error: ${signs.join(' and ')}, and all ${r.invariants.length} checks still hold.`)];
}

export function explainOpening(r: Report): ContextualExplanation {
  const b = r.balanceSheet;
  return { status: 'explained', parts: [
    part('result', `Assets ${money(b.totalAssets)} = liabilities ${money(b.totalLiabilities)} + equity ${money(b.totalEquity)}.`),
    part('matters', 'Each later transaction moves at least two lines so this stays equal; profit reaches equity through retained earnings.'),
    ...healthParts(r),
  ] };
}

export function explainCashMethods(r: Report): ContextualExplanation {
  const c = r.cashFlow;
  return { status: 'explained', parts: [
    part('result', `Cash from operations is ${money(c.operatingIndirect.total)} by the indirect view and ${money(c.operatingDirect.total)} by the direct view.`),
    part('driver', `The indirect view starts from net income of ${money(c.operatingIndirect.netIncome)} and adjusts for noncash items and working-capital changes.`),
    part('matters', 'Matching totals show the two views describe the same cash, one by receipts and payments and the other by reconciling profit.'),
  ] };
}

export function explainReconciliation(r: Report): ContextualExplanation {
  const failing = r.invariants.filter((i) => !i.ok).length;
  const health = healthParts(r);
  return { status: 'explained', parts: [
    part('result', failing ? `${failing} of ${r.invariants.length} checks fail.` : `All ${r.invariants.length} checks hold.`),
    ...(health.length ? health : [part('interpretation', 'Nothing here can indicate distress so far: cash and equity are not negative and there is no loss.')]),
  ] };
}
