import { afterEach, expect, it, vi } from 'vitest';

/* No page here: the listeners stand on the document in the order of the effects, the parts inside the screen first. */
vi.mock('react', () => ({ useRef: <T,>(current: T) => ({ current }), useEffect: (run: () => void) => { run(); } }));
vi.stubGlobal('Element', class {});
vi.stubGlobal('document', Object.assign(new EventTarget(), { querySelector: () => null }));
const { useScreenKeys } = await import('./keys.ts');
afterEach(() => { vi.unstubAllGlobals(); });

function press(code: string, key: string) {
  const event = Object.assign(new Event('keydown', { cancelable: true }), { code, key });
  document.dispatchEvent(event);
  return event;
}

it('brings the space bar to every part of the screen, and a key that one of them has taken to nobody else', () => {
  const part = vi.fn((event: KeyboardEvent) => { if (event.code === 'KeyB') event.preventDefault(); }), screen = vi.fn();
  useScreenKeys(part);
  useScreenKeys(screen);
  // The browser does not press the focused button with it, and the screen passes the turn.
  expect(press('Space', ' ').defaultPrevented).toBe(true);
  expect([part, screen].map(one => one.mock.calls.length)).toEqual([1, 1]);
  press('KeyB', 'b');
  expect([part, screen].map(one => one.mock.calls.length)).toEqual([2, 1]);
});
