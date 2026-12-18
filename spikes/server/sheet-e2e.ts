/** Run after building the table and /sheet/. Isolated Chromium clients, no saved party. */
import { assertBattleMap, battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices, type Page } from 'playwright';
import { cols, rows, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { tapCell } from './actions-e2e.ts';
import { hud } from './hud.ts';
import { admitSheet } from './sheet-admission.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { registerTable } from '@vtt/server/table.ts';

// Synthetic old-format saves. PHB 2014 pp. 29, 112–114. Human wizard 3,
// CON 15, INT 16, DEX 14. One first-level slot was spent before joining.
const mage = {
  v: 1, id: 'wizard', name: 'Мира', created: true, raceId: 'human',
  classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
  base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 },
  hp: { current: 17, temp: 2 }, slotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0],
  spells: ['fire-bolt', 'burning-hands', 'magic-missile', 'shield', 'misty-step', 'shatter']
    .map(id => ({ id, classId: 'wizard', prepared: true })),
  notes: 'Личная тайна Миры',
};
const ally = {
  v: 1, id: 'ally', name: 'Ивар', created: true, raceId: 'human',
  classes: [{ classId: 'fighter', level: 1 }], hp: { current: 9 }, notes: 'Личная тайна Ивара',
};
const reserve = { ...ally, id: 'reserve', name: 'Запасной герой' };
const backup = { format: 'dnd-sheet-backup', version: 1, characters: [reserve, mage] };

const root = process.argv[2] ? resolve(process.argv[2]) : WEB_DIST;
await access(resolve(root, 'sheet/index.html'));
const app = Fastify();
await app.register(fastifyStatic, { root });
await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const screenshots = ensureDir(resolve(DATA, 'sheet-e2e'));
const errors: Error[] = [];

function observe(page: Page) {
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e));
  const sent: Command[] = [];
  const received: Response[] = [];
  page.on('websocket', socket => {
    socket.on('framesent', ({ payload }) => sent.push(JSON.parse(payload.toString())));
    socket.on('framereceived', ({ payload }) => received.push(JSON.parse(payload.toString())));
  });
  return { sent, received };
}

function views(frames: Response[]): View[] {
  return frames.filter(f => f.type === 'view').map(f => f.view);
}

async function capture(page: Page, name: string) {
  assert(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth), name);
  await page.screenshot({ path: resolve(screenshots, name + '.png'), animations: 'disabled',
    style: '[data-testid=sheet-session] input { color: transparent !important; -webkit-text-fill-color: transparent !important; }' });
}

async function phone(width: number, height: number) {
  const page = await browser.newPage({ ...devices['Pixel 7'], viewport: { width, height }, deviceScaleFactor: 1 });
  // Force the download fallback instead of a platform share dialog.
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false }));
  return page;
}

