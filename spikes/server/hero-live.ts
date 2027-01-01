/**
 * The living stand of a hero at the table and at home: the real server in a process of its own, a base of its own, and in
 * one browser the GM, the television, two phones of 390 × 844 with the sheet of the table (the SRD alone) and the
 * personal sheets of the players with every book, at an address of their own.
 *
 *   node spikes/server/hero-live.ts          the whole way of today, half a minute. Pictures and files stay in the
 *                                            temporary folder it names, nothing gets into the repository
 *
 * A way of one's own is a script that takes the steps from here:
 *
 *   import * as live from './hero-live.ts';
 *   await live.live(async stand => { await live.makeCampaign(stand, 'Медный берег'); … });
 *
 * The steps:
 *   makeCampaign, makeLocation, curtain   a campaign, a map with walls, enemies and the zone of entry, the curtain
 *   openHome, makeHero, isWhole           a personal sheet, a hero of the 5th level with every field, the proof of «every»
 *   takeToGame, acceptAtHome              «Сохранить в файл» at home and «Заменить» with the file from the table
 *   openPhone, joinByFile, openSheet      a phone at the table comes with the file, turnPhone, enterMap and tapCell are its hands
 *   saveHero                              «Сохранить в файл» at the table
 *   bringByFile                           «Открыть файл» at the table: the window with «Заменить» and «Добавить копией»
 *   writeDiary                            a line into the diary, at home or at the table
 *   callToFight                           the GM calls to a fight, and every phone has the screen of it
 *   startFight, turnOf, strike, endTurn,  the fight, by the buttons of the GM and of the phones. A wound has no button that
 *   wound, answer, endFight               could be pressed quickly, the GM's line sends it
 *   network, restart                      the Wi-Fi of one phone, the table on the same base: closed or without power
 *   shot                                  a picture into the folder of the run
 *   heroIn, lostWords, differences        the hero saved on a page, the words he has lost, what has changed in him
 *   leaks                                 the words that have got to a wrong screen by the socket or by HTTP
 *   asGm                                  any command of the GM that has no step here
 *
 * «Новый уровень» has a way of its own: hero-live-level.ts. A fight over any open window of the sheet: hero-live-windows.ts.
 * Whose words may be said aloud is listed in saidAloud of hero-live-heroes.ts.
 */
import { spawn, fork, type ChildProcess } from 'node:child_process';
import { strict as assert } from 'node:assert';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { gunzipSync, inflateRawSync, inflateSync } from 'node:zlib';
import { chromium, devices, type Browser, type Locator, type Page } from 'playwright';
import sharp from 'sharp';
import { createApp } from '@vtt/server/app.ts';
import { monsterDetails } from '@vtt/server/srd/catalog.ts';
import type { Cell, View } from '@vtt/shared/table/protocol.ts';
import { trialPath } from '@vtt/shared/table/trial.ts';
import { anyOf, find, gridOf } from './find.ts';
import { emptyOnPurpose, liveHeroes, mark, marksOf, saidAloud, type LiveHero } from './hero-live-heroes.ts';
import { Seat } from './seat.ts';
import { TableWatch, type Recipient } from './hero-live-audit.ts';
import { moveDice, prepareDice, serveDice } from './hero-live-dice.ts';
import { addWave, closePrep, edgeAlong, openPrep, layPlace, leadTo, light, makeMob, makePlace, newScene, paint, putMob, raise, wall, type Ambient, type Area, type Edge, type Lamp, type How, type OwnMob, type OwnPlace, wideOf } from './prep-hand.ts';
import { diaryField, heroLabel, openMenu, sheetId, sheetNotice, sheetTab, tableButton } from './sheet-page.ts';

const vtt = resolve(import.meta.dirname, '../..'), sheet = resolve(vtt, '../dnd-sheet');

// ── The programs ──

