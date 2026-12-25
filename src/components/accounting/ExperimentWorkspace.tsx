// ============================================================
// ExperimentWorkspace.tsx -- the Experiments workspace (Phase 5E.4A).
//
// Change an assumption and see what it does, beside a baseline you choose.
// Every figure is an engine report of a candidate document built by
// src/lib/accountingLab/experimentFramework.ts. Nothing here records,
// saves or undoes anything by itself: moving a slider or typing a value
// only changes this component's own draft. The student's business changes
// only through the Apply button (one undo step, through the parent), and
// saved scenarios only through "Save branch as a scenario".
//
// Order on screen, as the spec asks: the variable being changed, its
// immediate consequences beside the baseline, a short sentence on the
// relationship, then formulas, assumptions and definitions behind
// disclosures. Secondary assumptions and secondary figures are closed by
// default.
// ============================================================
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Report } from '../../lib/accounting';
import {
  branchName, CHANGE_KIND, decideApply, EXPERIMENT_CATALOGUE, experimentDefinition, fmtCents, fmtVariable, isApplicable,
  previewExperiment, replacesBusiness, sameValues, STANDING_LABEL, validateValues, valuesFor,
  type Column, type Experiment, type ExperimentContext, type ExperimentDefinition, type ExperimentId, type ExperimentPrefs,
  type ExperimentStep, type LabDocument, type LabScenario, type OutputSpec, type Preview, type ScenarioParent, type Values, type VariableSpec,
} from '../../lib/accountingLab';
import { NumericInput } from '../NumericInput';
import { Experiments } from './Experiments';
import { ReplaceConfirm } from './ReplaceConfirm';

/** How long a moving slider waits before the candidates are evaluated. Typing a number commits at once. */
export const PREVIEW_DELAY_MS = 120;

type Walkthrough = {
  report: Report;
  opening: Report;
  activeId: string | null;
  message: string | null;
  onStart: (e: Experiment) => void;
  onLeave: () => void;
  onFill: (s: ExperimentStep) => void;
};

type Props = {
  doc: LabDocument;
  scenarios: LabScenario[];
  prefs: ExperimentPrefs;
  onPrefs: (p: ExperimentPrefs) => void;
  /** Commits `next` as the business: one undo step. */
  onApply: (next: LabDocument, what: string, mode: 'replace' | 'settings') => void;
  onSaveBranch: (name: string, doc: LabDocument, parent: ScenarioParent) => void;
  onClose: () => void;
  walkthrough: Walkthrough;
};

const IDEAS = EXPERIMENT_CATALOGUE.filter((d) => d.group === 'idea');
const BUSINESS = EXPERIMENT_CATALOGUE.filter((d) => d.group === 'business');

