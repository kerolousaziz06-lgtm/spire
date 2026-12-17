// ============================================================
// OpeningEditor.tsx -- edit the opening balance sheet.
//
// The student edits a draft (opening.ts). The engine validates it
// (validateOpening) and reports any gap (openingImbalance); a gap is
// closed only by an explicit, disclosed equity adjustment that the student
// asks for, with a reason (withBalancingEquity). Applying replays every
// existing transaction on the new opening position; if one would no
// longer be accepted the change is refused, and the student can choose to
// apply it with the transactions cleared instead.
// ============================================================
import { useMemo, useState } from 'react';
import { NumericInput } from '../NumericInput';
import { fractionBetween, nonNegative, anySign, type Validator } from '../../lib/numberInput';
import { account, openingImbalance, validateOpening, withBalancingEquity, type AccountId, type OpeningPosition } from '../../lib/accounting';
import {
  BUSINESS_TEMPLATES, MORE_TYPED_ACCOUNTS, SAMPLE_BUSINESS_DOCUMENT, SIMPLE_DOCUMENT, TEMPLATE_NOTE, TYPED_ACCOUNTS, draftFromOpening, draftUsesLayers, draftUsesMoreAccounts,
  fmtCents, fmtMoney, openingFromDraft, replacesBusiness,
  type LabDocument, type OpeningDraft,
} from '../../lib/accountingLab';
import { ReplaceConfirm } from './ReplaceConfirm';

const whole = (lo: number, hi: number): Validator => (v) => (Number.isInteger(v) && v >= lo && v <= hi ? null : `A whole number from ${lo} to ${hi}.`);

type Props = {
  doc: LabDocument;
  /** Returns null when applied, or the reasons it was refused. */
  onApply: (opening: OpeningPosition, name: string, clear: boolean) => string[] | null;
  onLoadSample: (doc: LabDocument) => void;
};

