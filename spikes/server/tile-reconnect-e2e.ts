/** node server/tile-reconnect-e2e.ts <standalone dnd-sheet/dist> after building the standalone PWA. */
import { assertBattleMap, battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import type { ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { registerTable } from '@vtt/server/table.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { sheetConnectionControl, withOfflinePwa } from './pwa-fixture.ts';

if (!process.argv[2]) throw Error('Укажите путь к готовой личной сборке листа.');
const dist = resolve(process.argv[2]);
const folder = ensureDir(resolve(DATA, 'tile-reconnect-e2e'));
await withOfflinePwa(dist, async ({ address, origin, warm, cold, url }) => {
  const app = Fastify();
  await app.register(fastifyStatic, { root: WEB_DIST });
  await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
  const control = sheetConnectionControl(app);
  const requests: string[] = [];
  let stalled: ServerResponse | undefined;
  app.addHook('onRequest', async (req, reply) => {
    if (req.headers.origin !== origin || req.method !== 'GET' || !req.url.startsWith('/api/table/tiles/')) return;
    requests.push(req.url);
    if (!stalled && req.url.endsWith('/0/1/0')) {
      // The TCP connection is still up. Only this response remains unfinished.
      stalled = reply.raw;
      reply.hijack();
    }
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-proxy-server'] });
  try {
    const key = registerTable(app, ':memory:', () => table);
    const table = await app.listen({ host: address, port: 0 });
    const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    const errors: Error[] = [];
    gm.on('pageerror', e => errors.push(e));
    await gm.goto(table + '/gm#' + key);
    const buffer = await sharp({ create: { width: 2048, height: 1024, channels: 3, background: '#245d55' } })
      .jpeg().toBuffer();
    await gm.getByTestId('map-file').setInputFiles({ name: 'Двор 32x16.jpg', mimeType: 'image/jpeg', buffer });
    await gm.getByText('Поле 32 × 16').waitFor();
    await gm.getByTestId('calibration-save').click();
    await gm.locator('.tile-layer img').first().waitFor();
    await gm.getByRole('button', { name: /^Пригласить/ }).click();
    const code = await gm.locator('.invitation strong').innerText();
    await gm.keyboard.press('Escape');

    const hero = { v: 1, id: 'test', name: 'Мира', created: true, raceId: 'human',
      classes: [{ classId: 'fighter', level: 1 }], hp: { current: 9 } };
    const picker = warm.waitForEvent('filechooser');
    await warm.getByRole('button', { name: /Загрузить героя/ }).tap();
    await (await picker).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hero)) });
    await warm.getByRole('dialog').getByRole('button', { name: /Добавить копи/ }).tap();
    await warm.getByRole('button', { name: 'Скрыть', exact: true }).tap();
    const page = await cold('granted');
    page.on('pageerror', e => errors.push(e));
    await page.getByTestId('sheet-open-session').tap();
    await page.getByTestId('sheet-address').fill(new URL(table).host);
    await page.getByTestId('sheet-code').fill(code);
    // Keep the second tile beyond the right edge until the explicit pan below.
    await battlePhone(page, { width: 640, height: 360 });
    await page.getByTestId('sheet-join').tap();
    const map = page.getByTestId('table-map');
    const scroller = map.locator('.scroller');
    const tiles = map.locator('.tile-layer img[src^="blob:"]');
    await assertBattleMap(page);
    async function decoded(index: number) {
      return tiles.nth(index).evaluate(async el => {
        const image = el as { decode(): Promise<void>; naturalWidth: number; src: string };
        await image.decode();
        return { width: image.naturalWidth, url: image.src };
      });
    }
    const left = await decoded(0);
    assert.equal(left.width, 1024);
    const right = page.waitForRequest(req => req.method() === 'GET' && req.url().endsWith('/0/1/0'));
    await scroller.evaluate(el => { el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2; });
    await right;

    // A normal snapshot must not cancel the pending request or evict the left image.
    await gm.locator('.row').filter({ hasText: hero.name }).getByTestId('health-button').click();
    await gm.getByTestId('health-amount').fill('1');
    await gm.getByTestId('health-apply').click();
    await page.getByTestId('hud-hp')
      .getByText('8', { exact: true }).waitFor();
    assert(stalled && !stalled.destroyed);
    assert.equal(requests.length, 2);
    assert.equal(await tiles.count(), 1);
    assert.deepEqual(await decoded(0), left);

    // Keep the PWA open and the browser online. The new socket must wake only the stalled tile.
    control.disconnect();
    await page.getByText('Нет связи. Подтверждённые данные доступны для чтения.').waitFor();
    const started = performance.now();
    control.resume();
    await tiles.nth(1).waitFor({ timeout: 3000 });
    assert.equal((await decoded(1)).width, 1024);
    assert(performance.now() - started <= 3000, 'Не восстановился тайл за три секунды');
    assert(stalled.destroyed);
    assert.deepEqual(await decoded(0), left);
    assert.equal(requests.length, 3);
    assert.equal(requests[1], requests[2]);
    assert.equal(control.count(), 1);
    assert.equal(page.url(), url);
    assert.deepEqual(errors, []);
  } finally {
    stalled?.destroy();
    await browser.close();
    await app.close();
  }
}, folder);
console.log('Установленный лист после переподключения повторно запросил только зависший тайл.');
