// ============================================================
// LabPanels.tsx -- the Accounting Lab's secondary panels: transaction
// history, what the selected transaction changed, the journal and trial
// balance, the records behind the ledger, the accounting checks and the
// sandbox policies. Every figure is read from the engine's report or the
// view helpers; nothing is summed here.
// ============================================================
import { useState } from 'react';
import { account, cashFlowLine, type CostFlow, type InvariantId, type JournalEntry, type Report, type Transaction, type TransactionKind } from '../../lib/accounting';
import type { HistoryRecord } from '../../lib/accounting';
import {
  INTEREST_BASIS_NOTE, SANDBOX_POLICIES, describe, fmtCents, fmtMoney, fmtPpm, plainEffects, recordLabels, touchesCash,
  type Figures, type LabDocument,
} from '../../lib/accountingLab';
import { Disclosure } from '../learn/Disclosure';
import { Change } from './Statements';
import { Explain } from '../learn/Explain';
import { CONCEPTS } from '../../lib/learn/concepts';
import { LAB_CONCEPTS, conceptFor, explainOpening, explainReconciliation, explainTransaction } from '../../lib/learn/accounting';

// ---- history -----------------------------------------------------------------------------------

type HistoryProps = {
  doc: LabDocument;
  step: number;
  onSelect: (step: number) => void;
  onEdit: (index: number) => void;
  onDelete: (index: number) => void;
  onMove: (from: number, to: number) => void;
  editingIndex: number | null;
};

export function History({ doc, step, onSelect, onEdit, onDelete, onMove, editingIndex }: HistoryProps) {
  const n = doc.transactions.length;
  return (
    <section className="al-card al-history" aria-labelledby="al-history-title">
      <h2 id="al-history-title" className="al-h2">Transactions <span className="al-count">{n}</span></h2>
      <ol className="al-history-list">
        <li className={step === 0 ? 'is-selected' : ''}>
          <button type="button" className="al-history-item" aria-current={step === 0 ? 'step' : undefined} onClick={() => onSelect(0)}>
            <span className="al-history-num">0</span><span>Opening position</span>
          </button>
        </li>
        {doc.transactions.map((t, i) => (
          <li key={t.id} className={`${step === i + 1 ? 'is-selected' : ''}${editingIndex === i ? ' is-editing' : ''}`}>
            <button type="button" className="al-history-item" aria-current={step === i + 1 ? 'step' : undefined} onClick={() => onSelect(i + 1)}>
              <span className="al-history-num">#{i + 1}</span><span>{describe(t, doc)}</span>
            </button>
            <span className="al-history-actions">
              <button type="button" className="al-icon-btn" onClick={() => onEdit(i)} aria-label={`Edit #${i + 1}`} title="Edit">✎</button>
              <button type="button" className="al-icon-btn" onClick={() => onMove(i, i - 1)} disabled={i === 0} aria-label={`Move #${i + 1} earlier`} title="Move earlier">↑</button>
              <button type="button" className="al-icon-btn" onClick={() => onMove(i, i + 1)} disabled={i === n - 1} aria-label={`Move #${i + 1} later`} title="Move later">↓</button>
              <button type="button" className="al-icon-btn" onClick={() => onDelete(i)} aria-label={`Delete #${i + 1}`} title="Delete">×</button>
            </span>
          </li>
        ))}
      </ol>
      {n === 0 && <p className="al-empty">No transactions yet. Choose one above and record it to see all three statements move.</p>}
    </section>
  );
}

// ---- the selected transaction ------------------------------------------------------------------

