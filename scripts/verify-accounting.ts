// ============================================================
// verify-accounting.ts -- Phase 5A: Accounting Lab core engine.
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
//   H  immutability of accepted and rejected states
//   I  rounding in transactions and tax
//   J  zero values
//   K  negative values and warnings
//   L  transaction history, replay and determinism
//   M  statement reconciliation; the invariant checker detects tampering
//   N  engine purity (source checks)
// ============================================================
import { readFileSync, readdirSync } from 'node:fs';
import { createHarness, EXIT_ABORTED } from './verify/harness';
import { mulberry32 } from '../src/lib/montecarlo';
import {
  ACCOUNTS, CASH_FLOW_LINES, DEFAULT_OPENING, DEFAULT_SETTINGS, INCOME_TAX_ENTRY_ID, MAX_LINE_CENTS,
  applyRatePpm, checkInvariants, createLedger, divRoundHalfAwayFromZero, formatCents, fromCents, isCents,
  openingImbalance, postTransaction, prorate, rateToPpm, replay, stateAt, toCents, withBalancingEquity,
  type AccountId, type JournalLine, type LedgerSettings, type LedgerState, type OpeningBalances,
  type PostResult, type Report, type Transaction,
} from '../src/lib/accounting';

const MIN_ASSERTIONS = 249;
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean) => console.log(`  ${h.check(name, ok)}  ${name}`);

/** Whole dollars to cents, for literals in this file only. */
const usd = (d: number) => d * 100;
const json = (x: unknown) => JSON.stringify(x);
const TAX = (rate: number): LedgerSettings => ({ incomeTax: { enabled: true, rate } });

