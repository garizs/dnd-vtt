// Cold-start acceptance for the independent dnd-sheet build. This checks the
// installed shell and the old storage key. The HTTPS → LAN test is separate.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { testId } from '../../packages/shared/src/table/test-ids.ts';

const require = createRequire(resolve(import.meta.dirname, '../../spikes/package.json'));
const { chromium } = require('playwright');
if (!process.argv[2]) throw Error('Укажите путь к готовой личной сборке листа.');
const root = resolve(process.argv[2]);
const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
assert.equal(manifest.start_url, './');
assert.equal(manifest.scope, './');
const prefix = '/dnd-sheet/';
const app = require('fastify')();
await app.register(require('@fastify/static'), { root, prefix });
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const url = origin + prefix;
const profile = mkdtempSync(join(tmpdir(), 'dnd-sheet-offline-check-'));
const problems = [];
async function start(offline) {
  const context = await chromium.launchPersistentContext(profile, {
    headless: true, executablePath: process.env.CHROMIUM_PATH, isMobile: true, hasTouch: true, viewport: { width: 360, height: 800 },
    args: ['--host-resolver-rules=EXCLUDE 127.0.0.1, MAP * ~NOTFOUND'],
  });
  if (offline) await context.setOffline(true);
  context.setDefaultTimeout(10000);
  context.on('request', req => {
    if (!req.url().startsWith(url)) problems.push('Запрос вне приложения');
  });
  const page = context.pages()[0] ?? await context.newPage();
  page.on('pageerror', e => problems.push(e.message));
  page.on('websocket', () => problems.push('Лист подключился к столу без нажатия игрока'));
  return { context, page };
}

// Seed a synthetic hero in the same origin before installing the new sheet.
const first = await start(false);
try {
  await first.page.goto(url + 'icon.svg');
  await first.page.evaluate(() => {
    const hero = {
      v: 1, id: 'hero', name: 'Фира', created: true, raceId: 'human',
      classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
      base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 },
      hp: { current: 7, temp: 2 }, notes: 'Только у владельца',
    };
    const state = { chars: { hero }, currentId: null };
    localStorage.setItem('dnd-sheet-v1', JSON.stringify({ state, version: 0 }));
  });
  await first.page.goto(url);
  await first.page.getByRole('button', { name: 'За стол · Фира' }).waitFor();
  await first.page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active);
  const scope = await first.page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  assert.equal(scope, url);
} finally {
  await first.context.close();
  await app.close();
}

const { context, page } = await start(true);
try {
  const served = [];
  page.on('response', response => { if (response.fromServiceWorker()) served.push(response.url()); });
  const home = await page.goto(url);
  assert(home?.fromServiceWorker());
  await page.getByRole('button', { name: 'За стол · Фира' }).tap();
  await page.getByTestId(testId('sheet-session-title')).tap();
  await page.getByTestId(testId('sheet-address')).waitFor();
  await page.getByTestId(testId('sheet-scan')).waitFor();
  assert(await page.getByTestId(testId('sheet-join')).isDisabled());
  await page.getByTestId(testId('sheet-address')).fill('192.168.1.10:8080');
  await page.getByTestId(testId('sheet-code')).fill('1234');
  assert(await page.getByTestId(testId('sheet-join')).isEnabled());
  assert.equal(page.url(), url);
  assert(served.some(link => link.includes('/assets/catalog-')));
  assert(served.some(link => link.endsWith('.css')));
  const hero = await page.evaluate(() => JSON.parse(localStorage.getItem('dnd-sheet-v1')).state.chars.hero);
  assert.equal(hero.hp.current, 7);
  assert.equal(hero.notes, 'Только у владельца');
  assert.deepEqual(problems, []);
  console.log('Холодный запуск /dnd-sheet/ без сервера и интернета, прежний герой, каталог и вход через «За стол» проверены.');
} finally {
  await context.close();
}
