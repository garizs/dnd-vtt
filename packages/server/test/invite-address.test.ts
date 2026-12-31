import type { NetworkInterfaceInfo } from 'node:os';
import { lanAddresses } from '../src/lan.ts';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { colors, exampleSpeed } from '@vtt/shared/table/protocol.ts';
import { ack, database, setup } from './table-fixture.ts';

const wired = { origin: 'http://192.168.8.2:8081', label: 'Личная подпись проводной сети' };
const wifi = { origin: 'http://10.0.8.2:8081', label: 'Моя сеть для игры' };
const select = { type: 'selectAddress' as const, origin: wifi.origin };

async function withAdapters() {
  const file = database();
  const { app, gm, tv, player: phone, code } = await setup(file, () => [wired, wifi]);
  ack(await phone.send({ type: 'join', code, name: 'Лио', color: colors[0], speed: exampleSpeed }));
  return { app, gm, tv, phone, file, code };
}

it('updates only public invitation links, keeps existing seats and the code, and survives a restart', async () => {
  const { app, gm, tv, phone, file, code } = await withAdapters();
  expect(gm.view.addresses).toEqual([wired, wifi]);
  expect(gm.view.playUrl).toBe(wired.origin + '/play');
  expect(tv.view.invite).toBe(wired.origin + '/j/' + code);
  const seat = phone.view.self;
  const count = phone.traffic.length;
  ack(await gm.send(select));
  expect(gm.view.playUrl).toBe(wifi.origin + '/play');
  expect(tv.view.invite).toBe(wifi.origin + '/j/' + code);
  expect(gm.view.preview?.invite).toBe(tv.view.invite);
  expect(tv.view.addresses).toBeUndefined();
  expect(phone.traffic).toHaveLength(count);
  expect(phone.view.self).toBe(seat);
  for (const client of [tv, phone]) {
    for (const adapter of [wired, wifi]) {
      expect(JSON.stringify(client.traffic)).not.toContain(adapter.label);
    }
  }
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const entries = JSON.stringify(db.prepare('SELECT * FROM journal').all());
    expect(entries).not.toContain(wired.origin);
    expect(entries).not.toContain(wifi.origin);
    expect(entries).not.toContain(select.type);
  } finally { db.close(); }
  await app.close();
  const next = await setup(file, () => [wired, wifi]);
  expect(next.gm.view.playUrl).toBe(wifi.origin + '/play');
  expect(next.tv.view.invite).toBe(wifi.origin + '/j/' + code);
});

it('cannot direct players to an arbitrary origin, bypass the curtain or change the address as a player', async () => {
  const { gm, tv, phone, code } = await withAdapters();
  for (const client of [phone, tv]) expect(await client.send(select)).toMatchObject({ reason: 'access' });
  for (const origin of ['https://example.org', wifi.origin + '/other', 'http://10.0.8.2:8080']) {
    expect(await gm.send({ ...select, origin })).toMatchObject({ reason: 'invalid' });
  }
  expect(tv.view.invite).toBe(wired.origin + '/j/' + code);
  ack(await gm.send({ type: 'curtain', closed: true }));
  const count = phone.traffic.length;
  ack(await gm.send(select));
  // The QR stays on the curtain, and the phone behind it hears of no address.
  expect(phone.traffic).toHaveLength(count);
  // Of the players it has only their faces: who is at the table already.
  expect(tv.view).toEqual({ curtain: true, paused: true, tokens: [], map: null, turn: null, invite: wifi.origin + '/j/' + code,
    faces: [{ id: phone.view.self, name: 'Лио', color: expect.any(String), portrait: null }] });
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(tv.view.invite).toBe(wifi.origin + '/j/' + code);
  ack(await gm.send({ type: 'qr', show: false }));
  ack(await gm.send({ ...select, origin: wired.origin }));
  expect(tv.view.invite).toBeUndefined();
  expect(gm.view.invite).toBe(wired.origin + '/j/' + code);
  expect(gm.view.playUrl).toBe(wired.origin + '/play');
});

it('omits the selector on a single-address host', async () => {
  const { gm } = await setup();
  const previous = gm.view.playUrl;
  expect(gm.view.addresses).toBeUndefined();
  expect(await gm.send(select)).toMatchObject({ reason: 'invalid' });
  expect(gm.view.playUrl).toBe(previous);
});

it('only lists distinct local IPv4 candidates and keeps the preferred adapter first', () => {
  const adapter = (address: string, internal = false): NetworkInterfaceInfo => ({
    family: 'IPv4', address, internal, netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: null,
  });
  expect(lanAddresses({
    'Провод': [adapter('10.2.3.4'), adapter('10.2.3.5', true)],
    'Wi-Fi': [adapter('192.168.43.1')],
    'Дубль': [adapter('10.2.3.4')],
    'vEthernet (WSL)': [adapter('172.18.3.40')],
    'VPN': [adapter('10.2.6.1')],
    'Внешний': [adapter('192.0.2.1'), adapter('169.254.2.3')],
    'Резерв': [adapter('172.31.0.17')],
  })).toEqual([
    { ip: '192.168.43.1', iface: 'Wi-Fi' },
    { ip: '10.2.3.4', iface: 'Провод' },
    { ip: '172.31.0.17', iface: 'Резерв' },
  ]);
  expect(lanAddresses({})).toEqual([]);
});
