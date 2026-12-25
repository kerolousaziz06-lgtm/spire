// ============================================================
// economics/core.ts — shared rules of the Economics Playground (Phase 6A).
//
// Pure: no React, no storage, no network. Every experiment declares its
// adjustable inputs as variables with units and bounds, is validated before
// anything is computed, and returns exact figures; rounding happens only
// when a figure is formatted for the screen. Units are fixed across the
// engine: money in dollars, rates and shares as decimal fractions
// (0.05 = 5%), rate changes in basis points only at the edge (bpToRate),
// time in whole years.
// ============================================================

export type Unit =
  | 'dollars'          // plain dollars
  | 'millions'         // dollars, entered and shown in millions (the engine receives dollars)
  | 'percent'          // a decimal fraction shown as a percentage
  | 'bp'               // basis points: 1 bp = 0.01 percentage point = 0.0001
  | 'years'
  | 'quantity'         // units of a good
  | 'price'            // dollars per unit
  | 'elasticity';      // unit-free: percentage changes compared for a very small price change

export type EconVariable = {
  key: string;
  label: string;
  unit: Unit;
  /** Bounds in stored units (a percentage is stored as a fraction). */
  min: number;
  max: number;
  /** Slider step in stored units. Typed values need not sit on a step. */
  step: number;
  default: number;
  /** Whole numbers only (years). */
  integer?: boolean;
  /** Shown first; the rest sit behind "More assumptions". */
  primary: boolean;
  help: string;
};

export type Values = Record<string, number>;
export type Errors = Record<string, string>;

/** Exactly representable basis-point conversion: 25 bp → 0.0025. */
export const bpToRate = (bp: number): number => bp / 10000;
export const rateToBp = (rate: number): number => rate * 10000;

/** A figure that may have no defined value (product principle 2: never substitute zero). */
export type Measure =
  | { state: 'available'; value: number }
  | { state: 'nd'; value: null; reason: string };

export const available = (value: number): Measure => ({ state: 'available', value });
export const notDefined = (reason: string): Measure => ({ state: 'nd', value: null, reason });

/** The defaults of a list of variables. */
export function defaultsOf(vars: EconVariable[]): Values {
  return Object.fromEntries(vars.map((v) => [v.key, v.default]));
}

/** How a bound reads in an error message, in the unit the student types. */
export function fmtBound(v: EconVariable, x: number): string {
  // A typographic minus, before any currency sign: −500 bp, −$15, −5%.
  const sign = x < 0 ? '−' : '', n = Math.abs(x);
  switch (v.unit) {
    case 'percent': return `${sign}${trimNumber(n * 100)}%`;
    case 'bp': return `${sign}${trimNumber(n)} bp`;
    case 'millions': return `${sign}$${trimNumber(n)} million`;
    case 'dollars': case 'price': return `${sign}$${trimNumber(n)}`;
    case 'years': return `${sign}${trimNumber(n)} years`;
    default: return `${sign}${trimNumber(n)}`;
  }
}

/** A number without float noise (0.1 + 0.2 shows as 0.3), for messages and fields. */
export function trimNumber(x: number): string {
  return String(Number(x.toPrecision(12)));
}

/**
 * Every value must be a finite number inside its bounds (and whole where required). A missing value is an
 * error, never filled in silently. Returns one message per invalid key; an empty object means valid.
 */
export function validate(vars: EconVariable[], values: Values): Errors {
  const errors: Errors = {};
  for (const v of vars) {
    const x = values[v.key];
    if (typeof x !== 'number' || !Number.isFinite(x)) { errors[v.key] = `${v.label} needs a number.`; continue; }
    if (x < v.min || x > v.max) { errors[v.key] = `${v.label} must be between ${fmtBound(v, v.min)} and ${fmtBound(v, v.max)}.`; continue; }
    if (v.integer && !Number.isInteger(x)) errors[v.key] = `${v.label} must be a whole number.`;
  }
  return errors;
}

/** The result of an experiment: computed only from valid inputs. */
export type Outcome<T> = { ok: true; result: T } | { ok: false; errors: Errors };

export function compute<T>(vars: EconVariable[], values: Values, run: (v: Values) => T): Outcome<T> {
  const errors = validate(vars, values);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, result: run(values) };
}

/** Evenly spaced points from `from` to `to` inclusive (exact ends). */
export function range(from: number, to: number, count: number): number[] {
  if (count < 2) return [from];
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? to : from + ((to - from) * i) / (count - 1)));
}

/** True when every number reachable in a value is finite (used by the verification suite and as a guard). */
export function allFinite(x: unknown): boolean {
  if (typeof x === 'number') return Number.isFinite(x);
  if (Array.isArray(x)) return x.every(allFinite);
  if (x && typeof x === 'object') return Object.values(x).every(allFinite);
  return true;
}
