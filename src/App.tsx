// ============================================================
// App.tsx — the root. Opens on the immersive Landing page;
// entering a module shows the Sidebar + that module. The 'v2'
// body class switches on the theme layer.
//
// App also OWNS the user's data: the MonteVue portfolio and the
// Vantage company figures. That placement is deliberate and is half
// the fix for losing work. Modules unmount when you navigate away,
// so state held inside StressTest or Vantage dies with them and the
// user comes back to defaults. Held here, above the mount/unmount
// boundary, it survives navigation. usePersistedState then carries it
// across reloads too.
// ============================================================
import { useState, useEffect, useMemo, useRef } from 'react';
import { Sidebar } from './components/Sidebar';
import { StressTest } from './modules/StressTest';
import { Vantage } from './modules/Vantage';
import { Landing } from './modules/Landing';
import { Settings } from './modules/Settings';
import { Mna, DEFAULT_MNA, DEFAULT_MNA_UNITS, type MnaState } from './modules/Mna';
import { convertCompanyInput, convertMnaState, convertUnits } from './lib/units';
import { DEFAULT_DCF_ASSUMPTIONS, reviveDcfAssumptions, type DcfAssumptions } from './lib/dcf';
import { DEFAULT_SIM_STATE, reviveSimState, type SimState } from './lib/montecarlo';
import { DEFAULT_LBO_ASSUMPTIONS, reviveLboAssumptions, type LboAssumptions } from './lib/lbo';
import { Ledger } from './modules/Ledger';
import { Screener } from './modules/Screener';
import { AccountingLab } from './modules/AccountingLab';
import { Economics } from './modules/Economics';
import { DEFAULT_ECON_PREFS, DEFAULT_ECON_SCENARIO_PREFS, reviveEconPrefs, reviveEconScenarioPrefs, type EconPrefs, type EconScenarioPrefs } from './lib/economics';
import {
  DEFAULT_LAB_DOCUMENT, loadLabDocument, loadLabScenarios, saveLabDocument, saveLabScenarios,
  DEFAULT_EXPERIMENT_PREFS, reviveExperimentPrefs, type ExperimentPrefs,
  type LabDocument, type LabScenario, type LabSession, type LoadedDocument, type LoadedScenarios, type SaveResult,
} from './lib/accountingLab';
import { SAMPLE_BUDGET, reviveBudget, type BudgetData } from './lib/budget';
import { DEFAULT_PLAN, linksFor, revivePlan, type PlanLinks, type RetirementPlan } from './lib/retirement';
import { usePersistedState } from './lib/hooks';
import { reviveProfile, type CompanyProfile } from './lib/financialSector';
import {
  STORAGE_KEYS,
  browserStorage,
  clearAllPersisted,
  reviveHoldings,
  reviveNumericRecord,
} from './lib/persist';
import { DEFAULT_SETTINGS, resetAssumptions, reviveSettings, type Settings as SettingsType } from './lib/settings';
import { setDisplaySettings } from './lib/format';
import { ASSET_BY_ID, type Holding } from './lib/assets';
import { SAMPLE_INPUT, SAMPLE_UNITS, type CompanyInput } from './lib/analysis';
import {
  savePreset, deletePreset, renamePreset, makePresetsReviver,
  type CompanyPreset,
} from './lib/presets';
import './App.css';

// The portfolio the app starts with, and returns to on reset.
const INITIAL_HOLDINGS: Holding[] = [
  { assetId: 'us_stocks', dollars: 50000 },
  { assetId: 'nasdaq',    dollars: 20000 },
  { assetId: 'bonds',     dollars: 20000 },
  { assetId: 'cash',      dollars: 10000 },
];

