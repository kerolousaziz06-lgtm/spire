// ============================================================
// experimentFramework.ts -- accounting experiments with adjustable
// assumptions (Phase 5E.4A; ACCOUNTING_LAB_ANALYSIS_SPEC §2).
//
// An experiment is data: variables with bounds, steps and units; variants
// (the columns) that each build a candidate document from those values;
// and the report figures to compare. Previewing builds the candidates and
// replays each through the engine (`evaluate`, pure and cached by document
// object). Nothing here posts, saves or touches the student's session: a
// preview reads `ctx.doc` and never writes to it, so the recorded business,
// its undo history and the saved scenarios cannot change while the student
// explores.
//
// Rules this file guarantees (tested in verify:accounting-lab, section T):
//
//   - Every figure in a column is a field of that column's engine report.
//     The only arithmetic here is the difference between two columns (and
//     the few stated sums named in `formula`), never a statement figure.
//   - Values outside a variable's bounds or off its step are not evaluated:
//     the preview is invalid and says why. A value the engine refuses is
//     evaluated and its refusal shown, not hidden.
//   - A preview is valid only when every column that could be applied, and
//     the baseline, were accepted by the engine.
//   - `decideApply` allows Apply only for the latest values (never a stale
//     or invalid preview), only for a variant that may be applied
//     (Comparison only variants never can), and only when the candidate is
//     accepted. It returns the document to commit as one undo step.
// ============================================================
import { prorate, type Cents, type CostFlow, type Report, type Transaction } from '../accounting';
import {
  changeSettings, evaluate, loadScenario, SIMPLE_DOCUMENT,
  type LabDocument, type LabScenario,
} from './document';
import { COST_FLOW_LABEL, describe, fmtCents, friendlyErrors } from './view';

// ---- vocabulary --------------------------------------------------------------------------------

/**
 * What differs between the columns of an experiment. The four are kept apart on purpose (ANALYSIS_SPEC §2.2,
 * decision D9): a different transaction is a different business; a different measurement is the same business
 * reported another way; a counterfactual is a treatment that is not GAAP, shown only to compare; a timing
 * difference changes when cash moves and nothing else.
 */
export type ChangeKind = 'activity' | 'measurement' | 'counterfactual' | 'timing';

export const CHANGE_KIND: Record<ChangeKind, { title: string; text: string }> = {
  activity: { title: 'Real economic activity', text: 'The columns record different transactions: what the business did is different.' },
  measurement: { title: 'Accounting measurement', text: 'The columns record identical transactions. Only how they are measured differs, so cash before income tax is the same in each.' },
  counterfactual: { title: 'Counterfactual comparison', text: 'A column shows a treatment that is not GAAP. It is there to compare against and can never be applied to your business.' },
  timing: { title: 'Payment timing', text: 'The columns differ only in when cash is paid. The expense recorded is the same.' },
};

/** The standing of a variant (ACCOUNTS_SPEC §1). Comparison only variants are never applicable. */
export type Standing = 'gaap' | 'gaapUsOnly' | 'simplified' | 'comparisonOnly' | 'recorded';

export const STANDING_LABEL: Record<Standing, string> = {
  gaap: 'US GAAP',
  gaapUsOnly: 'US GAAP only',
  simplified: 'Simplified',
  comparisonOnly: 'Comparison only, not GAAP',
  recorded: 'Your records',
};

export type VariableUnit = 'percent' | 'money' | 'years' | 'months' | 'units' | 'step';

/** One adjustable assumption. Values are in display units: whole percent, whole dollars, years, months, units. */
export interface VariableSpec {
  key: string;
  label: string;
  unit: VariableUnit;
  min: number;
  max: number;
  step: number;
  default: number;
  help: string;
  /** Shown first; the others sit behind "More assumptions". */
  primary: boolean;
  /** The variants the variable affects, when not all of them (shown beside the control). */
  affects?: string;
}

export type Values = Record<string, number>;

export interface VariantSpec {
  id: string;
  label: string;
  standing: Standing;
  change: ChangeKind;
  /** One sentence on what this column is. */
  note: string;
}

export interface OutputSpec {
  key: string;
  label: string;
  format: 'money' | 'ratio';
  primary: boolean;
  /** Reads the figure from an engine report; null when it is not defined (a ratio with a zero or negative base). */
  read: (r: Report) => number | null;
  /** The stated formula, for figures that are not a single report field. */
  formula?: string;
}

/** What the experiment works on: the student's business and saved scenarios, read only. */
export interface ExperimentContext {
  doc: LabDocument;
  scenarios: readonly LabScenario[];
  /** The saved scenario chosen for the scenario comparison. */
  compareScenarioId?: string | null;
}

export type Built = { ok: true; doc: LabDocument } | { ok: false; message: string };

export type ExperimentId =
  | 'inventory' | 'depreciation' | 'creditLosses' | 'revenue' | 'financing' | 'taxTiming'
  | 'businessCostFlow' | 'branch' | 'compareScenario';

export interface ExperimentDefinition {
  id: ExperimentId;
  /** 'idea': a small business of its own; 'business': the student's own recorded business. */
  group: 'idea' | 'business';
  title: string;
  question: string;
  /** The kind of difference the experiment is mainly about. */
  change: ChangeKind;
  variables: (ctx: ExperimentContext) => VariableSpec[];
  variants: (ctx: ExperimentContext) => VariantSpec[];
  defaultBaseline: (ctx: ExperimentContext) => string;
  build: (variant: string, values: Values, ctx: ExperimentContext) => Built;
  outputs: OutputSpec[];
  /** Two or three sentences connecting the figures, filled from the preview. */
  explain: (p: ValidPreview, ctx: ExperimentContext, values: Values) => string[];
  details: { formulas: string[]; assumptions: string[]; definitions: string[] };
  /**
   * How an applicable variant is committed: 'replace' opens it as the student's business (asking first unless the
   * business is the untouched default); 'settings' applies its settings to the student's recorded business; null:
   * nothing in this experiment can be applied.
   */
  apply: 'replace' | 'settings' | null;
  /** Null when the experiment can run; otherwise why not, in words. */
  available: (ctx: ExperimentContext) => string | null;
}

// ---- preview -----------------------------------------------------------------------------------

export type Column =
  | { variant: VariantSpec; ok: true; doc: LabDocument; report: Report; figures: Record<string, number | null>; diff: Record<string, number | null> }
  | { variant: VariantSpec; ok: false; doc: LabDocument | null; reasons: string[] };

export type ValidPreview = { ok: true; values: Values; baseline: string; columns: Column[]; sentences: string[] };
export type Preview = ValidPreview | { ok: false; values: Values; baseline: string; errors: string[]; columns: Column[] };

const UNIT_WORD: Record<VariableUnit, (n: number) => string> = {
  percent: (n) => `${n}%`,
  money: (n) => fmtCents(n * 100, { symbol: true }),
  years: (n) => `${n} year${n === 1 ? '' : 's'}`,
  months: (n) => `${n} month${n === 1 ? '' : 's'}`,
  units: (n) => `${n.toLocaleString('en-US')} units`,
  step: (n) => (n === 0 ? 'the opening position' : `#${n}`),
};
export const fmtVariable = (v: VariableSpec, n: number) => UNIT_WORD[v.unit](n);

/** Bounds and steps. An empty list means the values can be evaluated. */
export function validateValues(vars: readonly VariableSpec[], values: Values): string[] {
  const errors: string[] = [];
  for (const v of vars) {
    const x = values[v.key];
    if (typeof x !== 'number' || !Number.isFinite(x)) { errors.push(`${v.label}: enter a number.`); continue; }
    if (x < v.min || x > v.max) { errors.push(`${v.label} must be between ${fmtVariable(v, v.min)} and ${fmtVariable(v, v.max)}.`); continue; }
    const k = (x - v.min) / v.step;
    if (Math.abs(k - Math.round(k)) > 1e-9) errors.push(`${v.label} moves in steps of ${fmtVariable(v, v.step)} from ${fmtVariable(v, v.min)}.`);
  }
  return errors;
}

