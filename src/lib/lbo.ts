// ============================================================
// lbo.ts — a leveraged buyout (LBO) engine (pure math).
//
// An LBO models a sponsor buying a company largely with borrowed money,
// using the company's own cash flow to pay the debt down, then selling.
// CALCULATION_SPEC §5 is the methodology. Simplified on purpose (§5.6):
//
//   ENTRY    cash-free, debt-free purchase at entry multiple × EBITDA.
//            Uses: the purchase price + transaction fees.
//            Sources: new debt (leverage × EBITDA) + sponsor equity.
//   OPERATE  EBITDA grows at a constant rate. Cash from operations is
//            conversion × EBITDA: a proxy for cash after taxes, capex and
//            working capital, before interest. Interest is charged on the
//            opening debt (no circularity); cash earns nothing.
//   SWEEP    cash after interest repays the revolver, then the term debt;
//            once both are gone it accumulates as cash.
//   SHORTFALL a year short of cash draws on opening cash, then on a
//            revolver up to its stated capacity; anything beyond is an
//            unfunded shortfall and the deal is infeasible as structured.
//   EXIT     exit multiple × exit EBITDA − debt + cash. Shareholders'
//            liability is limited: proceeds cannot fall below zero.
//   RETURNS  one cash flow in, one out: MOIC = proceeds / equity, and the
//            annualised return MOIC^(1/years) − 1, which is the IRR of
//            those two cash flows.
//
// Before Phase 3F, cash left after the debt was repaid vanished, a year
// short of cash borrowed nothing, a wiped-out deal showed MOIC −0.92× and
// an IRR of 0%, and the attribution left fees out.
// ============================================================
import { FIELD_LABELS, type CompanyField, type CompanyInput, type ValueState } from './analysis';
import type { FinancialGroup } from './financialSector';
import { fcffFromStatements } from './dcf';

export type LboInput = {
  entryEbitda: number;        // EBITDA at purchase
  entryMultiple: number;      // EV / EBITDA paid at entry
  exitMultiple: number;       // EV / EBITDA received at exit
  leverage: number;           // new debt as a multiple of entry EBITDA
  ebitdaGrowth: number;       // annual EBITDA growth
  years: number;              // holding period, whole years
  interestRate: number;       // rate on the term debt and the revolver
  fcfConversion: number;      // cash from operations as a share of EBITDA
  transactionFees: number;    // fees as a share of entry EV, paid at close
  /** Revolver commitment as a multiple of entry EBITDA; 0 = none. */
  revolverCapacity?: number;
};

export const SAMPLE_LBO: LboInput = {
  entryEbitda: 100,
  entryMultiple: 8.0,
  exitMultiple: 8.0,
  leverage: 4.0,
  ebitdaGrowth: 0.08,
  years: 5,
  interestRate: 0.09,
  fcfConversion: 0.55,
  transactionFees: 0.025,
  revolverCapacity: 0,
};

export type LboYear = {
  year: number;
  ebitda: number;
  /** conversion × EBITDA: operating cash, before interest. */
  operatingCash: number;
  interest: number;
  /** operatingCash − interest: cash available for debt service. */
  cashAfterInterest: number;
  debtStart: number;          // term + revolver, opening
  revolverStart: number;
  cashStart: number;
  /** Opening cash used to cover a shortfall. */
  cashUsed: number;
  revolverDraw: number;
  revolverRepaid: number;
  termRepaid: number;
  debtEnd: number;
  revolverEnd: number;
  /** Negative only when a shortfall could not be funded. */
  cashEnd: number;
  /** Shortfall left unfunded at the end of the year (≥ 0). */
  unfunded: number;
};

export type SourcesUses = {
  entryEV: number;
  fees: number;
  totalUses: number;
  newDebt: number;
  sponsorEquity: number;
  totalSources: number;
};

export type LboResult = {
  /** Is the deal computable at all? */
  state: ValueState;
  reason?: string;
  sourcesUses: SourcesUses | null;
  // Kept for the existing callers: entry figures.
  entryEV: number;
  entryDebt: number;
  entryEquity: number;
  fees: number;
  schedule: LboYear[];
  exitEbitda: number;
  exitEV: number;
  exitDebt: number;
  exitCash: number;
  /** exit EV − debt + cash: the arithmetic, may be negative. */
  residualEquity: number;
  /** What limited-liability shareholders receive: max(0, residual). */
  exitEquity: number;
  feasible: boolean;
  /** First year with an unfunded shortfall, and the largest one. */
  shortfallYear: number | null;
  maxShortfall: number;
  repaidInFull: boolean;
  /** Returns: available, nm (infeasible), nd (no equity invested). */
  returnsState: ValueState;
  returnsReason?: string;
  moic: number | null;
  irr: number | null;
  wipedOut: boolean;
  /** Parts of the equity gain; they add up to it exactly. Null when the
   *  limited-liability floor applies or the deal is infeasible. */
  attribution: {
    ebitdaGrowth: number;
    multipleChange: number;
    netDebtReduction: number;
    fees: number;            // negative: fees reduce the gain
    total: number;           // residual equity − entry equity
  } | null;
  attributionReason?: string;
};

