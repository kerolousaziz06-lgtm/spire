// ============================================================
// mna.ts — accretion / dilution for an acquisition.
//
// The question: if this company buys that one, does the acquirer's
// earnings per share go UP or DOWN? That is the number a board asks
// about first, and it is not the same question as "is this a good
// price" — a deal can be accretive and still destroy value.
//
// The mechanism in one line: you add the target's earnings, subtract the
// cost of paying for it (interest on new debt, interest given up on cash
// spent), and divide by a share count that grew if you paid in stock.
// Whether EPS rises depends on which of those two grew faster.
//
// A figure that cannot be given is null, never 0, and `withheld` says which
// of the four value states it is in and why (CALCULATION_SPEC §1.1, §7.4).
//
// Pure functions. Numbers in, numbers out.
// ============================================================

import type { ValueState } from './analysis';

/** null = not entered or not reported. Never read as 0. */
export type MnaCompany = {
  netIncome: number | null;
  sharesOutstanding: number | null;
  sharePrice: number | null;
};

export type MnaDeal = {
  offerPricePerShare: number | null;
  // Fractions of the offer value. The caller is responsible for these
  // summing to 1; `mixSum` in the result reports what was actually given
  // so a UI can surface a mistake rather than silently under-funding.
  pctStock: number;
  pctCash: number;
  pctDebt: number;
  debtRate: number;      // interest rate on the new borrowing
  cashRate: number;      // return given up on the cash spent
  taxRate: number;
  synergies: number;     // annual PRE-TAX cost savings, 0 if none claimed
};

/** Why a figure is not given: the same states as Vantage's ratios. */
export type Withheld = { state: Exclude<ValueState, 'available'>; reason: string };

/** The figures that can be withheld. */
export type MnaFigure =
  | 'acquirerEps' | 'targetEps' | 'acquirerPe' | 'targetPeAtOffer' | 'offerValue' | 'premium'
  | 'proFormaEps' | 'epsChange' | 'accretion' | 'breakevenOfferPrice' | 'breakevenSynergies';

/**
 * Whether some offer price leaves EPS exactly where it was.
 *   finite        one price above zero: EPS rises below it and falls above it
 *   notFeasible   every offer above zero lowers EPS
 *   notUnique     EPS is the same at every price, equal to the standalone EPS
 *   undefined     EPS does not depend on the price, or there is no positive
 *                 standalone EPS to hold
 *   insufficient  an input is missing or invalid
 */
export type BreakevenKind = 'finite' | 'notFeasible' | 'notUnique' | 'undefined' | 'insufficient';

export type EpsBridge = {
  targetEarnings: number;
  synergies: number;
  financingCost: number;
  dilutionFromShares: number;
};

export type MnaResult = {
  // ---- standalone ----
  acquirerEps: number | null;
  targetEps: number | null;
  acquirerPe: number | null;
  targetPeAtOffer: number | null;

  // ---- the offer ----
  offerValue: number | null;
  premium: number | null;       // over the target's market price; negative is a discount
  mixSum: number;               // should be 1

  // ---- funding ---- (null without an offer value)
  stockConsideration: number | null;
  cashConsideration: number | null;
  debtConsideration: number | null;
  newSharesIssued: number | null;
  newInterest: number | null;          // pre-tax
  forgoneInterest: number | null;      // pre-tax

  // ---- pro forma ---- (null when an issue is an error)
  proFormaNetIncome: number | null;
  proFormaShares: number | null;
  proFormaEps: number | null;
  /** Pro-forma less standalone EPS. Given whenever both are, even when the percentage is not. */
  epsChange: number | null;

  // The percentage. null when the standalone EPS is not positive (no base
  // to compare with) or the pro-forma EPS is negative (a fall through zero
  // has no useful percentage).
  accretion: number | null;
  // Follows the direction of EPS from a positive base, so it survives a
  // pro-forma loss. null without a positive standalone EPS.
  verdict: 'accretive' | 'neutral' | 'dilutive' | null;

  // ---- where the EPS change came from ----
  // Each is the EPS effect of one piece, so they sum to the total change.
  bridge: EpsBridge | null;

  // ---- breakevens ----
  breakevenKind: BreakevenKind;
  breakevenOfferPrice: number | null;   // price at which accretion = 0; only for `finite`
  breakevenSynergies: number | null;    // synergies needed at this price

  /** One entry for every MnaFigure above that is null, and no others. */
  withheld: Partial<Record<MnaFigure, Withheld>>;

  // Structural problems with the deal itself. An error means the verdict
  // is withheld rather than shown.
  issues: DealIssue[];
};

