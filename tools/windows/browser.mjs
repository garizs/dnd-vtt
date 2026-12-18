import { battlePhone } from '../../spikes/server/battle-phone.ts';
import { scratch } from './scratch.mjs';
// Browser acceptance test for the finished portable application. No .data,
// development server, external requests, browser profiles or real heroes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { tapCell } from '../../spikes/server/actions-e2e.ts';
import { cols, coord, rows } from '../../packages/shared/src/table/protocol.ts';

// Synthetic legacy save as in spikes/server/sheet-e2e.ts. PHB 2014 pp. 29, 112–114.
const hero = {
  v: 1, id: 'wizard', name: 'Мира', created: true, raceId: 'human',
  classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
  base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 },
  hp: { current: 17, temp: 2 }, slotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0],
  spells: ['fire-bolt', 'burning-hands', 'magic-missile', 'shield']
    .map(id => ({ id, classId: 'wizard', prepared: true })),
  notes: 'Только для владельца',
};

async function checkGridDetection(gm) {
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
  await Promise.all([
    gm.waitForEvent('worker', worker => worker.url().startsWith(new URL('/assets/grid-worker-', gm.url()).href)),
    gm.getByTestId('map-file').setInputFiles({ name: 'Зал.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }),
  ]);
  const ready = gm.locator('[data-testid=calibration][aria-busy=false]');
  const result = ready.getByRole('status');
  assert.equal(await result.locator('small').innerText(), 'Сетка найдена на изображении');
  // No stated scale. Check both the 10 ft default and a one-to-one map.
  assert.equal(await ready.getByTestId('calibration-scale-10').getAttribute('aria-pressed'), 'true');
  assert.equal(await result.locator('strong').innerText(), 'Поле 36 × 24');
  await ready.getByTestId('calibration-scale-5').click();
  assert.equal(await result.locator('strong').innerText(), 'Поле 18 × 12');
  for (const [field, value] of [['cell', 64], ['x', 17], ['y', 23]]) {
    const measured = Number(await ready.getByTestId('calibration-' + field).inputValue());
    assert(Math.abs(measured - value) < 0.5, 'Ошибка измерения сетки ' + field + ' = ' + measured);
  }
  await gm.keyboard.press('Escape');
  await gm.getByTestId('calibration').waitFor({ state: 'detached' });
}

async function checkPassage(gm, tv, player, map) {
  const tool = id => gm.getByTestId('terrain-' + id);
  await tool('open').click();
  await tool('wall').click();
  const aim = tool('aim');
  const box = await aim.boundingBox();
  assert(box);
  const mark = y => aim.click({ position: { x: 5 * box.width / cols, y: y * box.height / rows } });
  // Draw just inside each edge so snapping extends the wall to both borders.
  await mark(.2);
  await mark(rows - .2);
  await gm.locator('.terrain-layer[data-walls="1"]').waitFor();
  await tool('door').click();
  await mark(4);
  await mark(5);
  await map.locator('.terrain-layer[data-walls="3"] .closed').waitFor({ state: 'attached' });
  await tool('select').click();
  await mark(4.5);
  await tool('toggle').filter({ hasText: 'Открыть дверь' }).waitFor();

  // PHB 2014 p. 192. The D4 detour adds one step. No diagonal may cut
  // through the jamb, so the only shortest route passes through E5.
  const choose = async (x, y) => {
    await map.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
    await tapCell(player, x, y);
  };
  await choose(3, 3);
  await map.getByTestId('waypoint-add').tap();
  await map.getByText('Переместить · D4').waitFor();
  await choose(5, 4);
  await map.getByText('Нет прохода к этой клетке.').waitFor();
  assert.equal(await map.getByTestId('move-confirm').count(), 0);
  await tool('toggle').click();
  await tv.locator('.terrain-ink .open').waitFor({ state: 'attached' });
  await map.getByText('Останется 10 фт').waitFor();
  await tv.getByTitle('Мира · D5').waitFor();
  await map.getByText('Переместить · F5').tap();
  await map.getByText('10 / 30 фт', { exact: true }).waitFor();
  await tv.getByTitle('Мира · F5').waitFor();
  await tool('close').click();
}

// SRD 5.1 (2014) pp. 261–357, 366–403. Goblin, p. 315.
async function checkBestiary(gm) {
  const catalog = id => gm.getByTestId('bestiary-' + id);
  await catalog('open').click();
  await gm.getByTestId('bestiary').getByText('Найдено 317', { exact: true }).waitFor();
  assert.equal(await catalog('row').count(), 317);
  await catalog('search').fill('Гоблин');
  await catalog('row').first().getByText('Гоблин', { exact: true }).click();
  const source = catalog('card').getByTestId('srd-stat-block');
  await source.getByText('Действия', { exact: true }).waitFor();
  const card = await source.innerText();
  assert.match(card, /Маленький гуманоид[\s\S]*Класс Доспеха 15\b[\s\S]*Хиты 7\b/);
  assert.doesNotMatch(card, /[a-z]{3}/i);
  const board = gm.locator('.board');
  const box = await board.boundingBox();
  assert(box);
  await board.click({ position: { x: box.width * 10.5 / cols, y: box.height * 7.5 / rows } });
  await catalog('choose').click();
  const editor = gm.locator('form.editor');
  assert(await editor.getByLabel('Скрыть от игроков').isChecked());
  await editor.locator('summary').click();
  assert.equal(await editor.getByLabel('Максимум хитов').inputValue(), '7');
  assert.equal(await editor.getByLabel('КД', { exact: true }).inputValue(), '15');
  await editor.getByText('Поставить на карту · K8').click();
  await gm.locator('.piece.hidden[title^="Гоблин · K8 · "]').waitFor();
  const figure = id => gm.getByTestId('figure-' + id);
  await figure('toggle').click();
  assert.equal(await figure('size').inputValue(), 'small');
  await figure('size').selectOption('large');
  await figure('side').selectOption('neutral');
  await figure('facing').fill('135');
  await figure('save').click();
  await gm.locator('.piece.hidden[data-span="2"][data-side="neutral"][data-facing="135"]').waitFor();
  await gm.getByTestId('reveal-toggle').click();
  await gm.getByTestId('reveal-name').click();
  await gm.locator('[data-testid=reveal-name][aria-pressed=false]').waitFor();
  await gm.getByTestId('reveal-health-bar').click();
  await gm.locator('[data-testid=reveal-health-bar][aria-pressed=true]').waitFor();
}

const dir = resolve(import.meta.dirname, '../../../work/windows');
const cwd = scratch(dir, 'browser-');
process.env.TMP = process.env.TEMP = cwd;
const { chromium, devices } = createRequire(resolve(import.meta.dirname, '../../spikes/package.json'))('playwright');
// A hosted Windows runner renders GM, TV and phone together in software.
// Keep the local time budget, but allow a cold render on shared CI machines.
const hosted = process.env.GITHUB_ACTIONS === 'true';
const child = spawn(join(dir, 'DndVtt-win-x64.exe'), ['--test-browser'], {
  env: {
    LOCALAPPDATA: cwd, USERPROFILE: cwd, TEMP: cwd, TMP: cwd,
    SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32'),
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
  const receipt = gm.waitForResponse(r => r.url() === origin + '/api/table/desktop-ready');
  await gm.goto(launch);
  assert.equal((await receipt).status(), 204);
  assert.equal(gm.url(), origin + '/gm');
  const guest = await open({ viewport: { width: 1100, height: 800 } });
  for (const url of [origin, origin + '/gm', launch]) {
    await guest.goto(url);
    await guest.getByText(/Для входа откройте окно приложения/).waitFor();
    assert.equal(await guest.getByTestId('broadcast-open').count(), 0);
  }
  await guest.close();
  await gm.reload();
  await gm.getByTestId('broadcast-open').waitFor();
  const opened = gm.context().waitForEvent('page');
  await gm.getByTestId('broadcast-open').click();
  const tv = await opened;
  await tv.setViewportSize({ width: 1920, height: 1080 });
  const beforeSession = await tv.locator('.invitation strong').innerText();
  await gm.getByRole('button', { name: /^Пригласить/ }).click();
  await gm.getByTestId('lobby-start').click();
  const code = await tv.locator('.invitation strong').filter({ hasNotText: beforeSession }).innerText();
  assert.match(code, /^\d{4}$/);
  await player.goto(origin + '/sheet/?code=' + code);
  const picker = player.waitForEvent('filechooser');
  await player.getByRole('button', { name: /Загрузить героя/ }).tap();
  await (await picker).setFiles({ name: 'wizard.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hero)) });
  await player.getByRole('dialog').getByRole('button', { name: /Добавить копи/ }).tap();
  await player.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await player.getByRole('button', { name: 'Открыть стол' }).tap();
  await player.locator('.session-profile').getByText('Хиты 17/20 +2').waitFor();
  assert.equal(await player.getByTestId('sheet-code').inputValue(), code);
  await battlePhone(player);
  await player.getByTestId('sheet-join').tap();
  await player.getByTestId('sheet-session').getByTestId('lobby-waiting').waitFor();
  await gm.getByTestId('lobby-request').getByText(hero.name, { exact: true }).waitFor();
  assert.equal(await tv.getByTitle('Мира · C5').count(), 0);
  await gm.getByTestId('lobby-accept').click();
  await player.getByTestId('sheet-connected').waitFor();
  await player.getByTestId('sheet-session').waitFor({ state: 'hidden' });
  await gm.keyboard.press('Escape');
  await gm.getByText('Закрыть вход и убрать QR с ТВ').click();
  await tv.getByTitle('Мира · C5').waitFor();
  await player.getByTestId('hud-sheet').tap();
  await player.locator('.bottomnav').getByText('Магия').tap();
  const row = gm.locator('.list .row').filter({ hasText: hero.name });
  const slots = row.getByTestId('slots-button');
  await slots.filter({ hasText: '5/6' }).waitFor();
  await gm.getByTestId('camera-in').click();
  await gm.getByTestId('camera-send').click();
  await tv.waitForFunction(() => document.querySelector('.camera-stage')?.style.getPropertyValue('--camera-zoom') === '1.5');
  await gm.getByTestId('camera-reset').click();
  await tv.waitForFunction(() => document.querySelector('.camera-stage')?.style.getPropertyValue('--camera-zoom') === '1');
  await gm.getByTestId('camera-fit').click();
  await gm.getByTestId('collect-open').click();
  await player.getByTestId('sheet-score-enter').tap();
  await player.getByTestId('player-score-roll').tap();
  const total = await player.getByTestId('player-score-value').innerText();
  await gm.getByTestId('collect-result').filter({ hasText: total }).waitFor();
  await player.getByTestId('hud-sheet').tap();
  await player.locator('.bottomnav').getByText('Магия').tap();
  await gm.getByTestId('collect-start').click();
  await gm.getByTestId('collect-confirm').click();
  await tv.locator('[data-initiative-role=current]').getByText(hero.name).waitFor();
  const map = player.getByTestId('table-map');
  await player.getByTestId('hud-sheet').waitFor();
  await map.getByText('Ваш ход').waitFor();
  await player.getByTestId('hud-sheet').tap();
  await player.locator('.bottomnav').getByText('Магия').tap();
  await player.getByTestId('sheet-enter').tap();
  await map.getByText('Ваш ход').waitFor();
  await map.getByRole('button', { name: 'Вся карта' }).tap();
  await map.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
  await map.getByTestId('ruler-open').tap();
  await tapCell(player, 2, 4);
  await tapCell(player, 5, 4);
  assert.equal(await map.getByTestId('ruler-distance').innerText(), '15 фт');
  await map.getByTestId('ruler-send').tap();
  await tv.getByTestId('signal-route').waitFor();
  await tv.getByTitle('Мира · C5').waitFor();
  await tapCell(player, 3, 4);
  await map.getByText('Переместить · D5').tap();
  await tv.getByTitle('Мира · D5').waitFor();
  const start = frames.length;
  await checkPassage(gm, tv, player, map);
  const passage = frames.slice(start).map(frame => JSON.parse(frame));
  const check = passage.findLast(command => command.type === 'checkRoute');
  const move = passage.findLast(command => command.type === 'move');
  assert.deepEqual(check.preview.path, move.preview.path);
  assert.deepEqual(move.waypoints.map(coord), ['D4']);
  assert.deepEqual(move.preview.path.map(coord), ['D5', 'D4', 'E5', 'F5']);
  // PHB 2014 p. 257, Magic Missile. Choose the higher-level slot and a public target.
  await player.getByTestId('hud-spells').tap();
  await player.locator('[data-spell=magic-missile]').tap();
  const spell = player.getByRole('dialog');
  await spell.getByRole('radio', { name: /Обычная · 2 уровень/ }).check();
  await spell.locator('.stat.hl .vl').filter({ hasText: '4 ×' }).waitFor();
  const targets = player.getByTestId('spell-map');
  assert.equal(await targets.getByText(/Вожак/).count(), 0);
  await targets.getByRole('button', { name: /Волк/ }).tap();
  await player.getByTestId('aim-resolve').uncheck();
  await player.getByTestId('sheet-cast').tap();
  await slots.filter({ hasText: '4/6' }).waitFor();
  await gm.getByTestId('gm-casts').click();
  const missile = gm.getByRole('dialog', { name: 'Волшебная стрела' });
  await missile.getByText('Мира · Уровень 2').waitFor();
  await missile.getByText('Волк · M6').waitFor();
  await missile.getByRole('button', { name: 'Принято' }).click();
  await checkBestiary(gm);
  const panel = id => gm.getByTestId('campaign-' + id);
  await panel('open').click();
  const downloading = gm.waitForEvent('download');
  await panel('export').click();
  const bytes = readFileSync(await (await downloading).path());
  assert(!bytes.includes(key) && !bytes.includes(hero.notes));
  await panel('import').setInputFiles({ name: 'test.zip', mimeType: 'application/zip', buffer: bytes });
  await panel('select').filter({ hasText: 'копия' }).click();
  const resume = frames.length;
  await panel('confirm').click();
  await panel('open').filter({ hasText: 'копия' }).waitFor();
  await gm.locator('.list .row').filter({ hasText: hero.name }).getByTestId('slots-button').filter({ hasText: '4/6' }).waitFor();
  await gm.getByTitle('Мира · F5').waitFor();
  await gm.locator('.terrain-layer[data-walls="3"] .open').waitFor({ state: 'attached' });
  await gm.locator('.piece.hidden[title^="Гоблин · K8 · "]').waitFor();
  const restored = frames.slice(resume).map(frame => JSON.parse(frame))
    .findLast(msg => msg.view?.campaign?.name.includes('копия'))?.view;
  assert(restored, 'No new GM view of the imported campaign');
  const goblin = restored.tokens.find(t => t.name === 'Гоблин');
  assert(goblin?.hidden && goblin.stats?.creature?.srd === 'goblin');
  assert.equal(goblin.health?.current, 7);
  assert.equal(goblin.stats.ac, 15);
  assert.deepEqual(goblin.figure, { size: 'large', side: 'neutral', facing: 135 });
  assert.equal(goblin.reveal.name, false);
  assert.equal(goblin.reveal.health, 'bar');
  assert(!audience.some(s => /Гоблин|Goblin|Nimble Escape/i.test(s) || s.includes(goblin.id)));
  assert(!frames.some(s => s.includes(hero.notes)));
  await checkGridDetection(gm);
  assert.deepEqual(issues, []);
  console.log('OK: Chromium, offline assets, GM + TV camera, JSON import, code, initiative, ruler, move, upcast, target, slot, GM approval, ZIP restore, wall, door, waypoint, 317 SRD creatures, hidden token, PNG grid worker');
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
