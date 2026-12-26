import { currencySymbol, fmtStatement } from './format';
import { FINANCIAL_REASON, GUIDELINE_NOTE, NOT_MEANINGFUL, UNCLASSIFIED_REASON, rateable, type BalanceDates, type FinancialGroup } from './financialSector';
// ============================================================
// analysis.ts — the Vantage fundamentals engine (pure math).
//
// The user inputs one company's numbers (from its financial
// statements). This file turns those raw numbers into the ratios,
// decompositions, and verdicts a real analyst computes — each with
// a plain-English meaning and a good/average/bad health rating.
//
// Everything here is pure: numbers in, analysis out, no screen code.
// Every formula is the textbook definition, chosen to be defensible.
// ============================================================

// ---- The raw inputs the user provides (from the statements) ----
// All in the same currency unit (e.g. millions). We keep the set
// small and standard — the figures anyone can read off a 10-K.
// A figure the user has not supplied is `null`, NOT 0. The distinction
// matters: a software company genuinely has 0 inventory, while a user who
// has not found the number yet has none. Treating those the same is how a
// tool ends up rating an empty form.
export type CompanyInput = {
  // Income statement
  revenue: number | null;
  grossProfit: number | null;
  operatingIncome: number | null;
  netIncome: number | null;
  interestExpense: number | null;
  // Balance sheet
  totalAssets: number | null;
  currentAssets: number | null;
  inventory: number | null;
  cash: number | null;
  totalLiabilities: number | null;
  currentLiabilities: number | null;
  totalDebt: number | null;          // interest-bearing debt
  shareholdersEquity: number | null;
  // Cash flow
  operatingCashFlow: number | null;
  capex: number | null;              // capital expenditures (a positive number)
  depreciationAmortization: number | null;  // for EBITDA; optional
  // Market
  sharesOutstanding: number | null;
  sharePrice: number | null;
};

export type CompanyField = keyof CompanyInput;

// Fields that may legitimately be blank. Everything else is required, and
// any metric depending on a blank required field is SKIPPED rather than
// computed from a stand-in value.
export const OPTIONAL_FIELDS: ReadonlySet<CompanyField> = new Set<CompanyField>([
  'interestExpense',   // often only in the notes; a debt-free firm has none
  'inventory',         // absent for software and service businesses
  'totalDebt',         // must be assembled; a debt-free firm has none
  'sharesOutstanding', // only needed for per-share valuation
  'sharePrice',        // only needed to compare against the market
  'depreciationAmortization', // only needed for EV/EBITDA
]);

// Display names, shared by the input sidebar and the "missing data"
// notices, so a field is called the same thing in both places.
export const FIELD_LABELS: Record<CompanyField, string> = {
  revenue: 'Revenue',
  grossProfit: 'Gross profit',
  operatingIncome: 'Operating income',
  netIncome: 'Net income',
  interestExpense: 'Interest expense',
  totalAssets: 'Total assets',
  currentAssets: 'Current assets',
  inventory: 'Inventory',
  cash: 'Cash & equivalents',
  totalLiabilities: 'Total liabilities',
  currentLiabilities: 'Current liabilities',
  totalDebt: 'Total debt',
  shareholdersEquity: "Shareholders' equity",
  operatingCashFlow: 'Operating cash flow',
  capex: 'Capital expenditures',
  depreciationAmortization: 'Depreciation & amortisation',
  sharesOutstanding: 'Shares outstanding',
  sharePrice: 'Share price',
};

// Which of `keys` the user has not supplied. Callers use this to skip a
// whole analysis and say precisely what is needed, instead of computing
// something from stand-in values.
export function missingFields(c: CompanyInput, keys: readonly CompanyField[]): CompanyField[] {
  return keys.filter((k) => c[k] === null || !Number.isFinite(c[k] as number));
}

// Where to find each figure. Shown under the field, because several of
// these are not single line items and hunting for them was the slowest
// part of entering a company.
export const FIELD_HINTS: Record<CompanyField, string> = {
  revenue: 'Income statement, top line. Also called "net sales" or "total revenue".',
  grossProfit: 'Revenue minus cost of goods sold. If not shown, subtract COGS from revenue.',
  operatingIncome: 'Income statement, after operating expenses. Also called EBIT or "operating profit".',
  netIncome: 'Income statement, bottom line, after tax and interest.',
  interestExpense: 'Often in the notes rather than on the face of the income statement. Look for "interest expense, net". Enter 0 if the company has no debt.',
  totalAssets: 'Balance sheet, the total of the asset section.',
  currentAssets: 'Balance sheet, the "total current assets" subtotal (due within a year).',
  inventory: 'Balance sheet, within current assets. Enter 0 for software and service companies, which carry none.',
  cash: 'Balance sheet, "cash and cash equivalents". Include short-term investments if broken out.',
  totalLiabilities: 'Balance sheet, total of the liabilities section. Equals total assets minus total equity, including any noncontrolling interests.',
  currentLiabilities: 'Balance sheet, the "total current liabilities" subtotal (due within a year).',
  totalDebt: 'Usually must be assembled: short-term borrowings + current portion of long-term debt + long-term debt. Excludes payables and leases. Enter 0 if debt-free.',
  shareholdersEquity: 'Balance sheet, "total stockholders\' equity". Exclude minority interest if shown separately.',
  operatingCashFlow: 'Cash flow statement, "net cash provided by operating activities".',
  capex: 'Cash flow statement, investing section: "purchases of property, plant and equipment". Enter as a positive number.',
  depreciationAmortization: 'Cash flow statement, near the top, added back to net income. Needed for EBITDA; leave blank and EV/EBITDA is skipped rather than guessed.',
  sharesOutstanding: 'Cover page of the 10-K, or the share count used for diluted EPS.',
  sharePrice: "Today's market price per share.",
};

