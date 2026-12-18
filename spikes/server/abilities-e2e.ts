/** Run after building the table and /sheet/. No saved party or device data. */
import { battlePhone } from './battle-phone.ts';
import { hud } from './hud.ts';
import { admitSheet } from './sheet-admission.ts';
import { strict as assert } from 'node:assert';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices, type Page } from 'playwright';
import type { Command, Response, View } from '@vtt/shared/table/protocol.ts';
import { WEB_DIST } from './paths.ts';
import { registerTable } from '@vtt/server/table.ts';

// PHB 2014 pp. 29, 77–79. Human monk 5, DEX 16. One ki point spent before joining.
const monk = {
  v: 1, id: 'monk', name: 'Кира', created: true, raceId: 'human',
  classes: [{ classId: 'monk', level: 5, subclassId: 'open-hand' }],
  base: { str: 10, dex: 15, con: 13, int: 8, wis: 15, cha: 10 },
  hp: { current: 27 }, used: { ki: 1 }, notes: 'Личная тайна Киры',
};

await access(resolve(WEB_DIST, 'sheet/index.html'));
const app = Fastify();
await app.register(fastifyStatic, { root: WEB_DIST });
await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const errors: Error[] = [];

function observe(page: Page) {
  const sent: Command[] = [];
  const received: Response[] = [];
  const views: View[] = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e));
  page.on('websocket', ws => {
    ws.on('framesent', ({ payload }) => sent.push(JSON.parse(payload.toString())));
    ws.on('framereceived', ({ payload }) => {
      const frame: Response = JSON.parse(payload.toString());
      received.push(frame);
      if (frame.type === 'view') views.push(frame.view);
    });
  });
  return { sent, received, views };
}

