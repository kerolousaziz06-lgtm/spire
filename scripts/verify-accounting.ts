// ============================================================
// verify-accounting.ts -- Accounting Lab engine (Phases 5A and 5B).
//
//   npm run verify:accounting
//
// Deterministic: no network, no database, seeded randomness. Exit codes as
// the other suites: 0 pass, 1 any failure or too few assertions, 2 could
// not run.
//
// Expected values are hand calculations written as literals (the
// arithmetic is in the comments), never read back from the engine. The
// property section checks the engine against a separate oracle written
// here from the transaction definitions (ACCOUNTING_LAB_SPEC §5), which
// never builds a journal entry.
//
// Sections (ACCOUNTING_LAB_SPEC §8, §10):
//   A  money: integer cents and the rounding policy
//   B  chart of accounts and cash flow lines
//   C  opening balances and settings
//   D  invalid entries and transactions are rejected, state unchanged
//   E  per-transaction benchmarks (spec §5 examples)
//   F  integrated hand-calculated year, tax on and off
//   G  seeded random sequences against the independent oracle
//   P  line-level cash flow classification (5E.2)
//   Q  Tier 1 seeded sequences against an independent oracle (5E.2)
//   R  Tier 1 hand benchmarks and tamper detection (5E.2)
//   H  immutability of accepted and rejected states
//   I  rounding in transactions and tax
//   J  zero values
//   K  negative values and warnings
//   L  transaction history, replay and determinism
//   M  statement reconciliation; the invariant checker detects tampering
//   N  engine purity (source checks)
//   O  Phase 5B transaction mechanics: linked records, partial settlements,
//      prepaid recognition, depreciation limits, interest, dividends, tax,
//      opening positions, raw entries, an integrated year and replay
//
// Phase 5B changed some Phase 5A inputs and expectations (approved
// decisions, ACCOUNTING_LAB_SPEC §10.11). Each change keeps its 5A value in
// a comment beside the new derivation, marked "5A:".
// ============================================================
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { legacyProjection } from './verify/legacy-report';
import { tier1Fingerprint } from './verify/tier1-fingerprint';
/** Computed by scripts/verify/tier1-fingerprint.ts on the Phase 5E.2 engine (commit 14d8039). */
const TIER1_DIGEST = '843504c23607ad2f0aec8abc450c434ecf52406b853a8f3e6f39837e33d36479';
import { createHarness, EXIT_ABORTED } from './verify/harness';
import { mulberry32 } from '../src/lib/montecarlo';
import {
  ACCOUNTS, CASH_FLOW_LINES, DEFAULT_OPENING, DEFAULT_SETTINGS, ILLUSTRATIVE_TAX_RATE, INCOME_TAX_ENTRY_ID, MAX_LINE_CENTS,
  TAX_RECLASSIFICATION_ENTRY_ID, applyRatePpm, checkInvariants, createLedger, divRoundHalfAwayFromZero, entryFlows, formatCents,
  decliningBalanceYears, fromCents, isCents, openingImbalance, postTransaction, prorate, rateToPpm, replay, stateAt, toCents, validateEntry,
  withBalancingEquity,
  type AccountId, type JournalEntry, type JournalLine, type LedgerSettings, type LedgerState, type OpeningBalances,
  type OpeningPosition, type PostResult, type Report, type Transaction,
} from '../src/lib/accounting';

// 5A: 249. 5B: 388 (sections A–N updated, section O added; no check removed).
// 5D: 388. 5E.2: + legacy fingerprint (1), Tier 1 chart (8), line-level classification (8), Tier 1 oracle (9), Tier 1 benchmarks and tamper checks (62).
// 5E.3: + Tier 2 oracle (9), Tier 2 benchmarks, Tier 1 regression fingerprint and tamper checks (124). Was 476.
const MIN_ASSERTIONS = 609;
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean) => console.log(`  ${h.check(name, ok)}  ${name}`);

/** Whole dollars to cents, for literals in this file only. */
const usd = (d: number) => d * 100;
const json = (x: unknown) => JSON.stringify(x);
const TAX = (rate: number): LedgerSettings => ({ incomeTax: { enabled: true, rate } });

function ledger(opening: OpeningPosition | OpeningBalances = DEFAULT_OPENING, settings: LedgerSettings = DEFAULT_SETTINGS): LedgerState {
  const c = createLedger(opening, settings);
  if (!c.ok) throw new Error(`ledger: ${json(c.errors)}`);
  return c.state;
}

/** Post a sequence that must all be accepted; returns the final state. */
function postAll(state: LedgerState, txs: Transaction[]): LedgerState {
  for (const tx of txs) {
    const r = postTransaction(state, tx);
    if (r.status !== 'accepted') throw new Error(`unexpected rejection of ${tx.id}: ${json(r.errors)}`);
    state = r.state;
  }
  return state;
}

const bs = (r: Report, k: AccountId) => {
  const line = [...r.balanceSheet.assets, ...r.balanceSheet.liabilities, ...r.balanceSheet.equity].find((l) => l.key === k);
  if (!line) throw new Error(`no balance sheet line ${k}`);
  return line.amount;
};
const cfl = (r: Report, k: string) => {
  const line = [...r.cashFlow.operatingDirect.lines, ...r.cashFlow.investing.lines, ...r.cashFlow.financing.lines].find((l) => l.key === k);
  if (!line) throw new Error(`no cash flow line ${k}`);
  return line.amount;
};
const wc = (r: Report, k: AccountId) => {
  const line = [...r.cashFlow.operatingIndirect.workingCapital, ...r.cashFlow.operatingIndirect.noncashAdjustments].find((l) => l.key === k);
  if (!line) throw new Error(`no indirect line ${k}`);
  return line.amount;
};
// 5A: 11 invariants. 5B adds the twelfth, subledger-reconciliation.
// 5E.2: was length === 12; + allowance-bounds, treasury-bounds, gain-loss-neutrality.
// 5E.3: was 15 (three Tier 2 invariants added: inventory-conservation, long-lived-asset-bounds, addback-neutrality).
const allOk = (r: Report) => r.invariants.every((i) => i.ok) && r.invariants.length === 18;
const codes = (r: PostResult) => (r.status === 'rejected' ? r.errors.map((e) => e.code) : []);
const warns = (r: PostResult) => (r.status === 'accepted' ? r.warnings.map((w) => w.code) : []);

/** Post one transaction that must be rejected with `code`, and must leave the state untouched. */
function rejects(label: string, state: LedgerState, tx: Transaction, code: string) {
  const before = json(state);
  const r = postTransaction(state, tx);
  say(`${label}: rejected with ${code}`, r.status === 'rejected' && codes(r).includes(code));
  say(`${label}: state unchanged (same object, same content)`, r.state === state && json(r.state) === before);
}

const S0 = ledger();
const j = (id: string, lines: JournalLine[], memo = 'test entry'): Transaction => ({ id, kind: 'journal', memo, lines });
/** Equipment bought for cash (5B: an identifiable asset with salvage and life). */
const equip = (id: string, cost: number, usefulLifeYears = 5, salvage = 0): Transaction => ({ id, kind: 'purchaseEquipment', cost, salvage, usefulLifeYears, payment: 'cash' });
const borrowN = (id: string, amount: number, annualRate = 0.06): Transaction => ({ id, kind: 'borrow', amount, classification: 'noncurrent', annualRate });

// ---- A. money ---------------------------------------------------------------------------------
h.section('A. money and rounding policy');
console.log('A. money: integer cents and the rounding policy');
{
  say('toCents(1.005) = 101: half away from zero despite 1.005·100 = 100.4999… in binary', toCents(1.005) === 101);
  say('toCents(−1.005) = −101 (symmetric)', toCents(-1.005) === -101);
  say('toCents(0.125) = 13; toCents(−0.125) = −13', toCents(0.125) === 13 && toCents(-0.125) === -13);
  say('toCents(2.675) = 268 (binary 2.67499… is cleaned first)', toCents(2.675) === 268);
  say('toCents(33,333.335) = 3,333,334', toCents(33333.335) === 3333334);
  say('toCents(0.004) = 0 and toCents(−0.004) is +0, never −0', toCents(0.004) === 0 && Object.is(toCents(-0.004), 0));
  say('toCents(100,000) = 10,000,000', toCents(100000) === 10_000_000);
  say('toCents rejects NaN, ±Infinity and beyond the safe range (1e14 dollars)',
    toCents(NaN) === null && toCents(Infinity) === null && toCents(-Infinity) === null && toCents(1e14) === null);
  say('fromCents(12,345) = 123.45', fromCents(12345) === 123.45);
  say('round(5/2) = 3, round(−5/2) = −3, round(4/3) = 1, round(5/3) = 2, round(1/3) = 0',
    divRoundHalfAwayFromZero(5n, 2n) === 3n && divRoundHalfAwayFromZero(-5n, 2n) === -3n
    && divRoundHalfAwayFromZero(4n, 3n) === 1n && divRoundHalfAwayFromZero(5n, 3n) === 2n && divRoundHalfAwayFromZero(1n, 3n) === 0n);
  say('a negative denominator is normalised: round(5/−2) = −3', divRoundHalfAwayFromZero(5n, -2n) === -3n);
  let threw = false; try { divRoundHalfAwayFromZero(1n, 0n); } catch { threw = true; }
  say('division by zero throws instead of returning a number', threw);
  say('rateToPpm(0.21) = 210,000; rateToPpm(0.065) = 65,000', rateToPpm(0.21) === 210000 && rateToPpm(0.065) === 65000);
  say('rateToPpm keeps six decimal places, half away: 0.1234565 → 123,457', rateToPpm(0.1234565) === 123457);
  say('rateToPpm rejects NaN', rateToPpm(NaN) === null);
  say('1¢ × 50% = 0.5¢ → 1¢; 3¢ × 50% = 1.5¢ → 2¢; −3¢ × 50% → −2¢',
    applyRatePpm(1, 500000) === 1 && applyRatePpm(3, 500000) === 2 && applyRatePpm(-3, 500000) === -2);
  say('6,000.00 × 25% = 1,500.00', applyRatePpm(usd(6000), 250000) === usd(1500));
  // 999,999,999,999,999 × 210,000 = 209,999,999,999,999,790,000; ÷ 1e6 = 209,999,999,999,999.79 → …000,000
  say('rate products beyond 2^53 are exact (BigInt): 999,999,999,999,999¢ × 21% = 210,000,000,000,000¢',
    applyRatePpm(999_999_999_999_999, 210000) === 210_000_000_000_000);
  say('prorate 10,000.00 × 1/3 = 3,333.33 and × 2/3 = 6,666.67', prorate(usd(10000), 1, 3) === 333333 && prorate(usd(10000), 2, 3) === 666667);
  say('prorate 1.00 × 1/8 = 12.5¢ → 13¢; −1.00 × 1/8 → −13¢', prorate(100, 1, 8) === 13 && prorate(-100, 1, 8) === -13);
  say('formatCents is locale-independent: −123,456¢ = "-1,234.56", 5¢ = "0.05"', formatCents(-123456) === '-1,234.56' && formatCents(5) === '0.05');
  say('isCents rejects 1.5, 2^53 and "100"', !isCents(1.5) && !isCents(2 ** 53) && !isCents('100'));
  say('MAX_LINE_CENTS is 10 trillion dollars and a safe integer', MAX_LINE_CENTS === 1e15 && Number.isSafeInteger(MAX_LINE_CENTS));
}

// ---- B. chart of accounts --------------------------------------------------------------------
h.section('B. chart of accounts');
console.log('B. chart of accounts and cash flow lines');
{
  // 5E.2: the Phase 5B chart (21 accounts) is now the core of a larger one; the nine Tier 1 accounts are `optional`
  // (listed only once used). Every Phase 5B assertion below is kept, unchanged, on CORE = the non-optional accounts.
  const CORE = ACCOUNTS.filter((a) => !a.optional);
  const SPEC_NAMES = [
    'Cash', 'Accounts receivable', 'Inventory', 'Prepaid expenses', 'Property, plant and equipment (gross)',
    'Accumulated depreciation', 'Accounts payable', 'Interest payable', 'Income tax payable', 'Dividends payable',
    'Notes payable, current', 'Notes payable, noncurrent', 'Common stock and additional paid-in capital', 'Retained earnings', 'Revenue',
    'Cost of goods sold', 'Depreciation expense', 'Insurance and other operating expense', 'Interest expense', 'Income tax expense',
  ];
  // 5A: 19 accounts with one "Notes payable (debt)". 5B: + Income tax receivable (decisions 3 and 6, §10.11)
  // and notes split current / noncurrent (decision 2) = 19 + 1 + 1 = 21.
  SPEC_NAMES.splice(4, 0, 'Income tax receivable');
  // 5E.2: was ACCOUNTS.length === 21 and ACCOUNTS in that order; the 21 are now CORE, still in that order.
  say('21 accounts, in the order of the spec table (§2, amended in §10.11)', CORE.length === 21 && json(CORE.map((a) => a.name)) === json(SPEC_NAMES));
  say('account ids are unique', new Set(ACCOUNTS.map((a) => a.id)).size === ACCOUNTS.length);
  say('assets and expenses are debit-normal; contra-assets, liabilities, equity and revenue credit-normal',
    CORE.every((a) => a.normal === (a.classification === 'asset' || a.classification === 'expense' ? 'debit' : 'credit')));
  // 5E.3: was asset | expense | contraEquity debit-normal; sales returns and discounts (contra revenue) is debit-normal too.
  say('5E.2: the same rule over the whole chart, with treasury stock (contra-equity) and 5E.3 sales returns (contra revenue) debit-normal',
    ACCOUNTS.every((a) => a.normal === (a.classification === 'asset' || a.classification === 'expense' || a.classification === 'contraEquity' || a.classification === 'contraRevenue' ? 'debit' : 'credit')));
  // 5E.3: was revenue | expense on the income statement; contra revenue is on it too.
  say('balance sheet: assets, contra-assets, liabilities, equity; income statement: revenue, contra revenue and expenses',
    ACCOUNTS.every((a) => a.statement === (a.classification === 'revenue' || a.classification === 'contraRevenue' || a.classification === 'expense' ? 'IS' : 'BS')));
  say('every income statement account has a group; no balance sheet account has one',
    ACCOUNTS.every((a) => (a.statement === 'IS') === (a.isGroup !== undefined)));
  say('accumulated depreciation is the only contra-asset and the only noncash add-back',
    CORE.filter((a) => a.classification === 'contraAsset').map((a) => a.id).join() === 'accumulatedDepreciation'
    && CORE.filter((a) => a.cashFlowRole === 'noncashAdjustment').map((a) => a.id).join() === 'accumulatedDepreciation');
  // 5E.3: contra accounts were 'allowanceForCreditLosses,accumulatedDepreciation,treasuryStock' and the only noncash add-back
  // 'accumulatedDepreciation'; Tier 2 adds accumulated amortization and impairment (add-backs) and sales returns (contra revenue).
  say('5E.2: contra accounts are accumulated depreciation, the allowance (with receivables in the indirect method) and treasury stock; 5E.3 adds accumulated amortization, accumulated impairment and sales returns and discounts',
    ACCOUNTS.filter((a) => a.classification.startsWith('contra')).map((a) => a.id).join() === 'allowanceForCreditLosses,accumulatedDepreciation,accumulatedAmortization,accumulatedImpairment,treasuryStock,salesReturnsAndDiscounts'
    && ACCOUNTS.filter((a) => a.indirectGroup).map((a) => `${a.id}>${a.indirectGroup}`).join() === 'allowanceForCreditLosses>accountsReceivable'
    && ACCOUNTS.filter((a) => a.cashFlowRole === 'noncashAdjustment').map((a) => a.id).join() === 'accumulatedDepreciation,accumulatedAmortization,accumulatedImpairment');
  // 5A: …prepaidExpenses,accountsPayable… — 5B inserts the income tax receivable (an operating tax balance).
  say('operating working capital: receivables, inventory, prepaid, tax receivable, payables, interest and tax payable',
    CORE.filter((a) => a.cashFlowRole === 'workingCapital').map((a) => a.id).join() === 'accountsReceivable,inventory,prepaidExpenses,incomeTaxReceivable,accountsPayable,interestPayable,incomeTaxPayable');
  say('5E.2: working capital adds the allowance, accrued liabilities, deferred revenue and customer deposits',
    ACCOUNTS.filter((a) => a.cashFlowRole === 'workingCapital').map((a) => a.id).join() === 'accountsReceivable,allowanceForCreditLosses,inventory,prepaidExpenses,incomeTaxReceivable,accountsPayable,accruedLiabilities,interestPayable,incomeTaxPayable,deferredRevenue,customerDeposits');
  // 5A: dividendsPayable,notesPayable,… — 5B: both notes accounts are financing.
  say('investing: PP&E; financing: dividends payable, current and noncurrent notes, shares, retained earnings',
    CORE.filter((a) => a.cashFlowRole === 'investing').map((a) => a.id).join() === 'propertyPlantEquipment'
    && CORE.filter((a) => a.cashFlowRole === 'financing').map((a) => a.id).join() === 'dividendsPayable,notesPayableCurrent,notesPayableNoncurrent,commonStockAndApic,retainedEarnings');
  say('5E.2: financing adds treasury stock and its paid-in capital; the disposal gain or loss is the only line-level investing default',
    ACCOUNTS.filter((a) => a.cashFlowRole === 'financing').map((a) => a.id).join() === 'dividendsPayable,notesPayableCurrent,notesPayableNoncurrent,commonStockAndApic,paidInCapitalTreasury,retainedEarnings,treasuryStock'
    && ACCOUNTS.filter((a) => a.lineActivity).map((a) => `${a.id}:${a.lineActivity}`).join() === 'gainLossOnDisposal:investing'
    // 5E.3: was 'accumulatedDepreciation:investing'; a disposal also removes accumulated impairment.
    && ACCOUNTS.filter((a) => a.activityOverrides).map((a) => `${a.id}:${a.activityOverrides?.join('|')}`).join() === 'accumulatedDepreciation:investing,accumulatedImpairment:investing');
  say('balance sheet sections: 5 current assets, 2 noncurrent, 5 current liabilities, 1 noncurrent, 2 equity',
    ['currentAsset', 'noncurrentAsset', 'currentLiability', 'noncurrentLiability', 'equity'].map((x) => CORE.filter((a) => a.section === x).length).join() === '5,2,5,1,2'
    && ACCOUNTS.filter((a) => a.statement === 'BS').every((a) => a.section !== undefined));
  say('subledgers: PP&E and accumulated depreciation by asset; notes and interest by loan; prepaid; dividends payable',
    CORE.filter((a) => a.subledger).map((a) => `${a.id}:${a.subledger}`).join() ===
      'prepaidExpenses:prepaid,propertyPlantEquipment:asset,accumulatedDepreciation:asset,interestPayable:loan,dividendsPayable:dividend,notesPayableCurrent:loan,notesPayableNoncurrent:loan');
  say('raw journal entries may post only to cash, receivables, inventory, payables, paid-in capital, revenue, COGS and other expense',
    ACCOUNTS.filter((a) => a.raw).map((a) => a.id).join() === 'cash,accountsReceivable,inventory,accountsPayable,commonStockAndApic,revenue,costOfGoodsSold,operatingExpense');
  // 5E.3: sections were 6,2,8,1,4, optional subledgers 'accruedLiabilities:accrued,deferredRevenue:contract,customerDeposits:deposit'
  // and 9 optional accounts. Tier 2 adds land, intangibles, accumulated amortization and impairment (noncurrent, with records),
  // sales returns and discounts, amortization expense and impairment loss: 16.
  say('5E.2: sections 6,6,8,1,4 over the whole chart (5E.3: was 6,2,8,1,4); Tier 1 and Tier 2 subledger accounts have records; no optional account is raw or system-only',
    ['currentAsset', 'noncurrentAsset', 'currentLiability', 'noncurrentLiability', 'equity'].map((x) => ACCOUNTS.filter((a) => a.section === x).length).join() === '6,6,8,1,4'
    && ACCOUNTS.filter((a) => a.optional && a.subledger).map((a) => `${a.id}:${a.subledger}`).join() === 'land:land,intangibleAssets:intangible,accumulatedAmortization:intangible,accumulatedImpairment:asset,accruedLiabilities:accrued,deferredRevenue:contract,customerDeposits:deposit'
    && ACCOUNTS.filter((a) => a.optional).every((a) => !a.raw && !a.systemOnly) && ACCOUNTS.filter((a) => a.optional).length === 16);
  say('every cash flow line has a direction and at least one counterpart account; dividends paid only against dividends payable',
    CASH_FLOW_LINES.every((l) => (l.direction === 'inflow' || l.direction === 'outflow') && l.counterparts.length > 0)
    && CASH_FLOW_LINES.find((l) => l.id === 'dividendsPaid')?.counterparts.join() === 'dividendsPayable');
  const lineAct = (id: string) => { const l = CASH_FLOW_LINES.find((x) => x.id === id); return l ? `${l.activity}/${l.direction}/${l.counterparts.join('|')}` : ''; };
  // 5E.3: refunds were 'operating/outflow/customerDeposits' (refunds of returned goods also count) and 5 lines were optional
  // (purchase of land and of intangibles added).
  say('5E.2: five new cash flow lines (ACCOUNTS_SPEC §3.1), each optional, each against only its own accounts; 5E.3 adds two investing lines',
    json(['paymentsToEmployees', 'refundsToCustomers', 'proceedsFromSaleOfAssets', 'repurchaseOfShares', 'proceedsFromReissuingShares', 'purchaseOfLand', 'purchaseOfIntangibles'].map(lineAct))
      === json(['operating/outflow/wagesExpense|accruedLiabilities', 'operating/outflow/customerDeposits|salesReturnsAndDiscounts', 'investing/inflow/propertyPlantEquipment', 'financing/outflow/treasuryStock', 'financing/inflow/treasuryStock', 'investing/outflow/land', 'investing/outflow/intangibleAssets'])
    && CASH_FLOW_LINES.filter((l) => l.optional).length === 7 && CASH_FLOW_LINES.filter((l) => !l.optional).length === 10);
  say('5E.2: customer receipts may also settle deferred revenue or deposits; operating expense payments may settle accruals',
    lineAct('receiptsFromCustomers') === 'operating/inflow/revenue|accountsReceivable|deferredRevenue|customerDeposits'
    && lineAct('paymentsForOperatingExpenses') === 'operating/outflow/operatingExpense|prepaidExpenses|accruedLiabilities');
  say('only cash has the cash role; every income statement account flows through net income',
    ACCOUNTS.filter((a) => a.cashFlowRole === 'cash').map((a) => a.id).join() === 'cash'
    && ACCOUNTS.filter((a) => a.statement === 'IS').every((a) => a.cashFlowRole === 'netIncome'));
  // 5A: incomeTaxExpense only. 5B: the income tax receivable is written only by the engine's reclassification.
  say('income tax receivable and income tax expense are the only system-only accounts', ACCOUNTS.filter((a) => a.systemOnly).map((a) => a.id).join() === 'incomeTaxReceivable,incomeTaxExpense');
  const act = (id: string) => CASH_FLOW_LINES.find((l) => l.id === id)?.activity;
  say('US GAAP (§4.2): interest paid and income taxes paid are operating; dividends paid financing',
    act('interestPaid') === 'operating' && act('incomeTaxesPaid') === 'operating' && act('dividendsPaid') === 'financing');
  say('equipment purchases investing; borrowing, repayment and share issuance financing',
    act('purchaseOfEquipment') === 'investing' && act('proceedsFromBorrowing') === 'financing'
    && act('repaymentOfDebt') === 'financing' && act('proceedsFromIssuingShares') === 'financing');
}

// ---- C. opening balances ---------------------------------------------------------------------
h.section('C. opening balances and settings');
console.log('C. opening balances and settings');
{
  const r = S0.report;
  // 5A: DEFAULT_OPENING was the balances object itself; 5B wraps it in an opening position.
  say('default opening (§3): cash 100,000 and shares 100,000, nothing else', json(DEFAULT_OPENING) === json({ balances: { cash: usd(100000), commonStockAndApic: usd(100000) } }));
  say('opening balance sheet: assets 100,000 = liabilities 0 + equity 100,000',
    r.balanceSheet.totalAssets === usd(100000) && r.balanceSheet.totalLiabilities === 0 && r.balanceSheet.totalEquity === usd(100000));
  say('opening: no income, no cash flow, no journal entries', r.incomeStatement.netIncome === 0 && r.cashFlow.netChange === 0 && r.journal.length === 0);
  say('opening: every invariant holds', allOk(r));
  say('tax is off by default (§4.3)', DEFAULT_SETTINGS.incomeTax.enabled === false && S0.settings.incomeTaxEnabled === false);
  // 5A: default rate 0. 5B (decision 6): 25% illustrative and editable when tax is turned on.
  say('the default rate, used when tax is turned on, is the illustrative 25%', ILLUSTRATIVE_TAX_RATE === 0.25 && DEFAULT_SETTINGS.incomeTax.rate === 0.25 && S0.settings.incomeTaxRatePpm === 250000);

  const unb = createLedger({ cash: usd(100000), commonStockAndApic: usd(90000) });
  say('an unbalanced opening position is rejected (OPENING_UNBALANCED, gap 10,000.00)',
    !unb.ok && unb.errors[0].code === 'OPENING_UNBALANCED' && unb.errors[0].message.includes('10,000.00'));
  const isAcct = createLedger({ cash: usd(100), revenue: usd(100) });
  say('an income statement account with an opening balance is rejected (one period)', !isAcct.ok && isAcct.errors.some((e) => e.code === 'OPENING_INCOME_ACCOUNT'));
  say('an income statement account opening at zero is accepted', createLedger({ cash: usd(10), commonStockAndApic: usd(10), revenue: 0 }).ok);
  const unk = createLedger({ cash: usd(10), goodwill: usd(10) } as unknown as OpeningBalances);
  say('an unknown account is rejected', !unk.ok && unk.errors.some((e) => e.code === 'UNKNOWN_ACCOUNT'));
  const frac = createLedger({ cash: 10.5, commonStockAndApic: 10.5 });
  say('a fractional number of cents is rejected', !frac.ok && frac.errors.every((e) => e.code === 'INVALID_AMOUNT'));
  const nan = createLedger({ cash: NaN, commonStockAndApic: 0 });
  say('NaN is rejected', !nan.ok && nan.errors.some((e) => e.code === 'INVALID_AMOUNT'));
  const big = createLedger({ cash: MAX_LINE_CENTS + 1, commonStockAndApic: MAX_LINE_CENTS + 1 });
  say('an amount above the supported maximum is rejected', !big.ok && big.errors.some((e) => e.code === 'AMOUNT_TOO_LARGE'));

  // An accumulated deficit is a legitimate negative value: cash 50,000 = shares 80,000 + RE −30,000.
  const def = createLedger({ cash: usd(50000), commonStockAndApic: usd(80000), retainedEarnings: usd(-30000) });
  say('an opening accumulated deficit (RE −30,000) is accepted without a warning',
    def.ok && def.warnings.length === 0 && def.state.report.balanceSheet.totalEquity === usd(50000));
  say('the retained earnings statement opens at −30,000', def.ok && def.state.report.retainedEarnings.opening === usd(-30000) && allOk(def.state.report));
  // Overdraft at the start: cash −1,000 + PP&E 11,000 = notes 10,000.
  // 5A: plain balances with notesPayable. 5B: PP&E and notes need their records (asset, loan).
  const od = createLedger({
    balances: { cash: usd(-1000), propertyPlantEquipment: usd(11000), notesPayableNoncurrent: usd(10000) },
    assets: [{ id: 'oa', cost: usd(11000), accumulatedDepreciation: 0, salvage: 0, remainingLifeMonths: 60 }],
    loans: [{ id: 'ol', current: 0, noncurrent: usd(10000), annualRate: 0.05, accruedInterest: 0 }],
  });
  say('opening negative cash is accepted with the overdraft warning (L1)', od.ok && od.warnings.map((w) => w.code).join() === 'NEGATIVE_CASH');
  // Contra-asset at the start: cash 60,000 + PP&E 50,000 − AD 10,000 = 100,000.
  const ad = createLedger({
    balances: { cash: usd(60000), propertyPlantEquipment: usd(50000), accumulatedDepreciation: usd(10000), commonStockAndApic: usd(100000) },
    assets: [{ id: 'oa', cost: usd(50000), accumulatedDepreciation: usd(10000), salvage: 0, remainingLifeMonths: 48 }],
  });
  say('opening accumulated depreciation is deducted: total assets 100,000, shown as −10,000',
    ad.ok && ad.state.report.balanceSheet.totalAssets === usd(100000) && bs(ad.state.report, 'accumulatedDepreciation') === usd(-10000));

  const gap: OpeningPosition = {
    balances: { cash: usd(120000), propertyPlantEquipment: usd(30000), notesPayableNoncurrent: usd(40000), commonStockAndApic: usd(100000) },
    assets: [{ id: 'ga', cost: usd(30000), accumulatedDepreciation: 0, salvage: 0, remainingLifeMonths: 60 }],
    loans: [{ id: 'gl', current: 0, noncurrent: usd(40000), annualRate: 0.05, accruedInterest: 0 }],
  };
  say('openingImbalance: 150,000 − 140,000 = 10,000', openingImbalance(gap) === usd(10000));
  const fixedStock = withBalancingEquity(gap, 'commonStockAndApic');
  const fixedRe = withBalancingEquity(gap, 'retainedEarnings');
  const ls = createLedger(fixedStock);
  const lr = createLedger(fixedRe);
  // 5A: withBalancingEquity returned edited balances (shares 110,000 / RE 10,000). 5B (decision 1): it adds an
  // explicitly identified adjustment of +10,000 and leaves the stated balances alone; the balance sheet still
  // shows shares 100,000 + 10,000 = 110,000, or retained earnings 0 + 10,000 = 10,000.
  say('withBalancingEquity: an explicit +10,000 adjustment; shares 110,000, or retained earnings 10,000; both balance',
    fixedStock.equityAdjustments?.length === 1 && fixedStock.equityAdjustments[0].amount === usd(10000) && fixedStock.balances.commonStockAndApic === usd(100000)
    && ls.ok && bs(ls.state.report, 'commonStockAndApic') === usd(110000) && lr.ok && bs(lr.state.report, 'retainedEarnings') === usd(10000));
  say('withBalancingEquity takes a negative gap too (RE −10,000)',
    withBalancingEquity({ cash: usd(90000), commonStockAndApic: usd(100000) }, 'retainedEarnings').equityAdjustments?.[0].amount === usd(-10000));

  say('a tax rate above 100% is rejected', !createLedger(DEFAULT_OPENING, TAX(1.5)).ok);
  say('a negative or NaN tax rate is rejected', !createLedger(DEFAULT_OPENING, TAX(-0.01)).ok && !createLedger(DEFAULT_OPENING, TAX(NaN)).ok);
  say('settings without the on/off flag are rejected', !createLedger(DEFAULT_OPENING, { incomeTax: { rate: 0.2 } } as unknown as LedgerSettings).ok);
  say('rates of 0% and 100% are accepted', createLedger(DEFAULT_OPENING, TAX(0)).ok && createLedger(DEFAULT_OPENING, TAX(1)).ok);
}