// A sensible default so the module opens with something real to see.
// (Approximate Apple-like figures, in billions — illustrative.) Converted
// to the active unit before it is shown (units.ts).
export const SAMPLE_UNITS = 'billions' as const;
export const SAMPLE_INPUT: CompanyInput = {
  revenue: 391,
  grossProfit: 180,
  operatingIncome: 123,
  netIncome: 94,
  interestExpense: 4,
  totalAssets: 365,
  currentAssets: 153,
  inventory: 7,
  cash: 30,
  totalLiabilities: 308,
  currentLiabilities: 176,
  totalDebt: 107,
  shareholdersEquity: 57,
  operatingCashFlow: 118,
  capex: 10,
  depreciationAmortization: 11,
  sharesOutstanding: 15.2,
  sharePrice: 230,
};

// ---- Verdict scale: every metric gets one of these ----
export type Health = 'good' | 'ok' | 'bad';

// ---- Value states (CALCULATION_SPEC §1.1) ----
//
//   available — inputs present and the result is interpretable
//   na        — Not available: a required input is missing
//   nm        — Not meaningful: the arithmetic works but cannot be read
//               normally (debt-to-equity on negative equity)
//   nd        — Not defined: the formula has no finite answer (a margin on
//               zero revenue)
//
// Only `available` carries a value. The other three are never rated, never
// counted in a verdict and never shown as a number: a ratio whose
// denominator has changed sign does not measure what its name says, and
// rating it "strong" is how MCD's debt-to-equity of -116.54x was shown.
export type ValueState = 'available' | 'na' | 'nm' | 'nd';

export type Metric = {
  key: string;
  label: string;
  state: ValueState;
  /** The figure, for `available` only; null in every other state. */
  value: number | null;
  display: string;      // "24.0%", "1.85×", or the state in words
  meaning: string;      // plain-English "what this tells you", or the reason
  // null when unrated: not available, a reconciliation error on an input,
  // or no guideline applies (financial companies). Never a rating on a
  // value that is not `available`.
  health: Health | null;
  verdict: string;      // short label ("strong", "unrated", "n/m")
  inputs: CompanyField[];  // which fields it was computed from
  higherIsBetter: boolean;
  /** Why the metric is not available, meaningful or defined, or why an
   *  available value carries no rating. */
  reason?: string;
  /** For `na`: the inputs that are missing. */
  missing?: CompanyField[];
};

/** What Vantage knows about the company besides its figures. */
export type AnalysisContext = { group?: FinancialGroup | null };

export const STATE_LABEL: Record<Exclude<ValueState, 'available'>, string> = {
  na: 'Not available', nm: 'Not meaningful', nd: 'Not defined',
};
const STATE_VERDICT: Record<Exclude<ValueState, 'available'>, string> = {
  na: 'n/a', nm: 'n/m', nd: 'n/d',
};

/** Only the metrics with a value. */
export const availableOnly = (ms: Metric[]): Metric[] => ms.filter((m) => m.state === 'available');

// Small helpers for formatting inside this file.
const pct = (x: number) => (x * 100).toFixed(1) + '%';
const mult = (x: number) => x.toFixed(2) + '×';   // ×
// Statement-scale money in the display unit, through the shared formatter
// so the analysis text, Valuation, LBO and M&A all write figures alike.
const money = (x: number) => fmtStatement(x, 1);

// Build a verdict from thresholds. `bands` is [goodAt, okAt] for
// higher-is-better metrics, or [goodBelow, okBelow] when lower is better.
function rate(value: number, bands: [number, number], higherIsBetter: boolean): { health: Health } {
  const [a, b] = bands;
  if (higherIsBetter) {
    if (value >= a) return { health: 'good' };
    if (value >= b) return { health: 'ok' };
    return { health: 'bad' };
  } else {
    if (value <= a) return { health: 'good' };
    if (value <= b) return { health: 'ok' };
    return { health: 'bad' };
  }
}

// ============================================================
// RECONCILIATION — do these figures describe a real company?
//
// Every ratio here is arithmetic on whatever the user typed. Without a
// check, revenue 90 with gross profit 180 yields a 200% gross margin, a
// 136.7% operating margin and a 104.4% net margin, and the tool rates all
// three STRONG. A product whose entire value is trustworthy
// interpretation must never put a confident verdict on nonsense.
//
// Three severities, because the distinction is real:
//   error   — the figures fail an arithmetic check (gross profit above
//             revenue; assets, liabilities and equity that do not
//             reconcile), so ratings that depend on them are withheld. It
//             says that the figures GIVEN do not fit together, not that a
//             filing is wrong: an item Spire does not collect can be the
//             whole reason (Phase 6C.2A.2, V-01).
//   caution — unusual but genuinely possible (a gain can push operating
//             income above gross profit, or net income above operating
//             income). Flagged, never suppressed.
//   info    — a real condition worth knowing, such as negative equity.
//             Never withholds a rating or a verdict (CALCULATION_SPEC §3.2).
// ============================================================

export type ReconSeverity = 'error' | 'caution' | 'info';

export type ReconIssue = {
  id: string;
  severity: ReconSeverity;
  fields: CompanyField[];   // which inputs to flag in the sidebar
  message: string;
  /** One line for the sidebar, where the message repeats under each field. */
  short?: string;
};

// Only compare figures the user actually supplied.
const both = (a: number | null, b: number | null): boolean =>
  a !== null && b !== null && Number.isFinite(a) && Number.isFinite(b);

export const NEGATIVE_EQUITY_REASON =
  "Shareholders' equity is negative, so ratios that divide by equity have no normal interpretation. Large buybacks or accumulated losses can lead to this.";
export const ZERO_EQUITY_REASON =
  "Shareholders' equity is zero, so ratios that divide by it have no answer.";

