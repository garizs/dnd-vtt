import { useEffect, useRef } from 'react';

const fields = 'input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"], [role="listbox"]';
const windows = 'dialog[open], [aria-modal="true"], .tb-popover';

// A button pressed with the mouse keeps the focus, and the space bar would press it once more. One for the whole page:
// a panel opened by this very press has not been there to see it.
let pointer = false;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', () => { pointer = true; }, true);
  document.addEventListener('keydown', event => { if (event.key === 'Tab') pointer = false; }, true);
}
/** Space, taken from the browser here and from nobody else: several parts of the screen listen, and the first of them
 * must not leave the others without it. */
const spared = new WeakSet<Event>();

/** Keys of the whole screen. They rest in a field and while a window is open. */
export function useScreenKeys(press: (event: KeyboardEvent) => void) {
  const latest = useRef(press);
  latest.current = press;
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented && !spared.has(event) || event.isComposing || event.repeat || document.querySelector(windows)) return;
      const target = event.target instanceof Element ? event.target : undefined;
      if (target?.closest(fields)) return;
      if (event.code === 'Space' || event.key === 'Enter') {
        const button = target?.closest('button, a, [role="button"]');
        // Whoever walks the buttons with Tab, and a question waiting for the second press, keep both keys.
        if (button && (!pointer || button.hasAttribute('data-sure'))) return;
        // Enter does nothing on the whole screen. Whoever takes it stops the button too.
        if (event.code === 'Space') { event.preventDefault(); spared.add(event); }
      }
      latest.current(event);
    }
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
}
