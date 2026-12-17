// ============================================================
// AnalysisWorkspace.tsx -- the Financial Analysis workspace (Phase 5E.4B;
// ACCOUNTING_LAB_SPEC §20).
//
// Read only. Everything shown comes from src/lib/accountingLab/
// financialAnalysis.ts over the engine's reports: observations first, then
// the transactions that drove a figure, the ratios, the bridges, and
// comparisons with experiment columns and saved scenarios. One view at a
// time; evidence behind disclosures. Nothing here commits, saves or edits.
// ============================================================
import { useEffect, useMemo, useState } from 'react';
import {
  attributeFigure, BASIS_LABEL, bridge, BRIDGES, CHANGE_KIND, COMPARISON_NOTE, decompose, DECOMPOSITION_NOTE, describe,
  EXCLUDED_METRICS, EXPERIMENT_CATALOGUE, experimentColumnsComparison, experimentDefinition, FIGURES, figureSpec, findings, fmtCents,
  fmtRatio, formatMetricValue, identityAt, IDENTITY_NOTE, labMetrics, METRIC_GROUPS, PART_LABEL, PERIOD_NOTE, ratioSpec,
  fmtVariable, reportAt, scenarioComparison, sequentialRatio, STANDING_LABEL, valuesFor, attribute,
  type BridgeId, type Comparison, type ExperimentContext, type ExperimentPrefs, type FigureKey, type LabDocument, type LabMetric,
  type LabRun, type LabScenario, type MetricGroup, type Standing,
} from '../../lib/accountingLab';
import type { Report } from '../../lib/accounting';

type View = 'observations' | 'drivers' | 'ratios' | 'bridges' | 'compare';
const VIEWS: { id: View; label: string }[] = [
  { id: 'observations', label: 'Observations' },
  { id: 'drivers', label: 'Drivers' },
  { id: 'ratios', label: 'Ratios' },
  { id: 'bridges', label: 'Bridges' },
  { id: 'compare', label: 'Compare' },
];

type Props = {
  doc: LabDocument;
  run: LabRun;
  scenarios: LabScenario[];
  experimentPrefs: ExperimentPrefs;
  /** The transaction selected in the Lab's list (1-based), or null for the latest. */
  selectedStep: number | null;
  onClose: () => void;
};

const $ = (c: number) => fmtCents(c, { symbol: true });
const $s = (c: number) => fmtCents(c, { symbol: true, signed: true });
const pointLabel = (k: number, n: number) => (k === 0 ? 'the opening position' : k === n ? `now (after #${k})` : `after #${k}`);

