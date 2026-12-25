// ============================================================
// TransactionForm.tsx -- choose a transaction, fill in its inputs, record it.
//
// The form never decides whether a transaction is allowed. It converts
// what was typed (forms.ts) and hands the transaction to the Lab, which
// posts it through the engine; a refusal comes back as messages and is
// shown here, and the accepted business state is untouched.
// ============================================================
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { NumericInput } from '../NumericInput';
import { fractionBetween, nonNegative, type Validator } from '../../lib/numberInput';
import { cashFlowLine, MAX_UNITS, type Report, type Transaction, type TransactionKind } from '../../lib/accounting';
import {
  KIND_GROUPS, KIND_SPECS, MANUAL_ACCOUNTS, RECORD_NOUN, INTEREST_BASIS_NOTE,
  availability, blankManualLines, cashFlowOptions, fmtCents, formContext, fromTransaction, isShown, kindSpec,
  manualFromTransaction, manualToTransaction, manualTotals, recordChoices, recordCount, suggestionsFor, toTransaction,
  type FieldSpec, type FormValues, type LabDocument, type ManualLine, type RecordType,
} from '../../lib/accountingLab';

const wholeBetween = (lo: number, hi: number): Validator => (v) =>
  Number.isInteger(v) && v >= lo && v <= hi ? null : `A whole number from ${lo} to ${hi}.`;

const NO_RECORD_HINT: Record<RecordType, string> = {
  asset: 'Buy equipment first, or start from the sample business.',
  loan: 'Borrow first (or buy equipment with a loan), or start from the sample business.',
  prepaid: 'Pay an expense in advance first, or start from the sample business.',
  dividend: 'Declare a dividend to be paid later first, or start from the sample business.',
  contract: 'Receive a payment for future service first, or start from the Tidepool Software template.',
  deposit: 'Receive a customer deposit first.',
  sale: 'Sell goods with units first (buy inventory with units to track it in cost layers), or start from the Lantern Books template.',
  longLived: 'Buy equipment or an intangible asset first, or start from the sample business.',
  intangible: 'Buy an intangible asset first.',
};

type Props = {
  doc: LabDocument;
  /** The position the transaction would be posted on: the latest, or the one before the transaction being edited. */
  report: Report;
  editing: { index: number; tx: Transaction } | null;
  nextId: string;
  /** Returns null when accepted, or the reasons it was refused. */
  onSubmit: (tx: Transaction) => string[] | null;
  onCancelEdit: () => void;
  advanced: boolean;
  onAdvanced: (on: boolean) => void;
  /** An experiment's suggestion: fills the form; it records nothing. `n` changes on each request. */
  prefill?: { kind: TransactionKind; values: FormValues; n: number } | null;
};

