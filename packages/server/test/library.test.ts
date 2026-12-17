import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { ack, database, setup } from './table-fixture.ts';
import { libraryClient } from '@vtt/shared/table/library.ts';
import type { MonsterDetails, MonsterSummary } from '@vtt/shared/table/bestiary.ts';
import { colors, exampleSpeed } from '@vtt/shared/table/protocol.ts';

const base = '/api/table/library';
const jpeg = async (width: number) => 'data:image/jpeg;base64,' + (await sharp({
  create: { width, height: 256, channels: 3, background: '#103a4e' },
}).jpeg().toBuffer()).toString('base64');
const image = await jpeg(256);
const mob = {
  kind: 'mob', name: 'Тёмный страж', note: 'Секрет святилища', image,
  hp: 19, ac: 14, reach: 10, speed: exampleSpeed, color: colors[1],
} as const;

async function table(file?: string) {
  const session = await setup(file);
  const request = async (url: string, init: RequestInit = {}, key = session.key) => {
    const headers = new Headers(init.headers);
    if (key) headers.set('Authorization', 'Bearer ' + key);
    const res = await session.app.inject({
      url, method: (init.method ?? 'GET') as 'POST' | 'GET' | 'PUT' | 'DELETE',
      headers: Object.fromEntries(headers), payload: typeof init.body === 'string' ? init.body : undefined,
    });
    if (url.startsWith(base)) expect(res.headers['cache-control']).toBe('no-store');
    return new Response(res.statusCode === 204 ? null : new Uint8Array(res.rawPayload), { status: res.statusCode });
  };
  return { ...session, request, library: libraryClient(request) };
}

it('keeps the translated library error and replaces framework and JSON diagnostics', async () => {
  const request = (response: Response) => libraryClient(async () => response).list();
  await expect(request(Response.json({ message: 'Запись уже удалена.' }, { status: 404 })))
    .rejects.toThrow('Запись уже удалена.');
  await expect(request(Response.json({ statusCode: 500, error: 'Internal Server Error', message: 'database or disk is full' }, { status: 500 })))
    .rejects.toThrow('Не удалось открыть библиотеку.');
  await expect(request(new Response('Not JSON'))).rejects.toThrow('Не удалось прочитать ответ библиотеки.');
});

it('keeps all library endpoints, previews and private notes out of player, display and archive traffic', async () => {
  const { library, request, gm, player, tv, code } = await table();
  const login = ack(await player.send({ type: 'join', name: 'Лея', code, speed: exampleSpeed, color: colors[0] }));
  const row = await library.create(mob);
  const path = base + '/' + row.id;
  for (const key of ['', login.key!, gm.view.displayKey!]) {
    for (const [url, method] of [
      [base, 'GET'], [base, 'POST'], [path, 'GET'], [path, 'PUT'], [path, 'DELETE'], [path + '/use', 'POST'],
    ] as const) {
      const edit = method === 'POST' && url === base || method === 'PUT';
      const response = await request(url, {
        method, headers: { 'If-Match': String(row.updatedAt), ...(edit && { 'Content-Type': 'application/json' }) },
        body: edit ? JSON.stringify(mob) : undefined,
      }, key);
      expect(response.status).toBe(403);
      expect(await response.text()).toBe('');
    }
  }
  expect(await library.list()).toEqual([row]);
  const archive = await request('/api/table/campaigns/export', {
    method: 'POST', headers: { 'If-Match': String(gm.view.campaign!.version) },
  });
  expect(archive.status).toBe(200);
  const bytes = Buffer.from(await archive.arrayBuffer());
  expect(bytes.includes(Buffer.from(image.split(',')[1]!, 'base64'))).toBe(false);
  ack(await gm.send({ type: 'curtain', closed: true }));
  for (const secret of [mob.name, mob.note, row.id, row.preview!, image]) {
    expect(bytes.includes(secret)).toBe(false);
    expect(JSON.stringify([player.traffic, tv.traffic])).not.toContain(secret);
  }
});

