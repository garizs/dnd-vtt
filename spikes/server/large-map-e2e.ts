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
import { chromium } from 'playwright';
import sharp from 'sharp';
import { createApp } from '@vtt/server/app.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { find } from './find.ts';
import { asGm, until, type Stand } from './hero-live.ts';
import { hands, showScene, tvPath } from './master.ts';
import { WEB_DIST } from './paths.ts';
import { closePrep, openPrep } from './prep-hand-live.ts';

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
async function cancelLargeUpload(stand: Stand, source: Buffer) {
  const path = join(tmpdir(), randomUUID() + '.jpg'), { page: gm } = stand.gm;
  await writeFile(path, source, { flag: 'wx' });
  try {
    await truncate(path, 100 * mib + 1);
    let uploads = 0;
    gm.on('request', request => { if (request.url().endsWith('/api/table/maps')) uploads++; });
    await openPrep(stand);
    await gm.getByTestId(testId('prep-new-scene')).click();
    await find(gm, 'prep-screen').locator('[data-part=file] input[type=file]').setInputFiles(path);
    const question = gm.locator('[data-part=map-question]').filter({ hasText: '100 МиБ' });
    await question.waitFor();
    assert(await gm.locator('[data-part=map-yes]').isEnabled());
    await gm.locator('[data-part=map-no]').click();
    await question.waitFor({ state: 'detached' });
    assert.equal(uploads, 0);
    await closePrep(stand);
  } finally { await unlink(path); }
}

report('Старт');
const { app, gm: key, origin } = await createApp({ root: WEB_DIST, db: ':memory:', port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const open = async (width: number, height: number) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    page.setDefaultTimeout(60_000);
    return page;
  };
  const gm = await open(1366, 768), tv = await open(1920, 1080), stand = hands(gm, { origin, key, tv });
  await gm.goto(origin + '/gm#' + key);
  await tv.goto(origin + await tvPath(stand));
  const source = await synthetic();
  report('JPEG ' + source.length + ' байт');
  await cancelLargeUpload(stand, source);
  report('Отмена до отправки файла в 100 МиБ + 1 байт');
  await showScene(stand, 'Плато', { name: 'Плато 128x128.jpg', mimeType: 'image/jpeg', buffer: source });
  const seen = () => stand.tv.ear.view!, mine = () => stand.gm.ear.view!, { grid, mapRevision } = mine();
  assert.deepEqual([grid!.cols, grid!.rows, grid!.cellPx], [cells, cells, size / cells]);
  report('Импорт 16384 × 16384');
  const original = await until('карта на ТВ', () => seen().art?.id);
  await tv.getByTestId(testId('map-tile')).first().waitFor();
  assert(seen().displayKey === undefined && mine().displayKey);
  async function tile(art: string, coordinates: string, status: 200 | 404) {
    const response = await fetch(origin + '/api/table/tiles/' + art + '/' + coordinates, { headers: { Authorization: 'Bearer ' + mine().displayKey } });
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

  // Only the first 6 × 6 cells are open to the players.
  assert(freemem() >= 4096 * mib, 'Недостаточно свободной памяти для маски 16k.');
  const closed = fillFog(grid!, false), corner = paintFog(closed, grid!, { kind: 'rect', points: [{ x: 0, y: 0 }, { x: 5, y: 5 }], radius: 0 }, true);
  const fog = (mask: string) => asGm(stand, line => line.send({ type: 'fog', mask, revision: line.view.fogRevision ?? 0, mapRevision: line.view.mapRevision! }));
  assert.equal(mine().mapRevision, mapRevision);
  await fog(corner);
  const partial = await until('закрытая карта на ТВ', () => seen().art && seen().art!.id !== original && seen().art!.id);
  assert.equal(mine().art!.id, original);
  const overview = await checkWebP(await tile(partial, '4/0/0', 200));
  assert(overview(20, 36).green > 120 && overview(20, 36).alpha === 255);
  assert.equal(overview(60, 36).alpha, 0);
  assert.equal(overview(1000, 1000).alpha, 0);
  const first = await checkWebP(await tile(partial, '0/0/0', 200));
  assert.equal(first(640, 640).alpha, 255);
  assert.equal(first(900, 640).alpha, 0);
  await tile(partial, '0/15/15', 404);
  await tile(original, '0/15/15', 404);
  report('Маска L4 и L0');
  await fog(closed);
  await until('карта закрыта целиком', () => seen().art?.id !== partial);
  await tv.getByTestId(testId('map-tile')).waitFor({ state: 'detached' });
  await tile(partial, '4/0/0', 404);
  report('Полный туман и отзыв прежнего обзора');
} finally {
  await browser.close();
  await app.close();
  clearInterval(sample);
  report('Завершение');
}