// ---- D. invalid entries --------------------------------------------------------------------------
h.section('D. rejection of invalid entries');
console.log('D. invalid entries and transactions are rejected, state unchanged');
{
  // 5A: S = one 40,000 loan. 5B: the loan carries a classification and a rate, and S also holds asset 'eq'.
  const S = postAll(S0, [borrowN('b', usd(40000)), equip('eq', usd(30000))]);
  rejects('unbalanced entry', S, j('x1', [{ account: 'cash', side: 'debit', amount: 100, cashFlow: 'proceedsFromIssuingShares' }, { account: 'commonStockAndApic', side: 'credit', amount: 99 }]), 'UNBALANCED_ENTRY');
  rejects('single line', S, j('x2', [{ account: 'cash', side: 'debit', amount: 100, cashFlow: 'proceedsFromIssuingShares' }]), 'ENTRY_TOO_FEW_LINES');
  rejects('zero line', S, j('x3', [{ account: 'cash', side: 'debit', amount: 0, cashFlow: 'proceedsFromIssuingShares' }, { account: 'commonStockAndApic', side: 'credit', amount: 0 }]), 'NONPOSITIVE_LINE');
  rejects('negative line (must use the other side)', S, j('x4', [{ account: 'cash', side: 'debit', amount: -100, cashFlow: 'proceedsFromIssuingShares' }, { account: 'commonStockAndApic', side: 'credit', amount: -100 }]), 'NONPOSITIVE_LINE');
  rejects('fractional cents', S, j('x5', [{ account: 'cash', side: 'debit', amount: 10.5, cashFlow: 'proceedsFromIssuingShares' }, { account: 'commonStockAndApic', side: 'credit', amount: 10.5 }]), 'INVALID_AMOUNT');
  rejects('unknown account', S, j('x6', [{ account: 'goodwill' as AccountId, side: 'debit', amount: 100 }, { account: 'commonStockAndApic', side: 'credit', amount: 100 }]), 'UNKNOWN_ACCOUNT');
  rejects('invalid side', S, j('x7', [{ account: 'inventory', side: 'left' as 'debit', amount: 100 }, { account: 'accountsPayable', side: 'credit', amount: 100 }]), 'INVALID_SIDE');
  rejects('cash line without a cash flow line', S, j('x8', [{ account: 'cash', side: 'debit', amount: 100 }, { account: 'commonStockAndApic', side: 'credit', amount: 100 }]), 'CASH_LINE_UNCLASSIFIED');
  rejects('unknown cash flow line', S, j('x9', [{ account: 'cash', side: 'debit', amount: 100, cashFlow: 'gifts' as 'dividendsPaid' }, { account: 'commonStockAndApic', side: 'credit', amount: 100 }]), 'UNKNOWN_CASH_FLOW_LINE');
  rejects('non-cash line with a cash flow line', S, j('x10', [{ account: 'inventory', side: 'debit', amount: 100, cashFlow: 'paymentsToSuppliers' }, { account: 'accountsPayable', side: 'credit', amount: 100 }]), 'NONCASH_LINE_CLASSIFIED');
  rejects('posting to income tax expense (engine only)', S, j('x11', [{ account: 'incomeTaxExpense', side: 'debit', amount: 100 }, { account: 'incomeTaxPayable', side: 'credit', amount: 100 }]), 'SYSTEM_ACCOUNT');
  rejects('posting to retained earnings outside a dividend', S, j('x12', [{ account: 'retainedEarnings', side: 'debit', amount: 100 }, { account: 'cash', side: 'credit', amount: 100, cashFlow: 'dividendsPaid' }]), 'RETAINED_EARNINGS_POSTING');
  rejects('repaying debt tagged as an operating payment', S, j('x13', [{ account: 'notesPayableNoncurrent', side: 'debit', amount: 100, ref: 'b' }, { account: 'cash', side: 'credit', amount: 100, cashFlow: 'paymentsForOperatingExpenses' }]), 'OPERATING_CASH_MISCLASSIFIED');
  rejects('a cash sale tagged as share proceeds', S, j('x14', [{ account: 'cash', side: 'debit', amount: 100, cashFlow: 'proceedsFromIssuingShares' }, { account: 'revenue', side: 'credit', amount: 100 }]), 'OPERATING_CASH_MISCLASSIFIED');
  rejects('buying equipment tagged as borrowing (investing vs financing)', S, j('x15', [{ account: 'propertyPlantEquipment', side: 'debit', amount: 100 }, { account: 'cash', side: 'credit', amount: 100, cashFlow: 'repaymentOfDebt' }]), 'CASH_ACTIVITY_MISCLASSIFIED');
  rejects('line above the supported maximum', S, j('x16', [{ account: 'cash', side: 'debit', amount: MAX_LINE_CENTS + 1, cashFlow: 'proceedsFromIssuingShares' }, { account: 'commonStockAndApic', side: 'credit', amount: MAX_LINE_CENTS + 1 }]), 'AMOUNT_TOO_LARGE');
  rejects('duplicate transaction id', S, borrowN('b', 100), 'DUPLICATE_ID');
  rejects('empty transaction id', S, borrowN(' ', 100), 'INVALID_ID');
  rejects('unknown transaction kind', S, { id: 'x17', kind: 'barter' } as unknown as Transaction, 'UNKNOWN_TRANSACTION');
  rejects('negative share issuance (a buyback is a different transaction)', S, { id: 'x18', kind: 'issueEquity', amount: -100 }, 'NEGATIVE_INPUT');
  rejects('non-integer cents in a transaction', S, borrowN('x19', 99.5), 'INVALID_INPUT');
  rejects('unknown payment option', S, { id: 'x20', kind: 'purchaseEquipment', cost: 100, salvage: 0, usefulLifeYears: 5, payment: 'barter' as 'cash' }, 'INVALID_INPUT');
  // 5A: salvage, life and the 13-month limit were inputs of depreciate. 5B (decision 5): salvage and life belong to
  // the purchase that creates the asset; depreciation names the asset and a number of months.
  rejects('salvage above cost', S, equip('x21', 100, 5, 200), 'SALVAGE_EXCEEDS_COST');
  rejects('useful life of zero years', S, equip('x22', 100, 0), 'INVALID_INPUT');
  rejects('13 months in a one-year period', S, { id: 'x23', kind: 'depreciate', assetId: 'eq', months: 13 }, 'INVALID_INPUT');
  rejects('repaying more than is owed (§5.8)', S, { id: 'x24', kind: 'repayDebt', loanId: 'b', portion: 'noncurrent', amount: usd(40000) + 1 }, 'REPAYMENT_EXCEEDS_DEBT');
  // 5A: S0 with no debt at all → REPAYMENT_EXCEEDS_DEBT. 5B: repayment names a loan; the 40,000 loan has no current
  // portion, so repaying 1¢ of it is still REPAYMENT_EXCEEDS_DEBT, and naming a loan that does not exist is UNKNOWN_RECORD.
  rejects('repaying debt when none is owed (the loan\'s current portion is 0)', S, { id: 'x25', kind: 'repayDebt', loanId: 'b', portion: 'current', amount: 1 }, 'REPAYMENT_EXCEEDS_DEBT');
  rejects('repaying a loan that does not exist', S0, { id: 'x26', kind: 'repayDebt', loanId: 'b', portion: 'noncurrent', amount: 1 }, 'UNKNOWN_RECORD');
  const huge = postAll(S0, [{ id: 'h1', kind: 'issueEquity', amount: MAX_LINE_CENTS }, { id: 'h2', kind: 'issueEquity', amount: MAX_LINE_CENTS }]);
  const r3 = postTransaction(huge, { id: 'h3', kind: 'issueEquity', amount: MAX_LINE_CENTS });
  say('a balance beyond the exact range is rejected, not rounded', r3.status === 'rejected' && r3.state === huge);

  // The post-posting gate: a state whose dividend record disagrees with its ledger (impossible
  // through the API) cannot absorb another transaction, because the earnings link fails.
  const corrupt = { ...S, dividendsDeclared: 1 } as LedgerState;
  const g = postTransaction(corrupt, { id: 'g', kind: 'issueEquity', amount: usd(1) });
  say('the invariant gate rejects a posting whose statements would break an identity (INVARIANT_VIOLATION: earnings-link)',
    g.status === 'rejected' && g.state === corrupt && g.errors.some((e) => e.code === 'INVARIANT_VIOLATION' && e.message.startsWith('earnings-link')));

  const exact = postTransaction(S, { id: 'r', kind: 'repayDebt', loanId: 'b', portion: 'noncurrent', amount: usd(40000) });
  say('repaying exactly what is owed is accepted (boundary); notes payable 0', exact.status === 'accepted' && bs(exact.state.report, 'notesPayableNoncurrent') === 0);
  // Interest paid is operating under US GAAP (§4.2, §5.9): 40,000 × 6% × 12/12 = 2,400 out of operating.
  // 5A: posted as a raw entry (Dr interest expense / Cr cash). 5B (decisions 7 and 9): interest is a linked
  // transaction on the loan, and a raw entry may not post to interest expense.
  const int = postTransaction(S, { id: 'i', kind: 'accrueInterest', loanId: 'b', principal: usd(40000), months: 12, settlement: 'paid' });
  say('interest paid 2,400 (40,000 × 6% × 12/12) is an operating outflow, NI −2,400',
    int.status === 'accepted' && cfl(int.state.report, 'interestPaid') === usd(-2400)
    && int.state.report.cashFlow.operatingIndirect.total === usd(-2400) && int.state.report.incomeStatement.netIncome === usd(-2400));
  rejects('a raw entry to interest expense (use the interest transaction)', S, j('ri', [{ account: 'interestExpense', side: 'debit', amount: usd(2400) }, { account: 'cash', side: 'credit', amount: usd(2400), cashFlow: 'interestPaid' }]), 'RAW_ACCOUNT_NOT_ALLOWED');
  const rawSale = postTransaction(S, j('rs', [{ account: 'cash', side: 'debit', amount: usd(700), cashFlow: 'receiptsFromCustomers' }, { account: 'revenue', side: 'credit', amount: usd(700) }]));
  say('a valid raw entry is accepted: a cash sale of 700 is an operating receipt, NI +700',
    rawSale.status === 'accepted' && cfl(rawSale.state.report, 'receiptsFromCustomers') === usd(700) && rawSale.state.report.incomeStatement.netIncome === usd(700) && allOk(rawSale.state.report));
  // Equipment 30,000: 10,000 cash and a 20,000 note.
  // 5A: posted as a raw entry. 5B: a raw entry may not post to PP&E or notes (their records would not reconcile),
  // so the classification rule for a partly financed purchase is checked on the entry itself.
  const mixedLines: JournalLine[] = [
    { account: 'propertyPlantEquipment', side: 'debit', amount: usd(30000), ref: 'm' },
    { account: 'cash', side: 'credit', amount: usd(10000), cashFlow: 'purchaseOfEquipment' },
    { account: 'notesPayableNoncurrent', side: 'credit', amount: usd(20000), ref: 'm' },
  ];
  rejects('a partly financed purchase as a raw entry', S0, j('m', mixedLines), 'RAW_ACCOUNT_NOT_ALLOWED');
  const mixed: JournalEntry = { id: 'm#1', transactionId: 'm', memo: 'mixed', purpose: 'transaction', origin: 'transaction', lines: mixedLines };
  const mf = entryFlows(mixed);
  say('a partly cash, partly financed purchase: investing −10,000; noncash investing −20,000 / financing +20,000',
    validateEntry(mixed).length === 0 && mf.direct.investing === usd(-10000) && mf.direct.financing === 0
    && mf.implied.investing - mf.direct.investing === usd(-20000) && mf.implied.financing - mf.direct.financing === usd(20000));
}

// ---- E. per-transaction benchmarks -----------------------------------------------------------
h.section('E. per-transaction benchmarks (spec §5)');
console.log('E. per-transaction benchmarks (spec §5 examples, from cash 100,000 / shares 100,000)');
{
  // 5.1 Equity issuance 50,000.
  let r = postAll(S0, [{ id: 'e', kind: 'issueEquity', amount: usd(50000) }]).report;
  say('5.1 equity 50,000: cash 150,000, equity 150,000, NI 0',
    bs(r, 'cash') === usd(150000) && r.balanceSheet.totalEquity === usd(150000) && r.incomeStatement.netIncome === 0);
  say('5.1 cash flow: financing, proceeds from issuing shares +50,000; operating and investing 0',
    cfl(r, 'proceedsFromIssuingShares') === usd(50000) && r.cashFlow.financing.total === usd(50000)
    && r.cashFlow.operatingIndirect.total === 0 && r.cashFlow.investing.total === 0);

  // 5.2 Debt issuance 40,000.
  r = postAll(S0, [borrowN('d', usd(40000))]).report;
  say('5.2 borrow 40,000: cash 140,000, notes payable 40,000, equity unchanged at 100,000',
    bs(r, 'cash') === usd(140000) && bs(r, 'notesPayableNoncurrent') === usd(40000) && r.balanceSheet.totalEquity === usd(100000));
  say('5.2 cash flow: proceeds from borrowing +40,000 (financing); NI 0',
    cfl(r, 'proceedsFromBorrowing') === usd(40000) && r.cashFlow.financing.total === usd(40000) && r.incomeStatement.netIncome === 0);

  // 5.3 Equipment 30,000 for cash.
  const equipCash = postAll(S0, [equip('p', usd(30000))]);
  r = equipCash.report;
  say('5.3 equipment for cash: PP&E 30,000, cash 70,000, total assets unchanged at 100,000, no expense',
    bs(r, 'propertyPlantEquipment') === usd(30000) && bs(r, 'cash') === usd(70000) && r.balanceSheet.totalAssets === usd(100000) && r.incomeStatement.netIncome === 0);
  say('5.3 cash flow: investing, purchase of equipment −30,000; no noncash disclosure',
    cfl(r, 'purchaseOfEquipment') === usd(-30000) && r.cashFlow.investing.total === usd(-30000) && r.cashFlow.noncash.items.length === 0);

  // 5.3 on credit: Dr PP&E / Cr Notes payable.
  r = postAll(S0, [{ id: 'p', kind: 'purchaseEquipment', cost: usd(30000), salvage: 0, usefulLifeYears: 5, payment: 'credit', loan: { classification: 'noncurrent', annualRate: 0.07 } }]).report;
  say('5.3 on credit: PP&E 30,000, notes payable 30,000, cash still 100,000, total assets 130,000',
    bs(r, 'propertyPlantEquipment') === usd(30000) && bs(r, 'notesPayableNoncurrent') === usd(30000) && bs(r, 'cash') === usd(100000) && r.balanceSheet.totalAssets === usd(130000));
  say('5.3 on credit: no cash flow line at all; noncash investing −30,000 and financing +30,000 disclosed',
    r.cashFlow.netChange === 0 && r.cashFlow.investing.total === 0 && r.cashFlow.financing.total === 0
    && r.cashFlow.noncash.items.length === 1 && r.cashFlow.noncash.investing === usd(-30000) && r.cashFlow.noncash.financing === usd(30000));

  // 5.4 Depreciation: (30,000 − 0) ÷ 5 × 12/12 = 6,000.
  // 5A: depreciate carried cost, salvage and life. 5B: it names asset 'p' (30,000, salvage 0, 5 years).
  const dep: Transaction = { id: 'dep', kind: 'depreciate', assetId: 'p', months: 12 };
  r = postAll(equipCash, [dep]).report;
  say('5.4 depreciation 6,000: expense 6,000, NI −6,000',
    r.incomeStatement.operatingExpenses.find((l) => l.key === 'depreciationExpense')?.amount === usd(6000) && r.incomeStatement.netIncome === usd(-6000));
  say('5.4 balance sheet: net PP&E 24,000 (30,000 − 6,000), retained earnings −6,000',
    bs(r, 'propertyPlantEquipment') + bs(r, 'accumulatedDepreciation') === usd(24000) && bs(r, 'retainedEarnings') === usd(-6000));
  say('5.4 indirect: NI −6,000 + depreciation 6,000 = operating 0; direct operating 0',
    r.cashFlow.operatingIndirect.netIncome === usd(-6000) && wc(r, 'accumulatedDepreciation') === usd(6000)
    && r.cashFlow.operatingIndirect.total === 0 && r.cashFlow.operatingDirect.total === 0);
  // 5.4 with tax on at 25%: a cash sale of 20,000 (no COGS) first, so there is income to shield.
  // Before depreciation: PTI 20,000, tax 5,000, NI 15,000. After: PTI 14,000, tax 3,500, NI 10,500.
  // 5B: the asset is bought (for cash, no income effect) before the sale so depreciation has an asset to name.
  const taxed = postAll(ledger(DEFAULT_OPENING, TAX(0.25)), [equip('p', usd(30000)), { id: 's', kind: 'sale', price: usd(20000), costOfGoods: 0, payment: 'cash' }]);
  const shielded = postAll(taxed, [dep]).report;
  say('5.4 with tax 25%: before depreciation tax 5,000 and NI 15,000',
    taxed.report.incomeStatement.totalIncomeTax === usd(5000) && taxed.report.incomeStatement.netIncome === usd(15000));
  say('5.4 with tax 25%: NI falls by 6,000 × (1 − 25%) = 4,500 to 10,500; tax payable 3,500 (the tax shield)',
    shielded.incomeStatement.netIncome === usd(10500) && bs(shielded, 'incomeTaxPayable') === usd(3500));

  // 5.5 Inventory 20,000 on account.
  const invAcct = postAll(S0, [{ id: 'i', kind: 'purchaseInventory', cost: usd(20000), payment: 'account' }]);
  r = invAcct.report;
  say('5.5 on account: inventory 20,000, accounts payable 20,000, no expense',
    bs(r, 'inventory') === usd(20000) && bs(r, 'accountsPayable') === usd(20000) && r.incomeStatement.netIncome === 0);
  say('5.5 indirect: inventory −20,000 + payables +20,000 = operating 0',
    wc(r, 'inventory') === usd(-20000) && wc(r, 'accountsPayable') === usd(20000) && r.cashFlow.operatingIndirect.total === 0);
  r = postAll(S0, [{ id: 'i', kind: 'purchaseInventory', cost: usd(20000), payment: 'cash' }]).report;
  say('5.5 cash variant: cash 80,000; operating −20,000 (paid to suppliers); indirect inventory −20,000',
    bs(r, 'cash') === usd(80000) && cfl(r, 'paymentsToSuppliers') === usd(-20000) && wc(r, 'inventory') === usd(-20000) && r.cashFlow.operatingIndirect.total === usd(-20000));
  r = postAll(invAcct, [{ id: 'ps', kind: 'paySupplier', amount: usd(8000) }]).report;
  say('5.5 pay supplier 8,000: payables 12,000, cash 92,000, operating −8,000',
    bs(r, 'accountsPayable') === usd(12000) && bs(r, 'cash') === usd(92000) && r.cashFlow.operatingDirect.total === usd(-8000) && r.cashFlow.operatingIndirect.total === usd(-8000));

  // 5.6 Sale on credit 18,000 at cost 12,000 (inventory bought on account first).
  const sale: Transaction = { id: 'sale', kind: 'sale', price: usd(18000), costOfGoods: usd(12000), payment: 'credit' };
  const credSale = postAll(invAcct, [sale]);
  const a = invAcct.report;
  r = credSale.report;
  say('5.6 revenue 18,000, COGS 12,000, gross profit 6,000, NI 6,000',
    r.incomeStatement.totalRevenue === usd(18000) && r.incomeStatement.totalCostOfSales === usd(12000)
    && r.incomeStatement.grossProfit === usd(6000) && r.incomeStatement.netIncome === usd(6000));
  say('5.6 balance sheet: receivables +18,000, inventory −12,000 (to 8,000), retained earnings +6,000',
    bs(r, 'accountsReceivable') === usd(18000) && bs(r, 'inventory') === usd(8000) && bs(r, 'retainedEarnings') === usd(6000));
  say('5.6 the transaction\'s indirect lines: NI +6,000, receivables −18,000, inventory +12,000; operating change 0',
    r.cashFlow.operatingIndirect.netIncome - a.cashFlow.operatingIndirect.netIncome === usd(6000)
    && wc(r, 'accountsReceivable') - wc(a, 'accountsReceivable') === usd(-18000)
    && wc(r, 'inventory') - wc(a, 'inventory') === usd(12000)
    && r.cashFlow.operatingIndirect.total - a.cashFlow.operatingIndirect.total === 0);
  const credSaleTax = postAll(ledger(DEFAULT_OPENING, TAX(0.25)), [{ id: 'i', kind: 'purchaseInventory', cost: usd(20000), payment: 'account' }, sale]).report;
  say('5.6 with tax 25%: tax 1,500, NI 4,500 (6,000 × 0.75), income tax payable 1,500',
    credSaleTax.incomeStatement.totalIncomeTax === usd(1500) && credSaleTax.incomeStatement.netIncome === usd(4500) && bs(credSaleTax, 'incomeTaxPayable') === usd(1500));

  // 5.7 Collect 15,000.
  r = postAll(credSale, [{ id: 'c', kind: 'collectReceivable', amount: usd(15000) }]).report;
  say('5.7 collect 15,000: cash 115,000, receivables 3,000, NI unchanged at 6,000',
    bs(r, 'cash') === usd(115000) && bs(r, 'accountsReceivable') === usd(3000) && r.incomeStatement.netIncome === usd(6000));
  say('5.7 operating +15,000: direct receipts from customers +15,000; indirect receivables line rises by 15,000',
    cfl(r, 'receiptsFromCustomers') === usd(15000) && r.cashFlow.operatingIndirect.total === usd(15000)
    && wc(r, 'accountsReceivable') - wc(credSale.report, 'accountsReceivable') === usd(15000));

  // 5.8 Repay 10,000 of 40,000.
  r = postAll(S0, [borrowN('b', usd(40000)), { id: 'r', kind: 'repayDebt', loanId: 'b', portion: 'noncurrent', amount: usd(10000) }]).report;
  say('5.8 repay 10,000: notes payable 30,000, cash 130,000, no expense',
    bs(r, 'notesPayableNoncurrent') === usd(30000) && bs(r, 'cash') === usd(130000) && r.incomeStatement.netIncome === 0);
  say('5.8 financing: borrowing +40,000, repayment −10,000', cfl(r, 'repaymentOfDebt') === usd(-10000) && r.cashFlow.financing.total === usd(30000));

  // 5.10 Dividends 5,000.
  r = postAll(S0, [{ id: 'dv', kind: 'dividend', amount: usd(5000), settlement: 'paid' }]).report;
  say('5.10 paid: retained earnings −5,000, cash 95,000, dividends payable 0, no income statement effect',
    bs(r, 'retainedEarnings') === usd(-5000) && bs(r, 'cash') === usd(95000) && bs(r, 'dividendsPayable') === 0 && r.incomeStatement.netIncome === 0);
  say('5.10 paid: financing, dividends paid −5,000; retained earnings statement 0 + 0 − 5,000 = −5,000',
    cfl(r, 'dividendsPaid') === usd(-5000) && r.retainedEarnings.dividendsDeclared === usd(5000) && r.retainedEarnings.closing === usd(-5000));
  r = postAll(S0, [{ id: 'dv', kind: 'dividend', amount: usd(5000), settlement: 'declared' }]).report;
  say('5.10 declared only: retained earnings −5,000, dividends payable 5,000, cash 100,000, no cash flow',
    bs(r, 'retainedEarnings') === usd(-5000) && bs(r, 'dividendsPayable') === usd(5000) && bs(r, 'cash') === usd(100000)
    && r.cashFlow.netChange === 0 && r.cashFlow.noncash.items.length === 0);

  // 5.12 Cash sale 25,000 at cost 10,000, inventory bought for cash first.
  r = postAll(S0, [{ id: 'i', kind: 'purchaseInventory', cost: usd(10000), payment: 'cash' }, { id: 's', kind: 'sale', price: usd(25000), costOfGoods: usd(10000), payment: 'cash' }]).report;
  say('5.12 cash sale: revenue 25,000, NI 15,000, cash 115,000, inventory 0',
    r.incomeStatement.totalRevenue === usd(25000) && r.incomeStatement.netIncome === usd(15000) && bs(r, 'cash') === usd(115000) && bs(r, 'inventory') === 0);
  say('5.12 operating: receipts +25,000, paid to suppliers −10,000, total +15,000 = NI',
    cfl(r, 'receiptsFromCustomers') === usd(25000) && cfl(r, 'paymentsToSuppliers') === usd(-10000) && r.cashFlow.operatingIndirect.total === usd(15000));

  r = postAll(S0, [{ id: 'o', kind: 'payOperatingExpense', amount: usd(3000) }]).report;
  say('operating expense 3,000 in cash: NI −3,000, operating −3,000, retained earnings −3,000',
    r.incomeStatement.netIncome === usd(-3000) && cfl(r, 'paymentsForOperatingExpenses') === usd(-3000) && bs(r, 'retainedEarnings') === usd(-3000));

  // 5.12 Pay income taxes: tax 25% on a 6,000 profit = 1,500, then paid.
  r = postAll(ledger(DEFAULT_OPENING, TAX(0.25)), [
    { id: 's', kind: 'sale', price: usd(6000), costOfGoods: 0, payment: 'cash' }, { id: 't', kind: 'payIncomeTax', amount: usd(1500) },
  ]).report;
  say('pay income taxes 1,500: tax payable 0, operating income taxes paid −1,500, NI 4,500',
    bs(r, 'incomeTaxPayable') === 0 && cfl(r, 'incomeTaxesPaid') === usd(-1500) && r.incomeStatement.netIncome === usd(4500)
    && r.cashFlow.operatingIndirect.total === usd(4500));
}

// ---- F. integrated year ------------------------------------------------------------------------
h.section('F. integrated hand-calculated year');
console.log('F. integrated hand-calculated year (tax 25%, then tax off)');
const YEAR: Transaction[] = [
  { id: 't01', kind: 'issueEquity', amount: usd(50000) },                                          // cash 150,000
  borrowN('t02', usd(40000)),                                                                      // cash 190,000; notes 40,000 (noncurrent, 6%)
  equip('t03', usd(30000)),                                                                        // cash 160,000; PP&E 30,000 (5 years, salvage 0)
  { id: 't04', kind: 'purchaseInventory', cost: usd(20000), payment: 'account' },                  // inventory 20,000; AP 20,000
  { id: 't05', kind: 'sale', price: usd(18000), costOfGoods: usd(12000), payment: 'credit' },      // AR 18,000; inventory 8,000
  { id: 't06', kind: 'collectReceivable', amount: usd(15000) },                                    // cash 175,000; AR 3,000
  { id: 't07', kind: 'paySupplier', amount: usd(12000) },                                          // cash 163,000; AP 8,000
  { id: 't08', kind: 'sale', price: usd(20000), costOfGoods: usd(5000), payment: 'cash' },         // cash 183,000; inventory 3,000
  { id: 't09', kind: 'payOperatingExpense', amount: usd(3000) },                                   // cash 180,000
  { id: 't10', kind: 'depreciate', assetId: 't03', months: 12 },                                  // AD 6,000 (30,000 ÷ 60 × 12)
  // 5A: t11 was a raw entry, Dr interest expense / Cr cash 2,400. 5B: interest on loan t02, 40,000 × 6% × 12/12 = 2,400, paid.
  { id: 't11', kind: 'accrueInterest', loanId: 't02', principal: usd(40000), months: 12, settlement: 'paid' }, // cash 177,600
  { id: 't12', kind: 'repayDebt', loanId: 't02', portion: 'noncurrent', amount: usd(10000) },     // cash 167,600; notes 30,000
  { id: 't13', kind: 'dividend', amount: usd(5000), settlement: 'paid' },                          // cash 162,600
  { id: 't14', kind: 'purchaseEquipment', cost: usd(12000), salvage: 0, usefulLifeYears: 3, payment: 'credit', loan: { classification: 'noncurrent', annualRate: 0.05 } }, // PP&E 42,000; notes 42,000
  { id: 't15', kind: 'payIncomeTax', amount: usd(1000) },                                          // cash 161,600
];
{
  const run = replay({ settings: TAX(0.25), transactions: YEAR });
  if (!run.ok) throw new Error('year: ledger failed');
  const r = run.final.report;
  const is = r.incomeStatement;
  say('all 15 transactions accepted, without warnings', run.history.every((x) => x.status === 'accepted' && x.warnings.length === 0));
  say('every invariant holds after every one of the 15 transactions', run.history.every((x) => allOk(x.state.report)));
  // IS: revenue 18,000 + 20,000 = 38,000; COGS 12,000 + 5,000 = 17,000; GP 21,000; opex 6,000 + 3,000 = 9,000;
  // OI 12,000; interest 2,400; PTI 9,600; tax 25% = 2,400; NI 7,200.
  say('IS: revenue 38,000, COGS 17,000, gross profit 21,000',
    is.totalRevenue === usd(38000) && is.totalCostOfSales === usd(17000) && is.grossProfit === usd(21000));
  say('IS: operating expenses 9,000 (depreciation 6,000 + other 3,000), operating income 12,000',
    is.totalOperatingExpenses === usd(9000) && is.operatingIncome === usd(12000));
  say('IS: interest 2,400, pre-tax income 9,600, tax 2,400, net income 7,200',
    is.totalNonOperatingExpenses === usd(2400) && is.pretaxIncome === usd(9600) && is.totalIncomeTax === usd(2400) && is.netIncome === usd(7200));
  // BS: cash 161,600 + AR 3,000 + inventory 3,000 + PP&E 42,000 − AD 6,000 = 203,600.
  say('BS assets: cash 161,600, receivables 3,000, inventory 3,000, PP&E 42,000, accumulated depreciation −6,000; total 203,600',
    bs(r, 'cash') === usd(161600) && bs(r, 'accountsReceivable') === usd(3000) && bs(r, 'inventory') === usd(3000)
    && bs(r, 'propertyPlantEquipment') === usd(42000) && bs(r, 'accumulatedDepreciation') === usd(-6000) && r.balanceSheet.totalAssets === usd(203600));
  // Liabilities: AP 8,000 + tax payable (2,400 − 1,000) 1,400 + notes (40,000 − 10,000 + 12,000) 42,000 = 51,400.
  say('BS liabilities: payables 8,000, tax payable 1,400, notes 42,000; total 51,400',
    bs(r, 'accountsPayable') === usd(8000) && bs(r, 'incomeTaxPayable') === usd(1400) && bs(r, 'notesPayableNoncurrent') === usd(42000) && r.balanceSheet.totalLiabilities === usd(51400));
  // Equity: shares 150,000 + RE (0 + 7,200 − 5,000) 2,200 = 152,200; 51,400 + 152,200 = 203,600.
  say('BS equity: shares 150,000, retained earnings 2,200; total 152,200; L + E = 203,600',
    bs(r, 'commonStockAndApic') === usd(150000) && bs(r, 'retainedEarnings') === usd(2200)
    && r.balanceSheet.totalEquity === usd(152200) && r.balanceSheet.totalLiabilitiesAndEquity === usd(203600));
  say('retained earnings: 0 + 7,200 − 5,000 = 2,200', r.retainedEarnings.opening === 0 && r.retainedEarnings.netIncome === usd(7200)
    && r.retainedEarnings.dividendsDeclared === usd(5000) && r.retainedEarnings.closing === usd(2200));
  // Indirect: 7,200 + 6,000 − 3,000 (AR) − 3,000 (inventory) + 8,000 (AP) + 1,400 (tax payable) = 16,600.
  const ind = r.cashFlow.operatingIndirect;
  say('indirect: NI 7,200, depreciation +6,000, AR −3,000, inventory −3,000, AP +8,000, tax payable +1,400 = 16,600',
    ind.netIncome === usd(7200) && wc(r, 'accumulatedDepreciation') === usd(6000) && wc(r, 'accountsReceivable') === usd(-3000)
    && wc(r, 'inventory') === usd(-3000) && wc(r, 'accountsPayable') === usd(8000) && wc(r, 'incomeTaxPayable') === usd(1400) && ind.total === usd(16600));
  // Direct: receipts 15,000 + 20,000 = 35,000; suppliers −12,000; opex −3,000; interest −2,400; taxes −1,000 = 16,600.
  say('direct: receipts 35,000, suppliers −12,000, operating expenses −3,000, interest −2,400, taxes −1,000 = 16,600',
    cfl(r, 'receiptsFromCustomers') === usd(35000) && cfl(r, 'paymentsToSuppliers') === usd(-12000) && cfl(r, 'paymentsForOperatingExpenses') === usd(-3000)
    && cfl(r, 'interestPaid') === usd(-2400) && cfl(r, 'incomeTaxesPaid') === usd(-1000) && r.cashFlow.operatingDirect.total === usd(16600));
  // Investing −30,000; financing 50,000 + 40,000 − 10,000 − 5,000 = 75,000; net 61,600; 100,000 → 161,600.
  say('investing −30,000; financing +75,000 (shares 50,000, borrowing 40,000, repayment −10,000, dividends −5,000)',
    r.cashFlow.investing.total === usd(-30000) && r.cashFlow.financing.total === usd(75000));
  say('net change 61,600; opening cash 100,000 → closing 161,600 = balance sheet cash',
    r.cashFlow.netChange === usd(61600) && r.cashFlow.openingCash === usd(100000) && r.cashFlow.closingCash === usd(161600));
  say('supplemental noncash: equipment for a note, investing −12,000 / financing +12,000 (entry t14#1)',
    r.cashFlow.noncash.items.length === 1 && r.cashFlow.noncash.items[0].entryId === 't14#1'
    && r.cashFlow.noncash.investing === usd(-12000) && r.cashFlow.noncash.financing === usd(12000));
  // Trial balance: debits 161,600 + 3,000 + 3,000 + 42,000 + RE 5,000 + 17,000 + 6,000 + 3,000 + 2,400 + 2,400 = 245,400;
  // credits AD 6,000 + AP 8,000 + tax 1,400 + notes 42,000 + shares 150,000 + revenue 38,000 = 245,400.
  say('trial balance: debits 245,400 = credits 245,400 (retained earnings, debited by the dividend, sits in the debit column)',
    r.trialBalance.totalDebits === usd(245400) && r.trialBalance.totalCredits === usd(245400)
    && r.trialBalance.rows.find((x) => x.account === 'retainedEarnings')?.debit === usd(5000));
  // Current: cash 161,600 + AR 3,000 + inventory 3,000 = 167,600; noncurrent 42,000 − 6,000 = 36,000.
  // Current liabilities AP 8,000 + tax 1,400 = 9,400; noncurrent notes 42,000.
  say('BS subtotals: current assets 167,600 + noncurrent 36,000; current liabilities 9,400 + noncurrent 42,000',
    r.balanceSheet.totalCurrentAssets === usd(167600) && r.balanceSheet.totalNoncurrentAssets === usd(36000)
    && r.balanceSheet.totalCurrentLiabilities === usd(9400) && r.balanceSheet.totalNoncurrentLiabilities === usd(42000));
  say('records: asset t03 has AD 6,000 after 12 of 60 months; loan t02 owes 30,000; loan t14 owes 12,000; interest basis disclosed',
    json(r.subledgers.assets.map((a) => [a.id, a.accumulatedDepreciation, a.monthsTaken])) === json([['t03', usd(6000), 12], ['t14', 0, 0]])
    && json(r.subledgers.loans.map((l) => [l.id, l.noncurrent, l.accruedInterest])) === json([['t02', usd(30000), 0], ['t14', usd(12000), 0]])
    && json(r.disclosures.interest.map((a) => [a.loanId, a.principal, a.annualRatePpm, a.months, a.amount])) === json([['t02', usd(40000), 60000, 12, usd(2400)]]));
  say('the engine\'s tax entry is the last journal entry: Dr tax expense / Cr tax payable 2,400',
    r.journal[r.journal.length - 1].id === INCOME_TAX_ENTRY_ID && r.journal[r.journal.length - 1].lines[0].amount === usd(2400));

  // Tax off, first 14 transactions: PTI = NI = 9,600; RE 4,600; cash 162,600.
  const off = replay({ transactions: YEAR.slice(0, 14) });
  if (!off.ok) throw new Error('year off: ledger failed');
  const o = off.final.report;
  say('tax off: NI = pre-tax 9,600, no tax entry', o.incomeStatement.netIncome === usd(9600) && o.incomeStatement.totalIncomeTax === 0
    && !o.journal.some((e) => e.id === INCOME_TAX_ENTRY_ID));
  // Assets 162,600 + 3,000 + 3,000 + 36,000 = 204,600; liabilities 8,000 + 42,000 = 50,000; equity 150,000 + 4,600.
  say('tax off: assets 204,600 = liabilities 50,000 + equity 154,600 (RE 4,600)',
    o.balanceSheet.totalAssets === usd(204600) && o.balanceSheet.totalLiabilities === usd(50000)
    && o.balanceSheet.totalEquity === usd(154600) && bs(o, 'retainedEarnings') === usd(4600));
  // Operating: 9,600 + 6,000 − 3,000 − 3,000 + 8,000 = 17,600 = 35,000 − 12,000 − 3,000 − 2,400.
  say('tax off: operating 17,600 by both methods; closing cash 162,600',
    o.cashFlow.operatingIndirect.total === usd(17600) && o.cashFlow.operatingDirect.total === usd(17600) && o.cashFlow.closingCash === usd(162600));
  say('tax off: every invariant holds after every step', off.history.every((x) => x.status === 'accepted' && allOk(x.state.report)));
}

// ---- legacy projection (Phase 5E.2 regression equivalence) ---------------------------------------
// The report as it existed before Phase 5E.2: the 21 original accounts, the original statement fields and
// the 12 original invariants (id and result). Phase 5E.2 may add fields and accounts, but for any business
// that does not use them this projection must be byte-identical to what the Phase 5D engine produced.
const LEGACY_DIGEST = '21c52fcda0d2caa02d757c3d611184bfe30b5261410e33c1a554e73c986fdfa2';
const legacyHash = createHash('sha256');
let legacyStates = 0;
const fingerprint = (r: Report) => { legacyHash.update(json(legacyProjection(r))); legacyStates++; };

