/**
 * Run from the repository root after building @vtt/web.
 *   node spikes/server/capacity-e2e.ts                # one sheet + GM
 *   node spikes/server/capacity-e2e.ts --smoke-tv     # one sheet + display
 *   node spikes/server/capacity-e2e.ts --full         # §13, 11 Chromium contexts
 * The full probe exits with code 1 if either p95 exceeds the threshold.
 * Local browser rendering only. Test the LAN, phones and casting separately.
 */
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { access, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, cpus, freemem, totalmem } from 'node:os';
import { resolve } from 'node:path';
import { chromium, devices, type Browser, type Locator, type Page } from 'playwright';
import sharp from 'sharp';
import { createApp } from '@vtt/server';
import { admitProbe } from './sheet-admission.ts';
import {
  colors, defaultGrid, exampleSpeed, maxAxis, maxGroup, maxHeroes,
  type Cell, type Command, type Response, type Token, type View,
} from '@vtt/shared/table/protocol.ts';
import { DATA, ensureDir } from './paths.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { css, figure } from './find.ts';
import { openTable } from './sheet-page.ts';
import { atTable, battleField, tapField } from './hud.ts';

const mode = process.argv[2] ?? '--smoke';
if (process.argv.length > 3 || !['--smoke', '--smoke-tv', '--full'].includes(mode)) {
  throw Error('Допустим один флаг --smoke, --smoke-tv или --full.');
}
const full = mode === '--full';
const config = {
  players: full ? 8 : 1, gm: mode !== '--smoke-tv', displays: full ? 2 : Number(mode === '--smoke-tv'),
  tokens: full ? 300 : 16, warmup: full ? 8 : 1, moves: full ? 80 : 4, limitMs: 150,
  grid: { ...defaultGrid, cols: 32, rows: 18, cellPx: 32 },
  mobile: { width: 852, height: 393 }, desktop: { width: 1920, height: 1080 }, deviceScaleFactor: 1,
};
const { cols, rows, cellPx } = config.grid;
const root = resolve(process.env.VTT_WEB_DIST ?? resolve(import.meta.dirname, '../dist-web'));
const output = ensureDir(resolve(DATA, 'capacity-e2e'));
const started = new Date().toISOString();
const name = mode.slice(2) + '-' + started.replaceAll(':', '-');
const db = resolve(output, randomUUID() + '.sqlite');
const machine = {
  os: process.platform, node: process.version, cpu: cpus()[0]?.model.trim(), threads: availableParallelism(),
  totalMiB: Math.floor(totalmem() / 2 ** 20), freeMiB: Math.floor(freemem() / 2 ** 20),
};
const privateNote = 'gm-only-' + randomUUID();
let stage = 'проверка конфигурации';
class ProbeError extends Error {}
function check(value: unknown, message: string): asserts value {
  if (!value) throw new ProbeError(message);
}
type Host = Awaited<ReturnType<typeof createApp>>;
type Client = { name: string; page: Page; board: Locator };

