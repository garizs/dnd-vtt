/** Общая проверка хода. Лист → место за столом → прицел → ответ → итог и перезапуск. */
import assert from 'node:assert/strict';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { curtain, endTurn, enterMap, joinByFile, live, makeCampaign, makeHero, makeLocation, openHome, openPhone, restart, shot, startFight, takeToGame, tapCell, turnOf, until } from './hero-live.ts';
import type { LiveHero } from './hero-live-heroes.ts';
import { battle, doIt, yes } from './hud.ts';

const hero: LiveHero = { key: 'rage', name: 'Мирра', marks: [], text: JSON.stringify({
  v: 1, id: 'live-rage', name: 'Мирра', created: true, createdAt: 1_790_000_000_000, updatedAt: 1_790_000_000_000,
  raceId: 'human', backgroundId: 'acolyte', base: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
  classes: [{ classId: 'barbarian', subclassId: 'berserker', level: 5, hpRolls: [] }], hp: { current: 36, temp: 0, maxOverride: null },
  inventory: [{ uid: 'sword', baseId: 'greatsword', magicId: null, custom: null, equipped: true, attuned: false, qty: 1 }],
}) };

await live(async stand => {
  const { gm, tv } = stand, foe = { x: 5, y: 3 }, at = { x: 4, y: 3 };
  await gm.page.setViewportSize({ width: 1366, height: 768 });
  await makeCampaign(stand, 'Граница');
  await makeLocation(stand, { name: 'Мост', cols: 12, rows: 8, entry: [at, { x: 4, y: 5 }], enemies: [['ogre', foe]] }, true);
  await curtain(stand, false);
  const home = await openHome(stand, hero);
  await makeHero(home);
  const file = await takeToGame(stand, home), phone = await openPhone(stand, hero), { page, ear } = phone;
  await joinByFile(stand, phone, file, hero.key);
  await startFight(stand, 'Мост', [[phone, at]]);
  await turnOf(stand, hero);

  const mine = () => ear.view?.battle?.find(t => t.id === ear.view!.self);
  const me = () => gm.ear.view!.tokens.find(t => t.id === ear.view!.self)!;
  const hand = await until('сервер выдал карточки', mine);
  console.log('Сервер выдал', hand.cards.length, 'карточек');
  const rage = hand.cards.find(c => c.art === 'rage' && !c.reason);
  assert(rage);
  const button = (id: string) => battle(page).locator(`[data-key="${id}"]`).first();
  await button(rage.id).tap();
  await yes(page).waitFor();
  await doIt(page);
  const frenzy = await until('вопрос при начале ярости', () => ear.view?.prompts?.find(p => p.battle && p.kind === 'reaction'));
  assert(frenzy.choices.some(c => c.pass));
  assert(!tv.ear.view?.prompts?.length);
  const pass = page.getByTestId(testId('prompt-pass'));
  await pass.waitFor();
  await page.waitForTimeout(450);
  await shot(stand, phone, 'Предложение при начале ярости');
  await pass.tap();
  await until('тратится бонусное действие', () => me().actions?.bonus);
  const armed = await until('карточка оружия', () => {
    const row = mine();
    return row && row.revision !== hand.revision && row.cards.find(c => c.category === 'attack' && c.arm && !c.reason);
  });
  const before = mine()!.revision;
  await button(armed.id).tap();
  await tapCell(phone, foe);
  await yes(page).waitFor();
  await page.waitForTimeout(360);
  await shot(stand, phone, 'Прицел');
  await doIt(page);
  const decision = await until('выбор на ударе', () => ear.view?.prompts?.find(p => p.battle && p.kind === 'reaction'));
  assert.equal(decision.to, ear.view!.self);
  assert(decision.choices.some(c => c.pass));
  assert(!tv.ear.view?.prompts?.length);
  const answer = page.getByTestId(testId('prompt-choice')).first();
  await answer.waitFor();
  await page.waitForTimeout(450);
  await Promise.all([shot(stand, phone, 'Ответ'), shot(stand, gm, 'Вопрос мастеру'), shot(stand, tv, 'Ожидание')]);
  await answer.tap();
  await until('ответ принят', () => !ear.view?.prompts?.some(p => p.id === decision.id));
  await until('новый ход после удара', () => mine() && mine()!.revision !== before);
  assert(me().actions?.action);
  assert(me().actions?.bonus);
  await page.waitForTimeout(550);
  await shot(stand, phone, 'После удара');
  const id = me().id;
  await endTurn(stand);
  assert.notEqual(gm.ear.view!.turn, id);
  await shot(stand, gm, 'Ход огра');
  await turnOf(stand, hero);
  await until('новый ход героя', () => !me().actions?.bonus && !me().actions?.action && ear.view?.turn === id && mine());
  const restored = mine()?.revision, hp = me().health?.current;
  await restart(stand);
  await enterMap(phone);
  const after = await until('вернулись карточки и очередь', () => ear.view?.turn === id && mine());
  assert.equal(after.revision, restored, 'Сохранён тот же ход');
  assert.equal(me().health?.current, hp);
  console.log('Мастер, ТВ, телефон. От выдачи карточек до второго хода и перезапуска.');
});