/** Both are built anew: a stand on yesterday's build would accept yesterday's work. */
async function build(folder: string) {
  // Несколько боёв подряд на одном коде: STAND_BUILD=папка собирает один раз. После правки кода папку удаляют.
  const kept = process.env.STAND_BUILD;
  if (kept && existsSync(join(kept, 'done'))) return { table: join(kept, 'table'), home: join(kept, 'home') };
  if (kept) folder = kept;
  const [code] = await once(spawn(process.execPath, [join(vtt, 'tools/link.mjs'), '--check', '--fresh'], { stdio: ['ignore', 'ignore', 'inherit'] }), 'exit');
  if (code) throw Error('Лист стола собран не из этого кода. Сначала: node tools/link.mjs');
  async function vite(cwd: string, out: string) {
    const job = spawn(process.execPath, [join(cwd, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'],
      { cwd, stdio: ['ignore', 'ignore', 'inherit'] });
    const [code] = await once(job, 'exit');
    if (code) throw Error('Не собирается ' + cwd);
  }
  const table = join(folder, 'table'), home = join(folder, 'home');
  await Promise.all([vite(join(vtt, 'packages/web'), table), vite(sheet, home)]);
  const { sheetFiles }: { sheetFiles(): { files: Map<string, Uint8Array> } } = await import(pathToFileURL(join(vtt, 'tools/windows/sheet.mjs')).href);
  for (const [name, data] of sheetFiles().files) {
    const file = join(table, 'sheet', name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, data);
  }
  if (kept) await writeFile(join(kept, 'done'), '');
  return { table, home };
}

const types: Readonly<Record<string, string>> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.md': 'text/plain' };
/** The personal sheet has an address of its own, like the public page: the browser keeps its heroes apart from the table's. */
async function publish(root: string): Promise<{ page: Server; address: string }> {
  const base = '/dnd-sheet/';
  const page = createServer((request, answer) => void (async () => {
    const path = decodeURIComponent(new URL(request.url!, 'http://home').pathname);
    const file = resolve(root, path.slice(base.length) || 'index.html');
    if (!path.startsWith(base) || !file.startsWith(root + sep) || !existsSync(file)) return void answer.writeHead(404).end();
    answer.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
  })().catch(error => answer.writeHead(500).end(String(error))));
  page.listen(0, '127.0.0.1');
  await once(page, 'listening');
  const at = page.address();
  assert(at && typeof at === 'object');
  return { page, address: 'http://127.0.0.1:' + at.port + base };
}

type Hosting = { root: string; db: string; port: number; /** Чей это компьютер в локальной сети. */ address?: string;
  /** На сколько миллисекунд ушли вперёд часы. */ shift?: number; /** Интернета нет ни у кого. */ offline?: boolean };
type Hosted = { key: string; origin: string };
/** The table lives in a process of its own: a restart leaves nothing in memory, only the base. */
async function host(hosting: Hosting, outside: string[] = []): Promise<{ table: ChildProcess } & Hosted> {
  const table = fork(import.meta.filename, ['--host', JSON.stringify(hosting)], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const hosted = await Promise.race([
    new Promise<Hosted>(done => table.on('message', message => {
      if ('outside' in (message as object)) outside.push((message as { outside: string }).outside); else done(message as Hosted);
    })),
    once(table, 'exit').then(([code]) => { throw Error('Стол не запустился, код ' + code); }),
  ]);
  return { table, ...hosted };
}
async function serve({ root, db, port, address = '127.0.0.1', shift = 0, offline }: Hosting) {
  serveDice(join(dirname(db), 'dice.json'));
  if (shift) moveClock(shift);
  if (offline) stayHome();
  const { app, gm: key, origin } = await createApp({ root, db, port, address });
  const close = async () => { await app.close(); process.exit(0); };
  process.on('message', close);
  // The stand is gone, nobody will ask any more.
  process.on('disconnect', close);
  process.send!({ key, origin } satisfies Hosted);
}

/** Часы этого процесса или этой страницы уходят вперёд. Всё, что меряют промежутками, идёт как шло. */
function moveClock(shift: number) {
  const real = Date, now = () => real.now() + shift;
  globalThis.Date = new Proxy(real, {
    construct: (made, args) => Reflect.construct(made, args.length ? args : [now()]) as Date,
    apply: made => new made(now()).toString(),
    get: (made, key) => key === 'now' ? now : Reflect.get(made, key),
  });
}
const localHost = /^(?:127\.|localhost$|\[?::1\]?$)/;
/** Стол не выходит в интернет: чужой адрес отвечает отказом, как без сети, а попытка записана. */
function stayHome() {
  const { connect } = Socket.prototype;
  Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
    const [first] = args.flat() as { host?: string; path?: string }[], host = typeof first === 'object' && first ? first.path ? undefined : first.host : typeof args[1] === 'string' ? args[1] : undefined;
    if (host === undefined || localHost.test(host)) return Reflect.apply(connect, this, args) as Socket;
    process.send!({ outside: 'Стол: ' + host });
    process.nextTick(() => this.destroy(Object.assign(Error('Интернета нет: ' + host), { code: 'ENETUNREACH' })));
    return this;
  } as typeof connect;
}

// ── What a screen hears ──

/** The words of the owners in this string, also in what is packed inside it: gzip or deflate in base64. */
export function wordsIn(text: string): string[] {
  const found = marksOf(text);
  for (const [packed] of text.matchAll(/[A-Za-z0-9+/_-]{80,}={0,2}/g)) {
    const bytes = Buffer.from(packed, 'base64');
    for (const open of [(b: Buffer) => b, gunzipSync, inflateSync, inflateRawSync]) {
      try { found.push(...marksOf(open(bytes).toString('utf8'))); } catch { /* It is not packed that way. */ }
    }
  }
  return found;
}
export function* stringsIn(value: unknown, path = ''): Generator<[string, string]> {
  if (typeof value === 'string') yield [path, value];
  else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) yield* stringsIn(inner, path + '/' + key);
}

/** Everything that came to a screen by the socket and by HTTP. The words are looked for on the way: nobody keeps the whole evening. */
export class Ear {
  /** Sockets open now, what has come by them, and the answers read. */
  sockets = 0; frames = 0; views = 0; answers = 0;
  /** При остановке сервера в пути ещё может быть сообщение с прежнего соединения. */
  opened = 0; viewedOn = 0;
  /** Последнее, чем стол ответил кроме самого вида. */
  said = '';
  /** Последняя команда с этого экрана. */
  sent = '';
  view?: View;
  /** The last blow or spell. The view names it once. */
  outcome?: NonNullable<View['outcome']>;
  /** The word and every place it has been heard in. Numbers and ids in the places are #. */
  readonly words = new Map<string, Set<string>>();
  readonly names = new Set<string>();
  /** Answers whose body the browser has not given. Silence about them would look like a clean result. */
  readonly missed: string[] = [];

  readonly #reading = new Set<Promise<void>>();
  async settled() {
    while (this.#reading.size) await Promise.all(this.#reading);
  }

  /** Адрес стола. У другого компьютера он другой. */
  own: string;
  constructor(page: Page, own: string, files: string, heroes: readonly LiveHero[], watch?: TableWatch) {
    this.own = own;
    const hear = (text: string, where: string) => {
      for (const { name } of heroes) if (text.includes(name)) this.names.add(name);
      const place = where.replace(/\/(?:\d+|[\da-f]{8}-[\da-f-]{27})(?=\/|$)/g, '/#');
      for (const word of wordsIn(text)) this.words.set(word, (this.words.get(word) ?? new Set()).add(place));
    };
    page.on('websocket', socket => {
      // «Испытать» играет на своём столе внутри экрана мастера. Кампании это не касается, а у игроков пробы не бывает.
      if (new URL(socket.url()).pathname.startsWith(trialPath)) {
        if (watch && !watch.master) watch.problems.add('пробный бой мастера');
        return;
      }
      const connection = ++this.opened;
      this.sockets++;
      if (watch) watch.connections++;
      socket.on('close', () => this.sockets--);
      socket.on('framesent', ({ payload }) => { this.sent = payload.toString().slice(0, 300); });
      socket.on('framereceived', ({ payload }) => {
        this.frames++;
        const message = JSON.parse(payload.toString());
        watch?.frame(message);
        for (const [path, text] of stringsIn(message)) hear(text, message.type + path);
        if (message.type !== 'view') { this.said = JSON.stringify(message).slice(0, 200); return; }
        this.viewedOn = connection;
        this.views++;
        this.view = message.view;
        this.outcome = message.view.outcome ?? this.outcome;
      });
    });
    page.on('response', answer => {
      const { origin, pathname } = new URL(answer.url()), status = answer.status(), said = answer.request().method() + ' ' + pathname;
      if (origin !== this.own) return;
      const headers = answer.headers();
      if (watch) {
        watch.http++;
        hear(answer.url() + ' ' + JSON.stringify(headers), 'HTTP ' + said);
      }
      // В репетиции читаем и начальный документ. Отдельно считаем файлы сборки, картинки и ответы без тела.
      const program = !pathname.startsWith('/api/') && (watch
        ? !!extname(pathname) && existsSync(join(files, pathname))
        : !extname(pathname) || existsSync(join(files, pathname)));
      if (program || status === 204 || status >= 300 && status < 400 || headers['content-type']?.startsWith('image/')) {
        if (watch) watch.assets++;
        return;
      }
      this.answers++;
      const read = answer.body().then(bytes => {
        const text = bytes.toString('utf8');
        hear(text, said);
        watch?.body(pathname, status, text);
      }).catch(() => {
        // Ответ, который экран мастера сам бросил на полпути, уйдя со страницы: от мастера секретов нет. У игроков и ТВ такого не прощаем.
        if (!watch?.master || !answer.request().failure()) this.missed.push(said);
      });
      this.#reading.add(read);
      void read.then(() => this.#reading.delete(read));
    });
  }
}

// ── The stand ──

export interface Screen { readonly name: string; readonly page: Page; readonly ear: Ear }
/** A phone at the table. Its owner may hear his own words, everybody else may not. */
export interface Phone extends Screen { readonly owner: LiveHero }
export interface Home { readonly name: string; readonly page: Page; readonly owner: LiveHero }
/** What every page needs to know about the run. */
interface Run {
  /** Everything of this run: pictures in shots, the files of the heroes in files. */
  readonly folder: string; readonly shots: string;
  /** Адрес и ключ мастера: на другом компьютере они свои. */ origin: string; key: string; /** Папка данных нынешнего компьютера. */ base: string;
  /** Интернета нет, и кто всё-таки просился наружу. */ readonly offline: boolean; readonly outside: string[];
  /** На сколько ушли вперёд часы стола. */ shift: number; readonly homeAddress: string; readonly programs: { table: string; home: string };
  readonly browser: Browser; readonly heroes: { readonly mira: LiveHero; readonly lev: LiveHero };
  readonly phones: Phone[]; readonly homes: Home[];
  readonly watched?: Array<{ name: string; ear: Ear; watch: TableWatch }>;
  /** Errors of the pages, from every screen. */
  readonly errors: string[];
  /** What a browser has written as an error into its console. A cut line of a phone writes there on purpose. */
  readonly noise: string[];
  /** How many pictures and files there are: the numbers in their names tell the order. */
  readonly count: { shots: number; files: number };
}
export interface Stand extends Run {
  readonly gm: Screen; readonly tv: Screen;
  /** The process of the table. A restart puts another one here. */
  readonly server: { table: ChildProcess };
  close(): Promise<void>;
}

const upright = { width: 390, height: 844 }, lying = { width: 844, height: 390 };
const handheld = { ...devices['Pixel 7'], viewport: upright, screen: upright, deviceScaleFactor: 2 };

async function openPage(run: Run, name: string, options: Parameters<Browser['newPage']>[0]): Promise<Page> {
  // Анимации смотрят отдельной короткой сценой, в боях они выключены.
  const page = await run.browser.newPage({ ...options, reducedMotion: process.env.DND_MOTION ? 'no-preference' : 'reduce' });
  page.setDefaultTimeout(15_000);
  page.on('request', request => {
    const { protocol, hostname, host } = new URL(request.url());
    if (/^(?:http|ws)s?:$/.test(protocol) && !localHost.test(hostname)) run.outside.push(`${name}: ${host}`);
  });
  page.on('pageerror', error => run.errors.push(name + ': ' + error.message));
  page.on('console', message => {
    const { url } = message.location(), text = message.text();
    if (message.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_(?:REFUSED|RESET|CLOSED)|WebSocket connection to/.test(text)) run.noise.push(`${name}: ${text.slice(0, 200)}${url && /Failed to load/.test(text) ? ' ' + new URL(url, run.origin).pathname : ''}`);
  });
  // Files are downloaded: the window «Поделиться» of the system cannot be reached from here.
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false }));
  return page;
}
/** A page of the table. At a real table it is plain HTTP, and a browser gives such a page no service worker. */
async function openScreen(run: Run, name: string, options: Parameters<Browser['newPage']>[0], recipient: Recipient): Promise<Screen> {
  const page = await openPage(run, name, { ...options, serviceWorkers: 'block' });
  await page.addInitScript(() => { delete (Navigator.prototype as { serviceWorker?: unknown }).serviceWorker; });
  const watch = run.watched && new TableWatch(recipient);
  if (watch) for (const former of run.watched!) watch.after(former.watch);
  const ear = new Ear(page, run.origin, run.programs.table, Object.values(run.heroes), watch);
  if (watch) run.watched!.push({ name, ear, watch });
  return { name, page, ear };
}

