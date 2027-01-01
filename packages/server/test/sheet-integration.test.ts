import { commandFor } from './battle-play.ts';
import { openStates } from '@vtt/shared/table/effects.ts';
import { fork } from 'node:child_process';
import { statSync } from 'node:fs';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { ack, connect, database, fileFor, liveOf, gather, setup } from './table-fixture.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { effectiveSpeed } from '@vtt/shared/table/movement-speed.ts';
import { buildTag, sameBuild } from '@vtt/shared/table/reconcile.ts';
import { colors, cols, defaultGrid, type Area, type BattlePick, type Command } from '@vtt/shared/table/protocol.ts';
import { paintFog } from '@vtt/shared/table/fog.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const sphere: Area = { kind: 'sphere', origin: { x: 13, y: 2 }, size: 15, width: 5, angle: 0 };
const rejected = (reason: string) => ({ type: 'reject', reason });
const token = (client: Client, id = client.view.self) => client.view.tokens.find(t => t.id === id)!;
// Synthetic names deliberately coincide. The binding belongs to the seat
// and the character ID, never to the display name or an uploaded secret.
function join(code: string, characterId = 'hero-private-a') {
  const stats = { str: 0, dex: 1, con: 2, int: 4, wis: 0, cha: 1 };
  const spell: HeroProfile['spells'][number] = {
    id: 'blur', classId: 'wizard', level: 2, economy: 'action', concentration: true,
    attack: null, save: { ability: 'wis', dc: 15 }, feature: null, resourceId: null,
    fixedSlot: null, ritual: false, ritualOnly: false,
  };
  const resourceId = 'gift:' + characterId.split('-').at(-1);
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

/** Лист целиком несёт и вещи. */
const whole = (profile: HeroProfile): HeroProfile => ({ ...profile, inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, xp: 0 });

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
  ack(await gm.send({ type: 'level', change: { kind: 'grant', heroes: [id] } }));
  ack(await player.send({ type: 'hero', id, profile: whole({ ...claim.profile, level: 11 }), base: { sheet: 0, health: 0, slots: 0 } }));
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
  expect(token(player).movement).toMatchObject({ speed: 17, speeds: { fly: 27 } });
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
  const slots = structuredClone(token(player).slots), late = cast(player);
  for (const key of ['paralyzed', 'unconscious', 'petrified', 'stunned']) {
    ack(await set({ [key]: true }));
    expect(player.view.sheet!.concentration).toBeNull();
    expect(player.view.sheet!.build).toBe(build);
    expect(() => cast(player)).toThrow('Нет действия');
    expect(await player.send({ ...late, revision: player.view.battle!.find(b => b.id === id)!.revision })).toMatchObject({ type: 'reject' });
    expect(token(player).slots).toEqual(slots);
    ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
    expect(player.view.sheet!.concentration).toEqual(focus);
    expect(openStates(token(player))).toEqual(['grappled', 'restrained']);
    // The TV shows the state, not what holds the hero or what the hero was holding.
    privateTraffic(tv, 'mark:', '"movement"', '"concentration"', '"effects"');
  }
});

// PHB 2014 pp. 48, 203, 290. A caption hangs on the concentration it came with. The
// numbers of the hero never contain the effect, so the armour class stays the same.
it('shows effects of the sheet to the GM until their concentration ends, also after a restart', async () => {
  const path = database();
  const { app, gm, player, tv, code } = await setup(path);
  const claim = join(code);
  const veil = claim.profile.spells[0]!.id;
  const plain = structuredClone(claim.profile);
  const armor = { name: 'Доспехи мага', detail: 'осталось 7 ч' };
  claim.profile.effectLabels = [armor, { name: 'Завеса', concentration: veil }, { name: 'Избранный враг', concentration: 'feature:favored-foe' }];
  claim.profile.concentration = { id: veil, slot: 2 };
  expect(sameBuild(plain, claim.profile)).toBe(true);
  const id = ack(await player.send(claim)).id!;
  const names = (client: Client) => client.view.heroCards?.[id]?.effectLabels?.map(e => e.name);
  // One hero cannot concentrate on two things. The table knows the spell.
  expect(names(gm)).toEqual(['Доспехи мага', 'Завеса']);
  expect(gm.view.heroCards![id]!.ac).toBe(14);
  const set = (conditions: Record<string, boolean>) => gm.send({
    type: 'action', id, revision: token(gm, id).actions?.revision ?? 0,
    initiativeRevision: gm.view.initiativeRevision!, change: { kind: 'conditions', conditions, fearSource: null },
  });
  ack(await set({ grappled: true }));
  expect(names(gm)).toEqual(['Доспехи мага', 'Завеса']);
  ack(await set({ stunned: true }));
  expect(names(gm)).toEqual(['Доспехи мага']);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(names(gm)).toEqual(['Доспехи мага', 'Завеса']);
  ack(await set({ stunned: true }));
  ack(await set({}));
  expect(names(gm)).toEqual(['Доспехи мага']);
  for (const viewer of [player, tv]) privateTraffic(viewer, 'effectLabels', 'Доспехи мага', 'Избранный враг');
  await app.close();
  const restored = await setup(path);
  expect(names(restored.gm)).toEqual(['Доспехи мага']);
}, 20_000);

