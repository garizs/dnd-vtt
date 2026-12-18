/** Run from spikes after building dist-web. The rehearsal owns an in-memory table. */
import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices, type Page } from 'playwright';
import { cols, coord, rows, type Cell, type Response } from '@vtt/shared/table/protocol.ts';
import { tapCell } from './actions-e2e.ts';
import { DATA, WEB_DIST, ensureDir } from './paths.ts';
import { registerTable } from '@vtt/server/table.ts';

const app = Fastify();
await app.register(fastifyStatic, { root: WEB_DIST });
await app.register(fastifyWebsocket);
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const screenshots = ensureDir(resolve(DATA, 'table-e2e'));
const errors: Error[] = [];
const note = 'Под плитой медный рычаг';
const label = 'Старая арка';
const renamed = 'Каменный свод';
const start = { x: 4, y: 3 }, end = { x: 5, y: 3 };

function observe(page: Page) {
  const frames: string[] = [];
  page.on('websocket', socket => socket.on('framereceived', ({ payload }) => frames.push(payload.toString())));
  return { page, frames };
}

try {
  const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const phone = await browser.newPage({ ...devices['Pixel 7'], viewport: { width: 800, height: 360 }, deviceScaleFactor: 1 });
  for (const page of [gm, tv, phone]) {
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error));
  }
  const audience = [observe(phone), observe(tv)];
  await gm.goto(origin + '/gm#' + key);
  await tv.goto(origin + await gm.getByTestId('broadcast-open').getAttribute('href'));
  await phone.goto(origin + '/j/' + await tv.locator('.invitation strong').innerText());
  await phone.getByLabel('Имя').fill('Мира');
  await phone.getByLabel('Скорость').fill('25');
  await phone.getByText('Войти в игру').tap();
  await phone.locator('.board').waitFor();
  await gm.getByText('Закрыть вход и убрать QR с ТВ').click();
  await tv.locator('.invitation').waitFor({ state: 'detached' });

  const field = (name: string) => gm.getByTestId('mark-' + name);
  async function clickCell({ x, y }: Cell) {
    const box = (await gm.locator('.board').boundingBox())!;
    await gm.mouse.click(box.x + (x + .5) * box.width / cols, box.y + (y + .5) * box.height / rows);
  }
  async function select(at: Cell) {
    await field('open').click();
    await field('aim').waitFor();
    await clickCell(at);
    assert.equal(await field('note').inputValue(), note);
  }
  async function apply() {
    await field('apply').click();
    await field('editor').waitFor({ state: 'detached' });
  }
  async function check(at?: Cell, name = label) {
    for (const { page, frames } of audience) {
      if (at) await page.getByTestId('mark-' + coord(at)).filter({ hasText: name }).waitFor();
      else await page.locator('.map-mark').waitFor({ state: 'detached' });
      assert.equal(await page.locator('.map-mark').count(), at ? 1 : 0);
      assert.equal(await page.getByTestId('mark-open').count(), 0);
      const snapshots = frames.map(raw => JSON.parse(raw) as Response).filter(m => m.type === 'view');
      assert(snapshots.length);
      assert.deepEqual(snapshots.at(-1)!.view.marks, at ? [{ ...at, label: name }] : undefined);
    }
  }
  async function reconnectHidden() {
    await Promise.all(audience.map(async ({ page }) => {
      await page.reload();
      await page.locator('.board').waitFor();
    }));
    await check();
  }

  await field('open').and(gm.locator(':enabled')).waitFor();
  await gm.keyboard.press('m');
  await field('aim').waitFor();
  for (let x = 0; x < start.x; x++) await gm.keyboard.press('ArrowRight');
  for (let y = 0; y < start.y; y++) await gm.keyboard.press('ArrowDown');
  await gm.keyboard.press('Enter');
  await field('kind-trap').click();
  await field('label').fill(label);
  await field('note').fill(note);
  assert(!await field('revealed').isChecked());
  await apply();
  await field(coord(start)).waitFor();
  await reconnectHidden();
  for (const { frames } of audience) assert(!frames.some(raw => raw.includes(label)));

  await select(start);
  await field('revealed').check();
  assert(await field('editor').evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth));
  assert(await gm.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth));
  await gm.screenshot({ path: resolve(screenshots, 'gm-marks.png'), animations: 'disabled' });
  await check();
  await apply();
  await check(start);
  await select(start);
  await clickCell(end);
  await apply();
  await check(end);
  // The passive mark must not consume a player's tap on the same cell.
  await phone.getByRole('button', { name: 'Вся карта', exact: true }).tap();
  await tapCell(phone, end.x, end.y);
  await phone.getByText('Переместить · ' + coord(end)).waitFor();
  await phone.getByTitle('Отмена').tap();

  await gm.getByTestId('fog-open').click();
  await gm.getByTestId('fog-hide').click();
  await clickCell(end);
  await gm.getByTestId('fog-apply').click();
  await check();
  await select(end);
  await field('label').fill(renamed);
  await apply();
  await reconnectHidden();
  for (const { frames } of audience) assert(!frames.some(raw => raw.includes(renamed)));
  await gm.getByTestId('fog-open').click();
  await gm.getByTestId('fog-reveal-all').click();
  await gm.getByTestId('fog-apply').click();
  await check(end, renamed);
  await select(end);
  await field('revealed').uncheck();
  await apply();
  await check();
  await select(end);
  await field('revealed').check();
  await apply();
  await check(end, renamed);
  await select(end);
  await field('delete').click();
  await field('confirm-delete').click();
  await field('editor').waitFor({ state: 'detached' });
  await field(coord(end)).waitFor({ state: 'detached' });
  await check();

  for (const { frames } of audience) for (const raw of frames) {
    assert(!raw.includes(note));
    assert.doesNotMatch(raw, /"trap"|"markRevision"|"revealed"|"note"/);
    const msg: Response = JSON.parse(raw);
    if (msg.type === 'view' && msg.view.fog) assert.equal(msg.view.marks, undefined);
  }
  assert.deepEqual(errors, []);
  console.log('Метки проверены. Сообщений на телефоне и ТВ', audience.map(c => c.frames.length));
} finally {
  await browser.close();
  await app.close();
}