export function reconcile(c: CompanyInput, filed: { balanceDates?: BalanceDates } = {}): ReconIssue[] {
  const issues: ReconIssue[] = [];
  const err = (id: string, fields: CompanyField[], message: string, short?: string) =>
    issues.push({ id, severity: 'error', fields, message, ...(short ? { short } : {}) });
  const caution = (id: string, fields: CompanyField[], message: string, short?: string) =>
    issues.push({ id, severity: 'caution', fields, message, ...(short ? { short } : {}) });
  const info = (id: string, fields: CompanyField[], message: string) =>
    issues.push({ id, severity: 'info', fields, message });

  // ---- Income statement: each line is a subtotal of the one above ----
  if (both(c.grossProfit, c.revenue) && (c.grossProfit as number) > (c.revenue as number)) {
    err('gp>rev', ['grossProfit', 'revenue'],
      'Gross profit is larger than revenue. Gross profit is revenue minus the cost of goods sold, so it cannot exceed the top line.');
  }
  if (both(c.operatingIncome, c.grossProfit) && (c.operatingIncome as number) > (c.grossProfit as number)) {
    // Unusual, not impossible: a gain or other operating income recorded below
    // gross profit can exceed operating expenses (BA files it so). V-05.
    caution('oi>gp', ['operatingIncome', 'grossProfit'],
      'Operating income is larger than gross profit. That is unusual, because operating expenses normally reduce gross profit. A gain or other operating income recorded below gross profit can do it; so can a mistyped figure. These figures do not show which, so check the income statement.',
      'Operating income is larger than gross profit: unusual, but possible. See the note above the results.');
  }
  if (both(c.netIncome, c.operatingIncome) && (c.netIncome as number) > (c.operatingIncome as number)) {
    caution('ni>oi', ['netIncome', 'operatingIncome'],
      'Net income exceeds operating income. Possible through one-off gains, investment income or a tax benefit, but worth confirming.');
  }
  if (c.revenue !== null && (c.revenue as number) < 0) {
    err('rev<0', ['revenue'], 'Revenue cannot be negative.');
  }

  // ---- Balance sheet: subtotals and the accounting identity ----
  if (both(c.currentAssets, c.totalAssets) && (c.currentAssets as number) > (c.totalAssets as number)) {
    err('ca>ta', ['currentAssets', 'totalAssets'],
      'Current assets exceed total assets. Current assets are a subset of the total.');
  }
  // Liabilities above assets is negative equity: a real, reportable
  // condition (MCD, ABBV, LOW and others file it), not an impossibility.
  // Before Phase 3D this was an error, which withheld the ratings and the
  // verdict for every such company. A POSITIVE equity typed alongside it is
  // still caught, by the identity check below.
  const tlExceeds = both(c.totalLiabilities, c.totalAssets)
    && (c.totalLiabilities as number) > (c.totalAssets as number);
  const equityNonPositive = c.shareholdersEquity !== null && Number.isFinite(c.shareholdersEquity)
    && (c.shareholdersEquity as number) <= 0;
  if (equityNonPositive || (tlExceeds && c.shareholdersEquity === null)) {
    info('negative-equity', ['shareholdersEquity'],
      `Shareholders' equity is ${equityNonPositive && c.shareholdersEquity === 0 ? 'zero' : 'negative'}${tlExceeds ? ' (liabilities exceed assets)' : ''}. A real condition, not an error: large buybacks or accumulated losses can lead to it. Ratios that divide by equity are shown as not meaningful.`);
  }
  if (both(c.inventory, c.currentAssets) && (c.inventory as number) > (c.currentAssets as number)) {
    err('inv>ca', ['inventory', 'currentAssets'],
      'Inventory exceeds current assets. Inventory is one component of current assets.');
  }
  if (both(c.cash, c.currentAssets) && (c.cash as number) > (c.currentAssets as number)) {
    err('cash>ca', ['cash', 'currentAssets'],
      'Cash exceeds current assets. Cash is one component of current assets.');
  }
  if (both(c.currentLiabilities, c.totalLiabilities) && (c.currentLiabilities as number) > (c.totalLiabilities as number)) {
    err('cl>tl', ['currentLiabilities', 'totalLiabilities'],
      'Current liabilities exceed total liabilities. Current liabilities are a subset of the total.');
  }
  if (c.totalAssets !== null && (c.totalAssets as number) <= 0) {
    err('ta<=0', ['totalAssets'], 'Total assets must be greater than zero.');
  }

  // Assets = Liabilities + Equity. Tolerance of 1% of total assets, since
  // filings round and the user may be typing from a summary table. This is
  // the accounting check; nothing is adjusted to make it balance.
  //
  // What a gap establishes is arithmetic only. Assets minus liabilities is
  // what is left for ALL equity interests; the equity input is normally the
  // parent's share of it. Noncontrolling interests and redeemable equity are
  // not collected, so they can explain a positive gap, but so can a mistyped
  // figure, and the size or sign of the gap cannot tell them apart. The one
  // thing the data can add is a difference between the filed dates.
  if (c.totalAssets !== null && c.totalLiabilities !== null && c.shareholdersEquity !== null) {
    const implied = (c.totalAssets as number) - (c.totalLiabilities as number);
    const equity = c.shareholdersEquity as number;
    const gap = Math.abs(equity - implied);
    const tol = Math.max(Math.abs(c.totalAssets as number) * 0.01, 1e-9);
    if (gap > tol) {
      err('identity', ['shareholdersEquity', 'totalAssets', 'totalLiabilities'],
        (equity < implied
          ? `Assets minus liabilities leave ${money(implied)} for all equity interests, but shareholders' equity is ${money(equity)}: ${money(gap)} is unexplained. Shareholders' equity normally covers the parent company's owners only. Noncontrolling interests or redeemable equity, which Spire does not collect, could account for the rest; so could a mistyped figure.`
          : `Shareholders' equity is ${money(equity)}, which is ${money(gap)} more than the ${money(implied)} that assets minus liabilities leave. Noncontrolling interests usually push in the opposite direction, so check the three entries; a mistyped or incomplete figure could account for this.`)
        + (differentDates(filed.balanceDates) ?? '')
        + ' These figures alone cannot show which, so ratings that use them are withheld.',
        `Assets minus liabilities leave ${money(implied)}; shareholders' equity is ${money(equity)}. See the note above the results.`);
    }
  }

  // ---- Cash flow ----
  if (c.capex !== null && (c.capex as number) < 0) {
    caution('capex<0', ['capex'],
      'Capital expenditures are usually entered as a positive number, even though the cash flow statement shows them as an outflow.');
  }

  return issues;
}

