// ============================================================
// economics/dealRates.ts — financing rate sensitivity for an M&A deal (Phase 6B).
//
// The existing deal engine (mna.ts, runMna) is run twice: once on the deal
// as the student built it, and once on a copy whose rate on new debt has
// moved by the pass-through share of a benchmark change (the same
// transmission step as the Playground, rates.ts). The return given up on
// cash moves only if the student sets a pass-through for it; by default it
// is held. The offer price, financing mix, synergies, tax rate, share
// counts and prices are held. The original deal object is never modified.
//
// The difference in pro-forma EPS reconciles exactly to the change in
// after-tax financing cost spread over the pro-forma share count, because
// a rate change does not change the number of shares issued. Accretion is
// a change in EPS, not value: the scenario says nothing about whether the
// deal creates value.
// ============================================================
import { isEvaluated, runMna, type EvaluatedDeal, type MnaCompany, type MnaDeal, type MnaResult } from '../mna';
import { borrowingRateChangeOf } from './rates';
import { SHOCK_BP_BOUNDS, within, type ScenarioOutcome, type ScenarioReport } from './scenario';

export type DealRateAssumptions = {
  shockBp: number;
  /** Share of the benchmark change reaching the rate on the new debt. */
  passThrough: number;
  /** Share of the benchmark change reaching the return given up on cash. 0 = that return is held. */
  cashPassThrough: number;
};

export const DEFAULT_DEAL_RATE_ASSUMPTIONS: DealRateAssumptions = { shockBp: 100, passThrough: 1, cashPassThrough: 0 };

export type DealInputs = { acquirer: MnaCompany; target: MnaCompany; deal: MnaDeal };

export type DealRateResult = {
  baseline: EvaluatedDeal;
  scenario: EvaluatedDeal;
  /** The deal the scenario ran on: the original with only the two rates replaced. */
  scenarioDeal: MnaDeal;
  debtRateChange: number;
  cashRateChange: number;
  /** Pre-tax financing cost (interest on new debt + interest given up on cash), baseline and scenario. */
  financingCost: { baseline: number; scenario: number };
  reconciliation: {
    /** Change in interest on the new debt: debt consideration × change in its rate. */
    debtInterestChange: number;
    /** Change in interest given up on cash: cash consideration × change in that return. */
    cashReturnChange: number;
    /** −(both) × (1 − tax rate). */
    afterTaxEarningsChange: number;
    /** That, over the pro-forma share count (unchanged by the rate). */
    epsChange: number;
    /** The difference between the two engine runs' EPS; equals epsChange. */
    engineEpsChange: number;
  };
  /** Change in accretion, in percentage points of the standalone EPS; null when accretion is not defined in either run. */
  accretionChange: number | null;
  notices: string[];
};

export function dealRateScenario(d: DealInputs, a: DealRateAssumptions): ScenarioOutcome<DealRateResult> {
  const missing: string[] = [];
  if (!within(a.shockBp, SHOCK_BP_BOUNDS.min, SHOCK_BP_BOUNDS.max)) missing.push('a benchmark change between −500 and +500 basis points');
  if (!within(a.passThrough, 0, 1)) missing.push('a pass-through to the debt rate between 0% and 100%');
  if (!within(a.cashPassThrough, 0, 1)) missing.push('a pass-through to the return on cash between 0% and 100%');
  if (missing.length > 0) return { state: 'needsInput', missing };

  const baseline = runMna(d.acquirer, d.target, d.deal);
  const cannot = (r: MnaResult) => ({ state: 'unavailable' as const, reason: `The deal as structured cannot be evaluated, so neither can a rate change applied to it: ${r.issues.filter((i) => i.severity === 'error').map((i) => i.message).join(' ')}` });
  if (!isEvaluated(baseline)) return cannot(baseline);

  const debtRateChange = borrowingRateChangeOf({ shockBp: a.shockBp, passThrough: a.passThrough });
  const cashRateChange = borrowingRateChangeOf({ shockBp: a.shockBp, passThrough: a.cashPassThrough });
  const scenarioDeal: MnaDeal = { ...d.deal, debtRate: d.deal.debtRate + debtRateChange, cashRate: d.deal.cashRate + cashRateChange };
  if (d.deal.pctDebt > 0 && scenarioDeal.debtRate < 0) {
    return { state: 'unavailable', reason: `The rate on the new debt would be ${(scenarioDeal.debtRate * 100).toFixed(2)}%, below zero. A lender paying the borrower is not modeled.` };
  }
  if (d.deal.pctCash > 0 && scenarioDeal.cashRate < 0) {
    return { state: 'unavailable', reason: `The return on cash would be ${(scenarioDeal.cashRate * 100).toFixed(2)}%, below zero, which is not modeled.` };
  }
  const scenario = runMna(d.acquirer, d.target, scenarioDeal);
  if (!isEvaluated(scenario)) return cannot(scenario);

  const keep = 1 - d.deal.taxRate;
  const debtInterestChange = baseline.debtConsideration * debtRateChange;
  const cashReturnChange = baseline.cashConsideration * cashRateChange;
  const afterTaxEarningsChange = -(debtInterestChange + cashReturnChange) * keep;
  const epsChange = afterTaxEarningsChange / baseline.proFormaShares;
  const accretionChange = baseline.accretion !== null && scenario.accretion !== null ? scenario.accretion - baseline.accretion : null;

  const notices: string[] = [];
  if (d.deal.pctDebt === 0 && cashRateChange === 0) notices.push('The deal uses no new debt and the return on cash is held, so the rate change does not reach this deal’s earnings.');
  else if (d.deal.pctDebt === 0) notices.push('The deal uses no new debt; only the return given up on cash moves.');
  const why = accretionWithheld(baseline, scenario);
  if (why) notices.push(`No percentage: ${why} The change in pro-forma EPS is still shown.`);
  if (baseline.verdict && scenario.verdict && baseline.verdict !== scenario.verdict) notices.push(`The EPS effect changes from ${baseline.verdict} to ${scenario.verdict}. That is a change in EPS arithmetic, not in the deal’s value.`);

  const result: DealRateResult = {
    baseline, scenario, scenarioDeal, debtRateChange, cashRateChange,
    financingCost: { baseline: baseline.newInterest + baseline.forgoneInterest, scenario: scenario.newInterest + scenario.forgoneInterest },
    reconciliation: { debtInterestChange, cashReturnChange, afterTaxEarningsChange, epsChange, engineEpsChange: scenario.proFormaEps - baseline.proFormaEps },
    accretionChange, notices,
  };
  return { state: 'ready', result, report: dealRateReport(d, a, result) };
}

