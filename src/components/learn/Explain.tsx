// ============================================================
// Explain.tsx — the deeper explanation behind one figure (Phase 4A).
//
//   <Explain concept={…} context={…} formula={…} />
//
// One "How this works" trigger; behind it, in reading order:
//   1. what this value shows (the contextual explanation, if any), with
//      arithmetic and interpretation labelled apart;
//   2. the formula, filled with the values in force;
//   3. the static content standard (EDUCATIONAL_CONTENT_SPEC §3);
//   4. an optional "Try this".
// Nothing here computes a financial result: the explanation and formula
// arrive already built from the calculation's outputs.
// ============================================================
import type { ConceptContent, ContextualExplanation, ExplanationKind, FilledFormula } from '../../lib/learn/types';
import { RATING_NOTE } from '../../lib/learn/concepts';
import { Disclosure } from './Disclosure';
import './Explain.css';

const KIND_LABEL: Partial<Record<ExplanationKind, string>> = {
  attribution: 'Arithmetic',
  interpretation: 'What it can indicate',
  assumption: 'Keep in mind',
  driver: 'What drove it',
  matters: 'Why it matters',
};

const FIELDS: [keyof ConceptContent, string][] = [
  ['measures', 'Measures'],
  ['calculation', 'Calculation'],
  ['highLow', 'High or low can indicate'],
  ['limitations', 'Limitations'],
  ['assumptions', 'Assumptions'],
  ['notNormalWhen', 'Not normal when'],
];

export function ExplainBody({ concept, context, formula }:
  { concept: ConceptContent; context?: ContextualExplanation | null; formula?: FilledFormula | null }) {
  return (
    <div className="lx-body">
      <p className="lx-summary">{concept.summary}</p>

      {context && context.parts.length > 0 && (
        <section className={`lx-context lx-context--${context.status}`} aria-label="About this value">
          {context.parts.map((p, i) => (
            <p key={i} className={`lx-part lx-part--${p.kind}`} data-kind={p.kind}>
              {/* One label per run of the same kind. */}
              {KIND_LABEL[p.kind] && context.parts[i - 1]?.kind !== p.kind && <span className="lx-kind">{KIND_LABEL[p.kind]}</span>}
              {p.text}
            </p>
          ))}
        </section>
      )}

      {formula ? (
        <p className="lx-formula tabular" aria-label="Formula with current values">
          {formula.terms.map((t, i) => (
            <span key={t.label}>
              {i > 0 && <span className="lx-op"> {formula.operator} </span>}
              <span className="lx-term">{t.label} <b>{t.display}</b></span>
            </span>
          ))}
          <span className="lx-op"> = </span>
          <b>{formula.result.display}</b>
        </p>
      ) : concept.formula ? (
        <p className="lx-formula">{concept.formula}</p>
      ) : null}

      <dl className="lx-fields">
        {FIELDS.map(([k, name]) => (
          <div key={k} className="lx-field">
            <dt>{concept.fieldLabels?.[k as keyof NonNullable<ConceptContent['fieldLabels']>] ?? name}</dt>
            <dd>{concept[k] as string}</dd>
          </div>
        ))}
      </dl>
      {concept.rated && <p className="lx-note">{RATING_NOTE}</p>}
      {concept.tryThis && <p className="lx-try"><span className="lx-kind">Try this</span>{concept.tryThis}</p>}
    </div>
  );
}

/** `trigger` names the topic where several explanations sit close together;
 *  it is then also the accessible name. */
export function Explain(props: { concept: ConceptContent; context?: ContextualExplanation | null; formula?: FilledFormula | null; defaultOpen?: boolean; trigger?: string }) {
  return (
    <Disclosure label={props.trigger ?? 'How this works'} about={props.trigger ? undefined : props.concept.label} defaultOpen={props.defaultOpen}>
      <ExplainBody concept={props.concept} context={props.context} formula={props.formula} />
    </Disclosure>
  );
}
