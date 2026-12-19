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
// ============================================================
import { useRef, type MouseEvent } from 'react';

export function useSelectOnFocus() {
  const focusingByPointer = useRef(false);
  return {
    /** Call from onFocus with the text the field should now hold. */
    selectAll(el: HTMLInputElement, text: string) {
      el.value = text;
      el.select();
    },
    pointer: {
      onMouseDown(e: MouseEvent<HTMLInputElement>) {
        // Only the click that moves focus here; later clicks place the caret.
        focusingByPointer.current = document.activeElement !== e.currentTarget;
      },
      onMouseUp(e: MouseEvent<HTMLInputElement>) {
        if (focusingByPointer.current) e.preventDefault();
        focusingByPointer.current = false;
      },
    },
  };
}
