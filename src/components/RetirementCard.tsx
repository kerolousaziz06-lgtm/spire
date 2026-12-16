// ============================================================
// RetirementCard.tsx: "will my money last?" in the Stress Test.
//
// Phase 3H: the same plan, engine and portfolio as the Ledger's Goals
// tab (retirement.ts), so the two can never disagree. Before, this card
// ran its own fixed 6% / 12% model, never inflated "today's dollars"
// spending, and drew one path as if it were the median.
// ============================================================
import { useMemo, useState } from 'react';
import {
  inPlanBasis, projectPlan, resolvePlan,
  type PlanLinks, type RetirementPlan, type RetirementResult,
} from '../lib/retirement';
import type { Holding } from '../lib/assets';
import { BASIS_LABEL, type Assumptions, type ValueBasis } from '../lib/settings';
import { Card } from './Card';
import { fmtMoneyShort, fmtPct } from '../lib/format';
import { NumericInput } from './NumericInput';
import { nonNegative } from '../lib/numberInput';
import { Explain } from './learn/Explain';
import { CONCEPTS } from '../lib/learn/concepts';
import { explainRetirement } from '../lib/learn/portfolio';
import './RetirementCard.css';

type Props = {
  holdings: Holding[];
  assumptions: Assumptions;
  plan: RetirementPlan;
  onPlan: (next: RetirementPlan) => void;
  links: PlanLinks;
  sample: { seed: number; numPaths: number };
};

