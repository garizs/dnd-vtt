import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, statfs, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, win32 } from 'node:path';
import type { SaveAnswer, SavesInfo } from '@vtt/shared/table/saves.ts';
import type { Desk, SaveAct } from './desk.ts';
import { copyLibrary } from './library-copies.ts';
import { backgroundPoint, type Job, type JobResult, type Stored } from './point-store.ts';
import { localBackupPath, type JobWithoutPlace } from './points.ts';
import { momentWord } from './saves-api.ts';
import { ask, awayNote, baseIn, fetchCopies, isFolder, placeOf, takePrefix, watched } from './second-disk.ts';

/* The folder on another disk that keeps the same copies. What goes there is decided by toSecond in save-rules.ts, the files are carried
 * over by the job `mirror`. The game and the first folder never wait for it. */

const minute = 60_000, leastFree = 1024 ** 3;
export const notLocal = 'Укажите полный путь к папке на этом компьютере';
const notWritten = 'В эту папку нельзя записать';

type Second = NonNullable<SavesInfo['second']>;
type State = {
  now: Second['state'];
  /** Present, but not everything is there. */
  note?: string;
  /** By campaign: the saves that are spoilt in the first folder, as the GM is told of them. */
  spoilt: Map<string, string[]>;
  /** What lies there, by campaign, as it was seen last. */
  rows: Map<string, readonly Stored[]>;
  /** What the first folder held when the second one had got everything. */
  done: Map<string, string>;
  disks: SavesInfo['disks'];
  task?: Promise<void>; again?: boolean;
  /** Another folder has been chosen in the middle of a pass. */
  stop: AbortController;
  told: string;
};
const states = new WeakMap<Desk, State>();
const fresh = () => ({ now: 'late' as const, note: undefined, rows: new Map(), spoilt: new Map(), done: new Map(), stop: new AbortController() });
function of(desk: Desk) {
  let state = states.get(desk);
  if (!state) {
    states.set(desk, state = { ...fresh(), disks: [], told: '' });
    state.told = wordsOf(desk);
  }
  return state;
}

const wordsOf = (desk: Desk) => {
  const { second, disks } = secondState(desk);
  return JSON.stringify([second, disks.map(d => d.path), secondRows(desk).map(r => r.id)]);
};
/** The GM is shown it like any change of the list. */
function tell(desk: Desk) {
  const state = of(desk), words = wordsOf(desk);
  if (words === state.told) return;
  state.told = words;
  desk.game().points?.changedList?.();
}

const foldersOf = (desk: Desk) => join(dirname(desk.file), 'autosaves');
/** All copies of the open campaign that lie there. */
const listOf = (desk: Desk) => {
  const gone = new Set(desk.settings.gone);
  return desk.settings.second ? (of(desk).rows.get(desk.game().id) ?? []).filter(row => !gone.has(row.id)) : [];
};
/** Those the first folder has not got. */
export function secondRows(desk: Desk): Stored[] {
  const here = new Set(desk.game().points?.list().map(row => row.id));
  return listOf(desk).filter(row => !here.has(row.id));
}
export function secondState(desk: Desk): Pick<SavesInfo, 'second' | 'disks'> {
  const { now, note, disks } = of(desk), { second } = desk.settings, times = listOf(desk).map(row => row.at);
  return {
    ...second && { second: { path: second, state: now, ...times.length && { at: Math.max(...times) }, ...now === 'lost' ? { note: awayNote } : note && { note } } },
    // A lost folder may be chosen anew on the same disk: another stick gets the same letter.
    disks: disks.filter(({ path }) => path !== second || now === 'lost'),
  };
}
/** Whether the GM is to be asked about it. Asked each time the table is shown, so it answers from memory. */
export const offerSecond = (desk: Desk): boolean => desk.settings.second === undefined && of(desk).disks.length > 0;

/** null: the GM does not want one. What lies in the former folder stays there. */
export const saveSecond: SaveAct<'second'> = async (desk, { path }) => {
  const { settings } = desk, state = of(desk);
  if (path !== null) {
    if (!localBackupPath(path)) return { message: notLocal };
    path = resolve(path);
    if (!await writable(baseIn(path))) return { message: notWritten };
  }
  const former = settings.second;
  settings.second = path;
  const failure = settings.save();
  if (failure) {
    settings.second = former;
    return { message: failure };
  }
  state.stop.abort();
  Object.assign(state, fresh());
  tell(desk);
  void passSecond(desk);
  const done: SaveAnswer = {};
  return done;
};
async function writable(base: string) {
  const file = join(base, '.vtt-' + randomUUID() + '.partial'), text = randomUUID();
  try {
    return await ask(file, async () => {
      await mkdir(base, { recursive: true });
      try {
        await writeFile(file, text, { flag: 'wx', flush: true });
        return await readFile(file, 'utf8') === text;
      } finally { await rm(file, { force: true }); }
    });
  } catch { return false; }
}

