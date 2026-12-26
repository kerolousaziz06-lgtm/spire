// ============================================================
// learn/decisions.ts — contextual explanations for M&A, the Ledger and
// the Screener (Phase 4D).
//
// Text is built from what the engines already produced, plus the inputs
// and published rows on screen. Nothing is re-modelled here. Arithmetic is
// kept apart from interpretation, no financing method or budget is
// preferred, and no cause or recommendation is invented.
// ============================================================
import { fmtMoney, fmtPct, fmtPerShare, fmtStatement } from '../format';
import { isEvaluated, type MnaDeal, type MnaResult } from '../mna';
import { STATE_LABEL } from '../analysis';
import type { MonthTotals } from '../budget';
import type { RetirementResult } from '../retirement';
import type { Metric, Query, ScreenerRow, SectorComp } from '../screener';
import type { ContextualExplanation, ExplanationKind, ExplanationPart } from './types';

const part = (kind: ExplanationKind, text: string): ExplanationPart => ({ kind, text });
const explained = (...parts: ExplanationPart[]): ContextualExplanation => ({ status: 'explained', parts });
const withheld = (text: string): ContextualExplanation => ({ status: 'withheld', parts: [part('state', text)] });
const errors = (r: MnaResult) => r.issues.filter((i) => i.severity === 'error').map((i) => i.message).join(' ');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---- M&A --------------------------------------------------------------

/** The offer against the market price, in words: a premium, a discount, the same, or why neither can be said. */
export function describePremium(r: MnaResult): string {
  if (r.premium === null) {
    const w = r.withheld.premium;
    return `Premium: ${STATE_LABEL[w?.state ?? 'na'].toLowerCase()}. ${w?.reason ?? ''}`.trim();
  }
  if (r.premium === 0) return 'At the market price';
  const size = Math.abs(r.premium);
  return `${size < 0.0005 ? 'Less than 0.1%' : fmtPct(size)} ${r.premium > 0 ? 'premium' : 'discount'} to the market price`;
}

export function explainPremium(r: MnaResult, offer: number | null, marketPrice: number | null): ContextualExplanation {
  if (offer === null || !(offer > 0)) return withheld('Enter an offer per share above zero.');
  const total = r.offerValue === null
    ? part('state', r.withheld.offerValue?.reason ?? 'The offer cannot be totalled.')
    : part('result', `The offer values the target’s shares at ${fmtStatement(r.offerValue)}.`);
  if (r.premium === null || marketPrice === null) {
    return { status: 'withheld', parts: [total, part('state', `No premium can be measured. ${r.withheld.premium?.reason ?? ''}`.trim())] };
  }
  const size = Math.abs(r.premium) < 0.0005 ? 'less than 0.1%' : fmtPct(Math.abs(r.premium));
  return explained(total,
    part('attribution', `${fmtPerShare(offer)} offered against a ${fmtPerShare(marketPrice)} market price: ${r.premium === 0 ? 'equal to it' : `${size} ${r.premium > 0 ? 'above' : 'below'} it`}.`),
    part('interpretation', r.premium > 0
      ? 'The amount above market is paid for something the market price did not include; whether it is worth that is not answered here.'
      : r.premium < 0
        ? 'Holders could normally get more by selling on the market. A discount does not show that the target is worth more than the offer.'
        : 'Holders are offered what the market already pays, which gives them little reason to accept.'),
    part('assumption', 'Measured against the price entered, not an undisturbed price from before any news.'));
}

