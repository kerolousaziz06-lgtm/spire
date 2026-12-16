// ============================================================
// LboTab.tsx — the "what would a PE firm make?" view.
//
// Interactive leveraged-buyout model (CALCULATION_SPEC §5). Assumptions
// are sliders kept in App state; sources and uses, the debt and cash
// schedule, the exit bridge, returns and the value-creation split update
// live. Entry EBITDA is operating income + D&A from the statements, or
// the user's own figure -- never an estimated add-back.
// ============================================================
import { useMemo, useState, useEffect } from 'react';
import { STATE_LABEL, type CompanyInput, type ValueState } from '../lib/analysis';
import type { FinancialGroup } from '../lib/financialSector';
import { MissingData } from '../components/MissingData';
import { NumericInput } from '../components/NumericInput';
import { lboForCompany, LBO_RANGES, type LboAssumptions } from '../lib/lbo';
import { fmtPct, fmtStatement } from '../lib/format';
import { Card } from '../components/Card';
import { Explain } from '../components/learn/Explain';
import { CONCEPTS } from '../lib/learn/concepts';
import { explainLboDrivers, explainLboFinancing, explainLboReturns } from '../lib/learn/vantage';
import './LboTab.css';

type Props = {
  input: CompanyInput;
  group?: FinancialGroup | null;
  assumptions: LboAssumptions;
  onAssumptions: (next: LboAssumptions) => void;
};

const stateText = (s: ValueState) => (s === 'available' ? '' : STATE_LABEL[s]);

