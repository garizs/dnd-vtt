/** Run after lab:build. Optional --shots <directory> writes redacted evidence outside .data/. */
import { strict as assert } from 'node:assert';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Page } from 'playwright';
import sharp from 'sharp';
import { cols, coord, rows, type Cell } from '@vtt/shared/table/protocol.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { tapCell } from './actions-e2e.ts';
import { rehearseTable } from './party-fixture.ts';
import { args, DATA } from './paths.ts';

const point = (x: number, y: number): Cell => ({ x, y });
const center = ({ x, y }: Cell) => point(x + .5, y + .5);
type Route = { path: Cell[]; cost: number };
const target = args().shots;
const folder = typeof target === 'string' ? resolve(target) : resolve(DATA, 'relief-e2e');
const name = 'Поляна над дорогой.dd2vtt';
const C5 = point(2, 4), D5 = point(3, 4), C6 = point(2, 5), D6 = point(3, 5);
const C4 = point(2, 3), D4 = point(3, 3);
const forest = point(7, 4), clearing = point(6, 4);
const steep = point(7, 5), hill = point(6, 5);

// The drawing is a synthetic, deterministic UVTT test fixture. The file has no
// obstacles, terrain or embedded elevations. Every edge is drawn by the GM.
async function fixture() {
  const cell = 80;
  const repeat = (n: number, render: (i: number) => string) => Array.from({ length: n }, (_, i) => render(i)).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * cell}" height="${rows * cell}" viewBox="0 0 1280 720">
    <defs>
      <radialGradient id="grass" cx=".4" cy=".5" r=".7">
        <stop stop-color="#9ca55c"/><stop offset="1" stop-color="#265750"/>
      </radialGradient>
      <g id="fir" stroke="#243f36" stroke-width="3" stroke-linejoin="round">
        <ellipse cy="5" rx="25" ry="15" fill="#1c3432" opacity=".5"/>
        <path d="M-2 3v12h5V0" fill="#775842"/>
        <path d="M0-60l-18 25 7-1-13 22 9-2L-29 4 0-1 27 4 14-16l10 2-15-23 9 2Z" fill="#306456"/>
        <path d="M0-57L-13-37l8-2-13 20 9-2L-23 0 0-4Z" stroke="none" fill="#62925e"/>
      </g>
    </defs>
    <rect width="1280" height="720" fill="url(#grass)"/>
    <path d="M104-40C170 94 212 185 181 339S82 539 166 770" stroke="#725538" stroke-width="105" opacity=".34" fill="none"/>
    <path d="M104-40C170 94 212 185 181 339S82 539 166 770" stroke="#ccac73" stroke-width="88" fill="none"/>
    <path d="M224 0L248 135 222 256 244 401 220 507 232 615 208 720" fill="none" stroke="#303530" stroke-width="34"/>
    ${repeat(28, i => `<path transform="translate(${222 + Math.round(7 * Math.sin(i * .73))} ${26 * i})"
      d="M0-3l10-6 24 5 2 16-17 20-24-6Z" stroke="#423e36" stroke-width="3" fill="#847563"/>
      <path d="M239 ${26*i+15}l8-8 9 1" stroke="#c6ac80" fill="none" stroke-width="4"/>`)}
    ${repeat(7, i => `<rect x="${197+11*i}" y="251" width="12" height="58" fill="#c4ad8c" stroke="#524c44" stroke-width="2"/>`)}
    ${repeat(740, i => `<path d="M${(i*579)%1280} ${(i*733)%720}l5 1 3-4" stroke="${i%3 ? '#d4bc7c' : '#2d5139'}" stroke-width="2" opacity=".36" fill="none"/>`)}
    ${repeat(144, i => {
      const x = (i * 541) % 1280, y = (i * 317) % 720;
      return x < 62 || x > 815 || x > 270 && (y < 168 || y > 607)
        ? `<use href="#fir" transform="translate(${x} ${y}) scale(${.7 + i % 5 * .14})"/>` : '';
    })}
  </svg>`;
  const image = (await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64');
  const buffer = Buffer.from(JSON.stringify({
    format: .3, image, resolution: { map_origin: point(0, 0), map_size: point(cols, rows), pixels_per_grid: cell },
    line_of_sight: [], portals: [], lights: [],
  }));
  return { name, mimeType: 'application/json', buffer };
}

// The printed grid has 28 px spacing and offsets (7,11). There are two
// full printed squares of margin on each edge and a legend inside the map.
async function framedMap() {
  const vertical = Array.from({ length: 37 }, (_, i) => 'M' + (63 + 28 * i) + ' 67v728').join('');
  const horizontal = Array.from({ length: 27 }, (_, i) => 'M63 ' + (67 + 28 * i) + 'h1008').join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1138" height="862">
    <rect width="1138" height="862" fill="#302627"/>
    <text x="569" y="42" font-family="Georgia,serif" text-anchor="middle" font-size="25" fill="#edd395">Северный брод</text>
    <rect x="63" y="67" width="1008" height="728" fill="#63866b"/>
    <clipPath id="land"><rect x="63" y="67" width="1008" height="728"/></clipPath>
    <g clip-path="url(#land)">
      <path d="M0 320Q345 220 647 444T1138 582" fill="none" stroke="#34596b" stroke-width="117"/>
      <path d="M472 0Q357 211 419 440T598 862" fill="none" stroke="#bc9c67" stroke-width="43"/>
    </g>
    <path d="${vertical}${horizontal}" stroke="#172929" stroke-width="2"/>
    <rect x="875" y="123" width="168" height="112" fill="#f3dfad"/>
    <path d="M897 165h27" stroke="#34596b" stroke-width="10"/>
    <path d="M897 196h27" stroke="#bc9c67" stroke-width="10"/>
    <text x="935" y="170" font-size="18">Река</text>
    <text x="935" y="201" font-size="18">Дорога</text>
  </svg>`;
  return { name: 'Брод.png', mimeType: 'image/png', buffer: await sharp(Buffer.from(svg)).png().toBuffer() };
}

