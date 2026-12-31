import { randomUUID } from 'node:crypto';
import { readdirSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { FoundCampaign } from '@vtt/shared/table/saves.ts';
import type { Desk, SaveAct } from './desk.ts';
import type { JobResult } from './point-store.ts';
import { localBackupPath } from './points.ts';
import { notLocal } from './save-second.ts';
import { dateWord, savedRow, wait } from './saves-api.ts';
import { isFolder, watched } from './second-disk.ts';

/* A second campaign out of a save. The open one is not touched: the new file is put together beside it, gets its name
 * when it is whole, and only then stands in the list. */

const longest = 80;
const noFolder = 'Такой папки нет, или диск не отвечает. Проверьте путь.';
const moved = 'Копии в этой папке изменились. Найдите их ещё раз.';
const gone = 'Этого сохранения уже нет';
const oneAction = 'Отдельной кампанией открывается только сохранение. Нажмите «Сохранить» и откройте его.';
const relisted = 'Список кампаний изменился, поэтому отдельная не открыта. Повторите.';
const unlisted = 'Кампания не попала в список. Проверьте место на диске и повторите.';
const unopened = 'Отдельная кампания уже в списке, но не открылась. Откройте её в списке кампаний.';
const beside = 'Открыта отдельная кампания, прежняя осталась в списке. ТВ ждёт прежнюю: чтобы показать эту, нажмите «Показ», затем «Открыть ТВ»';
const noLibrary = 'Свои мобы и рельеф из этой папки не добавились';
type Refusal = { message: string };

const cut = (name: string, room: number) => name.slice(0, room).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
const has = (games: readonly { name: string }[], name: string) => games.some(game => game.name.toLowerCase() === name.toLowerCase());
/** «Склеп (копия)», then «Склеп (копия 2)». */
export function nextName(name: string, games: readonly { name: string }[]): string {
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? ' (копия)' : ' (копия ' + n + ')', candidate = cut(name, longest - suffix.length) + suffix;
    if (!has(games, candidate)) return candidate;
  }
}
const freeName = (name: string, games: readonly { name: string }[]) => has(games, name) ? nextName(name, games) : name;
/** «Склеп · 24 декабря, 21:43». A campaign that has come out of a save itself does not get a second moment after the first. */
function nameAt(name: string, at: number) {
  const suffix = ' · ' + dateWord(at);
  return cut(name.replace(/ · \d{1,2} \p{L}+, \d\d:\d\d(?: \(копия(?: \d+)?\))?$/u, ''), longest - suffix.length) + suffix;
}

/** What the GM has to know about the campaign on the table. */
function noteOf({ built }: JobResult, own: boolean, borrowed?: JobResult) {
  const { at, passed, maps, pictures } = built!, one = maps.length === 1;
  return [
    own && beside,
    passed?.includes('last') && `Последняя копия повреждена, открыта предыдущая: ${dateWord(at)}`,
    passed?.includes('some') && `Одна из копий в папке повреждена, открыта последняя целая: ${dateWord(at)}`,
    passed?.includes('newer') && 'В папке есть копии более новой версии программы. Чтобы открыть их, запустите новую версию',
    maps.length > 0 && `${one ? 'Карты' : 'Карт'} не было в копии: ${maps.join(', ')}. Загрузите ${one ? 'её' : 'их'} заново, сетка и стены на месте`,
    pictures.length > 0 && `Картинок не было в копии: ${pictures.join(', ')}`,
    borrowed?.warning && noLibrary,
  ].filter(Boolean).join('. ') || undefined;
}

type Source = { name: string; /** A copy of this very table: its phones come along, its TV does not. */ own: boolean; build(target: string, name: string): Promise<JobResult>; borrow?(): Promise<JobResult> };

async function ownSave(desk: Desk, id: string): Promise<Source | Refusal> {
  if (id.startsWith('s:')) return { message: oneAction };
  const { id: game, points } = desk.game();
  await points!.ready;
  const row = savedRow(desk, id);
  if (!row) return { message: gone };
  return {
    own: true, name: nameAt(desk.list().find(one => one.id === game)!.name, row.at),
    build: (target, name) => points!.run({ kind: 'build', id, target, name, keep: 'keys', curtain: true }),
  };
}

