import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultGrid } from '@vtt/shared/table/protocol.ts';
import { loadCampaign } from '../src/locations.ts';
import { backgroundPoint, type Job } from '../src/point-store.ts';
import { createTables } from '../src/schema.ts';
import { database } from './table-fixture.ts';

const made = vi.hoisted(() => [] as Worker[]);
vi.mock('node:worker_threads', async importOriginal => {
  const threads = await importOriginal<typeof import('node:worker_threads')>();
  return { ...threads, Worker: class extends threads.Worker { constructor(...how: ConstructorParameters<typeof threads.Worker>) { super(...how); made.push(this); } } };
});
// Each test begins without a thread that waits.
afterEach(async () => { for (const worker of made.splice(0)) await worker.terminate(); });

const folder = () => join(dirname(database()), 'autosaves');
const nothing = { stored: [], bytes: 0 };
const list = (where = folder()): Job => ({ kind: 'list', folder: where, game: 'home' }) as Job;

it('вторая работа идёт в том же потоке', async () => {
  for (let i = 0; i < 4; i++) expect(await backgroundPoint(list())).toEqual(nothing);
  expect(made).toHaveLength(1);
});

it('работы, начатые вместе, друг друга не ждут', async () => {
  const all = await Promise.all([1, 2, 3].map(() => backgroundPoint(list())));
  expect(all).toEqual([nothing, nothing, nothing]);
  expect(made).toHaveLength(3);
  // One of the three waits, the others have gone.
  await vi.waitFor(() => expect(made.filter(worker => worker.threadId > 0)).toHaveLength(1));
  expect(await backgroundPoint(list())).toEqual(nothing);
  expect(made).toHaveLength(3);
});

it('отмена сделанной работы не трогает следующую', async () => {
  const stop = new AbortController();
  await backgroundPoint(list(), stop.signal);
  const next = backgroundPoint(list());
  stop.abort();
  expect(await next).toEqual(nothing);
  expect(made).toHaveLength(1);
});

it('отменённая работа кончается сразу, её поток тоже, а следующая берёт новый', async () => {
  const stop = new AbortController(), called = backgroundPoint(list(), stop.signal);
  stop.abort();
  expect((await called).warning).toBeTruthy();
  await vi.waitFor(() => expect(made[0]!.threadId).toBe(-1));
  expect(await backgroundPoint(list())).toEqual(nothing);
  expect(made).toHaveLength(2);
  // Отменена ещё до начала: готовый поток цел.
  expect((await backgroundPoint(list(), stop.signal)).warning).toBeTruthy();
  expect(await backgroundPoint(list())).toEqual(nothing);
  expect(made).toHaveLength(2);
});

it('поток ждёт десять секунд, а взятая им работа длится сколько нужно', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await backgroundPoint(list());
    vi.advanceTimersByTime(9_000);
    const next = backgroundPoint(list());
    vi.advanceTimersByTime(60_000);
    expect(await next).toEqual(nothing);
    expect(made).toHaveLength(1);
    const over = new Promise(resolve => { made[0]!.once('exit', resolve); });
    vi.advanceTimersByTime(9_999);
    expect(made[0]!.threadId).toBeGreaterThan(0);
    vi.advanceTimersByTime(1);
    await over;
  } finally { vi.useRealTimers(); }
  expect(await backgroundPoint(list())).toEqual(nothing);
  expect(made).toHaveLength(2);
});

/** A campaign with a map of a hundred megabytes and the work that copies it. */
function heavy() {
  const where = folder(), file = join(where, 'table.sqlite'), campaign = loadCampaign(), source = randomBytes(100 * 1024 ** 2);
  const id = createHash('sha256').update(source).digest('hex');
  mkdirSync(where, { recursive: true });
  Object.assign(campaign.scenes.find(s => s.id === campaign.activeId)!, { asset: id, grid: { ...defaultGrid, cellPx: 8 } });
  const db = new DatabaseSync(file);
  createTables(db, true);
  db.prepare('INSERT INTO map_sources VALUES (?, 100, 100, NULL, ?, ?)').run(id, randomBytes(100), source);
  db.prepare("INSERT INTO journal (id, action, snapshot, at) VALUES (1, 'edit', ?, 1)").run(JSON.stringify(campaign));
  db.close();
  return { where, copy: { kind: 'copy', folder: where, game: 'home', file, rows: [{ kind: 'auto' }] } as Job };
}

it('поток, который прочёл большие карты, отдаёт память и не ждёт', async () => {
  const { stored, warning } = await backgroundPoint(heavy().copy);
  expect([stored!.length, warning]).toEqual([1, undefined]);
  await vi.waitFor(() => expect(made[0]!.threadId).toBe(-1));
});

it('работа, которую нельзя передать, отвечает отказом и не оставляет потока', async () => {
  vi.spyOn(console, 'error').mockImplementationOnce(() => {});
  expect((await backgroundPoint({ ...list(), no() {} } as unknown as Job)).warning).toBeTruthy();
  await vi.waitFor(() => expect(made[0]!.threadId).toBe(-1));
});

it('после неудачи поток не остаётся: файлы, которые он держал, отпущены', async () => {
  const where = folder();
  mkdirSync(dirname(where), { recursive: true });
  writeFileSync(where, 'на месте папки лежит файл');
  const failed = await backgroundPoint({ kind: 'copy', folder: where, game: 'home', file: join(where, 'none.sqlite'), rows: [{ kind: 'auto' }] } as Job);
  expect(failed.warning).toBeTruthy();
  expect(await backgroundPoint(list())).toEqual(nothing);
  expect(made).toHaveLength(2);
});

it('поток, который умер, пока ждал, не мешает следующей работе', async () => {
  await backgroundPoint(list());
  await made[0]!.terminate();
  expect(await backgroundPoint(list())).toEqual(nothing);
  expect(made).toHaveLength(2);
});

/** A program that has nothing else to do. What it prints as it ends. */
async function program(text: string) {
  const store = pathToFileURL(join(import.meta.dirname, '../src/point-store.ts')).href;
  return (await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `const { backgroundPoint } = await import(${JSON.stringify(store)}); ` + text])).stdout.trim();
}

it('ждущий поток не держит закрытую программу', async () => {
  const where = folder();
  expect(Number(await program(`await backgroundPoint(${JSON.stringify(list(where))});
    const done = performance.now(); process.on('exit', () => console.log(performance.now() - done));`))).toBeLessThan(5000);
  expect(existsSync(where)).toBe(false);
});

it('закрытая программа дожидается копии, но не флешки', async () => {
  const { where: from, copy } = heavy(), stick = { kind: 'mirror', folder: from, game: 'home', to: join(from, 'stick') };
  // A new thread and one that has been waiting.
  for (const first of ['', `await backgroundPoint(${JSON.stringify(list(from))});`]) for (const [job, answered] of [[copy, 'true'], [stick, 'false']])
    expect(await program(`${first} let answered = false; process.on('exit', () => console.log(answered));
      void backgroundPoint(${JSON.stringify(job)}).then(() => { answered = true; });`)).toBe(answered);
});
