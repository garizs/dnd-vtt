import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { unzipSync, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { sessionResult } from '@vtt/shared/table/profile.ts';
import { exportCampaign, importCampaign } from '../src/archive.ts';
import { tokenFields, undescribed } from '../src/fields.ts';
import { inspection } from '../src/journal.ts';
import { loadCampaign } from '../src/locations.ts';
import { pointList, runPointJob } from '../src/point-store.ts';
import { createTables, openSchema, schemaVersion, tables } from '../src/schema.ts';
import { battle, profile, token } from './battle-fixture.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

/** Сам файл и то, что ещё ждёт записи в него. */
const files = (path: string) => ['', '-wal'].map(s => existsSync(path + s) ? readFileSync(path + s).toString('base64') : '');

it.each([[0, /прежней версии/, 'older'], [schemaVersion - 1, /прежней версии/, 'older'], [schemaVersion + 1, /более новой версии/, 'newer']] as const)(
  'базу версии %i стол не открывает: говорит почему и не трогает файл', async (version, words, kind) => {
    const path = database();
    await (await setup(path)).app.close();
    const db = new DatabaseSync(path);
    db.exec('PRAGMA user_version=' + version);
    db.close();
    const before = files(path);
    await expect(setup(path)).rejects.toMatchObject({ message: expect.stringMatching(words), trouble: { kind, game: 'home', file: path } });
    expect(files(path)).toEqual(before);
  });

it('архив другой версии не принимает, свой читает без потерь', async () => {
  const open = () => { const db = new DatabaseSync(':memory:'); openSchema(db); return db; };
  const db = open(), campaign = loadCampaign(), bytes = exportCampaign(db, campaign), restored = await importCampaign(bytes, open());
  expect(restored).toEqual(JSON.parse(JSON.stringify({ ...campaign, curtain: true })));
  const parts = unzipSync(bytes), manifest = JSON.parse(Buffer.from(parts['campaign.json']!).toString());
  for (const [version, words] of [[schemaVersion - 1, /прежней версии/], [schemaVersion + 1, /более новой версии/]] as const) {
    parts['campaign.json'] = Buffer.from(JSON.stringify({ ...manifest, version }));
    await expect(importCampaign(Buffer.from(zipSync(parts, { level: 0 })), open())).rejects.toThrow(words);
  }
});

it('копию прежней версии в список не берёт и не удаляет', async () => {
  const path = database(), folder = join(dirname(path), 'points', 'home');
  await (await setup(path)).app.close();
  const own = pointList(folder, 'home').points.map(p => p.id);
  mkdirSync(folder, { recursive: true });
  const text = JSON.stringify({ format: 3, game: 'home', time: '2026-12-22T19:00:00.000Z', version: 1, snapshotHash: 'a'.repeat(64), blobs: [{ hash: 'b'.repeat(64), bytes: 1 }] });
  const file = join(folder, createHash('sha256').update(text).digest('hex') + '.point');
  writeFileSync(file, text);
  expect(pointList(folder, 'home').points.map(p => p.id)).toEqual(own);
  expect(existsSync(file)).toBe(true);
});

// Файлы копируем у работающего стола: такими их оставляет выключенный из розетки компьютер.
it('после жёсткого закрытия посреди вопроса стол открывается на том же вопросе', async () => {
  const path = database(), g = await battle({ path, more: { spells: [{ ...profile.spells[0]!, id: 'shield', classId: 'wizard', level: 1, economy: 'reaction', save: null }] } });
  await g.turn(g.foe);
  while (!g.player.view.prompts?.length) {
    ack(await g.strike());
    for (let q = g.gm.view.prompts?.[0]; q?.kind === 'roll'; q = g.gm.view.prompts?.[0]) {
      ack(await g.gm.send({ type: 'answerPrompt', context: g.gm.view.locationId, prompt: q.id, id: q.to, choice: 'roll', roll: { by: 'hand', faces: [12] } }));
    }
    if (!g.player.view.prompts?.length) await g.turn(g.foe);
  }
  const question = g.player.view.prompts!, crashed = database();
  for (const part of ['', '-wal']) if (existsSync(path + part)) cpSync(path + part, crashed + part);
  const next = await setup(crashed), phone = await connect(next.app);
  ack(await phone.send({ type: 'login', key: g.login.key! }));
  expect([next.gm.view.turn, phone.view.prompts]).toEqual([g.foe, question]);
  ack(await phone.send({ type: 'answerPrompt', context: phone.view.locationId, prompt: question[0]!.id, id: g.hero, choice: question[0]!.choices.find(c => c.pass)!.id }));
  expect([phone.view.prompts, token(phone, g.hero).health!.current < profile.hp.current]).toEqual([undefined, true]);
});

it('ни база, ни копия, ни архив не держат ключей телефонов', async () => {
  const path = database(), { app, gm, login, guestLogin } = await battle({ path }), folder = join(dirname(path), 'copies');
  await app.close();
  const db = new DatabaseSync(path), campaign = JSON.parse(String(db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!.snapshot));
  const zip = Buffer.from(unzipSync(exportCampaign(db, campaign))['campaign.json']!).toString();
  db.close();
  runPointJob({ kind: 'copy', file: path, folder, game: 'home', rows: [{ kind: 'auto' }] });
  const [point] = pointList(folder, 'home').points, copied = runPointJob({ kind: 'read', folder, game: 'home', id: point!.id }).state!.snapshot;
  expect(gm.view.tokens.length).toBeGreaterThan(0);
  for (const { key } of [login, guestLogin]) {
    expect(key).toMatch(/.{20}/);
    for (const text of [readFileSync(path).toString('latin1'), zip, copied]) expect(text.includes(key!)).toBe(false);
  }
});

it('names every field of the state once and refuses to save one without a description', async () => {
  const campaign = loadCampaign();
  expect(undescribed(campaign)).toEqual([]);
  const token = campaign.scenes[0]!.tokens[0]!;
  Object.assign(token, { aura: 10 });
  Object.assign(campaign.scenes[0]!, { weather: 'rain' });
  Object.assign(campaign, { season: 'winter' });
  expect(undescribed(campaign)).toEqual(['campaign.season', 'scene.weather', 'token.aura']);
  expect(() => inspection.saving!(JSON.stringify(campaign))).toThrow(/token\.aura/);
  // What the personal sheet receives after the evening comes from a described field or from the profile.
  const own = new Set(Object.values(tokenFields).flatMap(f => f.result || []));
  const profile = ['kind', 'version', 'characterId', 'transferId', 'name', 'inventory', 'money', 'xp', 'pactUsed', 'resources'];
  expect([...own, ...profile].sort()).toEqual(Object.keys(sessionResult.shape).sort());
});

it('creates a new database in one go, with the catalogue only in the main file', () => {
  for (const main of [false, true]) {
    const db = new DatabaseSync(':memory:');
    createTables(db, main);
    const names = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row => String(row.name));
    expect(names.sort()).toEqual(Object.keys(tables).filter(name => main || !tables[name]!.main).sort());
    db.close();
  }
});
