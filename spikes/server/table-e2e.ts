/** test:table [--lan [IPv4]]. Isolated DB, only requests from this computer. */
import { battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices, type Page } from 'playwright';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { WEB_DIST, DATA, ensureDir, args } from './paths.ts';
import { lanAddresses } from '@vtt/server/lan.ts';
import { registerTable } from '@vtt/server/table.ts';
import { checkQuickControl, checkSpent, rehearseActions, rehearseSecondRound, tapCell } from './actions-e2e.ts';
import { rehearseAreas } from './areas-e2e.ts';
import { rehearseFog } from './fog-e2e.ts';
import { rehearseParty } from './party-e2e.ts';
import { checkReinforcement, checkReturnedHealth, rehearseHealth, returnToCombat } from './health-e2e.ts';
import { rehearseLocations } from './locations-e2e.ts';
import { rehearseMaps } from './maps-e2e.ts';
import { rehearseOpportunities } from './opportunities-e2e.ts';

const lan = args().lan;
const host = !lan ? '127.0.0.1' : lanAddresses().find(a => lan === true || a.ip === lan)?.ip;
if (!host) throw Error('Не найден локальный IPv4 для --lan. Проверьте адрес сетевого адаптера.');
const app = Fastify();
app.addHook('onRequest', async (req, reply) => {
  if (req.ip !== host) return reply.code(403).send();
});
await app.register(fastifyStatic, { root: WEB_DIST });
await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host, port: 0 });
console.log('Адрес для HTTP и WebSocket', origin);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const screenshots = ensureDir(resolve(DATA, 'table-e2e'));
const errors: Error[] = [];
function observe(page: Page) {
  page.on('pageerror', e => errors.push(e));
  page.setDefaultTimeout(5000);
}
async function screen(width: number, height: number, mobile = false) {
  const page = await browser.newPage({
    ...(mobile ? devices['Pixel 7'] : {}), viewport: { width, height }, deviceScaleFactor: 1,
  });
  observe(page);
  return page;
}
async function capture(page: Page, name: string) {
  assert(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: resolve(screenshots, name + '.png'), animations: 'disabled' });
}

// Keep the token inside the browser. Simulate the old localStorage-only app
// on the first reload, then check migration and eventual revocation.
async function storedSeat(page: Page, state: 'legacy' | 'saved' | 'revoked') {
  await page.waitForFunction(() => localStorage.getItem('rehearsal.play') === null);
  const ok = await page.evaluate(`new Promise((resolve, reject) => {
    const request = indexedDB.open('dnd-vtt-player');
    request.onerror = request.onupgradeneeded = () => reject(Error('Missing player database'));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('seats', 'readwrite');
      db.close();
      const seats = tx.objectStore('seats');
      const item = seats.get('rehearsal.play');
      item.onsuccess = () => {
        if (${state === 'legacy'} && item.result) {
          localStorage.setItem('rehearsal.play', item.result);
          seats.delete('rehearsal.play');
        }
      };
      tx.onabort = () => reject(Error('Seat transaction aborted'));
      tx.oncomplete = () => resolve(${state === 'revoked'} ? item.result === undefined : item.result?.length === 48);
    };
  })`);
  assert(ok, 'Unexpected player storage state: ' + state);
}

