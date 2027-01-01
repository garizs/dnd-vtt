/**
 * «вопрос стола виден из листа» on the living stand of hero-live.ts: the player reads something in the sheet, his hero
 * is hurt, and the table asks about his concentration. The question takes the phone to the map, the answer leads back.
 *
 *   node spikes/server/hero-live-question.ts     two minutes, the pictures are in the folder it names
 */
import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import type { Cell, Command } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { asGm, curtain, endFight, joinByFile, live, makeCampaign, makeHero, makeLocation, network, openHome, openPhone, openSheet, shot, startFight, takeToGame,
  turnOf, turnPhone, until, wound, type Phone, type Stand } from './hero-live.ts';
import type { LiveHero } from './hero-live-heroes.ts';
import { editorCancel, heroBadge, itemNote, levelStep, openMenu, sheetTab, uprightHint } from './sheet-page.ts';

const at = (x: number, y: number): Cell => ({ x, y });
const windows = async (page: Page) => (await page.locator('dialog[open]:not(:has([data-dice-entry]))').allInnerTexts()).map(text => text.trim().split('\n')[0]);
const card = (page: Page) => page.getByRole('dialog').last(), sign = (page: Page) => page.locator('[data-part=question-sign]');
const map = (page: Page) => page.getByTestId(testId('next-phone'));
/** Whether the map has the screen: an upright phone is asked to turn. */
const onMap = async (page: Page) => await map(page).isVisible() || await uprightHint(page).isVisible();
const asked = ({ ear }: Phone) => ear.view!.prompts?.filter(one => one.to === ear.view!.self).length ?? 0;

/** The hero holds a spell and is hurt: the table asks about the concentration and waits. */
async function hurt(stand: Stand, hero: LiveHero) {
  await asGm(stand, async line => {
    const me = line.view.tokens.find(({ name }) => name === hero.name)!;
    if (me.effects?.some(({ uid, concentration }) => uid === concentration)) return;
    await line.send({ type: 'effect', change: { kind: 'add', targets: [me.id], from: me.id, what: { known: 'bless' }, concentration: true } } as Command);
  });
  await wound(stand, hero, 1);
}
/** A check of the GM: it may wait and holds nobody. */
const check = (stand: Stand, { name }: LiveHero) => asGm(stand, async line =>
  void await line.send({ type: 'askCheck', ids: [line.view.tokens.find(token => token.name === name)!.id], skill: 'perception', dc: null, secret: false }));

/** Спрашивают лишь того, кто кидает сам: иначе спасбросок бросает стол. Здесь же он отдаёт бросок столу одной кнопкой. */
const throws = (stand: Stand, { name }: LiveHero, dice: 'hand' | 'table') => asGm(stand, async line =>
  void await line.send({ type: 'habit', id: line.view.tokens.find(token => token.name === name)!.id, dice }));
const byTable = (page: Page) => page.locator('[data-by-table]').filter({ visible: true }).first();
/** Окно своих кубиков закрывают крестиком: вопрос остаётся, и к нему возвращаются по плашке на карте. */
const diceOf = (page: Page) => page.locator('[data-dice-entry]').filter({ visible: true });
async function putAway(page: Page) {
  await diceOf(page).getByRole('button', { name: 'Закрыть', exact: true }).tap();
  await diceOf(page).waitFor({ state: 'detached' });
}
async function answer(phone: Phone) {
  const id = () => phone.ear.view!.prompts?.find(one => one.to === phone.ear.view!.self && one.kind !== 'check')?.id, now = await until('вопрос игроку', id);
  const folded = phone.page.locator('[data-part=dice-waiting]').filter({ visible: true });
  if (await folded.isVisible()) await folded.tap();
  // После поворота окно раскладывается заново: палец ждёт, пока кнопка встанет на место.
  let last = '';
  await until('кнопка на месте', async () => { const box = JSON.stringify(await byTable(phone.page).boundingBox()), still = box === last && box !== 'null'; last = box; return still; });
  await byTable(phone.page).tap();
  await until('ответ игрока', () => id() !== now);
}

