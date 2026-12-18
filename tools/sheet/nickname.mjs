// Run against two already built, local clients. Uses only disposable profiles
// and a loopback server. Do not save frames, invitation links or credentials.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createApp } from '../../packages/server/src/app.ts';
import { withOfflinePwa } from '../../spikes/server/pwa-fixture.ts';

const require = createRequire(resolve(import.meta.dirname, '../../spikes/package.json'));
const { chromium, devices } = require('playwright');
const sharp = require('sharp');
const jsQR = require('jsqr');
const [root, personal, out] = process.argv.slice(2).map(value => resolve(value));
assert(root && personal && out, 'node tools/sheet/nickname.mjs <VTT dist> <sheet dist> <output>');
mkdirSync(out, { recursive: true });
const parent = realpathSync(tmpdir());
const scratch = mkdtempSync(join(parent, 'vtt-nickname-'));
const db = join(scratch, 'synthetic.sqlite');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
const id = (page, test) => page.getByTestId(test);
const file = data => ({ name: 'Мира.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
const state = page => page.evaluate(() => JSON.parse(localStorage.getItem('dnd-sheet-v1')).state);
const nickname = 'Лунный мост';
const privateNote = 'only-at-home-917';
const errors = [];
const events = [];
let table;
let gm;
let tv;
let gmFrames;
let tvFrames;
const latest = messages => messages.findLast(m => m.type === 'view')?.view;
const saved = (view) => ({ sheet: view.sheet, self: view.self, turn: view.turn, initiative: view.initiative,
  hero: view.tokens.find(token => token.id === view.self) });

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled', maskColor: '#867e87',
    mask: [page.locator('.invitation img'), page.locator('.invitation strong'), page.locator('.game-header strong'),
      id(page, 'return-code'), id(page, 'sheet-code'), page.locator('input[name="code"]')] });
}

async function download(button) {
  const pending = button.page().waitForEvent('download');
  await button.click();
  const transfer = await pending;
  return JSON.parse(readFileSync(await transfer.path(), 'utf8'));
}

async function open(role) {
  const context = await browser.newContext({
    ...(role === 'gm' ? { viewport: { width: 1366, height: 768 } }
      : { ...devices['Pixel 7'], viewport: { width: 820, height: 390 } }),
    deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: true, locale: 'ru-RU',
  });
  context.setDefaultTimeout(6000);
  const origin = table.origin;
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    errors.push('WAN');
    return route.abort();
  });
  const received = [], sent = [];
  context.on('page', page => {
    const kind = context.pages().length > 1 ? 'tv' : role;
    page.on('pageerror', error => errors.push(kind + ' ' + error.message));
    page.on('websocket', socket => {
      socket.on('framesent', ({ payload }) => {
        if (payload.toString().includes(privateNote)) errors.push('private note');
        if (kind !== 'tv') sent.push(JSON.parse(payload.toString()));
      });
      socket.on('framereceived', ({ payload }) => {
        const raw = payload.toString();
        if (kind !== 'gm' && [table.gm, '"sessionResults"', '"lobby"', 'Вожак', '"displayKey"'].some(v => raw.includes(v))) errors.push('GM data');
        if (kind === 'tv' && [nickname, '"admission"', '"characterId"', '"sheet"', '"sessionResult"'].some(v => raw.includes(v))) errors.push('TV data');
        (kind === 'tv' ? tvFrames : received).push(JSON.parse(raw));
      });
    });
  });
  return { page: await context.newPage(), sent, received };
}

