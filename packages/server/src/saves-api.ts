import { statfs } from 'node:fs/promises';
import { dirname, parse, resolve } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { View } from '@vtt/shared/table/protocol.ts';
import { dayOf, saveAction, type SaveAction, type SaveAnswer, type SaveRow, type SavesInfo } from '@vtt/shared/table/saves.ts';
import type { Game } from './campaigns.ts';
import { commands, entryOf, links, type Cause } from './commands.ts';
import type { Desk, SaveAct } from './desk.ts';
import { limitNote, mapsNote } from './point-store.ts';
import type { GamePoints } from './points.ts';
import { saveApart, saveFind } from './save-apart.ts';
import { saveHero } from './save-hero.ts';
import { saveRepair } from './save-repair.ts';
import { previewReturn, saveReturn } from './save-return.ts';
import { passSecond, saveSecond, secondRows, secondState } from './save-second.ts';
import { awayNote } from './second-disk.ts';

export const wait = 'Дождитесь конца возврата';
export const anotherGame = 'Открыта другая кампания. Откройте список ещё раз';
const inMemory = 'Откройте кампанию с сохранением на диск.';
const gigabyte = 1024 ** 3, shownSteps = 200;
type Refusal = { message: string };

/* ── What the GM reads ── */
const clock = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const date = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
/** «21:43», with the date when that was not today. */
export const momentWord = (at: number) => (dayOf(at) === dayOf(Date.now()) ? '' : date.format(at) + ', ') + clock.format(at);

/** «24 декабря, 21:43», also today. */
export const dateWord = (at: number) => date.format(at) + ', ' + clock.format(at);

/** When the last copy was ready, also one of a former launch. */
export const lastCopy = (points: GamePoints): number | undefined => points.at ?? points.list()[0]?.at;

/** Copies are not being written: what has happened, what is still there and what to do. */
function copyTrouble(points: GamePoints) {
  // The place and the access have nothing to do with it.
  if (points.damaged) return points.warning;
  const last = lastCopy(points);
  return `Копия не записалась${points.reason ? ': ' + points.reason : ''}.${last === undefined ? '' : ` Последняя — ${momentWord(last)}.`} Проверьте место и доступ к папке`;
}

/** Why the copy the GM waits for has not been made. warning: what GamePoints.mark has answered. */
export const whyNoCopy = (points: GamePoints, warning?: string): string =>
  (points.warning ? copyTrouble(points) : warning) ?? 'Не удалось сохранить. Проверьте место на диске';

/** One trouble at a time, the heaviest first. unwritten: the working database has refused the last action. */
export function savedWords({ points, unwritten, free, disk, second }: {
  points: GamePoints; unwritten: boolean; free: number | null; disk: string; second?: SavesInfo['second'];
}): Pick<NonNullable<View['saved']>, 'bad' | 'note'> {
  const bad = unwritten ? 'Последнее действие не записалось. Проверьте место на диске'
    : points.warning ? copyTrouble(points)
    : free !== null && free < gigabyte ? `Осталось ${Math.ceil(free / 1024 ** 2)} МБ. Освободите место на диске ${disk}`
    : second?.state === 'lost' ? awayNote : undefined;
  const maps = points.list()[0]?.missing;
  // What the last copy has said may be over: the GM has set another limit, or the maps are there.
  const over = points.note === mapsNote || points.note === limitNote && points.bytes <= points.limits.limit;
  const note = maps?.length ? `Карты не поместились в предел: ${maps.join(', ')}. Игра сохранена` : (over ? undefined : points.note) ?? (second?.state === 'lost' ? undefined : second?.note);
  return { ...bad && { bad }, ...note && { note } };
}

/** «C:», as the GM knows it. */
export function diskOf(file: string): string {
  const { root } = parse(resolve(file));
  return root.replace(/[\\/]+$/, '') || root;
}
export async function freeOn(file: string): Promise<number | null> {
  try {
    const { bavail, bsize } = await statfs(dirname(resolve(file)));
    return bavail * bsize;
  } catch { return null; }
}

