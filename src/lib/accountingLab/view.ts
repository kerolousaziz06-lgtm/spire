// ============================================================
// view.ts -- what the Accounting Lab screen reads, derived from engine
// output only.
//
// Nothing here calculates a statement figure. Statement lines, subtotals
// and checks come from the engine's report (src/lib/accounting). This file
// only:
//   - formats integer cents for display (the display settings' number
//     format and currency symbol, never through floating point);
//   - lists every figure the engine reported under a stable key, so the
//     change a transaction made is the difference between the engine's
//     figures after it and before it (an increment, labelled as one);
//   - restates journal lines in plain words (an account went up or down);
//   - names records and describes transactions for people.
// ============================================================
import {
  account, carryingAmount, cashFlowLine, inventoryOnHand, normalDelta, prorate, replay,
  type AccountId, type AssetRecord, type Cents, type CostFlow, type Issue, type JournalEntry, type Report, type Transaction,
} from '../accounting';
import { currencySymbol, numberFormat } from '../format';
import type { ActionResult, LabDocument } from './document';
import { kindSpec, RECORD_NOUN, type FormValues, type RecordType } from './forms';

// ---- formatting --------------------------------------------------------------------------------

/** Integer cents as text: "1,234.56", "−1,234.56", or with the currency symbol and a sign. */
export function fmtCents(c: Cents, o: { symbol?: boolean; signed?: boolean } = {}): string {
  const [group, dec] = numberFormat() === 'eu' ? ['.', ','] : [',', '.'];
  const abs = Math.abs(c);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, group);
  const frac = String(abs % 100).padStart(2, '0');
  const sign = c < 0 ? '−' : o.signed && c > 0 ? '+' : '';
  return `${sign}${o.symbol ? currencySymbol() : ''}${whole}${dec}${frac}`;
}

export const fmtMoney = (c: Cents) => fmtCents(c, { symbol: true });

/** A rate in parts per million as a percentage: 80,000 -> "8%", 62,500 -> "6.25%". */
export function fmtPpm(ppm: number): string {
  const s = (ppm / 10_000).toFixed(4).replace(/\.?0+$/, '');
  return `${numberFormat() === 'eu' ? s.replace('.', ',') : s}%`;
}

export const fmtRate = (r: number) => fmtPpm(Math.round(r * 1_000_000));

// ---- every reported figure under a key ---------------------------------------------------------

export type Figures = Record<string, Cents>;

/** Each figure the statements show, read from the report, keyed for comparison. */
export function figures(r: Report): Figures {
  const f: Figures = {};
  const put = (prefix: string, lines: readonly { key: string; amount: Cents }[]) => { for (const l of lines) f[`${prefix}:${l.key}`] = l.amount; };
  const is = r.incomeStatement;
  put('is', [...is.revenue, ...is.costOfSales, ...is.operatingExpenses, ...is.otherOperating, ...is.nonOperatingExpenses, ...is.incomeTax]);
  // Phase 5E.2 figures appear only when used, so a report without them has exactly the figures it had before.
  if (is.otherOperating.length > 0) f['is=totalOtherOperating'] = is.totalOtherOperating;
  Object.assign(f, {
    'is=totalRevenue': is.totalRevenue, 'is=totalCostOfSales': is.totalCostOfSales, 'is=grossProfit': is.grossProfit,
    'is=totalOperatingExpenses': is.totalOperatingExpenses, 'is=operatingIncome': is.operatingIncome,
    'is=totalNonOperatingExpenses': is.totalNonOperatingExpenses, 'is=pretaxIncome': is.pretaxIncome,
    'is=totalIncomeTax': is.totalIncomeTax, 'is=netIncome': is.netIncome,
  });
  const bs = r.balanceSheet;
  put('bs', [...bs.assets, ...bs.liabilities, ...bs.equity]);
  Object.assign(f, {
    'bs=totalCurrentAssets': bs.totalCurrentAssets, 'bs=totalNoncurrentAssets': bs.totalNoncurrentAssets, 'bs=totalAssets': bs.totalAssets,
    'bs=totalCurrentLiabilities': bs.totalCurrentLiabilities, 'bs=totalNoncurrentLiabilities': bs.totalNoncurrentLiabilities,
    'bs=totalLiabilities': bs.totalLiabilities, 'bs=totalEquity': bs.totalEquity, 'bs=totalLiabilitiesAndEquity': bs.totalLiabilitiesAndEquity,
  });
  const cf = r.cashFlow;
  f['cf=netIncome'] = cf.operatingIndirect.netIncome;
  put('cf-adj', cf.operatingIndirect.noncashAdjustments);
  put('cf-wc', cf.operatingIndirect.workingCapital);
  f['cf=operatingIndirect'] = cf.operatingIndirect.total;
  put('cf-dir', cf.operatingDirect.lines);
  f['cf=operatingDirect'] = cf.operatingDirect.total;
  put('cf-inv', cf.investing.lines);
  f['cf=investing'] = cf.investing.total;
  put('cf-fin', cf.financing.lines);
  f['cf=financing'] = cf.financing.total;
  Object.assign(f, { 'cf=netChange': cf.netChange, 'cf=openingCash': cf.openingCash, 'cf=closingCash': cf.closingCash });
  const re = r.retainedEarnings;
  Object.assign(f, { 're=openingAsStated': re.openingAsStated, 're=openingAdjustments': re.openingAdjustments, 're=opening': re.opening, 're=netIncome': re.netIncome, 're=dividendsDeclared': re.dividendsDeclared, 're=closing': re.closing });
  if (re.treasuryReissuanceCharges !== 0) f['re=treasuryReissuanceCharges'] = re.treasuryReissuanceCharges;
  Object.assign(f, { 'div=declared': cf.dividends.declared, 'div=paidInCash': cf.dividends.paidInCash, 'div=unpaidAtEnd': cf.dividends.unpaidAtEnd });
  return f;
}

