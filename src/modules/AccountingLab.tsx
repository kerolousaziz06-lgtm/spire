// ============================================================
// AccountingLab.tsx -- run a fictional business one transaction at a time
// and watch the three statements respond (ACCOUNTING_LAB_SPEC §1, Phase 5C).
//
// The engine (src/lib/accounting) is the only source of financial
// results. This screen holds a document (opening position, settings,
// accepted transactions; src/lib/accountingLab/document.ts), replays it
// through the engine, and shows the engine's report. Every change (add,
// edit, delete, reorder, settings, opening position, scenario, undo) goes
// through a document action that replays first and is refused, with the
// engine's reason, if any transaction would be rejected. A refusal leaves
// the accepted business exactly as it was.
//
// Selecting a transaction shows the statements as they stood after it,
// with the change it caused beside each line: the difference between the
// engine's reports after and before it.
//
// The document and saved scenarios live in App state (persisted); undo
// and redo history lives there too, in memory.
// ============================================================
import { useMemo, useState, type KeyboardEvent } from 'react';
import { stateAt, type CostFlow, type OpeningPosition, type Transaction, type TransactionKind } from '../lib/accounting';
import {
  addTransaction, changeOpening, changeSettings, changes, commit, fmtCents, loadScenario, moveTransaction,
  nextTransactionId, redo, refusalMessages, removeTransaction, replaceTransaction, resetTransactions, runOf,
  saveScenario, renameScenario, deleteScenario, undo, describe, fillStep, BUSINESS_TEMPLATES, TEMPLATE_NOTE,
  type ActionResult, type Experiment, type ExperimentStep, type FormValues, type LabDocument, type LabScenario, type LabSession,
} from '../lib/accountingLab';
import { NumericInput } from '../components/NumericInput';
import { fractionBetween } from '../lib/numberInput';
import { TransactionForm } from '../components/accounting/TransactionForm';
import { BalanceSheet, CashFlowStatement, IncomeStatement, type CashMethod, type StatementView } from '../components/accounting/Statements';
import { AssumptionsPanel, ChangeSummary, ChecksPanel, ConceptsPanel, History, JournalPanel, RecordsPanel } from '../components/accounting/LabPanels';
import { Experiments } from '../components/accounting/Experiments';
import { Explain } from '../components/learn/Explain';
import { CONCEPTS } from '../lib/learn/concepts';
import { explainCashMethods } from '../lib/learn/accounting';
import { OpeningEditor } from '../components/accounting/OpeningEditor';
import { ScenarioPanel } from '../components/accounting/ScenarioPanel';
import './AccountingLab.css';

type Tab = 'journal' | 'records' | 'checks' | 'concepts' | 'assumptions' | 'opening';
const TABS: { id: Tab; label: string }[] = [
  { id: 'journal', label: 'Journal' },
  { id: 'records', label: 'Records' },
  { id: 'checks', label: 'Checks' },
  { id: 'concepts', label: 'Concepts' },
  { id: 'assumptions', label: 'Assumptions' },
  { id: 'opening', label: 'Opening position' },
];

type Banner = { kind: 'error' | 'info'; title: string; messages: string[] } | null;

type Props = {
  session: LabSession;
  onSession: (s: LabSession) => void;
  scenarios: LabScenario[];
  onScenarios: (s: LabScenario[]) => void;
  droppedScenarios: number;
  notices: string[];
  onDismissNotices: () => void;
};

