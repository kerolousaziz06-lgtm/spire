// ============================================================
// ValuationTab.tsx — the "what is it worth?" view.
//
// Cockpit-style and interactive: the DCF assumptions are sliders,
// and the intrinsic value recomputes live. Shows the projected cash
// flows, the intrinsic-vs-price verdict, and a sensitivity grid
// (how much the answer depends on the assumptions).
//
// The DCF is an enterprise DCF (CALCULATION_SPEC §4): free cash flow to
// the firm, discounted at WACC, bridged to equity with debt and cash.
// The assumptions live in App state and are shared with the Summary.
// ============================================================
import { useMemo, useState, useEffect } from 'react';
import { assessMultiples, reconcile, applyReconciliation, STATE_LABEL, type CompanyInput, type ValueState } from '../lib/analysis';
import type { FinancialGroup } from '../lib/financialSector';
import { SectorComps } from '../components/SectorComps';
import { MetricRow } from '../components/MetricRow';
import { MissingData } from '../components/MissingData';
import { NumericInput } from '../components/NumericInput';
import { fetchTicker, type FetchedCompany } from '../lib/tickerFetch';
import {
  valueCompany, dcfSensitivity, DCF_RANGES, FAIR_BAND, NARROW_SPREAD, TERMINAL_SHARE_WARN,
  type DcfAssumptions, type ValuationClass,
} from '../lib/dcf';
import { currencySymbol, fieldUnitLabel, fmtFieldValue, fmtPct, fmtPerShare, fmtStatement } from '../lib/format';
import { Card } from '../components/Card';
import { Explain } from '../components/learn/Explain';
import { CONCEPTS } from '../lib/learn/concepts';
import { explainDcf, explainFcfWacc, explainMultiples, explainTerminal } from '../lib/learn/vantage';
import './ValuationTab.css';

const VERDICT_WORD: Record<ValuationClass, string> = {
  undervalued: 'Above the price',
  fair: 'Near the price',
  overvalued: 'Below the price',
};
const BAND = `±${(FAIR_BAND * 100).toFixed(0)}%`;
const CELL_CLASS: Record<ValuationClass, string> = { undervalued: 'is-under', fair: 'is-fair', overvalued: 'is-over' };
const stateText = (s: ValueState) => (s === 'available' ? '' : STATE_LABEL[s]);
const taxRateValid = (v: number) => (v < 0 || v >= 1 ? 'Enter a rate from 0% to below 100%.' : null);

type Props = {
  input: CompanyInput;
  ticker?: string | null;
  group?: FinancialGroup | null;
  assumptions: DcfAssumptions;
  onAssumptions: (next: DcfAssumptions) => void;
};

