/** A hero made at the table, his possessions, the way home and back, and the ways to him from other phones.
 * Run after the web build. An alternate web root is useful for the EXE sheet. */
import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices, type Page } from 'playwright';
import { registerTable } from '@vtt/server/table.ts';
import type { Command, Response, View } from '@vtt/shared/table/protocol.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { find } from './find.ts';
import { equippedItems, openTable, sheetId, sheetTab, tableStatus } from './sheet-page.ts';
import { atTable, battle, hud } from './hud.ts';

const screens = ensureDir(resolve(DATA, 'game-player-e2e'));
const root = process.argv[2] ? resolve(process.argv[2]) : WEB_DIST;
const app = Fastify();
await app.register(fastifyStatic, { root });
await app.register(websocket, { options: { maxPayload: 4 * 1024 * 1024 } });
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const gm = await app.injectWS('/api/table');
const history: Response[] = [];
let view: View;
gm.on('message', frame => {
  const message: Response = JSON.parse(String(frame));
  history.push(message);
  if (message.type === 'view') view = message.view;
});
async function until(ok: () => unknown, what = 'ожидаемое состояние стола') {
  for (let i = 0; i < 200 && !ok(); i++) await wait(20);
  assert(ok(), 'Не дождались: ' + what);
}
async function send(command: Command) {
  const from = history.length;
  gm.send(JSON.stringify(command));
  await until(() => history.slice(from).some(frame => frame.type === 'ack' || frame.type === 'reject'));
  assert(!history.slice(from).some(frame => frame.type === 'reject'), 'Отклонено действие мастера ' + command.type);
  await until(() => history.slice(from).some(frame => frame.type === 'view'));
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const errors: Error[] = [];
async function phone() {
  const page = await browser.newPage({
    ...devices['Pixel 7'], viewport: { width: 770, height: 360 }, deviceScaleFactor: 1, serviceWorkers: 'block',
  });
  page.on('pageerror', e => errors.push(e));
  page.setDefaultTimeout(6500);
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false }));
  return page;
}
const connected = (page: Page) => atTable(page);
async function capture(page: Page, name: string) {
  assert(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: resolve(screens, name + '.png'), animations: 'disabled',
    maskColor: '#d9d2c4', mask: [page.getByTestId(testId('sheet-code')), page.getByTestId(testId('game-code'))] });
}
/** «Сохранить в файл» in the window of the table: the file is read back, and the hero stays at the table. */
async function saveHero(page: Page, shot: string) {
  await hud(page, 'sheet');
  await openTable(page);
  const table = page.getByTestId(testId('sheet-session'));
  const started = page.waitForEvent('download');
  await table.getByTestId(sheetId('hero-save')).tap();
  const download = await started;
  const bytes = await readFile(await download.path());
  const file = JSON.parse(bytes.toString('utf8'));
  assert.deepEqual(JSON.parse(new TextDecoder('windows-1251').decode(bytes)), file);
  assert(!JSON.stringify(file).includes(key));
  await capture(page, shot);
  await table.getByTestId(testId('sheet-close-session')).tap();
  await table.waitFor({ state: 'hidden' });
  await tableStatus(page, view.curtain ? 'paused' : 'connected');
  return file;
}
/** Back to a hero by the nickname, from the QR. Nobody has to allow it. */
async function returnBy(page: Page, nickname: string) {
  await page.goto(origin + '/sheet/?code=' + code());
  await page.getByTestId(testId('game-return')).tap();
  await page.getByTestId(testId('return-name')).fill(nickname);
  await page.getByTestId(testId('return-confirm')).tap();
}
const code = () => view.invite!.slice(-4);
const taken = (page: Page) => find(page, 'sheet-away', { place: 'taken' }).getByTestId(testId('sheet-take')).waitFor();
/** The heroes this phone keeps: none of them is at the table. */
const kept = 'Object.keys(JSON.parse(localStorage.getItem("dnd-sheet-v1") ?? "{}").state?.chars ?? {})';
try {
  await send({ type: 'login', key });
  const local = await phone();
  await local.goto(origin + '/sheet/');
  await capture(local, '01-list');
  await local.getByRole('button', { name: '+ Новый персонаж' }).tap();
  for (let i = 0; i < 16; i++) {
    if (await local.getByRole('heading', { level: 1 }).innerText() === 'Готово!') break;
    await local.getByRole('button', { name: /^(Далее|Пропустить|Взять и дальше)$/ }).tap();
  }
  await local.getByRole('button', { name: 'Начать играть' }).tap();
  await openTable(local);
  await local.getByTestId(testId('sheet-code')).fill(code());
  await local.getByTestId(testId('sheet-nickname')).fill('Играю здесь');
  await local.getByTestId(testId('sheet-join')).tap();
  await connected(local);
  await until(() => view.lobby?.sheetHeroes.length, 'герой за столом');
  const id = view!.lobby!.sheetHeroes[0]!;
  assert(id);
  await hud(local, 'sheet');
  await sheetTab(local, 'Вещи').tap();
  await local.getByTestId(sheetId('hero-money-gp')).fill('27');
  await local.getByTestId(sheetId('hero-money-gp')).press('Enter');
  const equipped = equippedItems(local);
  await until(() => view.heroCards?.[id]?.money?.gp === 27);
  const before = await equipped.count();
  assert(before > 0);
  await equipped.first().tap();
  await equipped.nth(before - 1).waitFor({ state: 'detached' });
  await send({ type: 'reward', id, revision: view!.heroCards![id]!.revision!, xp: 0, gp: 8 });
  await local.getByTestId(sheetId('hero-money-gp')).and(local.locator('[value="35"]')).waitFor();
  assert.deepEqual(await local.evaluate(kept), []);
  await capture(local, '02-items');
  await local.reload();
  await tableStatus(local, 'connected');
  // A GM condition that changes the speed must not create a build conflict
  // with an untouched local character (PHB 2014 p. 291).
  for (const exhaustion of [2, 0]) {
    await send({
      type: 'action', id, revision: view!.tokens.find(t => t.id === id)!.actions?.revision ?? 0,
      initiativeRevision: view!.initiativeRevision!,
      change: { kind: 'conditions', conditions: exhaustion ? { exhaustion } : {}, fearSource: null },
    });
    await until(() => (view!.tokens.find(t => t.id === id)!.effects ?? []).some(e => JSON.stringify(e).includes('exhaustion')) === exhaustion > 0);
  }
  // The hero goes home at any moment and as often as the player likes. Behind the curtain the file is the same.
  const created = await saveHero(local, '03-home');
  assert.equal(created.kind, 'dnd-hero');
  assert.equal(created.character.money.gp, 35);
  assert.equal(created.character.inventory.filter((item: { equipped: boolean }) => item.equipped).length, before - 1);
  await send({ type: 'curtain', closed: true });
  const again = await saveHero(local, '03b-home-behind-curtain');
  assert.deepEqual(again.character, created.character);
  await send({ type: 'curtain', closed: false });
  assert.deepEqual(view!.lobby!.sheetHeroes, [id]);

  // A table-created sheet has no personal transfer ID. Another phone still opens it whole by the nickname,
  // with the equipment and the gold.
  const secondPhone = await phone();
  await returnBy(secondPhone, 'играю здесь');
  await connected(secondPhone);
  const recovered = await saveHero(secondPhone, '03c-home-second-phone');
  assert.deepEqual(recovered.character, created.character);
  // The former phone says so by itself, without opening the window of the table, and takes the hero back.
  await taken(local);
  assert.equal(await battle(local).count(), 0);
  await capture(local, '04-other-phone');
  await find(local, 'sheet-away').getByTestId(testId('sheet-take')).tap();
  await find(local, 'sheet-away').waitFor({ state: 'detached' });
  await taken(secondPhone);
  await tableStatus(local, 'connected');

  // The GM closes the place: both phones lose the hero, and any player can take him.
  await send({ type: 'revoke', id });
  for (const page of [local, secondPhone]) {
    const ended = page.getByTestId(testId('sheet-access-ended'));
    await ended.filter({ hasText: 'Мастер закрыл это место' }).waitFor();
    assert.equal(await page.getByTestId(testId('next-phone')).count(), 0);
    if (page === local) await capture(page, '04b-place-closed');
    await ended.getByTestId(testId('sheet-access-ok')).tap();
    await ended.waitFor({ state: 'hidden' });
  }
  await secondPhone.close();
  const guest = await phone();
  await guest.goto(origin + '/sheet/?code=' + code());
  // The code has come with the QR, so the list is there at once.
  await guest.getByTestId(testId('game-borrow')).tap();
  const free = find(guest, 'return-choice', { id });
  await free.waitFor();
  assert(await free.isDisabled(), 'Герой с листом ждёт ник нового игрока');
  await guest.getByTestId(testId('return-owner')).fill('Другой игрок');
  await capture(guest, '05-free-hero');
  await free.tap();
  await connected(guest);
  assert.deepEqual(await guest.evaluate(kept), []);
  assert.equal(view!.lobby?.nicknames?.[id], 'Другой игрок');
  await guest.close();

  // Reuse the validated, synthetic character returned by the table as another hero from another home. Only the
  // transfer ID and timestamp vary between his two personal exports.
  const traveller = 'traveller';
  const file = (n: number) => {
    const transferId = 'guest-transfer-' + n;
    return {
      name: 'hero.dnd.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        ...created, file: transferId, saved: created.saved + n,
        character: { ...created.character, id: traveller, name: 'Странник' },
      })),
    };
  };
  // Keep the same device and origin. The credential of the former hero must
  // neither auto-authorise the new file nor create a duplicate hero.
  const player = local;
  for (const n of [1, 2]) {
    await player.goto(origin + '/sheet/?code=' + code());
    if (n === 1) {
      const bad = { ...file(n), buffer: Buffer.from('{"version":1}') };
      await player.getByTestId(testId('game-file')).setInputFiles(bad);
      await player.getByTestId(testId('game-offer')).getByRole('alert').waitFor();
      await player.getByTestId(testId('game-file')).setInputFiles(file(n));
      await player.getByTestId(testId('game-preview')).waitFor();
      await player.getByTestId(testId('dialog-close')).tap();
      assert.deepEqual(view!.lobby!.sheetHeroes, [id]);
      assert.deepEqual(await player.evaluate(kept), []);
    }
    await player.getByTestId(testId('game-file')).setInputFiles(file(n));
    await player.getByTestId(testId('game-preview')).waitFor();
    assert.equal(await player.getByTestId(testId('sheet-code')).inputValue(), code());
    await capture(player, '06-preview');
    await player.getByTestId(testId('sheet-join')).tap();
    // He is at the table already: nothing of the second file gets there by itself.
    if (n === 2) {
      await player.getByTestId(sheetId('hero-replace')).waitFor();
      await capture(player, '06b-known-hero');
      await player.getByTestId(sheetId('hero-file-cancel')).tap();
    }
    await connected(player);
    await until(() => view.lobby!.sheetHeroes.length === 2, 'второй герой за столом');
    assert.deepEqual(await player.evaluate(kept), []);
    const hero: string = view!.lobby!.sheetHeroes.find(other => other !== id)!;
    if (n === 1) {
      await send({ type: 'reward', id: hero, revision: view!.heroCards![hero]!.revision!, xp: 0, gp: 5 });
      await until(() => view!.heroCards![hero]!.money!.gp === 40);
    }
    await hud(player, 'sheet');
    if (n === 2) await send({ type: 'curtain', closed: true });
    const result = await saveHero(player, '07-result');
    assert.equal(result.kind, 'dnd-hero');
    assert.equal(result.character.id, traveller);
    assert.equal(result.character.money.gp, 40);
    assert.equal(result.character.hp.current, view!.tokens.find(t => t.id === hero)!.health!.current);
    await openTable(player);
    const table = player.getByTestId(testId('sheet-session'));
    await table.getByTestId(testId('sheet-disconnect')).tap();
    await table.getByTestId(testId('sheet-exit')).tap();
    await table.waitFor({ state: 'hidden' });
  }
  assert.deepEqual(errors, []);
  console.log('Создание героя на месте, вещи, золото, герой домой, второй телефон, закрытое место, свободный герой и два файла одного героя проверены.');
} finally {
  gm.close();
  await browser.close();
  await app.close();
}
