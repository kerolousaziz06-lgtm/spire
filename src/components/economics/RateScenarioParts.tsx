// ============================================================
// RateScenarioParts.tsx — pieces shared by the Vantage and M&A rate
// experiments (Phase 6B): the benchmark-change control, the fixed and
// floating exposure bar, the scenario report (what changed, what was held,
// what was supplied, what was calculated, what the model cannot establish)
// and money formatting with enough precision for small changes.
// ============================================================
import type { ReactNode } from 'react';
import { NumericInput } from '../NumericInput';
import { PROVENANCE_LABEL, SHOCK_BP_BOUNDS, fmtBp, type ScenarioEntry, type ScenarioReport } from '../../lib/economics';
import { fmtPct, fmtPerShare, fmtStatement } from '../../lib/format';
import './RateScenario.css';

/** A statement-scale figure with about three significant digits, so a small change is never shown as $0.0B. */
export function fmtMoneyPrecise(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  const decimals = abs === 0 ? 1 : Math.min(6, Math.max(1, 2 - Math.floor(Math.log10(abs))));
  return fmtStatement(n, decimals).replace(/^-/, '−');
}
export function fmtMoneySigned(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const body = fmtMoneyPrecise(Math.abs(n));
  return Math.abs(n) === 0 || /^[^1-9]*$/.test(body) ? body : `${n > 0 ? '+' : '−'}${body}`;
}
export const fmtRate = (x: number, d = 2) => fmtPct(x, d).replace(/^-/, '−');
export const fmtPoints = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(2)} percentage points`;

/** The benchmark change: a slider in 5 bp steps and an exact typed value, both keyboard operable. */
export function ShockControl({ id, value, onChange }: { id: string; value: number; onChange: (bp: number) => void }) {
  return (
    <div className="rx-field rx-field--shock">
      <label className="rx-label" htmlFor={id}>Benchmark rate change</label>
      <div className="rx-shock-row">
        <input id={id} type="range" min={SHOCK_BP_BOUNDS.min} max={SHOCK_BP_BOUNDS.max} step={5} value={value}
          aria-valuetext={`${fmtBp(value)} = ${fmtPoints(value / 10000)}`} onChange={(e) => onChange(Number(e.target.value))} />
        <span className="rx-num-wrap">
          <NumericInput className="rx-num tabular" value={value} ariaLabel="Benchmark rate change, exact value in basis points"
            format={(x) => String(x)}
            validate={(x) => (x < SHOCK_BP_BOUNDS.min || x > SHOCK_BP_BOUNDS.max ? 'Must be between −500 and +500 basis points.' : null)}
            onCommit={(x) => { if (x !== null) onChange(x); }} />
          <span className="rx-unit" aria-hidden="true">bp</span>
        </span>
      </div>
      <span className="rx-hint">{fmtBp(value)} = {fmtPoints(value / 10000)}. 100 basis points = 1 percentage point.</span>
    </div>
  );
}

/** A percentage the student must type; empty means "not supplied yet". */
export function PercentField({ label, value, onChange, required, hint, min = 0, max = 1, allowEmpty = true }: {
  label: string; value: number | null; onChange: (x: number | null) => void; required?: boolean; hint: string; min?: number; max?: number;
  /** false: emptying the field keeps the value in use (for assumptions that always have one). */
  allowEmpty?: boolean;
}) {
  return (
    <label className="rx-field">
      <span className="rx-label">{label}{required ? <span className="rx-req"> · required</span> : <span className="rx-req"> · optional</span>}</span>
      <span className="rx-num-wrap">
        <NumericInput className="rx-num tabular" value={value} percent allowEmpty={allowEmpty} placeholder="enter"
          ariaLabel={`${label}, percent${required ? ', required' : ', optional'}`}
          validate={(x) => (x < min || x > max ? `Must be between ${min * 100}% and ${max * 100}%.` : null)}
          onCommit={onChange} />
        <span className="rx-unit" aria-hidden="true">%</span>
      </span>
      <span className="rx-hint">{hint}</span>
    </label>
  );
}

/** Fixed versus floating debt, with amounts. */
export function ExposureBar({ fixed, floating }: { fixed: number; floating: number }) {
  const total = fixed + floating;
  const share = total > 0 ? floating / total : 0;
  return (
    <div className="rx-exposure" role="img" aria-label={`Fixed-rate debt ${fmtMoneyPrecise(fixed)}, floating-rate debt ${fmtMoneyPrecise(floating)}${total > 0 ? ` (${fmtPct(share, 0)} floating)` : ''}.`}>
      <div className="rx-exposure-bar" aria-hidden="true">
        <span className="rx-exposure-fixed" style={{ width: `${(1 - share) * 100}%` }} />
        <span className="rx-exposure-floating" style={{ width: `${share * 100}%` }} />
      </div>
      <div className="rx-exposure-legend" aria-hidden="true">
        <span><span className="rx-dot is-fixed" />Fixed rate {fmtMoneyPrecise(fixed)}: keeps its rate this year</span>
        <span><span className="rx-dot is-floating" />Floating rate {fmtMoneyPrecise(floating)}: resets with the benchmark</span>
      </div>
    </div>
  );
}

function entryValue(e: ScenarioEntry): string {
  if (e.value === null) return e.note ?? '';
  switch (e.unit) {
    case 'money': return fmtMoneyPrecise(e.value);
    case 'rate': return fmtRate(e.value);
    case 'share': return fmtPct(e.value, 0);
    case 'ratio': return `${e.value >= 0 ? '+' : '−'}${fmtPct(Math.abs(e.value), 2)}`;
    case 'bp': return fmtBp(e.value);
    case 'perShare': return fmtPerShare(e.value).replace(/^-/, '−');
    default: return String(e.value);
  }
}

function EntryList({ title, items }: { title: string; items: ScenarioEntry[] }) {
  if (items.length === 0) return null;
  return (
    <div className="rx-report-group">
      <h4 className="rx-report-title">{title}</h4>
      <ul>
        {items.map((e) => (
          <li key={`${title}-${e.key}`} data-provenance={e.provenance}>
            <span className="rx-report-label">{e.label}</span>
            <span className="rx-report-value tabular">{entryValue(e)}{e.value !== null && e.note ? <span className="rx-report-note"> ({e.note})</span> : null}</span>
            <span className={`rx-tag is-${e.provenance}`}>{PROVENANCE_LABEL[e.provenance]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The five parts every scenario states. */
export function ScenarioReportView({ report }: { report: ScenarioReport }) {
  return (
    <div className="rx-report">
      <EntryList title="What changed" items={report.changed} />
      <EntryList title="What stayed constant" items={report.constant} />
      <EntryList title="Your assumptions" items={report.supplied} />
      <EntryList title="What was calculated" items={report.calculated} />
    </div>
  );
}

export function CannotList({ items }: { items: string[] }) {
  return <ul className="rx-cannot">{items.map((t) => <li key={t}>{t}</li>)}</ul>;
}

/** The single prominent result, or what is missing, or why the case is not modeled. Fixed minimum height. */
export function ResultBlock({ tone, big, sub, children }: { tone: 'ready' | 'needs' | 'unavailable'; big: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className={`rx-result is-${tone}`} role="status" aria-live="polite">
      <div className="rx-result-big tabular">{big}</div>
      {sub && <div className="rx-result-sub">{sub}</div>}
      {children}
    </div>
  );
}
