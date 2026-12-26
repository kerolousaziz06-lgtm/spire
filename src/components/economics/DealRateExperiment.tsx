// ============================================================
// DealRateExperiment.tsx — M&A's optional financing rate experiment
// (Phase 6B). Closed by default, in its own full-width row below the deal,
// so opening it never resizes the deal or result cards.
//
// It runs the existing deal engine on a copy of the deal with only the rate
// on new debt (and, if the student sets it, the return on cash) moved. The
// original deal is never modified; there is no "apply" button.
// ============================================================
import { useMemo } from 'react';
import { Disclosure } from '../learn/Disclosure';
import { accretionWithheld, dealRateScenario, fmtBp, type DealInputs, type DealRateAssumptions } from '../../lib/economics';
import { STATE_LABEL } from '../../lib/analysis';
import type { MnaResult } from '../../lib/mna';
import { currencySymbol, fmtPct, fmtPerShare } from '../../lib/format';
import { CannotList, PercentField, ResultBlock, ScenarioReportView, ShockControl, fmtMoneyPrecise, fmtMoneySigned, fmtPoints, fmtRate } from './RateScenarioParts';

type Props = { deal: DealInputs; assumptions: DealRateAssumptions; onAssumptions: (next: DealRateAssumptions) => void };

const perShare = (x: number) => fmtPerShare(x, 3).replace(/^-/, '−');
const perShareSigned = (x: number) => (Math.abs(x) < 5e-7 ? perShare(0) : `${x > 0 ? '+' : '−'}${perShare(Math.abs(x))}`);
const accretionText = (r: MnaResult) => (r.accretion === null ? STATE_LABEL[r.withheld.accretion?.state ?? 'na'] : `${r.accretion >= 0 ? '+' : '−'}${fmtPct(Math.abs(r.accretion), 2)}`);

export function DealRateExperiment(props: Props) {
  return (
    <div className="mna-rates-row">
      <Disclosure label="Financing rate experiment" about="what a change in interest rates would do to this deal’s financing cost and EPS">
        <DealRatePanel {...props} />
      </Disclosure>
    </div>
  );
}