const prefix = 'vtt-hero-live-';
/** Стенд открывает только run/fight.mjs: он сверяет сценарий, занимает машину и пишет журнал. */
function launched() {
  if (process.env.DND_FIGHT === String(process.ppid)) return;
  console.error('СТОП: живую сцену запускает только node run/fight.mjs <дорожка> <сцена> "зачем". Браузер не открыт.');
  process.exit(2);
}
/** Короткая сцена доиграна: дальше полный бой не нужен. */
export class ShortDone extends Error {}
export async function openStand(options: { portraits?: boolean; audit?: boolean; offline?: boolean } = {}): Promise<Stand> {
  launched();
  const watched: Run['watched'] = options.audit ? [] : undefined;
  // A run that has been stopped by force leaves its builds, a hundred megabytes of them.
  for (const old of await readdir(tmpdir())) {
    const path = join(tmpdir(), old);
    // Another run may clear up its own in the same second.
    const made = old.startsWith(prefix) && await stat(path).catch(() => undefined);
    if (made && Date.now() - made.mtimeMs > 24 * 3600_000) await rm(path, { recursive: true, force: true });
  }
  const folder = await mkdtemp(join(tmpdir(), prefix)), shots = join(folder, 'shots');
  for (const part of ['shots', 'files', 'base']) await mkdir(join(folder, part));
  const undo = [async () => { for (const part of ['table', 'home', ...(await readdir(folder)).filter(name => name.startsWith('base'))]) await rm(join(folder, part), { recursive: true, force: true }); }];
  async function close() {
    for (const step of undo.splice(0).reverse()) await step().catch(error => console.error(error));
  }
  try {
    const [programs, heroes] = await Promise.all([build(folder), liveHeroes(options)]);
    const { page: homes, address: homeAddress } = await publish(programs.home);
    undo.push(async () => { homes.closeAllConnections(); homes.close(); });
    prepareDice(join(folder, 'base/dice.json'));
    const base = join(folder, 'base'), offline = !!options.offline, outside: string[] = [];
    const { table, key, origin } = await host({ root: programs.table, db: join(base, 'table.sqlite'), port: 0, offline }, outside), server = { table };
    undo.push(() => stop(server.table));
    const executablePath = process.env.CHROMIUM_PATH ?? ['/usr/bin/google-chrome', '/opt/pw-browsers/chromium'].find(existsSync);
    const browser = await chromium.launch({ executablePath, ...(offline && { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.*, EXCLUDE localhost'] }) });
    undo.push(() => browser.close());
    const run: Run = { folder, shots, origin, key, base, offline, outside, shift: 0, homeAddress, programs, browser, heroes, watched, phones: [], homes: [], errors: [], noise: [], count: { shots: 0, files: 0 } };
    const gm = await openScreen(run, 'ГМ', { viewport: { width: 1600, height: 900 } }, 'gm');
    await gm.page.goto(origin + '/gm#' + key);
    await find(gm.page, 'next-gm').waitFor();
    const tv = await openScreen(run, 'ТВ', { viewport: { width: 1920, height: 1080 } }, 'tv');
    const stand = { ...run, gm, tv, server, close: async () => {
      try { await checkTraffic(run); } finally { await close(); }
    } };
    await openTv(stand);
    return stand;
  } catch (error) {
    await close();
    throw error;
  }
}
async function checkTraffic(run: Run) {
  if (!run.watched) return;
  const done = await Promise.allSettled(run.watched.splice(0).map(({ watch, ear, name }) => watch.finish(name, ear)));
  const failed = done.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
  if (failed.length) throw new AggregateError(failed, 'Перехват при репетиции');
}

/** Opens the stand, goes the way and clears up. A failure leaves a picture of every screen. With portraits the heroes have
 * faces: only for the check that a portrait arrives, never for photographs. */
export async function live(way: (stand: Stand) => Promise<void>, options?: Parameters<typeof openStand>[0]) {
  const stand = await openStand(options);
  try {
    await way(stand).catch(error => { if (!(error instanceof ShortDone)) throw error; });
    await checkTraffic(stand);
    assert.deepEqual(stand.errors, [], 'Ошибки на страницах');
  } catch (error) {
    for (const screen of [stand.gm, stand.tv, ...stand.phones, ...stand.homes]) await shot(stand, screen, 'сбой').catch(() => {});
    if (stand.errors.length) console.error('Ошибки на страницах: ' + stand.errors.join('\n'));
    await checkTraffic(stand).catch(problem => console.error(problem));
    throw error;
  } finally {
    await stand.close();
    console.log('Снимки и файлы: ' + stand.folder);
  }
}

/** Waits for what no single element of a page can tell. */
export async function until<T>(what: string, ready: () => T | Promise<T>, limit = 15_000): Promise<Exclude<T, null | undefined | false>> {
  for (const end = Date.now() + limit; ;) {
    const value = await ready();
    if (value) return value as Exclude<T, null | undefined | false>;
    if (Date.now() > end) throw Error('Не дождались: ' + what);
    await new Promise(done => setTimeout(done, 50));
  }
}

/** The GM's line for what the screen has no button for, or what is long to do by hand: enemies, the zone, a wound. */
export async function asGm<T>(stand: Stand, run: (gm: Seat) => Promise<T>): Promise<T> {
  const gm = new Seat(stand.origin);
  try {
    await gm.send({ type: 'login', key: stand.key });
    return await run(gm);
  } finally { gm.close(); }
}

const order = (n: number) => String(n).padStart(2, '0');
/** A picture into the folder of the run. */
export async function shot(stand: Stand, { name: screen, page }: Pick<Screen, 'name' | 'page'>, name: string): Promise<string> {
  const path = join(stand.shots, `${order(++stand.count.shots)} ${screen}. ${name}.png`);
  await page.screenshot({ path, animations: 'disabled' });
  return path;
}

/** The GM opens a campaign of his own. The television has an address for each of them. */
export async function makeCampaign(stand: Stand, name: string) {
  // Предложение хранить копии на втором диске есть только у Windows и ложится на кнопки.
  await stand.gm.page.addLocatorHandler(find(stand.gm.page, 'saves-offer'), async offer => { await offer.getByRole('button', { name: 'Спросить в другой раз' }).click(); });
  const { gm } = stand;
  await part(gm.page, 'table-menu').click();
  await part(gm.page, 'table-campaigns').click();
  await find(gm.page, 'campaign-create').click();
  await find(gm.page, 'campaign-name').fill(name);
  await find(gm.page, 'campaign-save').click();
  await until('кампания открыта', () => gm.ear.view!.campaign?.name === name);
  await openTv(stand);
}
export async function openTv({ gm, tv, origin }: Stand) {
  const before = tv.ear.views;
  // Only the part after # differs, and that alone would not open the page anew.
  await tv.page.goto('about:blank');
  await tv.page.goto(origin + '/display#' + gm.ear.view!.displayKey);
  await until('ТВ открыт', () => tv.ear.views > before);
}

/** Files of the campaigns between the pieces of the simulation. They stay on this computer. */
const simFolder = join(vtt.replace(/[\\/]\.work[\\/]lanes[\\/].*$/, '').replace(/[\\/]dnd-vtt$/, ''), '.work', 'sim');
export const simFile = (name: string) => join(simFolder, name);
const campaigns = async (page: Page) => {
  await part(page, 'table-menu').click();
  await part(page, 'table-campaigns').click();
  await find(page, 'campaign-create').waitFor();
};
/** The end of a piece: the GM saves the game, the campaign goes into a file, and so do his own mobs. Returns the path. */
export async function saveCampaign(stand: Stand, name: string): Promise<string> {
  const { page } = stand.gm, path = simFile(name + '.zip');
  await mkdir(simFolder, { recursive: true });
  await find(page, 'saves-open').first().click();
  await find(page, 'saves-name').fill(name);
  await find(page, 'saves-now').click();
  await find(page, 'saves-window').locator('[data-kind=own]').first().waitFor();
  await page.keyboard.press('Escape');
  await find(page, 'saves-window').waitFor({ state: 'detached' });
  await campaigns(page);
  const [zip] = await Promise.all([page.waitForEvent('download'), find(page, 'campaign-export').click()]);
  await zip.saveAs(path);
  await page.keyboard.press('Escape');
  await openPrep(stand, 'mobs');
  const all = part(page, 'save-all');
  await find(page, 'prep-new-mob').waitFor();
  if (await all.isVisible()) { const [mobs] = await Promise.all([page.waitForEvent('download'), all.click()]); await mobs.saveAs(mobsBeside(path)); }
  await closePrep(stand);
  return path;
}
const mobsBeside = (path: string) => path.replace(/\.zip$/, '.мобы.json');
/** The beginning of a piece: the GM takes the file of the former one, and his mobs if there are any. */
export async function openCampaign(stand: Stand, path: string) {
  const { gm } = stand, { page } = gm, known = new Set(gm.ear.view!.campaigns?.map(one => one.id)), was = gm.ear.view!.campaign?.id;
  await page.addLocatorHandler(find(page, 'saves-offer'), async offer => { await offer.getByRole('button', { name: 'Спросить в другой раз' }).click(); });
  await campaigns(page);
  await find(page, 'campaign-import').setInputFiles(path);
  const made = await until('кампания из файла в списке', () => gm.ear.view!.campaigns?.find(one => !known.has(one.id)), 60_000);
  if (gm.ear.view!.campaign?.id === was) {
    await find(page, 'campaign-select').filter({ hasText: made.name }).last().click();
    await find(page, 'campaign-confirm').click();
  }
  await until('кампания из файла открыта', () => gm.ear.view!.campaign?.id === made.id);
  await openTv(stand);
  if (!existsSync(mobsBeside(path))) return;
  await openPrep(stand, 'mobs');
  await find(page, 'prep-mob-file').setInputFiles(mobsBeside(path));
  await part(page, 'file-done').waitFor();
  await closePrep(stand);
}
/** A player whose hero has come with the file sits down again. The nickname he once gave opens the hero from any phone,
 * a hero without one is free: then the player gives his nickname now. */
export async function returnHero(stand: Stand, owner: LiveHero): Promise<Phone> {
  const phone = await openPhone(stand, owner), { page } = phone, view = stand.gm.ear.view!;
  const { id } = view.tokens.find(token => token.kind === 'hero' && token.name === owner.name) ?? {}, known = Object.values(view.lobby?.nicknames ?? {}).includes(owner.key);
  const mine = find(page, 'return-choice').filter({ hasText: owner.name }).first();
  if (known) {
    await find(page, 'game-return').tap();
    await find(page, 'return-name').fill(owner.key);
    await find(page, 'return-confirm').tap();
    await until('герой найден по нику', async () => phone.ear.view?.self || await mine.isVisible());
    if (await mine.isVisible()) await mine.tap();
  } else {
    await find(page, 'game-borrow').tap();
    await mine.waitFor();
    await find(page, 'return-owner').fill(owner.key);
    await mine.tap();
  }
  await until(owner.name + ' снова за столом', () => phone.ear.view?.self && (!id || phone.ear.view.self === id));
  return phone;
}

const part = (page: Page, name: string) => page.locator(`[data-part=${name}]`);
export interface Place extends Ground {
  name: string; cols: number; rows: number; walls?: Cell[][]; entry?: [Cell, Cell];
  /** A kind of the bestiary or the name of a mob from own. How he stands: hidden, «???», on whose side, in which wave. */
  enemies?: (readonly [kind: string, at: Cell, how?: How])[];
  /** When the waves come: the number of a round, null for the button of the GM. */
  waves?: readonly (number | null)[];
  /** The GM's own mobs, made in the constructor before the scene. */
  own?: readonly OwnMob[];
  /** No map at all, a bare grid. Its size is the one of the table, and the walls are drawn by hand. */
  bare?: true;
}
/** What lies on the field besides the walls of the file. */
export interface Ground {
  heights?: readonly (readonly [Area, number, Edge?])[]; /** Another edge along the border of the cells: a ladder, a steep side. */ edges?: readonly (readonly [Area, Edge])[];
  /** Drawn by hand over the walls of the file. */ doors?: readonly (readonly [Area, secret?: 'secret'])[]; windows?: readonly Area[];
  rough?: readonly Area[]; cover?: readonly Area[];
  /** Places of the table by their word or the GM's own by their name. */
  places?: readonly (readonly [string | OwnPlace, Area, secret?: 'secret'])[];
  ambient?: Ambient; lamps?: readonly Lamp[];
  /** The whole map is closed, these parts are open. */
  open?: readonly Area[];
}
/** The GM prepares a location with the mouse, on the screens of the preparation: a Universal VTT file with walls, the ground,
 * the zone of entry and the mobs, his own ones too. shown: the players see it at once. */
export async function makeLocation(stand: Stand, place: Place, shown = false) {
  const { gm } = stand, { name, entry, enemies = [], waves = [], own = [] } = place;
  for (const mob of own) await makeMob(stand, mob);
  const id = await newScene(stand, name, place.bare ? undefined : { name: name + '.dd2vtt', mimeType: 'application/json', buffer: await drawnMap(place) });
  if (place.bare) for (const [from, to] of place.walls ?? []) await wall(stand, [from!, to!]);
  await layGround(stand, place);
  if (entry) await paint(stand, 'entry', entry);
  for (const round of waves) await addWave(stand, round);
  for (const [kind, at, how] of enemies) await putMob(stand, kind, at, { size: wideOf(kind, own), ...how });
  await closePrep(stand);
  if (shown) { await leadTo(stand, name, 'show'); await until('локация показана', () => gm.ear.view!.activeId === id); }
  return id;
}
/** The ground of the scene that is open in the editor. */
export async function layGround(stand: Stand, { heights = [], edges = [], doors = [], windows = [], rough = [], cover = [], places = [], ambient, lamps = [], open }: Ground) {
  for (const [area, feet, edge] of heights) await raise(stand, area, feet, edge);
  for (const [line, edge] of edges) await edgeAlong(stand, line, edge);
  for (const [line, secret] of doors) await wall(stand, line, 'door', !!secret);
  for (const line of windows) await wall(stand, line, 'window');
  for (const area of rough) await paint(stand, 'rough', area);
  for (const area of cover) await paint(stand, 'cover', area);
  for (const [what, area, secret] of places) {
    if (typeof what === 'object') await makePlace(stand, what);
    await layPlace(stand, typeof what === 'string' ? what : what.name, area, !!secret);
  }
  if (ambient || lamps.length) await light(stand, ambient, lamps);
  if (open) {
    await paint(stand, 'fog', 'all', false);
    for (const area of open) await paint(stand, 'fog', area, true);
  }
}
/** Drawn here: a map of somebody else would not get into the repository. */
export async function drawnMap(place: Pick<Place, 'cols' | 'rows' | 'walls'>): Promise<Buffer> {
  const { cols, rows, walls = [] } = place;
  return Buffer.from(JSON.stringify({ format: .3, image: (await drawnPicture(place)).toString('base64'), line_of_sight: walls,
    resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: cols, y: rows }, pixels_per_grid: 64 } }));
}
/** The picture alone: neither walls nor a grid come with it. */
export async function drawnPicture({ cols, rows, walls = [] }: Pick<Place, 'cols' | 'rows' | 'walls'>): Promise<Buffer> {
  const cell = 64, width = cols * cell, height = rows * cell, spots: string[] = [];
  for (let i = 0; i < cols * rows / 3; i++) {
    const x = (i * 7919) % width, y = (i * 6007) % height, tone = ['#5c7a52', '#4d6a47', '#6d8a5c'][i % 3];
    spots.push(`<ellipse cx="${x}" cy="${y}" rx="${28 + i % 5 * 12}" ry="${16 + i % 4 * 9}" fill="${tone}" opacity=".45"/>`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#567350"/>${spots.join('')}
    <path d="M0 ${height * .55}Q${width / 2} ${height * .3} ${width} ${height * .6}" fill="none" stroke="#a58d63" stroke-width="${cell * 1.6}" opacity=".8"/>
    ${walls.map(line => `<path d="M${line.map(({ x, y }) => x * cell + ' ' + y * cell).join('L')}" fill="none" stroke="#403a35" stroke-width="16"/>`).join('')}</svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 85 }).toBuffer();
}

// ── At home ──

/** The personal sheet with every book, on a phone of its own. One player, one sheet. */
export async function openHome(stand: Stand, owner: LiveHero, name = 'Дома, ' + owner.name): Promise<Home> {
  const home = { name, page: await openPage(stand, name, handheld), owner };
  stand.homes.push(home);
  await home.page.goto(stand.homeAddress);
  return home;
}
/** The hero appears at home whole: his personal file fills in every field at once. Nobody types forty of them by hand. */
export async function makeHero({ page, owner }: Home) {
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Открыть файл/ }).tap();
  await (await picker).setFiles({ name: owner.name + '.json', mimeType: 'application/json', buffer: Buffer.from(owner.text) });
  await sheetNotice(page).getByRole('button', { name: 'Скрыть', exact: true }).tap();
  assert.deepEqual(lostWords(owner, await heroIn(page, owner.name)), [], 'Личный лист сразу потерял слова героя ' + owner.name);
}
export type SavedHero = Record<string, unknown> & { id: string; name: string };
/** The hero as this browser keeps him. */
export async function heroIn(page: Page, name: string): Promise<SavedHero> {
  const saved = await page.evaluate(() => localStorage.getItem('dnd-sheet-v1'));
  const heroes = Object.values((JSON.parse(saved ?? '{}').state?.chars ?? {}) as Record<string, SavedHero>).filter(hero => hero.name === name);
  assert.equal(heroes.length, 1, `Героев «${name}» в этом браузере: ${heroes.length}`);
  return heroes[0]!;
}