export function ExperimentWorkspace({ doc, scenarios, prefs, onPrefs, onApply, onSaveBranch, onClose, walkthrough }: Props) {
  const [tab, setTab] = useState<'experiments' | 'walkthroughs'>(walkthrough.activeId ? 'walkthroughs' : 'experiments');
  const activeId: ExperimentId = prefs.active ?? 'inventory';
  const def = experimentDefinition(activeId);
  const ctx: ExperimentContext = useMemo(() => ({ doc, scenarios, compareScenarioId: prefs.compareScenarioId }), [doc, scenarios, prefs.compareScenarioId]);

  return (
    <div className="al-xw">
      <div className="al-xw-head">
        <div>
          <h2 className="al-h2" id="al-xw-title">Experiments</h2>
          <p className="al-summary">Change an assumption and compare the result with a baseline. <strong>Preview only:</strong> nothing here is recorded in your business unless you choose Apply.</p>
        </div>
        <button type="button" className="al-btn al-btn--small" onClick={onClose}>Close experiments</button>
      </div>

      <div className="al-xw-nav">
        <div className="al-xw-navgroup" role="group" aria-label="Try an idea">
          <span className="al-label">Try an idea</span>
          <div className="al-chips">
            {IDEAS.map((d) => <Chip key={d.id} d={d} active={tab === 'experiments' && d.id === activeId} onPick={() => { setTab('experiments'); onPrefs({ ...prefs, active: d.id }); }} />)}
          </div>
        </div>
        <div className="al-xw-navgroup" role="group" aria-label="Your business">
          <span className="al-label">Your business</span>
          <div className="al-chips">
            {BUSINESS.map((d) => <Chip key={d.id} d={d} active={tab === 'experiments' && d.id === activeId} onPick={() => { setTab('experiments'); onPrefs({ ...prefs, active: d.id }); }} />)}
          </div>
        </div>
        <div className="al-xw-navgroup" role="group" aria-label="Step by step">
          <span className="al-label">Step by step</span>
          <div className="al-chips">
            <button type="button" className={`al-chip ${tab === 'walkthroughs' ? 'is-active' : ''}`} aria-pressed={tab === 'walkthroughs'} onClick={() => setTab('walkthroughs')}>Guided walk-throughs</button>
          </div>
        </div>
      </div>

      {tab === 'walkthroughs'
        ? <div className="al-xw-walk"><Experiments doc={doc} {...walkthrough} /></div>
        : <ExperimentRunner key={def.id + (def.group === 'business' ? `:${doc.transactions.length}` : '')} def={def} ctx={ctx} prefs={prefs} onPrefs={onPrefs} doc={doc} onApply={onApply} onSaveBranch={onSaveBranch} onClose={onClose} />}
    </div>
  );
}

function Chip({ d, active, onPick }: { d: ExperimentDefinition; active: boolean; onPick: () => void }) {
  return <button type="button" className={`al-chip ${active ? 'is-active' : ''}`} aria-pressed={active} data-experiment={d.id} onClick={onPick}>{d.title}</button>;
}

// ---- one experiment ----------------------------------------------------------------------------

type RunnerProps = {
  def: ExperimentDefinition;
  ctx: ExperimentContext;
  prefs: ExperimentPrefs;
  onPrefs: (p: ExperimentPrefs) => void;
  doc: LabDocument;
  onApply: Props['onApply'];
  onSaveBranch: Props['onSaveBranch'];
  onClose: () => void;
};

