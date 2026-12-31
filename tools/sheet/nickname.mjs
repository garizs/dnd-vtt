// Run against two already built, local clients. Uses only disposable profiles
// and a loopback server. Do not save frames, invitation links or credentials.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../../packages/server/src/app.ts';
import { withOfflinePwa } from '../../spikes/server/pwa-fixture.ts';
import { heroNumbers } from '../../spikes/server/hero-files.ts';
import { testId } from '../../packages/shared/src/table/test-ids.ts';
import { find } from '../../spikes/server/find.ts';
import { hands, hurt, openTv } from '../../spikes/server/master.ts';
import { heroCards, openTable, sheetId, tableStatus } from '../../spikes/server/sheet-page.ts';
import { atTable, battle, hud, inTouch } from '../../spikes/server/hud.ts';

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
let stand;
let master;
let tvFrames;
const latest = messages => messages.findLast(m => m.type === 'view')?.view;
const online = () => latest(master.received).online;
const saved = (view) => ({ sheet: view.sheet, self: view.self, turn: view.turn, initiative: view.initiative,
  hero: view.tokens.find(token => token.id === view.self) });

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled', maskColor: '#867e87',
    mask: [page.getByTestId(testId('invite-qr')), page.getByTestId(testId('invite-code')), page.getByTestId(testId('game-code')),
      page.getByTestId(testId('return-code')), page.getByTestId(testId('sheet-code'))] });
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

