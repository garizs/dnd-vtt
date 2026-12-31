# Исходники макетов

Макеты собраны на коде листа `dnd-sheet`, коммит `6adf220`: карточки, кости, цены, расчёты и правила хода берутся оттуда. Готовые HTML в репозиторий не попадают: в них арт BG3 и описания из книг.

| Папка | Куда положить в листе | Результат |
| --- | --- | --- |
| `battle-src` | `src/battle/`, кроме `build.mjs` и этого файла | `battle.html` |
| `../gm-src` | `src/gm/` | `gm.html` |
| `../mob-src` | `src/mob/`, `bestiary.mjs` — в `tools/mobile/` | `prep.html` |
| `../tv-src` | `src/tv/` | `tv.html` |
| `../sets-src` | `main.tsx` — в `src/sets/`; `SpellSets.tsx` и `SpellSets.css` — в `src/ui/tabs/`; `spellSets.ts`, `rollBounds.ts` и их тесты — в `src/rules/` | `sets.html` |

1. Сделать worktree `dnd-sheet` на `6adf220` в `D:\DnD\.work`, выполнить `npm ci` и `npm run data`.
2. Применить правки листа: `git apply ../sheet-changes.patch`.
3. Разложить файлы по таблице, `build.mjs` положить как `tools/mobile/battle.mjs`.
4. Собрать: `node tools/mobile/battle.mjs <путь>\battle.html battle`. Второе слово меняется: `gm`, `mob` для `prep.html`, `tv`, `sets`.

Нужны интернет или папка `.bg3-cache`: арт скачивается при сборке.

`bestiary.json` уже лежит в `mob-src`. Пересоздать его: `node tools/mobile/bestiary.mjs`.

Это образцы поведения. В стол они не переносятся целиком: там считает сервер. Что в них упрощено и где они расходятся с книгой: [04-screens.md](../../spec/04-screens.md), [03-rules.md](../../spec/03-rules.md).