export const defaultValues = (vars: readonly VariableSpec[]): Values => Object.fromEntries(vars.map((v) => [v.key, v.default]));

/** The values the experiment uses: stored values that are still valid for each variable, otherwise the default. */
export function valuesFor(def: ExperimentDefinition, ctx: ExperimentContext, stored: Values | undefined): Values {
  const vars = def.variables(ctx);
  const out = defaultValues(vars);
  if (stored) for (const v of vars) if (validateValues([v], stored).length === 0) out[v.key] = stored[v.key];
  return out;
}

export const sameValues = (a: Values, b: Values) => {
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => a[k] === b[k]);
};

/**
 * Builds and evaluates every variant for these values and compares each with the baseline. Pure: `ctx` is read,
 * never written, and no document passed in is modified.
 */
export function previewExperiment(def: ExperimentDefinition, values: Values, baseline: string, ctx: ExperimentContext): Preview {
  const variants = def.variants(ctx);
  const base = variants.some((v) => v.id === baseline) ? baseline : def.defaultBaseline(ctx);
  const unavailable = def.available(ctx);
  if (unavailable) return { ok: false, values, baseline: base, errors: [unavailable], columns: [] };
  const invalid = validateValues(def.variables(ctx), values);
  if (invalid.length) return { ok: false, values, baseline: base, errors: invalid, columns: [] };

  const raw = variants.map((variant) => {
    const built = def.build(variant.id, values, ctx);
    if (!built.ok) return { variant, ok: false as const, doc: null, reasons: [built.message] };
    const e = evaluate(built.doc);
    if (!e.ok) {
      const tx = e.failedAt !== null ? built.doc.transactions[e.failedAt] ?? null : null;
      const at = e.failedAt !== null ? `Step ${e.failedAt + 1} (${tx ? describe(tx, built.doc) : 'a transaction'}) is refused: ` : '';
      // The refusal in words, read against the position just before the refused step (as the forms do).
      const before = e.failedAt !== null ? evaluate({ ...built.doc, transactions: built.doc.transactions.slice(0, e.failedAt) }) : null;
      const reasons = before && before.ok ? friendlyErrors(e.errors, tx, before.run.final.report) : e.errors.map((x) => x.message);
      return { variant, ok: false as const, doc: built.doc, reasons: reasons.map((m) => at + m) };
    }
    const report = e.run.final.report;
    const figures: Record<string, number | null> = {};
    for (const o of def.outputs) figures[o.key] = o.read(report);
    return { variant, ok: true as const, doc: built.doc, report, figures, diff: {} as Record<string, number | null> };
  });

  const b = raw.find((c) => c.variant.id === base);
  const columns: Column[] = raw.map((c) => {
    if (!c.ok || !b || !b.ok) return c;
    const diff: Record<string, number | null> = {};
    for (const o of def.outputs) {
      const x = c.figures[o.key], y = b.figures[o.key];
      diff[o.key] = x === null || y === null ? null : x - y;
    }
    return { ...c, diff };
  });
  // The baseline must be accepted. With adjustable assumptions, so must every column that could be applied: a refusal
  // there is caused by the values, so the whole preview is invalid and the last valid one stays on screen. With no
  // assumptions to adjust (another cost flow on the student's own records), a refused column is a result in itself and
  // is shown with its reason beside the others; it can never be applied.
  const hasVariables = def.variables(ctx).length > 0;
  const blocking = columns.filter((c) => !c.ok && (c.variant.id === base || (hasVariables && c.variant.standing !== 'comparisonOnly')));
  if (blocking.length) {
    return { ok: false, values, baseline: base, errors: blocking.flatMap((c) => (c.ok ? [] : c.reasons.map((r) => `${c.variant.label}: ${r}`))), columns };
  }
  const valid: ValidPreview = { ok: true, values, baseline: base, columns, sentences: [] };
  valid.sentences = def.explain(valid, ctx, values);
  return valid;
}

// ---- apply -------------------------------------------------------------------------------------

export type ApplyRefusal = 'notApplicable' | 'stale' | 'invalid' | 'comparisonOnly' | 'refused' | 'unchanged';
export type ApplyDecision =
  | { ok: true; doc: LabDocument; variant: VariantSpec; mode: 'replace' | 'settings' }
  | { ok: false; reason: ApplyRefusal; message: string };

const refuse = (reason: ApplyRefusal, message: string): ApplyDecision => ({ ok: false, reason, message });

/** Whether a variant could ever be applied in this experiment (whatever the values). */
export function isApplicable(def: ExperimentDefinition, v: VariantSpec): boolean {
  return def.apply !== null && v.standing !== 'comparisonOnly' && v.change !== 'counterfactual';
}

/**
 * Whether the variant may be applied now, and the document to commit if so. `draft` is what the controls show;
 * `preview` is the last preview evaluated. A preview for other values than the draft is stale.
 */
export function decideApply(def: ExperimentDefinition, draft: Values, preview: Preview | null, variantId: string, ctx: ExperimentContext): ApplyDecision {
  if (def.apply === null) return refuse('notApplicable', 'Nothing in this comparison is applied: it only compares.');
  const variant = def.variants(ctx).find((v) => v.id === variantId);
  if (!variant) return refuse('notApplicable', 'Choose a version to apply.');
  if (!isApplicable(def, variant)) return refuse('comparisonOnly', `${variant.label} is shown for comparison only and cannot be applied to your business.`);
  if (!preview || !sameValues(draft, preview.values)) return refuse('stale', 'The preview is still updating for the latest assumptions. Apply is available once it has caught up.');
  if (!preview.ok) return refuse('invalid', 'The current assumptions cannot be evaluated, so there is nothing to apply. The figures shown are the last valid preview.');
  const col = preview.columns.find((c) => c.variant.id === variantId);
  if (!col || !col.ok) return refuse('refused', `${variant.label} was refused by the engine for these assumptions.`);
  if (def.apply === 'settings') {
    const current = ctx.doc.settings;
    const next = col.doc.settings;
    if (JSON.stringify(effectiveSettings(current)) === JSON.stringify(effectiveSettings(next))) return refuse('unchanged', `Your business already uses ${variant.label}.`);
    const r = changeSettings(ctx.doc, next);
    if (!r.ok) return refuse('refused', `${variant.label} cannot be applied: ${r.errors.map((e) => e.message).join('; ')}`);
    return { ok: true, doc: r.doc, variant, mode: 'settings' };
  }
  // Replace: the candidate is an ordinary document whose every transaction the engine accepted.
  if (!evaluate(col.doc).ok) return refuse('refused', `${variant.label} was refused by the engine.`);
  return { ok: true, doc: col.doc, variant, mode: 'replace' };
}

const effectiveSettings = (s: LabDocument['settings']) => ({ tax: s.incomeTax, flow: s.inventoryCostFlow ?? 'fifo' });

// ---- reading reports -----------------------------------------------------------------------------

const bal = (id: keyof Report['balances']) => (r: Report) => r.balances[id] ?? 0;
const directLine = (r: Report, key: string) => r.cashFlow.operatingDirect.lines.find((l) => l.key === key)?.amount ?? 0;
const ratio = (n: number, d: number): number | null => (d > 0 ? n / d : null);

