// ============================================================
// Mna.tsx — does this acquisition raise or lower the acquirer's EPS?
//
// A different input SHAPE from the other modules, which is what makes it
// a module rather than a tab: two companies plus a deal structure.
//
// Both sides source from saved Vantage companies first, because the six
// figures the maths needs are already in CompanyInput and retyping them
// would be the entry burden that ruled Comps out. Every field stays
// editable for a company nobody wants to save.
// ============================================================
import { useEffect, useMemo, useState } from 'react';
import { Card } from '../components/Card';
import { runMna, type MnaCompany, type MnaDeal } from '../lib/mna';
import { FIELD_LABELS, type CompanyInput, type CompanyField } from '../lib/analysis';
import type { CompanyPreset } from '../lib/presets';
import { fetchTicker, fetchLoadedTickers, scaleToDisplayUnits, type LoadedTicker } from '../lib/tickerFetch';
import { fmtPct, fmtPctSigned, fmtPerShare, fmtStatement, moneyUnitLabel, unitSuffix, currencySymbol } from '../lib/format';
import { useLatest } from '../lib/hooks';
import { NumericInput } from '../components/NumericInput';
import { anySign, fractionBetween, nonNegative, positive } from '../lib/numberInput';
import { Explain } from '../components/learn/Explain';
import { CONCEPTS } from '../lib/learn/concepts';
import { explainAccretion, explainFinancing, explainModelLimits, explainPremium, explainSynergies } from '../lib/learn/decisions';
import { DealRateExperiment } from '../components/economics/DealRateExperiment';
import type { DealRateAssumptions } from '../lib/economics';
import './Mna.css';

export type MnaSide = { label: string; company: MnaCompany };
export type MnaState = { acquirer: MnaSide; target: MnaSide; deal: MnaDeal };

// The three figures the maths actually reads. Anything else in
// CompanyInput is irrelevant to accretion.
export const MNA_REQUIRES: readonly CompanyField[] = [
  'netIncome', 'sharesOutstanding', 'sharePrice',
];

export function companyFromInput(input: CompanyInput): MnaCompany | null {
  const ok = MNA_REQUIRES.every((k) => input[k] !== null && Number.isFinite(input[k] as number));
  if (!ok) return null;
  return {
    netIncome: input.netIncome as number,
    sharesOutstanding: input.sharesOutstanding as number,
    sharePrice: input.sharePrice as number,
  };
}

// Aggregates (net income, shares, synergies) are in the display unit, like
// every company figure; prices are per share. These defaults are stated in
// billions (DEFAULT_MNA_UNITS) and converted when another unit is active.
// Phase 3C restated them from 500 / 100 to 5 / 1: at billions the old
// figures described a $5 trillion acquirer. Every ratio, per-share figure
// and the accretion result are unchanged, because all aggregates moved by
// the same factor.
export const DEFAULT_MNA_UNITS = 'billions' as const;
export const DEFAULT_MNA: MnaState = {
  acquirer: { label: 'Acquirer', company: { netIncome: 5, sharesOutstanding: 1, sharePrice: 50 } },
  target: { label: 'Target', company: { netIncome: 1, sharesOutstanding: 0.5, sharePrice: 20 } },
  deal: {
    offerPricePerShare: 25,
    pctStock: 0.5, pctCash: 0.3, pctDebt: 0.2,
    debtRate: 0.06, cashRate: 0.02, taxRate: 0.25, synergies: 0,
  },
};

type Props = {
  state: MnaState;
  onState: (next: MnaState) => void;
  onReset: () => void;
  presets: CompanyPreset[];
  currentCompany: CompanyInput;
  /** Phase 6B: the financing rate experiment's own assumptions. It never writes the deal. */
  rateAssumptions?: DealRateAssumptions;
  onRateAssumptions?: (next: DealRateAssumptions) => void;
};

