/** Real, separate sheet build. No HTTP interception, real profiles or requests to GitHub. */
import { assertBattleMap, battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify from 'fastify';
import { chromium, type Page } from 'playwright';
import sharp from 'sharp';
import { cols, rows, type Command, type Response } from '@vtt/shared/table/protocol.ts';
import { tapCell } from './actions-e2e.ts';
import { hud } from './hud.ts';
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { sheetConnectionControl, withOfflinePwa } from './pwa-fixture.ts';
import { registerTable } from '@vtt/server/table.ts';

const dist = process.argv[2] ? resolve(process.argv[2]) : resolve(import.meta.dirname, '../../../work/pwa-release-dist');
const screenshots = ensureDir(resolve(DATA, 'installed-e2e'));
const loopback = process.argv.includes('--loopback') ? ensureDir(resolve(DATA, 'pwa-loopback')) : undefined;
const synthetic = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#344844' } });
const portrait = 'data:image/jpeg;base64,' + (await synthetic(64, 64).jpeg().toBuffer()).toString('base64');
// PHB 2014 pp. 29, 112–114. Human wizard 3, one first-level slot spent before play.
const mage = {
  v: 1, id: 'wizard', name: 'Мира', created: true, raceId: 'human', portrait,
  classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
  base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 },
  hp: { current: 17, temp: 2 }, slotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0],
  spells: ['fire-bolt', 'burning-hands', 'magic-missile', 'shield', 'misty-step', 'shatter']
    .map(id => ({ id, classId: 'wizard', prepared: true })),
  notes: 'Mira-private-diary',
};
const reserve = { v: 1, id: 'other', name: 'Reserve-hero', created: true, raceId: 'human',
  classes: [{ classId: 'fighter', level: 1 }], hp: { current: 9 }, notes: 'Reserve-private-diary' };

async function capture(page: Page, name: string) {
  assert(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth), name);
  // A modal dialog lives above ordinary screenshot overlays in the top layer.
  await page.screenshot({ path: resolve(screenshots, name + '.png'), animations: 'disabled', maskColor: '#e7dfd2',
    style: '[data-testid=sheet-session] input { color: transparent !important; -webkit-text-fill-color: transparent !important; }',
    mask: [page.getByTestId('sheet-address'), page.getByTestId('sheet-code')] });
}

async function prepare(page: Page) {
  // Stand-in for an existing save on the player's device. The file chooser is
  // used exactly once, before the HTTPS server is stopped for the entire game.
  const picking = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Загрузить героя/ }).tap();
  const backup = { format: 'dnd-sheet-backup', version: 1, characters: [reserve, mage] };
  await (await picking).setFiles({ name: 'party.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await page.getByRole('dialog').getByRole('button', { name: /Добавить копи/ }).tap();
  await page.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await page.locator('button.card').filter({ hasText: mage.name }).tap();
  await page.locator('.topbar').getByText(mage.name, { exact: true }).waitFor();
}

async function board(gm: Page) {
  const cell = 64;
  const image = (await synthetic(cols * cell, rows * cell).png().toBuffer()).toString('base64');
  const buffer = Buffer.from(JSON.stringify({
    format: 0.3, image, resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: cols, y: rows }, pixels_per_grid: cell },
  }));
  await gm.getByTestId('map-file').setInputFiles({ name: 'Карта.dd2vtt', mimeType: 'application/json', buffer });
  await gm.getByText('Сетка из Universal VTT').waitFor();
  await gm.getByText('Поле 16 × 9').waitFor();
  await gm.getByTestId('calibration-save').click();
  await gm.locator('.tile-layer img[src^="blob:"]').first().waitFor();
}

const saved = async (page: Page) => JSON.parse(await page.evaluate('localStorage.getItem("dnd-sheet-v1")')).state;
async function navigate(page: Page, tab: string) {
  if (tab === 'Бой') await battlePhone(page);
  await page.locator('.bottomnav').getByText(tab, { exact: true }).tap();
}
const currentTab = (page: Page, tab: string) => page.locator('.bottomnav [aria-current=page]').filter({ hasText: tab }).waitFor();
const hp = (page: Page, value: number) => page.locator('.card').filter({ has: page.getByRole('heading',
  { name: 'Хиты', exact: true }) }).getByText(String(value), { exact: true }).waitFor();
const tile = (page: Page) => page.getByTestId('table-map').locator('.tile-layer img[src^="blob:"]').first();