const OUT = {
  revenue: { key: 'revenue', label: 'Revenue', format: 'money', primary: true, read: (r) => r.incomeStatement.totalRevenue },
  cogs: { key: 'cogs', label: 'Cost of goods sold', format: 'money', primary: true, read: (r) => r.incomeStatement.totalCostOfSales },
  grossProfit: { key: 'grossProfit', label: 'Gross profit', format: 'money', primary: true, read: (r) => r.incomeStatement.grossProfit },
  inventory: { key: 'inventory', label: 'Ending inventory', format: 'money', primary: true, read: bal('inventory') },
  pretax: { key: 'pretax', label: 'Pre-tax income', format: 'money', primary: false, read: (r) => r.incomeStatement.pretaxIncome },
  taxExpense: { key: 'taxExpense', label: 'Income tax expense', format: 'money', primary: false, read: (r) => r.incomeStatement.totalIncomeTax },
  taxPayable: { key: 'taxPayable', label: 'Income tax payable', format: 'money', primary: false, read: bal('incomeTaxPayable') },
  taxPaid: {
    key: 'taxPaid', label: 'Cash paid for income taxes', format: 'money', primary: false,
    read: (r) => -directLine(r, 'incomeTaxesPaid'), formula: 'The direct method’s “income taxes paid” line, shown as a positive payment.',
  },
  netIncome: { key: 'netIncome', label: 'Net income', format: 'money', primary: true, read: (r) => r.incomeStatement.netIncome },
  operating: { key: 'operating', label: 'Operating cash flow', format: 'money', primary: false, read: (r) => r.cashFlow.operatingIndirect.total },
  operatingPreTax: {
    key: 'operatingPreTax', label: 'Operating cash flow before income taxes paid', format: 'money', primary: false,
    read: (r) => r.cashFlow.operatingIndirect.total - directLine(r, 'incomeTaxesPaid'),
    formula: 'Operating cash flow + cash paid for income taxes (both from the cash flow statement).',
  },
  investing: { key: 'investing', label: 'Investing cash flow', format: 'money', primary: false, read: (r) => r.cashFlow.investing.total },
  financing: { key: 'financing', label: 'Financing cash flow', format: 'money', primary: false, read: (r) => r.cashFlow.financing.total },
  cash: { key: 'cash', label: 'Cash at the end', format: 'money', primary: true, read: (r) => r.cashFlow.closingCash },
  totalAssets: { key: 'totalAssets', label: 'Total assets', format: 'money', primary: false, read: (r) => r.balanceSheet.totalAssets },
  totalLiabilities: { key: 'totalLiabilities', label: 'Total liabilities', format: 'money', primary: false, read: (r) => r.balanceSheet.totalLiabilities },
  totalEquity: { key: 'totalEquity', label: 'Total equity', format: 'money', primary: false, read: (r) => r.balanceSheet.totalEquity },
} satisfies Record<string, OutputSpec>;

const out = (o: OutputSpec, primary: boolean): OutputSpec => ({ ...o, primary });

// ---- building documents --------------------------------------------------------------------------

const usd = (dollars: number): Cents => Math.round(dollars * 100);

/** A fresh company with `cash` dollars of cash funded by shares. */
function company(name: string, cash: number, tax: { enabled: boolean; rate: number } = { enabled: false, rate: 0.25 }): LabDocument {
  return { ...SIMPLE_DOCUMENT, name, opening: { balances: { cash: usd(cash), commonStockAndApic: usd(cash) } }, settings: { incomeTax: { ...tax } }, transactions: [] };
}

/** Numbers the transactions t1, t2, ... in order (Transaction ids are what linked steps refer to). */
type Draft = { [K in Transaction['kind']]: Omit<Extract<Transaction, { kind: K }>, 'id'> }[Transaction['kind']];
function withSteps(doc: LabDocument, steps: (Draft | null)[]): LabDocument {
  const kept = steps.filter((s): s is Draft => s !== null);
  return { ...doc, transactions: kept.map((s, i) => ({ ...s, id: `t${i + 1}` }) as Transaction) };
}

const ok = (doc: LabDocument): Built => ({ ok: true, doc });
const pct = (n: number) => n / 100;

/** Figures of one column of a valid preview. */
const fig = (p: ValidPreview, id: string, key: string): number => {
  const c = p.columns.find((x) => x.variant.id === id);
  return c && c.ok ? (c.figures[key] ?? 0) : 0;
};
const colOk = (p: ValidPreview, id: string) => { const c = p.columns.find((x) => x.variant.id === id); return c && c.ok ? c : null; };
const label = (p: ValidPreview, id: string) => p.columns.find((x) => x.variant.id === id)?.variant.label ?? id;
const money = (c: number) => fmtCents(c, { symbol: true });
const absMoney = (c: number) => money(Math.abs(c));
const allEqual = (p: ValidPreview, key: string) => {
  const xs = p.columns.filter((c) => c.ok).map((c) => (c.ok ? c.figures[key] : null));
  return xs.every((x) => x === xs[0]);
};

const POLICY_NOTE = 'A measurement policy is chosen to reflect how the business actually uses its goods or assets and is applied consistently; it is not picked to reach a particular figure.';

// ---- A. inventory measurement ------------------------------------------------------------------

const FLOW_VARIANTS: VariantSpec[] = [
  { id: 'fifo', label: COST_FLOW_LABEL.fifo, standing: 'gaap', change: 'measurement', note: 'First in, first out: the oldest costs go to cost of goods sold first.' },
  { id: 'movingAverage', label: COST_FLOW_LABEL.movingAverage, standing: 'gaap', change: 'measurement', note: 'Each sale takes the average cost of the units on hand at that moment.' },
  { id: 'lifo', label: COST_FLOW_LABEL.lifo, standing: 'gaapUsOnly', change: 'measurement', note: 'Last in, first out: the newest costs go first. US GAAP only, prohibited under IFRS; a business using LIFO for tax must also use it in its financial reports.' },
];

function explainFlows(p: ValidPreview): string[] {
  const s: string[] = [];
  const base = p.baseline;
  const purchased = (() => { const c = colOk(p, base); return c ? c.report.subledgers.inventory.purchased.cost + c.report.subledgers.inventory.opening.cost : 0; })();
  s.push(`Every column records the same purchases and sales. Cost of goods sold and ending inventory add up to ${money(purchased)} in each column: the cost flow decides only how that cost is split between them.`);
  const others = p.columns.filter((c) => c.ok && c.variant.id !== base);
  const widest = others.reduce<Column | null>((m, c) => (c.ok && (!m || !m.ok || Math.abs(c.diff.cogs ?? 0) > Math.abs(m.diff.cogs ?? 0)) ? c : m), null);
  if (widest && widest.ok && (widest.diff.cogs ?? 0) !== 0) {
    const d = widest.diff.cogs ?? 0;
    s.push(`${widest.variant.label} gives cost of goods sold of ${money(widest.figures.cogs ?? 0)}, ${absMoney(d)} ${d > 0 ? 'more' : 'less'} than ${label(p, base)}, so gross profit is ${absMoney(d)} ${d > 0 ? 'lower' : 'higher'} and ending inventory ${absMoney(d)} ${d > 0 ? 'lower' : 'higher'}.`);
  } else if (widest) s.push(`With these prices, every cost flow gives the same cost of goods sold, ${money(fig(p, base, 'cogs'))}.`);
  if (allEqual(p, 'operatingPreTax')) {
    s.push(allEqual(p, 'operating')
      ? `Operating cash flow is ${money(fig(p, base, 'operating'))} in every column: changing the cost flow measures the same cash differently and moves no cash.${allEqual(p, 'taxExpense') ? '' : ' Income tax expense differs because tax is measured on pre-tax income, but none of it has been paid here.'}`
      : 'Cash before income tax is identical in every column. Operating cash flow differs only by the income tax actually paid.');
  }
  return s;
}

