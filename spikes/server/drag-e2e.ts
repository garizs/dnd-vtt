/** Run node spikes/server/drag-e2e.ts after the lab build. */
import { strict as assert } from 'node:assert';
import { setTimeout as delay } from 'node:timers/promises';
import type { Page } from 'playwright';
import { cols, coord, rows, type Cell } from '@vtt/shared/table/protocol.ts';
import { tapCell } from './actions-e2e.ts';
import { rehearseTable } from './party-fixture.ts';

await rehearseTable('drag-e2e', async ({
  gm, tv, sheet, phone, master, display, owner, guest, mira, ivar, guard, capture,
}) => {
  const clients = [master, display, owner, guest];
  const audience = [display, owner, guest];
  const traffic = () => audience.map(client => client.received.length);
  const position = (title: string) => Promise.all([gm, tv, sheet, phone].map(page => page.getByTitle(title).waitFor()));
  const piece = (id: string) => gm.locator('.workspace .piece[data-id="' + id + '"]');
  const context = master.latest().locationId;
  assert(context && !master.latest().turn && !master.latest().initiative);
  await gm.emulateMedia({ reducedMotion: 'reduce' });
  for (const page of [sheet, phone]) await page.getByRole('button', { name: 'Вся карта' }).tap();
  await position('Мира · C5');
  await position('Ивар · C6');

  async function route(page: Page, x: number, y: number) {
    await page.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
    await tapCell(page, x, y);
    const button = page.getByTestId('move-confirm').filter({ hasText: coord({ x, y }) });
    await button.waitFor();
    return button;
  }
  async function hold(id: string, at: Cell) {
    const box = await gm.locator('.workspace .board').boundingBox();
    assert(box);
    await piece(id).hover();
    await gm.mouse.down();
    await gm.mouse.move(box.x + (at.x + .5) * box.width / cols, box.y + (at.y + .5) * box.height / rows, { steps: 6 });
  }
  const acks = () => master.received.filter(frame => frame.type === 'ack' && frame.drag);
  async function acknowledged(count: number) {
    // There is deliberately no corresponding public view to wait for.
    const deadline = performance.now() + 3000;
    while (acks().length < count && performance.now() < deadline) await delay(10);
    assert.equal(acks().length, count, 'Missing or duplicate drag acknowledgement');
  }

  // Preselect both destinations before the GM grabs the hero. A click and a
  // small unintentional pointer movement must leave the other clients alone.
  const contested = await route(sheet, 4, 4);
  const independent = await route(phone, 4, 5);
  const start = master.sent.length;
  const frames = traffic();
  const box = await piece(mira).boundingBox();
  assert(box);
  await piece(mira).hover();
  await gm.mouse.down();
  await gm.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2);
  await gm.mouse.up();
  await piece(mira).and(gm.locator('.selected')).waitFor();
  assert.deepEqual(master.sent.slice(start), []);

  const drop = { x: 5, y: 4 };
  await hold(mira, drop);
  await acknowledged(1);
  const reserve = { type: 'drag', context, id: mira };
  const release = { type: 'drag', context, id: null };
  assert.deepEqual(master.sent.slice(start), [reserve]);
  assert.deepEqual(traffic(), frames);
  await contested.tap();
  const warning = sheet.getByTestId('sheet-connected').getByRole('alert').filter({ hasText: /Мастер перемещает/ });
  await warning.waitFor();
  const attempt = owner.sent.at(-1);
  assert(attempt?.type === 'move' && attempt.id === mira && coord(attempt.at) === 'E5');
  // The shared fixture fails on every rejection. Consume exactly this one
  // only after matching the command, the wire response and the user notice.
  const index = owner.received.findIndex(frame => frame.type === 'reject');
  assert.equal(index, frames[1]);
  assert.deepEqual(owner.received[index], { type: 'reject', reason: 'dragging' });
  owner.received.splice(index, 1);
  assert.deepEqual(traffic(), frames);
  await capture(sheet, 'sheet-conflict');

  await independent.tap();
  await position('Ивар · E6');
  await position('Мира · C5');
  assert.deepEqual(master.sent.slice(start), [reserve]);
  await gm.mouse.up();
  await acknowledged(2);
  await position('Мира · F5');
  await sheet.getByTestId('move-confirm').waitFor({ state: 'detached' });
  await warning.waitFor({ state: 'detached', timeout: 1500 });
  await capture(sheet, 'sheet-synced');
  const move = master.sent[start + 1];
  assert(move?.type === 'move' && move.id === mira && move.turn === null && move.context === context);
  assert.deepEqual(move.from, { x: 2, y: 4 });
  assert.deepEqual(move.at, drop);
  assert.deepEqual(master.sent.slice(start), [reserve, move, release]);
  await (await route(sheet, 6, 4)).tap();
  await position('Мира · G5');
  await warning.waitFor({ state: 'detached' });

  // Escape must release the reservation immediately, before mouseup. A late
  // mouseup must not overwrite the player's already accepted destination.
  const retry = await route(sheet, 7, 4);
  const beforeCancel = traffic();
  await hold(mira, { x: 8, y: 4 });
  await acknowledged(3);
  await gm.keyboard.press('Escape');
  await acknowledged(4);
  assert.deepEqual(traffic(), beforeCancel);
  assert.deepEqual(master.sent.slice(start + 3), [reserve, release]);
  assert.equal(await piece(mira).evaluate(el => el.style.transform), '');
  await retry.tap();
  await position('Мира · H5');
  await gm.mouse.up();

  // An ordinary monster drop also flushes any late commands on the same
  // connection. It must never acquire a player reservation.
  await hold(guard, { x: 9, y: 4 });
  await gm.mouse.up();
  await position('Дозорный · J5');
  assert.deepEqual(master.sent.slice(start + 5).map(c => c.type === 'move' && c.id), [guard]);
  assert.equal(acks().length, 4);
  for (const client of clients) {
    const path = client.views.flatMap(view => view.tokens.filter(t => t.id === mira).map(coord));
    assert.deepEqual(path.filter((at, i) => at !== path[i - 1]), ['C5', 'F5', 'G5', 'H5']);
  }
  for (const client of audience) {
    assert(!client.received.some(frame => frame.type === 'ack' && frame.drag));
    assert(!client.sent.some(command => command.type === 'drag'));
    assert(!client.views.some(view => 'drag' in view || 'dragging' in view));
  }
  assert(guest.sent.some(command => command.type === 'move' && command.id === ivar && coord(command.at) === 'E6'));
});

console.log('Проверены перетаскивание героя, конфликт с листом, движение другого игрока и отмена по Esc.');
