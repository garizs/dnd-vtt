import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { expect, it, onTestFinished, vi } from 'vitest';
import { battle } from '../../server/test/battle-fixture.ts';
import { savesOf } from '../../server/test/table-fixture.ts';
import { activeGame } from '@vtt/server/rebuild.ts';
import { createRepair } from './repair.mjs';

const hour = 3_600_000, noon = new Date().setHours(12, 0, 0, 0);
const copy = (id, at, more) => ({ id, row: 1, kind: 'auto', at, day: '2026-12-24', about: { scene: 'Склеп', round: 3,
  heroes: [{ id: 'm', name: 'Мира', hp: { current: 12, max: 38 } }, { id: 'l', name: 'Лев', dead: true }] }, ...more });
const damaged = { kind: 'damaged', game: 'home', file: '/игры/стол/rehearsal.sqlite', name: 'Склеп', message: 'Файл кампании «Склеп» повреждён.', last: noon };
const three = [copy('a', noon - 180_000), copy('b', noon - 2 * hour, { kind: 'own', name: 'До дракона' })];
const others = [{ id: 'tower', name: 'Башня', at: noon }];

const absent = 'Копий этой кампании нет';

/** The page over made-up copies. */
async function page(more = {}, offer = { copies: three, others }) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'Починка стола '));
  const calls = { fix: vi.fn(async () => {}), pass: vi.fn(), retry: vi.fn(async () => {}), say: vi.fn() };
  const repair = await createRepair({ port: 0, hosts: ['127.0.0.1'], home: dir.path, trouble: damaged, read: async () => offer, ...calls, ...more });
  onTestFinished(async () => { await repair.close(); dir.remove(); });
  const read = async (path = '/gm') => (await fetch(repair.origin + path)).text();
  const press = async (body, { origin = repair.origin, key } = {}) => (await fetch(repair.origin + '/api/repair', { method: 'POST', headers: { origin },
    body: JSON.stringify({ key: key ?? keyOf(await read()), ...body }) })).status;
  return { ...repair, ...calls, read, press };
}
const keyOf = html => /data-key="(\w+)"/.exec(html)?.[1];
const words = html => html.replace(/^.*<body>|<script.*$/gs, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
const acts = html => [...html.matchAll(/data-act="(\w+)"/g)].map(([, act]) => act);
/** Another computer: Linux and Windows answer on the whole 127.0.0.0/8, and the program trusts only one address of it. */
function away(origin, { method = 'GET', path = '/gm', headers = {}, body } = {}) {
  return new Promise((ok, fail) => {
    const req = request(origin + path, { method, headers, localAddress: '127.0.0.2' }, async res => {
      let text = '';
      for await (const part of res.setEncoding('utf8')) text += part;
      ok({ status: res.statusCode, text });
    });
    req.once('error', fail).end(body);
  });
}

it('says what has happened, from when the copy is and who is in it', async () => {
  const { origin, read } = await page();
  const answer = await fetch(origin + '/gm'), html = await answer.text();
  expect(answer.status).toBe(503);
  expect(answer.headers.get('cache-control')).toBe('no-store');
  expect(answer.headers.get('x-frame-options')).toBe('DENY');
  expect(answer.headers.get('content-security-policy')).toContain("default-src 'none'");
  expect(words(html)).toMatch(/^\|Файл кампании «Склеп» повреждён\.\|Есть копия от (?:\d+ \S+, )?11:57, это на 3 минуты раньше\. Продолжить с неё\?\|Склеп, раунд 3\|Мира 12\/38, Лев: погиб\|Продолжить\|Другие копии\|/);
  expect(words(html)).toContain('|10:00 · До дракона · Склеп, раунд 3|');
  expect(words(html)).toMatch(/\|Другие кампании\|.*\|Башня\|(?:\d+ \S+, )?12:00\|Открыть\|/);
  expect(acts(html)).toEqual(['copy', 'copy', 'open']);
  // The TV may stand on this very computer.
  for (const path of ['/display', '/play', '/j/1234', '/sheet/']) expect(words(await read(path))).toBe('|Мастер чинит стол|Страница вернётся сама|');
  const socket = new WebSocket(origin.replace('http', 'ws') + '/api/table');
  await once(socket, 'error');
});

it('a phone learns nothing and can press nothing', async () => {
  const { origin, read, fix } = await page();
  const { text } = await away(origin), key = keyOf(await read());
  expect(words(text)).toBe('|Мастер чинит стол|Страница вернётся сама|');
  for (const secret of ['Склеп', 'rehearsal', 'data-key', 'data-act="', 'Мира']) expect(text.split('<script')[0]).not.toContain(secret);
  const health = await away(origin, { path: '/api/health' });
  expect([health.status, JSON.parse(health.text)]).toEqual([503, { ok: false, repair: true }]);
  expect((await away(origin, { method: 'POST', path: '/api/repair', headers: { origin }, body: JSON.stringify({ key, act: 'copy', id: 'a' }) })).status).toBe(403);
  expect(fix).not.toHaveBeenCalled();
});

it('takes only its own page, its own key and what it has offered', async () => {
  const { origin, press, fix, retry } = await page();
  expect(await press({ act: 'copy', id: 'a' }, { origin: 'http://evil.example' })).toBe(403);
  expect(await press({ act: 'copy', id: 'a' }, { key: 'f'.repeat(48) })).toBe(403);
  expect(await press({ act: 'copy', id: 'чужая' })).toBe(409);
  expect(await press({ act: 'anew' })).toBe(409);
  expect(await press({ act: 'copy', id: 'a', more: 'x'.repeat(5000) })).toBe(413);
  // A site that has led its own name to this computer.
  const [status, text] = await new Promise((ok, fail) => request(origin + '/gm', { headers: { host: 'evil.example' } }, async res => {
    let text = '';
    for await (const part of res.setEncoding('utf8')) text += part;
    ok([res.statusCode, text]);
  }).once('error', fail).end());
  expect([status, keyOf(text)]).toEqual([503, undefined]);
  expect(fix).not.toHaveBeenCalled();
  expect(retry).not.toHaveBeenCalled();
});

it('pressed twice is one work, and closing waits for its end', async () => {
  let finish;
  const fix = vi.fn(() => new Promise(done => { finish = done; }));
  const { origin, read, press, retry, close } = await page({ fix });
  const key = keyOf(await read());
  expect(await press({ act: 'copy', id: 'b' }, { key })).toBe(202);
  expect(await press({ act: 'copy', id: 'a' }, { key })).toBe(202);
  expect(decodeURIComponent((await fetch(origin + '/api/health')).headers.get('x-repair'))).toBe('Собираем копию…');
  expect(await read()).toContain('data-busy');
  await vi.waitFor(() => expect(fix).toHaveBeenCalledOnce());
  expect(fix.mock.calls[0].slice(1)).toEqual(['home', 'b']);
  let closed = false;
  const closing = close().then(() => { closed = true; });
  await new Promise(done => setTimeout(done, 50));
  expect(closed).toBe(false);
  finish();
  await closing;
  await vi.waitFor(() => expect(retry).toHaveBeenCalledOnce());
});

it('a refusal is told, another copy can be taken, and the former key is over', async () => {
  const fix = vi.fn(async () => {}).mockRejectedValueOnce(Error('Файл кампании держит другая программа. Закройте её и повторите.'));
  const { read, press, retry } = await page({ fix });
  const key = keyOf(await read());
  expect(await press({ act: 'copy', id: 'a' }, { key })).toBe(202);
  await vi.waitFor(async () => expect(await read()).toContain('Не удалось собрать копию: файл кампании держит другая программа. Закройте её и повторите.'));
  expect(await press({ act: 'copy', id: 'b' }, { key })).toBe(403);
  expect(retry).not.toHaveBeenCalled();
  expect(await press({ act: 'copy', id: 'b' })).toBe(202);
  await vi.waitFor(() => expect(retry).toHaveBeenCalledOnce());
});

it('a loop starts again once and touches no file', async () => {
  const { read, press, fix, retry } = await page({ trouble: { kind: 'loop', game: 'home', message: 'Стол трижды подряд остановился при запуске.' } });
  const html = await read();
  expect(acts(html)).toEqual(['retry', 'copy', 'copy', 'open']);
  expect(words(html)).toContain('|Попробовать ещё раз|Копии раньше|');
  expect(await press({ act: 'retry' })).toBe(202);
  await vi.waitFor(() => expect(retry).toHaveBeenCalledOnce());
  expect(fix).not.toHaveBeenCalled();
});

it('a newer file is left alone', async () => {
  const { read, press, fix } = await page({ trouble: { kind: 'newer', game: 'home', message: 'Кампания создана в более новой версии программы. Запустите новую версию.' } });
  expect(acts(await read())).toEqual([]);
  expect(await press({ act: 'copy', id: 'a' })).toBe(409);
  expect(await press({ act: 'anew' })).toBe(409);
  expect(fix).not.toHaveBeenCalled();
});

it('without copies the campaign begins anew, and unread copies are not called absent', async () => {
  const none = await page({}, { copies: [], others: [] });
  expect(words(await none.read())).toBe('|Файл кампании «Склеп» повреждён.|Копий этой кампании нет. Начать её заново? Испорченный файл останется в папке damaged.|Начать заново|');
  expect(await none.press({ act: 'anew' })).toBe(202);
  await vi.waitFor(() => expect(none.retry).toHaveBeenCalledOnce());
  expect(none.fix.mock.calls[0].slice(1)).toEqual(['home', '']);
  const unread = await page({ read: async () => { throw Error('Нет доступа.'); } });
  const html = await unread.read();
  expect(words(html)).toContain('|Не удалось прочитать копии. Нет доступа.|Попробовать ещё раз|Играть без этих копий|');
  expect(html).not.toContain(absent);
  // Folded: the first thing to do is to bring the copies back.
  expect(html).toMatch(/class="primary" data-act="retry".*<details><summary>.*data-act="anew"/);
  expect(await unread.press({ act: 'anew' })).toBe(202);
  await vi.waitFor(() => expect(unread.retry).toHaveBeenCalledOnce());
  expect(unread.fix.mock.calls[0].slice(1)).toEqual(['home', '']);
});

it('the stick has gone for good: the others open, and the page says what becomes of the broken one', async () => {
  const lost = { copies: [], others, failed: 'Вторая папка недоступна.', unseen: ['second'] };
  const { read, press, fix, pass, retry } = await page({}, lost), html = await read();
  expect(acts(html)).toEqual(['retry', 'anew', 'open']);
  expect(words(html)).toContain('|Папки больше нет|Копии могли остаться в этой папке. Играть можно и без неё: испорченный файл останется в папке damaged. Когда папка вернётся, её копии появятся в «Сохранениях».|Начать заново|');
  expect(words(html)).toContain('|Другие кампании|Повреждённая начнётся заново, а её копии появятся в «Сохранениях», когда папка вернётся.|Башня|');
  expect(await press({ act: 'open', id: 'tower' })).toBe(202);
  await vi.waitFor(() => expect(retry).toHaveBeenCalledOnce());
  expect(fix.mock.calls[0].slice(1)).toEqual(['home', '']);
  expect(pass.mock.calls[0][1]).toBe('tower');
  // The first file is whole, so nothing of it begins anew.
  const crypt = await page({ trouble: { ...damaged, game: 'crypt' } }, lost);
  expect(words(await crypt.read())).toContain('|Другие кампании|Башня|');
  // Nobody knows where to look: nothing is promised that the table cannot keep.
  const unknown = words(await (await page({}, { ...lost, failed: 'Настройки сохранений не прочитались.', unseen: ['settings'] })).read());
  expect(unknown).toContain('|Играть без этих копий|');
  expect(unknown).toContain('«Открыть из папки с копиями»');
  expect(unknown).not.toContain('появятся');
  expect(unknown).not.toContain(absent);
  const both = words(await (await page({}, { ...lost, unseen: ['first', 'second'] })).read());
  expect(both).toContain('Копии могли остаться в этих папках. Играть можно и без них: испорченный файл останется в папке damaged. Когда папки вернутся, их копии появятся в «Сохранениях».');
});

it('a file that may be whole: another try comes first, a copy is the way round', async () => {
  const trouble = { kind: 'damaged', game: 'home', file: '/игры/стол/rehearsal.sqlite', message: 'Диск не отдаёт файл кампании.', maybeWhole: true };
  const { read, press, fix, retry } = await page({ trouble }), html = await read();
  expect(acts(html)).toEqual(['retry', 'copy', 'copy', 'open']);
  expect(html.match(/class="primary" data-act="\w+"/g)).toEqual(['class="primary" data-act="retry"']);
  expect(words(html)).toMatch(/^\|Диск не отдаёт файл кампании\.\|Файл может быть цел\.\|Попробовать ещё раз\|Есть копия от .*11:57\. Если файл так и не откроется, продолжить можно с неё: нынешний останется в папке damaged\.\|/);
  expect(await press({ act: 'anew' })).toBe(409);
  expect(await press({ act: 'retry' })).toBe(202);
  await vi.waitFor(() => expect(retry).toHaveBeenCalledOnce());
  expect(fix).not.toHaveBeenCalled();
  const bare = await page({ trouble }, { copies: [], others: [] });
  expect(acts(await bare.read())).toEqual(['retry', 'anew']);
  expect(words(await bare.read())).toContain('|Файл так и не открывается|Копий этой кампании нет. Можно начать её заново: нынешний файл останется в папке damaged.|');
  // Another campaign does not cost a first file that answers by now.
  for (const answers of [true, false]) {
    const check = vi.fn(() => { if (!answers) throw Error('диск'); }), other = await page({ trouble, check });
    expect(await other.press({ act: 'open', id: 'tower' })).toBe(202);
    await vi.waitFor(() => expect(other.retry).toHaveBeenCalledOnce());
    expect(other.fix).toHaveBeenCalledTimes(answers ? 0 : 1);
    expect(other.pass.mock.calls[0][1]).toBe('tower');
  }
});

it('another campaign opens after the first file is whole again', async () => {
  const { press, fix, pass, retry } = await page();
  expect(await press({ act: 'open', id: 'tower' })).toBe(202);
  await vi.waitFor(() => expect(retry).toHaveBeenCalledOnce());
  expect(fix.mock.calls[0].slice(1)).toEqual(['home', 'a']);
  expect(pass.mock.calls[0][1]).toBe('tower');
  expect(fix.mock.invocationCallOrder[0]).toBeLessThan(pass.mock.invocationCallOrder[0]);
});

it('another campaign was open: the page says so and shows it above the copies of the broken one', async () => {
  const open = { id: 'tower', name: 'Башня' }, { read, press, fix, pass, retry } = await page({}, { copies: three, others, open });
  const html = await read();
  expect(words(html)).toMatch(/^\|Файл кампании «Склеп» повреждён\.\|Открыта была «Башня», её файл цел\.\|Есть копия кампании «Склеп» от (?:\d+ \S+, )?11:57, это/);
  expect(acts(html)).toEqual(['copy', 'open', 'copy']);
  expect(await press({ act: 'copy', id: 'b' })).toBe(202);
  await vi.waitFor(() => expect(retry).toHaveBeenCalledOnce());
  expect(fix.mock.calls[0].slice(1)).toEqual(['home', 'b']);
  expect(pass.mock.calls.map(([, id]) => id)).toEqual(['home']);
  const both = await page({}, { copies: [], others, open: { ...open, trouble: 'Файл кампании «Башня» повреждён.' } });
  expect(words(await both.read())).toContain('|Открыта была «Башня». Файл кампании «Башня» повреждён.|Копий кампании «Склеп» нет. Начать её заново?');
});

it('a copy opens the campaign it belongs to, not the one that was open', async () => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'Чужая кампания ')), file = join(dir.path, 'rehearsal.sqlite');
  onTestFinished(() => dir.remove());
  const game = await battle({ path: file });
  expect((await savesOf(game)({ kind: 'save', name: 'До беды' })).statusCode).toBe(200);
  expect((await game.app.inject({ method: 'POST', url: '/api/table/campaigns', payload: { kind: 'create', name: 'Башня', rules: '' },
    headers: { authorization: 'Bearer ' + game.key, 'if-match': String(game.gm.view.campaign.version) } })).statusCode).toBe(204);
  await game.app.close();
  expect(activeGame(file).name).toBe('Башня');
  const data = readFileSync(file);
  writeFileSync(file, data.fill(0, data.length / 2));
  const retry = vi.fn(async () => {});
  const { origin, close } = await createRepair({ port: 0, hosts: ['127.0.0.1'], home: dir.path, retry,
    trouble: { kind: 'damaged', game: 'home', file, message: 'Файл повреждён.' } });
  onTestFinished(close);
  const html = await vi.waitFor(async () => {
    const html = await (await fetch(origin + '/gm')).text();
    expect(acts(html)).toContain('copy');
    return html;
  }, { timeout: 30_000, interval: 300 });
  expect(words(html)).toContain('|Открыта была «Башня», её файл цел.|Есть копия первой кампании от ');
  expect((await fetch(origin + '/api/repair', { method: 'POST', headers: { origin },
    body: JSON.stringify({ key: keyOf(html), act: 'copy', id: /data-act="copy" data-id="(\w+)"/.exec(html)[1] }) })).status).toBe(202);
  await vi.waitFor(() => expect(retry).toHaveBeenCalledOnce(), { timeout: 30_000 });
  expect(activeGame(file).id).toBe('home');
}, 90_000);