async function checkBackground(page: Page) {
  const image = tile(page);
  await image.waitFor({ timeout: 3000 });
  assert(await image.evaluate(async el => {
    const img = el as typeof el & { decode(): Promise<void>; naturalWidth: number; naturalHeight: number };
    await img.decode();
    const rect = img.getBoundingClientRect();
    const clip = img.closest('.scroller')!.getBoundingClientRect();
    const win = img.ownerDocument.defaultView!;
    return img.naturalWidth > 1 && img.naturalHeight > 1 &&
      Math.min(win.innerWidth, rect.right, clip.right) > Math.max(0, rect.left, clip.left) &&
      Math.min(win.innerHeight, rect.bottom, clip.bottom) > Math.max(0, rect.top, clip.top);
  }), 'The player must see decoded map art without moving the camera');
}

// Feed pixels from the actual public TV viewport to the production QR reader.
// This tests the invitation and video path, not a physical camera or autofocus.
async function scanInvitation(tv: Page, page: Page) {
  const image = await tv.locator('.invitation img').screenshot({ animations: 'disabled' });
  const src = 'data:image/png;base64,' + image.toString('base64');
  await page.evaluate(`(async () => {
    const invitation = new Image();
    invitation.src = ${JSON.stringify(src)};
    await invitation.decode();
    const frame = document.createElement('canvas');
    frame.width = 640;
    frame.height = 480;
    const ctx = frame.getContext('2d');
    ctx.fillStyle = '#202830';
    ctx.fillRect(0, 0, 640, 480);
    window.BarcodeDetector = undefined;
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia: async ({audio}) => {
        if (audio !== false) throw Error('Audio requested');
        const stream = frame.captureStream(10);
        window.cameraTrack = stream.getVideoTracks()[0];
        ctx.drawImage(invitation, 150, 70, 340, 340);
        return stream;
      }
    } });
  })()`);
  await page.getByTestId('sheet-scan').tap();
  await page.getByTestId('sheet-address-hint').filter({ hasText: 'Сверьте адрес и код' }).waitFor();
  assert(await page.evaluate('window.cameraTrack.readyState === "ended"'), 'Camera left running');
}

