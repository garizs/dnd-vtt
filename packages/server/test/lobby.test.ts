import { once } from 'node:events';
import { expect, it } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, type WaitingRoom } from '@vtt/shared/table/protocol.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const hero = { name: 'Лия', speed: 30, color: colors[0] };
const portrait = 'data:image/jpeg;base64,/9j/YWJj';
const login = (key: string) => ({ type: 'login', key } as const);
const rejected = (reason: string) => ({ type: 'reject', reason });
const join = (code: string, name = hero.name) => ({ type: 'join', code, ...hero, name } as const);
const decide = (request: string, accept = true) => ({ type: 'decide', request, accept } as const);
const choose = (hero: string | null) => ({ type: 'chooseHero', hero } as const);
const waiting = (room: WaitingRoom) => ({ type: 'ack', waiting: { recovery: false, ...room } });
const request = (gm: Client, name: string) => gm.view.lobby!.requests.find(item => item.name === name)!.request;
const keyPattern = /^[a-f0-9]{48}$/;

async function start(gm: Client) {
  const old = gm.view.invite;
  ack(await gm.send({ type: 'startSession' }));
  expect(gm.view.invite).toMatch(/\/j\/\d{4}$/);
  expect(gm.view.invite).not.toBe(old);
  expect(gm.view.lobby).toMatchObject({ moderated: true, requests: [] });
  return gm.view.invite!.slice(-4);
}

async function freeHero(gm: Client, name = 'Кай', x = 0) {
  const color = colors[1];
  const id = ack(await gm.send({ type: 'addHero', at: { x, y: 0 }, name, color, portrait, speed: 40 })).id!;
  return { id, name, color };
}

// See the actual frames. An eventual safe view would not undo an earlier
// image, map or key that was already delivered to this socket.
function expectPrivate(...clients: Client[]) {
  for (const client of clients) {
    for (const message of client.traffic) {
      expect(message.type).not.toMatch(/^(view|image)$/);
      if (message.type === 'ack') {
        expect(message).not.toHaveProperty('key');
        expect(message).not.toHaveProperty('id');
      }
    }
  }
}

function accepted(client: Client, offset: number) {
  const response = ack(client.traffic[offset]!);
  expect(response).toEqual({ type: 'ack', id: expect.any(String), key: expect.stringMatching(keyPattern) });
  expect(client.traffic.slice(offset + 1)).toContainEqual({ type: 'view', view: client.view });
  expect(client.view.self).toBe(response.id);
  expect(client.view.lobby).toBeUndefined();
  return { id: response.id!, key: response.key! };
}

function sheet(code: string) {
  const stats = { str: 0, dex: 1, con: 2, int: 4, wis: 0, cha: 1 };
  const profile: HeroProfile = {
    version: 1, characterId: 'private-sheet-id', name: 'Мира', level: 4, ac: 14, speed: 35, initiative: 1,
    hp: { current: 17, max: 24, temp: 0 },
    slots: { max: [4, 3, 0, 0, 0, 0, 0, 0, 0], used: [2, 1, 0, 0, 0, 0, 0, 0, 0] },
    pact: null, resources: [], checks: stats, saves: stats, skills: {
      acrobatics: 1, 'animal-handling': 0, arcana: 4, athletics: 0, deception: 1, history: 4,
      insight: 0, intimidation: 1, investigation: 4, medicine: 0, nature: 4, perception: 0,
      performance: 1, persuasion: 1, religion: 4, 'sleight-of-hand': 1, stealth: 1, survival: 0,
    },
    attacksPerAction: 1, attacks: [], abilities: [], spells: [], concentration: null,
  };
  return { ...join(code, profile.name), speed: profile.speed, profile };
}