const inventory: ExperimentDefinition = {
  id: 'inventory',
  group: 'idea',
  title: 'Inventory cost flow',
  question: 'Prices changed between two purchases. Which cost goes to the goods sold, and what does that change?',
  change: 'measurement',
  variables: () => [
    { key: 'priceChange', label: 'Change in purchase price', unit: 'percent', min: -30, max: 30, step: 1, default: 20, primary: true, help: 'How much the second batch of 100 units cost per unit compared with the first batch at $10.00.' },
    { key: 'unitsSold', label: 'Units sold', unit: 'units', min: 10, max: 200, step: 10, default: 150, primary: true, help: 'Units sold at $20.00 each, out of the 200 bought.' },
    { key: 'taxRate', label: 'Income tax rate', unit: 'percent', min: 0, max: 40, step: 1, default: 25, primary: false, help: 'Tax is accrued on pre-tax income (the Lab’s simplified tax) and none of it is paid in this experiment.' },
  ],
  variants: () => FLOW_VARIANTS,
  defaultBaseline: () => 'fifo',
  build: (variant, v) => {
    const flow = variant as CostFlow;
    const unit2 = Math.round(1000 * (100 + v.priceChange) / 100); // cents per unit of the second batch
    const doc = company('Inventory cost flow experiment', 100_000, { enabled: true, rate: pct(v.taxRate) });
    return ok(withSteps({ ...doc, settings: { ...doc.settings, inventoryCostFlow: flow } }, [
      { kind: 'purchaseInventory', cost: 100 * 1000, payment: 'cash', units: 100 },
      { kind: 'purchaseInventory', cost: 100 * unit2, payment: 'cash', units: 100 },
      { kind: 'sale', price: v.unitsSold * 2000, costOfGoods: 0, payment: 'cash', units: v.unitsSold },
    ]));
  },
  outputs: [OUT.cogs, OUT.grossProfit, OUT.inventory, OUT.netIncome, OUT.taxExpense, OUT.taxPaid, OUT.operating, OUT.operatingPreTax, out(OUT.cash, false)],
  explain: (p) => explainFlows(p),
  details: {
    formulas: [
      'FIFO: units sold take the oldest layer’s cost first. LIFO: the newest layer’s cost first. Moving average: average cost of the units on hand at the time of the sale (total cost ÷ units), rounded to the cent.',
      'Gross profit = revenue − cost of goods sold. Income tax = rate × pre-tax income (no benefit on a loss).',
      'Cost of goods sold + ending inventory = cost of everything purchased, under every cost flow.',
    ],
    assumptions: [
      'One inventory item, perpetual records, 100 units bought at $10.00, then 100 at the changed price, both paid in cash; then the units sold at $20.00 each, for cash.',
      'Income tax is accrued and not paid during the year, so operating cash flow is the same in every column. If tax were paid, cash would differ only by the tax paid.',
      'LIFO is permitted under US GAAP only and prohibited under IFRS (IAS 2). Under US tax law a business that uses LIFO for tax must also use it in its financial reports (IRC §472(c)); the Lab does not model tax by method.',
      POLICY_NOTE,
    ],
    definitions: [
      'Cost flow: the assumption that decides which purchase costs leave inventory when goods are sold. It is a measurement policy, not a fact about which physical units left.',
      'Ending inventory: the cost of the units still on hand.',
    ],
  },
  apply: 'replace',
  available: () => null,
};

// ---- B. depreciation -----------------------------------------------------------------------------

const EQUIPMENT_COST = 50_000;
const EXPECTED_UNITS = 100_000;

const depreciation: ExperimentDefinition = {
  id: 'depreciation',
  group: 'idea',
  title: 'Depreciation methods',
  question: 'A machine costs $50,000. How much of that cost belongs to this year, under each method?',
  change: 'measurement',
  variables: () => [
    { key: 'life', label: 'Useful life', unit: 'years', min: 3, max: 10, step: 1, default: 5, primary: true, help: 'How long the business expects to use the machine.' },
    { key: 'salvagePct', label: 'Salvage value', unit: 'percent', min: 0, max: 40, step: 5, default: 10, primary: true, help: 'What the machine is expected to be worth at the end of its life, as a share of its $50,000 cost.' },
    { key: 'unitsUsed', label: 'Units produced this year', unit: 'units', min: 0, max: 50_000, step: 1_000, default: 25_000, primary: false, affects: 'Units of production only', help: 'Out of 100,000 units the machine is expected to produce over its life.' },
  ],
  variants: () => [
    { id: 'straightLine', label: 'Straight line', standing: 'gaap', change: 'measurement', note: 'The same amount every month of the useful life.' },
    { id: 'decliningBalance', label: 'Double-declining balance', standing: 'gaap', change: 'measurement', note: 'Twice the straight-line rate on the carrying amount: more in the early years, less later.' },
    { id: 'unitsOfProduction', label: 'Units of production', standing: 'gaap', change: 'measurement', note: 'In proportion to the units the machine produced this year.' },
  ],
  defaultBaseline: () => 'straightLine',
  build: (variant, v) => {
    const salvage = usd(EQUIPMENT_COST * v.salvagePct / 100);
    const method = variant as 'straightLine' | 'decliningBalance' | 'unitsOfProduction';
    const purchase: Draft = method === 'unitsOfProduction'
      ? { kind: 'purchaseEquipment', cost: usd(EQUIPMENT_COST), salvage, usefulLifeYears: v.life, payment: 'cash', method, totalUnits: EXPECTED_UNITS }
      : method === 'decliningBalance'
        ? { kind: 'purchaseEquipment', cost: usd(EQUIPMENT_COST), salvage, usefulLifeYears: v.life, payment: 'cash', method, decliningFactor: 2 }
        : { kind: 'purchaseEquipment', cost: usd(EQUIPMENT_COST), salvage, usefulLifeYears: v.life, payment: 'cash' };
    return ok(withSteps(company('Depreciation experiment', 100_000), [
      purchase,
      method === 'unitsOfProduction' ? { kind: 'depreciate', assetId: 't1', months: 12, units: v.unitsUsed } : { kind: 'depreciate', assetId: 't1', months: 12 },
    ]));
  },
  outputs: [
    { key: 'depreciation', label: 'Depreciation expense', format: 'money', primary: true, read: bal('depreciationExpense') },
    OUT.netIncome,
    {
      key: 'carrying', label: 'Carrying amount of the machine', format: 'money', primary: true,
      read: (r) => r.balances.propertyPlantEquipment - r.balances.accumulatedDepreciation,
      formula: 'Equipment at cost − accumulated depreciation (both from the balance sheet).',
    },
    out(OUT.operating, true), OUT.investing, out(OUT.cash, false), OUT.totalAssets,
  ],
  explain: (p) => {
    const s: string[] = [];
    const base = p.baseline;
    const asset = colOk(p, base)?.report.subledgers.assets[0];
    if (asset) s.push(`Every column records the same purchase for ${money(asset.cost)}. Over the machine’s whole life each method depreciates the same ${money(asset.cost - asset.salvage)} (cost less salvage); the methods differ in how much falls in each year.`);
    for (const c of p.columns) {
      if (!c.ok || c.variant.id === base) continue;
      const d = c.diff.depreciation ?? 0;
      s.push(d === 0
        ? `${c.variant.label}: depreciation of ${money(c.figures.depreciation ?? 0)} this year, the same as ${label(p, base)}.`
        : `${c.variant.label}: depreciation of ${money(c.figures.depreciation ?? 0)} this year, ${absMoney(d)} ${d > 0 ? 'more' : 'less'} than ${label(p, base)}, so net income and the carrying amount are ${absMoney(d)} ${d > 0 ? 'lower' : 'higher'}.`);
    }
    if (allEqual(p, 'operating')) s.push(`Depreciation moves no cash: operating cash flow is ${money(fig(p, base, 'operating'))} in every column, and the purchase is the same investing outflow of ${absMoney(fig(p, base, 'investing'))}.`);
    return s;
  },
  details: {
    formulas: [
      'Straight line: (cost − salvage) × months ÷ (useful life in months).',
      'Double-declining balance: carrying amount × 2 ÷ useful life in years for a year, switching to straight line when that is larger, and never below salvage.',
      'Units of production: (cost − salvage) × units produced ÷ units expected over the life.',
      'Carrying amount = cost − accumulated depreciation.',
    ],
    assumptions: [
      'A machine bought for $50,000 in cash at the start of the year and used for 12 months; no income tax.',
      'Units of production assumes 100,000 units over the machine’s life; the units slider affects that column only.',
      'One year only: the later years of each schedule arrive with multi-period accounting (Phase 5E.5).',
      POLICY_NOTE,
    ],
    definitions: [
      'Depreciation: the allocation of an asset’s cost, less salvage, over the periods that use it. It is not a cash payment and not a market valuation.',
      'Salvage value: what the business expects to recover at the end of the asset’s useful life.',
    ],
  },
  apply: 'replace',
  available: () => null,
};

