import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { colors } from '@vtt/shared/table/protocol.ts';
import { openKeys } from '../src/keys.ts';
import { ack, connect, database, savesOf, setup } from './table-fixture.ts';

const adapters = [{ origin: 'http://10.0.8.1:8081', label: 'Провод' }, { origin: 'http://10.0.8.2:8081', label: 'Wi-Fi' }];
const hero = { type: 'join', name: 'Туман', speed: 30, color: colors[0] } as const;
const fileOf = (path: string) => path + '.keys.json';
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});

it('программу закрыли и открыли: ГМ и ТВ входят прежними ключами, код и адрес те же', async () => {
  const path = database();
  const first = await setup(path, () => adapters);
  ack(await first.gm.send({ type: 'selectAddress', origin: adapters[1]!.origin }));
  const { displayKey, invite, playUrl } = first.gm.view;
  expect(playUrl).toBe('http://10.0.8.2:8081/play');
  if (process.platform !== 'win32') expect(statSync(fileOf(path)).mode & 0o777).toBe(0o600);
  await first.app.close();
  const next = await setup(path, () => adapters);
  expect(next.key).toBe(first.key);
  expect(next.gm.view).toMatchObject({ displayKey, invite, playUrl });
  const [gm, tv] = [await connect(next.app), await connect(next.app)];
  ack(await gm.send({ type: 'login', key: first.key }));
  ack(await tv.send({ type: 'login', key: displayKey! }));
  expect(gm.view.displays).toBe(2);
  await next.app.close();
  // Этой сети больше нет: берётся первая, выбор не забыт.
  const moved = await setup(path, () => adapters.slice(0, 1));
  expect(moved.gm.view.playUrl).toBe('http://10.0.8.1:8081/play');
  expect(openKeys(path).address).toBe(adapters[1]!.origin);
});

it.each([['обрезан', (text: string) => text.slice(0, -20)], ['пустой', () => ''],
  ['чужой формы', (text: string) => JSON.stringify({ ...JSON.parse(text), gm: 'admin' })]])('файл ключей %s: ключи новые, телефон входит прежним', async (_, spoil) => {
  const path = database();
  const { app, gm, key, code, player } = await setup(path);
  const seat = ack(await player.send({ ...hero, code }));
  const { displayKey } = gm.view;
  await app.close();
  writeFileSync(fileOf(path), spoil(readFileSync(fileOf(path), 'utf8')));
  const heard = quiet();
  const next = await setup(path);
  expect(heard).toHaveBeenCalledOnce();
  expect(next.key).not.toBe(key);
  expect(next.gm.view.displayKey).not.toBe(displayKey);
  for (const old of [key, displayKey!]) expect(await next.player.send({ type: 'login', key: old })).toEqual({ type: 'reject', reason: 'login' });
  ack(await next.player.send({ type: 'login', key: seat.key! }));
  expect(next.player.view.self).toBe(seat.id);
  // Новые ключи записаны и дальше уже не меняются.
  await next.app.close();
  expect((await setup(path)).key).toBe(next.key);
  expect(heard).toHaveBeenCalledOnce();
});

it('ключей и кода нет ни в базе, ни в автокопии, ни в ZIP', async () => {
  const path = database(), folder = dirname(path);
  const { app, gm, key, code, player } = await setup(path);
  ack(await player.send({ ...hero, code }));
  const headers = { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version) };
  const zip = await app.inject({ method: 'POST', url: '/api/table/campaigns/export', headers, payload: {} });
  const copy = await savesOf({ app, gm, key })({ kind: 'save' });
  expect([zip.statusCode, copy.statusCode]).toEqual([200, 200]);
  const { displayKey } = gm.view;
  await app.close();
  const files = (readdirSync(folder, { recursive: true }) as string[]).map(name => join(folder, name))
    .filter(name => statSync(name).isFile() && name !== fileOf(path));
  expect(files).toContain(path);
  expect(files.some(name => name.endsWith('.point'))).toBe(true);
  const plain = (data: Buffer) => data[0] === 0x1f && data[1] === 0x8b ? gunzipSync(data) : data;
  // Четыре цифры кода встретятся где угодно, поэтому его ищем так, как он мог бы туда попасть.
  const secrets = [key, displayKey!, '"' + code + '"', '/j/' + code];
  for (const data of [zip.rawPayload, ...files.map(name => plain(readFileSync(name)))]) {
    for (const value of secrets) expect(data.includes(value)).toBe(false);
  }
  const saved = readFileSync(fileOf(path), 'utf8');
  for (const value of secrets.slice(0, 3)) expect(saved).toContain(value);
});

it('файл ключей не записать: стол открылся, ключи в памяти', async () => {
  const path = database(), heard = quiet();
  // Папку на этом месте не прочитать и не заменить файлом, у кого бы ни были права.
  mkdirSync(join(fileOf(path), 'занято'), { recursive: true });
  const { gm, tv, code, player } = await setup(path);
  ack(await player.send({ ...hero, code }));
  expect(gm.view.displays).toBe(1);
  expect(tv.view.invite).toBe(gm.view.invite);
  expect(heard).toHaveBeenCalled();
  expect(existsSync(fileOf(path) + '.tmp')).toBe(false);
});

it('у каждой кампании свой ключ ТВ и свой код, в памяти файла нет', () => {
  const keys = openKeys(':memory:');
  const doors = Array.from({ length: 200 }, (_, i) => keys.door('campaign-' + i));
  expect(new Set(doors.map(door => door.code)).size).toBe(200);
  expect(keys.door('campaign-7')).toEqual(doors[7]);
  expect([keys.owner(doors[7]!.code), keys.owner(doors[8]!.display), keys.owner(keys.gm)]).toEqual(['campaign-7', 'campaign-8', undefined]);
  expect(existsSync(':memory:.keys.json')).toBe(false);
});
