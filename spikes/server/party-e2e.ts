import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import type { Response } from '@vtt/shared/table/protocol.ts';
import { checkSpent } from './actions-e2e.ts';

type Capture = (page: Page, name: string) => Promise<void>;

async function watch(page: Page) {
  const frames: Response[] = [];
  page.on('websocket', socket => socket.on('framereceived', ({ payload }) => frames.push(JSON.parse(payload.toString()))));
  await page.reload();
  await page.locator('.board').waitFor();
  assert(frames.some(frame => frame.type === 'view'));
  frames.length = 0;
  return frames;
}

export async function rehearseParty(gm: Page, tv: Page, mira: Page, other: Page, capture: Capture) {
  const [display, observer] = await Promise.all([watch(tv), watch(other)]);
  const slots = gm.locator('.row').filter({ hasText: 'Мира' }).getByTestId('slots-button');
  await mira.getByTestId('slots-button').tap();
  await mira.getByTestId('slots-limit-1').fill('3');
  await mira.getByTestId('slots-limit-2').fill('1');
  await mira.getByTestId('slots-save').tap();
  await mira.getByTestId('slots-spend-2').tap();
  await slots.filter({ hasText: '3/4' }).click();
  assert(await mira.getByTestId('slots-spend-2').isDisabled());
  await capture(mira, 'phone-slots');
  // A change on the phone invalidates an open edit on the PC.
  await gm.getByTestId('slots-edit').click();
  await mira.getByTestId('slots-spend-1').tap();
  await gm.getByTestId('slots-dialog').getByRole('alert').waitFor();
  assert.equal(await gm.getByTestId('slots-save').count(), 0);
  await gm.keyboard.press('Escape');
  await slots.click();
  await gm.getByTestId('slots-restore-1').click();
  await mira.getByTestId('slots-count-1').filter({ hasText: '3/3' }).waitFor();
  await gm.keyboard.press('Escape');
  const owner = await watch(mira);
  await mira.getByTestId('slots-button').filter({ hasText: '3/4' }).waitFor();

  await gm.getByTestId('locations-open').click();
  const names = gm.locator('.location-row-name');
  const original = await names.allTextContents();
  const copy = 'Каменная переправа (копия)';
  assert(!original.includes(copy));
  await gm.getByTestId('location-copy').click();
  await names.nth(1).filter({ hasText: copy }).waitFor();
  await gm.getByTestId('location-row').filter({ hasText: copy }).getByTestId('location-up').click();
  await names.first().filter({ hasText: copy }).waitFor();
  assert.deepEqual(await names.allTextContents(), [copy, ...original]);
  assert.equal(await gm.locator('.initiative-gm').count(), 0);
  await tv.locator('[data-initiative-role=current]').getByText('Мира').waitFor();
  await capture(gm, 'location-copy');
  await gm.getByTestId('location-delete').click();
  await gm.getByTestId('location-delete-confirm').filter({ hasText: copy }).getByTestId('location-delete-submit').click();
  await names.filter({ hasText: copy }).waitFor({ state: 'detached' });
  assert.deepEqual(await names.allTextContents(), original);
  await gm.keyboard.press('Escape');
  await gm.locator('[data-initiative-role=current]').getByText('Мира').waitFor();

  const history = (page: Page) => page.getByTestId('dice-history').locator('li');
  await gm.getByTestId('dice-open').click();
  await gm.getByTestId('dice-physical').click();
  await gm.getByTestId('dice-total').fill('17');
  await gm.getByTestId('dice-submit').click();
  await history(gm).getByText('Тайно').waitFor();
  assert.equal(await history(gm).locator('.dice-value').innerText(), '17');
  assert.equal(owner.length, 0);
  await mira.getByTestId('dice-open').tap();
  const six = mira.getByRole('button', { name: 'к6', exact: true });
  await six.tap();
  assert.equal(await mira.getByTestId('dice-formula').inputValue(), '1к6');
  await mira.getByTestId('dice-gm').tap();
  await mira.getByTestId('dice-formula').fill('2к6+3');
  await mira.getByTestId('dice-submit').tap();
  await history(gm).filter({ hasText: '2к6+3' }).getByText('Тайно').waitFor();
  await capture(gm, 'gm-rolls');
  assert.equal(display.length + observer.length, 0);

  // The public roll is the first frame owed to either observer since login.
  await mira.getByTestId('dice-public').tap();
  await mira.getByTestId('dice-formula').fill('1d20+4');
  await mira.getByTestId('dice-advantage').tap();
  await mira.getByTestId('dice-submit').tap();
  const banner = tv.getByTestId('dice-display');
  await banner.getByText('Мира').waitFor();
  await banner.getByText('1к20+4 · Преимущество').waitFor();
  const total = await banner.locator('.dice-value').innerText();
  await capture(tv, 'tv-roll');
  await other.getByTestId('dice-open').tap();
  for (const page of [gm, mira, other]) {
    await history(page).first().getByText('1к20+4 · Преимущество').waitFor();
    assert.equal(await history(page).first().locator('.dice-value').innerText(), total);
    assert.equal(await history(page).count(), page === gm ? 3 : page === mira ? 2 : 1);
  }
  await capture(mira, 'phone-rolls');
  for (const frames of [display, observer]) {
    assert.equal(frames.length, 1);
    const frame = frames[0];
    assert(frame?.type === 'view');
    assert.deepEqual(frame.view.rolls?.map(roll => roll.visibility), ['public']);
    const roll = frame.view.rolls?.[0];
    assert.equal(roll?.kind === 'digital' && roll.formula, '1d20+4');
    assert(!frame.view.tokens.some(token => token.slots));
  }
  for (const page of [gm, mira, other]) await page.keyboard.press('Escape');
  await mira.getByText('Ваш ход').waitFor();
  await mira.getByText('15 / 25 фт').waitFor();
  await checkSpent(mira, 'action', true);
}