/** A result whose inputs were all usable: everything but the percentage and the breakevens is a number. */
export type EvaluatedDeal = MnaResult & {
  acquirerEps: number; targetEps: number; offerValue: number;
  stockConsideration: number; cashConsideration: number; debtConsideration: number;
  newSharesIssued: number; newInterest: number; forgoneInterest: number;
  proFormaNetIncome: number; proFormaShares: number; proFormaEps: number; epsChange: number;
  bridge: EpsBridge;
};
export const isEvaluated = (r: MnaResult): r is EvaluatedDeal => !r.issues.some((i) => i.severity === 'error');

// ============================================================
// Deal sanity — the same rule as Vantage's reconciliation.
//
// The arithmetic will happily price a takeover at a 74% DISCOUNT to the
// market and report the result as accretive. It is not wrong; it is
// answering a question about a deal that cannot happen, because no
// shareholder tenders below the market price. Rating that "accretive"
// is the plausible-looking wrong answer this codebase keeps producing.
// ============================================================

export type DealSeverity = 'error' | 'caution';
export type DealIssue = { id: string; severity: DealSeverity; message: string };

function dealIssues(
  acquirer: MnaCompany, target: MnaCompany, deal: MnaDeal, premium: number | null, mixSum: number
): DealIssue[] {
  const out: DealIssue[] = [];
  const err = (id: string, message: string) => out.push({ id, severity: 'error', message });
  const caution = (id: string, message: string) => out.push({ id, severity: 'caution', message });

  if (deal.offerPricePerShare === null) {
    err('offer', 'There is no offer per share yet. Enter one above zero.');
  } else if (deal.offerPricePerShare <= 0) {
    err('offer', 'The offer per share must be greater than zero.');
  }
  if (target.sharesOutstanding === null) {
    err('tshares', 'The target’s share count is missing, so the offer cannot be totalled.');
  } else if (target.sharesOutstanding <= 0) {
    err('tshares', 'The target needs a share count greater than zero, or there is nothing to buy.');
  }
  if (acquirer.sharesOutstanding === null) {
    err('ashares', 'The acquirer’s share count is missing, so it has no EPS to compare.');
  } else if (acquirer.sharesOutstanding <= 0) {
    err('ashares', 'The acquirer needs a share count greater than zero to have an EPS at all.');
  }
  if (target.netIncome === null) {
    err('tincome', 'The target’s net income is missing, so combined earnings cannot be worked out. Enter 0 only if it earned nothing.');
  }
  if (acquirer.netIncome === null) {
    err('aincome', 'The acquirer’s net income is missing, so combined earnings cannot be worked out. Enter 0 only if it earned nothing.');
  }
  if (deal.pctStock > 0 && !(acquirer.sharePrice !== null && acquirer.sharePrice > 0)) {
    err('astock', 'Paying in stock requires an acquirer share price: the number of new shares is the stock consideration divided by it.');
  }
  if (Math.abs(mixSum - 1) > 0.001) {
    err('mix', `Stock, cash and debt come to ${(mixSum * 100).toFixed(0)}% of the offer. They must fund exactly 100% of it.`);
  }

  // Possible, but rare enough that it is almost always a typo.
  if (premium !== null && premium < 0) {
    caution('discount', `The offer is ${Math.abs(premium * 100).toFixed(1)}% BELOW the target's market price. Take-unders happen in distress, but shareholders do not normally tender below what they can get on the open market.`);
  }
  if (premium !== null && premium > 1) {
    caution('rich', `A ${(premium * 100).toFixed(0)}% premium is very high. Check the offer price and the target's market price.`);
  }
  if (deal.taxRate < 0 || deal.taxRate > 0.6) {
    caution('tax', 'That tax rate is outside any normal corporate range.');
  }
  return out;
}

