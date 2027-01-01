import type { LogKind } from '@vtt/shared/table/game-log.ts';
import type { Command } from '@vtt/shared/table/protocol.ts';
type LinkCause = 'walk' | 'place' | 'chase' | 'ray' | 'burst' | 'aura' | 'declared';
import type { Campaign } from './locations.ts';
import { leveled, sheetAct } from './log-facts.ts';

/* The only description of what a command may do. A new command does not
 * compile without a line here, and stays closed to players until it says so. */

type Entry = {
  kind: LogKind;
  /** «Перемещение» in the journal, «Отменить перемещение» on the button. */
  title: string; label?: string;
  /** The creature named in the command acts and pays: what it paid returns only
   * until it acts again. */
  pays?: true;
  /** About the whole group: the entry names nobody. */
  whole?: true;
  /** Why the entry cannot be undone, always or for this command. */
  locked?: string | ((cmd: Command) => string | undefined);
  /** What exactly this command changes, when one kind of command does different things. Else the title. */
  told?: (cmd: Command, before: Campaign, after: Campaign) => string | undefined;
  /** This very command belongs to the fight, like a card played on the map. */
  fights?: (cmd: Command, before: Campaign, after: Campaign) => boolean;
};
type Description = {
  /** A player may send it, for the hero of this seat only. */
  player?: true;
  /** A player may send it while the map is closed, and the GM while a picture is on the screen. */
  offMap?: true | ((cmd: Command) => boolean);
} & (
  | { entry: Entry }
  /** Leaves no trace in the journal. title: what the GM reads when it is skipped, see running.ts. */
  | { entry: null; title: string }
);

const access = 'Доступ игрока не отменяется. Закройте место или уберите героя.';
const silent = (title: string): Description => ({ entry: null, title });
const by = (kind: LogKind, title: string, label?: string, extra: Partial<Entry> = {}): Description =>
  ({ entry: { kind, title, label: label ?? title[0]!.toLowerCase() + title.slice(1), ...extra } });
const player = (description: Description): Description => ({ ...description, player: true });
const offMap = (description: Description, when: true | ((cmd: Command) => boolean) = true): Description => ({ ...description, offMap: when });
const pays = { pays: true } as const;
const things = { wall: 'стены', door: 'двери', window: 'окна' };
const terrainTitle = (change: Extract<Command, { type: 'terrain' }>['change']) => change.kind === 'brush' ? 'Изменение трудной местности'
  : change.kind === 'remove' ? 'Удаление преграды' : change.kind === 'draw' ? 'Добавление ' + things[change.material]
  : change.kind === 'edit' && change.material === 'door' ? change.secret ? 'Потайная дверь' : change.closed ? 'Закрытие двери' : 'Открытие двери' : undefined;

/** The GM begins a fight, ends it, passes the turn to anybody or lets the same creature have it anew. */
const turnTitle = (cmd: Command, { scenes, selectedId }: Campaign) => {
  if (cmd.type !== 'turn') return;
  if (!cmd.id) return 'Конец боя';
  // A hero may have the turn in the fights of several scenes. The GM passes it in the one he looks at.
  const was = scenes.find(s => s.id === (cmd.context ?? selectedId));
  return !was?.initiative ? 'Начало боя' : was.turn === cmd.id ? 'Новый ход' : undefined;
};

/** Of all changes of a sheet these are looked for by their names. The ability or the thing itself is named by the facts. */
const ofSheet = (cmd: Command, before: Campaign, after: Campaign) =>
  leveled(cmd, before, after) ? 'Новый уровень' : sheetAct(cmd, before, after) ? 'Действие' : undefined;

