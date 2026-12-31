import { no } from '@garizs/dnd-core/refusals';
import { conditionsOf, fallen, incapacitated } from '../../../shared/src/table/movement-speed.ts';
import type { Token } from '../../../shared/src/table/protocol.ts';
import { msg } from './i18n.ts';
export const ru = {
  incapacitated: msg(no.incapacitated),
  down: msg(no.down),
  dead: msg(no.dead), alive: msg(no.alive), tooLate: msg(no.tooLate),
  deathSave: msg(no.start),
  resending: msg('Отправим, когда вернётся связь'),
  object: msg('Предмет'), interact: msg('Взаимодействие с предметом без траты действия'),
  readyAction: msg('Подготовка'), readyHint: msg('Скажите мастеру, что и когда'),
  releaseAction: msg('Выполнить'), releaseHint: msg('Подготовленное действие'),
  released: msg('Выполнено'), noReaction: msg('Нет реакции'),
  spendInspiration: msg('Потратить Вдохновение'),
  inspirationGM: msg('Вдохновение выдаёт мастер. Когда звезда загорится, нажмите её, чтобы потратить Вдохновение.'),
  inspirationHint: msg('Преимущество на один бросок к20'),
  campaign: msg('Идёт другая кампания'), taken: msg('Герой открыт на другом телефоне'),
  waiting: msg('Бой ждёт другого игрока'),
  nick: msg('Такого ника или героя здесь нет. Проверьте, как он записан.'),
  duplicateHero: msg('Этот герой уже за столом. Попросите мастера передать его на этот телефон.'),
  answer: msg('Сначала ответьте на вопрос'),
  place: msg('Сначала место и инициатива'),
  aside: msg('Не с нами'), asideBack: msg('Снова с нами'), offMap: msg('Не на карте'),
  unready: msg('Готовы не все. Нажмите ещё раз, чтобы начать: остальных поставит и бросит за них стол.'),
  surprised: msg('Застигнут врасплох'),
  roll: msg('Так выпасть не могло'),
  rested: msg('Долгий отдых раз в 24 часа'),
  skipped: msg('Это действие роняет стол, поэтому пропущено'),
  level: msg('Новый уровень за столом даёт мастер'), fight: msg('После боя'),
  texts: msg('Записи не помещаются у стола. Сократите дневник или заметки к вещам.'),
  picture: msg('Картинки из этой записи больше нет, отменить её нельзя'),
  others: msg(no.others),
  unseen: msg(no.unseen),
  followed: msg('Уже добавлено'),
  bright: msg('Нужен тусклый свет или темнота'),
  unvisited: msg('Там вы не были'),
  spared: msg('Уже устоял'),
  unprovoked: msg('Никого не ранил'),
  unmarked: msg(no.unmarked), helpless: msg(no.helpless),
  prepared: msg('Заклинаний подготовлено больше, чем можно. Проверьте набор и нажмите «Готово» ещё раз.'),
  spendingConflict: msg('Сверьте уровень, хиты и лимиты. Новые параметры не позволяют сохранить текущие ресурсы героя.'),
  fit: msg('Фигуры или область выходят за край, либо крупная фигура встанет поперёк обрыва. Передвиньте их или подготовьте карту в отдельной сцене.'),
  title: msg('Стол ГМа'), gm: msg('Мастер'),
  display: msg('Экран стола'), play: msg('Игрок'), online: msg('На связи'), connecting: msg('Подключение…'),
  offline: msg(no.offline), close: msg('Закрыть'),
  openGM: msg('Для входа откройте окно приложения DndVtt на компьютере мастера, введите M и нажмите Enter. В режиме разработки откройте личную ссылку из терминала.'),
  openTV: msg('В окне мастера нажмите «Открыть ТВ».'),
  enter: msg('Войти в игру'), invitation: msg('Вход за стол'), code: msg('Код с экрана стола'),
  qr: msg('Сканируйте QR камерой телефона'), joinHint: msg('Подключитесь к Wi-Fi мастера и введите код с общего экрана.'),
  showQR: msg('Показать QR на ТВ'), hideQR: msg('Убрать QR с ТВ'),
  players: msg('Игроки'), name: msg('Имя'),
  save: msg('Сохранить'),
  look: msg('Облик героя'), portrait: msg('Загрузить портрет'), change: msg('Другой портрет'),
  clear: msg('Убрать портрет'), color: msg('Цвет рамки'), zoom: msg('Масштаб'), crop: msg('Сдвиньте фото внутри круга'),
  colors: [msg('Бирюзовый'), msg('Голубой'), msg('Сиреневый'), msg('Розовый'), msg('Коралловый'), msg('Золотой'), msg('Салатовый'), msg('Серебристый')],
  hp: msg('Хиты'),
  remove: msg('Удалить'),
  speed: msg('Скорость, фт за ход'), speedLock: msg('Во время боя скорость меняет мастер.'),
  dragging: msg('Мастер двигает героя'),
  range: msg(no.movement), blocked: msg('Нет прохода'), stale: msg(no.stale),
  otherTurn: msg(no.turn),
  duplicateScene: msg('Локация с таким названием уже есть.'),
  edge: msg('Стены или местность остаются за краем поля или не ложатся ровно в новые клетки. Сотрите их или выберите клетку другого размера.'),
  sceneChanged: msg('Локация изменилась. Проверьте карту перед действием.'),
  party: msg('Состав группы и параметры героев меняются на игровой карте.'),
  badImage: msg('Не удалось открыть изображение. Выберите JPG, PNG или WebP до 20 МБ.'),
  paused: msg('Пауза'),
  pending: msg('Ждём мастера'),
  invalid: msg('Проверьте поля и размер изображения.'), access: msg(no.now),
  occupied: msg(no.taken), full: msg('За столом уже восемь героев. Можно взять свободного'),
  login: msg('Место больше недоступно. Войдите снова.'), wrongCode: msg('Проверьте код на экране стола. После 10 ошибок подождите минуту.'),
  saveError: msg('Стол не сохранил, повторите'), offlineHero: msg(no.offline),
  noNetwork: msg('Для входа с телефона подключите компьютер мастера и телефоны к одной сети Wi-Fi и снова откройте приглашение. Если сетевой адрес не появился, перезапустите стол.'),

};

/** One code of the table means different things for different commands, and the common words would tell a lie there. */
export const commandRefusals: Partial<Record<string, Partial<Record<string, string>>>> = { sneak: { place: msg('Нужно укрытие') }, cast: { fit: msg('Внутри тесно') }, aside: {
  answer: msg('Сначала ответьте на вопрос'),
  fit: msg('На карте нет места для героя'),
} };

/** Why this figure cannot act at all, or nothing if it can. able: what it is going to do is neither an action nor a reaction. */
export function idle(token?: Token, able = false, down = false) {
  if (!token) return;
  return fallen(token) && !down ? ru.down : !able && incapacitated(conditionsOf(token)) ? ru.incapacitated : undefined;
}