it('names are only text', async () => {
  const bad = '<script>alert(1)</script>"\'&';
  const { read } = await page({ trouble: { ...damaged, message: `Файл кампании «${bad}» повреждён.` } },
    { copies: [copy('a"><b>', noon, { about: { scene: bad, heroes: [{ id: 'm', name: bad }] }, missing: [bad] })], others: [{ id: 'x', name: bad }] });
  const html = await read();
  expect(html).not.toContain('<script>alert');
  expect(html).not.toContain('a"><b>');
  expect(html.match(/<script/g)).toHaveLength(1);
});

it('the whole way: a broken file, the page of the GM, one press, the same round on the table', async () => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'Починка целиком ')), home = dir.path, file = join(home, 'rehearsal.sqlite');
  onTestFinished(() => dir.remove());
  const game = await battle({ path: file });
  await game.turn(game.foe);
  expect((await savesOf(game)({ kind: 'save', name: 'До беды' })).statusCode).toBe(200);
  const { turn, initiative: { round } } = game.gm.view;
  expect(round).toBeGreaterThan(0);
  await game.app.close();
  const data = readFileSync(file);
  writeFileSync(file, data.fill(0, data.length / 2));

  const child = spawn(process.execPath, [join(import.meta.dirname, 'start.mjs'), '--home', home, '--local', '--no-browser', '--port', '0'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = [], closed = once(child, 'close');
  createInterface({ input: child.stdout }).on('line', line => lines.push(line));
  onTestFinished(async () => { child.stdin.destroy(); await closed; });
  await vi.waitFor(() => expect(lines.at(-1)).toContain('Ctrl+C'), { timeout: 60_000 });
  expect(lines[0]).toMatch(/^Стол не открывается\. Файл кампании.* повреждён\.$/);
  // M gives the address by which the same tab comes into the table afterwards.
  child.stdin.write('M\n');
  const link = await vi.waitFor(() => /http\S+\/gm\/open\/\w+/.exec(lines.join('\n'))[0], { timeout: 10_000 });
  const { origin } = new URL(link), pressed = performance.now();
  const html = await vi.waitFor(async () => {
    const html = await (await fetch(link)).text();
    expect(acts(html)).toContain('copy');
    return html;
  }, { timeout: 30_000, interval: 300 });
  expect(words(html)).toContain(', раунд ' + round);
  expect((await fetch(origin + '/api/repair', { method: 'POST', headers: { origin },
    body: JSON.stringify({ key: keyOf(html), act: 'copy', id: /data-id="(\w+)"/.exec(html)[1] }) })).status).toBe(202);
  await vi.waitFor(async () => expect((await fetch(origin + '/api/health')).status).toBe(200), { timeout: 60_000, interval: 300 });
  expect(performance.now() - pressed).toBeLessThan(60_000);
  const ws = new WebSocket(origin.replace('http', 'ws') + '/api/table', { headers: { origin } });
  await once(ws, 'open');
  const view = new Promise(done => ws.addEventListener('message', ({ data }) => { const m = JSON.parse(data); if (m.type === 'view' || m.type === 'reject') done(m.view ?? m); }));
  ws.send(JSON.stringify({ type: 'login', key: new URL(link).pathname.split('/').at(-1) }));
  expect(await view).toMatchObject({ turn, initiative: { round } });
  ws.close();
  expect(readdirSync(join(home, 'damaged'))).toHaveLength(1);
  await vi.waitFor(() => expect(lines.filter(line => line.startsWith('Стол запущен.'))).toHaveLength(1));
}, 240_000);