export function Mna({ state, onState, onReset, presets, currentCompany, rateAssumptions, onRateAssumptions }: Props) {
  const { acquirer, target, deal } = state;
  // Counts the companies loaded into each side: a new one ends any edit still open on the last one's figures.
  const [loads, setLoads] = useState({ acquirer: 0, target: 0 });
  const loaded = (which: 'acquirer' | 'target') => setLoads((l) => ({ ...l, [which]: l[which] + 1 }));
  const r = useMemo(() => runMna(acquirer.company, target.company, deal), [acquirer, target, deal]);

  const setSide = (which: 'acquirer' | 'target', next: MnaSide) =>
    onState({ ...state, [which]: next });
  const setDeal = (patch: Partial<MnaDeal>) => onState({ ...state, deal: { ...deal, ...patch } });

  // All three sliders are draggable, and the one you drag takes what it
  // needs from the other two in proportion to their current sizes.
  //
  // The first version made only stock and cash draggable, with debt as the
  // leftover. That meant dragging stock stopped dead at 100% minus cash:
  // an invisible wall you could only get past by going and shrinking a
  // different slider first. Proportional give means any slider reaches
  // 100% in one drag, and the mix still sums to exactly 100%.
  type MixKey = 'pctStock' | 'pctCash' | 'pctDebt';
  const setMix = (key: MixKey, raw: number) => {
    const v = Math.min(1, Math.max(0, raw));
    const others = (['pctStock', 'pctCash', 'pctDebt'] as MixKey[]).filter((k) => k !== key);
    const rest = 1 - v;
    const sumOthers = others.reduce((sum, k) => sum + deal[k], 0);

    // If both others are already at zero there is no proportion to keep,
    // so split what is left evenly rather than picking a winner.
    const share = (k: MixKey) =>
      sumOthers <= 1e-9 ? rest / 2 : deal[k] * (rest / sumOthers);

    const a = Math.round(share(others[0]) * 1e4) / 1e4;
    const next = { [key]: v, [others[0]]: a, [others[1]]: 0 } as Record<MixKey, number>;
    // Derive the last one by subtraction so the three sum to exactly 1
    // regardless of floating-point drift.
    next[others[1]] = Math.max(0, 1 - v - a);
    setDeal(next);
  };

  return (
    <div className="module mna">
      <header className="topbar">
        <div>
          <h1 className="topbar-title">M&amp;A</h1>
          <p className="topbar-subtitle">
            Does buying this company raise or lower the acquirer's earnings per share?
          </p>
        </div>
        <button className="topbar-reset" onClick={() => { loaded('acquirer'); loaded('target'); onReset(); }}>Reset deal</button>
      </header>

      <div className="mna-grid">
        <SidePanel
          role="Acquirer" side={acquirer} presets={presets} currentCompany={currentCompany}
          onChange={(next) => setSide('acquirer', next)}
          loads={loads.acquirer} onLoad={() => loaded('acquirer')}
          eps={r.acquirerEps} pe={r.acquirerPe}
        />
        <SidePanel
          role="Target" side={target} presets={presets} currentCompany={currentCompany}
          onChange={(next) => setSide('target', next)}
          loads={loads.target} onLoad={() => loaded('target')}
          // Filling the target from a ticker leaves the offer at whatever
          // it was -- against a real share price that is usually an absurd
          // take-under, and the deal opens flagged. Anchor it to the
          // target's own market price: a factual starting point at 0%
          // premium, not an invented one.
          //
          // ONE state update, not two. Setting the side and the deal
          // separately made both derive from the same captured state, so
          // the second reverted the first: the target went back to its $20
          // default while the offer became $214.72, and the panel read
          // "973.6% premium" instead of 0%.
          onFilled={(label, company) => onState({
            ...state,
            target: { label, company },
            deal: company.sharePrice > 0
              ? { ...deal, offerPricePerShare: company.sharePrice }
              : deal,
          })}
          eps={r.targetEps} pe={r.targetPeAtOffer} peLabel="P/E at offer"
        />

        <Card className="mna-deal">
          <h2 className="section-title">Deal structure</h2>

          <Field label="Offer per share" note={`${fmtPct(r.premium)} premium to the market price`}>
            <NumericInput className="mna-num tabular" value={deal.offerPricePerShare} recordId={loads.target}
              validate={nonNegative} ariaLabel={`Offer per share, ${currencySymbol()} per share`}
              onCommit={(v) => v !== null && setDeal({ offerPricePerShare: v })} />
          </Field>

          <div className="mna-mix">
            <div className="mna-mix-head">
              <span>Consideration mix</span>
              <span className="mna-mix-total tabular">{fmtStatement(r.offerValue)} total</span>
            </div>
            <MixRow label="Stock" v={deal.pctStock} amount={r.stockConsideration}
              onChange={(v) => setMix('pctStock', v)} />
            <MixRow label="Cash" v={deal.pctCash} amount={r.cashConsideration}
              onChange={(v) => setMix('pctCash', v)} />
            <MixRow label="Debt" v={deal.pctDebt} amount={r.debtConsideration}
              onChange={(v) => setMix('pctDebt', v)} />
          </div>

          <div className="mna-rates">
            <Field label="Rate on new debt" note="Interest the acquirer pays to borrow">
              <PctInput v={deal.debtRate} onChange={(v) => setDeal({ debtRate: v })} />
            </Field>
            <Field label="Return on cash used" note="Interest the acquirer stops earning">
              <PctInput v={deal.cashRate} onChange={(v) => setDeal({ cashRate: v })} />
            </Field>
            <Field label="Tax rate" note="Interest is deductible; synergies are taxed">
              <PctInput v={deal.taxRate} onChange={(v) => setDeal({ taxRate: v })} />
            </Field>
            <Field label={`Annual synergies (${moneyUnitLabel()})`} note="Pre-tax cost savings. Enter 0 to claim none.">
              <NumericInput className="mna-num tabular" value={deal.synergies} validate={anySign}
                ariaLabel={`Annual synergies, ${moneyUnitLabel()}`}
                onCommit={(v) => v !== null && setDeal({ synergies: v })} />
            </Field>
          </div>

          <div className="lx-row">
            <Explain trigger="Premium and consideration" concept={CONCEPTS.mnaPrice}
              context={explainPremium(r, deal.offerPricePerShare, target.company.sharePrice)} />
            <Explain trigger="Paying with cash, debt or stock" concept={CONCEPTS.mnaFinancing} context={explainFinancing(r, deal)} />
          </div>
        </Card>

        <Card className="mna-result" glow>
          {r.issues.length > 0 && (
            <div className={`mna-issues ${r.issues.some((i) => i.severity === 'error') ? 'is-error' : 'is-caution'}`} role="alert">
              <div className="mna-issues-head">
                {r.issues.some((i) => i.severity === 'error')
                  ? 'This deal cannot be evaluated as structured'
                  : 'Worth checking'}
              </div>
              <ul>{r.issues.map((i) => <li key={i.id}>{i.message}</li>)}</ul>
            </div>
          )}
          {r.accretion === null ? (
            <p className="mna-verdict-sub">
              No accretion verdict: {r.issues.some((i) => i.severity === 'error')
                ? 'the deal as structured cannot be evaluated (see above).'
                : 'the acquirer’s standalone EPS is zero or negative, so there is no positive base to compare with.'}
            </p>
          ) : (
            <>
              <div className={`mna-verdict mna-verdict--${r.verdict}`}>
                {r.verdict === 'accretive' ? 'Accretive' : r.verdict === 'dilutive' ? 'Dilutive' : 'Roughly neutral'}
                <span className="mna-verdict-num tabular">{fmtPctSigned(r.accretion)}</span>
              </div>
              <p className="mna-verdict-sub">
                Pro-forma EPS of <strong className="tabular">{fmtPerShare(r.proFormaEps)}</strong> against a standalone{' '}
                <strong className="tabular">{fmtPerShare(r.acquirerEps)}</strong>. Earnings{' '}
                {r.proFormaNetIncome >= acquirer.company.netIncome ? 'rise' : 'fall'} by{' '}
                {fmtStatement(Math.abs(r.proFormaNetIncome - acquirer.company.netIncome))} after financing costs and synergies, and the share count rises{' '}
                {fmtPct(r.newSharesIssued / (r.proFormaShares - r.newSharesIssued))}; whichever grew faster decides
                the sign.
              </p>

              <div className="mna-bridge">
                <div className="mna-bridge-head">Where the EPS change comes from</div>
                <BridgeRow label="Target earnings" v={r.bridge.targetEarnings} />
                <BridgeRow label="Synergies, after tax" v={r.bridge.synergies} />
                <BridgeRow label="Financing cost, after tax" v={r.bridge.financingCost} />
                <BridgeRow label="New shares issued" v={r.bridge.dilutionFromShares} />
                <BridgeRow label="Net change" v={r.proFormaEps - r.acquirerEps} total />
              </div>

              <div className="mna-breakevens">
                <Breakeven
                  label="Breakeven offer price"
                  value={r.breakevenOfferPrice !== null ? fmtPerShare(r.breakevenOfferPrice) : '—'}
                  note={r.breakevenOfferPrice !== null
                    ? `Above this the deal turns dilutive. You are offering ${fmtPerShare(deal.offerPricePerShare)}.`
                    : 'Not defined for this structure.'}
                />
                <Breakeven
                  label="Synergies needed"
                  value={r.breakevenSynergies !== null ? fmtStatement(Math.max(0, r.breakevenSynergies)) : '—'}
                  note={r.breakevenSynergies !== null && r.breakevenSynergies <= 0
                    ? `None. The deal works without synergies, with ${fmtStatement(-r.breakevenSynergies)} of headroom.`
                    : 'Annual pre-tax savings required just to hold EPS flat.'}
                />
              </div>
            </>
          )}

          <div className="lx-row">
            <Explain trigger="Is accretive the same as good?" concept={CONCEPTS.mnaEps} context={explainAccretion(r, deal)} />
            <Explain trigger="Synergies and financing costs" concept={CONCEPTS.mnaSynergies} context={explainSynergies(r, deal)} />
            <Explain trigger="What this model leaves out" concept={CONCEPTS.mnaLimits} context={explainModelLimits(r)} />
          </div>
        </Card>

        {rateAssumptions && onRateAssumptions && (
          <DealRateExperiment deal={{ acquirer: acquirer.company, target: target.company, deal }} assumptions={rateAssumptions} onAssumptions={onRateAssumptions} />
        )}
      </div>
    </div>
  );
}

