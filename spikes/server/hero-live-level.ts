/**
 * «Новый уровень» on the living stand of hero-live.ts: the GM raises the group, one player goes through the level at the
 * table, the other puts it off; a fight begins in the middle, the line breaks, the GM takes a level back.
 *
 *   node spikes/server/hero-live-level.ts     two minutes, the pictures are in the folder it names
 */
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import type { Page } from 'playwright';
import type { Cell } from '@vtt/shared/table/protocol.ts';
import { asGm, endFight, enterMap, live, makeCampaign, makeHero, makeLocation, network, openHome, openPhone, openSheet, shot, startFight, takeToGame, joinByFile,
  curtain, turnPhone, until, type Phone, type Stand } from './hero-live.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { adds, chooseLevel, levelOf as deskOf, raising, type Wants } from './level-hand.ts';
import { bookCount, sheetNotice, sheetPortrait, sheetTab } from './sheet-page.ts';
import type { LiveHero } from './hero-live-heroes.ts';

const at = (x: number, y: number): Cell => ({ x, y });
const news = ({ page }: Phone) => page.locator('[data-part=level-news]'), part = (page: Page, name: string) => page.locator(`[data-part=${name}]`);
const levelOf = (stand: Stand, { name }: LiveHero) => deskOf(stand, name);
const words = (page: Page) => page.locator('body').innerText();

/** Between fights the map is behind «Бой». A sheet that was open there offers the way itself. */
async function toMap(phone: Phone) {
  await turnPhone(phone, true);
  const tab = sheetTab(phone.page, 'Бой');
  await tab.or(phone.page.getByTestId(testId('next-phone'))).first().waitFor();
  if (await tab.isVisible()) await tab.tap();
  await enterMap(phone);
}
/** From where it stands to the last page: the first of everything that has to be chosen, a picture of every step. */
const choose = (stand: Stand, phone: Phone, stop?: string, wants: Wants = {}) =>
  chooseLevel(phone, { feat: 'alert', ...wants, stop, seen: step => pictures(stand, phone, 'шаг ' + step) });
const grant = (stand: Stand, { name }: LiveHero) => asGm(stand, async line =>
  void await line.send({ type: 'level', change: { kind: 'grant', heroes: [line.view.tokens.find(token => token.name === name)!.id] } }));
/** Upright and on its side. */
async function pictures(stand: Stand, phone: Phone, name: string) {
  await shot(stand, phone, name);
  await turnPhone(phone, true);
  await phone.page.waitForTimeout(200);
  await shot(stand, phone, name + ', лёжа');
  await turnPhone(phone, false);
}