// ---- C. credit losses ----------------------------------------------------------------------------

const CREDIT_SALES = 40_000;
const COLLECTED = 30_000;

const creditLosses: ExperimentDefinition = {
  id: 'creditLosses',
  group: 'idea',
  title: 'Credit losses',
  question: 'Some customers will not pay. When does the loss reduce profit: when it is expected, or when the business gives up on a customer?',
  change: 'measurement',
  variables: () => [
    { key: 'lossRate', label: 'Expected loss rate', unit: 'percent', min: 0, max: 20, step: 1, default: 5, primary: true, help: 'The share of the $40,000 of receivables the business expects not to collect. An estimate.' },
    { key: 'writtenOff', label: 'Written off', unit: 'money', min: 0, max: 10_000, step: 100, default: 1_500, primary: true, help: 'Receivables from customers the business gives up on this year.' },
    { key: 'recovered', label: 'Recovered later', unit: 'money', min: 0, max: 5_000, step: 100, default: 500, primary: false, help: 'Cash received from a customer whose balance had been written off.' },
  ],
  variants: () => [
    { id: 'allowance', label: 'Allowance method', standing: 'gaap', change: 'measurement', note: 'Expected losses are recorded as expense when the sales are made, through an allowance (US GAAP, ASC 326).' },
    { id: 'directWriteOff', label: 'Direct write-off', standing: 'comparisonOnly', change: 'counterfactual', note: 'Expense only when a balance is written off. Not US GAAP for material amounts: comparison only, never applied.' },
  ],
  defaultBaseline: () => 'allowance',
  build: (variant, v) => {
    const W = usd(v.writtenOff), R = usd(v.recovered), AR = usd(CREDIT_SALES);
    const doc = company('Credit loss experiment', 10_000);
    const sale: Draft = { kind: 'sale', price: AR, costOfGoods: 0, payment: 'credit' };
    const collect: Draft = { kind: 'collectReceivable', amount: usd(COLLECTED) };
    if (variant === 'allowance') {
      return ok(withSteps(doc, [
        sale,
        { kind: 'estimateCreditLosses', expectedLossRate: pct(v.lossRate) },
        W > 0 ? { kind: 'writeOffReceivable', amount: W } : null,
        collect,
        R > 0 ? { kind: 'recoverReceivable', amount: R } : null,
      ]));
    }
    // Counterfactual, built from the engine's own kinds so every figure is still the engine's: the expense is
    // recorded only at the write-off (an allowance raised to exactly the amount and used at once), and a recovery
    // reverses expense instead of restoring an allowance. Receivables are 40,000 when the write-off happens, so the
    // rate W ÷ 40,000 is exact in parts per million for any whole number of cents divisible by 4; checked here.
    if (W > 0 && (W * 1_000_000) % AR !== 0) return { ok: false, message: 'This write-off cannot be expressed exactly for the comparison.' };
    return ok(withSteps(doc, [
      sale,
      W > 0 ? { kind: 'estimateCreditLosses', expectedLossRate: W / AR } : null,
      W > 0 ? { kind: 'writeOffReceivable', amount: W } : null,
      collect,
      R > 0 ? { kind: 'recoverReceivable', amount: R, allowanceRelease: R } : null,
    ]));
  },
  outputs: [
    { key: 'creditLoss', label: 'Credit loss expense', format: 'money', primary: true, read: bal('creditLossExpense') },
    {
      key: 'netReceivables', label: 'Receivables, net of the allowance', format: 'money', primary: true,
      read: (r) => r.balances.accountsReceivable - (r.balances.allowanceForCreditLosses ?? 0),
      formula: 'Accounts receivable − allowance for credit losses (both from the balance sheet).',
    },
    OUT.netIncome,
    OUT.cash,
    { key: 'grossReceivables', label: 'Receivables before the allowance', format: 'money', primary: false, read: bal('accountsReceivable') },
    { key: 'allowanceBal', label: 'Allowance for credit losses', format: 'money', primary: false, read: (r) => r.balances.allowanceForCreditLosses ?? 0 },
    OUT.operating,
  ],
  explain: (p, _ctx, v) => {
    const s: string[] = [];
    const a = colOk(p, 'allowance'), d = colOk(p, 'directWriteOff');
    if (a) s.push(`Allowance method: ${money(a.figures.creditLoss ?? 0)} of credit loss expense, recorded when ${v.lossRate}% of receivables was expected to go unpaid, before any customer was written off. A write-off then uses the allowance and adds no expense.`);
    if (d) s.push(`Direct write-off (comparison only, not US GAAP): ${money(d.figures.creditLoss ?? 0)} of expense, recorded only as balances are given up on, net of recoveries. Net income differs from the allowance method by ${absMoney((d.figures.netIncome ?? 0) - (a?.figures.netIncome ?? 0))}.`);
    if (allEqual(p, 'cash')) s.push(`Cash is ${money(fig(p, 'allowance', 'cash'))} in both: estimating or writing off a loss moves no cash; only collections do.`);
    return s;
  },
  details: {
    formulas: [
      'Allowance = expected loss rate × gross receivables at the estimate; the expense is the increase in the allowance.',
      'Write-off: receivables and the allowance fall together; no expense and no cash.',
      'Recovery: the receivable is restored against the allowance and collected in cash.',
      'Net receivables = gross receivables − allowance.',
    ],
    assumptions: [
      '$40,000 of services sold on credit, one estimate of expected losses, the write-off, $30,000 collected, then any recovery. No income tax.',
      'The direct write-off column is built from the same transactions with the expense moved to the write-off and the recovery reducing expense. It is not US GAAP when the amounts are material, and cannot be applied.',
      'One estimate in the year; a re-estimate at year end is not part of this experiment.',
    ],
    definitions: [
      'Allowance for credit losses: a contra-asset holding the receivables the business expects not to collect (current expected credit losses, ASC 326).',
      'Write-off: removing a receivable the business no longer expects to collect.',
    ],
  },
  apply: 'replace',
  available: () => null,
};

// ---- D. revenue recognition ---------------------------------------------------------------------