it('rotates the code without displacing existing seats and waits for GM approval before creating a hero', async () => {
  const { app, gm, tv, player, code } = await setup();
  const original = ack(await player.send(join(code)));
  expect(original.key).toMatch(keyPattern);
  const fresh = await start(gm);
  expect(tv.view.invite).toBe(gm.view.invite);
  expect(player.view.self).toBe(original.id);
  expect(gm.view.online).toEqual([original.id]);
  const returning = await connect(app);
  ack(await returning.send(login(original.key!)));
  expect(returning.view.self).toBe(original.id);
  const guest = await connect(app);
  const before = gm.view.tokens;
  const counts = () => [tv, player, returning].map(c => c.traffic.length);
  const sizes = counts();
  expect(await guest.send(join(code))).toEqual(rejected('code'));
  expect(await guest.send({ ...join(fresh, 'Новичок'), portrait })).toEqual(waiting({ choices: [] }));
  expect(gm.view.tokens).toEqual(before);
  expect(gm.view.lobby!.requests).toMatchObject([
    { request: expect.any(String), name: 'Новичок', color: hero.color, sheet: false },
  ]);
  const ticket = request(gm, 'Новичок');
  expect(counts()).toEqual(sizes);
  expect(gm.view.preview).toEqual(tv.view);
  expectPrivate(guest);
  const cursor = guest.traffic.length;
  ack(await gm.send(decide(ticket)));
  const newSeat = accepted(guest, cursor);
  expect(newSeat.id).not.toBe(original.id);
  expect(gm.view.tokens).toHaveLength(before.length + 1);
  expect(gm.view.lobby!.requests).toEqual([]);
  expect(await gm.send(decide(ticket))).toEqual(rejected('stale'));
  for (const client of [player, returning, tv]) {
    const wire = JSON.stringify(client.traffic);
    expect(wire).not.toMatch(/"lobby"|"waiting"/);
    expect(wire).not.toContain(ticket);
    expect(wire).not.toContain(newSeat.key);
  }
});

it('offers only visible unowned quick heroes, rotates the ticket on every choice and preserves the chosen hero', async () => {
  const { app, gm, code, player } = await setup();
  const owned = ack(await player.send(join(code))).id!;
  const available = await freeHero(gm);
  const fogged = await freeHero(gm, 'За туманом', 1);
  const mask = paintFog(fillFog(defaultGrid, true), defaultGrid,
    { kind: 'brush', points: [{ x: 1, y: 0 }], radius: 0 }, false);
  ack(await gm.send({ type: 'fog', mask, context: gm.view.locationId, revision: 0, mapRevision: 0 }));
  ack(await gm.send({ type: 'health', id: available.id, revision: 0, change: { kind: 'set', max: 20, current: 8, temp: 1 } }));
  const fresh = await start(gm);
  const guest = await connect(app);
  const choices = [available];
  for (const id of [owned, fogged.id, gm.view.tokens.find(t => t.kind === 'mob')!.id]) {
    const invalid = await connect(app);
    expect(await invalid.send(join(fresh))).toEqual(waiting({ choices }));
    expect(await invalid.send(choose(id))).toEqual(rejected('stale'));
    expectPrivate(invalid);
  }
  expect(await guest.send(join(fresh, 'Гость'))).toEqual(waiting({ choices }));
  const original = request(gm, 'Гость');
  expect(await guest.send(choose(available.id))).toEqual(waiting({ choices, hero: available.id }));
  const selected = request(gm, 'Гость');
  expect(selected).not.toBe(original);
  expect(await gm.send(decide(original))).toEqual(rejected('stale'));
  expect(await guest.send(choose(null))).toEqual(waiting({ choices }));
  expect(await gm.send(decide(selected))).toEqual(rejected('stale'));
  expect(await guest.send(choose(available.id))).toEqual(waiting({ choices, hero: available.id }));
  expectPrivate(guest);
  const cursor = guest.traffic.length;
  const before = gm.view.tokens;
  ack(await gm.send(decide(request(gm, 'Гость'))));
  expect(accepted(guest, cursor).id).toBe(available.id);
  expect(gm.view.tokens).toEqual(before);
  expect(guest.view.tokens.find(t => t.id === available.id)).toMatchObject({
    name: available.name, movement: { speed: 40 }, health: { max: 20, current: 8, temp: 1 },
  });
  expect(JSON.stringify(guest.traffic)).not.toContain(fogged.id);
});

it('limits moderation to the GM and sends only a rejection to an unsuccessful applicant', async () => {
  const { app, gm, player, code, tv } = await setup();
  const owned = ack(await player.send(join(code))).id!;
  const free = await freeHero(gm);
  const guest = await connect(app);
  const fresh = await start(gm);
  ack(await guest.send(join(fresh, 'Эхо')));
  const ticket = request(gm, 'Эхо');
  for (const client of [guest, player, tv, await connect(app)]) {
    for (const cmd of [
      { type: 'startSession' }, decide(ticket), decide(ticket, false),
      { type: 'revoke', id: owned }, { type: 'reseat', id: owned, hero: free.id },
    ] as const) expect(await client.send(cmd)).toEqual(rejected('access'));
  }
  expect(request(gm, 'Эхо')).toBe(ticket);
  expect(gm.view.online).toEqual([owned]);
  ack(await gm.send(decide(ticket, false)));
  expect(guest.traffic.at(-1)).toEqual(rejected('access'));
  expect(await gm.send(decide(ticket))).toEqual(rejected('stale'));
  expect(gm.view.lobby!.requests).toEqual([]);
  expectPrivate(guest);
});

