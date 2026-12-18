/** Four isolated Chromium contexts with the actual table and sheet builds. */
import { assertBattleMap, battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices, type Page } from 'playwright';
import sharp from 'sharp';
import { registerTable } from '@vtt/server/table.ts';
import { coord, type Command, type Response, type Token } from '@vtt/shared/table/protocol.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';

const app = Fastify();
await app.register(fastifyStatic, { root: WEB_DIST });
await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const screenshots = ensureDir(resolve(DATA, 'lobby-e2e'));
const errors: Error[] = [];

async function screen(width: number, height: number, mobile = false) {
  const page = await browser.newPage({
    ...(mobile ? devices['Pixel 7'] : {}), viewport: { width, height }, deviceScaleFactor: 1,
  });
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e));
  const sent: Command[] = [];
  const received: Response[] = [];
  page.on('websocket', socket => {
    socket.on('framesent', ({ payload }) => sent.push(JSON.parse(payload.toString())));
    socket.on('framereceived', ({ payload }) => received.push(JSON.parse(payload.toString())));
  });
  const latest = () => received.filter(f => f.type === 'view').at(-1)!.view;
  return { page, sent, received, latest };
}

async function capture(page: Page, name: string) {
  assert(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth), name);
  await page.screenshot({ path: resolve(screenshots, name + '.png'), animations: 'disabled', maskColor: '#172121',
    mask: [page.locator('.invitation'), page.getByTestId('sheet-code'), page.locator('input[name=code]')] });
}

// Never accept a view, portrait, credential or even a location identifier
// before approval. Only a fast join may see the names of unclaimed heroes.
function unseated(frames: Response[], free: Token[] = []) {
  for (const frame of frames) {
    if (frame.type === 'reject') {
      assert.deepEqual(Object.keys(frame).sort(), ['reason', 'type']);
      continue;
    }
    assert(frame.type === 'ack' && Object.keys(frame).every(k => k === 'type' || k === 'waiting'));
    if (frame.waiting) {
      assert(Object.keys(frame.waiting).every(k => ['choices', 'hero', 'recovery', 'verification'].includes(k)));
      if (frame.waiting.verification) assert.match(frame.waiting.verification, /^\d{6}$/);
      assert.deepEqual(frame.waiting.choices, free.map(({ id, name, color }) => ({ id, name, color })));
      assert(!frame.waiting.hero || free.some(t => t.id === frame.waiting!.hero));
    }
  }
}

const portrait = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#5779bd' } }).jpeg().toBuffer();
const mage = {
  v: 1, id: 'wizard', name: 'Мира', created: true, raceId: 'human',
  classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
  base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 },
  hp: { current: 17, temp: 2 }, notes: 'Тайный дневник Миры',
  portrait: 'data:image/jpeg;base64,' + portrait.toString('base64'),
};
const waiting = (page: Page) => page.getByTestId('lobby-waiting');

async function loadSheet(sheet: Page, code: string) {
  await sheet.goto(origin + '/sheet/?code=' + code);
  const picking = sheet.waitForEvent('filechooser');
  await sheet.getByRole('button', { name: /Загрузить героя/ }).tap();
  await (await picking).setFiles({ name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mage)) });
  await sheet.getByRole('dialog').getByRole('button', { name: 'Добавить копию' }).tap();
  await sheet.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await sheet.getByRole('button', { name: 'Открыть стол' }).tap();
  assert.equal(await sheet.getByTestId('sheet-code').inputValue(), code);
  await sheet.getByTestId('sheet-join').tap();
  await sheet.getByTestId('sheet-session').getByTestId('lobby-waiting').waitFor();
  assert.equal(await sheet.getByTestId('lobby-choice').count(), 0);
}

