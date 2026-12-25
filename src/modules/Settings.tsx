// ============================================================
// Settings.tsx — the assumptions, made visible and arguable.
//
// This is not a preferences screen. Every engine number that used to be
// hardcoded is here, with a line saying what it affects, so the app can
// say "these are my documented inputs; here is what happens if you
// disagree" instead of asking to be taken on faith.
//
// Changes apply immediately. There is no Save button, because watching a
// number move as you change the assumption behind it is the whole point.
// ============================================================
import { Fragment, useState } from 'react';
import { Card } from '../components/Card';
import { ASSETS, statsFor } from '../lib/assets';
import { NumericInput } from '../components/NumericInput';
import { fmtPct, numberFormat } from '../lib/format';
import { fractionBetween, type Validator } from '../lib/numberInput';
import {
  BOUNDS, PATH_CHOICES, DISTRIBUTION_NOTE, REBALANCING_LABEL,
  clamp, withAssetOverride, type Assumptions, type DisplaySettings, type Settings, type Rebalancing,
  type Units, type NumberFormat, INFLATION_NOTE } from '../lib/settings';
import './Settings.css';

type Section = 'assumptions' | 'assets' | 'display' | 'data' | 'about';

const SECTIONS: { id: Section; label: string; blurb: string }[] = [
  { id: 'assumptions', label: 'Assumptions', blurb: 'What the engines assume' },
  { id: 'assets', label: 'Assets', blurb: 'Return and risk per asset' },
  { id: 'display', label: 'Display', blurb: 'Units and formatting' },
  { id: 'data', label: 'Data', blurb: 'Saved inputs' },
  { id: 'about', label: 'About', blurb: 'Where the numbers come from' },
];


type Props = {
  settings: Settings;
  onSettings: (next: Settings) => void;
  onResetSettings: () => void;
  onClearAllData: () => void;
};

export function Settings({ settings, onSettings, onResetSettings, onClearAllData }: Props) {
  const [section, setSection] = useState<Section>('assumptions');
  const { assumptions, display } = settings;

  const setA = (patch: Partial<Assumptions>) =>
    onSettings({ ...settings, assumptions: { ...assumptions, ...patch } });
  const setD = (patch: Partial<DisplaySettings>) =>
    onSettings({ ...settings, display: { ...display, ...patch } });

  return (
    <div className="module set">
      <header className="topbar">
        <div>
          <h1 className="topbar-title">Settings</h1>
          <p className="topbar-subtitle">
            The assumptions behind every number in the suite. Changes apply immediately.
          </p>
        </div>
      </header>

      <div className="set-body">
        <nav className="set-rail" aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              className={`set-rail-item ${section === s.id ? 'is-active' : ''}`}
              onClick={() => setSection(s.id)}
              aria-current={section === s.id ? 'true' : undefined}
            >
              <span className="set-rail-label">{s.label}</span>
              <span className="set-rail-blurb">{s.blurb}</span>
            </button>
          ))}
        </nav>

        <div className="set-panel">
          {section === 'assumptions' && <AssumptionsSection assumptions={assumptions} setA={setA} />}
          {section === 'assets' && <AssetsSection assumptions={assumptions} setA={setA} />}
          {section === 'display' && <DisplaySection display={display} setD={setD} />}
          {section === 'data' && (
            <DataSection onResetSettings={onResetSettings} onClearAllData={onClearAllData} />
          )}
          {section === 'about' && <AboutSection />}
        </div>
      </div>
    </div>
  );
}

// ---- Assumptions -----------------------------------------------------

