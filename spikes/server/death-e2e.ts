/** PHB 2014 pp. 197–198, SRD 5.1 pp. 97–98. Check the real GM form and the same stored sheet. */
import { strict as assert } from 'node:assert';
import { rehearseTable } from './party-fixture.ts';

await rehearseTable('death-e2e', async ({ gm, sheet, mira, profile, master, owner, display, guest, capture }) => {
  const hero = gm.locator('.list .row').filter({ hasText: 'Мира' }).getByTestId('health-button');
  const amount = gm.getByTestId('health-amount');
  const critical = gm.getByTestId('health-critical');
  const undo = gm.getByTestId('health-undo');
  const label = (hp: number) => hp + '/' + profile.hp.max;
  async function saved(hp: number, failures: number) {
    await hero.filter({ hasText: label(hp) }).waitFor();
    await sheet.waitForFunction(({ id, hp, failures }) => {
      const record = globalThis as unknown as { localStorage: { getItem(key: string): string | null } };
      const state = JSON.parse(record.localStorage.getItem('dnd-sheet-v1') ?? '{}').state;
      const c = state?.chars?.[id];
      return c?.hp.current === hp && c.deathSaves.fail === failures && state.currentId === id;
    }, { id: profile.characterId, hp, failures });
    assert.equal(owner.latest().tokens.find(t => t.id === mira)?.health?.current, hp);
    assert.equal(owner.latest().sheet?.deathSaves?.fail ?? 0, failures);
  }

  await hero.click();
  await amount.fill(String(profile.hp.current));
  assert.equal(await critical.count(), 0);
  assert.equal(await gm.getByTestId('health-clear').count(), 0);
  await amount.press('Enter');
  await saved(0, 0);
  await hero.click();
  await critical.check();
  await amount.fill('1');
  await capture(gm, 'critical');
  await amount.press('Enter');
  await saved(0, 2);
  await undo.click();
  await saved(0, 0);
  assert.equal(master.sent.at(-1)?.type, 'undo');
  await hero.click();
  assert(!await critical.isChecked());
  await amount.fill('1');
  await gm.getByTestId('health-apply').click();
  await saved(0, 1);
  await hero.click();
  await amount.fill('5');
  await amount.press('Shift+Enter');
  await saved(5, 0);
  await undo.click();
  await saved(0, 1);
  await hero.click();
  await gm.getByTestId('death-roll').click();
  await gm.getByTestId('death-status').filter({ hasText: /к20 · \d+/ }).waitFor();
  await capture(gm, 'gm-save');
  const rolled = master.latest().tokens.find(t => t.id === mira)!;
  assert(rolled.deathRoll && rolled.deathRoll >= 1 && rolled.deathRoll <= 20);
  assert.deepEqual(rolled.deathSaves, owner.latest().sheet?.deathSaves);
  await gm.keyboard.press('Escape');
  await undo.click();
  await saved(0, 1);

  // Physical faces exercise the actual roll callback and the server acknowledgement.
  await sheet.getByTestId('hud-hp').tap();
  const save = sheet.getByRole('button', { name: 'Спасбросок от смерти', exact: true });
  for (const face of [10, 20]) {
    await save.tap();
    await sheet.getByTestId('sheet-roll-physical').tap();
    await sheet.getByTestId('sheet-roll-input').fill(String(face));
    await sheet.getByTestId('sheet-roll-private').tap();
    await sheet.locator('.roll').getByRole('button', { name: 'Закрыть' }).tap();
    if (face === 10) {
      await sheet.locator('.death-saves .dot.on').first().waitFor();
      await capture(sheet, 'sheet-save');
      assert.deepEqual(master.latest().tokens.find(t => t.id === mira)?.deathSaves, { ok: 1, fail: 1 });
    } else {
      await saved(1, 0);
      assert(!master.latest().tokens.find(t => t.id === mira)?.deathSaves);
    }
  }
  for (const client of [guest, display]) {
    assert(!/deathSaves|deathRoll|healthTarget|"critical"/.test(JSON.stringify(client.received)));
  }
});
console.log('Здоровье при 0 хитов, критическое попадание, лечение и отмена в листе проверены.');
