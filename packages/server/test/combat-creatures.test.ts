import { expect, it } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { colors, type Command, type Token } from '@vtt/shared/table/protocol.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { activeWeapons } from '../src/combat-creatures.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { monsters } from '../src/srd/monsters.ts';
import { ack, setup } from './table-fixture.ts';

const stats = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
const empty = () => Array(9).fill(0) as number[];
const hero: HeroProfile = {
  version: 1, characterId: 'duel', name: 'Лия', level: 1, ac: 12, speed: 30, initiative: 0,
  hp: { current: 18, max: 20, temp: 2 }, slots: { max: empty(), used: empty() }, pact: null,
  checks: stats, saves: stats, skills: {
    acrobatics: 0, 'animal-handling': 0, arcana: 0, athletics: 0, deception: 0, history: 0,
    insight: 0, intimidation: 0, investigation: 0, medicine: 0, nature: 0, perception: 0,
    performance: 0, persuasion: 0, religion: 0, 'sleight-of-hand': 0, stealth: 0, survival: 0,
  }, attacksPerAction: 1, attacks: [], abilities: [], concentration: null, resources: [], spells: [],
};

async function duel(monster = 'goblin') {
  const { gm, tv, player, code } = await setup();
  const target = ack(await player.send({ type: 'join', name: hero.name, profile: hero, speed: 30, color: colors[0], code })).id!;
  const { x, y } = gm.view.tokens.find(t => t.id === target)!;
  const { mob } = monsterDetails(monster)!;
  const id = ack(await gm.send({ ...mob, type: 'add', at: { x: x + 1, y }, hidden: false, start: true })).id!;
  const actor = () => gm.view.tokens.find(t => t.id === id)!;
  const victim = () => gm.view.tokens.find(t => t.id === target)!;
  const shot = (): Extract<Command, { type: 'creatureAttack' }> => ({
    type: 'creatureAttack', id, context: gm.view.locationId, target, attack: 0, mode: 'normal',
    revision: actionsOf(actor()).revision, initiativeRevision: gm.view.initiativeRevision!,
    healthRevision: victim().healthRevision ?? 0,
  });
  return { gm, tv, player, actor, victim, shot };
}

it('only links unambiguous weapon lines by original card, ordinal and name', () => {
  function entry(id: string): Token {
    const { mob } = monsterDetails(id)!;
    return { id, name: mob.name, color: mob.color, kind: 'mob', x: 0, y: 0, portrait: null,
      stats: { note: '', ac: mob.ac, creature: mob.creature } };
  }
  const all = monsters.flatMap(m => activeWeapons(entry(m.id)) ?? m.attacks.map(() => null));
  expect(all).toHaveLength(514);
  expect(all.filter(Boolean)).toHaveLength(375);
  expect(all.filter(a => a?.rider)).toHaveLength(47);
  expect(activeWeapons(entry('adult-red-dragon'))?.[0]).toBeNull(); // combined bite + fire
  expect(activeWeapons(entry('wolf'))?.[0]?.rider).toContain('дополнительный эффект');
  const copy = entry('goblin');
  copy.stats!.creature!.attacks[0]!.name = 'Своё оружие';
  expect(activeWeapons(copy)?.[0]).toBeNull();
  // SRD 5.1 pp. 371, 384. A name change must preserve the saved copy.
  for (const id of ['elephant', 'mammoth']) {
    const old = entry(id);
    expect(old.stats!.creature!.attacks[0]!.name).toBe('Удар бивнями');
    old.stats!.creature!.attacks[0]!.name = 'Удар рогами';
    expect(activeWeapons(old)?.[0]).toBeTruthy();
  }
  copy.stats!.creature!.attacks[0]!.name = 'Удар рогами';
  expect(activeWeapons(copy)?.[0]).toBeNull();
});