function AssumptionsSection({ assumptions, setA }:
  { assumptions: Assumptions; setA: (p: Partial<Assumptions>) => void }) {

  return (
    <div className="set-stack">
      <Card>
        <SettingHead
          title="Risk-free rate"
          note="The return you could earn with no risk. Used in the Sharpe ratio, so it moves every risk verdict in MonteVue."
        />
        <div className="set-row">
          <input
            className="set-range"
            type="range"
            min={BOUNDS.riskFreeRate.min} max={BOUNDS.riskFreeRate.max} step={0.0025}
            value={assumptions.riskFreeRate}
            onChange={(e) => setA({ riskFreeRate: clamp(Number(e.target.value), BOUNDS.riskFreeRate) })}
            aria-label="Risk-free rate"
          />
          <span className="set-value tabular">{fmtPct(assumptions.riskFreeRate, 2)}</span>
        </div>
      </Card>

      <Card>
        <SettingHead
          title="Inflation"
          note={INFLATION_NOTE}
        />
        <div className="set-row">
          <input
            className="set-range"
            type="range"
            min={BOUNDS.inflation.min} max={BOUNDS.inflation.max} step={0.0025}
            value={assumptions.inflation}
            onChange={(e) => setA({ inflation: clamp(Number(e.target.value), BOUNDS.inflation) })}
            aria-label="Inflation"
          />
          <span className="set-value tabular">{fmtPct(assumptions.inflation, 2)}</span>
        </div>
      </Card>

      <Card>
        <SettingHead
          title="Rebalancing"
          note="How the simulated portfolio is managed. Yearly: back to your starting weights at each year-end, with no trading costs or taxes. Buy and hold: never traded, so the weights drift toward whatever grew."
        />
        <div className="set-choices">
          {(Object.keys(REBALANCING_LABEL) as Rebalancing[]).map((r) => (
            <button
              key={r}
              className={`set-choice ${assumptions.rebalancing === r ? 'is-active' : ''}`}
              onClick={() => setA({ rebalancing: r })}
              aria-pressed={assumptions.rebalancing === r}
            >
              {REBALANCING_LABEL[r]}
            </button>
          ))}
        </div>
      </Card>

      <Card>
        <SettingHead
          title="Return distribution"
          note="Lognormal: fixed in this version."
        />
        <p className="set-note">{DISTRIBUTION_NOTE}</p>
        <p className="set-note">
          The earlier fat-tail severity setting drew Student's t log returns. Exponentiated, those have no finite
          average return, so the simulation could not honour the expected returns you set. It has been retired; a
          heavy-tailed model with a finite average is a planned improvement. A saved choice is kept but no longer used.
        </p>
      </Card>

      <Card>
        <SettingHead
          title="Default simulation paths"
          note="How many possible futures MonteVue rolls. More paths means steadier percentiles and a slower recompute."
        />
        <div className="set-choices">
          {PATH_CHOICES.map((n) => (
            <button
              key={n}
              className={`set-choice ${assumptions.defaultNumPaths === n ? 'is-active' : ''}`}
              onClick={() => setA({ defaultNumPaths: n })}
              aria-pressed={assumptions.defaultNumPaths === n}
            >
              <span className="tabular">{n.toLocaleString()}</span>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}

// ---- Assets ----------------------------------------------------------

/** A percentage in the chosen number format, so an example can be typed back as shown. */
const pctText = (fraction: number, decimals: number) => {
  const text = fmtPct(fraction, decimals);
  return numberFormat() === 'eu' ? text.replace('.', ',') : text;
};
const within = (key: 'expReturn' | 'volatility', minDecimals: number): Validator => (v) =>
  fractionBetween(BOUNDS[key].min, BOUNDS[key].max)(v) &&
    `Must be between ${pctText(BOUNDS[key].min, minDecimals)} and ${pctText(BOUNDS[key].max, 0)}.`;
const ASSET_CELLS = [
  { key: 'expReturn', label: 'Expected return', validate: within('expReturn', 0) },
  { key: 'volatility', label: 'Volatility', validate: within('volatility', 1) },
] as const;

function AssetsSection({ assumptions, setA }:
  { assumptions: Assumptions; setA: (p: Partial<Assumptions>) => void }) {

  // Editing is NumericInput's (CALCULATION_SPEC §8.1.1). A refused entry is explained in a row of its own under the
  // asset: the cells are too narrow for a sentence, and the asset's row must not move under the pointer.
  const [messages, setMessages] = useState<Record<string, string>>({});
  const setMessage = (cell: string, m: string | null) =>
    setMessages((all) => {
      if ((all[cell] ?? null) === m) return all;
      const { [cell]: _, ...rest } = all;
      return m ? { ...rest, [cell]: m } : rest;
    });
  // Counts each asset's resets: one ends any edit still open on that row.
  const [resets, setResets] = useState<Record<string, number>>({});
  const resetRow = (id: string) => {
    const { [id]: _, ...rest } = assumptions.assetOverrides;
    setResets((n) => ({ ...n, [id]: (n[id] ?? 0) + 1 }));
    setA({ assetOverrides: rest });
  };

  return (
    <div className="set-stack">
      <Card>
        <SettingHead
          title="Asset assumptions"
          note="Long-run approximations, not facts. Expected return is the average simple annual return (arithmetic mean); volatility is the standard deviation of annual log returns. Both feed the simulation, the risk panel and the frontier."
        />
        <table className="set-table set-table--assets">
          <thead>
            <tr>
              <th>Asset</th>
              <th className="num" title="Average simple annual return (arithmetic mean)">Expected return</th>
              <th className="num" title="Standard deviation of annual log returns">Volatility</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {ASSETS.map((a) => {
              const o = assumptions.assetOverrides[a.id];
              const live = statsFor(a, assumptions.assetOverrides);
              const edited = !!o;
              const refused = ASSET_CELLS.filter((c) => messages[`${a.id}.${c.key}`]);
              return (
                <Fragment key={a.id}>
                  <tr className={`${edited ? 'is-edited' : ''} ${refused.length ? 'has-message' : ''}`}>
                    <td>
                      <span className="set-swatch" style={{ background: a.color }} />
                      {a.name}
                    </td>
                    {ASSET_CELLS.map(({ key, label, validate }) => {
                      const cell = `${a.id}.${key}`;
                      return (
                        <td className="num" key={key}>
                          {/* Cleared: the built-in value applies, rather than 0. */}
                          <NumericInput
                            className="set-cell tabular" percent allowEmpty validate={validate}
                            value={o?.[key] ?? null}
                            onCommit={(v) => setA({ assetOverrides: withAssetOverride(assumptions.assetOverrides, a.id, key, v) })}
                            onMessage={(m) => setMessage(cell, m)}
                            recordId={resets[a.id] ?? 0}
                            emptyMeans={`the built-in ${pctText(a[key], 1)}`}
                            placeholder={pctText(a[key], 1).slice(0, -1)}
                            ariaLabel={`${a.name} ${label.toLowerCase()}, percent`}
                            ariaDescribedBy={messages[cell] ? `set-msg-${cell}` : undefined}
                          />
                        </td>
                      );
                    })}
                    <td className="num">
                      {/* The press does not take focus from a cell being edited: leaving it can add or lengthen a message
                          above this button and move it away before the click lands. */}
                      {edited && (
                        <button className="set-rowreset" onMouseDown={(e) => e.preventDefault()} onClick={() => resetRow(a.id)}
                          title={`Restore ${fmtPct(a.expReturn)} / ${fmtPct(a.volatility)}`}>
                          reset
                        </button>
                      )}
                      {!edited && <span className="set-rowhint tabular">{fmtPct(live.expReturn)}</span>}
                    </td>
                  </tr>
                  {refused.length > 0 && (
                    <tr className="set-message-row">
                      <td colSpan={4}>
                        {refused.map(({ key, label }) => (
                          <span className="num-input-msg" key={key} id={`set-msg-${a.id}.${key}`} role="alert">
                            {label}: {messages[`${a.id}.${key}`]}
                          </span>
                        ))}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        <p className="set-note">
          Entered as percentages. Bounded to {fmtPct(BOUNDS.expReturn.min, 0)}–{fmtPct(BOUNDS.expReturn.max, 0)} for
          return and {fmtPct(BOUNDS.volatility.min, 1)}–{fmtPct(BOUNDS.volatility.max, 0)} for volatility: a volatility
          of zero divides by zero in the Sharpe ratio, and a negative one means nothing. Leave a cell blank to use the
          built-in value.
        </p>
      </Card>

      <Card>
        <SettingHead
          title="Correlations"
          note="Read-only, on purpose."
        />
        <p className="set-note">
          The pairwise correlations are hand-picked and are <strong>not mutually consistent</strong>: 2,336 of the
          8,178 portfolios you can build produce a matrix that is not positive semi-definite, worst eigenvalue −0.32.
          Every engine repairs it to the nearest valid matrix before use, shifting a correlation by up to 0.165 in the
          worst case. Allowing edits here would invite arbitrarily invalid matrices and lean harder on that repair, so
          they are shown rather than exposed.
        </p>
      </Card>
    </div>
  );
}

// ---- Display ---------------------------------------------------------

function DisplaySection({ display, setD }:
  { display: DisplaySettings; setD: (p: Partial<DisplaySettings>) => void }) {
  return (
    <div className="set-stack">
      <Card>
        <SettingHead
          title="Units"
          note="The unit company figures are entered and shown in. Changing it converts the figures you have entered, so their value is unchanged: 391 billions becomes 391,000 millions. Share prices are per share and never change. Published Screener data is always in dollars."
        />
        <div className="set-choices">
          {(['billions', 'millions', 'thousands'] as Units[]).map((u) => (
            <button key={u} className={`set-choice ${display.units === u ? 'is-active' : ''}`}
              onClick={() => setD({ units: u })} aria-pressed={display.units === u}>
              {u[0].toUpperCase() + u.slice(1)}
            </button>
          ))}
        </div>
      </Card>

      <Card>
        <SettingHead title="Number format" note="Which separators to use for thousands and decimals." />
        <div className="set-choices">
          <button className={`set-choice ${display.numberFormat === 'us' ? 'is-active' : ''}`}
            onClick={() => setD({ numberFormat: 'us' })} aria-pressed={display.numberFormat === 'us'}>
            US <span className="set-choice-sub tabular">1,234.56</span>
          </button>
          <button className={`set-choice ${display.numberFormat === 'eu' ? 'is-active' : ''}`}
            onClick={() => setD({ numberFormat: 'eu' })} aria-pressed={display.numberFormat === 'eu'}>
            European <span className="set-choice-sub tabular">1.234,56</span>
          </button>
        </div>
      </Card>

      <Card>
        <SettingHead
          title="Currency symbol"
          note="Cosmetic only. It does NOT convert anything — the figures stay exactly as you entered them."
        />
        <div className="set-choices">
          {['$', '£', '€', '¥'].map((c) => (
            <button key={c} className={`set-choice ${display.currencySymbol === c ? 'is-active' : ''}`}
              onClick={() => setD({ currencySymbol: c })} aria-pressed={display.currencySymbol === c}>
              <span className="tabular">{c}</span>
            </button>
          ))}
        </div>
      </Card>

      <Card>
        <SettingHead
          title="Reduce motion"
          note="Turns off the chart draw-in and card entrance animations. Your OS setting is respected already; this forces it on."
        />
        <div className="set-choices">
          <button className={`set-choice ${display.reduceMotion ? 'is-active' : ''}`}
            onClick={() => setD({ reduceMotion: true })} aria-pressed={display.reduceMotion}>On</button>
          <button className={`set-choice ${!display.reduceMotion ? 'is-active' : ''}`}
            onClick={() => setD({ reduceMotion: false })} aria-pressed={!display.reduceMotion}>Follow system</button>
        </div>
      </Card>
    </div>
  );
}

// ---- Data ------------------------------------------------------------

function DataSection({ onResetSettings, onClearAllData }:
  { onResetSettings: () => void; onClearAllData: () => void }) {
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="set-stack">
      <Card>
        <SettingHead
          title="Reset assumptions"
          note="Restores the risk-free rate, inflation, rebalancing, path count and every asset override to the documented defaults."
        />
        <button className="set-btn" onClick={onResetSettings}>Reset to defaults</button>
      </Card>

      <Card>
        <SettingHead
          title="Clear stored data"
          note="Removes your saved portfolio, company figures and settings from this browser. Nothing was ever sent anywhere — it is all local."
        />
        {confirming ? (
          <div className="set-confirm">
            <span className="set-confirm-q">Clear everything and reload the samples?</span>
            <button className="set-btn set-btn--danger" onClick={() => { onClearAllData(); setConfirming(false); }}>
              Yes, clear it
            </button>
            <button className="set-btn" onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        ) : (
          <button className="set-btn" onClick={() => setConfirming(true)}>Clear stored data</button>
        )}
      </Card>
    </div>
  );
}

// ---- About -----------------------------------------------------------

function AboutSection() {
  return (
    <div className="set-stack">
      <Card>
        <SettingHead title="Where the asset numbers come from" note="" />
        <p className="set-note">
          Expected returns and volatilities are long-run historical approximations, rounded to values that are simple
          to defend rather than precise to a decimal. They are nominal, not inflation-adjusted, which matches how
          people read an account balance. They are assumptions, which is why they are editable.
        </p>
      </Card>

      <Card>
        <SettingHead title="Correlations are repaired" note="" />
        <p className="set-note">
          The pairwise correlations are chosen independently and are not mutually consistent, so for many portfolios
          they do not form a valid (positive semi-definite) matrix. Every engine projects to the nearest valid one
          before use. Measured across all 8,178 possible portfolios: 2,336 needed repair, worst eigenvalue −0.32, and
          the largest single correlation shift is 0.165.
        </p>
      </Card>

      <Card>
        <SettingHead title="Verified benchmarks" note="Re-checked by npm run verify:math" />
        <ul className="set-list">
          <li>100% S&amp;P over 10 years: median annualised return 5.72% (1.07 × e^(−0.155²/2) − 1), below the 7% average annual return because of volatility drag; the simulation matches it within sampling error</li>
          <li>100% cash stays flat</li>
          <li>2008-style stress scenario (illustrative, assumed declines, not market data): −55.00% all-stocks; the default mix −39.30% buy-and-hold (0.5 × 55% + 0.2 × 54% + 0.2 × 5%) and −41.24% with yearly rebalancing at month 12; identical on every repeat</li>
          <li>DuPont's three factors multiply back to reported ROE exactly</li>
          <li>LBO annualised return at 2.0× leverage of 15.56% reconciles to MOIC^(1/years)−1; raising leverage to 5.0× lifts it to 20.64%</li>
        </ul>
      </Card>
    </div>
  );
}

// ---- shared ----------------------------------------------------------

function SettingHead({ title, note }: { title: string; note: string }) {
  return (
    <div className="set-head">
      <h2 className="set-title">{title}</h2>
      {note && <p className="set-sub">{note}</p>}
    </div>
  );
}