/** What is open goes away for the question and is there again after the answer. lying: how the phone is held. */
async function through(stand: Stand, phone: Phone, what: string, lying = false) {
  const { page, owner } = phone, before = await windows(page), y = await page.evaluate<number>('scrollY');
  await shot(stand, phone, what + '. Открыто');
  await turnPhone(phone, lying);
  await hurt(stand, owner);
  await until(what + ': вопрос на карте', async () => asked(phone) === 1 && await onMap(page) && !(await windows(page)).length);
  await shot(stand, phone, what + '. Вопрос');
  await turnPhone(phone, true);
  // Two in a row are one way there: the second one comes while the roll of the first is still told.
  await answer(phone);
  await hurt(stand, owner);
  await until(what + ': второй вопрос', () => asked(phone) === 1);
  assert.equal(await onMap(page), true);
  await answer(phone);
  await shot(stand, phone, what + '. Ответ');
  await until(what + ': на том же месте', async () => (await windows(page)).join() === before.join() && !await onMap(page), 20_000);
  await turnPhone(phone, false);
  // The phone has been turned over on the way: the browser keeps the same line, not the same number.
  assert(Math.abs(await page.evaluate<number>('scrollY') - y) < 60, what + ': другое место страницы');
  await shot(stand, phone, what + '. Вернулись');
}