try {
  const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const phone = await browser.newPage({ ...devices['Pixel 7'], viewport: { width: 360, height: 800 }, deviceScaleFactor: 1 });
  await phone.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false }));
  const master = observe(gm);
  const owner = observe(phone);
  await gm.goto(origin + '/gm#' + key);
  const opened = gm.context().waitForEvent('page', { timeout: 8000 });
  await gm.getByTestId('broadcast-open').click();
  const tv = await opened;
  const display = observe(tv);
  const code = await tv.locator('.invitation strong').innerText();
  await phone.goto(origin + '/sheet/?code=' + code);
  const picker = phone.waitForEvent('filechooser');
  await phone.getByRole('button', { name: /Загрузить героя/ }).tap();
  await (await picker).setFiles({ name: 'monk.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(monk)) });
  await phone.getByRole('dialog').getByRole('button', { name: 'Добавить копию' }).tap();
  await phone.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await phone.getByRole('button', { name: 'Открыть стол' }).tap();
  await battlePhone(phone);
  await phone.getByTestId('sheet-join').tap();
  await admitSheet(gm, phone);
  await phone.getByTestId('sheet-connected').waitFor();
  const profile = owner.sent.find(c => c.type === 'join')?.profile;
  const seat = owner.received.find(f => f.type === 'ack' && f.key);
  const self = owner.views.at(-1)?.self;
  assert(profile && self && seat?.type === 'ack' && seat.key);
  const flurry = profile.abilities.find(a => a.key === 'flurry-of-blows');
  assert(flurry && flurry.grants === 2);
  assert.deepEqual(flurry.cost, { res: 'ki', n: 1 });
  assert.equal(profile.attacksPerAction, 2);
  assert.equal(profile.attacks.find(a => a.id === 'unarmed')?.toHit, 6);

  const map = phone.getByTestId('table-map');
  const card = phone.locator('[data-eco=bonus] .act-row[data-act=flurry-of-blows]');
  const use = card.getByRole('button', { name: 'Исп.' });
  const turn = phone.locator('.session-turn');
  const counters = phone.getByTestId('sheet-turn-acts');
  const row = gm.locator('.list .row').filter({ hasText: monk.name });
  async function giveTurn() {
    await row.locator('.person').click();
    await gm.getByText('Передать ход', { exact: true }).click();
    await map.getByText('Ваш ход').waitFor();
    await tv.locator('[data-initiative-role=current]').getByText(monk.name).waitFor();
  }
  function confirmed() {
    const view = owner.views.at(-1);
    const actions = view?.tokens.find(t => t.id === self)?.actions;
    assert(view?.sheet && actions);
    return { actions, acts: view.sheet.turnActs, ki: view.sheet.resources.find(r => r.id === 'ki')?.used };
  }
  // The sheet must wait for the same operation to be committed before offering the roll.
  async function strike(attacks: number, left?: number) {
    await hud(phone, 'attacks');
    await phone.locator('#combat-attacks .li.tap').filter({ hasText: 'Безоружный удар' }).tap();
    await phone.getByTestId('attack-manual').tap();
    await phone.getByTestId('sheet-roll').getByText('1к20+6').waitFor();
    const cmd = owner.sent.at(-1);
    assert(cmd?.type === 'act');
    assert.deepEqual(cmd.request, { kind: 'attack', attackId: 'unarmed' });
    assert.equal(owner.views.at(-1)?.sheet?.operation, cmd.operation);
    const { actions, acts, ki } = confirmed();
    assert.equal(actions.action, 'used');
    assert.equal(acts?.attacks, attacks);
    assert.equal(acts?.pool?.left ?? 0, left ?? 0);
    assert.equal(actions.bonus, left !== undefined);
    assert.equal(ki, left === undefined ? 1 : 2);
    const targeting = attacks === 1 && left === undefined;
    if (targeting) {
      await phone.getByTestId('roll-target').tap();
      await phone.getByTestId('spell-map').getByRole('button', { name: /Волк/ }).tap();
      await phone.getByTestId('roll-target').filter({ hasText: 'Волк' }).tap();
    }
    await phone.getByTestId('sheet-roll-private').tap();
    const toast = phone.locator('.roll .box');
    const result = toast.locator('.total:not(.counting)');
    await result.waitFor();
    const roll = owner.views.at(-1)?.rolls?.[0];
    assert(roll?.kind === 'digital' && roll.visibility === 'gm' && roll.authorId === self);
    if (targeting) {
      assert.equal(roll.targetId, owner.views.at(-1)?.tokens.find(t => t.name === 'Волк')?.id);
      assert.equal(master.views.at(-1)?.rolls?.[0]?.targetId, roll.targetId);
    }
    assert.equal(Number(await result.innerText()), roll.total);
    await toast.getByRole('button', { name: 'Закрыть' }).tap();
    await toast.waitFor({ state: 'hidden' });
    await hud(phone, 'turn');
    assert((await counters.innerText()).includes('Атаки ' + attacks + ' из 2'));
  }

  await gm.getByText('Закрыть вход и убрать QR с ТВ').click();
  await tv.locator('.invitation').waitFor({ state: 'detached' });
  await giveTurn();
  await hud(phone, 'abilities');
  await card.getByText(/4\/5/).waitFor();
  assert(await use.isDisabled());
  await strike(1);
  await hud(phone, 'abilities');
  assert(await use.isDisabled());
  await strike(2);
  await hud(phone, 'abilities');
  await use.tap();
  await hud(phone, 'abilities');
  await card.getByText(/3\/5/).waitFor();
  assert(await use.isDisabled());
  await hud(phone, 'turn');
  await counters.filter({ hasText: 'осталось 2' }).waitFor();
  const spent = confirmed();
  assert.equal(spent.actions.bonus, true);
  assert.equal(spent.ki, 2);
  assert.deepEqual(spent.acts?.pool, { abilityId: flurry.id, kind: 'unarmed', left: 2 });
  await strike(2, 1);

  // Reconnect in the middle of the bonus strikes. The first strike stays spent.
  await phone.reload();
  await phone.locator('.bottomnav [aria-current=page]').filter({ hasText: 'Бой' }).waitFor({ state: 'attached' });
  await map.getByText('Ваш ход').waitFor();
  await hud(phone, 'turn');
  await counters.filter({ hasText: 'осталось 1' }).waitFor();
  assert.equal(confirmed().acts?.pool?.left, 1);
  await strike(2, 0);
  assert.equal(confirmed().acts?.pool, undefined);
  assert.equal(await counters.innerText(), 'Атаки 2 из 2');
  await hud(phone, 'map');
  await map.getByRole('button', { name: 'Завершить ход' }).tap();
  await map.locator('[data-initiative-role=current]').waitFor();
  assert.equal(confirmed().actions.bonus, true);
  await hud(phone, 'turn');
  await turn.getByRole('button', { name: /Реакция/ }).tap();
  await turn.getByText(/Реакция ✓/).waitFor();
  assert.equal(confirmed().actions.reaction, true);
  await hud(phone, 'map');
  await giveTurn();
  const fresh = confirmed();
  assert.equal(fresh.actions.action, null);
  assert.equal(fresh.actions.bonus, false);
  assert.equal(fresh.actions.reaction, false);
  assert.equal(fresh.acts, undefined);
  assert.equal(fresh.ki, 2);
  await hud(phone, 'abilities');
  assert(await use.isDisabled());
  await hud(phone, 'turn');
  for (const name of ['Действие', 'Бонус', 'Реакция']) {
    assert(await turn.getByRole('button', { name, exact: true }).isEnabled());
  }
  assert.equal(owner.sent.filter(c => c.type === 'join').length, 1);
  const acts = owner.sent.filter(c => c.type === 'act');
  assert.equal(acts.length, 5);
  assert.equal(new Set(acts.map(c => c.operation)).size, 5);
  assert.deepEqual(acts[2]?.request, { kind: 'abilities', cards: [{ id: flurry.id }] });

  // Save to this device, then export from the disconnected sheet after a reload.
  await hud(phone, 'more');
  await phone.getByTestId('hud-session').tap();
  await phone.getByTestId('sheet-session').getByTestId('sheet-disconnect').tap();
  await phone.getByRole('button', { name: 'Сохранить и выйти' }).tap();
  await phone.getByTestId('sheet-connected').waitFor({ state: 'hidden' });
  await phone.reload();
  await phone.locator('.bottomnav').getByText('Бой').tap();
  await card.getByText(/3\/5/).waitFor();
  assert.equal(await phone.getByTestId('sheet-connected').count(), 0);
  await phone.getByRole('button', { name: 'Меню' }).tap();
  const download = phone.waitForEvent('download');
  await phone.getByRole('button', { name: /Сохранить героя/ }).tap();
  const file = await readFile(await (await download).path(), 'utf8');
  const saved = JSON.parse(file);
  assert.equal(saved.id, profile.characterId);
  assert.equal(saved.used.ki, 2);
  assert.equal(saved.notes, monk.notes);
  assert.equal(saved.hp.current, monk.hp.current);
  assert(!Object.hasOwn(saved, 'turn'));
  assert(!/"(key|sheet|session|token|turnActs|operation|revision|resources|profile|locationId)"\s*:/.test(file));
  for (const value of [self, seat.key, ...acts.map(c => c.operation)]) assert(!file.includes(value));

  const hidden = master.views.at(-1)?.tokens.find(t => t.name === 'Вожак')?.id;
  assert(hidden && display.views.some(v => v.turn === self));
  for (const client of [owner, display]) assert(!JSON.stringify(client.received).includes(hidden));
  for (const client of [master, owner, display]) assert(!JSON.stringify(client).includes(monk.notes));
  const publicWire = JSON.stringify(display.received);
  for (const value of [profile.characterId, seat.key, flurry.id, ...acts.map(c => c.operation)]) assert(!publicWire.includes(value));
  for (const v of display.views) {
    assert(!v.sheet && !v.rolls?.length);
    assert(v.tokens.every(t => !t.turnActs && !t.actions));
  }
  assert.deepEqual(owner.received.filter(f => f.type === 'reject'), []);
  assert.deepEqual(errors, []);
  console.log('Монах прошёл бой. Атаки, расход ци, смена хода и сохранение на телефон проверены.');
} finally {
  await browser.close();
  await app.close();
}