/** " The filed dates differ …", or null when they agree or are not known. */
function differentDates(d: BalanceDates | undefined): string | null {
  if (!d) return null;
  const { totalAssets: a, totalLiabilities: l, shareholdersEquity: e } = d;
  if (!a || !l || !e || (a === l && l === e)) return null;
  return ` The filed dates also differ (assets ${a}, liabilities ${l}, equity ${e}), so some of the gap could be change between them.`;
}

// Fields caught by an ERROR. Any metric depending on one of these has its
// rating withheld: the value is still arithmetic, but a good/average/bad
// judgement on figures that do not fit together would be worse than none.
// Cautions and information never withhold anything.
export function unratableFields(issues: ReconIssue[]): Set<CompanyField> {
  const out = new Set<CompanyField>();
  for (const i of issues) {
    if (i.severity === 'error') for (const f of i.fields) out.add(f);
  }
  return out;
}

// Strip the verdict from any rated metric that leans on a contradicted field.
export function applyReconciliation(metrics: Metric[], issues: ReconIssue[]): Metric[] {
  const bad = unratableFields(issues);
  if (bad.size === 0) return metrics;
  return metrics.map((m) => {
    if (m.state !== 'available' || m.health === null) return m;
    const hit = m.inputs.find((f) => bad.has(f));
    if (!hit) return m;
    return { ...m, health: null, verdict: 'unrated' };
  });
}

// ============================================================
// THE METRIC BUILDER
//
// Each metric is defined once: its inputs, its rule for when the result
// cannot be read normally, its value and its guideline bands. build() then
// applies the same order everywhere:
//   1. not meaningful for this kind of company (banks, insurers), even
//      when the bank simply files no such figure
//   2. a required input missing            -> Not available, naming it
//   3. the metric's own rule (negative equity, a loss, zero revenue ...)
//   4. a non-finite result                 -> Not defined
//   5. a value, rated against the general guideline unless no guideline
//      applies to this kind of company.
// "Skip, never fake": no input is ever replaced by 0 or a stand-in.
// ============================================================

type Outcome =
  | { value: number }
  | { state: 'nm' | 'nd'; reason: string; display?: string };

type MetricSpec = {
  key: string;
  label: string;
  inputs: CompanyField[];
  higherIsBetter: boolean;
  bands: [number, number];
  fmt: (x: number) => string;
  meaning: (x: number) => string;
  /** Called only when every input is present and finite. */
  compute: (c: Num) => Outcome;
  /** Extra text after "Needs X" when this input is the missing one. */
  whyNeeded?: Partial<Record<CompanyField, string>>;
};

// Inside compute every input is known to be present; this type says so.
type Num = { [K in CompanyField]: number };

const LIQUIDITY_KEYS = new Set(['currentRatio', 'quickRatio', 'cashRatio']);

function absent(s: Pick<MetricSpec, 'key' | 'label' | 'inputs' | 'higherIsBetter'>,
  state: Exclude<ValueState, 'available'>, reason: string,
  extra: { display?: string; missing?: CompanyField[] } = {}): Metric {
  return {
    key: s.key, label: s.label, state, value: null,
    display: extra.display ?? STATE_LABEL[state],
    meaning: reason, reason, health: null, verdict: STATE_VERDICT[state],
    inputs: s.inputs, higherIsBetter: s.higherIsBetter,
    ...(extra.missing ? { missing: extra.missing } : {}),
  };
}

function build(c: CompanyInput, ctx: AnalysisContext, s: MetricSpec): Metric {
  const group = ctx.group ?? null;
  const missing = missingFields(c, s.inputs);

  // Brokers, exchanges and asset managers: an unclassified balance sheet
  // has no current figures, which is a property of the filer, not a gap.
  if (group === 'broker' && LIQUIDITY_KEYS.has(s.key)
      && (missing.includes('currentAssets') || missing.includes('currentLiabilities'))) {
    return absent(s, 'nm', UNCLASSIFIED_REASON);
  }
  // A bank's gross margin is not meaningful whether or not a gross profit
  // was filed (banks do not file one): the business model, not a data gap.
  if (group && NOT_MEANINGFUL[group].has(s.key)) {
    return absent(s, 'nm', FINANCIAL_REASON);
  }
  if (missing.length > 0) {
    const names = missing.map((f) => FIELD_LABELS[f].toLowerCase());
    const why = missing.map((f) => s.whyNeeded?.[f]).filter(Boolean).join(' ');
    return absent(s, 'na', `Needs ${names.join(', ')}.${why ? ' ' + why : ''}`, { missing });
  }

  const out = s.compute(c as Num);
  if ('state' in out) return absent(s, out.state, out.reason, { display: out.display });
  if (!Number.isFinite(out.value)) {
    return absent(s, 'nd', 'The formula has no finite answer for these figures.');
  }

  const v = out.value;
  const base = {
    key: s.key, label: s.label, state: 'available' as const, value: v,
    display: s.fmt(v), meaning: s.meaning(v),
    inputs: s.inputs, higherIsBetter: s.higherIsBetter,
  };
  if (!rateable(group)) return { ...base, health: null, verdict: 'unrated', reason: GUIDELINE_NOTE };
  return { ...base, ...verdictify(rate(v, s.bands, s.higherIsBetter)) };
}

// A denominator must be positive for a margin or turnover to mean anything.
// Zero has no answer; a negative one inverts the reading.
function perRevenue(num: number, revenue: number): Outcome {
  if (revenue === 0) return { state: 'nd', reason: 'Revenue is zero, so a margin is not defined.' };
  if (revenue < 0) return { state: 'nm', reason: 'Revenue is negative, so a margin has no normal reading.' };
  return { value: num / revenue };
}
function perAssets(num: number, assets: number): Outcome {
  if (assets <= 0) return { state: 'nd', reason: 'Total assets must be greater than zero for this ratio.' };
  return { value: num / assets };
}
function perEquity(num: number, equity: number): Outcome {
  if (equity <= 0) return { state: 'nm', reason: equity === 0 ? ZERO_EQUITY_REASON : NEGATIVE_EQUITY_REASON };
  return { value: num / equity };
}
/** Cents per dollar, without a sign: the sentence carries the direction. One decimal below 1¢. */
const cents = (x: number) => { const v = Math.abs(x) * 100; return `${v !== 0 && v < 0.95 ? v.toFixed(1) : v.toFixed(0)}¢`; };

