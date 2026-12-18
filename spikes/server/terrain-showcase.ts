/** node spikes/server/terrain-showcase.ts ../work/clearing.png ../work/relief-show
 * One hand-marked 3:2 illustration. All edits, previews and movement use the
 * shipped UI. The WebSocket observers below only read the real traffic. */
import { battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices, type Page } from 'playwright';
import sharp from 'sharp';
import { registerTable } from '@vtt/server/table.ts';
import { coord, type Cell, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { reliefStep } from '@vtt/shared/table/relief.ts';
import { ensureDir, WEB_DIST } from './paths.ts';

const source = resolve(process.argv[2] || '../work/clearing.png');
const output = ensureDir(resolve(process.argv[3] || '../work/relief-show'));
const bytes = await readFile(source);
const { width, height } = await sharp(bytes).metadata();
const name = 'Дорога в Фандалин';
const cols = 24, rows = 16;
const pitch = Math.floor(Math.min(width / cols, height / rows) * 1000) / 1000;
assert(Math.abs(width / height - cols / rows) < .02, 'Для сцены нужна карта 3:2');
const point = (x: number, y: number): Cell => ({ x, y });
const centre = ({ x, y }: Cell) => point(x + .5, y + .5);
type Route = { path: Cell[]; cost: number };
const summary: { name: string; path: string[]; cost: number }[] = [];
const stops: { target: string; from: string; to: string; cost: number; left: number; confirmed: boolean }[] = [];
const screenshots: string[] = [];
const errors: string[] = [];

// Per column, the first meadow square and the southern grid line. The
// difference of heights alone must not wall off the forest entrance.
const left = 4;
const meadow = [[4, 6], [4, 6], [3, 7], [3, 7], [3, 8], [3, 8], [3, 8], [2, 8], [2, 8],
  [1, 9], [1, 9], [2, 8], [2, 8], [2, 8], [3, 7], [4, 7], [4, 7]] as const;
const road = point(12, 10), goal = point(12, 6), forest = point(12, 1);
const south = meadow[road.x - left]![1];
const stairs = point(road.x, south - 1);

const app = Fastify();
await app.register(fastifyStatic, { root: WEB_DIST });
await app.register(websocket, { options: { maxPayload: 4 * 1024 * 1024 } });
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
function observe(page: Page) {
  const sent: Command[] = [];
  const views: View[] = [];
  page.setDefaultTimeout(8500);
  page.on('pageerror', error => errors.push(error.message));
  page.on('websocket', ws => {
    ws.on('framesent', ({ payload }) => sent.push(JSON.parse(payload.toString())));
    ws.on('framereceived', ({ payload }) => {
      const text = payload.toString();
      if (page !== gm && (text.includes(key) || /"heroCards"|"displayKey"|"terrainRevision"|"quick"/.test(text))) errors.push('Закрытые данные у игрока');
      const message: Response = JSON.parse(text);
      if (message.type === 'reject') errors.push('Сервер отказал: ' + message.reason);
      if (message.type === 'view') views.push(message.view);
    });
  });
  return { sent, views, latest: () => views.at(-1)! };
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const desktop = { width: 1584, height: 888 };
const gm = await browser.newPage({ viewport: desktop });
const sheet = await browser.newPage({ ...devices['Pixel 7'], deviceScaleFactor: 1, viewport: { width: 412, height: 915 } });
const master = observe(gm), owner = observe(sheet);
const field = (id: string) => gm.getByTestId('relief-' + id);
const board = gm.locator('.workspace .board');
const map = sheet.getByTestId('table-map');
async function capture(page: Page, label: string) {
  await page.evaluate('document.fonts.ready');
  if (page === sheet || label !== 'gm-grid') {
    await page.locator('.tile-layer img[src^="blob:"]').first().waitFor();
  }
  await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  await page.locator('.tile-layer img[src^="blob:"]').evaluateAll('images => Promise.all(images.map(img => img.decode()))');
  assert(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  if (page === sheet && await map.locator('.route-preview').count()) {
    const top = await map.locator('.initiative-phone').boundingBox();
    const bottom = await map.locator('.route-preview').boundingBox();
    assert(top && bottom);
    const detour = ['player-overview', 'player-portion', 'player-route'].includes(label);
    const markers = ['.piece', '.route-target', ...(detour ? ['.route-ink', '[data-testid="route-stop"]'] : [])];
    for (const marker of markers) {
      const box = await map.locator(marker).boundingBox();
      assert(box && box.y >= top.y + top.height && box.y + box.height <= bottom.y &&
        box.x >= 0 && box.x + box.width <= page.viewportSize()!.width, label + ' / ' + marker);
    }
  }
  await page.screenshot({ path: resolve(output, label + '.png'), animations: 'disabled' });
  screenshots.push(label);
}
async function openLocation() {
  await gm.goto(origin + '/gm#' + key);
  await gm.getByTestId('campaign-open').click();
  await gm.getByTestId('campaign-edit').click();
  await gm.getByTestId('campaign-name').fill(name);
  await gm.getByTestId('campaign-save').click();
  await gm.getByTestId('campaign-save').waitFor({ state: 'hidden' });
  await gm.getByTestId('locations-open').click();
  await gm.getByTestId('location-new').click();
  await gm.getByTestId('location-map-file').setInputFiles({ name: name + '.png', mimeType: 'image/png', buffer: bytes });
  const cal = (id: string) => gm.getByTestId('calibration-' + id);
  await cal('scale-5').click();
  await cal('cell').fill(String(pitch));
  await cal('x').fill('0');
  await cal('y').fill('0');
  await cal('visible').check();
  await gm.getByText('Поле 24 × 16', { exact: true }).waitFor();
  await capture(gm, 'gm-grid');
  await cal('save').click();
  await gm.getByTestId('location-name-input').fill(name);
  await gm.getByTestId('location-save').click();
  await gm.getByTestId('location-name').filter({ hasText: name }).waitFor();
  await board.locator('.tile-layer img[src^="blob:"]').first().waitFor();
  const v = master.latest();
  assert.notEqual(v.activeId, v.locationId);
  assert.equal(v.tokens.length, 0);
  assert(v.grid?.cols === cols && v.grid.rows === rows && v.grid.opacity > 0);
}
async function mouse(cell: Cell, steps = 1) {
  const b = await board.boundingBox();
  assert(b);
  await gm.mouse.move(b.x + b.width * cell.x / cols, b.y + b.height * cell.y / rows, { steps });
}
async function draw(start: Cell, end?: Cell) {
  await mouse(start);
  await gm.mouse.down();
  if (end) await mouse(end, Math.max(4, Math.ceil(2 * Math.hypot(end.x - start.x, end.y - start.y))));
  await gm.mouse.up();
}
async function shortcuts() {
  await gm.keyboard.down('Alt');
  await draw(centre(road));
  assert.equal(await field('height').inputValue(), '0');
  await draw(centre(goal));
  assert.equal(await field('height').inputValue(), '10');
  await gm.keyboard.up('Alt');
  for (const [at, height] of [[road, '0'], [goal, '10']] as const) {
    await field('sample').click();
    await draw(centre(at));
    assert.equal(await field('height').inputValue(), height);
    assert.equal(await field('brush').getAttribute('aria-pressed'), 'true');
  }
  const ink = board.locator('.relief-ink.editing path').first();
  const keep = await ink.getAttribute('d');
  await gm.mouse.down({ button: 'right' });
  await gm.mouse.up({ button: 'right' });
  assert.notEqual(await ink.getAttribute('d'), keep);
  await gm.keyboard.press('Control+z');
  assert.equal(await ink.getAttribute('d'), keep);
  const frame = await board.boundingBox();
  await gm.mouse.wheel(0, -110);
  await field('radius').and(gm.locator('input[value="1"]')).waitFor();
  assert.deepEqual(await board.boundingBox(), frame);
}
async function editorCapture(viewport: { width: number; height: number }, label: string) {
  await gm.setViewportSize(viewport);
  await mouse(centre(point(left, meadow[0][0])));
  await capture(gm, label);
  for (const control of ['check', 'sample', 'ledge', 'passage', 'apply', 'cancel']) {
    assert(await field(control).evaluate(el => {
      const box = el.getBoundingClientRect();
      const doc = el.ownerDocument;
      return box.width > 0 && box.height > 0 && box.right <= doc.documentElement.clientWidth &&
        [box.top + 2, box.bottom - 2].every(y => el.contains(doc.elementFromPoint(box.x + box.width / 2, y)));
    }), label + ' / ' + control);
  }
  await field('check').locator('span').waitFor();
}
async function mark() {
  await field('open').click();
  await field('tab-height').click();
  await field('height').fill('10');
  await field('brush').click();
  assert.equal(await field('radius').inputValue(), '0');
  for (const [i, [top, bottom]] of meadow.entries()) {
    const x = i + left;
    await draw(centre(point(x, top)), centre(point(x, bottom - 1)));
  }
  await field('tab-edge').click();
  await field('gentle').click();
  const north = meadow[forest.x - left]![0];
  await draw(point(forest.x, north), point(forest.x + 1, north));
  await field('ledge').click();
  for (const [i, [, bottom]] of meadow.entries()) {
    const x = i + left;
    const prior = meadow[i - 1]?.[1] ?? bottom;
    if (prior !== bottom) await draw(point(x, prior), point(x, bottom));
    await draw(point(x, bottom), point(x + 1, bottom));
  }
  await field('tab-height').click();
  await shortcuts();
  await editorCapture(desktop, 'gm-editor');
  console.log('Редактор:', resolve(output, 'gm-editor.png'));
  await editorCapture({ width: 1366, height: 768 }, 'gm-editor-1366');
  await editorCapture({ width: 1280, height: 720 }, 'gm-editor-1280');
  await editorCapture({ width: 1024, height: 576 }, 'gm-editor-1024');
  await gm.setViewportSize(desktop);
}
async function apply() {
  const count = () => master.sent.filter(c => c.type === 'terrain' && c.change.kind === 'relief').length;
  const old = count();
  const revision = master.latest().terrainRevision;
  await field('apply').click();
  await field('editor').waitFor({ state: 'detached' });
  const until = performance.now() + 8000;
  while (master.latest().terrainRevision === revision && performance.now() < until) await delay(20);
  assert.notEqual(master.latest().terrainRevision, revision);
  assert.equal(count(), old + 1);
  const relief = master.latest().terrain?.relief;
  assert(relief);
  assert.equal(relief.heights[goal.x + ',' + goal.y], 10);
  assert.equal(Object.keys(relief.heights).length, meadow.reduce((n, [a, b]) => n + b - a, 0));
  return relief;
}
async function probe(id: string, from: Cell, hero = false, destination = goal): Promise<Route> {
  await field(hero ? 'player' : 'check').click();
  if (!hero) await draw(centre(from));
  await draw(centre(destination));
  const el = field('result');
  await el.filter({ hasText: coord(from) + ' → ' + coord(destination) }).waitFor();
  const cost = Number(await el.getAttribute('data-cost'));
  const path: Cell[] = JSON.parse(await el.getAttribute('data-path') || '[]');
  assert.deepEqual(path[0], from);
  assert.deepEqual(path.at(-1), destination);
  assert(cost > 0);
  await gm.mouse.move(2, 2);
  await capture(gm, id);
  summary.push({ name: id, path: path.map(coord), cost });
  return { path, cost };
}
async function stoppingPoint(route: Route, index: number, budget: number) {
  const stop = route.path[index]!;
  const label = coord(stop);
  const at = 'translate(' + (stop.x + .5) * 100 + ',' + (stop.y + .5) * 100 + ')';
  const read = async (page: Page) => {
    const available = await page.getByTestId('route-available').getAttribute('d');
    const beyond = await page.getByTestId('route-beyond').getAttribute('d');
    assert.equal(await page.getByTestId('route-stop').getAttribute('transform'), at);
    return { available, beyond };
  };
  await field('stop').filter({ hasText: 'до ' + label + ' · ' + budget + ' фт · останется 0 фт' }).waitFor();
  const expected = await read(gm);
  const entry = {
    from: coord(route.path[0]!), target: coord(route.path.at(-1)!), to: label,
    cost: budget, left: 0, confirmed: false,
  };
  stops.push(entry);
  return {
    entry,
    async checkPlayer() {
      assert.deepEqual(await read(sheet), expected);
      await map.locator('label:has([data-testid="move-partial"])')
        .filter({ hasText: 'Пройти первые ' + budget + ' фт · ' + label }).waitFor();
    },
  };
}
async function seat() {
  await gm.getByTestId('location-show').click();
  await gm.getByTestId('location-show').waitFor({ state: 'hidden' });
  // This in-memory table has no personal profiles. Preserve it before a
  // player joins so the GM can repeat the exact route in a separate campaign.
  assert(!master.latest().tokens.length);
  await gm.getByTestId('campaign-open').click();
  const download = gm.waitForEvent('download');
  await gm.getByTestId('campaign-export').click();
  const zip = await readFile(await (await download).path());
  assert(!zip.includes(key));
  await writeFile(resolve(output, 'clearing.zip'), zip);
  await gm.getByTestId('campaign-import').setInputFiles({ name: 'clearing.zip', mimeType: 'application/zip', buffer: zip });
  await gm.getByTestId('campaign-select').filter({ hasText: name }).waitFor();
  await gm.keyboard.press('Escape');
  await gm.getByTestId('campaign-export').waitFor({ state: 'hidden' });
  const code = master.latest().invite?.slice(-4);
  assert(code && /^\d{4}$/.test(code));
  await sheet.goto(origin + '/sheet/?code=' + code);
  const picker = sheet.waitForEvent('filechooser');
  await sheet.getByRole('button', { name: /Загрузить героя/ }).tap();
  const hero = {
    v: 1, id: 'wizard', name: 'Мира', created: true, raceId: 'human',
    classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
    base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 }, hp: { current: 17 },
  };
  await (await picker).setFiles({ name: 'Мира.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hero)) });
  await sheet.getByRole('dialog').getByRole('button', { name: 'Добавить копию' }).tap();
  await sheet.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await sheet.getByRole('button', { name: 'Открыть стол' }).tap();
  await battlePhone(sheet);
  await sheet.getByTestId('sheet-join').tap();
  const waiting = sheet.getByTestId('lobby-waiting');
  await waiting.or(sheet.getByTestId('sheet-connected')).waitFor();
  if (await waiting.isVisible()) {
    await gm.getByTestId('invite-open').click();
    await gm.getByTestId('lobby-accept').click();
    await gm.getByTestId('lobby-request').waitFor({ state: 'detached' });
    await gm.keyboard.press('Escape');
  }
  await sheet.getByTestId('sheet-connected').waitFor();
  await gm.getByText('Закрыть вход и убрать QR с ТВ').click();
  const id = owner.latest().self;
  assert(id);
  await board.locator('.piece[data-id="' + id + '"]').hover();
  await gm.mouse.down();
  await mouse(centre(road), 12);
  await gm.mouse.up();
  await gm.getByTestId('move-confirm').click();
  await board.getByTitle('Мира · ' + coord(road)).waitFor();
  if (!await gm.locator('.list .row.chosen').filter({ hasText: 'Мира' }).count()) {
    await gm.locator('.list .row').filter({ hasText: 'Мира' }).locator('.person').click();
  }
  await gm.getByText('Передать ход', { exact: true }).click();
  await map.getByText('Ваш ход').waitFor();
  await map.locator('.tile-layer img[src^="blob:"]').first().waitFor();
  assert.equal(owner.latest().locationName, name);
  assert.equal(owner.latest().turn, id);
  // The two sockets deliver the turn independently. Take the GM baseline
  // only after the master also confirms which hero owns the turn.
  await board.locator('.piece.active[data-id="' + id + '"]').waitFor();
  assert.equal(master.latest().turn, id);
  return id;
}
async function tapDestination(at: Cell) {
  const surface = map.locator('.board');
  const b = await surface.boundingBox(), clip = await map.locator('.scroller').boundingBox();
  assert(b && clip);
  const x = b.x + (at.x + .5) * b.width / cols, y = b.y + (at.y + .5) * b.height / rows;
  assert(x >= clip.x && x < clip.x + clip.width && y >= clip.y && y < clip.y + clip.height);
  await sheet.touchscreen.tap(x, y);
}
async function frameRoute(width = 900) {
  if (await map.locator('.board.enlarged').isVisible()) {
    await map.getByRole('button', { name: 'Вся карта' }).tap();
  }
  const overview = map.locator('.board:not(.enlarged)');
  await overview.waitFor();
  const b = await overview.boundingBox();
  assert(b);
  // Open two fingers over the midpoint of the ascent to fit the route
  // between the turn order and the movement controls.
  const cdp = await sheet.context().newCDPSession(sheet);
  const x = b.x + b.width / 2, y = b.y + b.height * 8.5 / rows;
  for (let i = 0; i <= 5; i++) {
    const progress = i / 5;
    const r = b.width / 6 + (width - b.width) / 6 * progress;
    await cdp.send('Input.dispatchTouchEvent', {
      type: i ? 'touchMove' : 'touchStart',
      touchPoints: [0, 1].map(id => ({ id, x: x + (id ? r : -r), y: y + (157 - y) * progress })),
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  await map.locator('.scroller[data-map-scaled]:not([data-map-gesture]) .board.enlarged').waitFor();
}
async function preview(route: Route, identifier: string, staircase = false) {
  const surface = map.locator('.board');
  await tapDestination(goal);
  await map.locator('.route-preview strong').filter({ hasText: coord(goal) + ' · ' + route.cost + ' фт' }).waitFor();
  const notes = map.getByTestId('relief-note');
  await notes.filter({ hasText: staircase ? /Лестница/ : /Уступ.*в обход/ }).waitFor();
  const line = route.path.map(p => (p.x + .5) * 100 + ',' + (p.y + .5) * 100).join(' ');
  assert.equal(await surface.locator('.path polyline').first().getAttribute('points'), line);
  assert(await surface.locator('svg.path path').count() > 1);
  // A horizontal or vertical SVG path has a zero-height or zero-width box.
  assert(await map.getByTestId('route-available').getAttribute('d'));
  if (staircase) await map.getByTestId('move-confirm').waitFor();
  else {
    assert.equal(await map.getByTestId('move-confirm').count(), 0);
    await map.getByTestId('route-stop').waitFor();
    assert(await map.getByTestId('route-beyond').getAttribute('d'));
  }
  await capture(sheet, identifier);
}
async function rehearse(detour: Route) {
  const id = await seat();
  const actor = () => master.latest().tokens.find(t => t.id === id)!;
  const before = actor();
  await field('open').click();
  assert.deepEqual(await probe('gm-player', road, true), detour);
  const first = await stoppingPoint(detour, 6, 30);
  await field('close').click();
  await frameRoute();
  await capture(sheet, 'player-road');
  await preview(detour, 'player-route');
  await first.checkPlayer();
  await map.locator('.route-preview button.icon').last().tap();
  await frameRoute(720);
  await preview(detour, 'player-overview');
  await map.getByTestId('move-partial').check();
  await map.getByTestId('move-partial-confirm').waitFor();
  await capture(sheet, 'player-portion');
  assert(!owner.sent.some(c => c.type === 'move'));
  assert.deepEqual(actor(), before);
  await map.locator('.route-preview button.icon').last().tap();
  await field('open').click();
  await field('tab-edge').click();
  await field('stairs').click();
  await draw(point(road.x, south), point(road.x + 1, south));
  await gm.mouse.move(2, 2);
  await capture(gm, 'gm-barriers');
  const shortcut = await probe('gm-stairs', road, true);
  assert(shortcut.cost < detour.cost && shortcut.cost <= 30);
  const value = await apply();
  assert.equal(reliefStep(value, point(road.x, south), stairs), 'open');
  assert.equal(value.edges[stairs.x + ',' + stairs.y + ',S'], 'stairs');
  assert.deepEqual(actor(), before);
  await frameRoute();
  await preview(shortcut, 'player-stairs', true);
  await map.getByTestId('move-confirm').tap();
  await board.getByTitle('Мира · ' + coord(goal)).waitFor();
  assert.deepEqual(owner.sent.find(c => c.type === 'move')?.preview?.path, shortcut.path);
  assert.equal(actor().movement?.spent, shortcut.cost);
  assert.equal(coord(actor()), coord(goal));
  await map.locator('.route-preview').waitFor({ state: 'detached' });
  await field('open').click();
  const back = await probe('gm-return', goal, true, road);
  assert.deepEqual(back, { path: [...shortcut.path].reverse(), cost: shortcut.cost });
  const last = await stoppingPoint(back, 2, 10);
  await field('close').click();
  await frameRoute();
  await tapDestination(road);
  await last.checkPlayer();
  // Block the last pass on the real meadow after the mobile preview.
  // Keep a nonzero budget so an accidental debit would be observable.
  const spentBefore = actor().movement!.spent;
  await field('open').click();
  await field('tab-edge').click();
  await field('cliff').click();
  await draw(point(.05, south), point(cols - .05, south));
  await field('player').click();
  await draw(centre(road));
  await field('result').filter({ hasText: 'Нет пути' }).waitFor();
  assert.equal(await field('result').getAttribute('data-path'), '[]');
  await gm.mouse.move(2, 2);
  await capture(gm, 'gm-closed');
  const closed = await apply();
  assert.equal(reliefStep(closed, stairs, point(road.x, south)), 'blocked');
  await map.locator('.route-preview.refused').getByTestId('relief-note').filter({ hasText: 'Отвесная скала' }).waitFor();
  assert.equal(await map.getByTestId('move-partial').count(), 0);
  assert.equal(await map.getByTestId('move-confirm').count(), 0);
  assert.equal(owner.sent.filter(c => c.type === 'move').length, 1);
  assert.equal(actor().movement!.spent, shortcut.cost);
  assert.equal(coord(actor()), coord(goal));
  const lastPassClosed = { from: coord(actor()), to: coord(road), spentBefore, spentAfter: actor().movement!.spent };
  await capture(sheet, 'player-closed');
  await field('open').click();
  await field('tab-edge').click();
  await field('stairs').click();
  await draw(point(road.x, south), point(road.x + 1, south));
  assert.deepEqual(await probe('gm-reopened', goal, true, road), back);
  await apply();
  await last.checkPlayer();
  await map.getByTestId('move-partial').check();
  await map.getByTestId('move-partial-confirm').filter({ hasText: 'M9' }).waitFor();
  await capture(sheet, 'player-return');
  await map.getByTestId('move-partial-confirm').tap();
  await board.getByTitle('Мира · M9').waitFor();
  await map.getByTitle('Мира · M9').waitFor();
  assert.equal(actor().movement?.spent, 30);
  assert.equal(coord(actor()), 'M9');
  const moves = owner.sent.filter(c => c.type === 'move');
  assert.equal(moves.length, 2);
  assert.equal(moves[1]!.preview?.cost, 10);
  assert.deepEqual(moves[1]!.preview?.path, back.path.slice(0, 3));
  assert.equal(coord(actor()), last.entry.to);
  assert.equal(actor().movement!.speed - actor().movement!.spent, last.entry.left);
  assert.equal(owner.latest().tokens.find(t => t.id === id)?.movement?.spent, 30);
  last.entry.confirmed = true;
  await map.locator('.route-preview').waitFor({ state: 'detached' });
  await capture(sheet, 'player-stopped');
  summary.push({ name: 'player-return', path: moves[1]!.preview!.path.map(coord), cost: 10 });
  assert.deepEqual(errors, []);
  return lastPassClosed;
}

try {
  await openLocation();
  await mark();
  const detour = await probe('gm-route', road);
  const slope = await probe('gm-forest', forest);
  const value = await apply();
  assert.equal(reliefStep(value, point(road.x, south), stairs), 'blocked');
  assert(detour.cost > 30);
  assert.equal(slope.cost, 5 * (goal.y - forest.y));
  const lastPassClosed = await rehearse(detour);
  // Switching campaigns invalidates the old seat. Finish the player's
  // session first, then check the pre-join demo in the new campaign.
  await sheet.close();
  await gm.getByTestId('campaign-open').click();
  await gm.getByTestId('campaign-select').filter({ hasText: name }).click();
  await gm.getByTestId('campaign-confirm').click();
  await gm.getByRole('button', { name: 'Кампании · ' + name + ' (копия)', exact: true }).waitFor();
  assert.deepEqual(master.latest().terrain?.relief, value);
  assert.equal(master.latest().tokens.length, 0);
  await field('open').click();
  assert.deepEqual(await probe('restored', road), detour);
  assert.deepEqual(await probe('restored-forest', forest), slope);
  await field('close').click();
  assert.deepEqual(errors, []);
  await writeFile(resolve(output, 'terrain-showcase.json'), JSON.stringify({
    name, sha256: createHash('sha256').update(bytes).digest('hex'), width, height, cols, rows, pitch,
    raised: Object.keys(value.heights).length, ledges: Object.values(value.edges).filter(k => k === 'ledge').length,
    summary, stops, lastPassClosed, screenshots, errors,
  }, null, 2));
  console.log(summary);
} catch (error) {
  await gm.screenshot({ path: resolve(output, 'debug-gm.png') }).catch(() => {});
  if (sheet.url() !== 'about:blank') await sheet.screenshot({ path: resolve(output, 'debug-sheet.png') }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await app.close();
}