/** The campaigns in a folder the GM has named. Nothing is written there. */
async function look(path: string): Promise<{ folder: string; found: FoundCampaign[]; unread?: string } | Refusal> {
  if (!localBackupPath(path)) return { message: notLocal };
  const folder = resolve(path);
  if (!await isFolder(folder)) return { message: noFolder };
  const { found, note, warning } = await watched({ kind: 'find', folder, game: '' }, folder);
  return found ? { folder, found, ...note && { unread: note } } : { message: warning! };
}

async function foundSave(desk: Desk, id: string, path: string): Promise<Source | Refusal> {
  const seen = await look(path);
  if ('message' in seen) return seen;
  const { folder } = seen, campaign = seen.found.find(one => one.id === id && one.path === folder);
  if (!campaign) return { message: moved };
  const { game, name } = campaign, table = dirname(folder);
  // The library of this very table is here already, and what the GM has deleted from it must not come back.
  const ours = basename(table) === desk.settings.table || table === join(dirname(resolve(desk.file)), 'autosaves');
  return {
    own: ours, name: cut(name, longest),
    build: (target, name) => watched({ kind: 'build', folder, game, id, target, name, keep: ours ? 'keys' : 'none', curtain: true, earlier: true }, folder),
    ...!ours && { borrow: () => watched({ kind: 'borrow', folder, game, id, file: desk.file }, folder) },
  };
}

/** A save opened as a campaign of its own. */
export const saveApart: SaveAct<'apart'> = async (desk, { game, id, path }) => {
  const source = path === undefined ? await ownSave(desk, id) : await foundSave(desk, id, path);
  if ('message' in source) return source;
  const listed = desk.list(), number = randomUUID(), target = desk.file + '.' + number + '.sqlite', name = freeName(source.name, listed);
  const result = await source.build(target, name);
  if (!result.built) return { message: result.warning! };
  // Before the list: killed between the two, the program has only some creatures more.
  const borrowed = await source.borrow?.();
  const drop = () => rm(target, { force: true }).catch(error => { console.error(error); });
  // It has taken a while. The GM may have closed the program or gone on to something else.
  const { db } = desk.home();
  if (!db.isOpen || desk.returning || desk.game().id !== game || JSON.stringify(desk.list()) !== JSON.stringify(listed)) {
    await drop();
    return { message: desk.returning ? wait : relisted };
  }
  try { desk.add(number, name); }
  catch (error) {
    console.error(error);
    desk.broken(error);
    // In the list already: only what comes after it has failed.
    let known = true;
    try { known = desk.list().some(one => one.id === number); } catch { /* Then the file is found again by the repair. */ }
    if (!known) await drop();
    return { message: known ? unopened : unlisted };
  }
  try { await desk.select(number); }
  catch (error) {
    if (desk.game().id !== number) {
      console.error(error);
      return { message: unopened };
    }
  }
  const note = noteOf(result, source.own, borrowed);
  return { opened: number, ...note && { note } };
};

/** The campaigns in a folder with copies. */
export const saveFind: SaveAct<'find'> = async (_desk, { path }) => {
  const seen = await look(path);
  if ('message' in seen) return seen;
  const { found, unread } = seen;
  return { found, ...unread && { unread } };
};

/** Left by a program killed in the middle of the work. Only while nothing of the kind is being made. */
export function clearStages(file: string): void {
  const folder = dirname(file), prefix = basename(file) + '.', stage = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.sqlite\.partial(?:-(?:wal|shm|journal))?$/;
  try {
    for (const name of readdirSync(folder)) if (name.startsWith(prefix) && stage.test(name.slice(prefix.length))) rmSync(join(folder, name), { force: true });
  } catch (error) { console.error(error); }
}

const begun = new WeakSet<Desk>();
/** A new program with nothing in it yet. Asked each time the table is shown, so it reads only what is in memory, and nothing at all
 * once the GM has done something. */
export function isFresh(desk: Desk): boolean {
  if (begun.has(desk)) return false;
  const { db, points } = desk.game();
  if (!db.isOpen) return false;
  const rows = db.prepare('SELECT action FROM journal ORDER BY id LIMIT 2').all();
  if (rows.length === 1 && rows[0]!.action === 'start' && desk.list().length === 1 && !points?.list().some(row => row.kind === 'own')) return true;
  begun.add(desk);
  return false;
}
