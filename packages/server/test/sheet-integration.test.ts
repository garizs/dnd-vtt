import { randomUUID } from 'node:crypto';
import { fork } from 'node:child_process';
import { statSync } from 'node:fs';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { ack, connect, database, setup } from './table-fixture.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { effectiveSpeed } from '@vtt/shared/table/movement-speed.ts';
import { buildTag, sameBuild } from '@vtt/shared/table/reconcile.ts';
import { colors, cols, defaultGrid, type Area, type Command } from '@vtt/shared/table/protocol.ts';
import { paintFog } from '@vtt/shared/table/fog.ts';

type Client = Awaited<ReturnType<typeof connect>>;
type Cast = Extract<Command, { type: 'cast' }>;
const sphere: Area = { kind: 'sphere', origin: { x: 13, y: 2 }, size: 15, width: 5, angle: 0 };
const rejected = (reason: string) => ({ type: 'reject', reason });
const token = (client: Client, id = client.view.self) => client.view.tokens.find(t => t.id === id)!;
// Synthetic names deliberately coincide. The binding belongs to the seat
// and the character ID, never to the display name or an uploaded secret.
function join(code: string, characterId = 'hero-private-a') {
  const stats = { str: 0, dex: 1, con: 2, int: 4, wis: 0, cha: 1 };
  const spell: HeroProfile['spells'][number] = {
    id: 'veil-' + characterId, classId: 'wizard', level: 2, economy: 'action', concentration: true,
    attack: null, save: { ability: 'wis', dc: 15 }, feature: null, resourceId: null,
    fixedSlot: null, ritual: false, ritualOnly: false,
  };
  const resourceId = 'gift:' + characterId;
  const profile: HeroProfile = {
    version: 1, characterId, name: 'Лия', level: 10, ac: 14, speed: 35, initiative: 1,
    hp: { current: 17, max: 24, temp: 3 },
    slots: { max: [4, 3, 2, 0, 0, 0, 0, 0, 0], used: [1, 1, 0, 0, 0, 0, 0, 0, 0] },
    pact: { level: 3, max: 2, used: 1 },
    resources: [{ id: resourceId, used: 0, max: 1, reset: 'long', unlimited: false }],
    checks: stats, saves: stats, skills: {
      acrobatics: 1, 'animal-handling': 0, arcana: 4, athletics: 0, deception: 1, history: 4,
      insight: 0, intimidation: 1, investigation: 4, medicine: 0, nature: 4, perception: 0,
      performance: 1, persuasion: 1, religion: 4, 'sleight-of-hand': 1, stealth: 1, survival: 0,
    },
    attacksPerAction: 1, attacks: [], abilities: [], concentration: null,
    spells: [spell, { ...spell, resourceId, fixedSlot: 2 }],
  };
  return { type: 'join' as const, code, color: colors[0], name: profile.name, speed: profile.speed, profile };
}

// PHB 2014 p. 125. One inspiration, no stacking, no turn restriction.
it('imports inspiration once and prevents stale profiles, replays and other seats from changing it', async () => {
  const { app, gm, player, tv, code } = await setup();
  const other = await connect(app);
  ack(await other.send(join(code, 'other-hero')));
  const claim = join(code);
  const plain = structuredClone(claim.profile);
  claim.profile.inspiration = true;
  const id = ack(await player.send(claim)).id!;
  expect(token(player).inspiration).toBe(true);
  expect(sameBuild(plain, claim.profile)).toBe(true);
  expect(player.view.sheet!.build).toBe(buildTag(plain));
  const spend = { type: 'inspiration', id, active: false, revision: 0, context: player.view.locationId } as const;
  expect(await other.send(spend)).toEqual(rejected('access'));
  expect(await tv.send(spend)).toEqual(rejected('access'));
  ack(await player.send(spend));
  expect(token(gm, id).inspiration).toBeUndefined();
  expect(await player.send(spend)).toEqual(rejected('stale'));
  const grant = { ...spend, active: true, revision: 1 };
  expect(await player.send(grant)).toEqual(rejected('access'));
  ack(await player.send({ type: 'updateProfile', id, profile: { ...claim.profile, level: 11 },
    revision: 0, healthRevision: 0, slotRevision: 0, context: player.view.locationId }));
  expect(token(player).inspiration).toBeUndefined();
  ack(await gm.send(grant));
  expect(await gm.send({ ...grant, revision: 2 })).toEqual(rejected('stale'));
  expect(await player.send(spend)).toEqual(rejected('stale'));
  expect(token(player).inspiration).toBe(true);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(token(player).inspiration).toBeUndefined();
  expect(await gm.send(grant)).toEqual(rejected('stale'));
  for (const client of [other, tv]) expect(JSON.stringify(client.traffic)).not.toMatch(/"inspiration(Revision)?"/);
});

it('shares the inspiration flag between scenes, persists across restart and rejects a stale spend after re-award', async () => {
  const path = database();
  const { app, gm, player, code } = await setup(path);
  const login = ack(await player.send(join(code)));
  const id = login.id!;
  const first = gm.view.activeId!;
  const second = ack(await gm.send({ type: 'createScene', name: 'Утёс', music: null })).id!;
  const grant = { type: 'inspiration', id, active: true, revision: 0 } as const;
  expect(await gm.send(grant)).toEqual(rejected('party'));
  ack(await gm.send({ type: 'showScene', id: second }));
  ack(await gm.send(grant));
  ack(await gm.send({ type: 'showScene', id: first }));
  expect(token(player).inspiration).toBe(true);
  await app.close();

  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key: login.key! }));
  expect(token(restored.player)).toMatchObject({ inspiration: true, inspirationRevision: 1 });
  const spend = { ...grant, active: false, revision: 1 };
  ack(await restored.player.send(spend));
  ack(await restored.gm.send({ type: 'showScene', id: second }));
  expect(token(restored.player).inspiration).toBeUndefined();
  ack(await restored.gm.send({ ...grant, revision: 2 }));
  expect(await restored.player.send(spend)).toEqual(rejected('stale'));
  expect(token(restored.player).inspiration).toBe(true);
  expect(JSON.stringify(restored.tv.traffic)).not.toMatch(/"inspiration(Revision)?"/);
});

it('binds alternate speeds, applies exhaustion once and keeps the sheet of origin authoritative for base speeds', async () => {
  // PHB 2014 pp. 7, 190–191, 291. Round 35/2 down to 17 ft.
  const { player, gm, tv, code } = await setup();
  const claim = join(code);
  claim.profile.travel = { walk: 35, speeds: { fly: 55 }, conditions: { exhaustion: 2 } };
  expect(await player.send(claim)).toEqual(rejected('invalid'));
  claim.speed = claim.profile.speed = 17;
  const id = ack(await player.send(claim)).id!;
  expect(token(player).movement).toMatchObject({ speed: 35, speeds: { fly: 55 }, conditions: { exhaustion: 2 } });
  expect(token(tv, id).movement).toBeUndefined();
  expect(effectiveSpeed(token(player))).toBe(17);
  expect(effectiveSpeed(token(player), 'fly')).toBe(27);
  expect(await gm.send({ type: 'action', id, revision: 0, initiativeRevision: gm.view.initiativeRevision!,
    change: { kind: 'conditions', fearSource: null, conditions: {}, speeds: { fly: 99 } } })).toEqual(rejected('access'));
  ack(await gm.send({ type: 'createScene', name: 'Башня', music: null }));
  expect(effectiveSpeed(token(gm, id), 'fly')).toBe(27);
});

it('commits incapacitation with concentration loss and rolls both back on GM undo', async () => {
  // PHB 2014 pp. 203, 290–292. Restrained alone does not incapacitate.
  const { gm, tv, player, code } = await setup();
  const id = ack(await player.send(join(code))).id!;
  const build = player.view.sheet!.build;
  const set = (conditions: Record<string, boolean>) => gm.send({
    type: 'action', id, revision: token(gm, id).actions?.revision ?? 0,
    initiativeRevision: gm.view.initiativeRevision!, change: { kind: 'conditions', conditions, fearSource: null },
  });
  ack(await player.send(cast(player)));
  const focus = player.view.sheet!.concentration;
  expect(focus).toBeTruthy();
  ack(await set({ restrained: true, grappled: true }));
  expect(player.view.sheet!.concentration).toEqual(focus);
  const before = player.view.sheet!.revision;
  const slots = structuredClone(token(player).slots);
  for (const key of ['paralyzed', 'unconscious', 'petrified', 'stunned']) {
    ack(await set({ [key]: true }));
    expect(player.view.sheet!.concentration).toBeNull();
    expect(player.view.sheet!.build).toBe(build);
    expect(player.view.sheet!.revision).toBeGreaterThan(before);
    expect(await player.send(cast(player))).toEqual(rejected('access'));
    expect(token(player).slots).toEqual(slots);
    ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
    expect(player.view.sheet!.concentration).toEqual(focus);
    expect(token(player).movement?.conditions).toEqual({ restrained: true, grappled: true });
    privateTraffic(tv, key, '"movement"', '"concentration"');
  }
});

it('ends rage on unconsciousness, leaves its cost spent and keeps corrections private', async () => {
  // PHB 2014 pp. 48, 290, 292. Stunned and unconscious both prevent
  // actions, but only the latter directly ends Rage.
  const { gm, player, code, tv } = await setup();
  const claim = join(code);
  const res = claim.profile.resources[0]!.id;
  claim.profile.abilities.push({ key: 'rage', id: 'rage#0', economy: 'bonus', cost: { res, n: 1 },
    grants: 0, addsAction: false, perTurn: null });
  const id = ack(await player.send(claim)).id!;
  ack(await gm.send({ type: 'turn', id }));
  const ability = () => player.send({ ...cast(player), type: 'act',
    request: { kind: 'abilities', cards: [{ id: 'rage#0' }] } });
  const change = (conditions: Record<string, boolean>) => gm.send({ type: 'action', id,
    revision: token(gm, id).actions!.revision, initiativeRevision: gm.view.initiative!.revision,
    change: { kind: 'conditions', conditions, fearSource: null } });
  ack(await change({ stunned: true }));
  expect(await ability()).toEqual(rejected('access'));
  expect(player.view.sheet!.resources[0]!.used).toBe(0);
  ack(await change({}));
  ack(await ability());
  ack(await change({ stunned: true }));
  expect(player.view.sheet!.raging).toBe(true);
  ack(await change({ unconscious: true }));
  expect(player.view.sheet!.raging).toBe(false);
  ack(await change({}));
  expect(player.view.sheet!.raging).toBe(false);
  expect(player.view.sheet!.resources[0]!.used).toBe(1);
  privateTraffic(tv, 'unconscious', 'stunned', '"raging"', res);
});

function cast(client: Client): Cast {
  const { self, locationId, sheet, initiative } = client.view;
  return {
    type: 'cast', id: self!, operation: randomUUID(), context: locationId, revision: sheet!.revision,
    initiativeRevision: initiative?.revision ?? null, slotRevision: token(client).slots!.revision,
    actionRevision: token(client).actions?.revision ?? 0, label: 'Завеса для мастера', targets: [],
    request: {
      spellId: 'veil-' + sheet!.characterId, classId: 'wizard', source: 'spellcasting:2', resourceId: null, ritual: false,
    },
  };
}

function privateTraffic(client: Client, ...secrets: string[]) {
  const wire = JSON.stringify(client.traffic);
  for (const secret of secrets) expect(wire).not.toContain(secret);
}

async function skirmish(withAlly = false) {
  const game = await setup();
  const { gm, player, code } = game;
  const claim = join(code);
  const template = claim.profile.spells[0]!;
  claim.profile.spells = [
    { ...template, id: 'shatter', concentration: false, save: { ability: 'con', dc: 15 } },
    { ...template, id: 'magic-missile', level: 1, concentration: false, save: null },
    { ...template, id: 'acid-splash', level: 0, concentration: false, save: { ability: 'dex', dc: 14 } },
  ];
  claim.profile.attacks.push({ id: 'bow', toHit: 6, critFrom: 20, range: { normal: 80, long: 320 },
    damageType: 'piercing', damage: '1d6+3', offHand: false });
  const login = ack(await player.send(claim));
  const add = async (hidden: boolean, x: number) => {
    const { mob } = monsterDetails('goblin')!;
    const name = hidden ? 'Гоблин в укрытии' : 'Сторож';
    ack(await gm.send({ ...mob, type: 'add', hidden, at: { x, y: 3 }, name, hp: 50 }));
    return gm.view.tokens.find(t => t.name === name)!.id;
  };
  const visible = await add(false, 6), hidden = await add(true, 7);
  const ally = await connect(game.app);
  if (withAlly) {
    const friend = join(code, 'ally');
    friend.profile.hp = { current: 48, max: 49, temp: 1 };
    const id = ack(await ally.send(friend)).id!;
    const { x, y } = token(gm, id);
    ack(await gm.send({ type: 'move', id, from: { x, y }, at: { x: 6, y: 2 }, turn: null, relocate: true }));
  }
  ack(await gm.send({ type: 'turn', id: login.id! }));
  return { ...game, login, visible, hidden, ally };
}

