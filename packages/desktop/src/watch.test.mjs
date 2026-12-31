import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempDisposableSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { expect, it, onTestFinished, vi } from 'vitest';
import { lockProfile } from './lock.mjs';
import { createRepair } from './repair.mjs';
import { createWatch } from './watch.mjs';
import { stdio, taken } from './watch-fixture.mjs';

/** Each start takes the next fault from the list, and a healthy table when the list is over. */
function setup(faults, limits, more) {
  const starts = [], lines = [];
  const page = { origin: 'http://127.0.0.1:1', close: vi.fn(async () => {}) };
  const repair = vi.fn(async () => page);
  const watch = createWatch({
    spawn(port, options) {
      const child = spawn(process.execPath, [join(import.meta.dirname, 'watch.child.mjs'), ...faults[starts.length] ?? []], { stdio });
      const start = { child, port, options, at: performance.now(), pings: 0 };
      starts.push(start);
      const send = child.send.bind(child);
      child.send = (message, ...rest) => {
        if (message.type === 'ping') start.pings++;
        return send(message, ...rest);
      };
      send({ type: 'open', port });
      return child;
    },
    repair, say: line => lines.push(line), limits: { delays: [0], ...limits }, ...more,
  });
  onTestFinished(() => watch.stop());
  const until = check => vi.waitFor(() => { if (!check()) throw Error('Ждём ' + check); }, { timeout: 30_000, interval: 10 });
  return { watch, starts, lines, repair, page, until, ended: ({ child }) => child.exitCode !== null || child.signalCode !== null };
}
const quick = { ping: 300, misses: 5 };

it('зависший стол убит после пятого пинга без ответа и снова отвечает на том же порту', async () => {
  const { watch, starts, lines, until } = setup([['loop']], quick);
  const { origin } = await watch.open(0);
  await until(() => lines.includes('Стол снова работает.'));
  expect(starts[0].child.signalCode).toBe('SIGKILL');
  expect(starts[0].pings).toBe(5);
  expect(starts[1].port).toBe(Number(new URL(origin).port));
  expect(starts[1].options.restarted).toBeGreaterThan(Date.now() - 30_000);
  expect(await watch.link()).toBe('http://127.0.0.1/gm/open/' + starts[1].child.pid);
}, 60_000);

it('долгая работа после long не зависание, то же молчание без него — зависание', async () => {
  const calm = setup([['long', 4000]], quick);
  const hung = setup([['silent', 4000]], quick);
  // Одинаковая пауза в двух независимых процессах. Только первый объявляет долгую работу.
  await Promise.all([calm.watch.open(0), hung.watch.open(0)]);
  await Promise.all([calm.until(() => calm.starts[0].pings > 3), hung.until(() => hung.starts.length === 2)]);
  expect(calm.starts).toHaveLength(1);
  expect(calm.lines).toEqual([]);
  expect(hung.starts[0].child.signalCode).toBe('SIGKILL');
}, 60_000);

it('работа дольше предела — зависание и после long', async () => {
  const { watch, starts, until } = setup([['long', 20_000]], { ...quick, start: 4000 });
  await watch.open(0);
  await until(() => starts.length === 2);
  expect(starts[0].child.signalCode).toBe('SIGKILL');
  expect(starts[0].pings).toBe(0);
}, 60_000);

it('три падения подряд ведут на страницу починки, новых процессов нет, оттуда стол запускают заново', async () => {
  const online = vi.fn();
  const { watch, starts, lines, repair, page, ended } = setup([['die'], ['die'], ['die']], undefined, { online });
  const { trouble } = await watch.open(0);
  expect(trouble).toMatchObject({ kind: 'loop', game: 'home' });
  expect(repair).toHaveBeenCalledExactlyOnceWith(0, trouble);
  // За столом никого нет, компьютеру можно спать.
  expect(online).toHaveBeenLastCalledWith(0);
  expect(await watch.link()).toBe(page.origin);
  await pause(200);
  expect(starts).toHaveLength(3);
  expect(starts.every(ended)).toBe(true);
  expect(lines).toEqual(['Стол перезапускается…', 'Стол перезапускается…', 'Стол не открывается. Стол трижды подряд остановился при запуске.']);
  expect((await watch.open(0)).trouble).toBeUndefined();
  expect(page.close).toHaveBeenCalledOnce();
}, 60_000);