export function DealRatePanel({ deal, assumptions: a, onAssumptions }: Props) {
  const out = useMemo(() => dealRateScenario(deal, a), [deal, a]);
  const set = (patch: Partial<DealRateAssumptions>) => onAssumptions({ ...a, ...patch });

  const controls = (
    <div className="rx-controls">
      <ShockControl id="rx-mna-shock" value={a.shockBp} onChange={(x) => set({ shockBp: x })} />
      <PercentField label="Pass-through to the rate on new debt" value={a.passThrough} required allowEmpty={false} onChange={(x) => { if (x !== null) set({ passThrough: x }); }}
        hint="How much of the benchmark change reaches the deal’s borrowing rate. 100% = one for one." />
      <PercentField label="Pass-through to the return on cash" value={a.cashPassThrough} required allowEmpty={false} onChange={(x) => { if (x !== null) set({ cashPassThrough: x }); }}
        hint="0% holds the return the acquirer gives up on its cash. Raise it to let that return move too." />
    </div>
  );

  if (out.state !== 'ready') {
    return (
      <div className="rx" data-experiment="mna-rates">
        <p className="rx-question">If interest rates move before this deal is financed, what happens to its financing cost and EPS?</p>
        {out.state === 'unavailable'
          ? <ResultBlock tone="unavailable" big="Not calculated" sub={out.reason} />
          : <ResultBlock tone="needs" big="Not calculated yet" sub="Enter:"><ul className="rx-missing">{out.missing.map((m) => <li key={m}>{m}</li>)}</ul></ResultBlock>}
        {controls}
      </div>
    );
  }

  const r = out.result, b = r.baseline, s = r.scenario, rec = r.reconciliation;
  const why = accretionWithheld(b, s);
  const big = why === null
    ? `${accretionText(b)} → ${accretionText(s)}`
    : `${perShare(b.proFormaEps)} → ${perShare(s.proFormaEps)}`;

  return (
    <div className="rx" data-experiment="mna-rates">
      <p className="rx-question">If interest rates move before this deal is financed, what happens to its financing cost and EPS?</p>
      <ResultBlock tone="ready" big={big}
        sub={<>{why === null ? 'EPS accretion (+) or dilution (−)' : 'Pro-forma EPS'}, with a {fmtBp(a.shockBp)} benchmark change. The deal you built is unchanged; this is a copy with new rates.</>} />
      {controls}

      <table className="rx-compare">
        <caption className="rx-sr">Baseline deal and rate scenario</caption>
        <thead><tr><th scope="col" /><th scope="col">Your deal</th><th scope="col">With the rate change</th><th scope="col">Change</th></tr></thead>
        <tbody>
          <tr data-row="debtRate"><th scope="row">Rate on new debt</th><td className="tabular">{fmtRate(deal.deal.debtRate)}</td><td className="tabular">{fmtRate(r.scenarioDeal.debtRate)}</td><td className="tabular">{fmtPoints(r.debtRateChange)}</td></tr>
          <tr data-row="cashRate"><th scope="row">Return on cash used</th><td className="tabular">{fmtRate(deal.deal.cashRate)}</td><td className="tabular">{fmtRate(r.scenarioDeal.cashRate)}</td><td className="tabular">{r.cashRateChange === 0 ? 'held' : fmtPoints(r.cashRateChange)}</td></tr>
          <tr data-row="financing"><th scope="row">Pre-tax financing cost a year</th><td className="tabular">{fmtMoneyPrecise(r.financingCost.baseline)}</td><td className="tabular">{fmtMoneyPrecise(r.financingCost.scenario)}</td><td className="tabular">{fmtMoneySigned(r.financingCost.scenario - r.financingCost.baseline)}</td></tr>
          <tr data-row="eps"><th scope="row">Pro-forma EPS</th><td className="tabular">{perShare(b.proFormaEps)}</td><td className="tabular">{perShare(s.proFormaEps)}</td><td className="tabular">{perShareSigned(rec.engineEpsChange)}</td></tr>
          <tr data-row="accretion"><th scope="row">Accretion / dilution</th><td className="tabular">{accretionText(b)}</td><td className="tabular">{accretionText(s)}</td>
            <td className="tabular">{r.accretionChange === null ? '—' : `${r.accretionChange >= 0 ? '+' : '−'}${Math.abs(r.accretionChange * 100).toFixed(2)} points`}</td></tr>
        </tbody>
      </table>

      <div className="rx-recon" aria-label="Reconciliation of the EPS change">
        <span className="rx-label">Where the EPS change comes from</span>
        <AttributionBar debt={rec.debtInterestChange} cash={rec.cashReturnChange} />
        <ol>
          <li>Interest on new debt: {fmtMoneyPrecise(b.debtConsideration)} × {fmtPoints(r.debtRateChange).replace(' percentage points', ' points')} = <b className="tabular">{fmtMoneySigned(rec.debtInterestChange)}</b></li>
          <li>Interest given up on cash: {fmtMoneyPrecise(b.cashConsideration)} × {r.cashRateChange === 0 ? '0 (held)' : fmtPoints(r.cashRateChange).replace(' percentage points', ' points')} = <b className="tabular">{fmtMoneySigned(rec.cashReturnChange)}</b></li>
          <li>After {fmtPct(deal.deal.taxRate, 0)} tax, earnings change by <b className="tabular">{fmtMoneySigned(rec.afterTaxEarningsChange)}</b></li>
          <li>Over {fmtMoneyPrecise(b.proFormaShares).replace(currencySymbol(), '')} pro-forma shares (unchanged by the rate): <b className="tabular">{perShareSigned(rec.epsChange)}</b> per share, the change in EPS above.</li>
        </ol>
      </div>

      {r.notices.map((n) => <p key={n} className="rx-note">{n}</p>)}
      <p className="rx-note">Accretion measures EPS, not value: a deal can raise EPS and still pay more than the target is worth.</p>
      <div className="lx-row">
        <Disclosure label="What changed and what stayed constant"><ScenarioReportView report={out.report} /></Disclosure>
        <Disclosure label="What this cannot establish"><CannotList items={out.report.cannot} /></Disclosure>
      </div>
    </div>
  );
}

/** The pre-tax change in financing cost, split between interest on new debt and interest given up on cash. */
function AttributionBar({ debt, cash }: { debt: number; cash: number }) {
  const total = Math.abs(debt) + Math.abs(cash);
  if (total === 0) return <p className="rx-note">No change in financing cost to attribute.</p>;
  const d = Math.abs(debt) / total;
  return (
    <div className="rx-attr" role="img" aria-label={`Change in pre-tax financing cost: ${fmtMoneySigned(debt)} from interest on new debt, ${fmtMoneySigned(cash)} from interest given up on cash.`}>
      <div className="rx-exposure-bar" aria-hidden="true">
        <span className="rx-exposure-floating" style={{ width: `${d * 100}%` }} />
        <span className="rx-exposure-fixed" style={{ width: `${(1 - d) * 100}%` }} />
      </div>
      <div className="rx-exposure-legend" aria-hidden="true">
        <span><span className="rx-dot is-floating" />New debt {fmtMoneySigned(debt)}</span>
        <span><span className="rx-dot is-fixed" />Cash given up {fmtMoneySigned(cash)}</span>
      </div>
    </div>
  );
}