export function LboTab({ input, group = null, assumptions: a, onAssumptions }: Props) {
  const deal = useMemo(() => lboForCompany(input, a, group), [input, a, group]);
  const r = deal.result;
  const set = (patch: Partial<LboAssumptions>) => onAssumptions({ ...a, ...patch });

  const [pulse, setPulse] = useState(0);
  useEffect(() => { setPulse((k) => k + 1); }, [r?.irr]);

  // LBO figures are in the display unit, like the inputs they come from.
  const money = (n: number) => fmtStatement(n, 0);
  const money1 = (n: number) => fmtStatement(n, 1);

  // Illustrative bands for the annualised return: a convention, not a
  // sourced hurdle, and never applied to an infeasible or wiped-out deal.
  const irr = r?.returnsState === 'available' ? r.irr : null;
  const irrHealth = r?.wipedOut ? 'bad' : irr === null ? 'none' : irr >= 0.20 ? 'good' : irr >= 0.12 ? 'ok' : 'bad';
  const irrWord = r?.wipedOut ? 'Total loss' : irr === null ? '' : irrHealth === 'good' ? 'Strong' : irrHealth === 'ok' ? 'Modest' : 'Weak';

  const at = r?.attribution ?? null;
  const parts = at ? [
    { label: 'EBITDA growth', val: at.ebitdaGrowth, cls: 'a1', note: 'growth in EBITDA, valued at the entry multiple' },
    { label: 'Multiple change', val: at.multipleChange, cls: 'a3', note: 'exit vs entry multiple, on exit EBITDA' },
    { label: 'Net debt reduction', val: at.netDebtReduction, cls: 'a2', note: 'debt repaid plus cash kept: the leverage effect' },
    { label: 'Fees', val: at.fees, cls: 'a4', note: 'paid at closing, out of the sponsor\'s equity' },
  ] : [];
  const maxPart = Math.max(...parts.map((p) => Math.abs(p.val)), 1e-12);

  const sliders = (
    <Card delay={1}>
      <div className="section-head">
        <h2 className="section-title">Deal Assumptions</h2>
        <span className="section-note">yours · returns update live</span>
      </div>
      <div className="lbo-sliders">
        <Slider label="Entry multiple" value={a.entryMultiple} range={LBO_RANGES.entryMultiple} step={0.5}
          display={a.entryMultiple.toFixed(1) + '×'} onChange={(v) => set({ entryMultiple: v })}
          hint="EV / EBITDA paid to buy the company" />
        <Slider label="Exit multiple" value={a.exitMultiple} range={LBO_RANGES.exitMultiple} step={0.5}
          display={a.exitMultiple.toFixed(1) + '×'} onChange={(v) => set({ exitMultiple: v })}
          hint="EV / EBITDA received when sold" />
        <Slider label="Leverage" value={a.leverage} range={LBO_RANGES.leverage} step={0.5}
          display={a.leverage.toFixed(1) + '×'} onChange={(v) => set({ leverage: v })}
          hint="new debt raised, as a multiple of entry EBITDA (0 = no debt)" />
        <Slider label="EBITDA growth" value={a.ebitdaGrowth} range={LBO_RANGES.ebitdaGrowth} step={0.01}
          display={(a.ebitdaGrowth * 100).toFixed(0) + '%'} onChange={(v) => set({ ebitdaGrowth: v })}
          hint="annual operating growth during the hold" />
        <Slider label="Hold period" value={a.years} range={LBO_RANGES.years} step={1}
          display={a.years + ' yrs'} onChange={(v) => set({ years: v })} isInt
          hint="years until the sponsor sells" />
        <Slider label="Interest rate" value={a.interestRate} range={LBO_RANGES.interestRate} step={0.005}
          display={(a.interestRate * 100).toFixed(1) + '%'} onChange={(v) => set({ interestRate: v })}
          hint="on the opening debt each year" />
      </div>
      <details className="lbo-advanced">
        <summary>Advanced assumptions</summary>
        <div className="lbo-sliders">
          <Slider label="Cash conversion" value={a.fcfConversion} range={LBO_RANGES.fcfConversion} step={0.05}
            display={(a.fcfConversion * 100).toFixed(0) + '% of EBITDA'} onChange={(v) => set({ fcfConversion: v })}
            hint={'cash left after taxes, capex and working capital, before interest'
              + (deal.referenceConversion !== null ? ` · your statements: ${fmtPct(deal.referenceConversion, 0)} last year` : '')} />
          <Slider label="Transaction fees" value={a.transactionFees} range={LBO_RANGES.transactionFees} step={0.005}
            display={(a.transactionFees * 100).toFixed(1) + '% of EV'} onChange={(v) => set({ transactionFees: v })}
            hint="advisory and financing fees, paid at closing from sponsor equity" />
          <Slider label="Revolver" value={a.revolverCapacity} range={LBO_RANGES.revolverCapacity} step={0.25}
            display={a.revolverCapacity === 0 ? 'none' : a.revolverCapacity.toFixed(2) + '× EBITDA'} onChange={(v) => set({ revolverCapacity: v })}
            hint="committed borrowing for years short of cash; 0 = none, and nothing beyond it is assumed" />
        </div>
        <label className="lbo-override">
          <span>Entry EBITDA <em>(optional, your figure; blank = operating income + D&amp;A)</em></span>
          <NumericInput value={a.ebitdaOverride} allowEmpty onCommit={(n) => set({ ebitdaOverride: n })}
            className="tabular" placeholder={deal.reportedEbitda !== null ? 'from the statements' : 'needed: no D&A'} ariaLabel="Entry EBITDA" />
        </label>
      </details>
      <div className="lbo-entry-note">
        {deal.entryEbitda !== null && (
          <>Entry EBITDA <strong className="tabular">{money1(deal.entryEbitda)}</strong>{' '}
            <em>
              {deal.ebitdaSource === 'user'
                ? `(your figure, not a reported result${deal.reportedEbitda !== null ? `; operating income + D&A would be ${money1(deal.reportedEbitda)}` : ''})`
                : `(operating income ${money1(input.operatingIncome as number)} + D&A ${money1(input.depreciationAmortization as number)}, as reported)`}
            </em></>
        )}
      </div>
    </Card>
  );

  if (deal.state !== 'available' || !r) {
    return (
      <div className="lbo">
        {deal.missing.length > 0 && <MissingData what="the LBO model" fields={deal.missing} />}
        <Card delay={0}>
          <div className="lbo-label">LBO</div>
          <div className="lbo-irr lbo-irr--none">{stateText(deal.state)}</div>
          <p className="lbo-state-note">{deal.reason}</p>
          <Explain trigger="How a buyout works" concept={CONCEPTS.lboFinancing} context={explainLboFinancing(deal)} />
        </Card>
        {deal.state !== 'nm' || deal.entryEbitda !== null ? sliders : null}
      </div>
    );
  }

  const su = r.sourcesUses!;
  const equityPurchase = deal.existingDebt !== null && deal.existingCash !== null
    ? r.entryEV - deal.existingDebt + deal.existingCash : null;

  return (
    <div className="lbo">
      {/* Hero: the returns */}
      <Card glow delay={0} className="lbo-hero">
        <div className="lbo-hero-grid">
          <div>
            <div className="lbo-label">{a.years}-YEAR ANNUALISED RETURN (IRR)</div>
            <div key={pulse} className={`lbo-irr tabular is-fresh lbo-irr--${irrHealth}`}>
              {r.returnsState !== 'available' ? stateText(r.returnsState) : `${((r.irr as number) * 100).toFixed(1)}%`}
            </div>
            {irrWord && <div className={`lbo-verdict lbo-verdict--${irrHealth}`}>{irrWord}{r.wipedOut ? '' : ' return'}</div>}
          </div>
          <div className="lbo-hero-side">
            <div className="lbo-moic-label">MONEY MULTIPLE</div>
            <div className="lbo-moic tabular">{r.moic !== null ? `${r.moic.toFixed(2)}×` : '—'}</div>
            <div className="lbo-moic-note">
              {money(r.entryEquity)} in → {r.returnsState === 'available' ? money(r.exitEquity) : 'n/a'} out
            </div>
          </div>
        </div>
        {r.returnsState !== 'available' && <p className="lbo-state-note">{r.returnsReason}</p>}
        {r.wipedOut && (
          <p className="lbo-state-note">
            Equity wiped out: the exit value does not cover the debt, so the sponsor gets nothing back, a 100%
            loss. Its liability is limited, so it owes nothing beyond what it put in. The −100% is the annualised
            total loss; the IRR equation itself has no finite solution when nothing comes back.
          </p>
        )}
        {r.returnsState === 'available' && !r.wipedOut && (
          <p className="lbo-state-note">
            One investment at closing and one payout at exit, so MOIC^(1/{a.years}) − 1 is the IRR.
            {' '}Bands (20%+ strong, 12%+ modest) are illustrative, not a hurdle any fund publishes.
          </p>
        )}
        <Explain trigger="Reading MOIC and IRR" concept={CONCEPTS.lboReturns} context={explainLboReturns(deal)} />
      </Card>

      {sliders}

      {/* Sources and uses */}
      <Card delay={2}>
        <div className="section-head">
          <h2 className="section-title">Sources &amp; Uses at Closing</h2>
          <span className="section-note">bought cash-free and debt-free</span>
        </div>
        <div className="lbo-su">
          <div>
            <div className="lbo-su-head">Uses</div>
            <SuRow label="Purchase of the business (entry EV)" value={money1(su.entryEV)} note={`${a.entryMultiple.toFixed(1)}× EBITDA`} />
            {equityPurchase !== null && (
              <>
                <SuRow label="  of which: existing debt repaid" value={money1(deal.existingDebt as number)} note="as reported" sub />
                <SuRow label="  of which: paid to the selling shareholders" value={money1(r.entryEV - (deal.existingDebt as number))} note="EV − existing debt" sub />
              </>
            )}
            <SuRow label="Transaction fees" value={money1(su.fees)} note={`${(a.transactionFees * 100).toFixed(1)}% of EV`} />
            <SuRow label="Total uses" value={money1(su.totalUses)} bold />
          </div>
          <div>
            <div className="lbo-su-head">Sources</div>
            <SuRow label="New debt" value={money1(su.newDebt)} note={`${a.leverage.toFixed(1)}× EBITDA`} />
            <SuRow label="Sponsor equity" value={money1(su.sponsorEquity)} note="the rest, including the fees" />
            <SuRow label="Total sources" value={money1(su.totalSources)} bold />
          </div>
        </div>
        <p className="lbo-state-note">
          The company starts with the new debt and no cash.{' '}
          {equityPurchase === null
            ? 'Existing debt or cash is not entered, so the split of the price is not shown. '
            : `Acquisition equity value = EV − existing debt + existing cash = ${money1(equityPurchase)}: what the shareholders are paid plus the ${money1(deal.existingCash as number)} of cash they keep. `}
          Fees are paid once, at closing; they are not deducted from tax or spread over the hold.
        </p>
        <Explain trigger="Leverage and repayment" concept={CONCEPTS.lboFinancing} context={explainLboFinancing(deal)} />
      </Card>

      {/* Value creation bridge */}
      <Card delay={3}>
        <div className="section-head">
          <h2 className="section-title">Where the Return Comes From</h2>
        </div>
        {at ? (
          <>
            <p className="lbo-bridge-intro">
              Operating growth, a higher exit multiple and paying down debt with the company's cash each add to the
              sponsor's gain; fees take from it. Leverage magnifies the result both ways: more debt means a smaller
              cheque but a larger loss if the business falls short.
            </p>
            <div className="lbo-bridge">
              {parts.map((p) => (
                <div key={p.label} className="lbo-bridge-row" title={p.note}>
                  <span className="lbo-bridge-label">{p.label}</span>
                  <div className="lbo-bridge-track">
                    <div className={`lbo-bridge-fill lbo-bridge-fill--${p.cls}`}
                      style={{ width: `${(Math.abs(p.val) / maxPart) * 100}%` }} />
                  </div>
                  <span className="lbo-bridge-val tabular">{money(p.val)}</span>
                </div>
              ))}
            </div>
            <div className="lbo-bridge-total">
              <span>Total equity gain (exit equity − equity invested)</span>
              <span className="tabular">{money(at.total)}</span>
            </div>
          </>
        ) : (
          <p className="lbo-state-note">{r.attributionReason}</p>
        )}
        <Explain trigger="What this split shows" concept={CONCEPTS.lboDrivers} context={explainLboDrivers(deal)} />
      </Card>

      {/* Debt and cash schedule */}
      <Card delay={4}>
        <div className="section-head">
          <h2 className="section-title">Debt &amp; Cash, Year by Year</h2>
          <span className="section-note">cash after interest repays the revolver, then the debt; the rest is kept</span>
        </div>
        <div className="lbo-table-wrap">
          <table className="lbo-table">
            <thead>
              <tr>
                <th>Year</th><th>EBITDA</th><th>Operating cash</th><th>Interest</th><th>After interest</th>
                <th>Revolver</th><th>Debt repaid</th><th>Debt</th><th>Cash</th>
              </tr>
            </thead>
            <tbody>
              <tr className="lbo-table-entry">
                <td>Entry</td><td className="tabular">{money1(deal.entryEbitda as number)}</td>
                <td>—</td><td>—</td><td>—</td><td>—</td><td>—</td>
                <td className="tabular">{money1(r.entryDebt)}</td><td className="tabular">{money1(0)}</td>
              </tr>
              {r.schedule.map((y) => (
                <tr key={y.year} className={y.unfunded > 0 ? 'lbo-row--short' : ''}>
                  <td>Y{y.year}</td>
                  <td className="tabular">{money1(y.ebitda)}</td>
                  <td className="tabular">{money1(y.operatingCash)}</td>
                  <td className="tabular">{money1(-y.interest)}</td>
                  <td className="tabular">{money1(y.cashAfterInterest)}</td>
                  <td className="tabular">{y.revolverDraw > 0 ? '+' + money1(y.revolverDraw) : y.revolverRepaid > 0 ? money1(-y.revolverRepaid) : '—'}</td>
                  <td className="tabular">{y.termRepaid > 0 ? money1(-y.termRepaid) : '—'}</td>
                  <td className="tabular">{money1(y.debtEnd)}</td>
                  <td className="tabular">{money1(y.cashEnd)}{y.unfunded > 0 ? ' unfunded' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {r.repaidInFull && r.feasible && (
          <p className="lbo-state-note">The debt is repaid in full during the hold; cash after that is kept and goes to the sponsor at exit.</p>
        )}
        {!r.feasible && (
          <div className="lbo-flag">
            ⚠ Funding shortfall: in year {r.shortfallYear} cash after interest falls short and the
            {a.revolverCapacity > 0 ? ' revolver is fully drawn' : ' model has no revolver'}; the largest gap is
            {' '}{money1(r.maxShortfall)}. Cash shown below zero is money the company would not have.
          </div>
        )}
        <p className="lbo-state-note">
          Simplified on purpose: cash conversion stands in for taxes, capex and working capital; interest is charged
          on the opening debt and gets no separate tax deduction, so losses earn no tax benefit; cash earns nothing;
          there is no minimum cash balance and a single debt tranche.
        </p>
      </Card>

      {/* Exit */}
      <Card delay={5}>
        <div className="section-head">
          <h2 className="section-title">Exit in Year {a.years}</h2>
        </div>
        <div className="lbo-su">
          <div>
            <SuRow label="Exit EBITDA" value={money1(r.exitEbitda)} />
            <SuRow label={`× exit multiple ${a.exitMultiple.toFixed(1)}× = exit EV`} value={money1(r.exitEV)} bold />
            <SuRow label="− Debt outstanding" value={money1(r.exitDebt)} />
            <SuRow label="+ Cash kept" value={money1(r.exitCash)} />
            <SuRow label="= Equity value (arithmetic)" value={money1(r.residualEquity)} bold />
            <SuRow label="Proceeds to the sponsor" value={r.returnsState === 'available' ? money1(r.exitEquity) : 'n/a'}
              note={r.residualEquity < 0 ? 'cannot fall below zero: liability is limited' : 'equity value, paid out at exit'} bold />
          </div>
        </div>
      </Card>
    </div>
  );
}

function SuRow({ label, value, note, bold, sub }: { label: string; value: string; note?: string; bold?: boolean; sub?: boolean }) {
  return (
    <div className={`lbo-su-row ${bold ? 'is-bold' : ''} ${sub ? 'is-sub' : ''}`}>
      <span>{label.trim()}{note && <em> · {note}</em>}</span>
      <span className="tabular">{value}</span>
    </div>
  );
}

function Slider({ label, value, range: [min, max], step, display, onChange, hint, isInt }:
  { label: string; value: number; range: readonly [number, number]; step: number; display: string;
    onChange: (v: number) => void; hint: string; isInt?: boolean }) {
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div className="lbo-slider">
      <div className="lbo-slider-top">
        <span className="lbo-slider-label">{label}</span>
        <span className="lbo-slider-value tabular">{display}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(isInt ? parseInt(e.target.value) : parseFloat(e.target.value))}
        style={{ ['--fill' as string]: `${fill}%` }} className="lbo-range" />
      <div className="lbo-slider-hint">{hint}</div>
    </div>
  );
}
