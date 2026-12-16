// ============================================================
// StressTest.tsx — the module, now fully wired (Week 3).
//
// This is the "conductor." It owns the view state:
//   • numPaths   — how many futures to simulate (from the pills)
//   • years, viewMode, editorOpen
//
// It does NOT own `holdings`. That is the user's data and lives in
// App.tsx, above the point where this component unmounts on navigation.
//
// Whenever holdings or numPaths change, useMemo re-runs the engine
// and every child (stat cards, fan chart, risk profile) receives
// fresh real numbers. This is the reactive "cockpit": change a
// control on the left, watch everything recompute.
// ============================================================
import { useMemo, useState, useEffect } from 'react';
import { Card, StatCard } from '../components/Card';
import { IconArrowDown } from '../components/Icons';
import { TopBar } from '../components/TopBar';
import { PortfolioSummary } from '../components/PortfolioSummary';
import { PortfolioEditor } from '../components/PortfolioEditor';
import { FanChart } from '../components/FanChart';
import { CrashChart } from '../components/CrashChart';
import { CorrelationHeatmap } from '../components/CorrelationHeatmap';
import { RetirementCard } from '../components/RetirementCard';
import { EfficientFrontier } from '../components/EfficientFrontier';
import { runSimulation, modelFor, newSeed, inBasis, type Holding, type SimState } from '../lib/montecarlo';
import type { PlanLinks, RetirementPlan } from '../lib/retirement';
import { computeRiskProfile, computeFrontier } from '../lib/risk';
import { ASSET_BY_ID } from '../lib/assets';
import { CRASH_EVENTS, replayCrash } from '../lib/crashes';
import { fmtMoney, fmtPctSigned, fmtPct } from '../lib/format';
import { BASIS_LABEL, DEFAULT_ASSUMPTIONS, DISTRIBUTION_NOTE, REBALANCING_LABEL, type Assumptions, type Rebalancing, type ValueBasis } from '../lib/settings';
import { Explain } from '../components/learn/Explain';
import { CONCEPTS } from '../lib/learn/concepts';
import { explainPercentile5 } from '../lib/learn/explain';
import {
  explainAllocation, explainCorrelation, explainDrawdown, explainFrontier, explainGrowth, explainInflation,
  explainMedian, explainMonteCarlo, explainProbLoss, explainRebalancing, explainStress, explainVolatility,
} from '../lib/learn/portfolio';
import { correlationMatrix } from '../lib/assets';
import './StressTest.css';


// `holdings` lives in App, not here. This component unmounts whenever the
// user navigates to another module, so state held locally would be lost.
// See the note at the top of App.tsx.
type Props = {
  holdings: Holding[];
  onHoldings: (next: Holding[]) => void;
  onResetHoldings: () => void;
  // The engine assumptions from Settings. Threaded, never read from a
  // global, so these functions stay pure and testable.
  assumptions?: Assumptions;
  onAssumptions?: (next: Assumptions) => void;
  /** Seed, horizon and path count, kept in App state. */
  sim: SimState;
  onSim: (next: SimState) => void;
  /** The retirement plan shared with the Ledger. */
  plan: RetirementPlan;
  onPlan: (next: RetirementPlan) => void;
  planLinks: PlanLinks;
};

/** A change with a true minus sign, matching the assumption list. */
function fmtSignedChange(x: number): string {
  if (Math.abs(x) < 5e-5) return '0.0%';
  return (x > 0 ? '+' : '−') + fmtPct(Math.abs(x));
}

