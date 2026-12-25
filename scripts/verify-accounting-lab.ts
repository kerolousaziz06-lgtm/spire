// ============================================================
// verify-accounting-lab.ts -- the interactive Accounting Lab (Phase 5C).
//
//   npm run verify:accounting-lab
//
// The interface layer over the engine: the working document and its
// actions, undo and redo, persistence and saved scenarios, the transaction
// forms, the read-only views, and the rendered screen. The engine itself
// is verified by verify:accounting; here the question is whether the
// interface keeps the engine authoritative and the accepted state intact.
//
//   A  sample positions
//   B  transaction submission and rejection
//   C  linked records
//   D  edit, delete and reorder by replay
//   E  undo, redo and reset
//   F  settings and the opening position
//   G  persistence (strict revival, storage round trip, fuzzed payloads)
//   H  saved scenarios
//   I  forms: dollars to cents, every kind, manual entries
//   J  statement consistency: the interface shows only engine figures
//   K  messages
//   L  seeded random sessions
//   M  rendered screen and accessibility markup
//   N  separation (no statement arithmetic in components)
//
// Deterministic: seeded randomness, no network, no clock in assertions.
// ============================================================
import { fakeStorage } from './verify/fake-storage';
import { createHash } from 'node:crypto';
import { legacyProjection } from './verify/legacy-report';
import { readFileSync, readdirSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createHarness, EXIT_ABORTED } from './verify/harness';
import { mulberry32 } from '../src/lib/montecarlo';
import {
  replay, stateAt, validateOpening, openingImbalance, withBalancingEquity, TRANSACTION_KINDS,
  type Report, type Transaction, type TransactionKind,
} from '../src/lib/accounting';
import {
  addTransaction, changeOpening, changeSettings, changes, commit, deleteScenario, describe, draftFromOpening, evaluate, figures,
  fmtCents, fromTransaction, friendlyErrors, KIND_SPECS, kindSpec, loadScenario, manualToTransaction, manualTotals, moveTransaction, nextTransactionId,
  openingFromDraft, plainEffects, recordChoices, recordLabels, redo, refusalMessages, removeTransaction, renameScenario, replaceTransaction,
  resetTransactions, reviveLabDocument, reviveScenarios, runOf, saveScenario, sessionOf, suggestionsFor, toTransaction, touchesCash, undo,
  DEFAULT_LAB_DOCUMENT, LAB_SCHEMA_VERSION, MAX_LAB_SCENARIOS, MAX_LAB_TRANSACTIONS, MAX_UNDO, SAMPLE_BUSINESS_DOCUMENT, SIMPLE_DOCUMENT,
  type ActionResult, type FormValues, type LabDocument, type LabScenario, type LabSession,
} from '../src/lib/accountingLab';
import { EXPERIMENTS, fillStep, replacesBusiness, type Experiment } from '../src/lib/accountingLab';
import { BUSINESS_TEMPLATES, TEMPLATE_NOTE, V1_TRANSACTION_KINDS, V2_TRANSACTION_KINDS, experimentComparison, formContext, migrateV2toV3 } from '../src/lib/accountingLab';
import { OpeningEditor } from '../src/components/accounting/OpeningEditor';
import { ReplaceConfirm } from '../src/components/accounting/ReplaceConfirm';
import { ScenarioPanel } from '../src/components/accounting/ScenarioPanel';
import { AssumptionsPanel, RecordsPanel } from '../src/components/accounting/LabPanels';
import { SANDBOX_POLICIES, isShown } from '../src/lib/accountingLab';
import { LAB_STORAGE_KEYS, loadLabDocument, loadLabScenarios, migrateV1toV2, saveLabDocument, saveLabScenarios, type KeyValueStore } from '../src/lib/accountingLab';
import { LAB_CONCEPTS, conceptFor, explainCashMethods, explainOpening, explainReconciliation, explainTransaction } from '../src/lib/learn/accounting';
import { CONCEPTS } from '../src/lib/learn/concepts';
import { ConceptsPanel, ChecksPanel } from '../src/components/accounting/LabPanels';
import { Experiments } from '../src/components/accounting/Experiments';
import { STORAGE_KEYS, clearAllPersisted, loadPersisted, savePersisted } from '../src/lib/persist';
import { AccountingLab } from '../src/modules/AccountingLab';
import { ChangeSummary, History } from '../src/components/accounting/LabPanels';
import { TransactionForm } from '../src/components/accounting/TransactionForm';
import { BalanceSheet, CashFlowStatement, IncomeStatement } from '../src/components/accounting/Statements';
// Phase 5E.4A.
import {
  decideApply, experimentDefinition, isApplicable, previewExperiment, reviveExperimentPrefs, validateValues, valuesFor,
  DEFAULT_EXPERIMENT_PREFS, EXPERIMENT_CATALOGUE, STANDING_LABEL,
  type Column, type ExperimentContext, type ExperimentId, type ExperimentPrefs, type Preview, type VariableSpec,
} from '../src/lib/accountingLab';
import { ExperimentWorkspace } from '../src/components/accounting/ExperimentWorkspace';
import { AnalysisWorkspace } from '../src/components/accounting/AnalysisWorkspace';
import { NEGATIVE_EQUITY_REASON } from '../src/lib/analysis';
import {
  ANALYSIS_BANNED, BRIDGES, COMPARISON_NOTE, DECOMPOSITION_NOTE, EXCLUDED_METRICS, FIGURES, IDENTITY_NOTE, PERIOD_NOTE, RATIOS,
  attributeFigure, bridge, cashGap, decompose, experimentColumnsComparison, findings, identityAt, labCompanyInput, labMetrics, ratioSpec, reportAt,
  scenarioComparison, sequentialRatio, splitRatio, validRange, type Comparison, type Finding, type LabMetric,
} from '../src/lib/accountingLab';

// 5D: 241. 5E.2: + legacy fingerprint (1) + section Q persistence v2 (28, then + 2 for the migration corpus) + Tier 1 fixture (3) + section R templates and Tier 1 experience (32).
// 5E.3: + Tier 2 fixture, coverage and Lantern cost flows (7) + section S Tier 2 experience and schema 3 (26, then + 2 for the schema 2 migration corpus). Was 307.
// D14: + 1 (the form check split into areas and their activities; the old check kept in a comment).
// D14 corrective pass: + 2 (the journal entry is shown by default; three summaries; the two disclosures), 345 in all.
// 5E.4A: + section T accounting experiments (72), 417 in all. Was 345.
// 5E.4B: + section U financial analysis (66), 483 in all. Was 417.
const MIN_ASSERTIONS = 493;
const LAB_LEGACY_DIGEST = 'dc2e8ee2f67a8d7bb3bfaabbb495ceefd6fbb1c56e6f4966ceb068b6f8088fc9';
process.on('uncaughtException', (e) => { console.error(e); process.exit(EXIT_ABORTED); });
const h = createHarness();
const say = (name: string, ok: boolean, detail = '') => console.log(`  ${h.check(name, ok)}  ${name}${ok || !detail ? '' : `   [${detail}]`}`);
const json = (x: unknown) => JSON.stringify(x);
const usd = (d: number) => Math.round(d * 100);
const bs = (r: Report, k: string) => r.balanceSheet.assets.concat(r.balanceSheet.liabilities, r.balanceSheet.equity).find((l) => l.key === k)?.amount;
// 5E.2: was length === 12 (three invariants added: allowance-bounds, treasury-bounds, gain-loss-neutrality).
// 5E.3: was 15.
const allOk = (r: Report) => r.invariants.length === 18 && r.invariants.every((i) => i.ok);
const ok = (r: ActionResult): r is Extract<ActionResult, { ok: true }> => r.ok;
const codes = (r: ActionResult) => (r.ok ? [] : r.errors.map((e) => e.code));
const withTax = (doc: LabDocument, rate = 0.25): LabDocument => ({ ...doc, settings: { incomeTax: { enabled: true, rate } } });

/** Builds a transaction through the form layer (dollars typed, converted once). */
// 5E.3: the form now sees the business (formContext), as the Lab screen does; for every pre-5E.3 fixture the
// context gives exactly the fields it gave before (stated-cost or undecided inventory, straight-line equipment).
function form(doc: LabDocument, kind: TransactionKind, values: FormValues): Transaction {
  const ctx = formContext(runOf(doc).final.report, doc.settings.inventoryCostFlow);
  const r = toTransaction(kind, { ...kindSpec(kind).defaults, ...values }, nextTransactionId(doc), ctx);
  if (!r.ok) throw new Error(`form ${kind}: ${r.errors.map((e) => e.message).join('; ')}`);
  return r.tx;
}
/** Adds through the form layer and requires acceptance. */
function add(doc: LabDocument, kind: TransactionKind, values: FormValues = {}): LabDocument {
  const r = addTransaction(doc, form(doc, kind, values));
  if (!r.ok) throw new Error(`add ${kind}: ${r.errors.map((e) => `${e.code} ${e.message}`).join('; ')}`);
  return r.doc;
}

// ------------------------------------------------------------------
console.log('A  sample positions');
h.section('A  sample positions');
{
  const s = evaluate(SIMPLE_DOCUMENT);
  say('the simple company (spec §3) replays: cash 100,000 funded by shares, 15 checks hold (5E.2: was 12)',
    s.ok && bs(s.run.final.report, 'cash') === usd(100000) && bs(s.run.final.report, 'commonStockAndApic') === usd(100000) && allOk(s.run.final.report));
  say('the default document is the simple company with tax off at the illustrative 25%',
    DEFAULT_LAB_DOCUMENT === SIMPLE_DOCUMENT && SIMPLE_DOCUMENT.settings.incomeTax.enabled === false && SIMPLE_DOCUMENT.settings.incomeTax.rate === 0.25);
  const b = evaluate(SAMPLE_BUSINESS_DOCUMENT);
  const r = b.ok ? b.run.final.report : null;
  // Assets 40,000 + 6,000 + 12,000 + 3,000 + 50,000 − 10,000 = 101,000.
  say('sample business: total assets 101,000 (current 61,000, noncurrent 40,000)',
    !!r && r.balanceSheet.totalAssets === usd(101000) && r.balanceSheet.totalCurrentAssets === usd(61000) && r.balanceSheet.totalNoncurrentAssets === usd(40000));
  // Liabilities 5,000 + 6,000 + 24,000 + 2,000 = 37,000; equity 50,000 + 14,000 = 64,000.
  say('sample business: liabilities 37,000 + equity 64,000 = 101,000; 15 checks hold (5E.2: was 12)',
    !!r && r.balanceSheet.totalLiabilities === usd(37000) && r.balanceSheet.totalEquity === usd(64000) && r.balanceSheet.totalLiabilitiesAndEquity === usd(101000) && allOk(r));
  say('sample business has one record of each kind for linked transactions',
    !!r && r.subledgers.assets.length === 1 && r.subledgers.loans.length === 1 && r.subledgers.prepaids.length === 1 && r.subledgers.dividends.length === 1);
  say('sample business opening position passes the engine\'s validateOpening with no adjustment',
    validateOpening(SAMPLE_BUSINESS_DOCUMENT.opening).errors.length === 0 && openingImbalance(SAMPLE_BUSINESS_DOCUMENT.opening) === 0);
  say('every record choice list starts empty for the simple company',
    (['asset', 'loan', 'prepaid', 'dividend'] as const).every((t) => recordChoices(t, runOf(SIMPLE_DOCUMENT).final.report, SIMPLE_DOCUMENT).length === 0));
}

// ------------------------------------------------------------------
console.log('B  submission and rejection');
h.section('B  submission and rejection');
{
  const d0 = SIMPLE_DOCUMENT;
  const snapshot = json(d0);
  const tx = form(d0, 'issueEquity', { amount: 50000 });
  const r = addTransaction(d0, tx);
  say('an accepted transaction returns a new document with it appended', ok(r) && r.doc !== d0 && r.doc.transactions.length === 1 && r.doc.transactions[0] === tx);
  say('the previous document is not modified', json(d0) === snapshot && d0.transactions.length === 0);
  say('first id is t1, then t2', tx.id === 't1' && ok(r) && nextTransactionId(r.doc) === 't2');
  const fresh = ok(r) ? replay({ opening: r.doc.opening, settings: r.doc.settings, transactions: r.doc.transactions }) : null;
  say('the cached run after adding equals a fresh replay (deterministic)', ok(r) && !!fresh && fresh.ok && json(runOf(r.doc).final.report) === json(fresh.final.report));
  const d1 = ok(r) ? r.doc : d0;
  say('cash 150,000 and equity 150,000 after raising 50,000', bs(runOf(d1).final.report, 'cash') === usd(150000) && runOf(d1).final.report.balanceSheet.totalEquity === usd(150000));

  // Rejections leave the accepted state untouched.
  const before = json(d1);
  const beforeReport = json(runOf(d1).final.report);
  const bad = addTransaction(d1, form(d1, 'collectReceivable', { amount: 0.01 }));
  say('collecting 0.01 with nothing receivable is rejected (RECEIVABLE_OVERCOLLECTED)', !bad.ok && codes(bad).includes('RECEIVABLE_OVERCOLLECTED'));
  say('the rejection returns no document; the accepted document and its report are unchanged', !bad.ok && !('doc' in bad) && json(d1) === before && json(runOf(d1).final.report) === beforeReport);
  say('the refused candidate is reported (for explanation) but is a different object', !bad.ok && bad.candidate !== d1 && bad.candidate.transactions.length === 2 && bad.failedAt === 1);
  const oversell = addTransaction(d1, form(d1, 'sale', { price: 100, costOfGoods: 1, payment: 'cash' }));
  say('selling goods with no inventory is rejected (INVENTORY_OVERSOLD)', codes(oversell).includes('INVENTORY_OVERSOLD'));
  const overpay = addTransaction(d1, form(d1, 'paySupplier', { amount: 1 }));
  say('paying a supplier nothing is owed to is rejected (PAYABLE_OVERPAID)', codes(overpay).includes('PAYABLE_OVERPAID'));
  const taxOver = addTransaction(d1, form(d1, 'payIncomeTax', { amount: 1 }));
  say('paying tax with tax off is rejected (TAX_OVERPAID)', codes(taxOver).includes('TAX_OVERPAID'));
  const dup = addTransaction(d1, { ...form(d1, 'issueEquity', { amount: 1 }), id: 't1' });
  say('a repeated id is rejected (DUPLICATE_ID)', codes(dup).includes('DUPLICATE_ID'));
  const neg = addTransaction(d1, { id: 'x', kind: 'payOperatingExpense', amount: -100 });
  say('a negative amount reaching the engine is rejected (NEGATIVE_INPUT)', codes(neg).includes('NEGATIVE_INPUT'));
  const spend = addTransaction(d1, form(d1, 'payOperatingExpense', { amount: 200000 }));
  say('spending beyond cash is accepted with the negative-cash warning', ok(spend) && spend.warnings.some((w) => w.code === 'NEGATIVE_CASH') && bs(runOf(spend.doc).final.report, 'cash') === usd(-50000));
  const zero = addTransaction(d1, form(d1, 'payOperatingExpense', { amount: 0 }));
  say('a zero amount is accepted with no journal entry and a NO_ACCOUNTING_EFFECT note', ok(zero) && zero.warnings.some((w) => w.code === 'NO_ACCOUNTING_EFFECT') && runOf(zero.doc).history[1].entries.length === 0);
  say('every rejection above left the document unchanged', json(d1) === before);
  let full = SIMPLE_DOCUMENT;
  for (let i = 0; i < MAX_LAB_TRANSACTIONS; i++) full = { ...full, transactions: [...full.transactions, { id: `z${i}`, kind: 'issueEquity', amount: 1 } as Transaction] };
  say(`the Lab refuses a transaction beyond ${MAX_LAB_TRANSACTIONS} (LAB_FULL)`, codes(addTransaction(full, { id: 'more', kind: 'issueEquity', amount: 1 })).includes('LAB_FULL'));
}

// ------------------------------------------------------------------
console.log('C  linked records');
h.section('C  linked records');
{
  let d = add(SIMPLE_DOCUMENT, 'purchaseEquipment', { cost: 36000, salvage: 6000, usefulLifeYears: 5, payment: 'cash' }); // t1
  const r1 = runOf(d).final.report;
  const assets = recordChoices('asset', r1, d);
  say('buying equipment creates a selectable asset named after its transaction', assets.length === 1 && assets[0].id === 't1' && assets[0].label === 'Equipment bought in #1 ($36,000.00)');
  say('its detail shows the engine record: cost, accumulated depreciation, 60 months of life, 12 this year',
    /cost \$36,000\.00, accumulated depreciation \$0\.00, 60 months of life left, 12 months left this year/.test(assets[0].detail));
  say('choosing it suggests 12 months (the most this year)', json(suggestionsFor('depreciate', { assetId: 't1' }, r1)) === json({ months: 12 }));
  d = add(d, 'depreciate', { assetId: 't1', months: 7 }); // t2: 30,000 × 7/60 = 3,500
  const r2 = runOf(d).final.report;
  say('7 months of depreciation: 30,000 × 7 ÷ 60 = 3,500', bs(r2, 'accumulatedDepreciation') === usd(-3500) && r2.incomeStatement.netIncome === usd(-3500));
  say('suggestion after 7 months is the 5 left this year', json(suggestionsFor('depreciate', { assetId: 't1' }, r2)) === json({ months: 5 }));
  const over = addTransaction(d, form(d, 'depreciate', { assetId: 't1', months: 6 }));
  say('6 more months is rejected (DEPRECIATION_PERIOD_EXCEEDED) and nothing changes', codes(over).includes('DEPRECIATION_PERIOD_EXCEEDED'));
  const unknown = addTransaction(d, form(d, 'depreciate', { assetId: 'nope', months: 1 }));
  say('naming an asset that does not exist is rejected (UNKNOWN_RECORD)', codes(unknown).includes('UNKNOWN_RECORD'));

  d = add(d, 'purchaseEquipment', { cost: 20000, salvage: 0, usefulLifeYears: 4, payment: 'credit', loanClassification: 'noncurrent', loanRate: 0.06 }); // t3
  const r3 = runOf(d).final.report;
  const loans = recordChoices('loan', r3, d);
  say('a credit purchase creates an equipment loan, named apart from the asset', loans.length === 1 && loans[0].id === 't3' && loans[0].label === 'Equipment loan from #3');
  say('the noncash purchase appears as a noncash investing and financing item, not a cash flow',
    r3.cashFlow.noncash.items.length === 1 && r3.cashFlow.noncash.items[0].investing === usd(-20000) && r3.cashFlow.noncash.items[0].financing === usd(20000) && r3.cashFlow.investing.total === usd(-36000));
  say('choosing the loan suggests its outstanding principal as the interest-bearing principal (20,000)', json(suggestionsFor('accrueInterest', { loanId: 't3' }, r3)) === json({ principal: 20000 }));
  d = add(d, 'accrueInterest', { loanId: 't3', principal: 20000, months: 6, settlement: 'accrued' }); // 20,000 × 6% × 6/12 = 600
  const r4 = runOf(d).final.report;
  say('interest 20,000 × 6% × 6 ÷ 12 = 600 owed; the basis is disclosed', bs(r4, 'interestPayable') === usd(600) && json(r4.disclosures.interest.map((x) => [x.principal, x.annualRatePpm, x.months, x.amount])) === json([[usd(20000), 60000, 6, usd(600)]]));
  say('paying interest suggests the 600 owed', json(suggestionsFor('payInterest', { loanId: 't3' }, r4)) === json({ amount: 600 }));
  const payTooMuch = addTransaction(d, form(d, 'payInterest', { loanId: 't3', amount: 600.01 }));
  say('paying 600.01 of 600 owed is rejected (INTEREST_PAYMENT_EXCEEDS_ACCRUED)', codes(payTooMuch).includes('INTEREST_PAYMENT_EXCEEDS_ACCRUED'));
  d = add(d, 'payInterest', { loanId: 't3', amount: 250 });
  const r5 = runOf(d).final.report;
  say('a partial payment of 250: interest payable 350, operating cash −250 (interest paid)', bs(r5, 'interestPayable') === usd(350) && r5.cashFlow.operatingDirect.lines.find((l) => l.key === 'interestPaid')?.amount === usd(-250));
  say('repaying the noncurrent portion suggests 20,000', json(suggestionsFor('repayDebt', { loanId: 't3', portion: 'noncurrent' }, r5)) === json({ amount: 20000 }));
  d = add(d, 'reclassifyDebt', { loanId: 't3', amount: 5000 });
  d = add(d, 'repayDebt', { loanId: 't3', portion: 'current', amount: 5000 });
  const r6 = runOf(d).final.report;
  say('reclassify 5,000 then repay it: current notes 0, noncurrent 15,000, financing −5,000', bs(r6, 'notesPayableCurrent') === 0 && bs(r6, 'notesPayableNoncurrent') === usd(15000) && r6.cashFlow.financing.total === usd(-5000));

  d = add(d, 'prepayExpense', { amount: 12000, coverageMonths: 12 }); // t8
  const p = recordChoices('prepaid', runOf(d).final.report, d);
  say('a prepayment is selectable with its 12 months', p.length === 1 && p[0].label === 'Prepayment in #8 ($12,000.00, 12 months)' && /12 of 12 months left/.test(p[0].detail));
  d = add(d, 'recognizePrepaid', { prepaidId: 't8', months: 3 });
  say('3 months recognised: 3,000 expense, 9,000 left; suggestion is the 9 months left', bs(runOf(d).final.report, 'prepaidExpenses') === usd(9000) && json(suggestionsFor('recognizePrepaid', { prepaidId: 't8' }, runOf(d).final.report)) === json({ months: 9 }));
  say('recognising 10 more months is rejected (PREPAID_RECOGNITION_EXCEEDS_REMAINING)', codes(addTransaction(d, form(d, 'recognizePrepaid', { prepaidId: 't8', months: 10 }))).includes('PREPAID_RECOGNITION_EXCEEDS_REMAINING'));

  d = add(d, 'dividend', { amount: 8000, settlement: 'declared' }); // t10
  let dv = recordChoices('dividend', runOf(d).final.report, d);
  say('a declared dividend is selectable with 8,000 unpaid', dv.length === 1 && dv[0].label === 'Dividend declared in #10 ($8,000.00)' && dv[0].detail === 'unpaid $8,000.00');
  d = add(d, 'payDividend', { declarationId: 't10', amount: 8000 });
  dv = recordChoices('dividend', runOf(d).final.report, d);
  say('once fully paid it is no longer offered for payment', dv.length === 0);
  say('all 15 checks (5E.2: was 12) held after every step of this sequence', runOf(d).history.every((x) => allOk(x.state.report)));
  const labels = recordLabels(d);
  say('record labels cover every record created', ['t1', 't3', 't8', 't10'].every((id) => labels.has(id)));
  const sample = runOf(SAMPLE_BUSINESS_DOCUMENT).final.report;
  say('opening records are offered by name', recordChoices('loan', sample, SAMPLE_BUSINESS_DOCUMENT)[0].label === 'Bank loan (opening)' && recordChoices('dividend', sample, SAMPLE_BUSINESS_DOCUMENT)[0].detail === 'unpaid $2,000.00');
}

// ------------------------------------------------------------------
console.log('D  edit, delete and reorder by replay');
h.section('D  edit, delete and reorder');
{
  let d = add(SIMPLE_DOCUMENT, 'purchaseEquipment', { cost: 12000, salvage: 0, usefulLifeYears: 1, payment: 'cash' }); // t1
  d = add(d, 'depreciate', { assetId: 't1', months: 6 }); // 6,000
  d = add(d, 'purchaseInventory', { cost: 5000, payment: 'account' }); // t3
  d = add(d, 'sale', { price: 9000, costOfGoods: 4000, payment: 'credit' }); // t4
  const base = d;
  const baseJson = json(base);

  const edited = replaceTransaction(d, 0, form(d, 'purchaseEquipment', { cost: 24000, salvage: 0, usefulLifeYears: 1, payment: 'cash' }));
  say('editing the purchase cost replays the later depreciation: 24,000 × 6 ÷ 12 = 12,000', ok(edited) && bs(runOf(edited.doc).final.report, 'accumulatedDepreciation') === usd(-12000));
  say('an edit keeps the original id so the depreciation still names it', ok(edited) && edited.doc.transactions[0].id === 't1');
  const badEdit = replaceTransaction(d, 0, form(d, 'purchaseEquipment', { cost: 100, salvage: 200, usefulLifeYears: 1, payment: 'cash' }));
  say('an edit making salvage exceed cost is refused at that transaction (SALVAGE_EXCEEDS_COST)', !badEdit.ok && badEdit.failedAt === 0 && codes(badEdit).includes('SALVAGE_EXCEEDS_COST'));
  const breaks = replaceTransaction(d, 2, form(d, 'purchaseInventory', { cost: 3000, payment: 'account' }));
  say('reducing inventory bought below a later sale\'s cost is refused at the later sale', !breaks.ok && breaks.failedAt === 3 && codes(breaks).includes('INVENTORY_OVERSOLD'));
  const msg = !breaks.ok ? refusalMessages(breaks, 2) : [];
  say('the refusal names the later transaction it would break, with the engine figure', msg.length === 1 && msg[0].startsWith('#4 (Sell goods: price $9,000.00, cost $4,000.00, on credit) would no longer be accepted') && msg[0].includes('$3,000.00'));

  const del = removeTransaction(d, 0);
  say('deleting the purchase is refused because the depreciation names it (UNKNOWN_RECORD at #2)', !del.ok && del.failedAt === 0 && codes(del).includes('UNKNOWN_RECORD'));
  say('the deletion refusal is explained as #1 of the candidate no longer being accepted', !del.ok && refusalMessages(del, null)[0].startsWith('#1 (Record depreciation: 6 months on t1)'));
  const delOk = removeTransaction(d, 1);
  say('deleting the depreciation is accepted: net income rises by 6,000', ok(delOk) && runOf(delOk.doc).final.report.incomeStatement.netIncome === runOf(d).final.report.incomeStatement.netIncome + usd(6000));
  const mv = moveTransaction(d, 3, 2);
  say('moving the sale before the inventory purchase is refused (INVENTORY_OVERSOLD)', !mv.ok && codes(mv).includes('INVENTORY_OVERSOLD'));
  const mvOk = moveTransaction(d, 2, 0);
  say('moving the inventory purchase first is accepted and the final statements are unchanged', ok(mvOk) && json(runOf(mvOk.doc).final.report.balanceSheet) === json(runOf(d).final.report.balanceSheet));
  say('out-of-range indices are refused', !replaceTransaction(d, 9, form(d, 'issueEquity', { amount: 1 })).ok && !removeTransaction(d, -1).ok && !moveTransaction(d, 0, 4).ok);
  say('none of these actions changed the original document', json(base) === baseJson);
}

// ------------------------------------------------------------------
console.log('E  undo, redo and reset');
h.section('E  undo, redo and reset');
{
  let s: LabSession = sessionOf(SIMPLE_DOCUMENT);
  const docs: LabDocument[] = [s.doc];
  for (const amount of [1000, 2000, 3000]) {
    const r = addTransaction(s.doc, form(s.doc, 'issueEquity', { amount }));
    if (ok(r)) { s = commit(s, r.doc); docs.push(r.doc); }
  }
  say('three commits: three undo steps, no redo', s.past.length === 3 && s.future.length === 0 && s.doc === docs[3]);
  const u1 = undo(s);
  say('undo restores exactly the previous document object', u1.doc === docs[2] && u1.future[0] === docs[3]);
  const u3 = undo(undo(u1));
  say('three undos return to the opening document; a fourth does nothing', u3.doc === docs[0] && undo(u3) === u3);
  const r1 = redo(u3);
  say('redo moves forward again', r1.doc === docs[1] && r1.future.length === 2);
  say('a restored document replays to the same report it had', json(runOf(r1.doc).final.report) === json(replay({ transactions: docs[1].transactions, opening: docs[1].opening, settings: docs[1].settings }).ok && runOf(docs[1]).final.report));
  const branch = addTransaction(r1.doc, form(r1.doc, 'issueEquity', { amount: 9 }));
  const s2 = ok(branch) ? commit(r1, branch.doc) : r1;
  say('a new action after undo clears redo', s2.future.length === 0 && s2.past.length === 2 && redo(s2) === s2);
  say('committing the same document is a no-op', commit(s2, s2.doc) === s2);
  let long = sessionOf(SIMPLE_DOCUMENT);
  for (let i = 0; i < MAX_UNDO + 10; i++) long = commit(long, { ...long.doc, transactions: [...long.doc.transactions, { id: `e${i}`, kind: 'issueEquity', amount: 1 } as Transaction] });
  say(`undo history is capped at ${MAX_UNDO} steps`, long.past.length === MAX_UNDO);
  const reset = resetTransactions(docs[3]);
  say('reset clears the transactions and keeps the opening position and settings', reset.transactions.length === 0 && reset.opening === docs[3].opening && reset.settings === docs[3].settings && json(runOf(reset).final.report) === json(runOf(SIMPLE_DOCUMENT).final.report));
  const sr = commit(s, reset);
  say('reset is undoable: undo brings the three transactions back', undo(sr).doc === docs[3] && undo(sr).doc.transactions.length === 3);
}

