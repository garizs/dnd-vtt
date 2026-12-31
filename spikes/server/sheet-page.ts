// Личный лист живёт в репозитории dnd-sheet и приходит сюда готовой сборкой. Метки стола есть только у частей стола внутри него.
// Поэтому все поиски по листу собраны здесь: сначала роли и собственные метки листа, потом устройство
// карточки. Классы не ищем и тут. Сменился лист — правится один файл, а не семьдесят сценариев.
import type { Frame, Locator, Page } from 'playwright';

/** Метки, которые ставит сам лист: dnd-sheet/src. */
export const sheetIds = [
  'ability-pick', 'hero-save', 'hero-open', 'hero-file', 'hero-file-card', 'hero-replace', 'hero-copy', 'hero-add', 'hero-file-cancel', 'hero-page', 'earlier-heroes',
  'sheet-open-session', 'sheet-refusal', 'hero-money-gp', 'hero-marks', 'tile-use',
] as const;
export type SheetId = typeof sheetIds[number];
export function sheetId<T extends SheetId>(name: T): T { return name; }

export type Tab = 'Лист' | 'Бой' | 'Магия' | 'Вещи' | 'Умения' | 'Лор' | 'Заметки';
type Scope = Pick<Page, 'getByRole' | 'locator' | 'getByTestId' | 'getByText'>;
/** Не часть листа: вложенный поиск в filter({ has }) идёт от найденного элемента, а не от области. */
type Whole = Page | Frame;

/** Страница героя. Та, которую бой отложил с открытым окном, лежит рядом спрятанной. */
export const heroPage = (page: Scope): Locator => page.getByTestId(sheetId('hero-page')).and(page.locator(':not([hidden])'));
/** Нижние вкладки. В бою на карте они спрятаны, но остаются в документе. */
export function sheetTabs(page: Whole): Locator {
  return heroPage(page).getByRole('navigation', { includeHidden: true }).filter({ has: page.locator('[aria-current=page]') });
}
export function sheetTab(page: Whole, name: Tab): Locator {
  return sheetTabs(page).getByRole('button', { name, exact: true });
}
/** Открытая вкладка, видна она или спрятана за картой. */
export function openTab(page: Scope, name: Tab): Locator {
  return heroPage(page).locator('[aria-current=page]').filter({ hasText: name });
}

/** Шапка листа: блок с портретом героя. */
export function sheetHeader(page: Scope): Locator {
  return sheetPortrait(page).locator('xpath=..');
}
/** Портрет в шапке: дома ведёт к списку героев, за столом открывает меню героя, а с новым уровнем — его. */
export function sheetPortrait(page: Scope): Locator {
  return heroPage(page).getByRole('button', { name: /^(?:К списку|Открыть меню героя|Открыть новый уровень .+)$/, includeHidden: true });
}
/** Имя открытого героя. */
export function heroTitle(page: Scope, name: string): Locator {
  return sheetHeader(page).getByText(name, { exact: true });
}
/** Имя и класс героя в шапке. Нажатие ведёт к списку. */
export function heroLabel(page: Scope): Locator {
  return page.getByRole('button', { name: /^(?:Сменить|Меню) героя · / });
}
/** Поле имени в редакторе героя: подпись стоит рядом и с полем не связана. */
export function heroNameField(page: Scope): Locator {
  return page.getByText('Имя персонажа', { exact: true }).locator('xpath=following-sibling::input');
}
/** Отмеченные галочки у надетых вещей и у оружия в руках. */
export function equippedItems(page: Scope): Locator {
  return page.getByRole('checkbox', { name: /^Надето или в руках · /, checked: true });
}
/** Шаг обычного повышения уровня: какой именно, говорит data-step. Заклинания выбирают в своей карточке, без него. */
export function levelStep(page: Scope): Locator {
  return page.locator('[data-step]');
}
/** Сколько новых заклинаний книги уже выбрано. */
export function bookCount(page: Scope): Locator {
  return page.getByText(/^Выбрано \d+ из \d+$/);
}
/** Герои на первом экране. */
export function heroCards(page: Scope, name?: string): Locator {
  const cards = page.getByRole('button', { name: /ур\. \d+$|Создание не закончено/ });
  return name === undefined ? cards : cards.filter({ hasText: name });
}

/** Кнопка «Стол» в меню «Персонаж». Видна, только пока меню открыто. */
export function tableButton(page: Scope, status?: 'connected' | 'paused' | 'attention'): Locator {
  const button = page.getByTestId(sheetId('sheet-open-session'));
  return status ? button.and(page.locator('[data-status=' + status + ']')) : button;
}
/** Меню «Персонаж» в шапке: стол, правка, копии. */
export async function openMenu(page: Scope) {
  await page.getByRole('button', { name: 'Меню', exact: true }).tap();
}
/** Личный лист докачивает рисунки уже после запуска. Дождаться, пока он готов к игре без сети. */
export async function offlineReady(page: Whole) {
  await openMenu(page);
  await page.getByRole('dialog').getByText('Лист готов к игре без сети', { exact: true }).waitFor({ timeout: 60_000 });
  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).tap();
}
export async function openTable(page: Scope) {
  await openMenu(page);
  await tableButton(page).tap();
}
/** Состояние связи написано на той же кнопке: заглянуть в меню, дождаться и закрыть. */
export async function tableStatus(page: Whole, status: 'connected' | 'paused' | 'attention') {
  await openMenu(page);
  await tableButton(page, status).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).tap();
  await tableButton(page).waitFor({ state: 'detached' });
}

