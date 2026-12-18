// ============================================================
// economics/catalogue.ts — the four Phase 6A experiments and the student's
// saved choices (which experiment is open, the values of each, toggles).
// The catalogue is data; the calculations live in rates, inflation, market
// and pricing.
// ============================================================
import { defaultsOf, validate, type EconVariable, type Values } from './core';
import { INFLATION_ASSUMPTIONS, INFLATION_DEFINITIONS, INFLATION_VARIABLES } from './inflation';
import { MARKET_ASSUMPTIONS, MARKET_DEFINITIONS, MARKET_VARIABLES } from './market';
import { PRICING_ASSUMPTIONS, PRICING_DEFINITIONS, PRICING_VARIABLES } from './pricing';
import { RATE_ASSUMPTIONS, RATE_DEFINITIONS, RATE_VARIABLES } from './rates';

export type EconCategory = 'micro' | 'macro';
export type EconExperimentId = 'market' | 'pricing' | 'rates' | 'inflation';

export type EconExperiment = {
  id: EconExperimentId;
  category: EconCategory;
  title: string;
  /** The one question the experiment is built around. */
  question: string;
  variables: EconVariable[];
  assumptions: string[];
  definitions: string[];
  /** How the figures are calculated, in words and formulas. */
  method: string[];
};

export const ECON_CATEGORIES: { id: EconCategory; label: string; blurb: string }[] = [
  { id: 'micro', label: 'Microeconomics', blurb: 'How buyers, sellers and one business respond to prices.' },
  { id: 'macro', label: 'Macroeconomics', blurb: 'How economy-wide rates and prices reach a borrower or a saver.' },
];

export const ECON_EXPERIMENTS: EconExperiment[] = [
  {
    id: 'market', category: 'micro', title: 'Supply and demand',
    question: 'When something shifts demand or supply, where do the price and the quantity settle?',
    variables: MARKET_VARIABLES, assumptions: MARKET_ASSUMPTIONS, definitions: MARKET_DEFINITIONS,
    method: [
      'Demand Qd = a − bP and supply Qs = c + dP. A demand shift adds to a; a supply shift adds to c.',
      'Equilibrium price P* = (a − c) ÷ (b + d); equilibrium quantity Q* = a − bP*. Reported only when both are positive.',
      'At a chosen price: shortage = Qd − Qs when positive; surplus = Qs − Qd when positive.',
    ],
  },
  {
    id: 'pricing', category: 'micro', title: 'Price elasticity and pricing',
    question: 'If a coffee shop raises its price, does it earn more?',
    variables: PRICING_VARIABLES, assumptions: PRICING_ASSUMPTIONS, definitions: PRICING_DEFINITIONS,
    method: [
      'New price P1 = P0 × (1 + price change). Quantity Q1 = Q0 × (P1 ÷ P0)^E.',
      'Revenue = P × Q. Contribution profit = (P − variable cost) × Q. Operating profit = contribution − fixed costs (when included).',
      'Under constant elasticity, a price rise raises revenue when E is between −1 and 0, leaves it unchanged at exactly −1, and lowers it below −1. Profit also depends on the variable cost.',
    ],
  },
  {
    id: 'rates', category: 'macro', title: 'Interest rates and monetary policy',
    question: 'If the benchmark interest rate moves, how much does a company’s interest bill change?',
    variables: RATE_VARIABLES, assumptions: RATE_ASSUMPTIONS, definitions: RATE_DEFINITIONS,
    method: [
      'Floating debt = total debt × floating share; fixed debt = the rest.',
      'Change in the borrowing rate = benchmark change (bp ÷ 10,000) × pass-through.',
      'Interest before = fixed debt × fixed rate + floating debt × (benchmark + spread). Interest after adds floating debt × the change in the borrowing rate.',
      'Example: +25 bp on $600 million of floating debt with full pass-through: $600,000,000 × 0.0025 = $1,500,000 more interest a year.',
    ],
  },
  {
    id: 'inflation', category: 'macro', title: 'Inflation and purchasing power',
    question: 'What will savings be worth in today’s purchasing power?',
    variables: INFLATION_VARIABLES, assumptions: INFLATION_ASSUMPTIONS, definitions: INFLATION_DEFINITIONS,
    method: [
      'Future nominal value = amount × (1 + nominal return)^years.',
      'Value in today’s purchasing power = future nominal value ÷ (1 + inflation)^years.',
      'Real return = (1 + nominal return) ÷ (1 + inflation) − 1 (exact; the same function the retirement planner uses).',
      'Cash earning nothing keeps its nominal amount; its purchasing power is amount ÷ (1 + inflation)^years.',
    ],
  },
];

export const experimentById = (id: EconExperimentId): EconExperiment => ECON_EXPERIMENTS.find((e) => e.id === id)!;

// ---- saved choices --------------------------------------------------------------------------------

export type EconPrefs = {
  active: EconExperimentId;
  /** Values per experiment, in stored units; a missing experiment uses its defaults. */
  values: Partial<Record<EconExperimentId, Values>>;
  /** Pricing: whether fixed costs are included. */
  fixedCostsModeled: boolean;
};

export const DEFAULT_ECON_PREFS: EconPrefs = { active: 'market', values: {}, fixedCostsModeled: false };

/** The values to show for an experiment: the saved ones over the defaults. */
export function valuesOf(prefs: EconPrefs, id: EconExperimentId): Values {
  return { ...defaultsOf(experimentById(id).variables), ...(prefs.values[id] ?? {}) };
}

const IDS = new Set<string>(ECON_EXPERIMENTS.map((e) => e.id));

/**
 * Strict revival of stored choices. Unknown experiments and unknown keys are dropped; a stored value that is not a
 * finite number, is outside its bounds or breaks a whole-number rule is replaced by its default. A value is never
 * coerced to the nearest bound. Returns null (use the defaults) when the stored shape is not an object.
 */
export function reviveEconPrefs(raw: unknown): EconPrefs | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const active = typeof src.active === 'string' && IDS.has(src.active) ? (src.active as EconExperimentId) : DEFAULT_ECON_PREFS.active;
  const values: EconPrefs['values'] = {};
  if (src.values && typeof src.values === 'object' && !Array.isArray(src.values)) {
    for (const [id, stored] of Object.entries(src.values as Record<string, unknown>)) {
      if (!IDS.has(id) || !stored || typeof stored !== 'object' || Array.isArray(stored)) continue;
      const exp = experimentById(id as EconExperimentId);
      const out: Values = {};
      for (const v of exp.variables) {
        const x = (stored as Record<string, unknown>)[v.key];
        if (typeof x !== 'number') continue;
        if (Object.keys(validate([v], { [v.key]: x })).length === 0) out[v.key] = x;
      }
      values[id as EconExperimentId] = out;
    }
  }
  return { active, values, fixedCostsModeled: src.fixedCostsModeled === true };
}