/** The words of the owner that this state of the hero no longer has. */
export function lostWords({ marks }: LiveHero, now: SavedHero): string[] {
  const left = new Set(marksOf(now));
  return marks.filter(word => !left.has(word));
}
/** Does the hero carry everything a hero can carry? Asks the sheet itself, so a new field of his does not slip by. */
export async function isWhole(hero: SavedHero) {
  const { heroFields, itemFields, textParts } = await import(pathToFileURL(join(sheet, 'src/state/heroFields.ts')).href) as
    { heroFields: Record<string, { goes: string }>; itemFields: object; textParts: Record<string, object> };
  const blank = (value: unknown): boolean => value === undefined || value === null || value === '' || value === 0 || value === false
    || typeof value === 'object' && Object.values(value).every(blank);
  const things = hero.inventory as Record<string, unknown>[];
  const missing = [
    ...Object.keys(heroFields).filter(field => heroFields[field]!.goes === 'file' && blank(hero[field])),
    ...Object.keys(itemFields).filter(field => things.every(thing => blank(thing[field]))).map(field => 'inventory.' + field),
    ...Object.entries(textParts).flatMap(([group, parts]) => Object.keys(parts).filter(part => blank((hero[group] as SavedHero)[part])).map(part => group + '.' + part)),
  ];
  assert.deepEqual(missing.filter(field => !(field in emptyOnPurpose)), [], 'У героя остались пустые поля');
}
/** Where two states of a hero differ. The clock, the books and the marks of files change by themselves. */
export function differences(before: unknown, after: unknown, path = ''): string[] {
  if (before === after || /^\.(?:updatedAt|supplement|transferId)$/.test(path)) return [];
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') {
    const short = (value: unknown) => (JSON.stringify(value) ?? 'нет').slice(0, 80);
    return [`${path.slice(1)}: ${short(before)} → ${short(after)}`];
  }
  const [a, b] = [before, after] as Record<string, unknown>[];
  return [...new Set([...Object.keys(a!), ...Object.keys(b!)])].flatMap(key => differences(a![key], b![key], path + '.' + key));
}

