/** pnpm --filter @vtt/spikes exec node server/calibration-e2e.ts (already built table client). */
import { strict as assert } from 'node:assert';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, type Page } from 'playwright';
import sharp from 'sharp';
import { registerTable } from '@vtt/server/table.ts';
import { synthMap } from '@vtt/shared/grid/synth.ts';
import type { Response, View } from '@vtt/shared/table/protocol.ts';
import { args, DATA, ensureDir, WEB_DIST } from './paths.ts';

const target = args().shots;
const folder = ensureDir(typeof target === 'string' ? resolve(target) : resolve(DATA, 'calibration-e2e'));
const width = 1138, height = 862;

// 40 × 30 whole printed cells with a margin at every edge.
// A conflicting filename deliberately supplies the wrong 30 px pitch.
async function mislabelled() {
  const vertical = Array.from({ length: 41 }, (_, i) => 'M' + (7 + 28 * i) + ' 0v' + height).join('');
  const horizontal = Array.from({ length: 31 }, (_, i) => 'M0 ' + (11 + 28 * i) + 'h' + width).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#57726a"/>
    <path d="${vertical}${horizontal}" stroke="#101a1a" stroke-width="2"/>
  </svg>`;
  return { name: 'Площадь 30px.png', mimeType: 'image/png', buffer: await sharp(Buffer.from(svg)).png().toBuffer() };
}

// The same 28 px grid, but only the corners have legible intersections.
// The map dimensions alone suggest a 30 px divisor. No worker mocks.
const sparseSize = { width: 1080, height: 840 };
async function sparse() {
  const { width, height } = sparseSize;
  const { data } = synthMap({ width, height, cellPx: 0, texture: .5, noise: .04, seed: 7 });
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!(x < 130 && y < 130 || x > 930 && y > 700)) continue;
    const gx = (x + 28 - 7) % 28, gy = (y + 28 - 11) % 28;
    if (gx === 0 || gx === 27 || gy === 0 || gy === 27) data[y * width + x]! *= .3;
  }
  const pixels = Buffer.from(data.map(v => Math.round(v * 255)));
  const buffer = await sharp(pixels, { raw: { width, height, channels: 1 } }).png().toBuffer();
  return { name: 'Лес.png', mimeType: 'image/png', buffer };
}

async function drag(gm: Page, x: number, y: number, dx: number, dy: number) {
  const preview = gm.getByTestId('calibration-preview');
  const box = await preview.boundingBox();
  const { width, height } = await preview.evaluate(el => {
    const { width, height } = (el as SVGSVGElement).viewBox.baseVal;
    return { width, height };
  });
  assert(box);
  const at = (px: number, py: number) => gm.mouse.move(box.x + box.width * px / width, box.y + box.height * py / height);
  await at(x, y);
  await gm.mouse.down();
  await at(x + dx, y + dy);
  await gm.mouse.up();
}

async function inspect(gm: Page, latest: () => View) {
  const file = await mislabelled();
  const editor = gm.getByTestId('calibration');
  const capture = async (name: string) => {
    const modal = gm.locator('dialog:has(> .calibration)');
    assert(await modal.evaluate(d => d.scrollWidth <= d.clientWidth), 'Горизонтальное переполнение диалога');
    await modal.screenshot({ path: resolve(folder, name + '.png'), animations: 'disabled' });
  };
  const input = (id: string) => gm.getByTestId('calibration-' + id);
  const value = async (id: string) => Number(await input(id).inputValue());
  const alignment = async () => ({ cellPx: await value('cell'), x: await value('x'), y: await value('y') });
  function compareEdges(actual: Awaited<ReturnType<typeof alignment>>, size: typeof sparseSize) {
    const delta = (first: number, origin: number, length: number) => {
      const intervals = Math.floor((length - origin) / 28);
      return [first - origin, first - origin + intervals * (actual.cellPx - 28)];
    };
    const errors = { x: delta(actual.x, 7, size.width), y: delta(actual.y, 11, size.height) };
    for (const diff of [...errors.x, ...errors.y]) assert(Math.abs(diff) < .5, JSON.stringify({ actual, errors }));
    return { ...actual, errors };
  }
  const near = async (id: string, target: number, tolerance: number) => {
    const actual = await value(id);
    assert(Math.abs(actual - target) <= tolerance, `${id}: ${actual}, ожидалось ${target} ± ${tolerance}`);
  };
  const reset = gm.getByRole('button', { name: 'Вернуть исходную сетку' });
  const accept = input('save');
  const active = latest().locationId;
  await gm.getByTestId('locations-open').click();
  await gm.getByTestId('location-new').click();
  await gm.getByTestId('location-map-file').setInputFiles(file);
  await editor.getByText('Сетка найдена на изображении').waitFor();
  await editor.getByText(/размер из имени файла дал бы смещение/i).waitFor();
  const automatic = compareEdges(await alignment(), { width, height });
  await near('cell', 28, 0.1);
  await near('x', 7, 1);
  await near('y', 11, 1);
  await editor.getByText('Поле 80 × 60').waitFor();
  assert.equal(await input('scale-10').getAttribute('aria-pressed'), 'true');
  assert.match(await input('step').innerText(), /2 × 2 по 5 фт/);
  await capture('auto');
  for (const feet of [5, 15, 20]) {
    await input('scale-' + feet).click();
    await near('cell', 28, 0.1);
    assert.equal(await input('scale-' + feet).getAttribute('aria-pressed'), 'true');
    assert(await accept.isEnabled());
  }
  await input('scale-custom').click();
  await input('feet').fill('7.5');
  await editor.getByText('Поле 60 × 45').waitFor();
  await input('feet').fill('30');
  assert(await accept.isDisabled());
  assert.match(await input('invalid').innerText(), /200 × 200/);
  await capture('limit');
  await reset.click();

  // Start a quarter pixel off and pull the 40th printed interval 10 px to the right.
  await input('cell').fill('27.75');
  await input('tool-stretch').click();
  await input('far').click();
  const edge = await input('stage').evaluate(s => ({
    left: s.scrollLeft, top: s.scrollTop, right: s.scrollWidth - s.clientWidth - s.scrollLeft,
    bottom: s.scrollHeight - s.clientHeight - s.scrollTop,
  }));
  assert(edge.left > 0 && edge.top > 0 && Math.abs(edge.right) < 2 && Math.abs(edge.bottom) < 2, JSON.stringify(edge));
  const x = await value('x'), y = await value('y');
  await drag(gm, x + 40 * 27.75, y + 29 * 27.75, 10, 0);
  await near('cell', 28, 0.04);
  await near('x', x, 0);
  await near('y', y, 0);
  await capture('far');
  await input('tool-shift').click();
  await drag(gm, 987, 739, 4, 3);
  await near('x', x + 4, 0.7);
  await near('y', y + 3, 0.7);
  for (const count of [1, 3]) {
    await input('tool-' + count).click();
    await input('cell').fill('36');
    await drag(gm, 987, 739, count * 28, count * 28);
    await near('cell', 28, 0.7);
  }
  await input('overview').click();
  await reset.click();
  await input('visible').uncheck();
  assert.equal(await input('lines').getAttribute('opacity'), '0');
  await accept.click();
  await gm.getByTestId('location-map-grid').filter({ hasText: '80 × 60' }).waitFor();
  await gm.getByTestId('location-map-edit').click();
  await input('scale-5').click();
  await editor.getByText('Поле 40 × 30').waitFor();
  await gm.keyboard.press('Escape');
  await gm.getByTestId('location-map-grid').filter({ hasText: '80 × 60' }).waitFor();
  assert.equal(latest().locationId, active);
  await gm.getByTestId('location-save').click();
  await gm.getByTestId('location-name').filter({ hasText: 'Площадь' }).waitFor();
  assert.equal(latest().activeId, active);
  assert.notEqual(latest().locationId, active);
  const committed = latest().grid!;
  assert.deepEqual([committed.cols, committed.rows, committed.printedFeet, committed.opacity], [80, 60, 10, 0]);
  assert(Math.abs(committed.cellPx - 14) < 0.05);

  // The toolbar reads back the draft's printed pitch, not half that pitch.
  await gm.getByTestId('map-calibrate').click();
  await editor.getByText('Сохранённая сетка').waitFor();
  await near('cell', 28, 0.1);
  assert(!await input('visible').isChecked());
  await input('scale-5').click();
  await input('visible').check();
  await accept.click();
  await gm.locator('.board > .grid[viewBox="0 0 40 30"]').first().waitFor();
  assert.equal(latest().grid?.printedFeet, undefined);
  await gm.getByTestId('map-file').setInputFiles(file);
  await editor.getByText('Сохранённая сетка').waitFor();
  assert.equal(await input('scale-5').getAttribute('aria-pressed'), 'true');
  await gm.keyboard.press('Escape');

  const buffer = await sharp({ create: { width: 1024, height: 576, channels: 3, background: '#54735b' } }).png().toBuffer();
  await gm.getByTestId('map-file').setInputFiles({ name: 'Двор 32x18.png', mimeType: 'image/png', buffer });
  await editor.getByText('Размер из имени файла').waitFor();
  await editor.getByText('Поле 32 × 18').waitFor();
  assert.equal(await input('scale-5').getAttribute('aria-pressed'), 'true');
  await gm.keyboard.press('Escape');
  const uvtt = { format: 0.3, image: buffer.toString('base64'),
    resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 16, y: 9 }, pixels_per_grid: 64 } };
  await gm.getByTestId('map-file').setInputFiles({
    name: 'Двор.dd2vtt', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(uvtt)),
  });
  await editor.getByText('Сетка из Universal VTT').waitFor();
  await editor.getByText('Поле 16 × 9').waitFor();
  assert.equal(await input('scale-10').count(), 0);
  assert.equal(await input('tool-stretch').count(), 0);
  assert(!await input('cell').isEditable());
  await gm.keyboard.press('Escape');
  assert.equal(latest().grid?.cols, 40);

  await gm.getByTestId('map-file').setInputFiles(await sparse());
  await editor.getByText(/Шаг приблизительный/).waitFor();
  const initial = await alignment();
  assert.equal(initial.cellPx, 30);
  assert.equal(await input('scale-10').getAttribute('aria-pressed'), 'true');
  await input('near').click();
  await capture('weak-near-30');
  const measures = [];
  for (const count of [1, 3]) {
    await input('tool-' + count).click();
    await drag(gm, 7, 11, count * 28, count * 28);
    measures.push(compareEdges(await alignment(), sparseSize));
  }
  await capture('manual-near-28');
  await input('far').click();
  await capture('manual-far-28');
  // No reset or numeric correction here. Save the result of the gesture.
  await accept.click();
  await gm.locator('.board > .grid[viewBox="0 0 76 59"]').first().waitFor();
  const saved = latest().grid!;
  assert.deepEqual([saved.printedFeet, saved.cols, saved.rows], [10, 76, 59]);
  const server = compareEdges({ cellPx: saved.cellPx * 2, x: saved.offsetX, y: saved.offsetY }, sparseSize);
  assert.deepEqual(server, measures.at(-1));
  await gm.reload();
  await gm.getByTestId('map-calibrate').click();
  await editor.getByText('Сохранённая сетка').waitFor();
  const reopened = compareEdges(await alignment(), sparseSize);
  assert.deepEqual(reopened, server);
  const line = await input('lines').getAttribute('d');
  assert(line?.includes('M' + (reopened.x + saved.cellPx * 76) + ' ' + reopened.y + 'v'));
  assert(line?.includes('M' + reopened.x + ' ' + (reopened.y + saved.cellPx * 58) + 'h'));
  await input('near').click();
  await capture('reopened-near');
  await input('far').click();
  await capture('reopened-far');
  await writeFile(resolve(folder, 'calibration.json'), JSON.stringify({
    automatic: { filename: file.name, width, height, ...automatic },
    manual: { ...sparseSize, initial, measures, server, reopened, saved },
  }, null, 2) + '\n');
}

const app = Fastify();
await app.register(fastifyStatic, { root: WEB_DIST });
await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
try {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    gm.setDefaultTimeout(10_000);
    const errors: Error[] = [];
    let view: View;
    gm.on('pageerror', error => errors.push(error));
    gm.on('websocket', ws => ws.on('framereceived', ({ payload }) => {
      const frame: Response = JSON.parse(payload.toString());
      if (frame.type === 'view') view = frame.view;
    }));
    await gm.goto(origin + '/gm#' + key);
    await gm.getByTestId('locations-open').waitFor();
    await inspect(gm, () => view);
    assert.deepEqual(errors, []);
    console.log('Проверены шаг 28 px, сдвиг, натяжка, масштаб, обе точки импорта, повторная загрузка и UVTT.');
  } finally { await browser.close(); }
} finally { await app.close(); }
