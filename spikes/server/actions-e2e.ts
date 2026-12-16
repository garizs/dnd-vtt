import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import { cols, rows } from '@vtt/shared/table/protocol.ts';

type Capture = (page: Page, name: string) => Promise<void>;
const resources = ['action', 'bonus', 'reaction'] as const;

export async function tapCell(page: Page, x: number, y: number) {
  const board = (await page.locator('.board').boundingBox())!;
  await page.touchscreen.tap(board.x + (x + .5) * board.width / cols, board.y + (y + .5) * board.height / rows);
}

// PHB 2014 pp. 189–190. A reaction becomes available again on the owner's next turn.
export async function checkSpent(phone: Page, resource: typeof resources[number], spent: boolean) {
  const button = phone.getByTestId('action-' + resource);
  await button.and(phone.locator('[aria-pressed=' + spent + ']')).waitFor();
  assert.equal(await button.isDisabled(), spent, resource);
}

export async function rehearseActions(gm: Page, phone: Page, other: Page, tv: Page, capture: Capture) {
  const buttons = phone.locator('button[data-testid^="action-"]');
  assert(await buttons.evaluateAll((items, limit) => items.length > 0 && items.every(item => {
    const { width, height, bottom } = item.getBoundingClientRect();
    return width >= 48 && height >= 48 && bottom <= limit;
  }), phone.viewportSize()!.height), 'Action buttons must fit the phone screen and have 48px tap targets');
  assert(await other.getByTestId('action-action').isDisabled());
  assert(await other.getByTestId('action-bonus').isDisabled());
  await other.getByTestId('action-reaction').tap();
  await checkSpent(other, 'reaction', true);
  await phone.getByTestId('action-interact').tap();
  await gm.getByTestId('action-restoreInteract').click();
  await phone.getByTestId('action-ready').tap();
  await phone.getByTestId('action-release').tap();
  await checkSpent(phone, 'reaction', true);
  await gm.getByTestId('action-restoreReaction').click();
  await gm.getByTestId('action-restoreAction').click();
  await checkSpent(phone, 'action', false);
  await phone.getByTestId('action-action').tap();
  await gm.getByTestId('action-restoreAction').waitFor();
  await phone.getByTestId('action-bonus').tap();
  await gm.getByTestId('action-restoreBonus').waitFor();
  assert.equal(await tv.locator('[data-testid^="action-"]').count(), 0);
  await capture(other, 'phone-reaction');
}

export async function rehearseSecondRound(gm: Page, phone: Page, tv: Page, capture: Capture) {
  for (const resource of resources) await checkSpent(phone, resource, false);

  // PHB 2014 pp. 190–192. Standing costs half speed. Dash adds speed even after moving.
  await phone.getByTestId('action-prone').tap();
  await phone.getByTestId('action-stand').tap();
  await phone.getByText('10 / 20 фт').waitFor();
  await tapCell(phone, 8, 2);
  await phone.getByText('Переместить · I3').tap();
  await phone.getByText('0 / 20 фт', { exact: true }).waitFor();
  await phone.getByTestId('action-dash').tap();
  await gm.getByText('20 / 40 фт').waitFor();
  await checkSpent(phone, 'action', true);
  // A correction started on the PC must not overwrite a later move from the phone.
  const spent = gm.getByTestId('action-spent');
  await gm.getByTestId('action-correct').click();
  await spent.fill('15');
  await tapCell(phone, 6, 2);
  await phone.getByText('Останется 10 фт').waitFor();
  await capture(phone, 'phone-dash');
  await phone.getByText('Переместить · G3').tap();
  await gm.getByText('10 / 40 фт').waitFor();
  await gm.locator('dialog [role=alert]').waitFor();
  assert(await gm.getByTestId('action-movement').isDisabled());
  await gm.keyboard.press('Escape');

  await gm.getByTestId('action-restoreAction').click();
  await phone.getByText('0 / 20 фт', { exact: true }).waitFor();
  await checkSpent(phone, 'action', false);
  await gm.getByTestId('action-correct').click();
  assert.equal(await spent.inputValue(), '30', 'Removing Dash must preserve movement already spent');
  await spent.fill('15');
  await capture(gm, 'movement-correction');
  await gm.getByTestId('action-movement').click();
  await phone.getByText('5 / 20 фт').waitFor();
  await tv.getByTitle('Астрид · G3').waitFor();

  for (const name of ['Волк', 'Гром', 'Дозорный', 'Астрид']) {
    await gm.getByText('Следующий ход', { exact: true }).click();
    await tv.locator('[data-initiative-role=current]').getByText(name).waitFor();
  }
  await phone.getByText('Раунд 3').waitFor();
  await phone.getByText('20 / 20 фт').waitFor();
}
