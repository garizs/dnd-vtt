import { expect, it } from 'vitest';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { schedule } from '../table/DisplaySequence.ts';
import { aimed, fieldFx, stepKey, thrown, tvEvent, untold } from './tv-event.ts';

const hero = (id: string): Token => ({ id, name: id, kind: 'hero', portrait: null, color: colors[0], x: 0, y: 0 });
const mob = (id: string): Token => ({ ...hero(id), kind: 'mob', color: colors[4] });
const view: View = { map: null, turn: null, tokens: [hero('Мира'), hero('Тор'), mob('Волк 2'), mob('Страж')] };
const digital = (formula: string, total: number, ...groups: { sign: number; values: number[]; dropped?: number }[]): CombatRoll =>
  ({ kind: 'digital', formula, mode: 'normal', total, groups });
/** Every step of an action as the screen receives it. */
function steps(event: CombatEvent, scene = view) {
  return schedule([], [event], event, 0).map(step => ({
    event: tvEvent(scene, new Map(), step), fx: Object.fromEntries(fieldFx(step)), aimed: aimed(step),
  }));
}

const attack = digital('1d20+5', 19, { sign: 1, values: [14] }, { sign: 1, values: [5] });
const damage = digital('1d6+3', 8, { sign: 1, values: [5] }, { sign: 1, values: [3] });
const strike: CombatEvent = { id: 'strike', actor: 'Мира', label: 'Рапира',
  results: [{ id: 'Волк 2', attack, hit: true, damage, amount: 8, types: [{ type: 'slashing', amount: 8 }] }] };
const claw: CombatEvent = { id: 'claw', actor: 'Волк 2', label: 'Укус', results: [{ id: 'Мира', hit: true, amount: 7, types: [{ type: 'piercing', amount: 7 }] }] };

it('leaves the roll of a hero on the screen while the damage is added to it', () => {
  const [roll, hurt, ...rest] = steps(strike);
  expect(rest).toEqual([]);
  expect(roll!.event).toMatchObject({ who: { name: 'Мира' }, target: { name: 'Волк', tag: '2' }, title: 'Рапира', d20: [{ d: 20, v: 14 }], total: 19, outcome: 'hit' });
  expect(roll!.event).not.toHaveProperty('damage');
  expect(roll!.fx['Волк 2']).toMatchObject([{ kind: 'stamp', outcome: 'hit', good: true }]);
  expect(hurt!.event).toEqual({ ...roll!.event, dice: [{ d: 6, v: 5, type: 'slashing' }], damage: [{ type: 'slashing', amount: 8 }] });
  expect(hurt!.fx['Волк 2']).toMatchObject([{ kind: 'number', tone: 'damage', amount: 8, type: 'slashing' }]);
});

it('says what a save after the blow was for when the name of the blow does not', () => {
  const [, hurt, held] = steps({ ...claw, results: [{ ...claw.results[0]!, after: { focus: true, saved: false, save: digital('1d20+2', 7, { sign: 1, values: [5] }) } }] });
  expect(hurt!.event).not.toHaveProperty('reason');
  expect(held!.event).toMatchObject({ title: 'Укус', reason: 'Концентрация', word: 'Потеряна', outcome: 'fail', total: 7 });
  expect(held!.fx['Мира']).toEqual([expect.not.objectContaining({ text: expect.anything() })]);
});

it('waits for all the dice when the roll and the damage come in one step', () => {
  const queue = ['1', '2', '3', '4'].reduce<ReturnType<typeof schedule>>((all, id) => schedule(all, [...new Set(all.map(one => one.event)), { ...strike, id }], { ...strike, id }, 0), []);
  const step = queue.at(-1)!, event = tvEvent(view, new Map(), step);
  expect(event).toMatchObject({ d20: [{ v: 14 }], total: 19, outcome: 'hit', dice: [{ v: 5 }], damage: [{ amount: 8 }] });
  expect(thrown(step, { ...event, dice: undefined })).toBe(true);
  expect(thrown({ ...step, whole: undefined }, { ...event, dice: undefined })).toBe(false);
});

