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
import { DATA, ensureDir, WEB_DIST } from './paths.ts';
import { sheetConnectionControl, withOfflinePwa } from './pwa-fixture.ts';
import { registerTable } from '@vtt/server/table.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { css, figure, shows } from './find.ts';
import { until } from './hero-live.ts';
import { handTurn, hands, hurt, openTv, showScene } from './master.ts';
import {
  changeHitPoints, diceFormula, heroCards, heroTitle, hitPointsAre, openTab, openTable, rollResult,
  rollTotal, sheetTab, sheetPortrait, spentSlots, tableButton, type Tab,
} from './sheet-page.ts';
import { aimedAt, atTable, battle, battleHitPoints, doIt, heroMark, hud, myTurn, openSession, tapField, takeSpell } from './hud.ts';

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
    style: css('sheet-session') + ' input { color: transparent !important; -webkit-text-fill-color: transparent !important; }',
    mask: [page.getByTestId(testId('sheet-address')), page.getByTestId(testId('sheet-code'))] });
}

async function prepare(page: Page) {
  // Stand-in for an existing save on the player's device. The file chooser is
  // used exactly once, before the HTTPS server is stopped for the entire game.
  const picking = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Открыть файл/ }).tap();
  const backup = { format: 'dnd-sheet-backup', version: 1, characters: [reserve, mage] };
  await (await picking).setFiles({ name: 'party.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await page.getByRole('dialog').getByRole('button', { name: 'Добавить героев' }).tap();
  await page.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await heroCards(page, mage.name).tap();
  await heroTitle(page, mage.name).waitFor();
}

async function board(stand: ReturnType<typeof hands>) {
  const cell = 64;
  const image = (await synthetic(cols * cell, rows * cell).png().toBuffer()).toString('base64');
  const buffer = Buffer.from(JSON.stringify({
    format: 0.3, image, resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: cols, y: rows }, pixels_per_grid: cell },
  }));
  await showScene(stand, 'Карта', { name: 'Карта.dd2vtt', mimeType: 'application/json', buffer });
  await stand.gm.page.getByTestId(testId('map-tile')).first().waitFor();
}

const saved = async (page: Page) => JSON.parse(await page.evaluate('localStorage.getItem("dnd-sheet-v1")')).state;
async function navigate(page: Page, tab: Tab) {
  if (tab === 'Бой') await battlePhone(page);
  await sheetTab(page, tab).tap();
}
const currentTab = (page: Page, tab: Tab) => openTab(page, tab).waitFor();
const hp = (page: Page, value: number) => hitPointsAre(page, value).waitFor();
const tile = (page: Page) => battle(page).getByTestId(testId('map-tile')).first();

async function checkBackground(page: Page) {
  const image = tile(page);
  await image.waitFor({ timeout: 3000 });
  assert(await image.evaluate(async (el, view) => {
    const img = el as typeof el & { decode(): Promise<void>; naturalWidth: number; naturalHeight: number };
    await img.decode();
    const rect = img.getBoundingClientRect();
    const clip = img.closest(view)!.getBoundingClientRect();
    const win = img.ownerDocument.defaultView!;
    return img.naturalWidth > 1 && img.naturalHeight > 1 &&
      Math.min(win.innerWidth, rect.right, clip.right) > Math.max(0, rect.left, clip.left) &&
      Math.min(win.innerHeight, rect.bottom, clip.bottom) > Math.max(0, rect.top, clip.top);
  }, css('next-field')), 'The player must see decoded map art without moving the camera');
}

