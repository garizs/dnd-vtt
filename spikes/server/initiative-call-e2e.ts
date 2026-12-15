/** Run after building the table and /sheet/. Four separate Chromium sessions, in-memory campaign. */
import { strict as assert } from 'node:assert';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices, type Page } from 'playwright';
import type { Command, Response, View } from '../src/table/protocol.ts';
import { checkSpent } from './actions-e2e.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { registerTable } from './table.ts';

// Legacy save. Human wizard, DEX 14 including the racial increase (PHB 2014 pp. 29, 173, 189).
const mage = {
  v: 1, id: 'wizard', name: 'Мира', created: true, raceId: 'human',
  classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
  base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 },
  hp: { current: 17 }, notes: 'Личная тайна Миры',
};

await access(resolve(WEB_DIST, 'sheet/index.html'));
const app = Fastify();
await app.register(fastifyStatic, { root: WEB_DIST });
await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const screenshots = ensureDir(resolve(DATA, 'initiative-call-e2e'));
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
  return { sent, received, views, latest: () => views.at(-1)! };
}

async function capture(page: Page, name: string) {
  assert(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth), name);
  await page.screenshot({ path: resolve(screenshots, name + '.png'), animations: 'disabled' });
}

async function joinSheet(sheet: Page, code: string) {
  await sheet.goto(origin + '/sheet/?code=' + code);
  const picker = sheet.waitForEvent('filechooser');
  await sheet.getByRole('button', { name: /Загрузить героя/ }).tap();
  await (await picker).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(mage)) });
  await sheet.getByRole('dialog').getByRole('button', { name: 'Добавить копию' }).tap();
  await sheet.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await sheet.getByRole('button', { name: 'Открыть стол' }).tap();
  await sheet.locator('.session-profile').getByText('Инициатива +2', { exact: true }).waitFor();
  await sheet.getByTestId('sheet-join').tap();
  await sheet.getByTestId('sheet-connected').waitFor();
}

