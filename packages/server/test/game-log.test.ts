import { answer, commandFor, play } from './battle-play.ts';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, defaultGrid, type Command } from '@vtt/shared/table/protocol.ts';
import { diff, revert, same, type Undo } from '../src/changes.ts';
import { recentSaves, thin } from '../src/journal.ts';
import type { Change } from '../src/revert.ts';
import { createTables } from '../src/schema.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

// Натуральная единица промахивается при любой прибавке, а здесь удар обязан попасть.
vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: (min: number, max: number) => crypto.randomInt(max === 21 ? Math.max(min, 2) : min, max) };
});

type Client = Awaited<ReturnType<typeof connect>>;
const token = (client: Client, id: string) => client.view.tokens.find(t => t.id === id)!;
const undo = (gm: Client, id = gm.view.undo!.id) => gm.send({ type: 'undo', id });
const entry = (gm: Client, cause: string) => gm.view.log!.findLast(e => !e.undone && e.cause === cause)!;
const goblin = { type: 'add', name: 'Гоблин', speed: 30, color: colors[1], hp: 20, ac: 12, hidden: false, note: '', reach: 5 } as const;

const stats = { str: 0, dex: 1, con: 2, int: 4, wis: 0, cha: 1 };
const profile: HeroProfile = {
  version: 1, characterId: 'mira', name: 'Мира', level: 5, ac: 14, speed: 30, initiative: 1, hp: { current: 24, max: 27, temp: 0 },
  slots: { max: [4, 3, 2, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) }, pact: null, attacksPerAction: 1,
  resources: [{ id: 'reserve', max: 2, used: 0, reset: 'long', unlimited: false }], abilities: [], concentration: null,
  inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 10, pp: 0 }, xp: 100,
  attacks: [{ id: 'bow', toHit: 90, critFrom: 20, offHand: false, range: { normal: 80, long: 320 }, damageType: 'piercing', damage: '3' }],
  spells: [{ id: 'haste', classId: 'wizard', resourceId: null, level: 3, economy: 'action', concentration: true, save: null,
    attack: null, fixedSlot: null, feature: null, ritual: false, ritualOnly: false }],
  checks: stats, saves: stats, skills: {
    acrobatics: 1, 'animal-handling': 0, arcana: 4, athletics: 0, deception: 1, history: 4, insight: 0, intimidation: 1,
    investigation: 4, medicine: 0, nature: 4, perception: 0, performance: 1, persuasion: 1, religion: 4, 'sleight-of-hand': 1,
    stealth: 1, survival: 0 },
};

async function fight(path?: string) {
  const table = await setup(path);
  const { gm, player, code } = table;
  const seat = ack(await player.send({ type: 'join', code, name: 'Мира', speed: 30, color: colors[0], profile }));
  const mira = seat.id!;
  const [a, b] = [ack(await gm.send({ ...goblin, at: { x: 8, y: 4 } })).id!, ack(await gm.send({ ...goblin, name: 'Второй', at: { x: 8, y: 6 } })).id!];
  ack(await gm.send({ type: 'turn', id: mira }));
  const context = gm.view.locationId!;
  const health = (id: string, change: Extract<Command, { type: 'health' }>['change']) =>
    gm.send({ type: 'health', id, revision: token(gm, id).healthRevision ?? 0, change });
  const shoot = (target: string, from = player) => play(from, mira, 'bow', { targets: [target] });
  const advance = (id: string) => gm.send({ type: 'advance', id, revision: gm.view.initiative!.revision });
  return { ...table, key: seat.key!, gmKey: table.key, mira, a, b, context, health, shoot, advance };
}

