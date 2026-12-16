// ============================================================
// crashes.ts: ILLUSTRATIVE stress scenarios (deterministic).
//
// What these are (Phase 3H, CALCULATION_SPEC §2.12):
// - Hypothetical shocks loosely modelled on three well-known episodes.
//   The per-asset declines are round, unsourced numbers chosen to
//   illustrate each kind of shock. They are NOT market data and NOT a
//   replay of what any index did. Spire holds no licensed historical
//   series (PRODUCT_SPEC P5); if one is added, it becomes a separate
//   'historical' kind with its source shown.
// - The shock only. Each asset moves from its start to its assumed level
//   at the bottom over the stated months, along a smooth illustrative
//   curve (not observed monthly data). Nothing is assumed after the
//   bottom: no recovery, no further return. Before Phase 3H every asset
//   was then pushed back to at least +2% of its start, so "recovered" was
//   guaranteed by construction; that rule is gone.
// - Joint by construction: every asset reaches its bottom in the same
//   month. That is the clustering of bad years the normal-market
//   simulation does not produce; it is assumed here, not estimated.
// - Monthly observations; the portfolio follows the Settings rebalancing
//   convention (yearly rebalancing acts at month 12, 24, ...). Return
//   and volatility overrides in Settings do not apply.
// ============================================================
import { ASSET_BY_ID, type Asset, type Holding } from './assets';
import { maxDrawdown } from './montecarlo';
import type { Rebalancing } from './settings';

export type ScenarioKind = 'illustrative' | 'historical';

export type CrashEvent = {
  id: string;
  name: string;
  kind: ScenarioKind;
  /** The episode the shock is modelled on (for orientation, not a data window). */
  modelledOn: string;
  /** Months from the start to the assumed bottom; the scenario ends there. */
  months: number;
  blurb: string;
  // Assumed fall per category from start to bottom (0.55 = falls 55%;
  // negative = rises). Unsourced round numbers.
  declineByCategory: Record<Asset['category'], number>;
};

export const CRASH_EVENTS: CrashEvent[] = [
  {
    id: '2008',
    name: '2008-style financial crisis',
    kind: 'illustrative',
    modelledOn: 'Oct 2007 – Mar 2009',
    months: 17,
    blurb: 'A banking-crisis shock: stocks fall about 55% and real estate more, high-quality bonds dip slightly, gold edges up.',
    declineByCategory: { stock: 0.55, bond: 0.05, cashlike: 0.0, alt: 0.45 },
  },
  {
    id: '2020',
    name: '2020-style pandemic crash',
    kind: 'illustrative',
    modelledOn: 'Feb – Mar 2020',
    months: 1,
    blurb: 'A sudden one-month shock: stocks fall about a third, bonds barely move.',
    declineByCategory: { stock: 0.34, bond: 0.02, cashlike: 0.0, alt: 0.25 },
  },
  {
    id: '2022',
    name: '2022-style rate shock',
    kind: 'illustrative',
    modelledOn: 'Jan – Oct 2022',
    months: 10,
    blurb: 'An inflation and interest-rate shock in which stocks and bonds fall together.',
    declineByCategory: { stock: 0.25, bond: 0.15, cashlike: 0.0, alt: 0.28 },
  },
];

// Per-asset assumptions where an asset is set apart from its category.
// Unsourced, like the category values. Gold's negative value is a rise.
const ASSET_DECLINE_OVERRIDE: Record<string, Record<string, number>> = {
  gold:  { '2008': -0.05, '2020': 0.03, '2022': 0.00 },
  reits: { '2008': 0.68, '2020': 0.40, '2022': 0.28 },
  nasdaq:{ '2008': 0.54, '2020': 0.30, '2022': 0.33 },
  emerging: { '2008': 0.62, '2020': 0.34, '2022': 0.24 },
  hy_bonds: { '2008': 0.33, '2020': 0.20, '2022': 0.12 },
  tips:  { '2008': 0.02, '2020': 0.01, '2022': 0.12 },
};

/** The assumed change for one asset in one scenario (override, else its category). */
export function assetDecline(asset: Asset, event: CrashEvent): number {
  const o = ASSET_DECLINE_OVERRIDE[asset.id]?.[event.id];
  if (o !== undefined) return o;
  return event.declineByCategory[asset.category];
}

/** Value multiple of one asset at month m: 1 at the start, 1 − decline at
 *  the bottom, on an ease-in curve (falls accelerate). Illustrative shape. */
export function assetMultiple(decline: number, m: number, months: number): number {
  const t = months === 0 ? 1 : Math.min(1, m / months);
  return 1 - decline * t * t;
}

export type CrashResult = {
  event: CrashEvent;
  rebalancing: Rebalancing;
  startValue: number;
  path: { month: number; value: number }[]; // portfolio value each month
  troughValue: number;
  /** Fall from the starting value to the lowest month (0.32 = −32%). */
  troughDrop: number;
  /** Largest fall from any earlier peak, the start included, to a later month. */
  maxDrawdown: number;
  endValue: number;
  /** The assumption behind each held asset, for disclosure. */
  assets: { id: string; weight: number; decline: number }[];
};

/** Run a portfolio through one scenario. Deterministic. */
export function replayCrash(holdings: Holding[], event: CrashEvent, rebalancing: Rebalancing = 'annual'): CrashResult {
  const active = holdings.filter((h) => h.dollars > 0 && ASSET_BY_ID[h.assetId]);
  const startValue = active.reduce((s, h) => s + h.dollars, 0);
  if (startValue === 0) {
    return { event, rebalancing, startValue: 0, path: [{ month: 0, value: 0 }], troughValue: 0,
      troughDrop: 0, maxDrawdown: 0, endValue: 0, assets: [] };
  }
  const w = active.map((h) => h.dollars / startValue);
  const dec = active.map((h) => assetDecline(ASSET_BY_ID[h.assetId], event));
  const v = active.map((h) => h.dollars);
  const path = [{ month: 0, value: startValue }];
  for (let m = 1; m <= event.months; m++) {
    let total = 0;
    for (let a = 0; a < v.length; a++) {
      // This month's return of the asset: ratio of consecutive multiples.
      v[a] *= assetMultiple(dec[a], m, event.months) / assetMultiple(dec[a], m - 1, event.months);
      total += v[a];
    }
    if (rebalancing === 'annual' && m % 12 === 0) for (let a = 0; a < v.length; a++) v[a] = w[a] * total;
    path.push({ month: m, value: total });
  }
  const values = path.map((p) => p.value);
  const troughValue = Math.min(...values);
  return {
    event, rebalancing, startValue, path, troughValue,
    troughDrop: (startValue - troughValue) / startValue,
    maxDrawdown: maxDrawdown(values),
    endValue: values[values.length - 1],
    assets: active.map((h, a) => ({ id: h.assetId, weight: w[a], decline: dec[a] })),
  };
}
