// ============================================================
// NumericInput.tsx — one text field for a typed number, used wherever a
// financial figure is entered. The editing contract is CALCULATION_SPEC
// §8.1.1; the rule itself is resolveEdit (lib/numberInput.ts).
//
// Focus records the value the field holds: the baseline. While the field
// is edited it shows the literal keystrokes, so "0." and "1,2" (on the way
// to "1,250") survive, and the model holds the number on screen if that is
// a valid value for this field, otherwise the baseline. So a valid edit is
// previewed live, and a refused or unfinished one is undone at the keystroke
// that made it so, not when the field is left: there is nothing to put right
// on blur, on unmount or after a reload.
//
//   Enter, leaving   a valid edit stands; anything else is refused with a
//                    message naming the value still in use
//   Escape           back to the baseline (a second Escape leaves the field)
//   value replaced   another company or a reset while editing: the draft is
//                    dropped and the edit starts again from the new value
// ============================================================
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { editValue, fmtFieldValue, resolveInput } from '../lib/format';
import type { EditBaseline, Validator } from '../lib/numberInput';
import { useSelectOnFocus } from './selectOnFocus';
import './NumericInput.css';

type Props = {
  value: number | null;
  /** The value the model should hold now: a live preview, or the baseline coming back. */
  onCommit: (value: number | null) => void;
  /** Empty means "no value" (committed as null). Otherwise empty keeps
   *  the last value and asks for one. */
  allowEmpty?: boolean;
  /** What is in use while the field is empty, for the message ("Still using …"). */
  emptyMeans?: string;
  /** Stored as a decimal, shown and typed as a percentage. */
  percent?: boolean;
  validate?: Validator;
  /** How the stored value reads when the field is not focused. */
  format?: (v: number) => string;
  /** Called with the current message (or null), for callers that show it
   *  themselves; the built-in message is then suppressed. */
  onMessage?: (message: string | null) => void;
  /** Called when an edit begins, before anything is typed: for a caller
   *  whose other state follows this value and must come back with it. */
  onEditStart?: () => void;
  /** Identifies the record the value belongs to. A change drops the draft
   *  even if the new record happens to hold the same number. */
  recordId?: string | number;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  inputMode?: 'decimal' | 'numeric';
};

export function NumericInput({
  value, onCommit, allowEmpty = false, emptyMeans = 'no value', percent = false, validate, format, onMessage, onEditStart, recordId,
  className, placeholder, ariaLabel, ariaDescribedBy, inputMode = 'decimal',
}: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const [message, setMessageState] = useState<string | null>(null);
  const focus = useSelectOnFocus();
  const input = useRef<HTMLInputElement>(null);
  const messageId = useId();
  /** Set while the field is being edited. */
  const baseline = useRef<EditBaseline | null>(null);
  /** The last value this field gave the model, to tell its own changes from others'. */
  const given = useRef(value);
  const seen = useRef({ value, recordId });

  const setMessage = (m: string | null) => { setMessageState(m); onMessage?.(m); };
  const shown = (v: number) => (format ? format(v) : fmtFieldValue(percent ? v * 100 : v));
  const give = (v: number | null) => { if (v !== value) { given.current = v; onCommit(v); } };
  const showForEditing = (el: HTMLInputElement, text: string) => { focus.selectAll(el, text); setDraft(text); };

  function begin(el: HTMLInputElement) {
    const text = value === null ? '' : editValue(value, percent);
    baseline.current = { value, text };
    given.current = value;
    showForEditing(el, text);
    onEditStart?.();
  }

  // The value was replaced by something other than this field. Before paint,
  // so an old draft or message is never seen beside a new company's figure.
  useLayoutEffect(() => {
    const was = seen.current;
    seen.current = { value, recordId };
    const replaced = was.recordId !== recordId || (was.value !== value && (!baseline.current || value !== given.current));
    if (!replaced) return;
    if (message) setMessage(null);
    if (baseline.current && input.current) begin(input.current);
  });

  function change(text: string) {
    setDraft(text);
    if (!baseline.current) return;
    const r = resolveInput(text, baseline.current, { percent, allowEmpty, validate });
    setMessage(r.message);
    give(r.value);
  }

  /** Whether the entry on screen can stand; if not, says why. The model already holds the right value. */
  function finish(): boolean {
    if (draft === null || !baseline.current) return true;
    const r = resolveInput(draft, baseline.current, { percent, allowEmpty, validate, final: true });
    if (r.message) setMessage(`${r.message} Still using ${r.value === null ? emptyMeans : shown(r.value)}.`);
    return r.state === 'valid';
  }

  const ownMessage = message && !onMessage;
  return (
    <>
      <input
        ref={input}
        className={`${className ?? ''}${message ? ' is-invalid' : ''}`}
        type="text"
        inputMode={inputMode}
        value={draft ?? (value === null ? '' : shown(value))}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-describedby={[ariaDescribedBy, ownMessage ? messageId : null].filter(Boolean).join(' ') || undefined}
        aria-invalid={message ? true : undefined}
        {...focus.pointer}
        onFocus={(e) => begin(e.currentTarget)}
        onChange={(e) => change(e.target.value)}
        onBlur={() => { finish(); baseline.current = null; setDraft(null); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            // A refused entry must not go on to submit the form around it.
            if (!finish()) e.preventDefault();
            e.currentTarget.blur();
          }
          if (e.key === 'Escape') {
            const b = baseline.current;
            if (b && draft !== b.text) {
              // This Escape undoes the edit; it does not also close the panel or window around the field.
              e.stopPropagation();
              setMessage(null);
              give(b.value);
              showForEditing(e.currentTarget, b.text);
            } else e.currentTarget.blur();
          }
        }}
      />
      {ownMessage && <span className="num-input-msg" id={messageId} role="alert">{message}</span>}
    </>
  );
}
