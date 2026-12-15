// ============================================================
// dcf.ts — the Vantage valuation engine (pure math).
//
// A DCF (Discounted Cash Flow) estimates what a company is worth TODAY
// by projecting its future free cash flows and discounting them back to
// the present. It answers "what is it worth on MY assumptions?" -- a
// separate question from the health analysis ("is this a good
// business?"). CALCULATION_SPEC §4 is the methodology.
//
// Phase 3E: an enterprise DCF, consistent end to end.
//   Cash flow   free cash flow to the FIRM (FCFF): cash available to
//               lenders and shareholders together, before interest.
//   Discounted  at WACC, the blended return both of them require.
//   Gives       enterprise value; debt is subtracted and cash added once,
//               in the bridge, to reach equity value.
//
// Before Phase 3E, operating cash flow minus capex -- a flow already
// AFTER interest paid -- was discounted at WACC and debt was then
// subtracted again: lenders were charged twice. Negative cash flows were
// clamped to zero, and a discount rate at or below terminal growth
// silently dropped the terminal value. All three are gone.
// ============================================================
import { FIELD_LABELS, type CompanyField, type CompanyInput, type ValueState } from './analysis';
import type { FinancialGroup } from './financialSector';

// ------------------------------------------------------------------
// Conventions (CALCULATION_SPEC §4.6, §4.7)
// ------------------------------------------------------------------

/** Illustrative band: a value within ±15% of the price (boundaries
 *  included) is "near the price". A convention, not a sourced threshold
 *  and not a recommendation. One constant drives the headline, the
 *  sensitivity grid and the Summary. */
export const FAIR_BAND = 0.15;
/** Floating-point allowance at the band edges, so that a value exactly
 *  15% above the price is classified the same however it was computed. */
const BAND_EPSILON = 1e-9;
/** Below this WACC − g spread the result is disclosed as highly
 *  sensitive. A disclosure threshold only: nothing is capped or refused. */
export const NARROW_SPREAD = 0.02;
/** Above this share of enterprise value in the terminal value, the
 *  result is flagged as resting on the distant future. */
export const TERMINAL_SHARE_WARN = 0.75;
/** Rates that differ by less than this are equal: WACC 0.05 − 0.02 and
 *  g 0.02 + 0.01 differ by 2e-18 in floating point, and a "spread" that
 *  small produced 4.77 × 10^18 per share before Phase 3E. A numerical
 *  tolerance (a ten-millionth of a percentage point), not a valuation cap. */
const SPREAD_EPSILON = 1e-9;

export type ValuationClass = 'undervalued' | 'fair' | 'overvalued';

/** The one classification used everywhere a value is compared with the
 *  price. `upside` = (value − price) / price. */
export function classify(upside: number): ValuationClass {
  if (upside > FAIR_BAND + BAND_EPSILON) return 'undervalued';
  if (upside < -FAIR_BAND - BAND_EPSILON) return 'overvalued';
  return 'fair';
}

// ------------------------------------------------------------------
// Assumptions: one set, shared by the Valuation and Summary tabs.
// ------------------------------------------------------------------
export type DcfAssumptions = {
  growth: number;            // annual FCFF growth during the projection
  years: number;             // explicit projection length
  terminalGrowth: number;    // perpetual growth after the projection
  discountRate: number;      // WACC
  /** The user's tax rate for the interest add-back; null = derived from
   *  the income statement. */
  taxRate: number | null;
  /** The user's normalised starting FCFF, in the statement unit; null =
   *  the approximation from the reported figures. */
  normalizedFcf: number | null;
};

export const DEFAULT_DCF_ASSUMPTIONS: DcfAssumptions = {
  growth: 0.08, years: 10, terminalGrowth: 0.025, discountRate: 0.09,
  taxRate: null, normalizedFcf: null,
};

/** Slider ranges. Saved assumptions outside them are not loaded. */
export const DCF_RANGES = {
  growth: [0, 0.25], years: [5, 15], terminalGrowth: [0, 0.04], discountRate: [0.05, 0.15],
} as const;

const inRange = (v: unknown, [lo, hi]: readonly [number, number]) =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

/** Revive saved assumptions. A field that is missing, corrupt or out of
 *  range falls back to its default; a valid saved value is never altered. */
