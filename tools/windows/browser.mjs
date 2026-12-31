import { battlePhone } from '../../spikes/server/battle-phone.ts';
import { scratch } from './scratch.mjs';
// Browser acceptance test for the finished portable application. No .data,
// development server, external requests, browser profiles or real heroes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { cols, coord, rows } from '../../packages/shared/src/table/protocol.ts';
import { testId } from '../../packages/shared/src/table/test-ids.ts';
import { figure, find, shows } from '../../spikes/server/find.ts';
import { until } from '../../spikes/server/hero-live.ts';
import { addMob, beginFight, callFight, chooseFigure, handTurn, hands, openCampaigns, openTv, showCode, slotsLeft, turnAt } from '../../spikes/server/master.ts';
import { closePrep, newScene, openPrep, part, pull, toggle } from '../../spikes/server/prep-hand.ts';
import { gridFeet } from '../../spikes/server/prep-shelf.ts';
import { openTable, sheetTab } from '../../spikes/server/sheet-page.ts';
import { aimedAt, atTable, battle, doIt, holdField, hud, myTurn, rollInitiative, said, tapField, takeSpell } from '../../spikes/server/hud.ts';

// Synthetic legacy save. PHB 2014 pp. 29, 112–114.
const hero = {
  v: 1, id: 'wizard', name: 'Мира', created: true, raceId: 'human',
  classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
  base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 },
  hp: { current: 17, temp: 2 }, slotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0],
  spells: ['fire-bolt', 'burning-hands', 'magic-missile', 'shield']
    .map(id => ({ id, classId: 'wizard', prepared: true })),
  notes: 'Только для владельца',
};

