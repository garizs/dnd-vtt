// node tools/windows/soak.mjs [--exe path] [--pwa dist] [--seconds 10800] [--interval 15] [--quick]
// The timer starts with six live participants. To end early, create STOP next
// to summary.json. An interrupted run is never reported as a successful soak.
import { battlePhone } from '../../spikes/server/battle-phone.ts';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const work = resolve(import.meta.dirname, '../../../work/windows');
const { values } = parseArgs({ options: {
  pwa: { type: 'string' }, exe: { type: 'string' }, seconds: { type: 'string' }, interval: { type: 'string' }, quick: { type: 'boolean' },
} });
const exe = resolve(values.exe ?? join(work, 'DndVtt-win-x64.exe'));
const seconds = Number(values.seconds ?? (values.quick ? 10 : 10800));
const interval = Number(values.interval ?? (seconds < 60 ? 1 : 15));
if (![seconds, interval].every(n => Number.isFinite(n) && n > 0)) throw Error('Укажите положительное число секунд.');
if (!existsSync(exe)) throw Error('Проверяемый EXE не найден.');
mkdirSync(work, { recursive: true });
const cwd = mkdtempSync(join(work, 'soak-'));
process.env.TMP = process.env.TEMP = cwd;
const env = {
  LOCALAPPDATA: cwd, APPDATA: cwd, USERPROFILE: cwd, TEMP: cwd, TMP: cwd,
  SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32'),
};
const { chromium, devices } = createRequire(resolve(import.meta.dirname, '../../spikes/package.json'))('playwright');
const names = ['Мира', 'Ивар', 'Нора', 'Гром'];
const note = 'Личная заметка для проверки изоляции';
const report = {
  run: basename(cwd), status: 'starting', phase: 'start', mode: 'Windows EXE / Chromium / loopback',
  client: values.pwa ? '4 standalone HTTPS sheets' : 'embedded sheet and 3 quick seats',
  seconds, interval, elapsed: 0, unobservedMs: 0, maxGapMs: 0, sockets: 0, documents: 0,
  moves: [0, 0, 0, 0], rounds: 0, turns: 0, publicRolls: 0, privateRolls: 0,
  sent: 0, received: 0, audienceFrames: 0, synced: 0, errors: {}, sqlite: false,
};
let child, exit, browser, desktop, hidden, interrupted = false, closing = false;
let start, tick, heartbeat, lastMove;
const samples = [];
const screens = [];
const requestStop = () => { interrupted = true; };
process.on('SIGINT', requestStop);
process.on('SIGTERM', requestStop);
function problem(code) {
  report.errors[code] = (report.errors[code] ?? 0) + 1;
}
function check(ok, code) {
  if (!ok) problem(code);
  if (Object.keys(report.errors).length) throw Error('Verification failed');
}
function save() {
  report.updated = new Date().toISOString();
  if (samples.length) {
    const sorted = [...samples].sort((a, b) => a - b);
    report.loopbackMoveToLastFrameMs = {
      n: sorted.length, p95: sorted[Math.ceil(.95 * sorted.length) - 1], max: sorted.at(-1),
    };
  }
  writeFileSync(join(cwd, 'summary.tmp'), JSON.stringify(report, null, 2) + '\n');
  renameSync(join(cwd, 'summary.tmp'), join(cwd, 'summary.json'));
}
function clock() {
  const now = performance.now();
  const gap = now - tick;
  // Exclude a suspended PC or a long stall of the test driver.
  if (gap > 5000) report.unobservedMs += Math.ceil(gap);
  report.maxGapMs = Math.max(report.maxGapMs, Math.ceil(gap));
  tick = now;
  report.elapsed = Math.floor((now - start - report.unobservedMs) / 1000);
}
function stopping() {
  check(true);
  return interrupted || existsSync(join(cwd, 'STOP'));
}
async function until(condition, reason = 'syncTimeout') {
  const end = performance.now() + 10000;
  while (!condition()) {
    check(performance.now() < end, reason);
    await sleep(25);
  }
}