export function reviveDcfAssumptions(raw: unknown): DcfAssumptions | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const d = DEFAULT_DCF_ASSUMPTIONS;
  const years = inRange(r.years, DCF_RANGES.years) && Number.isInteger(r.years) ? (r.years as number) : d.years;
  const tax = r.taxRate;
  const norm = r.normalizedFcf;
  return {
    growth: inRange(r.growth, DCF_RANGES.growth) ? (r.growth as number) : d.growth,
    years,
    terminalGrowth: inRange(r.terminalGrowth, DCF_RANGES.terminalGrowth) ? (r.terminalGrowth as number) : d.terminalGrowth,
    discountRate: inRange(r.discountRate, DCF_RANGES.discountRate) ? (r.discountRate as number) : d.discountRate,
    taxRate: typeof tax === 'number' && Number.isFinite(tax) && tax >= 0 && tax < 1 ? tax : null,
    normalizedFcf: typeof norm === 'number' && Number.isFinite(norm) ? norm : null,
  };
}

/** "10-year DCF, 8.0% growth, 2.50% terminal growth, 9.00% WACC". */
export function describeAssumptions(a: DcfAssumptions): string {
  return `${a.years}-year DCF, ${(a.growth * 100).toFixed(1)}% growth, `
    + `${(a.terminalGrowth * 100).toFixed(2)}% terminal growth, ${(a.discountRate * 100).toFixed(2)}% WACC`;
}

// ------------------------------------------------------------------
// The engine: discount a starting FCFF. Units-agnostic.
// ------------------------------------------------------------------
export type DcfInput = {
  baseFcf: number;                  // starting FCFF (year 0)
  growth: number;
  years: number;
  terminalGrowth: number;
  discountRate: number;
  netDebt: number;                  // debt − cash, for the bridge
  sharesOutstanding: number | null;
  sharePrice: number | null;
};

export type DcfYear = { year: number; fcf: number; discounted: number };

export type DcfResult = {
  /** Is the valuation (enterprise value) usable? */
  state: ValueState;
  reason?: string;
  projected: DcfYear[];
  pvExplicit: number;
  /** Undiscounted terminal value at year N; null when not defined. */
  terminalValue: number | null;
  pvTerminal: number | null;
  /** The arithmetic. Shown even when the result is not meaningful, as a
   *  model result, never as a market value. Null only when not defined. */
  enterpriseValue: number | null;
  equityValue: number | null;
  /** Value per share: only when the equity value is a meaningful one. */
  perShareState: ValueState;
  perShareReason?: string;
  intrinsicPerShare: number | null;
  /** Comparison with the market price. */
  priceState: ValueState;
  priceReason?: string;
  upside: number | null;
  verdict: ValuationClass | null;
  /** PV of terminal value / enterprise value, when both are positive. */
  terminalShare: number | null;
  /** WACC − terminal growth, and the terminal value as a multiple of the
   *  final projected year's cash flow: (1 + g) / (WACC − g). */
  spread: number;
  terminalMultiple: number | null;
  /** Rise in the terminal value (before discounting) if the discount rate
   *  were half a point lower, when the spread is narrow. */
  halfPointSensitivity: number | null;
};

export const TV_NOT_DEFINED_REASON =
  'The discount rate is at or below the terminal growth rate. The perpetual-growth formula '
  + 'FCFF × (1 + g) ÷ (WACC − g) only has an answer when WACC is above g, so the terminal value, '
  + 'enterprise value and value per share are not defined.';
export const NEGATIVE_BASE_REASON =
  'The starting free cash flow is negative. Growing it at a constant rate projects ever-larger '
  + 'losses forever, so the perpetual-growth model gives no meaningful value for this business. '
  + 'Enter a normalised starting cash flow -- your own estimate of a sustainable year -- to value it '
  + 'on a positive steady state. Nothing is assumed for you.';
export const NEGATIVE_EQUITY_VALUE_REASON =
  'The model\'s equity value is negative: on these assumptions the business\'s cash flows are '
  + 'worth less than its net debt. A share cannot trade below zero -- shareholders\' liability is '
  + 'limited -- so this is not a share price. It says the equity has no value from these cash flows, '
  + 'beyond whatever chance the market sees of a better outcome.';

