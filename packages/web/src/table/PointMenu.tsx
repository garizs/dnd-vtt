import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import './token-menu.css';

const enabled = 'button[role=menuitem]:enabled';

// Open beside the cursor, flipping towards the board at an edge.
function place(anchor: number, size: number, viewport: number) {
  const limit = viewport - size - 8;
  const start = anchor + 4 <= limit ? anchor + 4 : anchor - size - 4;
  return Math.max(8, Math.min(start, limit)) + 'px';
}

/** The menu of a right click: beside the point, with one focus, closed by a press past it. The items are buttons with role=menuitem. */
export function PointMenu({ x, y, label, close, children, ...props }: {
  x: number; y: number; label: string; close: () => void; /** dismiss closes the menu before what it has asked for opens. */ children: (dismiss: () => void) => ReactNode; 'data-testid'?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const box = ref.current!;
    box.showModal();
    function position() {
      const { width, height } = box.getBoundingClientRect();
      box.style.left = place(x, width, window.innerWidth);
      box.style.top = place(y, height, window.innerHeight);
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(box);
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      box.close();
    };
  }, [x, y]);
  useLayoutEffect(() => {
    const box = ref.current!;
    // A live update can disable or remove a focused action.
    if (!box.querySelector(enabled + ':focus')) box.querySelector<HTMLButtonElement>(enabled)?.focus();
  });

  function dismiss() {
    // Restore focus to the piece before another dialog takes it.
    ref.current?.close();
    close();
  }

  function key(event: KeyboardEvent<HTMLDialogElement>) {
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      dismiss();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(enabled));
    if (!items.length) return;
    const index = items.findIndex(item => item === document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }

  return <dialog {...props} ref={ref} className="token-menu" aria-label={label}
    onKeyDown={key}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); dismiss(); }}
    onContextMenu={e => { e.preventDefault(); if (e.target === e.currentTarget) dismiss(); }}
    onClick={e => { if (e.target === e.currentTarget) dismiss(); }}>
    <div role="menu" aria-label={label}>{children(dismiss)}</div>
  </dialog>;
}