/** The change in each reported figure between two reports (after − before). */
export function changes(before: Report, after: Report): Figures {
  const a = figures(after), b = figures(before);
  const out: Figures = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out[k] = (a[k] ?? 0) - (b[k] ?? 0);
  return out;
}

// ---- plain-language effects --------------------------------------------------------------------

export interface PlainEffect {
  account: AccountId;
  name: string;
  /** Change in the account's own terms: positive = it went up. */
  change: Cents;
  note: string | null;
}

/** What an entry did to each account, as "went up" or "went down", with no debit or credit. */
export function plainEffects(entries: readonly JournalEntry[]): PlainEffect[] {
  const by = new Map<AccountId, Cents>();
  for (const e of entries) for (const l of e.lines) by.set(l.account, (by.get(l.account) ?? 0) + normalDelta(l.account, l.side, l.amount));
  const out: PlainEffect[] = [];
  for (const [id, change] of by) {
    if (change === 0) continue;
    const a = account(id);
    let note: string | null = null;
    if (id === 'allowanceForCreditLosses') note = change > 0 ? 'lowers receivables, net of the allowance' : 'raises receivables, net of the allowance';
    else if (id === 'accumulatedAmortization') note = change > 0 ? 'lowers the intangible asset’s carrying amount' : 'raises the intangible asset’s carrying amount';
    else if (id === 'accumulatedImpairment') note = change > 0 ? 'lowers the asset’s carrying amount' : 'leaves with the asset';
    else if (a.classification === 'contraRevenue') note = change > 0 ? 'lowers net revenue and profit' : 'raises net revenue and profit';
    else if (a.classification === 'contraAsset') note = change > 0 ? 'lowers the equipment’s carrying amount' : 'raises the equipment’s carrying amount';
    else if (a.classification === 'contraEquity') note = change > 0 ? 'lowers equity, not through profit' : 'raises equity, not through profit';
    else if (a.classification === 'revenue') note = change > 0 ? 'raises profit' : 'lowers profit';
    else if (a.classification === 'expense') note = change > 0 ? 'lowers profit' : 'raises profit';
    else if (id === 'retainedEarnings') note = change < 0 ? 'lowers equity directly, not through profit' : 'raises equity directly, not through profit';
    out.push({ account: id, name: a.name, change, note });
  }
  return out;
}

/** Whether any line of these entries touches cash. */
export const touchesCash = (entries: readonly JournalEntry[]) => entries.some((e) => e.lines.some((l) => l.account === 'cash'));

export function cashFlowLabel(e: JournalEntry): string[] {
  return e.lines.filter((l) => l.cashFlow).map((l) => cashFlowLine(l.cashFlow!).label);
}

// ---- records -----------------------------------------------------------------------------------

/** A readable name for every record: opening records by their name, others by the transaction that created them. */
export function recordLabels(doc: LabDocument): Map<string, string> {
  const m = new Map<string, string>();
  const o = doc.opening;
  for (const r of [...(o.assets ?? []), ...(o.loans ?? []), ...(o.prepaids ?? []), ...(o.dividends ?? []), ...(o.contracts ?? []), ...(o.deposits ?? []), ...(o.land ?? []), ...(o.intangibles ?? []), ...(o.inventoryLayers ?? [])]) m.set(r.id, `${r.id} (opening)`);
  doc.transactions.forEach((t, i) => {
    const n = `#${i + 1}`;
    switch (t.kind) {
      case 'borrow': m.set(t.id, `Loan from ${n} (${fmtMoney(t.amount)} at ${fmtRate(t.annualRate)})`); break;
      case 'purchaseEquipment': m.set(t.id, `Equipment bought in ${n} (${fmtMoney(t.cost)})`); break;
      case 'prepayExpense': m.set(t.id, `Prepayment in ${n} (${fmtMoney(t.amount)}, ${t.coverageMonths} months)`); break;
      case 'dividend': m.set(t.id, `Dividend declared in ${n} (${fmtMoney(t.amount)})`); break;
      case 'receiveAdvance': m.set(t.id, `Advance payment in ${n} (${fmtMoney(t.amount)}, ${t.coverageMonths} months)`); break;
      case 'receiveDeposit': m.set(t.id, `Deposit in ${n} (${fmtMoney(t.amount)})`); break;
      // Phase 5E.3.
      case 'sale': if (t.units !== undefined) m.set(t.id, `Sale in ${n} (${t.units} units for ${fmtMoney(t.price)}, ${t.payment === 'cash' ? 'cash' : 'on credit'})`); break;
      case 'applyDeposit': if (t.units !== undefined) m.set(t.id, `Delivery in ${n} (${t.units} units, paid by deposit)`); break;
      case 'purchaseLand': m.set(t.id, `Land bought in ${n} (${fmtMoney(t.cost)})`); break;
      case 'purchaseInventory': if (t.units !== undefined) m.set(t.id, `Bought in ${n} (${t.units} units for ${fmtMoney(t.cost)})`); break;
      case 'returnSale': m.set(t.id, `Return in ${n} (${t.units} units)`); break;
      case 'purchaseIntangible': m.set(t.id, `Intangible bought in ${n} (${fmtMoney(t.cost)}, ${t.usefulLifeYears} years)`); break;
    }
  });
  return m;
}

