import { randomInt } from 'node:crypto';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import type { Command, BattlePick } from '@vtt/shared/table/protocol.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { battle, profile, token } from './battle-fixture.ts';
import { ack, database, setup } from './table-fixture.ts';
import { play, answer } from './battle-play.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<(...args: number[]) => number>;
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
afterEach(() => { random.mockReset(); });
/* Что из чужой и своей магии видят экраны. Правила самих заклинаний проверяет Core. */
const spell = (id: string, level: number, rest: Partial<HeroProfile['spells'][number]> = {}) => ({ ...profile.spells[0]!, id, level, save: null, ...rest });
const save = (ability: 'wis' | 'cha' | 'dex' | 'str') => ({ save: { ability, dc: 15 } }), held = { concentration: true };
const more: Partial<HeroProfile> = { slots: { max: [4, 3, 3, 1, 0, 0, 0, 0, 0], used: Array(9).fill(0) }, spells: [...profile.spells, spell('hold-person', 2, { ...held, ...save('wis') }), spell('hex', 1, held), spell('banishment', 4, { ...held, ...save('cha') })] };
async function table(overrides: Partial<HeroProfile> = {}, other?: HeroProfile, path?: string) {
  const game = await battle({ path, other, more: { ...more, ...overrides } }), { gm, player, hero } = game;
  const add = async (kind: string, x: number, y: number, rest: object = {}) => ack(await gm.send({ ...monsterDetails(kind)!.mob, type: 'add', hidden: false, at: { x, y }, ...rest } as Command)).id!;
  const cast = (skill: string, targets: string[], slot = 0, extra: BattlePick = {}) =>
    play(player, hero, skill, { ...extra, ...(targets.length && { targets }), slot: slot || undefined });
  const keys = (id: string) => (token(gm, id).effects ?? []).filter(e => e.key !== 'concentration').map(e => e.rule ?? e.key);
  return { ...game, add, cast, keys, slots: () => token(gm, hero).slots!.levels.map(row => row.current) };
}
const holdOf = (t: ReturnType<typeof token>) => t.effects?.find(e => e.key === 'concentration');

// П-7. PHB RU, с. 204 и 284: игрок вида не знал, ячейка потрачена, на цели ничего. Почему, узнаёт только мастер.
it('«Удержание личности» на звере: ячейка потрачена, цель не тронута, причина только у мастера', async () => {
  const { gm, player, tv, hero, foe, turn, add, cast, keys, slots } = await table(), wolf = await add('wolf', 4, 7);
  await turn(hero);
  random.mockClear();
  ack(await cast('hold-person', [wolf], 2));
  expect([keys(wolf), slots(), random.mock.calls.length]).toEqual([[], [4, 2, 3, 1], 0]);
  expect(gm.view.log!.flatMap(({ notes }) => notes ?? []).join()).toContain('цель не подходит');
  expect(player.view.outcome!.results).toMatchObject([{ id: wolf, saved: true }]);
  for (const client of [player, tv]) expect(JSON.stringify(client.traffic)).not.toContain('не подходит');
  // Ячейкой 3 круга двое, и зверь второму не мешает.
  await turn(hero);
  dice(2);
  ack(await cast('hold-person', [foe, wolf], 3));
  expect([keys(foe), keys(wolf), holdOf(token(gm, hero))?.rule]).toEqual([['hold-person'], [], 'hold-person']);
});


it('Сглаз на враге виден хозяину, без сложности и без того, что наложил сам враг', async () => {
  const { cast, foe, hero, gm, player, turn } = await table();
  await turn(hero);
  expect(token(player, foe).laid).toBeUndefined();
  ack(await cast('hex', [foe], 1));
  while (gm.view.prompts?.length) ack(await answer(player, 'Сила'));
  const [hex] = token(player, foe).laid!;
  expect(hex).toMatchObject({ name: 'Сглаз', from: hero, on: foe });
  expect(token(player, foe)).not.toHaveProperty('effects');
  expect(JSON.stringify(hex)).not.toMatch(/"(?:dc|retry|escape|tick)"/);
  // Своё наложение на самом герое идёт прежним путём, у мастера всё по-прежнему в эффектах.
  expect(token(player, hero).laid).toBeUndefined();
  expect(token(gm, foe)).not.toHaveProperty('laid');
});