async function loadHero(page: Page, file: object, name: string) {
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Загрузить героя/ }).tap();
  await (await picker).setFiles({ name: 'party.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  const preview = page.getByRole('dialog');
  await preview.getByText(name, { exact: true }).waitFor();
  if (file === backup) await preview.getByText(reserve.name).waitFor();
  await preview.getByRole('button', { name: /Добавить копи/ }).tap();
  await page.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  if (file === backup) await page.locator('button.card').filter({ hasText: name }).tap();
  await page.locator('.topbar').getByText(name, { exact: true }).waitFor();
  await page.locator('.bottomnav [aria-current=page]').filter({ hasText: 'Лист' }).waitFor();
}

async function openSession(page: Page) {
  await page.getByRole('button', { name: 'Открыть стол' }).tap();
  await page.getByTestId('sheet-session').getByTestId('sheet-code').waitFor();
  await page.locator('.bottomnav [aria-current=page]').filter({ hasText: 'Лист' }).waitFor();
}

function checkProjection(frames: Response[], hiddenId: string, ownId?: string) {
  const snapshots = views(frames);
  assert(snapshots.some(v => v.tokens.some(t => t.name === mage.name && t.x === 3 && t.y === 4)));
  const wire = JSON.stringify(frames);
  assert(!wire.includes('Вожак') && !wire.includes(hiddenId), 'A hidden monster reached a public client');
  for (const view of snapshots) {
    assert.equal(view.sheet?.characterId, ownId);
    assert(!view.casts, 'The pending spell must reach only the GM');
    for (const token of view.tokens.filter(t => t.id !== view.self)) {
      for (const field of ['health', 'healthRevision', 'slots', 'movement', 'actions', 'turnSpells', 'stats', 'profile']) {
        assert(!Object.hasOwn(token, field), token.name + ' · ' + field);
      }
    }
  }
}

async function sheetResult(page: Page, frames: Response[]) {
  const toast = page.locator('.roll .box');
  const total = toast.locator('.total:not(.counting)');
  await total.waitFor();
  const current = views(frames).at(-1);
  const roll = current?.rolls?.[0];
  assert(roll?.kind === 'digital' && roll.authorId === current?.self);
  assert.equal(Number(await total.innerText()), roll.total);
  assert.deepEqual((await toast.locator('.die-num').allTextContents()).map(Number), roll.groups[0]!.values);
  assert.equal(frames.filter(f => f.type === 'ack' && f.id === roll.id).length, 1);
  return roll;
}

async function physicalResult(page: Page, frames: Response[], expected: number) {
  const toast = page.locator('.roll .box');
  await toast.getByText(/Физический бросок/).waitFor();
  assert.equal(await toast.locator('.die-num').count(), 0);
  assert.equal(await toast.locator('.total').innerText(), String(expected));
  const current = views(frames).at(-1);
  const roll = current?.rolls?.[0];
  assert(roll?.kind === 'physical' && roll.authorId === current?.self);
  assert.equal(roll.total, expected);
  assert.equal(frames.filter(f => f.type === 'ack' && f.id === roll.id).length, 1);
  await toast.getByRole('button', { name: 'Закрыть' }).tap();
  return roll;
}

async function checkLocalHistory(page: Page, ...expected: number[]) {
  await page.getByRole('button', { name: 'Кубы', exact: true }).tap();
  const history = page.locator('.sheet .list .li .val');
  await history.first().waitFor();
  assert.deepEqual(await history.allTextContents(), expected.map(String));
  await page.locator('.sheet').getByRole('button', { name: 'Закрыть' }).tap();
}

try {
  const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const wizard = await phone(360, 800);
  const other = await phone(390, 844);
  const master = observe(gm);
  const owner = observe(wizard);
  const observer = observe(other);
  await gm.goto(origin + '/gm#' + key);
  const opened = gm.context().waitForEvent('page', { timeout: 8000 });
  await gm.getByTestId('broadcast-open').click();
  const tv = await opened;
  const display = observe(tv);
  await tv.setViewportSize({ width: 1920, height: 1080 });
  const code = await tv.locator('.invitation strong').innerText();
  assert.match(code, /^\d{4}$/);
  const hiddenId = await gm.getByTitle('Вожак · N3').getAttribute('data-id');
  assert(hiddenId);

  await wizard.goto(origin + '/sheet/?code=' + code);
  await loadHero(wizard, backup, mage.name);
  await openSession(wizard);
  const preview = wizard.locator('.session-profile');
  for (const value of [mage.name, 'Хиты 17/20 +2', 'КД 12', 'Инициатива +2', '30 фт']) {
    await preview.getByText(value, { exact: true }).waitFor();
  }
  assert.equal(await wizard.getByTestId('sheet-code').inputValue(), code);
  assert(!owner.sent.some(f => f.type === 'join'));
  await capture(wizard, 'profile-360');
  await battlePhone(wizard);
  await wizard.getByTestId('sheet-join').tap();
  await admitSheet(gm, wizard);
  await wizard.getByTestId('sheet-connected').waitFor();
  await wizard.getByTestId('sheet-session').waitFor({ state: 'hidden' });
  await assertBattleMap(wizard);
  const profile = owner.sent.find(f => f.type === 'join')?.profile;
  assert(profile);
  assert.equal(profile.name, mage.name);
  assert.equal(profile.ac, 12);
  assert.equal(profile.initiative, 2);
  assert.equal(profile.speed, 30);
  assert.deepEqual(profile.hp, { current: 17, temp: 2, max: 20 });
  assert.equal(profile.spells.find(s => s.id === 'burning-hands')?.save?.dc, 13);
  await other.goto(origin + '/sheet/');
  await loadHero(other, ally, ally.name);
  await openSession(other);
  await other.getByRole('button', { name: 'Цвет 2', exact: true }).tap();
  await other.getByTestId('sheet-code').fill(code);
  await battlePhone(other);
  await other.getByTestId('sheet-join').tap();
  await admitSheet(gm, other);
  await other.getByTestId('sheet-connected').waitFor();
  const allyId = observer.sent.find(f => f.type === 'join')?.profile?.characterId;
  assert(allyId && allyId !== profile.characterId);
  await gm.getByText('Закрыть вход и убрать QR с ТВ').click();
  await tv.locator('.invitation').waitFor({ state: 'detached' });
  await tv.getByTitle('Мира · C5').waitFor();
  await tv.getByTitle('Ивар · C6').waitFor();

  // A private roll from the sheet's own dice tray must not even notify another seat.
  await gm.getByTestId('dice-open').click();
  const history = gm.getByTestId('dice-history').locator('li');
  const beforePrivate = [owner.received.length, display.received.length];
  await other.getByTestId('hud-sheet').tap();
  await other.getByRole('button', { name: 'Кубы', exact: true }).tap();
  await other.getByPlaceholder('2к6 + 3').fill('2к6+3');
  await other.getByRole('button', { name: 'Бросить', exact: true }).tap();
  await other.getByTestId('sheet-roll').getByText('2к6+3').waitFor();
  assert(!observer.sent.some(c => c.type === 'roll'));
  await other.getByTestId('sheet-roll-private').tap();
  const secret = await sheetResult(other, observer.received);
  assert.equal(secret.visibility, 'gm');
  assert.equal(secret.total, secret.groups[0]!.values.reduce((sum, face) => sum + face, 3));
  await history.getByText('Тайно').waitFor();
  assert.equal(Number(await history.locator('.dice-value').innerText()), secret.total);
  assert.deepEqual([owner.received.length, display.received.length], beforePrivate);
  await other.locator('.roll').getByRole('button', { name: 'Закрыть' }).tap();

  // A signed, manually entered sum goes only to the owner and the GM.
  await other.getByPlaceholder('2к6 + 3').fill('2к6-4');
  await other.getByRole('button', { name: 'Бросить', exact: true }).tap();
  await other.getByTestId('sheet-roll-physical').tap();
  const amount = other.getByTestId('sheet-roll-input');
  for (const invalid of ['', '1.5', '9', '-3', '10000']) {
    await amount.fill(invalid);
    assert(await other.getByTestId('sheet-roll-public').isDisabled());
    assert(await other.getByTestId('sheet-roll-private').isDisabled());
  }
  await amount.fill('1');
  await other.getByRole('button', { name: 'Сменить знак результата' }).tap();
  assert.equal(await amount.inputValue(), '-1');
  assert.equal(observer.sent.filter(c => c.type === 'roll').length, 1);
  await other.getByTestId('sheet-roll-private').tap();
  const hiddenSum = await physicalResult(other, observer.received, -1);
  assert.equal(hiddenSum.visibility, 'gm');
  await history.first().getByText('Физический бросок').waitFor();
  assert.equal(await history.first().locator('.dice-value').innerText(), '-1');
  assert.deepEqual([owner.received.length, display.received.length], beforePrivate);
  await other.locator('.sheet').getByRole('button', { name: 'Закрыть' }).tap();

  // PHB 2014 p. 173. The phone keeps the same d20 as the server, including ties.
  await wizard.getByTestId('hud-sheet').tap();
  await wizard.locator('.bottomnav').getByText('Лист').tap();
  await wizard.locator('.mode-btn').tap();
  await wizard.locator('.stat').filter({ hasText: 'Инициатива' }).tap();
  const request = wizard.getByTestId('sheet-roll');
  await request.getByText('С преимуществом').waitFor();
  await request.getByText('1к20+2').waitFor();
  await capture(wizard, 'roll-visibility-800');
  await wizard.getByTestId('sheet-roll-public').tap();
  const initiative = await sheetResult(wizard, owner.received);
  assert.equal(initiative.visibility, 'public');
  assert.equal(initiative.mode, 'advantage');
  const dice = initiative.groups[0]!;
  assert.equal(dice.values.length, 2);
  assert.equal(initiative.total, Math.max(...dice.values) + profile.initiative);
  assert(dice.dropped === 0 || dice.dropped === 1);
  assert.deepEqual(await wizard.locator('.roll .die').evaluateAll(nodes => nodes.map(n => n.classList.contains('dropped'))),
    [dice.dropped === 0, dice.dropped === 1]);
  await history.first().getByText('1к20+2 · Преимущество').waitFor();
  assert.equal(Number(await history.first().locator('.dice-value').innerText()), initiative.total);
  assert.equal(await history.count(), 3);
  await tv.getByTestId('dice-display').getByText(mage.name).waitFor();
  assert.equal(Number(await tv.getByTestId('dice-display').locator('.dice-value').innerText()), initiative.total);
  await capture(wizard, 'roll-advantage-800');
  await wizard.locator('.roll').getByRole('button', { name: 'Закрыть' }).tap();

  // PHB 2014 pp. 173, 194. An 18 with +2 reaches 20 without triggering a critical hit.
  await wizard.locator('.mode-btn').tap();
  await wizard.locator('.stat').filter({ hasText: 'Инициатива' }).tap();
  await wizard.getByTestId('sheet-roll-physical').tap();
  const face = request.getByLabel('Большее значение к20 без бонусов');
  for (const invalid of ['0', '21']) {
    await face.fill(invalid);
    assert(await wizard.getByTestId('sheet-roll-public').isDisabled());
  }
  await face.fill('18');
  await request.getByText('Итог 18 +2 = 20').waitFor();
  await request.getByTestId('roll-target').tap();
  await request.getByRole('button', { name: /Волк/ }).tap();
  await request.getByTestId('roll-target').tap();
  await capture(wizard, 'physical-roll-800');
  await wizard.getByTestId('sheet-roll-public').tap();
  await wizard.locator('.roll .total:not(.crit)').waitFor();
  const physical = await physicalResult(wizard, owner.received, 20);
  assert.equal(physical.visibility, 'public');
  assert.equal(physical.targetId, views(owner.received).at(-1)?.tokens.find(t => t.name === 'Волк')?.id);
  assert.deepEqual(owner.sent.filter(c => c.type === 'roll').at(-1)?.roll, { kind: 'physical', total: 20 });
  await history.first().getByText('Мира → Волк').waitFor();
  await tv.getByTestId('dice-display').getByText('Физический бросок').waitFor();
  assert.equal(await tv.getByTestId('dice-display').locator('.dice-value').innerText(), '20');
  await gm.keyboard.press('Escape');
  await checkLocalHistory(other, hiddenSum.total, secret.total);
  await wizard.locator('.bottomnav').getByText('Магия').tap();

  const row = gm.locator('.list .row').filter({ hasText: mage.name });
  const health = row.getByTestId('health-button');
  const slots = row.getByTestId('slots-button');
  await health.filter({ hasText: '17/20+2' }).waitFor();
  await slots.filter({ hasText: '5/6' }).waitFor();
  await row.locator('.person').click();
  await gm.getByText('Передать ход', { exact: true }).click();
  await tv.locator('[data-initiative-role=current]').getByText(mage.name).waitFor();
  const invitation = wizard.getByTestId('sheet-enter');
  await wizard.getByTestId('hud-turn').waitFor();
  await wizard.getByTestId('table-map').getByText('Ваш ход').waitFor();
  assert.equal(await invitation.count(), 0);
  await hud(wizard, 'sheet');
  await wizard.locator('.bottomnav').getByText('Магия').tap();
  await invitation.waitFor();
  await wizard.locator('.bottomnav [aria-current=page]').filter({ hasText: 'Магия' }).waitFor();
  await capture(wizard, 'invitation-800');
  await invitation.tap();
  await wizard.getByTestId('hud-turn').waitFor();
  await invitation.waitFor({ state: 'hidden' });
  // PHB 2014 p. 125. Use the original Combat tile, including the offline checkpoint.
  const inspiration = wizard.locator('.stat').filter({ hasText: 'Вдохновение' });
  await hud(wizard, 'hp');
  const award = gm.getByTestId('gm-inspiration');
  await inspiration.getByText('☆', { exact: true }).waitFor();
  await inspiration.getByText('☆', { exact: true }).tap();
  await wizard.locator('.notice').waitFor();
  assert.match(await wizard.locator('.notice').innerText(), /Вдохновение выдаёт мастер/);
  await wizard.locator('.notice').getByRole('button', { name: 'Скрыть' }).tap();
  assert.equal(owner.sent.filter(c => c.type === 'inspiration').length, 0);
  await award.click();
  await inspiration.getByText('★', { exact: true }).waitFor();
  await inspiration.getByText('★', { exact: true }).tap();
  await inspiration.getByText('☆', { exact: true }).waitFor();
  assert.equal(owner.sent.filter(c => c.type === 'inspiration' && !c.active).length, 1);
  await gm.getByRole('button', { name: 'Дать Вдохновение', exact: true }).click();
  await inspiration.getByText('★', { exact: true }).waitFor();
  for (const client of [observer, display]) assert.doesNotMatch(JSON.stringify(client.received), /"inspiration(Revision)?"/);
  await hud(wizard, 'turn');
  await wizard.getByTestId('sheet-interact').tap();
  await gm.getByTestId('action-restoreInteract').click();
  const readyCard = wizard.locator('.act-row[data-act="base:ready"]');
  await hud(wizard, 'abilities');
  await wizard.locator('details').filter({ has: readyCard }).locator('summary').first().tap();
  await readyCard.getByRole('button', { name: 'Исп.' }).tap();
  await hud(wizard, 'turn');
  await wizard.getByTestId('sheet-release').tap();
  await gm.getByTestId('action-restoreReaction').click();
  await gm.getByTestId('action-restoreAction').click();
  await wizard.getByTestId('sheet-release').waitFor({ state: 'hidden' });
  await hud(wizard, 'map');
  const map = wizard.getByTestId('table-map');
  await map.getByText('Ваш ход').waitFor();
  await map.getByRole('button', { name: 'Вся карта' }).tap();
  await map.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
  await tapCell(wizard, 3, 4);
  await map.getByText('Останется 25 фт').waitFor();
  await capture(wizard, 'movement-800');
  await map.getByText('Переместить · D5').tap();
  await tv.getByTitle('Мира · D5').waitFor();
  await map.getByText('25 / 30 фт').waitFor();
  await other.getByTestId('table-map').getByTitle('Мира · D5').waitFor();
  assert.equal(await other.getByTestId('sheet-enter').count(), 0);
  await capture(other, 'observer-844');

  // The draft and its targets must stay local until the player confirms.
  const before = owner.sent.length;
  await hud(wizard, 'spells');
  await wizard.locator('[data-spell=burning-hands]').tap();
  const spellMap = wizard.getByTestId('spell-map');
  await spellMap.getByRole('button', { name: /Конус/ }).tap();
  await spellMap.locator('.area-aim').waitFor();
  const distances = wizard.getByTestId('spell-distances');
  await distances.getByText('От себя', { exact: true }).waitFor();
  await distances.getByText('0 фт', { exact: true }).waitFor();
  await capture(wizard, 'area-800');
  await wizard.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).tap();
  await wizard.locator('[data-spell=magic-missile]').tap();
  const spell = wizard.getByRole('dialog');
  // PHB 2014 p. 257. Upcasting adds a dart and spends a second-level slot.
  await spell.locator('.stat.hl .vl').filter({ hasText: '3 ×' }).waitFor();
  await spell.getByRole('radio', { name: /Обычная · 2 уровень/ }).check();
  await spell.locator('.stat.hl .vl').filter({ hasText: '4 ×' }).waitFor();
  const wolf = spellMap.getByRole('button', { name: /Волк/ });
  await wolf.tap();
  assert.equal(await wolf.getAttribute('aria-pressed'), 'true');
  // PHB 2014 pp. 192, 257. D5 to M6 is nine squares. The target is in range.
  await distances.getByText('Дальность 120 фт').waitFor();
  await distances.getByText('45 фт', { exact: true }).waitFor();
  assert.equal(await wizard.getByTestId('distance-warning').count(), 0);
  assert.equal(await spellMap.getByText(/Вожак/).count(), 0);
  assert.equal(owner.sent.length, before);
  await capture(wizard, 'target-800');
  await wizard.getByTestId('aim-resolve').uncheck();
  await wizard.getByTestId('sheet-cast').tap();
  await spell.waitFor({ state: 'hidden' });
  await slots.filter({ hasText: '4/6' }).click();
  const cast = owner.sent.find(f => f.type === 'cast');
  assert(cast);
  assert.equal(cast.request.spellId, 'magic-missile');
  assert.equal(cast.request.source, 'spellcasting:2');
  const accepted = views(master.received).find(v => v.casts?.some(c => c.operation === cast.operation));
  const wolfId = accepted?.tokens.find(t => t.name === 'Волк')?.id;
  assert(wolfId);
  assert.deepEqual(accepted?.casts?.[0]?.targets, [wolfId]);
  assert.equal(accepted?.casts?.[0]?.level, 2);
  const caster = accepted?.tokens.find(t => t.id === cast.id);
  assert.equal(caster?.actions?.action, 'used');
  assert.equal(caster?.slots?.levels.find(s => s.level === 2)?.current, 1);
  await gm.getByTestId('slots-count-1').filter({ hasText: '3/4' }).waitFor();
  await gm.getByTestId('slots-count-2').filter({ hasText: '1/2' }).waitFor();
  await gm.keyboard.press('Escape');
  await gm.getByTestId('action-restoreAction').waitFor();
  const pending = gm.getByTestId('gm-casts');
  await pending.click();
  const missile = gm.getByRole('dialog', { name: 'Волшебная стрела' });
  await missile.getByText('Мира · Уровень 2').waitFor();
  await missile.getByText('Выбранные цели', { exact: true }).waitFor();
  await missile.getByText('Волк · M6').waitFor();
  await missile.getByTestId('spell-distances').getByText('45 фт', { exact: true }).waitFor();
  await missile.getByText('Дальность 120 фт').waitFor();
  await capture(gm, 'gm-target');
  await missile.getByRole('button', { name: 'Принято' }).click();
  await pending.waitFor({ state: 'hidden' });

  // Apply damage on the PC both before and during a simulated network interruption.
  async function damage(n: number, expected: string) {
    await health.click();
    await gm.getByTestId('health-amount').fill(String(n));
    await gm.getByTestId('health-apply').click();
    await health.filter({ hasText: expected }).waitFor();
  }
  const hp = wizard.locator('.card').filter({ has: wizard.getByRole('heading', { name: 'Хиты', exact: true }) });
  const battleHp = wizard.getByTestId('hud-hp');
  await damage(5, '14/20');
  await battleHp.getByText('14', { exact: true }).waitFor();
  await wizard.context().setOffline(true);
  await wizard.getByText('Нет связи. Подтверждённые данные доступны для чтения.').waitFor();
  assert(await map.getByRole('button', { name: 'Завершить ход' }).isDisabled());
  await damage(3, '11/20');
  await battleHp.getByText('14', { exact: true }).waitFor();

  // Cold start without tapping "Save and leave". Only changes that reached
  // this phone are durable. The owner's credential and the turn stay outside
  // the portable hero and a second hero on this device is untouched.
  assert(await wizard.evaluate('navigator.serviceWorker.ready.then(() => true)'));
  const cold = await wizard.goto(origin + '/sheet/');
  assert(cold?.fromServiceWorker());
  await wizard.locator('.bottomnav').getByText('Бой').tap();
  await hp.getByText('14', { exact: true }).waitFor();
  const localState = async () => JSON.parse(await wizard.evaluate('localStorage.getItem("dnd-sheet-v1")')).state;
  const previous = await localState();
  assert.equal(previous.currentId, profile.characterId);
  const durable = previous.chars[profile.characterId];
  assert.equal(durable.inspiration, true);
  assert.equal(durable.hp.current, 14);
  assert.equal(durable.hp.temp, 0);
  assert.deepEqual(durable.slotsUsed, [1, 1, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(durable.notes, mage.notes);
  assert(!Object.hasOwn(durable, 'turn'));
  const spare = Object.keys(previous.chars).find(id => id !== previous.currentId)!;
  assert.equal(previous.chars[spare].name, reserve.name);
  await wizard.getByRole('button', { name: 'К списку' }).tap();
  await wizard.locator('button.card').filter({ hasText: reserve.name }).tap();
  await wizard.locator('.topbar').getByText(reserve.name, { exact: true }).waitFor();
  await wizard.getByRole('button', { name: 'К списку' }).tap();
  await wizard.locator('button.card').filter({ hasText: mage.name }).tap();
  await wizard.locator('.bottomnav').getByText('Бой').tap();
  await hp.getByPlaceholder('Число').fill('1');
  await hp.getByRole('button', { name: 'Лечение', exact: true }).tap();
  await hp.getByText('15', { exact: true }).waitFor();
  await wizard.context().setOffline(false);
  const conflict = wizard.getByTestId('sheet-resource-conflict');
  await conflict.waitFor();
  assert.match(await conflict.innerText(), /За столом · Хиты 11/);
  assert.match(await conflict.innerText(), /В листе · Хиты 15/);
  assert.equal((await localState()).chars[profile.characterId].hp.current, 15);
  await conflict.getByRole('button', { name: 'Принять ресурсы со стола' }).tap();
  await conflict.waitFor({ state: 'hidden' });
  await battleHp.getByText('11', { exact: true }).waitFor();
  const settled = await localState();
  assert.equal(settled.chars[profile.characterId].hp.current, 11);
  assert.deepEqual(settled.chars[spare], previous.chars[spare]);
  await wizard.reload();
  await wizard.getByTestId('hud-turn').waitFor();
  await wizard.getByTestId('sheet-connected').waitFor();
  await map.getByTitle('Мира · D5').waitFor();
  await map.getByText('25 / 30 фт').waitFor();
  await battleHp.getByText('11', { exact: true }).waitFor();
  await hud(wizard, 'turn');
  assert(await wizard.locator('.session-turn').getByRole('button', { name: /Действие/ }).isDisabled());
  assert.equal(owner.sent.filter(f => f.type === 'join').length, 1);
  assert.equal(owner.sent.filter(f => f.type === 'cast').length, 1);
  await hud(wizard, 'map');
  await capture(wizard, 'reconnected-800');
  await hud(wizard, 'sheet');
  await checkLocalHistory(wizard, physical.total, initiative.total);
  await wizard.getByRole('button', { name: 'Меню' }).tap();
  const download = wizard.waitForEvent('download');
  await wizard.getByRole('button', { name: /Сохранить героя/ }).tap();
  const file = await readFile(await (await download).path(), 'utf8');
  const saved = JSON.parse(file);
  assert.equal(saved.id, profile.characterId);
  assert.equal(saved.notes, mage.notes);
  assert.equal(saved.inspiration, true);
  assert.equal(saved.hp.current, 11);
  assert.equal(saved.hp.temp, 0);
  assert.deepEqual(saved.slotsUsed, [1, 1, 0, 0, 0, 0, 0, 0, 0]);
  assert(saved.turn.action);

  // PHB 2014 pp. 190, 275. Spend Shield from the original reaction panel on Ivar's turn.
  await wizard.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).tap();
  await invitation.tap();
  await map.getByRole('button', { name: 'Завершить ход' }).tap();
  await tv.locator('[data-initiative-role=current]').getByText(ally.name).waitFor();
  await other.getByTestId('table-map').getByText('Ваш ход').waitFor();
  await hud(wizard, 'reactions');
  await wizard.locator('.react-list [data-spell=shield]').tap();
  await wizard.getByTestId('sheet-cast').tap();
  await slots.filter({ hasText: '3/6' }).waitFor();
  await wizard.locator('[data-testid=hud-reactions][data-spent=true]').waitFor();
  assert.deepEqual(owner.sent.filter(f => f.type === 'cast').map(f => f.request.spellId), ['magic-missile', 'shield']);
  await tv.locator('[data-initiative-role=current]').getByText(ally.name).waitFor();
  await pending.click();
  await gm.getByRole('dialog', { name: 'Щит' }).getByRole('button', { name: 'Принято' }).click();
  await pending.waitFor({ state: 'hidden' });

  // PHB 2014 p. 275. Center Shatter where the GM alone knows about a second target.
  await row.locator('.person').click();
  await gm.getByText('Передать ход', { exact: true }).click();
  await map.getByText('Ваш ход').waitFor();
  await hud(wizard, 'spells');
  await wizard.locator('[data-spell=shatter]').tap();
  await spellMap.getByRole('button', { name: /Сфера/ }).tap();
  await spellMap.getByRole('button', { name: 'Вся карта' }).tap();
  const aim = spellMap.locator('.board:not(.enlarged) .area-aim');
  const box = (await aim.boundingBox())!;
  await aim.tap({ position: { x: box.width * 13 / cols, y: box.height * 4 / rows } });
  await spellMap.getByText('В области · Волк', { exact: true }).waitFor();
  await capture(wizard, 'sphere-800');
  await wizard.getByTestId('aim-resolve').uncheck();
  await wizard.getByTestId('sheet-cast').tap();
  await spell.waitFor({ state: 'hidden' });
  await slots.filter({ hasText: '2/6' }).waitFor();
  await pending.click();
  const sphere = gm.getByRole('dialog', { name: 'Дребезги' });
  await sphere.getByText('В области при применении', { exact: true }).waitFor();
  await sphere.getByText('Расход записан. Преграды, спасброски и урон определяет мастер.', { exact: true }).waitFor();
  await sphere.getByText('Волк · M6').waitFor();
  await sphere.getByText('Вожак · N3 · скрыт').waitFor();
  await capture(gm, 'gm-area');
  for (const traffic of [owner, observer, display]) {
    assert(views(traffic.received).every(v => !v.area), 'The GM has not published the area yet');
  }
  await sphere.getByRole('button', { name: 'Показать область' }).click();
  for (const page of [tv, wizard, other]) {
    await page.getByTestId('area-shared').waitFor();
    await page.locator('.area-hit').and(page.getByTitle('Волк · M6')).waitFor();
    assert.equal(await page.locator('.area-hit').count(), 1);
  }
  await capture(tv, 'tv-area');

  // Explicit exit keeps the same confirmed resources and stops automatic login.
  await hud(wizard, 'more');
  await wizard.getByTestId('hud-session').tap();
  await wizard.getByTestId('sheet-session').getByTestId('sheet-disconnect').tap();
  await wizard.getByRole('button', { name: 'Сохранить и выйти' }).tap();
  await wizard.getByTestId('sheet-connected').waitFor({ state: 'hidden' });
  await wizard.waitForFunction('navigator.serviceWorker.controller !== null');
  await wizard.context().setOffline(true);
  const offline = await wizard.goto(origin + '/sheet/');
  assert(offline?.fromServiceWorker(), 'The installed sheet must open without the table');
  await wizard.locator('.bottomnav').getByText('Бой').tap();
  await inspiration.getByText('★', { exact: true }).waitFor();
  await hp.getByText('11', { exact: true }).waitFor();
  assert.equal(await wizard.getByTestId('sheet-connected').count(), 0);
  await wizard.getByRole('button', { name: 'Кубы', exact: true }).tap();
  await wizard.getByRole('button', { name: 'к6', exact: true }).tap();
  await wizard.locator('.roll .die-num').waitFor();
  assert.equal(await wizard.getByTestId('sheet-roll').count(), 0);
  await wizard.locator('.roll').getByRole('button', { name: 'Закрыть' }).tap();
  await wizard.locator('.sheet').getByRole('button', { name: 'Закрыть' }).tap();
  await wizard.locator('.bottomnav').getByText('Магия').tap();
  await wizard.locator('.slots .slot.used').nth(3).waitFor();
  assert.equal(await wizard.locator('.slots .slot.used').count(), 4);
  await capture(wizard, 'offline-800');
  await wizard.getByRole('button', { name: 'К списку' }).tap();
  await wizard.locator('button.card').filter({ hasText: reserve.name }).waitFor();
  // The earlier download opens independently, without replacing the newer local character.
  await loadHero(wizard, saved, mage.name);
  await wizard.locator('.bottomnav').getByText('Бой', { exact: true }).tap();
  await hp.getByText('11', { exact: true }).waitFor();
  await wizard.locator('.bottomnav').getByText('Магия').tap();
  assert.equal(await wizard.locator('.slots .slot.used').count(), 2);
  await wizard.getByRole('button', { name: 'К списку' }).tap();
  assert.equal(await wizard.locator('button.card').filter({ hasText: mage.name }).count(), 2);

  // A new device recovers the original ID and every counter without the older file.
  const replacement = await phone(800, 360);
  const transfer = observe(replacement);
  await gm.getByRole('button', { name: /^Пригласить/ }).click();
  await gm.getByTestId('lobby-start').click();
  const fresh = await tv.locator('.invitation strong').filter({ hasNotText: code }).innerText();
  await gm.keyboard.press('Escape');
  await replacement.goto(origin + '/sheet/?code=' + fresh);
  await replacement.getByTestId('game-return').tap();
  await replacement.getByTestId('sheet-nickname').fill(mage.name);
  await replacement.getByTestId('return-confirm').tap();
  const prior = views(owner.received).at(-1)!;
  await admitSheet(gm, replacement);
  await replacement.getByTestId('sheet-connected').waitFor();
  await hud(replacement, 'turn');
  await replacement.locator('.session-turn').getByText('Действие ✓').waitFor();
  const received = views(transfer.received).at(-1)!;
  assert.deepEqual(received.sheet, prior.sheet);
  const imported = received.sheet!;
  assert.equal(imported.characterId, profile.characterId);
  assert.equal(received.self, prior.self);
  assert.equal(received.turn, prior.turn);
  assert.deepEqual(received.tokens.find(t => t.id === received.self), prior.tokens.find(t => t.id === prior.self));
  assert(!JSON.stringify(transfer).includes(mage.notes));
  checkProjection(transfer.received, hiddenId, imported.characterId);
  await capture(replacement, 'transfer-800');
  await replacement.reload();
  await replacement.getByTestId('hud-turn').waitFor();
  await replacement.getByTestId('sheet-connected').waitFor();
  assert.equal(transfer.sent.filter(c => c.type === 'join').length, 0);

  const seat = owner.received.find(f => f.type === 'ack' && f.key);
  assert(seat?.type === 'ack' && seat.key);
  assert(!file.includes(seat.key));
  for (const traffic of [owner, observer]) assert.equal(traffic.sent.filter(c => c.type === 'roll').length, 2);
  for (const traffic of [owner, display, transfer]) {
    const wire = JSON.stringify(traffic.received);
    assert(!wire.includes(secret.id) && !wire.includes(secret.formula) && !wire.includes(hiddenSum.id));
    // Creature-related public rolls belong only to the connection which
    // witnessed them. Neither reload nor a new phone replays this history.
    assert.deepEqual(views(traffic.received).at(-1)?.rolls, traffic === display ? [physical] : undefined);
  }
  assert.deepEqual(views(owner.received).find(v => v.rolls?.[0]?.id === physical.id)?.rolls, [physical, initiative]);
  assert(!views(transfer.received).some(v => v.rolls?.length));
  for (const traffic of [master, observer]) {
    assert.deepEqual(views(traffic.received).at(-1)?.rolls, [physical, initiative, hiddenSum, secret]);
  }
  const privateFields = [seat.key, profile.characterId, imported.characterId, 'Волшебная стрела', 'Дребезги',
    ...owner.sent.filter(f => f.type === 'cast').map(f => f.operation)];
  for (const traffic of [observer, display]) {
    const wire = JSON.stringify(traffic.received);
    assert(!privateFields.some(value => wire.includes(value)), 'Another client received private character data');
  }
  for (const traffic of [owner, observer, display, master]) {
    const wire = JSON.stringify(traffic);
    for (const value of [mage.notes, ally.notes, reserve.name]) assert(!wire.includes(value), value);
  }
  checkProjection(owner.received, hiddenId, profile.characterId);
  checkProjection(observer.received, hiddenId, allyId);
  checkProjection(display.received, hiddenId);

  // Revoking this phone must remove the live controls without reverting to the
  // older balances from the imported file, or keeping an invisible write lock.
  if (!(await row.evaluate(el => el.classList.contains('chosen')))) await row.locator('.person').click();
  await gm.getByTitle('Удалить', { exact: true }).click();
  await gm.getByRole('dialog', { name: 'Удалить с карты?' }).getByRole('button', { name: 'Удалить' }).click();
  await replacement.getByTestId('sheet-connected').waitFor({ state: 'hidden' });
  const recovered = JSON.parse(await replacement.evaluate('localStorage.getItem("dnd-sheet-v1")')).state;
  const owned = recovered.chars[imported.characterId];
  assert.equal(recovered.currentId, imported.characterId);
  assert.equal(owned.hp.current, 11);
  assert(!owned.notes, 'A different phone must not receive personal notes.');
  assert.equal(owned.slotsUsed.reduce((sum: number, n: number) => sum + n, 0), 4);
  assert(!Object.hasOwn(owned, 'turn'));
  await replacement.locator('.bottomnav').getByText('Бой', { exact: true }).tap();
  const restoredHP = replacement.locator('.card').filter({ has: replacement.getByRole('heading', { name: 'Хиты', exact: true }) });
  await restoredHP.getByPlaceholder('Число').fill('1');
  await restoredHP.getByRole('button', { name: 'Лечение', exact: true }).tap();
  await restoredHP.getByText('12', { exact: true }).waitFor();
  await replacement.reload();
  await replacement.locator('.bottomnav').getByText('Бой').tap();
  await restoredHP.getByText('12', { exact: true }).waitFor();
  assert.equal(await replacement.getByTestId('sheet-connected').count(), 0);
  assert.deepEqual(errors, []);
  console.log('Репетиция с двумя листами пройдена. Снимки экранов в', screenshots);
} finally {
  await browser.close();
  await app.close();
}