await rehearseTable(folder, async ({
  gm, sheet, phone, tv, master, owner, guest, display, mira, ivar, capture,
}) => {
  const pages = [gm, sheet, phone, tv];
  const audience = [owner, guest, display];
  const field = (id: string) => gm.getByTestId('relief-' + id);
  const campaign = (id: string) => gm.getByTestId('campaign-' + id);
  const changes = () => master.sent.filter(c => c.type === 'terrain' && c.change.kind === 'relief');
  const frames = () => audience.map(c => c.received.length);
  const movement = (id: string) => master.latest().tokens.find(t => t.id === id)!.movement!;
  const position = (title: string) => Promise.all(pages.map(page => page.getByTitle(title).waitFor()));
  const summary: { name: string; path: string[]; cost: number | null }[] = [];
  const libraryErrors: string[] = [];
  const overlays: { role: string; width: number; height: number }[] = [];
  async function draw(from: Cell, ...path: Cell[]) {
    const board = gm.locator('.board');
    await board.scrollIntoViewIfNeeded();
    const box = await board.boundingBox();
    assert(box);
    const grid = master.latest().grid ?? { cols, rows };
    const at = (p: Cell) => point(box.x + box.width * p.x / grid.cols, box.y + box.height * p.y / grid.rows);
    const start = at(from);
    if (!path.length) return gm.mouse.click(start.x, start.y);
    await gm.mouse.move(start.x, start.y);
    await gm.mouse.down();
    for (const to of path) {
      const end = at(to);
      await gm.mouse.move(end.x, end.y, { steps: 10 });
    }
    await gm.mouse.up();
  }
  async function edge(kind: string, from: Cell, to: Cell) {
    if (!(await field(kind).isVisible())) {
      if (await field('back').isVisible()) await field('back').click();
      await field('tab-edge').click();
    }
    await field(kind).click();
    await draw(from, to);
  }
  async function height(value: number, first: Cell, last: Cell) {
    await field('rect').click();
    await field('height').fill(String(value));
    await draw(center(first), center(last));
  }
  async function apply() {
    const n = changes().length;
    const before = master.latest().terrainRevision;
    await field('apply').click();
    await field('apply').waitFor({ state: 'detached' });
    // The editor closes on ACK, before the separate WebSocket view can arrive.
    const until = performance.now() + 8000;
    while (master.latest().terrainRevision === before && performance.now() < until) await delay(20);
    assert.equal(changes().length, n + 1, 'Все правки должны применяться одной командой');
    assert.notEqual(master.latest().terrainRevision, before);
    assert(master.latest().terrain?.relief);
    return master.latest().terrain!.relief!;
  }
  async function trial(title: string, start: Cell, end: Cell, cost: number | null, size = 1) {
    await field('check').click();
    await field('size').selectOption(String(size));
    await draw(center(start));
    await draw(center(end));
    const result = field('result');
    await result.waitFor();
    const actual = await result.getAttribute('data-cost');
    assert.equal(actual, String(cost ?? 'none'), title + ' · ' + await result.innerText());
    const path: Cell[] = JSON.parse(await result.getAttribute('data-path') || '[]');
    if (cost !== null) {
      assert.deepEqual(path[0], start);
      assert.deepEqual(path.at(-1), end);
    }
    summary.push({ name: title, path: path.map(coord), cost });
    return { path, cost: cost ?? 0 };
  }
  async function choose(page: Page, at: Cell) {
    await page.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
    await tapCell(page, at.x, at.y);
    await page.locator('.route-preview strong').filter({ hasText: '→ ' + coord(at) }).waitFor();
  }
  async function preview(page: Page, route: Route) {
    // Compare the actual on-map line as well as the number on the button row.
    const line = page.locator('.board .path polyline');
    const points = route.path.map(({ x, y }) => (x + .5) * 100 + ',' + (y + .5) * 100).join(' ');
    await page.locator('.route-preview strong').filter({ hasText: ' · ' + route.cost + ' фт' }).waitFor();
    await line.first().waitFor({ state: 'attached' });
    for (const part of await line.all()) assert.equal(await part.getAttribute('points'), points);
    await page.getByTestId('move-confirm').waitFor();
  }
  async function checkOverlay(page: Page, role: string) {
    // The sheet renders the board in a shadow root. An SVG with the right
    // paths but without the board stylesheet can occupy a single square.
    const ink = page.getByTestId('relief-ink');
    await ink.waitFor();
    const [layer, board] = await Promise.all([ink.boundingBox(), page.locator('.board').boundingBox()]);
    assert(layer && board);
    assert(layer.height > 100 && Math.abs(layer.width - board.width) <= 2 && Math.abs(layer.height - board.height) <= 2,
      role + ' · слой рельефа не совпадает с полем ' + JSON.stringify({ layer, board }));
    assert.equal(await ink.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).pointerEvents), 'none');
    overlays.push({ role, width: layer.width, height: layer.height });
  }
  async function commit(page: Page, route: Route) {
    const player = page === sheet ? owner : guest;
    const id = page === sheet ? mira : ivar;
    const character = page === sheet ? 'Мира' : 'Ивар';
    const start = display.views.length;
    const spent = movement(id).spent;
    const mine = master.latest().turn === id;
    await preview(page, route);
    await page.getByTestId('move-confirm').tap();
    await position(character + ' · ' + coord(route.path.at(-1)!));
    const move = player.sent.filter(c => c.type === 'move').at(-1);
    assert(move?.preview);
    assert.deepEqual(move.preview.path, route.path);
    assert.equal(move.preview.cost, route.cost);
    const trail = display.views.slice(start).find(v => v.trail?.token === id)?.trail;
    assert.deepEqual(trail?.path, route.path, 'Сервер подтвердил другой маршрут');
    if (mine) assert.equal(movement(id).spent, spent + route.cost);
  }

  await gm.setViewportSize({ width: 1536, height: 900 });
  await position('Мира · C5');
  await position('Ивар · C6');
  for (const page of [sheet, phone]) await page.getByRole('button', { name: 'Вся карта' }).tap();
  await gm.getByTestId('map-file').setInputFiles(await fixture());
  await gm.getByText('Сетка из Universal VTT').waitFor();
  await gm.getByText('Поле 16 × 9').waitFor();
  await gm.getByTestId('calibration-save').click();
  for (const page of pages) {
    await page.locator('.tile-layer img[src^="blob:"]').first().waitFor();
    if (page !== gm) assert.equal(await page.getByTestId('relief-open').count(), 0);
  }
  assert.equal(master.latest().terrain?.relief, undefined);

  // Editing is a private transaction, including a whole perimeter, changing
  // only one section, erasing the zone and cancelling accidental flooding.
  const pristine = frames();
  await field('open').click();
  await field('height').fill('-10');
  await field('polygon').click();
  await draw(point(4, 2), point(8, 2), point(8, 6), point(4, 6), point(4, 2));
  await field('accept').click();
  const freehand = await gm.locator('.relief-ink .zone-rim.low').getAttribute('d');
  assert(freehand);
  await gm.keyboard.press('Control+z');
  await gm.locator('.relief-ink .zone-rim.low').waitFor({ state: 'detached' });
  for (const p of [point(4, 2), point(8, 2), point(8, 6), point(4, 6), point(4, 2)]) await draw(p);
  await field('accept').click();
  assert.equal(await gm.locator('.relief-ink .zone-rim.low').getAttribute('d'), freehand);
  await gm.locator('.relief-ink [data-height="-10"]').waitFor();
  await field('fill').click();
  await field('height').fill('15');
  await draw(center(point(4, 3)));
  await field('editor').getByText(/Заливка затронет клеток — 16/).waitFor();
  await field('accept').click();
  await gm.locator('.relief-ink [data-height="15"]').waitFor();
  await gm.keyboard.press('Control+z');
  await gm.locator('.relief-ink [data-height="-10"]').waitFor();
  await draw(center(point(1, 1)));
  await field('editor').getByText(/Область выходит к краю карты/).waitFor();
  await capture(gm, 'gm-flood-warning');
  await field('decline').click();
  await field('tab-edge').click();
  await field('cliff').click();
  await field('perimeter').check();
  await draw(center(point(5, 3)));
  await field('perimeter').uncheck();
  await field('passage').click();
  await field('direction').selectOption('ask');
  await draw(point(4, 3), point(4, 4));
  await trial('До разрешения мастера проход закрыт', point(3, 3), point(4, 3), null);
  await field('back').click();
  await field('passage').click();
  await draw(point(4, 3), point(4, 4));
  await trial('Мастер открыл проход', point(3, 3), point(4, 3), 5);
  await field('back').click();
  await field('tab-height').click();
  await field('erase').click();
  await draw(center(point(4, 3)));
  await field('editor').getByText(/Проход D4–E4/).waitFor();
  await field('removed').waitFor({ state: 'attached' });
  await capture(gm, 'gm-remove-warning');
  await field('accept').click();
  await gm.locator('.relief-ink [data-edge="pass"]').waitFor({ state: 'detached' });
  await gm.keyboard.press('Control+z');
  await gm.locator('.relief-ink [data-edge="pass"]').waitFor({ state: 'attached' });
  await gm.keyboard.press('Escape');
  await field('editor').waitFor({ state: 'detached' });
  assert.deepEqual(frames(), pristine);
  assert.equal(changes().length, 0);
  assert.equal(await field('saved').count(), 0);

  // PHB 2014 p. 192. All expectations here use the default 5 ft square
  // diagonal. Each extra detour is an explicit map constraint (docs/terrain.md).
  await choose(sheet, D5);
  await choose(phone, D6);
  await field('open').click();
  const flat = await trial('Плоская карта', C5, D5, 5);
  await preview(sheet, flat);
  await field('close').click();
  const before = frames();
  await field('open').click();
  await field('ledge').click();
  await draw(point(3, 3), point(3, 7));
  await gm.keyboard.press('Escape');
  await field('apply').waitFor({ state: 'detached' });
  assert.equal(changes().length, 0, 'Esc не должен сохранить черновик');
  await field('open').click();
  await field('ledge').click();
  await draw(point(3, 3), point(3, 7));
  const detour = await trial('Уступ со стороны дороги', C5, D5, 25);
  assert.deepEqual(detour.path.map(coord), ['C5', 'C4', 'C3', 'D3', 'D4', 'D5']);
  await capture(gm, 'gm-ledge');
  await trial('Срезание угла закрыто', C5, D4, 20);
  const other = await trial('Обход с юга', C6, D6, 25);
  assert.deepEqual(frames(), before, 'Предпросмотр должен оставаться у мастера');
  await preview(sheet, flat);
  const quick = await apply();
  assert.equal(Object.values(quick.edges).filter(kind => kind === 'ledge').length, 4);
  assert.deepEqual(quick.heights, {});
  await preview(sheet, detour);
  await preview(phone, other);
  await sheet.getByTestId('relief-note').filter({ hasText: 'Уступ' }).waitFor();
  await phone.getByTestId('relief-note').filter({ hasText: 'Уступ' }).waitFor();
  await checkOverlay(sheet, 'Лист');
  await checkOverlay(phone, 'Быстрый вход');
  assert.equal(await tv.getByTestId('relief-ink').count(), 0);
  await capture(sheet, 'sheet-detour');
  await capture(phone, 'phone-detour');
  await commit(phone, other);
  await choose(phone, C6);
  await commit(phone, { path: [...other.path].reverse(), cost: other.cost });
  assert(!master.sent.some(c => c.type === 'move'));

  await gm.getByTestId('terrain-open').click();
  for (const key of ['brush', 'radius-0', 'paint']) await gm.getByTestId('terrain-' + key).click();
  await draw(center(hill));
  await gm.getByTestId('terrain-difficult').waitFor({ state: 'attached' });
  await gm.getByTestId('terrain-close').click();
  const difficult = master.latest().terrain?.difficult;
  assert.deepEqual(revealedCells(difficult, { cols, rows }), new Set([hill.y * cols + hill.x]));

  // The detour still on the phone must disappear when the GM closes
  // both ends. Starting combat makes the zero-expenditure assertion meaningful.
  await gm.locator('.list .row').filter({ hasText: 'Мира' }).locator('.person').click();
  await gm.getByText('Передать ход', { exact: true }).click();
  await sheet.getByText('Ваш ход', { exact: true }).waitFor();
  await tv.locator('[data-initiative-role=current]').getByText('Мира').waitFor();
  if (!await sheet.locator('.route-preview').count()) await choose(sheet, D5);
  await preview(sheet, detour);
  const initialSpent = movement(mira).spent;
  const button = await field('open').boundingBox();
  const quickStart = performance.now();
  await field('open').click();
  await field('ledge').click();
  await draw(point(3, .06), point(3, 3));
  const firstLineMs = Math.round(performance.now() - quickStart);
  await draw(point(3, 7), point(3, rows - .06));
  await trial('Закрыты оба обхода во время хода', C5, D5, null);
  const quickMs = Math.round(performance.now() - quickStart);
  await capture(gm, 'gm-combat-ledges');
  const sealed = await apply();
  await field('saved').filter({ hasText: 'Рельеф сохранён' }).waitFor();
  assert.deepEqual(await field('open').boundingBox(), button);
  await capture(gm, 'gm-saved');
  assert.equal(Object.keys(sealed.edges).length, rows);
  assert.deepEqual(sealed.heights, {});
  await sheet.locator('.route-preview.refused').waitFor();
  assert.equal(movement(mira).spent, initialSpent);
  assert.equal(master.latest().turn, mira);
  await field('open').click();
  assert.equal(await field('saved').count(), 0);
  await height(10, point(3, 2), point(6, 6));
  await height(10, point(3, 2), point(6, 6));
  await field('erase').click();
  await draw(center(hill));
  await gm.keyboard.press('Control+z');
  await field('redo').click();
  await field('undo').click();
  await edge('cliff', point(3, .06), point(3, rows - .06));
  await edge('gentle', point(7, 2), point(7, 5));
  await edge('steep', point(7, 5), point(7, 7));
  await field('passage').click();
  await field('direction').selectOption('forward');
  await draw(point(4, 7), point(5, 7));
  await field('field').click();
  await gm.locator('details.relief-board > summary').click();
  await field('bounds').click();
  await draw(center(point(1, 1)), center(point(14, 7)));
  await field('exclude').click();
  await draw(center(C5), center(C6));
  await field('editor').getByRole('alert').filter({ hasText: 'Вне поля' }).waitFor();
  assert(await field('apply').isDisabled());
  await field('undo').click();
  await draw(center(point(8, 1)), center(point(9, 2)));
  await trial('Внешняя граница', point(7, 2), point(7, 0), null);
  await trial('Исключённая область', point(7, 2), point(8, 2), null);
  await trial('Прямой переход через скалу закрыт', C5, D5, null);
  await trial('Проход по направлению', point(4, 6), point(4, 7), 5);
  await trial('Обход при движении против направления', point(4, 7), point(4, 6), 15);
  await trial('Плавный склон из леса', forest, clearing, 5);
  await trial('Крутой склон', hill, steep, 10);
  // PHB 2014 pp. 190–191. Difficult ground + steep transition are paid once.
  await trial('Крутой склон поверх трудной местности', steep, hill, 10);
  const blocked = await apply();
  assert.equal(blocked.heights['6,5'], 10, 'Ластик и отмена должны вернуть высоту без удвоения');
  assert.equal(Object.keys(blocked.heights).length, 20);
  assert.equal(blocked.edges['4,6,S'], 'forward');
  assert.equal(blocked.edges['6,4,E'], 'gentle');
  assert.equal(blocked.edges['6,5,E'], 'steep');
  assert.equal(blocked.edges['2,4,E'], 'cliff');
  assert.deepEqual(blocked.bounds, { x: 1, y: 1, width: 14, height: 7 });
  assert.equal(Object.keys(blocked.excluded!).length, 4);
  assert.equal(master.latest().terrain?.difficult, difficult);
  await sheet.locator('.route-preview.refused').waitFor();
  assert.equal(owner.latest().ground?.relief?.bounds, undefined);
  assert.equal(owner.latest().ground?.relief?.excluded?.['7,0'], true);
  assert.equal(owner.latest().ground?.relief?.excluded?.['8,2'], true);
  assert.equal(await sheet.getByTestId('move-confirm').count(), 0);
  assert(!owner.sent.some(c => c.type === 'move'));
  assert.equal(movement(mira).spent, initialSpent);
  await position('Мира · C5');
  await capture(sheet, 'sheet-no-path');

  await field('open').click();
  await edge('stairs', point(3, 3), point(3, 4));
  await field('field').click();
  await field('show').check();
  await trial('Лестница в одну клетку', C4, D4, 5);
  await trial('Широкая фигура не помещается на лестнице', point(1, 2), point(3, 2), null, 2);
  const stairs = await trial('Путь по лестнице', C5, D5, 15);
  assert.deepEqual(stairs.path.map(coord), ['C5', 'C4', 'D4', 'D5']);
  await field('view').selectOption(mira);
  await draw(center(D5));
  await field('result').filter({ hasText: 'Доступно 30 фт' }).waitFor();
  assert.deepEqual(JSON.parse((await field('result').getAttribute('data-path'))!), stairs.path);
  assert.equal(movement(mira).spent, initialSpent);
  await field('result').scrollIntoViewIfNeeded();
  await capture(gm, 'gm-stairs');
  const opened = await apply();
  assert.equal(opened.edges['2,3,E'], 'stairs');
  assert.equal(opened.show, true);
  await preview(sheet, stairs);
  await sheet.getByText('Останется 15 фт').waitFor();
  await capture(sheet, 'sheet-stairs');
  // Last crossing closed while the player is looking at the preview.
  // The server also receives a stale command in relief-integration.test.ts.
  await field('open').click();
  await edge('cliff', point(3, 3), point(3, 4));
  await trial('Удалён последний проход', C5, D5, null);
  await apply();
  await sheet.locator('.route-preview.refused').waitFor();
  assert.equal(await sheet.getByTestId('move-confirm').count(), 0);
  await position('Мира · C5');
  assert(!owner.sent.some(c => c.type === 'move'));
  assert.equal(movement(mira).spent, initialSpent);
  await capture(sheet, 'sheet-closed-stairs');
  await field('open').click();
  await edge('stairs', point(3, 3), point(3, 4));
  assert.deepEqual(await trial('Проход открыт заново', C5, D5, 15), stairs);
  await apply();
  await commit(sheet, stairs);
  await sheet.getByText('15 / 30 фт', { exact: true }).waitFor();
  await checkOverlay(tv, 'ТВ');
  await capture(tv, 'tv-plateau');
  await field('open').click();
  const viaForest = await trial('От лестницы к лесу', D5, clearing, 15);
  await field('close').click();
  await choose(sheet, clearing);
  await commit(sheet, viaForest);
  await sheet.getByText('0 / 30 фт', { exact: true }).waitFor();

  async function passTo(name: string, page: Page) {
    await gm.locator('.list .row').filter({ hasText: name }).locator('.person').click();
    await gm.getByText('Передать ход', { exact: true }).click();
    await page.getByText('Ваш ход', { exact: true }).waitFor();
    await tv.locator('[data-initiative-role=current]').getByText(name).waitFor();
  }
  await passTo('Ивар', phone);
  await field('open').click();
  const ivarStairs = await trial('Второй игрок на лестнице', C6, D6, 25);
  await field('close').click();
  await choose(phone, D6);
  await commit(phone, ivarStairs);

  await passTo('Мира', sheet);
  for (const target of [point(8, 2), point(7, 0)]) {
    await choose(sheet, target);
    await sheet.locator('.route-preview.refused').waitFor();
    assert.equal(await sheet.getByTestId('move-confirm').count(), 0);
    assert.equal(await sheet.locator('.board .path polyline').count(), 0);
    assert.equal(movement(mira).spent, 0);
  }
  for (const [title, start, end, cost] of [
    ['Из поляны в лес', clearing, forest, 5], ['Из леса на поляну', forest, clearing, 5],
    ['Трудная местность', clearing, hill, 10], ['Спуск по крутому склону', hill, steep, 10],
  ] as const) {
    await field('open').click();
    const planned = await trial(title, start, end, cost);
    await field('close').click();
    await choose(sheet, end);
    await commit(sheet, planned);
  }
  await sheet.getByText('0 / 30 фт', { exact: true }).waitFor();

  // The GM inspector must render the same personal shadow as each phone,
  // even where the other observer contributes new cells to the TV.
  const light = gm.getByTestId('lighting-panel');
  await light.locator('summary').click();
  await gm.getByTestId('lighting-dark').click();
  for (const page of [sheet, phone, tv]) await page.getByTestId('sight-layer').waitFor();
  const shadow = (page: Page) => page.getByTestId('sight-layer').locator('path').last().getAttribute('d');
  const darkTV = await shadow(tv);
  await field('open').click();
  await field('player').click();
  for (const [id, page] of [[mira, sheet], [ivar, phone]] as const) {
    await field('view').selectOption(id);
    const own = await shadow(page);
    assert(own && own !== darkTV);
    assert.equal(await shadow(gm), own);
    assert.equal(await gm.locator('.workspace .board .piece').count(), 1);
  }
  await capture(gm, 'gm-personal-light');
  await field('close').click();
  if (!await gm.getByTestId('lighting-bright').isVisible()) await light.locator('summary').click();
  await gm.getByTestId('lighting-bright').click();
  for (const page of [sheet, phone, tv]) await page.getByTestId('sight-layer').waitFor({ state: 'detached' });

  // Fog hides both sides of the new passage. Inspect every frame, including
  // those produced while a player and the TV are reconnecting.
  await gm.getByTestId('fog-open').click();
  await gm.getByTestId('fog-hide').click();
  await gm.getByTestId('fog-rect').click();
  await draw(point(10.5, .5), point(14.5, 3.5));
  await gm.getByTestId('fog-apply').click();
  for (const page of pages) await page.getByTestId('fog-shared').waitFor();
  const hidden = frames();
  const prior = audience.map(c => c.latest().ground);
  await field('open').click();
  await height(-35, point(12, 1), point(12, 2));
  await edge('stairs', point(13, 1), point(13, 3));
  const stored = await apply();
  assert.equal(stored.heights['12,1'], -35);
  assert.equal(stored.edges['12,1,E'], 'stairs');
  const hiddenEditFrames = frames().reduce((sum, n, i) => sum + n - hidden[i]!, 0);
  assert.deepEqual(frames(), hidden, 'Приватная правка рельефа выдала событие клиенту');
  await tv.reload();
  await tv.getByTestId('fog-shared').waitFor();
  await phone.reload();
  await phone.getByTestId('fog-shared').waitFor();
  await phone.getByTitle('Ивар · D6').waitFor();
  assert.equal(guest.latest().self, ivar);
  assert.deepEqual(audience.map(c => c.latest().ground), prior);
  for (const [index, client] of audience.entries()) {
    const wire = JSON.stringify(client.received.slice(hidden[index]!));
    assert.doesNotMatch(wire, /"12,[12](?:,E)?"/, 'Скрытое ребро или высота видны после переподключения');
  }
  await capture(tv, 'tv-fog');
  await gm.getByTestId('fog-open').click();
  await gm.getByTestId('fog-reveal-all').click();
  await gm.getByTestId('fog-apply').click();
  for (const page of pages) await page.getByTestId('fog-shared').waitFor({ state: 'detached' });
  for (const client of audience) {
    const publicMap = client.latest().ground?.relief;
    assert.equal(publicMap?.heights['12,1'], -35);
    assert.equal(publicMap?.edges['12,1,E'], 'stairs');
    const wire = JSON.stringify(client.received);
    assert.doesNotMatch(wire, /"terrain"|"terrainRevision"|"quick"|"terrainSource"|"line_of_sight"|"gmKey"|"heroMasks"|"heroSight"/);
    assert(!wire.includes(name));
    assert(!client.sent.some(c => c.type === 'terrain'));
  }
  assert.equal(master.sent.filter(c => c.type === 'move').length, 0);
  await field('open').click();
  await field('field').click();
  await gm.locator('details.relief-library > summary').click();
  for (const fault of ['network', 'body', 'conflict'] as const) {
    await gm.route('**/api/table/library/relief/*', async route => {
      if (fault === 'network') await route.abort('failed');
      else if (fault === 'body') await route.fulfill({ status: 200, body: '{' });
      else await route.fulfill({ status: 409 });
    }, { times: 1 });
    await field('load').click();
    const result = gm.locator('details.relief-library [role="status"]');
    await result.filter({ hasText: fault === 'conflict' ? /Карта изменилась/ : /Проверьте связь со столом/ }).waitFor();
    libraryErrors.push(await result.innerText());
    assert.doesNotMatch(libraryErrors.at(-1)!, /[a-z]/i);
    assert(await field('apply').isDisabled());
    if (fault === 'network') await capture(gm, 'gm-library-offline');
  }
  await field('save').click();
  await field('save').click();
  await gm.getByText('Разметка сохранена в библиотеке.').waitFor();
  await field('close').click();
  const counts = frames();
  // Switching campaigns correctly revokes phone/display seats. Disconnect first
  // so a deliberate login rejection does not mask an unexpected gameplay error.
  await Promise.all([sheet.close(), phone.close(), tv.close()]);
  await gm.reload();
  await field('open').waitFor();
  assert.deepEqual(master.latest().terrain?.relief, stored);
  assert.equal(movement(mira).spent, 30);
  const original = master.latest().campaign!;
  await campaign('open').click();
  const download = gm.waitForEvent('download');
  await campaign('export').click();
  const data = await readFile(await (await download).path());
  await campaign('import').setInputFiles({ name: 'map.zip', mimeType: 'application/zip', buffer: data });
  async function switchTo(title: string) {
    await campaign('select').filter({ hasText: title }).click();
    await campaign('confirm').click();
    await gm.getByRole('button', { name: 'Кампании · ' + title, exact: true }).waitFor();
    assert.equal(master.latest().campaign?.name, title);
  }
  await switchTo(original.name + ' (копия)');
  assert.notEqual(master.latest().campaign?.id, original.id);
  assert.deepEqual(master.latest().terrain?.relief, stored);
  assert.equal(master.latest().terrain?.difficult, difficult);
  await field('open').click();
  const restored = await trial('Лестница после восстановления ZIP', C5, D5, 15);
  assert.deepEqual(restored, stairs);
  await trial('Лес после восстановления ZIP', forest, clearing, 5);
  await edge('cliff', point(3, 3), point(3, 4));
  await trial('Лестница закрыта только в копии', C5, D5, null);
  assert.equal((await apply()).edges['2,3,E'], 'cliff');
  await field('open').click();
  await field('field').click();
  await gm.locator('details.relief-library > summary').click();
  const library = gm.waitForResponse(r => r.url().includes('/api/table/library/relief/'));
  await field('load').click();
  assert.equal((await library).status(), 200, 'Для восстановленной карты не найдено сохранённой разметки');
  await field('accept').click();
  await trial('Лестница из библиотеки мастера', C5, D5, 15);
  await field('field').click();
  assert.equal(await field('show').isChecked(), false, 'Показ на ТВ требует нового решения мастера');
  const fromLibrary = await apply();
  assert.deepEqual(fromLibrary.edges, stored.edges);
  assert.deepEqual(fromLibrary.heights, stored.heights);
  await campaign('open').click();
  await switchTo(original.name);
  assert.deepEqual(master.latest().terrain?.relief, stored);

  // Independent raster, with a 28 px printed grid and a title outside the field.
  await campaign('open').click();
  await campaign('create').click();
  await campaign('name').fill('Брод');
  await campaign('save').click();
  await campaign('open').filter({ hasText: 'Брод' }).waitFor();
  await gm.getByTestId('map-file').setInputFiles(await framedMap());
  const cal = (id: string) => gm.getByTestId('calibration-' + id);
  await gm.getByText('Сетка найдена на изображении').waitFor();
  const pitch = Number(await cal('cell').inputValue());
  assert(Math.abs(pitch - 28) < .1);
  await gm.getByText('Поле 80 × 60').waitFor();
  assert.match(await cal('step').innerText(), /2 × 2 по 5 фт/);
  await capture(gm, 'gm-auto-grid');
  await cal('scale-5').click();
  await gm.getByText('Поле 40 × 30').waitFor();
  await cal('scale-10').click();
  await cal('cell').fill('28');
  await cal('x').fill('7');
  await cal('y').fill('11');
  await gm.getByText('Поле 80 × 60').waitFor();
  await capture(gm, 'gm-grid');
  await cal('save').click();
  await gm.locator('.board > .grid[viewBox="0 0 80 60"]').first().waitFor();
  assert.equal(master.latest().grid?.cellPx, 14);
  await field('open').click();
  await field('field').click();
  await gm.locator('details.relief-board > summary').click();
  await field('suggest').click();
  await field('accept').click();
  await capture(gm, 'gm-frame');
  const detectedFrame = (await apply()).bounds;
  assert.deepEqual(detectedFrame, { x: 4, y: 4, width: 72, height: 52 });
  await field('open').click();
  await field('field').click();
  await gm.locator('details.relief-board > summary').click();
  await field('bounds').click();
  await draw(center(point(75, 21)), center(point(74, 21)));
  await field('exclude-polygon').click();
  for (const p of [point(62, 8), point(74, 8), point(74, 16), point(62, 16)]) await draw(p);
  await field('finish').click();
  await field('accept').click();
  await trial('Рамка за границей поля', point(73, 20), point(75, 20), null);
  await trial('Легенда внутри поля', point(60, 10), point(70, 10), null);
  await trial('Обход легенды', point(60, 10), point(63, 18), 40);
  await capture(gm, 'gm-legend');
  const board = await apply();
  assert.deepEqual(board.bounds, { x: 4, y: 4, width: 71, height: 52 });
  assert.equal(Object.keys(board.excluded!).length, 96);
  await field('open').click();
  await field('field').click();
  await gm.locator('details.relief-board > summary').click();
  await field('restore').click();
  await draw(center(point(62, 8)), center(point(73, 15)));
  await trial('Возврат участка в поле', point(60, 10), point(70, 10), 50);
  assert.equal(Object.keys((await apply()).excluded ?? {}).length, 0);
  const report = {
    routes: summary, frames: { sheet: counts[0], player: counts[1], display: counts[2] },
    hiddenEditFrames, zipBytes: data.length, isolatedCopy: true, firstLineMs, quickMs, libraryErrors, personalMasksMatched: 2,
    overlays, detectedPitch: pitch, printedFeet: master.latest().grid?.printedFeet, detectedFrame,
    playableArea: board.bounds, legendCells: Object.keys(board.excluded!).length,
  };
  await writeFile(resolve(folder, 'relief.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
});
console.log('Рельеф, маршруты, расходы, туман и независимая копия кампании проверены.');