function perCurrentLiabilities(num: number, cl: number): Outcome {
  if (cl === 0) return { state: 'nd', reason: 'There are no current liabilities, so the ratio is not defined.' };
  if (cl < 0) return { state: 'nm', reason: 'Current liabilities are negative, so the ratio has no normal reading.' };
  return { value: num / cl };
}

// ============================================================
// PROFITABILITY — what sales, assets and capital earned.
//
// The meaning sentences say what the figure measures and what it cannot
// show on its own (Phase 6C.2A.2). A loss is worded as a loss: a sentence
// written for a profit with a minus sign in it reads as nonsense.
// ============================================================
export function assessProfitability(c: CompanyInput, ctx: AnalysisContext = {}): Metric[] {
  const roe = build(c, ctx, {
    key: 'roe', label: 'Return on equity (ROE)', inputs: ['netIncome', 'shareholdersEquity'],
    higherIsBetter: true, bands: [0.15, 0.08], fmt: pct,
    meaning: (x) => (x < 0
      ? `The company lost ${cents(x)} for every $1 of shareholders' equity. For a given loss, a smaller equity base gives a larger negative ROE (see DuPont).`
      : `Net income was ${cents(x)} for every $1 of shareholders' equity. For a given net income, a smaller equity base gives a higher ROE (see DuPont).`),
    compute: (n) => perEquity(n.netIncome, n.shareholdersEquity),
  });

  const out: Metric[] = [
    build(c, ctx, {
      key: 'grossMargin', label: 'Gross margin', inputs: ['grossProfit', 'revenue'],
      higherIsBetter: true, bands: [0.40, 0.25], fmt: pct,
      meaning: (x) => (x < 0
        ? `Direct costs exceeded sales: ${cents(x)} was lost on every $1 sold before any other expense.`
        : `Of every $1 in sales, ${cents(x)} is left after the direct cost of what was sold. A higher figure can reflect pricing power, low direct costs or product mix.`),
      compute: (n) => perRevenue(n.grossProfit, n.revenue),
    }),
    build(c, ctx, {
      key: 'operatingMargin', label: 'Operating margin', inputs: ['operatingIncome', 'revenue'],
      higherIsBetter: true, bands: [0.15, 0.08], fmt: pct,
      meaning: (x) => (x < 0
        ? `Operations lost ${cents(x)} on each sales dollar, before interest and tax. One-off charges can be part of this.`
        : `After direct and operating costs, ${cents(x)} of each sales dollar remains, before interest and tax. One-off gains or charges can be part of it.`),
      compute: (n) => perRevenue(n.operatingIncome, n.revenue),
    }),
    build(c, ctx, {
      key: 'netMargin', label: 'Net margin', inputs: ['netIncome', 'revenue'],
      higherIsBetter: true, bands: [0.15, 0.05], fmt: pct,
      meaning: (x) => (x < 0
        ? `The bottom line: the company lost ${cents(x)} on every sales dollar after all costs, interest and taxes.`
        : `The bottom line: ${cents(x)} of every sales dollar is left as net income after all costs, interest and taxes.`),
      compute: (n) => perRevenue(n.netIncome, n.revenue),
    }),
    roe,
  ];

  // ---- ROIC: the return on capital actually employed ----
  //
  // A second view beside ROE. ROE divides net income by equity; ROIC divides
  // operating profit after tax by debt and equity together, less cash. They
  // differ in profit, capital, cash and tax, so the gap between them is not a
  // measure of borrowing (V-04). Whether an ROIC creates value depends on
  // the cost of capital, which Spire does not estimate.
  //
  //   NOPAT            = operating income x (1 - t)
  //   t (tax proxy)    = (pre-tax income - net income) / pre-tax income
  //   pre-tax income   = operating income - interest expense
  //   invested capital = debt + equity - cash   (ending balances)
  //
  // The tax rate is an APPROXIMATION (CALCULATION_SPEC §3.3): everything
  // between pre-tax income and net income is treated as tax, so one-off
  // items, equity-method income and minority interests land in it. It is
  // disclosed in the meaning text. Outside 0-100% it is not a tax rate.
  out.push(build(c, ctx, {
    key: 'roic', label: 'Return on invested capital (ROIC)',
    inputs: ['operatingIncome', 'interestExpense', 'netIncome', 'totalDebt', 'shareholdersEquity', 'cash'],
    higherIsBetter: true, bands: [0.15, 0.08], fmt: pct,
    whyNeeded: { interestExpense: 'ROIC derives its tax rate from operating income minus interest expense; no rate is assumed.' },
    meaning: (x) => {
      const pretax = (c.operatingIncome as number) - (c.interestExpense as number);
      const t = (pretax - (c.netIncome as number)) / pretax;
      const cmp = roe.state === 'available' && roe.value !== null
        ? ` ROE is ${pct(roe.value)}: the two use different profit and capital, so the gap can come from financing, cash, tax or one-off items.`
        : '';
      return `Operating income after an approximate tax was ${x < 0 ? 'a loss of ' : ''}${cents(x)} for every $1 of invested capital (debt plus equity, less cash). Whether that creates value depends on the cost of capital, which Spire does not estimate.${cmp} Tax rate approximated as ${pct(t)} from (operating income − interest − net income) ÷ (operating income − interest), which also absorbs one-off and non-operating items.`;
    },
    compute: (n) => {
      const pretax = n.operatingIncome - n.interestExpense;
      if (pretax <= 0) return { state: 'nm', reason: 'Pre-tax income (operating income minus interest) is zero or negative, so a tax rate cannot be derived and NOPAT has no normal reading.' };
      const t = (pretax - n.netIncome) / pretax;
      if (t < 0 || t >= 1) return { state: 'nm', reason: `The derived tax rate is ${pct(t)}, outside 0–100%. The gap between pre-tax and net income is not mostly tax here (one-off items, equity income or minority interests), so ROIC would mislead.` };
      const ic = n.totalDebt + n.shareholdersEquity - n.cash;
      if (ic <= 0) return { state: 'nm', reason: 'Invested capital (debt + equity − cash) is zero or negative, so a return on it has no normal reading.' };
      return { value: (n.operatingIncome * (1 - t)) / ic };
    },
  }));

  out.push(build(c, ctx, {
    key: 'roa', label: 'Return on assets (ROA)', inputs: ['netIncome', 'totalAssets'],
    higherIsBetter: true, bands: [0.08, 0.04], fmt: pct,
    meaning: (x) => `${x < 0 ? `The company lost ${cents(x)}` : `Net income was ${cents(x)}`} for every $1 of total assets. Interest is already deducted, so financing affects this too: with the same operating income and assets, more interest means a lower ROA.`,
    compute: (n) => perAssets(n.netIncome, n.totalAssets),
  }));

  return out;
}