async function way(stand: Stand) {
  const { heroes: { mira } } = stand;
  await makeCampaign(stand, 'Медный берег');
  await makeLocation(stand, { name: 'Засада', cols: 14, rows: 9, entry: [at(1, 3), at(4, 6)], enemies: [['bugbear', at(4, 3)]] });
  await makeLocation(stand, { name: 'Привал', cols: 14, rows: 9 }, true);
  await curtain(stand, false);
  const home = await openHome(stand, mira);
  await makeHero(home);
  const phone = await openPhone(stand, mira), { page } = phone;
  await joinByFile(stand, phone, await takeToGame(stand, home), 'Аня');
  await throws(stand, mira, 'hand');

  // Between fights, a thing with a note.
  await openSheet(phone);
  await sheetTab(page, 'Вещи').tap();
  await page.locator('[data-mechanic=row]').first().tap();
  await itemNote(card(page)).fill('Отдать сестре мельника');
  await itemNote(card(page)).scrollIntoViewIfNeeded();
  await through(stand, phone, 'Между боями, вещь');
  assert.equal(await itemNote(card(page)).inputValue(), 'Отдать сестре мельника');
  await card(page).getByRole('button', { name: 'Закрыть', exact: true }).first().tap();

  // Инициативу здесь бросает стол: вопрос о ней проверяют другие сцены.
  await throws(stand, mira, 'table');
  await startFight(stand, 'Засада', [[phone, at(3, 4)]]);
  await throws(stand, mira, 'hand');
  await turnOf(stand, mira);
  await openSheet(phone);
  await sheetTab(page, 'Магия').tap();
  await page.locator('[data-mechanic=row]').filter({ visible: true }).first().tap();
  await card(page).waitFor();
  await through(stand, phone, 'В бою, заклинание');

  // He goes back without an answer, and the sign is all he hears of it. A lost connection changes nothing.
  await hurt(stand, mira);
  await until('вопрос на карте', () => onMap(page));
  await putAway(page);
  // С карты, на которой ждёт бросок, в лист ведёт карточка героя.
  await heroBadge(map(page)).first().tap();
  await openSheet(phone);
  await until('та же карточка', async () => (await windows(page)).length === 1);
  await sign(page).waitFor();
  await shot(stand, phone, 'Метка вопроса над карточкой');
  await turnPhone(phone, true);
  await shot(stand, phone, 'Метка вопроса над карточкой, лёжа');
  await turnPhone(phone, false);
  await network(phone, false);
  await shot(stand, phone, 'Метка без связи');
  await card(page).getByRole('button', { name: 'Закрыть', exact: true }).first().tap();
  await shot(stand, phone, 'Метка без связи на странице');
  await page.locator('[data-mechanic=row]').filter({ visible: true }).first().tap();
  await card(page).waitFor();
  await network(phone, true);
  assert.equal(await onMap(page), false);
  await sign(page).tap();
  await until('вопрос по метке', async () => await onMap(page) && !(await windows(page)).length);
  await turnPhone(phone, true);
  await answer(phone);
  await until('снова карточка', async () => (await windows(page)).length === 1, 20_000);
  await turnPhone(phone, false);

  const close = (closed: boolean) => asGm(stand, async line => void await line.send({ type: 'curtain', closed }));
  // The curtain comes down over an open question.
  await hurt(stand, mira);
  await until('вопрос на карте', () => onMap(page));
  await close(true);
  await until('вопрос в листе', async () => !await map(page).isVisible() && await diceOf(page).isVisible());
  await shot(stand, phone, 'Занавес, вопрос над карточкой');
  await turnPhone(phone, true);
  await shot(stand, phone, 'Занавес, вопрос над карточкой, лёжа');
  await turnPhone(phone, false);
  await putAway(page);
  await sign(page).tap();
  // Opened anew, the phone knows of it as well.
  await page.reload();
  await diceOf(page).waitFor();
  await shot(stand, phone, 'Занавес, страница заново');
  await answer(phone);
  await until('ответ под занавесом', () => !asked(phone));
  // The map tells nothing now, so the outcome stands in the place of the question and goes away by itself.
  const told = page.locator('[data-part=told-answer]');
  await until('итог под занавесом назван', async () => /^(?:Устоял|Не устоял)$/m.test(await told.innerText()));
  await shot(stand, phone, 'Занавес, итог броска');
  await told.waitFor({ state: 'detached' });
  await close(false);

  // Reloaded with a question: the map at once. The window has to be open first: a page reloaded in the same moment it opens loses its place
  // in the history of the browser, and the step back leaves it.
  await hurt(stand, mira);
  await diceOf(page).waitFor();
  await page.reload();
  await until('после перезагрузки вопрос на карте', async () => asked(phone) === 1 && await onMap(page));
  await turnPhone(phone, true);
  await answer(phone);
  await turnPhone(phone, false);

  // The editor, and a check of the GM, which takes nothing away.
  await openSheet(phone);
  await openMenu(page);
  await page.getByRole('button', { name: /Редактировать/ }).tap();
  await editorCancel(page).waitFor();
  await through(stand, phone, 'В бою, редактор', true);
  await check(stand, mira);
  await sign(page).waitFor();
  await shot(stand, phone, 'Проверка над редактором');
  assert.equal(await onMap(page), false);
  await page.getByRole('button', { name: 'Отмена', exact: true }).first().tap();
  await sheetTab(page, 'Вещи').tap();
  await sign(page).waitFor();
  await shot(stand, phone, 'Проверка на странице');
  await page.locator('[data-mechanic=row]').filter({ visible: true }).first().tap();
  await sign(page).waitFor();
  await shot(stand, phone, 'Проверка над карточкой');
  await turnPhone(phone, true);
  await shot(stand, phone, 'Проверка над карточкой, лёжа');
  await sign(page).tap();
  await until('проверка на карте', () => onMap(page));
  await shot(stand, phone, 'Проверка по метке');
  await byTable(page).tap();
  await until('проверка брошена', () => !asked(phone));
  await until('снова карточка', async () => (await windows(page)).length === 1, 20_000);
  await turnPhone(phone, false);
  await card(page).getByRole('button', { name: 'Закрыть', exact: true }).first().tap();
  await turnPhone(phone, true);
  await endFight(stand);

  // The new level over the map between fights.
  await asGm(stand, async line => void await line.send({ type: 'level', change: { kind: 'grant', heroes: [line.view.tokens.find(({ name }) => name === mira.name)!.id] } }));
  await page.locator('[data-part=level-raise]').tap();
  await levelStep(page).waitFor();
  await turnPhone(phone, false);
  await check(stand, mira);
  await sign(page).waitFor();
  await shot(stand, phone, 'Проверка над новым уровнем');
  await hurt(stand, mira);
  await until('вопрос вместо уровня', async () => await onMap(page) && !(await windows(page)).length);
  await turnPhone(phone, true);
  // Only the concentration has called him here. Whoever throws the own dice is shown the check next, and puts it off.
  await answer(phone);
  await until('осталась проверка', () => asked(phone) === 1);
  await until('кубики проверки', async () => /ГМ просит/.test(await diceOf(page).innerText().catch(() => '')));
  await putAway(page);
  await until('снова уровень', async () => (await windows(page)).length === 1, 20_000);
  await turnPhone(phone, false);
  await shot(stand, phone, 'Снова новый уровень');
}

if (import.meta.main) await live(way);
