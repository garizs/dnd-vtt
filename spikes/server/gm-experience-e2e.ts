/** In-memory table on loopback. Pass --before to record the unmodified UI without enforcing the new geometry. */
import { battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, type Page } from 'playwright';
import { registerTable } from '@vtt/server/table.ts';
import type { Response, View } from '@vtt/shared/table/protocol.ts';
import { args, DATA, ensureDir, WEB_DIST } from './paths.ts';

const options = args();
const before = !!options.before;
const output = ensureDir(resolve(typeof options.output === 'string' ? options.output : DATA, before ? 'gm-before' : 'gm-after'));
const root = typeof options.root === 'string' ? resolve(options.root) : WEB_DIST;
const app = Fastify();
await app.register(fastifyStatic, { root });
await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
const key = registerTable(app, ':memory:', () => origin);
const origin = await app.listen({ host: '127.0.0.1', port: 0 });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const errors: Error[] = [];
const screens = [[1280, 720], [1366, 768], [1920, 1080], [2421, 1318]] as const;
const name = 'Западная переправа через Большую Серебряную реку';
const guard = 'Старший дозорный королевы Элейны';

function watch(page: Page) {
  const views: View[] = [];
  const wire: string[] = [];
  const sent: string[] = [];
  page.setDefaultTimeout(6500);
  page.on('pageerror', e => errors.push(e));
  page.on('websocket', ws => {
    ws.on('framesent', f => sent.push(JSON.parse(f.payload.toString()).type));
    ws.on('framereceived', f => {
      wire.push(f.payload.toString());
      const frame: Response = JSON.parse(f.payload.toString());
      if (frame.type === 'view') views.push(frame.view);
      if (frame.type === 'reject') errors.push(new Error(frame.reason));
    });
  });
  return { views, wire, sent, current: () => views.at(-1)! };
}