// Feed pixels from the actual public TV viewport to the production QR reader.
// This tests the invitation and video path, not a physical camera or autofocus.
async function scanInvitation(tv: Page, page: Page) {
  const image = await tv.getByTestId(testId('invite-qr')).screenshot({ animations: 'disabled' });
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
  await page.getByTestId(testId('sheet-scan')).tap();
  await page.getByTestId(testId('sheet-address-hint')).filter({ hasText: 'Сверьте адрес и код' }).waitFor();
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
    const stand = hands(gm, { origin: table, key }), actor = () => stand.gm.ear.view!.tokens.find(t => t.name === mage.name)!;
    await gm.goto(table + '/gm#' + key);
    const tv = await openTv(stand);
    await board(stand);
    const code = await tv.getByTestId(testId('invite-code')).innerText();
    assert.match(code, /^\d{4}$/);
    observe(warm);
    await prepare(warm);
    const initial = await saved(warm);
    const id: string = initial.currentId;
    const spare = Object.keys(initial.chars).find(other => other !== id)!;
    assert.equal(initial.chars[id].notes, mage.notes);
    assert.equal(initial.chars[spare].name, reserve.name);
    /** The sheet of the home stays as it was: at the table the hero is another one, and he goes home only as a file. */
    async function checkHome(page: Page) {
      assert.equal(page.url(), url);
      const state = await saved(page);
      assert.equal(state.currentId, id);
      assert.deepEqual(state.chars, initial.chars);
    }

    let page = await cold('denied', observe);
    await navigate(page, 'Бой');
    await hp(page, 17);
    for (const id of ['sheet-address', 'sheet-code', 'sheet-join']) {
      assert.equal(await page.getByTestId(id).count(), 0, 'Connection form embedded in combat: ' + id);
    }
    await navigate(page, 'Магия');
    await openTable(page);
    const session = page.getByTestId(testId('sheet-session'));
    await session.and(page.getByTestId(testId('sheet-session'))).waitFor();
    await shows(session.getByTestId(testId('sheet-profile')), 'sheet-profile-hp', 'Хиты 17/20 +2').waitFor();
    await session.getByTestId(testId('sheet-address')).waitFor();
    await session.getByTestId(testId('sheet-code')).waitFor();
    await currentTab(page, 'Магия');
    await scanInvitation(tv, page);
    assert(await page.getByTestId(testId('sheet-address')).inputValue() === table, 'Wrong table in the TV invitation');
    assert(await page.getByTestId(testId('sheet-code')).inputValue() === code, 'Wrong code in the TV invitation');
    assert.equal(sockets.length, 0, 'Scanning should not join a table automatically');
    const denied = page.waitForEvent('websocket').then(socket => socket.waitForEvent('socketerror'));
    const join = session.getByTestId(testId('sheet-join'));
    await join.tap();
    await denied;
    const refused = session.getByRole('alert').filter({ hasText: /локальной сети/ });
    await refused.waitFor();
    await join.filter({ hasText: 'Повторить подключение' }).waitFor();
    assert(await join.isEnabled());
    assert(await page.getByTestId(testId('sheet-address')).isEditable());
    // The app must scroll the entire warning into view inside the dialog.
    await page.waitForFunction(el => {
      const { left, width, top, bottom } = el.getBoundingClientRect();
      return [top + 2, bottom - 2].every(y => el.contains(el.ownerDocument.elementFromPoint(left + width / 2, y)));
    }, await refused.elementHandle());
    await capture(page, 'denied-800');
    assert.equal(control.count(), 0);
    assert.equal(sent.length, 0);
    await page.getByTestId(testId('sheet-address')).fill(new URL(table).host);
    await page.getByTestId(testId('sheet-code')).fill(code);
    await permission('granted');
    await join.tap();
    // Nobody has to let the hero in: the map opens at once.
    await assertBattleMap(page);
    await session.waitFor({ state: 'hidden' });
    assert(received[0]?.type === 'ack' && received[0].key);
    await battleHitPoints(page, 17).waitFor();
    await checkHome(page);
    // The player leaves and heals at home. Back at the table he is the one of the table, and the home keeps its own.
    await openSession(page);
    await session.getByTestId(testId('sheet-disconnect')).tap();
    await session.getByTestId(testId('sheet-exit')).tap();
    await page.getByTestId(testId('next-phone')).waitFor({ state: 'hidden' });
    const closed = sockets.length;
    await navigate(page, 'Бой');
    await hp(page, 17);
    await changeHitPoints(page, 'Лечение', 1);
    await hp(page, 18);
    initial.chars[id] = (await saved(page)).chars[id];
    assert.equal(initial.chars[id].hp.current, 18);
    assert.equal(sockets.length, closed);
    await page.getByRole('button', { name: 'К списку' }).tap();
    await page.getByRole('button', { name: 'За стол · ' + mage.name, exact: true }).tap();
    await shows(page.getByTestId(testId('sheet-session')).getByTestId(testId('sheet-profile')), 'sheet-profile-hp', 'Хиты 18/20 +2').waitFor();
    await page.getByTestId(testId('sheet-code')).fill(code);
    await page.getByTestId(testId('sheet-join')).tap();
    await assertBattleMap(page);
    await page.getByTestId(testId('sheet-session')).waitFor({ state: 'hidden' });
    await battleHitPoints(page, 17).waitFor();
    await checkHome(page);
    page = await cold('granted', observe);
    await navigate(page, 'Бой');
    await assertBattleMap(page);
    await battleHitPoints(page, 17).waitFor();
    await checkHome(page);
    assert.equal(sent.filter(c => c.type === 'join').length, 1);
    const profile = sent.find(c => c.type === 'join')?.profile;
    assert.equal(profile?.characterId, id);
    assert.deepEqual(profile?.hp, { current: 17, temp: 2, max: 20 });
    assert.equal(profile?.spells.find(s => s.id === 'burning-hands')?.save?.dc, 13);
    assert.equal(control.count(), 1);
    await figure(tv, 'Мира · C5').waitFor();
    // Decoded art on a full map without scrolling or moving the camera.
    await checkBackground(page);
    await capture(page, 'returned-800');
    const seat = received.filter(f => f.type === 'ack').find(f => f.key)?.key;
    assert(seat && seat !== key);
    const match = tiles.find(t => t.method === 'GET' && t.status === 200);
    assert(match && match.auth === 'Bearer ' + seat && match.allowed === origin);
    assert(tiles.some(t => t.method === 'OPTIONS' && t.path === match.path && t.status === 204 && !t.auth &&
      t.requested === 'authorization' && t.allowed === origin && t.headers === 'Authorization'));

    const slots = (left: number) => until('ячеек у мастера: ' + left, () => actor().slots!.levels.reduce((sum, { current }) => sum + current, 0) === left);
    await slots(5);
    await hud(page, 'sheet');
    await navigate(page, 'Магия');
    await handTurn(stand, mage.name);
    await myTurn(page).waitFor();
    assert.equal(await page.getByTestId(testId('sheet-enter')).count(), 0);
    await hud(page, 'sheet');
    await navigate(page, 'Магия');
    await page.getByTestId(testId('sheet-enter')).waitFor();
    await currentTab(page, 'Магия');
    await capture(page, 'invitation-800');
    await page.getByTestId(testId('sheet-enter')).tap();
    await myTurn(page).waitFor();
    await tapField(page, { x: 3, y: 4 }, { cols, rows });
    await figure(tv, 'Мира · D5').waitFor();
    await capture(page, 'move-800');
    await (await heroMark(page, 'bonus')).tap();
    await until('бонусное действие у мастера', () => actor().actions?.bonus);
    await hud(page, 'sheet');
    await page.getByRole('button', { name: 'Кубы', exact: true }).tap();
    await diceFormula(page).fill('2к6+3');
    await page.getByRole('button', { name: 'Бросить', exact: true }).tap();
    await page.getByTestId(testId('sheet-roll-public')).tap();
    const total = await rollTotal(page).innerText();
    const latest = () => received.filter(f => f.type === 'view').at(-1)?.view;
    const roll = latest()?.rolls?.[0];
    assert(roll?.kind === 'digital' && roll.authorId === latest()?.self);
    assert.equal(roll.total, Number(total));
    assert.equal(roll.total, Number(await tv.getByTestId(testId('dice-display')).getByTestId(testId('dice-value')).innerText()));
    await rollResult(page).getByRole('button', { name: 'Закрыть' }).tap();
    await page.getByRole('dialog').getByRole('button', { name: 'Закрыть' }).tap();

    // PHB 2014 p. 257. Upcast on a visible target.
    await takeSpell(page, 2, 'Волшебная стрела');
    await tapField(page, { x: 12, y: 5 }, { cols, rows });
    await aimedAt(page, 'Волк').waitFor();
    // An imported map must still decode behind its tokens when the PWA is on a different origin.
    const art = battle(page).getByTestId(testId('map-tile')).first();
    await art.waitFor({ timeout: 5000 });
    assert(await art.evaluate(async el => {
      const image = el as { decode(): Promise<void>; naturalWidth: number };
      await image.decode();
      return image.naturalWidth > 1;
    }));
    await capture(page, 'spell-800');
    await doIt(page);
    await slots(4);
    await until('действие у мастера', () => actor().actions?.action === 'used');
    async function damage(amount: number, left: number) {
      await hurt(stand, mage.name, amount);
      assert.equal(actor().health?.current, left);
    }
    await damage(5, 14);
    await hud(page, 'map');
    await battleHitPoints(page, 14).waitFor();
    await checkHome(page);

    // The table stays up, but the page opens without it: the sheet of the home is here and says so.
    control.disconnect();
    await hud(page, 'map');
    await battle(page).and(page.locator('[data-offline]')).waitFor();
    await damage(3, 11);
    const reopened = await cold('granted', observe);
    await reopened.getByTestId(testId('sheet-at-home')).waitFor();
    await capture(reopened, 'at-home-800');
    await navigate(reopened, 'Бой');
    await hp(reopened, 18);
    await checkHome(reopened);
    await navigate(reopened, 'Магия');
    const reconnect = performance.now();
    control.resume();
    await atTable(reopened);
    await assertBattleMap(reopened);
    await checkBackground(reopened);
    await myTurn(reopened).waitFor();
    await battleHitPoints(reopened, 11).waitFor();
    await checkHome(reopened);
    const restoredIn = Math.ceil(performance.now() - reconnect);
    console.log('HTTPS PWA, после восстановления транспорта до карты и новых хитов, мс', restoredIn);
    assert(restoredIn <= 3_000, 'The reconnect budget was exceeded');
    const mine = () => received.filter(f => f.type === 'view').at(-1)!.view, spent = mine().tokens.find(t => t.id === mine().self);
    assert(spent?.actions?.action && spent.actions.bonus && spent.x === 3 && spent.movement?.spent === 5);
    await capture(reopened, 'resumed-800');
    // At the table the portrait opens the menu of the hero. The other heroes of this phone wait until he has left.
    await hud(reopened, 'sheet');
    await sheetPortrait(reopened).tap();
    const menu = reopened.getByRole('dialog');
    await tableButton(reopened).waitFor();
    assert.equal(await heroCards(reopened).count(), 0);
    assert.equal(await menu.getByRole('button', { name: /Резервная копия|Создать копию|Удалить персонажа/ }).count(), 0);
    await menu.getByRole('button', { name: 'Закрыть', exact: true }).tap();
    const restoredSession = reopened.getByTestId(testId('sheet-session'));
    await reopened.getByTestId(testId('sheet-enter')).tap();
    await myTurn(reopened).waitFor();
    await checkHome(reopened);
    await openSession(reopened);
    await restoredSession.getByTestId(testId('sheet-disconnect')).tap();
    await reopened.getByTestId(testId('sheet-exit')).tap();
    await reopened.getByTestId(testId('next-phone')).waitFor({ state: 'hidden' });
    const attempts = sockets.length;
    const left = await cold('granted', observe);
    await navigate(left, 'Бой');
    await hp(left, 18);
    await checkHome(left);
    await navigate(left, 'Магия');
    await spentSlots(left, 1);
    await capture(left, 'offline-800');
    assert.equal(sockets.length, attempts, 'Automatic connection after explicit exit');
    assert.equal(control.count(), 0);
    assert(sockets.every(path => path === table.replace(/^http/, 'ws') + '/api/table'));
    assert(tiles.every(t => !t.cookie && !t.referrer && !t.path.includes('?') && !t.path.includes(seat)));
    for (const req of requests) {
      if (!/^https?:/.test(req.url)) continue;
      assert(!req.url.includes(seat));
      if (req.url.startsWith(url)) assert(!req.headers.authorization && !req.body);
      else if (!req.url.startsWith(table + '/api/table/hero')) assert(!req.body && req.url.startsWith(table + '/api/table/tiles/'), 'Unexpected request outside the sheet');
    }
    const wire = JSON.stringify([requests, sent, received]);
    // The diary goes to the computer of the GM, and only past the views everybody gets.
    assert(!JSON.stringify(received).includes(mage.notes));
    for (const privateData of [reserve.name, spare, reserve.notes, key, 'Вожак']) {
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