// Retain just the current projection. Never log frames, client exceptions,
// private links, access credentials, invitation codes or the user's paths.
function receive(screen, raw) {
  report.received++;
  if (raw.includes(note)) problem('sheetNote');
  const frame = JSON.parse(raw);
  if (frame.type === 'reject') problem('commandRejected');
  const view = frame.view;
  if (view) screen.view = view;
  if (screen.role === 'gm') return;
  report.audienceFrames++;
  if (raw.includes(desktop.gm) || raw.includes(desktop.launch) || raw.includes('Вожак')
      || (hidden && raw.includes(hidden)) || raw.includes('3d6+7')) problem('secret');
  if (!view) return;
  if (view.preview || view.campaign || view.displayKey || view.gmHeroes || view.locations || view.terrain
      || view.initiative?.scores || view.rolls?.some(r => r.visibility !== 'public')) problem('privateView');
  if (view.tokens.some(t => t.hidden || t.stats || t.reach != null ||
    (t.id !== view.self && (t.movement || t.actions || t.health || t.slots)))) problem('privateToken');
  if (screen.role === 'tv' && (view.self || view.sheet)) problem('tvOwner');
  if (screen.role === 'player' && view.invite) problem('playerInvite');
}

async function screen(role, options) {
  const context = await browser.newContext({ ...options, serviceWorkers: 'block', deviceScaleFactor: 1 });
  context.setDefaultTimeout(10000);
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === desktop.origin) return route.continue();
    problem('externalRequest');
    return route.abort();
  });
  const page = await context.newPage();
  return monitor(page, role);
}

async function monitor(page, role, site) {
  const context = page.context();
  const state = { page, role, connected: false, loaded: false };
  screens.push(state);
  page.on('crash', () => problem('crash'));
  page.on('close', () => { if (!closing) problem('pageClosed'); });
  page.on('pageerror', () => problem('pageError'));
  page.on('console', m => { if (m.type() === 'error') problem('console'); });
  page.on('response', r => { if (r.status() >= 400) problem('http'); });
  page.on('requestfailed', req => {
    if (!closing && new URL(req.url()).origin !== site) problem('network');
  });
  page.on('request', r => {
    const url = new URL(r.url());
    if (site && url.origin !== site && (url.origin !== desktop.origin || !url.pathname.startsWith('/api/table/'))) {
      problem('externalRequest');
    }
    if (!r.isNavigationRequest() || r.frame() !== page.mainFrame()) return;
    if (state.loaded) problem('reload');
    state.loaded = true;
    report.documents++;
  });
  page.on('websocket', socket => {
    if (socket.url() !== desktop.origin.replace('http:', 'ws:') + '/api/table') problem('unexpectedSocket');
    if (state.connected) problem('reconnect');
    state.connected = true;
    report.sockets++;
    socket.on('close', () => { if (!closing) problem('socketClosed'); });
    socket.on('socketerror', () => { if (!closing) problem('socketError'); });
  });
  // Receipt order in Node across different Playwright pages is not wire order.
  // Use Chromium's common monotonic clock for all six WebSocket endpoints.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  cdp.on('Network.webSocketFrameSent', ({ timestamp, response: { payloadData: raw } }) => {
    report.sent++;
    if (raw.includes(note)) problem('sheetNote');
    if (raw.includes('"type":"move"')) lastMove = timestamp;
  });
  cdp.on('Network.webSocketFrameReceived', ({ timestamp, response: { payloadData: raw } }) => {
    try {
      const previous = state.view;
      receive(state, raw);
      if (state.view !== previous) state.received = timestamp;
    } catch { problem('invalidFrame'); }
  });
  return state;
}

