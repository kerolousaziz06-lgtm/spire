// ============================================================
// SummaryTab.tsx — the "so what?" view.
//
// Pulls the headline from both halves into one executive verdict:
// is it a good business (quality), and is it worth the price
// (value)? The synthesis is the analyst-level payoff — quality and
// value are different questions, and a company can be strong on one
// and weak on the other.
// ============================================================
import { useMemo } from 'react';
import type { CompanyInput, Metric, Health } from '../lib/analysis';
import { MissingData } from '../components/MissingData';
import { assessQuality, reconcile } from '../lib/analysis';
import { rateable, groupLabel, type BalanceDates, type FinancialGroup } from '../lib/financialSector';
import { ReconNotice } from '../components/ReconNotice';
import { valueCompany, describeAssumptions, FAIR_BAND, type DcfAssumptions, type ValuationClass } from '../lib/dcf';
import { fmtPerShare } from '../lib/format';
import { Card } from '../components/Card';
import { Explain } from '../components/learn/Explain';
import { CONCEPTS } from '../lib/learn/concepts';
import { explainSummary } from '../lib/learn/vantage';
import './SummaryTab.css';

function overall(all: Metric[]): Health {
  const score = all.reduce((s, m) => s + (m.health === 'good' ? 1 : m.health === 'ok' ? 0 : -1), 0);
  if (score > all.length * 0.3) return 'good';
  if (score < -all.length * 0.2) return 'bad';
  return 'ok';
}

// The verdict combines quality (ratios) and value (DCF). The value half
// comes from the SAME valuation, on the SAME assumptions, as the
// Valuation tab (CALCULATION_SPEC §4): there is no second set of hidden
// defaults. When the DCF has no usable result, the Summary says
// "valuation not available" instead of inventing a value verdict.
type Props = { input: CompanyInput; group?: FinancialGroup | null; assumptions: DcfAssumptions; balanceDates?: BalanceDates };