// ------------------------------------------------------------------
console.log('F  settings and the opening position');
h.section('F  settings and opening');
{
  let d = add(SIMPLE_DOCUMENT, 'purchaseInventory', { cost: 10000, payment: 'cash' });
  d = add(d, 'sale', { price: 30000, costOfGoods: 10000, payment: 'cash' }); // pre-tax 20,000
  const on = changeSettings(d, { incomeTax: { enabled: true, rate: 0.25 } });
  say('turning tax on replays: tax 25% × 20,000 = 5,000 owed, net income 15,000', ok(on) && runOf(on.doc).final.report.incomeStatement.totalIncomeTax === usd(5000) && bs(runOf(on.doc).final.report, 'incomeTaxPayable') === usd(5000) && runOf(on.doc).final.report.incomeStatement.netIncome === usd(15000));
  const paid = ok(on) ? add(on.doc, 'payIncomeTax', { amount: 3000 }) : d;
  const off = changeSettings(paid, { incomeTax: { enabled: false, rate: 0.25 } });
  say('turning tax off after a tax payment is refused at the payment (TAX_OVERPAID)', !off.ok && off.failedAt === 2 && codes(off).includes('TAX_OVERPAID'));
  say('the refusal names the payment', !off.ok && refusalMessages(off, null)[0].startsWith('#3 (Pay income tax: $3,000.00) would no longer be accepted'));
  const lower = changeSettings(paid, { incomeTax: { enabled: true, rate: 0.1 } });
  // At 10%, tax on 20,000 is 2,000, below the 3,000 already paid when the payment is replayed.
  say('lowering the rate to 10% is refused at the 3,000 payment: tax is only 2,000 then (TAX_OVERPAID)', !lower.ok && lower.failedAt === 2 && codes(lower).includes('TAX_OVERPAID'));
  // C2: a later transaction lowers tax below what was paid. Pay all 5,000, then spend 8,000:
  // pre-tax 20,000 − 8,000 = 12,000, tax 25% = 3,000, paid 5,000 → receivable 2,000, payable 0.
  const c2 = ok(on) ? add(add(on.doc, 'payIncomeTax', { amount: 5000 }), 'payOperatingExpense', { amount: 8000 }) : d;
  const rc2 = runOf(c2).final.report;
  say('C2: paying 5,000 then a loss-making 8,000 expense leaves tax 3,000 and a 2,000 receivable, payable 0',
    rc2.incomeStatement.totalIncomeTax === usd(3000) && bs(rc2, 'incomeTaxReceivable') === usd(2000) && bs(rc2, 'incomeTaxPayable') === 0 && allOk(rc2));
  const r2run = runOf(c2);
  const c2step = changes(stateAt(r2run, 3).report, stateAt(r2run, 4).report);
  say('C2: the receivable appears as a tax accrual with no refund: cash moves only by the 8,000 expense',
    c2step['bs:cash'] === usd(-8000) && c2step['bs:incomeTaxReceivable'] === usd(2000) && c2step['cf-dir:incomeTaxesPaid'] === 0);
  const badRate = changeSettings(d, { incomeTax: { enabled: true, rate: 1.5 } });
  say('a rate above 100% is refused by the engine (INVALID_TAX_RATE)', codes(badRate).includes('INVALID_TAX_RATE'));

  // Opening draft round trip.
  const draft = draftFromOpening(SAMPLE_BUSINESS_DOCUMENT.name, SAMPLE_BUSINESS_DOCUMENT.opening);
  const back = openingFromDraft(draft);
  say('the sample opening survives draft and back: every balance and record identical',
    back.ok && Object.entries(SAMPLE_BUSINESS_DOCUMENT.opening.balances).every(([k, v]) => (back.opening.balances as Record<string, number>)[k] === v)
    && Object.entries(back.opening.balances).every(([k, v]) => v === 0 || (SAMPLE_BUSINESS_DOCUMENT.opening.balances as Record<string, number>)[k] === v)
    && json(back.opening.loans) === json(SAMPLE_BUSINESS_DOCUMENT.opening.loans) && json(back.opening.assets) === json(SAMPLE_BUSINESS_DOCUMENT.opening.assets)
    && json(back.opening.prepaids) === json(SAMPLE_BUSINESS_DOCUMENT.opening.prepaids) && json(back.opening.dividends) === json(SAMPLE_BUSINESS_DOCUMENT.opening.dividends));
  const more = openingFromDraft({ ...draft, assets: [...draft.assets, { id: 'Van', cost: 20000, accumulatedDepreciation: 0, salvage: 2000, remainingLifeMonths: 60 }] });
  say('adding equipment in the draft sets PP&E from the records (70,000), never typed', more.ok && more.opening.balances.propertyPlantEquipment === usd(70000));
  const unbalanced = more.ok ? validateOpening(more.opening) : null;
  say('the engine reports the 20,000 gap (OPENING_UNBALANCED); nothing balances it automatically', !!unbalanced && unbalanced.errors.some((e) => e.code === 'OPENING_UNBALANCED') && more.ok && openingImbalance(more.opening) === usd(20000));
  const fixed = more.ok ? withBalancingEquity(more.opening, 'commonStockAndApic', 'Owner contributed the van') : null;
  say('an explicit adjustment (paid-in capital +20,000, with its reason) balances it', !!fixed && validateOpening(fixed).errors.length === 0 && fixed.equityAdjustments?.[0].amount === usd(20000) && fixed.equityAdjustments?.[0].reason === 'Owner contributed the van');
  const missing = openingFromDraft({ ...draft, balances: { ...draft.balances, cash: null } });
  say('a blank figure is reported, not taken as zero', !missing.ok && missing.errors.some((e) => e.startsWith('cash')));

  const s2 = add(SAMPLE_BUSINESS_DOCUMENT, 'depreciate', { assetId: 'Workshop tools', months: 12 });
  const noTools = openingFromDraft({ ...draftFromOpening(s2.name, s2.opening), assets: [] });
  const fixedNoTools = noTools.ok ? withBalancingEquity(noTools.opening, 'retainedEarnings', 'Tools sold last year') : null;
  const changed = fixedNoTools ? changeOpening(s2, fixedNoTools) : null;
  say('removing the opening equipment is refused while a depreciation names it', !!changed && !changed.ok && codes(changed).includes('UNKNOWN_RECORD'));
  const cleared = fixedNoTools ? changeOpening({ ...s2, transactions: [] }, fixedNoTools, 'Bikes without tools') : null;
  say('applied with the transactions cleared it is accepted, renamed, with the adjustment disclosed', !!cleared && ok(cleared) && cleared.doc.name === 'Bikes without tools' && runOf(cleared.doc).final.report.retainedEarnings.openingAdjustments === usd(-40000));
}

// Phase 5E.2: a document that uses every Tier 1 kind, built through the form layer on the taxed sample business.
let TIER1: LabDocument = withTax(SAMPLE_BUSINESS_DOCUMENT);
{
  TIER1 = add(TIER1, 'accrueExpense', { nature: 'wages', amount: 8000 });
  TIER1 = add(TIER1, 'payAccrued', { nature: 'wages', amount: 5000 });
  TIER1 = add(TIER1, 'payWages', { amount: 3000 });
  TIER1 = add(TIER1, 'receiveAdvance', { amount: 12000, coverageMonths: 12 });
  TIER1 = add(TIER1, 'recognizeDeferred', { contractId: 't4', months: 3 });
  TIER1 = add(TIER1, 'receiveDeposit', { amount: 5000 });
  TIER1 = add(TIER1, 'applyDeposit', { depositId: 't6', amount: 3000, costOfGoods: 1800 });
  TIER1 = add(TIER1, 'refundDeposit', { depositId: 't6', amount: 2000 });
  TIER1 = add(TIER1, 'sale', { price: 20000, costOfGoods: 8000, payment: 'credit' });
  TIER1 = add(TIER1, 'estimateCreditLosses', { expectedLossRate: 0.05 });
  TIER1 = add(TIER1, 'writeOffReceivable', { amount: 1000 });
  TIER1 = add(TIER1, 'recoverReceivable', { amount: 400 });
  TIER1 = add(TIER1, 'collectReceivable', { amount: 24800, allowanceRelease: 500 });
  TIER1 = add(TIER1, 'disposeAsset', { assetId: 'Workshop tools', proceeds: 37000 });
  TIER1 = add(TIER1, 'repurchaseShares', { amount: 10000 });
  TIER1 = add(TIER1, 'reissueTreasuryShares', { cost: 6000, proceeds: 7000 });
  TIER1 = add(TIER1, 'reissueTreasuryShares', { cost: 4000, proceeds: 2500 });
}

// Phase 5E.3: a document that uses every Tier 2 kind and every new optional field, built through the form layer
// on the taxed simple company (no opening inventory, so it may track inventory by units).
let TIER2: LabDocument = withTax(SIMPLE_DOCUMENT);
{
  TIER2 = add(TIER2, 'purchaseInventory', { cost: 1000, units: 100, payment: 'cash' });                   // t1
  TIER2 = add(TIER2, 'purchaseInventory', { cost: 1200, units: 100, payment: 'account' });                // t2
  TIER2 = add(TIER2, 'sale', { price: 3000, units: 150, payment: 'credit' });                             // t3
  TIER2 = add(TIER2, 'returnSale', { saleId: 't3', units: 10, refund: 0 });                               // t4
  TIER2 = add(TIER2, 'collectReceivable', { amount: 2000, discount: 40 });                                // t5
  TIER2 = add(TIER2, 'sale', { price: 600, units: 20, payment: 'cash' });                                 // t6
  TIER2 = add(TIER2, 'returnSale', { saleId: 't6', units: 5, refund: 150 });                              // t7
  TIER2 = add(TIER2, 'writeDownInventory', { netRealizableValuePerUnit: 5 });                             // t8
  TIER2 = add(TIER2, 'purchaseEquipment', { cost: 36000, salvage: 6000, usefulLifeYears: 5, method: 'decliningBalance', payment: 'cash' }); // t9
  TIER2 = add(TIER2, 'depreciate', { assetId: 't9', months: 12 });                                        // t10
  TIER2 = add(TIER2, 'purchaseEquipment', { cost: 10000, salvage: 1000, usefulLifeYears: 3, method: 'unitsOfProduction', totalUnits: 30000, payment: 'cash' }); // t11
  TIER2 = add(TIER2, 'depreciate', { assetId: 't11', months: 12, units: 6000 });                          // t12
  TIER2 = add(TIER2, 'changeEstimate', { assetId: 't11', remainingUnits: 20000, salvage: 500 });          // t13
  TIER2 = add(TIER2, 'testImpairment', { assetId: 't9', undiscountedCashFlows: 40000, fairValue: 20000 }); // t14: recoverable
  TIER2 = add(TIER2, 'testImpairment', { assetId: 't9', undiscountedCashFlows: 15000, fairValue: 12000 }); // t15: loss 9,600
  TIER2 = add(TIER2, 'purchaseLand', { cost: 20000, payment: 'credit', loanClassification: 'noncurrent', loanRate: 0.06 }); // t16
  TIER2 = add(TIER2, 'purchaseIntangible', { cost: 12000, usefulLifeYears: 4 });                         // t17
  TIER2 = add(TIER2, 'amortize', { intangibleId: 't17', months: 6 });                                    // t18
  TIER2 = add(TIER2, 'changeEstimate', { assetId: 't17', remainingLifeMonths: 24 });                     // t19
}

// ------------------------------------------------------------------
console.log('G  persistence');
h.section('G  persistence');
// A document that uses every kind, including a credit purchase and a manual entry.
let RICH: LabDocument = withTax(SAMPLE_BUSINESS_DOCUMENT);
{
  RICH = add(RICH, 'issueEquity', { amount: 10000 });
  RICH = add(RICH, 'borrow', { amount: 20000, classification: 'current', annualRate: 0.05 });
  RICH = add(RICH, 'purchaseEquipment', { cost: 9000, salvage: 1000, usefulLifeYears: 2, payment: 'credit', loanClassification: 'noncurrent', loanRate: 0.07 });
  RICH = add(RICH, 'depreciate', { assetId: 't3', months: 6 });
  RICH = add(RICH, 'purchaseInventory', { cost: 8000, payment: 'account' });
  RICH = add(RICH, 'sale', { price: 20000, costOfGoods: 12000, payment: 'credit' });
  RICH = add(RICH, 'collectReceivable', { amount: 15000 });
  RICH = add(RICH, 'paySupplier', { amount: 9000 });
  RICH = add(RICH, 'payOperatingExpense', { amount: 1500 });
  RICH = add(RICH, 'prepayExpense', { amount: 2400, coverageMonths: 6 });
  RICH = add(RICH, 'recognizePrepaid', { prepaidId: 't10', months: 2 });
  RICH = add(RICH, 'accrueInterest', { loanId: 't2', principal: 20000, months: 3, settlement: 'paid' });
  RICH = add(RICH, 'accrueInterest', { loanId: 'Bank loan', principal: 30000, months: 6, settlement: 'accrued' });
  RICH = add(RICH, 'payInterest', { loanId: 'Bank loan', amount: 500 });
  RICH = add(RICH, 'reclassifyDebt', { loanId: 'Bank loan', amount: 4000 });
  RICH = add(RICH, 'repayDebt', { loanId: 'Bank loan', portion: 'current', amount: 3000 });
  RICH = add(RICH, 'dividend', { amount: 1000, settlement: 'declared' });
  RICH = add(RICH, 'payDividend', { declarationId: 'Last year’s dividend', amount: 2000 });
  RICH = add(RICH, 'payIncomeTax', { amount: 100 });
  const raw = manualToTransaction(nextTransactionId(RICH), 'Write down damaged stock', [
    { account: 'costOfGoodsSold', side: 'debit', amount: 300, cashFlow: '' },
    { account: 'inventory', side: 'credit', amount: 300, cashFlow: '' },
  ]);
  const rr = raw.ok ? addTransaction(RICH, raw.tx) : null;
  if (rr && ok(rr)) RICH = rr.doc;
  const kindsUsed = new Set(RICH.transactions.map((t) => t.kind));
  // Phase 5E.2 regression: every step of this fixture, the sample business and each experiment's start, projected onto
  // the pre-5E.2 report and hashed; the constant was computed by this code on the Phase 5D engine (commit 601ce63).
  {
    const hh = createHash('sha256');
    for (const x of runOf(RICH).history) hh.update(json(legacyProjection(x.state.report)));
    // 5E.2: the five Phase 5D experiments only (the two 5E.2 experiments are not part of the pinned v1 corpus).
    const v1Experiments = EXPERIMENTS.filter((e) => ['cashPoor', 'depreciation', 'borrowing', 'prepaid', 'dividends'].includes(e.id));
    for (const d of [SIMPLE_DOCUMENT, SAMPLE_BUSINESS_DOCUMENT, ...v1Experiments.map((e) => e.start)]) hh.update(json(legacyProjection(runOf(d).final.report)));
    const digest = hh.digest('hex');
    console.log(`    legacy fingerprint: ${digest}`);
    say('regression: the v1 corpus (fixture steps, sample business, experiment starts) reports byte-identically to the Phase 5D engine', digest === LAB_LEGACY_DIGEST);
  }
  // 5E.2: was TRANSACTION_KINDS (19 kinds then); the 14 Tier 1 kinds are covered by the TIER1 fixture below.
  say('the persistence fixture uses all 19 version 1 transaction kinds', V1_TRANSACTION_KINDS.every((k) => kindsUsed.has(k)) && RICH.transactions.length === 20);
  // 5E.3: was TRANSACTION_KINDS (33 kinds then) and TRANSACTION_KINDS.length === 33; the 7 Tier 2 kinds are covered by TIER2.
  say('the Tier 1 fixture uses all 14 Tier 1 kinds, and the two fixtures cover all 33 schema 2 kinds', V2_TRANSACTION_KINDS.every((k) => kindsUsed.has(k) || TIER1.transactions.some((t) => t.kind === k)) && V2_TRANSACTION_KINDS.length === 33);
  say('the Tier 2 fixture uses all 7 Tier 2 kinds, so the three fixtures cover all 40', TRANSACTION_KINDS.length === 40 && TRANSACTION_KINDS.every((k) => kindsUsed.has(k) || [...TIER1.transactions, ...TIER2.transactions].some((t) => t.kind === k)));
  const round3 = reviveLabDocument(JSON.parse(JSON.stringify(TIER2)));
  say('the Tier 2 document survives JSON and strict revival exactly, and replays to the identical report', !!round3 && json(round3) === json(TIER2) && json(runOf(round3).final.report) === json(runOf(TIER2).final.report));
  say('schema 1 and schema 2 readers refuse the Tier 2 document rather than misreading it', reviveLabDocument(JSON.parse(JSON.stringify(TIER2)), 1) === null && reviveLabDocument(JSON.parse(JSON.stringify(TIER2)), 2) === null);
  say('a schema 2 reader still accepts the Tier 1 document unchanged', json(reviveLabDocument(JSON.parse(JSON.stringify(TIER1)), 2)) === json(TIER1));
  const round1 = reviveLabDocument(JSON.parse(JSON.stringify(TIER1)));
  say('the Tier 1 document survives JSON and strict revival exactly, and replays to the identical report', !!round1 && json(round1) === json(TIER1) && json(runOf(round1).final.report) === json(runOf(TIER1).final.report));
  say('a version 1 reader refuses the Tier 1 document rather than misreading it', reviveLabDocument(JSON.parse(JSON.stringify(TIER1)), 1) === null);

  const round = reviveLabDocument(JSON.parse(JSON.stringify(RICH)));
  say('a full document survives JSON and strict revival exactly', !!round && json(round) === json(RICH));
  say('the revived document replays to the identical report', !!round && json(runOf(round).final.report) === json(runOf(RICH).final.report));

  const mutate = (f: (x: any) => void) => { const x = JSON.parse(JSON.stringify(RICH)); f(x); return reviveLabDocument(x); }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const extra = mutate((x) => { x.transactions[0].hack = 'x'; x.evil = 1; x.opening.assets[0].note = 'y'; });
  say('unknown fields are dropped, not carried', !!extra && !('hack' in extra.transactions[0]) && !('evil' in extra) && !('note' in (extra.opening.assets ?? [])[0]));
  const cases: [string, (x: any) => void][] = [ // eslint-disable-line @typescript-eslint/no-explicit-any
    ['an amount stored as a string', (x) => { x.transactions[0].amount = '10000'; }],
    ['a fractional cent amount', (x) => { x.transactions[0].amount = 1000000.5; }],
    ['NaN (stored as null)', (x) => { x.transactions[0].amount = null; }],
    ['an unknown transaction kind', (x) => { x.transactions[0].kind = 'mint'; }],
    ['a missing id', (x) => { delete x.transactions[1].id; }],
    ['a repeated id', (x) => { x.transactions[1].id = x.transactions[0].id; }],
    ['a bad choice value', (x) => { x.transactions[1].classification = 'someday'; }],
    ['a credit purchase without loan terms', (x) => { delete x.transactions[2].loan; }],
    ['a journal line on an unknown account', (x) => { x.transactions[19].lines[0].account = 'goodwill'; }],
    ['a journal with too many lines', (x) => { x.transactions[19].lines = Array(13).fill(x.transactions[19].lines[0]); }],
    ['a sequence that no longer replays (collect more than owed)', (x) => { x.transactions[6].amount = 99999999; }],
    ['a linked record that does not exist', (x) => { x.transactions[3].assetId = 'ghost'; }],
    ['an unbalanced opening position', (x) => { x.opening.balances.cash += 1; }],
    ['an opening balance on an income account', (x) => { x.opening.balances.revenue = 100; }],
    ['opening records that do not match the balances', (x) => { x.opening.assets[0].cost += 100; }],
    ['settings with a string rate', (x) => { x.settings.incomeTax.rate = '25%'; }],
    ['settings without the tax switch', (x) => { delete x.settings.incomeTax.enabled; }],
    ['transactions that are not a list', (x) => { x.transactions = { 0: x.transactions[0] }; }],
    ['too many transactions', (x) => { x.transactions = Array(MAX_LAB_TRANSACTIONS + 1).fill(x.transactions[0]); }],
    ['no opening position', (x) => { delete x.opening; }],
  ];
  for (const [name, f] of cases) say(`rejected: ${name}`, mutate(f) === null);
  say('non-objects are rejected without throwing', [null, undefined, 42, 'doc', [], true].every((v) => reviveLabDocument(v) === null));
  const proto = reviveLabDocument(JSON.parse('{"__proto__":{"polluted":1},"name":"x","opening":{"balances":{"cash":100,"commonStockAndApic":100}},"settings":{"incomeTax":{"enabled":false,"rate":0.25}},"transactions":[]}'));
  say('a __proto__ key does not pollute objects', !!proto && ({} as Record<string, unknown>).polluted === undefined);
  say('a long name is cut to 40 characters; a blank one gets a default', mutate((x) => { x.name = 'n'.repeat(80); })?.name.length === 40 && mutate((x) => { x.name = '  '; })?.name === 'Untitled business');

  // Fuzz: random single-field corruptions of the rich document. Every
  // result is null or a document that replays with every transaction accepted.
  const rnd = mulberry32(5150);
  const paths: (string | number)[][] = [];
  const walk = (v: unknown, p: (string | number)[]) => {
    if (v && typeof v === 'object') for (const [k, c] of Object.entries(v)) walk(c, [...p, Array.isArray(v) ? Number(k) : k]);
    else paths.push(p);
  };
  walk(JSON.parse(JSON.stringify(RICH)), []);
  const junk = [null, -1, 0, 1, 1.5, 1e300, '', 'x', true, [], {}, 'cash', 'debit', 'paid'];
  let survived = 0, refused = 0, threw = 0, invalidAccepted = 0;
  for (let i = 0; i < 600; i++) {
    const x = JSON.parse(JSON.stringify(RICH));
    const p = paths[Math.floor(rnd() * paths.length)];
    let o = x; for (const k of p.slice(0, -1)) o = o[k];
    o[p[p.length - 1]] = junk[Math.floor(rnd() * junk.length)];
    try {
      const d = reviveLabDocument(x);
      if (d === null) refused++;
      else { survived++; const e = evaluate(d); if (!e.ok || !allOk(e.run.final.report)) invalidAccepted++; }
    } catch { threw++; }
  }
  say(`600 seeded single-field corruptions: none throw (${refused} refused, ${survived} still valid)`, threw === 0 && refused > 300);
  say('every corrupted payload that was kept replays with all transactions accepted and all checks holding', invalidAccepted === 0);

  // The real storage path: versioned envelope through persist.ts.
  say('the Lab has its own storage keys, cleared with everything else', STORAGE_KEYS.accountingLab === 'spire:accounting.lab' && STORAGE_KEYS.accountingScenarios === 'spire:accounting.scenarios');
  savePersisted(STORAGE_KEYS.accountingLab, RICH);
  const loaded = loadPersisted<LabDocument>(STORAGE_KEYS.accountingLab, DEFAULT_LAB_DOCUMENT, (r) => reviveLabDocument(r));
  say('saved and loaded through localStorage, the document comes back identical', json(loaded) === json(RICH));
  fakeStorage.setItem(STORAGE_KEYS.accountingLab, '{"version":1,"data":{"name":"x"');
  say('corrupt JSON in storage falls back to the default document', loadPersisted(STORAGE_KEYS.accountingLab, DEFAULT_LAB_DOCUMENT, (r) => reviveLabDocument(r)) === DEFAULT_LAB_DOCUMENT);
  fakeStorage.setItem(STORAGE_KEYS.accountingLab, JSON.stringify({ version: 1, data: { ...JSON.parse(JSON.stringify(RICH)), transactions: [{ id: 'a', kind: 'collectReceivable', amount: 99999999 }] } }));
  say('a stored document whose transactions no longer replay falls back to the default', loadPersisted(STORAGE_KEYS.accountingLab, DEFAULT_LAB_DOCUMENT, (r) => reviveLabDocument(r)) === DEFAULT_LAB_DOCUMENT);
  fakeStorage.setItem(STORAGE_KEYS.accountingLab, JSON.stringify({ version: 999, data: RICH }));
  say('a payload from another schema version is discarded and removed', loadPersisted(STORAGE_KEYS.accountingLab, DEFAULT_LAB_DOCUMENT, (r) => reviveLabDocument(r)) === DEFAULT_LAB_DOCUMENT && fakeStorage.getItem(STORAGE_KEYS.accountingLab) === null);
  savePersisted(STORAGE_KEYS.accountingLab, RICH);
  savePersisted(STORAGE_KEYS.accountingScenarios, []);
  clearAllPersisted();
  say('clearing all data removes the Lab document and scenarios', fakeStorage.getItem(STORAGE_KEYS.accountingLab) === null && fakeStorage.getItem(STORAGE_KEYS.accountingScenarios) === null);
}

// ------------------------------------------------------------------
console.log('H  saved scenarios');
h.section('H  saved scenarios');
{
  let list: LabScenario[] = [];
  list = saveScenario(list, 'Year one', RICH, 1000, 'a');
  list = saveScenario(list, 'Simple', SIMPLE_DOCUMENT, 2000, 'b');
  say('saving adds newest first, in the common envelope (module, schema version, saved time, state)',
    list.length === 2 && list[0].name === 'Simple' && list[1].module === 'accountingLab' && list[1].schemaVersion === LAB_SCHEMA_VERSION && list[1].savedAt === 1000 && list[1].state === RICH);
  list = saveScenario(list, '  year ONE ', SIMPLE_DOCUMENT, 3000, 'c');
  say('saving under an existing name (any case) updates it instead of duplicating', list.length === 2 && list.find((s) => s.id === 'a')?.state === SIMPLE_DOCUMENT && list.find((s) => s.id === 'a')?.savedAt === 3000);
  say('a blank name saves nothing', saveScenario(list, '   ', RICH, 1, 'z') === list);
  const renamed = renameScenario(list, 'a', 'Plan A');
  say('rename changes only the name', renamed.find((s) => s.id === 'a')?.name === 'Plan A' && renamed.length === 2);
  say('renaming to another scenario\'s name is refused', renameScenario(renamed, 'a', 'simple') === renamed);
  say('delete removes it', deleteScenario(renamed, 'a').length === 1 && deleteScenario(renamed, 'a')[0].id === 'b');
  let many: LabScenario[] = [];
  for (let i = 0; i < MAX_LAB_SCENARIOS + 5; i++) many = saveScenario(many, `S${i}`, SIMPLE_DOCUMENT, i, `id${i}`);
  say(`the list is capped at ${MAX_LAB_SCENARIOS}, dropping the oldest`, many.length === MAX_LAB_SCENARIOS && many[0].name === `S${MAX_LAB_SCENARIOS + 4}`);

  const good: LabScenario = { id: 'g', name: 'Good', module: 'accountingLab', schemaVersion: LAB_SCHEMA_VERSION, savedAt: 5, state: RICH };
  const l1 = loadScenario(JSON.parse(JSON.stringify(good)));
  say('loading validates the stored state and returns the same document', l1.ok && json(l1.doc) === json(RICH));
  const tampered = JSON.parse(JSON.stringify(good)); tampered.state.transactions[6].amount = 99999999;
  const l2 = loadScenario(tampered);
  say('a tampered scenario is refused with a message, not reconstructed', !l2.ok && l2.message.includes('no longer replays'));
  const l3 = loadScenario({ ...good, schemaVersion: 99 });
  say('a scenario from another schema version is refused', !l3.ok && l3.message.includes('incompatible'));
  const revived = reviveScenarios([good, tampered, { ...good, id: 'x', module: 'vantage' }, { ...good, id: 'y', name: '' }, 'junk', { ...good }, { ...good, id: 'h', name: 'Also good', state: SIMPLE_DOCUMENT }]);
  say('stored scenarios: valid ones kept, the tampered, foreign-module, nameless, malformed and duplicate-id ones dropped and counted',
    revived.scenarios.map((s) => s.id).join() === 'g,h' && revived.dropped === 5);
  say('a non-list of scenarios revives to an empty list', reviveScenarios({ a: 1 }).scenarios.length === 0);
}