async function journey(gm: Page) {
  const master = watch(gm);
  const at = (test: string) => gm.getByTestId(test);
  const shot = (file: string) => gm.screenshot({ path: resolve(output, file + '.jpg'), quality: 85, animations: 'disabled' });
  const esc = () => gm.keyboard.press('Escape');
  const count = (n: number) => at('broadcast-count').filter({ hasText: String(n) }).waitFor();
  const preview = at('broadcast-dialog');
  const tooltip = gm.getByRole('tooltip');
  const before = 'Каменная переправа';
  const draft = 'Восточный мост';
  const note = 'Узник под мостом';
  const custom = 'Страж моста';
  const secret = 'Мимик';
  const card = gm.locator('form.editor');
  const row = (name: string) => at('bestiary-row').filter({ has: gm.getByText(name, { exact: true }) }).first();
  const actor = (name: string) => gm.locator('.person').filter({ hasText: name }).first();
  const place = () => card.getByRole('button', { name: /Поставить на карту/ }).click();
  const search = at('bestiary-search');
  const board = gm.locator('.workspace .board');
  await gm.goto(origin + '/gm#' + key);
  await count(0);
  const initialId = master.current().locationId;
  const initial = master.current().tokens.map(({ name, x, y, hidden }) => ({ name, x, y, hidden }));
  // Exercise both the normal popup path and the no-handshake fallback.
  const firstPopup = gm.waitForEvent('popup');
  await at('broadcast-open').click();
  const first = await firstPopup;
  await count(1);
  await first.close();
  await count(0);
  await gm.evaluate(() => { Reflect.set(globalThis, 'open', () => null); });
  await at('broadcast-open').click();
  await at('broadcast-blocked').waitFor();
  await shot('blocked');
  const fallback = gm.waitForEvent('popup');
  await gm.getByRole('link', { name: 'Открыть ТВ во вкладке' }).click();
  const tv = await fallback;
  const display = watch(tv);
  await tv.setViewportSize({ width: 1920, height: 1080 });
  await count(1);
  assert(!await tv.evaluate(() => !!Reflect.get(globalThis, 'opener')));
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const guest = watch(phone);
  await phone.goto(master.current().invite!);
  await phone.getByLabel('Имя').fill('Алёна');
  await phone.getByLabel('Скорость').fill('30');
  await battlePhone(phone);
  await phone.getByText('Войти в игру').tap();
  await phone.locator('.phone').waitFor();
  await gm.getByText('Закрыть вход и убрать QR с ТВ', { exact: true }).click();
  await tv.locator('.invitation').waitFor({ state: 'detached' });
  await at('location-add').click();
  await at('location-name-input').fill(draft);
  await at('location-save').click();
  await at('location-show').waitFor();
  assert.equal(master.current().activeId, initialId);
  const privateId = master.current().locationId!;
  const sent = master.sent.length;
  await at('dice-open').click();
  // Move the pointer off the dialog before exercising keyboard focus. A late
  // pointerout from the opener would otherwise dismiss the keyboard hint.
  await gm.mouse.move(1, 1);
  await at('dice-public').focus();
  await gm.keyboard.press('Shift+Tab');
  await gm.keyboard.press('Tab');
  await tooltip.filter({ hasText: 'только тайные броски' }).waitFor();
  await gm.keyboard.press('Enter');
  assert.equal(await at('dice-public').getAttribute('aria-pressed'), 'false');
  await esc();
  await at('dice-public').waitFor({ state: 'detached' });
  await at('camera-send').hover();
  await tooltip.filter({ hasText: 'Телевизор показывает другую локацию' }).waitFor();
  await gm.mouse.move(1, 1);
  await at('camera-fit').focus();
  await gm.keyboard.press('Tab');
  await gm.keyboard.press('Tab');
  await tooltip.filter({ hasText: 'Сначала приблизьте' }).waitFor();
  await gm.keyboard.press('Enter');
  const disabled = (await at('camera-send').boundingBox())!;
  await gm.touchscreen.tap(disabled.x + disabled.width / 2, disabled.y + 12);
  await tooltip.filter({ hasText: 'Телевизор показывает другую локацию' }).waitFor();
  const cdp = await gm.context().newCDPSession(gm);
  const button = (await at('broadcast-curtain').boundingBox())!;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: button.x + 12, y: button.y + 12 }] });
  await tooltip.filter({ hasText: 'заставкой' }).waitFor();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  await shot('hint');
  await at('broadcast-pin').click();
  const mini = at('broadcast-mini-frame').contentFrame();
  await mini.locator('.piece[title^="Волк"]').waitFor();
  await gm.keyboard.press('g');
  await preview.waitFor();
  assert.equal(await preview.getAttribute('data-mode'), 'draft');
  await at('broadcast-preview-live').click();
  await at('broadcast-preview-frame').contentFrame().locator('.piece[title^="Волк"]').waitFor();
  await shot('preview');
  await at('broadcast-back').click();
  await at('broadcast-mini-close').click();
  await at('broadcast-mini').waitFor({ state: 'detached' });
  await count(1);
  await at('bestiary-open').tap();
  await search.press('g');
  assert.equal(await search.inputValue(), 'g');
  assert.equal(await preview.count(), 0);
  const attempts = [];
  for (const q of ['человек', 'гоблллин']) {
    const response = gm.waitForResponse(r => new URL(r.url()).searchParams.get('q') === q);
    await search.fill(q);
    assert((await response).ok());
    await gm.locator('.bestiary-count').getByText(/Найдено/).waitFor();
    const total = await at('bestiary-row').count();
    if (!total) await at('bestiary-empty').filter({ hasText: 'Мои шаблоны' }).waitFor();
    attempts.push({ q, total });
  }
  assert.equal(attempts.at(-1)?.total, 0);
  await shot('not-found');
  await at('bestiary-personal').click();
  assert.equal(await search.inputValue(), 'гоблллин');
  await search.fill('');
  await at('bestiary-empty').filter({ hasText: 'пуста' }).waitFor();
  await shot('personal');
  await at('bestiary-srd').click();
  await search.fill('гоблин');
  await row('Гоблин').click();
  await at('srd-stat-block').waitFor();
  await shot('goblin');
  await at('bestiary-back').click();
  const grip = (await row('Гоблин').locator('svg').first().boundingBox())!;
  const cell = (await board.boundingBox())!;
  await gm.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await gm.mouse.down();
  await gm.mouse.move(cell.x + cell.width * 5.5 / 16, cell.y + cell.height * 3.5 / 9, { steps: 16 });
  await gm.mouse.up();
  await card.waitFor();
  assert.equal(await card.locator('.editor-name input').inputValue(), 'Гоблин');
  await card.getByLabel('Скрыть от игроков').uncheck();
  await place();
  await actor('Гоблин').waitFor();
  await at('bestiary-open').click();
  await search.fill('мимик');
  await row(secret).click();
  await at('srd-stat-block').waitFor();
  await shot('mimic');
  await at('bestiary-choose').click();
  await card.waitFor();
  assert(await card.getByLabel('Скрыть от игроков').isChecked());
  await place();
  await actor(secret).waitFor();
  const goblin = master.current().tokens.find(t => t.name === 'Гоблин')!;
  const mimic = master.current().tokens.find(t => t.name === secret)!;
  assert(goblin.health?.max && mimic.health?.max && mimic.hidden && !goblin.hidden);
  assert.deepEqual([goblin.x, goblin.y], [5, 3]);
  await at('bestiary-open').click();
  await at('bestiary-manual').click();
  await card.getByLabel('Имя').fill(custom);
  await card.locator('summary').click();
  await card.getByLabel('Заметка мастера').fill(note);
  await card.getByLabel('Максимум хитов').fill('19');
  await at('library-save').click();
  await at('library-create').click();
  await at('library-form').waitFor({ state: 'detached' });
  await place();
  await actor(custom).waitFor();
  await at('bestiary-open').click();
  await at('bestiary-personal').click();
  await row(custom).click();
  await card.waitFor();
  await place();
  await gm.locator('.person').filter({ hasText: custom }).nth(1).waitFor();
  const copies = master.current().tokens.filter(t => t.name.startsWith(custom));
  assert.equal(copies.length, 2);
  assert(copies.every(t => t.stats?.note === note && t.health?.current === 19));
  assert.deepEqual(master.sent.slice(sent), ['add', 'add', 'add', 'add']);
  for (const client of [display, guest]) {
    const wire = client.wire.join('');
    for (const hidden of [draft, privateId, note, custom, secret, 'Гоблин', mimic.id]) assert(!wire.includes(hidden));
    assert.equal(client.current().locationId, initialId);
  }
  await shot('prepared');
  await at('location-show').click();
  for (const page of [tv, phone]) await page.locator('.piece[title^="Гоблин"]').waitFor();
  await at('presentation-open').click();
  await at('presentation-file').setInputFiles(resolve(root, 'icon-192.png'));
  const caption = 'Письмо из столицы';
  await at('presentation-caption').fill(caption);
  await at('presentation-preview-image').waitFor();
  await shot('private-image');
  assert(!display.wire.join('').includes(caption));
  await at('presentation-submit').click();
  await tv.getByText(caption).waitFor();
  await phone.getByTestId('intermission').waitFor();
  assert(guest.current().paused && !guest.current().tokens.length);
  await shot('public-image');
  await at('dice-open').hover();
  await tooltip.filter({ hasText: 'Верните карту' }).waitFor();
  await at('presentation-clear').click();
  for (const page of [tv, phone]) await page.locator('.piece[title^="Гоблин"]').waitFor();
  await at('broadcast-curtain').click();
  for (const page of [tv, phone]) await page.getByTestId('intermission').waitFor();
  await at('broadcast-curtain').click();
  for (const page of [tv, phone]) await page.locator('.piece[title^="Гоблин"]').waitFor();
  await actor('Гоблин').click();
  await at('combat-start').click();
  const next = gm.locator('.initiative-gm button.primary');
  await next.waitFor();
  await at('creature-card').scrollIntoViewIfNeeded();
  await next.click({ trial: true });
  await shot('scrolled');
  await gm.locator('.details').getByTestId('health-button').click();
  await at('health-amount').fill('2');
  await at('health-apply').click();
  await at('health-dialog').waitFor({ state: 'detached' });
  const hp = master.current().tokens.find(t => t.id === goblin.id)!.health!.current;
  assert.equal(hp, goblin.health.max - 2);
  await next.click();
  await gm.locator('.initiative-current').getByText('Алёна').waitFor();
  await next.click();
  await gm.locator('.initiative-gm').getByText('Раунд 2').waitFor();
  await at('combat-end').click();
  const finish = gm.getByRole('dialog', { name: 'Завершить бой' });
  const remove = finish.getByRole('checkbox', { name: /Страж моста/ }).first();
  await remove.check();
  await finish.getByText('Отмена').click();
  assert.equal(master.current().initiative?.round, 2);
  await at('combat-end').click();
  assert(!await remove.isChecked());
  await remove.check();
  await shot('finish');
  await finish.getByRole('button', { name: /Завершить бой и убрать/ }).click();
  await at('combat-start').waitFor();
  for (const page of [tv, phone]) await page.locator('[data-initiative]').waitFor({ state: 'detached' });
  const final = master.current();
  assert(!final.turn && !final.initiative);
  assert.equal(final.tokens.filter(t => t.name.startsWith(custom)).length, 1);
  assert.equal(final.tokens.find(t => t.id === goblin.id)?.health?.current, hp);
  assert(!guest.current().turn && !guest.current().sessionFinished);
  await shot('explore');
  await at('locations-open').click();
  await at('location-prepare').filter({ hasText: before }).click();
  await at('location-name').filter({ hasText: before }).waitFor();
  await esc();
  assert.deepEqual(master.current().tokens.filter(t => t.kind === 'mob').map(({ name, x, y, hidden }) =>
    ({ name, x, y, hidden })), initial);
  for (const client of [display, guest]) {
    const wire = client.wire.join('');
    for (const hidden of [note, custom, secret, mimic.id, key]) assert(!wire.includes(hidden));
    assert.equal(client.current().locationId, privateId);
  }
  await writeFile(resolve(output, 'journey.json'), JSON.stringify({
    display: { open: true, closed: true, blocked: true, fallback: true, count: master.current().displays,
      preview: true, pin: true, searchHasFocus: true, handout: caption, curtain: true },
    hints: ['hover', 'keyboard', 'disabled tap', 'long touch without activation'],
    attempts, catalog: [goblin, mimic].map(t => ({ name: t.name, hidden: !!t.hidden, hp: t.health?.max, ac: t.stats?.ac })),
    copies: copies.length, dragHandle: 'F4', round: 2, cancel: true, removed: 1, retainedGoblinHP: hp,
    sessionContinues: true, initialScenePreserved: initial.length,
    publicFrames: [display, guest].map(client => client.wire.length), leaked: 0,
  }, null, 2));
}

