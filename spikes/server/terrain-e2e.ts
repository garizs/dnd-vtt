import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import sharp from 'sharp';
import { cols, coord, rows, type Cell } from '@vtt/shared/table/protocol.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { wallPaths } from '@vtt/shared/table/terrain.ts';
import { tapCell } from './actions-e2e.ts';
import { rehearseTable } from './party-fixture.ts';

const point = (x: number, y: number) => ({ x, y });
const name = 'Тайный проход.dd2vtt';
const cell = 64;

// The portal overlaps a continuous wall. Unless the import cuts the wall,
// opening this door will still leave the two halves of the map disconnected.
async function fixture() {
  const png = await sharp({ create: {
    width: cols * cell, height: rows * cell, channels: 3, background: '#344844',
  } }).png().toBuffer();
  const image = png.toString('base64');
  const buffer = Buffer.from(JSON.stringify({
    format: 0.3, image,
    resolution: { map_origin: point(0, 0), map_size: point(cols, rows), pixels_per_grid: cell },
    line_of_sight: [[point(5, 0), point(5, rows)]],
    portals: [{ bounds: [point(5, 4), point(5, 5)], closed: true }],
    lights: [{ position: point(14, 1), range: 3, color: 'FF3184AF' }],
  }));
  return { image, buffer };
}