export const COST_FLOW_LABEL: Record<CostFlow, string> = { fifo: 'FIFO', lifo: 'LIFO', movingAverage: 'Moving average' };

/** How much of an asset's life is left, in the terms its method uses. */
function lifeLeft(a: AssetRecord): string {
  if (a.method === 'unitsOfProduction') return `${(a.scheduleUnits ?? 0) - (a.unitsTaken ?? 0)} units of expected production left`;
  return `${a.scheduleMonths - a.monthsTaken} months of life left`;
}
const METHOD_NOTE = (a: AssetRecord) => (a.method === 'decliningBalance' ? 'double-declining balance, ' : a.method === 'unitsOfProduction' ? 'units of production, ' : '');

/** An equipment loan shares its purchase's id, so it needs its own name in the loan list. */
function loanLabel(id: string, doc: LabDocument, labels: Map<string, string>): string {
  const i = doc.transactions.findIndex((t) => t.id === id);
  if (i >= 0 && doc.transactions[i].kind === 'purchaseEquipment') return `Equipment loan from #${i + 1}`;
  return labels.get(id) ?? id;
}

export interface RecordChoice { id: string; label: string; detail: string }

/** The records a linked transaction can name, with their current balances (engine figures). */
export function recordChoices(type: RecordType, r: Report, doc: LabDocument): RecordChoice[] {
  const labels = recordLabels(doc);
  const s = r.subledgers;
  switch (type) {
    case 'asset':
      // A disposed asset is gone: it cannot be depreciated or disposed of again.
      return s.assets.filter((a) => !a.disposal).map((a) => ({ id: a.id, label: labels.get(a.id) ?? a.id,
        detail: `${METHOD_NOTE(a)}cost ${fmtMoney(a.cost)}, accumulated depreciation ${fmtMoney(a.accumulatedDepreciation)}${a.accumulatedImpairment ? `, accumulated impairment ${fmtMoney(a.accumulatedImpairment)}` : ''}, ${lifeLeft(a)}, ${12 - a.periodMonths} months left this year` }));
    case 'loan':
      return s.loans.map((l) => ({ id: l.id, label: loanLabel(l.id, doc, labels),
        detail: `current ${fmtMoney(l.current)}, noncurrent ${fmtMoney(l.noncurrent)}, interest owed ${fmtMoney(l.accruedInterest)}, ${fmtPpm(l.annualRatePpm)} a year, ${12 - l.interestMonths} months of interest left this year` }));
    case 'prepaid':
      return s.prepaids.map((p) => ({ id: p.id, label: labels.get(p.id) ?? p.id,
        detail: `${fmtMoney(p.remaining)} left, ${p.scheduleMonths - p.monthsRecognized} of ${p.scheduleMonths} months left` }));
    case 'dividend':
      return s.dividends.filter((d) => d.unpaid > 0).map((d) => ({ id: d.id, label: labels.get(d.id) ?? d.id, detail: `unpaid ${fmtMoney(d.unpaid)}` }));
    case 'contract':
      return s.contracts.map((c) => ({ id: c.id, label: labels.get(c.id) ?? c.id,
        detail: `${fmtMoney(c.remaining)} of deferred revenue left, ${c.scheduleMonths - c.monthsRecognized} of ${c.scheduleMonths} months of service to provide` }));
    case 'deposit':
      return s.deposits.filter((d) => d.unapplied > 0).map((d) => ({ id: d.id, label: labels.get(d.id) ?? d.id, detail: `${fmtMoney(d.unapplied)} not yet used or refunded` }));
    case 'sale':
      return s.inventory.sales.filter((x) => x.returnedUnits < x.units).map((x) => ({ id: x.id, label: labels.get(x.id) ?? x.id,
        detail: `${x.units} units for ${fmtMoney(x.price)} (cost ${fmtMoney(x.cost)}), ${x.returnedUnits} returned so far` }));
    case 'longLived':
      return [
        ...s.assets.filter((a) => !a.disposal).map((a) => ({ id: a.id, label: labels.get(a.id) ?? a.id,
          detail: `equipment, ${METHOD_NOTE(a)}carrying amount ${fmtMoney(carryingAmount(a))}, salvage ${fmtMoney(a.salvage)}, ${lifeLeft(a)}` })),
        ...s.intangibles.map((a) => ({ id: a.id, label: labels.get(a.id) ?? a.id,
          detail: `intangible, carrying amount ${fmtMoney(carryingAmount(a))}, ${lifeLeft(a)}` })),
      ];
    case 'intangible':
      return s.intangibles.map((a) => ({ id: a.id, label: labels.get(a.id) ?? a.id,
        detail: `cost ${fmtMoney(a.cost)}, accumulated amortization ${fmtMoney(a.accumulatedDepreciation)}, ${lifeLeft(a)}, ${12 - a.periodMonths} months left this year` }));
  }
}

/** How many records of a type exist at all (choosable or not), to tell "none yet" from "none left". */
export function recordCount(type: RecordType, r: Report): number {
  const s = r.subledgers;
  switch (type) {
    case 'asset': return s.assets.length;
    case 'loan': return s.loans.length;
    case 'prepaid': return s.prepaids.length;
    case 'dividend': return s.dividends.length;
    case 'contract': return s.contracts.length;
    case 'deposit': return s.deposits.length;
    case 'sale': return s.inventory.sales.length;
    case 'longLived': return s.assets.length + s.intangibles.length;
    case 'intangible': return s.intangibles.length;
  }
}

