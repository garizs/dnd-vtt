import { condition, exhaustionLevel } from '@garizs/dnd-core/active';
import type { ActiveEffect } from '@garizs/dnd-core/mechanic';
import { expect, it } from 'vitest';
import { fromFlags } from '@vtt/shared/table/effects.ts';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { marked } from './effect-fixture.ts';
import { faceOf, fateOf, healthOf, marksOf, nameOf, seatsOf, spot, tokenView, unitOf } from './battle-model.ts';

const none = new Map<string, string>();
const mob = (name: string, more: Partial<Token> = {}): Token =>
  ({ id: name, name, kind: 'mob', portrait: null, color: colors[4], x: 3, y: 2, ...more });
const hero = (name: string, more: Partial<Token> = {}): Token => ({ ...mob(name), kind: 'hero', color: colors[0], ...more });
const view = (tokens: Token[], more: Partial<View> = {}): View => ({ tokens, map: null, turn: null, ...more });
const master = { fogRevision: 0 };
const fight = (tokens: Token[]) => ({ initiative: { order: tokens.map(t => t.id), round: 2, revision: 1 } });
const effect = (more: Partial<ActiveEffect> & Pick<ActiveEffect, 'on' | 'uid'>): ActiveEffect =>
  ({ key: 'surprised', name: 'Застигнут врасплох', art: 'condition:surprised', mods: [], conditions: [], until: [], power: 0, since: { round: 0, turn: '', n: 0 }, ...more });

it('splits off the number of a copy, up to three digits', () => {
  expect(nameOf(mob('Волк 2'))).toEqual({ name: 'Волк', tag: '2' });
  expect(nameOf(mob('Волк'))).toEqual({ name: 'Волк' });
  expect(nameOf(mob('Дозор 1000'))).toEqual({ name: 'Дозор 1000' });
  expect(nameOf(hero('Страж 7'))).toEqual({ name: 'Страж 7' });
});

it('takes the own picture first, then the drawing, then the class', () => {
  const wolf = mob('Волк', { portrait: 'hash', art: 'beast:wolf' });
  expect(faceOf(wolf, new Map([['hash', 'data:face']]))).toMatchObject({ image: 'data:face', art: 'beast:wolf' });
  expect(faceOf(wolf, none)).not.toHaveProperty('image');
  const lada = hero('Лада', { figure: { size: 'medium', side: 'party', facing: 0, emblem: 'cleric' } });
  expect(faceOf(lada, none)).toMatchObject({ art: 'badge:cleric', side: 'party' });
  expect(faceOf(hero('Лев'), none)).not.toHaveProperty('art');
});

it('gives the hit points of an enemy only as far as the server has opened them', () => {
  const wolf = mob('Волк', { health: { current: 5, max: 11, temp: 0 } }), scene = view([wolf], { self: 'Лада', ...fight([wolf]) });
  expect(tokenView(scene, wolf, none)).not.toHaveProperty('health');
  expect(seatsOf(scene, none)[0]).not.toHaveProperty('health');
  expect(healthOf({ ...scene, ...master }, wolf)).toEqual({ kind: 'exact', current: 5, max: 11 });
  const open = (hp: NonNullable<Token['enemy']>['hp']) => healthOf(scene, mob('Волк', { enemy: { hp } }));
  expect(open({ mode: 'bar', percent: 40 })).toEqual({ kind: 'share', share: .4 });
  expect(open({ mode: 'exact', current: 5, max: 11 })).toEqual({ kind: 'exact', current: 5, max: 11 });
  expect(open({ mode: 'status', value: 'wounded' })).toEqual({ kind: 'words', text: 'Ранен' });
  const lada = hero('Лада', { health: { current: 7, max: 20, temp: 4 } });
  expect(healthOf(scene, lada)).toEqual({ kind: 'exact', current: 7, max: 20, temp: 4 });
  expect(healthOf({ ...scene, self: 'Лев' }, lada)).toBeUndefined();
  expect(healthOf({ ...scene, ...master }, hero('Лев', { health: { current: 0, max: 0, temp: 0 } }))).toBeUndefined();
});

