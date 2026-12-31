// node tools/windows/pwa.mjs <standalone PWA directory> <portable EXE file>
// No build step, public server, user profile or OS trust-store change.
import { assertBattleMap, battlePhone } from '../../spikes/server/battle-phone.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { cols, rows } from '../../packages/shared/src/table/protocol.ts';
import { withOfflinePwa } from '../../spikes/server/pwa-fixture.ts';
import { testId } from '../../packages/shared/src/table/test-ids.ts';
import { hands, hurt, showScene } from '../../spikes/server/master.ts';
import {
  heroTitle, hitPointsAre, openMenu, openTable, sheetId, sheetTab,
} from '../../spikes/server/sheet-page.ts';
import { atTable, battle, battleHitPoints, hud } from '../../spikes/server/hud.ts';

const require = createRequire(resolve(import.meta.dirname, '../../spikes/package.json'));
const { chromium } = require('playwright');
const sharp = require('sharp');
let stage = 'параметры запуска';

async function invitation(stand, launch) {
  stage = 'вход мастера и загрузка карты';
  const { page: gm } = stand.gm;
  await gm.goto(launch);
  const image = await sharp({ create: { width: cols * 64, height: rows * 64, channels: 3, background: '#344844' } })
    .png().toBuffer();
  const map = { format: 0.3, image: image.toString('base64'),
    resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: cols, y: rows }, pixels_per_grid: 64 } };
  await showScene(stand, 'Поле', { name: 'Поле.dd2vtt', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(map)) });
  await gm.getByTestId(testId('map-tile')).first().waitFor();
  stage = 'приглашение мастера';
  await gm.getByTestId(testId('invite-open')).click();
  const code = await gm.getByTestId(testId('invite-code')).innerText();
  assert(/^\d{4}$/.test(code));
  await gm.keyboard.press('Escape');
  return code;
}

async function rehearsal(stand, { origin: table, gm: secret }, code, { warm, cold, url, origin }) {
  // Provision the synthetic save once, while the HTTPS site is still available.
  // Human fighter 1 (PHB 2014 pp. 31, 71). Temporary HP absorb damage first (p. 198).
  stage = 'подготовка героя';
  const hero = { v: 1, id: 'test', name: 'Мира', created: true, raceId: 'human',
    classes: [{ classId: 'fighter', level: 1 }], hp: { current: 9, temp: 2 }, notes: 'Личный дневник' };
  const picker = warm.waitForEvent('filechooser');
  await warm.getByRole('button', { name: /Открыть файл/ }).tap();
  await (await picker).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hero)) });
  await warm.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  const saved = () => {
    const { currentId, chars } = JSON.parse(localStorage.getItem('dnd-sheet-v1')).state;
    return chars[currentId];
  };
  const original = await warm.evaluate(saved);
  assert(original.id && original.notes === hero.notes && original.hp.current === 9);

  let sockets = 0, tiles = 0, joins = 0, logins = 0, failed = false;
  function inspect({ payload }) {
    const text = payload.toString();
    if (text.includes(hero.notes) || text.includes(secret)) failed = true;
    return text;
  }
  function observe(page) {
    page.on('pageerror', () => { failed = true; });
    page.on('request', req => {
      const dest = new URL(req.url());
      if (dest.origin !== origin && !(dest.origin === table && dest.pathname.startsWith('/api/table/'))) failed = true;
    });
    page.on('websocket', ws => {
      sockets++;
      if (ws.url() !== table.replace('http:', 'ws:') + '/api/table') failed = true;
      ws.on('framereceived', inspect);
      ws.on('framesent', frame => {
        try {
          const { type } = JSON.parse(inspect(frame));
          if (type === 'join') joins++;
          if (type === 'login') logins++;
        } catch { failed = true; }
      });
    });
    page.on('response', res => {
      if (res.url().startsWith(table + '/api/table/tiles/') && res.ok() && !res.fromServiceWorker()
          && res.headers()['access-control-allow-origin'] === origin) tiles++;
    });
  }
  async function reopen() {
    // cold closes the HTTPS server and restarts Chromium on the same temporary profile.
    const page = await cold('granted', observe);
    await heroTitle(page, hero.name).waitFor();
    await battlePhone(page);
    return page;
  }
  async function checkMap(page) {
    await atTable(page);
    const tile = battle(page).getByTestId(testId('map-tile')).first();
    await tile.waitFor();
    assert(await tile.evaluate(async img => { await img.decode(); return img.naturalWidth > 1; }));
    assert(tiles > 0 && page.url() === url && !failed);
  }
  async function checkHero(page, hp) {
    const inBattle = await battle(page).isVisible();
    await (inBattle ? battleHitPoints(page, hp) : hitPointsAre(page, hp)).waitFor();
    // The hero of the table lives at the table. The one at home waits as he was.
    assert.deepEqual(await page.evaluate(saved), original);
    assert(page.url() === url && !failed);
  }
  async function damage(amount, current) {
    await hurt(stand, hero.name, amount);
    assert.equal(stand.gm.ear.view.tokens.find(t => t.name === hero.name).health.current, current);
  }

  stage = 'холодный запуск без WAN';
  const page = await reopen();
  await openTable(page);
  await page.getByTestId(testId('sheet-session')).waitFor();
  await page.getByTestId(testId('sheet-address')).fill(new URL(table).host);
  await page.getByTestId(testId('sheet-code')).fill(code);
  assert(tiles === 0);
  stage = 'вход без одобрения';
  await page.getByTestId(testId('sheet-join')).tap();
  stage = 'тайл карты и подтверждённые хиты';
  await page.getByTestId(testId('sheet-session')).waitFor({ state: 'hidden' });
  await assertBattleMap(page);
  await checkMap(page);
  await damage(5, 6);
  await checkHero(page, 6);
  stage = 'восстановление места и новых хитов после перезапуска';
  await page.close();
  await damage(2, 4);
  tiles = 0;
  const resumed = await reopen();
  await sheetTab(resumed, 'Бой').tap();
  await checkMap(resumed);
  await checkHero(resumed, 4);
  assert(joins === 1 && logins >= 1 && sockets >= 2);
  stage = 'сохранение и выход';
  await hud(resumed, 'sheet');
  await openTable(resumed);
  const session = resumed.getByTestId(testId('sheet-session')), ready = resumed.waitForEvent('download');
  await session.getByTestId(sheetId('hero-save')).tap();
  // Taken at once: the folder of downloads goes away together with this browser.
  const file = { name: 'Мира.dnd.json', mimeType: 'application/json', buffer: await readFile(await (await ready).path()) };
  await session.getByTestId(testId('sheet-disconnect')).tap();
  await resumed.getByTestId(testId('sheet-exit')).tap();
  await resumed.getByTestId(testId('next-phone')).waitFor({ state: 'hidden' });
  const before = sockets;
  stage = 'автономный запуск после выхода';
  const left = await reopen();
  await sheetTab(left, 'Бой').tap();
  await hitPointsAre(left, 9).waitFor();
  assert.deepEqual(await left.evaluate(saved), original);
  stage = 'герой со стола из файла без сети';
  await openMenu(left);
  await left.getByTestId(sheetId('hero-file')).setInputFiles(file);
  await left.getByTestId(sheetId('hero-replace')).tap();
  await left.getByTestId(sheetId('hero-file-card')).waitFor({ state: 'detached' });
  await hitPointsAre(left, 4).waitFor();
  const home = await left.evaluate(saved);
  assert(home.id === original.id && home.notes === hero.notes && home.hp.current === 4 && home.hp.temp === 0);
  assert.equal(await left.getByTestId(testId('sheet-join')).count(), 0);
  await openTable(left);
  await left.getByTestId(testId('sheet-session')).waitFor();
  await left.getByTestId(testId('sheet-join')).waitFor();
  assert(sockets === before);
}