// The spec's main condition: any entry, after a restart, after somebody else's act, without erasing later damage.
it('returns a strike by its difference after a restart, later damage, somebody else\'s turn and another undo', async () => {
  const file = database();
  const { app, gm, mira, a, b, shoot, health, advance, key } = await fight(file);
  ack(await shoot(a));
  const strike = entry(gm, 'battle');
  expect(strike).toMatchObject({ kind: 'fight', by: mira, actor: mira, name: 'Мира', round: 1, outcome: { id: strike.id } });
  const dealt = strike.outcome!.results[0]!.applied!;
  expect(token(gm, a).health!.current).toBe(20 - dealt);
  ack(await health(a, { kind: 'damage', amount: 5 }));
  const later = entry(gm, 'health');
  ack(await health(b, { kind: 'damage', amount: 2 }));
  ack(await advance(mira));
  await app.close();

  const next = await setup(file);
  ack(await next.player.send({ type: 'login', key }));
  expect(next.gm.view.log!.map(e => e.id)).toContain(strike.id);
  expect(ack(await undo(next.gm, strike.id)).kept).toBeUndefined();
  expect(token(next.gm, a).health!.current).toBe(15);
  expect(token(next.gm, b).health!.current).toBe(18);
  expect(token(next.player, mira).actions?.action).toBeNull();
  const taken = next.gm.view.log!.at(-1)!;
  expect(taken).toMatchObject({ cause: 'undo', undoes: strike.id, by: 'gm', title: 'Отмена · Действие', outcome: { undone: true } });
  expect(next.gm.view.log!.find(e => e.id === strike.id)?.undone).toBe(true);
  expect(await undo(next.gm, strike.id)).toMatchObject({ reason: 'stale' });
  ack(await undo(next.gm, later.id));
  expect(token(next.gm, a).health!.current).toBe(20);
  // Taking back the undo repeats the strike, once.
  ack(await undo(next.gm, taken.id));
  expect(token(next.gm, a).health!.current).toBe(20 - dealt);
  expect(next.gm.view.log!.find(e => e.id === strike.id)?.undone).toBeUndefined();
  for (const client of [next.player, next.tv]) {
    for (const secret of ['"log"', taken.id, '"undoes"']) expect(JSON.stringify(client.traffic)).not.toContain(secret);
  }
  // Whoever struck hears that it is taken back, and nothing about what it had done.
  expect(JSON.stringify(next.tv.traffic)).not.toContain(strike.id);
  expect(next.player.traffic.flatMap(frame => frame.type === 'view' && frame.view.outcome || [])).toEqual([{ id: strike.id, actor: mira, label: strike.outcome!.label, results: [], undone: true }]);
});

it('Закрытый выстрел мастера за героя не раскрывается владельцу и ТВ при отмене', async () => {
  const { gm, mira, a, player, tv } = await fight();
  ack(await gm.send({ ...commandFor(gm, mira, 'bow', { targets: [a] }), private: true }));
  const shot = entry(gm, 'battle');
  expect(shot).toMatchObject({ by: 'gm', actor: mira, outcome: { id: shot.id, secret: true } });
  expect(token(player, mira).actions?.action).not.toBeNull();
  ack(await undo(gm, shot.id));
  expect(gm.view.outcome).toMatchObject({ id: shot.id, undone: true });
  expect(token(gm, a).health!.current).toBe(20);
  expect(token(player, mira).actions?.action).toBeNull();
  for (const peer of [player, tv]) expect(JSON.stringify(peer.traffic)).not.toContain(shot.id);
});

it('returns the price only until the creature acts again, and says so', async () => {
  const { gm, player, mira, b, shoot, advance, context } = await fight();
  const cast = () => play(player, mira, 'haste', { targets: [mira], slot: 3 });
  const third = () => token(gm, mira).slots!.levels.find(row => row.level === 3)!.current;
  ack(await cast());
  const spell = entry(gm, 'battle');
  expect(third()).toBe(1);
  expect(player.view.sheet?.concentration).toMatchObject({ id: 'haste' });
  // Walking afterwards spends something else, so the slot still returns.
  ack(await player.send({ type: 'move', id: mira, turn: mira, context, from: { x: 2, y: 4 }, at: { x: 3, y: 4 } }));
  ack(await undo(gm, spell.id));
  expect(third()).toBe(2);
  expect(player.view.sheet?.concentration).toBeNull();
  expect(token(player, mira)).toMatchObject({ x: 3, y: 4, movement: { spent: 5 }, actions: { action: null } });
  expect(gm.view.prompts).toBeUndefined();

  ack(await cast());
  const again = entry(gm, 'battle');
  do ack(await advance(gm.view.turn!)); while (gm.view.turn !== mira);
  ack(await shoot(b));
  const { kept } = ack(await undo(gm, again.id));
  expect(kept).toEqual(['Мира: потраченное не вернулось, после этого были новые действия']);
  expect(third()).toBe(1);
  expect(player.view.sheet?.concentration).toBeNull();
  expect(gm.view.log!.at(-1)!.kept).toEqual(kept);
});

