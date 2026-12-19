// ============================================================
// CompanyRateExperiment.tsx — Vantage's optional interest rate experiment
// (Phase 6B). Closed by default, inside the Leverage card.
//
// It reads the company's figures and, when the company came from a ticker,
// the filing's own values and dates (fetched from the same local data files
// Vantage fills from) so a figure is called "reported" only when it is the
// filed figure, unchanged. It writes only its own assumptions: never the
// company's figures, the DCF, the LBO or any other saved assumption.
// ============================================================
import { useEffect, useMemo, useState } from 'react';
import { Disclosure } from '../learn/Disclosure';
import { NumericInput } from '../NumericInput';
import {
  assumptionsFor, companyKeyOf, companyRateScenario, figureSource, fmtBp,
  type CompanyRateAssumptions, type CompanyRateBaseline, type FiledFigure, type FigureSource,
} from '../../lib/economics';
import type { CompanyField, CompanyInput } from '../../lib/analysis';
import type { FinancialGroup } from '../../lib/financialSector';
import { fetchTicker, scaleToDisplayUnits, type FetchedCompany } from '../../lib/tickerFetch';
import { moneyUnitLabel } from '../../lib/format';
import { CannotList, ExposureBar, PercentField, ResultBlock, ScenarioReportView, ShockControl, fmtMoneyPrecise, fmtMoneySigned, fmtPoints, fmtRate } from './RateScenarioParts';

type Props = {
  input: CompanyInput;
  ticker: string | null;
  group: FinancialGroup | null;
  assumptions: CompanyRateAssumptions;
  onAssumptions: (next: CompanyRateAssumptions) => void;
};

/** The filed value and date of one field, scaled to the display unit like Vantage's own figures. */
export function filedFigure(f: FetchedCompany | null, scaled: CompanyInput | null, field: CompanyField): FiledFigure {
  if (!f || !scaled) return null;
  const withheld = f.blanked.find((b) => b.field === field);
  if (withheld) return { withheld: withheld.reason };
  const v = scaled[field], asOf = f.asOf[field];
  return v !== null && asOf ? { value: v, asOf } : null;
}

const SOURCE_WORD = { reported: 'Reported', entered: 'Entered in Vantage', hypothetical: 'Hypothetical' } as const;

/** A balance is at a date; a flow (interest, net income) is for the period ending on it. */
function sourceLine(s: FigureSource, balance = false): string {
  return s.kind === 'reported' ? `Reported, ${balance ? 'balance at' : 'period to'} ${s.asOf}` : s.kind === 'entered' ? 'Entered in Vantage (not matched to a filing)' : 'Not available';
}

export function CompanyRateExperiment(props: Props) {
  return (
    <Disclosure label="Interest rate experiment" about="what a change in interest rates would do to this company’s interest expense">
      <CompanyRatePanel {...props} />
    </Disclosure>
  );
}

