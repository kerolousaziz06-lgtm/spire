// ============================================================
// learn/portfolio.ts — contextual explanations for the Portfolio Stress
// Test (Phase 4B).
//
// Same rules as explain.ts: deterministic text from outputs the engines
// already produced (simulation, risk profile, frontier, scenarios,
// retirement). Nothing here simulates or re-values anything; the only
// arithmetic re-expresses outputs (a share of paths as a count, a
// comparison of two outputs). No mix, strategy or choice is recommended.
// ============================================================
import { ASSET_BY_ID, type Holding } from '../assets';
import type { CrashResult } from '../crashes';
import { fmtMoney, fmtPct } from '../format';
import type { SimulationResult } from '../montecarlo';
import type { RetirementResult } from '../retirement';
import type { Frontier, RiskProfile } from '../risk';
import { REBALANCING_LABEL, type Rebalancing, type ValueBasis } from '../settings';
import { STATE_LABEL } from '../analysis';
import type { ContextualExplanation, ExplanationKind, ExplanationPart } from './types';

const part = (kind: ExplanationKind, text: string): ExplanationPart => ({ kind, text });
const explained = (...parts: ExplanationPart[]): ContextualExplanation => ({ status: 'explained', parts });
const withheld = (text: string): ContextualExplanation => ({ status: 'withheld', parts: [part('state', text)] });
const count = (n: number) => n.toLocaleString('en-US');
const yrs = (n: number) => `${n} ${n === 1 ? 'year' : 'years'}`;
const name = (id: string) => ASSET_BY_ID[id]?.name ?? id;
const held = (holdings: Holding[]) => holdings.filter((h) => h.dollars > 0 && ASSET_BY_ID[h.assetId]);
const EMPTY = 'Nothing is invested yet: add assets to the portfolio.';

function noResult(r: SimulationResult): ContextualExplanation | null {
  if (r.state === 'available') return null;
  return withheld(r.state === 'empty' ? 'No simulation has run yet: add assets to the portfolio.'
    : `${STATE_LABEL.nd}: the simulation did not run (${r.reason ?? 'invalid assumptions'}).`);
}

export function explainAllocation(holdings: Holding[]): ContextualExplanation {
  const h = held(holdings);
  if (h.length === 0) return withheld(EMPTY);
  const total = h.reduce((s, x) => s + x.dollars, 0);
  const top = h.reduce((a, b) => (b.dollars > a.dollars ? b : a));
  if (h.length === 1) {
    return explained(
      part('result', `Everything is in one asset, ${name(top.assetId)}.`),
      part('interpretation', 'With one holding, its swings can pass straight through to the portfolio: there is nothing to offset them.'));
  }
  const share = top.dollars / total;
  return explained(
    part('result', `${h.length} holdings; the largest is ${name(top.assetId)} at ${fmtPct(share, 0)} of the total.`),
    part('interpretation', share > 0.5
      ? 'More than half sits in one asset, so the results may depend heavily on how that asset does.'
      : 'No single asset is more than half. How much this diversifies can depend on whether the holdings move together.'));
}

/** `r` is the NOMINAL simulation; `realCagr` only when today's dollars are shown. */
export function explainGrowth(r: SimulationResult, risk: RiskProfile, realCagr: number | null): ContextualExplanation {
  const st = noResult(r); if (st) return st;
  const parts = [
    part('result', `Expected return for one year at the starting weights: ${fmtPct(risk.expReturn)}. Median compound growth over ${yrs(r.years)}: ${fmtPct(r.cagrMedian)} a year (nominal).`),
  ];
  if (risk.volatility === 0) {
    parts.push(part('attribution', 'This mix has no volatility in the model, so there is no drag from swings.'));
  } else if (r.cagrMedian < risk.expReturn) {
    parts.push(part('interpretation', `The middle path grew more slowly than the one-year average, which can reflect volatility (${fmtPct(risk.volatility)}): gains and losses compound unevenly.`));
  } else {
    parts.push(part('assumption', 'Here median growth is not below the starting-weight expected return. Without yearly rebalancing, weights can drift toward faster-growing assets.'));
  }
  if (realCagr !== null) parts.push(part('result', `After the assumed inflation, median growth is ${fmtPct(realCagr)} a year.`));
  return explained(...parts);
}

/** `r` is the result in the basis on screen. */
export function explainMedian(r: SimulationResult, basis: ValueBasis): ContextualExplanation {
  const st = noResult(r); if (st) return st;
  const unit = basis === 'real' ? ' in today’s dollars' : '';
  const parts = [part('result', `Half of the ${count(r.numPaths)} paths ended below ${fmtMoney(r.median)}${unit} after ${yrs(r.years)}, and half above. The average ending value was ${fmtMoney(r.meanFinal)}.`)];
  if (r.meanFinal - r.median > 1) {
    parts.push(part('interpretation', 'An average above the median can indicate that a smaller number of very strong paths pull it up.'));
  }
  parts.push(part('assumption', 'A model outcome, not a forecast: it moves with the assumptions and, slightly, with each new sample.'));
  return explained(...parts);
}

