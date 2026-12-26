// ============================================================
// InputSidebar.tsx — Vantage's collapsible data-entry column.
//
// Sits just right of the module rail. Holds ALL the company's raw
// numbers, grouped by statement (Income / Balance Sheet / Cash Flow
// / Market). Editable from any tab. Collapses to a thin strip to
// give the analysis room. One shared input feeds every tab.
// ============================================================
import { useState } from 'react';
import { FIELD_HINTS, FIELD_LABELS, OPTIONAL_FIELDS, reconcile, type CompanyInput, type CompanyField } from '../lib/analysis';
import type { BalanceDates } from '../lib/financialSector';
import { TickerFill, type CompanyChoice } from './TickerFill';
import { NumericInput } from './NumericInput';
import { fieldUnitLabel } from '../lib/format';
import './InputSidebar.css';

type Props = {
  /** The newest company chosen, so a slower lookup cannot replace it. */
  choice: CompanyChoice;
  input: CompanyInput;
  onChange: (next: CompanyInput) => void;
  // Clears the saved figures and restores the sample company. Once the
  // inputs persist, a half-filled company otherwise has no way back to a
  // working demo state.
  onReset: () => void;
  collapsed: boolean;
  onToggle: () => void;
  /** Ticker handed over by the Screener; filled once, then cleared. */
  autoFillTicker?: string | null;
  onAutoFilled?: () => void;
  onTicker?: (ticker: string, sic: string | null, balanceDates: BalanceDates) => void;
};