// PHB RU p. 197: one saving throw a turn, at its start. It belongs to the change of turn and is taken back with it.
it('takes back the step of a hero before the turn it was made in, and the throw together with the turn', async () => {
  const { gm, player, mira, health, advance, context } = await fight(), marks = () => player.view.sheet!.deathSaves ?? { ok: 0, fail: 0 };
  const around = async () => { do ack(await advance(gm.view.turn!)); while (gm.view.turn !== mira && !gm.view.prompts?.length); };
  await around();
  ack(await player.send({ type: 'move', id: mira, turn: mira, context, from: { x: 2, y: 4 }, at: { x: 3, y: 4 } }));
  ack(await undo(gm));
  expect([token(gm, mira).x, gm.view.turn]).toEqual([2, mira]);
  ack(await advance(mira));
  ack(await health(mira, { kind: 'damage', amount: 30 }));
  ack(await player.send({ type: 'habit', id: mira, dice: 'hand' }));
  await around();
  ack(await answer(player, 'roll', { roll: { by: 'hand', faces: [12] } }));
  expect(marks()).toEqual({ ok: 1, fail: 0 });
  expect(await player.send({ type: 'health', id: mira, revision: token(player, mira).healthRevision ?? 0, change: { kind: 'deathSave' } }))
    .toMatchObject({ type: 'reject', reason: 'deathSave' });
  expect(gm.view.undo!.id).toBe(entry(gm, 'advance').id);
  ack(await undo(gm));
  expect([gm.view.turn === mira, marks()]).toEqual([false, { ok: 0, fail: 0 }]);
});

it('raises a fallen hero with everything the blow has taken, and keeps the fall when the blow stays', async () => {
  const { gm, player, mira, health } = await fight();
  ack(await play(player, mira, 'haste', { targets: [mira], slot: 3 }));
  ack(await player.send({ type: 'habit', id: mira, dice: 'hand' }));
  ack(await health(mira, { kind: 'damage', amount: 4 }));
  ack(await answer(player, 'roll', { roll:{ by:'hand', faces:[18] } }));
  expect(player.view.sheet?.concentration).toMatchObject({ id: 'haste' });
  const light = entry(gm, 'health');
  ack(await health(mira, { kind: 'damage', amount: 30 }));
  const heavy = entry(gm, 'health');
  expect(token(player, mira).health!.current).toBe(0);
  ack(await health(mira, { kind: 'damage', amount: 1 }));
  expect(player.view.sheet).toMatchObject({ deathSaves: { fail: 1 }, concentration: null });
  ack(await undo(gm, heavy.id));
  expect(token(player, mira).health!.current).toBe(20);
  expect(player.view.sheet?.deathSaves).toBeUndefined();
  expect(player.view.sheet?.concentration).toMatchObject({ id: 'haste' });
  ack(await undo(gm, light.id));
  expect(token(player, mira).health!.current).toBe(24);
  ack(await player.send({ type: 'habit', id: mira, dice: 'table' }));
  ack(await health(mira, { kind: 'heal', amount: 3 }));
  ack(await health(mira, { kind: 'damage', amount: 26 }));
  ack(await undo(gm, gm.view.log!.filter(e => e.cause === 'health').at(-2)!.id));
  expect(token(player, mira).health!.current).toBe(0);
  expect(player.view.sheet?.deathSaves).toEqual({ ok: 0, fail: 0 });
});