async function geometry(gm: Page, width: number, height: number, scale: number) {
  const id = (testId: string) => gm.getByTestId(testId);
  const frames: object[] = [];
  const light = id('lighting-panel');
  const capture = async (phase: string) => {
    for (const open of [false, true]) {
      if ((await light.getAttribute('open') !== null) !== open) await light.locator('summary').click();
      // A new phase should be readable at the top without scrolling down to the combat controls.
      await gm.locator('.panel, .roster-scroll').evaluateAll(els => els.forEach(el => { el.scrollTop = 0; }));
      await gm.mouse.move(3, 3);
      await gm.evaluate("new Promise(ready => requestAnimationFrame(() => requestAnimationFrame(ready)))");
      const filename = [width, height, scale, phase, open ? 'light' : 'closed'].join('-') + '.jpg';
      const measure = await gm.locator('body').evaluate(body => {
        const document = body.ownerDocument;
        const { innerHeight, innerWidth, devicePixelRatio } = document.defaultView!;
        const visible = (el: typeof body) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 &&
            r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1 &&
            el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        };
        const bars = Array.from<typeof body>(document.querySelectorAll('.top button, .top a.button'))
          .filter(el => !el.closest('dialog') && el.getBoundingClientRect().width > 0);
        const controls = bars.map(el => {
          const { x, right, top, bottom } = el.getBoundingClientRect();
          return { action: el.getAttribute('data-testid') ?? el.textContent, x, right, top, bottom, visible: visible(el) };
        });
        let maxOffset = 0, overlap = false;
        for (const first of controls) for (const second of controls) {
          if (second === first || second.top >= first.bottom || first.top >= second.bottom) continue;
          maxOffset = Math.max(maxOffset, Math.abs(first.top - second.top), Math.abs(first.bottom - second.bottom));
          if (first.x < second.right && second.x < first.right) overlap = true;
        }
        const turn = Array.from<typeof body>(document.querySelectorAll('.panel .turn button, .initiative-gm .initiative-person'))
          .filter(el => !el.closest('dialog'));
        const stage = document.querySelector('.board')!.getBoundingClientRect();
        const overflow = ['html', '.top', '.scene', '.camera-controls', '.panel', '.roster-scroll', '.details']
          .filter(selector => {
            const el = document.querySelector(selector);
            return el && el.scrollWidth > el.clientWidth + 1;
          });
        const clipped = ['.location-current h2', '.broadcast-status span:last-child', '.campaign-trigger span']
          .filter(selector => {
            const el = document.querySelector(selector);
            return el && el.scrollWidth > el.clientWidth + 1;
          });
        return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, controls, maxOffset, overlap, clipped,
          turn: turn.length, turnVisible: turn.every(visible), board: [stage.width, stage.height], overflow };
      });
      frames.push({ filename, ...measure });
      await gm.screenshot({ path: resolve(output, filename), quality: 82, animations: 'disabled' });
      if (!before) {
        assert(measure.maxOffset <= 1 && !measure.overlap && measure.controls.every(c => c.visible), filename + JSON.stringify(measure));
        assert(measure.turnVisible && measure.turn >= (phase === 'combat' ? 6 : 1), filename + JSON.stringify(measure));
        assert.deepEqual(measure.overflow, [], filename);
        assert.deepEqual(measure.clipped.filter(selector => phase !== 'empty' || selector !== '.location-current h2'), [], filename);
      }
    }
    await light.locator('summary').click();
  };
  await capture('scene');
  await id('locations-open').click();
  await id('location-new').click();
  await id('location-name-input').fill(name);
  await id('location-save').click();
  await id('location-show').waitFor();
  await capture('empty');
  await id('locations-open').click();
  await id('location-prepare').filter({ hasText: 'Каменная переправа' }).click();
  await id('location-show').waitFor({ state: 'hidden' });
  await gm.keyboard.press('Escape');
  await gm.locator('.person').getByText('Дозорный').click();
  await gm.locator('.details').getByText('Изменить', { exact: true }).click();
  await gm.locator('.editor-name input').fill(guard);
  await gm.locator('.editor button[type=submit], .editor > button.primary').last().click();
  await gm.locator('.details h3').filter({ hasText: guard }).waitFor();
  await capture('selected');
  await gm.getByText('Начать бой', { exact: true }).click();
  await gm.locator('.initiative-gm').waitFor();
  await capture('combat');
  await gm.getByTitle('Завершить бой').click();
  await gm.getByRole('dialog').getByRole('button', { name: 'Завершить бой', exact: true }).click();
  await gm.locator('.initiative-gm').waitFor({ state: 'detached' });
  await id('locations-open').click();
  await id('location-prepare').filter({ hasText: name }).click();
  await id('location-delete').click();
  await id('location-delete-submit').click();
  await id('location-show').waitFor({ state: 'hidden' });
  await gm.keyboard.press('Escape');
  await gm.locator('.person').getByText(guard).click();
  await gm.locator('.details').getByText('Изменить', { exact: true }).click();
  await gm.locator('.editor-name input').fill('Дозорный');
  await gm.locator('.editor > button.primary').click();
  await gm.locator('.details h3').filter({ hasText: 'Дозорный' }).waitFor();
  return frames;
}

