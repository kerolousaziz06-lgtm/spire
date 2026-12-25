// ============================================================
// HealthTab.tsx — the "is this a good business?" view.
//
// Report-style, top-to-bottom reading flow: a headline verdict,
// then grouped ratio sections (Profitability / Liquidity /
// Leverage / Efficiency), then the DuPont breakdown as a visual
// centerpiece. Every number carries its meaning and verdict.
// ============================================================
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { CompanyInput, Metric, Health } from '../lib/analysis';
import { missingFields } from '../lib/analysis';
import { MissingData } from '../components/MissingData';
import { assessProfitability, assessLiquidity, assessLeverage, assessEfficiency, dupont, reconcile, applyReconciliation } from '../lib/analysis';
import { rateable, groupLabel, type BalanceDates, type FinancialGroup } from '../lib/financialSector';
import { ReconNotice } from '../components/ReconNotice';
import { Card } from '../components/Card';
import { MetricRow } from '../components/MetricRow';
import { Explain } from '../components/learn/Explain';
import { CONCEPTS } from '../lib/learn/concepts';
import { explainNetMargin, explainRoe, netMarginFormula } from '../lib/learn/explain';
import {
  explainCashQuality, explainGrowthPeers, explainLiquidity, explainMargins, explainSolvency, explainStatements, explainStates,
} from '../lib/learn/vantage';
import { peerContext } from '../lib/peerContext';
import { loadScreenerData } from '../lib/screenerData';
import type { ScreenerRow } from '../lib/screener';
import './HealthTab.css';

// Roll a group of metrics into one overall health for the headline.
function overall(all: Metric[]): Health {
  const score = all.reduce((s, m) => s + (m.health === 'good' ? 1 : m.health === 'ok' ? 0 : -1), 0);
  if (score > all.length * 0.3) return 'good';
  if (score < -all.length * 0.2) return 'bad';
  return 'ok';
}

const HEALTH_WORD: Record<Health, string> = { good: 'Financially healthy', ok: 'Mixed health', bad: 'Financially strained' };

