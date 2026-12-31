import { randomInt } from 'node:crypto';
import { expect, it, vi, type Mock } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type Command } from '@vtt/shared/table/protocol.ts';
import { battle, profile as base, token, type Client } from './battle-fixture.ts';
import { ack, database, lastSave, gather, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const rejected = (reason: string) => ({ type: 'reject', reason });

const rope: NonNullable<HeroProfile['inventory']>[number] = { uid: 'rope', baseId: null, magicId: null, custom: { name: 'Верёвка' }, qty: 1, equipped: false, attuned: false };
const packs = { inventory: [rope], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 };
const own: HeroProfile = { ...base, ...packs };
const now = (client: Client) => ({ id: client.view.self!, context: client.view.locationId, revision: client.view.sheet!.revision,
  healthRevision: token(client).healthRevision ?? 0, slotRevision: token(client).slots!.revision });
/** Лист надел или снял вещь и посчитал себя заново. */
const wear = (client: Client, more: Partial<HeroProfile>, equipped = true): Command => {
  const inventory = [{ ...rope, equipped }];
  return { type: 'inventory', ...now(client), inventory, money: packs.money, profile: { ...own, ...more, inventory } };
};

it.each([['export-one', undefined], [undefined, 'export-one'], ['export-one', 'export-two']])(
  'номер файла у стола %s, у телефона %s: вещи, лист и отдых приняты, номер у стола прежний', async (known, sent) => {
    const path = database(), { gm, player, code } = await setup(path);
    for (const { id } of [...gm.view.tokens]) ack(await gm.send({ type: 'remove', id }));
    const mine = (transferId?: string): HeroProfile => transferId ? { ...own, transferId } : own;
    const id = ack(await player.send({ type: 'join', code, name: own.name, speed: 30, color: colors[0], profile: mine(known) })).id!;
    const kept = () => lastSave(path).sheets![id]!.profile;

    ack(await player.send(wear(player, { ...mine(sent), ac: 15 })));
    expect([kept().ac, kept().transferId]).toEqual([15, known]);
    ack(await player.send({ type: 'hero', id, profile: { ...mine(sent), ac: 16 },
      base: { sheet: now(player).revision, health: now(player).healthRevision, slots: now(player).slotRevision } }));
    expect([kept().ac, kept().transferId]).toEqual([16, known]);
    const rest = (change: Extract<Command, { type: 'rest' }>['change']) => player.send({ type: 'rest', id, change, context: player.view.locationId });
    ack(await rest({ kind: 'call', what: 'long' }));
    const { revision: sheet, healthRevision: health, slotRevision: slots } = now(player);
    ack(await rest({ kind: 'result', rest: player.view.rest!.id, done: true,
      result: { base: { sheet, health, slots }, profile: { ...mine(sent), ac: 16, inventory: kept().inventory }, own: '{}' } }));
    expect(player.view.rest!.phase).toBe('over');
    expect(kept().transferId).toBe(known);
  });

it('доспех меняется в свой ход, ждёт только вопрос самому герою, а просьба о проверке не мешает', async () => {
  const shield = { ...base.spells[0]!, id: 'shield', level: 1, economy: 'reaction' as const, save: null };
  const spells = [...base.spells, shield];
  const { gm, player, hero, foe, turn, surge, strike, answer } = await battle({ more: { ...packs, spells } });
  await turn(hero);
  ack(await surge());
  const before = { actions: token(player).actions, spent: player.view.sheet!.resources[0]!.used, order: gm.view.initiative!.order, turn: gm.view.turn };
  // Ответ несёт номер листа, а вещи без новой сборки его не меняют.
  expect(await player.send(wear(player, { spells, ac: 15 }))).toEqual({ type: 'ack', id: '1' });
  expect(await player.send({ ...wear(player, { spells, ac: 15 }), profile: undefined } as Command)).toEqual({ type: 'ack' });
  expect(player.view.sheet!.n).toBe(1);
  expect(gm.view.heroCards![hero]!.ac).toBe(15);
  expect({ actions: token(player).actions, spent: player.view.sheet!.resources[0]!.used, order: gm.view.initiative!.order, turn: gm.view.turn }).toEqual(before);

  await turn(foe);
  random.mockReturnValueOnce(12);
  ack(await strike());
  expect(player.view.prompts).toHaveLength(1);
  expect(await player.send(wear(player, { spells, ac: 18 }))).toEqual(rejected('waiting'));
  expect(gm.view.heroCards![hero]!.ac).toBe(15);
  ack(await answer(gm.view.prompts![0]!.choices.at(-1)!.id));
  ack(await gm.send({ type: 'askCheck', ids: [hero], skill: 'perception', dc: 12, secret: false }));
  expect(player.view.prompts).toHaveLength(1);
  ack(await player.send(wear(player, { spells, ac: 18 })));
  expect(gm.view.heroCards![hero]!.ac).toBe(18);
});

it('бросок инициативы не спорит с листом, который изменился после него', async () => {
  const { gm, player, hero } = await battle({ more: packs });
  await gather(gm);
  expect(gm.view.initiativeCall).toBeTruthy();
  ack(await player.send({ type: 'initiativeRoll', context: gm.view.locationId!, id: hero, call: player.view.initiativeCall!.id, previous: null, roll: { kind: 'digital', mode: 'normal' } }));
  ack(await player.send(wear(player, { initiative: 7 })));
  expect(gm.view.heroCards![hero]!.initiative).toBe(7);
});

it('умения, которого в новом листе нет, не остаётся ни в одной локации', async () => {
  const path = database(), { gm, player, hero, turn, surge } = await battle({ path, more: packs });
  await turn(hero);
  ack(await surge());
  const away = gm.view.locationId!, actors = () => lastSave(path).scenes.flatMap(s => s.engine?.actors[hero]??[]);
  const prior = () => lastSave(path).scenes.find(s => s.id === away)!.engine!.actors[hero]!;
  const key='skill:action-surge-1-use';
  expect(prior().known).toContain(key);
  expect(prior().turn.action).toBe(2);
  expect(player.view.sheet!.resources[0]!.used).toBe(1);
  ack(await gm.send({ type: 'createScene', name: 'Башня', music: null }));
  ack(await gm.send({ type: 'showScene', id: gm.view.locations!.find(s => s.id !== away)!.id }));
  expect(player.view.locationId).not.toBe(away);
  expect(prior().known).toContain(key);
  expect(prior().turn.action).toBe(2);
  ack(await player.send(wear(player, { abilities: [] })));
  expect(actors().length).toBeGreaterThan(0);
  for(const unit of actors()){
    expect(unit.known).not.toContain(key);
    expect(unit.turn.action).toBeLessThanOrEqual(1);
  }
});
