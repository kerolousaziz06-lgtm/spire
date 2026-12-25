// ============================================================
// learn/explain.ts — contextual explanations (Phase 4A).
//
// Deterministic text built from results the calculation functions have
// already produced (analysis.ts Metric and DuPont, montecarlo.ts
// SimulationResult). The rules:
//
//  - No second engine. Every number shown is a calculation output or one
//    of its inputs; the only arithmetic here re-expresses outputs (a
//    difference of two outputs, a share of one in another), and is
//    labelled as such.
//  - Arithmetic is not cause. An identity says how a number is built
//    ("attribution"); what it can indicate is hedged ("interpretation"),
//    and the text never claims an economic cause.
//  - Nothing to interpret, nothing said. A value that is not available,
//    not meaningful or not defined gets its state and reason, never an
//    interpretation; neither does a result whose parts do not reproduce it.
// ============================================================
import { FIELD_LABELS, STATE_LABEL, vfmt, type CompanyField, type CompanyInput, type DuPont, type Metric } from '../analysis';
import { fmtMoney, fmtPct } from '../format';
import type { SimulationResult } from '../montecarlo';
import type { ContextualExplanation, ExplanationPart, FilledFormula } from './types';

const { pct, mult, money } = vfmt;

/** Relative tolerance for "these two outputs are the same number". */
export const CONSISTENCY_TOL = 1e-9;
const same = (a: number, b: number) => Math.abs(a - b) <= CONSISTENCY_TOL * Math.max(1, Math.abs(a), Math.abs(b));

const listOf = (fields: CompanyField[]) => {
  const names = fields.map((f) => FIELD_LABELS[f].toLowerCase());
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
};

/** The value-state message (EDUCATIONAL_CONTENT_SPEC §4) for a metric
 *  with no value to interpret; null for an available one. */
export function valueStateExplanation(m: Metric): ContextualExplanation | null {
  if (m.state === 'available') return null;
  const reason = (m.reason ?? '').trim();
  const head = m.state === 'na'
    ? m.missing && m.missing.length > 0
      ? `${STATE_LABEL.na}: needs ${listOf(m.missing)}.`
      : `${STATE_LABEL.na}: ${reason}`
    : `${STATE_LABEL[m.state]}: ${reason}`;
  return {
    status: 'withheld',
    parts: [
      { kind: 'state', text: head },
      { kind: 'state', text: 'With no value, there is nothing to interpret, so Spire gives no rating or reading here.' },
    ],
  };
}

/** Why an available value carries no rating (a reconciliation problem on
 *  an input, or no guideline for the company's group), or what the
 *  rating rests on. Never restates the thresholds: they live in analysis.ts. */
function ratingPart(m: Metric): ExplanationPart {
  if (m.health === null) {
    const why = m.reason?.replace(/^Shown without a rating: /, '');
    return { kind: 'assumption', text: why ? `No rating is given: ${why}` : 'No rating is given.' };
  }
  return { kind: 'assumption', text: `The “${m.verdict}” rating uses a general rule of thumb, not this company’s industry or its own history.` };
}

/** "Net income $1.2B ÷ revenue $10.0B = 12.0%". Inputs are the values in
 *  force; the result is the metric's own display string. */
export function netMarginFormula(m: Metric, c: CompanyInput): FilledFormula | null {
  if (m.state !== 'available' || c.netIncome === null || c.revenue === null) return null;
  return {
    terms: [{ label: 'Net income', display: money(c.netIncome) }, { label: 'Revenue', display: money(c.revenue) }],
    operator: '÷',
    result: { label: m.label, display: m.display },
  };
}

export function explainNetMargin(m: Metric, c: CompanyInput): ContextualExplanation {
  const st = valueStateExplanation(m);
  if (st) return st;
  const v = m.value as number;
  const parts: ExplanationPart[] = [];
  if (v > 0) {
    parts.push({ kind: 'result', text: `Net income of ${money(c.netIncome as number)} on revenue of ${money(c.revenue as number)}: each $1 of sales left about ${(v * 100).toFixed(1)}¢ of profit.` });
  } else if (v < 0) {
    parts.push({ kind: 'result', text: `Net income of ${money(c.netIncome as number)} on revenue of ${money(c.revenue as number)}: expenses and losses outweighed revenue and any gains, a loss of about ${(-v * 100).toFixed(1)}¢ per $1 of sales.` });
    parts.push({ kind: 'interpretation', text: 'A loss in one period may come from one-off charges as well as from the business itself; the figures alone do not say which.' });
  } else {
    parts.push({ kind: 'result', text: `Net income is zero on revenue of ${money(c.revenue as number)}: the company broke even, so none of its sales became profit.` });
  }
  parts.push(ratingPart(m));
  return { status: 'explained', parts };
}

/** ROE through the DuPont identity. `roa` is the ROA metric from the same
 *  assessment: ROE − ROA is the part the equity multiplier adds. */