// ---- G. property tests ---------------------------------------------------------------------------
h.section('G. seeded random sequences (independent oracle)');
console.log('G. seeded random sequences against the independent oracle');
{
  // The oracle tracks balances and records directly from the transaction definitions (spec §5, §10.11); it never
  // builds a journal entry. 5A: 13 kinds, notes as one balance, no records, warnings instead of the 5B rejections.
  // 5B: 19 kinds, linked records, the available-balance rules, and a rich opening position in every fifth sequence.
  interface OAsset { base: number; n: number; taken: number; period: number; ad: number }
  interface OLoan { ppm: number; c: number; nc: number; acc: number; peak: number; months: number }
  interface OPrepaid { base: number; n: number; done: number; rem: number }
  interface ODiv { period: boolean; declared: number; unpaid: number }
  interface O {
    cash: number; ar: number; inv: number; prepaid: number; ppe: number; ad: number; ap: number; intPay: number; divPay: number;
    notesC: number; notesN: number; stock: number; re0: number; rev: number; cogs: number; dep: number; opex: number; int: number;
    taxPaid: number; divDecl: number; opCash: number; invCash: number; finCash: number; noncashInv: number;
    assets: Map<string, OAsset>; loans: Map<string, OLoan>; prepaids: Map<string, OPrepaid>; divs: Map<string, ODiv>;
  }
  const RICH: OpeningPosition = {
    // Assets 50,000 + 5,000 + 4,000 + 1,200 + 60,000 − 15,000 = 105,200 = liabilities 45,500 + equity 59,700.
    balances: {
      cash: usd(50000), accountsReceivable: usd(5000), inventory: usd(4000), prepaidExpenses: usd(1200), propertyPlantEquipment: usd(60000),
      accumulatedDepreciation: usd(15000), accountsPayable: usd(3000), interestPayable: usd(500), dividendsPayable: usd(2000),
      notesPayableCurrent: usd(10000), notesPayableNoncurrent: usd(30000), commonStockAndApic: usd(50000), retainedEarnings: usd(9700),
    },
    assets: [{ id: 'oa1', cost: usd(60000), accumulatedDepreciation: usd(15000), salvage: usd(5000), remainingLifeMonths: 40 }],
    loans: [{ id: 'ol1', current: usd(10000), noncurrent: usd(30000), annualRate: 0.07, accruedInterest: usd(500) }],
    prepaids: [{ id: 'op1', remaining: usd(1200), remainingMonths: 6 }],
    dividends: [{ id: 'od1', unpaid: usd(2000) }],
  };
  function fresh(rich: boolean): O {
    const o: O = {
      cash: usd(100000), ar: 0, inv: 0, prepaid: 0, ppe: 0, ad: 0, ap: 0, intPay: 0, divPay: 0, notesC: 0, notesN: 0, stock: usd(100000), re0: 0,
      rev: 0, cogs: 0, dep: 0, opex: 0, int: 0, taxPaid: 0, divDecl: 0, opCash: 0, invCash: 0, finCash: 0, noncashInv: 0,
      assets: new Map(), loans: new Map(), prepaids: new Map(), divs: new Map(),
    };
    if (!rich) return o;
    Object.assign(o, { cash: usd(50000), ar: usd(5000), inv: usd(4000), prepaid: usd(1200), ppe: usd(60000), ad: usd(15000), ap: usd(3000),
      intPay: usd(500), divPay: usd(2000), notesC: usd(10000), notesN: usd(30000), stock: usd(50000), re0: usd(9700) });
    o.assets.set('oa1', { base: usd(40000), n: 40, taken: 0, period: 0, ad: usd(15000) });
    o.loans.set('ol1', { ppm: 70000, c: usd(10000), nc: usd(30000), acc: usd(500), peak: usd(40000), months: 0 });
    o.prepaids.set('op1', { base: usd(1200), n: 6, done: 0, rem: usd(1200) });
    o.divs.set('od1', { period: false, declared: 0, unpaid: usd(2000) });
    return o;
  }
  const share = (base: number, done: number, m: number, n: number) => Math.round((base * (done + m)) / n) - Math.round((base * done) / n);
  const pti = (o: O) => o.rev - o.cogs - o.dep - o.opex - o.int;
  const taxOf = (o: O, on: boolean, ppm: number) => (on ? Math.round((Math.max(0, pti(o)) * ppm) / 1e6) : 0);

  /** Applies a transaction; returns false where the approved rules reject it. */
  function oracle(o: O, t: Transaction, taxOn: boolean, ppm: number): boolean {
    switch (t.kind) {
      case 'issueEquity': o.cash += t.amount; o.stock += t.amount; o.finCash += t.amount; return true;
      case 'borrow':
        if (t.amount === 0) return true;
        o.cash += t.amount; o.finCash += t.amount;
        if (t.classification === 'current') o.notesC += t.amount; else o.notesN += t.amount;
        o.loans.set(t.id, { ppm: Math.round(t.annualRate * 1e6), c: t.classification === 'current' ? t.amount : 0, nc: t.classification === 'current' ? 0 : t.amount, acc: 0, peak: t.amount, months: 0 });
        return true;
      case 'repayDebt': {
        const l = o.loans.get(t.loanId); if (!l) return false;
        const k = t.portion === 'current' ? 'c' : 'nc';
        if (t.amount > l[k]) return false;
        l[k] -= t.amount; if (k === 'c') o.notesC -= t.amount; else o.notesN -= t.amount;
        o.cash -= t.amount; o.finCash -= t.amount; return true;
      }
      case 'reclassifyDebt': {
        const l = o.loans.get(t.loanId); if (!l || t.amount > l.nc) return false;
        l.nc -= t.amount; l.c += t.amount; o.notesN -= t.amount; o.notesC += t.amount; return true;
      }
      case 'accrueInterest': {
        const l = o.loans.get(t.loanId); if (!l || t.principal > l.peak || l.months + t.months > 12) return false;
        if (t.principal === 0 || t.months === 0) return true;
        const i = Math.round((t.principal * l.ppm * t.months) / 12e6);
        l.months += t.months; o.int += i;
        if (t.settlement === 'accrued') { l.acc += i; o.intPay += i; } else { o.cash -= i; o.opCash -= i; }
        return true;
      }
      case 'payInterest': {
        const l = o.loans.get(t.loanId); if (!l || t.amount > l.acc) return false;
        l.acc -= t.amount; o.intPay -= t.amount; o.cash -= t.amount; o.opCash -= t.amount; return true;
      }
      case 'purchaseEquipment':
        if (t.cost === 0) return true;
        o.ppe += t.cost;
        o.assets.set(t.id, { base: t.cost - t.salvage, n: t.usefulLifeYears * 12, taken: 0, period: 0, ad: 0 });
        if (t.payment === 'cash') { o.cash -= t.cost; o.invCash -= t.cost; return true; }
        o.noncashInv -= t.cost;
        if (t.loan.classification === 'current') o.notesC += t.cost; else o.notesN += t.cost;
        o.loans.set(t.id, { ppm: Math.round(t.loan.annualRate * 1e6), c: t.loan.classification === 'current' ? t.cost : 0, nc: t.loan.classification === 'current' ? 0 : t.cost, acc: 0, peak: t.cost, months: 0 });
        return true;
      case 'depreciate': {
        const a = o.assets.get(t.assetId); if (!a || a.taken + t.months > a.n || a.period + t.months > 12) return false;
        if (t.months === 0) return true;
        const d = share(a.base, a.taken, t.months, a.n);
        a.taken += t.months; a.period += t.months; a.ad += d; o.ad += d; o.dep += d; return true;
      }
      case 'purchaseInventory': o.inv += t.cost; if (t.payment === 'cash') { o.cash -= t.cost; o.opCash -= t.cost; } else o.ap += t.cost; return true;
      case 'paySupplier': if (t.amount > o.ap) return false; o.ap -= t.amount; o.cash -= t.amount; o.opCash -= t.amount; return true;
      case 'sale': if (t.costOfGoods > o.inv) return false; o.rev += t.price; o.cogs += t.costOfGoods; o.inv -= t.costOfGoods; if (t.payment === 'cash') { o.cash += t.price; o.opCash += t.price; } else o.ar += t.price; return true;
      case 'collectReceivable': if (t.amount > o.ar) return false; o.cash += t.amount; o.ar -= t.amount; o.opCash += t.amount; return true;
      case 'payOperatingExpense': o.opex += t.amount; o.cash -= t.amount; o.opCash -= t.amount; return true;
      case 'prepayExpense':
        if (t.amount === 0) return true;
        o.prepaid += t.amount; o.cash -= t.amount; o.opCash -= t.amount;
        o.prepaids.set(t.id, { base: t.amount, n: t.coverageMonths, done: 0, rem: t.amount }); return true;
      case 'recognizePrepaid': {
        const p = o.prepaids.get(t.prepaidId); if (!p || p.done + t.months > p.n) return false;
        if (t.months === 0) return true;
        const x = share(p.base, p.done, t.months, p.n);
        p.done += t.months; p.rem -= x; o.prepaid -= x; o.opex += x; return true;
      }
      case 'dividend':
        if (t.amount === 0) return true;
        o.divDecl += t.amount;
        if (t.settlement === 'paid') { o.cash -= t.amount; o.finCash -= t.amount; } else o.divPay += t.amount;
        o.divs.set(t.id, { period: true, declared: t.amount, unpaid: t.settlement === 'paid' ? 0 : t.amount }); return true;
      case 'payDividend': {
        const d = o.divs.get(t.declarationId); if (!d || t.amount > d.unpaid) return false;
        d.unpaid -= t.amount; o.divPay -= t.amount; o.cash -= t.amount; o.finCash -= t.amount; return true;
      }
      case 'payIncomeTax': {
        if (t.amount > Math.max(0, taxOf(o, taxOn, ppm) - o.taxPaid)) return false;
        o.taxPaid += t.amount; o.cash -= t.amount; o.opCash -= t.amount; return true;
      }
      case 'journal': {
        // Generated raw entries: a cash sale, inventory on account, a cash operating expense, a supplier payment.
        const a = t.lines[0].amount;
        if (t.memo === 'raw-sale') { o.cash += a; o.rev += a; o.opCash += a; }
        else if (t.memo === 'raw-inventory') { o.inv += a; o.ap += a; }
        else if (t.memo === 'raw-expense') { o.opex += a; o.cash -= a; o.opCash -= a; }
        else { if (a > o.ap) return false; o.ap -= a; o.cash -= a; o.opCash -= a; }
        return true;
      }
    }
  }

  const rand = mulberry32(20261216);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const amt = () => (rand() < 0.08 ? 0 : Math.floor(rand() * usd(60000)) + (rand() < 0.3 ? 0 : 1));
  /** An amount against an available balance: exactly it, part of it, 1¢ over, or unrelated. */
  const upTo = (x: number) => { const r = rand(); return r < 0.25 ? x : r < 0.6 ? Math.floor(rand() * (x + 1)) : r < 0.75 ? x + 1 : amt(); };
  const months = () => Math.floor(rand() * 13);
  const RATES = [0, 0.21, 0.25, 0.35, 0.065, 0.333333];
  const LOAN_RATES = [0, 0.05, 0.06, 0.075, 0.125];
  const cls = () => pick(['current', 'noncurrent'] as const);
  const idOf = <T,>(m: Map<string, T>) => (m.size === 0 || rand() < 0.05 ? 'nope' : pick([...m.keys()]));
  function randomTx(id: string, o: O, taxOn: boolean, ppm: number): Transaction {
    switch (Math.floor(rand() * 19)) {
      case 0: return { id, kind: 'issueEquity', amount: amt() };
      case 1: return { id, kind: 'borrow', amount: amt(), classification: cls(), annualRate: pick(LOAN_RATES) };
      case 2: { const l = idOf(o.loans); const portion = cls(); const x = o.loans.get(l); return { id, kind: 'repayDebt', loanId: l, portion, amount: upTo(x ? (portion === 'current' ? x.c : x.nc) : 0) }; }
      case 3: { const l = idOf(o.loans); return { id, kind: 'reclassifyDebt', loanId: l, amount: upTo(o.loans.get(l)?.nc ?? 0) }; }
      case 4: {
        const cost = amt(); const salvage = Math.floor(rand() * (cost + 1) * 0.2); const usefulLifeYears = 1 + Math.floor(rand() * 15);
        return rand() < 0.5 ? { id, kind: 'purchaseEquipment', cost, salvage, usefulLifeYears, payment: 'cash' }
          : { id, kind: 'purchaseEquipment', cost, salvage, usefulLifeYears, payment: 'credit', loan: { classification: cls(), annualRate: pick(LOAN_RATES) } };
      }
      case 5: return { id, kind: 'depreciate', assetId: idOf(o.assets), months: months() };
      case 6: return { id, kind: 'purchaseInventory', cost: amt(), payment: pick(['cash', 'account'] as const) };
      case 7: return { id, kind: 'paySupplier', amount: upTo(o.ap) };
      case 8: return { id, kind: 'sale', price: amt(), costOfGoods: upTo(o.inv), payment: pick(['cash', 'credit'] as const) };
      case 9: return { id, kind: 'collectReceivable', amount: upTo(o.ar) };
      case 10: return { id, kind: 'payOperatingExpense', amount: amt() };
      case 11: return { id, kind: 'prepayExpense', amount: amt(), coverageMonths: 1 + Math.floor(rand() * 12) };
      case 12: return { id, kind: 'recognizePrepaid', prepaidId: idOf(o.prepaids), months: months() };
      case 13: { const l = idOf(o.loans); return { id, kind: 'accrueInterest', loanId: l, principal: upTo(o.loans.get(l)?.peak ?? 0), months: months(), settlement: pick(['accrued', 'paid'] as const) }; }
      case 14: { const l = idOf(o.loans); return { id, kind: 'payInterest', loanId: l, amount: upTo(o.loans.get(l)?.acc ?? 0) }; }
      case 15: return { id, kind: 'dividend', amount: amt(), settlement: pick(['paid', 'declared'] as const) };
      case 16: { const d = idOf(o.divs); return { id, kind: 'payDividend', declarationId: d, amount: upTo(o.divs.get(d)?.unpaid ?? 0) }; }
      case 17: return { id, kind: 'payIncomeTax', amount: upTo(Math.max(0, taxOf(o, taxOn, ppm) - o.taxPaid)) };
      default: {
        const a = 1 + Math.floor(rand() * usd(5000));
        return pick<Transaction>([
          j(id, [{ account: 'cash', side: 'debit', amount: a, cashFlow: 'receiptsFromCustomers' }, { account: 'revenue', side: 'credit', amount: a }], 'raw-sale'),
          j(id, [{ account: 'inventory', side: 'debit', amount: a }, { account: 'accountsPayable', side: 'credit', amount: a }], 'raw-inventory'),
          j(id, [{ account: 'operatingExpense', side: 'debit', amount: a }, { account: 'cash', side: 'credit', amount: a, cashFlow: 'paymentsForOperatingExpenses' }], 'raw-expense'),
          j(id, [{ account: 'accountsPayable', side: 'debit', amount: a }, { account: 'cash', side: 'credit', amount: a, cashFlow: 'paymentsToSuppliers' }], 'raw-supplier'),
        ]);
      }
    }
  }
  function invalidTx(id: string): Transaction {
    return pick<Transaction>([
      j(id, [{ account: 'cash', side: 'debit', amount: 500, cashFlow: 'proceedsFromIssuingShares' }, { account: 'commonStockAndApic', side: 'credit', amount: 499 }]),
      j(id, [{ account: 'cash', side: 'debit', amount: 500, cashFlow: 'proceedsFromBorrowing' }, { account: 'revenue', side: 'credit', amount: 500 }]),
      j(id, [{ account: 'propertyPlantEquipment', side: 'debit', amount: 500, ref: 'x' }, { account: 'cash', side: 'credit', amount: 500, cashFlow: 'purchaseOfEquipment' }]),
      j(id, [{ account: 'incomeTaxExpense', side: 'debit', amount: 500 }, { account: 'cash', side: 'credit', amount: 500, cashFlow: 'incomeTaxesPaid' }]),
      // A fictitious cash flow: "received from customers" with no revenue or receivable behind it.
      j(id, [{ account: 'cash', side: 'debit', amount: 500, cashFlow: 'receiptsFromCustomers' }, { account: 'commonStockAndApic', side: 'credit', amount: 500 }]),
      // An inflow line on a cash credit.
      j(id, [{ account: 'revenue', side: 'debit', amount: 500 }, { account: 'cash', side: 'credit', amount: 500, cashFlow: 'receiptsFromCustomers' }]),
      { id, kind: 'issueEquity', amount: -500 },
      borrowN(id, 0.5),
      equip(id, 100, 3, 101),
      { id, kind: 'depreciate', assetId: 'no-such-asset', months: 1 },
      { id, kind: 'recognizePrepaid', prepaidId: 'op1', months: 13 },
      { id, kind: 'payDividend', declarationId: 'od1', amount: -1 },
      { id, kind: 'prepayExpense', amount: 100, coverageMonths: 0 },
      { id, kind: 'borrow', amount: 100, classification: 'longTerm' as 'current', annualRate: 0.05 },
    ]);
  }

  const SEQUENCES = 300;
  const LENGTH = 30;
  let states = 0, accepted = 0, rejectedValid = 0, invalidRejected = 0, invalidTried = 0, richSeqs = 0;
  let invariantFailures = 0, oracleMismatch = 0, rejectionMutated = 0, oracleDisagreeOnRejection = 0, warningsSeen = 0, replayMismatch = 0;
  const ruleCodes = new Set<string>();
  const mismatchExamples: string[] = [];
  for (let s = 0; s < SEQUENCES; s++) {
    const taxOn = s % 2 === 1;
    const rich = s % 5 === 4;
    if (rich) richSeqs++;
    const rate = pick(RATES);
    const ppm = Math.round(rate * 1e6);
    const settings = taxOn ? TAX(rate) : DEFAULT_SETTINGS;
    const opening = rich ? RICH : DEFAULT_OPENING;
    let state = ledger(opening, settings);
    const o = fresh(rich);
    const posted: Transaction[] = [];
    for (let k = 0; k < LENGTH; k++) {
      const bad = rand() < 0.1;
      const tx = bad ? invalidTx(`s${s}k${k}`) : randomTx(`s${s}k${k}`, o, taxOn, ppm);
      posted.push(tx);
      const before = json(state);
      const r = postTransaction(state, tx);
      if (bad) {
        invalidTried++;
        if (r.status === 'rejected') invalidRejected++;
        else if (mismatchExamples.length < 3) mismatchExamples.push(`invalid accepted: ${json(tx)}`);
        if (r.state !== state || json(r.state) !== before) rejectionMutated++;
        continue;
      }
      const expectOk = oracle(o, tx, taxOn, ppm);
      if ((r.status === 'accepted') !== expectOk) { oracleDisagreeOnRejection++; if (mismatchExamples.length < 3) mismatchExamples.push(`${tx.id} ${tx.kind} oracle ${expectOk} ${json(codes(r))}`); }
      if (r.status === 'rejected') { rejectedValid++; codes(r).forEach((c) => ruleCodes.add(c)); if (r.state !== state || json(r.state) !== before) rejectionMutated++; continue; }
      accepted++;
      state = r.state;
      states++;
      fingerprint(state.report);
      warningsSeen += r.warnings.filter((w) => w.code === 'NEGATIVE_CASH').length;
      const rep = state.report;
      if (!allOk(rep)) invariantFailures++;
      // Oracle statements.
      const tax = taxOf(o, taxOn, ppm);
      const ni = pti(o) - tax;
      const taxPay = Math.max(0, tax - o.taxPaid);
      const taxRecv = Math.max(0, o.taxPaid - tax);
      const curA = o.cash + o.ar + o.inv + o.prepaid + taxRecv;
      const curL = o.ap + o.intPay + taxPay + o.divPay + o.notesC;
      const periodDivs = [...o.divs.values()].filter((d) => d.period);
      const b = rep.balances;
      const checks: [string, number, number][] = [
        ['cash', b.cash, o.cash], ['ar', b.accountsReceivable, o.ar], ['inventory', b.inventory, o.inv], ['prepaid', b.prepaidExpenses, o.prepaid],
        ['taxRecv', b.incomeTaxReceivable, taxRecv], ['ppe', b.propertyPlantEquipment, o.ppe], ['ad', b.accumulatedDepreciation, o.ad],
        ['ap', b.accountsPayable, o.ap], ['intPay', b.interestPayable, o.intPay], ['taxPay', b.incomeTaxPayable, taxPay], ['divPay', b.dividendsPayable, o.divPay],
        ['notesC', b.notesPayableCurrent, o.notesC], ['notesN', b.notesPayableNoncurrent, o.notesN], ['stock', b.commonStockAndApic, o.stock],
        ['reLedger', b.retainedEarnings, o.re0 - o.divDecl], ['rev', b.revenue, o.rev], ['cogs', b.costOfGoodsSold, o.cogs], ['dep', b.depreciationExpense, o.dep],
        ['opex', b.operatingExpense, o.opex], ['int', b.interestExpense, o.int], ['taxExp', b.incomeTaxExpense, tax],
        ['pti', rep.incomeStatement.pretaxIncome, pti(o)], ['ni', rep.incomeStatement.netIncome, ni],
        ['curA', rep.balanceSheet.totalCurrentAssets, curA], ['ncA', rep.balanceSheet.totalNoncurrentAssets, o.ppe - o.ad],
        ['curL', rep.balanceSheet.totalCurrentLiabilities, curL], ['ncL', rep.balanceSheet.totalNoncurrentLiabilities, o.notesN],
        ['equity', rep.balanceSheet.totalEquity, o.stock + o.re0 + ni - o.divDecl], ['re', bs(rep, 'retainedEarnings'), o.re0 + ni - o.divDecl],
        ['opCash', rep.cashFlow.operatingDirect.total, o.opCash], ['opIndirect', rep.cashFlow.operatingIndirect.total, o.opCash],
        ['invCash', rep.cashFlow.investing.total, o.invCash], ['finCash', rep.cashFlow.financing.total, o.finCash],
        ['noncashInv', rep.cashFlow.noncash.investing, o.noncashInv], ['closingCash', rep.cashFlow.closingCash, o.cash],
        ['divDeclared', rep.cashFlow.dividends.declared, o.divDecl], ['divUnpaid', rep.cashFlow.dividends.unpaidAtEnd, periodDivs.reduce((t, d) => t + d.unpaid, 0)],
      ];
      // Every record, value by value.
      for (const a of rep.subledgers.assets) { const x = o.assets.get(a.id); checks.push([`asset ${a.id}`, a.accumulatedDepreciation * 1000 + a.monthsTaken, x ? x.ad * 1000 + x.taken : NaN]); }
      for (const l of rep.subledgers.loans) { const x = o.loans.get(l.id); checks.push([`loan ${l.id}`, json([l.current, l.noncurrent, l.accruedInterest, l.interestMonths]) === json(x ? [x.c, x.nc, x.acc, x.months] : []) ? 1 : 0, 1]); }
      for (const p of rep.subledgers.prepaids) { const x = o.prepaids.get(p.id); checks.push([`prepaid ${p.id}`, p.remaining * 100 + p.monthsRecognized, x ? x.rem * 100 + x.done : NaN]); }
      for (const d of rep.subledgers.dividends) { const x = o.divs.get(d.id); checks.push([`dividend ${d.id}`, d.unpaid, x ? x.unpaid : NaN]); }
      checks.push(['record counts', rep.subledgers.assets.length * 1e6 + rep.subledgers.loans.length * 1e4 + rep.subledgers.prepaids.length * 100 + rep.subledgers.dividends.length,
        o.assets.size * 1e6 + o.loans.size * 1e4 + o.prepaids.size * 100 + o.divs.size]);
      for (const [name, got, want] of checks) {
        if (got !== want) { oracleMismatch++; if (mismatchExamples.length < 3) mismatchExamples.push(`${tx.id} ${name}: engine ${got}, oracle ${want}`); }
      }
    }
    // Reconstructibility: replaying the whole list (rejections included) gives the same state, records and all.
    const rr = replay({ opening, settings, transactions: posted });
    if (!rr.ok || json(rr.final) !== json(state)) replayMismatch++;
  }
  if (mismatchExamples.length) console.log('    examples:', mismatchExamples.join(' | '));
  console.log(`    ${SEQUENCES} sequences × ${LENGTH} (${richSeqs} from an opening position with records): ${accepted} accepted, ${rejectedValid} rejected by rule, ${invalidRejected}/${invalidTried} invalid rejected, ${warningsSeen} negative-cash warnings`);
  console.log(`    rule rejections seen: ${[...ruleCodes].sort().join(', ')}`);
  say(`property: every invariant (18; 5E.3: was 15; 5E.2: was 12) holds in all ${states} accepted states`, states > 5000 && invariantFailures === 0);
  say('property: all 21 balances, statement subtotals, cash flows, dividend disclosure and every record equal the oracle', oracleMismatch === 0);
  say('property: the engine accepts and rejects exactly where the oracle does (available balances, linked records, period limits)', oracleDisagreeOnRejection === 0 && rejectedValid > 500);
  const EXPECTED_RULES = ['DEPRECIATION_EXCEEDS_DEPRECIABLE_COST', 'DEPRECIATION_PERIOD_EXCEEDED', 'DIVIDEND_PAYMENT_EXCEEDS_UNPAID', 'INSUFFICIENT_BALANCE',
    'INTEREST_PAYMENT_EXCEEDS_ACCRUED', 'INTEREST_PERIOD_EXCEEDED', 'INTEREST_PRINCIPAL_EXCEEDS_LOAN', 'INVENTORY_OVERSOLD', 'PAYABLE_OVERPAID',
    'PREPAID_RECOGNITION_EXCEEDS_REMAINING', 'RECEIVABLE_OVERCOLLECTED', 'RECLASSIFICATION_EXCEEDS_DEBT', 'REPAYMENT_EXCEEDS_DEBT', 'TAX_OVERPAID', 'UNKNOWN_RECORD'];
  say('property: the sequences exercised every available-balance and linked-record rule', EXPECTED_RULES.every((c) => ruleCodes.has(c)));
  say(`property: all ${invalidTried} injected invalid transactions are rejected`, invalidTried > 500 && invalidRejected === invalidTried);
  say('property: no rejection changed the state (same object, same content)', rejectionMutated === 0);
  say('property: replaying each sequence reconstructs the identical final state, records included', replayMismatch === 0);
  // Phase 5E.2: every accepted state of the 300 sequences, projected onto the pre-5E.2 report, hashed. The constant was
  // computed by this same code on the Phase 5D engine (commit 601ce63), before any engine change.
  const digest = legacyHash.digest('hex');
  console.log(`    legacy fingerprint over ${legacyStates} states: ${digest}`);
  say('regression: the pre-5E.2 projection of every accepted state is byte-identical to the Phase 5D engine (sha-256)', digest === LEGACY_DIGEST);
  say('property: the sequences exercised the negative-cash warning (negative cash is accepted, not rejected)', warningsSeen > 100);
}

// ---- H. immutability -----------------------------------------------------------------------------
h.section('H. immutability');
console.log('H. immutability of accepted and rejected states');
{
  const run = replay({ settings: TAX(0.25), transactions: YEAR });
  if (!run.ok) throw new Error('H: ledger failed');
  const st = run.final;
  say('state, report, balances, entries and lines are frozen',
    Object.isFrozen(st) && Object.isFrozen(st.report) && Object.isFrozen(st.report.balances) && Object.isFrozen(st.entries)
    && Object.isFrozen(st.entries[0]) && Object.isFrozen(st.entries[0].lines[0]) && Object.isFrozen(st.report.cashFlow.investing.lines)
    && Object.isFrozen(st.records) && Object.isFrozen(st.records.assets[0]) && Object.isFrozen(st.records.loans[0].accruals));
  let threw = false;
  try { (st.report.balances as Record<string, number>).cash = 1; } catch { threw = true; }
  say('writing to a balance throws (strict mode) and the balance is unchanged', threw && st.report.balances.cash === usd(161600));
  const prev = run.history[13].state;
  const prevJson = json(prev);
  postTransaction(prev, { id: 'z', kind: 'issueEquity', amount: usd(1) });
  say('posting from an earlier state leaves that state unchanged', json(prev) === prevJson);
  const tx: Transaction = { id: 'q', kind: 'sale', price: usd(10), costOfGoods: usd(4), payment: 'cash' };
  const txJson = json(tx);
  postTransaction(S0, tx);
  say('posting does not modify the transaction object', json(tx) === txJson);
}

// ---- I. rounding ---------------------------------------------------------------------------------
h.section('I. rounding in transactions');
console.log('I. rounding in transactions and tax');
{
  const depOf = (cost: number, salvage: number, years: number, months: number) => {
    // 5A: one depreciate transaction carrying the terms. 5B: buy the asset, then depreciate it.
    const s = postAll(S0, [equip('p', cost, years, salvage), { id: 'd', kind: 'depreciate', assetId: 'p', months }]);
    return s.report.balances.depreciationExpense;
  };
  say('10,000.00 over 3 years × 12/12 = 3,333.33', depOf(usd(10000), 0, 3, 12) === 333333);
  say('10,000.00 over 3 years × 7/12 = 1,944.44 (1,000,000 × 7 ÷ 36 = 194,444.4)', depOf(usd(10000), 0, 3, 7) === 194444);
  say('10,000.01 over 3 years × 6/12 = 1,666.67 (1,000,001 × 6 ÷ 36 = 166,666.83)', depOf(1000001, 0, 3, 6) === 166667);
  say('3¢ over 1 year × 6/12 = 1.5¢ → 2¢; 1¢ × 6/12 = 0.5¢ → 1¢ (half away from zero)', depOf(3, 0, 1, 6) === 2 && depOf(1, 0, 1, 6) === 1);
  say('salvage is deducted before prorating: (30,000 − 6,000) ÷ 4 = 6,000', depOf(usd(30000), usd(6000), 4, 12) === usd(6000));
  const taxOn = (rate: number, price: number) => postAll(ledger(DEFAULT_OPENING, TAX(rate)), [{ id: 's', kind: 'sale', price, costOfGoods: 0, payment: 'cash' }]).report;
  say('tax 50% on 3¢ = 1.5¢ → 2¢; NI 1¢', taxOn(0.5, 3).incomeStatement.totalIncomeTax === 2 && taxOn(0.5, 3).incomeStatement.netIncome === 1);
  say('tax 21% on 0.50 = 10.5¢ → 11¢; NI 39¢', taxOn(0.21, 50).incomeStatement.totalIncomeTax === 11 && taxOn(0.21, 50).incomeStatement.netIncome === 39);
  say('tax 21% on 1,234.57 = 259.2597 → 259.26', taxOn(0.21, 123457).incomeStatement.totalIncomeTax === 25926);
  // Tax is computed once on the period's pre-tax income, not per transaction: 3 sales of 1¢ at 50%
  // would be 3 × 1¢ = 3¢ if rounded per sale, but the period tax is round(1.5¢) = 2¢.
  const three = postAll(ledger(DEFAULT_OPENING, TAX(0.5)), [1, 2, 3].map((n) => ({ id: `s${n}`, kind: 'sale', price: 1, costOfGoods: 0, payment: 'cash' }) as Transaction)).report;
  say('tax is rounded once for the period: three 1¢ sales at 50% → 2¢, not 3¢', three.incomeStatement.totalIncomeTax === 2 && allOk(three));
  const dimes = postAll(S0, [1, 2, 3].map((n) => ({ id: `d${n}`, kind: 'sale', price: toCents(0.1) as number, costOfGoods: 0, payment: 'cash' }) as Transaction)).report;
  say('three sales of 0.10 total exactly 30¢ (no 0.30000000000000004)', dimes.incomeStatement.totalRevenue === 30 && dimes.balances.cash === usd(100000) + 30);
  say('a rate of 0.33333349 is held as 333,333 ppm: 1,000.00 × 33.3333% = 333.33', applyRatePpm(usd(1000), rateToPpm(0.33333349) as number) === 33333);
}

// ---- J. zero values ------------------------------------------------------------------------------
h.section('J. zero values');
console.log('J. zero values');
{
  const before = json(S0.report);
  const z = postTransaction(S0, { id: 'z', kind: 'issueEquity', amount: 0 });
  say('a zero-amount transaction is accepted with no entry and a "no accounting effect" note',
    z.status === 'accepted' && z.entries.length === 0 && warns(z).join() === 'NO_ACCOUNTING_EFFECT');
  say('…and leaves the accounting state unchanged (only its id is recorded)',
    z.status === 'accepted' && json(z.state.report) === before && z.state.entries.length === 0 && z.state.accepted.join() === 'z');
  const z2 = postTransaction(S0, { id: 'z2', kind: 'dividend', amount: 0, settlement: 'paid' });
  say('a zero dividend has no effect and declares nothing', z2.status === 'accepted' && z2.state.dividendsDeclared === 0 && json(z2.state.report) === before);
  const z3 = postTransaction(postAll(S0, [equip('p', usd(30000))]), { id: 'z3', kind: 'depreciate', assetId: 'p', months: 0 });
  say('depreciation for 0 months has no effect', z3.status === 'accepted' && z3.entries.length === 0);
  const s1 = postTransaction(S0, { id: 's', kind: 'sale', price: usd(1000), costOfGoods: 0, payment: 'cash' });
  say('a sale with zero cost writes only the revenue entry', s1.status === 'accepted' && s1.entries.length === 1 && s1.entries[0].lines.every((l) => l.account !== 'costOfGoodsSold'));
  // 5A: from S0 (no inventory), accepted with the oversold warning, inventory −500. 5B (decision 11): overselling is
  // rejected, so 500 of inventory is bought on account first; the sale then takes inventory to 0.
  const s2 = postTransaction(postAll(S0, [{ id: 'i', kind: 'purchaseInventory', cost: usd(500), payment: 'account' }]), { id: 's', kind: 'sale', price: 0, costOfGoods: usd(500), payment: 'credit' });
  say('a sale at zero price writes only the cost entry: NI −500, inventory 500 → 0',
    s2.status === 'accepted' && s2.entries.length === 1 && s2.state.report.incomeStatement.netIncome === usd(-500) && bs(s2.state.report, 'inventory') === 0);
  const t0 = ledger(DEFAULT_OPENING, TAX(0.25));
  say('tax on with zero pre-tax income: no tax entry, invariants hold', t0.report.journal.length === 0 && t0.report.incomeStatement.totalIncomeTax === 0 && allOk(t0.report));
  const zr = postTransaction(ledger(DEFAULT_OPENING, TAX(0)), { id: 's', kind: 'sale', price: usd(100), costOfGoods: 0, payment: 'cash' });
  say('tax on at 0%: no tax entry and NI = pre-tax income', zr.status === 'accepted' && zr.state.report.incomeStatement.netIncome === usd(100) && zr.state.report.journal.length === 1);
}

// ---- K. negative values --------------------------------------------------------------------------
h.section('K. negative values and warnings');
console.log('K. negative values and warnings');
{
  const loss = postTransaction(S0, { id: 'o', kind: 'payOperatingExpense', amount: usd(30000) });
  say('a net loss is accepted without a warning: NI −30,000, RE −30,000, equity 70,000',
    loss.status === 'accepted' && warns(loss).length === 0 && loss.state.report.incomeStatement.netIncome === usd(-30000)
    && bs(loss.state.report, 'retainedEarnings') === usd(-30000) && loss.state.report.balanceSheet.totalEquity === usd(70000));
  const neg = postTransaction(S0, { id: 'o', kind: 'payOperatingExpense', amount: usd(150000) });
  const nr = neg.state.report;
  say('negative cash is allowed with the overdraft warning (L1): cash −50,000',
    neg.status === 'accepted' && warns(neg).join() === 'NEGATIVE_CASH' && bs(nr, 'cash') === usd(-50000));
  say('negative equity is a legitimate result: assets −50,000 = liabilities 0 + equity −50,000; invariants hold',
    nr.balanceSheet.totalAssets === usd(-50000) && nr.balanceSheet.totalEquity === usd(-50000) && allOk(nr));
  say('the trial balance puts negative cash in the credit column (50,000)', nr.trialBalance.rows[0].credit === usd(50000) && nr.trialBalance.rows[0].debit === 0);
  const up = postTransaction(neg.state, { id: 'e', kind: 'issueEquity', amount: usd(10000) });
  say('an existing overdraft does not warn again when cash rises (−40,000)', up.status === 'accepted' && warns(up).length === 0 && bs(up.state.report, 'cash') === usd(-40000));
  const down = postTransaction(up.state, { id: 'o2', kind: 'payOperatingExpense', amount: 1 });
  say('…but warns again when it falls further', warns(down).join() === 'NEGATIVE_CASH');
  // 5A: the next five cases were accepted with warnings (receivables −500, inventory −5,000, payables −100, tax payable
  // −100, net PP&E −10,000). 5B (decisions 3, 5 and 11) rejects each of them; the boundary (exactly the balance) is accepted.
  const over = postAll(S0, [{ id: 's', kind: 'sale', price: usd(1000), costOfGoods: 0, payment: 'credit' }]);
  rejects('collecting 1,500 when 1,000 is receivable (§5.7, decision 11)', over, { id: 'c', kind: 'collectReceivable', amount: usd(1500) }, 'RECEIVABLE_OVERCOLLECTED');
  const oc = postTransaction(over, { id: 'c', kind: 'collectReceivable', amount: usd(1000) });
  say('collecting exactly the 1,000 receivable is accepted: receivables 0', oc.status === 'accepted' && warns(oc).length === 0 && bs(oc.state.report, 'accountsReceivable') === 0 && allOk(oc.state.report));
  rejects('selling goods costing 5,000 with no inventory (§5.6, decision 11)', S0, { id: 's', kind: 'sale', price: usd(9000), costOfGoods: usd(5000), payment: 'cash' }, 'INVENTORY_OVERSOLD');
  rejects('paying a supplier 100 when nothing is owed (decision 3)', S0, { id: 'p', kind: 'paySupplier', amount: usd(100) }, 'PAYABLE_OVERPAID');
  rejects('paying 100 of tax with none accrued (decision 3)', S0, { id: 't', kind: 'payIncomeTax', amount: usd(100) }, 'TAX_OVERPAID');
  // Opening asset: cost 10,000, no accumulated depreciation, 6 months of life left; 7 months would go beyond cost.
  const short = ledger({ balances: { cash: usd(90000), propertyPlantEquipment: usd(10000), commonStockAndApic: usd(100000) }, assets: [{ id: 'oa', cost: usd(10000), accumulatedDepreciation: 0, salvage: 0, remainingLifeMonths: 6 }] });
  rejects('depreciating 7 months of an asset with 6 left (decision 5)', short, { id: 'd', kind: 'depreciate', assetId: 'oa', months: 7 }, 'DEPRECIATION_EXCEEDS_DEPRECIABLE_COST');
  const dv = postTransaction(S0, { id: 'dv', kind: 'dividend', amount: usd(5000), settlement: 'declared' });
  say('a dividend beyond retained earnings is accepted without a warning (no legal-restriction check, §5.10)',
    dv.status === 'accepted' && warns(dv).length === 0 && bs(dv.state.report, 'retainedEarnings') === usd(-5000));

  const T25 = ledger(DEFAULT_OPENING, TAX(0.25));
  const tl = postTransaction(T25, { id: 'o', kind: 'payOperatingExpense', amount: usd(10000) });
  say('tax on with a loss: tax 0, no benefit (L3); NI = pre-tax −10,000',
    tl.status === 'accepted' && tl.state.report.incomeStatement.totalIncomeTax === 0 && tl.state.report.incomeStatement.netIncome === usd(-10000) && allOk(tl.state.report));
  const tp2 = postTransaction(tl.state, { id: 's', kind: 'sale', price: usd(30000), costOfGoods: 0, payment: 'cash' });
  // Period pre-tax income −10,000 + 30,000 = 20,000; tax 25% = 5,000 (not 7,500 on the sale alone).
  say('a later profit is taxed on the period: (−10,000 + 30,000) × 25% = 5,000; NI 15,000',
    tp2.status === 'accepted' && tp2.state.report.incomeStatement.totalIncomeTax === usd(5000) && tp2.state.report.incomeStatement.netIncome === usd(15000));
  const back = postTransaction(tp2.state, { id: 'o2', kind: 'payOperatingExpense', amount: usd(25000) });
  say('when the period turns to a loss again the tax entry disappears (tax 0, payable 0)',
    back.status === 'accepted' && back.state.report.incomeStatement.totalIncomeTax === 0 && bs(back.state.report, 'incomeTaxPayable') === 0
    && !back.state.report.journal.some((e) => e.id === INCOME_TAX_ENTRY_ID));
}