function ExperimentRunner({ def, ctx, prefs, onPrefs, doc, onApply, onSaveBranch, onClose }: RunnerProps) {
  const vars = def.variables(ctx);
  const variants = def.variants(ctx);
  const unavailable = def.available(ctx);
  const initial = useMemo(() => valuesFor(def, ctx, prefs.values[def.id]), [def, ctx, prefs.values]);
  const [draft, setDraft] = useState<Values>(initial);
  const [settled, setSettled] = useState<Values>(initial);
  const [inputErrors, setInputErrors] = useState<Record<string, string | null>>({});
  const [resets, setResets] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const storedBaseline = prefs.baselines[def.id];
  const baseline = storedBaseline && variants.some((v) => v.id === storedBaseline) ? storedBaseline : def.defaultBaseline(ctx);
  const applicable = variants.filter((v) => isApplicable(def, v));
  const [target, setTarget] = useState<string>(() => defaultTarget(def, ctx, applicable.map((v) => v.id)));
  const [confirming, setConfirming] = useState(false);
  const [applyNote, setApplyNote] = useState<string | null>(null);
  const [branchLabel, setBranchLabel] = useState('');
  const lastValid = useRef<Preview | null>(null);

  // A moving slider settles before the candidates are evaluated; the preview shown meanwhile is marked as updating.
  useEffect(() => {
    if (sameValues(draft, settled)) return;
    const t = setTimeout(() => setSettled(draft), PREVIEW_DELAY_MS);
    return () => clearTimeout(t);
  }, [draft, settled]);

  // Remember the settled values for this experiment (reloads come back to them).
  useEffect(() => {
    const stored = prefs.values[def.id];
    if (!stored || !sameValues(stored, settled)) onPrefs({ ...prefs, values: { ...prefs.values, [def.id]: settled } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  const preview = useMemo(() => previewExperiment(def, settled, baseline, ctx), [def, settled, baseline, ctx]);
  if (preview.ok) lastValid.current = preview;
  const typedError = Object.values(inputErrors).find((m) => m) ?? null;
  const stale = !sameValues(draft, settled);
  const current: Preview | null = typedError ? { ok: false, values: draft, baseline, errors: [typedError], columns: [] } : preview;
  const shown = current && current.ok ? current : lastValid.current && lastValid.current.ok ? lastValid.current : null;
  const showingLast = !!shown && shown !== current;
  const decision = typedError
    ? { ok: false as const, reason: 'invalid' as const, message: 'A value typed above is not valid, so there is nothing to apply.' }
    : decideApply(def, draft, stale ? null : preview, target, ctx);

  const setValue = (key: string, x: number) => { setDraft((d) => ({ ...d, [key]: x })); setApplyNote(null); setConfirming(false); };
  const setBaseline = (b: string) => onPrefs({ ...prefs, baselines: { ...prefs.baselines, [def.id]: b } });
  const reset = () => {
    const d = valuesFor(def, ctx, undefined);
    setDraft(d); setSettled(d); setInputErrors({}); setResets((n) => n + 1); setConfirming(false); setApplyNote(null);
    const { [def.id]: _gone, ...baselines } = prefs.baselines;
    onPrefs({ ...prefs, baselines, values: { ...prefs.values, [def.id]: d } });
  };

  function apply() {
    if (!decision.ok) { setApplyNote(decision.message); return; }
    if (decision.mode === 'replace' && replacesBusiness(doc) && !confirming) { setConfirming(true); return; }
    setConfirming(false);
    onApply(decision.doc, `${def.title}: ${decision.variant.label}`, decision.mode);
    setApplyNote(decision.mode === 'replace'
      ? `Opened “${decision.variant.label}” as your business. Undo brings back what you had.`
      : `Applied ${decision.variant.label} to your business. Undo restores the previous setting.`);
  }

  const primaryVars = vars.filter((v) => v.primary);
  const moreVars = vars.filter((v) => !v.primary);
  const outputs = def.outputs.filter((o) => showAll || o.primary);
  const comparisonOnly = variants.filter((v) => !isApplicable(def, v) && def.apply !== null);
  const titleId = `al-xw-exp-${def.id}`;

  return (
    <section className="al-xw-run" aria-labelledby={titleId} data-experiment={def.id}>
      <div className="al-xw-intro">
        <h3 className="al-xw-title" id={titleId}>{def.title}</h3>
        <p className="al-xw-question">{def.question}</p>
        {[...new Set([def.change, ...variants.map((v) => v.change)])].map((k) => (
          <p key={k} className={`al-xw-kind is-${k}`} data-change={k}><strong>{CHANGE_KIND[k].title}.</strong> {CHANGE_KIND[k].text}</p>
        ))}
      </div>

      {unavailable ? <p className="al-note al-note--warn" role="status">{unavailable}</p> : (
        <div className="al-xw-grid">
          <div className="al-xw-controls">
            {vars.length > 0 && <h4 className="al-xw-sub">Change an assumption</h4>}
            {primaryVars.map((v) => <VariableControl key={v.key} v={v} value={draft[v.key]} resets={resets} onChange={setValue} onError={(k, m) => setInputErrors((e) => ({ ...e, [k]: m }))} error={inputErrors[v.key] ?? null} />)}
            {moreVars.length > 0 && (
              <details className="al-xw-more">
                <summary>More assumptions ({moreVars.length})</summary>
                {moreVars.map((v) => <VariableControl key={v.key} v={v} value={draft[v.key]} resets={resets} onChange={setValue} onError={(k, m) => setInputErrors((e) => ({ ...e, [k]: m }))} error={inputErrors[v.key] ?? null} />)}
              </details>
            )}
            {def.id === 'compareScenario' && (
              <label className="al-field">
                <span className="al-label">Saved scenario</span>
                <select value={ctx.compareScenarioId && ctx.scenarios.some((s) => s.id === ctx.compareScenarioId) ? ctx.compareScenarioId : ctx.scenarios[0]?.id} onChange={(e) => onPrefs({ ...prefs, compareScenarioId: e.target.value })}>
                  {ctx.scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
            )}
            <label className="al-field">
              <span className="al-label">Compare against (baseline)</span>
              <select value={baseline} onChange={(e) => setBaseline(e.target.value)} aria-describedby="al-xw-baseline-help">
                {variants.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </select>
              <span className="al-help" id="al-xw-baseline-help">Every difference is measured against this column.</span>
            </label>
            <div className="al-xw-actions">
              <button type="button" className="al-btn al-btn--small" onClick={reset}>Reset assumptions</button>
              <button type="button" className="al-btn al-btn--small" onClick={onClose}>Cancel</button>
            </div>
          </div>

          <div className="al-xw-results">
            <p className={`al-xw-status${showingLast ? ' is-last' : ''}`} role="status" aria-live="polite">
              {showingLast
                ? <><strong>Last valid preview</strong> (for {describeValues(vars, shown!.values)}). The current assumptions cannot be evaluated.</>
                : <><strong>Preview: not recorded.</strong> Compared with: {variants.find((v) => v.id === baseline)?.label}.{stale ? ' Updating…' : ''}</>}
            </p>
            {current && !current.ok && (
              <div className="al-errors" role="alert">
                <strong>{showingLast ? 'Why the latest assumptions cannot be shown' : 'This comparison cannot be shown'}</strong>
                <ul>{current.errors.map((m, i) => <li key={i}>{m}</li>)}</ul>
              </div>
            )}
            {shown && shown.ok && (
              <>
                <div className={`al-xw-tablewrap${showingLast ? ' is-last' : ''}`}>
                  <table className="al-xw-table">
                    <caption className="al-sr">{def.title}: figures for each version and the difference from the baseline</caption>
                    <thead>
                      <tr>
                        <th scope="col">Figure</th>
                        {shown.columns.map((c) => (
                          <th scope="col" key={c.variant.id} className={`al-xw-col is-${c.variant.standing}${c.variant.id === shown.baseline ? ' is-baseline' : ''}`} data-variant={c.variant.id}>
                            <span className="al-xw-colname">{c.variant.label}</span>
                            <span className={`al-standing is-${c.variant.standing}`}>{STANDING_LABEL[c.variant.standing]}</span>
                            {c.variant.id === shown.baseline && <span className="al-xw-basemark">Baseline</span>}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {outputs.map((o) => (
                        <tr key={o.key} data-output={o.key}>
                          <th scope="row">{o.label}</th>
                          {shown.columns.map((c) => <Cell key={c.variant.id} c={c} o={o} isBase={c.variant.id === shown.baseline} />)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {shown.columns.some((c) => !c.ok) && (
                  <ul className="al-note al-note--warn al-xw-refusals">
                    {shown.columns.map((c) => (c.ok ? null : <li key={c.variant.id}><strong>{c.variant.label}</strong> is refused by the engine: {c.reasons.join(' ')}</li>))}
                  </ul>
                )}
                <label className="al-toggle al-xw-showall"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show all figures ({def.outputs.length})</label>
                {!showingLast && shown.sentences.length > 0 && (
                  <div className="al-xw-explain">
                    <h4 className="al-xw-sub">What this shows</h4>
                    <ul>{shown.sentences.map((s, i) => <li key={i}>{s}</li>)}</ul>
                  </div>
                )}
              </>
            )}

            {def.apply !== null && (
              <div className="al-xw-apply" role="group" aria-label="Apply">
                <h4 className="al-xw-sub">Apply to your business</h4>
                <p className="al-help">{def.apply === 'replace'
                  ? 'Opens the chosen version as your business, as one step that Undo reverses.'
                  : 'Changes this setting on your recorded business, as one step that Undo reverses. No transaction is edited.'}</p>
                <div className="al-xw-applyrow">
                  <label className="al-field al-field--inline">
                    <span className="al-label">Version</span>
                    <select value={target} onChange={(e) => { setTarget(e.target.value); setConfirming(false); setApplyNote(null); }}>
                      {applicable.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                    </select>
                  </label>
                  <button type="button" className="al-btn al-btn--primary" onClick={apply} disabled={!decision.ok} aria-describedby="al-xw-apply-why">
                    Apply {variants.find((v) => v.id === target)?.label ?? ''}
                  </button>
                </div>
                {!decision.ok && <p className="al-help" id="al-xw-apply-why">{decision.message}</p>}
                {comparisonOnly.length > 0 && <p className="al-note">{comparisonOnly.map((v) => v.label).join(', ')}: comparison only. {comparisonOnly.length === 1 ? 'It is' : 'They are'} not GAAP and cannot be applied to your business.</p>}
                {confirming && decision.ok && (
                  <ReplaceConfirm doc={doc} what={decision.variant.label} confirmLabel="Replace and apply" onConfirm={apply} onCancel={() => setConfirming(false)} />
                )}
                {applyNote && <p className="al-note" role="status">{applyNote}</p>}
              </div>
            )}

            {def.id === 'branch' && preview.ok && (
              <div className="al-xw-apply" role="group" aria-label="Save the branch">
                <h4 className="al-xw-sub">Continue the branch</h4>
                <p className="al-help">Saves the branch as a scenario that records where it came from. Your recorded business does not change; load the scenario from Scenarios to record different decisions.</p>
                <div className="al-xw-applyrow">
                  <label className="al-field al-field--inline">
                    <span className="al-label">Scenario name</span>
                    <input className="al-input" value={branchLabel || branchName(doc.name, settled.at)} maxLength={40} onChange={(e) => setBranchLabel(e.target.value)} />
                  </label>
                  <button type="button" className="al-btn" disabled={stale} onClick={() => {
                    const col = preview.columns.find((c) => c.variant.id === 'branch');
                    if (!col || !col.ok) return;
                    const name = (branchLabel || branchName(doc.name, settled.at)).trim();
                    onSaveBranch(name, col.doc, { name: doc.name, step: settled.at });
                    setApplyNote(`Saved “${name}” as a scenario.`);
                  }}>Save branch as a scenario</button>
                </div>
                {applyNote && <p className="al-note" role="status">{applyNote}</p>}
              </div>
            )}

            <div className="al-xw-disclosures">
              <details>
                <summary>About these columns</summary>
                <ul>{variants.map((v) => <li key={v.id}><strong>{v.label}</strong> ({STANDING_LABEL[v.standing]}; {CHANGE_KIND[v.change].title.toLowerCase()}): {v.note}</li>)}</ul>
              </details>
              <details>
                <summary>How it is calculated</summary>
                <ul>
                  {def.details.formulas.map((f, i) => <li key={i}>{f}</li>)}
                  {def.outputs.filter((o) => o.formula).map((o) => <li key={o.key}><strong>{o.label}</strong>: {o.formula}</li>)}
                  <li>Every figure is the engine’s report for that column; a difference is the column minus the baseline.</li>
                </ul>
              </details>
              <details>
                <summary>Assumptions</summary>
                <ul>{def.details.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
              </details>
              <details>
                <summary>Definitions</summary>
                <ul>{def.details.definitions.map((a, i) => <li key={i}>{a}</li>)}</ul>
              </details>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/** The variant offered for Apply first: for a setting, one the business does not use yet; otherwise the baseline. */
function defaultTarget(def: ExperimentDefinition, ctx: ExperimentContext, ids: string[]): string {
  if (def.apply === 'settings') return ids.find((id) => id !== def.defaultBaseline(ctx)) ?? ids[0] ?? '';
  const b = def.defaultBaseline(ctx);
  return ids.includes(b) ? b : ids[0] ?? '';
}

const describeValues = (vars: VariableSpec[], v: Values) => vars.map((x) => `${x.label.toLowerCase()} ${fmtVariable(x, v[x.key])}`).join(', ') || 'these settings';

function fmtOut(o: OutputSpec, x: number | null): string {
  if (x === null) return 'not meaningful';
  return o.format === 'money' ? fmtCents(x, { symbol: true }) : x.toFixed(2);
}

function fmtDiff(o: OutputSpec, d: number | null): string {
  if (d === null) return '';
  if (o.format === 'ratio' ? Math.abs(d) < 0.005 : d === 0) return 'same';
  const arrow = d > 0 ? '▲' : '▼';
  return `${arrow} ${o.format === 'money' ? fmtCents(d, { symbol: true, signed: true }) : `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(2)}`}`;
}

function Cell({ c, o, isBase }: { c: Column; o: OutputSpec; isBase: boolean }) {
  if (!c.ok) return <td className="al-xw-refused" title={c.reasons.join(' ')}>refused</td>;
  const x = c.figures[o.key];
  const d = c.diff[o.key];
  return (
    <td className="tabular">
      <span className="al-xw-val">{fmtOut(o, x ?? null)}</span>
      {!isBase && <span className="al-chg al-xw-diff">{fmtDiff(o, d ?? null)}</span>}
    </td>
  );
}

function VariableControl({ v, value, resets, onChange, onError, error }: { v: VariableSpec; value: number; resets: number; onChange: (k: string, x: number) => void; onError: (k: string, m: string | null) => void; error: string | null }) {
  const id = `al-xw-var-${v.key}`;
  const unit = v.unit === 'percent' ? '%' : v.unit === 'money' ? '$' : v.unit === 'step' ? '#' : v.unit;
  return (
    <div className="al-xw-var" data-variable={v.key}>
      <label className="al-xw-varlabel" htmlFor={id}>
        {v.label}
        {v.affects && <span className="al-tag">{v.affects}</span>}
        <span className="al-xw-varvalue tabular" aria-hidden="true">{fmtVariable(v, value)}</span>
      </label>
      <div className="al-xw-varrow">
        <input id={id} type="range" min={v.min} max={v.max} step={v.step} value={value}
          aria-valuetext={fmtVariable(v, value)} aria-describedby={`${id}-help`}
          onChange={(e) => { onError(v.key, null); onChange(v.key, Number(e.target.value)); }} />
        <span className="al-xw-numwrap">
          {v.unit === 'money' && <span className="al-xw-unit" aria-hidden="true">$</span>}
          <NumericInput className="al-input al-xw-num tabular" value={value} recordId={resets} inputMode={v.unit === 'money' ? 'decimal' : 'numeric'}
            ariaLabel={`${v.label}, exact value${v.unit === 'percent' ? ' in percent' : v.unit === 'money' ? ' in dollars' : v.unit === 'step' ? ' (transaction number)' : ` in ${v.unit}`}`}
            ariaDescribedBy={`${id}-help`}
            validate={(x) => validateValues([v], { [v.key]: x })[0] ?? null}
            onMessage={(m) => onError(v.key, m)}
            onCommit={(x) => { if (x !== null) onChange(v.key, x); }} />
          {v.unit !== 'money' && <span className="al-xw-unit" aria-hidden="true">{unit === '#' ? '' : unit === '%' ? '%' : ''}</span>}
        </span>
      </div>
      <span className="al-help" id={`${id}-help`}>{v.help} {fmtVariable(v, v.min)} to {fmtVariable(v, v.max)}.</span>
      {error && <span className="al-xw-varerror" role="alert">{error}</span>}
    </div>
  );
}
