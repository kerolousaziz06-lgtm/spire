// ============================================================
// economics/pricing.ts — price elasticity and a business's price (Phase 6A).
//
// A fictional coffee shop. Demand has constant price elasticity E (≤ 0):
//   Q(P) = Q0 · (P / P0)^E
// so a 1% price rise changes quantity by about E% everywhere on the curve.
// Revenue P·Q, contribution profit (P − variable cost)·Q, and operating
// profit = contribution − fixed costs when fixed costs are modeled. The
// elasticity is an assumption the student sets, not an estimate of any
// real business's demand, and nothing here is a pricing recommendation.
// ============================================================
import { available, compute, notDefined, range, type EconVariable, type Measure, type Outcome, type Values } from './core';

export type PricingInputs = {
  /** Price before the change, dollars per unit (> 0). */
  price0: number;
  /** Quantity sold at that price, units per week (> 0). */
  quantity0: number;
  /** Price change as a decimal (+0.10 = 10% higher). */
  priceChange: number;
  /** Constant price elasticity of demand (≤ 0). */
  elasticity: number;
  /** Variable cost per unit, dollars. */
  unitCost: number;
  /** Fixed costs per week, dollars. Used only when modeled. */
  fixedCosts: number;
  fixedCostsModeled: boolean;
};

export type PricingPoint = { price: number; quantity: number; revenue: number; contribution: number };

export type PricingSide = {
  price: number;
  quantity: number;
  revenue: number;
  /** (price − variable cost) × quantity. */
  contribution: number;
  /** Contribution − fixed costs: only when fixed costs are modeled. */
  operatingProfit: Measure;
};

export type PricingResult = {
  inputs: PricingInputs;
  before: PricingSide;
  after: PricingSide;
  /** Q1 / Q0 − 1 = (1 + price change)^E − 1. */
  quantityChange: number;
  revenueChange: number;
  contributionChange: number;
  /** How revenue responds to a price rise under this elasticity. */
  revenueRule: 'falls' | 'unchanged' | 'rises';
  curve: PricingPoint[];
  notices: string[];
};

/** Quantity demanded at a price under constant elasticity. */
export function demandAt(price: number, x: Pick<PricingInputs, 'price0' | 'quantity0' | 'elasticity'>): number {
  return x.quantity0 * Math.pow(price / x.price0, x.elasticity);
}

function side(price: number, x: PricingInputs): PricingSide {
  const quantity = demandAt(price, x);
  const contribution = (price - x.unitCost) * quantity;
  return {
    price, quantity, revenue: price * quantity, contribution,
    operatingProfit: x.fixedCostsModeled ? available(contribution - x.fixedCosts) : notDefined('Fixed costs are not modeled, so operating profit is not shown.'),
  };
}

export function pricingEffect(x: PricingInputs): PricingResult {
  const before = side(x.price0, x), after = side(x.price0 * (1 + x.priceChange), x);
  const notices: string[] = [];
  if (after.price < x.unitCost) notices.push('The new price is below the variable cost per unit, so every unit sold loses money before fixed costs.');
  if (Math.abs(x.priceChange) >= 0.3) notices.push('This is a large change. Constant elasticity is a simplification that may fit real demand poorly far from the starting price.');
  if (x.elasticity === 0) notices.push('With an elasticity of 0, quantity does not respond to price at all. Real demand is rarely like this over a wide range of prices.');
  const e = x.elasticity;
  return {
    inputs: x, before, after,
    quantityChange: after.quantity / before.quantity - 1,
    revenueChange: after.revenue - before.revenue,
    contributionChange: after.contribution - before.contribution,
    revenueRule: e > -1 ? 'rises' : e < -1 ? 'falls' : 'unchanged',
    curve: range(x.price0 * 0.5, x.price0 * 2, 61).map((p) => { const s = side(p, x); return { price: p, quantity: s.quantity, revenue: s.revenue, contribution: s.contribution }; }),
    notices,
  };
}

export const PRICING_VARIABLES: EconVariable[] = [
  { key: 'priceChange', label: 'Price change', unit: 'percent', min: -0.5, max: 1, step: 0.01, default: 0.1, primary: true,
    help: 'How much the shop changes the price of a coffee.' },
  { key: 'elasticity', label: 'Assumed price elasticity of demand', unit: 'elasticity', min: -5, max: 0, step: 0.05, default: -1.2, primary: true,
    help: 'How strongly quantity responds to a very small change in price. −1.2 means a 1% higher price sells about 1.2% fewer coffees. An assumption, not an estimate.' },
  { key: 'unitCost', label: 'Variable cost per coffee', unit: 'price', min: 0, max: 50, step: 0.05, default: 1.2, primary: true,
    help: 'Beans, milk, cup: costs that rise with each coffee sold.' },
  { key: 'price0', label: 'Starting price', unit: 'price', min: 0.5, max: 50, step: 0.05, default: 4, primary: false,
    help: 'Price per coffee before the change.' },
  { key: 'quantity0', label: 'Coffees sold per week at the starting price', unit: 'quantity', min: 1, max: 100000, step: 10, default: 1000, primary: false,
    help: 'The starting point the demand curve passes through.' },
  { key: 'fixedCosts', label: 'Fixed costs per week', unit: 'dollars', min: 0, max: 100000, step: 50, default: 1500, primary: false,
    help: 'Rent, salaried staff, equipment: costs that do not change with the number of coffees. Used only when fixed costs are included.' },
];

export function runPricing(values: Values, fixedCostsModeled: boolean): Outcome<PricingResult> {
  return compute(PRICING_VARIABLES, values, (v) => pricingEffect({
    price0: v.price0, quantity0: v.quantity0, priceChange: v.priceChange, elasticity: v.elasticity, unitCost: v.unitCost, fixedCosts: v.fixedCosts, fixedCostsModeled,
  }));
}

export const PRICING_ASSUMPTIONS = [
  'A fictional coffee shop with illustrative figures.',
  'Constant price elasticity: Q = Q0 × (P / P0)^E, so the same elasticity holds at every price. Real demand rarely has one elasticity over a wide range of prices.',
  'The elasticity is an assumption you set, not an estimate from data. Estimating it takes evidence about how customers actually respond.',
  'Only this shop’s own price changes: competitors, customer habits, quality and the time customers take to respond are held constant.',
  'Variable cost per coffee is constant; fixed costs do not change with the number of coffees.',
];

export const PRICING_DEFINITIONS = [
  'Price elasticity of demand: the percentage change in quantity demanded divided by the percentage change in price, for a very small change in price (point elasticity). Demand is called elastic when it is below −1 and inelastic when it is between −1 and 0.',
  'Larger price changes: the ratio of the two percentage changes is then no longer equal to the elasticity set here. The midpoint (arc) measure in many textbooks averages over a range; it is a different measure and is not used here.',
  'Revenue: price × quantity.',
  'Contribution profit: (price − variable cost per unit) × quantity, what is left to cover fixed costs.',
  'Operating profit: contribution profit − fixed costs. Net income is different again: it also deducts interest and income tax and includes other gains and losses, none of which is modeled here.',
];