it('restricts the SRD to the GM, keeps three independent copies and applies the private initiative modifier', async () => {
  const file = database();
  const { library, request, gm, tv, player, code, app } = await table(file);
  const hero = ack(await player.send({ type: 'join', name: 'Мира', code, speed: exampleSpeed, color: colors[0] }));
  const catalog = base + '/srd/monsters';
  for (const key of ['', hero.key!, gm.view.displayKey!]) {
    for (const path of [catalog, catalog + '/goblin']) {
      const result = await request(path, {}, key);
      expect(result.status).toBe(403);
      expect(await result.text()).not.toMatch(/goblin|Гоблин|Скимитар|Ловкий побег/i);
    }
  }
  expect((await request(catalog + '?unknown=yes')).status).toBe(400);
  expect((await request(catalog + '/unknown')).status).toBe(404);
  const list = await (await request(catalog + '?q=Goblin')).json() as MonsterSummary[];
  expect(list[0]).toMatchObject({ name: 'Гоблин', id: 'goblin' });
  expect(JSON.stringify(list)).not.toMatch(/attacks|actions|Скимитар|Ловкий побег/i);
  const read = async () => (await request(catalog + '/goblin')).json() as Promise<MonsterDetails>;
  const source = await read();
  // SRD 5.1 p. 315. All edits below are synthetic homebrew for this test.
  expect(source.mob).toMatchObject({ hp: 7, ac: 15, creature: { initiative: 2 } });
  const custom = structuredClone(source.mob);
  custom.name = 'Местный часовой';
  custom.creature!.initiative = 9;
  custom.creature!.attacks[0]!.name = 'Тайная искра';
  const saved = await library.create(custom);
  const { image, ...props } = custom;
  const id = ack(await gm.send({ type: 'add', ...props, portrait: image, at: { x: 4, y: 4 }, hidden: false })).id!;
  const copy = await library.get(saved.id);
  if (copy.kind !== 'mob') throw Error();
  copy.creature!.initiative = -1;
  await library.update(copy);
  expect(await library.get(saved.id)).toMatchObject({ creature: { initiative: -1 } });
  expect(await read()).toEqual(source);
  const context = gm.view.locationId!;
  ack(await gm.send({ type: 'collectInitiative', context, revision: gm.view.initiativeRevision! }));
  const call = gm.view.initiativeCall!;
  expect(call.bonuses[id]).toBe(9);
  const roll = {
    type: 'initiativeRoll', context, call: call.id, id, previous: null,
    roll: { kind: 'digital', mode: 'normal' },
  } as const;
  expect(await gm.send({ ...roll, roll: { ...roll.roll, bonus: -1 } })).toMatchObject({ reason: 'access' });
  ack(await gm.send(roll));
  expect(gm.view.initiativeCall?.entries[id]?.bonus).toBe(9);
  expect(player.view.initiativeCall?.bonuses[id]).toBeUndefined();
  for (const { traffic } of [player, tv]) {
    expect(JSON.stringify(traffic)).not.toMatch(/"creature"|"srd"|"darkvision"|"attacks"|Тайная искра|Скимитар|Ловкий побег/);
  }
  await app.close();
  const restored = await table(file);
  expect(restored.gm.view.tokens.find(t => t.id === id)?.stats?.creature).toEqual(custom.creature);
  expect(await restored.library.get(saved.id)).toMatchObject({ creature: { initiative: -1 } });
});

it('keeps a placed copy independent when the GM spends its HP and removes the original template', async () => {
  const file = database();
  const { library, gm, app } = await table(file);
  const template = await library.create(mob);
  const selected = await library.use(template.id);
  if (selected.kind !== 'mob') throw Error();
  const { name, color, note, image: portrait, speed, reach, ac, hp } = selected;
  const id = ack(await gm.send({
    type: 'add', at: { x: 1, y: 4 }, hidden: true, name, color, note, portrait, speed, reach, ac, hp,
  })).id!;
  ack(await gm.send({ type: 'health', id, revision: 0, change: { kind: 'damage', amount: 4 } }));
  expect(await library.get(template.id)).toEqual(selected);
  await library.remove(template);
  await app.close();
  const restored = await table(file);
  expect(await restored.library.list()).toEqual([]);
  const token = restored.gm.view.tokens.find(t => t.id === id)!;
  expect(token).toMatchObject({
    name, color, hidden: true, movement: { speed }, reach, stats: { ac, note }, health: { max: 19, current: 15 },
  });
  expect(restored.gm.traffic).toContainEqual({ type: 'image', hash: token.portrait, data: image });
  expect(JSON.stringify(restored.tv.traffic)).not.toContain(image);
});

