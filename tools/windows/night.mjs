import { battlePhone } from '../../spikes/server/battle-phone.ts';
import { scratch } from './scratch.mjs';
// node tools/windows/night.mjs [personal-dist] [exe] [evidence-directory]
// The EXE, its bundled server and all browsers share only this disposable lab.
// No test commands are injected. Frames and SQLite are read-only observations.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { withOfflinePwa } from '../../spikes/server/pwa-fixture.ts';
import { cols, rows, coord } from '../../packages/shared/src/table/protocol.ts';

const require = createRequire(resolve(import.meta.dirname, '../../spikes/package.json'));
const { chromium, devices } = require('playwright');
const sharp = require('sharp');
const jsQR = require('jsqr');
const base = realpathSync(resolve(import.meta.dirname, '../../../work/windows'));
if (!process.argv[2]) throw Error('Укажите путь к готовой личной сборке листа.');
const dist = resolve(process.argv[2]);
const exe = resolve(process.argv[3] || join(base, 'DndVtt-win-x64.exe'));
const shots = resolve(process.argv[4] || join(base, '../night-shots'));
mkdirSync(shots, { recursive: true });
const cwd = scratch(base, 'night-', true);
const user = join(cwd, 'DndVtt');
const env = {
  LOCALAPPDATA: cwd, APPDATA: cwd, USERPROFILE: cwd, TEMP: cwd, TMP: cwd,
  SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32'),
};
process.env.TEMP = process.env.TMP = cwd;
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const issues = [];
const report = {
  passed: false, started: new Date().toISOString(), exe: hash(exe), personalIndex: hash(join(dist, 'index.html')),
  issues, phases: [], counts: {}, turns: [], moves: [], events: [], checks: [], returns: [], shots: [],
};
const started = performance.now();
function phase(text) {
  const seconds = Math.round((performance.now() - started) / 100) / 10;
  report.phases.push({ seconds, text });
  console.log(seconds + ' c. ' + text);
}
async function until(label, value, ms = 8000) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    const found = value();
    if (found) return found;
    await delay(35);
  }
  assert.fail(label);
}
const $ = (page, id) => page.getByTestId(id);
const file = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
const state = page => page.evaluate(() => JSON.parse(localStorage.getItem('dnd-sheet-v1')).state);
async function capture(page, id) {
  await page.evaluate(() => document.fonts.ready);
  const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(width <= 1, id + ': лишняя ширина ' + width);
  await page.screenshot({ path: join(shots, id + '.png'), animations: 'disabled' });
  report.shots.push({ id, ...page.viewportSize() });
}
async function download(button) {
  const ready = button.page().waitForEvent('download', { timeout: 9000 });
  const [result] = await Promise.all([ready, button.click()]);
  assert(result.suggestedFilename().endsWith('.json'));
  const data = readFileSync(await result.path(), 'utf8');
  assert(!/SecretHistory|"(token|secret|campaign|owner|notes|seat|sessionKey|gmKey|displayKey)"\s*:/.test(data));
  return JSON.parse(data);
}

// Synthetic level-five heroes with separate browser profiles and export IDs.
const party = [
  { name: 'Мира', cls: 'wizard', spell: 'fireball', sub: 'evocation', width: 844 },
  { name: 'Ивар', cls: 'sorcerer', spell: 'magic-missile', width: 800 },
  { name: 'Лира', cls: 'bard', spell: 'shatter', width: 896 },
  { name: 'Норин', cls: 'cleric', spell: 'healing-word', width: 740 },
];
async function personal(p, { warm, cold }) {
  const hero = {
    v: 1, created: true, id: p.cls, name: p.name, raceId: 'human', notes: 'SecretHistory-' + p.cls,
    classes: [{ classId: p.cls, level: 5, subclassId: p.sub ?? null, hpRolls: [] }],
    base: { str: 10, dex: 13, con: 14, int: 15, wis: 15, cha: 15 },
    hp: { current: 14, temp: 0 }, spells: [{ id: p.spell, classId: p.cls, prepared: true }],
    xp: 6600, money: { gp: 17, sp: 5, pp: 0, ep: 0, cp: 0 },
    inventory: [{ uid: 'bag', baseId: 'backpack', magicId: null, custom: null, qty: 1, equipped: false, attuned: false }],
  };
  const chooser = warm.waitForEvent('filechooser');
  await warm.getByRole('button', { name: /Загрузить героя/ }).tap();
  await (await chooser).setFiles(file('лист.json', { format: 'dnd-sheet-backup', version: 1, characters: [hero] }));
  await warm.getByRole('dialog').getByRole('button', { name: /Добавить копи/ }).tap();
  const first = await state(warm);
  assert.equal(Object.keys(first.chars).length, 1);
  p.id = Object.keys(first.chars)[0];
  p.initial = first.chars[p.id];
  const home = await cold('denied');
  p.home = home;
  p.cold = cold;
  if (await home.locator('button.card').count()) await home.locator('button.card').filter({ hasText: p.name }).tap();
  await home.locator('.topbar').getByText(p.name, { exact: true }).waitFor();
  await home.getByRole('button', { name: 'Меню', exact: true }).tap();
  if (p === party[0]) await capture(home, '01-personal');
  p.file = await download($(home, 'game-export'));
  assert.equal(p.file.kind, 'dnd-game');
  assert.equal(p.file.character.id, p.id);
  if (process.argv.includes('--heroes')) {
    mkdirSync(join(shots, 'heroes'), { recursive: true });
    writeFileSync(join(shots, 'heroes', p.name + '.dnd.json'), JSON.stringify(p.file));
  }
  assert(p.file.profile.spells.some(spell => spell.id === p.spell), p.name + ': нет заклинания в файле');
}
async function returnToOwner(p) {
  const { home, result, initial, id } = p;
  if (!await $(home, 'result-input').count()) await home.getByRole('button', { name: 'Меню', exact: true }).tap();
  await $(home, 'result-input').setInputFiles(file('итог.json', result));
  await $(home, 'result-preview').waitFor();
  assert(await $(home, 'result-change').count() > 0);
  if (p === party[0]) await capture(home, '15-return');
  await $(home, 'result-apply').tap();
  await $(home, 'result-preview').waitFor({ state: 'hidden' });
  for (const saved of [await state(home), await state(await p.cold('denied'))]) {
    assert.deepEqual(Object.keys(saved.chars), [id]);
    const hero = saved.chars[id];
    assert.equal(hero.notes, initial.notes);
    assert.equal(hero.name, p.name);
    assert.equal(hero.hp.current, result.hp.current);
    assert.equal(hero.money.gp, result.money.gp);
    assert.equal(hero.xp, result.xp);
    assert.deepEqual(hero.slotsUsed, result.slotsUsed);
    assert.equal(hero.inventory[0].baseId, initial.inventory[0].baseId);
  }
  report.returns.push({ name: p.name, hp: result.hp.current, xp: result.xp, gp: result.money.gp, slotsUsed: result.slotsUsed });
}