it('shows a death save with its own words', () => {
  const save = digital('1d20', 12, { sign: 1, values: [12] });
  const shown = (marks: NonNullable<CombatEvent['results'][number]['marks']>) =>
    steps({ id: 'death', actor: 'Мира', label: 'Спасбросок от смерти', results: [{ id: 'Мира', save, saved: !marks.fail, marks }] });
  const [step, ...rest] = shown({ ok: 1, fail: 0 });
  expect(rest).toEqual([]);
  expect(step!.event).toMatchObject({ who: { name: 'Мира' }, title: 'Спасбросок от смерти', d20: [{ d: 20, v: 12 }], total: 12, outcome: 'ok', word: 'Успех' });
  expect(step!.fx).toMatchObject({ Мира: [{ kind: 'stamp', text: 'Успех', good: true }] });
  expect([{ ok: 0, fail: 1 }, { ok: 0, fail: 2 }, { ok: 0, fail: 1, end: 'dead' }, { ok: 1, fail: 0, end: 'stable' }, { ok: 0, fail: 0, end: 'up' }]
    .map(marks => shown(marks as Parameters<typeof shown>[0])[0]!.event.word)).toEqual(['Провал', 'Два провала', 'Погиб', 'Стабилен', 'Приходит в себя']);
});

it('draws the place that has struck', () => {
  const [step] = steps({ id: 'lava', actor: 'Тор', label: 'Лава', art: 'damage:fire', cause: 'place', results: [{ id: 'Тор', amount: 9, types: [{ type: 'fire', amount: 9 }] }] });
  expect(step!.event).toMatchObject({ title: 'Лава', art: 'damage:fire' });
  expect(steps(strike)[0]!.event).not.toHaveProperty('art');
});

it('says nothing over the figures while the dice of the panel are in the air', () => {
  const rolling = (event: CombatEvent) => schedule([], [event], event, 0).map(step => {
    const up = thrown(step, tvEvent(view, new Map(), step));
    return [up, Object.fromEntries(fieldFx(step, up))];
  });
  expect(rolling(strike)).toEqual([[true, {}], [true, {}]]);
  // An enemy throws nothing here, so its word comes at once.
  expect(rolling(claw)).toMatchObject([[false, { Мира: [{ outcome: 'hit' }] }], [false, { Мира: [{ amount: 7 }] }]]);
  // Whoever has saved against the blast keeps the outcome while its damage is thrown.
  expect(rolling(blast).at(-1)).toEqual([true, { Тор: [expect.objectContaining({ kind: 'save' })], 'Волк 2': [expect.objectContaining({ kind: 'save' })], Страж: [expect.objectContaining({ kind: 'save' })] }]);
  const keys = schedule([], [blast], blast, 0).map(stepKey);
  expect(new Set(keys).size).toBe(keys.length);
});

it('gives a creature only what has come: a sum, or the word alone', () => {
  const [hit, hurt] = steps({ ...claw, results: [{ ...claw.results[0]!, attack: { kind: 'sum', total: 17 } }] });
  expect(hit!.event).toMatchObject({ total: 17, outcome: 'hit' });
  expect(hurt!.event).toMatchObject({ total: 17, damage: [{ type: 'piercing', amount: 7 }] });
  const [image] = steps({ ...claw, results: [{ id: claw.results[0]!.id, attack: { kind: 'sum', total: 20 }, hit: false, decoy: 'gone' }] });
  expect(image!.event).toMatchObject({ outcome: 'miss', word: 'Двойник рассеян' });
  const [crit] = steps({ ...claw, results: [{ ...claw.results[0]!, critical: true }] });
  expect(crit!.event).toMatchObject({ outcome: 'crit' });
  expect(crit!.event).not.toHaveProperty('total');
  for (const { event } of [hit!, hurt!, crit!]) for (const key of ['d20', 'dice']) expect(event).not.toHaveProperty(key);
});

const fire = (amount: number) => [{ type: 'fire', amount }];
const blast: CombatEvent = { id: 'blast', actor: 'Мира', label: 'Огненный шар', shared: digital('2d6', 10, { sign: 1, values: [4, 6] }), results: [
  { id: 'Тор', save: digital('1d20+2', 17, { sign: 1, values: [15] }, { sign: 1, values: [2] }), saved: true, amount: 5, types: fire(5) },
  { id: 'Волк 2', saved: false, amount: 10, types: fire(10) }, { id: 'Страж', saved: false, amount: 10, types: fire(10) },
] };

