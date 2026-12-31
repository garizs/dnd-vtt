import { fromFlags } from '@garizs/dnd-core/legacy';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { unzipSync, zipSync, type Unzipped } from 'fflate';
import sharp from 'sharp';
import { afterEach, expect, it } from 'vitest';
import { exportCampaign, importCampaign } from '../src/archive.ts';
import { createTable, schemaVersion } from '../src/schema.ts';
import { copyScene, createScene, currentScene, loadCampaign, rosterIds, type Campaign } from '../src/locations.ts';
import { MapTiles } from '../src/map-tiles.ts';
import { fillFog } from '@vtt/shared/table/fog.ts';
import { startInitiative } from '@vtt/shared/table/initiative.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, defaultGrid } from '@vtt/shared/table/protocol.ts';
import { buildTag } from '@vtt/shared/table/reconcile.ts';

const opened: DatabaseSync[] = [];
function database() {
  const db = new DatabaseSync(':memory:');
  for (const table of ['images', 'texts', 'texts_past']) createTable(db, table);
  new MapTiles(db);
  opened.push(db);
  return db;
}
afterEach(() => { for (const db of opened.splice(0)) db.close(); });

const raster = (color: string) => sharp({ create: { width: 128, height: 72, channels: 3, background: color } });
const png = await raster('#8899ab').png().toBuffer();
const photo = await raster('#993399').jpeg().toBuffer();
const handout = await raster('#55aadd').jpeg().toBuffer();
const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
function image(db: DatabaseSync, bytes: Buffer) {
  const data = 'data:image/jpeg;base64,' + bytes.toString('base64');
  const hash = digest(data);
  db.prepare('INSERT INTO images VALUES (?, ?)').run(hash, data);
  return hash;
}
function contents(db: DatabaseSync) {
  return {
    images: db.prepare('SELECT hash FROM images ORDER BY hash').all().map(row => row.hash),
    maps: db.prepare('SELECT id FROM map_sources ORDER BY id').all().map(row => row.id),
  };
}
const pack = (files: Unzipped) => Buffer.from(zipSync(files, { level: 0 }));
type Manifest = { version: number; campaign: Campaign; uvtt: Record<string, string> };
const meta = (files: Unzipped): Manifest => JSON.parse(Buffer.from(files['campaign.json']!).toString());
const encode = (value: unknown) => Buffer.from(JSON.stringify(value));