export function JournalTable({ entries, doc, caption }: { entries: readonly JournalEntry[]; doc: LabDocument; caption?: string }) {
  const labels = recordLabels(doc);
  return (
    <table className="al-journal">
      {caption && <caption className="al-sr">{caption}</caption>}
      <thead><tr><th scope="col">Account</th><th scope="col" className="al-num">Debit</th><th scope="col" className="al-num">Credit</th></tr></thead>
      {entries.map((e) => (
        <tbody key={e.id}>
          <tr className="al-journal-memo"><th scope="rowgroup" colSpan={3}>{e.memo}{e.origin === 'system' && <span className="al-badge">engine, no cash</span>}{e.origin === 'raw' && <span className="al-badge">manual entry</span>}</th></tr>
          {e.lines.map((l, i) => (
            <tr key={i}>
              <th scope="row" className={l.side === 'credit' ? 'is-credit' : ''}>
                {account(l.account).name}
                {l.cashFlow && <span className="al-tag">{cashFlowLine(l.cashFlow).label}</span>}
                {l.ref && <span className="al-tag">{labels.get(l.ref) ?? l.ref}</span>}
              </th>
              <td className="al-num tabular">{l.side === 'debit' ? fmtCents(l.amount) : ''}</td>
              <td className="al-num tabular">{l.side === 'credit' ? fmtCents(l.amount) : ''}</td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

export type StatementId = 'income' | 'balance' | 'cash';

type ChangeProps = {
  doc: LabDocument;
  step: number;
  record: HistoryRecord | null;
  delta: Figures | null;
  latest: boolean;
  onLatest: () => void;
  /** The engine's report for the position on screen. */
  report: Report;
  /** Opens one full statement (the summary tiles link to them). */
  onOpenStatement?: (s: StatementId) => void;
};

/** One compact line of a statement summary: what this activity changed, and the cumulative figure. */
function TileRow({ label, c, total }: { label: string; c: number | null; total: number }) {
  return (
    <tr>
      <th scope="row">{label}</th>
      {c !== null && <td className="al-num tabular">{c === 0 ? <span className="al-chg is-none" aria-label="no change">{'–'}</span> : <Change c={c} />}</td>}
      <td className="al-num tabular">{fmtCents(total)}</td>
    </tr>
  );
}

/**
 * D14 corrective pass: the three statements side by side as small summaries, always visible. Every figure is a field
 * of the engine's report (the "this activity" column is the report after minus the report before); nothing is summed
 * here. Each tile opens its full statement.
 */
export function StatementTiles({ report, delta, onOpen }: { report: Report; delta: Figures | null; onOpen?: (s: StatementId) => void }) {
  const is = report.incomeStatement, bs = report.balanceSheet, cf = report.cashFlow;
  const d = (k: string) => (delta ? delta[k] ?? 0 : null);
  const head = (
    <thead><tr><th scope="col"><span className="al-sr">Line</span></th>{delta && <th scope="col" className="al-num">This activity</th>}<th scope="col" className="al-num">Total</th></tr></thead>
  );
  const tile = (id: StatementId, title: string, rows: { label: string; key: string; total: number }[]) => (
    <section className="al-tile" aria-label={`${title}, summary`}>
      <div className="al-tile-head">
        <h3 className="al-h3">{title}</h3>
        {onOpen && <button type="button" className="al-link" onClick={() => onOpen(id)} aria-label={`Open the full ${title.toLowerCase()}`}>Full statement</button>}
      </div>
      <table className="al-tile-table">{head}<tbody>{rows.map((r) => <TileRow key={r.key} label={r.label} c={d(r.key)} total={r.total} />)}</tbody></table>
    </section>
  );
  return (
    <div className="al-tiles">
      {tile('income', 'Income statement', [
        { label: 'Revenue', key: 'is=totalRevenue', total: is.totalRevenue },
        { label: 'Net income', key: 'is=netIncome', total: is.netIncome },
      ])}
      {tile('balance', 'Balance sheet', [
        { label: 'Assets', key: 'bs=totalAssets', total: bs.totalAssets },
        { label: 'Liabilities', key: 'bs=totalLiabilities', total: bs.totalLiabilities },
        { label: 'Equity', key: 'bs=totalEquity', total: bs.totalEquity },
      ])}
      {tile('cash', 'Cash flow', [
        { label: 'Operating', key: 'cf=operatingIndirect', total: cf.operatingIndirect.total },
        { label: 'Investing', key: 'cf=investing', total: cf.investing.total },
        { label: 'Financing', key: 'cf=financing', total: cf.financing.total },
        { label: 'Change in cash', key: 'cf=netChange', total: cf.netChange },
      ])}
    </div>
  );
}

export function ChangeSummary({ doc, step, record, delta, latest, onLatest, report, onOpenStatement }: ChangeProps) {
  if (!record || !delta) {
    return (
      <section className="al-card al-change" aria-labelledby="al-change-title" aria-live="polite">
        <div className="al-change-head">
          <h2 id="al-change-title" className="al-h2"><span className="al-kicker-inline">Effect of the latest activity</span> Opening position</h2>
          {!latest && <button type="button" className="al-btn al-btn--small" onClick={onLatest}>Show the latest position</button>}
        </div>
        <p className="al-summary">{doc.transactions.length > 0 ? 'Select a transaction to see what it changed.' : 'Record a transaction to see its journal entry and what it changes.'}</p>
        <StatementTiles report={report} delta={null} onOpen={onOpenStatement} />
        <Explain concept={CONCEPTS.labDoubleEntry} context={explainOpening(report)} trigger="How the statements connect" />
      </section>
    );
  }
  const effects = plainEffects(record.entries);
  const cash = touchesCash(record.entries);
  const taxChange = delta['is:incomeTaxExpense'] ?? 0;
  const receivable = delta['bs:incomeTaxReceivable'] ?? 0;
  return (
    <section className="al-card al-change" aria-labelledby="al-change-title" aria-live="polite">
      <div className="al-change-head">
        <h2 id="al-change-title" className="al-h2"><span className="al-kicker-inline">{latest ? 'Effect of the latest activity' : `Effect of activity #${step}`}</span> #{step} {describe(record.transaction as Transaction, doc)}</h2>
        {!latest && <button type="button" className="al-btn al-btn--small" onClick={onLatest}>Show the latest position</button>}
      </div>
      {!latest && <p className="al-viewing">Viewing the position after #{step} of {doc.transactions.length}. Later transactions are not included.</p>}

      {record.warnings.map((w) => <p key={w.code} className="al-warn" role="status"><strong>Warning:</strong> {w.message}</p>)}

      <div className="al-change-body">
        <div className="al-change-journal">
          <h3 className="al-h3">Journal entry <span className="al-h3-sub">debits = credits</span></h3>
          {record.entries.length > 0
            ? <JournalTable entries={record.entries} doc={doc} caption={`Journal entry for #${step}`} />
            : <p className="al-summary">No journal entry: its amount is zero.</p>}
          <p className="al-cashnote">{cash ? `Cash moved: ${record.entries.flatMap((e) => e.lines.filter((l) => l.cashFlow).map((l) => cashFlowLine(l.cashFlow!).label)).join(', ')}.` : 'No cash moved.'}</p>
          {record.entries.length > 0 && (
            <Disclosure label="What debit and credit mean">
              <p className="al-help">Debits record increases in assets and expenses; credits record increases in liabilities, equity and revenue. Every entry&apos;s debits equal its credits.</p>
            </Disclosure>
          )}
        <div className="al-change-plain">
          <h3 className="al-h3">What this transaction changed</h3>
          {effects.length === 0 ? <p className="al-summary">Nothing: its amount is zero, so no journal entry was recorded.</p> : (
            <ul className="al-effects">
              {effects.map((e) => (
                <li key={e.account}>
                  <span className="al-effect-name">{e.name}</span>
                  <span className={`al-effect-dir ${e.change > 0 ? 'is-up' : 'is-down'}`}><span aria-hidden="true">{e.change > 0 ? '▲' : '▼'}</span> {e.change > 0 ? 'up' : 'down'} {fmtMoney(Math.abs(e.change))}</span>
                  {e.note && <span className="al-effect-note">{e.note}</span>}
                </li>
              ))}
            </ul>
          )}
          {taxChange !== 0 && (
            <p className="al-taxnote">
              Income tax for the year was recalculated as well: tax expense {fmtCents(taxChange, { signed: true })}
              {(delta['bs:incomeTaxPayable'] ?? 0) !== 0 && <>, income tax payable {fmtCents(delta['bs:incomeTaxPayable'], { signed: true })}</>}
              {receivable !== 0 && <>, income tax receivable {fmtCents(receivable, { signed: true })} (assumed recoverable; no refund has been received)</>}
              . This is an accrual, not a cash payment.
            </p>
          )}
          <Explain key={step} concept={CONCEPTS[conceptFor(record.transaction.kind as TransactionKind)]}
            context={explainTransaction(record.transaction as Transaction, delta, record.entries, report)} trigger="Why did it change?" />
        </div>
        </div>
        <div className="al-change-tiles">
          <StatementTiles report={report} delta={delta} onOpen={onOpenStatement} />
          <Disclosure label="How to read these figures">
            <p className="al-help">&quot;This activity&quot; is the change caused by #{step} alone, from the engine&apos;s statements before and after it. &quot;Total&quot; is the cumulative position, which is what the full statements show.</p>
          </Disclosure>
        </div>
      </div>

    </section>
  );
}

// ---- details -----------------------------------------------------------------------------------

/** The activity workspace's journal: every entry posted so far (the trial balance now lives with the checks). */
export function JournalPanel({ report, doc }: { report: Report; doc: LabDocument }) {
  return (
    <div className="al-details-body">
      {report.journal.length === 0 ? <p className="al-empty">No entries yet.</p> : <JournalTable entries={report.journal} doc={doc} caption="Journal" />}
      <Disclosure label="About the journal">
        <p className="al-help">Every entry posted so far, then the engine&apos;s year-end income tax entry (when tax is on). Statements are built from these entries only.</p>
      </Disclosure>
    </div>
  );
}

export function TrialBalance({ report }: { report: Report }) {
  const tb = report.trialBalance;
  return (
    <>
      <h3 className="al-h3">Trial balance</h3>
      <table className="al-journal">
        <thead><tr><th scope="col">Account</th><th scope="col" className="al-num">Debit</th><th scope="col" className="al-num">Credit</th></tr></thead>
        <tbody>
          {tb.rows.filter((r) => r.debit !== 0 || r.credit !== 0).map((r) => (
            <tr key={r.account}><th scope="row">{r.label}</th><td className="al-num tabular">{r.debit ? fmtCents(r.debit) : ''}</td><td className="al-num tabular">{r.credit ? fmtCents(r.credit) : ''}</td></tr>
          ))}
          <tr className="al-row is-total"><th scope="row">Total</th><td className="al-num tabular">{fmtCents(tb.totalDebits)}</td><td className="al-num tabular">{fmtCents(tb.totalCredits)}</td></tr>
        </tbody>
      </table>
    </>
  );
}

/** Accounting verification: the trial balance and the engine's checks together. */
export function VerificationPanel({ report }: { report: Report }) {
  return (
    <div className="al-verify">
      <div><TrialBalance report={report} /></div>
      <div><h3 className="al-h3">Checks</h3><ChecksPanel report={report} /></div>
    </div>
  );
}

export function RecordsPanel({ report, doc }: { report: Report; doc: LabDocument }) {
  const s = report.subledgers;
  const labels = recordLabels(doc);
  const ok = report.invariants.find((i) => i.id === 'subledger-reconciliation')?.ok ?? false;
  const interest = report.disclosures.interest;
  return (
    <div className="al-details-body">
      <p className={`al-tie ${ok ? 'is-ok' : 'is-bad'}`}><span aria-hidden="true">{ok ? '✓' : '✗'}</span> The records below add up to the ledger accounts they detail, record by record.</p>
      <h3 className="al-h3">Equipment</h3>
      {s.assets.length === 0 ? <p className="al-empty">None.</p> : (
        <table className="al-records">
          <thead><tr><th scope="col">Equipment</th><th scope="col" className="al-num">Cost</th><th scope="col" className="al-num">Salvage</th><th scope="col" className="al-num">Accumulated depreciation</th><th scope="col" className="al-num">Months depreciated (this year)</th><th scope="col" className="al-num">Life left (months)</th></tr></thead>
          <tbody>{s.assets.map((a) => (
            <tr key={a.id}><th scope="row">{labels.get(a.id) ?? a.id}</th><td className="al-num tabular">{fmtCents(a.cost)}</td><td className="al-num tabular">{fmtCents(a.salvage)}</td><td className="al-num tabular">{fmtCents(a.accumulatedDepreciation)}</td><td className="al-num tabular">{a.periodMonths}</td><td className="al-num tabular">{a.scheduleMonths - a.monthsTaken}</td></tr>
          ))}</tbody>
        </table>
      )}
      <h3 className="al-h3">Loans</h3>
      {s.loans.length === 0 ? <p className="al-empty">None.</p> : (
        <table className="al-records">
          <thead><tr><th scope="col">Loan</th><th scope="col" className="al-num">Rate</th><th scope="col" className="al-num">Current</th><th scope="col" className="al-num">Noncurrent</th><th scope="col" className="al-num">Interest owed</th><th scope="col" className="al-num">Months of interest (this year)</th></tr></thead>
          <tbody>{s.loans.map((l) => (
            <tr key={l.id}><th scope="row">{labels.get(l.id) ?? l.id}</th><td className="al-num tabular">{fmtPpm(l.annualRatePpm)}</td><td className="al-num tabular">{fmtCents(l.current)}</td><td className="al-num tabular">{fmtCents(l.noncurrent)}</td><td className="al-num tabular">{fmtCents(l.accruedInterest)}</td><td className="al-num tabular">{l.interestMonths}</td></tr>
          ))}</tbody>
        </table>
      )}
      {interest.length > 0 && (
        <>
          <h4 className="al-h4">How each interest charge was calculated</h4>
          <table className="al-records">
            <thead><tr><th scope="col">Loan</th><th scope="col" className="al-num">Assumed interest-bearing principal</th><th scope="col" className="al-num">Annual rate</th><th scope="col" className="al-num">Months</th><th scope="col" className="al-num">Interest</th></tr></thead>
            <tbody>{interest.map((x) => (
              <tr key={x.entryId}><th scope="row">{labels.get(x.loanId) ?? x.loanId}</th><td className="al-num tabular">{fmtCents(x.principal)}</td><td className="al-num tabular">{fmtPpm(x.annualRatePpm)}</td><td className="al-num tabular">{x.months}</td><td className="al-num tabular">{fmtCents(x.amount)}</td></tr>
            ))}</tbody>
          </table>
          <p className="al-help">{INTEREST_BASIS_NOTE}</p>
        </>
      )}
      <h3 className="al-h3">Prepaid expenses</h3>
      {s.prepaids.length === 0 ? <p className="al-empty">None.</p> : (
        <table className="al-records">
          <thead><tr><th scope="col">Prepayment</th><th scope="col" className="al-num">Spread over (months)</th><th scope="col" className="al-num">Months used</th><th scope="col" className="al-num">Left</th></tr></thead>
          <tbody>{s.prepaids.map((p) => (
            <tr key={p.id}><th scope="row">{labels.get(p.id) ?? p.id}</th><td className="al-num tabular">{p.scheduleMonths}</td><td className="al-num tabular">{p.monthsRecognized}</td><td className="al-num tabular">{fmtCents(p.remaining)}</td></tr>
          ))}</tbody>
        </table>
      )}
      <h3 className="al-h3">Dividends declared</h3>
      {s.dividends.length === 0 ? <p className="al-empty">None.</p> : (
        <table className="al-records">
          <thead><tr><th scope="col">Declaration</th><th scope="col" className="al-num">Declared this year</th><th scope="col" className="al-num">Paid</th><th scope="col" className="al-num">Unpaid</th></tr></thead>
          <tbody>{s.dividends.map((x) => (
            <tr key={x.id}><th scope="row">{labels.get(x.id) ?? x.id}</th><td className="al-num tabular">{x.origin === 'opening' ? 'last year' : fmtCents(x.declared)}</td><td className="al-num tabular">{fmtCents(x.paid)}</td><td className="al-num tabular">{fmtCents(x.unpaid)}</td></tr>
          ))}</tbody>
        </table>
      )}
      <Tier1Records report={report} labels={labels} />
      <Tier2Records report={report} labels={labels} costFlow={doc.settings.inventoryCostFlow ?? 'fifo'} />
    </div>
  );
}

const METHOD_NAME = { straightLine: 'Straight line', decliningBalance: 'Declining balance', unitsOfProduction: 'Units of production' } as const;
const FLOW_NAME: Record<CostFlow, string> = { fifo: 'FIFO', lifo: 'LIFO', movingAverage: 'moving average' };

/** Phase 5E.3 records, each shown only once the business has one, so a business without them looks as it did. */
function Tier2Records({ report, labels, costFlow }: { report: Report; labels: Map<string, string>; costFlow: CostFlow }) {
  const s = report.subledgers;
  const inv = s.inventory;
  const name = (id: string) => labels.get(id) ?? id;
  const measured = s.assets.filter((a) => a.method || a.accumulatedImpairment || (a.estimateChanges ?? []).length || (a.impairmentTests ?? []).length);
  const longLived = [...s.assets, ...s.intangibles];
  const changes = longLived.flatMap((a) => (a.estimateChanges ?? []).map((c) => ({ a, c })));
  const tests = longLived.flatMap((a) => (a.impairmentTests ?? []).map((t) => ({ a, t })));
  return (
    <>
      {inv.mode === 'units' && (
        <>
          <h3 className="al-h3">Inventory by units (cost layers, {FLOW_NAME[costFlow]})</h3>
          {inv.layers.length === 0 ? <p className="al-empty">No units on hand.</p> : (
            <table className="al-records">
              <thead><tr><th scope="col">Layer</th><th scope="col" className="al-num">Units</th><th scope="col" className="al-num">Cost</th><th scope="col" className="al-num">Cost a unit (rounded)</th></tr></thead>
              <tbody>{inv.layers.map((l) => (
                <tr key={l.id}><th scope="row">{name(l.id)}</th><td className="al-num tabular">{l.units}</td><td className="al-num tabular">{fmtCents(l.cost)}</td><td className="al-num tabular">{fmtCents(Math.round(l.cost / l.units))}</td></tr>
              ))}</tbody>
            </table>
          )}
          {inv.sales.length > 0 && (
            <>
              <h4 className="al-h4">Sales by units and the cost they took</h4>
              <table className="al-records">
                <thead><tr><th scope="col">Sale</th><th scope="col" className="al-num">Units</th><th scope="col" className="al-num">Price</th><th scope="col" className="al-num">Cost of goods</th><th scope="col" className="al-num">Units returned</th><th scope="col" className="al-num">Cost returned</th></tr></thead>
                <tbody>{inv.sales.map((x) => (
                  <tr key={x.id}><th scope="row">{name(x.id)}</th><td className="al-num tabular">{x.units}</td><td className="al-num tabular">{fmtCents(x.price)}</td><td className="al-num tabular">{fmtCents(x.cost)}</td><td className="al-num tabular">{x.returnedUnits}</td><td className="al-num tabular">{fmtCents(x.returnedCost)}</td></tr>
                ))}</tbody>
              </table>
            </>
          )}
          {inv.writeDowns.length > 0 && (
            <>
              <h4 className="al-h4">Write-downs</h4>
              <table className="al-records">
                <thead><tr><th scope="col">Test</th><th scope="col" className="al-num">Units</th><th scope="col" className="al-num">Cost before</th><th scope="col" className="al-num">Measure a unit</th><th scope="col" className="al-num">Loss</th></tr></thead>
                <tbody>{inv.writeDowns.map((w) => (
                  <tr key={w.transactionId}><th scope="row">{w.basis === 'lowerOfCostOrMarket' ? 'Lower of cost or market (LIFO)' : 'Lower of cost and net realizable value'}</th><td className="al-num tabular">{w.units}</td><td className="al-num tabular">{fmtCents(w.costBefore)}</td><td className="al-num tabular">{fmtCents(w.marketPerUnit)}</td><td className="al-num tabular">{fmtCents(w.loss)}</td></tr>
                ))}</tbody>
              </table>
            </>
          )}
        </>
      )}
      {measured.length > 0 && (
        <>
          <h3 className="al-h3">Equipment: methods and impairment</h3>
          <table className="al-records">
            <thead><tr><th scope="col">Equipment</th><th scope="col">Method</th><th scope="col" className="al-num">Accumulated impairment</th><th scope="col" className="al-num">Carrying amount</th><th scope="col" className="al-num">Left of its life</th></tr></thead>
            <tbody>{measured.map((a) => (
              <tr key={a.id}><th scope="row">{name(a.id)}</th><td>{METHOD_NAME[a.method ?? 'straightLine']}</td><td className="al-num tabular">{fmtCents(a.accumulatedImpairment ?? 0)}</td>
                <td className="al-num tabular">{fmtCents(a.cost - a.accumulatedDepreciation - (a.accumulatedImpairment ?? 0))}</td>
                <td className="al-num tabular">{a.method === 'unitsOfProduction' ? `${(a.scheduleUnits ?? 0) - (a.unitsTaken ?? 0)} units` : `${a.scheduleMonths - a.monthsTaken} months`}</td></tr>
            ))}</tbody>
          </table>
        </>
      )}
      {s.land.length > 0 && (
        <>
          <h3 className="al-h3">Land (not depreciated)</h3>
          <table className="al-records">
            <thead><tr><th scope="col">Land</th><th scope="col" className="al-num">Cost</th></tr></thead>
            <tbody>{s.land.map((l) => <tr key={l.id}><th scope="row">{name(l.id)}</th><td className="al-num tabular">{fmtCents(l.cost)}</td></tr>)}</tbody>
          </table>
        </>
      )}
      {s.intangibles.length > 0 && (
        <>
          <h3 className="al-h3">Intangible assets (purchased, limited life)</h3>
          <table className="al-records">
            <thead><tr><th scope="col">Intangible</th><th scope="col" className="al-num">Cost</th><th scope="col" className="al-num">Accumulated amortization</th><th scope="col" className="al-num">Accumulated impairment</th><th scope="col" className="al-num">Months amortized (this year)</th><th scope="col" className="al-num">Life left (months)</th></tr></thead>
            <tbody>{s.intangibles.map((a) => (
              <tr key={a.id}><th scope="row">{name(a.id)}</th><td className="al-num tabular">{fmtCents(a.cost)}</td><td className="al-num tabular">{fmtCents(a.accumulatedDepreciation)}</td><td className="al-num tabular">{fmtCents(a.accumulatedImpairment ?? 0)}</td><td className="al-num tabular">{a.periodMonths}</td><td className="al-num tabular">{a.scheduleMonths - a.monthsTaken}</td></tr>
            ))}</tbody>
          </table>
        </>
      )}
      {changes.length > 0 && (
        <>
          <h3 className="al-h3">Changes of estimate (from then on)</h3>
          <table className="al-records">
            <thead><tr><th scope="col">Asset</th><th scope="col" className="al-num">Carrying amount then</th><th scope="col" className="al-num">Salvage before → after</th><th scope="col" className="al-num">Life left before → after</th></tr></thead>
            <tbody>{changes.map(({ a, c }) => (
              <tr key={c.transactionId}><th scope="row">{name(a.id)}</th><td className="al-num tabular">{fmtCents(c.carryingAmount)}</td><td className="al-num tabular">{fmtCents(c.before.salvage)} → {fmtCents(c.after.salvage)}</td>
                <td className="al-num tabular">{c.before.remainingUnits !== undefined ? `${c.before.remainingUnits} → ${c.after.remainingUnits} units` : `${c.before.remainingMonths} → ${c.after.remainingMonths} months`}</td></tr>
            ))}</tbody>
          </table>
          <p className="al-help">Depreciation and amortization already recorded are not changed (a change in estimate, ASC 250).</p>
        </>
      )}
      {tests.length > 0 && (
        <>
          <h3 className="al-h3">Impairment tests</h3>
          <table className="al-records">
            <thead><tr><th scope="col">Asset</th><th scope="col" className="al-num">Carrying amount</th><th scope="col" className="al-num">Undiscounted cash flows</th><th scope="col" className="al-num">Fair value</th><th scope="col">Result</th><th scope="col" className="al-num">Loss</th></tr></thead>
            <tbody>{tests.map(({ a, t }) => (
              <tr key={t.transactionId}><th scope="row">{name(a.id)}</th><td className="al-num tabular">{fmtCents(t.carryingAmount)}</td><td className="al-num tabular">{fmtCents(t.undiscountedCashFlows)}</td><td className="al-num tabular">{fmtCents(t.fairValue)}</td>
                <td>{t.recoverable ? 'Recoverable: no impairment' : 'Not recoverable'}</td><td className="al-num tabular">{fmtCents(t.loss)}</td></tr>
            ))}</tbody>
          </table>
        </>
      )}
    </>
  );
}

/** Phase 5E.2 records, each shown only once the business has one, so a business without them looks as it did. */
function Tier1Records({ report, labels }: { report: Report; labels: Map<string, string> }) {
  const s = report.subledgers;
  const b = report.balances;
  const disposals = s.assets.filter((a) => a.disposal);
  const accruedShown = s.accrued.wages !== 0 || s.accrued.other !== 0 || s.accrued.opening.wages !== 0 || s.accrued.opening.other !== 0;
  const creditShown = b.allowanceForCreditLosses !== 0 || s.creditLosses.writtenOff !== 0 || s.creditLosses.recovered !== 0 || b.creditLossExpense !== 0;
  const t = s.treasury;
  const treasuryShown = t.cost !== 0 || t.gains !== 0 || t.retainedEarningsCharged !== 0 || t.opening.cost !== 0 || t.opening.gains !== 0;
  return (
    <>
      {disposals.length > 0 && (
        <>
          <h3 className="al-h3">Equipment disposed of</h3>
          <table className="al-records">
            <thead><tr><th scope="col">Equipment</th><th scope="col" className="al-num">Proceeds</th><th scope="col" className="al-num">Cost</th><th scope="col" className="al-num">Accumulated depreciation</th><th scope="col" className="al-num">Carrying amount</th><th scope="col" className="al-num">Gain (loss)</th></tr></thead>
            <tbody>{disposals.map((a) => (
              <tr key={a.id}><th scope="row">{labels.get(a.id) ?? a.id}</th><td className="al-num tabular">{fmtCents(a.disposal!.proceeds)}</td><td className="al-num tabular">{fmtCents(a.disposal!.cost)}</td><td className="al-num tabular">{fmtCents(a.disposal!.accumulatedDepreciation)}</td><td className="al-num tabular">{fmtCents(a.disposal!.carryingAmount)}</td><td className="al-num tabular">{fmtCents(a.disposal!.gainLoss, { signed: true })}</td></tr>
            ))}</tbody>
          </table>
          <p className="al-help">Gain or loss = proceeds − carrying amount. The proceeds are investing cash; the gain or loss is removed from operating cash flow in the indirect view.</p>
        </>
      )}
      {s.contracts.length > 0 && (
        <>
          <h3 className="al-h3">Service paid for in advance (deferred revenue)</h3>
          <table className="al-records">
            <thead><tr><th scope="col">Advance payment</th><th scope="col" className="al-num">Spread over (months)</th><th scope="col" className="al-num">Months provided</th><th scope="col" className="al-num">Still owed</th></tr></thead>
            <tbody>{s.contracts.map((c) => (
              <tr key={c.id}><th scope="row">{labels.get(c.id) ?? c.id}</th><td className="al-num tabular">{c.scheduleMonths}</td><td className="al-num tabular">{c.monthsRecognized}</td><td className="al-num tabular">{fmtCents(c.remaining)}</td></tr>
            ))}</tbody>
          </table>
        </>
      )}
      {s.deposits.length > 0 && (
        <>
          <h3 className="al-h3">Customer deposits</h3>
          <table className="al-records">
            <thead><tr><th scope="col">Deposit</th><th scope="col" className="al-num">Received this year</th><th scope="col" className="al-num">Applied to sales</th><th scope="col" className="al-num">Refunded</th><th scope="col" className="al-num">Held</th></tr></thead>
            <tbody>{s.deposits.map((d) => (
              <tr key={d.id}><th scope="row">{labels.get(d.id) ?? d.id}</th><td className="al-num tabular">{d.origin === 'opening' ? 'last year' : fmtCents(d.received)}</td><td className="al-num tabular">{fmtCents(d.applied)}</td><td className="al-num tabular">{fmtCents(d.refunded)}</td><td className="al-num tabular">{fmtCents(d.unapplied)}</td></tr>
            ))}</tbody>
          </table>
        </>
      )}
      {accruedShown && (
        <>
          <h3 className="al-h3">Wages and expenses owed</h3>
          <table className="al-records">
            <thead><tr><th scope="col">Owed for</th><th scope="col" className="al-num">At the opening</th><th scope="col" className="al-num">Now</th></tr></thead>
            <tbody>
              <tr><th scope="row">Wages</th><td className="al-num tabular">{fmtCents(s.accrued.opening.wages)}</td><td className="al-num tabular">{fmtCents(s.accrued.wages)}</td></tr>
              <tr><th scope="row">Other expenses</th><td className="al-num tabular">{fmtCents(s.accrued.opening.other)}</td><td className="al-num tabular">{fmtCents(s.accrued.other)}</td></tr>
            </tbody>
          </table>
        </>
      )}
      {creditShown && (
        <>
          <h3 className="al-h3">Credit losses</h3>
          <table className="al-records">
            <tbody>
              <tr><th scope="row">Gross receivables</th><td className="al-num tabular">{fmtCents(b.accountsReceivable)}</td></tr>
              <tr><th scope="row">Allowance for credit losses</th><td className="al-num tabular">{fmtCents(b.allowanceForCreditLosses)}</td></tr>
              <tr><th scope="row">Written off this year</th><td className="al-num tabular">{fmtCents(s.creditLosses.writtenOff)}</td></tr>
              <tr><th scope="row">Recovered this year (cash received)</th><td className="al-num tabular">{fmtCents(s.creditLosses.recovered)}</td></tr>
              <tr><th scope="row">Credit loss expense this year (net of reversals)</th><td className="al-num tabular">{fmtCents(b.creditLossExpense)}</td></tr>
            </tbody>
          </table>
        </>
      )}
      {treasuryShown && (
        <>
          <h3 className="al-h3">Treasury stock (one class of shares, at cost)</h3>
          <table className="al-records">
            <tbody>
              <tr><th scope="row">Cost of treasury shares held</th><td className="al-num tabular">{fmtCents(t.cost)}</td></tr>
              <tr><th scope="row">Paid-in capital from earlier reissues above cost</th><td className="al-num tabular">{fmtCents(t.gains)}</td></tr>
              <tr><th scope="row">Reissue shortfalls charged to retained earnings this year</th><td className="al-num tabular">{fmtCents(t.retainedEarningsCharged)}</td></tr>
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

export const CHECK_LABELS: Record<InvariantId, string> = {
  'safe-integers': 'Every amount is an exact whole number of cents',
  'balanced-entries': 'Every journal entry balances: debits = credits',
  'trial-balance': 'Trial balance: total debits = total credits',
  'statement-arithmetic': 'Every subtotal and total is the sum of the lines above it',
  'accounting-equation': 'Assets = liabilities + equity',
  'earnings-link': 'Retained earnings: opening + net income − dividends declared (− any treasury reissuance charge) = closing',
  'cash-link': 'Cash on the cash flow statement = cash on the balance sheet',
  'category-totals': 'Operating + investing + financing = change in cash',
  'method-agreement': 'Operating cash flow is the same by the indirect and direct methods',
  'noncash-neutral': 'Noncash items (accruals, depreciation, declared dividends) move no cash',
  'income-tax': 'Income tax = max(0, pre-tax income) × rate when tax is on, otherwise 0',
  'subledger-reconciliation': 'Every record (equipment, loans, prepaid, dividends, contracts, deposits, accruals, treasury stock) matches the ledger',
  'allowance-bounds': 'The allowance for credit losses is between zero and gross receivables (a Lab rule)',
  'treasury-bounds': 'Treasury stock and paid-in capital from reissuing it are never negative',
  'gain-loss-neutrality': 'Disposal cash is investing only: the gain or loss is removed from operating cash flow',
  'inventory-conservation': 'Inventory tracked by units is never created or destroyed: opening + bought + returned − sold (− written down) = on hand',
  'long-lived-asset-bounds': 'No equipment or intangible is depreciated, amortized or impaired below its salvage value; land is not depreciated',
  'addback-neutrality': 'Amortization and impairment move no cash: each is added back in full in the indirect method',
};

export function ChecksPanel({ report }: { report: Report }) {
  return (
    <div className="al-details-body">
      <Explain concept={CONCEPTS.labReconciliation} context={explainReconciliation(report)} trigger="Distress or an accounting error?" />
      <Disclosure label="What the checks mean">
        <p className="al-help">The engine checks these after every transaction and refuses any transaction that would break one. They are accounting identities, apart from the one marked as a Lab rule.</p>
      </Disclosure>
      <ul className="al-checks">
        {report.invariants.map((i) => (
          <li key={i.id} className={i.ok ? 'is-ok' : 'is-bad'}>
            <span aria-hidden="true">{i.ok ? '✓' : '✗'}</span> {CHECK_LABELS[i.id]}<span className="al-sr">{i.ok ? ': holds' : ': does not hold'}</span>
            {!i.ok && <span className="al-check-detail">{i.detail}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Every Lab idea, closed until asked for. */
export function ConceptsPanel() {
  return (
    <div className="al-details-body al-concepts">
      <p className="al-help">Optional reading. Open whatever you are curious about, in any order.</p>
      {LAB_CONCEPTS.map((id) => <Explain key={id} concept={CONCEPTS[id]} trigger={CONCEPTS[id].label} />)}
    </div>
  );
}

/** Phase 5E.3: the cost flow choices, with LIFO's limits in its label (ROADMAP risk table: "LIFO taught without its limits"). */
export const COST_FLOW_OPTIONS: readonly { value: CostFlow; label: string }[] = [
  { value: 'fifo', label: 'FIFO (first in, first out)' },
  { value: 'movingAverage', label: 'Moving average' },
  { value: 'lifo', label: 'LIFO (last in, first out): US GAAP only, prohibited under IFRS' },
];

type CostFlowProps = {
  /** Phase 5E.3: the business's own report, to tell whether units are tracked and how many sales a change re-measures. */
  report?: Report;
  /** Changes the policy; returns false when the Lab refused it (the reason is shown by the screen). */
  onCostFlow?: (flow: CostFlow) => boolean;
};

export function AssumptionsPanel({ doc, report, onCostFlow }: { doc: LabDocument } & CostFlowProps) {
  const t = doc.settings.incomeTax;
  return (
    <div className="al-details-body">
      <p className="al-help">Simplified sandbox policies for this Lab, not universal accounting rules. Accrual accounting with US GAAP cash flow classification; income tax is currently {t.enabled ? `on at ${fmtPpm(Math.round(t.rate * 1e6))}` : 'off'}.</p>
      {report && onCostFlow && <CostFlowPolicy doc={doc} report={report} onCostFlow={onCostFlow} />}
      <dl className="al-policies">
        {SANDBOX_POLICIES.map((p) => <div key={p.title}><dt>{p.title}</dt><dd>{p.text}</dd></div>)}
      </dl>
    </div>
  );
}

/**
 * Phase 5E.3: the inventory cost flow, a policy of the whole document (decision D9). Shown where the policies are
 * described, not beside the statements. Changing it re-measures every sale of the year by units; what was bought
 * and sold, and every cash flow, stays the same. The change waits for confirmation when it would re-measure sales.
 */
function CostFlowPolicy({ doc, report, onCostFlow }: { doc: LabDocument; report: Report; onCostFlow: (flow: CostFlow) => boolean }) {
  const current = doc.settings.inventoryCostFlow ?? 'fifo';
  const [pending, setPending] = useState<CostFlow | null>(null);
  const inv = report.subledgers.inventory;
  const sales = inv.sales.length;
  const label = (f: CostFlow) => COST_FLOW_OPTIONS.find((o) => o.value === f)?.label ?? f;
  const choose = (f: CostFlow) => {
    if (f === current) { setPending(null); return; }
    if (sales > 0) setPending(f);
    else onCostFlow(f);
  };
  return (
    <div className="al-policy-setting">
      <label className="al-field al-field--inline">
        <span className="al-label">Inventory cost flow</span>
        <select className="al-input" value={pending ?? current} onChange={(e) => choose(e.target.value as CostFlow)}>
          {COST_FLOW_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      <p className="al-help">
        {inv.mode === 'units' ? 'Used for inventory tracked by units: it decides which layer costs go to cost of goods sold.'
          : inv.mode === 'cost' ? 'Not used by this business: its inventory is held at a stated cost, entered with each sale.'
          : 'Used once inventory is tracked by units (give units when buying or selling).'}
        {current === 'lifo' && ' LIFO is permitted under US GAAP but prohibited under IFRS (IAS 2); a US company using LIFO for tax must also use it in its financial statements (the LIFO conformity rule, IRC §472(c)). Write-downs under LIFO use lower of cost or market.'}
      </p>
      {pending && (
        <div className="al-exp-confirm" role="alertdialog" aria-label={`Change the cost flow to ${label(pending)}?`}>
          <p>This re-measures {sales} sale{sales === 1 ? '' : 's'} by {label(pending).split(' (')[0].split(':')[0]}. Purchases, units sold and every cash flow stay the same; cost of goods sold, inventory and profit can change. Undo brings the previous policy back.</p>
          <button type="button" className="al-btn al-btn--small al-btn--primary" onClick={() => { const f = pending; setPending(null); onCostFlow(f); }}>Change the policy</button>
          <button type="button" className="al-btn al-btn--small" onClick={() => setPending(null)}>Keep {label(current).split(' (')[0].split(':')[0]}</button>
        </div>
      )}
    </div>
  );
}
