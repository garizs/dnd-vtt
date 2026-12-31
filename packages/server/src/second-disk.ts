import { randomUUID } from 'node:crypto';
import { rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Settings } from './desk.ts';
import { backgroundPoint, type Job, type JobResult } from './point-store.ts';

/* A folder on another disk: a stick can be pulled out, a disk of the network can hang. Whoever asks it never waits long,
 * and what it does wrong stays here. */

export const awayNote = 'Вторая папка недоступна. Вставьте флешку или выберите другую';
/** So long a question may take, and so long a disk may keep silent in the middle of a copy: a slow stick writes a big map for a while. */
const patience = 5000, silence = 60_000;

const asked = new Map<string, Promise<unknown>>();
/** An answer in time or an error. A disk that hangs holds one question and not a new one every minute: the program has few threads for them. */
export async function ask<T>(key: string, run: () => Promise<T>, limit = patience): Promise<T> {
  let answer = asked.get(key) as Promise<T> | undefined;
  if (!answer) {
    answer = run();
    asked.set(key, answer);
    const over = () => { asked.delete(key); };
    answer.then(over, over);
  }
  const answered = new AbortController();
  try {
    return await Promise.race([answer, sleep(limit, undefined, { ref: false, signal: answered.signal }).then(() => { throw Error('No answer: ' + key); })]);
  } finally { answered.abort(); }
}
export const isFolder = (path: string, limit?: number): Promise<boolean> =>
  ask(path, async () => (await stat(path)).isDirectory(), limit).catch(() => false);

/** Made once, when the GM chooses the folder. Without it the disk is not there: an empty mount point is a folder too. */
export const baseIn = (path: string) => join(path, 'DndVtt-автокопии');
export const placeOf = ({ table, second }: Partial<Pick<Settings, 'table' | 'second'>>, game: string) =>
  second && table ? join(baseIn(second), table, game) : undefined;

/** A job that reads or writes there. disk: the folder that has to stay in place meanwhile. */
export async function watched(job: Job, disk: string, stop?: AbortSignal): Promise<JobResult> {
  const lost = new AbortController(), over = new AbortController();
  void (async () => {
    while (!over.signal.aborted) {
      await sleep(patience, undefined, { ref: false, signal: over.signal });
      if (!await isFolder(disk, silence)) lost.abort();
    }
  })().catch(() => { /* Over. */ });
  try { return await backgroundPoint(job, AbortSignal.any([lost.signal, ...stop ? [stop] : []])); }
  finally { over.abort(); }
}

/** Copies of a campaign out of another folder, checked, in a folder of their own beside its own one. The job `take` puts them in and only
 * renames, so a slow disk never holds up the copies of the game. from is there also when not everything could be read. */
export async function fetchCopies(source: string, folder: string, game: string, which: { id: string } | { all: true; without: string[] }):
  Promise<{ from?: string; warning?: string }> {
  if (!await isFolder(source)) return { warning: awayNote };
  const from = join(dirname(folder), takePrefix + randomUUID());
  const { warning } = await watched({ kind: 'mirror', folder: source, game, to: from, ...which }, source);
  if (!warning || 'all' in which) return { from, warning };
  await rm(from, { recursive: true, force: true }).catch(() => { /* Taken away at the next launch. */ });
  return { warning };
}
/** Left by a fall. */
export const takePrefix = '.take-';