await withOfflinePwa(dist, async ({ warm, cold, permission, address, origin, url }) => {
  const app = Fastify();
  await app.register(fastifyStatic, { root: WEB_DIST });
  await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });
  const control = sheetConnectionControl(app);
  const errors: Error[] = [];
  const sent: Command[] = [];
  const received: Response[] = [];
  const requests: { url: string; headers: Record<string, string>; body: string | null }[] = [];
  const sockets: string[] = [];
  function observe(page: Page) {
    page.on('pageerror', e => errors.push(e));
    page.on('request', req => requests.push({ url: req.url(), headers: req.headers(), body: req.postData() }));
    page.on('websocket', socket => {
      sockets.push(socket.url());
      socket.on('framesent', ({ payload }) => sent.push(JSON.parse(payload.toString())));
      socket.on('framereceived', ({ payload }) => received.push(JSON.parse(payload.toString())));
    });
  }
  const tiles: { path: string; method: string; status: number; auth?: string; requested?: string;
    allowed: unknown; headers: unknown; cookie?: string; referrer?: string }[] = [];
  app.addHook('onResponse', async (req, reply) => {
    if (req.headers.origin === origin && req.url.startsWith('/api/table/tiles/')) {
      tiles.push({ path: req.url, method: req.method, status: reply.statusCode, auth: req.headers.authorization,
        requested: req.headers['access-control-request-headers'], allowed: reply.getHeader('access-control-allow-origin'),
        headers: reply.getHeader('access-control-allow-headers'), cookie: req.headers.cookie, referrer: req.headers.referer });
    }
  });
  const master = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-proxy-server'] });
  try {
    const key = registerTable(app, ':memory:', () => table);
    const table = await app.listen({ host: address, port: 0 });
    const gm = await master.newPage({ viewport: { width: 1366, height: 768 } });
    gm.setDefaultTimeout(10_000);
    gm.on('pageerror', e => errors.push(e));
    await gm.goto(table + '/gm#' + key);
    const opened = gm.context().waitForEvent('page', { timeout: 10_000 });
    await gm.getByTestId('broadcast-open').click();
    const tv = await opened;
    const initialCode = await tv.locator('.invitation strong').innerText();
    await board(gm);
    await gm.getByRole('button', { name: /^Пригласить/ }).click();
    await gm.getByTestId('lobby-start').click();
    const code = await tv.locator('.invitation strong').filter({ hasNotText: initialCode }).innerText();
    assert.match(code, /^\d{4}$/);
    observe(warm);
    await prepare(warm);
    const initial = await saved(warm);
    const id: string = initial.currentId;
    const spare = Object.keys(initial.chars).find(other => other !== id)!;
    assert.equal(initial.chars[id].notes, mage.notes);
    assert.equal(initial.chars[spare].name, reserve.name);
    async function checkSave(page: Page, current: number) {
      assert.equal(page.url(), url);
      const state = await saved(page);
      assert.equal(state.currentId, id);
      assert.deepEqual(state.chars[spare], initial.chars[spare]);
      const hero = state.chars[id];
      assert.equal(hero.id, id);
      assert.equal(hero.hp.current, current);
      assert.equal(hero.hp.temp, 0);
      assert.deepEqual(hero.slotsUsed, [1, 1, 0, 0, 0, 0, 0, 0, 0]);
      assert.equal(hero.notes, mage.notes);
      assert(!Object.hasOwn(hero, 'turn'));
    }

    let page = await cold('denied', observe);
    await navigate(page, 'Бой');
    await hp(page, 17);
    for (const id of ['sheet-address', 'sheet-code', 'sheet-join', 'sheet-recover']) {
      assert.equal(await page.getByTestId(id).count(), 0, 'Connection form embedded in combat: ' + id);
    }
    await navigate(page, 'Магия');
    await page.getByTestId('sheet-open-session').tap();
    const session = page.getByTestId('sheet-session');
    await session.and(page.getByRole('dialog', { name: 'Подключиться к столу' })).waitFor();
    await session.locator('.session-profile').getByText('Хиты 17/20 +2').waitFor();
    await session.getByTestId('sheet-address').waitFor();
    await session.getByTestId('sheet-code').waitFor();
    await currentTab(page, 'Магия');
    await scanInvitation(tv, page);
    assert(await page.getByTestId('sheet-address').inputValue() === table, 'Wrong table in the TV invitation');
    assert(await page.getByTestId('sheet-code').inputValue() === code, 'Wrong code in the TV invitation');
    assert.equal(sockets.length, 0, 'Scanning should not join a table automatically');
    const denied = page.waitForEvent('websocket').then(socket => socket.waitForEvent('socketerror'));
    const join = session.getByTestId('sheet-join');
    await join.tap();
    await denied;
    const refused = session.getByRole('alert').filter({ hasText: /локальной сети/ });
    await refused.waitFor();
    await join.filter({ hasText: 'Повторить подключение' }).waitFor();
    assert(await join.isEnabled());
    assert(await page.getByTestId('sheet-address').isEditable());
    // The app must scroll the entire warning into view inside the dialog.
    await page.waitForFunction(el => {
      const { left, width, top, bottom } = el.getBoundingClientRect();
      return [top + 2, bottom - 2].every(y => el.contains(el.ownerDocument.elementFromPoint(left + width / 2, y)));
    }, await refused.elementHandle());
    await capture(page, 'denied-800');
    assert.equal(control.count(), 0);
    assert.equal(sent.length, 0);
    await page.getByTestId('sheet-address').fill(new URL(table).host);
    await page.getByTestId('sheet-code').fill(code);
    await permission('granted');
    await join.tap();
    await session.getByTestId('lobby-waiting').waitFor();
    assert.equal(tiles.length, 0);
    assert.equal(received.length, 1);
    assert.deepEqual(received[0], { type: 'ack', waiting: { choices: [], recovery: false } });
    await gm.getByTestId('lobby-request').getByText(mage.name, { exact: true }).waitFor();
    await session.getByTestId('sheet-close-session').tap();
    await session.waitFor({ state: 'hidden' });
    await currentTab(page, 'Магия');
    await page.locator('[data-testid=sheet-open-session][data-status=waiting]').waitFor();
    // Healing is a local edit until the GM accepts this hero. Coming back
    // from another tab must not replace the snapshot submitted with the join.
    await navigate(page, 'Бой');
    const health = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Хиты', exact: true }) });
    await health.getByPlaceholder('Число').fill('1');
    await health.getByRole('button', { name: 'Лечение', exact: true }).tap();
    await hp(page, 18);
    await navigate(page, 'Магия');
    assert.equal((await saved(page)).chars[id].hp.current, 18);
    await gm.getByTestId('lobby-accept').click();
    await page.locator('[data-testid=sheet-open-session][data-status=attention]').waitFor();
    await currentTab(page, 'Магия');
    assert.equal(await session.count(), 0, 'A dismissed dialog reopened on approval');
    await page.getByTestId('sheet-open-session').tap();
    await session.getByTestId('sheet-show-map').tap();
    await page.getByTestId('sheet-connected').waitFor();
    await session.waitFor({ state: 'hidden' });
    await gm.keyboard.press('Escape');
    await refused.waitFor({ state: 'hidden' });
    async function dispute(phone: Page) {
      const card = phone.getByTestId('sheet-resource-conflict');
      await card.waitFor();
      assert.match(await card.innerText(), /За столом · Хиты 17/);
      assert.match(await card.innerText(), /В листе · Хиты 18/);
      const data = await saved(phone);
      assert.equal(data.currentId, id);
      assert.equal(data.chars[id].hp.current, 18, 'Approval overwrote an edit made while waiting');
      assert.equal(data.chars[id].notes, mage.notes);
      assert.deepEqual(data.chars[spare], initial.chars[spare]);
      return card;
    }
    await dispute(page);
    page = await cold('granted', observe);
    await navigate(page, 'Бой');
    await (await dispute(page)).getByRole('button', { name: 'Оставить свои и выйти' }).tap();
    await page.getByTestId('sheet-connected').waitFor({ state: 'hidden' });
    const closed = sockets.length;
    page = await cold('granted', observe);
    await navigate(page, 'Бой');
    await hp(page, 18);
    assert.equal(sockets.length, closed);
    await page.getByRole('button', { name: 'К списку' }).tap();
    await page.getByRole('button', { name: 'За стол · ' + mage.name, exact: true }).tap();
    await page.getByTestId('sheet-session').locator('.session-profile').getByText('Хиты 18/20 +2').waitFor();
    assert.equal((await saved(page)).currentId, id);
    assert.equal(sockets.length, closed);
    await page.getByTestId('sheet-code').fill(code);
    await page.getByTestId('sheet-join').tap();
    await assertBattleMap(page);
    await page.getByTestId('sheet-session').waitFor({ state: 'hidden' });
    await (await dispute(page)).getByRole('button', { name: 'Принять ресурсы со стола' }).tap();
    await page.getByTestId('sheet-resource-conflict').waitFor({ state: 'hidden' });
    await assertBattleMap(page);
    await page.getByTestId('hud-hp').getByText('17', { exact: true }).waitFor();
    assert.equal((await saved(page)).chars[id].hp.current, 17);
    assert.equal(sent.filter(c => c.type === 'join').length, 1);
    const profile = sent.find(c => c.type === 'join')?.profile;
    assert.equal(profile?.characterId, id);
    assert.deepEqual(profile?.hp, { current: 17, temp: 2, max: 20 });
    assert.equal(profile?.spells.find(s => s.id === 'burning-hands')?.save?.dc, 13);
    assert.equal(control.count(), 1);
    await tv.getByTitle('Мира · C5').waitFor();
    // The conflict is an overlay. Closing it must leave decoded art on a full
    // map without scrolling or moving the camera.
    await checkBackground(page);
    await capture(page, 'conflict-resolved-800');
    const seat = received.filter(f => f.type === 'ack').find(f => f.key)?.key;
    assert(seat && seat !== key);
    const match = tiles.find(t => t.method === 'GET' && t.status === 200);
    assert(match && match.auth === 'Bearer ' + seat && match.allowed === origin);
    assert(tiles.some(t => t.method === 'OPTIONS' && t.path === match.path && t.status === 204 && !t.auth &&
      t.requested === 'authorization' && t.allowed === origin && t.headers === 'Authorization'));

    const row = gm.locator('.list .row').filter({ hasText: mage.name });
    const slots = row.getByTestId('slots-button');
    await slots.filter({ hasText: '5/6' }).waitFor();
    await hud(page, 'sheet');
    await navigate(page, 'Магия');
    await row.locator('.person').click();
    await gm.getByText('Передать ход', { exact: true }).click();
    const map = page.getByTestId('table-map');
    await page.getByTestId('hud-turn').waitFor();
    await map.getByText('Ваш ход').waitFor();
    assert.equal(await page.getByTestId('sheet-enter').count(), 0);
    await hud(page, 'sheet');
    await navigate(page, 'Магия');
    await page.getByTestId('sheet-enter').waitFor();
    await currentTab(page, 'Магия');
    await capture(page, 'invitation-800');
    await page.getByTestId('sheet-enter').tap();
    await map.getByText('Ваш ход').waitFor();
    await map.getByRole('button', { name: 'Вся карта' }).tap();
    await map.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
    await tapCell(page, 3, 4);
    await map.getByText('Останется 25 фт').waitFor();
    await capture(page, 'move-800');
    await map.getByText('Переместить · D5').tap();
    await tv.getByTitle('Мира · D5').waitFor();
    await map.getByText('25 / 30 фт').waitFor();
    await hud(page, 'turn');
    await page.locator('.session-turn').getByText('Бонус', { exact: true }).tap();
    await gm.getByTestId('action-restoreBonus').waitFor();
    await hud(page, 'more');
    await page.getByTestId('hud-dice').tap();
    await page.getByPlaceholder('2к6 + 3').fill('2к6+3');
    await page.getByRole('button', { name: 'Бросить', exact: true }).tap();
    await page.getByTestId('sheet-roll-public').tap();
    const total = await page.locator('.roll .total:not(.counting)').innerText();
    const latest = () => received.filter(f => f.type === 'view').at(-1)?.view;
    const roll = latest()?.rolls?.[0];
    assert(roll?.kind === 'digital' && roll.authorId === latest()?.self);
    assert.equal(roll.total, Number(total));
    assert.equal(roll.total, Number(await tv.getByTestId('dice-display').locator('.dice-value').innerText()));
    await page.locator('.roll').getByRole('button', { name: 'Закрыть' }).tap();
    await page.locator('.sheet').getByRole('button', { name: 'Закрыть' }).tap();

    // PHB 2014 p. 257. Upcast on a visible target using the sheet's own action panel.
    await hud(page, 'spells');
    await page.locator('[data-spell=magic-missile]').tap();
    await page.getByRole('dialog').getByRole('radio', { name: /Обычная · 2 уровень/ }).check();
    const aim = page.getByTestId('spell-map');
    await aim.getByRole('button', { name: /Волк/ }).tap();
    // The targeting board is a separate mount. An imported map must still
    // decode behind its tokens when the PWA is on a different origin.
    await aim.locator('.scroller').scrollIntoViewIfNeeded();
    const art = aim.locator('.tile-layer img[src^="blob:"]').first();
    await art.waitFor({ timeout: 5000 });
    assert(await art.evaluate(async el => {
      const image = el as { decode(): Promise<void>; naturalWidth: number };
      await image.decode();
      return image.naturalWidth > 1;
    }));
    await capture(page, 'spell-800');
    await page.getByTestId('aim-resolve').uncheck();
    await page.getByTestId('sheet-cast').tap();
    await slots.filter({ hasText: '4/6' }).waitFor();
    await gm.getByTestId('action-restoreAction').waitFor();
    await gm.getByTestId('gm-casts').click();
    const cast = gm.getByRole('dialog', { name: 'Волшебная стрела' });
    await cast.getByText('Волк · M6').waitFor();
    await cast.getByRole('button', { name: 'Принято' }).click();
    async function damage(amount: number, expected: string) {
      const health = row.getByTestId('health-button');
      await health.click();
      await gm.getByTestId('health-amount').fill(String(amount));
      await gm.getByTestId('health-apply').click();
      await health.filter({ hasText: expected }).waitFor();
    }
    await damage(5, '14/20');
    await page.getByTestId('hud-hp').getByText('14', { exact: true }).waitFor();
    await checkSave(page, 14);

    // The table stays up, but cannot refresh the local checkpoint at startup.
    control.disconnect();
    await page.getByText('Нет связи. Подтверждённые данные доступны для чтения.').waitFor();
    assert(await map.getByRole('button', { name: 'Завершить ход' }).isDisabled());
    await damage(3, '11/20');
    const reopened = await cold('granted', observe);
    await navigate(reopened, 'Бой');
    await hp(reopened, 14);
    await checkSave(reopened, 14);
    await navigate(reopened, 'Магия');
    const reconnect = performance.now();
    control.resume();
    await reopened.getByTestId('hud-turn').waitFor();
    await reopened.getByTestId('sheet-connected').waitFor();
    await assertBattleMap(reopened);
    await checkBackground(reopened);
    await reopened.getByTestId('table-map').getByTitle('Мира · D5').waitFor();
    await reopened.getByTestId('table-map').getByText('25 / 30 фт').waitFor();
    await reopened.getByTestId('hud-hp').getByText('11', { exact: true }).waitFor();
    await checkSave(reopened, 11);
    const restoredIn = Math.ceil(performance.now() - reconnect);
    console.log('HTTPS PWA, после восстановления транспорта до карты и новых хитов, мс', restoredIn);
    assert(restoredIn <= 3_000, 'The reconnect budget was exceeded');
    await hud(reopened, 'turn');
    for (const label of ['Действие ✓', 'Бонус ✓']) {
      assert(await reopened.locator('.session-turn').getByText(label, { exact: true }).isDisabled());
    }
    await hud(reopened, 'map');
    await capture(reopened, 'resumed-800');
    // A seat belongs to one local character. The other save must not inherit
    // the invitation, map, online resources or ability to act on this turn.
    async function select(name: string) {
      await reopened.getByRole('button', { name: 'К списку' }).tap();
      await reopened.locator('button.card').filter({ hasText: name }).tap();
      if (name === mage.name) {
        await reopened.getByTestId('hud-turn').waitFor();
        assert.equal((await saved(reopened)).currentId, id);
        return;
      }
      await reopened.locator('.topbar').getByText(name, { exact: true }).waitFor();
      await navigate(reopened, 'Бой');
    }
    await hud(reopened, 'sheet');
    await select(reserve.name);
    await hp(reopened, 9);
    assert.equal(await reopened.getByTestId('sheet-enter').count(), 0);
    assert.equal(await reopened.getByTestId('table-map').count(), 0);
    assert.equal(await reopened.locator('.session-turn').count(), 0);
    const restoredSession = reopened.getByTestId('sheet-session');
    await reopened.getByTestId('sheet-open-session').tap();
    await restoredSession.getByText('Это место связано с другим героем').waitFor();
    assert.equal(await restoredSession.getByTestId('sheet-show-map').count(), 0);
    await restoredSession.getByTestId('sheet-close-session').tap();
    await select(mage.name);
    await reopened.getByTestId('table-map').getByTitle('Мира · D5').waitFor();
    await checkSave(reopened, 11);
    await hud(reopened, 'more');
    await reopened.getByTestId('hud-session').tap();
    await restoredSession.getByTestId('sheet-disconnect').tap();
    await reopened.getByRole('button', { name: 'Сохранить и выйти' }).tap();
    await reopened.getByTestId('sheet-connected').waitFor({ state: 'hidden' });
    const attempts = sockets.length;
    const left = await cold('granted', observe);
    await navigate(left, 'Бой');
    await hp(left, 11);
    await checkSave(left, 11);
    await navigate(left, 'Магия');
    await left.locator('.slots .slot.used').nth(1).waitFor();
    assert.equal(await left.locator('.slots .slot.used').count(), 2);
    await capture(left, 'offline-800');
    assert.equal(sockets.length, attempts, 'Automatic connection after explicit exit');
    assert.equal(control.count(), 0);
    assert(sockets.every(path => path === table.replace(/^http/, 'ws') + '/api/table'));
    assert(tiles.every(t => !t.cookie && !t.referrer && !t.path.includes('?') && !t.path.includes(seat)));
    for (const req of requests) {
      if (!/^https?:/.test(req.url)) continue;
      assert(!req.body && !req.url.includes(seat));
      if (req.url.startsWith(url)) assert(!req.headers.authorization);
      else assert(req.url.startsWith(table + '/api/table/tiles/'), 'Unexpected request outside the sheet');
    }
    const wire = JSON.stringify([requests, sent, received]);
    for (const privateData of [mage.notes, reserve.name, spare, reserve.notes, key, 'Вожак']) {
      assert(!wire.includes(privateData), 'Private data leaked');
    }
    assert(received.some(r => r.type === 'image' && r.data === portrait));
    assert(!received.some(r => r.type === 'reject'));
    assert(received.filter(r => r.type === 'view').every(r => r.view.sheet?.characterId === id &&
      r.view.self && r.view.self === latest()?.self));
    assert(!JSON.stringify((await saved(left)).chars).includes(seat));
    assert(sent.some(c => c.type === 'login' && c.key === seat));
    assert.deepEqual(sent.filter(c => c.type !== 'login').map(c => c.type), ['join', 'move', 'action', 'roll', 'cast']);
    assert.deepEqual(errors, []);
    console.log('OK installed sheet · HTTPS cold starts, LAN denial/grant, WS + CORS tiles, turn, roll, spell, reconnect, hero switch and offline saves.');
  } finally {
    await master.close();
    await app.close();
  }
}, loopback);
