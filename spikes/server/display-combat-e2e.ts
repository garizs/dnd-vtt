/** node spikes/server/display-combat-e2e.ts — isolated Vite client, real
 * in-memory table, three TV connections. No dependency on a prior build. */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { registerTable } from '@vtt/server/table.ts';
import { monsterDetails } from '@vtt/server/srd/catalog.ts';
import { args, DATA, ensureDir } from './paths.ts';
import { profile } from './display-fixture.ts';

const out = ensureDir(resolve(String(args().out ?? resolve(DATA, 'display-combat-e2e'))));
const app = Fastify();
const dist = args()['web-dist'];
if (typeof dist === 'string') await app.register(fastifyStatic, { root: resolve(dist) });
await app.register(websocket);
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const web = dist ? undefined : await createServer({
  root: resolve(import.meta.dirname, '../../packages/web'), configFile: false, logLevel: 'error', appType: 'mpa',
  cacheDir: resolve(out, 'vite'),
  server: { host: '127.0.0.1', port: 0, hmr: false, proxy: { '/api': { target: origin, ws: true } } },
  plugins: [{
    name: 'tv-test',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === '/display') req.url = '/table.html';
        if (req.url === '/sheet/index.html') {
          res.statusCode = 404;
          res.end();
          return;
        }
        next();
      });
    },
  }],
});
await web?.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const errors: Error[] = [];
const sockets = new Set<Awaited<ReturnType<typeof app.injectWS>>>();
async function seat() {
  const socket = await app.injectWS('/api/table');
  sockets.add(socket);
  const messages: Response[] = [];
  let view: View;
  socket.on('message', data => {
    const message: Response = JSON.parse(String(data));
    messages.push(message);
    if (message.type === 'view') view = message.view;
  });
  return {
    messages,
    get view() { return view; },
    async send(cmd: Command) {
      const index = messages.length;
      socket.send(JSON.stringify(cmd));
      await new Promise(resolve => setImmediate(resolve));
      const reply = messages[index];
      assert(reply?.type === 'ack', cmd.type + ' · ' + JSON.stringify(reply));
      return reply;
    },
  };
}

async function screen(width: number, height: number, displayKey: string) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: width === 1366 ? 'reduce' : 'no-preference' });
  page.setDefaultTimeout(14000);
  page.on('pageerror', error => errors.push(error));
  const traffic: Response[] = [];
  page.on('websocket', socket => {
    if (!socket.url().endsWith('/api/table')) return;
    socket.on('framereceived', ({ payload }) => {
      const message: Response = JSON.parse(payload.toString());
      if (message.type === 'reject') errors.push(Error(message.reason));
      traffic.push(message);
    });
  });
  await page.goto((web?.resolvedUrls!.local[0] ?? origin + '/') + 'display#' + displayKey);
  await page.locator('[data-initiative-role=current]').getByText('Мира').waitFor();
  return { page, traffic, results: () => traffic.flatMap(m => m.type === 'view' && m.view.outcome ? [m.view.outcome] : []) };
}

const checks: { file: string; elements: number; minTextPx: number }[] = [];
async function capture(page: Page, title: string) {
  const file = title + '-' + page.viewportSize()!.width;
  await page.screenshot({ animations: 'disabled', path: resolve(out, file + '.png') });
  const clipped = await page.locator('.piece .tag:visible, .tv-impact-name').evaluateAll(nodes =>
    nodes.filter(n => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1).map(n => [n.textContent, n.clientWidth, n.scrollWidth, n.clientHeight, n.scrollHeight]));
  assert.deepEqual(clipped, [], file + ' · имя не помещается');
  const stage = await page.locator('.camera-stage').boundingBox();
  assert(stage);
  const obstacles = await Promise.all((await page.locator('.piece, .piece .tag, .initiative-display, .display-lobby').all())
    .map(node => node.boundingBox()));
  for (const item of await page.locator('.tv-impact, .dice-display').all()) {
    const box = await item.boundingBox();
    assert(box && box.x >= stage.x && box.y >= stage.y && box.x + box.width <= stage.x + stage.width
      && box.y + box.height <= stage.y + stage.height, file + ' · outside camera');
    const conflict = obstacles.find(b => b && b.x < box.x + box.width && b.x + b.width > box.x &&
      b.y < box.y + box.height && b.y + b.height > box.y);
    assert(!conflict, file + ' · overlap ' + JSON.stringify({ box, conflict }));
    obstacles.push(box);
  }
  assert.deepEqual(await page.locator('.tv-combat-heading > *, .tv-throw > *, .tv-verdict').evaluateAll(nodes =>
    nodes.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent)), [], file + ' · truncated');
  const text = page.locator('.tv-impact-name, .tv-impact strong, .tv-face b, .tv-face s, .tv-verdict, .dice-value');
  const minTextPx = await text.evaluateAll(nodes => Math.min(...nodes.map(n =>
    parseFloat(n.ownerDocument.defaultView!.getComputedStyle(n).fontSize))));
  assert(minTextPx >= (page.viewportSize()!.width === 1366 ? 22 : 32));
  checks.push({ file, minTextPx, elements: await text.count() });
}