// SRD 5.1 pp. 96, 178–179. One damage roll, one save per creature,
// including the hidden token. GM correction reverses costs and HP together.
it('resolves a sphere privately, deduplicates a retry and undoes the entire strike exactly once', async () => {
  const { app, player, tv, gm, login, visible, hidden } = await skirmish();
  const base = cast(player);
  const area = { ...sphere, origin: { x: 7, y: 3 }, size: 10 };
  const cmd: Cast = { ...base, area, request: { ...base.request, spellId: 'shatter' }, label: 'Дребезги',
    resolve: { mode: 'normal' } };
  const before = structuredClone(token(player));
  expect(await player.send({ ...cmd, area: { ...area, size: 15 } })).toEqual(rejected('invalid'));
  expect(token(player)).toEqual(before);
  ack(await player.send(cmd));
  const all = gm.view.outcome!;
  expect(all.shared?.total).toBeGreaterThan(0);
  expect(all.results.map(r => r.id)).toEqual([visible, hidden]);
  expect(gm.view.casts ?? []).toHaveLength(0);
  for (const row of all.results) {
    expect(row.save).toBeDefined();
    expect(row.applied).toBe(Math.floor(all.shared!.total / (row.saved ? 2 : 1)));
    expect(token(gm, row.id).health!.current).toBe(50 - row.applied!);
  }
  for (const client of [player, tv]) {
    expect(client.view.outcome?.results.map(r => r.id)).toEqual([visible]);
    privateTraffic(client, hidden, 'Гоблин в укрытии', '"participants"');
  }
  expect(token(player).slots?.levels).not.toEqual(before.slots?.levels);
  const after = structuredClone(gm.view);
  ack(await player.send(cmd));
  expect(gm.view).toEqual(after);
  await player.close();
  const rejoined = await connect(app);
  ack(await rejoined.send({ type: 'login', key: login.key! }));
  expect(rejoined.view.outcome).toBeUndefined();
  ack(await rejoined.send(cmd));
  expect(token(gm, hidden).health).toEqual(after.tokens.find(t => t.id === hidden)?.health);
  ack(await gm.send({ type: 'undo', id: all.id }));
  expect(tv.view.outcome).toMatchObject({ id: all.id, undone: true });
  expect(rejoined.view.outcome).toBeUndefined();
  expect(token(rejoined).slots?.levels).toEqual(before.slots?.levels);
  for (const id of [visible, hidden]) expect(token(gm, id).health!.current).toBe(50);
  expect(await rejoined.send(cmd)).toEqual(rejected('stale'));
  expect(await gm.send({ type: 'undo', id: all.id })).toEqual(rejected('stale'));
  privateTraffic(rejoined, hidden, 'Гоблин в укрытии');
  privateTraffic(tv, hidden, 'Гоблин в укрытии');
});

// SRD 5.1 pp. 96–98, 178–179. The correction is independent of revealing
// the third target and moving the first. A private save must never reappear.
it('undoes an area hitting friend, enemy and secret after a reveal, a corrected hit and an independent move', async () => {
  const { app, player, gm, tv, login, visible, hidden, ally } = await skirmish(true);
  const friend = ally.view.self!;
  const base = cast(player);
  const cmd: Cast = { ...base, request: { ...base.request, spellId: 'shatter' },
    area: { ...sphere, origin: { x: 7, y: 3 }, size: 10 }, label: 'Дребезги', resolve: { mode: 'normal' } };
  const slots = token(player).slots!.levels;
  ack(await player.send(cmd));
  const event = gm.view.outcome!;
  expect(event.results.map(r => r.id)).toEqual([visible, hidden, friend]);
  for (const row of event.results) {
    expect(row.save).toBeDefined();
    expect(row.saved).toBe(row.save!.total >= 15);
    const amount = Math.floor(event.shared!.total / (row.saved ? 2 : 1));
    const absorbed = row.id === friend ? 1 : 0;
    expect(row).toMatchObject({ amount, absorbed, applied: amount - absorbed });
    expect(token(gm, row.id).health).toMatchObject({ current: (row.id === friend ? 48 : 50) - amount + absorbed, temp: 0 });
  }
  for (const c of [tv, player, ally]) {
    expect(c.view.outcome?.results.map(r => r.id)).toEqual([visible, friend]);
    privateTraffic(c, hidden, 'Гоблин в укрытии', '"combatUndo"', '"participants"');
  }
  const after = token(gm, hidden).health!;
  ack(await gm.send({ type: 'hide', id: hidden, hidden: false }));
  expect(token(gm, hidden).health).toEqual(after);
  expect(gm.view.combatUndo).toBe(event.id);
  for (const c of [tv, player, ally]) {
    expect(token(c, hidden)).toBeDefined();
    expect(c.view.outcome).toBeUndefined();
    expect(c.view.combatUndo).toBeUndefined();
  }
  ack(await gm.send({ type: 'move', id: visible, from: { x: 6, y: 3 }, at: { x: 9, y: 3 },
    turn: login.id!, relocate: true }));
  ack(await gm.send({ type: 'health', id: hidden, revision: token(gm, hidden).healthRevision!,
    change: { kind: 'heal', amount: 1 } }));
  expect(token(gm, hidden).health!.current).toBe(after.current + 1);
  expect(gm.view.combatUndo).toBeUndefined();
  expect(await gm.send({ type: 'undo', id: event.id })).toEqual(rejected('stale'));
  expect(await player.send({ type: 'undo', id: event.id })).toEqual(rejected('access'));
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(token(gm, hidden).health).toEqual(after);
  expect(gm.view.combatUndo).toBe(event.id);
  await player.close();
  const back = await connect(app);
  ack(await back.send({ type: 'login', key: login.key! }));
  ack(await back.send(cmd));
  expect(back.view.outcome).toBeUndefined();
  expect(token(gm, hidden).health).toEqual(after);
  ack(await gm.send({ type: 'undo', id: event.id }));
  expect(gm.view.combatUndo).toBeUndefined();
  for (const view of [tv.view, ally.view, gm.view.preview!]) {
    expect(view.outcome?.undone).toBe(true);
    expect(view.outcome?.results.map(r => r.id)).toEqual([visible, friend]);
    expect(JSON.stringify(view.outcome)).not.toContain(hidden);
  }
  expect(back.view.outcome).toBeUndefined();
  expect(token(gm, visible)).toMatchObject({ x: 9, y: 3, health: { current: 50 } });
  expect(token(gm, hidden)).toMatchObject({ hidden: false, health: { current: 50 } });
  expect(token(ally).health).toEqual({ max: 49, current: 48, temp: 1 });
  expect(token(back).slots?.levels).toEqual(slots);
  expect(token(back).actions?.action).toBeNull();
  expect(await back.send(cmd)).toEqual(rejected('stale'));
  expect(await gm.send({ type: 'undo', id: event.id })).toEqual(rejected('stale'));
});

// SRD 5.1 pp. 96, 114. A failed draft cannot consume the action.
it('checks both acid targets for visibility, range and adjacency before spending the action', async () => {
  const { gm, player, visible, hidden } = await skirmish();
  const base = cast(player);
  const cmd: Cast = { ...base, request: { ...base.request, spellId: 'acid-splash', source: null },
    targets: [visible, hidden], label: 'Брызги кислоты', resolve: { mode: 'normal' } };
  const before = structuredClone(token(player));
  expect(await player.send(cmd)).toEqual(rejected('access'));
  ack(await gm.send({ type: 'hide', id: hidden, hidden: false }));
  cmd.initiativeRevision = player.view.initiative!.revision;
  expect(await player.send({ ...cmd, targets: [visible, cmd.id] })).toEqual(rejected('range'));
  expect(await player.send({ ...cmd, targets: [...cmd.targets, cmd.id] })).toEqual(rejected('invalid'));
  expect(token(player)).toEqual(before);
  ack(await player.send(cmd));
  expect(gm.view.outcome!.results.map(r => r.id)).toEqual(cmd.targets);
  expect(gm.view.outcome!.shared).toMatchObject({ formula: '2d6' });
  expect(token(player).slots).toEqual(before.slots);
  expect(token(player).actions?.action).toBe('used');
  const result = gm.view.outcome!.id;
  ack(await gm.send({ type: 'advance', id: cmd.id, revision: gm.view.initiative!.revision }));
  expect(await gm.send({ type: 'undo', id: result })).toEqual(rejected('stale'));
});

it('checks direct targets on the server and keeps private attack rolls off the TV', async () => {
  const { player, tv, gm, visible, hidden } = await skirmish();
  const { request, label: _label, targets: _targets, ...base } = cast(player);
  const attack = { ...base, type: 'act', request: { kind: 'attack', attackId: 'bow' },
    aim: { target: visible, mode: 'advantage', private: true } } as const;
  expect(await player.send({ ...attack, aim: { ...attack.aim, target: hidden } })).toEqual(rejected('access'));
  const missile = { ...cast(player), request: { ...request, spellId: 'magic-missile' },
    label: 'Волшебная стрела', resolve: { mode: 'normal' as const } };
  expect(await player.send({ ...missile, targets: [hidden] })).toEqual(rejected('access'));
  ack(await player.send(attack));
  const shot = gm.view.outcome!;
  expect(shot.results[0]?.attack).toBeDefined();
  expect(player.view.outcome?.id).toBe(shot.id);
  privateTraffic(tv, shot.id, '"outcome"', hidden);
  ack(await gm.send({ type: 'undo', id: shot.id }));
  privateTraffic(tv, shot.id, '"outcome"');
  const latest = cast(player);
  ack(await player.send({ ...latest, label: missile.label, request: missile.request, resolve: missile.resolve, targets: [visible] }));
  const darts = gm.view.outcome!.results[0]!;
  expect(darts.applied).toBeGreaterThanOrEqual(8);
  expect(darts.applied).toBeLessThanOrEqual(20);
  expect(tv.view.outcome?.results).toEqual([darts]);
});

function imported(code: string, suffix = 'one') {
  const claim = join(code, 'character-' + suffix);
  claim.profile.transferId = 'export-' + suffix;
  claim.profile.inventory = [{
    uid: 'item-' + suffix, baseId: null, magicId: null, custom: { name: 'Находка ' + suffix, desc: 'Личная вещь' },
    qty: 2, equipped: false, attuned: false,
  }];
  claim.profile.xp = 170;
  claim.profile.money = { gp: 18, cp: 4, sp: 3, ep: 0, pp: 0 };
  return claim;
}

function portable(code: string, suffix = 'one', nickname = 'Сова') {
  const claim = imported(code, suffix);
  const character = JSON.stringify({
    v: 1, id: claim.profile.characterId, name: claim.name, classes: [{ classId: 'wizard', level: 10 }],
    choices: { 'private-choice': [suffix] },
  });
  return { ...claim, source: { nickname, exportedAt: 100, character } };
}

const claimSeat = (code: string, nickname = 'Сова') => ({ type: 'returnHero', code, nickname } as const);
const proofOf = (seat: { id: string; key: string }, characterId: string) => ({ hero: seat.id, characterId, key: seat.key });

async function ask(gm: Client, player: Client, cmd: Extract<Command, { type: 'returnHero' }>) {
  const acked = ack(await player.send(cmd));
  expect(acked).toEqual({ type: 'ack', waiting: { choices: [], verification: expect.stringMatching(/^\d{6}$/) } });
  const row = gm.view.lobby!.requests.at(-1)!;
  expect(row.verification).toEqual(acked.waiting!.verification);
  return row;
}