try {
  const master = await screen(1366, 768);
  const display = await screen(1920, 1080);
  const guest = await screen(360, 800, true);
  const owner = await screen(360, 800, true);
  const { page: gm } = master, { page: tv } = display, { page: phone } = guest, { page: sheet } = owner;
  await gm.goto(origin + '/gm#' + key);
  const link = await gm.getByTestId('broadcast-open').getAttribute('href');
  assert(link?.startsWith('/display#'));
  await tv.goto(origin + link);
  const banner = tv.locator('.invitation strong');
  const old = await banner.innerText();
  const leader = master.latest().tokens.find(t => t.hidden)!;
  for (const name of ['Ивар', 'Лада']) {
    await gm.getByTitle('Герой без телефона').click();
    await gm.getByLabel('Имя', { exact: true }).fill(name);
    await gm.getByLabel('Скорость').fill('25');
    await gm.getByText('Поставить на карту').click();
    await gm.locator('.person').filter({ hasText: name }).getByText(/У мастера/).waitFor();
  }
  const free = master.latest().tokens.filter(t => t.kind === 'hero');
  const [first, second] = free;
  assert(first && second && free.length === 2);
  const lobby = gm.getByTestId('lobby');
  const request = (name: string) => lobby.getByTestId('lobby-request').filter({ hasText: name });
  const player = (id: string) => lobby.getByTestId('lobby-player').and(gm.locator('[data-id="' + id + '"]'));
  const start = lobby.getByTestId('lobby-start');
  const dialog = gm.getByRole('dialog');
  await gm.getByRole('button', { name: /^Пригласить/ }).click();
  await start.click();
  const code = await banner.filter({ hasNotText: old }).innerText();
  assert.match(code, /^\d{4}$/);
  assert.notEqual(old, code);
  await lobby.getByText('Вход с одобрением').waitFor();
  const before = display.received.length;
  async function quick(code: string, name: string) {
    const dismiss = phone.locator('.toast button');
    if (await dismiss.isVisible()) await dismiss.tap();
    await phone.getByLabel('Код комнаты').fill(code);
    await phone.getByLabel('Имя', { exact: true }).fill(name);
    await phone.getByLabel('Скорость').fill('30');
    await phone.getByRole('button', { name: 'Войти в игру' }).tap();
  }
  await phone.goto(origin + '/play');
  await quick(old, 'Старый код');
  await phone.getByRole('alert').filter({ hasText: /Проверьте код/ }).waitFor();
  assert(guest.received.some(r => r.type === 'reject' && r.reason === 'code'));
  await quick(code, 'Передумал');
  await waiting(phone).waitFor();
  await request('Передумал').waitFor();
  await phone.getByTestId('lobby-withdraw').tap();
  await request('Передумал').waitFor({ state: 'detached' });
  await quick(code, 'Случайный гость');
  await waiting(phone).waitFor();
  await request('Случайный гость').getByTestId('lobby-reject').click();
  await waiting(phone).waitFor({ state: 'detached' });

  await loadSheet(sheet, code);
  await request(mage.name).locator('img').waitFor();
  const session = sheet.getByTestId('sheet-session');
  await session.getByTestId('lobby-withdraw').tap();
  await request(mage.name).waitFor({ state: 'detached' });
  await session.getByTestId('sheet-join').tap();
  await session.getByTestId('lobby-waiting').waitFor();
  await request(mage.name).getByTestId('lobby-reject').click();
  await session.getByRole('alert').filter({ hasText: /Мастер отклонил заявку/ }).waitFor();
  await session.getByTestId('sheet-join').tap();
  await session.getByTestId('lobby-waiting').waitFor();
  await request(mage.name).locator('img').waitFor();
  await quick(code, 'Быстрый игрок');
  await waiting(phone).waitFor();
  const applicant = request('Быстрый игрок');
  const previous = await applicant.getAttribute('data-request');
  await phone.getByTestId('lobby-choice').selectOption(first.id);
  await applicant.getByText(/Выбран герой/).waitFor();
  assert.notEqual(await applicant.getAttribute('data-request'), previous);
  assert.equal(master.latest().lobby?.requests.find(r => !r.sheet)?.hero, first.id);
  assert.equal(master.latest().lobby?.requests.length, 2);
  for (const page of [phone, sheet]) assert.equal(await page.locator('.board').count(), 0);
  unseated(guest.received, free);
  unseated(owner.received);
  assert.equal(display.received.length, before, 'Unapproved requests reached the public display');
  await capture(gm, 'gm-queue-1366');
  await capture(sheet, 'sheet-waiting-360');
  await capture(phone, 'phone-waiting-360');
  await battlePhone(sheet);
  await battlePhone(phone);

  await applicant.getByTestId('lobby-accept').click();
  const hero = phone.locator('.phone .portraitButton h2');
  await hero.filter({ hasText: first.name }).waitFor();
  assert.equal(guest.latest().self, first.id);
  assert.equal(guest.latest().tokens.find(t => t.id === first.id)?.movement?.speed, 25);
  assert(!JSON.stringify(guest.received).includes(mage.name));
  unseated(owner.received);
  await request(mage.name).getByTestId('lobby-accept').click();
  await sheet.getByTestId('sheet-connected').waitFor();
  await session.waitFor({ state: 'hidden' });
  await assertBattleMap(sheet);
  const id = owner.latest().self, character = owner.latest().sheet?.characterId;
  assert(id && character);
  assert.equal(owner.sent.find(c => c.type === 'join')?.profile?.characterId, character);
  const mira = owner.latest().tokens.find(t => t.id === id)!;
  await tv.getByTitle(mage.name + ' · ' + coord(mira)).waitFor();
  assert.equal(master.latest().tokens.filter(t => t.kind === 'hero').length, 3);
  assert.equal(await player(id).getByTestId('lobby-reseat').count(), 0);
  await player(first.id).getByTestId('lobby-reseat').click();
  const target = player(first.id).getByTestId('lobby-target');
  assert.equal(await target.locator('option').count(), 2);
  await target.selectOption(second.id);
  await capture(gm, 'gm-reseat-1366');
  await player(first.id).getByTestId('lobby-assign').click();
  await hero.filter({ hasText: second.name }).waitFor();
  await player(first.id).getByText(/У мастера/).waitFor();
  assert.equal(guest.latest().self, second.id);
  await dialog.getByRole('button', { name: 'Закрыть вход', exact: true }).click();
  await banner.waitFor({ state: 'detached' });

  // A seat survives reload even with closed invitations, without another join.
  const beforeReload = [guest.sent.length, owner.sent.length];
  await phone.reload();
  await hero.filter({ hasText: second.name }).waitFor();
  await sheet.reload();
  await sheet.locator('.bottomnav').getByText('Бой', { exact: true }).tap();
  await sheet.getByTestId('sheet-connected').waitFor();
  assert.deepEqual(guest.sent.slice(beforeReload[0]).map(c => c.type), ['login']);
  assert.deepEqual(owner.sent.slice(beforeReload[1]).map(c => c.type), ['login']);
  assert.equal(guest.latest().self, second.id);
  assert.equal(owner.latest().self, id);
  assert.equal(owner.latest().sheet?.characterId, character);
  assert.equal(await lobby.getByTestId('lobby-request').count(), 0);

  async function revoke(actor: string) {
    const row = player(actor);
    await row.getByTestId('lobby-revoke').click();
    await row.getByTestId('lobby-confirm').click();
    await row.getByText(/У мастера/).waitFor();
  }
  const off = guest.received.length;
  await revoke(second.id);
  await phone.getByLabel('Код комнаты').waitFor();
  assert(guest.received.slice(off).some(f => f.type === 'reject' && f.reason === 'login'));
  await phone.reload();
  await phone.getByLabel('Код комнаты').waitFor();
  const lost = owner.received.length;
  await revoke(id);
  await sheet.getByTestId('sheet-connected').waitFor({ state: 'detached' });
  assert(owner.received.slice(lost).some(f => f.type === 'reject' && f.reason === 'login'));
  assert.equal(await sheet.getByTestId('table-map').count(), 0);
  await sheet.getByTestId('sheet-open-session').tap();
  await session.getByRole('alert').filter({ hasText: /Место больше недоступно/ }).waitFor();
  assert(master.latest().tokens.some(t => t.id === id && coord(t) === coord(mira)));
  unseated(guest.received.slice(off));

  // No quick guest may choose the revoked sheet hero. A session restart
  // invalidates the entire waiting room only after a second confirmation.
  await start.click();
  const reopened = await banner.filter({ hasNotText: code }).innerText();
  await quick(reopened, 'Резервная заявка');
  await waiting(phone).waitFor();
  await request('Резервная заявка').waitFor();
  assert.equal(await phone.getByTestId('lobby-choice').locator('option').count(), free.length + 1);
  await start.click();
  await lobby.getByTestId('lobby-confirm').waitFor();
  assert.equal(await banner.innerText(), reopened);
  await waiting(phone).waitFor();
  await lobby.getByTestId('lobby-confirm').click();
  const replacement = await banner.filter({ hasNotText: reopened }).innerText();
  assert.match(replacement, /^\d{4}$/);
  await waiting(phone).waitFor({ state: 'detached' });
  await request('Резервная заявка').waitFor({ state: 'detached' });
  assert(guest.received.slice(off).some(f => f.type === 'reject' && f.reason === 'code'));
  await session.getByTestId('sheet-code').fill(replacement);
  await session.getByTestId('sheet-join').tap();
  await waiting(sheet).getByTestId('return-verification').waitFor();
  await request(mage.name).getByTestId('lobby-accept').click();
  const confirm = request(mage.name).getByTestId('lobby-confirm');
  await confirm.waitFor();
  await waiting(sheet).waitFor();
  unseated(owner.received.slice(lost));
  await confirm.click();
  await sheet.getByTestId('sheet-connected').waitFor();
  assert.equal(owner.latest().self, id);
  assert.equal(owner.latest().sheet?.characterId, character);
  assert.equal(owner.latest().tokens.filter(t => t.name === mage.name).length, 1);
  await sheet.getByTitle(mage.name + ' · ' + coord(mira)).waitFor();
  unseated(guest.received.slice(off), free);
  assert.equal(await phone.locator('.board').count(), 0);

  const resume = lobby.getByTestId('lobby-resume');
  async function pausedLobby(name: string) {
    await gm.getByRole('button', { name: /^Пригласить/ }).click();
    await lobby.getByTestId('lobby-paused').waitFor();
    await tv.getByTestId('intermission').waitFor();
    assert.equal(await resume.textContent(), 'Открыть игрокам «' + name + '»');
    assert.equal(await start.count(), 0);
    assert.equal(await dialog.getByRole('button', { name: 'Открыть вход' }).count(), 0);
    for (const page of [gm, tv]) assert.equal(await page.locator('.invitation').count(), 0);
    assert.equal(display.latest().invite, undefined);
    assert.equal(display.latest().locationId, undefined);
  }

  // The old room stays moderated. The GM may have a different scene selected:
  // resuming the lobby must only reveal the live scene and keep the same code.
  const active = master.latest().locationName!;
  const draft = 'Закрытая башня';
  await gm.keyboard.press('Escape');
  await gm.getByTestId('broadcast-curtain').click();
  await tv.getByTestId('intermission').waitFor();
  await gm.getByTestId('locations-open').click();
  await gm.getByTestId('location-new').click();
  await gm.getByTestId('location-name-input').fill(draft);
  await gm.getByTestId('location-save').click();
  await gm.getByTestId('location-name').filter({ hasText: draft }).waitFor();
  await gm.getByTestId('broadcast-preview').click();
  const preview = gm.getByTestId('broadcast-preview-frame').contentFrame();
  await preview.locator('.board').waitFor();
  assert.equal(await preview.locator('.invitation').count(), 0);
  await gm.keyboard.press('Escape');
  await pausedLobby(active);
  assert(!(await dialog.innerText()).includes(draft));
  assert(!(await dialog.innerText()).includes(replacement));
  await capture(gm, 'gm-paused-1366');
  await resume.click();
  await lobby.getByText('Вход с одобрением').waitFor();
  assert.equal(await banner.innerText(), replacement);
  assert.equal(display.latest().locationName, active);
  assert.equal(master.latest().locationName, draft);
  await sheet.getByTitle(mage.name + ' · ' + coord(mira)).waitFor();
  assert.equal(owner.latest().self, id);

  // A fresh campaign starts closed behind a curtain. Opening just the scene
  // does not allow instant entry. Only the next explicit action creates a QR.
  await gm.keyboard.press('Escape');
  await gm.getByTestId('campaign-open').click();
  await gm.getByTestId('campaign-create').click();
  await gm.getByTestId('campaign-name').fill('Зимняя партия');
  await gm.getByTestId('campaign-save').click();
  await gm.getByTestId('campaign-open').filter({ hasText: 'Зимняя партия' }).waitFor();
  const newLink = await gm.getByTestId('broadcast-open').getAttribute('href');
  assert(newLink?.startsWith('/display#') && newLink !== link);
  await tv.goto('about:blank');
  await tv.goto(origin + newLink);
  await pausedLobby('Первая сцена');
  assert.equal(master.latest().invite, undefined);
  assert.equal(await gm.getByText(/Игроки войдут по QR/).count(), 0);
  await resume.click();
  await lobby.getByText('Вход закрыт').waitFor();
  await tv.locator('.board').waitFor();
  assert.equal(await banner.count(), 0);
  assert.equal(await dialog.locator('.invitation').count(), 0);
  await start.click();
  const fresh = await banner.innerText();
  assert.match(fresh, /^\d{4}$/);
  assert.equal(await dialog.locator('.invitation strong').innerText(), fresh);
  await quick(fresh, 'Новый гость');
  await waiting(phone).waitFor();
  await request('Новый гость').getByTestId('lobby-accept').click();
  await hero.filter({ hasText: 'Новый гость' }).waitFor();
  await gm.keyboard.press('Escape');
  await gm.getByTestId('broadcast-curtain').click();
  await pausedLobby('Первая сцена');
  await lobby.getByTestId('lobby-stop').click();
  await lobby.getByTestId('lobby-stop').waitFor({ state: 'detached' });
  assert(master.latest().curtain && !master.latest().invite);
  await resume.click();
  await lobby.getByText('Вход закрыт').waitFor();
  await tv.locator('.board').waitFor();
  assert.equal(await banner.count(), 0);
  await hero.filter({ hasText: 'Новый гость' }).waitFor();

  for (const client of [guest, owner, display]) {
    const wire = JSON.stringify(client.received);
    for (const secret of [key, leader.id, leader.name, draft, 'Случайный гость', 'Передумал', 'Быстрый игрок', 'Резервная заявка']) {
      assert(!wire.includes(secret), 'Private GM or applicant data reached a public client');
    }
    assert(!/"lobby"|"requests"|"gmHeroes"|"displayKey"|"sheetHeroes"|"playUrl"/.test(wire));
    if (client !== owner) assert(!wire.includes(character));
  }
  assert(!JSON.stringify(owner.sent).includes(mage.notes));
  assert.deepEqual(errors, []);
  console.log('Вход, ожидание, допуск, передача, отзыв, приватная пауза и новая кампания проверены в четырёх окнах.');
} finally {
  await browser.close();
  await app.close();
}