try {
  const gm = await seat();
  await gm.send({ type: 'login', key });
  const code = gm.view.invite!.slice(-4);
  async function join(hero: HeroProfile, color: typeof colors[number]) {
    const client = await seat();
    const emblem = hero.name === 'Мира' ? 'bard' : hero.name === 'Лада' ? 'cleric' : hero.name === 'Ивар' ? 'monk' : 'fighter';
    await client.send({ type: 'join', color, emblem, name: hero.name, speed: hero.speed, profile: hero, code });
    return client;
  }
  const mageProfile = profile('Мира', 2, 0);
  const mage = await join(mageProfile, colors[0]);
  const first = await join(profile('Лада', 14, 0), colors[1]);
  const second = await join(profile('Ивар', -6, 2), colors[2]);
  const id = mage.view.self!, a = first.view.self!, b = second.view.self!;
  const hidden = gm.view.tokens.find(t => t.name === 'Вожак')!.id;
  async function place(id: string, x: number, y: number) {
    const from = gm.view.tokens.find(t => t.id === id)!;
    if (from.x !== x || from.y !== y) await gm.send({ type: 'move', id, turn: null,
      relocate: true, from: { x: from.x, y: from.y }, at: { x, y } });
  }
  await place(id, 2, 4);
  await place(a, 7, 4);
  await place(b, 8, 4);
  await place(hidden, 8, 3);
  await place(gm.view.tokens.find(t => t.name === 'Дозорный')!.id, 11, 4);
  await gm.send({ type: 'invite', open: false });
  await gm.send({ type: 'turn', id });
  const pages = await Promise.all([screen(1366, 768, gm.view.displayKey!), screen(1920, 1080, gm.view.displayKey!),
    screen(3840, 2160, gm.view.displayKey!)]);
  const all = (fn: (tv: typeof pages[number]) => Promise<void>) => Promise.all(pages.map(fn));
  function base() {
    const { sheet, initiative, locationId, tokens } = mage.view;
    const token = tokens.find(t => t.id === id)!;
    return { id, operation: randomUUID(), context: locationId, revision: sheet!.revision,
      initiativeRevision: initiative?.revision ?? null, slotRevision: token.slots!.revision,
      actionRevision: token.actions?.revision ?? 0 };
  }
  function fireball(secret = false) {
    return mage.send({ ...base(), type: 'cast', label: secret ? 'Личный бросок' : 'Огненный шар', targets: [],
      area: { kind: 'sphere', size: 20, origin: { x: 7, y: 4 }, width: 5, angle: 0 },
      request: { spellId: 'fireball', classId: 'bard', resourceId: null, source: 'spellcasting:3', ritual: false },
      resolve: { mode: 'normal', private: secret } });
  }
  async function undo() { await gm.send({ type: 'undo', id: gm.view.undo!.id, context: gm.view.locationId }); }
  await mage.send({ type: 'roll', visibility: 'gm', roll: { kind: 'physical', total: 7821 } });
  await fireball(true);
  assert(gm.view.outcome?.private);
  const denied = gm.view.outcome.id;
  await undo();
  await fireball();
  assert(gm.view.outcome?.results.some(t => t.id === hidden), 'Hidden target missed by test area');
  await all(async ({ page, results }) => {
    const save = page.locator('.dice-display[data-stage=save]');
    await save.getByText('Успех').waitFor();
    assert.equal(results().length, 1);
    const event = results()[0]!;
    assert.deepEqual(event.results.map(t => t.id), [a, b]);
    assert.equal(await save.locator('.dice-value').innerText(), String(event.results[0]!.save!.total));
    const firstDie = save.locator('.tv-face').first();
    const animation = await firstDie.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).animationName);
    assert.equal(animation, page.viewportSize()!.width === 1366 ? 'none' : 'dice-land');
    if (page.viewportSize()!.width === 1920) await capture(page, 'save');
    await save.getByText('Провал').waitFor();
    assert.equal(await save.locator('.dice-value').innerText(), String(event.results[1]!.save!.total));
    const damage = page.locator('.dice-display[data-stage=damage]');
    await damage.waitFor();
    assert.equal(await damage.locator('.dice-value').innerText(), String(event.shared!.total));
    assert.equal(await damage.locator('.tv-face').count(), 8);
    assert.equal(await page.locator('.tv-pin[data-focus=actor]').getAttribute('data-piece'), id);
    assert.equal(await page.getByTestId('tv-absorbed').innerText(), '−2');
    for (const result of event.results) {
      const loss = await page.locator('[data-piece="' + result.id + '"]').getByTestId('tv-loss').innerText();
      assert.equal(loss, result.applied ? '−' + result.applied : '0');
    }
    await capture(page, 'area');
  });
  await undo();
  await all(async ({ page }) => {
    await page.locator('.dice-display[data-stage=undone]').waitFor();
    assert.equal(await page.getByTestId('tv-loss').count(), 0);
    assert.equal(await page.locator('.tv-face').count(), 0);
  });
  await capture(pages[1]!.page, 'undo');
  await mage.send({ ...base(), type: 'cast', label: 'Лечащее слово', targets: [b],
    request: { spellId: 'healing-word', classId: 'bard', resourceId: null, source: 'spellcasting:1', ritual: false },
    resolve: { mode: 'normal' } });
  await all(async ({ page, results }) => {
    const gain = page.getByTestId('tv-gain');
    await gain.waitFor();
    assert.equal(await gain.innerText(), '+' + results().at(-1)!.results[0]!.applied);
    assert.equal(await page.locator('.tv-verdict').innerText(), 'Лечение');
  });
  await capture(pages[1]!.page, 'heal');
  await undo();
  await mage.send({ ...base(), type: 'act', request: { kind: 'attack', attackId: 'bow' },
    aim: { target: b, mode: 'advantage' } });
  await all(async ({ page, results }) => {
    const attack = page.locator('.dice-display[data-stage=attack]');
    await attack.locator('.tv-verdict').waitFor();
    const result = results().at(-1)!.results[0]!;
    assert.equal(await attack.locator('.dice-value').innerText(), String(result.attack!.total));
    assert.equal(await attack.locator('.tv-verdict').innerText(),
      result.critical ? 'Критическое попадание' : result.hit ? 'Попадание' : 'Промах');
    assert.equal(await attack.locator('.tv-modifier').innerText(), '6');
    assert.equal(await attack.locator('.tv-face s').count(), 1);
    await capture(page, 'attack');
  });

  const reconnect = pages[0]!;
  const old = reconnect.traffic.length;
  await reconnect.page.context().setOffline(true);
  await reconnect.page.getByTestId('dice-display').waitFor({ state: 'detached' });
  const online = reconnect.page.waitForEvent('websocket', { predicate: s => s.url().endsWith('/api/table') });
  await reconnect.page.context().setOffline(false);
  await online;
  await gm.send({ type: 'invite', open: true });
  await reconnect.page.locator('.display-lobby').waitFor();
  assert.equal(await reconnect.page.locator('.dice-display, .tv-impact').count(), 0);
  assert(!reconnect.traffic.slice(old).some(m => m.type === 'view' && m.view.outcome));
  await mage.send({ type: 'roll', visibility: 'public', roll: { kind: 'physical', total: 16 } });
  await reconnect.page.getByTestId('dice-display').getByText('Физический бросок').waitFor();
  assert.equal(await reconnect.page.getByTestId('tv-faces').count(), 0);
  await gm.send({ type: 'invite', open: false });
  await gm.send({ ...monsterDetails('goblin')!.mob, type: 'add', hidden: false, name: 'Страж', at: { x: 3, y: 4 } });
  const foe = gm.view.tokens.find(t => t.name === 'Страж')!.id;
  await gm.send({ type: 'turn', id: foe });
  const creature = async (secret: boolean) => gm.send({
    type: 'creatureAttack', context: gm.view.locationId!, id: foe, target: id,
    healthRevision: gm.view.tokens.find(t => t.id === id)!.healthRevision ?? 0,
    initiativeRevision: gm.view.initiativeRevision!, revision: gm.view.tokens.find(t => t.id === foe)!.actions?.revision ?? 0,
    mode: 'normal', attack: 0, private: secret,
  });
  await creature(true);
  const secretAttack = gm.view.outcome!.id;
  await undo();
  await creature(false);
  const openAttack = gm.view.outcome!;
  await all(async ({ page, results }) => {
    const banner = page.locator('.dice-display[data-stage=attack]').filter({ hasText: 'Страж → Мира' });
    await banner.locator('.tv-verdict').waitFor();
    assert.equal(results().at(-1)!.id, openAttack.id);
    assert.equal(await banner.locator('.dice-value').innerText(), String(openAttack.results[0]!.attack!.total));
    assert.equal(await page.locator('.tv-pin[data-focus=actor]').getAttribute('data-piece'), foe);
    assert.equal(await page.locator('.tv-pin[data-focus=target]').getAttribute('data-piece'), id);
  });
  await gm.send({ type: 'curtain', closed: true });
  await all(async ({ page }) => {
    await page.locator('.camera-stage').waitFor({ state: 'detached' });
    assert.equal(await page.locator('.dice-display, .tv-impact').count(), 0);
  });
  await gm.send({ type: 'curtain', closed: false });
  await all(async ({ page }) => {
    await page.locator('.camera-stage').waitFor();
    assert.equal(await page.locator('.dice-display, .tv-impact').count(), 0);
  });
  for (const traffic of [first.messages, second.messages, ...pages.map(p => p.traffic)]) {
    const wire = JSON.stringify(traffic);
    for (const secret of [secretAttack, denied, hidden, 'Вожак', 'Личный бросок', '"total":7821', key, gm.view.displayKey!,
      '"casts"', '"participants"', '"dc"', '"ac"', '"pending"']) {
      assert(!wire.includes(secret), 'Secret on a spectator stream');
    }
  }
  for (const { traffic } of pages) {
    const wire = JSON.stringify(traffic);
    for (const secret of [hidden, 'Вожак', 'Личный бросок', '"total":7821', mageProfile.characterId, key, gm.view.displayKey!,
      '"casts"', '"participants"', '"healthRevision"', '"sheet"', '"dc"', '"ac"', '"pending"']) {
      assert(!wire.includes(secret), 'Unexpected private field in TV traffic');
    }
  }
  assert.deepEqual(errors, []);
  writeFileSync(resolve(out, 'checks.json'), JSON.stringify({
    browser: browser.version(), checks, hidden: true, privateRoll: true, privateCombat: true, undo: true,
    playerFrames: [first.messages.length, second.messages.length], reconnect: true, curtain: true,
    physical: true, creatureAttack: true, privateCreature: true,
    TV: pages.map(({ page, traffic, results }) => ({ viewport: page.viewportSize(),
      reduced: page.viewportSize()!.width === 1366, frames: traffic.length, publicEvents: results().length })),
  }, null, 2));
  console.log('OK · TV combat, 1366 × 768, 1920 × 1080, 3840 × 2160, hidden target, private roll, undo and reconnect ·', out);
} finally {
  for (const socket of sockets) socket.terminate();
  await browser.close();
  await web?.close();
  await app.close();
}