// ---- L. replay ---------------------------------------------------------------------------------
h.section('L. history, replay and determinism');
console.log('L. transaction history, replay and determinism');
{
  const r1 = replay({ settings: TAX(0.25), transactions: YEAR });
  const r2 = replay({ settings: TAX(0.25), transactions: YEAR });
  if (!r1.ok || !r2.ok) throw new Error('L: ledger failed');
  say('replaying the same inputs twice gives identical histories', json(r1) === json(r2));
  const r3 = replay({ settings: TAX(0.25), transactions: JSON.parse(json(YEAR)) });
  say('a JSON round trip of the transaction list replays identically', r3.ok && json(r3.final) === json(r1.final));
  let prefixOk = true;
  for (let k = 0; k <= YEAR.length; k++) {
    const p = replay({ settings: TAX(0.25), transactions: YEAR.slice(0, k) });
    if (!p.ok || json(p.final) !== json(stateAt(r1, k))) prefixOk = false;
  }
  say('for every k, the state after step k equals replaying the first k transactions', prefixOk);
  say('stateAt(0) is the opening position; stateAt(n) is the final state',
    json(stateAt(r1, 0)) === json(ledger(DEFAULT_OPENING, TAX(0.25))) && stateAt(r1, YEAR.length) === r1.final);
  let threw = false; try { stateAt(r1, YEAR.length + 1); } catch { threw = true; }
  say('stateAt outside the history throws', threw);
  const seq = postAll(ledger(DEFAULT_OPENING, TAX(0.25)), YEAR);
  say('replay equals posting the same transactions one by one', json(seq) === json(r1.final));
  say('history records each step with its entries; t05 (a sale) has two entries', r1.history.length === 15 && r1.history[4].entries.length === 2 && r1.history[4].entries[0].id === 't05#1');

  // A rejected step keeps the previous state object.
  const withBad: Transaction[] = [...YEAR.slice(0, 3), { id: 'bad', kind: 'repayDebt', loanId: 't02', portion: 'noncurrent', amount: usd(1e6) }, ...YEAR.slice(3)];
  const rb = replay({ settings: TAX(0.25), transactions: withBad });
  say('a rejected step is recorded with its errors and the state does not move', rb.ok && rb.history[3].status === 'rejected'
    && rb.history[3].errors[0].code === 'REPAYMENT_EXCEEDS_DEBT' && rb.history[3].state === rb.history[2].state);
  say('a rejected step changes nothing downstream: final state equals the run without it',
    rb.ok && json(rb.final.report) === json(r1.final.report));

  // Editing an earlier transaction can make a later one invalid; replay decides it deterministically.
  const edited = YEAR.map((t) => (t.id === 't02' ? { ...t, amount: usd(5000) } as Transaction : t));
  const re = replay({ settings: TAX(0.25), transactions: edited });
  // 5A: one rejection (t12). 5B: interest t11 is linked to the loan too, and its 40,000 principal exceeds the
  // 5,000 borrowed (INTEREST_PRINCIPAL_EXCEEDS_LOAN), so two linked transactions are rejected: t11 and t12.
  say('editing the loan to 5,000 makes the 40,000 interest and the 10,000 repayment invalid; both are rejected, everything else posts',
    re.ok && re.history.filter((x) => x.status === 'rejected').map((x) => x.transaction.id).join() === 't11,t12'
    && re.history.find((x) => x.transaction.id === 't11')?.errors[0].code === 'INTEREST_PRINCIPAL_EXCEEDS_LOAN'
    && re.history.find((x) => x.transaction.id === 't12')?.errors[0].code === 'REPAYMENT_EXCEEDS_DEBT'
    && allOk(re.final.report));
  const reordered = [YEAR[11], ...YEAR.filter((t) => t.id !== 't12')];
  const ro = replay({ settings: TAX(0.25), transactions: reordered });
  say('moving the repayment before the loan rejects it (no debt yet)', ro.ok && ro.history[0].status === 'rejected');
  const deleted = YEAR.filter((t) => t.id !== 't08');
  const rd = replay({ settings: TAX(0.25), transactions: deleted });
  say('deleting a transaction gives the statements of the list without it; invariants hold',
    rd.ok && rd.final.report.incomeStatement.totalRevenue === usd(18000) && allOk(rd.final.report));
  // Two independent transactions in either order: same statements, different journal order.
  const ab = replay({ transactions: [YEAR[0], YEAR[1]] });
  const ba = replay({ transactions: [YEAR[1], YEAR[0]] });
  say('independent transactions commute: same balances and statements in either order',
    ab.ok && ba.ok && json(ab.final.report.balances) === json(ba.final.report.balances)
    && json(ab.final.report.balanceSheet) === json(ba.final.report.balanceSheet) && json(ab.final.report.cashFlow.financing) === json(ba.final.report.cashFlow.financing));
  const dup = replay({ transactions: [YEAR[0], { ...YEAR[1], id: 't01' } as Transaction] });
  say('a repeated id in a list is rejected the second time', dup.ok && dup.history[1].status === 'rejected' && dup.history[1].errors[0].code === 'DUPLICATE_ID');
  say('replay reconstructs the records exactly: the same assets, loans and declarations as posting one by one',
    json(r1.final.records) === json(seq.records) && json(r1.final.report.subledgers) === json(seq.records));
  const badOpen = replay({ opening: { cash: 1 }, transactions: YEAR });
  say('replay with an invalid opening position fails as a whole, with no history', !badOpen.ok && badOpen.errors[0].code === 'OPENING_UNBALANCED');
}

// ---- M. reconciliation and tamper detection --------------------------------------------------------
h.section('M. statement reconciliation');
console.log('M. statement reconciliation; the invariant checker detects tampering');
{
  const run = replay({ settings: TAX(0.25), transactions: YEAR });
  if (!run.ok) throw new Error('M: ledger failed');
  const r = run.final.report;
  const s = run.final.settings;
  // 5A: 13 and 19. 5B: + income tax receivable and the second notes account = 15 and 21.
  say('the balance sheet lists all 15 balance sheet accounts in chart order; the trial balance all 21',
    // 5E.2: was ACCOUNTS.filter(BS) (all 15 then); the Tier 1 accounts are listed only once used, and this business uses none.
    json(r.balanceSheet.assets.concat(r.balanceSheet.liabilities, r.balanceSheet.equity).map((l) => l.key)) === json(ACCOUNTS.filter((a) => a.statement === 'BS' && !a.optional).map((a) => a.id))
    && r.trialBalance.rows.length === 21);
  // 5E.2: was CASH_FLOW_LINES.length (10 then); the five Tier 1 lines are listed only once used.
  say('the cash flow statement lists every defined line, by activity',
    r.cashFlow.operatingDirect.lines.length + r.cashFlow.investing.lines.length + r.cashFlow.financing.lines.length === CASH_FLOW_LINES.filter((l) => !l.optional).length);
  say('retained earnings on the balance sheet = closing retained earnings in the reconciliation', bs(r, 'retainedEarnings') === r.retainedEarnings.closing);
  say('ending cash on the cash flow statement = cash on the balance sheet = cash in the trial balance',
    r.cashFlow.closingCash === bs(r, 'cash') && r.trialBalance.rows[0].debit === r.cashFlow.closingCash);
  // 5E.2: was 12.
  // 5E.3: was 15.
  say('the untampered report passes all 18 invariants', checkInvariants(r, s).length === 18 && checkInvariants(r, s).every((i) => i.ok));

  const tamper = (f: (x: Report) => void) => { const c = JSON.parse(json(r)) as Report; f(c); return checkInvariants(c, s).filter((i) => !i.ok).map((i) => i.id); };
  say('a changed total assets breaks statement arithmetic and the accounting equation',
    (() => { const f = tamper((x) => { x.balanceSheet.totalAssets += 1; }); return f.includes('statement-arithmetic') && f.includes('accounting-equation'); })());
  say('a changed cash line on the balance sheet breaks the cash link', tamper((x) => { x.balanceSheet.assets[0].amount += 100; x.balanceSheet.totalAssets += 100; x.balanceSheet.equity[0].amount += 100; x.balanceSheet.totalEquity += 100; x.balanceSheet.totalLiabilitiesAndEquity += 100; }).includes('cash-link'));
  say('a changed net income breaks the earnings link', tamper((x) => { x.retainedEarnings.netIncome += 1; }).includes('earnings-link'));
  say('a dividend not reflected in the reconciliation breaks the earnings link', tamper((x) => { x.retainedEarnings.dividendsDeclared += 1; x.retainedEarnings.closing -= 1; }).includes('earnings-link'));
  say('a changed direct operating line breaks method agreement', tamper((x) => { x.cashFlow.operatingDirect.lines[0].amount += 1; x.cashFlow.operatingDirect.total += 1; }).includes('method-agreement'));
  say('a changed investing total breaks the category totals', tamper((x) => { x.cashFlow.investing.lines[0].amount -= 1; x.cashFlow.investing.total -= 1; }).includes('category-totals'));
  say('a one-sided noncash disclosure breaks noncash neutrality', tamper((x) => { x.cashFlow.noncash.investing -= 1; }).includes('noncash-neutral'));
  say('a wrong tax expense breaks the tax rule', tamper((x) => { x.incomeStatement.incomeTax[0].amount += 1; x.incomeStatement.totalIncomeTax += 1; x.incomeStatement.netIncome -= 1; }).includes('income-tax'));
  say('a journal line changed on one side breaks balanced entries', tamper((x) => { (x.journal[0].lines[0] as { amount: number }).amount += 1; }).includes('balanced-entries'));
  say('an unequal trial balance is detected', tamper((x) => { x.trialBalance.rows[0].debit += 1; x.trialBalance.totalDebits += 1; }).includes('trial-balance'));
  say('a non-integer amount is detected', tamper((x) => { x.cashFlow.netChange += 0.5; }).includes('safe-integers'));
  say('an asset record that disagrees with the ledger breaks subledger reconciliation',
    tamper((x) => { x.subledgers.assets[0].accumulatedDepreciation += 1; }).includes('subledger-reconciliation'));
  say('a loan record moved between current and noncurrent breaks subledger reconciliation',
    tamper((x) => { x.subledgers.loans[0].noncurrent -= 100; x.subledgers.loans[0].current += 100; }).includes('subledger-reconciliation'));
  say('a journal line naming the wrong record breaks subledger reconciliation (totals still agree)',
    tamper((x) => { const e = x.journal.find((y) => y.id === 't10#1'); (e!.lines[1] as { ref?: string }).ref = 't14'; }).includes('subledger-reconciliation'));
  say('shifting 1¢ from the noncurrent to the current asset subtotal (total unchanged) breaks statement arithmetic',
    tamper((x) => { x.balanceSheet.totalCurrentAssets += 1; x.balanceSheet.totalNoncurrentAssets -= 1; }).includes('statement-arithmetic'));
  say('a current liabilities subtotal that does not add up breaks statement arithmetic',
    tamper((x) => { x.balanceSheet.totalCurrentLiabilities += 1; x.balanceSheet.totalNoncurrentLiabilities -= 1; }).includes('statement-arithmetic'));
}

