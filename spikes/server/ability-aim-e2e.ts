/** Connected bard, GM, ally and TV. Run after pnpm lab:build. */
import { battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import { cols, rows } from '@vtt/shared/table/protocol.ts';
import { hud } from './hud.ts';
import { rehearseTable } from './party-fixture.ts';

await rehearseTable('ability-aim-e2e', async ({
  gm, sheet, master, owner, guest, display, mira, ivar, guard, leader, profile, capture,
}) => {
  // Red dragonborn breath, PHB 2014 pp. 32–34. Two figures east of C5
  // share the cone. Only the GM knows that the second one is there.
  const board = await gm.locator('.workspace .board').boundingBox();
  assert(board);
  for (const [id, y, label] of [[guard, 4, 'Дозорный · E5'], [leader.id, 3, 'Вожак · E4']] as const) {
    await gm.locator('.workspace .piece[data-id="' + id + '"]').hover();
    await gm.mouse.down();
    await gm.mouse.move(board.x + 4.5 * board.width / cols, board.y + (y + .5) * board.height / rows, { steps: 8 });
    await gm.mouse.up();
    await gm.getByTitle(label).waitFor();
  }
  const hero = gm.locator('.list .row').filter({ hasText: 'Мира' }).locator('.person');
  if (await gm.locator('.list .row.chosen').filter({ hasText: 'Мира' }).count() === 0) await hero.click();
  await battlePhone(sheet, { width: 844, height: 390 });
  await gm.getByText('Передать ход', { exact: true }).click();
  await sheet.getByTestId('table-map').getByText('Ваш ход').waitFor();
  const actions = () => master.latest().tokens.find(t => t.id === mira)?.actions;
  const used = (id: string) => owner.latest().sheet?.resources.find(r => r.id === id)?.used;
  const saved = (resource: string) => sheet.evaluate(({ id, resource }) => {
    const { state } = JSON.parse(localStorage.getItem('dnd-sheet-v1')!);
    return state.chars[id].used[resource] ?? 0;
  }, { id: profile.characterId, resource });
  const commands = () => owner.sent.filter(c => c.type === 'act');
  const hp = () => master.latest().tokens.map(t => t.health);
  const originalHP = hp();
  const dialog = sheet.getByTestId('aim-dialog');
  const map = dialog.getByTestId('spell-map');
  const submit = dialog.getByTestId('ability-submit');
  const distances = dialog.getByTestId('spell-distances');

  async function pick(key: string) {
    await hud(sheet, 'abilities');
    await sheet.locator('[data-act="' + key + '"]').getByTestId('ability-pick').tap();
    await dialog.waitFor();
    assert(await submit.isDisabled());
    const overview = map.getByRole('button', { name: 'Вся карта' });
    if (await overview.isVisible()) await overview.tap();
    assert.equal(await map.locator('[data-id="' + leader.id + '"]').count(), 0);
  }
  async function apply(key: string, expected: string[]) {
    const card = profile.abilities.find(a => a.key === key);
    assert(card?.cost && 'res' in card.cost);
    assert.equal(used(card.cost.res), 0);
    const before = commands().length;
    await submit.tap();
    await dialog.waitFor({ state: 'hidden' });
    const cmd = commands().at(-1);
    assert(cmd?.abilityAim && cmd.id === mira);
    assert.equal(commands().length, before + 1);
    assert.deepEqual(cmd.request, { kind: 'abilities', cards: [{ id: card.id }] });
    const { label } = cmd.abilityAim;
    await gm.getByTestId('gm-combat-log').filter({ hasText: label }).click();
    const entry = gm.getByTestId('gm-result');
    await entry.waitFor();
    const event = master.views.find(v => v.casts?.some(c => c.operation === cmd.operation))?.outcome;
    assert(event?.pending && event.private && event.actor === mira);
    assert.deepEqual(new Set(event.results.map(r => r.id)), new Set(expected));
    assert.equal(await entry.getByTestId('gm-result-target').count(), expected.length);
    // The breath card retains its regular post-confirmation dice. Its
    // private roll dialog covers the result notification until dismissed.
    if (key === 'trait:breath-weapon') {
      await sheet.getByTestId('sheet-roll-private').tap();
      const toast = sheet.locator('.roll .box');
      await toast.locator('.total:not(.counting)').waitFor();
      assert.equal(owner.latest().rolls?.[0]?.visibility, 'gm');
      await toast.getByRole('button', { name: 'Закрыть' }).tap();
    }
    const outcome = sheet.getByTestId('aim-outcome').filter({ hasText: label });
    await outcome.waitFor();
    const mine = owner.views.find(v => v.outcome?.id === event.id)?.outcome;
    assert.deepEqual(mine?.results.map(r => r.id), expected.filter(id => id !== leader.id));
    for (const client of [guest, display]) {
      const wire = JSON.stringify(client.received);
      assert(!wire.includes(event.id) && !wire.includes(label) && !wire.includes(cmd.operation));
    }
    assert.equal(owner.latest().sheet?.operation, cmd.operation);
    assert.equal(used(card.cost.res), 1);
    assert.equal(await saved(card.cost.res), 1);
    assert.deepEqual(hp(), originalHP);
    return cmd.abilityAim;
  }

  // Bardic Inspiration, PHB 2014 p. 53. The first tap is only a draft.
  const inspiration = 'bardic-inspiration-d6';
  const before = owner.sent.length;
  const originalActions = actions();
  for (const cancel of [true, false]) {
    await pick(inspiration);
    await map.locator('.piece[data-id="' + ivar + '"]').tap();
    await distances.getByText('Дальность 60 фт').waitFor();
    await distances.getByText('5 фт', { exact: true }).waitFor();
    assert(await submit.isEnabled());
    if (!cancel) break;
    await capture(sheet, 'inspiration');
    await dialog.getByTestId('aim-back').tap();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(owner.sent.length, before);
    assert.deepEqual(actions(), originalActions);
    assert.equal(used('bardic-inspiration'), 0);
    assert.equal(await saved('bardic-inspiration'), 0);
  }
  const target = await apply(inspiration, [ivar]);
  assert.deepEqual(target.targets, [ivar]);
  assert.equal(target.range, 60);
  assert(actions()?.bonus && !actions()?.action);
  await gm.getByTestId('gm-result').getByText('Ивар', { exact: true }).waitFor();
  await gm.keyboard.press('Escape');
  await sheet.getByTestId('aim-outcome').getByRole('button', { name: 'Закрыть результат' }).tap();

  const breath = 'trait:breath-weapon';
  await pick(breath);
  await map.getByRole('button', { name: /Конус/ }).tap();
  await map.getByTestId('spell-hits').filter({ hasText: 'Дозорный' }).waitFor();
  assert.equal(await map.locator('.piece.area-hit').count(), 1);
  await capture(sheet, 'breath');
  const cone = await apply(breath, [guard, leader.id]);
  assert.deepEqual(cone.targets, []);
  assert.equal(cone.range, 'self');
  assert.equal(cone.area?.kind, 'cone');
  assert.equal(cone.area.size, 15);
  assert(actions()?.bonus && actions()?.action === 'used');
  assert.equal(used('bardic-inspiration'), 1);
  await gm.getByTestId('gm-result').getByText('Скрыто', { exact: true }).waitFor();
  await gm.setViewportSize({ width: 1536, height: 1080 });
  await capture(gm, 'breath-gm');
}, { dragonBard: true });
