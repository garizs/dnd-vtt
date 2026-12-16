/** Run with node server/preload-e2e.ts against the already built client. */
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import type { FrameLocator, Page, Response } from 'playwright';
import sharp from 'sharp';
import { rehearseTable } from './party-fixture.ts';

const name = 'Янтарный зал';
const tilePath = '/api/table/tiles/';
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function observe(page: Page) {
  const requests: string[] = [];
  const tiles: Response[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/table/')) requests.push(path);
  });
  page.on('response', response => {
    if (new URL(response.url()).pathname.startsWith(tilePath)) tiles.push(response);
  });
  return { requests, tiles };
}

async function decoded(page: Page | FrameLocator, count: number) {
  const images = page.locator('.board > .tile-layer img[src^="blob:"]:not([style*="clip-path"])');
  await images.nth(count - 1).waitFor();
  await images.evaluateAll(items => Promise.all(items.map(item => {
    if (!('decode' in item) || typeof item.decode !== 'function') throw Error('Missing WebP tile');
    return item.decode();
  })));
  return images;
}

await rehearseTable('preload-e2e', async ({ gm, tv, phone, sheet, master, display, guest, owner, capture }) => {
  const audience = [tv, phone, sheet];
  const clients = [display, guest, owner];
  for (const page of audience) await page.getByTitle('Ивар · C6').waitFor();
  const wire = audience.map(observe);
  const counts = () => clients.map(c => c.received.length);
  const before = counts();
  const initial = master.latest().locationName!;
  const library = gm.getByTestId('locations-open');
  const row = (text: string) => gm.getByTestId('location-row').filter({ hasText: text });
  await library.click();
  await gm.getByTestId('location-new').click();
  await gm.getByTestId('location-name-input').fill(name);
  await gm.getByTestId('location-save').click();
  await gm.getByTestId('location-name').filter({ hasText: name }).waitFor();

  // 4k synthetic map. The GM fits the overview, the TV needs all four finer tiles.
  const buffer = await sharp({ create: { width: 4096, height: 2304, channels: 3, background: '#413737' } })
    .composite([{ input: { create: { width: 2200, height: 1400, channels: 3, background: '#ca984a' } } }])
    .jpeg().toBuffer();
  await gm.getByTestId('map-file').setInputFiles({ name: 'Зал 64x36.jpg', mimeType: 'image/jpeg', buffer });
  await gm.getByText('Поле 64 × 36').waitFor();
  await gm.getByTestId('calibration-save').click();
  await decoded(gm, 1);
  const scene = master.latest().locationId;
  await library.click();
  await row(initial).getByTestId('location-prepare').click();
  await gm.locator('.board > canvas').waitFor();
  const plan = master.latest().locations?.find(l => l.id === scene)?.preload;
  assert(plan && plan.tiles.length === 5);
  const commands = master.sent.length;
  const loads = observe(gm);
  await row(name).getByTestId('location-preload').click();
  await row(name).getByTestId('location-preload-status').filter({ hasText: 'Обзор готов' }).waitFor();
  assert.deepEqual(loads.requests, plan.tiles.map(t => tilePath + [plan.id, t.level, t.col, t.row].join('/')));
  assert.equal(loads.tiles.length, plan.tiles.length);
  for (const tile of loads.tiles) {
    assert.equal(tile.status(), 200);
    assert.equal(tile.headers()['content-type'], 'image/webp');
    assert.equal(tile.headers()['cache-control'], 'no-store');
  }
  const overview = digest(await loads.tiles[0]!.body());
  await capture(gm, 'gm-ready');
  await gm.keyboard.press('Escape');
  await gm.getByTestId('location-progress').filter({ hasText: 'Обзор готов · ' + name }).waitFor();
  assert.equal(master.sent.length, commands, 'Preload must not change the campaign');
  assert.equal(master.latest().locationName, initial);
  await library.click();
  assert.deepEqual(counts(), before, 'Private preparation generated a WebSocket frame');
  for (const [i, page] of audience.entries()) {
    assert.deepEqual(wire[i]!.requests, [], 'Private map download before reveal');
    assert.equal(clients[i]!.latest().locationName, initial);
    assert.equal(await page.locator('.tile-layer').count(), 0);
  }

  await row(name).getByTestId('location-row-show').click();
  const images = await decoded(gm, 1);
  const displayed = await images.first().evaluate(async image => {
    if (!('src' in image) || typeof image.src !== 'string') throw Error('Missing blob URL');
    const bytes = await (await fetch(image.src)).arrayBuffer();
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  });
  assert.equal(Buffer.from(displayed).toString('hex'), overview, 'GM must paint the preloaded WebP');
  for (const [i, page] of audience.entries()) {
    await decoded(page, page === tv ? 4 : 1);
    const view = clients[i]!.latest();
    assert.equal(view.locationId, scene);
    assert(view.art && !view.locations);
    const network = wire[i]!;
    assert(network.tiles.length && network.tiles.every(t => t.status() === 200));
    assert(network.requests.every(path => path.startsWith(tilePath + view.art!.id + '/')));
    assert(!JSON.stringify(clients[i]!.received).includes(plan.id));
  }
  assert.equal(loads.requests.length, plan.tiles.length, 'GM downloaded the map again at reveal');
  await capture(gm, 'gm-shown');

  // Only the TV credential can fetch the masked live scene while the GM edits another map.
  await gm.getByTestId('fog-open').click();
  await gm.getByTestId('fog-hide-all').click();
  await gm.getByTestId('fog-aim').click();
  const masked = tv.waitForResponse(r => r.status() === 200 && new URL(r.url()).pathname.startsWith(tilePath));
  await gm.getByTestId('fog-apply').click();
  const tvTile = await masked;
  await gm.getByTestId('fog-editor').waitFor({ state: 'detached' });
  await library.click();
  await row(initial).getByTestId('location-prepare').click();
  await gm.getByTestId('location-name').filter({ hasText: initial }).waitFor();
  await gm.keyboard.press('Escape');
  await gm.getByTestId('locations-dialog').waitFor({ state: 'detached' });
  const { live, displayKey } = master.latest();
  assert(displayKey && live?.art && live.art.id !== plan.id && live.locationId === scene);
  const prefix = tilePath + live.art.id + '/';
  assert(new URL(tvTile.url()).pathname.startsWith(prefix));
  const miniTile = gm.waitForResponse(r => r.status() === 200 && new URL(r.url()).pathname.startsWith(prefix));
  await gm.getByTestId('broadcast-pin').click();
  const tile = await miniTile;
  assert.equal(tile.status(), 200);
  assert((await tile.request().headerValue('authorization')) === 'Bearer ' + displayKey);
  // The scaled preview can choose a coarser tile than a full-sized TV.
  const bytes = await tile.body();
  const alpha = await sharp(bytes).extractChannel('alpha').raw().toBuffer();
  assert(alpha.includes(0) && alpha.includes(255), 'Expected both concealed and open squares');
  const matching = await tv.request.get(tile.url(), { headers: { Authorization: 'Bearer ' + displayKey } });
  assert.equal(matching.status(), 200);
  assert.equal(digest(bytes), digest(await matching.body()));
  const mini = gm.getByTestId('broadcast-mini-frame').contentFrame();
  await decoded(mini, 1);
  await capture(gm, 'gm-masked-live');
  await gm.getByTestId('broadcast-curtain').click();
  await mini.getByTestId('intermission').waitFor();
  assert.equal(await mini.locator('.tile-layer').count(), 0);
  assert.equal(master.latest().live, undefined);
  console.log('ГМ загрузил пять тайлов и показал обзор из памяти. До показа ТВ и оба телефона не получили данных.');
});