try {
  const results = [];
  if (!options.journey) for (const [w, h] of screens) for (const scale of [1, 1.25]) {
    // Match CSS viewport, device pixel ratio and raster size of a zoomed tab.
    const gm = await browser.newPage({
      viewport: { width: Math.round(w / scale), height: Math.round(h / scale) }, deviceScaleFactor: scale,
    });
    gm.setDefaultTimeout(4000);
    gm.on('pageerror', err => errors.push(err));
    try {
      await gm.goto(origin + '/gm#' + key);
      await gm.getByTestId('lighting-panel').waitFor();
      results.push(...await geometry(gm, w, h, scale));
      console.log(w, h, scale, results.length);
    } catch (e) {
      await gm.screenshot({ path: resolve(output, 'error.png') });
      throw e;
    } finally {
      await gm.close();
    }
  }
  if (results.length) await writeFile(resolve(output, 'geometry.json'), JSON.stringify(results, null, 2));
  if (!before && !options.geometry) {
    const gm = await browser.newPage({ viewport: { width: 1366, height: 768 }, hasTouch: true, locale: 'ru-RU' });
    try { await journey(gm); }
    catch (e) {
      await gm.screenshot({ path: resolve(output, 'error.png'), mask: [gm.locator('.invitation')] });
      throw e;
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await app.close();
}