function ledger(opening: OpeningBalances = DEFAULT_OPENING, settings: LedgerSettings = DEFAULT_SETTINGS): LedgerState {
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
const allOk = (r: Report) => r.invariants.every((i) => i.ok) && r.invariants.length === 11;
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
  const SPEC_NAMES = [
    'Cash', 'Accounts receivable', 'Inventory', 'Prepaid expenses', 'Property, plant and equipment (gross)',
    'Accumulated depreciation', 'Accounts payable', 'Interest payable', 'Income tax payable', 'Dividends payable',
    'Notes payable (debt)', 'Common stock and additional paid-in capital', 'Retained earnings', 'Revenue',
    'Cost of goods sold', 'Depreciation expense', 'Insurance and other operating expense', 'Interest expense', 'Income tax expense',
  ];
  say('19 accounts, in the order of the spec table (§2)', json(ACCOUNTS.map((a) => a.name)) === json(SPEC_NAMES));
  say('account ids are unique', new Set(ACCOUNTS.map((a) => a.id)).size === ACCOUNTS.length);
  say('assets and expenses are debit-normal; contra-assets, liabilities, equity and revenue credit-normal',
    ACCOUNTS.every((a) => a.normal === (a.classification === 'asset' || a.classification === 'expense' ? 'debit' : 'credit')));
  say('balance sheet: assets, contra-assets, liabilities, equity; income statement: revenue and expenses',
    ACCOUNTS.every((a) => a.statement === (a.classification === 'revenue' || a.classification === 'expense' ? 'IS' : 'BS')));
  say('every income statement account has a group; no balance sheet account has one',
    ACCOUNTS.every((a) => (a.statement === 'IS') === (a.isGroup !== undefined)));
  say('accumulated depreciation is the only contra-asset and the only noncash add-back',
    ACCOUNTS.filter((a) => a.classification === 'contraAsset').map((a) => a.id).join() === 'accumulatedDepreciation'
    && ACCOUNTS.filter((a) => a.cashFlowRole === 'noncashAdjustment').map((a) => a.id).join() === 'accumulatedDepreciation');
  say('operating working capital: receivables, inventory, prepaid, payables, interest and tax payable',
    ACCOUNTS.filter((a) => a.cashFlowRole === 'workingCapital').map((a) => a.id).join() === 'accountsReceivable,inventory,prepaidExpenses,accountsPayable,interestPayable,incomeTaxPayable');
  say('investing: PP&E; financing: dividends payable, notes, shares, retained earnings',
    ACCOUNTS.filter((a) => a.cashFlowRole === 'investing').map((a) => a.id).join() === 'propertyPlantEquipment'
    && ACCOUNTS.filter((a) => a.cashFlowRole === 'financing').map((a) => a.id).join() === 'dividendsPayable,notesPayable,commonStockAndApic,retainedEarnings');
  say('only cash has the cash role; every income statement account flows through net income',
    ACCOUNTS.filter((a) => a.cashFlowRole === 'cash').map((a) => a.id).join() === 'cash'
    && ACCOUNTS.filter((a) => a.statement === 'IS').every((a) => a.cashFlowRole === 'netIncome'));
  say('income tax expense is the only system-only account', ACCOUNTS.filter((a) => a.systemOnly).map((a) => a.id).join() === 'incomeTaxExpense');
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
  say('default opening (§3): cash 100,000 and shares 100,000, nothing else', json(DEFAULT_OPENING) === json({ cash: usd(100000), commonStockAndApic: usd(100000) }));
  say('opening balance sheet: assets 100,000 = liabilities 0 + equity 100,000',
    r.balanceSheet.totalAssets === usd(100000) && r.balanceSheet.totalLiabilities === 0 && r.balanceSheet.totalEquity === usd(100000));
  say('opening: no income, no cash flow, no journal entries', r.incomeStatement.netIncome === 0 && r.cashFlow.netChange === 0 && r.journal.length === 0);
  say('opening: every invariant holds', allOk(r));
  say('tax is off by default (§4.3)', DEFAULT_SETTINGS.incomeTax.enabled === false && S0.settings.incomeTaxEnabled === false);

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
  const od = createLedger({ cash: usd(-1000), propertyPlantEquipment: usd(11000), notesPayable: usd(10000) });
  say('opening negative cash is accepted with the overdraft warning (L1)', od.ok && od.warnings.map((w) => w.code).join() === 'NEGATIVE_CASH');
  // Contra-asset at the start: cash 60,000 + PP&E 50,000 − AD 10,000 = 100,000.
  const ad = createLedger({ cash: usd(60000), propertyPlantEquipment: usd(50000), accumulatedDepreciation: usd(10000), commonStockAndApic: usd(100000) });
  say('opening accumulated depreciation is deducted: total assets 100,000, shown as −10,000',
    ad.ok && ad.state.report.balanceSheet.totalAssets === usd(100000) && bs(ad.state.report, 'accumulatedDepreciation') === usd(-10000));

  const gap = { cash: usd(120000), propertyPlantEquipment: usd(30000), notesPayable: usd(40000), commonStockAndApic: usd(100000) };
  say('openingImbalance: 150,000 − 140,000 = 10,000', openingImbalance(gap) === usd(10000));
  const fixedStock = withBalancingEquity(gap, 'commonStockAndApic');
  const fixedRe = withBalancingEquity(gap, 'retainedEarnings');
  say('withBalancingEquity: shares become 110,000, or retained earnings 10,000; both balance',
    fixedStock.commonStockAndApic === usd(110000) && fixedRe.retainedEarnings === usd(10000)
    && createLedger(fixedStock).ok && createLedger(fixedRe).ok);
  say('withBalancingEquity takes a negative gap too (RE −10,000)',
    withBalancingEquity({ cash: usd(90000), commonStockAndApic: usd(100000) }, 'retainedEarnings').retainedEarnings === usd(-10000));

  say('a tax rate above 100% is rejected', !createLedger(DEFAULT_OPENING, TAX(1.5)).ok);
  say('a negative or NaN tax rate is rejected', !createLedger(DEFAULT_OPENING, TAX(-0.01)).ok && !createLedger(DEFAULT_OPENING, TAX(NaN)).ok);
  say('settings without the on/off flag are rejected', !createLedger(DEFAULT_OPENING, { incomeTax: { rate: 0.2 } } as unknown as LedgerSettings).ok);
  say('rates of 0% and 100% are accepted', createLedger(DEFAULT_OPENING, TAX(0)).ok && createLedger(DEFAULT_OPENING, TAX(1)).ok);
}

