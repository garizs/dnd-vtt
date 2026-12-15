import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { database, setup } from '../../server/table-fixture.ts';
import { assetsReady } from '../../server/readiness.ts';
import { loadCampaign } from '../../server/locations.ts';

it('only reports file and network diagnostics to the master and separates page success from socket success', async () => {
  const { key, app, gm, tv } = await setup(database());
  const url = '/api/table/readiness';
  const headers = { authorization: 'Bearer ' + key };
  expect((await app.inject({ url, method: 'POST' })).statusCode).toBe(403);
  const result = await app.inject({ url, method: 'POST', headers });
  expect(result.statusCode).toBe(200);
  const { id, freeMiB, files, problems } = result.json();
  expect(typeof freeMiB).toBe('number');
  expect(files).toBe(0);
  expect(problems).toEqual([]);
  const endpoint = url + '/' + id;
  expect((await app.inject({ url: endpoint, headers: { authorization: 'Bearer ' + gm.view.displayKey } })).statusCode).toBe(403);
  const report = async () => (await app.inject({ url: endpoint, headers })).json();
  expect(await report()).toEqual({ page: false, socket: false });
  expect((await app.inject('/check/wrong')).statusCode).toBe(404);
  const page = await app.inject('/check/' + id);
  expect(page.statusCode).toBe(200);
  expect(page.body).not.toContain(key);
  expect(await report()).toEqual({ page: true, socket: false });
  const device = await app.injectWS('/check/' + id + '/socket');
  if (device.readyState !== 3) await once(device, 'close');
  expect(await report()).toEqual({ page: true, socket: true });
  expect(gm.view.online).toHaveLength(0);
  expect(JSON.stringify(tv.traffic)).not.toContain(id);
});

it('finds missing assets in the whole campaign including a private monster portrait', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE images(hash TEXT, data TEXT); CREATE TABLE map_sources(id TEXT, source BLOB);');
    const campaign = loadCampaign();
    const s = campaign.scenes[0]!;
    s.asset = 'missing';
    s.tokens.find(t => t.hidden)!.portrait = 'portrait';
    expect(assetsReady({ db, campaign }).problems).toEqual(['Карта · ' + s.name, 'Портрет · Вожак']);
    db.exec("INSERT INTO images VALUES ('portrait', 'ok'); INSERT INTO map_sources VALUES ('missing', X'01');");
    expect(assetsReady({ db, campaign }).problems).toEqual([]);
  } finally { db.close(); }
});