// The preparation socket is gone before the GM and displays open. No extra
// observer participates in the measured broadcasts. Use real map and roster APIs.
async function prepare({ app, gm, origin }: Host, join: (code: string) => Promise<void>) {
  stage = 'подготовка поля';
  const socket = new WebSocket(origin.replace('http:', 'ws:') + '/api/table');
  await once(socket, 'open', { signal: AbortSignal.timeout(10_000) });
  function send(cmd: Command) {
    let accepted = false;
    let timeout: NodeJS.Timeout;
    let receive: (event: { data: unknown }) => void;
    return new Promise<View>((resolve, reject) => {
      receive = ({ data }) => {
        const frame: Response = JSON.parse(String(data));
        if (frame.type === 'reject') reject(new ProbeError(cmd.type + ' — ' + frame.reason));
        if (frame.type === 'ack') accepted = true;
        if (accepted && frame.type === 'view') resolve(frame.view);
      };
      timeout = setTimeout(() => reject(new ProbeError('Нет ответа на ' + cmd.type)), 10_000);
      socket.addEventListener('message', receive);
      socket.send(JSON.stringify(cmd));
    }).finally(() => {
      clearTimeout(timeout);
      socket.removeEventListener('message', receive);
    });
  }
  try {
    const image = await sharp({ create: {
      width: cols * cellPx, height: rows * cellPx, channels: 3, background: '#28483b',
    } }).png().toBuffer();
    const map = await app.inject({
      method: 'POST', url: '/api/table/maps', payload: image,
      headers: { authorization: 'Bearer ' + gm, 'content-type': 'application/octet-stream' },
    });
    check(map.statusCode === 200, 'Ошибка импорта синтетической карты');
    let view = await send({ type: 'login', key: gm });
    const context = view.locationId;
    view = await send({ type: 'calibrate', context, asset: map.json().id, revision: view.mapRevision!, grid: config.grid });
    for (const mob of view.tokens.filter(t => t.hidden)) {
      view = await send({ type: 'hide', id: mob.id, context, hidden: false });
    }
    // Заполняем с правого края, оставив слева место для движения игроков.
    const cells = Array.from({ length: cols * rows }, (_, i) => ({ x: cols - 1 - Math.floor(i / rows), y: i % rows }));
    while (view.tokens.length < config.tokens - config.players) {
      const at = cells.find(p => !view.tokens.some(t => t.x === p.x && t.y === p.y));
      check(at && at.x > 4, 'Не осталось места для группы');
      view = await send({
        type: 'add', context, at, name: 'Моб ' + view.tokens.length, hidden: false, color: colors[4],
        speed: exampleSpeed, hp: null, ac: null, note: privateNote,
        count: Math.min(maxGroup, config.tokens - config.players - view.tokens.length),
      });
    }
    // Телефон при входе приближает своего героя. Колонна из восьми выходит
    // за экран. Два ряда по четыре оставляют видимыми все восемь движений.
    const lanes = full ? [2, 4, 6, 8] : [2];
    if (full) for (const x of lanes) {
      view = await send({ type: 'zone', context: view.locationId!, layer: 'entry', on: true,
        mapRevision: view.mapRevision!, shape: { kind: 'rect', points: [{ x, y: 8 }, { x, y: 9 }], radius: 0 } });
    }
    check(view.invite, 'Приглашение недоступно');
    await join(view.invite.slice(-4));
    stage = 'проверка мест за столом';
    view = await send({ type: 'qr', show: false });
    const heroes = view.tokens.filter(t => t.kind === 'hero');
    check(view.displayKey && view.online?.length === config.players && heroes.length === config.players &&
      view.tokens.length === config.tokens && heroes.every(t => lanes.includes(t.x) &&
        !view.tokens.some(other => other.x === t.x + 1 && other.y === t.y)), 'Неверный состав или занята дорожка');
    return { heroes, display: view.displayKey };
  } finally {
    const closed = once(socket, 'close');
    socket.close();
    await closed;
  }
}

async function joinPlayer(page: Page, host: Host, code: string, n: number) {
  const { origin } = host;
  // A legacy sheet: a human wizard, PHB 2014 pp. 29, 173, 189. Distinct IDs for each seat.
  const hero = {
    v: 1, id: 'wizard-' + n, name: 'Игрок ' + n, created: true, raceId: 'human',
    classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
    base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 }, hp: { current: 17 },
  };
  await page.goto(origin + '/sheet/?code=' + code);
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Открыть файл/ }).tap();
  await (await picker).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hero)) });
  await page.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await openTable(page);
  await page.getByTestId(testId('sheet-join')).tap();
  await admitProbe(host, page);
  await atTable(page);
}

type Frame = { input?: number; first: number; arrived: number };
type Sample = { sender: string; ms: Record<string, { first: number; arrived: number }> };