export function explainFinancing(r: MnaResult, deal: MnaDeal): ContextualExplanation {
  if (!isEvaluated(r)) return withheld(errors(r));
  const parts = [
    part('result', `Funding: ${fmtStatement(r.cashConsideration)} cash, ${fmtStatement(r.debtConsideration)} new debt, ${fmtStatement(r.stockConsideration)} stock.`),
    part('attribution', `Each year before tax: ${fmtStatement(r.newInterest)} interest on the new debt and ${fmtStatement(r.forgoneInterest)} given up on the cash.`),
  ];
  if (r.newSharesIssued > 0 && r.proFormaShares > 0) {
    const theirs = r.newSharesIssued / r.proFormaShares;
    parts.push(part('attribution', `The new shares give the target’s holders ${fmtPct(theirs)} of the combined company; the acquirer’s existing holders go from 100% to ${fmtPct(1 - theirs)}.`));
  } else parts.push(part('result', 'No new shares are issued, so the acquirer’s ownership is not diluted.'));
  if (deal.pctCash > 0) parts.push(part('interpretation', 'Cash spent is no longer available as a reserve, which this EPS figure does not show.'));
  if (deal.pctDebt > 0) parts.push(part('interpretation', 'Debt brings fixed payments that can matter more if earnings fall.'));
  if (deal.pctStock > 0) parts.push(part('interpretation', 'Stock shares both future gains and future losses with the new holders.'));
  return explained(...parts);
}

export function explainAccretion(r: MnaResult, deal: MnaDeal): ContextualExplanation {
  const caveat = part('interpretation', 'EPS accretion does not show that value is created: a deal can raise EPS and still cost more than it is worth, or lower EPS and still be worth its price.');
  if (!isEvaluated(r)) return { status: 'withheld', parts: [part('state', errors(r)), caveat] };
  if (r.accretion === null) {
    const change = part('result', `Standalone EPS ${fmtPerShare(r.acquirerEps)}, pro forma ${fmtPerShare(r.proFormaEps)}: a ${r.epsChange < 0 ? 'fall' : 'rise'} of ${fmtPerShare(Math.abs(r.epsChange))} per share${r.verdict === 'dilutive' ? ' (dilutive)' : ''}.`);
    const why = r.acquirerEps <= 0
      ? 'The acquirer’s standalone EPS is zero or negative, so a percentage change from it has no meaning.'
      : r.withheld.accretion?.reason ?? '';
    return { status: 'withheld', parts: [change, part('state', why), caveat] };
  }
  const parts = [part('result', `Standalone EPS ${fmtPerShare(r.acquirerEps)}, pro forma ${fmtPerShare(r.proFormaEps)}: ${fmtPct(Math.abs(r.accretion))} ${r.verdict === 'neutral' ? 'apart, roughly neutral' : r.accretion > 0 ? 'higher (accretive)' : 'lower (dilutive)'}.`)];
  const a = r.acquirerPe, t = r.targetPeAtOffer;
  if (deal.pctStock > 0.999 && deal.synergies === 0 && a !== null && t !== null && a > 0 && t > 0) {
    parts.push(part('attribution', `All stock, no synergies: the offer is ${t.toFixed(1)}× the target’s earnings and the acquirer trades at ${a.toFixed(1)}×. EPS rises when the first is the lower, by arithmetic alone.`));
  }
  return explained(...parts, caveat);
}

export function explainSynergies(r: MnaResult, deal: MnaDeal): ContextualExplanation {
  if (!isEvaluated(r)) return withheld(errors(r));
  const parts = [part('attribution', `Per share: synergies ${fmtPerShare(r.bridge.synergies)} and financing cost ${fmtPerShare(r.bridge.financingCost)}, both after ${fmtPct(deal.taxRate, 0)} tax.`)];
  if (r.breakevenSynergies === null) parts.push(part('state', 'Synergies needed: not shown without a positive standalone EPS and a tax rate below 100%.'));
  else if (r.breakevenSynergies <= 0) parts.push(part('result', 'On these inputs EPS does not fall even with no synergies.'));
  else parts.push(part('result', `EPS holds flat at ${fmtStatement(r.breakevenSynergies)} of annual pre-tax synergies; ${fmtStatement(deal.synergies)} is assumed.`));
  parts.push(part('assumption', 'Synergies are your assumption, counted in full from the first year.'));
  return explained(...parts);
}

export function explainModelLimits(r: MnaResult): ContextualExplanation {
  const parts = [part('assumption', 'Not included: the target’s debt, transaction and financing fees, amortisation of acquired intangibles, integration costs and synergy phase-in.')];
  if (r.issues.length) parts.push(part('state', `${plural(r.issues.length, 'point')} flagged above about the deal as entered.`));
  return explained(...parts);
}