/** Values to suggest when a record is chosen: what is there to pay, repay or use. The student can change them. */
export function suggestionsFor(kind: Transaction['kind'], values: FormValues, r: Report): FormValues {
  const s = r.subledgers;
  const loan = s.loans.find((l) => l.id === values.loanId);
  switch (kind) {
    case 'accrueInterest': return loan ? { principal: (loan.current + loan.noncurrent) / 100 } : {};
    case 'payInterest': return loan ? { amount: loan.accruedInterest / 100 } : {};
    case 'reclassifyDebt': return loan ? { amount: loan.noncurrent / 100 } : {};
    case 'repayDebt': return loan ? { amount: loan[values.portion === 'noncurrent' ? 'noncurrent' : 'current'] / 100 } : {};
    case 'payDividend': { const d = s.dividends.find((x) => x.id === values.declarationId); return d ? { amount: d.unpaid / 100 } : {}; }
    case 'depreciate': {
      const a = s.assets.find((x) => x.id === values.assetId);
      if (!a) return {};
      if (a.method === 'unitsOfProduction') return { months: 12 - a.periodMonths, units: values.units ?? null };
      return { months: Math.max(0, Math.min(12 - a.periodMonths, a.scheduleMonths - a.monthsTaken)) };
    }
    case 'recognizePrepaid': { const p = s.prepaids.find((x) => x.id === values.prepaidId); return p ? { months: p.scheduleMonths - p.monthsRecognized } : {}; }
    case 'recognizeDeferred': { const c = s.contracts.find((x) => x.id === values.contractId); return c ? { months: c.scheduleMonths - c.monthsRecognized } : {}; }
    case 'applyDeposit': case 'refundDeposit': { const d = s.deposits.find((x) => x.id === values.depositId); return d ? { amount: d.unapplied / 100 } : {}; }
    // Phase 5E.3.
    case 'returnSale': {
      const x = s.inventory.sales.find((y) => y.id === values.saleId);
      if (!x) return {};
      const left = x.units - x.returnedUnits;
      const units = typeof values.units === 'number' && values.units >= 1 && values.units <= left ? values.units : left;
      // The revenue the returned units carried (the engine's cumulative share): a cash sale is refunded that; a credit sale 0.
      const value = prorate(x.price, x.returnedUnits + units, x.units) - x.returnedRevenue;
      return { units, refund: x.payment === 'cash' ? value / 100 : 0 };
    }
    case 'changeEstimate': {
      const a = s.assets.find((x) => x.id === values.assetId) ?? s.intangibles.find((x) => x.id === values.assetId);
      if (!a) return {};
      return a.method === 'unitsOfProduction'
        ? { remainingUnits: (a.scheduleUnits ?? 0) - (a.unitsTaken ?? 0), remainingLifeMonths: null, salvage: a.salvage / 100 }
        : { remainingLifeMonths: a.scheduleMonths - a.monthsTaken, remainingUnits: null, salvage: s.intangibles.includes(a) ? null : a.salvage / 100 };
    }
    case 'amortize': { const a = s.intangibles.find((x) => x.id === values.intangibleId); return a ? { months: Math.max(0, Math.min(12 - a.periodMonths, a.scheduleMonths - a.monthsTaken)) } : {}; }
    default: return {};
  }
}

/** The balance a transaction draws on, as the engine reports it now, or null. */
export function availability(kind: Transaction['kind'], r: Report): string | null {
  const b = r.balances;
  const inv = r.subledgers.inventory;
  const onHand = inventoryOnHand(inv);
  const units = `Inventory on hand: ${onHand.units} units costing ${fmtMoney(onHand.cost)}`;
  switch (kind) {
    case 'sale': case 'applyDeposit': return inv.mode === 'units' ? units : kind === 'sale' ? `Inventory on hand: ${fmtMoney(b.inventory)}` : null;
    case 'purchaseInventory': return inv.mode === 'units' ? units : null;
    case 'writeDownInventory': return inv.mode === 'units'
      ? `${units}${onHand.units ? ` (about ${fmtMoney(Math.round(onHand.cost / onHand.units))} a unit)` : ''}`
      : 'Inventory is not tracked by units, so it cannot be written down here.';
    case 'collectReceivable': return `Customers owe: ${fmtMoney(b.accountsReceivable)} (accounts receivable)${b.allowanceForCreditLosses ? `; allowance for credit losses ${fmtMoney(b.allowanceForCreditLosses)}` : ''}`;
    case 'paySupplier': return `Owed to suppliers: ${fmtMoney(b.accountsPayable)} (accounts payable)`;
    case 'payIncomeTax': return `Income tax owed: ${fmtMoney(b.incomeTaxPayable)} (income tax payable)`;
    case 'payAccrued': return `Owed: wages ${fmtMoney(r.subledgers.accrued.wages)}, other expenses ${fmtMoney(r.subledgers.accrued.other)} (accrued liabilities)`;
    case 'estimateCreditLosses': return `Gross receivables: ${fmtMoney(b.accountsReceivable)}; allowance now ${fmtMoney(b.allowanceForCreditLosses)}`;
    case 'writeOffReceivable': return `Allowance for credit losses: ${fmtMoney(b.allowanceForCreditLosses)}; gross receivables ${fmtMoney(b.accountsReceivable)}`;
    case 'recoverReceivable': return `Written off this year and not yet recovered: ${fmtMoney(r.subledgers.creditLosses.writtenOff - r.subledgers.creditLosses.recovered)}`;
    case 'reissueTreasuryShares': return `Treasury stock held, at cost: ${fmtMoney(b.treasuryStock)}; paid-in capital from earlier treasury sales ${fmtMoney(b.paidInCapitalTreasury)}`;
    default: return null;
  }
}

