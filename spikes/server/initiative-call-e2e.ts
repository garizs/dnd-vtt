import { hud } from './hud.ts';
import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import { checkSpent } from './actions-e2e.ts';
import { rehearseTable } from './party-fixture.ts';

await rehearseTable('initiative-call-e2e', async ({
  gm, tv, sheet, phone, master, display, owner, guest, profile, mira, ivar, roster, wolf, guard, capture,
}) => {
  await hud(sheet, 'sheet');
  await sheet.locator('.bottomnav').getByText('Лист').tap();
  const row = (id: string) => gm.locator(`[data-testid=collect-row][data-token-id="${id}"]`);

  await gm.getByTestId('collect-open').click();
  await row(mira).waitFor();
  assert.equal(await gm.getByTestId('collect-row').count(), 4);
  const invitation = sheet.getByTestId('sheet-score-enter');
  await invitation.waitFor();
  await sheet.locator('.bottomnav [aria-current=page]').filter({ hasText: 'Лист' }).waitFor();
  await invitation.tap();
  await sheet.locator('.bottomnav [aria-current=page]').filter({ hasText: 'Бой' }).waitFor({ state: 'attached' });
  await sheet.getByTestId('player-score-fixed').filter({ hasText: '+2' }).waitFor();
  assert.equal(await sheet.getByTestId('player-score-bonus').count(), 0);
  // The existing initiative tiles must route to this card, including after submission.
  const scoreFocus = sheet.locator('[data-testid=player-score]:focus');
  await hud(sheet, 'hp');
  await sheet.locator('.grid4').getByText('Инициатива', { exact: true }).tap();
  await scoreFocus.waitFor();
  await sheet.getByTestId('player-score-mode').selectOption('advantage');
  await capture(sheet, 'sheet-advantage-800');
  await sheet.getByTestId('player-score-roll').tap();
  await sheet.getByTestId('player-score-result').waitFor();
  await row(mira).getByTestId('collect-result').waitFor();
  const result = master.latest().initiativeCall?.entries[mira];
  assert(result?.kind === 'digital' && result.mode === 'advantage' && result.faces);
  // PHB 2014 p. 173. The server rolls both d20s and keeps the higher face.
  assert.equal(result.bonus, profile.initiative);
  assert.equal(result.faces.length, 2);
  assert(result.faces.every(face => Number.isInteger(face) && face >= 1 && face <= 20));
  assert.equal(result.total, Math.max(...result.faces) + profile.initiative);
  assert.equal(await sheet.getByTestId('player-score-value').innerText(), String(result.total));
  assert.equal(await row(mira).getByTestId('collect-result').innerText(), String(result.total));
  assert.deepEqual(owner.latest().initiativeCall?.entries[mira], result);
  assert.deepEqual(owner.sent.find(c => c.type === 'initiativeRoll')?.roll, { kind: 'digital', mode: 'advantage' });
  await hud(sheet, 'sheet');
  await sheet.locator('.bottomnav').getByText('Лист').tap();
  await sheet.locator('.stat').filter({ hasText: 'Инициатива' }).tap();
  await scoreFocus.waitFor();
  assert.equal(await sheet.getByTestId('player-score-value').innerText(), String(result.total));
  assert.equal(await sheet.getByTestId('sheet-roll').count(), 0);

  // Avoid ties with any possible roll by Mira. The physical total already includes modifiers.
  await phone.getByTestId('player-score-physical').tap();
  await phone.getByTestId('player-score-total').fill('24');
  await capture(phone, 'physical-800');
  await phone.getByTestId('player-score-send').tap();
  assert.equal(await phone.getByTestId('player-score-value').innerText(), '24');
  await row(ivar).getByTestId('collect-result').filter({ hasText: '24' }).waitFor();
  const physical = master.latest().initiativeCall?.entries[ivar];
  assert(physical?.kind === 'physical' && physical.total === 24);
  assert.deepEqual(guest.latest().initiativeCall?.entries[ivar], physical);
  await row(guard).getByTestId('collect-edit').click();
  await gm.getByTestId('collect-physical').click();
  await gm.getByTestId('collect-total').fill('1');
  await gm.getByTestId('collect-send').click();
  await row(guard).getByTestId('collect-result').waitFor();
  const call = master.latest().initiativeCall;
  assert(call && call.entries[guard]?.total === 1 && !call.entries[wolf]);
  await capture(gm, 'gm-collection');

  // A reconnect must serve the same private result, even after other rolls arrived.
  await sheet.reload();
  await sheet.locator('.bottomnav').getByText('Бой', { exact: true }).tap();
  assert.equal(await sheet.getByTestId('player-score-value').innerText(), String(result.total));
  assert.equal(owner.latest().self, mira);
  assert.equal(owner.latest().initiativeCall?.id, call.id);
  assert.deepEqual(owner.latest().initiativeCall?.entries, { [mira]: result });
  assert.equal(await sheet.getByTestId('player-score-roll').count(), 0);
  await capture(sheet, 'sheet-resume-800');
  await hud(sheet, 'sheet');
  await sheet.locator('.bottomnav').getByText('Магия').tap();
  await invitation.waitFor();
  await gm.getByTestId('collect-start').click();
  await gm.getByTestId('collect-confirm').waitFor();
  await gm.locator('.collect-missing').getByText(/Волк/).waitFor();
  for (const client of [master, owner, guest, display]) {
    assert(client.views.length > 0 && client.views.every(v => !v.initiative && !v.turn));
  }
  await gm.getByTestId('collect-confirm').click();
  await sheet.locator('.bottomnav [aria-current=page]').filter({ hasText: 'Бой' }).waitFor({ state: 'attached' });

  const map = sheet.getByTestId('table-map');
  const expectedScores = { [ivar]: 24, [mira]: result.total, [guard]: 1 };
  const current = (page: Page, name: string) => page.locator('[data-initiative-role=current]').getByText(name, { exact: true }).waitFor();
  async function checkTurn(id: string, order: string[], round: number) {
    const name = roster.find(t => t.id === id)!.name;
    await Promise.all([current(gm, name), current(tv, name),
      id === mira ? map.getByText('Ваш ход').waitFor() : current(sheet, name),
      id === ivar ? phone.getByText('Ваш ход').waitFor() : current(phone, name)]);
    for (const client of [master, owner, guest, display]) {
      const view = client.latest();
      assert.equal(view.initiativeCall, undefined);
      assert.equal(view.turn, id);
      assert.equal(view.initiative?.round, round);
      assert.deepEqual(view.initiative?.order, order);
    }
    assert.deepEqual(master.latest().initiative?.scores, expectedScores);
  }
  await checkTurn(ivar, [ivar, mira, guard, wolf], 1);
  await sheet.getByTestId('hud-turn').filter({ hasText: 'Действие' }).waitFor();
  await sheet.locator('.hud-gems [data-kind=reaction][data-spent=false]').filter({ hasText: 'Реакция' }).waitFor();
  assert.equal(await sheet.getByText('Мой ход', { exact: true }).count(), 0);
  await capture(sheet, 'waiting-800');
  for (const player of [sheet, phone]) assert.equal(await player.getByTestId('player-score').count(), 0);
  await gm.getByTestId('delay-open').click();
  const after = gm.locator(`[data-testid=delay-after][data-token-id="${mira}"]`);
  await after.waitFor();
  await capture(gm, 'gm-delay');
  await after.click();
  const delayed = [mira, ivar, guard, wolf];
  await checkTurn(mira, delayed, 1);
  await capture(tv, 'tv-delay');
  // A reaction spent while waiting stays spent when the deferred turn resumes.
  await phone.getByTestId('action-reaction').tap();
  await checkSpent(phone, 'reaction', true);
  await map.getByRole('button', { name: 'Завершить ход' }).tap();
  await checkTurn(ivar, delayed, 1);
  assert(await gm.getByTestId('delay-open').isDisabled());
  await checkSpent(phone, 'reaction', true);
  await checkSpent(phone, 'action', false);
  await phone.getByTestId('action-action').tap();
  await checkSpent(phone, 'action', true);
  await phone.getByRole('button', { name: 'Завершить ход' }).tap();
  await checkTurn(guard, delayed, 1);
  const next = gm.getByRole('button', { name: 'Следующий ход' });
  await next.click();
  await checkTurn(wolf, delayed, 1);
  // A turn (even our own in the next round) must not interrupt an explicit tab choice.
  await hud(sheet, 'sheet');
  await sheet.getByTestId('sheet-enter').waitFor();
  await next.click();
  await sheet.locator('.session-banner').getByText(/раунд 2/).waitFor();
  await sheet.locator('.bottomnav [aria-current=page]').filter({ hasText: 'Магия' }).waitFor();
  await sheet.getByTestId('sheet-enter').tap();
  await checkTurn(mira, delayed, 2);
  await map.getByRole('button', { name: 'Завершить ход' }).tap();
  await checkTurn(ivar, delayed, 2);
  await checkSpent(phone, 'action', false);
  await checkSpent(phone, 'reaction', false);
  assert(await gm.getByTestId('delay-open').isEnabled());

  await gm.getByTitle('Завершить бой').click();
  await gm.getByRole('dialog', { name: 'Завершить бой' }).getByRole('button', { name: 'Завершить бой', exact: true }).click();
  await sheet.locator('.bottomnav [aria-current=page]').filter({ hasText: 'Магия' }).waitFor();
  assert.equal(await sheet.getByTestId('sheet-enter').count(), 0);
  assert.equal(owner.latest().initiative, undefined);

  for (const client of [owner, guest]) {
    assert.equal(client.sent.filter(c => c.type === 'join').length, 1);
    assert.equal(client.sent.filter(c => c.type === 'initiativeRoll').length, 1);
    assert(!client.sent.some(c => c.type === 'roll'));
  }
  // Inspect every message, including transient views before the first turn and on reconnect.
  for (const client of [owner, guest, display]) {
    const wire = JSON.stringify(client.received);
    if (client === display) assert(!wire.includes(call.id));
    for (const [id, entry] of Object.entries(call.entries)) {
      if (id !== client.latest().self) assert(!wire.includes(entry.id), 'Private initiative result leaked');
    }
    for (const view of client.views) {
      assert(!view.initiative?.scores && view.initiative?.canDelay === undefined && !view.rolls?.length);
      const pending = view.initiativeCall;
      if (!pending) continue;
      assert(client !== display && view.self && !view.initiative);
      assert.equal(pending.revision, 0, 'Private rolls must not increment a public counter');
      assert.deepEqual(pending.bonuses, client === owner ? { [mira]: profile.initiative } : {});
      assert.deepEqual(pending.entries, pending.entries[view.self] ? { [view.self]: call.entries[view.self] } : {});
    }
  }
});
console.log('Сбор инициативы, возврат в лист, задержка и второй раунд проверены.');
