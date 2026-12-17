import { randomUUID } from 'node:crypto';
import {
  closeSync, existsSync, fstatSync, lstatSync, mkdtempDisposableSync, openSync,
  renameSync, unlinkSync, type BigIntStats,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { buildTag } from '@vtt/shared/table/reconcile.ts';
import { archiveLimit, exportCampaign, importCampaign } from './archive.ts';
import { MapTiles } from './map-tiles.ts';
import { loadCampaign, migrateHealth, type Campaign } from './locations.ts';
import { checkPendingMove } from './opportunities.ts';
import { sourceTerrain } from './terrain.ts';
import { initialLighting } from './vision.ts';
import { registerLibrary } from './library.ts';
import { ReliefLibrary } from './relief-library.ts';
import { catalogueSchema, journal, journalSchema, Requests } from './journal.ts';
import { GamePoints, registerPoints } from './points.ts';

const home = 'home';
const title = 'Первая кампания';
const edit = z.union([
  z.strictObject({ kind: z.enum(['create', 'edit']), name: z.string().trim().min(1).max(80)
    .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u), rules: z.string().trim().max(2000) }),
  z.strictObject({ kind: z.literal('select'), id: z.union([z.literal(home), z.uuid()]) }),
]);

function prepare(db: DatabaseSync, id: string, requests?: Requests, points?: GamePoints) {
  const old = db.prepare('PRAGMA user_version').get();
  if (Number(old?.user_version) > 1) throw Error('Кампания создана в более новой версии приложения.');
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;' + journalSchema);
  return {
    id, db, maps: new MapTiles(db), points,
    save: journal(db, requests, action => points?.changed(action)),
    read: db.prepare('SELECT data FROM images WHERE hash=?'),
    insert: db.prepare('INSERT OR IGNORE INTO images VALUES (?, ?)'),
  };
}
type Game = ReturnType<typeof prepare>;

// Build a complete, closed SQLite file on the same volume. Only publish it
// once the archive and snapshot are saved and the catalogue is still current.
async function publishImport(file: string, game: Game, current: () => boolean, register: () => void) {
  const target = file + '.' + game.id + '.sqlite';
  const stage = mkdtempDisposableSync(join(dirname(file), '.vtt-import-'));
  let owned: BigIntStats | undefined;
  function ours() {
    const now = lstatSync(target, { bigint: true, throwIfNoEntry: false });
    return owned && now?.isFile() && now.dev === owned.dev && now.ino === owned.ino;
  }
  try {
    try {
      const source = join(stage.path, 'campaign.sqlite');
      await backup(game.db, source);
      if (!current()) return false;
      if (['-wal', '-shm', '-journal'].some(suffix => existsSync(target + suffix))) {
        throw Error('Остались файлы другой кампании.');
      }
      // Reserve the name exclusively. Only replace our own empty file,
      // without requiring filesystem support for hard links.
      const saved = lstatSync(source, { bigint: true });
      const fd = openSync(target, 'wx');
      try { owned = fstatSync(fd, { bigint: true }); }
      finally { closeSync(fd); }
      if (!ours()) throw Error('Файл кампании изменился.');
      renameSync(source, target);
      owned = saved;
    } finally { stage.remove(); }
    if (!ours()) throw Error('Файл кампании изменился.');
    register();
    return true;
  } catch (error) {
    if (owned && ours()) unlinkSync(target);
    throw error;
  }
}

function readGame(game: Game) {
  const last = game.db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
  if (!last && game.id !== home) throw Error('В базе нет сохранения.');
  const saved = last ? JSON.parse(String(last.snapshot)) : undefined;
  const campaign = loadCampaign(saved);
  // Recompute cached comparison hints after a rules update, just as for ZIP imports.
  for (const binding of Object.values(campaign.sheets ?? {})) {
    if (binding.build !== undefined) binding.build = buildTag(binding.profile);
  }
  for (const scene of campaign.scenes) {
    // Earlier saves kept all UVTT metadata in map_sources. An explicitly
    // empty wall list is already edited and must not be repopulated.
    if (!scene.terrain && scene.asset) scene.terrain = sourceTerrain(scene, game.maps);
    if (scene.lightingRevision == null && !scene.lighting && scene.asset && scene.grid) {
      scene.lighting = initialLighting(game.maps.info(scene.asset)?.uvtt, scene.grid);
    }
    checkPendingMove(scene, campaign);
  }
  const migrated = migrateHealth(campaign);
  if (!saved || !('scenes' in saved) || migrated) game.save.run(saved ? 'migrate' : 'start', JSON.stringify(campaign));
  return campaign;
}