it('keeps concentration on a feature until the hero falls, starts a spell or gives it up', async () => {
  const { gm, player, code } = await setup();
  const claim = join(code);
  claim.profile.effectLabels = [{ name: 'Избранный враг', concentration: 'feature:favored-foe' }];
  const id = ack(await player.send(claim)).id!;
  const names = () => gm.view.heroCards?.[id]?.effectLabels?.map(e => e.name);
  expect(names()).toEqual(['Избранный враг']);
  ack(await player.send(cast(player)));
  expect(player.view.sheet!.concentration).toBeTruthy();
  expect(names()).toBeUndefined();
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(names()).toEqual(['Избранный враг']);
  ack(await gm.send({ type: 'health', id, revision: token(gm, id).healthRevision ?? 0, change: { kind: 'damage', amount: 99 } }));
  expect(names()).toBeUndefined();
  expect(player.view.sheet!.focus).toBeNull();
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(names()).toEqual(['Избранный враг']);
  // The player can also give it up from the phone.
  const giveUp = () => player.send({ type: 'adjust', id, revision: player.view.sheet!.revision, context: player.view.locationId, change: { kind: 'endConcentration' } });
  expect(player.view.sheet!.focus).toBe('skill:favored-foe');
  ack(await giveUp());
  expect(names()).toBeUndefined();
  expect(player.view.sheet!.focus).toBeNull();
  expect(await giveUp()).toEqual(rejected('access'));
}, 20_000);
/** «Размытие» держится на внимании и цели не просит (PHB 2014, с. 219). */
const cast = (client: Client, pick?: BattlePick) => commandFor(client, client.view.self!, 'blur', { slot: 2, ...pick });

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

// SRD 5.1 pp. 96–98, 178–179. One damage roll, one save per creature, the hidden one included.
// Taking it back is independent of revealing the third target and moving the first.
it('undoes an area hitting friend, enemy and secret after a reveal and an independent move', async () => {
  const { app, player, gm, tv, login, visible, hidden, ally } = await skirmish(true);
  const friend = ally.view.self!, slots = token(player).slots!.levels;
  const cmd = commandFor(player, login.id!, 'shatter', { slot: 2, area: { ...sphere, origin: { x: 7, y: 3 }, size: 10 } });
  expect(await player.send({ ...cmd, pick: { ...cmd.pick, area: { ...cmd.pick.area!, size: 15 } } })).toMatchObject({ type: 'reject' });
  expect(token(player).slots!.levels).toEqual(slots);
  ack(await player.send(cmd));
  const event = gm.view.outcome!;
  expect(new Set(event.results.map(r => r.id))).toEqual(new Set([visible, hidden, friend]));
  for (const row of event.results) {
    const amount = Math.floor(event.shared!.total / (row.saved ? 2 : 1)), absorbed = row.id === friend ? 1 : 0;
    expect(token(gm, row.id).health).toMatchObject({ current: (row.id === friend ? 48 : 50) - amount + absorbed, temp: 0 });
  }
  for (const c of [tv, player, ally]) {
    expect(new Set(c.view.outcome?.results.map(r => r.id))).toEqual(new Set([visible, friend]));
    privateTraffic(c, hidden, 'Гоблин в укрытии', '"combatUndo"', '"participants"');
  }
  // The phone repeats the same request after a lost answer. Nobody is hit twice.
  const after = token(gm, hidden).health!;
  await player.send(cmd);
  expect(token(gm, hidden).health).toEqual(after);
  ack(await gm.send({ type: 'hide', id: hidden, hidden: false }));
  for (const c of [tv, player, ally]) expect(token(c, hidden)).toBeDefined();
  ack(await gm.send({ type: 'move', id: visible, from: { x: 6, y: 3 }, at: { x: 9, y: 3 }, turn: login.id!, relocate: true }));
  expect(await player.send({ type: 'undo', id: event.id })).toEqual(rejected('access'));
  await player.close();
  const back = await connect(app);
  ack(await back.send({ type: 'login', key: login.key! }));
  await back.send(cmd);
  expect(token(gm, hidden).health).toEqual(after);
  ack(await gm.send({ type: 'undo', id: event.id }));
  for (const view of [tv.view, ally.view, back.view]) expect(JSON.stringify(view.outcome ?? {})).not.toContain(hidden);
  expect(token(gm, visible)).toMatchObject({ x: 9, y: 3, health: { current: 50 } });
  expect(token(gm, hidden)).toMatchObject({ hidden: false, health: { current: 50 } });
  expect(token(ally).health).toEqual({ max: 49, current: 48, temp: 1 });
  expect(token(back).slots?.levels).toEqual(slots);
  expect(token(back).actions?.action).toBeNull();
  await back.send(cmd);
  expect(token(gm, visible).health?.current).toBe(50);
  expect(await gm.send({ type: 'undo', id: event.id })).toEqual(rejected('stale'));
});

