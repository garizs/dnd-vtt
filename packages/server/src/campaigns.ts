import { restoreBlade } from './saved-hero.ts';
import { restoreCompanions } from './companion-health.ts';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fstatSync, lstatSync, mkdtempDisposableSync, openSync, renameSync, statSync, unlinkSync, type BigIntStats } from 'node:fs';
import { dirname, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { setImmediate as breathe, setTimeout as sleep } from 'node:timers/promises';
import { crc32 } from 'node:zlib';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { StuckMob } from '@vtt/shared/table/library.ts';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import { buildTag } from '@vtt/shared/table/reconcile.ts';
import type { Trouble } from '@vtt/shared/table/saves.ts';
import { numberWaves } from '@vtt/shared/table/scenes.ts';
import { archiveLimit, exportCampaign, importCampaign } from './archive.ts';
import { battleState } from './battle-state.ts';
import { titleOf, type Cause } from './commands.ts';
import { repairing, type Desk } from './desk.ts';
import { MapTiles } from './map-tiles.ts';
import { sideOf } from '@vtt/shared/table/footprint.ts';
import { summonReveal } from '@vtt/shared/table/reveal.ts';
import { currentScene, loadCampaign, syncRoster, type Campaign, type Scene } from './locations.ts';
import { sourceTerrain } from './terrain.ts';
import { initialLighting } from './vision.ts';
import { renewHeroes } from './session-results.ts';
import { copyLibrary, libraryChanged } from './library-copies.ts';
import { registerLibrary } from './library.ts';
import { mobShelf } from './mob-shelf.ts';
import { ReliefLibrary } from './relief-library.ts';
import { GameLog } from './game-log.ts';
import type { Keys } from './keys.ts';
import { journal, Requests } from './journal.ts';
import { createPlayClock } from './play-clock.ts';
import { GamePoints } from './points.ts';
import { createRunning } from './running.ts';
import { findCopies, inspect, named, noAnswer, SaveError, troubleOf, troubleWith } from './rebuild.ts';
import { clearStages, isFresh, nextName } from './save-apart.ts';
import { adoptOld, offerSecond, passSecond, secondState } from './save-second.ts';
import { diskOf, freeOn, lastCopy, momentWord, registerSaves, savedWords, wait } from './saves-api.ts';
import { openMain, openSchema } from './schema.ts';
import { printOf } from './seats.ts';
import { openSettings } from './settings.ts';
import type { Reason } from './stage.ts';

/** The process that starts the table again when it falls. restarted: when it has done so, updated: this is the first start of another build. */
export type Watch = {
  restarted?: number; updated?: boolean;
  broken(trouble: Trouble): void;
  /** The disk does not answer, but the file may be whole: the table is to end at once and start again. */
  fall?(): void;
  /** How many heroes and screens are there: for their sake the computer does not go to sleep. */
  online(n: number): void;
  /** What has brought the table down is known and will not run again: these falls lead to no repair page. */
  skipped?(): void;
  /** Heavy work on the main thread, which cannot answer meanwhile. The answer ends it. */
  long(bytes: number): () => void;
};
/** The table shows another state. moved: a return on the spot, with the figures whose seats have gone over to other ones. */
export type Change = (game: Game, next: Campaign, switched: boolean, moved?: Record<string, string>) => void;
/** One step of the table that comes over HTTP. A refusal changes nothing. whose: the hero the journal names. */
export type Act = (cause: Extract<Cause, 'heroBack'>, whose: string, run: (draft: Campaign, scene: Scene, notes: string[]) => Reason | undefined) => Reason | undefined;

const home = 'home';
const title = 'Первая кампания';
/** Another process may be holding the file for a moment: the previous table that is still closing, or a copy being made. */
const patience = { timeout: 5000 };
const minute = 60_000;
const unopened = 'Проверьте файл кампании, версию программы и место на диске.';
/** The GM sees the copies move no more often than this. */
const showEvery = 1000;
/** The second folder may be on a slow disk, and the program must still close. */
const lastWait = 10_000;
const edit = z.union([
  z.strictObject({ kind: z.enum(['create', 'edit']), name: z.string().trim().min(1).max(80)
    .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u), rules: z.string().trim().max(2000) }),
  z.strictObject({ kind: z.literal('select'), id: z.union([z.literal(home), z.uuid()]) }),
]);