const EQUITY_EPSILON = 1e-9;

export const NONPOSITIVE_EBITDA_REASON =
  'Entry EBITDA is zero or negative. Prices and debt sized as multiples of EBITDA mean nothing on a '
  + 'loss, so the LBO is not meaningful for this company as it stands.';
export const NO_EQUITY_REASON =
  'New debt covers the whole purchase price and fees, so the sponsor invests nothing (or takes cash '
  + 'out at closing). Returns on a zero or negative investment are not defined.';

function invalid(input: LboInput): string | null {
  const { years, entryMultiple, exitMultiple, leverage, interestRate, fcfConversion, transactionFees, ebitdaGrowth } = input;
  const cap = input.revolverCapacity ?? 0;
  if (!Number.isInteger(years) || years < 1) return 'The holding period must be a whole number of years, at least one.';
  const finite = [input.entryEbitda, entryMultiple, exitMultiple, leverage, interestRate, fcfConversion, transactionFees, ebitdaGrowth, cap];
  if (!finite.every(Number.isFinite)) return 'An assumption is not a number.';
  if (!(entryMultiple > 0)) return 'The entry multiple must be above zero.';
  if (exitMultiple < 0) return 'The exit multiple cannot be negative.';
  if (leverage < 0 || cap < 0) return 'Debt and revolver capacity cannot be negative.';
  if (interestRate < 0 || transactionFees < 0) return 'Rates and fees cannot be negative.';
  if (fcfConversion < 0 || fcfConversion > 1) return 'Cash conversion must be between 0% and 100% of EBITDA.';
  if (!(ebitdaGrowth > -1)) return 'EBITDA growth must be above −100%.';
  return null;
}