it('пропущенное действие начинает счёт падений заново: ту же кнопку нажимают ещё раз', async () => {
  const { watch, starts, repair, until } = setup([['brief', 50], ['brief', 50], ['skipped'], ['brief', 50], ['brief', 50]]);
  await watch.open(0);
  await until(() => starts.length === 5);
  expect(repair).not.toHaveBeenCalled();
  // Without a word about what is skipped the third fall is the last one.
  await until(() => repair.mock.calls.length === 1);
  expect(starts).toHaveLength(5);
}, 60_000);

it('стол, который виснет при каждом запуске, — loop, хоть запуски и дольше окна счёта', async () => {
  const { watch, starts, ended } = setup([['stuck'], ['stuck'], ['stuck']], { start: 900, within: 300, calm: 150 });
  expect((await watch.open(0)).trouble).toMatchObject({ kind: 'loop' });
  expect(starts).toHaveLength(3);
  expect(starts.every(ended)).toBe(true);
}, 60_000);

it('спокойная работа обнуляет счёт падений и задержку', async () => {
  // The first start waits 0 ms, the second in a row would wait a minute.
  const { watch, starts, lines, repair, until } = setup([['brief', 1000], ['brief', 1000], ['brief', 1000]], { calm: 100, delays: [0, 60_000] });
  await watch.open(0);
  await until(() => starts.length === 4 && lines.filter(line => line === 'Стол снова работает.').length === 3);
  expect(repair).not.toHaveBeenCalled();
}, 60_000);

it('обычная остановка — не падение, второй вызов отдаёт то же обещание', async () => {
  const { watch, starts, lines } = setup([]);
  await watch.open(0);
  const stopped = watch.stop();
  expect(watch.stop()).toBe(stopped);
  await stopped;
  expect(starts[0].child.exitCode).toBe(0);
  await pause(200);
  expect(starts).toHaveLength(1);
  expect(lines).toEqual([]);
  expect(await watch.link()).toBeUndefined();
}, 60_000);

it('стол, который не слушает остановку, убит по сроку', async () => {
  const { watch, starts } = setup([['deaf']], { stop: 300 });
  await watch.open(0);
  await watch.stop();
  expect(starts[0].child.signalCode).toBe('SIGKILL');
  expect(starts).toHaveLength(1);
}, 60_000);

it('остановка во время перезапуска и на странице починки', async () => {
  const waiting = setup([['brief', 0]], { delays: [60_000] });
  await waiting.watch.open(0);
  await waiting.until(() => waiting.lines.length);
  const link = waiting.watch.link();
  await waiting.watch.stop();
  expect(await link).toBeUndefined();
  expect(waiting.starts).toHaveLength(1);
  const broken = setup([['broken']]);
  await broken.watch.open(0);
  await broken.watch.stop();
  expect(broken.page.close).toHaveBeenCalledOnce();
}, 60_000);

/** Another program takes the port while the table is on its way back. */
async function robbed(more) {
  const table = setup([['brief', 300]], { delays: [400], busy: 600 }, more);
  const { origin } = await table.watch.open(0);
  const port = Number(new URL(origin).port);
  await table.until(() => table.lines.length);
  const other = createServer();
  onTestFinished(() => new Promise(done => other.close(done)));
  await once(other.listen(port, '127.0.0.1'), 'listening');
  return { ...table, origin, port, other };
}

it('порт заняла другая программа: ждём, затем новый адрес и строка в окне', async () => {
  const { starts, lines, until, origin, port } = await robbed();
  await until(() => lines.length === 3);
  const next = lines[1].match(/^Порт занят другой программой\. Новый адрес (http:\/\/127\.0\.0\.1:\d+)$/)?.[1];
  expect(next).toBeDefined();
  expect(next).not.toBe(origin);
  // The old port got several tries before the new one.
  expect(starts.slice(1, -1).map(start => start.port)).toEqual(Array(starts.length - 2).fill(port));
  expect(starts.length).toBeGreaterThan(3);
}, 60_000);