// The original file is still the first playable campaign and holds the small local
// catalogue. Only server-generated IDs may form filenames. No paths come from ZIPs.
export function openGames(app: FastifyInstance, file: string, key: string) {
  const opened = new Map<string, DatabaseSync>();
  const copies = new Map<string, GamePoints>();
  const requests = new Requests();
  function track(name: string, id: string) {
    if (name === ':memory:') return;
    if (!copies.has(id)) copies.set(id, new GamePoints(name, id));
    return copies.get(id)!;
  }
  function open(id: string, create = false) {
    if (id !== home && !z.uuid().safeParse(id).success) throw Error('Неверный номер кампании.');
    const name = id === home || file === ':memory:' ? file : file + '.' + id + '.sqlite';
    if (name !== ':memory:' && id !== home && existsSync(name) !== !create) throw Error('Проверьте файл кампании.');
    const db = opened.get(id) ?? new DatabaseSync(name);
    opened.set(id, db);
    const game = prepare(db, id, requests, track(name, id));
    game.points?.resume(db);
    return game;
  }
  const base = open(home);
  const index = base.db;
  // The private template and relief libraries live in the catalogue DB
  // even while a different campaign is open. They have no scene journal.
  app.addHook('onResponse', async (req, reply) => {
    if (['POST', 'PUT', 'DELETE'].includes(req.method) && reply.statusCode >= 200 && reply.statusCode < 300
        && req.routeOptions.url?.startsWith('/api/table/library')) base.points?.changed();
  });
  registerLibrary(app, index, key);
  index.exec(catalogueSchema + "; INSERT OR IGNORE INTO games VALUES ('home', 'Первая кампания', 1);");
  function list() {
    return index.prepare('SELECT id, name FROM games ORDER BY rowid').all() as { id: string; name: string }[];
  }
  let library = list();
  const selected = String(index.prepare('SELECT id FROM games WHERE active=1').get()?.id);
  let active = selected === home ? base : open(selected);
  const initial = readGame(active);
  let version = 1;
  const stale = (reply: FastifyReply) => reply.code(409).send({ message: 'Список кампаний изменился. Откройте его ещё раз.' });
  const guard = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    if (req.headers.authorization !== 'Bearer ' + key) return reply.code(403).send();
    if (req.headers['if-match'] !== String(version)) return stale(reply);
  };
  const nextName = (name: string) => {
    for (let n = 1; ; n++) {
      const suffix = n === 1 ? ' (копия)' : ' (копия ' + n + ')';
      const candidate = name.slice(0, 80 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
      if (!taken(candidate)) return candidate;
    }
  };
  const taken = (name: string, skip?: string) =>
    library.some(row => row.id !== skip && row.name.toLowerCase() === name.toLowerCase());
  function add(id: string, name: string) {
    index.exec('BEGIN IMMEDIATE');
    try {
      const result = index.prepare('INSERT INTO games VALUES (?, ?, 0)').run(id, name);
      if (result.changes !== 1) throw Error('Не удалось добавить кампанию.');
      index.exec('COMMIT');
    } catch (error) {
      if (index.isTransaction) index.exec('ROLLBACK');
      throw error;
    }
  }
  function release(game: Game) {
    if (file !== ':memory:' && game.id !== home && active.id !== game.id) {
      opened.delete(game.id);
      game.db.close();
    }
  }
  const api = '/api/table/campaigns';
  registerPoints(app, api + '/backups', guard, () => active.points);
  function register(state: () => Campaign, change: (game: Game, next: Campaign, switched: boolean) => void) {
    function refresh(campaign: Campaign, switched = false) {
      library = list();
      version++;
      change(active, campaign, switched);
    }
    function select(game: Game, campaign: Campaign) {
      // Never show a newly selected scene to a display still open on the old campaign.
      campaign.curtain = true;
      campaign.open = false;
      game.save.run('select', JSON.stringify(campaign));
      index.prepare('UPDATE games SET active=(id=?)').run(game.id);
      const old = active;
      active = game;
      refresh(campaign, true);
      release(old);
    }
    app.post(api, { onRequest: guard }, async (req, reply) => {
      const result = edit.safeParse(req.body);
      if (!result.success) return reply.code(400).send({ message: 'Проверьте название и правила.' });
      if (req.headers['if-match'] !== String(version)) return stale(reply);
      const cmd = result.data;
      try {
        if (cmd.kind === 'select') {
          if (cmd.id === active.id || !library.some(row => row.id === cmd.id)) return stale(reply);
          const game = open(cmd.id);
          select(game, readGame(game));
        } else {
          if (taken(cmd.name, cmd.kind === 'edit' ? active.id : undefined)) {
            return reply.code(409).send({ message: 'Кампания с таким названием уже есть.' });
          }
          if (cmd.kind === 'create') {
            const campaign = loadCampaign();
            const scene = campaign.scenes[0]!;
            scene.tokens = [];
            scene.blank = true;
            scene.name = 'Первая сцена';
            Object.assign(campaign, { name: cmd.name, rules: cmd.rules, open: false, curtain: true });
            const game = open(randomUUID(), true);
            game.save.run('start', JSON.stringify(campaign));
            add(game.id, cmd.name);
            select(game, campaign);
          } else {
            const campaign = { ...state(), name: cmd.name, rules: cmd.rules };
            active.save.run('settings', JSON.stringify(campaign));
            index.prepare('UPDATE games SET name=? WHERE id=?').run(cmd.name, active.id);
            refresh(campaign);
          }
        }
        return reply.code(204).send();
      } catch {
        return reply.code(409).send({ message: 'Проверьте файл кампании, версию программы и место на диске.' });
      }
    });
    app.post(api + '/export', { onRequest: guard }, async (req, reply) => {
      if (req.headers['if-match'] !== String(version)) return stale(reply);
      try {
        const archive = exportCampaign(active.db, { ...state(), name: state().name ?? title });
        return reply.type('application/zip').send(archive);
      } catch {
        return reply.code(400).send({ message: 'Не удалось собрать архив. Проверьте файлы карт и общий размер партии.' });
      }
    });
    app.addContentTypeParser('application/zip', { parseAs: 'buffer', bodyLimit: archiveLimit },
      (_req, data, done) => done(null, data));
    app.post(api + '/import', { onRequest: guard, bodyLimit: archiveLimit }, async (req, reply) => {
      if (!Buffer.isBuffer(req.body)) return reply.code(415).send();
      if (req.headers['if-match'] !== String(version)) return stale(reply);
      // Validate in an isolated database. An invalid archive never replaces a live game.
      const temporary = prepare(new DatabaseSync(':memory:'), randomUUID());
      try {
        const campaign = await importCampaign(req.body, temporary.db);
        const current = () => req.headers['if-match'] === String(version);
        if (!current()) return stale(reply);
        const name = nextName(campaign.name || title);
        temporary.save.run('start', JSON.stringify({ ...campaign, name }));
        const registerCopy = () => add(temporary.id, name);
        if (file === ':memory:') {
          registerCopy();
          opened.set(temporary.id, temporary.db);
        } else {
          if (!await publishImport(file, temporary, current, registerCopy)) return stale(reply);
          track(file + '.' + temporary.id + '.sqlite', temporary.id)?.changed();
        }
        refresh(state());
        return reply.code(204).send();
      } catch {
        return reply.code(400).send({ message: 'Не удалось восстановить копию. Проверьте архив, версию и место на диске.' });
      } finally {
        if (opened.get(temporary.id) !== temporary.db) temporary.db.close();
      }
    });
  }
  app.addHook('onClose', async () => {
    for (const points of copies.values()) await points.close();
    for (const db of opened.values()) db.close();
  });
  return {
    active, initial, register, reliefLibrary: new ReliefLibrary(index),
    replay: (actor: string, id: unknown, command: object) => requests.replay(active.db, actor, id, command),
    endRequest: () => { requests.current = undefined; },
    view: (campaign: Campaign) => ({
      campaign: { id: active.id, name: campaign.name ?? title, rules: campaign.rules ?? '', version, backups: !!active.points },
      campaigns: library,
    }),
  };
}
