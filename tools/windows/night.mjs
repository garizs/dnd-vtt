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
import { heroNumbers, sameHero } from '../../spikes/server/hero-files.ts';
import { testId } from '../../packages/shared/src/table/test-ids.ts';
import { figure } from '../../spikes/server/find.ts';
import { curtain } from '../../spikes/server/hero-live.ts';
import { beginFight, callFight, hands, openCampaigns, openTv, passTurn, showCode, showScene } from '../../spikes/server/master.ts';
import { closePrep, edgeAlong, openScene, putMob, tuneMob } from '../../spikes/server/prep-hand.ts';
import { heroBadge, heroCards, heroTitle, openMenu, tableButton } from '../../spikes/server/sheet-page.ts';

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
/** The one map screen of a phone, in a fight and between fights. */
const phone = page => $(page, 'next-phone');
/** The big button in its corner. */
const main = page => phone(page).locator('[data-main]');
const endTurn = page => phone(page).getByRole('button', { name: 'Конец хода', exact: true });
/** A finger on the map. x and y are cells with fractions. The world of the field is its only child without a mark of its own. */
async function touch(page, x, y) {
  const box = await boxOf($(page, 'next-field').locator('> div').first()), { width, height } = page.viewportSize();
  const at = { x: box.x + x * box.width / cols, y: box.y + y * box.height / rows };
  assert(at.x > 0 && at.y > 0 && at.x < width && at.y < height, 'Точка не на экране');
  await page.touchscreen.tap(at.x, at.y);
}
const file = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
const state = page => page.evaluate(() => JSON.parse(localStorage.getItem('dnd-sheet-v1')).state);
async function capture(page, id) {
  await page.evaluate(() => document.fonts.ready);
  const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(width <= 1, id + ': лишняя ширина ' + width);
  await page.screenshot({ path: join(shots, id + '.png'), animations: 'disabled' });
  report.shots.push({ id, ...page.viewportSize() });
}
/** own: the file the owner saves from his sheet. It carries the notes, the file of the GM never does. */
async function download(button, own = false) {
  const ready = button.page().waitForEvent('download', { timeout: 9000 });
  const [result] = await Promise.all([ready, button.click()]);
  assert(result.suggestedFilename().endsWith('.json'));
  const data = readFileSync(await result.path(), 'utf8');
  const saved = JSON.parse(data);
  // The books of the hero call the parts of a rule its owner and so on.
  assert(!/"(token|secret|campaign|owner|seat|sessionKey|gmKey|displayKey)"\s*:/
    .test(JSON.stringify({ ...saved, character: { ...saved.character, supplement: undefined } })));
  assert(own || !/SecretHistory|"notes"\s*:/.test(data));
  return saved;
}

