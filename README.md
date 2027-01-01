# Стол ГМа для D&D 5e

> **Разработка переехала в [garizs/dnd](https://github.com/garizs/dnd/tree/main/dnd-vtt).** Отсюда по-прежнему скачивают программу и открывают руководство мастера, а код здесь больше не меняется. Какую сборку отдавать, говорит `release.json`.

Программа для очной игры по правилам 2014 года. Мастер ведёт бой за компьютером, карта идёт на телевизор, игроки ходят со своих телефонов. Стол сам бросает, считает и помнит, кто отравлен и сколько осталось ячеек. Всё работает в домашней сети, без облака и без интернета.

**[Скачать для Windows](https://github.com/garizs/dnd-vtt/releases/latest/download/DndVtt-win-x64.zip)** · [Все выпуски](https://github.com/garizs/dnd-vtt/releases) · **[Руководство мастера](https://garizs.github.io/dnd-vtt/)** · [Личный лист игрока](https://garizs.github.io/dnd-sheet/)

## Как это работает вместе

```mermaid
flowchart LR
  subgraph PC[Компьютер мастера]
    S[Стол<br>сервер и кампания]
    GM[Экран мастера]
    TV[Окно для ТВ]
    GM <--> S
    S --> TV
  end
  TV -->|трансляция| SCREEN[Телевизор]
  S <-->|Wi-Fi| PH[Телефоны игроков<br>бой и лист]
  HOME[Личный лист дома] <-->|файл героя| PH
```

- **Сервер** один знает всю игру: кампанию, карту, хиты врагов. Каждому экрану он отправляет только положенное.
- **Экран мастера:** сцены, мобы, бой, сохранения.
- **ТВ** только показывает. Это окно программы, которое передают на телевизор.
- **Телефон** открывает лист и бой по QR, ставить ничего не нужно.
- **Личный лист** живёт в браузере игрока. Герой ездит между домом и столом файлом.

## Три репозитория

| Репозиторий | Что в нём |
| --- | --- |
| [dnd-core](https://github.com/garizs/dnd-core) | Правила, каталог заклинаний и существ, общие компоненты |
| [dnd-sheet](https://github.com/garizs/dnd-sheet) | Лист персонажа |
| **dnd-vtt** | Стол: сервер, экраны, программа для Windows |

## Запустить из исходников

Нужны Node.js 26 и pnpm.

```
pnpm install
pnpm start
```

Команда соберёт экраны, запустит сервер на порту 8080 и напечатает ссылку мастера, она живёт 90 секунд. Новую даёт `M` и Enter. Так стол доступен только на этом компьютере. Чтобы пустить телефоны из своей сети:

```
node packages/server/src/main.ts --lan
```

Порт меняет переменная `PORT`. Кампания лежит в папке `.data`, в Git она не попадает. Запустить вместе со сторожем, как у готовой программы: `node packages/desktop/src/start.mjs --home <папка>`.

## Проверить и собрать

```
pnpm typecheck
pnpm test
pnpm build
```

Одна проверка: `pnpm exec vitest run packages/server/test/schema.test.ts`. Остальное, включая сцены в браузере: [проверки](docs/testing.md). EXE собирается только в Windows: [программа для Windows](tools/windows/README.md).

## Куда смотреть дальше

| Хочу | Документ |
| --- | --- |
| Понять, как устроено | [Архитектура](docs/architecture.md) |
| Узнать, что решено и почему так | [Решения владельца](docs/decisions.md) |
| Сделать экран | [Правила экранов](docs/interface.md) |
| Менять правила стола | [Бой](docs/rules/combat.md), [кампания и отдых](docs/rules/table.md), [подготовка](docs/rules/prep.md), [сетка и высоты](docs/rules/terrain.md), [сохранения](docs/rules/saves.md) |
| Не сломать чужие файлы | [Форматы](docs/formats.md) |
| Выпустить | [Выпуск](docs/release.md) |
| Поправить руководство мастера | Исходники в `docs/gm/src`, сборка `node docs/gm/build.ts` |
| Работать агентом | [CLAUDE.md](CLAUDE.md) |

## Лицензии

Бестиарий и встроенный лист используют материалы SRD 5.1. Имена, типы и размеры существ переведены на русский, материалы листа переведены и адаптированы. Совместимо с пятой редакцией. Перевод бестиария основан на работе [OmnisGM](https://rules.omnisgm.com/), CC BY 4.0.

This work includes material taken from the System Reference Document 5.1 (“SRD 5.1”) by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.