// SRD 5.1 pp. 96, 114. A failed draft cannot consume the action.
it('checks both acid targets for visibility, range and adjacency before spending the action', async () => {
  const { gm, player, visible, hidden, login } = await skirmish();
  const splash = (...targets: string[]) => commandFor(player, login.id!, 'acid-splash', { targets });
  const before = structuredClone(token(player));
  expect(await player.send(splash(visible, hidden))).toMatchObject({ type: 'reject' });
  ack(await gm.send({ type: 'hide', id: hidden, hidden: false }));
  for (const targets of [[visible, login.id!], [visible, hidden, login.id!]])
    expect(await player.send(splash(...targets))).toMatchObject({ type: 'reject' });
  expect(token(player).actions?.action).toBe(before.actions?.action ?? null);
  ack(await player.send(splash(visible, hidden)));
  const event = gm.view.outcome!;
  expect(event.results.map(r => r.id)).toEqual([visible, hidden]);
  // A made save against a cantrip takes nothing (PHB 2014 p. 211).
  for (const row of event.results) if (row.saved) expect(row.applied ?? 0).toBe(0);
  expect(token(player).slots).toEqual(before.slots);
  expect(token(player).actions?.action).toBe('used');
  ack(await gm.send({ type: 'undo', id: event.id }));
  for (const target of [visible, hidden]) expect(token(gm, target).health?.current).toBe(50);
  expect(token(player).actions?.action).toBeNull();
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
    vitals: { elapsed: 60, effects: [] }, profiles: { powers: { genie: 'dao' } }, resourceEffects: { ward: true },
  });
  return { ...claim, source: { nickname, exportedAt: 100, character } };
}

const claimSeat = (code: string, nickname = 'Сова') => ({ type: 'returnHero', code, nickname } as const);
it('keeps exactly the same live fields and private result across a skipped export, restart and a known return', async () => {
  const path = database();
  const table = await setup(path), { app, gm, player, code, tv } = table;
  const claim = portable(code);
  const seat = await admit(gm, player, claim);
  const id = seat.id;
  ack(await gm.send({ type: 'reward', id, revision: 0, xp: 90, gp: 7 }));
  ack(await player.send({ type: 'slots', id, revision: 0, change: { kind: 'spend', level: 2 } }));
  ack(await gm.send({ type: 'health', id, revision: 0, change: { kind: 'set', max: 24, current: 11, temp: 9 } }));
  ack(await gm.send({ type: 'turn', id }));
  const before = player.view;
  const home = (await liveOf(table, id))!;
  expect(home.xp).toBe(260);
  privateTraffic(tv, 'Сова', 'character-one', 'private-choice', seat.key, 'dnd-result');
  await app.close();
  const fresh = await setup(path);
  const old = { type: 'login', key: seat.key } as const;
  const guest = await connect(fresh.app);
  // The first file again: the hero is the one at the table.
  expect(ack(await guest.send(claim)).id).toBe(id);
  expect(guest.view.sheet).toEqual(before.sheet);
  const returned = ack(await fresh.player.send(claimSeat(code, 'сОВа')));
  expect(guest.traffic.at(-1)).toEqual(rejected('taken'));
  expect(returned.admission?.character).toEqual(claim.source.character);
  expect(returned.key).not.toEqual(seat.key);
  expect(fresh.player.view.sheet).toEqual(before.sheet);
  expect(fresh.player.view.self).toEqual(before.self);
  expect(fresh.player.view.turn).toEqual(before.turn);
  expect(token(fresh.player)).toEqual(token(player));
  expect(await guest.send(old)).toEqual(rejected('taken'));
  ack(await fresh.gm.send({ type: 'reward', id, revision: before.sheet!.revision, xp: 10, gp: 5 }));
  const later = await liveOf(fresh, id);
  expect(later).toEqual({ ...home, money: { ...claim.profile.money, gp: 30 }, xp: 270 });
  const again = await connect(fresh.app);
  ack(await again.send({ type: 'login', key: returned.key! }));
  expect(await liveOf(fresh, id)).toEqual(later);
  privateTraffic(fresh.tv, 'character-one', 'private-choice', seat.key, returned.key!, 'dnd-result');
  await fresh.app.close();
  const moved = await setup(path, 'http://192.168.1.19:8090');
  // The address has changed, and a browser keeps its keys by the address: this phone knows nothing.
  expect(ack(await moved.player.send(claimSeat(code))).id).toBe(id);
  expect(moved.player.view.sheet).toEqual(fresh.player.view.sheet);
  expect(token(moved.player)).toEqual(token(fresh.player));
});