// ============================================================
// LIQUIDITY — can it pay its short-term bills?
// ============================================================
export function assessLiquidity(c: CompanyInput, ctx: AnalysisContext = {}): Metric[] {
  return [
    build(c, ctx, {
      key: 'currentRatio', label: 'Current ratio', inputs: ['currentAssets', 'currentLiabilities'],
      higherIsBetter: true, bands: [1.5, 1.0], fmt: mult,
      meaning: (x) => `The company has $${x.toFixed(2)} of current assets for every $1 due within a year, on this balance-sheet date. Whether bills are met also depends on how soon those assets turn into cash.`,
      compute: (n) => perCurrentLiabilities(n.currentAssets, n.currentLiabilities),
    }),
    // Inventory blank means "not found", not "none": a software company
    // should enter 0 and get the ratio, rather than have us assume 0.
    build(c, ctx, {
      key: 'quickRatio', label: 'Quick ratio', inputs: ['currentAssets', 'inventory', 'currentLiabilities'],
      higherIsBetter: true, bands: [1.0, 0.7], fmt: mult,
      meaning: (x) => `Leaving out inventory, there is $${x.toFixed(2)} of current assets per $1 due within a year. This version still counts prepaid expenses and other current assets, which may not turn into cash.`,
      compute: (n) => perCurrentLiabilities(n.currentAssets - n.inventory, n.currentLiabilities),
    }),
    build(c, ctx, {
      key: 'cashRatio', label: 'Cash ratio', inputs: ['cash', 'currentLiabilities'],
      higherIsBetter: true, bands: [0.5, 0.2], fmt: mult,
      meaning: (x) => `The narrowest of the three: $${x.toFixed(2)} of cash per $1 due within a year. It leaves out receivables, short-term investments and credit lines.`,
      compute: (n) => perCurrentLiabilities(n.cash, n.currentLiabilities),
    }),
  ];
}

// ============================================================
// LEVERAGE — how much debt, and can it handle it?
// ============================================================
export const NET_INTEREST_INCOME_REASON =
  'A negative figure means net interest income: the company earns more interest than it pays, so coverage does not apply.';

export function assessLeverage(c: CompanyInput, ctx: AnalysisContext = {}): Metric[] {
  return [
    build(c, ctx, {
      key: 'debtToEquity', label: 'Debt-to-equity', inputs: ['totalDebt', 'shareholdersEquity'],
      higherIsBetter: false, bands: [1.0, 2.0], fmt: mult,
      meaning: (x) => `Interest-bearing debt is $${x.toFixed(2)} for every $1 of shareholders' equity. It compares two sources of funding; interest coverage and cash flow say more about whether the debt can be serviced.`,
      compute: (n) => perEquity(n.totalDebt, n.shareholdersEquity),
    }),
    build(c, ctx, {
      key: 'debtToAssets', label: 'Debt-to-assets', inputs: ['totalDebt', 'totalAssets'],
      higherIsBetter: false, bands: [0.3, 0.5], fmt: pct,
      meaning: (x) => `Interest-bearing debt equals ${(x * 100).toFixed(0)}% of total assets. Other liabilities, such as payables and deferred revenue, are not counted.`,
      compute: (n) => perAssets(n.totalDebt, n.totalAssets),
    }),
    // CALCULATION_SPEC §3.4. Before Phase 3D a zero or negative entry was
    // shown as "no debt cost" and rated as if coverage were 99x, which
    // also described net interest INCOME as a debt-free company.
    build(c, ctx, {
      key: 'interestCoverage', label: 'Interest coverage', inputs: ['operatingIncome', 'interestExpense'],
      higherIsBetter: true, bands: [6, 2.5], fmt: mult,
      meaning: (x) => x >= 0
        ? `Operating income was ${x.toFixed(1)} times interest expense${x < 1 ? ', so it did not cover interest this period' : ''}. The lower this is, the less operating income can fall before interest is not covered. Principal repayments are not counted.`
        : `Operating income is negative, so it does not cover the interest bill at all.`,
      compute: (n) => {
        if (n.interestExpense < 0) return { state: 'nm', reason: NET_INTEREST_INCOME_REASON };
        if (n.interestExpense === 0) {
          if (c.totalDebt !== null && Number.isFinite(c.totalDebt) && (c.totalDebt as number) > 0) {
            return { state: 'nm', reason: 'Debt is reported but interest expense is zero; check the figure.' };
          }
          return { state: 'nd', display: 'No interest expense',
            reason: 'The company reports no interest expense, so there is no interest bill to cover. Not rated.' };
        }
        return { value: n.operatingIncome / n.interestExpense };
      },
    }),
  ];
}

