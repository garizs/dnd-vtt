/** Руки кампании вокруг боя: всё, что делают за столом между боями и вокруг программы. Каждая рука жмёт то же, что человек.
 *
 *   callRest, joinRest, beginRest, spendDie, doneRest, finishRest, readRest   отдых, где каждый отвечает своё
 *   grantLevel, revokeLevel, putOffLevel, beginLevel, growLevel                уровень у каждого свой
 *   asideHero, newHero                                                        «Не с нами» и новый герой того же игрока
 *   saveNow, backTo, heroBack, playApart, openOther                            сохранения и отдельная кампания
 *   openCopies, seatAgain                                                     кампания на другом компьютере и телефоны по новому адресу
 * Неделю вперёд, другой компьютер и стол без интернета даёт сам стенд: daysLater, otherComputer и offline у куска.
 */
import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import type { View } from '@vtt/shared/table/protocol.ts';
import { settle, tokenOf, viewOf, type Fight } from './battle-table.ts';
import { find, shows } from './find.ts';
import { acceptAtHome, bringByFile, enterMap, makeHero, openHome, openTv, saveHero, takeToGame, turnPhone, until, type Phone } from './hero-live.ts';
import type { LiveHero } from './hero-live-heroes.ts';
import { chooseLevel, levelOf, type Wants } from './level-hand.ts';
import { closePrep, id, part } from './prep-hand.ts';

const phoneOf = (f: Fight, name: string): Phone => {
  const phone = f.phones.get(name);
  if (!phone) throw Error(`Телефона у «${name}» нет`);
  return phone;
};
const restOf = (f: Fight) => viewOf(f).rest;
const stateOf = (f: Fight, name: string) => restOf(f)?.heroes.find(hero => hero.name === name)?.state;

// ── Отдых, где каждый отвечает своё ──

/** Мастер зовёт группу. Дальше каждый отвечает сам. */
export async function callRest(f: Fight, kind: 'short' | 'long') {
  const { page } = f.stand.gm, was = restOf(f)?.id;
  await part(page, 'rest-open').click();
  await page.locator(`[data-part=rest-offer][data-id=${kind}]`).click();
  await until('отдых предложен', () => restOf(f)?.phase === 'gather' && restOf(f)!.id !== was);
  // Погибшего и того, кто не с нами, не зовут.
  for (const [hero, { page, name }] of f.phones) if (stateOf(f, hero) === 'wait') await until(name + ': приглашение', async () => await part(page, 'rest-wait').isVisible() || await part(page, 'rest-strip').isVisible());
}
/** «Отдыхаю» или «Не сейчас». Второе ничего не отвечает: приглашение свёрнуто, мастер ждёт. */
export async function joinRest(f: Fight, name: string, yes = true) {
  const { page } = phoneOf(f, name);
  if (!yes) {
    await part(page, 'rest-wait').getByRole('button', { name: 'Не сейчас', exact: true }).tap();
    return void await part(page, 'rest-strip').waitFor();
  }
  if (await part(page, 'rest-strip').isVisible()) await part(page, 'rest-strip').tap();
  await part(page, 'rest-join').tap();
  await until(name + ' отдыхает', () => stateOf(f, name) === 'ready');
}
/** Мастер: «Начать с готовыми». Кто не ответил, остался без отдыха. */
export async function beginRest(f: Fight) {
  await part(part(f.stand.gm.page, 'rest'), 'begin').click();
  await until('группа отдыхает', () => restOf(f)?.phase === 'rest');
}
/** Кость хитов со своего телефона. */
export async function spendDie(f: Fight, name: string, count = 1) {
  const phone = phoneOf(f, name), dice = () => phone.ear.view?.rest?.dice?.length ?? 0;
  for (let n = 0; n < count; n++) {
    const before = dice();
    await phone.page.locator('[data-part=rest-choice] [data-id^=d]:visible').first().tap();
    await until(name + ' видит кость', () => dice() > before);
  }
}
/** «Готово». Кому выбирать нечего, того стол считает готовым сам. */
export async function doneRest(f: Fight, name: string) {
  const button = part(phoneOf(f, name).page, 'rest-done'), done = () => restOf(f)?.phase === 'over' || stateOf(f, name) === 'done';
  await until(name + ' выбирает или готов', async () => done() || await button.isVisible());
  // Экран мог закрыться сам между взглядом и касанием.
  if (!done()) await button.tap({ timeout: 4000 }).catch(error => { if (!done()) throw error; });
  await until(name + ' готов', () => restOf(f)?.phase === 'over' || stateOf(f, name) === 'done');
}
/** Мастер: «Закончить отдых» за тех, кто не нажал «Готово». */
export async function finishRest(f: Fight) {
  await part(part(f.stand.gm.page, 'rest'), 'finish').click();
  await until('отдых окончен', () => restOf(f)?.phase === 'over');
}
/** Что отдых дал каждому, по словам его телефона. После этого телефоны свободны. */
export async function readRest(f: Fight): Promise<Record<string, string>> {
  await until('отдых окончен', async () => {
    if (!restOf(f) || restOf(f)!.phase === 'over') return true;
    // «Собрать защитника?» спрашивают посреди отдыха, и телефон просит лечь: отдых ждёт ответа.
    const asked = [...f.phones.values()].filter(({ ear }) => ear.view?.prompts?.some(({ to }) => to === ear.view!.self));
    for (const phone of asked) await turnPhone(phone, true);
    if (asked.length) await settle(f);
    for (const phone of asked) await turnPhone(phone, false);
  }, 30_000);
  const told: Record<string, string> = {};
  for (const [name, { page }] of f.phones) {
    const over = part(page, 'rest-over');
    if (!phoneOf(f, name).ear.view?.rest?.heroes.some(hero => hero.name === name)) continue;
    await over.waitFor();
    told[name] = (await over.innerText()).replace(/\s+/g, ' ');
    await part(page, 'rest-next').tap();
    await over.waitFor({ state: 'detached' });
  }
  return told;
}

