// ============================================================
// economics/scenario.ts — the shared shape of an economic scenario (Phase 6B).
//
// A scenario is one economic shock applied, by the student's choice, to one
// module's own baseline through that module's own assumptions. There is no
// global shock: different businesses have different exposures, contracts,
// timing and sensitivities, so each integration states what it needs and
// refuses to calculate without it.
//
// Every scenario reports the same five things:
//   changed     what the shock moved (the benchmark, a borrowing rate)
//   constant    what was deliberately held at the baseline
//   supplied    the assumptions the student entered
//   calculated  the outputs the model produced
//   cannot      what the model cannot establish
// and every figure in those lists carries where it came from (reported in a
// filing, entered in a module, assumed by the student, held, or calculated).
//
// Implemented integrations: Vantage (companyRates.ts) and M&A (dealRates.ts).
// The extension points for later phases are the ScenarioModule and EconShock
// unions below; nothing else here is specific to rates.
// ============================================================

/**
 * The shocks the architecture can carry. One kind is implemented: a change in a benchmark interest rate.
 * Planned kinds (not implemented): an inflation path (Ledger, MonteVue), a demand or price change (Accounting Lab),
 * a rate level for screening (Screener).
 */
export type EconShock = { kind: 'benchmarkRate'; shockBp: number };

/** Modules a scenario can be applied to. Implemented: vantage, mna. Reserved for later phases: the rest. */
export type ScenarioModule = 'vantage' | 'mna' | 'accountingLab' | 'montevue' | 'ledger' | 'screener';
export const IMPLEMENTED_SCENARIO_MODULES: readonly ScenarioModule[] = ['vantage', 'mna'];

/** Where a figure in a scenario came from. */
export type Provenance =
  | 'reported'    // taken from a filing, unchanged, with its period
  | 'entered'     // a figure typed or loaded in the module, not matched to a filing (sample data included)
  | 'assumed'     // an assumption the student supplied for this scenario
  | 'held'        // kept at its baseline value on purpose
  | 'calculated'; // produced by the model

export const PROVENANCE_LABEL: Record<Provenance, string> = {
  reported: 'Reported', entered: 'Entered in the module', assumed: 'Your assumption', held: 'Held constant', calculated: 'Calculated',
};

export type ScenarioUnit = 'money' | 'rate' | 'bp' | 'share' | 'perShare' | 'ratio' | 'none';

/** One line of a scenario report. Values keep full precision; formatting is the interface's job. */
export type ScenarioEntry = {
  key: string;
  label: string;
  value: number | null;
  unit: ScenarioUnit;
  provenance: Provenance;
  /** A period, a reason or a qualifier, in words. */
  note?: string;
};

export type ScenarioReport = {
  module: ScenarioModule;
  shock: EconShock;
  changed: ScenarioEntry[];
  constant: ScenarioEntry[];
  supplied: ScenarioEntry[];
  calculated: ScenarioEntry[];
  cannot: string[];
};

/**
 * The outcome of applying a scenario. `needsInput` lists, in words, the assumptions still missing (nothing is
 * calculated until they are supplied); `unavailable` says why this case cannot be modeled at all.
 */
export type ScenarioOutcome<R> =
  | { state: 'ready'; result: R; report: ScenarioReport }
  | { state: 'needsInput'; missing: string[] }
  | { state: 'unavailable'; reason: string };

/** Bounds shared by every rate scenario, the same as the Playground's. */
export const SHOCK_BP_BOUNDS = { min: -500, max: 500 } as const;

/** A finite number within [min, max]; anything else is not an input the scenario can use. */
export function within(x: unknown, min: number, max: number): x is number {
  return typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
}

/** Every entry of a report, for checks that walk all of them. */
export function allEntries(r: ScenarioReport): ScenarioEntry[] {
  return [...r.changed, ...r.constant, ...r.supplied, ...r.calculated];
}