export function explainMonteCarlo(r: SimulationResult, o: { overridden: string[]; repaired: boolean }): ContextualExplanation {
  const st = noResult(r); if (st) return st;
  const parts = [
    part('result', `${count(r.numPaths)} paths over ${yrs(r.years)}, sample #${r.seed}, ${REBALANCING_LABEL[r.rebalancing].toLowerCase()}. The same inputs and sample number give the same results.`),
    part('assumption', o.overridden.length > 0
      ? `Settings overrides are in force for ${o.overridden.map(name).join(', ')}.`
      : 'The built-in long-run return and volatility assumptions are in force.'),
    part('assumption', 'Normal markets only: no crashes that hit many assets at once. The stress scenarios are a separate, hypothetical check.'),
  ];
  if (o.repaired) parts.push(part('assumption', 'The assumed correlations for this mix were adjusted to be mutually consistent.'));
  return explained(...parts);
}

export function explainProbLoss(r: SimulationResult): ContextualExplanation {
  const st = noResult(r); if (st) return st;
  const n = r.numPaths;
  const lost = Math.round(r.probLoss * n);
  const parts = [part('result', lost === 0
    ? `None of the ${count(n)} paths ended below the starting value after ${yrs(r.years)}. That is a property of this sample and model, not a guarantee.`
    : `${count(lost)} of ${count(n)} paths ended below the starting value after ${yrs(r.years)}.`)];
  if (r.inflation !== 0) {
    parts.push(part('result', `${count(Math.round(r.probRealLoss * n))} of ${count(n)} ended with less purchasing power, at ${fmtPct(r.inflation)} inflation a year.`));
  }
  parts.push(part('assumption', 'A share of simulated paths, not real-world odds. Only the final year is counted, before fees and taxes.'));
  return explained(...parts);
}

export function explainVolatility(holdings: Holding[], risk: RiskProfile): ContextualExplanation {
  const h = held(holdings);
  if (h.length === 0) return withheld(EMPTY);
  if (risk.volatility === 0) return explained(part('result', 'These holdings have no volatility in the model: one year’s return does not vary.'));
  return explained(
    part('result', `One-year volatility is ${fmtPct(risk.volatility)} around an expected return of ${fmtPct(risk.expReturn)}, at the starting weights.`),
    part('assumption', h.length === 1
      ? 'With one holding, this is that asset’s own assumed volatility, expressed for simple returns.'
      : 'It reflects each asset’s volatility and the assumed correlations between them.'));
}

export function explainDrawdown(r: SimulationResult): ContextualExplanation {
  const st = noResult(r); if (st) return st;
  const parts = [part('result', `On the middle path the largest year-end fall from a peak was ${fmtPct(r.medianMaxDrawdown)}; one path in twenty fell by more than ${fmtPct(r.p95MaxDrawdown)}.`)];
  parts.push(part('assumption', r.years <= 2
    ? `Only ${r.years === 1 ? 'one year-end is' : 'two year-ends are'} observed at this horizon, so this says little.`
    : 'Measured between year-ends in nominal dollars: falls within a year are not simulated and would be deeper.'));
  return explained(...parts);
}

export function explainFrontier(f: Frontier): ContextualExplanation {
  if (!f.current) return withheld(EMPTY);
  if (f.cloud.length < 2) return withheld('Hold at least two assets to compare mixes.');
  const c = f.current;
  const better = f.cloud.filter((p) => p.ret >= c.ret - 1e-12 && p.risk < c.risk - 1e-12).length;
  return explained(
    part('result', `Your mix: ${fmtPct(c.ret)} expected return and ${fmtPct(c.risk)} volatility for one year.`),
    part('result', better === 0
      ? `None of the ${count(f.cloud.length)} sampled mixes had at least this much expected return with less risk.`
      : `${count(better)} of ${count(f.cloud.length)} sampled mixes had at least this much expected return with less risk.`),
    part('assumption', 'This holds only under the assumed returns and correlations. It is not a recommendation: goals, horizon and tolerance for loss are not in the chart.'));
}

/** `ids` and `matrix` are the assets and correlations the simulation uses. */
export function explainCorrelation(ids: string[], matrix: number[][], repaired: boolean): ContextualExplanation {
  if (ids.length < 2) return withheld('Hold at least two assets to compare how they move.');
  let lo = { i: 0, j: 1 }, hi = { i: 0, j: 1 };
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    if (matrix[i][j] < matrix[lo.i][lo.j]) lo = { i, j };
    if (matrix[i][j] > matrix[hi.i][hi.j]) hi = { i, j };
  }
  const pair = (p: { i: number; j: number }) => `${name(ids[p.i])} and ${name(ids[p.j])} (${matrix[p.i][p.j].toFixed(2)})`;
  const parts = [part('result', ids.length === 2
    ? `The one pair held is ${pair(lo)}.`
    : `The least linked pair held is ${pair(lo)}; the most linked is ${pair(hi)}.`)];
  if (matrix[lo.i][lo.j] < 0) parts.push(part('interpretation', 'A negative value means the model tends to draw one above its average when the other is below, which can dampen swings.'));
  parts.push(part('assumption', repaired
    ? 'Assumed values, adjusted here to be mutually consistent, and held constant in every simulated year.'
    : 'Assumed values, held constant in every simulated year.'));
  return explained(...parts);
}