export function RetirementCard({ holdings, assumptions, plan, onPlan, links, sample }: Props) {
  const [open, setOpen] = useState(false);
  const res = useMemo(() => projectPlan(holdings, assumptions, plan, links, sample),
    [holdings, assumptions, plan, links, sample.seed, sample.numPaths]); // eslint-disable-line react-hooks/exhaustive-deps
  const inp = resolvePlan(plan, links, assumptions.inflation ?? 0);
  const ok = res.state === 'available';
  const tone = res.successRate >= 0.85 ? 'good' : res.successRate >= 0.6 ? 'ok' : 'bad';

  const spark = useMemo(() => sparkFor(res, plan.basis), [res, plan.basis]);
  const set = (patch: Partial<RetirementPlan>) => onPlan({ ...plan, ...patch });
  const v = (real: number, year: number) => inPlanBasis(real, year, inp.inflation, plan.basis);

  return (
    <Card delay={5}>
      <div className="ret-head">
        <h2 className="section-title">Will My Money Last?</h2>
        <button className="ret-toggle" onClick={() => setOpen((o) => !o)}>
          {open ? 'Done' : 'Adjust'}
        </button>
      </div>

      {!ok ? (
        <p className="ret-hero-note">{res.reason ?? 'Not available.'}</p>
      ) : (
        <>
          <div className="ret-hero">
            <div className={`ret-rate ret-rate--${tone}`}>{(res.successRate * 100).toFixed(0)}%</div>
            <div className="ret-hero-side">
              <div className="ret-hero-note">
                of paths fund {fmtMoneyShort(Math.max(inp.annualSpending - inp.otherIncome, 0))}/yr (today's $) for {inp.yearsInRetirement} years. Not guaranteed.
              </div>
            </div>
          </div>

          <svg className="ret-spark" viewBox={`0 0 ${spark.W} ${spark.H}`} preserveAspectRatio="none"
            role="img" aria-label="Median balance by year across paths">
            <line x1={spark.retireX} y1={0} x2={spark.retireX} y2={spark.H}
              stroke="var(--text-muted)" strokeWidth="1" strokeDasharray="3 3" opacity="0.5" />
            <path d={spark.d} fill="none" stroke="var(--accent-bright)" strokeWidth="2" strokeLinejoin="round" />
          </svg>
          <div className="ret-spark-labels">
            <span>now</span><span>retire y{inp.yearsToRetire} · median · {plan.basis === 'real' ? "today's $" : 'nominal'}</span><span>end</span>
          </div>

          <div className="ret-stats">
            <div><span>Median ending</span><strong className="tabular">{fmtMoneyShort(v(res.medianEnding, res.totalYears))}</strong></div>
            <div><span>10th percentile</span><strong className="tabular">{fmtMoneyShort(v(res.p10Ending, res.totalYears))}</strong></div>
          </div>
        </>
      )}

      <Explain trigger="Why order of returns matters" concept={CONCEPTS.retirement} context={explainRetirement(res)} />

      {open && (
        <div className="ret-controls">
          <Field label="Retirement savings now" value={plan.startingBalance} linked={links.portfolioTotal}
            linkNote="portfolio total" onChange={(x) => set({ startingBalance: x })} />
          <Field label="Saved per year" value={plan.annualContribution} linked={Math.max(links.annualSavings, 0)}
            linkNote="Ledger run-rate" onChange={(x) => set({ annualContribution: x })} />
          <Field label="Spending / year" value={plan.annualSpending} linked={links.annualExpenses}
            linkNote="Ledger expenses" onChange={(x) => set({ annualSpending: x })} />
          <Field label="Other income / year" value={plan.otherIncome}
            onChange={(x) => set({ otherIncome: x ?? 0 })} />
          <Years label="Years to retire" value={plan.yearsToRetire} min={0} max={60} onChange={(x) => set({ yearsToRetire: x })} />
          <Years label="Years retired" value={plan.yearsInRetirement} min={1} max={60} onChange={(x) => set({ yearsInRetirement: x })} />
          <div className="ret-field">
            <span>Show values in</span>
            <span className="ret-basis">
              {(Object.keys(BASIS_LABEL) as ValueBasis[]).map((b) => (
                <button key={b} className={`ret-toggle ${plan.basis === b ? 'is-active' : ''}`} aria-pressed={plan.basis === b}
                  onClick={() => set({ basis: b })}>{BASIS_LABEL[b]}</button>
              ))}
            </span>
          </div>
          <p className="ret-hero-note">
            Amounts in today's dollars; inflation ({fmtPct(inp.inflation, 1)}) and rebalancing from Settings. Same plan as the Ledger's Goals tab.
            Not modelled: taxes, fees, pension rules, salary growth.
          </p>
        </div>
      )}
    </Card>
  );
}

function sparkFor(res: RetirementResult, basis: ValueBasis) {
  const W = 240, H = 60;
  if (res.state !== 'available' || res.bands.length < 2) return { d: '', W, H, retireX: 0 };
  const p = res.bands.map((b) => inPlanBasis(b.p50, b.year, res.inputs.inflation, basis));
  const max = Math.max(...p, 1);
  const pts = p.map((val, i) => `${((i / (p.length - 1)) * W).toFixed(1)},${(H - (val / max) * H).toFixed(1)}`);
  return { d: 'M ' + pts.join(' L '), W, H, retireX: (res.retireAtYear / (p.length - 1)) * W };
}

function Field({ label, value, onChange, linked, linkNote }:
  { label: string; value: number | null; onChange: (v: number | null) => void; linked?: number; linkNote?: string }) {
  const isLinked = value === null && linked !== undefined;
  return (
    <label className="ret-field" title={isLinked ? `Linked to the ${linkNote}. Type a value to set your own; clear it to link again.` : undefined}>
      <span>{label}{isLinked ? <em className="ret-link"> · {linkNote}</em> : null}</span>
      <div className="ret-input-wrap">
        <span className="ret-prefix">$</span>
        {/* Empty means "linked" where a link exists; an unreadable entry keeps the last value. */}
        <NumericInput className="ret-input tabular" value={value} validate={nonNegative} allowEmpty={linked !== undefined}
          placeholder={isLinked ? Math.round(linked!).toLocaleString() : undefined}
          ariaLabel={label} onCommit={(v) => onChange(v)} />
      </div>
    </label>
  );
}

function Years({ label, value, min, max, onChange }:
  { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="ret-field">
      <span>{label}</span>
      <div className="ret-input-wrap">
        <NumericInput className="ret-input tabular" value={value}
          validate={(v) => (Number.isInteger(v) && v >= min && v <= max ? null : `A whole number from ${min} to ${max}.`)}
          ariaLabel={label} onCommit={(v) => v !== null && onChange(v)} />
      </div>
    </label>
  );
}