export function StressTest({ holdings, onHoldings, onResetHoldings, assumptions = DEFAULT_ASSUMPTIONS, onAssumptions, sim, onSim, plan, onPlan, planLinks }: Props) {
  const numPaths = sim.numPaths ?? assumptions.defaultNumPaths;
  const setNumPaths = (n: number) => onSim({ ...sim, numPaths: n });
  const years = sim.years;
  const setYears = (y: number) => onSim({ ...sim, years: y });
  const seed = sim.seed;
  const [editorOpen, setEditorOpen] = useState(false);
  const rebalancing: Rebalancing = assumptions.rebalancing ?? 'annual';
  const setRebalancing = (r: Rebalancing) => onAssumptions?.({ ...assumptions, rebalancing: r });
  // Which chart to show in the center: the forward forecast, or a
  // specific historical crash replay (by event id).
  const [viewMode, setViewMode] = useState<'forecast' | string>('forecast');

  // Re-run only when an input of the simulation changes. Seeded: the same
  // inputs and seed always give the same numbers, and "New sample" is the
  // only thing that changes the seed.
  const nominal = useMemo(
    () => runSimulation({ holdings, years, numPaths, assumptions, seed }),
    [holdings, years, numPaths, assumptions, seed]
  );
  // Display basis: a conversion of the same simulation, never a re-run.
  const basis: ValueBasis = sim.basis ?? 'nominal';
  const result = useMemo(() => inBasis(nominal, basis), [nominal, basis]);
  const inflation = assumptions.inflation ?? 0;
  const corrInfo = useMemo(() => modelFor(holdings, assumptions), [holdings, assumptions]);
  // Largest drift from target among held assets (buy-and-hold only).
  const drift = useMemo(() => {
    if (result.state !== 'available' || rebalancing !== 'buyhold') return null;
    let best: { id: string; from: number; to: number } | null = null;
    corrInfo.ids.forEach((id, i) => {
      const from = result.targetWeights[i], to = result.medianFinalWeights[i];
      if (!best || Math.abs(to - from) > Math.abs(best.to - best.from)) best = { id, from, to };
    });
    return best as { id: string; from: number; to: number } | null;
  }, [result, rebalancing, corrInfo]);

  // Risk stats (volatility, max drawdown, Sharpe) from the same portfolio.
  const risk = useMemo(() => computeRiskProfile(holdings, assumptions), [holdings, assumptions]);

  // Illustrative stress scenarios: deterministic, so they depend only on
  // the holdings and the rebalancing convention.
  const crashResults = useMemo(
    () => CRASH_EVENTS.map((e) => replayCrash(holdings, e, rebalancing)),
    [holdings, rebalancing]
  );
  const activeCrash = crashResults.find((c) => c.event.id === viewMode) ?? null;

  // Efficient frontier: cloud of random mixes + the current portfolio.
  const frontier = useMemo(() => computeFrontier(holdings, 800, assumptions), [holdings, assumptions]);

  // Brief "just recomputed" pulse on the hero number. We bump a key
  // whenever the median changes; the animation replays via that key.
  const [pulseKey, setPulseKey] = useState(0);
  useEffect(() => { setPulseKey((k) => k + 1); }, [result.median]);

  // For the optional explanations: the same simulation in today's dollars,
  // and the correlations the simulation uses.
  const realResult = useMemo(() => inBasis(nominal, 'real'), [nominal]);
  const corrMatrix = useMemo(() => correlationMatrix(corrInfo.ids), [corrInfo]);
  const overridden = corrInfo.ids.filter((id) => assumptions.assetOverrides?.[id]);

  const gained = result.median >= result.startValue;
  const ok = result.state === 'available';

  return (
    <div className="module">
      <TopBar
        title="Portfolio Stress Test"
        subtitle="Simulate thousands of possible futures and try illustrative stress scenarios"
        numPaths={numPaths}
        onNumPaths={setNumPaths}
        onReset={onResetHoldings}
        resetLabel="Reset portfolio"
      />

      <div className="cockpit">
        {/* Read-only summary that opens the editor modal */}
        <aside className="area-portfolio">
          <PortfolioSummary holdings={holdings} onOpen={() => setEditorOpen(true)}
            extra={<Explain trigger="Why the mix matters" concept={CONCEPTS.allocation} context={explainAllocation(holdings)} />} />
        </aside>

        {/* Hero + the three stat cards beneath it */}
        <section className="area-hero">
          <Card glow delay={1} className="hero">
            <div className="hero-top">
              <div className="hero-label">MEDIAN PROJECTED VALUE · {years} {years === 1 ? 'YEAR' : 'YEARS'} · {REBALANCING_LABEL[rebalancing].toUpperCase()}</div>
              <div className="hero-yearpick">
                <span className="hero-yearval tabular">{years}y</span>
                <input
                  className="hero-slider"
                  type="range"
                  min={1}
                  max={30}
                  step={1}
                  value={years}
                  onChange={(e) => setYears(Number(e.target.value))}
                  style={{ ['--fill' as string]: `${((years - 1) / 29) * 100}%` }}
                  aria-label="Projection horizon in years"
                />
              </div>
            </div>
            <div key={pulseKey} className="hero-value tabular is-fresh">{fmtMoney(result.median)}</div>
            <div className="hero-sub">
              {result.startValue > 0 ? (
                <span className={`delta ${gained ? 'delta--up' : 'delta--down'}`}>
                  {gained ? '\u25B2' : '\u25BC'} {fmtPctSigned(result.totalReturnPct)}
                </span>
              ) : null}
              {ok ? (
                <span className="hero-hint tabular" title="The average is pulled above the median by the best paths.">
                  median {fmtPctSigned(result.cagrMedian)} a year{basis === 'real' ? ' after inflation' : ''} · average {fmtMoney(result.meanFinal)}
                </span>
              ) : (
                <span className="delta delta--neutral">—</span>
              )}
              <span className="hero-hint">
                {ok
                  ? `across ${numPaths.toLocaleString()} simulated futures · sample #${seed} `
                  : result.state === 'invalid' ? `not simulated: ${result.reason}` : 'add assets to run a simulation'}
                {ok && inflation !== 0 && (
                  <span className="hero-basis" role="group" aria-label="Value basis">
                    {(Object.keys(BASIS_LABEL) as ValueBasis[]).map((b) => (
                      <button key={b} className={`hero-resample ${basis === b ? 'is-active' : ''}`} aria-pressed={basis === b}
                        onClick={() => onSim({ ...sim, basis: b })}
                        title={b === 'real' ? `Divides each year's values by (1 + ${fmtPct(inflation, 1)})^years. The simulation is unchanged.` : 'Future dollars, before inflation.'}>
                        {BASIS_LABEL[b]}
                      </button>
                    ))}
                  </span>
                )}
                {ok && (
                  <button className="hero-resample" onClick={() => onSim({ ...sim, seed: newSeed() })}
                    title="Draw a different set of random futures. The same sample number always gives the same results.">
                    New sample
                  </button>
                )}
              </span>
            </div>
            <div className="lx-row">
              <Explain trigger="Why the median?" concept={CONCEPTS.medianValue} context={explainMedian(result, basis)} />
              <Explain trigger="Average vs compound growth" concept={CONCEPTS.growth}
                context={explainGrowth(nominal, risk, basis === 'real' && inflation !== 0 ? result.cagrMedian : null)} />
              <Explain trigger="Inflation" concept={CONCEPTS.inflation} context={explainInflation(nominal, realResult)} />
            </div>
          </Card>

          <div className="stat-row">
            <StatCard label="5th percentile" value={fmtMoney(result.p5)}
              delta={result.startValue > 0 ? Math.round(((result.p5 - result.startValue) / result.startValue) * 100) : undefined}
              hint="1 in 20 paths ended below" delay={2}
              extra={<Explain trigger="Reading percentiles" concept={CONCEPTS.percentile5} context={explainPercentile5(result, inflation !== 0 ? basis : 'nominal')} />} />
            <StatCard label="95th percentile" value={fmtMoney(result.p95)}
              delta={result.startValue > 0 ? Math.round(((result.p95 - result.startValue) / result.startValue) * 100) : undefined}
              hint="1 in 20 paths ended above" delay={3} />
            <StatCard label="Chance of a nominal loss" value={fmtPct(result.probLoss)}
              hint={inflation !== 0 && ok
                ? `paths ending below today's value. Losing purchasing power (${fmtPct(inflation, 1)} inflation): ${fmtPct(result.probRealLoss)}. Before fees and taxes`
                : "paths ending below today's value, before inflation, fees and taxes"} delay={4}
              extra={<Explain trigger="What counts as a loss?" concept={CONCEPTS.probLoss} context={explainProbLoss(nominal)} />} />
          </div>
        </section>

        {/* Forward forecast, or the selected crash replay */}
        <section className="area-fan">
          <Card delay={5} className="chart-card">
            {viewMode === 'forecast' || !activeCrash ? (
              <>
                <div className="section-head">
                  <h2 className="section-title">Fan of Possible Futures</h2>
                  <span className="section-note">hover to inspect any year</span>
                </div>
                <FanChart result={result} />
                <p className="fan-method" title={DISTRIBUTION_NOTE}>
                  Percentiles taken year by year: no single path follows a band; faint lines are real paths.
                  Model ranges, not guarantees. Normal markets only: see the stress scenarios for extremes.
                </p>
                <Explain trigger="How the simulation works" concept={CONCEPTS.monteCarlo}
                  context={explainMonteCarlo(nominal, { overridden, repaired: corrInfo.repaired })} />
              </>
            ) : (
              <>
                <div className="section-head">
                  <div>
                    <h2 className="section-title">{activeCrash.event.name} (illustrative)</h2>
                    <span className="crash-period">{activeCrash.event.months}-month shock modelled on {activeCrash.event.modelledOn}</span>
                  </div>
                  <button className="crash-back" onClick={() => setViewMode('forecast')}>
                    ‹ Back to forecast
                  </button>
                </div>
                <CrashChart result={activeCrash} />
                <p className="crash-blurb">
                  {activeCrash.event.blurb} Assumed changes for your holdings:{' '}
                  {activeCrash.assets.map((a) => `${ASSET_BY_ID[a.id]?.short ?? a.id} ${a.decline === 0 ? '0%' : (a.decline > 0 ? '−' : '+') + fmtPct(Math.abs(a.decline), 0)}`).join(', ')}.
                  {' '}Largest fall from a peak: {fmtPct(activeCrash.maxDrawdown)}; at the end of the shock: {fmtSignedChange(activeCrash.endValue / activeCrash.startValue - 1)}.
                </p>
                <p className="fan-method">
                  Hypothetical: round-number shocks, not market data, along a smooth monthly curve; every asset bottoms in the
                  same month; {REBALANCING_LABEL[rebalancing].toLowerCase()}. Nothing is assumed after the bottom, so no
                  recovery is shown. Settings return assumptions do not apply. Nominal dollars.
                </p>
              </>
            )}
          </Card>
        </section>

        {/* Crash replays — top right, alongside the hero */}
        <aside className="area-crash">
          <Card delay={2}>
            <h2 className="section-title" style={{ marginBottom: 'var(--stack-gap)' }}>Stress scenarios (illustrative)</h2>
            <div className="replay-list">
              {crashResults.map((c) => (
                <ReplayRow
                  key={c.event.id}
                  name={c.event.name}
                  drop={c.startValue > 0 ? (c.troughDrop > 0 ? fmtPct(c.troughDrop) : 'no fall') : '—'}
                  recovery={c.startValue > 0 ? `${c.event.months}-month shock · no recovery assumed` : '—'}
                  active={viewMode === c.event.id}
                  disabled={c.startValue === 0}
                  onClick={() => setViewMode(viewMode === c.event.id ? 'forecast' : c.event.id)}
                />
              ))}
            </div>
            <p className="replay-note">Hypothetical shocks loosely modelled on past crises, not historical data. Click one to see your portfolio's path.</p>
            <Explain trigger="What these can't tell you" concept={CONCEPTS.stress}
              context={explainStress(crashResults, activeCrash?.event.id ?? null)} />
          </Card>
        </aside>

        {/* Risk readouts — left column, level with the fan chart */}
        <aside className="area-risk">
          <Card delay={4}>
            <h2 className="section-title" style={{ marginBottom: 'var(--stack-gap)' }}>Risk Profile</h2>
            <div className="risk-mode" role="group" aria-label="Rebalancing">
              {(Object.keys(REBALANCING_LABEL) as Rebalancing[]).map((r) => (
                <button key={r} className={`pill ${rebalancing === r ? 'is-active' : ''}`} aria-pressed={rebalancing === r}
                  onClick={() => setRebalancing(r)} disabled={!onAssumptions}>{REBALANCING_LABEL[r]}</button>
              ))}
            </div>
            <div className="risk-list">
              <RiskRow label="Volatility (1 year)"   value={fmtPct(risk.volatility)}   level={risk.volatilityLevel} />
              <RiskRow label="Median year-end drawdown (nominal)" value={fmtPct(result.medianMaxDrawdown)} level={Math.min(1, result.medianMaxDrawdown / 0.5)} />
              <RiskRow label="Sharpe ratio (expected)" value={risk.volatility > 0 ? risk.sharpe.toFixed(2) : 'n/a'}    level={risk.sharpeLevel} />
            </div>
            <p className="risk-note" title={`Drawdown: each path's largest fall from a peak (the start counts) to a later year-end; median across paths, 95th percentile ${fmtPct(result.p95MaxDrawdown)}.`}>
              One year at your starting weights
              {drift && ASSET_BY_ID[drift.id] ? ` (median drift: ${ASSET_BY_ID[drift.id].short} ${fmtPct(drift.from, 0)} → ${fmtPct(drift.to, 0)})` : ''}.
              {' '}Drawdown between year-ends; falls within a year are not simulated and would be deeper.
            </p>
            <div className="lx-row">
              <Explain trigger="Volatility" concept={CONCEPTS.volatility} context={explainVolatility(holdings, risk)} />
              <Explain trigger="Drawdown" concept={CONCEPTS.drawdown} context={explainDrawdown(nominal)} />
              <Explain trigger="Rebalancing" concept={CONCEPTS.rebalancing} context={explainRebalancing(nominal, corrInfo.ids, rebalancing)} />
            </div>
          </Card>

        </aside>

        {/* Retirement — bottom left, extended to meet the frontier's bottom */}
        <aside className="area-money">
          <RetirementCard holdings={holdings} assumptions={assumptions} plan={plan} onPlan={onPlan}
            links={planLinks} sample={{ seed, numPaths }} />
        </aside>

        {/* Narrow slot, middle right. The frontier goes here: it is a fixed
            scatter of the same cloud whatever the portfolio holds, so it
            reads fine at 360px and never grows. */}
        <section className="area-sidechart">
          <Card delay={6}>
            <div className="section-head">
              <h2 className="section-title">Risk vs. Return Frontier</h2>
              <span className="section-note">sampled, approximate</span>
            </div>
            <EfficientFrontier cloud={frontier.cloud} current={frontier.current} envelope={frontier.envelope} />
            <p className="risk-note" title="Each asset alone, every pair in 10% steps and random long-only mixes. The line joins the sampled mixes no other sampled mix beats on both risk and return; an optimiser could find slightly better ones.">
              Best of {frontier.sampleCount.toLocaleString()} sampled long-only mixes; approximate, not optimised.
            </p>
            <Explain trigger="Reading the trade-off" concept={CONCEPTS.frontier} context={explainFrontier(frontier)} />
          </Card>
        </section>

        {/* Wide bottom slot. The correlation matrix goes here because it is
            the one chart whose size scales with the portfolio — it draws an
            N x N grid, one row and column per holding, so it needs the width. */}
        <section className="area-widechart">
          <Card delay={7}>
            <div className="section-head">
              <h2 className="section-title">How Your Assets Move Together</h2>
              <span className="section-note">correlation · hover a cell</span>
            </div>
            <CorrelationHeatmap holdings={holdings} />
            <p className="risk-note">
              Correlations of annual log returns.{' '}
              {corrInfo.repaired
                ? `The table's values for this mix were not mutually consistent, so they were adjusted to the nearest valid set (largest change ${corrInfo.maxCorrelationChange.toFixed(2)}); the grid shows what is used.`
                : 'The table\'s values are used as they are.'}
            </p>
            <Explain trigger="Why correlation matters" concept={CONCEPTS.correlation}
              context={explainCorrelation(corrInfo.ids, corrMatrix, corrInfo.repaired)} />
          </Card>
        </section>
      </div>

      {/* The editor modal — only rendered when open. Save commits the
          draft to holdings (triggering a re-simulation); close discards. */}
      {editorOpen && (
        <PortfolioEditor
          holdings={holdings}
          onSave={(next) => { onHoldings(next); setEditorOpen(false); }}
          onClose={() => setEditorOpen(false)}
        />
      )}
    </div>
  );
}

function ReplayRow({ name, drop, recovery, active, disabled, onClick }:
  { name: string; drop: string; recovery: string; active: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button className={`replay-row ${active ? 'is-active' : ''}`} onClick={onClick} disabled={disabled}>
      <div>
        <div className="replay-event">{name}</div>
        <div className="replay-recovery">{recovery === '—' ? 'add assets to try it' : recovery}</div>
      </div>
      {/* Colour is never the only signal: the arrow carries the meaning
          for anyone who cannot separate the hues. The stat cards already
          did this; these chips did not. */}
      <span className={`delta ${drop === '—' || drop === 'no fall' ? 'delta--neutral' : 'delta--down'} tabular`}>
        {drop !== '—' && drop !== 'no fall' && <IconArrowDown size={13} />}
        <span>{drop}</span>
      </span>
    </button>
  );
}

function RiskRow({ label, value, level }: { label: string; value: string; level: number }) {
  return (
    <div className="risk-row">
      <div className="risk-top">
        <span className="risk-label">{label}</span>
        <span className="risk-value tabular">{value}</span>
      </div>
      <div className="risk-track">
        <div className="risk-fill" style={{ width: `${Math.min(100, level * 100)}%` }} />
      </div>
    </div>
  );
}