const revenue: ExperimentDefinition = {
  id: 'revenue',
  group: 'idea',
  title: 'Revenue timing',
  question: 'A customer pays in advance for a year of service. How much of the payment is revenue so far?',
  change: 'counterfactual',
  variables: () => [
    { key: 'amount', label: 'Amount received in advance', unit: 'money', min: 1_200, max: 60_000, step: 600, default: 12_000, primary: true, help: 'Paid in cash at the start, for service delivered evenly over the service period.' },
    { key: 'monthsProvided', label: 'Months of service provided', unit: 'months', min: 0, max: 12, step: 1, default: 3, primary: true, help: 'How much of the service the business has delivered so far.' },
    { key: 'servicePeriod', label: 'Service period', unit: 'months', min: 1, max: 12, step: 1, default: 12, primary: false, help: 'The length of the arrangement. Months provided cannot be more than this.' },
  ],
  variants: () => [
    { id: 'overTime', label: 'As the service is provided', standing: 'gaap', change: 'measurement', note: 'Revenue for the months delivered; the rest is a contract liability (ASC 606).' },
    { id: 'immediate', label: 'All at receipt (incorrect)', standing: 'comparisonOnly', change: 'counterfactual', note: 'Revenue for the whole payment on the day it arrives, before any service. Incorrect under ASC 606: comparison only, never applied.' },
  ],
  defaultBaseline: () => 'overTime',
  build: (variant, v) => {
    const doc = company('Revenue timing experiment', 10_000);
    if (variant === 'overTime') {
      return ok(withSteps(doc, [
        { kind: 'receiveAdvance', amount: usd(v.amount), coverageMonths: v.servicePeriod },
        { kind: 'recognizeDeferred', contractId: 't1', months: v.monthsProvided },
      ]));
    }
    // Counterfactual: the same cash recorded as if it were a sale completed on receipt (the engine's cash sale with
    // no goods). Labelled incorrect; never applicable.
    return ok(withSteps(doc, [{ kind: 'sale', price: usd(v.amount), costOfGoods: 0, payment: 'cash' }]));
  },
  outputs: [
    OUT.revenue,
    { key: 'deferred', label: 'Contract liability (deferred revenue)', format: 'money', primary: true, read: (r) => r.balances.deferredRevenue ?? 0 },
    OUT.netIncome,
    OUT.cash,
    OUT.operating, OUT.totalLiabilities, OUT.totalEquity,
  ],
  explain: (p, _ctx, v) => {
    const s: string[] = [];
    const g = colOk(p, 'overTime'), x = colOk(p, 'immediate');
    if (g) s.push(`${v.monthsProvided} of ${v.servicePeriod} months of service have been provided, so ${money(g.figures.revenue ?? 0)} of the ${money(usd(v.amount))} received is revenue and ${money(g.figures.deferred ?? 0)} is still owed to the customer as service: a liability.`);
    if (g && x) {
      const d = (x.figures.netIncome ?? 0) - (g.figures.netIncome ?? 0);
      s.push(d === 0
        ? 'With all the service provided, the incorrect column happens to show the same revenue.'
        : `The incorrect column (comparison only) shows all ${money(x.figures.revenue ?? 0)} as revenue on receipt, before the service exists, overstating net income by ${absMoney(d)} and showing no liability for the service still owed.`);
    }
    if (allEqual(p, 'cash')) s.push(`Cash is ${money(fig(p, 'overTime', 'cash'))} in both columns: when revenue is recognized does not change when the money arrived.`);
    return s;
  },
  details: {
    formulas: [
      'Revenue so far = amount received × months provided ÷ service period, rounded to the cent (cumulatively, so the months add up to the whole amount).',
      'Contract liability = amount received − revenue recognized.',
    ],
    assumptions: [
      'A service delivered evenly over the period, paid in full in advance in cash. No income tax.',
      'The incorrect column records the same cash as revenue on receipt. That is not GAAP: revenue is recognized when (or as) the service is provided (ASC 606). It is shown only to compare and can never be applied.',
    ],
    definitions: [
      'Contract liability (deferred revenue): the business’s obligation to provide service it has already been paid for.',
      'Recognition: recording an item in the statements in the period it belongs to.',
    ],
  },
  apply: 'replace',
  available: () => null,
};

// ---- E. financing choices ------------------------------------------------------------------------

const MACHINE = 50_000;
const SERVICE_REVENUE = 30_000;

const financing: ExperimentDefinition = {
  id: 'financing',
  group: 'idea',
  title: 'Financing choices',
  question: 'The business needs $50,000 of equipment. What changes if it pays from cash, borrows, or issues shares?',
  change: 'activity',
  variables: () => [
    { key: 'share', label: 'Share of the cost financed', unit: 'percent', min: 0, max: 100, step: 10, default: 100, primary: true, affects: 'Borrow and issue shares', help: 'The part of the $50,000 raised from a lender or from shareholders; the rest comes from cash.' },
    { key: 'rate', label: 'Interest rate on the loan', unit: 'percent', min: 0, max: 15, step: 1, default: 8, primary: true, affects: 'Borrow only', help: 'Annual rate; a full year of interest is paid in cash.' },
  ],
  variants: () => [
    { id: 'cash', label: 'Pay from cash', standing: 'gaap', change: 'activity', note: 'The business pays from the cash it already has.' },
    { id: 'borrow', label: 'Borrow', standing: 'gaap', change: 'activity', note: 'A loan for the financed share, with a year of interest paid.' },
    { id: 'equity', label: 'Issue shares', standing: 'gaap', change: 'activity', note: 'New shares for the financed share; no interest.' },
  ],
  defaultBaseline: () => 'cash',
  build: (variant, v) => {
    const raised = usd(MACHINE * v.share / 100);
    const doc = company('Financing experiment', 100_000);
    const sale: Draft = { kind: 'sale', price: usd(SERVICE_REVENUE), costOfGoods: 0, payment: 'cash' };
    const buy: Draft = { kind: 'purchaseEquipment', cost: usd(MACHINE), salvage: 0, usefulLifeYears: 10, payment: 'cash' };
    if (variant === 'borrow' && raised > 0) {
      return ok(withSteps(doc, [
        { kind: 'borrow', amount: raised, classification: 'noncurrent', annualRate: pct(v.rate) },
        buy, sale,
        v.rate > 0 ? { kind: 'accrueInterest', loanId: 't1', principal: raised, months: 12, settlement: 'paid' } : null,
      ]));
    }
    if (variant === 'equity' && raised > 0) return ok(withSteps(doc, [{ kind: 'issueEquity', amount: raised }, buy, sale]));
    return ok(withSteps(doc, [buy, sale]));
  },
  outputs: [
    { key: 'interest', label: 'Interest expense', format: 'money', primary: true, read: bal('interestExpense') },
    OUT.netIncome,
    out(OUT.totalLiabilities, true),
    {
      key: 'debtToEquity', label: 'Debt to equity', format: 'ratio', primary: true,
      read: (r) => ratio(r.balances.notesPayableCurrent + r.balances.notesPayableNoncurrent, r.balanceSheet.totalEquity),
      formula: 'Notes payable (current and noncurrent) ÷ total equity. Not meaningful when equity is zero or negative.',
    },
    out(OUT.cash, true), OUT.totalEquity, OUT.operating, OUT.investing, OUT.financing,
  ],
  explain: (p, _ctx, v) => {
    const s: string[] = [];
    s.push(`Every column records the same purchase of equipment for ${money(usd(MACHINE))} and the same ${money(usd(SERVICE_REVENUE))} of revenue. They differ in where the money came from: different transactions, so a real economic difference rather than a measurement choice.`);
    const b = colOk(p, 'borrow'), e = colOk(p, 'equity'), c = colOk(p, 'cash');
    if (b && c && v.share > 0) {
      const d = (b.figures.netIncome ?? 0) - (c.figures.netIncome ?? 0);
      s.push(`Borrowing ${money(usd(MACHINE * v.share / 100))} at ${v.rate}% adds ${money(b.figures.interest ?? 0)} of interest${d === 0 ? '' : `, so net income is ${absMoney(d)} lower than paying from cash`}; the loan is a liability of ${money(b.figures.totalLiabilities ?? 0)}.`);
    }
    if (e && c && v.share > 0) s.push(`Issuing shares adds no interest: net income is the same as paying from cash, and equity is ${absMoney((e.figures.totalEquity ?? 0) - (c.figures.totalEquity ?? 0))} higher. The new shareholders own part of the business instead.`);
    if (v.share === 0) s.push('With nothing financed, all three columns record the same transactions.');
    return s;
  },
  details: {
    formulas: [
      'Interest = principal × annual rate × 12 ÷ 12, paid in cash (an operating cash outflow under US GAAP).',
      'Debt to equity = notes payable ÷ total equity.',
    ],
    assumptions: [
      'Opening cash $100,000 from shareholders. The equipment is bought for cash at the start of the year; the borrowed or issued amount arrives first. $30,000 of services are sold for cash. No depreciation and no income tax, so the columns differ only through financing.',
      'The loan is noncurrent and outstanding all year; no principal is repaid.',
    ],
    definitions: [
      'Financing activities: cash from and to lenders and shareholders (borrowing, repayment, issuing shares, dividends).',
      'Debt to equity: how much of the business is funded by lenders for each dollar funded by shareholders. The Lab reports it; it does not rate it.',
    ],
  },
  apply: 'replace',
  available: () => null,
};

