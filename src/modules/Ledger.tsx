// ============================================================
// Ledger.tsx — where the month's money went.
//
// A different input SHAPE again, which is what makes it a module: one
// month of category totals, not a portfolio and not a company's
// statements. Roughly fifteen numbers, about two minutes.
//
// The reference apps (Monarch, Origin) both sync to banks through Plaid
// and work off a transaction feed. This app has no backend, so that path
// is closed. It stays closed on purpose: the Sankey never needed the
// transactions, only the category totals, and typing fifteen totals is a
// thing someone will actually do. Vantage already proved that entering
// ONE company is a five-minute friction point; two hundred transactions
// is not a smaller version of that problem.
//
// It does NOT own the figures. Those are the user's data and live in
// App.tsx, above the point where this unmounts on navigation.
//
// Working name. "Ledger" is a placeholder alongside the unresolved suite
// name.
// ============================================================
import { useMemo, useState } from 'react';
import { Card } from '../components/Card';
import { BudgetEntry } from '../components/BudgetEntry';
import { CashFlowChart } from '../components/CashFlowChart';
import { CategoryDonut } from '../components/CategoryDonut';
import { SankeyFlow, minHeightFor } from '../components/SankeyFlow';
import {
  annualSavings, buildFlow, computeMonth, computeSeries, computeWhatIf,
  emptyMonth, isWhatIfActive, monthKey, monthLabel, rateCategory, rateSavings, runway, whatIfLines,
  type BudgetData, type MonthEntry, type WhatIf,
} from '../lib/budget';
import { computeRiskProfile } from '../lib/risk';
import {
  inPlanBasis, projectPlan, resolvePlan, RETIREMENT_LIMITS,
  type PlanLinks, type RetirementPlan,
} from '../lib/retirement';
import type { Holding } from '../lib/assets';
import { BASIS_LABEL, REBALANCING_LABEL, type Assumptions, type ValueBasis } from '../lib/settings';
import { fmtMoney, fmtPct } from '../lib/format';
import { NumericInput } from '../components/NumericInput';
import { nonNegative } from '../lib/numberInput';
import { FundedShare } from '../components/FundedShare';
import { Explain } from '../components/learn/Explain';
import { CONCEPTS } from '../lib/learn/concepts';
import { explainCashFlow, explainCompounding, explainFixedVariable, explainPlan, explainRunway } from '../lib/learn/decisions';
import './Ledger.css';

type Tab = 'flow' | 'categories' | 'goals';

const TABS: { id: Tab; label: string; blurb: string }[] = [
  { id: 'flow', label: 'Flow', blurb: 'Where the money went' },
  { id: 'categories', label: 'Categories', blurb: 'What each line is worth' },
  { id: 'goals', label: 'Goals', blurb: 'What it adds up to' },
];

type Props = {
  data: BudgetData;
  onChange: (next: BudgetData) => void;
  onReset: () => void;
  // For the retirement handoff. This module's output becomes MonteVue's
  // input, which is the one thing neither reference app can do.
  holdings: Holding[];
  assumptions: Assumptions;
  plan: RetirementPlan;
  onPlan: (next: RetirementPlan) => void;
  planLinks: PlanLinks;
  sample: { seed: number; numPaths: number };
};