it('counts the targets of an area and puts the outcome over each of them', () => {
  const all = steps(blast), last = all.at(-1)!;
  expect(all).toHaveLength(4);
  for (const { event, aimed } of all) {
    expect(event).toMatchObject({ id: 'blast', targets: 3 });
    expect(event).not.toHaveProperty('outcome');
    expect(aimed).toEqual(['Тор', 'Волк 2', 'Страж']);
  }
  expect(all[1]!.fx).toMatchObject({ Тор: [{ ok: true }], 'Волк 2': [{ ok: false }] });
  expect(all[1]!.fx).not.toHaveProperty('Страж');
  expect(last.event).toMatchObject({ dice: [{ v: 4, type: 'fire' }, { v: 6, type: 'fire' }], damage: fire(10) });
  const saved = all.at(-2)!.fx;
  expect(saved).toMatchObject({ Тор: [{ kind: 'save', ok: true, face: 15, total: 17 }], 'Волк 2': [{ kind: 'save', ok: false }], Страж: [{ kind: 'save', ok: false }] });
  expect(saved['Страж']![0]).not.toHaveProperty('total');
  // The number takes the place of the die. Whoever the GM has not settled yet keeps the die.
  expect(last.fx).toEqual({ Тор: [expect.objectContaining({ kind: 'number', amount: 5, type: 'fire' })],
    'Волк 2': [expect.objectContaining({ amount: 10 })], Страж: [expect.objectContaining({ amount: 10 })] });
  const { amount: _, types: __, ...open } = blast.results[1]!;
  expect(steps({ ...blast, results: [blast.results[0]!, open] }).at(-1)!.fx).toMatchObject({ Тор: [{ kind: 'number' }], 'Волк 2': [{ kind: 'save' }] });
});

it('throws the dice of a crowd together: a big area does not hold the screen for half a minute', () => {
  const results = Array.from({ length: 10 }, (_, i) => ({ ...blast.results[i % 3]!, id: 'Моб ' + i })), big = { ...blast, results };
  const end = (together: boolean) => schedule([], [big], big, 0, false, together).at(-1)!.until;
  expect(end(false)).toBeGreaterThan(30_000);
  expect(end(true)).toBeLessThan(15_000);
  // The last die still has its time, and the damage waits for it.
  const queue = schedule([], [blast], blast, 0, false, true);
  expect(queue.map(step => step.kind)).toEqual(['save', 'save', 'save', 'damage']);
  expect(queue.at(-2)!.duration).toBeGreaterThan(2000);
});

it('keeps the hit points of everybody back until the damage has been thrown on this screen', () => {
  const queue = schedule([], [blast], blast, 0), who = (from: number, rolling: boolean) => untold(queue.slice(from), rolling).map(one => [one.key, [...new Set(one.ids)].sort()]);
  const all = ['Волк 2', 'Страж', 'Тор'];
  expect(who(0, true)).toEqual([['blast', all]]);
  expect(who(queue.length - 1, true)).toEqual([['blast', all]]);
  expect(who(queue.length - 1, false)).toEqual([['blast', []]]);
  expect(untold(schedule([], [{ ...blast, undone: true }], { ...blast, undone: true }, 0), false)).toEqual([{ key: 'blast', ids: [] }]);
});

it('keeps the state of a crowd back until the die over the own figure has stopped, without any damage too', () => {
  const sleep: CombatEvent = { id: 'sleep', actor: 'Страж', label: 'Усыпляющее дыхание', results: [
    { id: 'Мира', save: digital('1d20', 4, { sign: 1, values: [4] }), saved: false }, { id: 'Волк 2', saved: false }] };
  const queue = schedule([], [sleep], sleep, 0), ids = (from: number, rolling: boolean) => untold(queue.slice(from), rolling)[0]!.ids;
  // The panel has no d20 here. Whether the face is known or not, the die turns over the figure.
  for (const step of queue) {
    const event = tvEvent(view, new Map(), step);
    expect(event).not.toHaveProperty('d20');
    expect(thrown(step, event)).toBe(true);
    expect(fieldFx(step, true)).toEqual(fieldFx(step));
  }
  expect([ids(0, true), ids(0, false), ids(1, true), ids(1, false)]).toEqual([['Мира', 'Волк 2'], ['Волк 2'], ['Волк 2'], []]);
  // Until the server has settled the save nothing turns.
  const [open] = schedule([], [sleep], { ...sleep, results: sleep.results.map(({ saved: _, ...row }) => row) }, 0);
  expect(thrown(open!, tvEvent(view, new Map(), open!))).toBe(false);
});