// MM RU, с. 346. PHB RU, с. 213: на втором круге четыре снаряда по 1к4+1, кость общая.
it('Маг бьёт выше первого круга: ячейка видна одному мастеру, отмена и перезапуск её помнят', async () => {
  const path = database(), { app, gm, foe, hero, turn, player, tv, guest, login } = await battle({ kind: 'mage', path });
  await turn(foe);
  const left = (client = gm) => client.view.tokens.find(t => t.id === foe)!.slots!.levels.map(row => row.current);
  const full = left(), after = full.map((n, i) => i === 1 ? n - 1 : n), hp = () => token(gm, hero).health!.current;
  const cast = async () => {
    dice(2, 2, 2, 2);
    ack(await play(gm, foe, 'magic-missile', { targets: [hero, hero, hero, hero], slot: 2 }));
    expect([left(), hp()]).toEqual([after, 48]);
  };
  await cast();
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect([left(), hp()]).toEqual([full, 60]);
  await cast();
  for (const client of [player, guest, tv]) {
    for (const key of ['slots', 'stats', 'health', 'actions', 'effects']) expect(token(client, foe), key).not.toHaveProperty(key);
    const told = JSON.stringify(client.traffic.flatMap(m => m.type === 'view' && m.view.outcome?.actor === foe ? [m.view.outcome] : []));
    expect(told).not.toMatch(/"(?:natural|bonus|groups|dc|formula|faces)":/);
  }
  const undo = gm.view.undo!.id;
  await app.close();
  const back = await setup(path);
  ack(await back.player.send({ type: 'login', key: login.key! }));
  expect([left(back.gm), token(back.player, hero).health!.current]).toEqual([after, 48]);
  ack(await back.gm.send({ type: 'undo', id: undo }));
  expect([left(back.gm), token(back.player, hero).health!.current]).toEqual([full, 60]);
});

it('Огненный шар спрятанного мага: игроки видят раны, но не мага и не клетку, откуда он бил', async () => {
  const { gm, foe, hero, turn, player, tv, guest } = await battle({ kind: 'mage', foe: { hidden: true, at: { x: 11, y: 7 } } });
  await turn(foe);
  const from = [player, guest, tv].map(c => c.traffic.length);
  ack(await play(gm, foe, 'fireball', { point: { x: 2, y: 4 } }));
  for (let n = 0; gm.view.prompts?.length && n < 9; n++) { const q = gm.view.prompts[0]!; ack(await gm.send({ type: 'answerPrompt', id: q.to, prompt: q.id, context: gm.view.locationId, choice: q.choices.find(c => c.id === 'roll')?.id ?? q.choices[0]!.id })); }
  expect(token(gm, hero).health!.current).toBeLessThan(60);
  for (const [i, client] of [player, guest, tv].entries()) {
    const wire = JSON.stringify(client.traffic.slice(from[i]));
    expect(wire).not.toContain(foe);
    expect(wire).not.toMatch(/"x":11,"y":7|"dc":/);
  }
});

// PHB RU, с. 236.
it('Изгнанного нет на поле ни у кого из игроков, перезапуск его не теряет, конец концентрации возвращает на место', async () => {
  const path = database(), { app, gm, hero, foe, turn, cast, login } = await table({}, undefined, path);
  await turn(hero);
  dice(1);
  ack(await cast('banishment', [foe], 4));
  while (gm.view.prompts?.length) ack(await answer(gm, /./));
  expect(token(gm, foe)).toMatchObject({ away: true });
  await app.close();
  const back = await setup(path);
  ack(await back.player.send({ type: 'login', key: login.key! }));
  for (const client of [back.gm, back.player, back.tv]) expect(token(client, foe)?.away ?? true).toBe(true);
  ack(await back.gm.send({ type: 'effect', change: { kind: 'end', uids: [holdOf(token(back.gm, hero))!.uid] } }));
  for (const client of [back.gm, back.player, back.tv]) expect(token(client, foe)).toMatchObject({ x: 3, y: 4 });
  expect(token(back.gm, foe).away).toBeUndefined();
});

// PHB RU, с. 215. Стол не знает, от чего умер герой, и спрашивает. Честное «Нет» не должно запирать бой: дела просто не было.
it('«Возрождение»: живому и лежащему не предлагают, «Нет» на вопрос стола снимает действие, ячейка цела', async () => {
  const { gm, player, hero, friend, foe, put, health, turn, cast, slots } = await table({ spells: [...profile.spells, spell('revivify', 3)] });
  const aim = () => player.view.battle!.find(t => t.id === hero)!.cards.find(c => c.art === 'revivify')!.aim.targets;
  await put(friend, 2, 5);
  ack(await health(friend, { kind: 'set', current: 20, max: 20, temp: 0 }));
  await turn(hero);
  expect(aim()).toEqual([]);
  ack(await health(friend, { kind: 'damage', amount: 20 }));
  expect(aim()).toEqual([]);
  ack(await health(friend, { kind: 'damage', amount: 90 }));
  expect(aim()).toEqual([friend]);
  const before = slots();
  ack(await cast('revivify', [friend], 3));
  expect(player.view.prompts).toMatchObject([{ label: 'Умер не от старости', choices: [{ label: 'Да' }, { label: 'Нет' }] }]);
  ack(await answer(player, 'Нет'));
  expect([player.view.prompts, gm.view.prompts, slots(), !!token(gm, friend).defeated]).toEqual([undefined, undefined, before, true]);
  ack(await cast('revivify', [friend], 3));
  while (player.view.prompts?.length) ack(await answer(player, player.view.prompts[0]!.choices[0]!.label!));
  expect([token(gm, friend).health!.current, !!token(gm, friend).defeated, slots()[2]]).toEqual([1, false, before[2]! - 1]);
  expect(token(gm, foe).defeated).toBeFalsy();
});