export function AccountingLab({ session, onSession, scenarios, onScenarios, droppedScenarios, notices, onDismissNotices }: Props) {
  const doc = session.doc;
  const run = useMemo(() => runOf(doc), [doc]);
  const n = doc.transactions.length;

  const [selected, setSelected] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [method, setMethod] = useState<CashMethod>('indirect');
  const [showBefore, setShowBefore] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [tab, setTab] = useState<Tab>('journal');
  const [advanced, setAdvanced] = useState(false);
  const [banner, setBanner] = useState<Banner>(null);
  const [scenariosOpen, setScenariosOpen] = useState(false);
  const [experimentsOpen, setExperimentsOpen] = useState(false);
  const [experimentId, setExperimentId] = useState<string | null>(null);
  const [experimentNote, setExperimentNote] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<{ kind: TransactionKind; values: FormValues; n: number } | null>(null);

  const step = selected === null ? n : Math.min(selected, n);
  const after = stateAt(run, step).report;
  const before = step > 0 ? stateAt(run, step - 1).report : null;
  const delta = useMemo(() => (before ? changes(before, after) : null), [before, after]);
  const record = step > 0 ? run.history[step - 1] : null;
  const view: StatementView = { after, before, delta, showBefore, showAll, step: step === 0 ? 'opening' : `#${step}` };
  const editingTx = editing !== null && editing < n ? { index: editing, tx: doc.transactions[editing] } : null;
  const formReport = editingTx ? stateAt(run, editingTx.index).report : run.final.report;
  const failing = after.invariants.filter((i) => !i.ok).length;
  const tax = doc.settings.incomeTax;

  /** Applies an accepted action; returns the refusal messages otherwise. */
  function apply(res: ActionResult, focus: number | null): string[] | null {
    if (!res.ok) return refusalMessages(res, focus);
    onSession(commit(session, res.doc));
    return null;
  }

  function submit(tx: Transaction): string[] | null {
    if (editingTx) {
      const i = editingTx.index;
      const r = apply(replaceTransaction(doc, i, tx), i);
      if (!r) { setEditing(null); setSelected(i + 1); setBanner({ kind: 'info', title: `#${i + 1} changed`, messages: ['Every later transaction was replayed and is still accepted. Undo restores the previous version.'] }); }
      return r;
    }
    const r = apply(addTransaction(doc, tx), n);
    if (!r) { setSelected(null); setBanner(null); }
    return r;
  }

  function act(res: ActionResult, ok: Banner, failTitle: string, after?: () => void) {
    const r = apply(res, null);
    if (r) setBanner({ kind: 'error', title: failTitle, messages: [...r, 'Nothing has changed.'] });
    else { setBanner(ok); after?.(); }
  }

  const remove = (i: number) => act(removeTransaction(doc, i), { kind: 'info', title: `Deleted #${i + 1}`, messages: [`${describe(doc.transactions[i], doc)}. Undo brings it back.`] }, `#${i + 1} cannot be deleted`, () => { setSelected(null); setEditing(null); });
  const move = (from: number, to: number) => act(moveTransaction(doc, from, to), null, `#${from + 1} cannot move there`, () => { setSelected(to + 1); setEditing(null); });

  function setTax(enabled: boolean, rate: number) {
    // 5E.3: the other settings (the cost flow) are kept; was changeSettings(doc, { incomeTax: { enabled, rate } }).
    act(changeSettings(doc, { ...doc.settings, incomeTax: { enabled, rate } }), null, enabled === tax.enabled ? 'The tax rate cannot change' : `Income tax cannot be turned ${enabled ? 'on' : 'off'}`);
  }

  /** Phase 5E.3: the inventory cost flow, a policy of the whole document. */
  function setCostFlow(flow: CostFlow): boolean {
    const res = changeSettings(doc, { ...doc.settings, inventoryCostFlow: flow });
    act(res, null, 'The cost flow cannot change');
    return res.ok;
  }

  function reset() {
    if (n === 0) return;
    onSession(commit(session, resetTransactions(doc)));
    setSelected(null); setEditing(null);
    setBanner({ kind: 'info', title: 'Back to the opening position', messages: [`${n} transaction${n === 1 ? '' : 's'} cleared. Undo brings them back.`] });
  }

  function travel(next: LabSession) {
    if (next === session) return;
    onSession(next);
    setSelected(null); setEditing(null); setBanner(null);
  }

  function loadSample(d: LabDocument) {
    onSession(commit(session, { ...d, opening: d.opening, transactions: [] }));
    setSelected(null); setEditing(null);
    const template = BUSINESS_TEMPLATES.find((t) => t.document === d);
    setBanner({ kind: 'info', title: `Started from ${d.name}`, messages: [
      ...(template ? [`${TEMPLATE_NOTE} Its assumptions are listed under the opening position.`] : []),
      'Undo returns to what you had.',
    ] });
  }

  function applyOpening(opening: OpeningPosition, name: string, clear: boolean): string[] | null {
    const base = clear ? { ...doc, transactions: [] } : doc;
    const r = apply(changeOpening(base, opening, name), null);
    if (!r) { setSelected(null); setEditing(null); }
    return r;
  }

  function startExperiment(e: Experiment) {
    onSession(commit(session, e.start));
    setExperimentId(e.id); setExperimentNote(null); setSelected(null); setEditing(null); setPrefill(null);
    setBanner({ kind: 'info', title: `Experiment: ${e.title}`, messages: ['Undo returns to what you had.'] });
  }

  function fill(s: ExperimentStep) {
    const r = fillStep(s, run.final.report, doc);
    if (!r.ok) { setExperimentNote(r.reason); return; }
    setExperimentNote(null); setSelected(null); setEditing(null);
    setPrefill((p) => ({ kind: s.kind, values: r.values, n: (p?.n ?? 0) + 1 }));
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const t = e.target as HTMLElement;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      travel(e.shiftKey ? redo(session) : undo(session));
    }
  }

  function tabKey(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next = (i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length;
    setTab(TABS[next].id);
    document.getElementById(`al-tab-${TABS[next].id}`)?.focus();
  }

  const bs = after.balanceSheet;
  return (
    <div className="al" onKeyDown={onKey}>
      <header className="al-header">
        <div>
          <div className="al-kicker">Accounting Lab · the business you are exploring</div>
          <h1 className="al-title">{doc.name}</h1>
        </div>
        <div className="al-toolbar" role="toolbar" aria-label="Lab controls">
          <div className="al-toolgroup" role="group" aria-label="Your changes">
          <button type="button" className="al-btn" onClick={() => travel(undo(session))} disabled={session.past.length === 0} title="Undo (Ctrl or ⌘ Z)">Undo</button>
          <button type="button" className="al-btn" onClick={() => travel(redo(session))} disabled={session.future.length === 0} title="Redo (Shift Ctrl or ⌘ Z)">Redo</button>
          <button type="button" className="al-btn" onClick={reset} disabled={n === 0}>Reset to opening</button>
          </div>
          {/* The explore group is where later phases attach experiments and analysis; it holds only working controls. */}
          <div className="al-toolgroup" role="group" aria-label="Explore">
          <button type="button" className="al-btn" aria-expanded={experimentsOpen} aria-controls="al-experiments" onClick={() => setExperimentsOpen((o) => !o)}>Experiments</button>
          <button type="button" className="al-btn" aria-expanded={scenariosOpen} aria-controls="al-scenarios" onClick={() => setScenariosOpen((o) => !o)}>Scenarios{scenarios.length ? ` (${scenarios.length})` : ''}</button>
          </div>
        </div>
      </header>

      {notices.length > 0 && (
        <div className="al-banner is-error" role="alert">
          <ul>{notices.map((m, i) => <li key={i}>{m}</li>)}</ul>
          <button type="button" className="al-btn al-btn--small" onClick={onDismissNotices}>Dismiss</button>
        </div>
      )}

      <div className="al-statusbar">
        <p className={`al-equation ${failing === 0 ? 'is-ok' : 'is-bad'}`} aria-live="polite">
          <span className="al-eq-part"><span className="al-eq-label">Assets</span> <span className="tabular">{fmtCents(bs.totalAssets, { symbol: true })}</span></span>
          <span className="al-eq-op">=</span>
          <span className="al-eq-part"><span className="al-eq-label">Liabilities</span> <span className="tabular">{fmtCents(bs.totalLiabilities, { symbol: true })}</span></span>
          <span className="al-eq-op">+</span>
          <span className="al-eq-part"><span className="al-eq-label">Equity</span> <span className="tabular">{fmtCents(bs.totalEquity, { symbol: true })}</span></span>
          <span className="al-eq-at">{step === 0 ? 'at the opening' : step === n ? 'now' : `after #${step}`}</span>
        </p>
        <button type="button" className={`al-checks-badge ${failing === 0 ? 'is-ok' : 'is-bad'}`} onClick={() => setTab('checks')}>
          <span aria-hidden="true">{failing === 0 ? '✓' : '✗'}</span> {after.invariants.length - failing} of {after.invariants.length} checks hold
        </button>
        <div className="al-tax">
          <label className="al-toggle"><input type="checkbox" checked={tax.enabled} onChange={(e) => setTax(e.target.checked, tax.rate)} /> Income tax</label>
          {tax.enabled && (
            <label className="al-tax-rate">
              <span className="al-sr">Income tax rate (%)</span>
              <NumericInput className="al-input al-input--rate tabular" value={tax.rate} percent validate={fractionBetween(0, 1)} onCommit={(r) => { if (r !== null && r !== tax.rate) setTax(true, r); }} />
              <span aria-hidden="true">%</span>
            </label>
          )}
        </div>
      </div>

      {banner && (
        <div className={`al-banner ${banner.kind === 'error' ? 'is-error' : 'is-info'}`} role={banner.kind === 'error' ? 'alert' : 'status'}>
          <div><strong>{banner.title}</strong>{banner.messages.length > 0 && <ul>{banner.messages.map((m, i) => <li key={i}>{m}</li>)}</ul>}</div>
          <button type="button" className="al-btn al-btn--small" onClick={() => setBanner(null)} aria-label="Dismiss message">Dismiss</button>
        </div>
      )}

      {scenariosOpen && (
        <section id="al-scenarios" className="al-card" aria-label="Saved scenarios">
          <ScenarioPanel
            scenarios={scenarios} currentName={doc.name} doc={doc} dropped={droppedScenarios}
            onSave={(name) => onScenarios(saveScenario(scenarios, name, doc, Date.now(), `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`))}
            onLoad={(s) => {
              const r = loadScenario(s);
              if (!r.ok) return r.message;
              onSession(commit(session, r.doc));
              setSelected(null); setEditing(null); setBanner(null);
              return null;
            }}
            onRename={(id, name) => onScenarios(renameScenario(scenarios, id, name))}
            onDelete={(id) => onScenarios(deleteScenario(scenarios, id))}
          />
        </section>
      )}

      {experimentsOpen && (
        <section id="al-experiments" className="al-card" aria-label="Experiments">
          <Experiments doc={doc} report={run.final.report} opening={stateAt(run, 0).report} activeId={experimentId} message={experimentNote}
            onStart={startExperiment} onLeave={() => { setExperimentId(null); setExperimentNote(null); setPrefill(null); }} onFill={fill} />
        </section>
      )}

      <div className="al-layout">
        <aside className="al-side">
          <div className="al-slot-form">
          <TransactionForm
            doc={doc} report={formReport} editing={editingTx} nextId={nextTransactionId(doc)}
            onSubmit={submit} onCancelEdit={() => setEditing(null)} advanced={advanced} onAdvanced={setAdvanced} prefill={prefill}
          />
          </div>
          <div className="al-slot-history">
          <History doc={doc} step={step} onSelect={(k) => setSelected(k === n ? null : k)} onEdit={(i) => { setEditing(i); setSelected(i + 1); }}
            onDelete={remove} onMove={move} editingIndex={editingTx?.index ?? null} />
          </div>
        </aside>

        <div className="al-main">
          <div className="al-slot-impact">
          <ChangeSummary doc={doc} step={step} record={record} delta={delta} latest={step === n} onLatest={() => setSelected(null)} report={after} />
          </div>
          <div className="al-slot-rest">
          <h2 className="al-section-title">Where the business stands <span className="al-section-sub">cumulative statements{step === n ? '' : ` after #${step}`}</span></h2>

          <div className="al-viewbar" role="group" aria-label="Statement view">
            <div className="al-seg" role="radiogroup" aria-label="Cash flow method">
              <span className="al-label">Cash flow</span>
              {(['indirect', 'direct'] as const).map((m) => (
                <label key={m} className={`al-seg-opt ${method === m ? 'is-active' : ''}`}>
                  <input type="radio" name="al-method" value={m} checked={method === m} onChange={() => setMethod(m)} />{m === 'indirect' ? 'Indirect' : 'Direct'}
                </label>
              ))}
            </div>
            <label className="al-toggle"><input type="checkbox" checked={showBefore} onChange={(e) => setShowBefore(e.target.checked)} disabled={step === 0} /> Show before</label>
            <label className="al-toggle"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show zero lines</label>
          </div>

          <Explain concept={CONCEPTS.labCashMethods} context={explainCashMethods(after)} trigger="Direct and indirect cash flow" />

          <div className={`al-statements${showBefore && step > 0 ? ' is-wide' : ''}`}>
            <IncomeStatement v={view} />
            <BalanceSheet v={view} />
            <CashFlowStatement v={view} method={method} />
          </div>

          <section className="al-card al-details" aria-label="Details">
            <p className="al-kicker">Supporting detail</p>
            <div className="al-tabs" role="tablist" aria-label="Details">
              {TABS.map((t, i) => (
                <button key={t.id} id={`al-tab-${t.id}`} type="button" role="tab" aria-selected={tab === t.id} aria-controls="al-tabpanel"
                  tabIndex={tab === t.id ? 0 : -1} className={`al-tab ${tab === t.id ? 'is-active' : ''}${i === 3 ? ' has-gap' : ''}`} onClick={() => setTab(t.id)} onKeyDown={(e) => tabKey(e, i)}>
                  {t.label}{t.id === 'checks' && failing > 0 ? ' ✗' : ''}
                </button>
              ))}
            </div>
            <div id="al-tabpanel" role="tabpanel" aria-labelledby={`al-tab-${tab}`}>
              {tab === 'journal' && <JournalPanel report={after} doc={doc} />}
              {tab === 'records' && <RecordsPanel report={after} doc={doc} />}
              {tab === 'checks' && <ChecksPanel report={after} />}
              {tab === 'concepts' && <ConceptsPanel />}
              {tab === 'assumptions' && <AssumptionsPanel doc={doc} report={run.final.report} onCostFlow={setCostFlow} />}
              {tab === 'opening' && <OpeningEditor doc={doc} onApply={applyOpening} onLoadSample={loadSample} />}
            </div>
          </section>
          </div>
        </div>
      </div>
    </div>
  );
}