/** Запас в личном бою, без стола: «Ци», осталось 3 из 5. */
export function resourceBar(page: Scope, name: string, left: number, max: number): Locator {
  return page.getByRole('button', { name: new RegExp('^' + name + ' · .* · ' + left + ' из ' + max + ' · ') });
}
/** Прежний бой списком, без карты. За столом его быть не должно. */
export function battleList(page: Scope): Locator {
  return page.locator('#combat-hp, #combat-attacks, #combat-spells');
}
/** Хиты в личном бою, без стола. */
export function hitPoints(page: Scope): Locator {
  return page.locator('#combat-hp').getByRole('button', { name: /^Хиты \d+ из \d+$/ });
}
export function hitPointsAre(page: Scope, value: number): Locator {
  return page.locator('#combat-hp').getByRole('button', { name: new RegExp('^Хиты ' + value + ' из \\d+$') });
}
/** Нажать на хиты, вписать число, выбрать «Урон» или «Лечение». */
export async function changeHitPoints(page: Scope, action: 'Урон' | 'Лечение', amount: number) {
  const card = page.locator('#combat-hp');
  if (await hitPoints(page).getAttribute('aria-expanded') !== 'true') await hitPoints(page).tap();
  await card.getByRole('textbox', { name: 'Хиты', exact: true }).fill(String(amount));
  await card.getByRole('button', { name: action, exact: true }).tap();
}
/** Атака в списке: нажать — бросить или прицелиться. */
export function attackRow(page: Scope, name: string): Locator {
  return page.locator('#combat-attacks').getByRole('button', { name: new RegExp('^' + name) });
}
/** Строки заклинаний, в бою и на вкладке «Магия». */
export function spellRows(page: Scope): Locator { return page.locator('[data-mechanic=row][data-kind=spell]'); }
/** Заклинание, умение или действие по номеру из каталога. В списке номер заклинания есть только
 * в рисунке, среди реакций боя он написан на строке. */
export function spellCard(page: Whole, id: string): Locator {
  const row = spellRows(page).filter({ has: page.locator('[data-art="spell:' + id + '"]') });
  return row.locator('button').first().or(page.locator('[data-spell="' + id + '"]'));
}
export function abilityCard(page: Scope, id: string): Locator { return page.locator('[data-act="' + id + '"]'); }
/** Открыть заклинание из книги на вкладке «Магия». Уровни там свёрнуты, кроме одного. */
export async function openSpell(page: Whole, level: 'Заговоры' | 'I уровень' | 'II уровень' | 'III уровень', name: string) {
  const group = page.getByRole('button', { name: new RegExp('^' + level), includeHidden: false }).and(page.locator('[aria-expanded]'));
  await group.waitFor();
  if (await group.getAttribute('aria-expanded') === 'false') await group.tap();
  await page.getByText(name, { exact: true }).first().tap();
}
/** Строка спасброска на вкладке «Лист». Проверка той же характеристики подписана так же, но стоит выше. */
export function saveRow(page: Scope, ability: string): Locator {
  return page.getByRole('button', { name: new RegExp('^' + ability + '\\s*[+−]\\d') }).last();
}
/** Показатель на вкладке «Лист»: плитка из подписи и числа. */
export function statTile(page: Scope, name: string): Locator {
  return page.locator('div').filter({ hasText: new RegExp('^' + name + '[+−-]?\\d') }).last();
}
/** Режим следующей к20: кнопка в шапке открывает выбор. */
export async function chooseMode(page: Whole, mode: 'Обычно' | 'С преимуществом' | 'С помехой') {
  await page.locator('[data-mechanic=roll-mode]').tap();
  await page.getByRole('dialog').getByRole('button', { name: mode, exact: true }).tap();
  await page.locator('[data-mechanic=roll-modes]').waitFor({ state: 'detached' });
}
/** Своя формула в окне «Кубы». */
export function diceFormula(page: Scope): Locator {
  return page.getByRole('textbox', { name: 'Формула броска', exact: true });
}
export function inspirationTile(page: Scope, active?: boolean): Locator {
  return page.getByRole('button', { name: active === undefined ? /^Вдохновение/ : active ? 'Вдохновение ★' : 'Вдохновение ☆' });
}

/** Вдохновение в личном бою, без стола. */
export function inspirationRow(page: Scope, active: boolean): Locator {
  return page.getByRole('button', { name: /^Вдохновение игрока/, pressed: active });
}