it('takes back one stroke of the brush, a wall, a door, fog and a label among later ones', async () => {
  const { gm, context } = await fight();
  const terrain = (change: Extract<Command, { type: 'terrain' }>['change']) => gm.send({ type: 'terrain', context,
    revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision!, change });
  const doors = () => gm.view.terrain!.walls.filter(w => w.kind === 'door').map(w => w.closed);
  const fogged = (x: number) => gm.send({ type: 'fog', context, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!,
    mask: paintFog(gm.view.fog ?? fillFog(defaultGrid, true), defaultGrid, { kind: 'brush', points: [{ x, y: 8 }], radius: 0 }, false) });
  const last = () => gm.view.log!.at(-1)!.id;

  ack(await terrain({ kind: 'brush', points: [{ x: 4, y: 1 }, { x: 5, y: 1 }], radius: 0, difficult: true }));
  const first = last(), painted = gm.view.terrain!.difficult;
  expect(gm.view.log!.at(-1)).toMatchObject({ title: 'Изменение трудной местности', label: 'изменение трудной местности' });
  ack(await terrain({ kind: 'draw', material: 'wall', points: [{ x: 12, y: 0 }, { x: 12, y: 9 }] }));
  const wall = last();
  ack(await terrain({ kind: 'draw', material: 'wall', points: [{ x: 14, y: 0 }, { x: 14, y: 5 }] }));
  ack(await terrain({ kind: 'brush', points: [{ x: 7, y: 1 }], radius: 0, difficult: true }));
  const second = last();
  ack(await undo(gm, first));
  expect(gm.view.terrain!.difficult).not.toBe(painted);
  ack(await undo(gm, second));
  expect(gm.view.terrain!.difficult).toBeUndefined();
  ack(await undo(gm, wall));
  expect(gm.view.terrain!.walls).toEqual([{ kind: 'wall', from: { x: 14, y: 0 }, to: { x: 14, y: 5 } }]);

  ack(await terrain({ kind: 'draw', material: 'door', closed: true, points: [{ x: 14, y: 2 }, { x: 14, y: 3 }] }));
  const doorway = last();
  ack(await terrain({ kind: 'edit', index: gm.view.terrain!.walls.findIndex(w => w.kind === 'door'), material: 'door', closed: false }));
  const opened = last();
  expect(doors()).toEqual([false]);
  ack(await terrain({ kind: 'draw', material: 'wall', points: [{ x: 1, y: 7 }, { x: 3, y: 7 }] }));
  ack(await undo(gm, opened));
  expect(doors()).toEqual([true]);
  ack(await undo(gm, doorway));
  expect(gm.view.terrain!.walls).toHaveLength(2);

  ack(await fogged(1));
  const dark = last();
  ack(await fogged(3));
  const other = last();
  ack(await undo(gm, dark));
  ack(await undo(gm, other));
  expect(gm.view.fog).toBeUndefined();
  const mark = { x: 0, y: 1, kind: 'door' as const, label: 'Люк', note: '', revealed: false };
  ack(await gm.send({ type: 'mark', context, revision: 0, mapRevision: gm.view.mapRevision!, change: { from: null, mark } }));
  const label = last();
  ack(await gm.send({ type: 'mark', context, revision: 1, mapRevision: gm.view.mapRevision!, change: { from: null, mark: { ...mark, y: 2 } } }));
  ack(await undo(gm, label));
  expect(gm.view.marks).toEqual([{ ...mark, y: 2 }]);
});

it('moves a figure back unless the cell is taken or the figure has moved on, and returns an award already half spent', async () => {
  const { gm, player, tv, mira, a, b, context } = await fight();
  const drag = (id: string, x: number, y: number) => gm.send({ type: 'move', id, turn: gm.view.turn, context, relocate: true,
    from: { x: token(gm, id).x, y: token(gm, id).y }, at: { x, y } });
  ack(await drag(a, 10, 1));
  const away = entry(gm, 'move');
  ack(await drag(b, 8, 4));
  expect(await undo(gm, away.id)).toEqual({ type: 'reject', reason: 'stale', kept: ['Гоблин: клетка занята, фигура осталась на месте'] });
  ack(await drag(b, 8, 6));
  ack(await undo(gm, away.id));
  expect(token(tv, a)).toMatchObject({ x: 8, y: 4 });
  ack(await drag(a, 9, 1));
  const step = entry(gm, 'move');
  ack(await drag(a, 10, 1));
  expect(await undo(gm, step.id)).toMatchObject({ reason: 'stale', kept: ['Гоблин: место изменили позже'] });

  ack(await gm.send({ type: 'reward', id: mira, revision: gm.view.heroCards![mira]!.revision!, xp: 50, gp: 30 }));
  const award = entry(gm, 'reward');
  const sheet = () => player.view.sheet!;
  ack(await player.send({ type: 'inventory', id: mira, revision: sheet().revision, inventory: [], money: { ...sheet().money!, gp: 25 } }));
  expect(ack(await undo(gm, award.id)).kept).toEqual(['Мира: часть награды уже потрачена, вернулось не всё']);
  expect(sheet()).toMatchObject({ xp: 100, money: { gp: 0 } });
  ack(await undo(gm, entry(gm, 'inventory').id));
  expect(sheet().money!.gp).toBe(15);
});