await rehearseTable('terrain-e2e', async ({
  gm, sheet, phone, tv, master, owner, guest, display, mira, capture,
}) => {
  const pages = [gm, sheet, phone, tv];
  const audience = [owner, guest, display];
  const field = (id: string) => gm.getByTestId('terrain-' + id);
  const walls = (n: number, screens = pages) => Promise.all(screens.map(page =>
    page.getByTestId('terrain-layer').and(page.locator('[data-walls="' + n + '"]')).waitFor()));
  const position = (title: string) => Promise.all(pages.map(page => page.getByTitle(title).waitFor()));
  async function draw(from: Cell, to?: Cell) {
    const box = await gm.locator('.board').boundingBox();
    assert(box);
    const pixels = (p: Cell) => point(box.x + box.width * p.x / cols, box.y + box.height * p.y / rows);
    const start = pixels(from);
    if (!to) return gm.mouse.click(start.x, start.y);
    const end = pixels(to);
    await gm.mouse.move(start.x, start.y);
    await gm.mouse.down();
    await gm.mouse.move(end.x, end.y, { steps: 8 });
    await gm.mouse.up();
  }
  async function tap(page: Page, at: Cell) {
    await page.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
    await tapCell(page, at.x, at.y);
  }

  await position('Мира · C5');
  await position('Ивар · C6');
  for (const page of [sheet, phone]) await page.getByRole('button', { name: 'Вся карта' }).tap();
  const { image, buffer } = await fixture();
  const before = audience.map(c => c.received.length);
  await gm.getByTestId('map-file').setInputFiles({ name, buffer, mimeType: 'application/json' });
  await gm.getByText('Сетка из Universal VTT').waitFor();
  await gm.getByText('Поле 16 × 9').waitFor();
  assert.equal(await gm.getByTestId('calibration-cell').inputValue(), String(cell));
  assert.deepEqual(audience.map(c => c.received.length), before, 'Calibration must stay private');
  await gm.getByTestId('calibration-save').click();
  await walls(3);
  for (const page of pages) {
    // The sheet board has a shadow root and needs its own copy of the SVG styles.
    const door = page.locator('.terrain-ink .closed');
    assert(await door.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).stroke !== 'none'),
      'Unstyled door on ' + new URL(page.url()).pathname);
    await page.locator('.board').scrollIntoViewIfNeeded();
    await page.locator('.tile-layer img[src^="blob:"]').first().waitFor();
    if (page !== gm) assert.equal(await page.getByTestId('terrain-open').count(), 0);
  }
  const imported = master.latest().terrain?.walls;
  assert(imported && master.latest().terrainSource);
  assert.deepEqual(imported.find(w => w.kind === 'door'), {
    kind: 'door', from: point(5, 4), to: point(5, 5), closed: true,
  });
  await gm.keyboard.press('w');
  await field('aim').waitFor();
  await field('select').click();
  await draw(point(5, 4.5));
  await field('toggle').waitFor();
  await capture(gm, 'gm-door-1366');
  for (const [page, y] of [[sheet, 4], [phone, 5]] as const) {
    await tap(page, point(5, y));
    await page.locator('.preview.refused').getByText('Нет прохода к этой клетке.').waitFor();
    await page.locator('.board .spot.denied').waitFor();
    assert.equal(await page.getByRole('button', { name: /Переместить/ }).count(), 0);
  }
  await capture(sheet, 'sheet-closed-800');
  assert([owner, guest].every(c => !c.sent.some(cmd => cmd.type === 'move')));

  // Neither phone should need to reselect its destination after the door opens.
  await field('toggle').click();
  await sheet.getByText('Переместить · F5').waitFor();
  await phone.getByText('Переместить · F6').waitFor();
  await tv.locator('.terrain-ink .open').waitFor({ state: 'attached' });
  await field('toggle').filter({ hasText: 'Закрыть дверь' }).waitFor();
  assert.equal(master.latest().terrain?.walls.find(w => w.kind === 'door')?.closed, false);
  await capture(phone, 'phone-open-800');
  await phone.getByText('Переместить · F6').tap();
  await position('Ивар · F6');
  // PHB 2014 p. 192. No diagonal shortcuts around the ends of the doorway.
  const route = guest.sent.find(cmd => cmd.type === 'move')?.preview?.path.map(coord);
  assert(route && route.includes('E5') && route[route.indexOf('E5') + 1] === 'F5');
  await sheet.getByText('Переместить · F5').tap();
  await position('Мира · F5');
  assert.deepEqual(owner.sent.find(cmd => cmd.type === 'move')?.preview?.path.map(coord), ['C5', 'D5', 'E5', 'F5']);

  await field('wall').click();
  assert(await field('snap').isChecked());
  await draw(point(7.1, 1.1));
  await draw(point(7.1, 3.1));
  await walls(4);
  assert.deepEqual(master.latest().terrain?.walls.at(-1), { kind: 'wall', from: point(7, 1), to: point(7, 3) });
  await field('select').click();
  await draw(point(7, 2));
  await field('delete').click();
  await walls(3);
  // An unfinished polyline is local. Confirming and undoing it should each
  // affect both segments at once.
  await field('polyline').click();
  const edits = master.sent.length;
  for (const at of [point(7, 1), point(7, 3), point(9, 3)]) await draw(at);
  assert.equal(master.sent.length, edits);
  await field('finish').click();
  await walls(5);
  await field('undo').click();
  await walls(3);
  await field('brush').click();
  await field('radius-0').click();
  await field('paint').click();
  await draw(point(6.5, 4.5));
  for (const page of pages) await page.getByTestId('terrain-difficult').waitFor({ state: 'attached' });
  assert.equal(await field('strictness').inputValue(), 'block');
  await field('alternating').click();
  await field('alternating').and(gm.locator(':checked')).waitFor();
  await capture(gm, 'gm-brush-1366');
  await gm.keyboard.press('Escape');
  await field('editor').waitFor({ state: 'detached' });
  await gm.locator('.list .row').filter({ hasText: 'Мира' }).locator('.person').click();
  await gm.getByText('Передать ход', { exact: true }).click();
  const map = sheet.getByTestId('table-map');
  await map.getByText('Ваш ход').waitFor();
  await tv.locator('[data-initiative-role=current]').getByText('Мира').waitFor();
  assert(audience.every(c => c.latest().alternating));
  assert.deepEqual(revealedCells(owner.latest().ground?.difficult, { cols, rows }), new Set([4 * cols + 6]));

  // PHB 2014 pp. 190, 192. DMG 2014 pp. 251–252. The rough square costs
  // 10 ft, then two diagonals submitted separately must cost 5 and 10 ft.
  for (const [at, left] of [[point(6, 4), 20], [point(7, 3), 15], [point(8, 2), 5]] as const) {
    await tap(sheet, at);
    await map.getByText('Останется ' + left + ' фт').waitFor();
    if (left === 20) await capture(sheet, 'sheet-difficult-800');
    await map.getByText('Переместить · ' + coord(at)).tap();
    await position('Мира · ' + coord(at));
    await map.getByText(left + ' / 30 фт', { exact: true }).waitFor();
    assert.equal(master.latest().tokens.find(t => t.id === mira)?.movement?.spent, 30 - left);
  }
  await phone.getByTestId('ruler-open').tap();
  await tap(phone, point(6, 4));
  await tap(phone, point(8, 2));
  await phone.getByTestId('ruler-distance').filter({ hasText: /^15 фт$/ }).waitFor();
  await phone.getByTestId('ruler-close').tap();

  // Both sides of the new window and the entire brush stroke are under fog.
  // There must be no indication of a private edit, even in transient frames.
  await gm.getByTestId('fog-open').click();
  await gm.getByTestId('fog-hide').click();
  await gm.getByTestId('fog-rect').click();
  await draw(point(10.5, .5), point(14.5, 3.5));
  await gm.getByTestId('fog-apply').click();
  for (const page of pages) await page.getByTestId('fog-shared').waitFor();
  const hidden = audience.map(c => c.received.length);
  const publicMap = display.latest();
  await field('open').click();
  await field('window').click();
  await draw(point(12, 1), point(12, 3));
  await walls(4, [gm]);
  await field('brush').click();
  await field('radius-0').click();
  await field('paint').click();
  await draw(point(13.5, 1.5));
  await field('aim').and(gm.locator('[aria-disabled=false]')).waitFor();
  await field('close').click();
  await field('editor').waitFor({ state: 'detached' });
  const terrain = master.latest().terrain;
  assert(terrain && terrain.walls.at(-1)?.kind === 'window');
  assert.deepEqual(revealedCells(terrain.difficult, { cols, rows }), new Set([4 * cols + 6, cols + 13]));
  await walls(3, [sheet, phone, tv]);
  assert.deepEqual(audience.map(c => c.received.length), hidden);
  await tv.reload();
  await tv.getByTestId('fog-shared').waitFor();
  await walls(3, [tv]);
  assert.deepEqual(display.latest().ink, publicMap.ink);
  assert.deepEqual(display.latest().ground, publicMap.ground);
  await tv.locator('.tile-layer img[src^="blob:"]').first().waitFor();
  await capture(tv, 'tv-fog-1920');
  await gm.getByTestId('fog-open').click();
  await gm.getByTestId('fog-reveal-all').click();
  await gm.getByTestId('fog-apply').click();
  await walls(4);
  await tv.locator('.tile-layer img[src^="blob:"]').first().waitFor();
  await capture(tv, 'tv-revealed-1920');
  for (const client of audience) {
    assert.deepEqual(client.latest().ink, wallPaths(terrain.walls));
    assert.equal(client.latest().ground?.difficult, terrain.difficult);
  }
  await field('open').click();
  await field('reset').click();
  await field('confirm-reset').click();
  await walls(3);

  // Five feet remain. A direct step to H4 fits, but a detour through I4
  // needs explicit approval in warning mode (PHB 2014 p. 192).
  await tap(sheet, point(8, 3));
  await map.getByTestId('waypoint-add').tap();
  await map.getByText('Переместить · I4').waitFor();
  await tap(sheet, point(7, 3));
  await map.locator('.preview.refused').getByText('Не хватает 5 фт').waitFor();
  assert.equal(await map.getByTestId('move-confirm').count(), 0);
  await field('strictness').selectOption('warn');
  const exceed = map.getByText('Идти сверх лимита');
  await exceed.waitFor();
  const check = owner.sent.filter(c => c.type === 'checkRoute').at(-1);
  assert.deepEqual(check?.preview.path.map(coord), ['I3', 'I4', 'H4']);
  await position('Мира · I3');
  await capture(sheet, 'sheet-waypoint-800');
  await exceed.tap();
  await position('Мира · H4');
  const move = owner.sent.filter(c => c.type === 'move').at(-1);
  assert(move?.confirmRange);
  assert.deepEqual(move.waypoints, [point(8, 3)]);
  assert.deepEqual(move.preview?.path, check?.preview.path);
  await map.getByText('0 / 30 фт', { exact: true }).waitFor();

  // Warning mode permits spending extra movement, never crossing a closed door.
  await tap(sheet, point(4, 4));
  await map.getByText('Нет прохода к этой клетке.').waitFor();
  await field('strictness').selectOption('off');
  await map.getByText('Переместить · E5').waitFor();
  await field('strictness').selectOption('block');
  await map.getByText('Нет прохода к этой клетке.').waitFor();
  await position('Мира · H4');
  await field('close').click();
  await gm.getByTestId('map-reset').click();
  const warning = gm.getByTestId('map-change-warning');
  await warning.waitFor();
  assert.match(await warning.innerText(), /стены и проёмы/);
  await gm.keyboard.press('Escape');
  await warning.waitFor({ state: 'hidden' });
  await walls(3);
  assert.deepEqual(master.latest().terrain?.walls, imported);
  for (const client of audience) {
    assert.equal(client.latest().fog, undefined);
    assert.deepEqual(client.latest().ink, wallPaths(imported));
    assert.equal(client.latest().ground?.difficult, undefined);
    const wire = JSON.stringify(client.received);
    assert.doesNotMatch(wire, /"terrain"|"walls"|"terrainRevision"|"terrainSource"|"line_of_sight"|"lights"|FF3184AF/);
    assert(!wire.includes(name) && !wire.includes(image));
    assert(!client.sent.some(cmd => cmd.type === 'terrain'));
  }
  assert(!master.sent.some(cmd => cmd.type === 'move'));
});
console.log('Импорт, дверь, маршрут, правки мастера, трудная местность и туман проверены на четырёх экранах.');