// ============================================================
// EFFICIENCY & CASH QUALITY — sales per dollar of assets, and how
// profit compares with operating cash flow.
// ============================================================
export function assessEfficiency(c: CompanyInput, ctx: AnalysisContext = {}): Metric[] {
  return [
    build(c, ctx, {
      key: 'assetTurnover', label: 'Asset turnover', inputs: ['revenue', 'totalAssets'],
      higherIsBetter: true, bands: [1.0, 0.5], fmt: mult,
      meaning: (x) => `Each $1 of assets went with $${x.toFixed(2)} of sales over the year. Asset needs differ by business: retailers tend to be high, utilities low.`,
      compute: (n) => perAssets(n.revenue, n.totalAssets),
    }),
    build(c, ctx, {
      key: 'fcfMargin', label: 'Free cash flow margin', inputs: ['operatingCashFlow', 'capex', 'revenue'],
      higherIsBetter: true, bands: [0.12, 0.05], fmt: pct,
      meaning: (x) => (x < 0
        ? `Capital spending was more than operating cash flow could pay for, a shortfall of ${cents(x)} per sales dollar. Cash on hand or new funding has to make up the difference.`
        : `Operating cash flow less capital spending leaves ${cents(x)} per sales dollar. Dividends, buybacks and debt repayment come after this, so not all of it is free to use.`),
      compute: (n) => perRevenue(n.operatingCashFlow - n.capex, n.revenue),
    }),
    // CALCULATION_SPEC §3.5. With a loss the ratio's sign and size mean
    // nothing: NI -5 and OCF -10 gave 2.00x, rated strong. A profit with
    // negative operating cash flow stays a value, and rates weak.
    build(c, ctx, {
      key: 'cashConversion', label: 'Cash conversion', inputs: ['operatingCashFlow', 'netIncome'],
      higherIsBetter: true, bands: [0.9, 0.7], fmt: mult,
      meaning: (x) => (x < 0
        ? `Operations used $${Math.abs(x).toFixed(2)} of cash for every $1 of net income. Working capital and gains recorded elsewhere can cause a gap; one year is not a pattern.`
        : `Operations produced $${x.toFixed(2)} of cash for every $1 of net income. Depreciation, working capital and one-off gains all move this; one year is not a pattern.`),
      compute: (n) => {
        if (n.netIncome === 0) return { state: 'nd', reason: 'Net income is zero, so cash per dollar of profit is not defined.' };
        if (n.netIncome < 0) return { state: 'nm', reason: "Cash conversion compares cash flow to profit; with a loss, the ratio's sign and size are not interpretable." };
        return { value: n.operatingCashFlow / n.netIncome };
      },
    }),
  ];
}

// ============================================================
// MULTIPLES — what the market is paying, not what the business earns.
//
// Every ratio above asks "is this a good business". These ask "is it
// cheap", which is a different question and the one the DCF then answers
// from scratch. Lower is cheaper for all four. A multiple on a zero or
// negative denominator is not a large or small number: a P/E on a loss
// would sort as "cheap", so it is Not meaningful.
// ============================================================
const MARKET_REASON = 'A share price and a share count above zero are needed for a market value.';

export function assessMultiples(c: CompanyInput, ctx: AnalysisContext = {}): Metric[] {
  const mcap = (n: Num): number | null =>
    n.sharePrice > 0 && n.sharesOutstanding > 0 ? n.sharePrice * n.sharesOutstanding : null;
  const noMarket: Outcome = { state: 'nm', reason: MARKET_REASON };

  return [
    build(c, ctx, {
      key: 'pe', label: 'Price / earnings', inputs: ['sharePrice', 'sharesOutstanding', 'netIncome'],
      higherIsBetter: false, bands: [15, 25], fmt: mult,
      meaning: (x) => `The shares are priced at ${x.toFixed(1)} times one year's earnings: ${currencySymbol()}${x.toFixed(2)} for every ${currencySymbol()}1 of net income. Those earnings may grow or shrink.`,
      compute: (n) => {
        const m = mcap(n);
        if (m === null) return noMarket;
        if (n.netIncome === 0) return { state: 'nd', reason: 'Net income is zero, so P/E is not defined.' };
        if (n.netIncome < 0) return { state: 'nm', reason: 'The company made a loss, so P/E has no normal reading. A negative P/E is not "cheap".' };
        return { value: m / n.netIncome };
      },
    }),
    // Enterprise value: what it costs to buy the whole business, debt
    // included and cash netted off, because you get the cash too.
    build(c, ctx, {
      key: 'evEbitda', label: 'EV / EBITDA',
      inputs: ['sharePrice', 'sharesOutstanding', 'totalDebt', 'cash', 'operatingIncome', 'depreciationAmortization'],
      higherIsBetter: false, bands: [10, 15], fmt: mult,
      meaning: (x) => `Market value plus debt, less cash, is ${x.toFixed(1)} times a year's operating income before depreciation and amortization. That is an earnings measure, not cash: capital spending, tax and working capital are left out.`,
      compute: (n) => {
        const m = mcap(n);
        if (m === null) return noMarket;
        const ebitda = n.operatingIncome + n.depreciationAmortization;
        if (ebitda === 0) return { state: 'nd', reason: 'EBITDA is zero, so the multiple is not defined.' };
        if (ebitda < 0) return { state: 'nm', reason: 'EBITDA is negative, so the multiple has no normal reading.' };
        const ev = m + n.totalDebt - n.cash;
        if (ev <= 0) return { state: 'nm', reason: 'Enterprise value is zero or negative (cash exceeds market value plus debt), so the multiple has no normal reading.' };
        return { value: ev / ebitda };
      },
    }),
    build(c, ctx, {
      key: 'pb', label: 'Price / book', inputs: ['sharePrice', 'sharesOutstanding', 'shareholdersEquity'],
      higherIsBetter: false, bands: [3, 6], fmt: mult,
      meaning: (x) => `The market values the company at ${x.toFixed(1)} times the book value of shareholders' equity. Book value leaves out much that a business builds itself, such as brands and know-how.`,
      compute: (n) => {
        const m = mcap(n);
        return m === null ? noMarket : perEquity(m, n.shareholdersEquity);
      },
    }),
    build(c, ctx, {
      key: 'ps', label: 'Price / sales', inputs: ['sharePrice', 'sharesOutstanding', 'revenue'],
      higherIsBetter: false, bands: [2, 5], fmt: mult,
      meaning: (x) => `The market pays ${currencySymbol()}${x.toFixed(2)} for every ${currencySymbol()}1 of annual revenue. It has a value even when there is a loss, but says nothing about costs or profit.`,
      compute: (n) => {
        const m = mcap(n);
        return m === null ? noMarket : perRevenue(m, n.revenue);
      },
    }),
  ];
}