export interface SavedFile { name: string; path: string; text: string }
/** Files stay in the folder of the run: any of them can be opened and read afterwards. */
async function saved(stand: Stand, page: Page, act: () => Promise<unknown>): Promise<SavedFile> {
  const [download] = await Promise.all([page.waitForEvent('download'), act()]), name = download.suggestedFilename();
  const path = join(stand.folder, 'files', order(++stand.count.files) + ' ' + name);
  await download.saveAs(path);
  return { name, path, text: await readFile(path, 'utf8') };
}

/** «Сохранить в файл» in the menu of the open hero, at home and at the table. */
export async function takeToGame(stand: Stand, { page, owner }: Home | Phone): Promise<SavedFile> {
  await openMenu(page);
  const file = await saved(stand, page, () => page.getByTestId(sheetId('hero-save')).tap());
  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).tap();
  assert.equal(JSON.parse(file.text).character.name, owner.name);
  return file;
}
/** «Открыть файл» with the file of the table: the hero is here already, so he is replaced. */
export async function acceptAtHome({ page }: Home, file: SavedFile) {
  await openMenu(page);
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Открыть файл/ }).tap();
  await (await picker).setFiles(file.path);
  const card = page.getByTestId(sheetId('hero-file-card'));
  await card.waitFor();
  await page.getByTestId(sheetId('hero-replace')).tap();
  await card.waitFor({ state: 'detached' });
}

// ── At the table ──