export function ValuationTab({ input, ticker = null, group = null, assumptions: a, onAssumptions }: Props) {
  // What the market is paying, before the DCF works out what it is worth
  // from scratch. Reconciliation applies here too: a multiple built on a
  // contradicted figure shows its value with the rating withheld.
  const mult = useMemo(
    () => applyReconciliation(assessMultiples(input, { group }), reconcile(input)),
    [input, group]
  );
  // The same function, with the same assumptions, as the Summary tab.
  const v = useMemo(() => valueCompany(input, a, group), [input, a, group]);
  const r = v.result;
  const sens = useMemo(() => (v.input ? dcfSensitivity(v.input) : null), [v.input]);
  const set = (patch: Partial<DcfAssumptions>) => onAssumptions({ ...a, ...patch });

  // pulse the intrinsic value when it changes
  const [pulse, setPulse] = useState(0);
  useEffect(() => { setPulse((k) => k + 1); }, [r?.intrinsicPerShare]);

  // The filed effective tax rate of the company on screen (Phase 3I), read
  // from its company file. Only offered: the DCF's own rule for the rate is
  // unchanged, and nothing is applied unless the user chooses it.
  const [filedTax, setFiledTax] = useState<FetchedCompany['filedTax']>(null);
  useEffect(() => {
    let live = true;
    setFiledTax(null);
    if (ticker) fetchTicker(ticker).then((res) => { if (live && res.ok) setFiledTax(res.company.filedTax ?? null); });
    return () => { live = false; };
  }, [ticker]);

  const basis = v.basis;
  const sharePrice = input.sharePrice;
  const up = (r?.upside ?? 0) >= 0;
  const tsWarn = r?.terminalShare != null && r.terminalShare > TERMINAL_SHARE_WARN;

  return (
    <div className="val">
      {/* Shown once a market value can be formed: a multiple that is not
          meaningful (a P/E on a loss) is shown as such, with the reason. */}
      {mult.some((m) => m.state !== 'na' || !m.missing?.some((f) => f === 'sharePrice' || f === 'sharesOutstanding')) && (
        <Card delay={0}>
          <div className="section-head">
            <h2 className="section-title">What the market is paying</h2>
            <span className="section-note">multiples · lower is cheaper</span>
          </div>
          {mult.map((m) => <MetricRow key={m.key} metric={m} />)}
          {mult.some((m) => m.key === 'evEbitda' && m.missing?.includes('depreciationAmortization')) && (
            <p className="val-mult-note">
              EV/EBITDA needs depreciation &amp; amortisation, which sits near the top of the cash flow
              statement. Enter it in the sidebar and this fills in; it is not estimated for you.
            </p>
          )}
          <SectorComps input={input} ticker={ticker} group={group} />
          <Explain trigger="What a multiple leaves out" concept={CONCEPTS.multiples} context={explainMultiples(mult, group)} />
        </Card>
      )}

      {/* Banks and insurers: no enterprise DCF (CALCULATION_SPEC §3.6, §4). */}
      {v.state === 'nm' && !r && (
        <Card delay={0} className="val-hero">
          <div className="val-label">DCF VALUATION</div>
          <div className="val-intrinsic">{STATE_LABEL.nm}</div>
          <p className="val-state-note">{v.reason}</p>
          <Explain trigger="What a DCF value means" concept={CONCEPTS.dcfValue} context={explainDcf(v, sharePrice)} />
        </Card>
      )}

      {v.missing.length > 0 && <MissingData what="the DCF valuation" fields={v.missing} />}

      {v.state !== 'nm' || r ? (
        <>
          {/* Hero: value per share vs price, or why there is none */}
          {r && (
            <Card glow delay={0} className="val-hero">
              <div className="val-hero-grid">
                <div>
                  <div className="val-label">INTRINSIC VALUE / SHARE · ON YOUR ASSUMPTIONS</div>
                  <div key={pulse} className="val-intrinsic tabular is-fresh">
                    {r.intrinsicPerShare !== null ? fmtPerShare(r.intrinsicPerShare) : stateText(r.perShareState)}
                  </div>
                  <div className="val-vs">
                    vs. market price <span className="tabular">{sharePrice !== null ? fmtPerShare(sharePrice) : 'not entered'}</span>
                  </div>
                </div>
                {r.verdict && r.upside !== null && (
                  <div className="val-verdict-side">
                    <div className={`val-verdict val-verdict--${r.verdict}`}>{VERDICT_WORD[r.verdict]}</div>
                    <div className={`val-upside tabular ${up ? 'is-up' : 'is-down'}`}>
                      {up ? '▲' : '▼'} {up ? '+' : ''}{(r.upside * 100).toFixed(1)}%
                    </div>
                    <div className="val-upside-note">model value vs. price</div>
                  </div>
                )}
              </div>
              {r.verdict && (
                <p className="val-state-note">
                  Within {BAND} of the price counts as near it. An illustrative band applied to your
                  assumptions, not a recommendation; how good the business is, is a separate question (Health tab).
                </p>
              )}
              {!r.verdict && r.priceReason && <p className="val-state-note">{r.priceReason}</p>}
              <Explain trigger="What this value rests on" concept={CONCEPTS.dcfValue} context={explainDcf(v, sharePrice)} />
            </Card>
          )}

          {/* Assumption sliders */}
          <Card delay={1}>
            <div className="section-head">
              <h2 className="section-title">Assumptions</h2>
              <span className="section-note">yours · the Summary tab uses the same ones</span>
            </div>
            <div className="val-sliders">
              <Slider label="FCFF growth rate" value={a.growth} range={DCF_RANGES.growth} step={0.005}
                display={(a.growth * 100).toFixed(1) + '%'} onChange={(g) => set({ growth: g })}
                hint="how fast free cash flow grows during the projection" />
              <Slider label="Projection years" value={a.years} range={DCF_RANGES.years} step={1}
                display={a.years + ' yrs'} onChange={(y) => set({ years: y })} isInt
                hint="how long before assuming steady perpetual growth" />
              <Slider label="Terminal growth" value={a.terminalGrowth} range={DCF_RANGES.terminalGrowth} step={0.0025}
                display={(a.terminalGrowth * 100).toFixed(2) + '%'} onChange={(g) => set({ terminalGrowth: g })}
                hint="growth forever after the projection; above the economy's long-run growth it cannot last" />
              <Slider label="Discount rate (WACC)" value={a.discountRate} range={DCF_RANGES.discountRate} step={0.0025}
                display={(a.discountRate * 100).toFixed(2) + '%'} onChange={(d) => set({ discountRate: d })}
                hint="the return lenders and shareholders together require; must stay above terminal growth" />
            </div>
            <div className="val-overrides">
              <label className="val-override">
                <span>Normalised starting cash flow <em>(optional, your estimate)</em></span>
                <NumericInput value={a.normalizedFcf} allowEmpty onCommit={(n) => set({ normalizedFcf: n })}
                  className="tabular" placeholder="from the statements" ariaLabel="Normalised starting free cash flow" />
              </label>
              <label className="val-override">
                <span>Tax rate on interest <em>(optional{basis?.derivedTaxRate != null ? `; derived ${fmtPct(basis.derivedTaxRate)}` : ''})</em></span>
                <NumericInput value={a.taxRate} allowEmpty percent validate={taxRateValid} onCommit={(t) => set({ taxRate: t })}
                  className="tabular" placeholder={basis?.derivedTaxRate != null ? 'derived' : 'needed if interest > 0'} ariaLabel="Tax rate for the interest add-back" />
                {filedTax && a.taxRate === null && (
                  <span className="val-filed-tax">
                    Filed effective rate {fmtPct(filedTax.rate)} ({filedTax.basis === 'ttm' ? 'last twelve months' : 'fiscal year'} to {filedTax.asOf}: income tax expense ÷ pre-tax income).{' '}
                    <button type="button" className="val-filed-tax-use" onClick={() => set({ taxRate: filedTax.rate })}>Use it</button>
                  </span>
                )}
              </label>
            </div>
            <StartingCashFlow v={v} />
            <Explain trigger="Free cash flow and WACC" concept={CONCEPTS.fcfWacc} context={explainFcfWacc(v, a)} />
          </Card>

          {v.reason && !r && v.missing.length === 0 && (
            <Card delay={2}><p className="val-state-note">{v.reason}</p></Card>
          )}

          {/* Value build-up */}
          {r && v.netDebt !== null && (
            <Card delay={2}>
              <div className="section-head">
                <h2 className="section-title">How the Value Is Built</h2>
                <span className="section-note">FCFF discounted at WACC → enterprise value → equity</span>
              </div>
              {r.state === 'nd' ? (
                <p className="val-state-note">{r.reason}</p>
              ) : (
                <div className="val-buildup">
                  <BuildRow label="PV of projected cash flows" value={fmtStatement(r.pvExplicit, 0)}
                    note={`${a.years} years of free cash flow to the firm, each discounted at ${(a.discountRate * 100).toFixed(2)}%`} />
                  <BuildRow label="PV of terminal value" value={fmtStatement(r.pvTerminal as number, 0)}
                    note={`year ${a.years + 1} cash flow ÷ (WACC − g) = ${(r.terminalMultiple as number).toFixed(1)}× year ${a.years}'s, discounted`
                      + (r.terminalShare !== null ? ` · ${(r.terminalShare * 100).toFixed(0)}% of enterprise value` : '')}
                    warn={tsWarn} />
                  <BuildRow label="Enterprise value" value={fmtStatement(r.enterpriseValue as number, 0)}
                    note="value of the operating business to lenders and shareholders together" bold />
                  <BuildRow label="− Debt" value={fmtStatement(v.debt as number, 0)} note="lenders' claim, as reported" />
                  <BuildRow label="+ Cash" value={fmtStatement(v.cash as number, 0)} note="cash and equivalents, as reported; counted here only" />
                  <BuildRow label={r.equityValue !== null && r.equityValue < 0 ? 'Equity value (model result)' : 'Equity value'}
                    value={fmtStatement(r.equityValue as number, 0)}
                    note="what is left for shareholders" bold warn={r.equityValue !== null && r.equityValue < 0} />
                  <BuildRow label="÷ Shares outstanding" value={input.sharesOutstanding !== null ? `${fmtFieldValue(input.sharesOutstanding)} ${fieldUnitLabel('sharesOutstanding')}` : 'not entered'}
                    note="basic shares, as reported" />
                  <BuildRow label="Value per share" value={r.intrinsicPerShare !== null ? fmtPerShare(r.intrinsicPerShare) : stateText(r.perShareState)}
                    note={r.perShareReason ?? 'equity value ÷ shares'} bold />
                </div>
              )}
              {r.state === 'nm' && <div className="val-flag">⚠ {r.reason}</div>}
              {tsWarn && (
                <div className="val-flag">
                  ⚠ {(r.terminalShare! * 100).toFixed(0)}% of the enterprise value sits in the terminal value: the
                  estimate rests mostly on assumptions about the distant future.
                </div>
              )}
              {r.halfPointSensitivity !== null && (
                <div className="val-flag">
                  ⚠ WACC is only {(r.spread * 100).toFixed(2)} points above terminal growth, so the terminal value is
                  {' '}{(r.terminalMultiple as number).toFixed(0)}× the final year's cash flow. Half a point lower on the
                  discount rate would raise it by {(r.halfPointSensitivity * 100).toFixed(0)}% before discounting.
                </div>
              )}
              {r.state !== 'nd' && r.spread < NARROW_SPREAD && r.halfPointSensitivity === null && (
                <div className="val-flag">
                  ⚠ WACC is within half a point of terminal growth: the terminal value is extremely sensitive to both.
                </div>
              )}
              {r.state !== 'nd' && (
                <details className="val-years">
                  <summary>Year-by-year cash flows</summary>
                  <table className="val-years-table">
                    <thead><tr><th>Year</th><th>FCFF</th><th>Present value</th></tr></thead>
                    <tbody>
                      {r.projected.map((y) => (
                        <tr key={y.year}><td>{y.year}</td><td className="tabular">{fmtStatement(y.fcf, 1)}</td><td className="tabular">{fmtStatement(y.discounted, 1)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              )}
            </Card>
          )}

          {/* Sensitivity grid: the same rules in every cell */}
          {sens && r && r.state !== 'nm' && (
            <Card delay={3}>
              <div className="section-head">
                <h2 className="section-title">Sensitivity</h2>
                <span className="section-note">value per share ({currencySymbol()}) across assumptions</span>
              </div>
              <p className="val-sens-intro">
                A DCF is only as good as its assumptions. This grid shows how the per-share value swings with the
                discount rate and terminal growth. Where the discount rate is at or below terminal growth the model
                has no answer, and the cell says so.
              </p>
              <div className="val-sens-wrap">
                <table className="val-sens">
                  <thead>
                    <tr>
                      <th className="val-sens-corner">g \ r</th>
                      {sens.discountRates.map((d) => <th key={d} className="tabular">{(d * 100).toFixed(1)}%</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {sens.grid.map((row, i) => (
                      <tr key={i}>
                        <th className="tabular">{(sens.terminalGrowths[i] * 100).toFixed(2)}%</th>
                        {row.map((cell, j) => (
                          <td key={j} title={cell.reason}
                            className={`tabular val-sens-cell ${cell.verdict ? CELL_CLASS[cell.verdict] : 'is-none'}`}>
                            {cell.value !== null ? fmtPerShare(cell.value, 0) : cell.state === 'nd' ? 'n/d' : cell.state === 'nm' ? 'n/m' : 'n/a'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="val-sens-legend">
                <span><span className="val-sens-swatch is-under" /> more than {(FAIR_BAND * 100).toFixed(0)}% above the price</span>
                <span><span className="val-sens-swatch is-fair" /> within {BAND}</span>
                <span><span className="val-sens-swatch is-over" /> more than {(FAIR_BAND * 100).toFixed(0)}% below</span>
                <span>n/d: not defined (WACC ≤ g)</span>
              </div>
              <Explain trigger="Terminal value and sensitivity" concept={CONCEPTS.terminal} context={explainTerminal(v, sens)} />
            </Card>
          )}
        </>
      ) : null}
    </div>
  );
}

// Where the starting cash flow came from, figure by figure: reported,
// estimated from the statements, or entered by the user.
function StartingCashFlow({ v }: { v: ReturnType<typeof valueCompany> }) {
  const b = v.basis;
  if (!b) return null;
  const t = b.taxRate;
  const reportedLine = b.fcff !== null && (
    <>
      Operating cash flow <strong className="tabular">{fmtStatement(b.ocf as number, 1)}</strong>
      {b.interest !== 0 && <> + interest <strong className="tabular">{fmtStatement(b.interest as number, 1)}</strong> × (1 − {fmtPct(t as number)})</>}
      {' '}− capex <strong className="tabular">{fmtStatement(b.capex as number, 1)}</strong>
      {' '}= <strong className="tabular">{fmtStatement(b.fcff, 1)}</strong>
    </>
  );
  return (
    <div className="val-derived">
      {v.baseSource === 'normalized' && v.baseFcf !== null ? (
        <span>
          Starting FCFF <strong className="tabular">{fmtStatement(v.baseFcf, 1)}</strong>{' '}
          <em>(your normalised estimate, not a reported result{b.fcff !== null ? '; from the statements it would be ' + fmtStatement(b.fcff, 1) : ''})</em>
        </span>
      ) : b.fcff !== null ? (
        <span>Starting FCFF: {reportedLine} <em>(an approximation from your inputs)</em></span>
      ) : null}
      {b.fcff !== null && (
        <span className="val-derived-note">
          <em>
            {b.interestAssumedZero ? 'No debt is reported, so there is no interest to add back. '
              : b.taxSource === 'derived' ? `Tax rate ${fmtPct(t as number)} estimated from your income statement (pre-tax − net income) ÷ pre-tax; it absorbs other non-operating items. `
              : b.taxSource === 'user' ? `Tax rate ${fmtPct(t as number)} is your assumption. `
              : 'Interest is zero, so no tax rate is needed. '}
            {b.interest !== null && b.interest < 0 ? 'Interest is negative (net interest income): its after-tax amount is taken out, because the cash that earns it is added in the bridge. ' : ''}
            Operating cash flow already deducts interest paid, so it is added back after tax to give cash before
            lenders, the flow WACC discounts. Still an approximation: this year's working-capital swing, stock-based
            pay and other items in operating cash flow are carried forward as if permanent.
          </em>
        </span>
      )}
      {v.netDebt !== null && (
        <span>Net debt <strong className="tabular">{fmtStatement(v.netDebt, 1)}</strong> <em>(total debt − cash, as reported)</em></span>
      )}
    </div>
  );
}

function Slider({ label, value, range: [min, max], step, display, onChange, hint, isInt }:
  { label: string; value: number; range: readonly [number, number]; step: number; display: string;
    onChange: (v: number) => void; hint: string; isInt?: boolean }) {
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div className="val-slider">
      <div className="val-slider-top">
        <span className="val-slider-label">{label}</span>
        <span className="val-slider-value tabular">{display}</span>
      </div>
      <input
        type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(isInt ? parseInt(e.target.value) : parseFloat(e.target.value))}
        style={{ ['--fill' as string]: `${fill}%` }}
        className="val-range"
      />
      <div className="val-slider-hint">{hint}</div>
    </div>
  );
}

function BuildRow({ label, value, note, bold, warn }:
  { label: string; value: string; note: string; bold?: boolean; warn?: boolean }) {
  return (
    <div className={`val-build-row ${bold ? 'is-bold' : ''}`}>
      <div className="val-build-main">
        <span className="val-build-label">{label}</span>
        <span className={`val-build-value tabular ${warn ? 'is-warn' : ''}`}>{value}</span>
      </div>
      <div className="val-build-note">{note}</div>
    </div>
  );
}
