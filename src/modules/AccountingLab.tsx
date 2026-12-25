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
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { stateAt, type CostFlow, type OpeningPosition, type Transaction, type TransactionKind } from '../lib/accounting';
import {
  addTransaction, changeOpening, changeSettings, changes, commit, fmtCents, loadScenario, moveTransaction,
  nextTransactionId, redo, refusalMessages, removeTransaction, replaceTransaction, resetTransactions, runOf,
  saveScenario, renameScenario, deleteScenario, undo, describe, fillStep, BUSINESS_TEMPLATES, TEMPLATE_NOTE,
  type ActionResult, type Experiment, type ExperimentPrefs, type ExperimentStep, type FormValues, type LabDocument, type LabScenario, type LabSession,
  type ScenarioParent,
} from '../lib/accountingLab';
import { NumericInput } from '../components/NumericInput';
import { fractionBetween } from '../lib/numberInput';
import { TransactionForm } from '../components/accounting/TransactionForm';
import { BalanceSheet, CashFlowStatement, IncomeStatement, type CashMethod, type StatementView } from '../components/accounting/Statements';
import { AssumptionsPanel, ChangeSummary, ConceptsPanel, History, JournalPanel, RecordsPanel, VerificationPanel, type StatementId } from '../components/accounting/LabPanels';
import { ExperimentWorkspace } from '../components/accounting/ExperimentWorkspace';
import { AnalysisWorkspace } from '../components/accounting/AnalysisWorkspace';
import { Explain } from '../components/learn/Explain';
import { CONCEPTS } from '../lib/learn/concepts';
import { explainCashMethods } from '../lib/learn/accounting';
import { OpeningEditor } from '../components/accounting/OpeningEditor';
import { ScenarioPanel } from '../components/accounting/ScenarioPanel';
import './AccountingLab.css';

// D14 corrective pass: the old six "details" tabs are separated by what they are for.
//   statements   Income statement | Balance sheet | Cash flow, one full statement at a time at a fixed place
//   activity     Transactions | Journal (the activity workspace, beside the form)
//   support      Records | Checks and trial balance (supporting information and accounting verification)
//   panel        Opening position and templates, Assumptions (business setup and model), Concepts (reference)
type SupportTab = 'records' | 'checks';
type ActivityTab = 'transactions' | 'journal';
type PanelId = 'opening' | 'assumptions' | 'concepts';
const STATEMENTS: { id: StatementId; label: string }[] = [
  { id: 'income', label: 'Income statement' },
  { id: 'balance', label: 'Balance sheet' },
  { id: 'cash', label: 'Cash flow' },
];
const SUPPORT: { id: SupportTab; label: string }[] = [
  { id: 'records', label: 'Records' },
  { id: 'checks', label: 'Checks and trial balance' },
];
const ACTIVITY: { id: ActivityTab; label: string }[] = [
  { id: 'transactions', label: 'Transactions' },
  { id: 'journal', label: 'Journal' },
];
const PANELS: { id: PanelId; label: string; title: string }[] = [
  { id: 'opening', label: 'Opening position and templates', title: 'Opening position and templates' },
  { id: 'assumptions', label: 'Assumptions', title: 'Assumptions and methods' },
  { id: 'concepts', label: 'Concepts', title: 'Concepts' },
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
  /** Phase 5E.4A: what the experiment workspace remembers (the experiment, values and baselines). */
  experimentPrefs: ExperimentPrefs;
  onExperimentPrefs: (p: ExperimentPrefs) => void;
};