/** Ждать, пока на вкладке «Магия» потрачено столько ячеек. Считает по остаткам: «Ячейки II 1/2». */
export async function spentSlots(page: Page, count: number) {
  await page.waitForFunction(`(() => {
    const levels = Array.from(document.querySelectorAll('[data-mode=stock][aria-label^="Ячейки "]'));
    const spent = levels.map(level => level.getAttribute('aria-label').split(' ').at(-1).split('/').map(Number));
    return levels.length > 0 && spent.reduce((sum, [left, max]) => sum + max - left, 0) === ${count};
  })()`);
}

/** Окно с результатом броска. Закрывает его кнопка «Закрыть». */
export function rollResult(page: Whole): Locator {
  return page.locator('dialog[data-kind=roll][data-mode=result]');
}
/** Итог, когда кости остановились. Пока они катятся, у исхода нет числа. */
export function rollTotal(page: Whole): Locator {
  return rollResult(page).locator('[data-mechanic=outcome][data-total] > [aria-hidden] > :last-child > b');
}
/** Числа на гранях. Погашенная кость нарисована полупрозрачной. */
export function rollFaces(page: Whole): Locator { return rollResult(page).locator('[data-mechanic=rolled-die] svg text'); }
export function rollDropped(page: Whole): Promise<boolean[]> {
  return rollResult(page).locator('[data-mechanic=rolled-die]').evaluateAll(dice =>
    dice.map(die => Number(die.ownerDocument.defaultView!.getComputedStyle(die).opacity) < 1));
}
/** Прошлые броски в окне «Кубы», новые сверху. */
export function rollHistory(page: Scope): Locator {
  return page.getByRole('dialog').locator('[data-mechanic=history] > :last-child');
}

/** Сообщение сверху экрана: «Герой добавлен», «Вдохновение выдаёт мастер». */
export function sheetNotice(page: Whole): Locator {
  return page.getByRole('status').filter({ has: page.getByRole('button', { name: 'Скрыть', exact: true }) });
}
/** Причина отказа стола пузырём у нажатой кнопки. Гаснет сама и от следующего касания. */
export function sheetRefusal(page: Whole): Locator { return page.getByTestId(sheetId('sheet-refusal')); }
/** Рисунки на экране: ключ и показан ли он на самом деле. */
export function sheetDrawings(page: Whole): Promise<{ art: string; shown: boolean }[]> {
  return page.locator('[data-art]').evaluateAll(nodes => nodes.map(node => {
    const image = node.querySelector('img');
    return { art: node.getAttribute('data-art')!, shown: !node.hasAttribute('data-art-error') && !!image?.complete && image.naturalWidth > 0 };
  }));
}

/** Подсказка повернуть телефон: стоймя вместо карты боя. */
export function uprightHint(page: Scope): Locator { return page.getByRole('status').filter({ hasText: 'Поверните телефон' }); }
/** Герой в углу карты: портрет с хитами. Открывает его карточку. */
export function heroBadge(battle: Locator, name?: string): Locator {
  return battle.locator(name ? 'button[aria-label^=' + JSON.stringify(name + ', ') + ']' : 'button[aria-label]').filter({ has: battle.page().locator('[data-health]') }).first();
}
/** Страницы умений внизу карты: действия, заклинания по уровням, вещи. */
export function actionPages(battle: Locator): Locator { return battle.getByRole('navigation').locator('[data-key]'); }
/** «Добавить» на вкладке «Вещи», поиск в каталоге и строка «Добавлено · Щит» в нём. */
export function addItem(page: Scope): Locator { return heroPage(page).getByRole('button', { name: /Добавить$/ }); }
export function itemSearch(page: Scope): Locator { return page.getByRole('searchbox', { name: 'Поиск в каталоге', exact: true }); }
export function itemAdded(page: Scope, name: string): Locator { return page.getByRole('dialog').getByRole('status').filter({ hasText: 'Добавлено · ' + name }); }
/** Окно «Осмотреть» на телефоне. */
export function studyWindow(page: Scope): Locator { return page.getByRole('dialog', { name: /^Осмотр\. / }); }
/** Заметка в карточке вещи и название своей предыстории. */
export function itemNote(card: Locator): Locator { return card.getByRole('textbox', { name: 'Личная заметка' }); }
export function backgroundName(card: Locator): Locator { return card.getByRole('textbox', { name: 'Название предыстории' }); }
/** «Отмена» в шапке редактора героя: видна, пока редактор на экране. */
export function editorCancel(page: Scope): Locator { return page.getByRole('button', { name: 'Отмена', exact: true }); }

/** Дневник на вкладке «Заметки». Имя у поля одно и дома, и у стола. */
export function diaryField(page: Scope): Locator {
  return page.getByRole('textbox', { name: 'Заметки персонажа', exact: true });
}
/** Данные самого героя: имя, заметка. Не подписи интерфейса. */
export function heroText(page: Scope, text: string): Locator { return page.getByText(text, { exact: true }); }