// Field groups mirror the real financial statements, so filling this
// in feels like reading down a 10-K.
// Field groups mirror the real financial statements, so filling this
// in feels like reading down a 10-K. Labels and hints live in
// analysis.ts so the sidebar and the "missing data" notices agree.
const GROUPS: { title: string; fields: CompanyField[] }[] = [
  {
    title: 'Income Statement',
    fields: ['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'interestExpense'],
  },
  {
    title: 'Balance Sheet',
    fields: ['totalAssets', 'currentAssets', 'inventory', 'cash',
             'totalLiabilities', 'currentLiabilities', 'totalDebt', 'shareholdersEquity'],
  },
  {
    title: 'Cash Flow',
    fields: ['operatingCashFlow', 'capex', 'depreciationAmortization'],
  },
  {
    title: 'Market',
    fields: ['sharesOutstanding', 'sharePrice'],
  },
];

export function InputSidebar({ choice, input, onChange, onReset, collapsed, onToggle, autoFillTicker, onAutoFilled, onTicker }: Props) {
  const [group, setGroup] = useState(0); // which statement group is open

  // Editing is NumericInput's (CALCULATION_SPEC §8.1.1). An entry that was
  // refused, per field, is shown in place of the field's hint until it is
  // corrected or the figures are replaced. The stored value is left alone.
  const [unread, setUnread] = useState<Partial<Record<CompanyField, string>>>({});
  const setUnreadFor = (key: CompanyField, message: string | null) =>
    setUnread((u) => {
      const next = { ...u };
      if (message) next[key] = message; else delete next[key];
      return next;
    });
  // Counts the companies filled in (and resets): each one ends any edit still open.
  const [filled, setFilled] = useState(0);
  const fill = (next: CompanyInput) => { setFilled((n) => n + 1); setUnread({}); onChange(next); };

  // Which fields take part in a failed check, and the first message for
  // each. Shown inline so the user is sent to the number to fix rather
  // than left to work it out from a summary elsewhere.
  const flagged = new Map<CompanyField, { severity: 'error' | 'caution'; message: string }>();
  for (const issue of reconcile(input)) {
    // Information (negative equity) is a real condition, not a field to fix.
    if (issue.severity === 'info') continue;
    for (const f of issue.fields) {
      const existing = flagged.get(f);
      // An error outranks a caution on the same field.
      if (!existing || (existing.severity === 'caution' && issue.severity === 'error')) {
        flagged.set(f, { severity: issue.severity, message: issue.short ?? issue.message });
      }
    }
  }

  if (collapsed) {
    return (
      <div className="isb isb--collapsed">
        <button className="isb-expand" onClick={onToggle} aria-label="Expand inputs">
          <span className="isb-expand-icon">›</span>
          <span className="isb-expand-text">Inputs</span>
        </button>
      </div>
    );
  }

  return (
    <aside className="isb">
      <div className="isb-head">
        <div>
          <h2 className="isb-title">Company Data</h2>
          <p className="isb-sub">Enter figures from the filings</p>
        </div>
        <button className="isb-collapse" onClick={onToggle} aria-label="Collapse inputs">‹</button>
      </div>

      {/* Fill from a ticker. Above the groups because it replaces what is
          below it -- a control that overwrites should be seen before the
          thing it overwrites, not discovered after. Every field stays
          editable, so this is a starting point, not a lock. */}
      <TickerFill choice={choice} onFill={fill} autoFill={autoFillTicker} onAutoFilled={onAutoFilled} onTicker={onTicker} />

      {/* group tabs */}
      <div className="isb-groups">
        {GROUPS.map((g, i) => (
          <button
            key={g.title}
            className={`isb-group-tab ${group === i ? 'is-active' : ''}`}
            onClick={() => { setGroup(i); setUnread({}); }}
          >
            {g.title.split(' ')[0]}
          </button>
        ))}
      </div>

      <div className="isb-fields">
        <div className="isb-group-title">{GROUPS[group].title}</div>
        {GROUPS[group].fields.map((key) => {
          const optional = OPTIONAL_FIELDS.has(key);
          const blank = input[key] === null;
          const flag = unread[key]
            ? { severity: 'error' as const, message: unread[key] as string }
            : flagged.get(key);
          return (
            <label className="isb-field" key={key}>
              <span className="isb-label">
                {FIELD_LABELS[key]}
                {optional && <span className="isb-optional">optional</span>}
              </span>
              {/* A cleared field becomes null, NOT 0: "I haven't found this
                  yet" is not "this is genuinely zero", and every metric
                  downstream was once computed from the 0. Every sign is
                  accepted: whether a negative makes sense is reconcile()'s
                  job, which flags it beside the field. */}
              <NumericInput
                className={`isb-input tabular ${blank && !optional ? 'is-blank' : ''} ${flag ? 'is-' + flag.severity : ''}`}
                value={input[key]}
                onCommit={(v) => onChange({ ...input, [key]: v })}
                allowEmpty
                onMessage={(m) => setUnreadFor(key, m)}
                recordId={filled}
                placeholder={optional ? '\u2014' : 'required'}
                ariaDescribedBy={`hint-${key}`}
              />
              {/* The unit these figures are in. Without it a bare 331,839
                  is ambiguous. Money reads "$B", a share count "B sh",
                  and the share price "$/sh": a per-share figure is never
                  in billions. */}
              <span className="isb-unit" aria-hidden="true">{fieldUnitLabel(key)}</span>
              {/* Where to find it on a filing. Several of these are not
                  single line items, which was the slowest part of entry. */}
              {flag
                ? <span className={`isb-flag isb-flag--${flag.severity}`} id={`hint-${key}`} role="alert">{flag.message}</span>
                : <span className="isb-hint" id={`hint-${key}`}>{FIELD_HINTS[key]}</span>}
            </label>
          );
        })}
      </div>

      <div className="isb-foot">
        <button
          className="isb-reset"
          onClick={() => { setFilled((n) => n + 1); setUnread({}); onReset(); }}
          title="Discard your figures and restore the sample company"
        >
          Reset to sample
        </button>
        <p className="isb-note">
          Figures are in the unit set in Settings; the share price is per share. Values flow into every tab.
        </p>
      </div>
    </aside>
  );
}
