// ============================================================
// economics/market.ts — supply and demand in a competitive market (Phase 6A).
//
// Linear curves, quantity as a function of price:
//   demand  Qd(P) = a − b·P   (b > 0: buyers want less at a higher price)
//   supply  Qs(P) = c + d·P   (d > 0: sellers offer more at a higher price)
// Quantities cannot be negative, so demand is zero above its choke price
// a/b and supply is zero below its minimum price −c/d; that is the model's
// domain, stated on screen, not a clamp on a solution. The equilibrium
// P* = (a − c)/(b + d), Q* = a − b·P* is reported only when both are
// positive; otherwise the engine says which condition fails instead of
// inventing an equilibrium.
//
// A shifter changes a or c (the quantity at every price): a shift of the
// curve. Changing the price looked at moves along both curves.
// ============================================================
import { compute, type EconVariable, type Outcome, type Values } from './core';

export type Market = {
  /** Quantity demanded at a price of zero. */
  demandIntercept: number;
  /** Fall in quantity demanded per $1 rise in price (> 0). */
  demandSlope: number;
  /** Quantity supplied at a price of zero (may be negative: sellers then need a positive price before offering any). */
  supplyIntercept: number;
  /** Rise in quantity supplied per $1 rise in price (> 0). */
  supplySlope: number;
};

export type Equilibrium =
  | { kind: 'interior'; price: number; quantity: number }
  | { kind: 'noPositivePrice'; price: number; reason: string }
  | { kind: 'noTrade'; chokePrice: number; minimumSupplyPrice: number; reason: string };

/** Quantity demanded at a price: a − bP, and zero above the choke price. */
export function quantityDemanded(m: Market, price: number): number {
  return Math.max(0, m.demandIntercept - m.demandSlope * price);
}
/** Quantity supplied at a price: c + dP, and zero below the minimum supply price. */
export function quantitySupplied(m: Market, price: number): number {
  return Math.max(0, m.supplyIntercept + m.supplySlope * price);
}
/** The price above which buyers want nothing (a / b). */
export const chokePrice = (m: Market): number => m.demandIntercept / m.demandSlope;
/** The price below which sellers offer nothing (−c / d; 0 or less when sellers offer some even at a zero price). */
export const minimumSupplyPrice = (m: Market): number => -m.supplyIntercept / m.supplySlope;