/** Copies there whatever it lacks, for every campaign and the library. One pass at a time: whoever asks meanwhile gets the next one. */
export function passSecond(desk: Desk): Promise<void> {
  const state = of(desk);
  state.again = true;
  return state.task ??= (async () => {
    while (state.again) {
      state.again = false;
      try { await pass(desk, state); } catch (error) { console.error(error); }
    }
  })().finally(() => { state.task = undefined; });
}
async function pass(desk: Desk, state: State) {
  const { settings } = desk, { second } = settings, { stop } = state;
  if (!second) return;
  const base = baseIn(second);
  function lose() {
    if (state.now !== 'lost') {
      // The disk may have gone too, and the list is a minute old: it is offered again when it is seen again.
      state.disks = state.disks.filter(({ path }) => path !== second);
      void look(desk);
    }
    state.now = 'lost';
    state.note = undefined;
    // Meanwhile anybody could have changed what is there.
    state.done.clear();
    tell(desk);
  }
  if (!await isFolder(base)) {
    if (!stop.signal.aborted) lose();
    return;
  }
  await copyLibrary(desk);
  let failed: JobResult | undefined;
  const open = desk.game().id, games = desk.list().map(({ id }) => id).sort((a, b) => Number(b === open) - Number(a === open));
  for (const game of [...games, 'library']) {
    if (stop.signal.aborted || !desk.home().db.isOpen) return;
    const folder = join(foldersOf(desk), game), without = [...settings.gone];
    const names = await readdir(folder).catch((): string[] => []);
    const mark = JSON.stringify([names.filter(name => name.endsWith('.point')).sort(), without, settings.limit]);
    if (state.done.get(game) === mark) continue;
    if (state.now !== 'late') {
      state.now = 'late';
      tell(desk);
    }
    const result = await watched({ kind: 'mirror', folder, game, to: placeOf(settings, game)!, without, limit: settings.limit }, base, stop.signal);
    if (stop.signal.aborted) return;
    if (result.stored) state.rows.set(game, result.stored);
    // Kept while the folder is not looked into again: `done` does not forget what has not gone.
    state.spoilt.set(game, (result.spoilt ?? []).map(({ name, at }) => game === 'library' ? 'копия библиотеки'
      : name ? `«${name}»` : at !== undefined ? 'от ' + momentWord(at) : ''));
    if (!result.warning) { state.done.set(game, mark); continue; }
    failed ??= result;
    if (!await isFolder(base)) return lose();
  }
  if (stop.signal.aborted) return;
  const spoilt = [...games, 'library'].flatMap(game => state.spoilt.get(game) ?? []);
  state.now = failed || spoilt.length ? 'late' : 'ok';
  state.note = [failed && troubleWords(failed), spoilt.length && spoiltWords(spoilt)].filter(Boolean).join('. ') || undefined;
  tell(desk);
}

/** What the GM can do about it, by what the disk has answered. */
const advice: Readonly<Record<string, string>> = {
  'на диске нет места': 'Освободите там место', 'на диске мало места': 'Освободите там место', 'нет доступа к папке': 'Откройте доступ к ней',
  'диск не даёт писать': 'Снимите защиту от записи', 'на месте папки лежит файл': 'Уберите этот файл',
};
function troubleWords({ reason, unread }: JobResult) {
  if (unread) return `Во вторую папку скопировано не всё: сохранения на этом компьютере сейчас не читаются${reason ? ' (' + reason + ')' : ''}. Попробуем снова через минуту`;
  return `Во вторую папку скопировано не всё${reason ? ': ' + reason : ''}. ${reason && advice[reason] || 'Проверьте диск'} или выберите другую`;
}
function spoiltWords(names: string[]) {
  const [first] = names, known = names.find(Boolean);
  if (names.length > 1) return `На этом компьютере повреждено сохранений: ${names.length}${known ? ` (среди них ${known})` : ''}. Во вторую папку они не скопированы`;
  if (first === 'копия библиотеки') return 'Копия библиотеки повреждена на этом компьютере и во вторую папку не скопирована';
  return `${first ? 'Сохранение ' + first : 'Одно из сохранений'} повреждено на этом компьютере и во вторую папку не скопировано`;
}

