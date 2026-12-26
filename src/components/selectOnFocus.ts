// ============================================================
// selectOnFocus.ts — "click and type replaces the value", without a race.
//
// On focus a numeric field swaps its formatted text ("1,234") for the text
// to edit ("1234") and selects it all. That used to happen one animation
// frame later, after React had painted the swap. A keystroke could arrive
// before the frame: the frame then selected what had just been typed and
// the next key replaced it, so "100" could be stored as 0.
//
// Here the text is written and selected inside the focus event itself, so
// nothing can be typed in between. React then renders the same string and
// leaves the field (and its selection) alone. A click that gives focus also
// ends with a mouse-up that would collapse the selection to a caret; that
// one default action is cancelled.
//
// A field whose entry is used while it keeps focus (a ticker, sent with
// Enter) gets no new focus event before the next entry. `used` selects the
// text at that moment, and the next click selects again, as if the field had
// just been entered. Any key or edit in between means the user is correcting
// the text, so the click then places the caret as usual.
// ============================================================
import { useRef, type MouseEvent } from 'react';

export function useSelectOnFocus() {
  const focusingByPointer = useRef(false);
  const wasUsed = useRef(false);
  return {
    /** Call from onFocus with the text the field should now hold. */
    selectAll(el: HTMLInputElement, text: string) {
      el.value = text;
      el.select();
      wasUsed.current = false;
    },
    /** Call when the entry has been used and the field may still have focus. */
    used(el: HTMLInputElement) {
      if (document.activeElement !== el) return;
      el.select();
      wasUsed.current = true;
    },
    /** Call from onKeyDown and onChange: the text is being worked on. */
    editing() { wasUsed.current = false; },
    pointer: {
      onMouseDown(e: MouseEvent<HTMLInputElement>) {
        // Only the click that moves focus here; later clicks place the caret.
        focusingByPointer.current = document.activeElement !== e.currentTarget;
      },
      onMouseUp(e: MouseEvent<HTMLInputElement>) {
        if (focusingByPointer.current || wasUsed.current) e.preventDefault();
        if (wasUsed.current) e.currentTarget.select();
        focusingByPointer.current = false;
        wasUsed.current = false;
      },
    },
  };
}