it('resolves the drow crossbow but leaves its poison save to the GM (SRD 5.1 p. 307)', async () => {
  const { gm, player, tv, actor, shot } = await duel('drow');
  expect(gm.view.activeWeapons?.[1]).toMatchObject({ range: { normal: 30, long: 120 }, rider: expect.stringContaining('Сл 13') });
  ack(await gm.send({ ...shot(), attack: 1 }));
  const row = gm.view.outcome!.results[0]!;
  expect(row.attack).toMatchObject({ kind: 'digital' });
  if (row.attack?.kind !== 'digital') throw Error('Missing attack');
  expect(row.attack.total).toBe(row.attack.natural! + 4);
  if (row.hit) expect(row.damage).toMatchObject({ formula: row.critical ? '2d6+2' : '1d6+2' });
  expect(actionsOf(actor()).action).toBe('used');
  for (const client of [player, tv]) expect(JSON.stringify(client.view)).not.toContain('Сл 13');
});

it('uses the goblin scimitar once against sheet AC and temp HP and undoes the whole exchange', async () => {
  const { gm, tv, player, actor, victim, shot } = await duel();
  const cmd = shot();
  expect(gm.view.activeWeapons).toEqual([{}, { range: { normal: 80, long: 320 } }]);
  for (const audience of [player, tv]) {
    expect(audience.view.activeWeapons).toBeUndefined();
    expect((await audience.send(cmd)).type).toBe('reject');
  }
  expect((await gm.send({ ...cmd, attack: 7 })).type).toBe('reject');
  expect((await gm.send({ ...cmd, healthRevision: 37 })).type).toBe('reject');
  expect(actionsOf(actor()).action).toBeNull();
  ack(await gm.send(cmd));
  const event = gm.view.outcome!;
  const row = event.results[0]!;
  expect(row.attack?.kind).toBe('digital');
  if (row.attack?.kind !== 'digital') throw Error('Missing roll');
  // SRD 5.1 pp. 94–96, 315. +4 attack, 1d6+2 slashing.
  const die = row.attack.natural!;
  expect(row.attack.total).toBe(die + 4);
  expect(row.hit).toBe(die + 4 >= hero.ac);
  expect(row.critical).toBe(die === 20);
  if (row.hit) expect(row.damage).toMatchObject({ formula: die === 20 ? '2d6+2' : '1d6+2' });
  expect(victim().health!.temp + victim().health!.current).toBe(20 - row.amount!);
  expect(actionsOf(actor()).action).toBe('used');
  for (const audience of [tv, player]) {
    expect(audience.view.outcome).toMatchObject({ id: event.id, results: [{ id: cmd.target, hit: row.hit }] });
    expect(audience.view.outcome?.participants).toBeUndefined();
    expect(audience.view.combatUndo).toBeUndefined();
  }
  expect((await gm.send(cmd)).type).toBe('reject');
  expect((await gm.send(shot())).type).toBe('reject');
  ack(await gm.send({ type: 'undo', id: event.id }));
  expect(victim().health).toEqual(hero.hp);
  expect(actionsOf(actor()).action).toBeNull();
  expect(tv.view.outcome?.undone).toBe(true);
  expect(player.view.tokens.find(t => t.id === cmd.target)?.health).toEqual(hero.hp);
});

it('never publishes private attack dice or a hidden target and rejects a remote melee hit', async () => {
  const { gm, player, tv, shot } = await duel();
  const { mob } = monsterDetails('skeleton')!;
  const target = ack(await gm.send({ ...mob, type: 'add', name: 'Секретная цель',
    hidden: true, at: { x: 10, y: 4 } })).id!;
  expect((await gm.send({ ...shot(), target })).type).toBe('reject');
  ack(await gm.send({ ...shot(), target, attack: 1 }));
  const event = gm.view.outcome!;
  expect(event.results[0]?.id).toBe(target);
  ack(await gm.send({ type: 'undo', id: event.id }));
  ack(await gm.send({ ...shot(), private: true }));
  const secret = gm.view.outcome!;
  expect(secret.private).toBe(true);
  for (const audience of [player, tv]) {
    const wire = JSON.stringify(audience.traffic);
    for (const value of [target, 'Секретная цель', event.id, secret.id, 'activeWeapons']) {
      expect(wire.includes(value)).toBe(false);
    }
  }
});
