import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import { cols, rows, type Area, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { checkSpent } from './actions-e2e.ts';

type Capture = (page: Page, name: string) => Promise<void>;

export async function rehearseAreas(gm: Page, tv: Page, mira: Page, others: Page[], capture: Capture) {
  const audience = [tv, mira, ...others];
  const screens = [gm, ...audience];
  const hiddenId = await gm.getByTitle('Вожак · N3').getAttribute('data-id');
  assert(hiddenId);

  // Observe fresh connections, including snapshots after a later disconnect.
  const sent: (Area | null)[] = [];
  gm.on('websocket', socket => socket.on('framesent', ({ payload }) => {
    const cmd: Command = JSON.parse(payload.toString());
    if (cmd.type === 'area') sent.push(cmd.area);
  }));
  const views = new Map<Page, View[]>();
  const leaks: string[] = [];
  for (const page of audience) {
    const frames: View[] = [];
    views.set(page, frames);
    page.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
      const raw = payload.toString();
      if (raw.includes(hiddenId) || raw.includes('Вожак') || raw.includes('"areaRevision"')) leaks.push(page.url());
      const message: Response = JSON.parse(raw);
      if (message.type === 'view') frames.push(message.view);
    }));
  }
  await Promise.all(screens.map(async page => {
    await page.reload();
    await page.locator('.board').waitFor();
  }));
  await gm.getByTestId('action-correct').click();
  await gm.getByTestId('action-spent').fill('10');
  await gm.getByTestId('action-movement').click();
  await mira.getByText('15 / 25 фт').waitFor();
  await checkSpent(mira, 'action', true);
  const currentTurn = () => {
    const { turn, initiative, tokens, self } = views.get(mira)!.at(-1)!;
    return { turn, initiative, hero: tokens.find(t => t.id === self) };
  };
  const before = currentTurn();
  const origin = { x: 13, y: 4 };
  const draft = gm.getByTestId('area-draft');
  const shared = (page: Page) => page.getByTestId('area-shared');
  const hits = (page: Page) => page.locator('.piece.area-hit');

  async function sphere() {
    await gm.getByTestId('area-open').click();
    await gm.getByTestId('area-kind-sphere').click();
    assert(await gm.getByTestId('area-show').isDisabled());
    await gm.getByTestId('area-size').fill('10');
    const board = (await gm.locator('.board').boundingBox())!;
    await gm.mouse.click(board.x + origin.x * board.width / cols, board.y + origin.y * board.height / rows);
    await draft.waitFor();
    // DMG 2014 p. 250. The four corners of this 4 × 4 square fall below half coverage.
    assert.equal(await draft.locator('rect.area-cell').count(), 12);
    const targets = await gm.getByTestId('area-targets').innerText();
    assert.match(targets, /Волк/);
    assert.match(targets, /Вожак/);
    assert.equal(await hits(gm).count(), 2);
  }
  async function checkShared(page: Page) {
    await shared(page).waitFor();
    assert.equal(await shared(page).locator('rect.area-cell').count(), 12);
    await hits(page).and(page.getByTitle('Волк · M6')).waitFor();
    assert.equal(await hits(page).count(), page === gm ? 2 : 1);
    if (page === gm) await hits(page).and(page.getByTitle('Вожак · N3')).waitFor();
    else {
      assert.equal(await page.getByText('Вожак').count(), 0);
      assert.equal(await page.getByTestId('area-open').count(), 0);
      assert.deepEqual(views.get(page)!.at(-1)!.area, sent[0]);
    }
  }
  async function changeScene(name: string) {
    await gm.getByTestId('locations-open').click();
    await gm.getByTestId('location-row').filter({ hasText: name }).getByTestId('location-row-show').click();
    await gm.getByTestId('location-name').filter({ hasText: name }).waitFor();
  }
  async function checkCleared() {
    for (const page of screens) {
      await shared(page).waitFor({ state: 'detached' });
      assert.equal(await hits(page).count(), 0);
    }
  }

  await sphere();
  await capture(gm, 'gm-area');
  for (const page of audience) {
    assert.equal(await page.locator('[data-testid=area-draft], [data-testid=area-shared], .area-hit').count(), 0);
  }
  await gm.getByTestId('area-cancel').click();
  await draft.waitFor({ state: 'detached' });
  assert.equal(await hits(gm).count(), 0);
  await sphere();
  assert.equal(sent.length, 0);
  for (const frames of views.values()) assert(frames.length && frames.every(view => !view.area));
  await gm.getByTestId('area-show').click();
  await draft.waitFor({ state: 'detached' });
  for (const page of screens) await checkShared(page);
  assert.equal(sent[0]?.kind, 'sphere');
  assert.deepEqual(sent[0]?.origin, origin);
  assert.equal(sent[0]?.size, 10);
  assert.deepEqual(currentTurn(), before);
  await mira.getByRole('button', { name: 'Вся карта', exact: true }).tap();
  await capture(mira, 'phone-area');
  await capture(tv, 'tv-area');

  // While the GM previews a line, a reconnecting display still sees the sphere.
  await gm.getByTestId('area-open').click();
  await gm.getByTestId('area-kind-line').click();
  await gm.getByTestId('area-width').fill('5');
  await gm.getByTestId('area-angle').fill('360');
  assert(await gm.getByTestId('area-show').isDisabled());
  await gm.getByTestId('area-angle').fill('135');
  await draft.waitFor();
  assert.equal(await draft.locator('rect.area-cell').count(), 6);
  await tv.reload();
  await checkShared(tv);
  await gm.keyboard.press('Escape');
  await draft.waitFor({ state: 'detached' });
  await checkShared(gm);
  assert.equal(sent.length, 1);

  await changeScene('Зимний лес');
  await checkCleared();
  await mira.context().setOffline(true);
  await mira.locator('[inert] > .phone').waitFor();
  await changeScene('Каменная переправа');
  await checkShared(tv);
  await mira.context().setOffline(false);
  for (const page of screens) await checkShared(page);
  await gm.getByTestId('area-clear').click();
  await checkCleared();
  assert.equal(sent.length, 2);
  assert.equal(sent[1], null);
  for (const frames of views.values()) {
    assert(frames.some(view => view.locationName === 'Зимний лес'));
    assert(frames.every(view => !view.area || view.locationName === 'Каменная переправа'));
    assert.equal(frames.at(-1)!.area, undefined);
  }
  assert.deepEqual(leaks, []);
  assert.deepEqual(currentTurn(), before);
  await mira.getByText('Ваш ход').waitFor();
  await mira.getByText('15 / 25 фт').waitFor();
  await checkSpent(mira, 'action', true);
}
