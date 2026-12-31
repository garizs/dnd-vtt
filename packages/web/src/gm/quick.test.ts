import { condition } from '@garizs/dnd-core/active';
import type { ActiveEffect } from '@garizs/dnd-core/mechanic';
import { expect, it } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { conditionCommands, conditionsView, flagCommands, flagsOf, guardsOf, healthCommands, placeBeside, pushCommand } from './quick.ts';

const wolf = (id: string, more: Partial<Token> = {}): Token => ({
  id, name: id, kind: 'mob', portrait: null, color: colors[4], x: 3, y: 2, movement: { speed: 40, spent: 0 }, health: { current: 20, max: 20, temp: 0 }, ...more,
});
const table = (tokens: Token[], more: Partial<View> = {}): View => ({ tokens, map: null, turn: null, fogRevision: 0, initiativeRevision: 5, ...more });
const damage = (tokens: Token[], more: Partial<Parameters<typeof healthCommands>[2]> = {}) =>
  healthCommands(table(tokens), tokens, { kind: 'damage', amount: 7, type: 'fire', half: false, ...more });
const amounts = (...args: Parameters<typeof damage>) => damage(...args).map(cmd => cmd.type === 'health' && 'amount' in cmd.change ? cmd.change.amount : undefined);

// PHB 2014 p. 197: a half rounded down, nothing, twice as much.
it('counts the type for each of the chosen and sends one command for each', () => {
  const pack = [wolf('a', { healthRevision: 3 }), wolf('b', { wards: { damage: { fire: { resistant: true } } } }), wolf('c', { wards: { damage: { fire: { immune: true } } } })];
  expect(amounts(pack)).toEqual([7, 3, 0]);
  expect(damage(pack)[0]).toEqual({ type: 'health', id: 'a', revision: 3, change: { kind: 'damage', amount: 7, raw: 7, types: ['fire'] }, showDamage: true });
  expect(amounts(pack, { half: true })).toEqual([3, 1, 0]);
  expect(amounts(pack, { type: null })).toEqual([7, 7, 7]);
  expect(amounts(pack, { kind: 'heal', half: true })).toEqual([7, 7, 7]);
  expect(amounts([wolf('d', { health: undefined }), pack[0]!])).toEqual([7]);
  expect(guardsOf([pack[1]!])).toEqual({ fire: 'resist' });
  expect(guardsOf(pack)).toEqual({});
  const hero = { ...pack[1]!, kind: 'hero' as const };
  expect(damage([hero], { half: true })[0]).toMatchObject({ change: { amount: 1, raw: 3, types: ['fire'] } });
  expect(damage([hero], { type: null })[0]).toMatchObject({ change: { amount: 7 } });
});

it('heals the dead last, so that the refusal of the server keeps nobody else from it', () => {
  const dead = wolf('Тор', { kind: 'hero', health: { current: 0, max: 9, temp: 0 }, deathSaves: { ok: 0, fail: 3 } });
  expect(healthCommands(table([]), [dead, wolf('a')], { kind: 'heal', amount: 4, type: null, half: false }).map(cmd => 'id' in cmd && cmd.id)).toEqual(['a', 'Тор']);
});

const since = { round: 0, turn: '', n: 0 };
const poisoned: ActiveEffect = { ...condition('poisoned'), uid: 'p', on: 'a', from: 'b', power: 0, since };

it('adds a state to whoever lacks it and ends it for everybody', () => {
  const pack = [wolf('a', { effects: [poisoned] }), wolf('b')], view = table(pack);
  const state = (tokens: Token[]) => conditionsView(view, tokens).find(c => c.id === 'poisoned');
  expect(state(pack)).toMatchObject({ on: 'mixed' });
  expect(state([pack[0]!])).toMatchObject({ on: true, source: 'b', term: 'manual' });
  expect(conditionCommands(view, pack, 'poisoned', { on: true })).toEqual([{ type: 'effect', change: { kind: 'add', targets: ['b'], what: { condition: 'poisoned' } } }]);
  expect(conditionCommands(view, pack, 'poisoned', { on: false })).toEqual([{ type: 'effect', change: { kind: 'end', uids: ['p'] } }]);
  // Another term takes the place of the former one and keeps the source.
  expect(conditionCommands(view, [pack[0]!], 'poisoned', { on: true, term: 'minute' })).toEqual([{ type: 'effect', change: { kind: 'end', uids: ['p'] } },
    { type: 'effect', change: { kind: 'add', targets: ['a'], what: { condition: 'poisoned' }, from: 'b', until: [{ minutes: 1 }] } }]);
  expect(conditionCommands(view, [pack[1]!], 'poisoned', { on: true, term: 'sourceEnd' })).toBe('Нужен источник');
  expect(conditionCommands(view, pack, 'exhaustion', { on: true, level: 2 })).toEqual([{ type: 'effect', change: { kind: 'add', targets: ['a', 'b'], what: { exhaustion: 2 } } }]);
});

it('keeps the other settings of the card when the hit points are shown to the players', () => {
  const pack = [wolf('a', { reveal: { name: false, ac: true }, revealRevision: 2 }), wolf('b', { hidden: true })], view = table(pack);
  expect(flagsOf(view, pack)).toEqual({ visible: 'mixed', health: false, defeated: false });
  expect(flagCommands(view, [pack[0]!], 'health', true)).toEqual([{ type: 'reveal', id: 'a', revision: 2, reveal: { name: false, ac: true, health: 'bar' } }]);
  expect(flagCommands(view, pack, 'visible', true)).toEqual([{ type: 'hide', id: 'b', hidden: false }]);
});

it('tells which heroes strike by themselves at those who leave, and only of heroes', () => {
  const ready = wolf('Мира', { kind: 'hero', chase: 'auto' }), asked = wolf('Тор', { kind: 'hero', chase: 'ask' }), view = table([ready, asked]);
  expect([flagsOf(view, [ready, asked]).auto, flagsOf(view, [ready]).auto, flagsOf(view, [asked]).auto]).toEqual(['mixed', true, false]);
  expect(flagCommands(view, [ready, asked], 'auto', true)).toEqual([{ type: 'habit', id: 'Тор', chase: 'auto' }]);
  expect(flagsOf(view, [ready, wolf('a')])).not.toHaveProperty('auto');
});

it('puts the panel beside the figure and turns it over at the journal', () => {
  const room = { left: 10, top: 112, right: 1100, bottom: 650 }, size = { width: 328, height: 400 };
  const at = (left: number, top: number) => placeBeside({ left, top, right: left + 50, bottom: top + 50 }, size, room);
  expect(at(300, 200)).toEqual({ x: 362, y: 200 });
  expect(at(900, 600)).toEqual({ x: 560, y: 250 });
  expect(at(-200, 0)).toEqual({ x: 10, y: 112 });
});

it('names only the figure and the cell of a push', () => {
  expect(pushCommand(wolf('wolf'), { x: 5, y: 2 })).toEqual({ type: 'push', id: 'wolf', at: { x: 5, y: 2 } });
});
