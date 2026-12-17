/** Built /sheet/ on the same in-memory table as the GM, a guest and the TV. */
import { strict as assert } from 'node:assert';
import type { Locator } from 'playwright';
import { cols, rows } from '@vtt/shared/table/protocol.ts';
import { rehearseTable } from './party-fixture.ts';

await rehearseTable('combat-screen-e2e', async ({ gm, sheet, owner, capture }) => {
  const nav = sheet.locator('.bottomnav');
  const tab = (text: string) => nav.getByRole('button', { name: text, exact: true });
  const current = (text: string) => nav.locator('[aria-current=page]').filter({ hasText: text }).waitFor();
  const control = sheet.getByTestId('sheet-open-session');
  const map = sheet.getByTestId('table-map');
  const full = sheet.getByTestId('combat-fullscreen');
  const reactions = sheet.locator('.combat-battle .react-head');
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
  await sheet.locator('.combat-balances').getByText('Ячейки').waitFor();
  const actions = owner.sent.length;
  for (const [width, height] of [[320, 568], [360, 800], [844, 390], [640, 360], [800, 360]] as const) {
    await sheet.setViewportSize({ width, height });
    await painted();
    await unobstructed(full);
    await unobstructed(reactions);
    await unobstructed(sheet.locator('.session-turn button').first());
    assert(await sheet.locator('.combat-balances').evaluate(el =>
      el.scrollWidth <= el.clientWidth && el.querySelector('strong')!.getBoundingClientRect().height < 30));
    const board = await sheet.locator('.combat-board').boundingBox();
    const panel = await sheet.locator('.combat-panel').boundingBox();
    assert(board && panel);
    if (width > height) assert(board.x + board.width <= panel.x + 1 && Math.abs(board.y - panel.y) < 2);
    else assert(board.y + board.height <= panel.y + 1);
    assert(panel.height >= 150 && board.height >= 135);
    await capture(sheet, 'combat-' + width);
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
    await sheet.locator('.combat-board').evaluate(el => el.scrollTo(0, 0));
  }

  await full.tap();
  await sheet.waitForFunction('document.fullscreenElement === document.documentElement');
  await unobstructed(full);
  await full.tap();
  await sheet.waitForFunction('!document.fullscreenElement');
  await nav.waitFor();

  // A user gesture must enable distraction-free play even on browsers with
  // no system Fullscreen API. Changing orientation keeps the same controls.
  await full.evaluate(el => { Object.defineProperty(el.ownerDocument, 'fullscreenEnabled', { value: false, configurable: true }); });
  await full.tap();
  await sheet.locator('.combat-battle.is-expanded').waitFor();
  assert(!await nav.isVisible());
  await capture(sheet, 'expanded-800');
  await sheet.setViewportSize({ width: 390, height: 844 });
  await unobstructed(full);
  await full.tap();
  await nav.waitFor();
  assert.equal(owner.sent.length, actions, 'Rotation or fullscreen sent a game action');
  await end();
  await current('Магия');
  await sheet.locator('[data-testid=sheet-open-session][data-status=connected]').waitFor();
  await control.tap();
  await sheet.getByTestId('sheet-show-map').tap();
  await current('Бой');
  await map.waitFor();
  assert.equal(owner.sent.filter(c => c.type === 'join').length, 1);
});
console.log('OK · session outside actions, automatic combat and return, portrait, landscape and CSS fullscreen');