async function joinPlayer(player, i, code) {
  const page = player.page;
  if (values.pwa) {
    await page.getByTestId('sheet-open-session').tap();
    await page.getByTestId('sheet-address').fill(desktop.origin);
    await page.getByTestId('sheet-code').fill(code);
    await battlePhone(page);
    await page.getByTestId('sheet-join').tap();
    await page.getByTestId('sheet-session').getByTestId('lobby-waiting').waitFor();
  } else if (!i) {
    // Synthetic human wizard, PHB 2014 pp. 29, 112–114.
    const hero = {
      v: 1, id: 'wizard', name: names[i], created: true, raceId: 'human', notes: note,
      classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
      base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 }, hp: { current: 17 },
    };
    await page.goto(desktop.origin + '/sheet/?code=' + code);
    const picker = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /Загрузить героя/ }).tap();
    await (await picker).setFiles({ name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hero)) });
    await page.getByRole('dialog').getByRole('button', { name: /Добавить копи/ }).tap();
    await page.getByRole('button', { name: 'Скрыть', exact: true }).tap();
    await page.getByRole('button', { name: 'Открыть стол' }).tap();
    await battlePhone(page);
    await page.getByTestId('sheet-join').tap();
    // A file-backed hero needs GM approval even when quick join is open.
    const waiting = page.getByTestId('lobby-waiting');
    await waiting.or(page.getByTestId('sheet-connected')).waitFor();
    if (await waiting.isVisible()) {
      const gm = screens.find(s => s.role === 'gm').page;
      await gm.getByTestId('invite-open').click();
      await gm.getByTestId('lobby-request').filter({ hasText: names[i] }).getByTestId('lobby-accept').click();
      await gm.getByTestId('lobby-request').waitFor({ state: 'detached' });
      await gm.keyboard.press('Escape');
    }
    await page.getByTestId('sheet-connected').waitFor();
  } else {
    await page.goto(desktop.origin + '/play');
    await page.getByLabel('Код комнаты').fill(code);
    await page.getByLabel('Имя').fill(names[i]);
    await page.getByLabel('Скорость').fill('30');
    await battlePhone(page);
    await page.getByText('Войти в игру').tap();
  }
  if (values.pwa) {
    const gm = screens.find(s => s.role === 'gm').page;
    const row = gm.getByTestId('lobby-request').filter({ hasText: names[i] });
    await row.getByTestId('lobby-accept').click();
    await page.getByTestId('sheet-connected').waitFor();
    await page.getByTestId('sheet-session').waitFor({ state: 'hidden' });
    check(player.view?.sheet?.characterId === player.character, 'sheetBinding');
  }
  await page.getByRole('button', { name: 'Вся карта' }).tap();
  await page.getByTitle(names[i] + ' · C' + (5 + i)).waitFor();
  player.id = player.view.self;
}

