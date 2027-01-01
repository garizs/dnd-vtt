/** Руки спокойного вечера: всё, что люди делают за столом, пока боя нет. Каждая жмёт то же, что человек.
 *
 *   makeHere, bringBetter                 герой с нуля на телефоне и он же, дособранный дома
 *   stroll, together                      все ходят сразу, двое тычут в одну клетку
 *   study, sayMood                        «Осмотреть» и ответ мастера о намерении
 *   askSkill                              мастер просит проверку
 *   showPicture, mapBack                  портрет или письмо на ТВ и обратно к карте
 *   giveGold, takeItem, wear              деньги от мастера, вещь и доспех в листе
 *   pocket                                телефон убрали в карман и достали
 */
import { writeFile } from 'node:fs/promises';
import type { Page } from 'playwright';
import { settle, tokenOf, touchCell, viewOf, type Fight } from './battle-table.ts';
import { find } from './find.ts';
import { bringByFile, drawnPicture, enterMap, heroIn, makeHero, openHome, openSheet, saveHero, takeToGame, turnPhone, until, type Phone } from './hero-live.ts';
import type { LiveHero } from './hero-live-heroes.ts';
import { battle } from './hud.ts';
import { closePrep, part } from './prep-hand.ts';
import { addItem, equippedItems, itemAdded, itemSearch, sheetTab, studyWindow } from './sheet-page.ts';

type At = { x: number; y: number };
const phoneOf = (f: Fight, name: string): Phone => {
  const phone = f.phones.get(name);
  if (!phone) throw Error(`Телефона у «${name}» нет`);
  return phone;
};
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, ...(typeof name === 'string' && { exact: true }) });

// ── Герой с нуля ──

/** «Создать героя с листом»: по шагам, как его собрал бы новичок. На телефоне за столом есть только SRD, чужие книги живут в личном листе. */
export async function makeHere(f: Fight, phone: Phone, { level, kind, race, nickname }: { level: number; kind: string; race: string; nickname: string }): Promise<string[]> {
  const { page, owner } = phone, title = page.locator('h1, h2').first(), start = button(page, 'Начать играть'), steps: string[] = [];
  await find(page, 'game-create').tap();
  for (let n = 1; n < level; n++) await button(page, 'Больше').first().tap();
  await button(page, kind).first().tap();
  for (let n = 0; n < 16 && !await start.isVisible(); n++) {
    const said = (await title.innerText()).trim();
    steps.push(said);
    if (said === 'Раса') await button(page, race).first().tap();
    const name = page.getByRole('textbox', { name: /^Имя/ }).first(), take = button(page, 'Взять и дальше');
    if (await name.isVisible()) await name.fill(owner.name);
    await (await take.isVisible() ? take : button(page, 'Далее')).tap();
    await until('следующий шаг после «' + said + '»', async () => await start.isVisible() || (await title.innerText()).trim() !== said, 5000);
  }
  await start.tap();
  // Номер героя берём из памяти самого телефона, пока стол о герое ещё не слышал. Ответ стола своим его не делает.
  const { id } = await until(owner.name + ' собран на телефоне', () => heroIn(page, owner.name).catch(() => undefined), 5000);
  f.stand.watched?.find(({ ear }) => ear === phone.ear)?.watch.also({ text: JSON.stringify({ id }) });
  await seat(f, phone, nickname);
  return steps;
}
/** Герой уже открыт на этом телефоне: «За стол с этим героем», ник, «Подключиться». */
async function seat({ stand }: Fight, { page, owner }: Phone, nickname: string) {
  const join = find(page, 'game-join'), nick = find(page, 'sheet-nickname');
  await join.or(nick).first().waitFor();
  if (!await nick.isVisible()) await join.tap();
  await nick.fill(nickname);
  await find(page, 'sheet-join').tap();
  await until(owner.name + ' за столом', () => stand.gm.ear.view!.tokens.some(({ name }) => name === owner.name));
}
/** Игрок унёс героя домой, дособрал его там с личными книгами и принёс обратно тем же героем. Дома дособирает файл: правку листа играют другие шаги. */
export async function bringBetter(f: Fight, better: LiveHero) {
  const { stand } = f, phone = phoneOf(f, better.name), away = await saveHero(stand, phone), home = await openHome(stand, better);
  await makeHero(home);
  const file = await takeToGame(stand, home), ready = JSON.parse(file.text);
  ready.character.id = JSON.parse(away.text).character.id;
  await writeFile(file.path, file.text = JSON.stringify(ready));
  await bringByFile(stand, phone, file, 'replace');
  await until(better.name + ' вернулся дособранным', () => phone.ear.view?.sheet?.characterId === ready.character.id && viewOf(f).tokens.some(({ name }) => name === better.name));
}

