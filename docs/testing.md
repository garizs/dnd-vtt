# Проверки

## Что запускать

| Команда | Что проверяет | Сколько идёт |
| --- | --- | --- |
| `pnpm typecheck` | Типы всех пакетов | секунды |
| `pnpm lint:i18n` | Русские строки экранов обёрнуты в `msg` | секунды |
| `pnpm exec vitest run <файл>` | Один файл проверок | секунды |
| `pnpm exec vitest run <файл> -t "слово"` | Одна проверка по имени | секунды |
| `pnpm test` | Всё без браузера | минуты |
| `pnpm build` | Сборка экранов и распаковка листа | минуты |

После правки запускайте то, что она задела. Полный набор — перед выпуском.

## Где какие проверки

| Папка | Что там |
| --- | --- |
| [`packages/server/test`](../packages/server/test) | Настоящий стол в памяти: команды, права, трафик, сохранения |
| `packages/*/src/*.test.ts` | Рядом с кодом, который проверяют |
| [`packages/desktop/src`](../packages/desktop/src) | Сторож, порты, копии, починка |
| [`spikes/server`](../spikes/server) | Сцены в браузере и их помощники |

Удобные заготовки: [`table-fixture.ts`](../packages/server/test/table-fixture.ts) поднимает стол с мастером, игроками и ТВ, [`battle-fixture.ts`](../packages/server/test/battle-fixture.ts) сразу ставит их в бой.

**Проверки-сторожа.** Они ловят не одну ошибку, а целый вид:

| Проверка | Что не даст сделать |
| --- | --- |
| [`secrets.test.ts`](../packages/server/test/secrets.test.ts) | Отправить игрокам или на ТВ числа врага, дневник, скрытую фигуру |
| [`no-names.test.ts`](../packages/server/test/no-names.test.ts) | Завести условие по имени заклинания или умения |
| [`schema.test.ts`](../packages/server/test/schema.test.ts), [`archive.test.ts`](../packages/server/test/archive.test.ts) | Забыть поле в ZIP или копии |
| [`examples.test.ts`](../packages/server/test/examples.test.ts) | Посчитать не так, как лист и Core: общие примеры лежат в Core |
| [`every-spell.test.ts`](../packages/server/test/every-spell.test.ts) | Сломать какое-нибудь заклинание каталога на столе |
| [`scenario-rules.test.ts`](../spikes/server/scenario-rules.test.ts) | Привязать сцену к классу или видимому тексту |

**Как писать.** Правило проверяется без браузера: заданные грани, вход, ожидаемый итог, страница книги в комментарии. Ошибка из живой игры сначала становится такой проверкой, потом чинится. Имена элементов для сцен берут из списка [`test-ids.ts`](../packages/shared/src/table/test-ids.ts), не из подписей.

## Сцены в браузере

Сцена поднимает настоящий сервер, открывает мастера, телефоны и ТВ в Chromium и играет руками. Нужны собранные экраны и браузер:

```
pnpm --filter @vtt/spikes exec playwright install chromium
pnpm build
node spikes/server/repeat-e2e.ts
```

| Сцена | Что показывает |
| --- | --- |
| [`repeat-e2e.ts`](../spikes/server/repeat-e2e.ts) | Обрыв посреди команды, герой на нуле хитов |
| [`sheet-art-e2e.ts`](../spikes/server/sheet-art-e2e.ts) | Лист за столом без интернета: все рисунки на месте |
| [`windows-e2e.ts`](../spikes/server/windows-e2e.ts) | Та же программа, что для Windows, собранная под Linux, и её проверка в браузере |
| [`lobby-e2e.ts`](../spikes/server/lobby-e2e.ts) | Все пути войти в кампанию |
| `battle-*.ts`, `hero-live*.ts` | Бой и жизнь героя между боем и листом |
| `look*.ts` | Снимки экранов «было» и «стало» |

Первые три обязательно пройти у себя до отправки в `main`: их же играет GitHub. Там машина медленнее, поэтому сцена ждёт состояния экрана, а не времени.

Посмотреть стол руками с готовым боем: `node spikes/server/first-fight.ts --fight`. Ctrl+C убирает за собой всё.

## Проверка устройств

`pnpm lab` открывает отдельный стенд: связь, установка на телефон, тайлы, поиск сетки. Для HTTPS нужен свой сертификат: `pnpm --filter @vtt/spikes cert`. В стол стенд не входит.

## Другие проверки

- **Падения:** `node tools/saves/kill.mjs` убивает программу в случайных местах боя и сверяет, что продолжение цело. Только Linux, идёт минуты.
- **Дорога героя:** `node tools/sheet/hero-road.mjs` проводит героя из дома за стол и обратно без браузера. Рядом нужна папка `dnd-sheet`.
- **Программа для Windows:** [проверки EXE](../tools/windows/README.md#сборка-и-проверка).

## Что делает GitHub

[`ci.yml`](../.github/workflows/ci.yml) на каждый пуш и запрос на слияние запускает типы, строки, все проверки, упаковку клиента, сборку и две сцены: `repeat-e2e` и `sheet-art-e2e`. На `main` рядом собирается и проверяется программа для Windows, и если всё прошло, выходит [выпуск](release.md).