// ---- N. purity -------------------------------------------------------------------------------------
h.section('N. engine purity');
console.log('N. engine purity (source checks)');
{
  const dir = 'src/lib/accounting';
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
  const src = files.map((f) => readFileSync(`${dir}/${f}`, 'utf8')).join('\n');
  const code = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  // 5A: six modules. 5B adds balances.ts (balances from lines) and records.ts (subledger records).
  // 5E.3: was eight modules (no depreciation.ts or inventory.ts).
  say('the engine is ten modules plus an index', files.sort().join() === 'balances.ts,chart.ts,depreciation.ts,index.ts,inventory.ts,journal.ts,ledger.ts,money.ts,records.ts,statements.ts,transactions.ts');
  say('no React, DOM or storage in the engine', !/from ['"]react/.test(code) && !/\b(document|window|localStorage|sessionStorage)\b/.test(code));
  say('no clock and no randomness in the engine', !/\bDate\b/.test(code) && !/Math\.random/.test(code) && !/performance\.now/.test(code));
  say('the engine imports nothing outside its own folder', !/from ['"]\.\.\//.test(code));
  say('no floating-point tolerance in the engine (exact cents only)', !/\b1e-\d/.test(code) && !/EPSILON/.test(code));
}

// ---- O. Phase 5B transaction mechanics ----------------------------------------------------------
h.section('O. Phase 5B transaction mechanics');
console.log('O. Phase 5B transaction mechanics (hand calculations from cash 100,000 / shares 100,000 unless stated)');
{
  const ok = (r: PostResult) => r.status === 'accepted' && allOk(r.state.report);
  const post = (st: LedgerState, tx: Transaction) => { const r = postTransaction(st, tx); if (r.status !== 'accepted') throw new Error(`O: ${tx.id} ${json(r.errors)}`); return r; };

  // ---- O1 depreciation linked to identifiable assets (decision 5)
  console.log('  O1 depreciation linked to assets');
  // Asset A: 36,000, salvage 6,000, 5 years → base 30,000 over 60 months. Asset B: 12,000, 3 years.
  const D0 = postAll(S0, [equip('A', usd(36000), 5, usd(6000)), equip('B', usd(12000), 3)]);
  // 7 months: round(3,000,000 × 7 ÷ 60) = 350,000 → 3,500.00.
  const d1 = post(D0, { id: 'd1', kind: 'depreciate', assetId: 'A', months: 7 });
  say('A for 7 months: 30,000 × 7/60 = 3,500; asset B untouched', bs(d1.state.report, 'accumulatedDepreciation') === usd(-3500)
    && d1.state.records.assets[0].accumulatedDepreciation === usd(3500) && d1.state.records.assets[1].accumulatedDepreciation === 0 && ok(d1));
  // 5 more months: cumulative round(3,000,000 × 12 ÷ 60) = 600,000; this step 600,000 − 350,000 = 250,000.
  const d2 = post(d1.state, { id: 'd2', kind: 'depreciate', assetId: 'A', months: 5 });
  say('A for 5 more months: 6,000 cumulative − 3,500 = 2,500; 12 of 60 months taken; net book value 30,000',
    d2.state.report.balances.depreciationExpense === usd(6000) && d2.state.records.assets[0].monthsTaken === 12
    && d2.state.records.assets[0].cost - d2.state.records.assets[0].accumulatedDepreciation === usd(30000));
  rejects('a 13th month of depreciation on A in one period', d2.state, { id: 'd3', kind: 'depreciate', assetId: 'A', months: 1 }, 'DEPRECIATION_PERIOD_EXCEEDED');
  const dB = post(d2.state, { id: 'd4', kind: 'depreciate', assetId: 'B', months: 12 });
  say('B for 12 months: 12,000 ÷ 3 = 4,000; total depreciation 10,000; indirect add-back 10,000',
    dB.state.report.balances.depreciationExpense === usd(10000) && wc(dB.state.report, 'accumulatedDepreciation') === usd(10000) && ok(dB));
  rejects('depreciating an asset that does not exist', D0, { id: 'd5', kind: 'depreciate', assetId: 'Z', months: 1 }, 'UNKNOWN_RECORD');
  // Cumulative rounding to the end of life: opening asset 10.00 with 3 months left.
  // round(1,000/3) = 333; round(2,000/3) = 667 → 334; 1,000 − 667 = 333; total exactly 1,000.
  const E0 = ledger({ balances: { cash: usd(100000) - 1000, propertyPlantEquipment: 1000, commonStockAndApic: usd(100000) }, assets: [{ id: 'e', cost: 1000, accumulatedDepreciation: 0, salvage: 0, remainingLifeMonths: 3 }] });
  const e1 = post(E0, { id: 'e1', kind: 'depreciate', assetId: 'e', months: 1 });
  const e2 = post(e1.state, { id: 'e2', kind: 'depreciate', assetId: 'e', months: 1 });
  const e3 = post(e2.state, { id: 'e3', kind: 'depreciate', assetId: 'e', months: 1 });
  say('cumulative rounding: 3.33 + 3.34 + 3.33 = exactly 10.00 (per-month rounding would give 9.99)',
    e1.entries[0].lines[0].amount === 333 && e2.entries[0].lines[0].amount === 334 && e3.entries[0].lines[0].amount === 333
    && e3.state.report.balances.accumulatedDepreciation === 1000);
  rejects('depreciating a fully depreciated asset', e3.state, { id: 'e4', kind: 'depreciate', assetId: 'e', months: 1 }, 'DEPRECIATION_EXCEEDS_DEPRECIABLE_COST');
  // Opening asset: cost 50,000, AD 20,000, salvage 5,000, 50 months left → remaining depreciable 25,000; 12 months = 6,000.
  const F0 = ledger({ balances: { cash: usd(70000), propertyPlantEquipment: usd(50000), accumulatedDepreciation: usd(20000), commonStockAndApic: usd(100000) },
    assets: [{ id: 'f', cost: usd(50000), accumulatedDepreciation: usd(20000), salvage: usd(5000), remainingLifeMonths: 50 }] });
  const f1 = post(F0, { id: 'f1', kind: 'depreciate', assetId: 'f', months: 12 });
  say('opening asset (carrying 30,000, salvage 5,000, 50 months): 25,000 × 12/50 = 6,000; AD 26,000; carrying 24,000',
    f1.state.report.balances.depreciationExpense === usd(6000) && f1.state.records.assets[0].accumulatedDepreciation === usd(26000)
    && bs(f1.state.report, 'propertyPlantEquipment') + bs(f1.state.report, 'accumulatedDepreciation') === usd(24000) && ok(f1));
  const g1 = post(postAll(S0, [equip('G', usd(5000), 2, usd(5000))]), { id: 'g1', kind: 'depreciate', assetId: 'G', months: 12 });
  say('salvage equal to cost: nothing to depreciate, no entry, the 12 months are still used',
    g1.entries.length === 0 && g1.state.records.assets[0].monthsTaken === 12 && g1.state.report.balances.depreciationExpense === 0);

  // ---- O2 debt classification (decision 2)
  console.log('  O2 debt: current and noncurrent');
  const L0 = postAll(S0, [borrowN('L', usd(50000), 0.08), { id: 'C', kind: 'borrow', amount: usd(5000), classification: 'current', annualRate: 0.05 }]);
  say('a noncurrent loan of 50,000 and a current loan of 5,000: noncurrent liabilities 50,000, current 5,000',
    L0.report.balanceSheet.totalNoncurrentLiabilities === usd(50000) && L0.report.balanceSheet.totalCurrentLiabilities === usd(5000) && allOk(L0.report));
  const rc = post(L0, { id: 'rc', kind: 'reclassifyDebt', loanId: 'L', amount: usd(10000) });
  say('reclassifying 10,000 due within a year: current 15,000, noncurrent 40,000; no cash flow and no noncash disclosure',
    rc.state.report.balanceSheet.totalCurrentLiabilities === usd(15000) && rc.state.report.balanceSheet.totalNoncurrentLiabilities === usd(40000)
    && rc.state.report.cashFlow.netChange === L0.report.cashFlow.netChange && rc.state.report.cashFlow.noncash.items.length === 0 && ok(rc));
  rejects('reclassifying 40,001 when 40,000 is noncurrent', rc.state, { id: 'rc2', kind: 'reclassifyDebt', loanId: 'L', amount: usd(40000) + 1 }, 'RECLASSIFICATION_EXCEEDS_DEBT');
  const rp = post(rc.state, { id: 'rp', kind: 'repayDebt', loanId: 'L', portion: 'current', amount: usd(4000) });
  say('repaying 4,000 of L\'s current portion: L current 6,000; loan C untouched at 5,000; financing −4,000',
    rp.state.records.loans[0].current === usd(6000) && rp.state.records.loans[1].current === usd(5000) && cfl(rp.state.report, 'repaymentOfDebt') === usd(-4000) && ok(rp));
  rejects('repaying 7,000 of a 6,000 current portion (although 46,000 is owed in total)', rp.state, { id: 'rp2', kind: 'repayDebt', loanId: 'L', portion: 'current', amount: usd(7000) }, 'REPAYMENT_EXCEEDS_DEBT');
  rejects('a classification other than current or noncurrent', S0, { id: 'bx', kind: 'borrow', amount: 100, classification: 'longTerm' as 'current', annualRate: 0.05 }, 'INVALID_INPUT');
  rejects('an interest rate above 100%', S0, { id: 'bx', kind: 'borrow', amount: 100, classification: 'current', annualRate: 1.5 }, 'INVALID_INPUT');

  // ---- O3 interest (decision 7)
  console.log('  O3 interest: accrual, payment, basis');
  // 50,000 × 8% × 3/12 = 1,000.00.
  const i1 = post(rp.state, { id: 'i1', kind: 'accrueInterest', loanId: 'L', principal: usd(50000), months: 3, settlement: 'accrued' });
  const ir = i1.state.report;
  say('accrued interest 50,000 × 8% × 3/12 = 1,000: expense 1,000, interest payable 1,000, no cash',
    ir.balances.interestExpense === usd(1000) && bs(ir, 'interestPayable') === usd(1000) && ir.cashFlow.netChange === rp.state.report.cashFlow.netChange && ok(i1));
  say('indirect: the accrual is noncash, NI −1,000 offset by interest payable +1,000',
    ir.cashFlow.operatingIndirect.total - rp.state.report.cashFlow.operatingIndirect.total === 0 && wc(ir, 'interestPayable') === usd(1000));
  say('the basis is disclosed: principal 50,000, 8% (80,000 ppm), 3 months, 1,000; and named in the entry memo',
    json(ir.disclosures.interest.map((a) => [a.loanId, a.principal, a.annualRatePpm, a.months, a.amount])) === json([['L', usd(50000), 80000, 3, usd(1000)]])
    && i1.entries[0].memo.includes('8%') && i1.entries[0].memo.includes('3/12'));
  const i2 = post(i1.state, { id: 'i2', kind: 'payInterest', loanId: 'L', amount: usd(600) });
  say('paying 600: interest payable 400; interest paid −600 is operating (US GAAP)',
    bs(i2.state.report, 'interestPayable') === usd(400) && cfl(i2.state.report, 'interestPaid') === usd(-600)
    && CASH_FLOW_LINES.find((l) => l.id === 'interestPaid')?.activity === 'operating' && ok(i2));
  rejects('paying 401 of interest when 400 is accrued', i2.state, { id: 'i3', kind: 'payInterest', loanId: 'L', amount: usd(401) }, 'INTEREST_PAYMENT_EXCEEDS_ACCRUED');
  rejects('charging interest on 50,001 of a 50,000 loan', i2.state, { id: 'i4', kind: 'accrueInterest', loanId: 'L', principal: usd(50000) + 1, months: 1, settlement: 'accrued' }, 'INTEREST_PRINCIPAL_EXCEEDS_LOAN');
  // 9 more months on the 46,000 still owed: 46,000 × 8% × 9/12 = 2,760; paid at once.
  const i5 = post(i2.state, { id: 'i5', kind: 'accrueInterest', loanId: 'L', principal: usd(46000), months: 9, settlement: 'paid' });
  say('9 more months on 46,000, paid: 46,000 × 8% × 9/12 = 2,760; expense 3,760 in all; payable still 400',
    i5.state.report.balances.interestExpense === usd(3760) && bs(i5.state.report, 'interestPayable') === usd(400) && cfl(i5.state.report, 'interestPaid') === usd(-3360) && ok(i5));
  rejects('a 13th month of interest on L in one period', i5.state, { id: 'i6', kind: 'accrueInterest', loanId: 'L', principal: usd(1000), months: 1, settlement: 'accrued' }, 'INTEREST_PERIOD_EXCEEDED');
  // 1,234.57 at 7% for 5 months: 123,457 × 70,000 × 5 ÷ 12,000,000 = 3,600.83 → 3,601¢.
  const i7 = post(postAll(S0, [{ id: 'R', kind: 'borrow', amount: 123457, classification: 'current', annualRate: 0.07 }]), { id: 'i7', kind: 'accrueInterest', loanId: 'R', principal: 123457, months: 5, settlement: 'accrued' });
  say('rounding once: 1,234.57 × 7% × 5/12 = 36.0083 → 36.01', i7.state.report.balances.interestExpense === 3601);
  const T0 = postAll(ledger(DEFAULT_OPENING, TAX(0.25)), [borrowN('L', usd(20000), 0.1), { id: 's', kind: 'sale', price: usd(10000), costOfGoods: 0, payment: 'cash' }]);
  const i8 = post(T0, { id: 'i8', kind: 'accrueInterest', loanId: 'L', principal: usd(20000), months: 12, settlement: 'accrued' });
  say('interest is deductible: PTI 10,000 − 2,000 = 8,000; tax 25% = 2,000; NI 6,000',
    i8.state.report.incomeStatement.pretaxIncome === usd(8000) && i8.state.report.incomeStatement.totalIncomeTax === usd(2000) && i8.state.report.incomeStatement.netIncome === usd(6000));

  // ---- O4 prepaid expenses (decision 8)
  console.log('  O4 prepaid expenses');
  const p1 = post(S0, { id: 'P', kind: 'prepayExpense', amount: usd(12000), coverageMonths: 12 });
  say('prepaying 12,000 for 12 months: prepaid 12,000, cash 88,000, no expense; operating −12,000; indirect prepaid −12,000',
    bs(p1.state.report, 'prepaidExpenses') === usd(12000) && bs(p1.state.report, 'cash') === usd(88000) && p1.state.report.incomeStatement.netIncome === 0
    && cfl(p1.state.report, 'paymentsForOperatingExpenses') === usd(-12000) && wc(p1.state.report, 'prepaidExpenses') === usd(-12000) && ok(p1));
  const p2 = post(p1.state, { id: 'p2', kind: 'recognizePrepaid', prepaidId: 'P', months: 3 });
  say('recognising 3 months: 12,000 × 3/12 = 3,000 expense; prepaid 9,000; no cash',
    p2.state.report.incomeStatement.netIncome === usd(-3000) && bs(p2.state.report, 'prepaidExpenses') === usd(9000) && p2.state.report.cashFlow.netChange === usd(-12000) && ok(p2));
  rejects('recognising 10 months when 9 remain', p2.state, { id: 'p3', kind: 'recognizePrepaid', prepaidId: 'P', months: 10 }, 'PREPAID_RECOGNITION_EXCEEDS_REMAINING');
  const p4 = post(p2.state, { id: 'p4', kind: 'recognizePrepaid', prepaidId: 'P', months: 9 });
  say('recognising the last 9 months: 9,000; prepaid 0; total expense 12,000', bs(p4.state.report, 'prepaidExpenses') === 0 && p4.state.report.incomeStatement.netIncome === usd(-12000));
  rejects('recognising beyond the prepaid balance', p4.state, { id: 'p5', kind: 'recognizePrepaid', prepaidId: 'P', months: 1 }, 'PREPAID_RECOGNITION_EXCEEDS_REMAINING');
  // 100.00 over 7 months: round(10,000/7) = 1,429; then 10,000 − 1,429 = 8,571.
  const q = postAll(S0, [{ id: 'Q', kind: 'prepayExpense', amount: 10000, coverageMonths: 7 }, { id: 'q1', kind: 'recognizePrepaid', prepaidId: 'Q', months: 1 }, { id: 'q2', kind: 'recognizePrepaid', prepaidId: 'Q', months: 6 }]);
  say('100.00 over 7 months: 14.29 then 85.71, exactly 100.00', q.entries[1].lines[0].amount === 1429 && q.entries[2].lines[0].amount === 8571 && q.report.balances.prepaidExpenses === 0);
  rejects('prepaid coverage of 13 months (prepaid stays current)', S0, { id: 'px', kind: 'prepayExpense', amount: 100, coverageMonths: 13 }, 'INVALID_INPUT');
  rejects('prepaid coverage of 0 months', S0, { id: 'px', kind: 'prepayExpense', amount: 100, coverageMonths: 0 }, 'INVALID_INPUT');

  // ---- O5 dividends: declaration and payment (decisions 4 and 10)
  console.log('  O5 dividends declared, then paid');
  const v1 = post(S0, { id: 'V', kind: 'dividend', amount: usd(8000), settlement: 'declared' });
  const vr = v1.state.report;
  say('declaring 8,000: retained earnings −8,000, dividends payable 8,000, cash unchanged, no financing cash flow',
    bs(vr, 'retainedEarnings') === usd(-8000) && bs(vr, 'dividendsPayable') === usd(8000) && bs(vr, 'cash') === usd(100000) && vr.cashFlow.financing.total === 0 && ok(v1));
  say('disclosure, apart from cash flows: declared 8,000, paid in cash 0, unpaid 8,000',
    json(vr.cashFlow.dividends) === json({ declared: usd(8000), paidInCash: 0, unpaidAtEnd: usd(8000) }));
  const v2 = post(v1.state, { id: 'v2', kind: 'payDividend', declarationId: 'V', amount: usd(3000) });
  say('paying 3,000: financing dividends paid −3,000; payable 5,000; disclosure paid 3,000, unpaid 5,000',
    cfl(v2.state.report, 'dividendsPaid') === usd(-3000) && bs(v2.state.report, 'dividendsPayable') === usd(5000)
    && json(v2.state.report.cashFlow.dividends) === json({ declared: usd(8000), paidInCash: usd(3000), unpaidAtEnd: usd(5000) }) && ok(v2));
  say('the payment does not touch retained earnings or the retained earnings statement (declared 8,000)',
    bs(v2.state.report, 'retainedEarnings') === usd(-8000) && v2.state.report.retainedEarnings.dividendsDeclared === usd(8000));
  rejects('paying 5,001 of a dividend with 5,000 unpaid', v2.state, { id: 'v3', kind: 'payDividend', declarationId: 'V', amount: usd(5000) + 1 }, 'DIVIDEND_PAYMENT_EXCEEDS_UNPAID');
  rejects('paying a dividend that was never declared', S0, { id: 'v4', kind: 'payDividend', declarationId: 'V', amount: 1 }, 'UNKNOWN_RECORD');
  rejects('a raw entry paying a dividend (Dr dividends payable / Cr cash)', v1.state, j('v5', [{ account: 'dividendsPayable', side: 'debit', amount: 100, ref: 'V' }, { account: 'cash', side: 'credit', amount: 100, cashFlow: 'dividendsPaid' }]), 'RAW_ACCOUNT_NOT_ALLOWED');
  // An earlier period's declaration of 2,000 paid now: a financing outflow, not a declaration of this period.
  const W0 = ledger({ balances: { cash: usd(100000), dividendsPayable: usd(2000), commonStockAndApic: usd(100000), retainedEarnings: usd(-2000) }, dividends: [{ id: 'W', unpaid: usd(2000) }] });
  const w1 = post(W0, { id: 'w1', kind: 'payDividend', declarationId: 'W', amount: usd(2000) });
  say('paying an opening declaration of 2,000: financing −2,000; declared this period 0; retained earnings statement declared 0',
    cfl(w1.state.report, 'dividendsPaid') === usd(-2000) && w1.state.report.cashFlow.dividends.declared === 0 && w1.state.report.retainedEarnings.dividendsDeclared === 0 && ok(w1));

  // ---- O6 income tax: default rate, payment, overpayment, recoverable excess (decision 6)
  console.log('  O6 income tax');
  const TX0 = ledger(DEFAULT_OPENING, { incomeTax: { ...DEFAULT_SETTINGS.incomeTax, enabled: true } });
  const t1 = post(TX0, { id: 's', kind: 'sale', price: usd(40000), costOfGoods: 0, payment: 'cash' });
  say('tax on at the default rate: 40,000 × 25% = 10,000; NI 30,000', t1.state.report.incomeStatement.totalIncomeTax === usd(10000) && t1.state.report.incomeStatement.netIncome === usd(30000));
  const t2 = post(t1.state, { id: 't2', kind: 'payIncomeTax', amount: usd(6000) });
  say('paying 6,000: tax payable 4,000; income taxes paid −6,000 (operating)', bs(t2.state.report, 'incomeTaxPayable') === usd(4000) && cfl(t2.state.report, 'incomeTaxesPaid') === usd(-6000) && ok(t2));
  rejects('paying 4,001 when 4,000 is payable', t2.state, { id: 't3', kind: 'payIncomeTax', amount: usd(4000) + 1 }, 'TAX_OVERPAID');
  // An expense of 30,000: PTI 10,000, tax 2,500 < 6,000 paid → 3,500 recoverable, payable 0.
  const t4 = post(t2.state, { id: 't4', kind: 'payOperatingExpense', amount: usd(30000) });
  const tr = t4.state.report;
  say('a later expense cuts the period tax to 2,500 (PTI 10,000): the 3,500 paid in excess is an income tax receivable, payable 0',
    tr.incomeStatement.totalIncomeTax === usd(2500) && tr.incomeStatement.netIncome === usd(7500) && bs(tr, 'incomeTaxReceivable') === usd(3500) && bs(tr, 'incomeTaxPayable') === 0
    && tr.journal.some((e) => e.id === TAX_RECLASSIFICATION_ENTRY_ID && e.origin === 'system') && ok(t4));
  // Operating cash 40,000 − 6,000 − 30,000 = 4,000 = NI 7,500 − receivable increase 3,500.
  say('indirect: NI 7,500 − increase in tax receivable 3,500 = 4,000 = direct operating cash',
    wc(tr, 'incomeTaxReceivable') === usd(-3500) && tr.cashFlow.operatingIndirect.total === usd(4000) && tr.cashFlow.operatingDirect.total === usd(4000));
  say('the receivable is a current asset: current assets = cash 104,000 + receivable 3,500 = 107,500', tr.balanceSheet.totalCurrentAssets === usd(107500));
  rejects('paying more tax with nothing payable', t4.state, { id: 't5', kind: 'payIncomeTax', amount: 1 }, 'TAX_OVERPAID');
  const t6 = post(t4.state, { id: 't6', kind: 'payOperatingExpense', amount: usd(20000) });
  say('a period loss: tax 0, no loss benefit; the receivable is the 6,000 paid, not more',
    t6.state.report.incomeStatement.totalIncomeTax === 0 && bs(t6.state.report, 'incomeTaxReceivable') === usd(6000) && ok(t6));
  rejects('a raw entry to the income tax receivable', t4.state, j('t7', [{ account: 'incomeTaxReceivable', side: 'debit', amount: 100 }, { account: 'cash', side: 'credit', amount: 100, cashFlow: 'incomeTaxesPaid' }]), 'SYSTEM_ACCOUNT');

  // ---- O7 opening positions (decisions 1 and 5)
  console.log('  O7 opening positions');
  const adj: OpeningPosition = { balances: { cash: usd(120000), commonStockAndApic: usd(100000) }, equityAdjustments: [{ id: 'adj1', account: 'retainedEarnings', amount: usd(20000), reason: 'Earlier earnings not stated' }] };
  const a1 = createLedger(adj);
  say('an explicit opening adjustment of +20,000 to retained earnings balances 120,000 = 100,000 + 20,000',
    a1.ok && a1.state.report.balanceSheet.totalEquity === usd(120000) && bs(a1.state.report, 'retainedEarnings') === usd(20000) && allOk(a1.state.report));
  say('the adjustment is disclosed, not income, not cash and not in the journal: RE stated 0 + adjustment 20,000 = opening 20,000',
    a1.ok && json([a1.state.report.retainedEarnings.openingAsStated, a1.state.report.retainedEarnings.openingAdjustments, a1.state.report.retainedEarnings.opening]) === json([0, usd(20000), usd(20000)])
    && a1.state.report.incomeStatement.netIncome === 0 && a1.state.report.cashFlow.netChange === 0 && a1.state.report.journal.length === 0
    && a1.state.report.disclosures.openingAdjustments[0].reason === 'Earlier earnings not stated');
  const a2 = createLedger({ ...adj, equityAdjustments: [{ id: 'adj1', account: 'retainedEarnings', amount: usd(20000), reason: '' }] });
  say('an adjustment without a reason is rejected', !a2.ok && a2.errors.some((e) => e.code === 'INVALID_OPENING_ADJUSTMENT'));
  const a3 = createLedger({ ...adj, equityAdjustments: [{ id: 'adj1', account: 'cash' as 'retainedEarnings', amount: usd(20000), reason: 'x' }] });
  say('only an equity account can be adjusted', !a3.ok && a3.errors.some((e) => e.code === 'INVALID_OPENING_ADJUSTMENT'));
  const m1 = createLedger({ cash: usd(70000), propertyPlantEquipment: usd(30000), commonStockAndApic: usd(100000) });
  say('opening PP&E with no asset records is rejected (its records total 0)', !m1.ok && m1.errors.some((e) => e.code === 'OPENING_RECORDS_MISMATCH'));
  const m2 = createLedger({ balances: { cash: usd(60000), notesPayableNoncurrent: usd(40000), commonStockAndApic: usd(100000) - usd(80000) }, loans: [{ id: 'l', current: 0, noncurrent: usd(30000), annualRate: 0.05, accruedInterest: 0 }] });
  say('loan records that do not add up to opening notes are rejected', !m2.ok && m2.errors.some((e) => e.code === 'OPENING_RECORDS_MISMATCH'));
  const m3 = createLedger({ cash: usd(110000), accountsReceivable: usd(-10000), commonStockAndApic: usd(100000) });
  say('a negative opening receivable is rejected (cash may be negative; other assets and liabilities may not)', !m3.ok && m3.errors.some((e) => e.code === 'OPENING_NEGATIVE_BALANCE'));
  const m4 = createLedger({ balances: { cash: usd(100000), propertyPlantEquipment: usd(100), accumulatedDepreciation: usd(200), commonStockAndApic: usd(99900) }, assets: [{ id: 'x', cost: usd(100), accumulatedDepreciation: usd(200), salvage: 0, remainingLifeMonths: 1 }] });
  say('accumulated depreciation above cost less salvage is rejected', !m4.ok && m4.errors.some((e) => e.code === 'INVALID_OPENING_RECORD'));
  const m5 = createLedger({ balances: { cash: usd(100000), commonStockAndApic: usd(100000) }, prepaids: [{ id: 'd', remaining: 0, remainingMonths: 1 }], dividends: [{ id: 'd', unpaid: 1 }] });
  say('opening record ids must be unique', !m5.ok && m5.errors.some((e) => e.code === 'DUPLICATE_ID'));
  const rich = ledger({
    balances: { cash: usd(50000), accountsReceivable: usd(5000), inventory: usd(4000), prepaidExpenses: usd(1200), propertyPlantEquipment: usd(60000),
      accumulatedDepreciation: usd(15000), accountsPayable: usd(3000), interestPayable: usd(500), dividendsPayable: usd(2000),
      notesPayableCurrent: usd(10000), notesPayableNoncurrent: usd(30000), commonStockAndApic: usd(50000), retainedEarnings: usd(9700) },
    assets: [{ id: 'oa1', cost: usd(60000), accumulatedDepreciation: usd(15000), salvage: usd(5000), remainingLifeMonths: 40 }],
    loans: [{ id: 'ol1', current: usd(10000), noncurrent: usd(30000), annualRate: 0.07, accruedInterest: usd(500) }],
    prepaids: [{ id: 'op1', remaining: usd(1200), remainingMonths: 6 }],
    dividends: [{ id: 'od1', unpaid: usd(2000) }],
  });
  // Current assets 50,000 + 5,000 + 4,000 + 1,200 = 60,200; noncurrent 60,000 − 15,000 = 45,000.
  // Current liabilities 3,000 + 500 + 2,000 + 10,000 = 15,500; noncurrent 30,000; equity 59,700.
  say('an opening position with records: current assets 60,200, noncurrent 45,000; current liabilities 15,500, noncurrent 30,000',
    rich.report.balanceSheet.totalCurrentAssets === usd(60200) && rich.report.balanceSheet.totalNoncurrentAssets === usd(45000)
    && rich.report.balanceSheet.totalCurrentLiabilities === usd(15500) && rich.report.balanceSheet.totalNoncurrentLiabilities === usd(30000) && allOk(rich.report));
  // Opening asset: (60,000 − 5,000 − 15,000) = 40,000 over 40 months = 1,000 a month. Opening loan 40,000 at 7% for 6 months = 1,400.
  const rr = postAll(rich, [
    { id: 'r1', kind: 'depreciate', assetId: 'oa1', months: 12 },
    { id: 'r2', kind: 'payInterest', loanId: 'ol1', amount: usd(500) },
    { id: 'r3', kind: 'accrueInterest', loanId: 'ol1', principal: usd(40000), months: 6, settlement: 'accrued' },
    { id: 'r4', kind: 'recognizePrepaid', prepaidId: 'op1', months: 6 },
    { id: 'r5', kind: 'payDividend', declarationId: 'od1', amount: usd(2000) },
    { id: 'r6', kind: 'repayDebt', loanId: 'ol1', portion: 'current', amount: usd(10000) },
  ]);
  say('opening records are linked: depreciation 12,000, interest 1,400 on 40,000 at 7% × 6/12, prepaid 1,200 used, opening dividend and interest paid',
    rr.report.balances.depreciationExpense === usd(12000) && rr.report.balances.interestExpense === usd(1400) && rr.report.balances.operatingExpense === usd(1200)
    && bs(rr.report, 'interestPayable') === usd(1400) && bs(rr.report, 'dividendsPayable') === 0 && bs(rr.report, 'notesPayableCurrent') === 0 && allOk(rr.report));
  rejects('a transaction id that is already an opening record id', rich, borrowN('oa1', 100), 'DUPLICATE_ID');
  say('plain balances are still accepted as an opening position (5A form)', createLedger({ cash: usd(10), commonStockAndApic: usd(10) }).ok);

  // ---- O8 raw journal entries (decision 9)
  console.log('  O8 raw journal entries');
  const RJ = postAll(S0, [{ id: 'i', kind: 'purchaseInventory', cost: usd(1000), payment: 'account' }]);
  rejects('a raw "receipt from customers" credited to paid-in capital (a fictitious operating cash flow)', RJ, j('x1', [{ account: 'cash', side: 'debit', amount: 100, cashFlow: 'receiptsFromCustomers' }, { account: 'commonStockAndApic', side: 'credit', amount: 100 }]), 'CASH_FLOW_COUNTERPART');
  rejects('a raw inflow line on a cash credit', RJ, j('x2', [{ account: 'revenue', side: 'debit', amount: 100 }, { account: 'cash', side: 'credit', amount: 100, cashFlow: 'receiptsFromCustomers' }]), 'CASH_FLOW_DIRECTION');
  rejects('a raw entry to notes payable (would bypass the loan records)', RJ, j('x3', [{ account: 'cash', side: 'debit', amount: 100, cashFlow: 'proceedsFromBorrowing' }, { account: 'notesPayableCurrent', side: 'credit', amount: 100, ref: 'x' }]), 'RAW_ACCOUNT_NOT_ALLOWED');
  rejects('a record reference on an account without records', RJ, j('x4', [{ account: 'inventory', side: 'debit', amount: 100, ref: 'i' }, { account: 'accountsPayable', side: 'credit', amount: 100 }]), 'REF_NOT_ALLOWED');
  rejects('a raw collection with nothing receivable (available-balance rule)', RJ, j('x5', [{ account: 'cash', side: 'debit', amount: 100, cashFlow: 'receiptsFromCustomers' }, { account: 'accountsReceivable', side: 'credit', amount: 100 }]), 'INSUFFICIENT_BALANCE');
  rejects('a raw cost of sales above the inventory on hand', RJ, j('x6', [{ account: 'costOfGoodsSold', side: 'debit', amount: usd(1000) + 1 }, { account: 'inventory', side: 'credit', amount: usd(1000) + 1 }]), 'INSUFFICIENT_BALANCE');
  const okRaw = postTransaction(RJ, j('x7', [{ account: 'costOfGoodsSold', side: 'debit', amount: usd(400) }, { account: 'inventory', side: 'credit', amount: usd(400) }]));
  say('a raw write-down of 400 of the 1,000 inventory is accepted: NI −400, inventory 600', ok(okRaw) && okRaw.status === 'accepted' && bs(okRaw.state.report, 'inventory') === usd(600) && okRaw.state.report.incomeStatement.netIncome === usd(-400));

  // ---- O9 an integrated year with linked transactions (tax 25%)
  console.log('  O9 integrated year with linked transactions (tax 25%)');
  const YEAR2: Transaction[] = [
    borrowN('y1', usd(60000), 0.1),                                                            // cash 160,000; notes N 60,000
    equip('y2', usd(48000), 4),                                                                // cash 112,000; PP&E 48,000
    { id: 'y3', kind: 'prepayExpense', amount: usd(6000), coverageMonths: 12 },                // cash 106,000; prepaid 6,000
    { id: 'y4', kind: 'purchaseInventory', cost: usd(30000), payment: 'account' },             // inventory 30,000; AP 30,000
    { id: 'y5', kind: 'sale', price: usd(50000), costOfGoods: usd(20000), payment: 'credit' }, // AR 50,000; inventory 10,000
    { id: 'y6', kind: 'collectReceivable', amount: usd(35000) },                               // cash 141,000; AR 15,000
    { id: 'y7', kind: 'paySupplier', amount: usd(18000) },                                     // cash 123,000; AP 12,000
    { id: 'y8', kind: 'depreciate', assetId: 'y2', months: 12 },                               // 48,000 ÷ 4 = 12,000
    { id: 'y9', kind: 'recognizePrepaid', prepaidId: 'y3', months: 8 },                        // 6,000 × 8/12 = 4,000; prepaid 2,000
    { id: 'y10', kind: 'accrueInterest', loanId: 'y1', principal: usd(60000), months: 12, settlement: 'accrued' }, // 6,000
    { id: 'y11', kind: 'payInterest', loanId: 'y1', amount: usd(4500) },                       // cash 118,500; interest payable 1,500
    { id: 'y12', kind: 'reclassifyDebt', loanId: 'y1', amount: usd(15000) },                   // notes C 15,000; N 45,000
    { id: 'y13', kind: 'repayDebt', loanId: 'y1', portion: 'current', amount: usd(5000) },     // cash 113,500; notes C 10,000
    { id: 'y14', kind: 'dividend', amount: usd(4000), settlement: 'declared' },                // RE −4,000; dividends payable 4,000
    { id: 'y15', kind: 'payDividend', declarationId: 'y14', amount: usd(2500) },               // cash 111,000; dividends payable 1,500
    { id: 'y16', kind: 'payIncomeTax', amount: usd(1200) },                                    // cash 109,800
  ];
  const run2 = replay({ settings: TAX(0.25), transactions: YEAR2 });
  if (!run2.ok) throw new Error('O9: ledger failed');
  const y = run2.final.report;
  say('all 16 accepted without warnings; every invariant holds after each', run2.history.every((x) => x.status === 'accepted' && x.warnings.length === 0 && allOk(x.state.report)));
  // Revenue 50,000 − COGS 20,000 = 30,000; opex 12,000 + 4,000 = 16,000; OI 14,000; interest 6,000; PTI 8,000; tax 2,000; NI 6,000.
  say('IS: gross profit 30,000, operating expenses 16,000, operating income 14,000, interest 6,000, PTI 8,000, tax 2,000, NI 6,000',
    y.incomeStatement.grossProfit === usd(30000) && y.incomeStatement.totalOperatingExpenses === usd(16000) && y.incomeStatement.operatingIncome === usd(14000)
    && y.incomeStatement.totalNonOperatingExpenses === usd(6000) && y.incomeStatement.pretaxIncome === usd(8000) && y.incomeStatement.totalIncomeTax === usd(2000) && y.incomeStatement.netIncome === usd(6000));
  // Current assets: 109,800 + 15,000 + 10,000 + 2,000 = 136,800; noncurrent 48,000 − 12,000 = 36,000; total 172,800.
  say('BS assets: current 136,800 (cash 109,800, AR 15,000, inventory 10,000, prepaid 2,000), noncurrent 36,000, total 172,800',
    bs(y, 'cash') === usd(109800) && bs(y, 'prepaidExpenses') === usd(2000) && y.balanceSheet.totalCurrentAssets === usd(136800)
    && y.balanceSheet.totalNoncurrentAssets === usd(36000) && y.balanceSheet.totalAssets === usd(172800));
  // Current liabilities: AP 12,000 + interest 1,500 + tax 800 + dividends 1,500 + notes 10,000 = 25,800; noncurrent notes 45,000.
  say('BS liabilities: current 25,800 (AP 12,000, interest 1,500, tax 800, dividends 1,500, notes 10,000), noncurrent 45,000',
    bs(y, 'interestPayable') === usd(1500) && bs(y, 'incomeTaxPayable') === usd(800) && bs(y, 'dividendsPayable') === usd(1500) && bs(y, 'notesPayableCurrent') === usd(10000)
    && y.balanceSheet.totalCurrentLiabilities === usd(25800) && bs(y, 'notesPayableNoncurrent') === usd(45000) && y.balanceSheet.totalLiabilities === usd(70800));
  say('BS equity: shares 100,000 + RE (6,000 − 4,000) 2,000 = 102,000; L + E = 172,800',
    bs(y, 'retainedEarnings') === usd(2000) && y.balanceSheet.totalEquity === usd(102000) && y.balanceSheet.totalLiabilitiesAndEquity === usd(172800));
  // Direct: 35,000 − 18,000 − 6,000 − 4,500 − 1,200 = 5,300.
  say('direct operating: receipts 35,000, suppliers −18,000, prepaid −6,000, interest −4,500, taxes −1,200 = 5,300',
    cfl(y, 'receiptsFromCustomers') === usd(35000) && cfl(y, 'paymentsToSuppliers') === usd(-18000) && cfl(y, 'paymentsForOperatingExpenses') === usd(-6000)
    && cfl(y, 'interestPaid') === usd(-4500) && cfl(y, 'incomeTaxesPaid') === usd(-1200) && y.cashFlow.operatingDirect.total === usd(5300));
  // Indirect: 6,000 + 12,000 − 15,000 − 10,000 − 2,000 + 12,000 + 1,500 + 800 = 5,300.
  say('indirect: NI 6,000 + depreciation 12,000 − AR 15,000 − inventory 10,000 − prepaid 2,000 + AP 12,000 + interest 1,500 + tax 800 = 5,300',
    wc(y, 'accumulatedDepreciation') === usd(12000) && wc(y, 'prepaidExpenses') === usd(-2000) && wc(y, 'interestPayable') === usd(1500) && wc(y, 'incomeTaxPayable') === usd(800)
    && y.cashFlow.operatingIndirect.total === usd(5300));
  // Investing −48,000; financing 60,000 − 5,000 − 2,500 = 52,500; net 9,800 → closing 109,800.
  say('investing −48,000; financing 52,500 (borrowing 60,000, repayment −5,000, dividends paid −2,500); net 9,800 → cash 109,800',
    y.cashFlow.investing.total === usd(-48000) && y.cashFlow.financing.total === usd(52500) && cfl(y, 'dividendsPaid') === usd(-2500)
    && y.cashFlow.netChange === usd(9800) && y.cashFlow.closingCash === usd(109800));
  say('dividends disclosed apart from cash flows: declared 4,000, paid 2,500, unpaid 1,500; no noncash investing or financing items',
    json(y.cashFlow.dividends) === json({ declared: usd(4000), paidInCash: usd(2500), unpaidAtEnd: usd(1500) }) && y.cashFlow.noncash.items.length === 0);
  // Debits 109,800 + 15,000 + 10,000 + 2,000 + 48,000 + RE 4,000 + 20,000 + 12,000 + 4,000 + 6,000 + 2,000 = 232,800.
  say('trial balance: debits 232,800 = credits 232,800', y.trialBalance.totalDebits === usd(232800) && y.trialBalance.totalCredits === usd(232800));
  say('records: asset y2 AD 12,000; loan y1 current 10,000 / noncurrent 45,000 / accrued 1,500; prepaid y3 2,000 left after 8 months; dividend y14 unpaid 1,500',
    json([y.subledgers.assets[0].accumulatedDepreciation, y.subledgers.loans[0].current, y.subledgers.loans[0].noncurrent, y.subledgers.loans[0].accruedInterest,
      y.subledgers.prepaids[0].remaining, y.subledgers.prepaids[0].monthsRecognized, y.subledgers.dividends[0].paid, y.subledgers.dividends[0].unpaid])
    === json([usd(12000), usd(10000), usd(45000), usd(1500), usd(2000), 8, usd(2500), usd(1500)]));
  let prefix = true;
  for (let k = 0; k <= YEAR2.length; k++) {
    const p = replay({ settings: TAX(0.25), transactions: YEAR2.slice(0, k) });
    if (!p.ok || json(p.final.records) !== json(stateAt(run2, k).records) || json(p.final) !== json(stateAt(run2, k))) prefix = false;
  }
  say('for every k, replaying the first k transactions rebuilds the state and records after step k', prefix);
  const without = replay({ settings: TAX(0.25), transactions: YEAR2.filter((t) => t.id !== 'y14') });
  say('deleting the declaration makes its payment invalid (UNKNOWN_RECORD); everything else posts and reconciles',
    without.ok && without.history.filter((x) => x.status === 'rejected').map((x) => `${x.transaction.id}:${x.errors[0].code}`).join() === 'y15:UNKNOWN_RECORD' && allOk(without.final.report));
}

// ---- P. Phase 5E.2 line-level cash flow classification ------------------------------------------
h.section('P. line-level cash flow classification (Phase 5E.2)');
console.log('P. line-level cash flow classification');
{
  // Regression equivalence is the sha-256 check at the end of section G (5,596 states) and the Lab corpus check in
  // verify:accounting-lab. Here: tags cannot be used to move cash between activities or to bypass a check.
  const tx = (lines: JournalLine[], origin: JournalEntry['origin'] = 'transaction'): JournalEntry => ({ id: 'x#1', transactionId: 'x', memo: 'test', purpose: 'transaction', origin, lines });
  const issueCodes = (e: JournalEntry) => validateEntry(e).map((i) => i.code);
  // A disposal: cost 10,000, accumulated depreciation 4,000, proceeds 6,000 (no gain or loss).
  const disposal: JournalLine[] = [
    { account: 'cash', side: 'debit', amount: 600000, cashFlow: 'purchaseOfEquipment' },
    { account: 'accumulatedDepreciation', side: 'debit', amount: 400000, ref: 'a1', activity: 'investing' },
    { account: 'propertyPlantEquipment', side: 'credit', amount: 1000000, ref: 'a1' },
  ];
  say('a raw entry cannot tag a line with an activity', issueCodes(tx([{ account: 'inventory', side: 'debit', amount: 100, activity: 'investing' }, { account: 'accountsPayable', side: 'credit', amount: 100 }], 'raw')).includes('ACTIVITY_OVERRIDE_NOT_ALLOWED'));
  say('only accounts the chart allows may be tagged (inventory tagged investing is refused)', issueCodes(tx([{ account: 'inventory', side: 'debit', amount: 100, activity: 'investing' }, { account: 'accountsPayable', side: 'credit', amount: 100 }])).includes('ACTIVITY_OVERRIDE_NOT_ALLOWED'));
  say('a cash line cannot be tagged; its activity is its cash flow line', issueCodes(tx([{ account: 'cash', side: 'debit', amount: 100, cashFlow: 'proceedsFromIssuingShares', activity: 'operating' }, { account: 'commonStockAndApic', side: 'credit', amount: 100 }])).includes('ACTIVITY_OVERRIDE_NOT_ALLOWED'));
  say('an unknown activity is refused', issueCodes(tx([{ account: 'accumulatedDepreciation', side: 'debit', amount: 100, ref: 'a1', activity: 'magic' as 'investing' }, { account: 'propertyPlantEquipment', side: 'credit', amount: 100, ref: 'a1' }])).includes('ACTIVITY_OVERRIDE_NOT_ALLOWED'));
  say('accumulated depreciation is investing only beside the removal of the same asset\'s cost',
    issueCodes(tx([{ account: 'depreciationExpense', side: 'debit', amount: 100 }, { account: 'accumulatedDepreciation', side: 'credit', amount: 100, ref: 'a1', activity: 'investing' }])).includes('ACTIVITY_OVERRIDE_CONTEXT')
    && issueCodes(tx([{ account: 'accumulatedDepreciation', side: 'debit', amount: 100, ref: 'a1', activity: 'investing' }, { account: 'propertyPlantEquipment', side: 'credit', amount: 100, ref: 'a2' }])).includes('ACTIVITY_OVERRIDE_CONTEXT'));
  say('a mislabelled disposal is still refused by the cash classification rules (proceeds called an equipment purchase)', issueCodes(tx(disposal)).length > 0);
  const okDisposal = disposal.map((l) => (l.account === 'cash' ? { ...l, cashFlow: 'proceedsFromSaleOfAssets' as JournalLine['cashFlow'] } : l));
  const f = entryFlows(tx(okDisposal));
  say('with the tag, a disposal\'s implied investing effect (10,000 − 4,000) equals its proceeds and nothing is operating',
    f.implied.investing === 600000 && f.implied.operating === 0 && f.direct.investing === 600000);
  const untagged = entryFlows(tx(okDisposal.map(({ activity: _a, ...l }) => l)));
  say('without it, the removed depreciation would wrongly appear as operating cash (−4,000) and investing would be overstated',
    untagged.implied.operating === -400000 && untagged.implied.investing === 1000000);
  const before = ledger();
  const r = postTransaction(before, j('tag1', [{ account: 'cash', side: 'debit', amount: 100, cashFlow: 'receiptsFromCustomers' }, { account: 'revenue', side: 'credit', amount: 100, activity: 'investing' }]));
  say('posting a tagged raw entry is rejected and leaves the state unchanged', r.status === 'rejected' && r.state === before && codes(r).includes('ACTIVITY_OVERRIDE_NOT_ALLOWED'));
}

// ---- Q. Tier 1 seeded sequences against an independent oracle (Phase 5E.2) ------------------------
h.section('Q. Tier 1 seeded sequences (independent oracle, Phase 5E.2)');
console.log('Q. Tier 1 seeded random sequences against an independent oracle');
{
  // Separate from section G so its random stream, and the pinned fingerprint, are untouched. The oracle tracks balances
  // and records straight from ACCOUNTS_SPEC §4.1–4.5 and the approved D8 corrections; it never builds a journal entry.
  interface QAsset { cost: number; ad: number; base: number; n: number; taken: number; period: number; disposed: boolean; gl: number }
  interface QSched { base: number; n: number; done: number; rem: number }
  interface Q {
    cash: number; ar: number; allow: number; inv: number; ppe: number; ad: number; ap: number; accrued: { wages: number; other: number };
    deferred: number; deposits: number; stock: number; apicT: number; ts: number; re0: number; reCharged: number;
    rev: number; cogs: number; wages: number; dep: number; opex: number; cle: number; gl: number; taxPaid: number;
    opCash: number; invCash: number; finCash: number; receipts: number; toEmployees: number; refunds: number; saleProceeds: number; repurchased: number; reissued: number;
    writtenOff: number; recovered: number; tCost: number; tGains: number;
    assets: Map<string, QAsset>; contracts: Map<string, QSched>; depositsBy: Map<string, number>;
  }
  // Assets 80,000 + 20,000 − 1,000 + 15,000 + 40,000 − 10,000 = 144,000
  //   = liabilities (accrued 3,000 + deferred 6,000 + deposits 2,500 + payables 4,000 = 15,500)
  //   + equity (paid-in 120,000 + treasury paid-in 1,500 − treasury stock 8,000 + retained earnings 15,000 = 128,500).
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
  function fresh(rich: boolean): Q {
    const q: Q = {
      cash: usd(100000), ar: 0, allow: 0, inv: 0, ppe: 0, ad: 0, ap: 0, accrued: { wages: 0, other: 0 }, deferred: 0, deposits: 0,
      stock: usd(100000), apicT: 0, ts: 0, re0: 0, reCharged: 0, rev: 0, cogs: 0, wages: 0, dep: 0, opex: 0, cle: 0, gl: 0, taxPaid: 0,
      opCash: 0, invCash: 0, finCash: 0, receipts: 0, toEmployees: 0, refunds: 0, saleProceeds: 0, repurchased: 0, reissued: 0,
      writtenOff: 0, recovered: 0, tCost: 0, tGains: 0, assets: new Map(), contracts: new Map(), depositsBy: new Map(),
    };
    if (!rich) return q;
    Object.assign(q, { cash: usd(80000), ar: usd(20000), allow: usd(1000), inv: usd(15000), ppe: usd(40000), ad: usd(10000), ap: usd(4000),
      accrued: { wages: usd(2000), other: usd(1000) }, deferred: usd(6000), deposits: usd(2500), stock: usd(120000), apicT: usd(1500), ts: usd(8000),
      re0: usd(15000), tCost: usd(8000), tGains: usd(1500) });
    q.assets.set('qa1', { cost: usd(40000), ad: usd(10000), base: usd(26000), n: 36, taken: 0, period: 0, disposed: false, gl: 0 });
    q.contracts.set('qc1', { base: usd(6000), n: 6, done: 0, rem: usd(6000) });
    q.depositsBy.set('qd1', usd(2500));
    return q;
  }
  const share = (base: number, done: number, m: number, n: number) => Math.round((base * (done + m)) / n) - Math.round((base * done) / n);
  const pti = (q: Q) => q.rev - q.cogs - q.wages - q.dep - q.opex - q.cle + q.gl;
  const taxOf = (q: Q, on: boolean, ppm: number) => (on ? Math.round((Math.max(0, pti(q)) * ppm) / 1e6) : 0);

  function oracle(q: Q, t: Transaction, taxOn: boolean, ppm: number): boolean {
    switch (t.kind) {
      case 'issueEquity': q.cash += t.amount; q.stock += t.amount; q.finCash += t.amount; return true;
      case 'purchaseInventory': q.inv += t.cost; if (t.payment === 'cash') { q.cash -= t.cost; q.opCash -= t.cost; } else q.ap += t.cost; return true;
      case 'sale':
        if (t.costOfGoods > q.inv) return false;
        q.rev += t.price; q.cogs += t.costOfGoods; q.inv -= t.costOfGoods;
        if (t.payment === 'cash') { q.cash += t.price; q.opCash += t.price; q.receipts += t.price; } else q.ar += t.price;
        return true;
      case 'purchaseEquipment':
        if (t.cost === 0) return true;
        q.ppe += t.cost; q.cash -= t.cost; q.invCash -= t.cost;
        q.assets.set(t.id, { cost: t.cost, ad: 0, base: t.cost - t.salvage, n: t.usefulLifeYears * 12, taken: 0, period: 0, disposed: false, gl: 0 });
        return true;
      case 'depreciate': {
        const a = q.assets.get(t.assetId);
        if (!a || a.disposed || a.taken + t.months > a.n || a.period + t.months > 12) return false;
        if (t.months === 0) return true;
        const d = share(a.base, a.taken, t.months, a.n);
        a.taken += t.months; a.period += t.months; a.ad += d; q.ad += d; q.dep += d; return true;
      }
      case 'collectReceivable': {
        const rel = t.allowanceRelease ?? 0;
        if (t.amount > q.ar || rel > q.allow || q.allow - rel > q.ar - t.amount) return false;
        q.cash += t.amount; q.ar -= t.amount; q.opCash += t.amount; q.receipts += t.amount; q.allow -= rel; q.cle -= rel; return true;
      }
      case 'accrueExpense': q.accrued[t.nature] += t.amount; if (t.nature === 'wages') q.wages += t.amount; else q.opex += t.amount; return true;
      case 'payAccrued':
        if (t.amount > q.accrued[t.nature]) return false;
        q.accrued[t.nature] -= t.amount; q.cash -= t.amount; q.opCash -= t.amount; if (t.nature === 'wages') q.toEmployees += t.amount; return true;
      case 'payWages': q.wages += t.amount; q.cash -= t.amount; q.opCash -= t.amount; q.toEmployees += t.amount; return true;
      case 'receiveAdvance':
        if (t.amount === 0) return true;
        q.cash += t.amount; q.opCash += t.amount; q.receipts += t.amount; q.deferred += t.amount;
        q.contracts.set(t.id, { base: t.amount, n: t.coverageMonths, done: 0, rem: t.amount }); return true;
      case 'recognizeDeferred': {
        const c = q.contracts.get(t.contractId);
        if (!c || c.done + t.months > c.n) return false;
        if (t.months === 0) return true;
        const x = share(c.base, c.done, t.months, c.n);
        c.done += t.months; c.rem -= x; q.deferred -= x; q.rev += x; return true;
      }
      case 'receiveDeposit':
        if (t.amount === 0) return true;
        q.cash += t.amount; q.opCash += t.amount; q.receipts += t.amount; q.deposits += t.amount; q.depositsBy.set(t.id, t.amount); return true;
      case 'applyDeposit': {
        const u = q.depositsBy.get(t.depositId);
        if (u === undefined || t.amount > u || t.costOfGoods > q.inv) return false;
        q.depositsBy.set(t.depositId, u - t.amount); q.deposits -= t.amount; q.rev += t.amount; q.cogs += t.costOfGoods; q.inv -= t.costOfGoods; return true;
      }
      case 'refundDeposit': {
        const u = q.depositsBy.get(t.depositId);
        if (u === undefined || t.amount > u) return false;
        q.depositsBy.set(t.depositId, u - t.amount); q.deposits -= t.amount; q.cash -= t.amount; q.opCash -= t.amount; q.refunds += t.amount; return true;
      }
      case 'estimateCreditLosses': {
        const target = Math.round((q.ar * Math.round(t.expectedLossRate * 1e6)) / 1e6);
        q.cle += target - q.allow; q.allow = target; return true;
      }
      case 'writeOffReceivable':
        if (t.amount > q.ar || t.amount > q.allow) return false;
        q.ar -= t.amount; q.allow -= t.amount; q.writtenOff += t.amount; return true;
      case 'recoverReceivable': {
        const rel = t.allowanceRelease ?? 0;
        if (t.amount > q.writtenOff - q.recovered || rel > q.allow + t.amount || q.allow + t.amount - rel > q.ar) return false;
        q.allow += t.amount - rel; q.cle -= rel; q.cash += t.amount; q.opCash += t.amount; q.receipts += t.amount; q.recovered += t.amount; return true;
      }
      case 'disposeAsset': {
        const a = q.assets.get(t.assetId);
        if (!a || a.disposed) return false;
        const g = t.proceeds - (a.cost - a.ad);
        q.cash += t.proceeds; q.invCash += t.proceeds; q.saleProceeds += t.proceeds; q.ppe -= a.cost; q.ad -= a.ad; q.gl += g;
        a.disposed = true; a.gl = g; a.cost = 0; a.ad = 0; return true;
      }
      case 'repurchaseShares': q.ts += t.amount; q.tCost += t.amount; q.cash -= t.amount; q.finCash -= t.amount; q.repurchased += t.amount; return true;
      case 'reissueTreasuryShares': {
        if (t.cost > q.tCost || (t.cost === 0 && t.proceeds > 0)) return false;
        const short = Math.max(0, t.cost - t.proceeds);
        const gain = Math.max(0, t.proceeds - t.cost);
        const fromGains = Math.min(short, q.tGains);
        q.tCost -= t.cost; q.ts -= t.cost; q.tGains += gain - fromGains; q.apicT += gain - fromGains; q.reCharged += short - fromGains;
        q.cash += t.proceeds; q.finCash += t.proceeds; q.reissued += t.proceeds; return true;
      }
      case 'payIncomeTax':
        if (t.amount > Math.max(0, taxOf(q, taxOn, ppm) - q.taxPaid)) return false;
        q.taxPaid += t.amount; q.cash -= t.amount; q.opCash -= t.amount; return true;
      default: throw new Error(`Q oracle: unexpected kind ${t.kind}`);
    }
  }

  const rand = mulberry32(5202);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const amt = () => (rand() < 0.08 ? 0 : Math.floor(rand() * usd(40000)) + (rand() < 0.3 ? 0 : 1));
  const upTo = (x: number) => { const r = rand(); return r < 0.25 ? x : r < 0.6 ? Math.floor(rand() * (x + 1)) : r < 0.75 ? x + 1 : amt(); };
  const months = () => Math.floor(rand() * 13);
  const RATES = [0, 0.21, 0.25, 0.333333];
  const LOSS_RATES = [0, 0.01, 0.05, 0.1, 0.333333, 1];
  const idOf = <T,>(m: Map<string, T>) => (m.size === 0 || rand() < 0.05 ? 'nope' : pick([...m.keys()]));
  /** A release choice: none, exactly what is needed, 1¢ short of it, or a random part of the allowance. */
  const releaseFor = (needed: number, allowance: number): number | undefined => {
    const r = rand();
    return r < 0.4 ? undefined : r < 0.7 ? needed : r < 0.8 ? Math.max(0, needed - 1) : r < 0.9 ? upTo(allowance) : allowance + 1;
  };
  function randomTx(id: string, q: Q, taxOn: boolean, ppm: number): Transaction {
    switch (Math.floor(rand() * 21)) {
      case 0: return { id, kind: 'sale', price: amt(), costOfGoods: upTo(q.inv), payment: pick(['cash', 'credit'] as const) };
      case 1: return { id, kind: 'purchaseInventory', cost: amt(), payment: pick(['cash', 'account'] as const) };
      case 2: {
        const amount = upTo(q.ar);
        const rel = releaseFor(Math.max(0, q.allow - Math.max(0, q.ar - amount)), q.allow);
        return rel === undefined ? { id, kind: 'collectReceivable', amount } : { id, kind: 'collectReceivable', amount, allowanceRelease: rel };
      }
      case 3: { const cost = amt(); return { id, kind: 'purchaseEquipment', cost, salvage: Math.floor(rand() * (cost + 1) * 0.2), usefulLifeYears: 1 + Math.floor(rand() * 8), payment: 'cash' }; }
      case 4: return { id, kind: 'depreciate', assetId: idOf(q.assets), months: months() };
      case 5: return { id, kind: 'accrueExpense', nature: pick(['wages', 'other'] as const), amount: amt() };
      case 6: { const nature = pick(['wages', 'other'] as const); return { id, kind: 'payAccrued', nature, amount: upTo(q.accrued[nature]) }; }
      case 7: return { id, kind: 'payWages', amount: amt() };
      case 8: return { id, kind: 'receiveAdvance', amount: amt(), coverageMonths: 1 + Math.floor(rand() * 12) };
      case 9: return { id, kind: 'recognizeDeferred', contractId: idOf(q.contracts), months: months() };
      case 10: return { id, kind: 'receiveDeposit', amount: amt() };
      case 11: { const d = idOf(q.depositsBy); return { id, kind: 'applyDeposit', depositId: d, amount: upTo(q.depositsBy.get(d) ?? 0), costOfGoods: upTo(q.inv) }; }
      case 12: { const d = idOf(q.depositsBy); return { id, kind: 'refundDeposit', depositId: d, amount: upTo(q.depositsBy.get(d) ?? 0) }; }
      case 13: return { id, kind: 'estimateCreditLosses', expectedLossRate: pick(LOSS_RATES) };
      case 14: return { id, kind: 'writeOffReceivable', amount: rand() < 0.1 ? upTo(q.ar) : upTo(Math.min(q.ar, q.allow)) };
      case 15: {
        const amount = upTo(q.writtenOff - q.recovered);
        const rel = releaseFor(Math.max(0, q.allow + amount - q.ar), q.allow + amount);
        return rel === undefined ? { id, kind: 'recoverReceivable', amount } : { id, kind: 'recoverReceivable', amount, allowanceRelease: rel };
      }
      case 16: {
        const a = idOf(q.assets); const x = q.assets.get(a);
        return { id, kind: 'disposeAsset', assetId: a, proceeds: rand() < 0.15 ? 0 : x && rand() < 0.3 ? x.cost - x.ad : upTo(x ? x.cost : 0) };
      }
      case 17: return { id, kind: 'repurchaseShares', amount: amt() };
      case 18: {
        const cost = upTo(q.tCost); const r = rand();
        return { id, kind: 'reissueTreasuryShares', cost, proceeds: r < 0.25 ? cost : r < 0.35 ? 0 : Math.floor(cost * (0.4 + rand() * 1.2)) };
      }
      case 19: return { id, kind: 'issueEquity', amount: amt() };
      default: return { id, kind: 'payIncomeTax', amount: upTo(Math.max(0, taxOf(q, taxOn, ppm) - q.taxPaid)) };
    }
  }
  function invalidTx(id: string): Transaction {
    return pick<Transaction>([
      { id, kind: 'writeOffReceivable', amount: -1 },
      { id, kind: 'estimateCreditLosses', expectedLossRate: 1.5 },
      { id, kind: 'estimateCreditLosses', expectedLossRate: -0.01 },
      { id, kind: 'recognizeDeferred', contractId: 'no-such-contract', months: 1 },
      { id, kind: 'reissueTreasuryShares', cost: 0, proceeds: 100 },
      { id, kind: 'accrueExpense', nature: 'bonus' as 'wages', amount: 100 },
      { id, kind: 'receiveAdvance', amount: 100, coverageMonths: 13 },
      { id, kind: 'disposeAsset', assetId: 'qa1', proceeds: -5 },
      { id, kind: 'collectReceivable', amount: 0, allowanceRelease: -1 },
      { id, kind: 'recoverReceivable', amount: 0.5 },
      { id, kind: 'applyDeposit', depositId: 'no-such-deposit', amount: 1, costOfGoods: 0 },
      // Raw entries cannot reach the Tier 1 mechanics: retained earnings, treasury stock or an activity tag.
      j(id, [{ account: 'retainedEarnings', side: 'debit', amount: 500 }, { account: 'cash', side: 'credit', amount: 500, cashFlow: 'repurchaseOfShares' }]),
      j(id, [{ account: 'treasuryStock', side: 'debit', amount: 500 }, { account: 'cash', side: 'credit', amount: 500, cashFlow: 'repurchaseOfShares' }]),
      j(id, [{ account: 'cash', side: 'debit', amount: 500, cashFlow: 'proceedsFromSaleOfAssets' }, { account: 'gainLossOnDisposal', side: 'credit', amount: 500 }]),
      j(id, [{ account: 'creditLossExpense', side: 'debit', amount: 500, activity: 'investing' }, { account: 'allowanceForCreditLosses', side: 'credit', amount: 500 }]),
    ]);
  }

  const SEQUENCES = 300;
  const LENGTH = 30;
  let states = 0, accepted = 0, rejectedValid = 0, invalidRejected = 0, invalidTried = 0, richSeqs = 0;
  let invariantFailures = 0, oracleMismatch = 0, rejectionMutated = 0, disagree = 0, replayMismatch = 0, noRevenueFromEquity = 0;
  const ruleCodes = new Set<string>();
  const kindsAccepted = new Set<string>();
  const examples: string[] = [];
  const line = (r: Report, k: string) => [...r.cashFlow.operatingDirect.lines, ...r.cashFlow.investing.lines, ...r.cashFlow.financing.lines].find((l) => l.key === k)?.amount ?? 0;
  for (let s = 0; s < SEQUENCES; s++) {
    const taxOn = s % 2 === 1;
    const rich = s % 3 !== 0;
    if (rich) richSeqs++;
    const rate = pick(RATES);
    const ppm = Math.round(rate * 1e6);
    const settings = taxOn ? TAX(rate) : DEFAULT_SETTINGS;
    const opening = rich ? OPEN1 : DEFAULT_OPENING;
    let state = ledger(opening, settings);
    const q = fresh(rich);
    const posted: Transaction[] = [];
    for (let k = 0; k < LENGTH; k++) {
      const bad = rand() < 0.1;
      const tx = bad ? invalidTx(`q${s}k${k}`) : randomTx(`q${s}k${k}`, q, taxOn, ppm);
      posted.push(tx);
      const before = json(state);
      const r = postTransaction(state, tx);
      if (bad) {
        invalidTried++;
        if (r.status === 'rejected') invalidRejected++;
        else if (examples.length < 3) examples.push(`invalid accepted: ${json(tx)}`);
        if (r.state !== state || json(r.state) !== before) rejectionMutated++;
        continue;
      }
      const revBefore = q.rev, niBefore = pti(q);
      const expectOk = oracle(q, tx, taxOn, ppm);
      if ((r.status === 'accepted') !== expectOk) { disagree++; if (examples.length < 3) examples.push(`${tx.id} ${tx.kind} oracle ${expectOk} ${json(codes(r))}`); }
      if (r.status === 'rejected') { rejectedValid++; codes(r).forEach((c) => ruleCodes.add(c)); if (r.state !== state || json(r.state) !== before) rejectionMutated++; continue; }
      accepted++;
      kindsAccepted.add(tx.kind);
      if ((tx.kind === 'repurchaseShares' || tx.kind === 'reissueTreasuryShares') && (q.rev !== revBefore || pti(q) !== niBefore)) noRevenueFromEquity++;
      state = r.state;
      states++;
      const rep = state.report;
      if (!allOk(rep)) invariantFailures++;
      const tax = taxOf(q, taxOn, ppm);
      const ni = pti(q) - tax;
      const taxPay = Math.max(0, tax - q.taxPaid);
      const taxRecv = Math.max(0, q.taxPaid - tax);
      const b = rep.balances;
      const re = q.re0 + ni - q.reCharged;
      const checks: [string, number, number][] = [
        ['cash', b.cash, q.cash], ['ar', b.accountsReceivable, q.ar], ['allowance', b.allowanceForCreditLosses, q.allow], ['inventory', b.inventory, q.inv],
        ['prepaid', b.prepaidExpenses, 0], ['taxRecv', b.incomeTaxReceivable, taxRecv], ['ppe', b.propertyPlantEquipment, q.ppe], ['ad', b.accumulatedDepreciation, q.ad],
        ['ap', b.accountsPayable, q.ap], ['accrued', b.accruedLiabilities, q.accrued.wages + q.accrued.other], ['intPay', b.interestPayable, 0],
        ['taxPay', b.incomeTaxPayable, taxPay], ['deferred', b.deferredRevenue, q.deferred], ['deposits', b.customerDeposits, q.deposits],
        ['divPay', b.dividendsPayable, 0], ['notesC', b.notesPayableCurrent, 0], ['notesN', b.notesPayableNoncurrent, 0],
        ['stock', b.commonStockAndApic, q.stock], ['apicT', b.paidInCapitalTreasury, q.apicT], ['reLedger', b.retainedEarnings, q.re0 - q.reCharged],
        ['treasury', b.treasuryStock, q.ts], ['rev', b.revenue, q.rev], ['cogs', b.costOfGoodsSold, q.cogs], ['wages', b.wagesExpense, q.wages],
        ['dep', b.depreciationExpense, q.dep], ['opex', b.operatingExpense, q.opex], ['cle', b.creditLossExpense, q.cle], ['gl', b.gainLossOnDisposal, q.gl],
        ['int', b.interestExpense, 0], ['taxExp', b.incomeTaxExpense, tax],
        ['revenue line', rep.incomeStatement.totalRevenue, q.rev], ['other operating', rep.incomeStatement.totalOtherOperating, q.gl],
        ['operating income', rep.incomeStatement.operatingIncome, pti(q)], ['pti', rep.incomeStatement.pretaxIncome, pti(q)], ['ni', rep.incomeStatement.netIncome, ni],
        ['ncA', rep.balanceSheet.totalNoncurrentAssets, q.ppe - q.ad],
        ['equity', rep.balanceSheet.totalEquity, q.stock + q.apicT + re - q.ts], ['re', bs(rep, 'retainedEarnings'), re],
        ['re charge', rep.retainedEarnings.treasuryReissuanceCharges, q.reCharged], ['re closing', rep.retainedEarnings.closing, re],
        ['opCash', rep.cashFlow.operatingDirect.total, q.opCash], ['opIndirect', rep.cashFlow.operatingIndirect.total, q.opCash],
        ['invCash', rep.cashFlow.investing.total, q.invCash], ['finCash', rep.cashFlow.financing.total, q.finCash], ['closingCash', rep.cashFlow.closingCash, q.cash],
        ['receipts', line(rep, 'receiptsFromCustomers'), q.receipts], ['to employees', line(rep, 'paymentsToEmployees'), -q.toEmployees],
        ['refunds', line(rep, 'refundsToCustomers'), -q.refunds], ['sale proceeds', line(rep, 'proceedsFromSaleOfAssets'), q.saleProceeds],
        ['repurchases', line(rep, 'repurchaseOfShares'), -q.repurchased], ['reissues', line(rep, 'proceedsFromReissuingShares'), q.reissued],
      ];
      const sl = rep.subledgers;
      checks.push(['accrued record', sl.accrued.wages * 1e9 + sl.accrued.other, q.accrued.wages * 1e9 + q.accrued.other]);
      checks.push(['credit loss record', sl.creditLosses.writtenOff * 1e9 + sl.creditLosses.recovered, q.writtenOff * 1e9 + q.recovered]);
      checks.push(['treasury record', json([sl.treasury.cost, sl.treasury.gains, sl.treasury.retainedEarningsCharged]) === json([q.tCost, q.tGains, q.reCharged]) ? 1 : 0, 1]);
      for (const c of sl.contracts) { const x = q.contracts.get(c.id); checks.push([`contract ${c.id}`, c.remaining * 100 + c.monthsRecognized, x ? x.rem * 100 + x.done : NaN]); }
      for (const d of sl.deposits) checks.push([`deposit ${d.id}`, d.unapplied, q.depositsBy.get(d.id) ?? NaN]);
      for (const a of sl.assets) {
        const x = q.assets.get(a.id);
        checks.push([`asset ${a.id}`, json([a.cost, a.accumulatedDepreciation, a.monthsTaken, a.disposal?.gainLoss ?? null]) === json(x ? [x.cost, x.ad, x.taken, x.disposed ? x.gl : null] : []) ? 1 : 0, 1]);
      }
      checks.push(['record counts', sl.assets.length * 1e6 + sl.contracts.length * 1e3 + sl.deposits.length, q.assets.size * 1e6 + q.contracts.size * 1e3 + q.depositsBy.size]);
      for (const [name, got, want] of checks) {
        if (got !== want) { oracleMismatch++; if (examples.length < 3) examples.push(`${tx.id} ${tx.kind} ${name}: engine ${got}, oracle ${want}`); }
      }
    }
    const rr = replay({ opening, settings, transactions: posted });
    if (!rr.ok || json(rr.final) !== json(state)) replayMismatch++;
  }
  if (examples.length) console.log('    examples:', examples.join(' | '));
  console.log(`    ${SEQUENCES} sequences × ${LENGTH} (${richSeqs} from a Tier 1 opening position): ${accepted} accepted, ${rejectedValid} rejected by rule, ${invalidRejected}/${invalidTried} invalid rejected`);
  console.log(`    rule rejections seen: ${[...ruleCodes].sort().join(', ')}`);
  const TIER1_KINDS = ['accrueExpense', 'payAccrued', 'payWages', 'receiveAdvance', 'recognizeDeferred', 'receiveDeposit', 'applyDeposit', 'refundDeposit',
    'estimateCreditLosses', 'writeOffReceivable', 'recoverReceivable', 'disposeAsset', 'repurchaseShares', 'reissueTreasuryShares'];
  say(`Tier 1 property: every invariant (18; 5E.3: was 15) holds in all ${states} accepted states`, states > 4000 && invariantFailures === 0);
  say('Tier 1 property: all 30 balances, income statement and equity subtotals, every cash flow total and Tier 1 line, and every record equal the oracle', oracleMismatch === 0);
  say('Tier 1 property: the engine accepts and rejects exactly where the oracle does', disagree === 0 && rejectedValid > 500);
  say('Tier 1 property: each of the 14 Tier 1 kinds was accepted in the sequences', TIER1_KINDS.every((k) => kindsAccepted.has(k)));
  const EXPECTED = ['ACCRUAL_OVERPAID', 'ALLOWANCE_EXCEEDS_RECEIVABLES', 'ALLOWANCE_RELEASE_EXCEEDS_ALLOWANCE', 'ASSET_DISPOSED', 'DEFERRAL_EXCEEDS_REMAINING',
    'DEPOSIT_EXCEEDS_UNAPPLIED', 'RECOVERY_EXCEEDS_WRITTEN_OFF', 'TREASURY_REISSUE_EXCEEDS_HELD', 'UNKNOWN_RECORD', 'WRITE_OFF_EXCEEDS_ALLOWANCE', 'WRITE_OFF_EXCEEDS_RECEIVABLE'];
  say('Tier 1 property: the sequences exercised every Tier 1 rejection rule', EXPECTED.every((c) => ruleCodes.has(c)), );
  say(`Tier 1 property: all ${invalidTried} injected invalid Tier 1 transactions (including raw entries on retained earnings, treasury stock and disposal accounts) are rejected`, invalidTried > 500 && invalidRejected === invalidTried);
  say('Tier 1 property: no rejection changed the state', rejectionMutated === 0);
  say('Tier 1 property: replaying each sequence reconstructs the identical final state', replayMismatch === 0);
  say('Tier 1 property: share repurchases and reissues never changed revenue or income in the oracle', noRevenueFromEquity === 0);
}

// ---- R. Tier 1 hand benchmarks and tamper detection (Phase 5E.2) -----------------------------------
h.section('R. Tier 1 hand benchmarks (Phase 5E.2)');
console.log('R. Tier 1 hand-calculated benchmarks and tamper detection');
{
  const post = (opening: OpeningPosition | OpeningBalances, txs: Transaction[], settings: LedgerSettings = DEFAULT_SETTINGS) => postAll(ledger(opening, settings), txs);
  const lineOr0 = (r: Report, k: string) => [...r.cashFlow.operatingDirect.lines, ...r.cashFlow.investing.lines, ...r.cashFlow.financing.lines].find((l) => l.key === k)?.amount ?? 0;
  const adj = (r: Report, k: AccountId) => r.cashFlow.operatingIndirect.noncashAdjustments.find((l) => l.key === k)?.amount ?? 0;
  const wcl = (r: Report, k: AccountId) => r.cashFlow.operatingIndirect.workingCapital.find((l) => l.key === k)?.amount ?? 0;

  // 4.1 Accrued wages 8,000, then 5,000 paid: expense 8,000, cash −5,000, accrued 3,000; indirect +3,000 working capital.
  {
    const r = post(DEFAULT_OPENING, [{ id: 'a1', kind: 'accrueExpense', nature: 'wages', amount: usd(8000) }, { id: 'a2', kind: 'payAccrued', nature: 'wages', amount: usd(5000) }]).report;
    say('accrued wages 8,000 then paid 5,000: wages expense 8,000, net income −8,000, cash −5,000, accrued 3,000',
      r.balances.wagesExpense === usd(8000) && r.incomeStatement.netIncome === -usd(8000) && r.cashFlow.netChange === -usd(5000) && r.balances.accruedLiabilities === usd(3000) && allOk(r));
    say('…direct: paid to employees −5,000; indirect: −8,000 + increase in accrued liabilities 3,000 = −5,000',
      lineOr0(r, 'paymentsToEmployees') === -usd(5000) && wcl(r, 'accruedLiabilities') === usd(3000) && r.cashFlow.operatingIndirect.total === -usd(5000));
    const s = post(DEFAULT_OPENING, [{ id: 'a1', kind: 'accrueExpense', nature: 'wages', amount: usd(100) }]);
    rejects('paying 1¢ more than the accrued wages', s, { id: 'a2', kind: 'payAccrued', nature: 'wages', amount: usd(100) + 1 }, 'ACCRUAL_OVERPAID');
    rejects('paying accrued expenses of the other nature', s, { id: 'a3', kind: 'payAccrued', nature: 'other', amount: 1 }, 'ACCRUAL_OVERPAID');
  }
  // 4.2 Advance 12,000 for 12 months, 3 recognised: revenue 3,000, deferred 9,000, operating cash +12,000.
  {
    const r = post(DEFAULT_OPENING, [{ id: 'd1', kind: 'receiveAdvance', amount: usd(12000), coverageMonths: 12 }, { id: 'd2', kind: 'recognizeDeferred', contractId: 'd1', months: 3 }]).report;
    say('advance 12,000 over 12 months, 3 provided: revenue 3,000, deferred revenue 9,000, operating cash +12,000',
      r.balances.revenue === usd(3000) && r.balances.deferredRevenue === usd(9000) && r.cashFlow.operatingDirect.total === usd(12000) && allOk(r));
    say('…indirect: net income 3,000 + increase in deferred revenue 9,000 = 12,000', wcl(r, 'deferredRevenue') === usd(9000) && r.cashFlow.operatingIndirect.total === usd(12000));
    const odd = post(DEFAULT_OPENING, [{ id: 'd1', kind: 'receiveAdvance', amount: 1000, coverageMonths: 3 }, { id: 'd2', kind: 'recognizeDeferred', contractId: 'd1', months: 1 },
      { id: 'd3', kind: 'recognizeDeferred', contractId: 'd1', months: 1 }, { id: 'd4', kind: 'recognizeDeferred', contractId: 'd1', months: 1 }]);
    say('10.00 over 3 months recognises 3.33, 3.34, 3.33 and ends at exactly zero', json(odd.report.journal.map((e) => e.lines[0].amount)) === json([1000, 333, 334, 333]) && odd.report.balances.deferredRevenue === 0);
    rejects('a fourth month of a three-month plan', odd, { id: 'd5', kind: 'recognizeDeferred', contractId: 'd1', months: 1 }, 'DEFERRAL_EXCEEDS_REMAINING');
    // Deposits: 5,000 received, 3,000 applied with cost 1,800, 2,000 refunded.
    const p = post({ cash: usd(10000), inventory: usd(5000), commonStockAndApic: usd(15000) }, [
      { id: 'p1', kind: 'receiveDeposit', amount: usd(5000) },
      { id: 'p2', kind: 'applyDeposit', depositId: 'p1', amount: usd(3000), costOfGoods: usd(1800) },
      { id: 'p3', kind: 'refundDeposit', depositId: 'p1', amount: usd(2000) },
    ]).report;
    say('deposit 5,000, 3,000 applied (cost 1,800), 2,000 refunded: revenue 3,000, deposits 0, cash +3,000, refund −2,000 in operating',
      p.balances.revenue === usd(3000) && p.balances.customerDeposits === 0 && p.cashFlow.netChange === usd(3000) && lineOr0(p, 'refundsToCustomers') === -usd(2000) && p.subledgers.deposits[0].applied === usd(3000) && p.subledgers.deposits[0].refunded === usd(2000) && allOk(p));
    say('receiving a deposit or an advance is not revenue', post(DEFAULT_OPENING, [{ id: 'x', kind: 'receiveDeposit', amount: 500 }, { id: 'y', kind: 'receiveAdvance', amount: 500, coverageMonths: 2 }]).report.balances.revenue === 0);
  }
  // 4.3 Credit losses: AR 40,000 × 5% → allowance 2,000; write off 1,500 → gross 38,500, allowance 500, net 38,000.
  {
    const base = { cash: usd(10000), accountsReceivable: usd(40000), commonStockAndApic: usd(50000) };
    const s1 = post(base, [{ id: 'c1', kind: 'estimateCreditLosses', expectedLossRate: 0.05 }]);
    say('receivables 40,000 at 5%: allowance 2,000 and credit loss expense 2,000; no cash moves',
      s1.report.balances.allowanceForCreditLosses === usd(2000) && s1.report.balances.creditLossExpense === usd(2000) && s1.report.cashFlow.netChange === 0 && allOk(s1.report));
    const s2 = postAll(s1, [{ id: 'c2', kind: 'writeOffReceivable', amount: usd(1500) }]);
    say('writing off 1,500: gross 38,500, allowance 500, net 38,000; no expense and no cash',
      s2.report.balances.accountsReceivable === usd(38500) && s2.report.balances.allowanceForCreditLosses === usd(500) && bs(s2.report, 'accountsReceivable') + bs(s2.report, 'allowanceForCreditLosses') === usd(38000)
      && s2.report.balances.creditLossExpense === usd(2000) && s2.report.cashFlow.netChange === 0 && allOk(s2.report));
    say('…the indirect view: expense 2,000 is in net income and the net receivable change is shown on one line', wcl(s2.report, 'accountsReceivable') === usd(2000) && s2.report.cashFlow.operatingIndirect.total === 0);
    rejects('a write-off larger than the allowance', s2, { id: 'c3', kind: 'writeOffReceivable', amount: usd(500) + 1 }, 'WRITE_OFF_EXCEEDS_ALLOWANCE');
    const full = postAll(s2, [{ id: 'c3', kind: 'writeOffReceivable', amount: usd(500) }]);
    say('a complete write-off of the remaining allowance leaves it at zero, gross 38,000', full.report.balances.allowanceForCreditLosses === 0 && full.report.balances.accountsReceivable === usd(38000) && allOk(full.report));
    // Partial and repeated recoveries: 1,500 + 500 written off; recover 600, then 900.
    const r1 = postAll(full, [{ id: 'c4', kind: 'recoverReceivable', amount: usd(600) }]);
    say('recovering 600: the receivable is reinstated and collected, cash +600 in operating receipts, allowance 600, gross unchanged',
      r1.report.cashFlow.netChange === usd(600) && lineOr0(r1.report, 'receiptsFromCustomers') === usd(600) && r1.report.balances.allowanceForCreditLosses === usd(600)
      && r1.report.balances.accountsReceivable === usd(38000) && r1.report.journal.filter((e) => e.transactionId === 'c4').length === 2 && allOk(r1.report));
    const r2 = postAll(r1, [{ id: 'c5', kind: 'recoverReceivable', amount: usd(900) }]);
    say('a second, repeated recovery of 900 is accepted; 1,500 of 2,000 written off is now recovered', r2.report.subledgers.creditLosses.recovered === usd(1500) && r2.report.subledgers.creditLosses.writtenOff === usd(2000) && allOk(r2.report));
    rejects('recovering more than is left written off (500 + 1¢)', r2, { id: 'c6', kind: 'recoverReceivable', amount: usd(500) + 1 }, 'RECOVERY_EXCEEDS_WRITTEN_OFF');
    say('a recovery is recorded only when cash arrives: its entries move cash by exactly the amount recovered', r2.report.journal.filter((e) => e.transactionId === 'c5').flatMap((e) => e.lines).filter((l) => l.account === 'cash').reduce((t, l) => t + (l.side === 'debit' ? l.amount : -l.amount), 0) === usd(900));
    // Collection after an estimate: AR 1,000, allowance 300; collecting 900 needs 200 released.
    const c = post({ cash: usd(1000), accountsReceivable: usd(1000), commonStockAndApic: usd(2000) }, [{ id: 'e1', kind: 'estimateCreditLosses', expectedLossRate: 0.3 }]);
    rejects('collecting 900 without releasing the allowance it leaves above receivables', c, { id: 'e2', kind: 'collectReceivable', amount: usd(900) }, 'ALLOWANCE_EXCEEDS_RECEIVABLES');
    rejects('releasing more than the allowance', c, { id: 'e2', kind: 'collectReceivable', amount: usd(900), allowanceRelease: usd(300) + 1 }, 'ALLOWANCE_RELEASE_EXCEEDS_ALLOWANCE');
    const c2 = postAll(c, [{ id: 'e2', kind: 'collectReceivable', amount: usd(900), allowanceRelease: usd(200) }]);
    say('collecting 900 with an explicit 200 release: allowance 100, credit loss expense 300 − 200 = 100, a separate re-estimate entry, cash +900',
      c2.report.balances.allowanceForCreditLosses === usd(100) && c2.report.balances.creditLossExpense === usd(100) && c2.report.cashFlow.netChange === usd(900)
      && c2.report.journal.filter((e) => e.transactionId === 'e2').length === 2 && allOk(c2.report));
    // An opening allowance, then an estimate that reduces it: a legitimate reversal, no invented income beyond the release.
    const o = post({ cash: usd(1000), accountsReceivable: usd(10000), allowanceForCreditLosses: usd(800), commonStockAndApic: usd(10200) }, [{ id: 'f1', kind: 'estimateCreditLosses', expectedLossRate: 0.05 }]);
    say('an opening allowance of 800 re-estimated at 5% of 10,000: reduced to 500, a credit loss expense reversal of −300', o.report.balances.allowanceForCreditLosses === usd(500) && o.report.balances.creditLossExpense === -usd(300) && allOk(o.report));
    say('an estimate that matches the allowance posts nothing', postAll(o, [{ id: 'f2', kind: 'estimateCreditLosses', expectedLossRate: 0.05 }]).report.journal.length === o.report.journal.length);
    const bad = createLedger({ balances: { accountsReceivable: 100, allowanceForCreditLosses: 101, commonStockAndApic: -1 } }, DEFAULT_SETTINGS);
    say('an opening allowance larger than receivables is refused, not clamped', !bad.ok);
    const zeroRec = postAll(r1, [{ id: 'c7', kind: 'recoverReceivable', amount: 0, allowanceRelease: usd(100) }]);
    say('a zero recovery with an explicit release posts just the release (not silently dropped)', zeroRec.report.balances.allowanceForCreditLosses === usd(500) && zeroRec.report.journal.filter((e) => e.transactionId === 'c7').length === 1);
  }
  // 4.4 Disposal: cost 36,000, salvage 6,000, 5 years, 12 months depreciated = 6,000; proceeds 27,000 → loss 3,000.
  {
    const s = post(DEFAULT_OPENING, [equip('e1', usd(36000), 5, usd(6000)), { id: 'e2', kind: 'depreciate', assetId: 'e1', months: 12 }]);
    const sell = (proceeds: number) => postAll(s, [{ id: 'e3', kind: 'disposeAsset', assetId: 'e1', proceeds }]);
    const loss = sell(usd(27000)).report;
    say('cost 36,000, depreciation 6,000, proceeds 27,000: loss 3,000; PPE and accumulated depreciation removed',
      loss.balances.gainLossOnDisposal === -usd(3000) && loss.balances.propertyPlantEquipment === 0 && loss.balances.accumulatedDepreciation === 0 && loss.subledgers.assets[0].disposal?.carryingAmount === usd(30000) && allOk(loss));
    say('…proceeds +27,000 in investing (with the −36,000 purchase), nothing in operating; loss added back in the indirect view',
      lineOr0(loss, 'proceedsFromSaleOfAssets') === usd(27000) && loss.cashFlow.investing.total === -usd(9000) && loss.cashFlow.operatingDirect.total === 0
      && adj(loss, 'gainLossOnDisposal') === usd(3000) && adj(loss, 'accumulatedDepreciation') === usd(6000) && loss.cashFlow.operatingIndirect.total === 0);
    say('…the loss is in other operating items, apart from revenue: revenue 0, operating income −9,000', loss.incomeStatement.totalRevenue === 0 && loss.incomeStatement.totalOtherOperating === -usd(3000) && loss.incomeStatement.operatingIncome === -usd(9000));
    const gain = sell(usd(32000)).report;
    say('proceeds 32,000: gain 2,000, subtracted in the indirect view, never counted as revenue', gain.balances.gainLossOnDisposal === usd(2000) && adj(gain, 'gainLossOnDisposal') === -usd(2000) && gain.incomeStatement.totalRevenue === 0 && allOk(gain));
    const even = sell(usd(30000)).report;
    say('proceeds 30,000: break-even, no gain or loss line, investing +30,000', even.balances.gainLossOnDisposal === 0 && lineOr0(even, 'proceedsFromSaleOfAssets') === usd(30000) && allOk(even));
    const scrap = sell(0);
    say('scrapped for nothing: loss 30,000, no cash and no proceeds line', scrap.report.balances.gainLossOnDisposal === -usd(30000) && scrap.report.cashFlow.netChange === -usd(36000) && lineOr0(scrap.report, 'proceedsFromSaleOfAssets') === 0 && allOk(scrap.report));
    rejects('disposing of the same asset twice', scrap, { id: 'e4', kind: 'disposeAsset', assetId: 'e1', proceeds: 1 }, 'ASSET_DISPOSED');
    rejects('depreciating a disposed asset', scrap, { id: 'e5', kind: 'depreciate', assetId: 'e1', months: 1 }, 'ASSET_DISPOSED');
  }
  // 4.5 Treasury stock: repurchase 10,000; reissue cost 6,000 for 8,000 (APIC-T 2,000); cost 4,000 for 1,000 (2,000 from APIC-T, 1,000 RE).
  {
    const s = post(DEFAULT_OPENING, [{ id: 't1', kind: 'repurchaseShares', amount: usd(10000) }]);
    say('repurchase 10,000: treasury stock 10,000, equity −10,000, financing −10,000, no expense', s.report.balances.treasuryStock === usd(10000) && s.report.balanceSheet.totalEquity === usd(90000) && s.report.cashFlow.financing.total === -usd(10000) && s.report.incomeStatement.netIncome === 0 && allOk(s.report));
    const a = postAll(s, [{ id: 't2', kind: 'reissueTreasuryShares', cost: usd(6000), proceeds: usd(8000) }]);
    say('reissue cost 6,000 for 8,000: paid-in capital, treasury stock 2,000; no income', a.report.balances.paidInCapitalTreasury === usd(2000) && a.report.balances.treasuryStock === usd(4000) && a.report.incomeStatement.netIncome === 0 && a.report.incomeStatement.totalRevenue === 0 && allOk(a.report));
    const b = postAll(a, [{ id: 't3', kind: 'reissueTreasuryShares', cost: usd(4000), proceeds: usd(1000) }]);
    say('reissue cost 4,000 for 1,000: 2,000 from treasury paid-in capital, the other 1,000 charged to retained earnings',
      b.report.balances.paidInCapitalTreasury === 0 && b.report.balances.treasuryStock === 0 && b.report.retainedEarnings.treasuryReissuanceCharges === usd(1000) && b.report.retainedEarnings.closing === -usd(1000) && b.report.subledgers.treasury.retainedEarningsCharged === usd(1000) && allOk(b.report));
    say('…general paid-in capital is never used to absorb the shortfall', b.report.balances.commonStockAndApic === usd(100000));
    say('…net income stays 0 and the retained earnings reconciliation names the charge', b.report.incomeStatement.netIncome === 0 && b.report.retainedEarnings.closing === b.report.retainedEarnings.opening + b.report.retainedEarnings.netIncome - b.report.retainedEarnings.dividendsDeclared - b.report.retainedEarnings.treasuryReissuanceCharges);
    say('…financing shows the buyback −10,000 and the two reissues +9,000', lineOr0(b.report, 'repurchaseOfShares') === -usd(10000) && lineOr0(b.report, 'proceedsFromReissuingShares') === usd(9000));
    rejects('reissuing more treasury cost than is held', a, { id: 't4', kind: 'reissueTreasuryShares', cost: usd(4000) + 1, proceeds: usd(4000) }, 'TREASURY_REISSUE_EXCEEDS_HELD');
    rejects('reissuing with no stated cost', a, { id: 't4', kind: 'reissueTreasuryShares', cost: 0, proceeds: usd(1) }, 'TREASURY_COST_REQUIRED');
    const atCost = postAll(a, [{ id: 't4', kind: 'reissueTreasuryShares', cost: usd(1000), proceeds: usd(1000) }]);
    say('reissue at cost: no paid-in capital change and no retained earnings charge', atCost.report.balances.paidInCapitalTreasury === usd(2000) && atCost.report.retainedEarnings.treasuryReissuanceCharges === 0);
    const raw = postTransaction(a, j('t9', [{ account: 'retainedEarnings', side: 'debit', amount: 100 }, { account: 'treasuryStock', side: 'credit', amount: 100 }]));
    say('a raw entry cannot charge retained earnings for a reissue', raw.status === 'rejected' && raw.state === a);
  }
  // Tamper detection for the three new invariants.
  {
    const run = replay({ opening: { cash: usd(10000), accountsReceivable: usd(4000), commonStockAndApic: usd(14000) }, settings: DEFAULT_SETTINGS, transactions: [
      { id: 'm1', kind: 'estimateCreditLosses', expectedLossRate: 0.1 }, equip('m2', usd(3000), 3), { id: 'm3', kind: 'depreciate', assetId: 'm2', months: 6 },
      { id: 'm4', kind: 'disposeAsset', assetId: 'm2', proceeds: usd(2000) }, { id: 'm5', kind: 'repurchaseShares', amount: usd(500) },
      { id: 'm6', kind: 'reissueTreasuryShares', cost: usd(200), proceeds: usd(300) },
    ] });
    if (!run.ok) throw new Error('R: tamper run failed');
    const r = run.final.report; const s = run.final.settings;
    const tamper = (f: (x: Report) => void) => { const c = JSON.parse(json(r)) as Report; f(c); return checkInvariants(c, s).filter((i) => !i.ok).map((i) => i.id); };
    say('the untampered Tier 1 report passes all 18 invariants (5E.3: was 15)', checkInvariants(r, s).every((i) => i.ok));
    say('an allowance above gross receivables breaks allowance-bounds', tamper((x) => { x.balances.allowanceForCreditLosses = x.balances.accountsReceivable + 1; }).includes('allowance-bounds'));
    say('a negative allowance breaks allowance-bounds', tamper((x) => { x.balances.allowanceForCreditLosses = -1; }).includes('allowance-bounds'));
    say('negative treasury stock or treasury paid-in capital breaks treasury-bounds', tamper((x) => { x.balances.treasuryStock = -1; }).includes('treasury-bounds') && tamper((x) => { x.balances.paidInCapitalTreasury = -1; }).includes('treasury-bounds'));
    say('a disposal gain left in operating cash (adjustment removed) breaks gain-loss-neutrality',
      tamper((x) => { const l = x.cashFlow.operatingIndirect.noncashAdjustments.find((y) => y.key === 'gainLossOnDisposal'); if (l) l.amount = 0; }).includes('gain-loss-neutrality'));
    say('the depreciation removed by a disposal counted as an add-back breaks gain-loss-neutrality',
      tamper((x) => { const l = x.cashFlow.operatingIndirect.noncashAdjustments.find((y) => y.key === 'accumulatedDepreciation'); if (l) l.amount += 50000; }).includes('gain-loss-neutrality'));
    say('a treasury charge left out of the retained earnings reconciliation breaks the earnings link', (() => {
      const run2 = replay({ settings: DEFAULT_SETTINGS, transactions: [{ id: 'n1', kind: 'repurchaseShares', amount: usd(500) }, { id: 'n2', kind: 'reissueTreasuryShares', cost: usd(500), proceeds: usd(100) }] });
      if (!run2.ok) return false;
      const c = JSON.parse(json(run2.final.report)) as Report;
      c.retainedEarnings.treasuryReissuanceCharges = 0;
      return checkInvariants(c, run2.final.settings).some((i) => i.id === 'earnings-link' && !i.ok);
    })());
  }
}

// ---- S. Tier 2 seeded sequences against an independent oracle (Phase 5E.3) ------------------------
h.section('S. Tier 2 seeded sequences (independent oracle, Phase 5E.3)');
console.log('S. Tier 2 seeded random sequences against an independent oracle');
{
  // Written from ACCOUNTS_SPEC §4.6–4.10 and ACCOUNTING_LAB_SPEC §16 (the 5E.3 deviations), not from the engine: it
  // imports none of inventory.ts, depreciation.ts or records.ts, and never builds a journal entry. Its own random
  // stream (seed 5303) leaves sections G and Q, and their pinned fingerprints, untouched.
  type Flow = 'fifo' | 'lifo' | 'movingAverage';
  interface SL { units: number; cost: number }
  interface SS { units: number; price: number; payment: 'cash' | 'credit'; cost: number; rU: number; rRev: number; rCost: number }
  interface SA {
    intangible: boolean; cost: number; ad: number; ai: number; salvage: number; method: 'sl' | 'db' | 'uop'; f: number;
    startV: number; base: number; n: number; taken: number; U: number; ut: number; period: number; disposed: boolean;
  }
  interface S {
    flow: Flow; mode: null | 'cost' | 'units'; layers: SL[]; sales: Map<string, SS>; wd: number;
    cash: number; ar: number; inv: number; ap: number; land: number; ppe: number; ad: number; ai: number; intang: number; aam: number;
    notesC: number; notesN: number; stock: number; re0: number;
    rev: number; srd: number; cogs: number; dep: number; amort: number; imp: number; gl: number;
    opCash: number; invCash: number; finCash: number; refunds: number; landPaid: number; intangPaid: number; receipts: number;
    assets: Map<string, SA>; landIds: Set<string>;
  }
  // Half away from zero for non-negative a × b ÷ c, exactly (BigInt), as ACCOUNTS_SPEC §2 rounds every share.
  const R = (a: number, b: number, c: number) => (c === 0 ? 0 : Number((2n * BigInt(a) * BigInt(b) + BigInt(c)) / (2n * BigInt(c))));
  // Opening: assets 50,000 + 1,750 + 30,000 + 12,000 − 3,000 + 40,000 − 10,000 = 120,750 = paid-in 100,000 + retained 20,750.
  const OPEN2: OpeningPosition = {
    balances: {
      cash: usd(50000), inventory: usd(1750), land: usd(30000), intangibleAssets: usd(12000), accumulatedAmortization: usd(3000),
      propertyPlantEquipment: usd(40000), accumulatedDepreciation: usd(10000), commonStockAndApic: usd(100000), retainedEarnings: usd(20750),
    },
    inventoryLayers: [{ id: 'L1', units: 100, cost: usd(1000) }, { id: 'L2', units: 50, cost: usd(750) }],
    land: [{ id: 'P1', cost: usd(30000) }],
    intangibles: [{ id: 'I1', cost: usd(12000), accumulatedAmortization: usd(3000), remainingLifeMonths: 36 }],
    assets: [{ id: 'E1', cost: usd(40000), accumulatedDepreciation: usd(10000), salvage: usd(4000), remainingLifeMonths: 48 }],
  };
  function fresh(rich: boolean, flow: Flow): S {
    const z: S = {
      flow, mode: null, layers: [], sales: new Map(), wd: 0, cash: usd(100000), ar: 0, inv: 0, ap: 0, land: 0, ppe: 0, ad: 0, ai: 0, intang: 0, aam: 0,
      notesC: 0, notesN: 0, stock: usd(100000), re0: 0, rev: 0, srd: 0, cogs: 0, dep: 0, amort: 0, imp: 0, gl: 0,
      opCash: 0, invCash: 0, finCash: 0, refunds: 0, landPaid: 0, intangPaid: 0, receipts: 0, assets: new Map(), landIds: new Set(),
    };
    if (!rich) return z;
    Object.assign(z, { mode: 'units', layers: [{ units: 100, cost: usd(1000) }, { units: 50, cost: usd(750) }], cash: usd(50000), inv: usd(1750),
      land: usd(30000), intang: usd(12000), aam: usd(3000), ppe: usd(40000), ad: usd(10000), re0: usd(20750) });
    z.landIds.add('P1');
    z.assets.set('I1', { intangible: true, cost: usd(12000), ad: usd(3000), ai: 0, salvage: 0, method: 'sl', f: 0, startV: 0, base: usd(9000), n: 36, taken: 0, U: 0, ut: 0, period: 0, disposed: false });
    z.assets.set('E1', { intangible: false, cost: usd(40000), ad: usd(10000), ai: 0, salvage: usd(4000), method: 'sl', f: 0, startV: 0, base: usd(26000), n: 48, taken: 0, U: 0, ut: 0, period: 0, disposed: false });
    return z;
  }
  const onHand = (z: S) => z.layers.reduce((t, l) => ({ units: t.units + l.units, cost: t.cost + l.cost }), { units: 0, cost: 0 });
  const merge = (z: S) => { if (z.flow === 'movingAverage' && z.layers.length > 1) { const t = onHand(z); z.layers = [t]; } };
  const addLayer = (z: S, l: SL) => {
    if (l.units === 0 && l.cost === 0) return;
    if (z.flow === 'movingAverage') { merge(z); if (z.layers.length) { z.layers[0].units += l.units; z.layers[0].cost += l.cost; return; } }
    z.layers.push({ ...l });
  };
  /** Takes units by the cost flow: oldest first (FIFO), newest first (LIFO), or the pool's average; a part of a layer takes its share of cost. */
  function take(z: S, units: number): number {
    merge(z);
    let left = units, cost = 0;
    const idx = z.layers.map((_, i) => i);
    if (z.flow === 'lifo') idx.reverse();
    for (const i of idx) {
      if (left === 0) break;
      const l = z.layers[i];
      const u = Math.min(left, l.units);
      const c = R(l.cost, u, l.units);
      l.units -= u; l.cost -= c; left -= u; cost += c;
    }
    z.layers = z.layers.filter((l) => l.units > 0 || l.cost !== 0);
    return cost;
  }
  /** One write-down test of the whole item; the loss is spread over the layers by their excess over market (§16 deviation). */
  function writeDown(z: S, m: number): number {
    merge(z);
    const t = onHand(z);
    const over = (c: number, u: number) => { const d = BigInt(c) - BigInt(u) * BigInt(m); return d > 0n ? Number(d) : 0; };
    const loss = over(t.cost, t.units);
    if (loss === 0) return 0;
    const ex = z.layers.map((l) => over(l.cost, l.units));
    const tot = ex.reduce((a, b) => a + b, 0);
    let cum = 0, given = 0;
    z.layers.forEach((l, i) => { cum += ex[i]; const upTo = R(loss, cum, tot); l.cost -= upTo - given; given = upTo; });
    return loss;
  }
  const carrying = (a: SA) => a.cost - a.ad - a.ai;
  /** Double-declining (or factor) balance by schedule years, switching to straight line, stopping at salvage (§4.8). */
  function dbYears(a: SA): number[] {
    const ys: number[] = [];
    let v = a.startV, left = a.n;
    while (left > 0) {
      const m = Math.min(12, left);
      const declining = R(v, a.f * m, a.n * 1_000_000);
      const straight = R(v - a.salvage, m, left);
      const y = Math.max(0, Math.min(Math.max(declining, straight), v - a.salvage));
      ys.push(y); v -= y; left -= m;
    }
    return ys;
  }
  function cum(a: SA, t: number): number {
    if (a.method === 'uop') return R(a.base, t, a.U);
    if (a.n === 0) return 0;
    if (a.method === 'sl') return R(a.base, t, a.n);
    const ys = dbYears(a);
    let total = 0, passed = 0;
    for (let i = 0; i < ys.length; i++) {
      const m = Math.min(12, a.n - 12 * i);
      if (t >= passed + m) { total += ys[i]; passed += m; continue; }
      return total + R(ys[i], t - passed, m);
    }
    return total;
  }
  /** A new schedule from the carrying amount now (change of estimate, impairment): nothing recorded is recalculated. */
  function restart(a: SA, salvage: number, months: number, units: number) {
    const c = carrying(a);
    a.salvage = salvage; a.base = c - salvage; a.n = months; a.taken = 0; a.startV = c;
    if (a.method === 'uop') { a.U = units; a.ut = 0; }
  }
  const pti = (z: S) => z.rev - z.srd - z.cogs - z.dep - z.amort - z.imp + z.gl;
  const taxOf = (z: S, on: boolean, ppm: number) => (on ? R(Math.max(0, pti(z)), ppm, 1e6) : 0);
  const unitsMode = (z: S): boolean => {
    if (z.mode === 'units') return true;
    if (z.mode === 'cost' || z.inv !== 0) return false;
    z.mode = 'units';
    return true;
  };
  /** Long-lived lookup as ACCOUNTS_SPEC §4.8–4.10 scope it: land is never depreciated, tested or re-estimated. */
  const longLived = (z: S, id: string) => (z.landIds.has(id) ? null : z.assets.get(id) ?? null);

  function oracle(z: S, t: Transaction): boolean {
    switch (t.kind) {
      case 'issueEquity': z.cash += t.amount; z.stock += t.amount; z.finCash += t.amount; return true;
      case 'purchaseInventory':
        if (t.units !== undefined) { if (!unitsMode(z)) return false; addLayer(z, { units: t.units, cost: t.cost }); }
        else if (t.cost > 0) { if (z.mode === 'units') return false; z.mode = 'cost'; }
        z.inv += t.cost;
        if (t.payment === 'cash') { z.cash -= t.cost; z.opCash -= t.cost; } else z.ap += t.cost;
        return true;
      case 'sale': {
        let cost = t.costOfGoods;
        if (t.units !== undefined) {
          if (!unitsMode(z) || t.units > onHand(z).units) return false;
          cost = take(z, t.units);
          z.sales.set(t.id, { units: t.units, price: t.price, payment: t.payment, cost, rU: 0, rRev: 0, rCost: 0 });
        } else if (cost > 0) { if (z.mode === 'units' || cost > z.inv) return false; z.mode = 'cost'; }
        z.rev += t.price; z.cogs += cost; z.inv -= cost;
        if (t.payment === 'cash') { z.cash += t.price; z.opCash += t.price; z.receipts += t.price; } else z.ar += t.price;
        return true;
      }
      case 'returnSale': {
        const s = z.sales.get(t.saleId);
        if (!s || t.units > s.units - s.rU) return false;
        const after = s.rU + t.units;
        const value = R(s.price, after, s.units) - s.rRev;
        const cost = R(s.cost, after, s.units) - s.rCost;
        let reduce = 0;
        if (s.payment === 'cash') { if (t.refund !== value) return false; }
        else { if (t.refund > value) return false; reduce = value - t.refund; if (reduce > z.ar) return false; }
        s.rU = after; s.rRev += value; s.rCost += cost;
        addLayer(z, { units: t.units, cost });
        z.srd += value; z.cash -= t.refund; z.opCash -= t.refund; z.refunds += t.refund; z.ar -= reduce;
        z.inv += cost; z.cogs -= cost;
        return true;
      }
      case 'collectReceivable': {
        const d = t.discount ?? 0;
        if (t.amount + d > z.ar) return false;
        z.cash += t.amount; z.opCash += t.amount; z.receipts += t.amount; z.ar -= t.amount + d; z.srd += d;
        return true;
      }
      case 'writeDownInventory': {
        if (z.mode !== 'units') return false;
        let m = t.netRealizableValuePerUnit;
        if (z.flow === 'lifo') {
          if (t.replacementCostPerUnit === undefined || t.normalProfitPerUnit === undefined) return false;
          m = Math.min(m, Math.max(t.replacementCostPerUnit, m - t.normalProfitPerUnit));
        }
        const loss = writeDown(z, m);
        z.wd += loss; z.cogs += loss; z.inv -= loss;
        return true;
      }
      case 'purchaseEquipment': {
        if (t.cost === 0) return true;
        const method = t.method === 'decliningBalance' ? 'db' : t.method === 'unitsOfProduction' ? 'uop' : 'sl';
        z.assets.set(t.id, { intangible: false, cost: t.cost, ad: 0, ai: 0, salvage: t.salvage, method, f: Math.round((t.decliningFactor ?? 2) * 1e6),
          startV: t.cost, base: t.cost - t.salvage, n: t.usefulLifeYears * 12, taken: 0, U: t.totalUnits ?? 0, ut: 0, period: 0, disposed: false });
        z.ppe += t.cost; z.cash -= t.cost; z.invCash -= t.cost;
        return true;
      }
      case 'depreciate': {
        const a = z.assets.get(t.assetId);
        if (!a || a.intangible || a.disposed) return false;
        const uop = a.method === 'uop';
        if (uop ? t.units === undefined : t.units !== undefined) return false;
        const u = t.units ?? 0;
        if (uop ? a.ut + u > a.U : a.taken + t.months > a.n) return false;
        if (a.period + t.months > 12) return false;
        if (t.months === 0 && u === 0) return true;
        const d = uop ? cum(a, a.ut + u) - cum(a, a.ut) : cum(a, a.taken + t.months) - cum(a, a.taken);
        if (uop) a.ut += u; else a.taken += t.months;
        a.period += t.months; a.ad += d; z.ad += d; z.dep += d;
        return true;
      }
      case 'amortize': {
        const a = z.assets.get(t.intangibleId);
        if (!a || !a.intangible || a.taken + t.months > a.n || a.period + t.months > 12) return false;
        if (t.months === 0) return true;
        const d = cum(a, a.taken + t.months) - cum(a, a.taken);
        a.taken += t.months; a.period += t.months; a.ad += d; z.aam += d; z.amort += d;
        return true;
      }
      case 'changeEstimate': {
        const a = longLived(z, t.assetId);
        if (!a || a.disposed) return false;
        if (t.remainingLifeMonths === undefined && t.salvage === undefined && t.remainingUnits === undefined) return false;
        const uop = a.method === 'uop';
        if (t.remainingLifeMonths !== undefined && uop) return false;
        if (t.remainingUnits !== undefined && !uop) return false;
        if (a.intangible && (t.salvage ?? 0) !== 0) return false;
        const c = carrying(a);
        const salvage = t.salvage ?? a.salvage;
        const months = t.remainingLifeMonths ?? a.n - a.taken;
        const units = uop ? t.remainingUnits ?? a.U - a.ut : 0;
        if (salvage > c) return false;
        if (c - salvage > 0 && (uop ? units === 0 : months === 0)) return false;
        restart(a, salvage, months, units);
        return true;
      }
      case 'testImpairment': {
        const a = longLived(z, t.assetId);
        if (!a || a.disposed) return false;
        const c = carrying(a);
        const loss = c <= t.undiscountedCashFlows ? 0 : Math.max(0, c - t.fairValue);
        if (loss === 0) return true;
        const salvage = Math.min(a.salvage, c - loss);
        a.ai += loss; z.ai += loss; z.imp += loss;
        restart(a, salvage, a.n - a.taken, a.U - a.ut);
        return true;
      }
      case 'disposeAsset': {
        const a = z.assets.get(t.assetId);
        if (!a || a.intangible || a.disposed) return false;
        const g = t.proceeds - carrying(a);
        z.ppe -= a.cost; z.ad -= a.ad; z.ai -= a.ai; z.gl += g; z.cash += t.proceeds; z.invCash += t.proceeds;
        Object.assign(a, { cost: 0, ad: 0, ai: 0, disposed: true });
        return true;
      }
      case 'purchaseLand':
        if (t.cost === 0) return true;
        z.land += t.cost; z.landIds.add(t.id);
        if (t.payment === 'cash') { z.cash -= t.cost; z.invCash -= t.cost; z.landPaid += t.cost; }
        else if (t.loan.classification === 'current') z.notesC += t.cost; else z.notesN += t.cost;
        return true;
      case 'purchaseIntangible':
        if (t.cost === 0) return true;
        z.assets.set(t.id, { intangible: true, cost: t.cost, ad: 0, ai: 0, salvage: 0, method: 'sl', f: 0, startV: t.cost, base: t.cost, n: t.usefulLifeYears * 12, taken: 0, U: 0, ut: 0, period: 0, disposed: false });
        z.intang += t.cost; z.cash -= t.cost; z.invCash -= t.cost; z.intangPaid += t.cost;
        return true;
      default: throw new Error(`S oracle: unexpected kind ${t.kind}`);
    }
  }

  const rand = mulberry32(5303);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const amt = () => (rand() < 0.06 ? 0 : int(1, usd(20000)));
  const upTo = (x: number) => { const r = rand(); return r < 0.25 ? x : r < 0.7 ? int(0, Math.max(0, x)) : r < 0.85 ? x + 1 : int(0, 2 * x + 10); };
  const idFrom = (ids: string[]) => (ids.length === 0 || rand() < 0.04 ? 'nope' : pick(ids));
  function randomTx(id: string, z: S): Transaction {
    const live = [...z.assets.keys()];
    const anyLong = () => (rand() < 0.08 && z.landIds.size ? pick([...z.landIds]) : idFrom(live));
    switch (int(0, 17)) {
      case 0: case 1: return { id, kind: 'purchaseInventory', cost: amt(), units: int(1, 300), payment: pick(['cash', 'account'] as const) };
      case 2: return rand() < 0.15 ? { id, kind: 'purchaseInventory', cost: amt(), payment: 'cash' } : { id, kind: 'issueEquity', amount: amt() };
      case 3: case 4: return { id, kind: 'sale', price: amt(), costOfGoods: 0, units: Math.max(1, upTo(onHand(z).units)), payment: pick(['cash', 'credit'] as const) };
      case 5: return { id, kind: 'sale', price: amt(), costOfGoods: rand() < 0.5 ? 0 : upTo(z.inv), payment: 'credit' };
      case 6: {
        const sid = idFrom([...z.sales.keys()]); const s = z.sales.get(sid);
        const units = Math.max(1, s ? upTo(s.units - s.rU) : 1);
        const value = s ? R(s.price, Math.min(s.units, s.rU + units), s.units) - s.rRev : 0;
        const r = rand();
        const refund = s?.payment === 'cash' ? (r < 0.8 ? value : value + pick([-1, 1])) : r < 0.35 ? 0 : r < 0.6 ? value : r < 0.9 ? int(0, Math.max(0, value)) : value + 1;
        return { id, kind: 'returnSale', saleId: sid, units, refund: Math.max(0, refund) };
      }
      case 7: { const amount = upTo(z.ar); const d = rand() < 0.5 ? undefined : upTo(Math.max(0, z.ar - amount)); return d === undefined ? { id, kind: 'collectReceivable', amount } : { id, kind: 'collectReceivable', amount, discount: d }; }
      case 8: {
        const t = onHand(z); const avg = t.units ? Math.round(t.cost / t.units) : 100;
        const nrv = Math.max(0, Math.round(avg * (0.4 + rand() * 0.9)));
        const lifoInputs = z.flow === 'lifo' ? rand() < 0.85 : rand() < 0.2;
        return lifoInputs
          ? { id, kind: 'writeDownInventory', netRealizableValuePerUnit: nrv, replacementCostPerUnit: Math.max(0, Math.round(avg * (0.3 + rand()))), normalProfitPerUnit: int(0, Math.max(0, Math.round(avg * 0.4))) }
          : { id, kind: 'writeDownInventory', netRealizableValuePerUnit: nrv };
      }
      case 9: {
        const cost = amt(); const salvage = Math.floor(rand() * (cost + 1) * 0.25); const years = int(1, 8);
        const m = pick(['sl', 'db', 'db', 'uop'] as const);
        if (m === 'sl') return { id, kind: 'purchaseEquipment', cost, salvage, usefulLifeYears: years, payment: 'cash' };
        if (m === 'uop') return { id, kind: 'purchaseEquipment', cost, salvage, usefulLifeYears: years, payment: 'cash', method: 'unitsOfProduction', totalUnits: int(1, 100000) };
        const f = pick([undefined, 1.5, 2, 2.5]);
        return f === undefined ? { id, kind: 'purchaseEquipment', cost, salvage, usefulLifeYears: years, payment: 'cash', method: 'decliningBalance' }
          : { id, kind: 'purchaseEquipment', cost, salvage, usefulLifeYears: years, payment: 'cash', method: 'decliningBalance', decliningFactor: f };
      }
      case 10: case 11: {
        const aid = anyLong(); const a = z.assets.get(aid);
        const months = a && !a.intangible && a.method !== 'uop' ? upTo(Math.min(12 - a.period, a.n - a.taken)) % 13 : int(0, 12);
        const wantUnits = a?.method === 'uop' ? rand() < 0.95 : rand() < 0.03;
        return wantUnits ? { id, kind: 'depreciate', assetId: aid, months, units: a ? upTo(a.U - a.ut) : int(0, 99) } : { id, kind: 'depreciate', assetId: aid, months };
      }
      case 12: {
        const aid = anyLong(); const a = z.assets.get(aid); const c = a ? carrying(a) : 0;
        const r = rand();
        const tx: Extract<Transaction, { kind: 'changeEstimate' }> = { id, kind: 'changeEstimate', assetId: aid };
        if (a?.method === 'uop' ? r < 0.1 : r < 0.75) tx.remainingLifeMonths = int(0, 120);
        if (a?.method === 'uop' ? r < 0.8 : r > 0.95) tx.remainingUnits = int(0, 50000);
        if (rand() < (a?.intangible ? 0.15 : 0.5)) tx.salvage = rand() < 0.15 ? c + 1 : upTo(Math.floor(c / 3));
        return tx;
      }
      case 13: {
        const aid = anyLong(); const a = z.assets.get(aid); const c = a ? carrying(a) : usd(100);
        const r = rand();
        return { id, kind: 'testImpairment', assetId: aid, undiscountedCashFlows: r < 0.3 ? c : r < 0.5 ? c + int(0, usd(5000)) : int(0, c), fairValue: rand() < 0.1 ? c + 1 : int(0, c) };
      }
      case 14: return rand() < 0.6 ? { id, kind: 'purchaseLand', cost: amt(), payment: 'cash' } : { id, kind: 'purchaseLand', cost: amt(), payment: 'credit', loan: { classification: pick(['current', 'noncurrent'] as const), annualRate: 0.05 } };
      case 15: return { id, kind: 'purchaseIntangible', cost: amt(), usefulLifeYears: int(1, 10) };
      case 16: { const iid = rand() < 0.1 ? idFrom(live) : idFrom(live.filter((k) => z.assets.get(k)?.intangible)); const a = z.assets.get(iid); return { id, kind: 'amortize', intangibleId: iid, months: a ? upTo(Math.min(12 - a.period, a.n - a.taken)) % 13 : int(0, 12) }; }
      default: { const aid = idFrom(live); const a = z.assets.get(aid); return { id, kind: 'disposeAsset', assetId: aid, proceeds: a && rand() < 0.3 ? carrying(a) : upTo(a ? a.cost : 0) }; }
    }
  }
  function invalidTx(id: string): Transaction {
    return pick<Transaction>([
      { id, kind: 'purchaseInventory', cost: 100, units: 1.5, payment: 'cash' },
      { id, kind: 'purchaseInventory', cost: 100, units: 0, payment: 'cash' },
      { id, kind: 'sale', price: 500, costOfGoods: 100, units: 1, payment: 'cash' },
      { id, kind: 'sale', price: 500, costOfGoods: 0, units: -2, payment: 'cash' },
      { id, kind: 'returnSale', saleId: 'no-such-sale', units: 1, refund: 0 },
      { id, kind: 'writeDownInventory', netRealizableValuePerUnit: -1 },
      { id, kind: 'purchaseEquipment', cost: 1000, salvage: 0, usefulLifeYears: 3, payment: 'cash', method: 'decliningBalance', decliningFactor: 5 },
      { id, kind: 'purchaseEquipment', cost: 1000, salvage: 0, usefulLifeYears: 3, payment: 'cash', method: 'sumOfYearsDigits' as 'decliningBalance' },
      { id, kind: 'purchaseEquipment', cost: 1000, salvage: 0, usefulLifeYears: 3, payment: 'cash', totalUnits: 100 },
      { id, kind: 'purchaseIntangible', cost: 1000, usefulLifeYears: 0 },
      { id, kind: 'amortize', intangibleId: 'I1', months: 13 },
      { id, kind: 'depreciate', assetId: 'P1', months: 1 },
      { id, kind: 'testImpairment', assetId: 'P1', undiscountedCashFlows: 0, fairValue: 0 },
      { id, kind: 'testImpairment', assetId: 'E1', undiscountedCashFlows: -1, fairValue: 0 },
      { id, kind: 'collectReceivable', amount: 0, discount: -1 },
      // Raw entries cannot reach the Tier 2 records: land, intangibles, amortization or impairment.
      j(id, [{ account: 'land', side: 'debit', amount: 500 }, { account: 'cash', side: 'credit', amount: 500, cashFlow: 'purchaseOfLand' }]),
      j(id, [{ account: 'intangibleAssets', side: 'debit', amount: 500 }, { account: 'cash', side: 'credit', amount: 500, cashFlow: 'purchaseOfIntangibles' }]),
      j(id, [{ account: 'impairmentLoss', side: 'debit', amount: 500 }, { account: 'accumulatedImpairment', side: 'credit', amount: 500 }]),
      j(id, [{ account: 'amortizationExpense', side: 'debit', amount: 500 }, { account: 'accumulatedAmortization', side: 'credit', amount: 500 }]),
    ]);
  }

  const SEQUENCES = 300;
  const LENGTH = 30;
  const FLOWS: Flow[] = ['fifo', 'lifo', 'movingAverage'];
  let states = 0, accepted = 0, rejectedValid = 0, invalidRejected = 0, invalidTried = 0, richSeqs = 0;
  let invariantFailures = 0, oracleMismatch = 0, rejectionMutated = 0, disagree = 0, replayMismatch = 0, conservation = 0;
  const ruleCodes = new Set<string>();
  const kindsAccepted = new Set<string>();
  const examples: string[] = [];
  const line = (r: Report, k: string) => [...r.cashFlow.operatingDirect.lines, ...r.cashFlow.investing.lines, ...r.cashFlow.financing.lines].find((l) => l.key === k)?.amount ?? 0;
  for (let s = 0; s < SEQUENCES; s++) {
    const taxOn = s % 2 === 1;
    const rich = s % 3 !== 0;
    const flow = FLOWS[Math.floor(s / 3) % 3];
    if (rich) richSeqs++;
    const ppm = taxOn ? pick([210000, 250000, 333333]) : 0;
    const settings: LedgerSettings = { incomeTax: { enabled: taxOn, rate: taxOn ? ppm / 1e6 : ILLUSTRATIVE_TAX_RATE }, inventoryCostFlow: flow };
    const opening = rich ? OPEN2 : DEFAULT_OPENING;
    let state = ledger(opening, settings);
    const z = fresh(rich, flow);
    const posted: Transaction[] = [];
    for (let k = 0; k < LENGTH; k++) {
      const bad = rand() < 0.1;
      const tx = bad ? invalidTx(`s${s}k${k}`) : randomTx(`s${s}k${k}`, z);
      posted.push(tx);
      const before = json(state);
      const r = postTransaction(state, tx);
      if (bad) {
        invalidTried++;
        if (r.status === 'rejected') invalidRejected++;
        else if (examples.length < 3) examples.push(`invalid accepted: ${json(tx)}`);
        if (r.state !== state || json(r.state) !== before) rejectionMutated++;
        continue;
      }
      // The oracle works on a copy, so a rejection leaves it exactly as it was.
      const trial = structuredClone(z);
      const expectOk = oracle(trial, tx);
      if ((r.status === 'accepted') !== expectOk) { disagree++; if (examples.length < 3) examples.push(`${tx.id} ${tx.kind} oracle ${expectOk} ${json(codes(r))}`); }
      if (r.status === 'rejected') { rejectedValid++; codes(r).forEach((c) => ruleCodes.add(c)); if (r.state !== state || json(r.state) !== before) rejectionMutated++; continue; }
      if (!expectOk) { state = r.state; break; } // counted above; the oracle cannot follow an acceptance it refused
      Object.assign(z, trial);
      accepted++;
      kindsAccepted.add(tx.kind);
      state = r.state;
      states++;
      const rep = state.report;
      if (!allOk(rep)) invariantFailures++;
      const tax = taxOf(z, taxOn, ppm);
      const b = rep.balances;
      const checks: [string, number, number][] = [
        ['cash', b.cash, z.cash], ['ar', b.accountsReceivable, z.ar], ['inventory', b.inventory, z.inv], ['ap', b.accountsPayable, z.ap],
        ['land', b.land, z.land], ['ppe', b.propertyPlantEquipment, z.ppe], ['ad', b.accumulatedDepreciation, z.ad], ['ai', b.accumulatedImpairment, z.ai],
        ['intangibles', b.intangibleAssets, z.intang], ['aam', b.accumulatedAmortization, z.aam], ['notesC', b.notesPayableCurrent, z.notesC], ['notesN', b.notesPayableNoncurrent, z.notesN],
        ['stock', b.commonStockAndApic, z.stock], ['rev', b.revenue, z.rev], ['srd', b.salesReturnsAndDiscounts, z.srd], ['cogs', b.costOfGoodsSold, z.cogs],
        ['dep', b.depreciationExpense, z.dep], ['amort', b.amortizationExpense, z.amort], ['imp', b.impairmentLoss, z.imp], ['gl', b.gainLossOnDisposal, z.gl],
        ['taxExp', b.incomeTaxExpense, tax], ['taxPay', b.incomeTaxPayable, tax],
        ['net revenue', rep.incomeStatement.totalRevenue, z.rev - z.srd], ['pti', rep.incomeStatement.pretaxIncome, pti(z)], ['ni', rep.incomeStatement.netIncome, pti(z) - tax],
        ['re', bs(rep, 'retainedEarnings'), z.re0 + pti(z) - tax],
        ['opCash', rep.cashFlow.operatingDirect.total, z.opCash], ['opIndirect', rep.cashFlow.operatingIndirect.total, z.opCash],
        ['invCash', rep.cashFlow.investing.total, z.invCash], ['finCash', rep.cashFlow.financing.total, z.finCash],
        ['refunds', line(rep, 'refundsToCustomers'), -z.refunds], ['land paid', line(rep, 'purchaseOfLand'), -z.landPaid],
        ['intangibles paid', line(rep, 'purchaseOfIntangibles'), -z.intangPaid], ['receipts', line(rep, 'receiptsFromCustomers'), z.receipts],
      ];
      const sl = rep.subledgers;
      const inv = sl.inventory;
      const t = onHand(z);
      checks.push(['mode', inv.mode === z.mode ? 1 : 0, 1]);
      checks.push(['on hand', json([inv.layers.reduce((a, l) => a + l.units, 0), inv.layers.reduce((a, l) => a + l.cost, 0)]) === json([t.units, t.cost]) ? 1 : 0, 1]);
      if (flow !== 'movingAverage') checks.push(['layers', json(inv.layers.map((l) => [l.units, l.cost])) === json(z.layers.map((l) => [l.units, l.cost])) ? 1 : 0, 1]);
      if (z.mode === 'units' && t.cost !== inv.opening.cost + inv.purchased.cost + inv.sales.reduce((a, x) => a + x.returnedCost - x.cost, 0) - z.wd) conservation++;
      for (const x of inv.sales) {
        const o = z.sales.get(x.id);
        checks.push([`sale ${x.id}`, o && json([x.units, x.price, x.cost, x.returnedUnits, x.returnedRevenue, x.returnedCost]) === json([o.units, o.price, o.cost, o.rU, o.rRev, o.rCost]) ? 1 : 0, 1]);
      }
      for (const a of [...sl.assets, ...sl.intangibles]) {
        const o = z.assets.get(a.id);
        checks.push([`asset ${a.id}`, o && json([a.cost, a.accumulatedDepreciation, a.accumulatedImpairment ?? 0, a.salvage, a.method === 'unitsOfProduction' ? a.unitsTaken : a.monthsTaken])
          === json([o.cost, o.ad, o.ai, o.salvage, o.method === 'uop' ? o.ut : o.taken]) ? 1 : 0, 1]);
      }
      checks.push(['record counts', sl.assets.length * 1e6 + sl.intangibles.length * 1e3 + sl.land.length + inv.sales.length * 1e9,
        [...z.assets.values()].filter((a) => !a.intangible).length * 1e6 + [...z.assets.values()].filter((a) => a.intangible).length * 1e3 + z.landIds.size + z.sales.size * 1e9]);
      for (const [name, got, want] of checks) {
        if (got !== want) { oracleMismatch++; if (examples.length < 3) examples.push(`${tx.id} ${tx.kind} ${name}: engine ${got}, oracle ${want}`); }
      }
    }
    const rr = replay({ opening, settings, transactions: posted });
    if (!rr.ok || json(rr.final) !== json(state)) replayMismatch++;
  }
  if (examples.length) console.log('    examples:', examples.join(' | '));
  console.log(`    ${SEQUENCES} sequences × ${LENGTH} (${richSeqs} from a Tier 2 opening position, a third under each cost flow): ${accepted} accepted, ${rejectedValid} rejected by rule, ${invalidRejected}/${invalidTried} invalid rejected`);
  console.log(`    rule rejections seen: ${[...ruleCodes].sort().join(', ')}`);
  const TIER2_KINDS = ['returnSale', 'writeDownInventory', 'changeEstimate', 'purchaseLand', 'purchaseIntangible', 'amortize', 'testImpairment'];
  say(`Tier 2 property: every invariant (18) holds in all ${states} accepted states`, states > 4000 && invariantFailures === 0);
  say('Tier 2 property: balances, net revenue, income, every cash flow total and Tier 2 line, inventory layers, sales, assets and intangibles equal the oracle', oracleMismatch === 0);
  say('Tier 2 property: the engine accepts and rejects exactly where the oracle does', disagree === 0 && rejectedValid > 500);
  say('Tier 2 property: each of the 7 Tier 2 kinds, and sales and purchases by units, were accepted in the sequences', TIER2_KINDS.every((k) => kindsAccepted.has(k)) && kindsAccepted.has('sale') && kindsAccepted.has('purchaseInventory'));
  const EXPECTED = ['AMORTIZATION_EXCEEDS_COST', 'AMORTIZATION_PERIOD_EXCEEDED', 'ASSET_DISPOSED', 'DEPRECIATION_EXCEEDS_DEPRECIABLE_COST', 'DEPRECIATION_PERIOD_EXCEEDED',
    'INTANGIBLE_RESIDUAL_ZERO', 'INVENTORY_MODE_MIXED', 'INVENTORY_OVERSOLD', 'INVENTORY_UNITS_EXCEEDED', 'INVENTORY_WRITE_DOWN_NEEDS_UNITS', 'LAND_NOT_DEPRECIATED', 'LAND_NOT_SUPPORTED',
    'LIFO_MARKET_INPUTS_REQUIRED', 'RECEIVABLE_OVERCOLLECTED', 'REFUND_EXCEEDS_RETURN', 'REFUND_MUST_EQUAL_RETURN', 'RETURN_EXCEEDS_RECEIVABLE', 'RETURN_EXCEEDS_SOLD',
    'SALVAGE_EXCEEDS_CARRYING', 'UNKNOWN_RECORD'];
  say('Tier 2 property: the sequences exercised every Tier 2 rejection rule', EXPECTED.every((c) => ruleCodes.has(c)));
  if (!EXPECTED.every((c) => ruleCodes.has(c))) console.log(`    missing: ${EXPECTED.filter((c) => !ruleCodes.has(c)).join(', ')}`);
  say(`Tier 2 property: all ${invalidTried} injected invalid Tier 2 transactions (including raw entries on land, intangibles, amortization and impairment) are rejected`, invalidTried > 500 && invalidRejected === invalidTried);
  say('Tier 2 property: no rejection changed the state', rejectionMutated === 0);
  say('Tier 2 property: replaying each sequence reconstructs the identical final state', replayMismatch === 0);
  say('Tier 2 property: inventory cost is conserved in the records (opening + bought + returned − sold − written down = on hand) after every step', conservation === 0);
}

// ---- T. Tier 2 hand benchmarks and tamper detection (Phase 5E.3) -----------------------------------
h.section('T. Tier 2 hand benchmarks (Phase 5E.3)');
console.log('T. Tier 2 hand-calculated benchmarks and tamper detection');
{
  type Flow = 'fifo' | 'lifo' | 'movingAverage';
  const SET = (flow: Flow, tax = false): LedgerSettings => ({ incomeTax: { enabled: tax, rate: 0.25 }, inventoryCostFlow: flow });
  const post = (opening: OpeningPosition | OpeningBalances, txs: Transaction[], settings: LedgerSettings = DEFAULT_SETTINGS) => postAll(ledger(opening, settings), txs);
  const lineOr0 = (r: Report, k: string) => [...r.cashFlow.operatingDirect.lines, ...r.cashFlow.investing.lines, ...r.cashFlow.financing.lines].find((l) => l.key === k)?.amount ?? 0;
  const adj = (r: Report, k: AccountId) => r.cashFlow.operatingIndirect.noncashAdjustments.find((l) => l.key === k)?.amount ?? 0;
  const buy = (id: string, units: number, cost: number, payment: 'cash' | 'account' = 'cash'): Transaction => ({ id, kind: 'purchaseInventory', cost, units, payment });
  const sell = (id: string, units: number, price: number, payment: 'cash' | 'credit' = 'cash'): Transaction => ({ id, kind: 'sale', price, costOfGoods: 0, units, payment });
  const layers = (r: Report) => json(r.subledgers.inventory.layers.map((l) => [l.units, l.cost]));

  // 4.6 Buy 100 at 10 and 100 at 12; sell 150 for 3,000 (ACCOUNTS_SPEC §4.6 table).
  const BENCH = [buy('b1', 100, usd(1000)), buy('b2', 100, usd(1200)), sell('b3', 150, usd(3000))];
  const at = (flow: Flow, extra: Transaction[] = [], tax = false) => post(DEFAULT_OPENING, [...BENCH, ...extra], SET(flow, tax)).report;
  const [fifo, avg, lifo] = [at('fifo'), at('movingAverage'), at('lifo')];
  say('FIFO: cost of goods 1,000 + 600 = 1,600, gross profit 1,400, ending inventory 50 at 12 = 600',
    fifo.balances.costOfGoodsSold === usd(1600) && fifo.incomeStatement.grossProfit === usd(1400) && fifo.balances.inventory === usd(600) && layers(fifo) === json([[50, usd(600)]]) && allOk(fifo));
  say('moving average: 150 × 11 = 1,650, gross profit 1,350, ending inventory 50 at 11 = 550',
    avg.balances.costOfGoodsSold === usd(1650) && avg.incomeStatement.grossProfit === usd(1350) && avg.balances.inventory === usd(550) && layers(avg) === json([[50, usd(550)]]) && allOk(avg));
  say('LIFO (perpetual): 1,200 + 500 = 1,700, gross profit 1,300, ending inventory 50 at 10 = 500',
    lifo.balances.costOfGoodsSold === usd(1700) && lifo.incomeStatement.grossProfit === usd(1300) && lifo.balances.inventory === usd(500) && layers(lifo) === json([[50, usd(500)]]) && allOk(lifo));
  const cashView = (r: Report) => json([r.cashFlow.operatingDirect, r.cashFlow.investing, r.cashFlow.financing, r.cashFlow.operatingIndirect.total, r.balances.cash]);
  say('…cost of goods + ending inventory = 2,200 under each, and cash and every direct cash flow line are identical',
    [fifo, avg, lifo].every((r) => r.balances.costOfGoodsSold + r.balances.inventory === usd(2200)) && cashView(fifo) === cashView(avg) && cashView(fifo) === cashView(lifo));
  const [fT, lT] = [at('fifo', [], true), at('lifo', [], true)];
  say('with tax on, tax follows profit (350 FIFO, 325 LIFO) while pre-tax cash flows stay identical (tax is accrued, not paid)',
    fT.balances.incomeTaxExpense === usd(350) && lT.balances.incomeTaxExpense === usd(325) && cashView(fT) === cashView(lT) && cashView(fT) === cashView(fifo));
  say('the sale record keeps the layers it took: 100 from b1 and 50 from b2 under FIFO, 100 from b2 and 50 from b1 under LIFO',
    json(fifo.subledgers.inventory.sales[0].fromLayers.map((x) => [x.layerId, x.units, x.cost])) === json([['b1', 100, usd(1000)], ['b2', 50, usd(600)]])
    && json(lifo.subledgers.inventory.sales[0].fromLayers.map((x) => [x.layerId, x.units, x.cost])) === json([['b2', 100, usd(1200)], ['b1', 50, usd(500)]]));
  // Partial sales and cumulative rounding: 3 units costing 10.00, sold one at a time: 3.33, 3.34, 3.33.
  {
    const s = post(DEFAULT_OPENING, [buy('r1', 3, 1000), sell('r2', 1, 500), sell('r3', 1, 500), sell('r4', 1, 500)], SET('fifo'));
    const costs = s.report.subledgers.inventory.sales.map((x) => x.cost);
    say('3 units costing 10.00 sold one at a time take 3.33, 3.34 and 3.33: exactly 10.00, nothing left in inventory', json(costs) === json([333, 334, 333]) && s.report.balances.inventory === 0 && s.report.subledgers.inventory.layers.length === 0 && allOk(s.report));
    const m = post(DEFAULT_OPENING, [buy('r1', 7, 1000), buy('r1b', 2, 301), sell('r2', 4, 500), sell('r3', 5, 500)], SET('movingAverage'));
    say('moving average: 9 units costing 13.01, sold 4 then 5, take round(1,301 × 4 ÷ 9) = 5.78, then the remaining 7.23',
      json(m.report.subledgers.inventory.sales.map((x) => x.cost)) === json([578, 723]) && m.report.balances.inventory === 0 && allOk(m.report));
  }
  // Mixing stated cost and units is refused, never blended.
  {
    const stated = post(DEFAULT_OPENING, [{ id: 'x1', kind: 'purchaseInventory', cost: usd(500), payment: 'cash' }]);
    rejects('a purchase by units after inventory bought at a stated cost', stated, buy('x2', 10, usd(100)), 'INVENTORY_MODE_MIXED');
    rejects('a sale by units of inventory held at a stated cost', stated, sell('x2', 1, usd(100)), 'INVENTORY_MODE_MIXED');
    rejects('a write-down of inventory held at a stated cost', stated, { id: 'x2', kind: 'writeDownInventory', netRealizableValuePerUnit: 1 }, 'INVENTORY_WRITE_DOWN_NEEDS_UNITS');
    const units = post(DEFAULT_OPENING, [buy('y1', 10, usd(100))]);
    rejects('a purchase without units once inventory is tracked by units', units, { id: 'y2', kind: 'purchaseInventory', cost: usd(50), payment: 'cash' }, 'INVENTORY_MODE_MIXED');
    rejects('a sale with a stated cost once inventory is tracked by units', units, { id: 'y2', kind: 'sale', price: usd(50), costOfGoods: usd(10), payment: 'cash' }, 'INVENTORY_MODE_MIXED');
    rejects('a sale by units with a stated cost as well', units, { id: 'y2', kind: 'sale', price: usd(50), costOfGoods: usd(10), units: 1, payment: 'cash' }, 'INVENTORY_COST_FROM_LAYERS');
    rejects('selling more units than are on hand', units, sell('y2', 11, usd(50)), 'INVENTORY_UNITS_EXCEEDED');
    rejects('units when opening inventory is held at a stated cost', ledger({ cash: usd(1000), inventory: usd(500), commonStockAndApic: usd(1500) }), buy('z1', 5, usd(50)), 'INVENTORY_MODE_MIXED');
    const svc = postAll(units, [{ id: 'y3', kind: 'sale', price: usd(40), costOfGoods: 0, payment: 'cash' }]);
    say('a sale with no goods (stated cost 0) is still allowed beside units, and takes nothing from the layers', svc.report.balances.inventory === usd(100) && svc.report.subledgers.inventory.sales.length === 0 && allOk(svc.report));
  }

  // 4.7 Returns and discounts.
  {
    const credit = post(DEFAULT_OPENING, [buy('b1', 100, usd(1000)), buy('b2', 100, usd(1200)), sell('b3', 150, usd(3000), 'credit')], SET('fifo'));
    const r1 = postAll(credit, [{ id: 'b4', kind: 'returnSale', saleId: 'b3', units: 10, refund: 0 }]).report;
    say('credit sale, 10 of 150 returned with no refund: revenue 3,000 less returns 200 = net revenue 2,800; receivables 2,800',
      r1.balances.revenue === usd(3000) && r1.balances.salesReturnsAndDiscounts === usd(200) && r1.incomeStatement.totalRevenue === usd(2800) && r1.balances.accountsReceivable === usd(2800) && allOk(r1));
    say('…the 10 units come back at the cost they left at, round(1,600 × 10 ÷ 150) = 106.67: cost of goods 1,493.33, inventory 706.67, no cash moves',
      r1.balances.costOfGoodsSold === 149333 && r1.balances.inventory === 70667 && r1.cashFlow.netChange === -usd(2200) && lineOr0(r1, 'refundsToCustomers') === 0
      && layers(r1) === json([[50, usd(600)], [10, 10667]]));
    const rest = postAll(credit, [{ id: 'b4', kind: 'returnSale', saleId: 'b3', units: 10, refund: 0 }, { id: 'b5', kind: 'returnSale', saleId: 'b3', units: 140, refund: 0 }]).report;
    say('returning the other 140 reverses the sale exactly: returns 3,000, cost of goods 0, inventory back to 2,200, receivables 0',
      rest.balances.salesReturnsAndDiscounts === usd(3000) && rest.balances.costOfGoodsSold === 0 && rest.balances.inventory === usd(2200) && rest.balances.accountsReceivable === 0 && allOk(rest));
    rejects('a return beyond the units sold (duplicate or excessive)', postAll(credit, [{ id: 'b4', kind: 'returnSale', saleId: 'b3', units: 150, refund: 0 }]), { id: 'b5', kind: 'returnSale', saleId: 'b3', units: 1, refund: 0 }, 'RETURN_EXCEEDS_SOLD');
    rejects('returning 151 of 150 units', credit, { id: 'b4', kind: 'returnSale', saleId: 'b3', units: 151, refund: 0 }, 'RETURN_EXCEEDS_SOLD');
    rejects('a refund above the revenue the units carried', credit, { id: 'b4', kind: 'returnSale', saleId: 'b3', units: 10, refund: usd(200) + 1 }, 'REFUND_EXCEEDS_RETURN');
    rejects('a return of goods that were not sold by units', credit, { id: 'b4', kind: 'returnSale', saleId: 'b1', units: 1, refund: 0 }, 'UNKNOWN_RECORD');
    // Partly collected: 2,900 of 3,000 collected leaves 100 owed; a 200 return must refund at least 100.
    const part = postAll(credit, [{ id: 'c1', kind: 'collectReceivable', amount: usd(2900) }]);
    rejects('a return that would take receivables below zero (partly collected sale, nothing refunded)', part, { id: 'c2', kind: 'returnSale', saleId: 'b3', units: 10, refund: 0 }, 'RETURN_EXCEEDS_RECEIVABLE');
    const pr = postAll(part, [{ id: 'c2', kind: 'returnSale', saleId: 'b3', units: 10, refund: usd(100) }]).report;
    say('…refunding 100 and taking 100 off receivables: cash −100 as a refund to customers (operating), receivables 0, net revenue 2,800',
      lineOr0(pr, 'refundsToCustomers') === -usd(100) && pr.balances.accountsReceivable === 0 && pr.incomeStatement.totalRevenue === usd(2800) && allOk(pr));
    const cash = post(DEFAULT_OPENING, [buy('b1', 100, usd(1000)), sell('b2', 30, usd(900))], SET('fifo'));
    rejects('a cash sale refunded at anything but the revenue the returned units carried', cash, { id: 'b3', kind: 'returnSale', saleId: 'b2', units: 3, refund: usd(80) }, 'REFUND_MUST_EQUAL_RETURN');
    const cr = postAll(cash, [{ id: 'b3', kind: 'returnSale', saleId: 'b2', units: 3, refund: usd(90) }]).report;
    say('cash sale of 30 for 900, 3 returned: refund 90 in cash (operating), returns 90, cost back 30, receivables untouched',
      lineOr0(cr, 'refundsToCustomers') === -usd(90) && cr.balances.salesReturnsAndDiscounts === usd(90) && cr.balances.costOfGoodsSold === usd(270) && cr.balances.accountsReceivable === 0 && allOk(cr));
    const disc = postAll(credit, [{ id: 'd1', kind: 'collectReceivable', amount: usd(2000), discount: usd(40) }]).report;
    say('a prompt-payment discount of 40 with 2,000 collected: receivables −2,040, returns and discounts 40, cash +2,000 received from customers',
      disc.balances.accountsReceivable === usd(960) && disc.balances.salesReturnsAndDiscounts === usd(40) && lineOr0(disc, 'receiptsFromCustomers') === usd(2000) && disc.incomeStatement.totalRevenue === usd(2960) && allOk(disc));
    rejects('a collection plus discount above receivables', credit, { id: 'd1', kind: 'collectReceivable', amount: usd(2961), discount: usd(40) }, 'RECEIVABLE_OVERCOLLECTED');
    const plain = postAll(credit, [{ id: 'd1', kind: 'collectReceivable', amount: usd(2000) }]);
    say('a collection with no discount posts exactly the Phase 5B entry (one debit to cash, one credit to receivables)',
      plain.report.journal.at(-1)?.lines.length === 2 && plain.report.journal.at(-1)?.memo === 'Collect from customers');
  }
  // Delivery against a deposit, by units.
  {
    const s = post(DEFAULT_OPENING, [buy('b1', 10, usd(100)), { id: 'd1', kind: 'receiveDeposit', amount: usd(300) }, { id: 'd2', kind: 'applyDeposit', depositId: 'd1', amount: usd(300), costOfGoods: 0, units: 4 }], SET('fifo'));
    say('a deposit applied to 4 units: revenue 300, cost of goods 40 from the layer, 6 units left', s.report.balances.revenue === usd(300) && s.report.balances.costOfGoodsSold === usd(40) && layers(s.report) === json([[6, usd(60)]]) && allOk(s.report));
  }

  // 4.6 Write-downs: LCNRV under FIFO and average cost; lower of cost or market under LIFO (ASC 330-10-35-1B, -1C).
  {
    const f = post(DEFAULT_OPENING, BENCH, SET('fifo'));
    const wf = postAll(f, [{ id: 'w1', kind: 'writeDownInventory', netRealizableValuePerUnit: usd(11) }]).report;
    say('FIFO, 50 units at 12, net realizable value 11: written down 50 to 550, the loss in cost of goods sold (1,650)',
      wf.balances.inventory === usd(550) && wf.balances.costOfGoodsSold === usd(1650) && wf.subledgers.inventory.writeDowns[0].basis === 'lowerOfCostAndNrv' && allOk(wf));
    const none = postAll(f, [{ id: 'w1', kind: 'writeDownInventory', netRealizableValuePerUnit: usd(13) }]);
    say('net realizable value 13, above cost: accepted with no entry and no change (not an error)', none.report.journal.length === f.report.journal.length && none.report.balances.inventory === usd(600) && none.report.subledgers.inventory.writeDowns[0].loss === 0);
    const again = postAll(f, [{ id: 'w1', kind: 'writeDownInventory', netRealizableValuePerUnit: usd(11) }, { id: 'w2', kind: 'writeDownInventory', netRealizableValuePerUnit: usd(20) }]).report;
    say('a later, higher value does not reverse a write-down: inventory stays 550 (ASC 330-10-35-14)', again.balances.inventory === usd(550) && again.balances.costOfGoodsSold === usd(1650));
    const l = post(DEFAULT_OPENING, BENCH, SET('lifo'));
    rejects('under LIFO, a write-down without replacement cost and normal profit', l, { id: 'w1', kind: 'writeDownInventory', netRealizableValuePerUnit: usd(9) }, 'LIFO_MARKET_INPUTS_REQUIRED');
    const lcm = (rc: number) => postAll(l, [{ id: 'w1', kind: 'writeDownInventory', netRealizableValuePerUnit: usd(9), replacementCostPerUnit: usd(rc), normalProfitPerUnit: usd(2) }]).report;
    const [mid, high, low] = [lcm(8), lcm(11), lcm(5)];
    say('LIFO, 50 units at 10, NRV 9, normal profit 2: replacement cost 8 is market (between 7 and 9): loss 100 (LCNRV alone would give 50)',
      mid.balances.inventory === usd(400) && mid.subledgers.inventory.writeDowns[0].marketPerUnit === usd(8) && mid.subledgers.inventory.writeDowns[0].basis === 'lowerOfCostOrMarket' && allOk(mid));
    say('…replacement cost 11 is capped at NRV 9 (loss 50); replacement cost 5 is raised to the floor NRV − profit = 7 (loss 150)',
      high.balances.inventory === usd(450) && low.balances.inventory === usd(350) && allOk(high) && allOk(low));
    // A loss spread over layers by their excess over market: layers 10 at 10 (100) and 10 at 30 (300), NRV 15: loss 150, all from the second.
    const two = post(DEFAULT_OPENING, [buy('a1', 10, usd(100)), buy('a2', 10, usd(300)), { id: 'a3', kind: 'writeDownInventory', netRealizableValuePerUnit: usd(15) }], SET('fifo')).report;
    say('one test for the whole item (cost 400 vs 20 × 15 = 300): loss 100, taken from the layer above market, none below it',
      two.balances.inventory === usd(300) && layers(two) === json([[10, usd(100)], [10, usd(200)]]) && allOk(two));
  }

  // 4.8 Depreciation methods. Cost 36,000, salvage 6,000, 5 years.
  {
    say('double-declining schedule: 14,400; 8,640; 5,184; 1,776 (limited by salvage); 0: total 30,000 (ACCOUNTS_SPEC §4.8)',
      json(decliningBalanceYears(usd(36000), usd(6000), 60, 2_000_000)) === json([usd(14400), usd(8640), usd(5184), usd(1776), 0]));
    say('…a 1.5× factor switches to straight line when that gives more, and still ends exactly at salvage',
      (() => { const y = decliningBalanceYears(usd(36000), usd(6000), 60, 1_500_000); return y.reduce((a, b) => a + b, 0) === usd(30000) && y[0] === usd(10800) && y.every((v) => v >= 0); })());
    const ddb: Transaction = { id: 'e1', kind: 'purchaseEquipment', cost: usd(36000), salvage: usd(6000), usefulLifeYears: 5, payment: 'cash', method: 'decliningBalance' };
    const y1 = post(DEFAULT_OPENING, [ddb, { id: 'e2', kind: 'depreciate', assetId: 'e1', months: 12 }]).report;
    const halves = post(DEFAULT_OPENING, [ddb, { id: 'e2', kind: 'depreciate', assetId: 'e1', months: 5 }, { id: 'e3', kind: 'depreciate', assetId: 'e1', months: 7 }]).report;
    say('declining balance in the engine: 12 months = 14,400; 5 months then 7 = 6,000 + 8,400, the same 14,400 (partial periods, cumulative)',
      y1.balances.depreciationExpense === usd(14400) && halves.balances.depreciationExpense === usd(14400) && halves.journal.slice(-2).map((e) => e.lines[0].amount).join() === `${usd(6000)},${usd(8400)}` && allOk(halves));
    rejects('depreciating past 12 months in the one period', post(DEFAULT_OPENING, [ddb, { id: 'e2', kind: 'depreciate', assetId: 'e1', months: 12 }]), { id: 'e3', kind: 'depreciate', assetId: 'e1', months: 1 }, 'DEPRECIATION_PERIOD_EXCEEDED');
    rejects('a declining-balance factor above 4', ledger(), { ...ddb, decliningFactor: 4.5 } as Transaction, 'INVALID_INPUT');
    const sold = postAll(post(DEFAULT_OPENING, [ddb, { id: 'e2', kind: 'depreciate', assetId: 'e1', months: 12 }]), [{ id: 'e3', kind: 'disposeAsset', assetId: 'e1', proceeds: usd(20000) }]).report;
    say('disposal after declining-balance depreciation: carrying 21,600, proceeds 20,000, loss 1,600', sold.balances.gainLossOnDisposal === -usd(1600) && sold.balances.propertyPlantEquipment === 0 && sold.balances.accumulatedDepreciation === 0 && allOk(sold));
    const short: Transaction = { id: 'f1', kind: 'purchaseEquipment', cost: usd(10000), salvage: usd(1000), usefulLifeYears: 1, payment: 'cash', method: 'decliningBalance' };
    const full = post(DEFAULT_OPENING, [short, { id: 'f2', kind: 'depreciate', assetId: 'f1', months: 12 }]);
    say('a one-year declining-balance asset stops at salvage: 20,000 by the rate, limited to 9,000; carrying amount = salvage 1,000', full.report.balances.depreciationExpense === usd(9000) && full.report.subledgers.assets[0].cost - full.report.subledgers.assets[0].accumulatedDepreciation === usd(1000) && allOk(full.report));
    rejects('depreciating a fully depreciated asset', ledger({ balances: { cash: usd(100), propertyPlantEquipment: usd(5000), accumulatedDepreciation: usd(5000), commonStockAndApic: usd(100) }, assets: [{ id: 'old', cost: usd(5000), accumulatedDepreciation: usd(5000), salvage: 0, remainingLifeMonths: 0 }] }),
      { id: 'f3', kind: 'depreciate', assetId: 'old', months: 1 }, 'DEPRECIATION_EXCEEDS_DEPRECIABLE_COST');
    const uop: Transaction = { id: 'u1', kind: 'purchaseEquipment', cost: usd(36000), salvage: usd(6000), usefulLifeYears: 5, payment: 'cash', method: 'unitsOfProduction', totalUnits: 100000 };
    const u = post(DEFAULT_OPENING, [uop, { id: 'u2', kind: 'depreciate', assetId: 'u1', months: 12, units: 25000 }]).report;
    const u2 = post(DEFAULT_OPENING, [uop, { id: 'u2', kind: 'depreciate', assetId: 'u1', months: 4, units: 10000 }, { id: 'u3', kind: 'depreciate', assetId: 'u1', months: 8, units: 15000 }]).report;
    say('units of production: 30,000 ÷ 100,000 units = 0.30 a unit; 25,000 units = 7,500, the same as 10,000 then 15,000 (3,000 + 4,500)',
      u.balances.depreciationExpense === usd(7500) && u2.balances.depreciationExpense === usd(7500) && allOk(u2));
    rejects('units of production without units', post(DEFAULT_OPENING, [uop]), { id: 'u2', kind: 'depreciate', assetId: 'u1', months: 1 }, 'INVALID_INPUT');
    rejects('units on a straight-line asset', post(DEFAULT_OPENING, [{ id: 's1', kind: 'purchaseEquipment', cost: usd(1000), salvage: 0, usefulLifeYears: 2, payment: 'cash' }]), { id: 's2', kind: 'depreciate', assetId: 's1', months: 1, units: 5 }, 'INVALID_INPUT');
    rejects('more units than the asset is expected to produce', post(DEFAULT_OPENING, [uop]), { id: 'u2', kind: 'depreciate', assetId: 'u1', months: 1, units: 100001 }, 'DEPRECIATION_EXCEEDS_DEPRECIABLE_COST');
    // Changes of estimate are prospective (ASC 250-10-45-17).
    const sl = post(DEFAULT_OPENING, [{ id: 'g1', kind: 'purchaseEquipment', cost: usd(36000), salvage: usd(6000), usefulLifeYears: 5, payment: 'cash' }, { id: 'g2', kind: 'depreciate', assetId: 'g1', months: 6 }]);
    const changed = postAll(sl, [{ id: 'g3', kind: 'changeEstimate', assetId: 'g1', remainingLifeMonths: 24, salvage: usd(3000) }, { id: 'g4', kind: 'depreciate', assetId: 'g1', months: 6 }]);
    say('straight line 6 months = 3,000; carrying 33,000 re-estimated to 24 months and salvage 3,000: the next 6 months = 30,000 × 6 ÷ 24 = 7,500',
      changed.report.journal.at(-1)?.lines[0].amount === usd(7500) && changed.report.balances.depreciationExpense === usd(10500) && allOk(changed.report));
    say('…the change itself posts nothing, and the depreciation recorded before it is unchanged (history kept)',
      postAll(sl, [{ id: 'g3', kind: 'changeEstimate', assetId: 'g1', remainingLifeMonths: 24, salvage: usd(3000) }]).report.journal.length === sl.report.journal.length
      && json(changed.report.journal.slice(0, sl.report.journal.length)) === json(sl.report.journal)
      && changed.report.subledgers.assets[0].estimateChanges?.[0].carryingAmount === usd(33000));
    rejects('salvage raised above the carrying amount', sl, { id: 'g3', kind: 'changeEstimate', assetId: 'g1', salvage: usd(33000) + 1 }, 'SALVAGE_EXCEEDS_CARRYING');
    rejects('a change of estimate with nothing changed', sl, { id: 'g3', kind: 'changeEstimate', assetId: 'g1' }, 'INVALID_INPUT');
    rejects('remaining months for a units-of-production asset', post(DEFAULT_OPENING, [uop]), { id: 'u2', kind: 'changeEstimate', assetId: 'u1', remainingLifeMonths: 12 }, 'INVALID_INPUT');
    const ru = post(DEFAULT_OPENING, [uop, { id: 'u2', kind: 'depreciate', assetId: 'u1', months: 6, units: 20000 }, { id: 'u3', kind: 'changeEstimate', assetId: 'u1', remainingUnits: 40000 }, { id: 'u4', kind: 'depreciate', assetId: 'u1', months: 6, units: 10000 }]).report;
    say('units of production re-estimated: 6,000 taken, 24,000 left over 40,000 more units; 10,000 units = 6,000', ru.journal.at(-1)?.lines[0].amount === usd(6000) && allOk(ru));
    const dbChange = post(DEFAULT_OPENING, [ddb, { id: 'e2', kind: 'depreciate', assetId: 'e1', months: 6 }, { id: 'e3', kind: 'changeEstimate', assetId: 'e1', remainingLifeMonths: 36 }, { id: 'e4', kind: 'depreciate', assetId: 'e1', months: 6 }]).report;
    say('declining balance re-estimated restarts from the carrying amount: 7,200 taken, carrying 28,800 over 36 months: 28,800 × 2 × 6 ÷ 36 = 9,600',
      dbChange.journal.at(-1)?.lines[0].amount === usd(9600) && allOk(dbChange));
  }

  // 4.9 Land and intangibles.
  {
    const land = post(DEFAULT_OPENING, [{ id: 'p1', kind: 'purchaseLand', cost: usd(50000), payment: 'cash' }]).report;
    say('land bought for 50,000: land 50,000, an investing outflow on its own line, no depreciation', land.balances.land === usd(50000) && lineOr0(land, 'purchaseOfLand') === -usd(50000) && land.cashFlow.investing.total === -usd(50000) && allOk(land));
    const lc = post(DEFAULT_OPENING, [{ id: 'p1', kind: 'purchaseLand', cost: usd(50000), payment: 'credit', loan: { classification: 'noncurrent', annualRate: 0.06 } }]).report;
    say('land bought with a note: noncurrent notes 50,000, disclosed as noncash investing and financing, no cash', lc.balances.notesPayableNoncurrent === usd(50000) && lc.cashFlow.noncash.investing === -usd(50000) && lc.cashFlow.noncash.financing === usd(50000) && lc.cashFlow.netChange === 0 && allOk(lc));
    const ls = post(DEFAULT_OPENING, [{ id: 'p1', kind: 'purchaseLand', cost: usd(50000), payment: 'cash' }]);
    rejects('depreciating land', ls, { id: 'p2', kind: 'depreciate', assetId: 'p1', months: 12 }, 'LAND_NOT_DEPRECIATED');
    rejects('an impairment test on land', ls, { id: 'p2', kind: 'testImpairment', assetId: 'p1', undiscountedCashFlows: 0, fairValue: 0 }, 'LAND_NOT_SUPPORTED');
    rejects('a change of estimate on land', ls, { id: 'p2', kind: 'changeEstimate', assetId: 'p1', remainingLifeMonths: 10 }, 'LAND_NOT_SUPPORTED');
    rejects('disposing of land (not modelled)', ls, { id: 'p2', kind: 'disposeAsset', assetId: 'p1', proceeds: usd(1) }, 'UNKNOWN_RECORD');
    const ia = post(DEFAULT_OPENING, [{ id: 'i1', kind: 'purchaseIntangible', cost: usd(12000), usefulLifeYears: 4 }, { id: 'i2', kind: 'amortize', intangibleId: 'i1', months: 12 }]).report;
    say('a purchased licence of 12,000 over 4 years: amortization 3,000 a year, carrying 9,000; purchase −12,000 investing on its own line',
      ia.balances.amortizationExpense === usd(3000) && ia.balances.intangibleAssets - ia.balances.accumulatedAmortization === usd(9000) && lineOr0(ia, 'purchaseOfIntangibles') === -usd(12000) && allOk(ia));
    say('…amortization moves no cash: added back in full in the indirect view, apart from depreciation', adj(ia, 'accumulatedAmortization') === usd(3000) && adj(ia, 'accumulatedDepreciation') === 0 && ia.cashFlow.operatingIndirect.total === 0);
    const is = post(DEFAULT_OPENING, [{ id: 'i1', kind: 'purchaseIntangible', cost: usd(12000), usefulLifeYears: 4 }]);
    rejects('a residual value for an intangible', is, { id: 'i2', kind: 'changeEstimate', assetId: 'i1', salvage: usd(1) }, 'INTANGIBLE_RESIDUAL_ZERO');
    rejects('more than 12 months of amortization in the period', postAll(is, [{ id: 'i2', kind: 'amortize', intangibleId: 'i1', months: 12 }]), { id: 'i3', kind: 'amortize', intangibleId: 'i1', months: 1 }, 'AMORTIZATION_PERIOD_EXCEEDED');
    rejects('depreciating an intangible (it is amortized)', is, { id: 'i2', kind: 'depreciate', assetId: 'i1', months: 1 }, 'UNKNOWN_RECORD');
  }

  // 4.10 Impairment (ASC 360-10-35-17, -20). Carrying 30,000 (cost 36,000, depreciation 6,000), salvage 6,000, 48 months left.
  {
    const OPEN: OpeningPosition = { balances: { cash: usd(1000), propertyPlantEquipment: usd(36000), accumulatedDepreciation: usd(6000), commonStockAndApic: usd(31000) },
      assets: [{ id: 'm', cost: usd(36000), accumulatedDepreciation: usd(6000), salvage: usd(6000), remainingLifeMonths: 48 }] };
    const base = ledger(OPEN);
    const hit = postAll(base, [{ id: 't1', kind: 'testImpairment', assetId: 'm', undiscountedCashFlows: usd(25000), fairValue: usd(22000) }]);
    say('undiscounted 25,000 < carrying 30,000: impaired; loss = 30,000 − fair value 22,000 = 8,000, in accumulated impairment',
      hit.report.balances.impairmentLoss === usd(8000) && hit.report.balances.accumulatedImpairment === usd(8000) && hit.report.subledgers.assets[0].accumulatedImpairment === usd(8000) && allOk(hit.report));
    say('…no cash moves: the loss is added back in the indirect view, apart from depreciation', adj(hit.report, 'accumulatedImpairment') === usd(8000) && hit.report.cashFlow.operatingIndirect.total === 0 && hit.report.cashFlow.netChange === 0);
    const after = postAll(hit, [{ id: 't2', kind: 'depreciate', assetId: 'm', months: 1 }, { id: 't3', kind: 'depreciate', assetId: 'm', months: 2 }]).report;
    say('…the new basis is depreciated over the 48 months left: (22,000 − 6,000) ÷ 48 = 333.33, then 666.67 for 2 months (cumulative)',
      after.journal.slice(-2).map((e) => e.lines[0].amount).join() === '33333,66667' && allOk(after));
    const ok = postAll(base, [{ id: 't1', kind: 'testImpairment', assetId: 'm', undiscountedCashFlows: usd(30000), fairValue: usd(20000) }]);
    say('undiscounted 30,000 = carrying: recoverable, so no loss even though fair value 20,000 is lower; the test is kept, not refused',
      ok.report.balances.impairmentLoss === 0 && ok.report.journal.length === base.report.journal.length && ok.report.subledgers.assets[0].impairmentTests?.[0].recoverable === true && allOk(ok.report));
    const up = postAll(base, [{ id: 't1', kind: 'testImpairment', assetId: 'm', undiscountedCashFlows: usd(29000), fairValue: usd(31000) }]);
    say('fails the first test but fair value 31,000 is above carrying: no write-up and no negative loss', up.report.balances.impairmentLoss === 0 && up.report.subledgers.assets[0].impairmentTests?.[0].loss === 0 && up.report.subledgers.assets[0].cost === usd(36000));
    const deep = postAll(base, [{ id: 't1', kind: 'testImpairment', assetId: 'm', undiscountedCashFlows: usd(5000), fairValue: usd(4000) }]).report;
    say('fair value 4,000 below salvage: loss 26,000 and salvage capped at the new carrying amount 4,000', deep.balances.impairmentLoss === usd(26000) && deep.subledgers.assets[0].salvage === usd(4000) && allOk(deep));
    const twice = postAll(hit, [{ id: 't2', kind: 'testImpairment', assetId: 'm', undiscountedCashFlows: usd(40000), fairValue: usd(35000) }]).report;
    say('a later recovery is not reversed: accumulated impairment stays 8,000', twice.balances.accumulatedImpairment === usd(8000) && twice.balances.impairmentLoss === usd(8000));
    const gone = postAll(hit, [{ id: 't2', kind: 'disposeAsset', assetId: 'm', proceeds: usd(20000) }]).report;
    say('disposal after impairment: carrying 22,000, proceeds 20,000, loss 2,000; cost, depreciation and impairment all removed; the impairment add-back stays 8,000',
      gone.balances.gainLossOnDisposal === -usd(2000) && gone.balances.accumulatedImpairment === 0 && gone.balances.propertyPlantEquipment === 0 && adj(gone, 'accumulatedImpairment') === usd(8000) && allOk(gone));
    const it = post(DEFAULT_OPENING, [{ id: 'i1', kind: 'purchaseIntangible', cost: usd(12000), usefulLifeYears: 4 }, { id: 'i2', kind: 'testImpairment', assetId: 'i1', undiscountedCashFlows: usd(10000), fairValue: usd(9000) }, { id: 'i3', kind: 'amortize', intangibleId: 'i1', months: 12 }]).report;
    say('an intangible impaired to 9,000 is amortized over its 48 months from there: 2,250 a year', it.balances.impairmentLoss === usd(3000) && it.balances.amortizationExpense === usd(2250) && allOk(it));
  }

  // Regression: the Phase 5E.2 engine's results are unchanged. A seeded corpus of schema 2 sequences, each report
  // projected onto its 5E.2 shape (scripts/verify/tier1-fingerprint.ts); the digest was computed by that file on the
  // Phase 5E.2 engine (commit 14d8039) and is reproduced here by the 5E.3 engine.
  {
    const fp = tier1Fingerprint();
    console.log(`    Tier 1 fingerprint: ${fp.digest} (${fp.accepted} accepted, ${fp.rejected} rejected)`);
    say('regression: 120 schema 2 sequences (2,273 accepted states, 1,327 rejections) report byte-identically to the Phase 5E.2 engine',
      fp.digest === TIER1_DIGEST && fp.accepted === 2273 && fp.rejected === 1327);
  }

  // Tamper detection for the three new invariants and the new records.
  {
    const run = replay({ opening: DEFAULT_OPENING, settings: SET('fifo'), transactions: [
      ...BENCH, { id: 'k1', kind: 'returnSale', saleId: 'b3', units: 5, refund: usd(100) },
      { id: 'k2', kind: 'purchaseEquipment', cost: usd(9000), salvage: usd(1000), usefulLifeYears: 2, payment: 'cash' }, { id: 'k3', kind: 'depreciate', assetId: 'k2', months: 6 },
      { id: 'k4', kind: 'testImpairment', assetId: 'k2', undiscountedCashFlows: usd(5000), fairValue: usd(4000) },
      { id: 'k5', kind: 'purchaseIntangible', cost: usd(2400), usefulLifeYears: 2 }, { id: 'k6', kind: 'amortize', intangibleId: 'k5', months: 6 },
      { id: 'k7', kind: 'purchaseLand', cost: usd(5000), payment: 'cash' },
    ] });
    if (!run.ok) throw new Error('T: tamper run failed');
    const r = run.final.report; const s = run.final.settings;
    const tamper = (f: (x: Report) => void) => { const c = JSON.parse(json(r)) as Report; f(c); return checkInvariants(c, s).filter((i) => !i.ok).map((i) => i.id); };
    say('the untampered Tier 2 report passes all 18 invariants', checkInvariants(r, s).length === 18 && checkInvariants(r, s).every((i) => i.ok));
    say('a cent added to a cost layer breaks inventory conservation', tamper((x) => { x.subledgers.inventory.layers[0].cost += 1; }).includes('inventory-conservation'));
    say('a unit added to a cost layer breaks inventory conservation', tamper((x) => { x.subledgers.inventory.layers[0].units += 1; }).includes('inventory-conservation'));
    say('more units returned than sold breaks inventory conservation', tamper((x) => { x.subledgers.inventory.sales[0].returnedUnits = 151; }).includes('inventory-conservation'));
    say('cost left in a layer with no units breaks inventory conservation', tamper((x) => { x.subledgers.inventory.layers[0].units = 0; }).includes('inventory-conservation'));
    say('a sale cost changed in the record breaks inventory conservation', tamper((x) => { x.subledgers.inventory.sales[0].cost -= 1; }).includes('inventory-conservation'));
    say('depreciation below salvage breaks long-lived asset bounds', tamper((x) => { x.subledgers.assets[0].accumulatedDepreciation += usd(5000); }).includes('long-lived-asset-bounds'));
    say('a negative accumulated impairment breaks long-lived asset bounds', tamper((x) => { x.subledgers.assets[0].accumulatedImpairment = -1; }).includes('long-lived-asset-bounds'));
    say('an intangible amortized past its schedule breaks long-lived asset bounds', tamper((x) => { x.subledgers.intangibles[0].monthsTaken = 25; }).includes('long-lived-asset-bounds'));
    say('negative land breaks long-lived asset bounds', tamper((x) => { x.subledgers.land[0].cost = -1; }).includes('long-lived-asset-bounds'));
    say('an amortization add-back left out breaks add-back neutrality', tamper((x) => { const l = x.cashFlow.operatingIndirect.noncashAdjustments.find((y) => y.key === 'accumulatedAmortization'); if (l) l.amount = 0; }).includes('addback-neutrality'));
    say('an impairment add-back changed breaks add-back neutrality', tamper((x) => { const l = x.cashFlow.operatingIndirect.noncashAdjustments.find((y) => y.key === 'accumulatedImpairment'); if (l) l.amount += 1; }).includes('addback-neutrality'));
    say('a land, intangible or impairment record out of step with the ledger breaks subledger reconciliation',
      tamper((x) => { x.subledgers.land[0].cost += 1; }).includes('subledger-reconciliation') && tamper((x) => { x.subledgers.intangibles[0].cost += 1; }).includes('subledger-reconciliation')
      && tamper((x) => { x.subledgers.assets[0].accumulatedImpairment = (x.subledgers.assets[0].accumulatedImpairment ?? 0) + 1; }).includes('subledger-reconciliation'));
  }
}

// ----------------------------------------------------------------------------------------------
const summary = h.finish(MIN_ASSERTIONS);
console.log();
for (const l of summary.lines) console.log(l);
process.exitCode = summary.exitCode;