export function TransactionForm({ doc, report, editing, nextId, onSubmit, onCancelEdit, advanced, onAdvanced, prefill }: Props) {
  const uid = useId();
  const [kind, setKind] = useState<TransactionKind>('issueEquity');
  const [values, setValues] = useState<FormValues>(kindSpec('issueEquity').defaults);
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState<ManualLine[]>(blankManualLines());
  const [messages, setMessages] = useState<string[]>([]);
  const spec = kindSpec(kind);

  // Opening a transaction for editing loads its kind and values.
  useEffect(() => {
    if (!editing) return;
    setKind(editing.tx.kind);
    if (editing.tx.kind === 'journal') {
      const m = manualFromTransaction(editing.tx);
      setMemo(m.memo);
      setLines(m.lines);
      onAdvanced(true);
    } else setValues(fromTransaction(editing.tx));
    setMessages([]);
  }, [editing?.index, editing?.tx.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!prefill) return;
    setKind(prefill.kind);
    setValues(prefill.values);
    setMessages([]);
  }, [prefill?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  function chooseKind(k: TransactionKind) {
    setKind(k);
    setMessages([]);
    const s = kindSpec(k);
    let v: FormValues = { ...s.defaults };
    // A linked transaction starts on the first record it can act on, with
    // that record's figures suggested.
    const rf = s.fields.find((f) => f.kind === 'record');
    if (rf) {
      const first = recordChoices(rf.record as RecordType, report, doc)[0];
      if (first) v = { ...v, [rf.key]: first.id, ...suggestionsFor(k, { ...v, [rf.key]: first.id }, report) };
    }
    setValues(v);
  }

  function set(key: string, value: FormValues[string], resuggest = false) {
    const next = { ...values, [key]: value };
    setValues(resuggest ? { ...next, ...suggestionsFor(kind, next, report) } : next);
  }

  // Units returned and the portion repaid suggest other figures as they change. When a number goes back to what it was
  // when its edit began (refused, or Escape), the whole form does, so a figure typed beside it is not lost to a preview.
  const editStart = useRef<FormValues | null>(null);
  function setNumber(key: string, value: FormValues[string], resuggest: boolean) {
    const start = editStart.current;
    if (resuggest && start && (start[key] ?? null) === value) setValues(start);
    else set(key, value, resuggest);
  }

  const recordField = spec.fields.find((f) => f.kind === 'record');
  const choices = useMemo(() => (recordField ? recordChoices(recordField.record as RecordType, report, doc) : []), [recordField, report, doc]);
  const missingRecord = !!recordField && choices.length === 0;
  // Phase 5E.2: a record can exist and still not be choosable (equipment disposed of, a deposit used up).
  const hadRecord = !!recordField && recordCount(recordField.record as RecordType, report) > 0;
  const hint = availability(kind, report);
  // Phase 5E.3: which fields apply depends on the business (units or stated cost, the cost flow, the asset's method).
  const ctx = useMemo(() => formContext(report, doc.settings.inventoryCostFlow), [report, doc.settings.inventoryCostFlow]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const id = editing ? editing.tx.id : nextId;
    const converted = kind === 'journal' ? manualToTransaction(id, memo, lines) : toTransaction(kind, values, id, ctx);
    if (!converted.ok) { setMessages(converted.errors.map((x) => x.message)); return; }
    // On acceptance the kind and typed amounts stay, so a similar
    // transaction is one click away; suggested figures refresh below.
    setMessages(onSubmit(converted.tx) ?? []);
  }

  // A new position (a transaction recorded, undone, or loaded) refreshes
  // the record choice and the figures suggested from it. Not while editing:
  // the form then holds the transaction being edited.
  useEffect(() => {
    if (editing) return;
    setValues((v) => {
      let next = v;
      if (recordField) {
        const ch = recordChoices(recordField.record as RecordType, report, doc);
        if (!ch.some((c) => c.id === v[recordField.key])) next = { ...next, [recordField.key]: ch[0]?.id ?? null };
      }
      return { ...next, ...suggestionsFor(kind, next, report) };
    });
  }, [report]); // eslint-disable-line react-hooks/exhaustive-deps

  const visibleKinds = KIND_SPECS.filter((k) => advanced || !k.advanced);
  const totals = kind === 'journal' ? manualTotals(lines) : null;

  return (
    <form className="al-card al-form" onSubmit={submit} aria-labelledby={`${uid}-title`}>
      <div className="al-form-head">
        <div>
          <h2 id={`${uid}-title`} className="al-h2">{editing ? `Edit #${editing.index + 1}` : 'New transaction'}</h2>
        </div>
        <label className="al-toggle">
          <input type="checkbox" checked={advanced} onChange={(e) => { onAdvanced(e.target.checked); if (!e.target.checked && kind === 'journal') chooseKind('issueEquity'); }} disabled={!!editing && editing.tx.kind === 'journal'} />
          Advanced
        </label>
      </div>

      <div className="al-area" role="group" aria-label="Area of the business">
        <div className="al-chips">
          {KIND_GROUPS.filter((g) => visibleKinds.some((k) => k.group === g)).map((g) => {
            const ks = visibleKinds.filter((k) => k.group === g);
            return (
              <button key={g} type="button" className={`al-chip${spec.group === g ? ' is-active' : ''}`} aria-pressed={spec.group === g}
                data-kinds={ks.map((k) => k.kind).join(' ')} disabled={!!editing} onClick={() => { if (spec.group !== g) chooseKind(ks[0].kind); }}>
                {g}
              </button>
            );
          })}
        </div>
      </div>

      <label className="al-field">
        <span className="al-label">What happens ({spec.group.toLowerCase()})</span>
        <select value={kind} onChange={(e) => chooseKind(e.target.value as TransactionKind)} disabled={!!editing}>
          {visibleKinds.filter((k) => k.group === spec.group).map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
        </select>
      </label>
      <p className="al-summary">{spec.summary}</p>

      {kind === 'journal'
        ? <ManualEntry memo={memo} onMemo={setMemo} lines={lines} onLines={setLines} totals={totals!} />
        : spec.fields.filter((f) => isShown(f, values, ctx) && (f.onlyWith !== 'allowance' || report.balances.allowanceForCreditLosses > 0 || values[f.key] != null)).map((f) => (
          <Field key={f.key} f={f} uid={uid} value={values[f.key]} onEditStart={() => { editStart.current = values; }} onNumber={(v) => setNumber(f.key, v, kind === 'returnSale' && f.key === 'units')}
            onChange={(v) => set(f.key, v, f.kind === 'record' || (kind === 'repayDebt' && f.key === 'portion'))}
            choices={f.kind === 'record' ? choices : []} />
        ))}

      {kind === 'accrueInterest' && <p className="al-note">Interest = principal × annual rate × months ÷ 12, rounded once to the cent. {INTEREST_BASIS_NOTE.split('. ').slice(1).join('. ')}</p>}
      {missingRecord && recordField && <p className="al-note al-note--warn">{hadRecord ? `No ${RECORD_NOUN[recordField.record as RecordType]} is left to choose.` : `There is no ${RECORD_NOUN[recordField.record as RecordType]} yet.`} {NO_RECORD_HINT[recordField.record as RecordType]}</p>}
      {hint && <p className="al-avail">{hint}</p>}

      {messages.length > 0 && (
        <div className="al-errors" role="alert">
          <strong>{editing ? 'Not changed' : 'Not recorded'}</strong>
          <ul>{messages.map((m, i) => <li key={i}>{m}</li>)}</ul>
          <p className="al-errors-foot">Nothing in the business has changed.</p>
        </div>
      )}

      <div className="al-form-actions">
        <button type="submit" className="al-btn al-btn--primary" disabled={missingRecord}>{editing ? 'Save changes' : 'Record transaction'}</button>
        {editing && <button type="button" className="al-btn" onClick={() => { setMessages([]); onCancelEdit(); }}>Cancel</button>}
      </div>
    </form>
  );
}

function Field({ f, uid, value, onChange, onNumber, onEditStart, choices }: {
  f: FieldSpec; uid: string; value: FormValues[string]; onChange: (v: FormValues[string]) => void; onNumber: (v: number | null) => void; onEditStart: () => void; choices: { id: string; label: string; detail: string }[];
}) {
  const helpId = f.help ? `${uid}-${f.key}-help` : undefined;
  const help = f.help ? <span id={helpId} className="al-help">{f.help}</span> : null;
  if (f.kind === 'choice') {
    return (
      <fieldset className="al-field al-choice">
        <legend className="al-label">{f.label}</legend>
        {f.options!.map((o) => (
          <label key={o.value} className="al-radio">
            <input type="radio" name={`${uid}-${f.key}`} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} aria-describedby={helpId} />
            {o.label}
          </label>
        ))}
        {help}
      </fieldset>
    );
  }
  if (f.kind === 'record') {
    const chosen = choices.find((c) => c.id === value);
    return (
      <label className="al-field">
        <span className="al-label">{f.label}</span>
        <select value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} disabled={choices.length === 0}>
          {choices.length === 0 && <option value="">None yet</option>}
          {!chosen && choices.length > 0 && <option value="">Choose…</option>}
          {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        {chosen && <span className="al-help">{chosen.detail}</span>}
      </label>
    );
  }
  const numeric = f.kind === 'months' || f.kind === 'years' || f.kind === 'units';
  return (
    <label className="al-field">
      <span className="al-label">{f.label}{f.kind === 'rate' ? ' (%)' : ''}</span>
      <NumericInput
        className="al-input tabular"
        value={typeof value === 'number' ? value : null}
        onCommit={onNumber}
        onEditStart={onEditStart}
        allowEmpty
        percent={f.kind === 'rate'}
        validate={f.kind === 'money' ? nonNegative : f.kind === 'rate' ? fractionBetween(0, 1) : wholeBetween(f.min ?? 0, f.max ?? (f.kind === 'units' ? MAX_UNITS : 12))}
        inputMode={numeric ? 'numeric' : 'decimal'}
        ariaDescribedBy={helpId}
      />
      {help}
    </label>
  );
}

function ManualEntry({ memo, onMemo, lines, onLines, totals }: {
  memo: string; onMemo: (m: string) => void; lines: ManualLine[]; onLines: (l: ManualLine[]) => void; totals: { debits: number; credits: number };
}) {
  const upd = (i: number, patch: Partial<ManualLine>) => onLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="al-manual">
      <p className="al-note">Advanced. You write the debits and credits. Only accounts without detailed records can be used, every cash line must name a cash flow running the right way, and the entry must include the account that explains the cash. The same checks as every other transaction then apply.</p>
      <label className="al-field">
        <span className="al-label">Description</span>
        <input className="al-input" type="text" maxLength={120} value={memo} onChange={(e) => onMemo(e.target.value)} placeholder="e.g. Write down damaged inventory" />
      </label>
      <table className="al-manual-lines">
        <thead><tr><th scope="col">Account</th><th scope="col">Side</th><th scope="col">Amount</th><th scope="col"><span className="al-sr">Remove</span></th></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td>
                <select aria-label={`Line ${i + 1} account`} value={l.account} onChange={(e) => upd(i, { account: e.target.value as ManualLine['account'], cashFlow: '' })}>
                  <option value="">Choose…</option>
                  {MANUAL_ACCOUNTS.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                {l.account === 'cash' && (
                  <select aria-label={`Line ${i + 1} cash flow`} value={l.cashFlow} onChange={(e) => upd(i, { cashFlow: e.target.value as ManualLine['cashFlow'] })}>
                    <option value="">Which cash flow?</option>
                    {cashFlowOptions(l.side).map((c) => <option key={c.id} value={c.id}>{cashFlowLine(c.id).label}</option>)}
                  </select>
                )}
              </td>
              <td>
                <select aria-label={`Line ${i + 1} side`} value={l.side} onChange={(e) => upd(i, { side: e.target.value as ManualLine['side'], cashFlow: '' })}>
                  <option value="debit">Debit</option>
                  <option value="credit">Credit</option>
                </select>
              </td>
              <td><NumericInput className="al-input tabular" value={l.amount} onCommit={(v) => upd(i, { amount: v })} allowEmpty validate={nonNegative} ariaLabel={`Line ${i + 1} amount`} /></td>
              <td><button type="button" className="al-icon-btn" onClick={() => onLines(lines.filter((_, j) => j !== i))} disabled={lines.length <= 2} aria-label={`Remove line ${i + 1}`}>×</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="al-manual-foot">
        <button type="button" className="al-btn al-btn--small" onClick={() => onLines([...lines, { account: '', side: 'debit', amount: null, cashFlow: '' }])} disabled={lines.length >= 12}>Add line</button>
        <span className={`al-balance tabular ${totals.debits === totals.credits && totals.debits > 0 ? 'is-ok' : ''}`} aria-live="polite">
          Debits {fmtCents(totals.debits)} · Credits {fmtCents(totals.credits)}{totals.debits === totals.credits && totals.debits > 0 ? ' · balanced' : ' · not balanced yet'}
        </span>
      </div>
    </div>
  );
}