// ---- one figure: a number, or why there is none ----
type Figure = { value: number } | Withheld;
const na = (reason: string): Withheld => ({ state: 'na', reason });
const nm = (reason: string): Withheld => ({ state: 'nm', reason });
const nd = (reason: string): Withheld => ({ state: 'nd', reason });

function epsOf(c: MnaCompany, who: string): Figure {
  if (c.sharesOutstanding === null) return na(`The ${who}’s share count is missing, so there is no EPS.`);
  if (c.sharesOutstanding === 0) return nd(`The ${who} has a share count of zero, so EPS has no value.`);
  if (c.sharesOutstanding < 0) return nm(`The ${who}’s share count cannot be negative, so there is no EPS.`);
  if (c.netIncome === null) return na(`The ${who}’s net income is missing, so there is no EPS.`);
  return { value: c.netIncome / c.sharesOutstanding };
}

/** Price ÷ EPS, on the same terms as Vantage's P/E (assessMultiples). */
function peOf(price: number | null, eps: Figure, who: string, what: string): Figure {
  if (!('value' in eps)) return { state: eps.state, reason: `P/E needs EPS. ${eps.reason}` };
  if (price === null) return na(`P/E needs ${what}, which is missing.`);
  if (price <= 0) return nm(`P/E needs ${what} above zero.`);
  if (eps.value === 0) return nd(`The ${who}’s earnings are zero, so P/E is not defined.`);
  if (eps.value < 0) return nm(`The ${who} made a loss, so P/E has no normal reading. A negative P/E is not "cheap".`);
  return { value: price / eps.value };
}

function premiumOf(offer: number | null, market: number | null): Figure {
  if (offer === null) return na('There is no offer per share to compare.');
  if (offer <= 0) return nm('The offer per share must be above zero.');
  if (market === null) return na('The target has no market price to compare with.');
  if (market === 0) return nd('The target’s market price is zero, so there is nothing to divide by.');
  if (market < 0) return nm('The target’s market price is invalid: a share price cannot be negative.');
  return { value: offer / market - 1 };
}

const finite = (x: number | null | undefined): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const clean = (c: MnaCompany): MnaCompany => ({
  netIncome: finite(c.netIncome), sharesOutstanding: finite(c.sharesOutstanding), sharePrice: finite(c.sharePrice),
});

/** Below this, a cost per unit of offer value is what rounding leaves of zero (a real one is at least 1e-6). */
const NO_COST = 1e-12;

