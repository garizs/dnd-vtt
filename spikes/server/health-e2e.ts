import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';

type Capture = (page: Page, name: string) => Promise<void>;
const row = (gm: Page, name: string) => gm.locator('.list .row').filter({ hasText: name });
const health = (gm: Page, name: string) => row(gm, name).getByTestId('health-button');
const amount = (page: Page) => page.getByTestId('health-amount');

export async function rehearseHealth(gm: Page, phone: Page, tv: Page, capture: Capture) {
  const actor = 'Астрид';
  const mine = phone.getByTestId('health-button');
  const apply = phone.getByTestId('health-apply');
  await mine.tap();
  await phone.getByTestId('health-max').fill('28');
  await phone.getByTestId('health-temp').fill('5');
  await apply.tap();
  await health(gm, actor).filter({ hasText: '28/28+5' }).waitFor();
  await health(gm, actor).click();
  await amount(gm).fill('11');
  await gm.getByTestId('health-preview').getByText('22', { exact: true }).waitFor();
  await capture(gm, 'health-damage');
  await amount(gm).press('Enter');
  await mine.filter({ hasText: '22/28' }).waitFor();
  await gm.getByTestId('health-undo').click();
  await mine.filter({ hasText: '28/28+5' }).waitFor();

  // Both controllers open the same HP. The second must explicitly refresh.
  await mine.tap();
  await amount(phone).fill('8');
  await capture(phone, 'health-phone');
  await gm.keyboard.press('1');
  await amount(gm).waitFor();
  await gm.keyboard.press('1');
  assert.equal(await amount(gm).inputValue(), '11');
  await gm.keyboard.press('Enter');
  await phone.getByTestId('health-conflict').waitFor();
  assert(await apply.isDisabled());
  await phone.getByTestId('health-reload').tap();
  await phone.getByTestId('health-kind-heal').tap();
  await amount(phone).fill('3');
  await apply.tap();
  await health(gm, actor).filter({ hasText: '25/28' }).waitFor();
  await gm.getByTestId('health-undo').waitFor({ state: 'detached' });
  await gm.keyboard.press('Shift+Digit2');
  await amount(gm).waitFor();
  assert.equal(await gm.getByTestId('health-kind-heal').getAttribute('aria-pressed'), 'true');
  await gm.keyboard.press('Enter');
  await mine.filter({ hasText: '27/28' }).waitFor();
  await phone.getByTestId('health-undo').waitFor({ state: 'detached' });
  await phone.getByText('5 / 20 фт').waitFor();
  assert.equal(await tv.locator('.health-button, .health-editor, .hp-undo').count(), 0);
  assert.equal(await tv.getByText('27/28').count(), 0);

  // The status, unlike the numbers, must reach every public screen.
  await row(gm, 'Волк').locator('.person').click();
  await gm.getByTestId('defeat').click();
  await gm.getByRole('button', { name: 'Вернуть в бой' }).waitFor();
  await tv.locator('[data-initiative-role=next]').getByText('Гром').waitFor();
  await phone.locator('.piece .defeated-mark').waitFor();
  await capture(gm, 'defeated');
  await capture(tv, 'tv-defeated');
  await row(gm, actor).locator('.person').click();
}

export async function returnToCombat(gm: Page, phone: Page, tv: Page) {
  await tv.locator('[data-initiative-role=next]').getByText('Гром').waitFor();
  await phone.getByTestId('health-button').filter({ hasText: '27/28' }).waitFor();
  await row(gm, 'Волк').locator('.person').click();
  await gm.getByRole('button', { name: 'Вернуть в бой' }).click();
  await tv.locator('[data-initiative-role=next]').getByText('Волк').waitFor();
  await phone.locator('.piece .defeated-mark').waitFor({ state: 'detached' });
  await phone.getByText('5 / 20 фт').waitFor();
}

export async function checkReinforcement(gm: Page, tv: Page, phone: Page, capture: Capture) {
  await health(gm, 'Страж 3').filter({ hasText: '18/18' }).click();
  await amount(gm).fill('22');
  await gm.getByTestId('health-apply').click();
  await health(gm, 'Страж 3').filter({ hasText: '0/18' }).waitFor();
  // Zero is still an ordinary participant until the GM changes the public status.
  assert.equal(await tv.locator('.piece .defeated-mark').count(), 0);
  await gm.getByTestId('defeat').click();
  await tv.locator('.piece:has(.defeated-mark)').getByText('Страж 3').waitFor();
  await health(gm, 'Страж 1').filter({ hasText: '18/18' }).waitFor();
  await row(gm, 'Мира').locator('.person').click();
  await gm.getByTestId('defeat').click();
  await phone.getByText('Вы повержены.', { exact: false }).waitFor();
  await tv.locator('[data-initiative-role=current]').getByText('Страж 1').waitFor();
  await capture(phone, 'phone-defeated');
  await row(gm, 'Мира').locator('.person').click();
  await gm.getByRole('button', { name: 'Вернуть в бой' }).click();
  await gm.getByText('Передать ход', { exact: true }).click();
  await phone.getByText('Ваш ход').waitFor();
}

export async function checkReturnedHealth(gm: Page, tv: Page, phone: Page) {
  await tv.locator('.piece:has(.defeated-mark)').getByText('Страж 3').waitFor();
  await health(gm, 'Страж 3').filter({ hasText: '0/18' }).waitFor();
  await phone.getByTestId('health-button').filter({ hasText: '27/28' }).waitFor();
}