export function runLbo(input: LboInput): LboResult {
  const { entryEbitda, entryMultiple, exitMultiple, leverage, ebitdaGrowth, years, interestRate, fcfConversion, transactionFees } = input;
  const capacity = (input.revolverCapacity ?? 0) * entryEbitda;

  const empty: LboResult = {
    state: 'nd', sourcesUses: null, entryEV: NaN, entryDebt: NaN, entryEquity: NaN, fees: NaN,
    schedule: [], exitEbitda: NaN, exitEV: NaN, exitDebt: NaN, exitCash: NaN, residualEquity: NaN,
    exitEquity: NaN, feasible: false, shortfallYear: null, maxShortfall: 0, repaidInFull: false,
    returnsState: 'nd', moic: null, irr: null, wipedOut: false, attribution: null,
  };
  const bad = invalid(input);
  if (bad) return { ...empty, reason: bad, returnsReason: bad };
  if (!(entryEbitda > 0)) {
    return { ...empty, state: 'nm', reason: NONPOSITIVE_EBITDA_REASON, returnsState: 'nm', returnsReason: NONPOSITIVE_EBITDA_REASON };
  }

  // --- ENTRY: sources and uses (cash-free, debt-free) ---
  const entryEV = entryEbitda * entryMultiple;
  const fees = entryEV * transactionFees;
  const entryDebt = entryEbitda * leverage;
  const entryEquity = entryEV + fees - entryDebt;
  const sourcesUses: SourcesUses = {
    entryEV, fees, totalUses: entryEV + fees,
    newDebt: entryDebt, sponsorEquity: entryEquity, totalSources: entryDebt + entryEquity,
  };

  // --- OPERATE, SWEEP, FUND ---
  const schedule: LboYear[] = [];
  let term = entryDebt;
  let revolver = 0;
  let cash = 0;                // cash-free at closing; no minimum balance
  let ebitda = entryEbitda;
  let shortfallYear: number | null = null;
  let maxShortfall = 0;

  for (let y = 1; y <= years; y++) {
    ebitda = ebitda * (1 + ebitdaGrowth);
    const debtStart = term + revolver;
    const revolverStart = revolver;
    const cashStart = cash;
    const interest = interestRate * debtStart;          // opening balances
    const operatingCash = fcfConversion * ebitda;
    const cashAfterInterest = operatingCash - interest;

    let c = cashStart + cashAfterInterest;
    let cashUsed = 0, draw = 0, revolverRepaid = 0, termRepaid = 0;
    if (c < 0) {
      // 1. opening cash, 2. the revolver up to its capacity, 3. unfunded
      cashUsed = Math.max(0, Math.min(cashStart, -cashAfterInterest));
      draw = Math.min(-c, Math.max(0, capacity - revolver));
      revolver += draw;
      c += draw;
    } else {
      // sweep: revolver first, then the term debt; the rest is kept
      revolverRepaid = Math.min(c, revolver);
      revolver -= revolverRepaid; c -= revolverRepaid;
      termRepaid = Math.min(c, term);
      term -= termRepaid; c -= termRepaid;
    }
    cash = c;
    const unfunded = Math.max(0, -cash);
    if (unfunded > 0) {
      if (shortfallYear === null) shortfallYear = y;
      maxShortfall = Math.max(maxShortfall, unfunded);
    }
    schedule.push({
      year: y, ebitda, operatingCash, interest, cashAfterInterest,
      debtStart, revolverStart, cashStart, cashUsed, revolverDraw: draw, revolverRepaid, termRepaid,
      debtEnd: term + revolver, revolverEnd: revolver, cashEnd: cash, unfunded,
    });
  }

  // --- EXIT ---
  const exitEbitda = ebitda;
  const exitEV = exitEbitda * exitMultiple;
  const exitDebt = term + revolver;
  const exitCash = cash;
  const residualEquity = exitEV - exitDebt + exitCash;
  const exitEquity = Math.max(0, residualEquity);
  const feasible = shortfallYear === null;

  const base = {
    state: 'available' as ValueState, sourcesUses, entryEV, entryDebt, entryEquity, fees, schedule,
    exitEbitda, exitEV, exitDebt, exitCash, residualEquity, exitEquity, feasible,
    shortfallYear, maxShortfall, repaidInFull: exitDebt === 0,
  };

  // --- RETURNS ---
  // Equity within a billionth of the purchase is float noise (8.2 × 100
  // leaves 1e-13), not a real cheque; it would give an absurd multiple.
  if (!(entryEquity > EQUITY_EPSILON * sourcesUses.totalUses)) {
    return { ...base, returnsState: 'nd', returnsReason: NO_EQUITY_REASON, moic: null, irr: null, wipedOut: false,
      attribution: null, attributionReason: NO_EQUITY_REASON };
  }
  if (!feasible) {
    const why = `Infeasible as structured: in year ${shortfallYear} the company runs out of cash and the `
      + `revolver${capacity > 0 ? ' is fully drawn' : ' is not available'}, leaving a funding shortfall. `
      + 'Returns are not shown, because the deal could not be carried out on these terms without new money '
      + 'the model does not assume.';
    return { ...base, returnsState: 'nm', returnsReason: why, moic: null, irr: null, wipedOut: false,
      attribution: null, attributionReason: why };
  }
  const moic = exitEquity / entryEquity;
  const wipedOut = exitEquity === 0;
  const irr = wipedOut ? -1 : Math.pow(moic, 1 / years) - 1;

  // --- ATTRIBUTION (before the limited-liability floor) ---
  const total = residualEquity - entryEquity;
  const attribution = residualEquity < 0 ? null : {
    ebitdaGrowth: (exitEbitda - entryEbitda) * entryMultiple,
    multipleChange: exitEbitda * (exitMultiple - entryMultiple),
    netDebtReduction: entryDebt - (exitDebt - exitCash),
    fees: -fees,
    total,
  };
  return {
    ...base, returnsState: 'available', moic, irr, wipedOut, attribution,
    attributionReason: attribution ? undefined
      : 'Exit value does not cover the debt: the equity is wiped out, and a split of a gain into parts does not apply.',
  };
}

// ------------------------------------------------------------------
// Assumptions, shared through App state like the DCF's.
// ------------------------------------------------------------------
export type LboAssumptions = {
  entryMultiple: number;
  exitMultiple: number;
  leverage: number;
  ebitdaGrowth: number;
  years: number;
  interestRate: number;
  fcfConversion: number;
  transactionFees: number;
  revolverCapacity: number;
  /** The user's entry EBITDA, in the statement unit; null = OI + D&A. */
  ebitdaOverride: number | null;
};