export default function App() {
  const [activeModule, setActiveModule] = useState<string | null>(null);

  // A ticker handed from the Screener to Vantage. Deliberately NOT
  // persisted: it is a one-shot instruction, and a stored one would
  // re-fill the sidebar on every reload, overwriting whatever the user
  // had typed since.
  const [pendingTicker, setPendingTicker] = useState<string | null>(null);

  const [holdings, setHoldings, resetHoldings] = usePersistedState<Holding[]>(
    STORAGE_KEYS.portfolio,
    INITIAL_HOLDINGS,
    (raw) => reviveHoldings<Holding>(raw, (id) => id in ASSET_BY_ID)
  );

  const [settings, setSettings, resetSettings] = usePersistedState<SettingsType>(
    STORAGE_KEYS.settings,
    DEFAULT_SETTINGS,
    reviveSettings
  );

  // The Stress Test's sample (seed), horizon and path count, kept here so
  // leaving the module does not resample or reset them.
  const [sim, setSim] = usePersistedState<SimState>(
    STORAGE_KEYS.sim, DEFAULT_SIM_STATE, (raw) => reviveSimState(raw));

  // Company figures are stored in the display unit. The sample company and
  // the default deal are written in billions, so they are converted into
  // whatever unit is active before they are shown or restored.
  const units = settings.display.units;
  const sampleCompany = () => convertCompanyInput(SAMPLE_INPUT, SAMPLE_UNITS, units);
  const defaultDeal = () => convertMnaState(DEFAULT_MNA, DEFAULT_MNA_UNITS, units);

  const [company, setCompany] = usePersistedState<CompanyInput>(
    STORAGE_KEYS.company,
    sampleCompany(),
    reviveNumericRecord
  );

  // The company the figures came from (ticker and SIC), so bank and insurer
  // rules still apply after navigating away or reloading.
  const [profile, setProfile] = usePersistedState<CompanyProfile | null>(
    STORAGE_KEYS.profile, null, (raw) => reviveProfile(raw));

  // The DCF assumptions: one set, read by both the Valuation and Summary
  // tabs, so the two can never disagree. A normalised starting cash flow
  // is a statement-scale figure and converts with the unit like the rest.
  const [dcf, setDcf] = usePersistedState<DcfAssumptions>(
    STORAGE_KEYS.dcf, DEFAULT_DCF_ASSUMPTIONS, (raw) => reviveDcfAssumptions(raw));
  // The LBO assumptions, kept the same way so they survive navigation. A
  // user's entry EBITDA is statement-scale and converts with the unit.
  const [lbo, setLbo] = usePersistedState<LboAssumptions>(
    STORAGE_KEYS.lbo, DEFAULT_LBO_ASSUMPTIONS, (raw) => reviveLboAssumptions(raw));

  // Saved companies. Each stored input is run through the SAME numeric
  // reviver the live figures use, so a corrupt preset is dropped rather
  // than loaded into the engines.
  const [presets, setPresets, resetPresets] = usePersistedState<CompanyPreset[]>(
    STORAGE_KEYS.presets,
    [],
    makePresetsReviver(reviveNumericRecord, SAMPLE_INPUT)
  );

  // The deal. Revived shallowly: every field is a plain number, so the
  // shape check is "are the three blocks present with finite numbers".
  const [mna, setMna] = usePersistedState<MnaState>(
    STORAGE_KEYS.mna,
    defaultDeal(),
    (raw, fallback) => {
      if (!raw || typeof raw !== 'object') return null;
      const r = raw as MnaState;
      const okSide = (s: unknown) => {
        if (!s || typeof s !== 'object') return false;
        const c = (s as MnaState['acquirer']).company;
        return !!c && ['netIncome', 'sharesOutstanding', 'sharePrice']
          .every((k) => Number.isFinite((c as Record<string, number>)[k]));
      };
      if (!okSide(r.acquirer) || !okSide(r.target) || !r.deal) return null;
      const d = r.deal;
      const numeric = ['offerPricePerShare', 'pctStock', 'pctCash', 'pctDebt',
        'debtRate', 'cashRate', 'taxRate', 'synergies'] as const;
      if (!numeric.every((k) => Number.isFinite(d[k]))) return null;
      return { ...fallback, ...r };
    }
  );

  // One month of category totals. Lives here, not in Ledger, so it
  // survives navigating to another module and back.
  const [budget, setBudget, resetBudget] = usePersistedState<BudgetData>(
    STORAGE_KEYS.budget,
    SAMPLE_BUDGET,
    reviveBudget
  );

  // The retirement plan, shared by the Ledger's Goals tab and the Stress
  // Test card. Blank amounts are linked to the figures below; cash on hand
  // (the emergency fund) is deliberately not one of them.
  const [plan, setPlan] = usePersistedState<RetirementPlan>(STORAGE_KEYS.retirement, DEFAULT_PLAN, (raw) => revivePlan(raw));
  // Keyed on the months, not the whole budget: editing cash on hand must
  // not even re-run the projection.
  // The Accounting Lab: the working document (opening position, settings,
  // accepted transactions) and saved scenarios, persisted; undo and redo
  // history in memory. Each stored value is rebuilt from known fields and
  // replayed through the engine before use (accountingLab/document.ts), and
  // read and written only through accountingLab/storage.ts: schema 2 keys,
  // the permanent schema 1 reader and migration, backups, and saves that
  // never overwrite unreadable work. If nothing can be restored, the Lab
  // starts from the simple company and says so.
  const labStore = browserStorage();
  const labLoad = useRef<{ doc: LoadedDocument; scenarios: LoadedScenarios } | null>(null);
  if (labLoad.current === null) labLoad.current = { doc: loadLabDocument(labStore, DEFAULT_LAB_DOCUMENT), scenarios: loadLabScenarios(labStore) };
  const labCanSave = useRef({ doc: labLoad.current.doc.canSave, scenarios: labLoad.current.scenarios.canSave });
  const labDropped = useRef(labLoad.current.scenarios.dropped);
  const [labDoc, setLabDocState] = useState<LabDocument>(labLoad.current.doc.doc);
  const [labScenarios, setLabScenariosState] = useState<LabScenario[]>(labLoad.current.scenarios.scenarios);
  const [labHistory, setLabHistory] = useState<{ past: LabDocument[]; future: LabDocument[] }>({ past: [], future: [] });
  const [labNotices, setLabNotices] = useState<string[]>(() => [...labLoad.current!.doc.notices, ...labLoad.current!.scenarios.notices]);
  // A failed or paused save never changes what is on screen or what was stored before; it is reported once.
  const noteLabSave = (r: SaveResult) => { if (!r.ok) setLabNotices((n) => (n.includes(r.message) ? n : [...n, r.message])); };
  const setLabDoc = (d: LabDocument) => { setLabDocState(d); noteLabSave(saveLabDocument(labStore, d, labCanSave.current.doc)); };
  const setLabScenarios = (l: LabScenario[]) => { setLabScenariosState(l); noteLabSave(saveLabScenarios(labStore, l, labCanSave.current.scenarios)); };
  const labSession: LabSession = { doc: labDoc, past: labHistory.past, future: labHistory.future };
  const setLabSession = (s: LabSession) => { setLabDoc(s.doc); setLabHistory({ past: s.past, future: s.future }); };
  // Phase 5E.4A: the experiment workspace's choices (experiment, values, baselines, compared scenario). Not the
  // business: previews never write here or to the document, and a malformed stored value falls back to the defaults.
  const [labExperiments, setLabExperiments, resetLabExperiments] = usePersistedState<ExperimentPrefs>(STORAGE_KEYS.accountingExperiments, DEFAULT_EXPERIMENT_PREFS, (raw) => reviveExperimentPrefs(raw));

  // Phase 6A: the Economics Playground's choices. Independent of every other module (no cross-module link until 6B).
  const [econ, setEcon, resetEcon] = usePersistedState<EconPrefs>(STORAGE_KEYS.economics, DEFAULT_ECON_PREFS, (raw) => reviveEconPrefs(raw));

  // Phase 6B: the rate scenarios' own assumptions (Vantage, stamped with the company; M&A). They never write the
  // company figures, the deal or any other module's assumptions.
  const [econScenarios, setEconScenarios, resetEconScenarios] = usePersistedState<EconScenarioPrefs>(
    STORAGE_KEYS.econScenarios, DEFAULT_ECON_SCENARIO_PREFS, (raw) => reviveEconScenarioPrefs(raw));

  const planLinks: PlanLinks = useMemo(() => linksFor(holdings, { months: budget.months, cashOnHand: null }),
    [budget.months, holdings]);


  // Changing the unit converts every stored statement-scale figure: the
  // live company, each saved company and the deal (net income, shares,
  // synergies; never a per-share price). Before Phase 3C the unit was a
  // label only, so switching billions to millions made every company
  // 1,000 times smaller without a word.
  function applySettings(next: SettingsType) {
    const from = settings.display.units;
    const to = next.display.units;
    if (from !== to) {
      setCompany(convertCompanyInput(company, from, to));
      setPresets(presets.map((p) => ({ ...p, input: convertCompanyInput(p.input, from, to) })));
      setMna(convertMnaState(mna, from, to));
      if (dcf.normalizedFcf !== null) setDcf({ ...dcf, normalizedFcf: convertUnits(dcf.normalizedFcf, from, to) });
      if (lbo.ebitdaOverride !== null) setLbo({ ...lbo, ebitdaOverride: convertUnits(lbo.ebitdaOverride, from, to) });
      // A hypothetical debt balance is statement-scale, like the company figures it stands in for.
      const hd = econScenarios.vantage.hypotheticalDebt;
      if (hd !== null) setEconScenarios({ ...econScenarios, vantage: { ...econScenarios.vantage, hypotheticalDebt: convertUnits(hd, from, to) } });
    }
    setSettings(next);
  }

  useEffect(() => {
    document.body.classList.add('v2');
    return () => document.body.classList.remove('v2');
  }, []);

  // Display settings are presentation-only, so format.ts holds them in a
  // module-level slot rather than being threaded through every call site.
  // Engine assumptions are threaded, because those CAN change a result.
  useEffect(() => { setDisplaySettings(settings.display); }, [settings.display]);

  useEffect(() => {
    document.body.classList.toggle('reduce-motion', settings.display.reduceMotion);
  }, [settings.display.reduceMotion]);

  // Clearing everything has to reset the in-memory state too, or the app
  // would keep showing data it has just deleted and write it back on the
  // next edit.
  function clearAllData() {
    resetHoldings();
    resetSettings();
    resetPresets();
    resetBudget();
    // Back to the defaults, which are in billions like the default unit.
    setCompany(SAMPLE_INPUT);
    setProfile(null);
    setDcf(DEFAULT_DCF_ASSUMPTIONS);
    setLbo(DEFAULT_LBO_ASSUMPTIONS);
    setSim(DEFAULT_SIM_STATE);
    setPlan(DEFAULT_PLAN);
    setMna(DEFAULT_MNA);
    setLabDoc(DEFAULT_LAB_DOCUMENT);
    setLabScenarios([]);
    setLabHistory({ past: [], future: [] });
    resetLabExperiments();
    resetEcon();
    resetEconScenarios();
    // Last, so the two writes above do not survive in storage.
    clearAllPersisted();
    labCanSave.current = { doc: true, scenarios: true };
  }

  function renderModule() {
    switch (activeModule) {
      case 'vantage':
        return (
          <Vantage
            input={company}
            onInput={setCompany}
            onResetInput={() => setCompany(sampleCompany())}
            profile={profile}
            onProfile={setProfile}
            dcf={dcf}
            onDcf={setDcf}
            lbo={lbo}
            onLbo={setLbo}
            presets={presets}
            onSavePreset={(name) => setPresets(savePreset(presets, name, company))}
            onDeletePreset={(id) => setPresets(deletePreset(presets, id))}
            onRenamePreset={(id, name) => setPresets(renamePreset(presets, id, name))}
            autoFillTicker={pendingTicker}
            onAutoFilled={() => setPendingTicker(null)}
            rateAssumptions={econScenarios.vantage}
            onRateAssumptions={(v) => setEconScenarios({ ...econScenarios, vantage: v })}
          />
        );
      case 'screener':
        return (
          <Screener
            // Clicking a ticker in the table hands it to Vantage. The
            // screener answers "which companies", Vantage answers "is this
            // one any good" -- the handoff is the point of having both.
            onOpenCompany={(t) => { setPendingTicker(t); setActiveModule('vantage'); }}
          />
        );
      case 'mna':
        return (
          <Mna
            state={mna}
            onState={setMna}
            onReset={() => setMna(defaultDeal())}
            presets={presets}
            currentCompany={company}
            rateAssumptions={econScenarios.mna}
            onRateAssumptions={(m) => setEconScenarios({ ...econScenarios, mna: m })}
          />
        );
      case 'ledger':
        return (
          <Ledger
            data={budget}
            onChange={setBudget}
            onReset={resetBudget}
            holdings={holdings}
            assumptions={settings.assumptions}
            plan={plan}
            onPlan={setPlan}
            planLinks={planLinks}
            sample={{ seed: sim.seed, numPaths: sim.numPaths ?? settings.assumptions.defaultNumPaths }}
          />
        );
      case 'accounting':
        return (
          <AccountingLab
            session={labSession}
            onSession={setLabSession}
            scenarios={labScenarios}
            onScenarios={setLabScenarios}
            droppedScenarios={labDropped.current}
            notices={labNotices}
            onDismissNotices={() => setLabNotices([])}
            experimentPrefs={labExperiments}
            onExperimentPrefs={setLabExperiments}
          />
        );

      case 'economics':
        return <Economics prefs={econ} onPrefs={setEcon} />;

      case 'settings':
        return (
          <Settings
            settings={settings}
            onSettings={applySettings}
            onResetSettings={() => applySettings(resetAssumptions(settings))}
            onClearAllData={clearAllData}
          />
        );
      case 'stress':
      default:
        return (
          <StressTest
            holdings={holdings}
            onHoldings={setHoldings}
            onResetHoldings={resetHoldings}
            assumptions={settings.assumptions}
            onAssumptions={(a) => setSettings({ ...settings, assumptions: a })}
            sim={sim}
            onSim={setSim}
            plan={plan}
            onPlan={setPlan}
            planLinks={planLinks}
          />
        );
    }
  }

  if (activeModule === null) {
    return <Landing onEnter={(m) => setActiveModule(m)} />;
  }

  return (
    <div className="app-shell">
      <Sidebar
        active={activeModule}
        onSelect={(id) => setActiveModule(id)}
        onHome={() => setActiveModule(null)}
      />
      <main className="app-content">{renderModule()}</main>
    </div>
  );
}
