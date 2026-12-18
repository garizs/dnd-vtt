/**
 * §13. After building @vtt/web, run node spikes/server/vision-e2e.ts.
 * Test actual public projections with eight synthetic seats on a loopback host.
 * Keep the 1080p captures for human review, even with automated contrast checks.
 */
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, devices, type Locator, type Page } from 'playwright';
import sharp from 'sharp';
import { createApp } from '@vtt/server';
import { admitProbe } from './sheet-admission.ts';
import { paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, exampleSpeed, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { DATA, ensureDir } from './paths.ts';

const root = resolve(process.env.VTT_WEB_DIST ?? resolve(import.meta.dirname, '../../packages/web/dist'));
const output = ensureDir(resolve(process.env.VTT_VISION_DIR ?? resolve(DATA, 'vision-e2e')));
const profiles = ['none', 'protanopia', 'deuteranopia', 'tritanopia', 'achromatopsia'] as const;
const emblems = ['bard', 'cleric', 'druid', 'fighter', 'monk', 'paladin', 'ranger', 'wizard'] as const;
const names = ['Мира', 'Марк', 'Миша', 'Мила', 'Марта', 'Майя', 'Мартин', 'Мерлин'];
const face = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96">' +
  '<rect width="96" height="96" fill="#33446d"/><circle cx="48" cy="48" r="34" fill="#ffcb99"/>' +
  '<circle cx="38" cy="41" r="4"/><circle cx="58" cy="41" r="4"/>' +
  '<path d="M34 56 Q48 74 62 56" stroke="#96382a" stroke-width="4" fill="none"/></svg>')).jpeg().toBuffer();
const portrait = 'data:image/jpeg;base64,' + face.toString('base64');
const sockets: WebSocket[] = [];

async function seat(origin: string) {
  const socket = new WebSocket(origin.replace('http:', 'ws:') + '/api/table');
  sockets.push(socket);
  await once(socket, 'open', { signal: AbortSignal.timeout(8000) });
  return (cmd: Command) => new Promise<View>((resolve, reject) => {
    let accepted = false;
    const timer = setTimeout(() => { cleanup(); reject(Error(cmd.type + ' timeout')); }, 8000);
    function cleanup() {
      clearTimeout(timer);
      socket.removeEventListener('message', receive);
    }
    function receive(event: { data: unknown }) {
      const frame: Response = JSON.parse(String(event.data));
      if (frame.type === 'ack') accepted = true;
      if (frame.type === 'reject') { cleanup(); reject(Error(cmd.type + ' ' + frame.reason)); }
      if (frame.type === 'view' && accepted) { cleanup(); resolve(frame.view); }
    }
    socket.addEventListener('message', receive);
    socket.send(JSON.stringify(cmd));
  });
}

async function joinSheet(page: Page, origin: string, code: string) {
  const hero = {
    v: 1, id: 'vision', name: names[7], created: true, raceId: 'human',
    classes: [{ classId: 'wizard', level: 3, subclassId: 'evocation' }],
    base: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 }, hp: { current: 17 },
  };
  await page.goto(origin + '/sheet/?code=' + code);
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Загрузить героя/ }).tap();
  await (await picker).setFiles({ name: 'hero.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(hero)) });
  await page.getByRole('dialog').getByRole('button', { name: 'Добавить копию' }).tap();
  await page.getByRole('button', { name: 'Скрыть', exact: true }).tap();
  await page.getByRole('button', { name: 'Открыть стол' }).tap();
  await page.getByTestId('sheet-join').tap();
  await admitProbe(host, page);
  await page.getByTestId('sheet-connected').waitFor();
}

async function badges(group: Locator) {
  return group.locator('.hero-symbol, .display-symbol').evaluateAll(icons => icons.map(icon => {
    const { width, height, x, y } = icon.getBoundingClientRect();
    const style = icon.ownerDocument.defaultView!.getComputedStyle(icon);
    if (style.visibility !== 'visible' || !+style.opacity || !width || !height) throw Error('Invisible symbol');
    return { shape: icon.innerHTML, x, y, width, height };
  }));
}

async function shapes(group: Locator) {
  return (await badges(group)).map(icon => icon.shape);
}

async function capture(page: Page, label: string) {
  const cdp = await page.context().newCDPSession(page);
  const icons = await badges(page.locator('.display'));
  assert.equal(icons.length, 16);
  const overlap = await page.locator('.board .piece').evaluateAll(pieces => pieces.some(piece => {
    const icon = piece.querySelector('.hero-symbol')!.getBoundingClientRect();
    const side = piece.querySelector('.figure-side')!.getBoundingClientRect();
    const tag = piece.querySelector('.tag')!.getBoundingClientRect();
    return !side.width || (tag.width && side.bottom > tag.top) ||
      (icon.left < side.right && icon.right > side.left && icon.bottom > side.top);
  }));
  assert(!overlap, label + ' allegiance obscured');
  const images = new Set<string>();
  for (const type of profiles) {
    await cdp.send('Emulation.setEmulatedVisionDeficiency', { type });
    const png = await page.screenshot({ animations: 'disabled', path: resolve(output, label + '-' + type + '.png') });
    const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.width, 1920);
    assert.equal(info.height, 1080);
    // All eight glyphs must actually be painted. Sample inside the circular
    // badge, excluding its outside corners and the underlying avatar colours.
    for (const box of icons) {
      const radius = Math.min(box.width, box.height) / 2;
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
      let light = 0, dark = 0;
      for (let y = Math.floor(box.y); y < box.y + box.height; y++) {
        for (let x = Math.floor(box.x); x < box.x + box.width; x++) {
          if (Math.hypot(x + .5 - cx, y + .5 - cy) > radius * .9) continue;
          const i = (y * info.width + x) * 3;
          const value = (data[i]! + data[i + 1]! + data[i + 2]!) / 3;
          if (value > 200) light++;
          if (value < 60) dark++;
        }
      }
      assert(light >= 6 && dark >= 6, label + '/' + type + ' symbol contrast at ' + cx + ',' + cy);
    }
    if (type === 'achromatopsia') {
      for (let i = 0; i < data.length; i += 3) {
        assert(Math.abs(data[i]! - data[i + 1]!) <= 1 && Math.abs(data[i]! - data[i + 2]!) <= 1);
      }
    }
    images.add((await sharp(png).resize(80, 45).raw().toBuffer()).toString('base64'));
  }
  assert.equal(images.size, profiles.length, 'Emulation must change the actual pixels');
  await cdp.detach();
  console.log(label, profiles.length, '× 1920×1080, min px', Math.floor(Math.min(...icons.map(i => i.width))));
}