// Instrument the real piece in its own document (or the sheet's shadow root).
// CSS changes the mark of the cell and target style before the token moves. Sample geometry
// during the transition and wait for the next rAF as a conservative paint proxy.
async function arm(client: Client, actor: Token, to: Cell, sender: boolean) {
  const piece = figure(client.board, { id: actor.id });
  await piece.evaluate((el, { x, to, cols, rows, sender, stage }) => {
    const board = el.parentElement!;
    const win = el.ownerDocument.defaultView!;
    const clock = () => performance.timeOrigin + performance.now();
    let input: number | undefined;
    if (sender) {
      el.closest(stage)!.addEventListener('pointerdown', (event: { isTrusted: boolean; timeStamp: number }) => {
        if (event.isTrusted) input = performance.timeOrigin + event.timeStamp;
      }, { capture: true, once: true });
    }
    const measurement = new Promise<Frame | null>(resolve => {
      let first = 0, arrived = false, finished = false;
      const observer = new win.MutationObserver(() => {
        // Every screen writes the cell down on the figure.
        if (el.getAttribute('data-at') !== to.x + ':' + to.y) return;
        observer.disconnect();
        win.requestAnimationFrame(tick);
      });
      function finish(value: Frame | null) {
        finished = true;
        clearTimeout(timer);
        observer.disconnect();
        resolve(value);
      }
      function tick() {
        if (finished) return;
        if (arrived) return finish({ input, first: first || clock(), arrived: clock() });
        const area = board.getBoundingClientRect(), rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
        const root = el.getRootNode();
        if (el.ownerDocument.visibilityState !== 'visible' || !el.contains(root.elementFromPoint(cx, cy))) return finish(null);
        // From the middle of the first cell to the middle of the figure: on the phone it has a margin inside its cell.
        const dx = cx - area.left - area.width / cols / 2, dy = cy - area.top - area.height / rows / 2;
        if (!first && Math.abs(dx - x * area.width / cols) >= 0.5) {
          win.requestAnimationFrame(() => { first = clock(); });
        }
        arrived = Math.abs(dx - to.x * area.width / cols) < 0.05 && Math.abs(dy - to.y * area.height / rows) < 0.05;
        win.requestAnimationFrame(tick);
      }
      const timer = setTimeout(() => finish(null), 10_000);
      observer.observe(el, { attributes: true, attributeFilter: ['data-at'] });
    });
    Reflect.set(globalThis, '__capacityFrame', measurement);
  }, { x: actor.x, to, cols, rows, sender, stage: css('next-field') });
}

async function move(clients: Client[], sender: Client, actor: Token): Promise<Sample> {
  const to = { x: actor.x + (actor.x % 2 ? -1 : 1), y: actor.y };
  // Wait for the full-screen map to settle before timing the tap: on the battle screen it is the whole order.
  await figure(sender.board, { id: actor.id }).evaluate(async el => {
    const doc = el.ownerDocument, win = doc.defaultView!;
    await new Promise<void>(done => win.requestAnimationFrame(() => win.requestAnimationFrame(() => done())));
  });
  await Promise.all(clients.map(client => arm(client, actor, to, client === sender)));
  await tapField(sender.page, to, { cols, rows });
  const frames = await Promise.all(clients.map(async client => {
    const frame: Frame | null = await client.page.evaluate(() => Reflect.get(globalThis, '__capacityFrame'));
    check(frame, client.name + ' — фигура вне видимости или не достигла клетки');
    return frame;
  }));
  const start = frames[clients.indexOf(sender)]!.input;
  check(start, 'Пропущено касание кнопки подтверждения');
  const ms: Sample['ms'] = {};
  clients.forEach(({ name }, i) => {
    const { first, arrived } = frames[i]!;
    check(first >= start && arrived >= first, 'Нарушен порядок отметок времени');
    ms[name] = { first: first - start, arrived: arrived - start };
  });
  actor.x = to.x;
  return { sender: sender.name, ms };
}

const samples: Sample[] = [];
const clients: Client[] = [];
const faults = new Set<string>();
async function run(browser: Browser, host: Host) {
  const { origin } = host;
  async function open(name: string, mobile = false) {
    stage = 'вход ' + name;
    const page = await browser.newPage({
      ...(mobile ? devices['Pixel 7'] : {}), viewport: mobile ? config.mobile : config.desktop,
      deviceScaleFactor: config.deviceScaleFactor, serviceWorkers: 'block',
    });
    page.setDefaultTimeout(15_000);
    await page.route(url => url.origin !== origin, route => {
      faults.add(name + ' — заблокирован внешний запрос');
      return route.abort();
    });
    await page.routeWebSocket(url => url.origin !== origin.replace('http:', 'ws:'), ws => {
      faults.add(name + ' — заблокирован внешний WebSocket');
      return ws.close();
    });
    page.on('pageerror', () => faults.add(name + ' — ошибка приложения'));
    page.on('websocket', ws => {
      ws.on('close', () => faults.add(name + ' — обрыв соединения'));
      ws.on('framereceived', ({ payload }) => {
        const data = payload.toString();
        if (data.startsWith('{"type":"reject"')) faults.add(name + ' — отказ сервера');
        if (name !== 'gm' && (data.includes(privateNote) || data.includes(host.gm))) faults.add(name + ' — приватные данные');
      });
    });
    const board = mobile ? battleField(page) : page.getByTestId(testId(name === 'gm' ? 'next-gm' : 'next-tv')).locator('[data-part=cells]').first();
    clients.push({ name, page, board });
    return page;
  }
  const scene = await prepare(host, async code => {
    for (let i = 1; i <= config.players; i++) await joinPlayer(await open('sheet-' + i, true), host, code, i);
  });
  if (config.gm) await (await open('gm')).goto(host.launch());
  for (let i = 1; i <= config.displays; i++) await (await open('tv-' + i)).goto(origin + '/display#' + scene.display);
  for (const { name, board } of clients) {
    stage = 'поле ' + name;
    // A fully visible element can still sit behind the sheet's sticky controls.
    await board.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    const figures = board.locator('[data-token]');
    await figures.nth(config.tokens - 1).waitFor();
    check(await figures.count() === config.tokens, 'Неверное число фигур');
    await board.getByTestId(testId('map-tile')).first().evaluate(img => img.decode());
  }
  for (let i = 0; i < config.warmup + config.moves; i++) {
    const index = i % config.players;
    stage = 'перемещение ' + (i + 1) + ' от ' + clients[index]!.name;
    const sample = await move(clients, clients[index]!, scene.heroes[index]!);
    await clients[index]!.board.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    check(!faults.size, [...faults].join(', '));
    if (i >= config.warmup) samples.push(sample);
  }
}

