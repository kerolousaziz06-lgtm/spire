// ============================================================
// tier1-fingerprint.ts -- a regression fingerprint of the Phase 5E.2
// engine (Phase 5E.3, ACCOUNTING_LAB_SPEC §16).
//
// A seeded corpus of sequences using only the 33 schema 2 transaction
// kinds (stated-cost inventory, straight-line equipment), from a plain and
// a Tier 1 opening position, with and without tax. Every step's status,
// rejection codes and report are hashed after projecting the report onto
// its Phase 5E.2 shape: the fields Phase 5E.3 added are removed, and
// nothing else is touched. The file uses only API that existed at 5E.2,
// so the same file run against commit 14d8039 produced the pinned digest.
// ============================================================
import { createHash } from 'node:crypto';
import { createLedger, postTransaction, DEFAULT_OPENING, type OpeningPosition, type Transaction } from '../../src/lib/accounting';
import { mulberry32 } from '../../src/lib/montecarlo';

/** Accounts, invariants and records added in Phase 5E.3. */
const NEW_ACCOUNTS = ['land', 'intangibleAssets', 'accumulatedAmortization', 'accumulatedImpairment', 'salesReturnsAndDiscounts', 'amortizationExpense', 'impairmentLoss'];
const NEW_INVARIANTS = ['inventory-conservation', 'long-lived-asset-bounds', 'addback-neutrality'];

/** A report projected onto its Phase 5E.2 shape (a no-op on a 5E.2 report). */
export function tier1Projection(report: unknown): unknown {
  const r = JSON.parse(JSON.stringify(report));
  for (const k of NEW_ACCOUNTS) delete r.balances[k];
  r.invariants = r.invariants.filter((i: { id: string }) => !NEW_INVARIANTS.includes(i.id));
  r.trialBalance.rows = r.trialBalance.rows.filter((x: { account: string }) => !NEW_ACCOUNTS.includes(x.account));
  delete r.subledgers.inventory;
  delete r.subledgers.land;
  delete r.subledgers.intangibles;
  // The one deliberate change to a Phase 5E.2 figure's wording: the refund line now also carries refunds for sales
  // returns, so its label is "Cash refunded to customers" (5E.2: "Deposits refunded to customers"). Amounts unchanged.
  for (const l of r.cashFlow.operatingDirect.lines) if (l.key === 'refundsToCustomers') l.label = 'Deposits refunded to customers';
  return r;
}

const usd = (d: number) => d * 100;
const OPEN1: OpeningPosition = {
  balances: {
    cash: usd(80000), accountsReceivable: usd(20000), allowanceForCreditLosses: usd(1000), inventory: usd(15000),
    propertyPlantEquipment: usd(40000), accumulatedDepreciation: usd(10000),
    accruedLiabilities: usd(3000), deferredRevenue: usd(6000), customerDeposits: usd(2500), accountsPayable: usd(4000),
    commonStockAndApic: usd(120000), paidInCapitalTreasury: usd(1500), treasuryStock: usd(8000), retainedEarnings: usd(15000),
  },
  assets: [{ id: 'qa1', cost: usd(40000), accumulatedDepreciation: usd(10000), salvage: usd(4000), remainingLifeMonths: 36 }],
  contracts: [{ id: 'qc1', remaining: usd(6000), remainingMonths: 6 }],
  deposits: [{ id: 'qd1', unapplied: usd(2500) }],
  accrued: { wages: usd(2000), other: usd(1000) },
};

