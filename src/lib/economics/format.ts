// ============================================================
// economics/format.ts — presentation only. The engine keeps full precision;
// these functions round for the screen. US dollar formatting throughout the
// playground, independent of other modules' display settings.
// ============================================================
import { trimNumber, type EconVariable } from './core';

const MINUS = '−';
const sign = (x: number) => (x < 0 ? MINUS : '');
/** Rounding that never shows "−0". */
const tidy = (x: number, decimals: number) => { const f = 10 ** decimals; const r = Math.round(x * f) / f; return Object.is(r, -0) || r === 0 ? 0 : r; };

export function fmtUsd(x: number, decimals = 0): string {
  const r = tidy(x, decimals);
  return `${sign(r)}$${Math.abs(r).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}
/** Signed: +$1,500,000 / −$1,500,000 / $0. */
export function fmtUsdSigned(x: number, decimals = 0): string {
  const r = tidy(x, decimals);
  return r > 0 ? `+${fmtUsd(r, decimals)}` : fmtUsd(r, decimals);
}
/** Millions for large figures: $54.50 million. */
export function fmtUsdMillions(x: number, decimals = 2): string {
  return `${fmtUsd(x / 1e6, decimals)} million`;
}
export function fmtUsdMillionsSigned(x: number, decimals = 2): string {
  const r = tidy(x / 1e6, decimals);
  return `${r > 0 ? '+' : ''}${fmtUsd(r, decimals)} million`;
}
/** A decimal fraction as a percentage: 0.03 → 3.00%. */
export function fmtPercent(x: number, decimals = 2): string {
  const r = tidy(x * 100, decimals);
  return `${sign(r)}${Math.abs(r).toFixed(decimals)}%`;
}
export function fmtPercentSigned(x: number, decimals = 2): string {
  const r = tidy(x * 100, decimals);
  return `${r > 0 ? '+' : sign(r)}${Math.abs(r).toFixed(decimals)}%`;
}
/** A change in a rate in percentage points: +0.25 percentage points. */
export function fmtPoints(x: number, decimals = 2): string {
  const r = tidy(x * 100, decimals);
  return `${r > 0 ? '+' : sign(r)}${Math.abs(r).toFixed(decimals)} percentage point${Math.abs(r) === 1 ? '' : 's'}`;
}
export function fmtBp(bp: number): string {
  const r = tidy(bp, 2);
  return `${r > 0 ? '+' : sign(r)}${trimNumber(Math.abs(r))} bp`;
}
export function fmtQuantity(x: number, decimals = 1): string {
  const r = tidy(x, decimals);
  return `${sign(r)}${Math.abs(r).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: decimals })}`;
}
export function fmtQuantitySigned(x: number, decimals = 1): string {
  const r = tidy(x, decimals);
  return `${r > 0 ? '+' : ''}${fmtQuantity(r, decimals)}`;
}

/** A variable's value as the slider announces it and the label shows it. */
export function fmtVariableValue(v: EconVariable, x: number): string {
  switch (v.unit) {
    case 'percent': return fmtPercent(x, v.step < 0.01 ? (v.step < 0.001 ? 2 : 1) : 0);
    case 'bp': return `${fmtBp(x)} = ${fmtPercentSigned(x / 10000)}`;
    case 'millions': return `$${x.toLocaleString('en-US', { maximumFractionDigits: 2 })} million`;
    case 'dollars': return fmtUsd(x, 0);
    case 'price': return fmtUsd(x, 2);
    case 'years': return `${x} year${x === 1 ? '' : 's'}`;
    case 'quantity': return `${x > 0 && v.min < 0 ? '+' : ''}${fmtQuantity(x, 2)}`;
    case 'elasticity': return trimNumber(x).replace('-', '−');
  }
}

/** The unit after a typed number field. */
export function unitLabel(v: EconVariable): string {
  switch (v.unit) {
    case 'percent': return '%';
    case 'bp': return 'bp';
    case 'millions': return '$ million';
    case 'dollars': case 'price': return '$';
    case 'years': return 'years';
    case 'quantity': return 'units';
    case 'elasticity': return '';
  }
}