/** A broken campaign and its copies, with what has happened to the folders since. */
async function unread(happen) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'Копии не читаются ')), home = dir.path, file = join(home, 'rehearsal.sqlite');
  onTestFinished(() => dir.remove());
  const game = await battle({ path: file });
  expect((await savesOf(game)({ kind: 'save', name: 'До беды' })).statusCode).toBe(200);
  await game.app.close();
  const data = readFileSync(file);
  writeFileSync(file, data.fill(0, data.length / 2));
  const settings = JSON.parse(readFileSync(join(home, 'saves.json'), 'utf8')), stick = join(home, 'флешка');
  const second = join(stick, 'DndVtt-автокопии', settings.table, 'home');
  await happen({ own: join(home, 'autosaves/home'), aside: join(home, 'aside'), stick, second,
    choose: () => writeFileSync(join(home, 'saves.json'), JSON.stringify({ ...settings, second: stick })) });
  return page({ home, read: undefined, trouble: { kind: 'damaged', game: 'home', file, message: 'Файл повреждён.' } });
}
const ready = read => vi.waitFor(async () => {
  const html = await read();
  expect(html).not.toContain('Ищем копии…');
  return html;
}, 20_000);

it('a folder that cannot be read is not a folder without copies', async () => {
  const { read, press, fix } = await unread(({ own, aside }) => { renameSync(own, aside); writeFileSync(own, ''); });
  const html = await ready(read);
  expect(html).not.toContain(absent);
  expect(words(html)).toBe('|Файл повреждён.|Не удалось прочитать копии. На месте папки лежит файл.|Попробовать ещё раз|Играть без этих копий|'
    + 'Копии могли остаться в этой папке. Играть можно и без неё: испорченный файл останется в папке damaged. Когда папка снова прочитается, её копии появятся в «Сохранениях».|Начать заново|');
  expect(acts(html)).toEqual(['retry', 'anew']);
  expect(await press({ act: 'copy', id: 'a' })).toBe(409);
  expect(fix).not.toHaveBeenCalled();
}, 60_000);

