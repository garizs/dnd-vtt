/**
 * The ZIP of a campaign while two heroes share a cell, on the living stand of hero-live.ts: a corridor one cell wide, a seen
 * trap, Lev on it. Mira walks through him, is asked for a save in his cell, fails and falls there. The GM downloads the ZIP
 * at both moments and opens the second one as a copy.
 *
 *   node spikes/server/shared-cell-live.ts   two minutes, the pictures are in the folder it names
 */
import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import type { Cell } from '@vtt/shared/table/protocol.ts';
import { find } from './find.ts';
import { answer, asGm, curtain, enterMap, joinByFile, live, makeCampaign, makeHero, makeLocation, openHome, openPhone, shot, tapCell, takeToGame, turnPhone, until, type Phone } from './hero-live.ts';

const at = (x: number, y: number): Cell => ({ x, y }), shared = at(5, 4);

await live(async stand => {
  const { gm, heroes: { mira, lev } } = stand, { page } = gm;
  await makeCampaign(stand, 'Гробница');
  await makeLocation(stand, { name: 'Коридор', cols: 14, rows: 9, walls: [[at(0, 4), at(14, 4)], [at(0, 5), at(14, 5)]], entry: [at(2, 4), at(3, 4)] }, true);
  await curtain(stand, false);
  const phones: Phone[] = [];
  for (const hero of [mira, lev]) {
    const home = await openHome(stand, hero);
    await makeHero(home);
    const file = await takeToGame(stand, home), phone = await openPhone(stand, hero);
    await joinByFile(stand, phone, file, hero.key);
    await turnPhone(phone, true);
    await enterMap(phone);
    phones.push(phone);
  }
  const [walker, neighbour] = phones as [Phone, Phone], self = walker.ear.view!.self!, other = neighbour.ear.view!.self!;
  const token = (id: string) => gm.ear.view!.tokens.find(t => t.id === id)!;
  const cells = () => [self, other].map(id => { const { x, y, health } = token(id); return { x, y, hp: health!.current }; });
  await asGm(stand, async line => {
    for (const [id, to] of [[other, shared], [self, at(3, 4)]] as const) {
      const { x, y } = line.view.tokens.find(t => t.id === id)!;
      if (x !== to.x || y !== to.y) await line.send({ type: 'move', id, turn: null, relocate: true, from: at(x, y), at: to });
    }
    await line.send({ type: 'place', context: line.view.locationId!, revision: line.view.fieldRevision!,
      change: { kind: 'put', what: { preset: 'trap' }, cells: [shared, at(6, 4)], dc: 30 } });
    // Not a wound: that would ask about her concentration first.
    const { health, healthRevision: revision = 0 } = line.view.tokens.find(t => t.id === self)!;
    await line.send({ type: 'health', id: self, revision, change: { kind: 'set', current: 1, max: health!.max, temp: 0 } });
  });

  /** «Стол» → «Кампании» → «Скачать ZIP», as the GM does it. */
  async function download(moment: string) {
    await page.locator('[data-part=table-menu]').click();
    await page.locator('[data-part=table-campaigns]').click();
    const button = find(page, 'campaign-export'), file = page.waitForEvent('download');
    await button.waitFor();
    await button.click();
    const zip = await file;
    await page.waitForTimeout(500);
    await shot(stand, gm, 'ZIP, ' + moment);
    return readFile(await zip.path());
  }
  async function close() {
    await page.keyboard.press('Escape');
    await find(page, 'campaign-export').waitFor({ state: 'hidden' });
  }

  await tapCell(walker, at(8, 4));
  await walker.page.waitForTimeout(400);
  if (!walker.ear.view!.prompts?.length) await find(walker.page, 'next-phone').locator('[data-main]').tap();
  await until('ловушка спросила', () => walker.ear.view!.prompts?.length);
  await until('двое в клетке', () => cells().every(({ x, y }) => x === shared.x && y === shared.y));
  for (const screen of [walker, gm]) await shot(stand, screen, 'вопрос в клетке Льва');
  await download('ждём спасброска');
  await close();

  await answer(stand, walker);
  await until('Мира упала', () => !token(self).health!.current);
  assert.deepEqual([token(self), token(other)].map(({ x, y }) => ({ x, y })), [shared, shared]);
  await page.waitForTimeout(1500);
  await shot(stand, gm, 'упала в клетке Льва');
  const zip = await download('упала'), there = cells();

  // The copy opens beside the game with the same cells.
  const { id, name } = gm.ear.view!.campaign!, known = gm.ear.view!.campaigns!.map(game => game.id);
  await find(page, 'campaign-import').setInputFiles({ name: 'гробница.zip', mimeType: 'application/zip', buffer: zip });
  const copy = await until('копия в списке', () => gm.ear.view!.campaigns!.find(game => !known.includes(game.id)));
  await page.waitForTimeout(500);
  await shot(stand, gm, 'ZIP открыт копией');
  await find(page, 'campaign-select').filter({ hasText: copy.name }).click();
  await page.waitForTimeout(500);
  await shot(stand, gm, 'сменить кампанию');
  await find(page, 'campaign-confirm').click();
  await until('копия открыта', () => gm.ear.view!.campaign!.id === copy.id && gm.ear.view!.tokens.some(t => t.id === self));
  assert.notEqual(copy.id, id, name);
  assert.deepEqual(cells(), there, 'в копии те же клетки и хиты');
  await page.waitForTimeout(1500);
  await shot(stand, gm, 'копия');
});