function stats(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
  return { count: sorted.length, p95, max: sorted.at(-1), within150ms: p95 <= config.limitMs };
}
function summarize(names: string[]) {
  const metric = (field: 'first' | 'arrived') => stats(samples.map(s => Math.max(...names.map(n => s.ms[n]![field]))));
  return { first: metric('first'), arrived: metric('arrived') };
}

let failure: string | undefined, chromiumVersion: string | undefined;
try {
  check(config.players <= maxHeroes && config.tokens <= Math.min(maxAxis ** 2, cols * rows), 'Превышены пределы сервера');
  if (full) console.log('Перед нагрузкой свободно', machine.freeMiB, 'МиБ ОЗУ, потоков CPU', machine.threads);
  stage = 'готовность spikes/dist-web (сначала выполните lab:build)';
  await access(resolve(root, 'table.html'));
  await access(resolve(root, 'sheet/index.html'));
  stage = 'запуск сервера';
  const host = await createApp({ root, db, port: 0 });
  try {
    stage = 'запуск Chromium';
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH,
      args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    try {
      chromiumVersion = browser.version();
      await run(browser, host);
    } finally { await browser.close(); }
  } finally { await host.app.close(); }
} catch (error) {
  // Never log Playwright errors verbatim. They may contain a launch ticket or room code.
  const line = error instanceof Error && error.stack?.match(/capacity-e2e\.ts:\d+/)?.[0];
  failure = stage + ' — ' + (error instanceof ProbeError ? error.message : line || 'ошибка запуска');
  process.exitCode = 1;
} finally {
  for (const file of [db, db + '-shm', db + '-wal']) await rm(file, { force: true });
}
const names = clients.map(c => c.name);
const slowestPerMove = !failure && summarize(names);
const recipients = failure ? {} : Object.fromEntries(names.map(name => [name, summarize([name])]));
const file = resolve(output, name + '.json');
await writeFile(file, JSON.stringify({
  started, finished: new Date().toISOString(), mode, machine, chromiumVersion, config,
  scope: '127.0.0.1, Chromium headless, isolated /sheet/ profiles, SQLite WAL, synthetic PNG, free movement',
  timing: 'ms from trusted confirmation pointerdown to the rAF after visible displacement >=0.5px and after arrival (nearest-rank p95)',
  failure, slowestPerMove, recipients, samples,
}, null, 2));
console.log('Отчёт', file);
if (failure) console.error(failure);
else if (slowestPerMove) {
  console.table(Object.entries({ ...recipients, slowestPerMove }).map(([client, s]) => ({
    client, count: s.first.count, firstP95ms: s.first.p95.toFixed(1), arrivedP95ms: s.arrived.p95.toFixed(1),
  })));
  const missed = [];
  if (!slowestPerMove.first.within150ms) missed.push('начало движения');
  if (!slowestPerMove.arrived.within150ms) missed.push('прибытие в клетку');
  if (missed.length) {
    console.warn('Дольше 150 мс — ' + missed.join(', ') + (full ? '.' : ' (короткая проверка).'));
    if (full) process.exitCode = 1;
  }
}
