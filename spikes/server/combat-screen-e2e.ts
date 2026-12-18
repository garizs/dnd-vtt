/** Built /sheet/ on the same in-memory table as the GM, a guest and the TV. */
import { assertBattleMap, battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import type { Locator } from 'playwright';
import { cols, rows } from '@vtt/shared/table/protocol.ts';
import { hud } from './hud.ts';
import { rehearseTable } from './party-fixture.ts';

await rehearseTable('combat-screen-e2e', async ({ gm, sheet, owner, capture }) => {
  const nav = sheet.locator('.bottomnav');
  const tab = (text: string) => nav.getByRole('button', { name: text, exact: true });
  const current = (text: string) => nav.locator('[aria-current=page]').filter({ hasText: text }).waitFor({ state: 'attached' });
  const control = sheet.getByTestId('sheet-open-session');
  const map = sheet.getByTestId('table-map');
  const full = sheet.getByTestId('combat-fullscreen');
  const dock = sheet.locator('.hud-dock');
  const painted = () => full.evaluate(async el => {
    const win = el.ownerDocument.defaultView!;
    await new Promise<void>(done => win.requestAnimationFrame(() => win.requestAnimationFrame(() => done())));
  });
  async function unobstructed(button: Locator) {
    await button.waitFor();
    assert(await button.evaluate(el => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      const root = el.getRootNode() as typeof el.ownerDocument;
      return [top + 4, bottom - 4].every(y => el.contains(root.elementFromPoint((left + right) / 2, y)));
    }), 'Covered control: ' + await button.getAttribute('aria-label'));
  }
  async function start() {
    await gm.locator('.person').getByText('Мира', { exact: true }).click();
    await gm.getByText('Передать ход', { exact: true }).click();
  }
  async function end() {
    await gm.getByTitle('Завершить бой').click();
    await gm.getByRole('dialog', { name: 'Завершить бой' }).getByRole('button', { name: 'Завершить бой', exact: true }).click();
  }

  await assertBattleMap(sheet);
  await hud(sheet, 'sheet');
  await tab('Магия').tap();
  await control.tap();
  await sheet.getByTestId('sheet-show-map').waitFor();
  await capture(sheet, 'session');
  await sheet.getByTestId('sheet-close-session').tap();
  await current('Магия');
  // Do not tear down an in-progress dialog from a GM action.
  await sheet.getByRole('button', { name: 'Кубы', exact: true }).tap();
  const draft = sheet.getByPlaceholder('2к6 + 3');
  await draft.fill('1к6 + 4');
  await start();
  await sheet.getByTestId('sheet-enter').waitFor({ state: 'attached' });
  await current('Магия');
  assert.equal(await draft.inputValue(), '1к6 + 4');
  await sheet.locator('.overlay').getByRole('button', { name: 'Закрыть' }).tap();
  await current('Бой');
  await map.getByText('Ваш ход', { exact: true }).waitFor();
  assert.equal(await sheet.getByTestId('sheet-code').count(), 0);
  assert.equal(await sheet.getByTestId('sheet-disconnect').count(), 0);
  await sheet.getByTestId('hud-resources').locator('.hud-magic').waitFor();
  const actions = owner.sent.length;
  for (const [width, height] of [[568, 320], [640, 360], [844, 390], [932, 430], [800, 360]] as const) {
    await battlePhone(sheet, { width, height });
    await painted();
    await unobstructed(full);
    for (const id of ['hp', 'sheet', 'resources', 'turn', 'attacks', 'abilities', 'spells', 'items', 'reactions', 'more']) {
      await unobstructed(sheet.getByTestId('hud-' + id));
    }
    await unobstructed(map.getByRole('button', { name: 'Завершить ход' }));
    await unobstructed(map.getByTestId('hud-focus'));
    const board = await sheet.locator('.combat-board').boundingBox();
    const surface = await map.locator('.scroller').boundingBox();
    assert(board && surface);
    assert.equal(board.width, width);
    assert.equal(board.height, height);
    assert.deepEqual(board, surface);
    assert(!await nav.isVisible());
    const crowded = await dock.locator('button').evaluateAll(buttons => buttons.filter(b => {
      const r = b.getBoundingClientRect();
      return r.height < 44 || r.width < 44 || b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1;
    }).map(b => b.dataset.testid));
    assert.deepEqual(crowded, [], 'Small or overflowing dock buttons at ' + width);
    await capture(sheet, 'combat-' + width);
    for (const section of ['attacks', 'abilities', 'items', 'spells', 'hp', 'turn', 'reactions', 'more'] as const) {
      await hud(sheet, section);
      await unobstructed(sheet.getByTestId('hud-close'));
      assert.equal(await sheet.locator('.combat-battle').getAttribute('data-panel'), section);
      const panel = sheet.locator('.combat-panel');
      assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1));
      const panelBox = await panel.boundingBox();
      assert(panelBox && panelBox.x >= width * .35);
      if (section === 'turn') await unobstructed(sheet.locator('.session-turn button').first());
      if (section === 'items') await unobstructed(sheet.getByTestId('sheet-interact'));
      if (section === 'spells') await unobstructed(sheet.locator('[data-spell=burning-hands]'));
      if (width === 844 || width === 568) await capture(sheet, section + '-' + width);
    }
    await hud(sheet, 'map');
    await sheet.getByTestId('hud-resources').tap();
    await sheet.locator('.combat-slots').getByText('Ячейки').waitFor();
    await sheet.locator('.overlay').getByRole('button', { name: 'Закрыть' }).tap();
    const rect = await map.locator('.board').boundingBox();
    assert(rect);
    await sheet.touchscreen.tap(rect.x + 3.5 * rect.width / cols, rect.y + 4.5 * rect.height / rows);
    const confirm = map.getByTestId('move-confirm');
    await confirm.filter({ hasText: 'D5' }).waitFor();
    await painted();
    await capture(sheet, 'move-' + width);
    await unobstructed(confirm);
    const path = await map.locator('.scroller').boundingBox();
    assert(path && Math.min(board.y + board.height, path.y + path.height) - Math.max(board.y, path.y) >= 75,
      'The confirmation obscured the route');
    await map.getByRole('button', { name: 'Отмена', exact: true }).tap();
    await dock.waitFor();
  }

  await full.tap();
  await sheet.waitForFunction('document.fullscreenElement === document.documentElement');
  await unobstructed(full);
  await full.tap();
  await sheet.waitForFunction('!document.fullscreenElement');
  await dock.waitFor();

  // A user gesture must enable distraction-free play even on browsers with
  // no system Fullscreen API. Resizing in landscape keeps the same controls.
  await full.evaluate(el => { Object.defineProperty(el.ownerDocument, 'fullscreenEnabled', { value: false, configurable: true }); });
  await full.tap();
  await sheet.locator('.combat-battle.is-expanded').waitFor();
  assert(!await nav.isVisible());
  await capture(sheet, 'expanded-800');
  await battlePhone(sheet, { width: 640, height: 360 });
  await unobstructed(full);
  await full.tap();
  await dock.waitFor();
  await hud(sheet, 'spells');
  await battlePhone(sheet, { width: 844, height: 390 });
  await sheet.locator('.combat-battle[data-panel=spells]').waitFor();
  await hud(sheet, 'sheet');
  await current('Магия');
  await sheet.getByTestId('sheet-enter').tap();
  await dock.waitFor();
  assert.equal(owner.sent.length, actions, 'Resizing, panel browsing or fullscreen sent a game action');
  await end();
  await current('Магия');
  await sheet.locator('[data-testid=sheet-open-session][data-status=connected]').waitFor();
  await control.tap();
  await sheet.getByTestId('sheet-show-map').tap();
  await current('Бой');
  await assertBattleMap(sheet);
  assert.equal(owner.sent.filter(c => c.type === 'join').length, 1);
}, { burningHands: true });
console.log('OK · session outside actions, automatic HUD, touch targets, sheets, landscape resizing and CSS fullscreen');