export const commands: Record<Command['type'], Description> = {
  // Connection and temporary signals.
  login: silent('Вход'), checkRoute: silent('Проверка пути'), drag: silent('Перетаскивание миниатюры'), signal: silent('Линейка'),
  selectAddress: silent('Сеть для телефонов'), qr: silent('Код входа на ТВ'), selectScene: silent('Выбор сцены'), undo: silent('Отмена'),

  battle: player(by('fight', 'Действие', undefined, pays)),
  battlePreview: player(silent('Прицел')),
  answerPreview: player(silent('Прицел')),
  move: player(by('fight', 'Перемещение', undefined, pays)),
  action: player(by('fight', 'Ресурсы хода', undefined, pays)),
  slots: offMap(player(by('fight', 'Ячейки', undefined, pays))),
  adjust: offMap(player(by('fight', 'Запасы', undefined, pays))),
  lair: by('scene', 'Действия логова'),
  lairAct: by('fight', 'Логово', 'действие логова'),
  // Ответ записывается вместе с действием, к которому он относится.
  answerPrompt: offMap(player(by('fight', 'Ответ', undefined, pays))),
  // The sheet sends new numbers. Everything else of the same command belongs to a fight on the map.
  fall: by('fight', 'Падение'),
  health: offMap(player(by('fight', 'Изменение хитов')), cmd => cmd.type === 'health' && cmd.change.kind === 'set'),
  inspiration: offMap(player(by('fight', 'Изменение Вдохновения'))),
  defeat: by('fight', 'Отметка поражения', 'отметку поражения'),
  effect: by('fight', 'Эффекты'),
  effectOrder: offMap(player(by('fight', 'Порядок эффектов'))),
  releaseFocus: offMap(player(by('fight', 'Прекращение концентрации'))),
  time: by('fight', 'Время вне боя'),
  roll: player(by('fight', 'Бросок', undefined, { locked: 'Бросок ничего не менял.' })),
  advance: player(by('fight', 'Переход хода')),
  turn: by('fight', 'Переход хода', undefined, { told: turnTitle }),
  initiative: by('fight', 'Очередь'),
  finishInitiative: by('fight', 'Завершение сбора инициативы'),
  initiativeRoll: player(by('fight', 'Бросок инициативы')),
  placeHero: player(by('fight', 'Место героя', 'место героя')),
  surprise: by('fight', 'Застигнутые врасплох', 'отметку «Врасплох»'),
  callWave: by('fight', 'Подкрепление', 'подкрепление'),
  opportunities: by('fight', 'Настройка реакций', 'настройку реакций'),
  push: by('fight', 'Толчок'),
  study: player(by('fight', 'Осмотр', undefined, pays)),
  mood: by('fight', 'Намерение врага'),
  askCheck: by('fight', 'Просьба о проверке', 'просьбу о проверке'),
  check: player(by('fight', 'Проверка', 'проверку')),
  mobDice: by('fight', 'Кубики мобов', 'выбор кубиков'),
  // How a player likes to play is nobody else's business. Chances change nothing.
  habit: offMap(player(silent('Настройки героя'))),
  without: by('fight', 'Бой без ожидания', 'бой без ожидания', { locked: 'Герой снова у игрока, как только вернётся телефон.' }),

  terrain: by('field', 'Изменение преград или правил движения', undefined, { told: cmd => cmd.type === 'terrain' ? terrainTitle(cmd.change) : undefined }),
  fog: by('field', 'Изменение тумана'),
  lighting: by('field', 'Освещение и зрение героев'),
  mark: by('field', 'Изменение метки'),
  area: by('field', 'Область'),
  zone: by('field', 'Изменение зоны входа', undefined, { told: cmd => cmd.type === 'zone' && cmd.layer === 'cover' ? 'Изменение укрытия' : undefined }),
  place: by('field', 'Место на поле'),
  map: by('field', 'Смена карты', 'смену карты'),
  calibrate: by('field', 'Настройка карты', 'настройку карты'),
  takeMap: by('field', 'Карта из другой сцены', 'карту из другой сцены'),
  erase: by('field', 'Ластик'),

  add: by('scene', 'Добавление мобов'),
  cloneMob: by('scene', 'Ещё один такой же', 'копию фигуры'),
  minorMobs: by('scene', 'Кого не считать в сложности', 'отметку «Не считать»'),
  renewMob: by('scene', 'Обновление моба', 'обновление моба'),
  // From the lobby, without a cell: a picture on the TV is no reason to wait.
  addHero: offMap(by('scene', 'Добавление героя'), cmd => cmd.type === 'addHero' && !cmd.at),
  edit: player(by('scene', 'Правка участника', 'правку участника')),
  figure: by('scene', 'Размер, сторона и поворот миниатюры', 'размер, сторону и поворот миниатюры'),
  reveal: by('scene', 'Настройки карточки противника'),
  hide: by('scene', 'Видимость'),
  group: by('scene', 'Изменение группы'),
  known: by('scene', 'Знание о враге'),
  remove: by('scene', 'Удаление участника'),
  createScene: by('scene', 'Создание сцены'),
  updateScene: by('scene', 'Правка сцены', 'правку сцены'),
  copyScene: by('scene', 'Копирование сцены'),
  reorderScene: by('scene', 'Перестановка сцен', 'перестановку сцен'),
  deleteScene: by('scene', 'Удаление сцены'),
  startScene: by('scene', 'Начало боя', 'начало боя'),
  wave: by('scene', 'Подкрепления', 'подкрепления'),
  assignWave: by('scene', 'Подкрепления', 'подкрепления'),

  showScene: by('show', 'Переход на другую сцену'),
  camera: by('show', 'Ракурс ТВ', 'ракурс ТВ'),
  curtain: by('show', 'Заставка', 'заставку'),
  present: by('show', 'Показ картинки'),

  reward: offMap(by('party', 'Золото', 'выдачу золота')),
  rest: player(by('party', 'Отдых', 'отдых', { whole: true })),
  inventory: offMap(player(by('party', 'Вещи и деньги'))),
  hero: offMap(player(by('party', 'Лист героя', 'правку листа', { told: ofSheet, fights: (...edit) => !!sheetAct(...edit) }))),
  level: offMap(player(by('party', 'Разрешение на уровень'))),
  heroFile: offMap(player(by('party', 'Замена героя', 'замену героя', {
    told: cmd => cmd.type === 'heroFile' && cmd.way === 'copy' ? 'Копия героя' : undefined,
    locked: cmd => cmd.type === 'heroFile' && cmd.way === 'copy' ? 'За копией уже сидит игрок. Лишнего героя можно удалить с карты.' : undefined,
  }))),
  // Which of the two it was, the line of the journal says.
  aside: by('party', 'Кто с нами', undefined, { locked: 'Героя вернёт кнопка «Снова с нами».' }),
  join: by('party', 'Вход игрока', undefined, { locked: access }),
  returnHero: by('party', 'Возвращение игрока', undefined, { locked: access }),
  revoke: by('party', 'Закрытие места', undefined, { locked: access }),
  reseat: by('party', 'Пересадка игрока', undefined, { locked: access }),
};