function game(db: DatabaseSync) {
  const campaign = loadCampaign();
  const scene = currentScene(campaign);
  const stats = { str: 0, dex: 1, con: 2, int: 4, wis: 0, cha: 1 };
  const profile: HeroProfile = {
    version: 1, characterId: 'wizard', name: 'Лия', level: 5, ac: 14, speed: 25, initiative: 1,
    hp: { current: 21, max: 21, temp: 0 }, pact: { level: 2, max: 2, used: 1 },
    slots: { max: [3, 0, 0, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) },
    resources: [{ id: 'luck', used: 1, max: 2, reset: 'long', unlimited: false }],
    checks: stats, saves: stats, skills: {
      acrobatics: 1, 'animal-handling': 0, arcana: 4, athletics: 0, deception: 1, history: 4,
      insight: 0, intimidation: 1, investigation: 4, medicine: 0, nature: 4, perception: 0,
      performance: 1, persuasion: 1, religion: 4, 'sleight-of-hand': 1, stealth: 1, survival: 0,
    },
    attacksPerAction: 1, attacks: [], abilities: [], concentration: null, spells: [],
  };
  const id = randomUUID(), operation = randomUUID();
  campaign.name = 'Город под водой';
  campaign.rules = 'Свободный порядок исследования';
  campaign.sheets = { [id]: { profile, revision: 9, build: buildTag(profile), operation } };
  campaign.owners['a'.repeat(48)] = id;
  campaign.presentation = { image: image(db, handout), caption: 'Письмо' };
  campaign.soundtrack = scene.music = { videoId: 'abcdefg0123', start: 40 };
  campaign.rolls = [{ id: randomUUID(), kind: 'physical', author: 'ГМ', total: 11, visibility: 'gm', at: 16 }];
  const portrait = image(db, photo);
  scene.tokens.push({
    kind: 'hero', id, name: profile.name, color: colors[0], portrait, x: 4, y: 5,
    movement: { speed: profile.speed, spent: 15, odd: true }, health: { max: 21, current: 13, temp: 2 }, healthRevision: 3,
    slots: { revision: 2, levels: [{ level: 1, max: 3, current: 1 }] },
    actions: { action: 'used', bonus: true, reaction: false, interaction: true, ready: 'pending', revision: 4 },
    inspiration: true, inspirationRevision: 3,
    effects: [...fromFlags(id, { poisoned: true }, scene.tokens[0]!.id, id), { key: 'concentration', name: 'Завеса', art: 'spell:veil',
      mods: [], conditions: [], until: [{ minutes: 60 }], uid: 'veil', concentration: 'veil', on: id, from: id, power: 1, rule: 'veil',
      since: { round: 43, turn: id, n: 2 } }],
  });
  scene.tokens[0]!.group = scene.tokens[1]!.group = 'Дозор';
  scene.tokens[0]!.reveal = { name: false, health: 'bar', features: true };
  scene.tokens[0]!.revealRevision = 3;
  scene.tokens[0]!.dossier = { features: 'Чуткий слух', defenses: 'Тайная защита' };
  scene.tokens[0]!.figure = { side: 'neutral', size: 'large', facing: 270 };
  scene.tokens[0]!.figureRevision = 3;
  scene.turn = id;
  scene.initiative = startInitiative(rosterIds(scene), id);
  scene.initiative.round = 4;
  scene.initiative.scores[id] = 18;
  scene.marks = [{ x: 3, y: 1, label: 'Сундук', note: 'Секрет', kind: 'trap', revealed: false }];
  scene.terrain = {
    walls: [{ from: { x: 2.5, y: 3 }, to: { x: 4, y: 3 }, kind: 'door', closed: false }],
    difficult: fillFog(defaultGrid, true),
  };
  scene.terrainRevision = 2;
  campaign.clock = 40;
  campaign.left = { fight: randomUUID(), effects: [randomUUID()] };
  campaign.alternating = true;
  campaign.strictness = 'warn';
  scene.fog = fillFog(defaultGrid, false);
  scene.area = { kind: 'cone', origin: { x: 5, y: 5 }, width: 5, angle: 90, size: 10 };
  scene.waiting = {
    id: randomUUID(), by: id, issued: { type: 'advance', id, context: scene.id, revision: scene.revision },
    command: { type: 'move', actor: id, to: { x: 5, y: 5 } }, sequence: 1, answers: {}, asked: [], answered: [],
  };
  createScene(campaign, { id: randomUUID(), name: 'Причал', music: null }, portrait);
  return campaign;
}

it('restores current combat, sheets, private state and only referenced images into a closed, independent copy', async () => {
  const db = database(), dest = database();
  const original = game(db);
  const hidden = image(db, await raster('#333333').jpeg().toBuffer());
  db.exec("CREATE TABLE journal(snapshot TEXT); INSERT INTO journal VALUES ('old device and pin')");
  const unused = await new MapTiles(db).import(png, false);
  const before = structuredClone(original);
  const data = exportCampaign(db, original);
  expect(original).toEqual(before);
  const files = unzipSync(data);
  const state = meta(files).campaign;
  const active = currentScene(original);
  const portrait = active.tokens.at(-1)!.portrait!;
  const ids = [portrait, original.presentation!.image].sort();
  expect(Object.keys(files).sort()).toEqual(['campaign.json', ...ids.map(id => 'images/' + id + '.jpg')]);
  expect(Buffer.from(files['images/' + portrait + '.jpg']!)).toEqual(photo);
  for (const privateValue of ['owners', 'a'.repeat(48), 'old device and pin', hidden, unused.id,
    active.waiting!.id, original.sheets![active.turn!]!.operation!]) expect(data.includes(privateValue)).toBe(false);
  expect(state).not.toHaveProperty('owners');
  // Whatever an archive says, its map comes closed.
  files['campaign.json'] = encode({ ...meta(files), campaign: { ...state, curtain: false } });
  const restored = await importCampaign(pack(files), dest);
  const expected = structuredClone(original);
  Object.assign(expected, { curtain: true, owners: {} });
  delete currentScene(expected).waiting;
  delete expected.sheets![active.turn!]!.operation;
  expect(restored).toEqual(JSON.parse(JSON.stringify(expected)));
  expect(contents(dest)).toEqual({ images: ids, maps: [] });
  expect(await importCampaign(exportCampaign(dest, restored), database())).toEqual(restored);
  await expect(importCampaign(data, dest)).rejects.toThrow(/пустая/);
  expect(contents(dest)).toEqual({ images: ids, maps: [] });
});