it('tells a guest only the names behind a nickname and gives away exactly the chosen one of two identically named sheets', async () => {
  const { app, gm, tv, player, code } = await setup();
  const peer = await connect(app);
  const first = await admit(gm, player, portable(code));
  const second = await admit(gm, peer, portable(code, 'two'));
  const before = peer.view;
  const guest = await connect(app);
  const rival = await connect(app);
  expect(await guest.send(claimSeat(code, 'Нет такого ника'))).toEqual(rejected('nick'));
  const row = { name: 'Лия', color: colors[0], level: 10 };
  for (const client of [guest, rival]) {
    expect(await client.send(claimSeat(code))).toEqual({ type: 'ack', choices: [{ id: first.id, ...row }, { id: second.id, ...row }] });
    privateTraffic(client, 'Сова', 'character-', 'item-', 'export-', 'private-choice', 'view', 'key');
  }
  const offset = guest.traffic.length;
  const adopted = ack(await guest.send({ ...claimSeat(code), hero: second.id }));
  expect(guest.traffic[offset]).toBe(adopted);
  expect(guest.view.sheet).toEqual(before.sheet);
  expect(guest.view.self).toEqual(second.id);
  expect(token(guest)).toEqual(token(peer));
  expect(guest.view.turn).toEqual(before.turn);
  expect(adopted.admission?.character).toEqual(portable(code, 'two').source.character);
  expect(await peer.send({ type: 'login', key: second.key })).toEqual(rejected('taken'));
  expect(await peer.send({ type: 'slots', id: second.id, revision: 0, change: { kind: 'spend', level: 1 } })).toEqual(rejected('access'));
  privateTraffic(guest, 'character-one', 'item-one', first.key, second.key);
  privateTraffic(player, 'character-two', 'item-two', second.key, adopted.key!);
  privateTraffic(tv, 'Сова', 'character-', 'item-', 'export-', 'private-choice', first.key, second.key, adopted.key!);
  ack(await gm.send({ type: 'revoke', id: second.id }));
  const spare = { type: 'returnHero', code, free: true } as const;
  expect(await rival.send(spare)).toEqual({ type: 'ack', choices: [{ id: second.id, ...row }] });
  ack(await rival.send({ ...spare, hero: second.id, nickname: 'Дятел' }));
  expect(rival.view.sheet).toEqual(before.sheet);
  expect(token(rival)).toEqual(token(peer));
  expect(gm.view.lobby?.nicknames?.[second.id]).toBe('Дятел');
});

it('requires the current invitation and a new seat after a campaign is copied, even for identical hero IDs', async () => {
  const { app, gm, player, code, key } = await setup(database());
  const claim = portable(code);
  const broken = (data: object) => ({ ...claim, source: { ...claim.source,
    character: JSON.stringify({ ...JSON.parse(claim.source.character), ...data }) } });
  for (const extra of [{ notes: 'private' }, { id: 'another' }, { xp: 100 }, { choices: { notes: 'private' } },
    { vitals: { story: 'private' } }]) {
    expect(await player.send(broken(extra))).toEqual(rejected('invalid'));
  }
  const seat = await admit(gm, player, claim);
  const before = player.view;
  const guest = await connect(app);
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
  expect(await guest.send(claimSeat(code))).toEqual(rejected('campaign'));
  expect(await guest.send({ type: 'login', key: seat.key })).toEqual(rejected('campaign'));
  privateTraffic(guest, 'character-', 'item-', 'export-', 'private-choice', 'view', 'key');
  ack(await guest.send(claimSeat(gm.view.invite!.slice(-4))));
  expect(guest.view.self).toEqual(before.self);
  // The numbers of a copy are its own: a phone must not take them for those of the first campaign.
  expect(guest.view.sheet).toEqual({ ...before.sheet, root: gm.view.campaign!.id + '/' + before.self });
  expect(guest.view.sheet!.root).not.toBe(before.sheet!.root);
  expect(token(guest)).toEqual(token(player));
});

async function admit(gm: Client, client: Client, claim: ReturnType<typeof imported> & Pick<Extract<Command, { type: 'join' }>, 'source'>) {
  const { id, key } = ack(await client.send(claim));
  expect(id).toBe(client.view.self);
  expect(key).toBeTruthy();
  expect(gm.view.online).toContain(id);
  return { id: id!, key: key! };
}

it('seats a file at once and never doubles the hero', async () => {
  const { app, gm, player, tv, code, key } = await setup();
  const claim = imported(code);
  const second = await connect(app);
  expect(await second.send({ ...claim, profile: { ...claim.profile, xp: undefined } })).toEqual(rejected('invalid'));
  const { id, key: seat } = await admit(gm, player, { ...claim, source: portable(code).source });
  privateTraffic(second, '"key"', '"view"', 'export-one', 'character-one', 'item-one');
  // The same character without a file and from a later one: the hero of the table, under the number the table knows.
  let last = player;
  for (const again of [join(code, claim.profile.characterId), { ...claim, profile: { ...claim.profile, transferId: 'new-transfer' } }]) {
    const phone = await connect(app);
    expect(ack(await phone.send(again)).id).toBe(id);
    expect(last.traffic.at(-1)).toEqual(rejected('taken'));
    last = phone;
  }
  expect(gm.view.tokens.filter(t => t.kind === 'hero')).toHaveLength(1);
  // Only the GM saves him as a file, and nobody else hears of it.
  for (const stranger of [seat, 'wrong']) expect((await fileFor({ app, key }, id, stranger)).statusCode).toBe(401);
  expect(await liveOf({ app, key }, id)).toMatchObject({ characterId: claim.profile.characterId });
  expect(last.view.sheet!.transferId).toBe(claim.profile.transferId);
  privateTraffic(tv, 'dnd-hero', 'transferId', '"inventory"', '"money"');
});