async function until(label, check, ms = 12_000) {
  const end = performance.now() + ms;
  while (!check()) {
    if (performance.now() > end) throw Error(label);
    await delay(30);
  }
}
async function start(port = 0) {
  table = await createApp({ root, db, port, address: '127.0.0.1' });
}
async function screens() {
  tvFrames = [];
  master = await open('gm');
  gm = master.page;
  stand = hands(gm, { origin: table.origin, key: table.gm });
  await gm.goto(table.launch());
  tv = await openTv(stand);
  await gm.getByTestId(testId('invite-open')).click();
  await id(gm, 'lobby').waitFor();
}
async function invite() {
  const code = latest(master.received).invite.slice(-4);
  await tv.getByTestId(testId('invite-code')).filter({ hasText: code }).waitFor();
  for (let i = 0; i < 3; i++) {
    const { data, info } = await sharp(await tv.getByTestId(testId('invite-qr')).screenshot()).ensureAlpha()
      .raw().toBuffer({ resolveWithObject: true });
    const qr = jsQR(new Uint8ClampedArray(data), info.width, info.height);
    const link = qr && new URL(qr.data);
    if (link && link.origin === table.origin && link.pathname === '/sheet/' && link.searchParams.get('code') === code) return link.href;
  }
  throw Error('QR');
}
const player = hero => find(gm, 'lobby-player', { id: hero });
async function gold(hero, gp) {
  await player(hero).getByTestId(testId('lobby-reward')).click();
  await id(gm, 'reward-gp').fill(String(gp));
  await id(gm, 'reward-confirm').click();
  await id(gm, 'lobby-grant').waitFor({ state: 'hidden' });
}
/** The hero goes home from the phone and stays at the table. The GM can give him away too, without the records of the player. */
async function saveHero({ page, received }, name) {
  await hud(page, 'sheet');
  await openTable(page);
  const file = await download(page.getByTestId(testId('sheet-session')).getByTestId(sheetId('hero-save')));
  if (name) await shot(page, name);
  await page.getByTestId(testId('sheet-show-map')).tap();
  await battle(page).waitFor({ state: 'attached' });
  const { self } = latest(received);
  assert(online().includes(self));
  assert.equal(file.character.notes, privateNote);
  const given = await download(player(self).getByTestId(testId('lobby-home')));
  assert(!JSON.stringify(given).includes(privateNote));
  assert.deepEqual(heroNumbers(given), heroNumbers(file));
  return file;
}
async function stop() {
  for (const context of browser.contexts()) await context.close();
  await table.app.close();
  assert(tvFrames.length > 0);
}
/** Comes back by the nickname alone, from a phone that has never been here. */
async function comeBack(code, name) {
  const phone = await open('player');
  await phone.page.goto(table.origin + '/sheet/');
  await id(phone.page, 'game-return').tap();
  await id(phone.page, 'return-code').fill(code);
  await id(phone.page, 'return-name').fill(name);
  await id(phone.page, 'return-confirm').tap();
  return phone;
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
  await warm.getByRole('button', { name: /Открыть файл/ }).tap();
  await (await pick).setFiles(file(legacy));
  await warm.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  const home = await cold('denied');
  if (!(await state(home)).currentId) await heroCards(home, 'Волшебник').tap();
  const menu = page => page.getByRole('button', { name: 'Меню', exact: true }).tap();
  await menu(home);
  const outgoing = await download(id(home, 'hero-save'));
  // The notes travel in the file. The table and the other screens never get them, see open().
  assert.equal(outgoing.character.notes, privateNote);
  events.push('Автономный личный лист, прежний JSON, экспорт одного героя целиком, с заметками');
  await start();
  await screens();
  const first = await invite(), code = new URL(first).searchParams.get('code');
  const original = await open('player');
  const phone = original.page;
  await phone.goto(first);
  await id(phone, 'game-file').setInputFiles(file(outgoing));
  assert.equal(await id(phone, 'sheet-nickname').inputValue(), outgoing.character.name);
  assert.equal(await id(phone, 'sheet-code').inputValue(), code);
  await id(phone, 'sheet-nickname').fill(nickname);
  await shot(phone, '01-consent');
  assert.equal(original.sent.length, 0);
  // The code outlives the QR on the TV, and nobody has to let the player in.
  await id(gm, 'invite-toggle').click();
  await tv.getByTestId(testId('invite')).waitFor({ state: 'detached' });
  const asked = master.sent.length;
  await id(phone, 'sheet-join').tap();
  await atTable(phone);
  assert.equal(original.sent.filter(cmd => cmd.type === 'join').length, 1);
  assert.equal(original.sent[0].source.nickname, nickname);
  assert.equal(master.sent.length, asked);
  const mira = latest(original.received).self;
  await player(mira).filter({ hasText: nickname }).waitFor();
  await id(gm, 'invite-toggle').click();
  assert.equal(await invite(), first);
  events.push('QR и ник предзаполнены, до согласия 0 сообщений, после одного нажатия игрок за столом. Мастер ничего не нажимал, QR на ТВ был убран');

  const quick = await open('player');
  await quick.page.goto(table.origin + '/play');
  const enter = quick.page.getByTestId(testId('figure-form-save'));
  await quick.page.getByTestId(testId('figure-form-name')).fill('Ива');
  await enter.tap();
  await quick.page.getByRole('alert').filter({ hasText: 'четыре цифры' }).waitFor();
  await quick.page.getByTestId(testId('return-code')).fill(code);
  const speed = quick.page.getByTestId(testId('figure-form-speed'));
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
  events.push('Форма быстрого входа показывает русские ошибки кода и скорости, без отправки неполного героя');
  await enter.tap();
  await atTable(quick.page);
  const iva = latest(quick.received).self;
  await player(iva).getByTestId(testId('lobby-revoke')).click();
  await id(gm, 'lobby-confirm').click();
  const entry = quick.page.getByTestId(testId('entry'));
  await entry.waitFor();
  // The place is closed and has no nickname, so anybody may take this hero. Мира keeps hers.
  await entry.getByTestId(testId('return-code')).fill(code);
  await entry.getByTestId(testId('return-free')).tap();
  const free = entry.getByTestId(testId('return-choice'));
  await free.first().waitFor();
  assert.equal(await free.count(), 1);
  assert.equal(await free.getAttribute('data-id'), iva);
  await free.tap();
  await atTable(quick.page);
  assert.equal(latest(quick.received).self, iva);
  await quick.page.context().close();
  events.push('Быстрый герой без листа. Мастер закрыл место, и героя взяли из списка свободных. Героя с ником в списке нет');

  await gold(mira, 7);
  const early = await saveHero(original, '01b-home');
  assert.equal(early.character.xp, 1200);
  assert.equal(early.character.money.gp, 19);
  const before = saved(latest(original.received));
  events.push('«Сохранить в файл» с телефона отдаёт героя целиком, у мастера того же героя без заметок, герой остаётся за столом');

  // The program is closed and opened again. No window is touched.
  const port = Number(new URL(table.origin).port), marks = [master.received.length, original.received.length, tvFrames.length];
  await table.app.close();
  await start(port);
  await until('Окна не вернулись после перезапуска', () => [master.received, original.received, tvFrames]
    .every((frames, i) => latest(frames.slice(marks[i]))) && online()?.includes(mira));
  assert.deepEqual(saved(latest(original.received)), before);
  assert.equal(original.sent.filter(cmd => cmd.type === 'join').length, 1);
  assert.equal(await invite(), first);
  await inTouch(phone);
  await shot(phone, '02-known');
  await phone.reload();
  await tableStatus(phone, 'connected');
  assert.deepEqual(saved(latest(original.received)), before);
  events.push('После перезапуска те же QR, код, окно мастера и ТВ. Телефон за столом сам, все игровые поля совпали, после перезагрузки страницы тоже');

  const wrong = String((Number(code) + 1) % 10_000).padStart(4, '0');
  const blank = await comeBack(wrong, nickname);
  await blank.page.getByRole('alert').filter({ hasText: 'Проверьте код' }).waitFor();
  await id(blank.page, 'return-code').fill(code);
  await id(blank.page, 'return-name').fill('Чужой ник');
  await id(blank.page, 'return-confirm').tap();
  await blank.page.getByRole('alert').filter({ hasText: 'Такого ника' }).waitFor();
  assert(blank.received.every(frame => frame.type === 'reject'));
  await id(blank.page, 'return-name').fill(nickname);
  await id(blank.page, 'return-confirm').tap();
  await atTable(blank.page);
  assert.deepEqual(saved(latest(blank.received)), before);
  const { character: restored } = await saveHero(blank);
  // The hero lives at the table, the phone keeps none.
  assert.deepEqual(await blank.page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('dnd-sheet-v1') ?? '{}').state?.chars ?? {})), []);
  assert.equal(restored.xp, 1200);
  assert.equal(restored.money.gp, 19);
  assert.equal(restored.hp.current, 17);
  assert.deepEqual(restored.spells, outgoing.character.spells);
  await shot(gm, '03-gm-confirm');
  await shot(blank.page, '04-restored');
  const away = page => page.getByTestId(testId('sheet-away')).and(page.locator('[data-place=taken]')).filter({ visible: true }).first();
  await away(phone).waitFor();
  await away(phone).getByTestId(testId('sheet-take')).tap();
  await away(blank.page).waitFor();
  await away(phone).waitFor({ state: 'detached' });
  assert.deepEqual(saved(latest(original.received)), before);
  events.push('Чужие код и ник отклонены. По нику герой открылся на новом телефоне, прежний узнал об этом и вернул героя себе');

  // Another house: the address is new, so the phone needs the QR and the nickname again.
  const previous = table.origin;
  await stop();
  await start();
  await screens();
  assert.notEqual(table.origin, previous);
  assert.equal(new URL(await invite()).searchParams.get('code'), code);
  const moved = await comeBack(code, nickname);
  await atTable(moved.page);
  assert.deepEqual(saved(latest(moved.received)), before);
  await gold(mira, 2);
  await gm.keyboard.press('Escape');
  await hurt(stand, outgoing.character.name, 5);
  // Temporary hit points go first, PHB 2014 p. 198.
  assert.equal(latest(master.received).tokens.find(t => t.id === mira).health.current, 14);
  await gm.getByTestId(testId('invite-open')).click();
  await id(gm, 'lobby').waitFor();
  const whole = await saveHero(moved), result = whole.character;
  assert.equal(result.id, outgoing.character.id);
  assert.equal(result.xp, 1200);
  assert.equal(result.money.gp, 21);
  assert.equal(result.hp.current, 14);
  events.push('Другой адрес: тот же код, вход по нику, совпадение полного состояния, в файлах игрока и мастера одни числа');

  // Home has changed the gold meanwhile. The hero of the file comes as he is, and the one of home stays among the earlier ones.
  await home.evaluate(characterId => {
    const copy = JSON.parse(localStorage.getItem('dnd-sheet-v1'));
    copy.state.chars[characterId].money.gp = 37;
    localStorage.setItem('dnd-sheet-v1', JSON.stringify(copy));
  }, result.id);
  const offline = await cold('denied');
  if (!(await state(offline)).currentId) await heroCards(offline).first().tap();
  await menu(offline);
  await id(offline, 'hero-file').setInputFiles(file(whole));
  await id(offline, 'hero-file-card').waitFor();
  await shot(offline, '05-same-hero');
  await id(offline, 'hero-replace').tap();
  await id(offline, 'hero-file-card').waitFor({ state: 'hidden' });
  const persisted = await state(await cold('denied'));
  assert.deepEqual(Object.keys(persisted.chars), [result.id]);
  const final = persisted.chars[result.id];
  assert.equal(final.notes, privateNote);
  assert.equal(final.hp.current, 14);
  assert.equal(final.money.gp, 21);
  assert.equal(JSON.parse(persisted.transfers[result.id].kept[0].hero).money.gp, 37);
  events.push('Холодный вход PWA без сети: герой из файла заменил домашнего, 14 хитов и 21 зм, прежний с 37 зм в «Прежних версиях»');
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