try {
  const mobile = { ...devices['Pixel 7'], viewport: { width: 360, height: 800 }, deviceScaleFactor: 1 };
  const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const sheet = await browser.newPage(mobile);
  const phone = await browser.newPage(mobile);
  const master = observe(gm);
  const display = observe(tv);
  const owner = observe(sheet);
  const guest = observe(phone);
  await gm.goto(origin + '/gm#' + key);
  // Attach the display observer before navigation, including the first frame.
  const link = await gm.getByTestId('broadcast-open').getAttribute('href');
  assert(link?.startsWith('/display#'));
  await tv.goto(origin + link);
  const code = await tv.locator('.invitation strong').innerText();
  await joinSheet(sheet, code);
  const profile = owner.sent.find(c => c.type === 'join')?.profile;
  assert(profile && profile.initiative === 2);
  await sheet.locator('.bottomnav').getByText('Лист').tap();
  await phone.goto(origin + '/play');
  await phone.getByLabel('Код комнаты').fill(code);
  await phone.getByLabel('Имя').fill('Ивар');
  await phone.getByLabel('Скорость').fill('30');
  await phone.getByTitle('Сиреневый').tap();
  await phone.getByText('Войти в игру').tap();
  await phone.locator('.phone').waitFor();
  await gm.getByText('Закрыть вход и убрать QR с ТВ').click();
  await tv.locator('.invitation').waitFor({ state: 'detached' });
  const mira = owner.latest().self;
  const ivar = guest.latest().self;
  const roster = master.latest().tokens;
  const wolf = roster.find(t => t.name === 'Волк')?.id;
  const guard = roster.find(t => t.name === 'Дозорный')?.id;
  const leader = roster.find(t => t.name === 'Вожак');
  assert(mira && ivar && guard && wolf && leader?.hidden);
  const row = (id: string) => gm.locator(`[data-testid=collect-row][data-token-id="${id}"]`);

  await gm.getByTestId('collect-open').click();
  await row(mira).waitFor();
  assert.equal(await gm.getByTestId('collect-row').count(), 4);
  const invitation = sheet.getByTestId('sheet-score-enter');
  await invitation.waitFor();
  await sheet.locator('.bottomnav [aria-current=page]').filter({ hasText: 'Лист' }).waitFor();
  await invitation.tap();
  await sheet.locator('.bottomnav [aria-current=page]').filter({ hasText: 'Бой' }).waitFor();
  await sheet.getByTestId('player-score-fixed').filter({ hasText: '+2' }).waitFor();
  assert.equal(await sheet.getByTestId('player-score-bonus').count(), 0);
  // The existing initiative tiles must route to this card, including after submission.
  const scoreFocus = sheet.locator('[data-testid=player-score]:focus');
  await sheet.locator('.grid4').getByText('Инициатива', { exact: true }).tap();
  await scoreFocus.waitFor();
  await sheet.getByTestId('player-score-mode').selectOption('advantage');
  await capture(sheet, 'sheet-advantage-360');
  await sheet.getByTestId('player-score-roll').tap();
  await sheet.getByTestId('player-score-result').waitFor();
  await row(mira).getByTestId('collect-result').waitFor();
  const result = master.latest().initiativeCall?.entries[mira];
  assert(result?.kind === 'digital' && result.mode === 'advantage' && result.faces);
  // PHB 2014 p. 173. The server rolls both d20s and keeps the higher face.
  assert.equal(result.bonus, profile.initiative);
  assert.equal(result.faces.length, 2);
  assert(result.faces.every(face => Number.isInteger(face) && face >= 1 && face <= 20));
  assert.equal(result.total, Math.max(...result.faces) + profile.initiative);
  assert.equal(await sheet.getByTestId('player-score-value').innerText(), String(result.total));
  assert.equal(await row(mira).getByTestId('collect-result').innerText(), String(result.total));
  assert.deepEqual(owner.latest().initiativeCall?.entries[mira], result);
  assert.deepEqual(owner.sent.find(c => c.type === 'initiativeRoll')?.roll, { kind: 'digital', mode: 'advantage' });
  await sheet.locator('.bottomnav').getByText('Лист').tap();
  await sheet.locator('.stat').filter({ hasText: 'Инициатива' }).tap();
  await scoreFocus.waitFor();
  assert.equal(await sheet.getByTestId('player-score-value').innerText(), String(result.total));
  assert.equal(await sheet.getByTestId('sheet-roll').count(), 0);

  // Avoid ties with any possible roll by Mira. The physical total already includes modifiers.
  await phone.getByTestId('player-score-physical').tap();
  await phone.getByTestId('player-score-total').fill('24');
  await capture(phone, 'physical-360');
  await phone.getByTestId('player-score-send').tap();
  assert.equal(await phone.getByTestId('player-score-value').innerText(), '24');
  await row(ivar).getByTestId('collect-result').filter({ hasText: '24' }).waitFor();
  const physical = master.latest().initiativeCall?.entries[ivar];
  assert(physical?.kind === 'physical' && physical.total === 24);
  assert.deepEqual(guest.latest().initiativeCall?.entries[ivar], physical);
  await row(guard).getByTestId('collect-edit').click();
  await gm.getByTestId('collect-physical').click();
  await gm.getByTestId('collect-total').fill('1');
  await gm.getByTestId('collect-send').click();
  await row(guard).getByTestId('collect-result').waitFor();
  const call = master.latest().initiativeCall;
  assert(call && call.entries[guard]?.total === 1 && !call.entries[wolf]);
  await capture(gm, 'gm-collection');

  // A reconnect must serve the same private result, even after other rolls arrived.
  await sheet.reload();
  await sheet.getByRole('button', { name: 'Открыть стол' }).tap();
  assert.equal(await sheet.getByTestId('player-score-value').innerText(), String(result.total));
  assert.equal(owner.latest().self, mira);
  assert.equal(owner.latest().initiativeCall?.id, call.id);
  assert.deepEqual(owner.latest().initiativeCall?.entries, { [mira]: result });
  assert.equal(await sheet.getByTestId('player-score-roll').count(), 0);
  await capture(sheet, 'sheet-resume-360');
  await gm.getByTestId('collect-start').click();
  await gm.getByTestId('collect-confirm').waitFor();
  await gm.locator('.collect-missing').getByText(/Волк/).waitFor();
  for (const client of [master, owner, guest, display]) {
    assert(client.views.length > 0 && client.views.every(v => !v.initiative && !v.turn));
  }
  await gm.getByTestId('collect-confirm').click();

  const map = sheet.getByTestId('table-map');
  const expectedScores = { [ivar]: 24, [mira]: result.total, [guard]: 1 };
  const current = (page: Page, name: string) => page.locator('[data-initiative-role=current]').getByText(name, { exact: true }).waitFor();
  async function checkTurn(id: string, order: string[], round: number) {
    const name = roster.find(t => t.id === id)!.name;
    await Promise.all([current(gm, name), current(tv, name),
      id === mira ? map.getByText('Ваш ход').waitFor() : current(sheet, name),
      id === ivar ? phone.getByText('Ваш ход').waitFor() : current(phone, name)]);
    for (const client of [master, owner, guest, display]) {
      const view = client.latest();
      assert.equal(view.initiativeCall, undefined);
      assert.equal(view.turn, id);
      assert.equal(view.initiative?.round, round);
      assert.deepEqual(view.initiative?.order, order);
    }
    assert.deepEqual(master.latest().initiative?.scores, expectedScores);
  }
  await checkTurn(ivar, [ivar, mira, guard, wolf], 1);
  for (const player of [sheet, phone]) assert.equal(await player.getByTestId('player-score').count(), 0);
  await gm.getByTestId('delay-open').click();
  const after = gm.locator(`[data-testid=delay-after][data-token-id="${mira}"]`);
  await after.waitFor();
  await capture(gm, 'gm-delay');
  await after.click();
  const delayed = [mira, ivar, guard, wolf];
  await checkTurn(mira, delayed, 1);
  await capture(tv, 'tv-delay');
  // A reaction spent while waiting stays spent when the deferred turn resumes.
  await phone.getByTestId('action-reaction').tap();
  await checkSpent(phone, 'reaction', true);
  await map.getByRole('button', { name: 'Завершить ход' }).tap();
  await checkTurn(ivar, delayed, 1);
  assert(await gm.getByTestId('delay-open').isDisabled());
  await checkSpent(phone, 'reaction', true);
  await checkSpent(phone, 'action', false);
  await phone.getByTestId('action-action').tap();
  await checkSpent(phone, 'action', true);
  await phone.getByRole('button', { name: 'Завершить ход' }).tap();
  await checkTurn(guard, delayed, 1);
  for (const id of [wolf, mira]) {
    await gm.getByRole('button', { name: 'Следующий ход' }).click();
    await checkTurn(id, delayed, id === wolf ? 1 : 2);
  }
  await map.getByRole('button', { name: 'Завершить ход' }).tap();
  await checkTurn(ivar, delayed, 2);
  await checkSpent(phone, 'action', false);
  await checkSpent(phone, 'reaction', false);
  assert(await gm.getByTestId('delay-open').isEnabled());

  for (const client of [owner, guest]) {
    assert.equal(client.sent.filter(c => c.type === 'join').length, 1);
    assert.equal(client.sent.filter(c => c.type === 'initiativeRoll').length, 1);
    assert(!client.sent.some(c => c.type === 'roll'));
  }
  // Inspect every message, including transient views before the first turn and on reconnect.
  for (const client of [owner, guest, display]) {
    const wire = JSON.stringify(client.received);
    assert(!wire.includes(leader.id) && !wire.includes(leader.name));
    if (client !== owner) assert(!wire.includes(profile.characterId));
    if (client === display) assert(!wire.includes(call.id));
    for (const [id, entry] of Object.entries(call.entries)) {
      if (id !== client.latest().self) assert(!wire.includes(entry.id), 'Private initiative result leaked');
    }
    for (const view of client.views) {
      assert(!view.initiative?.scores && view.initiative?.canDelay === undefined && !view.rolls?.length);
      const pending = view.initiativeCall;
      if (!pending) continue;
      assert(client !== display && view.self && !view.initiative);
      assert.equal(pending.revision, 0, 'Private rolls must not increment a public counter');
      assert.deepEqual(pending.bonuses, client === owner ? { [mira]: profile.initiative } : {});
      assert.deepEqual(pending.entries, pending.entries[view.self] ? { [view.self]: call.entries[view.self] } : {});
    }
  }
  for (const client of [master, owner, guest, display]) {
    assert(!JSON.stringify(client.sent).includes(mage.notes));
    assert.deepEqual(client.received.filter(f => f.type === 'reject'), []);
  }
  assert.deepEqual(errors, []);
  console.log('Сбор инициативы, возврат в лист, задержка и второй раунд проверены. Снимки экранов в', screenshots);
} finally {
  await browser.close();
  await app.close();
}
