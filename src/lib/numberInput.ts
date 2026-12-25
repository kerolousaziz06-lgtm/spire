// ============================================================
// numberInput.ts — reading a number the user typed (CALCULATION_SPEC §8.1).
//
// Parsing follows the Number format setting and never guesses from the
// string. The old Vantage parser treated whichever separator came LAST as
// the decimal mark, so a pasted "331,839" became 331.839 (a 1,000x error)
// and "(4,200)" became +4.2. The old money parser dropped every character
// that was not a digit or a dot, so "-1,500" became +1500, "1.2.3" became
// 1.2 and "abc" became 0.
//
// Rules, `us` format (`eu` swaps the two marks):
//   - surrounding spaces, one currency symbol and a sign are allowed:
//     "1500", "1,500", "1,500.00", "$1,500", "-1,500", "-$1,500", "$-1,500";
//   - a value in parentheses is negative: "(4,200)" is -4200;
//   - thousands separators must group exactly three digits;
//   - one decimal mark at most; no letters, exponents or spaces in the digits;
//   - "%" only in a percentage field, a currency symbol only outside one.
//
// The result says which of four things the text is, so a caller can tell
// an empty field from an entered zero, and a half-typed number ("1,2" on
// the way to "1,250") from a mistake ("1,2345"). Nothing here coerces to 0.
//
// Field rules (may this be negative? zero?) are NOT parsing. They live in
// the validators below and are chosen per field by the caller.
// ============================================================

import type { NumberFormat } from './settings';
export type { NumberFormat };

export type ParseResult =
  | { kind: 'empty' }
  | { kind: 'value'; value: number }
  /** A prefix of a valid number: fine while typing, not a value yet. */
  | { kind: 'partial' }
  | { kind: 'invalid'; message: string };

export type ParseOptions = {
  format?: NumberFormat;
  /** Percentage field: accepts a trailing "%", rejects a currency symbol.
   *  The value returned is the number as typed (7.5 for "7.5%"). */
  percent?: boolean;
  /** The Display setting's symbol, accepted in addition to $ € £ ¥. */
  currency?: string;
};

const SPACES = /[\s   ]+/g;
const COMMON_CURRENCIES = ['$', '€', '£', '¥'];
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function grammar(format: NumberFormat, percent: boolean, currency: string): RegExp {
  const [group, dec] = format === 'us' ? [',', '\\.'] : ['\\.', ','];
  const body = `(?:\\d{1,3}(?:${group}\\d{3})+|\\d+)(?:${dec}\\d*)?|${dec}\\d+`;
  const sign = '[+\\-−]';
  const cur = percent
    ? null
    : [...new Set([...COMMON_CURRENCIES, currency].filter((c) => c && c.length <= 3))]
        .map(escape).join('|');
  const curPart = cur ? `(?:(?<cur>${cur})\\s*)?` : '';
  return new RegExp(
    `^(?<open>\\()?\\s*(?:(?<sign1>${sign})\\s*)?${curPart}(?:(?<sign2>${sign})\\s*)?` +
    `(?<body>${body})\\s*(?<pct>%)?\\s*(?<close>\\))?$`,
  );
}

function strictParse(s: string, o: Required<ParseOptions>): number | null {
  const m = grammar(o.format, o.percent, o.currency).exec(s);
  if (!m?.groups) return null;
  const g = m.groups;
  if (!!g.open !== !!g.close) return null;            // "(4,200" or "4,200)"
  if (g.sign1 && g.sign2) return null;                // "--5", "-$-5"
  if (g.open && (g.sign1 || g.sign2)) return null;    // "(-5)": one way to say negative
  if (g.pct && !o.percent) return null;
  const negative = !!g.open || g.sign1 === '-' || g.sign1 === '−'
    || g.sign2 === '-' || g.sign2 === '−';
  const [group, dec] = o.format === 'us' ? [',', '.'] : ['.', ','];
  const plain = g.body.split(group).join('').replace(dec, '.');
  const n = Number(plain.endsWith('.') ? plain.slice(0, -1) : plain);
  if (!Number.isFinite(n)) return null;               // e.g. 400 digits
  return negative ? (n === 0 ? 0 : -n) : n;
}

// A string is a partial entry when some short ending would make it valid:
// "1,2" + "00", "(4,200" + ")", "-" + "0", "$" + "0", "." + "0".
const COMPLETIONS = ['0', '00', '000', ')', '0)', '00)', '000)'];

export function parseNumber(raw: string, opts: ParseOptions = {}): ParseResult {
  const o: Required<ParseOptions> = {
    format: opts.format ?? 'us',
    percent: opts.percent ?? false,
    currency: opts.currency ?? '$',
  };
  const s = raw.replace(SPACES, ' ').trim();
  if (s === '') return { kind: 'empty' };
  const v = strictParse(s, o);
  if (v !== null) return { kind: 'value', value: v };
  if (COMPLETIONS.some((c) => strictParse(s + c, o) !== null)) return { kind: 'partial' };
  return { kind: 'invalid', message: formatHint(o.format, o.percent) };
}