it('keeps exactly the same live fields and private result across a skipped export, restart and a known return', async () => {
  const path = database();
  const { app, gm, player, code, tv } = await setup(path);
  const claim = portable(code);
  const seat = await admit(gm, player, claim);
  const id = seat.id;
  ack(await gm.send({ type: 'reward', id, revision: 0, xp: 90, gp: 7 }));
  ack(await player.send({ type: 'slots', id, revision: 0, change: { kind: 'spend', level: 2 } }));
  ack(await gm.send({ type: 'health', id, revision: 0, change: { kind: 'set', max: 24, current: 11, temp: 9 } }));
  ack(await gm.send({ type: 'turn', id }));
  const before = player.view;
  ack(await gm.send({ type: 'finishSession' }));
  const proof = proofOf(seat, claim.profile.characterId);
  expect(player.view.sessionResult?.xp).toBe(260);
  expect(await (await connect(app)).send({ ...claimSeat(code), proof })).toEqual(rejected('code'));
  privateTraffic(tv, 'Сова', 'character-one', 'private-choice', seat.key, 'sessionResult');
  await app.close();
  const fresh = await setup(path);
  ack(await fresh.gm.send({ type: 'startSession' }));
  const next = fresh.gm.view.invite!.slice(-4);
  const old = { type: 'login', key: seat.key } as const;
  expect(await fresh.player.send(old)).toEqual(rejected('login'));
  const returned = ack(await fresh.player.send({ ...claimSeat(next, 'сОВа'), proof }));
  expect(returned.admission?.character).toEqual(claim.source.character);
  expect(returned.key).not.toEqual(seat.key);
  expect(fresh.player.view.sheet).toEqual(before.sheet);
  expect(fresh.player.view.self).toEqual(before.self);
  expect(fresh.player.view.turn).toEqual(before.turn);
  expect(token(fresh.player)).toEqual(token(player));
  expect(fresh.player.view.sessionResult).toBeUndefined();
  expect(fresh.gm.view.activeTransfers).toBe(1);
  const guest = await connect(fresh.app);
  expect(await guest.send(old)).toEqual(rejected('login'));
  expect(await guest.send({ ...claim, code: next })).toEqual(rejected('stale'));
  ack(await fresh.gm.send({ type: 'reward', id, revision: before.sheet!.revision, xp: 10, gp: 5 }));
  ack(await fresh.gm.send({ type: 'finishSession' }));
  expect(fresh.gm.view.sessionResults).toHaveLength(1);
  expect(fresh.player.view.sessionResult).toEqual({ ...player.view.sessionResult,
    money: { ...claim.profile.money, gp: 30 }, xp: 270 });
  const again = await connect(fresh.app);
  ack(await again.send({ type: 'login', key: returned.key! }));
  expect(again.view.sessionResult).toEqual(fresh.player.view.sessionResult);
  privateTraffic(fresh.tv, 'character-one', 'private-choice', seat.key, returned.key!, 'sessionResult');
  await fresh.app.close();
  const moved = await setup(path, 'http://192.168.1.19:8090');
  expect(await moved.player.send({ type: 'login', key: returned.key! })).toEqual(rejected('login'));
  ack(await moved.gm.send({ type: 'startSession' }));
  const row = await ask(moved.gm, moved.player, { ...claimSeat(moved.gm.view.invite!.slice(-4)),
    proof: { ...proof, key: returned.key! } });
  privateTraffic(moved.player, 'character-', 'item-', 'export-', 'private-choice', 'view', 'key');
  ack(await moved.gm.send({ type: 'decide', request: row.request, accept: true, hero: id }));
  expect(moved.player.view.sheet).toEqual(fresh.player.view.sheet);
  expect(token(moved.player)).toEqual(token(fresh.player));
});

it('discloses no nickname matches before approval and transfers exactly one of two identically named sheets', async () => {
  const { app, gm, tv, player, code } = await setup();
  const peer = await connect(app);
  const first = await admit(gm, player, portable(code));
  const second = await admit(gm, peer, portable(code, 'two'));
  const before = peer.view;
  const guest = await connect(app);
  const rival = await connect(app);
  const unknown = await ask(gm, guest, claimSeat(code, 'Нет такого ника'));
  expect(unknown.candidates).toEqual([]);
  expect(await gm.send({ type: 'decide', request: unknown.request, accept: true, hero: first.id })).toEqual(rejected('stale'));
  ack(await gm.send({ type: 'decide', request: unknown.request, accept: false }));
  expect(guest.traffic.at(-1)).toEqual(rejected('access'));
  const r1 = await ask(gm, guest, { ...claimSeat(code), proof: proofOf(first, 'character-two') });
  const r2 = await ask(gm, rival, { ...claimSeat(code), proof: { ...proofOf(second, 'character-two'), key: first.key } });
  expect(r1.verification).not.toBe(r2.verification);
  expect(r1.candidates).toEqual([{ id: first.id, characterId: 'character-one' }, { id: second.id, characterId: 'character-two' }]);
  expect(await gm.send({ type: 'decide', request: r1.request, accept: true })).toEqual(rejected('stale'));
  const accept = { type: 'decide', request: r1.request, hero: second.id, accept: true } as const;
  for (const client of [guest, peer, tv]) expect(await client.send(accept)).toEqual(rejected('access'));
  for (const client of [guest, rival]) privateTraffic(client, 'Сова', 'character-', 'item-', 'export-', 'private-choice', 'view', 'key');
  const offset = guest.traffic.length;
  ack(await gm.send(accept));
  const adopted = ack(guest.traffic[offset]!);
  expect(guest.view.sheet).toEqual(before.sheet);
  expect(guest.view.self).toEqual(second.id);
  expect(token(guest)).toEqual(token(peer));
  expect(guest.view.turn).toEqual(before.turn);
  expect(adopted.admission?.character).toEqual(portable(code, 'two').source.character);
  expect(await gm.send({ ...accept, request: r2.request })).toEqual(rejected('stale'));
  expect(await peer.send({ type: 'login', key: second.key })).toEqual(rejected('login'));
  expect(await peer.send({ type: 'slots', id: second.id, revision: 0, change: { kind: 'spend', level: 1 } })).toEqual(rejected('access'));
  privateTraffic(guest, 'character-one', 'item-one', first.key, second.key);
  privateTraffic(player, 'character-two', 'item-two', second.key, adopted.key!);
  privateTraffic(tv, 'Сова', 'character-', 'item-', 'export-', 'private-choice', first.key, second.key, adopted.key!);
  ack(await gm.send({ type: 'revoke', id: second.id }));
  const revoked = await ask(gm, guest, { ...claimSeat(code), proof: { hero: second.id, key: adopted.key!, characterId: 'character-two' } });
  ack(await gm.send({ type: 'decide', request: revoked.request, accept: false }));
  const assignment = await ask(gm, rival, { ...claimSeat(code, 'Дятел'), borrow: true });
  expect(assignment.candidates).toEqual([{ id: second.id, characterId: 'character-two' }]);
  ack(await gm.send({ ...accept, request: assignment.request }));
  expect(rival.view.sheet).toEqual(before.sheet);
  expect(token(rival)).toEqual(token(peer));
  expect(gm.view.lobby?.nicknames?.[second.id]).toBe('Дятел');
});

it('requires the current invitation and a fresh grant after a campaign is copied, even for identical hero IDs', async () => {
  const { app, gm, player, code, key } = await setup(database());
  const claim = portable(code);
  const broken = (data: object) => ({ ...claim, source: { ...claim.source,
    character: JSON.stringify({ ...JSON.parse(claim.source.character), ...data }) } });
  for (const extra of [{ notes: 'private' }, { id: 'another' }, { xp: 100 }, { choices: { notes: 'private' } }]) {
    expect(await player.send(broken(extra))).toEqual(rejected('invalid'));
  }
  const seat = await admit(gm, player, claim);
  const before = player.view;
  const guest = await connect(app);
  const stale = await ask(gm, guest, claimSeat(code));
  ack(await gm.send({ type: 'startSession' }));
  expect(await gm.send({ type: 'decide', request: stale.request, hero: seat.id, accept: true })).toEqual(rejected('stale'));
  const proof = proofOf(seat, claim.profile.characterId);
  expect(await guest.send({ ...claimSeat(code), proof })).toEqual(rejected('code'));
  const headers = () => ({ authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version) });
  const archive = await app.inject({ method: 'POST', url: '/api/table/campaigns/export', headers: headers() });
  expect(archive.statusCode).toBe(200);
  const copy = await app.inject({ method: 'POST', url: '/api/table/campaigns/import', headers: {
    ...headers(), 'content-type': 'application/zip',
  }, payload: archive.rawPayload });
  expect(copy.statusCode).toBe(204);
  const selected = await app.inject({ method: 'POST', url: '/api/table/campaigns', headers: headers(),
    payload: { kind: 'select', id: gm.view.campaigns!.find(c => c.id !== 'home')!.id } });
  expect(selected.statusCode).toBe(204);
  expect(gm.view.campaign!.id).not.toBe('home');
  ack(await gm.send({ type: 'curtain', closed: false }));
  ack(await gm.send({ type: 'startSession' }));
  expect(await guest.send({ type: 'login', key: seat.key })).toEqual(rejected('login'));
  const row = await ask(gm, guest, { ...claimSeat(gm.view.invite!.slice(-4)), proof });
  privateTraffic(guest, 'character-', 'item-', 'export-', 'private-choice', 'view', 'key');
  ack(await gm.send({ type: 'decide', request: row.request, hero: seat.id, accept: true }));
  expect(guest.view.self).toEqual(before.self);
  expect(guest.view.sheet).toEqual(before.sheet);
  expect(token(guest)).toEqual(token(player));
});

async function admit(gm: Client, client: Client, claim: ReturnType<typeof imported>) {
  const submitted = ack(await client.send(claim));
  expect(submitted.waiting?.choices).toEqual([]);
  expect(submitted.key).toBeUndefined();
  const before = client.traffic.length;
  const { request } = gm.view.lobby!.requests.at(-1)!;
  ack(await gm.send({ type: 'decide', request, accept: true }));
  const { id, key } = ack(client.traffic[before]!);
  expect(id).toBe(client.view.self);
  expect(key).toBeTruthy();
  return { id: id!, key: key! };
}

it('requires approval even in quick entry and rejects reassignments, clashing receipts and duplicate claims', async () => {
  const { app, gm, player, tv, code } = await setup();
  const claim = imported(code);
  const second = await connect(app);
  const forged = imported(code, 'two');
  forged.profile.transferId = claim.profile.transferId;
  expect(await second.send({ ...claim, profile: { ...claim.profile, xp: undefined } })).toEqual(rejected('invalid'));
  expect(ack(await second.send(forged)).waiting).toBeDefined();
  const request = gm.view.lobby!.requests[0]!.request;
  const { id } = await admit(gm, player, claim);
  expect(second.traffic.at(-1)).toEqual(rejected('stale'));
  expect(await gm.send({ type: 'decide', request, accept: true })).toEqual(rejected('stale'));
  expect(await second.send(forged)).toEqual(rejected('duplicateHero'));
  expect(await second.send(join(code, claim.profile.characterId))).toEqual(rejected('duplicateHero'));
  expect(await second.send({ ...claim, profile: { ...claim.profile, transferId: 'new-transfer' } })).toEqual(rejected('differentBuild'));
  for (const profile of [undefined, forged.profile]) {
    const { pin } = ack(await second.send({ type: 'recover', profile }));
    expect(await gm.send({ type: 'transfer', id, pin: pin! })).toEqual(rejected('differentBuild'));
    expect(second.traffic.at(-1)).toEqual(rejected('access'));
  }
  expect(ack(await second.send(claim)).waiting!.recovery).toBe(true);
  expect(gm.view.activeTransfers).toBe(1);
  const finish = { type: 'finishSession' } as const;
  for (const guest of [player, second, tv]) expect(await guest.send(finish)).toEqual(rejected('access'));
  ack(await gm.send(finish));
  expect(second.traffic.at(-1)).toEqual(rejected('code'));
  privateTraffic(second, '"key"', '"view"', 'export-one', 'character-one', 'item-one');
  expect(player.view.sessionResult?.transferId).toBe(claim.profile.transferId);
  privateTraffic(tv, 'sessionResult', 'sessionFinished', 'activeTransfers', 'transferId', '"inventory"', '"money"');
});

