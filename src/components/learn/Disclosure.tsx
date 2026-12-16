// ============================================================
// Disclosure.tsx — the one way Spire reveals optional explanations.
//
// A real <button> with aria-expanded and aria-controls (WAI-ARIA
// disclosure pattern). Closed by default, never opened by the app, never
// blocking: nothing else on the page waits for it. Escape on the trigger
// or inside the open panel closes it and puts focus on the button, so a
// keyboard user is never left stranded in text they did not want.
// ============================================================
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import './Explain.css';

/** The next open state for a key pressed inside the panel (pure, tested). */
export function disclosureKey(key: string, open: boolean): boolean {
  return key === 'Escape' ? false : open;
}

type Props = {
  /** The trigger's visible words, e.g. "How this works". */
  label: string;
  /** Names what the trigger is about for screen readers, e.g. "net margin". */
  about?: string;
  children: ReactNode;
  /** Initial state, for tests only: the app always starts closed. */
  defaultOpen?: boolean;
};

export function Disclosure({ label, about, children, defaultOpen = false }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  // On the wrapper: the panel holds no focusable element, so focus usually
  // stays on the trigger while it is open.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && open) {
      e.stopPropagation();
      setOpen(disclosureKey(e.key, open));
      btn.current?.focus();
    }
  };
  return (
    <div className="lx" onKeyDown={onKey}>
      <button
        ref={btn}
        type="button"
        className="lx-trigger"
        aria-expanded={open}
        aria-controls={id}
        aria-label={about ? `${label}: ${about}` : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="lx-trigger-mark" aria-hidden="true">{open ? '−' : '+'}</span>
        {label}
      </button>
      <div id={id} className="lx-panel" hidden={!open}>
        {open ? children : null}
      </div>
    </div>
  );
}
