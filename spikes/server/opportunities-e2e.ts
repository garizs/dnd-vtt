import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import { checkQuickControl, checkSpent, tapCell } from './actions-e2e.ts';

type Capture = (page: Page, name: string) => Promise<void>;

// PHB 2014 pp. 192, 195. Both heroes start beside the guard at K5 and step away.
export async function rehearseOpportunities(gm: Page, tv: Page, astrid: Page, grom: Page, capture: Capture) {
  const decision = gm.getByTestId('move-decision');
  const reaction = decision.getByTestId('move-reaction');
  const approve = gm.getByTestId('move-resolve');

  async function approach(player: Page, name: string, row: number) {
    await player.locator('[data-initiative=phone]').waitFor({ state: 'detached' });
    await player.getByRole('button', { name: 'Вся карта', exact: true }).tap();
    await tapCell(player, 9, row - 1);
    await player.getByText('Переместить · J' + row).tap();
    await tv.getByTitle(name + ' · J' + row).waitFor();
    await player.getByRole('button', { name: 'Приблизить', exact: true }).tap();
  }

  async function request(player: Page, observer: Page, name: string, row: number, screenshot = false) {
    await player.getByText('Ваш ход').waitFor();
    await tapCell(player, 8, row - 1);
    await player.getByTestId('move-risk').waitFor();
    const confirm = player.getByText('Переместить · I' + row);
    await checkQuickControl(confirm);
    if (screenshot) await capture(player, 'phone-opportunity');
    await confirm.tap();
    await player.getByTestId('move-pending').waitFor();
    await decision.getByText('Дозорный', { exact: true }).waitFor();
    await decision.getByText('Выход J' + row + ' → I' + row).waitFor();
    assert(await player.getByText('Завершить ход').isDisabled());
    assert(await player.getByTestId('action-action').isDisabled());
    await checkQuickControl(player.getByTestId('move-cancel'));
    for (const page of [observer, tv]) {
      assert.equal(await page.locator('[data-testid=move-pending], [data-testid=move-decision]').count(), 0);
    }
    for (const page of [player, observer, tv, gm]) await page.getByTitle(name + ' · J' + row).waitFor();
  }

  // PHB 2014 pp. 190, 195, 292. Incapacitation prevents a reaction.
  // The warning sent to the player must not disclose the guard's condition.
  async function stunGuard(stunned: boolean) {
    await gm.locator('.board').getByTitle('Дозорный · K5').click();
    await gm.getByTestId('speed-open').click();
    await gm.getByTestId('condition-stunned').setChecked(stunned);
    await gm.getByTestId('speed-save').click();
    await gm.getByTestId('speed-save').waitFor({ state: 'detached' });
  }

  await approach(astrid, 'Астрид', 4);
  await approach(grom, 'Гром', 5);
  await stunGuard(true);
  await gm.locator('.board').getByTitle('Астрид · J4').click();
  await gm.getByText('Начать бой', { exact: true }).click();
  await request(astrid, grom, 'Астрид', 4, true);
  const unavailable = 'Состояние не позволяет реагировать';
  await decision.getByText(unavailable).waitFor();
  assert(await reaction.isDisabled() && !await reaction.isChecked());
  for (const page of [astrid, grom, tv]) assert.equal(await page.getByText(unavailable).count(), 0);
  await astrid.getByTestId('move-cancel').tap();
  await decision.waitFor({ state: 'detached' });
  await astrid.getByTestId('move-pending').waitFor({ state: 'detached' });
  await astrid.getByText('20 / 20 фт').waitFor();
  await stunGuard(false);
  await request(astrid, grom, 'Астрид', 4);
  await reaction.check();
  // The GM can still record damage or rescue a disconnected phone mid-decision.
  await decision.getByTestId('health-button').click();
  await gm.getByRole('dialog').waitFor();
  await gm.keyboard.press('Escape');
  await gm.getByRole('dialog').waitFor({ state: 'detached' });
  await decision.getByTitle('Передать героя на другой телефон').click();
  await gm.getByLabel('Код с нового телефона').waitFor();
  await gm.keyboard.press('Escape');
  await gm.getByRole('dialog').waitFor({ state: 'detached' });
  assert(await reaction.isChecked());
  await capture(gm, 'gm-opportunity');
  await approve.click();
  await tv.getByTitle('Астрид · I4').waitFor();
  await astrid.getByText('15 / 20 фт').waitFor();
  await astrid.getByText('Завершить ход').tap();

  // The second phone still sees a warning. Only the GM knows the reaction was used.
  await request(grom, astrid, 'Гром', 5);
  await decision.getByText('Реакция потрачена').waitFor();
  assert(await reaction.isDisabled());
  await approve.click();
  await tv.getByTitle('Гром · I5').waitFor();
  await grom.getByText('25 / 30 фт').waitFor();

  await tapCell(grom, 9, 4);
  await grom.getByText('Переместить · J5').tap();
  await grom.getByText('20 / 30 фт').waitFor();
  // Keep the path selected while the GM changes the setting.
  await tapCell(grom, 8, 4);
  const warning = grom.getByTestId('move-risk');
  await warning.waitFor();
  await gm.getByRole('button', { name: 'Инициатива', exact: true }).click();
  await gm.getByTestId('opportunities-enabled').click();
  await warning.waitFor({ state: 'detached' });
  await gm.getByTestId('opportunities-enabled').click();
  await warning.waitFor();
  await gm.keyboard.press('Escape');
  await gm.getByRole('dialog').waitFor({ state: 'detached' });
  // The route preview replaces the dock. Cancel it, disengage and choose
  // the same destination. Previewing and cancelling must not spend movement.
  await grom.getByTitle('Отмена').tap();
  await grom.getByText('20 / 30 фт').waitFor();
  await grom.getByTestId('action-disengage').tap();
  await checkSpent(grom, 'action', true);
  await tapCell(grom, 8, 4);
  await grom.getByText('Переместить · I5').waitFor();
  assert.equal(await warning.count(), 0);
  await grom.getByText('Переместить · I5').tap();
  await tv.getByTitle('Гром · I5').waitFor();
  await grom.getByText('15 / 30 фт').waitFor();
  assert.equal(await decision.count(), 0);
  await gm.getByText('Добавить существо').click();
  await gm.getByTestId('bestiary-manual').click();
  await gm.getByLabel('Имя').fill('Приманка');
  await gm.getByText('Поставить на карту').click();
  await gm.locator('.details h3').getByText('Приманка').waitFor();
  await gm.getByTitle('Завершить бой').click();
  const finish = gm.getByRole('dialog', { name: 'Завершить бой' });
  await finish.getByRole('checkbox', { name: /Приманка.*Скрыт/ }).check();
  await capture(gm, 'gm-end-combat');
  await finish.getByRole('button', { name: 'Завершить бой и убрать · 1' }).click();
  await gm.getByText('Начать бой', { exact: true }).waitFor();
  assert.equal(await gm.getByText('Приманка').count(), 0);
  await gm.getByTitle('Вожак · N3').waitFor();
  await tv.getByTitle('Волк · M6').waitFor();
}
