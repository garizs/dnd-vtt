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
import { testId } from '@vtt/shared/table/test-ids.ts';
import { hands, hurt, showScene } from './master.ts';
import { battle, battleHitPoints, pan, until } from './hud.ts';
import { openTable } from './sheet-page.ts';

if (!process.argv[2]) throw Error('Укажите путь к готовой личной сборке листа.');
const dist = resolve(process.argv[2]);
const folder = ensureDir(resolve(DATA, 'tile-reconnect-e2e'));
await withOfflinePwa(dist, async ({ address, origin, warm, cold, url }) => {
  const app = Fastify();
  await app.register(fastifyStatic, { root: WEB_DIST });
  await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
  const control = sheetConnectionControl(app);
  const requests: string[] = [];
  /** The field comes nearer to the hero by itself first and passes both tiles. What is counted begins with the pan. */
  let armed = false;
  let stalled: ServerResponse | undefined;
  app.addHook('onRequest', async (req, reply) => {
    if (req.headers.origin !== origin || req.method !== 'GET' || !req.url.startsWith('/api/table/tiles/')) return;
    requests.push(req.url);
    if (armed && !stalled && req.url.endsWith('/0/1/0')) {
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
    const stand = hands(gm, { origin: table, key });
    await gm.goto(table + '/gm#' + key);
    const buffer = await sharp({ create: { width: 2048, height: 1024, channels: 3, background: '#245d55' } })
      .jpeg().toBuffer();
    await showScene(stand, 'Двор', { name: 'Двор 32x16.jpg', mimeType: 'image/jpeg', buffer });
    await gm.getByTestId(testId('map-tile')).first().waitFor();
    assert.deepEqual([stand.gm.ear.view!.grid!.cols, stand.gm.ear.view!.grid!.rows], [32, 16]);
    const code = stand.gm.ear.view!.invite!.slice(-4);

    const hero = { v: 1, id: 'test', name: 'Мира', created: true, raceId: 'human',
      classes: [{ classId: 'fighter', level: 1 }], hp: { current: 9 } };
    const picker = warm.waitForEvent('filechooser');
    await warm.getByRole('button', { name: /Открыть файл/ }).tap();
    await (await picker).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hero)) });
    await warm.getByRole('button', { name: 'Скрыть', exact: true }).tap();
    const page = await cold('granted');
    page.on('pageerror', e => errors.push(e));
    await openTable(page);
    await page.getByTestId(testId('sheet-address')).fill(new URL(table).host);
    await page.getByTestId(testId('sheet-code')).fill(code);
    // Keep the second tile beyond the right edge until the explicit pan below.
    await battlePhone(page, { width: 640, height: 360 });
    await page.getByTestId(testId('sheet-join')).tap();
    const map = battle(page);
    const tiles = map.getByTestId(testId('map-tile'));
    await assertBattleMap(page);
    async function decoded(index: number) {
      return tiles.nth(index).evaluate(async el => {
        const image = el as { decode(): Promise<void>; naturalWidth: number; src: string };
        await image.decode();
        return { width: image.naturalWidth, url: image.src };
      });
    }
    // Being hurt brings the map back to the hero, so the blow comes before the pan and the healing after it.
    const health = async (kind: 'damage' | 'heal', hits: number) => {
      await hurt(stand, hero.name, 1, kind);
      await battleHitPoints(page, hits).waitFor();
    };
    await health('damage', 8);
    // The overview is 1024 × 512. Wait for the actual left tile before counting requests.
    await page.waitForFunction(layer => {
      const images = layer.querySelectorAll('img');
      return !layer.closest('[data-gliding]') && images.length === 1 && images[0]!.naturalHeight === 1024;
    }, await map.getByTestId(testId('map-tiles')).elementHandle());
    const left = await decoded(0);
    assert.equal(left.width, 1024);
    requests.length = 0;
    armed = true;
    // The right tile enters the viewport near the end of the two-finger gesture.
    // The server hook is already armed, even when the request arrives during the pan.
    await pan(page, 260);
    await until(() => stalled, 'сервер принял запрос правой части карты');

    // A normal snapshot must not cancel the pending request or evict the left image.
    await health('heal', 9);
    assert(stalled && !stalled.destroyed);
    assert.equal(requests.length, 1);
    assert.equal(await tiles.count(), 1);
    assert.deepEqual(await decoded(0), left);

    // Keep the PWA open and the browser online. The new socket must wake only the stalled tile.
    control.disconnect();
    await battle(page).and(page.locator('[data-offline]')).waitFor();
    const started = performance.now();
    control.resume();
    await tiles.nth(1).waitFor({ timeout: 3000 });
    assert.equal((await decoded(1)).width, 1024);
    assert(performance.now() - started <= 3000, 'Не восстановился тайл за три секунды');
    assert(stalled.destroyed);
    assert.deepEqual(await decoded(0), left);
    assert.equal(requests.length, 2);
    assert.equal(requests[0], requests[1]);
    assert.equal(control.count(), 1);
    assert.equal(page.url(), url);
    assert.deepEqual(errors, []);
  } finally {
    control.disconnect();
    stalled?.destroy();
    await browser.close();
    await app.close();
  }
}, folder);
console.log('Установленный лист после переподключения повторно запросил только зависший тайл.');