it('voids withdrawn, disconnected and closed-room requests and sends no scene after reopening', async () => {
  const { app, gm, player } = await setup();
  const code = await start(gm);
  // Use a real loopback close handshake. injectWS's paired in-memory streams
  // can leave the server side CLOSING after the test client's close event.
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const gone = new WebSocket(address.replace(/^http:/, 'ws:') + '/api/table');
  await once(gone, 'open');
  const denied = await connect(app);
  const response = once(gone, 'message');
  gone.send(JSON.stringify(join(code, 'А')));
  expect(JSON.parse((await response)[0].data)).toEqual(waiting({ choices: [] }));
  ack(await player.send(join(code, 'Б')));
  ack(await denied.send(join(code, 'В')));
  const tickets = gm.view.lobby!.requests.map(r => r.request);
  expect(tickets).toHaveLength(3);
  const closed = once(gone, 'close');
  gone.close();
  await closed;
  // The peer's close event and the following GM frame are asynchronous.
  await expect.poll(() => gm.view.lobby!.requests.map(r => r.name), { interval: 10 }).not.toContain('А');
  ack(await player.send({ type: 'withdraw' }));
  expect(gm.view.lobby!.requests.map(r => r.name)).toEqual(['В']);
  ack(await gm.send({ type: 'invite', open: false }));
  expect(denied.traffic.at(-1)).toEqual(rejected('code'));
  expect(gm.view.lobby!.requests).toEqual([]);
  expect(await denied.send(join(code))).toEqual(rejected('code'));
  for (const ticket of tickets) expect(await gm.send(decide(ticket))).toEqual(rejected('stale'));
  ack(await gm.send({ type: 'invite', open: true }));
  await freeHero(gm);
  expectPrivate(player, denied);
  expect(gm.view.lobby?.moderated).toBe(true);
  expect(gm.view.lobby?.requests).toEqual([]);
});

it('grants the last free seat once when two applicants ask for the same hero', async () => {
  const { app, gm, player } = await setup();
  const rival = await connect(app);
  const candidate = await freeHero(gm);
  const code = await start(gm);
  for (const [guest, name] of [[player, 'Лия'], [rival, 'Ивар']] as const) {
    ack(await guest.send(join(code, name)));
    ack(await guest.send(choose(candidate.id)));
  }
  const first = request(gm, 'Лия');
  const second = request(gm, 'Ивар');
  const cursor = player.traffic.length;
  ack(await gm.send(decide(first)));
  const seat = accepted(player, cursor);
  expect(seat.id).toBe(candidate.id);
  expect(await gm.send(decide(second))).toEqual(rejected('stale'));
  expect(rival.traffic.at(-1)).toEqual(rejected('stale'));
  expectPrivate(rival);
  expect(gm.view.lobby!.requests).toEqual([]);
  expect(gm.view.online).toEqual([seat.id]);
  expect(gm.view.tokens.filter(t => t.kind === 'hero')).toHaveLength(1);
});

it('cancels a pending claim if the GM covers the hero with fog before approving', async () => {
  const { gm, player } = await setup();
  const hero = await freeHero(gm);
  const code = await start(gm);
  ack(await player.send(join(code)));
  ack(await player.send(choose(hero.id)));
  const ticket = request(gm, 'Лия');
  ack(await gm.send({
    type: 'fog', revision: 0, mapRevision: 0, context: gm.view.locationId, mask: fillFog(defaultGrid, false),
  }));
  expect(player.traffic.at(-1)).toEqual(rejected('stale'));
  expect(await gm.send(decide(ticket))).toEqual(rejected('stale'));
  expect(gm.view.gmHeroes).toContain(hero.id);
  expectPrivate(player);
});