export function runDcf(input: DcfInput): DcfResult {
  const { baseFcf, growth, years, terminalGrowth, discountRate, netDebt, sharesOutstanding, sharePrice } = input;

  // --- Stage 1: project and discount each year's FCFF (no clamping) ---
  const projected: DcfYear[] = [];
  let pvExplicit = 0;
  let lastFcf = baseFcf;
  for (let y = 1; y <= years; y++) {
    const fcf = baseFcf * Math.pow(1 + growth, y);
    const discounted = fcf / Math.pow(1 + discountRate, y);
    projected.push({ year: y, fcf, discounted });
    pvExplicit += discounted;
    lastFcf = fcf;
  }

  const spread = discountRate - terminalGrowth;
  const none = {
    projected, pvExplicit, spread,
    intrinsicPerShare: null, upside: null, verdict: null, terminalShare: null,
  };

  // --- Stage 2: terminal value, first terminal year / (WACC − g) ---
  if (!(spread > SPREAD_EPSILON) || !(discountRate > -1)) {
    return {
      ...none, state: 'nd', reason: TV_NOT_DEFINED_REASON,
      terminalValue: null, pvTerminal: null, enterpriseValue: null, equityValue: null,
      perShareState: 'nd', perShareReason: TV_NOT_DEFINED_REASON,
      priceState: 'nd', priceReason: TV_NOT_DEFINED_REASON,
      terminalMultiple: null, halfPointSensitivity: null,
    };
  }
  const terminalMultiple = (1 + terminalGrowth) / spread;
  const terminalValue = lastFcf * terminalMultiple;
  const pvTerminal = terminalValue / Math.pow(1 + discountRate, years);
  const enterpriseValue = pvExplicit + pvTerminal;
  const equityValue = enterpriseValue - netDebt;
  const halfPointSensitivity = spread < NARROW_SPREAD && spread > 0.005
    ? spread / (spread - 0.005) - 1 : null;
  const terminalShare = enterpriseValue > 0 && pvTerminal >= 0 ? pvTerminal / enterpriseValue : null;

  const arithmetic = {
    projected, pvExplicit, spread, terminalValue, pvTerminal, enterpriseValue, equityValue,
    terminalMultiple, halfPointSensitivity, terminalShare,
  };

  // --- Is it a valuation at all? ---
  if (baseFcf < 0) {
    return {
      ...arithmetic, state: 'nm', reason: NEGATIVE_BASE_REASON,
      perShareState: 'nm', perShareReason: NEGATIVE_BASE_REASON, intrinsicPerShare: null,
      priceState: 'nm', priceReason: NEGATIVE_BASE_REASON, upside: null, verdict: null,
    };
  }

  // --- Per share ---
  let perShareState: ValueState = 'available';
  let perShareReason: string | undefined;
  if (equityValue < 0) { perShareState = 'nm'; perShareReason = NEGATIVE_EQUITY_VALUE_REASON; }
  else if (sharesOutstanding === null) { perShareState = 'na'; perShareReason = 'Needs shares outstanding.'; }
  else if (!(sharesOutstanding > 0)) { perShareState = 'nm'; perShareReason = 'The share count is zero or negative, so a value per share is not meaningful.'; }
  const intrinsicPerShare = perShareState === 'available' ? equityValue / (sharesOutstanding as number) : null;

  // --- Against the price ---
  let priceState: ValueState = 'available';
  let priceReason: string | undefined;
  if (intrinsicPerShare === null) { priceState = perShareState; priceReason = perShareReason; }
  else if (sharePrice === null) { priceState = 'na'; priceReason = 'Needs a share price to compare with.'; }
  else if (!(sharePrice > 0)) { priceState = 'nm'; priceReason = 'The share price is zero or negative, so there is no upside or downside to measure.'; }
  const upside = priceState === 'available' ? ((intrinsicPerShare as number) - (sharePrice as number)) / (sharePrice as number) : null;

  return {
    ...arithmetic, state: 'available',
    perShareState, perShareReason, intrinsicPerShare,
    priceState, priceReason, upside, verdict: upside === null ? null : classify(upside),
  };
}

