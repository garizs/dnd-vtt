# Core, правила листа и данные. Опись для спеки

**23 декабря 2026 года.** Проверено на Core `521b16b` (`master`), Sheet `6adf220` (`main`), VTT `20caa54` (`main`). Каждая ссылка `файл:строка` открыта в этих версиях. Догадки помечены словом «предположение», варианты решений — словом «предложение».

**Как читать пути.** `core/` = `D:\DnD\dnd-core\src\`, `sheet/` = `D:\DnD\dnd-sheet\src\`, `vtt/` = `D:\DnD\dnd-vtt\packages\`. Остальные пути указаны от корня репозитория.

**Как проверялось.** Чистые копии `main` листа и `master` Core развёрнуты во временной папке вне репозиториев. Там собран каталог, запущены все тесты и проверка типов, отдельно прогнаны пробы переноса героя за стол. В репозиториях ничего не менялось. Тесты VTT не запускались: в рабочей копии нет `node_modules`.

**Содержание.** [0. Главное](#0-главное) · [1. Что есть в Core](#1-что-уже-есть-в-core) · [2. Правила листа](#2-правила-в-листе-которые-нужны-столу) · [3. Имена в коде](#3-конкретные-имена-в-коде-список-переноса) · [4. Данные и выпуск](#4-данные-описания-и-выпуск) · [5. Библиотека](#5-библиотека-интерфейса) · [6. Схема героя](#6-схема-персонажа-и-перенос) · [7. Тесты](#7-тесты) · [8. Риски](#8-риски-и-противоречия) · Приложения A–D

---

## 0. Главное

1. **Новый лист сейчас не может отправить за стол многих героев.** «Взять на игру» отказывает с ошибкой «Расчёты героя не совпадают», если на герое действует «Щит веры», «Доспехи мага», «Полёт», «Ускорение», если он в облике, если есть созданная ячейка, рабочая инфузия изобретателя, благословение кузницы, преграда ограждения, камень преобразования, гений колдуна с 6 уровня или аура бури. Проверено запуском, [таблица в разделе 6](#что-ломает-перенос-уже-сейчас). Причина: профиль считается с `vitals`, `profiles` и `resourceEffects`, а в файл эти поля не попадают.
2. **Схваченный или опутанный герой не подключается вовсе.** Лист отправляет скорость 0, схема стола требует 30 и отклоняет профиль. Функция для исправления в листе уже написана, но нигде не вызывается (`sheet/rules/vitals.ts:291`).
3. **На `main` листа падают 11 тестов из 1 248**, все в `src/table`. Публикация сайта эту папку пропускает (`dnd-sheet/.github/workflows/pages.yml:33`), поэтому падения не видны.
4. **Боевая механика классов живёт в интерфейсе.** Тринадцать файлов `sheet/ui/profiles/*.attack.tsx` содержат обработчики попадания, промаха, начала и конца хода. Их вызывают компоненты `TurnBar.tsx` и `useWeaponAttack.tsx`. Перенос одного каталога `rules` в Core их не захватит.
5. **Правила листа связаны кольцом.** 12 модулей импортируют друг друга по кругу. Переносить их по одному без развязки нельзя, [подробности](#кольцо-зависимостей).
6. **Хранилище и React правилам не нужны.** Ни один файл `sheet/rules` не импортирует `state`. Главная внешняя зависимость — каталог через `data/personal.ts`, его берут 31 файл.
7. **Часть механики держится на русских подписях.** Код ищет слагаемое по тексту «(ярость)», «Аура защиты (сам паладин)», «Шквал ударов». Правка надписи ломает расчёт, [список](#механика-на-русских-подписях).
8. **Действующий эффект опознаётся по имени заклинания, и имя обязано быть уникальным.** Два «Благословения» от разных союзников схема считает повреждением и отправляет героя в карантин целиком (`sheet/rules/vitals.ts:87`, проверено запуском).
9. **Пересказы книг уже публичны.** `data/books` лежит в Git (71 файл), руководство прямо называет репозиторий и сайт публичными и требует пересказа своими словами (`dnd-sheet/docs/book-content-guide.md:16`). Решение «тексты других книг локально» надо согласовать с этим фактом.
10. **Пакеты `packages/srd-*` выпускает лист, а не Core.** В Core есть только ветка `master`.

---

## 1. Что уже есть в Core

25 модулей, 3 998 строк. Пакет экспортирует каждый файл `dist` отдельным подпутём (`dnd-core/package.json:11-16`). Полный перечень экспортов с сигнатурами и местами использования — в [приложении A](#приложение-a-экспорты-core).

Покрытие измерено запуском `node --test --experimental-test-coverage` на трёх файлах тестов Core. Большую часть `derive`, `acts` и `spellcalc` проверяют только тесты листа.

| Модуль | Что умеет | Строк покрыто | Чего не хватает столу |
| --- | --- | ---: | --- |
| `core/dice.ts` | Формулы `parseDice` :146 и `parseFormula` :158, бросок `rollDice` :175, `rollD20` :197, крит `criticalDice` :206, `effectRoll` :212, преимущество `combineRollMode` :83 | 84 % | Слагаемые-кости разных источников в одном к20 («Благословение», «Порча»). `rollDice` принимает одну формулу без подписей |
| `core/combat.ts` | Попадание `attackOutcome` :5, защита `adjustedDamage` :13, урон по типам `rollWeaponDamage` :25 и `applyDamageTypes` :35, сведение для показа `combinedRoll` :43 | 93 % | Половина при успехе, источник каждой защиты, снижение урона до сопротивления |
| `core/character.ts` | Мастерство, скорость при истощении :13, `loseHealth` :21, `savesAfterDamage` :27, `deathSave` :34, `incapacitates` :11 | 100 % | Лечение, замена временных хитов, стабилизация |
| `core/conditions.ts` | Концентрация `resolveConcentrationSave` :22, `setRage` :28, `setCondition` :34, `takeDamage` :60, `resolveDeathSave` :74, ячейки :82-96, кара :99 | нет тестов | Состояния хранятся списком строк :11. Нет источника, срока, повторного спасброска |
| `core/rollcontext.ts` | Автоматические помехи :21 | нет тестов | Только истощение, отравление, доспех без владения, Скрытность. Нет преимуществ и условий цели |
| `core/actions.ts` | `nextAttack` :14, `economyUse` :31, `planAbility` :65, выбор ячейки :93, общий запас на набор карточек :99 | 78 % | Движение, взаимодействие, подготовленное действие |
| `core/turn.ts` | Ход листа: `newTurn` :36, `spendEconomy` :45, `attackStep` :98, `planHit` :155 | 64 % | Начало и конец хода с событиями. Чужой ход — один признак :24 |
| `core/acts.ts` | Карточка умения `ActDef` :37, `resolveAct` :175, `hitMatches` :257, разбор времени накладывания `spellEconomy` :244 | 33 % | Последствия карточки: состояние, срок, цели. Есть только `dice` и `save.effect` текстом |
| `core/manualActs.ts` | 56 карточек с пометкой «вручную», «выбор», «проверьте» :27-85 | 100 % | Это готовый список незакрытой механики |
| `core/combatSpells.ts` | 20 заклинаний с формулами для стола :24-73, причина ручного решения :81, формула :107 | 98 % | Остальные 457 записей каталога, длительные эффекты, области с временем жизни |
| `core/spellcalc.ts` | Расчёт заклинания `computeSpell` :140, исключения `SPELL_OVERRIDES` :61, поправки умений :191-237 | 55 % | — |
| `core/spellcasting.ts` | Источники ячеек :31, ритуал :47, запреты :66, накладывание `castSpell` :77 | нет тестов | Цели, срок эффекта |
| `core/spells.ts` | Правило бонусного заклинания :3, `concentrationDC` :8, ячейки :19, оплата :33 | 100 % | — |
| `core/resources.ts` | Расход, перенос расхода, отдых `afterRest` :72 | 100 % | Рассвет, «раз в день», перезарядка 5–6, легендарные очки |
| `core/effects.ts` | Постоянные эффекты умений: 25 видов :12-56, вычислитель выражений :106 | 91 % | Временные эффекты, адресат, срок, спасбросок |
| `core/derive.ts` | Полный расчёт листа `deriveCharacter` :210 | 53 % | Действующие временные эффекты |
| `core/progression.ts`, `featureOptions.ts`, `pointbuy.ts`, `ancestry.ts` | Уровни, выборы, покупка характеристик | 43–92 % | — |
| `core/items.ts`, `schema.ts` | Урон предмета, схема свойств предмета | 94–100 % | Активные свойства предметов |
| `core/model.ts`, `catalog.ts` | Типы героя и каталога | типы | Монстра и действующего эффекта в типах нет |

**Стол использует малую часть Core.** Сервер и общий пакет VTT берут `actions`, `character`, `combat`, `combatSpells`, `dice`, `items`, `manualActs`, `resources`, `schema`, `spells`. Модули `conditions`, `turn`, `spellcasting`, `spellcalc`, `rollcontext`, `effects`, `derive` не импортируются ни разу. Отсюда последствия:

- Стол не требует спасброска концентрации при уроне. `concentrationDC` в VTT не вызывается. Концентрация пропадает при нуле хитов (`vtt/server/src/combat.ts:32`) и при обездвиживающем состоянии (`vtt/server/src/table.ts:1118`).
- Стол не знает помехи от отравления. В его состояниях всего семь полей: шесть обездвиживающих и истощение (`vtt/shared/src/table/movement-speed.ts:17-21`), «лежит» хранится отдельно.
- Герой с нулём хитов не получает состояние «без сознания» автоматически: `applyHealth` его не ставит (`vtt/server/src/combat.ts:24-42`). Преимущество и автоматический крит вплотную завязаны на это состояние (`vtt/server/src/combat-math.ts:71-79`).

**Тесты Core.** 23 теста, все проходят.

| Файл | Тестов | Что закрепляют |
| --- | ---: | --- |
| `test/encounter.test.js` | 5 | Стрелы и усиление :11, оплата заклинания :25, триггеры попадания :38, шквал и всплеск :46, совместный расход ячеек :61 |
| `test/progression.test.js` | 9 | Уровни :11, мультикласс :28, ячейки :35, выборы :52, покупка :67, чистота расчёта :74, ресурсы :102, перенос расхода :114, отдых :123 |
| `test/rules.test.js` | 9 | Предметы :12, формулы :23, к20 и криты :32, урон по типам :43, округление :57, хиты и смерть :63, порядок атак :73, бонусное заклинание :82, выражения :92 |

---

## 2. Правила в листе, которые нужны столу

`sheet/rules` без тестов — 8 687 строк, тестов к ним — 7 381 строка. В `research.md:19` указано 8,2 тыс. строк, вероятно, без пустых (предположение).

Зависимости общие для всех строк таблицы: тип `Character` из `rules/character.ts` и каталог через `catalogFor` и `actsFor` из `data/personal.ts`. Обращений к хранилищу и React нет. Единственная ссылка на интерфейс — типы `EffectPart`, `Fact` в `sheet/rules/abilityList.ts:2`.

### Состояние и ход

| Файл | Главные функции | Зависит от | Тесты | Куда (предложение) | Сложность |
| --- | --- | --- | --- | --- | --- |
| `vitals.ts`, 391 | `activeEffects` :120, `markSpellEffect` :155, `endSpellEffect` :138, `setManualCondition` :179, `advanceTime` :224, `startOwnTurnEffects` :244, `endOwnTurnEffects` :214, `healCharacter` :276, `replaceTemp` :266, `blockedTurn` :260, `adjustSheetEffects` :293 | Семь профилей классов, строки 5–11 | `vitals.test.ts` 16 и косвенно ещё 10 файлов | Ядро действующих эффектов | **Высокая.** Центр кольца, имена классов внутри |
| `turn.ts`, 22 | `economyReason` :18, `endCreatureTurn` :9 | `vitals` | `turn.test.ts` 4 | `turn` | Низкая после `vitals` |
| `combat.ts`, 193 | `protection` :20, `incomingDamage` :48, `damagePreview` :59, `recordHit` :82, `deathRoll` :151, `setExhaustion` :164, `wardAllocation` :179 | Шесть профилей, `vitals` | `combat.test.ts` 31 | `combat` | **Высокая.** Спасения от нуля хитов по именам классов :68-76 |
| `rest.ts`, 211 | `planRest` :62, `restProblem` :96, `projectRest` :137, `spendHitDie` :203 | `equipmentRest`, `attune`, `spellPreparation`, `vitals` | `vitals`, `divine`, `progressionAudit*` | `rest` | Средняя. Уже чистая транзакция |
| `undo.ts`, 35 | `undoChanges` :7 | Нет | `attempt`, `combat` | Оставить в листе, у стола своя отмена | — |
| `companion.ts`, 144 | `companion` :46, `command` :65, `startCompanionTurn` :136 | `artificer`, `ranger`, `turn` | `equipmentRest.test.ts` | Призванные существа | Средняя |

### Атака

| Файл | Главные функции | Зависит от | Тесты | Куда (предложение) | Сложность |
| --- | --- | --- | --- | --- | --- |
| `attempt.ts`, 221 | `quoteAttempt` :111, `hitCards` :206, `aimed` :195, `offHandAttack` :37, `finishTurn` :80 | `derive`, `itemGear`, `turn` | `attempt.test.ts` 6, `warrior`, `equipmentRest` | `attack` | Средняя. 11 видов попытки :12, имена подклассов внутри |
| `pendingAttack.ts`, 84 | Схема оплаченной, но не завершённой атаки :45, `validPendingAttack` :70 | `zod`, `pendingSpell` | `attackDamage.test.ts` | `attack` | Низкая |
| `weaponDamage.ts`, 29 | `weaponGroups` :12, `weaponDamageRange` :18 | `dice` | `weaponDamage.test.ts` 3 | `combat` | Низкая |
| `spellReroll.ts`, 48 | Переброс физических костей :28 | `dice` | `spellReroll.test.ts` 2 | `dice` | Низкая |
| `itemGear.ts`, 289 | `applyGearRules` :254, `gearRules` :244, боеприпасы :148-184, хват :66 | `artificer`, `ranger`, `attune` | `itemGear.test.ts` 11 | `gear` | Средняя |
| `itemActions.ts`, 74 | `performGearAction` :41, зелья :8 | `itemGear`, `vitals` | `itemGear`, `resources` | `gear` | Низкая |
| `itemEffects.ts`, 133 | `ITEM_EFFECTS` :26, `ITEM_BASE_WEAPON` :120 | Нет | `rules.test.ts` | Данные Core | Низкая. Это уже таблица |

### Заклинания

| Файл | Главные функции | Зависит от | Тесты | Куда (предложение) | Сложность |
| --- | --- | --- | --- | --- | --- |
| `spellAction.ts`, 364 | `spellGate` :164, `castLocalSpell` :250, `releaseReadiedSpell` :329, `moveMark` :349, метамагия :26-112, `FeatureCasting` :114 | 17 модулей, пять профилей | `spellAction.test.ts` 11, `arcana`, `spellHarvest` | `casting` | **Высокая** |
| `spellPlan.ts`, 182 | `spellPayments` :36, `actualSpell` :80, `areaShape` :104, `castOutcome` :150, `manualSpellStep` :161 | `spellcasting` | `spellAction`, `arcana`, `produceFlame` | Данные заклинаний плюс `casting` | Средняя. Семь списков имён :105-179 заменить полями данных |
| `pendingSpell.ts`, 122 | Черновик `SpellDraft` :4, `PendingSpell` :65, проверка :103 | Нет | `saves.test.ts` | `casting` | Низкая |
| `listedSpells.ts`, 61 | Все доступные заклинания :16 | `spellOrigins`, `spellselection` | `spellselection`, `spellOrigins` | `casting` | Низкая |
| `spellPreparation.ts`, 61 | `getPreparation` :23, `togglePreparation` :43 | `listedSpells`, `spellselection` | `spellPreparation.test.ts` 2 | `preparation`, рядом с наборами | Низкая |
| `spellselection.ts`, 148 | `selectableSpell` :47, `spellSelectionStatus` :72, `subclassSpellAccess` :28 | `catalog` на верхнем уровне :12 | `spellselection.test.ts` 13 | `preparation` | Средняя. Таблица даров строится при импорте |
| `spellOrigins.ts`, 94 | Замена даров происхождения :55-94 | `featureOptions` | `spellOrigins.test.ts` 4 | `preparation` | Низкая |
| `divineSpells.ts`, 73 | `divineGate` :29, `applyDivineSpell` :50 | `divineState`, `resources` | `divine.test.ts` | Умения жреца | Средняя |
| `spellcalc.ts`, 36 | Цитаты :6-21, доработка двух заклинаний :26-34 | Core | `rules`, `books`, `fuzz` | `spellcalc` | Низкая |

### Ресурсы и классы

| Файл | Главные функции | Зависит от | Тесты | Куда (предложение) | Сложность |
| --- | --- | --- | --- | --- | --- |
| `resources.ts`, 400 | `spendResources` :140, созданные ячейки :213, вдохновение :234, «Знамение» :268-304, инициатива :307, повторы :355 | `derive`, `vitals`, `combat` | `resources.test.ts` 25 | `resources` | **Высокая.** Каждая трата заново считает лист :123 |
| `resourcesBase.ts`, 122 | `applyResourceRules` :64, `applyRestResources` :95, `resourceReset` :15 | `powers` | `abilitySlots`, `resources` | `resources` | Средняя |
| `resourcesGift.ts`, 47 | Кость союзника :9-46 | `turn`, `vitals` | `powers.test.ts` | Входящие эффекты | Низкая. Готовый образец чужого эффекта |
| `resourcesHistory.ts`, 126 | Журнал расхода :68 | `derive`, `data/art` | нет | Оставить в листе | — |
| `abilityUse.ts`, 118 | `focusAim` :63, `payInvocation` :91, `applyProtectiveField` :110 | `turn`, `combat` | `abilityList`, `progressionAuditMx` | Умения | Низкая |
| `monkActs.ts`, 71 | `replaceWithHealing` :24, `enableParry` :64 | `turn`, `vitals` | **нет прямых** | Монах | Средняя |
| `rogueActs.ts`, 134 | `mindBlade` :64, `steadyAim` :96, `phantomPayment` :119 | `derive`, `vitals` | `rogueActs.test.ts` 5 | Плут | Средняя |
| `profiles/barbarian.ts`, 128 | `startRage` :93, `endRage` :11, `needsRageEvent` :106, `applyWarriorStats` :63 | `warrior` | `warrior.test.ts` 12 | Варвар | Средняя. Ищет слагаемое по тексту :77 |
| `profiles/warrior.ts`, 119 | Состояние воина и варвара :7, проверка :84, преимущества :111 | Нет | `warrior.test.ts` | Варвар, воин | Низкая |
| `profiles/fighter.ts`, 136 | `fighterStart` :93, `fighterEnd` :109, внеочередной ход :69-91 | `turn` | `warrior.test.ts` | Воин | Средняя |
| `profiles/paladin.ts`, 161 | `paladinImmunity` :65, `applyPaladin` :132, `expirePaladin` :95 | Core | `paladin.test.ts` 13 | Паладин, ауры | Средняя |
| `profiles/paladinActions.ts`, 79 | Оплата, наложение рук, нимб | `resources`, `combat` | `paladin.test.ts` | Паладин | Средняя |
| `profiles/beast.ts`, 164 | `takeBody` :58, `applyBody` :112, `formArmor` :78 | `data/beasts.json` | `divine`, `progressionAuditMx` | Облики. Связать с данными существ | **Высокая** |
| `profiles/cleric.ts`, `divineState.ts` | `divineState.ts`: проверка :30, сроки :60, `divineInputs` :73, `restForge` :102 | каталог | `divine.test.ts` 16 | Жрец, друид | Средняя |
| `profiles/bard.ts`, 151 | `bardAction` :76, `flourishHit` :123, `whisperHit` :143 | `resources`, `vitals` | `powers.test.ts` 25 | Бард | Средняя |
| `profiles/warlock.ts`, `warlockPact.ts` | `warlock.ts`: `patronAttack` :114, `patronHit` :135, `patronAction` :189 | `resources`, `vitals`, `itemGear` | `powers.test.ts` | Колдун | Средняя |
| `profiles/ranger.ts`, 192 | `markFoe` :147, `adjustRanger` :174, серии атак :80-96 | `vitals`, `turn` | **одна косвенная** `equipmentRest.test.ts` | Следопыт | Средняя |
| `profiles/arcana.ts`, `arcaneSpells.ts`, `caster.ts`, `sorcerer.ts`, `wizard.ts` | `arcaneSpells.ts`: `arcaneGate` :67, `applyArcaneSpell` :106. `caster.ts`: `applyCasterEffects` :17 | `spellPlan`, `combat` | `arcana.test.ts` 11, `spellHarvest` 16 | Чародей, волшебник | **Высокая** |
| `profiles/artificer.ts`, `artificerUse.ts`, `equipmentRest.ts` | `artificer.ts`: `artificerRules` :161, `artificerInputs` :171, `adjustArtificer` :202. `artificerUse.ts`: `takeElixir` :102 | `itemGear`, `attune` | `equipmentRest.test.ts` 20 | Изобретатель | **Высокая.** Поправка доступна только классу |

**Столу не нужны.** `levelUp`, `levelUpPreview`, `quickBuild`, `choices`, `displayProficiencies`, `itemCatalog`, `background`. Они могут остаться в листе.

### Обработчики в интерфейсе

Интерфейс `AttackProfile` (`sheet/ui/attackProfiles.ts:37-72`) — это готовая точка расширения боя, но она лежит рядом с компонентами. Класс подключается по имени файла через `import.meta.glob` (:74).

| Обработчик | Когда вызывается | Где вызывается |
| --- | --- | --- |
| `attemptReason`, `advantage`, `disadvantage`, `attempt` | До и при принятии броска атаки | `useWeaponAttack.tsx:361`, :376, :377, :386 |
| `allow`, `riders`, `hit` | Подтверждённое попадание | `useWeaponAttack.tsx:186`, :187, :310 |
| `miss`, `damage` | Промах, брошенный урон | `useWeaponAttack.tsx:158`, :173 |
| `start`, `end` | Начало и конец хода | `TurnBar.tsx:41`, :43 |

| Файл | Обработчики со строками |
| --- | --- |
| `artificer.attack.tsx` | `advantage` 67, `attempt` 68, `miss` 69, `hit` 70, `damage` 81, `end` 82, `start` 89 |
| `barbarian.attack.tsx` | `start`, `end` 206, `extraWeapon` 210, `advantage` 216, `attempt` 217, `riders` 228, `hit` 272, `damage` 289 |
| `bard.attack.tsx` | `weapon` 88, `riders` 92, `attempt` 100, `end` 108 |
| `cleric.attack.tsx` | `allow` 12, `bonusLabel` 27, `attempt` 28 |
| `fighter.attack.tsx` | `start` 267, `end` 275, `advantage` 286, `attemptReason` 290, `attempt` 295, `miss` 300, `hit` 303, `damage` 312 |
| `monk.attack.tsx` | `advantage` 18, `allow` 19, `riders` 20 |
| `paladin.attack.tsx` | `advantage` 187, `hit` 188, `damage` 195, `end` 201, `start` 205 |
| `ranger.attack.tsx` | `weapon` 246, `attemptReason` 249, `attempt` 250, `miss` 251, `damage` 252, `hit` 253, `end` 273, `start` 278 |
| `rogue.attack.tsx` | `extraWeapon` 139, `advantage` 143, `attempt` 148, `sneakOptions` 158, `riders` 176, `hit` 191, `damage` 213, `start` 221 |
| `sorcerer.attack.tsx` | `start` 8 |
| `valor.attack.tsx` | `applies` 20, `riders` 24 |
| `warlock.attack.tsx` | `end` 28, `weapon` 31, `advantage` 35, `attemptReason` 36, `attempt` 41, `riders` 46, `hit` 65, `miss` 71 |
| `wizard.attack.tsx` | `attempt` 6, `start` 9, `end` 15 |

**Предложение.** Разделить `AttackProfile` на две части: чистые обработчики уходят в Core, компоненты `Status`, `Before`, `After`, `Reaction` остаются. Порядок из `TurnBar.advance` (`TurnBar.tsx:35-53`) станет функцией Core. Сейчас он такой. Начало: снять подготовленное, `startOwnTurnEffects`, `newTurn`, обработчики классов. Конец: обработчики, `endOwnTurnEffects`, `finishTurn`.

### Кольцо зависимостей

По импортам значений найдено одно кольцо из 12 модулей правил: `vitals`, `turn`, `combat`, `derive`, `resources`, `resourcesHistory`, `itemGear`, `profiles/warlock`, `profiles/warlockPact`, `profiles/bard`, `profiles/fighter`, `profiles/ranger`. В интерфейсе есть второе, из 25 модулей вокруг `roll.ts`, `Acts.tsx`, `Resources.tsx`, `spellRoll.ts`.

Узел развязки — `vitals.ts:5-11`: общий модуль знает каждый класс по имени. **Предложение:** сначала перевернуть эту связь списком обработчиков, затем переносить.

### Недетерминированность внутри правил

Для повторения боя по записи случайность и время должны приходить снаружи. Сейчас они берутся внутри: `profiles/arcaneSpells.ts:120` бросает к12 перегрузки, `profiles/equipmentRest.ts:115` бросает к6 эликсиров, `Date.now()` стоит в `vitals.ts:390`, `profiles/powers.ts:32`, `profiles/paladin.ts:79`, `resourcesHistory.ts:124`.

### Механика на русских подписях

| Где | Что ищет в тексте | Чем грозит правка надписи |
| --- | --- | --- |
| `sheet/rules/profiles/barbarian.ts:77-79` | Окончание «(ярость)» | Урон ярости останется в тяжёлом доспехе |
| `sheet/rules/attempt.ts:202` | То же | Останется лишняя строка в расшифровке метания |
| `sheet/rules/profiles/paladin.ts:139`, :143 | «Аура защиты (сам паладин)», «Аура стража» | Аура продолжит действовать у потерявшего сознание |
| `sheet/rules/vitals.ts:308`, :312, `profiles/beast.ts:91` | «Модификатор », «Защита без доспехов» | Собьётся КД от «Доспехов мага» и в облике |
| `sheet/rules/weaponDamage.ts:9` | «Улучшенная божественная кара, каждое попадание» | Пропадёт гарантированный урон |
| `sheet/ui/tabs/useWeaponAttack.tsx:97-99` | «Метка охотника», «пока клинок пылает» | Пропадёт или задвоится доплата |
| `sheet/ui/tabs/useWeaponAttack.tsx:181`, :257, `rules/attempt.ts:199`, :208 | «Шквал ударов», «Притяжение Стража» | Попытка не распознаётся |
| `core/turn.ts:29`, :100 | `ATTACK_ACTION = "Атака"` | Дополнительная атака не продолжится |
| `sheet/table/profile.ts:144` | «Тёмное зрение» регулярным выражением | За стол не уйдёт дальность |
| `core/acts.ts:244-254` | Начало строки «1 бонусное», «1 реакция» | Неверная цена заклинания |

---

## 3. Конкретные имена в коде. Список переноса

**Полный список** собран программой по каталогу из 477 заклинаний, 1 130 умений и остальных записей: [приложение B](#приложение-b-имена-в-интерфейсе) — каждая строка интерфейса, [приложение C](#приложение-c-имена-спрятанные-за-константами) — имена за константами, [приложение D](#приложение-d-имена-в-правилах-листа) — правила листа. Здесь разобрано то, что считает или решает, а не рисует.

### Заклинания в интерфейсе листа

| Файл и строка | Имя | Что делает |
| --- | --- | --- |
| `ui/roll.ts:58`, :102 | `bless` | Помечает бросок. Сама кость не бросается |
| `ui/profiles/cleric.tsx:29`, :40-41 | `bless` | Кнопка бросает к4 и прибавляет к итогу |
| `ui/profiles/index.tsx:20-32` | — | Кнопка видна только герою с уровнем жреца. Монах под чужим «Благословением» её не увидит |
| `ui/tabs/spellRoll.ts:48-57` | `magic-missile` | Одна стрела бросается один раз и умножается на число стрел |
| `ui/tabs/spellRoll.ts:58` | `sleep` | Текст итога |
| `ui/tabs/spellRoll.ts:66-73` | `produce-flame` | Дальность и тип урона при метании |
| `ui/tabs/spellRoll.ts:74-78` | `toll-the-dead` | Меняет к8 на к12 по раненой цели |
| `ui/tabs/spellRoll.ts:79`, :151 | `steel-wind-strike` | Число атак |
| `ui/tabs/spellRoll.ts:80-88` | `chromatic-orb` | Выбранный тип, плюс ХАР драконьего чародея |
| `ui/tabs/spellRoll.ts:91-94` | `call-lightning` | Ещё 1к10 в грозу |
| `ui/tabs/spellRoll.ts:118` | `potent-cantrip` | Половина урона заговора при успехе |
| `ui/tabs/spellRoll.ts:121`, :138, :154, :177-183, :204 | `ice-knife` | Взрыв после попадания и промаха |
| `ui/tabs/spellRoll.ts:137-141`, :189-201 | `hex` | 1к6 некротического при попадании заклинанием |
| `ui/tabs/spellRoll.ts:168-172` | `elemental-affinity` | Разовая прибавка не повторяется на каждый луч |
| `ui/tabs/spellRoll.ts:208-209` | `acid-arrow` | Половина урона при промахе |
| `ui/tabs/spellRoll.ts:229-234` | `counterspell` | Проверка против 10 + уровень |
| `ui/tabs/useWeaponAttack.tsx:94-106` | `hunters-mark`, `hex` | Доплата к атаке оружием |
| `ui/tabs/SpellCard.tsx:250-251` | `fly`, `bless`, `bane`, `hex`, `hunters-mark` | Число целей при усилении |
| `ui/tabs/SpellCard.tsx:300-357` | `chromatic-orb`, `steel-wind-strike`, `toll-the-dead`, `produce-flame`, `hex`, `counterspell`, `plant-growth`, `revivify` | Отдельные поля формы |
| `ui/tabs/SpellGeometry.tsx:19`, :25-26 | `wall-of-fire`, `fly`, `light` | Форма области и подпись цели |
| `ui/tabs/BattleSpells.tsx:95` | `eldritch-blast` | Порядок в списке |
| `ui/Effects.tsx:157-169` | `shield`, `shield-of-faith`, `mage-armor`, `fly`, `haste`, `hex`, `call-lightning` | Текст «+5 к КД» и подобное, отдельно от расчёта |
| `ui/Effects.tsx:187-190` | `mage-armor` | Снятие стоит действия |
| `ui/Vitals.tsx:44-47`, :168 | `shield`, `mage-armor` | Значок у КД |
| `ui/VitalsEditor.tsx:304` | `shield`, `absorb-elements` | Какие реакции предложить при уроне |
| `ui/profiles/rogue.profile.tsx:54`, :100, :110, :284 | `mage-hand` | Условие фокуса «Ловкость рук» |
| `ui/profiles/monk.profile.tsx:24-37` | 17 заклинаний | Соответствие практик монаха заклинаниям |
| `ui/profiles/LightningAgain.tsx:14` | `call-lightning` | Формула повторного разряда |

### Описания в интерфейсе вместо данных

| Файл и строка | Что лежит |
| --- | --- |
| `ui/tabs/SpellView.tsx:109-125` | Пояснения к 12 заклинаниям |
| `ui/tabs/spellMechanics.ts:11-17`, :43-51 | Фазы урона пяти заклинаний, подписи «+5 КД», «КД 13 + ЛОВ», «60 фт» |
| `ui/tabs/SpellRows.tsx:32-39` | Условия шести реакций |
| `rules/spellPlan.ts:164-173` | Подсказки ручного шага к восьми заклинаниям |
| `rules/spellPlan.ts:120`, :124-125 | Ширина линий и высота цилиндров по именам |
| `rules/spellPlan.ts:139-148` | Кому нужна цель, что бьёт сразу, что с задержкой |
| `rules/abilityList.ts:57-69` | Краткие описания 13 умений |
| `ui/Effects.tsx:39-47`, `ui/tabs/CombatTab.tsx:509-516` | Две разные таблицы истощения |
| `data/gear-labels.ts:11-71` | Подписи магических вещей |

### Умения, считаемые в интерфейсе

Формулы костей записаны прямо в компонентах. Это часть карточек, у которых в Core нет числа.

| Файл и строки | Механика |
| --- | --- |
| `ui/Acts.tsx:203-206` | «Терпеливая оборона», «Техника пьяницы» после «Шквала» |
| `ui/Effects.tsx:27-38` | Иммунитеты к состояниям: `mindless-rage`, `purity-of-body`, `natures-ward`, `alchemist-chemical-mastery`, `poison-immunity` |
| `ui/VitalsEditor.tsx:125-129`, :288-290 | «Сдерживание стихий», «Невероятное уклонение» |
| `ui/tabs/attackDamage.ts:28`, :37-38 | Тип Скрытой атаки, «Сильный критический удар» |
| `ui/tabs/useWeaponAttack.tsx:46-50`, :123-133 | Кара по ячейке, условия Скрытой атаки |
| `ui/profiles/barbarian.attack.tsx:131`, :283 | «Заразная ярость» 2к12, «Божественный гнев» 1к6 + половина уровня |
| `ui/profiles/barbarian.profile.tsx:184-187`, :234, :372 | «Аура бури», «Щит духов», ответная реакция |
| `ui/profiles/fighter.profile.tsx:95`, :204, :277 | «Второе дыхание», «Защитный манёвр», огненная руна |
| `ui/profiles/fighter.attack.tsx:157`, :171, :254, :308 | Приёмы, «Мощь великана», «Непоколебимая метка» |
| `ui/profiles/ranger.attack.tsx:149-154`, :170, :184-187, :198, :215, :238 | Метка, предпочтительный враг, убийца колоссов, рой |
| `ui/profiles/rogue.attack.tsx:187`, :209 | Скрытая атака, «Взгляд на слабость» |
| `ui/profiles/paladin.attack.tsx:30`, :41, :60, :192, :207 | Радиусы аур, урон ауры, «Гневная кара», лечение в начале хода |
| `ui/profiles/paladin.profile.tsx:123-126`, :178-184 | Сроки каналов, половина урона, бонусы к атаке |
| `ui/profiles/circles.tsx:184-186`, `clericStatus.tsx:33-34` | Созвездия, дух, бальзам, сумеречное святилище |
| `ui/profiles/warlock.attack.tsx:55`, `warlock.tsx:122`, :176 | «Мистическая кара», «Благословение Темнейшего», щупальце |
| `ui/profiles/artificer.attack.tsx:39`, :64, :72, :76, `artificer.profile.tsx:168-181`, `artificer.gear.tsx:269-277` | Встряска, броня, пушка, эликсиры |
| `ui/profiles/Companion.tsx:110`, :160, `SpecificActions.tsx:136` | Удар и ремонт защитника |
| `ui/Rest.tsx:86`, :123 | Благословение кузницы, «Космическое знамение» |

Аура паладина для союзника в расчёт не входит. Окно «Ауры» только записывает строку в журнал (`ui/profiles/paladin.attack.tsx:62-70`).

### Стол

| Файл и строка | Имя | Что делает |
| --- | --- | --- |
| `vtt/web/sheet/Spell.tsx:116` | `hellish-rebuke` | Нельзя выбрать себя |
| `vtt/web/sheet/Spell.tsx:120`, :139 | `magic-missile` | Разделение стрел отдаётся мастеру |
| `vtt/web/sheet/TableMap.tsx:310` | `fireball` | Огонь огибает углы |
| `vtt/web/sheet/TableMap.tsx:316` | `gust-of-wind` | Ширина линии 10 футов |
| `vtt/web/sheet/TableMap.tsx:340` | `hellish-rebuke` | Подсветка целей |
| `vtt/server/src/combat.ts:75`, :87, :93 | `fireball`, `magic-missile`, `hellish-rebuke` | То же на сервере |
| `vtt/server/src/combat-math.ts:94`, :125-131, :219 | `shatter`, `magic-missile` | Помеха неорганике, отражение, герой на нуле |
| `vtt/server/src/combat-defenses.ts:61-69` | `shatter` | Список из девяти существ по материалу |
| `vtt/server/src/combat-defenses.ts:108` | `trait:poison-immunity` | Иммунитет к яду |
| `vtt/server/src/combat-creatures.ts:37` | `drow` | Текст яда арбалета |
| `vtt/server/src/combat-math.ts:98-206` | Особенности мобов | Распознаются регулярными выражениями по английскому тексту |

**Предложение по полям данных.** Почти все условия выше сводятся к признакам заклинания: число целей и прибавка за ячейку, ширина и высота области, «огибает углы», «нельзя выбрать себя», урон при промахе, бросок на каждую цель или общий, доплата к попаданию, срок, что происходит в начале хода, поля выбора при накладывании.

---

## 4. Данные, описания и выпуск

### Откуда берётся текст

| Что | Источник | Куда попадает |
| --- | --- | --- |
| Заклинания, умения, вещи SRD | `sources/srd/en/*.json`, исправления `data/srd-errata.json` и `data/srd-patches.json` | `tools/build-data.mjs:37-44` |
| Русский перевод SRD | `data/ru/parts/*.json` | Накладывается поверх, `build-data.mjs:48-56` |
| Другие книги | `data/books/<книга>/*.json` | Добавляются к каталогу, `build-data.mjs:564-707` |
| Подсказки новичку | `data/guide` | `build-data.mjs:713-725` |
| Карточки умений | `src/data/acts/*.ts`, написаны вручную | Собираются в `src/data/acts/index.ts:12-14` |
| Числа магических вещей | `src/rules/itemEffects.ts` | Код |
| Звери для облика | `src/data/beasts.json`, 89 записей | `profiles/beast.ts:3` |
| Мобы стола | `vtt/server/src/srd/monsters.ts`, 317 записей, создан `tools/srd/generate.py` по PDF | Русские карточки в `localized.ts`, `russian.ts` |
| Структурированные мобы | `sources/srd/en/5e-SRD-Monsters.json`, 334 записи | **Не используются.** В списке входов сборки их нет, `tools/srd-export.mjs:38-49`. По сверке из `research.md:55` там есть 311 из 317 существ стола |

Результат сборки — `src/data/gen/*.json`. Запуск дал 477 заклинаний (319 SRD, 42 PHB, 4 SCAG, 17 TCE, 95 XGE), 1 130 умений, 108 подклассов, 362 магические вещи. Машинные эффекты (`effects`) есть у 244 умений.

**Обратная зависимость.** `build-data.mjs:668` берёт одну строку описания черты из TypeScript-файла карточек.

### Что в Git, а что нет

- Исключены: `sources/books-raw/`, `sources/books-text/`, `src/data/gen/`, `dist-srd/`, `.bg3-cache/` (`dnd-sheet/.gitignore:2-16`).
- `data/books` **в Git**. Это пересказ своими словами с машинными эффектами. Валидатор ищет совпадения от 10 слов подряд (`docs/book-content-guide.md:16-19`).
- Личный сайт собирается командой `npm run data` со всеми книгами (`pages.yml:29`).

**Нужно решение владельца.** В `open.md` записано «Механика и SRD в Core, тексты других книг локально». Сейчас пересказы публичны в листе. Варианты: оставить их в листе как есть, перенести механику в Core без описаний либо вынести описания из публичного репозитория.

### Экспорт SRD

`node tools/build-data.mjs --srd-only <папка>` читает только перечисленные файлы (`tools/srd-export.mjs:43-55`), отбрасывает книги, проверяет `source: "srd"` (:62-66) и собирает разрешённые карточки (:77-91). Это проверяет `tools/test-srd-export.mjs`: 319 заклинаний, 407 умений, 326 карточек (строки 57, 87, 99). Тест проходит.

### Как закреплены версии

| Где | Что закреплено |
| --- | --- |
| `dnd-sheet/package.json:20` | Core `521b16b` архивом коммита |
| `dnd-sheet/package.json:21` | Клиент стола `208053e` |
| `vtt/server/package.json:16`, `vtt/shared/package.json:14` | Core `521b16b`, обе ссылки должны совпадать |
| `dnd-vtt/package.json:24` | Пакет листа `6b15182`, собран из `6b7266a` |

Закреплённый лист отстаёт от `main` на 41 коммит. Core у всех одинаковый.

### Выпуск по шагам

1. **Core.** Изменить `src`, выполнить `npm test`, закоммитить вместе с `dist`. CI проверяет, что `dist` воспроизводится (`dnd-core/.github/workflows/ci.yml:16`). Записать полный SHA.
2. **VTT, клиент.** Заменить SHA в `server` и `shared`. Обновить номер пакета и требуемую версию Core в `tools/sheet/export.mjs:81-83`, сейчас там вписано `1.0.0`. Выполнить `pnpm client:pack` и опубликовать дерево `dist/player` в ветке `packages/player-<версия>` (`dnd-vtt/README.md:42-43`).
3. **Лист.** Обновить SHA Core и клиента, lock-файл. `npm run build:srd` остановится, если Core у клиента и листа разный (`tools/build-srd.mjs:21`). Дерево `dist-srd` опубликовать в ветке `packages/srd-<версия>` (`dnd-sheet/README.md:102`). Номер версии вписан в `build-srd.mjs:73`.
4. **VTT, сборка.** Обновить ссылку на пакет листа и lock-файл, выполнить `pnpm sheet:build` и тесты.

Получается круг VTT → лист → VTT. Одно изменение правила требует трёх репозиториев и двух веток с пакетами. Пуш в `main` листа публикует сайт (`pages.yml:3-6`), пуш в `main` стола выпускает сборку Windows (`dnd-vtt/.github/workflows/ci.yml:36`, :76-100).

### Что не пустило новый лист в стол

| Ограничение | Где | Факт |
| --- | --- | --- |
| Расширение `.webp` запрещено | `dnd-sheet/tools/build-srd.mjs:61` и `dnd-vtt/tools/windows/sheet.mjs:28` | Почти весь арт в `.webp` |
| До 128 частей по 192 КиБ, то есть 24 МиБ сжатых | `sheet.mjs:22`, `build-srd.mjs:69` | Новый лист около 49 МБ (`research.md:30`) |
| До 32 МиБ после распаковки | `sheet.mjs:24` | То же |
| В каталоге только `source: "srd"` | `sheet.mjs:38-42` | Оставить: это защита от утечки книг |

Картинки скачиваются при сборке с `bg3.wiki` по замку из 1 773 записей (`tools/mobile/art-source.mjs:32-38`, `src/data/bg3-lock.json`). Сборка пакета зависит от сети либо от папки `.bg3-cache`.

### Второй пакет в репозитории Core

Архив коммита с `codeload.github.com` ставится как один пакет из корня, а npm не умеет брать подпапку. **Предложение:** выпускать `ui` готовым деревом в ветку `packages/ui-<версия>`, как уже делают лист и стол. Сервер стола берёт только правила.

---

## 5. Библиотека интерфейса

30 модулей в `sheet/ui/library` плюс `Art`, `Sheet`, `Cost`, `Dice`, `DamageType`, `press`. Указаны только зависимости по значению. Зависимости по типам снимаются переносом типов.

| Модуль | Что надо отрезать | Как (предложение) |
| --- | --- | --- |
| `Cost.tsx:3-10` | `data/art`, `rules/aasimar`, `rules/resources`, `resourcesHistory`, `resourceOwner`, `resourcesSlot` | Передавать готовые подпись, рисунок и остаток. **Самый связанный модуль** |
| `SlotPayment.tsx:4-5` | `availableResourceSlots`, `sameSlot`, `slotKey` | Список ячеек и выбор параметрами |
| `assets.ts:1-4` | `data/art`, `art-url`, `packed-image`, `bg3-lock.json` | Реестр картинок переезжает вместе. Базовый адрес из `import.meta.env.BASE_URL` (`data/packed-image.ts:2`) сделать настройкой |
| `damage.ts:1` | Названия типов урона из каталога | Таблица типов в Core |
| `Dice.tsx:1-3` библиотеки | `dieArt`, `formatMod` | `formatMod` уже в Core |
| `EffectsPreview.tsx:1-3` | `dieArt`, `formatDice`, `weaponGroups` | Перенести `weaponDamage` в Core |
| `DamagePreview.tsx:1` | `weaponDamageRange` | То же |
| `ItemControls.tsx:5-6` | `parseDice`, `itemArt` | Рисунок параметром |
| `Economy.tsx:1` | `ECONOMY_RU` | Уже в Core |
| `ui/Art.tsx:2` | `itemArtKey` | Вместе с реестром |
| `ui/Dice.tsx:4` | Цвет урона | Внутри библиотеки |
| `ChoiceTile.tsx:6` | Стили `../RollDialog.css` | Выделить нужную часть |
| `RowChoice.tsx:3` | Стили `../tabs/Spells.module.css` | То же |
| `DamageType.tsx:3` | Стили `../DamageType.module.css` | Перенести рядом |
| `SystemSymbol.tsx:9-12` | `@tabler/icons-react`, `lucide-react` | Зависимости пакета |

**Без внешних зависимостей по значению:** `AbilityRow`, `Button`, `Disclosure`, `FeatureTile`, `Fields`, `Geometry`, `Help`, `Mechanics`, `model`, `Navigation`, `Notice`, `Outcomes`, `RulesText`, `StatScore`, `StatusGroup`, `symbolRegistry`, `TitleText`, `DiceControls`, `Sheet`, `press`. При этом `Mechanics` тянет `Cost`, поэтому почти вся библиотека ждёт развязки `Cost`.

**Типы.** `model.ts:1-2` вносит `Character` и `Sheet` в цену: `Price` с `kind: "resource"` требует целого героя (:30). Столу такой тип не подойдёт. `Dice`, `DiceControls`, `EffectsPreview`, `Outcomes` берут `DieFace` и `RollResult` из `state/store`. `AbilityRow` берёт тип из `ui/abilityOffer`.

**Стили.** Библиотека опирается на переменные `--mobile-*` из `sheet/mobile.css:24-95` и на `--text`, `--border`, `--accent` из `sheet/styles.css:1`. Кнопки и поля рассчитывают на общие правила для `button` и `input` (`styles.css:55-83`). У стола свои правила для тех же тегов, поэтому базовые стили должны ехать с пакетом и действовать только внутри него. Шрифты Lora и Inter указаны в `mobile.css:39-40`.

**Поведение с историей браузера.** `ui/Sheet.tsx:88-100` при импорте вешает обработчик кнопки «Назад» на всё окно. В столе две копии библиотеки или своё управление историей конфликтуют (предположение).

**Контроль целостности.** `tools/mobile/verify-components.mjs:14-26` хранит список обязательных компонентов и ищет обход библиотеки. `TableCombat` из проверки исключён (:44). Скрипт стоит перенести вместе с пакетом.

---

## 6. Схема персонажа и перенос

### Где проверяется

| Граница | Файл | Неизвестное поле |
| --- | --- | --- |
| Сохранение в браузере, импорт | `sheet/state/saves.ts:68-176` | Верхний уровень сохраняется как есть :96, без проверки |
| Личный файл героя | `sheet/state/personalHero.ts:16-63` | Молча пропадает. Но `satisfies` (:59) не даст собрать лист, пока новое поле типа `Character` не добавлено |
| Файл «Взять на игру» | `sheet/table/transfer.ts:26-54` | Молча пропадает |
| Герой на сервере | `vtt/server/src/saved-hero.ts:13-18`, :31 | **Весь герой отклоняется** |
| Профиль за столом | `vtt/shared/src/table/profile.ts:121-172` | **Профиль отклоняется** (`strictObject`) |
| Итоги сессии | `profile.ts:180-191` | Отклоняются |
| Ресурсы во время игры | `sheet/state/store.ts:206-211` | Не записываются |

### Версии и перенос старых данных

Механизма версий нет. `v` обязана быть равна 1 (`saves.ts:71`), номер хранилища всегда 0 (:273). Совместимость держится на необязательных полях: чего нет, получает значение по умолчанию. **Повышать `v` нельзя:** старый лист отправит такого героя в карантин. Карантин сохраняет исходник (:178-180), данные не теряются.

Точечные исправления старых данных уже есть, их можно взять за образец: `normalizeChannelUses` (`resourcesBase.ts:39`), сверка прежних форм профиля (`transfer.ts:86-105`), `migrateHealth` у стола (`vtt/server/src/locations.ts:104`).

**Вложенные состояния строже.** Лишний ключ в `profiles.paladin` (`paladin.ts:38`), `profiles.warrior` (`warrior.ts:107`), `profiles.ranger` (`ranger.ts:22`) отправляет в карантин всего героя. `profiles.powers` и `resourceEffects` лишнее отбрасывают. В `vitals.effects` лишние поля проходят, а повтор `id` — нет (`vitals.ts:86-87`).

### Как добавить поле

Порядок для `spellSets`, режима кубиков и списка эффектов:

1. Необязательное поле в `Character` (`character.ts:24-75`).
2. Проверка в `saves.ts:73-95`. Без неё испорченное значение пройдёт дальше.
3. Строка в `personalHero.ts`. Компилятор напомнит.
4. Решить, нужно ли поле за столом. Если да: `playable`, `portable`, `saved-hero.ts:13-18` и новый клиент. **Сначала выпускается стол, потом лист.**
5. Решить судьбу при копировании героя (`store.ts:329-342`) и в ручной отмене.
6. Тесты: старое сохранение без поля, испорченное поле, круг экспорта, перенос за стол и обратно.

| Поле | Предложение |
| --- | --- |
| `spellSets` | Хранить в герое. За стол не передавать, пока отдых там не делается. В наборе остаются имена, которых нет в каталоге SRD. Черновик в макете читает поле через приведение типа (`mockups/sets-src/spellSets.ts:9`), нужен настоящий тип |
| Режим кубиков | Это настройка игрока, а не свойство героя. Образец — `animateDice` в `SavedState` (`saves.ts:32`, :202). Нынешний `physicalDice` не сохраняется и сбрасывается при выборе героя (`store.ts:261`, :278) |
| Входящие эффекты | Новый список с собственным идентификатором наложения. Расширять `vitals.effects` повторами нельзя: старый лист отправит героя в карантин |

### Что ломает перенос уже сейчас

Пробы на чистой копии `6adf220`. «Файл» — «Взять на игру» с обратным чтением, «Профиль» — проверка схемой закреплённого клиента.

| Состояние героя | Файл | Профиль |
| --- | --- | --- |
| Обычный, «Благословение», ярость, истощение 2 | Да | Да |
| «Щит веры», «Доспехи мага», «Полёт», «Ускорение» на себе | **Отказ** | Да, бонус вписан как постоянный |
| Дикий облик | **Отказ** | Да, КД и скорость зверя |
| Созданная ячейка чародея | **Отказ** | Да |
| Колдун-гений 6 уровня | **Отказ** | Да |
| Изобретатель с улучшенной защитой | **Отказ** | Да |
| Жрец с благословением кузницы | **Отказ** | Да |
| Вестник бури, выбрано море | **Отказ** | Да |
| Волшебник с преградой или камнем преобразования | **Отказ** | Да |
| Созданный герой с 0 хитов | **Отказ** | Да, скорость 0 |
| Схвачен или опутан | Да | **Отказ** |
| Концентрация на умении, например предпочтительный враг | **Отказ** | **Отказ** |

**Почему.** `heroProfile` убирает из расчёта только ярость и облик аасимара (`table/profile.ts:105-107`), а `playable` не содержит `vitals`, `profiles`, `resourceEffects`. При чтении лист считает героя заново без них и сравнивает профили целиком (`transfer.ts:86-89`, :116-122). Со скоростью проще: `profile.ts:177` берёт уже обнулённую, а схема требует исходную с учётом истощения (`vtt/shared/src/table/profile.ts:151-155`).

Временный бонус, вписанный в профиль, стол снять не может: КД 20 останется и после потери концентрации. Именно от этого предостерегает `dnd-core/docs/architecture.md`.

---

## 7. Тесты

| Где | Команда | Результат запуска |
| --- | --- | --- |
| Core | `npm test` | 23 из 23 |
| Лист, модульные | `npm test` | 1 248 тестов в 82 файлах: 1 237 прошли, **11 упали** |
| Лист, типы | `tsc --noEmit` | Без ошибок |
| Лист, экспорт SRD | `node --test tools/test-srd-export.mjs` | 1 из 1 |
| Лист, браузер | `npm run e2e` | 69 объявлений в 21 файле, не запускались |
| Лист, компоненты | `npm run verify:library` | Не запускалось |
| VTT | `pnpm test`, `pnpm typecheck`, `pnpm lint:i18n` | 756 объявлений в 112 файлах, не запускались |

**Упавшие тесты:**

- `table/profile.test.ts:51` — скорость схваченного героя. Настоящая ошибка, раздел 6.
- `table/acts.test.ts` — десять тестов. В девяти у героя ноль хитов, и новый лист теперь запрещает ему действия (`vitals.ts:262`). С 10 хитами они проходят. Десятый (:228) ждёт обычную атаку через `combatAttacks` после отключения, а эта функция теперь работает только со столом (`ui/tabs/CombatTab.tsx:473`).

**Страховка при переносе:**

| Набор | Что ловит |
| --- | --- |
| `rules/rules.test.ts`, 101 | Герои, посчитанные вручную по Книге игрока |
| `rules/fuzz.test.ts`, 124 и `simulation.test.ts`, 26 | Все классы, 6 000 событий на класс |
| `rules/progressionAudit*.test.ts`, 197 | Уровни 1–20, подклассы, мультикласс |
| `rules/books.test.ts`, 15 | Целостность данных книг |
| `rules/combat`, `vitals`, `resources`, `spellAction`, `profiles/*`, 180 | Боевое состояние |
| `state/saves.test.ts`, 50 | Старые сохранения |
| `table/transfer`, `resources`, `sheet-rules`, `catalogWarnings`, 79 | Перенос за стол |
| `vtt/server/test/sheet-integration.test.ts`, `combat-math.test.ts` | Сервер стола |

**Дыры.** Нет прямых тестов у `monkActs`, `ranger`, `resourcesHistory`. Обработчики `*.attack.tsx` проверены частично через `useWeaponAttack.test.ts` (11 тестов). В Core не покрыты `conditions`, `rollcontext`, `spellcasting`.

**Предложение до переноса.** Починить 11 тестов и вернуть `src/table` в проверку публикации. Снять слепок `derive` для набора героев на всех уровнях и сравнивать его после каждого шага. Общие примеры хранить в Core файлами данных, чтобы один набор запускался в трёх репозиториях.

---

## 8. Риски и противоречия

### Документы против кода

| Документ | В коде |
| --- | --- |
| «Не добавляй зависимости Core от приложений, интерфейса…» (`dnd-core/AGENTS.md:5`), «Общие правила не требуют одинаковых боевых интерфейсов» (`dnd-core/docs/architecture.md:13`) | Владелец переносит туда библиотеку компонентов. Нужно новое решение в `docs/decisions` |
| `incoming-effects.md`: каждый эффект действует на любого получателя | Эликсиры, ауры и «Благословение» завязаны на класс получателя |
| `incoming-effects.md`: два «Благословения» от разных союзников | Схема сохранений считает это повреждением |
| `dnd-core/README.md:58`: «В библиотеке нет данных книг» | `manualActs.ts` и `featureOptions.ts` содержат имена и правила из других книг, без текста |
| `open.md`: тексты других книг локально | Пересказы опубликованы в листе |
| Ссылки листа и стола на `dnd-core/blob/master/docs/...` | Папка `docs` и `AGENTS.md` в Core не закоммичены. Ссылки ведут в пустоту |
| `contracts.md`: `deriveCharacter` даёт расчёт листа | Лист меняет вход тремя функциями и добавляет восемь поправок к результату (`sheet/rules/derive.ts:34-40`) |

### Одно правило в разных местах

| Правило | Реализации |
| --- | --- |
| Урон герою | `core/conditions.ts:60`, `sheet/rules/combat.ts:82`, `vtt/server/src/combat.ts:24` |
| Ярость | `core/conditions.ts:28`, `profiles/barbarian.ts:93`, `vtt/shared/src/table/abilities.ts:113` |
| Отдых | `core/resources.ts:72`, `rest.ts:137`. За столом отдыха нет |
| Помехи атаке | Лист знает истощение, отравление и доспех (`core/rollcontext.ts:21`). Стол знает истощение, «лежит», «опутан», дальность и врага рядом (`combat-math.ts:70-74`), но не отравление и доспех. **Один герой получает разную помеху дома и за столом** |
| Сопротивление ярости | Лист считает с учётом доспеха (`combat.ts:29-33`), стол отдаёт мастеру (`combat-defenses.ts:116`) |
| «Волшебная стрела» | Лист бросает одну стрелу и умножает (`spellRoll.ts:48-57`). Стол бросает все кости отдельно (`core/combatSpells.ts:43`, :107-112) |
| Временные хиты | Старый экран берёт большее (`CombatTab.tsx:102`), новый спрашивает (`VitalsEditor.tsx:297`) |
| Экран боя | `CombatTab.tsx:44` выбирает старый `TableCombat` за столом и `PersonalCombat` дома |

### Спорные места в правилах Core

- **Крит на 19 всегда попадает.** `attackOutcome` засчитывает попадание при любой грани от порога крита (`core/combat.ts:6-7`), тест это закрепляет (`rules.test.js:40`). `hitChance` считает автоматическим только 20 (`core/dice.ts:103`). Два места расходятся, нужно решение по правилу Чемпиона.
- **Автоматический провал спасброска СИЛ и ЛОВ** стол даёт при любой недееспособности (`combat-math.ts:87`). Сейчас это безвредно, отдельного состояния «недееспособен» у стола нет. После добавления всех 15 состояний станет ошибкой.

### Риски переноса

1. **Совпадающие имена.** `activeEffects` есть в `core/effects.ts:189` и `sheet/rules/vitals.ts:120`, `SpellEffect` — в `core/spellcalc.ts:22` и `vitals.ts:16`. Смысл разный. Переименовать до переноса.
2. **Объём.** Для стола нужны примерно 7 тыс. строк `rules` и ещё логика из 13 `.attack.tsx`, 13 `.profile.tsx` и соседних файлов (оценка, предположение).
3. **Открытый репозиторий.** Имена и механика других книг попадут в Core вместе с профилями классов. Нужно явное решение владельца.
4. **Сравнение профилей целиком.** Файл героя проверяется побайтным сравнением с пересчётом. Любое исправление расчёта в новом листе ломает импорт в стол со старым листом. Разумнее проверять схему и пределы, а профиль считать на месте.
5. **Старые кампании.** Схемы стола строгие. Каждое новое поле состояния требует необязательного значения и проверки на копии настоящих данных.
6. **Расчёт на каждую трату.** `transact` заново вызывает `derive` при каждой трате (`sheet/rules/resources.ts:123`). На сервере с шестью игроками это надо измерить (предположение о нагрузке).
7. **Живые сайты.** Работать в ветках: слияние в `main` сразу публикует лист и сборку стола.

### Порядок (предложение)

1. Зафиксировать документы Core, починить 11 тестов, исправить скорость и перенос героя.
2. Описать в Core действующий эффект: наложение, источник, цель, срок, владелец концентрации. Старые `vitals.effects` читать через преобразование.
3. Развязать кольцо: `vitals` вызывает список обработчиков.
4. Перенести ход, урон, лечение, концентрацию и состояния. Подключить стол.
5. Перенести признаки заклинаний в данные, затем `spellPlan` и `spellAction`.
6. Переносить классы по одному вместе с обработчиками из `.attack.tsx`.
7. Библиотеку компонентов вести параллельно, начав с `Cost` и `model`.

---

## Приложение A. Экспорты Core

Собрано программой. «Л» и «С» — сколько файлов листа и стола (без тестов) упоминают имя и импортируют Core прямо или через обёртку в `sheet/rules`. Ноль означает, что имя снаружи не встречается. Для частых слов (`add`, `flat`, `stable`) число завышено.

**`core/actions.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 8 | `type AttackKind = "weapon" \| "unarmed";` | 0 | 0 |
| 14 | `function nextAttack(state: AttackBudget, perAction: number, kind: AttackKind)` | 0 | 1 |
| 31 | `function economyUse(state: Budget, cost: Economy)` | 0 | 1 |
| 49 | `function abilityRules(card: Ability)` | 1 | 1 |
| 65 | `function planAbility(card: Ability, state: AbilityState, perAction: number, reminders = false)` | 0 | 1 |
| 86 | `type SlotId = number \| "pact";` | 0 | 0 |
| 87 | `const slotId = (s: SlotChoice): SlotId => s.source === "pact" ? "pact" : s.level;` | 1 | 1 |
| 88 | `function slotRequestError(key: string, selected?: SlotId)` | 0 | 1 |
| 93 | `function abilitySlot(slots: SlotChoice[], key: string, minimum: number, selected?: SlotId)` | 1 | 1 |
| 99 | `function canPayResources(c: { used: Record<string, number> }, cards: readonly ActCard[])` | 3 | 0 |

**`core/acts.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 3 | `export { usesResourceId } from "./resources.js";` |  |  |
| 22 | `type Economy = "action" \| "bonus" \| "reaction" \| "free" \| "none" \| "passive";` | 17 | 0 |
| 24 | `const ECONOMY_RU: Record<Economy, string> =` | 8 | 2 |
| 35 | `type OnHit = "hit" \| "hit-melee" \| "hit-weapon" \| "hit-melee-weapon" \| "hit-unarmed" \| "hit-ranged-weapon" \| "hit-pool-unarmed";` | 0 | 0 |
| 37 | `interface ActDef` | 5 | 0 |
| 72 | `type ActMap = Record<string, ActDef \| ActDef[]>;` | 12 | 0 |
| 75 | `const actKey =` | 1 | 0 |
| 82 | `interface ActCard` | 30 | 1 |
| 112 | `function fill(tpl: string, vars: Record<string, number>): string` | 9 | 26 |
| 128 | `function fillDice(tpl: string, vars: Record<string, number>): { expr: DiceExpr; text: string } \| null` | 0 | 0 |
| 153 | `interface ActOwner` | 1 | 0 |
| 165 | `function ownerVars(sheet: Sheet, c: Character, classId?: string): Record<string, number>` | 0 | 0 |
| 170 | `const defsFor = (map: ActMap, key: string): ActDef[] =>` | 1 | 0 |
| 175 | `function resolveAct(def: ActDef, i: number, owner: ActOwner, sheet: Sheet, c: Character): ActCard \| null` | 1 | 0 |
| 244 | `function spellEconomy(cast: string): { economy: Economy; when?: string }` | 11 | 1 |
| 257 | `function hitMatches(on: OnHit, a: { uid: string; melee: boolean }, fromPool = false): boolean` | 2 | 0 |

**`core/ancestry.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 6 | `const AASIMAR = "aasimar-mpmm";` | 6 | 0 |
| 7 | `const REVELATION = "mpmm-celestial-revelation";` | 8 | 0 |
| 8 | `const WINGS = "mpmm-radiant-soul";` | 0 | 0 |
| 11 | `function aasimarBonuses(c: Character): Partial<Record<Ability, number>>` | 2 | 0 |
| 18 | `function revelationChoice(c: Character, options: string[] \| null)` | 3 | 0 |
| 25 | `function raceSize(c: Character, race?: import("./catalog.js").Race)` | 4 | 0 |
| 29 | `function revelationAction(card: import("./acts.js").ActCard)` | 2 | 0 |

**`core/catalog.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 6 | `export type { Ability } from "./character.js";` |  |  |
| 7 | `const ABILITIES: Ability[] = [...abilities];` | 14 | 0 |
| 20 | `interface SpellDamage` | 0 | 0 |
| 28 | `interface Spell extends Translated` | 12 | 7 |
| 53 | `interface FeatureChoice` | 0 | 0 |
| 60 | `interface Feature extends Translated` | 7 | 0 |
| 77 | `type StartItem = { id: string; qty: number; category?: undefined } \| { category: string; n: number; id?: undefined };` | 1 | 0 |
| 79 | `interface ClassLevel` | 0 | 0 |
| 88 | `interface CharClass` | 2 | 0 |
| 118 | `interface Subclass extends Translated` | 2 | 0 |
| 139 | `interface Race extends Translated` | 2 | 0 |
| 160 | `interface Subrace extends Translated` | 1 | 0 |
| 178 | `interface Trait extends Translated` | 1 | 0 |
| 192 | `interface Background extends Translated` | 2 | 0 |
| 204 | `interface Feat extends Translated` | 1 | 0 |
| 213 | `interface WeaponData` | 0 | 0 |
| 225 | `interface ArmorData` | 0 | 0 |
| 234 | `interface Equipment extends Translated` | 7 | 1 |
| 248 | `interface MagicItem extends Translated` | 4 | 0 |
| 263 | `interface RefData` | 1 | 0 |
| 277 | `interface Catalog` | 13 | 1 |
| 297 | `type ItemMod =` | 1 | 0 |
| 314 | `interface ItemEffect` | 1 | 0 |

**`core/character.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 1 | `const abilities = ["str", "dex", "con", "int", "wis", "cha"] as const;` | 25 | 9 |
| 2 | `type Ability = typeof abilities[number];` | 17 | 2 |
| 5 | `const abilityModifier = (score: number) => Math.floor((score - 10) / 2);` | 0 | 1 |
| 6 | `const proficiencyBonus = (level: number) => Math.ceil(Math.max(1, level) / 4) + 1;` | 0 | 0 |
| 11 | `const incapacitates = (id: string) => disabling.some(k => k === id);` | 2 | 0 |
| 12 | `const incapacitated = (effects?: Conditions) => disabling.some(k => !!effects?.[k]);` | 2 | 17 |
| 13 | `const speedAfterExhaustion = (speed: number, level = 0) =>` | 4 | 3 |
| 17 | `interface Health { current: number; max: number; temp: number }` | 0 | 7 |
| 18 | `interface DeathSaves { ok: number; fail: number; stable?: boolean }` | 0 | 0 |
| 19 | `const stable = (s: DeathSaves) => s.fail < 3 && (!!s.stable \|\| s.ok >= 3);` | 12 | 7 |
| 21 | `function loseHealth(hp: Health, amount: number): Health` | 1 | 1 |
| 27 | `function savesAfterDamage(hp: Health, previous: DeathSaves \| undefined, amount: number, critical = false): DeathSaves` | 0 | 1 |
| 34 | `function deathSave(previous: DeathSaves \| undefined, face: number, total = face)` | 3 | 5 |
| 44 | `const exhaustionDisadvantage = (kind: "attack" \| "save" \| "check", level = 0) =>` | 0 | 1 |

**`core/combat.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 5 | `function attackOutcome(natural: number, total: number, ac: number, critFrom = 20, criticalOnHit = false)` | 0 | 1 |
| 11 | `interface Protection { immune?: boolean; resistant?: boolean; vulnerable?: boolean }` | 2 | 2 |
| 13 | `function adjustedDamage(amount: number, flags: Protection)` | 0 | 2 |
| 20 | `interface DamagePart { type: string; roll: DamageRoll }` | 0 | 1 |
| 21 | `interface WeaponDamage { damage: string; damageType: string; extraDamage?: readonly ExtraDamage[] }` | 3 | 0 |
| 25 | `function rollWeaponDamage(weapon: WeaponDamage, face: Face, critical = false)` | 0 | 1 |
| 35 | `function applyDamageTypes(parts: readonly DamagePart[], defenses: ReadonlyMap<string, Protection>)` | 1 | 1 |
| 43 | `function combinedRoll(parts: readonly DamagePart[]): DamageRoll` | 0 | 1 |

**`core/combatSpells.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 75 | `function spellRule(id: string): Readonly<Rule> \| undefined` | 1 | 5 |
| 79 | `const combatSpellIds = [...rules.keys()];` | 0 | 1 |
| 81 | `function manualSpellReason(spell:` | 0 | 1 |
| 100 | `function effectDiceCount(rule: Readonly<Rule>, level: number, heroLevel: number)` | 0 | 0 |
| 107 | `function spellFormula(spell: { id: string; mod?: number \| null }, level: number, heroLevel: number)` | 1 | 1 |

**`core/conditions.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 3 | `export { concentrationDC, type SlotChoice } from "./spells.js";` |  |  |
| 7 | `interface Combatant extends Omit<CharacterBuild, "turn">` | 0 | 0 |
| 20 | `const isStable = (c: Character) => stable(c.deathSaves);` | 3 | 0 |
| 22 | `function resolveConcentrationSave(c: Character, total: number, dc: number): boolean` | 1 | 0 |
| 28 | `function setRage(c: Character, active: boolean)` | 3 | 0 |
| 34 | `function setCondition(c: Character, id: string, active: boolean)` | 3 | 0 |
| 41 | `function finishRestEffects(c: Character, concentrationDuration: string \| undefined, minutes: number)` | 0 | 0 |
| 56 | `function stabilize(c: Character)` | 3 | 0 |
| 60 | `function takeDamage(c: Character, amount: number, max: number, critical = false)` | 2 | 0 |
| 74 | `function resolveDeathSave(c: Character, roll: number, total = roll)` | 3 | 0 |
| 82 | `function slotChoices(c: Character, sheet: Sheet, minimum = 1)` | 1 | 0 |
| 87 | `function availableSlots(c: Character, sheet: Sheet, minimum = 1): SlotChoice[]` | 3 | 0 |
| 91 | `function spendSlot(c: Character, sheet: Sheet, choice: SlotChoice): boolean` | 3 | 2 |
| 99 | `const divineSmiteDice = (slotLevel: number, undeadOrFiend = false) =>` | 2 | 0 |

**`core/derive.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 13 | `export { optionalKey, type ActiveFeature } from "./progression.js";` |  |  |
| 14 | `export type { Resource } from "./resources.js";` |  |  |
| 22 | `interface Rules` | 5 | 1 |
| 33 | `interface Part` | 1 | 0 |
| 37 | `interface Calc` | 5 | 0 |
| 41 | `function calc(parts: Part[]): Calc` | 36 | 0 |
| 46 | `export { mod, profByLevel };` |  |  |
| 49 | `const abilityShort = (a: Ability) => SHORT[a];` | 17 | 0 |
| 51 | `type ProfLevel = "none" \| "half" \| "prof" \| "expert";` | 1 | 0 |
| 53 | `interface SpellcastingInfo` | 5 | 0 |
| 71 | `interface AttackInfo` | 16 | 2 |
| 95 | `interface RacialSpell` | 0 | 0 |
| 106 | `interface Warning` | 1 | 0 |
| 111 | `interface Sheet` | 121 | 0 |
| 186 | `function inventoryName(it: InvItem, cat: Catalog): string` | 19 | 0 |
| 190 | `function itemBase(item: InvItem, cat: Catalog, baseWeapons: Record<string, string>, original = false): Equipment \| null` | 8 | 0 |
| 210 | `function deriveCharacter(c: CharacterBuild, rules: Rules, options?: { legacyRaceSnapshot?: boolean }): Sheet` | 2 | 0 |

**`core/dice.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 2 | `interface DiceTerm` | 0 | 0 |
| 7 | `interface DiceExpr` | 9 | 0 |
| 12 | `type Rng = () => number; // [0, 1)` | 1 | 0 |
| 14 | `const EMPTY: DiceExpr = { dice: [], flat: 0 };` | 0 | 0 |
| 17 | `function normalize(expr: DiceExpr): DiceExpr` | 2 | 10 |
| 24 | `function add(...exprs: DiceExpr[]): DiceExpr` | 40 | 34 |
| 28 | `function scale(expr: DiceExpr, k: number): DiceExpr` | 12 | 22 |
| 32 | `function dice(n: number, d: number): DiceExpr` | 136 | 23 |
| 36 | `function flat(v: number): DiceExpr` | 40 | 4 |
| 40 | `function average(expr: DiceExpr): number` | 5 | 1 |
| 44 | `function minimum(expr: DiceExpr): number` | 19 | 2 |
| 48 | `function maximum(expr: DiceExpr): number` | 13 | 6 |
| 52 | `function rollDie(d: number, rng: Rng): number` | 25 | 0 |
| 56 | `interface RolledTerm` | 0 | 0 |
| 62 | `interface ExprRoll` | 1 | 0 |
| 69 | `function rollExpr(expr: DiceExpr, opts: { crit?: boolean; rng: Rng; maxDice?: boolean }): ExprRoll` | 7 | 0 |
| 80 | `type RollMode = "normal" \| "advantage" \| "disadvantage";` | 6 | 6 |
| 83 | `function combineRollMode(manual: RollMode, advantage = false, disadvantage = false): RollMode` | 1 | 1 |
| 89 | `interface D20Roll` | 1 | 0 |
| 100 | `function hitChance(bonus: number, target: number, mode: RollMode = "normal", attack = true): number` | 1 | 0 |
| 114 | `type Face = (sides: number) => number;` | 0 | 1 |
| 115 | `const formulaLimit = 64;` | 0 | 4 |
| 146 | `function parseDice(input: string, vars: Record<string, number> = {}): DiceExpr` | 19 | 2 |
| 158 | `function parseFormula(input: string, mode: RollMode = "normal")` | 1 | 9 |
| 170 | `type DigitalRequest = { kind: "digital"; formula: string; mode: RollMode };` | 0 | 0 |
| 172 | `type DigitalResult = DigitalRequest & { total: number; groups: Group[]; natural?: number };` | 1 | 1 |
| 175 | `function rollDice(request: DigitalRequest, face: (sides: number) => number): DigitalResult \| undefined` | 0 | 5 |
| 197 | `function rollD20(bonus: number, mode: RollMode, opts: { rng: Rng; critFrom?: number }): D20Roll` | 3 | 0 |
| 206 | `function criticalDice(expr: DiceExpr, critical = false, extra?: DiceExpr): DiceExpr` | 5 | 0 |
| 212 | `function effectRoll(formula: string, face: Face, critical = false)` | 0 | 1 |

**`core/effects.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 10 | `type Expr = number \| string;` | 0 | 0 |
| 12 | `type Effect = (` | 2 | 0 |
| 58 | `interface EffectOwner` | 1 | 0 |
| 67 | `const choiceKey = (ownerId: string, index: number) => '${ownerId}#${index}';` | 4 | 0 |
| 69 | `const CHOICE_KINDS = new Set(["skillChoice", "expertiseChoice", "toolChoice", "languageChoice", "abilityChoice", "featChoice"]);` | 3 | 0 |
| 72 | `function countAt(n: number \| Record<string, number> \| undefined, clevel: number): number` | 1 | 0 |
| 106 | `function evalExpr(e: Expr, vars: Record<string, number>): number` | 1 | 0 |
| 167 | `function checkExpr(e: Expr): string \| null` | 0 | 0 |
| 182 | `function dieAt(die: string \| Record<string, string> \| undefined, clevel: number): string \| undefined` | 0 | 0 |
| 189 | `function activeEffects(owners: readonly EffectOwner[], toggles: Readonly<Record<string, boolean>>)` | 8 | 0 |

**`core/featureOptions.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 5 | `function subclassSpells(c: Character, e: ClassEntry, cat: Catalog)` | 4 | 0 |
| 11 | `function optionalFeature(f: Feature)` | 2 | 0 |
| 15 | `function featureCount(f: Feature, level: number, catalog: Catalog)` | 5 | 0 |
| 21 | `function availableAt(parent: Feature, option: Feature)` | 0 | 0 |
| 33 | `function optionRestriction(c: Character, f: Feature, opt: Feature, level: number, catalog: Catalog)` | 4 | 0 |
| 55 | `const divineMagic = "divine-soul-divine-magic";` | 3 | 0 |
| 56 | `const affinities: Record<string, string> =` | 2 | 0 |
| 60 | `function divineLevel(c: Character)` | 2 | 0 |
| 63 | `function divineSpell(c: Character, spell: Spell)` | 1 | 0 |
| 69 | `interface GrantedChoice` | 2 | 0 |
| 83 | `function grantedChoices(f: Feature, catalog: Catalog): GrantedChoice[]` | 11 | 0 |
| 116 | `function matchesGrant(g: GrantedChoice, spell: Spell, c: Character)` | 1 | 0 |
| 120 | `function pickedGrants(c: Character, g: GrantedChoice, cat: Catalog)` | 7 | 0 |
| 125 | `function wizardSpellFeature(c: Character, spell: Spell)` | 3 | 0 |

**`core/items.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 4 | `function itemFormula(text: string)` | 2 | 0 |
| 8 | `function validItemDice(text: string)` | 2 | 0 |
| 16 | `const damageTypes = ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing",` | 2 | 1 |
| 18 | `const MAX_EXTRA_DAMAGE = 5;` | 2 | 0 |
| 20 | `type DamageType = typeof damageTypes[number];` | 9 | 0 |
| 21 | `type ExtraDamage = { dice: string; type: DamageType };` | 0 | 0 |
| 22 | `interface WeaponStats` | 0 | 0 |
| 31 | `function weaponModifiers(stats: WeaponStats \| undefined, active: boolean, magic: boolean, preset = 0)` | 0 | 0 |
| 41 | `function weaponDie(base: string, martialDie?: number \| null, custom = false)` | 0 | 0 |
| 44 | `function weaponAbilityDamage(mod: number, offHand: boolean, fightingStyle: boolean)` | 0 | 0 |

**`core/manualActs.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 4 | `interface ActGuidance` | 1 | 0 |
| 27 | `const actGuidance: Readonly<Record<string, ActGuidance \| undefined>> =` | 5 | 0 |
| 87 | `const requiresManual = (id: string) => actGuidance[id]?.mode === "manual";` | 4 | 0 |
| 89 | `const manualAbilityIds: ReadonlySet<string> = new Set(Object.keys(actGuidance).filter(requiresManual));` | 0 | 1 |

**`core/model.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 13 | `interface ClassEntry` | 3 | 0 |
| 22 | `type AsiChoice =` | 2 | 0 |
| 26 | `interface InvItem` | 23 | 0 |
| 46 | `interface KnownSpell` | 1 | 0 |
| 56 | `interface CharacterBuild` | 1 | 0 |

**`core/notation.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 4 | `function formatDice(expr: DiceExpr): string` | 33 | 1 |
| 20 | `function formatMod(v: number): string` | 37 | 1 |

**`core/pointbuy.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 4 | `const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8];` | 3 | 0 |
| 5 | `const POINT_BUY_COST: Record<number, number> = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };` | 2 | 0 |
| 6 | `const POINT_BUY_BUDGET = 27;` | 1 | 0 |
| 8 | `type AbilityScores = Record<Ability, number>;` | 2 | 0 |
| 9 | `type AbilityMethod = "standard" \| "pointbuy" \| "roll" \| "manual";` | 3 | 0 |
| 12 | `function pointBuyState(base: AbilityScores)` | 3 | 0 |
| 19 | `function changePointBuy(base: AbilityScores, ability: Ability, delta: -1 \| 1): AbilityScores \| null` | 1 | 0 |
| 28 | `function isStandardArray(base: AbilityScores)` | 2 | 0 |

**`core/progression.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 6 | `const totalLevel = (c: { classes: readonly Pick<ClassEntry, "level">[] }) =>` | 6 | 0 |
| 9 | `interface ActiveFeature` | 0 | 0 |
| 18 | `const optionalKey = (classId: string) => 'optional:${classId}';` | 2 | 0 |
| 29 | `function classFeatures(c: Pick<Character, "classes" \| "choices">, cat: Pick<Catalog, "classes" \| "subclasses" \| "features">)` | 0 | 0 |
| 74 | `function spellPools(classes: readonly ClassEntry[], cat: Pick<Catalog, "classes" \| "subclasses">)` | 0 | 0 |
| 123 | `function meetsRequirements(cls: Pick<CharClass, "multiclass">, scores: Record<Ability, { value: number }>)` | 1 | 0 |
| 128 | `function hasAsi(cls: CharClass, level: number)` | 2 | 0 |
| 134 | `function hpAfterLevel(current: number, previousMax: number, nextMax: number)` | 3 | 0 |
| 138 | `function nextClasses(c: Pick<Character, "classes" \| "hpMethod">, id: string): ClassEntry[]` | 1 | 0 |
| 154 | `function hitPointGains(c: Pick<Character, "classes" \| "hpMethod" \| "hitDiceUsed">, cat: Pick<Catalog, "classes">, constitutionModifier: number)` | 0 | 0 |

**`core/resources.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 1 | `interface Resource` | 7 | 0 |
| 13 | `const usesResourceId = (ownerKey: string, i: number) => 'act:${ownerKey}${i ? '#${i}' : ""}';` | 0 | 0 |
| 15 | `type Counter = Pick<Resource, "max" \| "used" \| "unlimited">;` | 10 | 0 |
| 16 | `type Rest = Resource["reset"];` | 8 | 1 |
| 19 | `function adjustUsed(counter: Counter, delta: number): number \| undefined` | 1 | 1 |
| 29 | `function spendResource(counter: Counter, cost = 1): number \| undefined` | 3 | 2 |
| 37 | `function carrySpent<T extends Counter & { id: string }>( previous: readonly Pick<Resource, "id" \| "used">[], incoming: readonly T[], ): T[] \| undefined` | 0 | 1 |
| 55 | `const recoversOn = (resource: Pick<Resource, "reset">, kind: Rest) =>` | 0 | 0 |
| 72 | `function afterRest(state: RestState, limits: RestLimits, kind: Rest): RestState` | 2 | 0 |

**`core/rollcontext.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 7 | `interface RollContext` | 2 | 0 |
| 15 | `function unproficientArmor(sheet: Sheet)` | 0 | 0 |
| 21 | `function automaticDisadvantages({ character: c, sheet, kind, ability, skillId }: RollContext): string[]` | 2 | 0 |
| 37 | `function contextualRollMode(manual: RollMode, context?: RollContext): { mode: RollMode; note?: string }` | 1 | 1 |

**`core/schema.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 9 | `const itemDice = z.string().max(48).refine(validItemDice).transform(itemFormula);` | 1 | 0 |
| 11 | `const extraDamage = z.array(z.strictObject({ dice: itemDice, type: damageType })).max(MAX_EXTRA_DAMAGE);` | 10 | 3 |
| 12 | `const itemMechanics = z.strictObject(` | 2 | 1 |

**`core/spellcalc.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 20 | `type EffectKind = "damage" \| "heal" \| "temp" \| "hpmax" \| "pool" \| "rider";` | 0 | 0 |
| 22 | `interface SpellEffect` | 6 | 0 |
| 34 | `interface SpellResult` | 8 | 0 |
| 61 | `const SPELL_OVERRIDES: Record<string, Override> =` | 1 | 0 |
| 116 | `function pickByLevel(table: Record<string, string>, level: number): string \| null` | 0 | 0 |
| 127 | `function spellSlotOptions(spell: Spell, sheet: Sheet, _classId: string \| null): number[]` | 0 | 0 |
| 140 | `function computeSpell( spell: Spell, c: Character, sheet: Sheet, opts: { slot?: number; classId?: string \| null } = {}, ): SpellResult` | 11 | 0 |
| 288 | `function effectTotal(e: SpellEffect): DiceExpr` | 1 | 0 |
| 292 | `function effectAverage(e: SpellEffect): number` | 0 | 0 |
| 296 | `export { calc };` |  |  |

**`core/spellcasting.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 12 | `interface SpellAccess` | 2 | 0 |
| 23 | `interface SlotSource` | 2 | 0 |
| 31 | `function spellSlotSources(spell: Spell, c: Character, sheet: Sheet, classId?: string): SlotSource[]` | 1 | 1 |
| 47 | `function canRitualCast(l: SpellAccess): boolean` | 3 | 0 |
| 58 | `function bonusSpellBlocked(t: Turn, economy: Economy, level: number): string \| null` | 0 | 0 |
| 66 | `function spellCastingBlocked(c: Character, sheet: Sheet, l: SpellAccess, ritual = false): string \| null` | 4 | 0 |
| 77 | `function castSpell(c: Character, sheet: Sheet, l: SpellAccess, sourceId?: string, ritual = false): string \| null` | 1 | 0 |

**`core/spells.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 3 | `function bonusSpellConflict(previous: readonly Cast[], next: Cast)` | 0 | 1 |
| 8 | `const concentrationDC = (damage: number) => Math.max(10, Math.floor(damage / 2));` | 2 | 0 |
| 11 | `const cantripCount = (level: number) => level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1;` | 0 | 0 |
| 14 | `interface SlotPool { level: number; max: number; used: number }` | 0 | 0 |
| 15 | `function slotRemaining(pool: SlotPool, minimum: number)` | 0 | 1 |
| 18 | `interface SlotChoice { source: "spell" \| "pact"; level: number; left: number }` | 11 | 0 |
| 19 | `function spellSlots(max: readonly number[], used: readonly number[], pact?: SlotPool \| null, minimum = 1)` | 0 | 0 |
| 32 | `const ordinarySource = /^spellcasting:([1-9])$/;` | 0 | 1 |
| 33 | `function spellPayment(spell:` | 0 | 1 |

**`core/turn.ts`**

| Строка | Экспорт | Л | С |
| ---: | --- | ---: | ---: |
| 10 | `interface Turn` | 8 | 3 |
| 29 | `const ATTACK_ACTION = "Атака";` | 5 | 0 |
| 31 | `const turnOf = (c: Character): Turn => c.turn ?? {};` | 32 | 0 |
| 34 | `const turnMut = (x: Character): Turn => (x.turn ??= {});` | 44 | 0 |
| 36 | `function newTurn(x: Character)` | 2 | 0 |
| 45 | `function spendEconomy(t: Turn, economy: Economy, label: string): string \| null` | 35 | 0 |
| 77 | `function economyBlocked(t: Turn, economy: Economy): string \| null` | 5 | 0 |
| 88 | `function spentLabel(s: string): string` | 1 | 0 |
| 98 | `function attackStep(t: Turn, perAction: number, kind: "unarmed" \| "weapon" = "unarmed"): { from: "action" \| "pool" \| "none"; n: number; of: number; hint: string \| null }` | 4 | 1 |
| 128 | `function addAction(t: Turn)` | 0 | 0 |
| 132 | `function usedThisTurn(t: Turn, id: string)` | 4 | 0 |
| 136 | `function markOnce(t: Turn, id: string)` | 20 | 0 |
| 140 | `function cardPlan(t: Turn, card: ActCard, attacks: number, raging: boolean, reminders: boolean)` | 2 | 0 |
| 145 | `function applyCardPlan(t: Turn, card: ActCard, plan: Exclude<ReturnType<typeof cardPlan>, string>)` | 2 | 0 |
| 155 | `function planHit(t: Turn, cards: readonly ActCard[], attacks: number, raging: boolean, slots: import("./spells.js").SlotChoice[], smite?: import("./spells.js").SlotChoice)` | 2 | 0 |

---

## Приложение B. Имена в интерфейсе

Собрано программой: строковые литералы, совпавшие с именами каталога, 565 строк. Служебные слова (`heal`, `weapon`, `light` как тема) убраны. Столбец «Вид» определён автоматически: «рисунок» достаточно оставить ссылкой на картинку, «условие» и «таблица» — кандидаты на перенос в данные.

**`sheet/ui/AbilityInfo.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 39 | `celestial-healing-light` | условие | `const manualLight = card.key === "celestial-healing-light";` |
| 40 | `open-hand-technique` | условие | `const palm = card.key === "open-hand-technique";` |
| 48 | `deflect-missiles#1` | условие | `subtitle={card.id === "deflect-missiles#1" ? "В рамках той же реакции" : timing[when]} className="aa-card"` |
| 56 | `scribes-manifest-mind#0` | условие | `{showBalance && k && "res" in k && !k.unlimited && <span>{card.id==="scribes-manifest-mind#0" ? "Без ячейки" : "Осталось` |
| 62 | `deflect-missiles#1` | условие | `if (variant.id === "deflect-missiles#1" && i > 0) return <MechanicRow kind="ability" key={variant.id}` |
| 71 | `stunning-strike` | условие | `<div>{variant.key === "stunning-strike"` |
| 98 | `deflect-missiles#0` | условие | `const details = card?.id === "deflect-missiles#0"` |

**`sheet/ui/abilityModel.ts`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 14 | `martial-arts`, `flurry-of-blows` | условие | `const unarmed = card.key === "martial-arts" \|\| card.key === "flurry-of-blows";` |
| 21 | `quivering-palm#1` | условие | `if (card.id==="quivering-palm#1")` |
| 36 | `scribes-manifest-mind#0` | условие | `if (card.id!=="scribes-manifest-mind#0" \|\| !k \|\| !("res" in k) \|\| k.left>0) return;` |
| 46 | `eldritch-smite` | условие | `if (card.key==="eldritch-smite")` |
| 52 | `arcane-recovery` | условие | `if (k.max === 0 \|\| card.key === "arcane-recovery") return;` |
| 65 | `soulknife-psionic-power#2` | условие | `if (!k.left \|\| card.id==="soulknife-psionic-power#2") {` |

**`sheet/ui/abilityOffer.ts`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 20 | `battle-smith-steel-defender#2` | условие | `if (card.id === "battle-smith-steel-defender#2") {` |
| 26 | `soulknife-psionic-power#2` | условие | `if (cost && "res" in cost && (!cost.left \|\| card.id === "soulknife-psionic-power#2") && repeatPayments(c,sheet,cost.res,` |
| 28 | `ki` | условие | `return cost.res === "ki" ? (cost.left ? "Не хватает ци" : "Нет ци") : "Не хватает ресурса";` |
| 30 | `arcane-recovery` | условие | `if (card.key === "arcane-recovery") return null;` |
| 45 | `open-hand-technique` | условие | `const owner = feature && feature.name !== row.title && row.key !== "open-hand-technique"` |

**`sheet/ui/abilityProfiles.ts`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 48 | `flurry-of-blows`, `martial-arts` | условие | `const strikes = (card.key==="flurry-of-blows" \|\| card.key==="martial-arts") && effects?.length;` |

**`sheet/ui/Acts.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 55 | `lay-on-hands#0`, `discipline-water-whip`, `discipline-fist-of-unbroken-air` | условие | `if (card.id !== "lay-on-hands#0" && !["discipline-water-whip", "discipline-fist-of-unbroken-air",` |
| 56 | `flexible-casting-creating-spell-slots`, `metamagic-twinned-spell`, `feat:metamagic-adept` | условие | `"flexible-casting-creating-spell-slots", "metamagic-twinned-spell", "feat:metamagic-adept"].includes(card.key)) return k` |
| 73 | `martial-arts` | условие | `if (card.key === "martial-arts") {` |
| 102 | `eldritch-smite` | условие | `if (card.key === "eldritch-smite" && (!sheet.pact \|\| c.pactUsed >= sheet.pact.count)) return "нет ячеек колдуна";` |
| 122 | `divine-smite` | условие | `const selected = key === "divine-smite" && smite ? slotId(smite) : undefined;` |
| 203 | `patient-defense` | условие | `if (card.key === "patient-defense") markFeatureEffect(x,card.key,"Уклонение",6,"Преимущество на спасброски ЛОВ");` |
| 204 | `flurry-of-blows`, `drunken-master-drunken-technique` | условие | `if (card.key === "flurry-of-blows" && sheet.features.some(f => f.feature.id === "drunken-master-drunken-technique")) {` |
| 206 | `drunken-master-drunken-technique` | использование | `markFeatureEffect(x,"drunken-master-drunken-technique","Техника пьяницы",0,"Отход · +10 фт");` |
| 267 | `rage` | условие | `!["base:dash", "base:ready", "base:disengage", "rage"].includes(card.key);` |

**`sheet/ui/AfterRollAbilities.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 30 | `focused-aim` | условие | `const focus = kind === "attack" && props.face!==1 && sheet.features.some(f => f.feature.id === "focused-aim");` |
| 32 | `soulknife-soul-blades` | условие | `const homing = kind==="attack" && props.face!==1 && [BLADE,SECOND].includes(props.attackId ?? "") && has(sheet,"soulknif` |
| 33 | `focused-aim#0`, `soulknife-psionic-power#1`, `soulknife-soul-blades#0` | использование | `const offers = [focus && "focused-aim#0",knack && "soulknife-psionic-power#1",homing && "soulknife-soul-blades#0"];` |
| 55 | `focused-aim` | условие | `const focus = card.key === "focused-aim";` |
| 56 | `soulknife-soul-blades` | условие | `const homing=card.key==="soulknife-soul-blades";` |

**`sheet/ui/BardActions.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 39 | `cutting-words` | условие | `const words = card.key === "cutting-words";` |
| 87 | `college-of-eloquence` | условие | `{trained(c, "college-of-eloquence", 6) && <b>Безотказное вдохновение · при провале кость остаётся до прежнего срока.</b>` |
| 88 | `valor` | условие | `{trained(c,"valor",3) && <b>Боевое вдохновение · вместо добавки к к20 можно увеличить урон оружия или КД против одной ат` |
| 116 | `college-of-creation` | условие | `{!words && trained(c,"college-of-creation",3) && <label><CheckboxField checked={mote}` |

**`sheet/ui/CombatActions.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 57 | `psi-warrior-psionic-power#3`, `psi-warrior-psionic-dice` | таблица | `"psi-warrior-psionic-power#3":"psi-warrior-psionic-dice",` |
| 58 | `soulknife-psionic-power#0`, `soulknife-psionic-dice` | таблица | `"soulknife-psionic-power#0":"soulknife-psionic-dice",` |
| 60 | `deflect-missiles`, `slow-fall`, `step-of-the-wind`, `divination-portent`, `divine-intervention`, `celestial-healing-light` | условие | `const special = new Set(["deflect-missiles","slow-fall","step-of-the-wind","divination-portent","divine-intervention","c` |
| 61 | `flurry-of-blows`, `martial-arts` | таблица | `const series: Record<string, Mode> = {[sunBolt]:"sun","flurry-of-blows":"flurry","martial-arts":"martial"};` |
| 65 | `diamond-soul#1`, `soulknife-psionic-power#1`, `soulknife-soul-blades#0`, `stroke-of-luck#0` | условие | `const resultOnly = new Set(["diamond-soul#1","soulknife-psionic-power#1","soulknife-soul-blades#0","stroke-of-luck#0"]);` |
| 73 | `cutting-words` | условие | `const inspiration = (key:string) => key.startsWith("bardic-inspiration-d") \|\| key === "cutting-words";` |
| 84 | `lay-on-hands#0` | условие | `const hands = rows.findIndex(row=>row.cards[0].id==="lay-on-hands#0");` |
| 107 | `uncanny-dodge` | условие | `if (wait \|\| resultOnly.has(id) \|\| tableActs() \|\| why && card.key === "uncanny-dodge") return read();` |
| 110 | `battle-smith-steel-defender#2` | условие | `if (id === "battle-smith-steel-defender#2") return setSelection(id);` |
| 147 | `battle-smith-steel-defender#2` | условие | `if (card.id === "battle-smith-steel-defender#2") return <DefenderReaction {...props}/>;` |
| 148 | `celestial-healing-light` | условие | `if (card.key === "celestial-healing-light") return <HealingLight {...props}/>;` |
| 149 | `divine-intervention` | условие | `if (card.key === "divine-intervention") return <Intervention {...props}/>;` |
| 152 | `deflect-missiles`, `slow-fall`, `psi-warrior-psionic-power#0` | условие | `if (["deflect-missiles","slow-fall"].includes(row.key) \|\| card.id === "psi-warrior-psionic-power#0")` |
| 154 | `step-of-the-wind` | условие | `if (row.key === "step-of-the-wind") return <StepOfWind {...{c,sheet,row,close}}/>;` |
| 159 | `divination-portent` | условие | `{row.key === "divination-portent" && <ResourceBar c={c} sheet={sheet} id="divination-portent"/>}` |
| 164 | `flurry-of-blows` | условие | `const flurry = rows.find(r => r.key === "flurry-of-blows");` |

**`sheet/ui/Cost.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 17 | `breath-weapon` | условие | `id === "breath-weapon" ? "Выберите предка" : "";` |
| 22 | `whispers`, `feature:soulknife-psionic-power#2` | условие | `if (id === "whispers") return "feature:soulknife-psionic-power#2";` |
| 31 | `ki` | условие | `const ki = id === "ki" && !emblem;` |
| 53 | `ki` | условие | `const name = r?.name ?? (id === "ki" ? "ци" : id === BARD ? "вдохновение барда" : id === "ally" ? "кость союзника" : und` |
| 63 | `ki` | условие | `const unavailable = !art \|\| (id !== "ki" && !fileForArt(art));` |
| 69 | `lay-on-hands` | условие | `const isPool = (id: string) => id === "lay-on-hands" \|\| id === WARD;` |
| 70 | `divine-sense`, `act:cleansing-touch` | условие | `const smallScale = (id: string) => id === "divine-sense" \|\| id === "act:cleansing-touch";` |
| 186 | `feature:spell-mastery` | условие | `const art = source === "mastery" ? "feature:spell-mastery" : resourceArt(id);` |

**`sheet/ui/DeflectAction.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 29 | `psi-warrior-psionic-power#0` | условие | `const field = card.id === "psi-warrior-psionic-power#0";` |

**`sheet/ui/Editor.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 109 | `thieves-tools` | условие | `x.expertise = x.expertise.filter((e) => x.skills.includes(e) \|\| fixedSkills.has(e) \|\| e === "thieves-tools");` |
| 114 | `extra-language` | условие | `const langBudget = (race?.languageChoice?.n ?? 0) + (c.subraceId ? catalog.subraces[c.subraceId]?.languageChoice?.n ?? 0` |

**`sheet/ui/Effects.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 28 | `frightened`, `charmed` | условие | `if ((id === "frightened" \|\| id === "charmed") && c.toggles.rage &&` |
| 29 | `mindless-rage` | условие | `sheet.features.some(({ feature }) => feature.id === "mindless-rage")) return "Бездумная ярость";` |
| 30 | `poisoned` | условие | `if (id === "poisoned") {` |
| 32 | `alchemist-chemical-mastery`, `purity-of-body`, `natures-ward` | условие | `["alchemist-chemical-mastery", "purity-of-body", "natures-ward"].includes(feature.id));` |
| 34 | `poison-immunity` | условие | `const trait = sheet.traits.find(t => t.id === "poison-immunity");` |
| 59 | `exhaustion` | условие | `const conditions = cat.ref.conditions.filter(o => o.id !== "exhaustion");` |
| 89 | `charmed`, `frightened` | условие | `const needsSource = ["charmed", "frightened"].includes(cd.id);` |
| 106 | `exhaustion` | рисунок | `<MechanicRow kind="effect" art="condition:exhaustion" title="Истощение" detail={exhaustion[c.exhaustion]} onTap={() => o` |
| 107 | `exhaustion` | использование | `onInfo={() => openInfo("exhaustion")} control={table?.project ? <b>{c.exhaustion}/6</b> :` |
| 119 | `exhaustion` | условие | `{reading === "exhaustion" && <ol>{exhaustion.slice(1).map((name, i) =>` |
| 122 | `exhaustion` | условие | `{reading !== "exhaustion" && !table?.project && <>` |
| 138 | `exhaustion` | использование | `const active = [...c.conditions, ...(c.exhaustion ? ["exhaustion"] : [])];` |
| 144 | `exhaustion` | рисунок | `return {art:"condition:"+id, title:conditionName(id)+(id === "exhaustion" ? " "+c.exhaustion :` |
| 154 | `spores-fungal-infestation`, `path-of-wild-magic-bolstering-magic` | условие | `const perTarget = base === "spores-fungal-infestation" \|\| base === "path-of-wild-magic-bolstering-magic";` |
| 158 | `hex` | условие | `if (e.id === "hex" && e.hexAbility) return [e.targetName, abilityShort(e.hexAbility)].filter(Boolean).join(" · ");` |
| 160 | `call-lightning` | условие | `if (e.id === "call-lightning") return e.storm ? "Гроза" : "";` |
| 163 | `shield` | использование | `case "shield": return "+5 к КД";` |
| 164 | `shield-of-faith` | использование | `case "shield-of-faith": return "+2 к КД";` |
| 165 | `mage-armor` | использование | `case "mage-armor": return "13 + ЛОВ";` |
| 166 | `fly` | использование | `case "fly": return "60 фт";` |
| 167 | `haste` | использование | `case "haste": return "+2 к КД";` |
| 187 | `mage-armor` | условие | `if (e.id === "mage-armor") {` |
| 203 | `shield` | условие | `e.id === "shield" ? "До начала вашего хода" : effectTime(e.remaining);` |
| 204 | `produce-flame` | условие | `const flame = e.id === "produce-flame" && !pending && !!onSpell;` |
| 205 | `spiritual-weapon` | условие | `const repeat = (e.id === "spiritual-weapon" \|\| flame) && onSpell;` |
| 208 | `web` | условие | `const shortTarget = target && e.target==="other" && e.id!=="web" && target.length < 14;` |
| 209 | `web` | условие | `if (!shortTarget && target && (e.id !== "web" \|\| e.targetName)) {` |
| 210 | `fly`, `mage-armor`, `shield`, `shield-of-faith`, `haste` | условие | `const kind = e.target === "other" ? "target" : e.id === "fly" ? "speed" : ["mage-armor","shield","shield-of-faith","hast` |
| 215 | `mage-armor` | условие | `e.id === "mage-armor" && !table?.project ? <ApplyButton className="effect-dismiss" intent="secondary" disabled={!!econom` |
| 225 | `call-lightning` | условие | `{effects.filter(e => e.id === "call-lightning" && e.concentration && c.pendingSpell?.spellId !== e.id)` |
| 234 | `wild-companion` | условие | `{(selected.id.startsWith("spores-fungal-infestation#") \|\| selected.id === "wild-companion") &&` |
| 247 | `hex`, `hunters-mark` | условие | `footer={read.id === "hex" \|\| read.id === "hunters-mark" ? <MoveMark c={c} id={read.id} /> : undefined} />}` |

**`sheet/ui/FeatureChoices.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 60 | `spell-mastery` | условие | `{g.book && <p className="tip">{f.id === "spell-mastery" ? "Подготовьте выбранное заклинание, чтобы накладывать его без я` |
| 104 | `thieves-tools` | условие | `if (f.class === "rogue" && sheet.profs.has("thieves-tools") && (!c.expertise.includes("thieves-tools") \|\| picked.include` |
| 129 | `circle-of-the-land` | условие | `const spells = f.id === "circle-of-the-land" ? catalog.subclasses.land.spells.filter((s) => s.feature === opt.id) : [];` |

**`sheet/ui/LevelUp.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 76 | `thieves-tools` | условие | `const removed = next.choices[key].filter((id) => !profs.has(id === "thieves-tools" ? id : "skill-" + id));` |

**`sheet/ui/LevelUpSummary.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 61 | `feature:unarmed-strike` | условие | `return item ? itemArt(item) : uid==="unarmed" ? "feature:unarmed-strike" : "";` |
| 79 | `bardic-inspiration` | условие | `{detail.resource === "bardic-inspiration" && <p>Кость вдохновения меняется и для приёмов вашей коллегии. Передача кости ` |
| 87 | `acid-splash` | использование | `const acid = spellRule("acid-splash");` |
| 89 | `acid-splash` | использование | `const formula = formatDice(parseDice(spellFormula({id:"acid-splash"},0,level)));` |
| 100 | `potent-cantrip` | условие | `const summary = f.id === "potent-cantrip"` |
| 103 | `potent-cantrip` | условие | `const missing = f.id === "potent-cantrip" && !c.spells.some(s => {` |
| 114 | `potent-cantrip` | условие | `{f.id === "potent-cantrip" && <PotentExample level={f.level}/>}` |

**`sheet/ui/profiles/artificer.attack.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 21 | `feature:armorer-armor-model`, `infusion-arcane-propulsion-armor` | условие | `art:(_c,a)=>[launcher,gauntlet].includes(a.uid)?"feature:armorer-armor-model":a.uid==="infusion-arcane-propulsion-armor"` |
| 24 | `alchemist` | условие | `{artSub(c)==="alchemist"&&<Elixirs c={c} sheet={sheet}/>}` |
| 25 | `artillerist` | условие | `{artSub(c)==="artillerist"&&artLevel(c)>=3&&<CannonRow c={c} sheet={sheet}/>}` |
| 26 | `armorer` | условие | `{artSub(c)==="armorer"&&<ArmorActions c={c} sheet={sheet} shoot={shoot}/>}` |
| 54 | `armorer-armor-model` | условие | `allow:k=>k.key!==joltId&&k.key!=="armorer-armor-model"&&!k.key.startsWith("infusion-"),` |

**`sheet/ui/profiles/artificer.gear.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 101 | `infusion-boots-of-the-winding-path` | условие | `{id==="infusion-boots-of-the-winding-path"&&effect.linked&&<>` |
| 269 | `feature:alchemist-experimental-elixir` | рисунок | `if(bottle.kind===1) rollDamage("Эликсир лечения",add(dice(2,4),flat(sheet.mods.int)),{effectKind:"heal",art:"feature:alc` |
| 274 | `feature:alchemist-restorative-reagents` | рисунок | `{extra&&<MechanicRow kind="roll" title="Восстанавливающие реагенты" art="feature:alchemist-restorative-reagents"` |
| 278 | `feature:alchemist-restorative-reagents` | рисунок | `art:"feature:alchemist-restorative-reagents",effectKind:"temp",` |
| 285 | `feature:alchemist-experimental-elixir` | рисунок | `art="feature:alchemist-experimental-elixir" price={action}` |

**`sheet/ui/profiles/artificer.profile.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 31 | `artificer-magical-tinkering` | константа | `const crafts="artificer-magical-tinkering";` |
| 32 | `artillerist-eldritch-cannon` | константа | `const cannon="artillerist-eldritch-cannon";` |
| 33 | `artillerist-explosive-cannon` | константа | `const explosive="artillerist-explosive-cannon";` |
| 34 | `alchemist-experimental-elixir` | константа | `const elixir="alchemist-experimental-elixir";` |
| 35 | `alchemist-restorative-reagents` | константа | `const reagents="alchemist-restorative-reagents";` |
| 36 | `alchemist-chemical-mastery` | константа | `const mastery="alchemist-chemical-mastery";` |
| 38 | `lesser-restoration` | использование | `[reagents+"#1"]:"lesser-restoration",` |
| 39 | `greater-restoration` | использование | `[mastery+"#1"]:"greater-restoration",` |
| 40 | `heal` | использование | `[mastery+"#2"]:"heal",` |
| 42 | `artificer-infuse-item` | константа | `const infuse="artificer-infuse-item";` |
| 43 | `artificer-spell-storing-item` | константа | `const store="artificer-spell-storing-item";` |
| 101 | `artillerist-fortified-position` | использование | `{[cannon,explosive,"artillerist-fortified-position"].map(key=>{` |
| 119 | `woodcarvers-tools` | условие | `const tools=smithTools(c)\|\|c.inventory.some(i=>i.baseId==="woodcarvers-tools"&&carriedBySelf(c,i));` |
| 352 | `artificer-soul-of-artifice` | условие | `{card.key==="artificer-soul-of-artifice"&&<p>Выбор инфузии открывается при падении до 0 хитов без мгновенной смерти.</p>` |
| 358 | `artificer-soul-of-artifice` | условие | `handles:k=>[cannon,explosive,elixir,reagents,infuse,store,flashKey,crafts,"artificer-soul-of-artifice"].includes(k.key)\|` |

**`sheet/ui/profiles/artificer.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 18 | `thieves-tools` | использование | `const [tool,setTool]=useState("thieves-tools");` |
| 20 | `rune-knight` | условие | `const knight=c.classes.some(cl=>cl.subclassId==="rune-knight");` |
| 21 | `rune-fire` | использование | `const fire=knight&&runeActive(c,"rune-fire");` |
| 24 | `thieves-tools` | условие | `const tools=cat.equipmentList.filter(i=>i.cat==="tools"\|\|i.id==="thieves-tools");` |

**`sheet/ui/profiles/barbarian.attack.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 23 | `reckless-attack` | константа | `const reckless = "reckless-attack";` |
| 24 | `ancestral-guardian-ancestral-protectors` | константа | `const ancestor = "ancestral-guardian-ancestral-protectors";` |
| 25 | `path-of-the-beast-bestial-soul` | константа | `const soul = "path-of-the-beast-bestial-soul";` |
| 26 | `path-of-the-beast-infectious-fury` | константа | `const infection = "path-of-the-beast-infectious-fury";` |
| 27 | `storm-herald-raging-storm` | константа | `const ragingStorm = "storm-herald-raging-storm";` |
| 28 | `battlerager-armor` | константа | `const spikes = "battlerager-armor";` |
| 29 | `path-of-wild-magic-wild-surge` | константа | `const wild = "path-of-wild-magic-wild-surge";` |
| 84 | `path-of-the-beast` | условие | `const moving = path === "path-of-the-beast" && level >= 6;` |
| 85 | `storm-herald` | условие | `const ward = path === "storm-herald" && level >= 6 && state?.terrain;` |
| 103 | `shield:` | использование | `const shield:Fact[] = heavyArmor(sheet) ? [] :` |
| 104 | `totem-warrior-totem-spirit-bear` | условие | `sheet.features.some(o => o.feature.id === "totem-warrior-totem-spirit-bear") ?` |
| 113 | `cavalier` | условие | `{active && c.turn?.outsideTurn && !c.classes.some(cl => cl.classId === "rogue" \|\| cl.subclassId === "cavalier") &&` |
| 117 | `feature:storm-herald-storm-soul` | рисунок | `{ward && <MechanicRow kind="effect" title={"Душа бури · " + effect} art="feature:storm-herald-storm-soul"` |
| 122 | `storm-herald-storm-soul` | использование | `onInfo={() => show("storm-herald-storm-soul")} />}` |
| 123 | `feature:path-of-the-beast-call-the-hunt` | рисунок | `{active && state?.hunt && <MechanicRow kind="effect" title="Зов охоты" art="feature:path-of-the-beast-call-the-hunt"` |
| 126 | `path-of-the-beast-call-the-hunt` | использование | `onInfo={() => show("path-of-the-beast-call-the-hunt")} />}` |
| 135 | `feature:rage` | рисунок | `{state?.ended && <MechanicRow kind="effect" title="Ярость завершена" art="feature:rage" detail={state.ended}` |
| 138 | `feature:rage` | рисунок | `art="feature:rage" size={36}` |
| 142 | `rage` | использование | `state?.frenzy && "Бешенство"]} onInfo={() => show("rage")} />}` |
| 150 | `battlerager` | условие | `{active && path === "battlerager" && level >= 14 && spikedArmor(c, sheet) && !blockedTurn(c) &&` |
| 151 | `feature:battlerager-spiked-retribution` | рисунок | `<MechanicRow kind="effect" title="Возмездие шипами" art="feature:battlerager-spiked-retribution"` |
| 153 | `battlerager-spiked-retribution` | использование | `onInfo={() => show("battlerager-spiked-retribution")} />}` |
| 160 | `path-of-wild-magic` | условие | `{active && path === "path-of-wild-magic" && !state?.surgeChoice && <MechanicRow kind="effect" title={state?.surge ? "Всп` |
| 163 | `storm-herald` | условие | `{active && path === "storm-herald" && storm && <MechanicRow kind="ability" title={"Аура бури · " + effect}` |
| 188 | `battlerager` | условие | `const spiked = path === "battlerager";` |
| 193 | `frenzy` | рисунок | `<MechanicRow kind="weapon" title={spiked ? a.name : "Бешенство · " + a.name} key={a.uid} art={"feature:" + (spiked ? spi` |
| 200 | `ancestral-guardian` | условие | `return c.toggles.rage && barbarian(c)?.subclassId === "ancestral-guardian" &&` |
| 213 | `battlerager` | условие | `if (a.uid === "rage:spikes" && barbarian(c)?.subclassId === "battlerager" && spikedArmor(c, sheet)) return a.name;` |
| 221 | `battlerager` | условие | `if (x.toggles.rage && !state.first && state.reckless && cl.subclassId === "battlerager" && cl.level >= 6)` |
| 227 | `zealot-divine-fury` | условие | `allow: card => !["zealot-divine-fury", ancestor, infection, ragingStorm].includes(card.key),` |
| 280 | `zealot`, `zealot-divine-fury`, `sun-soul-radiant-sun-bolt` | условие | `if (path.subclassId === "zealot" && !turnOf(x).once?.["zealot-divine-fury"] && ctx.a.uid !== "sun-soul-radiant-sun-bolt"` |
| 286 | `zealot-divine-fury` | использование | `markOnce(turnMut(x), "zealot-divine-fury");` |

**`sheet/ui/profiles/barbarian.gear.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 9 | `battlerager` | условие | `if (barbarian(c)?.subclassId !== "battlerager") return null;` |

**`sheet/ui/profiles/barbarian.profile.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 29 | `path-of-wild-magic-wild-surge` | константа | `const surge = "path-of-wild-magic-wild-surge";` |
| 30 | `ancestral-guardian-spirit-shield` | константа | `const shield = "ancestral-guardian-spirit-shield";` |
| 31 | `retaliation` | константа | `const retaliation = "retaliation";` |
| 32 | `path-of-the-beast-form-of-the-beast` | константа | `const blade = "path-of-the-beast-form-of-the-beast";` |
| 33 | `battlerager-charge` | константа | `const charge = "battlerager-charge";` |
| 34 | `storm-herald-raging-storm` | константа | `const stormFury = "storm-herald-raging-storm";` |
| 35 | `storm-herald-storm-aura` | константа | `const storm = "storm-herald-storm-aura";` |
| 36 | `rage` | константа | `const rage = "rage";` |
| 37 | `path-of-the-beast-call-the-hunt` | константа | `const call = "path-of-the-beast-call-the-hunt";` |
| 38 | `path-of-wild-magic-bolstering-magic` | константа | `const bolster = "path-of-wild-magic-bolstering-magic";` |
| 39 | `path-of-wild-magic-unstable-backlash` | константа | `const backlash = "path-of-wild-magic-unstable-backlash";` |
| 116 | `path-of-wild-magic` | условие | `if (done && barbarian(c)?.subclassId === "path-of-wild-magic") wildRoll(useStore.getState().chars[c.id]);` |
| 140 | `path-of-the-beast`, `storm-herald`, `zealot` | условие | `const incomplete = (path === "path-of-the-beast" && !beast) \|\| (path === "storm-herald" && !element) \|\| (path === "zealo` |
| 141 | `feature:rage` | рисунок | `return <MechanicCard kind="ability" mode={why ? "blocked" : "choose"} open title="Впасть в ярость" art="feature:rage"` |
| 151 | `berserker` | условие | `{path === "berserker" && <>` |
| 156 | `path-of-the-beast` | условие | `{path === "path-of-the-beast" && choose("Форма зверя", beasts, beastArt, beast, setBeast)}` |
| 165 | `storm-herald` | условие | `{path === "storm-herald" && canChooseTerrain(c) && choose("Аура бури · среда до нового уровня варвара", terrain, id => "` |
| 166 | `zealot` | условие | `{path === "zealot" && !state?.divine && choose("Божественный гнев · выберите тип при получении умения", divine, id => "d` |
| 394 | `reckless-attack`, `battlerager-armor`, `frenzy`, `zealot-divine-fury` | использование | `const contextual = ["reckless-attack", "battlerager-armor", "frenzy", "zealot-divine-fury",` |
| 395 | `zealot-fanatical-focus`, `path-of-the-beast-infectious-fury`, `battlerager-reckless-abandon`, `indomitable-might` | использование | `"zealot-fanatical-focus", "path-of-the-beast-infectious-fury", "battlerager-reckless-abandon", surge, blade, call, storm` |
| 405 | `berserker`, `path-of-the-beast`, `storm-herald` | условие | `if (p === "berserker" \|\| p === "path-of-the-beast" \|\| (p === "storm-herald" && canChooseTerrain(c)) \|\|` |
| 406 | `zealot` | условие | `(p === "zealot" && !c.profiles?.warrior?.divine)) return false;` |
| 479 | `feature:indomitable-might` | рисунок | `art="feature:indomitable-might" onTap={() => onBonus(sheet.scores.str.value - total, "Неукротимая мощь")} /></>;` |
| 481 | `zealot` | условие | `if (kind === "save" && cl.level >= 6 && cl.subclassId === "zealot" && c.toggles.rage && !c.profiles?.warrior?.zeal) {` |
| 482 | `feature:zealot-fanatical-focus` | рисунок | `return <SaveAgain {...props} label="Фанатичная решимость" art="feature:zealot-fanatical-focus" detail="Раз за ярость"` |

**`sheet/ui/profiles/bard.attack.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 28 | `swords` | условие | `{trained(c,"swords",14) && <div className="power-part">` |
| 36 | `swords` | условие | `{trained(c,"swords",14) && <EffectsPreview parts={[{formula:"1к"+sides,type:ctx.a.damageType,kind:"damage"}]}/>}` |
| 49 | `swords` | условие | `type:0,master:trained(ctx.c,"swords",14) && !hasDie(ctx),manual:"",other:"",follow:false` |
| 54 | `swords` | условие | `const swords = trained(c,"swords",3) && payment.from==="action";` |
| 55 | `whispers` | условие | `const whispers = trained(c,"whispers",3);` |
| 58 | `swords` | условие | `const master = swords && trained(c,"swords",14);` |
| 83 | `valor` | условие | `const available = (c:HitContext["c"]) => !!profile(c).battleMagic && trained(c,"valor",14) && !economyReason(c,"bonus");` |
| 89 | `whispers` | условие | `if (!trained(c,"whispers",3)) return a;` |
| 101 | `swords` | условие | `if (trained(c,"swords",3) && payment.from==="action" && !c.turn?.outsideTurn)` |

**`sheet/ui/profiles/circles.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 21 | `wildfire-summon-wildfire-spirit`, `stars-starry-form`, `stars-star-map` | константа | `export const fire = "wildfire-summon-wildfire-spirit", star = "stars-starry-form", map = "stars-star-map";` |
| 22 | `spores-symbiotic-entity`, `spores-halo-of-spores`, `stars-cosmic-omen` | константа | `export const symbiosis = "spores-symbiotic-entity", halo = "spores-halo-of-spores", omen = "stars-cosmic-omen";` |
| 23 | `dreams-balm-of-the-summer-court`, `shepherd-spirit-totem` | константа | `export const dreams = "dreams-balm-of-the-summer-court", shepherd = "shepherd-spirit-totem";` |
| 248 | `feature:stars-twinkling-constellations` | рисунок | `{d.stars && changeable && switching && <MechanicCard kind="ability" mode="choose" open title="Сменить созвездие" art="fe` |

**`sheet/ui/profiles/cleric.attack.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 15 | `divine-strike` | условие | `if (card.key === "divine-strike" \|\| card.key.endsWith("-divine-strike")) return !c.turn?.outsideTurn;` |

**`sheet/ui/profiles/cleric.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 30 | `blessed-strikes` | константа | `const blessing = "blessed-strikes";` |
| 40 | `spell:bless` | рисунок | `{bless && <MechanicRow kind="spell" title="Благословение" art="spell:bless" label="Благословение · добавить к4"` |

**`sheet/ui/profiles/clericStatus.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 121 | `charmed`, `frightened` | использование | `{["charmed","frightened"].map(id => <ApplyButton intent="secondary" key={id} disabled={!inside \|\| !valid \|\| twilightDone` |

**`sheet/ui/profiles/Companion.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 23 | `battle-smith-arcane-jolt` | константа | `export const joltId="battle-smith-arcane-jolt";` |

**`sheet/ui/profiles/divineAction.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 57 | `channel-divinity` | условие | `if (economy !== "none" && costs["channel-divinity"] > 0) {` |

**`sheet/ui/profiles/druid.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 16 | `wildfire-enhanced-bond` | условие | `sheet.features.some(k => k.feature.id === "wildfire-enhanced-bond") && !roll.applied?.includes("Усиленная связь")) {` |
| 17 | `feature:wildfire-enhanced-bond` | рисунок | `return <DivineDie key={roll.id} roll={roll} type={effect} art="feature:wildfire-enhanced-bond"` |
| 27 | `feature:stars-starry-form#3` | рисунок | `return <MechanicRow kind="ability" title="Дракон" art="feature:stars-starry-form#3"` |

**`sheet/ui/profiles/druidChoices.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 14 | `wild-companion`, `spores-fungal-infestation` | константа | `export const companion = "wild-companion", infection = "spores-fungal-infestation";` |
| 15 | `wildfire-blazing-revival`, `wildfire-cauterizing-flames`, `moon-thousand-forms` | константа | `export const rebirth = "wildfire-blazing-revival", flame = "wildfire-cauterizing-flames", faces = "moon-thousand-forms";` |
| 28 | `alter-self` | использование | `sourceKey={key} id="alter-self" classId="druid" ability="wis" cost={0} resource={faces}` |

**`sheet/ui/profiles/equipmentRest.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 40 | `armorer` | условие | `const smith=level>=3&&artSub(c)==="armorer";` |
| 95 | `infusion-resistant-armor` | условие | `{id==="infusion-resistant-armor"&&<label>Сопротивление<SelectField value={res} onValueChange={setRes}>` |
| 100 | `infusion-resistant-armor` | условие | `const selection={uid:item.uid,id,part,linked:link&&attune,resistance:id==="infusion-resistant-armor"?res:undefined};` |
| 109 | `alchemist` | условие | `{long&&artSub(c)==="alchemist"&&level>=3&&<Disclosure className="gear-attune"><DisclosureSummary>Экспериментальный эликс` |
| 137 | `artillerist` | условие | `{long&&level>=5&&artSub(c)==="artillerist"&&<Disclosure className="gear-attune">` |

**`sheet/ui/profiles/fighter.attack.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 32 | `charmed`, `frightened` | использование | `const mental = ["charmed","frightened"];` |
| 34 | `psi-warrior` | условие | `const opening = cl.subclassId === "psi-warrior" && cl.level >= 10 && (!t \|\| t.once?.[GUARDED] === 1) &&` |
| 51 | `feature:purple-dragon-knight-inspiring-surge` | рисунок | `art="feature:purple-dragon-knight-inspiring-surge" detail={{kind:"target",text:state.allies}}` |
| 56 | `feature:samurai-fighting-spirit` | рисунок | `{state.spirit && <MechanicRow kind="effect" art="feature:samurai-fighting-spirit" title="Боевой дух"` |
| 60 | `feature:eldritch-knight-eldritch-strike` | рисунок | `{state.curse && <MechanicRow kind="effect" art="feature:eldritch-knight-eldritch-strike" title="Мистический удар"` |
| 77 | `samurai` | условие | `if (cl?.subclassId !== "samurai" \|\| cl.level < 15 \|\| t.outsideTurn \|\| c.pendingAttack) return null;` |
| 108 | `arcane-archer` | условие | `const archery = cl.subclassId === "arcane-archer";` |
| 165 | `maneuver-trip-attack` | условие | `const trip = card.key === "maneuver-trip-attack";` |
| 205 | `arcane-shot-bursting-arrow` | условие | `d.note += "\n" + card.name + " · " + (card.key === "arcane-shot-bursting-arrow" ?` |
| 236 | `eldritch-knight` | условие | `if (cl.subclassId === "eldritch-knight" && cl.level >= 10 && a.uid !== "unarmed") {` |
| 237 | `eldritch-knight-eldritch-strike` | константа | `const key = "eldritch-knight-eldritch-strike";` |
| 270 | `champion` | условие | `if (cl.subclassId === "champion" && cl.level >= 18 && x.hp.current > 0) {` |
| 293 | `battle-master-maneuvers` | условие | `if (payment.label === "Ответный удар" && !c.choices["battle-master-maneuvers"]?.includes(RIPOSTE)) return "Этот приём не` |
| 313 | `rune-fire#1` | условие | `if (pending.last.picked?.includes("rune-fire#1")) {` |
| 317 | `psi-warrior` | условие | `if (fighter(x)?.subclassId === "psi-warrior" && !x.turn?.outsideTurn && !x.turn?.once?.["psionic-strike"] &&` |

**`sheet/ui/profiles/fighter.gear.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 12 | `eldritch-knight` | условие | `if (arch === "eldritch-knight" && sheet.items.some(i => i.base?.weapon && i.item.uid === item.uid)) {` |
| 22 | `rune-knight` | условие | `if (arch !== "rune-knight") return null;` |
| 34 | `rune-fire` | условие | `detail={selected ? (feature.id === "rune-fire" ? "С вами · двойное мастерство с инструментами" : "С вами") :` |

**`sheet/ui/profiles/fighter.profile.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 66 | `purple-dragon-knight` | условие | `const inspiration = cl.subclassId === "purple-dragon-knight" && cl.level >= 10;` |
| 79 | `eldritch-knight` | условие | `{cl.subclassId === "eldritch-knight" && cl.level >= 15 && <p>Чародейский рывок · телепортация до 30 фт.</p>}` |
| 104 | `feature:second-wind` | рисунок | `art: "feature:second-wind", subtitle: "Лечение", damageType: "healing",` |
| 114 | `feature:second-wind` | рисунок | `return <MechanicCard kind="ability" mode={reason ? "blocked" : "apply"} open title="Второе дыхание" art="feature:second-` |
| 121 | `purple-dragon-knight` | условие | `{cl.subclassId === "purple-dragon-knight" && <>` |
| 305 | `psi-warrior-telekinetic-adept` | константа | `const leap = "psi-warrior-telekinetic-adept";` |
| 306 | `psi-warrior-bulwark-of-force` | константа | `const wall = "psi-warrior-bulwark-of-force";` |
| 409 | `indomitable` | использование | `if (!k \|\| !remaining(c, sheet, "indomitable")) return null;` |
| 411 | `purple-dragon-knight` | условие | `const bulwark = cl.subclassId === "purple-dragon-knight" && cl.level >= 15 && !blockedTurn(c) &&` |
| 415 | `indomitable` | использование | `pay={x => usePoints(x, sheet, "indomitable", 1)} />;` |
| 418 | `maneuver-ambush` | условие | `? PRECISION : kind === "check" && skillId === "stealth" ? "maneuver-ambush" :` |
| 419 | `maneuver-commanding-presence` | условие | `kind === "check" && ["intimidation", "performance", "persuasion"].includes(skillId ?? "") ? "maneuver-commanding-presenc` |
| 420 | `maneuver-tactical-assessment` | условие | `kind === "check" && ["insight", "investigation", "history"].includes(skillId ?? "") ? "maneuver-tactical-assessment" : "` |

**`sheet/ui/profiles/LightningAgain.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 18 | `spell:call-lightning` | константа | `const art = "spell:call-lightning";` |

**`sheet/ui/profiles/monk.attack.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 11 | `quivering-palm` | константа | `const palm = "quivering-palm";` |
| 12 | `mercy-hand-of-harm` | константа | `const harm = "mercy-hand-of-harm";` |
| 15 | `mercy-flurry-of-healing-and-harm` | использование | `hasFeature(ctx.sheet,"mercy-flurry-of-healing-and-harm");` |
| 18 | `empty-body` | условие | `advantage:({c})=>c.vitals?.features?.some(f=>f.id==="empty-body") ? "Пустое тело · невидимость" : undefined,` |
| 45 | `ki` | таблица | `price:{kind:"resource",id:"ki",n:3,c,sheet}, disabled, reason:disabled?"Нужно 3 ци":undefined,` |
| 54 | `ki` | использование | `if (!usePoints(x,sheet,"ki",3)) return "Для Дрожащей ладони нужно ещё 3 ци";` |

**`sheet/ui/profiles/monk.profile.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 24 | `burning-hands` | таблица | `[CINDERS]:"burning-hands",` |
| 25 | `discipline-gong-of-the-summit`, `shatter` | таблица | `"discipline-gong-of-the-summit":"shatter",` |
| 26 | `discipline-breath-of-winter`, `cone-of-cold` | таблица | `"discipline-breath-of-winter":"cone-of-cold",` |
| 27 | `discipline-wave-of-rolling-earth`, `wall-of-stone` | таблица | `"discipline-wave-of-rolling-earth":"wall-of-stone",` |
| 28 | `discipline-fist-of-four-thunders`, `thunderwave` | таблица | `"discipline-fist-of-four-thunders":"thunderwave",` |
| 29 | `discipline-rush-of-the-gale-spirits`, `gust-of-wind` | таблица | `"discipline-rush-of-the-gale-spirits":"gust-of-wind",` |
| 30 | `discipline-clench-of-the-north-wind`, `hold-person` | таблица | `"discipline-clench-of-the-north-wind":"hold-person",` |
| 31 | `discipline-ride-the-wind`, `fly` | таблица | `"discipline-ride-the-wind":"fly",` |
| 32 | `discipline-flames-of-the-phoenix`, `fireball` | таблица | `"discipline-flames-of-the-phoenix":"fireball",` |
| 33 | `discipline-eternal-mountain-defense`, `stoneskin` | таблица | `"discipline-eternal-mountain-defense":"stoneskin",` |
| 34 | `discipline-river-of-hungry-flame`, `wall-of-fire` | таблица | `"discipline-river-of-hungry-flame":"wall-of-fire",` |
| 35 | `discipline-mist-stance`, `gaseous-form` | таблица | `"discipline-mist-stance":"gaseous-form",` |
| 37 | `darkness`, `darkvision`, `pass-without-trace`, `silence`, `minor-illusion` | использование | `const shadows = ["darkness","darkvision","pass-without-trace","silence","minor-illusion"];` |
| 42 | `empty-body` | условие | `const body=card.key==="empty-body";` |
| 45 | `frightened`, `charmed` | условие | `const conditions=c.conditions.filter(id=>id==="frightened" \|\| id==="charmed");` |
| 49 | `frightened` | условие | `const title=id==="frightened"?"Испуг":"Очарование";` |
| 57 | `empty-body#1` | условие | `if (card.id==="empty-body#1") return <>` |
| 90 | `ki` | условие | `const ki = sheet.resources.find(r=>r.id==="ki");` |
| 97 | `ki` | использование | `{spell ? <FeatureSpellCard c={c} sheet={sheet} classId="monk" id={spell.id} resource="ki" ability="wis"` |
| 106 | `ki` | условие | `<ApplyButton key={i} intent="secondary" disabled={i+cost>left} aria-pressed={n===i} onClick={()=>setN(i)} price={{kind:"` |
| 115 | `ki` | таблица | `slot:spell.level+n,ability:"wis",resource:"ki",cost:price});` |
| 118 | `ki` | рисунок | `art={"spell:"+id} price={price>0 ? {kind:"resource",id:"ki",n:price,c,sheet} : {kind:"free"}}` |
| 131 | `quivering-palm#1`, `empty-body`, `stillness-of-mind` | условие | `handles: card => card.id==="quivering-palm#1" \|\| [SHADOW,TOUCH,ASTRAL,sunBolt,"empty-body","stillness-of-mind"].includes` |
| 138 | `quivering-palm` | условие | `if (card.key === "quivering-palm") return c.vitals?.features?.some(f=>f.id===card.key) ? null : "Нужна метка Дрожащей ла` |
| 144 | `empty-body`, `stillness-of-mind` | условие | `if (["empty-body","stillness-of-mind"].includes(props.card.key)) return <InnerDiscipline {...props}/>;` |
| 145 | `quivering-palm` | условие | `if (props.card.key==="quivering-palm") return <ClosePalm {...props}/>;` |
| 153 | `ki` | условие | `const r=sheet.resources.find(r=>r.id==="ki");` |
| 154 | `diamond-soul` | условие | `if (kind!=="save" \|\| !hasFeature(sheet,"diamond-soul") \|\| dc!==undefined && total>=dc \|\|` |
| 156 | `feature:diamond-soul#1`, `ki` | рисунок | `return <SaveAgain {...props} label="Алмазная душа" art="feature:diamond-soul#1" detail="Обязателен второй результат" pri` |
| 157 | `ki` | использование | `pay={x=>usePoints(x,sheet,"ki",1)}/>;` |

**`sheet/ui/profiles/paladin.attack.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 31 | `aura-improvements` | условие | `const cards = actCards(c,sheet,actsFor(c)).filter(card=>card.key!=="aura-improvements" &&` |
| 32 | `treachery-aura` | условие | `(card.key.includes("aura-") \|\| card.key==="treachery-aura") && card.economy==="passive" &&` |
| 34 | `aura-of-protection` | условие | `const aura = cards.find(k=>k.key==="aura-of-protection");` |
| 40 | `aura-of-protection`, `aura-of-devotion`, `aura-of-courage` | условие | `const aware = ["aura-of-protection","aura-of-devotion","aura-of-courage"].includes(k.key);` |
| 41 | `glory-aura-of-alacrity`, `treachery-aura` | условие | `const feet = k.key==="glory-aura-of-alacrity" ? cls.level>=18 ? 10 : 5 : k.key==="treachery-aura" ? 5 : radius;` |
| 59 | `conquest-aura-of-conquest` | условие | `effects={k.key==="conquest-aura-of-conquest" && !reason` |
| 139 | `redemption` | условие | `{cls?.subclassId==="redemption" && cls.level===20 && <Emissary c={c}/>}` |
| 198 | `glory`, `divine-smite#0` | условие | `if (paladin(x)?.subclassId==="glory" && pending.last.picked?.includes("divine-smite#0"))` |
| 206 | `ancients-elder-champion`, `ancients` | условие | `if (active(x,"ancients-elder-champion") && paladin(x)?.subclassId==="ancients")` |

**`sheet/ui/profiles/paladin.profile.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 71 | `poisoned` | условие | `if (self && chosen.includes("Яд") && !heal) setManualCondition(x,"poisoned",false);` |
| 123 | `ancients-elder-champion` | таблица | `[SENSE]:12,[SACRED]:60,[VOW]:60,[NIMBUS]:60,"ancients-elder-champion":60,` |
| 124 | `vengeance-avenging-angel`, `crown-exalted-champion`, `glory-living-legend` | таблица | `"vengeance-avenging-angel":3600,"crown-exalted-champion":3600,"glory-living-legend":60,` |
| 125 | `watchers-mortal-bulwark`, `treachery-icon`, `conquest-invincible-conqueror` | таблица | `"watchers-mortal-bulwark":60,"treachery-icon":60,"conquest-invincible-conqueror":60,` |
| 126 | `glory-channel-divinity-peerless-athlete`, `watchers-channel-divinity-watchers-will` | таблица | `"glory-channel-divinity-peerless-athlete":600,"watchers-channel-divinity-watchers-will":60,` |
| 176 | `cleansing-touch` | условие | `id==="cleansing-touch" && (ally ? !target.trim() : !selected.some(e=>e.id===spell)) ? "Выберите заклинание" : "");` |
| 187 | `vengeance-avenging-angel` | условие | `: id==="vengeance-avenging-angel" ? "Полёт 60 фт · аура 30 фт · МДР Сл "+dc` |
| 188 | `conquest-invincible-conqueror` | условие | `: id==="conquest-invincible-conqueror" ? "Сопротивление урону · +1 атака · крит 19–20"` |
| 189 | `ancients-elder-champion` | условие | `: id==="ancients-elder-champion" ? "В начале хода +10 хитов"` |
| 217 | `cleansing-touch` | условие | `if (id==="cleansing-touch" && !ally) endSpellEffect(x,spell);` |
| 230 | `vengeance-avenging-angel` | условие | `: id==="vengeance-avenging-angel" ? [{kind:"speed",text:"Полёт 60 фт"},{kind:"area",text:"Аура 30 фт"},{kind:"save",brie` |
| 231 | `ancients-elder-champion` | условие | `: id==="ancients-elder-champion" ? "В начале хода"` |
| 247 | `cleansing-touch` | условие | `{key==="cleansing-touch" && <>` |
| 275 | `ancients-elder-champion` | условие | `: id===NIMBUS ? [{formula:"10",type:"radiant"}] : id==="ancients-elder-champion" ? [{formula:"10",kind:"heal"}] : []}/>` |
| 286 | `cleansing-touch` | условие | `[HANDS,GUARD,ROOTS,SACRED,VOW,SENSE,TURN,DUPLICATE,INSPIRE,REDIRECT,DEFENSE,SOUL,"cleansing-touch"].includes(card.key) \|` |
| 288 | `channel-divinity`, `channel-divinity-paladin` | условие | `(["channel-divinity","channel-divinity-paladin"].includes(cost(card)?.res ?? "") &&` |
| 294 | `cleansing-touch` | условие | `if ([HANDS,SENSE,"cleansing-touch"].includes(card.key) && value?.max)` |

**`sheet/ui/profiles/paladin.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 130 | `conquest` | условие | `if (oath==="conquest" && roll.contextKind==="attack" && roll.followUp &&` |
| 149 | `glory` | условие | `{oath==="glory" && <Inspire {...props}/>}` |

**`sheet/ui/profiles/powers.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 44 | `eldritch-master` | условие | `subtitle={card.economy==="bonus"?"Бонусное действие":card.key==="eldritch-master"?"Обращение к покровителю":ECONOMY_RU[c` |

**`sheet/ui/profiles/ranger.attack.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 29 | `gloom-stalker-dread-ambusher` | константа | `const first="gloom-stalker-dread-ambusher";` |
| 32 | `hunter` | условие | `const inHeader=(c:Character)=>rangerSub(c)==="hunter"&&!!marks(c)&&!c.profiles?.ranger?.wounded;` |
| 60 | `favored-enemy-1-type` | использование | `const art=marked?"spell:"+markId:"feature:"+(foe?preferred:r?.prey?prey:r?.planar?planar:r?.first?first:hunter?colossus:` |
| 130 | `beast-master` | условие | `{rangerSub(c)==="beast-master"&&<CompanionRow c={c} sheet={sheet} id={BEAST}/>}` |
| 138 | `sun-soul-radiant-sun-bolt` | условие | `const weapon=a.uid!=="sun-soul-radiant-sun-bolt";` |
| 274 | `beast-master` | условие | `if(rangerSub(x)==="beast-master") endCommander(x,derive(x),BEAST);` |

**`sheet/ui/profiles/ranger.profile.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 20 | `monster-slayer-hunters-sense` | константа | `const sense="monster-slayer-hunters-sense";` |
| 21 | `monster-slayer-magic-users-nemesis` | константа | `const nemesis="monster-slayer-magic-users-nemesis";` |

**`sheet/ui/profiles/ranger.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 16 | `deft-explorer` | условие | `const canDouble=survival.prof==="prof"&&!rangerHas(sheet,"deft-explorer");` |
| 17 | `favored-foe` | использование | `const favored=!rangerHas(sheet,"favored-foe");` |

**`sheet/ui/profiles/rogue.attack.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 208 | `inquisitive-eye-for-weakness` | условие | `if (has(sheet,INSIGHT) && name && insightTarget(c)===name && has(sheet,"inquisitive-eye-for-weakness")) {` |
| 217 | `phantom` | условие | `if (!t.outsideTurn && x.classes.some(e=>e.subclassId==="phantom" && e.level>=3)) markOnce(t,"wails-ready");` |
| 218 | `soulknife` | условие | `if ([BLADE,SECOND].includes(pending.uid) && x.classes.some(e=>e.subclassId==="soulknife" && e.level>=17))` |

**`sheet/ui/profiles/rogue.profile.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 25 | `thieves-tools` | константа | `const tools="thieves-tools";` |
| 54 | `mage-hand` | использование | `const enabled=!!getSpellEffect(c,"mage-hand");` |
| 100 | `mage-hand` | использование | `if (vanished) { endSpellEffect(x,"mage-hand");ok=true;return; }` |
| 110 | `mage-hand` | условие | `else if (id!==MAGIC_HAND \|\| getSpellEffect(x,"mage-hand")) {` |
| 129 | `phantom-deaths-friend` | условие | `note:(has(sheet,"phantom-deaths-friend")?"Обе цели":"Вторая цель")+" · "+dist+" фт"+` |
| 235 | `reliable-talent` | условие | `const reliable=kind==="check" && trained && face && face<10 && has(sheet,"reliable-talent");` |
| 284 | `mage-hand` | условие | `if (card.key===MAGIC_HAND && !getSpellEffect(c,"mage-hand")) return "Сначала наложите «Волшебную руку».";` |

**`sheet/ui/profiles/ShapePicker.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 19 | `moon-combat-wild-shape` | константа | `export const combatShape = "moon-combat-wild-shape";` |
| 20 | `moon-elemental-wild-shape` | константа | `export const elemental = "moon-elemental-wild-shape";` |

**`sheet/ui/profiles/sorcerer.profile.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 92 | `pact-magic` | использование | `<ResourceMarker id={i ? pactOnly ? "pact-magic" : "spell-slot" : sorcery}/></small>` |
| 151 | `magical-guidance` | использование | `return roll && knowsFeature(sheet,"magical-guidance") ? <PowerReroll c={c} sheet={sheet} roll={roll}/> : null;` |
| 220 | `shadow-magic-strength-of-the-grave`, `magical-guidance` | условие | `handles: card => [balance, blast, create, absorb, tempest, favored, "shadow-magic-strength-of-the-grave"].includes(card.` |
| 224 | `magical-guidance`, `shadow-magic-strength-of-the-grave` | условие | `if (entry.key.startsWith("metamagic-") \|\| entry.key === "magical-guidance" \|\| [create, absorb, tempest, favored, "shadow` |

**`sheet/ui/profiles/warlock.profile.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 14 | `eldritch-master` | условие | `handles: card => [CURSE,DEFY,ENTROPIC,LIMITED,PRESENCE,TENTACLE,BLADE,"eldritch-master"].includes(card.key) \|\|` |
| 40 | `eldritch-master` | условие | `if (card.key === "eldritch-master" && !c.pactUsed) return "Все ячейки договора доступны";` |
| 58 | `eldritch-master` | условие | `if (entry.key === "eldritch-master") return {when:"action",sourceOnly:false,` |

**`sheet/ui/profiles/warlock.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 124 | `feature:dark-ones-blessing` | рисунок | `<MechanicRow kind="ability" art="feature:dark-ones-blessing" effects={!given?[{kind:"temp",formula:String(amount)}]:unde` |
| 150 | `fiend` | условие | `if (trained(c,"fiend",1) && canConfirmDefeat(roll)) return <FiendBlessing key={roll.id} c={c} sheet={sheet}/>;` |
| 212 | `eldritch-master` | условие | `const stock = sheet.resources.find(r=>r.id===(key==="eldritch-master" ? MASTERY : key));` |
| 223 | `eldritch-master` | условие | `key === "eldritch-master" && !!c.pactUsed);` |
| 233 | `eldritch-master` | условие | `const label = key === "eldritch-master" ? "Завершить обращение · 1 мин" :` |
| 289 | `eldritch-master` | условие | `{key==="eldritch-master" && <>` |
| 300 | `eldritch-master`, `dark-ones-blessing` | использование | `const keys = [BLADE,CHAIN,TALISMAN,SMITE,TOME,SECRETS,WRATH,WRATH+"#2",REPEL,LIMITED,ENTROPIC,PRESENCE,CURSE,TENTACLE,DE` |

**`sheet/ui/profiles/wizard.profile.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 86 | `darkvision` | условие | `if (key === "speed" \|\| key === "darkvision") return {kind:key === "speed" ? "speed" : "range",text};` |
| 126 | `necromancy` | условие | `const amount = last.slot * (spell.school === "necromancy" ? 3 : 2);` |

**`sheet/ui/reactions.ts`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 3 | `artificer-flash-of-genius` | константа | `export const flashKey="artificer-flash-of-genius";` |
| 16 | `shield` | таблица | `spells:prioritize("shield"),` |

**`sheet/ui/Resources.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 34 | `divine-sense` | условие | `if (!r.max && r.id === "divine-sense") return r.note;` |
| 35 | `arcane-recovery` | условие | `if (r.id === "arcane-recovery") return "Раз в день · в конце короткого отдыха";` |
| 37 | `ki` | условие | `if (r.id === "ki") return "Короткий или продолжительный отдых · 30 минут медитации";` |
| 166 | `channel-divinity`, `channel-divinity-paladin` | условие | `{!connected && (r.id === "channel-divinity" \|\| r.id === "channel-divinity-paladin") &&` |
| 196 | `channel-divinity`, `channel-divinity-paladin` | таблица | `"channel-divinity": "Канал", "channel-divinity-paladin": "Канал",` |
| 197 | `psi-warrior-psionic-dice`, `soulknife-psionic-dice` | таблица | `"psi-warrior-psionic-dice": "Пси-воин", "soulknife-psionic-dice": "Клинок душ",` |
| 198 | `superiority-dice`, `arcane-archer-arcane-shot` | таблица | `"superiority-dice": "Превосходство", "arcane-archer-arcane-shot": "Выстрел",` |
| 221 | `arcane-recovery` | условие | `const rows = sheet.resources.filter(r => r.id !== "arcane-recovery");` |
| 351 | `valor` | условие | `if (origin==="valor") x.resourceEffects.ally.valor = true;` |
| 368 | `valor` | условие | `<label><CheckboxField checked={origin==="valor"} onChange={e=>setOrigin(e.target.checked?"valor":"")}/>` |

**`sheet/ui/Rest.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 86 | `forge-blessing-of-the-forge` | условие | `const forge = long && sheet.features.some(f => f.feature.id === "forge-blessing-of-the-forge");` |
| 93 | `ki` | условие | `const monk = sheet.resources.some(r => r.id === "ki");` |
| 123 | `stars-cosmic-omen` | условие | `if (long && sheet.features.some(f => f.feature.id === "stars-cosmic-omen")) divineState(next).omen = rollDie(6);` |

**`sheet/ui/RestChoices.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 122 | `ki` | условие | `const when = r.id === ARCANE ? "Со сменой игрового дня" : r.id === "ki" ? "Медитация от 30 минут" :` |

**`sheet/ui/RogueStatus.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 12 | `sneak-attack` | условие | `const card=actCards(c,sheet,actsFor(c)).find(k=>k.key==="sneak-attack");` |

**`sheet/ui/roll.ts`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 58 | `bless` | условие | `const blessed = hero?.vitals?.effects?.some(e => e.id === "bless" && e.target === "self");` |

**`sheet/ui/SpecificActions.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 25 | `soulknife-psionic-power#2` | условие | `return !tableActs() && card.cost && "res" in card.cost && (!card.cost.left \|\| card.id === "soulknife-psionic-power#2")` |
| 137 | `feature:battle-smith-improved-defender` | рисунок | `damageType:"force",art:"feature:battle-smith-improved-defender",` |

**`sheet/ui/StartingGear.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 77 | `shield` | условие | `const shield = trainedItems.find(i => i.baseId === "shield");` |
| 78 | `shield` | условие | `if (shield && !x.inventory.some(i => i.equipped && i.baseId === "shield")) shield.equipped = true;` |

**`sheet/ui/tabs/ArcaneChoices.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 46 | `evocation` | условие | `const fire = wizard && !!s.dmg?.length && s.school === "evocation";` |
| 59 | `shadow-magic-eyes-of-the-dark`, `aberrant-mind-psionic-sorcery` | рисунок | `<MechanicRow kind="ability" art={"feature:" + (special === "eyes" ? "shadow-magic-eyes-of-the-dark" : "aberrant-mind-psi` |
| 66 | `feature:elemental-affinity` | рисунок | `{type && <MechanicRow kind="ability" art="feature:elemental-affinity" title="Родство со стихией"` |
| 78 | `empowered-evocation` | условие | `{fire && knows("empowered-evocation") && <label className={styles.line}>` |
| 82 | `overchannel` | условие | `{wizard && !!s.dmg?.length && !!d.slot && d.slot <= 5 && knows("overchannel") &&` |
| 86 | `evocation`, `sculpt-spells` | условие | `{s.school === "evocation" && !!s.save && knows("sculpt-spells") && <Disclosure indicator="chevron" className={styles.exp` |
| 94 | `minor-illusion`, `illusion-improved-minor-illusion` | условие | `{s.id === "minor-illusion" && knows("illusion-improved-minor-illusion") && <p>Улучшенная малая иллюзия · звук и образ од` |

**`sheet/ui/tabs/attackDamage.ts`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 28 | `sneak-attack` | условие | `const type = damageId(k.dice.type) ?? (k.key === "sneak-attack" ? a.damageType ?? undefined : undefined);` |
| 33 | `open-hand-technique` | условие | `notes.push(k.key === "open-hand-technique" ? k.summary : k.name);` |

**`sheet/ui/tabs/BattleHud.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 41 | `ki`, `bardic-inspiration`, `action-surge` | таблица | `"ki": "Ци", "bardic-inspiration": "Вдохновение", "action-surge": "Всплеск",` |
| 42 | `second-wind`, `arcane-recovery`, `lay-on-hands` | таблица | `"second-wind": "Второе дыхание", "arcane-recovery": "Восстановление", "lay-on-hands": "Наложение рук",` |
| 43 | `channel-divinity`, `channel-divinity-paladin`, `sorcery-points` | таблица | `"channel-divinity": "Канал", "channel-divinity-paladin": "Канал паладина", "sorcery-points": "Чародейство",` |
| 44 | `wild-shape`, `breath-weapon`, `divine-sense` | таблица | `"wild-shape": "Дикий облик", "breath-weapon": "Оружие дыхания", "divine-sense": "Чувство",` |
| 51 | `ki` | условие | `const resource = finite.find(r => r.id === "ki") ?? finite[0];` |

**`sheet/ui/tabs/BattleSpells.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 95 | `eldritch-blast` | условие | `firstClass === "warlock" && spell.id === "eldritch-blast" ? 0 : spell.attack \|\| spell.dmg?.length ? 1 : 2;` |

**`sheet/ui/tabs/CombatTab.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 126 | `rage` | условие | `const rage = cards.find((k) => k.key === "rage");` |
| 257 | `rage` | условие | `{sheet.resources.some((r) => r.id === "rage") && (` |
| 277 | `feature:unarmed-strike` | условие | `return <AttackRow key={a.uid} a={a} art={item ? itemArt(item) : a.uid === "unarmed" ? "feature:unarmed-strike" : ""} off` |
| 281 | `trait:breath-weapon` | условие | `{sheet.breath && !cards.some((k) => k.key === "trait:breath-weapon") && (` |
| 283 | `breath-weapon` | использование | `if ((c.used["breath-weapon"] ?? 0) >= 1) return; // once per short or long rest` |
| 286 | `breath-weapon` | использование | `upd((x) => (x.used["breath-weapon"] = 1));` |
| 292 | `breath-weapon` | использование | `{(c.used["breath-weapon"] ?? 0) >= 1 && " · использовано, вернётся после отдыха"}` |
| 332 | `exhaustion` | условие | `{catalog.ref.conditions.filter((x) => x.id !== "exhaustion").map((cd) => {` |
| 411 | `divine-smite` | условие | `const smiting = chosen.some((k) => k.key === "divine-smite");` |
| 422 | `divine-smite` | условие | `if (k.key !== "divine-smite" \|\| !slot \|\| !k.dice) return k;` |
| 464 | `divine-smite` | условие | `if (chosen.some((k) => k.key === "divine-smite")) setSmite(hit);` |

**`sheet/ui/tabs/DivineSpells.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 20 | `feature:stars-star-map` | рисунок | `{opts.card && <MechanicRow kind="choice" title="Звёздная карта" label="Карта" art="feature:stars-star-map" selected={dra` |
| 29 | `spell:call-lightning` | рисунок | `selected={!!draft.storm} art="spell:call-lightning" onTap={() => patch({ storm: !draft.storm })} />}` |
| 30 | `feature:supreme-healing` | рисунок | `{supreme && <MechanicRow kind="feature" title="Высшее исцеление" art="feature:supreme-healing" detail={supreme.text} eff` |
| 31 | `feature:blessed-healer` | рисунок | `{!!opts.selfHealing && <MechanicRow kind="feature" title="Благословенный целитель" art="feature:blessed-healer"` |

**`sheet/ui/tabs/FeaturesTab.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 70 | `scout-survivalist` | условие | `if (owner.id === "scout-survivalist") return 0;` |
| 87 | `trait:breath-weapon` | условие | `const breath = rows.find(r=>r.key==="trait:breath-weapon");` |
| 166 | `artificer-infuse-item` | условие | `const infusions = feature?.id === "artificer-infuse-item";` |
| 172 | `ki` | условие | `{feature.id === "ki" && <div className="aa-options">{rows.filter(r => r.cards.some(k => k.cost && "res" in k.cost && k.c` |
| 223 | `favored-foe`, `deft-explorer` | таблица | `"favored-foe":"Избранный враг", "deft-explorer":"Исследователь природы",` |
| 224 | `ranger-primal-awareness`, `natures-veil` | таблица | `"ranger-primal-awareness":"Первозданная осведомлённость", "natures-veil":"Маскировка на виду",` |
| 225 | `blessed-strikes` | таблица | `"blessed-strikes":"Божественный удар или Могущественное колдовство",` |
| 270 | `scout-survivalist` | условие | `if (owner.id === "scout-survivalist") return <p className="tip">Компетентность в Природе и Выживании учтена автоматическ` |
| 285 | `purple-dragon-knight-royal-envoy` | условие | `const persuasionRequired = owner.id === "purple-dragon-knight-royal-envoy" &&` |
| 388 | `trait:breath-weapon` | условие | `actCards(draft,derive(draft),actsFor(draft)).find(k=>k.key==="trait:breath-weapon");` |

**`sheet/ui/tabs/FeaturesTabRows.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 112 | `deflect-missiles` | условие | `.reduce((sum,r) => sum + (r.key === "deflect-missiles" ? 1 : r.cards.length \|\| 1), 0);` |

**`sheet/ui/tabs/ItemEditor.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 60 | `sun-blade` | условие | `const initialType = magic?.id === "sun-blade" ? "radiant" : weapon?.type;` |
| 213 | `longsword`, `leather-armor` | использование | `onChange={kind => choose(({gear:"", weapon:"longsword", armor:"leather-armor"})[kind])}/>` |

**`sheet/ui/tabs/ItemInfo.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 83 | `elven-chain` | условие | `const trained = item.magicId === "elven-chain" \|\| (armor.cat === "shield" ? sheet.profs.has("shields") :` |
| 85 | `mithral-armor` | условие | `const mithral = item.magicId === "mithral-armor";` |
| 195 | `hammer-of-thunderbolts` | условие | `{magic.id === "hammer-of-thunderbolts" && <p>Бонус +1 к атаке и урону действует отдельно. Настройка для особых свойств.<` |
| 228 | `potion-of-healing` | условие | `{magic && <Disclosure open={!effect && !weapon && !armor && magic.id !== wandId && !magic.id.startsWith("potion-of-heali` |
| 229 | `potion-of-healing` | условие | `<DisclosureSummary>{effect \|\| magic.id === wandId \|\| magic.id.startsWith("potion-of-healing") ? "Полное правило" : "Вруч` |

**`sheet/ui/tabs/ItemUse.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 34 | `flame-tongue` | условие | `const flame = id === "flame-tongue";` |
| 96 | `spell:magic-missile` | рисунок | `<MechanicRow kind="spell" title="Волшебная стрела" art="spell:magic-missile" price={action}` |

**`sheet/ui/tabs/ItemVisual.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 31 | `hammer-of-thunderbolts` | условие | `return item.magicId === "hammer-of-thunderbolts" ? 1 :` |
| 105 | `sun-blade` | условие | `const type = id === "sun-blade" && !s?.damageType ? "radiant" : weapon.type;` |
| 108 | `frost-brand` | условие | `if (id === "frost-brand" && item.equipped && item.attuned) extra.push({ dice: "1d6", type: "cold" });` |
| 118 | `cloak-of-protection`, `ring-of-protection` | условие | `if (id === "cloak-of-protection" \|\| id === "ring-of-protection") return { detail: ["+1 к КД и спасброскам"] };` |

**`sheet/ui/tabs/MagicTab.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 46 | `arcane-recovery` | условие | `const recovery = sheet.resources.find(r => r.id === "arcane-recovery");` |
| 69 | `resource:arcane-recovery`, `resource:pact-magic`, `resource:spell-slot` | использование | `{hasSlots && <div className="game-group"><MechanicRow kind="resource" art={recovery ? "resource:arcane-recovery" : sheet` |

**`sheet/ui/tabs/MainTab.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 96 | `danger-sense` | условие | `const dangerSense = sheet.features.some(({feature}) => feature.id === "danger-sense");` |
| 97 | `blinded` | условие | `const dangerBlock = dangerSense && (blockedTurn(c) \|\| (c.conditions.includes("blinded") ? "Ослепление" :` |
| 98 | `deafened` | условие | `c.conditions.includes("deafened") ? "Глухота" : null));` |
| 199 | `feature:danger-sense` | рисунок | `<Art art="feature:danger-sense" size={24} />` |

**`sheet/ui/tabs/PersonalCombat.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 48 | `resource:inspiration` | рисунок | `<MechanicRow kind="choice" art="resource:inspiration" title="Вдохновение игрока" selected={c.inspiration}` |
| 88 | `battle-smith` | условие | `const smith = first==="artificer" && c.classes[0].subclassId==="battle-smith";` |
| 128 | `bardic-inspiration` | условие | `{first === "bard" && <ResourceBar {...hero} id="bardic-inspiration" />}` |

**`sheet/ui/tabs/SpellAfter.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 129 | `metamagic-empowered-spell` | использование | `{empowered && <SpellPower c={c} sheet={sheet} id="metamagic-empowered-spell" name="Усиленное заклинание"` |

**`sheet/ui/tabs/SpellCard.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 146 | `produce-flame` | условие | `: d.spellId === "produce-flame" && d.repeat ? d.throwFlame ? "Атака" : "Развеяно" : d.repeat ? "Повтор" : "Наложено";` |
| 179 | `scorching-ray`, `eldritch-blast` | условие | `{casting ? p.ritual ? "Завершить ритуал" : "Завершить наложение" : p.stage === "ready" ? <><EconomyMark kind="reaction" ` |
| 192 | `produce-flame` | условие | `const [flame] = useState(() => repeat && initial.spell.id === "produce-flame" ? getSpellEffect(c, initial.spell.id) : un` |
| 212 | `hex` | условие | `const d: SpellDraft = applied ?? { hexAbility: sp.id === "hex" ? "str" : undefined, target: sp.range === "На себя" ? "se` |
| 228 | `produce-flame` | условие | `const castLabel = repeat && sp.id === "produce-flame" ? d.throwFlame ? "Метнуть пламя · к20" : "Развеять пламя" :` |
| 250 | `fly`, `bless`, `bane` | условие | `const targetCount = d.meta === "twinned" ? 2 : sp.id === "fly" ? level - 2 : ["bless", "bane"].includes(sp.id) ? level +` |
| 251 | `hex`, `hunters-mark` | условие | `const explicitTargets = targetCount > 1 \|\| !!r.attack && c.classes.some(k => k.classId === "warlock") \|\| sp.id === "hex"` |
| 300 | `chromatic-orb` | условие | `{sp.id === "chromatic-orb" && <label>Тип урона` |
| 306 | `steel-wind-strike` | условие | `{sp.id === "steel-wind-strike" && <label>Видимых целей` |
| 311 | `toll-the-dead` | условие | `{sp.id === "toll-the-dead" && <label className={styles.line}>` |
| 319 | `produce-flame` | условие | `{sp.id === "produce-flame" && <div role="group" aria-label="Что сделать с пламенем" className={styles.choices}>` |
| 327 | `produce-flame`, `hex`, `hunters-mark` | условие | `{explicitTargets && (sp.id !== "produce-flame" \|\| d.throwFlame) && <Disclosure indicator="chevron" className={styles.exp` |
| 334 | `hex` | условие | `{sp.id === "hex" && <div>` |
| 342 | `counterspell` | условие | `{sp.id === "counterspell" && <label className={styles.line}>Уровень чужого заклинания` |
| 347 | `plant-growth` | условие | `{sp.id === "plant-growth" && <div className={styles.choices}>` |
| 355 | `alchemist-chemical-mastery` | условие | `{needsMaterials(s, d.artificerFocus \|\| feature?.sourceKey === "alchemist-chemical-mastery" ? "" : l.classId) && <label c` |
| 357 | `revivify` | условие | `<span>{l.classId === "artificer" && "Фокусировка изобретателя. "}{sp.id === "revivify" ? "Алмазы на 300 зм · расходуются` |
| 379 | `hex`, `hunters-mark` | использование | `export function MoveMark({ c, id }: { c: Character; id: "hex" \| "hunters-mark" }) {` |
| 383 | `hex` | условие | `const attribute = id === "hex" && getSpellEffect(c, id)?.hexAbility;` |

**`sheet/ui/tabs/SpellGeometry.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 19 | `wall-of-fire` | условие | `{s.id === "wall-of-fire" && <div className={styles.choices}>` |
| 25 | `fly` | условие | `{touch && s.id === "fly" && <Facts items={{kind:"target",text:"Согласная цель"}} />}` |
| 26 | `light` | условие | `{touch && s.id === "light" && <Facts items={{kind:"target",text:"Один предмет"}} />}` |

**`sheet/ui/tabs/spellMechanics.ts`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 12 | `ice-knife` | таблица | `"ice-knife": ["При попадании", "Взрыв при попадании или промахе"],` |
| 13 | `hunger-of-hadar` | таблица | `"hunger-of-hadar": ["В начале хода", "В конце хода при провале спасброска"],` |
| 14 | `storm-sphere` | таблица | `"storm-sphere": ["При создании и в конце хода", "Атака молнией за бонусное действие"],` |
| 15 | `wrath-of-nature` | таблица | `"wrath-of-nature": ["Деревья", "Камни"],` |
| 16 | `spirit-shroud` | таблица | `"spirit-shroud": ["Один тип на выбор", "Или", "Или"],` |
| 23 | `enhance-ability` | условие | `(e.kind === "damage" && castOutcome(r) === "effect") \|\| r.spell.id === "enhance-ability";` |
| 24 | `magic-missile` | условие | `const note = event ?? e.note ?? (r.spell.id === "magic-missile" ? "Автопопадание" :` |
| 43 | `fly` | условие | `if (s.id === "fly") {` |
| 46 | `mage-armor`, `shield` | условие | `} else if (s.id === "mage-armor" \|\| s.id === "shield") {` |
| 47 | `shield` | условие | `detail.push({kind:"armor",text:s.id === "shield" ? "+5 КД" : "КД 13 + ЛОВ"});` |
| 48 | `shield` | условие | `if (mode === "card") detail.push({kind:"target",text:s.id === "shield" ? "До начала вашего хода" : "Цель без доспеха"});` |
| 49 | `web` | условие | `} else if (s.id === "web" && mode === "card") {` |

**`sheet/ui/tabs/SpellPower.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 62 | `metamagic-seeking-spell`, `magical-guidance` | использование | `<SpellPower c={c} sheet={sheet} id={seeking ? "metamagic-seeking-spell" : "magical-guidance"} name={name}` |

**`sheet/ui/tabs/spellRoll.ts`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 48 | `magic-missile` | условие | `if (r.spell.id === "magic-missile") {` |
| 58 | `sleep` | условие | `if (r.spell.id === "sleep") return "Запас хитов " + total + ". Начните с наименьших текущих хитов.";` |
| 66 | `produce-flame` | условие | `const transmuted = (d.meta === "transmuted" \|\| d.repeat && spell.id === "produce-flame") && d.element && elements.includ` |
| 68 | `empowered-evocation`, `elemental-affinity` | условие | `!(d.omitInt && f.feature.id === "empowered-evocation") && !(transmuted && f.feature.id === "elemental-affinity")) } : sh` |
| 70 | `produce-flame` | условие | `if (spell.id === "produce-flame" && d.throwFlame) {` |
| 74 | `toll-the-dead` | условие | `if (spell.id === "toll-the-dead" && d.wounded && r.effects[0]) {` |
| 79 | `steel-wind-strike` | условие | `if (spell.id === "steel-wind-strike" && d.attackCount && r.effects[0]) r.effects[0].count = d.attackCount;` |
| 80 | `chromatic-orb` | условие | `if (transmuted \|\| spell.id === "chromatic-orb" && d.element) {` |
| 81 | `chromatic-orb` | условие | `const changed = r.effects.find(e => e.kind === "damage" && (elements.includes(e.type ?? "") \|\| spell.id === "chromatic-o` |
| 91 | `call-lightning` | условие | `if (d.storm && r.spell.id === "call-lightning" && r.effects[0]) {` |
| 118 | `potent-cantrip` | условие | `const half = r.save?.success === "half" \|\| (!!r.save && !sp.level && sheet.features.some(f => f.feature.id === "potent-c` |
| 121 | `ice-knife` | условие | `const isKnife = sp.id === "ice-knife";` |
| 137 | `hex` | условие | `const hasHex = extra.includes("hex");` |
| 149 | `eldritch-invocation-repelling-blast` | условие | `...common, subtitle: [info(p), extra.includes("eldritch-invocation-repelling-blast") && "Оттолкнуть до 10 фт"].filter(Bo` |
| 150 | `chaos-bolt` | условие | `note: sp.id === "chaos-bolt" ? manualSpellStep(r) : undefined,` |
| 151 | `steel-wind-strike` | условие | `next: next ? { label: isKnife ? "Взрыв · ЛОВ" : sp.id === "steel-wind-strike" \|\| d.meta === "twinned" ? "Следующая цель"` |
| 171 | `elemental-affinity` | условие | `? spellForDraft(sp, c, {...sheet, features: sheet.features.filter(f => f.feature.id !== "elemental-affinity")},` |
| 189 | `hex` | использование | `const hex = getSpellEffect(live, "hex");` |
| 197 | `hex`, `spell:hex` | рисунок | `id:"hex", label:"Отмеченная цель · Сглаз", art:"spell:hex",` |
| 200 | `hex` | таблица | `onInfo:read && (() => read({id:"hex",slot:hex?.slot})),` |
| 208 | `acid-arrow` | условие | `if (sp.id === "acid-arrow" && first) rollDamage(sp.name, first.expr, { ...common, damageType: "acid",` |
| 229 | `counterspell` | условие | `} else if (sp.id === "counterspell" && d.triggerLevel != null && d.triggerLevel > d.slot && r.ability) {` |

**`sheet/ui/tabs/SpellRows.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 33 | `hellish-rebuke` | таблица | `"hellish-rebuke":["Получен урон"],` |
| 34 | `shield:` | таблица | `shield:["Попадание по вам", "или «Волшебная стрела»"],` |
| 35 | `counterspell:` | таблица | `counterspell:["Видите, как накладывают заклинание"],` |
| 36 | `feather-fall` | таблица | `"feather-fall":["Падаете вы или другое существо"],` |
| 37 | `absorb-elements` | таблица | `"absorb-elements":["Получен урон кислотой, холодом, огнём, электричеством или звуком"],` |
| 38 | `soul-cage` | таблица | `"soul-cage":["На ваших глазах умирает гуманоид"],` |
| 51 | `shield` | условие | `const facts = cue && s.id === "shield" ? detail.filter(f=>typeof f !== "object" \|\| f.kind !== "range") : detail;` |
| 90 | `fireball` | условие | `const save = spells.find(s => s.id === "fireball") ?? spells.find(s => s.save);` |
| 91 | `fire-bolt` | условие | `const atk = spells.find(s => s.id === "fire-bolt") ?? spells.find(s => s.attack);` |

**`sheet/ui/tabs/SpellView.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 108 | `potent-cantrip` | условие | `const half = save?.success === "half" \|\| (s.level === 0 && !!e && sheet.features.some(f => f.feature.id === "potent-cant` |
| 110 | `produce-flame` | таблица | `"produce-flame": draft?.throwFlame` |
| 114 | `fog-cloud` | таблица | `"fog-cloud": "Сфера непроглядна. Ветер умеренной или большей силы рассеивает туман.",` |
| 116 | `acid-splash` | таблица | `"acid-splash": "Одно или два существа. Между двумя целями до 5 фт.",` |
| 117 | `magic-missile` | таблица | `"magic-missile": "Распределите стрелы по видимым целям. «Щит» блокирует их.",` |
| 118 | `fire-bolt` | таблица | `"fire-bolt": "Дальнобойная атака по существу или предмету. Поджигает горючий предмет, который никто не носит и не держит` |
| 119 | `ice-knife` | таблица | `"ice-knife": "Даже при промахе осколок взрывается. Цель и все в 5 фт от неё проходят спасбросок ЛОВ. При провале они пол` |
| 120 | `spiritual-weapon` | таблица | `"spiritual-weapon": repeat ? "Переместите оружие до 20 фт и атакуйте в пределах 5 фт. Без новой ячейки." : "Атака уже вх` |
| 121 | `sleep:` | таблица | `sleep: "Начните с наименьших текущих хитов подходящих целей.",` |
| 122 | `alarm:` | таблица | `alarm: "Отметьте область, дверь или окно.",` |
| 124 | `hunters-mark` | таблица | `"hunters-mark": "Урон возникает при попадании оружием по отмеченной цели.",` |
| 127 | `produce-flame` | условие | `const dismiss = repeat && s.id === "produce-flame" && !draft?.throwFlame;` |
| 130 | `evocation`, `sculpt-spells` | условие | `const sculpt = s.school === "evocation" && save && sheet.features.some(f => f.feature.id === "sculpt-spells");` |
| 138 | `fly` | условие | `{(special \|\| save \|\| castOutcome(r) === "effect" && s.id !== "fly" && !eco.when) && <p className={styles.condition}>` |

**`sheet/ui/tabs/TurnBar.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 89 | `cutting-words` | использование | `const bard = document.querySelector<HTMLElement>("[data-act^='cutting-words']");` |
| 97 | `feature:samurai-strength-before-death` | рисунок | `{extraTurn(c) && <MechanicRow kind="effect" art="feature:samurai-strength-before-death" title="Стойкость перед смертью" ` |
| 124 | `feature:rage` | рисунок | `{checkRage && <MechanicCard kind="effect" mode="choose" open title="Сохранить ярость?" art="feature:rage" onClose={() =>` |
| 210 | `prone` | условие | `<SelectField value={push ? "push" : "prone"} onChange={e => setPush(e.target.value === "push")}>` |
| 211 | `prone` | использование | `<option value="prone">Сбить с ног</option><option value="push">Оттолкнуть на 5 фт</option>` |

**`sheet/ui/tabs/useWeaponAttack.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 43 | `feature:unarmed-strike` | использование | `return it ? itemArt(it) : "feature:unarmed-strike";` |
| 47 | `divine-smite` | условие | `if (k.key !== "divine-smite" \|\| !k.dice) return k;` |
| 94 | `hunters-mark` | использование | `const mark = getSpellEffect(c, "hunters-mark")?.targetName;` |
| 95 | `hex` | использование | `const hex = getSpellEffect(c, "hex")?.targetName;` |
| 99 | `spell:hunters-mark` | рисунок | `return { ...part, id:"mark:" + (mark ?? ""), art:"spell:hunters-mark", when: mark ? "Метка охотника · " + mark : part.wh` |
| 103 | `hex` | условие | `if (c.concentration === "hex") extras.push({` |
| 105 | `spell:hex` | рисунок | `art:"spell:hex", id:"hex:" + (hex ?? ""),` |
| 181 | `feature:flurry-of-blows` | условие | `const art = payment.from === "pool" && payment.label === "Шквал ударов" ? "feature:flurry-of-blows" : weaponArt(actor, a` |
| 199 | `open-hand-technique` | условие | `const open = k.key === "open-hand-technique";` |
| 204 | `divine-smite` | условие | `const damage = k.dice?.kind === "damage" && k.key !== "divine-smite" ? k.dice : undefined;` |
| 206 | `sneak-attack` | условие | `damageId(damage.type) ?? (k.key === "sneak-attack" ? a.damageType : undefined));` |
| 207 | `stunning-strike` | условие | `const save = !open && k.key !== "stunning-strike" && k.save;` |
| 212 | `stunning-strike`, `divine-smite` | условие | `detail: open \|\| k.key==="stunning-strike" \|\| k.key==="divine-smite" ? undefined : [` |
| 217 | `divine-smite` | условие | `control: k.key === "divine-smite" && slots.length > 0` |
| 267 | `sneak-attack` | условие | `if (pending.mode === "disadvantage" && chosen.some(k => k.key === "sneak-attack"))` |
| 275 | `open-hand-technique` | условие | `chosen.filter(k => k.key === "open-hand-technique").length > 1 \|\|` |
| 280 | `divine-smite` | условие | `const useSmite = chosen.some(k => k.key === "divine-smite");` |
| 297 | `divine-smite` | условие | `if (!pay \|\| card.key === "divine-smite" && !sameSlot(pay,smite) \|\| !spendResourceSlot(draft, currentSheet, pay))` |
| 364 | `champion` | условие | `const champion = actor.classes.find(cl => cl.subclassId === "champion" && cl.level >= 3);` |

**`sheet/ui/tabs/Weapons.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 34 | `mercy`, `drunken-master` | условие | `cl.classId === "monk" && (cl.subclassId === "mercy" \|\| cl.subclassId === "drunken-master" && cl.level >= 17));` |
| 103 | `wand-of-magic-missiles` | условие | `{c.inventory.filter(i => i.equipped && i.magicId === "wand-of-magic-missiles" && !sheet.attacks.some(a => a.uid === i.ui` |

**`sheet/ui/Vitals.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 44 | `shield` | условие | `const shield = getSpellEffect(c, "shield")?.target === "self";` |
| 45 | `mage-armor` | использование | `const armor = getSpellEffect(c, "mage-armor");` |
| 47 | `spell:shield`, `spell:mage-armor` | использование | `const art = shield ? "spell:shield" : mage ? "spell:mage-armor" : undefined;` |
| 168 | `shield`, `mage-armor` | условие | `const affected = !!(getSpellEffect(c, "shield") \|\| getSpellEffect(c, "mage-armor")?.target === "self");` |

**`sheet/ui/VitalsEditor.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 126 | `nature-dampen-elements` | условие | `const nature = sheet.features.some(r => r.feature.id === "nature-dampen-elements");` |
| 304 | `shield`, `absorb-elements` | условие | `const reactions = !dead(c) && groupKnown(listedSpells(c, sheet).filter(l => ["shield", "absorb-elements"].includes(l.spe` |
| 305 | `deflect-missiles`, `slow-fall`, `uncanny-dodge`, `superior-hunters-defense-uncanny-dodge` | условие | `const actReactions = sheet.features.filter(f => ["deflect-missiles", "slow-fall", "uncanny-dodge", "superior-hunters-def` |
| 321 | `uncanny-dodge` | использование | `selected={f.id.endsWith("uncanny-dodge") ? dodge : undefined} onTap={() => f.id.endsWith("uncanny-dodge") ? setDodge(!do` |
| 323 | `shield` | использование | `{getSpellEffect(c, "shield") && <p>КД {sheet.ac.value} уже действует для этого попадания. Если это промах или «Волшебная` |
| 407 | `feature:trait:relentless-endurance`, `relentless-endurance` | рисунок | `art="feature:trait:relentless-endurance" price={{kind:"resource",id:"relentless-endurance",c,sheet}} detail="Оставить 1 ` |
| 409 | `feature:relentless-rage` | рисунок | `{trial.dc && <MechanicRow kind="ability" art="feature:relentless-rage" title="Непреклонная ярость"` |
| 413 | `feature:relentless-rage` | рисунок | `art: "feature:relentless-rage",` |

**`sheet/ui/Wizard.tsx`**

| Строка | Имена | Вид | Код |
| ---: | --- | --- | --- |
| 253 | `scout-survivalist` | условие | `if (o.id !== "scout-survivalist" && CHOICE_KINDS.has(e.k)) n += Math.max(0, (e as { n: number }).n - (c.choices[choiceKe` |
| 434 | `fly` | условие | `for (const t of traits) for (const e of t.effects ?? []) if (e.k === "speed" && e.mode && e.mode !== "walk") chips.push(` |

---

## Приложение C. Имена, спрятанные за константами

Константы с именами объявлены в правилах, а сравниваются в интерфейсе. Таких 159. Проверка кода, ищущая только строковые литералы, их пропустит.

| Объявлено | Константа | Имя | Использование в `sheet/ui` |
| --- | --- | --- | --- |
| `rules/attempt.ts:15` | `sunBolt` | `sun-soul-radiant-sun-bolt` | abilityModel.ts:15; CombatActions.tsx:61; profiles/monk.profile.tsx:131,133,140,148; tabs/useWeaponAttack.tsx:37,120 |
| `rules/combat.ts:58` | `revival` | `wildfire-blazing-revival` | VitalsEditor.tsx:400,401 |
| `rules/companion.ts:104` | `jolt` | `arcane-jolt` | profiles/Companion.tsx:23,30,34,36,143,144 |
| `rules/companion.ts:41` | `STEEL` | `battle-smith-steel-defender` | profiles/artificer.attack.tsx:37,86,90; profiles/artificer.profile.tsx:292,359,362; profiles/Companion.tsx:48,55,64,72,75,76,89,115,179,183,188,196 |
| `rules/companion.ts:42` | `BEAST` | `beast-master-rangers-companion` | profiles/ranger.attack.tsx:130,274,279; profiles/ranger.profile.tsx:82,154,156 |
| `rules/companion.ts:43` | `SERVANT` | `infusion-homunculus-servant` | profiles/artificer.attack.tsx:27,83,87,90; profiles/Companion.tsx:110,176,200 |
| `rules/divineSpells.ts:10` | `MAP_BOLT` | `stars-star-map-guiding-bolt` | tabs/DivineSpells.tsx:21,22,23; tabs/SpellCard.tsx:294 |
| `rules/divineSpells.ts:11` | `TEMPEST` | `tempest-channel-divinity-destructive-wrath` | tabs/DivineSpells.tsx:24 |
| `rules/divineSpells.ts:12` | `channel` | `channel-divinity` | profiles/cleric.tsx:35,43,45,84,89,92; profiles/divineAction.tsx:23,57; tabs/DivineSpells.tsx:25,26,27 |
| `rules/itemGear.ts:195` | `wandId` | `wand-of-magic-missiles` | tabs/ItemInfo.tsx:228,229; tabs/ItemUse.tsx:35; tabs/ItemVisual.tsx:102 |
| `rules/monkActs.ts:11` | `TOUCH` | `long-death-touch-of-death` | profiles/monk.profile.tsx:131,134,146 |
| `rules/monkActs.ts:12` | `KENSEI` | `kensei-path-of-the-kensei` | MonkActions.tsx:159,163,165 |
| `rules/monkActs.ts:13` | `SHADOW` | `shadow-shadow-arts` | profiles/monk.profile.tsx:89,131,135,139 |
| `rules/monkActs.ts:14` | `CINDERS` | `discipline-sweeping-cinder-strike` | profiles/monk.profile.tsx:24 |
| `rules/monkActs.ts:6` | `FLURRY` | `flurry-of-blows` | CombatActions.tsx:112,144 |
| `rules/monkActs.ts:7` | `HEALING` | `mercy-hand-of-healing` | CombatActions.tsx:70; MonkActions.tsx:33,38 |
| `rules/monkActs.ts:8` | `FRENZY` | `drunken-master-intoxicated-frenzy` | CombatActions.tsx:70; MonkActions.tsx:34 |
| `rules/monkActs.ts:9` | `ASTRAL` | `astral-self-arms-of-the-astral-self` | MonkActions.tsx:140; profiles/monk.profile.tsx:131,147 |
| `rules/profiles/arcaneSpells.ts:17` | `wild` | `wild-magic-wild-magic-surge` | profiles/sorcerer.profile.tsx:176,177,179,184,193,197,201,238 |
| `rules/profiles/arcaneSpells.ts:18` | `tempest` | `storm-sorcery-tempestuous-magic` | profiles/sorcerer.profile.tsx:220,224; tabs/ArcaneChoices.tsx:48,75 |
| `rules/profiles/arcaneSpells.ts:19` | `harvest` | `necromancy-grim-harvest` | profiles/wizard.profile.tsx:127,130,131,133,154; tabs/spellRoll.ts:130 |
| `rules/profiles/artificer.ts:68` | `steel` | `battle-smith` | profiles/artificer.attack.tsx:37,56,84,86 |
| `rules/profiles/artificer.ts:69` | `gauntlet` | `armorer-thunder-gauntlets` | profiles/artificer.attack.tsx:21,79 |
| `rules/profiles/artificer.ts:70` | `launcher` | `armorer-lightning-launcher` | profiles/artificer.attack.tsx:21,75,77,81 |
| `rules/profiles/artificer.ts:71` | `field` | `defensive-field` | profiles/artificer.profile.tsx:293; profiles/artificerArmor.tsx:13,14,15,17,26,32,33,36,38,75,79 |
| `rules/profiles/artificer.ts:72` | `pull` | `armorer-guardian-pull` | profiles/artificer.profile.tsx:293; profiles/artificerArmor.tsx:13,63,75,80 |
| `rules/profiles/artificer.ts:73` | `model` | `armorer-armor-model` | profiles/artificer.profile.tsx:293,359,362; profiles/artificerArmor.tsx:15 |
| `rules/profiles/artificer.ts:74` | `perfected` | `armorer-perfected-armor` | profiles/artificer.profile.tsx:293,359,362; profiles/artificerArmor.tsx:15 |
| `rules/profiles/artificer.ts:94` | `sharpener` | `infusion-mind-sharpener` | profiles/artificer.gear.tsx:40,77,79,119,123,124,130 |
| `rules/profiles/artificerUse.ts:11` | `strengthArmor` | `infusion-armor-of-magical-strength` | profiles/artificer.gear.tsx:61,77,86 |
| `rules/profiles/artificerUse.ts:12` | `pushShield` | `infusion-repulsion-shield` | profiles/artificer.gear.tsx:76,94 |
| `rules/profiles/artificerUse.ts:13` | `radiantWeapon` | `infusion-radiant-weapon` | profiles/artificer.gear.tsx:77,109,129 |
| `rules/profiles/artificerUse.ts:14` | `ring` | `infusion-spell-refueling-ring` | profiles/artificer.gear.tsx:113,133,136,139 |
| `rules/profiles/bard.ts:12` | `WORDS` | `college-of-eloquence-unsettling-words` | profiles/bard.profile.tsx:49,71,114,123,127,142 |
| `rules/profiles/bard.ts:13` | `CREATION` | `college-of-creation-performance-of-creation` | profiles/bard.gear.tsx:16,19; profiles/bard.profile.tsx:48,50,70,76,114,132,142,146,151,152 |
| `rules/profiles/bard.ts:14` | `FLOURISH` | `swords-blade-flourish` | profiles/bard.attack.tsx:57,87,102; profiles/bard.profile.tsx:114,134 |
| `rules/profiles/bard.ts:15` | `WHISPERS` | `whispers-psychic-blades` | profiles/bard.attack.tsx:57,87; profiles/bard.profile.tsx:114 |
| `rules/profiles/bard.ts:16` | `MANTLE` | `glamour-mantle-of-inspiration` | profiles/bard.profile.tsx:72,114,142 |
| `rules/profiles/bard.ts:17` | `BATTLE_MAGIC` | `valor-battle-magic` | profiles/bard.attack.tsx:97,105; profiles/bard.profile.tsx:28,114 |
| `rules/profiles/beast.ts:40` | `wild` | `wild-shape` | profiles/circles.tsx:48; profiles/druid.profile.tsx:27; profiles/druid.tsx:126,169,206,210,211,236,238,241; profiles/druidChoices.tsx:14,33; profiles/ShapePicker.tsx:19,20,21,38,50,56,60,75,79,85; Rest.tsx:196,200,270 |
| `rules/profiles/caster.ts:10` | `stone` | `transmutation-transmuters-stone` | profiles/wizard.profile.tsx:84,93,96,98,100,150 |
| `rules/profiles/caster.ts:11` | `blast` | `clockwork-soul-bastion-of-law` | profiles/caster.tsx:21; profiles/sorcerer.profile.tsx:105,220,225,235 |
| `rules/profiles/caster.ts:12` | `grave` | `shadow-magic-strength-of-the-grave` | profiles/caster.tsx:39,50 |
| `rules/profiles/caster.ts:8` | `bladeSong` | `bladesinging-bladesong` | profiles/wizard.profile.tsx:27,30,31,58,144 |
| `rules/profiles/caster.ts:9` | `awakened` | `scribes-awakened-spellbook` | tabs/ArcaneChoices.tsx:51,52,53,55 |
| `rules/profiles/cleric.ts:10` | `duplicate` | `trickery-channel-divinity-invoke-duplicity` | profiles/cleric.profile.tsx:17; profiles/cleric.tsx:95; profiles/clericActions.tsx:150,161,179,185; profiles/clericStatus.tsx:27,54,56,68 |
| `rules/profiles/cleric.ts:11` | `path` | `grave-channel-divinity-path-to-the-grave` | profiles/clericActions.tsx:151,162,182,186; profiles/clericStatus.tsx:57,58,74,77 |
| `rules/profiles/cleric.ts:12` | `twilight` | `twilight-channel-divinity-twilight-sanctuary` | profiles/clericActions.tsx:163,188; profiles/clericStatus.tsx:59,60,111,117,118 |
| `rules/profiles/cleric.ts:13` | `peace` | `peace-channel-divinity-balm-of-peace` | profiles/clericActions.tsx:164; profiles/clericStatus.tsx:61,62,66,95,99,100,104 |
| `rules/profiles/cleric.ts:14` | `voice` | `order-voice-of-authority` | profiles/cleric.profile.tsx:9,15; profiles/clericStatus.tsx:63,64,82,90 |
| `rules/profiles/cleric.ts:15` | `war` | `war-war-priest` | profiles/cleric.attack.tsx:19,27,29; profiles/cleric.profile.tsx:9,11,18,22; profiles/warPriest.ts:7 |
| `rules/profiles/cleric.ts:20` | `guided` | `war-channel-divinity-guided-strike` | profiles/cleric.profile.tsx:9,14; profiles/cleric.tsx:26,42 |
| `rules/profiles/cleric.ts:21` | `breaker` | `arcana-spell-breaker` | profiles/cleric.profile.tsx:9,16; profiles/cleric.tsx:28 |
| `rules/profiles/cleric.ts:5` | `turn` | `channel-divinity-turn-undead` | profiles/cleric.tsx:93; profiles/clericActions.tsx:125 |
| `rules/profiles/cleric.ts:6` | `life` | `channel-divinity-preserve-life` | profiles/cleric.tsx:94; profiles/clericActions.tsx:126 |
| `rules/profiles/cleric.ts:7` | `recovery` | `cleric-harness-divine-power` | profiles/cleric.tsx:95; profiles/clericActions.tsx:100,110,127; profiles/divineAction.tsx:23 |
| `rules/profiles/cleric.ts:8` | `knowledge` | `knowledge-channel-divinity-knowledge-of-the-ages` | profiles/clericActions.tsx:144,149,157,170 |
| `rules/profiles/cleric.ts:9` | `flare` | `light-warding-flare` | profiles/cleric.profile.tsx:9,22; profiles/clericActions.tsx:140,148,153,165,168,183,187 |
| `rules/profiles/fighter.ts:10` | `MARK` | `cavalier-unwavering-mark` | profiles/fighter.attack.tsx:66,67,107,220,222,277,283,297; profiles/fighter.profile.tsx:354,360 |
| `rules/profiles/fighter.ts:11` | `DEFENDER` | `cavalier-vigilant-defender` | profiles/fighter.profile.tsx:162,354,361,380,389 |
| `rules/profiles/fighter.ts:12` | `WARD` | `cavalier-warding-maneuver` | profiles/fighter.profile.tsx:354,376,390 |
| `rules/profiles/fighter.ts:13` | `ARCHERY` | `arcane-archer-arcane-shot` | profiles/fighter.attack.tsx:135,137,138,191,198,200 |
| `rules/profiles/fighter.ts:14` | `STRENGTH` | `samurai-strength-before-death` | profiles/fighter.profile.tsx:354,360; VitalsEditor.tsx:393,394 |
| `rules/profiles/fighter.ts:15` | `RAPID` | `samurai-rapid-strike` | profiles/fighter.attack.tsx:79; profiles/fighter.profile.tsx:354,360 |
| `rules/profiles/fighter.ts:16` | `SPIRIT` | `samurai-fighting-spirit` | profiles/fighter.profile.tsx:354,370,376,391 |
| `rules/profiles/fighter.ts:17` | `GIANT` | `rune-knight-giants-might` | profiles/fighter.attack.tsx:58,251,254,256,257; profiles/fighter.profile.tsx:354,376,392,399 |
| `rules/profiles/fighter.ts:18` | `GUARDED` | `psi-warrior-guarded-mind` | profiles/fighter.attack.tsx:34,39,46; profiles/fighter.profile.tsx:354,360 |
| `rules/profiles/fighter.ts:19` | `PSI` | `psi-warrior-psionic-dice` | profiles/fighter.attack.tsx:36,41,43; profiles/fighter.profile.tsx:286,291,297,310,314 |
| `rules/profiles/fighter.ts:20` | `STRIKE` | `psi-warrior-psionic-power` | profiles/fighter.attack.tsx:277; profiles/fighter.profile.tsx:283,289,294 |
| `rules/profiles/fighter.ts:6` | `SUPERIORITY` | `superiority-dice` | profiles/fighter.attack.tsx:122,123,124,167,173,178,298; profiles/fighter.profile.tsx:171,224,233,254 |
| `rules/profiles/fighter.ts:7` | `PRECISION` | `maneuver-precision-attack` | profiles/fighter.attack.tsx:104,122; profiles/fighter.profile.tsx:223,354,360,418 |
| `rules/profiles/fighter.ts:8` | `RIPOSTE` | `maneuver-riposte` | profiles/fighter.attack.tsx:293; profiles/fighter.profile.tsx:354,362,389 |
| `rules/profiles/fighter.ts:9` | `SECOND_WIND` | `second-wind` | profiles/fighter.profile.tsx:354,366,376,388 |
| `rules/profiles/paladin.ts:46` | `SACRED` | `channel-divinity-sacred-weapon` | profiles/paladin.attack.tsx:140,141; profiles/paladin.profile.tsx:123,171,182,209,225,240,286 |
| `rules/profiles/paladin.ts:47` | `VOW` | `vengeance-vow-of-enmity` | profiles/paladin.attack.tsx:136,150,187; profiles/paladin.profile.tsx:120,123,139,156,183,210,286 |
| `rules/profiles/paladin.ts:48` | `SENTINEL` | `watchers-aura-of-the-sentinel` | profiles/paladin.attack.tsx:62 |
| `rules/profiles/paladin.ts:49` | `WRATH` | `wrathful-smite` | profiles/paladin.attack.tsx:173,176,189,190,196; profiles/paladin.tsx:106,111 |
| `rules/profiles/paladin.ts:50` | `ROOTS` | `ancients-natures-wrath` | profiles/paladin.attack.tsx:155,158; profiles/paladin.profile.tsx:120,130,139,154,156,177,211,225,261,286,304 |
| `rules/profiles/paladin.ts:51` | `NIMBUS` | `holy-nimbus` | profiles/paladin.attack.tsx:135; profiles/paladin.profile.tsx:123,186,227,275 |
| `rules/profiles/paladin.ts:52` | `INSPIRE` | `glory-channel-divinity-inspiring-smite` | profiles/paladin.profile.tsx:286,303; profiles/paladin.tsx:76 |
| `rules/profiles/paladin.ts:53` | `GUIDE` | `conquest-channel-divinity#1` | profiles/paladin.profile.tsx:287,303; profiles/paladin.tsx:132 |
| `rules/profiles/paladin.ts:54` | `UNDYING` | `ancients-undying-sentinel` | profiles/paladin.profile.tsx:287,303; VitalsEditor.tsx:404 |
| `rules/profiles/paladin.ts:56` | `SOUL` | `vengeance-soul-of-vengeance` | profiles/paladin.attack.tsx:108; profiles/paladin.profile.tsx:286,303 |
| `rules/profiles/paladin.ts:57` | `EMISSARY` | `redemption-emissary-of-redemption` | profiles/paladin.attack.tsx:84 |
| `rules/profiles/paladin.ts:58` | `DEFENSE` | `glory-glorious-defense` | profiles/paladin.profile.tsx:120,139,156,181,286 |
| `rules/profiles/paladinActions.ts:10` | `HANDS` | `lay-on-hands` | profiles/paladin.profile.tsx:56,68,76,113,153,286,294,299 |
| `rules/profiles/paladinActions.ts:11` | `SENSE` | `divine-sense` | profiles/paladin.attack.tsx:202,203; profiles/paladin.profile.tsx:123,184,228,237,286,294,301 |
| `rules/profiles/paladinActions.ts:12` | `GUARD` | `fighting-style-protection` | profiles/paladin.profile.tsx:120,139,156,180,257,286,302 |
| `rules/profiles/paladinActions.ts:13` | `DUPLICATE` | `treachery-duplicate` | profiles/paladin.profile.tsx:120,156,169,175,185,215,229,237,257,269,286 |
| `rules/profiles/paladinActions.ts:14` | `REDIRECT` | `crown-divine-allegiance` | profiles/paladin.profile.tsx:120,139,155,179,216,286 |
| `rules/profiles/paladinActions.ts:15` | `RETALIATE` | `redemption-channel-divinity#1` | profiles/paladin.profile.tsx:120,131,138,139,154,155,173,178,226,259,265,274,285,304 |
| `rules/profiles/paladinActions.ts:16` | `TURN` | `channel-divinity-turn-the-unholy` | profiles/paladin.profile.tsx:129,190,226,286,304 |
| `rules/profiles/ranger.ts:128` | `slayer` | `foe-slayer` | profiles/ranger.attack.tsx:235,237,247; profiles/ranger.profile.tsx:20,21,26,32 |
| `rules/profiles/ranger.ts:30` | `markId` | `hunters-mark` | profiles/ranger.attack.tsx:60,107,115,129,149,150 |
| `rules/profiles/ranger.ts:31` | `preferred` | `favored-foe` | profiles/ranger.attack.tsx:57,60,123,152,159,163,165,170,172,173,247,257,258 |
| `rules/profiles/ranger.ts:32` | `veil` | `natures-veil` | profiles/ranger.profile.tsx:109,130,145,154 |
| `rules/profiles/ranger.ts:33` | `tireless` | `deft-explorer-tireless` | profiles/ranger.profile.tsx:101,119,142,154 |
| `rules/profiles/ranger.ts:34` | `colossus` | `hunters-prey-colossus-slayer` | profiles/ranger.attack.tsx:53,60,183,184,185,186,188,247 |
| `rules/profiles/ranger.ts:35` | `swarm` | `swarmkeeper-gathered-swarm` | profiles/ranger.attack.tsx:204,210,211,214,222,223,247 |
| `rules/profiles/ranger.ts:36` | `planar` | `horizon-walker-planar-warrior` | profiles/ranger.attack.tsx:60,247; profiles/ranger.profile.tsx:96,97,110,122,146,154 |
| `rules/profiles/ranger.ts:37` | `prey` | `monster-slayer-slayers-prey` | profiles/ranger.attack.tsx:60,247,260,261; profiles/ranger.profile.tsx:97,110,121,147,154 |
| `rules/profiles/ranger.ts:38` | `dreadful` | `fey-wanderer-dreadful-strikes` | profiles/ranger.attack.tsx:190,193,247 |
| `rules/profiles/ranger.ts:39` | `flurry` | `gloom-stalker-stalkers-flurry` | profiles/ranger.attack.tsx:90,263; profiles/ranger.profile.tsx:84,154,155,156 |
| `rules/profiles/ranger.ts:41` | `distant` | `horizon-walker-distant-strike` | profiles/ranger.attack.tsx:87 |
| `rules/profiles/ranger.ts:42` | `volley` | `multiattack-volley` | profiles/ranger.attack.tsx:83; profiles/ranger.profile.tsx:39,46,83,154 |
| `rules/profiles/ranger.ts:43` | `whirlwind` | `multiattack-whirlwind-attack` | profiles/ranger.profile.tsx:46,83,154 |
| `rules/profiles/ranger.ts:44` | `quickOrder` | `beast-master-exceptional-training` | profiles/ranger.profile.tsx:82,154,155,156 |
| `rules/profiles/sorcerer.ts:10` | `create` | `flexible-casting-creating-spell-slots` | profiles/sorcerer.profile.tsx:87,108,220,224 |
| `rules/profiles/sorcerer.ts:11` | `absorb` | `flexible-casting-converting-spell-slot` | profiles/sorcerer.profile.tsx:41,87,108,220,224 |
| `rules/profiles/sorcerer.ts:12` | `balance` | `clockwork-soul-restore-balance` | profiles/sorcerer.profile.tsx:109,120,126,220,223 |
| `rules/profiles/sorcerer.ts:13` | `favored` | `divine-soul-favored-by-the-gods` | profiles/sorcerer.profile.tsx:153,154,156,163,165,220,224 |
| `rules/profiles/warlock.ts:11` | `TOME` | `pact-of-the-tome` | profiles/warlock.tsx:29,44,51,93,101,107,108,300 |
| `rules/profiles/warlock.ts:12` | `REPEL` | `eldritch-invocation-repelling-blast` | profiles/warlock.tsx:300 |
| `rules/profiles/warlock.ts:22` | `SECRETS` | `eldritch-invocation-book-of-ancient-secrets` | profiles/warlock.tsx:35,53,93,300 |
| `rules/profiles/warlock.ts:23` | `CURSE` | `hexblade-hexblades-curse` | profiles/warlock.attack.tsx:20,30; profiles/warlock.profile.tsx:14; profiles/warlock.tsx:208,209,210,213,217,225,236,264,276,300,303 |
| `rules/profiles/warlock.ts:24` | `WRATH` | `genie-genies-vessel` | profiles/warlock.attack.tsx:30; profiles/warlock.tsx:44,93,102,109,111,300 |
| `rules/profiles/warlock.ts:25` | `LIMITED` | `genie-limited-wish` | profiles/warlock.profile.tsx:14,37,60; profiles/warlock.tsx:206,221,230,235,277,300,308 |
| `rules/profiles/warlock.ts:26` | `TENTACLE` | `fathomless-tentacle-of-the-deeps` | profiles/warlock.profile.tsx:14,39,61; profiles/warlock.tsx:170,174,180,208,209,213,214,219,220,228,234,238,242,257,264,266,268,270,300,306 |
| `rules/profiles/warlock.ts:27` | `ENTROPIC` | `great-old-one-entropic-ward` | profiles/warlock.attack.tsx:20,30; profiles/warlock.profile.tsx:14; profiles/warlock.tsx:208,209,213,218,226,236,271,272,300,304 |
| `rules/profiles/warlock.ts:28` | `DEFY` | `undying-defy-death` | profiles/warlock.profile.tsx:14,38; profiles/warlock.tsx:157,158,213,222,229,235,287,300 |
| `rules/profiles/warlock.ts:29` | `MASTERY` | `act:eldritch-master` | profiles/warlock.tsx:212,231 |
| `rules/profiles/warlock.ts:30` | `PRESENCE` | `archfey-fey-presence` | profiles/warlock.profile.tsx:14; profiles/warlock.tsx:209,218,227,247,272,273,300,305 |
| `rules/profiles/warlockPact.ts:12` | `BLADE` | `pact-of-the-blade` | profiles/warlock.profile.tsx:14,18; profiles/warlock.tsx:300; profiles/warlockPact.tsx:49 |
| `rules/profiles/warlockPact.ts:14` | `SMITE` | `eldritch-smite` | profiles/warlock.attack.tsx:30,51,52,54; profiles/warlock.tsx:300 |
| `rules/profiles/warlockPact.ts:15` | `CHAIN` | `pact-of-the-chain` | profiles/warlock.tsx:300; profiles/warlockPact.tsx:100,103,114 |
| `rules/profiles/warlockPact.ts:16` | `TALISMAN` | `pact-of-the-talisman` | profiles/warlock.tsx:151,300; profiles/warlockPact.tsx:46,61,72 |
| `rules/profiles/warlockPact.ts:17` | `PROTECT` | `protection-of-the-talisman` | profiles/warlockPact.tsx:72 |
| `rules/profiles/wizard.ts:11` | `transpose` | `conjuration-benign-transposition` | profiles/wizard.profile.tsx:27,31,43,56,144 |
| `rules/profiles/wizard.ts:12` | `gaze` | `enchantment-hypnotic-gaze` | profiles/wizard.attack.tsx:19; profiles/wizard.profile.tsx:37,42,45,144,146,155 |
| `rules/profiles/wizard.ts:13` | `deflect` | `war-magic-arcane-deflection` | profiles/wizard.profile.tsx:26,29,57,67,69,71,77,144 |
| `rules/resources.ts:40` | `PORTENT` | `divination-portent` | Resources.tsx:165,177,250,384,390 |
| `rules/resources.ts:41` | `BARD` | `bardic-inspiration` | BardActions.tsx:40,41,70; Cost.tsx:21,53; profiles/bard.attack.tsx:31,47,68; profiles/bard.profile.tsx:61,76; Resources.tsx:155,429 |
| `rules/resources.ts:42` | `INFECTIOUS` | `college-of-eloquence-infectious-inspiration` | BardActions.tsx:37,40,70; profiles/bard.profile.tsx:142,143,149 |
| `rules/resources.ts:43` | `MOTE` | `college-of-creation-mote-of-potential` | Resources.tsx:158,444 |
| `rules/resources.ts:44` | `VALOR` | `valor-combat-inspiration` | profiles/valor.attack.tsx:28; Resources.tsx:316 |
| `rules/rest.ts:36` | `ARCANE` | `arcane-recovery` | RestChoices.tsx:23,121,122 |
| `rules/rogueActs.ts:21` | `SNEAK` | `sneak-attack` | profiles/rogue.attack.tsx:21,22,157,181,197,216 |
| `rules/rogueActs.ts:22` | `STEADY` | `steady-aim` | profiles/rogue.attack.tsx:145,150; profiles/rogue.profile.tsx:35,40,59,79,88,91,95,101,262 |
| `rules/rogueActs.ts:23` | `DODGE` | `uncanny-dodge` | profiles/rogue.profile.tsx:262,280,290 |
| `rules/rogueActs.ts:24` | `HANDS` | `fast-hands` | profiles/rogue.profile.tsx:27,68,69,95,148,262,278 |
| `rules/rogueActs.ts:25` | `CUNNING` | `cunning-action` | profiles/rogue.profile.tsx:29,69,94,262,279 |
| `rules/rogueActs.ts:26` | `HELP` | `mastermind-master-of-tactics` | profiles/rogue.profile.tsx:31,33,39,58,59,60,87,91,93,112,154,262 |
| `rules/rogueActs.ts:27` | `MAGIC_HAND` | `arcane-trickster-mage-hand-legerdemain` | profiles/rogue.profile.tsx:28,60,67,68,77,93,110,123,149,262,284 |
| `rules/rogueActs.ts:28` | `SCOUT` | `scout-sudden-strike` | profiles/rogue.attack.tsx:99,127,131,133,142,164,178,185,186,201; profiles/rogue.profile.tsx:262,275 |
| `rules/rogueActs.ts:29` | `DUEL` | `swashbuckler-rakish-audacity` | profiles/rogue.attack.tsx:87,162 |
| `rules/rogueActs.ts:30` | `ASSASSIN` | `assassin-assassinate` | profiles/rogue.attack.tsx:82,146,193 |
| `rules/rogueActs.ts:31` | `INSIGHT` | `inquisitive-insightful-fighting` | profiles/rogue.attack.tsx:208; profiles/rogue.profile.tsx:34,39,58,59,80,91,102,134,158,262 |
| `rules/rogueActs.ts:32` | `WAILS` | `phantom-wails-from-the-grave` | profiles/rogue.attack.tsx:157; profiles/rogue.profile.tsx:36,40,58,59,60,61,262,267,276,285,286 |
| `rules/rogueActs.ts:33` | `GHOST` | `phantom-ghost-walk` | profiles/rogue.attack.tsx:76; profiles/rogue.profile.tsx:37,57,64,92,106,109,262,265,267,277,286 |
| `rules/rogueActs.ts:34` | `SOULS` | `phantom-tokens-of-the-departed` | profiles/rogue.profile.tsx:31,55,56,262,266 |
| `rules/rogueActs.ts:35` | `BLADE` | `soulknife-psychic-blades` | AfterRollAbilities.tsx:32; profiles/rogue.attack.tsx:98,113,115,118,120,140,151,218; profiles/rogue.profile.tsx:262,275 |
| `rules/rogueActs.ts:36` | `SECOND` | `soulknife-second-blade` | AfterRollAbilities.tsx:32; profiles/rogue.attack.tsx:115,140,141,218 |
| `rules/rogueActs.ts:37` | `REFLEXES` | `thiefs-reflexes` | profiles/rogue.attack.tsx:78,79; profiles/rogue.profile.tsx:225,226 |
| `rules/rogueActs.ts:39` | `REND` | `soulknife-rend-mind` | profiles/rogue.attack.tsx:157; profiles/rogue.profile.tsx:170,192,262,269,273,294 |
| `rules/rogueActs.ts:40` | `VEIL` | `soulknife-psychic-veil` | profiles/rogue.attack.tsx:214; profiles/rogue.profile.tsx:171,184,195,262,264,269,270,274,283,294 |
| `rules/rogueActs.ts:41` | `LUCK` | `stroke-of-luck` | profiles/rogue.profile.tsx:237,238 |
| `rules/rogueActs.ts:42` | `PSI` | `soulknife-psionic-dice` | profiles/rogue.profile.tsx:178,189,202,270 |
| `rules/spellAction.ts:24` | `sorcery` | `sorcery-points` | profiles/sorcerer.profile.tsx:45,58,63,67,69,81,86,92,104,120,133; tabs/ArcaneChoices.tsx:41,47,59,61,68,71; tabs/SpellAfter.tsx:36,56,147; tabs/SpellCard.tsx:103,105,108; tabs/SpellPower.tsx:40 |
| `rules/spellAction.ts:25` | `adept` | `metamagic-adept-points` | tabs/SpellAfter.tsx:57,58,73,147; tabs/SpellCard.tsx:108,118,120; tabs/spellMechanics.ts:81,82; tabs/SpellPower.tsx:41 |

---

## Приложение D. Имена в правилах листа

Тот же поиск по `sheet/rules`, 678 строк. Формат: номер строки и имена.

| Файл | Строки и имена |
| --- | --- |
| `abilityList.ts` | 34: `arcane-recovery`, `natural-recovery`, `sculpt-spells`; 35: `focused-aim`, `soulknife-soul-blades#0`, `soulknife-psionic-power#1`; 57: `flurry-of-blows`; 58: `martial-arts`; 59: `step-of-the-wind`; 60: `patient-defense`; 61: `stunning-strike`; 62: `monk-unarmored-defense`; 63: `monk-extra-attack`; 64: `ki`; 65: `spellcasting-wizard`; 66: `sculpt-spells`; 67: `evocation-savant`; 68: `focused-aim`; 69: `cutting-words`; 85: `sneak-attack`; 105: `stunning-strike`; 106: `deflect-missiles#0`; 108: `monk-unarmored-defense`; 109: `slow-fall`; 110: `unarmored-movement-1`; 111: `arcane-recovery`; 116: `martial-arts`, `flurry-of-blows`; 117: `celestial-healing-light`; 137: `feat:magic-initiate`, `feat:elemental-adept`; 139: `sneak-attack`; 140: `trait:breath-weapon`; 145: `flurry-of-blows`, `martial-arts`, `patient-defense`, `step-of-the-wind`; 146: `monk-unarmored-defense`, `unarmored-movement-1`, `monk-extra-attack`, `ki`; 156: `open-hand-technique`; 189: `deflect-missiles`, `open-hand-technique`; 205: `spellcasting-wizard`; 214: `ki` |
| `abilitySlots.ts` | 20: `paladin-harness-divine-power`, `cleric-harness-divine-power` |
| `abilityUse.ts` | 26: `unarmored-movement-1`, `fast-movement`; 27: `monk-unarmored-defense`, `barbarian-unarmored-defense`; 30: `fast-movement`; 32: `barbarian-unarmored-defense`; 45: `ki`; 46: `arcane-recovery`; 64: `focused-aim`; 65: `ki`; 71: `soulknife-psionic-power`; 111: `psi-warrior-psionic-dice`; 114: `psi-warrior-psionic-power` |
| `acts.ts` | 19: `trait:breath-weapon` |
| `attempt.ts` | 15: `sun-soul-radiant-sun-bolt`; 100: `shortsword`; 121: `cavalier-vigilant-defender`; 129: `superiority-dice`; 137: `samurai-rapid-strike`; 145: `samurai-rapid-strike`; 185: `samurai-rapid-strike`; 213: `divine-smite`; 214: `sneak-attack`; 216: `sun-blade`; 217: `soulknife-psychic-blades` |
| `attune.ts` | 32: `belt-of-giant-strength`; 33: `gauntlets-of-ogre-power`; 38: `hammer-of-thunderbolts`; 42: `armor-of-vulnerability`, `berserker-axe`, `demon-armor`, `shield-of-missile-attraction`; 47: `holy-avenger`, `necklace-of-prayer-beads`; 48: `robe-of-the-archmagi`, `staff-of-power`, `staff-of-the-magi`; 49: `staff-of-charming`, `staff-of-swarming-insects`; 50: `staff-of-fire`, `staff-of-frost`, `staff-of-healing`; 51: `staff-of-the-python`, `staff-of-withering`; 52: `staff-of-the-woodlands`; 80: `hammer-of-thunderbolts`; 81: `thief`; 83: `dwarven-thrower`, `dwarf`; 89: `eldritch-knight`, `arcane-trickster` |
| `character.ts` | 91: `human` |
| `combat.ts` | 22: `petrified`; 23: `empty-body`; 25: `poison-immunity`; 26: `land`; 31: `totem-warrior-totem-spirit-bear`; 58: `wildfire-blazing-revival`; 68: `relentless-endurance`; 76: `samurai`; 110: `relentless-endurance`; 140: `prone`; 146: `black-tentacles`, `fathomless`; 180: `abjuration-arcane-ward` |
| `companion.ts` | 41: `battle-smith-steel-defender`; 42: `beast-master-rangers-companion`; 43: `infusion-homunculus-servant`; 54: `beast-master`; 106: `battle-smith` |
| `divineSpells.ts` | 11: `tempest-channel-divinity-destructive-wrath`; 12: `channel-divinity`; 15: `guiding-bolt`, `stars-star-map`; 22: `call-lightning`; 25: `blessed-healer`; 41: `supreme-healing`; 53: `order-voice-of-authority` |
| `itemActions.ts` | 9: `potion-of-healing-common`, `potion-of-healing-greater`; 10: `potion-of-healing-superior`, `potion-of-healing-supreme`; 25: `flame-tongue` |
| `itemCatalog.ts` | 7: `arrow-of-slaying`, `arrow-catching-shield`, `shield`, `animated-shield`; 8: `shield-of-missile-attraction`, `shield`, `spellguard-shield`; 9: `armor-of-invulnerability`, `plate-armor`, `armor-of-vulnerability`; 10: `plate-armor-of-etherealness`, `plate-armor`, `dwarven-plate`, `demon-armor`; 11: `elven-chain`, `chain-shirt`, `glamoured-studded-leather-armor`, `studded-leather-armor`; 13: `battleaxe`, `greataxe`, `handaxe`; 14: `longsword`, `scimitar`, `greatsword`; 17: `scale-mail`; 23: `adamantine-armor`, `mithral-armor`, `hide-armor`; 26: `shortsword`, `rapier`; 27: `vicious-weapon`; 28: `berserker-axe`, `giant-slayer`; 29: `vorpal-sword`, `sword-of-sharpness` |
| `itemEffects.ts` | 27: `berserker-axe`; 28: `dagger-of-venom`; 29: `dragon-slayer`; 30: `giant-slayer`; 31: `mace-of-smiting`; 32: `nine-lives-stealer`; 33: `scimitar-of-speed`; 34: `dwarven-thrower`; 35: `vorpal-sword`; 36: `elven-chain`; 37: `demon-armor`; 38: `glamoured-studded-leather-armor`; 41: `armor-1`; 42: `armor-2`; 43: `armor-3`; 44: `dwarven-plate`; 45: `weapon-1`; 46: `weapon-2`; 47: `weapon-3`; 48: `ammunition-1`; 49: `ammunition-2`; 50: `ammunition-3`; 51: `luck-blade`; 58: `holy-avenger`; 64: `flame-tongue`; 70: `sun-blade`; 75: `ring-of-protection`; 76: `cloak-of-protection`; 77: `bracers-of-defense`; 82: `stone-of-good-luck-luckstone`; 87: `amulet-of-health`; 88: `gauntlets-of-ogre-power`; 89: `headband-of-intellect`; 90: `belt-of-giant-strength-hill`; 91: `belt-of-giant-strength-stone`; 92: `belt-of-giant-strength-frost`; 93: `belt-of-giant-strength-fire`; 94: `belt-of-giant-strength-cloud`; 95: `belt-of-giant-strength-storm`; 96: `ioun-stone-of-agility`; 97: `ioun-stone-of-fortitude`; 98: `ioun-stone-of-insight`; 99: `ioun-stone-of-intellect`; 100: `ioun-stone-of-leadership`; 101: `ioun-stone-of-strength`; 102: `ioun-stone-of-mastery`; 103: `ioun-stone-of-protection`; 104: `staff-of-power`; 109: `robe-of-the-archmagi`; 114: `wand-of-the-war-mage-1`; 115: `wand-of-the-war-mage-2`; 116: `wand-of-the-war-mage-3`; 121: `dagger-of-venom`, `dagger`; 122: `javelin-of-lightning`, `javelin`; 123: `mace-of-disruption`, `mace`; 124: `mace-of-smiting`, `mace`; 125: `mace-of-terror`, `mace`; 126: `scimitar-of-speed`, `scimitar`; 127: `trident-of-fish-command`, `trident`; 128: `hammer-of-thunderbolts`, `maul`; 129: `dwarven-thrower`, `warhammer`; 130: `oathbow`, `longbow`; 131: `staff-of-power`, `quarterstaff`; 132: `sun-blade`, `longsword` |
| `itemEquipment.ts` | 26: `amulet-of-health`, `amulet-of-proof-against-detection-and-location`, `amulet-of-the-planes`; 27: `belt-of-dwarvenkind`, `belt-of-giant-strength`, `belt-of-giant-strength-hill`, `belt-of-giant-strength-stone`; 28: `belt-of-giant-strength-frost`, `belt-of-giant-strength-fire`, `belt-of-giant-strength-cloud`, `belt-of-giant-strength-storm`; 29: `boots-of-elvenkind`, `boots-of-levitation`, `boots-of-speed`, `boots-of-striding-and-springing`; 30: `boots-of-the-winterlands`, `bracers-of-archery`, `bracers-of-defense`, `brooch-of-shielding`; 31: `cape-of-the-mountebank`, `circlet-of-blasting`, `cloak-of-arachnida`, `cloak-of-displacement`; 32: `cloak-of-elvenkind`, `cloak-of-protection`, `cloak-of-the-bat`, `cloak-of-the-manta-ray`; 33: `efficient-quiver`, `eyes-of-charming`, `eyes-of-minute-seeing`, `eyes-of-the-eagle`; 34: `gauntlets-of-ogre-power`, `gloves-of-missile-snaring`, `gloves-of-swimming-and-climbing`; 35: `goggles-of-night`, `handy-haversack`, `hat-of-disguise`, `headband-of-intellect`; 36: `helm-of-brilliance`, `helm-of-comprehending-languages`, `helm-of-telepathy`, `helm-of-teleportation`; 37: `mantle-of-spell-resistance`, `medallion-of-thoughts`, `necklace-of-adaptation`, `necklace-of-fireballs`; 38: `necklace-of-prayer-beads`, `periapt-of-health`, `periapt-of-proof-against-poison`, `periapt-of-wound-closure`; 39: `robe-of-eyes`, `robe-of-scintillating-colors`, `robe-of-stars`, `robe-of-the-archmagi`, `robe-of-useful-items`; 40: `slippers-of-spider-climbing`, `talisman-of-pure-good`, `talisman-of-ultimate-evil`, `winged-boots`, `wings-of-flying`; 43: `ioun-stone`, `ioun-stone-of-absorption`, `ioun-stone-of-agility`, `ioun-stone-of-awareness`; 44: `ioun-stone-of-fortitude`, `ioun-stone-of-greater-absorption`, `ioun-stone-of-insight`, `ioun-stone-of-intellect`; 45: `ioun-stone-of-leadership`, `ioun-stone-of-mastery`, `ioun-stone-of-protection`, `ioun-stone-of-regeneration`; 46: `ioun-stone-of-reserve`, `ioun-stone-of-strength`, `ioun-stone-of-sustenance`; 48: `decanter-of-endless-water`, `gem-of-brightness`, `rope-of-entanglement`, `talisman-of-the-sphere`, `wind-fan`; 49: `pearl-of-power`, `scarab-of-protection`, `stone-of-good-luck-luckstone`; 50: `amulet`, `clothes-common`, `clothes-costume`, `clothes-fine`, `clothes-travelers`, `robes`, `signet-ring`, `vestments`; 56: `rod`, `staff`, `wand` |
| `itemGear.ts` | 15: `blowgun-needle`, `crossbow-bolt`, `sling-bullet`; 18: `blowgun-needle`, `sling-bullet`; 19: `crossbow-light`, `crossbow-bolt`, `crossbow-heavy`, `crossbow-hand`; 42: `potion-of-healing`; 63: `shield`; 81: `shield`; 103: `shield`; 195: `wand-of-magic-missiles`; 224: `flame-tongue`; 228: `flame-tongue`; 246: `hammer-of-thunderbolts`; 264: `hammer-of-thunderbolts`; 273: `frost-brand`; 278: `dragon-slayer`; 279: `giant-slayer`; 280: `mace-of-disruption`; 281: `sun-blade` |
| `levelUp.ts` | 34: `land`, `bonus-cantrip`; 39: `bonus-cantrip`; 94: `artificer-infuse-item`, `rune-knight-rune-carver`; 105: `four-elements-disciplines`, `discipline-elemental-attunement` |
| `levelUpPreview.ts` | 61: `battle-master`; 62: `superiority-dice`; 77: `aura-of-protection`; 79: `aura-of-protection`; 80: `aura-of-protection`, `glory-aura-of-alacrity`; 82: `aura-of-protection`; 83: `aura-improvements`; 157: `exhaustion` |
| `listedSpells.ts` | 25: `illusion`, `minor-illusion` |
| `monkActs.ts` | 6: `flurry-of-blows`; 7: `mercy-hand-of-healing`; 8: `drunken-master-intoxicated-frenzy`; 9: `astral-self-arms-of-the-astral-self`; 10: `drunken-master-drunken-technique`; 11: `long-death-touch-of-death`; 12: `kensei-path-of-the-kensei`; 13: `shadow-shadow-arts`; 14: `discipline-sweeping-cinder-strike`; 33: `blinded`, `deafened`, `paralyzed`, `poisoned`, `stunned` |
| `pendingSpell.ts` | 108: `hex`; 109: `produce-flame`; 110: `produce-flame` |
| `profiles/arcana.ts` | 7: `darkvision`; 46: `darkvision` |
| `profiles/arcaneSpells.ts` | 17: `wild-magic-wild-magic-surge`; 18: `storm-sorcery-tempestuous-magic`; 19: `necromancy-grim-harvest`; 20: `sorcery-points`; 42: `owner:shadow-magic-eyes-of-the-dark`; 43: `darkness`, `shadow-magic-eyes-of-the-dark`; 45: `aberrant-mind-psionic-sorcery`; 53: `legend-lore`; 59: `elemental-affinity`; 60: `dragon-ancestor`; 84: `overchannel`; 87: `sculpt-spells`, `evocation`; 123: `overchannel`; 129: `owner:shadow-magic-eyes-of-the-dark` |
| `profiles/artificer.ts` | 40: `artificer-infuse-item`; 43: `alchemist`, `alchemists-supplies`; 45: `alchemist`; 51: `artillerist`; 57: `alchemist`; 68: `battle-smith`; 73: `armorer-armor-model`; 74: `armorer-perfected-armor`; 77: `armorer`; 92: `infusion-repeating-shot`; 93: `infusion-returning-weapon`; 94: `infusion-mind-sharpener`; 97: `belt-of-giant-strength-hill`; 98: `efficient-quiver`; 111: `infusion-helm-of-awareness`; 124: `armorer`; 153: `infusion-armor-of-magical-strength`; 154: `infusion-radiant-weapon`, `infusion-repulsion-shield`; 155: `infusion-spell-refueling-ring`; 164: `battle-smith-battle-ready`; 189: `infusion-enhanced-weapon`, `infusion-radiant-weapon`; 190: `infusion-enhanced-weapon`; 215: `infusion-enhanced-defense`, `infusion-repulsion-shield`; 219: `infusion-enhanced-defense`; 252: `alchemist`; 253: `infusion-enhanced-arcane-focus`; 259: `infusion-arcane-propulsion-armor`; 265: `infusion-arcane-propulsion-armor`; 272: `armorer`; 275: `infusion-enhanced-weapon` |
| `profiles/artificerUse.ts` | 11: `infusion-armor-of-magical-strength`; 12: `infusion-repulsion-shield`; 13: `infusion-radiant-weapon`; 14: `infusion-spell-refueling-ring`; 115: `alchemist` |
| `profiles/barbarian.ts` | 59: `path-of-the-beast-bestial-soul`; 67: `storm-herald`; 72: `path-of-the-beast`; 93: `frenzy` |
| `profiles/beast.ts` | 39: `moon`; 40: `wild-shape`; 114: `knowledge-channel-divinity-knowledge-of-the-ages`; 136: `darkvision:` |
| `profiles/caster.ts` | 8: `bladesinging-bladesong`; 9: `scribes-awakened-spellbook`; 10: `transmutation-transmuters-stone`; 11: `clockwork-soul-bastion-of-law`; 12: `shadow-magic-strength-of-the-grave`; 33: `darkvision` |
| `profiles/cleric.ts` | 5: `channel-divinity-turn-undead`; 6: `channel-divinity-preserve-life`; 7: `cleric-harness-divine-power`; 8: `knowledge-channel-divinity-knowledge-of-the-ages`; 9: `light-warding-flare`; 10: `trickery-channel-divinity-invoke-duplicity`; 11: `grave-channel-divinity-path-to-the-grave`; 12: `twilight-channel-divinity-twilight-sanctuary`; 13: `peace-channel-divinity-balm-of-peace`; 14: `order-voice-of-authority`; 15: `war-war-priest`; 20: `war-channel-divinity-guided-strike`; 21: `arcana-spell-breaker` |
| `profiles/divineState.ts` | 69: `knowledge-channel-divinity-knowledge-of-the-ages`; 105: `forge` |
| `profiles/equipmentRest.ts` | 25: `smiths-tools`; 26: `thieves-tools`; 29: `vial`, `bottle-glass`, `flask-or-tankard`; 41: `armorer`; 64: `infusion-enhanced-defense`; 65: `infusion-repulsion-shield`; 66: `infusion-armor-of-magical-strength`, `infusion-resistant-armor`, `infusion-arcane-propulsion-armor`; 67: `robes`; 72: `infusion-enhanced-weapon`, `infusion-radiant-weapon`; 73: `infusion-enhanced-arcane-focus`; 74: `infusion-boots-of-the-winding-path`; 75: `infusion-helm-of-awareness`; 76: `infusion-homunculus-servant`, `crystal`; 77: `infusion-spell-refueling-ring`, `signet-ring`; 84: `infusion-resistant-armor`; 125: `hunters-mark`; 149: `armorer`; 173: `artillerist`; 174: `woodcarvers-tools` |
| `profiles/fighter.ts` | 6: `superiority-dice`; 7: `maneuver-precision-attack`; 8: `maneuver-riposte`; 9: `second-wind`; 10: `cavalier-unwavering-mark`; 11: `cavalier-vigilant-defender`; 12: `cavalier-warding-maneuver`; 13: `arcane-archer-arcane-shot`; 14: `samurai-strength-before-death`; 15: `samurai-rapid-strike`; 16: `samurai-fighting-spirit`; 17: `rune-knight-giants-might`; 18: `psi-warrior-guarded-mind`; 19: `psi-warrior-psionic-dice`; 20: `psi-warrior-psionic-power`; 30: `longbow`, `shortbow`; 33: `battle-master`; 48: `eldritch-knight`; 50: `cavalier`; 71: `samurai`; 95: `psi-warrior`, `charmed`, `frightened`; 126: `cavalier` |
| `profiles/paladin.ts` | 26: `restrained`, `frightened`; 43: `unconscious`; 46: `channel-divinity-sacred-weapon`; 47: `vengeance-vow-of-enmity`; 48: `watchers-aura-of-the-sentinel`; 49: `wrathful-smite`; 50: `ancients-natures-wrath`; 51: `holy-nimbus`; 52: `glory-channel-divinity-inspiring-smite`; 53: `conquest-channel-divinity#1`; 54: `ancients-undying-sentinel`; 55: `conquest-invincible-conqueror`; 56: `vengeance-soul-of-vengeance`; 57: `redemption-emissary-of-redemption`; 58: `glory-glorious-defense`; 60: `ancients-elder-champion`, `ancients`, `vengeance-avenging-angel`, `vengeance`, `glory-living-legend`, `glory`; 61: `watchers-mortal-bulwark`, `watchers`, `treachery-icon`, `treachery`, `conquest`; 62: `devotion`, `crown-exalted-champion`, `crown`; 68: `frightened`; 69: `charmed`, `devotion`; 73: `conquest`; 87: `redemption`; 100: `devotion`; 105: `ancients`; 109: `vengeance`; 117: `crown`, `crown-exalted-champion`; 118: `redemption`; 120: `glory`; 142: `watchers`; 146: `devotion` |
| `profiles/paladinActions.ts` | 10: `lay-on-hands`; 11: `divine-sense`; 12: `fighting-style-protection`; 13: `treachery-duplicate`; 14: `crown-divine-allegiance`; 15: `redemption-channel-divinity#1`; 16: `channel-divinity-turn-the-unholy`; 42: `channel-divinity-paladin`, `channel-divinity`; 66: `holy-nimbus` |
| `profiles/powers.ts` | 23: `fear:`; 58: `fear:`; 63: `slow:`; 92: `genie-limited-wish` |
| `profiles/ranger.ts` | 15: `multiattack-volley`, `multiattack-whirlwind-attack`; 30: `hunters-mark`; 31: `favored-foe`; 32: `natures-veil`; 33: `deft-explorer-tireless`; 34: `hunters-prey-colossus-slayer`; 35: `swarmkeeper-gathered-swarm`; 36: `horizon-walker-planar-warrior`; 37: `monster-slayer-slayers-prey`; 38: `fey-wanderer-dreadful-strikes`; 39: `gloom-stalker-stalkers-flurry`; 41: `horizon-walker-distant-strike`; 42: `multiattack-volley`; 43: `multiattack-whirlwind-attack`; 44: `beast-master-exceptional-training`; 47: `gloom-stalker`; 51: `sun-soul-radiant-sun-bolt`; 52: `gloom-stalker`; 62: `horizon-walker`; 69: `horizon-walker`; 100: `invisible`; 101: `invisible`; 114: `invisible`; 115: `invisible`; 126: `gloom-stalker`; 128: `foe-slayer`; 162: `monster-slayer`, `horizon-walker`; 182: `gloom-stalker` |
| `profiles/sorcerer.ts` | 10: `flexible-casting-creating-spell-slots`; 11: `flexible-casting-converting-spell-slot`; 12: `clockwork-soul-restore-balance`; 13: `divine-soul-favored-by-the-gods` |
| `profiles/warlock.ts` | 11: `pact-of-the-tome`; 12: `eldritch-invocation-repelling-blast`; 15: `eldritch-invocation-mire-the-mind`, `slow`; 16: `eldritch-invocation-thief-of-five-fates`, `bane`; 17: `eldritch-invocation-sign-of-ill-omen`, `bestow-curse`; 18: `eldritch-invocation-bewitching-whispers`, `compulsion`; 19: `eldritch-invocation-dreadful-word`, `confusion`; 20: `eldritch-invocation-sculptor-of-flesh`, `polymorph`; 22: `eldritch-invocation-book-of-ancient-secrets`; 23: `hexblade-hexblades-curse`; 24: `genie-genies-vessel`; 25: `genie-limited-wish`; 26: `fathomless-tentacle-of-the-deeps`; 27: `great-old-one-entropic-ward`; 28: `undying-defy-death`; 29: `act:eldritch-master`; 30: `archfey-fey-presence`; 45: `pact-boon`; 60: `genie`; 69: `find-familiar`, `pact-boon`; 93: `undying`; 98: `hexblade`; 103: `genie`; 106: `eldritch-blast`; 107: `eldritch-invocations`; 116: `great-old-one`; 181: `fear:`; 194: `undying`; 208: `genie`; 223: `fear:`; 242: `eldritch-master`; 251: `fiend`; 255: `dark-ones-blessing` |
| `profiles/warlockPact.ts` | 12: `pact-of-the-blade`; 13: `eldritch-invocation-thirsting-blade`; 14: `eldritch-smite`; 15: `pact-of-the-chain`; 16: `pact-of-the-talisman`; 18: `pact-boon` |
| `profiles/warrior.ts` | 63: `frenzy`, `tempest`; 64: `restrained`; 113: `feral-instinct` |
| `resourceOwner.ts` | 8: `channel-divinity`; 25: `ki`, `bardic-inspiration`, `arcane-recovery`; 26: `channel-divinity`, `channel-divinity-paladin`, `divine-sense`; 27: `lay-on-hands`, `wild-shape`, `rage`, `second-wind`; 28: `action-surge`, `indomitable`, `sorcery-points` |
| `resources.ts` | 40: `divination-portent`; 41: `bardic-inspiration`; 42: `college-of-eloquence-infectious-inspiration`; 43: `college-of-creation-mote-of-potential`; 44: `valor-combat-inspiration`; 165: `conjuration`; 166: `conjuration-benign-transposition`; 169: `abjuration`; 201: `psi-warrior-psionic-dice`, `act:psi-warrior-psionic-power#3`; 202: `soulknife-psionic-dice`, `act:soulknife-psionic-power`; 218: `sorcery-points`; 227: `sorcery-points`; 242: `college-of-creation`; 246: `college-of-eloquence`; 262: `cutting-words`; 312: `perfect-self`, `ki`; 313: `superior-inspiration`; 314: `battle-master-relentless`, `superiority-dice`; 315: `arcane-archer-ever-ready-shot`, `arcane-archer-arcane-shot`; 316: `samurai-tireless-spirit`, `samurai-fighting-spirit`; 317: `second-chance`; 335: `college-of-eloquence-universal-speech`; 336: `college-of-creation-performance-of-creation`; 337: `college-of-creation-animating-performance`; 338: `twilight-eyes-of-night`; 339: `glory-living-legend`; 340: `watchers-mortal-bulwark`; 343: `act:psi-warrior-psionic-power#2`, `psi-warrior-psionic-dice`; 344: `act:psi-warrior-telekinetic-adept`, `psi-warrior-psionic-dice`; 345: `act:psi-warrior-bulwark-of-force`, `psi-warrior-psionic-dice`; 346: `act:psi-warrior-telekinetic-master`, `psi-warrior-psionic-dice`; 347: `soulknife-psychic-veil`, `soulknife-psionic-dice`; 348: `soulknife-rend-mind`, `soulknife-psionic-dice`; 349: `aberrant-mind-warping-implosion`, `sorcery-points`; 350: `clockwork-soul-trance-of-order`, `sorcery-points`; 351: `clockwork-soul-clockwork-cavalcade`, `sorcery-points`; 359: `soulknife-psionic-power#2`, `soulknife-psionic-dice`; 360: `whispers`; 391: `whispers` |
| `resourcesBase.ts` | 18: `monster-slayer-hunters-sense`; 19: `act:psi-warrior-bulwark-of-force`; 20: `act:psi-warrior-telekinetic-master`; 24: `channel-divinity`; 25: `channel-divinity-paladin`; 26: `abjuration-arcane-ward`; 27: `war-magic-power-surge`; 28: `act:divine-intervention`; 57: `rage`, `ki`; 58: `superiority-dice`, `psi-warrior-psionic-dice`, `arcane-archer-arcane-shot`; 59: `soulknife-psionic-dice`; 74: `divine-sense`; 82: `psi-warrior-psionic-dice`; 83: `soulknife-psionic-dice` |
| `resourcesHistory.ts` | 27: `breath-weapon`; 31: `act:mystic-arcanum-`; 60: `whispers` |
| `resourcesSlot.ts` | 51: `resource:pact-magic`, `resource:spell-slot` |
| `rest.ts` | 18: `sleep:`; 36: `arcane-recovery`; 37: `act:natural-recovery`; 47: `trance`; 68: `sleep:`; 180: `sorcery-points`; 181: `sorcery-points` |
| `rogueActs.ts` | 21: `sneak-attack`; 22: `steady-aim`; 23: `uncanny-dodge`; 24: `fast-hands`; 25: `cunning-action`; 26: `mastermind-master-of-tactics`; 27: `arcane-trickster-mage-hand-legerdemain`; 28: `scout-sudden-strike`; 29: `swashbuckler-rakish-audacity`; 30: `assassin-assassinate`; 31: `inquisitive-insightful-fighting`; 32: `phantom-wails-from-the-grave`; 33: `phantom-ghost-walk`; 34: `phantom-tokens-of-the-departed`; 35: `soulknife-psychic-blades`; 37: `thiefs-reflexes`; 39: `soulknife-rend-mind`; 40: `soulknife-psychic-veil`; 41: `stroke-of-luck`; 42: `soulknife-psionic-dice` |
| `spellAction.ts` | 24: `sorcery-points`; 25: `metamagic-adept-points`; 46: `magic-missile`, `scorching-ray`, `eldritch-blast`, `bless`; 47: `bane`, `steel-wind-strike`, `chaos-bolt`, `chain-lightning`, `mass-healing-word`, `fire-bolt`, `light`, `aid`, `spiritual-weapon`, `sleep`; 48: `fly`, `hold-person`, `hold-monster`, `invisibility`, `charm-person`, `longstrider`; 127: `empty-body`, `astral-projection`; 128: `ki`; 134: `empty-body`, `astral-projection`; 137: `alchemist-chemical-mastery`; 150: `beast-spells`; 157: `archdruid`; 166: `produce-flame`; 167: `produce-flame`; 175: `hex`; 184: `spiritual-weapon`; 191: `chromatic-orb`; 192: `steel-wind-strike`; 193: `counterspell`; 196: `archdruid`; 203: `alchemist-chemical-mastery`; 206: `empty-body`; 232: `produce-flame`; 240: `produce-flame`; 241: `hex`; 263: `produce-flame`; 349: `hex`, `hunters-mark`; 352: `hunters-mark`; 362: `hunters-mark` |
| `spellcalc.ts` | 7: `eldritch-blast`; 8: `scorching-ray`; 9: `magic-missile`; 10: `flame-strike`; 11: `sleep:`; 12: `prismatic-spray`; 13: `spirit-guardians`; 14: `hunters-mark`; 15: `weird:`; 16: `spike-growth`; 17: `false-life`; 19: `heroes-feast`; 20: `enhance-ability`; 29: `chromatic-orb`, `chaos-bolt`; 30: `chromatic-orb` |
| `spellOrigins.ts` | 8: `aberrant-mind`, `aberrant-mind-psionic-spells`, `divination`, `enchantment`; 9: `clockwork-soul`, `clockwork-soul-clockwork-magic`, `abjuration`, `transmutation`; 14: `aberrant-mind`, `clockwork-soul` |
| `spellPlan.ts` | 82: `bestow-curse`; 86: `hex`, `hunters-mark`; 95: `plant-growth`; 105: `wall-of-fire`; 110: `fog-cloud`; 111: `confusion`, `creation`, `create-or-destroy-water`; 116: `alarm`; 120: `gust-of-wind`, `lightning-bolt`, `tashas-caustic-brew`, `aganazzars-scorcher`, `investiture-of-flame`, `sunbeam:`; 124: `flame-strike`, `ice-storm`, `magic-circle`, `moonbeam:`; 125: `reverse-gravity`, `sleet-storm`, `conjure-volley`, `maelstrom:`, `whirlwind:`; 127: `maelstrom`; 140: `fly`, `mage-armor`, `invisibility`, `greater-invisibility`, `bless`, `haste`, `guidance`; 141: `enhance-ability`, `shield-of-faith`, `protection-from-evil-and-good`, `longstrider`, `darkvision`, `barkskin`, `polymorph`, `freedom-of-movement`; 144: `faithful-hound`, `flame-blade`, `booming-blade`, `green-flame-blade`, `magic-stone`, `storm-sphere`; 145: `wrath-of-nature`, `wall-of-light`, `crown-of-stars`, `blade-of-disaster`, `arcane-hand`, `produce-flame`; 146: `call-lightning`, `sleep`, `false-life`, `magic-missile`, `heat-metal`, `insect-plague`, `sunbeam`; 147: `wall-of-fire`, `wall-of-ice`, `wall-of-thorns`, `wind-wall`, `mind-sliver`, `tashas-mind-whip`, `mind-spike`; 148: `immolation`, `enervation`, `wall-of-light`, `mental-prison`, `life-transference`, `regenerate`; 153: `produce-flame`; 156: `prismatic-spray`, `dimension-door`, `vitriolic-sphere`, `negative-energy-flood`; 165: `ray-of-enfeeblement`; 166: `contagion:`; 167: `plane-shift`; 168: `chaos-bolt`; 169: `flame-strike`; 170: `heroes-feast`; 171: `vitriolic-sphere`; 172: `dispel-magic`; 175: `produce-flame`; 179: `shield`, `mage-armor`, `fly`, `alarm`, `counterspell` |
| `spellselection.ts` | 23: `pact-boon`, `pact-of-the-chain`, `find-familiar`; 33: `illusion`, `minor-illusion`; 111: `eldritch-knight`, `abjuration`, `evocation`, `arcane-trickster`, `enchantment`, `illusion`; 115: `arcane-trickster`, `mage-hand` |
| `supplement.ts` | 118: `shield:`; 120: `fly` |
| `turn.ts` | 10: `blessed-strikes` |
| `vitals.ts` | 73: `hex`; 74: `produce-flame`; 103: `bestow-curse`; 104: `hunters-mark`, `hex`; 134: `invisible`, `empty-body`; 152: `mage-armor`; 161: `invisibility`, `greater-invisibility`, `invisible`; 164: `empty-body`; 175: `psi-warrior-bulwark-of-force`, `astral-self-arms-of-the-astral-self`, `patient-defense`, `bladesinging-bladesong`; 188: `invisible`, `empty-body`; 189: `unconscious`; 207: `empty-body`; 208: `invisible`; 209: `invisible`; 210: `invisible`; 228: `bladesinging-bladesong`; 229: `empty-body`; 231: `invisible`; 253: `shield`; 257: `zealot`; 305: `mage-armor`; 318: `shield`, `shield-of-faith`, `haste`; 333: `fly`, `vengeance-avenging-angel`; 334: `haste`; 338: `steady-aim`; 339: `grappled`, `restrained`, `paralyzed`, `petrified`, `stunned`, `unconscious` |