function positions(tokens) {
  return JSON.stringify(tokens.filter(t => !t.hidden).map(t => [t.id, t.x, t.y]));
}
async function sync(gm, name, round) {
  report.phase = 'initiative';
  await Promise.all(screens.map(s => s.view?.self && s.view.tokens.some(t => t.id === s.view.self && t.name === name)
    ? s.page.locator('.initiative-your-turn').waitFor()
    : s.page.locator('[data-initiative-role=current]').first().getByText(name, { exact: true }).waitFor()));
  const id = gm.view.tokens.find(t => t.name === name).id;
  for (const s of screens) {
    const v = s.view;
    if (s.character) check(v.sheet?.characterId === s.character, 'sheetBinding');
    check(v.turn === id && v.initiative.round === round && positions(v.tokens) === positions(gm.view.tokens)
      && v.initiative.order.join() === gm.view.initiative.order.join() && v.self === s.id, 'desync');
  }
  report.synced++;
}
async function move(gm, player, i) {
  report.phase = 'move-' + i;
  const page = player.page;
  const x = report.moves[i] % 2 ? 2 : 3, y = 4 + i;
  const title = names[i] + ' · ' + (x === 3 ? 'D' : 'C') + (y + 1);
  const board = page.locator('.board:not(.enlarged)');
  await board.scrollIntoViewIfNeeded();
  const box = await board.boundingBox();
  await page.touchscreen.tap(box.x + (x + .5) * box.width / 16, box.y + (y + .5) * box.height / 9);
  lastMove = undefined;
  await page.getByTestId('move-confirm').tap();
  await Promise.all(screens.map(s => s.page.getByTitle(title).first().waitFor()));
  // Each DOM and its independently observed frame must agree. Allow CDP events
  // already queued behind DOM notifications to reach the test driver first.
  await until(() => lastMove && screens.every(s => s.view.tokens.some(t =>
    t.id === player.id && t.x === x && t.y === y)), 'position');
  check(screens.every(s => s.received >= lastMove), 'moveTimestamp');
  samples.push(Math.ceil((Math.max(...screens.map(s => s.received)) - lastMove) * 1000));
  report.moves[i]++;
  // PHB 2014 p. 192. A new turn must have reset the previous step.
  for (const s of [gm, player]) check(s.view.tokens.find(t => t.id === player.id).movement.spent === 5, 'budget');
  await page.locator('.initiative-phone').getByText('Завершить ход').tap();
  report.turns++;
}
async function roll(who, secret) {
  report.phase = secret ? 'private-roll' : 'public-roll';
  const dice = id => who.page.getByTestId('dice-' + id);
  const previous = who.view.rolls?.[0]?.id;
  const audience = report.audienceFrames;
  const sheet = values.pwa && !secret;
  if (sheet) {
    const page = who.page;
    await page.getByTestId('hud-more').tap();
    await page.getByTestId('hud-dice').tap();
    await page.getByPlaceholder('2к6 + 3').fill('1к20+4');
    await page.getByRole('button', { name: 'Бросить', exact: true }).tap();
    await page.getByTestId('sheet-roll-public').tap();
  } else {
    await dice('open').click();
    await dice(secret ? 'gm' : 'public').click();
    await dice('formula').fill(secret ? '3d6+7' : '1d20+4');
    await dice('submit').click();
  }
  await until(() => who.view.rolls?.[0] && who.view.rolls[0].id !== previous);
  const result = who.view.rolls[0];
  check(result.visibility === (secret ? 'gm' : 'public'), 'visibility');
  if (secret) {
    check(report.audienceFrames === audience, 'privateUpdate');
    report.privateRolls++;
  } else {
    await until(() => screens.every(s => s.view.rolls?.[0]?.id === result.id && s.view.rolls[0].total === result.total));
    report.publicRolls++;
  }
  if (sheet) {
    check(Number(await who.page.locator('.roll .total:not(.counting)').innerText()) === result.total, 'roll');
    await who.page.locator('.roll').getByRole('button', { name: 'Закрыть' }).tap();
    await who.page.locator('.sheet').getByRole('button', { name: 'Закрыть' }).tap();
    if (await who.page.getByTestId('hud-close').isVisible()) await who.page.getByTestId('hud-close').tap();
    return;
  }
  await who.page.keyboard.press('Escape');
  await dice('history').waitFor({ state: 'detached' });
}

// Keep the four independent profiles alive until the last turn. Each one
// starts in the real editor, then boots from its own service worker after
// the corresponding HTTPS server has stopped. No JSON import or shared hero.
async function offlineParty(players = []) {
  if (players.length === names.length) {
    check(new Set(players.map(p => p.character)).size === names.length, 'heroIds');
    try { return await play(players); }
    finally { clearInterval(heartbeat); closing = true; }
  }
  const { withOfflinePwa } = await import('../../spikes/server/pwa-fixture.ts');
  const name = names[players.length];
  report.phase = 'new-hero-' + players.length;
  return withOfflinePwa(resolve(values.pwa), async ({ warm, cold, origin }) => {
    await warm.getByRole('button', { name: /Новый персонаж/ }).tap();
    await warm.getByRole('button', { name: /открыть обычный редактор/ }).tap();
    await warm.locator('label:has-text("Имя персонажа") + input').fill(name);
    await warm.getByRole('button', { name: 'Готово', exact: true }).first().tap();
    await warm.locator('.topbar').getByText(name, { exact: true }).waitFor();
    await warm.locator('.bottomnav').getByText('Лор', { exact: true }).tap();
    await warm.getByRole('button', { name: 'Заполнить', exact: true }).tap();
    await warm.getByPlaceholder('Откуда он и почему отправился в путь?').fill(note);
    await warm.getByRole('button', { name: 'Закрыть', exact: true }).tap();
    await warm.getByText(note, { exact: true }).waitFor();
    const id = await warm.evaluate('JSON.parse(localStorage.getItem("dnd-sheet-v1")).state.currentId');
    check(id, 'createHero');
    let player;
    const page = await cold('granted', async p => { player = await monitor(p, 'player', origin); });
    await page.locator('.topbar').getByText(name, { exact: true }).waitFor();
    player.character = id;
    const last = await offlineParty([...players, player]);
    if (!stopping()) {
      // Post-run only. Start a new browser over the same offline profile and
      // verify the exact hero that was edited on the GM's PC before combat.
      report.phase = 'saved-hero-' + players.length;
      await page.getByTestId('hud-sheet').tap();
      await page.getByTestId('sheet-open-session').tap();
      await page.getByTestId('sheet-session').getByTestId('sheet-disconnect').tap();
      await page.getByRole('button', { name: 'Сохранить и выйти' }).tap();
      await page.getByTestId('sheet-connected').waitFor({ state: 'detached' });
      const offline = await cold('granted');
      await offline.locator('.topbar').getByText(name, { exact: true }).waitFor();
      const state = await offline.evaluate('JSON.parse(localStorage.getItem("dnd-sheet-v1")).state');
      check(state.currentId === id && Object.keys(state.chars).length === 1 &&
        state.chars[id].hp.current === player.expected && state.chars[id].story.history === note, 'savedHero');
      report.savedHeroes = (report.savedHeroes ?? 0) + 1;
    }
    return last;
  }, cwd);
}