// ---- descriptions ------------------------------------------------------------------------------

/** One line naming the transaction and the amounts the student entered. */
export function describe(tx: Transaction, doc: LabDocument): string {
  const labels = recordLabels(doc);
  const name = (id: string) => labels.get(id) ?? id;
  const label = kindSpec(tx.kind).label;
  switch (tx.kind) {
    case 'issueEquity': return `${label}: ${fmtMoney(tx.amount)}`;
    case 'borrow': return `${label}: ${fmtMoney(tx.amount)}, ${tx.classification}, ${fmtRate(tx.annualRate)} a year`;
    case 'repayDebt': return `${label}: ${fmtMoney(tx.amount)} of the ${tx.portion} portion of ${loanLabel(tx.loanId, doc, labels)}`;
    case 'reclassifyDebt': return `${label}: ${fmtMoney(tx.amount)} of ${loanLabel(tx.loanId, doc, labels)}`;
    case 'accrueInterest': return `${label}: ${tx.months} months on ${fmtMoney(tx.principal)} of ${loanLabel(tx.loanId, doc, labels)}, ${tx.settlement === 'paid' ? 'paid now' : 'owed'}`;
    case 'payInterest': return `${label}: ${fmtMoney(tx.amount)} on ${loanLabel(tx.loanId, doc, labels)}`;
    case 'purchaseEquipment': return `${label}: ${fmtMoney(tx.cost)}, ${tx.usefulLifeYears}-year life, salvage ${fmtMoney(tx.salvage)}, ${tx.payment === 'cash' ? 'cash' : 'with a loan'}`;
    case 'depreciate': return `${label}: ${tx.months} months${tx.units !== undefined ? `, ${tx.units} units` : ''} on ${name(tx.assetId)}`;
    case 'purchaseInventory': return `${label}: ${fmtMoney(tx.cost)}${tx.units !== undefined ? ` for ${tx.units} units` : ''}, ${tx.payment === 'cash' ? 'cash' : 'on account'}`;
    case 'paySupplier': return `${label}: ${fmtMoney(tx.amount)}`;
    case 'sale': return tx.units !== undefined
      ? `${label}: ${tx.units} units for ${fmtMoney(tx.price)}, ${tx.payment === 'cash' ? 'cash' : 'on credit'}`
      : `${label}: price ${fmtMoney(tx.price)}, cost ${fmtMoney(tx.costOfGoods)}, ${tx.payment === 'cash' ? 'cash' : 'on credit'}`;
    case 'collectReceivable': return `${label}: ${fmtMoney(tx.amount)}${tx.discount ? `, discount ${fmtMoney(tx.discount)}` : ''}${tx.allowanceRelease ? `, releasing ${fmtMoney(tx.allowanceRelease)} of allowance` : ''}`;
    case 'payOperatingExpense': return `${label}: ${fmtMoney(tx.amount)}`;
    case 'prepayExpense': return `${label}: ${fmtMoney(tx.amount)} for ${tx.coverageMonths} months`;
    case 'recognizePrepaid': return `${label}: ${tx.months} months of ${name(tx.prepaidId)}`;
    case 'dividend': return `${label}: ${fmtMoney(tx.amount)}, ${tx.settlement === 'paid' ? 'paid now' : 'to be paid later'}`;
    case 'payDividend': return `${label}: ${fmtMoney(tx.amount)} of ${name(tx.declarationId)}`;
    case 'payIncomeTax': return `${label}: ${fmtMoney(tx.amount)}`;
    case 'journal': return `${label}: ${tx.memo}`;
    case 'payWages': return `${label}: ${fmtMoney(tx.amount)}`;
    case 'accrueExpense': return `${label}: ${fmtMoney(tx.amount)} of ${tx.nature === 'wages' ? 'wages' : 'other expenses'}`;
    case 'payAccrued': return `${label}: ${fmtMoney(tx.amount)} of ${tx.nature === 'wages' ? 'wages' : 'other expenses'} owed`;
    case 'receiveAdvance': return `${label}: ${fmtMoney(tx.amount)} for ${tx.coverageMonths} months of service`;
    case 'recognizeDeferred': return `${label}: ${tx.months} months of ${name(tx.contractId)}`;
    case 'receiveDeposit': return `${label}: ${fmtMoney(tx.amount)}`;
    case 'applyDeposit': return `${label}: ${fmtMoney(tx.amount)} of ${name(tx.depositId)}, ${tx.units !== undefined ? `${tx.units} units` : `goods costing ${fmtMoney(tx.costOfGoods)}`}`;
    case 'refundDeposit': return `${label}: ${fmtMoney(tx.amount)} of ${name(tx.depositId)}`;
    case 'estimateCreditLosses': return `${label}: ${fmtRate(tx.expectedLossRate)} of gross receivables`;
    case 'writeOffReceivable': return `${label}: ${fmtMoney(tx.amount)}`;
    case 'recoverReceivable': return `${label}: ${fmtMoney(tx.amount)}${tx.allowanceRelease ? `, releasing ${fmtMoney(tx.allowanceRelease)} of allowance` : ''}`;
    case 'disposeAsset': return `${label}: ${name(tx.assetId)} for ${fmtMoney(tx.proceeds)}`;
    case 'repurchaseShares': return `${label}: ${fmtMoney(tx.amount)}`;
    case 'reissueTreasuryShares': return `${label}: shares that cost ${fmtMoney(tx.cost)}, for ${fmtMoney(tx.proceeds)}`;
    case 'returnSale': return `${label}: ${tx.units} units of ${name(tx.saleId)}, ${fmtMoney(tx.refund)} refunded`;
    case 'writeDownInventory': return `${label}: net realizable value ${fmtMoney(tx.netRealizableValuePerUnit)} a unit${tx.replacementCostPerUnit !== undefined ? `, replacement cost ${fmtMoney(tx.replacementCostPerUnit)}` : ''}`;
    case 'changeEstimate': return `${label}: ${name(tx.assetId)}${tx.remainingLifeMonths !== undefined ? `, ${tx.remainingLifeMonths} months left` : ''}${tx.remainingUnits !== undefined ? `, ${tx.remainingUnits} units left` : ''}${tx.salvage !== undefined ? `, salvage ${fmtMoney(tx.salvage)}` : ''}`;
    case 'purchaseLand': return `${label}: ${fmtMoney(tx.cost)}, ${tx.payment === 'cash' ? 'cash' : 'with a loan'}`;
    case 'purchaseIntangible': return `${label}: ${fmtMoney(tx.cost)}, ${tx.usefulLifeYears}-year life`;
    case 'amortize': return `${label}: ${tx.months} months on ${name(tx.intangibleId)}`;
    case 'testImpairment': return `${label}: ${name(tx.assetId)}, undiscounted cash flows ${fmtMoney(tx.undiscountedCashFlows)}, fair value ${fmtMoney(tx.fairValue)}`;
  }
}