try {
  const gm = await screen(1366, 768);
  let phone = await screen(360, 800, true);
  const other = await screen(390, 844, true);
  await gm.goto(origin + '/gm#' + key);
  await gm.waitForSelector('.board');
  const opened = gm.context().waitForEvent('page', { timeout: 5000 });
  await gm.getByTestId('broadcast-open').click();
  const tv = await opened;
  observe(tv);
  await tv.setViewportSize({ width: 1920, height: 1080 });
  await tv.waitForSelector('.invitation img');
  assert.equal(await tv.evaluate(() => !!Reflect.get(globalThis, 'opener') || !!sessionStorage.getItem('rehearsal.gm')), false);
  const code = await tv.locator('.invitation strong').innerText();
  const sheet = existsSync(resolve(WEB_DIST, 'sheet/index.html'));
  const invitation = origin + (sheet ? '/sheet/?code=' : '/j/') + code;
  assert.equal(await tv.getByTestId('invite-address').innerText(), origin);
  const qr = (await tv.locator('.invitation img').getAttribute('src'))!;
  const pixels = (png: Buffer) => sharp(png).greyscale().raw().toBuffer();
  const actual = await pixels(Buffer.from(qr.split(',')[1]!, 'base64'));
  const expected = await pixels(await QRCode.toBuffer(invitation, { width: 420, margin: 3 }));
  assert(actual.equals(expected), 'Invitation QR must point at the test server and port');
  const response = await phone.goto(invitation);
  assert.equal((await response?.serverAddr())?.ipAddress, host);
  if (sheet) {
    await phone.getByTestId('game-quick-join').tap();
    await phone.waitForURL(origin + '/j/' + code);
  }
  assert.equal(await phone.evaluate(() => Reflect.get(navigator, 'maxTouchPoints') > 0 && /Mobile/.test(navigator.userAgent)), true);
  await phone.getByLabel('Имя').fill('Астрид');
  await phone.getByLabel('Скорость').fill('20');
  await phone.locator('input[type=file]').setInputFiles(resolve(WEB_DIST, 'icon-192.png'));
  await phone.waitForSelector('.crop canvas');
  await battlePhone(phone);
  await phone.getByText('Войти в игру').tap();
  await phone.waitForSelector('.phone');
  await other.goto(origin + '/play');
  await other.getByLabel('Код комнаты').fill(code);
  await other.getByLabel('Имя').fill('Ивар');
  await other.getByLabel('Скорость').fill('30');
  await other.getByTitle('Сиреневый').tap();
  await battlePhone(other);
  await other.getByText('Войти в игру').tap();
  await other.waitForSelector('.phone');
  await gm.getByText('Закрыть вход и убрать QR с ТВ').click();
  await tv.waitForSelector('.invitation', { state: 'detached' });
  await tapCell(phone, 3, 4);
  await phone.getByText('Переместить · D5').tap();
  await tv.getByTitle('Астрид · D5').waitFor();
  await storedSeat(phone, 'legacy');
  await phone.reload();
  await phone.getByTitle('Астрид · D5').waitFor();
  await storedSeat(phone, 'saved');
  await capture(phone, 'phone-free');
  await other.getByTitle('Облик героя').tap();
  await other.getByLabel('Имя').fill('Гром');
  await other.getByText('Сохранить').tap();
  await tv.getByText('Гром').waitFor();
  // The TV can receive the new name before the editing phone gets its ACK.
  // Wait for that phone to dismiss the modal before tapping its map.
  await other.locator('dialog[open]').waitFor({ state: 'detached' });
  await other.locator('.piece[title^="Гром ·"]').waitFor();
  await tapCell(other, 4, 5);
  await other.getByText('Переместить · E6').tap();
  await tv.getByTitle('Гром · E6').waitFor();
  // Change the position from the PC while the phone has no network.
  await phone.context().setOffline(true);
  await phone.locator('[inert] > .phone').waitFor();
  await gm.locator('.person').getByText('Астрид').click();
  const fieldBefore = (await gm.locator('.board').boundingBox())!;
  await gm.mouse.click(fieldBefore.x + 4.5 * fieldBefore.width / 16, fieldBefore.y + 4.5 * fieldBefore.height / 9);
  await tv.getByTitle('Астрид · E5').waitFor();
  await phone.getByTitle('Астрид · D5').waitFor();
  await phone.context().setOffline(false);
  await phone.getByTitle('Астрид · E5').waitFor();
  await phone.locator('[inert] > .phone').waitFor({ state: 'detached' });
  await tapCell(phone, 3, 4);
  await phone.getByText('Переместить · D5').tap();
  await tv.getByTitle('Астрид · D5').waitFor();
  await gm.getByText('Передать ход').click();
  await phone.getByText('Ваш ход').waitFor();
  await other.locator('.initiative-current').filter({ hasText: 'Астрид' }).waitFor();
  assert(await other.getByTestId('action-action').isDisabled());
  await tv.locator('.banner').waitFor();
  await tapCell(phone, 6, 2);
  await phone.getByText('Останется 5 фт').waitFor();
  const confirmMove = phone.getByText('Переместить · G3');
  await checkQuickControl(confirmMove);
  await capture(phone, 'phone');
  await confirmMove.tap();
  await tv.getByTitle('Астрид · G3').waitFor();
  await phone.getByText('5 / 20 фт').waitFor();
  await phone.reload();
  await phone.getByText('5 / 20 фт').waitFor();
  await tapCell(phone, 8, 2);
  await phone.getByText('Не хватает 5 фт').waitFor();
  assert.equal(await phone.getByText('Переместить · I3').count(), 0);
  await capture(phone, 'phone-range');
  await phone.getByTitle('Отмена').tap();
  await rehearseActions(gm, phone, other, tv, capture);
  await capture(gm, 'gm');
  await capture(tv, 'tv');
  // Record physical rolls and keep the current turn unchanged during sorting.
  await gm.getByRole('button', { name: 'Инициатива', exact: true }).click();
  await gm.getByLabel('Результат · Астрид').fill('20');
  await gm.getByLabel('Результат · Гром').fill('11');
  await gm.getByLabel('Результат · Волк').fill('13');
  await gm.getByRole('button', { name: 'По результатам', exact: true }).click();
  assert.equal(await gm.locator('.initiative-editor').getByText('Вожак').count(), 0);
  await capture(gm, 'initiative');
  await gm.locator('.initiative-editor button[type=submit]').click();
  await tv.locator('[data-initiative-role=next]').getByText('Волк').waitFor();
  await phone.getByText('5 / 20 фт').waitFor();
  await checkSpent(phone, 'action', true);
  await checkSpent(other, 'reaction', true);

  await rehearseHealth(gm, phone, tv, capture);
  // Close the public screens, reconnect the display and recover a seat mid-turn.
  await gm.getByTestId('broadcast-curtain').click();
  for (const page of [tv, phone, other]) {
    await page.getByTestId('intermission').waitFor();
    assert.equal(await page.locator('.board, .invitation, .banner').count(), 0);
  }
  await tv.reload();
  await tv.getByTestId('intermission').waitFor();
  await capture(tv, 'intermission');
  const previous = phone;
  await gm.getByTitle('Передать героя на другой телефон').click();
  await gm.locator('.recovery-link img').waitFor();
  const playUrl = await gm.locator('.recovery-link small').innerText();
  assert.equal(playUrl, origin + '/play');
  phone = await screen(800, 360, true);
  await phone.goto(playUrl);
  await phone.getByRole('button', { name: 'Вернуть героя' }).tap();
  const pin = await phone.locator('.recovery-code output').innerText();
  assert.match(pin, /^\d{6}$/);
  await gm.getByLabel('Код с нового телефона').fill(pin);
  assert(await gm.locator('.recovery-link p').evaluate(el => el.scrollHeight <= el.clientHeight + 1));
  await capture(gm, 'transfer');
  await gm.getByRole('button', { name: 'Передать героя', exact: true }).click();
  await previous.getByText('Место больше недоступно.', { exact: false }).waitFor();
  await storedSeat(previous, 'revoked');
  await phone.getByTestId('intermission').waitFor();
  await phone.reload();
  await phone.getByTestId('intermission').waitFor();
  await gm.getByTestId('broadcast-preview').click();
  const preview = gm.frameLocator('[data-testid=broadcast-preview-frame]');
  await preview.getByTitle('Астрид · G3').waitFor();
  assert.equal(await preview.getByText('Вожак').count(), 0);
  assert.match(await gm.getByTestId('broadcast-windows').innerText(), /1$/);
  // A populated canvas bitmap can still render as a plain background in an iframe.
  // Sample the actual bridge in the composited screenshot, clear of labels and tokens.
  const frame = await gm.getByTestId('broadcast-preview-screen').screenshot();
  const { width, height } = await sharp(frame).metadata();
  const [red, green] = await sharp(frame).extract({
    left: Math.floor(width / 2) - 5, top: Math.floor(height * .56) - 5, width: 10, height: 10,
  }).removeAlpha().resize(1, 1).raw().toBuffer();
  assert(red! > 80 && green! > 80, 'The stone bridge should be visible in the preview');
  assert(await gm.locator('dialog').evaluate(el => el.scrollHeight <= el.clientHeight + 1), 'Preview actions must fit without scrolling');
  await capture(gm, 'broadcast');
  await gm.getByTestId('broadcast-preview-curtain').click();
  await tv.getByTitle('Астрид · G3').waitFor();
  await phone.getByText('5 / 20 фт').waitFor();
  await phone.getByText('Ваш ход').waitFor();
  await checkSpent(phone, 'action', true);
  await checkSpent(phone, 'bonus', true);
  await capture(phone, 'phone-transferred');

  // Show a portrait mid-turn. Keyboard shortcuts must not escape the modal.
  await gm.getByTestId('presentation-open').click();
  await gm.getByTestId('presentation-preview-image').waitFor();
  await gm.getByTestId('presentation-caption').pressSequentially('H');
  await gm.keyboard.press('Space');
  await gm.getByTestId('presentation-caption').fill('Незнакомка у переправы');
  await capture(gm, 'presentation');
  await gm.getByTestId('presentation-submit').click();
  await tv.getByText('Незнакомка у переправы').waitFor();
  await phone.getByText('Игра на паузе', { exact: false }).waitFor();
  assert.equal(await phone.getByText('Завершить ход').count(), 0);
  assert.equal(await tv.locator('.board, .banner, .invitation').count(), 0);
  await tv.reload();
  await tv.getByTestId('presentation-image').waitFor();
  await gm.getByTestId('presentation-open').click();
  await gm.getByTestId('presentation-file').setInputFiles(resolve(WEB_DIST, 'icon-512.png'));
  await gm.getByTestId('presentation-caption').fill('Знак на воротах');
  await gm.getByTestId('presentation-submit').click();
  await tv.getByText('Знак на воротах').waitFor();
  await capture(tv, 'tv-handout');
  await gm.getByTestId('presentation-clear').click();
  await returnToCombat(gm, phone, tv);
  await tv.getByTitle('Астрид · G3').waitFor();
  await phone.getByText('5 / 20 фт').waitFor();
  await checkSpent(phone, 'bonus', true);
  await checkSpent(other, 'reaction', true);
  await gm.getByRole('button', { name: 'Инициатива', exact: true }).click();
  await phone.getByText('Завершить ход').tap();
  await tv.locator('[data-initiative-role=current]').getByText('Волк').waitFor();
  await gm.getByText('Загрузить текущую очередь').waitFor();
  assert(await gm.locator('.initiative-editor button[type=submit]').isDisabled());
  await gm.getByText('Загрузить текущую очередь').click();
  await gm.keyboard.press('Escape');
  await gm.locator('.scene h2').click();
  await gm.keyboard.press('Space');
  await other.getByText('Ваш ход').waitFor();
  await checkSpent(other, 'reaction', false);
  await phone.getByTestId('action-reaction').tap();
  await checkSpent(phone, 'reaction', true);
  await other.getByText('Завершить ход').tap();
  await tv.locator('[data-initiative-role=current]').getByText('Дозорный').waitFor();
  await gm.getByText('Следующий ход', { exact: true }).click();
  await phone.getByText('Раунд 2').waitFor();
  await phone.getByText('20 / 20 фт').waitFor();
  await rehearseSecondRound(gm, phone, tv, capture);
  await gm.getByTitle('Завершить бой').click();
  const finish = gm.getByRole('dialog', { name: 'Завершить бой' });
  assert.equal(await finish.getByRole('checkbox', { name: /Астрид|Гром/ }).count(), 0);
  await finish.getByRole('checkbox', { name: /Вожак/ }).check();
  await gm.keyboard.press('Escape');
  await finish.waitFor({ state: 'detached' });
  await phone.getByText('Ваш ход').waitFor();
  await gm.getByTitle('Завершить бой').click();
  await finish.waitFor();
  assert.equal(await finish.locator('input:checked').count(), 0);
  await finish.getByRole('button', { name: 'Завершить бой', exact: true }).click();
  await gm.getByTitle('Вожак · N3').waitFor();
  await rehearseOpportunities(gm, tv, phone, other, capture);
  await gm.getByTestId('bestiary-open').click();
  await gm.getByTestId('bestiary-manual').click();
  await gm.getByLabel('Имя').fill('Тролль');
  await gm.locator('form.editor summary').click();
  await gm.getByLabel('Заметка мастера').fill('Пароль');
  await gm.getByText('Поставить на карту').click();
  await gm.locator('.details h3').getByText('Тролль').waitFor();
  assert.equal(await tv.getByText('Тролль').count(), 0);
  await gm.locator('.details').getByText('Показать').click();
  await tv.getByText('Тролль').waitFor();
  await gm.getByTitle('Создать копию').click();
  assert.equal(await gm.getByLabel('Имя').inputValue(), 'Тролль 2');
  await gm.getByText('Поставить на карту').click();
  await gm.locator('.details h3').getByText('Тролль 2').waitFor();
  await gm.locator('.details').getByTitle('Удалить').click();
  await gm.locator('dialog').getByText('Удалить', { exact: true }).click();
  await gm.locator('dialog').waitFor({ state: 'detached' });
  const board = (await gm.locator('.board').boundingBox())!;
  const point = (x: number, y: number) => [board.x + (x+.5)*board.width/16, board.y + (y+.5)*board.height/9] as const;
  await gm.mouse.move(...point(10, 4));
  await gm.mouse.down();
  await gm.mouse.move(...point(9, 3), { steps: 7 });
  await gm.mouse.up();
  await tv.getByTitle('Дозорный · J4').waitFor();
  await gm.locator('.board').drop({ files: resolve(WEB_DIST, 'icon-192.png') }, { position: { x: 90, y: 90 } });
  await gm.locator('dialog .crop canvas').waitFor();
  assert.equal(await gm.getByLabel('Имя').inputValue(), 'icon-192');
  await gm.getByLabel('Имя').fill('Тень');
  await gm.getByText('Поставить на карту').click();
  await gm.locator('.details h3').getByText('Тень').waitFor();
  await gm.locator('.details').getByText('Показать').click();
  await tv.locator('.piece', { hasText: 'Тень' }).locator('img').waitFor();
  await rehearseMaps(gm, tv, phone, other, capture, rehearseFog);
  await gm.getByTestId('bestiary-open').click();
  await gm.getByTestId('bestiary-manual').click();
  await gm.getByLabel('Имя').fill('Страж');
  await gm.getByLabel('Количество').fill('3');
  await gm.locator('form.editor summary').click();
  await gm.getByLabel('Максимум хитов').fill('18');
  await gm.getByLabel('Скорость').fill('10');
  await gm.getByLabel('Показать группу и начать бой').check();
  await capture(gm, 'group');
  await gm.getByText('Поставить на карту').click();
  await tv.locator('.board').getByText('Страж 3', { exact: true }).waitFor();
  await gm.locator('.details h3').getByText('Страж 1').waitFor();
  const field = (await gm.locator('.board').boundingBox())!;
  await gm.mouse.click(field.x + 7.5 * field.width / 16, field.y + 4.5 * field.height / 9);
  await gm.getByText('Перенести вручную').waitFor();
  await capture(gm, 'gm-range');
  await gm.getByTitle('Отмена').click();
  await gm.mouse.click(field.x + 2.5 * field.width / 16, field.y + 1.5 * field.height / 9);
  await gm.getByText('Переместить · C2').click();
  await tv.getByTitle('Страж 1 · C2').waitFor();
  await gm.getByText('5 / 10 фт').waitFor();
  await gm.locator('.person').getByText('Страж 2').click();
  await gm.getByText('Передать ход').click();
  await gm.getByText('10 / 10 фт').waitFor();
  // A third player can start from the PC and pick up a phone later, with the lobby closed.
  await gm.getByTitle('Герой без телефона').click();
  await gm.getByLabel('Имя').fill('Мира');
  await gm.getByLabel('Скорость').fill('25');
  await gm.getByText('Поставить на карту').click();
  await gm.locator('.person').filter({ hasText: 'Мира' }).getByText('У мастера', { exact: false }).waitFor();
  await gm.getByText('Передать ход').click();
  await tv.locator('[data-initiative-role=current]').getByText('Мира').waitFor();
  await previous.getByRole('button', { name: 'Вернуть героя' }).tap();
  const thirdPin = await previous.locator('.recovery-code output').innerText();
  await gm.getByTitle('Передать героя на другой телефон').click();
  await gm.getByLabel('Код с нового телефона').fill(thirdPin);
  await gm.getByRole('button', { name: 'Передать героя', exact: true }).click();
  await previous.getByText('Ваш ход').waitFor();
  await previous.getByText('25 / 25 фт').waitFor();
  await gm.locator('.person').filter({ hasText: 'Мира' }).getByText('В сети', { exact: false }).waitFor();
  await checkReinforcement(gm, tv, previous, capture);
  await previous.getByTestId('action-disengage').tap();
  await checkSpent(previous, 'action', true);
  await rehearseLocations(gm, tv, [phone, other, previous], capture);
  await checkSpent(previous, 'action', true);
  assert.equal(await previous.getByTestId('action-disengage').getAttribute('aria-pressed'), 'true');
  await checkReturnedHealth(gm, tv, phone);
  await rehearseAreas(gm, tv, previous, [phone, other], capture);
  await rehearseParty(gm, tv, previous, other, capture);
  assert.deepEqual(errors, []);
  console.log('Репетиция пройдена. Снимки экранов в', screenshots);
} finally {
  await browser.close();
  await app.close();
}
