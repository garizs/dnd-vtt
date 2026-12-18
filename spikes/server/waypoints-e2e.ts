import { battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import { cols, coord, rows, type Cell } from '@vtt/shared/table/protocol.ts';
import { tapCell } from './actions-e2e.ts';
import { rehearseTable } from './party-fixture.ts';

await rehearseTable('waypoints-e2e', async ({
  gm, tv, phone, sheet, master, display, guest, owner, mira, ivar, guard, capture,
}) => {
  const pages = [gm, tv, phone, sheet];
  const frames = () => [master, display, guest, owner].map(client => client.received.length);
  const movement = (id: string) => master.latest().tokens.find(t => t.id === id)!.movement!;
  const position = (title: string) => Promise.all(pages.map(page => page.getByTitle(title).waitFor()));
  const checks = () => owner.sent.filter(c => c.type === 'checkRoute');
  const point = (x: number, y: number): Cell => ({ x, y });
  const add = (page: Page) => page.getByTestId('waypoint-add');
  const confirm = (page: Page) => page.getByTestId('move-confirm');
  const risk = (page: Page) => page.getByTestId('move-risk');
  async function checkControls(page: Page) {
    const { width, height } = page.viewportSize()!;
    const dock = page.locator('.hud-dock');
    if (page === sheet) assert.equal(await dock.count(), 1);
    const bottom = page === sheet && await dock.isVisible() ? (await dock.boundingBox())!.y : height;
    const buttons = page.locator('.route-preview button');
    assert.equal(await buttons.count(), 4);
    for (const button of await buttons.all()) {
      if (await button.isEnabled()) await button.tap({ trial: true });
    }
    assert(await buttons.evaluateAll((items, bounds) => items.every(item => {
      const box = item.getBoundingClientRect();
      return box.width >= 48 && box.height >= 48 && box.left >= 0 && box.top >= 0 &&
        box.right <= bounds.width && box.bottom <= bounds.bottom;
    }), { width, bottom }), 'Route controls must fit above the bottom bars');
  }
  async function choose(page: Page, at: Cell) {
    if (page === gm) {
      const box = await gm.locator('.board').boundingBox();
      assert(box);
      await gm.mouse.click(box.x + (at.x + .5) * box.width / cols, box.y + (at.y + .5) * box.height / rows);
    } else {
      await page.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
      await tapCell(page, at.x, at.y);
    }
    await page.locator('.route-preview strong').filter({ hasText: '→ ' + coord(at) }).waitFor();
  }
  async function passTo(name: string, player: Page) {
    await gm.locator('.person').getByText(name, { exact: true }).click();
    await gm.getByText('Передать ход', { exact: true }).click();
    await tv.locator('[data-initiative-role=current]').getByText(name).waitFor();
    await player.getByText('Ваш ход', { exact: true }).waitFor();
    await Promise.all(pages.map(page => page.locator('.board .piece.active').filter({ hasText: name }).waitFor()));
  }
  async function rules(value: 'alternating' | 'warn' | 'off') {
    await gm.getByTestId('terrain-open').click();
    if (value === 'alternating') {
      const alternating = gm.getByTestId('terrain-alternating');
      await alternating.click();
      await alternating.and(gm.locator(':checked')).waitFor();
    } else {
      const strictness = gm.getByTestId('terrain-strictness');
      await strictness.selectOption(value);
      await strictness.locator('option[value="' + value + '"]:checked').waitFor({ state: 'attached' });
    }
    await gm.keyboard.press('Escape');
    await gm.getByTestId('terrain-editor').waitFor({ state: 'detached' });
  }

  // Start outside K5's reach. Going straight to I5 is safe, going via J5
  // leaves reach on the last step (PHB 2014 pp. 192, 195).
  for (const page of [sheet, phone]) await page.getByRole('button', { name: 'Вся карта' }).tap();
  await choose(sheet, point(7, 4));
  await confirm(sheet).tap();
  await position('Мира · H5');
  await choose(phone, point(7, 6));
  await confirm(phone).tap();
  await position('Ивар · H7');
  await rules('alternating');
  await passTo('Мира', sheet);
  assert(owner.latest().alternating && !owner.latest().riskyCells?.includes('I5'));
  const before = frames();
  const start = owner.sent.length;
  async function detour() {
    await choose(sheet, point(9, 4));
    await add(sheet).tap();
    await sheet.getByText('Выберите следующую клетку').waitFor();
    await sheet.getByText('Переместить · J5').waitFor();
    assert(await add(sheet).isDisabled());
    assert.equal(await risk(sheet).count(), 0);
    await choose(sheet, point(8, 4));
    await risk(sheet).waitFor();
    await sheet.getByText('Останется 15 фт').waitFor();
  }
  await battlePhone(sheet, { width: 568, height: 320 });
  await detour();
  await checkControls(sheet);
  await capture(sheet, 'sheet-detour-risk-568');
  await sheet.getByTestId('waypoint-undo').tap();
  await sheet.getByText('Останется 25 фт').waitFor();
  assert.equal(await risk(sheet).count(), 0);
  await battlePhone(sheet, { width: 800, height: 360 });
  await detour();
  assert.deepEqual(checks().map(c => coord(c.at)), ['J5', 'I5', 'J5', 'I5']);
  assert(owner.sent.slice(start).every(c => c.type === 'checkRoute'));
  const preview = checks().at(-1)!.preview;
  assert.deepEqual(preview.path.map(coord), ['H5', 'I5', 'J5', 'I5']);
  assert.deepEqual(frames().slice(0, 3), before.slice(0, 3), 'Draft checks must reply only to the owner');
  for (const page of [gm, tv, phone]) assert.equal(await page.locator('.board .path text').count(), 0);
  await capture(sheet, 'sheet-detour-risk-800');
  await confirm(sheet).tap();
  await sheet.getByTestId('move-pending').waitFor();
  await gm.getByText('Выход J5 → I5').waitFor();
  const move = owner.sent.filter(c => c.type === 'move').at(-1)!;
  assert.deepEqual(move.preview, { ...preview, risk: true });
  assert.deepEqual(move.waypoints, [point(9, 4)]);
  assert.deepEqual(master.latest().pendingMove?.waypoints, move.waypoints);
  assert.equal(master.latest().pendingMove?.exits?.[0]?.id, guard);
  assert.equal(movement(mira).spent, 0);
  await position('Мира · H5');
  await gm.getByTestId('move-resolve').click();
  await position('Мира · I5');
  assert.equal(movement(mira).spent, 15);
  assert(!owner.views.some(v => v.pendingMove?.exits));

  // DMG 2014 pp. 251–252. Two separate confirmations still share diagonal parity.
  for (const [at, spent] of [[point(7, 3), 20], [point(6, 2), 30]] as const) {
    await choose(sheet, at);
    await confirm(sheet).tap();
    await position('Мира · ' + coord(at));
    assert.equal(movement(mira).spent, spent);
    assert.equal(!!movement(mira).odd, spent === 20);
  }
  await choose(sheet, point(5, 2));
  await sheet.getByText('Не хватает 5 фт').waitFor();
  assert.equal(await confirm(sheet).count(), 0);
  await rules('warn');
  await sheet.getByText('Идти сверх лимита').tap();
  await position('Мира · F3');
  assert.deepEqual(checks().at(-1)?.waypoints, []);
  assert(owner.sent.filter(c => c.type === 'move').at(-1)?.confirmRange);
  assert.equal(movement(mira).spent, 35);

  await passTo('Ивар', phone);
  const gmDraft = frames();
  await choose(gm, point(7, 7));
  await add(gm).click();
  await choose(gm, point(6, 7));
  await gm.locator('.route-preview').getByText('Останется 20 фт').waitFor();
  assert.deepEqual(frames(), gmDraft);
  await capture(gm, 'gm-route-1366');
  await confirm(gm).click();
  await position('Ивар · G8');
  assert.deepEqual(master.sent.filter(c => c.type === 'move').at(-1)?.waypoints, [point(7, 7)]);
  assert(!master.sent.some(c => c.type === 'checkRoute'));
  assert.equal(movement(ivar).spent, 10);

  // Switching rules with the draft open must replace the old warning, and
  // approval still sends the complete route even when checks are disabled.
  await battlePhone(phone, { width: 568, height: 320 });
  await choose(phone, point(9, 5));
  await add(phone).tap();
  await phone.getByText('Переместить · J6').waitFor();
  await choose(phone, point(7, 5));
  await risk(phone).waitFor();
  await phone.getByText('Идти сверх лимита').waitFor();
  await checkControls(phone);
  await capture(phone, 'phone-detour-warning-568');
  await rules('off');
  await phone.getByText('Переместить · H6').waitFor();
  assert.equal(await risk(phone).count(), 0);
  await confirm(phone).tap();
  await position('Ивар · H6');
  const final = guest.sent.filter(c => c.type === 'move').at(-1)!;
  assert.deepEqual(final.waypoints, [point(9, 5)]);
  assert(!final.preview?.risk && !final.confirmRange);
  assert.equal(movement(ivar).spent, 40);
  assert(!master.latest().pendingMove);
  for (const other of [display, guest]) assert(!JSON.stringify(other.received).includes('"waypoints"'));
});
console.log('Проверены точки пути, угроза на обходе, подтверждение мастера и смена правил.');