it('rejects invalid terrain and out-of-grid doors before writing any assets', async () => {
  const db = database(), dest = database();
  const files = unzipSync(exportCampaign(db, game(db)));
  const manifest = meta(files);
  const terrain = currentScene(manifest.campaign).terrain!;
  const original = structuredClone(terrain);
  for (const malformed of [
    { difficult: 'f' },
    { difficult: 'x'.repeat(original.difficult!.length) },
    { walls: [{ ...original.walls[0]!, to: { x: 17, y: 3 } }] },
    { walls: [{ ...original.walls[0]!, closed: undefined }] },
    { walls: [{ ...original.walls[0]!, from: original.walls[0]!.to }] },
  ]) {
    Object.assign(terrain, original, malformed);
    files['campaign.json'] = encode(manifest);
    await expect(importCampaign(pack(files), dest)).rejects.toThrow();
    expect(contents(dest)).toEqual({ images: [], maps: [] });
  }
});

async function mapped(db: DatabaseSync, reuseRaster = false) {
  const maps = new MapTiles(db);
  const upload = encode({
    format: 0.3, image: png.toString('base64'), filename: 'private-original.dd2vtt',
    resolution: { pixels_per_grid: 8, map_size: { x: 16, y: 9 } },
    line_of_sight: [[{ x: 0, y: 2 }, { x: 12, y: 2 }]],
    portals: [{ bounds: [{ x: 2, y: 2 }, { x: 4, y: 2 }], closed: true }],
    lights: [{ position: { x: 4, y: 4 }, range: 3, color: 'ddccbb' }],
    environment: { ambient_light: '556677', baked_lighting: true },
  });
  const map = await maps.import(upload, true);
  const campaign = loadCampaign();
  const scene = currentScene(campaign);
  scene.grid = { ...defaultGrid, cellPx: 8 };
  scene.asset = map.id;
  copyScene(campaign, scene.id);
  if (reuseRaster) {
    const raw = await maps.import(png, false);
    createScene(campaign, { id: randomUUID(), name: 'Без стен', music: null }, null);
    Object.assign(currentScene(campaign, true), { asset: raw.id, grid: scene.grid });
  }
  return campaign;
}

it.each([true, false])('round-trips UVTT walls, light, grid and raster shared with plain map=%s', async reuse => {
  const db = database(), dest = database();
  const original = await mapped(db, reuse);
  const source = currentScene(original).asset!;
  const data = exportCampaign(db, original);
  expect(data.includes('private-original.dd2vtt')).toBe(false);
  const restored = await importCampaign(data, dest);
  const id = currentScene(restored).asset!;
  expect(id).not.toBe(source);
  expect(restored.scenes[1]!.asset).toBe(id);
  const maps = new MapTiles(dest);
  expect(maps.info(id)).toEqual(new MapTiles(db).info(source));
  expect(maps.libraryKey(id)).toBe(new MapTiles(db).libraryKey(source));
  if (reuse) expect(maps.libraryKey(id)).not.toBe(maps.libraryKey(digest(png)));
  expect(contents(dest).maps).toEqual((reuse ? [id, digest(png)] : [id]).sort());
  expect(await maps.tile(id, currentScene(restored).grid!, 0, 0, 0)).toBeTruthy();
  expect(await importCampaign(exportCampaign(dest, restored), database())).toEqual(restored);
});

it('rejects relief outside the grid, noncanonical transition keys and exclusions obscuring a token', async () => {
  const db = database();
  for (const invalid of [
    { heights: { '16,0': 5 }, edges: {} },
    { heights: {}, edges: { '15,7,E': 'cliff' } },
    { heights: {}, edges: { '02,4,E': 'cliff' } },
    { heights: {}, edges: {}, bounds: { x: 0, y: 0, width: 17, height: 7 } },
    { heights: {}, edges: {}, excluded: { '10,4': true } },
  ]) {
    const files = unzipSync(exportCampaign(db, loadCampaign()));
    const root = meta(files);
    Object.assign(currentScene(root.campaign), { terrain: { walls: [], relief: invalid } });
    files['campaign.json'] = encode(root);
    await expect(importCampaign(pack(files), database())).rejects.toThrow();
  }
});

