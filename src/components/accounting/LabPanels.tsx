// ============================================================
// LabPanels.tsx -- the Accounting Lab's secondary panels: transaction
// history, what the selected transaction changed, the journal and trial
// balance, the records behind the ledger, the accounting checks and the
// sandbox policies. Every figure is read from the engine's report or the
// view helpers; nothing is summed here.
// ============================================================
import { account, cashFlowLine, type InvariantId, type JournalEntry, type Report, type Transaction, type TransactionKind } from '../../lib/accounting';
import type { HistoryRecord } from '../../lib/accounting';
import {
  INTEREST_BASIS_NOTE, SANDBOX_POLICIES, describe, fmtCents, fmtMoney, fmtPpm, plainEffects, recordLabels, touchesCash,
  type Figures, type LabDocument,
} from '../../lib/accountingLab';
import { Disclosure } from '../learn/Disclosure';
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

function Delta({ label, c }: { label: string; c: number }) {
  return (
    <div className={`al-kpi${c !== 0 ? ' is-changed' : ''}`}>
      <span className="al-kpi-label">{label}</span>
      <span className="al-kpi-value tabular">{c === 0 ? 'no change' : <><span aria-hidden="true">{c > 0 ? '▲ ' : '▼ '}</span>{fmtCents(c, { signed: true })}</>}</span>
    </div>
  );
}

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

type ChangeProps = {
  doc: LabDocument;
  step: number;
  record: HistoryRecord | null;
  delta: Figures | null;
  latest: boolean;
  onLatest: () => void;
  /** The engine's report for the position on screen. */
  report: Report;
};

export function ChangeSummary({ doc, step, record, delta, latest, onLatest, report }: ChangeProps) {
  if (!record || !delta) {
    return (
      <section className="al-card al-change" aria-labelledby="al-change-title" aria-live="polite">
        <h2 id="al-change-title" className="al-h2">Opening position</h2>
        <p className="al-summary">The statements below show where the year starts. {doc.transactions.length > 0 ? 'Select a transaction to see what it changed.' : 'Record a transaction to see what it changes.'}</p>
        {!latest && <button type="button" className="al-btn al-btn--small" onClick={onLatest}>Show the latest position</button>}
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
        <h2 id="al-change-title" className="al-h2">#{step} {describe(record.transaction as Transaction, doc)}</h2>
        {!latest && <button type="button" className="al-btn al-btn--small" onClick={onLatest}>Show the latest position</button>}
      </div>
      {!latest && <p className="al-viewing">Viewing the position after #{step} of {doc.transactions.length}. Later transactions are not included.</p>}

      {record.warnings.map((w) => <p key={w.code} className="al-warn" role="status"><strong>Warning:</strong> {w.message}</p>)}

      <div className="al-change-body">
        <div>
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
          <p className="al-cashnote">{cash ? `Cash moved: ${record.entries.flatMap((e) => e.lines.filter((l) => l.cashFlow).map((l) => cashFlowLine(l.cashFlow!).label)).join(', ')}.` : 'No cash moved.'}</p>
          {taxChange !== 0 && (
            <p className="al-taxnote">
              Income tax for the year was recalculated as well: tax expense {fmtCents(taxChange, { signed: true })}
              {(delta['bs:incomeTaxPayable'] ?? 0) !== 0 && <>, income tax payable {fmtCents(delta['bs:incomeTaxPayable'], { signed: true })}</>}
              {receivable !== 0 && <>, income tax receivable {fmtCents(receivable, { signed: true })} (assumed recoverable; no refund has been received)</>}
              . This is an accrual, not a cash payment.
            </p>
          )}
        </div>
        <div>
          <h3 className="al-h3">Effect on the statements</h3>
          <div className="al-kpis">
            <Delta label="Net income" c={delta['is=netIncome'] ?? 0} />
            <Delta label="Cash" c={delta['bs:cash'] ?? 0} />
            <Delta label="Total assets" c={delta['bs=totalAssets'] ?? 0} />
            <Delta label="Total liabilities" c={delta['bs=totalLiabilities'] ?? 0} />
            <Delta label="Total equity" c={delta['bs=totalEquity'] ?? 0} />
          </div>
          <p className="al-help">Changes caused by #{step}, from the engine&apos;s statements before and after it.</p>
        </div>
      </div>

      <Explain key={step} concept={CONCEPTS[conceptFor(record.transaction.kind as TransactionKind)]}
        context={explainTransaction(record.transaction as Transaction, delta, record.entries, report)} trigger="Why did it change?" />

      {record.entries.length > 0 && (
        <Disclosure label="Journal entry (debits = credits)">
          <JournalTable entries={record.entries} doc={doc} caption={`Journal entry for #${step}`} />
          <p className="al-help">Debits record increases in assets and expenses; credits record increases in liabilities, equity and revenue. Every entry&apos;s debits equal its credits.</p>
        </Disclosure>
      )}
    </section>
  );
}

// ---- details -----------------------------------------------------------------------------------

export function JournalPanel({ report, doc }: { report: Report; doc: LabDocument }) {
  const tb = report.trialBalance;
  return (
    <div className="al-details-body">
      <p className="al-help">Every entry posted so far, then the engine&apos;s year-end income tax entry (when tax is on). Statements are built from these entries only.</p>
      {report.journal.length === 0 ? <p className="al-empty">No entries yet.</p> : <JournalTable entries={report.journal} doc={doc} caption="Journal" />}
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
    </div>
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
};

export function ChecksPanel({ report }: { report: Report }) {
  return (
    <div className="al-details-body">
      <Explain concept={CONCEPTS.labReconciliation} context={explainReconciliation(report)} trigger="Distress or an accounting error?" />
      <p className="al-help">The engine checks these after every transaction and refuses any transaction that would break one. They are accounting identities, apart from the one marked as a Lab rule.</p>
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

export function AssumptionsPanel({ doc }: { doc: LabDocument }) {
  const t = doc.settings.incomeTax;
  return (
    <div className="al-details-body">
      <p className="al-help">Simplified sandbox policies for this Lab, not universal accounting rules. Accrual accounting with US GAAP cash flow classification; income tax is currently {t.enabled ? `on at ${fmtPpm(Math.round(t.rate * 1e6))}` : 'off'}.</p>
      <dl className="al-policies">
        {SANDBOX_POLICIES.map((p) => <div key={p.title}><dt>{p.title}</dt><dd>{p.text}</dd></div>)}
      </dl>
    </div>
  );
}