it('persists authoritative rewards, inventory, slots, HP and conditions, then issues one private result by ID after restart', async () => {
  const path = database();
  const { app, gm, tv, player, code, key } = await setup(path);
  const peer = await connect(app);
  const claim = portable(code);
  const { id, key: seat } = await admit(gm, player, claim);
  const other = await admit(gm, peer, portable(code, 'two', 'Рысь'));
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
  const delivered = await liveOf(restored, id);
  expect(restored.gm.view.turn).toEqual(turn);
  expect(delivered).toEqual({
    characterId: 'character-one', name: claim.name,
    hp: { current: 11, max: 24, temp: 0 }, inspiration: true, conditions: ['restrained'], exhaustion: 0,
    slotsUsed: [1, 2, 0, 0, 0, 0, 0, 0, 0],
    resources: [{ id: 'gift:one', used: 1 }], pactUsed: 1, concentration: { id: 'blur', slot: 2 },
    inventory: items, money: pack.money, xp: 185,
    effects: [expect.objectContaining({ key: 'concentration', on: 'character-one' }),
      expect.objectContaining({ key: 'blur', on: 'character-one' }),
      expect.objectContaining({ key: 'restrained', on: 'character-one' })],
  });
  const second = await connect(restored.app);
  ack(await second.send({ type: 'login', key: other.key }));
  expect((await fileFor(restored, id, other.key)).statusCode).toBe(401);
  expect(await liveOf(restored, other.id)).toMatchObject({ characterId: 'character-two' });
  for (const client of [peer, second]) privateTraffic(client, key, seat, 'character-one', 'export-one', 'item-one', 'sessionResults');
  for (const client of [player, restored.player]) privateTraffic(client, key, other.key, 'character-two', 'export-two', 'item-two', 'sessionResults');
  for (const display of [tv, restored.tv]) privateTraffic(display, key, seat, other.key, 'dnd-result', 'inventory', 'money', 'xp":');
  expect(JSON.stringify(restored.gm.view.preview)).not.toMatch(/dnd-result|character-one|transferId/);
  const archive = await restored.app.inject({ method: 'POST', url: '/api/table/campaigns/export', headers: {
    authorization: 'Bearer ' + restored.key, 'if-match': String(restored.gm.view.campaign!.version),
  } });
  expect(archive.statusCode).toEqual(200);
  await restored.app.close();
  const final = await setup(path);
  ack(await final.player.send({ type: 'login', key: seat }));
  expect(await liveOf(final, id)).toEqual(delivered);
  // Another phone with a later file opens the same hero, and the table keeps its own numbers.
  const next = imported(code);
  next.profile.transferId = 'another-evening';
  const phone = await connect(final.app);
  const renewed = await admit(final.gm, phone, next);
  expect(renewed.id).toBe(id);
  expect(final.player.traffic.at(-1)).toEqual(rejected('taken'));
  expect(phone.view.turn).toBe(turn);
  expect(token(phone).slots).toEqual(before);
  expect(phone.view.sheet).toMatchObject({ xp: 185, money: pack.money, inventory: items });
  expect(token(phone).actions?.action).toBe('used');
  ack(await final.gm.send({ type: 'reward', id, revision: phone.view.sheet!.revision, xp: 0, gp: 1 }));
  expect(await liveOf(final, id)).toEqual({ ...delivered, money: { ...pack.money, gp: 21 } });
});

it('synchronizes equipment with its build, without letting a profile overwrite XP, in combat too', async () => {
  const { app, gm, player, code } = await setup();
  const claim = imported(code);
  const { id } = await admit(gm, player, claim);
  const inventory = [{ ...claim.profile.inventory![0]!, equipped: true }];
  const profile = { ...claim.profile, ac: 17, inventory, xp: 900 };
  const equipped = { type: 'inventory' as const, id, revision: 0, slotRevision: 0, healthRevision: 0,
    context: player.view.locationId, inventory, money: profile.money!, profile };
  expect(await player.send({ ...equipped, profile: undefined })).toEqual(rejected('invalid'));
  ack(await player.send(equipped));
  expect(gm.view.heroCards![id]).toMatchObject({ ac: 17, xp: 170 });
  expect(player.view.sheet).toMatchObject({ inventory, xp: 170 });
  ack(await gm.send({ type: 'turn', id }));
  ack(await player.send({ ...equipped, revision: 1, slotRevision: 1, healthRevision: 1,
    profile: claim.profile, inventory: claim.profile.inventory! }));
  expect(gm.view.heroCards![id]!.ac).toBe(14);
  ack(await player.send({ ...equipped, revision: 2, slotRevision: 2, healthRevision: 2 }));
  expect(gm.view.heroCards![id]!.ac).toBe(17);
  ack(await gm.send({ type: 'turn', id: null }));
  // Entering with a later file changes nothing here either.
  const next = imported(code);
  Object.assign(next.profile, { transferId: 'second-receipt', level: 11, xp: 200 });
  const phone = await connect(app);
  expect((await admit(gm, phone, next)).id).toBe(id);
  expect(gm.view.heroCards![id]).toMatchObject({ ac: 17, level: 10, xp: 170 });
  expect(phone.view.sheet?.inventory).toEqual(inventory);
});

