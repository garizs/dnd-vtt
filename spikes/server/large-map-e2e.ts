/**
 * Opt-in 16k raster check, using the existing table build and in-memory SQLite.
 * pnpm --filter @vtt/spikes exec node server/large-map-e2e.ts
 *
 * make-tiles.ts benchmarks an offline pyramid. Here the actual upload, crop,
 * zoom, fog and live seat permissions must hold at the maximum input size.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { statfsSync } from 'node:fs';
import { truncate, unlink, writeFile } from 'node:fs/promises';
import { freemem, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import sharp from 'sharp';
import { rehearseTable } from './party-fixture.ts';

const size = 16_384, cells = 128;
const mib = 1024 ** 2;
const space = statfsSync(tmpdir());
// A single masked overview expands to 1 GiB RGBA before resampling.
assert(freemem() >= 6144 * mib, 'Для проверки карты 16k освободите 6 ГиБ оперативной памяти.');
assert(space.bavail * space.bsize >= 1024 * mib, 'Для временного профиля Chromium оставьте 1 ГиБ на диске.');
let minFree = freemem();
let stagePeak = 0;
const sample = setInterval(() => {
  minFree = Math.min(minFree, freemem());
  stagePeak = Math.max(stagePeak, process.memoryUsage.rss());
}, 100).unref();
const start = Date.now();
function report(stage: string) {
  // This process includes the fixture generator, host and libvips, not Chromium.
  const peak = Math.ceil(process.resourceUsage().maxRSS / 1024);
  const current = Math.ceil(Math.max(stagePeak, process.memoryUsage.rss()) / mib);
  console.log(`${stage} · ${Date.now() - start} мс · RSS Node за этап ≈ ${current} МиБ · пик за запуск ${peak} МиБ · минимум свободной ОЗУ ${Math.floor(minFree / mib)} МиБ`);
  stagePeak = 0;
}

// Expand a tiny image into a real JPEG without constructing a 768 MiB RGB
// buffer in JS. Only the last full-resolution tile is blue.
async function synthetic() {
  const small = await sharp({ create: { width: cells, height: cells, channels: 3, background: '#329c51' } })
    .composite([{ input: { create: { width: 8, height: 8, channels: 3, background: '#2142c7' } },
      top: cells - 8, left: cells - 8 }]).png().toBuffer();
  return sharp(small).resize(size, size, { kernel: 'nearest' }).jpeg().toBuffer();
}

async function checkWebP(bytes: Buffer) {
  assert.equal((await sharp(bytes).metadata()).format, 'webp');
  const { info, data } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [1024, 1024, 4]);
  return (x: number, y: number) => {
    const pos = (y * info.width + x) * 4;
    return { green: data[pos + 1]!, blue: data[pos + 2]!, alpha: data[pos + 3]! };
  };
}

// A file on disk lets Chromium report the exact boundary without passing
// 100 MiB through Playwright. Cancellation must precede any upload.
async function cancelLargeUpload(gm: Page, source: Buffer) {
  const path = join(tmpdir(), randomUUID() + '.jpg');
  await writeFile(path, source, { flag: 'wx' });
  try {
    await truncate(path, 100 * mib + 1);
    let uploads = 0;
    gm.on('request', request => { if (request.url().endsWith('/api/table/maps')) uploads++; });
    await gm.getByTestId('map-file').setInputFiles(path);
    const warning = gm.getByRole('dialog', { name: 'Загрузить большую карту?' });
    await warning.getByTestId('map-size-warning').filter({ hasText: '100 МиБ' }).waitFor({ timeout: 8000 });
    assert(await warning.getByTestId('map-size-confirm').isEnabled());
    await warning.getByRole('button', { name: 'Отмена' }).click();
    await warning.waitFor({ state: 'detached' });
    assert.equal(uploads, 0);
    assert.equal(await gm.getByTestId('calibration').count(), 0);
  } finally { await unlink(path); }
}

async function painted(page: Page) {
  const images = page.locator('.board > .tile-layer img[src^="blob:"]');
  await images.first().waitFor();
  await images.evaluateAll(nodes => Promise.all(nodes.map(async el => {
    if (!('decode' in el) || typeof el.decode !== 'function') throw Error('Missing map tile');
    await el.decode();
    if (!('naturalWidth' in el && 'naturalHeight' in el) || el.naturalWidth !== 1024 || el.naturalHeight !== 1024) {
      throw Error('Unexpected tile resolution');
    }
  })));
}

report('Старт');
try {
  await rehearseTable('large-map-e2e', async ({ gm, tv, phone, sheet, master, display, guest, owner, capture }) => {
    const pages = [gm, tv, phone, sheet];
    for (const page of pages) page.setDefaultTimeout(60_000);
    for (const page of [phone, sheet]) {
      await page.getByRole('button', { name: 'Вся карта' }).tap();
      await page.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
    }
    const source = await synthetic();
    report('JPEG ' + source.length + ' байт');
    await cancelLargeUpload(gm, source);
    report('Отмена до отправки файла в 100 МиБ + 1 байт');
    const uploading = gm.waitForResponse('**/api/table/maps');
    await gm.getByTestId('map-file').setInputFiles({ name: 'Плато 128x128.jpg', mimeType: 'image/jpeg', buffer: source });
    const upload = await uploading;
    assert.equal(upload.status(), 200);
    const { id, width, height } = await upload.json();
    assert.deepEqual([width, height], [size, size]);
    await gm.getByText('Поле 128 × 128').waitFor();
    assert.equal(await gm.getByTestId('calibration-cell').inputValue(), '128');
    report('Импорт 16384 × 16384');
    await gm.getByTestId('calibration-save').click();
    await Promise.all(pages.map(painted));
    const original = display.latest().art!.id;
    const login = display.sent.find(c => c.type === 'login');
    assert(login);
    async function tile(art: string, coordinates: string, status: 200 | 404) {
      const response = await fetch(new URL('/api/table/tiles/' + art + '/' + coordinates, tv.url()), {
        headers: { Authorization: 'Bearer ' + login!.key },
      });
      assert.equal(response.status, status);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (status === 404) assert.equal(bytes.length, 0);
      else assert.equal(response.headers.get('content-type'), 'image/webp');
      return bytes;
    }
    const last = await checkWebP(await tile(original, '0/15/15', 200));
    assert(last(1023, 1023).blue > 170);
    await tile(original, '0/16/15', 404);
    report('Открытая карта и край L0');

    // Reveal only the first 6×6 cells, including both player figures.
    assert(freemem() >= 4096 * mib, 'Недостаточно свободной памяти для маски 16k.');
    await gm.getByTestId('fog-open').click();
    await gm.getByTestId('fog-hide-all').click();
    await gm.getByTestId('fog-rect').click();
    const box = await gm.getByTestId('fog-aim').boundingBox();
    assert(box);
    const point = (n: number) => [box.x + box.width * n / cells, box.y + box.height * n / cells] as const;
    await gm.mouse.move(...point(0.5));
    await gm.mouse.down();
    await gm.mouse.move(...point(5.5), { steps: 5 });
    await gm.mouse.up();
    await gm.getByText('36 из 16384').waitFor();
    const overviews = [phone, sheet].map(page => page.waitForResponse('**/api/table/tiles/*/4/0/0'));
    await gm.getByTestId('fog-apply').click();
    const responses = await Promise.all(overviews);
    const partial = display.latest().art!.id;
    assert.notEqual(partial, original);
    assert.equal(master.latest().art!.id, original);
    for (const response of responses) {
      assert.equal(response.status(), 200);
      assert(response.url().endsWith('/' + partial + '/4/0/0'));
      const pixel = await checkWebP(await response.body());
      assert(pixel(20, 36).green > 120 && pixel(20, 36).alpha === 255);
      assert.equal(pixel(60, 36).alpha, 0);
      assert.equal(pixel(1000, 1000).alpha, 0);
    }
    await Promise.all(pages.map(painted));
    const first = await checkWebP(await tile(partial, '0/0/0', 200));
    assert.equal(first(640, 640).alpha, 255);
    assert.equal(first(900, 640).alpha, 0);
    await tile(partial, '0/15/15', 404);
    await tile(original, '0/15/15', 404);
    for (const client of [display, guest, owner]) assert(!JSON.stringify(client.received).includes(id));
    report('Маска L4 и L0');
    await capture(tv, 'tv-masked');
    await gm.getByTestId('fog-open').click();
    await gm.getByTestId('fog-hide-all').click();
    await gm.getByTestId('fog-apply').click();
    await tv.locator('.tile-layer img').waitFor({ state: 'detached' });
    for (const page of [phone, sheet]) await page.locator('.tile-layer').waitFor({ state: 'detached' });
    await tile(display.latest().art!.id, '4/0/0', 404);
    await tile(partial, '4/0/0', 404);
    report('Полный туман и отзыв прежнего обзора');
  });
} finally {
  clearInterval(sample);
  report('Завершение');
}
