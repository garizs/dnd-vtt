import { battlePhone } from '../../spikes/server/battle-phone.ts';
import { scratch } from './scratch.mjs';
// A synthetic, offline file round-trip between two origins. Run with Node 26 after building both clients.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { withOfflinePwa } from '../../spikes/server/pwa-fixture.ts';
import { cols, rows } from '../../packages/shared/src/table/protocol.ts';
import { heroNumbers, sameHero } from '../../spikes/server/hero-files.ts';
import { testId } from '../../packages/shared/src/table/test-ids.ts';
import { figure, find } from '../../spikes/server/find.ts';
import { until } from '../../spikes/server/hero-live.ts';
import { beginFight, callFight, hands, openTv, showCode, slotsLeft } from '../../spikes/server/master.ts';
import { heroCards, heroTitle, openSpell, openTable as tableWindow, sheetId, sheetTab } from '../../spikes/server/sheet-page.ts';
import { aimedAt, atTable, doIt, hud, inTouch, myTurn, rollInitiative, tapField, takeSpell } from '../../spikes/server/hud.ts';

const require = createRequire(resolve(import.meta.dirname, '../../spikes/package.json'));
const { chromium, devices } = require('playwright');
const sharp = require('sharp');
const jsQR = require('jsqr');
const dir = realpathSync(resolve(import.meta.dirname, '../../../work/windows'));
if (!process.argv[2]) throw Error('Укажите путь к готовой личной сборке листа.');
const dist = resolve(process.argv[2]);
const exe = resolve(process.argv[3] || join(dir, 'DndVtt-win-x64.exe'));
const shots = resolve(process.argv[4] || join(dir, '../journey-shots'));
mkdirSync(shots, { recursive: true });
const cwd = scratch(dir, 'journey-', true);
const user = join(cwd, 'DndVtt');
const env = { LOCALAPPDATA: cwd, APPDATA: cwd, USERPROFILE: cwd, TEMP: cwd, TMP: cwd,
  SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32') };
process.env.TEMP = process.env.TMP = cwd;
const issues = [];
const frames = { gm: [], tv: [], player: [] };
const stats = {};
const note = 'PrivateHomeNote54678';
const name = 'Мира';
const file = (name, value) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('dnd-sheet-v1')).state);
const test = (page, id) => page.getByTestId(id);
async function shot(page, id) {
  await page.evaluate(() => document.fonts.ready);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), id + ' overflows');
  await page.screenshot({ path: join(shots, id + '.png'), animations: 'disabled' });
}
async function download(button) {
  const ready = button.page().waitForEvent('download');
  await button.click();
  const result = await ready;
  assert(result.suggestedFilename().endsWith('.json'));
  return JSON.parse(readFileSync(await result.path(), 'utf8'));
}
async function selectMenu(page) {
  const menu = page.getByRole('button', { name: 'Меню', exact: true });
  await menu.tap();
}
async function magic(page, prefix) {
  await sheetTab(page, 'Магия').tap();
  await openSpell(page, 'I уровень', 'Волшебная стрела');
  const modal = page.getByRole('dialog').last();
  await modal.getByRole('heading', { name: 'Волшебная стрела' }).waitFor();
  const text = await modal.innerText();
  assert.match(text, /силов|силы|силов[а-я]+ пол|энерги/i);
  if (process.env.RU_CHECK) assert.doesNotMatch(text, /[a-z]{4}/i);
  await shot(page, prefix);
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
}
async function personal(warm, cold) {
  // A legacy save and a namesake in a second slot. The trip must only affect the chosen ID.
  const character = {
    v: 1, id: 'wizard', name, created: true, raceId: 'human',
    classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
    base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 },
    hp: { current: 17, temp: 2 }, slotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0],
    spells: ['fire-bolt', 'burning-hands', 'magic-missile', 'shield', 'shatter']
      .map(id => ({ id, classId: 'wizard', prepared: true })),
    notes: note, money: { gp: 12, sp: 4, pp: 0, ep: 0, cp: 0 }, xp: 1200,
    inventory: [{ uid: 'bag', baseId: 'backpack', magicId: null, custom: null, qty: 1, equipped: false, attuned: false }],
  };
  const namesake = { v: 1, id: 'namesake', name, created: true, raceId: 'human',
    classes: [{ classId: 'fighter', level: 1 }], hp: { current: 9 }, notes: 'other-private-hero' };
  const pick = warm.waitForEvent('filechooser');
  await warm.getByRole('button', { name: /Открыть файл/ }).tap();
  await (await pick).setFiles(file('saved.json', { format: 'dnd-sheet-backup', version: 1, characters: [namesake, character] }));
  await warm.getByRole('dialog').getByRole('button', { name: 'Добавить героев' }).tap();
  await warm.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  const initial = await saved(warm);
  const [id, original] = Object.entries(initial.chars).find(([, c]) => c.notes === note);
  const other = Object.keys(initial.chars).find(k => k !== id);
  const home = await cold('denied');
  await heroCards(home, 'Волшебник').tap();
  await heroTitle(home, name).waitFor();
  await magic(home, '01-personal-magic');
  await selectMenu(home);
  await shot(home, '02-take');
  const outgoing = await download(test(home, 'hero-save'));
  assert.equal(outgoing.kind, 'dnd-hero');
  assert.equal(outgoing.character.id, id);
  assert.equal(outgoing.character.xp, original.xp);
  // The notes travel in the file. The table and the other screens never get them, see open().
  assert.equal(outgoing.character.notes, note);
  assert(!JSON.stringify(outgoing).includes('other-private-hero'));
  assert(!JSON.stringify(outgoing).includes(other));
  return { home, outgoing, other, initial, id };
}
async function scan(tv) {
  const image = tv.getByTestId(testId('invite-qr'));
  const { data, info } = await sharp(await image.screenshot()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const code = jsQR(new Uint8ClampedArray(data), info.width, info.height);
  assert(code, 'Нечитаемый QR');
  return new URL(code.data);
}
async function verifyReturn({ home, other, initial, id }, hero, cold) {
  const input = test(home, 'hero-file');
  if (!await input.count()) await selectMenu(home);
  const final = file('Мира.dnd.json', hero);
  await input.setInputFiles(final);
  await test(home, 'hero-file-card').waitFor();
  await shot(home, '10-confirm');
  await test(home, 'hero-replace').tap();
  await test(home, 'hero-file-card').waitFor({ state: 'hidden' });
  const assertHero = state => {
    const c = state.chars[id];
    assert.equal(Object.keys(state.chars).length, 2);
    assert.deepEqual(state.chars[other], initial.chars[other]);
    assert.equal(c.notes, note);
    assert.equal(c.xp, 1200);
    assert.equal(c.money.gp, 19);
    assert.equal(c.inventory[0].baseId, 'backpack');
    assert.deepEqual(c.slotsUsed, hero.character.slotsUsed);
    assert.equal(c.hp.current, hero.character.hp.current);
  };
  assertHero(await saved(home));
  const restarted = await cold('denied');
  assertHero(await saved(restarted));
  if (await heroCards(restarted).count()) await heroCards(restarted, 'Волшебник').tap();
  await magic(restarted, '11-return-magic');
  await selectMenu(restarted);
  // The same file once more finds the same hero.
  await test(restarted, 'hero-file').setInputFiles(final);
  await test(restarted, 'hero-replace').tap();
  await test(restarted, 'hero-file-card').waitFor({ state: 'hidden' });
  assertHero(await saved(restarted));
}

let browser, server, child, ended, desktop;
async function launch() {
  child = spawn(exe, ['--test-browser'], {
    env, cwd, windowsHide: true, stdio: ['pipe', 'ignore', 'inherit', 'ipc'], timeout: 125000,
  });
  ended = once(child, 'exit');
  const [info] = await Promise.race([once(child, 'message'), ended.then(() => { throw Error('EXE failed'); })]);
  assert.match(info.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  return info;
}
async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) child.stdin.end();
  if (ended) assert.equal((await ended)[0], 0);
}
async function reopen() {
  // Reopen the very same DB with the bundled runtime. --test-browser otherwise
  // creates a new empty campaign on each launch by design.
  const dbDir = readdirSync(user).find(n => /^browser-\w{6}$/.test(n));
  const version = readdirSync(join(user, 'runtime')).find(n => /^[a-f0-9]{24}$/.test(n));
  const { openTable } = await import(pathToFileURL(join(user, 'runtime', version, 'server.mjs')).href);
  server = await openTable(join(user, dbDir, 'test.sqlite'), Number(new URL(desktop.origin).port), '127.0.0.1');
  // The same address and keys: every open window comes back by itself.
  assert.equal(server.origin, desktop.origin);
  assert.equal(server.gm, desktop.gm);
}
async function returned(marks) {
  const end = performance.now() + 18_000;
  while (!Object.entries(marks).every(([kind, mark]) => frames[kind].slice(mark).some(msg => msg.view))) {
    if (performance.now() > end) throw Error('Окна не вернулись после перезапуска');
    await delay(30);
  }
}
async function open(role, options) {
  const context = await browser.newContext({ ...options, acceptDownloads: true, serviceWorkers: 'block', deviceScaleFactor: 1 });
  context.setDefaultTimeout(6800);
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === desktop.origin) return route.continue();
    issues.push('WAN access');
    return route.abort();
  });
  context.on('page', page => {
    const kind = context.pages().length > 1 ? 'tv' : role;
    page.on('pageerror', error => issues.push(error.name));
    page.on('websocket', socket => {
      assert.equal(socket.url(), desktop.origin.replace('http:', 'ws:') + '/api/table');
      socket.on('framereceived', ({ payload }) => {
        const raw = payload.toString();
        const msg = JSON.parse(raw);
        if (raw.includes(note) || raw.includes('other-private-hero')) issues.push('private data');
        if (kind !== 'gm' && (raw.includes(desktop.gm) || msg.view?.sessionResults || msg.view?.lobby || msg.view?.gmHeroes ||
            msg.view?.preview || msg.view?.campaign || msg.view?.displayKey || raw.includes('Вожак'))) issues.push('GM data');
        if (kind === 'tv' && /"transferId"|"sessionResult"|"inventory"|"sheet":\{/.test(raw)) issues.push('file on TV');
        frames[kind].push(msg);
      });
      socket.on('framesent', ({ payload }) => {
        if (payload.toString().includes(note)) issues.push('owner note left device');
      });
    });
  });
  return context.newPage();
}
async function invite(gm) {
  await gm.getByTestId(testId('invite-open')).click();
  await test(gm, 'lobby').waitFor();
}
async function tableGame(trip) {
  desktop = await launch();
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
  const { outgoing } = trip;
  const gm = await open('gm', { viewport: { width: 1440, height: 900 } });
  const player = await open('player', { ...devices['Pixel 7'], viewport: { width: 390, height: 820 } });
  const stand = hands(gm, { origin: desktop.origin, key: desktop.gm });
  await gm.goto(desktop.launch);
  const tv = await openTv(stand);
  await invite(gm);
  const short = await tv.getByTestId(testId('invite-code')).innerText();
  assert.equal(await gm.getByTestId(testId('invite-code')).innerText(), short);
  const link = await scan(tv);
  assert.equal(link.origin, desktop.origin);
  assert.equal(link.pathname, '/sheet/');
  assert.equal(link.searchParams.get('code'), short);
  await shot(tv, '03-invite');
  await player.goto(link.href);
  await test(player, 'game-file').setInputFiles(file('Мира-игра.dnd.json', outgoing));
  await test(player, 'game-preview').waitFor();
  assert.equal(await test(player, 'sheet-code').inputValue(), short);
  await shot(player, '04-preview');
  await battlePhone(player);
  // Nobody lets the player in.
  await test(player, 'sheet-join').tap();
  await atTable(player);
  await test(gm, 'lobby-player').filter({ hasText: name }).waitFor();
  await shot(gm, '05-players');
  await test(gm, 'lobby-reward').click();
  await test(gm, 'reward-gp').fill('7');
  await shot(gm, '05-gold');
  await test(gm, 'reward-confirm').click();
  await test(gm, 'lobby-grant').waitFor({ state: 'hidden' });
  await gm.keyboard.press('Escape');
  await showCode(stand, false);
  await figure(tv, 'Мира · C5').waitFor();
  await hud(player, 'sheet');
  await magic(player, '06-game-magic');
  await callFight(stand);
  // The call takes the phone from the open sheet to the fight by itself.
  await rollInitiative(player);
  await beginFight(stand);
  await myTurn(player).waitFor();
  await tapField(player, { x: 3, y: 4 }, { cols, rows });
  await figure(tv, 'Мира · D5').waitFor();
  await takeSpell(player, 2, 'Волшебная стрела');
  await tapField(player, { x: 12, y: 5 }, { cols, rows });
  await aimedAt(player, 'Волк').waitFor();
  await shot(player, '07-cast');
  await doIt(player);
  const spent = () => until('ячейка потрачена', () => slotsLeft(stand, name) === '4/6');
  await spent();
  await player.reload();
  await myTurn(player).waitFor();
  await spent();
  // The hero lives at the table, the phone keeps none.
  assert.deepEqual(await player.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('dnd-sheet-v1') ?? '{}').state?.chars ?? {})), []);
  // The hero goes home in the middle of the fight and stays at the table.
  await hud(player, 'sheet');
  await selectMenu(player);
  const hero = await download(test(player, 'hero-save'));
  await player.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).tap();
  // The window «Стол» saves the same hero.
  await tableWindow(player);
  assert.deepEqual(sameHero(await download(test(player, 'hero-save'))), sameHero(hero));
  await shot(player, '08-save');
  await test(player, 'sheet-show-map').tap();
  await myTurn(player).waitFor();
  assert.equal(hero.kind, 'dnd-hero');
  assert.notEqual(hero.file, outgoing.file);
  assert.equal(hero.character.id, trip.id);
  assert.equal(hero.character.notes, note);
  assert.equal(hero.character.xp, 1200);
  assert.equal(hero.character.money.gp, 19);
  assert.equal(hero.character.slotsUsed[1], 1);
  await invite(gm);
  await shot(gm, '09-home');
  const given = await download(test(gm, 'lobby-home'));
  assert.equal(given.from, 'gm');
  assert.deepEqual(heroNumbers(given), heroNumbers(hero));
  for (const data of [outgoing, hero, given]) {
    // Ability keys (e.g. a wizard's class feature) are not credentials.
    const json = JSON.stringify(data);
    assert(!/"(token|secret|campaign|owner|seat|sessionKey|gmKey|displayKey)"\s*:/.test(json));
    assert(!json.includes(desktop.gm) && !json.includes(desktop.launch));
    for (const message of frames.player) if (message.key) assert(!json.includes(message.key));
  }
  // The records of the player are his own, the GM gives the hero out without them.
  assert(!JSON.stringify(given).includes(note));
  await gm.keyboard.press('Escape');
  // The program is closed on the turn of the player and opened again. No window is touched.
  const marks = Object.fromEntries(Object.entries(frames).map(([kind, events]) => [kind, events.length]));
  await stop();
  await reopen();
  await returned(marks);
  await inTouch(player);
  await myTurn(player).waitFor();
  for (const page of [gm, tv, player]) await figure(page, 'Мира · D5').waitFor();
  await spent();
  await invite(gm);
  assert.equal(await gm.getByTestId(testId('invite-code')).innerText(), short);
  assert.deepEqual(sameHero(await download(test(gm, 'lobby-home'))), sameHero(given));
  for (const [key, events] of Object.entries(frames)) {
    assert(events.length > 2, key + ' not observed');
    stats[key] = events.length;
  }
  assert.deepEqual(issues, []);
  return hero;
}

try {
  await withOfflinePwa(dist, async ({ warm, cold }) => {
    const trip = await personal(warm, cold);
    console.log('Личный лист выгрузил игровой файл офлайн.');
    const hero = await tableGame(trip);
    console.log('EXE принял героя без одобрения и отдал его домой. После перезапуска все окна вернулись сами на тот же ход, файл героя тот же.');
    await verifyReturn(trip, hero, cold);
    console.log('Возврат в исходного героя, одноимённый герой, повтор, холодный запуск PWA подтверждены.');
    writeFileSync(join(shots, 'journey.json'), JSON.stringify({ passed: true, inbound: stats, issues }, null, 2));

  }, cwd);
} catch (error) {
  for (const ctx of browser?.contexts() ?? []) for (const page of ctx.pages()) {
    if (!page.isClosed()) await page.screenshot({ path: join(shots, 'debug-' + new URL(page.url()).pathname.split('/')[1] + '.png') }).catch(() => {});
  }
  throw Error(error.stack.replace(/[a-f0-9]{48}/gi, '[скрыто]'));
} finally {
  await browser?.close();
  await server?.app.close();
  await stop();
  // Keep the synthetic snapshot for review. The packaged native image
  // decoder can remain mapped in this process until Node exits on Windows.
}