async function start() {
  table = await createApp({ root, db, port: 0, address: '127.0.0.1' });
  tvFrames = [];
  const master = await open('gm');
  gmFrames = master.received;
  gm = master.page;
  await gm.goto(table.launch());
  const opened = gm.context().waitForEvent('page');
  await id(gm, 'broadcast-open').click();
  tv = await opened;
  await tv.setViewportSize({ width: 1920, height: 1080 });
  await gm.getByRole('button', { name: /^Пригласить/ }).click();
  await id(gm, 'lobby').waitFor();
}
async function invite() {
  const old = latest(gmFrames)?.invite?.slice(-4);
  await id(gm, 'lobby-start').click();
  const label = tv.locator('.invitation strong');
  await (old ? label.filter({ hasNotText: old }) : label).waitFor();
  for (let i = 0; i < 3; i++) {
    const { data, info } = await sharp(await tv.locator('.invitation img').screenshot()).ensureAlpha()
      .raw().toBuffer({ resolveWithObject: true });
    const qr = jsQR(new Uint8ClampedArray(data), info.width, info.height);
    const link = qr && new URL(qr.data);
    if (link && link.origin === table.origin && link.pathname === '/sheet/' &&
        link.searchParams.get('code') === latest(gmFrames).invite.slice(-4)) return link.href;
  }
  throw Error('QR');
}
async function reward(xp, gp) {
  await id(gm, 'lobby-reward').click();
  await id(gm, 'reward-gp').fill(String(gp));
  await id(gm, 'reward-xp').fill(String(xp));
  await id(gm, 'reward-confirm').click();
  await id(gm, 'lobby-grant').waitFor({ state: 'hidden' });
}
async function finish(page) {
  await id(gm, 'lobby-finish').click();
  await id(gm, 'lobby-confirm').click();
  await id(page, 'game-result-download').waitFor();
}
async function stop() {
  for (const context of browser.contexts()) await context.close();
  await table.app.close();
  assert(tvFrames.length > 0);
}
async function checkWaiting(phone) {
  await id(phone.page, 'return-verification').waitFor();
  const number = await id(phone.page, 'return-verification').innerText();
  await id(gm, 'lobby-request').filter({ hasText: number }).waitFor();
  assert(phone.received.every(frame => frame.type === 'reject' || (frame.type === 'ack' && frame.waiting
    && !frame.waiting.choices.length && !frame.key && !frame.admission)));
}
async function run({ warm, cold }) {
  const legacy = {
    v: 1, id: 'wizard', name: 'Мира', created: true, raceId: 'human',
    classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
    base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 },
    hp: { current: 17, temp: 2 }, slotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0],
    spells: ['fire-bolt', 'magic-missile', 'shield'].map(id => ({ id, classId: 'wizard', prepared: true })),
    notes: privateNote, money: { gp: 12, sp: 4, pp: 0, ep: 0, cp: 0 }, xp: 1200,
    inventory: [{ uid: 'bag', baseId: 'backpack', magicId: null, custom: null, qty: 1, equipped: false, attuned: false }],
  };
  const pick = warm.waitForEvent('filechooser');
  await warm.getByRole('button', { name: /Загрузить героя/ }).tap();
  await (await pick).setFiles(file(legacy));
  await warm.getByRole('dialog').getByRole('button', { name: /Добавить копи/ }).tap();
  await warm.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  const home = await cold('denied');
  if (!(await state(home)).currentId) await home.locator('button.card').filter({ hasText: 'Волшебник' }).tap();
  const menu = page => page.getByRole('button', { name: 'Меню', exact: true }).tap();
  await menu(home);
  const outgoing = await download(id(home, 'game-export'));
  assert(!JSON.stringify(outgoing).includes(privateNote));
  events.push('Автономный личный лист, прежний JSON, экспорт одного героя без заметок');
  await start();
  const first = await invite();
  const original = await open('player');
  const phone = original.page;
  await phone.goto(first);
  await id(phone, 'game-file').setInputFiles(file(outgoing));
  assert.equal(await id(phone, 'sheet-nickname').inputValue(), outgoing.character.name);
  assert.equal(await id(phone, 'sheet-code').inputValue(), new URL(first).searchParams.get('code'));
  await id(phone, 'sheet-nickname').fill(nickname);
  await shot(phone, '01-consent');
  assert.equal(original.sent.length, 0);
  await id(phone, 'sheet-join').tap();
  await checkWaiting(original);
  assert.equal(original.sent.filter(cmd => cmd.type === 'join').length, 1);
  assert.equal(original.sent[0].source.nickname, nickname);
  await id(gm, 'lobby-accept').click();
  await id(phone, 'sheet-connected').waitFor();
  const quick = await open('player');
  await quick.page.goto(table.origin + '/play');
  const enter = quick.page.getByRole('button', { name: 'Войти в игру' });
  await quick.page.getByLabel('Имя').fill('Ива');
  await enter.tap();
  await quick.page.getByRole('alert').filter({ hasText: 'четыре цифры' }).waitFor();
  await quick.page.getByLabel('Код комнаты').fill(new URL(first).searchParams.get('code'));
  const speed = quick.page.getByLabel('Скорость');
  for (const bad of ['', '-1', '0.5', '1000']) {
    await speed.fill(bad);
    await enter.tap();
    await quick.page.getByRole('alert').filter({ hasText: 'Укажите скорость' }).waitFor();
    assert(await speed.evaluate(node => node === document.activeElement));
  }
  await speed.fill('');
  await enter.tap();
  await shot(quick.page, '01a-speed');
  await speed.fill('30');
  assert.equal(await quick.page.getByRole('alert').count(), 0);
  assert.equal(quick.sent.length, 0);
  events.push('Форма быстрого входа показывает русские ошибки кода и скорости, без отправки неполной заявки');
  await quick.page.getByRole('button', { name: 'Вернуть героя' }).tap();
  const pin = await quick.page.locator('.recovery-code output').innerText();
  await gm.keyboard.press('Escape');
  await gm.locator('.roster-scroll strong').filter({ hasText: outgoing.character.name }).click();
  await gm.getByTitle('Передать героя на другой телефон').click();
  await gm.getByLabel('Код с нового телефона').fill(pin);
  await gm.getByRole('button', { name: 'Передать героя', exact: true }).click();
  await quick.page.locator('.recovery-phone [role=alert]').filter({ hasText: 'Продолжить по нику' }).waitFor();
  assert.deepEqual(quick.received, [{ type: 'ack', pin }, { type: 'reject', reason: 'access' }]);
  await quick.page.context().close();
  await gm.keyboard.press('Escape');
  await gm.getByRole('button', { name: /^Пригласить/ }).click();
  events.push('Быстрый вход без листа не получил героя по коду. Игрок видит подсказку о возврате по нику');
  await reward(100, 7);
  await finish(phone);
  await id(phone, 'game-result').getByText(nickname, { exact: false }).waitFor();
  assert.equal(await phone.locator('.map-alerts').getByText(/Сессия завершена/).count(), 0);
  await shot(phone, '01b-finish');
  const before = saved(latest(original.received));
  assert.equal(before.sheet.xp, 1300);
  await phone.getByRole('button', { name: 'Выйти из-за стола' }).tap();
  events.push('QR и ник предзаполнены, до согласия 0 сообщений, после одного нажатия 1 заявка, завершение без экспорта');

  const second = await invite();
  await phone.goto(first);
  await id(phone, 'game-return').tap();
  await id(phone, 'return-confirm').tap();
  await phone.getByRole('alert').filter({ hasText: 'Проверьте код' }).waitFor();
  await phone.goto(second);
  await id(phone, 'game-return').tap();
  await id(phone, 'return-access').waitFor();
  await shot(phone, '02-known');
  await id(phone, 'return-confirm').tap();
  await id(phone, 'sheet-connected').waitFor();
  assert.deepEqual(saved(latest(original.received)), before);
  assert.equal(latest(gmFrames).lobby.requests.length, 0);
  assert(original.sent.at(-1).proof);
  await phone.reload();
  await phone.locator('[data-testid="sheet-open-session"][data-status="connected"]').waitFor();
  assert.deepEqual(saved(latest(original.received)), before);
  events.push('Старый QR отклонён, сохранённый доступ подтверждён без заявки, все игровые поля совпали после перезагрузки');
  const previous = table.origin;
  await stop();
  await start();
  assert.notEqual(table.origin, previous);
  const next = await invite();
  const blank = await open('player');
  await blank.page.goto(table.origin + '/sheet/');
  await id(blank.page, 'game-return').tap();
  await id(blank.page, 'return-code').fill(new URL(next).searchParams.get('code'));
  await id(blank.page, 'sheet-nickname').fill(nickname);
  await id(blank.page, 'return-confirm').tap();
  await checkWaiting(blank);
  await id(gm, 'lobby-reject').click();
  await blank.page.getByRole('alert').filter({ hasText: 'отклонил' }).waitFor();
  await id(blank.page, 'return-confirm').tap();
  await checkWaiting(blank);
  await shot(gm, '03-gm-confirm');
  await id(gm, 'lobby-accept').click();
  await id(blank.page, 'sheet-connected').waitFor();
  assert.deepEqual(saved(latest(blank.received)), before);
  const restored = (await state(blank.page)).chars[outgoing.character.id];
  assert.equal(restored.xp, 1300);
  assert.equal(restored.money.gp, 19);
  assert.equal(restored.hp.current, 17);
  assert.deepEqual(restored.spells, outgoing.character.spells);
  await shot(blank.page, '04-restored');
  await reward(20, 2);
  await finish(blank.page);
  const result = await download(id(blank.page, 'game-result-download'));
  assert.deepEqual(result, await download(id(gm, 'lobby-result-download')));
  assert.equal(result.characterId, outgoing.character.id);
  assert.equal(result.transferId, outgoing.transferId);
  assert.equal(result.xp, 1320);
  assert.equal(result.money.gp, 21);
  events.push('Перезапуск сервера на новом порту, новый телефон, ручной вход, отказ и допуск, совпадение полного состояния и итогов мастера');

  // A separate home edit overlaps only the gold reward. It must not erase
  // the experience earned during either evening.
  await home.evaluate(characterId => {
    const copy = JSON.parse(localStorage.getItem('dnd-sheet-v1'));
    copy.state.chars[characterId].money.gp = 37;
    localStorage.setItem('dnd-sheet-v1', JSON.stringify(copy));
  }, result.characterId);
  const offline = await cold('denied');
  if (!(await state(offline)).currentId) await offline.locator('button.card').first().tap();
  await menu(offline);
  await id(offline, 'result-input').setInputFiles(file(result));
  await id(offline, 'result-preview').waitFor();
  assert(await id(offline, 'result-apply').isDisabled());
  await shot(offline, '05-conflict');
  await offline.locator('input[type=radio][value=home]').check();
  await id(offline, 'result-apply').tap();
  await id(offline, 'result-preview').waitFor({ state: 'hidden' });
  const persisted = await state(await cold('denied'));
  assert.deepEqual(Object.keys(persisted.chars), [result.characterId]);
  const final = persisted.chars[result.characterId];
  assert.equal(final.notes, privateNote);
  assert.equal(final.xp, 1320);
  assert.equal(final.money.gp, 37);
  events.push('Холодный вход PWA без сети, конфликт правок, сохранены домашние 37 зм и личные заметки, применено 1320 опыта');
  await stop();
  assert.deepEqual(errors, []);
  const report = { browser: browser.version(), beforeRevision: before.sheet.revision, events, errors };
  writeFileSync(join(out, 'results.json'), JSON.stringify(report, null, 2));
  console.log(report);
}
try {
  await withOfflinePwa(personal, run, scratch);
} catch (error) {
  console.error(events, errors);
  console.error(error.name, error.stack?.match(/nickname\.mjs:\d+:\d+/)?.[0]);
  process.exitCode = 1;
} finally {
  await browser.close();
  if (table?.app.server.listening) await table.app.close();
  if (dirname(realpathSync(scratch)) === parent) rmSync(scratch, { recursive: true, maxRetries: 4 });
}