it('revokes every tab and the durable key without removing the hero or interrupting combat', async () => {
  const path = database();
  const { app, gm, player, code } = await setup(path);
  const original = ack(await player.send(join(code)));
  const id = original.id!, old = login(original.key!);
  const tab = await connect(app);
  ack(await tab.send(old));
  await start(gm);
  ack(await gm.send({ type: 'turn', id }));
  const before = gm.view.tokens;
  ack(await gm.send({ type: 'revoke', id }));
  expect(gm.view.tokens).toEqual(before);
  expect(gm.view.turn).toBe(id);
  expect(gm.view.online).toEqual([]);
  expect(gm.view.gmHeroes).toContain(id);
  for (const phone of [player, tab]) {
    expect(phone.traffic.at(-1)).toEqual(rejected('login'));
    expect(await phone.send({ type: 'edit', id, ...hero, name: 'Без прав' })).toEqual(rejected('access'));
    expect(await phone.send(old)).toEqual(rejected('login'));
  }
  const cursor = player.traffic.length;
  ack(await gm.send({ type: 'turn', id: null }));
  expect(player.traffic).toHaveLength(cursor);
  await app.close();
  const restored = await setup(path);
  expect(await restored.player.send(old)).toEqual(rejected('login'));
  expect(restored.gm.view.gmHeroes).toContain(id);
  expect(restored.gm.view.lobby?.moderated).toBe(true);
  expect(await restored.player.send(join(restored.code))).toEqual(waiting({ choices: [{ id, name: hero.name, color: hero.color }] }));
  expectPrivate(restored.player);
});

it('reseats every open tab in a single update and keeps the device key bound to the new hero across restart', async () => {
  const path = database();
  const { app, gm, tv, player, code } = await setup(path);
  const original = ack(await player.send(join(code)));
  const id = original.id!, credential = login(original.key!);
  const tab = await connect(app);
  ack(await tab.send(credential));
  const other = await connect(app);
  const occupied = ack(await other.send(join(code, 'Ивар'))).id!;
  const target = await freeHero(gm);
  const fresh = await start(gm);
  const candidate = await connect(app);
  ack(await candidate.send(join(fresh, 'Гость')));
  ack(await candidate.send(choose(target.id)));
  const ticket = request(gm, 'Гость');
  const reseat = (hero: string) => ({ type: 'reseat', id, hero } as const);
  for (const taken of [id, occupied, gm.view.tokens.find(t => t.kind === 'mob')!.id]) {
    expect(await gm.send(reseat(taken))).toEqual(rejected('access'));
  }
  const before = gm.view.tokens;
  const cursors = [player, tab].map(c => [c, c.traffic.length] as const);
  ack(await gm.send(reseat(target.id)));
  expect(gm.view.tokens).toEqual(before);
  expect(gm.view.gmHeroes).toEqual([id]);
  expect(gm.view.online).toContain(target.id);
  expect(gm.view.online).not.toContain(id);
  expect(candidate.traffic.at(-1)).toEqual(rejected('stale'));
  expect(await gm.send(decide(ticket))).toEqual(rejected('stale'));
  expectPrivate(candidate);
  for (const [phone, cursor] of cursors) {
    expect(phone.traffic.slice(cursor).filter(m => m.type !== 'image')).toEqual([{ type: 'view', view: phone.view }]);
    expect(phone.view.self).toBe(target.id);
    expect(phone.view.tokens.find(t => t.id === id)?.movement).toBeUndefined();
    expect(phone.view.tokens.find(t => t.id === target.id)?.movement?.speed).toBe(40);
    expect(await phone.send({ type: 'edit', id, ...hero })).toEqual(rejected('access'));
  }
  for (const viewer of [other, tv]) expect(JSON.stringify(viewer.traffic)).not.toContain(credential.key);
  await app.close();
  const next = await setup(path);
  ack(await next.player.send(credential));
  expect(next.player.view.self).toBe(target.id);
  expect(next.gm.view.gmHeroes).toEqual([id]);
});

