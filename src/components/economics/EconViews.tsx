// ============================================================
// EconViews.tsx — the visual and the figures of each Phase 6A experiment.
// Every number comes from the pure engine (src/lib/economics); these
// components only lay it out. Each view: one chart, a few key figures,
// and a short reading generated from the figures.
// ============================================================
import type { ReactNode } from 'react';
import {
  MARKET_MAX_PRICE, curvePoints, quantityDemanded, quantitySupplied, fmtBp, fmtPercent, fmtPercentSigned, fmtPoints, fmtQuantity, fmtQuantitySigned, fmtUsd,
  fmtUsdMillions, fmtUsdMillionsSigned, fmtUsdSigned, readInflation, readMarket, readPricing, readRates,
  type InflationResult, type MarketResult, type Measure, type PricingResult, type RatesResult, type Reading,
} from '../../lib/economics';
import { EconChart, niceAxis, type Arrow, type Series } from './EconChart';

export type Figure = { label: string; value: string; note?: string; id: string };

export function Figures({ items, caption }: { items: Figure[]; caption: string }) {
  return (
    <dl className="ec-figures" aria-label={caption}>
      {items.map((f) => (
        <div key={f.id} className="ec-figure" data-figure={f.id}>
          <dt>{f.label}</dt>
          <dd className="tabular">{f.value}</dd>
          {f.note && <dd className="ec-figure-note">{f.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function ReadingBlock({ r }: { r: Reading }) {
  return (
    <div className="ec-reading" aria-live="polite">
      <p className="ec-headline">{r.headline}</p>
      {r.lines.map((l, i) => <p key={i} className="ec-line">{l}</p>)}
    </div>
  );
}

const measure = (m: Measure, f: (x: number) => string) => (m.state === 'available' ? f(m.value) : 'Not defined');

// ---- interest rates ----------------------------------------------------------------------------

export function ratesView(r: RatesResult): { visual: ReactNode; figures: Figure[]; reading: Reading } {
  const e = r.effect;
  const ys = r.curve.map((p) => p.interest / 1e6).concat([e.interestBefore / 1e6, 0]);
  const yAxis = niceAxis(Math.min(...ys), Math.max(...ys));
  const total = r.profile.totalDebt;
  const visual = (
    <>
      <EconChart id="ec-chart-rates"
        ariaLabel={`Annual interest expense against the change in the benchmark rate. At ${fmtBp(r.shock.shockBp)} interest is ${fmtUsdMillions(e.interestAfter)}, against ${fmtUsdMillions(e.interestBefore)} before the change.`}
        x={{ min: -500, max: 500, ticks: [-500, -250, 0, 250, 500], label: 'Change in the benchmark rate (basis points)', fmt: (v) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0') }}
        y={{ ...yAxis, label: 'Interest expense ($ million a year)', fmt: (v) => `$${v.toLocaleString('en-US')}M` }}
        series={[{ id: 'interest', label: 'Interest expense after the change', points: r.curve.map((p) => [p.bp, p.interest / 1e6]), tone: 'accent' }]}
        guides={[{ axis: 'y', at: e.interestBefore / 1e6, label: 'Before the change', tone: 'muted', id: 'before' }, { axis: 'x', at: 0, tone: 'muted', id: 'zero' }]}
        markers={[{ x: r.shock.shockBp, y: e.interestAfter / 1e6, tone: 'accent', label: fmtUsdMillions(e.interestAfter), id: 'shock' }]} />
      <div className="ec-exposure" role="img" aria-label={`Debt: ${fmtUsdMillions(e.fixedDebt)} at a fixed rate and ${fmtUsdMillions(e.floatingDebt)} at a floating rate.`}>
        <div className="ec-exposure-bar">
          <span className="ec-exposure-fixed" style={{ width: total > 0 ? `${(e.fixedDebt / total) * 100}%` : '0%' }} />
          <span className="ec-exposure-floating" style={{ width: total > 0 ? `${(e.floatingDebt / total) * 100}%` : '0%' }} />
        </div>
        <div className="ec-exposure-legend" aria-hidden="true">
          <span><i className="ec-dot is-muted" />Fixed rate {fmtUsdMillions(e.fixedDebt)}: keeps its rate this year</span>
          <span><i className="ec-dot is-accent" />Floating rate {fmtUsdMillions(e.floatingDebt)}: resets with the benchmark</span>
        </div>
      </div>
    </>
  );
  const figures: Figure[] = [
    { id: 'before', label: 'Interest expense before', value: fmtUsdMillions(e.interestBefore) },
    { id: 'change', label: 'Change in annual interest', value: fmtUsdMillionsSigned(e.interestChange), note: `${fmtUsd(e.perBasisPoint)} per basis point` },
    { id: 'after', label: 'Interest expense after', value: fmtUsdMillions(e.interestAfter) },
    { id: 'floatingRate', label: 'Floating borrowing rate', value: `${fmtPercent(e.floatingRateBefore)} → ${fmtPercent(e.floatingRateAfter)}`, note: `benchmark ${fmtPercent(e.benchmarkBefore)} → ${fmtPercent(e.benchmarkAfter)}` },
    { id: 'average', label: 'Average borrowing cost', value: `${measure(e.averageRateBefore, (x) => fmtPercent(x))} → ${measure(e.averageRateAfter, (x) => fmtPercent(x))}`,
      note: e.averageRateAfter.state === 'nd' ? e.averageRateAfter.reason : `change ${fmtPoints((e.averageRateAfter.value ?? 0) - (e.averageRateBefore.value ?? 0))}` },
  ];
  return { visual, figures, reading: readRates(r) };
}

// ---- inflation ---------------------------------------------------------------------------------

export function inflationView(r: InflationResult): { visual: ReactNode; figures: Figure[]; reading: Reading } {
  const n = r.inputs.years;
  const all = r.path.flatMap((p) => [p.nominal, p.real, p.cashReal, p.cashNominal]).concat(0);
  const yAxis = niceAxis(Math.min(...all), Math.max(...all));
  const xMax = Math.max(n, 1);
  const xStep = xMax <= 10 ? 1 : xMax <= 20 ? 5 : 10;
  const xTicks = Array.from({ length: Math.floor(xMax / xStep) + 1 }, (_, i) => i * xStep);
  const pts = (k: 'nominal' | 'real' | 'cashNominal' | 'cashReal'): [number, number][] => r.path.map((p) => [p.year, p[k]]);
  const series: Series[] = [
    { id: 'nominal', label: 'Savings, nominal dollars', points: pts('nominal'), tone: 'accent' },
    { id: 'real', label: 'Savings, today’s purchasing power', points: pts('real'), tone: 'gain' },
    { id: 'cashNominal', label: 'Cash earning nothing, nominal', points: pts('cashNominal'), tone: 'muted', dash: 'dotted' },
    { id: 'cashReal', label: 'Cash earning nothing, today’s purchasing power', points: pts('cashReal'), tone: 'warn', dash: 'dashed' },
  ];
  const visual = (
    <>
      <EconChart id="ec-chart-inflation"
        ariaLabel={`Value over ${n} years. Savings reach ${fmtUsd(r.nominalFuture)} in nominal dollars, ${fmtUsd(r.realFuture)} in today’s purchasing power; cash earning nothing keeps ${fmtUsd(r.cashNominal)} but buys what ${fmtUsd(r.cashReal)} buys today.`}
        x={{ min: 0, max: xMax, ticks: xTicks, label: 'Years from today', fmt: (v) => String(v) }}
        y={{ ...yAxis, label: 'Value ($)', fmt: (v) => fmtUsd(v) }}
        series={series}
        markers={[{ x: n, y: r.nominalFuture, tone: 'accent', id: 'nominal' }, { x: n, y: r.realFuture, tone: 'gain', id: 'real' }]} />
      {n === 0 && <p className="ec-note" role="status">With a horizon of 0 years nothing has compounded yet: every value equals the starting amount.</p>}
    </>
  );
  const figures: Figure[] = [
    { id: 'nominal', label: `Future value in ${n} year${n === 1 ? '' : 's'}, nominal`, value: fmtUsd(r.nominalFuture, 2) },
    { id: 'real', label: 'The same, in today’s purchasing power', value: fmtUsd(r.realFuture, 2), note: `${fmtPercentSigned(r.realGrowth)} in real terms` },
    { id: 'realReturn', label: 'Real return per year', value: fmtPercent(r.realReturn, 3), note: `not ${fmtPercent(r.inputs.nominalReturn - r.inputs.inflation, 3)} (return − inflation)` },
    { id: 'cash', label: 'Cash earning nothing, today’s purchasing power', value: fmtUsd(r.cashReal, 2), note: `${fmtPercentSigned(r.purchasingPowerChange)} purchasing power` },
    { id: 'prices', label: 'Price level after the horizon', value: `×${r.priceLevel.toFixed(4)}`, note: 'prices today = ×1' },
  ];
  return { visual, figures, reading: readInflation(r) };
}

// ---- supply and demand -------------------------------------------------------------------------

const Q_MAX = 240;

export function marketView(r: MarketResult): { visual: ReactNode; figures: Figure[]; reading: Reading } {
  const shifted = r.shifted.demand || r.shifted.supply;
  const line = (m: MarketResult['after'], side: 'demand' | 'supply'): [number, number][] => curvePoints(m, side, MARKET_MAX_PRICE).map((p) => [p.quantity, p.price]);
  const series: Series[] = [];
  if (r.shifted.demand) series.push({ id: 'demandBefore', label: 'Demand before the shift', points: line(r.before, 'demand'), tone: 'muted', dash: 'dashed' });
  if (r.shifted.supply) series.push({ id: 'supplyBefore', label: 'Supply before the shift', points: line(r.before, 'supply'), tone: 'muted', dash: 'dotted' });
  series.push({ id: 'demand', label: r.shifted.demand ? 'Demand after the shift' : 'Demand', points: line(r.after, 'demand'), tone: 'accent' });
  series.push({ id: 'supply', label: r.shifted.supply ? 'Supply after the shift' : 'Supply', points: line(r.after, 'supply'), tone: 'gain' });
  const a = r.at;
  const markers = [];
  if (shifted && r.eqBefore.kind === 'interior') markers.push({ x: r.eqBefore.quantity, y: r.eqBefore.price, tone: 'muted' as const, hollow: true, label: 'Before', id: 'eqBefore', labelSide: 'left' as const });
  if (r.eqAfter.kind === 'interior') markers.push({ x: r.eqAfter.quantity, y: r.eqAfter.price, tone: 'text' as const, label: shifted ? 'After' : 'Equilibrium', id: 'eqAfter' });
  const gap = a.shortage > 0 || a.surplus > 0;
  // A shift is drawn as an arrow from the old curve to the new one at a fixed price, so it reads differently from a
  // movement along a curve (the price guide). Only where both curves have a positive quantity at that price.
  const arrows: Arrow[] = [];
  const shiftArrow = (side: 'demand' | 'supply', p: number, id: string) => {
    const q = side === 'demand' ? quantityDemanded : quantitySupplied;
    const q0 = q(r.before, p), q1 = q(r.after, p);
    if (q0 > 0 && q1 > 0 && q0 !== q1) arrows.push({ x0: q0, y0: p, x1: q1, y1: p, tone: 'muted', label: `${q1 > q0 ? '+' : '−'}${fmtQuantity(Math.abs(q1 - q0))} at every price`, id });
  };
  if (r.shifted.demand) shiftArrow('demand', 8, 'demandShift');
  if (r.shifted.supply) shiftArrow('supply', 88, 'supplyShift');
  const visual = (
    <EconChart id="ec-chart-market"
      ariaLabel={`Supply and demand, price against quantity. ${r.eqAfter.kind === 'interior' ? `Equilibrium at $${r.eqAfter.price.toFixed(2)} and ${fmtQuantity(r.eqAfter.quantity)} units.` : 'No equilibrium at a positive price and quantity.'} At $${a.price.toFixed(2)} buyers want ${fmtQuantity(a.demanded)} and sellers offer ${fmtQuantity(a.supplied)}.`}
      x={{ min: 0, max: Q_MAX, ticks: [0, 40, 80, 120, 160, 200, 240], label: 'Quantity (units per week)', fmt: (v) => String(v) }}
      y={{ min: 0, max: MARKET_MAX_PRICE, ticks: [0, 20, 40, 60, 80, 100], label: 'Price ($ per unit)', fmt: (v) => `$${v}` }}
      series={series}
      guides={[{ axis: 'y', at: a.price, tone: 'warn', label: `Price looked at: $${a.price.toFixed(2)}`, id: 'price' }]}
      spans={gap ? [{ y: a.price, x0: Math.min(a.demanded, a.supplied), x1: Math.max(a.demanded, a.supplied), tone: a.shortage > 0 ? 'loss' : 'warn', id: a.shortage > 0 ? 'shortage' : 'surplus' }] : []}
      arrows={arrows}
      markers={markers} />
  );
  const eqText = (e: MarketResult['eqBefore']) => (e.kind === 'interior' ? `$${e.price.toFixed(2)}, ${fmtQuantity(e.quantity)} units` : 'None');
  const figures: Figure[] = [
    { id: 'eqBefore', label: 'Equilibrium before any shift', value: eqText(r.eqBefore) },
    { id: 'eqAfter', label: shifted ? 'Equilibrium after the shift' : 'Equilibrium', value: eqText(r.eqAfter), note: r.eqAfter.kind !== 'interior' ? 'No valid equilibrium: see the reading below' : undefined },
    { id: 'eqChange', label: 'Change in equilibrium', value: r.change ? `${fmtUsdSigned(r.change.price, 2)}, ${fmtQuantitySigned(r.change.quantity)} units` : r.eqAfter.kind === 'interior' && r.eqBefore.kind === 'interior' ? 'None' : 'Not defined' },
    { id: 'atPrice', label: `At $${a.price.toFixed(2)}: wanted / offered`, value: `${fmtQuantity(a.demanded)} / ${fmtQuantity(a.supplied)}`,
      note: a.shortage > 0 ? `shortage of ${fmtQuantity(a.shortage)} units` : a.surplus > 0 ? `surplus of ${fmtQuantity(a.surplus)} units` : 'no shortage or surplus' },
  ];
  return { visual, figures, reading: readMarket(r) };
}

// ---- pricing -----------------------------------------------------------------------------------

export function pricingView(r: PricingResult): { visual: ReactNode; figures: Figure[]; reading: Reading } {
  const x = r.inputs, modeled = x.fixedCostsModeled;
  const series: Series[] = [
    { id: 'revenue', label: 'Revenue per week', points: r.curve.map((p) => [p.price, p.revenue]), tone: 'accent' },
    { id: 'contribution', label: 'Contribution profit per week', points: r.curve.map((p) => [p.price, p.contribution]), tone: 'gain' },
  ];
  if (modeled) series.push({ id: 'operating', label: 'Operating profit per week', points: r.curve.map((p) => [p.price, p.contribution - x.fixedCosts]), tone: 'text', dash: 'dashed' });
  const all = series.flatMap((s) => s.points.map((p) => p[1])).concat(0);
  const yAxis = niceAxis(Math.min(...all), Math.max(...all));
  const xAxis = niceAxis(x.price0 * 0.5, x.price0 * 2);
  const visual = (
    <EconChart id="ec-chart-pricing"
      ariaLabel={`Revenue and contribution profit against the price of a coffee, under the assumed elasticity. Before: ${fmtUsd(r.before.revenue, 2)} revenue at ${fmtUsd(r.before.price, 2)}. After: ${fmtUsd(r.after.revenue, 2)} at ${fmtUsd(r.after.price, 2)}.`}
      x={{ min: x.price0 * 0.5, max: x.price0 * 2, ticks: xAxis.ticks.filter((t) => t >= x.price0 * 0.5 - 1e-9 && t <= x.price0 * 2 + 1e-9), label: 'Price of a coffee ($)', fmt: (v) => fmtUsd(v, 2) }}
      y={{ ...yAxis, label: 'Dollars per week', fmt: (v) => fmtUsd(v) }}
      series={series}
      guides={[{ axis: 'x', at: r.before.price, tone: 'muted', label: 'Before', id: 'before', labelSide: r.after.price >= r.before.price ? 'left' : 'right' }, { axis: 'x', at: r.after.price, tone: 'warn', label: 'After', id: 'after', labelSide: r.after.price >= r.before.price ? 'right' : 'left' }]}
      markers={[
        { x: r.before.price, y: r.before.revenue, tone: 'accent', hollow: true, id: 'revBefore' }, { x: r.after.price, y: r.after.revenue, tone: 'accent', id: 'revAfter' },
        { x: r.before.price, y: r.before.contribution, tone: 'gain', hollow: true, id: 'conBefore' }, { x: r.after.price, y: r.after.contribution, tone: 'gain', id: 'conAfter' },
      ]} />
  );
  const op = (m: Measure) => (m.state === 'available' ? fmtUsd(m.value, 2) : 'Not modeled');
  const figures: Figure[] = [
    { id: 'quantity', label: 'Coffees per week', value: `${fmtQuantity(r.before.quantity)} → ${fmtQuantity(r.after.quantity)}`, note: fmtPercentSigned(r.quantityChange, 1) },
    { id: 'revenue', label: 'Revenue per week', value: `${fmtUsd(r.before.revenue, 2)} → ${fmtUsd(r.after.revenue, 2)}`, note: fmtUsdSigned(r.revenueChange, 2) },
    { id: 'contribution', label: 'Contribution profit per week', value: `${fmtUsd(r.before.contribution, 2)} → ${fmtUsd(r.after.contribution, 2)}`, note: fmtUsdSigned(r.contributionChange, 2) },
    { id: 'operating', label: 'Operating profit per week', value: `${op(r.before.operatingProfit)} → ${op(r.after.operatingProfit)}`,
      note: modeled ? `after ${fmtUsd(x.fixedCosts)} fixed costs` : 'include fixed costs to see it' },
  ];
  return { visual, figures, reading: readPricing(r) };
}
