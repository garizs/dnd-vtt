import { battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import { cols, coord, rows, type Camera, type Cell } from '@vtt/shared/table/protocol.ts';
import { tapCell } from './actions-e2e.ts';
import { rehearseTable } from './party-fixture.ts';

async function centre(page: Page, at: Cell) {
  const box = await page.locator('.board').boundingBox();
  assert(box);
  return { x: box.x + box.width * (at.x + .5) / cols, y: box.y + box.height * (at.y + .5) / rows };
}

// Chromium's native touch stream exercises scrolling and pointer cancellation in both maps.
async function hold(page: Page, at: Cell, swipe = false) {
  await page.locator('.scroller').scrollIntoViewIfNeeded();
  const session = await page.context().newCDPSession(page);
  const { x, y } = await centre(page, at);
  try {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    if (swipe) {
      for (const dx of [24, 48, 72]) {
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - dx, y }] });
      }
    }
    await page.waitForTimeout(650); // Hold past the 550 ms threshold even after scrolling.
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await session.detach();
  }
}

// Measure the actual viewport, not just the camera reported by the server.
async function frame(page: Page) {
  return page.locator('.camera-stage').evaluate(stage => {
    const viewport = stage.getBoundingClientRect();
    const board = stage.querySelector('.board')!.getBoundingClientRect();
    const cx = viewport.x + viewport.width / 2, cy = viewport.y + viewport.height / 2;
    return {
      cx, cy, width: board.width, height: board.height,
      x: (cx - board.x) / board.width, y: (cy - board.y) / board.height,
    };
  });
}

async function checkFrame(page: Page, base: number, { x, y, zoom }: Camera) {
  const stage = await page.locator('.camera-stage').elementHandle();
  await page.waitForFunction(({ stage, width }) =>
    Math.abs(stage.querySelector('.board')!.getBoundingClientRect().width - width) < 1, { stage, width: base * zoom });
  const actual = await frame(page);
  assert(Math.abs(actual.x - x) * actual.width < 2, 'Horizontal centre');
  assert(Math.abs(actual.y - y) * actual.height < 2, 'Vertical centre');
}

