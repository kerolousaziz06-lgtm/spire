// ============================================================
// settings.ts — the assumptions the engines run on, made visible.
//
// The point of this file is not preferences. It is that the engines were
// full of numbers presented as facts: a 2% risk-free rate buried in
// risk.ts and an expected return and volatility for all 13
// assets. Those are ASSUMPTIONS. Exposing them is what lets the app say
// "these are my documented inputs, and here is what happens if you
// disagree" instead of asking to be taken on faith.
//
// Threading, not globals. Every engine takes an optional `assumptions`
// argument defaulting to DEFAULT_ASSUMPTIONS, so the pure functions stay
// pure and `npm run verify:math` produces bit-identical output at
// defaults. A module-level mutable config would have been less typing and
// exactly the kind of hidden state that let the correlation bug live.
// ============================================================
import type { AssetOverrides, AssetStats } from './assets';

// ---- Return distribution and rebalancing (Phase 3G) ----------------
// Fat-tail severity used to set the degrees of freedom of Student-t log
// returns. An exponentiated Student-t has no finite expected value, so no
// drift could make its mean simple return equal the stated expected return
// (CALCULATION_SPEC §2.4). Phase 3G simulates a lognormal baseline only;
// a finite-moment heavy-tailed model is recorded as a future improvement.
// The saved value is still read, so old settings load, but it changes
// nothing.
export type TailSeverity = 'severe' | 'realistic' | 'mild' | 'none';
export const TAIL_SEVERITIES: readonly TailSeverity[] = ['severe', 'realistic', 'mild', 'none'];

export const DISTRIBUTION_NOTE =
  'Annual log returns are normal (a lognormal model), calibrated so each asset\'s average simple annual return equals its expected return. '
  + 'Real markets have fatter tails and crashes that hit many assets at once; this model has neither, so it understates the chance of extreme years. '
  + 'Use the crash replays for those.';

// How the simulated portfolio is managed. Annual: back to the starting
// weights at each year-end (no costs or taxes). Buy-and-hold: never
// traded, so weights drift toward whatever grew.
export type Rebalancing = 'annual' | 'buyhold';
export const REBALANCING_LABEL: Record<Rebalancing, string> = { annual: 'Rebalance yearly', buyhold: 'Buy and hold' };

// ---- Display --------------------------------------------------------
export type Units = 'billions' | 'millions' | 'thousands';
export type NumberFormat = 'us' | 'eu';

export const UNIT_SUFFIX: Record<Units, string> = {
  billions: 'B',
  millions: 'M',
  thousands: 'K',
};

// How many actual dollars one displayed unit represents. Used ONLY when
// importing figures from a source whose unit is known -- EDGAR reports in
// actual dollars -- so they can be expressed in whatever unit the user is
// working in. Hand-typed figures are never rescaled: the suffix stays a
// label, and the user decides what it labels.
export const UNIT_DIVISOR: Record<Units, number> = {
  billions: 1_000_000_000,
  millions: 1_000_000,
  thousands: 1_000,
};

export const UNIT_LOCALE: Record<NumberFormat, string> = {
  us: 'en-US',   // 1,234.56
  eu: 'de-DE',   // 1.234,56
};

// ---- The whole settings object --------------------------------------
export type Assumptions = {
  riskFreeRate: number;
  /** Retired in Phase 3G: read for compatibility, ignored. */
  tailSeverity: TailSeverity;
  rebalancing: Rebalancing;
  /** Annual inflation, constant. Converts between nominal and today's dollars (Phase 3H). */
  inflation: number;
  defaultNumPaths: number;
  assetOverrides: AssetOverrides;
};

export type DisplaySettings = {
  units: Units;
  numberFormat: NumberFormat;
  currencySymbol: string;
  reduceMotion: boolean;
};

export type Settings = {
  assumptions: Assumptions;
  display: DisplaySettings;
};

/** Nominal (future) dollars or today's dollars. Display only: switching
 *  never changes the simulated scenario. */
export type ValueBasis = 'nominal' | 'real';
export const BASIS_LABEL: Record<ValueBasis, string> = { nominal: 'Nominal', real: "Today's dollars" };

/** Default inflation and its source (PRODUCT_SPEC P1). The 2% is the
 *  Federal Reserve's stated longer-run goal for PCE inflation, a target
 *  rather than a forecast. Editable in Settings. */
export const INFLATION_NOTE =
  "2% by default: the Federal Reserve's stated longer-run inflation goal (a target, not a forecast). " +
  'Used to show values in today\'s dollars and the chance of losing purchasing power; it never changes the simulated returns.';

export const DEFAULT_ASSUMPTIONS: Assumptions = {
  // Was hardcoded in risk.ts. It feeds the Sharpe ratio, so it moves
  // every risk verdict in MonteVue.
  riskFreeRate: 0.02,
  tailSeverity: 'realistic',
  rebalancing: 'annual',
  inflation: 0.02,
  defaultNumPaths: 5000,
  assetOverrides: {},
};