/* ── The list ── */
/** Both folders, newest first, without what the server needs for itself: the parts and their prints. Wait for `ready` of the copies before. */
function rowsOf(desk: Desk): SaveRow[] {
  const here = desk.game().points!.list(), far = secondRows(desk), away = new Set(far.map(row => row.id)), gone = new Set(desk.settings.gone);
  const all = far.length ? [...here, ...far].sort((a, b) => b.row - a.row || b.at - a.at) : here;
  return all.filter(row => !gone.has(row.id)).map(({ id, row, kind, name, at, day, about, bytes, missing }): SaveRow =>
    ({ id, row, kind, name, at, day, about, bytes, missing, ...away.has(id) && { only: 'second' } }));
}
export const savedRow = (desk: Desk, id: string): SaveRow | undefined => rowsOf(desk).find(row => row.id === id);

export async function infoOf(desk: Desk): Promise<SavesInfo> {
  const { id, points } = desk.game(), { settings } = desk;
  await points!.ready;
  const rows = rowsOf(desk);
  return { game: id, today: dayOf(Date.now()), rows, bytes: points!.bytes, limit: settings.limit, ...secondState(desk), warning: settings.warning,
    free: await freeOn(desk.file) };
}

const own: Readonly<Record<string, string>> = { undo: 'Отмена', return: 'Возврат к сохранению', settings: 'Название и правила',
  // Commands of former builds. Their steps stay in the list.
  delay: 'Задержка хода', collectInitiative: 'Сбор инициативы' };
/** Nothing for what the table does by itself. */
function stepTitle(action: string): string | undefined {
  if (Object.hasOwn(own, action)) return own[action];
  if (Object.hasOwn(commands, action) || Object.hasOwn(links, action) || action === 'heroBack') return entryOf(action as Cause)?.title;
}
type Step = { id: unknown; action: unknown; at: unknown; about: unknown; who: unknown; called: unknown };
function stepOf({ id, action, at, about: known, who, called }: Step): SaveRow | undefined {
  // One command may do different things. The journal has written down which: «Конец боя», not «Переход хода».
  const usual = stepTitle(String(action)), title = usual && called && !Object.hasOwn(own, String(action)) ? String(called) : usual;
  const time = Number(at), about: SaveRow['about'] = known === null ? undefined : JSON.parse(String(known));
  // Whose turn it is the row says already.
  const named = title && who && who !== about?.turn ? title + ': ' + who : title;
  if (named) return { id: 's:' + id, row: Number(id), kind: 'step', title: named, at: time, day: dayOf(time), ...about && { about } };
}
// An action without an entry of its own holds the number of the one before it.
// Действие может оставить несколько строк, название берём у его собственной.
const written = (field: string) => `(SELECT event->>'$.${field}' FROM log WHERE log.id<=steps.log AND event->>'$.cause'=action
  AND log.id>coalesce((SELECT past.log FROM steps AS past WHERE past.id<steps.id ORDER BY past.id DESC LIMIT 1), steps.log-1) ORDER BY log.id LIMIT 1)`;
const readableSteps = `SELECT id, action, at, about, log, ${written('name')} who, ${written('title')} called FROM steps`;
function stepsOf(desk: Desk): SaveRow[] {
  const rows: SaveRow[] = [];
  for (const step of desk.game().db.prepare(readableSteps + ' ORDER BY id DESC').iterate()) {
    const row = stepOf(step as Step);
    if (row) rows.push(row);
    if (rows.length === shownSteps) break;
  }
  return rows;
}
/** One action, with its state and with the last entry of the journal by that time. */
export function stepAt({ db }: Game, id: number): { row: SaveRow; snapshot: string; log: number } | undefined {
  const step = db.prepare(readableSteps + ' WHERE id=?').get(id), row = step && stepOf(step as Step);
  const saved = row && db.prepare('SELECT snapshot FROM journal WHERE id=?').get(id);
  return saved && { row, snapshot: String(saved.snapshot), log: Number(step.log) };
}

/* ── What is done here ── */
/** The campaign may have been left meanwhile, and its list is on no screen any more. */
export const answer = async (desk: Desk, game: string): Promise<SaveAnswer> => desk.game().id === game ? { info: await infoOf(desk) } : {};