it('says nothing about a target that is not on this screen', () => {
  const scene = { ...view, tokens: view.tokens.filter(token => token.id !== 'Страж') };
  expect(steps(blast, scene).at(-1)!.event).toMatchObject({ targets: 2 });
  const one = steps({ ...blast, results: blast.results.slice(1) }, scene);
  expect(one.at(-1)!.event).toMatchObject({ target: { name: 'Волк' }, damage: fire(10) });
  expect(JSON.stringify(one.map(step => step.event))).not.toContain('Страж');
  expect(steps(strike, { ...view, tokens: [hero('Мира')] })[0]!.event).not.toHaveProperty('target');
});

it('shows a settled blow while its author decides, and takes back without a new throw', () => {
  expect(steps({ ...strike, waiting: true })).toEqual(steps(strike));
  const [waiting] = steps({ ...strike, waiting: true, results: [{ id: 'Волк 2', attack }] });
  expect(waiting!.event).toMatchObject({ total: 19, waiting: true });
  expect(waiting!.event).not.toHaveProperty('outcome');
  expect(waiting!.fx).toEqual({});
  const [undone, ...rest] = steps({ ...strike, undone: true });
  expect(rest).toEqual([]);
  expect(undone!.event).toMatchObject({ id: 'strike', undone: true, d20: [{ v: 14 }], damage: [{ amount: 8 }] });
  expect(undone!.event).not.toHaveProperty('outcome');
  expect(undone!.fx).toEqual({});
});

it('starts again for what follows the hit', () => {
  const save = digital('1d20+1', 9, { sign: 1, values: [8] }, { sign: 1, values: [1] });
  const all = steps({ ...claw, results: [{ ...claw.results[0]!, after: { save, saved: false, prone: true } }] });
  expect(all.map(step => step.event.id)).toEqual(['claw', 'claw', 'claw/after']);
  expect(all[2]!.event).toMatchObject({ d20: [{ v: 8 }], total: 9, outcome: 'fail' });
  expect(all[2]!.event).not.toHaveProperty('damage');
});

it('Исход состязания умения на ТВ одним словом, без бросков врага', () => {
  const said = [true, false].map(won => steps({ id: 'panache', actor: 'Мира', label: 'Щегольство', results: [{ id: 'Волк 2', won }] } as CombatEvent)[0]!);
  expect(said.map(({ event }) => [event.outcome, event.word])).toEqual([['ok', 'Вышло'], ['fail', 'Не вышло']]);
  for (const { event } of said) for (const key of ['d20', 'total']) expect(event).not.toHaveProperty(key);
});

it('shows who breaks free and whether it has worked, a creature by the word alone', () => {
  const free = (id: string, freed: boolean, check?: CombatRoll): CombatEvent => ({ id: 'free', actor: id, label: 'Вырваться: Опутан паутиной', results: [{ id, freed, ...(check && { check }) }] });
  const roll = digital('1d20+2', 16, { sign: 1, values: [14] }, { sign: 1, values: [2] }), [own, ...rest] = steps(free('Мира', true, roll));
  expect(rest).toEqual([]);
  expect(own!.event).toMatchObject({ who: { name: 'Мира' }, title: 'Вырваться: Опутан паутиной', d20: [{ d: 20, v: 14 }], total: 16, outcome: 'ok', word: 'Вырвался' });
  expect(own!.fx).toMatchObject({ Мира: [{ kind: 'stamp', text: 'Вырвался', good: true }] });
  const [mobs] = steps(free('Волк 2', false));
  expect(mobs!.event).toMatchObject({ who: { name: 'Волк', tag: '2' }, outcome: 'fail', word: 'Не вышло' });
  for (const key of ['d20', 'total']) expect(mobs!.event).not.toHaveProperty(key);
  expect(mobs!.fx).toMatchObject({ 'Волк 2': [{ text: 'Не вышло', good: false }] });
  // Until the die has stopped neither the word nor the lost mark of the web is shown.
  const [step] = schedule([], [], free('Мира', true, roll), 0), event = tvEvent(view, new Map(), step!);
  expect([thrown(step!, event), fieldFx(step!, true).size, untold([step!], true)]).toEqual([true, 0, [{ key: 'free', ids: ['Мира'] }]]);
  const [undone] = steps({ ...free('Мира', true, roll), undone: true });
  expect(undone!.event).toMatchObject({ undone: true, total: 16 });
  for (const key of ['outcome', 'word']) expect(undone!.event).not.toHaveProperty(key);
});
