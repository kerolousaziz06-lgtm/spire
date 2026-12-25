// ============================================================
// format.ts — tiny helpers to display numbers nicely.
// Kept in one place so every part of the app formats money and
// percentages the same way.
//
// The display config below IS module-level mutable state, which this
// project otherwise avoids. The distinction is deliberate: these settings
// choose a currency glyph, a thousands separator and a unit suffix. They
// cannot change a computed value, only how it is written. Engine
// assumptions get threaded as arguments precisely because they CAN.
// ============================================================
import { DEFAULT_DISPLAY, UNIT_DIVISOR, UNIT_LOCALE, UNIT_SUFFIX, type DisplaySettings, type NumberFormat } from './settings';
import { editString, resolveEdit, type EditBaseline, type EditOutcome, type Validator } from './numberInput';

let display: DisplaySettings = DEFAULT_DISPLAY;

export function setDisplaySettings(next: DisplaySettings): void {
  display = next;
}

// The unit suffix for statement-scale figures ("B", "M", "K"). The stored
// figures are IN this unit; changing it in Settings converts them
// (units.ts), so the suffix always describes the numbers it sits beside.
export function unitSuffix(): string {
  return UNIT_SUFFIX[display.units];
}

export function currencySymbol(): string {
  return display.currencySymbol;
}

// Actual dollars per displayed unit. Only for converting a source whose
// unit is known; see UNIT_DIVISOR.
export function unitDivisor(): number {
  return UNIT_DIVISOR[display.units];
}

export function numberFormat(): NumberFormat {
  return display.numberFormat;
}

/** The unit beside a Vantage field: "$B" for money, "B sh" for the share
 *  count (scaled with the money so shares x price stays in $B), "$/sh"
 *  for the share price, which is never scaled. */
export function fieldUnitLabel(field: string): string {
  if (field === 'sharePrice') return display.currencySymbol + '/sh';
  if (field === 'sharesOutstanding') return UNIT_SUFFIX[display.units] + ' sh';
  return moneyUnitLabel();
}

/** "$B": what a statement-scale money figure is measured in. */
export function moneyUnitLabel(): string {
  return display.currencySymbol + UNIT_SUFFIX[display.units];
}

const locale = () => UNIT_LOCALE[display.numberFormat];
const cur = () => display.currencySymbol;


// 142603.7  ->  "$142,604"   (whole dollars, with commas)
export function fmtMoney(n: number): string {
  return cur() + Math.round(n).toLocaleString(locale());
}

// 142603.7  ->  "$142.6k"  or  "$1.4M"  (compact, for tight chart labels)
export function fmtMoneyShort(n: number): string {
  if (Math.abs(n) >= 1_000_000) return cur() + (n / 1_000_000).toFixed(1) + 'M';
  if (Math.abs(n) >= 1_000) return cur() + Math.round(n / 1000) + 'k';
  return cur() + Math.round(n);
}

// 0.146  ->  "+14.6%"   (signed, one decimal)
export function fmtPctSigned(fraction: number): string {
  const pct = fraction * 100;
  return (pct >= 0 ? '+' : '') + pct.toFixed(1) + '%';
}

// 0.085  ->  "8.5%"     (unsigned)
export function fmtPct(fraction: number, decimals = 1): string {
  return (fraction * 100).toFixed(decimals) + '%';
}

// A statement figure as it should READ in a field the user can edit:
// grouped, and keeping enough decimals to stay honest at any unit.
//
// Rounding to whole numbers is wrong here. At billions, Apple's cash is
// 39.544 and a rounded "40" is a different number; at thousands the same
// figure needs none. So precision follows magnitude, and the value is
// only ever formatted for DISPLAY -- the stored number is untouched, and
// the field shows its raw value again the moment it is focused.
export function fmtFieldValue(n: number): string {
  if (!isFinite(n)) return '';
  // Precision follows magnitude, but never so coarsely that the displayed
  // figure is a different number: at billions, rounding 1,234.5 to "1,235"
  // hides half a billion dollars. Trailing zeros are dropped, so a whole
  // number still reads as one.
  const abs = Math.abs(n);
  const decimals = abs === 0 ? 0 : abs >= 1000 ? 2 : abs >= 1 ? 3 : 6;
  return n.toLocaleString(locale(), {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

// A statement-scale money figure with its currency and unit:
// 132.175 -> "$132.2B"; -4.2 -> "-$4.2B". The value is in the display unit
// already (company figures are stored in it), so this only labels it.
export function fmtStatement(n: number, decimals = 1): string {
  if (!Number.isFinite(n)) return '\u2014';
  const body = Math.abs(n).toLocaleString(locale(), {
    minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  });
  const neg = n < 0 && Number(body.replace(/\D/g, '')) !== 0;
  return (neg ? '-' : '') + cur() + body + UNIT_SUFFIX[display.units];
}

// A per-share amount: currency, no unit suffix (a share price is never in
// billions). 214.7 -> "$214.70".
export function fmtPerShare(n: number, decimals = 2): string {
  if (!Number.isFinite(n)) return '\u2014';
  const body = Math.abs(n).toLocaleString(locale(), {
    minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  });
  const neg = n < 0 && Number(body.replace(/\D/g, '')) !== 0;
  return (neg ? '-' : '') + cur() + body;
}

// The text a numeric field shows while focused: full precision, no
// grouping, in the active number format, so it parses back unchanged.
export function editValue(n: number, percent = false): string {
  return editString(percent ? n * 100 : n, display.numberFormat);
}

// Read what was typed into a numeric field, under the active number format
// and currency symbol. See numberInput.ts for the rules.
export function resolveInput(
  text: string,
  baseline: EditBaseline,
  opts: { percent?: boolean; allowEmpty?: boolean; validate?: Validator; final?: boolean } = {},
): EditOutcome {
  return resolveEdit(text, baseline, { ...opts, format: display.numberFormat, currency: display.currencySymbol });
}
