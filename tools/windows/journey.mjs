import { battlePhone } from '../../spikes/server/battle-phone.ts';
import { scratch } from './scratch.mjs';
// A synthetic, offline file round-trip between two origins. Run with Node 26 after building both clients.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { withOfflinePwa } from '../../spikes/server/pwa-fixture.ts';
import { tapCell } from '../../spikes/server/actions-e2e.ts';
import { cols, rows } from '../../packages/shared/src/table/protocol.ts';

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
  await page.locator('.bottomnav').getByText('Магия', { exact: true }).tap();
  await page.locator('.li.tap').filter({ hasText: 'Волшебная стрела' }).first().tap();
  const modal = page.getByRole('dialog').last();
  await modal.getByText('Волшебная стрела', { exact: true }).first().waitFor();
  const description = modal.locator('summary').filter({ hasText: 'Описание заклинания' });
  if (await description.count()) await description.tap();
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
  const namesake = { v: 1, id: 'other', name, created: true, raceId: 'human',
    classes: [{ classId: 'fighter', level: 1 }], hp: { current: 9 }, notes: 'other-private-hero' };
  const pick = warm.waitForEvent('filechooser');
  await warm.getByRole('button', { name: /Загрузить героя/ }).tap();
  await (await pick).setFiles(file('saved.json', { format: 'dnd-sheet-backup', version: 1, characters: [namesake, character] }));
  await warm.getByRole('dialog').getByRole('button', { name: /Добавить копи/ }).tap();
  await warm.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  const initial = await saved(warm);
  const [id, original] = Object.entries(initial.chars).find(([, c]) => c.notes === note);
  const other = Object.keys(initial.chars).find(k => k !== id);
  const home = await cold('denied');
  await home.locator('button.card').filter({ hasText: 'Волшебник' }).tap();
  await home.locator('.topbar').getByText(name, { exact: true }).waitFor();
  await magic(home, '01-personal-magic');
  await selectMenu(home);
  await shot(home, '02-take');
  const outgoing = await download(test(home, 'game-export'));
  assert.equal(outgoing.kind, 'dnd-game');
  assert.equal(outgoing.character.id, id);
  assert.equal(outgoing.character.xp, original.xp);
  assert(!JSON.stringify(outgoing).includes(note));
  assert(!JSON.stringify(outgoing).includes('other-private-hero'));
  assert(!JSON.stringify(outgoing).includes(other));
  return { home, outgoing, other, initial, id };
}
async function scan(tv) {
  const image = tv.locator('.invitation img');
  const { data, info } = await sharp(await image.screenshot()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const code = jsQR(new Uint8ClampedArray(data), info.width, info.height);
  assert(code, 'Нечитаемый QR');
  return new URL(code.data);
}
async function verifyReturn({ home, outgoing, other, initial, id }, result, cold) {
  const input = test(home, 'result-input');
  if (!await input.count()) await selectMenu(home);
  const final = file('итоги.dnd.json', result);
  await input.setInputFiles(final);
  await test(home, 'result-preview').waitFor();
  await shot(home, '10-confirm');
  await test(home, 'result-apply').tap();
  await test(home, 'result-preview').waitFor({ state: 'hidden' });
  const assertHero = state => {
    const c = state.chars[id];
    assert.equal(Object.keys(state.chars).length, 2);
    assert.deepEqual(state.chars[other], initial.chars[other]);
    assert.equal(c.notes, note);
    assert.equal(c.xp, 1300);
    assert.equal(c.money.gp, 19);
    assert.equal(c.inventory[0].baseId, 'backpack');
    assert.deepEqual(c.slotsUsed, result.slotsUsed);
    assert.equal(c.hp.current, result.hp.current);
  };
  assertHero(await saved(home));
  const restarted = await cold('denied');
  assertHero(await saved(restarted));
  if (await restarted.locator('button.card').count()) await restarted.locator('button.card').filter({ hasText: 'Волшебник' }).tap();
  await magic(restarted, '11-return-magic');
  await selectMenu(restarted);
  await test(restarted, 'result-input').setInputFiles(final);
  await restarted.getByText(/уже (примен|сохран|загруж|возвращ|принят)|повторно|итоги этого|ранее примен/i).first().waitFor();
  assertHero(await saved(restarted));
  assert.equal(outgoing.transferId, result.transferId);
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
  server = await openTable(join(user, dbDir, 'test.sqlite'), 0, '127.0.0.1');
  desktop = { origin: server.origin, launch: server.launch(), gm: server.gm };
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
  await gm.getByRole('button', { name: /^Пригласить/ }).click();
  await test(gm, 'lobby').waitFor();
}
async function tableGame(trip) {
  desktop = await launch();
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
  const { outgoing } = trip;
  const gm = await open('gm', { viewport: { width: 1440, height: 900 } });
  const player = await open('player', { ...devices['Pixel 7'], viewport: { width: 390, height: 820 } });
  await gm.goto(desktop.launch);
  const opened = gm.context().waitForEvent('page');
  await test(gm, 'broadcast-open').click();
  const tv = await opened;
  await tv.setViewportSize({ width: 1920, height: 1080 });
  const initial = await tv.locator('.invitation strong').innerText();
  await invite(gm);
  await test(gm, 'lobby-start').click();
  const short = await tv.locator('.invitation strong').filter({ hasNotText: initial }).innerText();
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
  await test(player, 'sheet-join').tap();
  await test(player, 'lobby-waiting').waitFor();
  await test(gm, 'lobby-request').getByText(name, { exact: true }).waitFor();
  assert.equal(await test(player, 'table-map').count(), 0);
  await shot(gm, '05-approval');
  await battlePhone(player);
  await test(gm, 'lobby-accept').click();
  await test(player, 'sheet-connected').waitFor();
  await test(gm, 'lobby-reward').click();
  await test(gm, 'reward-gp').fill('7');
  await test(gm, 'reward-xp').fill('100');
  await shot(gm, '05-reward');
  await test(gm, 'reward-confirm').click();
  await test(gm, 'lobby-grant').waitFor({ state: 'hidden' });
  await gm.keyboard.press('Escape');
  await gm.getByText('Закрыть вход и убрать QR с ТВ').click();
  await tv.getByTitle('Мира · C5').waitFor();
  await player.getByTestId('hud-sheet').tap();
  await magic(player, '06-game-magic');
  await test(gm, 'collect-open').click();
  await test(player, 'sheet-score-enter').tap();
  await test(player, 'player-score-roll').tap();
  await test(gm, 'collect-result').waitFor();
  await test(gm, 'collect-start').click();
  await test(gm, 'collect-confirm').click();
  const map = test(player, 'table-map');
  await map.getByText('Ваш ход').waitFor();
  await map.getByRole('button', { name: 'Вся карта' }).tap();
  await map.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
  await tapCell(player, 3, 4);
  await map.getByText('Переместить · D5').tap();
  await tv.getByTitle('Мира · D5').waitFor();
  await test(player, 'hud-spells').tap();
  await player.locator('[data-spell=magic-missile]').tap();
  const spell = player.getByRole('dialog');
  await spell.getByRole('radio', { name: /Обычная · 2 уровень/ }).check();
  await test(player, 'spell-map').getByRole('button', { name: /Волк/ }).tap();
  await test(player, 'aim-resolve').uncheck();
  await shot(player, '07-cast');
  await test(player, 'sheet-cast').tap();
  const slots = gm.locator('.list .row').filter({ hasText: name }).getByTestId('slots-button');
  await slots.filter({ hasText: '4/6' }).waitFor();
  await player.reload();
  await test(player, 'hud-sheet').waitFor();
  await slots.filter({ hasText: '4/6' }).waitFor();
  assert.equal((await saved(player)).chars[trip.id].slotsUsed[1], 1);
  await invite(gm);
  await test(gm, 'lobby-finish').click();
  await test(gm, 'lobby-confirm').click();
  await test(gm, 'lobby-result-download').waitFor();
  await test(player, 'game-result-download').waitFor();
  await shot(player, '08-save');
  await shot(gm, '09-issue');
  const result = await download(test(player, 'game-result-download'));
  assert.equal(result.kind, 'dnd-result');
  assert.equal(result.transferId, outgoing.transferId);
  assert.equal(result.characterId, trip.id);
  assert.equal(result.xp, 1300);
  assert.equal(result.money.gp, 19);
  assert.equal(result.slotsUsed[1], 1);
  for (const data of [outgoing, result]) {
    // Ability keys (e.g. a wizard's class feature) are not credentials.
    const json = JSON.stringify(data);
    assert(!/"(token|secret|campaign|owner|notes|seat|sessionKey|gmKey|displayKey)"\s*:/.test(json));
    assert(!json.includes(desktop.gm) && !json.includes(desktop.launch));
    for (const message of frames.player) if (message.key) assert(!json.includes(message.key));
  }
  assert.deepEqual(result, await download(test(gm, 'lobby-result-download')));
  for (const ctx of browser.contexts()) await ctx.close();
  await stop();
  await reopen();
  const restored = await open('gm', { viewport: { width: 1366, height: 768 } });
  await restored.goto(desktop.launch);
  await invite(restored);
  assert.deepEqual(result, await download(test(restored, 'lobby-result-download')));
  await restored.keyboard.press('Escape');
  await restored.getByTitle('Мира · D5').waitFor();
  for (const [key, events] of Object.entries(frames)) {
    assert(events.length > 2, key + ' not observed');
    stats[key] = events.length;
  }
  assert.deepEqual(issues, []);
  return result;
}

try {
  await withOfflinePwa(dist, async ({ warm, cold }) => {
    const trip = await personal(warm, cold);
    console.log('Личный лист выгрузил игровой файл офлайн.');
    const result = await tableGame(trip);
    console.log('EXE принял героя, завершил сессию и повторно выдал итог после перезапуска сервера.');
    await verifyReturn(trip, result, cold);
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