// ── Уровень у каждого свой ──

const levels = async (page: Page, open: boolean) => {
  const panel = part(page, 'level-panel');
  if (await panel.isVisible() !== open) await part(page, 'level-open').click();
  await panel.waitFor({ state: open ? 'visible' : 'detached' });
  return panel;
};
/** «Повысить всех» или только названных. */
export async function grantLevel(f: Fight, ...names: string[]) {
  const { page } = f.stand.gm, panel = await levels(page, true);
  if (!names.length) await part(panel, 'level-all').click();
  for (const name of names) await part(id(panel, tokenOf(f, name).id), 'level-grant').click();
  for (const name of names.length ? names : f.phones.keys()) await until(name + ': уровень дан', () => levelOf(f.stand, name).grow);
  await levels(page, false);
}
export async function revokeLevel(f: Fight, name: string) {
  const { page } = f.stand.gm, panel = await levels(page, true);
  await part(id(panel, tokenOf(f, name).id), 'level-revoke').click();
  await until(name + ': уровень отозван', () => !levelOf(f.stand, name).grow);
  await levels(page, false);
}
/** «Позже»: окно ушло, метка осталась. */
export async function putOffLevel(f: Fight, name: string) {
  const { page } = phoneOf(f, name);
  await part(page, 'level-later').tap();
  await part(page, 'level-news').waitFor({ state: 'detached' });
}
/** Открыть повышение: из окна «Уровень повышен!» или по метке на карте. Мастер видит «выбирает». */
export async function beginLevel(f: Fight, name: string) {
  const phone = phoneOf(f, name), raise = part(phone.page, 'level-raise');
  if (await raise.waitFor({ timeout: 2000 }).then(() => true, () => false)) await raise.tap();
  else {
    await turnPhone(phone, true);
    await enterMap(phone);
    await part(phone.page, 'level').filter({ visible: true }).first().tap();
  }
  await until(name + ' выбирает', () => levelOf(f.stand, name).choosing);
}
/** Пройти повышение до конца или до названного шага: features, spells, review. */
export async function growLevel(f: Fight, name: string, wants: Wants & { stop?: string } = {}) {
  const phone = phoneOf(f, name), { level } = levelOf(f.stand, name);
  if (!levelOf(f.stand, name).choosing) await beginLevel(f, name);
  await chooseLevel(phone, wants);
  if (!wants.stop) await until(`${name}: уровень ${level + 1}`, () => levelOf(f.stand, name).level === level + 1);
}