it('rejects unsafe ZIP members, duplicate names, forged headers, bad CRC, missing files and truncated input', async () => {
  const db = database(), dest = database();
  const data = exportCampaign(db, game(db));
  const files = unzipSync(data);
  const [one, two] = Object.keys(files).filter(name => name.startsWith('images/')) as [string, string];
  const duplicate = Buffer.from(data);
  for (const index of [data.indexOf(one), data.lastIndexOf(one)]) duplicate.write(two, index);
  const wrongName = Buffer.from(data);
  wrongName.write('../', wrongName.indexOf(one));
  const crc = Buffer.from(data);
  crc[data.indexOf(photo)] = 0;
  const size = Buffer.from(data);
  size.writeUInt32LE(0xffffffff, 22);
  const missing = { ...files };
  delete missing[one];
  const extra = { ['maps/' + digest(png)]: png };
  for (const bad of [duplicate, wrongName, crc, size, data.subarray(0, -1), Buffer.alloc(0), pack(missing),
    pack({ ...files, ...extra }), pack({ ...files, '../outside': photo }), pack({ ...files, 'journal.sqlite': photo }),
    Buffer.from(zipSync(files)), Buffer.concat([data, data])]) {
    await expect(importCampaign(bad, dest)).rejects.toThrow();
    expect(contents(dest)).toEqual({ images: [], maps: [] });
  }
});

it('rejects invalid JSON and campaign references, forged credentials, malformed JPEGs and corrupt artwork hashes', async () => {
  const db = database(), dest = database();
  const gameState = game(db);
  const files = unzipSync(exportCampaign(db, gameState));
  const root = meta(files), state = root.campaign;
  const badPicture = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]);
  const badId = digest('data:image/jpeg;base64,' + badPicture.toString('base64'));
  const image = 'images/' + state.presentation!.image + '.jpg';
  for (const broken of [
    encode({ ...root, version: schemaVersion + 1 }), Buffer.from('{'), Buffer.from('{"version":0,' + JSON.stringify(root).slice(1)),
    encode({ ...root, campaign: { ...state, owners: gameState.owners } }),
    encode({ ...root, campaign: { ...state, pin: '123456' } }),
    encode({ ...root, campaign: { ...state, activeId: randomUUID() } }),
    encode({ ...root, campaign: { ...state, scenes: [{ ...state.scenes[0], turn: randomUUID() }] } }),
  ]) await expect(importCampaign(pack({ ...files, 'campaign.json': broken }), dest)).rejects.toThrow();
  await expect(importCampaign(pack({ ...files, [image]: photo }), dest)).rejects.toThrow();
  delete files[image];
  state.presentation!.image = badId;
  await expect(importCampaign(pack({ ...files, ['images/' + badId + '.jpg']: badPicture, 'campaign.json': encode(root) }), dest))
    .rejects.toThrow();
  expect(contents(dest)).toEqual({ images: [], maps: [] });
  db.exec('DELETE FROM images');
  expect(() => exportCampaign(db, gameState)).toThrow();
});

it('rolls back all writes for damaged maps, a wrong alignment or invalid UVTT geometry even with new hashes', async () => {
  const db = database(), dest = database();
  const campaign = await mapped(db);
  campaign.presentation = { image: image(db, handout), caption: 'Улика' };
  const files = unzipSync(exportCampaign(db, campaign));
  const root = meta(files);
  const id = currentScene(root.campaign).asset!, raw = root.uvtt[id]!;
  const name = 'uvtt/' + id + '.json';
  const geometry = JSON.parse(Buffer.from(files[name]!).toString());
  const bad = encode({ ...geometry, walls: [{ kind: 'wall' }] });
  const extra = { ...files, [name]: bad };
  await expect(importCampaign(pack(extra), dest)).rejects.toThrow();
  await expect(importCampaign(pack({ ...files, ['maps/' + raw]: handout }), dest)).rejects.toThrow();
  const altered = structuredClone(root);
  currentScene(altered.campaign).grid!.cellPx = 9;
  await expect(importCampaign(pack({ ...files, 'campaign.json': encode(altered) }), dest)).rejects.toThrow();
  const key = digest('uvtt-v1:' + raw + ':' + digest(bad));
  for (const scene of root.campaign.scenes) scene.asset = key;
  root.uvtt = { [key]: raw };
  delete files[name];
  files['uvtt/' + key + '.json'] = bad;
  files['campaign.json'] = encode(root);
  await expect(importCampaign(pack(files), dest)).rejects.toThrow();
  expect(contents(dest)).toEqual({ images: [], maps: [] });
});