it('persists authoritative rewards, inventory, slots, HP and conditions, then issues one private result by ID after restart', async () => {
  const path = database();
  const { app, gm, tv, player, code, key } = await setup(path);
  const peer = await connect(app);
  const claim = imported(code);
  const { id, key: seat } = await admit(gm, player, claim);
  const other = await admit(gm, peer, imported(code, 'two'));
  expect(gm.view.activeTransfers).toBe(2);
  expect(gm.view.heroCards?.[id]).not.toHaveProperty('inventory');
  const reward = { type: 'reward', id, revision: 0, xp: 15, gp: 4 } as const;
  for (const visitor of [player, peer, tv]) expect(await visitor.send(reward)).toEqual(rejected('access'));
  ack(await gm.send(reward));
  expect(await gm.send(reward)).toEqual(rejected('stale'));
  expect(await gm.send({ ...reward, revision: 1, xp: 1_000_000_000 })).toEqual(rejected('range'));
  expect(gm.view.heroCards?.[id]).toMatchObject({ xp: 185, money: { gp: 22 }, revision: 1 });
  const pack = { type: 'inventory', id, revision: 1, inventory: [{ ...claim.profile.inventory![0]!, qty: 1 }],
    money: { ...claim.profile.money!, gp: 20 } } as const;
  for (const visitor of [peer, tv, gm]) expect(await visitor.send({ ...pack, inventory: [] })).toEqual(rejected('access'));
  const items = [...pack.inventory];
  ack(await player.send({ ...pack, inventory: items }));
  expect(await player.send({ ...pack, inventory: [] })).toEqual(rejected('stale'));
  expect(await player.send({ ...pack, revision: 2, inventory: [...items, ...items] })).toEqual(rejected('invalid'));
  const itemWithNote = { ...items[0]!, notes: 'Это поле не должно быть принято' };
  expect(await player.send({ ...pack, revision: 2, inventory: [itemWithNote] })).toEqual(rejected('invalid'));
  expect(await player.send({ type: 'updateProfile', id, context: gm.view.locationId, revision: 2,
    slotRevision: 0, healthRevision: 0, profile: { ...claim.profile, transferId: undefined } })).toEqual(rejected('access'));
  ack(await gm.send({ type: 'turn', id }));
  ack(await gm.send({ type: 'health', id, revision: 0, change: { kind: 'damage', amount: 9 } }));
  ack(await gm.send({ type: 'inspiration', id, revision: 0, active: true }));
  const action = cast(player);
  ack(await player.send(action));
  ack(await player.send({ type: 'adjust', id, context: player.view.locationId, revision: player.view.sheet!.revision,
    change: { kind: 'counter', resource: claim.profile.resources[0]!.id, delta: 1 } }));
  ack(await gm.send({ type: 'action', id, revision: token(gm, id).actions!.revision,
    initiativeRevision: gm.view.initiative!.revision, change: { kind: 'conditions', conditions: { restrained: true }, fearSource: null } }));
  const latest = player.view.sheet;
  const turn = gm.view.turn;
  await app.close();

  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key: seat }));
  expect(restored.player.view.sheet).toEqual(latest);
  expect(restored.player.view.sheet).toMatchObject({ inventory: items, money: pack.money, xp: 185 });
  const before = token(restored.player).slots;
  await restored.player.send(action);
  expect(token(restored.player).slots).toEqual(before);
  const finish = { type: 'finishSession' } as const;
  ack(await restored.gm.send(finish));
  expect(restored.gm.view.turn).toEqual(turn);
  expect(restored.gm.view.activeTransfers).toBeUndefined();
  expect(restored.gm.view.invite).toBeUndefined();
  expect(restored.gm.view.sessionResults).toHaveLength(2);
  expect(await restored.gm.send(finish)).toEqual(rejected('stale'));
  expect(await restored.player.send({ ...pack, inventory: [] })).toEqual(rejected('access'));
  const delivered = restored.player.view.sessionResult;
  expect(delivered).toEqual({
    kind: 'dnd-result', version: 1, characterId: 'character-one', transferId: 'export-one', name: claim.name,
    hp: { current: 11, max: 24, temp: 0 }, inspiration: true, conditions: ['restrained'], exhaustion: 0,
    slotsUsed: [1, 2, 0, 0, 0, 0, 0, 0, 0],
    resources: [{ id: 'gift:character-one', used: 1 }], pactUsed: 1, concentration: { id: 'veil-character-one', slot: 2 },
    inventory: items, money: pack.money, xp: 185,
  });
  const second = await connect(restored.app);
  ack(await second.send({ type: 'login', key: other.key }));
  expect(second.view.sessionResult?.transferId).toBe('export-two');
  for (const client of [peer, second]) privateTraffic(client, key, seat, 'character-one', 'export-one', 'item-one', 'sessionResults');
  for (const client of [player, restored.player]) privateTraffic(client, key, other.key, 'character-two', 'export-two', 'item-two', 'sessionResults');
  for (const display of [tv, restored.tv]) privateTraffic(display, key, seat, other.key, 'sessionResult', 'inventory', 'money', 'xp":');
  expect(JSON.stringify(restored.gm.view.preview)).not.toMatch(/sessionResult|character-one|transferId/);
  const archive = await restored.app.inject({ method: 'POST', url: '/api/table/campaigns/export', headers: {
    authorization: 'Bearer ' + restored.key, 'if-match': String(restored.gm.view.campaign!.version),
  } });
  expect(archive.statusCode).toEqual(200);
  const results = restored.gm.view.sessionResults;
  await restored.app.close();
  const final = await setup(path);
  expect(final.gm.view.sessionResults).toEqual(results);
  expect(final.gm.view.sessionResults).toContainEqual(delivered);
  ack(await final.player.send({ type: 'login', key: seat }));
  expect(final.player.view.sessionResult).toEqual(delivered);
  ack(await final.gm.send({ type: 'startSession' }));
  expect(final.player.traffic.at(-1)).toEqual(rejected('login'));
  expect(await final.player.send({ type: 'login', key: seat })).toEqual(rejected('login'));
  const next = imported(final.gm.view.invite!.slice(-4));
  expect(await final.player.send(next)).toEqual(rejected('stale'));
  next.profile.transferId = 'another-evening';
  const renewed = await admit(final.gm, final.player, next);
  expect(renewed.id).toBe(id);
  expect(final.player.view.sessionResult).toBeUndefined();
  expect(final.player.view.turn).toBe(turn);
  expect(token(final.player).slots).toEqual(before);
  expect(final.player.view.sheet).toMatchObject({ xp: 185, money: pack.money, inventory: items });
  expect(token(final.player).actions?.action).toBe('used');
  ack(await final.gm.send({ type: 'reward', id, revision: final.player.view.sheet!.revision, xp: 0, gp: 1 }));
  expect(final.gm.view.sessionResults).toContainEqual(delivered);
  ack(await final.gm.send(finish));
  expect(final.player.view.sessionResult).toEqual({ ...delivered, transferId: 'another-evening', money: { ...pack.money, gp: 21 } });
  expect(final.gm.view.sessionResults).toHaveLength(2);
  ack(await final.gm.send({ type: 'startSession' }));
  expect(await final.player.send(imported(final.gm.view.invite!.slice(-4)))).toEqual(rejected('stale'));
});

it('synchronizes equipment with its build, without letting a profile overwrite XP or reset during combat', async () => {
  const { gm, player, code } = await setup();
  const claim = imported(code);
  const { id } = await admit(gm, player, claim);
  const inventory = [{ ...claim.profile.inventory![0]!, equipped: true }];
  const profile = { ...claim.profile, ac: 17, inventory, xp: 900 };
  const equipped = { type: 'inventory' as const, id, revision: 0, slotRevision: 0, healthRevision: 0,
    context: player.view.locationId, inventory, money: profile.money!, profile };
  expect(await player.send({ ...equipped, profile: undefined })).toEqual(rejected('differentBuild'));
  ack(await player.send(equipped));
  expect(gm.view.heroCards![id]).toMatchObject({ ac: 17, xp: 170 });
  expect(player.view.sheet).toMatchObject({ inventory, xp: 170 });
  ack(await gm.send({ type: 'turn', id }));
  expect(await player.send({ ...equipped, revision: 1, slotRevision: 1, healthRevision: 1,
    profile: claim.profile, inventory: claim.profile.inventory! })).toEqual(rejected('spendingConflict'));
  expect(gm.view.heroCards![id]!.ac).toBe(17);
  ack(await gm.send({ type: 'turn', id: null }));
  ack(await gm.send({ type: 'finishSession' }));
  ack(await gm.send({ type: 'startSession' }));
  const next = imported(gm.view.invite!.slice(-4));
  Object.assign(next.profile, { transferId: 'second-receipt', level: 11, xp: 200 });
  const renewed = await admit(gm, player, next);
  expect(renewed.id).toBe(id);
  expect(gm.view.heroCards![id]).toMatchObject({ level: 11, xp: 200 });
  expect(player.view.sheet?.inventory).toEqual(next.profile.inventory);
});

it('supports a table-created character without sending a private result to the GM or renewing its login', async () => {
  const { app, gm, player, code, tv } = await setup();
  const claim = imported(code);
  delete claim.profile.transferId;
  const { key, id } = ack(await player.send(claim));
  expect(gm.view.activeTransfers).toBe(1);
  ack(await gm.send({ type: 'reward', id: id!, revision: 0, xp: 10, gp: 0 }));
  ack(await gm.send({ type: 'finishSession' }));
  expect(player.view.sessionFinished).toBe(true);
  expect(player.view.sheet!.xp).toBe(180);
  expect(gm.view.sessionResults).toBeUndefined();
  privateTraffic(tv, 'sessionFinished', 'item-one');
  ack(await gm.send({ type: 'startSession' }));
  const other = await connect(app);
  ack(await other.send({ type: 'login', key: key! }));
  expect(other.view.sessionFinished).toBeUndefined();
  expect(other.view.sheet!.xp).toBe(180);
});

it('recovers the confirmed result from WAL after a forced host stop without close or checkpoint', async () => {
  const path = database();
  const { app, gm, player, code } = await setup(path);
  const { id, key } = await admit(gm, player, imported(code));
  ack(await gm.send({ type: 'reward', id, revision: 0, xp: 7, gp: 9 }));
  ack(await gm.send({ type: 'action', id, revision: 0, initiativeRevision: gm.view.initiativeRevision!,
    change: { kind: 'conditions', conditions: { exhaustion: 2 }, fearSource: null } }));
  expect(player.view.sheet!.exhaustion).toBe(2);
  expect(effectiveSpeed(token(player))).toBe(17);
  await app.close();

  const child = fork(new URL('./session-crash-worker.ts', import.meta.url), [path],
    { execArgv: [], windowsHide: true, timeout: 12_000 });
  const exited = once(child, 'exit');
  try {
    const response = await Promise.race([once(child, 'message'), exited]);
    expect(response[0]).toBe('confirmed');
    expect(child.kill('SIGKILL')).toBe(true);
  } finally {
    if (!child.killed && child.exitCode == null) child.kill('SIGKILL');
    await exited;
  }
  expect(statSync(path + '-wal').size).toBeGreaterThan(0);
  const next = await setup(path);
  expect(next.gm.view.activeTransfers).toBeUndefined();
  expect(next.gm.view.sessionResults).toHaveLength(1);
  expect(next.gm.view.sessionResults![0]).toMatchObject({
    transferId: 'export-one', money: { gp: 27 }, xp: 177, exhaustion: 2,
  });
  ack(await next.player.send({ type: 'login', key }));
  expect(next.player.view.sessionResult).toEqual(next.gm.view.sessionResults![0]);
  expect(next.player.view.sessionFinished).toBe(true);
  privateTraffic(next.tv, 'sessionResult', 'inventory', 'transferId', key);
}, 20_000);