export function OpeningEditor({ doc, onApply, onLoadSample }: Props) {
  const [draft, setDraft] = useState<OpeningDraft>(() => draftFromOpening(doc.name, doc.opening));
  const [messages, setMessages] = useState<string[]>([]);
  const [refused, setRefused] = useState(false);
  const [applied, setApplied] = useState(false);
  const [adjAccount, setAdjAccount] = useState<'commonStockAndApic' | 'retainedEarnings'>('retainedEarnings');
  const [adjReason, setAdjReason] = useState('');
  // Phase 5E.2: a start that would replace work waits for confirmation (D15); template assumptions open on request.
  const [confirming, setConfirming] = useState<LabDocument | null>(null);
  const [assumptionsOf, setAssumptionsOf] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(() => draftUsesMoreAccounts(draftFromOpening(doc.name, doc.opening)));

  // A new opening position from elsewhere (sample, template, scenario, undo) restarts the draft. Phase 5E.2: adjusted
  // during render, not in an effect, so the editor never shows (or applies) the previous business's draft for a frame.
  const [synced, setSynced] = useState({ opening: doc.opening, name: doc.name });
  if (synced.opening !== doc.opening || synced.name !== doc.name) {
    const next = draftFromOpening(doc.name, doc.opening);
    setSynced({ opening: doc.opening, name: doc.name });
    setDraft(next); setMessages([]); setRefused(false); setConfirming(null);
    if (draftUsesMoreAccounts(next)) setMoreOpen(true);
  }

  const startFrom = (d: LabDocument) => (replacesBusiness(doc) ? setConfirming(d) : onLoadSample(d));

  const built = useMemo(() => openingFromDraft(draft), [draft]);
  const check = useMemo(() => (built.ok ? validateOpening(built.opening) : null), [built]);
  const gap = built.ok ? openingImbalance(built.opening) : 0;
  const unbalancedOnly = !!check && check.errors.length > 0 && check.errors.every((e) => e.code === 'OPENING_UNBALANCED');

  const patch = (p: Partial<OpeningDraft>) => { setDraft((d) => ({ ...d, ...p })); setApplied(false); setRefused(false); setMessages([]); };
  const setBal = (a: AccountId, v: number | null) => patch({ balances: { ...draft.balances, [a]: v } });

  function balance() {
    if (!built.ok) return;
    const reason = adjReason.trim() || `Balancing adjustment to ${account(adjAccount).name.toLowerCase()} in the opening position`;
    const next = withBalancingEquity(built.opening, adjAccount, reason);
    patch({ adjustments: next.equityAdjustments ?? [] });
    setAdjReason('');
  }

  function apply(clear: boolean) {
    if (!built.ok || !check || check.errors.length) return;
    const r = onApply(built.opening, draft.name, clear);
    setMessages(r ?? []);
    setRefused(!!r);
    setApplied(!r);
  }

  return (
    <div className="al-details-body al-opening">
      <div className="al-opening-samples">
        <span className="al-label">Start from</span>
        <button type="button" className="al-btn al-btn--small" onClick={() => startFrom(SIMPLE_DOCUMENT)}>{SIMPLE_DOCUMENT.name}: cash funded by shares</button>
        <button type="button" className="al-btn al-btn--small" onClick={() => startFrom(SAMPLE_BUSINESS_DOCUMENT)}>{SAMPLE_BUSINESS_DOCUMENT.name}: a workshop with equipment, a loan and more</button>
        <span className="al-help">Loading a start clears the transactions. Undo brings them back.</span>
      </div>
      <div className="al-opening-templates">
        <span className="al-label">Or a business template</span>
        <p className="al-help">{TEMPLATE_NOTE}</p>
        <ul className="al-template-list">
          {BUSINESS_TEMPLATES.map((t) => (
            <li key={t.id}>
              <button type="button" className="al-btn al-btn--small" onClick={() => startFrom(t.document)}>{t.title}: {t.kind.toLowerCase()}</button>
              <button type="button" className="al-btn al-btn--small al-btn--quiet" aria-expanded={assumptionsOf === t.id} aria-controls={`al-tpl-${t.id}`}
                onClick={() => setAssumptionsOf((x) => (x === t.id ? null : t.id))}>Assumptions</button>
              {assumptionsOf === t.id && (
                <div id={`al-tpl-${t.id}`} className="al-template-notes">
                  <p className="al-help">Lends itself to: {t.invites}</p>
                  <ul>{t.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
      {confirming && (
        <ReplaceConfirm doc={doc} what={confirming.name} confirmLabel={`Start from ${confirming.name}`}
          onConfirm={() => { const d = confirming; setConfirming(null); onLoadSample(d); }} onCancel={() => setConfirming(null)} />
      )}

      <label className="al-field al-field--inline">
        <span className="al-label">Business name</span>
        <input className="al-input" type="text" maxLength={40} value={draft.name} onChange={(e) => patch({ name: e.target.value })} />
      </label>

      <h3 className="al-h3">Balances</h3>
      <div className="al-opening-grid">
        {TYPED_ACCOUNTS.filter((a) => a !== 'inventory' || !draftUsesLayers(draft)).map((a) => (
          <label key={a} className="al-field">
            <span className="al-label">{account(a).name}</span>
            <NumericInput className="al-input tabular" value={draft.balances[a] ?? null} onCommit={(v) => setBal(a, v)} allowEmpty
              validate={a === 'cash' || account(a).classification === 'equity' ? anySign : nonNegative} />
          </label>
        ))}
      </div>
      <p className="al-help">Equipment, notes payable, interest payable, prepaid expenses and dividends payable come from the records below, so their balances always have something behind them.{draftUsesLayers(draft) ? ' Inventory is the total of its cost layers, under More accounts.' : ''}</p>

      <RecordList title="Equipment" add={() => patch({ assets: [...draft.assets, { id: `Equipment ${draft.assets.length + 1}`, cost: 0, accumulatedDepreciation: 0, salvage: 0, remainingLifeMonths: 60 }] })}
        rows={draft.assets} remove={(i) => patch({ assets: draft.assets.filter((_, j) => j !== i) })}
        render={(a, i) => {
          const up = (p: Partial<typeof a>) => patch({ assets: draft.assets.map((x, j) => (j === i ? { ...x, ...p } : x)) });
          return <>
            <Txt label="Name" value={a.id} onChange={(id) => up({ id })} />
            <Num label="Cost" value={a.cost} onCommit={(cost) => up({ cost })} />
            <Num label="Accumulated depreciation" value={a.accumulatedDepreciation} onCommit={(accumulatedDepreciation) => up({ accumulatedDepreciation })} />
            <Num label="Salvage" value={a.salvage} onCommit={(salvage) => up({ salvage })} />
            <Num label="Life left (months)" value={a.remainingLifeMonths} onCommit={(remainingLifeMonths) => up({ remainingLifeMonths })} validate={whole(0, 1200)} numeric />
          </>;
        }} />
      <RecordList title="Loans" add={() => patch({ loans: [...draft.loans, { id: `Loan ${draft.loans.length + 1}`, current: 0, noncurrent: 0, annualRate: 0.06, accruedInterest: 0 }] })}
        rows={draft.loans} remove={(i) => patch({ loans: draft.loans.filter((_, j) => j !== i) })}
        render={(l, i) => {
          const up = (p: Partial<typeof l>) => patch({ loans: draft.loans.map((x, j) => (j === i ? { ...x, ...p } : x)) });
          return <>
            <Txt label="Name" value={l.id} onChange={(id) => up({ id })} />
            <Num label="Current principal" value={l.current} onCommit={(current) => up({ current })} />
            <Num label="Noncurrent principal" value={l.noncurrent} onCommit={(noncurrent) => up({ noncurrent })} />
            <Num label="Annual rate (%)" value={l.annualRate} onCommit={(annualRate) => up({ annualRate })} percent validate={fractionBetween(0, 1)} />
            <Num label="Interest owed" value={l.accruedInterest} onCommit={(accruedInterest) => up({ accruedInterest })} />
          </>;
        }} />
      <RecordList title="Prepaid expenses" add={() => patch({ prepaids: [...draft.prepaids, { id: `Prepayment ${draft.prepaids.length + 1}`, remaining: 0, remainingMonths: 12 }] })}
        rows={draft.prepaids} remove={(i) => patch({ prepaids: draft.prepaids.filter((_, j) => j !== i) })}
        render={(p, i) => {
          const up = (q: Partial<typeof p>) => patch({ prepaids: draft.prepaids.map((x, j) => (j === i ? { ...x, ...q } : x)) });
          return <>
            <Txt label="Name" value={p.id} onChange={(id) => up({ id })} />
            <Num label="Amount left" value={p.remaining} onCommit={(remaining) => up({ remaining })} />
            <Num label="Months left (1–12)" value={p.remainingMonths} onCommit={(remainingMonths) => up({ remainingMonths })} validate={whole(1, 12)} numeric />
          </>;
        }} />
      <RecordList title="Dividends declared last year, unpaid" add={() => patch({ dividends: [...draft.dividends, { id: `Dividend ${draft.dividends.length + 1}`, unpaid: 0 }] })}
        rows={draft.dividends} remove={(i) => patch({ dividends: draft.dividends.filter((_, j) => j !== i) })}
        render={(x, i) => {
          const up = (q: Partial<typeof x>) => patch({ dividends: draft.dividends.map((y, j) => (j === i ? { ...y, ...q } : y)) });
          return <>
            <Txt label="Name" value={x.id} onChange={(id) => up({ id })} />
            <Num label="Unpaid" value={x.unpaid} onCommit={(unpaid) => up({ unpaid })} />
          </>;
        }} />

      <div className="al-recordlist">
        <div className="al-recordlist-head">
          <h3 className="al-h3">More accounts</h3>
          <button type="button" className="al-btn al-btn--small" aria-expanded={moreOpen} aria-controls="al-opening-more" onClick={() => setMoreOpen((o) => !o)}>{moreOpen ? 'Hide' : 'Show'}</button>
        </div>
        {!moreOpen && <p className="al-help">Credit losses, wages owed, service paid for in advance, customer deposits, treasury stock, inventory cost layers, land and intangible assets.</p>}
        {moreOpen && (
          <div id="al-opening-more" className="al-opening-more">
            <div className="al-opening-grid">
              {MORE_TYPED_ACCOUNTS.map((a) => (
                <label key={a} className="al-field">
                  <span className="al-label">{account(a).name}</span>
                  <NumericInput className="al-input tabular" value={draft.balances[a] ?? 0} onCommit={(v) => setBal(a, v)} allowEmpty validate={nonNegative} />
                </label>
              ))}
              <Num label="Wages owed (accrued)" value={draft.accrued.wages} onCommit={(wages) => patch({ accrued: { ...draft.accrued, wages } })} />
              <Num label="Other expenses owed (accrued)" value={draft.accrued.other} onCommit={(other) => patch({ accrued: { ...draft.accrued, other } })} />
            </div>
            <p className="al-help">The allowance is an estimate of receivables that will not be collected, and cannot exceed them. Treasury stock is the company’s own shares bought back, at cost, for one class of shares.</p>
            <RecordList title="Service paid for in advance (deferred revenue)" add={() => patch({ contracts: [...draft.contracts, { id: `Advance ${draft.contracts.length + 1}`, remaining: 0, remainingMonths: 12 }] })}
              rows={draft.contracts} remove={(i) => patch({ contracts: draft.contracts.filter((_, j) => j !== i) })}
              render={(c, i) => {
                const up = (q: Partial<typeof c>) => patch({ contracts: draft.contracts.map((x, j) => (j === i ? { ...x, ...q } : x)) });
                return <>
                  <Txt label="Name" value={c.id} onChange={(id) => up({ id })} />
                  <Num label="Service still owed" value={c.remaining} onCommit={(remaining) => up({ remaining })} />
                  <Num label="Months left (1–12)" value={c.remainingMonths} onCommit={(remainingMonths) => up({ remainingMonths })} validate={whole(1, 12)} numeric />
                </>;
              }} />
            <RecordList title="Customer deposits held" add={() => patch({ deposits: [...draft.deposits, { id: `Deposit ${draft.deposits.length + 1}`, unapplied: 0 }] })}
              rows={draft.deposits} remove={(i) => patch({ deposits: draft.deposits.filter((_, j) => j !== i) })}
              render={(x, i) => {
                const up = (q: Partial<typeof x>) => patch({ deposits: draft.deposits.map((y, j) => (j === i ? { ...y, ...q } : y)) });
                return <>
                  <Txt label="Name" value={x.id} onChange={(id) => up({ id })} />
                  <Num label="Held" value={x.unapplied} onCommit={(unapplied) => up({ unapplied })} />
                </>;
              }} />
            {/* Phase 5E.3. */}
            <RecordList title="Inventory by units (cost layers)" add={() => patch({ inventoryLayers: [...(draft.inventoryLayers ?? []), { id: `Layer ${(draft.inventoryLayers ?? []).length + 1}`, units: 1, cost: 0 }] })}
              rows={draft.inventoryLayers ?? []} remove={(i) => patch({ inventoryLayers: (draft.inventoryLayers ?? []).filter((_, j) => j !== i) })}
              render={(x, i) => {
                const up = (q: Partial<typeof x>) => patch({ inventoryLayers: (draft.inventoryLayers ?? []).map((y, j) => (j === i ? { ...y, ...q } : y)) });
                return <>
                  <Txt label="Name" value={x.id} onChange={(id) => up({ id })} />
                  <Num label="Units" value={x.units} onCommit={(units) => up({ units })} validate={whole(1, 1_000_000_000)} numeric />
                  <Num label="Total cost" value={x.cost} onCommit={(cost) => up({ cost })} />
                </>;
              }} />
            {draftUsesLayers(draft) && <p className="al-help">With cost layers, inventory is tracked by units: each sale must give units, and its cost comes from the layers by the cost flow policy. List the oldest layer first.</p>}
            <RecordList title="Land" add={() => patch({ land: [...(draft.land ?? []), { id: `Land ${(draft.land ?? []).length + 1}`, cost: 0 }] })}
              rows={draft.land ?? []} remove={(i) => patch({ land: (draft.land ?? []).filter((_, j) => j !== i) })}
              render={(x, i) => {
                const up = (q: Partial<typeof x>) => patch({ land: (draft.land ?? []).map((y, j) => (j === i ? { ...y, ...q } : y)) });
                return <>
                  <Txt label="Name" value={x.id} onChange={(id) => up({ id })} />
                  <Num label="Cost" value={x.cost} onCommit={(cost) => up({ cost })} />
                </>;
              }} />
            <RecordList title="Intangible assets (purchased, limited life)" add={() => patch({ intangibles: [...(draft.intangibles ?? []), { id: `Intangible ${(draft.intangibles ?? []).length + 1}`, cost: 0, accumulatedAmortization: 0, remainingLifeMonths: 36 }] })}
              rows={draft.intangibles ?? []} remove={(i) => patch({ intangibles: (draft.intangibles ?? []).filter((_, j) => j !== i) })}
              render={(x, i) => {
                const up = (q: Partial<typeof x>) => patch({ intangibles: (draft.intangibles ?? []).map((y, j) => (j === i ? { ...y, ...q } : y)) });
                return <>
                  <Txt label="Name" value={x.id} onChange={(id) => up({ id })} />
                  <Num label="Cost" value={x.cost} onCommit={(cost) => up({ cost })} />
                  <Num label="Accumulated amortization" value={x.accumulatedAmortization} onCommit={(accumulatedAmortization) => up({ accumulatedAmortization })} />
                  <Num label="Life left (months)" value={x.remainingLifeMonths} onCommit={(remainingLifeMonths) => up({ remainingLifeMonths })} validate={whole(0, 1200)} numeric />
                </>;
              }} />
          </div>
        )}
      </div>

      {draft.adjustments.length > 0 && (
        <>
          <h3 className="al-h3">Opening equity adjustments (disclosed)</h3>
          <ul className="al-adjustments">
            {draft.adjustments.map((a) => (
              <li key={a.id}>
                {account(a.account).name} {fmtCents(a.amount, { signed: true })}: {a.reason}
                <button type="button" className="al-icon-btn" onClick={() => patch({ adjustments: draft.adjustments.filter((x) => x.id !== a.id) })} aria-label={`Remove adjustment ${a.id}`}>×</button>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="al-opening-status" aria-live="polite">
        {!built.ok && <ul className="al-errors-list">{built.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
        {check && check.errors.length === 0 && <p className="al-tie is-ok"><span aria-hidden="true">✓</span> The opening position balances.</p>}
        {check && check.errors.length > 0 && !unbalancedOnly && <ul className="al-errors-list">{check.errors.map((e, i) => <li key={i}>{e.message}</li>)}</ul>}
        {unbalancedOnly && (
          <div className="al-gap">
            <p>Assets − (liabilities + equity) = <strong className="tabular">{fmtMoney(gap)}</strong>. The opening position must balance.</p>
            <p className="al-help">Change a figure, or close the gap with an explicit adjustment. The adjustment is disclosed in the retained earnings statement; it is not income and moves no cash.</p>
            <div className="al-gap-form">
              <label className="al-field"><span className="al-label">Adjust</span>
                <select value={adjAccount} onChange={(e) => setAdjAccount(e.target.value as typeof adjAccount)}>
                  <option value="retainedEarnings">Retained earnings</option>
                  <option value="commonStockAndApic">Paid-in capital</option>
                </select>
              </label>
              <label className="al-field"><span className="al-label">Reason</span>
                <input className="al-input" type="text" maxLength={120} value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="e.g. Earnings from earlier years" />
              </label>
              <button type="button" className="al-btn al-btn--small" onClick={balance}>Add the adjustment</button>
            </div>
          </div>
        )}
      </div>

      {messages.length > 0 && (
        <div className="al-errors" role="alert">
          <strong>Not applied</strong>
          <ul>{messages.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </div>
      )}
      {applied && <p className="al-ok" role="status">Opening position applied.</p>}
      <div className="al-form-actions">
        <button type="button" className="al-btn al-btn--primary" onClick={() => apply(false)} disabled={!check || check.errors.length > 0}>Apply opening position</button>
        {refused && <button type="button" className="al-btn" onClick={() => apply(true)}>Apply and clear the transactions</button>}
        <button type="button" className="al-btn" onClick={() => { setDraft(draftFromOpening(doc.name, doc.opening)); setMessages([]); setRefused(false); }}>Discard edits</button>
      </div>
    </div>
  );
}

function RecordList<T>({ title, rows, add, remove, render }: { title: string; rows: T[]; add: () => void; remove: (i: number) => void; render: (r: T, i: number) => React.ReactNode }) {
  return (
    <div className="al-recordlist">
      <div className="al-recordlist-head"><h3 className="al-h3">{title}</h3><button type="button" className="al-btn al-btn--small" onClick={add}>Add</button></div>
      {rows.length === 0 && <p className="al-empty">None.</p>}
      {rows.map((r, i) => (
        <div key={i} className="al-recordrow">
          {render(r, i)}
          <button type="button" className="al-icon-btn" onClick={() => remove(i)} aria-label={`Remove ${title.toLowerCase()} ${i + 1}`}>×</button>
        </div>
      ))}
    </div>
  );
}

function Txt({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <label className="al-field"><span className="al-label">{label}</span><input className="al-input" type="text" maxLength={40} value={value} onChange={(e) => onChange(e.target.value)} /></label>;
}

function Num({ label, value, onCommit, validate = nonNegative, percent, numeric }: { label: string; value: number | null; onCommit: (v: number | null) => void; validate?: Validator; percent?: boolean; numeric?: boolean }) {
  return (
    <label className="al-field">
      <span className="al-label">{label}</span>
      <NumericInput className="al-input tabular" value={value} onCommit={onCommit} allowEmpty validate={validate} percent={percent} inputMode={numeric ? 'numeric' : 'decimal'} />
    </label>
  );
}