export function AccountingLab({ session, onSession, scenarios, onScenarios, droppedScenarios, notices, onDismissNotices, experimentPrefs, onExperimentPrefs }: Props) {
  const doc = session.doc;
  const run = useMemo(() => runOf(doc), [doc]);
  const n = doc.transactions.length;

  const [selected, setSelected] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [method, setMethod] = useState<CashMethod>('indirect');
  const [showBefore, setShowBefore] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [stmt, setStmt] = useState<StatementId>('income');
  const [support, setSupport] = useState<SupportTab>('records');
  const [activity, setActivity] = useState<ActivityTab>('transactions');
  const [panel, setPanel] = useState<PanelId | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [banner, setBanner] = useState<Banner>(null);
  const [scenariosOpen, setScenariosOpen] = useState(false);
  const [experimentsOpen, setExperimentsOpen] = useState(false);
  const [analysisOpen, setAnalysisOpen] = useState(false);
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
    act(changeSettings(doc, { ...doc.settings, incomeTax: { enabled, rate } }), null, `Income tax cannot be turned ${enabled ? 'on' : 'off'}`);
  }

  // One edit of the rate is one step of history, however many keystrokes it took: every preview is applied to the
  // session as it was when the edit began, and going back to that rate brings that session back, undo and redo included.
  const rateEdit = useRef<LabSession | null>(null);
  function setTaxRate(rate: number) {
    const start = rateEdit.current ?? session;
    const settings = start.doc.settings;
    const res = rate === settings.incomeTax.rate ? null : changeSettings(start.doc, { ...settings, incomeTax: { ...settings.incomeTax, rate } });
    onSession(res?.ok ? commit(start, res.doc) : start);
    setBanner(res && !res.ok ? { kind: 'error', title: 'The tax rate cannot change', messages: [...refusalMessages(res, null), 'Nothing has changed.'] } : null);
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

  /**
   * Phase 5E.4A: Apply from the experiment workspace. The candidate was built and accepted by the engine there; it
   * becomes the business as ONE commit, so one Undo returns exactly to the business before it.
   */
  function applyExperiment(next: LabDocument, what: string, mode: 'replace' | 'settings') {
    onSession(commit(session, next));
    setSelected(null); setEditing(null); setPrefill(null);
    if (mode === 'replace') { setExperimentId(null); setExperimentNote(null); }
    setBanner({ kind: 'info', title: `Applied: ${what}`, messages: [mode === 'replace' ? 'It is now your business. Undo brings back what you had.' : 'Your recorded transactions are unchanged; only the setting changed. Undo restores it.'] });
  }

  function saveBranch(name: string, branchDoc: LabDocument, parent: ScenarioParent) {
    onScenarios(saveScenario(scenarios, name, branchDoc, Date.now(), `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, parent));
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const t = e.target as HTMLElement;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      travel(e.shiftKey ? redo(session) : undo(session));
    }
  }

  /** Arrow keys move between the tabs of one tablist and select the tab they land on. */
  function tabKey<T extends string>(e: KeyboardEvent<HTMLButtonElement>, ids: readonly T[], i: number, set: (id: T) => void, prefix: string) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length;
    set(ids[next]);
    document.getElementById(`${prefix}-${ids[next]}`)?.focus();
  }

  /** A summary tile opens its full statement and puts focus on the tab, so the keyboard follows. */
  function openStatement(id: StatementId) {
    setStmt(id);
    const tabEl = document.getElementById(`al-stmt-tab-${id}`);
    tabEl?.focus();
    tabEl?.scrollIntoView?.({ block: 'nearest' });
  }

  function showChecks() {
    setSupport('checks');
    const el = document.getElementById('al-support-tab-checks');
    el?.focus();
    el?.scrollIntoView?.({ block: 'nearest' });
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
          {/* The business: where it starts and how the model is set. Opens a panel; closes with the same button. */}
          <div className="al-toolgroup" role="group" aria-label="Business">
            {PANELS.filter((p) => p.id !== 'concepts').map((p) => (
              <button key={p.id} type="button" className="al-btn" aria-expanded={panel === p.id} aria-controls="al-panel" onClick={() => setPanel(panel === p.id ? null : p.id)}>{p.label}</button>
            ))}
          </div>
          {/* The explore group is where later phases attach experiments and analysis; it holds only working controls. */}
          <div className="al-toolgroup" role="group" aria-label="Explore">
            <button type="button" className="al-btn" aria-expanded={experimentsOpen} aria-controls="al-experiments" onClick={() => setExperimentsOpen((o) => !o)}>Experiments</button>
            <button type="button" className="al-btn" aria-expanded={scenariosOpen} aria-controls="al-scenarios" onClick={() => setScenariosOpen((o) => !o)}>Scenarios{scenarios.length ? ` (${scenarios.length})` : ''}</button>
            <button type="button" className="al-btn" aria-expanded={analysisOpen} aria-controls="al-analysis" onClick={() => setAnalysisOpen((o) => !o)}>Analysis</button>
          </div>
          <div className="al-toolgroup" role="group" aria-label="Reference">
            <button type="button" className="al-btn" aria-expanded={panel === 'concepts'} aria-controls="al-panel" onClick={() => setPanel(panel === 'concepts' ? null : 'concepts')}>Concepts</button>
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
        <button type="button" className={`al-checks-badge ${failing === 0 ? 'is-ok' : 'is-bad'}`} onClick={showChecks}>
          <span aria-hidden="true">{failing === 0 ? '✓' : '✗'}</span> {after.invariants.length - failing} of {after.invariants.length} checks hold
        </button>
        <div className="al-tax">
          <label className="al-toggle"><input type="checkbox" checked={tax.enabled} onChange={(e) => setTax(e.target.checked, tax.rate)} /> Income tax</label>
          {tax.enabled && (
            <label className="al-tax-rate">
              <span className="al-sr">Income tax rate (%)</span>
              <NumericInput className="al-input al-input--rate tabular" value={tax.rate} percent validate={fractionBetween(0, 1)}
                onEditStart={() => { rateEdit.current = session; }} onCommit={(r) => { if (r !== null) setTaxRate(r); }} />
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
        <section id="al-experiments" className="al-card al-xw-card" aria-labelledby="al-xw-title">
          <ExperimentWorkspace
            doc={doc} scenarios={scenarios} prefs={experimentPrefs} onPrefs={onExperimentPrefs}
            onApply={applyExperiment} onSaveBranch={saveBranch} onClose={() => setExperimentsOpen(false)}
            walkthrough={{
              report: run.final.report, opening: stateAt(run, 0).report, activeId: experimentId, message: experimentNote,
              onStart: startExperiment, onLeave: () => { setExperimentId(null); setExperimentNote(null); setPrefill(null); }, onFill: fill,
            }}
          />
        </section>
      )}

      {analysisOpen && (
        <section id="al-analysis" className="al-card al-xw-card" aria-labelledby="al-fa-title">
          <AnalysisWorkspace doc={doc} run={run} scenarios={scenarios} experimentPrefs={experimentPrefs} selectedStep={selected === null ? null : Math.min(selected, n)} onClose={() => setAnalysisOpen(false)} />
        </section>
      )}

      {panel && (
        <section id="al-panel" className="al-card al-panel" aria-labelledby="al-panel-title">
          <div className="al-panel-head">
            <h2 id="al-panel-title" className="al-h2">{PANELS.find((p) => p.id === panel)!.title}</h2>
            <button type="button" className="al-btn al-btn--small" onClick={() => setPanel(null)}>Close</button>
          </div>
          {panel === 'opening' && <OpeningEditor doc={doc} onApply={applyOpening} onLoadSample={loadSample} />}
          {panel === 'assumptions' && <AssumptionsPanel doc={doc} report={run.final.report} onCostFlow={setCostFlow} />}
          {panel === 'concepts' && <ConceptsPanel />}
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
            <div className="al-tabs al-tabs--plain" role="tablist" aria-label="Activity">
              {ACTIVITY.map((x, i) => (
                <button key={x.id} id={`al-activity-tab-${x.id}`} type="button" role="tab" aria-selected={activity === x.id} aria-controls={`al-activity-panel-${x.id}`}
                  tabIndex={activity === x.id ? 0 : -1} className={`al-tab ${activity === x.id ? 'is-active' : ''}`} onClick={() => setActivity(x.id)}
                  onKeyDown={(e) => tabKey(e, ACTIVITY.map((y) => y.id), i, setActivity, 'al-activity-tab')}>{x.label}</button>
              ))}
            </div>
            {activity === 'transactions' && (
              <div id="al-activity-panel-transactions" role="tabpanel" aria-labelledby="al-activity-tab-transactions">
                <History doc={doc} step={step} onSelect={(k) => setSelected(k === n ? null : k)} onEdit={(i) => { setEditing(i); setSelected(i + 1); }}
                  onDelete={remove} onMove={move} editingIndex={editingTx?.index ?? null} />
              </div>
            )}
            {activity === 'journal' && (
              <section id="al-activity-panel-journal" role="tabpanel" aria-labelledby="al-activity-tab-journal" className="al-card al-journalcard">
                <JournalPanel report={after} doc={doc} />
              </section>
            )}
          </div>
        </aside>

        <div className="al-main">
          <div className="al-slot-impact">
            <ChangeSummary doc={doc} step={step} record={record} delta={delta} latest={step === n} onLatest={() => setSelected(null)} report={after} onOpenStatement={openStatement} />
          </div>
          <div className="al-slot-rest">
            <section className="al-card al-statements-card" aria-label="Statements">
              <div className="al-stmt-bar">
                <div className="al-tabs al-tabs--plain" role="tablist" aria-label="Statements">
                  {STATEMENTS.map((s, i) => (
                    <button key={s.id} id={`al-stmt-tab-${s.id}`} type="button" role="tab" aria-selected={stmt === s.id} aria-controls="al-stmt-panel"
                      tabIndex={stmt === s.id ? 0 : -1} className={`al-tab ${stmt === s.id ? 'is-active' : ''}`} onClick={() => setStmt(s.id)}
                      onKeyDown={(e) => tabKey(e, STATEMENTS.map((x) => x.id), i, setStmt, 'al-stmt-tab')}>{s.label}</button>
                  ))}
                </div>
                <span className="al-section-sub">cumulative{step === n ? '' : ` after #${step}`}</span>
                <div className="al-viewbar" role="group" aria-label="Statement view">
                  {stmt === 'cash' && (
                    <div className="al-seg" role="radiogroup" aria-label="Cash flow method">
                      <span className="al-label">Method</span>
                      {(['indirect', 'direct'] as const).map((m) => (
                        <label key={m} className={`al-seg-opt ${method === m ? 'is-active' : ''}`}>
                          <input type="radio" name="al-method" value={m} checked={method === m} onChange={() => setMethod(m)} />{m === 'indirect' ? 'Indirect' : 'Direct'}
                        </label>
                      ))}
                    </div>
                  )}
                  <label className="al-toggle"><input type="checkbox" checked={showBefore} onChange={(e) => setShowBefore(e.target.checked)} disabled={step === 0} /> Show before</label>
                  <label className="al-toggle"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show zero lines</label>
                </div>
              </div>
              <div id="al-stmt-panel" role="tabpanel" aria-labelledby={`al-stmt-tab-${stmt}`} className={`al-statements${showBefore && step > 0 ? ' is-wide' : ''}`}>
                {stmt === 'income' && <IncomeStatement v={view} />}
                {stmt === 'balance' && <BalanceSheet v={view} />}
                {stmt === 'cash' && (
                  <>
                    <CashFlowStatement v={view} method={method} />
                    <Explain concept={CONCEPTS.labCashMethods} context={explainCashMethods(after)} trigger="Direct and indirect cash flow" />
                  </>
                )}
              </div>
            </section>

            <section className="al-card al-details" aria-label="Supporting information">
              <div className="al-tabs al-tabs--plain" role="tablist" aria-label="Supporting information">
                {SUPPORT.map((s, i) => (
                  <button key={s.id} id={`al-support-tab-${s.id}`} type="button" role="tab" aria-selected={support === s.id} aria-controls="al-support-panel"
                    tabIndex={support === s.id ? 0 : -1} className={`al-tab ${support === s.id ? 'is-active' : ''}`} onClick={() => setSupport(s.id)}
                    onKeyDown={(e) => tabKey(e, SUPPORT.map((x) => x.id), i, setSupport, 'al-support-tab')}>
                    {s.label}{s.id === 'checks' && failing > 0 ? ' ✗' : ''}
                  </button>
                ))}
              </div>
              <div id="al-support-panel" role="tabpanel" aria-labelledby={`al-support-tab-${support}`}>
                {support === 'records' && <RecordsPanel report={after} doc={doc} />}
                {support === 'checks' && <VerificationPanel report={after} />}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