async function run(dist, source) {
  assert(dist && source && process.platform === 'win32');
  const root = await realpath(tmpdir());
  const cwd = await mkdtemp(join(root, 'dnd-portable-pwa-'));
  const exe = join(cwd, 'Стол.exe');
  process.env.TEMP = process.env.TMP = cwd;
  try {
    stage = 'запуск временной копии EXE';
    await copyFile(source, exe);
    const child = spawn(exe, ['--test-browser', '--local', '--port', '0'], {
      cwd, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore', 'ipc'], timeout: 90_000,
      env: { LOCALAPPDATA: cwd, USERPROFILE: cwd, TEMP: cwd, TMP: cwd,
        SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32') },
    });
    const exit = once(child, 'close');
    let browser;
    try {
      const [table] = await Promise.race([once(child, 'message'), exit.then(() => { throw Error(); })]);
      assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(table.origin) && table.launch.startsWith(table.origin + '/gm/open/') && table.gm);
      browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true,
        args: ['--no-proxy-server', '--disable-background-networking', '--host-resolver-rules=EXCLUDE 127.0.0.1, MAP * ~NOTFOUND'] });
      const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
      gm.setDefaultTimeout(10_000);
      const stand = hands(gm, { origin: table.origin, key: table.gm });
      const code = await invitation(stand, table.launch);
      stage = 'первая загрузка HTTPS PWA и установка service worker';
      await withOfflinePwa(dist, fixture => rehearsal(stand, table, code, fixture), cwd);
    } finally {
      try { await browser?.close(); }
      finally {
        if (child.exitCode === null && !child.stdin.destroyed) child.stdin.end();
        assert.equal((await exit)[0], 0);
      }
    }
  } finally {
    if (dirname(await realpath(cwd)) === root) await rm(cwd, { recursive: true, maxRetries: 5, retryDelay: 250 });
  }
}

try {
  await run(process.argv[2], process.argv[3]);
  console.log('Готово. EXE и отдельная HTTPS PWA без WAN, вход сразу, тайлы, хиты, переподключение и автономный выход.');
} catch (error) {
  // A browser exception can include the launch ticket, room code or an endpoint.
  const line = error.stack?.match(/pwa\.mjs:(\d+):/)?.[1];
  console.error('Не пройден этап «' + stage + '».' + (line ? ' Строка ' + line + '.' : ''));
  process.exitCode = 1;
}