// ── Кто играет ──

/** «Не с нами» и «Вернуть героя на карту» в списке героев за столом. */
export async function asideHero(f: Fight, name: string, on = true) {
  const { page } = f.stand.gm, { id: hero } = tokenOf(f, name);
  await find(page, 'invite-open').first().click();
  await find(find(page, 'lobby-player', { id: hero }), 'lobby-aside').click();
  await until(name + (on ? ': не с нами' : ': снова на карте'), () => !!viewOf(f).aside?.includes(hero) === on);
  await closePrep(f.stand);
}
/** Строка героя в списке за столом, как её читает мастер. */
export async function lobbyRow(f: Fight, name: string): Promise<string> {
  const { page } = f.stand.gm;
  await find(page, 'invite-open').first().click();
  const words = await find(page, 'lobby-player', { id: tokenOf(f, name).id }).innerText();
  await closePrep(f.stand);
  return words.replace(/\s+/g, ' ');
}
/** Герой игрока погиб: дома он собрал нового и открыл его файл на том же телефоне. Прежний остался в кампании. */
export async function newHero(f: Fight, was: string, owner: LiveHero): Promise<Phone> {
  const { stand } = f, phone = phoneOf(f, was), home = await openHome(stand, owner);
  await makeHero(home);
  stand.watched?.find(({ ear }) => ear === phone.ear)?.watch.also(owner);
  await bringByFile(stand, phone, await takeToGame(stand, home), 'copy');
  const same = { ...phone, name: 'Телефон, ' + owner.name, owner };
  await until(owner.name + ' за столом', () => { const me = viewOf(f).tokens.find(({ name }) => name === owner.name); return me && phone.ear.view?.self === me.id; });
  stand.phones[stand.phones.indexOf(phone)] = same;
  f.phones.delete(was);
  f.phones.set(owner.name, same);
  return same;
}

// ── Сохранения ──

type Row = { /** own: названное мастером, return: «Перед возвратом», auto и moment: записанные столом сами. */ kind?: string; text?: string };
const saves = async (page: Page) => {
  await find(page, 'saves-open').first().click();
  await find(page, 'saves-window').waitFor();
  return find(page, 'saves-window');
};
const closeSaves = async (page: Page) => { await page.keyboard.press('Escape'); await find(page, 'saves-window').waitFor({ state: 'detached' }); };
async function rowOf(page: Page, { kind, text }: Row) {
  const window = await saves(page), rows = find(window, 'saves-row', kind ? { kind } : {}), row = (text === undefined ? rows : rows.filter({ hasText: text })).first();
  await row.waitFor();
  if (await row.getAttribute('aria-expanded') !== 'true') await row.click();
  return window;
}
/** Строки списка сохранений, как их читает мастер. */
export async function savesList({ stand: { gm: { page } } }: Fight): Promise<string> {
  const text = await (await saves(page)).innerText();
  await closeSaves(page);
  return text.replace(/\s+/g, ' ');
}
export async function saveNow({ stand: { gm: { page } } }: Fight, name: string) {
  const window = await saves(page);
  await find(window, 'saves-name').fill(name);
  await find(window, 'saves-now').click();
  await find(window, 'saves-row', { kind: 'own' }).filter({ hasText: name }).first().waitFor();
  await closeSaves(page);
}
/** «Вернуться сюда». Возвращает, что изменится: это сказано до нажатия. done: по чему видно, что игра та. */
export async function backTo(f: Fight, row: Row, done: (view: View) => unknown): Promise<string> {
  const { page } = f.stand.gm, window = await rowOf(page, row);
  await find(window, 'saves-return').first().click();
  const yes = find(page, 'saves-confirm'), told = await page.getByRole('dialog').filter({ has: yes }).innerText();
  await yes.click();
  await until('игра вернулась', () => !viewOf(f).saved?.returning && done(viewOf(f)), 30_000);
  await find(page, 'saves-window').waitFor({ state: 'detached' });
  return told.replace(/\s+/g, ' ');
}
/** Вернуть из сохранения одного героя, остальное остаётся как сейчас. */
export async function heroBack(f: Fight, row: Row, name: string): Promise<string> {
  const { page } = f.stand.gm, window = await rowOf(page, row);
  await find(window, 'saves-hero').filter({ hasText: name }).first().click();
  const yes = find(page, 'saves-confirm'), told = await page.getByRole('dialog').filter({ has: yes }).innerText();
  await yes.click();
  await find(page, 'saves-status').filter({ hasText: 'Герой возвращён' }).waitFor();
  await closeSaves(page);
  return told.replace(/\s+/g, ' ');
}
/** «Открыть отдельной кампанией»: нынешняя остаётся в списке. Возвращает имя новой. ТВ открывают её адресом заново. */
export async function playApart(f: Fight, row: Row): Promise<string> {
  const { page } = f.stand.gm, was = viewOf(f).campaign!.id, window = await rowOf(page, row);
  await find(window, 'saves-apart').first().click();
  const { name } = await until('открыта отдельная кампания', () => viewOf(f).campaign?.id !== was && viewOf(f).campaign, 30_000);
  await find(page, 'saves-window').waitFor({ state: 'detached' });
  await openTv(f.stand);
  return name;
}
/** Другая кампания из списка: «Стол», «Кампании». */
export async function openOther(f: Fight, name: string) {
  const { page } = f.stand.gm;
  await part(page, 'table-menu').click();
  await part(page, 'table-campaigns').click();
  await shows(page, 'campaign-select', name).first().click();
  await find(page, 'campaign-confirm').click();
  await until(`открыта «${name}»`, () => viewOf(f).campaign?.name === name, 30_000);
  await openTv(f.stand);
}