function prepare(db: DatabaseSync, id: string, requests?: Requests, points?: GamePoints, written?: () => void) {
  openSchema(db);
  const log = new GameLog(db);
  const clock = createPlayClock(Number(db.prepare('SELECT max(played) AS n FROM steps').get()!.n ?? 0));
  return {
    id, db, maps: new MapTiles(db), points, log, clock,
    /** 0, or a random number in a database put together from a copy: its counters may have gone back. */
    epoch: Number(db.prepare('PRAGMA application_id').get()!.application_id),
    save: journal(db, log, requests, clock, () => {
      written?.();
      points?.changed();
    }),
    read: db.prepare('SELECT data FROM images WHERE hash=?'),
    insert: db.prepare('INSERT OR IGNORE INTO images VALUES (?, ?)'),
  };
}
export type Game = ReturnType<typeof prepare>;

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

/** What a saved state may still lack: the same for the last one, for a save the GM returns to and for a repaired file. */
export function settled(campaign: Campaign, maps: MapTiles): Campaign {
  for (const id of Object.keys(campaign.sheets ?? {})) restoreCompanions(campaign, id, currentScene(campaign));
  // Recompute cached comparison hints after a rules update, just as for ZIP imports.
  for (const binding of Object.values(campaign.sheets ?? {})) {
    restoreBlade(binding);
    if (binding.build !== undefined) binding.build = buildTag(binding.profile);
  }
  for (const scene of campaign.scenes) {
    // Прежний стол открывал по умолчанию и вражеский призыв. Явный
    // выбор мастера уже имеет номер правки и остаётся как есть.
    for (const t of scene.tokens) {
      if (t.master && !t.revealRevision && t.reveal?.ac && t.reveal.health === 'exact' && sideOf(t) !== 'party')
        t.reveal = summonReveal(sideOf(t));
    }
    // Earlier saves kept all UVTT metadata in map_sources. An explicitly
    // empty wall list is already edited and must not be repopulated.
    if (!scene.terrain && scene.asset) scene.terrain = sourceTerrain(scene, maps);
    if (scene.lightingRevision == null && !scene.lighting && scene.asset && scene.grid) {
      scene.lighting = initialLighting(maps.info(scene.asset)?.uvtt, scene.grid);
    }
    // Earlier the number of a wave was its place in the list.
    numberWaves(scene.waves ?? [], scene.waveTop);
    // Earlier versions kept the hidden out of the queue. They join it at the end.
    syncRoster(campaign, scene);
    renewHeroes(campaign, scene);
    if (scene.engine) battleState.parse(scene.engine);
  }
  return campaign;
}

function readGame(game: Game) {
  const last = game.db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
  const damaged = (cause?: unknown) => new SaveError(troubleWith('damaged', game.id, game.points?.file ?? ':memory:'), { cause });
  if (!last && game.id !== home) throw damaged();
  let saved: Campaign | undefined;
  try { saved = last ? JSON.parse(String(last.snapshot)) as Campaign : undefined; } catch (error) { throw damaged(error); }
  const campaign = settled(loadCampaign(saved), game.maps);
  if (!saved) game.save.run('start', campaign);
  return campaign;
}