it('tells the fallen, the stable and the dead apart', () => {
  const down = { health: { current: 0, max: 20, temp: 0 } };
  expect(fateOf(hero('Лада', { ...down, deathSaves: { ok: 3, fail: 0 } }))).toBe('stable');
  expect(fateOf(hero('Лада', { ...down, deathSaves: { ok: 1, fail: 2 } }))).toBe('down');
  expect(fateOf(hero('Лада', { ...down, deathSaves: { ok: 0, fail: 3 } }))).toBe('dead');
  expect(fateOf(hero('Лада', { ...down, raging: 'deathless' }))).toBe('alive');
  expect(fateOf(mob('Волк', { defeated: true }))).toBe('dead');
  expect(fateOf(mob('Волк', down))).toBe('alive');
  // The television receives no hit points of a hero.
  const seen = hero('Лада', { states: ['unconscious'] });
  expect(fateOf(seen)).toBe('down');
  expect(marksOf(seen)).toEqual([]);
  const helped = hero('Лада', { states: ['unconscious'], stable: true });
  expect([fateOf(helped), marksOf(helped)]).toEqual(['stable', []]);
  expect(fateOf(mob('Волк', { states: ['unconscious'] }))).toBe('alive');
});

// Р-4: everybody sees the states. What a hero has on besides them is known to the owner and the GM.
it('shows a rage and what a hero has switched on to the owner and the GM, on the figure, in the queue and in the card', () => {
  const song = { art: 'feature:bladesinging-bladesong', name: 'Песнь клинка' }, prone = { art: 'condition:prone', name: 'Лёжа' };
  const laid = marked('skill:rage', { uid: 'r', on: 'Мира' }), rage = { art: laid.art, name: 'Ярость' };
  const mira = hero('Мира', { effects: [laid, marked('condition:prone', { uid: 'p', on: 'Мира' })] });
  const labels = [{ ...song, detail: 'осталось 1 мин', mark: true as const }, { name: 'Дрожащая ладонь', art: 'feature:quivering-palm' }, { name: 'С эффектами' }];
  const heroCards = { 'Мира': { effectLabels: labels } } as unknown as View['heroCards'];
  const gm = view([mira], { ...master, ...fight([mira]), heroCards }), phone = view([mira], { self: 'Мира', ...fight([mira]) });
  expect(tokenView(gm, mira, none).statuses!.map(({ art }) => art).sort()).toEqual([rage.art, song.art].sort());
  expect(tokenView(gm, mira, none).prone).toBe(true);
  expect(seatsOf(gm, none)[0]!.marks).toEqual(expect.arrayContaining([prone, expect.objectContaining(rage), { ...song, detail: 'осталось 1 мин' }]));
  expect(tokenView(phone, mira, none).statuses).toMatchObject([{ art: rage.art }]);
  expect(unitOf(phone, mira, none).marks).toEqual([prone, expect.objectContaining(rage)]);
  // The server gives everybody else only the states.
  const { effects: _, ...seen } = mira, other = view([{ ...seen, states: ['prone'] }], { self: 'Лев' });
  expect(tokenView(other, other.tokens[0]!, none)).not.toHaveProperty('statuses');
  expect(unitOf(other, other.tokens[0]!, none).marks).toEqual([prone]);
});

it('tells of a state and of the spell that has brought it with one sign', () => {
  const effect = (key: string, name: string, state: 'restrained' | 'prone') => ({ uid: key, key, name, art: 'condition:' + state, mods: [], conditions: [state], on: 'Волк', until: [{ leave: true }], since: { round: 1, turn: 'Волк', n: 1 } });
  const caught = mob('Волк', { effects: [effect('web', 'Опутан паутиной', 'restrained'), effect('grease', 'Сбитый с ног', 'prone')] as never }), gm = view([caught], master);
  expect(unitOf(gm, caught, none).marks!.map(mark => mark.name).sort()).toEqual(['Опутан паутиной', 'Сбитый с ног']);
  const { prone, statuses } = tokenView(gm, caught, none);
  expect([prone, statuses!.map(mark => mark.art)]).toEqual([true, ['condition:restrained']]);
});

it('draws the same states for the GM and for the players', () => {
  const effects = fromFlags('Волк', { prone: true, poisoned: true }), known = mob('Волк', { effects }), seen = mob('Волк', { states: ['poisoned', 'prone'] });
  const marks = [{ art: 'condition:prone', title: 'Лёжа' }, { art: 'condition:poisoned', title: 'Отравлен' }];
  expect(marksOf(known)).toEqual(marks);
  expect(marksOf(seen)).toEqual(marks);
  for (const token of [known, seen]) expect(tokenView(view([token]), token, none)).toMatchObject({ prone: true, statuses: [marks[1]] });
  const tired = mob('Волк', { effects: fromFlags('Волк', { exhaustion: 2 }) });
  expect(exhaustionLevel(tired.effects!, 'Волк')).toBe(2);
  expect(marksOf(tired)).toEqual([{ art: 'condition:exhaustion', title: 'Истощение 2' }]);
});