// ------------------------------------------------------------------
// Sensitivity grid: the same engine, the same rules, every cell.
// ------------------------------------------------------------------
export type SensitivityCell = {
  discountRate: number; terminalGrowth: number;
  state: ValueState; reason?: string; value: number | null; verdict: ValuationClass | null;
};

export function dcfSensitivity(input: DcfInput): {
  discountRates: number[]; terminalGrowths: number[]; grid: SensitivityCell[][];
} {
  const discountRates = [-0.02, -0.01, 0, 0.01, 0.02].map((d) => input.discountRate + d);
  const terminalGrowths = [-0.01, -0.005, 0, 0.005, 0.01].map((g) => input.terminalGrowth + g);
  const grid = terminalGrowths.map((tg) =>
    discountRates.map((dr) => {
      const r = runDcf({ ...input, discountRate: dr, terminalGrowth: tg });
      return {
        discountRate: dr, terminalGrowth: tg,
        state: r.perShareState, reason: r.perShareReason,
        value: r.intrinsicPerShare, verdict: r.verdict,
      };
    })
  );
  return { discountRates, terminalGrowths, grid };
}

// ------------------------------------------------------------------
// From the statements to a starting FCFF (CALCULATION_SPEC §4.3–4.5).
//
//   FCFF ≈ operating cash flow + interest expense × (1 − t) − capex
//
// An approximation. The textbook build, EBIT × (1 − t) + D&A − capex −
// increase in working capital, needs the working-capital change, which
// Spire does not collect (one year of balances). Under US GAAP interest
// paid is inside operating cash flow, so adding it back after tax gives a
// flow before payments to lenders, the one WACC discounts. Operating cash
// flow also carries that year's working-capital swing, stock-based
// compensation and other non-cash or non-operating items, and interest
// expense is not exactly interest paid.
// ------------------------------------------------------------------
export type TaxSource = 'derived' | 'user' | 'not-needed';

export type FcffBasis = {
  state: ValueState;
  reason?: string;
  missing: CompanyField[];
  /** True when the add-back needs a tax rate Spire cannot derive. */
  needsTaxRate: boolean;
  ocf: number | null;
  capex: number | null;
  /** The interest used: as reported, or 0 when no debt is reported. */
  interest: number | null;
  interestAssumedZero: boolean;
  /** Derived effective rate, shown even when a user rate replaces it. */
  derivedTaxRate: number | null;
  derivedTaxNote: string | null;
  taxRate: number | null;
  taxSource: TaxSource | null;
  afterTaxInterest: number | null;
  fcff: number | null;
};

export function deriveTaxRate(c: CompanyInput): { rate: number | null; note: string | null } {
  const oi = c.operatingIncome, ni = c.netIncome, i = c.interestExpense;
  if (oi === null || ni === null || i === null) {
    return { rate: null, note: 'Needs operating income, net income and interest expense to derive a tax rate.' };
  }
  const pretax = oi - i;
  if (!(pretax > 0)) return { rate: null, note: 'Pre-tax income is zero or negative, so no tax rate can be derived from it.' };
  const t = (pretax - ni) / pretax;
  if (!(t >= 0 && t < 1)) {
    return { rate: null, note: `The derived rate, ${(t * 100).toFixed(1)}%, is outside 0–100%: items other than tax sit between pre-tax and net income.` };
  }
  return { rate: t, note: null };
}