it.each([false, true])('sends only confirmed hero references to the GM (moderated: %s)', async moderated => {
  const { app, gm, player, tv, code } = await setup();
  const peer = await connect(app);
  const first = ack(await peer.send(join(code, 'legacy'))).id!;
  expect(gm.view.heroCards?.[first]).toEqual({ ac: 14, level: 10, initiative: 1 });
  if (moderated) ack(await gm.send({ type: 'startSession' }));
  const claim = join(gm.view.invite!.slice(-4));
  const reference = { size: 'small', darkvision: 75, passivePerception: 16 } as const;
  Object.assign(claim.profile, reference);
  const entered = ack(await player.send(claim));
  if (moderated) {
    expect(entered.waiting).toBeDefined();
    expect(Object.keys(gm.view.heroCards!)).toEqual([first]);
    ack(await gm.send({ type: 'decide', accept: true, request: gm.view.lobby!.requests[0]!.request }));
  }
  const id = player.view.self!;
  const card = { ac: 14, level: 10, initiative: 1, ...reference };
  expect(gm.view.heroCards?.[id]).toEqual(card);
  expect(token(gm, id).figure?.size).toBe('small');
  const figure = { size: 'medium', facing: 45, side: 'party' } as const;
  ack(await gm.send({ type: 'figure', id, revision: 0, figure }));
  const profile = { ...claim.profile, ac: 19, level: 11, passivePerception: 17 };
  delete profile.darkvision;
  const update = { type: 'updateProfile', id, profile, context: player.view.locationId,
    revision: 0, healthRevision: 0, slotRevision: 0 } as const;
  expect(await peer.send(update)).toEqual(rejected('access'));
  expect(gm.view.heroCards?.[id]).toEqual(card);
  const before = [tv.traffic.length, peer.traffic.length];
  ack(await player.send(update));
  expect(gm.view.heroCards?.[id]).toEqual({ ac: 19, level: 11, initiative: 1, size: 'small', passivePerception: 17 });
  expect(token(gm, id).figure).toEqual(figure);
  expect([tv.traffic.length, peer.traffic.length]).toEqual(before);
  ack(await gm.send({ type: 'createScene', name: 'Башня', music: null }));
  expect(gm.view.heroCards?.[id]?.ac).toBe(19);
  expect(gm.view.preview?.heroCards).toBeUndefined();
  expect(gm.view.live?.heroCards).toBeUndefined();
  for (const viewer of [peer, tv, player]) privateTraffic(viewer, '"heroCards"', '"darkvision"', '"passivePerception"');
  privateTraffic(gm, claim.profile.characterId, '"skills"', '"spells"', '"profile"');
});

it.each(['transfer', 'approve'])('fills a legacy card only on confirmed %s and retains the receipt after restart', async method => {
  const path = database();
  const { app, gm, player, tv, code } = await setup(path);
  const original = join(code);
  const id = ack(await player.send(original)).id!;
  const figure = { size: 'medium', facing: 60, side: 'party' } as const;
  ack(await gm.send({ type: 'figure', id, revision: 0, figure }));
  const before = token(player);
  const sheet = player.view.sheet!;
  const oldCard = gm.view.heroCards![id];
  const extra = { size: 'small', passivePerception: 14, darkvision: 75 } as const;
  const incoming = structuredClone(original);
  const profile = incoming.profile;
  Object.assign(profile, extra);
  profile.hp.current = 1;
  profile.hp.temp = 0;
  profile.slots.used.fill(0);
  profile.resources[0]!.used++;
  profile.inspiration = true;
  const replacement = await connect(app);
  if (method === 'transfer') {
    profile.characterId = 'replacement-id';
    const pin = ack(await replacement.send({ type: 'recover', profile })).pin!;
    expect(gm.view.heroCards![id]).toEqual(oldCard);
    ack(await gm.send({ type: 'transfer', pin, id }));
  } else {
    ack(await gm.send({ type: 'startSession' }));
    incoming.code = gm.view.invite!.slice(-4);
    expect(ack(await replacement.send(incoming)).waiting?.recovery).toBe(true);
    expect(gm.view.heroCards![id]).toEqual(oldCard);
    ack(await gm.send({ type: 'decide', request: gm.view.lobby!.requests[0]!.request, accept: true }));
  }
  const accepted = replacement.traffic.find(m => m.type === 'ack' && m.key);
  const key = ack(accepted!).key!;
  expect(buildTag(profile)).toBe(sheet.build);
  const expected = { ...sheet, characterId: profile.characterId, revision: sheet.revision + (method === 'transfer' ? 1 : 0) };
  expect(replacement.view.sheet).toEqual(expected);
  expect(token(replacement)).toEqual(before);
  expect(gm.view.heroCards![id]).toEqual({ ...oldCard, ...extra });
  for (const viewer of [tv, player, replacement]) privateTraffic(viewer, '"heroCards"', '"darkvision"', '"passivePerception"');
  await app.close();

  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key }));
  expect(restored.player.view.sheet).toEqual(expected);
  expect(token(restored.player)).toEqual(before);
  expect(restored.gm.view.heroCards![id]).toEqual({ ...oldCard, ...extra });
  privateTraffic(restored.tv, '"heroCards"', '"darkvision"', '"passivePerception"');
});

it('collects a private check once per seat with the confirmed initiative modifier', async () => {
  const { app, gm, tv, player, code } = await setup();
  const other = await connect(app);
  const hero = join(code);
  hero.profile.initiative = 0;
  const { id, key } = ack(await player.send(hero));
  const peer = ack(await other.send(join(code, 'hero-private-b'))).id!;
  const context = gm.view.locationId!;
  const collect = { type: 'collectInitiative', revision: gm.view.initiativeRevision!, context } as const;
  expect(await player.send(collect)).toEqual(rejected('access'));
  const tvLength = tv.traffic.length;
  ack(await gm.send(collect));
  const call = gm.view.initiativeCall!.id;
  expect(player.view.initiativeCall?.bonuses).toEqual({ [id!]: 0 });
  const before = other.traffic.length;
  const request = { type: 'initiativeRoll', context, call, id: id!, previous: null,
    roll: { kind: 'digital', mode: 'disadvantage' } } as const;
  expect(await player.send({ ...request, id: peer })).toEqual(rejected('access'));
  expect(await player.send({ ...request, roll: { ...request.roll, bonus: 1 } })).toEqual(rejected('access'));
  ack(await player.send(request));
  const result = gm.view.initiativeCall!.entries[id!]!;
  expect(result.faces).toHaveLength(2);
  expect(result.total).toBe(Math.min(...result.faces!));
  expect(player.view.initiativeCall!.entries[id!]).toEqual(result);
  const tab = await connect(app);
  ack(await tab.send({ type: 'login', key: key! }));
  expect(await tab.send(request)).toEqual(rejected('stale'));
  expect(await tab.send({ ...request, previous: result.id })).toEqual(rejected('stale'));
  ack(await gm.send({ ...request, previous: result.id, roll: { kind: 'physical', total: -4 } }));
  expect(await gm.send({ ...request, previous: result.id })).toEqual(rejected('stale'));
  expect(other.traffic).toHaveLength(before);
  expect(tv.traffic).toHaveLength(tvLength);
  privateTraffic(other, result.id);
  privateTraffic(tv, result.id, call);
});

it('keeps another creature’s reaction intact and lets a manual repeat spend a single private die', async () => {
  const { app, player, gm, tv, code } = await setup();
  const other = await connect(app);
  const claim = join(code);
  const basic = 'act:psi-warrior-telekinetic-adept';
  const resource = 'psi-warrior-psionic-dice';
  const reaction = 'battle-smith-steel-defender#2';
  const repeat = 'psi-warrior-telekinetic-adept#0';
  // Synthetic combined character. The regular use is already spent.
  claim.profile.resources = [
    { id: basic, max: 1, used: 1, reset: 'short', unlimited: false },
    { id: resource, max: 6, used: 0, reset: 'long', unlimited: false },
  ];
  claim.profile.spells = [];
  claim.profile.abilities = [
    { id: reaction, economy: 'reaction', cost: null, addsAction: false, perTurn: null },
    { id: repeat, economy: 'bonus', cost: { res: basic, n: 1 }, addsAction: false, perTurn: null },
  ];
  const id = ack(await player.send(claim)).id!;
  ack(await other.send(join(code, 'other-hero')));
  ack(await gm.send({ type: 'turn', id }));
  const before = structuredClone(player.view);
  for (const key of [reaction, repeat]) {
    const act = { ...cast(player), type: 'act' as const,
      request: { kind: 'abilities' as const, cards: [{ id: key }] } };
    expect(await player.send(act)).toEqual(rejected('access'));
    expect(player.view).toEqual(before);
  }
  const adjust = { type: 'adjust' as const, id, context: player.view.locationId, revision: player.view.sheet!.revision,
    change: { kind: 'counter' as const, resource, delta: 1 as const } };
  ack(await player.send(adjust));
  expect(await player.send(adjust)).toEqual(rejected('stale'));
  ack(await player.send({ type: 'action', id, revision: token(player).actions?.revision ?? 0,
    initiativeRevision: player.view.initiative!.revision, change: { kind: 'bonus' } }));
  expect(token(player).actions).toMatchObject({ bonus: true, reaction: false });
  expect(player.view.sheet?.resources).toMatchObject([{ id: basic, used: 1 }, { id: resource, used: 1 }]);
  for (const client of [tv, other]) privateTraffic(client, basic, resource, reaction, repeat);
});

it('spends cards and bonus strikes once, against a confirmed profile, without exposing private counters', async () => {
  const { app, player, gm, tv, code } = await setup();
  const other = await connect(app);
  const a = join(code);
  const res = a.profile.resources[0]!.id;
  a.profile.attacks.push({ id: 'unarmed', toHit: 6, critFrom: 20, damage: '1d6+3', offHand: false });
  a.profile.abilities.push({ id: 'flurry-of-blows#0', key: 'flurry-of-blows', economy: 'bonus',
    cost: { res, n: 1 }, grants: 2, addsAction: false, perTurn: null });
  const id = ack(await player.send(a)).id!;
  ack(await other.send(join(code, 'other-hero')));
  ack(await gm.send({ type: 'turn', id }));
  const act = (request: Extract<Command, { type: 'act' }>['request']) => ({
    ...cast(player), type: 'act' as const, request,
  });
  const attack = act({ kind: 'attack', attackId: 'unarmed' });
  const effects = { kind: 'abilities' as const, cards: [{ id: 'flurry-of-blows#0' }] };
  for (const sender of [other, tv, gm]) expect(await sender.send(attack)).toEqual(rejected('access'));
  const early = act(effects);
  expect(await player.send(early)).toEqual(rejected('access'));
  expect(player.view.sheet?.resources[0]?.used).toBe(0);
  ack(await player.send(attack));
  expect(await player.send(early)).toEqual(rejected('stale'));
  const use = act(effects);
  ack(await player.send(use));
  const snapshots = player.traffic.length;
  ack(await player.send(use));
  expect(player.traffic.length).toBe(snapshots + 1);
  expect(player.view.sheet).toMatchObject({ revision: 2, operation: use.operation,
    turnActs: { attacks: 1, pool: { left: 2 } }, resources: [{ used: 1 }] });
  expect(token(player).actions).toMatchObject({ action: 'used', bonus: true });
  ack(await player.send(act(attack.request)));
  expect(player.view.sheet?.turnActs?.pool?.left).toBe(1);
  ack(await player.send({ type: 'advance', id, revision: player.view.initiative!.revision }));
  expect(player.view.sheet?.turnActs).toBeUndefined();
  expect(player.view.sheet?.resources[0]?.used).toBe(1);
  for (const client of [tv, other]) privateTraffic(client, res, use.operation, 'flurry-of-blows', '"turnActs"');
});

// Synthetic ability. Costs and action economy come from the admitted profile,
// never from the label or the area the owner supplies.
async function abilityScene() {
  const { app, player, gm, tv, code } = await setup();
  const other = await connect(app);
  const claim = join(code);
  const res = claim.profile.resources[0]!.id;
  const card = 'test-wave#0';
  claim.profile.abilities.push({ id: card, key: 'test-wave', economy: 'action',
    cost: { res, n: 1 }, perTurn: null, addsAction: false });
  const actor = ack(await player.send(claim)).id!;
  ack(await other.send(join(code, 'observer')));
  const { x, y } = token(player);
  const add = async (name: string, hidden: boolean) => {
    ack(await gm.send({ type: 'add', at: { x: x - 1, y: hidden ? y - 1 : y },
      name, color: colors[1], speed: 30, hidden, hp: 12, ac: 11, note: '' }));
    return gm.view.tokens.find(t => t.name === name)!;
  };
  const visible = await add('Сторож', false);
  const hidden = await add('Тайный страж', true);
  ack(await gm.send({ type: 'turn', id: actor }));
  const { label: _label, request: _spell, targets: _targets, ...base } = cast(player);
  const label = 'Волна забвения';
  const act: Extract<Command, { type: 'act' }> = {
    ...base, type: 'act', request: { kind: 'abilities', cards: [{ id: card }] },
  };
  function privateToOwner(eventId: string) {
    for (const client of [tv, other]) {
      privateTraffic(client, eventId, base.operation, label, card, res, '"outcome"', '"casts"', hidden.id, hidden.name);
    }
    privateTraffic(player, hidden.id, hidden.name, '"participants"', '"casts"', '"snapshot"', 'Сверьте действие умения');
    expect(gm.view.preview?.outcome).toBeUndefined();
  }
  return { gm, player, other, visible, hidden, act, label, privateToOwner, origin: { x, y } };
}