/** Why the two runs cannot be compared as percentages, or null when they can. */
export function accretionWithheld(baseline: MnaResult, scenario: MnaResult): string | null {
  if (baseline.withheld.accretion) return baseline.withheld.accretion.reason;
  return scenario.withheld.accretion ? `With the rate change: ${scenario.withheld.accretion.reason}` : null;
}

function dealRateReport(d: DealInputs, a: DealRateAssumptions, r: DealRateResult): ScenarioReport {
  return {
    module: 'mna', shock: { kind: 'benchmarkRate', shockBp: a.shockBp },
    changed: [
      { key: 'benchmark', label: 'Benchmark rate', value: a.shockBp, unit: 'bp', provenance: 'assumed', note: 'the scenario' },
      { key: 'debtRate', label: 'Rate on new debt', value: r.scenarioDeal.debtRate, unit: 'rate', provenance: 'calculated', note: `from ${(d.deal.debtRate * 100).toFixed(2)}%` },
      ...(r.cashRateChange !== 0 ? [{ key: 'cashRate', label: 'Return on cash used', value: r.scenarioDeal.cashRate, unit: 'rate' as const, provenance: 'calculated' as const, note: `from ${(d.deal.cashRate * 100).toFixed(2)}%` }] : []),
    ],
    constant: [
      { key: 'offer', label: 'Offer per share', value: d.deal.offerPricePerShare, unit: 'perShare', provenance: 'held' },
      { key: 'mix', label: 'Financing mix (stock, cash, debt)', value: null, unit: 'none', provenance: 'held', note: `${Math.round(d.deal.pctStock * 100)}% / ${Math.round(d.deal.pctCash * 100)}% / ${Math.round(d.deal.pctDebt * 100)}%` },
      { key: 'synergies', label: 'Annual synergies', value: d.deal.synergies, unit: 'money', provenance: 'held' },
      { key: 'taxRate', label: 'Tax rate', value: d.deal.taxRate, unit: 'rate', provenance: 'held' },
      ...(r.cashRateChange === 0 ? [{ key: 'cashRate', label: 'Return on cash used', value: d.deal.cashRate, unit: 'rate' as const, provenance: 'held' as const }] : []),
      { key: 'companies', label: 'Both companies’ net income, shares and share prices', value: null, unit: 'none', provenance: 'held', note: 'so the number of new shares is unchanged' },
    ],
    supplied: [
      { key: 'shockBp', label: 'Benchmark change', value: a.shockBp, unit: 'bp', provenance: 'assumed' },
      { key: 'passThrough', label: 'Pass-through to the debt rate', value: a.passThrough, unit: 'share', provenance: 'assumed' },
      { key: 'cashPassThrough', label: 'Pass-through to the return on cash', value: a.cashPassThrough, unit: 'share', provenance: 'assumed' },
    ],
    calculated: [
      { key: 'financingBaseline', label: 'Pre-tax financing cost, baseline', value: r.financingCost.baseline, unit: 'money', provenance: 'calculated' },
      { key: 'financingScenario', label: 'Pre-tax financing cost, scenario', value: r.financingCost.scenario, unit: 'money', provenance: 'calculated' },
      { key: 'epsBaseline', label: 'Pro-forma EPS, baseline', value: r.baseline.proFormaEps, unit: 'perShare', provenance: 'calculated' },
      { key: 'epsScenario', label: 'Pro-forma EPS, scenario', value: r.scenario.proFormaEps, unit: 'perShare', provenance: 'calculated' },
      { key: 'accretionBaseline', label: 'Accretion, baseline', value: r.baseline.accretion, unit: 'ratio', provenance: 'calculated', note: r.baseline.withheld.accretion?.reason },
      { key: 'accretionScenario', label: 'Accretion, scenario', value: r.scenario.accretion, unit: 'ratio', provenance: 'calculated', note: r.scenario.withheld.accretion?.reason },
    ],
    cannot: [
      'Whether the deal creates value: accretion compares EPS, not the price paid against what the target is worth.',
      'Whether lenders would offer this rate, or the same amount of debt, after the change: credit spreads and debt capacity are held.',
      'How the change in rates would affect either company’s own earnings, share price or the target’s value.',
      'Timing: the full year’s financing cost is assumed at the new rate, with no hedging or locked-in financing.',
    ],
  };
}
