/** Local character creation, possessions, resuming the campaign with a fresh file.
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
async function until(ok: () => unknown) {
  for (let i = 0; i < 200 && !ok(); i++) await wait(20);
  assert(ok(), 'Не получено ожидаемое состояние стола.');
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
async function accept(page: Page) {
  await page.getByTestId('lobby-waiting').waitFor();
  await until(() => view.lobby?.requests.length);
  const request = view.lobby!.requests[0]!.request;
  await send({ type: 'decide', request, accept: true });
  await page.getByTestId('sheet-connected').waitFor();
}
async function capture(page: Page, name: string) {
  assert(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: resolve(screens, name + '.png'), animations: 'disabled',
    maskColor: '#d9d2c4', mask: [page.getByTestId('sheet-code'), page.locator('.game-header strong')] });
}
async function download(page: Page) {
  await page.getByTestId('game-result').waitFor();
  const started = page.waitForEvent('download');
  await page.getByTestId('game-result-download').tap();
  const download = await started;
  const filename = page.getByTestId('game-result-filename');
  await filename.waitFor();
  assert((await filename.innerText()).includes(download.suggestedFilename()));
  assert(await filename.evaluate(el => el.scrollWidth <= el.clientWidth));
  const bytes = await readFile(await download.path());
  const file = JSON.parse(bytes.toString('utf8'));
  assert.deepEqual(JSON.parse(new TextDecoder('windows-1251').decode(bytes)), file);
  assert(!JSON.stringify(file).includes(key));
  return file;
}
const selected = '(() => { const {state}=JSON.parse(localStorage.getItem("dnd-sheet-v1")); return state.chars[state.currentId]; })()';
try {
  await send({ type: 'login', key });
  await send({ type: 'startSession' });
  const local = await phone();
  await local.goto(origin + '/sheet/');
  await capture(local, '01-list');
  await local.getByRole('button', { name: '+ Новый персонаж' }).tap();
  for (let i = 0; i < 16; i++) {
    if (await local.locator('.wiz-step-title').innerText() === 'Готово!') break;
    await local.locator('.wiz-footer button').filter({ hasText: /^(Далее|Пропустить|Взять и дальше)$/ }).tap();
  }
  await local.getByRole('button', { name: 'Начать играть' }).tap();
  await local.getByTestId('sheet-open-session').tap();
  await local.getByTestId('sheet-code').fill(view!.invite!.slice(-4));
  await local.getByTestId('sheet-nickname').fill('Играю здесь');
  await local.getByTestId('sheet-join').tap();
  await accept(local);
  const id = view!.lobby!.sheetHeroes[0]!;
  assert(id);
  await local.getByTestId('hud-sheet').tap();
  await local.locator('.bottomnav button').filter({ hasText: 'Вещи' }).tap();
  await local.locator('.grid5 input').nth(1).fill('27');
  await local.locator('.grid5 input').nth(1).press('Enter');
  await local.waitForFunction(selected + '.money.gp === 27');
  const equipped = local.locator('input[type=checkbox][title="Надето / в руках"]:checked');
  const before = await local.evaluate<number>(selected + '.inventory.filter(i => i.equipped).length');
  assert(before > 0);
  await equipped.first().tap();
  await local.waitForFunction(selected + '.inventory.filter(i => i.equipped).length === ' + (before - 1));
  await until(() => view.heroCards?.[id]?.money?.gp === 27);
  await send({ type: 'reward', id, revision: view!.heroCards![id]!.revision!, xp: 150, gp: 8 });
  await local.waitForFunction(selected + '.money.gp === 35 && ' + selected + '.xp === 150');
  await capture(local, '02-items');
  await local.reload();
  await local.locator('[data-testid=sheet-open-session][data-status=connected]').waitFor();
  // A GM condition that changes the speed must not create a build conflict
  // with an untouched local character (PHB 2014 p. 291).
  for (const exhaustion of [2, 0]) {
    await send({
      type: 'action', id, revision: view!.tokens.find(t => t.id === id)!.actions?.revision ?? 0,
      initiativeRevision: view!.initiativeRevision!,
      change: { kind: 'conditions', conditions: exhaustion ? { exhaustion } : {}, fearSource: null },
    });
    await local.waitForFunction(selected + '.exhaustion === ' + exhaustion);
  }
  await send({ type: 'curtain', closed: true });
  await send({ type: 'finishSession' });
  await local.getByTestId('game-result-waiting').waitFor();
  assert.equal(await local.getByTestId('game-result-download').count(), 0);
  await send({ type: 'curtain', closed: false });
  const created = await download(local);
  assert.equal(created.kind, 'dnd-created');
  assert.equal(created.character.money.gp, 35);
  assert.equal(created.character.xp, 150);
  assert.equal(created.character.inventory.filter((item: { equipped: boolean }) => item.equipped).length, before - 1);
  await capture(local, '03-new-result');
  await local.getByRole('button', { name: 'Выйти из-за стола' }).tap();
  await local.getByTestId('game-import').waitFor();

  // A table-created sheet has no personal transfer ID. Its saved build
  // must still survive a handoff, including equipment and rewards.
  await send({ type: 'startSession' });
  const secondPhone = await phone();
  await secondPhone.goto(origin + '/sheet/?code=' + view!.invite!.slice(-4));
  await secondPhone.getByTestId('game-return').tap();
  await secondPhone.getByTestId('sheet-nickname').fill('Играю здесь');
  await secondPhone.getByTestId('return-confirm').tap();
  await secondPhone.getByTestId('return-verification').waitFor();
  await until(() => view.lobby?.requests.length);
  const ticket = view!.lobby!.requests[0]!;
  assert.equal(ticket.candidates?.[0]?.id, id);
  await send({ type: 'decide', request: ticket.request, accept: true, hero: id });
  await secondPhone.getByTestId('sheet-connected').waitFor();
  const recovered = await secondPhone.evaluate<typeof created.character>(selected);
  assert.equal(recovered.id, created.character.id);
  assert.equal(recovered.money.gp, 35);
  assert.equal(recovered.xp, 150);
  assert.deepEqual(recovered.inventory, created.character.inventory);
  // Losing the seat is visible immediately, even without opening the
  // connection dialog. The old phone only knows its own previous nickname.
  const replacement = await phone();
  await replacement.goto(origin + '/sheet/?code=' + view!.invite!.slice(-4));
  await replacement.getByTestId('game-return').tap();
  await replacement.getByTestId('sheet-nickname').fill('Играю здесь');
  await replacement.getByTestId('return-confirm').tap();
  await replacement.getByTestId('return-verification').waitFor();
  await until(() => view.lobby?.requests.length);
  await send({ type: 'decide', request: view!.lobby!.requests[0]!.request, accept: true, hero: id });
  await replacement.getByTestId('sheet-connected').waitFor();
  const ended = secondPhone.getByTestId('sheet-access-ended');
  await ended.waitFor();
  assert.match(await ended.innerText(), /управление героем отключено/);
  assert.doesNotMatch(await ended.innerText(), /заявк|Войдите|Играю здесь/);
  assert.equal(await secondPhone.getByTestId('table-map').count(), 0);
  await capture(secondPhone, '03b-seat-ended');
  await secondPhone.getByTestId('sheet-open-session').tap();
  assert.equal(await secondPhone.getByTestId('sheet-nickname').inputValue(), 'Играю здесь');
  await secondPhone.getByTestId('sheet-close-session').tap();
  await ended.getByRole('button', { name: 'Понятно' }).tap();
  await ended.waitFor({ state: 'hidden' });
  assert.equal(view!.lobby!.requests.length, 0);
  await send({ type: 'revoke', id });
  await replacement.getByTestId('sheet-connected').waitFor({ state: 'hidden' });
  await replacement.getByTestId('sheet-access-ended').waitFor();
  await replacement.close();
  const guest = await phone();
  await guest.goto(origin + '/sheet/?code=' + view!.invite!.slice(-4));
  await guest.getByTestId('game-borrow').tap();
  await guest.getByTestId('sheet-nickname').fill('Другой игрок');
  await guest.getByTestId('return-confirm').tap();
  await guest.getByTestId('return-verification').waitFor();
  await until(() => view.lobby?.requests.length);
  const loan = view!.lobby!.requests[0]!;
  assert(loan.borrow && loan.candidates?.[0]?.id === id);
  await send({ type: 'decide', request: loan.request, accept: true, hero: id });
  await guest.getByTestId('sheet-connected').waitFor();
  assert.equal(await guest.evaluate(selected + '.id'), created.character.id);
  assert.equal(view!.lobby?.nicknames?.[id], 'Другой игрок');
  await send({ type: 'finishSession' });
  await guest.getByTestId('game-result').waitFor();
  await guest.close();
  await secondPhone.close();

  // Reuse the validated, synthetic character returned by the table. Only the
  // transfer ID and timestamp vary between these two personal exports.
  const file = (n: number) => {
    const transferId = 'guest-transfer-' + n;
    const { version, characterId, ...fields } = created.profile;
    return {
      name: 'hero.dnd.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        kind: 'dnd-game', version, character: created.character, transferId, exportedAt: created.exportedAt + n,
        profile: { version, characterId, transferId, ...fields },
      })),
    };
  };
  // Keep the same device and origin. A previous player's credential must
  // neither auto-authorise the new file nor create a duplicate hero.
  const player = local;
  for (const n of [1, 2]) {
    await send({ type: 'startSession' });
    const code = view!.invite!.slice(-4);
    await player.goto(origin + '/sheet/?code=' + code);
    if (n === 1) {
      const bad = { ...file(n), buffer: Buffer.from('{"version":1}') };
      await player.getByTestId('game-file').setInputFiles(bad);
      await player.locator('.game-offer [role=alert]').waitFor();
      await player.getByTestId('game-file').setInputFiles(file(n));
      await player.getByTestId('game-preview').waitFor();
      await player.getByRole('button', { name: 'Закрыть', exact: true }).tap();
      assert.equal(view!.lobby!.requests.length, 0);
      assert.equal(await player.locator('button.card').count(), 1);
    }
    await player.getByTestId('game-file').setInputFiles(file(n));
    await player.getByTestId('game-preview').waitFor();
    assert.equal(await player.getByTestId('sheet-code').inputValue(), code);
    await capture(player, '04-preview');
    await player.getByTestId('sheet-join').tap();
    if (n === 1) {
      await player.getByTestId('lobby-withdraw').tap();
      await player.getByTestId('sheet-join').tap();
    }
    await accept(player);
    assert.deepEqual(view!.lobby!.sheetHeroes, [id]);
    if (n === 2) await send({ type: 'curtain', closed: true });
    await send({ type: 'finishSession' });
    const result = await download(player);
    assert.equal(result.kind, 'dnd-result');
    assert.equal(result.transferId, 'guest-transfer-' + n);
    assert.equal(result.characterId, created.character.id);
    assert.equal(result.xp, 150);
    assert.equal(result.money.gp, 35);
    await capture(player, '05-result');
    await player.getByRole('button', { name: 'Выйти из-за стола' }).tap();
    await player.getByTestId('game-import').waitFor();
    assert.equal(await player.locator('button.card').count(), 1);
  }
  assert.deepEqual(errors, []);
  console.log('Создание героя на месте, ручной вход, вещи, золото, опыт, повторный вход и итоги двух следующих сессий проверены.');
} finally {
  gm.close();
  await browser.close();
  await app.close();
}