export function runMna(acquirerIn: MnaCompany, targetIn: MnaCompany, dealIn: MnaDeal): MnaResult {
  const acquirer = clean(acquirerIn), target = clean(targetIn);
  const deal: MnaDeal = { ...dealIn, offerPricePerShare: finite(dealIn.offerPricePerShare) };
  const offer = deal.offerPricePerShare;
  const keep = 1 - deal.taxRate; // after-tax factor for anything tax-affected

  const withheld: MnaResult['withheld'] = {};
  const take = (key: MnaFigure, f: Figure): number | null => {
    if ('value' in f) return f.value;
    withheld[key] = f;
    return null;
  };

  const aEps = epsOf(acquirer, 'acquirer'), tEps = epsOf(target, 'target');
  const acquirerEps = take('acquirerEps', aEps);
  const targetEps = take('targetEps', tEps);
  const acquirerPe = take('acquirerPe', peOf(acquirer.sharePrice, aEps, 'acquirer', 'the acquirer’s share price'));
  const targetPeAtOffer = take('targetPeAtOffer', peOf(offer, tEps, 'target', 'an offer per share'));
  const premium = take('premium', premiumOf(offer, target.sharePrice));

  // What the acquirer is agreeing to pay in total.
  const offerValue = take('offerValue',
    offer === null ? na('There is no offer per share yet.')
      : offer <= 0 ? nm('The offer per share must be above zero.')
      : target.sharesOutstanding === null ? na('The target’s share count is missing, so the offer cannot be totalled.')
      : target.sharesOutstanding <= 0 ? nm('The target’s share count must be above zero.')
      : { value: target.sharesOutstanding * offer });

  const mixSum = deal.pctStock + deal.pctCash + deal.pctDebt;
  const ofOffer = (share: number) => (offerValue === null ? null : offerValue * share);
  const stockConsideration = ofOffer(deal.pctStock);
  const cashConsideration = ofOffer(deal.pctCash);
  const debtConsideration = ofOffer(deal.pctDebt);

  // Paying in stock means printing shares at the acquirer's own price. A
  // deal that uses no stock needs no such price.
  const price = acquirer.sharePrice;
  const newSharesIssued = stockConsideration === null ? null
    : price !== null && price > 0 ? stockConsideration / price
    : deal.pctStock > 0 ? null : 0;

  // Two costs of paying: interest owed on the new debt, and the interest
  // the acquirer stops earning on the cash it hands over.
  const newInterest = debtConsideration === null ? null : debtConsideration * deal.debtRate;
  const forgoneInterest = cashConsideration === null ? null : cashConsideration * deal.cashRate;

  const issues = dealIssues(acquirer, target, deal, premium, mixSum);
  const base = {
    acquirerEps, targetEps, acquirerPe, targetPeAtOffer,
    offerValue, premium, mixSum,
    stockConsideration, cashConsideration, debtConsideration,
    newSharesIssued, newInterest, forgoneInterest, issues, withheld,
  };

  const errors = issues.filter((i) => i.severity === 'error');
  if (errors.length > 0 || acquirerEps === null || targetEps === null || acquirer.netIncome === null || acquirer.sharesOutstanding === null
    || target.netIncome === null || target.sharesOutstanding === null || newSharesIssued === null || newInterest === null || forgoneInterest === null) {
    const why = na(errors.map((i) => i.message).join(' '));
    for (const k of ['proFormaEps', 'epsChange', 'accretion', 'breakevenOfferPrice', 'breakevenSynergies'] as const) withheld[k] = why;
    return {
      ...base, proFormaNetIncome: null, proFormaShares: null, proFormaEps: null, epsChange: null,
      accretion: null, verdict: null, bridge: null,
      breakevenKind: 'insufficient', breakevenOfferPrice: null, breakevenSynergies: null,
    };
  }

  // Interest is deductible and synergies are taxed, so every adjustment
  // below the two net-income lines is after-tax.
  const adjustments = (deal.synergies - newInterest - forgoneInterest) * keep;
  const proFormaNetIncome = acquirer.netIncome + target.netIncome + adjustments;
  const proFormaShares = acquirer.sharesOutstanding + newSharesIssued;
  const proFormaEps = proFormaNetIncome / proFormaShares;
  const epsChange = proFormaEps - acquirerEps;

  // The change against a positive base. Its sign is the verdict; it is shown
  // as a percentage only if the pro-forma EPS has not gone below zero.
  const relative = acquirerEps > 0 ? proFormaEps / acquirerEps - 1 : null;
  const verdict: MnaResult['verdict'] =
    relative === null ? null
      : Math.abs(relative) < 0.0005 ? 'neutral'
      : relative > 0 ? 'accretive' : 'dilutive';
  const accretion = take('accretion',
    acquirerEps === 0 ? nd('The acquirer’s standalone EPS is zero, so there is nothing to divide by.')
      : relative === null ? nm('The acquirer’s standalone EPS is negative, so a percentage change from it would mislead.')
      : proFormaEps < 0 ? nm('The pro-forma EPS is negative. A fall from a profit to a loss is not usefully a percentage.')
      : { value: relative });

  // Attribution. Each term is measured at the PRO-FORMA share count so
  // the four add up to the actual EPS change; splitting the denominator
  // effect out as its own term is what makes the bridge reconcile.
  const bridge: EpsBridge = {
    targetEarnings: target.netIncome / proFormaShares,
    synergies: (deal.synergies * keep) / proFormaShares,
    financingCost: (-(newInterest + forgoneInterest) * keep) / proFormaShares,
    dilutionFromShares: acquirer.netIncome / proFormaShares - acquirerEps,
  };

  // ---- Breakeven offer price ----
  // Linear in the offer value V, so it solves in closed form. With
  //   m = pctStock / acquirerPrice        (new shares per unit of V)
  //   k = (debtRate*pctDebt + cashRate*pctCash) * keep   (after-tax cost per unit of V)
  //   G = targetNetIncome + synergies*keep               (what the target adds)
  //   D = acquirerEps*m + k                              (what each unit of V costs)
  // and acquirerEps * acquirerShares = acquirerNetIncome, the EPS change is
  // exactly (G - V*D) / proFormaShares. So it is zero at V* = G / D, and from
  // a positive standalone EPS (D >= 0) it is positive below V* and negative
  // above. The cases without a positive V* are those where G or D is not
  // positive (CALCULATION_SPEC §7.4).
  const m = price !== null && price > 0 ? deal.pctStock / price : 0;
  const k = (deal.debtRate * deal.pctDebt + deal.cashRate * deal.pctCash) * keep;
  const D = acquirerEps * m + k;
  const raw = target.netIncome + deal.synergies * keep;
  // A loss that synergies cancel exactly can leave a rounding crumb.
  const G = Math.abs(raw) <= 1e-12 * (Math.abs(target.netIncome) + Math.abs(deal.synergies * keep)) ? 0 : raw;
  let kind: BreakevenKind;
  let breakevenOfferPrice: number | null = null;
  if (!(acquirerEps > 0)) {
    kind = 'undefined';
    withheld.breakevenOfferPrice = nm('Breakeven holds a positive standalone EPS steady, and the acquirer has none.');
  } else if (D < -NO_COST) {
    kind = 'undefined';
    withheld.breakevenOfferPrice = nm('The financing cost is negative, which this model does not cover.');
  } else if (D <= NO_COST) {
    kind = G === 0 ? 'notUnique' : 'undefined';
    const free = 'This way of paying issues no shares and costs nothing after tax, so EPS does not depend on the offer price: ';
    withheld.breakevenOfferPrice = nd(free + (G === 0 ? 'EPS is unchanged at every offer.' : `every offer ${G > 0 ? 'raises' : 'lowers'} EPS by the same amount.`));
  } else if (G <= 0) {
    kind = 'notFeasible';
    withheld.breakevenOfferPrice = nm(`The target’s net income plus after-tax synergies is ${G === 0 ? 'zero' : 'negative'}, so every offer above zero lowers EPS.`);
  } else {
    kind = 'finite';
    breakevenOfferPrice = G / D / target.sharesOutstanding;
  }

  // ---- Breakeven synergies at the CURRENT offer price ----
  // From proFormaEps = acquirerEps:
  //   synergies = interestCost + (acquirerEps * newShares - targetNetIncome) / keep
  // A negative answer means the deal is already accretive with room to spare.
  const breakevenSynergies = take('breakevenSynergies',
    !(acquirerEps > 0) ? nm('Synergies needed hold a positive standalone EPS steady, and the acquirer has none.')
      : keep <= 0 ? nd('At a 100% tax rate no synergy reaches earnings.')
      : { value: newInterest + forgoneInterest + (acquirerEps * newSharesIssued - target.netIncome) / keep });

  return {
    ...base, proFormaNetIncome, proFormaShares, proFormaEps, epsChange,
    accretion, verdict, bridge,
    breakevenKind: kind, breakevenOfferPrice, breakevenSynergies,
  };
}
