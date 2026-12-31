/**
 * «Ловушка» on the living stand of hero-live.ts: the GM hides a trap with the tool, nobody fights, a hero walks over it on
 * his phone and fails the save, and from then on the neighbour and the television see it too.
 *
 *   node spikes/server/trap-live.ts            two minutes, the pictures are in the folder it names
 *   node spikes/server/trap-live.ts --before   on a table without the ready trap: the same one made up by hand
 */
import { strict as assert } from 'node:assert';
import type { Cell } from '@vtt/shared/table/protocol.ts';
import { find, gridOf } from './find.ts';
import { answer, asGm, curtain, enterMap, joinByFile, live, makeCampaign, makeHero, makeLocation, openHome, openPhone, shot, tapCell, takeToGame, turnPhone, until, type Phone, type Screen } from './hero-live.ts';

const at = (x: number, y: number): Cell => ({ x, y }), before = process.argv.includes('--before'), trap = at(5, 4);
const own = { tile: 'own:Ловушка', own: [{ name: 'Ловушка', art: 'damage:piercing', height: 5, damage: { dice: '2к10', type: 'piercing' }, save: { ability: 'dex', dc: 12 } }] };

await live(async stand => {
  const { gm, tv, heroes: { mira, lev } } = stand, { page } = gm;
  await makeCampaign(stand, 'Гробница');
  const scene = await makeLocation(stand, { name: 'Коридор', cols: 14, rows: 9, entry: [at(2, 3), at(3, 5)] }, true);
  await curtain(stand, false);
  const phones: Phone[] = [];
  for (const hero of [lev, mira]) {
    const home = await openHome(stand, hero);
    await makeHero(home);
    const file = await takeToGame(stand, home), phone = await openPhone(stand, hero);
    await joinByFile(stand, phone, file, hero.key);
    await turnPhone(phone, true);
    await enterMap(phone);
    phones.push(phone);
  }
  const [walker, neighbour] = phones as [Phone, Phone], self = walker.ear.view!.self!;
  await asGm(stand, async line => {
    for (const [phone, to] of [[walker, at(3, 4)], [neighbour, at(2, 5)]] as const) {
      const { id, x, y } = line.view.tokens.find(t => t.id === phone.ear.view!.self)!;
      if (x !== to.x || y !== to.y) await line.send({ type: 'move', id, turn: null, from: at(x, y), at: to });
    }
  });

  // ── The GM hides it, the same way in the preparation and on the screen of the fight ──
  if (before) {
    await page.evaluate(text => localStorage.setItem('vtt.gm-places', text), JSON.stringify(own));
    await page.reload();
    await find(page, 'next-gm').waitFor();
  }
  const id = before ? own.tile : 'trap', side = () => page.locator('[data-part=places]').last(), secret = () => side().locator('[data-part=secret]');
  const checked = async () => await secret().getAttribute('aria-checked') === 'true';
  async function tool() {
    await page.keyboard.press('p');
    await side().waitFor();
    if (before) return void await secret().click();
    await side().locator('[data-id=lava]').click();
    const lava = await checked();
    await side().locator('[data-id=trap]').click();
    assert(await checked(), 'у ловушки «Скрыто» включено');
    await side().locator('[data-id=lava]').click();
    assert.equal(await checked(), lava, 'у лавы флажок прежний');
    await side().locator('[data-id=trap]').click();
  }
  await find(page, 'prep-open').click();
  await find(page, 'prep-scene', { id: scene }).locator('[data-part=open]').click();
  await find(page, 'prep-editor').waitFor();
  await page.waitForTimeout(1500);
  await tool();
  await shot(stand, gm, 'подготовка, ловушка выбрана');
  await page.goto('about:blank');
  await page.goto(stand.origin + '/gm#' + stand.key);
  await find(page, 'next-gm').waitFor();
  await page.waitForTimeout(1000);
  await tool();
  const field = find(page, 'next-field').locator('> div').first(), box = (await field.boundingBox())!, { cols, rows } = gridOf(gm.ear.view!);
  await page.mouse.click(box.x + (trap.x + .5) * box.width / cols, box.y + (trap.y + .5) * box.height / rows);
  await until('ловушка стоит', () => gm.ear.view!.field?.length);
  await shot(stand, gm, 'поставил ловушку');
  const places = (screen: Screen) => screen.ear.view!.field?.map(one => one.name) ?? [];
  assert.deepEqual([walker, neighbour, tv].map(places), [[], [], []], 'до шага о ловушке не знает никто');

  // ── Nobody fights, the hero just walks on. A lucky save is undone: the pictures need a failed one ──
  for (let left = 12; ; left--) {
    const last = gm.ear.outcome?.id;
    await tapCell(walker, at(7, 4));
    await walker.page.waitForTimeout(400);
    if (!walker.ear.view!.prompts?.length) await find(walker.page, 'next-phone').locator('[data-main]').tap();
    await until('ловушка спросила', () => walker.ear.view!.prompts?.length);
    if (left === 12) for (const screen of [walker, neighbour, tv]) await shot(stand, screen, 'спасбросок');
    await answer(stand, walker);
    const outcome = await until('исход', () => gm.ear.outcome?.id !== last && !gm.ear.outcome?.waiting && gm.ear.outcome);
    if (outcome.results[0]!.amount) break;
    assert(left, 'двенадцать удачных спасбросков подряд');
    if (left === 12) for (const screen of [walker, neighbour, tv]) await shot(stand, screen, 'спасся');
    await asGm(stand, async line => {
      // Nothing has changed after a lucky save, so there is only the step to undo.
      while (line.view.tokens.find(t => t.id === self)!.x !== 3) await line.send({ type: 'undo', id: line.view.log!.findLast(entry => entry.actor === self && !entry.undone && !entry.undoes && !entry.outcome)!.id });
    });
    // The television tells of one throw after another, each in its own time.
    await tv.page.waitForTimeout(6000);
    if (!before) await until('отмена спрятала', () => [walker, neighbour, tv].every(screen => !places(screen).length));
  }
  assert.equal(gm.ear.view!.tokens.find(t => t.id === self)!.x, trap.x, 'остановился на ловушке');
  await tv.page.waitForTimeout(700);
  for (const screen of [walker, neighbour, tv, gm]) await shot(stand, screen, 'урон');
  await tv.page.waitForTimeout(6000);
  assert.deepEqual([walker, neighbour, tv].map(places), before ? [['Ловушка'], [], []] : [['Ловушка'], ['Ловушка'], ['Ловушка']]);
  // The hero steps off, or the figure would cover what is drawn.
  await asGm(stand, line => line.send({ type: 'move', id: self, turn: null, from: trap, at: at(5, 2) }));
  await tv.page.waitForTimeout(1500);
  for (const screen of [walker, neighbour, tv, gm]) await shot(stand, screen, 'после');
});