let browser, child, ended, desktop, server, db, gm, tv;
let hiddenId;
const pages = new Map();
const keys = new Set();
const privateKeys = new Map();
const hiddenName = 'Часовой тумана';
async function boot() {
  child = spawn(exe, ['--test-browser', '--no-browser', '--local'], {
    env, cwd, windowsHide: true, stdio: ['pipe', 'ignore', 'inherit', 'ipc'],
  });
  ended = once(child, 'exit');
  [desktop] = await Promise.race([once(child, 'message'), ended.then(() => { throw Error('EXE не запустился'); })]);
  assert.match(desktop.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  keys.add(desktop.gm);
  const folder = readdirSync(user).find(n => /^browser-\w{6}$/.test(n));
  db = join(user, folder, 'test.sqlite');
  browser = await chromium.launch({
    headless: true, executablePath: process.env.CHROMIUM_PATH,
    args: ['--disable-background-networking', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
}
async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) child.stdin.end();
  if (ended) await ended;
}
function observe(page, role, owner) {
  page.setDefaultTimeout(9000);
  const stats = report.counts[role] ??= { received: 0, sent: 0, connections: 0, tiles: 0 };
  const channel = { role, stats, events: [], view: undefined };
  pages.set(page, channel);
  page.on('pageerror', error => issues.push(role + ': ' + error.name));
  page.on('response', response => {
    if (response.ok() && response.url().includes('/tiles/')) stats.tiles++;
  });
  page.on('websocket', ws => {
    if (ws.url() !== desktop.origin.replace('http:', 'ws:') + '/api/table') issues.push(role + ': постороннее соединение');
    stats.connections++;
    ws.on('framesent', ({ payload }) => {
      stats.sent++;
      if (payload.toString().includes('SecretHistory')) issues.push(role + ': отправлены личные заметки');
    });
    ws.on('framereceived', ({ payload }) => {
      stats.received++;
      const text = payload.toString();
      const msg = JSON.parse(text);
      const view = msg.view;
      if (owner && msg.key) privateKeys.set(msg.key, owner);
      if (text.includes('SecretHistory')) issues.push(role + ': личные заметки');
      if (role !== 'gm') {
        if (text.includes(hiddenName) || (hiddenId && text.includes(hiddenId))) issues.push(role + ': скрытый враг');
        if ([...keys].some(k => text.includes(k)) || view?.preview || view?.lobby || view?.gmHeroes ||
            view?.heroCards || view?.campaign || view?.displayKey || view?.sessionResults || view?.heroSight || view?.terrain)
          issues.push(role + ': данные мастера');
        if (party.some(p => p !== owner && (text.includes(p.id) || text.includes(p.file.transferId))))
          issues.push(role + ': данные чужого листа');
        if ([...privateKeys].some(([key, p]) => p !== owner && text.includes(key)))
          issues.push(role + ': ключ другого игрока');
        if (role === 'tv' && /"transferId"|"sessionResult"|"inventory"|"sheet":\{/.test(text)) issues.push('tv: личный лист');
      }
      if (msg.type === 'reject') issues.push(role + ': отказ ' + msg.reason);
      if (msg.type === 'view') {
        channel.view = view;
        if (view.outcome) channel.events.push(view.outcome);
      }
    });
  });
}
async function client(role, options, owner) {
  const context = await browser.newContext({ ...options, deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: true });
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === desktop.origin) return route.continue();
    issues.push(role + ': внешний запрос');
    return route.abort();
  });
  context.on('page', page => observe(page, context.pages().length > 1 ? 'tv' : role, owner));
  return context.newPage();
}
const view = page => pages.get(page).view;
const token = (id, page = gm) => view(page)?.tokens.find(t => t.id === id);