// ---- D. invalid entries --------------------------------------------------------------------------
h.section('D. rejection of invalid entries');
console.log('D. invalid entries and transactions are rejected, state unchanged');
{
  const S = postAll(S0, [{ id: 'b', kind: 'borrow', amount: usd(40000) }]);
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
  rejects('repaying debt tagged as an operating payment', S, j('x13', [{ account: 'notesPayable', side: 'debit', amount: 100 }, { account: 'cash', side: 'credit', amount: 100, cashFlow: 'paymentsForOperatingExpenses' }]), 'OPERATING_CASH_MISCLASSIFIED');
  rejects('a cash sale tagged as share proceeds', S, j('x14', [{ account: 'cash', side: 'debit', amount: 100, cashFlow: 'proceedsFromIssuingShares' }, { account: 'revenue', side: 'credit', amount: 100 }]), 'OPERATING_CASH_MISCLASSIFIED');
  rejects('buying equipment tagged as borrowing (investing vs financing)', S, j('x15', [{ account: 'propertyPlantEquipment', side: 'debit', amount: 100 }, { account: 'cash', side: 'credit', amount: 100, cashFlow: 'repaymentOfDebt' }]), 'CASH_ACTIVITY_MISCLASSIFIED');
  rejects('line above the supported maximum', S, j('x16', [{ account: 'cash', side: 'debit', amount: MAX_LINE_CENTS + 1, cashFlow: 'proceedsFromIssuingShares' }, { account: 'commonStockAndApic', side: 'credit', amount: MAX_LINE_CENTS + 1 }]), 'AMOUNT_TOO_LARGE');
  rejects('duplicate transaction id', S, { id: 'b', kind: 'borrow', amount: 100 }, 'DUPLICATE_ID');
  rejects('empty transaction id', S, { id: ' ', kind: 'borrow', amount: 100 }, 'INVALID_ID');
  rejects('unknown transaction kind', S, { id: 'x17', kind: 'barter' } as unknown as Transaction, 'UNKNOWN_TRANSACTION');
  rejects('negative share issuance (a buyback is a different transaction)', S, { id: 'x18', kind: 'issueEquity', amount: -100 }, 'NEGATIVE_INPUT');
  rejects('non-integer cents in a transaction', S, { id: 'x19', kind: 'borrow', amount: 99.5 }, 'INVALID_INPUT');
  rejects('unknown payment option', S, { id: 'x20', kind: 'purchaseEquipment', cost: 100, payment: 'barter' as 'cash' }, 'INVALID_INPUT');
  rejects('salvage above cost', S, { id: 'x21', kind: 'depreciate', cost: 100, salvage: 200, usefulLifeYears: 5, months: 12 }, 'SALVAGE_EXCEEDS_COST');
  rejects('useful life of zero years', S, { id: 'x22', kind: 'depreciate', cost: 100, salvage: 0, usefulLifeYears: 0, months: 12 }, 'INVALID_INPUT');
  rejects('13 months in a one-year period', S, { id: 'x23', kind: 'depreciate', cost: 100, salvage: 0, usefulLifeYears: 5, months: 13 }, 'INVALID_INPUT');
  rejects('repaying more than is owed (§5.8)', S, { id: 'x24', kind: 'repayDebt', amount: usd(40000) + 1 }, 'REPAYMENT_EXCEEDS_DEBT');
  rejects('repaying debt when none is owed', S0, { id: 'x25', kind: 'repayDebt', amount: 1 }, 'REPAYMENT_EXCEEDS_DEBT');
  const huge = postAll(S0, [{ id: 'h1', kind: 'issueEquity', amount: MAX_LINE_CENTS }, { id: 'h2', kind: 'issueEquity', amount: MAX_LINE_CENTS }]);
  const r3 = postTransaction(huge, { id: 'h3', kind: 'issueEquity', amount: MAX_LINE_CENTS });
  say('a balance beyond the exact range is rejected, not rounded', r3.status === 'rejected' && r3.state === huge);

  // The post-posting gate: a state whose dividend record disagrees with its ledger (impossible
  // through the API) cannot absorb another transaction, because the earnings link fails.
  const corrupt = { ...S, dividendsDeclared: 1 } as LedgerState;
  const g = postTransaction(corrupt, { id: 'g', kind: 'issueEquity', amount: usd(1) });
  say('the invariant gate rejects a posting whose statements would break an identity (INVARIANT_VIOLATION: earnings-link)',
    g.status === 'rejected' && g.state === corrupt && g.errors.some((e) => e.code === 'INVARIANT_VIOLATION' && e.message.startsWith('earnings-link')));

  const exact = postTransaction(S, { id: 'r', kind: 'repayDebt', amount: usd(40000) });
  say('repaying exactly what is owed is accepted (boundary); notes payable 0', exact.status === 'accepted' && bs(exact.state.report, 'notesPayable') === 0);
  // Interest paid is operating under US GAAP (§4.2, §5.9): 2,400 out of operating.
  const int = postTransaction(S, j('i', [{ account: 'interestExpense', side: 'debit', amount: usd(2400) }, { account: 'cash', side: 'credit', amount: usd(2400), cashFlow: 'interestPaid' }]));
  say('a valid raw entry is accepted: interest paid 2,400 is an operating outflow, NI −2,400',
    int.status === 'accepted' && cfl(int.state.report, 'interestPaid') === usd(-2400)
    && int.state.report.cashFlow.operatingIndirect.total === usd(-2400) && int.state.report.incomeStatement.netIncome === usd(-2400));
  // Equipment 30,000: 10,000 cash and a 20,000 note.
  const mixed = postTransaction(S0, j('m', [
    { account: 'propertyPlantEquipment', side: 'debit', amount: usd(30000) },
    { account: 'cash', side: 'credit', amount: usd(10000), cashFlow: 'purchaseOfEquipment' },
    { account: 'notesPayable', side: 'credit', amount: usd(20000) },
  ]));
  say('a partly cash, partly financed purchase: investing −10,000; noncash investing −20,000 / financing +20,000',
    mixed.status === 'accepted' && mixed.state.report.cashFlow.investing.total === usd(-10000)
    && mixed.state.report.cashFlow.financing.total === 0
    && mixed.state.report.cashFlow.noncash.investing === usd(-20000) && mixed.state.report.cashFlow.noncash.financing === usd(20000));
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
  r = postAll(S0, [{ id: 'd', kind: 'borrow', amount: usd(40000) }]).report;
  say('5.2 borrow 40,000: cash 140,000, notes payable 40,000, equity unchanged at 100,000',
    bs(r, 'cash') === usd(140000) && bs(r, 'notesPayable') === usd(40000) && r.balanceSheet.totalEquity === usd(100000));
  say('5.2 cash flow: proceeds from borrowing +40,000 (financing); NI 0',
    cfl(r, 'proceedsFromBorrowing') === usd(40000) && r.cashFlow.financing.total === usd(40000) && r.incomeStatement.netIncome === 0);

  // 5.3 Equipment 30,000 for cash.
  const equipCash = postAll(S0, [{ id: 'p', kind: 'purchaseEquipment', cost: usd(30000), payment: 'cash' }]);
  r = equipCash.report;
  say('5.3 equipment for cash: PP&E 30,000, cash 70,000, total assets unchanged at 100,000, no expense',
    bs(r, 'propertyPlantEquipment') === usd(30000) && bs(r, 'cash') === usd(70000) && r.balanceSheet.totalAssets === usd(100000) && r.incomeStatement.netIncome === 0);
  say('5.3 cash flow: investing, purchase of equipment −30,000; no noncash disclosure',
    cfl(r, 'purchaseOfEquipment') === usd(-30000) && r.cashFlow.investing.total === usd(-30000) && r.cashFlow.noncash.items.length === 0);

  // 5.3 on credit: Dr PP&E / Cr Notes payable.
  r = postAll(S0, [{ id: 'p', kind: 'purchaseEquipment', cost: usd(30000), payment: 'credit' }]).report;
  say('5.3 on credit: PP&E 30,000, notes payable 30,000, cash still 100,000, total assets 130,000',
    bs(r, 'propertyPlantEquipment') === usd(30000) && bs(r, 'notesPayable') === usd(30000) && bs(r, 'cash') === usd(100000) && r.balanceSheet.totalAssets === usd(130000));
  say('5.3 on credit: no cash flow line at all; noncash investing −30,000 and financing +30,000 disclosed',
    r.cashFlow.netChange === 0 && r.cashFlow.investing.total === 0 && r.cashFlow.financing.total === 0
    && r.cashFlow.noncash.items.length === 1 && r.cashFlow.noncash.investing === usd(-30000) && r.cashFlow.noncash.financing === usd(30000));

  // 5.4 Depreciation: (30,000 − 0) ÷ 5 × 12/12 = 6,000.
  const dep: Transaction = { id: 'dep', kind: 'depreciate', cost: usd(30000), salvage: 0, usefulLifeYears: 5, months: 12 };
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
  const taxed = postAll(ledger(DEFAULT_OPENING, TAX(0.25)), [{ id: 's', kind: 'sale', price: usd(20000), costOfGoods: 0, payment: 'cash' }]);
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
  r = postAll(S0, [{ id: 'b', kind: 'borrow', amount: usd(40000) }, { id: 'r', kind: 'repayDebt', amount: usd(10000) }]).report;
  say('5.8 repay 10,000: notes payable 30,000, cash 130,000, no expense',
    bs(r, 'notesPayable') === usd(30000) && bs(r, 'cash') === usd(130000) && r.incomeStatement.netIncome === 0);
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
  { id: 't02', kind: 'borrow', amount: usd(40000) },                                               // cash 190,000; notes 40,000
  { id: 't03', kind: 'purchaseEquipment', cost: usd(30000), payment: 'cash' },                     // cash 160,000; PP&E 30,000
  { id: 't04', kind: 'purchaseInventory', cost: usd(20000), payment: 'account' },                  // inventory 20,000; AP 20,000
  { id: 't05', kind: 'sale', price: usd(18000), costOfGoods: usd(12000), payment: 'credit' },      // AR 18,000; inventory 8,000
  { id: 't06', kind: 'collectReceivable', amount: usd(15000) },                                    // cash 175,000; AR 3,000
  { id: 't07', kind: 'paySupplier', amount: usd(12000) },                                          // cash 163,000; AP 8,000
  { id: 't08', kind: 'sale', price: usd(20000), costOfGoods: usd(5000), payment: 'cash' },         // cash 183,000; inventory 3,000
  { id: 't09', kind: 'payOperatingExpense', amount: usd(3000) },                                   // cash 180,000
  { id: 't10', kind: 'depreciate', cost: usd(30000), salvage: 0, usefulLifeYears: 5, months: 12 }, // AD 6,000
  j('t11', [{ account: 'interestExpense', side: 'debit', amount: usd(2400) }, { account: 'cash', side: 'credit', amount: usd(2400), cashFlow: 'interestPaid' }], 'Interest paid'), // cash 177,600
  { id: 't12', kind: 'repayDebt', amount: usd(10000) },                                            // cash 167,600; notes 30,000
  { id: 't13', kind: 'dividend', amount: usd(5000), settlement: 'paid' },                          // cash 162,600
  { id: 't14', kind: 'purchaseEquipment', cost: usd(12000), payment: 'credit' },                   // PP&E 42,000; notes 42,000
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
    bs(r, 'accountsPayable') === usd(8000) && bs(r, 'incomeTaxPayable') === usd(1400) && bs(r, 'notesPayable') === usd(42000) && r.balanceSheet.totalLiabilities === usd(51400));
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

