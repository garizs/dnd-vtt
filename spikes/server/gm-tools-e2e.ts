/** Run against the built app. One GM laptop, a separate TV, a sheet and a guest phone. */
import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import type { FrameLocator, Locator, Page } from 'playwright';
import { tapCell } from './actions-e2e.ts';
import { rehearseTable } from './party-fixture.ts';
import { WEB_DIST } from './paths.ts';

async function bounds(item: Locator) {
  await item.waitFor();
  const box = await item.boundingBox();
  assert(box && box.width > 0 && box.height > 0 && box.x >= 0 && box.y >= 0 &&
    box.x + box.width <= 1366.5 && box.y + box.height <= 768.5, item + ' ' + JSON.stringify(box));
  return box;
}

await rehearseTable('gm-tools-e2e', async ({
  gm, tv, sheet, phone, master, display, owner, guest, mira, ivar, wolf, leader, capture,
}) => {
  const control = (name: string) => gm.getByTestId(name);
  const key = (name: string) => gm.keyboard.press(name);
  const workspace = gm.locator('.workspace');
  const piece = (id: string) => workspace.locator('.piece[data-id="' + id + '"]');
  const menu = control('token-menu');
  const action = (name: string) => control('token-menu-' + name);
  const pin = control('broadcast-pin');
  const panel = control('broadcast-mini');
  const mini = control('broadcast-mini-frame').contentFrame();
  const large = control('broadcast-preview-frame').contentFrame();
  const dialog = control('broadcast-dialog');
  const feed = control('session-feed-open');
  const latest = control('session-feed-latest');
  const observers = [display, owner, guest];
  const messages = () => observers.map(client => client.received.length);
  const initial = master.latest().locationName!;
  const draft = 'Черновик башни за перевалом';

  async function layout() {
    const frame = await bounds(panel);
    for (const part of [gm.locator('.gm > .top'), gm.locator('.gm > .panel'), workspace]) {
      const box = await bounds(part);
      assert(frame.x + frame.width <= box.x + .5 || frame.x >= box.x + box.width - .5 ||
        frame.y + frame.height <= box.y + .5 || frame.y >= box.y + box.height - .5, 'Мини-ТВ перекрывает ' + part);
    }
    for (const item of [pin, control('broadcast-curtain'), control('broadcast-mini-move'),
      control('broadcast-mini-open'), control('broadcast-mini-close'), feed]) {
      await bounds(item);
      assert(await item.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(el.ownerDocument.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), 'Перекрыта кнопка ' + item);
    }
    assert.equal(await gm.locator('html').evaluate(el => el.scrollHeight), 768);
    assert.equal(master.latest().displays, 1);
    assert.equal(gm.context().pages().length, 1);
  }
  async function publicMap(screen: FrameLocator | Page, at: string, active = true) {
    await screen.getByTitle('Ивар · ' + at).waitFor();
    await screen.locator('.piece[data-id="' + wolf + '"]').waitFor({ state: active ? 'visible' : 'detached' });
    assert.equal(await screen.locator('.piece[data-id="' + leader.id + '"], .token-locked').count(), 0);
    assert.equal(await screen.getByText(leader.name, { exact: false }).count(), 0);
    assert.equal(await screen.getByTestId('session-feed-open').count(), 0);
  }
  async function openMenu(id: string) {
    await piece(id).click({ button: 'right' });
    await bounds(menu);
  }
  async function closePreview() {
    assert.equal(await control('broadcast-mini-frame').count(), 0);
    await key('Escape');
    await dialog.waitFor({ state: 'detached' });
    await control('broadcast-mini-frame').waitFor();
  }

  // Pinning and docking reserve space in the sidebar. No additional display connects.
  assert.deepEqual(gm.viewportSize(), { width: 1366, height: 768 });
  const original = await bounds(workspace);
  const before = master.sent.length;
  assert.equal(await latest.count(), 0);
  assert.equal(await control('broadcast-mini-frame').count(), 0);
  await pin.click();
  await publicMap(mini, 'C6');
  assert.equal(await pin.getAttribute('aria-pressed'), 'true');
  await layout();
  assert.deepEqual(await bounds(workspace), original);
  const firstPosition = await panel.getAttribute('data-position');
  await control('broadcast-mini-move').click();
  await layout();
  assert.deepEqual(new Set([firstPosition, await panel.getAttribute('data-position')]), new Set(['top', 'bottom']));
  assert.deepEqual(await bounds(workspace), original);
  await capture(gm, 'mini-1366');

  // Escape restores focus, an outside click over an empty cell dismisses only the menu.
  await openMenu(wolf);
  await capture(gm, 'menu-1366');
  await key('End');
  await menu.getByRole('menuitem').last().and(gm.locator(':focus')).waitFor();
  await key('Escape');
  await piece(wolf).and(gm.locator(':focus')).waitFor();
  await key('Shift+F10');
  await bounds(menu);
  const board = await bounds(workspace.locator('.board'));
  await gm.mouse.click(board.x + 10, board.y + 10);
  await menu.waitFor({ state: 'detached' });
  await gm.mouse.click(board.x + 10, board.y + 10, { button: 'right' });
  assert.equal(await menu.count(), 0);
  assert.equal(await workspace.locator('.spot, .path').count(), 0);
  await gm.locator('.row[data-token-id="' + wolf + '"] .person').click({ button: 'right' });
  await bounds(menu);
  await action('size').click();
  await control('figure-size').and(gm.locator(':focus')).waitFor();
  await key('KeyG');
  assert.equal(await dialog.count(), 0);
  await key('Escape');
  await control('figure-size').waitFor({ state: 'detached' });
  await openMenu(leader.id);
  assert.equal(await action('turn').count(), 0);
  await key('Escape');
  await key('KeyG');
  await publicMap(large, 'C6');
  await closePreview();
  await openMenu(mira);
  await action('owner').click();
  await gm.locator('.recovery-transfer .recovery-hero').filter({ hasText: 'Мира' }).waitFor();
  await key('Escape');
  await openMenu(ivar);
  await action('lobby').click();
  await gm.locator('.lobby-row[data-id="' + ivar + '"]:focus').waitFor();
  await key('Escape');
  await gm.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.deepEqual(master.sent.slice(before), []);

  // The previous selection must never become the target of the next command.
  for (const [operation, hp] of [['damage', 14], ['heal', 17]] as const) {
    await piece(mira).press('Shift+F10');
    await menu.waitFor();
    assert.equal(await action('visibility').count(), 0);
    await action(operation).press('Enter');
    await control('health-dialog').filter({ hasText: 'Мира' }).waitFor();
    assert.equal(await control('health-kind-' + operation).getAttribute('aria-pressed'), 'true');
    await control('health-amount').press('KeyG');
    assert.equal(await dialog.count(), 0);
    await control('health-amount').fill('3');
    await control('health-apply').click();
    await control('health-dialog').waitFor({ state: 'detached' });
    assert.equal(master.latest().tokens.find(t => t.id === mira)?.health?.current, hp);
  }
  await openMenu(wolf);
  await action('conditions').click();
  const editor = gm.locator('.speed-editor').filter({ hasText: 'Волк' });
  await editor.getByTestId('condition-grappled').check();
  await editor.getByTestId('speed-save').click();
  await editor.waitFor({ state: 'detached' });
  assert(master.latest().tokens.find(t => t.id === wolf)?.movement?.conditions?.grappled);
  assert.deepEqual(master.sent.slice(before).map(c => c.type), ['health', 'health', 'action']);
  for (const hidden of [true, false]) {
    await openMenu(wolf);
    assert.equal(await action('turn').count(), hidden ? 1 : 0);
    await action('visibility').click();
    for (const screen of [tv, mini]) {
      await screen.locator('.piece[data-id="' + wolf + '"]').waitFor({ state: hidden ? 'detached' : 'visible' });
      assert.equal(await screen.locator('.piece .condition-ring').count(), 0);
    }
    assert.equal(!!master.latest().tokens.find(t => t.id === wolf)?.hidden, hidden);
  }

  // While the GM prepares another scene, only the live projection follows the guest phone.
  await control('locations-open').click();
  await control('location-new').click();
  const name = control('location-name-input');
  await name.pressSequentially('gfh123');
  assert.equal(await name.inputValue(), 'gfh123');
  assert.equal(await dialog.count(), 0);
  await name.fill(draft);
  await control('location-save').click();
  await control('location-name').filter({ hasText: draft }).waitFor();
  assert.notEqual(master.latest().locationId, master.latest().activeId);
  await openMenu(mira);
  for (const item of ['damage', 'heal', 'conditions', 'owner', 'lobby']) {
    assert(await action(item).isDisabled(), item);
  }
  await key('Escape');
  await phone.getByRole('button', { name: 'Вся карта' }).tap();
  await phone.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
  await tapCell(phone, 4, 5);
  await phone.getByTestId('move-confirm').filter({ hasText: 'E6' }).tap();
  for (const screen of [tv, mini]) await publicMap(screen, 'E6');
  assert.equal(await piece(ivar).getAttribute('title'), 'Ивар · C6 · Союзники');
  await capture(gm, 'private-location-1366');
  await key('KeyG');
  await publicMap(large, 'C6', false);
  assert.equal(await dialog.getAttribute('data-mode'), 'draft');
  await control('broadcast-preview-live').click();
  await publicMap(large, 'E6');
  assert.equal(await dialog.getAttribute('data-mode'), 'live');
  await closePreview();

  await control('broadcast-curtain').click();
  for (const screen of [tv, mini]) {
    await screen.getByTestId('intermission').waitFor();
    assert.equal(await screen.locator('.board').count(), 0);
  }
  await control('broadcast-mini-open').click();
  await large.getByTestId('intermission').waitFor();
  assert.equal(await dialog.getAttribute('data-mode'), 'live');
  await control('broadcast-preview-draft').click();
  await publicMap(large, 'C6', false);
  await closePreview();
  await mini.getByTestId('intermission').waitFor();
  await capture(gm, 'curtain-1366');
  await control('broadcast-curtain').click();
  for (const screen of [tv, mini]) await publicMap(screen, 'E6');
  await control('locations-open').click();
  await control('location-row').filter({ hasText: initial }).getByTestId('location-prepare').click();
  await control('location-name').filter({ hasText: initial }).waitFor();
  await key('Escape');
  await control('locations-dialog').waitFor({ state: 'detached' });
  assert.equal(await latest.count(), 0);

  // A handout replaces the whole camera; closing it restores the live scene.
  await control('presentation-open').click();
  await control('presentation-file').setInputFiles(resolve(WEB_DIST, 'icon-512.png'));
  await control('presentation-preview-image').waitFor();
  await control('presentation-submit').click();
  for (const screen of [tv, mini]) {
    await screen.getByTestId('presentation-image').waitFor();
    assert.equal(await screen.locator('.board').count(), 0);
  }
  await control('presentation-clear').click();
  for (const screen of [tv, mini]) await publicMap(screen, 'E6');

  for (const [id, actor] of [[mira, 'Мира'], [ivar, 'Ивар']] as const) {
    await openMenu(id);
    await action('turn').click();
    await latest.filter({ hasText: 'Ходит ' + actor }).waitFor();
    for (const screen of [tv, mini]) await screen.locator('[data-initiative-role=current]').getByText(actor).waitFor();
    assert.equal(master.latest().turn, id);
  }
  await phone.getByTestId('dice-open').tap();
  await phone.getByTestId('dice-physical').tap();
  await phone.getByTestId('dice-total').fill('19');
  await phone.getByTestId('dice-submit').tap();
  await latest.filter({ hasText: '19 · Ивар' }).waitFor();
  for (const screen of [tv, mini]) await screen.getByTestId('dice-display').filter({ hasText: 'Ивар' }).waitFor();
  await phone.keyboard.press('Escape');
  await layout();
  const count = messages();
  await control('dice-open').click();
  await control('dice-physical').click();
  await control('dice-total').fill('7319');
  await control('dice-submit').click();
  await latest.filter({ hasText: 'Тайный бросок' }).waitFor();
  await key('Escape');
  assert(!(await feed.innerText()).includes('7319'));
  assert.equal(await mini.getByText('7319').count(), 0);
  await feed.click();
  const entries = control('session-feed-entry');
  await control('session-feed-list').waitFor();
  assert.equal(await entries.count(), 4);
  assert.deepEqual(await entries.evaluateAll(rows => rows.map(row => [row.dataset.kind, row.dataset.visibility])),
    [['roll', 'gm'], ['roll', 'public'], ['turn', 'public'], ['turn', 'public']]);
  for (const [index, text] of [['7319', 'Тайно'], ['Ивар', '19'], ['Ходит Ивар'], ['Ходит Мира', 'Раунд 1']].entries()) {
    const row = entries.nth(index);
    await bounds(row);
    for (const value of text) assert((await row.innerText()).includes(value), value);
  }
  await capture(gm, 'events-1366');
  await key('Escape');
  await control('broadcast-mini-close').click();
  await control('broadcast-mini-frame').waitFor({ state: 'detached' });
  assert.equal(await pin.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(messages(), count);
  for (const page of [tv, phone, sheet]) assert.equal(await page.getByTestId('session-feed-open').count(), 0);
  for (const client of observers) {
    assert(!JSON.stringify(client.received).includes(draft));
    assert(client.views.every(v => !v.rolls?.some(r => r.total === 7319) && !v.live && !v.preview));
  }
});
console.log('Проверены меню фигур, мини-ТВ, две локации, штора, показ изображения и события мастера на 1366×768.');