export function fcffFromStatements(c: CompanyInput, taxOverride: number | null): FcffBasis {
  const derived = deriveTaxRate(c);
  const base: FcffBasis = {
    state: 'available', missing: [], needsTaxRate: false,
    ocf: c.operatingCashFlow, capex: c.capex, interest: null, interestAssumedZero: false,
    derivedTaxRate: derived.rate, derivedTaxNote: derived.note,
    taxRate: null, taxSource: null, afterTaxInterest: null, fcff: null,
  };
  const missing: CompanyField[] = [];
  if (c.operatingCashFlow === null) missing.push('operatingCashFlow');
  if (c.capex === null) missing.push('capex');

  // Interest: missing is never read as zero, unless the company reports
  // no debt at all, in which case there is nothing to add back.
  let interest = c.interestExpense;
  let assumedZero = false;
  if (interest === null) {
    if (c.totalDebt === 0) { interest = 0; assumedZero = true; }
    else missing.push('interestExpense');
  }
  if (missing.length > 0) {
    return { ...base, state: 'na', missing, reason: `Needs ${missing.map((f) => FIELD_LABELS[f].toLowerCase()).join(', ')}.` };
  }

  let t: number | null = null;
  let source: TaxSource;
  if (interest === 0) source = 'not-needed';
  else if (taxOverride !== null) { t = taxOverride; source = 'user'; }
  else if (derived.rate !== null) { t = derived.rate; source = 'derived'; }
  else {
    return {
      ...base, interest, interestAssumedZero: assumedZero, state: 'na', needsTaxRate: true,
      reason: `The interest add-back needs a tax rate. ${derived.note} Enter a tax rate to continue.`,
    };
  }
  if (t !== null && !(t >= 0 && t < 1)) {
    return { ...base, interest, state: 'nm', needsTaxRate: true, reason: 'A tax rate must be at least 0% and below 100%.' };
  }
  const afterTaxInterest = (interest as number) * (1 - (t ?? 0));
  return {
    ...base, interest, interestAssumedZero: assumedZero, taxRate: t, taxSource: source,
    afterTaxInterest, fcff: (c.operatingCashFlow as number) + afterTaxInterest - (c.capex as number),
  };
}

// ------------------------------------------------------------------
// The whole valuation of one company, used by Valuation and Summary.
// ------------------------------------------------------------------
export const FINANCIAL_DCF_REASON =
  'An enterprise DCF does not apply to banks and insurers: deposits, loans and policy reserves are '
  + 'their operating business, not financing, so free cash flow to the firm, enterprise value and '
  + 'the net-debt bridge have no clear meaning. Such companies are usually valued on equity cash '
  + 'flows or book value and returns, which Spire does not model yet.';

export type DcfValuation = {
  state: ValueState;
  reason?: string;
  /** Inputs to ask for, in sidebar order. */
  missing: CompanyField[];
  needsTaxRate: boolean;
  basis: FcffBasis | null;
  /** Where the starting FCFF came from. */
  baseSource: 'reported' | 'normalized' | null;
  baseFcf: number | null;
  debt: number | null;
  cash: number | null;
  netDebt: number | null;
  /** The engine input, when the valuation could be run. */
  input: DcfInput | null;
  result: DcfResult | null;
};

export function valueCompany(c: CompanyInput, a: DcfAssumptions, group: FinancialGroup | null = null): DcfValuation {
  const empty: DcfValuation = {
    state: 'na', missing: [], needsTaxRate: false, basis: null, baseSource: null, baseFcf: null,
    debt: c.totalDebt, cash: c.cash, netDebt: null, input: null, result: null,
  };
  if (group === 'bank' || group === 'insurer') return { ...empty, state: 'nm', reason: FINANCIAL_DCF_REASON };

  const basis = fcffFromStatements(c, a.taxRate);
  const missing: CompanyField[] = [];
  let baseFcf: number | null;
  let baseSource: DcfValuation['baseSource'];
  if (a.normalizedFcf !== null) { baseFcf = a.normalizedFcf; baseSource = 'normalized'; }
  else {
    baseFcf = basis.fcff; baseSource = 'reported';
    missing.push(...basis.missing);
  }
  if (c.totalDebt === null) missing.push('totalDebt');
  if (c.cash === null) missing.push('cash');
  if (missing.length > 0) {
    return { ...empty, basis, baseSource, missing, reason: `Needs ${missing.map((f) => FIELD_LABELS[f].toLowerCase()).join(', ')}.` };
  }
  if (baseFcf === null) {
    return { ...empty, basis, baseSource, state: basis.state, reason: basis.reason, needsTaxRate: basis.needsTaxRate };
  }
  const netDebt = (c.totalDebt as number) - (c.cash as number);
  const input: DcfInput = {
    baseFcf, growth: a.growth, years: a.years, terminalGrowth: a.terminalGrowth,
    discountRate: a.discountRate, netDebt,
    sharesOutstanding: c.sharesOutstanding, sharePrice: c.sharePrice,
  };
  const result = runDcf(input);
  return {
    state: result.state, reason: result.reason, missing: [], needsTaxRate: false,
    basis, baseSource, baseFcf, debt: c.totalDebt, cash: c.cash, netDebt, input, result,
  };
}