/** Once after a launch: the folders each campaign had of its own in former builds. Then the second folder is looked after until the table closes. */
export async function adoptOld(desk: Desk): Promise<void> {
  try {
    const autosaves = foldersOf(desk);
    for (const name of await readdir(autosaves).catch((): string[] => [])) {
      if (name.startsWith(takePrefix)) await rm(join(autosaves, name), { recursive: true, force: true }).catch(() => { /* The next launch. */ });
    }
    for (const { id } of desk.list()) {
      if (!desk.home().db.isOpen) return;
      await adopt(desk, id).catch(error => { console.error(error); });
    }
  } finally {
    if (desk.home().db.isOpen) {
      void look(desk);
      const timer = setInterval(() => {
        if (!desk.home().db.isOpen) return clearInterval(timer);
        void look(desk);
        void passSecond(desk);
      }, minute).unref();
    }
  }
}
async function adopt(desk: Desk, id: string) {
  const { settings } = desk, setting = (id === 'home' ? desk.file : desk.file + '.' + id + '.sqlite') + '.points-dir';
  const source = await readFile(setting, 'utf8').catch(() => undefined);
  if (source === undefined || !localBackupPath(source) || basename(source) !== id) return;
  const base = dirname(dirname(source)), root = dirname(base);
  if (settings.second === undefined && base === baseIn(root) && /^[0-9a-f]{16}$/.test(basename(dirname(source)))) {
    settings.second = root;
    if (settings.save()) settings.second = undefined;
    else tell(desk);
  }
  const folder = join(foldersOf(desk), id);
  if (resolve(source) !== resolve(folder)) {
    await mkdir(dirname(folder), { recursive: true });
    const here = (await readdir(folder).catch((): string[] => [])).map(name => name.replace(/\.point$/, ''));
    const { from, warning } = await fetchCopies(source, folder, id, { all: true, without: [...settings.gone, ...here] });
    if (!from) return;
    const game = [desk.game(), desk.home()].find(game => game.id === id);
    const job: JobWithoutPlace = { kind: 'take', from };
    const taken = await (game?.points ? game.points.run(job) : backgroundPoint({ ...job, folder, game: id } as Job));
    // The disk is not there, or not all of it could be read: the next launch tries again.
    if (warning || taken.warning) return;
  }
  await unlink(setting);
}

const looking = new WeakSet<Desk>();
async function look(desk: Desk) {
  if (looking.has(desk)) return;
  looking.add(desk);
  try {
    of(desk).disks = await disksOf(process.platform, desk.file);
    tell(desk);
  } catch (error) { console.error(error); } finally { looking.delete(desk); }
}
/** Disks other than the one of `file`, with room for copies. */
export async function disksOf(platform: string = process.platform, file = process.execPath): Promise<{ path: string; free: number }[]> {
  const found: { path: string; free: number }[] = [];
  const folders = async (path: string) => (await ask('list ' + path, () => readdir(path)).catch((): string[] => [])).sort().map(name => join(path, name));
  async function offer(path: string) {
    const free = await ask('free ' + path, async () => {
      const { bavail, bsize } = await statfs(path);
      return bavail * bsize;
    }).catch(() => 0);
    if (free >= leastFree) found.push({ path, free });
  }
  if (platform === 'win32') {
    const own = win32.parse(win32.resolve(file)).root.toUpperCase();
    for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      const path = letter + ':\\';
      if (path !== own && await ask('list ' + path, () => readdir(path)).then(() => true, () => false)) await offer(path);
    }
  } else if (platform === 'linux') {
    const device = (path: string) => ask('device ' + path, async () => {
      const info = await stat(path);
      return info.isDirectory() ? info.dev : undefined;
    }).catch(() => undefined);
    // Parents first: a folder on a disk that is already there is not another disk.
    const seen = new Set([undefined, await device(dirname(resolve(file)))]);
    const media = await folders('/media'), users = await folders('/run/media');
    const inside = async (paths: string[]) => (await Promise.all(paths.map(folders))).flat();
    for (const path of [...media, ...await folders('/mnt'), ...await inside(media), ...await inside(users)]) {
      const dev = await device(path);
      if (seen.has(dev)) continue;
      seen.add(dev);
      await offer(path);
    }
  }
  return found;
}