it('brings back a removed creature with its place in the queue and never deletes one that has joined the fight', async () => {
  const { gm, a, b, health, mira, advance } = await fight();
  const order = gm.view.initiative!.order;
  ack(await health(a, { kind: 'damage', amount: 3 }));
  ack(await gm.send({ type: 'remove', id: a }));
  const gone = entry(gm, 'remove');
  ack(await health(b, { kind: 'damage', amount: 1 }));
  ack(await advance(mira));
  ack(await undo(gm, gone.id));
  expect(token(gm, a)).toMatchObject({ x: 8, y: 4, health: { current: 17 } });
  expect(gm.view.initiative!.order).toEqual(order);
  const added = gm.view.log!.filter(e => e.cause === 'add').at(-1)!;
  expect(await undo(gm, added.id)).toMatchObject({ reason: 'stale', kept: ['Второй: уже в игре, уберите фигуру отдельно'] });
  // The turn has moved on, so the start of the fight stays, and the GM is told why.
  expect(await undo(gm, entry(gm, 'turn').id)).toMatchObject({ kept: ['Ход уже ушёл дальше, очередь осталась как есть'] });
});

it('names what has been done to the fight, in the journal, in its undo and in the list of saves', async () => {
  const { gm, a, app, gmKey } = await fight(database());
  const last = () => { const { title, label } = gm.view.log!.at(-1)!; return [title, label]; };
  const turn = async (id: string | null, more: object = {}) => { ack(await gm.send({ type: 'turn', id, ...more })); return last(); };
  expect(entry(gm, 'turn')).toMatchObject({ title: 'Начало боя', label: 'начало боя' });
  expect(await turn(a)).toEqual(['Переход хода', 'переход хода']);
  ack(await gm.send({ type: 'move', id: a, turn: a, from: { x: 8, y: 4 }, at: { x: 9, y: 4 } }));
  expect(await turn(a)).toEqual(['Новый ход', 'новый ход']);
  expect(await turn(null, { verdict: 'victory' })).toEqual(['Конец боя', 'конец боя']);
  const steps = await app.inject({ url: '/api/table/saves/steps?game=home', headers: { authorization: 'Bearer ' + gmKey } });
  expect(steps.json()[0]).toMatchObject({ title: 'Конец боя' });
  ack(await undo(gm));
  expect(last()[0]).toBe('Отмена · Конец боя');
});

it('lets a location, its order and what the group sees return, but not a location somebody already uses', async () => {
  const { gm, tv, context } = await fight();
  const cave = ack(await gm.send({ type: 'createScene', name: 'Пещера', music: null })).id!;
  const made = entry(gm, 'createScene');
  ack(await gm.send({ ...goblin, name: 'Сторож', at: { x: 1, y: 1 } }));
  ack(await gm.send({ type: 'showScene', id: cave }));
  const shown = entry(gm, 'showScene');
  expect(await undo(gm, made.id)).toMatchObject({ kept: ['Сцену «Пещера» уже используют'] });
  ack(await gm.send({ type: 'curtain', closed: true }));
  ack(await undo(gm));
  expect(tv.view).toMatchObject({ locationId: cave });
  ack(await undo(gm, shown.id));
  expect(tv.view.locationId).toBe(context);
  ack(await gm.send({ type: 'reorderScene', before: context, after: cave }));
  ack(await undo(gm));
  expect(gm.view.locations!.map(l => l.id)).toEqual([context, cave]);
  ack(await gm.send({ type: 'deleteScene', id: cave }));
  ack(await undo(gm));
  expect(gm.view.locations!.map(l => l.id)).toEqual([context, cave]);
});

it('explains what cannot be undone and serves older entries to the GM only', async () => {
  const { app, gm, player, gmKey, a, health } = await fight();
  ack(await player.send({ type: 'roll', visibility: 'gm', roll: { kind: 'physical', total: 12, formula: '1d20', mode: 'normal' } }));
  expect(entry(gm, 'roll')).toMatchObject({ locked: 'Бросок ничего не менял.', roll: { total: 12 } });
  expect(entry(gm, 'join').locked).toContain('Доступ игрока');
  expect(await undo(gm, entry(gm, 'join').id)).toEqual({ type: 'reject', reason: 'stale' });
  for (let n = 0; n < 25; n++) ack(await health(a, { kind: 'temp', amount: n + 1 }));
  expect(gm.view.log).toHaveLength(20);
  const page = (before?: number, auth = gmKey) => app.inject({ url: '/api/table/log' + (before ? '?before=' + before : ''), headers: { authorization: 'Bearer ' + auth } });
  const older = (await page(gm.view.log![0]!.n)).json();
  expect(older.at(-1).n).toBe(gm.view.log![0]!.n - 1);
  expect(older[0]).toMatchObject({ cause: 'join', name: 'Мира' });
  expect((await page(undefined, gm.view.displayKey!)).statusCode).toBe(403);
});

