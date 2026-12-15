import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { ack, connect, database, setup } from '../../server/table-fixture.ts';
import type { HeroProfile } from './profile.ts';
import { colors, cols, type Area, type Command } from './protocol.ts';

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
      characterId: own.profile.characterId, revision: 0, pact: own.profile.pact,
      resources: own.profile.resources, concentration: null,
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
  expect(gm.view.casts).toEqual([{ id: cmd.id, operation: cmd.operation, targets: [visible!.id], label: cmd.label, level: 2 }]);
  const resolve = { type: 'resolveCast' as const, operation: cmd.operation, context: cmd.context, revision: 0, show: true };
  expect(await gm.send(resolve)).toEqual(rejected('stale'));
  ack(await gm.send({ ...resolve, show: false }));
  expect(gm.view.casts).toEqual([]);
  expect(token(player).slots?.revision).toBe(1);
  privateTraffic(player, hidden.id, hidden.name);
});

it('sends the private cast only to the GM and publishes just its area after the GM confirms', async () => {
  const { app, gm, tv, player, code } = await setup();
  const other = await connect(app);
  const id = ack(await player.send(join(code))).id!;
  ack(await other.send(join(code, 'hero-private-b')));
  ack(await gm.send({ type: 'turn', id }));
  const hidden = gm.view.tokens.find(t => t.hidden)!;
  const cmd = { ...cast(player), area: sphere };
  const before = [tv.traffic.length, other.traffic.length];
  ack(await player.send(cmd));
  expect(gm.view.casts).toEqual([{ id, operation: cmd.operation, area: sphere, label: cmd.label, level: 2, targets: [] }]);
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
