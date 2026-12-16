import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import sharp from 'sharp';
import { fillFog, fogPath, paintFog } from '@vtt/shared/table/fog.ts';
import type { Command, Response } from '@vtt/shared/table/protocol.ts';
import type { MapClient } from './maps-e2e.ts';

const grid = { cols: 32, rows: 18 };
const from = { x: 2, y: 0 }, to = { x: 17, y: 3 };
const mask = paintFog(fillFog(grid, false), grid, { kind: 'rect', radius: 0, points: [from, to] }, true);

// Check actual WebP bytes before the browser paints its opaque SVG over them.
async function checkOverview(bytes: Buffer) {
  const { data, info } = await sharp(bytes).extractChannel('alpha').raw().toBuffer({ resolveWithObject: true });
  for (let y = 0; y < grid.rows; y++) for (let x = 0; x < grid.cols; x++) {
    const px = Math.floor((x + .5) * info.width / grid.cols);
    const py = Math.floor((y + .5) * info.height / grid.rows);
    const open = x >= from.x && x <= to.x && y >= from.y && y <= to.y;
    assert.equal(data[py * info.width + px], open ? 255 : 0, 'Phone tile at ' + x + ',' + y);
  }
}

export async function rehearseFog(master: MapClient, tv: MapClient, phone: MapClient, other: MapClient,
  capture: (page: Page, name: string) => Promise<void>) {
  const gm = master.page;
  const audience = [tv, phone, other];
  const start = audience.map(client => client.frames.length);
  const sent: Command[] = [];
  master.socket.on('framesent', ({ payload }) => sent.push(JSON.parse(payload.toString())));
  const editor = gm.getByTestId('fog-editor');
  const aim = gm.getByTestId('fog-aim');
  const apply = gm.getByTestId('fog-apply');
  const hidden = ['Гром · I5', 'Волк · M6', 'Вожак · N3'];
  const ids = await Promise.all(hidden.map(title => gm.getByTitle(title).getAttribute('data-id')));

  await gm.keyboard.press('f');
  await aim.click();
  assert(await apply.isEnabled());
  await gm.keyboard.press('Control+z');
  assert(await apply.isDisabled());
  await gm.getByTestId('fog-hide-all').click();
  await gm.keyboard.press('Escape');
  await editor.waitFor({ state: 'detached' });
  assert.equal(await gm.getByTestId('fog-shared').count(), 0);

  // C1:R4 includes Astrid, the guard and the manually hidden leader. Grom waits below it.
  await gm.getByTestId('fog-open').click();
  await gm.getByTestId('fog-hide-all').click();
  await gm.getByTestId('fog-rect').click();
  const box = (await aim.boundingBox())!;
  const point = ({ x, y }: typeof from) =>
    [box.x + (x + .5) * box.width / grid.cols, box.y + (y + .5) * box.height / grid.rows] as const;
  await gm.mouse.move(...point(from));
  await gm.mouse.down();
  await gm.mouse.move(...point(to), { steps: 9 });
  await gm.mouse.up();
  await editor.getByText('64 из 576').waitFor();
  await capture(gm, 'gm-fog');
  assert.equal(sent.length, 0, 'Drafting and cancelling must be local');
  for (const [i, { page, frames, tiles }] of audience.entries()) {
    assert.equal(frames.length, start[i]);
    assert.equal(tiles.length, 0);
    await page.getByTitle('Волк · M6').waitFor();
  }

  // The TV requests four columns by two rows of 1024px tiles. Only the first two intersect C1:R4.
  const expected = ['0/0', '1/0', '2/0', '3/0', '0/1', '1/1', '2/1', '3/1'];
  const responses = expected.map(key => tv.page.waitForResponse('**/api/table/tiles/*/0/' + key));
  await Promise.all([...responses, apply.click()]);
  await editor.waitFor({ state: 'detached' });
  assert.deepEqual(sent.map(cmd => cmd.type === 'fog' && cmd.mask), [mask]);
  for (const title of hidden) await gm.getByTitle(title).waitFor();
  await other.page.getByText('Миниатюра в тумане').waitFor();
  assert.equal(await other.page.locator('.board').count(), 0);
  await capture(other.page, 'phone-fog-waiting');
  for (const { page } of [tv, phone]) {
    const layer = page.getByTestId('fog-shared');
    await layer.waitFor();
    assert.equal(await layer.locator('path').getAttribute('d'), fogPath(mask, grid));
    await page.getByTitle('Астрид · I4').waitFor();
    await page.getByTitle('Дозорный · J4').waitFor();
    for (const title of hidden) assert.equal(await page.getByTitle(title).count(), 0);
    const images = page.locator('.tile-layer img');
    const count = page === tv.page ? 2 : 1;
    await images.nth(count - 1).waitFor();
    assert.equal(await images.count(), count);
    await capture(page, page === tv.page ? 'tv-fog' : 'phone-fog');
  }
  for (const [i, client] of audience.entries()) {
    const updates = client.frames.slice(start[i]);
    assert.equal(updates.length, 1);
    const raw = updates[0]!;
    assert(!ids.some(id => id && raw.includes(id)));
    assert.doesNotMatch(raw, /Гром|Волк|Вожак|fogRevision/);
    const message: Response = JSON.parse(raw);
    assert(message.type === 'view');
    if (client === other) {
      assert(message.view.fogged && !message.view.art && !message.view.tokens.length);
      assert.equal(client.tiles.length, 0);
    } else assert.equal(message.view.fog, mask);
  }
  assert.equal(tv.tiles.length, expected.length);
  for (const [index, response] of (await Promise.all(responses)).entries()) {
    assert.equal(response.status(), index < 2 ? 200 : 404);
    if (index >= 2) assert.equal((await response.body()).length, 0);
  }
  assert.equal(phone.tiles.length, 1);
  await checkOverview(await phone.tiles[0]!.body());

  await gm.keyboard.press('f');
  await gm.getByTestId('fog-reveal-all').click();
  await apply.click();
  await editor.waitFor({ state: 'detached' });
  assert.deepEqual(sent.map(cmd => cmd.type === 'fog' && cmd.mask), [mask, null]);
  for (const { page } of audience) {
    await page.getByTitle('Гром · I5').waitFor();
    await page.getByTitle('Волк · M6').waitFor();
    assert.equal(await page.getByTitle('Вожак · N3').count(), 0);
    assert.equal(await page.getByTestId('fog-shared').count(), 0);
    await page.locator('.tile-layer img').nth(page === tv.page ? 7 : 0).waitFor();
  }
}
