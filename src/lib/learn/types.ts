// ============================================================
// learn/types.ts — the shared educational content model (Phase 4A).
//
// Two kinds of content, kept apart on purpose (EDUCATIONAL_CONTENT_SPEC §2):
//
//   ConceptContent         STATIC. What a metric or concept is, true for
//                          every company and portfolio. Plain data: no
//                          numbers from the current screen.
//   ContextualExplanation  DYNAMIC. What the number in front of the
//                          student shows, built by an explainer from the
//                          outputs the calculation functions already
//                          produced. An explainer reads results; it never
//                          computes a financial result of its own.
//
// Nothing here is mandatory reading: the components show only a short
// trigger until the student asks for more.
// ============================================================

/** The six fields of the content standard (EDUCATIONAL_CONTENT_SPEC §3),
 *  plus the optional label, summary, formula and "Try this" layers. */
export type ConceptContent = {
  id: string;
  /** Layer 0: the plain name, abbreviation expanded. */
  label: string;
  /** One static sentence (≤ 30 words) shown first when the panel opens. */
  summary: string;
  measures: string;
  /** In words; symbols only where the formula is the point. */
  calculation: string;
  /** The formula as symbols, when it helps (optional). */
  formula?: string;
  /** Uses "can" or "may": an interpretation, not a rule. */
  highLow: string;
  limitations: string;
  assumptions: string;
  /** Must match the Not meaningful / Not defined rules in CALCULATION_SPEC. */
  notNormalWhen: string;
  /** Layer 3: an invitation, never a task. */
  tryThis?: string;
  /** Rated metrics carry the rule-of-thumb note (EDUCATIONAL_CONTENT_SPEC §5.15). */
  rated?: boolean;
  /** Headings for the six fields where the metric wording does not fit (accounting ideas). */
  fieldLabels?: Partial<Record<'measures' | 'calculation' | 'highLow' | 'limitations' | 'assumptions' | 'notNormalWhen', string>>;
};

/** One line of a contextual explanation. The kinds are separate so the
 *  interface (and the tests) can tell arithmetic from interpretation:
 *  - result:         what the number is, from the calculation's own output;
 *  - attribution:    an exact arithmetic identity that splits the result
 *                    into its parts (mathematics, not cause);
 *  - interpretation: what such a value can indicate (hedged: can / may);
 *  - assumption:     a model choice or limitation that applies right now;
 *  - driver:         which reported lines the change came from (Accounting Lab);
 *  - matters:        why the accounting relationship matters (Accounting Lab);
 *  - state:          why there is no value to interpret. */
export type ExplanationKind = 'result' | 'attribution' | 'interpretation' | 'assumption' | 'state' | 'driver' | 'matters';
export type ExplanationPart = { kind: ExplanationKind; text: string };

/** What an explainer returns. `withheld` means there is nothing sound to
 *  say about this value (missing, not meaningful, not defined, or inputs
 *  that contradict each other); the reason is shown instead, and no
 *  interpretation is invented. */
export type ContextualExplanation =
  | { status: 'explained'; parts: ExplanationPart[] }
  | { status: 'withheld'; parts: ExplanationPart[] };

/** A formula written out with the values in force. Every value is a
 *  display string produced by the calculation's own formatter; the
 *  result is the calculation's own output, never recomputed here. */
export type FormulaTerm = { label: string; display: string };
export type FilledFormula = { terms: FormulaTerm[]; operator: '÷' | '×'; result: FormulaTerm };

/** Published history and sector statistics for the company on screen,
 *  computed by the caller with the shared peer rules (peers.ts). */
export type PeerContext = {
  sector: string | null;
  yoy: number | null;
  cagr3y: number | null;
  netMargin: { median: number; n: number; smallSample: boolean; percentile: number | null } | null;
};
