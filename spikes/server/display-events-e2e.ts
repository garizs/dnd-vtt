/** node spikes/server/display-events-e2e.ts [--with-qr] after lab:build. Synthetic GM, two TVs and a player. */
import { strict as assert } from 'node:assert';
import { on } from 'node:events';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, type Locator, type Page } from 'playwright';
import type { WebSocket } from 'ws';
import { registerTable } from '@vtt/server/table.ts';
import { colors, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { args, DATA, ensureDir, WEB_DIST } from './paths.ts';

const out = ensureDir(resolve(String(args().out ?? resolve(DATA, 'display-events-e2e'))));
const app = Fastify();
await app.register(fastifyStatic, { root: resolve(String(args()['web-dist'] ?? WEB_DIST)) });
await app.register(websocket);
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const errors: Error[] = [];

async function command(socket: WebSocket, cmd: Command) {
  const replies = on(socket, 'message', { signal: AbortSignal.timeout(4000) });
  socket.send(JSON.stringify(cmd));
  for await (const [raw] of replies) {
    const reply: Response = JSON.parse(String(raw));
    if (reply.type === 'reject') assert.fail(cmd.type + ' · ' + reply.reason);
    if (reply.type === 'ack') return reply;
  }
  assert.fail('Missing acknowledgement for ' + cmd.type);
}

function watch(page: Page) {
  const frames: View[] = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error));
  page.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
    const msg: Response = JSON.parse(String(payload));
    if (msg.type === 'view') frames.push(msg.view);
    if (msg.type === 'reject') errors.push(Error(msg.reason));
  }));
  return { frames, latest: () => frames.at(-1)! };
}

const animation = (loc: Locator) => loc.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).animationName);
async function layout(tv: Page, label: string) {
  await tv.screenshot({ animations: 'disabled', path: resolve(out, label + '.png') });
  const bounds = await tv.locator('.camera-stage').boundingBox();
  assert(bounds);
  const list = await tv.locator('.tv-impact, .dice-display').all();
  const blocked = await Promise.all((await tv.locator('.piece, .piece .tag').all()).map(p => p.boundingBox()));
  for (const item of list) {
    const rect = await item.boundingBox();
    assert(rect && rect.x >= bounds.x && rect.y >= bounds.y &&
      rect.x + rect.width <= bounds.x + bounds.width && rect.y + rect.height <= bounds.y + bounds.height,
      JSON.stringify({ label, rect, bounds }));
    assert(!blocked.some(b => b && b.x < rect.x + rect.width && b.x + b.width > rect.x &&
      b.y < rect.y + rect.height && b.y + b.height > rect.y), 'Effect covers a figure or another result · ' + label);
    blocked.push(rect);
  }
}