async function play(offline = []) {
  report.phase = 'gm';
  const gm = await screen('gm', { viewport: { width: 1366, height: 768 } });
  await gm.page.goto(desktop.launch);
  const link = await gm.page.getByTestId('broadcast-open').getAttribute('href');
  hidden = gm.view.tokens.find(t => t.hidden && t.name === 'Вожак')?.id;
  check(hidden && link.startsWith('/display#'), 'fixture');
  report.phase = 'tv';
  const tv = await screen('tv', { viewport: { width: 1920, height: 1080 } });
  await tv.page.goto(desktop.origin + link);
  const invite = tv.page.locator('.invitation strong');
  let code = await invite.innerText();
  if (values.pwa) {
    await gm.page.getByRole('button', { name: /^Пригласить/ }).click();
    await gm.page.getByTestId('lobby-start').click();
    code = await invite.filter({ hasNotText: code }).innerText();
  }
  const players = [];
  for (let i = 0; i < names.length; i++) {
    report.phase = 'join-' + i;
    const player = offline[i] ?? await screen('player', { ...devices['Pixel 7'], viewport: { width: 360, height: 800 } });
    await joinPlayer(player, i, code);
    players.push(player);
  }
  if (values.pwa) await gm.page.keyboard.press('Escape');
  await gm.page.getByText('Закрыть вход и убрать QR с ТВ').click();
  await tv.page.locator('.invitation').waitFor({ state: 'detached' });
  for (const [i, player] of offline.entries()) {
    report.phase = 'initial-damage-' + i;
    const hp = player.view.tokens.find(t => t.id === player.id).health;
    check(hp.current > 1 && !hp.temp, 'heroHP');
    player.expected = hp.current - 1;
    const button = gm.page.locator('.list .row').filter({ hasText: names[i] }).getByTestId('health-button');
    await button.click();
    await gm.page.getByTestId('health-amount').fill('1');
    await gm.page.getByTestId('health-apply').click();
    await button.filter({ hasText: player.expected + '/' }).waitFor();
    await until(() => player.view.tokens.find(t => t.id === player.id).health.current === player.expected);
  }
  await gm.page.locator('.person').getByText(names[0], { exact: true }).click();
  await gm.page.getByText('Передать ход', { exact: true }).click();
  await sync(gm, names[0], 1);
  check(report.sockets === 6 && report.documents === 6 && players.every(p => p.id)
    && new Set(players.map(p => p.id)).size === 4, 'participants');
  report.status = 'running';
  report.started = new Date().toISOString();
  start = tick = performance.now();
  heartbeat = setInterval(clock, 1000);
  save();
  for (let i = 0; !stopping() && report.elapsed < seconds; i = (i + 1) % players.length) {
    const next = performance.now() + interval * 1000;
    await move(gm, players[i], i);
    if (i === players.length - 1) {
      for (const mob of ['Дозорный', 'Волк']) {
        await sync(gm, mob, report.rounds + 1);
        await gm.page.getByText('Следующий ход', { exact: true }).click();
        report.turns++;
      }
      report.rounds++;
    }
    await sync(gm, names[(i + 1) % players.length], report.rounds + 1);
    if (i === 0) {
      await roll(gm, true);
      await roll(players[1], false);
    }
    report.phase = 'between-turns';
    clock();
    save();
    while (!stopping() && report.elapsed < seconds && performance.now() < next) {
      await sleep(Math.min(250, next - performance.now()));
      clock();
    }
  }
  return { turn: gm.view.turn, positions: positions(gm.view.tokens), round: gm.view.initiative.round };
}

