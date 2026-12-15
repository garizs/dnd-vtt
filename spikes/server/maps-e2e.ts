import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import type { Page, Response, WebSocket } from 'playwright';
import sharp from 'sharp';

type Capture = (page: Page, name: string) => Promise<void>;
export type MapClient = { page: Page; socket: WebSocket; frames: string[]; tiles: Response[] };
type RestoredMapCheck = (gm: MapClient, tv: MapClient, phone: MapClient, other: MapClient, capture: Capture) => Promise<void>;
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

// Use the lab's own generated landscape. The original is larger than the preview.
async function fixture(gm: Page) {
  const png = await gm.locator('.board > canvas').evaluate(el => {
    if (!('toDataURL' in el) || typeof el.toDataURL !== 'function') throw Error('Missing landscape');
    return el.toDataURL();
  });
  return sharp(Buffer.from(png.split(',')[1]!, 'base64')).resize(3200, 1800)
    .flop().modulate({ hue: -38 }).jpeg({ quality: 92 }).toBuffer();
}

export async function rehearseMaps(gm: Page, tv: Page, phone: Page, other: Page, capture: Capture, checkRestored: RestoredMapCheck) {
  const pages = [gm, tv, phone, other];
  const name = 'Осенняя переправа 32x18.jpg';
  const buffer = await fixture(gm);
  const source = hash(buffer);
  const original = buffer.toString('base64');
  async function observe(page: Page): Promise<MapClient> {
    const opening = page.waitForEvent('websocket');
    await page.reload();
    await page.locator('.board > canvas').waitFor();
    if (page === phone || page === other) await page.getByText('Вся карта').tap();
    // Portraits were sent at login. No further image frames are needed for a tiled map.
    const socket = await opening;
    const frames: string[] = [];
    socket.on('framereceived', ({ payload }) => frames.push(payload.toString()));
    const tiles: Response[] = [];
    page.on('response', response => {
      if (response.url().includes('/api/table/tiles/')) tiles.push(response);
    });
    return { page, socket, frames, tiles };
  }
  const clients = await Promise.all([observe(gm), observe(tv), observe(phone), observe(other)]);

  async function tiled(opacity: string) {
    return Promise.all(clients.map(async ({ page, tiles }) => {
      // The display, GM and phone overviews use different pyramid levels.
      const count = page === tv ? 8 : page === gm ? 2 : 1;
      await page.locator('.board > .grid[viewBox="0 0 32 18"] path[opacity="' + opacity + '"]').waitFor();
      const images = page.locator('.tile-layer img[src^="blob:"]');
      await images.nth(count - 1).waitFor();
      await images.evaluateAll(items => Promise.all(items.map(item => {
        if (!('decode' in item) || typeof item.decode !== 'function') throw Error('Missing tile');
        return item.decode();
      })));
      assert.equal(await images.count(), count);
      assert.equal(tiles.length, count);
      const contents = await Promise.all(tiles.splice(0).map(async response => {
        assert.equal(response.status(), 200);
        assert.equal(response.headers()['content-type'], 'image/webp');
        return response.url() + ' ' + hash(await response.body());
      }));
      return contents.sort();
    }));
  }
  async function reset() {
    await gm.getByTestId('map-reset').click();
    for (const page of pages) {
      await page.locator('.board > canvas').waitFor();
      assert.equal(await page.locator('.board > .grid').getAttribute('viewBox'), '0 0 16 9');
      assert.equal(await page.locator('.tile-layer').count(), 0);
    }
  }
  async function move(x: number, y: number, label: string) {
    const board = (await phone.locator('.board').boundingBox())!;
    await phone.touchscreen.tap(board.x + (x + .5) * board.width / 32, board.y + (y + .5) * board.height / 18);
    await phone.getByText('Переместить · ' + label).tap();
    for (const page of pages) await page.getByTitle('Астрид · ' + label).waitFor();
  }

  const save = gm.getByTestId('calibration-save');
  await gm.getByTestId('map-file').setInputFiles({ name, mimeType: 'image/jpeg', buffer });
  await gm.getByText('Размер из имени файла').waitFor();
  await gm.getByText('Поле 32 × 18').waitFor();
  assert.equal(await gm.getByTestId('calibration-cell').inputValue(), '100');
  await capture(gm, 'map-calibration');
  for (const { page, tiles } of clients) {
    assert.equal(tiles.length, 0);
    await page.locator('.board > canvas').waitFor();
  }
  await save.click();
  await tiled('0.2');
  await move(31, 17, 'AF18');
  await capture(phone, 'phone-map');
  await capture(tv, 'tv-map');
  await move(8, 3, 'I4');

  await gm.getByTestId('map-calibrate').click();
  await gm.getByText('Сохранённая сетка').waitFor();
  await gm.getByTestId('calibration-visible').uncheck();
  await save.click();
  const before = await tiled('0');
  await reset();
  await capture(tv, 'tv-map-reset');
  await gm.keyboard.press('Control+z');
  assert.deepEqual(await tiled('0'), before, 'Undo should restore every tile at its original coordinates');
  await capture(gm, 'gm-map-undo');
  await capture(tv, 'tv-map-undo');
  await checkRestored(...clients, capture);
  await reset();
  for (const { frames } of clients) {
    assert(frames.some(frame => frame.includes('"art"')));
    assert(frames.every(frame => !frame.includes(source) && !frame.includes(original)
      && !frame.includes(name) && !frame.includes('data:image/')));
  }
}