it('supports a table-created character: without a copy of his sheet there is no file, and his phone keeps the seat', async () => {
  const { app, gm, player, code, tv, key: gmKey } = await setup();
  const claim = imported(code);
  delete claim.profile.transferId;
  const { key, id } = ack(await player.send(claim));
  ack(await gm.send({ type: 'reward', id: id!, revision: 0, xp: 10, gp: 0 }));
  expect(gm.view.heroCards![id!]!.home).toBeUndefined();
  expect((await fileFor({ app, key: gmKey }, id!)).statusCode).toBe(404);
  expect(player.view.sheet!.xp).toBe(180);
  privateTraffic(tv, 'item-one');
  const other = await connect(app);
  ack(await other.send({ type: 'login', key: key! }));
  expect(other.view.sheet!.xp).toBe(180);
});

it('recovers the confirmed command from WAL after a forced host stop without close or checkpoint', async () => {
  const path = database();
  const { app, gm, player, code } = await setup(path);
  const { id, key } = await admit(gm, player, portable(code));
  ack(await gm.send({ type: 'reward', id, revision: 0, xp: 7, gp: 9 }));
  ack(await gm.send({ type: 'action', id, revision: 0, initiativeRevision: gm.view.initiativeRevision!,
    change: { kind: 'conditions', conditions: { exhaustion: 2 }, fearSource: null } }));
  expect(player.view.sheet!.exhaustion).toBe(2);
  expect(effectiveSpeed(token(player))).toBe(17);
  const clock = gm.view.clock!;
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
  // An hour: 600 rounds.
  expect(next.gm.view.clock).toBe(clock + 600);
  ack(await next.player.send({ type: 'login', key }));
  expect(await liveOf(next, id)).toMatchObject({
    characterId: 'character-one', money: { gp: 27 }, xp: 177, exhaustion: 2,
  });
  privateTraffic(next.tv, 'dnd-result', 'inventory', 'transferId', key);
}, 20_000);

it('sends only confirmed hero references to the GM', async () => {
  const { app, gm, player, tv, code } = await setup();
  const peer = await connect(app);
  const first = ack(await peer.send(join(code, 'legacy'))).id!;
  expect(gm.view.heroCards?.[first]).toEqual({ ac: 14, level: 10, initiative: 1, pact: { level: 3, max: 2, used: 1 } });
  const claim = join(code);
  const reference = { size: 'small' as const, darkvision: 75, passivePerception: 16, effectLabels: [{ name: 'Отравлен дома' }] };
  Object.assign(claim.profile, reference);
  ack(await player.send(claim));
  const id = player.view.self!;
  // Ячейки договора нужны панели чужого хода, обычные лежат на самой фигуре.
  const card = { ac: 14, level: 10, initiative: 1, ...reference, pact: claim.profile.pact };
  expect(gm.view.heroCards?.[id]).toEqual(card);
  expect(token(gm, id).figure?.size).toBe('small');
  const figure = { size: 'medium', facing: 45, side: 'party' } as const;
  ack(await gm.send({ type: 'figure', id, revision: 0, figure }));
  const profile = { ...claim.profile, ac: 19, level: 11, passivePerception: 17 };
  delete profile.darkvision;
  const update = { type: 'hero', id, profile: whole(profile), base: { sheet: 0, health: 0, slots: 0 } } as const;
  expect(await peer.send(update)).toEqual(rejected('access'));
  expect(gm.view.heroCards?.[id]).toEqual(card);
  ack(await gm.send({ type: 'level', change: { kind: 'grant', heroes: [id] } }));
  const before = [tv.traffic.length, peer.traffic.length];
  ack(await player.send(update));
  expect(gm.view.heroCards?.[id]).toMatchObject({ ac: 19, level: 11, initiative: 1, size: 'small', passivePerception: 17, effectLabels: reference.effectLabels });
  expect(token(gm, id).figure).toEqual(figure);
  expect([tv.traffic.length, peer.traffic.length]).toEqual(before);
  ack(await gm.send({ type: 'createScene', name: 'Башня', music: null }));
  expect(gm.view.heroCards?.[id]?.ac).toBe(19);
  expect(gm.view.preview?.heroCards).toBeUndefined();
  expect(gm.view.live?.heroCards).toBeUndefined();
  for (const viewer of [peer, tv, player]) privateTraffic(viewer, '"heroCards"', '"darkvision"', '"passivePerception"', '"effectLabels"', 'Отравлен дома');
  privateTraffic(tv, '"pact"');
  privateTraffic(gm, claim.profile.characterId, '"skills"', '"spells"', '"profile"');
});