/** A phone comes by the code of the table. code: '', the player will type it. The sheet it opens is the one with the SRD alone. */
export async function openPhone(stand: Stand, owner: LiveHero, name = 'Телефон, ' + owner.name, code = codeOf(stand)): Promise<Phone> {
  const phone = { ...await openScreen(stand, name, handheld, owner), owner };
  stand.phones.push(phone);
  await phone.page.goto(stand.origin + '/sheet/' + (code && '?code=' + code));
  await find(phone.page, 'game-import').waitFor();
  return phone;
}
/** A hero without a sheet: a name and a speed, and he is on the map. */
export async function openGuest(stand: Stand, name: string): Promise<Phone> {
  const phone = { ...await openScreen(stand, 'Гость, ' + name, handheld, 'guest'), owner: { key: 'guest', name, marks: [], text: '' } }, { page } = phone;
  await page.goto(stand.origin + '/play');
  await find(page, 'return-code').fill(codeOf(stand));
  await find(page, 'figure-form-name').fill(name);
  await find(page, 'figure-form-speed').fill('30');
  await find(page, 'figure-form-save').tap();
  await until('гость за столом', () => stand.gm.ear.view!.tokens.some(token => token.name === name));
  return phone;
}
const codeOf = (stand: Stand) => stand.gm.ear.view!.invite!.slice(-4);

/** The hero enters with the file from home. */
export async function joinByFile(stand: Stand, phone: Phone, file: SavedFile, nickname: string) {
  const { page, owner } = phone;
  await find(page, 'game-file').setInputFiles(file.path);
  const preview = find(page, 'game-preview');
  await preview.waitFor();
  await find(preview, 'sheet-nickname').fill(nickname);
  await find(preview, 'sheet-join').tap();
  await until('герой за столом', () => stand.gm.ear.view!.tokens.some(({ name }) => name === owner.name));
}

/** Г5. Открыть принесённый лист и получить с сервера его же закрытую запись.
 * Свой файл уже есть на телефоне. При первом входе сервер может лишь принять тексты.
 * До повторного входа дочитываем ответ на запись, иначе браузер отменяет его при переходе. */
export async function joinAndReturn(stand: Stand, phone: Phone, file: SavedFile) {
  const { page, ear, owner } = phone;
  const { id, notes } = JSON.parse(file.text).character;
  const word = mark(owner.key + '-notes');
  assert.equal(typeof id, 'string');
  assert(notes?.includes(word), 'В домашнем файле нет личной метки ' + owner.name);
  const [texts] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/table/hero/texts' && r.request().method() === 'PUT'),
    joinByFile(stand, phone, file, owner.key),
  ]);
  assert(texts.ok(), 'Не сохранились записи ' + owner.name);
  await until('Свой герой за столом', () => ear.view?.sheet?.characterId === id);
  await openSheet(phone);
  assert.equal(await texts.finished(), null);
  await ear.settled();
  if (!ear.words.has(word)) {
    const before = ear.opened;
    await page.reload();
    await until('Вернулся тот же герой', () => ear.viewedOn > before && ear.view?.sheet?.characterId === id);
    await until('Телефон получил свою запись', () => ear.words.has(word));
    await openSheet(phone);
  }
  assert.deepEqual(ear.missed, [], 'Непрочитанные ответы при входе ' + owner.name);
}

/** A fight is drawn for a phone lying on its side, the sheet for an upright one. */
export async function turnPhone({ page }: Phone, side: boolean) { await page.setViewportSize(side ? lying : upright); }
/** From the map back to the sheet. An upright phone offers it at once. */
export async function openSheet(phone: Phone) {
  const { page } = phone, menu = page.getByRole('button', { name: 'Меню', exact: true }), way = page.getByRole('button', { name: 'Открыть лист', exact: true });
  await turnPhone(phone, false);
  // Страница могла только что открыться: сперва видно, где она.
  await menu.or(way).filter({ visible: true }).first().waitFor();
  if (await menu.isVisible()) return;
  await way.filter({ visible: true }).first().tap();
  await menu.waitFor();
}
/** The window «Стол» of the sheet. */
async function atTable(phone: Phone, act: (session: Locator) => Promise<unknown>) {
  const { page } = phone;
  await openSheet(phone);
  await openMenu(page);
  await tableButton(page).tap();
  const session = find(page, 'sheet-session');
  await session.waitFor();
  await act(session);
}
/** The hero stays at the table, the player goes with the same file of him as from home. */
export async function saveHero(stand: Stand, phone: Phone): Promise<SavedFile> {
  await openSheet(phone);
  return takeToGame(stand, phone);
}
/** The hero of the file in the place of the one who sits here, or beside him. Nobody is asked. way: undefined, only the window. */
export async function bringByFile(stand: Stand, phone: Phone, file: SavedFile, way?: 'replace' | 'copy') {
  const { page } = phone, name = JSON.parse(file.text).character.name;
  await openSheet(phone);
  await openMenu(page);
  await page.getByTestId(sheetId('hero-file')).setInputFiles(file.path);
  const card = page.getByTestId(sheetId('hero-file-card'));
  await card.filter({ hasText: name }).waitFor();
  if (!way) return;
  // Незнакомого героя не с кем сверять: кнопка у него одна.
  await (way === 'replace' ? page.getByTestId(sheetId('hero-replace')) : page.getByTestId(sheetId('hero-copy')).or(page.getByTestId(sheetId('hero-add')))).tap();
  await card.waitFor({ state: 'detached' });
}
/** The diary of an open sheet, at home and at the table. Returns the whole text. */
export async function writeDiary(page: Page, line: string): Promise<string> {
  await sheetTab(page, 'Заметки').tap();
  const diary = diaryField(page), text = (await diary.inputValue()) + '\n' + line;
  await diary.fill(text);
  await diary.blur();
  return text;
}

/** What the players see: the map, or the curtain. A new campaign opens behind it. */
export async function curtain({ gm, tv }: Stand, closed: boolean) {
  if (!!gm.ear.view!.curtain === closed) return;
  await part(gm.page, 'show-menu').click();
  await part(gm.page, 'curtain').click();
  await until(closed ? 'занавес закрыт' : 'занавес открыт', () => !!tv.ear.view!.paused === closed);
  await gm.page.keyboard.press('Escape');
}

// ── The fight ──

/** The GM presses «Начать» at the prepared location: the players are called to put their heroes and to roll. */
export async function callToFight(stand: Stand, location: string) {
  const { gm } = stand;
  // The scene on the table already has the button of its own, any other is started from its card in the preparation.
  if (gm.ear.view!.locationName === location && gm.ear.view!.activeId === gm.ear.view!.locationId) await part(gm.page, 'start-scene').getByRole('button', { name: 'Начать бой', exact: true }).click();
  else await leadTo(stand, location, 'start');
  await part(gm.page, 'muster').waitFor();
}
/** The whole beginning: every player puts his hero into the zone and rolls. A hero who already stands on this map stays
 * where he is: no cell for him. called: the GM has called them already. */
export async function startFight(stand: Stand, location: string, places: readonly (readonly [Phone, Cell?])[], called = false) {
  const { gm } = stand;
  if (!called) await callToFight(stand, location);
  for (const [phone, cell] of places) {
    await turnPhone(phone, true);
    await enterMap(phone);
    if (cell) await tapCell(phone, cell);
    await phone.page.getByRole('button', { name: 'Бросить инициативу', exact: true }).tap();
    await phone.page.locator('[data-part=initiative]').waitFor();
  }
  await gm.page.locator('[data-part=muster]').getByRole('button', { name: 'Начать бой', exact: true }).click();
  await until('бой начался', () => gm.ear.view!.initiative);
  for (const [{ owner }, cell] of places) if (cell) {
    const { x, y } = gm.ear.view!.tokens.find(({ name }) => name === owner.name)!;
    assert.deepEqual({ x, y }, cell, owner.name + ' не там, куда поставил палец');
  }
}
/** From the sheet to the map. A sheet that was open when the fight began offers the way itself. Between fights the way is
 * the page «Бой», and from the marks it may have been left on, «На карту». */