const fmt = (x: number) => (Math.round(x * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
const usd = (x: number) => `${x < 0 ? '−' : ''}$${fmt(Math.abs(x))}`;

export function equilibrium(m: Market): Equilibrium {
  const price = (m.demandIntercept - m.supplyIntercept) / (m.demandSlope + m.supplySlope);
  const quantity = m.demandIntercept - m.demandSlope * price;
  if (price > 0 && quantity > 0) return { kind: 'interior', price, quantity };
  if (price <= 0) {
    return { kind: 'noPositivePrice', price,
      reason: `Even at a price of $0, sellers would offer ${fmt(quantitySupplied(m, 0))} units while buyers want ${fmt(quantityDemanded(m, 0))}. The lines meet at a price of ${usd(price)}, which is not a valid price, so this model has no equilibrium at a positive price.` };
  }
  return { kind: 'noTrade', chokePrice: chokePrice(m), minimumSupplyPrice: minimumSupplyPrice(m),
    reason: `The highest price any buyer would pay (${usd(chokePrice(m))}) is not above the lowest price at which sellers offer anything (${usd(minimumSupplyPrice(m))}), so no units would trade. The lines meet at a negative quantity, which is not a valid quantity.` };
}

export type AtPrice = { price: number; demanded: number; supplied: number; shortage: number; surplus: number };

/** What happens at a price the student picks: a shortage when buyers want more than sellers offer, a surplus otherwise. */
export function atPrice(m: Market, price: number): AtPrice {
  const demanded = quantityDemanded(m, price), supplied = quantitySupplied(m, price);
  return { price, demanded, supplied, shortage: Math.max(0, demanded - supplied), surplus: Math.max(0, supplied - demanded) };
}

/** Points of a curve inside its valid domain (quantity ≥ 0, 0 ≤ price ≤ maxPrice), for the chart. */
export function curvePoints(m: Market, side: 'demand' | 'supply', maxPrice: number): { price: number; quantity: number }[] {
  if (side === 'demand') {
    const top = Math.min(maxPrice, chokePrice(m));
    if (top < 0) return [];
    return [{ price: 0, quantity: quantityDemanded(m, 0) }, { price: top, quantity: m.demandIntercept - m.demandSlope * top }];
  }
  const bottom = Math.max(0, minimumSupplyPrice(m));
  if (bottom > maxPrice) return [];
  return [{ price: bottom, quantity: m.supplyIntercept + m.supplySlope * bottom }, { price: maxPrice, quantity: m.supplyIntercept + m.supplySlope * maxPrice }];
}

export const MARKET_BASE: Market = { demandIntercept: 120, demandSlope: 2, supplyIntercept: -20, supplySlope: 2 };

export const MARKET_VARIABLES: EconVariable[] = [
  { key: 'demandShift', label: 'Demand shift', unit: 'quantity', min: -100, max: 100, step: 1, default: 0, primary: true,
    help: 'Change in the quantity buyers want at every price, for a reason other than this good’s price (incomes, tastes, the price of a substitute). Moves the whole demand curve.' },
  { key: 'supplyShift', label: 'Supply shift', unit: 'quantity', min: -100, max: 100, step: 1, default: 0, primary: true,
    help: 'Change in the quantity sellers offer at every price, for a reason other than this good’s price (input costs, technology, the number of sellers). Moves the whole supply curve.' },
  { key: 'price', label: 'Price to look at', unit: 'price', min: 0, max: 100, step: 0.5, default: 25, primary: true,
    help: 'Changing the price moves along both curves; it does not shift them. Shows the shortage or surplus at that price.' },
  { key: 'demandSlope', label: 'Demand: fall in quantity per $1', unit: 'quantity', min: 0.25, max: 10, step: 0.25, default: MARKET_BASE.demandSlope, primary: false,
    help: 'How strongly buyers respond to price (the slope b of Qd = a − bP).' },
  { key: 'supplySlope', label: 'Supply: rise in quantity per $1', unit: 'quantity', min: 0.25, max: 10, step: 0.25, default: MARKET_BASE.supplySlope, primary: false,
    help: 'How strongly sellers respond to price (the slope d of Qs = c + dP).' },
];

export const MARKET_MAX_PRICE = 100;

export type MarketResult = {
  before: Market; after: Market;
  eqBefore: Equilibrium; eqAfter: Equilibrium;
  /** Change in equilibrium price and quantity, only when both equilibria exist. */
  change: { price: number; quantity: number } | null;
  /** Movement along the curves: the chosen price on the changed curves. */
  at: AtPrice;
  shifted: { demand: boolean; supply: boolean };
};

export function marketOf(v: Values): { before: Market; after: Market } {
  const before: Market = { demandIntercept: MARKET_BASE.demandIntercept, demandSlope: v.demandSlope, supplyIntercept: MARKET_BASE.supplyIntercept, supplySlope: v.supplySlope };
  const after: Market = { ...before, demandIntercept: before.demandIntercept + v.demandShift, supplyIntercept: before.supplyIntercept + v.supplyShift };
  return { before, after };
}

export function runMarket(values: Values): Outcome<MarketResult> {
  return compute(MARKET_VARIABLES, values, (v) => {
    const { before, after } = marketOf(v);
    const eqBefore = equilibrium(before), eqAfter = equilibrium(after);
    const change = eqBefore.kind === 'interior' && eqAfter.kind === 'interior' ? { price: eqAfter.price - eqBefore.price, quantity: eqAfter.quantity - eqBefore.quantity } : null;
    return { before, after, eqBefore, eqAfter, change, at: atPrice(after, v.price), shifted: { demand: v.demandShift !== 0, supply: v.supplyShift !== 0 } };
  });
}

export const MARKET_ASSUMPTIONS = [
  'A competitive market: many buyers and sellers, an identical good, and no one able to set the price.',
  'Straight-line demand and supply, Qd = a − bP and Qs = c + dP, with illustrative numbers: before any shift, Qd = 120 − 2P and Qs = −20 + 2P (units per week, price in dollars).',
  'Quantities cannot be negative: demand is zero above the price at which it reaches zero, and supply is zero below the price at which sellers start to offer any.',
  'The equilibrium is where the quantities are equal; the model says nothing about how quickly a real market gets there.',
  'A shift changes the quantity at every price by the same amount, keeping the slope. Real shifts can also change slopes.',
  'One market in isolation: no effects on other markets, no taxes, price controls or time.',
];

export const MARKET_DEFINITIONS = [
  'Movement along a curve: a change in the good’s own price changes the quantity demanded or supplied. The curves stay where they are.',
  'Shift of a curve: something other than the good’s own price changes the quantity at every price, so the whole curve moves.',
  'Equilibrium: the price at which the quantity demanded equals the quantity supplied.',
  'Shortage: at a price below equilibrium, buyers want more than sellers offer. Surplus: at a price above it, sellers offer more than buyers want.',
];