/** The same, for a finished entry (on blur, or a pasted value): a
 *  half-typed number is not a number. */
export function parseFinal(raw: string, opts: ParseOptions = {}): ParseResult {
  const r = parseNumber(raw, opts);
  return r.kind === 'partial'
    ? { kind: 'invalid', message: formatHint(opts.format ?? 'us', opts.percent ?? false) }
    : r;
}

export function formatHint(format: NumberFormat, percent = false): string {
  const eg = format === 'us' ? (percent ? '7.5' : '1,234.5') : (percent ? '7,5' : '1.234,5');
  return `Couldn't read this number. Use ${eg} format.`;
}

/**
 * The text a field shows when it is focused for editing: the stored value,
 * ungrouped, in the active format, at full precision. It has to parse back
 * to the same number, so it never uses an exponent or rounds.
 */
export function editString(n: number, format: NumberFormat = 'us'): string {
  if (!Number.isFinite(n)) return '';
  const s = n.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 15 });
  return format === 'us' ? s : s.replace('.', ',');
}

// ---- Field rules ----------------------------------------------------
// Each returns a message, or null when the value is acceptable. Kept apart
// from parsing: "-1,500" is a well-formed number whether or not the field
// it was typed into allows a negative.
export type Validator = (v: number) => string | null;

export const anySign: Validator = () => null;
export const nonNegative: Validator = (v) => (v < 0 ? 'Cannot be negative.' : null);
export const positive: Validator = (v) => (v <= 0 ? 'Must be greater than zero.' : null);
/** For a fraction stored as a decimal and shown as a percentage. */
export const fractionBetween = (min: number, max: number): Validator => (v) =>
  v < min || v > max
    ? `Must be between ${+(min * 100).toFixed(4)}% and ${+(max * 100).toFixed(4)}%.`
    : null;

/**
 * What a field should do with what was typed, in one place, so every input
 * behaves the same way:
 *   commit   the value to store (null = cleared, where clearing is allowed)
 *   wait     a partial entry, or an empty required field while typing:
 *            keep the stored value, say nothing yet
 *   reject   keep the stored value and show the message
 * `percent` converts between the displayed percentage and the stored
 * decimal: "7.5" is stored as 0.075.
 */
export type Decision =
  | { action: 'commit'; value: number | null }
  | { action: 'wait' }
  | { action: 'reject'; message: string };

export function decide(
  raw: string,
  opts: ParseOptions & { allowEmpty?: boolean; validate?: Validator; final?: boolean },
): Decision {
  const r = (opts.final ? parseFinal : parseNumber)(raw, opts);
  switch (r.kind) {
    case 'empty':
      return opts.allowEmpty
        ? { action: 'commit', value: null }
        : opts.final ? { action: 'reject', message: 'A value is required.' } : { action: 'wait' };
    case 'partial':
      return { action: 'wait' };
    case 'invalid':
      return { action: 'reject', message: r.message };
    case 'value': {
      const stored = opts.percent ? r.value / 100 : r.value;
      const why = opts.validate?.(stored) ?? null;
      if (why) return { action: 'reject', message: why };
      return { action: 'commit', value: stored };
    }
  }
}

// ---- Editing --------------------------------------------------------
/** The value a field held when the edit began, and the text it was shown as. */
export type EditBaseline = { value: number | null; text: string };

export type EditOutcome = {
  state: 'valid' | 'incomplete' | 'invalid';
  /** What the model should hold now. */
  value: number | null;
  /** Why the text is refused, or null. */
  message: string | null;
};

/**
 * The editing contract (CALCULATION_SPEC §8.1.1): while a field is edited
 * the model holds the number on screen when that is a valid value for the
 * field, and otherwise the value from before the edit. Never anything else.
 *
 * Every valid keystroke is previewed live, so "1e9" typed over 40 passes
 * through 1. Keeping "the last valid value" instead of the baseline is what
 * left that 1 in the model (audit X-01).
 */
export function resolveEdit(text: string, baseline: EditBaseline, opts: Parameters<typeof decide>[1]): EditOutcome {
  // Unchanged text is the stored value itself: the text shows 15 digits and
  // reading it back could alter the last bit.
  if (text === baseline.text) return { state: 'valid', value: baseline.value, message: null };
  const d = decide(text, opts);
  switch (d.action) {
    case 'commit': return { state: 'valid', value: d.value, message: null };
    case 'wait': return { state: 'incomplete', value: baseline.value, message: null };
    case 'reject': return { state: 'invalid', value: baseline.value, message: d.message };
  }
}