// ------------------------------------------------------------------
console.log('I  forms');
h.section('I  forms');
{
  const tc = (dollars: number) => { const r = toTransaction('issueEquity', { amount: dollars }, 'x'); return r.ok ? (r.tx as { amount: number }).amount : null; };
  say('dollars become cents once, half away from zero: 0.005 → 1, 1.005 → 101, 1,234.565 → 123,457, 0.004 → 0', tc(0.005) === 1 && tc(1.005) === 101 && tc(1234.565) === 123457 && tc(0.004) === 0);
  say('an empty money field is an error, never zero', !toTransaction('issueEquity', { amount: null }, 'x').ok);
  say('a negative money field is an error', !toTransaction('issueEquity', { amount: -1 }, 'x').ok);
  say('months must be whole and within range', !toTransaction('depreciate', { assetId: 'a', months: 13 }, 'x').ok && !toTransaction('depreciate', { assetId: 'a', months: 1.5 }, 'x').ok && toTransaction('depreciate', { assetId: 'a', months: 12 }, 'x').ok);
  say('coverage of 0 months is an error (1 to 12)', !toTransaction('prepayExpense', { amount: 1, coverageMonths: 0 }, 'x').ok);
  say('a rate above 100% is an error', !toTransaction('borrow', { amount: 1, classification: 'current', annualRate: 1.01 }, 'x').ok);
  say('a linked transaction without a record is an error naming the record', (() => { const r = toTransaction('payDividend', { declarationId: null, amount: 1 }, 'x'); return !r.ok && r.errors[0].message === 'Choose the declared dividend.'; })());
  const credit = toTransaction('purchaseEquipment', { cost: 100, salvage: 0, usefulLifeYears: 3, payment: 'credit', loanClassification: 'current', loanRate: 0.04 }, 'x');
  say('a credit purchase nests the loan terms the engine expects', credit.ok && json(credit.tx) === json({ id: 'x', kind: 'purchaseEquipment', cost: 10000, salvage: 0, usefulLifeYears: 3, payment: 'credit', loan: { classification: 'current', annualRate: 0.04 } }));
  const cash = toTransaction('purchaseEquipment', { cost: 100, salvage: 0, usefulLifeYears: 3, payment: 'cash', loanClassification: 'current', loanRate: 0.04 }, 'x');
  say('a cash purchase carries no loan fields', cash.ok && !('loan' in cash.tx) && !('loanRate' in cash.tx));
  let roundTrips = 0;
  for (const t of [...RICH.transactions, ...TIER1.transactions]) {
    if (t.kind === 'journal') continue;
    const back = toTransaction(t.kind, fromTransaction(t), t.id);
    if (back.ok && json(back.tx) === json(t)) roundTrips++;
  }
  // 5E.2: was RICH only, 19 of 19; TIER1 adds 17.
  say('every non-manual transaction in both fixtures survives form values and back exactly (36 of 36)', roundTrips === 36);
  // 5E.3: the Tier 2 fixture, converted back with the business as it stood before each transaction.
  let roundTrips2 = 0;
  TIER2.transactions.forEach((t, k) => {
    const prev = { ...TIER2, transactions: TIER2.transactions.slice(0, k) };
    const back = toTransaction(t.kind, fromTransaction(t), t.id, formContext(runOf(prev).final.report, prev.settings.inventoryCostFlow));
    if (back.ok && json(back.tx) === json(t)) roundTrips2++;
  });
  say('every Tier 2 transaction survives form values and back exactly (19 of 19)', roundTrips2 === 19 && TIER2.transactions.length === 19);
  say('every engine kind has a form, with a label and a plain-language summary', TRANSACTION_KINDS.every((k) => { const s = kindSpec(k); return s.label.length > 0 && s.summary.length > 10; }) && KIND_SPECS.length === 40); // 5E.2: was 19; 5E.3: was 33
  say('only the manual journal entry is marked advanced', KIND_SPECS.filter((k) => k.advanced).map((k) => k.kind).join() === 'journal');

  const m1 = manualToTransaction('j', '', [{ account: 'cash', side: 'debit', amount: 10, cashFlow: '' }, { account: 'revenue', side: 'credit', amount: 10, cashFlow: '' }]);
  say('a manual cash line without a cash flow line is an error', !m1.ok && m1.errors[0].message.includes('cash flow'));
  const m2 = manualToTransaction('j', '  ', [{ account: 'cash', side: 'debit', amount: 10, cashFlow: 'receiptsFromCustomers' }, { account: 'revenue', side: 'credit', amount: 10, cashFlow: '' }]);
  say('a valid manual entry converts to integer-cent lines with a default memo', m2.ok && json(m2.tx) === json({ id: 'j', kind: 'journal', memo: 'Manual journal entry', lines: [{ account: 'cash', side: 'debit', amount: 1000, cashFlow: 'receiptsFromCustomers' }, { account: 'revenue', side: 'credit', amount: 1000 }] }));
  say('manual entries need two lines and positive amounts', !manualToTransaction('j', 'x', [{ account: 'cash', side: 'debit', amount: 1, cashFlow: 'receiptsFromCustomers' }]).ok && !manualToTransaction('j', 'x', [{ account: 'inventory', side: 'debit', amount: 0, cashFlow: '' }, { account: 'accountsPayable', side: 'credit', amount: 0, cashFlow: '' }]).ok);
  say('the typed debits and credits are totalled in cents for the balance hint', json(manualTotals([{ account: 'cash', side: 'debit', amount: 0.1, cashFlow: '' }, { account: 'revenue', side: 'credit', amount: 0.05, cashFlow: '' }, { account: 'revenue', side: 'credit', amount: 0.05, cashFlow: '' }])) === json({ debits: 10, credits: 10 }));
  const fict = m2.ok ? addTransaction(SIMPLE_DOCUMENT, { id: 'j', kind: 'journal', memo: 'x', lines: [{ account: 'cash', side: 'debit', amount: 1000, cashFlow: 'receiptsFromCustomers' }, { account: 'commonStockAndApic', side: 'credit', amount: 1000 }] }) : null;
  say('a manual entry inventing customer receipts against paid-in capital is rejected (CASH_FLOW_COUNTERPART)', !!fict && codes(fict).includes('CASH_FLOW_COUNTERPART'));
  const notes = addTransaction(SIMPLE_DOCUMENT, { id: 'j', kind: 'journal', memo: 'x', lines: [{ account: 'cash', side: 'debit', amount: 100, cashFlow: 'proceedsFromBorrowing' }, { account: 'notesPayableCurrent', side: 'credit', amount: 100 }] });
  say('a manual entry to notes payable (bypassing the loan records) is rejected (RAW_ACCOUNT_NOT_ALLOWED)', codes(notes).includes('RAW_ACCOUNT_NOT_ALLOWED'));
}

// ------------------------------------------------------------------
let JOURNEY: LabDocument = SIMPLE_DOCUMENT;
console.log('J  statement consistency');
h.section('J  statement consistency');
{
  // The integrated year of ACCOUNTING_LAB_SPEC §11.9, entered through the
  // forms one transaction at a time (tax 25%), as a student would.
  let d = withTax(SIMPLE_DOCUMENT);
  const steps: [TransactionKind, FormValues][] = [
    ['borrow', { amount: 60000, classification: 'noncurrent', annualRate: 0.1 }],
    ['purchaseEquipment', { cost: 48000, salvage: 0, usefulLifeYears: 4, payment: 'cash' }],
    ['prepayExpense', { amount: 6000, coverageMonths: 12 }],
    ['purchaseInventory', { cost: 30000, payment: 'account' }],
    ['sale', { price: 50000, costOfGoods: 20000, payment: 'credit' }],
    ['collectReceivable', { amount: 35000 }],
    ['paySupplier', { amount: 18000 }],
    ['depreciate', { assetId: 't2', months: 12 }],
    ['recognizePrepaid', { prepaidId: 't3', months: 8 }],
    ['accrueInterest', { loanId: 't1', principal: 60000, months: 12, settlement: 'accrued' }],
    ['payInterest', { loanId: 't1', amount: 4500 }],
    ['reclassifyDebt', { loanId: 't1', amount: 15000 }],
    ['repayDebt', { loanId: 't1', portion: 'current', amount: 5000 }],
    ['dividend', { amount: 4000, settlement: 'declared' }],
    ['payDividend', { declarationId: 't14', amount: 2500 }],
    ['payIncomeTax', { amount: 1200 }],
  ];
  for (const [k, v] of steps) d = add(d, k, v);
  const run = runOf(d);
  const y = run.final.report;
  say('the spec\'s integrated year, entered through the forms: NI 6,000, assets 172,800, L 70,800, E 102,000',
    y.incomeStatement.netIncome === usd(6000) && y.balanceSheet.totalAssets === usd(172800) && y.balanceSheet.totalLiabilities === usd(70800) && y.balanceSheet.totalEquity === usd(102000));
  say('operating cash flow 5,300 by both methods; investing −48,000; financing 52,500; cash 109,800',
    y.cashFlow.operatingIndirect.total === usd(5300) && y.cashFlow.operatingDirect.total === usd(5300) && y.cashFlow.investing.total === usd(-48000) && y.cashFlow.financing.total === usd(52500) && y.cashFlow.closingCash === usd(109800));
  say('dividends 4,000 declared, 2,500 paid, 1,500 unpaid, disclosed apart from cash flows', json(y.cashFlow.dividends) === json({ declared: usd(4000), paidInCash: usd(2500), unpaidAtEnd: usd(1500) }));

  // figures() reads the report; it never computes.
  const f = figures(y);
  say('figures() returns the engine\'s own values: NI, total assets, closing cash, gross profit, total equity',
    f['is=netIncome'] === y.incomeStatement.netIncome && f['bs=totalAssets'] === y.balanceSheet.totalAssets && f['cf=closingCash'] === y.cashFlow.closingCash && f['is=grossProfit'] === y.incomeStatement.grossProfit && f['bs=totalEquity'] === y.balanceSheet.totalEquity);
  const count = (p: string[]) => Object.keys(f).filter((k) => p.some((x) => k.startsWith(x))).length;
  say('every statement line is keyed once (IS 6, BS 15, indirect operating 8, direct 5, investing 1, financing 4)',
    count(['is:']) === y.incomeStatement.revenue.length + y.incomeStatement.costOfSales.length + y.incomeStatement.operatingExpenses.length + y.incomeStatement.nonOperatingExpenses.length + y.incomeStatement.incomeTax.length && count(['bs:']) === y.balanceSheet.assets.length + y.balanceSheet.liabilities.length + y.balanceSheet.equity.length
    && count(['cf-adj:', 'cf-wc:']) === y.cashFlow.operatingIndirect.noncashAdjustments.length + y.cashFlow.operatingIndirect.workingCapital.length
    && count(['cf-dir:']) === y.cashFlow.operatingDirect.lines.length && count(['cf-inv:']) === y.cashFlow.investing.lines.length && count(['cf-fin:']) === y.cashFlow.financing.lines.length
    && json([count(['is:']), count(['bs:']), count(['cf-adj:', 'cf-wc:']), count(['cf-dir:']), count(['cf-inv:']), count(['cf-fin:'])]) === json([6, 15, 8, 5, 1, 4]));
  let cashOnly = true, taxNotCash = true, effectsMatch = true, sums = true, ident = true;
  for (let k = 1; k <= run.history.length; k++) {
    const b = stateAt(run, k - 1).report, a = stateAt(run, k).report;
    const c = changes(b, a);
    const rec = run.history[k - 1];
    // Independent: the step's own cash lines.
    const ownCash = rec.entries.flatMap((e) => e.lines).filter((l) => l.account === 'cash').reduce((t, l) => t + (l.side === 'debit' ? l.amount : -l.amount), 0);
    if (c['bs:cash'] !== ownCash || c['cf=netChange'] !== ownCash) cashOnly = false;
    // Tax recomputation changes tax expense and payable but no cash flow line.
    if (c['is:incomeTaxExpense'] !== 0 && rec.transaction.kind !== 'payIncomeTax' && c['cf-dir:incomeTaxesPaid'] !== 0) taxNotCash = false;
    // Plain effects restate exactly the transaction's own entries.
    const pe = plainEffects(rec.entries);
    for (const e of pe) {
      const line = e.account === 'accumulatedDepreciation' ? -(c[`bs:${e.account}`] ?? 0) : (c[`bs:${e.account}`] ?? c[`is:${e.account}`]);
      if (line !== e.change && e.account !== 'retainedEarnings' && e.account !== 'incomeTaxPayable') effectsMatch = false;
    }
    // Change in each subtotal = sum of the changes in its lines (both from engine reports).
    const sumOf = (keys: readonly string[]) => keys.reduce((t, x) => t + (c[x] ?? 0), 0);
    const aLines = a.balanceSheet.assets.map((l) => `bs:${l.key}`);
    const leLines = a.balanceSheet.liabilities.concat(a.balanceSheet.equity).map((l) => `bs:${l.key}`);
    if (sumOf(aLines) !== c['bs=totalAssets'] || sumOf(leLines) !== c['bs=totalLiabilitiesAndEquity']) sums = false;
    if (c['bs=totalAssets'] !== c['bs=totalLiabilitiesAndEquity']) ident = false;
  }
  say('each step\'s change in cash equals its own cash lines and nothing else (the tax accrual moves no cash)', cashOnly);
  say('a tax recomputation never appears as income taxes paid', taxNotCash);
  say('the plain-language effects match the statement changes account by account', effectsMatch);
  say('change in total assets = change in total liabilities and equity at every step', ident && sums);
  const t5 = changes(stateAt(run, 4).report, stateAt(run, 5).report);
  // Sale on credit at 25%: revenue +50,000, COGS +20,000, pre-tax +30,000 → tax +7,500 (no cash).
  say('the credit sale: revenue +50,000, COGS +20,000, tax +7,500 owed, cash 0', t5['is:revenue'] === usd(50000) && t5['is:costOfGoodsSold'] === usd(20000) && t5['is:incomeTaxExpense'] === usd(7500) && t5['bs:incomeTaxPayable'] === usd(7500) && t5['bs:cash'] === 0);
  const pe5 = plainEffects(run.history[4].entries);
  say('its plain effects: receivables up 50,000, revenue up, COGS up, inventory down 20,000; no cash', json(pe5.map((e) => [e.account, e.change])) === json([['accountsReceivable', usd(50000)], ['revenue', usd(50000)], ['costOfGoodsSold', usd(20000)], ['inventory', usd(-20000)]]) && !touchesCash(run.history[4].entries));
  const pe8 = plainEffects(run.history[7].entries);
  say('depreciation reads as expense up and accumulated depreciation up, "lowers the equipment\'s carrying amount"', pe8.length === 2 && pe8[1].account === 'accumulatedDepreciation' && pe8[1].change === usd(12000) && pe8[1].note === 'lowers the equipment’s carrying amount');
  const pe14 = plainEffects(run.history[13].entries);
  say('a declared dividend lowers equity directly, not through profit, and moves no cash', pe14.some((e) => e.account === 'retainedEarnings' && e.change === usd(-4000) && e.note === 'lowers equity directly, not through profit') && !touchesCash(run.history[13].entries));
  say('changes at the opening step do not exist (no "before")', run.history.length === 16);
  say('fmtCents is exact for large and negative values', fmtCents(-123456789012) === '−1,234,567,890.12' && fmtCents(5, { signed: true, symbol: true }) === '+$0.05' && fmtCents(0) === '0.00');
  JOURNEY = d;
}

// ------------------------------------------------------------------
console.log('K  messages');
h.section('K  messages');
{
  const d = add(add(SIMPLE_DOCUMENT, 'purchaseInventory', { cost: 1234.5, payment: 'account' }), 'sale', { price: 100, costOfGoods: 100, payment: 'credit' });
  const r = runOf(d).final.report;
  const msg = (kind: TransactionKind, v: FormValues) => { const res = addTransaction(d, form(d, kind, v)); return res.ok ? '' : refusalMessages(res, d.transactions.length)[0]; };
  say('overselling quotes the inventory on hand from the engine ($1,134.50)', msg('sale', { price: 10, costOfGoods: 2000, payment: 'cash' }).includes('$1,134.50'));
  say('over-collecting quotes what customers owe ($100.00) and marks it a Lab rule', /owe only \$100\.00.*A Lab rule/.test(msg('collectReceivable', { amount: 101 })));
  say('overpaying a supplier quotes accounts payable and says advances are not modelled', /\$1,234\.50.*advance/.test(msg('paySupplier', { amount: 2000 })));
  say('paying tax with tax off suggests turning tax on', msg('payIncomeTax', { amount: 1 }).includes('turn income tax on'));
  say('no message shows raw cents or "undefined"', ['sale', 'collectReceivable', 'paySupplier'].every((k) => !/\d{5,} cents|undefined|NaN/.test(msg(k as TransactionKind, { amount: 99999, price: 1, costOfGoods: 99999, payment: 'cash' }))));
  const unknown = friendlyErrors([{ code: 'SOMETHING_NEW', message: 'Engine says no' }], null, r);
  say('an unrecognised engine reason is shown as the engine wrote it', unknown[0] === 'Engine says no');
  say('describe() names each transaction with the amounts entered', describe(d.transactions[1], d) === 'Sell goods: price $100.00, cost $100.00, on credit');
}

// ------------------------------------------------------------------
console.log('L  seeded random sessions');
h.section('L  seeded random sessions');
{
  // Random actions on a session: add (valid or not), edit, delete, move,
  // tax on/off, undo, redo, reset. After every action the current document
  // must replay with every transaction accepted and every check holding; a
  // refused action must leave the session object untouched; undo and redo
  // must follow an independently kept stack.
  const kinds = KIND_SPECS.filter((k) => !k.advanced).map((k) => k.kind);
  let actions = 0, refusedN = 0, acceptedN = 0, broken = 0, untouched = 0, stackOk = 0, stackChecks = 0;
  for (let seq = 0; seq < 40; seq++) {
    const rnd = mulberry32(9000 + seq);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
    let s = sessionOf(seq % 2 ? SAMPLE_BUSINESS_DOCUMENT : SIMPLE_DOCUMENT);
    const modelPast: LabDocument[] = [];
    const modelFuture: LabDocument[] = [];
    const doCommit = (next: LabDocument) => { modelPast.push(s.doc); if (modelPast.length > MAX_UNDO) modelPast.shift(); modelFuture.length = 0; s = commit(s, next); };
    for (let i = 0; i < 40; i++) {
      actions++;
      const r = runOf(s.doc).final.report;
      const roll = rnd();
      const before = s;
      let res: ActionResult | null = null;
      if (roll < 0.55) {
        const kind = pick(kinds);
        const spec = kindSpec(kind);
        let v: FormValues = { ...spec.defaults };
        const rf = spec.fields.find((x) => x.kind === 'record');
        if (rf) { const ch = recordChoices(rf.record!, r, s.doc); v[rf.key] = ch.length ? pick(ch).id : 'missing'; v = { ...v, ...suggestionsFor(kind, v, r) }; }
        for (const fd of spec.fields) if (fd.kind === 'money') v[fd.key] = Math.round(rnd() * (rnd() < 0.2 ? 200000 : 20000) * 100) / 100;
        if (kind === 'sale') v.costOfGoods = Math.round(rnd() * 10000);
        const conv = toTransaction(kind, v, nextTransactionId(s.doc));
        if (conv.ok) res = addTransaction(s.doc, conv.tx);
      } else if (roll < 0.65 && s.doc.transactions.length) {
        const i2 = Math.floor(rnd() * s.doc.transactions.length);
        const t = s.doc.transactions[i2];
        if (t.kind !== 'journal') { const v = fromTransaction(t); for (const fd of kindSpec(t.kind).fields) if (fd.kind === 'money') v[fd.key] = Math.round(rnd() * 30000); const conv = toTransaction(t.kind, v, t.id); if (conv.ok) res = replaceTransaction(s.doc, i2, conv.tx); }
      } else if (roll < 0.72 && s.doc.transactions.length) res = removeTransaction(s.doc, Math.floor(rnd() * s.doc.transactions.length));
      else if (roll < 0.78 && s.doc.transactions.length > 1) res = moveTransaction(s.doc, Math.floor(rnd() * s.doc.transactions.length), Math.floor(rnd() * s.doc.transactions.length));
      else if (roll < 0.83) res = changeSettings(s.doc, { incomeTax: { enabled: !s.doc.settings.incomeTax.enabled, rate: 0.25 } });
      else if (roll < 0.9) { const prev = modelPast.pop(); s = undo(s); if (prev) { modelFuture.unshift(before.doc); } stackChecks++; if (s.doc === (prev ?? before.doc)) stackOk++; }
      else if (roll < 0.96) { const nxt = modelFuture.shift(); s = redo(s); if (nxt) { modelPast.push(before.doc); } stackChecks++; if (s.doc === (nxt ?? before.doc)) stackOk++; }
      else { if (s.doc.transactions.length) doCommit(resetTransactions(s.doc)); }
      if (res) {
        if (res.ok) { acceptedN++; doCommit(res.doc); }
        else { refusedN++; if (s === before) untouched++; }
      }
      const e = evaluate(s.doc);
      if (!e.ok || !allOk(e.run.final.report) || !e.run.history.every((x) => x.status === 'accepted' && allOk(x.state.report))) broken++;
    }
  }
  console.log(`    ${actions} actions: ${acceptedN} accepted, ${refusedN} refused, ${stackChecks} undo/redo`);
  say('40 seeded sessions of 40 actions: the current document always replays fully accepted with every check holding', broken === 0 && actions === 1600);
  say('every refused action left the session untouched', untouched === refusedN && refusedN > 100);
  say('undo and redo always matched the independently kept stacks', stackOk === stackChecks && stackChecks > 50);
  say('both accepted and refused actions occurred in volume', acceptedN > 300);
}

// ------------------------------------------------------------------
console.log('M  rendered screen');
h.section('M  rendered screen');
{
  const session: LabSession = { doc: JOURNEY, past: [SIMPLE_DOCUMENT], future: [] };
  const props = { session, onSession: () => {}, scenarios: [], onScenarios: () => {}, droppedScenarios: 0, notices: [], onDismissNotices: () => {} };
  const html0 = renderToStaticMarkup(createElement(AccountingLab, props));
  // D14 corrective pass: the screen shows one full statement at a time (a tab each), so the other two are rendered directly with the same view.
  // Before, every statement was in the screen's own markup and these assertions searched it all.
  const runJ = runOf(JOURNEY), aJ = stateAt(runJ, 16).report, bJ = stateAt(runJ, 15).report;
  const vJ = { after: aJ, before: bJ, delta: changes(bJ, aJ), showBefore: false, showAll: false, step: '#16' };
  const html = html0 + renderToStaticMarkup(createElement('div', null, createElement(IncomeStatement, { v: vJ }), createElement(BalanceSheet, { v: vJ }), createElement(CashFlowStatement, { v: vJ, method: 'indirect' })));
  say('the screen renders the business name, a tab for each of the three statements, the first statement and the supporting tabs',
    html0.includes('Simple company') && ['Income statement', 'Balance sheet', 'Cash flow'].every((s) => html0.includes(`>${s}</button>`)) && html0.includes('aria-label="Income statement"') && html0.includes('role="tablist"') &&
    // D14 corrective pass: also the three sections when rendered together, as before.
    html.includes('Simple company') && html.includes('aria-label="Income statement"') && html.includes('aria-label="Balance sheet"') && html.includes('aria-label="Cash flow statement"') && html.includes('role="tablist"'));
  say('the equation bar shows the engine totals: assets $172,800.00 = liabilities $70,800.00 + equity $102,000.00',
    html.includes('$172,800.00') && html.includes('$70,800.00') && html.includes('$102,000.00'));
  say('statement figures come straight from the report: NI 6,000.00, cash now 109,800.00, gross profit 30,000.00',
    html.includes('>6,000.00<') && html.includes('109,800.00') && html.includes('>30,000.00<'));
  // 5E.2: was "12 of 12 checks hold".
  // 5E.3: was "15 of 15 checks hold".
  say('"18 of 18 checks hold" is shown, from the engine\'s invariants', html.includes('18 of 18 checks hold'));
  say('the latest transaction is selected with its change column', html.includes('Change<br/>from #16') && html.includes('#16 Pay income tax: $1,200.00'));
  say('the cash flow ties are shown as checks that hold', html.includes('equals cash on the balance sheet') && html.includes('is the same by the indirect'));
  say('unpaid dividends are disclosed apart from financing cash flows', html.includes('Dividends declared this year 4,000.00: paid in cash 2,500.00, still owed 1,500.00'));
  say('no NaN, Infinity or undefined anywhere in the markup', !/NaN|Infinity|undefined/.test(html));
  say('undo is enabled with history and redo is disabled without it', /<button type="button" class="al-btn" title="Undo[^"]*">Undo/.test(html) && /<button type="button" class="al-btn" disabled="" title="Redo/.test(html));

  const run = runOf(JOURNEY);
  const step = (k: number) => {
    const b = stateAt(run, k - 1).report, a = stateAt(run, k).report;
    return renderToStaticMarkup(createElement(ChangeSummary, { doc: JOURNEY, step: k, record: run.history[k - 1], delta: changes(b, a), latest: false, onLatest: () => {}, report: a, onOpenStatement: () => {} }));
  };
  const dep = step(8);
  say('the depreciation step says no cash moved and shows the plain effects', dep.includes('No cash moved.') && dep.includes('Depreciation expense') && dep.includes('up $12,000.00'));
  say('it explains the tax recalculation as an accrual, not a cash payment (tax −3,000.00)', dep.includes('tax expense −3,000.00') && dep.includes('This is an accrual, not a cash payment.'));
  say('a step before the latest says later transactions are not included', dep.includes('Viewing the position after #8 of 16'));
  // D14 corrective pass: the engine's journal entry is shown by default, beside the statement summaries. It was behind a closed
  // "Journal entry (debits = credits)" disclosure (dep.includes('aria-expanded="false"') && !dep.includes('<table class="al-journal">')).
  say('the journal entry is shown by default, with debit and credit columns, not behind a disclosure', dep.includes('Journal entry') && dep.includes('debits = credits') && dep.includes('<table class="al-journal">') && dep.includes('Depreciation expense') && dep.includes('Accumulated depreciation'));
  say('the three statement summaries are shown with the change this activity made and the cumulative total', (dep.match(/class="al-tile"/g) ?? []).length === 3 && dep.includes('This activity') && dep.includes('Total') && dep.includes('Full statement'));
  say('the explanation of the columns and of debit and credit is closed until asked for (two disclosures)', dep.includes('How to read these figures') && dep.includes('What debit and credit mean') && !dep.includes('Debits record increases'));
  const pay = step(16);
  say('the tax payment step names its cash flow (Income taxes paid)', pay.includes('Cash moved: Income taxes paid.'));

  const b5 = stateAt(run, 4).report, a5 = stateAt(run, 5).report;
  const v = { after: a5, before: b5, delta: changes(b5, a5), showBefore: true, showAll: false, step: '#5' };
  const is5 = renderToStaticMarkup(createElement(IncomeStatement, { v }));
  say('with "show before": before, change and after columns; revenue 0.00 → +50,000.00 → 50,000.00',
    is5.includes('Before<br/>#5') && /Revenue<\/th><td[^>]*>0\.00<\/td><td[^>]*><span class="al-chg is-up"><span aria-hidden="true">▲ <\/span>\+50,000\.00<\/span><\/td><td[^>]*>50,000\.00</.test(is5));
  say('changed lines are highlighted and arrows are hidden from screen readers', is5.includes('is-changed') && is5.includes('aria-hidden="true">▲'));
  const cfI = renderToStaticMarkup(createElement(CashFlowStatement, { v: { ...v, showBefore: false }, method: 'indirect' }));
  const cfD = renderToStaticMarkup(createElement(CashFlowStatement, { v: { ...v, showBefore: false }, method: 'direct' }));
  say('indirect view starts from net income; direct view lists receipts and payments', cfI.includes('indirect method') && cfI.includes('>Net income<') && cfD.includes('direct method') && !cfD.includes('>Net income<'));
  say('zero lines are hidden by default but shown on request', !renderToStaticMarkup(createElement(BalanceSheet, { v: { ...v, showAll: false } })).includes('Income tax receivable') && renderToStaticMarkup(createElement(BalanceSheet, { v: { ...v, showAll: true } })).includes('Income tax receivable'));

  const hist = renderToStaticMarkup(createElement(History, { doc: JOURNEY, step: 3, onSelect: () => {}, onEdit: () => {}, onDelete: () => {}, onMove: () => {}, editingIndex: null }));
  say('history lists the opening and 16 transactions; the selected one has aria-current', (hist.match(/class="al-history-item"/g) ?? []).length === 17 && hist.includes('aria-current="step"'));
  say('each transaction has labelled edit, move and delete buttons; the ends cannot move further', hist.includes('aria-label="Edit #1"') && hist.includes('aria-label="Delete #16"') && /disabled="" aria-label="Move #1 earlier"/.test(hist) && /disabled="" aria-label="Move #16 later"/.test(hist));

  const formHtml = renderToStaticMarkup(createElement(TransactionForm, { doc: SIMPLE_DOCUMENT, report: runOf(SIMPLE_DOCUMENT).final.report, editing: null, nextId: 't1', onSubmit: () => null, onCancelEdit: () => {}, advanced: false, onAdvanced: () => {} }));
  // D14: the form offers areas (buttons) and, for the chosen one, its activities. 5E.3 was: 39 options in 10 optgroups in one select.
  const chipKinds = [...formHtml.matchAll(/class="al-chip[^"]*"[^>]*data-kinds="([^"]*)"/g)].map((m) => m[1].split(' '));
  const optionCount = (formHtml.match(/<option value=/g) ?? []).length;
  say('the form groups every non-advanced kind into ten areas, without the manual entry unless Advanced is on',
    chipKinds.length === 10 && chipKinds.flat().length === 39 && new Set(chipKinds.flat()).size === 39 && !formHtml.includes('journal')
    && chipKinds.flat().every((k) => KIND_SPECS.some((s) => s.kind === k && !s.advanced)) && KIND_SPECS.filter((s) => !s.advanced).length === 39);
  say('only the chosen area\'s activities are in the select (the first area: six), not all 39 at once', optionCount === chipKinds[0].length && optionCount === 6 && !formHtml.includes('optgroup'));
  const formAdv = renderToStaticMarkup(createElement(TransactionForm, { doc: SIMPLE_DOCUMENT, report: runOf(SIMPLE_DOCUMENT).final.report, editing: null, nextId: 't1', onSubmit: () => null, onCancelEdit: () => {}, advanced: true, onAdvanced: () => {} }));
  say('with Advanced on, the manual journal entry is offered as an area of its own', formAdv.includes('data-kinds="journal"')); // 5E.3: formAdv.includes('value="journal"')
  say('every input and select in the form sits inside a label', !/<(input|select)(?![^>]*aria-label)[^>]*>/.test(formHtml.replace(/<label[\s\S]*?<\/label>/g, '')));
  const editHtml = renderToStaticMarkup(createElement(TransactionForm, { doc: JOURNEY, report: stateAt(run, 7).report, editing: { index: 7, tx: JOURNEY.transactions[7] }, nextId: 't17', onSubmit: () => null, onCancelEdit: () => {}, advanced: false, onAdvanced: () => {} }));
  say('editing shows "Edit #8" with Save and Cancel, and the kind cannot change', editHtml.includes('Edit #8') && editHtml.includes('Save changes') && editHtml.includes('Cancel') && /<select[^>]*disabled=""/.test(editHtml));
}