// ---- F. tax timing -----------------------------------------------------------------------------

const taxTiming: ExperimentDefinition = {
  id: 'taxTiming',
  group: 'idea',
  title: 'Tax timing',
  question: 'A profitable year: how do income tax expense, tax owed and tax actually paid differ?',
  change: 'timing',
  variables: () => [
    { key: 'rate', label: 'Income tax rate', unit: 'percent', min: 0, max: 40, step: 1, default: 25, primary: true, help: 'A flat rate on pre-tax income (the Lab’s simplified tax).' },
    { key: 'paidShare', label: 'Share of the tax paid during the year', unit: 'percent', min: 0, max: 100, step: 5, default: 50, primary: true, affects: 'Partly paid only', help: 'The rest is still owed at the end of the year.' },
  ],
  variants: () => [
    { id: 'paidInFull', label: 'Tax paid in full', standing: 'simplified', change: 'timing', note: 'All of the year’s tax is paid in cash during the year.' },
    { id: 'partlyPaid', label: 'Tax partly paid', standing: 'simplified', change: 'timing', note: 'Part of the tax is paid; the rest is owed at the end of the year.' },
    { id: 'noTax', label: 'No income tax', standing: 'simplified', change: 'measurement', note: 'The Lab’s income tax setting off: no tax is measured. The activity is identical.' },
  ],
  defaultBaseline: () => 'paidInFull',
  build: (variant, v) => {
    const doc = company('Tax timing experiment', 100_000, { enabled: variant !== 'noTax', rate: pct(v.rate) });
    const pretax = withSteps(doc, [
      { kind: 'sale', price: usd(40_000), costOfGoods: 0, payment: 'cash' },
      { kind: 'payOperatingExpense', amount: usd(10_000) },
    ]);
    if (variant === 'noTax') return ok(pretax);
    // The tax owed comes from the engine (the year's accrual), then a share of it is paid.
    const e = evaluate(pretax);
    if (!e.ok) return { ok: false, message: 'The year before tax could not be evaluated.' };
    const owed = e.run.final.report.balances.incomeTaxPayable;
    const paid = prorate(owed, variant === 'paidInFull' ? 100 : v.paidShare, 100);
    return ok(paid > 0 ? withSteps(doc, [...pretax.transactions.map(({ id: _id, ...t }) => t as Draft), { kind: 'payIncomeTax', amount: paid }]) : pretax);
  },
  outputs: [
    out(OUT.taxExpense, true), out(OUT.taxPayable, true), out(OUT.taxPaid, true), out(OUT.operating, true),
    OUT.pretax, out(OUT.netIncome, false), OUT.operatingPreTax, out(OUT.cash, false),
  ],
  explain: (p, _ctx, v) => {
    const s: string[] = [];
    if (allEqual(p, 'pretax')) s.push(`Pre-tax income is ${money(fig(p, p.baseline, 'pretax'))} in every column: the business activity is identical.`);
    const f = colOk(p, 'paidInFull'), q = colOk(p, 'partlyPaid');
    if (f && q) {
      s.push(`Income tax expense is ${money(f.figures.taxExpense ?? 0)} whether it is paid in full or in part: the expense follows pre-tax income, not the payment.`);
      const d = (q.figures.operating ?? 0) - (f.figures.operating ?? 0);
      s.push(d === 0
        ? `With ${v.paidShare}% paid, both columns paid the same tax, so their operating cash flow is the same.`
        : `Operating cash flow differs by ${absMoney(d)}, exactly the difference in tax paid (${money(q.figures.taxPaid ?? 0)} against ${money(f.figures.taxPaid ?? 0)}). The ${money(q.figures.taxPayable ?? 0)} not yet paid is a liability, income tax payable.`);
    }
    if (allEqual(p, 'operatingPreTax')) s.push(`Before income taxes paid, operating cash flow is ${money(fig(p, p.baseline, 'operatingPreTax'))} in every column.`);
    return s;
  },
  details: {
    formulas: [
      'Income tax expense = rate × pre-tax income (no benefit on a loss).',
      'Income tax payable = income tax expense − tax paid.',
      'Tax paid in the partly paid column = share × the year’s tax, rounded to the cent.',
      'Operating cash flow before income taxes paid = operating cash flow + cash paid for income taxes.',
    ],
    assumptions: [
      '$40,000 of services sold for cash and $10,000 of operating costs paid in cash. Opening cash $100,000.',
      'Simplified: a flat statutory rate on pre-tax income, no deferred tax, no instalment rules. Deferred tax belongs to a later phase.',
      'Income taxes paid are operating cash flows under US GAAP.',
    ],
    definitions: [
      'Income tax expense: the tax that belongs to this year’s income, recorded whether or not it has been paid.',
      'Income tax payable: tax owed and not yet paid, a current liability.',
      'Cash taxes paid: the tax actually paid in cash, shown in operating activities.',
    ],
  },
  apply: 'replace',
  available: () => null,
};

// ---- your business: cost flow, branches and saved scenarios -----------------------------------

const STANDARD_OUTPUTS: OutputSpec[] = [
  OUT.revenue, OUT.netIncome, OUT.cash, out(OUT.totalAssets, true),
  OUT.totalLiabilities, OUT.totalEquity, OUT.operating, OUT.investing, OUT.financing,
];

const reportOf = (doc: LabDocument): Report | null => { const e = evaluate(doc); return e.ok ? e.run.final.report : null; };

const businessCostFlow: ExperimentDefinition = {
  id: 'businessCostFlow',
  group: 'business',
  title: 'Your inventory, another cost flow',
  question: 'Your business’s recorded purchases and sales, measured under each cost flow.',
  change: 'measurement',
  variables: () => [],
  variants: () => FLOW_VARIANTS,
  defaultBaseline: (ctx) => ctx.doc.settings.inventoryCostFlow ?? 'fifo',
  build: (variant, _v, ctx) => {
    const r = changeSettings(ctx.doc, { ...ctx.doc.settings, inventoryCostFlow: variant as CostFlow });
    return ok(r.ok ? r.doc : r.candidate);
  },
  outputs: [OUT.cogs, OUT.grossProfit, OUT.inventory, OUT.netIncome, OUT.taxExpense, OUT.taxPaid, OUT.operating, OUT.operatingPreTax, out(OUT.cash, false)],
  explain: (p) => explainFlows(p),
  details: {
    formulas: inventory.details.formulas,
    assumptions: [
      'Every column replays your recorded transactions; only the cost flow setting differs. Applying a cost flow changes that setting on your business as one step you can undo; no transaction is edited.',
      'A cost flow that a recorded transaction cannot satisfy (for example LIFO after a write-down entered without the inputs LIFO needs) is refused and cannot be applied.',
      ...inventory.details.assumptions.slice(2),
    ],
    definitions: inventory.details.definitions,
  },
  apply: 'settings',
  available: (ctx) => {
    const r = reportOf(ctx.doc);
    if (!r || r.subledgers.inventory.mode !== 'units' || r.subledgers.inventory.sales.length === 0) {
      return 'Your business has no inventory sold by units yet. Record a purchase and a sale with units (or start from the Lantern Books template) to compare cost flows on your own figures.';
    }
    return null;
  },
};

