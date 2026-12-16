/** node spikes/server/move-trail-e2e.ts after the lab build. */
import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';
import { coord } from '@vtt/shared/table/protocol.ts';
import { tapCell } from './actions-e2e.ts';
import { rehearseTable } from './party-fixture.ts';
import { DATA } from './paths.ts';

await rehearseTable('move-trail-e2e', async ({ gm, tv, phone, sheet, master, display, guest, owner, ivar }) => {
  const preview = gm.frameLocator('[data-testid="broadcast-preview-frame"]');
  const screens = [tv, preview];
  const trails = screens.map(screen => screen.getByTestId('move-trail'));
  await gm.emulateMedia({ reducedMotion: 'reduce' });
  await tv.emulateMedia({ reducedMotion: 'no-preference' });
  await phone.getByRole('button', { name: 'Вся карта' }).tap();
  await gm.getByTestId('broadcast-preview').click();
  await preview.getByTitle('Ивар · C6').waitFor();

  async function choose(x: number, y: number) {
    await phone.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
    await tapCell(phone, x, y);
    await phone.getByTestId('move-confirm').filter({ hasText: coord({ x, y }) }).waitFor();
  }
  async function confirm(at: string) {
    await phone.getByTestId('move-confirm').tap();
    await Promise.all(screens.map(screen => screen.getByTitle('Ивар · ' + at).waitFor()));
    const trail = display.latest().trail;
    assert(trail && trail.token === ivar);
    assert.deepEqual(master.latest().preview?.trail, trail);
    const points = trail.path.map(p => (p.x + .5) + ',' + (p.y + .5)).join(' ');
    for (const line of trails) {
      assert.equal(await line.count(), 1);
      assert.equal(await line.locator('polyline').last().getAttribute('points'), points);
      assert.equal(await line.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).pointerEvents), 'none');
    }
    return trail;
  }

  await choose(4, 5);
  await phone.getByTestId('waypoint-add').tap();
  await choose(4, 3);
  for (const trail of trails) assert.equal(await trail.count(), 0);
  const first = await confirm('E4');
  assert(first.path.some(p => coord(p) === 'E6'), 'The real turn in the route must survive projection');
  const names = await Promise.all(trails.map(line => line.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).animationName)));
  assert.deepEqual(names, ['move-trail-out', 'none']);
  // Disabling animations in a screenshot would fast-forward the trail to opacity zero.
  await tv.screenshot({ path: resolve(DATA, 'move-trail-e2e/tv.png') });
  const old = await trails[0]!.elementHandle();
  await choose(7, 3);
  const second = await confirm('H4');
  assert.notEqual(second.id, first.id);
  assert.equal(await old.evaluate(el => el.isConnected), false);
  await Promise.all(trails.map(line => line.waitFor({ state: 'detached', timeout: 3500 })));
  assert(Date.now() >= second.expiresAt, 'The first movement timer cleared its replacement');
  await gm.keyboard.press('Escape');
  await gm.getByTestId('broadcast-preview').click();
  await preview.getByTitle('Ивар · H4').waitFor();
  assert.equal(await preview.getByTestId('move-trail').count(), 0);

  await choose(5, 3);
  await confirm('F4');
  await gm.getByTestId('broadcast-preview-curtain').click();
  await tv.getByTestId('intermission').waitFor();
  await Promise.all(trails.map(line => line.waitFor({ state: 'detached' })));
  await gm.getByTestId('broadcast-preview-curtain').click();
  await tv.getByTitle('Ивар · F4').waitFor();
  for (const page of [gm, tv, phone, sheet]) assert.equal(await page.getByTestId('move-trail').count(), 0);
  for (const client of [master, guest, owner]) assert(client.views.every(view => !view.trail));
});
console.log('Проверены маршрут на ТВ и в предпросмотре, замена следа, таймер, пауза и уменьшение движения.');