export function Ledger({ data, onChange, onReset, holdings, assumptions, plan, onPlan, planLinks, sample }: Props) {
  const [tab, setTab] = useState<Tab>('flow');
  const [collapsed, setCollapsed] = useState(false);
  // Shares of the SAVED figures, for the month on screen only. Never saved,
  // and never passed on: Goals and the retirement plan read data.months.
  const [whatIf, setWhatIf] = useState<WhatIf>({});
  const [hoverCat, setHoverCat] = useState<string | null>(null);

  // Which month is being edited. Defaults to the newest entered.
  const sortedKeys = useMemo(
    () => [...data.months].map((m) => m.month).sort(),
    [data.months]
  );
  const [active, setActive] = useState<string>(() => sortedKeys[sortedKeys.length - 1] ?? monthKey(new Date()));

  const entry = data.months.find((m) => m.month === active) ?? emptyMonth(active);

  // What-if runs the SAME path as real data: adjust the entry, then
  // recompute. Two code paths for "the numbers" is how a displayed figure
  // drifts from the one actually used. The slider amounts did that once:
  // they scaled a line that was already scaled (audit L-01).
  const totals = useMemo(() => computeWhatIf(entry, whatIf), [entry, whatIf]);
  const lines = useMemo(() => whatIfLines(entry, whatIf), [entry, whatIf]);
  const baseTotals = useMemo(() => computeMonth(entry), [entry]);
  const graph = useMemo(() => buildFlow(totals), [totals]);
  const series = useMemo(() => computeSeries(data.months), [data.months]);
  const verdict = rateSavings(totals.savingsRate);
  const active_ = lines.some((l) => isWhatIfActive({ [l.id]: l.mult }));

  function updateEntry(next: MonthEntry) {
    const months = data.months.some((m) => m.month === next.month)
      ? data.months.map((m) => (m.month === next.month ? next : m))
      : [...data.months, next];
    onChange({ ...data, months });
  }

  function stepMonth(delta: number) {
    const [y, m] = active.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setActive(monthKey(d));
    // A what-if is about the month it was made in (audit L-02).
    setWhatIf({});
  }

  return (
    <div className="ledger">
      <BudgetEntry
        entry={entry}
        onChange={updateEntry}
        onReset={() => { setWhatIf({}); onReset(); }}
        collapsed={collapsed}
        onToggle={() => setCollapsed((c) => !c)}
      />

      <div className="ledger-main">
        <header className="ledger-header">
          <div>
            <div className="ledger-kicker">Cash flow</div>
            <div className="ledger-monthpick">
              <button onClick={() => stepMonth(-1)} aria-label="Previous month">‹</button>
              <h1 className="ledger-month">{monthLabel(active)}</h1>
              <button onClick={() => stepMonth(1)} aria-label="Next month">›</button>
            </div>
          </div>

          <nav className="ledger-tabs" role="tablist">
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                className={`ledger-tab ${tab === t.id ? 'is-active' : ''}`}
                onClick={() => setTab(t.id)}
                title={t.blurb}
              >{t.label}</button>
            ))}
          </nav>
        </header>

        {active_ && (
          <div className="ledger-whatif-banner">
            <span>
              Showing a what-if, not what happened. Saved{' '}
              <strong className="tabular">{fmtMoney(baseTotals.savings)}</strong> → {' '}
              <strong className="tabular">{fmtMoney(totals.savings)}</strong>.{' '}
              The month-by-month chart and Goals use saved figures.
            </span>
            <button onClick={() => setWhatIf({})}>Clear</button>
          </div>
        )}

        {/* The stat row. Savings rate is the hero: Monarch buries it as the
            fourth card with no interpretation, and it is the one number on
            this screen that answers a question rather than reporting one. */}
        <div className="ledger-stats">
          <Stat label="Total income" value={fmtMoney(totals.totalIncome)} tone="gain" />
          <Stat label="Total expenses" value={fmtMoney(totals.totalExpenses)} tone="loss" />
          <Stat
            label={totals.savings < 0 ? 'Shortfall' : 'Total saved'}
            value={fmtMoney(Math.abs(totals.savings))}
            tone={totals.savings < 0 ? 'loss' : 'gain'}
            arrow={totals.savings < 0 ? '↓' : '↑'}
          />
          <div className={`ledger-stat is-hero ${verdict ? `is-${verdict.health}` : ''}`}>
            <div className="ledger-stat-label">Savings rate</div>
            <div className="ledger-stat-value tabular">
              {totals.savingsRate === null ? '—' : fmtPct(totals.savingsRate, 1)}
            </div>
            {verdict && <div className="ledger-stat-verdict">{verdict.label}</div>}
          </div>
        </div>

        {verdict && <p className="ledger-meaning">{verdict.meaning}</p>}
        <Explain trigger="Income, spending and savings" concept={CONCEPTS.ledgerFlow} context={explainCashFlow(totals, active_)} />

        {tab === 'flow' && (
          <div className="ledger-panel">
            {series.months.filter((m) => m.hasData).length > 1 && (
              <Card delay={0} className="ledger-cf-card">
                <h2 className="section-title">Month by month</h2>
                <div className="ledger-cf-body"><CashFlowChart months={series.months} /></div>
              </Card>
            )}

            <Card delay={1} className="ledger-flow-card">
              <div className="ledger-flow-head">
                <h2 className="section-title">Where it went</h2>
                <span className="ledger-flow-note">
                  every share is % of {fmtMoney(graph.denominator)}
                </span>
              </div>
              {/* Reserve the height the label column actually needs. Below
                  it the chart would have to clip, and this project's
                  deliberate failure mode is to scroll instead. */}
              <div className="ledger-flow-body"
                style={{ minHeight: minHeightFor(graph.nodes.filter((n) => n.depth === 3).length) }}>
                <SankeyFlow graph={graph} />
              </div>
            </Card>
          </div>
        )}

        {tab === 'categories' && (
          <div className="ledger-panel ledger-cats">
            <Card delay={0} className="ledger-donut-card">
              <h2 className="section-title">Spending split</h2>
              <div className="ledger-donut-row">
                <CategoryDonut
                  categories={totals.categories}
                  total={totals.totalExpenses}
                  active={hoverCat}
                  onHover={setHoverCat}
                />
                <div className="ledger-fixvar">
                  <FixVar label="Fixed commitments" value={totals.fixedTotal} total={totals.totalExpenses}
                    note="Rent, insurance, a car payment. Not this month's decision." />
                  <FixVar label="Variable spending" value={totals.variableTotal} total={totals.totalExpenses}
                    note="The part that responds to a choice, and the only part the sliders touch." />
                </div>
              </div>
              <Explain trigger="Fixed and discretionary" concept={CONCEPTS.ledgerFixed} context={explainFixedVariable(totals)} />
            </Card>

            {/* The thing no consumer app does: every category carries its
                interpretation and a verdict, not just an amount. */}
            <Card delay={1} className="ledger-list-card">
              <div className="ledger-flow-head">
                <h2 className="section-title">Every category, against a rough guide</h2>
                <span className="ledger-flow-note">illustrative ranges, not targets</span>
              </div>
              <div className="ledger-list">
                {totals.categories.map((c) => {
                  const v = rateCategory(c, totals.totalIncome);
                  return (
                    <div
                      key={c.id}
                      className={`ledger-row ${hoverCat && hoverCat !== c.id ? 'is-dim' : ''}`}
                      onMouseEnter={() => setHoverCat(c.id)}
                      onMouseLeave={() => setHoverCat(null)}
                    >
                      <span className="ledger-row-dot" style={{ background: c.color }} />
                      <div className="ledger-row-body">
                        <div className="ledger-row-top">
                          <span className="ledger-row-name">{c.name}</span>
                          <span className="ledger-row-amt tabular">{fmtMoney(c.total)}</span>
                        </div>
                        {v && <div className="ledger-row-meaning">{v.meaning}</div>}
                      </div>
                      {v && <span className={`ledger-verdict is-${v.health}`}>{v.label}</span>}
                    </div>
                  );
                })}
                {totals.categories.length === 0 && (
                  <p className="ledger-empty">Nothing entered for this month yet.</p>
                )}
              </div>
            </Card>

            <Card delay={2} className="ledger-whatif-card">
              <div className="ledger-flow-head">
                <h2 className="section-title">What if</h2>
                <span className="ledger-flow-note">variable lines only</span>
              </div>
              <p className="ledger-note">
                Fixed commitments have no slider on purpose. Offering one on rent implies a choice
                that is not on the table this month, and a savings rate built on pretending
                otherwise is worth nothing.
              </p>
              <div className="ledger-sliders">
                {lines.map((s) => {
                  const { mult } = s;
                  return (
                    <div className="ledger-slider" key={s.id}>
                      <div className="ledger-slider-top">
                        <span>{s.name}</span>
                        <span className="tabular">
                          {fmtMoney(s.amount)}
                          {Math.abs(mult - 1) > 1e-9 && (
                            <em className="ledger-slider-delta">
                              {mult < 1 ? '−' : '+'}{fmtPct(Math.abs(1 - mult), 0)}
                            </em>
                          )}
                        </span>
                      </div>
                      <input
                        type="range" min={0} max={1.5} step={0.05} value={mult}
                        onChange={(e) => { const next = Number(e.target.value); setWhatIf((w) => ({ ...w, [s.id]: next })); }}
                        aria-label={`Adjust ${s.name}`}
                        aria-valuetext={`${fmtMoney(s.amount)}, ${fmtPct(mult, 0)} of the saved ${fmtMoney(s.saved)}`}
                      />
                    </div>
                  );
                })}
                {lines.length === 0 && (
                  <p className="ledger-empty">No variable spending entered for this month.</p>
                )}
              </div>
            </Card>
          </div>
        )}

        {tab === 'goals' && (
          <GoalsTab data={data} onChange={onChange} series={series}
            holdings={holdings} assumptions={assumptions}
            plan={plan} onPlan={onPlan} planLinks={planLinks} sample={sample} />
        )}
      </div>
    </div>
  );
}

