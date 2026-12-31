/**
 * How long the preparation takes on the screen of the GM, in a real browser and with a real base on the disk.
 *
 *   node spikes/server/prep-speed.ts            both parts
 *   node spikes/server/prep-speed.ts --shots    pictures of every stage as well
 *
 * First the way of the GM from an empty list to «Начать»: a map of one's own, a wall, a door, three kinds of mobs, a wave. Then a scene of
 * the largest size, 200 × 200, with 30 mobs and six heroes: what the GM waits for. Build the table first: pnpm --filter @vtt/web build.
 */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { createApp } from '@vtt/server/app.ts';
import { monsterDetails } from '@vtt/server/srd/catalog.ts';
import { colors, type Command } from '@vtt/shared/table/protocol.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { find } from './find.ts';
import { args, DATA, ensureDir } from './paths.ts';
import { Seat } from './seat.ts';

const web = resolve(import.meta.dirname, '../../packages/web/dist'), options = args(), shots = ensureDir(resolve(DATA, 'prep-speed'));
const places: string[] = [];
/** A table of its own for each part. */
async function host() {
  const folder = ensureDir(resolve(DATA, 'prep-speed-' + randomUUID()));
  places.push(folder);
  return createApp({ root: web, db: resolve(folder, 'table.sqlite'), port: 0, address: '127.0.0.1' });
}
let { app, gm: key, origin } = await host();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
page.setDefaultTimeout(30_000);
const errors: Error[] = [];
page.on('pageerror', error => errors.push(error));

