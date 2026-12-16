// ============================================================
// MetricRow.tsx — the core "value + meaning + verdict" unit.
//
// NO number ever appears alone: every metric shows its value, what it
// means and a rating pill. A metric that is not available, not meaningful
// or not defined (CALCULATION_SPEC §1.1) shows that state in words and the
// reason in place of a meaning, and is never rated.
// ============================================================
import type { ReactNode } from 'react';
import type { Metric } from '../lib/analysis';
import './MetricRow.css';

/** `learn`: an optional, closed-by-default explanation (Phase 4A). */
export function MetricRow({ metric, learn }: { metric: Metric; learn?: ReactNode }) {
  const absent = metric.state !== 'available';
  return (
    <div className={`mr ${absent ? 'mr--absent' : ''}`} data-state={metric.state}>
      <div className="mr-top">
        <span className="mr-label">{metric.label}</span>
        <div className="mr-right">
          <span className="mr-value tabular">{metric.display}</span>
          {/* health === null: not available, not meaningful, not defined,
              a reconciliation error on an input, or no guideline applies.
              Show what there is, withhold the judgement. */}
          <span className={`mr-pill mr-pill--${metric.health ?? 'unrated'}`}>{metric.verdict}</span>
        </div>
      </div>
      <p className="mr-meaning">{metric.meaning}</p>
      {!absent && metric.reason && <p className="mr-meaning mr-note">{metric.reason}</p>}
      {learn}
    </div>
  );
}