// ── Другой компьютер ──

/** Пустая программа спрашивает про другой компьютер. Мастер называет папку с копиями и открывает кампанию. */
export async function openCopies(f: Fight, folder: string, name: string): Promise<string> {
  const { page } = f.stand.gm, fresh = part(page, 'fresh');
  await fresh.waitFor();
  await find(fresh, 'campaign-folder').fill(folder);
  await find(fresh, 'campaign-folder').press('Enter');
  const found = fresh.locator('li').filter({ has: page.getByRole('button', { name: 'Открыть: ' + name, exact: true }) }).first();
  await found.waitFor({ timeout: 30_000 });
  const words = (await found.innerText()).replace(/\s+/g, ' ');
  await find(found, 'campaign-found').click();
  await until(`открыта «${name}»`, () => viewOf(f).campaign?.name === name, 60_000);
  await openTv(f.stand);
  return words;
}
/** У стола новый адрес: тот же телефон открывает его по QR и входит по своему нику. Файл не нужен. */
export async function seatAgain(f: Fight, name: string) {
  const phone = phoneOf(f, name), { page, ear, owner } = phone, { id: hero } = tokenOf(f, name);
  await page.goto(f.stand.origin + '/sheet/?code=' + viewOf(f).invite!.slice(-4));
  await find(page, 'game-return').tap();
  await find(page, 'return-name').fill(owner.key);
  await find(page, 'return-confirm').tap();
  const mine = find(page, 'return-choice').filter({ hasText: name }).first();
  await until(name + ' найден по нику', async () => ear.view?.self === hero || await mine.isVisible());
  if (await mine.isVisible()) await mine.tap();
  await until(name + ' снова за столом', () => ear.view?.self === hero);
}

/** Дома у игрока: лист с файлом стола открывается и без сети. Возвращает файл, который он оттуда принесёт. */
export async function homeWithout(f: Fight, name: string, work: (page: Page) => Promise<unknown>) {
  const phone = phoneOf(f, name), home = await openHome(f.stand, phone.owner), file = await saveHero(f.stand, phone);
  await makeHero(home);
  await acceptAtHome(home, file);
  await home.page.context().setOffline(true);
  await work(home.page);
  const back = await takeToGame(f.stand, home);
  assert(back.text, 'Файл из дома пуст');
  return back;
}
