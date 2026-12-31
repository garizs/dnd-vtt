import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Token, View } from '@vtt/shared/table/protocol.ts';

const raised = vi.hoisted(() => ({ props: undefined as any }));
vi.mock('@garizs/sheet-host', () => ({
  derive: () => ({ level: 5 }), LevelUp: (props: { hidden?: boolean }) => { raised.props = props; return props.hidden ? null : <i data-part="level-up" />; },
  useStore: { getState: () => ({ notify() {} }) },
}));
vi.mock('../src/table/connection.ts', () => ({ installedSheet: false }));
const { askLevel, levelFate, LevelSign, PlayLevel, postpone, postponed } = await import('./PlayLevel.tsx');
const { seeRest } = await import('../src/table/rest-fold.ts');

const me = { id: 'me', name: 'Мира', kind: 'hero', color: '#68dcca', portrait: null, x: 1, y: 1 } as Token;
const table = (more: Partial<View> = {}, sheet: Partial<NonNullable<View['sheet']>> = {}): View => ({ self: 'me', tokens: [me], map: null, turn: null, paused: false,
  sheet: { revision: 5, level: 5, grow: 6, root: 'c/me', characterId: 'mira', ...sheet }, ...more }) as View;
const show = (view: View, props: object = {}) => renderToStaticMarkup(<PlayLevel view={view} images={new Map()} c={{} as never} quiet={false} ready open={false}
  setOpen={() => {}} commit={async () => undefined} send={() => {}} {...props} />);

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, text: string) => storage.set(key, text) });
  postpone('c/me');
  raised.props = undefined;
});

it('comes by itself only when nothing else goes on', () => {
  const ask = (view: View, later?: number, busy = false) => askLevel({ view, later, busy });
  const question = (to: string) => ({ prompts: [{ id: 'q', to, kind: 'check' }] }) as unknown as Partial<View>;
  const rest = (phase: string) => ({ rest: { id: 'r', kind: 'long', phase, heroes: [] } }) as unknown as Partial<View>;
  expect([table(), table(question('other')), table(rest('over'))].map(view => ask(view))).toEqual([true, true, true]);
  expect([
    table({ initiative: { order: [], round: 1, revision: 1 } }), table({ initiativeCall: { id: 'c' } as never }), table({ muster: { call: 'c', heroes: [] } }),
    table({ curtain: true, paused: true }), table({ paused: true }), table({ fogged: true }), table(rest('gather')), table(rest('rest')), table(question('me')),
    table({}, { grow: undefined }), table({}, { level: 6 }),
  ].map(view => ask(view)).some(Boolean)).toBe(false);
  expect([ask(table(), undefined, true), ask(table(), 6), ask(table({}, { grow: 7, level: 6 }), 6)]).toEqual([false, false, true]);
});

it('says it over the whole screen, after the end of a rest and never in a fight', () => {
  const page = show(table());
  for (const words of ['Уровень повышен!', 'Повысить', 'Позже']) expect(page).toContain(words);
  expect(page).toMatch(/<span>5<\/span><i><svg[^]*?<\/svg><\/i><b>6<\/b>/);
  expect(show(table(), { quiet: true })).toBe('');
  expect(show(table(), { asks: true })).toBe('');
  const rested = table({ rest: { id: 'r', kind: 'long', phase: 'over', heroes: [{ ...me, state: 'done' }] } as never });
  expect(show(rested)).toBe('');
  seeRest('r:me');
  expect(show(rested)).toContain('Уровень повышен!');
  postpone('c/me', 6);
  expect(postponed('c/me')).toBe(6);
  expect(show(table())).toBe('');
  expect(renderToStaticMarkup(<LevelSign from={5} to={6} open={() => {}} />)).toMatch(/aria-label="Новый уровень 5 → 6"/);
});

it('keeps the usual window through a fight, a break and the end of the leave', () => {
  expect(show(table(), { open: true })).toContain('level-up');
  // The choice is not unmounted: only its window is away.
  for (const [view, props, hidden] of [[table(), { quiet: true }, true], [table(), { ready: false }, false], [table({ paused: true, curtain: true }), {}, false],
    [table({}, { level: 6, grow: undefined }), {}, false]] as const) {
    raised.props = undefined;
    show(view, { open: true, ...props });
    expect(raised.props.hidden).toBe(hidden);
  }
});

it('tells a level taken from one taken back', () => {
  expect([levelFate(6, { level: 5 }), levelFate(6, { level: 6 }), levelFate(6, { level: 7, grow: 8 }), levelFate(6, { level: 5, grow: 6 }), levelFate(undefined, { level: 5 })])
    .toEqual(['revoked', 'taken', 'taken', undefined, undefined]);
});
