/** Native Chromium input in the sheet's shadow roots, including the targeting dialog. */
import { battlePhone } from './battle-phone.ts';
import { hud } from './hud.ts';
import { strict as assert } from 'node:assert';
import type { Locator } from 'playwright';
import { cols, rows } from '@vtt/shared/table/protocol.ts';
import { rehearseTable } from './party-fixture.ts';

// Measure the visible board, independently of the zoom state in React.
async function frame(map: Locator) {
  return map.locator('.scroller').evaluate(async el => {
    const win = el.ownerDocument.defaultView!;
    await new Promise<void>(done => win.requestAnimationFrame(() => win.requestAnimationFrame(() => done())));
    const box = el.getBoundingClientRect();
    const board = el.querySelector('.board')!.getBoundingClientRect();
    const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
    return {
      cx, cy, width: board.width, height: board.height, viewport: box.width, limit: box.height,
      x: (cx - board.left) / board.width, y: (cy - board.top) / board.height,
      clearTop: parseFloat(win.getComputedStyle(el).scrollPaddingTop), clearBottom: parseFloat(win.getComputedStyle(el).scrollPaddingBottom),
      insetX: parseFloat(win.getComputedStyle(el).paddingLeft), insetY: parseFloat(win.getComputedStyle(el).paddingTop),
      left: el.scrollLeft, top: el.scrollTop, scale: win.visualViewport!.scale,
    };
  });
}

type Frame = Awaited<ReturnType<typeof frame>>;
function focused(f: Frame) {
  // C5 lies near the left edge. Centre the hero on each axis up to the scroll limit.
  assert(f.width / cols >= 48 - .1);
  assert(Math.abs(f.left - (f.insetX + Math.max(0, 2.5 * f.width / cols - f.viewport / 2))) < 2);
  assert(Math.abs(f.top - (f.insetY + 4.5 * f.height / rows - (f.limit + f.clearTop - f.clearBottom) / 2)) < 2);
}