export function AnalysisWorkspace({ doc, run, scenarios, experimentPrefs, selectedStep, onClose }: Props) {
  const n = doc.transactions.length;
  const [view, setView] = useState<View>('observations');
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(n);
  // Keep the range inside the business as transactions are added or removed; a new transaction moves "now" with it.
  useEffect(() => { setTo(n); setFrom((f) => Math.min(f, n)); }, [n]);
  const lo = Math.min(from, n), hi = Math.max(Math.min(to, n), lo);
  const a = reportAt(run, lo), b = reportAt(run, hi), opening = reportAt(run, 0);

  const focusTab = (i: number) => document.getElementById(`al-fa-tab-${VIEWS[i].id}`)?.focus();
  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    const next = e.key === 'ArrowRight' ? (i + 1) % VIEWS.length : e.key === 'ArrowLeft' ? (i + VIEWS.length - 1) % VIEWS.length : e.key === 'Home' ? 0 : e.key === 'End' ? VIEWS.length - 1 : null;
    if (next === null) return;
    e.preventDefault(); setView(VIEWS[next].id); focusTab(next);
  };

  return (
    <div className="al-fa">
      <div className="al-xw-head">
        <div>
          <h2 className="al-h2" id="al-fa-title">Financial analysis</h2>
          <p className="al-summary">What happened, which transactions contributed, and what the figures cannot tell you. <strong>Read only:</strong> nothing here changes your business.</p>
        </div>
        <button type="button" className="al-btn al-btn--small" onClick={onClose}>Close analysis</button>
      </div>

      {view !== 'compare' && (
        <div className="al-fa-range" role="group" aria-label="Points compared">
          <label className="al-field al-field--inline">
            <span className="al-label">Baseline</span>
            <select value={lo} onChange={(e) => { const k = Number(e.target.value); setFrom(k); if (k > hi) setTo(k); }}>
              {Array.from({ length: n + 1 }, (_, k) => <option key={k} value={k}>{k === 0 ? 'Opening position' : `After #${k}: ${describe(doc.transactions[k - 1], doc)}`}</option>)}
            </select>
          </label>
          <label className="al-field al-field--inline">
            <span className="al-label">Current point</span>
            <select value={hi} onChange={(e) => { const k = Number(e.target.value); setTo(k); if (k < lo) setFrom(k); }}>
              {Array.from({ length: n + 1 }, (_, k) => <option key={k} value={k}>{k === 0 ? 'Opening position' : k === n ? `Now (after #${k})` : `After #${k}: ${describe(doc.transactions[k - 1], doc)}`}</option>)}
            </select>
          </label>
          <p className="al-fa-scope" role="status">Compared with: {pointLabel(lo, n)}. Current: {pointLabel(hi, n)}.</p>
        </div>
      )}

      <div className="al-tabs al-fa-tabs" role="tablist" aria-label="Analysis views">
        {VIEWS.map((v, i) => (
          <button key={v.id} id={`al-fa-tab-${v.id}`} type="button" role="tab" aria-selected={view === v.id} aria-controls="al-fa-panel"
            tabIndex={view === v.id ? 0 : -1} className={`al-tab ${view === v.id ? 'is-active' : ''}`} onClick={() => setView(v.id)} onKeyDown={(e) => onTabKey(e, i)}>{v.label}</button>
        ))}
      </div>

      <div id="al-fa-panel" role="tabpanel" aria-labelledby={`al-fa-tab-${view}`} className="al-fa-panel" data-view={view}>
        {view === 'observations' && <Observations a={a} b={b} opening={opening} lo={lo} hi={hi} />}
        {view === 'drivers' && <Drivers doc={doc} run={run} lo={lo} hi={hi} initialFocus={selectedStep} />}
        {view === 'ratios' && <Ratios doc={doc} run={run} a={a} b={b} opening={opening} lo={lo} hi={hi} />}
        {view === 'bridges' && <Bridges doc={doc} run={run} lo={lo} hi={hi} />}
        {view === 'compare' && <Compare doc={doc} scenarios={scenarios} prefs={experimentPrefs} />}
      </div>
    </div>
  );
}

// ---- observations ------------------------------------------------------------------------------

function Observations({ a, b, opening, lo, hi }: { a: Report; b: Report; opening: Report; lo: number; hi: number }) {
  const all = useMemo(() => findings({ a, b, opening }), [a, b, opening]);
  const top = all.slice(0, 3), rest = all.slice(3);
  return (
    <>
      {lo === hi
        ? <p className="al-note">The baseline and the current point are the same, so nothing changed between them. Choose an earlier baseline or a later point.</p>
        : all.length === 0
          ? <p className="al-note">None of the observation rules applies between these two points. The ratios, drivers and bridges still show what changed.</p>
          : <div className="al-fa-findings">{top.map((f) => <FindingCard key={f.id} f={f} />)}</div>}
      {rest.length > 0 && (
        <details className="al-fa-more">
          <summary>More observations ({rest.length})</summary>
          <div className="al-fa-findings">{rest.map((f) => <FindingCard key={f.id} f={f} />)}</div>
        </details>
      )}
      <details className="al-fa-more">
        <summary>What this analysis does not provide</summary>
        <ul className="al-fa-excluded">{EXCLUDED_METRICS.map((x) => <li key={x.label}><strong>{x.label}.</strong> {x.reason}</li>)}</ul>
        <p className="al-help">Every observation is a rule over the engine’s figures; each states its figures. Higher margins, lower debt or a higher return on equity are not treated as better in themselves: what suits a business depends on facts the Lab does not have.</p>
      </details>
    </>
  );
}