// Synthetic level-five heroes with separate browser profiles and export IDs.
const party = [
  { name: 'Мира', cls: 'wizard', spell: 'fireball', tile: 'Огненный шар', sub: 'evocation', width: 844 },
  { name: 'Ивар', cls: 'sorcerer', spell: 'magic-missile', tile: 'Волшебная стрела', width: 800 },
  { name: 'Лира', cls: 'bard', spell: 'shatter', tile: 'Дребезги', width: 896 },
  { name: 'Норин', cls: 'cleric', spell: 'healing-word', tile: 'Лечащее слово', width: 740 },
];
async function personal(p, { warm, cold }) {
  const hero = {
    v: 1, created: true, id: 'synthetic-' + p.cls, name: p.name, raceId: 'human', notes: 'SecretHistory-' + p.cls,
    classes: [{ classId: p.cls, level: 5, subclassId: p.sub ?? null, hpRolls: [] }],
    base: { str: 10, dex: 13, con: 14, int: 15, wis: 15, cha: 15 },
    hp: { current: 14, temp: 0 }, spells: [{ id: p.spell, classId: p.cls, prepared: true }],
    xp: 6600, money: { gp: 17, sp: 5, pp: 0, ep: 0, cp: 0 },
    inventory: [{ uid: 'bag', baseId: 'backpack', magicId: null, custom: null, qty: 1, equipped: false, attuned: false }],
  };
  const chooser = warm.waitForEvent('filechooser');
  await warm.getByRole('button', { name: /Открыть файл/ }).tap();
  await (await chooser).setFiles(file('лист.json', { format: 'dnd-sheet-backup', version: 1, characters: [hero] }));
  await heroTitle(warm, p.name).or(heroCards(warm, p.name)).first().waitFor();
  const first = await state(warm);
  assert.equal(Object.keys(first.chars).length, 1);
  p.id = Object.keys(first.chars)[0];
  p.initial = first.chars[p.id];
  const home = await cold('denied');
  p.home = home;
  p.cold = cold;
  if (await heroCards(home).count()) await heroCards(home, p.name).tap();
  await heroTitle(home, p.name).waitFor();
  await home.getByRole('button', { name: 'Меню', exact: true }).tap();
  if (p === party[0]) await capture(home, '01-personal');
  p.file = await download($(home, 'hero-save'), true);
  assert.equal(p.file.kind, 'dnd-hero');
  assert.equal(p.file.character.id, p.id);
  assert.equal(p.file.character.notes, p.initial.notes);
  if (process.argv.includes('--heroes')) {
    mkdirSync(join(shots, 'heroes'), { recursive: true });
    // These files may be given to anybody, so they have no diary.
    writeFileSync(join(shots, 'heroes', p.name + '.dnd.json'), JSON.stringify({ ...p.file, character: { ...p.file.character, notes: '' } }));
  }
  assert(p.file.character.spells.some(spell => spell.id === p.spell), p.name + ': нет заклинания в файле');
}
async function returnToOwner(p) {
  const { home, initial, id } = p, result = p.back.character;
  if (!await $(home, 'hero-file').count()) await home.getByRole('button', { name: 'Меню', exact: true }).tap();
  await $(home, 'hero-file').setInputFiles(file(p.name + '.dnd.json', p.back));
  await $(home, 'hero-file-card').waitFor();
  if (p === party[0]) await capture(home, '15-return');
  await $(home, 'hero-replace').tap();
  await $(home, 'hero-file-card').waitFor({ state: 'hidden' });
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

let browser, child, ended, desktop, server, db, gm, tv, stand;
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
      const sent = JSON.parse(payload.toString());
      if (owner && sent.type === 'join') owner.profile = sent.profile;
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
        if (party.some(p => p !== owner && (text.includes(p.id) || text.includes(p.file.file))))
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
const monsters = [
  { x: 10, y: 4, name: 'Дозорный', creature: 'goblin' },
  { x: 12, y: 5, name: 'Волк', creature: 'wolf' },
  { x: 13, y: 2, name: hiddenName, creature: 'goblin', hidden: true },
];
async function addMonster(m) {
  const [id] = await putMob(stand, m.creature, m, { hidden: !!m.hidden });
  // Synthetic HP budget to keep the same initiative order after both rounds.
  await tuneMob(stand, id, { name: m.name, hp: 250 });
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
  stand = hands(gm, { origin: desktop.origin, key: desktop.gm });
  await gm.goto(desktop.launch);
  await openCampaigns(stand);
  await $(gm, 'campaign-create').click();
  await $(gm, 'campaign-name').fill('Лесная тропа');
  await $(gm, 'campaign-save').click();
  await until('Кампания не открылась', () => view(gm)?.campaign?.name === 'Лесная тропа');
  assert(!view(gm).tokens.length && view(gm).curtain);
  await showScene(stand, 'Лесная тропа', await clearing());
  await gm.getByTestId(testId('map-tile')).first().waitFor();
  assert.deepEqual([view(gm).grid.cols, view(gm).grid.rows], [cols, rows]);
  await openScene(stand, 'Лесная тропа');
  await edgeAlong(stand, [{ x: 4, y: 2 }, { x: 4, y: 7 }], 'ledge');
  await edgeAlong(stand, [{ x: 4, y: 4 }, { x: 4, y: 5 }], 'stairs');
  await capture(gm, '02-ridge');
  const edges = await until('Нет рельефа на карте', () => view(gm).terrain?.relief?.edges);
  assert.equal(edges['3,4,E'], 'stairs');
  assert.equal(Object.values(edges).filter(v => v === 'cliff').length, 4);
  for (const m of monsters) await addMonster(m);
  await closePrep(stand);
  await capture(gm, '03-scene');
  tv = await openTv(stand);
  await $(tv, 'intermission').waitFor();
  await curtain(stand, false);
}
async function lobby() {
  await gm.getByTestId(testId('invite-open')).click();
  await $(gm, 'lobby').waitFor();
}
async function joinParty() {
  phase('Чтение QR с экрана, четыре импорта, каждый сразу за столом');
  await lobby();
  // A new campaign keeps the QR off the TV until the GM asks for it.
  await $(gm, 'invite-toggle').click();
  const { data, info } = await sharp(await tv.getByTestId(testId('invite-qr')).screenshot()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const qr = jsQR(new Uint8ClampedArray(data), info.width, info.height);
  assert(qr, 'QR не распознан');
  const link = new URL(qr.data);
  const code = link.searchParams.get('code');
  assert.equal(link.origin, desktop.origin);
  assert.equal(link.pathname, '/sheet/');
  assert.equal(code, await tv.getByTestId(testId('invite-code')).innerText());
  await capture(tv, '04-invite');
  const asked = pages.get(gm).stats.sent;
  for (const p of party) {
    const page = p.page = await client(p.name, { ...devices['Pixel 7'], viewport: { width: 390, height: p.width } }, p);
    await page.goto(link.href);
    await $(page, 'game-file').setInputFiles(file(p.name + '.dnd.json', p.file));
    await $(page, 'game-preview').waitFor();
    assert.equal(await $(page, 'sheet-code').inputValue(), code);
    if (p === party[0]) await capture(page, '05-preview');
    assert(!view(page));
    await battlePhone(page, { width: p.width, height: 390 });
    await $(page, 'sheet-join').tap();
    await phone(page).waitFor();
    p.token = view(page).self;
    assert.equal(view(page).sheet.characterId, p.id);
    assert.equal(token(p.token).name, p.name);
    assert.equal(token(p.token).x, 2);
    assert.equal(token(p.token).y, 4 + party.indexOf(p));
  }
  // The GM has not had to let anybody in, and can send each hero home.
  assert.equal(pages.get(gm).stats.sent, asked);
  await until('Мастер видит не всех героев', () => Object.values(view(gm).heroCards ?? {}).filter(card => card.home).length === 4);
  assert.equal(new Set(privateKeys.values()).size, 4);
  await capture(gm, '06-party');
  await gm.keyboard.press('Escape');
  await showCode(stand, false);
  await figure(tv, 'Мира · C5').waitFor();
}
async function initiative() {
  phase('Броски инициативы игроков, старт боя');
  await callFight(stand);
  await Promise.all(party.map(async p => {
    const page = p.page;
    await main(page).and(page.getByRole('button', { name: 'Бросить инициативу', exact: true })).tap();
    const roll = await until(p.name + ': нет инициативы', () => view(gm).initiativeCall?.entries[p.token]);
    assert.equal(roll.kind, 'digital');
    assert.equal(roll.total, roll.faces[0] + p.profile.initiative);
  }));
  assert.equal(Object.keys(view(gm).initiativeCall.entries).length, 4);
  await capture(gm, '07-scores');
  await beginFight(stand);
  await until('Не начат бой', () => view(gm).initiative?.round === 1);
  const queue = view(gm).initiative.order;
  assert.deepEqual(new Set(queue), new Set([...party, ...monsters].map(one => one.token ?? one.id)));
  // The hidden foe waits for his turn in the queue of the GM alone.
  const open = queue.filter(id => id !== hiddenId);
  for (const p of party) {
    await phone(p.page).getByTestId(testId('map-tile')).first().waitFor();
    assert.deepEqual(view(p.page).initiative.order, open);
    assert.equal(view(p.page).ground.relief.edges['3,4,E'], 'stairs');
  }
  assert.deepEqual(view(tv).initiative.order, open);
  await capture(tv, '08-battle');
}

/** Two fingers together: the whole map on the screen, as a player does it before a large area. */
async function overview(page) {
  const cdp = await page.context().newCDPSession(page), { width, height } = page.viewportSize();
  const fingers = (type, gap) => cdp.send('Input.dispatchTouchEvent', { type,
    touchPoints: type === 'touchEnd' ? [] : [-1, 1].map((side, id) => ({ id, x: width / 2 + side * gap, y: height / 2 })) });
  await fingers('touchStart', 180);
  for (let gap = 170; gap >= 20; gap -= 10) await fingers('touchMove', gap);
  await fingers('touchEnd');
  await cdp.detach();
}
async function move(p) {
  const page = p.page;
  const at = token(p.token);
  const to = { x: p === party[0] ? 4 : 3, y: at.y };
  if (p === party[0]) await capture(page, '09-hud');
  // The hero goes at once: nothing on this way asks a question.
  await touch(page, to.x + .5, to.y + .5);
  await until(p.name + ': движение не принято', () => token(p.token).x === to.x);
  const actor = token(p.token);
  assert.equal(actor.y, to.y);
  assert.equal(actor.movement.spent, (to.x - at.x) * 5);
  if (p === party[0]) await capture(page, '09-stairs');
  await until('Движение не получено ТВ и игроками', () =>
    [tv, ...party.map(player => player.page)].every(page => token(p.token, page)?.x === to.x));
  report.moves.push({ name: p.name, from: coord(at), to: coord(to), feet: actor.movement.spent });
}
async function aim(p, round) {
  const { page } = p, field = phone(page), marked = field.locator('[data-token][data-mark=target]');
  const { level } = p.profile.spells.find(s => s.id === p.spell);
  await field.getByRole('navigation').getByRole('button', { name: `Заклинания ${level} круга`, exact: true }).tap();
  const tile = field.getByRole('button', { name: p.tile, exact: true });
  await tile.waitFor();
  if (p === party[0] && round === 1) await capture(page, '10-spells');
  await tile.tap();
  const plate = field.getByRole('region').filter({ hasText: p.tile });
  await plate.waitFor();
  await overview(page);
  const area = p.spell === 'fireball' || p.spell === 'shatter';
  const targets = area ? (p.spell === 'fireball' ? monsters : monsters.slice(1)) :
    [{ id: p.spell === 'magic-missile' ? monsters[0].id : party[round - 1].token }];
  const seen = targets.filter(t => t.id !== hiddenId).map(t => t.id).sort();
  const chosen = async () => (await marked.evaluateAll(all => all.map(one => one.dataset.token))).sort();
  if (area) await touch(page, p.spell === 'shatter' ? 13 : 12, 4);
  else {
    // The phone has marked somebody already. A touch puts a target or takes it away.
    const [id] = seen;
    const at = who => { const { x, y } = token(who); return touch(page, x + .5, y + .5); };
    if (!(await chosen()).includes(id)) await at(id);
    for (const other of await chosen()) if (other !== id) await at(other);
  }
  for (const end = performance.now() + 4000; String(await chosen()) !== String(seen);) {
    if (performance.now() > end) assert.deepEqual(await chosen(), seen, p.name + ': на карте отмечены не те');
    await delay(35);
  }
  assert(!(await field.innerText()).includes(hiddenName));
  assert(!(await plate.innerText()).includes('Решает мастер'), p.name + ': стол не считает заклинание сам');
  if (p === party[0] && round === 1) await capture(page, '10-fireball');
  return targets.map(t => t.id);
}
async function journal(event) {
  const folded = gm.locator('[data-part=last]');
  await folded.click();
  const entry = gm.getByRole('article', { name: event.label }).last();
  await entry.waitFor();
  for (const hit of event.results) {
    const text = await entry.locator('[data-part=target][data-id="' + hit.id + '"]').innerText();
    assert(text.includes('−' + hit.applied), 'В журнале нет урона: ' + text);
  }
  assert.equal(await entry.locator('[data-part=target]').count(), 3);
  // The result can be taken back, and every target opens for an edit.
  assert(await entry.locator('[data-part=undo]').first().isEnabled());
  await capture(gm, '11-gm-result');
  await folded.click();
}
async function displayFireball(event, visible) {
  // The initiative order is random. Earlier spells may still be playing.
  const now = tv.locator('[data-part=now]').filter({ hasText: event.label });
  await now.locator('[data-part=targets]').waitFor({ timeout: 25000 });
  await capture(tv, '12-tv-save');
  await now.locator('[data-part=damage]').filter({ hasText: String(event.shared.total) }).first().waitFor();
  for (const id of visible) await figure(tv, { id }).filter({ hasText: String(event.results.find(r => r.id === id).amount) }).waitFor();
  await capture(tv, '12-tv-damage');
}
const used = (id, page = gm) => token(id, page).slots.levels.map(level => level.max - level.current);
async function cast(p, round) {
  const page = p.page;
  const source = p.profile.spells.find(s => s.id === p.spell);
  const targets = await aim(p, round);
  const before = new Map(view(gm).tokens.map(t => [t.id, t.health.current]));
  const events = pages.get(gm).events;
  const count = events.length;
  await main(page).tap();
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
  const visible = targets.filter(id => id !== hiddenId);
  for (const receiver of [tv, ...party.map(h => h.page)]) {
    const projection = await until('Нет публичного результата', () => pages.get(receiver).events.find(e => e.id === event.id));
    assert.deepEqual(new Set(projection.results.map(r => r.id)), new Set(visible));
    assert.deepEqual(projection.shared, event.shared);
    for (const r of projection.results) {
      // Only the GM keeps the actual loss, absorbed damage, the difficulty and a creature's save.
      const { applied, absorbed, save, dc, ...open } = event.results.find(row => row.id === r.id);
      assert.deepEqual(r, save && token(r.id).kind === 'hero' ? { ...open, save } : open);
    }
  }
  report.events.push({ round, name: p.name, spell: event.label, shared: event.shared?.total,
    slot: source.level, used: round, publicTargets: visible.length, details });
  if (p === party[0] && round === 1) {
    await Promise.all([journal(event), displayFireball(event, visible)]);
    report.checks.push('Журнал мастера показывает три цели, на ТВ всплывают две суммы урона');
  }
}

async function interrupt(p) {
  phase('Обрыв связи после списания ячейки, повторное открытие без QR и файла');
  const { page } = p;
  const before = pages.get(page).stats.connections;
  const afterCast = token(p.token);
  const roster = view(gm).tokens.length;
  await page.context().setOffline(true);
  await page.goto('about:blank');
  // The table calls a phone lost after ten seconds of silence.
  await until('Сервер не заметил обрыв', () => !view(gm).online?.includes(p.token), 25000);
  await page.context().setOffline(false);
  await page.goto(desktop.origin + '/sheet/');
  await endTurn(page).waitFor();
  assert.equal(view(page).self, p.token);
  assert.equal(view(page).sheet.characterId, p.id);
  assert(pages.get(page).stats.connections > before);
  assert.equal(view(gm).tokens.length, roster);
  assert.deepEqual(token(p.token), afterCast);
  assert.deepEqual(used(p.token, page), used(p.token));
  assert.equal(used(p.token, page)[2], 1);
  // The hero lives at the table, the phone keeps none.
  assert.deepEqual(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('dnd-sheet-v1') ?? '{}').state?.chars ?? {})), []);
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
    await endTurn(p.page).tap();
  } else await passTurn(stand);
  await until('Не перешёл ход: ' + actor.name, () =>
    [gm, tv, ...party.map(h => h.page)].every(page => view(page).turn === (page === gm || next !== hiddenId ? next : null) && view(page).initiative?.round === round));
  report.turns.push({ actor: actor.name, round: initiative.round, next: token(next).name });
}
async function play(round) {
  phase('Раунд ' + round);
  const order = view(gm).initiative.order;
  for (const id of order) {
    assert.equal(view(gm).turn, id);
    const p = party.find(h => h.token === id);
    if (p) {
      await endTurn(p.page).waitFor();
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
      // The journal keeps prone among the effects of the figure. Nobody lies down in this story.
      actions: { ...t.actions, prone: !!t.actions.prone }, spent: t.movement.spent, slots: t.slots,
    })),
  };
}
function checkJournal(expected, home) {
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
    // Whoever has been taken home is still at the table.
    if (home) for (const p of party) {
      const { profile } = data.sheets[p.token];
      assert.equal(profile.characterId, p.id);
      assert.equal(profile.money.gp, p.back.character.money.gp);
    }
    assert.equal(active.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    report.checks.push({ sqlite: 'ok', row: row.id, home, round: expected.round,
      turn: scene.tokens.find(t => t.id === scene.turn).name, compared: scene.tokens.length });
  } finally {
    active.close();
  }
}
/** The program is closed: what the open windows have shown no longer counts. Returns how often each has connected. */
function closing() {
  return new Map([...pages].filter(([page]) => !page.isClosed()).map(([page, channel]) => {
    channel.view = undefined;
    return [page, channel.stats.connections];
  }));
}
async function reopen(expected, marks) {
  const version = readdirSync(join(user, 'runtime')).find(n => /^[a-f0-9]{24}$/.test(n));
  const file = join(user, 'runtime', version, 'server.mjs');
  const { openTable } = await import(pathToFileURL(file).href);
  server = await openTable(db, Number(new URL(desktop.origin).port), '127.0.0.1');
  // The same address and keys: the windows of the GM, of the TV and of the players come back by themselves.
  assert.equal(server.origin, desktop.origin);
  assert.equal(server.gm, desktop.gm);
  await until('Окна не вернулись после перезапуска', () => [...marks].every(([page, connections]) =>
    pages.get(page).stats.connections > connections && view(page)), 18000);
  assert.deepEqual(snapshot(view(gm)), expected);
}
async function pauseAndCrash() {
  phase('Пауза, закрытие проекций и возобновление боя');
  const before = snapshot(view(gm));
  await curtain(stand, true);
  await $(tv, 'intermission').waitFor();
  const audience = [tv, ...party.map(h => h.page)];
  await until('Пауза не скрыла карту', () => audience.every(page => {
    const v = view(page);
    return v.paused && v.curtain && !v.tokens.some(t => t.id !== v.self) && !v.map && !v.art;
  }));
  await curtain(stand, false);
  await until('Показ не возобновился', () => audience.every(page =>
    !view(page).paused && view(page).turn === before.turn && view(page).initiative?.round === before.round));
  assert.deepEqual(snapshot(view(gm)), before);
  report.checks.push('Приватная пауза и возобновление с тем же состоянием');
  phase('Аварийное завершение тестового EXE и сверка SQLite');
  const checks = new Map(audience.map(page => [page, pages.get(page).events.length]));
  const slots = party.map(p => used(p.token));
  assert(child.kill('SIGKILL'));
  const [code] = await ended;
  assert.notEqual(code, 0);
  const marks = closing();
  checkJournal(before, false);
  phase('Перезапуск извлечённого сервера EXE на том же порту, все окна открыты');
  await reopen(before, marks);
  await figure(tv, 'Мира · E5').waitFor();
  assert.equal(view(gm).online?.length, 4);
  // No old blow is played again.
  for (const [page, events] of checks) assert.equal(pages.get(page).events.length, events);
  for (const [index, p] of party.entries()) {
    await phone(p.page).and(p.page.locator(':not([data-offline])')).waitFor();
    assert.equal(view(p.page).self, p.token);
    assert.equal(view(p.page).turn, before.turn);
    assert.deepEqual(used(p.token, p.page), slots[index]);
    assert.equal(view(p.page).sheet.characterId, p.id);
    assert(!view(p.page).tokens.some(t => t.id === hiddenId));
  }
  await capture(gm, '13-resume');
  report.checks.push('Мастер, ТВ и четыре игрока вернулись сами, без файлов, ника и воспроизведения старого урона');
}
async function finish() {
  phase('Золото от мастера, четыре героя уходят домой и остаются за столом');
  await lobby();
  const row = p => $(gm, 'lobby-player').and(gm.locator('[data-id="' + p.token + '"]'));
  for (const [index, p] of party.entries()) {
    await $(row(p), 'lobby-reward').click();
    await $(gm, 'reward-gp').fill(String(5 + index));
    await $(gm, 'reward-confirm').click();
    await $(gm, 'lobby-grant').waitFor({ state: 'hidden' });
    await until('Не выдано золото', () => view(p.page).sheet.money.gp === 22 + index);
  }
  const expected = snapshot(view(gm));
  await capture(gm, '14-results');
  for (const [index, p] of party.entries()) {
    await heroBadge(phone(p.page), p.name).tap();
    await p.page.getByRole('button', { name: 'Открыть лист', exact: true }).tap();
    await openMenu(p.page);
    p.back = await download($(p.page, 'hero-save'), true);
    await p.page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).tap();
    // The window «Стол» saves the same hero.
    await openMenu(p.page);
    await tableButton(p.page).tap();
    assert.deepEqual(sameHero(await download($(p.page, 'hero-save'), true)), sameHero(p.back));
    await $(p.page, 'sheet-show-map').tap();
    await phone(p.page).waitFor();
    const result = p.back.character;
    assert.equal(p.back.kind, 'dnd-hero');
    assert.notEqual(p.back.file, p.file.file);
    assert.equal(result.name, p.name);
    assert.equal(result.id, p.id);
    assert.equal(result.notes, p.initial.notes);
    assert.equal(result.xp, 6600);
    assert.equal(result.money.gp, 22 + index);
    assert.equal(result.hp.current, token(p.token).health.current);
    assert.equal(result.slotsUsed.reduce((a, b) => a + b), 2);
    assert.deepEqual(result.slotsUsed.slice(0, used(p.token).length), used(p.token));
    // The GM gives out the same hero, without the records of the player.
    p.given = await download($(row(p), 'lobby-home'));
    assert.equal(p.given.from, 'gm');
    assert.deepEqual(heroNumbers(p.given), heroNumbers(p.back));
    for (const key of [...keys, ...privateKeys.keys()]) assert(!JSON.stringify([p.back, p.given, p.file]).includes(key));
  }
  assert.deepEqual(snapshot(view(gm)), expected);
  assert.equal(view(gm).online.length, 4);
  await gm.keyboard.press('Escape');
  const marks = closing();
  await server.app.close();
  checkJournal(expected, true);
  phase('Программу закрыли и открыли, мастер снова отдаёт те же файлы');
  await reopen(expected, marks);
  await lobby();
  for (const p of party) assert.deepEqual(sameHero(await download($(row(p), 'lobby-home'))), sameHero(p.given));
  report.checks.push('Герои в файлах мастера те же, что в файлах игроков, но без их записей, до и после перезапуска');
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
  assert.equal(report.turns.length, 14);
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