// A generated UVTT clearing. The ridge along x=4 is broken by stone steps
// at row five. No source map or personal data is required to reproduce it.
async function clearing() {
  const cell = 96;
  const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * cell}" height="${rows * cell}" viewBox="0 0 1600 900">
    <defs>
      <radialGradient id="moss"><stop stop-color="#a0a35e"/><stop offset="1" stop-color="#466746"/></radialGradient>
      <linearGradient id="stone"><stop stop-color="#353830"/><stop offset="1" stop-color="#938776"/></linearGradient>
      <g id="tree"><ellipse rx="58" ry="39" fill="#183027" opacity=".55"/>
        <path d="M-55 22L-28-11H-47L-14-55H-27L0-100L24-57H15L41-13H29L55 23Z" fill="#254737" stroke="#233e34" stroke-width="6"/>
        <path d="M-44 15L-12-17H-30L-7-54H-13L0-89L6-42L-8-31H3L-3 3Z" fill="#64815a"/>
      </g>
    </defs>
    <rect width="1600" height="900" fill="url(#moss)"/>
    <path d="M25 910Q157 738 225 598T431 456Q668 329 832 390T1216 439L1615 241"
      fill="none" stroke="#aa9058" stroke-width="102" opacity=".75"/>
    ${repeat(1000, i => `<path d="M${(i*71)%1600} ${(i*467)%900}l7 4 2-5" fill="none" opacity=".32" stroke="${i%2 ? '#2e4d37' : '#d7d480'}" stroke-width="3"/>`)}
    ${repeat(19, i => `<path d="M${363+i%2*9} ${204+i*26}l18-16 39 5 10 30-16 12-48-6Z" fill="url(#stone)" stroke="#423f38" stroke-width="4"/>`)}
    ${repeat(8, i => `<rect x="${333+i*16}" y="412" width="16" height="76" fill="#cdc095" stroke-width="3" stroke="#625444"/>`)}
    ${repeat(88, i => {
      const x = (i*499)%1600, y = (i*337)%900;
      return x < 109 || x > 1480 || y < 150 || (x > 575 && y > 739)
        ? `<use href="#tree" transform="translate(${x} ${y}) scale(${.8 + i%5*.1})"/>` : '';
    })}
  </svg>`;
  const image = (await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64');
  const point = (x, y) => ({ x, y });
  return file('Лесная тропа.dd2vtt', {
    format: .3, image, resolution: { map_origin: point(0, 0), map_size: point(cols, rows), pixels_per_grid: cell },
    line_of_sight: [], portals: [], lights: [],
  });
}
async function boxOf(element) {
  await element.scrollIntoViewIfNeeded();
  const box = await element.boundingBox();
  assert(box?.width && box.height);
  return box;
}
async function line(x, from, to) {
  const b = await boxOf(gm.locator('.board'));
  const column = b.x + x * b.width / cols;
  await gm.mouse.move(column, b.y + from * b.height / rows);
  await gm.mouse.down();
  await gm.mouse.move(column, b.y + to * b.height / rows, { steps: 12 });
  await gm.mouse.up();
}
const monsters = [
  { x: 10, y: 4, name: 'Дозорный', creature: 'Гоблин' },
  { x: 12, y: 5, name: 'Волк', creature: 'Волк' },
  { x: 13, y: 2, name: hiddenName, creature: 'Гоблин', hidden: true },
];
async function addMonster(m) {
  const board = gm.locator('.board');
  const editor = gm.locator('form.editor');
  await $(gm, 'bestiary-open').click();
  await $(gm, 'bestiary-search').fill(m.creature);
  const row = $(gm, 'bestiary-row').filter({ has: gm.getByText(m.creature, { exact: true }) }).first();
  await row.waitFor();
  const box = await boxOf(board);
  await row.dragTo(board, { targetPosition: { x: box.width * (m.x + .5) / cols, y: box.height * (m.y + .5) / rows } });
  await editor.getByLabel('Имя', { exact: true }).fill(m.name);
  await editor.getByLabel('Скрыть от игроков').setChecked(!!m.hidden);
  await editor.locator('summary').click();
  // Synthetic HP budget to keep the same initiative order after both rounds.
  await editor.getByLabel('Максимум хитов').fill('250');
  await editor.getByText('Поставить на карту · ' + coord(m)).click();
  const placed = await until('Не поставлен ' + m.name, () => view(gm).tokens.find(t => t.name === m.name));
  assert.equal(coord(placed), coord(m));
  assert.equal(placed.health.current, 250);
  assert(placed.stats.creature.srd);
  assert.equal(!!placed.hidden, !!m.hidden);
  m.id = placed.id;
  if (m.hidden) hiddenId = m.id;
}
async function prepare() {
  phase('Отдельная кампания, импорт карты, рельеф и противники из бестиария');
  gm = await client('gm', { viewport: { width: 1536, height: 900 } });
  await gm.goto(desktop.launch);
  await $(gm, 'campaign-open').click();
  await $(gm, 'campaign-create').click();
  await $(gm, 'campaign-name').fill('Лесная тропа');
  await $(gm, 'campaign-save').click();
  await $(gm, 'campaign-open').filter({ hasText: 'Лесная тропа' }).waitFor();
  assert(!view(gm).tokens.length && view(gm).curtain);
  await $(gm, 'map-file').setInputFiles(await clearing());
  await gm.getByText('Поле 16 × 9').waitFor();
  await $(gm, 'calibration-save').click();
  await gm.locator('.tile-layer img[src^="blob:"]').first().waitFor();
  await $(gm, 'relief-open').click();
  await $(gm, 'relief-tab-edge').click();
  await $(gm, 'relief-cliff').click();
  await line(4, 2, 7);
  await $(gm, 'relief-stairs').click();
  await line(4, 4, 5);
  await capture(gm, '02-ridge');
  await $(gm, 'relief-field').click();
  await $(gm, 'relief-show').check();
  await $(gm, 'relief-apply').click();
  await $(gm, 'relief-apply').waitFor({ state: 'detached' });
  const edges = view(gm).terrain.relief.edges;
  assert.equal(edges['3,4,E'], 'stairs');
  assert.equal(Object.values(edges).filter(v => v === 'cliff').length, 4);
  for (const m of monsters) await addMonster(m);
  await capture(gm, '03-scene');
  await broadcast();
  await $(tv, 'intermission').waitFor();
  await $(gm, 'broadcast-curtain').click();
  await until('Мастер не открыл локацию', () => !view(gm).curtain);
}
async function broadcast() {
  const opened = gm.context().waitForEvent('page');
  await $(gm, 'broadcast-open').click();
  tv = await opened;
  await tv.setViewportSize({ width: 1920, height: 1080 });
}
async function lobby() {
  await gm.getByRole('button', { name: /^Пригласить/ }).click();
  await $(gm, 'lobby').waitFor();
}
async function joinParty() {
  phase('Чтение QR с экрана, четыре импорта и поочерёдный допуск');
  await lobby();
  await $(gm, 'lobby-start').click();
  const { data, info } = await sharp(await tv.locator('.invitation img').screenshot()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const qr = jsQR(new Uint8ClampedArray(data), info.width, info.height);
  assert(qr, 'QR не распознан');
  const link = new URL(qr.data);
  const code = link.searchParams.get('code');
  assert.equal(link.origin, desktop.origin);
  assert.equal(link.pathname, '/sheet/');
  assert.equal(code, await tv.locator('.invitation strong').innerText());
  await capture(tv, '04-invite');
  for (const p of party) {
    const page = p.page = await client(p.name, { ...devices['Pixel 7'], viewport: { width: 390, height: p.width } }, p);
    await page.goto(link.href);
    await $(page, 'game-file').setInputFiles(file(p.name + '.dnd.json', p.file));
    await $(page, 'game-preview').waitFor();
    assert.equal(await $(page, 'sheet-code').inputValue(), code);
    if (p === party[0]) await capture(page, '05-preview');
    await $(page, 'sheet-join').tap();
    await $(page, 'lobby-waiting').waitFor();
    await $(gm, 'lobby-request').getByText(p.name, { exact: true }).waitFor();
    assert.equal(await $(page, 'table-map').count(), 0);
    assert(!view(page)?.tokens?.length);
    await battlePhone(page, { width: p.width, height: 390 });
    await $(gm, 'lobby-accept').click();
    await $(page, 'sheet-connected').waitFor();
    p.token = view(page).self;
    assert.equal(view(page).sheet.characterId, p.id);
    assert.equal(token(p.token).name, p.name);
    assert.equal(token(p.token).x, 2);
    assert.equal(token(p.token).y, 4 + party.indexOf(p));
  }
  assert.equal(view(gm).activeTransfers, 4);
  assert.equal(new Set(privateKeys.values()).size, 4);
  await capture(gm, '06-party');
  await gm.keyboard.press('Escape');
  await gm.getByText('Закрыть вход и убрать QR с ТВ').click();
  await tv.getByTitle('Мира · C5').waitFor();
}
async function initiative() {
  phase('Броски инициативы игроков, старт боя');
  await $(gm, 'collect-open').click();
  await Promise.all(party.map(async p => {
    const page = p.page;
    const enter = $(page, 'sheet-score-enter');
    await enter.or($(page, 'player-score-roll')).first().waitFor();
    if (await enter.isVisible()) await enter.tap();
    await $(page, 'player-score-roll').tap();
    await $(page, 'player-score-value').waitFor();
    const roll = await until(p.name + ': нет инициативы', () => view(gm).initiativeCall?.entries[p.token]);
    assert.equal(roll.kind, 'digital');
    assert.equal(roll.total, roll.faces[0] + p.file.profile.initiative);
  }));
  assert.equal(await $(gm, 'collect-result').count(), 4);
  await capture(gm, '07-scores');
  await $(gm, 'collect-start').click();
  await $(gm, 'collect-confirm').click();
  await until('Не начат бой', () => view(gm).initiative?.round === 1);
  const queue = view(gm).initiative.order;
  assert.deepEqual(new Set(queue), new Set([...party.map(p => p.token), ...monsters.filter(m => !m.hidden).map(m => m.id)]));
  for (const p of party) {
    await $(p.page, 'table-map').waitFor();
    await p.page.locator('.tile-layer img[src^="blob:"]').first().waitFor();
    assert.deepEqual(view(p.page).initiative.order, queue);
    assert.equal(view(p.page).ground.relief.edges['3,4,E'], 'stairs');
  }
  assert.deepEqual(view(tv).initiative.order, queue);
  await capture(tv, '08-battle');
}

async function overview(map) {
  const button = map.getByRole('button', { name: 'Вся карта' });
  if (await button.isVisible()) await button.tap();
  await map.locator('.board:not(.enlarged)').waitFor();
}
async function move(p) {
  const page = p.page;
  const map = $(page, 'table-map');
  const at = token(p.token);
  const to = { x: p === party[0] ? 4 : 3, y: at.y };
  if (p === party[0]) await capture(page, '09-hud');
  await overview(map);
  const box = await boxOf(map.locator('.board'));
  await page.touchscreen.tap(box.x + (to.x + .5) * box.width / cols, box.y + (to.y + .5) * box.height / rows);
  const confirm = $(page, 'move-confirm').filter({ hasText: coord(to) });
  await confirm.waitFor();
  if (p === party[0]) await capture(page, '09-stairs');
  await confirm.tap();
  await until(p.name + ': движение не принято', () => token(p.token).x === to.x);
  const actor = token(p.token);
  assert.equal(actor.y, to.y);
  assert.equal(actor.movement.spent, (to.x - at.x) * 5);
  await until('Движение не получено ТВ и игроками', () =>
    [tv, ...party.map(player => player.page)].every(page => token(p.token, page)?.x === to.x));
  report.moves.push({ name: p.name, from: coord(at), to: coord(to), feet: actor.movement.spent });
}
async function aim(p, round) {
  const page = p.page;
  await $(page, 'hud-spells').tap();
  if (p === party[0] && round === 1) await capture(page, '10-spells');
  await page.locator('[data-spell="' + p.spell + '"]').tap();
  const map = $(page, 'spell-map');
  await map.waitFor();
  await $(page, 'aim-expand').tap();
  await map.locator('.board').waitFor();
  await overview(map);
  const area = p.spell === 'fireball' || p.spell === 'shatter';
  const targets = area ? (p.spell === 'fireball' ? monsters : monsters.slice(1)) :
    [{ id: p.spell === 'magic-missile' ? monsters[0].id : party[round - 1].token }];
  if (area) {
    await map.getByRole('button', { name: /Сфера/ }).tap();
    const box = await boxOf(map.locator('.area-aim'));
    const x = p.spell === 'shatter' ? 13 : 12;
    await page.touchscreen.tap(box.x + x * box.width / cols, box.y + 4 * box.height / rows);
    const hits = $(map, 'spell-hits');
    await hits.filter({ hasText: 'Волк' }).waitFor();
    assert(!(await hits.innerText()).includes(hiddenName));
    assert.equal(await map.locator('.piece.area-hit').count(), targets.length - 1);
    if (p === party[0] && round === 1) await capture(page, '10-fireball');
  } else {
    await map.locator('.piece[data-id="' + targets[0].id + '"]').tap();
  }
  assert(await $(page, 'aim-resolve').isChecked(), p.name + ': автоматический расчёт отключён');
  return targets.map(t => t.id);
}
async function journal(event) {
  const viewport = gm.viewportSize();
  await $(gm, 'gm-combat-log').filter({ hasText: event.label }).click();
  const entry = $(gm, 'gm-result');
  await entry.waitFor();
  assert.equal(await $(entry, 'gm-result-target').count(), 3);
  for (const hit of event.results) {
    const target = $(entry, 'gm-result-target').filter({ hasText: token(hit.id).name });
    const text = await target.innerText();
    assert.match(text, /Спасбросок/);
    assert(text.includes('−' + hit.applied));
    assert.equal(text.includes('Скрыто'), hit.id === hiddenId);
    assert(await $(target, 'gm-result-edit').isEnabled());
  }
  assert(await $(entry, 'gm-result-undo').isEnabled());
  // Keep the entire result, including the hidden target, in the showcase.
  await gm.setViewportSize({ width: 1600, height: 1280 });
  await capture(gm, '11-gm-result');
  await gm.keyboard.press('Escape');
  await entry.waitFor({ state: 'hidden' });
  await gm.setViewportSize(viewport);
}
async function displayFireball(event, visible) {
  // The initiative order is random. Earlier spells may still be playing.
  const banner = kind => tv.locator('.dice-display[data-stage="' + kind + '"]').filter({ hasText: event.label });
  await banner('save').waitFor({ timeout: 25000 });
  await delay(450);
  await capture(tv, '12-tv-save');
  await banner('damage').waitFor();
  const losses = tv.locator('.tv-pin[data-impact=damage] [data-testid=tv-loss]');
  await losses.nth(1).waitFor();
  assert.equal(await losses.count(), 2);
  assert.equal(Number(await banner('damage').locator('.dice-value').innerText()), event.shared.total);
  for (const id of visible) {
    const pin = tv.locator('.tv-pin[data-piece="' + id + '"] [data-testid=tv-loss]');
    assert.equal(await pin.innerText(), '−' + event.results.find(r => r.id === id).applied);
  }
  await delay(650);
  await capture(tv, '12-tv-damage');
}
const used = (id, page = gm) => token(id, page).slots.levels.map(level => level.max - level.current);
async function cast(p, round) {
  const page = p.page;
  const source = p.file.profile.spells.find(s => s.id === p.spell);
  const targets = await aim(p, round);
  const before = new Map(view(gm).tokens.map(t => [t.id, t.health.current]));
  const events = pages.get(gm).events;
  const count = events.length;
  await $(page, 'sheet-cast').tap();
  const event = await until('Нет расчёта для ' + p.name, () => events[count]);
  assert.equal(event.actor, p.token);
  assert.equal(event.pending, undefined, event.pending);
  assert.deepEqual(new Set(event.results.map(r => r.id)), new Set(targets));
  assert.equal(event.results.length, targets.length);
  const details = [];
  for (const r of event.results) {
    const t = token(r.id);
    assert.equal(r.pending, undefined, r.pending);
    if (event.shared) {
      assert.equal(r.saved, r.save.total >= source.save.dc);
      assert.equal(r.amount, r.saved ? Math.floor(event.shared.total / 2) : event.shared.total);
    } else assert.equal(r.amount, (r.healing ?? r.damage).total);
    assert(r.amount > 0);
    const expected = r.healing ? Math.min(before.get(r.id) + r.amount, t.health.max) : before.get(r.id) - r.amount;
    assert.equal(t.health.current, expected);
    assert.equal(r.applied, Math.abs(expected - before.get(r.id)));
    details.push({ target: t.name, hidden: !!t.hidden, saved: r.saved, save: r.save?.total,
      before: before.get(r.id), after: expected, applied: r.applied });
  }
  const actor = token(p.token);
  if (source.economy === 'bonus') assert(actor.actions.bonus);
  else assert.equal(actor.actions.action, 'used');
  assert.equal(used(p.token)[source.level - 1], round);
  await until('Не сохранена ячейка в игровом листе', () =>
    used(p.token, page)[source.level - 1] === round);
  await page.waitForFunction(({ id, level, round }) =>
    JSON.parse(localStorage.getItem('dnd-sheet-v1')).state.chars[id].slotsUsed[level - 1] === round,
    { id: p.id, level: source.level, round });
  const visible = targets.filter(id => id !== hiddenId);
  for (const receiver of [tv, ...party.map(h => h.page)]) {
    const projection = await until('Нет публичного результата', () => pages.get(receiver).events.find(e => e.id === event.id));
    assert.deepEqual(new Set(projection.results.map(r => r.id)), new Set(visible));
    assert.deepEqual(projection.shared, event.shared);
    for (const r of projection.results) assert.deepEqual(r, event.results.find(row => row.id === r.id));
  }
  report.events.push({ round, name: p.name, spell: event.label, shared: event.shared?.total,
    slot: source.level, used: round, publicTargets: visible.length, details });
  if (p === party[0] && round === 1) {
    await Promise.all([journal(event), displayFireball(event, visible)]);
    report.checks.push('Журнал мастера показывает три цели, на ТВ всплывают две суммы урона');
  }
  if (await $(page, 'hud-close').isVisible()) await $(page, 'hud-close').tap();
}

async function interrupt(p) {
  phase('Обрыв связи после списания ячейки, повторное открытие без QR и файла');
  const { page } = p;
  const before = pages.get(page).stats.connections;
  const afterCast = token(p.token);
  const roster = view(gm).tokens.length;
  await page.context().setOffline(true);
  await page.goto('about:blank');
  await until('Сервер не заметил обрыв', () => !view(gm).online?.includes(p.token));
  await page.context().setOffline(false);
  await page.goto(desktop.origin + '/sheet/');
  await $(page, 'hud-spells').waitFor();
  assert.equal(view(page).self, p.token);
  assert.equal(view(page).sheet.characterId, p.id);
  assert(pages.get(page).stats.connections > before);
  assert.equal(view(gm).tokens.length, roster);
  assert.deepEqual(token(p.token), afterCast);
  assert.deepEqual(used(p.token, page), used(p.token));
  assert.equal((await state(page)).chars[p.id].slotsUsed[2], 1);
  report.checks.push('Повторный вход Миры с сохранённой ячейкой');
}
async function advance() {
  const { initiative, turn } = view(gm);
  const actor = token(turn);
  const p = party.find(h => h.token === turn);
  const index = initiative.order.indexOf(turn);
  assert(index >= 0);
  const next = initiative.order[(index + 1) % initiative.order.length];
  const round = initiative.round + (index === initiative.order.length - 1 ? 1 : 0);
  if (p) {
    await $(p.page, 'table-map').getByRole('button', { name: 'Завершить ход' }).tap();
  } else await gm.getByRole('button', { name: 'Следующий ход' }).click();
  await until('Не перешёл ход: ' + actor.name, () =>
    [gm, tv, ...party.map(h => h.page)].every(page => view(page).turn === next && view(page).initiative?.round === round));
  report.turns.push({ actor: actor.name, round: initiative.round, next: token(next).name });
}
async function play(round) {
  phase('Раунд ' + round);
  const order = view(gm).initiative.order;
  for (const id of order) {
    assert.equal(view(gm).turn, id);
    const p = party.find(h => h.token === id);
    if (p) {
      await $(p.page, 'hud-spells').waitFor();
      phase(p.name + ' • ' + p.spell);
      if (round === 1) await move(p);
      await cast(p, round);
      if (round === 1 && p === party[0]) await interrupt(p);
    }
    await advance();
  }
  assert.equal(view(gm).initiative.round, round + 1);
  assert.equal(view(gm).turn, order[0]);
}

// Compare what the GM actually saw with both the journal and the reopened
// clients. In particular, a restart cannot advance the round or reset spells.
function snapshot(scene) {
  return {
    turn: scene.turn, round: scene.initiative.round, order: scene.initiative.order,
    relief: scene.terrain.relief,
    tokens: scene.tokens.map(t => ({
      id: t.id, cell: coord(t), hp: t.health, hidden: !!t.hidden,
      actions: t.actions, spent: t.movement.spent, slots: t.slots,
    })),
  };
}
function checkJournal(expected, closed) {
  const index = new DatabaseSync(db, { readOnly: true });
  const id = index.prepare('SELECT id FROM games WHERE active=1').get().id;
  index.close();
  assert.match(id, /^[a-f0-9-]{36}$/);
  const active = new DatabaseSync(db + '.' + id + '.sqlite', { readOnly: true });
  try {
    const row = active.prepare('SELECT id, snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
    const data = JSON.parse(row.snapshot);
    const scene = data.scenes.find(s => s.id === data.activeId);
    assert.deepEqual(snapshot(scene), expected);
    assert.equal(Object.keys(data.sheets).length, 4);
    if (closed) {
      assert.equal(data.sessionResults.length, 4);
      for (const p of party) assert.deepEqual(data.sessionResults.find(r => r.characterId === p.id), p.result);
    }
    assert.equal(active.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    report.checks.push({ sqlite: 'ok', row: row.id, closed, round: expected.round,
      turn: scene.tokens.find(t => t.id === scene.turn).name, compared: scene.tokens.length });
  } finally {
    active.close();
  }
}
async function reopen(expected) {
  const version = readdirSync(join(user, 'runtime')).find(n => /^[a-f0-9]{24}$/.test(n));
  const file = join(user, 'runtime', version, 'server.mjs');
  const { openTable } = await import(pathToFileURL(file).href);
  server = await openTable(db, Number(new URL(desktop.origin).port), '127.0.0.1');
  assert.equal(server.origin, desktop.origin);
  desktop = { origin: server.origin, gm: server.gm, launch: server.launch() };
  keys.add(desktop.gm);
  gm = await client('gm', { viewport: { width: 1366, height: 768 } });
  await gm.goto(desktop.launch);
  await $(gm, 'broadcast-open').waitFor();
  assert.deepEqual(snapshot(view(gm)), expected);
}
async function pauseAndCrash() {
  phase('Пауза, закрытие проекций и возобновление боя');
  const before = snapshot(view(gm));
  await $(gm, 'broadcast-curtain').click();
  await $(tv, 'intermission').waitFor();
  const audience = [tv, ...party.map(h => h.page)];
  await until('Пауза не скрыла карту', () => audience.every(page => {
    const v = view(page);
    return v.paused && v.curtain && !v.tokens.length && !v.map && !v.art;
  }));
  await $(gm, 'broadcast-curtain').click();
  await until('Показ не возобновился', () => audience.every(page =>
    !view(page).paused && view(page).turn === before.turn && view(page).initiative?.round === before.round));
  assert.deepEqual(snapshot(view(gm)), before);
  report.checks.push('Приватная пауза и возобновление с тем же состоянием');
  phase('Аварийное завершение тестового EXE и сверка SQLite');
  const checks = party.map(p => ({ connections: pages.get(p.page).stats.connections,
    issued: pages.get(p.page).events.length, slots: used(p.token) }));
  // These two roles use volatile credentials. Reopen both from the host
  // after its restart. Player pages and their browser contexts stay open.
  await gm.context().close();
  assert(child.kill('SIGKILL'));
  const [code] = await ended;
  assert.notEqual(code, 0);
  checkJournal(before, false);
  phase('Перезапуск извлечённого сервера EXE на том же порту и подключение игроков');
  await reopen(before);
  await broadcast();
  await tv.getByTitle('Мира · E5').waitFor();
  await until('Не восстановились места за столом', () => view(gm).online?.length === 4, 18000);
  for (const [index, p] of party.entries()) {
    await p.page.locator('[data-testid=hud-more][data-status=connected]').waitFor();
    assert(pages.get(p.page).stats.connections > checks[index].connections);
    assert.equal(pages.get(p.page).events.length, checks[index].issued);
    assert.equal(view(p.page).self, p.token);
    assert.equal(view(p.page).turn, before.turn);
    assert.deepEqual(used(p.token, p.page), checks[index].slots);
    assert.equal(view(p.page).sheet.characterId, p.id);
    assert(!view(p.page).tokens.some(t => t.id === hiddenId));
  }
  assert.equal(pages.get(tv).events.length, 0);
  assert.deepEqual(snapshot(view(gm)), before);
  await capture(gm, '13-resume');
  report.checks.push('Четыре игрока вернулись без повторной отправки файлов или воспроизведения старого урона');
}
async function finish() {
  phase('Награды мастера, завершение встречи и скачивание четырёх итогов');
  await lobby();
  for (const [index, p] of party.entries()) {
    const row = $(gm, 'lobby-player').and(gm.locator('[data-id="' + p.token + '"]'));
    await $(row, 'lobby-reward').click();
    await $(gm, 'reward-gp').fill(String(5 + index));
    await $(gm, 'reward-xp').fill(String(100 + index));
    await $(gm, 'reward-confirm').click();
    await $(gm, 'lobby-grant').waitFor({ state: 'hidden' });
    await until('Не выдана награда', () => view(p.page).sheet.xp === 6700 + index);
  }
  const expected = snapshot(view(gm));
  await $(gm, 'lobby-finish').click();
  await $(gm, 'lobby-confirm').click();
  await $(gm, 'lobby-results').waitFor();
  await capture(gm, '14-results');
  for (const [index, p] of party.entries()) {
    const result = p.result = await download($(p.page, 'game-result-download'));
    assert.equal(result.kind, 'dnd-result');
    assert.equal(result.name, p.name);
    assert.equal(result.characterId, p.id);
    assert.equal(result.transferId, p.file.transferId);
    assert.equal(result.xp, 6700 + index);
    assert.equal(result.money.gp, 22 + index);
    assert.equal(result.hp.current, token(p.token).health.current);
    assert.equal(result.slotsUsed.reduce((a, b) => a + b), 2);
    assert.deepEqual(result.slotsUsed.slice(0, used(p.token).length), used(p.token));
    for (const key of [...keys, ...privateKeys.keys()]) assert(!JSON.stringify([result, p.file]).includes(key));
    await until('Не получен итог владельца', () => view(p.page).sessionResult);
    assert.deepEqual(view(p.page).sessionResult, result);
  }
  for (const ctx of browser.contexts()) await ctx.close();
  await server.app.close();
  checkJournal(expected, true);
  phase('Повторная выдача итогов мастером после штатного перезапуска');
  await reopen(expected);
  await lobby();
  for (const p of party) {
    const button = gm.getByRole('button', { name: 'Скачать итоги · ' + p.name });
    assert.deepEqual(await download(button), p.result);
  }
  report.checks.push('Повторно выданные мастером четыре итога идентичны файлам игроков');
  phase('Возврат героев в исходные автономные листы и холодный запуск');
  await Promise.all(party.map(returnToOwner));
}

// Keep all four independent personal origins offline until their owner imports
// the result. The fixture removes only the temporary profiles that it created.
async function rehearse(index = 0) {
  if (index < party.length) return withOfflinePwa(dist, async fixture => {
    const p = party[index];
    phase('Холодный запуск личной PWA без сети и экспорт • ' + p.name);
    await personal(p, fixture);
    await rehearse(index + 1);
  }, cwd);
  assert.equal(new Set(party.map(p => p.id)).size, 4);
  await boot();
  await prepare();
  await joinParty();
  await initiative();
  await play(1);
  await pauseAndCrash();
  await play(2);
  await finish();
  assert.equal(report.turns.length, 12);
  assert.equal(report.events.length, 8);
  assert.equal(report.moves.length, 4);
  assert.equal(report.returns.length, 4);
  assert.equal(Object.keys(report.counts).length, 6);
  for (const stats of Object.values(report.counts)) assert(stats.received && stats.sent && stats.tiles);
  assert.deepEqual(issues, []);
}

try {
  await rehearse();
  report.passed = true;
  phase('Партия пройдена');
} catch (error) {
  await Promise.all([...pages].map(async ([page, { role }]) => {
    if (!page.isClosed()) await page.screenshot({ path: join(shots, 'debug-' + role + '.png') }).catch(() => {});
  }));
  throw Error(String(error.stack).replace(/[a-f0-9]{32,}/gi, '[скрыто]'));
} finally {
  await browser?.close();
  await server?.app.close();
  await stop();
  report.elapsed = Math.round(performance.now() - started);
  writeFileSync(join(shots, 'night.json'), JSON.stringify(report, null, 2));
}
