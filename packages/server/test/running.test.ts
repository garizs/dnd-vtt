import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, onTestFinished, vi } from 'vitest';
import { colors, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { createRunning } from '../src/running.ts';
import { ack, database, lastSave } from './table-fixture.ts';

const cell = 1024;
const place = () => database() + '.running';
const cells = (file: string) => readFileSync(file, 'utf8').split('\n').map(line => line.trim());
/** Стол, который запускается снова: конца начатому не было. */
function table(file?: string) {
  const running = createRunning(file, () => 7);
  onTestFinished(() => running.close());
  return running;
}

it('действие, которое дважды уронило стол, на третий раз пропущено, и чужие удачи этого не меняют', () => {
  const file = place();
  expect(table(file).begin('A', 'Мира · Заклинание')).toBeUndefined();
  const second = table(file);
  for (let n = 0; n < 5; n++) {
    expect(second.begin('B', 'Мастер · Метка')).toBeUndefined();
    second.end();
  }
  expect(second.begin('A', 'Мира · Заклинание')).toBeUndefined();
  const third = table(file);
  expect(third.skipped).toBeUndefined();
  expect(third.begin('A', 'Мира · Заклинание')).toBe('skipped');
  expect(third.skipped).toEqual({ what: 'Мира · Заклинание', at: 7 });
  // Конец пропущенного ничего не доказывает, и телефон может прислать его ещё раз.
  third.end();
  expect(third.begin('B', 'Мастер · Метка')).toBeUndefined();
  third.end();
  expect(third.begin('A', 'Мира · Заклинание')).toBe('skipped');
  expect(table(file).begin('A', '')).toBe('skipped');
});

it('два действия роняют стол по очереди: каждое пропущено на свой третий раз', () => {
  const file = place();
  for (const key of ['A', 'B', 'A', 'B']) expect(table(file).begin(key, key)).toBeUndefined();
  const running = table(file);
  expect([running.begin('A', 'A'), running.begin('B', 'B'), running.begin('C', 'C')]).toEqual(['skipped', 'skipped', undefined]);
});

it('удача самого действия стирает его счёт, помнятся восемь последних упавших', () => {
  const file = place();
  table(file).begin('A', 'A');
  const running = table(file);
  running.begin('A', 'A');
  running.end();
  expect(cells(file).filter(Boolean)).toEqual([]);
  for (let n = 0; n < 2; n++) expect(table(file).begin('A', 'A')).toBeUndefined();
  for (let n = 0; n < 8; n++) table(file).begin('other ' + n, '');
  expect(table(file).begin('A', 'A')).toBeUndefined();
});

it('упавшее забыто через десять минут работы, а не через неделю', () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  onTestFinished(() => clock.mockRestore());
  const file = place();
  for (let n = 0; n < 2; n++) table(file).begin('A', 'A');
  // Программа открыта снова через неделю: у нового процесса свой счёт времени.
  const running = createRunning(file, () => 7 * 24 * 3_600_000);
  onTestFinished(() => running.close());
  clock.mockReturnValue(9 * 60_000);
  expect(running.begin('A', 'A')).toBe('skipped');
  clock.mockReturnValue(11 * 60_000);
  expect(running.begin('A', 'A')).toBeUndefined();
  running.end();
  expect(cells(file).filter(Boolean)).toEqual([]);
});

it('мусор в файле, нет папки, длинное имя, база в памяти: игра идёт', () => {
  const file = place(), long = 'Ы"'.repeat(450);
  writeFileSync(file, Buffer.alloc(20_000, 'мусор {"key":1}\n'));
  for (let n = 0; n < 2; n++) expect(table(file).begin('A', long)).toBeUndefined();
  expect(table(file).begin('A', long)).toBe('skipped');
  const [first, fallen] = [0, 1].map(n => readFileSync(file).subarray(n * cell, (n + 1) * cell));
  expect([first!.at(-1), fallen!.at(-1)]).toEqual([10, 10]);
  const { what, times } = JSON.parse(fallen!.toString());
  expect(times).toBe(2);
  expect(what.length).toBeGreaterThan(200);
  expect(long.startsWith(what)).toBe(true);

  const failed = vi.fn(), lost = createRunning(join(file, 'нет', 'x.running'), () => 7, failed);
  for (let n = 0; n < 3; n++) expect(lost.begin('A', 'A')).toBeUndefined();
  lost.end();
  expect(failed).toHaveBeenCalledOnce();

  const memory = table();
  for (let n = 0; n < 3; n++) expect(memory.begin('A', 'A')).toBeUndefined();
  memory.end();
});