// ---- messages ----------------------------------------------------------------------------------

const RULE_NOTE = 'A Lab rule: a transaction cannot use more than is there.';

/**
 * The engine's reasons, restated for a student where the rule is known.
 * The figures quoted are the engine's balances and records before the
 * transaction; anything unrecognised is shown as the engine wrote it.
 */
export function friendlyErrors(issues: readonly Issue[], tx: Transaction | null, r: Report): string[] {
  const b = r.balances;
  const s = r.subledgers;
  const t = (tx ?? {}) as Record<string, unknown>;
  const loan = s.loans.find((l) => l.id === t.loanId);
  return issues.map((i) => {
    switch (i.code) {
      case 'RECEIVABLE_OVERCOLLECTED': return `Customers owe only ${fmtMoney(b.accountsReceivable)}, so you cannot collect more than that. ${RULE_NOTE}`;
      case 'INVENTORY_OVERSOLD': return `Only ${fmtMoney(b.inventory)} of inventory is on hand, so goods costing more than that cannot be sold. ${RULE_NOTE}`;
      case 'PAYABLE_OVERPAID': return `Only ${fmtMoney(b.accountsPayable)} is owed to suppliers. Paying more would need an advance to suppliers, which the Lab does not model.`;
      case 'TAX_OVERPAID': return `Only ${fmtMoney(b.incomeTaxPayable)} of income tax is owed${r.balances.incomeTaxExpense === 0 ? ' (turn income tax on, or earn a profit, for tax to be owed)' : ''}. The Lab does not model paying tax in advance.`;
      case 'REPAYMENT_EXCEEDS_DEBT': return loan ? `The ${String(t.portion)} portion of this loan is ${fmtMoney(loan[t.portion === 'noncurrent' ? 'noncurrent' : 'current'])}; you cannot repay more than that.` : i.message;
      case 'RECLASSIFICATION_EXCEEDS_DEBT': return loan ? `Only ${fmtMoney(loan.noncurrent)} of this loan is noncurrent.` : i.message;
      case 'INTEREST_PAYMENT_EXCEEDS_ACCRUED': return loan ? `Interest owed on this loan is ${fmtMoney(loan.accruedInterest)}. Record interest first, or pay less.` : i.message;
      case 'INTEREST_PRINCIPAL_EXCEEDS_LOAN': return loan ? `The interest-bearing principal cannot be more than ${fmtMoney(loan.peakPrincipal)}, the most this loan has owed this year.` : i.message;
      case 'INTEREST_PERIOD_EXCEEDED': return loan ? `This loan already has ${loan.interestMonths} months of interest this year; the Lab covers one year, so at most ${12 - loan.interestMonths} more.` : i.message;
      case 'DIVIDEND_PAYMENT_EXCEEDS_UNPAID': { const d = s.dividends.find((x) => x.id === t.declarationId); return d ? `Only ${fmtMoney(d.unpaid)} of this dividend is unpaid.` : i.message; }
      case 'DEPRECIATION_EXCEEDS_DEPRECIABLE_COST': { const a = s.assets.find((x) => x.id === t.assetId); return a ? `This equipment has ${lifeLeft(a)}; depreciating more would go below its expected value at the end of its life.` : i.message; }
      case 'DEPRECIATION_PERIOD_EXCEEDED': { const a = s.assets.find((x) => x.id === t.assetId); return a ? `This equipment already has ${a.periodMonths} months of depreciation this year; the Lab covers one year, so at most ${12 - a.periodMonths} more.` : i.message; }
      case 'PREPAID_RECOGNITION_EXCEEDS_REMAINING': { const p = s.prepaids.find((x) => x.id === t.prepaidId); return p ? `This prepayment has ${p.scheduleMonths - p.monthsRecognized} months (${fmtMoney(p.remaining)}) left to use.` : i.message; }
      case 'SALVAGE_EXCEEDS_COST': return 'The expected value at the end of its life cannot be more than the cost.';
      case 'UNKNOWN_RECORD': return `That ${tx && kindSpec(tx.kind).needs ? RECORD_NOUN[kindSpec(tx.kind).needs as RecordType] : 'record'} no longer exists here.`;
      case 'RAW_ACCOUNT_NOT_ALLOWED': return `${i.message}. Manual entries are limited to accounts without detailed records, so records and the ledger cannot disagree.`;
      case 'CASH_FLOW_COUNTERPART': return `${i.message}. A cash line must be matched by the account that explains it, so no cash flow appears from nowhere.`;
      case 'ACCRUAL_OVERPAID': { const n = t.nature === 'other' ? 'other' : 'wages'; return `Only ${fmtMoney(s.accrued[n])} of ${n === 'wages' ? 'wages' : 'other expenses'} is recorded as owed. Record what is owed first, or use “Pay wages” for wages paid as they are earned. ${RULE_NOTE}`; }
      case 'DEFERRAL_EXCEEDS_REMAINING': { const c = s.contracts.find((x) => x.id === t.contractId); return c ? `This advance payment has ${c.scheduleMonths - c.monthsRecognized} months (${fmtMoney(c.remaining)}) of service left to provide.` : i.message; }
      case 'DEPOSIT_EXCEEDS_UNAPPLIED': { const d = s.deposits.find((x) => x.id === t.depositId); return d ? `Only ${fmtMoney(d.unapplied)} of this deposit is unused. ${RULE_NOTE}` : i.message; }
      case 'WRITE_OFF_EXCEEDS_RECEIVABLE': return `Customers owe only ${fmtMoney(b.accountsReceivable)}, so no more than that can be written off.`;
      case 'WRITE_OFF_EXCEEDS_ALLOWANCE': return `The allowance for credit losses is ${fmtMoney(b.allowanceForCreditLosses)}. A write-off uses the allowance, so estimate credit losses first (a Lab rule: in practice the allowance can briefly go below zero until it is re-estimated).`;
      case 'RECOVERY_EXCEEDS_WRITTEN_OFF': return `Only ${fmtMoney(s.creditLosses.writtenOff - s.creditLosses.recovered)} written off this year has not been recovered. The Lab covers one year, so earlier write-offs are not tracked.`;
      case 'ALLOWANCE_EXCEEDS_RECEIVABLES': return `${i.message} ${'The Lab keeps the allowance between zero and gross receivables and never adjusts it for you.'}`;
      case 'ALLOWANCE_RELEASE_EXCEEDS_ALLOWANCE': return `The allowance is ${fmtMoney(b.allowanceForCreditLosses)}; you cannot release more than that.`;
      case 'ASSET_DISPOSED': return 'This equipment has already been sold or scrapped.';
      case 'TREASURY_REISSUE_EXCEEDS_HELD': return `Treasury stock held is ${fmtMoney(b.treasuryStock)} at cost; you cannot reissue shares that cost more than that.`;
      case 'TREASURY_COST_REQUIRED': return 'Enter what the company paid for the shares being reissued.';
      // Phase 5E.3: the engine's own wording already names the figures; a sentence of context is added where it helps.
      case 'INVENTORY_UNITS_EXCEEDED': return `${i.message}. ${RULE_NOTE}`;
      case 'INVENTORY_MODE_MIXED': return `${i.message}. Mixing the two would leave inventory the layers cannot account for.`;
      case 'RETURN_EXCEEDS_SOLD': return `${i.message}. A return cannot bring back more than was sold.`;
      case 'LAND_NOT_DEPRECIATED': return 'Land is not depreciated: its useful life is not limited.';
      default: return i.message;
    }
  });
}