export const DEFAULT_LBO_ASSUMPTIONS: LboAssumptions = {
  entryMultiple: 8, exitMultiple: 8, leverage: 4, ebitdaGrowth: 0.08, years: 5,
  interestRate: 0.09, fcfConversion: 0.55, transactionFees: 0.025, revolverCapacity: 0,
  ebitdaOverride: null,
};

export const LBO_RANGES = {
  entryMultiple: [4, 14], exitMultiple: [4, 14], leverage: [0, 7], ebitdaGrowth: [-0.1, 0.2],
  years: [3, 7], interestRate: [0.04, 0.14], fcfConversion: [0.1, 1], transactionFees: [0, 0.06],
  revolverCapacity: [0, 3],
} as const;

export function reviveLboAssumptions(raw: unknown): LboAssumptions | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const d = DEFAULT_LBO_ASSUMPTIONS;
  const pick = (k: keyof typeof LBO_RANGES) => {
    const v = r[k]; const [lo, hi] = LBO_RANGES[k];
    const ok = typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi && (k !== 'years' || Number.isInteger(v));
    return ok ? (v as number) : d[k];
  };
  const o = r.ebitdaOverride;
  return {
    entryMultiple: pick('entryMultiple'), exitMultiple: pick('exitMultiple'), leverage: pick('leverage'),
    ebitdaGrowth: pick('ebitdaGrowth'), years: pick('years'), interestRate: pick('interestRate'),
    fcfConversion: pick('fcfConversion'), transactionFees: pick('transactionFees'),
    revolverCapacity: pick('revolverCapacity'),
    ebitdaOverride: typeof o === 'number' && Number.isFinite(o) ? o : null,
  };
}

// ------------------------------------------------------------------
// One company's LBO (CALCULATION_SPEC §5.2): EBITDA = operating income +
// D&A, or the user's own entry EBITDA. A missing D&A is never read as 0.
// ------------------------------------------------------------------
export const FINANCIAL_LBO_REASON =
  'A leveraged buyout priced on EBITDA does not apply to banks and insurers: their debt and '
  + 'deposits or reserves are the business itself, and EV/EBITDA is not meaningful for them.';

export type LboCompany = {
  state: ValueState;
  reason?: string;
  missing: CompanyField[];
  ebitdaSource: 'reported' | 'user' | null;
  entryEbitda: number | null;
  /** OI + D&A from the statements, shown beside a user figure. */
  reportedEbitda: number | null;
  /** The company's own last-year (OCF + after-tax interest − capex) ÷
   *  EBITDA, as a reference for the conversion assumption; never applied. */
  referenceConversion: number | null;
  /** Existing debt and cash, for the sources-and-uses breakdown only. */
  existingDebt: number | null;
  existingCash: number | null;
  input: LboInput | null;
  result: LboResult | null;
};

export function lboForCompany(c: CompanyInput, a: LboAssumptions, group: FinancialGroup | null = null): LboCompany {
  const reported = c.operatingIncome !== null && c.depreciationAmortization !== null
    ? c.operatingIncome + c.depreciationAmortization : null;
  const base: LboCompany = {
    state: 'na', missing: [], ebitdaSource: null, entryEbitda: null, reportedEbitda: reported,
    referenceConversion: null, existingDebt: c.totalDebt, existingCash: c.cash, input: null, result: null,
  };
  if (group === 'bank' || group === 'insurer') return { ...base, state: 'nm', reason: FINANCIAL_LBO_REASON };

  let entryEbitda: number;
  let source: LboCompany['ebitdaSource'];
  if (a.ebitdaOverride !== null) { entryEbitda = a.ebitdaOverride; source = 'user'; }
  else if (reported !== null) { entryEbitda = reported; source = 'reported'; }
  else {
    const missing: CompanyField[] = [];
    if (c.operatingIncome === null) missing.push('operatingIncome');
    if (c.depreciationAmortization === null) missing.push('depreciationAmortization');
    return {
      ...base, missing,
      reason: `EBITDA is operating income plus depreciation & amortisation. Needs ${missing.map((f) => FIELD_LABELS[f].toLowerCase()).join(' and ')}, or enter an entry EBITDA of your own under Advanced assumptions.`,
    };
  }
  const f = fcffFromStatements(c, null);
  const referenceConversion = f.fcff !== null && reported !== null && reported > 0 ? f.fcff / reported : null;
  const input: LboInput = { ...a, entryEbitda };
  const result = runLbo(input);
  return {
    ...base, state: result.state, reason: result.reason, ebitdaSource: source, entryEbitda,
    referenceConversion, input,
    // A deal that cannot be computed carries no numbers, only its reason.
    result: result.state === 'available' ? result : null,
  };
}