it('keeps the last 200 saves, and the marked ones', () => {
  const db = new DatabaseSync(':memory:');
  createTables(db);
  const insert = db.prepare('INSERT INTO journal (action, snapshot) VALUES (?, ?)');
  for (let n = 1; n <= 1000; n++) insert.run('move', '{}');
  db.exec("INSERT INTO marks (row, kind, at) VALUES (20, 'fight', 0)");
  while (thin(db));
  const ids = db.prepare('SELECT id FROM journal ORDER BY id').all().map(row => Number(row.id));
  expect(ids.filter(id => id <= 1000 - recentSaves)).toEqual([20]);
  expect(ids.filter(id => id > 1000 - recentSaves)).toHaveLength(recentSaves);
  insert.run('move', '{}');
  expect(db.prepare('SELECT max(id) AS n FROM journal').get()?.n).toBe(1001);
  db.close();
});

// Undoing right after an edit restores exactly what was, whatever the shape.
it('reverts any patch to the value before it and leaves unrelated later edits alone', () => {
  const calm = { later() { throw Error('later'); }, short() { throw Error('short'); }, refund: () => true };
  const cases: [Undo, unknown, unknown][] = [
    ['value', undefined, { a: 1 }], ['value', 'x', undefined], ['amount', 10, 3], ['list', [1, 2, 3], [1, 3, 4]], ['list', undefined, [5]],
    [{ mask: true }, undefined, 'ff0f'], [{ mask: false }, '00f0', undefined], [{ record: 'value' }, { a: 1, b: 2 }, { b: 3, c: 4 }],
    [{ record: 'value', optional: true }, undefined, { a: 1 }], [{ rows: r => r.id }, [{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 3 }]],
    [{ rows: r => r.id, parts: { n: { cost: 'value' } } }, [{ id: 1, n: 1 }], [{ id: 1, n: 0 }]],
    [{ parts: { a: 'amount', b: 'value' } }, { a: 5, b: 1 }, { a: 7, b: 1 }], [{ parts: { a: 'amount' } }, undefined, { a: 7 }],
  ];
  for (const [how, from, to] of cases) {
    const patch = JSON.parse(JSON.stringify(diff(how, from, to)));
    const back = revert(how, to, patch, calm);
    const empty = Array.isArray(back) && !back.length || typeof back === 'string' && /^(f+|0+)$/.test(back);
    expect(same(back, from) || (from === undefined && empty)).toBe(true);
    expect(diff(how, to, structuredClone(to))).toBeUndefined();
  }
  const list = diff('list', ['a', 'b'], ['a', 'c'])!;
  expect(revert('list', ['z', 'a', 'c', 'd'], list, calm)).toEqual(['z', 'b', 'a', 'd']);
});