await rehearseTable('pinch-e2e', async ({ gm, sheet, phone, tv, master, display, guest, owner,
  mira, ivar, guard, wolf, leader, capture }) => {
  const map = sheet.getByTestId('table-map');
  const nav = sheet.locator('.bottomnav');
  await hud(sheet, 'sheet');
  await nav.getByRole('button', { name: 'Лист', exact: true }).tap();
  for (const width of [320, 360, 400, 480]) {
    await sheet.setViewportSize({ width, height: 800 });
    for (const label of ['к20 обычно', '▲ Преимущество', '▼ Помеха']) {
      const mode = sheet.getByRole('button', { name: label, exact: true });
      await mode.waitFor();
      const small = await sheet.locator('.topbar button, .bottomnav button').evaluateAll(buttons =>
        buttons.filter(b => {
          const box = b.getBoundingClientRect();
          return box.width < 48 || box.height < 48 || box.left < 0 || box.right > b.ownerDocument.documentElement.clientWidth;
        }).map(b => b.getAttribute('aria-label') ?? b.textContent));
      assert.deepEqual(small, [], 'Small controls at ' + width);
      const title = await sheet.locator('.topbar .title').boundingBox();
      assert(title && title.width >= 48, 'Missing hero label at ' + width);
      await mode.tap();
    }
    if (width === 320) await capture(sheet, 'sheet-controls-320');
  }
  // The toolbar sweep above is outside combat. Leave room for a real horizontal pan.
  await battlePhone(sheet, { width: 640, height: 360 });
  await nav.getByRole('button', { name: 'Бой', exact: true }).tap();
  // Keep one distant target and put a visible opponent next to Ivar.
  const scene = gm.locator('.workspace .board');
  const size = (await scene.boundingBox())!;
  await scene.getByTitle('Дозорный · K5').dragTo(scene, {
    targetPosition: { x: size.width * 3.5 / cols, y: size.height * 5.5 / rows },
  });
  await tv.getByTitle('Дозорный · D6').waitFor();
  await gm.locator('.person').getByText('Мира', { exact: true }).click();
  await gm.getByText('Передать ход', { exact: true }).click();
  await map.getByText('Ваш ход', { exact: true }).waitFor();
  await Promise.all([gm, sheet, phone, tv].map(page => page.locator('.piece.active').and(page.getByTitle('Мира · C5')).waitFor()));
  await map.locator('.scroller').scrollIntoViewIfNeeded();
  const hero = () => master.latest().tokens.find(t => t.id === mira)!;
  const startHero = hero();
  const traffic = () => [owner.sent.length, master.received.length, display.received.length, guest.received.length];
  const before = traffic();
  const cdp = await sheet.context().newCDPSession(sheet);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  async function quiet() {
    assert.deepEqual(traffic(), before, 'Gestures must not send actions, moves, route checks or pings');
    assert.deepEqual(hero(), startHero);
    assert.equal(await map.locator('.route-preview, .spot, [data-testid=signal-ping]').count(), 0);
  }
  async function pan() {
    const f = await frame(map);
    const finger = (dx: number) => [{ id: 1, x: f.cx + 48 - dx, y: f.cy }];
    await touch('touchStart', finger(0));
    for (const dx of [16, 32, 48, 64, 80, 96]) await touch('touchMove', finger(dx));
    // Release at rest, so a native inertial scroll cannot move the next gesture's anchor.
    await sheet.waitForTimeout(180);
    await touch('touchEnd', []);
    const moved = await frame(map);
    assert(moved.left > f.left + 35, 'One finger must still pan the map');
    assert.equal(moved.width, f.width);
    await quiet();
  }
  async function pinch(root: Locator, from: number, to: number, hold = false, offsetY = 0) {
    const f = await frame(root);
    // Use an off-centre midpoint on the movement map. Zooming around the
    // viewport centre instead of between the fingers must fail this check.
    const dx = root === map ? 28 : 0, dy = root === map ? -24 : offsetY;
    const fingers = (radius: number) => [
      { id: 1, x: f.cx + dx - radius, y: f.cy + dy }, { id: 2, x: f.cx + dx + radius, y: f.cy + dy },
    ];
    await touch('touchStart', fingers(from));
    if (hold) await sheet.waitForTimeout(650); // Exceed the board's long-press threshold with both fingers down.
    for (let i = 1; i <= 8; i++) await touch('touchMove', fingers(from + (to - from) * i / 8));
    await touch('touchEnd', []);
    const next = await frame(root);
    assert(Math.abs(next.scale - 1) < .01, 'Only the board may zoom');
    assert(to > from ? next.width > f.width * 1.3 : next.width < f.width * .8, 'Expected a map zoom');
    assert(Math.abs(next.width / cols - next.height / rows) < .1, 'Cells must remain square');
    const x = (f.x + dx / f.width - next.x) * next.width + next.cx - f.cx - dx;
    const y = (f.y + dy / f.height - next.y) * next.height + next.cy - f.cy - dy;
    assert(Math.abs(x) < 3 && Math.abs(y) < 3, 'Pinch anchor moved by ' + x + ', ' + y + ' px');
    await quiet();
  }

  try {
    focused(await frame(map));
    await pan();
    await pinch(map, 40, 64, true);
    await capture(sheet, 'sheet-pinch-640');
    await pan();
    await pinch(map, 64, 40);
    await map.getByRole('button', { name: 'Вся карта' }).tap();
    const overview = await frame(map);
    assert(overview.width <= overview.viewport + 1 && overview.height <= overview.limit + 1);
    assert.equal(overview.left, 0);
    assert.equal(overview.top, 0);
    // Leaving the overview changes the viewport height. Its automatic hero
    // focus must not replace the gesture anchor after the last finger lifts.
    await pinch(map, 20, 65);
    await map.getByRole('button', { name: 'Вся карта' }).tap();
    await map.getByRole('button', { name: 'Приблизить' }).tap();
    focused(await frame(map));
    await capture(sheet, 'sheet-focus-640');
    await quiet();

    // A deliberate tap after the gestures must still choose the correct square.
    const board = await map.locator('.board').boundingBox();
    assert(board);
    await sheet.touchscreen.tap(board.x + 3.5 * board.width / cols, board.y + 4.5 * board.height / rows);
    await map.getByText('Переместить · D5').waitFor();
    await map.getByRole('button', { name: 'Отмена', exact: true }).tap();
    await map.locator('.route-preview').waitFor({ state: 'detached' });
    await quiet();

    // The spell draft has its own scroller inside a second shadow root.
    await hud(sheet, 'spells');
    await sheet.locator('[data-spell=burning-hands]').tap();
    const dialog = sheet.locator('.sheet[role=dialog]');
    const targets = dialog.getByTestId('spell-map');
    await targets.locator('.scroller').scrollIntoViewIfNeeded();
    const selected = targets.locator('.targets [aria-pressed=true]');
    const piece = (id: string) => targets.locator('.piece[data-id="' + id + '"]');
    async function marked(id: string, mode: 'single' | 'area') {
      const mark = piece(id).and(targets.locator(mode === 'single' ? '[data-spell-target=selected]' : '.area-hit'));
      await mark.waitFor();
      const result = await mark.evaluate(el => {
        const frame = el.closest('.scroller')!.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const win = el.ownerDocument.defaultView!;
        const avatar = win.getComputedStyle(el.querySelector('.avatar')!);
        return {
          badge: win.getComputedStyle(el, '::after').content,
          ring: avatar.outlineStyle === 'solid' && parseFloat(avatar.outlineWidth) >= 2,
          visible: box.left >= frame.left - 1 && box.right <= frame.right + 1
            && box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1,
        };
      });
      assert.match(result.badge, /✓/);
      assert(result.ring && result.visible, 'Missing target ring or figure outside the viewport ' + id);
    }
    async function resize(width: number, height: number) {
      const before = await frame(targets);
      await battlePhone(sheet, { width, height });
      await targets.locator('.scroller').scrollIntoViewIfNeeded();
      const after = await frame(targets);
      assert(Math.abs(before.width - after.width) < 1, 'Resizing must preserve the map scale');
      await quiet();
    }
    async function checkHits(ids: string[]) {
      const markedIds = await targets.locator('.piece.area-hit').evaluateAll(items => items.map(el => el.getAttribute('data-id')));
      assert.deepEqual(markedIds.sort(), [...ids].sort());
      for (const id of ids) await marked(id, 'area');
      const html = await targets.locator('.spell-targeting').innerHTML();
      assert(!html.includes(leader.id) && !html.includes(leader.name));
    }
    await pinch(targets, 40, 64);
    assert.equal(await selected.count(), 0);
    await targets.getByTitle('Мира · C5').tap();
    await selected.filter({ hasText: 'Мира' }).waitFor();
    await pinch(targets, 64, 40);
    assert.equal(await selected.count(), 1);
    assert.match(await selected.innerText(), /Мира/);
    await marked(mira, 'single');
    await capture(sheet, 'target-pinch-640');
    const beforeDeselect = await frame(targets);
    await piece(mira).tap();
    assert.equal(await selected.count(), 0);
    assert.equal(await piece(mira).getAttribute('data-spell-target'), 'available');
    assert.equal(await piece(wolf).getAttribute('data-spell-target'), 'distant');
    assert(Math.abs((await frame(targets)).left - beforeDeselect.left) < 2, 'Deselecting a target must not pan the map');
    await targets.getByRole('button', { name: /Волк/ }).tap();
    await marked(wolf, 'single');
    assert.match(await targets.getByTestId('spell-focus').innerText(), /Волк\s*· 50 фт/);
    await capture(sheet, 'target-list-640');
    await resize(844, 390);
    await marked(wolf, 'single');
    await capture(sheet, 'target-list-landscape');
    await resize(640, 360);
    await marked(wolf, 'single');
    await piece(wolf).tap();
    await targets.getByRole('button', { name: /Мира/ }).tap();
    await marked(mira, 'single');
    // Aiming normally starts on the first contact. A second finger should
    // turn that contact into a pinch without changing the cone or its angle.
    await targets.getByRole('button', { name: /Конус/ }).tap();
    const aim = targets.locator('.area-aim');
    await aim.waitFor();
    const info = targets.locator('.aim-controls');
    await info.getByRole('slider').fill('35');
    await info.getByText('Угол 35°').waitFor();
    await checkHits([ivar, guard]);
    await info.getByRole('button', { name: /Увеличить угол/ }).tap();
    await info.getByText('Угол 36°').waitFor();
    await info.getByRole('button', { name: /Уменьшить угол/ }).tap();
    await info.getByText('Угол 35°').waitFor();
    await resize(844, 390);
    await info.getByText('Угол 35°').waitFor();
    await checkHits([ivar, guard]);
    await capture(sheet, 'cone-landscape');
    await resize(640, 360);
    await checkHits([ivar, guard]);
    await info.getByRole('slider').fill('15');
    await checkHits([guard]);
    await targets.locator('.scroller').scrollIntoViewIfNeeded();
    const start = (await aim.boundingBox())!;
    const finger = (y: number) => [{ x: start.x + 2 * start.width / cols, y: start.y + y * start.height / rows, id: 1 }];
    await touch('touchStart', finger(4));
    await touch('touchMove', finger(5));
    await touch('touchMove', finger(6));
    // The preview and the accessible summary must both change before lifting.
    await targets.getByTestId('spell-hits').filter({ hasText: 'Ивар' }).waitFor();
    await checkHits([ivar]);
    await touch('touchEnd', []);
    await checkHits([ivar]);
    await info.getByRole('slider').fill('35');
    await targets.locator('.scroller').scrollIntoViewIfNeeded();
    const initial = await info.innerText();
    // Keep the lower row of targets inside the short spell panel while zooming.
    await pinch(targets, 40, 64, false, 48);
    assert.equal(await info.innerText(), initial);
    await checkHits([ivar, guard]);
    await capture(sheet, 'cone-pinch-640');
    const box = await aim.boundingBox();
    assert(box);
    await sheet.touchscreen.tap(box.x + 4 * box.width / cols, box.y + 5 * box.height / rows);
    await info.getByText('X 4 · Y 5').waitFor();
    await dialog.getByTestId('distance-warning').filter({ hasText: 'Проверьте точку отсчёта' }).waitFor();
    assert(await dialog.getByTestId('sheet-cast').isDisabled(), 'A distant origin must never spend a slot automatically');
    await dialog.getByTestId('aim-resolve').uncheck();
    assert(await dialog.getByTestId('sheet-cast').isEnabled(), 'Allow explicit manual adjudication');
    await dialog.getByTestId('sheet-cast-cancel').tap();
    await dialog.waitFor({ state: 'detached' });
    await quiet();
  } finally {
    await cdp.detach();
  }
}, { burningHands: true });
console.log('Проверены жесты, выбор цели и поворот конуса на горизонтальных экранах без ложного расхода.');
