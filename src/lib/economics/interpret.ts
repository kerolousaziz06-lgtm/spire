// ============================================================
// economics/interpret.ts — the short reading under each experiment.
// Deterministic sentences built only from the computed figures. They state
// what the model produces under its assumptions; they make no forecast, no
// recommendation and no claim about any real company, market or economy.
// ============================================================
import { trimNumber } from './core';
import type { InflationResult } from './inflation';
import type { MarketResult } from './market';
import type { PricingResult } from './pricing';
import type { RatesResult } from './rates';
import {
  fmtBp, fmtPercent, fmtPercentSigned, fmtPoints, fmtQuantity, fmtUsd, fmtUsdMillions, fmtUsdSigned,
} from './format';

export type Reading = { headline: string; lines: string[] };

/** Words the playground never uses in its own readings: judgements, advice and certainty about the future. */
/** Judging, advising or predicting words. “Good” as the economist’s noun (“the good’s own price”, “an identical good”) is not a judgment. */
export const ECON_BANNED = /\b((?<!\b(?:a|an|the|identical|same|this|that|each|one|normal|inferior) )good(?![’']s)|bad|better|worse|best|worst|optimal|should|must buy|recommend\w*|always|never|guarantee\w*|will (?:rise|fall|happen)|safe|risky|healthy|strong|weak)\b/i;

const money = (x: number) => (Math.abs(x) >= 1e6 ? fmtUsdMillions(x) : fmtUsd(x, 0));
const moneyAbs = (x: number) => money(Math.abs(x));

export function readRates(r: RatesResult): Reading {
  const e = r.effect, bp = r.shock.shockBp;
  const headline = e.interestChange === 0
    ? `A ${fmtBp(bp)} benchmark change leaves this year’s interest expense at ${money(e.interestBefore)}.`
    : `A ${fmtBp(bp)} benchmark change ${e.interestChange > 0 ? 'adds' : 'removes'} ${moneyAbs(e.interestChange)} a year ${e.interestChange > 0 ? 'to' : 'from'} interest expense: ${money(e.interestBefore)} → ${money(e.interestAfter)}.`;
  const lines: string[] = [];
  if (e.floatingDebt > 0) {
    lines.push(`Only the ${money(e.floatingDebt)} at a floating rate is exposed this year: each basis point moves interest by ${fmtUsd(e.perBasisPoint, 0)}. The ${money(e.fixedDebt)} at a fixed rate keeps its rate until it is refinanced.`);
    lines.push(`The benchmark moved ${fmtPoints(bp / 10000)}; with ${fmtPercent(r.shock.passThrough, 0)} pass-through the floating borrowing rate moved ${fmtPoints(e.borrowingRateChange)}, from ${fmtPercent(e.floatingRateBefore)} to ${fmtPercent(e.floatingRateAfter)}. The benchmark is not the rate the company pays.`);
  } else if (e.fixedDebt > 0) {
    lines.push(`All ${money(e.fixedDebt)} is at a fixed rate, so this year’s interest does not change with the benchmark. Exposure would appear when the debt is refinanced.`);
  } else {
    lines.push('There is no debt, so there is no interest expense to change.');
  }
  return { headline, lines };
}

export function readInflation(r: InflationResult): Reading {
  const x = r.inputs;
  const yrs = `${x.years} year${x.years === 1 ? '' : 's'}`;
  const headline = `${fmtUsd(x.amount)} earning ${fmtPercent(x.nominalReturn, 1)} a year becomes ${fmtUsd(r.nominalFuture)} in ${yrs}, worth ${fmtUsd(r.realFuture)} in today’s purchasing power.`;
  const lines: string[] = [
    `Real return: (1 + ${fmtPercent(x.nominalReturn, 1)}) ÷ (1 + ${fmtPercent(x.inflation, 1)}) − 1 = ${fmtPercent(r.realReturn)} a year.`,
  ];
  if (x.years > 0 && x.amount > 0) {
    if (x.inflation > 0) lines.push(`The same ${fmtUsd(x.amount)} held as cash earning nothing is still ${fmtUsd(r.cashNominal)} in dollars, but it buys what ${fmtUsd(r.cashReal)} buys today: ${fmtPercentSigned(r.purchasingPowerChange)} purchasing power.`);
    else if (x.inflation < 0) lines.push(`With prices falling, ${fmtUsd(x.amount)} held as cash buys what ${fmtUsd(r.cashReal)} buys today: ${fmtPercentSigned(r.purchasingPowerChange)} purchasing power.`);
    else lines.push(`With zero inflation, nominal and real values are the same.`);
    if (r.nominalFuture > x.amount && r.realFuture < x.amount) lines.push('The amount grows in dollars but less than prices do, so its purchasing power falls.');
  }
  return { headline, lines };
}

export function readMarket(r: MarketResult): Reading {
  const lines: string[] = [];
  const eq = (e: MarketResult['eqBefore']) => (e.kind === 'interior' ? `$${e.price.toFixed(2)} and ${fmtQuantity(e.quantity)} units` : null);
  let headline: string;
  if (r.eqAfter.kind !== 'interior') headline = r.eqAfter.reason;
  else if (!r.shifted.demand && !r.shifted.supply) headline = `No curve has shifted: the market clears at ${eq(r.eqAfter)}.`;
  else if (r.eqBefore.kind === 'interior' && r.change) headline = `The equilibrium moves from ${eq(r.eqBefore)} to ${eq(r.eqAfter)}: price ${fmtUsdSigned(r.change.price, 2)}, quantity ${r.change.quantity > 0 ? '+' : ''}${fmtQuantity(r.change.quantity)} units.`;
  else headline = `After the shift the market clears at ${eq(r.eqAfter)}.`;
  const shift = (name: string, by: number) => `${name} shifted ${by > 0 ? 'right' : 'left'}: ${fmtQuantity(Math.abs(by))} ${by > 0 ? 'more' : 'fewer'} units at every price.`;
  const dShift = r.after.demandIntercept - r.before.demandIntercept, sShift = r.after.supplyIntercept - r.before.supplyIntercept;
  if (dShift !== 0) lines.push(shift('Demand', dShift));
  if (sShift !== 0) lines.push(shift('Supply', sShift));
  const a = r.at;
  const at = `At $${a.price.toFixed(2)}, buyers want ${fmtQuantity(a.demanded)} units and sellers offer ${fmtQuantity(a.supplied)}`;
  if (a.shortage > 0) lines.push(`${at}: a shortage of ${fmtQuantity(a.shortage)} units. Changing this price moves along the curves; it does not shift them.`);
  else if (a.surplus > 0) lines.push(`${at}: a surplus of ${fmtQuantity(a.surplus)} units. Changing this price moves along the curves; it does not shift them.`);
  else lines.push(`${at}: no shortage or surplus at this price.`);
  return { headline, lines };
}

export function readPricing(r: PricingResult): Reading {
  const x = r.inputs, b = r.before, a = r.after;
  const dir = (d: number) => (d > 0 ? 'rises' : d < 0 ? 'falls' : 'is unchanged');
  const by = (d: number) => (d === 0 ? '' : ` by ${fmtUsd(Math.abs(d), 2)}`);
  const headline = `A ${fmtPercentSigned(x.priceChange, 0)} price (${fmtUsd(b.price, 2)} → ${fmtUsd(a.price, 2)}) sells ${r.quantityChange === 0 ? 'the same number of' : `${fmtPercent(Math.abs(r.quantityChange), 1)} ${r.quantityChange > 0 ? 'more' : 'fewer'}`} coffees: revenue ${dir(r.revenueChange)}${by(r.revenueChange)} a week and contribution profit ${dir(r.contributionChange)}${by(r.contributionChange)}.`;
  const lines: string[] = [];
  const e = trimNumber(x.elasticity).replace('-', '−');
  if (x.priceChange !== 0) {
    // Elasticity compares percentage changes only for a very small price
    // change. Over a larger one (+50% at −1.2 sells 38.5% fewer) the two
    // percentages can rank either way, so the direction of revenue is said
    // from the model's own multipliers: (1 + Δ) × (1 + Δ)^E.
    if (x.elasticity === 0) {
      lines.push('At an assumed elasticity of 0, the number sold does not respond to the price, so revenue moves with the price, in the same proportion.');
    } else {
      const p = a.price / b.price, q = a.quantity / b.quantity;
      lines.push(`An elasticity of ${e} describes a very small price change: a 1% rise sells about ${trimNumber(-x.elasticity)}% fewer. Over a larger change the percentages do not scale up the same way, so compare the multipliers.`);
      lines.push(`Here price is multiplied by ${p.toFixed(3)} and quantity by ${q.toFixed(3)}, so revenue is multiplied by ${(p * q).toFixed(3)}. ${
        r.revenueRule === 'falls' ? 'Demand is elastic (below −1): along this curve, revenue moves opposite to the price.'
        : r.revenueRule === 'rises' ? 'Demand is inelastic (between −1 and 0): along this curve, revenue moves with the price.'
        : 'At exactly −1 the two cancel out: revenue is the same at every price under this model.'}`);
    }
    if (Math.sign(r.revenueChange) !== Math.sign(r.contributionChange) && r.contributionChange !== 0 && r.revenueChange !== 0) {
      lines.push(`Revenue and contribution profit move in opposite directions: each coffee carries ${fmtUsd(a.price - x.unitCost, 2)} over its variable cost instead of ${fmtUsd(b.price - x.unitCost, 2)}, and the number sold changes too.`);
    }
  }
  lines.push(r.after.operatingProfit.state === 'available'
    ? `Operating profit, after ${fmtUsd(x.fixedCosts)} of fixed costs: ${fmtUsd(b.operatingProfit.value ?? 0, 2)} → ${fmtUsd(a.operatingProfit.value ?? 0, 2)}. This is still not net income, which would also deduct interest and tax.`
    : 'Contribution profit is before fixed costs, interest and tax, so it is not net income.');
  return { headline, lines };
}