export async function enterMap({ page }: Phone) {
  const field = find(page, 'next-phone'), enter = anyOf(page, 'sheet-score-enter', 'sheet-enter'), calm = sheetTab(page, 'Бой'), marks = part(page, 'to-battle');
  await field.or(enter).or(calm).first().waitFor();
  // Карта ещё может открыться сама.
  if (await field.waitFor({ timeout: 700 }).then(() => true, () => false)) return;
  if (await enter.isVisible()) await enter.tap();
  else {
    await calm.tap();
    await field.or(marks).first().waitFor();
    if (!await field.isVisible()) await marks.tap();
  }
  await field.waitFor();
}
/** A finger in the middle of the cell. The world of the field is its only child without a mark of its own. */
export async function tapCell({ page, ear }: Screen, { x, y }: Cell) {
  const box = (await find(page, 'next-field').locator('> div').first().boundingBox())!, view = page.viewportSize()!, { cols, rows } = gridOf(ear.view!);
  const at = { x: box.x + (x + .5) * box.width / cols, y: box.y + (y + .5) * box.height / rows };
  assert(at.x > 0 && at.y > 0 && at.x < view.width && at.y < view.height, `Клетка ${x}:${y} не на экране`);
  await page.touchscreen.tap(at.x, at.y);
}
/** Whose turn it is ends it: a player on his phone, the GM for the enemies. */
export async function endTurn(stand: Stand) {
  const { gm, phones } = stand, { initiative, turn, tokens } = gm.ear.view!, name = tokens.find(token => token.id === turn)?.name;
  const phone = phones.find(({ owner }) => owner.name === name), before = initiative!.revision;
  if (phone) await phone.page.getByRole('button', { name: 'Конец хода', exact: true }).tap();
  else await asGm(stand, line => line.send({ type: 'advance', id: turn!, revision: line.view.initiative!.revision }));
  await until('ход закончен', () => gm.ear.view!.initiative!.revision !== before);
  return name;
}
/** Turns go by until it is this hero's. Returns who has ended his. */
export async function turnOf(stand: Stand, { name }: LiveHero): Promise<string[]> {
  const gone: string[] = [], { ear } = stand.gm;
  while (ear.view!.tokens.find(({ id }) => id === ear.view!.turn)?.name !== name) gone.push((await endTurn(stand))!);
  return gone;
}
/** The player strikes: the picture of the weapon, the enemy under the finger, the big button. The table throws and counts. */
export async function strike({ gm }: Stand, phone: Phone, weapon: string, target: Cell) {
  const battle = find(phone.page, 'next-phone'), before = gm.ear.outcome?.id;
  // The big button repeats the last thing by its name: the picture itself is wanted.
  await battle.locator('button:not([data-main])').and(battle.getByRole('button', { name: weapon })).tap();
  await tapCell(phone, target);
  await battle.locator('[data-main]').tap();
  return until('удар на столе', () => gm.ear.outcome?.id !== before && gm.ear.outcome);
}
export async function wound(stand: Stand, hero: LiveHero, amount: number) {
  await asGm(stand, async line => {
    const { id, healthRevision: revision = 0 } = line.view.tokens.find(({ name }) => name === hero.name)!;
    await line.send({ type: 'health', id, revision, change: { kind: 'damage', amount } });
  });
}
/** The question of the table on this phone, a saving throw most often: the player presses the big button, the table rolls. */
export async function answer(stand: Stand, phone: Phone) {
  const asked = () => stand.gm.ear.view!.prompts?.find(({ to }) => to === phone.ear.view!.self)?.id, id = await until('вопрос игроку', asked);
  await find(phone.page, 'next-phone').locator('[data-main]').tap();
  await until('ответ игрока', () => asked() !== id);
}
/** «Закончить бой» of the GM opens the window, then the word for the players. */
export async function endFight({ gm }: Stand, verdict: 'victory' | 'defeat' | 'plain' = 'victory') {
  const word = gm.page.locator('[data-part=end-with][data-id=' + verdict + ']');
  await find(gm.page, 'next-gm').getByRole('button', { name: 'Закончить бой' }).first().click();
  await word.click();
  await until('бой закончен', () => !gm.ear.view!.initiative);
}

// ── Trouble ──

/** Wi-Fi of one phone. The browser cuts the open line as well. The GM reads «нет связи» only after ten seconds of silence. */
export async function network({ page, ear }: Phone, on: boolean) {
  const before = ear.views;
  await page.context().setOffline(!on);
  if (on) return void await until('телефон снова за столом', () => ear.views > before);
  await until('линия телефона оборвана', () => !ear.sockets);
}
/** The table on the same base again. close: the GM has quit the program. SIGKILL: the computer has lost power. */
export async function restart(stand: Stand, how: 'SIGKILL' | 'close' = 'close') {
  const { gm, tv, phones, server, origin, key } = stand, screens = [gm, tv, ...phones], before = screens.map(({ ear }) => ear.opened);
  await stop(server.table, how);
  // The same port: the screens come back to the address they know.
  await reopen(stand);
  assert.deepEqual({ key: stand.key, origin: stand.origin }, { key, origin }, 'После перезапуска у стола другой адрес');
  await until('все экраны вернулись', () => screens.every(({ ear }, i) => ear.viewedOn > before[i]!), 30_000);
  for (const { page } of [gm, tv]) await find(page, 'table-screen', { offline: false }).waitFor({ state: 'attached' });
}
async function reopen(stand: Stand, port = Number(new URL(stand.origin).port), address = new URL(stand.origin).hostname) {
  const { programs, base, shift, offline, outside, server } = stand, { table, key, origin } = await host({ root: programs.table, db: join(base, 'table.sqlite'), port, address, shift, offline }, outside);
  server.table = table;
  Object.assign(stand, { key, origin });
  for (const { ear } of [stand.gm, stand.tv, ...stand.phones]) ear.own = origin;
}
const openGm = async ({ gm: { page }, origin, key }: Stand) => {
  await page.goto('about:blank');
  await page.goto(origin + '/gm#' + key);
  await find(page, 'next-gm').waitFor();
};
/** Мастер закрыл программу, прошли дни, он открыл её снова. Телефоны открывают страницу заново и сами находят своё место. */
export async function daysLater(stand: Stand, days: number) {
  const { gm, tv, phones, server } = stand, shift = days * 86_400_000, seats = phones.map(({ ear }) => ear.view?.self);
  await stop(server.table);
  stand.shift += shift;
  for (const { page } of [gm, tv, ...phones]) { await page.addInitScript(moveClock, shift); await page.goto('about:blank'); }
  await reopen(stand);
  await openGm(stand);
  await tv.page.goto(stand.origin + '/display');
  const before = phones.map(({ ear }) => ear.opened);
  for (const { page } of phones) await page.goto(stand.origin + '/sheet/');
  for (const [i, { name, ear }] of phones.entries()) if (seats[i]) await until(name + ' сам вернулся к герою', () => ear.viewedOn > before[i]! && ear.view?.self === seats[i], 30_000);
  await find(tv.page, 'table-screen', { offline: false }).waitFor({ state: 'attached' });
}
/** Другой компьютер мастера: своя пустая папка данных и свой адрес. Прежний выключен, телефоны и ТВ остались на старом адресе. */
export async function otherComputer(stand: Stand) {
  await stop(stand.server.table);
  stand.base = await mkdtemp(join(stand.folder, 'base-'));
  moveDice(join(stand.base, 'dice.json'));
  await reopen(stand, 0, '127.0.0.2');
  await openGm(stand);
}
async function stop(table: ChildProcess, how: 'SIGKILL' | 'close' = 'close') {
  if (table.exitCode !== null || table.signalCode !== null) return;
  const gone = once(table, 'exit');
  if (how === 'close') table.send('close'); else table.kill(how);
  await gone;
}

// ── What must not be heard ──