/** sha256 over the corpus, and how many steps were accepted (so a vacuous corpus is visible). */
export function tier1Fingerprint(sequences = 120, length = 30): { digest: string; accepted: number; rejected: number } {
  const rand = mulberry32(5302);
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const amt = () => (rand() < 0.08 ? 0 : int(1, usd(30000)));
  const hh = createHash('sha256');
  let accepted = 0, rejected = 0;
  for (let s = 0; s < sequences; s++) {
    const rich = s % 2 === 0;
    const settings = { incomeTax: { enabled: s % 3 !== 0, rate: pick([0.21, 0.25, 0.333333]) } };
    const c = createLedger(rich ? OPEN1 : DEFAULT_OPENING, settings);
    if (!c.ok) throw new Error('tier1Fingerprint: opening refused');
    let state = c.state;
    const ids: Record<string, string[]> = { asset: rich ? ['qa1'] : [], loan: [], prepaid: [], dividend: [], contract: rich ? ['qc1'] : [], deposit: rich ? ['qd1'] : [] };
    const of = (k: string) => (ids[k].length && rand() > 0.05 ? pick(ids[k]) : 'nope');
    for (let k = 0; k < length; k++) {
      const id = `f${s}k${k}`;
      const b = state.report.balances;
      const tx: Transaction = (() => {
        switch (int(0, 31)) {
          case 0: return { id, kind: 'issueEquity', amount: amt() };
          case 1: return { id, kind: 'borrow', amount: amt(), classification: pick(['current', 'noncurrent'] as const), annualRate: pick([0, 0.05, 0.08]) };
          case 2: return { id, kind: 'repayDebt', loanId: of('loan'), portion: pick(['current', 'noncurrent'] as const), amount: amt() };
          case 3: return { id, kind: 'reclassifyDebt', loanId: of('loan'), amount: amt() };
          case 4: return { id, kind: 'accrueInterest', loanId: of('loan'), principal: amt(), months: int(0, 12), settlement: pick(['accrued', 'paid'] as const) };
          case 5: return { id, kind: 'payInterest', loanId: of('loan'), amount: int(0, usd(500)) };
          case 6: { const cost = amt(); return rand() < 0.3
            ? { id, kind: 'purchaseEquipment', cost, salvage: Math.floor(cost * 0.1), usefulLifeYears: int(1, 8), payment: 'credit', loan: { classification: 'noncurrent', annualRate: 0.07 } }
            : { id, kind: 'purchaseEquipment', cost, salvage: Math.floor(cost * 0.1), usefulLifeYears: int(1, 8), payment: 'cash' }; }
          case 7: return { id, kind: 'depreciate', assetId: of('asset'), months: int(0, 12) };
          case 8: return { id, kind: 'purchaseInventory', cost: amt(), payment: pick(['cash', 'account'] as const) };
          case 9: return { id, kind: 'paySupplier', amount: int(0, b.accountsPayable + 10) };
          case 10: case 11: return { id, kind: 'sale', price: amt(), costOfGoods: int(0, b.inventory + 10), payment: pick(['cash', 'credit'] as const) };
          case 12: return { id, kind: 'collectReceivable', amount: int(0, b.accountsReceivable + 10) };
          case 13: return { id, kind: 'payOperatingExpense', amount: amt() };
          case 14: return { id, kind: 'prepayExpense', amount: amt(), coverageMonths: int(1, 12) };
          case 15: return { id, kind: 'recognizePrepaid', prepaidId: of('prepaid'), months: int(0, 12) };
          case 16: return { id, kind: 'dividend', amount: int(0, usd(5000)), settlement: pick(['paid', 'declared'] as const) };
          case 17: return { id, kind: 'payDividend', declarationId: of('dividend'), amount: int(0, usd(5000)) };
          case 18: return { id, kind: 'payIncomeTax', amount: int(0, b.incomeTaxPayable + 10) };
          case 19: return { id, kind: 'accrueExpense', nature: pick(['wages', 'other'] as const), amount: amt() };
          case 20: return { id, kind: 'payAccrued', nature: pick(['wages', 'other'] as const), amount: int(0, b.accruedLiabilities + 10) };
          case 21: return { id, kind: 'payWages', amount: amt() };
          case 22: return { id, kind: 'receiveAdvance', amount: amt(), coverageMonths: int(1, 12) };
          case 23: return { id, kind: 'recognizeDeferred', contractId: of('contract'), months: int(0, 12) };
          case 24: return { id, kind: 'receiveDeposit', amount: amt() };
          case 25: return { id, kind: 'applyDeposit', depositId: of('deposit'), amount: int(0, b.customerDeposits + 10), costOfGoods: int(0, b.inventory) };
          case 26: return { id, kind: 'refundDeposit', depositId: of('deposit'), amount: int(0, b.customerDeposits + 10) };
          case 27: return { id, kind: 'estimateCreditLosses', expectedLossRate: pick([0, 0.02, 0.05, 0.1]) };
          case 28: return { id, kind: 'writeOffReceivable', amount: int(0, b.allowanceForCreditLosses + 10) };
          case 29: return { id, kind: 'disposeAsset', assetId: of('asset'), proceeds: amt() };
          case 30: return { id, kind: 'repurchaseShares', amount: int(0, usd(5000)) };
          default: return { id, kind: 'reissueTreasuryShares', cost: int(0, b.treasuryStock + 10), proceeds: int(0, usd(6000)) };
        }
      })();
      const r = postTransaction(state, tx);
      if (r.status === 'accepted') {
        accepted++;
        state = r.state;
        const kind = tx.kind;
        if (kind === 'purchaseEquipment' && tx.cost > 0) { ids.asset.push(id); if (tx.payment === 'credit') ids.loan.push(id); }
        if (kind === 'borrow' && tx.amount > 0) ids.loan.push(id);
        if (kind === 'prepayExpense' && tx.amount > 0) ids.prepaid.push(id);
        if (kind === 'dividend' && tx.settlement === 'declared' && tx.amount > 0) ids.dividend.push(id);
        if (kind === 'receiveAdvance' && tx.amount > 0) ids.contract.push(id);
        if (kind === 'receiveDeposit' && tx.amount > 0) ids.deposit.push(id);
        hh.update(JSON.stringify(['ok', tier1Projection(state.report)]));
      } else {
        rejected++;
        hh.update(JSON.stringify(['rejected', r.errors.map((e) => e.code)]));
      }
    }
  }
  return { digest: hh.digest('hex'), accepted, rejected };
}
