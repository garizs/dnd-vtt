import { expect, it, vi } from 'vitest';
import type { CombatEvent } from '@vtt/shared/table/combat-result.ts';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { usePlayed } from './play-feed.ts';

// The hook is called by hand: one call is one drawing, and refs live from one to the next.
const page = vi.hoisted(() => ({ still: false, refs: [] as { current: unknown }[], n: 0 }));
vi.mock('react', async load => ({ ...await load<object>(), useRef: (value: unknown) => page.refs[page.n++] ??= { current: value },
  useReducer: (_: unknown, value: unknown) => [value, () => {}], useMemo: (make: () => unknown) => make(), useEffect() {}, useLayoutEffect: (run: () => void) => run() }));
vi.mock('@garizs/dnd-ui/RolledDice', () => ({ prefersReducedMotion: () => page.still }));

const hero = (id: string, current: number): Token => ({ id, name: id, kind: 'hero', portrait: null, color: colors[0], x: 0, y: 0, health: { current, max: 22, temp: 0 } });
const hound: Token = { ...hero('Гончая', 9), kind: 'mob' };
const before: View = { self: 'Мира', map: null, turn: null, tokens: [hero('Мира', 22), hound] };
const breath = (): CombatEvent => ({ id: 'breath', actor: 'Гончая', label: 'Дыхание', shared: { kind: 'sum', total: 22 },
  results: [{ id: 'Мира', saved: false, amount: 22, types: [{ type: 'fire', amount: 22 }] }, { id: 'Лев', saved: false }] });

it.each([
  { still: true, name: 'с «уменьшить движение» хиты меняются сразу', left: 0 },
  { still: false, name: 'с обычной анимацией хиты ждут числа', left: 22 },
])('$name', ({ still, left }) => {
  Object.assign(page, { still, refs: [] });
  const draw = (view: View) => { page.n = 0; return usePlayed(view); };
  const health = (view: View) => draw(view).told.tokens[0]!.health!.current;
  expect(health(before)).toBe(22);
  const after = { ...before, tokens: [hero('Мира', 0), hound, hero('Лев', 5)], outcome: breath() };
  expect(health(after)).toBe(left);
  // The signs come in the same order either way: first the die of the save.
  expect(draw(after).fx.get('Мира')).toMatchObject([{ kind: 'save', ok: false }]);
});

it('на табличке слово «Вырвался» встаёт на место подписи, когда кость легла', () => {
  Object.assign(page, { still: false, refs: [] });
  const draw = (view: View) => { page.n = 0; return usePlayed(view); };
  draw(before);
  const after: View = { ...before, outcome: { id: 'free', actor: 'Мира', label: 'Вырваться: Опутан паутиной', results: [{ id: 'Мира', freed: true,
    check: { kind: 'digital', formula: '1d20+2', mode: 'normal', natural: 14, total: 16, groups: [{ sign: 1, values: [14] }, { sign: 1, values: [2] }] } }] } };
  const flying = draw(after).roll!;
  expect(flying).toMatchObject({ landed: false, chosen: { label: 'Вырваться: Опутан паутиной' } });
  flying.land();
  expect(draw(after).roll).toMatchObject({ landed: true, chosen: { label: 'Вырвался' } });
});

it('после отмены действия никого не ждут: отметка «Ждём ответа» уходит', () => {
  Object.assign(page, { still: true, refs: [] });
  const draw = (view: View) => { page.n = 0; return usePlayed(view); };
  draw(before);
  const bite: CombatEvent = { id: 'bite', actor: 'Гончая', label: 'Укус', waiting: true, results: [{ id: 'Мира', hit: true, amount: 4, asked: true }] };
  expect(draw({ ...before, outcome: bite }).waiting?.id).toBe('bite');
  // The table marks it as undone and leaves the rest as it was.
  expect(draw({ ...before, outcome: { ...bite, undone: true } }).waiting).toBeUndefined();
});
