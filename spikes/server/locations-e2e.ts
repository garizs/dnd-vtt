import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import sharp from 'sharp';
import { rehearseTable } from './party-fixture.ts';

type Capture = (page: Page, name: string) => Promise<void>;
const courtyard = 'Мозаичный двор';
const sentry = 'Привратник';
const tile = '.board > .tile-layer img[src^="blob:"]';

// No dimensions in the filename. Only the drawn lines can tell the worker the cell size.
async function squareMap() {
  const lines = Array.from({ length: 15 }, (_, i) => (i + 1) * 64)
    .map(n => 'M' + n + ' 0v1024M0 ' + n + 'h1024').join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
    <rect width="1024" height="1024" fill="#506060"/>
    <path d="${lines}" stroke="#121814" stroke-width="2"/>
    <path d="M0 0h64v64H0z" fill="#ff0000"/><path d="M960 0h64v64h-64z" fill="#00ff00"/>
    <path d="M0 960h64v64H0z" fill="#0000ff"/><path d="M960 960h64v64h-64z" fill="#ffff00"/>
  </svg>`;
  return { name: courtyard + '.png', mimeType: 'image/png', buffer: await sharp(Buffer.from(svg)).png().toBuffer() };
}

async function calibrate(gm: Page, file: Awaited<ReturnType<typeof squareMap>>, capture: Capture) {
  const editor = gm.getByTestId('calibration');
  const accept = gm.getByTestId('calibration-save');
  await gm.getByTestId('location-map-file').setInputFiles(file);
  await editor.getByText('Сетка найдена на изображении').waitFor();
  // This scenario places sentries by printed coordinates, one game cell per square.
  await editor.getByText('Поле 32 × 32').waitFor();
  await editor.getByTestId('calibration-scale-5').click();
  await editor.getByText('Поле 16 × 16').waitFor();
  for (const [field, value] of [['cell', '64'], ['x', '0'], ['y', '0']] as const) {
    assert.equal(await editor.getByTestId('calibration-' + field).inputValue(), value);
  }
  await gm.getByTestId('calibration-visible').uncheck(); // The raster already has lines.
  await capture(gm, 'location-grid');
  await accept.click();
  await gm.getByTestId('location-map-grid').filter({ hasText: '16 × 16' }).waitFor();
  await gm.getByTestId('location-map-image').waitFor();
  await capture(gm, 'location-create');
}

// Check rendered pixels, not just the reported grid. Center-cropping a square to 16:9
// loses the coloured corner cells even when the SVG overlay has the correct dimensions.
async function wholeSquare(page: Page) {
  const board = page.locator('.board');
  await page.locator(tile).waitFor();
  await page.locator(tile).evaluate(async el => {
    if (!('decode' in el) || typeof el.decode !== 'function') throw Error('Missing map tile');
    await el.decode();
  });
  await board.locator('.grid[viewBox="0 0 16 16"] path[opacity="0"]').waitFor();
  const box = (await board.boundingBox())!;
  const screen = page.viewportSize()!;
  assert(Math.abs(box.width - box.height) <= 1 && box.x >= 0 && box.y >= 0 &&
    box.x + box.width <= screen.width + 1 && box.y + box.height <= screen.height + 1);
  const pixels = await sharp(await board.screenshot()).resize(32, 32).removeAlpha().raw().toBuffer();
  function colour(x: number, y: number) {
    const i = 3 * (32 * y + x);
    return [...pixels.subarray(i, i + 3)].map(v => v > 100 ? 1 : 0);
  }
  assert.deepEqual([colour(1, 1), colour(30, 1), colour(1, 30), colour(30, 30)],
    [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0]], 'На экране должны сохраниться все четыре угла карты');
}

async function placeSentries(gm: Page) {
  const board = gm.locator('.board');
  const box = (await board.boundingBox())!;
  const cell = (x: number, y: number) => gm.mouse.click(
    box.x + (x + .5) * box.width / 16, box.y + (y + .5) * box.height / 16,
  );
  await cell(10, 9);
  await gm.getByRole('button', { name: 'Добавить существо · K10' }).click();
  await gm.getByTestId('bestiary-manual').click();
  const editor = gm.locator('form.editor');
  await editor.getByLabel('Имя').fill(sentry);
  await editor.getByLabel('Количество').fill('2');
  await editor.getByLabel('Скрыть от игроков').uncheck();
  await editor.getByRole('button', { name: /Поставить на карту/ }).click();
  const placed = board.getByTitle(sentry + ' 1 · K10');
  await placed.waitFor();
  await board.locator('.piece').filter({ hasText: sentry + ' 2' }).waitFor();
  await cell(15, 15);
  await board.getByTitle(sentry + ' 1 · P16').waitFor();
  await gm.keyboard.press('Control+z');
  await placed.waitFor();
  assert.equal(await board.locator('.piece').filter({ hasText: sentry }).count(), 2);
}

// Run separately on a fresh campaign with node server/locations-e2e.ts.
if (import.meta.main) await rehearseTable('locations-e2e', async ({
  gm, tv, phone, sheet, master, owner, guest, display, capture,
}) => {
  const audience = [tv, phone, sheet];
  const clients = [display, guest, owner];
  const before = clients.map(c => c.received.length);
  const requests: string[] = [];
  for (const page of audience) page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/table/tiles/')) requests.push(path);
  });
  const file = await squareMap();
  const started = performance.now();
  await gm.getByTestId('locations-open').click();
  await gm.getByTestId('location-new').click();
  await calibrate(gm, file, capture);
  const name = gm.getByTestId('location-name-input');
  assert.equal(await name.inputValue(), courtyard);
  await gm.getByTestId('location-map-edit').click();
  await gm.getByTestId('calibration-x').fill('8');
  await gm.getByTestId('calibration').getByText('Поле 15 × 16').waitFor();
  await gm.keyboard.press('Escape');
  await gm.getByTestId('calibration').waitFor({ state: 'detached' });
  await gm.getByTestId('location-map-grid').filter({ hasText: '16 × 16' }).waitFor();
  await gm.getByTestId('location-save').click();
  await gm.getByTestId('location-name').filter({ hasText: courtyard }).waitFor();
  await wholeSquare(gm);
  await placeSentries(gm);
  await capture(gm, 'location-staged');
  assert.notEqual(master.latest().activeId, master.latest().locationId);
  assert.deepEqual(clients.map(c => c.received.length), before, 'Приватная подготовка отправила данные игрокам');
  assert.deepEqual(requests, []);
  await gm.getByTestId('location-show').click();
  for (const page of audience) {
    await page.locator(tile).waitFor();
    await page.getByTitle(sentry + ' 1 · K10').waitFor();
    assert.equal(await page.locator('.board .piece').filter({ hasText: sentry }).count(), 2);
  }
  const elapsed = performance.now() - started;
  await wholeSquare(tv);
  for (const client of clients) {
    const view = client.latest();
    assert.equal(view.locationName, courtyard);
    assert(view.art && view.grid && view.grid.cols === 16 && view.grid.rows === 16);
    assert.equal(view.grid.opacity, 0);
    assert.equal(view.tokens.filter(t => t.name.startsWith(sentry)).length, 2);
  }
  await capture(tv, 'location-published');
  console.log('Автопрогон с проверками и снимками от «Локаций» до показа занял', Math.round(elapsed), 'мс.');
});

/** Check actual cross-origin iframe requests without relying on YouTube or counting video views. */
export async function rehearseLocations(gm: Page, tv: Page, players: Page[], capture: Capture) {
  const requests: { url: string; referer?: string; gm: boolean }[] = [];
  for (const page of [gm, tv, ...players]) {
    await page.route('https://www.youtube.com/**', route => {
      const req = route.request();
      requests.push({ url: req.url(), referer: req.headers()['referer'], gm: page === gm });
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<body style="background:#111;color:#aaa;font:16px system-ui"><p>Тест встраивания YouTube</p></body>' });
    });
  }
  const library = gm.getByTestId('locations-open');
  const save = gm.getByTestId('location-save');
  const input = gm.getByTestId('location-music-input');
  const row = (name: string) => gm.getByTestId('location-row').filter({ hasText: name });
  const select = (name: string) => row(name).getByTestId('location-row-show').click();
  const first = 'Каменная переправа';
  const second = 'Таверна у моста';
  const third = 'Зимний лес';
  const track = 'M7lc1UVf-VE';
  const music = gm.locator('.soundtrack iframe');
  const player = players[0]!;
  async function make(name: string, video: string) {
    await library.click();
    await gm.getByTestId('location-new').click();
    await gm.getByTestId('location-name-input').fill(name);
    await input.fill('https://youtube.com.example.org/watch?v=' + video);
    assert(await save.isDisabled());
    await input.fill('https://youtu.be/' + video + '?t=1m2s&si=discard');
    if (name === second) await calibrate(gm, await squareMap(), capture);
    assert.equal(await gm.getByTestId('location-name-input').inputValue(), name);
    await save.click();
    await gm.getByTestId('location-name').filter({ hasText: name }).waitFor();
  }
  await gm.bringToFront();
  await make(second, track);
  await gm.locator(tile).waitFor();
  await make(third, 'abcdefghijk');
  await library.click();
  await row(second).getByTestId('location-prepare').click();
  await gm.getByTestId('location-map-image').waitFor();
  // A pending edit should never send the previous link to the player.
  await input.fill('https://youtu.be/' + track + '?t=30s');
  assert(await row(second).getByTestId('location-row-show').isDisabled());
  gm.once('dialog', dialog => dialog.dismiss());
  await gm.keyboard.press('Escape');
  await gm.getByTestId('locations-dialog').waitFor();
  await input.fill('https://youtu.be/' + track + '?t=62s');
  await capture(gm, 'locations');
  assert.equal(requests.length, 0);
  await tv.locator('[data-initiative-role=current]').getByText('Мира').waitFor();
  assert.equal(await tv.getByText(second).count(), 0);
  await player.getByTestId('table-map').getByRole('group', { name: first + ' · ' }).waitFor();
  await select(second);
  await tv.locator(tile).waitFor();
  await player.getByTestId('table-map').getByRole('group', { name: second + ' · ' }).waitFor();
  await gm.frameLocator('.soundtrack iframe').getByText('Тест встраивания YouTube').waitFor();
  const box = await music.boundingBox();
  assert(box && box.width >= 200 && box.height >= 200 && box.y + box.height <= gm.viewportSize()!.height);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.referer, new URL(gm.url()).origin + '/');
  const url = new URL(requests[0]!.url);
  assert.equal(url.pathname, '/embed/' + track);
  assert.equal(url.searchParams.get('autoplay'), '1');
  assert.equal(url.searchParams.get('playlist'), track);
  assert.equal(url.searchParams.get('start'), '62');
  assert.equal(url.searchParams.has('si'), false);
  await capture(gm, 'location-music');
  // A turn or a new scene staged behind the curtain must not reset the current video.
  await gm.getByText('Начать бой', { exact: true }).click();
  await tv.locator('.banner').waitFor();
  await gm.getByTestId('broadcast-curtain').click();
  await tv.getByTestId('intermission').waitFor();
  await library.click();
  await select(third);
  await gm.getByTestId('location-name').filter({ hasText: third }).waitFor();
  assert.equal(requests.length, 1);
  assert.equal(await music.getAttribute('src'), url.href);
  await gm.getByTestId('broadcast-curtain').click();
  await player.getByTestId('table-map').getByRole('group', { name: third + ' · ' }).waitFor();
  await gm.frameLocator('.soundtrack iframe[src*="abcdefghijk"]').getByText('Тест встраивания YouTube').waitFor();
  assert.equal(requests.length, 2);
  await gm.getByTitle('Остановить музыку').click();
  await music.waitFor({ state: 'detached' });
  await gm.getByText('Включить музыку').click();
  await gm.frameLocator('.soundtrack iframe').getByText('Тест встраивания YouTube').waitFor();
  await gm.getByTestId('location-music').click();
  await gm.getByTestId('location-music-clear').click();
  await save.click();
  await music.waitFor({ state: 'detached' });
  await library.click();
  await select(first);
  await tv.locator('[data-initiative-role=current]').getByText('Мира').waitFor();
  await player.getByTestId('table-map').getByRole('group', { name: first + ' · ' }).waitFor();
  assert.equal(requests.length, 3);
  assert(requests.every(request => request.gm));
  for (const page of [tv, ...players]) assert.equal(await page.locator('iframe').count(), 0);
}