const branch: ExperimentDefinition = {
  id: 'branch',
  group: 'business',
  title: 'What if from here',
  question: 'Your business as recorded, against a branch that keeps only the transactions up to a point.',
  change: 'activity',
  variables: (ctx) => {
    const n = ctx.doc.transactions.length;
    return [{ key: 'at', label: 'Branch after', unit: 'step', min: 0, max: Math.max(0, n - 1), step: 1, default: Math.max(0, n - 1), primary: true, help: 'The branch keeps the transactions up to and including this one and leaves out the rest.' }];
  },
  variants: () => [
    { id: 'recorded', label: 'Your business as recorded', standing: 'recorded', change: 'activity', note: 'Every transaction you recorded.' },
    { id: 'branch', label: 'Branch', standing: 'recorded', change: 'activity', note: 'The same business, without the later transactions.' },
  ],
  defaultBaseline: () => 'recorded',
  build: (variant, v, ctx) => (variant === 'recorded'
    ? ok(ctx.doc)
    : ok({ ...ctx.doc, name: branchName(ctx.doc.name, v.at), transactions: ctx.doc.transactions.slice(0, v.at) })),
  outputs: STANDARD_OUTPUTS,
  explain: (p, ctx, v) => {
    const n = ctx.doc.transactions.length;
    const left = ctx.doc.transactions.slice(v.at);
    const list = left.slice(0, 3).map((t, i) => `#${v.at + i + 1} ${describe(t, ctx.doc)}`).join('; ');
    const s = [`The branch keeps ${v.at === 0 ? 'none' : `the first ${v.at}`} of your ${n} transactions and leaves out ${left.length}: ${list}${left.length > 3 ? '; …' : ''}.`];
    const ni = fig(p, 'branch', 'netIncome') - fig(p, 'recorded', 'netIncome');
    const cash = fig(p, 'branch', 'cash') - fig(p, 'recorded', 'cash');
    s.push(`Against your business as recorded, the branch’s net income differs by ${money(ni)} and its cash by ${money(cash)}: those transactions account for the difference. Save the branch as a scenario to continue it with different decisions.`);
    return s;
  },
  details: {
    formulas: ['Each column is the engine’s report for its own transactions; the difference column is branch minus baseline (or the reverse, if you choose the branch as the baseline).'],
    assumptions: ['The branch uses your opening position and settings. Saving it adds a scenario that records where it branched from; your recorded business is not changed.'],
    definitions: ['Branch: a copy of the business up to a chosen transaction, from which different decisions can be recorded.'],
  },
  apply: null,
  available: (ctx) => (ctx.doc.transactions.length === 0 ? 'Your business has no transactions yet, so there is nothing to branch from.' : null),
};

export const branchName = (name: string, at: number) => `${name.slice(0, 22)} after #${at}`.slice(0, 40);

const compareScenario: ExperimentDefinition = {
  id: 'compareScenario',
  group: 'business',
  title: 'Compare with a saved scenario',
  question: 'Your business against a scenario you saved, with the one you choose as the baseline.',
  change: 'activity',
  variables: () => [],
  variants: (ctx) => {
    const s = ctx.scenarios.find((x) => x.id === ctx.compareScenarioId) ?? ctx.scenarios[0];
    return [
      { id: 'scenario', label: s ? `Scenario: ${s.name}` : 'Scenario', standing: 'recorded', change: 'activity', note: s?.parent ? `Branched from “${s.parent.name}” after #${s.parent.step}.` : 'A saved scenario.' },
      { id: 'business', label: 'Your business now', standing: 'recorded', change: 'activity', note: 'Your business as recorded.' },
    ];
  },
  defaultBaseline: () => 'scenario',
  build: (variant, _v, ctx) => {
    if (variant === 'business') return ok(ctx.doc);
    const s = ctx.scenarios.find((x) => x.id === ctx.compareScenarioId) ?? ctx.scenarios[0];
    if (!s) return { ok: false, message: 'There is no saved scenario.' };
    const r = loadScenario(s);
    return r.ok ? ok(r.doc) : { ok: false, message: r.message };
  },
  outputs: STANDARD_OUTPUTS,
  explain: (p) => {
    const sc = colOk(p, 'scenario'), bz = colOk(p, 'business');
    if (!sc || !bz) return [];
    const a = sc.doc.transactions, b = bz.doc.transactions;
    let shared = 0;
    while (shared < a.length && shared < b.length && JSON.stringify(a[shared]) === JSON.stringify(b[shared])) shared++;
    const sameStart = JSON.stringify([sc.doc.opening, sc.doc.settings]) === JSON.stringify([bz.doc.opening, bz.doc.settings]);
    const s = [sameStart
      ? `Both start from the same opening position and settings and share their first ${shared} transaction${shared === 1 ? '' : 's'}; after that the scenario has ${a.length - shared} and your business ${b.length - shared} that differ.`
      : 'The two start from different opening positions or settings, so every figure can differ from the start.'];
    const base = p.baseline, other = base === 'scenario' ? 'business' : 'scenario';
    s.push(`Against the baseline (${label(p, base)}), ${label(p, other)} has net income ${money(fig(p, other, 'netIncome') - fig(p, base, 'netIncome'))} and cash ${money(fig(p, other, 'cash') - fig(p, base, 'cash'))} different.`);
    return s;
  },
  details: {
    formulas: ['Each column is the engine’s report for its own document; the difference is against the column marked as baseline.'],
    assumptions: ['Nothing is loaded or changed: the scenario is read and replayed for the comparison only. Load it from Scenarios to work on it.'],
    definitions: ['Baseline: the column every difference is measured against.'],
  },
  apply: null,
  available: (ctx) => (ctx.scenarios.length === 0 ? 'You have no saved scenarios yet. Save one from Scenarios (or save a branch) to compare it with your business.' : null),
};

/** The experiment catalogue: six ideas with a small business of their own, then three on the student's own business. */
export const EXPERIMENT_CATALOGUE: readonly ExperimentDefinition[] = [
  inventory, depreciation, creditLosses, revenue, financing, taxTiming,
  businessCostFlow, branch, compareScenario,
];

export function experimentDefinition(id: ExperimentId): ExperimentDefinition {
  const d = EXPERIMENT_CATALOGUE.find((x) => x.id === id);
  if (!d) throw new Error(`Unknown experiment ${id}`);
  return d;
}

// ---- stored preferences ------------------------------------------------------------------------

/**
 * What the experiment workspace remembers across reloads: the experiment last open, the values and baseline the
 * student chose in each, and the scenario chosen for comparison. Read strictly: anything malformed falls back to the
 * defaults for that experiment and is never "repaired".
 */
export interface ExperimentPrefs {
  active: ExperimentId | null;
  values: Partial<Record<ExperimentId, Values>>;
  baselines: Partial<Record<ExperimentId, string>>;
  compareScenarioId: string | null;
}

export const DEFAULT_EXPERIMENT_PREFS: ExperimentPrefs = Object.freeze({ active: null, values: {}, baselines: {}, compareScenarioId: null }) as ExperimentPrefs;

export function reviveExperimentPrefs(raw: unknown): ExperimentPrefs {
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
  if (!isObj(raw)) return DEFAULT_EXPERIMENT_PREFS;
  const ids = EXPERIMENT_CATALOGUE.map((d) => d.id) as string[];
  const out: ExperimentPrefs = { active: null, values: {}, baselines: {}, compareScenarioId: null };
  if (typeof raw.active === 'string' && ids.includes(raw.active)) out.active = raw.active as ExperimentId;
  if (isObj(raw.values)) {
    for (const [id, vals] of Object.entries(raw.values)) {
      if (!ids.includes(id) || !isObj(vals)) continue;
      const kept: Values = {};
      for (const [k, x] of Object.entries(vals)) if (typeof k === 'string' && k.length <= 32 && typeof x === 'number' && Number.isFinite(x)) kept[k] = x;
      out.values[id as ExperimentId] = kept;
    }
  }
  if (isObj(raw.baselines)) {
    for (const [id, b] of Object.entries(raw.baselines)) if (ids.includes(id) && typeof b === 'string' && b.length <= 32) out.baselines[id as ExperimentId] = b;
  }
  if (typeof raw.compareScenarioId === 'string' && raw.compareScenarioId.length <= 64) out.compareScenarioId = raw.compareScenarioId;
  return out;
}