it('fills a legacy card when the same build returns and retains the receipt after restart', async () => {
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
  const key = ack(await replacement.send(incoming)).key!;
  expect(buildTag(profile)).toBe(sheet.build);
  expect(replacement.view.sheet).toEqual(sheet);
  expect(token(replacement)).toEqual(before);
  expect(gm.view.heroCards![id]).toEqual({ ...oldCard, ...extra });
  for (const viewer of [tv, player, replacement]) privateTraffic(viewer, '"heroCards"', '"darkvision"', '"passivePerception"');
  await app.close();

  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key }));
  expect(restored.player.view.sheet).toEqual(sheet);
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
  expect(await player.send({ type: 'startScene', id: context })).toEqual(rejected('access'));
  await gather(gm);
  const call = gm.view.initiativeCall!.id;
  expect(player.view.initiativeCall?.bonuses).toEqual({ [id!]: 0 });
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
  privateTraffic(other, result.id);
  privateTraffic(tv, result.id);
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
  const raise = (change: Extract<Command, { type: 'health' }>['change']) =>
    gm.send({ type: 'health', id, revision: token(player).healthRevision!, change });
  // Healing does nothing for the dead. The GM sets the hit points by hand.
  if (fail === 3) {
    expect(await raise({ kind: 'heal', amount: 1 })).toEqual(rejected('dead'));
    ack(await raise({ kind: 'set', max: 24, current: 1, temp: 0 }));
  } else ack(await raise({ kind: 'heal', amount: 1 }));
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
  const set = { type: 'health' as const, id, revision: token(player).healthRevision!, deathSaves: { ok: 1, fail: 2 },
    change: { kind: 'set' as const, max: 24, current: 0, temp: 0 } };
  expect(await player.send({ ...set, change: { ...set.change, current: 2 } })).toEqual(rejected('down'));
  ack(await player.send(set));
  const before = player.view.sheet!.revision;
  ack(await gm.send({ type: 'health', id, revision: token(player).healthRevision!, change: { kind: 'heal', amount: 2 } }));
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

it('returns a sheet to the slots and the action it has spent, whatever its file says', async () => {
  const { app, gm, tv, player, code } = await setup();
  const original = join(code);
  const { id, key } = ack(await player.send(original));
  ack(await gm.send({ type: 'turn', id: id! }));
  ack(await player.send(cast(player)));
  const replacement = await connect(app);
  expect(ack(await replacement.send({ ...original, profile: { ...original.profile, ac: 17 } })).id).toBe(id);
  expect(gm.view.heroCards![id!]!.ac).toBe(14);
  expect(replacement.view.sheet?.characterId).toBe(original.profile.characterId);
  expect(token(replacement).slots?.levels[1]?.current).toBe(1);
  expect(token(replacement).actions?.action).toBe('used');
  expect(player.traffic.at(-1)).toEqual(rejected('taken'));
  expect(await player.send({ type: 'login', key: key! })).toEqual(rejected('taken'));
  privateTraffic(tv, original.profile.characterId, '"sheet"', '"profile"');
});

it('binds two same-name heroes separately, never doubles a sheet and authorizes only the seat owner', async () => {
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
  expect(guest.traffic.every(m => m.type === 'reject')).toBe(true);
  expect(gm.view.tokens.filter(t => t.kind === 'hero')).toHaveLength(2);
  for (const [owner, own, foreign] of [[player, a, b], [other, b, a]] as const) {
    expect(owner.view.sheet).toEqual({
      root: 'home/' + owner.view.self, epoch: '0', characterId: own.profile.characterId, revision: 0, n: 0, pact: own.profile.pact, build: expect.any(String), level: own.profile.level,
      resources: own.profile.resources, concentration: null, focus: null,
    });
    expect(token(owner)).toMatchObject({
      health: own.profile.hp, movement: { speed: 35, spent: 0 },
      slots: { revision: 0, levels: [{ current: 3 }, { current: 2 }, { current: 2 }] },
    });
    privateTraffic(owner, foreign.profile.characterId, '"skills"', '"spells"', '"profile"');
  }
  const request = cast(player);
  // The GM may cast for the player, see as-player.test.ts, but nobody else.
  for (const sender of [other, tv, guest]) expect(await sender.send(request)).toMatchObject({ type: 'reject' });
  expect(await other.send({ ...request, id: second.id! })).toMatchObject({ type: 'reject' });
  expect(await player.send({ type: 'slots', id: first.id!, revision: 0, change: { kind: 'set', limits: Array(9).fill(9) } }))
    .toEqual(rejected('access'));
  expect(player.view.sheet?.revision).toBe(0);
  expect(other.view.sheet?.revision).toBe(0);
  expect(ack(await guest.send(a)).id).toBe(first.id);
  expect(gm.view.tokens.filter(t => t.kind === 'hero')).toHaveLength(2);
  for (const viewer of [gm, tv]) privateTraffic(viewer, first.key!, second.key!, a.profile.characterId, b.profile.characterId, personal.notes);
  privateTraffic(tv, '"health"', '"slots"', '"resources"');
});