// ---- Ledger -----------------------------------------------------------

export function explainCashFlow(t: MonthTotals, whatIf: boolean): ContextualExplanation {
  if (!t.hasData) return withheld('Nothing is entered for this month yet.');
  const parts = [part('attribution', `Income ${fmtMoney(t.totalIncome)} − expenses ${fmtMoney(t.totalExpenses)} = ${fmtMoney(t.savings)}.`)];
  parts.push(t.savingsRate === null
    ? part('state', 'No income is entered, so there is no savings rate.')
    : part('result', `Savings rate: ${fmtPct(t.savingsRate)}.`));
  if (t.savings < 0) parts.push(part('interpretation', 'The gap was covered from somewhere not shown here, such as cash or credit. One month alone is not a pattern.'));
  if (whatIf) parts.push(part('assumption', 'These are what-if figures from the sliders, not what happened.'));
  return explained(...parts);
}

export function explainFixedVariable(t: MonthTotals): ContextualExplanation {
  if (!(t.totalExpenses > 0)) return withheld(t.categories.length ? 'Spending is zero under this what-if, so there is nothing to split.' : 'No spending is entered for this month.');
  return explained(
    part('result', `Fixed ${fmtMoney(t.fixedTotal)} (${fmtPct(t.fixedTotal / t.totalExpenses, 0)}), variable ${fmtMoney(t.variableTotal)} (${fmtPct(t.variableTotal / t.totalExpenses, 0)}).`),
    part('attribution', 'With income unchanged, a cut to a variable line raises savings by the same amount.'),
    part('interpretation', 'Whether that trade is worth it depends on what the spending does for you.'),
    part('assumption', 'Sliders reach the largest variable lines only and do not change saved figures.'));
}

export function explainRunway(months: number | null, cash: number | null, avgExpenses: number, monthsEntered: number): ContextualExplanation {
  if (months === null) return withheld(cash === null ? 'Enter cash on hand to see a runway.' : 'No expenses are entered, so there is nothing to divide by.');
  return explained(
    part('attribution', `${fmtMoney(cash as number)} ÷ ${fmtMoney(avgExpenses)} a month = ${months.toFixed(1)} months.`),
    part('assumption', `Average spending over ${plural(monthsEntered, 'month')} entered; what-if sliders are not applied.`),
    part('interpretation', 'This cash is liquidity for near-term shocks. Retirement savings are long-term wealth and are projected separately.'));
}

export function explainCompounding(p: { contribution: number; years: number; inflation: number; need: number; futureNeed: number }): ContextualExplanation {
  const parts = [
    part('attribution', `${fmtMoney(p.contribution)} a year for ${plural(p.years, 'year')} is ${fmtMoney(p.contribution * p.years)} contributed in today’s dollars, before any return.`),
  ];
  parts.push(p.inflation === 0
    ? part('result', 'Inflation is set to zero, so today’s and future dollars are the same.')
    : part('result', `At ${fmtPct(p.inflation)} inflation, ${fmtMoney(p.need)} of today’s spending would cost ${fmtMoney(p.futureNeed)} after ${plural(p.years, 'year')}.`));
  parts.push(part('assumption', 'Investment returns are not guaranteed and are modelled only in the projection below.'));
  return explained(...parts);
}

export function explainPlan(res: RetirementResult, need: number): ContextualExplanation {
  if (res.state !== 'available') return withheld(res.reason ?? 'Needs a portfolio to invest in.');
  const i = res.inputs;
  const parts = [part('result', `${fmtMoney(i.startingBalance)} now, plus ${fmtMoney(i.annualContribution)} a year for ${plural(i.yearsToRetire, 'year')}, then ${fmtMoney(need)} a year withdrawn for ${plural(i.yearsInRetirement, 'year')}.`)];
  parts.push(need === 0
    ? part('result', 'Other income covers the planned spending, so no withdrawal is needed and every path counts as funded.')
    : part('result', `${fmtPct(res.successRate, 0)} of ${res.numPaths.toLocaleString()} paths paid every withdrawal.`));
  parts.push(part('interpretation', 'This is a share of simulated paths, not the chance that your own plan works out.'));
  return explained(...parts);
}

