/** Every way into the campaign, in real browsers: the GM, the TV, two phones without a sheet and the sheet.
 * Nobody lets a player in, and closing the program takes nobody from the table. */
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { chromium, devices, type Page } from 'playwright';
import { registerTable } from '@vtt/server/table.ts';
import { coord, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { battlePhone } from './battle-phone.ts';
import { figure, find, shows } from './find.ts';
import { curtain } from './hero-live.ts';
import { atTable, battle, myTurn } from './hud.ts';
import { handTurn, hands, tvPath } from './master.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { bringFile } from './sheet-admission.ts';
import { sheetHeroes } from './sheet-heroes.ts';
import { heroBadge, sheetId, sheetTab, tableStatus } from './sheet-page.ts';

const folder = mkdtempSync(join(tmpdir(), 'vtt-lobby-')), db = join(folder, 'rehearsal.sqlite');
let app: FastifyInstance, origin = '', key = '';
/** The program of the GM. Started again, it stands at the same address with the same files. */
async function start(port = 0) {
  app = Fastify();
  await app.register(fastifyStatic, { root: WEB_DIST });
  await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
  key = registerTable(app, db, () => origin);
  origin = await app.listen({ host: '127.0.0.1', port });
}
await start();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const screenshots = ensureDir(resolve(DATA, 'lobby-e2e'));
const errors: Error[] = [], pages: Page[] = [];

async function screen(width: number, height: number, mobile = false) {
  const page = await browser.newPage({
    ...(mobile ? devices['Pixel 7'] : {}), viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block',
  });
  pages.push(page);
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e));
  const sent: Command[] = [], received: Response[] = [];
  page.on('websocket', socket => {
    socket.on('framesent', ({ payload }) => sent.push(JSON.parse(payload.toString())));
    socket.on('framereceived', ({ payload }) => received.push(JSON.parse(payload.toString())));
  });
  const latest = () => received.filter(f => f.type === 'view').at(-1)!.view;
  return { page, sent, received, latest };
}
type Screen = Awaited<ReturnType<typeof screen>>;
const phone = () => screen(360, 800, true);

/** There is one campaign without a beginning or an end, and nobody asks to be let in. */
async function plain(page: Page) {
  const text = await page.evaluate<string>('document.body.innerText');
  assert.doesNotMatch(text, /сесси|встреч|заявк/i, 'Старое слово на экране');
}
async function capture(page: Page, name: string) {
  assert(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth), name);
  await plain(page);
  await page.screenshot({ path: resolve(screenshots, name + '.png'), animations: 'disabled', maskColor: '#172121',
    mask: [page.getByTestId(testId('sheet-code')), page.getByTestId(testId('return-code'))] });
}
async function until(ok: () => unknown, what: string) {
  for (let i = 0; i < 300 && !ok(); i++) await new Promise(done => setTimeout(done, 20));
  assert(ok(), 'Не дождались: ' + what);
}
const heroOf = (client: Screen) => client.latest().tokens.find(t => t.id === client.latest().self)!;

/** A quick hero without a sheet. The code is asked only when the address has none. */
async function quick(page: Page, name: string, code?: string) {
  if (code) await page.getByTestId(testId('return-code')).fill(code);
  await page.getByTestId(testId('figure-form-name')).fill(name);
  await page.getByTestId(testId('figure-form-speed')).fill('30');
  await page.getByTestId(testId('figure-form-save')).tap();
}
/** The map is there at once. A phone shows it in landscape. */
async function onMap({ page, latest }: Screen) {
  await atTable(page);
  await battlePhone(page);
  await figure(page, { id: latest().self }).waitFor();
}
/** From the sheet, or from the page without it: that one leads to the sheet with the same nickname by itself. */
async function returnBy(page: Page, nickname: string, code: string, entry = false) {
  await page.goto(origin + (entry ? '/j/' : '/sheet/?code=') + code);
  if (!entry) await page.getByTestId(testId('game-return')).tap();
  await page.getByTestId(testId('return-name')).fill(nickname);
  if (entry) await capture(page, '3-return-by-nickname-360');
  await page.getByTestId(testId('return-confirm')).tap();
  if (entry) await page.waitForURL(origin + '/sheet/**');
}
const closedMap = (page: Page) => shows(page, 'sheet-closed', 'Карта закрыта').first().waitFor();
/** The hero is played on another phone. The sheet can be read, and one button takes him back. */
async function isTaken(page: Page) {
  const word = find(page, 'sheet-away', { place: 'taken' });
  await word.getByRole('status').filter({ hasText: 'Герой открыт на другом телефоне' }).waitFor();
  await word.getByTestId(testId('sheet-take')).filter({ hasText: 'Вернуть сюда' }).waitFor();
}