/** `ids` are the simulated assets, in the order of the result's weights. */
export function explainRebalancing(r: SimulationResult, ids: string[], mode: Rebalancing): ContextualExplanation {
  const st = noResult(r); if (st) return st;
  if (ids.length < 2) return explained(part('result', 'With one holding there is nothing to rebalance: both choices give the same result.'));
  if (mode === 'annual') {
    return explained(
      part('result', `In force: yearly rebalancing. Each year starts again at your chosen weights.`),
      part('assumption', 'Trading costs and taxes are not modelled.'));
  }
  let k = 0;
  ids.forEach((_, i) => { if (Math.abs(r.medianFinalWeights[i] - r.targetWeights[i]) > Math.abs(r.medianFinalWeights[k] - r.targetWeights[k])) k = i; });
  return explained(
    part('result', `In force: buy and hold. The largest drift is ${name(ids[k])}: from ${fmtPct(r.targetWeights[k], 0)} at the start to a median of ${fmtPct(r.medianFinalWeights[k], 0)} after ${yrs(r.years)}.`),
    part('assumption', 'Each weight’s median is taken separately across paths, and the risk panel still describes the starting weights.'));
}

/** `nominal` and `real` are the same simulation in the two bases. */
export function explainInflation(nominal: SimulationResult, real: SimulationResult): ContextualExplanation {
  const st = noResult(nominal); if (st) return st;
  const i = nominal.inflation;
  if (i === 0) return explained(part('result', 'Inflation is set to 0%, so nominal and today’s-dollar values are the same.'));
  return explained(
    part('result', `Median after ${yrs(nominal.years)}: ${fmtMoney(nominal.median)} in future dollars, or ${fmtMoney(real.median)} in today’s dollars.`),
    part('attribution', `The second is the first divided by (1 + ${fmtPct(i)}) raised to ${nominal.years}. The simulated paths are identical.`),
    part('assumption', i < 0
      ? 'A negative rate assumes falling prices, so today’s-dollar values are the larger ones.'
      : 'One constant rate is assumed; actual inflation varies.'));
}

export function explainStress(results: CrashResult[], activeId: string | null): ContextualExplanation {
  const live = results.filter((c) => c.startValue > 0);
  if (live.length === 0) return withheld(EMPTY);
  const shown = live.find((c) => c.event.id === activeId)
    ?? live.reduce((a, b) => (b.troughDrop > a.troughDrop ? b : a));
  const lead = shown.event.id === activeId ? 'The scenario shown' : 'The deepest of these scenarios for your mix';
  return explained(
    part('result', shown.troughDrop > 0
      ? `${lead} is the ${shown.event.name}: a fall of ${fmtPct(shown.troughDrop)}, from ${fmtMoney(shown.startValue)} to ${fmtMoney(shown.troughValue)} over ${shown.event.months} ${shown.event.months === 1 ? 'month' : 'months'}.`
      : `${lead} is the ${shown.event.name}: under its assumptions this mix does not fall.`),
    part('assumption', 'Hypothetical round-number declines, not market history, with no recovery modelled and no probability attached.'));
}

export function explainRetirement(r: RetirementResult): ContextualExplanation {
  if (r.state !== 'available') return withheld(r.reason ?? 'No projection is available.');
  const { inputs: inp, numPaths: n } = r;
  if (Math.max(inp.annualSpending - inp.otherIncome, 0) === 0) {
    return explained(part('result', 'Other income covers the planned spending, so nothing is withdrawn and every path counts as a success. This share says nothing about market risk.'));
  }
  const short = n - Math.round(r.successRate * n);
  const parts = [part('result', short === 0
    ? `All ${count(n)} paths paid every withdrawal for ${yrs(inp.yearsInRetirement)}. That is a model result, not a guarantee.`
    : `${count(n - short)} of ${count(n)} paths paid every withdrawal for ${yrs(inp.yearsInRetirement)}; ${count(short)} fell short.`)];
  if (short > 0 && r.medianFirstShortfallYear !== null) {
    parts.push(part('result', `Among those, the middle first shortfall was in retirement year ${Math.round(r.medianFirstShortfallYear)}.`));
  }
  parts.push(part('interpretation', 'Order can matter once money is being withdrawn: poor years early in retirement may leave less to recover with, even if the average return is the same.'));
  parts.push(part('assumption', 'Spending is fixed in today’s dollars and does not adjust after bad years. Taxes, fees and pension rules are not modelled.'));
  return explained(...parts);
}