// ------------------------------------------------------------------
console.log('N  separation');
h.section('N  separation');
{
  const read = (p: string) => readFileSync(p, 'utf8');
  const labLib = readdirSync('src/lib/accountingLab').map((f) => read(`src/lib/accountingLab/${f}`)).join('\n');
  say('the Lab\'s interface layer has no React and no storage access', !/from ['"]react/.test(labLib) && !/\blocalStorage\b/.test(labLib));
  const ui = ['src/modules/AccountingLab.tsx', ...readdirSync('src/components/accounting').map((f) => `src/components/accounting/${f}`)].map(read).join('\n');
  say('no component builds a ledger or report itself (no buildReport, applyEntries, postTransaction or replay)', !/\b(buildReport|applyEntries|postTransaction|replay|checkInvariants)\b/.test(ui));
  const display = ['src/components/accounting/Statements.tsx', 'src/components/accounting/LabPanels.tsx', 'src/modules/AccountingLab.tsx'].map(read).join('\n');
  say('the statement, panel and module components contain no summation (.reduce)', !/\.reduce\(/.test(display));
  say('statement amounts are only ever formatted from report fields (no "+ " between amounts in Statements.tsx)', !/amount\s*\+|\+\s*[a-z]+\.amount|total\w*\s*[+-]\s*\w+\.total/.test(read('src/components/accounting/Statements.tsx')));
  say('the engine is unchanged by the interface: engine files import nothing from accountingLab', !readdirSync('src/lib/accounting').some((f) => /accountingLab/.test(read(`src/lib/accounting/${f}`))));
}

// ------------------------------------------------------------------
console.log('O  explanations');
h.section('O  explanations');
{
  const textOf = (e: { parts: { text: string }[] }) => e.parts.map((p) => p.text).join(' ');
  const explainStep = (doc: LabDocument, k: number) => {
    const run = runOf(doc);
    const b = stateAt(run, k - 1).report, a = stateAt(run, k).report;
    const rec = run.history[k - 1];
    return { delta: changes(b, a), a, rec, e: explainTransaction(rec.transaction as Transaction, changes(b, a), rec.entries, a) };
  };
  say('every transaction kind maps to one of the Lab ideas', TRANSACTION_KINDS.every((k) => (LAB_CONCEPTS as readonly string[]).includes(conceptFor(k))));
  // 5E.2: was eleven (11); deferred revenue, credit losses, disposals and treasury stock added.
  // 5E.3: was fifteen (15); inventory costing, returns, depreciation methods and impairment added.
  say('the nineteen topics each have their own idea, with the six fields filled in',
    LAB_CONCEPTS.length === 19 && new Set(LAB_CONCEPTS.map((i) => CONCEPTS[i].label)).size === 19
    && LAB_CONCEPTS.every((i) => ['measures', 'calculation', 'highLow', 'limitations', 'assumptions', 'notNormalWhen'].every((f) => (CONCEPTS[i] as unknown as Record<string, string>)[f].length > 20)));

  let allKinds = true, cashTruth = true, noncashWords = true, niTruth = true, clean = true, taxNote = true;
  const seen = new Set<string>();
  for (const doc of [RICH, JOURNEY, TIER1, TIER2]) { // 5E.3: TIER2 added
    for (let k = 1; k <= doc.transactions.length; k++) {
      const { delta, rec, e } = explainStep(doc, k);
      const all = textOf(e);
      seen.add(rec.transaction.kind as string);
      // Independent of the Lab's figures: cash is what the step's own entries did.
      const own = rec.entries.flatMap((x) => x.lines).filter((l) => l.account === 'cash').reduce((t, l) => t + (l.side === 'debit' ? l.amount : -l.amount), 0);
      const first = e.parts[0].text;
      if (own === 0 ? !first.includes('No cash moved.') : !first.includes(`Cash ${own > 0 ? 'up' : 'down'} ${fmtCents(Math.abs(own), { symbol: true })}.`)) cashTruth = false;
      if (own === 0 && /\b(cash (received|comes in|generated)|brings? in cash(?! :)|cash rises)\b/i.test(all.replace(/does not bring in cash/g, ''))) noncashWords = false;
      const ni = delta['is=netIncome'];
      if (ni !== 0 && !all.includes(`Net income ${ni > 0 ? 'up' : 'down'} ${fmtCents(Math.abs(ni), { symbol: true })}`)) niTruth = false;
      if (/NaN|undefined|null|Infinity/.test(all)) clean = false;
      if (delta['is:incomeTaxExpense'] !== 0 && rec.transaction.kind !== 'payIncomeTax' && !all.includes('accounting charge recalculated for the year')) taxNote = false;
      if (e.status !== 'explained' || !e.parts.some((p) => p.kind === 'matters') || !e.parts.some((p) => p.kind === 'driver')) allKinds = false;
    }
  }
  say('all 40 kinds are explained with what changed, what drove it and why it matters (5E.3: was 33)', allKinds && TRANSACTION_KINDS.every((k) => seen.has(k)), [...TRANSACTION_KINDS].filter((k) => !seen.has(k)).join());
  say('the cash figure quoted equals the step’s own journal cash lines', cashTruth);
  say('no noncash step is described as bringing in cash', noncashWords);
  say('the net income change quoted is the engine’s', niTruth);
  say('every tax recalculation is called an accounting charge, with cash only on payment', taxNote);
  say('no explanation contains NaN, undefined or Infinity', clean);

  const dep = explainStep(JOURNEY, 8);
  say('depreciation: the add-back is explained as not bringing in cash', textOf(dep.e).includes('Adding depreciation back does not bring in cash') && textOf(dep.e).includes('depreciation added back +$12,000.00'));
  say('depreciation: cash part says no cash moved', dep.e.parts[0].text.includes('No cash moved.'));
  const zeroDoc = add(SIMPLE_DOCUMENT, 'payOperatingExpense', { amount: 0 });
  say('a zero transaction is withheld, not explained', explainStep(zeroDoc, 1).e.status === 'withheld');

  const broke = add(SIMPLE_DOCUMENT, 'payOperatingExpense', { amount: 150000 });
  const br = textOf(explainStep(broke, 1).e);
  say('distress is named apart from inconsistency: negative cash, equity and loss, all 18 checks hold (5E.2: was 12; 5E.3: was 15)',
    br.includes('Financial distress is not an accounting error') && br.includes('cash is −$50,000.00') && br.includes('a loss of $150,000.00') && br.includes('all 18 checks still hold'));
  const real = runOf(SIMPLE_DOCUMENT).final.report;
  const faked = { ...real, invariants: real.invariants.map((i, k) => (k === 0 ? { ...i, ok: false } : i)) };
  say('a failing check is called an inconsistency in the books', textOf(explainReconciliation(faked)).includes('inconsistency in the books'));
  say('a healthy business is not reported as distressed', !textOf(explainReconciliation(real)).includes('Financial distress'));
  const y = runOf(JOURNEY).final.report;
  say('the direct and indirect explanation quotes the engine’s operating cash (5,300 both) and net income 6,000',
    textOf(explainCashMethods(y)).includes('$5,300.00 by the indirect view and $5,300.00 by the direct') && textOf(explainCashMethods(y)).includes('net income of $6,000.00'));
  say('the opening explanation quotes the equation from the report', textOf(explainOpening(real)).includes('Assets $100,000.00 = liabilities $0.00 + equity $100,000.00'));
  const src = readFileSync('src/lib/learn/accounting.ts', 'utf8');
  say('the Lab explainers post, replay and total nothing', !/\b(postTransaction|replay|buildReport|applyEntries)\b/.test(src) && !/\.reduce\(/.test(src));

  const panel = renderToStaticMarkup(createElement(ConceptsPanel));
  say('the Concepts tab offers nineteen ideas, all closed (5E.2: was eleven; 5E.3: was fifteen)', (panel.match(/aria-expanded="false"/g) ?? []).length === 19 && !panel.includes('aria-expanded="true"') && !panel.includes(CONCEPTS.labCapex.limitations));
  const run = runOf(JOURNEY);
  const change = renderToStaticMarkup(createElement(ChangeSummary, { doc: JOURNEY, step: 8, record: run.history[7], delta: changes(stateAt(run, 7).report, stateAt(run, 8).report), latest: false, onLatest: () => {}, report: stateAt(run, 8).report }));
  say('the change summary offers "Why did it change?" closed, with no explanation shown unasked', change.includes('Why did it change?') && !change.includes('Why it matters'));
  say('the checks tab offers the distress question', renderToStaticMarkup(createElement(ChecksPanel, { report: y })).includes('Distress or an accounting error?'));
}

// ------------------------------------------------------------------
console.log('P  experiments');
h.section('P  experiments');
{
  const exp = (id: Experiment['id']) => EXPERIMENTS.find((e) => e.id === id)!;
  /** Plays an experiment through the same fill, form and engine path the screen uses. */
  const play = (e: Experiment, edits: Partial<Record<number, FormValues>> = {}, upTo = e.steps.length) => {
    let d = e.start;
    for (let i = 0; i < upTo; i++) {
      const s = e.steps[i];
      const f = fillStep(s, runOf(d).final.report, d);
      if (!f.ok) throw new Error(`${e.id} step ${i}: ${f.reason}`);
      d = add(d, s.kind, { ...f.values, ...edits[i] });
    }
    return runOf(d).final.report;
  };
  // 5E.2: was 'the five experiments are offered' (cashPoor … dividends); credit losses and revenue timing added after them.
  say('the seven experiments are offered, the five Phase 5D ones first', EXPERIMENTS.map((e) => e.id).join() === 'cashPoor,depreciation,borrowing,prepaid,dividends,creditLosses,revenueTiming');
  say('every starting position replays with all 15 checks (5E.2: was 12) and no transactions', EXPERIMENTS.every((e) => e.start.transactions.length === 0 && allOk(runOf(e.start).final.report)));
  say('every step of every experiment is accepted with all 15 checks (5E.2: was 12) holding', EXPERIMENTS.every((e) => e.steps.every((_, i) => allOk(play(e, {}, i + 1)))));

  // 1. Cash 30,000: profit 35,000 − 20,000 − 5,000 = 10,000; cash 30,000 − 20,000 − 5,000 + 10,000 = 15,000.
  const c = play(exp('cashPoor'));
  say('cash-poor: profit 10,000 while cash falls from 30,000 to 15,000 and 25,000 is still owed',
    c.incomeStatement.netIncome === usd(10000) && bs(c, 'cash') === usd(15000) && bs(c, 'accountsReceivable') === usd(25000) && c.cashFlow.operatingDirect.total === usd(-15000));
  // 2. (36,000 − 6,000) ÷ 5 = 6,000 a year.
  const dp = play(exp('depreciation'));
  say('depreciation: net income −6,000, operating cash 0, investing −36,000, cash 64,000',
    dp.incomeStatement.netIncome === usd(-6000) && dp.cashFlow.operatingIndirect.total === 0 && dp.cashFlow.investing.total === usd(-36000) && bs(dp, 'cash') === usd(64000));
  // 3. 50,000 × 8% × 12 ÷ 12 = 4,000; 50,000 − 10,000 = 40,000 still owed.
  const b = play(exp('borrowing'));
  say('borrowing: no revenue, interest 4,000, debt 40,000, financing +40,000, cash 136,000',
    b.incomeStatement.totalRevenue === 0 && b.incomeStatement.netIncome === usd(-4000) && bs(b, 'notesPayableNoncurrent') === usd(40000) && b.cashFlow.financing.total === usd(40000) && bs(b, 'cash') === usd(136000));
  const p1 = play(exp('prepaid'), {}, 2);
  const p2 = play(exp('prepaid'));
  say('prepaid: after 3 months expense 3,000 and asset 9,000; after all 12, expense 12,000 and asset 0, cash 88,000 throughout',
    p1.incomeStatement.netIncome === usd(-3000) && bs(p1, 'prepaidExpenses') === usd(9000) && p2.incomeStatement.netIncome === usd(-12000) && bs(p2, 'prepaidExpenses') === 0 && bs(p1, 'cash') === usd(88000) && bs(p2, 'cash') === usd(88000));
  // 5. Profit 20,000; retained 20,000 − 8,000 = 12,000; cash 100,000 − 20,000 + 40,000 − 8,000 = 112,000.
  const dv = play(exp('dividends'));
  say('dividends: profit 20,000, retained earnings 12,000, dividends paid −8,000, cash 112,000',
    dv.incomeStatement.netIncome === usd(20000) && dv.retainedEarnings.closing === usd(12000) && dv.cashFlow.financing.total === usd(-8000) && bs(dv, 'cash') === usd(112000) && bs(dv, 'dividendsPayable') === 0);
  const taxed = { ...exp('cashPoor'), start: withTax(exp('cashPoor').start) };
  say('with income tax on, the cash-poor experiment taxes 10,000 at 25% and still pays no tax in cash',
    play(taxed).incomeStatement.netIncome === usd(7500) && play(taxed).cashFlow.operatingDirect.lines.find((l) => l.key === 'incomeTaxesPaid')?.amount === 0 && bs(play(taxed), 'cash') === usd(15000));

  say('changed amounts carry through: a 5,000 dividend is then suggested for payment',
    play(exp('dividends'), { 2: { amount: 5000, settlement: 'declared' } }).retainedEarnings.closing === usd(15000));
  say('a shorter life changes the suggested year of depreciation', play(exp('depreciation'), { 0: { cost: 36000, salvage: 6000, usefulLifeYears: 3, payment: 'cash' } }).incomeStatement.netIncome === usd(-10000));
  const skipped = fillStep(exp('depreciation').steps[1], runOf(exp('depreciation').start).final.report, exp('depreciation').start);
  say('a skipped earlier step is explained, not forced', !skipped.ok && skipped.reason.includes('Record an earlier step first'));
  say('a fill alone records nothing', exp('depreciation').start.transactions.length === 0);
  say('only an untouched default business may be replaced without asking', !replacesBusiness(SIMPLE_DOCUMENT) && !replacesBusiness({ ...SIMPLE_DOCUMENT, opening: { balances: { ...SIMPLE_DOCUMENT.opening.balances } } })
    && [SAMPLE_BUSINESS_DOCUMENT, RICH, add(SIMPLE_DOCUMENT, 'issueEquity', { amount: 1 }), withTax(SIMPLE_DOCUMENT), { ...SIMPLE_DOCUMENT, name: 'Mine' }, exp('depreciation').start].every(replacesBusiness));
  const list = renderToStaticMarkup(createElement(Experiments, { doc: RICH, report: runOf(RICH).final.report, opening: runOf(RICH).initial.report, activeId: null, message: null, onStart: () => {}, onLeave: () => {}, onFill: () => {} }));
  say('the list offers each experiment with no progress, score or requirement', (list.match(/Try it/g) ?? []).length === 7 /* 5E.2: was 5 */ && !/complete|required|score|progress|lesson|quiz/i.test(list));
  const activeHtml = renderToStaticMarkup(createElement(Experiments, { doc: exp('cashPoor').start, report: runOf(exp('cashPoor').start).final.report, opening: runOf(exp('cashPoor').start).initial.report, activeId: 'cashPoor', message: null, onStart: () => {}, onLeave: () => {}, onFill: () => {} }));
  say('an open experiment can be left and shows figures from the statements', activeHtml.includes('Leave experiment') && activeHtml.includes('cash $30,000.00 (opened at $30,000.00)'));
  say('experiment text never tells the student to do anything compulsory', !/\b(must|required|complete)\b/i.test(json(EXPERIMENTS.map((e) => [e.title, e.question, e.steps.map((s) => [s.title, s.notice])]))));
}

// ------------------------------------------------------------------
console.log('Q  persistence v2 and migration (Phase 5E.2)');
h.section('Q  persistence v2 and migration');
{
  /** An in-memory store that can refuse writes (quota exceeded) and counts them. */
  class Mem implements KeyValueStore {
    m = new Map<string, string>();
    failWrites = false;
    writes = 0;
    getItem(k: string) { return this.m.has(k) ? (this.m.get(k) as string) : null; }
    setItem(k: string, v: string) { if (this.failWrites) throw new Error('QuotaExceededError'); this.writes++; this.m.set(k, v); }
    removeItem(k: string) { this.m.delete(k); }
  }
  const K = LAB_STORAGE_KEYS;
  const v1Text = (doc: unknown) => JSON.stringify({ version: 1, data: doc });
  const rich = JSON.parse(JSON.stringify(RICH)) as LabDocument;
  const same = (a: LabDocument, b: LabDocument) => json(a) === json(b) && json(legacyProjection(runOf(a).final.report)) === json(legacyProjection(runOf(b).final.report));

  // 5E.3: was "schema 2 has its own keys": K.document === 'spire:accounting.lab.v2', K.scenarios === '…scenarios.v2', LAB_SCHEMA_VERSION === 2.
  say('schema 3 has its own keys; the schema 2 keys are the ones Phase 5E.2 wrote; the schema 1 keys the ones Phases 5C–5E.1 wrote',
    K.document === 'spire:accounting.lab.v3' && K.scenarios === 'spire:accounting.scenarios.v3' && K.v2Document === 'spire:accounting.lab.v2' && K.v2Scenarios === 'spire:accounting.scenarios.v2'
    && K.v1Document === STORAGE_KEYS.accountingLab && K.v1Scenarios === STORAGE_KEYS.accountingScenarios && LAB_SCHEMA_VERSION === 3);

  const empty = new Mem();
  const e0 = loadLabDocument(empty, DEFAULT_LAB_DOCUMENT);
  say('an empty store opens the default business, writes nothing and allows saving', e0.source === 'new' && e0.doc === DEFAULT_LAB_DOCUMENT && e0.canSave && empty.writes === 0);

  // Migration of the full v1 fixture, written exactly as persist.ts wrote it.
  const st = new Mem();
  const original = v1Text(rich);
  st.m.set(K.v1Document, original);
  const m1 = loadLabDocument(st, DEFAULT_LAB_DOCUMENT);
  say('a schema 1 document is migrated: identical document, identical statements, journal, records and checks', m1.source === 'migrated' && same(m1.doc, RICH) && m1.notices.length === 0);
  say('migration keeps the original schema 1 text untouched and copies it once to the backup key',
    st.getItem(K.v1Document) === original && st.getItem(K.v1DocumentBackup) === original);
  const written = JSON.parse(st.getItem(K.document) ?? 'null');
  // 5E.3: was "…under the schema 2 key, labelled schema 2" (labSchema === 2) and "reloading reads schema 2" (source 'v2').
  say('the migrated document is written once under the current (schema 3) key, labelled schema 3', written?.labSchema === 3 && json(written.data) === json(m1.doc));
  const m2 = loadLabDocument(st, DEFAULT_LAB_DOCUMENT);
  say('reloading reads schema 3 directly and gives the identical document', m2.source === 'v3' && same(m2.doc, RICH));
  // Repeated migration: the v2 copy lost, and the v1 key since rewritten by an older version.
  st.removeItem(K.document);
  st.m.set(K.v1Document, v1Text(SAMPLE_BUSINESS_DOCUMENT));
  const m3 = loadLabDocument(st, DEFAULT_LAB_DOCUMENT);
  say('migrating again is deterministic and never replaces the first backup', m3.source === 'migrated' && same(m3.doc, SAMPLE_BUSINESS_DOCUMENT) && st.getItem(K.v1DocumentBackup) === original);
  // Migration corpus (ROADMAP 5E.2, PERIODS_SPEC §8.3): seeded single-field corruptions of schema 1 documents, each
  // stored exactly as persist.ts wrote it. Through the storage path, every one must give the schema 1 reader's
  // document with an identical report, or the same refusal with the original left in place; and the schema 2
  // reader must agree with the schema 1 reader on every one of them.
  {
    const corpusRnd = mulberry32(5202);
    let migrated = 0, refusedV1 = 0, pathMismatch = 0, readerMismatch = 0;
    for (const [base, n] of [[RICH, 600], [SAMPLE_BUSINESS_DOCUMENT, 300]] as const) {
      const paths: (string | number)[][] = [];
      const walk = (v: unknown, p: (string | number)[]) => {
        if (v && typeof v === 'object') for (const [k, c] of Object.entries(v)) walk(c, [...p, Array.isArray(v) ? Number(k) : k]);
        else paths.push(p);
      };
      walk(JSON.parse(JSON.stringify(base)), []);
      const junk = [null, -1, 0, 1, 1.5, 1e300, '', 'x', true, [], {}, 'cash', 'debit', 'paid'];
      for (let i = 0; i < n; i++) {
        const x = JSON.parse(JSON.stringify(base));
        const p = paths[Math.floor(corpusRnd() * paths.length)];
        let o = x; for (const k of p.slice(0, -1)) o = o[k];
        o[p[p.length - 1]] = junk[Math.floor(corpusRnd() * junk.length)];
        const text = v1Text(x);
        const store = new Mem();
        store.m.set(K.v1Document, text);
        const viaStorage = loadLabDocument(store, DEFAULT_LAB_DOCUMENT);
        const v1 = reviveLabDocument(JSON.parse(text).data, 1);
        const v2 = reviveLabDocument(JSON.parse(text).data);
        if ((v1 === null) !== (v2 === null) || (v1 && v2 && json(v1) !== json(v2))) readerMismatch++;
        if (v1 === null) {
          refusedV1++;
          if (viaStorage.source !== 'unreadable' || viaStorage.doc !== DEFAULT_LAB_DOCUMENT || store.getItem(K.v1Document) !== text || store.getItem(K.v1DocumentBackup) !== text) pathMismatch++;
        } else {
          migrated++;
          if (viaStorage.source !== 'migrated' || !same(viaStorage.doc, v1) || store.getItem(K.v1Document) !== text) pathMismatch++;
        }
      }
    }
    console.log(`    migration corpus: ${migrated} migrated, ${refusedV1} refused by the schema 1 reader`);
    say('900 seeded corruptions stored as schema 1: the storage path gives the identical document and report, or the same refusal with the original kept', pathMismatch === 0 && migrated > 50 && refusedV1 > 300, `${pathMismatch} mismatches`);
    say('the schema 2 reader accepts and refuses exactly what the schema 1 reader does on that corpus', readerMismatch === 0, `${readerMismatch} mismatches`);
  }
  say('migrateV1toV2 is pure: equal content, a new object, input unchanged, the same result twice',
    json(migrateV1toV2(rich)) === json(rich) && migrateV1toV2(rich) !== rich && json(rich) === json(RICH) && json(migrateV1toV2(migrateV1toV2(rich))) === json(rich));

  // An older deployment opened after the upgrade reads and writes only the schema 1 key.
  const shared = new Mem();
  shared.m.set(K.v1Document, v1Text(SIMPLE_DOCUMENT));
  loadLabDocument(shared, DEFAULT_LAB_DOCUMENT);
  saveLabDocument(shared, rich);
  shared.m.set(K.v1Document, v1Text({ ...SIMPLE_DOCUMENT, name: 'Written by the old version' }));
  say('an older version writing its own key cannot change schema 2 work', same(loadLabDocument(shared, DEFAULT_LAB_DOCUMENT).doc, RICH));

  // Malformed and unreadable data is never silently replaced.
  const bad = new Mem();
  bad.m.set(K.document, '{"labSchema":2,"data":{"name":"x"');
  const u1 = loadLabDocument(bad, DEFAULT_LAB_DOCUMENT);
  say('unreadable schema 2 data: the default opens with a notice, and the stored text is set aside first',
    u1.source === 'unreadable' && u1.doc === DEFAULT_LAB_DOCUMENT && u1.canSave && u1.notices.length === 1 && bad.getItem(K.unreadableDocument) === '{"labSchema":2,"data":{"name":"x"');
  saveLabDocument(bad, rich, u1.canSave);
  say('after a later save the set-aside copy is still there', bad.getItem(K.unreadableDocument) === '{"labSchema":2,"data":{"name":"x"' && same(loadLabDocument(bad, DEFAULT_LAB_DOCUMENT).doc, RICH));
  const full = new Mem();
  full.m.set(K.document, 'not json');
  full.failWrites = true;
  const u2 = loadLabDocument(full, DEFAULT_LAB_DOCUMENT);
  const paused = saveLabDocument(full, rich, u2.canSave);
  say('if it cannot be set aside (storage full), saving is paused and the stored data is left exactly as it was',
    !u2.canSave && !paused.ok && paused.reason === 'paused' && full.getItem(K.document) === 'not json' && full.getItem(K.unreadableDocument) === null);
  const twice = new Mem();
  twice.m.set(K.unreadableDocument, 'an earlier unreadable copy');
  twice.m.set(K.document, '{"labSchema":2,"data":42}');
  const u3 = loadLabDocument(twice, DEFAULT_LAB_DOCUMENT);
  say('an earlier set-aside copy is never replaced: saving pauses instead', !u3.canSave && twice.getItem(K.unreadableDocument) === 'an earlier unreadable copy' && twice.getItem(K.document) === '{"labSchema":2,"data":42}');
  const wrongSchema = new Mem();
  wrongSchema.m.set(K.document, JSON.stringify({ labSchema: 4, data: rich })); // 5E.3: was labSchema 3, now the current schema
  say('a payload labelled with a schema this version does not know is set aside, not guessed at', loadLabDocument(wrongSchema, DEFAULT_LAB_DOCUMENT).source === 'unreadable');
  const oldBad = new Mem();
  const tamperedV1 = v1Text({ ...rich, transactions: [{ id: 'a', kind: 'collectReceivable', amount: 99999999 }] });
  oldBad.m.set(K.v1Document, tamperedV1);
  const u4 = loadLabDocument(oldBad, DEFAULT_LAB_DOCUMENT);
  saveLabDocument(oldBad, SIMPLE_DOCUMENT, u4.canSave);
  say('schema 1 data that no longer replays: default with a notice, and the original stays in its key and in the backup',
    u4.source === 'unreadable' && u4.notices.length === 1 && oldBad.getItem(K.v1Document) === tamperedV1 && oldBad.getItem(K.v1DocumentBackup) === tamperedV1);
  const oldEnvelope = new Mem();
  oldEnvelope.m.set(K.v1Document, JSON.stringify({ version: 7, data: rich }));
  say('a schema 1 key holding another global envelope version is not read as schema 1', loadLabDocument(oldEnvelope, DEFAULT_LAB_DOCUMENT).source === 'unreadable');

  // Storage quota and unavailable storage.
  const q = new Mem();
  saveLabDocument(q, rich);
  const before = q.getItem(K.document);
  q.failWrites = true;
  const qr = saveLabDocument(q, SIMPLE_DOCUMENT);
  say('a failed write (quota) is reported, never thrown, and the previously saved work is unchanged',
    !qr.ok && qr.reason === 'write-failed' && qr.message.includes('still on screen') && q.getItem(K.document) === before);
  const qm = new Mem();
  qm.m.set(K.v1Document, original);
  qm.failWrites = true;
  const qmr = loadLabDocument(qm, DEFAULT_LAB_DOCUMENT);
  qm.failWrites = false;
  say('a migration whose write fails still opens the migrated work, and migrates again identically next time',
    qmr.source === 'migrated' && same(qmr.doc, RICH) && qm.getItem(K.document) === null && same(loadLabDocument(qm, DEFAULT_LAB_DOCUMENT).doc, RICH));
  const none = loadLabDocument(null, DEFAULT_LAB_DOCUMENT);
  say('no storage at all (private mode): the default opens and a save reports that nothing was stored', none.source === 'new' && !saveLabDocument(null, rich).ok);

  // Saved scenarios.
  const sc = new Mem();
  const v1Scenario = (id: string, name: string, state: unknown) => ({ id, name, module: 'accountingLab', schemaVersion: 1, savedAt: 10, state });
  const tamperedState = { ...rich, transactions: [{ id: 'a', kind: 'collectReceivable', amount: 99999999 }] };
  const scText = v1Text([v1Scenario('a', 'Year one', rich), v1Scenario('b', 'Broken', tamperedState), v1Scenario('c', 'Simple', SIMPLE_DOCUMENT)]);
  sc.m.set(K.v1Scenarios, scText);
  const s1 = loadLabScenarios(sc);
  // 5E.3: were "…kept as schema 2" (schemaVersion === 2), "…its schema 2 key" (labSchema === 2), "reloading … reads schema 2" (source 'v2').
  say('schema 1 scenarios are migrated: valid ones kept as schema 3 with identical states, the broken one counted',
    s1.source === 'migrated' && s1.scenarios.map((x) => x.id).join() === 'a,c' && s1.dropped === 1 && s1.scenarios.every((x) => x.schemaVersion === 3) && same(s1.scenarios[0].state, RICH));
  say('the scenario list is backed up once and written under its schema 3 key; the schema 1 key is untouched',
    sc.getItem(K.v1ScenariosBackup) === scText && sc.getItem(K.v1Scenarios) === scText && JSON.parse(sc.getItem(K.scenarios) ?? '{}').labSchema === 3);
  const s2 = loadLabScenarios(sc);
  say('reloading the scenarios reads schema 3 and gives the same list', s2.source === 'v3' && json(s2.scenarios) === json(s1.scenarios));
  const mixed = reviveScenarios([{ ...v1Scenario('x', 'Old', rich) }, { id: 'y', name: 'New', module: 'accountingLab', schemaVersion: 2, savedAt: 1, state: rich }]);
  say('a schema 2 list may hold scenarios saved as schema 1; both load', mixed.scenarios.length === 2 && mixed.dropped === 0);
  say('a schema 1 list cannot hold a schema 2 scenario', reviveScenarios([{ id: 'y', name: 'New', module: 'accountingLab', schemaVersion: 2, savedAt: 1, state: rich }], 1).dropped === 1);
  const l1 = loadScenario({ id: 'o', name: 'Old', module: 'accountingLab', schemaVersion: 1, savedAt: 1, state: JSON.parse(JSON.stringify(rich)) });
  say('loading a single schema 1 scenario migrates it', l1.ok && same(l1.doc, RICH));
  const scBad = new Mem();
  scBad.m.set(K.scenarios, '[[[');
  const s3 = loadLabScenarios(scBad);
  say('an unreadable schema 2 scenario list is set aside before anything is saved', s3.source === 'unreadable' && s3.canSave && scBad.getItem(K.unreadableScenarios) === '[[[');
  const scFull = new Mem();
  scFull.failWrites = true;
  say('a failed scenario save is reported, never thrown', !saveLabScenarios(scFull, s1.scenarios).ok);
  say('every Lab key is listed for "Clear all data", and clearing removes the schema 2 keys, backups and set-aside copies too',
    Object.values(K).every((k) => (Object.values(STORAGE_KEYS) as string[]).includes(k))
    && (() => { for (const k of Object.values(K)) fakeStorage.setItem(k, 'x'); clearAllPersisted(); return Object.values(K).every((k) => fakeStorage.getItem(k) === null); })());
}

// ------------------------------------------------------------------
console.log('R  templates, opening editor, confirmations, Tier 1 experiments and display (Phase 5E.2)');
h.section('R  templates and Tier 1 experience (5E.2)');
{
  const dollars = (c: number) => (c / 100).toLocaleString('en-US');
  const tpl = (id: string) => BUSINESS_TEMPLATES.find((t) => t.id === id)!.document;
  // Opening totals as disclosed (EXPANSION_SPEC §5), checked by hand: see templates.ts.
  const STATED: Record<string, [number, number, number]> = {
    lanternBooks: [118000, 55000, 63000], ridgelineConsulting: [92000, 12000, 80000], tidepoolSoftware: [296000, 70000, 226000],
  };
  say('three templates: Lantern Books, Ridgeline Consulting, Tidepool Software', BUSINESS_TEMPLATES.map((t) => t.id).join() === 'lanternBooks,ridgelineConsulting,tidepoolSoftware');
  say('each template replays with all 15 checks, no transactions and tax off', BUSINESS_TEMPLATES.every((t) => t.document.transactions.length === 0 && !t.document.settings.incomeTax.enabled && allOk(runOf(t.document).final.report)));
  say('each template’s stated equation is the engine’s, and is the first assumption shown', BUSINESS_TEMPLATES.every((t) => {
    const r = runOf(t.document).final.report.balanceSheet; const [a, l, e] = STATED[t.id];
    return r.totalAssets === usd(a) && r.totalLiabilities === usd(l) && r.totalEquity === usd(e) && t.assumptions[0].startsWith(`Assets ${dollars(r.totalAssets)} = liabilities ${dollars(r.totalLiabilities)} + equity ${dollars(r.totalEquity)}`);
  }));
  const lb = runOf(tpl('lanternBooks')).final.report, rc = runOf(tpl('ridgelineConsulting')).final.report, tp = runOf(tpl('tidepoolSoftware')).final.report;
  say('Lantern Books: cash 40,000, inventory 60,000, fittings 30,000 less 12,000, payables 15,000, note 40,000, paid-in 50,000, retained 13,000',
    bs(lb, 'cash') === usd(40000) && bs(lb, 'inventory') === usd(60000) && bs(lb, 'propertyPlantEquipment') === usd(30000) && bs(lb, 'accumulatedDepreciation') === -usd(12000)
    && bs(lb, 'accountsPayable') === usd(15000) && bs(lb, 'notesPayableNoncurrent') === usd(40000) && bs(lb, 'commonStockAndApic') === usd(50000) && bs(lb, 'retainedEarnings') === usd(13000));
  say('Ridgeline: receivables 45,000 less allowance 2,000, prepaid 6,000 over 6 months, computers 12,000 less 4,000, accrued wages 8,000, payables 4,000',
    bs(rc, 'accountsReceivable') === usd(45000) && bs(rc, 'allowanceForCreditLosses') === -usd(2000) && bs(rc, 'prepaidExpenses') === usd(6000) && rc.subledgers.prepaids[0].scheduleMonths === 6
    && bs(rc, 'propertyPlantEquipment') === usd(12000) && rc.subledgers.accrued.wages === usd(8000) && bs(rc, 'accruedLiabilities') === usd(8000) && bs(rc, 'accountsPayable') === usd(4000) && bs(rc, 'retainedEarnings') === usd(60000));
  say('Tidepool: deferred revenue 60,000 in two opening contracts (48,000 over 8 months, 12,000 over 3), accrued wages 10,000, accumulated deficit −74,000',
    bs(tp, 'deferredRevenue') === usd(60000) && json(tp.subledgers.contracts.map((c) => [c.id, c.remaining, c.scheduleMonths])) === json([['Annual plans', usd(48000), 8], ['Team plan', usd(12000), 3]])
    && bs(tp, 'accruedLiabilities') === usd(10000) && bs(tp, 'retainedEarnings') === -usd(74000) && bs(tp, 'cash') === usd(250000));
  // Supported transactions on each template, by hand.
  const lb2 = runOf(add(add(tpl('lanternBooks'), 'accrueInterest', { loanId: 'Bank note', principal: 40000, months: 12, settlement: 'accrued' }), 'depreciate', { assetId: 'Shop fittings', months: 12 })).final.report;
  say('Lantern Books: a year of 7% interest on 40,000 is 2,800; a year of depreciation is 18,000 ÷ 72 × 12 = 3,000', lb2.balances.interestExpense === usd(2800) && lb2.balances.depreciationExpense === usd(3000) && allOk(lb2));
  const rc2 = runOf(add(add(add(tpl('ridgelineConsulting'), 'estimateCreditLosses', { expectedLossRate: 0.05 }), 'writeOffReceivable', { amount: 2000 }), 'payAccrued', { nature: 'wages', amount: 8000 })).final.report;
  say('Ridgeline: 5% of 45,000 raises the allowance from 2,000 to 2,250 (expense 250); a 2,000 write-off; wages owed paid, no new expense',
    rc2.balances.creditLossExpense === usd(250) && rc2.balances.allowanceForCreditLosses === usd(250) && rc2.balances.accountsReceivable === usd(43000) && rc2.balances.accruedLiabilities === 0 && rc2.balances.wagesExpense === 0 && allOk(rc2));
  const tp2 = runOf(add(add(tpl('tidepoolSoftware'), 'recognizeDeferred', { contractId: 'Annual plans', months: 8 }), 'recognizeDeferred', { contractId: 'Team plan', months: 3 })).final.report;
  say('Tidepool: providing all the prepaid service recognises 60,000 of revenue with no cash, leaving no deferred revenue', tp2.balances.revenue === usd(60000) && tp2.balances.deferredRevenue === 0 && tp2.cashFlow.netChange === 0 && allOk(tp2));
  say('templates hold no transactions of a later phase and need nothing the Lab lacks (they revive under schema 2)', BUSINESS_TEMPLATES.every((t) => !!reviveLabDocument(JSON.parse(JSON.stringify(t.document)))));
  // 5E.3: was "a version 1 reader takes Lantern Books (version 1 accounts only) and refuses the two that use Tier 1
  // accounts" (!!reviveLabDocument(lanternBooks, 1)); Lantern Books now holds cost layers, which only schema 3 can hold.
  say('version 1 and 2 readers refuse Lantern Books (cost layers) rather than misread it as stated cost; a version 1 reader refuses the two that use Tier 1 accounts',
    reviveLabDocument(JSON.parse(JSON.stringify(tpl('lanternBooks'))), 1) === null && reviveLabDocument(JSON.parse(JSON.stringify(tpl('lanternBooks'))), 2) === null
    && reviveLabDocument(JSON.parse(JSON.stringify(tpl('ridgelineConsulting'))), 1) === null && reviveLabDocument(JSON.parse(JSON.stringify(tpl('tidepoolSoftware'))), 1) === null);
  {
    // Phase 5E.3: Lantern Books by units. Selling 3,000 books for 60,000 on credit takes 2,500 at 10 and 500 at 14 under
    // FIFO (25,000 + 7,000 = 32,000), 2,500 at 14 and 500 at 10 under LIFO (35,000 + 5,000 = 40,000), and 3,000 at 12 under
    // moving average (36,000). Cost of goods + ending inventory = 60,000 under each; cash is the same under each.
    const sold = (flow: 'fifo' | 'lifo' | 'movingAverage') => {
      const d0 = tpl('lanternBooks');
      return runOf(add({ ...d0, settings: { ...d0.settings, inventoryCostFlow: flow } }, 'sale', { price: 60000, units: 3000, payment: 'credit' })).final.report;
    };
    const [f, l, m] = [sold('fifo'), sold('lifo'), sold('movingAverage')];
    say('Lantern Books by units: cost of goods 32,000 (FIFO), 40,000 (LIFO), 36,000 (moving average); each plus ending inventory is 60,000',
      f.balances.costOfGoodsSold === usd(32000) && l.balances.costOfGoodsSold === usd(40000) && m.balances.costOfGoodsSold === usd(36000)
      && [f, l, m].every((r) => r.balances.costOfGoodsSold + r.balances.inventory === usd(60000) && allOk(r)));
    // Tax is off in Lantern Books, so these are pre-tax cash flows (ROADMAP 5E.3 acceptance).
    const cashView = (r: Report) => json([r.cashFlow.operatingDirect, r.cashFlow.investing, r.cashFlow.financing, r.cashFlow.operatingIndirect.total, r.cashFlow.netChange, r.balances.cash]);
    say('…and the direct cash flow lines, investing, financing, operating total, net change and cash are identical under the three', cashView(f) === cashView(l) && cashView(f) === cashView(m));
  }
  say('the templates are described as illustrative, not benchmarks, with no score, level or progress', TEMPLATE_NOTE.includes('not industry benchmarks')
    && BUSINESS_TEMPLATES.every((t) => ![t.kind, t.invites, ...t.assumptions].some((x) => /\b(score|level|progress|lesson|unlock|complete)\b/i.test(x))));
  say('the ratable recognition assumption is tied to the modelled plans, not stated as a universal rule', tpl('tidepoolSoftware') && BUSINESS_TEMPLATES[2].assumptions.some((a) => a.includes('not a rule for every contract')));

  // The opening editor keeps every Tier 1 opening balance (before 5E.2 its draft knew only seven accounts and four record lists).
  const roundTrip = (d: LabDocument) => { const b = openingFromDraft(draftFromOpening(d.name, d.opening)); return b.ok && json(runOf({ ...d, opening: b.opening }).final.report) === json(runOf(d).final.report); };
  say('the opening editor round-trips every template and the sample business to the identical report', [...BUSINESS_TEMPLATES.map((t) => t.document), SAMPLE_BUSINESS_DOCUMENT, SIMPLE_DOCUMENT].every(roundTrip));
  const tier1Open: LabDocument = { ...SIMPLE_DOCUMENT, opening: { balances: { cash: usd(10000), accountsReceivable: usd(5000), allowanceForCreditLosses: usd(500), customerDeposits: usd(1000), commonStockAndApic: usd(20000), paidInCapitalTreasury: usd(500), treasuryStock: usd(7000) }, deposits: [{ id: 'Held deposit', unapplied: usd(1000) }] } };
  say('…and an opening with an allowance, deposits, treasury stock and its paid-in capital', allOk(runOf(tier1Open).final.report) && roundTrip(tier1Open));
  const legacyDraft = draftFromOpening(SAMPLE_BUSINESS_DOCUMENT.name, SAMPLE_BUSINESS_DOCUMENT.opening) as unknown as Record<string, unknown>;
  delete legacyDraft.contracts; delete legacyDraft.deposits; delete legacyDraft.accrued;
  for (const a of ['allowanceForCreditLosses', 'paidInCapitalTreasury', 'treasuryStock']) delete (legacyDraft.balances as Record<string, unknown>)[a];
  const lb3 = openingFromDraft(legacyDraft as never);
  say('a draft shaped before 5E.2 (no newer fields) still converts, the newer accounts taken as zero', lb3.ok && json(lb3.opening) === json(openingFromDraft(draftFromOpening(SAMPLE_BUSINESS_DOCUMENT.name, SAMPLE_BUSINESS_DOCUMENT.opening)).ok && (openingFromDraft(draftFromOpening(SAMPLE_BUSINESS_DOCUMENT.name, SAMPLE_BUSINESS_DOCUMENT.opening)) as { opening: unknown }).opening));
  const ed = renderToStaticMarkup(createElement(OpeningEditor, { doc: SIMPLE_DOCUMENT, onApply: () => null, onLoadSample: () => {} }));
  say('the opening editor offers the three templates beside the two samples, with the note that they are illustrative',
    BUSINESS_TEMPLATES.every((t) => ed.includes(`${t.title}: ${t.kind.toLowerCase()}`)) && ed.includes(TEMPLATE_NOTE));
  say('template assumptions and the extra accounts are closed until asked for', (ed.match(/aria-expanded="false"/g) ?? []).length === 4 && !ed.includes('No sales tax') && !ed.includes('Wages owed (accrued)'));
  const edR = renderToStaticMarkup(createElement(OpeningEditor, { doc: tpl('ridgelineConsulting'), onApply: () => null, onLoadSample: () => {} }));
  say('a business that uses them shows the extra accounts at once (allowance, wages owed)', edR.includes('aria-controls="al-opening-more"') && edR.includes('Wages owed (accrued)') && edR.includes('Allowance for credit losses'));
  const conf = renderToStaticMarkup(createElement(ReplaceConfirm, { doc: RICH, what: 'Lantern Books', confirmLabel: 'Start from Lantern Books', onConfirm: () => {}, onCancel: () => {} }));
  say('one replacement confirmation names the business and its transactions and offers to keep it', conf.includes('role="alertdialog"') && conf.includes(`This replaces “${RICH.name}” and its ${RICH.transactions.length} transactions`) && conf.includes('Keep my business') && conf.includes('Replace your business with Lantern Books?'));
  const sp = renderToStaticMarkup(createElement(ScenarioPanel, { scenarios: saveScenario([], 'Mine', RICH, 1, 's1'), currentName: 'x', doc: RICH, onSave: () => {}, onLoad: () => null, onRename: () => {}, onDelete: () => {}, dropped: 0 }));
  say('saved scenarios list a Load button and ask nothing until it is pressed', sp.includes('>Load<') && !sp.includes('alertdialog'));

  // The two 5E.2 experiments through the same fill, form and engine path.
  const expOf = (id: Experiment['id']) => EXPERIMENTS.find((e) => e.id === id)!;
  const playAll = (e: Experiment) => {
    let d = e.start;
    for (const s of e.steps) { const f = fillStep(s, runOf(d).final.report, d); if (!f.ok) throw new Error(`${e.id}: ${f.reason}`); d = add(d, s.kind, f.values); }
    return runOf(d).final.report;
  };
  // Credit: revenue 40,000; allowance 5% = 2,000; write-off 1,500 → 500; collect 30,000; recover 500 → allowance 1,000, receivables 8,500; cash 10,000 + 30,000 + 500.
  const cl = playAll(expOf('creditLosses'));
  say('credit losses: expense 2,000 when expected, none on the write-off; allowance 1,000, receivables 8,500, cash 40,500',
    cl.balances.creditLossExpense === usd(2000) && cl.balances.allowanceForCreditLosses === usd(1000) && cl.balances.accountsReceivable === usd(8500) && bs(cl, 'cash') === usd(40500) && allOk(cl));
  const cmp = experimentComparison(expOf('creditLosses'), cl) ?? '';
  say('the direct write-off method is a labelled comparison only, with the engine’s figures (1,500 written off, 2,000 expensed)',
    cmp.startsWith('For comparison only') && cmp.includes('not US GAAP') && cmp.includes('$1,500.00 so far') && cmp.includes('$2,000.00') && EXPERIMENTS.filter((e) => e.id !== 'creditLosses').every((e) => experimentComparison(e, cl) === null));
  say('no transaction kind posts by the direct write-off method', !TRANSACTION_KINDS.some((k) => /direct/i.test(k)) && !KIND_SPECS.some((k) => /direct write-off/i.test(k.label)));
  const rt = playAll(expOf('revenueTiming'));
  say('revenue timing: cash 22,000 and operating cash +12,000, but revenue 3,000; deferred revenue 9,000; deposit refunded, none held',
    bs(rt, 'cash') === usd(22000) && rt.cashFlow.operatingDirect.total === usd(12000) && rt.balances.revenue === usd(3000) && rt.balances.deferredRevenue === usd(9000) && rt.balances.customerDeposits === 0 && allOk(rt));
  const clHtml = renderToStaticMarkup(createElement(Experiments, { doc: expOf('creditLosses').start, report: cl, opening: runOf(expOf('creditLosses').start).initial.report, activeId: 'creditLosses', message: null, onStart: () => {}, onLeave: () => {}, onFill: () => {} }));
  say('the open credit loss experiment shows the comparison note and its five suggestions', clHtml.includes('For comparison only') && (clHtml.match(/Fill in:/g) ?? []).length === 5);

  // Display of the new figures.
  const t1 = runOf(TIER1).final.report;
  const view = (r: Report) => ({ after: r, before: null, delta: null, showBefore: false, showAll: false, step: '#1' });
  const isHtml = renderToStaticMarkup(createElement(IncomeStatement, { v: view(t1) }));
  say('the income statement shows the disposal loss apart from revenue, inside operating income', isHtml.includes('Gain (loss) on disposal of assets') && isHtml.includes('a gain on disposal is positive and a loss negative'));
  const bsHtml = renderToStaticMarkup(createElement(BalanceSheet, { v: view(t1) }));
  say('the retained earnings statement names the treasury reissuance charge', bsHtml.includes('Less treasury shares reissued below cost') && t1.retainedEarnings.treasuryReissuanceCharges === usd(500));
  const recHtml = renderToStaticMarkup(createElement(RecordsPanel, { report: t1, doc: TIER1 }));
  const recSimple = renderToStaticMarkup(createElement(RecordsPanel, { report: runOf(SIMPLE_DOCUMENT).final.report, doc: SIMPLE_DOCUMENT }));
  const T1_HEADINGS = ['Equipment disposed of', 'Service paid for in advance', 'Customer deposits', 'Wages and expenses owed', 'Credit losses', 'Treasury stock (one class'];
  say('the records panel shows disposals, advance payments, deposits, wages owed, credit losses and treasury stock once used', T1_HEADINGS.every((x) => recHtml.includes(x)));
  say('…and none of them for a business that does not use them', T1_HEADINGS.every((x) => !recSimple.includes(x)));
  const est = runOf(TIER1).history.find((x) => x.transaction.kind === 'estimateCreditLosses')!;
  say('an allowance change is described in terms of receivables, not equipment', plainEffects(est.entries).some((p) => p.account === 'allowanceForCreditLosses' && p.note === 'lowers receivables, net of the allowance'));
  const fSimple = figures(runOf(SIMPLE_DOCUMENT).final.report), fT1 = figures(t1);
  say('the new figures exist only where used: a business without them has the same figure keys as before', !('is=totalOtherOperating' in fSimple) && !('re=treasuryReissuanceCharges' in fSimple) && fT1['is=totalOtherOperating'] === -usd(3000) && fT1['re=treasuryReissuanceCharges'] === usd(500));
}

// ------------------------------------------------------------------
console.log('S  Tier 2 experience and schema 3 (5E.3)');
h.section('S  Tier 2 experience and schema 3 (5E.3)');
{
  class Mem3 implements KeyValueStore {
    m = new Map<string, string>();
    getItem(k: string) { return this.m.has(k) ? (this.m.get(k) as string) : null; }
    setItem(k: string, v: string) { this.m.set(k, v); }
    removeItem(k: string) { this.m.delete(k); }
  }
  const K = LAB_STORAGE_KEYS;
  const same = (a: LabDocument, b: LabDocument) => json(a) === json(b) && json(runOf(a).final.report) === json(runOf(b).final.report);

  // Schema 2 work (Phase 5E.2) opens unchanged under schema 3.
  const st = new Mem3();
  const v2Text = JSON.stringify({ labSchema: 2, data: TIER1 });
  st.m.set(K.v2Document, v2Text);
  const m1 = loadLabDocument(st, DEFAULT_LAB_DOCUMENT);
  say('a schema 2 document is migrated: identical document and identical report', m1.source === 'migrated' && same(m1.doc, TIER1) && m1.notices.length === 0);
  say('…the schema 2 text stays in its key and is copied once to its backup; the result is written under the schema 3 key',
    st.getItem(K.v2Document) === v2Text && st.getItem(K.v2DocumentBackup) === v2Text && JSON.parse(st.getItem(K.document) ?? '{}').labSchema === 3);
  say('…reloading reads schema 3 directly', (() => { const m2 = loadLabDocument(st, DEFAULT_LAB_DOCUMENT); return m2.source === 'v3' && same(m2.doc, TIER1); })());
  say('migrateV2toV3 is pure: equal content, a new object, input unchanged', json(migrateV2toV3(TIER1)) === json(TIER1) && migrateV2toV3(TIER1) !== TIER1);
  // Migration corpus for schema 2 (ROADMAP §3): seeded single-field corruptions of schema 2 documents (the Tier 1 fixture
  // and the Ridgeline template), stored exactly as a Phase 5E.2 build wrote them. Through the storage path each gives
  // the schema 2 reader's document with an identical report, or the same refusal with the original and a backup kept;
  // and the schema 3 reader accepts and refuses exactly what the schema 2 reader does.
  {
    const rnd3 = mulberry32(5303);
    const ridgeline = BUSINESS_TEMPLATES.find((x) => x.id === 'ridgelineConsulting')!.document;
    let migrated = 0, refused = 0, pathMismatch = 0, readerMismatch = 0;
    for (const [base, n] of [[TIER1, 600], [ridgeline, 300]] as const) {
      const paths: (string | number)[][] = [];
      const walk = (v: unknown, p: (string | number)[]) => {
        if (v && typeof v === 'object') for (const [k, c] of Object.entries(v)) walk(c, [...p, Array.isArray(v) ? Number(k) : k]);
        else paths.push(p);
      };
      walk(JSON.parse(JSON.stringify(base)), []);
      const junk = [null, -1, 0, 1, 1.5, 1e300, '', 'x', true, [], {}, 'cash', 'debit', 'paid', 'lifo', 'units'];
      for (let i = 0; i < n; i++) {
        const x = JSON.parse(JSON.stringify(base));
        const p = paths[Math.floor(rnd3() * paths.length)];
        let o = x; for (const k of p.slice(0, -1)) o = o[k];
        o[p[p.length - 1]] = junk[Math.floor(rnd3() * junk.length)];
        const text = JSON.stringify({ labSchema: 2, data: x });
        const store = new Mem3();
        store.m.set(K.v2Document, text);
        const viaStorage = loadLabDocument(store, DEFAULT_LAB_DOCUMENT);
        const r2 = reviveLabDocument(JSON.parse(text).data, 2);
        const r3 = reviveLabDocument(JSON.parse(text).data, 3);
        if ((r2 === null) !== (r3 === null) || (r2 && r3 && json(r2) !== json(r3))) readerMismatch++;
        if (r2 === null) {
          refused++;
          if (viaStorage.source !== 'unreadable' || viaStorage.doc !== DEFAULT_LAB_DOCUMENT || store.getItem(K.v2Document) !== text || store.getItem(K.v2DocumentBackup) !== text) pathMismatch++;
        } else {
          migrated++;
          if (viaStorage.source !== 'migrated' || !same(viaStorage.doc, r2) || store.getItem(K.v2Document) !== text) pathMismatch++;
        }
      }
    }
    console.log(`    schema 2 migration corpus: ${migrated} migrated, ${refused} refused by the schema 2 reader`);
    say('900 seeded corruptions stored as schema 2: the storage path gives the identical document and report, or the same refusal with the original and a backup kept',
      pathMismatch === 0 && migrated > 50 && refused > 300, `${pathMismatch} mismatches`);
    say('the schema 3 reader accepts and refuses exactly what the schema 2 reader does on that corpus', readerMismatch === 0, `${readerMismatch} mismatches`);
  }
  const bad2 = new Mem3();
  const tampered = JSON.stringify({ labSchema: 2, data: { ...TIER1, transactions: [{ id: 'a', kind: 'returnSale', saleId: 'x', units: 1, refund: 0 }] } });
  bad2.m.set(K.v2Document, tampered);
  const u = loadLabDocument(bad2, DEFAULT_LAB_DOCUMENT);
  say('a schema 2 payload holding a Tier 2 kind is refused, not guessed at, and left in its key', u.source === 'unreadable' && bad2.getItem(K.v2Document) === tampered);
  const sc = new Mem3();
  sc.m.set(K.v2Scenarios, JSON.stringify({ labSchema: 2, data: [{ id: 'a', name: 'Tier 1', module: 'accountingLab', schemaVersion: 2, savedAt: 5, state: TIER1 }] }));
  const ls = loadLabScenarios(sc);
  say('schema 2 scenarios are migrated to schema 3 with identical states, backed up once', ls.source === 'migrated' && ls.scenarios.length === 1 && ls.scenarios[0].schemaVersion === 3 && same(ls.scenarios[0].state, TIER1) && sc.getItem(K.v2ScenariosBackup) !== null);
  say('"Clear all data" knows the schema 3 keys', [STORAGE_KEYS.accountingLabV3, STORAGE_KEYS.accountingScenariosV3].includes(K.document) && [STORAGE_KEYS.accountingLabV3, STORAGE_KEYS.accountingScenariosV3].includes(K.scenarios));
  const flowDoc = { ...TIER2, settings: { ...TIER2.settings, inventoryCostFlow: 'movingAverage' as const } };
  say('the cost flow setting survives JSON and strict revival; a schema 2 reader refuses it rather than dropping it',
    json(reviveLabDocument(JSON.parse(JSON.stringify(flowDoc)))) === json(flowDoc) && reviveLabDocument(JSON.parse(JSON.stringify({ ...TIER1, settings: { ...TIER1.settings, inventoryCostFlow: 'lifo' } })), 2) === null);

  // Fields follow the business.
  const lantern = BUSINESS_TEMPLATES.find((t) => t.id === 'lanternBooks')!.document;
  const shown = (doc: LabDocument, kind: TransactionKind, values: FormValues = {}) => {
    const ctx = formContext(runOf(doc).final.report, doc.settings.inventoryCostFlow);
    return kindSpec(kind).fields.filter((f) => isShown(f, { ...kindSpec(kind).defaults, ...values }, ctx)).map((f) => f.key);
  };
  say('a business tracking units asks for units on a sale and no stated cost; a stated-cost business the reverse',
    shown(lantern, 'sale').includes('units') && !shown(lantern, 'sale').includes('costOfGoods') && shown(SAMPLE_BUSINESS_DOCUMENT, 'sale').includes('costOfGoods') && !shown(SAMPLE_BUSINESS_DOCUMENT, 'sale').includes('units'));
  say('an undecided business offers both until units are typed', shown(SIMPLE_DOCUMENT, 'sale').includes('units') && shown(SIMPLE_DOCUMENT, 'sale').includes('costOfGoods') && !shown(SIMPLE_DOCUMENT, 'sale', { units: 3 }).includes('costOfGoods'));
  const lifoDoc = { ...lantern, settings: { ...lantern.settings, inventoryCostFlow: 'lifo' as const } };
  say('replacement cost and normal profit are asked for only under LIFO', shown(lifoDoc, 'writeDownInventory').includes('replacementCostPerUnit') && !shown(lantern, 'writeDownInventory').includes('replacementCostPerUnit'));
  say('units produced are asked for only for units-of-production equipment; salvage never for an intangible',
    shown(TIER2, 'depreciate', { assetId: 't11' }).includes('units') && !shown(TIER2, 'depreciate', { assetId: 't9' }).includes('units') && !shown(TIER2, 'changeEstimate', { assetId: 't17' }).includes('salvage'));
  const ctxL = formContext(runOf(lantern).final.report, undefined);
  const noUnits = toTransaction('sale', { price: 100, units: null, costOfGoods: 0, payment: 'cash' }, 'x', ctxL);
  say('once units are tracked, a sale without units is an error in the form, before the engine sees it', !noUnits.ok && noUnits.errors[0].field === 'units');

  // The cost flow policy: recorded activity is never rewritten; a change that a recorded transaction cannot satisfy is refused.
  const toAvg = changeSettings(TIER2, { ...TIER2.settings, inventoryCostFlow: 'movingAverage' });
  const purch = (d: LabDocument) => { const r = runOf(d).final.report; return json([r.subledgers.inventory.purchased, r.subledgers.inventory.sales.map((x) => [x.units, x.price, x.returnedUnits]), r.cashFlow.operatingDirect, r.balances.cash]); };
  const saleCost = (d: LabDocument) => runOf(d).final.report.subledgers.inventory.sales[0].cost;
  say('switching TIER2 to moving average re-measures it: purchases, units sold and returned, and cash flows are identical; the first sale costs 1,650 instead of 1,600',
    ok(toAvg) && toAvg.doc.transactions === TIER2.transactions && purch(toAvg.doc) === purch(TIER2) && saleCost(TIER2) === 160000 && saleCost(toAvg.doc) === 165000);
  const toLifo = changeSettings(TIER2, { ...TIER2.settings, inventoryCostFlow: 'lifo' });
  say('switching to LIFO is refused: the recorded write-down lacks the market inputs LIFO needs, and the business is left as it was', !toLifo.ok && codes(toLifo).includes('LIFO_MARKET_INPUTS_REQUIRED'));
  const taxed = changeSettings(toAvg.ok ? toAvg.doc : TIER2, { ...(toAvg.ok ? toAvg.doc.settings : TIER2.settings), incomeTax: { enabled: false, rate: 0.25 } });
  say('changing income tax keeps the cost flow', ok(taxed) && taxed.doc.settings.inventoryCostFlow === 'movingAverage');
  const ap = renderToStaticMarkup(createElement(AssumptionsPanel, { doc: lantern, report: runOf(lantern).final.report, onCostFlow: () => true }));
  say('the Assumptions tab offers the cost flow, with LIFO labelled US GAAP only and prohibited under IFRS', ap.includes('Inventory cost flow') && ap.includes('LIFO (last in, first out): US GAAP only, prohibited under IFRS') && ap.includes('<select'));
  say('…without the handler (or a report) it shows only the policies, as before', !renderToStaticMarkup(createElement(AssumptionsPanel, { doc: lantern })).includes('<select'));
  const policies = SANDBOX_POLICIES.map((p) => p.text).join(' ');
  say('the disclosures name LIFO conformity, IAS 2, LCM under LIFO, no estimated return liability, the asset-group simplification and the unmodelled intangibles',
    ['conformity', 'IAS 2', 'lower of cost or market', 'ASC 606', 'tested in groups', 'indefinite life', 'internally developed', 'never reversed'].every((x) => policies.includes(x)));

  // Records, descriptions, explanations.
  const rec = renderToStaticMarkup(createElement(RecordsPanel, { report: runOf(TIER2).final.report, doc: TIER2 }));
  const T2_HEADINGS = ['Inventory by units (cost layers, FIFO)', 'Sales by units', 'Write-downs', 'Equipment: methods and impairment', 'Land (not depreciated)', 'Intangible assets', 'Changes of estimate', 'Impairment tests'];
  say('the records panel shows layers, sales, write-downs, methods, land, intangibles, estimate changes and impairment tests once used', T2_HEADINGS.every((x) => rec.includes(x)) && rec.includes('Recoverable: no impairment'));
  const recS = renderToStaticMarkup(createElement(RecordsPanel, { report: runOf(SIMPLE_DOCUMENT).final.report, doc: SIMPLE_DOCUMENT }));
  say('…and none of them for a business that does not use them', T2_HEADINGS.every((x) => !recS.includes(x)));
  say('every Tier 2 step is described without undefined or NaN', TIER2.transactions.every((t) => { const d = describe(t, TIER2); return d.length > 10 && !/undefined|NaN/.test(d); }));
  const run2 = runOf(TIER2);
  const recov = run2.history.findIndex((x) => x.transaction.id === 't14');
  const ex = explainTransaction(run2.history[recov].transaction as Transaction, changes(stateAt(run2, recov).report, stateAt(run2, recov + 1).report), run2.history[recov].entries, stateAt(run2, recov + 1).report);
  say('a recoverable impairment test is explained as a result, not an error, with no cash', ex.status === 'explained' && ex.parts.map((p) => p.text).join(' ').includes('not an error') && ex.parts[0].text.includes('No cash moved.'));
  const landErr = refusalMessages((() => { const r = addTransaction(TIER2, { id: 'zz', kind: 'depreciate', assetId: 't16', months: 1 }); if (r.ok) throw new Error('land depreciation accepted'); return r; })(), TIER2.transactions.length);
  say('depreciating land is refused in words: land is not depreciated', landErr.some((m) => m.includes('Land is not depreciated')));
  const sugg = suggestionsFor('returnSale', { saleId: 't6' }, runOf({ ...TIER2, transactions: TIER2.transactions.slice(0, 6) }).final.report);
  say('a return of a cash sale is suggested at the revenue the units carried: 20 units for 600, all returned = 600 refunded', sugg.units === 20 && sugg.refund === 600);
  const chosen = recordChoices('sale', runOf(TIER2).final.report, TIER2);
  say('only sales by units with units left to return can be chosen for a return', chosen.map((c) => c.id).join() === 't3,t6');
}

// ------------------------------------------------------------------
// Phase 5E.4A: accounting experiments (ANALYSIS_SPEC §2). Every expected figure below is derived by hand in the
// comment beside it, from the experiment's stated setup, not read back from the engine.
h.section('T  accounting experiments (5E.4A)');
{
  const IDEA_IDS: ExperimentId[] = ['inventory', 'depreciation', 'creditLosses', 'revenue', 'financing', 'taxTiming'];
  const memoryStore = (): KeyValueStore => { const m = new Map<string, string>(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: (k) => { m.delete(k); } }; };
  const CTX0: ExperimentContext = { doc: SIMPLE_DOCUMENT, scenarios: [] };
  const def = (id: ExperimentId) => experimentDefinition(id);
  const prev = (id: ExperimentId, values: Record<string, number>, baseline?: string, ctx: ExperimentContext = CTX0) => {
    const d = def(id);
    return previewExperiment(d, { ...valuesFor(d, ctx, undefined), ...values }, baseline ?? d.defaultBaseline(ctx), ctx);
  };
  /** Figures of every column in cents (ratios to 4 places), as { variant: { output: value } }. */
  const table = (p: Preview) => Object.fromEntries(p.columns.map((c) => [c.variant.id, c.ok ? Object.fromEntries(Object.entries(c.figures).map(([k, x]) => [k, x === null ? null : Number.isInteger(x) ? x : Math.round(x * 10_000) / 10_000])) : 'refused']));
  /** Asserts the listed figures (dollars) for each listed variant. */
  const expect = (name: string, p: Preview, want: Record<string, Record<string, number>>) => {
    const t = table(p) as Record<string, Record<string, number> | 'refused'>;
    const bad: string[] = [];
    if (!p.ok) bad.push(`preview invalid: ${p.errors.join('; ')}`);
    for (const [v, figs] of Object.entries(want)) {
      const col = t[v];
      if (!col || col === 'refused') { bad.push(`${v} refused`); continue; }
      for (const [k, x] of Object.entries(figs)) {
        const got = col[k];
        const ok = k === 'debtToEquity' ? Math.abs((got ?? NaN) - x) < 1e-4 : got === usd(x);
        if (!ok) bad.push(`${v}.${k} = ${got} (want ${k === 'debtToEquity' ? x : usd(x)})`);
      }
    }
    say(name, bad.length === 0, bad.slice(0, 4).join('; '));
  };

  // ---- A. inventory: 100 units at $10, then 100 at $10 × (1 + change), then units sold at $20, for cash.
  // Default (+20%, 150 sold, tax 25%): second batch at $12. FIFO 100×10 + 50×12 = 1,600, inventory 50×12 = 600;
  // moving average 2,200 ÷ 200 = 11 → 1,650 / 550; LIFO 100×12 + 50×10 = 1,700 / 500. Revenue 3,000; gross profit
  // 1,400 / 1,350 / 1,300; tax 25% = 350 / 337.50 / 325 (accrued, unpaid); net income 1,050 / 1,012.50 / 975.
  // Operating cash = 3,000 − 1,000 − 1,200 = 800 in every column; cash 100,800.
  expect('inventory, default: FIFO 1,600 / MA 1,650 / LIFO 1,700 of cost of goods; tax 350 / 337.50 / 325; cash identical', prev('inventory', {}), {
    fifo: { cogs: 1600, grossProfit: 1400, inventory: 600, netIncome: 1050, taxExpense: 350, taxPaid: 0, operating: 800, operatingPreTax: 800, cash: 100800 },
    movingAverage: { cogs: 1650, grossProfit: 1350, inventory: 550, netIncome: 1012.5, taxExpense: 337.5, operating: 800, cash: 100800 },
    lifo: { cogs: 1700, grossProfit: 1300, inventory: 500, netIncome: 975, taxExpense: 325, operating: 800, cash: 100800 },
  });
  // −20%: second batch at $8. FIFO 1,000 + 50×8 = 1,400 / 400; MA 1,800 ÷ 200 = 9 → 1,350 / 450; LIFO 800 + 500 = 1,300 / 500.
  // Gross profit 1,600 / 1,650 / 1,700; tax 400 / 412.50 / 425; net income 1,200 / 1,237.50 / 1,275. Cash 3,000 − 1,800 = +1,200.
  expect('inventory, falling prices (−20%): FIFO 1,400 / MA 1,350 / LIFO 1,300; LIFO now gives the higher income', prev('inventory', { priceChange: -20 }), {
    fifo: { cogs: 1400, inventory: 400, grossProfit: 1600, taxExpense: 400, netIncome: 1200, operating: 1200 },
    movingAverage: { cogs: 1350, inventory: 450, grossProfit: 1650, taxExpense: 412.5, netIncome: 1237.5, operating: 1200 },
    lifo: { cogs: 1300, inventory: 500, grossProfit: 1700, taxExpense: 425, netIncome: 1275, operating: 1200 },
  });
  // +7%, 150 sold: second batch at $10.70 (1,070). FIFO 1,000 + 50×10.70 = 1,535 / 535; MA round(207,000¢ × 150 ÷ 200) =
  // 155,250¢ = 1,552.50 / 517.50; LIFO 1,070 + 50×10 = 1,570 / 500.
  expect('inventory, +7%: moving average rounds to the cent (1,552.50); FIFO 1,535, LIFO 1,570', prev('inventory', { priceChange: 7 }), {
    fifo: { cogs: 1535, inventory: 535 }, movingAverage: { cogs: 1552.5, inventory: 517.5 }, lifo: { cogs: 1570, inventory: 500 },
  });
  // Everything sold (200 units), tax 0%: every flow expenses the whole 2,070; inventory 0; revenue 4,000; net income 1,930.
  expect('inventory, all 200 units sold at 0% tax: every flow expenses the same 2,070 and leaves no inventory', prev('inventory', { priceChange: 7, unitsSold: 200, taxRate: 0 }), {
    fifo: { cogs: 2070, inventory: 0, netIncome: 1930 }, movingAverage: { cogs: 2070, inventory: 0, netIncome: 1930 }, lifo: { cogs: 2070, inventory: 0, netIncome: 1930 },
  });

  // ---- B. depreciation: a $50,000 machine for cash, 12 months (units of production: of 100,000 expected units).
  // Default (5 years, 10% salvage = 5,000, 25,000 units): SL 45,000 × 12 ÷ 60 = 9,000 (carrying 41,000);
  // DDB max(round(50,000 × 2 × 12 ÷ 60), 45,000 × 12 ÷ 60) = 20,000 (30,000); UoP 45,000 × 25,000 ÷ 100,000 = 11,250 (38,750).
  // Operating cash 0 in each, investing −50,000, cash 50,000.
  expect('depreciation, default: straight line 9,000, double-declining 20,000, units of production 11,250; no cash', prev('depreciation', {}), {
    straightLine: { depreciation: 9000, carrying: 41000, netIncome: -9000, operating: 0, investing: -50000, cash: 50000 },
    decliningBalance: { depreciation: 20000, carrying: 30000, netIncome: -20000, operating: 0, investing: -50000 },
    unitsOfProduction: { depreciation: 11250, carrying: 38750, operating: 0 },
  });
  // 10 years, no salvage: SL 50,000 × 12 ÷ 120 = 5,000; DDB 50,000 × 2 × 12 ÷ 120 = 10,000; UoP 50,000 × 25,000 ÷ 100,000 = 12,500.
  expect('depreciation, 10 years and no salvage: 5,000 / 10,000 / 12,500', prev('depreciation', { life: 10, salvagePct: 0 }), {
    straightLine: { depreciation: 5000, carrying: 45000 }, decliningBalance: { depreciation: 10000, carrying: 40000 }, unitsOfProduction: { depreciation: 12500, carrying: 37500 },
  });
  // 3 years, 40% salvage (20,000), 10,000 units: SL 30,000 × 12 ÷ 36 = 10,000; DDB round(50,000 × 2 × 12 ÷ 36) = 33,333.33,
  // limited to cost − salvage = 30,000 (carrying stops at salvage, 20,000); UoP 30,000 × 10,000 ÷ 100,000 = 3,000.
  expect('depreciation, 3 years and 40% salvage: double-declining stops at salvage (30,000, not 33,333.33)', prev('depreciation', { life: 3, salvagePct: 40, unitsUsed: 10_000 }), {
    straightLine: { depreciation: 10000, carrying: 40000 }, decliningBalance: { depreciation: 30000, carrying: 20000 }, unitsOfProduction: { depreciation: 3000, carrying: 47000 },
  });

  // ---- C. credit losses: $40,000 on credit, estimate, write-off, $30,000 collected, recovery. Opening cash 10,000.
  // Default (5%, 1,500, 500). Allowance: expense 5% × 40,000 = 2,000; allowance 2,000 − 1,500 + 500 = 1,000; gross
  // receivables 40,000 − 1,500 − 30,000 (+500 − 500) = 8,500; net 7,500; net income 40,000 − 2,000 = 38,000; cash 40,500.
  // Direct write-off: expense 1,500 − 500 = 1,000; no allowance; net receivables 8,500; net income 39,000; cash 40,500.
  expect('credit losses, default: allowance expense 2,000 (net receivables 7,500); direct write-off 1,000 (8,500); cash 40,500 in both', prev('creditLosses', {}), {
    allowance: { creditLoss: 2000, netReceivables: 7500, grossReceivables: 8500, allowanceBal: 1000, netIncome: 38000, cash: 40500 },
    directWriteOff: { creditLoss: 1000, netReceivables: 8500, allowanceBal: 0, netIncome: 39000, cash: 40500 },
  });
  // 10%, 3,000 written off, nothing recovered: allowance expense 4,000, allowance left 1,000, gross 7,000, net 6,000,
  // net income 36,000; direct 3,000, net 7,000, net income 37,000; cash 10,000 + 30,000 = 40,000.
  expect('credit losses, 10% and 3,000 written off: 4,000 against 3,000 of expense', prev('creditLosses', { lossRate: 10, writtenOff: 3000, recovered: 0 }), {
    allowance: { creditLoss: 4000, allowanceBal: 1000, grossReceivables: 7000, netReceivables: 6000, netIncome: 36000, cash: 40000 },
    directWriteOff: { creditLoss: 3000, netReceivables: 7000, netIncome: 37000, cash: 40000 },
  });
  expect('credit losses, nothing expected or written off: the two methods agree (net income 40,000)', prev('creditLosses', { lossRate: 0, writtenOff: 0, recovered: 0 }), {
    allowance: { creditLoss: 0, netReceivables: 10000, netIncome: 40000, cash: 40000 }, directWriteOff: { creditLoss: 0, netReceivables: 10000, netIncome: 40000, cash: 40000 },
  });

  // ---- D. revenue: cash received in advance; months provided recognized evenly. Opening cash 10,000.
  // Default (12,000 for 12 months, 3 provided): revenue 12,000 × 3 ÷ 12 = 3,000, liability 9,000; the incorrect column
  // 12,000 and 0. Cash 22,000 in both.
  expect('revenue, default: 3,000 recognized and 9,000 owed; the incorrect column 12,000 at receipt; cash 22,000 in both', prev('revenue', {}), {
    overTime: { revenue: 3000, deferred: 9000, netIncome: 3000, cash: 22000, totalLiabilities: 9000 },
    immediate: { revenue: 12000, deferred: 0, netIncome: 12000, cash: 22000, totalLiabilities: 0 },
  });
  // 9,600 for 12 months, 5 provided: 9,600 × 5 ÷ 12 = 4,000; liability 5,600; cash 10,000 + 9,600 = 19,600.
  expect('revenue, 9,600 and 5 of 12 months: 4,000 recognized, 5,600 owed', prev('revenue', { amount: 9_600, monthsProvided: 5 }), {
    overTime: { revenue: 4000, deferred: 5600, cash: 19600 }, immediate: { revenue: 9600, deferred: 0, cash: 19600 },
  });
  // 1,800 over 7 months, 5 provided: round(180,000¢ × 5 ÷ 7) = round(128,571.43) = 128,571¢ = 1,285.71; liability 514.29.
  expect('revenue, 1,800 over 7 months with 5 provided: 1,285.71 recognized, 514.29 owed', prev('revenue', { amount: 1_800, servicePeriod: 7, monthsProvided: 5 }), {
    overTime: { revenue: 1285.71, deferred: 514.29, cash: 11800 }, immediate: { revenue: 1800, cash: 11800 },
  });
  expect('revenue, the whole service provided: both columns show the full 12,000 and no liability', prev('revenue', { monthsProvided: 12 }), {
    overTime: { revenue: 12000, deferred: 0 }, immediate: { revenue: 12000, deferred: 0 },
  });

  // ---- E. financing: opening cash 100,000 from shares; 50,000 of equipment; 30,000 of services sold for cash.
  // Default (100%, 8%): cash: interest 0, net income 30,000, liabilities 0, equity 130,000, cash 80,000. Borrow 50,000:
  // interest 4,000 paid; net income 26,000; liabilities 50,000; equity 126,000; D/E 50,000 ÷ 126,000 = 0.3968; financing
  // +50,000; operating 30,000 − 4,000 = 26,000; cash 126,000. Shares 50,000: net income 30,000; equity 180,000; cash 130,000.
  expect('financing, default: borrowing costs 4,000 of interest (D/E 0.3968); shares cost none; cash 80,000 / 126,000 / 130,000', prev('financing', {}), {
    cash: { interest: 0, netIncome: 30000, totalLiabilities: 0, debtToEquity: 0, cash: 80000, totalEquity: 130000, financing: 0, investing: -50000 },
    borrow: { interest: 4000, netIncome: 26000, totalLiabilities: 50000, debtToEquity: 0.3968, cash: 126000, totalEquity: 126000, financing: 50000, operating: 26000 },
    equity: { interest: 0, netIncome: 30000, totalLiabilities: 0, debtToEquity: 0, cash: 130000, totalEquity: 180000, financing: 50000 },
  });
  // 50% at 0%: borrow 25,000 with no interest: net income 30,000; liabilities 25,000; D/E 25,000 ÷ 130,000 = 0.1923;
  // cash 105,000. Shares 25,000: equity 155,000; cash 105,000.
  expect('financing, half financed at 0%: the same net income in every column; D/E 0.1923 when borrowed', prev('financing', { share: 50, rate: 0 }), {
    borrow: { interest: 0, netIncome: 30000, totalLiabilities: 25000, debtToEquity: 0.1923, cash: 105000 },
    equity: { netIncome: 30000, totalEquity: 155000, cash: 105000 },
  });
  // 100% at 15%: interest 7,500; net income 22,500; equity 122,500; D/E 50,000 ÷ 122,500 = 0.4082; cash 122,500.
  expect('financing, 100% at 15%: interest 7,500, D/E 0.4082', prev('financing', { rate: 15 }), {
    borrow: { interest: 7500, netIncome: 22500, totalEquity: 122500, debtToEquity: 0.4082, cash: 122500 },
  });

  // ---- F. tax timing: 40,000 of services for cash, 10,000 of costs paid: pre-tax income 30,000.
  // Default (25%, half paid): tax 7,500 in both taxed columns. In full: paid 7,500, payable 0, operating 22,500, cash
  // 122,500. Partly: paid 3,750, payable 3,750, operating 26,250, cash 126,250. No tax: operating 30,000, cash 130,000.
  expect('tax timing, default: expense 7,500 in both; paid 7,500 against 3,750; operating cash 22,500 against 26,250', prev('taxTiming', {}), {
    paidInFull: { taxExpense: 7500, taxPayable: 0, taxPaid: 7500, operating: 22500, pretax: 30000, netIncome: 22500, operatingPreTax: 30000, cash: 122500 },
    partlyPaid: { taxExpense: 7500, taxPayable: 3750, taxPaid: 3750, operating: 26250, netIncome: 22500, operatingPreTax: 30000, cash: 126250 },
    noTax: { taxExpense: 0, taxPayable: 0, taxPaid: 0, operating: 30000, netIncome: 30000, operatingPreTax: 30000, cash: 130000 },
  });
  // 40%, nothing paid during the year: tax 12,000; in full: paid 12,000, operating 18,000; partly: paid 0, payable 12,000,
  // operating 30,000. Net income 18,000 in both.
  expect('tax timing, 40% with nothing paid: payable 12,000 and operating cash 30,000 against 18,000', prev('taxTiming', { rate: 40, paidShare: 0 }), {
    paidInFull: { taxExpense: 12000, taxPaid: 12000, operating: 18000, netIncome: 18000 },
    partlyPaid: { taxExpense: 12000, taxPayable: 12000, taxPaid: 0, operating: 30000, netIncome: 18000 },
  });
  // 25%, 35% paid: round(7,500 × 35 ÷ 100) = 2,625 paid; 4,875 payable; operating 30,000 − 2,625 = 27,375.
  expect('tax timing, 35% of the tax paid: 2,625 paid and 4,875 owed', prev('taxTiming', { paidShare: 35 }), {
    partlyPaid: { taxPaid: 2625, taxPayable: 4875, operating: 27375, taxExpense: 7500 },
  });

  // ---- invariants by kind, over seeded random values: measurement and timing never change cash before tax.
  const rnd = mulberry32(5404);
  const pick = (v: VariableSpec) => v.min + v.step * Math.floor(rnd() * (Math.round((v.max - v.min) / v.step) + 1));
  let samples = 0, valid = 0;
  const kindBad: string[] = [];
  for (let i = 0; i < 240; i++) {
    const d = IDEA_IDS[i % IDEA_IDS.length];
    const D = def(d);
    const values = Object.fromEntries(D.variables(CTX0).map((v) => [v.key, pick(v)]));
    const p = previewExperiment(D, values, D.defaultBaseline(CTX0), CTX0);
    samples++;
    if (!p.ok) continue;
    valid++;
    const cols = p.columns.filter((c) => c.ok) as Extract<Column, { ok: true }>[];
    const same = (k: string) => cols.every((c) => c.figures[k] === cols[0].figures[k]);
    if (d === 'inventory' && !(same('operatingPreTax') && cols.every((c) => (c.figures.cogs ?? 0) + (c.figures.inventory ?? 0) === (cols[0].figures.cogs ?? 0) + (cols[0].figures.inventory ?? 0)))) kindBad.push(`inventory ${JSON.stringify(values)}`);
    if (d === 'depreciation' && !(same('operating') && same('investing') && same('cash'))) kindBad.push(`depreciation ${JSON.stringify(values)}`);
    if ((d === 'creditLosses' || d === 'revenue') && !same('cash')) kindBad.push(`${d} ${JSON.stringify(values)}`);
    if (d === 'taxTiming' && !(same('pretax') && same('operatingPreTax'))) kindBad.push(`tax ${JSON.stringify(values)}`);
    if (d === 'taxTiming') {
      const f = cols.find((c) => c.variant.id === 'paidInFull')!, q = cols.find((c) => c.variant.id === 'partlyPaid')!;
      if (f.figures.taxExpense !== q.figures.taxExpense || (q.figures.operating! - f.figures.operating!) !== (f.figures.taxPaid! - q.figures.taxPaid!)) kindBad.push(`tax timing ${JSON.stringify(values)}`);
    }
    if (d === 'financing' && !same('investing')) kindBad.push(`financing ${JSON.stringify(values)}`);
  }
  say(`over ${samples} seeded settings (${valid} valid): cost flows and depreciation methods leave cash before tax unchanged, counterfactuals leave cash unchanged, tax timing moves operating cash by exactly the tax paid`, kindBad.length === 0 && valid > 150, kindBad.slice(0, 3).join(' | '));

  // ---- invalid assumptions and stale previews.
  const inv = def('inventory');
  const vInv = inv.variables(CTX0);
  say('values outside the bounds, off the step, or not numbers are refused before any evaluation, each with the bound in words',
    validateValues(vInv, { priceChange: 31, unitsSold: 150, taxRate: 25 })[0]?.includes('between −30%'.replace('−', '-')) === true
    && validateValues(vInv, { priceChange: 20, unitsSold: 155, taxRate: 25 })[0]?.includes('steps of 10 units') === true
    && validateValues(vInv, { priceChange: Number.NaN, unitsSold: 150, taxRate: 25 })[0]?.includes('enter a number') === true
    && validateValues(vInv, { priceChange: 20, unitsSold: 150 }).length === 1
    && validateValues(vInv, { priceChange: 20, unitsSold: 150, taxRate: 25 }).length === 0);
  const outOfBounds = previewExperiment(inv, { priceChange: 50, unitsSold: 150, taxRate: 25 }, 'fifo', CTX0);
  say('…so such a preview is invalid, evaluates no column and says why', !outOfBounds.ok && outOfBounds.columns.length === 0 && outOfBounds.errors.length === 1);
  const refused = prev('creditLosses', { lossRate: 2 });
  say('a combination the engine refuses (writing off 1,500 against a 2% allowance of 800) is evaluated and refused with the engine’s reason, not hidden',
    !refused.ok && refused.errors.some((m) => m.includes('Allowance method') && m.includes('$800.00')) && refused.columns.some((c) => c.variant.id === 'directWriteOff' && c.ok));
  say('…a recovery with nothing written off is refused in both columns', !prev('creditLosses', { writtenOff: 0, recovered: 500 }).ok);
  say('…and more months provided than the service period is refused', (() => { const p = prev('revenue', { servicePeriod: 6, monthsProvided: 8 }); return !p.ok && p.errors.some((m) => m.includes('months')); })());
  const fresh = prev('inventory', {});
  const draft0 = fresh.values;
  const lifoApply = decideApply(inv, draft0, fresh, 'lifo', CTX0);
  say('Apply is allowed for the latest valid preview of a GAAP variant, and gives the previewed document', lifoApply.ok && lifoApply.mode === 'replace' && fresh.ok && lifoApply.doc === (fresh.columns.find((c) => c.variant.id === 'lifo') as Extract<Column, { ok: true }>).doc);
  const stale1 = decideApply(inv, { ...draft0, priceChange: 21 }, fresh, 'lifo', CTX0);
  const stale2 = decideApply(inv, draft0, null, 'lifo', CTX0);
  say('a preview for other values than the controls show is stale: Apply is refused until it catches up (also with no preview yet)', !stale1.ok && stale1.reason === 'stale' && !stale2.ok && stale2.reason === 'stale');
  const invalidApply = decideApply(def('creditLosses'), refused.values, refused, 'allowance', CTX0);
  say('an invalid preview can never be applied, even when the last valid preview is still on screen', !invalidApply.ok && invalidApply.reason === 'invalid');

  // ---- comparison only variants are never applicable.
  const comparisonOnly = EXPERIMENT_CATALOGUE.flatMap((d) => d.variants(CTX0).filter((v) => v.standing === 'comparisonOnly' || v.change === 'counterfactual').map((v) => [d, v] as const));
  say('the comparison only variants are exactly the direct write-off and the immediate revenue recognition, each labelled not GAAP',
    comparisonOnly.map(([d, v]) => `${d.id}.${v.id}`).join() === 'creditLosses.directWriteOff,revenue.immediate' && comparisonOnly.every(([, v]) => STANDING_LABEL[v.standing].includes('not GAAP') && /not|incorrect/i.test(v.note)));
  const cmpRefusals = comparisonOnly.map(([d, v]) => { const p = previewExperiment(d, valuesFor(d, CTX0, undefined), d.defaultBaseline(CTX0), CTX0); return decideApply(d, p.values, p, v.id, CTX0); });
  say('…and with a valid, fresh preview, applying either is refused as comparison only', cmpRefusals.every((r) => !r.ok && r.reason === 'comparisonOnly') && comparisonOnly.every(([d, v]) => !isApplicable(d, v)));
  say('the branch and scenario comparisons apply nothing at all', ['branch', 'compareScenario'].every((id) => { const r = decideApply(def(id as ExperimentId), {}, null, 'business', CTX0); return !r.ok && r.reason === 'notApplicable'; }));

  // ---- atomic apply, undo and redo; applying equals entering the same transactions through the forms.
  let s0 = sessionOf(SIMPLE_DOCUMENT);
  s0 = commit(s0, add(SIMPLE_DOCUMENT, 'issueEquity', { amount: 5000 }));
  const d1 = decideApply(inv, draft0, fresh, 'lifo', { doc: s0.doc, scenarios: [] });
  const s1 = d1.ok ? commit(s0, d1.doc) : s0;
  say('applying commits exactly one step: one more undo entry, redo cleared', d1.ok && s1.past.length === s0.past.length + 1 && s1.future.length === 0 && s1.doc === d1.doc);
  const u1 = undo(s1);
  say('…one Undo returns exactly the business before it (the same object), and Redo the applied one', u1.doc === s0.doc && redo(u1).doc === s1.doc);
  const formsBad: string[] = [];
  for (const id of IDEA_IDS) {
    const D = def(id);
    const p = previewExperiment(D, valuesFor(D, CTX0, undefined), D.defaultBaseline(CTX0), CTX0);
    for (const v of D.variants(CTX0).filter((x) => isApplicable(D, x))) {
      const dec = decideApply(D, p.values, p, v.id, CTX0);
      if (!dec.ok) { formsBad.push(`${id}.${v.id}: ${dec.message}`); continue; }
      let rebuilt: LabDocument = { ...dec.doc, transactions: [] };
      for (const tx of dec.doc.transactions) {
        const ctxF = formContext(runOf(rebuilt).final.report, rebuilt.settings.inventoryCostFlow);
        const conv = toTransaction(tx.kind, { ...kindSpec(tx.kind).defaults, ...fromTransaction(tx) }, nextTransactionId(rebuilt), ctxF);
        const r = conv.ok ? addTransaction(rebuilt, conv.tx) : null;
        if (!r || !r.ok) { formsBad.push(`${id}.${v.id} ${tx.kind}`); break; }
        rebuilt = r.doc;
      }
      if (json(runOf(rebuilt).final.report) !== json(runOf(dec.doc).final.report)) formsBad.push(`${id}.${v.id} report differs`);
    }
  }
  say('every applicable variant of every experiment, entered transaction by transaction through the ordinary forms, gives the identical report', formsBad.length === 0, formsBad.slice(0, 3).join(' | '));

  // ---- the student's own business: cost flow (a setting), branches and saved scenarios.
  let units: LabDocument = withTax(SIMPLE_DOCUMENT);
  units = add(units, 'purchaseInventory', { cost: 1000, units: 100, payment: 'cash' });
  units = add(units, 'purchaseInventory', { cost: 1200, units: 100, payment: 'cash' });
  units = add(units, 'sale', { price: 3000, units: 150, payment: 'cash' });
  const UCTX: ExperimentContext = { doc: units, scenarios: [] };
  const bcf = def('businessCostFlow');
  const pb = previewExperiment(bcf, {}, bcf.defaultBaseline(UCTX), UCTX);
  expect('your own recorded purchases and sale under each cost flow: 1,600 / 1,650 / 1,700, the same figures as the inventory experiment', pb, {
    fifo: { cogs: 1600, inventory: 600, taxExpense: 350 }, movingAverage: { cogs: 1650, inventory: 550 }, lifo: { cogs: 1700, inventory: 500 },
  });
  say('…unavailable, with the reason in words, for a business without inventory sold by units', bcf.available(CTX0)?.includes('no inventory sold by units') === true);
  const toLifo = decideApply(bcf, {}, pb, 'lifo', UCTX);
  say('applying LIFO to your business changes only the setting: the very same transactions, as one commit', toLifo.ok && toLifo.mode === 'settings' && toLifo.doc.transactions === units.transactions && toLifo.doc.settings.inventoryCostFlow === 'lifo');
  const unchanged = decideApply(bcf, {}, pb, 'fifo', UCTX);
  say('…and applying the flow it already uses is refused as unchanged', !unchanged.ok && unchanged.reason === 'unchanged');
  const pT2 = previewExperiment(bcf, {}, 'fifo', { doc: TIER2, scenarios: [] });
  const lifoT2 = pT2.columns.find((c) => c.variant.id === 'lifo');
  say('on a business whose write-down lacks LIFO’s inputs, LIFO is shown refused with the engine’s reason while the other flows still compare; it cannot be applied',
    pT2.ok && !!lifoT2 && !lifoT2.ok && lifoT2.reasons.length > 0 && (() => { const r = decideApply(bcf, {}, pT2, 'lifo', { doc: TIER2, scenarios: [] }); return !r.ok && r.reason === 'refused'; })());
  const br = def('branch');
  const BCTX: ExperimentContext = { doc: units, scenarios: [] };
  const pBr = previewExperiment(br, { at: 2 }, 'recorded', BCTX);
  // The branch keeps the two purchases (cash 100,000 − 2,200 = 97,800, no revenue); recorded: cash 100,800, revenue 3,000.
  expect('a branch after #2 keeps the two purchases and leaves out the sale: revenue 0 and cash 97,800 against 3,000 and 100,800', pBr, {
    recorded: { revenue: 3000, cash: 100800 }, branch: { revenue: 0, cash: 97800, netIncome: 0 },
  });
  say('…its explanation names the transactions left out', pBr.ok && pBr.sentences[0].includes('#3'));
  const pBr2 = previewExperiment(br, { at: 2 }, 'branch', BCTX);
  say('…choosing the branch as the baseline reverses every difference', pBr.ok && pBr2.ok && (pBr2.columns.find((c) => c.variant.id === 'recorded') as Extract<Column, { ok: true }>).diff.cash === usd(3000));
  say('…and a branch point past the last transaction is out of bounds', !previewExperiment(br, { at: 3 }, 'recorded', BCTX).ok);

  // Scenario persistence with the branch origin (an optional envelope field).
  const branchDoc = (pBr.columns.find((c) => c.variant.id === 'branch') as Extract<Column, { ok: true }>).doc;
  const list1 = saveScenario([], 'Before the sale', branchDoc, 1000, 'b1', { name: units.name, step: 2 });
  const storeT = memoryStore();
  saveLabScenarios(storeT, list1);
  const backT = loadLabScenarios(storeT);
  say('a saved branch keeps where it came from (business name and step) through storage', backT.scenarios.length === 1 && json(backT.scenarios[0].parent) === json({ name: units.name, step: 2 }) && json(backT.scenarios[0].state) === json(branchDoc));
  const bad = [{ name: '', step: 2 }, { name: 'x', step: 1.5 }, { name: 'x', step: -1 }, { name: 'x', step: 2, extra: 1 }, 'x', { name: 'x', step: 201 }];
  const revBad = reviveScenarios(bad.map((parent, i) => ({ ...list1[0], id: `p${i}`, parent })));
  say('…a malformed origin means the envelope was changed: the scenario is dropped and counted, not repaired', revBad.scenarios.length === 0 && revBad.dropped === bad.length);
  const resaved = saveScenario(backT.scenarios, 'Before the sale', units, 2000, 'b2');
  say('…saving over it without a branch removes the origin, since the state is no longer that branch', resaved.length === 1 && resaved[0].parent === undefined && resaved[0].id === 'b1');
  const SCTX: ExperimentContext = { doc: units, scenarios: backT.scenarios, compareScenarioId: 'b1' };
  const pSc = previewExperiment(def('compareScenario'), {}, 'scenario', SCTX);
  expect('comparing your business with the saved branch: the scenario is the baseline, and the sale accounts for the difference', pSc, {
    scenario: { revenue: 0, cash: 97800 }, business: { revenue: 3000, cash: 100800 },
  });
  say('…the comparison names the shared transactions and the scenario’s origin', pSc.ok && pSc.sentences[0].includes('share their first 2 transactions') && def('compareScenario').variants(SCTX)[0].note.includes('after #2'));
  say('…with no saved scenarios it is unavailable, in words', def('compareScenario').available(CTX0)?.includes('no saved scenarios') === true);

  // Workspace choices: values, baselines, the active experiment and the compared scenario survive a reload; anything
  // malformed falls back to the defaults.
  const prefs: ExperimentPrefs = { active: 'depreciation', values: { depreciation: { life: 7, salvagePct: 20, unitsUsed: 5000 } }, baselines: { inventory: 'lifo' }, compareScenarioId: 'b1' };
  savePersisted(STORAGE_KEYS.accountingExperiments, prefs);
  const loadedPrefs = loadPersisted(STORAGE_KEYS.accountingExperiments, DEFAULT_EXPERIMENT_PREFS, (raw) => reviveExperimentPrefs(raw));
  say('the experiment, its values, the chosen baselines and the compared scenario are saved and read back identically', json(loadedPrefs) === json(prefs));
  const junk = reviveExperimentPrefs({ active: 'nope', values: { inventory: { priceChange: 'x', unitsSold: 150 }, nope: { a: 1 } }, baselines: { inventory: 7 }, compareScenarioId: 5 });
  say('…a malformed stored value keeps only what is well formed', json(junk) === json({ active: null, values: { inventory: { unitsSold: 150 } }, baselines: {}, compareScenarioId: null }) && json(reviveExperimentPrefs('x')) === json(DEFAULT_EXPERIMENT_PREFS));
  const nonFinite = reviveExperimentPrefs({ active: 'inventory', values: { inventory: { priceChange: Number.NaN, unitsSold: Number.POSITIVE_INFINITY, taxRate: 25 } }, baselines: {}, compareScenarioId: null });
  say('…and a value that is not a finite number is dropped, not kept (the reader is strict even for input that did not come from JSON)', json(nonFinite.values) === json({ inventory: { taxRate: 25 } }), json(nonFinite.values));
  say('…a stored value outside a variable’s bounds is replaced by its default; the valid ones are kept', json(valuesFor(inv, CTX0, { priceChange: 99, unitsSold: 40 })) === json({ priceChange: 20, unitsSold: 40, taxRate: 25 }));
  const pBase = prev('inventory', {}, loadedPrefs.baselines.inventory);
  say('…and the stored baseline is the one differences are measured against (FIFO is 100 below LIFO)', pBase.ok && pBase.baseline === 'lifo' && (pBase.columns.find((c) => c.variant.id === 'fifo') as Extract<Column, { ok: true }>).diff.cogs === -10000);
  clearAllPersisted();
  say('“Clear all data” removes the workspace choices too', fakeStorage.getItem(STORAGE_KEYS.accountingExperiments) === null);

  // ---- previews never touch the business: a seeded property test over every experiment.
  const deepFreeze = <T,>(x: T): T => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); for (const v of Object.values(x as object)) deepFreeze(v); } return x; };
  const rich = deepFreeze(structuredClone(TIER2));
  let sess = sessionOf(rich);
  sess = commit(sess, deepFreeze(add(rich, 'payOperatingExpense', { amount: 100 })));
  sess = commit(sess, deepFreeze(add(sess.doc, 'payOperatingExpense', { amount: 200 })));
  sess = undo(sess);
  const frozenSession = deepFreeze(sess);
  const scen = deepFreeze(saveScenario(saveScenario([], 'Earlier', units, 1, 'e1'), 'Branch', branchDoc, 2, 'e2', { name: units.name, step: 2 }));
  const snapshot = json({ s: frozenSession, scen });
  const r2 = mulberry32(5405);
  let actions = 0, threw = '';
  const ctxs: ExperimentContext[] = [{ doc: frozenSession.doc, scenarios: scen, compareScenarioId: 'e2' }, { doc: deepFreeze(units), scenarios: scen, compareScenarioId: null }];
  try {
    for (let i = 0; i < 400; i++) {
      const ctx = ctxs[i % 2];
      const D = EXPERIMENT_CATALOGUE[Math.floor(r2() * EXPERIMENT_CATALOGUE.length)];
      const vars = D.variables(ctx);
      const vals: Record<string, number> = {};
      for (const v of vars) {
        const roll = r2();
        vals[v.key] = roll < 0.75 ? v.min + v.step * Math.floor(r2() * (Math.round((v.max - v.min) / v.step) + 1)) : roll < 0.85 ? v.max + v.step : roll < 0.95 ? v.min + v.step / 2 : Number.NaN;
      }
      const variants = D.variants(ctx);
      const base = variants[Math.floor(r2() * variants.length)]?.id ?? 'x';
      const p = previewExperiment(D, vals, base, ctx);
      // Decide (never commit) for a random variant, with the controls sometimes moved on since the preview.
      const target = variants[Math.floor(r2() * variants.length)]?.id ?? 'x';
      decideApply(D, r2() < 0.3 ? { ...vals, z: 1 } : vals, r2() < 0.1 ? null : p, target, ctx);
      valuesFor(D, ctx, r2() < 0.5 ? vals : undefined);
      actions++;
    }
  } catch (e) { threw = String(e); }
  say(`${actions} seeded previews, baseline changes and Apply decisions (none committed) over every experiment leave the session, its undo and redo history and the saved scenarios exactly as they were`,
    threw === '' && json({ s: frozenSession, scen }) === snapshot && frozenSession.past.length === 1 && frozenSession.future.length === 1, threw);

  // ---- explanations: figures from the reports, the banned words absent, every experiment explained at its defaults.
  const BANNED = /\b(healthy|strong|weak|safe|risky|bankrupt|buy|sell|always|never|better|worse|good|bad|improve[sd]?|optimal|best|worst)\b/i;
  const allSentences: string[] = [];
  for (const id of IDEA_IDS) for (const vals of [{}, { priceChange: -20, life: 3, lossRate: 10, monthsProvided: 12, share: 50, rate: 15 }]) {
    const D = def(id);
    const p = previewExperiment(D, { ...valuesFor(D, CTX0, undefined), ...Object.fromEntries(Object.entries(vals).filter(([k]) => D.variables(CTX0).some((v) => v.key === k))) }, D.defaultBaseline(CTX0), CTX0);
    if (p.ok) allSentences.push(...p.sentences);
  }
  const noExplain = IDEA_IDS.filter((id) => { const p = prev(id, {}); return !p.ok || p.sentences.length < 2; });
  say('every experiment explains the relationship in at least two sentences at its defaults', noExplain.length === 0, noExplain.join());
  say('no explanation uses a judging or advice word (healthy, strong, safe, risky, better, worse, buy, sell, always, never …)', allSentences.length > 20 && allSentences.every((x) => !BANNED.test(x)), allSentences.find((x) => BANNED.test(x)));
  const fresh2 = prev('taxTiming', {});
  say('the figures quoted in the tax explanation are the report’s: 7,500 of expense and the 3,750 difference in operating cash', fresh2.ok && fresh2.sentences.join(' ').includes('$7,500.00') && fresh2.sentences.join(' ').includes('$3,750.00'));
  say('the measurement explanations state that cash is unchanged; the financing one that the difference is real activity',
    prev('inventory', {}).ok && (prev('inventory', {}) as { sentences: string[] }).sentences.some((x) => x.includes('moves no cash'))
    && (prev('depreciation', {}) as { sentences: string[] }).sentences.some((x) => x.includes('moves no cash'))
    && (prev('financing', {}) as { sentences: string[] }).sentences.some((x) => x.includes('real economic difference')));
  say('each experiment discloses formulas, assumptions and definitions, and LIFO’s IFRS and conformity limits are stated',
    EXPERIMENT_CATALOGUE.every((d) => d.details.formulas.length > 0 && d.details.assumptions.length > 0 && d.details.definitions.length > 0)
    && inv.details.assumptions.join(' ').includes('IFRS') && inv.details.assumptions.join(' ').includes('472(c)'));

  // ---- rendered workspace (server markup) and separation.
  const markup = (p: Partial<ExperimentPrefs>, doc: LabDocument = SIMPLE_DOCUMENT, scenarios: LabScenario[] = []) => renderToStaticMarkup(createElement(ExperimentWorkspace, {
    doc, scenarios, prefs: { ...DEFAULT_EXPERIMENT_PREFS, ...p }, onPrefs: () => {}, onApply: () => {}, onSaveBranch: () => {}, onClose: () => {},
    walkthrough: { report: runOf(doc).final.report, opening: runOf(doc).final.report, activeId: null, message: null, onStart: () => {}, onLeave: () => {}, onFill: () => {} },
  }));
  const m1 = markup({});
  say('the workspace opens on an experiment with the preview labelled as not recorded and the baseline named', m1.includes('Preview: not recorded.') && m1.includes('Compared with: <!-- -->FIFO') || (m1.includes('Preview: not recorded.') && m1.includes('FIFO')));
  say('…each assumption has a labelled slider with its value in words and an exact number field', (m1.match(/type="range"/g) ?? []).length === 3 && m1.includes('aria-valuetext="20%"') && m1.includes('aria-label="Change in purchase price, exact value in percent"'));
  say('…only the primary assumptions and figures are open; the rest sit behind “More assumptions” and “Show all figures”', m1.includes('More assumptions (1)') && m1.includes('Show all figures (9)') && (m1.match(/data-output=/g) ?? []).length === 4);
  say('…formulas, assumptions and definitions are behind closed disclosures', ['About these columns', 'How it is calculated', 'Assumptions', 'Definitions'].every((x) => m1.includes(`<summary>${x}</summary>`)) && !/<details open/.test(m1));
  const m2 = markup({ active: 'creditLosses' });
  say('the direct write-off column is labelled comparison only, not GAAP, and is not offered for Apply', m2.includes('Comparison only, not GAAP') && m2.includes('Direct write-off: comparison only') && !/<option value="directWriteOff"/.test(m2.split('Apply to your business')[1] ?? ''));
  const m3 = markup({ active: 'revenue' });
  say('the immediate revenue column is labelled incorrect and counterfactual', m3.includes('All at receipt (incorrect)') && m3.includes('Counterfactual comparison'));
  const m4 = markup({ active: 'branch' }, units);
  say('the branch offers saving as a scenario and no Apply', m4.includes('Save branch as a scenario') && !m4.includes('Apply to your business'));
  say('the business experiments say why they are unavailable instead of showing empty figures', markup({ active: 'businessCostFlow' }).includes('no inventory sold by units'));
  say('the guided walk-throughs of Phase 5D stay one choice away', m1.includes('Guided walk-throughs'));
  const fw = readFileSync('src/lib/accountingLab/experimentFramework.ts', 'utf8');
  const ws = readFileSync('src/components/accounting/ExperimentWorkspace.tsx', 'utf8');
  say('the framework never commits, saves, or touches storage; the workspace never records a transaction or a scenario itself',
    !/\bcommit\(|saveScenario\(|localStorage|onSession/.test(fw) && !/\bcommit\(|addTransaction|replaceTransaction|saveScenario\(|localStorage/.test(ws));
}

// ------------------------------------------------------------------
// U  financial analysis (Phase 5E.4B; ANALYSIS_SPEC §3; ACCOUNTING_LAB_SPEC §20).
// Hand derivations are in ACCOUNTING_LAB_SPEC §20.3. Amounts below are in dollars unless noted.
console.log('U  financial analysis (5E.4B)');
h.section('U  financial analysis (5E.4B)');
{
  const usd = (d: number) => Math.round(d * 100);
  const close = (x: number | null, y: number, tol = 1e-12) => x !== null && Math.abs(x - y) <= tol * Math.max(1, Math.abs(y));
  const metric = (ms: LabMetric[], k: string) => ms.find((m) => m.key === k)!;

  // The benchmark business: the simple company (100,000 of shares) with income tax at 25%.
  let B: LabDocument = withTax(SIMPLE_DOCUMENT);
  B = add(B, 'borrow', { amount: 40000, classification: 'noncurrent', annualRate: 0.1 });                                  // #1
  B = add(B, 'purchaseEquipment', { cost: 48000, salvage: 0, usefulLifeYears: 4, method: 'straightLine', payment: 'cash' }); // #2
  B = add(B, 'purchaseInventory', { cost: 30000, payment: 'account' });                                                      // #3
  B = add(B, 'sale', { price: 50000, costOfGoods: 20000, payment: 'credit' });                                               // #4
  B = add(B, 'collectReceivable', { amount: 35000 });                                                                        // #5
  B = add(B, 'paySupplier', { amount: 18000 });                                                                              // #6
  B = add(B, 'depreciate', { assetId: 't2', months: 12 });                                                                   // #7
  B = add(B, 'accrueInterest', { loanId: 't1', principal: 40000, months: 12, settlement: 'accrued' });                       // #8
  B = add(B, 'payOperatingExpense', { amount: 6000 });                                                                       // #9
  B = add(B, 'dividend', { amount: 3000, settlement: 'declared' });                                                          // #10
  B = add(B, 'payIncomeTax', { amount: 1000 });                                                                              // #11
  const BR = runOf(B);
  const bEnd = reportAt(BR, 11), bOpen = reportAt(BR, 0);
  say('the benchmark business matches the hand derivation: net income 6,000, cash 102,000, assets 163,000 = liabilities 60,000 + equity 103,000',
    bEnd.incomeStatement.netIncome === usd(6000) && bEnd.cashFlow.closingCash === usd(102000) && bEnd.balanceSheet.totalAssets === usd(163000)
    && bEnd.balanceSheet.totalLiabilities === usd(60000) && bEnd.balanceSheet.totalEquity === usd(103000));

  // ---- metrics
  const M = labMetrics(bEnd, bOpen);
  const expected: Record<string, number> = {
    grossMargin: 30000 / 50000, operatingMargin: 12000 / 50000, netMargin: 6000 / 50000, roa: 6000 / 163000, roe: 6000 / 103000,
    currentRatio: 127000 / 20000, quickRatio: 117000 / 20000, cashRatio: 102000 / 20000, debtToEquity: 40000 / 103000, debtToAssets: 40000 / 163000,
    interestCoverage: 12000 / 4000, fcfMargin: (10000 - 48000) / 50000, cashConversion: 10000 / 6000, assetTurnover: 50000 / 163000,
    roaAverage: 6000 / 131500, roeAverage: 6000 / 101500, assetTurnoverAverage: 50000 / 131500,
  };
  const bad = Object.entries(expected).filter(([k, v]) => !(metric(M, k).state === 'available' && close(metric(M, k).value, v))).map(([k]) => `${k}=${metric(M, k).value}`);
  say('every ratio of the benchmark business equals its hand-derived value (margins 60% / 24% / 12%, current 6.35, quick 5.85, cash 5.10, D/E 0.3883, coverage 3.00, averages on 131,500 and 101,500)', bad.length === 0, bad.join(' '));
  say('…working capital 107,000, operating cash flow 10,000 and free cash flow −38,000, in cents',
    metric(M, 'workingCapital').value === usd(107000) && metric(M, 'operatingCashFlow').value === usd(10000) && metric(M, 'freeCashFlow').value === usd(-38000));
  say('…displayed as Vantage writes them (60.0%, 6.35×), and labelled with their basis: flow, balance at this point, or the average of the opening and this point',
    metric(M, 'grossMargin').display === '60.0%' && metric(M, 'currentRatio').display === '6.35×' && metric(M, 'roeAverage').basis === 'flowOverAverage' && metric(M, 'roe').basis === 'flowOverEnding' && metric(M, 'currentRatio').basis === 'endingOverEnding');
  say('no metric carries a rating, a verdict or a guideline: the Lab metric has no such field',
    M.every((m) => !('health' in m) && !('verdict' in m)) && !/\b(health|verdict|bands)\??\s*:/.test(readFileSync('src/lib/accountingLab/financialAnalysis.ts', 'utf8')));
  // The Vantage formulas are reused: at every point of the benchmark, Vantage's value is exactly numerator ÷ denominator.
  let mismatch = '';
  for (let k = 0; k <= 11; k++) {
    const r = reportAt(BR, k), ms = labMetrics(r, bOpen);
    for (const spec of RATIOS) {
      const m = metric(ms, spec.key);
      if (m.state === 'available' && m.value !== spec.numerator.read(r) / spec.denominator.read(r)) mismatch += `${spec.key}@${k} `;
    }
  }
  say('the reused Vantage formulas agree with the Lab’s numerator and denominator at every point (so decomposition explains the same ratio)', mismatch === '', mismatch);
  const MO = labMetrics(bOpen, bOpen);
  say('at the opening (no activity) margins, interest coverage and cash conversion are not defined, and the current ratio has no current liabilities',
    ['grossMargin', 'operatingMargin', 'netMargin', 'fcfMargin', 'cashConversion', 'currentRatio', 'interestCoverage'].every((k) => metric(MO, k).state === 'nd')
    && metric(MO, 'grossMargin').reason === 'Revenue is zero, so a margin is not defined.' && metric(MO, 'roe').value === 0);
  // Value states the Lab produces.
  let neg: LabDocument = SIMPLE_DOCUMENT;
  neg = add(neg, 'purchaseInventory', { cost: 30000, payment: 'account' });
  neg = add(neg, 'payOperatingExpense', { amount: 120000 });
  const NR = runOf(neg), negM = labMetrics(reportAt(NR, 2), reportAt(NR, 0));
  say('negative equity (−20,000): return on equity and debt to equity are not meaningful, with Vantage’s reason; the average-equity return too',
    metric(negM, 'roe').state === 'nm' && metric(negM, 'roe').reason === NEGATIVE_EQUITY_REASON && metric(negM, 'debtToEquity').state === 'nm' && metric(negM, 'roeAverage').state === 'nm');
  say('…a loss makes cash conversion not meaningful; negative cash still gives a cash ratio (−20,000 ÷ 30,000 = −0.67), stated, not rated',
    metric(negM, 'cashConversion').state === 'nm' && close(metric(negM, 'cashRatio').value, -2 / 3) && metric(negM, 'netMargin').state === 'nd');
  const zeroRate = add(SIMPLE_DOCUMENT, 'borrow', { amount: 10000, classification: 'noncurrent', annualRate: 0 });
  const zm = labMetrics(runOf(zeroRate).final.report, runOf(zeroRate).initial.report);
  say('a loan with no interest recorded: coverage is not defined, with the Lab’s reason instead of Vantage’s “check the figure”',
    metric(zm, 'interestCoverage').state === 'nd' && /No interest expense has been recorded/.test(metric(zm, 'interestCoverage').reason ?? '') && !/check the figure/.test(metric(zm, 'interestCoverage').reason ?? ''));
  say('the excluded measures are listed with reasons: multiples (no market), ROIC (tax assumption), days (no dates), growth, scores, industry benchmarks',
    EXCLUDED_METRICS.length === 6 && ['multiples', 'invested capital', 'Days', 'Growth', 'scores', 'benchmarks'].every((w) => EXCLUDED_METRICS.some((x) => x.label.includes(w))));
  const adapter = labCompanyInput(bEnd);
  say('the adapter maps the report to Vantage’s input in cents, with debt as notes payable, capex as cash spent on equipment, and no market fields',
    adapter.totalDebt === usd(40000) && adapter.capex === usd(48000) && adapter.inventory === usd(10000) && adapter.interestExpense === usd(4000)
    && adapter.depreciationAmortization === usd(12000) && adapter.sharePrice === null && adapter.sharesOutstanding === null);

  // ---- attribution
  const niAtt = attributeFigure(BR, 0, 11, 'netIncome');
  say('net income by step: the sale +22,500, depreciation −9,000, interest −3,000, the expense −4,500, each after tax; the rest zero',
    json(niAtt.steps.map((s) => s.change)) === json([0, 0, 0, 22500, 0, 0, -9000, -3000, -4500, 0, 0].map(usd)));
  say('…the part from the engine’s income tax entry is shown with the transaction that caused it (−7,500, +3,000, +1,000, +1,500)',
    json(niAtt.steps.map((s) => s.taxPart)) === json([0, 0, 0, -7500, 0, 0, 3000, 1000, 1500, 0, 0].map(usd)));
  const cashAtt = attributeFigure(BR, 0, 11, 'cash');
  say('cash by step: +40,000, −48,000, 0, 0, +35,000, −18,000, 0, 0, −6,000, 0, −1,000; the tax entry never moves cash',
    json(cashAtt.steps.map((s) => s.change)) === json([40000, -48000, 0, 0, 35000, -18000, 0, 0, -6000, 0, -1000].map(usd)) && cashAtt.steps.every((s) => s.taxPart === 0));
  const part = attributeFigure(BR, 3, 9, 'netIncome');
  say('from an explicit baseline (after #3) to #9: start 0, end 6,000, only steps #4 to #9 counted',
    part.start === 0 && part.end === usd(6000) && json(part.steps.map((s) => s.step)) === json([4, 5, 6, 7, 8, 9]));
  say('…an invalid range is refused in words (baseline after the current point, beyond the last transaction, not whole)',
    validRange(11, 5, 3) !== null && validRange(11, 0, 12) !== null && validRange(11, 0.5, 3) !== null && validRange(11, 2, 2) === null);
  let idOk = true;
  for (let k = 1; k <= 11; k++) { const x = identityAt(BR, k); if (x.assets !== x.liabilities + x.equity) idOk = false; }
  say('the accounting identity holds at every step: the change in assets equals the change in liabilities plus equity', idOk);

  // Seeded documents for the closure properties.
  const KINDS: [TransactionKind, () => FormValues][] = [];
  const r3 = mulberry32(5406);
  const amt = (lo: number, hi: number) => Math.round(lo + r3() * (hi - lo));
  KINDS.push(['sale', () => ({ price: amt(1000, 40000), costOfGoods: amt(0, 900), payment: r3() < 0.5 ? 'credit' : 'cash' })]);
  KINDS.push(['purchaseInventory', () => ({ cost: amt(500, 20000), payment: r3() < 0.5 ? 'account' : 'cash' })]);
  KINDS.push(['collectReceivable', () => ({ amount: amt(100, 5000) })]);
  KINDS.push(['paySupplier', () => ({ amount: amt(100, 5000) })]);
  KINDS.push(['payOperatingExpense', () => ({ amount: amt(100, 30000) })]);
  KINDS.push(['borrow', () => ({ amount: amt(1000, 50000), classification: r3() < 0.5 ? 'current' : 'noncurrent', annualRate: 0.07 })]);
  KINDS.push(['issueEquity', () => ({ amount: amt(1000, 30000) })]);
  KINDS.push(['purchaseEquipment', () => ({ cost: amt(1000, 40000), salvage: 0, usefulLifeYears: 5, method: 'straightLine', payment: 'cash' })]);
  KINDS.push(['dividend', () => ({ amount: amt(100, 8000), settlement: r3() < 0.5 ? 'declared' : 'paid' })]);
  KINDS.push(['repurchaseShares', () => ({ amount: amt(100, 5000) })]);
  KINDS.push(['payIncomeTax', () => ({ amount: amt(10, 2000) })]);
  KINDS.push(['receiveAdvance', () => ({ amount: amt(1000, 20000), coverageMonths: 12 })]);
  const seeded: LabDocument[] = [];
  for (let s = 0; s < 40; s++) {
    let doc: LabDocument = r3() < 0.6 ? withTax(SIMPLE_DOCUMENT, 0.21) : SAMPLE_BUSINESS_DOCUMENT;
    for (let i = 0; i < 14; i++) {
      const [kind, vals] = KINDS[Math.floor(r3() * KINDS.length)];
      const res = addTransaction(doc, form(doc, kind, vals()));
      if (res.ok) doc = res.doc;
    }
    seeded.push(doc);
  }
  seeded.push(B, neg, TIER2);
  let closureBad = '', taxBad = '', pairs = 0;
  for (const doc of seeded) {
    const run = runOf(doc), n = doc.transactions.length;
    for (let t = 0; t < 3; t++) {
      const from = Math.floor(r3() * (n + 1)), to = from + Math.floor(r3() * (n - from + 1));
      pairs++;
      for (const f of FIGURES) {
        const a = attributeFigure(run, from, to, f.key);
        if (a.start + a.steps.reduce((s, x) => s + x.change, 0) !== a.end) closureBad += `${doc.name}:${f.key}:${from}-${to} `;
      }
      const ni = attributeFigure(run, from, to, 'netIncome'), pt = attributeFigure(run, from, to, 'pretaxIncome');
      if (ni.steps.some((s, i) => s.change - (s.taxPart ?? 0) !== pt.steps[i].change)) taxBad += `${doc.name}:${from}-${to} `;
    }
  }
  say(`attribution closes exactly for all ${FIGURES.length} figures over ${pairs} seeded ranges of ${seeded.length} businesses (seed 5406): baseline + Σ steps = current, to the cent`, closureBad === '', closureBad.slice(0, 200));
  say('…and for net income, each step less its tax part is exactly the step’s change in pre-tax income', taxBad === '', taxBad.slice(0, 200));

  // ---- ratio decomposition
  const ex = splitRatio(100000, 50000, 120000, 80000);
  say('the specification’s example: 2.00 → 1.50 splits into a numerator effect of +0.40 and a denominator effect of −0.90 (total −0.50)',
    close(ex.numeratorEffect, 0.4) && close(ex.denominatorEffect, -0.9) && close(ex.total, -0.5) && close(ex.numeratorEffect + ex.denominatorEffect, ex.total));
  const cr = ratioSpec('currentRatio')!;
  const dec = decompose(cr, reportAt(BR, 3), bEnd, bOpen, bOpen);
  say('the current ratio from #3 (122,000 ÷ 30,000 = 4.07) to now (6.35): numerator +0.1667, denominator +2.1167, total +2.2833',
    dec.ok && close(dec.r0, 122000 / 30000) && close(dec.r1, 6.35) && close(dec.numeratorEffect, 5000 / 30000) && close(dec.denominatorEffect, 127000 * (1 / 20000 - 1 / 30000)) && close(dec.numeratorEffect + dec.denominatorEffect, dec.total));
  const decOpen = decompose(cr, bOpen, bEnd, bOpen, bOpen), decMargin = decompose(ratioSpec('netMargin')!, bOpen, bEnd, bOpen, bOpen);
  say('no decomposition from the opening: no current liabilities there, and no revenue for a margin (each refused in words)',
    !decOpen.ok && /not defined/.test(decOpen.reason) && !decMargin.ok && /Revenue is zero/.test(decMargin.reason));
  const decNeg = decompose(ratioSpec('roe')!, reportAt(NR, 0), reportAt(NR, 2), reportAt(NR, 0), reportAt(NR, 0));
  say('…none across negative equity (return on equity is not meaningful at the current point)', !decNeg.ok && /not meaningful/.test(decNeg.reason));
  const flip = decompose({ ...cr, denominator: { label: 'Cash', read: (r: Report) => r.cashFlow.closingCash } }, reportAt(NR, 0), reportAt(NR, 2), reportAt(NR, 0), reportAt(NR, 0));
  const flip2 = decompose({ ...cr, denominator: { label: 'Cash', read: (r: Report) => r.cashFlow.closingCash } }, reportAt(NR, 1), reportAt(NR, 2), reportAt(NR, 0), reportAt(NR, 0));
  say('…and none when the denominator changes sign between the two points, even if each ratio exists',
    (!flip.ok && /changes sign/.test(flip.reason)) || (!flip2.ok && /changes sign/.test(flip2.reason)), json([flip, flip2]));
  const toZero = runOf(add(SIMPLE_DOCUMENT, 'purchaseEquipment', { cost: 100000, salvage: 0, usefulLifeYears: 5, method: 'straightLine', payment: 'cash' }));
  const zeroD = decompose({ ...ratioSpec('debtToAssets')!, denominator: { label: 'Cash', read: (r: Report) => r.cashFlow.closingCash } }, reportAt(toZero, 0), reportAt(toZero, 1), reportAt(toZero, 0), reportAt(toZero, 0));
  say('…and none when the denominator is zero at the current point (all cash spent on equipment), whatever the ratio’s own state says',
    !zeroD.ok && /is zero at one of the two points/.test(zeroD.reason), json(zeroD));
  let decBad = '', decN = 0;
  for (const doc of seeded) {
    const run = runOf(doc), n = doc.transactions.length, op = reportAt(run, 0);
    for (let t = 0; t < 3; t++) {
      const from = Math.floor(r3() * (n + 1)), to = Math.floor(r3() * (n + 1));
      for (const spec of RATIOS) {
        const d = decompose(spec, reportAt(run, from), reportAt(run, to), op, op);
        if (!d.ok) continue;
        decN++;
        const scale = Math.max(1, Math.abs(d.r0), Math.abs(d.r1));
        if (Math.abs(d.numeratorEffect + d.denominatorEffect - d.total) > 1e-9 * scale || Math.abs(d.total - (d.r1 - d.r0)) > 1e-12 * scale) decBad += `${spec.key} `;
      }
    }
  }
  say(`decomposition closes on ${decN} seeded ratio changes: numerator effect + denominator effect = updated − original`, decN > 300 && decBad === '', `${decN} ${decBad.slice(0, 200)}`);
  const seq = sequentialRatio(BR, 3, 11, cr);
  say('the order-dependent sequence (recorded order) adds up to the same total, and is refused where the ratio does not exist (from the opening)',
    seq.ok && close(seq.points.reduce((s, p) => s + p.change, 0), 6.35 - 122000 / 30000, 1e-9) && !sequentialRatio(BR, 0, 11, cr).ok);
  say('the decomposition states its order and that the other order gives different terms', /Numerator first/.test(DECOMPOSITION_NOTE) && /different terms/.test(DECOMPOSITION_NOTE));

  // ---- bridges
  const bc = bridge(BR, 0, 11, 'cash');
  say('cash bridge: 100,000 + receipts 35,000 − suppliers 18,000 − expenses 6,000 − tax 1,000 − equipment 48,000 + borrowing 40,000 = 102,000',
    bc.reconciles && bc.start === usd(100000) && bc.end === usd(102000) && json(bc.rows.map((r) => r.amount).sort((p, q) => p - q)) === json([-48000, -18000, -6000, -1000, 35000, 40000].map(usd)));
  const bn = bridge(BR, 0, 11, 'netIncomeToOperatingCash');
  say('net income to operating cash: 6,000 + depreciation 12,000 − receivables 15,000 − inventory 10,000 + payables 12,000 + interest payable 4,000 + tax payable 1,000 = 10,000',
    bn.reconciles && bn.start === usd(6000) && bn.end === usd(10000) && json(bn.rows.map((r) => r.amount).sort((p, q) => p - q)) === json([-15000, -10000, 1000, 4000, 12000, 12000].map(usd)));
  const be = bridge(BR, 0, 11, 'equity');
  say('equity bridge: 100,000 + net income 6,000 − dividends 3,000 = 103,000 (no shares or treasury stock moved)',
    be.reconciles && be.start === usd(100000) && be.end === usd(103000) && json(be.rows.map((r) => r.amount)) === json([6000, -3000].map(usd)));
  const bw = bridge(BR, 0, 11, 'workingCapital');
  say('working capital bridge: 100,000 → 107,000 by account (cash +2,000, receivables +15,000, inventory +10,000, payables −12,000, interest −4,000, tax −1,000, dividends −3,000)',
    bw.reconciles && bw.start === usd(100000) && bw.end === usd(107000) && json(bw.rows.map((r) => r.amount).sort((p, q) => p - q)) === json([-12000, -4000, -3000, -1000, 2000, 10000, 15000].map(usd)));
  const bt = bridge(BR, 0, 11, 'netIncomeByTransaction');
  say('net income by transaction, largest first: #4 +22,500, #7 −9,000, #9 −4,500, #8 −3,000, each with its tax part',
    bt.reconciles && json(bt.rows.map((r) => [r.step, r.amount])) === json([[4, usd(22500)], [7, usd(-9000)], [9, usd(-4500)], [8, usd(-3000)]]) && bt.rows[0].taxPart === usd(-7500));
  let tr: LabDocument = SIMPLE_DOCUMENT;
  tr = add(tr, 'repurchaseShares', { amount: 10000 });
  tr = add(tr, 'reissueTreasuryShares', { cost: 4000, proceeds: 3000 });
  tr = add(tr, 'reissueTreasuryShares', { cost: 2000, proceeds: 3000 });
  const bTr = bridge(runOf(tr), 0, 3, 'equity');
  const trRow = (s: string) => bTr.rows.find((r) => r.label.startsWith(s))?.amount;
  say('treasury stock in the equity bridge: bought 10,000, reissued below cost (1,000 charged to retained earnings) and above cost: 100,000 → 96,000',
    bTr.reconciles && bTr.end === usd(96000) && trRow('Treasury stock') === usd(-3000) && trRow('Treasury shares reissued below cost') === usd(-1000), json(bTr.rows));
  let bridgeBad = '', bridgeN = 0;
  for (const doc of [...seeded, tr, TIER1, RICH]) {
    const run = runOf(doc), n = doc.transactions.length;
    for (let t = 0; t < 3; t++) {
      const from = Math.floor(r3() * (n + 1)), to = from + Math.floor(r3() * (n - from + 1));
      for (const b of BRIDGES) { bridgeN++; const x = bridge(run, from, to, b.id); if (!x.reconciles || x.start + x.rows.reduce((t, r) => t + r.amount, 0) !== x.end) bridgeBad += `${doc.name}:${b.id}:${from}-${to} `; }
    }
  }
  say('a bridge’s own “reconciles” flag is the sum, not a constant: an equity bridge with its dividend row removed would not close',
    (() => { const x = bridge(BR, 0, 11, 'equity'); return x.start + x.rows.slice(0, -1).reduce((t, r) => t + r.amount, 0) !== x.end && x.reconciles && /reconciles: start \+ sum === end/.test(readFileSync('src/lib/accountingLab/financialAnalysis.ts', 'utf8')); })());
  say(`all six bridges reconcile exactly in ${bridgeN} seeded cases, including opening equity adjustments (the sample business) and Tier 1 and 2 activity`, bridgeBad === '', bridgeBad.slice(0, 200));
  let stmtBad = '';
  for (const doc of seeded) {
    const run = runOf(doc), n = doc.transactions.length, end = reportAt(run, n);
    if (bridge(run, 0, n, 'cash').end !== end.cashFlow.closingCash || bridge(run, 0, n, 'equity').end !== end.balanceSheet.totalEquity
      || bridge(run, 0, n, 'retainedEarnings').end !== end.retainedEarnings.closing || bridge(run, 0, n, 'netIncomeToOperatingCash').end !== end.cashFlow.operatingIndirect.total) stmtBad += doc.name;
  }
  say('…and each bridge ends on the statement’s own figure (closing cash, total equity, closing retained earnings, operating cash flow)', stmtBad === '');

  // ---- interpretation
  const fx = (doc: LabDocument, from = 0, to = doc.transactions.length) => { const run = runOf(doc); return findings({ a: reportAt(run, from), b: reportAt(run, to), opening: reportAt(run, 0) }); };
  const ids = (fs: Finding[]) => fs.map((f) => f.id);
  const fB = fx(B);
  say('the benchmark business: financing above operations, receivables and inventory rose, tax partly unpaid, depreciation, and profit and cash, in priority order',
    json(ids(fB)) === json(['financingOverOperations', 'receivablesRose', 'inventoryRose', 'taxTiming', 'noncashExpenses', 'profitAndCash']), json(ids(fB)));
  const recv = fB.find((f) => f.id === 'receivablesRose')!;
  say('“Receivables increased and absorbed operating cash”: the relationship is stated; collection is named as something the Lab does not model; no claim about the customers',
    recv.parts.some((p) => p.kind === 'relationship' && p.text.startsWith('Receivables increased and absorbed operating cash')) && recv.parts.some((p) => p.kind === 'needed' && /does not model/.test(p.text))
    && !fB.some((f) => f.parts.some((p) => /customers are|financially|insolven|unable to pay/i.test(p.text))));
  const tx = fB.find((f) => f.id === 'taxTiming')!;
  say('tax: expense 2,000 and paid 1,000; the 1,000 unpaid is payable, and the tax is called simplified', tx.parts[0].text === 'Income tax expense was $2,000.00; taxes paid were $1,000.00.' && /\$1,000\.00 not yet paid/.test(tx.parts[1].text) && /simplified/.test(tx.parts[2].text));
  let p1: LabDocument = SIMPLE_DOCUMENT;
  p1 = add(p1, 'purchaseInventory', { cost: 6000, payment: 'cash' });
  p1 = add(p1, 'sale', { price: 10000, costOfGoods: 6000, payment: 'credit' });
  const fP = fx(p1), pw = fP.find((f) => f.id === 'profitWithoutCash');
  say('profit of 4,000 with 6,000 of operating cash used: the rule fires and names receivables (10,000) as the largest absorber',
    !!pw && pw.parts[0].text === 'Net income was $4,000.00 while operating activities used $6,000.00.' && pw.parts[1].text === 'Receivables increased by $10,000.00 and absorbed that much operating cash.');
  say('…but not where operating cash is positive (the benchmark), nor for a loss', !ids(fB).includes('profitWithoutCash') && !ids(fx(neg)).includes('profitWithoutCash'));
  const fN = fx(neg);
  say('cash −20,000 with every check holding: negative cash (not an accounting error), negative equity and a net loss, first',
    json(ids(fN).slice(0, 3)) === json(['negativeCash', 'negativeEquity', 'netLoss']) && /not an accounting error/.test(fN[0].parts[1].text));
  let ic: LabDocument = SIMPLE_DOCUMENT;
  ic = add(ic, 'borrow', { amount: 100000, classification: 'noncurrent', annualRate: 0.1 });
  ic = add(ic, 'accrueInterest', { loanId: 't1', principal: 100000, months: 12, settlement: 'accrued' });
  const fI = fx(ic).find((f) => f.id === 'interestNotCovered');
  say('operating income 0 against interest 10,000: “did not cover”, a fact; serviceability is named as unknown, not predicted',
    !!fI && fI.parts[0].text === 'Operating income of $0.00 did not cover interest expense of $10,000.00.' && /does not forecast/.test(fI.parts[2].text) && !ids(fB).includes('interestNotCovered'));
  const dv = add(SIMPLE_DOCUMENT, 'dividend', { amount: 5000, settlement: 'declared' });
  const fD = fx(dv).find((f) => f.id === 'dividendsOverIncome');
  say('dividends of 5,000 with no net income: retained earnings fell 5,000; the benchmark (3,000 against 6,000) does not fire',
    !!fD && fD.parts[0].text === 'Dividends of $5,000.00 exceeded net income of $0.00; retained earnings fell $5,000.00.' && !ids(fB).includes('dividendsOverIncome'));
  say('borrowing with no operating cash flow (0) is not called “financing above operations”: there is nothing to compare with',
    !ids(fx(add(SIMPLE_DOCUMENT, 'borrow', { amount: 10000, classification: 'noncurrent', annualRate: 0.05 }))).includes('financingOverOperations'));
  // A-01: the gap between net income and operating cash flow, by kind of reconciling item (Phase 6C.2A.2).
  const lantern = BUSINESS_TEMPLATES.find((t) => t.id === 'lanternBooks')!.document;
  const gapOf = (doc: LabDocument) => { const run = runOf(doc); return cashGap({ a: reportAt(run, 0), b: reportAt(run, doc.transactions.length) }); };
  const kindsOf = (g: ReturnType<typeof cashGap>) => json(g.groups.map((x) => [x.kind, x.amount]));
  const reading = (doc: LabDocument) => fx(doc).find((f) => f.id === 'profitWithoutCash')?.parts.map((p) => p.text).join(' ') ?? '';
  let sold = add(lantern, 'disposeAsset', { assetId: 'Shop fittings', proceeds: 40000 });
  sold = add(sold, 'payOperatingExpense', { amount: 5000 });
  const gSold = gapOf(sold), rSold = reading(sold);
  say('Lantern Books sells its fittings for 40,000 and pays 5,000 of costs: net income 17,000, operating cash −5,000, all of the gap the 22,000 gain',
    gSold.netIncome === usd(17000) && gSold.operatingCash === usd(-5000) && kindsOf(gSold) === json([['disposal', usd(-22000)]]) && gSold.main === 'disposal');
  say('…the observation says so: the gain is in net income, the sale’s cash is in investing, and this is not called timing', /gain of \$22,000\.00/i.test(rSold) && /investing/.test(rSold) && /not a timing difference/.test(rSold) && !/timing, not the profit|customers and suppliers/.test(rSold), rSold);
  const gP = gapOf(p1);
  say('goods sold on credit: all of the gap is working capital, and here it is described as timing', kindsOf(gP) === json([['workingCapital', usd(-10000)]]) && gP.main === 'workingCapital' && /recorded in a different period from the cash/.test(reading(p1)), reading(p1));
  let even = add(lantern, 'disposeAsset', { assetId: 'Shop fittings', proceeds: 40000 });
  even = add(even, 'purchaseInventory', { units: 1000, cost: 22000, payment: 'cash' });
  const gEven = gapOf(even);
  say('a 22,000 gain and 22,000 of stock bought: neither is more than half, so no main driver is named', gEven.main === null && gEven.lowering === usd(44000) && /no single kind of item/i.test(reading(even)) && !/Most of/.test(reading(even)), reading(even));
  let mix = add(lantern, 'depreciate', { assetId: 'Shop fittings', months: 12 });
  mix = add(mix, 'disposeAsset', { assetId: 'Shop fittings', proceeds: 40000 });
  mix = add(mix, 'purchaseInventory', { units: 1000, cost: 30000, payment: 'cash' });
  const gMix = gapOf(mix), rMix = reading(mix);
  say('stock 30,000, a 25,000 gain and 3,000 of depreciation: working capital is 30,000 of the 55,000 that lowered cash; the depreciation add-back is named as an offset',
    kindsOf(gMix) === json([['workingCapital', usd(-30000)], ['disposal', usd(-25000)], ['depreciationAmortization', usd(3000)]]) && gMix.main === 'workingCapital' && gMix.lowering === usd(55000) && gMix.raising === usd(3000)
    && /\$30,000\.00 of the \$55,000\.00/.test(rMix) && /\$25,000\.00/.test(rMix) && /other way/.test(rMix) && /\$3,000\.00/.test(rMix), rMix);
  let off = add(lantern, 'depreciate', { assetId: 'Shop fittings', months: 12 });
  off = add(off, 'purchaseInventory', { units: 100, cost: 3000, payment: 'cash' });
  const pcOff = fx(off).find((f) => f.id === 'profitAndCash')!.parts[1].text;
  say('items that cancel exactly are reported as cancelling, not as absent', gapOf(off).gap === 0 && /cancel out/.test(pcOff) && /\$3,000\.00/.test(pcOff) && !/no noncash item/.test(pcOff), pcOff);
  const lossSale = add(lantern, 'disposeAsset', { assetId: 'Shop fittings', proceeds: 10000 });
  const nc = fx(lossSale).find((f) => f.id === 'noncashExpenses')!.parts.map((p) => p.text).join(' ');
  say('a disposal loss (8,000) is not described as depreciation or as cost spread over use', kindsOf(gapOf(lossSale)) === json([['disposal', usd(8000)]]) && /loss of \$8,000\.00 on disposal/i.test(nc) && !/spread/.test(nc) && /investing/.test(nc), nc);
  const imp = add(lantern, 'testImpairment', { assetId: 'Shop fittings', undiscountedCashFlows: 15000, fairValue: 14000 });
  say('an impairment is a noncash item of its own, apart from depreciation', kindsOf(gapOf(imp)) === json([['otherNoncash', usd(4000)]]));
  const whole = [TIER1, B, lantern, sold, mix, ...seeded];
  say(`the kinds add up to operating cash flow less net income on the engine’s own figures (${whole.length} businesses)`, whole.every((doc) => { const g = gapOf(doc); const rep = runOf(doc).final.report; return g.groups.reduce((s, x) => s + x.amount, 0) === g.gap && g.gap === rep.cashFlow.operatingIndirect.total - rep.incomeStatement.netIncome - (reportAt(runOf(doc), 0).cashFlow.operatingIndirect.total - reportAt(runOf(doc), 0).incomeStatement.netIncome); }));
  say('a main driver is named only where one kind is more than half of what lowered operating cash', whole.every((doc) => { const g = gapOf(doc); const top = Math.max(0, ...g.groups.filter((x) => x.amount < 0).map((x) => -x.amount)); return g.gap >= 0 || (g.main !== null) === (top * 2 > g.lowering); }));
  const adv = add(SIMPLE_DOCUMENT, 'receiveAdvance', { amount: 12000, coverageMonths: 12 });
  say('cash received in advance (12,000): a liability, operating cash up without profit', ids(fx(adv)).includes('cashAhead') && !ids(fB).includes('cashAhead'));
  say('a baseline equal to the current point gives no observation; the opening position of the sample business gives none either', fx(B, 5, 5).length === 0 && fx(SAMPLE_BUSINESS_DOCUMENT).length === 0);
  const fRange = fx(B, 5, 11);
  say('observations follow the chosen baseline: from #5 receivables fell, so “receivables rose” does not fire there', !ids(fRange).includes('receivablesRose') && ids(fB).includes('receivablesRose'));
  // Traceability and wording over every finding produced above and over the seeded businesses.
  const every: Finding[] = [...fB, ...fP, ...fN, ...fx(ic), ...fx(dv), ...fx(adv), ...fRange, ...[sold, even, mix, off, lossSale, imp].flatMap((d) => fx(d)), ...seeded.flatMap((d) => fx(d))];
  const amounts = (t: string) => [...t.matchAll(/\$([\d,]+\.\d\d)/g)].map((m) => Math.round(Number(m[1].replace(/,/g, '')) * 100));
  const untraced = every.filter((f) => f.parts.filter((p) => p.kind === 'observation').some((p) => amounts(p.text).some((x) => !f.cites.some((c) => Math.abs(c.value) === x)
    && !f.cites.some((c, i) => f.cites.some((e, j) => i !== j && Math.abs(c.value) + Math.abs(e.value) === x)))));
  say(`every amount in an observation (${every.length} findings) is one of the figures the finding cites`, untraced.length === 0, untraced.map((f) => f.id).join(' '));
  const kinds = new Set(every.flatMap((f) => f.parts.map((p) => p.kind)));
  say('findings separate the four kinds: what the figures show, the accounting relationship, a possible reading, what the Lab cannot tell you',
    ['observation', 'relationship', 'interpretation', 'needed'].every((k) => kinds.has(k as never)) && every.every((f) => f.parts[0].kind === 'observation' && f.cites.length > 0));
  const texts = [...every.flatMap((f) => [f.title, ...f.parts.map((p) => p.text)]), ...seeded.flatMap((d) => labMetrics(runOf(d).final.report, runOf(d).initial.report).map((m) => m.reason ?? '')),
    PERIOD_NOTE, IDENTITY_NOTE, DECOMPOSITION_NOTE, ...EXCLUDED_METRICS.map((x) => x.reason), ...Object.values(COMPARISON_NOTE)];
  const banned = texts.filter((t) => ANALYSIS_BANNED.test(t));
  say('no analysis text uses a rating, advice or prediction word (healthy, strong, weak, safe, risky, bankrupt, buy, sell, always, never, better, worse, good, bad, distress …)', banned.length === 0, banned.slice(0, 2).join(' | '));
  say('no text treats a higher margin, lower debt or higher return as desirable, and no benchmark or industry average is quoted',
    !texts.some((t) => /(higher|lower) (margin|debt|return)s? (is|are|means)|industry average|peer median|above average|below average/i.test(t)));

  // ---- experiments and scenarios
  const ctxU: ExperimentContext = { doc: B, scenarios: [], compareScenarioId: null };
  const inv = experimentDefinition('inventory');
  const cInv = experimentColumnsComparison(inv, valuesFor(inv, ctxU, undefined), ctxU, 'fifo', 'lifo');
  const gm = (c: Comparison, side: 'baseline' | 'other') => metric(labMetrics(c[side].report, c[side].opening), 'grossMargin').value;
  say('inventory columns: FIFO is the named baseline, LIFO compared; gross margin 1,400 ÷ 3,000 against 1,300 ÷ 3,000; a measurement difference',
    cInv.ok && cInv.comparison.baseline.label === 'FIFO' && cInv.comparison.change === 'measurement' && close(gm(cInv.comparison, 'baseline'), 1400 / 3000) && close(gm(cInv.comparison, 'other'), 1300 / 3000));
  const cl = experimentDefinition('creditLosses');
  const cCl = experimentColumnsComparison(cl, valuesFor(cl, ctxU, undefined), ctxU, 'allowance', 'directWriteOff');
  say('credit losses against the direct write-off: a counterfactual comparison, labelled comparison only, its document kept apart from the business',
    cCl.ok && cCl.comparison.change === 'counterfactual' && cCl.comparison.other.standing === 'comparisonOnly' && /comparison only, not GAAP/.test(cCl.comparison.note) && cCl.comparison.other.doc !== B);
  const tt = experimentDefinition('taxTiming');
  const cTt = experimentColumnsComparison(tt, valuesFor(tt, ctxU, undefined), ctxU, 'paidInFull', 'partlyPaid');
  const cFi = experimentColumnsComparison(experimentDefinition('financing'), valuesFor(experimentDefinition('financing'), ctxU, undefined), ctxU, 'cash', 'borrow');
  say('tax paid in part is payment timing; borrowing instead of paying cash is real activity', cTt.ok && cTt.comparison.change === 'timing' && cFi.ok && cFi.comparison.change === 'activity');
  const decInv = cInv.ok ? decompose(ratioSpec('grossMargin')!, cInv.comparison.baseline.report, cInv.comparison.other.report, cInv.comparison.baseline.opening, cInv.comparison.other.opening) : null;
  say('a ratio difference between two columns decomposes the same way: gross margin −3.33 points, all of it from the numerator (revenue is the same)',
    !!decInv && decInv.ok && close(decInv.numeratorEffect, -100 / 3000) && close(decInv.denominatorEffect, 0));
  const scenB = saveScenario([], 'From #3', { ...B, transactions: B.transactions.slice(0, 3) }, 1, 'u1', { name: B.name, step: 3 });
  const sc = scenarioComparison(B, scenB[0]);
  say('your business against a saved branch: the scenario is the baseline, they share the first 3 transactions and the origin is named',
    sc.ok && sc.shared === 3 && sc.comparison.baseline.standing === 'scenario' && sc.comparison.change === 'activity' && /share the first 3 transactions/.test(sc.comparison.note) && /after #3/.test(sc.comparison.note));
  let units: LabDocument = withTax(SIMPLE_DOCUMENT);
  units = add(units, 'purchaseInventory', { cost: 1000, units: 100, payment: 'cash' });
  units = add(units, 'purchaseInventory', { cost: 1200, units: 100, payment: 'cash' });
  units = add(units, 'sale', { price: 3000, units: 150, payment: 'cash' });
  const lifoB = saveScenario([], 'LIFO copy', { ...units, settings: { ...units.settings, inventoryCostFlow: 'lifo' } }, 1, 'u2');
  const scL = scenarioComparison(units, lifoB[0]);
  const same = scenarioComparison(B, saveScenario([], 'Same', B, 1, 'u3')[0]);
  say('…the same transactions under another cost flow are a measurement difference; an identical copy is said to be identical',
    scL.ok && scL.comparison.change === 'measurement' && same.ok && /identical/.test(same.comparison.note));
  // Property: analysis of every kind, over a deep-frozen session, frozen scenarios and frozen workspace choices, changes nothing.
  const deepFreezeU = <T,>(x: T): T => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); for (const v of Object.values(x as object)) deepFreezeU(v); } return x; };
  let us = sessionOf(deepFreezeU(structuredClone(B)));
  us = commit(us, deepFreezeU(add(us.doc, 'payOperatingExpense', { amount: 100 })));
  us = commit(us, deepFreezeU(add(us.doc, 'payOperatingExpense', { amount: 200 })));
  us = undo(us);
  const frozenU = deepFreezeU(us);
  const scenU = deepFreezeU([...scenB, ...lifoB]);
  const prefsU = deepFreezeU({ ...DEFAULT_EXPERIMENT_PREFS, active: 'inventory', baselines: { inventory: 'lifo' } } as ExperimentPrefs);
  const snapU = json({ frozenU, scenU, prefsU });
  const r4 = mulberry32(5407);
  let threwU = '', actsU = 0;
  try {
    const run = runOf(frozenU.doc), n = frozenU.doc.transactions.length, ctx: ExperimentContext = { doc: frozenU.doc, scenarios: scenU, compareScenarioId: null };
    const comparable = EXPERIMENT_CATALOGUE.filter((d) => d.apply !== null);
    for (let i = 0; i < 300; i++) {
      const from = Math.floor(r4() * (n + 1)), to = from + Math.floor(r4() * (n - from + 1));
      const a = reportAt(run, from), b = reportAt(run, to), op = reportAt(run, 0);
      labMetrics(b, op); findings({ a, b, opening: op });
      attributeFigure(run, from, to, FIGURES[Math.floor(r4() * FIGURES.length)].key);
      bridge(run, from, to, BRIDGES[Math.floor(r4() * BRIDGES.length)].id);
      decompose(RATIOS[Math.floor(r4() * RATIOS.length)], a, b, op, op);
      const D = comparable[Math.floor(r4() * comparable.length)], vs = D.variants(ctx);
      if (vs.length > 1) experimentColumnsComparison(D, valuesFor(D, ctx, prefsU.values[D.id]), ctx, vs[0].id, vs[1 + Math.floor(r4() * (vs.length - 1))].id);
      scenarioComparison(frozenU.doc, scenU[Math.floor(r4() * scenU.length)], r4() < 0.5);
      actsU++;
    }
  } catch (e) { threwU = String(e); }
  say(`${actsU} seeded analyses (metrics, observations, attribution, bridges, decompositions, experiment and scenario comparisons) leave the session, its undo and redo, the scenarios and the workspace choices exactly as they were`,
    threwU === '' && json({ frozenU, scenU, prefsU }) === snapU && frozenU.past.length === 1 && frozenU.future.length === 1, threwU);
  const fa = readFileSync('src/lib/accountingLab/financialAnalysis.ts', 'utf8'), aw = readFileSync('src/components/accounting/AnalysisWorkspace.tsx', 'utf8');
  say('the analysis never commits, posts, saves, applies or touches storage; comparison-only columns cannot reach the business through it',
    !/\bcommit\(|addTransaction|replaceTransaction|saveScenario\(|changeSettings\(|decideApply|localStorage|onApply|onSession/.test(fa) && !/\bcommit\(|addTransaction|replaceTransaction|saveScenario\(|changeSettings\(|decideApply|localStorage|onApply|onSession|savePersisted/.test(aw));

  // ---- rendered workspace
  const awHtml = renderToStaticMarkup(createElement(AnalysisWorkspace, { doc: B, run: BR, scenarios: [], experimentPrefs: DEFAULT_EXPERIMENT_PREFS, selectedStep: null, onClose: () => {} }));
  const outside = awHtml.split('class="al-fa-more"')[0];
  say('the workspace opens on observations, labelled read only, with five views under one tab bar and the baseline named',
    awHtml.includes('id="al-fa-title"') && awHtml.includes('Read only:') && (awHtml.match(/role="tab"/g) ?? []).length === 5 && /id="al-fa-tab-observations"[^>]*aria-selected="true"/.test(awHtml)
    && awHtml.includes('Compared with: the opening position.'));
  say('…three observations first, the other three behind “More observations (3)”, each with its figures behind a closed disclosure',
    (outside.match(/class="al-fa-finding"/g) ?? []).length === 3 && awHtml.includes('More observations (3)') && !awHtml.includes('<details open'));
  say('…each part of a finding is labelled by kind', awHtml.includes('What the figures show') && awHtml.includes('Accounting relationship') && awHtml.includes('A possible reading') && awHtml.includes('What the Lab cannot tell you'));
  const labHtml = renderToStaticMarkup(createElement(AccountingLab, { session: sessionOf(B), onSession: () => {}, scenarios: [], onScenarios: () => {}, droppedScenarios: 0, notices: [], onDismissNotices: () => {}, experimentPrefs: DEFAULT_EXPERIMENT_PREFS, onExperimentPrefs: () => {} }));
  say('the Lab’s Explore group offers Analysis beside Experiments and Scenarios, closed at first', /aria-controls="al-analysis"[^>]*>Analysis</.test(labHtml) && !labHtml.includes('id="al-analysis"'));
}

const summary = h.finish(MIN_ASSERTIONS);
console.log('');
for (const l of summary.lines) console.log(l);
process.exit(summary.exitCode);