try {
  const [mira, lev] = await sheetHeroes();
  assert(mira && lev);
  const master = await screen(1366, 768), display = await screen(1920, 1080);
  const guest = await phone(), owner = await phone();
  const { page: gm } = master, { page: tv } = display, { page: first } = guest, { page: sheet } = owner;
  const stand = hands(gm, { origin, key, tv });
  await gm.goto(origin + '/gm#' + key);
  await tv.goto(origin + await tvPath(stand));
  const banner = tv.getByTestId(testId('invite-code'));
  const code = await banner.innerText();
  assert.match(code, /^\d{4}$/);
  await tv.getByTestId(testId('invite-qr')).waitFor();
  const leader = master.latest().tokens.find(t => t.hidden)!;
  const lobby = gm.getByTestId(testId('lobby'));
  const player = (id: string, state = {}) => find(lobby, 'lobby-player', { id, ...state });
  const players = async () => { await gm.getByTestId(testId('invite-open')).click(); await lobby.waitFor(); };
  const away = async () => { await gm.keyboard.press('Escape'); await lobby.waitFor({ state: 'detached' }); };
  const heroes = () => master.latest().tokens.filter(t => t.kind === 'hero');

  // 1. A quick hero from the QR: the map at once. A wrong code opens nothing.
  await first.goto(origin + '/play');
  await quick(first, 'Ивар', code === '0000' ? '0001' : '0000');
  await first.getByRole('alert').filter({ hasText: 'Проверьте код' }).waitFor();
  assert.equal(heroes().length, 0);
  const invitation = origin + '/sheet/?code=' + code;
  await first.goto(invitation);
  await first.getByTestId(testId('game-quick-join')).tap();
  await first.waitForURL(origin + '/j/' + code);
  await capture(first, '1-entry-360');
  await quick(first, 'Ивар');
  await onMap(guest);
  const ivar = guest.latest().self!;
  await figure(tv, { id: ivar }).waitFor();
  await capture(first, '1-quick-hero-800');
  await players();
  await player(ivar, { seat: 'online' }).waitFor();
  await away();

  // 2. A file of a hero behind the curtain. The TV has the QR on the splash, the sheet works without the map.
  await curtain(stand, true);
  await tv.getByTestId(testId('intermission')).getByTestId(testId('invite-qr')).waitFor();
  assert.equal(await banner.innerText(), code);
  assert.equal(await tv.getByTestId(testId('next-field')).count(), 0);
  await capture(tv, '2-splash-with-qr-1920');
  await first.getByTestId(testId('intermission')).filter({ hasText: 'Вы за столом. Мастер скоро откроет карту' }).waitFor();
  await capture(first, '2-closed-map-800');
  await bringFile(sheet, invitation, mira, 'Сова');
  await closedMap(sheet);
  const id = owner.latest().self!;
  assert.equal(owner.latest().sheet?.characterId, mira.profile.characterId);
  assert.equal(await battle(sheet).count(), 0);
  await sheetTab(sheet, 'Вещи').tap();
  await closedMap(sheet);
  await sheet.getByTestId(sheetId('hero-money-gp')).fill('27');
  await sheet.getByTestId(sheetId('hero-money-gp')).press('Enter');
  await until(() => master.latest().heroCards?.[id]?.money?.gp === 27, 'золото из листа под занавесом');
  await sheet.evaluate('scrollTo(0, 0)');
  await capture(sheet, '2-sheet-behind-curtain-360');
  // Down in the sheet the player still has to see that somebody else plays the hero now.
  await sheet.evaluate('scrollTo(0, 500)');

  // 3. A clean browser and the nickname. The former phone keeps its place and takes the hero back.
  const spare = await phone();
  await returnBy(spare.page, 'Сова', code, true);
  await closedMap(spare.page);
  assert.equal(spare.latest().self, id);
  assert.equal(spare.latest().sheet?.money?.gp, 27);
  await isTaken(sheet);
  const strip = (await find(sheet, 'sheet-away').boundingBox())!;
  assert(strip.y >= 60 && strip.y + strip.height <= 740, 'Полоса ушла с экрана: ' + strip.y);
  await capture(sheet, '3-taken-360');
  await until(() => JSON.stringify(master.latest().log ?? []).includes('Герой открыт на другом телефоне'), 'строка в журнале мастера');
  await sheet.getByTestId(testId('sheet-take')).tap();
  await closedMap(sheet);
  await isTaken(spare.page);
  assert.equal(heroes().filter(t => t.name === mira.name).length, 1);

  // 4. Two heroes of one nickname. The player chooses his own from the list.
  const friend = await phone();
  await bringFile(friend.page, invitation, lev, 'сова');
  await closedMap(friend.page);
  const other = friend.latest().self!;
  assert.notEqual(other, id);
  const chooser = await phone();
  await returnBy(chooser.page, 'СОВА', code);
  const list = chooser.page.getByTestId(testId('return-access'));
  await find(list, 'return-choice', { id }).waitFor();
  assert.equal(await list.getByTestId(testId('return-choice')).count(), 2);
  await capture(chooser.page, '4-two-heroes-360');
  await find(list, 'return-choice', { id: other }).tap();
  await closedMap(chooser.page);
  assert.equal(chooser.latest().self, other);
  assert.equal(chooser.latest().sheet?.characterId, lev.profile.characterId);
  await isTaken(friend.page);
  assert.equal(await find(sheet, 'sheet-away').count(), 0, 'Телефон Миры не тронут');

  // The map comes back to everybody by itself.
  await curtain(stand, false);
  await figure(tv, { id }).waitFor();
  await figure(first, { id }).waitFor();
  await sheet.getByTestId(testId('sheet-closed')).first().waitFor({ state: 'detached' });

  // 5. The GM closes a place, and the hero is free: for the first who takes him, and the second sees who is left.
  async function create(name: string) {
    await gm.getByTestId(testId('lobby-new-hero')).click();
    await gm.getByTestId(testId('figure-form-name')).fill(name);
    await gm.getByTestId(testId('figure-form-save')).click();
    await until(() => heroes().some(t => t.name === name), 'герой ' + name);
    const { id } = heroes().find(t => t.name === name)!;
    await player(id, { seat: 'gm' }).waitFor();
    return id;
  }
  await players();
  const lada = await create('Лада');
  await player(ivar).getByTestId(testId('lobby-revoke')).click();
  await player(ivar).getByTestId(testId('lobby-confirm')).click();
  await player(ivar, { seat: 'gm' }).waitFor();
  await find(first, 'entry', { status: 'guest' }).waitFor();
  await shows(first, 'notice', /^Место больше недоступно\./).waitFor();
  await first.getByTestId(testId('notice-close')).tap();
  const second = await phone();
  await second.page.goto(origin + '/play');
  await second.page.getByTestId(testId('return-code')).fill(code);
  for (const page of [first, second.page]) {
    await page.getByTestId(testId('return-free')).tap();
    await find(page, 'return-choice', { id: lada }).waitFor();
    // A hero with a nickname waits for its own player, even without a phone.
    assert.deepEqual(new Set(await page.getByTestId(testId('return-choice')).evaluateAll(rows => rows.map(row => row.getAttribute('data-id')))),
      new Set([ivar, lada]));
  }
  await capture(second.page, '5-free-heroes-360');
  await find(first, 'return-choice', { id: ivar }).tap();
  await onMap(guest);
  assert.equal(guest.latest().self, ivar);
  await find(second.page, 'return-choice', { id: ivar }).tap();
  const left = second.page.getByTestId(testId('return-access'));
  await left.getByRole('status').filter({ hasText: 'Этого героя только что заняли. Выберите другого.' }).waitFor();
  assert.equal(await find(left, 'return-choice', { id: ivar }).count(), 0);
  await capture(second.page, '5-hero-already-taken-360');
  await find(left, 'return-choice', { id: lada }).tap();
  await onMap(second);
  assert.equal(second.latest().self, lada);
  await capture(gm, '5-players-1366');
  // The GM can also move a phone to a free hero.
  const grom = await create('Гром');
  assert.equal(await player(id).getByTestId(testId('lobby-reseat')).count(), 0, 'Лист не пересаживают');
  await player(lada).getByTestId(testId('lobby-reseat')).click();
  await player(lada).getByTestId(testId('lobby-target')).selectOption(grom);
  await player(lada).getByTestId(testId('lobby-assign')).click();
  await heroBadge(battle(second.page), 'Гром').waitFor();
  await player(lada, { seat: 'gm' }).waitFor();

  // 6. The QR leaves the TV. The code in the window of the GM lets a player in as before.
  await find(gm, 'invite-toggle', { open: true }).click();
  await banner.waitFor({ state: 'detached' });
  assert.equal(await gm.getByTestId(testId('invite-code')).innerText(), code);
  await gm.getByTestId(testId('invite-qr')).waitFor();
  const third = await phone();
  await third.page.goto(origin + '/play');
  await quick(third.page, 'Тихон', code);
  await onMap(third);
  const tikhon = third.latest().self!;
  await player(tikhon, { seat: 'online' }).waitFor();
  await capture(gm, '6-code-of-the-gm-1366');
  await away();

  // 7. The program is closed in the middle of a turn and started again. Nobody touches a thing.
  await handTurn(stand, 'Ивар');
  await myTurn(first).waitFor();
  const seated: [Screen, string][] = [[guest, ivar], [owner, id], [chooser, other], [second, grom], [third, tikhon]];
  const everybody = [master, display, ...seated.map(([client]) => client)];
  await until(() => everybody.every(client => client.latest().turn === ivar), 'ход Ивара на всех экранах');
  const state = ({ locationId, turn, initiative, tokens }: View) => ({ locationId, turn, round: initiative?.round,
    places: tokens.filter(t => t.kind === 'hero').map(t => [t.id, coord(t), t.movement, t.health]) });
  const before = everybody.map(client => ({ sent: client.sent.length, received: client.received.length, state: state(client.latest()) }));
  await app!.close();
  await battle(first).and(first.locator('[data-offline]')).waitFor({ state: 'attached' });
  await start(Number(new URL(origin).port));
  const since = (client: Screen) => client.received.slice(before[everybody.indexOf(client)]!.received);
  await until(() => everybody.every(client => since(client).some(f => f.type === 'view')), 'все экраны после запуска');
  await battle(first).and(first.locator(':not([data-offline])')).waitFor({ state: 'attached' });
  await myTurn(first).waitFor();
  await until(() => seated.every(([, hero]) => master.latest().online?.includes(hero)), 'герои на связи у мастера');
  for (const [i, client] of everybody.entries()) {
    assert.deepEqual(state(client.latest()), before[i]!.state);
    assert.deepEqual(new Set(client.sent.slice(before[i]!.sent).map(c => c.type)), new Set(['login']));
    assert(!since(client).some(f => f.type === 'reject'));
  }
  for (const [client, hero] of seated) assert.equal(client.latest().self, hero);
  // A phone that has lost the hero to another one does not take him back by itself.
  await isTaken(friend.page);
  await capture(first, '7-after-restart-800');
  await capture(gm, '7-after-restart-1366');
  await capture(tv, '7-after-restart-1920');
  await capture(sheet, '7-after-restart-sheet-360');

  // 8. A phone that knows its place opens the sheet while the table is silent. The list of the heroes
  // does not make it forget the place, and the hero is back by himself.
  let silent = true;
  await sheet.routeWebSocket('**/api/table', socket => { if (silent) void socket.close(); else socket.connectToServer(); });
  await sheet.reload();
  const waits = sheet.getByTestId(testId('sheet-waiting'));
  await waits.getByRole('alert').filter({ hasText: 'Нет связи со столом' }).waitFor();
  await capture(sheet, '8-known-phone-offline-360');
  await waits.getByTestId(testId('sheet-to-list')).tap();
  await sheet.getByTestId(testId('sheet-to-seat')).tap();
  await waits.waitFor();
  silent = false;
  // The fight goes on, and its map asks to turn the phone.
  await sheet.getByRole('button', { name: 'Открыть лист', exact: true }).tap();
  await tableStatus(sheet, 'connected');

  // 9. What the players and the TV have heard, and what is written on every screen.
  for (const page of pages) await plain(page);
  for (const client of [display, guest, owner, spare, friend, chooser, second, third]) {
    const wire = JSON.stringify(client.received);
    for (const secret of [key, leader.id, leader.name]) assert(!wire.includes(secret), 'Секрет мастера ушёл игрокам');
    assert(!/"lobby"|"gmHeroes"|"displayKey"|"sheetHeroes"|"nicknames"|"playUrl"/.test(wire));
    if (client !== owner && client !== spare) assert(!wire.includes(JSON.stringify(mira.profile.characterId)));
    if (client !== friend && client !== chooser) assert(!wire.includes(JSON.stringify(lev.profile.characterId)));
    for (const frame of client.received) if (frame.type === 'ack' && frame.choices) {
      assert(frame.choices.every(row => Object.keys(row).every(field => ['id', 'name', 'color', 'level'].includes(field))));
    }
  }
  assert(!/сова/i.test(JSON.stringify(display.received)), 'Ник ушёл на ТВ');
  assert.equal(heroOf(owner).name, mira.name);
  assert.deepEqual(errors, []);
  console.log('Вход по QR, файлом, по нику и свободным героем, два телефона, закрытая карта и перезапуск стола проверены. Снимки в', screenshots);
} catch (error) {
  for (const [i, page] of pages.entries()) await page.screenshot({ path: resolve(screenshots, 'error-' + i + '.png') }).catch(() => {});
  throw error;
} finally {
  await browser.close();
  await app!.close();
  rmSync(folder, { recursive: true, force: true });
}
