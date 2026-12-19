// ============================================================
// NumericInput.tsx — one text field for a typed number, used wherever a
// financial figure is entered (M&A, Portfolio, Ledger, Screener limits,
// retirement). Vantage's sidebar uses the same rules through decideInput.
//
// While focused the field holds the literal keystrokes, so "0." and
// "1,2" (on the way to "1,250") survive; the stored value changes only
// when the text is a complete, valid number for this field. A half-typed
// number never reaches a calculation, and nothing is coerced to 0: an
// empty field is either "no value" (where the field allows that) or
// "keep the last value", and the message says which.
//
// Unfocused, the field shows the stored value formatted. A rejected entry
// is not left on screen looking like the value in use: the field reverts
// and the message names the value still in use.
// ============================================================
import { useState } from 'react';
import { decideInput, editValue, fmtFieldValue } from '../lib/format';
import type { Validator } from '../lib/numberInput';
import { useSelectOnFocus } from './selectOnFocus';
import './NumericInput.css';

type Props = {
  value: number | null;
  onCommit: (value: number | null) => void;
  /** Empty means "no value" (committed as null). Otherwise empty keeps
   *  the last value and asks for one. */
  allowEmpty?: boolean;
  /** Stored as a decimal, shown and typed as a percentage. */
  percent?: boolean;
  validate?: Validator;
  /** How the stored value reads when the field is not focused. */
  format?: (v: number) => string;
  /** Called with the current message (or null), for callers that show it
   *  themselves; the built-in message is then suppressed. */
  onMessage?: (message: string | null) => void;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  inputMode?: 'decimal' | 'numeric';
};

export function NumericInput({
  value, onCommit, allowEmpty = false, percent = false, validate, format,
  onMessage, className, placeholder, ariaLabel, ariaDescribedBy, inputMode = 'decimal',
}: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const [message, setMessageState] = useState<string | null>(null);
  const focus = useSelectOnFocus();
  const setMessage = (m: string | null) => { setMessageState(m); onMessage?.(m); };

  const shown = (v: number) => (format ? format(v) : fmtFieldValue(percent ? v * 100 : v));
  const inUse = value === null ? 'no value' : shown(value);

  function change(raw: string) {
    setDraft(raw);
    const d = decideInput(raw, { percent, allowEmpty, validate });
    if (d.action === 'commit') { setMessage(null); onCommit(d.value); }
    else if (d.action === 'reject') setMessage(d.message);
    else setMessage(null);
  }

  function blur() {
    if (draft !== null) {
      const d = decideInput(draft, { percent, allowEmpty, validate, final: true });
      if (d.action === 'reject') setMessage(`${d.message} Still using ${inUse}.`);
      else if (d.action === 'commit' && d.value !== value) onCommit(d.value);
    }
    setDraft(null);
  }

  return (
    <>
      <input
        className={`${className ?? ''}${message ? ' is-invalid' : ''}`}
        type="text"
        inputMode={inputMode}
        value={draft ?? (value === null ? '' : shown(value))}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={message ? true : undefined}
        {...focus.pointer}
        onFocus={(e) => {
          const text = value === null ? '' : editValue(value, percent);
          focus.selectAll(e.currentTarget, text);
          setDraft(text);
        }}
        onChange={(e) => change(e.target.value)}
        onBlur={blur}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { setDraft(null); setMessage(null); e.currentTarget.blur(); }
        }}
      />
      {message && !onMessage && <span className="num-input-msg" role="alert">{message}</span>}
    </>
  );
}