async function levels(stand: Stand) {
  const { gm, tv, heroes: { mira, lev } } = stand;
  await makeCampaign(stand, 'Медный берег');
  await makeLocation(stand, { name: 'Привал', cols: 14, rows: 9 }, true);
  await makeLocation(stand, { name: 'Засада', cols: 14, rows: 9, entry: [at(1, 3), at(4, 6)], enemies: [['wolf', at(10, 6)]] });
  await curtain(stand, false);
  async function arrive(hero: LiveHero, nickname: string) {
    const home = await openHome(stand, hero);
    await makeHero(home);
    const phone = await openPhone(stand, hero);
    await joinByFile(stand, phone, await takeToGame(stand, home), nickname);
    return phone;
  }
  const first = await arrive(mira, 'Аня'), second = await arrive(lev, 'Борис');
  await openSheet(first);
  await toMap(second);

  await part(gm.page, 'level-open').click();
  for (const [width, height] of [[1366, 768], [1600, 900]] as const) {
    await gm.page.setViewportSize({ width, height });
    await shot(stand, gm, 'список героев, ' + width);
  }
  await part(gm.page, 'level-all').click();
  await Promise.all([news(first).waitFor(), news(second).waitFor(), part(tv.page, 'level').waitFor()]);
  await tv.page.waitForTimeout(700);
  // As it is at this moment: the usual picture would show the end of the flash, an empty map.
  await tv.page.screenshot({ path: join(stand.shots, '00 ТВ. новый уровень.png') });
  await shot(stand, first, 'уровень повышен');
  await shot(stand, second, 'уровень повышен, лёжа');
  await shot(stand, gm, 'уровень дан');
  await part(second.page, 'level-later').tap();
  await part(second.page, 'level').waitFor();
  await shot(stand, second, 'метка на карте');
  await second.page.reload();
  await toMap(second);
  await second.page.waitForTimeout(500);
  assert.equal(await news(second).count(), 0, 'После «Позже» окно вернулось само');

  await part(first.page, 'level-raise').tap();
  await until('ГМ видит «выбирает»', () => levelOf(stand, mira).choosing);
  await shot(stand, gm, 'выбирает');
  await choose(stand, first, 'spells');

  // The first spell is chosen, then the line breaks and a fight begins.
  const counted = () => bookCount(first.page).innerText();
  const plus = () => first.page.getByRole('dialog').last().locator(adds).first();
  await plus().tap();
  await until('одно заклинание выбрано', async () => await counted() === 'Выбрано 1 из 2');
  await network(first, false);
  await shot(stand, first, 'без связи');
  assert.equal(await counted(), 'Выбрано 1 из 2');
  await network(first, true);
  await startFight(stand, 'Засада', [[first, at(2, 4)], [second, at(2, 5)]]);
  await shot(stand, gm, 'бой');
  for (const phone of [first, second]) {
    await shot(stand, phone, 'в бою ни слова');
    assert.doesNotMatch(await words(phone.page), /уров|5 → 6/i, phone.name + ': в бою слышно про уровень');
    assert.equal(await part(phone.page, 'level').count() + await raising(phone.page).count(), 0);
  }
  // A phone opened anew behind the curtain does not see the fight, and still there is not a word.
  const close = (closed: boolean) => asGm(stand, async line => void await line.send({ type: 'curtain', closed }));
  await close(true);
  await second.page.reload();
  await sheetPortrait(second.page).waitFor();
  await second.page.waitForTimeout(700);
  await shot(stand, second, 'бой под занавесом, телефон открыт заново');
  assert.equal(await second.page.locator('[data-level]').count() + await part(second.page, 'level').count() + await news(second).count(), 0, 'Под занавесом посреди боя видна метка');
  await close(false);
  await endFight(stand);
  await turnPhone(first, false);
  await until('после боя выбор на месте', async () => await bookCount(first.page).isVisible().catch(() => false), 30_000);
  assert.equal(await counted(), 'Выбрано 1 из 2');
  await part(second.page, 'level').waitFor();
  await shot(stand, second, 'метка после боя');
  await choose(stand, first);
  await until('Мира выросла', () => levelOf(stand, mira).level === 6);
  await shot(stand, first, 'после повышения');
  await shot(stand, gm, 'готово');

  // Taken back in the middle.
  await part(second.page, 'level').tap();
  await until('Лев выбирает', () => levelOf(stand, lev).choosing);
  await pictures(stand, second, 'Лев, шаг 1');
  await asGm(stand, async line => void await line.send({ type: 'level', change: { kind: 'revoke', heroes: [line.view.tokens.find(({ name }) => name === lev.name)!.id] } }));
  await raising(second.page).waitFor({ state: 'detached' });
  await sheetNotice(second.page).filter({ hasText: 'Мастер отозвал новый уровень' }).waitFor();
  await shot(stand, second, 'отозвали');
  assert.equal(levelOf(stand, lev).level, 5);

  // Everything else a level may ask for: a second class, then a feat.
  await grant(stand, lev);
  await part(second.page, 'level-raise').tap();
  await choose(stand, second, undefined, { newClass: true });
  await until('Лев взял второй класс', () => levelOf(stand, lev).level === 6);
  for (const level of [7, 8]) {
    await grant(stand, mira);
    await part(first.page, 'level-raise').tap();
    await choose(stand, first);
    await until('Мира выросла до ' + level, () => levelOf(stand, mira).level === level);
  }
  await shot(stand, first, 'восьмой уровень');
  // Opened anew in the middle of the choice: nobody is choosing until the button is pressed once more.
  await grant(stand, mira);
  await part(first.page, 'level-raise').tap();
  await until('Мира выбирает', () => levelOf(stand, mira).choosing);
  await first.page.reload();
  await news(first).waitFor();
  await until('после перезагрузки «выбирает» погасло', () => !levelOf(stand, mira).choosing);
}

if (import.meta.main) await live(levels);
