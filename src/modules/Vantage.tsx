// ============================================================
// Vantage.tsx — the company-analysis module conductor.
//
// Holds the collapsible input sidebar and the analysis tabs
// (Health / Valuation / LBO / Summary). Same data underneath; each tab
// is a different lens.
//
// It does NOT own the company figures. Those are the user's data and
// live in App.tsx, above the point where this component unmounts on
// navigation. Entering a company takes about five minutes; losing it by
// clicking another module was not acceptable.
// ============================================================
import { useEffect, useRef, useState } from 'react';
import { InputSidebar } from '../components/InputSidebar';
import { HealthTab } from './HealthTab';
import { ValuationTab } from './ValuationTab';
import { SummaryTab } from './SummaryTab';
import { LboTab } from './LboTab';
import { type CompanyInput } from '../lib/analysis';
import { BALANCE_FIELDS, financialGroupOf, type CompanyProfile } from '../lib/financialSector';
import { PresetBar } from '../components/PresetBar';
import type { CompanyPreset } from '../lib/presets';
import type { DcfAssumptions } from '../lib/dcf';
import type { LboAssumptions } from '../lib/lbo';
import { CompanyRateExperiment } from '../components/economics/CompanyRateExperiment';
import { DEFAULT_COMPANY_RATE_ASSUMPTIONS, type CompanyRateAssumptions } from '../lib/economics';
import './Vantage.css';

type Tab = 'health' | 'valuation' | 'lbo' | 'summary';

const TABS: { id: Tab; label: string; blurb: string }[] = [
  { id: 'health', label: 'Health', blurb: 'Is this a good business?' },
  { id: 'valuation', label: 'Valuation', blurb: 'Is it worth the price?' },
  { id: 'lbo', label: 'LBO', blurb: 'What could a PE firm make?' },
  { id: 'summary', label: 'Summary', blurb: 'The combined verdict' },
];

type Props = {
  /** A ticker handed over by the Screener, filled once on arrival. */
  autoFillTicker?: string | null;
  onAutoFilled?: () => void;
  input: CompanyInput;
  onInput: (next: CompanyInput) => void;
  onResetInput: () => void;
  /** The company the figures came from, when filled from a ticker. */
  profile: CompanyProfile | null;
  onProfile: (p: CompanyProfile | null) => void;
  /** The DCF assumptions shared by the Valuation and Summary tabs. */
  dcf: DcfAssumptions;
  onDcf: (next: DcfAssumptions) => void;
  /** The LBO assumptions, kept in App state. */
  lbo: LboAssumptions;
  onLbo: (next: LboAssumptions) => void;
  // Saved companies live in App with the rest of the user's data, so they
  // survive navigating away from this module.
  presets: CompanyPreset[];
  onSavePreset: (name: string) => void;
  onDeletePreset: (id: string) => void;
  onRenamePreset: (id: string, name: string) => void;
  /** Phase 6B: the interest rate experiment's assumptions (stamped with the company they belong to). */
  rateAssumptions?: CompanyRateAssumptions;
  onRateAssumptions?: (next: CompanyRateAssumptions) => void;
};

export function Vantage({
  input, onInput, onResetInput, profile, onProfile, dcf, onDcf, lbo, onLbo,
  presets, onSavePreset, onDeletePreset, onRenamePreset, autoFillTicker, onAutoFilled, rateAssumptions, onRateAssumptions }: Props) {
  // Which company is on screen, if it came from a ticker: its sector for
  // the comps card, and its SIC code, which decides whether bank or insurer
  // rules apply (CALCULATION_SPEC §3.6). Held in App and saved with the
  // figures, so it survives navigation and reloads.
  const group = financialGroupOf(profile?.sic);

  // A normalised cash flow, a tax-rate override and an entry EBITDA belong
  // to one company: loading another clears them. Rates and horizons stay.
  const changeCompany = () => {
    if (dcf.normalizedFcf !== null || dcf.taxRate !== null) onDcf({ ...dcf, normalizedFcf: null, taxRate: null });
    if (lbo.ebitdaOverride !== null) onLbo({ ...lbo, ebitdaOverride: null });
    // Exposure assumptions belong to one company too (and are keyed to it, so they could not be applied to another anyway).
    if (rateAssumptions && onRateAssumptions && rateAssumptions.companyKey !== null) onRateAssumptions(DEFAULT_COMPANY_RATE_ASSUMPTIONS);
  };

  // The last company chosen wins, however long an earlier lookup takes. Held
  // here and not in the ticker field, which goes away when the panel is folded.
  const newest = useRef(0);
  const [replaced, setReplaced] = useState(0);
  const replaceCompany = () => { newest.current++; setReplaced((n) => n + 1); changeCompany(); onProfile(null); };
  // Leaving drops a lookup still running: it must not land on whatever is chosen next.
  useEffect(() => () => { newest.current++; }, []);

  // The filed dates describe the filed figures: an edit to any of the three
  // drops them, so a gap the user typed is never put down to filing dates.
  const edit = (next: CompanyInput) => {
    if (profile?.balanceDates && BALANCE_FIELDS.some((f) => next[f] !== input[f])) {
      const { balanceDates: _dropped, ...rest } = profile;
      onProfile(rest);
    }
    onInput(next);
  };

  const [tab, setTab] = useState<Tab>('health');
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div className="vantage">
      <InputSidebar
        choice={{ newest, replaced }}
        input={input}
        onChange={edit}
        autoFillTicker={autoFillTicker}
        onAutoFilled={onAutoFilled}
        onReset={() => { replaceCompany(); onResetInput(); }}
        onTicker={(ticker, sic, balanceDates) => { changeCompany(); onProfile({ ticker, sic, balanceDates }); }}
        collapsed={collapsed}
        onToggle={() => setCollapsed((c) => !c)}
      />

      <div className="vantage-main">
        <header className="vantage-header">
          <div>
            <h1 className="vantage-title">Vantage</h1>
            <p className="vantage-subtitle">Company fundamentals & valuation — from the statements up</p>
          </div>
          <PresetBar
            presets={presets}
            input={input}
            onLoad={(p) => { replaceCompany(); onInput(p.input); }}
            onSave={onSavePreset}
            onDelete={onDeletePreset}
            onRename={onRenamePreset}
          />
        </header>

        {/* tab bar */}
        <div className="vantage-tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              className={`vantage-tab ${tab === t.id ? 'is-active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              <span className="vantage-tab-label">{t.label}</span>
              <span className="vantage-tab-blurb">{t.blurb}</span>
            </button>
          ))}
        </div>

        <div className="vantage-content">
          {tab === 'health' && <HealthTab input={input} group={group} ticker={profile?.ticker ?? null} balanceDates={profile?.balanceDates}
            rateExperiment={rateAssumptions && onRateAssumptions
              ? <CompanyRateExperiment input={input} ticker={profile?.ticker ?? null} group={group} assumptions={rateAssumptions} onAssumptions={onRateAssumptions} />
              : null} />}
          {tab === 'valuation' && <ValuationTab input={input} ticker={profile?.ticker ?? null} group={group} assumptions={dcf} onAssumptions={onDcf} />}
          {tab === 'lbo' && <LboTab input={input} group={group} assumptions={lbo} onAssumptions={onLbo} />}
          {tab === 'summary' && <SummaryTab input={input} group={group} assumptions={dcf} balanceDates={profile?.balanceDates} />}
        </div>
      </div>
    </div>
  );
}