// ---- Screener ---------------------------------------------------------

type Labels = Record<Metric, { label: string }>;

export function explainScreen(rows: ScreenerRow[], shown: number, q: Query, labels: Labels): ContextualExplanation {
  const parts = [part('result', `${shown} of ${rows.length} companies pass.`)];
  if (q.filters.length) {
    parts.push(part('attribution', `Limits applied together: ${q.filters.map((f) => labels[f.metric].label).join(', ')}.`));
    const blank = rows.filter((r) => q.filters.some((f) => r[f.metric] === null)).length;
    if (blank) parts.push(part('state', `${plural(blank, 'company', 'companies')} in the dataset cannot pass because at least one limited figure is blank or not meaningful.`));
  } else parts.push(part('state', 'No numeric limit is set.'));
  parts.push(part('interpretation', 'Passing says the figures meet these numbers. It does not establish business quality or suitability.'));
  return explained(...parts);
}

const GROUPS: [string, Metric[], string][] = [
  ['Growth', ['yoy_growth', 'cagr_3y'], 'past sales growth does not show future growth'],
  ['Profitability', ['gross_margin', 'operating_margin', 'net_margin', 'roe', 'roa'], 'normal levels differ widely by industry'],
  ['Leverage', ['debt_to_equity'], 'it omits repayment dates and interest cover'],
  ['Valuation', ['pe', 'ps', 'ev_ebitda', 'ev_revenue'], 'a low multiple is not by itself a low price for what is bought'],
  ['Market risk', ['annual_volatility', 'beta_vs_universe'], 'it is measured from past prices'],
];

export function explainCriteria(q: Query, labels: Labels): ContextualExplanation {
  const parts = GROUPS.flatMap(([name, keys, caveat]) => {
    const on = q.filters.filter((f) => keys.includes(f.metric));
    return on.length ? [part('interpretation', `${name} (${on.map((f) => labels[f.metric].label).join(', ')}): ${caveat}.`)] : [];
  });
  return parts.length ? explained(...parts) : withheld('Set a limit to see what its group of measures can and cannot show.');
}

export function explainCoverage(rows: ScreenerRow[], q: Query, labels: Labels, latestPrice: string | null): ContextualExplanation {
  const parts = q.filters.map((f) => {
    const nm = rows.filter((r) => r.not_meaningful[f.metric]).length;
    const has = rows.filter((r) => r[f.metric] !== null).length;
    return part('state', `${labels[f.metric].label}: ${has} of ${rows.length} have a value${nm ? `; not meaningful for ${nm}` : ''}.`);
  });
  if (!parts.length) parts.push(part('state', 'Set a limit to see how many companies have that figure.'));
  parts.push(part('assumption', latestPrice ? `The latest price in this dataset is dated ${latestPrice}; filing figures can be older.` : 'This dataset does not date its prices.'));
  return explained(...parts);
}

export function explainSectorView(q: Query, sectors: SectorComp[]): ContextualExplanation {
  if (q.sectors.length !== 1) {
    return explained(part('interpretation', `Your limits apply the same numbers across ${q.sectors.length ? 'the chosen sectors' : 'every sector'}, including ones whose usual margins, debt and multiples differ.`));
  }
  const s = sectors.find((x) => x.sector === q.sectors[0]);
  if (!s || s.ev_ebitda_median === null) return withheld(`No sector median is published for ${q.sectors[0]}.`);
  const small = s.small_sample ? s.small_sample.includes('ev_ebitda') : s.with_ev_ebitda < 10;
  return explained(
    part('result', `${s.sector}: median EV/EBITDA ${s.ev_ebitda_median.toFixed(1)}× from ${s.with_ev_ebitda} of ${s.companies} companies.`),
    ...(small ? [part('assumption', 'A small sample: it describes these companies, not the industry.')] : []),
    part('interpretation', 'Your limits are still fixed numbers; they are not adjusted to the sector.'));
}