export const DEFAULT_DISPLAY: DisplaySettings = {
  units: 'billions',
  numberFormat: 'us',
  currencySymbol: '$',
  reduceMotion: false,
};

export const DEFAULT_SETTINGS: Settings = {
  assumptions: DEFAULT_ASSUMPTIONS,
  display: DEFAULT_DISPLAY,
};

/** "Reset to defaults" in Settings: exactly the assumptions its description
 *  lists. Units, number format, currency symbol, reduced motion and the
 *  retired tail severity are the user's own and stay (Phase 6C.2A.2). */
export function resetAssumptions(s: Settings): Settings {
  const { riskFreeRate, inflation, rebalancing, defaultNumPaths } = DEFAULT_ASSUMPTIONS;
  return { ...s, assumptions: { ...s.assumptions, riskFreeRate, inflation, rebalancing, defaultNumPaths, assetOverrides: {} } };
}

// ---- Bounds ---------------------------------------------------------
// Not decoration. A volatility of 0 divides by zero in the Sharpe ratio,
// and a negative one is meaningless; both would produce a confidently
// wrong number, which is the failure mode this project keeps hitting.
export const BOUNDS = {
  riskFreeRate: { min: -0.02, max: 0.15 },
  inflation: { min: -0.02, max: 0.15 },
  expReturn: { min: -0.20, max: 0.30 },
  volatility: { min: 0.001, max: 1.0 },
} as const;

export const PATH_CHOICES = [1000, 5000, 10000] as const;

export function clamp(v: number, { min, max }: { min: number; max: number }): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

/** The overrides with one figure set, or removed (null): the asset then uses its built-in value. An asset with none left has no entry. */
export function withAssetOverride(all: AssetOverrides, id: string, key: keyof AssetStats, value: number | null): AssetOverrides {
  const { [id]: was, ...others } = all;
  const { [key]: _, ...rest } = was ?? {};
  const entry = value === null ? rest : { ...was, [key]: value };
  if (Object.keys(entry).length === 0) return others;
  return { ...all, [id]: entry };
}

// ---- Persistence reviver --------------------------------------------
// Same contract as the other revivers in persist.ts: prove the shape or
// return null. A stored setting that reaches an engine unchecked is a
// slower version of the same bug as a stored company figure.
export function reviveSettings(raw: unknown, fallback: Settings): Settings | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const a = (r.assumptions ?? {}) as Record<string, unknown>;
  const d = (r.display ?? {}) as Record<string, unknown>;

  const num = (v: unknown, def: number, b?: { min: number; max: number }) =>
    typeof v === 'number' && Number.isFinite(v) ? (b ? clamp(v, b) : v) : def;

  const overrides: AssetOverrides = {};
  const src = a.assetOverrides;
  if (src && typeof src === 'object' && !Array.isArray(src)) {
    for (const [id, o] of Object.entries(src as Record<string, unknown>)) {
      if (!o || typeof o !== 'object') continue;
      const oo = o as Record<string, unknown>;
      const entry: { expReturn?: number; volatility?: number } = {};
      if (typeof oo.expReturn === 'number' && Number.isFinite(oo.expReturn)) {
        entry.expReturn = clamp(oo.expReturn, BOUNDS.expReturn);
      }
      if (typeof oo.volatility === 'number' && Number.isFinite(oo.volatility)) {
        entry.volatility = clamp(oo.volatility, BOUNDS.volatility);
      }
      if (Object.keys(entry).length > 0) overrides[id] = entry;
    }
  }

  const severity = (a.tailSeverity as TailSeverity);
  const units = d.units as Units;
  const fmt = d.numberFormat as NumberFormat;

  return {
    assumptions: {
      riskFreeRate: num(a.riskFreeRate, fallback.assumptions.riskFreeRate, BOUNDS.riskFreeRate),
      tailSeverity: TAIL_SEVERITIES.includes(severity) ? severity : fallback.assumptions.tailSeverity,
      inflation: num(a.inflation, fallback.assumptions.inflation ?? DEFAULT_ASSUMPTIONS.inflation, BOUNDS.inflation),
      rebalancing: a.rebalancing === 'annual' || a.rebalancing === 'buyhold' ? a.rebalancing : fallback.assumptions.rebalancing ?? 'annual',
      defaultNumPaths: (PATH_CHOICES as readonly number[]).includes(num(a.defaultNumPaths, -1))
        ? (a.defaultNumPaths as number)
        : fallback.assumptions.defaultNumPaths,
      assetOverrides: overrides,
    },
    display: {
      units: units in UNIT_SUFFIX ? units : fallback.display.units,
      numberFormat: fmt in UNIT_LOCALE ? fmt : fallback.display.numberFormat,
      currencySymbol:
        typeof d.currencySymbol === 'string' && d.currencySymbol.length > 0 && d.currencySymbol.length <= 3
          ? d.currencySymbol
          : fallback.display.currencySymbol,
      reduceMotion: typeof d.reduceMotion === 'boolean' ? d.reduceMotion : fallback.display.reduceMotion,
    },
  };
}