function FindingCard({ f }: { f: ReturnType<typeof findings>[number] }) {
  return (
    <article className="al-fa-finding" data-finding={f.id} aria-labelledby={`al-fa-f-${f.id}`}>
      <h3 className="al-fa-ftitle" id={`al-fa-f-${f.id}`}>{f.title}</h3>
      <dl className="al-fa-parts">
        {f.parts.map((p, i) => (
          <div key={i} className={`al-fa-part is-${p.kind}`} data-kind={p.kind}>
            <dt>{PART_LABEL[p.kind]}</dt>
            <dd>{p.text}</dd>
          </div>
        ))}
      </dl>
      <details className="al-fa-evidence">
        <summary>Figures behind this</summary>
        <ul>{f.cites.map((c, i) => <li key={i}><span>{c.label}</span> <span className="tabular">{$(c.value)}</span></li>)}</ul>
      </details>
    </article>
  );
}

// ---- drivers -----------------------------------------------------------------------------------

function Drivers({ doc, run, lo, hi, initialFocus }: { doc: LabDocument; run: LabRun; lo: number; hi: number; initialFocus: number | null }) {
  const [key, setKey] = useState<FigureKey>('netIncome');
  // Starts on the transaction selected in the Lab's list, so the analysis follows what the student is looking at.
  const [focus, setFocus] = useState<number | null>(initialFocus);
  const att = useMemo(() => attributeFigure(run, lo, hi, key), [run, lo, hi, key]);
  const spec = figureSpec(key);
  const nonzero = att.steps.filter((s) => s.change !== 0).sort((x, y) => Math.abs(y.change) - Math.abs(x.change) || x.step - y.step);
  const shown = nonzero.slice(0, 8), others = nonzero.slice(8);
  const otherSum = others.reduce((s, x) => s + x.change, 0);
  const max = Math.max(1, ...shown.map((s) => Math.abs(s.change)), Math.abs(otherSum));
  const sum = att.steps.reduce((s, x) => s + x.change, 0);
  const sel = focus !== null && focus > lo && focus <= hi ? focus : hi > lo ? hi : null;
  const selStep = sel !== null ? att.steps.find((s) => s.step === sel) ?? null : null;
  const id = sel !== null ? identityAt(run, sel) : null;
  const groups = [...new Set(FIGURES.map((f) => f.group))];
  return (
    <>
      <div className="al-fa-controls">
        <label className="al-field al-field--inline">
          <span className="al-label">Figure</span>
          <select value={key} onChange={(e) => setKey(e.target.value as FigureKey)}>
            {groups.map((g) => <optgroup key={g} label={g}>{FIGURES.filter((f) => f.group === g).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</optgroup>)}
          </select>
        </label>
        {hi > lo && (
          <label className="al-field al-field--inline">
            <span className="al-label">Transaction</span>
            <select value={sel ?? ''} onChange={(e) => setFocus(Number(e.target.value))}>
              {Array.from({ length: hi - lo }, (_, i) => lo + i + 1).map((k) => <option key={k} value={k}>#{k}: {describe(doc.transactions[k - 1], doc)}</option>)}
            </select>
          </label>
        )}
      </div>
      <p className="al-fa-headline" data-figure={key}>
        <strong>{spec.label}</strong>: {$(att.start)} at {lo === 0 ? 'the opening' : `#${lo}`}, {$(att.end)} at {hi === 0 ? 'the opening' : `#${hi}`}; change <span className="tabular">{$s(att.end - att.start)}</span>.
      </p>
      {selStep && (
        <p className="al-fa-selected" data-step={selStep.step}>
          Transaction #{selStep.step} contributed <strong className="tabular">{$s(selStep.change)}</strong>
          {selStep.taxPart !== null && selStep.taxPart !== 0 && spec.tax !== 'expense' ? <> ({$s(selStep.change - selStep.taxPart)} from the transaction, {$s(selStep.taxPart)} from income tax recalculated after it)</> : null}
          {selStep.taxPart === null && spec.tax === 'mixed' ? <> (this figure can include the engine’s income tax entry, recalculated after the transaction)</> : null}
          ; the cumulative change since the baseline is {$s(sum)}.
        </p>
      )}
      {nonzero.length === 0
        ? <p className="al-note">No transaction between these points changed {spec.label.toLowerCase()}.</p>
        : (
          <ol className="al-fa-bars" aria-label={`Contributions to ${spec.label.toLowerCase()}, largest first`}>
            {shown.map((s) => (
              <li key={s.step} className={`al-fa-bar${s.step === sel ? ' is-selected' : ''}`} data-step={s.step}>
                <span className="al-fa-barlabel">#{s.step} {describe(doc.transactions[s.step - 1], doc)}</span>
                <span className="al-fa-bartrack" aria-hidden="true"><span className={`al-fa-barfill ${s.change < 0 ? 'is-down' : 'is-up'}`} style={{ width: `${(Math.abs(s.change) / max) * 100}%` }} /></span>
                <span className="al-fa-barvalue tabular">{$s(s.change)}</span>
              </li>
            ))}
            {others.length > 0 && (
              <li className="al-fa-bar is-other">
                <span className="al-fa-barlabel">{others.length} other transaction{others.length === 1 ? '' : 's'}</span>
                <span className="al-fa-bartrack" aria-hidden="true"><span className={`al-fa-barfill ${otherSum < 0 ? 'is-down' : 'is-up'}`} style={{ width: `${(Math.abs(otherSum) / max) * 100}%` }} /></span>
                <span className="al-fa-barvalue tabular">{$s(otherSum)}</span>
              </li>
            )}
          </ol>
        )}
      <p className={`al-fa-closure ${att.start + sum === att.end ? 'is-ok' : 'is-bad'}`} role="status">
        {att.start + sum === att.end ? '✓' : '✗'} {$(att.start)} + contributions {$s(sum)} = {$(att.end)}{att.start + sum === att.end ? ': the contributions add up exactly to the reported change.' : ': the contributions do not add up.'}
      </p>
      <details className="al-fa-more">
        <summary>Accounting effect, not cause</summary>
        <p>{IDENTITY_NOTE}</p>
        {id && sel !== null && <p className="tabular">Accounting identity at #{sel}: assets {$s(id.assets)} = liabilities {$s(id.liabilities)} + equity {$s(id.equity)}.</p>}
        <p>Contributions are measured in recorded order: each is the report after the transaction minus the report before it. With income tax on, the engine recalculates the tax after every transaction, and that part is shown with the transaction that caused it.</p>
      </details>
    </>
  );
}

// ---- ratios ------------------------------------------------------------------------------------

function Ratios({ doc, run, a, b, opening, lo, hi }: { doc: LabDocument; run: LabRun; a: Report; b: Report; opening: Report; lo: number; hi: number }) {
  const [group, setGroup] = useState<MetricGroup>('profitability');
  const [open, setOpen] = useState<string | null>(null);
  const ma = useMemo(() => labMetrics(a, opening), [a, opening]);
  const mb = useMemo(() => labMetrics(b, opening), [b, opening]);
  const rows = mb.map((m, i) => ({ b: m, a: ma[i] })).filter((r) => r.b.group === group);
  return (
    <>
      <div className="al-chips al-fa-groups" role="group" aria-label="Metric groups">
        {METRIC_GROUPS.map((g) => <button key={g.id} type="button" className={`al-chip ${group === g.id ? 'is-active' : ''}`} aria-pressed={group === g.id} data-group={g.id} onClick={() => { setGroup(g.id); setOpen(null); }}>{g.label}</button>)}
      </div>
      <MetricTable rows={rows} aLabel={lo === 0 ? 'Opening' : `After #${lo}`} bLabel={hi === doc.transactions.length ? 'Now' : hi === 0 ? 'Opening' : `After #${hi}`} open={open} onOpen={setOpen} />
      {open && ratioSpec(open) && (
        <DecompositionPanel specKey={open} a={a} b={b} openingA={opening} openingB={opening} aLabel={pointLabel(lo, doc.transactions.length)} bLabel={pointLabel(hi, doc.transactions.length)}
          sequence={() => sequentialRatio(run, lo, hi, ratioSpec(open)!)}
          attribution={hi > lo ? {
            n: attribute(run, lo, hi, ratioSpec(open)!.numerator.read), d: attribute(run, lo, hi, ratioSpec(open)!.denominator.read), doc,
          } : null} />
      )}
      <p className="al-help al-fa-period">{PERIOD_NOTE}</p>
    </>
  );
}

function MetricTable({ rows, aLabel, bLabel, open, onOpen }: { rows: { a: LabMetric; b: LabMetric }[]; aLabel: string; bLabel: string; open: string | null; onOpen: (k: string | null) => void }) {
  return (
    <div className="al-xw-tablewrap">
      <table className="al-xw-table al-fa-table">
        <caption className="al-sr">Metrics at the two points and the change</caption>
        <thead><tr><th scope="col">Metric</th><th scope="col">{aLabel}</th><th scope="col">{bLabel}</th><th scope="col">Change</th></tr></thead>
        <tbody>
          {rows.map(({ a, b }) => {
            const diff = a.state === 'available' && b.state === 'available' && a.value !== null && b.value !== null ? b.value - a.value : null;
            return (
              <tr key={b.key} data-metric={b.key}>
                <th scope="row">
                  <span className="al-fa-mname">{b.label}</span>
                  <span className="al-fa-basis">{b.formula} · {BASIS_LABEL[b.basis]}</span>
                  {ratioSpec(b.key) && (
                    <button type="button" className="al-linkbtn" aria-expanded={open === b.key} onClick={() => onOpen(open === b.key ? null : b.key)}>
                      {open === b.key ? 'Hide the explanation' : 'Explain the change'}
                    </button>
                  )}
                </th>
                <MetricCell m={a} />
                <MetricCell m={b} />
                <td className="tabular al-fa-diff">{diff === null ? '—' : diff === 0 ? 'same' : b.format === 'money' ? $s(diff) : b.format === 'pct' ? `${diff > 0 ? '+' : '−'}${Math.abs(diff * 100).toFixed(1)} pts` : `${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(2)}`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function MetricCell({ m }: { m: LabMetric }) {
  if (m.state !== 'available') return <td className="al-fa-state" data-state={m.state}><span>{m.display}</span><span className="al-fa-reason">{m.reason}</span></td>;
  return <td className="tabular" data-state="available">{m.display}</td>;
}

type AttributionPair = { n: ReturnType<typeof attribute>; d: ReturnType<typeof attribute>; doc: LabDocument };

function DecompositionPanel({ specKey, a, b, openingA, openingB, aLabel, bLabel, sequence, attribution }: {
  specKey: string; a: Report; b: Report; openingA: Report; openingB: Report; aLabel: string; bLabel: string;
  sequence: (() => ReturnType<typeof sequentialRatio>) | null; attribution: AttributionPair | null;
}) {
  const spec = ratioSpec(specKey)!;
  const dec = decompose(spec, a, b, openingA, openingB);
  const f = (x: number) => fmtRatio(x, spec.format);
  const fd = (x: number) => (spec.format === 'pct' ? `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)} pts` : `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)}`);
  const top = (att: AttributionPair['n']) => att.steps.filter((s) => s.change !== 0).sort((x, y) => Math.abs(y.change) - Math.abs(x.change)).slice(0, 3);
  return (
    <section className="al-fa-decomp" aria-label={`Why the ${spec.label.toLowerCase()} changed`} data-ratio={spec.key}>
      <h3 className="al-xw-sub">Why the {spec.label.toLowerCase()} changed</h3>
      {!dec.ok ? <p className="al-note al-note--warn" role="status">Not split: {dec.reason}</p> : (
        <table className="al-xw-table al-fa-dtable">
          <caption className="al-sr">Numerator and denominator effects</caption>
          <tbody>
            <tr data-row="r0"><th scope="row">{spec.label} at {aLabel}</th><td className="tabular">{f(dec.r0)}</td><td className="al-fa-basis">{$(dec.n0)} ÷ {$(dec.d0)}</td></tr>
            <tr data-row="numerator"><th scope="row">Numerator effect ({spec.numerator.label.toLowerCase()} changed, old denominator)</th><td className="tabular">{fd(dec.numeratorEffect)}</td><td className="al-fa-basis">({$(dec.n1)} − {$(dec.n0)}) ÷ {$(dec.d0)}</td></tr>
            <tr data-row="denominator"><th scope="row">Denominator effect ({spec.denominator.label.toLowerCase()} changed, new numerator)</th><td className="tabular">{fd(dec.denominatorEffect)}</td><td className="al-fa-basis">{$(dec.n1)} × (1 ÷ {$(dec.d1)} − 1 ÷ {$(dec.d0)})</td></tr>
            <tr data-row="total" className="is-total"><th scope="row">Total change</th><td className="tabular">{fd(dec.total)}</td><td /></tr>
            <tr data-row="r1"><th scope="row">{spec.label} at {bLabel}</th><td className="tabular">{f(dec.r1)}</td><td className="al-fa-basis">{$(dec.n1)} ÷ {$(dec.d1)}</td></tr>
          </tbody>
        </table>
      )}
      <p className="al-help">{DECOMPOSITION_NOTE}</p>
      {attribution && dec.ok && (
        <details className="al-fa-more">
          <summary>Which transactions moved the numerator and the denominator</summary>
          {([['numerator', attribution.n, spec.numerator.label], ['denominator', attribution.d, spec.denominator.label]] as const).map(([k, att, label]) => (
            <div key={k}>
              <p><strong>{label}</strong>: {$(att.start)} → {$(att.end)}</p>
              <ul>{top(att).map((s) => <li key={s.step}>#{s.step} {describe(attribution.doc.transactions[s.step - 1], attribution.doc)}: <span className="tabular">{$s(s.change)}</span></li>)}</ul>
            </div>
          ))}
        </details>
      )}
      {sequence && dec.ok && <SequenceDetails spec={spec.key} run={sequence} />}
    </section>
  );
}

function SequenceDetails({ spec, run }: { spec: string; run: () => ReturnType<typeof sequentialRatio> }) {
  const [opened, setOpened] = useState(false);
  const s = ratioSpec(spec)!;
  const r = opened ? run() : null;
  return (
    <details className="al-fa-more" onToggle={(e) => setOpened((e.target as HTMLDetailsElement).open)}>
      <summary>Step by step, in recorded order (order-dependent)</summary>
      {r && (r.ok
        ? <ul>{r.points.map((p) => <li key={p.step}>After #{p.step}: {fmtRatio(p.ratio, s.format)} ({p.change >= 0 ? '+' : '−'}{s.format === 'pct' ? `${Math.abs(p.change * 100).toFixed(1)} pts` : Math.abs(p.change).toFixed(2)})</li>)}</ul>
        : <p className="al-note">{r.reason}</p>)}
      <p className="al-help">These step changes depend on the order the transactions were recorded: recorded in another order, the same transactions would give different steps with the same total.</p>
    </details>
  );
}

// ---- bridges -----------------------------------------------------------------------------------

function Bridges({ doc, run, lo, hi }: { doc: LabDocument; run: LabRun; lo: number; hi: number }) {
  const [id, setId] = useState<BridgeId>('cash');
  const br = useMemo(() => bridge(run, lo, hi, id), [run, lo, hi, id]);
  const sum = br.rows.reduce((s, r) => s + r.amount, 0);
  return (
    <>
      <div className="al-chips al-fa-groups" role="group" aria-label="Bridges">
        {BRIDGES.map((x) => <button key={x.id} type="button" className={`al-chip ${id === x.id ? 'is-active' : ''}`} aria-pressed={id === x.id} data-bridge={x.id} onClick={() => setId(x.id)}>{x.title}</button>)}
      </div>
      <div className="al-xw-tablewrap">
        <table className="al-xw-table al-fa-bridge" data-bridge={br.id}>
          <caption className="al-sr">{br.title}</caption>
          <tbody>
            <tr className="is-total" data-row="start"><th scope="row">{br.startLabel}</th><td className="tabular">{$(br.start)}</td><td /></tr>
            {br.rows.length === 0 && <tr><th scope="row">No change between these points</th><td className="tabular">{$(0)}</td><td /></tr>}
            {br.rows.map((r, i) => (
              <tr key={i} data-row="line">
                <th scope="row">{r.step ? `#${r.step} ${describe(doc.transactions[r.step - 1], doc)}` : r.label}</th>
                <td className="tabular">{$s(r.amount)}</td>
                <td className="al-fa-basis">{r.note ?? (r.taxPart ? `includes ${$s(r.taxPart)} of income tax recalculated after it` : '')}</td>
              </tr>
            ))}
            <tr className="is-total" data-row="end"><th scope="row">{br.endLabel}</th><td className="tabular">{$(br.end)}</td><td /></tr>
          </tbody>
        </table>
      </div>
      <p className={`al-fa-closure ${br.reconciles ? 'is-ok' : 'is-bad'}`} role="status">
        {br.reconciles ? '✓' : '✗'} {$(br.start)} {sum < 0 ? '−' : '+'} {$(Math.abs(sum))} = {$(br.start + sum)}; reported: {$(br.end)} ({br.source}).
      </p>
    </>
  );
}

// ---- compare -----------------------------------------------------------------------------------

const COMPARABLE = EXPERIMENT_CATALOGUE.filter((d) => d.apply !== null);

function Compare({ doc, scenarios, prefs }: { doc: LabDocument; scenarios: LabScenario[]; prefs: ExperimentPrefs }) {
  const [source, setSource] = useState<'experiment' | 'scenario'>('experiment');
  const initial = prefs.active && COMPARABLE.some((d) => d.id === prefs.active) ? prefs.active : 'inventory';
  const [expId, setExpId] = useState<string>(initial);
  const [otherId, setOtherId] = useState<string | null>(null);
  const [scenarioId, setScenarioId] = useState<string | null>(prefs.compareScenarioId);
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const def = experimentDefinition(expId as never);
  const ctx: ExperimentContext = useMemo(() => ({ doc, scenarios, compareScenarioId: prefs.compareScenarioId }), [doc, scenarios, prefs.compareScenarioId]);
  const variants = def.variants(ctx);
  const values = valuesFor(def, ctx, prefs.values[def.id]);
  const storedBase = prefs.baselines[def.id];
  const baselineId = storedBase && variants.some((v) => v.id === storedBase) ? storedBase : def.defaultBaseline(ctx);
  const others = variants.filter((v) => v.id !== baselineId);
  const other = otherId && others.some((v) => v.id === otherId) ? otherId : others[0]?.id ?? '';
  const scenario = scenarios.find((s) => s.id === scenarioId) ?? scenarios[0] ?? null;

  const result = useMemo((): { ok: true; comparison: Comparison; extra?: string } | { ok: false; reason: string } => {
    if (source === 'experiment') {
      const unavailable = def.available(ctx);
      if (unavailable) return { ok: false, reason: unavailable };
      return experimentColumnsComparison(def, values, ctx, baselineId, other);
    }
    if (!scenario) return { ok: false, reason: 'No scenario is saved yet. Save one from Scenarios, or a branch from Experiments.' };
    return scenarioComparison(doc, scenario);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, def, ctx, JSON.stringify(values), baselineId, other, scenario, doc]);

  const rows = result.ok ? (() => {
    const c = result.comparison;
    const ma = labMetrics(c.baseline.report, c.baseline.opening), mb = labMetrics(c.other.report, c.other.opening);
    return mb.map((m, i) => ({ b: m, a: ma[i] }));
  })() : [];
  const PRIMARY = new Set(['netMargin', 'grossMargin', 'currentRatio', 'debtToEquity', 'roe', 'cashConversion', 'workingCapital', 'operatingCashFlow', 'freeCashFlow']);
  const shown = showAll ? rows : rows.filter((r) => PRIMARY.has(r.b.key));

  return (
    <>
      <div className="al-fa-controls" role="group" aria-label="What to compare">
        <fieldset className="al-choice al-fa-source">
          <legend className="al-label">Compare</legend>
          <label className="al-radio"><input type="radio" name="al-fa-source" checked={source === 'experiment'} onChange={() => setSource('experiment')} /> Two columns of an experiment</label>
          <label className="al-radio"><input type="radio" name="al-fa-source" checked={source === 'scenario'} onChange={() => setSource('scenario')} /> Your business and a saved scenario</label>
        </fieldset>
        {source === 'experiment' ? (
          <>
            <label className="al-field al-field--inline">
              <span className="al-label">Experiment</span>
              <select value={def.id} onChange={(e) => { setExpId(e.target.value); setOtherId(null); setOpen(null); }}>
                {COMPARABLE.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
              </select>
            </label>
            <label className="al-field al-field--inline">
              <span className="al-label">Compared with the baseline</span>
              <select value={other} onChange={(e) => { setOtherId(e.target.value); setOpen(null); }}>
                {others.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </select>
            </label>
          </>
        ) : (
          <label className="al-field al-field--inline">
            <span className="al-label">Saved scenario</span>
            <select value={scenario?.id ?? ''} onChange={(e) => { setScenarioId(e.target.value); setOpen(null); }} disabled={!scenario}>
              {scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
      </div>
      {source === 'experiment' && (
        <p className="al-help">The experiment uses the assumptions and the baseline last chosen in Experiments ({def.variables(ctx).length ? def.variables(ctx).map((v) => `${v.label.toLowerCase()} ${fmtVariable(v, values[v.key])}`).join(', ') : 'no assumptions'}). Nothing here is recorded or applied.</p>
      )}
      {!result.ok ? <p className="al-note al-note--warn" role="status">{result.reason}</p> : (
        <>
          <p className="al-fa-scope" role="status">
            <strong>Baseline: {result.comparison.baseline.label}</strong> <StandingTag s={result.comparison.baseline.standing} /> · compared: {result.comparison.other.label} <StandingTag s={result.comparison.other.standing} />
          </p>
          <p className={`al-xw-kind is-${result.comparison.change}`} data-change={result.comparison.change}><strong>{CHANGE_KIND[result.comparison.change].title}.</strong> {result.comparison.note}</p>
          {result.comparison.change === 'counterfactual' && <p className="al-note">{COMPARISON_NOTE.counterfactual}</p>}
          <MetricTable rows={shown} aLabel={result.comparison.baseline.label} bLabel={result.comparison.other.label} open={open} onOpen={setOpen} />
          <label className="al-toggle"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show all metrics ({rows.length})</label>
          {open && ratioSpec(open) && (
            <DecompositionPanel specKey={open} a={result.comparison.baseline.report} b={result.comparison.other.report}
              openingA={result.comparison.baseline.opening} openingB={result.comparison.other.opening}
              aLabel={result.comparison.baseline.label} bLabel={result.comparison.other.label} sequence={null} attribution={null} />
          )}
        </>
      )}
    </>
  );
}

function StandingTag({ s }: { s: string }) {
  const label = s === 'scenario' ? 'Saved scenario' : STANDING_LABEL[s as Standing] ?? s;
  return <span className={`al-standing is-${s}`}>{label}</span>;
}

/** For tests and the money cells: the display of any metric value. */
export const displayMetric = (m: LabMetric) => (m.state === 'available' && m.value !== null ? formatMetricValue(m.value, m.format) : m.display);