async function checkGridDetection(stand) {
  const { page: gm, ear } = stand.gm;
  // Coprime dimensions, off-centre lines and no filename hint. Neither
  // the filename nor a common divisor can explain a correct result.
  const png = await gm.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1199;
    canvas.height = 811;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'black';
    for (let x = 17; x < canvas.width; x += 64) ctx.fillRect(x - 1, 0, 2, canvas.height);
    for (let y = 23; y < canvas.height; y += 64) ctx.fillRect(0, y - 1, canvas.width, 2);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await openPrep(stand);
  // The table gives out only the picture of the scene that is open. Leaving before the last piece has come is a 404 in the console.
  const tile = request => request.url().includes('/api/table/tiles/'), loading = new Set();
  gm.on('request', request => { if (tile(request)) loading.add(request); });
  for (const end of ['requestfinished', 'requestfailed']) gm.on(end, request => loading.delete(request));
  async function drawn(act) {
    const [, done] = await Promise.all([gm.waitForResponse(answer => tile(answer) && answer.ok()), act()]);
    const pieces = find(find(gm, 'prep-editor'), 'map-tile');
    await until('карта нарисована', async () => !loading.size && await pieces.count() > 0
      && await pieces.evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0)));
    return done;
  }
  await drawn(() => Promise.all([
    gm.waitForEvent('worker', worker => worker.url().startsWith(new URL('/assets/grid-worker-', gm.url()).href)),
    newScene(stand, 'Зал', { name: 'Зал.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }),
  ]));
  const measured = (cell, ...size) => {
    const { grid } = ear.view;
    for (const [field, value] of [['cellPx', cell], ['offsetX', 17], ['offsetY', 23]]) {
      assert(Math.abs(grid[field] - value) < 0.5, 'Ошибка измерения сетки ' + field + ' = ' + grid[field]);
    }
    assert.deepEqual([grid.cols, grid.rows], size);
  };
  // No stated scale. Check both the 10 ft default and a one-to-one map.
  measured(32, 36, 24);
  assert.equal(await drawn(() => gridFeet(stand, 5)), '18×12');
  measured(64, 18, 12);
  await closePrep(stand);
}

/** «Карта» посреди боя. Подготовка правит заготовку сцены: идущий бой её стен не увидит, они ждут следующего запуска. */
async function onMap({ gm: { page, ear } }, mode, act) {
  const before = JSON.stringify(ear.view.terrain);
  await page.keyboard.press('m');
  await page.locator(`[data-part=map] [data-id=${mode}]`).click();
  await act();
  await until('правка карты: ' + mode, () => JSON.stringify(ear.view.terrain) !== before);
  await page.keyboard.press('Escape');
}
async function clickMap({ gm: { page } }, x, y) {
  const box = await find(find(page, 'next-gm'), 'next-field').locator('> div').first().boundingBox();
  await page.mouse.click(box.x + x * box.width / cols, box.y + y * box.height / rows);
}
/** Щелчок открывает дверь или закрывает. */
const pressDoor = (stand, x, y) => onMap(stand, 'door', () => clickMap(stand, x, y));
async function checkPassage(stand, tv, player) {
  const { gm } = stand;
  // The ends snap to the corners of the cells. The very edge of the map is the edge of the window.
  await onMap(stand, 'wall', () => pull(gm, find(gm.page, 'next-gm'), { x: 5, y: .2 }, { x: 5, y: rows - .2 }));
  assert.deepEqual(gm.ear.view.terrain.walls.map(w => [w.from, w.to]), [[{ x: 5, y: 0 }, { x: 5, y: rows }]]);
  await onMap(stand, 'door', async () => {
    await clickMap(stand, 5, 4.5);
    await part(gm.page, 'door-cut').click();
  });
  await find(player, 'terrain-layer', { walls: 3 }).getByTestId(testId('terrain-door-closed')).waitFor({ state: 'attached' });

  // PHB 2014 p. 192. No diagonal may cut through the jamb, so the only shortest
  // route from D4 passes through E5. The hero walks piece by piece.
  const walk = (x, y) => tapField(player, { x, y }, { cols, rows });
  await walk(5, 4);
  await said(player, /^\s*Нет прохода\s*$/).waitFor();
  await figure(tv, 'Мира · D5').waitFor();
  await pressDoor(stand, 5, 4.5);
  await tv.getByTestId(testId('terrain-door-open')).waitFor({ state: 'attached' });
  await walk(3, 3);
  await figure(tv, 'Мира · D4').waitFor();
  await walk(5, 4);
  await battle(player).getByRole('img', { name: 'Осталось 10 футов движения' }).waitFor();
  await figure(tv, 'Мира · F5').waitFor();
}

// SRD 5.1 (2014) pp. 261–357, 366–403. Goblin, p. 315.
async function checkBestiary(stand) {
  const { page: gm, ear } = stand.gm, card = find(gm, 'prep-card');
  await openPrep(stand, 'bestiary');
  await find(gm, 'prep-screen').getByRole('status').filter({ hasText: /: 317$/ }).waitFor();
  await find(gm, 'prep-search').fill('Гоблин');
  await find(gm, 'prep-screen').locator('[data-id=goblin]').first().getByRole('button').first().click();
  await card.getByRole('heading', { name: 'Действия', exact: true }).waitFor();
  const text = await card.innerText();
  assert.match(text, /Маленький · Гуманоид/);
  for (const [name, value] of [['ac', /^\s*15\s*$/], ['health', /^\s*7\/7\s*$/]]) assert.match(await part(card, name).first().innerText(), value);
  // The only Latin letters are the names of the book and of its licence.
  const source = 'SRD 5.1, с. 315 · CC BY 4.0';
  assert(text.includes(source));
  assert.doesNotMatch(text.replace(source, ''), /[a-z]{3}/i);
  await closePrep(stand);
  // Onto the map of the fight, and from the figure into its settings.
  const id = await addMob(stand, 'goblin', { x: 10, y: 7 }, { hidden: true });
  await part(await chooseFigure(stand, ear.view.tokens.find(t => t.id === id).name), 'open').click();
  await part(gm, 'tune-open').click();
  const panel = gm.locator('[data-part=figure]'), goblin = () => ear.view.tokens.find(t => t.id === id);
  await panel.waitFor();
  await toggle(panel, 'unknown', true);
  await until('«???»', () => goblin().reveal?.name === false);
  assert.deepEqual([goblin().health.max, goblin().stats.ac, goblin().figure.size], [7, 15, 'small']);
  await panel.locator('[data-part=side] button').nth(2).click();
  await until('сторона', () => goblin().figure.side === 'neutral');
  await panel.locator('[data-part=wounds] button').nth(2).click();
  await until('полоска хитов', () => goblin().reveal.health === 'bar');
  // Opened from the table, the editor leads straight back to it.
  await part(find(gm, 'prep-screen'), 'back').first().click();
  await find(gm, 'prep-screen').waitFor({ state: 'detached' });
  await gm.keyboard.press('Escape');
  await figure(gm, { id }).and(gm.locator('[data-hidden]')).waitFor();
}

// Another program in the first argument, as in soak.mjs. windows-e2e.ts brings the one built for Linux.
const exe = resolve(process.argv[2] ?? join(import.meta.dirname, '../../../work/windows/DndVtt-win-x64.exe'));
const dir = dirname(exe);
const cwd = scratch(dir, 'browser-');
process.env.TMP = process.env.TEMP = cwd;
const { chromium, devices } = createRequire(resolve(import.meta.dirname, '../../spikes/package.json'))('playwright');
// A hosted Windows runner renders GM, TV and phone together in software.
// Keep the local time budget, but allow a cold render on shared CI machines.
const hosted = process.env.GITHUB_ACTIONS === 'true';
const child = spawn(exe, ['--test-browser'], {
  env: {
    LOCALAPPDATA: cwd, USERPROFILE: cwd, TEMP: cwd, TMP: cwd,
    ...process.platform === 'win32' && { SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32') },
  },
  cwd, stdio: ['pipe', 'ignore', 'inherit', 'ipc'], timeout: hosted ? 240_000 : 80_000, windowsHide: true,
});
const exit = once(child, 'exit');
let browser;
try {
  const [{ origin, gm: key, launch }] = await Promise.race([
    once(child, 'message'), exit.then(() => { throw Error('Приложение завершилось до старта проверки'); }),
  ]);
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const issues = [];
  const frames = [];
  const audience = [];
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
  async function open(options) {
    const context = await browser.newContext({ ...options, serviceWorkers: 'block' });
    context.setDefaultTimeout(hosted ? 30_000 : 6500);
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      issues.push('Внешний HTTP-запрос');
      return route.abort();
    });
    context.on('page', page => {
      page.on('pageerror', error => issues.push(error.name));
      page.on('console', msg => { if (msg.type() === 'error') issues.push('Ошибка в консоли'); });
      page.on('response', res => { if (res.status() >= 400) issues.push(res.status()); });
      page.on('websocket', ws => {
        assert.equal(ws.url(), origin.replace('http:', 'ws:') + '/api/table');
        ws.on('framesent', ({ payload }) => frames.push(payload.toString()));
        ws.on('framereceived', ({ payload }) => {
          const frame = payload.toString();
          frames.push(frame);
          if (page !== gm) audience.push(frame);
        });
      });
    });
    return context.newPage();
  }
  const gm = await open({ viewport: { width: 1366, height: 768 } });
  const player = await open({ ...devices['Pixel 7'], viewport: { width: 360, height: 800 } });
  // Use the same ticket as the OS URL handler. A bare URL and a second
  // redemption must never grant access, even on the local machine.
  assert(launch.startsWith(origin + '/gm/open/') && !launch.includes(key));
  const stand = hands(gm, { origin, key });
  const receipt = gm.waitForResponse(r => r.url() === origin + '/api/table/desktop-ready');
  await gm.goto(launch);
  assert.equal((await receipt).status(), 204);
  assert.equal(gm.url(), origin + '/gm');
  const guest = await open({ viewport: { width: 1100, height: 800 } });
  for (const url of [origin, origin + '/gm', launch]) {
    await guest.goto(url);
    await shows(guest, 'entry-hint', /Для входа откройте окно приложения/).waitFor();
    assert.equal(await guest.getByTestId(testId('next-gm')).count(), 0);
  }
  await guest.close();
  await gm.reload();
  await gm.getByTestId(testId('next-gm')).waitFor();
  const tv = await openTv(stand);
  const code = await tv.getByTestId(testId('invite-code')).innerText();
  assert.match(code, /^\d{4}$/);
  await gm.getByTestId(testId('invite-open')).click();
  assert.equal(await gm.getByTestId(testId('invite-code')).innerText(), code);
  await player.goto(origin + '/sheet/?code=' + code);
  const picker = player.waitForEvent('filechooser');
  await player.getByRole('button', { name: /Открыть файл/ }).tap();
  await (await picker).setFiles({ name: 'wizard.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hero)) });
  await player.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await openTable(player);
  await shows(player.getByTestId(testId('sheet-profile')), 'sheet-profile-hp', 'Хиты 17/20 +2').waitFor();
  assert.equal(await player.getByTestId(testId('sheet-code')).inputValue(), code);
  await battlePhone(player);
  assert.equal(await figure(tv, 'Мира · C5').count(), 0);
  // Nobody lets the player in.
  await player.getByTestId(testId('sheet-join')).tap();
  await atTable(player);
  await player.getByTestId(testId('sheet-session')).waitFor({ state: 'hidden' });
  await gm.getByTestId(testId('lobby-player')).filter({ hasText: hero.name }).waitFor();
  await gm.keyboard.press('Escape');
  await showCode(stand, false);
  await figure(tv, 'Мира · C5').waitFor();
  await hud(player, 'sheet');
  await sheetTab(player, 'Магия').tap();
  const slots = left => until('ячейки ' + left, () => slotsLeft(stand, hero.name) === left);
  await slots('5/6');
  // «Мой вид» shows the television what the GM sees, «Вся карта» gives everything back.
  const camera = part => gm.locator(`[data-part=${part}]`).click(), shown = () => stand.tv.ear.view.camera;
  for (let i = 0; i < 6; i++) await gm.mouse.wheel(0, -240);
  await camera('show-menu');
  await camera('my-look');
  await until('вид мастера на ТВ', () => shown()?.zoom > 1);
  await camera('whole-map');
  await until('вся карта на ТВ', () => (shown()?.zoom ?? 1) === 1);
  await gm.keyboard.press('Escape');
  await callFight(stand);
  // The call takes the phone from the open sheet to the fight by itself.
  const total = await rollInitiative(player);
  await until('бросок у мастера', () => Object.values(stand.gm.ear.view.initiativeCall.entries).some(roll => roll.total === total));
  await hud(player, 'sheet');
  await sheetTab(player, 'Магия').tap();
  await beginFight(stand);
  await handTurn(stand, hero.name);
  await turnAt(tv, stand.gm.ear.view.turn).waitFor();
  await myTurn(player).waitFor();
  await hud(player, 'sheet');
  await sheetTab(player, 'Магия').tap();
  await player.getByTestId(testId('sheet-enter')).tap();
  await myTurn(player).waitFor();
  await holdField(player, { x: 2, y: 5 }, { cols, rows }, { x: 5, y: 5 }, () =>
    player.locator('[data-part=feet]').filter({ hasText: '15 фт' }).waitFor());
  await tv.getByTestId(testId('signal-route')).waitFor();
  await figure(tv, 'Мира · C5').waitFor();
  await tapField(player, { x: 3, y: 4 }, { cols, rows });
  await figure(tv, 'Мира · D5').waitFor();
  const start = frames.length;
  await checkPassage(stand, tv, player);
  const passage = frames.slice(start).map(frame => JSON.parse(frame));
  const moves = passage.filter(command => command.type === 'move').slice(-2);
  assert.deepEqual(moves.map(move => coord(move.at)), ['D4', 'F5']);
  assert.deepEqual(moves[1].preview.path.map(coord), ['D4', 'E5', 'F5']);
  // PHB 2014 p. 257, Magic Missile. Choose the higher-level slot and a public target.
  await takeSpell(player, 2, 'Волшебная стрела');
  await tapField(player, { x: 12, y: 5 }, { cols, rows });
  await aimedAt(player, 'Волк').waitFor();
  assert.equal(await battle(player).locator('[aria-label^="Вожак"]').count(), 0);
  await doIt(player);
  await slots('4/6');
  await checkBestiary(stand);
  const panel = id => gm.getByTestId(testId(`campaign-${id}`));
  await openCampaigns(stand);
  const downloading = gm.waitForEvent('download');
  await panel('export').click();
  const bytes = readFileSync(await (await downloading).path());
  assert(!bytes.includes(key), 'Ключ мастера в архиве');
  // Decided on 24 December, docs/rework/open.md: the notes of a player go into every copy. No screen but his own is told them, see frames below.
  assert(bytes.includes(hero.notes), 'Архив потерял заметки игрока');
  await panel('import').setInputFiles({ name: 'test.zip', mimeType: 'application/zip', buffer: bytes });
  await panel('select').filter({ hasText: 'копия' }).click();
  const resume = frames.length;
  await panel('confirm').click();
  await until('копия на столе', () => stand.gm.ear.view.campaign.name.includes('копия'));
  await slots('4/6');
  await figure(gm, 'Мира · F5').waitFor();
  await find(gm, 'terrain-layer', { walls: 3 }).getByTestId(testId('terrain-door-open')).waitFor({ state: 'attached' });
  await figure(gm, 'Гоблин · K8').and(gm.locator('[data-hidden]')).waitFor();
  const restored = frames.slice(resume).map(frame => JSON.parse(frame))
    .findLast(msg => msg.view?.campaign?.name.includes('копия'))?.view;
  assert(restored, 'No new GM view of the imported campaign');
  const goblin = restored.tokens.find(t => t.name === 'Гоблин');
  assert(goblin?.hidden && goblin.stats?.creature?.srd === 'goblin');
  assert.equal(goblin.health?.current, 7);
  assert.equal(goblin.stats.ac, 15);
  assert.deepEqual([goblin.figure.size, goblin.figure.side], ['small', 'neutral']);
  assert.equal(goblin.reveal.name, false);
  assert.equal(goblin.reveal.health, 'bar');
  assert(!audience.some(s => /Гоблин|Goblin|Nimble Escape/i.test(s) || s.includes(goblin.id)));
  assert(!frames.some(s => s.includes(hero.notes)));
  await checkGridDetection(stand);
  assert.deepEqual(issues, []);
  console.log('OK: Chromium, offline assets, GM + TV camera, JSON import, code, initiative, ruler, move, upcast, target, slot, GM approval, ZIP restore, wall, door, 317 SRD creatures, hidden token, PNG grid worker');
} catch (error) {
  throw Error(error.message.replace(/[a-f0-9]{48}/gi, '[скрыто]'));
} finally {
  try { await browser?.close(); }
  finally {
    if (child.exitCode === null) child.stdin.end();
    const [code] = await exit;
    assert.equal(code, 0);
  }
}