it('checks ability targets before committing, charges once and undoes both the action and the private notice', async () => {
  const { gm, player, other, visible, hidden, act, label, privateToOwner } = await abilityScene();
  const abilityAim = { label, targets: [visible.id], range: 15 };
  const cmd = { ...act, abilityAim };
  const before = structuredClone(player.view);
  expect(await other.send(cmd)).toEqual(rejected('access'));
  for (const targets of [[hidden.id], [visible.id, hidden.id]]) {
    expect(await player.send({ ...cmd, abilityAim: { ...abilityAim, targets } })).toEqual(rejected('access'));
  }
  for (const targets of [[], [visible.id, visible.id]]) {
    expect(await player.send({ ...cmd, abilityAim: { ...abilityAim, targets } })).toEqual(rejected('invalid'));
  }
  expect(player.view).toEqual(before);
  expect(gm.view.casts).toBeUndefined();
  ack(await player.send(cmd));
  const result = gm.view.outcome!;
  expect(result).toMatchObject({ actor: act.id, label, private: true, pending: expect.any(String),
    results: [{ id: visible.id, pending: expect.any(String) }] });
  expect(gm.view.casts).toEqual([{ id: act.id, label, ability: true, operation: act.operation, outcomeId: result.id,
    targets: [visible.id], range: 15, level: 0 }]);
  expect(player.view.outcome).toMatchObject({ id: result.id, label, results: [{ id: visible.id }] });
  expect(player.view.sheet).toMatchObject({ revision: act.revision + 1, resources: [{ used: 1 }], operation: act.operation });
  expect(token(player).actions?.action).toBe('used');
  expect(token(gm, visible.id).health).toEqual(visible.health);
  const gmFrames = gm.traffic.length, playerFrames = player.traffic.length;
  ack(await player.send(cmd));
  expect(gm.traffic).toHaveLength(gmFrames);
  expect(player.traffic).toHaveLength(playerFrames + 1);
  expect(gm.view.undo?.id).toBe(result.id);
  ack(await gm.send({ type: 'undo', id: result.id }));
  for (const client of [gm, player]) expect(client.view.outcome).toMatchObject({ id: result.id, undone: true });
  expect(gm.view.casts ?? []).toHaveLength(0);
  expect(player.view.sheet?.resources).toEqual(before.sheet?.resources);
  expect(token(player).actions?.action ?? null).toBeNull();
  expect(await player.send(cmd)).toEqual(rejected('stale'));
  expect(await gm.send({ type: 'undo', id: result.id })).toEqual(rejected('stale'));
  privateToOwner(result.id);
});

// DMG 2014 p. 250. A one-cell-radius circle at the hero's corner covers
// all four adjacent cells, including the caster's and the hidden target's.
it('keeps hidden ability hits in the GM snapshot and excludes the actor for a self-origin area', async () => {
  const { gm, player, visible, hidden, act, label, origin, privateToOwner } = await abilityScene();
  const area: Area = { ...sphere, origin, size: 5 };
  const abilityAim = { label, targets: [], area, range: 'self' as const };
  expect(await player.send({ ...act, abilityAim: { ...abilityAim, targets: [visible.id] } })).toEqual(rejected('invalid'));
  expect(player.view.sheet?.resources[0]?.used).toBe(0);
  ack(await player.send({ ...act, abilityAim }));
  const result = gm.view.outcome!;
  const notice = gm.view.casts![0]!;
  expect(notice).toMatchObject({ ability: true, level: 0, operation: act.operation, label, range: 'self',
    area, targets: [], outcomeId: result.id, snapshot: { caster: { id: act.id } } });
  expect(notice.snapshot!.targets.map(t => t.id)).toEqual([visible.id, hidden.id]);
  expect(notice.snapshot!.targets[1]).toMatchObject({ name: hidden.name, hidden: true });
  expect(result.results.map(r => r.id)).toEqual([visible.id, hidden.id]);
  expect(result.results.every(r => r.pending && r.applied == null)).toBe(true);
  expect(result.participants).toContainEqual({ id: hidden.id, name: hidden.name, hidden: true });
  expect(player.view.outcome?.results.map(r => r.id)).toEqual([visible.id]);
  expect(player.view.sheet?.resources[0]?.used).toBe(1);
  for (const target of [visible, hidden]) expect(token(gm, target.id).health).toEqual(target.health);
  ack(await gm.send({ type: 'undo', id: result.id }));
  expect(player.view.outcome?.results.map(r => r.id)).toEqual([visible.id]);
  expect(player.view.sheet?.resources[0]?.used).toBe(0);
  privateToOwner(result.id);
  // The same footprint at a freely chosen point should include the actor.
  const { label: _label, request: _spell, targets: _targets, ...base } = cast(player);
  ack(await player.send({ ...base, type: 'act', request: act.request, abilityAim: { ...abilityAim, range: 15 } }));
  expect(gm.view.outcome!.results.map(r => r.id)).toEqual([act.id, visible.id, hidden.id]);
  expect(player.view.outcome!.results.map(r => r.id)).toEqual([act.id, visible.id]);
  privateToOwner(gm.view.outcome!.id);
});

// PHB 2014 pp. 197–198 / SRD 5.1 pp. 97–98. Starting at zero and
// falling to zero use different massive damage thresholds.
it.each([
  { current: 17, amount: 43, fail: 0 }, { current: 17, amount: 44, fail: 3 },
  { current: 0, amount: 1, fail: 1 }, { current: 0, amount: 23, fail: 1 },
  { current: 0, amount: 24, fail: 3 }, { current: 0, amount: 1, critical: true, fail: 2 },
])('applies $amount damage at $current HP with 3 temporary HP, critical $critical', async ({ current, amount, critical, fail }) => {
  const { gm, tv, player, code } = await setup();
  const id = ack(await player.send(join(code))).id!;
  const hp = { max: 24, current, temp: 3 };
  if (!current) {
    ack(await gm.send({ type: 'health', id, revision: 0, change: { kind: 'set', ...hp },
      deathSaves: { ok: 0, fail: 0, stable: true } }));
  }
  const damage = { type: 'health' as const, id, revision: token(player).healthRevision ?? 0,
    change: { kind: 'damage' as const, amount, critical: critical ? true as const : undefined } };
  if (current) expect(await gm.send({ ...damage, change: { ...damage.change, critical: true } })).toEqual(rejected('invalid'));
  ack(await gm.send(damage));
  expect(token(player).health).toEqual({ max: 24, current: 0, temp: Math.max(0, 3 - amount) });
  expect(player.view.sheet?.deathSaves).toEqual({ ok: 0, fail });
  expect(gm.view.undo?.healthTarget).toBe(id);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(token(player).health).toEqual(hp);
  expect(player.view.sheet?.deathSaves).toEqual(current ? undefined : { ok: 0, fail: 0, stable: true });
  ack(await gm.send({ ...damage, revision: token(player).healthRevision! }));
  ack(await gm.send({ type: 'health', id, revision: token(player).healthRevision!, change: { kind: 'heal', amount: 1 } }));
  expect(token(player).health?.current).toBe(1);
  expect(player.view.sheet?.deathSaves).toBeUndefined();
  privateTraffic(tv, '"deathSaves"', '"healthTarget"', '"critical"');
});

it('rejects stale or foreign counter corrections, projects death saves only to the owner and restores them on undo', async () => {
  const { player, gm, tv, code } = await setup();
  const id = ack(await player.send(join(code))).id!;
  const context = player.view.locationId!;
  const spend = { type: 'adjust' as const, context, id, revision: 0, change: { kind: 'pact' as const, delta: 1 as const } };
  expect(await gm.send(spend)).toEqual(rejected('access'));
  ack(await player.send(spend));
  expect(await player.send(spend)).toEqual(rejected('stale'));
  expect(await player.send({ ...spend, revision: 1 })).toEqual(rejected('range'));
  ack(await player.send({ ...spend, revision: 1, change: {
    kind: 'counter', resource: player.view.sheet!.resources[0]!.id, delta: 1,
  } }));
  ack(await player.send(cast(player)));
  expect(player.view.sheet?.concentration).toBeTruthy();
  ack(await gm.send({ type: 'health', id, revision: 0, change: { kind: 'damage', amount: 20 } }));
  expect(player.view.sheet).toMatchObject({ deathSaves: { ok: 0, fail: 0 }, concentration: null });
  expect(gm.view.tokens.find(t => t.id === id)!.deathSaves).toEqual({ ok: 0, fail: 0 });
  const set = { type: 'health' as const, id, revision: 1, deathSaves: { ok: 1, fail: 2 },
    change: { kind: 'set' as const, max: 24, current: 0, temp: 0 } };
  expect(await player.send({ ...set, change: { ...set.change, current: 2 } })).toEqual(rejected('invalid'));
  ack(await player.send(set));
  const before = player.view.sheet!.revision;
  ack(await gm.send({ type: 'health', id, revision: 2, change: { kind: 'heal', amount: 2 } }));
  expect(player.view.sheet?.deathSaves).toBeUndefined();
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(player.view.sheet?.revision).toBeGreaterThan(before + 1);
  expect(player.view.sheet?.deathSaves).toEqual({ ok: 1, fail: 2 });
  expect(token(player).health?.current).toBe(0);
  privateTraffic(tv, '"deathSaves"', '"concentration"', '"resources"');
});

it('caps failures at three after a critical hit at zero HP (PHB 2014 p. 197)', async () => {
  const { gm, player, tv, code } = await setup();
  const id = ack(await player.send(join(code))).id!;
  ack(await gm.send({ type: 'health', id, revision: 0, deathSaves: { ok: 1, fail: 2 },
    change: { kind: 'set', max: 24, current: 0, temp: 0 } }));
  ack(await gm.send({ type: 'health', id, revision: 1, change: { kind: 'damage', amount: 1, critical: true } }));
  expect(player.view.sheet?.deathSaves).toEqual({ ok: 1, fail: 3 });
  expect(token(player).health?.current).toBe(0);
  privateTraffic(tv, '"deathSaves"', '"healthTarget"', '"critical"');
});

it('rebinds only a matching profile after a GM transfer and rejects an outdated local balance', async () => {
  const { app, gm, tv, player, code } = await setup();
  const original = join(code);
  const { id, key } = ack(await player.send(original));
  ack(await gm.send({ type: 'turn', id: id! }));
  ack(await player.send(cast(player)));
  const replacement = await connect(app);
  const wrong = ack(await replacement.send({ type: 'recover', profile: { ...original.profile, ac: 17 } })).pin!;
  expect(await gm.send({ type: 'transfer', pin: wrong, id: id! })).toEqual(rejected('differentBuild'));
  expect(replacement.traffic).toEqual([{ type: 'ack', pin: wrong }, rejected('access')]);
  const profile = { ...original.profile, characterId: 'new-local-id' };
  const pin = ack(await replacement.send({ type: 'recover', profile })).pin!;
  expect(await gm.send({ type: 'transfer', pin: wrong, id: id! })).toEqual(rejected('pin'));
  ack(await gm.send({ type: 'transfer', pin, id: id! }));
  expect(replacement.view.sheet?.characterId).toBe(profile.characterId);
  expect(token(replacement).slots?.levels[1]?.current).toBe(1);
  expect(token(replacement).actions?.action).toBe('used');
  expect(player.traffic.at(-1)).toEqual(rejected('login'));
  expect(await player.send({ type: 'login', key: key! })).toEqual(rejected('login'));
  privateTraffic(tv, profile.characterId, '"sheet"', '"profile"');
});

