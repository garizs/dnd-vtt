# Опись экранов стола и замены из библиотеки

> Экраны и сценарии, названные ниже без ссылки, убраны из кода в вехе 5. Что их заменило: `run/report/m5-02-прежний-экран-убран.md`.

**22 декабря 2026 года.** Составлена чтением кода VTT `20caa54` и Sheet `6adf220`, к [итогам ресёрча](research.md). Номера строк относятся к этим версиям и сдвинутся при правках. Названия новых компонентов предварительные.

Пути:
- `T/` = `dnd-vtt\packages\web\src\table\`
- `S/` = `dnd-vtt\packages\web\sheet\`
- `L/` = `dnd-sheet\src\ui\library\`
- `U/` = `dnd-sheet\src\ui\`

**Что прочитано.** Все нетестовые .tsx из `S/` и почти все из `T/` прочитаны целиком. Частично, по структуре и цветам: `Relief`, `Calibration`, `ReliefAim`, `ReliefInk`, `RouteInk`, `MoveTrail`, `TileLayer`. Целиком прочитаны style, gm, display, health, token-health и BattleMap .css, `AimDialog.css` до строки 100. Остальной CSS разобран подсчётом. Ничего не запускал и не менял. Выводы, которые не следуют из кода напрямую, помечены «(вывод)».

## 0. Главное для спеки

1. **VTT не использует библиотеку листа совсем.**
   - На 79 .ts/.tsx-файлов: 391 `<button>`, 28 `ToolButton`, 85 `<input>`, 27 `<select>`, 20 чекбоксов, 39 `<Modal>`, 9 своих `<dialog>`.
   - 55 файлов импортируют lucide, около 130 разных иконок. Рисунков BG3 (`Art`) нет нигде.
2. **«Огненный шар в старой системе» — это `S/Spell.tsx` и `S/AimDialog.tsx`.**
   - Цена собирается строкой: Spell.tsx:20-34, 141, 163, 195. В шапке прицела тоже текст: AimDialog.tsx:58.
   - Нет рисунка, `SlotPrice`, `EconomyMark`, `DamageType`, `SaveDC`, `Geometry`.
3. **Библиотека пока не чистый UI-пакет.** Перед выносом надо развязать импорты из `rules/`, `state/`, `data/`:
   - `U/Cost.tsx:3-10`, `U/Art.tsx:2-3`, `U/Dice.tsx:5` (тип `DieFace` из store);
   - `L/Outcomes.tsx:3`, `L/EffectsPreview.tsx:1-4`, `L/SlotPayment.tsx:2-5`, `L/DiceControls.tsx:3-4`, `L/ItemControls.tsx:2-5`;
   - `L/StatScore.tsx:3`, `L/Dice.tsx:1-3`, `L/DamagePreview.tsx:1`, `L/model.ts:1-2` (типы `Character`, `Sheet`), `L/damage.ts:1`, `L/assets.ts:1-4`.
   - `U/Effects.tsx`, `U/Vitals.tsx`, `U/Resources.tsx`, `U/Acts.tsx` завязаны на store и `Character`. Это контейнеры, целиком для моба они не подойдут.
4. **Боевой HUD самого листа тоже не на библиотеке.** `U/tabs/BattleHud.tsx`: голые `<button>`, прямой импорт @tabler (строки 2-5), свои «✓/×/–» вместо `EconomyMark` (138-147). В BattleHud.css 48 строк с hex. Его надо включить в миграцию.
5. **Изоляция стилей.**
   - `T/style.css:15-55` задаёт глобальные правила на `button`, `input`, `h1-3`, `svg`, `dialog`, `b`, `small`. Они перебьют или испортят компоненты библиотеки. Их надо убрать или ограничить областью.
   - Карта игрока живёт в shadow root (`S/TableMap.tsx:46-59`), туда попадает только `TableMap.css?inline`. CSS библиотеки нужно явно добавить, переменные наследуются сами.
6. **`U/Sheet.tsx`** рисуется в `document.body` (225), ширина до 414 px, ведёт стек кнопки «Назад» (52-95). ГМу нужен широкий вариант. `AimDialog` специально монтируется в fullscreen-элемент (AimDialog.tsx:40-42, 64); для `Sheet` это надо проверить.
7. Тесты стола опираются на `data-testid` почти во всех компонентах. При замене их надо сохранить.

## 1. По поверхностям

### 1.1. ГМ (/gm)

| Файл T/ | Что делает ГМ | Чем заменить |
|---|---|---|
| App.tsx (Master, 130-654) | Каркас, список, подробности фигуры, горячие клавиши | Каркас свой. Строка списка → **новый CreatureRow**. Блок `details` (566-613) → **новая карточка существа** на `MechanicCard`/`MechanicRow`. Кнопки → `Button`/`IconButton` |
| Initiative.tsx (GMInitiative, редактор, EndCombat, DelayTurn) | Раунд, следующий ход, порядок, задержка, конец боя | **Новый InitiativeTrack** + CreatureRow. Редактор: `NumericField`, `IconButton`. Диалоги: `Sheet`, `ConfirmButtons`, `CheckboxField` |
| Collect.tsx | Сбор инициативы | CreatureRow + `Sheet`. Ввод → `RollModePicker`, `NumericField`, `ApplyButton` |
| Health.tsx, HealthPanel.tsx | Урон, лечение, временные, смерть | **Новый HpBar** и **HpEditor** (Segmented + NumericField + предпросмотр). Образец `U/VitalsEditor.tsx`, но он привязан к `Character`. Действие → `ApplyButton`. Отмена → `Notice` |
| CreatureCard.tsx | Атаки моба, ручные броски, факты, SRD | **Новый StatBlock**. Атака → `MechanicRow kind="weapon"` + `AttackBonus` + `EffectsPreview`/`DamageType` + `EconomyMark`. Диалог Strike → **новый TargetPicker** + `RollModePicker` |
| SrdStatBlock.tsx | Текст SRD | Часть StatBlock: `StatScore`, `RulesText`, `Disclosure` |
| TurnControls.tsx | Действие, бонус, реакция, рывок, отход, лечь, подготовка | **Новый EconomyBar** на `EconomyMark`. Манёвры → `MechanicRow kind="ability"` с ценой `{kind:"action"}` |
| SpeedControls.tsx | Скорости, состояния, страх, истощение | Состояния → **общий ConditionPicker** из `U/Effects.tsx` без привязки к `Character` (`MechanicRow kind="effect"` + `Art condition:*`). Истощение → `Counter`. Скорости → `NumericField` |
| MovementGuide.tsx | Памятка | `Sheet` + `SearchField` + `Disclosure`/`RulesText` |
| TokenMenu.tsx | Меню правой кнопки | **Новый ContextMenu** (в библиотеке меню нет) |
| FigureControls.tsx | Размер, сторона, поворот, эмблема | `Disclosure`, `SelectField`, `NumericField`, `IconButton` |
| RevealControls.tsx | Что видят ТВ и игроки | `Disclosure`; переключатели → **новый ToggleChips**; уровень хитов → `Segmented`; тексты → `TextAreaField` |
| HeroCard.tsx | КД, инициатива, восприятие, зрение | `PassiveScore`/`StatScore`/`Facts` |
| Slots.tsx | Ячейки героя | `SlotPrice mode="stock"`, `RecoveryCell`; настройка → `NumericField` |
| Casts.tsx | Решения по заклинаниям игроков | `MechanicCard kind="spell"` + `SaveDC`/`AttackBonus` + TargetPicker |
| CombatLog.tsx, SessionFeed.tsx | Журнал боя, лента | **Новый CombatLogEntry** на `RolledDie`, `DamageType`, `Modifier`, `Disclosure`. Объединить оба журнала |
| Dice.tsx | Кубы | `DiePicker`, `FormulaRoll`, `RollModePicker`, `RollHistoryEntry`; видимость → `Segmented` |
| Movement.tsx (Meter, MovePreview), Opportunities.tsx | Запас движения, маршрут, атаки по возможности | **Новый MovementMeter**. Панели → `SystemMessage` + `ApplyButton`. Строки реакций → CreatureRow + `EconomyMark reaction` |
| Bestiary.tsx | Поиск и постановка | `SearchField`, `SelectField`, `Segmented`; строка → `MechanicRow` с портретом |
| Editor.tsx, CreatureFields.tsx, Library.tsx, Groups.tsx | Создание, шаблоны, группы | `TextField`, `NumericField`, `Counter`, `FileField`, `CheckboxField`, `FieldGroup`; палитра → **новый ColorSwatches** |
| Areas.tsx (панель), Fog.tsx, Marks.tsx, Terrain.tsx, Relief.tsx (панели) | Инструменты карты | **Новый ToolPanel/ToolPalette**; поля из библиотеки. Форма области → `Geometry`. Слои карты оставить |
| Lighting.tsx | Свет и зрение | `Disclosure`, `Segmented`, `NumericField`. `SightLayer` оставить |
| Locations, Campaigns, CampaignBackups, MapTools, MapChange, MapUpload, Calibration, Readiness, About | Служебное | `Sheet` (широкий), поля, `ConfirmButtons`, `SystemMessage`. Предпросмотр калибровки оставить |
| Presentation, Broadcast | Показ на ТВ, пауза, предпросмотр | `Sheet`, `Segmented`, `FileField`. iframe-превью (Broadcast:42-71) оставить |
| Camera.tsx, Soundtrack.tsx | Камера, музыка | Кнопки → `IconButton`, остальное оставить |
| GMHints.tsx (ToolButton) | Подсказка и причина блокировки | Перенести поведение в `Button`: `aria-disabled`, фокус и причина. Сам tooltip — новый примитив для ПК |
| Modal.tsx | Все диалоги | `Sheet` |

### 1.2. ТВ (/display)

| Файл | Роль | Чем заменить |
|---|---|---|
| Initiative.tsx (DisplayInitiative, 295-325) | Очередь | InitiativeTrack, размер «ТВ» |
| EnemyCard.tsx (EnemyStrip, 97-139) | Полоса врагов | CreatureRow/StatBlock «публичный»: HpBar + `StatusGroup` + `Facts` |
| DisplayRoll.tsx, DisplayDie.tsx | Бросок, 3D-кость на canvas | Одна модель результата с `RollOutcome`. Решить, оставить canvas-кость или взять `RolledDie`. Урон → `EffectsPreview`/`DamageType` |
| DisplayImpacts.tsx | Числа урона над фигурами | **Новый ImpactBadge**, раскладку оставить |
| DisplayLobby.tsx, Intermission, DisplayShow | QR, заставка, показ | Только токены и шрифты |
| Board, ConditionRing, HeroSymbol, landscape, TileLayer, слои SVG | Карта | Оставить. Токен → см. раздел 3 |

### 1.3. Игрок за столом (лист и карта)

| Файл S/ | Роль | Чем заменить |
|---|---|---|
| Spell.tsx | Применение заклинания | `MechanicCard kind="spell" mode="apply"` + `SlotPrice` + `Geometry` + `SaveDC` + `ApplyButton`. Рисунок и строка те же, что в `U/tabs/SpellCard.tsx` |
| AimDialog.tsx (Aim, Ability, Attack) | Полноэкранный прицел | **Новый AimFrame**. Внутри: `Art`, `MechanicPrice`, `Facts`, `EffectsPreview`, `RollModePicker`, `ApplyButton` |
| TableMap.tsx (PlayerMap, SpellMap) | Карта, цели, область | Доску оставить. Список целей (421-440) → TargetPicker. «Цели/Сфера» (362-369) → `Segmented`. Угол → **новый Slider** |
| AimLayer.tsx, route-camera, useMapZoom | Лучи, камера | Оставить |
| Outcome.tsx | Итог действия | `Notice` или CombatLogEntry (кратко) |
| Rolls.tsx | Бросок за столом | `Sheet` + `Segmented` + `NumericField` + `ApplyButton` |
| Abilities.tsx, operation, checkpoint, spellTargets | Логика | Оставить |
| Session.tsx: Turn (335-382) | Действия хода | EconomyBar + `MechanicRow` |
| T/Initiative.tsx: PhoneInitiative | «Ваш ход» | InitiativeTrack, компактный |
| T/EnemyList.tsx, EnemyCard | Существа | CreatureRow + `Sheet` + `SearchField` |
| T/PlayerScore.tsx | Инициатива | `RollModePicker`, `NumericField`, `ApplyButton` |
| T/PlayerSignals.tsx | «Твой ход», легенда | Полноэкранный сигнал оставить на токенах, настройки → `Disclosure` + `CheckboxField` |

### 1.4. Быстрый вход, лобби, сессия

| Файл | Чем заменить |
|---|---|
| T/App.tsx Phone (656-702) | Тот же HUD, что у листа, только без листа: HpBar, EconomyBar, `SlotPrice`. Сейчас это отдельная вёрстка `guest-hud.css` |
| T/Lobby.tsx, Recovery.tsx, WaitingForGM.tsx | `Sheet`, `Button`, `SelectField`, `NumericField`, `ConfirmButtons`, `SystemMessage` |
| S/Session.tsx (Join, SessionDialog, Combat, Invitation), ReturnHero, GameTransfer, TableAddress | `Sheet` вместо трёх своих `<dialog>`; `TextField`, `FileField`, `SystemMessage`, `ApplyButton`; цвет → ColorSwatches |

## 2. Дубли примитивов

| Примитив | VTT | Библиотека |
|---|---|---|
| Кнопка | style.css:20-55; `ToolButton` GMHints.tsx:5 | `L/Button.tsx` `Button`, `IconButton`; главная — `ApplyButton` |
| Модальное окно | T/Modal.tsx:5; свои `<dialog>`: EnemyCard:79, EnemyList:49, TokenMenu:97; S/GameTransfer:68, S/Session:261, S/AimDialog:42, S/Rolls:90, S/TableAddress:158 | `U/Sheet.tsx`, `MechanicCard` |
| Кости | T/Dice.tsx:48-56 (числа текстом), CombatLog.tsx:59-77, DisplayDie.tsx (canvas) | `RolledDie`/`DiceRow` (`U/Dice.tsx`), `Die` (`L/Dice.tsx`), `RollOutcome` |
| Выбор кости и режима | Dice.tsx:122-132, PlayerScore.tsx:50-54, CreatureCard.tsx:104-110, S/AimDialog.tsx:71-76, S/Rolls.tsx:19 | `DiePicker`, `FormulaRoll`, `RollModePicker` |
| Полоса хитов | Health.tsx:46 и 151, Board.tsx:52, EnemyCard.tsx:14 | Отдельного компонента нет. В листе `.vital-bar` внутри `U/Vitals.tsx:188`, ещё один в `BattleHud.tsx:134`. **Нужен общий HpBar** |
| Состояния | ConditionRing.tsx, SpeedControls.tsx:107-112, MovementNotes:47-65, EnemyCard:56, FigureControls нет | `StatusGroup`, строки из `U/Effects.tsx`; есть `Art` для 15 состояний и концентрации |
| Тип урона | damage-type.ts (дубль словаря), текст в S/AimDialog:141-147 и CombatLog:119 | `DamageType`, `damageLabel`, `damageColor` |
| Запасы, ячейки | Slots.tsx:23-32 и 87-96 («3/7», ±) | `SlotPrice`, `SlotSquare`, `ResourceScale`, `ResourcePrice`, `Balance` |
| Действие/бонус/реакция | TurnControls.tsx:18-67, S/Session.tsx:352-363, `U/BattleHud.tsx:114-147` | `EconomyMark`, `EcoBadge` |
| Строка атаки или заклинания | CreatureCard.tsx:172-196, S/Spell.tsx | `MechanicRow`, `AttackBonus`, `EffectsPreview`, `DamagePreview` |
| Формы | ~85 input, 27 select, 20 checkbox | `L/Fields.tsx`: Text, Search, Numeric, Color, File, Checkbox, Radio, Select, TextArea, FieldGroup, Counter |
| Переключатели вида | dice-options, fog-row, reveal-health, library-switch, broadcast-modes, aim modes | `Segmented` |
| Раскрытие | 11 `<details>`, creature-toggle, figure-toggle, reveal-toggle | `Disclosure` |
| Сообщения | `role=alert`, `.toast` (App.tsx:725), S: warn-box/bad-box/info-box | `SystemMessage`, `Notice` |
| Форма области | Areas.tsx:12-18 (lucide) | `Geometry`, `Measure` |
| Иконки | lucide в 55 файлах | `SystemSymbol`. Реестр уже умеет lucide; под карту понадобится около 40-50 новых знаков (оценка) |
| Эмблемы классов | HeroSymbol.tsx:8-14 (lucide) | Рисунок класса из `Art`/`U/Avatar.tsx` |

## 3. Новые компоненты

| Компонент | Зачем | Данные |
|---|---|---|
| **HpBar** | Полоса, числа, временные; режимы «точно», «полоса», «статус» | `token.health`; для игроков `token.enemy.hp` (shared `reveal.ts:55`) |
| **CreatureRow** | Одна строка для списка, очереди, целей, реакций, сбора: портрет, имя, HpBar, КД, `StatusGroup`, реакция | `View.tokens`, `initiative.order/scores`, `actions`, `movement.conditions` |
| **InitiativeTrack** | Полная очередь; варианты ГМ, ТВ, телефон | `View.initiative`, `View.turn` |
| **StatBlock** | Характеристики, спасброски, навыки, защиты, действия, реакции, легендарные | **Данных в клиенте не хватает.** `Creature` содержит только тип, размер, инициативу, скорости, зрение и атаки (shared `bestiary.ts`). `SrdMonster.stats` есть на сервере, но в `MonsterDetails` уходит только `text`. Нужна структура в Core или протоколе |
| **CreatureActionRow** | Приём моба: цена, перезарядка, урон, спасбросок | Структурированные приёмы из SRD (их нет) + `activeWeapons` |
| **EconomyBar** | ● ▲ ◆ + рывок, отход, лечь | `actionsOf(token)` |
| **ConditionPicker** | 15 состояний, источник, срок; одинаково для моба и героя | Протокол надо расширить: `movementConditions` знает 7 (shared `movement-speed.ts:17-21`) |
| **HpEditor** | Урон с типом, несколько целей, половина | Команда `health` принимает только сумму и одну цель |
| **TargetPicker / AimFrame** | Выбор цели на карте и списком для ГМа и игрока | `SpellMap`, `distanceToTarget`, `clearPath` |
| **Token** | Портрет, сторона, состояние, хиты, чей ход | Есть в Board.tsx:44-59, 384-445. Вынести в библиотеку, кольцо ConditionRing дополнить рисунками состояний |
| **CombatLogEntry** | Одна запись для ГМа, игрока и ТВ | `CombatEvent` |
| **ImpactBadge**, **MovementMeter**, **ContextMenu**, **ToolPanel**, **ColorSwatches**, **Slider**, **ToggleChips**, **Tooltip** | Общие мелкие части | Из текущих компонентов |

## 4. Цвета и шрифты

- **CSS стола** (`T/*.css` + `S/*.css`): 702 цветовых значения, **527 разных** (495 без учёта прозрачности). 447 встречаются один раз. Ни одного `--mobile-*`.
- **TS/TSX**: ещё 111 значений, 97 разных. Больше всего в `landscape.ts`, `ReliefInk`, `RouteInk`.
- Размеры текста: 65 разных (13 px ×102, 12 px ×71, 14 px ×58). Радиусы: 31 вариант.
- **Шрифты**: Georgia для заголовков (style.css:15), `system-ui` для текста (style.css:2), `ui-monospace` для кодов. Lora и Inter не подключены, их `@font-face` есть в `dnd-sheet\src\mobile.css:2-21`.
- Сейчас **четыре палитры**: `:root` стола (style.css:4-8), HUD гостя (guest-hud.css:16-23), прицел (AimDialog.css:4-34), рельеф (relief.css:12).

| Сейчас | Токен |
|---|---|
| `--bg #0e1516`, `.display #090e0e`, `.table-aim #09161e` | `--mobile-canvas` |
| `.top #141d1e`, градиент `.gm-turn` | `--mobile-bar` |
| `--panel #182122`, `--surface #101c22` | `--mobile-surface`; для `dialog` — `--mobile-dialog` |
| `--edge #354243`, `--border`, `--hud-line` | `--mobile-line` |
| `color #f4efdf`, `--text`, `--hud-ink` | `--mobile-ink` |
| `--muted #aeb9b6`, `--text-2` | `--mobile-secondary` |
| `--gold #f0c57c`, `--hud-gold`, `--accent #f5d69d` | `--mobile-gold`; фон `.primary` → `--mobile-cta` + `--mobile-on-cta` |
| `.row.chosen #33342c` | `--mobile-gold-selection` |
| Зелёные `#a0ebd2 #88debd #8acba5 #99edbe` | `--mobile-positive` |
| `button` фон `#222e2f`, рамка `#3d4a4b` | `--surface-2` листа / `--mobile-item-outline` |
| Красные `#ffac98 #ff957a #ffb4a5 #ff947f` | `--bad` листа. **В `--mobile-*` нет опасного и предупреждающего цвета, их надо добавить** |
| Временные хиты `#9ecbff #afd2ff` | `--mobile-slot` либо новый `--mobile-temp` |
| Ядовито-мятный и лиловый в ConditionRing.tsx:61, стороны (style.css:184-189) | Новые токены: `--table-side-party/enemy/neutral`, `--table-condition` |
| `:focus-visible` золотой (style.css:46) | `--mobile-focus` |

Оставить отдельной группой `--table-*`: чернила маршрута, рельеф, туман, стены, свет, сетка. Они рисуются поверх произвольной карты, контраст там важнее общей палитры.

Для ТВ нужен свой масштаб: `--tv-text` (display.css:4) уже есть, его стоит оставить, цвета взять общие.

## 5. Проблемы UX в коде

### Лишние шаги ГМа

| # | Проблема | Где |
|---|---|---|
| 1 | Полной очереди на главном экране ГМа нет, видны только «Ходит» и «Следующий». На ТВ показано ещё до 8 участников. Полный порядок — только в окне правки | Initiative.tsx:252-255 против 309-320; 96-146 |
| 2 | Список фигур идёт в порядке `view.tokens`, не по инициативе | App.tsx:538 |
| 3 | При выборе фигуры список сжимается до 155 px (108 px при высоте окна ≤800, 76 px при ≤620), а подробности уходят вниз в общую прокрутку | gm.css:121, 131, 141; App.tsx:566-613 |
| 4 | Поставить состояние: правый клик → «Скорости и состояния…» → отметка → «Сохранить». То же через кнопку в подробностях | TokenMenu.tsx:111; SpeedControls.tsx:90-150 |
| 5 | «Лёжа» отдельно от остальных состояний, в панели хода; без инициативы эта панель вообще не показывается | TurnControls.tsx:36, 77-103 |
| 6 | Инициатива каждого моба бросается отдельным окном, кнопки «бросить за всех» нет | Collect.tsx:80-105, 122-130 |
| 7 | Урон по области: панель показывает список задетых, но пишет «примените вручную». Хиты меняются по одной фигуре за окно | Areas.tsx:136-144; Health.tsx:58 |
| 8 | Правка хитов из журнала закрывает журнал. Для нескольких целей его надо открывать заново | CombatLog.tsx:90-93, 133-148 |
| 9 | При нескольких заклинаниях, ждущих решения, открывается только первое, выбора нет | Casts.tsx:65 |
| 10 | Карточка SRD: «Карточка» → окно → ожидание загрузки → прокрутка текста | CreatureCard.tsx:22-43, 148, 198-203 |
| 11 | ГМ выбирает цель атаки моба из `<select>`, игрок — касанием на карте | CreatureCard.tsx:96-103 против S/TableMap.tsx:297-444 |
| 12 | Журнал боя и «События сеанса» — два разных окна | CombatLog.tsx, SessionFeed.tsx |
| 13 | Отмена изменения хитов видна 10 секунд в подвале и пропадает, если там маршрут или линейка | HealthPanel.tsx:25; App.tsx:491-493 |

### Только текст, без знака

| # | Что | Где |
|---|---|---|
| 14 | Состояния: строка через «·» на ТВ и в карточке врага. На токене только общее кольцо «лёжа / эффект / оба / повержен», какой именно эффект — не видно | reveal.ts:32-44; EnemyCard.tsx:56; ConditionRing.tsx:44-47, 70-89 |
| 15 | В списке ГМа нет состояний, потраченной реакции, концентрации. `Avatar` вызван без `marker` | App.tsx:552-557 |
| 16 | Действие, бонус, реакция — слова «Доступно/Потрачено» | TurnControls.tsx:58-66 |
| 17 | Тип урона: в журнале словом, в атаке моба не показан вообще, хотя сервер его знает | CombatLog.tsx:119; CreatureCard.tsx:93-95; server `combat-creatures.ts:40` |
| 18 | Ячейки как «3/7» суммой по всем уровням | Slots.tsx:24-31 |
| 19 | Цена заклинания и умения — одна строка текста | S/Spell.tsx:141; S/AimDialog.tsx:104, 146 |
| 20 | Характеристики, спасброски, способности, реакции и легендарные действия моба — сплошной текст SRD | SrdStatBlock.tsx:17-21 |

### Спрятано

| # | Что | Где |
|---|---|---|
| 21 | Горячие клавиши (цифра — урон, Shift+цифра — лечение, H, B, W, R, M, F, G, пробел) видны только в подсказках или подвале | App.tsx:346-425, 494; Initiative.tsx:229-243; Broadcast.tsx:132-146 |
| 22 | Включение атак по возможности лежит в окне «Инициатива» | Initiative.tsx:98-105 |
| 23 | Правила кампании (диагонали, строгость) лежат в панели «Стены» | Terrain.tsx:169-186 |
| 24 | Состояния врага по умолчанию закрыты от игроков; открываются в отдельном блоке для каждого моба | RevealControls.tsx:36-38 |
| 25 | «Завершить сессию» и награды находятся в «Пригласить» | App.tsx:621-633; Lobby.tsx:218-231, 72-108 |

### Чего нет у мобов, а у героев есть

| # | Пробел | Где |
|---|---|---|
| 26 | **Ресурсы**: ячейки только у `hero`; перезарядки, «3/день», легендарных действий и сопротивлений нет в модели | Slots.tsx:22; shared `bestiary.ts:21-30` |
| 27 | **Способности и заклинания**: кнопок нет, только текст. Автоматизирована одна команда — `creatureAttack` | protocol.ts:176-180 |
| 28 | **Мультиатака**: одна автоатака тратит всё действие | CreatureCard.tsx:133; server `combat-creatures.ts:62` |
| 29 | **Реакция и атака по возможности**: автоатака возможна только в свой ход. При выходе из досягаемости реакция лишь списывается, саму атаку предлагают «разыграть за столом» | server `combat-creatures.ts:50`; Opportunities.tsx:58 |
| 30 | **Спасброски и проверки**: кнопок нет, только через «Кубы» с формулой. Сервер умеет считать спасбросок SRD-моба, но лишь внутри автоматического заклинания | CreatureCard.tsx:126-205; server `combat-math.ts:92` |
| 31 | **Преимущество и помеха** в ручных бросках моба: всегда `mode: 'normal'` | CreatureCard.tsx:143 |
| 32 | Часть атак SRD помечена «вручную»: составной или условный урон, заклинательные атаки | server `combat-creatures.ts:27-32`; CreatureCard.tsx:120 |
| 33 | Ручной урон без типа, поэтому сопротивления не учитываются | Health.tsx:79 |

### Проблемы и для мобов, и для героев

| # | Проблема | Где |
|---|---|---|
| 34 | Стол знает 9 состояний из 15: схвачен, опутан, парализован, ошеломлён, без сознания, окаменел, истощение, лёжа, испуг. **Нет отдельных отметок для: ослеплён, очарован, оглох, недееспособен, невидим, отравлен.** Мобу их можно вписать текстом в «Тексты карточки» | shared `movement-speed.ts:17-21`, `reveal.ts:25-44`; RevealControls.tsx:21-25 |
| 35 | **Герою эти шесть за столом поставить нельзя.** Лист отказывает: «состояния отмечает мастер», а у мастера их нет | S/Session.tsx:611 |
| 36 | У состояний нет срока и источника (кроме испуга) | movement-speed.ts:16-21 |
| 37 | ГМ не видит концентрацию, ресурсы и ярость героя. `sheet` уходит только владельцу, в `heroCards` этих полей нет, `raging` в `T/` не используется | protocol.ts:345-355, 402-403 |

## 6. Порядок работ, который следует из находок

1. Развязать зависимости библиотеки, вынести токены, шрифты и примитивы. Добавить цвет опасности, предупреждения и группу `--table-*`.
2. Убрать глобальные стили VTT, заменить Modal, кнопки, поля.
3. Общие HpBar, EconomyBar, StatusGroup/ConditionPicker, CreatureRow. Затем InitiativeTrack для ГМа, ТВ и телефона.
4. Прицел и карточка заклинания игрока (S/Spell.tsx, S/AimDialog.tsx) вместе с BattleHud листа.
5. StatBlock и действия мобов. Здесь нужны **не только UI, но и данные**: структура SRD-монстров, 15 состояний, срок, урон с типом и по нескольким целям. По `AGENTS.md` листа общие правила сначала идут в Core.
