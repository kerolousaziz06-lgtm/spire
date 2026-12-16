// ============================================================
// money.ts -- Accounting Lab monetary precision and rounding policy.
//
// Policy (ACCOUNTING_LAB_SPEC §8 "Money is stored in integer cents"; the
// as-built rules are in §10.3):
//
//   1. Every stored amount is an integer number of cents (a JavaScript
//      safe integer). Equality is exact; no tolerance is ever used.
//   2. A dollar value from outside the engine is converted once, by
//      toCents(), rounding half away from zero to the nearest cent.
//   3. A derived amount (a fraction of an amount, or an amount times a
//      rate) is computed exactly in integer arithmetic and rounded once,
//      half away from zero, to the cent, where it becomes a journal line.
//      It is never rounded again: every total is an exact integer sum.
//   4. A rate is held as an integer number of parts per million
//      (0.21 -> 210,000), i.e. to six decimal places.
//   5. A single journal line may not exceed MAX_LINE_CENTS, and every
//      balance and total must stay a safe integer; anything larger is
//      rejected rather than silently losing precision.
//
// Negative amounts are ordinary values here: the policy is symmetric
// (half away from zero on both sides). Whether a negative amount is
// acceptable is a transaction rule, decided elsewhere.
// ============================================================

/** An integer number of cents. A type alias for readability, not a brand. */
export type Cents = number;

/** Largest amount one journal line may carry: 10 trillion dollars. */
export const MAX_LINE_CENTS: Cents = 1_000_000_000_000_000;

/** Parts per million: the fixed-point scale for rates. */
export const RATE_SCALE = 1_000_000;

export function isCents(x: unknown): x is Cents {
  return typeof x === 'number' && Number.isSafeInteger(x);
}

/**
 * Round half away from zero. `x` is first reduced to 15 significant digits,
 * which removes binary representation noise (1.005 * 100 is
 * 100.49999999999999 in floating point; the user typed 100.5).
 */
function roundHalfAwayFromZero(x: number): number {
  const clean = Number(Math.abs(x).toPrecision(15));
  const r = Math.floor(clean + 0.5);
  return x < 0 ? -r : r;
}

/**
 * Dollars to cents, half away from zero. Returns null for a non-finite
 * input or a result outside the safe-integer range.
 */
export function toCents(dollars: number): Cents | null {
  if (typeof dollars !== 'number' || !Number.isFinite(dollars)) return null;
  const c = roundHalfAwayFromZero(dollars * 100);
  if (!Number.isSafeInteger(c)) return null;
  return c === 0 ? 0 : c; // never -0
}

/** Cents to dollars, for display only. Never feed the result back into the engine. */
export function fromCents(cents: Cents): number {
  return cents / 100;
}

/**
 * Exact integer division rounded half away from zero: round(num / den).
 * BigInt arithmetic, so products far beyond 2^53 stay exact.
 */
export function divRoundHalfAwayFromZero(num: bigint, den: bigint): bigint {
  if (den === 0n) throw new RangeError('division by zero');
  if (den < 0n) { num = -num; den = -den; }
  const neg = num < 0n;
  const a = neg ? -num : num;
  let q = a / den;
  const r = a % den;
  if (2n * r >= den) q += 1n;
  return neg ? -q : q;
}

/**
 * A decimal rate (0.21) to parts per million (210,000), half away from
 * zero. Returns null for a non-finite rate.
 */
export function rateToPpm(rate: number): number | null {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return null;
  const p = roundHalfAwayFromZero(rate * RATE_SCALE);
  return Number.isSafeInteger(p) ? (p === 0 ? 0 : p) : null;
}

/** amount × rate, rounded once, half away from zero, to the cent. */
export function applyRatePpm(amount: Cents, ppm: number): Cents {
  const v = divRoundHalfAwayFromZero(BigInt(amount) * BigInt(ppm), BigInt(RATE_SCALE));
  const n = Number(v);
  return n === 0 ? 0 : n;
}

/** amount × numerator ÷ denominator, rounded once, half away from zero, to the cent. */
export function prorate(amount: Cents, numerator: number, denominator: number): Cents {
  const v = divRoundHalfAwayFromZero(BigInt(amount) * BigInt(numerator), BigInt(denominator));
  const n = Number(v);
  return n === 0 ? 0 : n;
}

/**
 * Deterministic display of cents as dollars ("-1,234.56"), independent of
 * the runtime locale. Used in engine messages; the interface has its own
 * formatter.
 */
export function formatCents(cents: Cents): string {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = String(abs % 100).padStart(2, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}