await rehearseTable('map-tools-e2e', async ({
  gm, tv, sheet, phone, master, display, owner, guest, mira, ivar, leader, capture,
}) => {
  const pages = [gm, tv, sheet, phone];
  const clients = [master, display, owner, guest];
  const full = { x: .5, y: .5, zoom: 1 };
  const base = (await frame(gm)).width;
  const screen = (await frame(tv)).width;
  const reset = gm.getByTestId('camera-reset');
  const send = gm.getByTestId('camera-send');
  assert(await reset.isDisabled() && await send.isDisabled());
  await gm.getByTestId('camera-in').click();
  await gm.getByTestId('camera-out').click();
  await checkFrame(gm, base, full);
  await gm.getByTestId('camera-in').click();
  await gm.getByTestId('camera-in').click();
  await checkFrame(gm, base, { ...full, zoom: 2.25 });
  const before = await frame(gm);
  await gm.getByTestId('camera-pan').click();
  await gm.mouse.move(before.cx, before.cy);
  await gm.mouse.down();
  await gm.mouse.move(before.cx + 80, before.cy - 40, { steps: 8 });
  const held = await frame(gm);
  assert(Math.abs(held.x - (.5 - 80 / before.width)) * before.width < 2, 'Map must move before release');
  await gm.mouse.up();
  await gm.getByTestId('camera-pan').click();
  const target = { x: .5 - 80 / before.width, y: .5 + 40 / before.height, zoom: 2.25 };
  await checkFrame(gm, base, target);
  await checkFrame(tv, screen, full);
  assert(!master.sent.some(c => c.type === 'camera' || c.type === 'move' || c.type === 'signal'));
  await send.click();
  await checkFrame(tv, screen, target);
  await reset.and(gm.locator(':enabled:not([aria-disabled=true])')).waitFor();
  const shared = display.latest().camera;
  assert(shared && shared.zoom === target.zoom);
  assert.deepEqual(master.latest().camera, shared);
  await capture(gm, 'gm-zoom');
  await capture(tv, 'tv-zoom');
  await gm.getByTestId('camera-fit').click();
  await checkFrame(gm, base, full);
  await checkFrame(tv, screen, target);
  await tv.reload();
  await checkFrame(tv, screen, target);
  await gm.getByTestId('camera-in').click();
  await reset.click();
  await checkFrame(tv, screen, full);
  await checkFrame(gm, base, { ...full, zoom: 1.5 });
  assert.equal(display.latest().camera, undefined);
  await gm.getByTestId('camera-fit').click();
  await checkFrame(gm, base, full);

  // A long press on an unrevealed actor is private. A drag still moves just one token.
  async function pointAtToken(name: string, at: Cell) {
    await gm.getByTitle(name + ' · ' + coord(at)).hover();
    await gm.mouse.down();
    await gm.waitForTimeout(650);
    await gm.mouse.up();
  }
  await pointAtToken(leader.name, leader);
  for (const [x, next] of [[10, 9], [9, 10]] as const) {
    const to = await centre(gm, { x: next, y: 4 });
    await gm.getByTitle('Дозорный · ' + coord({ x, y: 4 })).hover();
    await gm.mouse.down();
    await gm.mouse.move(to.x, to.y, { steps: 6 });
    await gm.mouse.up();
    const title = 'Дозорный · ' + coord({ x: next, y: 4 });
    await Promise.all([gm.getByTitle(title).waitFor(), tv.getByTitle(title).waitFor()]);
  }
  assert(!master.sent.some(c => c.type === 'signal'));
  assert.equal(master.sent.filter(c => c.type === 'move').length, 2);
  assert(clients.every(c => c.views.every(v => !v.signal)));

  // Use a screen narrower than the enlarged board for the touch-scroll check.
  await battlePhone(phone, { width: 640, height: 360 });
  const viewport = phone.locator('.scroller');
  const scroll = await viewport.evaluate(el => el.scrollLeft);
  await hold(phone, { x: 4, y: 4 }, true);
  assert(await viewport.evaluate(el => el.scrollLeft) > scroll);
  assert(!guest.sent.some(c => c.type === 'signal' || c.type === 'move'));
  await battlePhone(phone, { width: 800, height: 360 });
  for (const page of [sheet, phone]) {
    await page.getByRole('button', { name: 'Вся карта' }).tap();
    await page.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
  }

  const original = master.latest().tokens;
  async function sharedSignal(points: Cell[], text: string, from?: string) {
    const testId = points.length === 1 ? 'signal-ping' : 'signal-route';
    await Promise.all(pages.map(async page => {
      const layer = page.getByTestId(testId);
      await layer.getByText(text, { exact: true }).waitFor();
      const arrow = layer.getByTestId('signal-arrow');
      if (points.length === 1) {
        const box = await arrow.boundingBox();
        assert(box && box.width >= (page === tv ? 32 : 20) && box.height >= 20, 'Expected a visible ping arrow');
        const size = await layer.locator('.signal-label').evaluate(el =>
          parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).fontSize));
        assert(size >= (page === tv ? 32 : 12), 'Ping caption is too small');
      } else assert.equal(await arrow.count(), 0);
    }));
    const signal = master.latest().signal;
    assert(signal?.id);
    assert.equal(signal.from, from);
    assert.deepEqual(signal.points, points);
    for (const client of clients) assert.deepEqual(client.latest().signal, signal);
  }
  async function expired(testId: string, start: number, duration: number) {
    await Promise.all(pages.map(page => page.getByTestId(testId).waitFor({ state: 'detached', timeout: duration + 3000 })));
    assert(clients.every(c => !c.latest().signal));
    assert(Date.now() - start >= duration - 100, testId + ' disappeared too soon');
  }

  const guard = { x: 10, y: 4 };
  await pointAtToken('Дозорный', guard);
  await sharedSignal([guard], 'Мастер · ' + coord(guard));
  // The same native gesture works inside the character sheet and in /play.
  const a = { x: 4, y: 3 }, b = { x: 7, y: 3 }, c = { x: 9, y: 5 };
  await hold(sheet, a);
  await sharedSignal([a], 'Мира · ' + coord(a), mira);
  await capture(sheet, 'sheet-ping-800');
  const pingStart = Date.now();
  await hold(phone, b);
  await sharedSignal([b], 'Ивар · ' + coord(b), ivar);
  await capture(tv, 'tv-ping');
  for (const page of [sheet, phone]) {
    assert.equal(await page.locator('.board .spot').count(), 0, 'A ping must not select a destination');
  }
  await expired('signal-ping', pingStart, 4000);

  // PHB 2014 p. 192. Three horizontal steps and two diagonals total five squares.
  const click = async (point: Cell) => {
    const { x, y } = await centre(gm, point);
    await gm.mouse.click(x, y);
  };
  const route = [a, b, c];
  const previous = master.sent.length;
  await gm.keyboard.press('r');
  await gm.getByTestId('ruler-panel').waitFor();
  await click(a);
  assert(await gm.getByTestId('ruler-send').isDisabled());
  await click(b);
  await click(c);
  await gm.getByTestId('ruler-draft').waitFor();
  assert.equal(await gm.getByTestId('ruler-distance').innerText(), '25 фт');
  await gm.keyboard.press('Control+z');
  assert.equal(await gm.getByTestId('ruler-distance').innerText(), '15 фт');
  await gm.getByTestId('ruler-clear').click();
  assert.equal(await gm.getByTestId('ruler-draft').count(), 0);
  await gm.getByTestId('ruler-close').click();
  assert.equal(master.sent.length, previous, 'The GM draft or local undo reached the server');
  assert(clients.every(client => !client.latest().signal));

  await sheet.getByTestId('ruler-open').tap();
  await sheet.locator('.board').scrollIntoViewIfNeeded();
  await tapCell(sheet, a.x, a.y);
  await tapCell(sheet, b.x, b.y);
  assert.equal(await sheet.getByTestId('ruler-distance').innerText(), '15 фт');
  await sheet.getByTestId('ruler-close').tap();
  const start = guest.sent.length;
  await phone.getByTestId('ruler-open').tap();
  await phone.locator('.board').scrollIntoViewIfNeeded();
  for (const point of route) await tapCell(phone, point.x, point.y);
  await phone.getByTestId('ruler-undo').tap();
  assert.equal(await phone.getByTestId('ruler-distance').innerText(), '15 фт');
  await tapCell(phone, c.x, c.y);
  assert.equal(await phone.getByTestId('ruler-distance').innerText(), '25 фт');
  await phone.getByTestId('ruler-draft').waitFor();
  await capture(phone, 'phone-ruler-800');
  assert.equal(guest.sent.length, start);
  for (const page of [gm, tv, sheet]) {
    assert.equal(await page.getByTestId('ruler-draft').count(), 0);
    assert.equal(await page.getByTestId('signal-route').count(), 0);
  }
  const routeStart = Date.now();
  await phone.getByTestId('ruler-send').tap();
  await sharedSignal(route, 'Ивар · 25 фт', ivar);
  await phone.getByTestId('ruler-draft').waitFor({ state: 'detached' });
  await capture(gm, 'gm-route');
  await capture(tv, 'tv-route');
  await capture(sheet, 'sheet-route-800');
  await expired('signal-route', routeStart, 10000);

  assert.deepEqual(master.latest().tokens, original);
  assert.equal(master.sent.filter(c => c.type === 'move').length, 2);
  assert.equal(master.sent.filter(c => c.type === 'camera').length, 2);
  // Follow must respond to projected turns without sending the GM's map position.
  const follow = gm.getByTestId('camera-follow');
  await follow.click();
  await follow.and(gm.locator('[aria-pressed=true]')).waitFor();
  await checkFrame(tv, screen, full);
  const followCamera = { ...full, zoom: 2, follow: true };
  assert.deepEqual(display.latest().camera, followCamera);
  for (const name of ['Дозорный', 'Ивар']) {
    if (!await gm.locator('.chosen .person').getByText(name, { exact: true }).count()) {
      await gm.locator('.person').getByText(name, { exact: true }).click();
    }
    await gm.getByText('Передать ход', { exact: true }).click();
    await tv.locator('[data-initiative-role=current]').getByText(name).waitFor();
    const at = original.find(t => t.name === name)!;
    const verify = async () => {
      const stage = await tv.locator('.camera-stage').elementHandle();
      await tv.waitForFunction(({ stage, x, y, ratio }) => {
        const viewport = stage.getBoundingClientRect();
        const board = stage.querySelector('.board')!.getBoundingClientRect();
        const bounded = (pos: number, size: number, frame: number) =>
          Math.min(size - frame / 2, Math.max(frame / 2, size * pos));
        return Math.abs(board.width - 2 * Math.min(viewport.width, viewport.height * ratio)) < 2 &&
          Math.abs(viewport.x + viewport.width / 2 - board.x - bounded(x, board.width, viewport.width)) < 2 &&
          Math.abs(viewport.y + viewport.height / 2 - board.y - bounded(y, board.height, viewport.height)) < 2;
      }, { stage, x: (at.x + .5) / cols, y: (at.y + .5) / rows, ratio: cols / rows }, { timeout: 3500 });
    };
    await verify();
    assert.deepEqual(display.latest().camera, followCamera);
    if (name === 'Дозорный') {
      await tv.reload();
      await verify();
      await capture(tv, 'tv-follow');
    }
  }
  await follow.click();
  await follow.and(gm.locator('[aria-pressed=false]')).waitFor();
  await reset.and(gm.locator(':disabled, [aria-disabled=true]')).waitFor();
  await tv.waitForFunction(stage => stage.scrollWidth === stage.clientWidth && stage.scrollHeight === stage.clientHeight,
    await tv.locator('.camera-stage').elementHandle());
  assert.equal(display.latest().camera, undefined);
  assert.equal(master.sent.filter(c => c.type === 'camera').length, 4);
  assert.deepEqual(master.sent.filter(c => c.type === 'signal').map(c => c.points), [[guard]]);
  assert.deepEqual(owner.sent.filter(c => c.type === 'signal').map(c => c.points), [[a]]);
  assert.deepEqual(guest.sent.filter(c => c.type === 'signal').map(c => c.points), [[b], route]);
  for (const client of [owner, guest]) {
    assert(client.views.every(v => !v.camera && v.cameraRevision == null));
    assert(!client.sent.some(c => c.type === 'move'));
  }
  assert(display.views.every(v => v.cameraRevision == null));
});
console.log('Камеры, пинги, линейка и исчезновение маршрута проверены на четырёх экранах.');