it('keeps the notes of the GM on the screen of the GM', () => {
  const wolf = mob('Волк', {
    hidden: true, stats: { ac: 13, note: '' }, actions: { action: null, bonus: false, reaction: true, revision: 0 },
    effects: [effect({ uid: 'a', on: 'Волк' }), effect({ ...condition('poisoned'), uid: 'b', on: 'Волк', key: 'hold', name: 'Удержание', art: 'spell:hold-person', concentration: 'b', conditions: [] })],
  });
  const prompts = [{ id: 'q', kind: 'save', to: 'Волк', label: 'Огненный шар', at: 0, choices: [] }];
  expect(unitOf(view([wolf], { ...master, prompts }), wolf, none)).toMatchObject({
    ac: 13, hidden: true, surprised: true, reaction: 'spent', concentration: { art: 'spell:hold-person', name: 'Удержание' },
    waiting: 'Ждём ответа: Огненный шар',
  });
  const seen = unitOf(view([wolf], { self: 'Лада', prompts }), wolf, none);
  for (const field of ['ac', 'hidden', 'surprised', 'reaction', 'concentration', 'waiting']) expect(seen).not.toHaveProperty(field);
  expect(unitOf(view([]), mob('Волк', { enemy: { ac: 13 } }), none)).toHaveProperty('ac', 13);
});

it('puts the figure where it stands, the tiny ones in quarters of a cell', () => {
  const figure = { side: 'enemy', facing: 90 } as const;
  const ogre = mob('Огр', { figure: { ...figure, size: 'large' } });
  expect(tokenView(view([ogre], { turn: 'Огр' }), ogre, none, { selected: true }))
    .toMatchObject({ at: { x: 3, y: 2 }, span: 2, facing: 90, active: true, selected: true, side: 'enemy' });
  expect(spot(ogre)).toEqual({ x: 4, y: 3 });
  expect(tokenView(view([]), mob('Волк'), none)).not.toHaveProperty('facing');
  const rats = [1, 2, 3].map(n => mob('Крыса ' + n, { figure: { ...figure, size: 'tiny' } }));
  expect(tokenView(view([rats[0]!]), rats[0]!, none)).toMatchObject({ at: { x: 3.25, y: 2.25 }, span: .5 });
  expect(rats.map(rat => tokenView(view(rats), rat, none).at)).toEqual([{ x: 3, y: 2 }, { x: 3.5, y: 2 }, { x: 3, y: 2.5 }]);
});

it('lists the seats in the order of the server, an unseen mob only as the turn of the GM', () => {
  const tokens = [hero('Лада'), mob('Волк 1')], scene = view(tokens, { ...fight([tokens[1]!, tokens[0]!]), turn: 'Лада' });
  expect(seatsOf(scene, none, id => ({ picked: id === 'Лада' }))).toMatchObject([
    { id: 'Волк 1', name: 'Волк', tag: '1', picked: false }, { id: 'Лада', now: true, picked: true }]);
  expect(seatsOf(scene, none)[0]).not.toHaveProperty('initiative');
  const seats = seatsOf({ ...scene, turn: null, masterTurn: true }, none);
  expect(seats).toHaveLength(3);
  expect(seats[0]).toEqual({ id: 'master', kind: 'master', name: '', color: '', now: true });
  expect(seats.filter(seat => seat.now)).toHaveLength(1);
  // The queue names nobody the recipient has not received.
  expect(seatsOf({ ...scene, tokens: [tokens[0]!] }, none).map(seat => seat.id)).toEqual(['Лада']);
});

it('shows the GM the results collected before the fight', () => {
  const tokens = [hero('Лада'), mob('Волк'), mob('Крыса')];
  const roll = (total: number) => ({ id: 'r' + total, total, kind: 'physical' as const });
  const initiativeCall = { id: 'c', revision: 1, bonuses: {}, entries: { Волк: roll(8), Крыса: roll(15) } };
  expect(seatsOf(view(tokens, { ...master, initiativeCall }), none).map(({ id, initiative }) => [id, initiative]))
    .toEqual([['Крыса', 15], ['Волк', 8], ['Лада', null]]);
  expect(seatsOf(view(tokens, { self: 'Лада', initiativeCall }), none)).toEqual([]);
});