export function CompanyRatePanel({ input, ticker, group, assumptions, onAssumptions }: Props) {
  const companyKey = companyKeyOf(ticker);
  const a = assumptionsFor(assumptions, companyKey);
  const foreign = assumptions.companyKey !== null && assumptions.companyKey !== companyKey;
  const set = (patch: Partial<CompanyRateAssumptions>) => onAssumptions({ ...a, ...patch, companyKey });

  // The filing, for provenance only. Loaded when the panel opens; nothing is written back.
  // `data: null` once a lookup has failed, so "still loading" and "no filing to match" stay different.
  const [filed, setFiled] = useState<{ ticker: string; data: { company: FetchedCompany; scaled: CompanyInput } | null } | null>(null);
  useEffect(() => {
    let live = true;
    if (!ticker) { setFiled(null); return; }
    const failed = { ticker, data: null };
    fetchTicker(ticker).then(
      (res) => { if (live) setFiled(res.ok ? { ticker, data: { company: res.company, scaled: scaleToDisplayUnits(res.company.input) } } : failed); },
      () => { if (live) setFiled(failed); });
    return () => { live = false; };
  }, [ticker]);
  const loading = !!ticker && filed?.ticker !== ticker;
  const f = !loading ? filed?.data ?? null : null;

  const baseline: CompanyRateBaseline = useMemo(() => ({
    companyKey, companyName: f?.company.name ?? null, group,
    debt: { inVantage: input.totalDebt, filed: filedFigure(f?.company ?? null, f?.scaled ?? null, 'totalDebt') },
    interestExpense: { inVantage: input.interestExpense, filed: filedFigure(f?.company ?? null, f?.scaled ?? null, 'interestExpense') },
    netIncome: { inVantage: input.netIncome, filed: filedFigure(f?.company ?? null, f?.scaled ?? null, 'netIncome') },
  }), [companyKey, f, group, input.totalDebt, input.interestExpense, input.netIncome]);
  const out = useMemo(() => companyRateScenario(baseline, a), [baseline, a]);

  if (out.state === 'unavailable') {
    return <div className="rx" data-experiment="vantage-rates"><ResultBlock tone="unavailable" big="Not applied to this company" sub={out.reason} /></div>;
  }

  // Until the filing is read, nothing can honestly be labelled "reported" or "not matched", so nothing is shown as either.
  if (loading) {
    return (
      <div className="rx" data-experiment="vantage-rates" aria-busy="true">
        <p className="rx-question">If the benchmark interest rate moves, how much does this company’s annual interest expense change?</p>
        <ResultBlock tone="needs" big="Reading the filing data…" sub="It says which of the company’s figures are reported and as of when." />
      </div>
    );
  }

  const companyDebt = baseline.debt.inVantage;
  const debtMissing = companyDebt === null;
  const r = out.state === 'ready' ? out.result : null;

  return (
    <div className="rx" data-experiment="vantage-rates">
      <p className="rx-question">If the benchmark interest rate moves, how much does this company’s annual interest expense change?</p>
      {foreign && <p className="rx-note">Assumptions entered for another company are not applied here. Enter this company’s own.</p>}

      {r ? (
        <ResultBlock tone="ready" big={`${fmtMoneySigned(r.exposure.interestChange)} a year`}
          sub={<>in interest expense from a {fmtBp(a.shockBp)} benchmark change, with {fmtRate(a.floatingShare as number, 0)} of the debt floating and {fmtRate(a.passThrough as number, 0)} pass-through. Hypothetical, not a reported figure.</>} />
      ) : (
        <ResultBlock tone="needs" big="Not calculated yet" sub="The filing data does not say how much of the debt is floating, so nothing is assumed for you. To calculate, enter:">
          <ul className="rx-missing">{(out as { missing: string[] }).missing.map((m) => <li key={m}>{m}</li>)}</ul>
        </ResultBlock>
      )}

      <div className="rx-controls">
        <ShockControl id="rx-vantage-shock" value={a.shockBp} onChange={(x) => set({ shockBp: x })} />
        <PercentField label="Share of debt at a floating rate" value={a.floatingShare} required onChange={(x) => set({ floatingShare: x })}
          hint="Your assumption. Debt footnotes disclose it; Spire’s filing data does not." />
        <PercentField label="Pass-through to the borrowing rate" value={a.passThrough} required onChange={(x) => set({ passThrough: x })}
          hint="How much of the benchmark change reaches the floating rate within the year. 100% = one for one." />
        <PercentField label="Tax rate" value={a.taxRate} max={0.6} onChange={(x) => set({ taxRate: x })}
          hint="Only for the after-tax effect on net income." />
      </div>

      <div className="rx-debt">
        <div className="rx-debt-line">
          <span className="rx-label">Total debt</span>
          {debtMissing
            ? <span>{sourceLine({ kind: 'missing', reason: '' })}{baseline.debt.filed && 'withheld' in baseline.debt.filed ? `: withheld from the filing data (${baseline.debt.filed.withheld})` : ': not entered in Vantage'}. Enter a hypothetical balance to experiment; the company’s data stays unchanged.</span>
            : <span className="tabular">{fmtMoneyPrecise(companyDebt)} <span className="rx-src">{sourceLine(figureSource(baseline.debt, 'Total debt'), true)}</span></span>}
        </div>
        {!debtMissing && (
          <label className="rx-check">
            <input type="checkbox" checked={a.useHypotheticalDebt} onChange={(e) => set({ useHypotheticalDebt: e.target.checked })} />
            Use a hypothetical debt balance instead
          </label>
        )}
        {(debtMissing || a.useHypotheticalDebt) && (
          <label className="rx-field rx-field--inline">
            <span className="rx-label">Hypothetical debt ({moneyUnitLabel()})</span>
            <NumericInput className="rx-num tabular" value={a.hypotheticalDebt} allowEmpty placeholder="enter"
              ariaLabel={`Hypothetical debt, ${moneyUnitLabel()}`} validate={(x) => (x < 0 ? 'Cannot be negative.' : null)}
              onCommit={(x) => set({ hypotheticalDebt: x })} />
          </label>
        )}
      </div>

      {r && (
        <>
          <ExposureBar fixed={r.exposure.fixedDebt} floating={r.exposure.floatingDebt} />
          <table className="rx-compare">
            <caption className="rx-sr">Baseline and scenario</caption>
            <thead><tr><th scope="col" /><th scope="col">Baseline</th><th scope="col">With the change (hypothetical)</th><th scope="col">Change</th></tr></thead>
            <tbody>
              <tr data-row="interest">
                <th scope="row">Annual interest expense</th>
                {r.interest.baseline.kind === 'missing'
                  ? <td colSpan={2} className="rx-na">{r.interest.baseline.reason} The change is still shown.</td>
                  : <><td className="tabular">{fmtMoneyPrecise(r.interest.baseline.value)}<span className="rx-src">{sourceLine(r.interest.baseline)}</span></td>
                    <td className="tabular">{fmtMoneyPrecise(r.interest.scenario as number)}<span className="rx-src">Hypothetical</span></td></>}
                <td className="tabular">{fmtMoneySigned(r.exposure.interestChange)}<span className="rx-src">{fmtMoneyPrecise(r.exposure.perBasisPoint)} per bp</span></td>
              </tr>
              <tr data-row="netIncome">
                <th scope="row">Net income</th>
                {r.earnings.state === 'shown'
                  ? <><td className="tabular">{fmtMoneyPrecise(r.earnings.baseline)}<span className="rx-src">{sourceLine(figureSource(baseline.netIncome, 'Net income'))}</span></td>
                    <td className="tabular">{fmtMoneyPrecise(r.earnings.scenario)}<span className="rx-src">Hypothetical, after {fmtRate(r.earnings.taxRate, 0)} tax</span></td>
                    <td className="tabular">{fmtMoneySigned(r.earnings.change)}</td></>
                  : <td colSpan={3} className="rx-na">{r.earnings.reason}</td>}
              </tr>
            </tbody>
          </table>
          {r.notices.map((n) => <p key={n} className="rx-note">{n}</p>)}
          <div className="lx-row">
            <Disclosure label="How the change reaches interest expense">
              <ol className="rx-steps">
                <li>The benchmark moves {fmtBp(a.shockBp)} ({fmtPoints(a.shockBp / 10000)}).</li>
                <li>Floating-rate loans reset from the benchmark plus a fixed credit spread; with {fmtRate(a.passThrough as number, 0)} pass-through the borrowing rate moves {fmtPoints(r.exposure.borrowingRateChange)}.</li>
                <li>Only the floating part reprices: {fmtMoneyPrecise(r.exposure.floatingDebt)} × {fmtPoints(r.exposure.borrowingRateChange).replace(' percentage points', '')} points = {fmtMoneySigned(r.exposure.interestChange)} a year. Fixed-rate debt keeps its rate until it is refinanced.</li>
                <li>Nothing else in Vantage changes: not the statements, WACC, the DCF, the share price or your saved assumptions.</li>
              </ol>
            </Disclosure>
            {out.state === 'ready' && <Disclosure label="What changed and what stayed constant"><ScenarioReportView report={out.report} /></Disclosure>}
            {out.state === 'ready' && <Disclosure label="What this cannot establish"><CannotList items={out.report.cannot} /></Disclosure>}
          </div>
        </>
      )}
      <p className="rx-foot">Debt: {r ? SOURCE_WORD[r.debt.source] : debtMissing ? 'not available' : 'from Vantage'}. Exposure and pass-through: your assumptions. A model output, not a forecast.</p>
    </div>
  );
}