export function HealthTab({ input, group = null, ticker = null, balanceDates, rateExperiment = null }: {
  input: CompanyInput; group?: FinancialGroup | null; ticker?: string | null;
  /** The filed dates of the balance sheet figures, while they are unedited. */
  balanceDates?: BalanceDates;
  /** Phase 6B: the optional interest rate experiment, shown closed inside the Leverage card. */
  rateExperiment?: ReactNode;
}) {
  const ctx = useMemo(() => ({ group }), [group]);
  const issues = useMemo(() => reconcile(input, { balanceDates }), [input, balanceDates]);
  const prof = useMemo(() => applyReconciliation(assessProfitability(input, ctx), issues), [input, issues, ctx]);
  const liq = useMemo(() => applyReconciliation(assessLiquidity(input, ctx), issues), [input, issues, ctx]);
  const lev = useMemo(() => applyReconciliation(assessLeverage(input, ctx), issues), [input, issues, ctx]);
  const eff = useMemo(() => applyReconciliation(assessEfficiency(input, ctx), issues), [input, issues, ctx]);
  const dp = useMemo(() => dupont(input), [input]);

  // Optional explanations (Phase 4A pilot): built from the metrics and the
  // DuPont parts above, never recomputed.
  const learn = useMemo(() => {
    const out: Record<string, ReactNode> = {};
    const nm = prof.find((m) => m.key === 'netMargin');
    const roe = prof.find((m) => m.key === 'roe');
    const roa = prof.find((m) => m.key === 'roa');
    if (nm) out.netMargin = <Explain concept={CONCEPTS.netMargin} context={explainNetMargin(nm, input)} formula={netMarginFormula(nm, input)} />;
    if (roe && roa) out.roe = <Explain concept={CONCEPTS.roe} context={explainRoe(roe, roa, dp)} />;
    return out;
  }, [prof, input, dp]);

  // Published history and sector peers, for a filled ticker only.
  const [universe, setUniverse] = useState<ScreenerRow[]>([]);
  useEffect(() => {
    let live = true;
    if (ticker) loadScreenerData().then((d) => { if (live && d) setUniverse(d.rows); });
    return () => { live = false; };
  }, [ticker]);
  const netMargin = prof.find((m) => m.key === 'netMargin')?.value ?? null;
  const peers = useMemo(() => peerContext(universe, ticker, netMargin), [universe, ticker, netMargin]);

  const all = [...prof, ...liq, ...lev, ...eff];
  // Shown under either headline: the three questions that span the tab.
  const overview = (
    <div className="lx-row">
      <Explain trigger="Six different questions" concept={CONCEPTS.lenses} />
      <Explain trigger="How the statements connect" concept={CONCEPTS.statements} context={explainStatements(input, issues)} />
      <Explain trigger="When there’s no number" concept={CONCEPTS.valueStates} context={explainStates(all)} />
    </div>
  );
  const rated = all.filter((m) => m.health !== null);
  const goodCount = rated.filter((m) => m.health === 'good').length;

  // The headline is a judgement on the whole company, so it needs figures
  // that at least fit together. Any failed check, or too
  // little data to be meaningful, and it is withheld entirely.
  const hasError = issues.some((i) => i.severity === 'error');
  const tooThin = rated.length < 4;
  // Banks and insurers: the standard ratios that remain are not rated
  // (CALCULATION_SPEC §3.6), and no verdict is invented from industrial
  // thresholds.
  const financial = !rateable(group);
  const verdict = overall(rated);

  return (
    <div className="health">
      {issues.length > 0 && <ReconNotice issues={issues} />}

      {/* Headline verdict — withheld when a check on the inputs fails */}
      {hasError || tooThin || financial ? (
        <Card delay={0} className="health-headline">
          <div className="health-badge health-badge--withheld">Verdict withheld</div>
          <p className="health-headline-sub">
            {financial && group
              ? `This company is ${groupLabel(group)}. Standard industrial ratios do not describe its financial health, and Spire has no bank- or insurer-specific measures yet, so no overall verdict is given. The ratios that still apply are shown below without a rating.`
              : hasError
              ? 'A check on these figures does not reconcile (see above), so an overall judgement could mislead. Individual ratios still compute where they can; the ones that use the figures in question are marked unrated.'
              : `Only ${rated.length} ${rated.length === 1 ? 'ratio' : 'ratios'} can be computed so far. Enter more of the statement figures for an overall read.`}
          </p>
          {overview}
        </Card>
      ) : (
        <Card glow delay={0} className="health-headline">
          <div className={`health-badge health-badge--${verdict}`}>{HEALTH_WORD[verdict]}</div>
          <p className="health-headline-sub">
            {goodCount} of {rated.length} rated metrics are strong against general rules of thumb — not against this company's industry or its own history. Profitability and returns describe business quality; liquidity and leverage describe financial health; neither says whether the shares are cheap (see Valuation).
          </p>
          {overview}
        </Card>
      )}

      <Section title="Profitability" note="What sales, assets and capital earned" metrics={prof} delay={1} learn={learn} extra={
        <div className="lx-row">
          <Explain trigger="Margins and returns" concept={CONCEPTS.marginsReturns} context={explainMargins(prof, group)} />
          <Explain trigger="Growth and peers" concept={CONCEPTS.growthPeers} context={explainGrowthPeers(prof, group, peers)} />
        </div>} />
      <Section title="Liquidity" note="Can it cover its short-term bills?" metrics={liq} delay={2}
        extra={<Explain trigger="Paying near-term bills" concept={CONCEPTS.liquidity} context={explainLiquidity(liq, group)} />} />
      <Section title="Leverage" note="How much debt, and does income cover the interest?" metrics={lev} delay={3}
        extra={<>
          <Explain trigger="Debt and solvency" concept={CONCEPTS.solvency} context={explainSolvency(lev, group)} />
          {rateExperiment}
        </>} />
      <Section title="Efficiency & Cash Quality" note="Sales per dollar of assets, and how profit compares with cash" metrics={eff} delay={4}
        extra={<Explain trigger="Is profit backed by cash?" concept={CONCEPTS.cashQuality} context={explainCashQuality(eff, input, group)} />} />

      {/* DuPont centerpiece */}
      <Card delay={5} className="dupont-card">
        <div className="section-head">
          <h2 className="section-title">DuPont Breakdown — how the ROE is built</h2>
        </div>
        <p className="dupont-intro">
          The same return on equity can be built in different ways. DuPont splits it into three ratios that multiply together: profit per sale, sales per dollar of assets, and assets per dollar of equity.
        </p>

        {dp === null ? (
          <MissingData
            what="the DuPont breakdown"
            fields={missingFields(input, ['netIncome', 'revenue', 'totalAssets', 'shareholdersEquity'])}
          />
        ) : (
          <>

          <div className="dupont-flow">
            <DuPontFactor label="Net margin" value={(dp.netMargin * 100).toFixed(1) + '%'} sub="profit per sales dollar" />
            <span className="dupont-op">{"\u00D7"}</span>
            <DuPontFactor label="Asset turnover" value={dp.assetTurnover.toFixed(2) + '\u00D7'} sub="sales per asset dollar" />
            <span className="dupont-op">{"\u00D7"}</span>
            <DuPontFactor label="Equity multiplier" value={dp.equityMultiplier === null ? 'n/m' : dp.equityMultiplier.toFixed(2) + '\u00D7'} sub="assets per equity dollar" />
            <span className="dupont-op">=</span>
            <DuPontFactor label="ROE" value={dp.roe === null ? 'n/m' : (dp.roe * 100).toFixed(1) + '%'} sub="return on equity" highlight />
          </div>

          {/* One neutral style: the text is arithmetic, not a grade. */}
          <div className="dupont-driver">
            {dp.driver}
          </div>
          </>
        )}
      </Card>
    </div>
  );
}

function Section({ title, note, metrics, delay, learn = {}, extra }:
  { title: string; note: string; metrics: Metric[]; delay: number; learn?: Record<string, ReactNode>; extra?: ReactNode }) {
  return (
    <Card delay={delay} className="health-section">
      <div className="section-head">
        <h2 className="section-title">{title}</h2>
        <span className="section-note">{note}</span>
      </div>
      <div className="health-metrics">
        {metrics.map((m) => <MetricRow key={m.key} metric={m} learn={learn[m.key]} />)}
      </div>
      {extra}
    </Card>
  );
}

function DuPontFactor({ label, value, sub, highlight }:
  { label: string; value: string; sub: string; highlight?: boolean }) {
  return (
    <div className={`dupont-factor ${highlight ? 'is-highlight' : ''}`}>
      <div className="dupont-factor-value tabular">{value}</div>
      <div className="dupont-factor-label">{label}</div>
      <div className="dupont-factor-sub">{sub}</div>
    </div>
  );
}