// ── Карта без боя ──

const onMap = async (f: Fight, name: string) => { const phone = phoneOf(f, name); await turnPhone(phone, true); await enterMap(phone); return phone; };
const spot = (f: Fight, name: string) => { const { x, y } = tokenOf(f, name); return `${x}:${y}`; };
/** Палец на клетку. Сказать «Идти», если стол переспросил. */
async function step(f: Fight, name: string, to: At) {
  const phone = phoneOf(f, name), ask = battle(phone.page).locator('[data-part=ask]'), was = spot(f, name);
  await touchCell(phone, to);
  await until(name + ' пошёл, или его спросили', async () => spot(f, name) !== was || await ask.isVisible(), 2500).catch(() => {});
  if (await ask.isVisible()) await battle(phone.page).locator('[data-main]').first().tap();
}
/** Все идут одновременно, никто никого не ждёт. Кто не дошёл, назван. */
export async function stroll(f: Fight, ways: readonly (readonly [name: string, to: At])[]) {
  for (const [name] of ways) await onMap(f, name);
  await Promise.all(ways.map(([name, to]) => step(f, name, to)));
  for (const [name, to] of ways) await until(`${name} дошёл до ${to.x}:${to.y}, а стоит на ${spot(f, name)}`, () => spot(f, name) === `${to.x}:${to.y}`, 5000);
}
/** Двое в одну клетку сразу. Возвращает, кто встал и что сказали второму. */
export async function together(f: Fight, to: At, one: string, two: string): Promise<{ stood: string[]; said: string }> {
  for (const name of [one, two]) await onMap(f, name);
  const words = new Map<string, string>(), hear = async (name: string) => { for (let n = 0; n < 12; n++) { const text = await phoneOf(f, name).page.locator('[role=status]:visible, [role=alert]:visible').allInnerTexts().catch(() => []); words.set(name, (words.get(name) ?? '') + ' ' + text.join(' ')); await phoneOf(f, name).page.waitForTimeout(120); } };
  await Promise.all([step(f, one, to), step(f, two, to), hear(one), hear(two)]);
  const stood = [one, two].filter(name => spot(f, name) === `${to.x}:${to.y}`), late = [one, two].find(name => !stood.includes(name));
  return { stood, said: (late && words.get(late) || '').replace(/\s+/g, ' ').trim() };
}
/** «Осмотреть»: коснуться существа и выбрать, чем узнаёшь. Окно остаётся открытым. */
export async function study(f: Fight, name: string, target: string, way: 'lore' | 'perception' | 'insight') {
  const { page } = await onMap(f, name), window = studyWindow(page);
  await touchCell(phoneOf(f, name), tokenOf(f, target));
  await window.waitFor();
  await window.locator(`[data-way=${way}]`).tap();
  await settle(f);
  return window;
}
export async function closeStudy(f: Fight, name: string) {
  const { page } = phoneOf(f, name);
  // Крестик окна последний: выше него может лежать плашка броска.
  await studyWindow(page).getByRole('button', { name: 'Закрыть', exact: true }).last().tap();
  await studyWindow(page).waitFor({ state: 'detached' });
}
/** Мастер отвечает, что у существа на уме: готовым словом или своим. */
export async function sayMood(f: Fight, target: string, words: string) {
  const { page } = f.stand.gm, form = page.locator(`[data-part=mood][data-id]`).filter({ hasText: target }).first(), ready = form.locator('[data-part=ready]').filter({ hasText: words });
  await form.waitFor();
  if (await ready.count()) await ready.first().click();
  else { await form.locator('[data-part=words] input, input[data-part=words]').first().fill(words); await form.locator('[data-part=send]').click(); }
  await form.waitFor({ state: 'detached' });
}
/** Мастер просит проверку навыка у названных. Нажатие на навык сразу спрашивает. */
export async function askSkill(f: Fight, names: readonly string[], skill: string, { dc = 0, secret = false } = {}) {
  const { page } = f.stand.gm, tool = page.locator('[data-part=tools] [data-id=ask]').first(), panel = part(page, 'tool-panel');
  await tool.click();
  await panel.waitFor();
  for (const { id, name, kind, away } of viewOf(f).tokens) if (kind === 'hero' && !away && !names.includes(name)) await panel.locator(`[data-id="${id}"]`).click();
  const more = part(panel, 'dc').getByRole('button').last();
  for (let n = 0; n < dc; n++) await more.click();
  if (secret) await part(panel, 'secret').click();
  await panel.locator(`[data-id="${skill}"]`).click();
  await page.keyboard.press('Escape');
}