export function SummaryTab({ input, group = null, assumptions, balanceDates }: Props) {
  const issues = useMemo(() => reconcile(input, { balanceDates }), [input, balanceDates]);
  // Every state; only rated, available metrics count towards quality.
  // Not available, not meaningful and not defined are never rated, so they
  // can neither help nor hurt the verdict.
  const all = useMemo(() => assessQuality(input, { group }), [input, group]);
  const rated = all.filter((m) => m.health !== null);
  const quality = overall(rated);
  const hasError = issues.some((i) => i.severity === 'error');

  const valuation = useMemo(() => valueCompany(input, assumptions, group), [input, assumptions, group]);
  const dcf = valuation.result;
  const verdict = dcf?.verdict ?? null;
  // Why there is no value verdict, when there is none.
  const noValueReason = verdict ? null
    : !dcf ? valuation.reason
    : dcf.state !== 'available' ? dcf.reason
    : dcf.priceReason;

  const qualityWord = quality === 'good' ? 'a healthy, well-run business'
    : quality === 'ok' ? 'a mixed-quality business' : 'a financially strained business';
  const band = `${(FAIR_BAND * 100).toFixed(0)}%`;
  const valueWord = verdict === 'undervalued' ? `more than ${band} below the DCF value`
    : verdict === 'fair' ? `within ±${band} of the DCF value` : `more than ${band} above the DCF value`;

  // The combined one-liner — the crux of the analyst's judgment.
  const headline = buildHeadline(quality, verdict);

  const strengths = all.filter((m) => m.health === 'good').slice(0, 4);
  const concerns = all.filter((m) => m.health === 'bad').slice(0, 4);

  // Banks and insurers: the industrial quality half does not apply, so no
  // combined verdict is invented (CALCULATION_SPEC §3.6).
  if (!rateable(group) && group) {
    return (
      <div className="summary">
        {issues.length > 0 && <ReconNotice issues={issues} />}
        <Card delay={0} className="summary-hero">
          <div className="summary-eyebrow">VERDICT WITHHELD</div>
          <p className="summary-detail">
            This company is {groupLabel(group)}. The quality half of the verdict is built from
            industrial ratios that do not describe a {group === 'bank' ? 'bank' : 'insurer'}'s health, and
            Spire has no sector-specific measures yet, so no combined verdict is given. An enterprise
            DCF does not apply either (see the Valuation tab).
          </p>
        </Card>
      </div>
    );
  }

  // Quality is half the verdict. If the ratios behind it rest on figures
  // that fail a check, there is no honest combined call to make.
  if (hasError || rated.length < 4) {
    return (
      <div className="summary">
        <ReconNotice issues={issues} />
        <MissingData
          what="the combined verdict"
          fields={[...new Set(issues.flatMap((i) => (i.severity === 'error' ? i.fields : [])))]}
          conflict={hasError}
        />
      </div>
    );
  }

  const sharePrice = input.sharePrice;

  return (
    <div className="summary">
      <Card glow delay={0} className="summary-hero">
        <div className="summary-eyebrow">EXECUTIVE VERDICT</div>
        <h1 className="summary-headline">{headline}</h1>
        <p className="summary-detail">
          The fundamentals point to {qualityWord}
          {verdict && dcf?.upside != null
            ? <>, and on your DCF assumptions the price is {valueWord} ({dcf.upside >= 0 ? '+' : ''}{(dcf.upside * 100).toFixed(0)}% value vs. price).</>
            : <>. Valuation not available: {noValueReason}</>}
          {' '}Quality and value are separate questions — this combines both.
        </p>
        <Explain trigger="Good business, or good price?" concept={CONCEPTS.summaryLens}
          context={explainSummary(rated, verdict ? dcf?.upside ?? null : null, quality, noValueReason)} />
      </Card>

      <div className="summary-cols">
        <Card delay={1} className="summary-col">
          <h2 className="section-title">Quality — is it a good business?</h2>
          <div className={`summary-verdict summary-verdict--${quality}`}>
            {quality === 'good' ? 'Healthy' : quality === 'ok' ? 'Mixed' : 'Strained'}
          </div>
          <div className="summary-list-label">Key strengths</div>
          {strengths.length ? strengths.map((m) => (
            <div key={m.key} className="summary-item">
              <span className="summary-dot summary-dot--good" />
              <span>{m.label} <span className="tabular summary-item-val">{m.display}</span></span>
            </div>
          )) : <div className="summary-empty">No standout strengths.</div>}
          {concerns.length > 0 && (
            <>
              <div className="summary-list-label">Watch-outs</div>
              {concerns.map((m) => (
                <div key={m.key} className="summary-item">
                  <span className="summary-dot summary-dot--bad" />
                  <span>{m.label} <span className="tabular summary-item-val">{m.display}</span></span>
                </div>
              ))}
            </>
          )}
        </Card>

        <Card delay={2} className="summary-col">
          <h2 className="section-title">Value — is it worth the price?</h2>
          {verdict && dcf?.upside != null ? (
            <>
              <div className={`summary-verdict summary-verdict--${verdict === 'undervalued' ? 'good' : verdict === 'fair' ? 'ok' : 'bad'}`}>
                {VALUE_WORD[verdict]}
              </div>
              <div className="summary-val-rows">
                <div className="summary-val-row">
                  <span>Intrinsic value / share</span>
                  <span className="tabular">{fmtPerShare(dcf.intrinsicPerShare as number)}</span>
                </div>
                <div className="summary-val-row">
                  <span>Market price</span>
                  <span className="tabular">{fmtPerShare(sharePrice as number)}</span>
                </div>
                <div className="summary-val-row summary-val-row--emph">
                  <span>Value vs. price</span>
                  <span className={`tabular ${dcf.upside >= 0 ? 'is-up' : 'is-down'}`}>
                    {dcf.upside >= 0 ? '+' : ''}{(dcf.upside * 100).toFixed(1)}%
                  </span>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="summary-verdict summary-verdict--none">Valuation not available</div>
              <p className="summary-val-note">{noValueReason}</p>
            </>
          )}
          <p className="summary-val-note">
            On your assumptions: {describeAssumptions(assumptions)}
            {valuation.baseSource === 'normalized' ? ', from your normalised starting cash flow' : ''}.
            {' '}Within ±{band} of the price counts as fair: an illustrative band, not a recommendation.
            {' '}Change the assumptions on the Valuation tab.
          </p>
        </Card>
      </div>
    </div>
  );
}

const VALUE_WORD: Record<ValuationClass, string> = { undervalued: 'Undervalued', fair: 'Fair', overvalued: 'Overvalued' };

// The 3×3 of quality × value produces the honest combined take. Without a
// valuation, only the quality half is stated.
function buildHeadline(q: Health, v: ValuationClass | null): string {
  const goodBiz = q === 'good';
  const badBiz = q === 'bad';
  if (v === null) {
    return goodBiz ? 'A healthy business; no valuation on these inputs.'
      : badBiz ? 'A financially strained business; no valuation on these inputs.'
      : 'A mixed-quality business; no valuation on these inputs.';
  }
  if (goodBiz && v === 'undervalued') return 'A strong business at an attractive price.';
  if (goodBiz && v === 'fair') return 'A quality business, fairly priced.';
  if (goodBiz && v === 'overvalued') return 'A great business — but you may be paying up for it.';
  if (badBiz && v === 'undervalued') return 'Cheap, but for reasons — weak fundamentals.';
  if (badBiz && v === 'overvalued') return 'Weak fundamentals and a rich price — proceed carefully.';
  if (badBiz) return 'A financially strained business near fair value.';
  if (v === 'undervalued') return 'A mixed business trading below intrinsic value.';
  if (v === 'overvalued') return 'A mixed business trading above intrinsic value.';
  return 'A mixed-quality business, fairly valued.';
}