it('keeps sheets out of the quick roster and only returns the character ID to an approved matching owner', async () => {
  const { app, gm, tv, player, code } = await setup();
  const quick = ack(await player.send(join(code))).id!;
  const free = await freeHero(gm);
  const fresh = await start(gm);
  const original = sheet(fresh);
  const phone = await connect(app);
  expect(await phone.send(original)).toEqual(waiting({ choices: [] }));
  expect(gm.view.lobby!.requests).toMatchObject([{ name: original.name, sheet: true, recovery: false }]);
  expectPrivate(phone);
  const cursor = phone.traffic.length;
  ack(await gm.send(decide(request(gm, original.name))));
  const { id, key } = accepted(phone, cursor);
  expect(gm.view.lobby!.sheetHeroes).toEqual([id]);
  expect(await gm.send({ type: 'reseat', id, hero: free.id })).toEqual(rejected('access'));
  ack(await gm.send({ type: 'revoke', id }));
  expect(await gm.send({ type: 'reseat', id: quick, hero: id })).toEqual(rejected('access'));
  expect(await phone.send(login(key))).toEqual(rejected('login'));

  const guest = await connect(app);
  expect(await guest.send(join(fresh, 'Чужой'))).toEqual(waiting({ choices: [free] }));
  expect(await guest.send(choose(id))).toEqual(rejected('stale'));
  const copy = await connect(app);
  const incompatible = { ...original, profile: { ...original.profile, ac: 16 } };
  expect(await copy.send(incompatible)).toEqual(rejected('differentBuild'));
  expect(gm.view.lobby!.requests).toEqual([]);
  const lost = structuredClone(original);
  lost.profile.hp.current = 24;
  lost.profile.slots.used[0] = 0;
  expect(await copy.send(lost)).toEqual(waiting({ choices: [], recovery: true }));
  expect(gm.view.lobby!.requests).toMatchObject([{ hero: id, sheet: true, recovery: true }]);
  expectPrivate(guest, copy);
  expect(JSON.stringify(copy.traffic)).not.toContain(id);
  const offset = copy.traffic.length;
  ack(await gm.send(decide(request(gm, original.name))));
  const replacement = accepted(copy, offset);
  expect(replacement.id).toBe(id);
  expect(replacement.key).not.toBe(key);
  expect(copy.view.sheet?.characterId).toBe(original.profile.characterId);
  const restored = copy.view.tokens.find(t => t.id === id)!;
  expect(restored.health).toEqual(original.profile.hp);
  expect(restored.slots?.levels[0]?.current).toBe(2);
  expect(gm.view.tokens.filter(t => t.id === id)).toHaveLength(1);
  for (const viewer of [gm, tv, player, guest]) {
    const traffic = JSON.stringify(viewer.traffic);
    expect(traffic).not.toContain(original.profile.characterId);
    expect(traffic).not.toContain(replacement.key);
  }
});

it('rechecks a changed sheet at approval, leaving the current owner connected', async () => {
  const { app, gm, player, code } = await setup();
  const original = sheet(code);
  const { id, key } = ack(await player.send(original));
  const fresh = await start(gm);
  const guest = await connect(app);
  expect(await guest.send(sheet(fresh))).toEqual(waiting({ choices: [], recovery: true }));
  const ticket = request(gm, original.name);
  ack(await player.send({
    type: 'updateProfile', id: id!, profile: { ...original.profile, ac: 16 }, revision: 0,
    healthRevision: 0, slotRevision: 0, context: player.view.locationId,
  }));
  expect(await gm.send(decide(ticket))).toEqual(rejected('differentBuild'));
  expect(guest.traffic.at(-1)).toEqual(rejected('stale'));
  expect(gm.view.lobby?.requests).toEqual([]);
  expectPrivate(guest);
  const tab = await connect(app);
  ack(await tab.send(login(key!)));
  expect(tab.view.self).toBe(id);
  expect(tab.view.sheet).toEqual(player.view.sheet);
});

it('requires both sheet identity and consent before transferring a live character', async () => {
  const { gm, app, player, code } = await setup();
  const original = ack(await player.send(sheet(code)));
  const other = await connect(app);
  const incoming = sheet(await start(gm));
  const sameName = { ...incoming, profile: { ...incoming.profile, characterId: 'another-local-file' } };
  expect(await other.send(sameName)).toEqual(waiting({ choices: [] }));
  expect(gm.view.lobby!.requests[0]?.hero).toBeUndefined();
  expect(await other.send(choose(original.id!))).toEqual(rejected('access'));
  expectPrivate(other);
  const replacement = await connect(app);
  expect(await replacement.send(incoming)).toEqual(waiting({ choices: [], recovery: true }));
  const ticket = request(gm, incoming.name);
  const tab = await connect(app);
  ack(await tab.send(login(original.key!)));
  expect(tab.view.self).toBe(original.id);
  expectPrivate(replacement);
  const before = gm.view.tokens;
  const cursor = replacement.traffic.length;
  ack(await gm.send(decide(ticket)));
  expect(accepted(replacement, cursor).id).toBe(original.id);
  expect(gm.view.tokens).toEqual(before);
  for (const old of [player, tab]) {
    expect(old.traffic.at(-1)).toEqual(rejected('login'));
    expect(await old.send(login(original.key!))).toEqual(rejected('login'));
  }
});