// ---- Goals ----------------------------------------------------

function GoalsTab({ data, onChange, series, holdings, assumptions, plan, onPlan, planLinks, sample }: {
  data: BudgetData;
  onChange: (next: BudgetData) => void;
  series: ReturnType<typeof computeSeries>;
  holdings: Holding[];
  assumptions: Assumptions;
  plan: RetirementPlan;
  onPlan: (next: RetirementPlan) => void;
  planLinks: PlanLinks;
  sample: { seed: number; numPaths: number };
}) {
  const annual = annualSavings(series);
  const months = runway(data.cashOnHand, series.avgExpenses);
  const risk = computeRiskProfile(holdings, assumptions);
  const inflation = assumptions.inflation ?? 0;
  const inp = resolvePlan(plan, planLinks, inflation);
  const set = (patch: Partial<RetirementPlan>) => onPlan({ ...plan, ...patch });
  // Same engine, plan, portfolio mix and sample as the Stress Test card.
  // Cash on hand is not an input: the emergency fund is not retirement money.
  const res = useMemo(() => projectPlan(holdings, assumptions, plan, planLinks, sample),
    [holdings, assumptions, plan, planLinks, sample.seed, sample.numPaths]); // eslint-disable-line react-hooks/exhaustive-deps
  const need = Math.max(inp.annualSpending - inp.otherIncome, 0);
  const v = (real: number, year: number) => inPlanBasis(real, year, inflation, plan.basis);
  const other = Math.max(annual, 0) - inp.annualContribution;

  return (
    <div className="ledger-panel ledger-goals">
      <Card delay={0}>
        <h2 className="section-title">Emergency fund</h2>
        <label className="ledger-cash">
          <span>Cash on hand</span>
          <NumericInput
            className="be-input tabular"
            value={data.cashOnHand}
            allowEmpty
            validate={nonNegative}
            placeholder="—"
            ariaLabel="Cash on hand"
            onCommit={(v) => onChange({ ...data, cashOnHand: v })}
          />
        </label>
        {months === null ? (
          <p className="ledger-note">
            Enter cash on hand, and a month of expenses, to see how long it would cover you.
          </p>
        ) : (
          <>
            <div className="ledger-big tabular">{months.toFixed(1)} months</div>
            <p className="ledger-note">
              {fmtMoney(data.cashOnHand ?? 0)} against average spending of {fmtMoney(series.avgExpenses)} a month.
              A common guideline is three to six months; steadier incomes may need less, less predictable ones more.
              Kept apart from retirement savings: it is not used in the projection.
            </p>
          </>
        )}
        <Explain trigger="Short-term cash, long-term wealth" concept={CONCEPTS.ledgerRunway}
          context={explainRunway(months, data.cashOnHand, series.avgExpenses, series.months.filter((m) => m.hasData).length)} />
      </Card>

      <Card delay={1}>
        <h2 className="section-title">At this savings rate</h2>
        {annual <= 0 ? (
          <p className="ledger-note">Spending matches or exceeds income, so nothing is being saved at the current run rate.</p>
        ) : (
          <>
            <div className="ledger-big tabular">{fmtMoney(annual)}<span className="ledger-big-unit">/year</span></div>
            <p className="ledger-note">
              Twelve months at the current run rate ({fmtMoney(series.avgSavings)} a month across{' '}
              {series.months.filter((m) => m.hasData).length} month
              {series.months.filter((m) => m.hasData).length === 1 ? '' : 's'} entered).{' '}
              {plan.annualContribution === null
                ? 'The projection assumes all of it is invested for retirement; set a lower contribution if some goes to other goals.'
                : other >= 0
                  ? `${fmtMoney(inp.annualContribution)} goes to retirement; ${fmtMoney(other)} is left for other goals or cash.`
                  : `The retirement contribution (${fmtMoney(inp.annualContribution)}) is more than the run rate by ${fmtMoney(-other)}.`}
            </p>
          </>
        )}
        <Explain trigger="Compounding and inflation" concept={CONCEPTS.ledgerGrowth}
          context={explainCompounding({ contribution: inp.annualContribution, years: inp.yearsToRetire, inflation, need,
            futureNeed: inPlanBasis(need, inp.yearsToRetire, inflation, 'nominal') })} />
      </Card>

      <Card delay={2} className="ledger-plan-card">
        <div className="ledger-flow-head">
          <h2 className="section-title">Will it last?</h2>
          <span className="ledger-flow-note">same plan as the Portfolio Stress Test</span>
        </div>
        <div className="ledger-plan-controls">
          <label>
            <span>Years until you stop working</span>
            <input type="range" min={RETIREMENT_LIMITS.yearsToRetire.min} max={45} step={1} value={plan.yearsToRetire}
              onChange={(e) => set({ yearsToRetire: Number(e.target.value) })} />
            <strong className="tabular">{plan.yearsToRetire}</strong>
          </label>
          <label>
            <span>Years in retirement</span>
            <input type="range" min={RETIREMENT_LIMITS.yearsInRetirement.min} max={50} step={1} value={plan.yearsInRetirement}
              onChange={(e) => set({ yearsInRetirement: Number(e.target.value) })} />
            <strong className="tabular">{plan.yearsInRetirement}</strong>
          </label>
          <PlanMoney label="Retirement savings now" value={plan.startingBalance} linked={planLinks.portfolioTotal}
            linkNote="Portfolio Stress Test total" onChange={(x) => set({ startingBalance: x })} />
          <PlanMoney label="Invested each working year" value={plan.annualContribution} linked={Math.max(annual, 0)}
            linkNote="savings run rate" onChange={(x) => set({ annualContribution: x })} />
          <PlanMoney label="Spending each retirement year" value={plan.annualSpending} linked={series.avgExpenses * 12}
            linkNote="current expenses" onChange={(x) => set({ annualSpending: x })} />
          <PlanMoney label="Other income in retirement (pension, Social Security)" value={plan.otherIncome}
            onChange={(x) => set({ otherIncome: x ?? 0 })} />
          <div className="ledger-basis" role="group" aria-label="Value basis">
            {(Object.keys(BASIS_LABEL) as ValueBasis[]).map((b) => (
              <button key={b} className={`pill ${plan.basis === b ? 'is-active' : ''}`} aria-pressed={plan.basis === b}
                onClick={() => set({ basis: b })}>{BASIS_LABEL[b]}</button>
            ))}
          </div>
        </div>
        {res.state !== 'available' ? (
          <p className="ledger-note">{res.reason ?? 'Needs a portfolio to invest in.'}</p>
        ) : (
          <>
            <FundedShare rate={res.successRate} className="ledger-big" />
            <p className="ledger-note">
              of {res.numPaths.toLocaleString()} simulated paths pay {fmtMoney(need)} a year in today's dollars
              {inp.otherIncome > 0 ? ` (${fmtMoney(inp.annualSpending)} spending less ${fmtMoney(inp.otherIncome)} other income)` : ''}
              {' '}for all {inp.yearsInRetirement} years of retirement. A modelled probability that depends on the assumptions chosen here, not a guarantee.
              {res.successRate < 1 && res.medianFirstShortfallYear !== null &&
                ` On the paths that run short, money first runs out in retirement year ${Math.round(res.medianFirstShortfallYear)} (median), leaving ${fmtPct(res.unfundedShare, 0)} of all planned spending unpaid across paths.`}
            </p>
            <p className="ledger-note">
              Ending balance: median {fmtMoney(v(res.medianEnding, res.totalYears))}, 10th percentile{' '}
              {fmtMoney(v(res.p10Ending, res.totalYears))} ({plan.basis === 'real' ? "today's dollars" : `nominal, at ${fmtPct(inflation, 1)} inflation`}).
              {plan.basis === 'nominal' && ` In year one of retirement the ${fmtMoney(need)} becomes ${fmtMoney(v(need, inp.yearsToRetire))} in future dollars.`}
            </p>
            <p className="ledger-note">
              Invested in your Portfolio Stress Test mix (expected {fmtPct(risk.expReturn, 1)} a year, one-year volatility{' '}
              {fmtPct(risk.volatility, 1)}, {REBALANCING_LABEL[assumptions.rebalancing ?? 'annual'].toLowerCase()}), sample #{sample.seed}.
              Returns are converted to today's dollars at {fmtPct(inflation, 1)} inflation (Settings). Contributions at each year-end;
              withdrawals at the start of each retirement year. Not modelled: taxes, fees, salary growth, pension rules, changing spending.
            </p>
          </>
        )}
        <Explain trigger="Contributions, withdrawals and success" concept={CONCEPTS.ledgerPlan} context={explainPlan(res, need)} />
      </Card>
    </div>
  );
}