// The metrics that HAVE a value. Kept under the original names for callers
// that only want figures (the sector comparison, the regression harness).
export const profitability = (c: CompanyInput, ctx: AnalysisContext = {}) => availableOnly(assessProfitability(c, ctx));
export const liquidity = (c: CompanyInput, ctx: AnalysisContext = {}) => availableOnly(assessLiquidity(c, ctx));
export const leverage = (c: CompanyInput, ctx: AnalysisContext = {}) => availableOnly(assessLeverage(c, ctx));
export const efficiency = (c: CompanyInput, ctx: AnalysisContext = {}) => availableOnly(assessEfficiency(c, ctx));
export const multiples = (c: CompanyInput, ctx: AnalysisContext = {}) => availableOnly(assessMultiples(c, ctx));

/** Every quality metric (profitability, liquidity, leverage, efficiency)
 *  in every state, reconciled. The Health and Summary tabs both use it. */
export function assessQuality(c: CompanyInput, ctx: AnalysisContext = {}): Metric[] {
  return applyReconciliation([
    ...assessProfitability(c, ctx), ...assessLiquidity(c, ctx),
    ...assessLeverage(c, ctx), ...assessEfficiency(c, ctx),
  ], reconcile(c));
}

// ============================================================
// DUPONT — the arithmetic of ROE: three ratios that multiply to it.
// It shows how the number is built, not why the business earns it, and
// the multiplier counts every claim ahead of the parent's equity, not
// only borrowing (V-02).
// ROE = Net Margin  ×  Asset Turnover  ×  Equity Multiplier
// ============================================================
export type DuPont = {
  netMargin: number;
  assetTurnover: number;
  /** null when equity <= 0: the multiplier, and ROE, are not meaningful. */
  equityMultiplier: number | null;
  roe: number | null;              // the three multiplied back together
  roeReported: number | null;      // net income / equity, as a cross-check
  driver: string;                  // how the three combine, in words
};

// Returns null when any of the four inputs is missing, or revenue or assets
// are not positive. Callers must render nothing rather than a partial
// decomposition. With negative equity, margin and turnover are still shown
// and the leverage factor is explained instead of computed.
export function dupont(c: CompanyInput): DuPont | null {
  if (!has(c.netIncome, c.revenue, c.totalAssets, c.shareholdersEquity)) return null;
  const ni = c.netIncome as number, rev = c.revenue as number;
  const ta = c.totalAssets as number, eq = c.shareholdersEquity as number;
  if (rev <= 0 || ta <= 0) return null;
  const netMargin = ni / rev;
  const assetTurnover = rev / ta;

  if (eq <= 0) {
    return {
      netMargin, assetTurnover, equityMultiplier: null, roe: null, roeReported: null,
      driver: `Shareholders' equity is ${eq === 0 ? 'zero' : 'negative'}, so the equity multiplier and ROE itself are not meaningful. Net margin (${pct(netMargin)}) and asset turnover (${mult(assetTurnover)}) do not use equity and can still be read.`,
    };
  }

  const equityMultiplier = ta / eq;
  const roe = netMargin * assetTurnover * equityMultiplier;
  const roeReported = ni / eq;

  // No factor is called the cause or graded: the three are different units,
  // and the same ROE can be built many ways.
  const roa = `${pct(netMargin)} net margin × ${mult(assetTurnover)} asset turnover`;
  let driver: string;
  if (ni < 0) {
    driver = `Net income is negative, and that is what makes ROE ${pct(roe)}. The arithmetic is ${roa} × ${mult(equityMultiplier)} equity multiplier: turnover and the multiplier only scale the loss against equity.`;
  } else if (ni === 0) {
    driver = `Net income is zero, so ROE is ${pct(roe)} whatever the asset turnover (${mult(assetTurnover)}) and equity multiplier (${mult(equityMultiplier)}) are.`;
  } else {
    driver = `${roa} is a ${pct(ni / ta)} return on assets. Assets are ${mult(equityMultiplier)} equity, which makes that ${pct(roe)} on equity.`;
    if (equityMultiplier >= 3) {
      driver += ` The multiplier counts all liabilities, not only borrowing: ${c.totalDebt !== null && c.totalDebt >= 0
        ? `interest-bearing debt is ${pct(c.totalDebt / ta)} of assets here.`
        : 'there is no debt figure here to separate the two.'}`;
      // A debt of 0 and interest being paid do not fit together (CME).
      if (c.totalDebt === 0 && c.interestExpense !== null && c.interestExpense > 0) {
        driver += ' That uses a debt figure of 0, yet interest expense is reported too, so the figure may not cover all borrowing.';
      }
    } else {
      driver += ' A high margin with slow turnover and a thin margin with fast turnover can reach the same return on assets.';
    }
  }

  return { netMargin, assetTurnover, equityMultiplier, roe, roeReported, driver };
}

// Every argument must be a real, finite number.
function has(...vals: (number | null)[]): boolean {
  return vals.every((v) => v !== null && Number.isFinite(v));
}

// Attach the verdict label text to a rated metric.
function verdictify(r: { health: Health }): { health: Health; verdict: string } {
  const labels: Record<Health, string> = { good: 'strong', ok: 'average', bad: 'weak' };
  return { health: r.health, verdict: labels[r.health] };
}

// Re-export formatters for the UI layer's convenience.
export const vfmt = { pct, mult, money };