it('порт назван пользователем: другого не предлагаем, стол возвращается, когда порт свободен', async () => {
  let named;
  const { watch, starts, lines, until, port, other } = await robbed({ pick: start => start(named) });
  named = port;
  await until(() => lines.length === 2);
  expect(lines[1]).toBe('Порт ' + port + ' занят другой программой. Стол откроется, когда он освободится.');
  other.close();
  await until(() => lines.length === 3);
  expect(lines[2]).toBe('Стол снова работает.');
  expect(await watch.link()).toContain('/gm/open/');
  expect(starts.at(-1).port).toBe(port);
}, 60_000);

it('занятый порт при первом запуске — ошибка для startOnPort, полную копию баз второй раз не делают', async () => {
  const port = await taken();
  const { watch, starts, lines } = setup([['', 0, '"полная копия"']]);
  await expect(watch.open(port)).rejects.toMatchObject({ code: 'EADDRINUSE', syscall: 'listen', port });
  expect((await watch.open(0)).saved).toBe('полная копия');
  expect(starts.map(start => start.options)).toEqual([{}, { saved: 'полная копия' }]);
  expect(lines).toEqual([]);
}, 60_000);

it.each([['"полная копия"', 'полная копия'], ['null', null]])('стол упал, не открывшись: ответ проверки %s доходит до следующего, после открытия забыт', async (answer, saved) => {
  const { watch, starts, until } = setup([['die', 0, answer], ['brief', 0]]);
  expect((await watch.open(0)).saved).toBe(saved);
  await until(() => starts.length === 3);
  expect(starts.map(start => start.options.saved)).toEqual([undefined, saved, undefined]);
}, 60_000);

it('broken открывает страницу с причиной на порту стола', async () => {
  const { watch, lines } = setup([['broken']], {}, { repair: (port, trouble) => createRepair({ port, hosts: ['127.0.0.1'], home: '', trouble, retry() {}, read: async () => ({ copies: [], others: [] }) }) });
  const { origin, trouble } = await watch.open(0);
  expect(trouble).toMatchObject({ kind: 'damaged', message: 'Проверка починки.' });
  const health = await fetch(origin + '/api/health');
  expect(health.status).toBe(503);
  expect(await health.json()).toEqual({ ok: false, repair: true });
  const page = await fetch(origin + '/gm');
  expect(page.status).toBe(503);
  expect(await page.text()).toContain('Проверка починки.');
  expect(await watch.link()).toBe(origin);
  expect(lines).toEqual(['Стол не открывается. Проверка починки.']);
}, 60_000);

it('после починки стол открывается на порту страницы, счёт падений с нуля, M ведёт по ссылке страницы', async () => {
  const pages = [];
  const { watch, starts, lines, until } = setup([['broken'], ['brief', 0], ['brief', 0]], {}, { async repair(port, trouble) {
    const page = await createRepair({ port, hosts: ['127.0.0.1'], home: '', trouble, ticket: 'a'.repeat(48), retry() {}, read: async () => ({ copies: [], others: [] }) });
    pages.push(page);
    return page;
  } });
  const { origin } = await watch.open(0);
  expect(await watch.link()).toBe(origin + '/gm/open/' + 'a'.repeat(48));
  expect(await watch.retry()).toEqual({ origin, saved: undefined });
  expect(starts[1].port).toBe(Number(new URL(origin).port));
  // Two more falls: with the former count they would be a loop.
  await until(() => lines.filter(line => line === 'Стол снова работает.').length === 3);
  expect(starts).toHaveLength(4);
  expect(starts[1].options).toEqual({});
  expect(pages).toHaveLength(1);
}, 60_000);

it('замок папки: части отдельно, занятый ждут до срока', async () => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'Замок стола '));
  onTestFinished(() => dir.remove());
  const lock = await lockProfile(dir.path), table = await lockProfile(dir.path, 'table');
  await expect(lockProfile(dir.path)).rejects.toMatchObject({ code: 'EADDRINUSE' });
  const next = lockProfile(dir.path, 'table', 20_000);
  await table.close();
  await (await next).close();
  await lock.close();
  await (await lockProfile(dir.path)).close();
});