const save: SaveAct<'save'> = async (desk, { game, name }) => {
  const points = desk.game().points!, { id, warning } = await points.mark('own', name || undefined);
  if (id) return answer(desk, game);
  return { message: whyNoCopy(points, warning) };
};

const remove: SaveAct<'delete'> = async (desk, { game, id }) => {
  const points = desk.game().points!, { settings } = desk;
  await points.ready;
  const row = [...points.list(), ...secondRows(desk)].find(row => row.id === id);
  if (!row || settings.gone.includes(id)) return { message: 'Этого сохранения уже нет' };
  if (row.kind !== 'own') return { message: 'Это сохранение стол хранит сам' };
  // First the word that it is gone: the second folder may be away now, and a fall may come between the two.
  settings.gone.push(id);
  const failure = settings.save() ?? await points.delete(id);
  if (!failure) {
    void passSecond(desk);
    return answer(desk, game);
  }
  settings.gone = settings.gone.filter(other => other !== id);
  settings.save();
  return { message: failure };
};

const limit: SaveAct<'limit'> = async (desk, { game, gb }) => {
  const { settings } = desk, former = settings.limit;
  settings.limit = Math.round(gb * gigabyte);
  const failure = settings.save();
  if (!failure) return answer(desk, game);
  settings.limit = former;
  return { message: failure };
};

const second: SaveAct<'second'> = async (desk, cmd) => {
  const done = await saveSecond(desk, cmd);
  return 'message' in done ? done : answer(desk, cmd.game);
};

/** Made when it is asked for: these files need this one too, and whichever is loaded first has not got the others yet. */
const acts = (): { [K in SaveAction['kind']]: SaveAct<K> } => ({
  save, delete: remove, limit, return: saveReturn, hero: saveHero, apart: saveApart, second, find: saveFind, repair: saveRepair,
});

const listQuery = z.object({ game: z.string().optional() });
const rowQuery = listQuery.extend({ id: z.string().regex(/^(?:[0-9a-f]{64}|s:[1-9]\d{0,15})$/) });

/** The saves of the open campaign. Every request names the campaign it was meant for. */
export function registerSaves(app: FastifyInstance, guard: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>, desk: () => Desk | undefined): void {
  const path = '/api/table/saves', options = { bodyLimit: 4096, onRequest: async (req: FastifyRequest, reply: FastifyReply) => {
    await guard(req, reply);
    // Even a leaked master credential must not permit filesystem operations
    // from another computer. The real launcher always uses IPv4 loopback.
    if (!reply.sent && req.ip !== '127.0.0.1') return reply.code(403).send();
  } };
  const refuse = (reply: FastifyReply, message: string) => reply.code(409).send({ message });
  /** The table, if it still shows this campaign. */
  function meant(game: string | undefined): Desk | Refusal {
    const now = desk();
    if (now?.game().id !== game) return { message: anotherGame };
    return now!.game().points ? now! : { message: inMemory };
  }
  const read = <T,>(run: (desk: Desk) => T) => async (req: FastifyRequest, reply: FastifyReply) => {
    const now = meant(listQuery.safeParse(req.query).data?.game);
    return 'message' in now ? refuse(reply, now.message) : run(now);
  };
  app.get(path, options, read(infoOf));
  app.get(path + '/steps', options, read(stepsOf));
  app.get(path + '/preview', options, async (req, reply) => {
    const query = rowQuery.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ message: 'Проверьте выбранное сохранение.' });
    const now = meant(query.data.game), preview = 'message' in now ? now : await previewReturn(now, query.data.id);
    return 'message' in preview ? refuse(reply, preview.message) : preview;
  });
  app.post(path, options, async (req, reply) => {
    const cmd = saveAction.safeParse(req.body);
    if (!cmd.success) return reply.code(400).send({ message: 'Проверьте название, предел и выбранное сохранение.' });
    const now = meant(cmd.data.game);
    if ('message' in now) return refuse(reply, now.message);
    if (now.returning) return refuse(reply, wait);
    const act = acts()[cmd.data.kind] as (desk: Desk, cmd: SaveAction) => ReturnType<SaveAct<SaveAction['kind']>>;
    const answer = await act(now, cmd.data);
    return 'message' in answer ? refuse(reply, answer.message) : answer;
  });
}
