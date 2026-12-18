/** Real touch events, isolated table and synthetic heroes. No device or network setup. */
import { battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices } from 'playwright';
import { colors, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { registerTable } from '@vtt/server/table.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { hud } from './hud.ts';

const screens = ensureDir(resolve(DATA, 'aim-e2e'));
const root = process.argv[2] ? resolve(process.argv[2]) : WEB_DIST;
const app = Fastify();
await app.register(fastifyStatic, { root });
await app.register(websocket, { options: { maxPayload: 4 * 1024 * 1024 } });
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const gm = await app.injectWS('/api/table');
let view: View;
let rejected = '';
gm.on('message', raw => {
  const msg: Response = JSON.parse(String(raw));
  if (msg.type === 'view') view = msg.view;
  if (msg.type === 'reject') rejected = JSON.stringify(msg);
});
async function send(command: Command) {
  const before = view;
  gm.send(JSON.stringify(command));
  for (let i = 0; !rejected && before === view && i < 200; i++) await wait(20);
  assert(!rejected, command.type + ' ' + rejected);
  assert(before !== view, command.type);
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const phone = await browser.newPage({
  ...devices['Pixel 7'], viewport: { width: 360, height: 800 }, deviceScaleFactor: 1, serviceWorkers: 'block',
});
const sent: Command[] = [];
const received: Response[] = [];
const errors: Error[] = [];
phone.on('pageerror', e => errors.push(e));
phone.on('websocket', ws => {
  ws.on('framesent', ({ payload }) => sent.push(JSON.parse(payload.toString())));
  ws.on('framereceived', ({ payload }) => received.push(JSON.parse(payload.toString())));
});
phone.setDefaultTimeout(4500);
await phone.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false }));
const test = (id: string) => phone.getByTestId(id);
const map = test('spell-map');
const piece = (id: string) => map.locator('.piece[data-id="' + id + '"]');
const mage = {
  v: 1, id: 'wizard', name: 'Мира', created: true, raceId: 'human',
  classes: [{ classId: 'wizard', level: 5, subclassId: 'evocation' }],
  base: { str: 10, dex: 13, con: 14, int: 15, wis: 12, cha: 10 }, hp: { current: 27 },
  spells: ['acid-splash', 'burning-hands', 'magic-missile', 'fireball', 'lightning-bolt', 'grease', 'gust-of-wind'].map(id => ({ id, classId: 'wizard', prepared: true })),
};
async function capture(name: string) {
  const okay = await test('aim-dialog').evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight);
  assert(okay, 'Переполнение прицела ' + name);
  const box = await map.locator('.scroller').boundingBox();
  assert(box && box.width >= 240 && box.height >= 100);
  await phone.screenshot({ path: resolve(screens, name + '.png'), animations: 'disabled' });
}
async function weapon() {
  await hud(phone, 'attacks');
  await phone.locator('#combat-attacks .li.tap').filter({ hasText: 'Безоружный удар' }).tap();
  await test('aim-dialog').waitFor();
}
async function spell(id: string) {
  await hud(phone, 'spells');
  await phone.locator('[data-spell="' + id + '"]').first().tap();
  await test('aim-expand').tap();
  await test('aim-dialog').waitFor();
}
async function cancel() {
  await test('aim-back').tap();
  await test('sheet-cast-cancel').tap();
  await map.waitFor({ state: 'detached' });
}
try {
  await send({ type: 'login', key });
  await phone.goto(origin + '/sheet/?code=' + view!.invite!.slice(-4));
  const picker = phone.waitForEvent('filechooser');
  await phone.getByRole('button', { name: /Загрузить героя/ }).tap();
  await (await picker).setFiles({ name: 'mage.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mage)) });
  await phone.getByRole('dialog').getByRole('button', { name: 'Добавить копию' }).tap();
  await phone.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await test('sheet-open-session').tap();
  await battlePhone(phone, { width: 844, height: 390 });
  await test('sheet-join').tap();
  await test('lobby-waiting').waitFor();
  for (let i = 0; !view!.lobby?.requests.length && i < 120; i++) await wait(20);
  const request = view!.lobby?.requests[0];
  assert(request?.verification && request.name === mage.name);
  await send({ type: 'decide', request: request.request, accept: true });
  await test('sheet-connected').waitFor();
  const hero = view!.tokens.find(t => t.name === mage.name)!;
  const member = { name: 'Ивар', speed: 30, color: colors[2], at: { x: hero.x, y: hero.y + 1 } };
  await send({ type: 'addHero', ...member });
  const add = { type: 'add', speed: 30, color: colors[3], ac: 10, hp: 90, note: '' } as const;
  await send({ ...add, name: 'Страж', at: { x: hero.x + 1, y: hero.y + 1 }, hidden: false });
  await send({ ...add, name: 'Тень', at: { x: hero.x + 2, y: hero.y }, hidden: true });
  await send({ type: 'invite', open: false });
  await send({ type: 'turn', id: hero.id });
  const find = (name: string) => view.tokens.find(t => t.name === name)!.id;
  const ally = find(member.name), nearby = find('Страж'), hidden = find('Тень'), distant = find('Волк');
  const changes = () => sent.filter(cmd => ['cast', 'act', 'roll', 'slots', 'action'].includes(cmd.type));
  await weapon();
  assert(await test('attack-submit').isDisabled());
  assert.equal(await piece(distant).getAttribute('data-spell-target'), 'distant');
  await map.getByRole('button', { name: 'Вся карта' }).tap();
  await piece(distant).tap();
  await test('attack-hint').filter({ hasText: 'Вне дальности' }).waitFor();
  assert(await test('attack-submit').isDisabled());
  await piece(ally).tap();
  await test('aim-risk').filter({ hasText: member.name }).waitFor();
  await capture('01-weapon-ally');
  await piece(nearby).tap();
  assert(await test('attack-submit').isEnabled());
  assert.equal(await test('aim-risk').count(), 0);
  assert.equal(await test('aim-rays').locator('g').count(), 1);
  await battlePhone(phone, { width: 800, height: 360 });
  assert(await test('attack-submit').isEnabled());
  await capture('02-weapon-landscape');
  await test('aim-back').tap();
  await spell('burning-hands');
  await map.getByRole('button', { name: /Конус/ }).tap();
  await map.locator('.aim-options summary').tap();
  await map.getByRole('slider').fill('35');
  await map.locator('.aim-options summary').tap();
  await test('spell-hits').filter({ hasText: member.name }).waitFor();
  assert.equal(await piece(hero.id).and(map.locator('.area-hit')).count(), 0);
  assert.equal(await piece(ally).getAttribute('data-aim-risk'), 'true');
  assert.equal(await piece(hidden).count(), 0);
  assert(await map.locator('.piece.area-hit').evaluateAll(hits => hits.length > 0 && hits.every(hit => {
    const frame = hit.closest('.scroller')!.getBoundingClientRect();
    const box = hit.getBoundingClientRect();
    return box.bottom <= frame.bottom + 1 && box.top >= frame.top - 1;
  })), 'При повороте конуса цели должны оставаться в кадре.');
  await capture('03-cone-landscape');
  const selected = await test('spell-hits').innerText();
  await battlePhone(phone, { width: 640, height: 360 });
  assert.equal(await test('spell-hits').innerText(), selected);
  assert.equal(await piece(ally).getAttribute('data-aim-risk'), 'true');
  await capture('04-cone-640');
  await cancel();
  await spell('lightning-bolt');
  await map.getByRole('button', { name: /Линия/ }).tap();
  await test('aim-rays').waitFor();
  assert.equal(await map.getByLabel('Ширина, фт').inputValue(), '5');
  await capture('05-line');
  await cancel();
  await spell('gust-of-wind');
  await map.getByRole('button', { name: /Линия/ }).tap();
  assert.equal(await map.getByLabel('Ширина, фт').inputValue(), '10');
  await cancel();
  await spell('grease');
  await map.getByRole('button', { name: /Квадрат на земле/ }).tap();
  await capture('05-ground');
  await cancel();
  // SRD 5.1 p. 114. Two creatures must be within 5 ft of each other.
  await spell('acid-splash');
  await piece(ally).tap();
  await piece(nearby).tap();
  assert(await test('sheet-cast').isEnabled());
  await test('aim-dialog').getByText('Выбрано 2 из 2').waitFor();
  await piece(hero.id).tap();
  assert(await test('sheet-cast').isDisabled());
  await test('aim-dialog').getByText('Выберите не больше 2 целей.').waitFor();
  await piece(hero.id).tap();
  await piece(nearby).tap();
  await map.getByRole('button', { name: 'Вся карта' }).tap();
  await piece(distant).tap();
  assert(await test('sheet-cast').isDisabled());
  await test('aim-dialog').getByText(/не дальше|в пределах 5 фт друг от друга/).waitFor();
  await test('aim-resolve').uncheck();
  await test('spell-ruling').waitFor();
  assert.equal(await test('sheet-cast').innerText(), 'Списать вручную');
  await cancel();
  assert.deepEqual(changes(), []);
  await weapon();
  await piece(nearby).tap();
  await test('aim-mode').selectOption('advantage');
  assert.equal(await test('aim-private').getAttribute('aria-pressed'), 'false');
  await test('aim-private').tap();
  assert.equal(await test('aim-private').getAttribute('aria-pressed'), 'true');
  await capture('05-private');
  await test('attack-submit').tap();
  await test('aim-outcome').waitFor();
  const attack = changes()[0];
  assert(attack?.type === 'act');
  assert.deepEqual(attack.aim, { target: nearby, mode: 'advantage', private: true });
  assert.equal(await test('sheet-roll').count(), 0);
  await phone.getByRole('button', { name: 'Закрыть результат' }).tap();
  await send({ type: 'turn', id: ally });
  await send({ type: 'turn', id: hero.id });
  await test('table-map').getByText('Ваш ход').waitFor();
  await spell('fireball');
  await map.getByRole('button', { name: /Сфера/ }).tap();
  await map.getByRole('button', { name: 'Вся карта' }).tap();
  const layer = map.locator('.board:not(.enlarged) .area-aim');
  const point = await layer.boundingBox();
  assert(point);
  const { cols, rows } = view!.grid ?? { cols: 16, rows: 9 };
  await layer.tap({ position: { x: point.width - 1, y: point.height - 1 } });
  await map.locator('.aim-options summary').tap();
  await map.getByText('X ' + cols + ' · Y ' + rows, { exact: true }).waitFor();
  await capture('06-edge');
  await map.locator('.aim-options summary').tap();
  await layer.tap({ position: { x: 4 * point.width / cols, y: 5 * point.height / rows } });
  await test('aim-risk').waitFor();
  await capture('06-sphere');
  assert.equal(changes().length, 1);
  assert(await test('aim-resolve').isChecked());
  await test('sheet-cast').tap();
  await test('aim-outcome').waitFor();
  assert.equal(changes().length, 2);
  const cast = changes()[1];
  assert(cast?.type === 'cast' && cast.resolve && cast.area?.kind === 'sphere');
  assert.deepEqual(cast.area.origin, { x: 4, y: 5 });
  assert(!JSON.stringify(received).includes(hidden));
  assert(!JSON.stringify(received).includes('Тень'));
  assert.deepEqual(errors, []);
  console.log('Проверены прицел оружия, конус, линия, сфера, риск для своих, выбор, поворот, отмена и применение.');
} catch (error) {
  await phone.screenshot({ path: resolve(screens, 'failure.png') });
  console.error(errors, received.filter(item => item.type === 'reject'));
  throw error;
} finally {
  gm.terminate();
  await browser.close();
  await app.close();
}