export function explainRoe(roe: Metric, roa: Metric, dp: DuPont | null): ContextualExplanation {
  const st = valueStateExplanation(roe);
  if (st) return st;
  const r = roe.value as number;
  const parts: ExplanationPart[] = [];

  if (!dp || dp.roe === null || dp.equityMultiplier === null) {
    parts.push({ kind: 'result', text: `ROE is ${roe.display}: net income divided by shareholders’ equity.` });
    parts.push({ kind: 'assumption', text: 'The DuPont split is not shown: it needs revenue and total assets above zero as well.' });
    parts.push(ratingPart(roe));
    return { status: 'explained', parts };
  }
  // The identity must reproduce the metric, or nothing is attributed.
  if (!same(dp.roe, r) || roa.state !== 'available' || roa.value === null || !same(dp.netMargin * dp.assetTurnover, roa.value)) {
    return { status: 'withheld', parts: [{ kind: 'state', text: 'The DuPont parts do not reproduce this ROE from the same figures, so no breakdown is offered.' }] };
  }

  const a = roa.value;
  const em = dp.equityMultiplier;
  parts.push({ kind: 'result', text: `ROE ${roe.display} = net margin ${pct(dp.netMargin)} × asset turnover ${mult(dp.assetTurnover)} × equity multiplier ${mult(em)}.` });
  // The multiplier only adds to (or deepens) a return when assets exceed
  // equity. Which reading applies depends on the size of its share, which
  // is arithmetic: (ROE − ROA) / ROE, above half exactly when assets are
  // more than twice equity.
  if (a === 0) {
    parts.push({ kind: 'attribution', text: 'Net income is zero, so there is no return on assets for the equity multiplier to scale.' });
  } else if (em <= 1) {
    parts.push({ kind: 'attribution', text: `Margin × turnover is the return on assets, ${roa.display}. Equity is not smaller than assets, so the equity multiplier (${mult(em)}) adds nothing to it.` });
  } else if (a > 0) {
    const added = r - a;
    const share = added / r;
    parts.push({ kind: 'attribution', text: `Margin × turnover is the return on assets, ${roa.display}. Assets are ${mult(em)} equity, the rest financed by liabilities or noncontrolling interests, which adds ${(added * 100).toFixed(1)} percentage points: ${fmtPct(share, 0)} of this ROE comes from the equity multiplier.` });
    parts.push({ kind: 'interpretation', text: share > 0.5
      ? 'Most of this ROE comes from the multiplier, which can indicate returns that depend on financing as much as on the business. Liabilities include more than borrowing, and a high multiplier can magnify losses as well as gains.'
      : 'Half or more of this ROE is the return on assets itself, which can indicate that the equity multiplier plays the smaller part.' });
  } else {
    parts.push({ kind: 'attribution', text: `Margin × turnover is a return on assets of ${roa.display}. Assets of ${mult(em)} equity turn that into ${roe.display} on equity: the multiplier deepens the loss.` });
  }
  parts.push({ kind: 'assumption', text: 'This split is an accounting identity: it shows how the number is built, not why the company is financed or run this way.' });
  parts.push(ratingPart(roe));
  return { status: 'explained', parts };
}

/** How many of n sorted values lie below quantileSorted(…, p): the values
 *  up to the lower interpolation index (montecarlo.quantileSorted). */
export function countBelowQuantile(n: number, p: number): number {
  if (n <= 0) return 0;
  const idx = (n - 1) * p;
  return Number.isInteger(idx) ? idx : Math.floor(idx) + 1;
}

/** The 5th percentile of ending value, in the basis on screen. */
export function explainPercentile5(r: SimulationResult, basis: 'nominal' | 'real'): ContextualExplanation {
  if (r.state !== 'available') {
    return { status: 'withheld', parts: [{ kind: 'state', text: r.state === 'empty'
      ? 'No simulation has run yet: add assets to the portfolio.'
      : `${STATE_LABEL.nd}: the simulation did not run (${r.reason ?? 'invalid assumptions'}).` }] };
  }
  const n = r.numPaths;
  const below = countBelowQuantile(n, 0.05);
  const parts: ExplanationPart[] = [
    { kind: 'result', text: `${below.toLocaleString()} of ${n.toLocaleString()} simulated paths ended below ${fmtMoney(r.p5)}${basis === 'real' ? ' in today’s dollars' : ''}, after ${r.years} ${r.years === 1 ? 'year' : 'years'}.` },
  ];
  if (r.startValue > 0) {
    const change = r.p5 / r.startValue - 1;
    parts.push({ kind: 'result', text: change < 0
      ? `That is ${fmtPct(-change)} below the ${fmtMoney(r.startValue)} you start with.`
      : `Even this low-end path is ${fmtPct(change)} above the ${fmtMoney(r.startValue)} you start with.` });
  }
  parts.push({ kind: 'assumption', text: `It rests on ${below.toLocaleString()} outcomes, so a new sample moves it${n <= 1000 ? ' noticeably at this path count' : ' a little'}. Normal markets only, with no fees, taxes, contributions or withdrawals.` });
  if (basis === 'real') {
    parts.push({ kind: 'assumption', text: `Today’s dollars: each value divided by (1 + ${fmtPct(r.inflation, 1)})^${r.years}. The simulation itself is unchanged.` });
  }
  return { status: 'explained', parts };
}
