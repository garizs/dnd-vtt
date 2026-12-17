/** Run with node spikes/server/hud-touch-e2e.ts [built root] [output directory].
 * Chromium's touch emulation, real admission/turns and separate in-memory campaigns.
 * No saved profiles or credentials are included in the output. */
import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, devices, type Locator } from 'playwright';
import { colors, cols, rows, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { registerTable } from '@vtt/server/table.ts';
import { monsterDetails } from '@vtt/server/srd/catalog.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { hud } from './hud.ts';

const root = process.argv[2] ? resolve(process.argv[2]) : WEB_DIST;
const screens = ensureDir(resolve(process.argv[3] ?? resolve(DATA, 'hud-touch-e2e')));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const report: object[] = [];

const cases = [
  ['wizard', 844, 390], ['wizard', 390, 844], ['wizard', 320, 568],
  ['wizard', 932, 430], ['fighter', 568, 320], ['monk', 390, 844],
] as const;

// Test builds, spells and resources, PHB 2014 pp. 70–72, 76–79, 112–115.
const magic = ['fire-bolt', 'acid-splash', 'ray-of-frost', 'poison-spray',
  'shield', 'burning-hands', 'magic-missile', 'thunderwave', 'shatter',
  'misty-step', 'web', 'fireball', 'lightning-bolt'];

async function check(kind: 'wizard' | 'fighter' | 'monk', width: number, height: number) {
  const label = kind + '-' + width + 'x' + height;
  const mage = kind === 'wizard';
  const hero = {
    v: 1, id: kind, name: mage ? 'Мира' : kind === 'monk' ? 'Кира' : 'Рада',
    created: true, raceId: 'human',
    classes: [{ classId: kind, level: 5, subclassId: { wizard: 'evocation', monk: 'open-hand', fighter: 'champion' }[kind] }],
    base: { str: 15, dex: 15, con: 15, int: 17, wis: 13, cha: 10 },
    hp: { current: 30, temp: 20 },
    conditions: ['poisoned'],
    inventory: [{ uid: 'blade', baseId: 'dagger', equipped: true, qty: 1 }],
    used: kind === 'monk' ? { ki: 2 } : {},
    spells: mage ? magic.map(id => ({ id, classId: 'wizard', prepared: true })) : [],
  };
  const app = Fastify();
  await app.register(fastifyStatic, { root });
  await app.register(websocket, { options: { maxPayload: 4 * 1024 * 1024 } });
  const key = registerTable(app, ':memory:', () => origin);
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const gm = await app.injectWS('/api/table');
  let view: View;
  const errors: string[] = [];
  gm.on('message', raw => {
    const m: Response = JSON.parse(String(raw));
    if (m.type === 'view') view = m.view;
    if (m.type === 'reject') errors.push(JSON.stringify(m));
  });
  async function until(condition: () => unknown, name: string) {
    for (let i = 0; !condition() && !errors.length && i < 180; ++i) await wait(20);
    assert.deepEqual(errors, []);
    assert(condition(), label + ' · ' + name);
  }
  async function send(command: Command) {
    const previous = view;
    gm.send(JSON.stringify(command));
    await until(() => view !== previous, command.type);
  }
  const phone = await browser.newPage({
    ...devices['Pixel 7'], viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block',
  });
  phone.setDefaultTimeout(5000);
  const cdp = await phone.context().newCDPSession(phone);
  const safe = width === 932;
  const insets = { top: 0, bottom: 20, left: 44, right: 44 };
  const portraitInsets = { top: 35, bottom: 22, left: 0, right: 0 };
  if (safe) await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
  const test = (id: string) => phone.getByTestId(id);
  const map = test('table-map');
  const aim = test('spell-map');
  const sent: Command[] = [];
  const received: Response[] = [];
  phone.on('pageerror', e => errors.push(e.message));
  phone.on('websocket', ws => {
    ws.on('framesent', ({ payload }) => sent.push(JSON.parse(payload.toString())));
    ws.on('framereceived', ({ payload }) => received.push(JSON.parse(payload.toString())));
  });
  await phone.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false }));
  const casts = () => sent.filter(c => c.type === 'cast' || c.type === 'act');
  const frames: object[] = [];
  const paint = () => phone.locator('body').evaluate(el => {
    const win = el.ownerDocument.defaultView!;
    return new Promise<void>(done => win.requestAnimationFrame(() => win.requestAnimationFrame(() => done())));
  });
  const box = async (loc: Locator) => {
    const rect = await loc.boundingBox();
    assert(rect);
    return rect;
  };
  const controls = async (loc: Locator) => loc.evaluateAll(elements => elements.map(el => {
    const b = el.getBoundingClientRect();
    const root = el.getRootNode() as typeof el.ownerDocument;
    const x = b.left + b.width / 2, y = b.top + b.height / 2;
    const name = el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent;
    return { name, w: b.width, h: b.height, available: el.contains(root.elementFromPoint(x, y)),
      overflow: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 };
  }));
  async function record(stage: string, check?: Locator, connection?: object) {
    await paint();
    const source = await test('aim-dialog').isVisible() ? aim : map;
    const surface = await box(source.locator('.scroller'));
    assert.equal(surface.width, phone.viewportSize()!.width);
    assert(Math.abs(surface.height - phone.viewportSize()!.height) < .01);
    assert.equal(surface.x, 0);
    if (!await phone.locator('.combat-battle[data-panel]').count() || source === aim) assert.equal(surface.y, 0);
    const board = await box(source.locator('.board'));
    const panel = phone.locator('.sheet[role=dialog]:visible, .combat-battle[data-panel] .combat-panel:visible').first();
    const buttons = check ? await controls(check) : [];
    const bad = buttons.filter(b => b.w < 44 || b.h < 44 || !b.available || b.overflow);
    await phone.screenshot({ path: resolve(screens, label + '-' + stage + '.png'), animations: 'disabled' });
    assert.deepEqual(bad, [], label + ' ' + stage + ' ' + JSON.stringify(bad));
    // Measure the actual clear aperture, including dynamic title/summary
    // wraps and system insets. At normal scale these pieces must all fit.
    const window = await source.locator('.scroller').evaluate(el => {
      const style = el.ownerDocument.defaultView!.getComputedStyle(el);
      return { top: parseFloat(style.scrollPaddingTop), bottom: el.clientHeight - parseFloat(style.scrollPaddingBottom) };
    });
    if (source === aim) {
      const targets = await source.locator('.piece.area-hit, .piece[data-spell-target=selected]').evaluateAll(all =>
        all.map(el => { const r = el.getBoundingClientRect(); return { y: r.y, bottom: r.bottom }; }));
      for (const t of targets) assert(t.y >= window.top - 1 && t.bottom <= window.bottom + 1, JSON.stringify({ t, window, label, stage }));
    }
    frames.push({ stage, surface, board, window, connection,
      panel: source === map && await panel.isVisible() ? await box(panel) : undefined, buttons });
    return board;
  }
  const idle = phone.locator('.battle-hud button:visible, [data-testid=table-map] .initiative-pair button:visible, [data-testid=hud-focus]:visible');
  const aimed = phone.locator('.table-aim header button:visible, .table-aim .aim-aside :is(button,select,.aim-resolve):visible, .table-aim :is(.modes button,footer button,summary):visible');
  try {
    await send({ type: 'login', key });
    await phone.goto(origin + '/sheet/?code=' + view!.invite!.slice(-4));
    const picker = phone.waitForEvent('filechooser');
    await phone.getByRole('button', { name: /Загрузить героя/ }).tap();
    await (await picker).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hero)) });
    await phone.getByRole('dialog').getByRole('button', { name: 'Добавить копию' }).tap();
    await phone.getByRole('button', { name: 'Скрыть', exact: true }).tap();
    await test('sheet-open-session').tap();
    await test('sheet-join').tap();
    await test('lobby-waiting').waitFor();
    await until(() => view.lobby?.requests[0]?.verification, 'request');
    const request = view!.lobby!.requests[0]!;
    assert.equal(request.name, hero.name);
    await send({ type: 'decide', request: request.request, accept: true });
    await test('sheet-connected').waitFor();
    const self = view!.tokens.find(t => t.name === hero.name)!;
    const friend = { name: 'Ивар', speed: 30, color: colors[2], at: { x: self.x, y: self.y + 1 } };
    await send({ type: 'addHero', ...friend });
    const ally = view!.tokens.find(t => t.name === friend.name)!;
    const add = { ...monsterDetails('guard')!.mob, type: 'add' } as const;
    await send({ ...add, name: 'Страж', at: { x: self.x + 2, y: self.y + 1 }, hidden: false });
    await send({ ...add, name: 'Секретный тролль', at: { x: self.x + 2, y: self.y - 1 }, hidden: true });
    const enemy = view!.tokens.find(t => t.name === 'Страж')!;
    const hidden = view!.tokens.find(t => t.name === 'Секретный тролль')!;
    await send({ type: 'invite', open: false });
    await phone.locator('.bottomnav').getByText('Лист', { exact: true }).tap();
    await send({ type: 'turn', id: ally.id });
    await map.locator('.initiative-current').filter({ hasText: 'Ивар' }).waitFor();
    await record('01-wait', idle);
    await send({ type: 'turn', id: self.id });
    await map.getByText('Ваш ход', { exact: true }).waitFor();
    await test('hud-hp').filter({ hasText: '+20' }).waitFor();
    const start = await record('02-turn', idle);
    await test('hud-sheet').tap();
    await test('sheet-enter').tap();
    await test('hud-turn').waitFor();
    await paint();
    assert(Math.abs((await box(map.locator('.board'))).width - start.width) < 1);
    await hud(phone, 'items');
    await phone.locator('.combat-body').getByText('Кинжал', { exact: false }).first().waitFor();
    await hud(phone, 'map');
    const scene = await box(map.locator('.board'));
    await phone.touchscreen.tap(scene.x + (self.x + 1.5) * scene.width / cols, scene.y + (self.y + .5) * scene.height / rows);
    const confirm = test('move-confirm');
    await confirm.waitFor();
    await record('03-route', confirm);
    await map.getByRole('button', { name: 'Отмена', exact: true }).tap();
    assert(!sent.some(c => c.type === 'move'));
    const back = await box(map.locator('.board'));
    await phone.touchscreen.tap(back.x + (self.x + 1.5) * back.width / cols, back.y + (self.y + .5) * back.height / rows);
    await confirm.tap();
    await until(() => view.tokens.find(t => t.id === self.id)?.x === self.x + 1, 'move');
    await test('hud-turn').waitFor();
    assert.equal(sent.filter(c => c.type === 'move').length, 1);
    if (mage) {
      const source = await box(map.locator('.board'));
      await hud(phone, 'spells');
      assert.equal(await phone.locator('[data-spell]').count(), magic.length);
      await record('04-choice', test('hud-close'));
      const background = await box(map.locator('.board'));
      assert.equal(background.width, source.width);
      assert.equal(background.x, source.x);
      assert(Math.abs(background.y - (await box(map.locator('.scroller'))).y - source.y) < 1);
      const filter = phone.getByLabel('Доступность и действие');
      await filter.selectOption('reaction');
      await phone.locator('[data-spell=shield]').waitFor();
      await filter.selectOption('bonus');
      await phone.locator('[data-spell=misty-step]').waitFor();
      await filter.selectOption('ready');
      const search = phone.getByLabel('Поиск заклинания');
      await search.fill('огнен');
      const ball = phone.locator('[data-spell=fireball]');
      await ball.waitFor();
      const level = phone.getByLabel('Уровень заклинания');
      await level.selectOption('3');
      await ball.tap();
      const card = phone.locator('.sheet[role=dialog]');
      await card.getByText('Описание заклинания').tap();
      await record('05-read', test('aim-expand'));
      if (width === 390) {
        await card.evaluate(el => { el.scrollTop = 275; });
        await phone.setViewportSize({ width: height, height: width });
        await record('05-read-rotate', test('aim-expand'));
        await phone.setViewportSize({ width, height });
      }
      await card.getByRole('button', { name: 'Закрыть' }).tap();
      assert.equal(await search.inputValue(), 'огнен');
      assert.equal(await level.inputValue(), '3');
      await ball.tap();
      await test('aim-expand').tap();
      await test('aim-dialog').waitFor();
      assert(await test('sheet-cast').isDisabled());
      await paint();
      const now = await box(aim.locator('.board'));
      assert(Math.abs(now.width - source.width) < 1 && Math.abs(now.x - source.x) < 2 && Math.abs(now.y - source.y) < 2,
        JSON.stringify({ now, source }));
      await aim.getByRole('button', { name: /Сфера/ }).tap();
      const area = await box(aim.locator('.area-aim'));
      await phone.touchscreen.tap(area.x + (self.x + 2) * area.width / cols, area.y + self.y * area.height / rows);
      await test('aim-risk').filter({ hasText: 'Ивар' }).waitFor();
      await test('spell-hits').filter({ hasText: 'Страж' }).waitFor();
      const hits = await aim.locator('.piece.area-hit').count();
      assert.equal(hits, 3);
      assert.equal(await aim.locator('[data-aim-risk=true]').count(), 2);
      await record('06-aim', aimed);
      const before = await test('spell-hits').innerText();
      if (safe) await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: portraitInsets });
      await phone.setViewportSize({ width: height, height: width });
      await record('07-rotate', aimed);
      assert.equal(await test('spell-hits').innerText(), before);
      if (width === 844) {
        const confirm = await box(test('sheet-cast'));
        const startTouch = [{ x: confirm.x + 24, y: confirm.y + 16, id: 1 }];
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: startTouch });
        await phone.setViewportSize({ width, height });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await paint();
        assert(await test('aim-dialog').isVisible());
        assert.equal(casts().length, 0);
      }
      await test('sheet-cast-cancel').tap();
      if (safe) await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
      assert.equal(casts().length, 0);
      await phone.setViewportSize({ width, height });
      await test('hud-turn').waitFor();
      await hud(phone, 'spells');
      await ball.tap();
      await test('aim-expand').tap();
      await aim.getByRole('button', { name: /Сфера/ }).tap();
      const layer = await box(aim.locator('.area-aim'));
      await phone.touchscreen.tap(layer.x + (self.x + 2) * layer.width / cols, layer.y + self.y * layer.height / rows);
      await test('spell-hits').filter({ hasText: 'Страж' }).waitFor();
      assert.equal(await test('aim-private').getAttribute('aria-pressed'), 'false');
      await test('sheet-cast').tap();
    } else {
      await hud(phone, 'abilities');
      if (kind === 'monk') {
        await phone.locator('[data-act=flurry-of-blows]').filter({ hasText: /сначала/i }).waitFor();
        await test('hud-close').tap();
        assert.match(await test('hud-resources').innerText(), /Ци/);
        await hud(phone, 'abilities');
      }
      await record('04-abilities', test('hud-close'));
      await hud(phone, 'attacks');
      await record('05-attacks', test('hud-close'));
      await phone.locator('#combat-attacks .li.tap').filter({ hasText: 'Безоружный удар' }).tap();
      await aim.locator('.piece[data-id="' + enemy.id + '"]').tap();
      await record('06-aim', aimed);
      await test('attack-submit').tap();
    }
    await test('aim-outcome').waitFor();
    await record('08-result', idle);
    assert.equal(casts().length, 1);
    assert(!JSON.stringify(received).includes(hidden.name) && !JSON.stringify(received).includes(hidden.id));
    const result = await test('aim-outcome').innerText();
    const stock = await test('hud-resources').innerText();
    assert(result.includes('Страж'));
    await phone.getByRole('button', { name: 'Закрыть результат' }).tap();
    {
      // After spending an action the player can still read the confirmed
      // board during a real socket interruption, but cannot end the turn.
      const link = test('hud-disconnected');
      const end = map.getByRole('button', { name: 'Завершить ход' });
      await phone.context().setOffline(true);
      await link.waitFor();
      assert(await end.isDisabled());
      assert(!await test('player-link').isVisible());
      assert.match(await link.innerText(), /Нет связи.*данные доступны для чтения/);
      const alert = phone.locator('.map-alerts');
      const rect = await box(alert);
      const controls = {
        initiative: await box(map.locator('.initiative-phone')), end: await box(end),
        sheet: await box(test('hud-sheet')), fullscreen: await box(test('combat-fullscreen')),
      };
      for (const r of Object.values(controls)) {
        assert(r.x + r.width <= rect.x || rect.x + rect.width <= r.x ||
          r.y + r.height <= rect.y || rect.y + rect.height <= r.y, JSON.stringify({ rect, r }));
      }
      assert(await alert.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
      await record('08-offline', idle, {
        alert: rect, text: await link.innerText(), controls, disabled: await end.isDisabled(), stock,
      });
      // A drawer moves the connection indicator to the map side. The
      // return control must remain usable on both sides of the breakpoint.
      await hud(phone, 'items');
      const close = test('hud-close');
      await close.waitFor();
      assert(!await link.isVisible());
      const badge = await box(test('player-link'));
      const button = await box(close);
      assert(badge.x + badge.width <= button.x || badge.y + badge.height <= button.y);
      await close.tap();
      await link.waitFor();
      await phone.context().setOffline(false);
      await link.waitFor({ state: 'hidden' });
      assert(await end.isEnabled());
      assert.equal(view!.turn, self.id);
      assert.equal(await test('hud-resources').innerText(), stock);
      assert.equal(casts().length, 1);
      await record('08-reconnected', idle, {
        disabled: await end.isDisabled(), stock: await test('hud-resources').innerText(), casts: casts().length,
      });
    }
    if (mage) {
      await hud(phone, 'spells');
      await phone.locator('[data-spell=fireball][data-available=false]').filter({ hasText: 'потрачено' }).waitFor();
      await hud(phone, 'map');
    }
    await map.getByRole('button', { name: 'Завершить ход' }).tap();
    await until(() => view.turn !== self.id, 'advance');
    await send({ type: 'turn', id: null });
    await test('hud-turn').waitFor({ state: 'detached' });
    await phone.locator('.bottomnav [aria-current=page]').filter({ hasText: 'Лист' }).waitFor();
    await phone.screenshot({ path: resolve(screens, label + '-09-return.png'), animations: 'disabled' });
    assert.equal(sent.filter(c => c.type === 'join').length, 1);
    assert.deepEqual(errors, []);
    report.push({ label, frames, casts: casts().length, hiddenLeaked: false, stock, result });
    console.log(label, 'OK');
  } catch (error) {
    await phone.screenshot({ path: resolve(screens, label + '-failed.png') });
    console.error(label, errors);
    throw error;
  } finally {
    gm.terminate();
    await phone.close();
    await app.close();
  }
}

try {
  for (const [kind, w, h] of cases) await check(kind, w, h);
  await writeFile(resolve(screens, 'touch.json'), JSON.stringify({ browser: browser.version(), report }, null, 2));
} finally { await browser.close(); }