export interface Leak { screen: string; word: string; where: string; what?: string }
/** The words of the owners on foreign screens: any of them on the GM's and on the television, the words of the other hero on
 * a phone. aloud is what the table says on purpose already now, secret must be empty. */
export function leaks({ gm, tv, phones, heroes }: Stand): { secret: Leak[]; aloud: Leak[] } {
  const every = Object.values(heroes), screens = [gm, tv, ...phones], secret: Leak[] = [], aloud: Leak[] = [];
  for (const screen of screens) {
    const { name, ear } = screen, own = 'owner' in screen ? (screen as Phone).owner.key : undefined;
    // Otherwise a clean result would mean only that nobody has listened or that the words are not recognised.
    assert(every.every(hero => ear.names.has(hero.name)), name + ': не слышно даже имён героев');
    assert(!own || ear.words.size, name + ': хозяин не слышит своих слов');
    assert.deepEqual(ear.missed, [], name + ': ответы стола, которые не удалось прочитать');
    for (const [word, places] of ear.words) if (!own || !word.startsWith(`zq-${own}-`)) for (const where of places) {
      const what = saidAloud.find(one => one.word === word && one.where.test(where) && (one.to === 'everyone' || screen === gm))?.what;
      (what ? aloud : secret).push({ screen: name, word, where, ...(what && { what }) });
    }
  }
  return { secret, aloud };
}

// ── The way of today ──

async function today(stand: Stand) {
  const { gm, tv, heroes: { mira, lev } } = stand, at = (x: number, y: number): Cell => ({ x, y }), started = performance.now();
  const say = (text: string) => console.log(((performance.now() - started) / 1000).toFixed(1).padStart(5) + ' с  ' + text);
  await makeCampaign(stand, 'Медный берег');
  await makeLocation(stand, { name: 'Привал', cols: 14, rows: 9 }, true);
  await makeLocation(stand, { name: 'Засада у моста', cols: 18, rows: 10, walls: [[at(9, 0), at(9, 4)], [at(9, 6), at(9, 10)]],
    entry: [at(1, 3), at(4, 6)], enemies: [['bugbear', at(4, 3)], ['wolf', at(13, 6)]] });
  await curtain(stand, false);
  say('Кампания, привал и засада готовы');

  async function arrive(hero: LiveHero, nickname: string) {
    const home = await openHome(stand, hero);
    await makeHero(home);
    await shot(stand, home, 'герой готов');
    const file = await takeToGame(stand, home), phone = await openPhone(stand, hero);
    await shot(stand, phone, 'вход');
    await joinByFile(stand, phone, file, nickname);
    const stay = lostWords(hero, JSON.parse(file.text).character);
    say(`${hero.name} за столом, файл «${file.name}». Слов едет ${hero.marks.length - stay.length} из ${hero.marks.length}` + (stay.length ? ', остались дома: ' + stay.join(', ') : ''));
    return { home, phone, stay };
  }
  const { home, phone, stay } = await arrive(mira, 'Аня'), before = await heroIn(home.page, mira.name);
  await isWhole(before);
  const { phone: other } = await arrive(lev, 'Борис');
  await openSheet(phone);
  const diary = 'Мельник прячет ключ под порогом. ' + mark('mira-table-diary');
  await writeDiary(phone.page, diary);
  await shot(stand, phone, 'дневник за столом');
  await shot(stand, gm, 'герои пришли');

  await startFight(stand, 'Засада у моста', [[phone, at(3, 4)], [other, at(3, 5)]]);
  for (const screen of [gm, tv, phone, other]) await shot(stand, screen, 'бой');
  const gone = await turnOf(stand, mira);
  // The rapier has a name of its own. The bugbear outlives even a critical hit: a dead enemy would ask a question.
  const { label } = await strike(stand, phone, mark('mira-rapier-name'), at(4, 3));
  for (const screen of [gm, tv, phone, other]) await shot(stand, screen, 'удар');
  gone.push((await endTurn(stand))!);
  say(`Бой идёт. Мира ударила, стол назвал это «${label}». Ходы закончили: ` + gone.join(', '));
  // Wounded with a spell held: a question comes to her phone, and it has to outlive both troubles.
  await wound(stand, mira, 6);
  await network(phone, false);
  await shot(stand, phone, 'без связи');
  await network(phone, true);
  say('Телефон без связи и снова за столом');
  await restart(stand, 'SIGKILL');
  await shot(stand, gm, 'после перезапуска');
  await shot(stand, phone, 'после перезапуска');
  say('Стол пережил отключение питания');
  await answer(stand, phone);
  await endFight(stand);
  await shot(stand, tv, 'бой закончен');
  await restart(stand);
  say('Бой закончен, программа закрыта и открыта снова');

  const file = await saveHero(stand, phone);
  await acceptAtHome(home, file);
  const after = await heroIn(home.page, mira.name);
  await shot(stand, home, 'герой дома');
  say(`${mira.name} дома. Файл «${file.name}» несёт слов: ${marksOf(file.text).length}`);
  // His turn and the readied answer never travel with a file: heroFields.
  assert.deepEqual(lostWords(mira, after), stay, 'Герой вернулся без своих слов');
  // 19 hits and 4 temporary ones, a wound of 6. PHB 2014 p. 198.
  assert.deepEqual(after.hp, { current: 17, temp: 0, maxOverride: null });
  console.log('       Изменилось дома:', differences(before, after));
  console.log('       Запись, сделанная за столом, ' + (marksOf(after).includes(mark('mira-table-diary')) ? 'приехала домой' : 'домой пока не едет'));

  // And back to the table: the same file with what has been written at home, then a copy of him.
  const line = 'Дома нашлась вторая половина карты.';
  await writeDiary(home.page, line);
  const back = await takeToGame(stand, home), figure = phone.ear.view!.self;
  await bringByFile(stand, phone, back);
  await shot(stand, phone, 'такой герой уже есть');
  await phone.page.getByTestId(sheetId('hero-replace')).tap();
  await phone.page.getByTestId(sheetId('hero-file-card')).waitFor({ state: 'detached' });
  await sheetTab(phone.page, 'Заметки').tap();
  assert((await diaryField(phone.page).inputValue()).endsWith(line), 'Дневник из файла не на экране');
  assert.equal(phone.ear.view!.self, figure);
  await shot(stand, phone, 'герой из файла за столом');
  await bringByFile(stand, phone, back, 'copy');
  await until('игрок пересел за копию', () => phone.ear.view!.self !== figure);
  assert.equal(phone.ear.view!.tokens.find(({ id }) => id === phone.ear.view!.self)?.name, 'Мира (копия)');
  // The phone goes over to the copy as to any hero who sits down: the map comes first.
  await phone.page.getByRole('button', { name: 'Открыть лист', exact: true }).waitFor();
  await openSheet(phone);
  await heroLabel(phone.page).filter({ hasText: 'Мира (копия)' }).waitFor();
  await shot(stand, phone, 'копия за столом');
  assert.equal(gm.ear.view!.tokens.filter(({ kind }) => kind === 'hero').length, 3);
  say('Файл из дома: заменил героя на месте, второй раз пришёл копией');

  const heard = [gm, tv, phone, other].map(({ name, ear }) => `${name} ${ear.frames} + ${ear.answers}`).join(', ');
  const { secret, aloud } = leaks(stand);
  assert.deepEqual(secret, [], 'Чужие слова');
  say('Чужих слов ни у кого нет. Принято кадров и ответов: ' + heard);
  for (const line of new Set(aloud.map(({ screen, what }) => `         Вслух, ${screen}: ${what}`))) console.log(line);
}

if (import.meta.main) {
  if (process.argv[2] === '--host') await serve(JSON.parse(process.argv[3]!));
  // Сборка отдельно от боя: её время в журнале своё, а бой не считает её своей.
  else if (process.argv[2] === '--build') await build(process.env.STAND_BUILD!);
  else await live(today);
}