it('the copies of the second folder are offered when the first one cannot be read', async () => {
  const { read } = await unread(({ own, second, choose }) => {
    choose();
    mkdirSync(dirname(second), { recursive: true });
    renameSync(own, second);
    writeFileSync(own, '');
  });
  const html = await ready(read);
  expect(words(html)).toMatch(/\|Есть копия от .*\|Только во второй папке\|В основной папке могут быть копии новее: на месте папки лежит файл\.\|Продолжить\|Попробовать ещё раз\|/);
  expect(html).not.toContain('Не удалось прочитать');
}, 60_000);

it('a stick that is not there may hold the copies, a folder that has never been does not', async () => {
  const away = await unread(({ own, aside, choose }) => { choose(); renameSync(own, aside); });
  const html = await ready(away.read);
  expect(words(html)).toBe('|Файл повреждён.|Не удалось прочитать копии. Вторая папка недоступна. Вставьте флешку или проверьте диск.|Попробовать ещё раз|Папки больше нет|'
    + 'Копии могли остаться в этой папке. Играть можно и без неё: испорченный файл останется в папке damaged. Когда папка вернётся, её копии появятся в «Сохранениях».|Начать заново|');
  expect(acts(html)).toEqual(['retry', 'anew']);
  // The stick is in its place, and nothing has been copied to it yet.
  const empty = await unread(({ own, aside, second, choose }) => { choose(); renameSync(own, aside); mkdirSync(dirname(second), { recursive: true }); });
  const bare = await ready(empty.read);
  expect(words(bare)).toContain(`|${absent}.`);
  expect(acts(bare)).toEqual(['anew']);
}, 60_000);
