/** Короткий и долгий отдых на общем экране. node spikes/server/hero-live-rest.ts */
import assert from 'node:assert/strict';
import { curtain, joinByFile, live, makeCampaign, makeHero, makeLocation, openHome, openPhone, restart, shot, takeToGame, until, type Phone } from './hero-live.ts';
import { hero } from './hero-live-reply-kit.ts';
import { dice, assertDiceUsed } from './hero-live-dice.ts';

await live(async stand => {
  const { gm, tv, heroes: { mira } } = stand;
  await gm.page.setViewportSize({ width: 1366, height: 768 });
  await makeCampaign(stand, 'У ночного костра');
  await makeLocation(stand, { name: 'Стоянка', cols: 12, rows: 8, entry: [{ x: 1, y: 2 }, { x: 4, y: 4 }], enemies: [['bugbear', { x: 9, y: 4 }]] }, true);
  await curtain(stand, false);
  const visit = async (owner: typeof mira) => {
    const home = await openHome(stand, owner);
    await makeHero(home);
    const file = await takeToGame(stand, home), phone = await openPhone(stand, owner);
    await joinByFile(stand, phone, file, owner.key);
    return phone;
  };
  const first = await visit(hero('lev', 'Лев', 'fighter', 'champion', ['longsword'])), other = await visit(mira);
  const tvRest = tv.page.locator('[data-part=rest]');
  const join = (p: Phone) => p.page.locator('[data-part=rest-join]').tap();
  const done = (p: Phone) => p.page.locator('[data-part=rest-done]').tap();
  const life = (p: Phone) => gm.ear.view!.tokens.find(t => t.id === p.ear.view!.self)!.health!;
  const invite = async (kind: 'short' | 'long') => {
    await gm.page.locator('[data-part=rest-open]').click();
    await gm.page.locator('[data-part=rest-offer][data-id=' + kind + ']').click();
    await tvRest.locator('[data-rest=' + kind + '][data-frame=wide][data-ready]').waitFor();
    await until('на ТВ ждут обоих', async () => await tvRest.locator('[data-state=wait]').count() === 2);
    await join(first);
    await until('видно, кто готов', async () => await tvRest.locator('[data-done]').count() === 1);
    assert.equal(tv.ear.view!.rest!.heroes.find(h => h.id === first.ear.view!.self)?.state, 'ready');
    await shot(stand, tv, kind === 'short' ? 'Дневной привал' : 'Ночёвка');
    await shot(stand, gm, kind === 'short' ? 'Короткий отдых' : 'Долгий отдых');
    await join(other);
    await until('группа отдыхает', () => tv.ear.view?.rest?.phase === 'rest');
  };
  const end = async (word: string) => {
    await until(word, async () => tv.ear.view?.rest?.phase === 'over' && (await tvRest.textContent())?.includes(word));
    assert.equal(await tvRest.locator('[data-state]').count(), 0);
    await shot(stand, tv, word);
    await tvRest.waitFor({ state: 'detached' });
  };

  // PHB RU, с. 186. Кость к10 с Телосложением +2. Пока все не готовы, хиты не меняются.
  const before = life(first).current;
  assert(life(first).max >= before + 9);
  await invite('short');
  dice({ 10: [7] });
  await first.page.locator('[data-id=d10]').tap();
  await until('кость увидел только владелец', () => first.ear.view?.rest?.dice?.length);
  assertDiceUsed();
  const own = first.ear.view!.rest!.dice;
  assert.deepEqual(own, [{ die: 10, face: 7 }]);
  await shot(stand, first, 'Кость хитов');
  await done(first);
  await until('Лев закончил', async () => await tvRest.locator('[data-state=done]').count() === 1);
  const id = gm.ear.view!.rest!.id;
  await restart(stand, 'SIGKILL');
  assert.equal(gm.ear.view!.rest!.id, id);
  assert.equal(life(first).current, before);
  assert.deepEqual(first.ear.view!.rest!.dice, own);
  for (const screen of [tv, other]) {
    const rest = screen.ear.view!.rest!;
    assert(!rest.dice && !rest.gains && !rest.song);
    assert(rest.heroes.every(h => !('dice' in h || 'why' in h || 'wait' in h || 'byGm' in h)));
  }
  await tvRest.locator('[data-state=done]').waitFor();
  await shot(stand, tv, 'Тот же привал после остановки');
  await shot(stand, other, 'Чужая кость не видна');
  await done(other);
  await end('Прошёл 1 час');
  assert.equal(life(first).current, before + 9);
  assert(!tv.ear.view!.rest?.gains);

  await invite('long');
  await tvRest.locator('[data-state=done]').waitFor();
  await shot(stand, tv, 'Группа ночует');
  await done(other);
  await end('Прошло 8 часов');
  for (const phone of [first, other]) assert.equal(life(phone).current, life(phone).max);
  assert(!tv.ear.view!.rest?.gains);
  console.log('Кость хитов', before, before + 9, 'долгий отдых', life(first).current, life(other).current);
});