/** A map with its cells drawn, so the table finds them by itself. */
const picture = (cols: number, rows: number, px: number) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${cols * px}" height="${rows * px}">
  <defs><pattern id="c" width="${px}" height="${px}" patternUnits="userSpaceOnUse"><path d="M0 0H${px}M0 0V${px}" stroke="#222" stroke-width="2"/></pattern></defs>
  <rect width="100%" height="100%" fill="#8a8f6a"/><rect width="100%" height="100%" fill="url(#c)"/></svg>`), { unlimited: true }).jpeg({ quality: 70 }).toBuffer();

let presses = 0, waited = 0;
/** One thing the GM does and what tells that it is done. */
async function act(title: string, does: () => Promise<unknown>, done?: () => Promise<unknown>, count = 1) {
  const start = performance.now();
  await does();
  await done?.();
  const ms = performance.now() - start;
  presses += count;
  waited += ms;
  console.log(`  ${title}: ${Math.round(ms)} мс`);
}
const shot = async (name: string) => { if (options.shots) await page.screenshot({ path: resolve(shots, name + '.png') }); };
const editor = find(page, 'prep-editor'), part = (name: string) => editor.locator(`[data-part="${name}"]`), rail = (id: string) => part('tools').locator(`[data-id="${id}"]`);
const board = part('cells'), figures = board.locator('[data-token]');
let cols = 20;
async function spot(x: number, y: number) {
  const box = (await board.boundingBox())!, side = box.width / cols;
  return { x: box.x + x * side, y: box.y + y * side };
}
const click = async (x: number, y: number) => { const at = await spot(x, y); await page.mouse.click(at.x, at.y); };
async function drag(from: [number, number], to: [number, number], steps = 8) {
  const [a, b] = [await spot(...from), await spot(...to)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps });
  await page.mouse.up();
}
const saved = () => part('saved').waitFor({ state: 'detached' });
const take = async (name: string) => {
  await part('find').and(page.getByRole('searchbox')).fill(name);
  await part('take').filter({ hasText: name }).first().click();
  await editor.getByRole('status').filter({ hasText: name }).waitFor();
};
async function put(name: string, cells: [number, number][]) {
  const before = await figures.count();
  await act('Взять: ' + name, () => take(name), undefined, 2);
  await act(`Поставить ${cells.length} раз`, async () => { for (const [x, y] of cells) await click(x + .5, y + .5); },
    async () => { await saved(); await figures.nth(before + cells.length - 1).waitFor(); }, cells.length);
}
const wall = async (name: string, from: [number, number], to: [number, number]) => {
  await act(name + ': взять', () => rail(name === 'Дверь' ? 'door' : 'wall').click());
  await act(name + ': провести', () => drag(from, to), saved);
};

/** The key of the GM takes the rest of the address away, so the page is opened once more. */
async function enter(search: string) {
  await page.goto(origin + '/gm#' + key);
  const fresh = page.locator('[data-id="new"]');
  await fresh.or(find(page, 'prep-open')).first().waitFor();
  if (await fresh.isVisible()) await fresh.click();
  await page.goto(origin + '/gm' + search);
}
/** The longest time the screen has stood still while something was done, and how many pictures a second it gave. */
async function smooth(title: string, does: () => Promise<unknown>) {
  await page.evaluate(`{ const gaps = window.gaps = []; let last = performance.now();
    const tick = now => { gaps.push(now - last); last = now; if (window.gaps === gaps) requestAnimationFrame(tick); }; requestAnimationFrame(tick); }`);
  await does();
  const gaps = await page.evaluate<number[]>('{ const { gaps } = window; window.gaps = undefined; gaps.slice(1) }');
  console.log(`  ${title}: кадров в секунду ${Math.round(gaps.length / gaps.reduce((a, b) => a + b, 0) * 1000)}, самая долгая остановка ${Math.round(Math.max(...gaps))} мс`);
}
async function way() {
  console.log('Путь от пустого списка до «Начать»');
  await enter('?prep=scenes');
  await find(page, 'prep-new-scene').waitFor();
  const map = await picture(cols, 14, 70);
  await act('Новая сцена', () => find(page, 'prep-new-scene').click());
  await act('Своя карта', () => page.locator('input[type="file"]').setInputFiles({ name: 'Пещера.jpg', mimeType: 'image/jpeg', buffer: map }), () => board.waitFor(), 2);
  await page.waitForTimeout(500);
  await shot('1-карта');
  await act('Клетка 5 футов', () => part('grid-panel').getByRole('button', { name: '5', exact: true }).click());
  await act('Готово', () => part('grid-panel').getByRole('button', { name: 'Готово' }).click(), () => editor.locator('[data-part="cells"][style*="--cols: 20"]').waitFor());
  const grid = await board.evaluate(field => ['--cols', '--rows'].map(name => Number((field as unknown as { style: { getPropertyValue(name: string): string } }).style.getPropertyValue(name))));
  console.log('  Сетка найдена: ' + grid.join(' × '));
  cols = grid[0]!;
  await wall('Стена', [10, 0], [10, 6]);
  await wall('Дверь', [10, 3], [10, 4]);
  await act('Отложить инструмент', () => rail('move').click());
  await put('Гоблин', [[12, 2], [13, 4], [14, 6]]);
  await put('Волк', [[15, 2], [16, 4]]);
  await put('Огр', [[17, 7]]);
  await act('Волна', () => find(page, 'prep-waves').locator('[data-part="add"]').click(), () => part('when').waitFor());
  await act('На раунде', () => part('when').getByRole('button').or(part('when').getByRole('radio')).last().click(), () => part('round').first().waitFor());
  await put('Волк', [[2, 10], [4, 10]]);
  await page.keyboard.press('Escape');
  await act('Выбрать моба волны', () => click(2.5, 10.5), () => part('wave').waitFor());
  await shot('2-сцена');
  await act('Начать', () => part('start').click(), () => find(page, 'prep-editor').waitFor({ state: 'detached' }));
  await shot('3-бой');
  console.log(`Нажатий ${presses}, программа заняла ${(waited / 1000).toFixed(1)} с. Если на каждое нажатие уходит 4 с: ${((waited + presses * 4000) / 60_000).toFixed(1)} мин.`);
}
/** 200 × 200, 30 mobs in three kinds and two waves, 100 walls, fog over a half, six heroes and the screen of the group. */
async function large() {
  console.log('Карта 200 × 200, 30 мобов, 6 героев, 100 стен, туман');
  ({ app, gm: key, origin } = await host());
  const gm = new Seat(origin), players: Seat[] = [];
  await gm.send({ type: 'login', key });
  const code = gm.view.invite!.slice(-4);
  for (let i = 0; i < 6; i++) {
    players.push(new Seat(origin));
    await players[i]!.send({ type: 'join', code, name: 'Герой ' + (i + 1), color: colors[i]!, speed: 30 });
  }
  const map = await app.inject({ method: 'POST', url: '/api/table/maps', payload: await picture(200, 200, 20), headers: { authorization: 'Bearer ' + key, 'content-type': 'application/octet-stream' } });
  const grid = { cols: 200, rows: 200, cellPx: 20, offsetX: 0, offsetY: 0, color: '#ffffff', opacity: .2, thickness: 1 };
  const scene = (await gm.send({ type: 'createScene', name: 'Огромная пещера', music: null, prep: true, calibration: { asset: map.json<{ id: string }>().id, grid, revision: 0 } })).id!;
  await gm.settle();
  assert.deepEqual([gm.view.grid!.cols, gm.view.grid!.rows], [200, 200]);
  for (let i = 0; i < 100; i++) {
    const x = 10 + i % 10 * 19, y = 40 + Math.floor(i / 10) * 15;
    await gm.send({ type: 'terrain', revision: gm.view.terrainRevision ?? 0, mapRevision: gm.view.mapRevision ?? 0, change: { kind: 'draw', material: 'wall', points: i % 2 ? [{ x, y }, { x: x + 12, y }] : [{ x, y }, { x, y: y + 12 }] } });
  }
  const mask = paintFog(fillFog(grid, true), grid, { kind: 'rect', points: [{ x: 100, y: 0 }, { x: 199, y: 199 }], radius: 0 }, false);
  await gm.send({ type: 'fog', revision: gm.view.fogRevision ?? 0, mapRevision: gm.view.mapRevision ?? 0, mask });
  await gm.send({ type: 'zone', layer: 'entry', on: true, mapRevision: gm.view.mapRevision ?? 0, shape: { kind: 'rect', points: [{ x: 2, y: 2 }, { x: 8, y: 8 }], radius: 0 } });
  const add = (kind: string, count: number, x: number, y: number, wave?: string) => gm.send({ ...monsterDetails(kind)!.mob, type: 'add', at: { x, y }, hidden: false, count, ...(wave && { wave }) } as Command);
  const wave = (await gm.send({ type: 'wave', context: scene, wave: null, round: 2 })).id!;
  await add('goblin', 12, 12, 2);
  await add('wolf', 8, 60, 8);
  await add('ogre', 4, 120, 20);
  await add('wolf', 6, 20, 20, wave);

  cols = 200;
  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await tv.goto(origin + '/display#' + gm.view.displayKey);
  await enter('?prep=scenes');
  await act('Список сцен', () => page.reload(), () => find(page, 'prep-scene').filter({ hasText: /./ }).first().waitFor());
  await page.waitForTimeout(1500);
  await shot('4-плитки');
  await act('Открыть сцену', () => find(page, 'prep-scene', { id: scene }).locator('[data-part="open"]').click(), () => figures.nth(23).waitFor());
  await page.waitForTimeout(1500);
  await shot('5-огромная');
  await put('Гоблин', [[30, 30]]);
  await page.keyboard.press('Escape');
  await smooth('Тащить моба через поле', () => drag([30.5, 30.5], [70.5, 30.5], 40));
  await saved();
  await smooth('Приближать и отдалять', async () => {
    const at = await spot(40, 40);
    await page.mouse.move(at.x, at.y);
    for (let i = 0; i < 20; i++) { await page.mouse.wheel(0, i < 10 ? -120 : 120); await page.waitForTimeout(40); }
  });
  await part('tools').locator('[data-id="wall"]').click();
  await act('Стена через пещеру', () => drag([20, 35], [90, 35]), saved);
  await rail('fog').click();
  await smooth('Мазок тумана', () => drag([110, 90], [180, 120], 40));
  await act('Мазок сохранён', async () => {}, saved);
  await rail('move').click();
  await act('Открыть волну', () => find(page, 'prep-waves').locator(`[data-id="${wave}"]`).click(), () => part('when').waitFor());
  await act('Глазами игроков', () => part('eyes').click(), () => find(page, 'prep-eyes').locator('iframe, img, [data-part="cells"]').first().waitFor());
  await page.waitForTimeout(1500);
  await shot('6-глазами-игроков');
  await part('eyes').click();
  await act('Начать', () => part('start').click(), () => find(page, 'prep-editor').waitFor({ state: 'detached' }));
  await gm.settle();
  const run = gm.view.locationId!;
  for (const [i, seat] of players.entries()) {
    await seat.settle();
    const id = seat.view.self!, muster = seat.view.muster;
    if (muster) await seat.send({ type: 'placeHero', id, at: { x: 2 + i, y: 3 }, call: muster.call });
    await seat.send({ type: 'initiativeRoll', id, call: seat.view.initiativeCall!.id, previous: null, roll: { kind: 'physical', total: 20 } });
  }
  await gm.settle();
  await act('Бой начат', () => gm.send({ type: 'finishInitiative', context: run, call: gm.view.initiativeCall!.id, revision: gm.view.initiativeCall!.revision, start: true, force: true }));
  await page.waitForTimeout(1500);
  await shot('7-бой');
  const mob = gm.view.tokens.find(t => t.kind === 'mob')!.id, times: number[] = [], all: number[] = [];
  await gm.send({ type: 'turn', id: mob });
  for (let i = 0; i < 12; i++) {
    const { x, y } = gm.view.tokens.find(t => t.id === mob)!, at = { x: x + (i % 2 ? -1 : 1), y: y + 8 * (i % 2 ? -1 : 1) };
    const start = performance.now();
    await gm.send({ type: 'move', id: mob, turn: mob, from: { x, y }, at, relocate: true });
    times.push(performance.now() - start);
    await Promise.all(players.map(seat => seat.settle()));
    all.push(performance.now() - start);
  }
  const middle = (list: number[]) => Math.round(list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]!);
  console.log(`  Ход моба в бою: ГМ видит за ${middle(times)} мс, все шесть телефонов за ${middle(all)} мс, худший ${Math.round(Math.max(...all))} мс`);
  await tv.waitForTimeout(1000);
  if (options.shots) await tv.screenshot({ path: resolve(shots, '8-тв.png') });
  for (const seat of [gm, ...players]) seat.close();
}
try {
  await way();
  await app.close();
  await large();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await app.close();
  for (const folder of places) rmSync(folder, { recursive: true, force: true });
}