function verifySave(last) {
  const home = join(cwd, 'DndVtt');
  const profile = readdirSync(home).find(file => file.startsWith('browser-'));
  const db = new DatabaseSync(join(home, profile, 'test.sqlite'), { readOnly: true });
  try {
    check(db.prepare('PRAGMA quick_check').get().quick_check === 'ok', 'sqlite');
    const snapshot = JSON.parse(db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get().snapshot);
    const scene = snapshot.scenes.find(s => s.id === snapshot.activeId);
    check(scene.turn === last.turn && scene.initiative.round === last.round && positions(scene.tokens) === last.positions, 'save');
    report.sqlite = true;
  } finally { db.close(); }
}

console.log(JSON.stringify({ run: report.run, summary: 'summary.json', stop: 'STOP' }));
save();
let last;
try {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(exe)) hash.update(chunk);
  report.sha256 = hash.digest('hex');
  child = spawn(exe, ['--test-browser', '--local', '--port', '0', '--no-browser'], {
    cwd, env, stdio: ['pipe', 'ignore', 'ignore', 'ipc'], windowsHide: true,
  });
  child.stdin.on('error', () => problem('stdin'));
  exit = once(child, 'exit').then(([code]) => {
    if (!closing) problem('earlyExit');
    return code;
  });
  const [ticket] = await Promise.race([
    once(child, 'message', { signal: AbortSignal.timeout(30000) }),
    exit.then(() => { throw Error('Startup'); }),
  ]);
  desktop = ticket;
  check(/^http:\/\/127\.0\.0\.1:\d+$/.test(desktop.origin)
    && desktop.launch.startsWith(desktop.origin + '/gm/open/'), 'endpoint');
  report.phase = 'browser';
  browser = await chromium.launch({ env, headless: true, executablePath: process.env.CHROMIUM_PATH,
    handleSIGINT: false, handleSIGTERM: false,
    args: ['--disable-background-networking', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
  browser.on('disconnected', () => { if (!closing) problem('browserClosed'); });
  report.chromium = browser.version();
  last = values.pwa ? await offlineParty() : await play();
  report.status = stopping() ? 'stopped' : 'passed';
  report.phase = 'shutdown';
} catch (error) {
  if (values.quick) console.error(report.phase, error.stack?.split('    at ')[0]?.slice(0, 850));
  if (!Object.keys(report.errors).length) problem(error.name === 'TimeoutError' ? 'timeout' : 'driver');
} finally {
  clearInterval(heartbeat);
  closing = true;
  try { await browser?.close(); } catch { problem('browserShutdown'); }
  if (child && exit) {
    const kill = setTimeout(() => child.kill(), 10000);
    try {
      if (child.exitCode === null) child.stdin.end();
      report.exit = await exit;
      if (report.exit !== 0) problem('serverShutdown');
    } catch { problem('serverShutdown'); }
    finally { clearTimeout(kill); }
  }
  if (last && report.exit === 0) {
    try { verifySave(last); } catch { if (!Object.keys(report.errors).length) problem('saveRead'); }
  }
  if (Object.keys(report.errors).length) report.status = 'failed';
  save();
  console.log(JSON.stringify(report));
  process.exitCode = report.status === 'passed' ? 0 : report.status === 'stopped' ? 2 : 1;
}