// ---- one company ----------------------------------------------------

function SidePanel({ role, side, presets, currentCompany, onChange, onFilled, loads, onLoad, eps, pe, peLabel = 'P/E' }: {
  role: string; side: MnaSide; presets: CompanyPreset[]; currentCompany: CompanyInput;
  onChange: (next: MnaSide) => void;
  /**
   * Target side only. Replaces onChange when filling from a filing so the
   * side and the offer move in a SINGLE update -- two updates built from
   * one captured state overwrite each other.
   */
  onFilled?: (label: string, company: MnaCompany) => void;
  /** How many companies have been loaded into this side, and the report of another. */
  loads: number; onLoad: () => void;
  eps: number; pe: number | null; peLabel?: string;
}) {
  const [sourceOpen, setSourceOpen] = useState(false);
  const fromCurrent = companyFromInput(currentCompany);

  // Filings as a third source, alongside the current Vantage figures and
  // saved companies. M&A reads only net income, shares and price, and all
  // three come from the same payload Vantage fills from -- so a deal can
  // be built from two tickers without entering anything by hand.
  const [tickers, setTickers] = useState<LoadedTicker[]>([]);
  const [ticker, setTicker] = useState('');
  const [busy, setBusy] = useState(false);
  const [tickerError, setTickerError] = useState<string | null>(null);
  useEffect(() => { fetchLoadedTickers().then(setTickers); }, []);

  // As they are when a file has arrived: the deal may have been edited while it loaded.
  const latest = useLatest({ onChange, onFilled });

  const set = (patch: Partial<MnaCompany>) =>
    onChange({ ...side, company: { ...side.company, ...patch } });

  const useSource = (label: string, c: MnaCompany) => {
    onLoad();
    latest.current.onChange({ label, company: c });
    setSourceOpen(false);
  };

  async function fillFromTicker(e: React.FormEvent) {
    e.preventDefault();
    if (!ticker.trim() || busy) return;
    setBusy(true); setTickerError(null);
    const res = await fetchTicker(ticker);
    setBusy(false);
    if (!res.ok) { setTickerError(res.error); return; }
    // Same scaling as Vantage, so both sides of a deal are in one unit.
    const c = companyFromInput(scaleToDisplayUnits(res.company.input));
    if (!c) {
      // The deal maths needs all three. Say which is absent rather than
      // filling two fields and leaving the verdict quietly withheld.
      setTickerError(`${res.company.ticker} is missing net income, shares or price.`);
      return;
    }
    if (latest.current.onFilled) { onLoad(); latest.current.onFilled(res.company.name, c); setSourceOpen(false); }
    else useSource(res.company.name, c);
    setTicker('');
  }

  return (
    <Card className="mna-side">
      <div className="mna-side-head">
        <div>
          <div className="mna-role">{role}</div>
          <input
            className="mna-label"
            value={side.label}
            onChange={(e) => onChange({ ...side, label: e.target.value.slice(0, 40) })}
            aria-label={`${role} name`}
          />
        </div>
        <div className="mna-source">
          <button className="mna-source-btn" onClick={() => setSourceOpen((o) => !o)} aria-expanded={sourceOpen}>
            Fill from…
          </button>
          {sourceOpen && (
            <div className="mna-source-menu">
              {tickers.length > 0 && (
                <form className="mna-source-ticker" onSubmit={fillFromTicker}>
                  <input
                    value={ticker}
                    onChange={(e) => setTicker(e.target.value.toUpperCase())}
                    onFocus={(e) => e.currentTarget.select()}
                    placeholder="TICKER"
                    aria-label={`Fill ${role} from a ticker`}
                    spellCheck={false}
                    maxLength={10}
                    list={`mna-tickers-${role}`}
                  />
                  <datalist id={`mna-tickers-${role}`}>
                    {tickers.map((t) => <option key={t.ticker} value={t.ticker}>{t.name}</option>)}
                  </datalist>
                  <button type="submit" disabled={busy || !ticker.trim()}>{busy ? '…' : 'Go'}</button>
                </form>
              )}
              {tickerError && <span className="mna-source-why">{tickerError}</span>}
              <button
                className="mna-source-item"
                disabled={!fromCurrent}
                onClick={() => fromCurrent && useSource('Current Vantage company', fromCurrent)}
              >
                Current Vantage figures
                {!fromCurrent && <span className="mna-source-why">needs net income, shares and price</span>}
              </button>
              {presets.length === 0 && (
                <span className="mna-source-empty">No saved companies yet.</span>
              )}
              {presets.map((p) => {
                const c = companyFromInput(p.input);
                return (
                  <button
                    key={p.id} className="mna-source-item" disabled={!c}
                    onClick={() => c && useSource(p.name, c)}
                  >
                    {p.name}
                    {!c && <span className="mna-source-why">missing figures</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="mna-fields">
        {/* Units in the labels: net income and shares are in the display
            unit (shares scaled with it, so EPS and market cap come out
            right), the price is per share. */}
        <Field label={`${FIELD_LABELS.netIncome} (${moneyUnitLabel()})`} note="">
          <NumericInput className="mna-num tabular" value={side.company.netIncome} recordId={loads} validate={anySign}
            ariaLabel={`${role} net income, ${moneyUnitLabel()}`}
            onCommit={(v) => v !== null && set({ netIncome: v })} />
        </Field>
        <Field label={`${FIELD_LABELS.sharesOutstanding} (${unitSuffix()})`} note="">
          <NumericInput className="mna-num tabular" value={side.company.sharesOutstanding} recordId={loads} validate={positive}
            ariaLabel={`${role} shares outstanding, ${unitSuffix()}`}
            onCommit={(v) => v !== null && set({ sharesOutstanding: v })} />
        </Field>
        <Field label={`${FIELD_LABELS.sharePrice} (${currencySymbol()}/share)`} note="">
          <NumericInput className="mna-num tabular" value={side.company.sharePrice} recordId={loads} validate={nonNegative}
            ariaLabel={`${role} share price, ${currencySymbol()} per share`}
            onCommit={(v) => v !== null && set({ sharePrice: v })} />
        </Field>
      </div>

      <div className="mna-derived">
        <span>EPS <strong className="tabular">{fmtPerShare(eps)}</strong></span>
        <span>{peLabel} <strong className="tabular">{pe !== null && Number.isFinite(pe) ? pe.toFixed(1) + '×' : '—'}</strong></span>
        <span>Market cap <strong className="tabular">{fmtStatement(side.company.sharesOutstanding * side.company.sharePrice)}</strong></span>
      </div>
    </Card>
  );
}

// ---- small pieces ---------------------------------------------------

function Field({ label, note, children }: { label: string; note: string; children: React.ReactNode }) {
  return (
    <label className="mna-field">
      <span className="mna-field-label">{label}</span>
      {children}
      {note && <span className="mna-field-note">{note}</span>}
    </label>
  );
}

// Typed and shown as a percentage, stored as a decimal: "6.5" is 0.065.
// Out-of-range entries are refused with a message, not clamped silently.
function PctInput({ v, onChange }: { v: number; onChange: (v: number) => void }) {
  return (
    <div className="mna-pct">
      <NumericInput className="mna-num tabular" value={v} percent validate={fractionBetween(0, 1)}
        onCommit={(x) => x !== null && onChange(x)} />
      <span className="mna-pct-sign">%</span>
    </div>
  );
}

function MixRow({ label, v, amount, onChange }: {
  label: string; v: number; amount: number; onChange: (v: number) => void;
}) {
  return (
    <div className="mna-mixrow">
      <span className="mna-mixrow-label">{label}</span>
      <input
        className="mna-mixrange" type="range" min={0} max={1} step={0.01} value={v}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={`${label} share of consideration`}
      />
      <span className="mna-mixrow-pct tabular">{fmtPct(v, 0)}</span>
      <span className="mna-mixrow-amt tabular">{fmtStatement(amount)}</span>
    </div>
  );
}

function BridgeRow({ label, v, total }: { label: string; v: number; total?: boolean }) {
  const sign = v > 0.0000001 ? 'up' : v < -0.0000001 ? 'down' : 'flat';
  return (
    <div className={`mna-bridgerow ${total ? 'is-total' : ''}`}>
      <span>{label}</span>
      <span className={`mna-bridgeval tabular mna-bridgeval--${sign}`}>
        {sign === 'up' ? '▲ ' : sign === 'down' ? '▼ ' : ''}
        {v >= 0 ? '+' : '−'}{Math.abs(v).toFixed(3)}
      </span>
    </div>
  );
}

function Breakeven({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="mna-breakeven">
      <div className="mna-breakeven-label">{label}</div>
      <div className="mna-breakeven-value tabular">{value}</div>
      <p className="mna-breakeven-note">{note}</p>
    </div>
  );
}