// ---- G. property tests ---------------------------------------------------------------------------
h.section('G. seeded random sequences (independent oracle)');
console.log('G. seeded random sequences against the independent oracle');
{
  // The oracle tracks balances directly from the transaction definitions (spec §5); it never builds an entry.
  type O = Record<'cash' | 'ar' | 'inv' | 'ppe' | 'ad' | 'ap' | 'taxPay' | 'divPay' | 'notes' | 'stock' | 'rev' | 'cogs' | 'dep' | 'opex' | 'int' | 'divDecl'
    | 'opCash' | 'invCash' | 'finCash' | 'noncashInv', number>;
  const fresh = (): O => ({ cash: usd(100000), ar: 0, inv: 0, ppe: 0, ad: 0, ap: 0, taxPay: 0, divPay: 0, notes: 0, stock: usd(100000), rev: 0, cogs: 0, dep: 0, opex: 0, int: 0, divDecl: 0, opCash: 0, invCash: 0, finCash: 0, noncashInv: 0 });
  /** Applies a transaction; returns false where the spec says it is rejected. */
  function oracle(o: O, t: Transaction): boolean {
    switch (t.kind) {
      case 'issueEquity': o.cash += t.amount; o.stock += t.amount; o.finCash += t.amount; return true;
      case 'borrow': o.cash += t.amount; o.notes += t.amount; o.finCash += t.amount; return true;
      case 'repayDebt': if (t.amount > o.notes) return false; o.cash -= t.amount; o.notes -= t.amount; o.finCash -= t.amount; return true;
      case 'purchaseEquipment': o.ppe += t.cost; if (t.payment === 'cash') { o.cash -= t.cost; o.invCash -= t.cost; } else { o.notes += t.cost; o.noncashInv -= t.cost; } return true;
      case 'depreciate': { const d = Math.round(((t.cost - t.salvage) * t.months) / (t.usefulLifeYears * 12)); o.dep += d; o.ad += d; return true; }
      case 'purchaseInventory': o.inv += t.cost; if (t.payment === 'cash') { o.cash -= t.cost; o.opCash -= t.cost; } else o.ap += t.cost; return true;
      case 'paySupplier': o.ap -= t.amount; o.cash -= t.amount; o.opCash -= t.amount; return true;
      case 'sale': o.rev += t.price; o.cogs += t.costOfGoods; o.inv -= t.costOfGoods; if (t.payment === 'cash') { o.cash += t.price; o.opCash += t.price; } else o.ar += t.price; return true;
      case 'collectReceivable': o.cash += t.amount; o.ar -= t.amount; o.opCash += t.amount; return true;
      case 'payOperatingExpense': o.opex += t.amount; o.cash -= t.amount; o.opCash -= t.amount; return true;
      case 'dividend': o.divDecl += t.amount; if (t.settlement === 'paid') { o.cash -= t.amount; o.finCash -= t.amount; } else o.divPay += t.amount; return true;
      case 'payIncomeTax': o.taxPay -= t.amount; o.cash -= t.amount; o.opCash -= t.amount; return true;
      case 'journal': o.int += usd(1); o.cash -= usd(1); o.opCash -= usd(1); return true; // only interest-paid entries are generated
    }
  }
  const rand = mulberry32(20261216);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const amt = () => (rand() < 0.08 ? 0 : Math.floor(rand() * usd(60000)) + (rand() < 0.3 ? 0 : 1));
  const RATES = [0, 0.21, 0.25, 0.35, 0.065, 0.333333];
  function randomTx(id: string): Transaction {
    switch (Math.floor(rand() * 13)) {
      case 0: return { id, kind: 'issueEquity', amount: amt() };
      case 1: return { id, kind: 'borrow', amount: amt() };
      case 2: return { id, kind: 'repayDebt', amount: amt() };
      case 3: return { id, kind: 'purchaseEquipment', cost: amt(), payment: pick(['cash', 'credit'] as const) };
      case 4: { const cost = amt(); return { id, kind: 'depreciate', cost, salvage: Math.floor(rand() * (cost + 1) * 0.2), usefulLifeYears: 1 + Math.floor(rand() * 15), months: Math.floor(rand() * 13) }; }
      case 5: return { id, kind: 'purchaseInventory', cost: amt(), payment: pick(['cash', 'account'] as const) };
      case 6: return { id, kind: 'paySupplier', amount: amt() };
      case 7: return { id, kind: 'sale', price: amt(), costOfGoods: amt(), payment: pick(['cash', 'credit'] as const) };
      case 8: return { id, kind: 'collectReceivable', amount: amt() };
      case 9: return { id, kind: 'payOperatingExpense', amount: amt() };
      case 10: return { id, kind: 'dividend', amount: amt(), settlement: pick(['paid', 'declared'] as const) };
      case 11: return { id, kind: 'payIncomeTax', amount: amt() };
      default: return j(id, [{ account: 'interestExpense', side: 'debit', amount: usd(1) }, { account: 'cash', side: 'credit', amount: usd(1), cashFlow: 'interestPaid' }], 'interest');
    }
  }
  function invalidTx(id: string): Transaction {
    return pick<Transaction>([
      j(id, [{ account: 'cash', side: 'debit', amount: 500, cashFlow: 'proceedsFromBorrowing' }, { account: 'notesPayable', side: 'credit', amount: 499 }]),
      j(id, [{ account: 'cash', side: 'debit', amount: 500, cashFlow: 'proceedsFromBorrowing' }, { account: 'revenue', side: 'credit', amount: 500 }]),
      j(id, [{ account: 'propertyPlantEquipment', side: 'debit', amount: 500 }, { account: 'cash', side: 'credit', amount: 500, cashFlow: 'dividendsPaid' }]),
      j(id, [{ account: 'incomeTaxExpense', side: 'debit', amount: 500 }, { account: 'cash', side: 'credit', amount: 500, cashFlow: 'incomeTaxesPaid' }]),
      { id, kind: 'issueEquity', amount: -500 },
      { id, kind: 'borrow', amount: 0.5 },
      { id, kind: 'depreciate', cost: 100, salvage: 101, usefulLifeYears: 3, months: 12 },
    ]);
  }

  const SEQUENCES = 300;
  const LENGTH = 30;
  let states = 0, accepted = 0, rejectedValid = 0, invalidRejected = 0, invalidTried = 0;
  let invariantFailures = 0, oracleMismatch = 0, rejectionMutated = 0, oracleDisagreeOnRejection = 0, warningsSeen = 0;
  const mismatchExamples: string[] = [];
  for (let s = 0; s < SEQUENCES; s++) {
    const taxOn = s % 2 === 1;
    const rate = pick(RATES);
    const ppm = Math.round(rate * 1e6);
    let state = ledger(DEFAULT_OPENING, taxOn ? TAX(rate) : DEFAULT_SETTINGS);
    const o = fresh();
    for (let k = 0; k < LENGTH; k++) {
      const bad = rand() < 0.1;
      const tx = bad ? invalidTx(`s${s}k${k}`) : randomTx(`s${s}k${k}`);
      const before = json(state);
      const r = postTransaction(state, tx);
      if (bad) {
        invalidTried++;
        if (r.status === 'rejected') invalidRejected++;
        if (r.state !== state || json(r.state) !== before) rejectionMutated++;
        continue;
      }
      const expectOk = oracle(o, tx);
      if ((r.status === 'accepted') !== expectOk) { oracleDisagreeOnRejection++; if (mismatchExamples.length < 3) mismatchExamples.push(`${tx.id} ${tx.kind} ${json(codes(r))}`); }
      if (r.status === 'rejected') { rejectedValid++; if (r.state !== state || json(r.state) !== before) rejectionMutated++; continue; }
      accepted++;
      state = r.state;
      states++;
      warningsSeen += r.warnings.length;
      const rep = state.report;
      if (!allOk(rep)) invariantFailures++;
      // Oracle statements.
      const pti = o.rev - o.cogs - o.dep - o.opex - o.int;
      const tax = taxOn ? Math.round((Math.max(0, pti) * ppm) / 1e6) : 0;
      const ni = pti - tax;
      const taxPay = o.taxPay + tax;
      const assets = o.cash + o.ar + o.inv + o.ppe - o.ad;
      const liabilities = o.ap + taxPay + o.divPay + o.notes;
      const equity = o.stock + ni - o.divDecl;
      const checks: [string, number, number][] = [
        ['cash', rep.balances.cash, o.cash], ['ar', rep.balances.accountsReceivable, o.ar], ['inventory', rep.balances.inventory, o.inv],
        ['ppe', rep.balances.propertyPlantEquipment, o.ppe], ['ad', rep.balances.accumulatedDepreciation, o.ad], ['ap', rep.balances.accountsPayable, o.ap],
        ['notes', rep.balances.notesPayable, o.notes], ['divPay', rep.balances.dividendsPayable, o.divPay], ['taxPay', rep.balances.incomeTaxPayable, taxPay],
        ['pti', rep.incomeStatement.pretaxIncome, pti], ['tax', rep.incomeStatement.totalIncomeTax, tax], ['ni', rep.incomeStatement.netIncome, ni],
        ['assets', rep.balanceSheet.totalAssets, assets], ['liabilities', rep.balanceSheet.totalLiabilities, liabilities], ['equity', rep.balanceSheet.totalEquity, equity],
        ['re', bs(rep, 'retainedEarnings'), ni - o.divDecl],
        ['opCash', rep.cashFlow.operatingDirect.total, o.opCash], ['opIndirect', rep.cashFlow.operatingIndirect.total, o.opCash],
        ['invCash', rep.cashFlow.investing.total, o.invCash], ['finCash', rep.cashFlow.financing.total, o.finCash],
        ['noncashInv', rep.cashFlow.noncash.investing, o.noncashInv], ['closingCash', rep.cashFlow.closingCash, o.cash],
      ];
      for (const [name, got, want] of checks) {
        if (got !== want) { oracleMismatch++; if (mismatchExamples.length < 3) mismatchExamples.push(`${tx.id} ${name}: engine ${got}, oracle ${want}`); }
      }
    }
  }
  if (mismatchExamples.length) console.log('    examples:', mismatchExamples.join(' | '));
  console.log(`    ${SEQUENCES} sequences × ${LENGTH}: ${accepted} accepted, ${rejectedValid} rejected by rule, ${invalidRejected}/${invalidTried} invalid rejected, ${warningsSeen} warnings`);
  say(`property: every invariant holds in all ${states} accepted states`, states > 5000 && invariantFailures === 0);
  say('property: 22 balances, statement totals and cash flows equal the oracle in every accepted state', oracleMismatch === 0);
  say('property: the engine accepts and rejects exactly where the oracle does (debt repayment rule)', oracleDisagreeOnRejection === 0 && rejectedValid > 0);
  say(`property: all ${invalidTried} injected invalid transactions are rejected`, invalidTried > 500 && invalidRejected === invalidTried);
  say('property: no rejection changed the state (same object, same content)', rejectionMutated === 0);
  say('property: the sequences exercised warnings (negative balances are accepted, not rejected)', warningsSeen > 100);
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
    && Object.isFrozen(st.entries[0]) && Object.isFrozen(st.entries[0].lines[0]) && Object.isFrozen(st.report.cashFlow.investing.lines));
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
    const s = postAll(S0, [{ id: 'd', kind: 'depreciate', cost, salvage, usefulLifeYears: years, months }]);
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
  const z3 = postTransaction(S0, { id: 'z3', kind: 'depreciate', cost: usd(30000), salvage: 0, usefulLifeYears: 5, months: 0 });
  say('depreciation for 0 months has no effect', z3.status === 'accepted' && z3.entries.length === 0);
  const s1 = postTransaction(S0, { id: 's', kind: 'sale', price: usd(1000), costOfGoods: 0, payment: 'cash' });
  say('a sale with zero cost writes only the revenue entry', s1.status === 'accepted' && s1.entries.length === 1 && s1.entries[0].lines.every((l) => l.account !== 'costOfGoodsSold'));
  const s2 = postTransaction(S0, { id: 's', kind: 'sale', price: 0, costOfGoods: usd(500), payment: 'credit' });
  say('a sale at zero price writes only the cost entry: NI −500, inventory −500 (with the oversold warning)',
    s2.status === 'accepted' && s2.entries.length === 1 && s2.state.report.incomeStatement.netIncome === usd(-500) && warns(s2).includes('INVENTORY_OVERSOLD'));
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
  const over = postAll(S0, [{ id: 's', kind: 'sale', price: usd(1000), costOfGoods: 0, payment: 'credit' }]);
  const oc = postTransaction(over, { id: 'c', kind: 'collectReceivable', amount: usd(1500) });
  say('collecting more than is receivable warns (§5.7) and is accepted: receivables −500',
    oc.status === 'accepted' && warns(oc).join() === 'RECEIVABLE_OVERCOLLECTED' && bs(oc.state.report, 'accountsReceivable') === usd(-500) && allOk(oc.state.report));
  const os = postTransaction(S0, { id: 's', kind: 'sale', price: usd(9000), costOfGoods: usd(5000), payment: 'cash' });
  say('selling more inventory than on hand warns (§5.6): inventory −5,000', os.status === 'accepted' && warns(os).join() === 'INVENTORY_OVERSOLD' && bs(os.state.report, 'inventory') === usd(-5000));
  const op = postTransaction(S0, { id: 'p', kind: 'paySupplier', amount: usd(100) });
  say('paying a supplier more than is owed warns: accounts payable −100', op.status === 'accepted' && warns(op).join() === 'NEGATIVE_BALANCE');
  const tp = postTransaction(S0, { id: 't', kind: 'payIncomeTax', amount: usd(100) });
  say('paying tax with none accrued warns: income tax payable −100', tp.status === 'accepted' && warns(tp).join() === 'NEGATIVE_BALANCE');
  const adx = postTransaction(S0, { id: 'd', kind: 'depreciate', cost: usd(10000), salvage: 0, usefulLifeYears: 1, months: 12 });
  say('depreciation beyond the equipment held warns (net PP&E −10,000)', adx.status === 'accepted' && warns(adx).join() === 'ACCUMULATED_DEPRECIATION_EXCEEDS_COST');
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
  const withBad: Transaction[] = [...YEAR.slice(0, 3), { id: 'bad', kind: 'repayDebt', amount: usd(1e6) }, ...YEAR.slice(3)];
  const rb = replay({ settings: TAX(0.25), transactions: withBad });
  say('a rejected step is recorded with its errors and the state does not move', rb.ok && rb.history[3].status === 'rejected'
    && rb.history[3].errors[0].code === 'REPAYMENT_EXCEEDS_DEBT' && rb.history[3].state === rb.history[2].state);
  say('a rejected step changes nothing downstream: final state equals the run without it',
    rb.ok && json(rb.final.report) === json(r1.final.report));

  // Editing an earlier transaction can make a later one invalid; replay decides it deterministically.
  const edited = YEAR.map((t) => (t.id === 't02' ? { ...t, amount: usd(5000) } as Transaction : t));
  const re = replay({ settings: TAX(0.25), transactions: edited });
  say('editing the loan to 5,000 makes the 10,000 repayment invalid; it is rejected, everything else posts',
    re.ok && re.history.find((x) => x.transaction.id === 't12')?.status === 'rejected' && re.history.filter((x) => x.status === 'rejected').length === 1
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
  say('the balance sheet lists all 13 balance sheet accounts in chart order; the trial balance all 19',
    json(r.balanceSheet.assets.concat(r.balanceSheet.liabilities, r.balanceSheet.equity).map((l) => l.key)) === json(ACCOUNTS.filter((a) => a.statement === 'BS').map((a) => a.id))
    && r.trialBalance.rows.length === 19);
  say('the cash flow statement lists every defined line, by activity',
    r.cashFlow.operatingDirect.lines.length + r.cashFlow.investing.lines.length + r.cashFlow.financing.lines.length === CASH_FLOW_LINES.length);
  say('retained earnings on the balance sheet = closing retained earnings in the reconciliation', bs(r, 'retainedEarnings') === r.retainedEarnings.closing);
  say('ending cash on the cash flow statement = cash on the balance sheet = cash in the trial balance',
    r.cashFlow.closingCash === bs(r, 'cash') && r.trialBalance.rows[0].debit === r.cashFlow.closingCash);
  say('the untampered report passes all 11 invariants', checkInvariants(r, s).every((i) => i.ok));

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
}

// ---- N. purity -------------------------------------------------------------------------------------
h.section('N. engine purity');
console.log('N. engine purity (source checks)');
{
  const dir = 'src/lib/accounting';
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
  const src = files.map((f) => readFileSync(`${dir}/${f}`, 'utf8')).join('\n');
  const code = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  say('the engine is six modules plus an index', files.sort().join() === 'chart.ts,index.ts,journal.ts,ledger.ts,money.ts,statements.ts,transactions.ts');
  say('no React, DOM or storage in the engine', !/from ['"]react/.test(code) && !/\b(document|window|localStorage|sessionStorage)\b/.test(code));
  say('no clock and no randomness in the engine', !/\bDate\b/.test(code) && !/Math\.random/.test(code) && !/performance\.now/.test(code));
  say('the engine imports nothing outside its own folder', !/from ['"]\.\.\//.test(code));
  say('no floating-point tolerance in the engine (exact cents only)', !/\b1e-\d/.test(code) && !/EPSILON/.test(code));
}

// ----------------------------------------------------------------------------------------------
const summary = h.finish(MIN_ASSERTIONS);
console.log();
for (const l of summary.lines) console.log(l);
process.exitCode = summary.exitCode;