function PlanMoney({ label, value, onChange, linked, linkNote }:
  { label: string; value: number | null; onChange: (v: number | null) => void; linked?: number; linkNote?: string }) {
  const isLinked = value === null && linked !== undefined;
  return (
    <label className="ledger-cash" title={isLinked ? `Linked to the ${linkNote}. Type a value to set your own; clear it to link again.` : undefined}>
      <span>{label}{isLinked ? ` · ${linkNote}` : ''}</span>
      <NumericInput
        className="be-input tabular"
        value={value}
        allowEmpty={linked !== undefined}
        validate={nonNegative}
        placeholder={isLinked ? Math.round(linked!).toLocaleString() : undefined}
        ariaLabel={label}
        onCommit={(v) => onChange(v)}
      />
    </label>
  );
}

// ---- small pieces ---------------------------------------------

function Stat({ label, value, tone, arrow }:
  { label: string; value: string; tone: 'gain' | 'loss'; arrow?: string }) {
  return (
    <div className={`ledger-stat is-${tone}`}>
      <div className="ledger-stat-label">{label}</div>
      <div className="ledger-stat-value tabular">
        {/* Colour never travels alone: every tinted figure carries a glyph. */}
        {arrow && <span className="ledger-stat-arrow">{arrow}</span>}{value}
      </div>
    </div>
  );
}

function FixVar({ label, value, total, note }:
  { label: string; value: number; total: number; note: string }) {
  const share = total > 0 ? value / total : 0;
  return (
    <div className="ledger-fixvar-row">
      <div className="ledger-fixvar-top">
        <span>{label}</span>
        <span className="tabular">{fmtMoney(value)} · {fmtPct(share, 0)}</span>
      </div>
      <div className="ledger-fixvar-track">
        <span style={{ width: `${share * 100}%` }} />
      </div>
      <div className="ledger-fixvar-note">{note}</div>
    </div>
  );
}