/** Whether this command does without the map. */
export const opensOffMap = (cmd: Command): boolean => {
  const { offMap } = commands[cmd.type];
  return typeof offMap === 'function' ? offMap(cmd) : !!offMap;
};

/** What goes on by itself after a command: a link of the chain, see chain.ts. */
export const links: Record<LinkCause, Description> = {
  walk: by('fight', 'Перемещение', undefined, pays),
  place: by('fight', 'Место на поле', undefined, pays),
  chase: by('fight', 'Удар вслед', undefined, pays),
  declared: by('fight', 'Ещё один удар', undefined, pays),
  ray: by('fight', 'Следующая атака', undefined, pays),
  burst: by('fight', 'Взрыв после атаки', undefined, pays),
  aura: by('fight', 'Особенность', 'действие особенности'),
};
/** One hero from a save. It is asked for over HTTP, so there is no command for it. */
const heroBack = by('party', 'Возврат героя', 'возврат героя');

/** What has made an entry of the journal. */
export type Cause = Command['type'] | LinkCause | 'heroBack';
/** `place` is also a command of the GM, but that one never starts an action: here the name always
 * means a place that strikes. */
const descriptionOf = (cause: Cause): Description => cause === 'heroBack' ? heroBack
  : Object.hasOwn(links, cause) ? links[cause as LinkCause] : commands[cause as Command['type']];
/** The entry of an action or of a link. */
export const entryOf = (cause: Cause): Entry | null => descriptionOf(cause).entry;
/** In words for the GM, also what leaves no trace in the journal. */
export function titleOf(cause: Cause): string {
  const description = descriptionOf(cause);
  return description.entry ? description.entry.title : description.title;
}