// The original file is still the first playable campaign and holds the small local
// catalogue. Only server-generated IDs may form filenames. No paths come from ZIPs.
export function openGames(app: FastifyInstance, file: string, keys: Keys, watch?: Watch) {
  const key = keys.gm;
  const opened = new Map<string, DatabaseSync>();
  const copies = new Map<string, GamePoints>();
  const runs = new Map<string, ReturnType<typeof createRunning>>();
  const requests = new Requests();
  const { settings, settle } = openSettings(file);
  /** What the files of the saves see of the table. register makes it. */
  let desk: Desk | undefined;
  /** The working database has refused the last action. */
  let unwritten = false;
  /** How many times in a row the disk has not answered. */
  let refused = 0;
  /** The watchman has been told that the file is broken, and is about to take the table away. */
  let broke = false;
  const fileOf = (id: string) => id === home || file === ':memory:' ? file : file + '.' + id + '.sqlite';
  function track(name: string, id: string) {
    if (name === ':memory:') return;
    const known = copies.get(id);
    if (known) return known;
    const points = new GamePoints(name, id);
    let at: number | undefined;
    points.limits = settings;
    points.changedList = () => {
      // A start that has been refused never gets a table, while the copies of the first file still end.
      if (!desk) return;
      if (points.at !== at) {
        at = points.at;
        passOn();
      }
      if (points.damaged) spoilt(id, { errcode: 11 });
      if (active.id !== id) return;
      changes++;
      void measure();
      show();
    };
    copies.set(id, points);
    return points;
  }
  /** What runs in this campaign now, and what has brought the table down before. */
  function runningOf(id: string) {
    let running = runs.get(id);
    if (!running) runs.set(id, running = createRunning(file === ':memory:' ? undefined : fileOf(id) + '.running', Date.now,
      error => app.log.error(error)));
    return running;
  }
  function open(id: string, create = false) {
    if (id !== home && !z.uuid().safeParse(id).success) throw Error('Неверный номер кампании.');
    const name = fileOf(id);
    if (name !== ':memory:' && id !== home && existsSync(name) !== !create) {
      throw create ? Error('Файл новой кампании уже есть.') : new SaveError(troubleWith('missing', id, name));
    }
    const known = opened.get(id);
    const db = known ?? new DatabaseSync(name, patience);
    let game: Game;
    try { game = prepare(db, id, requests, track(name, id), () => { unwritten = false; refused = 0; }); }
    catch (error) {
      // A refused file stays free for the program that can open it.
      if (!known) db.close();
      throw error;
    }
    opened.set(id, db);
    game.points?.resume(db, watch?.updated);
    return game;
  }
  /** The start has been refused, and nobody will close this table. In Windows a file it still holds can be neither replaced
   * by its copy nor deleted. A copy that is being made reads through a line of its own. */
  function letGo() {
    for (const db of opened.values()) if (db.isOpen) db.close();
    for (const points of copies.values()) void points.close();
  }
  /** A campaign of this start. Whoever has started the table learns which file is broken.
   * opening: false when the table already works, and its other files stay open. */
  function first<T>(id: string, run: () => T, opening = true): T {
    try { return run(); }
    catch (error) {
      if (opening) letGo();
      const trouble = troubleOf(error, id, fileOf(id), opening);
      throw trouble ? new SaveError(trouble, { cause: error }) : error;
    }
  }
  const base = first(home, () => open(home));
  const index = base.db;
  // The private template and relief libraries live in the catalogue DB
  // even while a different campaign is open. They have no scene journal.
  app.addHook('onResponse', async (req, reply) => {
    if (['POST', 'PUT', 'DELETE'].includes(req.method) && reply.statusCode >= 200 && reply.statusCode < 300
        && req.routeOptions.url?.startsWith('/api/table/library')) changedLibrary();
  });
  // The first file may open and still be broken where the list and the library lie.
  const shelf = first(home, () => {
    openMain(index);
    registerLibrary(app, index, key, firstRefused, id => renew().filter(one => one.mob === id));
    index.exec("INSERT OR IGNORE INTO games VALUES ('home', 'Первая кампания', 1)");
    return mobShelf(index);
  });
  /** The figures of the open campaign follow the library. register brings the real one. */
  let renew: () => StuckMob[] = () => [];
  function list() {
    return index.prepare('SELECT id, name FROM games ORDER BY rowid').all() as { id: string; name: string }[];
  }
  let library = first(home, list);
  const selected = first(home, () => String(index.prepare('SELECT id FROM games WHERE active=1').get()?.id));
  let active = selected === home ? base : first(selected, () => open(selected));
  const initial = first(selected, () => readGame(active));
  first(selected, settle);
  /** What the table shows now. register brings the real one. */
  let state = () => initial;
  /** The game in memory gives its place to another one, see trial.ts. register brings it. */
  let instead: (campaign: Campaign, images: readonly (readonly [hash: string, data: string])[]) => void = () => { throw Error('Стол ещё не открыт.'); };
  // Made of what a form of the GM changes, so the one left open is still good after a restart.
  const stamp = ({ name, rules }: Campaign) => crc32(JSON.stringify([library, active.id, name, rules]));
  let version = stamp(initial);
  /** A return to a save goes on: the table takes no commands and writes nothing by itself. */
  let returning = false;
  let closing = false;
  /** Everything that has kept still goes on. */
  let wake = () => {};
  /** Grows with every change of the list of saves. */
  let changes = 0;
  /** Room on the disk of the game. */
  let free: number | null = null;
  const disk = diskOf(file);
  let shownAt = -Infinity, showing: NodeJS.Timeout | undefined;
  /** Copies are made aside from the commands, so nobody else shows what has become of them. */
  function show() {
    if (closing) return;
    showing ??= setTimeout(() => {
      showing = undefined;
      shownAt = performance.now();
      if (!closing) try { wake(); } catch (error) { app.log.error(error); }
    }, Math.max(0, shownAt + showEvery - performance.now())).unref();
  }
  function savedView(): View['saved'] {
    const { points } = active;
    if (!points || !desk) return;
    return {
      n: changes, at: lastCopy(points), ...points.busy && { busy: true }, ...returning && { returning: true },
      ...savedWords({ points, unwritten, free, disk, second: secondState(desk).second }),
      ...offerSecond(desk) && { offer: true }, ...isFresh(desk) && { fresh: true },
    };
  }
  async function measure() {
    const { bad } = savedView() ?? {};
    free = await freeOn(file);
    if (savedView()?.bad !== bad) show();
  }
  const measuring = file === ':memory:' ? undefined : setInterval(measure, minute).unref();
  /** The second folder and the library: one work at a time, and the game never waits for it. */
  let behind = Promise.resolve(), passing = false;
  function aside(run: (desk: Desk) => Promise<void>) {
    const now = desk;
    if (now && file !== ':memory:') behind = behind.then(() => run(now)).catch(error => app.log.error(error));
  }
  function passOn() {
    if (passing) return;
    passing = true;
    aside(desk => {
      passing = false;
      return passSecond(desk);
    });
  }
  function changedLibrary() { if (desk) libraryChanged(desk); }
  /** What the watchman knows. After a fall that is still the number of the table that has fallen. */
  let told = watch?.restarted ? undefined : 0;
  // Lines close before the databases do. That is not the players leaving.
  app.addHook('preClose', async () => { closing = true; });
  /** How many heroes are there, for the clock of the game in the open campaign. */
  let playing = 0;
  /** The game in this campaign stops: nobody is left, or the GM goes to another one. A full disk must not stop either. */
  function stop(game: Game, kind: 'left' | 'switched') {
    try {
      if (playing) game.save.tail();
      game.save.mark(kind);
    } catch (error) { app.log.error(error); }
    game.clock.set(false);
    playing = 0;
  }
  async function alone<T>(run: () => Promise<T>): Promise<T> {
    if (returning) throw Error(wait);
    returning = true;
    try { return await run(); }
    finally {
      returning = false;
      if (!closing) wake();
    }
  }
  const long = (bytes: number) => watch?.long(bytes) ?? (() => {});
  /** Heavy work with this database. Whoever watches the table has to hear of it before it begins, and until then
   * others are served: look again whether the request still holds. */
  async function heavy<T>(id: string, run: () => T): Promise<T> {
    const done = long(file === ':memory:' ? 0 : statSync(fileOf(id), { throwIfNoEntry: false })?.size ?? 0);
    try {
      await breathe();
      return run();
    } finally { done(); }
  }
  const stale = (reply: FastifyReply) => reply.code(409).send({ message: 'Список кампаний изменился. Откройте его ещё раз.' });
  const master = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    if (req.headers.authorization !== 'Bearer ' + key) return reply.code(403).send();
  };
  const guard = async (req: FastifyRequest, reply: FastifyReply) => {
    await master(req, reply);
    if (reply.sent) return;
    if (req.headers['if-match'] !== String(version)) return stale(reply);
  };
  /** Whether the request still speaks of what is open now. Asked again after everything that takes time. */
  const current = (req: FastifyRequest) => !returning && req.headers['if-match'] === String(version);
  const refuse = (reply: FastifyReply) => returning ? reply.code(409).send({ message: wait }) : stale(reply);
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
  /** The file closes when the last copy of it is ready, unless the GM has come back meanwhile. */
  function release({ id, db, points }: Game) {
    if (id === home || !points) return;
    void points.done().then(() => {
      if (active.id === id || opened.get(id) !== db) return;
      opened.delete(id);
      if (db.isOpen) db.close();
    });
  }
  /** The file in use is broken, and nothing more can be written into it. false: the error is not about the file. */
  function spoilt(id: string, error: unknown) {
    // The list of campaigns lies in the first file, whichever of them is open.
    if (closing || broke || id !== home && id !== active.id) return false;
    const found = troubleOf(error, id, fileOf(id));
    if (!found) return false;
    const trouble = named(found, library.find(row => row.id === id)?.name);
    broke = true;
    app.log.error(trouble.message);
    watch?.broken(trouble);
    return true;
  }
  /** The list of campaigns and the library lie in the first file. Broken, it is lost for the table whichever campaign is open,
   * and the open one is not to blame. */
  function firstRefused(error: unknown) {
    const trouble = troubleOf(error, home, file);
    if (!trouble) return error;
    spoilt(home, error);
    return new SaveError(trouble, { cause: error });
  }
  function inFirst<T>(run: () => T): T {
    try { return run(); } catch (error) { throw firstRefused(error); }
  }
  /** Campaigns whose files must stay closed now. */
  const mending = new Set<string>();
  async function mend<T>(id: string, run: () => Promise<T>): Promise<T> {
    if (id === home || id === active.id) throw Error('Кампания открыта.');
    if (mending.has(id)) throw Error(repairing);
    mending.add(id);
    try {
      const db = opened.get(id), points = copies.get(id);
      opened.delete(id);
      // Without the database the queue of copies has nothing to add, and only ends the one it is making.
      if (db?.isOpen) db.close();
      await points?.close();
      copies.delete(id);
      runs.get(id)?.close();
      runs.delete(id);
      return await run();
    } finally {
      strangers.delete(id);
      mending.delete(id);
    }
  }
  // Who holds a seat in the campaigns that are not open. Nothing there changes until one of them is opened.
  const strangers = new Map<string, Set<string>>();
  function ownersOf(id: string) {
    const known = strangers.get(id);
    if (known) return known;
    let owners: string[] = [];
    try {
      const own = opened.get(id), db = own ?? new DatabaseSync(fileOf(id), { ...patience, readOnly: true });
      try {
        const last = db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
        if (last) owners = Object.keys((JSON.parse(String(last.snapshot)) as Partial<Campaign>).owners ?? {});
      } finally { if (!own) db.close(); }
    } catch (error) {
      console.error('Не удалось прочитать места игроков кампании ' + id + '.', error);
    }
    const found = new Set(owners);
    strangers.set(id, found);
    return found;
  }
  /** Is this the key of a seat in another campaign? One this program has not opened yet holds the key itself. */
  function elsewhere(seat: string) {
    const print = printOf(seat);
    return library.some(({ id }) => {
      if (id === active.id) return false;
      const owners = ownersOf(id);
      return owners.has(seat) || owners.has(print);
    });
  }
  const api = '/api/table/campaigns';
  app.get('/api/table/log', { onRequest: master }, async (req, reply) => {
    const before = z.coerce.number().int().positive().optional().safeParse((req.query as { before?: string }).before);
    return before.success ? active.log.page(before.data) : reply.code(400).send({ message: 'Проверьте запрос к журналу.' });
  });
  registerSaves(app, master, () => desk);
  function register(now: () => Campaign, change: Change, act: Act, follow: () => StuckMob[] = () => []) {
    state = now;
    // A return to a save shows another game in a moment, and that one follows by itself.
    renew = () => returning || closing ? [] : follow();
    wake = () => change(active, state(), false);
    function refresh(campaign: Campaign, switched = false) {
      const former = JSON.stringify(library);
      library = list();
      version = stamp(campaign);
      if (JSON.stringify(library) !== former) changedLibrary();
      change(active, campaign, switched);
    }
    function select(game: Game, campaign: Campaign) {
      // The curtain stays as the GM has left it. Each campaign has its own TV key,
      // so a display still open on the old one never sees the new scene.
      game.save.run('select', campaign);
      inFirst(() => index.prepare('UPDATE games SET active=(id=?)').run(game.id));
      const old = active;
      active = game;
      stop(old, 'switched');
      strangers.delete(old.id);
      strangers.delete(game.id);
      refresh(campaign, true);
      release(old);
    }
    instead = (campaign, images) => {
      if (file !== ':memory:') throw Error('Так заменяется только пробный стол.');
      const former = active, game = open(randomUUID(), true);
      for (const [hash, data] of images) game.insert.run(hash, data);
      game.save.run('start', campaign);
      index.prepare('DELETE FROM games WHERE id<>?').run(home);
      add(game.id, campaign.name ?? title);
      select(game, campaign);
      if (former.id === home) return;
      opened.delete(former.id);
      runs.delete(former.id);
      former.db.close();
    };
    /** Only within heavy: the whole file is read, and nothing broken comes to the table. alone: pictures and maps may be missing. */
    function openListed(id: string, alone = false) {
      if (mending.has(id)) throw Error(repairing);
      if (file !== ':memory:') inspect(fileOf(id), id, { alone, whole: true });
      const game = open(id);
      select(game, readGame(game));
    }
    /** Why a campaign of the list does not open, and the copy it can go on from. Nothing if there is none and only pictures are missing. */
    async function refusal(id: string, error: unknown) {
      const trouble = troubleOf(error, id, fileOf(id));
      if (!trouble) return { message: mending.has(id) ? repairing : unopened };
      // The list itself is broken, or the campaign that is on the screen already.
      if (trouble.game === home || trouble.game === active.id) {
        spoilt(trouble.game, error);
        return { message: trouble.message };
      }
      if (trouble.kind === 'newer' || trouble.kind === 'older') return { message: trouble.message };
      const { copies: [copy], failed, newer } = await mend(id, () => findCopies(file, id));
      if (copy) return { message: [trouble.message, trouble.maybeWhole && 'Файл может быть цел: сначала попробуйте открыть кампанию ещё раз.', newer,
        `Есть копия от ${momentWord(copy.at)}.`].filter(Boolean).join(' '),
        repair: { of: id, name: library.find(row => row.id === id)?.name ?? trouble.name ?? title, id: copy.id, at: copy.at, maybeWhole: trouble.maybeWhole } };
      if (!(error instanceof SaveError && error.lost)) return { message: trouble.message + (failed ? ' Не удалось прочитать копии. ' + failed : ' Копий этой кампании нет.') };
    }
    desk = {
      game: () => active, home: () => base, state: now, alone, mend, change, act, settings, list, file,
      get returning() { return returning; },
      add(id, name) {
        add(id, name);
        refresh(state());
      },
      select: id => heavy(id, () => {
        if (returning) throw Error(wait);
        if (id === active.id || !library.some(row => row.id === id)) throw Error('Этой кампании в списке нет.');
        first(id, () => openListed(id), false);
      }),
      broken: firstRefused,
    };
    if (file !== ':memory:') clearStages(file);
    aside(adoptOld);
    passOn();
    aside(copyLibrary);
    void measure();
    app.post(api, { onRequest: guard }, async (req, reply) => {
      const result = edit.safeParse(req.body);
      if (!result.success) return reply.code(400).send({ message: 'Проверьте название и правила.' });
      if (!current(req)) return refuse(reply);
      const cmd = result.data;
      try {
        if (cmd.kind === 'select') {
          if (cmd.id === active.id || !library.some(row => row.id === cmd.id)) return stale(reply);
          const attempt = (alone?: boolean) => heavy(cmd.id, () => {
            if (!current(req)) return false;
            openListed(cmd.id, alone);
            return true;
          });
          let opened: boolean;
          try { opened = await attempt(); }
          catch (error) {
            app.log.error(error);
            const why = await refusal(cmd.id, error);
            if (why) return reply.code(409).send(why);
            opened = await attempt(true);
          }
          if (!opened) return refuse(reply);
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
            Object.assign(campaign, { name: cmd.name, rules: cmd.rules, qr: false, curtain: true });
            const game = open(randomUUID(), true);
            game.save.run('start', campaign);
            add(game.id, cmd.name);
            select(game, campaign);
          } else {
            const campaign = { ...state(), name: cmd.name, rules: cmd.rules };
            active.save.run('settings', campaign);
            index.prepare('UPDATE games SET name=? WHERE id=?').run(cmd.name, active.id);
            refresh(campaign);
          }
        }
        return reply.code(204).send();
      } catch {
        return reply.code(409).send({ message: unopened });
      }
    });
    app.post(api + '/export', { onRequest: guard }, async (req, reply) => {
      if (!current(req)) return refuse(reply);
      try {
        const archive = await heavy(active.id, () => current(req) && exportCampaign(active.db, { ...state(), name: state().name ?? title }));
        if (!archive) return refuse(reply);
        return reply.type('application/zip').send(archive);
      } catch {
        return reply.code(400).send({ message: 'Не удалось собрать архив. Проверьте файлы карт и общий размер партии.' });
      }
    });
    if (!app.hasContentTypeParser('application/zip')) app.addContentTypeParser('application/zip', { parseAs: 'buffer', bodyLimit: archiveLimit },
      (_req, data, done) => done(null, data));
    app.post(api + '/import', { onRequest: guard, bodyLimit: archiveLimit }, async (req, reply) => {
      if (!Buffer.isBuffer(req.body)) return reply.code(415).send();
      if (!current(req)) return refuse(reply);
      // Validate in an isolated database. An invalid archive never replaces a live game.
      const temporary = prepare(new DatabaseSync(':memory:'), randomUUID());
      try {
        const campaign = await importCampaign(req.body, temporary.db);
        if (!current(req)) return refuse(reply);
        const name = nextName(campaign.name || title, library);
        temporary.save.run('start', { ...campaign, name });
        const registerCopy = () => add(temporary.id, name);
        if (file === ':memory:') {
          registerCopy();
          opened.set(temporary.id, temporary.db);
        } else {
          if (!await publishImport(file, temporary, () => current(req), registerCopy)) return refuse(reply);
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
    if (playing) try { active.save.tail(); } catch (error) { app.log.error(error); }
    clearInterval(measuring);
    clearTimeout(showing);
    for (const points of copies.values()) await points.close();
    passOn();
    aside(copyLibrary);
    const done = new AbortController();
    await Promise.race([behind, sleep(lastWait, undefined, { signal: done.signal })]);
    done.abort();
    for (const db of opened.values()) db.close();
    for (const running of runs.values()) running.close();
  });
  /** «Мира · Заклинание»: what the GM reads when it is skipped. A guest has no name yet. */
  function wordsFor(actor: string | undefined, cause: Cause) {
    const who = actor === 'gm' ? 'Мастер' : currentScene(state()).tokens.find(t => t.id === actor)?.name;
    return [who, titleOf(cause)].filter(Boolean).join(' · ');
  }
  function start(key: string, what: string) {
    const verdict = runningOf(active.id).begin(key, what);
    if (verdict) watch?.skipped?.();
    return verdict;
  }
  /** The GM hears of a fall for a minute, and of what is skipped because of it for ten. */
  function restarted(): View['restarted'] {
    const { skipped } = runningOf(active.id), now = Date.now();
    if (skipped && now - skipped.at < 10 * minute) return { at: skipped.at, skipped: skipped.what };
    if (watch?.restarted && now - watch.restarted < minute) return { at: watch.restarted };
  }
  return {
    active, initial, register, shelf, instead: (...now: Parameters<typeof instead>) => instead(...now), elsewhere, reliefLibrary: new ReliefLibrary(index, changedLibrary, inFirst),
    replay: (actor: string, id: unknown, command: object) => requests.replay(active.db, actor, id, command),
    /** The table begins a command. 'skipped': it has brought the program down twice, and must not run again. */
    begin(actor: string, id: unknown, cmd: Command) {
      const words = [actor, typeof id === 'string' ? id.toLowerCase() : JSON.stringify(cmd)].join(':');
      return start(printOf(words), wordsFor(actor, cmd.type));
    },
    endRequest() {
      requests.current = undefined;
      runningOf(active.id).end();
    },
    failed(error: unknown) {
      app.log.error(error);
      // Not every error comes from the disk.
      if ((error as { code?: unknown } | null)?.code !== 'ERR_SQLITE_ERROR' || spoilt(active.id, error)) return;
      if (!closing && noAnswer(error) && ++refused === 2) watch?.fall?.();
      if (unwritten) return;
      unwritten = true;
      void measure();
      show();
    },
    online({ heroes, screens }: { heroes: number; screens: number }) {
      const n = heroes + screens;
      if (closing) return;
      if (n !== told) watch?.online(told = n);
      // Nothing is written during a return. What has happened meanwhile is counted when it ends.
      if (returning) return;
      if (playing && !heroes) stop(active, 'left');
      active.clock.set(heroes > 0);
      playing = heroes;
    },
    alone, long,
    get returning() { return returning; },
    get epoch() { return active.epoch; },
    view: (campaign: Campaign) => ({
      campaign: { id: active.id, name: campaign.name ?? title, rules: campaign.rules ?? '', version, backups: !!active.points },
      campaigns: library,
      restarted: restarted(),
      saved: savedView(),
    }),
  };
}
