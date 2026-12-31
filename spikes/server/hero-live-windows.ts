/**
 * В-45 «в бою у игрока всегда экран боя» on the living stand of hero-live.ts: something is open in the sheet when the GM
 * calls to a fight. It leaves the screen at once, the fight is played with the finger, and afterwards it is there again.
 *
 *   node spikes/server/hero-live-windows.ts     two minutes, the pictures are in the folder it names
 */
import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import type { Cell } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { asGm, callToFight, curtain, endFight, endTurn, joinByFile, live, makeCampaign, makeHero, makeLocation, openHome, openPhone, openSheet, shot, startFight,
  strike, takeToGame, turnOf, turnPhone, until, writeDiary, type Phone, type Stand } from './hero-live.ts';
import { mark } from './hero-live-heroes.ts';
import { backgroundName, diaryField, editorCancel, heroBadge, itemNote, levelStep, openMenu, sheetTab, uprightHint } from './sheet-page.ts';

const at = (x: number, y: number): Cell => ({ x, y });
/** The windows on the screen, the lowest first. */
const windows = async (page: Page) => (await page.locator('dialog[open]').allInnerTexts()).map(text => text.trim().split('\n')[0]);
const card = (page: Page) => page.getByRole('dialog').last();

/** Whatever is open when the fight comes, is open after it. play: what the player does in his turn. */
async function through(stand: Stand, phone: Phone, what: string, play?: () => Promise<unknown>) {
  const { page } = phone, before = await windows(page);
  await shot(stand, phone, what + '. Открыто');
  await turnPhone(phone, false);
  // Nobody touches the phone: the call of the GM alone takes the screen.
  await callToFight(stand, 'Засада');
  const called = performance.now();
  await until(what + ': экран боя', async () => await uprightHint(page).isVisible() && !(await windows(page)).length);
  console.log(`${what}: экран боя через ${Math.round(performance.now() - called)} мс после того, как его увидел мастер`);
  await shot(stand, phone, what + '. Позвали в бой');
  await startFight(stand, 'Засада', [[phone, at(3, 4)]], true);
  assert.deepEqual(await windows(page), []);
  await shot(stand, phone, what + '. Бой');
  await play?.();
  assert.deepEqual(await windows(page), []);
  await endFight(stand);
  await turnPhone(phone, false);
  if (before.length) await until(what + ': на том же месте', async () => (await windows(page)).join() === before.join(), 20_000);
  await shot(stand, phone, what + '. После боя');
}

async function way(stand: Stand) {
  const { heroes: { mira } } = stand;
  await makeCampaign(stand, 'Медный берег');
  await makeLocation(stand, { name: 'Привал', cols: 14, rows: 9 }, true);
  await makeLocation(stand, { name: 'Засада', cols: 14, rows: 9, entry: [at(1, 3), at(4, 6)], enemies: [['bugbear', at(4, 3)]] });
  await curtain(stand, false);
  const home = await openHome(stand, mira);
  await makeHero(home);
  const phone = await openPhone(stand, mira), { page } = phone;
  await joinByFile(stand, phone, await takeToGame(stand, home), 'Аня');
  await openSheet(phone);

  // A thing with a note, the finger still in the field. The diary has been written a moment before.
  const diary = await writeDiary(page, 'Паром ходит до заката.');
  await sheetTab(page, 'Вещи').tap();
  await page.locator('[data-mechanic=row]').first().tap();
  const note = itemNote(card(page));
  await note.fill('Отдать сестре мельника');
  await note.scrollIntoViewIfNeeded();
  await through(stand, phone, 'Вещь с заметкой', async () => {
    await turnOf(stand, mira);
    await strike(stand, phone, mark('mira-rapier-name'), at(4, 3));
    await shot(stand, phone, 'Удар');
    // In the fight the sheet opens anew, and so does the same thing.
    await openSheet(phone);
    await sheetTab(page, 'Вещи').tap();
    await page.locator('[data-mechanic=row]').filter({ visible: true }).first().tap();
    await card(page).waitFor();
    await shot(stand, phone, 'Та же вещь посреди боя');
    await card(page).getByRole('button', { name: 'Закрыть', exact: true }).first().tap();
    await sheetTab(page, 'Бой').tap();
    await turnPhone(phone, true);
    await endTurn(stand);
  });
  assert.equal(await note.inputValue(), 'Отдать сестре мельника');
  await card(page).getByRole('button', { name: 'Закрыть', exact: true }).first().tap();
  await sheetTab(page, 'Заметки').tap();
  assert.equal(await diaryField(page).inputValue(), diary);

  // A window of the editor.
  await openMenu(page);
  await page.getByRole('button', { name: /Редактировать/ }).tap();
  await page.getByRole('button', { name: /(?:^|\s)(?:Своя|Изменить свою)/ }).first().tap();
  const named = backgroundName(card(page));
  await named.fill('Паромщик');
  await through(stand, phone, 'Окно в редакторе');
  assert.equal(await named.inputValue(), 'Паромщик');
  await card(page).getByRole('button', { name: 'Закрыть', exact: true }).first().tap();
  await editorCancel(page).tap();

  // The new level, with a description open over the choice.
  await asGm(stand, async line => void await line.send({ type: 'level', change: { kind: 'grant', heroes: [line.view.tokens.find(({ name }) => name === mira.name)!.id] } }));
  await page.locator('[data-part=level-raise]').tap();
  await levelStep(page).waitFor();
  await levelStep(page).getByRole('button', { name: /Дополнительная атака/ }).last().tap();
  await until('описание поверх выбора', async () => (await windows(page)).length === 2);
  await through(stand, phone, 'Новый уровень');
  await card(page).getByRole('button', { name: 'Закрыть', exact: true }).first().tap();
  await card(page).getByRole('button', { name: 'Закрыть', exact: true }).first().tap();

  // A card over the map between fights.
  await sheetTab(page, 'Бой').tap();
  await turnPhone(phone, true);
  await heroBadge(page.getByTestId(testId('next-phone')), mira.name).tap();
  await card(page).waitFor();
  await through(stand, phone, 'Карточка на карте');
}

if (import.meta.main) await live(way);