/**
 * Why an action was refused, in words. `focus` is the transaction the
 * student acted on (the one added or edited), or null for a delete, move,
 * settings or opening change. When the refusal is caused by a different,
 * later transaction, that transaction is named. The figures quoted come
 * from the engine's replay of the refused document up to the failing step.
 */
export function refusalMessages(res: Extract<ActionResult, { ok: false }>, focus: number | null): string[] {
  const cand = res.candidate;
  if (res.failedAt === null) return res.errors.map((e) => e.message);
  const tx = cand.transactions[res.failedAt];
  const prefix = replay({ opening: cand.opening, settings: cand.settings, transactions: cand.transactions.slice(0, res.failedAt) });
  const msgs = prefix.ok ? friendlyErrors(res.errors, tx ?? null, prefix.final.report) : res.errors.map((e) => e.message);
  if (res.failedAt === focus || !tx) return msgs;
  return msgs.map((m) => `#${res.failedAt! + 1} (${describe(tx, cand)}) would no longer be accepted: ${m}`);
}

// ---- policies shown beside the statements --------------------------------------------------------

/** The simplified sandbox policies (ACCOUNTING_LAB_SPEC §11.3, §11.6, §11.7), stated as such. */
export const SANDBOX_POLICIES: readonly { title: string; text: string }[] = [
  { title: 'One year, no dates', text: 'Everything happens within one reporting year. Time is a number of months: at most 12 months of depreciation per piece of equipment and 12 months of interest per loan, and prepaid expenses cover 1 to 12 months.' },
  { title: 'Interest-bearing principal', text: 'Interest is principal × annual rate × months ÷ 12, on the principal you state. The Lab assumes that principal was owed for every month entered. After a repayment, enter the lower principal for later months: the Lab only checks that the principal is not above the most the loan owed this year, not what was owed month by month.' },
  { title: 'Income tax', text: 'Off by default; 25% when turned on, and editable. Tax is the year-to-date accrual: max(0, pre-tax income) × rate, recalculated after every transaction. No benefit on a loss. If a later loss brings the year’s tax below tax already paid, the excess is shown as an income tax receivable, assumed recoverable. No refund has been received and no cash moves.' },
  { title: 'Available balances', text: 'A transaction cannot collect, sell, pay, repay, depreciate or use more than is there. Real companies can hold customer credits or pay suppliers in advance; the Lab does not model those, so it refuses instead.' },
  { title: 'Negative cash', text: 'Allowed, with a warning. A real overdraft is a liability; here it stays as negative cash, bears no interest, and nothing stops further spending.' },
  { title: 'Revenue paid in advance', text: 'A payment for future service is deferred revenue, a contract liability, and becomes revenue as the service is provided. The one arrangement modelled transfers service evenly over 1 to 12 months, so revenue is recognised month by month; other contracts may recognise revenue differently. A deposit received before any contract exists is a customer deposit, a liability, until it is applied to a sale or refunded.' },
  { title: 'Credit losses', text: 'The allowance method, simplified: one expected loss rate, chosen by you, applied to gross receivables. A write-off uses the allowance and cannot exceed it; a recovery is recorded when the cash arrives and only for amounts written off this year. The allowance stays between zero and gross receivables: when a collection or recovery would break that, the form asks for an explicit release, recorded as its own entry. The direct write-off method is shown only for comparison in the experiment; it is not US GAAP.' },
  { title: 'Disposals and treasury stock', text: 'Selling or scrapping equipment removes its cost and accumulated depreciation; the gain or loss is shown in operating income, apart from revenue, and the proceeds are investing cash. Treasury stock uses the cost method with one class of shares and no share counts: a reissue above cost adds paid-in capital from treasury stock; below cost, the shortfall uses that paid-in capital first, then retained earnings.' },
  // Phase 5E.3 policies.
  { title: 'Inventory', text: 'One kind of goods. A business either types the cost of each sale (stated cost), or tracks units in cost layers; the first purchase or sale decides, and the two are never mixed. With units, the cost of each sale comes from the layers by the cost flow policy: FIFO, LIFO or moving average, one policy for the whole year. Changing it re-measures every sale of the year; what was bought and sold does not change. LIFO is permitted under US GAAP but not under IFRS (IAS 2), and a US company using LIFO for tax must also use it in its financial statements (the LIFO conformity rule).' },
  { title: 'Write-downs', text: 'Under FIFO and moving average, inventory is measured at the lower of cost and net realizable value. Under LIFO it is the lower of cost or market, where market is replacement cost kept between net realizable value less a normal profit and net realizable value (ASC 330). The goods are tested as one item and the loss goes to cost of goods sold. A write-down is never reversed: the Lab has no interim periods. Inventory held at a stated cost cannot be written down here.' },
  { title: 'Returns and discounts', text: 'A return reverses the revenue the returned units carried and brings them back into inventory at the cost they left at, as a new layer (under moving average, into the pool). Simplified: real companies estimate returns when they sell, recording a refund liability and an asset for goods expected back (ASC 606); the Lab records a return only when it happens. A cash sale is refunded in cash; for a credit sale you say how much is refunded, and the rest comes off receivables, which are not tracked customer by customer. A prompt-payment discount is recorded when taken, not estimated in advance.' },
  { title: 'Depreciation and amortization', text: 'Each piece of equipment keeps the method chosen when it was bought: straight line, double-declining balance (switching to straight line when that gives more, never below salvage) or units of production. Equipment in the opening position is straight line. A change of useful life or salvage applies from then on, from the carrying amount (a change in estimate, ASC 250); depreciation already recorded is never changed, and the method itself cannot be changed. Land is never depreciated. Intangibles are purchased, finite-lived rights amortized evenly with no residual value; intangibles with an indefinite life, goodwill and internally developed intangibles are not modelled.' },
  { title: 'Impairment', text: 'Simplified ASC 360 for equipment and intangibles held and used. The test compares the carrying amount with the undiscounted future cash flows you enter; only if they fall short is a loss recognized, equal to carrying amount less fair value. The Lab tests one asset on its own: in practice assets are usually tested in groups, the lowest level with identifiable cash flows. The reduced carrying amount becomes the new basis, depreciated over the remaining life; an impairment is never reversed. Land is not tested.' },
  { title: 'What is not modelled', text: 'Deferred tax, loss carry-forwards, tax refunds, aging pools for credit losses, billing in advance on credit, retiring shares, several kinds of goods, purchase returns and discounts, interim periods, impairment of land or of assets held for sale, disposals of land and intangibles, and IFRS classification. Cash flows follow US GAAP: interest paid is operating, dividends paid are financing.' },
];
// 5E.3: "What is not modelled" was: 'Deferred tax, loss carry-forwards, tax refunds, impairments, accelerated depreciation, inventory
// costing methods (you enter the cost of each sale), aging pools for credit losses, billing in advance on credit, retiring shares, and IFRS classification. …'

export const INTEREST_BASIS_NOTE = SANDBOX_POLICIES[1].text;