/** Одна жизнь настоящего стола в отдельном процессе. Линии называет тест. */
function live(path: string) {
  const child: ChildProcess = fork(new URL('./running-worker.ts', import.meta.url), [path], { execArgv: [], windowsHide: true });
  onTestFinished(() => { child.kill('SIGKILL'); });
  const gone = once(child, 'exit').then(([code]) => Number(code));
  const views = new Map<string, View>(), answers = new Map<string, (response: Response) => void>();
  let up: (key: string) => void;
  const ready = new Promise<string>(done => { up = done; });
  child.on('message', ({ line, message }: { line: string; message: Response & { key: string } }) => {
    if (line === 'ready') up(message.key);
    else if (message.type === 'view') views.set(line, message.view);
    else if (message.type === 'ack' || message.type === 'reject') answers.get(line)?.(message);
  });
  const post = (line: string, cmd: Command, requestId?: string) => child.send({ line, data: { ...cmd, requestId } });
  return {
    ready, gone, post, kill: () => child.kill('SIGKILL'),
    send: (line: string, cmd: Command, requestId?: string) => new Promise<Response>(done => {
      answers.set(line, done);
      post(line, cmd, requestId);
    }),
    view: (line: string, check: (view: View) => unknown) => vi.waitFor(() => {
      const view = views.get(line);
      if (!view || !check(view)) throw Error('Нет нужного вида у ' + line);
      return view;
    }, { timeout: 10_000 }),
  };
}
const rows = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try { return Number(db.prepare('SELECT count(*) AS n FROM journal').get()!.n); }
  finally { db.close(); }
};
const roll = (formula: string): Command => ({ type: 'roll', visibility: 'public', roll: { kind: 'digital', formula, mode: 'normal' } });

it('живой стол: бросок, который дважды уронил программу, в третий раз отклонён, ГМ видит чей, игра идёт', async () => {
  const path = database(), names = ['Мира', 'Лев', 'Ян'], keys = new Map<string, string>(), id = randomUUID();
  const first = live(path);
  const key = await first.ready;
  ack(await first.send('gm', { type: 'login', key }));
  const code = (await first.view('gm', view => view.invite)).invite!.slice(-4);
  for (const [i, name] of names.entries()) {
    keys.set(name, ack(await first.send(name, { type: 'join', code, name, speed: 30, color: colors[i]! })).key!);
  }
  const before = rows(path);
  first.post('Мира', roll('7d7'), id);
  expect(await first.gone).toBe(1);

  const enter = async () => {
    const life = live(path);
    ack(await life.send('gm', { type: 'login', key: await life.ready }));
    for (const name of names) ack(await life.send(name, { type: 'login', key: keys.get(name)! }));
    return life;
  };
  const second = await enter();
  second.post('Мира', roll('7d7'), id);
  expect(await second.gone).toBe(1);

  const third = await enter();
  expect(await third.send('Мира', roll('7d7'), id)).toEqual({ type: 'reject', reason: 'skipped' });
  expect((await third.view('gm', view => view.restarted?.skipped)).restarted!.skipped).toBe('Мира · Бросок');
  expect(rows(path)).toBe(before);
  ack(await third.send('Мира', roll('1d4'), randomUUID()));
  expect(rows(path)).toBe(before + 1);
}, 60_000);

it('повторившийся после двух падений удар отклонён, стол жив', async () => {
  const path = database();
  const first = live(path), key = await first.ready;
  ack(await first.send('gm', { type: 'login', key }));
  const code = (await first.view('gm', view => view.invite)).invite!.slice(-4);
  const joined = ack(await first.send('Мира', { type: 'join', code, name: 'Мира', speed: 30, color: colors[0] }));
  const hero = joined.id!;
  const { healthRevision = 0 } = (await first.view('gm', view => view.tokens.some(t => t.id === hero))).tokens.find(t => t.id === hero)!;
  ack(await first.send('gm', { type: 'health', id: hero, revision: healthRevision, change: { kind: 'set', max: 9, current: 9, temp: 0 } }));
  first.kill();
  await first.gone;
  const enter = async () => {
    const life = live(path);
    ack(await life.send('gm', { type: 'login', key: await life.ready }));
    ack(await life.send('Мира', { type: 'login', key: joined.key! }));
    const view = await life.view('gm', v => v.tokens.some(t => t.id === hero));
    const body = view.tokens.find(t => t.id === hero)!;
    expect(body.health?.current).toBe(9);
    return { life, revision: body.healthRevision ?? 0 };
  };
  // Действие останавливаем в момент записи урона, дважды при одном и том же запросе.
  const opened = await enter();
  const before = rows(path), ticket = randomUUID();
  const hit: Command = { type: 'health', id: hero, revision: opened.revision, change: { kind: 'damage', amount: 1 } };
  for (let n = 0; n < 2; n++) {
    const { life } = n ? await enter() : opened;
    life.post('Мира', hit, ticket);
    expect(await life.gone).toBe(1);
    expect(rows(path)).toBe(before);
  }
  const { life: third } = await enter();
  expect(await third.send('Мира', hit, ticket)).toEqual({ type: 'reject', reason: 'skipped' });
  expect((await third.view('gm', view => view.restarted?.skipped)).restarted!.skipped).toMatch(/^Мира · ./);
  expect(lastSave(path).scenes.some(s => 'chain' in s || s.waiting)).toBe(false);
  expect(rows(path)).toBe(before);
  ack(await third.send('gm', roll('1d4')));
}, 60_000);

it('файл лежит рядом с базой своей кампании и занимает девять строк по килобайту', async () => {
  const path = database(), life = live(path);
  await life.send('gm', { type: 'login', key: await life.ready });
  await life.view('gm', () => true);
  expect(existsSync(path + '.running')).toBe(true);
  expect(statSync(path + '.running').size).toBe(9 * cell);
});