it('updates a build only between encounters and never reloads spent counters from the phone', async () => {
  const { gm, tv, player, code } = await setup();
  const original = join(code);
  const id = ack(await player.send(original)).id!;
  const next = structuredClone(original.profile);
  next.hp.current = 24;
  next.hp.max = 32;
  next.level++;
  next.slots.max[1] = 4;
  next.slots.used[1] = 0;
  next.pact!.used = 0;
  const update = { type: 'updateProfile' as const, id, profile: next, revision: 0, healthRevision: 0,
    slotRevision: 0, context: player.view.locationId };
  ack(await gm.send({ type: 'turn', id }));
  expect(await player.send(update)).toEqual(rejected('access'));
  ack(await gm.send({ type: 'turn', id: null }));
  expect(await gm.send(update)).toEqual(rejected('access'));
  expect(await player.send({ ...update, profile: { ...next, level: 9 } })).toEqual(rejected('spendingConflict'));
  expect(await player.send({ ...update, healthRevision: 5 })).toEqual(rejected('stale'));
  const before = player.view.sheet?.build;
  ack(await player.send(update));
  expect(await player.send(update)).toEqual(rejected('stale'));
  expect(token(player).health).toMatchObject({ current: 17, max: 32 });
  expect(token(player).slots?.levels[1]).toMatchObject({ current: 3, max: 4 });
  expect(player.view.sheet?.build).not.toBe(before);
  expect(player.view.sheet?.pact?.used).toBe(1);
  privateTraffic(tv, '"sheet"', '"profile"', '"build"', '"health"');
});

it('binds two same-name heroes separately, refuses duplicate imports and authorizes only the seat owner', async () => {
  const { app, gm, tv, player, code } = await setup();
  const other = await connect(app);
  const guest = await connect(app);
  const a = join(code), b = join(code, 'hero-private-b');
  expect(await guest.send({ ...a, speed: 99 })).toEqual(rejected('invalid'));
  expect(await guest.send({ ...a, name: 'Копия' })).toEqual(rejected('invalid'));
  const personal = { ...a.profile, notes: 'Приватная запись' };
  expect(await guest.send({ ...a, profile: personal })).toEqual(rejected('invalid'));
  const first = ack(await player.send(a));
  const second = ack(await other.send(b));
  expect(first.id).not.toBe(second.id);
  expect(await guest.send(a)).toEqual(rejected('duplicateHero'));
  expect(guest.traffic.every(m => m.type === 'reject')).toBe(true);
  expect(gm.view.tokens.filter(t => t.kind === 'hero')).toHaveLength(2);
  for (const [owner, own, foreign] of [[player, a, b], [other, b, a]] as const) {
    expect(owner.view.sheet).toEqual({
      characterId: own.profile.characterId, revision: 0, pact: own.profile.pact, build: expect.any(String), level: own.profile.level,
      resources: own.profile.resources, concentration: null, raging: false,
    });
    expect(token(owner)).toMatchObject({
      health: own.profile.hp, movement: { speed: 35, spent: 0 },
      slots: { revision: 0, levels: [{ current: 3 }, { current: 2 }, { current: 2 }] },
    });
    privateTraffic(owner, foreign.profile.characterId, '"skills"', '"spells"', '"profile"');
  }
  const request = cast(player);
  for (const sender of [other, tv, gm, guest]) expect(await sender.send(request)).toEqual(rejected('access'));
  expect(await other.send({ ...request, id: second.id! })).toEqual(rejected('access'));
  expect(await player.send({ type: 'slots', id: first.id!, revision: 0, change: { kind: 'set', limits: Array(9).fill(9) } }))
    .toEqual(rejected('access'));
  expect(player.view.sheet?.revision).toBe(0);
  expect(other.view.sheet?.revision).toBe(0);
  for (const viewer of [gm, tv]) privateTraffic(viewer, first.key!, second.key!, a.profile.characterId, b.profile.characterId, personal.notes);
  privateTraffic(tv, '"health"', '"slots"', '"resources"');
});

it('uses sheet darkvision in combat and rejects invisible cast targets without spending slots', async () => {
  const { gm, player, code } = await setup();
  const claim = join(code);
  claim.profile.darkvision = 40;
  const id = ack(await player.send(claim)).id!;
  const target = gm.view.tokens.find(t => t.name === 'Дозорный')!;
  const distant = gm.view.tokens.find(t => t.name === 'Волк')!;
  ack(await gm.send({ type: 'lighting', context: gm.view.locationId, revision: 0,
    lighting: { ambient: 'dark', sources: [], darkvision: {} } }));
  expect(player.view.tokens.some(t => t.id === distant.id)).toBe(true);
  ack(await gm.send({ type: 'turn', id }));
  expect(player.view.tokens.some(t => t.id === target.id)).toBe(true);
  expect(player.view.tokens.some(t => t.id === distant.id)).toBe(false);
  const cmd = cast(player);
  const before = player.view;
  expect(await player.send({ ...cmd, targets: [distant.id] })).toEqual(rejected('access'));
  expect(player.view).toEqual(before);
  expect(gm.view.casts).toBeUndefined();
  ack(await player.send({ ...cmd, targets: [target.id] }));
  expect(token(player).slots!.revision).toBe(cmd.slotRevision + 1);
});

it('rejects invalid templates, hidden or removed targets and stale drafts without charging the hero', async () => {
  const { gm, player, code } = await setup();
  ack(await player.send(join(code)));
  const hidden = gm.view.tokens.find(t => t.hidden)!;
  const [removed, visible] = player.view.tokens.filter(t => t.kind === 'mob');
  const cmd = cast(player);
  ack(await gm.send({ type: 'remove', id: removed!.id }));
  const before = player.view;
  for (const targets of [[hidden.id], [removed!.id], [visible!.id, removed!.id]]) {
    expect(await player.send({ ...cmd, targets })).toEqual(rejected('access'));
  }
  for (const patch of [
    { area: { ...sphere, origin: { x: cols + 1, y: 0 } } }, { area: { ...sphere, width: 0 } },
    { area: sphere, targets: [visible!.id] }, { targets: [visible!.id, visible!.id] },
  ]) expect(await player.send({ ...cmd, ...patch })).toEqual(rejected('invalid'));
  for (const patch of [{ revision: 1 }, { slotRevision: 1 }, { actionRevision: 1 }, { initiativeRevision: 0 }]) {
    expect(await player.send({ ...cmd, ...patch })).toEqual(rejected('stale'));
  }
  expect(player.view).toEqual(before);
  expect(gm.view.casts).toBeUndefined();
  ack(await player.send({ ...cmd, targets: [visible!.id] }));
  expect(gm.view.casts).toEqual([{ id: cmd.id, operation: cmd.operation, targets: [visible!.id], label: cmd.label,
    level: 2, save: { ability: 'wis', dc: 15 } }]);
  const resolve = { type: 'resolveCast' as const, operation: cmd.operation, context: cmd.context, revision: 0, show: true };
  expect(await gm.send(resolve)).toEqual(rejected('stale'));
  ack(await gm.send({ ...resolve, show: false }));
  expect(gm.view.casts).toEqual([]);
  expect(token(player).slots?.revision).toBe(1);
  privateTraffic(player, hidden.id, hidden.name);
});

it('takes the spell attack from the registered source and treats distance as private advice for the GM', async () => {
  const { gm, tv, player, code } = await setup();
  const claim = join(code);
  claim.profile.spells[0]!.attack = 0;
  claim.profile.spells[0]!.save = null;
  ack(await player.send(claim));
  const target = player.view.tokens.find(t => t.kind === 'mob')!;
  const cmd = { ...cast(player), range: 5, attack: 99, save: { ability: 'dex', dc: 99 }, targets: [target.id] };
  const before = tv.traffic.length;
  ack(await player.send(cmd));
  expect(gm.view.casts?.[0]).toMatchObject({ attack: 0, range: 5, targets: [target.id] });
  expect(gm.view.casts?.[0]?.save).toBeUndefined();
  expect(gm.view.preview?.casts).toBeUndefined();
  expect(tv.traffic).toHaveLength(before);
  expect(token(player).slots?.revision).toBe(1);
});

it('sends the private cast only to the GM and publishes just its area after the GM confirms', async () => {
  const { app, gm, tv, player, code } = await setup();
  const other = await connect(app);
  const id = ack(await player.send(join(code))).id!;
  ack(await other.send(join(code, 'hero-private-b')));
  ack(await gm.send({ type: 'turn', id }));
  const hidden = gm.view.tokens.find(t => t.hidden)!;
  const cmd = { ...cast(player), area: sphere, range: 30 };
  const before = [tv.traffic.length, other.traffic.length];
  ack(await player.send(cmd));
  expect(gm.view.casts).toEqual([{ id, operation: cmd.operation, area: sphere, label: cmd.label, level: 2, targets: [],
    range: 30, save: { ability: 'wis', dc: 15 }, snapshot: {
      caster: { id, name: 'Лия', kind: 'hero', color: colors[0], x: 2, y: 4 }, alternating: false,
      targets: [{ id: hidden.id, name: hidden.name, x: 13, y: 2, hidden: true }],
    } }]);
  expect(player.view.sheet).toMatchObject({
    operation: cmd.operation, revision: 1, turnSpells: [{ economy: 'action', level: 2 }],
    concentration: { id: cmd.request.spellId, slot: 2 },
  });
  expect(token(player).actions?.action).toBe('used');
  const show = { type: 'resolveCast' as const, context: cmd.context, operation: cmd.operation, show: true, revision: 0 };
  for (const sender of [player, other, tv]) expect(await sender.send(show)).toEqual(rejected('access'));
  expect(await gm.send({ ...show, revision: 1 })).toEqual(rejected('stale'));
  // The two explicit denials are the only public clients' new messages.
  expect([tv.traffic.length, other.traffic.length]).toEqual(before.map(n => n + 1));
  for (const client of [player, other, tv]) expect(client.view.area).toBeUndefined();
  for (const msg of gm.traffic) if (msg.type === 'view') {
    expect(msg.view.preview).not.toHaveProperty('area');
    expect(msg.view.preview).not.toHaveProperty('casts');
    expect(msg.view.preview).not.toHaveProperty('sheet');
  }
  ack(await gm.send(show));
  expect(await gm.send(show)).toEqual(rejected('stale'));
  expect(gm.view.casts).toEqual([]);
  for (const client of [player, other, tv]) {
    expect(client.view.area).toEqual(sphere);
    privateTraffic(client, hidden.id, hidden.name, cmd.label, '"casts"');
  }
  for (const client of [other, tv]) privateTraffic(client, cmd.operation, player.view.sheet!.characterId, '"turnSpells"');
});

it('keeps counters and concentration across scenes but keeps turns and private cast notices in their own scene', async () => {
  const { player, gm, code } = await setup();
  const id = ack(await player.send(join(code))).id!;
  const first = player.view.locationId!;
  ack(await gm.send({ type: 'turn', id }));
  const second = ack(await gm.send({ type: 'createScene', name: 'Библиотека', music: null })).id!;
  const normal = cast(player);
  ack(await player.send(normal));
  expect(token(gm, id).slots).toEqual(token(player).slots);
  expect(token(gm, id).actions).toBeUndefined();
  expect(gm.view.casts).toBeUndefined();
  ack(await gm.send({ type: 'showScene', id: second }));
  expect(await player.send(normal)).toEqual(rejected('sceneChanged'));
  expect(player.view.sheet?.turnSpells).toBeUndefined();
  expect(player.view.sheet?.concentration?.slot).toBe(2);
  const pact = cast(player);
  ack(await player.send({ ...pact, request: { ...pact.request, source: 'pact' } }));
  expect(player.view.sheet?.concentration?.slot).toBe(3);
  expect(gm.view.casts?.[0]?.level).toBe(3);
  const grant = cast(player);
  const resourceId = player.view.sheet!.resources[0]!.id;
  ack(await player.send({ ...grant, request: { ...grant.request, source: null, resourceId } }));
  ack(await gm.send({ type: 'showScene', id: first }));
  expect(gm.view.casts?.map(c => c.operation)).toEqual([normal.operation]);
  expect(player.view.sheet).toMatchObject({
    revision: 3, operation: grant.operation, pact: { used: 2 }, resources: [{ id: resourceId, used: 1 }],
    concentration: { slot: 2 }, turnSpells: [{ economy: 'action', level: 2 }],
  });
  expect(token(player).actions?.action).toBe('used');
  expect(token(player).slots?.levels[1]?.current).toBe(1);
  expect(await player.send(normal)).toEqual(rejected('stale'));
  ack(await player.send({ type: 'advance', id, revision: player.view.initiative!.revision }));
  expect(player.view.sheet?.turnSpells).toBeUndefined();
});