const withQR = process.argv.includes('--with-qr');
const setup = await app.injectWS('/api/table');
const actor = await app.injectWS('/api/table');
try {
  const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const quiet = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
  const master = watch(gm), screen = watch(tv), reduced = watch(quiet);
  await gm.goto(origin + '/gm#' + key);
  const link = await gm.getByTestId('broadcast-open').getAttribute('href');
  assert(link?.startsWith('/display#'));
  await command(setup, { type: 'login', key });
  const seated = await command(actor, { type: 'join', code: master.latest().invite!.slice(-4),
    color: colors[0], name: 'Лада', speed: 30 });
  const player = seated.id!;
  const mob = (name: string) => master.latest().tokens.find(t => t.name === name)!;
  const wolf = mob('Волк').id, guard = mob('Дозорный').id, hidden = mob('Вожак').id;
  const hp = (name: string) => gm.locator('.list .row').filter({ hasText: name }).getByTestId('health-button');
  for (const id of [wolf, guard, hidden]) await command(setup, { type: 'health', id, revision: 0,
    change: { kind: 'set', max: 37, current: 31, temp: 3 } });
  await command(setup, { type: 'turn', id: player });
  await command(actor, { type: 'roll', visibility: 'public', roll: { kind: 'physical', total: 9791 } });
  for (const page of [tv, quiet]) {
    await page.goto(origin + link);
    await page.locator('[data-initiative-role=current]').getByText('Лада').waitFor();
    assert.equal(await page.getByTestId('dice-display').count(), 0);
  }
  await tv.locator('.invitation img[alt*="QR"]').waitFor();
  if (!withQR) {
    await command(setup, { type: 'invite', open: false });
    for (const page of [tv, quiet]) await page.locator('.invitation').waitFor({ state: 'hidden' });
  }
  const before = screen.frames.length;
  await command(setup, { type: 'health', id: hidden, revision: 1, change: { kind: 'damage', amount: 13 }, showDamage: true });
  await command(actor, { type: 'roll', visibility: 'gm', roll: { kind: 'physical', total: 7321 } });
  const optIn = gm.getByTestId('health-broadcast');
  await hp('Вожак').click();
  assert.equal(await optIn.count(), 0);
  await gm.keyboard.press('Escape');
  const damage = async (amount: number, share: boolean) => {
    await hp('Волк').click();
    assert(!await optIn.isChecked());
    await gm.getByTestId('health-amount').fill(String(amount));
    if (share) await optIn.check();
    await gm.getByTestId('health-apply').click();
    await gm.getByTestId('health-dialog').waitFor({ state: 'hidden' });
  };
  await damage(1, false);
  await hp('Волк').filter({ hasText: '31/37+2' }).waitFor();
  assert.equal(screen.frames.length, before);
  await command(actor, { type: 'roll', visibility: 'public', targetId: wolf,
    roll: { kind: 'digital', formula: '1d20+2d6+4', mode: 'advantage' } });
  for (const page of [tv, quiet]) {
    const banner = page.getByTestId('dice-display');
    await banner.getByText('Лада → Волк').waitFor();
    const roll = screen.latest().rolls![0]!;
    assert(roll.kind === 'digital');
    const faces = banner.locator('.tv-face');
    const numbers = await banner.locator('.tv-face, .tv-modifier, .dice-value').evaluateAll(nodes =>
      nodes.map(el => parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).fontSize)));
    assert.equal(numbers.length, 6);
    assert(Math.min(...numbers) >= (page === quiet ? 22 : 32));
    assert.deepEqual(await faces.allTextContents(), roll.groups.slice(0, 2).flatMap(g => g.values.map(String)));
    assert.equal(await faces.locator('s').innerText(), String(roll.groups[0]!.values[roll.groups[0]!.dropped!]));
    assert.equal(await banner.locator('.dice-value').innerText(), String(roll.total));
    assert.equal(await animation(faces.first()), page === quiet ? 'none' : 'dice-land');
    assert.equal(await page.locator('.tv-pin[data-focus=target]').getAttribute('data-piece'), wolf);
  }
  await damage(9, true);
  for (const page of [tv, quiet]) {
    const hit = page.getByTestId('tv-impact');
    await hit.getByTestId('tv-loss').waitFor();
    assert.equal(await hit.getByTestId('tv-loss').innerText(), '−7');
    assert.equal(await hit.getByTestId('tv-absorbed').innerText(), '−2');
    assert.equal(await animation(hit), page === quiet ? 'none' : 'impact-show');
    await layout(page, (withQR ? 'invite-' : '') + (page === tv ? 'public-1920' : 'reduced-1366'));
  }
  await quiet.reload();
  await quiet.locator('.board').waitFor();
  assert(!reduced.latest().impacts && !reduced.latest().rolls);
  await gm.getByTestId('health-undo').click();
  await tv.getByTestId('tv-impact').getByText('Отменено').waitFor();
  await hp('Волк').filter({ hasText: '31/37+2' }).waitFor();
  assert.equal(await quiet.getByTestId('tv-impact').count(), 0);
  await command(actor, { type: 'roll', visibility: 'public', roll: { kind: 'physical', total: 16 } });
  await tv.getByTestId('dice-display').getByText('Физический бросок').waitFor();
  assert.equal(await tv.getByTestId('tv-faces').count(), 0);
  await command(setup, { type: 'move', id: guard, turn: player, relocate: true,
    from: { x: 10, y: 4 }, at: { x: 11, y: 5 } });
  await tv.getByTitle('Дозорный · L6').waitFor();
  for (const name of ['Волк', 'Дозорный']) {
    const t = mob(name);
    await command(setup, { type: 'health', id: t.id, revision: t.healthRevision!,
      change: { kind: 'damage', amount: name === 'Волк' ? 5 : 14 }, showDamage: true });
  }
  await tv.getByTestId('tv-impact').nth(1).waitFor();
  await layout(tv, (withQR ? 'invite-' : '') + 'pair-1920');
  const pair = await Promise.all((await tv.getByTestId('tv-impact').all()).map(mark => mark.boundingBox()));
  assert(pair[0] && pair[1] && Math.abs(pair[0].y - pair[1].y) < 1, 'Stacked numbers in a free row');
  await command(setup, { type: 'camera', context: master.latest().locationId, revision: 0,
    camera: { x: .75, y: .6, zoom: 2.25 } });
  await tv.locator('.camera-stage[style*="2.25"]').waitFor();
  await layout(tv, (withQR ? 'invite-' : '') + 'zoom-1920');
  for (const id of [wolf, guard]) {
    const piece = await tv.locator('.piece[data-id="' + id + '"]').boundingBox();
    const pin = await tv.locator('.tv-pin[data-piece="' + id + '"]').boundingBox();
    assert(piece && pin && Math.abs(piece.x - pin.x) < 1 && Math.abs(piece.y - pin.y) < 1);
  }
  await command(setup, { type: 'hide', id: guard, hidden: true });
  await tv.locator('.tv-pin[data-piece="' + guard + '"]').waitFor({ state: 'detached' });
  await command(setup, { type: 'hide', id: guard, hidden: false });
  await tv.locator('.piece[data-id="' + guard + '"]').waitFor();
  assert.equal(await tv.locator('.tv-pin[data-piece="' + guard + '"]').count(), 0);
  await tv.getByTestId('tv-impact').waitFor({ state: 'detached' });
  for (const { frames } of [screen, reduced]) {
    assert(!JSON.stringify(frames).includes(hidden));
    assert(!/"health"|"healthRevision"|"total":(?:7321|9791)/.test(JSON.stringify(frames)));
  }
  assert.deepEqual(errors, []);
  console.log('OK public TV rolls, GM-only damage opt-in, reduced motion, privacy, undo and reconnect ·', out);
} finally {
  actor.terminate();
  setup.terminate();
  await browser.close();
  await app.close();
}
