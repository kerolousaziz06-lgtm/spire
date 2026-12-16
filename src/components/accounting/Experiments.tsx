// ============================================================
// Experiments.tsx -- the optional experiments panel. Nothing here records a
// transaction: a suggestion fills the ordinary form, and the student decides.
// ============================================================
import { useState } from 'react';
import type { Report } from '../../lib/accounting';
import { EXPERIMENTS, experimentComparison, fmtCents, replacesBusiness, type Experiment, type ExperimentStep, type LabDocument } from '../../lib/accountingLab';
import { ReplaceConfirm } from './ReplaceConfirm';

type Props = {
  doc: LabDocument;
  /** The position now, and at the opening, from the engine. */
  report: Report;
  opening: Report;
  activeId: string | null;
  message: string | null;
  onStart: (e: Experiment) => void;
  onLeave: () => void;
  onFill: (s: ExperimentStep) => void;
};

const cashOf = (r: Report) => r.balanceSheet.assets.find((l) => l.key === 'cash')?.amount ?? 0;

export function Experiments({ doc, report, opening, activeId, message, onStart, onLeave, onFill }: Props) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const active = EXPERIMENTS.find((e) => e.id === activeId) ?? null;

  if (active) {
    return (
      <div className="al-exp">
        <div className="al-exp-head">
          <div>
            <h2 className="al-h2">{active.title}</h2>
            <p className="al-summary">{active.question} Each suggestion only fills the form: change the amounts, skip steps or record something else.</p>
          </div>
          <button type="button" className="al-btn al-btn--small" onClick={onLeave}>Leave experiment</button>
        </div>
        <ol className="al-exp-steps">
          {active.steps.map((s) => (
            <li key={s.title}>
              <button type="button" className="al-btn al-btn--small" onClick={() => onFill(s)}>Fill in: {s.title}</button>
              <span className="al-exp-notice">{s.notice}</span>
            </li>
          ))}
        </ol>
        {message && <p className="al-note al-note--warn" role="status">{message}</p>}
        {(() => { const c = experimentComparison(active, report); return c ? <p className="al-note">{c}</p> : null; })()}
        <p className="al-exp-now tabular">
          Now, from the statements: net income {fmtCents(report.incomeStatement.netIncome, { symbol: true })}, cash {fmtCents(cashOf(report), { symbol: true })} (opened at {fmtCents(cashOf(opening), { symbol: true })}), retained earnings {fmtCents(report.retainedEarnings.closing, { symbol: true })}.
        </p>
      </div>
    );
  }

  return (
    <div className="al-exp">
      <h2 className="al-h2">Experiments</h2>
      <p className="al-summary">Optional. Each sets up a small business and suggests a few transactions to try. There is nothing to finish.</p>
      <ul className="al-exp-list">
        {EXPERIMENTS.map((e) => (
          <li key={e.id}>
            <div><strong>{e.title}</strong><p>{e.question}</p></div>
            {confirming === e.id ? (
              <ReplaceConfirm doc={doc} what={e.title} confirmLabel="Replace and start" onConfirm={() => { setConfirming(null); onStart(e); }} onCancel={() => setConfirming(null)} />
            ) : (
              <button type="button" className="al-btn al-btn--small" onClick={() => (replacesBusiness(doc) ? setConfirming(e.id) : onStart(e))} aria-label={`Try: ${e.title}`}>Try it</button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