// Бой сохраняет изменения текущих чисел в листе, а заклинания заменяются при отдыхе.
it('records changed sheet numbers in play and changes the spell list on a rest', async () => {
  const file = database();
  const { app, gm, player, mira, a, context, shoot, health, advance } = await fight(file);
  ack(await shoot(a));
  ack(await health(mira, { kind: 'damage', amount: 3 }));
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [mira], what: { exhaustion: 4 } } }));
  ack(await player.send({ type: 'slots', id: mira, revision: token(player, mira).slots!.revision, change: { kind: 'spend', level: 1 } }));
  ack(await advance(mira));
  ack(await gm.send({ type: 'turn', id: null }));
  ack(await player.send({ type: 'adjust', id: mira, context, revision: player.view.sheet!.revision, change: { kind: 'counter', resource: 'reserve', delta: 1 } }));
  ack(await gm.send({ type: 'reward', id: mira, revision: player.view.sheet!.revision, xp: 5, gp: 1 }));
  ack(await gm.send({ type: 'time', minutes: 30 }));
  ack(await player.send({ type: 'rest', id: mira, change: { kind: 'call', what: 'long' } }));
  const { sheet, rest } = player.view, me = token(player, mira);
  const spells = profile.spells.map(s => ({ ...s, id: 'fly' }));
  ack(await player.send({ type: 'rest', id: mira, change: { kind: 'result', rest: rest!.id, done: true, result: { own: '{}',
    base: { sheet: sheet!.revision, health: me.healthRevision ?? 0, slots: me.slots!.revision },
    profile: { ...profile, spells, travel: { walk: 30, conditions: { exhaustion: 3 } }, speed: 15, hp: { current: 27, max: 27, temp: 0 } } } } }));
  expect(player.view.rest!.phase).toBe('over');
  await app.close();
  const db = new DatabaseSync(file);
  const fields = (where: string) => new Set(db.prepare('SELECT event, changes FROM log').all().filter(row => (JSON.parse(String(row.event)).cause === 'rest') === (where === 'rest'))
    .flatMap(row => (JSON.parse(String(row.changes ?? '[]')) as Change[]).flatMap(c => c.of === 'sheet' ? [c.field] : [])));
  expect([...fields('other')].sort()).toEqual(['hp', 'money', 'resources', 'slots', 'speed', 'travel', 'xp']);
  expect([...fields('rest')].sort()).toEqual(['hp', 'resources', 'slots', 'spells', 'travel']);
  db.close();
});

it('says what has changed: hit points, a death save, an effect with its targets, a spell by its name', async () => {
  const { gm, player, tv, mira, a, b, health } = await fight();
  const last = () => gm.view.log!.at(-1)!;
  ack(await health(a, { kind: 'damage', amount: 7 }));
  expect(last()).toMatchObject({ actor: a, change: 'damage', amount: 7 });
  ack(await undo(gm, last().id));
  expect(last()).toMatchObject({ cause: 'undo', change: 'damage', amount: 7 });
  ack(await health(a, { kind: 'set', max: 20, current: 12, temp: 0 }));
  expect(last()).toMatchObject({ change: 'set', hp: { from: { current: 20 }, to: { current: 12 } } });
  ack(await health(a, { kind: 'heal', amount: 5 }));
  expect(last()).toMatchObject({ actor: a, change: 'heal', amount: 5 });

  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [a, b], what: { condition: 'poisoned' } } }));
  expect(last()).toMatchObject({ change: 'add', about: 'Отравлен', on: [{ id: a, name: 'Гоблин' }, { id: b, name: 'Второй' }] });
  ack(await gm.send({ type: 'effect', change: { kind: 'end', uids: [token(gm, b).effects![0]!.uid] } }));
  expect(last()).toMatchObject({ change: 'end', about: 'Отравлен', on: [{ id: b }] });
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [mira], what: { known: 'bless', slot: 1 }, from: mira } }));
  expect(last()).toMatchObject({ change: 'add', about: 'Благословение', on: [{ id: mira, name: 'Мира' }] });

  ack(await play(player, mira, 'haste', { targets: [mira], slot: 3 }));
  expect(entry(gm, 'battle')).toMatchObject({ actor: mira, about: 'Ускорение', on: [{ id: mira }] });
  expect(last().id).toBe(gm.view.combatUndo);
  expect(player.view.sheet?.concentration).toMatchObject({ id: 'haste' });

  // PHB 2014 p. 197. A 1 is two failures, and the third one is death.
  ack(await gm.send({ type: 'turn', id: null }));
  ack(await health(mira, { kind: 'set', max: 27, current: 0, temp: 0 }));
  ack(await player.send({type:'habit',id:mira,dice:'hand'}));
  const death = async (face:number) => {
    ack(await health(mira, { kind: 'deathSave' }));
    ack(await answer(player, 'roll', {roll:{by:'hand',faces:[face]}}));
  };
  await death(1);
  expect(last()).toMatchObject({ actor: mira, change: 'deathSave', death: { roll: 1, ok: 0, fail: 2 } });
  expect(last().death).not.toHaveProperty('end');
  await death(5);
  expect(last().death).toEqual({ roll: 5, ok: 0, fail: 1, end: 'dead' });
  for (const { traffic } of [player, tv]) for (const secret of ['"log":', '"about":', '"death":', '"on":[{']) expect(JSON.stringify(traffic)).not.toContain(secret);
});