await access(resolve(root, 'sheet/index.html'));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const host = await createApp({ root, db: ':memory:', port: 0, secureOrigin: 'https://vision.test' });
try {
  const errors: Error[] = [];
  const tv = await browser.newPage({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  const gm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const phone = await browser.newPage({ ...devices['Pixel 7'], viewport: { width: 852, height: 393 }, deviceScaleFactor: 1 });
  for (const page of [tv, gm, phone]) {
    page.setDefaultTimeout(8000);
    page.on('pageerror', e => errors.push(e));
  }
  const send = await seat(host.origin);
  let view = await send({ type: 'login', key: host.gm });
  const context = view.locationId;
  assert(view.displayKey && view.invite);
  const display = host.origin + '/display#' + view.displayKey;
  const code = view.invite.slice(-4);
  for (const token of view.tokens) view = await send({ type: 'remove', id: token.id, context });
  for (let i = 0; i < 7; i++) {
    const join = await seat(host.origin);
    view = await join({ type: 'join', code, emblem: emblems[i], color: colors[i]!, speed: exampleSpeed, name: names[i]!,
      portrait: i < 2 || i === 5 ? portrait : null });
  }
  await joinSheet(phone, host.origin, code);
  view = await send({ type: 'figure', context, id: view.tokens[0]!.id, revision: 0,
    figure: { size: 'medium', side: 'neutral', facing: 45, emblem: emblems[0] } });
  assert.equal(view.tokens.length, 8);
  const heroes = view.tokens;
  view = await send({ type: 'figure', context, id: heroes[6]!.id, revision: 0,
    figure: { size: 'medium', side: 'enemy', facing: 45, emblem: emblems[6] } });
  if (heroes[7]!.color !== colors[7]) view = await send({ type: 'edit', context, id: heroes[7]!.id,
    name: names[7]!, speed: exampleSpeed, color: colors[7] });
  for (const [i, token] of heroes.entries()) {
    const at = { x: 4 + (i % 4) * 3, y: i < 4 ? 2 : 6 };
    const from = { x: token.x, y: token.y };
    view = await send({ type: 'move', context, id: token.id, from, at, relocate: true, turn: null });
  }
  assert.equal(new Set(view.tokens.map(t => t.color)).size, 8);
  await tv.goto(display);
  await tv.locator('.invitation img').waitFor();
  await tv.getByTestId('display-hero').nth(7).waitFor();
  const board = tv.locator('.board');
  assert.equal(await board.locator('.piece .avatar img').count(), 3);
  const roster = await shapes(board);
  assert.deepEqual(await board.locator('[data-emblem]').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-emblem'))), emblems);
  assert.equal(roster.length, 8);
  assert.equal(new Set(roster).size, 8);
  assert.deepEqual(await shapes(tv.getByTestId('display-hero')), roster);
  await capture(tv, 'lobby');

  // Both pairs share their names and colours. One uses a matching portrait,
  // the other falls back to the same initial.
  for (const i of [1, 3]) await send({ type: 'edit', context, id: heroes[i]!.id, speed: exampleSpeed,
    name: names[i - 1]!, color: colors[i - 1]! });
  await send({ type: 'invite', open: false });
  view = await send({ type: 'turn', id: heroes[5]!.id, revision: null, context });
  await tv.locator('.initiative-display').waitFor();
  const queue = [...roster.slice(5), ...roster.slice(0, 5)];
  assert.deepEqual(await shapes(tv.locator('.initiative-display')), queue);
  assert.deepEqual(await shapes(board), roster);
  await capture(tv, 'combat');

  // At overview scale the TV deliberately hides the captions.
  const grid = { ...defaultGrid, cols: 32, rows: 18, cellPx: 32 };
  const map = await host.app.inject({
    method: 'POST', url: '/api/table/maps',
    headers: { authorization: 'Bearer ' + host.gm, 'content-type': 'application/octet-stream' },
    payload: await sharp({ create: {
      width: grid.cols * grid.cellPx, height: grid.rows * grid.cellPx, channels: 3, background: '#53745e',
    } }).png().toBuffer(),
  });
  assert.equal(map.statusCode, 200);
  view = await send({ type: 'calibrate', context, asset: map.json().id, revision: view.mapRevision!, grid });
  await board.locator('.tag').first().waitFor({ state: 'hidden' });
  assert.deepEqual(await shapes(board), roster);
  await capture(tv, 'overview');

  // Fog removes this emblem from the public view without changing anyone else's class.
  const hidden = view.tokens[4]!;
  const mask = paintFog(undefined, grid, { kind: 'brush', points: [hidden], radius: 0 }, false);
  view = await send({ type: 'fog', context, mask, revision: view.fogRevision!, mapRevision: view.mapRevision! });
  assert(view.preview && !JSON.stringify(view.preview).includes(hidden.id));
  await gm.goto(host.launch());
  await gm.locator('.workspace .piece').first().waitFor();
  const fogged = '.piece[data-id="' + hidden.id + '"]';
  const sheet = phone.getByTestId('table-map');
  await board.locator(fogged).waitFor({ state: 'detached' });
  await sheet.locator(fogged).waitFor({ state: 'detached' });
  assert.equal(await gm.locator('.workspace ' + fogged).count(), 1);
  const visible = roster.filter((_, i) => i !== 4);
  assert.deepEqual(await shapes(gm.locator('.workspace .board')), roster);
  for (const area of [board, sheet.locator('.board')]) {
    assert.deepEqual(await shapes(area), visible);
    assert.equal(await area.locator('.piece:has(.hero-symbol) .figure-side').count(), 7);
  }
  for (const area of [gm.locator('.initiative-gm'), sheet.locator('.initiative-phone')]) {
    assert.deepEqual(await shapes(area), roster.slice(5, 7));
    const bright = await area.locator('.hero-symbol').evaluateAll(icons => icons.every(icon => {
      const style = icon.ownerDocument.defaultView!.getComputedStyle(icon);
      return style.stroke === 'rgb(255, 255, 255)';
    }));
    assert(bright, 'Theme colour replaced a white glyph');
    const complete = await area.locator('.initiative-person strong').evaluateAll(names =>
      names.length === 2 && names.every(name => name.clientWidth > 0 && name.scrollWidth <= name.clientWidth + 1));
    assert(complete, 'Clipped current/next hero name');
  }
  const clear = await sheet.locator('.board .piece:has(.token-health)').evaluate(piece => {
    const icon = piece.querySelector('.hero-symbol')!.getBoundingClientRect();
    const hp = piece.querySelector('.token-health')!.getBoundingClientRect();
    return icon.left >= hp.right || icon.right <= hp.left;
  });
  assert(clear, 'Hero symbol masks the personal HP bar');
  await sheet.locator('.phone').screenshot({ path: resolve(output, 'sheet.png'), animations: 'disabled' });
  await gm.getByTestId('broadcast-preview').click();
  const preview = gm.frameLocator('iframe[data-testid="broadcast-preview-frame"]');
  await preview.locator('.board').waitFor();
  assert.deepEqual(await shapes(preview.locator('.board')), visible);
  assert.equal(await preview.locator(fogged).count(), 0);
  await gm.getByTestId('broadcast-preview-screen').screenshot({ path: resolve(output, 'preview.png') });
  assert.deepEqual(errors, []);
  console.log('✓ GM, preview, TV and mobile sheet agree under fog.', output);
} finally {
  for (const socket of sockets) socket.close();
  await browser.close();
  await host.app.close();
}
