/** node server/groups-e2e.ts after building the table. Isolated local room. */
import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, type Page, type WebSocket } from 'playwright';
import type { Command, Response, View } from '@vtt/shared/table/protocol.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { registerTable } from '@vtt/server/table.ts';

const app = Fastify();
await app.register(fastifyStatic, { root: WEB_DIST });
await app.register(fastifyWebsocket);
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const errors: Error[] = [];
const screenshots = ensureDir(resolve(DATA, 'table-e2e'));

function observe(page: Page) {
  const sent: Command[] = [];
  const frames: Response[] = [];
  let socket: WebSocket, view: View;
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(error));
  page.on('websocket', ws => {
    socket = ws;
    ws.on('framesent', ({ payload }) => sent.push(JSON.parse(payload.toString())));
    ws.on('framereceived', ({ payload }) => {
      const frame: Response = JSON.parse(payload.toString());
      if (frame.type === 'view') view = frame.view;
      frames.push(frame);
    });
  });
  return {
    frames, sent, get view() { return view; },
    next: () => socket.waitForEvent('framereceived', {
      timeout: 6000, predicate: ({ payload }) => JSON.parse(payload.toString()).type === 'view',
    }),
  };
}

try {
  const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const master = observe(gm), display = observe(tv);
  await gm.goto(origin + '/gm#' + key);
  await gm.locator('.board').waitFor();
  await tv.goto(origin + '/display#' + master.view.displayKey);
  await tv.locator('.board').waitFor();
  // During combat the display shares the sight of the heroes on the map.
  const player = await browser.newPage({ viewport: { width: 800, height: 360 }, isMobile: true, hasTouch: true });
  await player.goto(origin + '/j/' + master.view.invite!.slice(-4));
  await player.getByLabel('Имя').fill('Лия');
  await player.getByLabel('Скорость').fill('30');
  await player.getByText('Войти в игру').click();
  await player.locator('.phone').waitFor();
  await gm.getByTitle('Лия · C5').waitFor();
  const hero = master.view.tokens.find(t => t.kind === 'hero')?.id;
  assert(hero);
  const [guard, wolf, leader] = master.view.tokens.map(t => t.id);
  assert(guard && wolf && leader);
  const dialog = gm.getByRole('dialog');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const groups = gm.getByRole('button', { name: 'Группы', exact: true });
  const name = dialog.getByLabel('Название группы');
  const focused = () => groups.evaluate(el => el.matches(':focus'));
  async function capture(file: string) {
    assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
    await gm.screenshot({ path: resolve(screenshots, file + '.png'), animations: 'disabled' });
  }
  async function change(action: () => Promise<void>) {
    await Promise.all([master.next(), display.next(), action()]);
  }
  async function submit(label: string, privateOnly = false) {
    const before = display.frames.length;
    await Promise.all([master.next(), !privateOnly && display.next(), button(label).click()]);
    await dialog.waitFor({ state: 'detached' });
    assert(await focused());
    if (privateOnly) assert.equal(display.frames.length, before);
    assert.equal(master.sent.at(-1)?.type, 'group');
  }
  function queue(order: string[], publicOrder = order, round = 1) {
    assert.deepEqual(master.view.initiative?.order, order);
    assert.deepEqual(display.view.initiative?.order, publicOrder);
    for (const view of [master.view, display.view]) {
      assert.equal(view.turn, guard);
      assert.equal(view.initiative?.round, round);
    }
  }

  await change(() => gm.getByText('Закрыть вход и убрать QR с ТВ').click());
  await gm.locator('.person').getByText('Волк').click();
  await groups.click();
  await name.fill('Черновик');
  await gm.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert(await focused());
  assert(!master.sent.some(cmd => cmd.type === 'group'));

  await groups.click();
  assert.equal(await name.inputValue(), '');
  assert(await dialog.getByRole('checkbox', { name: /Волк/ }).isChecked());
  await name.fill('Засада у моста');
  await dialog.getByRole('checkbox', { name: /Вожак/ }).check();
  await button('Скрыть').click();
  await capture('gm-groups-editor');
  await submit('Сохранить');
  assert.deepEqual(master.view.tokens.filter(t => t.group === 'Засада у моста' && t.hidden).map(t => t.id), [wolf, leader]);
  assert.deepEqual(display.view.tokens.map(t => t.id), [guard, hero]);

  // A visible figure may occupy the hidden wolf's cell. No partial reveal.
  await change(() => gm.getByTitle('Дозорный · K5').dragTo(gm.getByTitle('Волк · M6')));
  await tv.getByTitle('Дозорный · M6').waitFor();
  const before = master.sent.length;
  await groups.click();
  await button('Показать').click();
  await dialog.getByRole('alert').filter({ hasText: 'Клетка M6 занята' }).waitFor();
  assert.equal(master.sent.length, before);
  await gm.keyboard.press('Escape');
  await change(() => gm.getByTestId('undo').click());
  await tv.getByTitle('Дозорный · K5').waitFor();
  await gm.locator('.person').getByText('Дозорный', { exact: true }).click();
  await change(() => gm.getByTitle('Начать бой с этой фигуры.').click());
  queue([guard, hero]);

  // Removing the group's own hiding flag must not remove the fog on N3.
  await gm.getByTestId('fog-open').click();
  await gm.getByTestId('fog-hide').click();
  const aim = gm.getByTestId('fog-aim');
  const box = (await aim.boundingBox())!;
  await aim.click({ position: { x: 13.5 * box.width / 16, y: 2.5 * box.height / 9 } });
  await change(() => gm.getByTestId('fog-apply').click());
  await groups.click();
  await dialog.getByText('Скрыто 2 из 2 · В тумане 1').waitFor();
  await capture('gm-groups');
  await submit('Показать');
  queue([guard, hero, wolf, leader], [guard, hero, wolf]);
  await tv.getByTitle('Волк · M6').waitFor();
  assert(!JSON.stringify(display.frames).includes(leader));
  assert(!JSON.stringify(display.frames).includes('Вожак'));
  await gm.getByTestId('fog-open').click();
  await gm.getByTestId('fog-reveal-all').click();
  await change(() => gm.getByTestId('fog-apply').click());
  queue([guard, hero, wolf, leader]);
  await tv.getByTitle('Вожак · N3').waitFor();
  await tv.screenshot({ path: resolve(screenshots, 'tv-groups.png'), animations: 'disabled' });

  // Hiding both the current and the next participant skips directly to the guard.
  await change(() => gm.getByRole('button', { name: 'Следующий ход', exact: true }).click());
  assert.equal(master.view.turn, hero);
  await change(() => gm.getByRole('button', { name: 'Следующий ход', exact: true }).click());
  assert.equal(master.view.turn, wolf);
  await groups.click();
  await submit('Скрыть');
  queue([guard, hero], [guard, hero], 2);
  await tv.getByTitle('Волк · M6').waitFor({ state: 'detached' });
  await groups.click();
  await button('Изменить группу · Засада у моста').click();
  await name.fill('Второй отряд');
  await dialog.getByRole('checkbox', { name: /Волк/ }).uncheck();
  await submit('Сохранить', true);
  assert.deepEqual(master.view.tokens.map(t => t.group), [undefined, undefined, 'Второй отряд', undefined]);
  await groups.click();
  await submit('Показать');
  queue([guard, hero, leader], [guard, hero, leader], 2);
  assert.deepEqual(display.view.tokens.map(t => t.id), [guard, leader, hero]);
  await groups.click();
  await button('Изменить группу · Второй отряд').click();
  await submit('Распустить', true);
  assert(master.view.tokens.every(t => !t.group));
  queue([guard, hero, leader], [guard, hero, leader], 2);
  assert.equal(master.sent.filter(cmd => cmd.type === 'group').length, 6);
  assert(!master.frames.some(frame => frame.type === 'reject'));
  assert.doesNotMatch(JSON.stringify(display.frames), /Засада у моста|Второй отряд|"group"|"hidden"/);
  assert.deepEqual(errors, []);
  console.log('Группы · 1366×768 · фокус, туман, два раунда, состав и приватность ТВ проверены.');
} finally {
  await browser.close();
  await app.close();
}
