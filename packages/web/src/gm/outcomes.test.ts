import { expect, it } from 'vitest';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { overAt, told, type Play } from './outcomes.ts';

const token = (id: string, kind: Token['kind'], ac?: number): Token =>
  ({ id, name: id, kind, portrait: null, color: colors[0], x: 1, y: 1, ...(ac && { stats: { ac, note: '' } }) });
const view: View = { tokens: [token('Ветеран', 'mob', 17), token('Лев', 'hero'), token('Мира', 'hero')], map: null, turn: null,
  heroCards: { Лев: { level: 3, ac: 17, initiative: 1 }, Мира: { level: 3, ac: 13, initiative: 1 } } };
const d20 = (face: number, bonus: number): CombatRoll => ({ kind: 'digital', formula: '1d20+' + bonus, mode: 'normal', natural: face, total: face + bonus,
  groups: [{ sign: 1, values: [face] }, { sign: 1, values: [bonus] }] });
const event = (results: CombatEvent['results'], more: Partial<CombatEvent> = {}): CombatEvent => ({ id: 'e', actor: 'Ветеран', label: 'Длинный меч', results, ...more });
const strike = { id: 'Лев', attack: d20(18, 5), hit: true, amount: 11, types: [{ type: 'slashing', amount: 8 }, { type: 'fire', amount: 3 }] };
const at = (plays: readonly Play[], now: number) => Object.fromEntries(overAt(plays, now).over);
const word = (row: Partial<CombatEvent['results'][number]>) => at(told([], view, event([{ ...strike, ...row }]), 1000), 1000)['Лев'];

it('puts the roll against the armor over the target, then the damage by type, and takes them away', () => {
  const plays = told([], view, event([strike]), 1000);
  expect(at(plays, 1000)).toEqual({ Лев: [expect.objectContaining({ kind: 'stamp', outcome: 'hit', good: true, text: '23 ≥ 17' })] });
  expect(at(plays, 1700)['Лев']).toMatchObject([{ text: '23 ≥ 17' }, { kind: 'number', amount: 8, type: 'slashing' }, { amount: 3, type: 'fire' }]);
  expect([overAt(plays, 1000).next, overAt(plays, 1700).next, overAt(plays, 3600)]).toEqual([1700, 3600, { over: new Map(), next: Infinity }]);
  expect(word({ attack: d20(5, 5), hit: false, amount: 0 })).toMatchObject([{ outcome: 'miss', good: false, text: '10 < 17' }]);
  // A natural 20 does not ask the armor, a natural 1 misses any, and «Щит» has changed it since.
  expect(word({ attack: d20(20, 5), critical: true })).toMatchObject([{ outcome: 'crit', text: 'Крит 25 ≥ 17' }]);
  expect(word({ attack: d20(1, 17), hit: false, amount: 0 })).toMatchObject([{ text: 'Мимо 18' }]);
  expect(word({ attack: d20(10, 5) })).toMatchObject([{ text: 'Попал 15' }]);
});

it('gives every figure of an area its own save and its own damage, a hidden roll as well', () => {
  const fire = (amount: number) => ({ amount, types: [{ type: 'fire', amount }] });
  const breath = event([{ id: 'Лев', save: d20(8, 2), saved: false, dc: 13, ...fire(21) }, { id: 'Мира', save: d20(12, 3), saved: true, dc: 13, ...fire(10) }],
    { shared: { kind: 'physical', total: 21 }, private: true });
  expect(at(told([], view, breath, 1000), 1700)).toMatchObject({
    Лев: [{ kind: 'save', ok: false, face: 8, total: 10, need: 13 }, { kind: 'number', amount: 21, type: 'fire' }],
    Мира: [{ kind: 'save', ok: true, face: 12, total: 15, need: 13 }, { kind: 'number', amount: 10, type: 'fire' }],
  });
});

it('shows only what is new when an action comes again, and nothing of what is taken back', () => {
  const waiting = told([], view, event([strike], { waiting: true }), 1000);
  const whole = event([{ ...strike, after: { save: d20(4, 2), saved: false, dc: 11, prone: true } }]), all = told(waiting, view, whole, 9000);
  expect(at(all, 9000)).toEqual({ Лев: [expect.objectContaining({ kind: 'save', ok: false, total: 6, need: 11 })] });
  expect(told(all, view, whole, 9500)).toEqual(all);
  expect(told(all, view, { ...whole, undone: true }, 9500)).toEqual([]);
  // Two rays at the same figure come one after another.
  const rays = told([], view, event([strike, { ...strike, attack: d20(6, 5), hit: false, amount: 0, types: undefined }]), 1000);
  expect([1000, 2600].map(now => at(rays, now)['Лев']![0])).toMatchObject([{ text: '23 ≥ 17' }, { text: '11 < 17' }]);
});

it('puts the roll of whoever breaks free against the difficulty, a hidden one as well', () => {
  const tried = (check: CombatRoll, passed: boolean) => at(told([], view, event([{ id: 'Лев', check, dc: 16, passed, freed: passed }], { secret: true }), 1000), 1000)['Лев'];
  expect(tried(d20(10, 2), false)).toMatchObject([{ kind: 'save', ok: false, face: 10, total: 12, need: 16 }]);
  // Own dice may come as a total alone.
  expect(tried({ kind: 'physical', total: 17 }, true)).toMatchObject([{ kind: 'stamp', good: true, text: '17 ≥ 16' }]);
});
