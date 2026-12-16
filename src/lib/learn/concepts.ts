// ============================================================
// learn/concepts.ts — static concept content (Phase 4A pilot).
//
// Each entry follows EDUCATIONAL_CONTENT_SPEC §3 and must describe what
// the code does (analysis.ts, montecarlo.ts), including its
// simplifications. The pilot covers three concepts; module-wide content
// is later work.
// ============================================================
import type { ConceptContent } from './types';

export const CONCEPTS = {
  netMargin: {
    id: 'netMargin',
    label: 'Net margin',
    summary: 'The share of each sales dollar left as profit after every cost, interest and tax.',
    measures: 'How much of each dollar of revenue ends up as net income, the bottom line.',
    calculation: 'Net income divided by revenue, both for the same period (the trailing twelve months where a filing provides them).',
    formula: 'Net margin = net income ÷ revenue',
    highLow: 'A high margin can indicate pricing power or a lean cost base. A low one can reflect a thin-margin business model, such as grocery retail, or cost pressure.',
    limitations: 'One-off gains or charges move it without any change in the underlying business. It says nothing about how much capital the business needs to earn that profit.',
    assumptions: 'Figures as reported, not adjusted for one-off items. Net income is the profit attributable to the parent company’s shareholders.',
    notNormalWhen: 'Revenue is zero (the margin is not defined) or negative (not meaningful). It is not available until both figures are entered.',
    tryThis: 'Lower revenue in the sidebar while keeping net income fixed, and watch the margin and its rating move.',
    rated: true,
  },
  roe: {
    id: 'roe',
    label: 'Return on equity (ROE)',
    summary: 'The profit earned for each dollar of book value that shareholders have in the company.',
    measures: 'How much net income the company generates on the equity on its balance sheet.',
    calculation: 'Net income divided by shareholders’ equity at the balance-sheet date. It equals net margin × asset turnover × equity multiplier (the DuPont identity).',
    formula: 'ROE = net income ÷ equity = (net income ÷ revenue) × (revenue ÷ assets) × (assets ÷ equity)',
    highLow: 'A high ROE can come from strong margins, efficient use of assets or a lot of borrowing; the DuPont split shows which. A low ROE may reflect weak profits or a large equity base.',
    limitations: 'Leverage raises it without making the business better at its job, and buybacks shrink equity and lift it. Equity is a book value, not what the shares are worth.',
    assumptions: 'Ending equity, not an average over the year. Net income for the same period as the other inputs.',
    notNormalWhen: 'Shareholders’ equity is zero or negative: ROE is then not meaningful, because dividing by it gives a number with no normal reading.',
    tryThis: 'Raise total debt and lower equity by the same amount, and see ROE rise while net income stays the same.',
    rated: true,
  },
  percentile5: {
    id: 'percentile5',
    label: '5th percentile',
    summary: 'The ending value that 5% of simulated futures fell below. It is not the worst case.',
    measures: 'A low-end outcome of the simulation: one in twenty simulated paths ended lower than this.',
    calculation: 'Sort the ending values of all simulated paths and read the value 5% of the way up, interpolating between the two nearest paths.',
    highLow: 'A wide gap between the 5th and 95th percentiles can indicate a lot of uncertainty in where the portfolio ends up.',
    limitations: 'One path in twenty ends lower still, and the model cannot capture every real-world risk. The paths assume normal markets: the stress scenarios are separate.',
    assumptions: 'It depends entirely on the return, volatility and correlation assumptions in Settings, and on the number of simulated paths.',
    notNormalWhen: 'The path count is small: with 1,000 paths only 50 fall below it, so a new sample can move it noticeably.',
    tryThis: 'Switch between 1,000 and 10,000 paths and press New sample a few times; compare how much this value moves.',
  },
} satisfies Record<string, ConceptContent>;

export type ConceptId = keyof typeof CONCEPTS;

/** The guideline note every rated metric's panel carries (§5.15). */
export const RATING_NOTE =
  'Strong / average / weak use general rules of thumb that apply across industries. Compare with the sector figure where one is shown.';

export function concept(id: ConceptId): ConceptContent {
  return CONCEPTS[id];
}