it('uses sheet darkvision in combat and rejects an unseen target without spending the slot', async () => {
  const { gm, player, code } = await setup();
  const claim = join(code);
  claim.profile.darkvision = 40;
  claim.profile.spells = [{ ...claim.profile.spells[0]!, id: 'magic-missile', level: 1, concentration: false, save: null }];
  const id = ack(await player.send(claim)).id!;
  const target = gm.view.tokens.find(t => t.name === 'Дозорный')!;
  const distant = gm.view.tokens.find(t => t.name === 'Волк')!;
  const hidden = gm.view.tokens.find(t => t.hidden)!;
  ack(await gm.send({ type: 'lighting', context: gm.view.locationId, revision: 0,
    lighting: { ambient: 'dark', sources: [], darkvision: {} } }));
  expect(player.view.tokens.some(t => t.id === distant.id)).toBe(true);
  ack(await gm.send({ type: 'turn', id }));
  expect(player.view.tokens.some(t => t.id === target.id)).toBe(true);
  expect(player.view.tokens.some(t => t.id === distant.id)).toBe(false);
  const darts = (to: string) => commandFor(player, id, 'magic-missile', { slot: 1, targets: [to, to, to] });
  const slots = token(player).slots;
  for (const unseen of [distant.id, hidden.id]) expect(await player.send(darts(unseen))).toMatchObject({ type: 'reject' });
  expect(token(player).slots).toEqual(slots);
  const cmd = darts(target.id);
  for (const patch of [{ revision: cmd.revision - 1 }, { initiativeRevision: 0 }])
    expect(await player.send({ ...cmd, ...patch })).toEqual(rejected('stale'));
  expect(token(player).slots).toEqual(slots);
  ack(await player.send(cmd));
  expect(token(player).slots!.levels[0]!.current).toBe(slots!.levels[0]!.current - 1);
  privateTraffic(player, hidden.id, hidden.name);
});

it('keeps counters and concentration across scenes but keeps turns in their own scene', async () => {
  const { player, gm, code } = await setup();
  const id = ack(await player.send(join(code))).id!;
  const first = player.view.locationId!;
  ack(await gm.send({ type: 'turn', id }));
  const second = ack(await gm.send({ type: 'createScene', name: 'Библиотека', music: null })).id!;
  const normal = cast(player);
  ack(await player.send(normal));
  expect(token(gm, id).slots).toEqual(token(player).slots);
  expect(token(gm, id).actions?.action ?? null).toBeNull();
  ack(await gm.send({ type: 'showScene', id: second }));
  expect(await player.send(normal)).toEqual(rejected('sceneChanged'));
  expect(token(player).slots?.levels[1]?.current).toBe(1);
  expect(player.view.sheet?.concentration).toMatchObject({ id: 'blur', slot: 2 });
  ack(await player.send(commandFor(player, id, c => !!c.art?.endsWith('blur') && !!c.costs?.some(p => p.kind === 'pool'))));
  expect(player.view.sheet?.resources[0]?.used).toBe(1);
  expect(player.view.sheet?.concentration?.id).toBe('blur');
  ack(await gm.send({ type: 'showScene', id: first }));
  expect(token(player).actions?.action).toBe('used');
  expect(token(player).slots?.levels[1]?.current).toBe(1);
  expect(player.view.sheet?.resources[0]?.used).toBe(1);
  expect(await player.send(normal)).toMatchObject({ type: 'reject' });
  ack(await player.send({ type: 'advance', id, revision: player.view.initiative!.revision }));
});

it('recovers an unobserved result after SQLite restart, never repeats it and transfers the binding with its seat', async () => {
  const file = database();
  const { app, gm, player, code } = await setup(file);
  const { key, id } = ack(await player.send(join(code)));
  ack(await gm.send({ type: 'turn', id: id! }));
  const cmd = cast(player);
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
  expect(token(gm, id!).slots?.levels[1]?.current).toBe(1);
  await app.close();

  const restored = await setup(file);
  const phone = restored.player;
  ack(await phone.send({ type: 'login', key: key! }));
  expect(phone.view.self).toBe(id);
  expect(phone.view.sheet).toMatchObject({ characterId: 'hero-private-a', concentration: { id: 'blur', slot: 2 } });
  expect(token(phone).slots?.levels[1]?.current).toBe(1);
  expect(token(phone).actions?.action).toBe('used');
  const before = phone.view;
  await phone.send(cmd);
  expect(phone.view).toEqual(before);

  const replacement = await connect(restored.app);
  ack(await replacement.send(join(restored.code)));
  expect(replacement.view.self).toBe(id);
  expect(replacement.view.sheet).toEqual(before.sheet);
  expect(token(replacement)).toEqual(token(phone));
  expect(await phone.send(cmd)).toEqual(rejected('access'));
  expect(await phone.send({ type: 'login', key: key! })).toEqual(rejected('taken'));
  await replacement.send(cmd);
  expect(token(replacement).slots?.levels[1]?.current).toBe(1);
  privateTraffic(restored.tv, 'hero-private-a', '"concentration"');
});
