// ============================================================
// Economics.tsx — the Economics Playground (Phase 6A).
//
// Two categories (Microeconomics, Macroeconomics), four experiments. Each
// experiment is built around one question: a few adjustable assumptions,
// one chart, the key figures and a short reading generated from them.
// Secondary assumptions, the method, the model's assumptions and the
// definitions sit behind disclosures. Every figure comes from the pure
// engine in src/lib/economics; the module holds no calculation. Not
// connected to any other module yet (Phase 6B).
// ============================================================
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import {
  ECON_CATEGORIES, ECON_EXPERIMENTS, experimentById, runInflation, runMarket, runPricing, runRates, valuesOf,
  type EconCategory, type EconExperimentId, type EconPrefs, type Errors, type Reading, type Values,
} from '../lib/economics';
import { EconControl } from '../components/economics/EconControl';
import { Figures, ReadingBlock, inflationView, marketView, pricingView, ratesView, type Figure } from '../components/economics/EconViews';
import './Economics.css';

type Props = { prefs: EconPrefs; onPrefs: (p: EconPrefs) => void };

type Built = { visual: ReactNode; figures: Figure[]; reading: Reading } | { errors: Errors };

function build(id: EconExperimentId, values: Values, fixedCostsModeled: boolean): Built {
  switch (id) {
    case 'rates': { const o = runRates(values); return o.ok ? ratesView(o.result) : { errors: o.errors }; }
    case 'inflation': { const o = runInflation(values); return o.ok ? inflationView(o.result) : { errors: o.errors }; }
    case 'market': { const o = runMarket(values); return o.ok ? marketView(o.result) : { errors: o.errors }; }
    case 'pricing': { const o = runPricing(values, fixedCostsModeled); return o.ok ? pricingView(o.result) : { errors: o.errors }; }
  }
}

export function Economics({ prefs, onPrefs }: Props) {
  const exp = experimentById(prefs.active);
  const category = exp.category;
  const values = valuesOf(prefs, exp.id);
  const built = build(exp.id, values, prefs.fixedCostsModeled);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const setValue = (key: string, x: number) => onPrefs({ ...prefs, values: { ...prefs.values, [exp.id]: { ...values, [key]: x } } });
  const reset = () => { const next = { ...prefs.values }; delete next[exp.id]; onPrefs({ ...prefs, values: next, ...(exp.id === 'pricing' ? { fixedCostsModeled: false } : {}) }); };
  const openCategory = (c: EconCategory) => {
    if (c === category) return;
    onPrefs({ ...prefs, active: ECON_EXPERIMENTS.find((e) => e.category === c)!.id });
  };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = ECON_CATEGORIES.length;
    const j = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    openCategory(ECON_CATEGORIES[j].id);
    tabs.current[j]?.focus();
  };

  const primary = exp.variables.filter((v) => v.primary);
  const secondary = exp.variables.filter((v) => !v.primary);
  const inCategory = ECON_EXPERIMENTS.filter((e) => e.category === category);

  return (
    <div className="ec">
      <header className="ec-header">
        <p className="ec-kicker">Economics playground</p>
        <h1 className="ec-title">Economics</h1>
        <p className="ec-summary">Change an assumption and see what a simple model implies. These are models with stated assumptions, not forecasts of any real market or economy.</p>
      </header>

      <div className="ec-tabs" role="tablist" aria-label="Economics categories">
        {ECON_CATEGORIES.map((c, i) => (
          <button key={c.id} ref={(el) => { tabs.current[i] = el; }} id={`ec-tab-${c.id}`} type="button" role="tab" aria-selected={c.id === category}
            aria-controls="ec-panel" tabIndex={c.id === category ? 0 : -1} className={`ec-tab ${c.id === category ? 'is-active' : ''}`}
            onClick={() => openCategory(c.id)} onKeyDown={(e) => onTabKey(e, i)}>{c.label}</button>
        ))}
      </div>

      <div id="ec-panel" role="tabpanel" aria-labelledby={`ec-tab-${category}`} className="ec-panel" data-category={category}>
        <p className="ec-blurb">{ECON_CATEGORIES.find((c) => c.id === category)!.blurb}</p>
        <div className="ec-picker" role="group" aria-label="Experiments">
          {inCategory.map((e) => (
            <button key={e.id} type="button" className={`ec-pick ${e.id === exp.id ? 'is-active' : ''}`} aria-pressed={e.id === exp.id} data-experiment={e.id}
              onClick={() => onPrefs({ ...prefs, active: e.id })}>{e.title}</button>
          ))}
        </div>

        <section className="ec-card" aria-labelledby="ec-exp-title" data-experiment={exp.id}>
          <div className="ec-card-head">
            <div>
              <h2 className="ec-exp-title" id="ec-exp-title">{exp.title}</h2>
              <p className="ec-question">{exp.question}</p>
            </div>
            <button type="button" className="ec-btn" onClick={reset}>Reset assumptions</button>
          </div>

          <div className="ec-grid">
            <div className="ec-controls" role="group" aria-label="Assumptions">
              {primary.map((v) => <EconControl key={v.key} v={v} value={values[v.key]} onChange={(x) => setValue(v.key, x)} idPrefix={`ec-${exp.id}`} />)}
              {exp.id === 'pricing' && (
                <label className="ec-check">
                  <input type="checkbox" checked={prefs.fixedCostsModeled} onChange={(e) => onPrefs({ ...prefs, fixedCostsModeled: e.target.checked })} />
                  Include fixed costs (shows operating profit)
                </label>
              )}
              {secondary.length > 0 && (
                <details className="ec-more">
                  <summary>More assumptions ({secondary.length})</summary>
                  {secondary.map((v) => <EconControl key={v.key} v={v} value={values[v.key]} onChange={(x) => setValue(v.key, x)} idPrefix={`ec-${exp.id}`} />)}
                </details>
              )}
            </div>

            <div className="ec-results">
              {'errors' in built ? (
                <div className="ec-invalid" role="alert">
                  <p>These assumptions cannot be calculated:</p>
                  <ul>{Object.values(built.errors).map((m) => <li key={m}>{m}</li>)}</ul>
                </div>
              ) : (
                <>
                  <div className="ec-visual">{built.visual}</div>
                  <Figures items={built.figures} caption={`Key figures: ${exp.title.toLowerCase()}`} />
                  <ReadingBlock r={built.reading} />
                </>
              )}
            </div>
          </div>

          <div className="ec-disclosures">
            <details className="ec-more">
              <summary>How it is calculated</summary>
              <ul>{exp.method.map((m) => <li key={m}>{m}</li>)}</ul>
            </details>
            <details className="ec-more">
              <summary>Assumptions and what the model leaves out</summary>
              <ul>{exp.assumptions.map((m) => <li key={m}>{m}</li>)}</ul>
            </details>
            <details className="ec-more">
              <summary>Definitions</summary>
              <ul>{exp.definitions.map((m) => <li key={m}>{m}</li>)}</ul>
            </details>
          </div>
        </section>
      </div>
    </div>
  );
}