it('shares originals, search and recent use across campaigns and SQLite restarts, with a fresh GM key', async () => {
  const file = database();
  const { library, gm, request, key, app } = await table(file);
  const creature = await library.create(mob);
  const portrait = await library.create({ kind: 'portrait', name: 'Страж', image, note: '' });
  const raw = { width: 1920, height: 900, channels: 3 } as const;
  const bytes = await sharp(randomBytes(raw.width * raw.height * raw.channels), { raw }).jpeg().toBuffer();
  const handout = {
    kind: 'handout', name: 'Карта подземелий у заброшенного замка', note: '',
    image: 'data:image/jpeg;base64,' + bytes.toString('base64'),
  } as const;
  expect(handout.image.length).toBeGreaterThan(1024 * 1024);
  const map = await library.create(handout);
  const list = await library.list();
  expect(list).toHaveLength(3);
  for (const item of list) {
    expect(item).not.toHaveProperty('image');
    expect(item.preview).toMatch(/^data:image\/webp;base64,/);
  }
  expect(await library.list({ q: 'темный' })).toEqual([creature]);
  expect(await library.list({ q: '  СЕКРЕТ  ' })).toEqual([creature]);
  expect(await library.list({ q: 'страж', kind: 'portrait' })).toEqual([portrait]);
  expect(await library.list({ q: '%' })).toEqual([]);
  expect(await library.get(map.id)).toMatchObject(handout);
  expect(await library.list({ recent: true })).toEqual([]);
  await library.use(creature.id);
  const change = await request('/api/table/campaigns', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': String(gm.view.campaign!.version) },
    body: JSON.stringify({ kind: 'create', name: 'У моря', rules: '' }),
  });
  expect(change.status).toBe(204);
  expect(await library.use(map.id)).toMatchObject(handout);
  const used = await library.use(creature.id);
  expect(used).toMatchObject(mob);
  await app.close();
  const restored = await table(file);
  expect(restored.gm.view.campaign?.name).toBe('У моря');
  expect((await restored.request(base, {}, key)).status).toBe(403);
  expect(await restored.library.get(creature.id)).toEqual(used);
  expect((await restored.library.list({ recent: true })).map(row => row.id)).toEqual([creature.id, map.id]);
  expect(await restored.library.list({ kind: 'portrait' })).toEqual([portrait]);
});

it('prevents stale edits and deletion while allowing image-free creatures and ordinary use during an edit', async () => {
  const { library } = await table();
  const original = await library.create({ ...mob, hp: null, ac: null, image: null });
  expect(original.preview).toBeNull();
  const draft = await library.get(original.id);
  const { usedAt } = await library.use(original.id);
  const edited = await library.update({ ...draft, ...mob, name: 'Фонарщик' });
  expect(edited.usedAt).toBe(usedAt);
  expect(edited.updatedAt).toBeGreaterThan(original.updatedAt);
  await expect(library.update(draft)).rejects.toThrow('изменилась');
  await expect(library.remove(original)).rejects.toThrow('изменилась');
  expect(await library.list({ q: 'тёмный' })).toEqual([]);
  expect(await library.get(original.id)).toMatchObject({ ...mob, name: 'Фонарщик' });
  await library.remove(edited);
  expect(await library.list()).toEqual([]);
  await expect(library.use(original.id)).rejects.toThrow('удалена');
});

it('rejects invalid stats, transient token data, missing artwork and unreadable or oversized portraits', async () => {
  const { request, library } = await table();
  for (const body of [
    { ...mob, name: ' ' }, { ...mob, speed: -1 }, { ...mob, hp: 0 }, { ...mob, reach: 1000 },
    { ...mob, note: 'а'.repeat(401) }, { ...mob, hidden: true }, { ...mob, image: await jpeg(257) },
    { ...mob, image: 'data:image/jpeg;base64,/9j/QQ==' }, { kind: 'portrait', image: null, name: 'Имя', note: '' },
  ]) {
    const response = await request(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect(response.status).toBe(400);
  }
  expect(await library.list()).toEqual([]);
});