it('recovers an unobserved result after SQLite restart, deduplicates retries and transfers the binding with its seat', async () => {
  const file = database();
  const { app, gm, player, code } = await setup(file);
  const { key, id } = ack(await player.send(join(code)));
  ack(await gm.send({ type: 'turn', id: id! }));
  const cmd = { ...cast(player), area: sphere };
  await player.close();

  // Drop the connection without a response handler for the cast. Only the
  // GM sees the write before shutdown. The phone must reconcile on login.
  const socket = await app.injectWS('/api/table');
  const login = once(socket, 'message');
  socket.send(JSON.stringify({ type: 'login', key }));
  ack(JSON.parse(String((await login)[0])));
  const closed = once(socket, 'close');
  socket.send(JSON.stringify(cmd));
  socket.close();
  await closed;
  expect(gm.view.casts?.map(c => c.operation)).toEqual([cmd.operation]);
  await app.close();

  const restored = await setup(file);
  const phone = restored.player;
  ack(await phone.send({ type: 'login', key: key! }));
  expect(phone.view.self).toBe(id);
  expect(phone.view.sheet).toMatchObject({ characterId: 'hero-private-a', operation: cmd.operation, revision: 1 });
  expect(token(phone).slots?.levels[1]?.current).toBe(1);
  expect(token(phone).actions?.action).toBe('used');
  const before = phone.view;
  ack(await phone.send(cmd));
  expect(phone.view).toEqual(before);
  expect(restored.gm.view.casts).toHaveLength(1);
  ack(await restored.gm.send({ type: 'resolveCast', operation: cmd.operation, context: cmd.context, show: false, revision: 0 }));
  ack(await phone.send(cmd));
  expect(restored.gm.view.casts).toEqual([]);

  const replacement = await connect(restored.app);
  expect(await replacement.send(join(restored.code))).toEqual(rejected('duplicateHero'));
  const pin = ack(await replacement.send({ type: 'recover' })).pin!;
  ack(await restored.gm.send({ type: 'transfer', pin, id: id! }));
  expect(replacement.view.self).toBe(id);
  expect(replacement.view.sheet).toEqual(before.sheet);
  expect(token(replacement)).toEqual(token(phone));
  expect(await phone.send(cmd)).toEqual(rejected('access'));
  expect(await phone.send({ type: 'login', key: key! })).toEqual(rejected('login'));
  ack(await replacement.send(cmd));
  expect(token(replacement).slots?.revision).toBe(1);
  privateTraffic(restored.tv, cmd.operation, cmd.label, cmd.request.spellId, 'hero-private-a');
});

// PHB 2014 pp. 191–192, 204–205 / DMG 2014 p. 250. The near edge of
// the large guard intersects the sphere, even though its anchor is outside.
it('freezes the complete area roster once, including secret and partially fogged figures, through restart and undo', async () => {
  const file = database();
  const { app, gm, tv, player, code } = await setup(file);
  const claim = join(code);
  claim.profile.spells[0]!.concentration = false;
  const { id, key } = ack(await player.send(claim));
  const peer = await connect(app);
  ack(await peer.send(join(code, 'observer')));
  const guard = gm.view.tokens.find(t => t.name === 'Дозорный')!;
  const wolf = gm.view.tokens.find(t => t.name === 'Волк')!;
  const hidden = gm.view.tokens.find(t => t.hidden)!;
  const figure = { size: 'large', side: 'enemy', facing: 90 } as const;
  ack(await gm.send({ type: 'figure', id: guard.id, figure, revision: 0 }));
  const context = gm.view.locationId;
  const mask = paintFog(undefined, defaultGrid, { kind: 'brush', radius: 0, points: [{ x: 10, y: 5 }] }, false);
  ack(await gm.send({ type: 'fog', context, mask, revision: 0, mapRevision: 0 }));
  expect(player.view.tokens.map(t => t.id)).not.toContain(guard.id);
  const rules = (alternating: boolean) => gm.send({
    type: 'terrain', context, revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision!,
    change: { kind: 'rules', strictness: 'block', alternating },
  });
  ack(await rules(true));
  const area: Area = { ...sphere, origin: { x: 13, y: 4 }, size: 10 };
  // Forged snapshot data is outside the input schema. Only the server may select hits.
  const cmd = { ...cast(player), area, label: 'Дребезги', snapshot: { targets: [{ id: 'forged' }] } };
  const before = [tv, peer].map(c => c.traffic.length);
  const hp = gm.view.tokens.map(t => t.health);
  ack(await player.send(cmd));
  expect([tv, peer].map(c => c.traffic.length)).toEqual(before);
  expect(gm.view.tokens.map(t => t.health)).toEqual(hp);
  const snapshot = {
    caster: { id, name: 'Лия', x: 2, y: 4, kind: 'hero', color: colors[0] }, alternating: true,
    targets: [
      { id: guard.id, name: guard.name, x: 10, y: 4, figure, fogged: true },
      { id: wolf.id, name: wolf.name, x: 12, y: 5 },
      { id: hidden.id, name: hidden.name, x: 13, y: 2, hidden: true },
    ],
  };
  expect(gm.view.casts?.[0]?.snapshot).toEqual(snapshot);
  // Remove a target, move another out, move the caster in and change the board.
  ack(await gm.send({ type: 'remove', id: hidden.id }));
  ack(await gm.send({ type: 'move', id: wolf.id, from: { x: 12, y: 5 }, at: { x: 6, y: 0 }, relocate: true, turn: null }));
  ack(await gm.send({ type: 'move', id: id!, from: { x: 2, y: 4 }, at: { x: 12, y: 5 }, relocate: true, turn: null }));
  ack(await gm.send({ type: 'fog', context, mask: null, revision: gm.view.fogRevision!, mapRevision: 0 }));
  ack(await gm.send({ type: 'figure', id: guard.id, figure: { ...figure, size: 'medium' }, revision: 1 }));
  ack(await rules(false));
  expect(gm.view.casts?.[0]?.snapshot).toEqual(snapshot);
  for (const client of [player, peer, tv]) privateTraffic(client, hidden.id, hidden.name, cmd.label, '"snapshot"', '"casts"');
  for (const m of gm.traffic) if (m.type === 'view') expect(m.view.preview?.casts).toBeUndefined();
  await app.close();

  const next = await setup(file);
  ack(await next.player.send({ type: 'login', key: key! }));
  ack(await next.player.send(cmd));
  expect(next.gm.view.casts).toHaveLength(1);
  expect(next.gm.view.casts?.[0]?.snapshot).toEqual(snapshot);
  expect(token(next.player).slots?.revision).toBe(1);
  const show = { type: 'resolveCast', operation: cmd.operation, context, revision: 0, show: true } as const;
  ack(await next.gm.send(show));
  expect(next.gm.view.casts).toEqual([]);
  for (const viewer of [next.tv, next.player]) expect(viewer.view.area).toEqual(area);
  ack(await next.gm.send({ type: 'undo', id: next.gm.view.undo!.id }));
  expect(next.gm.view.casts?.[0]?.snapshot).toEqual(snapshot);
  expect(next.tv.view.area).toBeUndefined();
  ack(await next.gm.send({ ...show, show: false }));
  ack(await next.player.send(cmd));
  expect(next.gm.view.casts).toEqual([]);
  expect(token(next.player).slots?.revision).toBe(1);
  for (const viewer of [next.tv, next.player]) privateTraffic(viewer, hidden.id, hidden.name, cmd.label, '"snapshot"', '"casts"');
});

it('records each miniature sharing a cell once and distinguishes an empty area from a missing snapshot', async () => {
  const { gm, player, code } = await setup();
  const { id } = ack(await player.send(join(code)));
  const at = { x: 3, y: 5 };
  ack(await gm.send({
    type: 'add', at, name: 'Дух', color: colors[1], speed: 30, hidden: false, hp: 8, ac: 10, note: 'Тайна',
    count: 2, figure: { size: 'tiny', side: 'enemy', facing: 0 },
  }));
  const pair = gm.view.tokens.filter(t => t.name.startsWith('Дух'));
  expect(pair).toHaveLength(2);
  for (const t of pair) expect(t).toMatchObject(at);
  const area: Area = { ...sphere, size: 5, origin: at };
  ack(await player.send({ ...cast(player), area }));
  const targets = gm.view.casts![0]!.snapshot!.targets;
  expect(targets.map(t => t.id)).toEqual([id, ...pair.map(t => t.id)]);
  expect(JSON.stringify(targets)).not.toMatch(/Тайна|health|movement|stats|portrait/);
  ack(await player.send({ ...cast(player), area: { ...area, origin: { x: 0, y: 0 } } }));
  expect(gm.view.casts![1]!.snapshot!.targets).toEqual([]);
  expect(gm.view.casts![0]!.snapshot!.targets).toEqual(targets);
});

it('keeps the original name and coordinates private when a hidden target is later revealed elsewhere', async () => {
  const { gm, player, tv, code } = await setup();
  ack(await player.send(join(code)));
  const hidden = gm.view.tokens.find(t => t.hidden)!;
  const cmd = { ...cast(player), area: sphere };
  ack(await gm.send({ type: 'createScene', name: 'Другая локация', music: null }));
  ack(await player.send(cmd));
  expect(gm.view.casts).toBeUndefined();
  expect(gm.view.live?.locationId).toBe(cmd.context);
  expect(gm.view.live?.casts).toBeUndefined();
  ack(await gm.send({ type: 'showScene', id: cmd.context! }));
  const at = { x: 6, y: 1 };
  ack(await gm.send({ type: 'move', id: hidden.id, turn: null, from: { x: hidden.x, y: hidden.y }, at, relocate: true }));
  ack(await gm.send({ type: 'edit', id: hidden.id, name: 'Проводник', speed: 30, color: hidden.color }));
  for (const viewer of [player, tv]) privateTraffic(viewer, hidden.id, hidden.name);
  ack(await gm.send({ type: 'hide', id: hidden.id, hidden: false }));
  expect(gm.view.casts![0]!.snapshot!.targets).toEqual([
    { id: hidden.id, name: hidden.name, x: hidden.x, y: hidden.y, hidden: true },
  ]);
  for (const viewer of [player, tv]) {
    expect(token(viewer, hidden.id)).toMatchObject({ ...at, name: 'Проводник' });
    privateTraffic(viewer, '"snapshot"', '"casts"', cmd.label, hidden.name);
  }
  for (const msg of gm.traffic) if (msg.type === 'view') {
    expect(msg.view.preview?.casts).toBeUndefined();
    expect(msg.view.live?.casts).toBeUndefined();
  }
});

it('opens a pre-snapshot SQLite area notice without guessing historical targets or rebilling the caster', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const file = database();
  const { app, gm, player, code } = await setup(file);
  const { key } = ack(await player.send(join(code)));
  const cmd = { ...cast(player), area: sphere };
  ack(await player.send(cmd));
  expect(gm.view.casts![0]!.snapshot!.targets).toHaveLength(1);
  await app.close();
  const db = new DatabaseSync(file);
  try {
    db.exec("UPDATE journal SET snapshot = json_remove(snapshot, '$.scenes[0].casts[0].snapshot') WHERE action = 'cast'");
  } finally { db.close(); }
  const restored = await setup(file);
  ack(await restored.player.send({ type: 'login', key: key! }));
  ack(await restored.player.send(cmd));
  const notice = restored.gm.view.casts![0]!;
  expect(notice).toMatchObject({ operation: cmd.operation, area: sphere, targets: [] });
  expect(notice).not.toHaveProperty('snapshot');
  expect(token(restored.player).slots?.revision).toBe(1);
  ack(await restored.gm.send({ type: 'resolveCast', operation: cmd.operation, context: cmd.context, show: true, revision: 0 }));
  expect(restored.gm.view.casts).toEqual([]);
  expect(restored.tv.view.area).toEqual(sphere);
  for (const client of [restored.player, restored.tv]) privateTraffic(client, '"casts"', '"snapshot"', cmd.label);
});