// ── ТВ ──

/** «Портрет, письмо, улика»: портрет участника или рисунок с этого компьютера. Сначала видит мастер. */
export async function showPicture(f: Fight, { of, caption, file }: { of?: string; caption?: string; file?: string }) {
  const { page } = f.stand.gm;
  await part(page, 'show-menu').click();
  await part(page, 'picture').click();
  const form = find(page, 'presentation-editor');
  await form.waitFor();
  if (of) await find(form, 'presentation-portraits').getByRole('button').filter({ hasText: of }).click();
  else await find(page, 'presentation-file').setInputFiles({ name: (file ?? 'письмо') + '.webp', mimeType: 'image/webp', buffer: await drawnPicture({ cols: 8, rows: 6 }) });
  if (caption !== undefined) await find(page, 'presentation-caption').fill(caption);
  await until('картинка готова', () => find(page, 'presentation-submit').isEnabled());
  await find(page, 'presentation-submit').click();
  await form.waitFor({ state: 'detached' });
  await find(f.stand.tv.page, 'presentation-image').waitFor();
}
/** «Вернуть карту». */
export async function mapBack(f: Fight) {
  const { page } = f.stand.gm;
  await part(page, 'show-menu').click();
  await part(page, 'map-back').click();
  await until('карта на ТВ', () => !f.stand.tv.ear.view?.presentation);
  await page.keyboard.press('Escape');
}
/** Где на экране телефона начинается карта и какого она размера: по этому видно, на месте ли она. */
export const mapSpot = async (f: Fight, name: string) => { const box = await find(phoneOf(f, name).page, 'next-field').locator('> div').first().boundingBox(); return box && [box.x, box.y, box.width].map(Math.round).join(' '); };

// ── Деньги и вещи ──

/** «Дать золото» в списке героев за столом. */
export async function giveGold(f: Fight, name: string, gp: number) {
  const { page } = f.stand.gm, { id } = tokenOf(f, name);
  await find(page, 'invite-open').first().click();
  await find(find(page, 'lobby-player', { id }), 'lobby-reward').click();
  await find(page, 'reward-gp').fill(String(gp));
  await find(page, 'reward-confirm').click();
  await find(page, 'reward-gp').waitFor({ state: 'detached' });
  await closePrep(f.stand);
}
/** «Вещи» → «Добавить» → найти → взять. */
export async function takeItem(f: Fight, name: string, item: string) {
  const phone = phoneOf(f, name), { page } = phone;
  await openSheet(phone);
  await sheetTab(page, 'Вещи').tap();
  await addItem(page).tap();
  await itemSearch(page).fill(item);
  // Ищут вещь по названию. Лежит она не в той половине каталога — лист сам говорит, в какой.
  const add = button(page, `Сразу добавить «${item}»`), elsewhere = part(page, 'elsewhere');
  await add.or(elsewhere).first().waitFor();
  if (!await add.isVisible()) await elsewhere.tap();
  await add.tap();
  await itemAdded(page, item).waitFor();
  await page.locator('dialog[open]').last().getByRole('button', { name: 'Закрыть', exact: true }).tap();
}
/** Галочка «Надето или в руках» у вещи. */
export async function wear(f: Fight, name: string, item: string) {
  const { page } = phoneOf(f, name), box = page.getByRole('checkbox', { name: 'Надето или в руках · ' + item });
  await box.tap();
  await equippedItems(page).filter({ has: page.locator(`xpath=self::*[contains(@aria-label,"${item}")]`) }).first().waitFor();
}

/** Телефон погас и лежал в кармане: система выгрузила страницу, игрок открыл её снова. */
export async function pocket(f: Fight, name: string) {
  const { page, ear } = phoneOf(f, name), before = ear.opened;
  await page.goto('about:blank');
  await page.goBack();
  await until(name + ' снова за столом', () => ear.opened > before && ear.view?.self);
}
