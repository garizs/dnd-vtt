import { hud } from './hud.ts';
import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import type { MovementMode } from '@vtt/shared/table/movement-speed.ts';
import { coord } from '@vtt/shared/table/protocol.ts';
import { tapCell } from './actions-e2e.ts';
import { rehearseTable } from './party-fixture.ts';

await rehearseTable('speed-e2e', async ({
  gm, tv, phone, sheet, master, display, guest, owner, mira, ivar, guard, leader, capture,
}) => {
  const pages = [gm, tv, phone, sheet];
  const token = (id: string) => master.latest().tokens.find(t => t.id === id)!;
  const mode = (page: Page) => page.getByTestId('movement-mode');
  const confirm = (page: Page) => page.getByTestId('move-confirm');
  const editor = gm.locator('.speed-editor');
  const open = () => gm.getByTestId('speed-open').click();
  async function save() {
    await gm.getByTestId('speed-save').click();
    await editor.waitFor({ state: 'detached' });
  }
  async function turn(name: string, player: Page) {
    await gm.locator('.person').getByText(name, { exact: true }).click();
    await gm.getByText('Передать ход', { exact: true }).click();
    await player.getByText('Ваш ход', { exact: true }).waitFor();
    await Promise.all(pages.map(page => page.locator('.board .piece.active').filter({ hasText: name }).waitFor()));
    const picker = await mode(player).boundingBox();
    assert(picker && picker.width >= 48 && picker.height >= 48, 'The native picker must cover the mobile tap target');
  }
  async function budget(player: Page, left: number, total: number) {
    for (const page of [gm, player]) {
      await page.locator('.meter').getByText(left + ' / ' + total + ' фт', { exact: true }).waitFor();
    }
  }
  async function change(player: Page, value: MovementMode, from = player) {
    await mode(from).selectOption(value);
    for (const page of [gm, player]) {
      await mode(page).locator('option[value="' + value + '"]:checked').waitFor({ state: 'attached' });
    }
  }
  async function choose(player: Page, x: number, y: number) {
    await player.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
    await tapCell(player, x, y);
    await player.locator('.route-preview strong').filter({ hasText: '→ ' + coord({ x, y }) }).waitFor();
  }
  async function move(player: Page, title: string) {
    await confirm(player).tap();
    await Promise.all(pages.map(page => page.getByTitle(title).waitFor()));
  }

  for (const player of [sheet, phone]) await player.getByRole('button', { name: 'Вся карта' }).tap();
  for (const page of [sheet, phone, tv]) assert.equal(await page.getByTestId('speed-open').count(), 0);
  await turn('Ивар', phone);
  const passive = () => [display.received.length, owner.received.length];
  const before = passive();
  assert.equal(await mode(phone).locator('option[value=fly], option[value=burrow]').count(), 0);
  await open();
  const speeds = { fly: 60, swim: 40, climb: 20, burrow: 10 };
  for (const [key, speed] of Object.entries(speeds)) await gm.getByTestId('speed-' + key).fill(String(speed));
  await capture(gm, 'gm-speeds-1366');
  await save();
  await mode(phone).locator('option[value=fly]').waitFor({ state: 'attached' });
  assert.deepEqual(token(ivar).movement?.speeds, speeds);
  assert.deepEqual(passive(), before);

  // PHB 2014 pp. 190–192. Every speed draws on the same debit, including
  // when the GM switches the mode while a destination is open on the phone.
  await choose(phone, 4, 5);
  await move(phone, 'Ивар · E6');
  await budget(phone, 20, 30);
  await change(phone, 'fly');
  await budget(phone, 50, 60);
  await choose(phone, 5, 5);
  await move(phone, 'Ивар · F6');
  await budget(phone, 45, 60);
  assert.deepEqual(token(ivar).movement?.byMode, { walk: 10, fly: 5 });
  await choose(phone, 6, 5);
  await change(phone, 'burrow', gm);
  await budget(phone, 0, 10);
  await phone.getByText('Не хватает 5 фт').waitFor();
  assert.equal(await confirm(phone).count(), 0);
  // A condition drafted before the phone's mode change must not overwrite it.
  await open();
  await gm.getByTestId('condition-restrained').check();
  assert(await gm.getByTestId('speed-save').isEnabled());
  await change(phone, 'climb');
  await editor.getByRole('alert').waitFor();
  assert(await gm.getByTestId('speed-save').isDisabled());
  await gm.keyboard.press('Escape');
  await editor.waitFor({ state: 'detached' });
  await budget(phone, 5, 20);
  await phone.getByText('Останется 0 фт').waitFor();
  await change(phone, 'swim');
  await budget(phone, 25, 40);
  await phone.getByText('Останется 20 фт').waitFor();
  await capture(phone, 'phone-mixed-800');

  // PHB 2014 pp. 195, 290–292. Halving twice leaves 10 ft. Immobilising
  // the hero and then clearing the effects must not refund the 15 ft spent.
  await open();
  await gm.getByTestId('condition-exhaustion').selectOption('2');
  await gm.getByTestId('condition-dragging').selectOption('medium');
  await save();
  await budget(phone, 0, 10);
  await open();
  for (const key of ['restrained', 'paralyzed', 'stunned', 'unconscious', 'petrified']) {
    const effect = gm.getByTestId('condition-' + key);
    await effect.check();
    await editor.locator('output').filter({ hasText: /· 0 фт$/ }).waitFor();
    await effect.uncheck();
    await editor.locator('output').filter({ hasText: /· 10 фт$/ }).waitFor();
  }
  await gm.getByTestId('condition-grappled').check();
  await save();
  await budget(phone, 0, 0);
  await phone.locator('.movement-notes').filter({ hasText: 'Схвачен' }).waitFor();
  await change(phone, 'fly');
  await budget(phone, 0, 0);
  assert.equal(await confirm(phone).count(), 0);
  await capture(phone, 'phone-grappled-800');
  await open();
  await editor.getByText('Снять состояния').click();
  await save();
  await budget(phone, 45, 60);
  await phone.getByText('Останется 40 фт').waitFor();
  assert.deepEqual(passive(), before.map(n => n + 2), 'Only the two position changes are public');

  // PHB 2014 pp. 182, 190–192, 290. The sheet wizard has no native swim
  // speed. Frightened of K5, she can retreat to B5 but cannot return to C5.
  await turn('Мира', sheet);
  const observers = () => [display.received.length, guest.received.length];
  const start = observers();
  await choose(sheet, 3, 4);
  await confirm(sheet).waitFor();
  await open();
  assert(await gm.getByTestId('speed-fly').isDisabled(), 'The sheet owns the wizard speeds');
  await gm.getByTestId('condition-fear').selectOption(guard);
  await save();
  await sheet.locator('.movement-notes').filter({ hasText: 'Дозорный · K5' }).waitFor();
  await sheet.locator('.board .spot.denied').waitFor();
  assert.equal(await confirm(sheet).count(), 0);
  assert.deepEqual(observers(), start);
  await choose(sheet, 1, 4);
  await move(sheet, 'Мира · B5');
  await change(sheet, 'swim');
  await budget(sheet, 25, 30);
  await choose(sheet, 2, 4);
  await sheet.locator('.preview.refused').getByText('Нельзя приближаться к источнику страха.').waitFor();
  assert.equal(await confirm(sheet).count(), 0);
  await capture(sheet, 'sheet-fear-800');

  // The hidden leader is also to the east. Neither the reason nor a probe
  // toward it should reveal its existence. The same open route is now legal.
  await open();
  await gm.getByTestId('condition-fear').selectOption(leader.id);
  await save();
  await sheet.getByText('Останется 15 фт').waitFor();
  assert.equal(token(mira).fearSource, leader.id);
  assert.equal(owner.latest().tokens.find(t => t.id === mira)?.fearSource, undefined);
  assert.doesNotMatch(await sheet.locator('.movement-notes').innerText(), /страх|испуг|Дозорный|Вожак/i);
  await capture(sheet, 'sheet-swim-800');
  await move(sheet, 'Мира · C5');
  await budget(sheet, 15, 30);
  assert.deepEqual(token(mira).movement?.byMode, { walk: 5, swim: 10 });
  assert.deepEqual(observers(), start.map(n => n + 2), 'Mode and fear changes are private');
  // PHB 2014 pp. 290–292. Confirmed status should persist in the same
  // character without changing its build or touching another hero's state.
  const block = sheet.getByTestId('sheet-incapacitated');
  const current = async () => {
    const state = JSON.parse(await sheet.evaluate('localStorage.getItem("dnd-sheet-v1")')).state;
    return state.chars[state.currentId];
  };
  const original = await current();
  const build = owner.latest().sheet!.build;
  await open();
  await gm.getByTestId('condition-paralyzed').check();
  await save();
  await block.waitFor();
  assert((await current()).conditions.includes('paralyzed'));
  await hud(sheet, 'turn');
  assert(await sheet.getByTestId('sheet-interact').isDisabled());
  await hud(sheet, 'map');
  assert.equal(await sheet.getByTestId('sheet-conflict').count(), 0);
  assert.equal(owner.latest().sheet!.build, build);
  await open();
  await gm.getByTestId('condition-paralyzed').uncheck();
  await save();
  await block.waitFor({ state: 'hidden' });
  const cleared = await current();
  assert.equal(cleared.id, original.id);
  assert.deepEqual(cleared.conditions, original.conditions);
  assert.deepEqual(cleared.hp, original.hp);
  assert.equal(await sheet.getByTestId('sheet-conflict').count(), 0);
  assert.deepEqual(observers(), start.map(n => n + 2));
  for (const client of [display, guest, owner]) {
    for (const view of client.views) for (const actor of view.tokens) {
      if (actor.id === view.self) continue;
      assert.equal(actor.movement, undefined);
      assert.equal(actor.fearSource, undefined);
    }
  }
});
console.log('Проверены смена скоростей, расход, состояния, испуг и скрытый источник на четырёх экранах.');
