import { expect, it } from 'vitest';
import { command } from '@vtt/shared/table/protocol.ts';
import { laySpells } from './lay-book.ts';
import { chosen, found, isHeld, layCommand, type Lay } from './lay.ts';

const [a, b, priest] = ['a', 'b', 'c'].map(last => 'f0000000-0000-4000-8000-00000000000' + last) as [string, string, string];
const row = (key: string) => laySpells.find(spell => spell.key === key)!;
const lay = (key: string, more: Partial<Lay> = {}): Lay => ({ ...chosen({ spell: row(key) }, { targets: [a, b], from: priest, hidden: false }), ...more });
const mark = (state: string, more: Partial<Lay> = {}): Lay => ({ ...chosen({ state }, { targets: [a], from: null, hidden: false }), ...more });
const change = (one: Lay) => { const cmd = layCommand(one); return typeof cmd === 'string' ? cmd : cmd.type === 'effect' && cmd.change; };

it('lays a spell as printed, held by whoever casts', () => {
  expect(change(lay('bless'))).toEqual({ kind: 'add', targets: [a, b], what: { known: 'bless' }, from: priest, concentration: true });
  // A guest without a sheet has no number of his own, the GM types it. When and what is thrown the spell knows.
  expect(change(lay('hold-person', { dc: '13', hidden: true }))).toEqual({ kind: 'add', targets: [a, b], what: { known: 'hold-person' }, from: priest, concentration: true,
    save: { ability: 'wis', at: 'turnEnd', dc: 13 }, hidden: true });
  expect(change(lay('hold-person'))).not.toHaveProperty('save');
  // Nobody to hold it. Another term leaves the concentration to the GM.
  expect(change(lay('bless', { from: null }))).toEqual({ kind: 'add', targets: [a, b], what: { known: 'bless' } });
  expect(isHeld(lay('bless', { held: false }))).toBe(true);
  expect(change(lay('bless', { held: false, term: 'minute' }))).toEqual({ kind: 'add', targets: [a, b], what: { known: 'bless' }, from: priest, until: [{ minutes: 1 }] });
  expect(change(lay('aid', { slot: 4 }))).toMatchObject({ what: { known: 'aid', slot: 4 } });
});

it('lays a state with a source, a term and a save, and says what is missing', () => {
  expect(change(mark('poisoned', { from: b, term: 'minute', saving: true, ability: 'con', at: 'turnStart', dc: '11', held: true })))
    .toEqual({ kind: 'add', targets: [a], what: { condition: 'poisoned' }, from: b, until: [{ minutes: 1 }], concentration: true, save: { ability: 'con', at: 'turnStart', dc: 11 } });
  expect(change(mark('exhaustion', { level: 3, from: b }))).toEqual({ kind: 'add', targets: [a], what: { exhaustion: 3 } });
  expect(change(mark('prone', { targets: [] }))).toBe('Выберите цель');
  expect(change(mark('prone', { term: 'sourceEnd' }))).toBe('Срок идёт по ходу источника: выберите источник');
  expect(change(mark('frightened', { from: a }))).toBe('Источник: кто-то другой');
  for (const dc of ['', '0', '61']) expect(change(mark('prone', { saving: true, dc }))).toBe('Сложность от 1 до 60');
});

it('offers every spell once and makes a command of each', () => {
  expect(new Set(laySpells.map(({ key }) => key)).size).toBe(laySpells.length);
  expect(laySpells.length).toBeGreaterThan(200);
  for (const { key } of laySpells) expect(command.safeParse(layCommand(lay(key))).success, key).toBe(true);
  expect(found(laySpells, 'удерж лично').map(({ id }) => id)).toEqual(['hold-person']);
  expect(found(laySpells, 'hold per').map(({ id }) => id)).toEqual(['hold-person']);
});
