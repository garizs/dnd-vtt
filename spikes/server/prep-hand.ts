/** Руки мастера в «Подготовке»: мышь и клавиши на тех же экранах, что у владельца. Команд столу отсюда нет ни одной.
 * Каждое действие ждёт своего следа в том, что стол прислал мастеру: нажатая кнопка ещё не сделанное дело.
 *
 *   openPrep, closePrep                    войти и выйти, страницы «Сцены», «Мои мобы», «Бестиарий»
 *   newScene, openScene, nameScene         сцена из файла карты или без карты
 *   paint, raise, layPlace, light, wall    местность, высота, места, свет, стены и двери
 *   putMob, addWave, tuneMob               кто стоит, кто придёт позже, сторона, «???», хиты
 *   makeMob, editMob                       свой моб с нуля и на основе книжного
 *   look                                   «Глазами игроков»
 * Полка мобов, список сцен, проба, сетка, сложность и окно ТВ: prep-shelf.ts.
 */
import type { Locator, Page } from 'playwright';
import { monsterDetails } from '@vtt/server/srd/catalog.ts';
import { sideNames } from '@vtt/shared/table/footprint.ts';
import type { Cell, Token, View } from '@vtt/shared/table/protocol.ts';
import { find, gridOf } from './find.ts';
import { until, type Screen, type Stand } from './hero-live.ts';

export type Area = readonly [from: Cell, to: Cell];
export type Side = 'party' | 'enemy' | 'neutral';
export const part = (at: Page | Locator, name: string) => at.locator(`[data-part=${name}]`);
export const id = (at: Page | Locator, name: string) => at.locator(`[data-id=${JSON.stringify(name)}]`);

// ── Общие движения ──

/** Число на счётчике: нажать, набрать, Enter. */
export async function number(at: Page | Locator, name: string, value: number) {
  const box = part(at, name).first();
  await part(box, 'number').click();
  await box.locator('input').fill(String(value));
  await box.locator('input').press('Enter');
}
/** То же, когда сама строка и есть счётчик. */
async function count(row: Locator, value: number) {
  await part(row, 'number').first().click();
  await row.locator('input').fill(String(value));
  await row.locator('input').press('Enter');
}
/** Переключатель в нужное положение. */
export async function toggle(at: Page | Locator, name: string, on: boolean) {
  const knob = part(at, name).first();
  if ((await knob.getAttribute('aria-checked') === 'true') !== on) await knob.click();
}
/** Кнопка, которая остаётся нажатой. */
export async function press(button: Locator, on = true) {
  if ((await button.getAttribute('aria-pressed') === 'true') !== on) await button.click();
}
/** Поле карты: настоящее и то, что в редакторе. Точка считается в клетках, доли — внутри клетки. */
async function spot(at: Page | Locator, view: View, { x, y }: Cell) {
  const box = (await find(at, 'next-field').first().locator('> div').first().boundingBox())!, { cols, rows } = gridOf(view);
  return { x: box.x + x * box.width / cols, y: box.y + y * box.height / rows };
}
const middle = ({ x, y }: Cell): Cell => ({ x: x + .5, y: y + .5 });
/** Щелчок в середину клетки. */
export async function clickAt({ page, ear }: Screen, at: Page | Locator, cell: Cell, options: { size?: number; alt?: boolean } = {}) {
  const half = (options.size ?? 1) / 2, { x, y } = await spot(at, ear.view!, { x: cell.x + half, y: cell.y + half });
  // Клетку могла закрыть полоска над выбранной фигурой: мышь попала бы в неё, а не в карту.
  if (!await find(at, 'next-field').first().evaluate((node, [x, y]) => node.contains(node.ownerDocument.elementFromPoint(x!, y!)), [x, y])) throw Error(`Клетка ${cell.x}:${cell.y} закрыта панелью`);
  await page.mouse.move(x, y);
  if (options.alt) await page.keyboard.down('Alt');
  await page.mouse.click(x, y);
  if (options.alt) await page.keyboard.up('Alt');
}
/** Протянуть от точки до точки. */
export async function pull({ page, ear }: Screen, at: Locator, from: Cell, to: Cell) {
  const [a, b] = [await spot(at, ear.view!, from), await spot(at, ear.view!, to)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 4; i++) await page.mouse.move(a.x + (b.x - a.x) * i / 4 + (i < 4 ? 1 : 0), a.y + (b.y - a.y) * i / 4);
  await page.mouse.up();
}

// ── Подготовка ──

export type PrepPage = 'scenes' | 'mobs' | 'bestiary';
/** Из-за стола в подготовку, на нужную страницу. */
export async function openPrep({ gm: { page } }: Stand, to: PrepPage = 'scenes') {
  const prep = find(page, 'prep-screen');
  if (!await prep.isVisible()) await find(page, 'prep-open').first().click();
  await prep.waitFor();
  // Из редактора сцены и моба «Назад» ведёт к спискам: вкладки есть только там.
  const tab = id(prep.getByRole('tablist').first(), to), back = part(prep, 'back').first();
  await tab.or(back).first().waitFor();
  if (!await tab.isVisible()) await back.click();
  await tab.click();
  await find(page, 'prep-screen', { page: to }).waitFor();
}
export async function closePrep({ gm: { page } }: Stand) {
  if (!await find(page, 'prep-screen').isVisible()) return;
  const close = find(page, 'prep-close'), back = part(find(page, 'prep-screen'), 'back').first();
  await close.or(back).first().waitFor();
  if (!await close.isVisible()) await back.click();
  await close.click();
  await find(page, 'prep-screen').waitFor({ state: 'detached' });
}
export const editor = ({ gm }: Stand) => find(gm.page, 'prep-editor');
/** Правка ушла столу и он её принял. */
export async function kept(stand: Stand, what: string, done: (view: View) => unknown) {
  const { gm } = stand, said = part(editor(stand), 'saved');
  await until(what, async () => await said.count() === 0 && done(gm.ear.view!), 8000).catch(async error => {
    const notice = await gm.page.getByRole('alert').first().innerText({ timeout: 300 }).catch(() => '');
    throw Error((error as Error).message + (notice ? ': ' + notice : '') + '. Стол: ' + gm.ear.said + ' на ' + gm.ear.sent);
  });
}

export interface MapFile { name: string; mimeType: string; buffer: Buffer }
/** «Новая сцена»: файл карты или «Без карты». Возвращает её номер, редактор открыт. */
export async function newScene(stand: Stand, name: string, map?: MapFile) {
  const { gm } = stand, { page } = gm;
  await openPrep(stand);
  const known = new Set(gm.ear.view!.locations?.map(one => one.id));
  await find(page, 'prep-new-scene').click();
  const prep = find(page, 'prep-screen');
  if (map) await part(prep, 'file').locator('input[type=file]').setInputFiles(map);
  else await id(prep, 'none').click();
  await editor(stand).waitFor();
  const made = await until('сцена заведена', () => gm.ear.view!.locations?.find(one => !known.has(one.id))?.id);
  await until('сцена открыта у мастера', () => gm.ear.view!.locationId === made);
  await find(editor(stand), 'next-field').waitFor();
  await nameScene(stand, name);
  return made;
}
export async function nameScene(stand: Stand, name: string) {
  const field = editor(stand).getByRole('textbox').first();
  await field.fill(name);
  await field.press('Enter');
  await until('сцена названа', () => stand.gm.ear.view!.locationName === name);
}
/** Карточка сцены в списке. */
export const sceneCard = (stand: Stand, name: string) => {
  const known = stand.gm.ear.view!.locations?.find(one => one.name === name);
  if (!known) throw Error(`Сцены «${name}» в подготовке нет`);
  return find(stand.gm.page, 'prep-scene', { id: known.id });
};
export async function openScene(stand: Stand, name: string) {
  const { gm } = stand;
  if (gm.ear.view!.locationName === name && await editor(stand).isVisible()) return;
  await openPrep(stand);
  await part(sceneCard(stand, name), 'open').click();
  await editor(stand).waitFor();
  await until('сцена открыта у мастера', () => gm.ear.view!.locationName === name);
  await find(editor(stand), 'next-field').waitFor();
}
/** «Показать» или «Начать» у карточки. Вопрос перед этим мастер читает и соглашается. */
export async function leadTo(stand: Stand, name: string, way: 'show' | 'start') {
  const { gm: { page } } = stand;
  await openPrep(stand);
  await part(sceneCard(stand, name), way).click();
  const sure = part(page, 'lead-yes'), prep = find(page, 'prep-screen');
  await until('сцена выбрана', async () => await sure.isVisible() || !await prep.isVisible());
  if (await sure.isVisible()) await sure.click();
  await prep.waitFor({ state: 'detached' });
}

// ── Инструменты сцены ──

type Tool = 'wall' | 'door' | 'rough' | 'height' | 'fog' | 'entry' | 'cover' | 'light' | 'places' | 'marks' | 'about' | 'ruler' | 'erase' | 'grid';
/** Взять инструмент на рейке. null — снова двигать фигуры. */
export async function take(stand: Stand, tool: Tool | null) {
  await dropBrush(stand);
  await press(id(part(editor(stand), 'tools'), tool ?? 'move'));
}
const pressed = (at: Locator, name: string) => press(id(at, name).first());
/** Закрасить клетки: трудная местность, зона входа, укрытие, туман. fog: true открывает, false закрывает. */
export async function paint(stand: Stand, layer: 'rough' | 'entry' | 'cover' | 'fog', area: Area | 'all', on = true) {
  const { gm } = stand;
  await take(stand, layer);
  const panel = part(editor(stand), layer).first(), was = trace(gm.ear.view!, layer);
  await panel.waitFor();
  if (area === 'all') await id(part(panel, 'all'), on ? 'open' : 'close').click();
  else {
    await part(panel, 'mode').getByRole('button').nth(on ? 0 : 1).click();
    await pressed(panel, 'rect');
    await pull(gm, editor(stand), middle(area[0]), middle(area[1]));
  }
  await kept(stand, 'закрашено: ' + layer, view => trace(view, layer) !== was);
}
const trace = (view: View, layer: 'rough' | 'entry' | 'cover' | 'fog') => JSON.stringify(
  layer === 'rough' ? [view.ground, view.terrain] : layer === 'entry' ? view.entry : layer === 'cover' ? view.cover : view.fog);

export type Edge = 'ledge' | 'steep' | 'gentle' | 'stairs' | 'pass' | 'clear';
/** Поднять прямоугольник на столько футов. */
export async function raise(stand: Stand, [from, to]: Area, feet: number, edge: Edge = 'ledge') {
  const { gm } = stand;
  await take(stand, 'height');
  const panel = part(editor(stand), 'height'), was = JSON.stringify(gm.ear.view!.terrain?.relief);
  await pressed(panel, 'rect');
  await number(panel, 'level', feet);
  await pressed(part(panel, 'edges'), edge);
  await pull(gm, editor(stand), middle(from), middle(to));
  await agree(panel);
  await kept(stand, `высота ${feet} футов`, view => JSON.stringify(view.terrain?.relief) !== was);
}
/** Край между клетками: лестница, подъём, проход. Линия идёт по границе клеток. */
export async function edgeAlong(stand: Stand, [from, to]: Area, edge: Edge) {
  const { gm } = stand;
  await take(stand, 'height');
  const panel = part(editor(stand), 'height'), was = JSON.stringify(gm.ear.view!.terrain?.relief);
  await pressed(panel, 'edge');
  await pressed(part(panel, 'edges'), edge);
  await pull(gm, editor(stand), from, to);
  await agree(panel);
  await kept(stand, 'край: ' + edge, view => JSON.stringify(view.terrain?.relief) !== was);
}
/** Высота спрашивает, если вместе с правкой что-то пропадёт. */
async function agree(panel: Locator) {
  const yes = part(part(panel, 'ask'), 'yes');
  if (await yes.isVisible()) await yes.click();
}

export interface OwnPlace { name: string; damage?: string; type?: string; condition?: string; difficult?: true; heavy?: true; closed?: true; trap?: true; height?: number; /** Рисунок, если не тот, что подставит стол. */ art?: string }
/** «Своё» место: форма в списке мест. Остаётся там для других сцен. */
export async function makePlace(stand: Stand, place: OwnPlace) {
  await take(stand, 'places');
  const list = part(editor(stand), 'places').last(), form = part(list, 'place-form');
  await part(list, 'place-new').click();
  await form.getByRole('textbox', { name: 'Название' }).fill(place.name);
  if (place.damage) {
    await form.getByRole('textbox', { name: 'Урон' }).fill(place.damage);
    if (place.type) await press(id(form, place.type).first());
  }
  if (place.condition) await form.getByRole('combobox', { name: 'Состояние, пока внутри' }).selectOption(place.condition);
  for (const flag of ['trap', 'difficult', 'heavy', 'closed'] as const) if (place[flag]) await toggle(form, flag, true);
  if (place.height !== undefined) await number(form, 'height', place.height);
  if (place.art) await id(form, place.art).click();
  await part(form, 'place-save').click();
  await form.waitFor({ state: 'detached' });
}
/** Нарисовать место прямоугольником. what — заготовка стола или имя своего. */
export async function layPlace(stand: Stand, what: string, [from, to]: Area, secret = false) {
  const { gm } = stand;
  await take(stand, 'places');
  const list = part(editor(stand), 'places').last(), tile = id(list, what).or(id(list, 'own:' + what)).first(), before = JSON.stringify(gm.ear.view!.field ?? []);
  await tile.waitFor({ timeout: 4000 }).catch(() => { throw Error(`Места «${what}» в списке нет`); });
  await press(tile);
  await list.getByRole('button', { name: 'Прямоугольник', exact: true }).click();
  await toggle(list, 'secret', secret);
  await pull(gm, editor(stand), middle(from), middle(to));
  await kept(stand, 'место на карте: ' + what, view => JSON.stringify(view.field ?? []) !== before);
}

/** Кнопка ищется по своему слову: вариантов на экране может прибавиться, и порядок у них свой. */
const ambients = { sun: 'Солнце', bright: 'Светло', dim: 'Сумерки', dark: 'Темно' } as const;
export type Ambient = keyof typeof ambients;
export interface Lamp { at: Cell; bright?: number; dim?: number; /** Солнечный: вампир на нём горит. */ sun?: true }
export async function light(stand: Stand, ambient: Ambient | undefined, lamps: readonly Lamp[] = []) {
  const { gm } = stand;
  await take(stand, 'light');
  const panel = part(editor(stand), 'light').last();
  if (ambient && (gm.ear.view!.lighting?.ambient ?? 'bright') !== ambient) {
    await part(panel, 'ambient').getByRole('button', { name: ambients[ambient], exact: true }).click();
    await kept(stand, 'свет сцены: ' + ambient, view => (view.lighting?.ambient ?? 'bright') === ambient);
  }
  for (const { at, bright, dim, sun } of lamps) {
    const count = gm.ear.view!.lighting?.sources.length ?? 0;
    if (dim !== undefined) await number(panel, 'dim', dim);
    if (bright !== undefined) await number(panel, 'bright', bright);
    await toggle(panel, 'sun', !!sun);
    await clickAt(gm, editor(stand), at);
    await kept(stand, 'источник света', view => (view.lighting?.sources.length ?? 0) > count);
    await gm.page.keyboard.press('Escape');
  }
}
/** Стена, дверь или окно от угла до угла. */
export async function wall(stand: Stand, [from, to]: Area, kind: 'wall' | 'door' | 'window' = 'wall', secret = false) {
  const { gm } = stand;
  await take(stand, kind === 'door' ? 'door' : 'wall');
  const panel = part(editor(stand), 'walls'), was = JSON.stringify(gm.ear.view!.terrain);
  if (kind === 'window') await pressed(panel, 'window');
  if (kind === 'door') await toggle(panel, 'secret', secret);
  await pull(gm, editor(stand), from, to);
  await kept(stand, 'стена: ' + kind, view => JSON.stringify(view.terrain) !== was);
}

// ── Кто стоит ──

export interface How {
  side?: Side; hidden?: boolean; /** «???» и без портрета. */ unknown?: boolean; /** Номер волны с единицы. */ wave?: number; /** Сколько за раз. */ count?: number;
  /** Имя на столе. */ name?: string; /** Клеток в ширину: щелчок идёт в середину фигуры. */ size?: number;
}
const spans: Readonly<Record<string, number>> = { large: 2, huge: 3, gargantuan: 4 };
/** Сколько клеток в ширину займёт моб: мышь ставит его за середину. */
export const wideOf = (kind: string, own: readonly OwnMob[] = []) => {
  const mine = own.find(({ name }) => name === kind);
  return spans[mine?.size ?? monsterDetails(mine?.from ?? kind)?.mob.creature?.size ?? ''] ?? 1;
};
/** Все, кто есть в сцене, и те, кто придёт с волной. */
export const everyone = (view: View): Token[] => [...view.tokens, ...view.waves?.flatMap(({ tokens }) => tokens) ?? []];
/** Кисть с мобом кладут обратно, иначе она займёт карту. */
export async function dropBrush(stand: Stand) {
  const held = editor(stand).locator('[data-part=take][aria-pressed=true]');
  if (await held.count()) await held.first().click();
}
/** Список мобов: он закрыт, пока в руке инструмент или настройка фигуры. */
async function palette(stand: Stand) {
  const { page } = stand.gm, list = part(editor(stand), 'mobs');
  if (!await list.isVisible()) await press(id(part(editor(stand), 'tools'), 'move'));
  if (!await list.isVisible()) await page.keyboard.press('Escape');
  await list.waitFor();
  return list;
}
/** Поставить моба на клетку: из своих по имени или из бестиария по его слову в книге. */
export async function putMob(stand: Stand, mob: string, at: Cell, how: How = {}) {
  const { gm } = stand, { side, hidden = false, unknown = false, wave, count = 1, name, size = 1 } = how;
  await openTab(stand, wave);
  const list = await palette(stand);
  await toggle(list, 'add-hidden', hidden);
  await toggle(list, 'add-unknown', unknown);
  if (await part(part(list, 'add-count'), 'number').innerText() !== String(count)) await number(list, 'add-count', count);
  const book = monsterDetails(mob)?.mob.name;
  await part(list, 'find').fill(book ?? mob);
  const grab = book ? part(id(list, mob), 'take') : list.locator(`[data-part=take][data-hint=${JSON.stringify(mob)}]`).first();
  await grab.waitFor({ timeout: 6000 }).catch(() => { throw Error(`Моба «${mob}» в списке нет`); });
  await press(grab);
  const known = new Set(everyone(gm.ear.view!).map(one => one.id)), fresh = () => everyone(gm.ear.view!).filter(one => !known.has(one.id));
  await clickAt(gm, editor(stand), at, { size });
  await kept(stand, `${mob} на карте`, () => fresh().length >= count);
  await dropBrush(stand);
  const made = fresh();
  if (side || name) for (const one of made) await tuneMob(stand, one.id, { ...(side && { side }), ...(name && { name }) });
  return made.map(one => one.id);
}
/** Вкладка тех, кто стоит сразу, или волны с этим номером. */
async function openTab(stand: Stand, wave?: number) {
  const tab = id(editor(stand).getByRole('tablist'), wave === undefined ? 'now' : waveOf(stand, wave));
  await palette(stand);
  if (await tab.count() && await tab.first().getAttribute('aria-selected') !== 'true') await tab.first().click();
}
const waveOf = ({ gm }: Stand, n: number) => {
  const found = gm.ear.view!.waves?.find(({ number }) => number === n);
  if (!found) throw Error(`Волны ${n} в сцене нет`);
  return found.id;
};
/** Новая волна: в круг с этим номером или по кнопке мастера. */
export async function addWave(stand: Stand, round: number | null) {
  const { gm } = stand, was = gm.ear.view!.waves?.length ?? 0;
  const list = await palette(stand), tabs = list.getByRole('tablist');
  await tabs.locator('xpath=..').locator('[data-part=add]').click();
  await kept(stand, 'волна заведена', view => (view.waves?.length ?? 0) > was);
  const made = gm.ear.view!.waves!.at(-1)!;
  await openTab(stand, made.number);
  if (round === null ? made.round !== null : made.round !== round) {
    const when = part(list, 'when');
    await when.getByRole('button').nth(round === null ? 0 : 1).click();
    await kept(stand, 'когда придёт волна', view => round === null ? view.waves!.at(-1)!.round === null : view.waves!.at(-1)!.round !== null);
    if (round !== null && gm.ear.view!.waves!.at(-1)!.round !== round) await number(list, 'round', round);
  }
  await kept(stand, 'волна назначена', view => view.waves!.at(-1)!.round === round);
  return made.number;
}
/** Выбрать фигуру на карте редактора щелчком. */
export async function pickMob(stand: Stand, who: string) {
  const { gm } = stand, waves = gm.ear.view!.waves ?? [], token = everyone(gm.ear.view!).find(one => one.id === who || one.name === who);
  if (!token) throw Error(`«${who}» в этой сцене не стоит`);
  await dropBrush(stand);
  await openTab(stand, waves.find(({ tokens }) => tokens.some(one => one.id === token.id))?.number);
  const figure = editor(stand).locator(`[data-token="${token.id}"]`), bar = part(editor(stand), 'tune');
  await figure.waitFor();
  const box = (await figure.boundingBox())!;
  await gm.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await bar.waitFor();
  return token;
}
/** Панель фигуры: сторона, имя, «???», хиты. */
export async function tuneMob(stand: Stand, who: string, change: { side?: Side; name?: string; unknown?: boolean; hp?: number }) {
  const token = await pickMob(stand, who), now = () => everyone(stand.gm.ear.view!).find(one => one.id === token.id)!;
  await press(part(editor(stand), 'tune').first());
  const panel = part(editor(stand), 'figure');
  await panel.waitFor();
  const { side, name, unknown, hp } = change;
  if (side) {
    await part(panel, 'side').getByRole('button', { name: sideNames[side], exact: true }).click();
    await kept(stand, `сторона: ${side}`, () => now().figure?.side === side);
  }
  if (name) {
    await part(panel, 'name').fill(name);
    await part(panel, 'name').press('Enter');
    await kept(stand, 'имя на столе', () => now().name === name);
  }
  if (unknown !== undefined) { await toggle(panel, 'unknown', unknown); await kept(stand, '«???»', () => (now().reveal?.name === false) === unknown); }
  if (hp !== undefined) { await number(panel, 'max', hp); await kept(stand, 'хиты', () => now().health?.max === hp); }
  await part(panel, 'close').first().click();
  await panel.waitFor({ state: 'detached' });
}
/** Как подписаны фигуры на этой карте: имя с номером, сторона, состояния. */
export const called = (at: Locator) => part(at, 'token-body').evaluateAll(list => list.map(el => el.getAttribute('aria-label') ?? ''));
/** G: сцена глазами игроков. Кадр ТВ живёт в своём окне внутри страницы, read получает то, что в нём нарисовано. */
export async function look(stand: Stand, read: (eyes: Locator) => Promise<void>, fogged = false) {
  const { page } = stand.gm, eyes = find(page, 'prep-eyes');
  await dropBrush(stand);
  await part(editor(stand), 'eyes').click();
  const frame = eyes.frameLocator('iframe').locator('body');
  // Пустой кадр тоже ничего не выдаёт: ждём карту, а если она не вся под туманом, то и фигуры на ней.
  await find(frame, 'next-field').waitFor();
  if (!fogged) await part(frame, 'token-body').first().waitFor();
  await read(frame);
  await part(editor(stand), 'eyes').click();
  await eyes.waitFor({ state: 'detached' });
}

// ── Свой моб ──

type Dice = readonly [n: number, d: number, type?: string, plus?: number];
export interface Act {
  /** Заготовка нового действия, иначе правка готового с этим именем. */ kit?: 'strike' | 'shot' | 'dagger' | 'breath' | 'burst' | 'curse'; name: string;
  price?: 'action' | 'bonus' | 'reaction' | 'free' | 'legendary'; /** Сколько легендарных действий стоит. */ worth?: number; limit?: { recharge: number } | { day: number } | 'none';
  aim?: { shape?: 'one' | 'cone' | 'line' | 'sphere' | 'cube' | 'cylinder' | 'self'; reach?: number; long?: number; size?: number };
  check?: { kind?: 'attack' | 'save' | 'auto'; mode?: 'melee' | 'ranged'; versus?: string; number?: number };
  /** Все части урона по порядку. */ damage?: readonly Dice[]; /** Ещё одна часть к тем, что есть. */ more?: Dice;
  status?: { id: string; resist?: string; term?: 'turn' | 'source' | 'save' | 'minute' | 'stay' }; /** Раз в мультиатаке. */ times?: number;
}
export interface OwnMob {
  name: string; /** Слово книжного моба, на основе которого он сделан. */ from?: string;
  ac?: number; hp?: number; size?: string; type?: string; scores?: Record<string, number>; saves?: readonly string[]; skills?: readonly string[];
  guards?: Record<string, 'resist' | 'immune' | 'weak'>; sturdy?: readonly string[]; note?: string; acts?: readonly Act[];
  /** Прочие скорости и чувства, футы. */ speeds?: Record<string, number>; senses?: Record<string, number>;
  /** Особенности: число ставится на счётчик, true только включает, false убирает. */ traits?: Record<string, number | boolean>;
  /** Заклинания по слову каталога: за ячейку, столько раз в день или сколько угодно. */ spells?: readonly { id: string; pay?: 'slot' | 'none' | { day: number } }[];
  /** Действия, которые убрать. */ drop?: readonly string[]; caster?: string; /** Ячейки по кругам. */ slots?: Record<number, number>; /** Портрет файлом. */ photo?: MapFile;
}
export const sheetOf = ({ gm }: Stand) => find(gm.page, 'prep-mob-editor');
export const mobKept = (stand: Stand) => until('моб сохранён', async () => await part(sheetOf(stand), 'saved').first().getAttribute('data-state') === 'ok');
/** С этим действием стол заводит моба с нуля. */
export const blankAct = 'Удар';
/** Свой моб с нуля или на основе книжного. Редактор остаётся открытым. */
export async function makeMob(stand: Stand, mob: OwnMob) {
  const { page } = stand.gm;
  await openPrep(stand, mob.from ? 'bestiary' : 'mobs');
  if (mob.from) {
    await find(page, 'prep-search').fill(monsterDetails(mob.from)?.mob.name ?? mob.from);
    await id(find(page, 'prep-screen'), mob.from).first().getByRole('button').first().click();
    await find(page, 'prep-derive').first().click();
  } else await find(page, 'prep-new-mob').click();
  await sheetOf(stand).waitFor();
  await part(sheetOf(stand), 'name').first().waitFor();
  // У моба с нуля уже есть обычный удар. Своим действиям он мешает: остался бы на панели боя лишним.
  await editMob(stand, !mob.from && mob.acts?.length ? { ...mob, drop: [blankAct] } : mob);
}
/** Правки открытого моба. */
export async function editMob(stand: Stand, mob: OwnMob) {
  const { page } = stand.gm, box = sheetOf(stand), acts = part(box, 'acts');
  await part(box, 'name').first().fill(mob.name);
  for (const [who, score] of Object.entries(mob.scores ?? {})) await count(id(box, who).first(), score);
  for (const key of ['ac', 'hp'] as const) if (mob[key] !== undefined) await number(box, key, mob[key]);
  if (mob.size) await press(id(part(box, 'size').first(), mob.size));
  if (mob.type) await part(box, 'type').first().selectOption(mob.type);
  for (const save of mob.saves ?? []) await press(part(id(box, save).first(), 'save'));
  for (const skill of mob.skills ?? []) { await part(part(box, 'skill'), 'add').click(); await id(part(box, 'skill'), skill).click(); }
  for (const [type, how] of Object.entries(mob.guards ?? {})) {
    const mark = id(part(box, 'guards'), type);
    for (let n = 0; n < 4 && await mark.getAttribute('data-how') !== how; n++) await mark.click();
  }
  for (const one of mob.sturdy ?? []) await press(id(part(box, 'sturdy'), one));
  for (const [set, list] of [['speed', mob.speeds], ['sense', mob.senses]] as const) for (const [name, feet] of Object.entries(list ?? {})) {
    const own = part(box, set).first(), row = id(own, name).first();
    if (!await row.count()) { await part(own, 'add').click(); await id(own, name).last().click(); }
    await count(row, feet);
  }
  for (const [name, how] of Object.entries(mob.traits ?? {})) {
    const row = id(part(box, 'traits'), name);
    await press(row.getByRole('button').first(), how !== false);
    if (typeof how === 'number') await count(row, how);
  }
  if (mob.photo) {
    await part(box, 'portrait').click();
    await part(box, 'image').setInputFiles(mob.photo);
    await part(box, 'portrait').locator('img').waitFor();
  }
  for (const spell of mob.spells ?? []) await addSpell(stand, spell);
  const magic = part(acts, 'magic');
  if (mob.caster) await part(magic, 'caster').selectOption(mob.caster);
  for (const [circle, slots] of Object.entries(mob.slots ?? {})) await count(id(magic, circle), slots);
  for (const name of mob.drop ?? []) {
    await chip(acts, name).click();
    await part(part(acts, 'composer'), 'remove').first().click();
  }
  for (const act of mob.acts ?? []) await compose(acts, act);
  if (mob.note) await part(box, 'note').first().fill(mob.note);
  // Имя, введённое последним, уходит вместе с фокусом.
  await stand.gm.page.keyboard.press('Tab');
  await mobKept(stand);
}
/** Заклинание из каталога становится действием моба. */
async function addSpell(stand: Stand, { id: spell, pay = 'slot' }: NonNullable<OwnMob['spells']>[number]) {
  const { page } = stand.gm, tray = part(sheetOf(stand), 'acts').locator('> div').first(), list = find(page, 'prep-spells');
  await part(tray, 'add').click();
  await id(tray, 'spell').last().click();
  await list.waitFor();
  await press(id(list, typeof pay === 'object' ? 'day' : pay));
  if (typeof pay === 'object') {
    // Первое поле окна — поиск.
    await part(list, 'number').click();
    await list.locator('input').last().fill(String(pay.day));
    await list.locator('input').last().press('Enter');
  }
  await id(list, spell).click();
  await list.waitFor({ state: 'detached' });
}
const nameless = 'Без имени';
const chip = (acts: Locator, name: string) => acts.locator('> div').first().getByRole('button', { name: new RegExp('^' + name) }).first();
async function compose(acts: Locator, act: Act) {
  const tray = acts.locator('> div').first(), form = part(acts, 'composer'), at = (row: string) => form.locator(`[data-part=${row}][role=group]`);
  if (act.kit) { await part(tray, 'add').click(); await id(tray, act.kit).last().click(); await part(form, 'name').fill(act.name || nameless); }
  else await chip(acts, act.name).click();
  if (act.price) await press(id(at('price'), act.price));
  if (act.worth !== undefined) await number(at('price'), 'legendary', act.worth);
  if (act.limit) {
    const kind = act.limit === 'none' ? 'none' : 'day' in act.limit ? 'day' : 'recharge';
    await press(id(at('price'), kind));
    if (act.limit !== 'none') await number(at('price'), 'count', 'day' in act.limit ? act.limit.day : act.limit.recharge);
  }
  if (act.aim?.shape) await press(id(at('aim'), act.aim.shape));
  if (act.check?.kind) await press(id(at('check'), act.check.kind));
  if (act.check?.mode) await press(id(at('check'), act.check.mode));
  for (const key of ['reach', 'long', 'size'] as const) if (act.aim?.[key] !== undefined) await number(at('aim'), key, act.aim[key]);
  if (act.check?.versus) await part(at('check'), 'versus').selectOption(act.check.versus);
  if (act.check?.number !== undefined) await number(at('check'), 'number', act.check.number);
  const rows = part(at('damage'), 'n'), hurt = act.damage ?? [], lay = async (n: number, [count, d, type, plus]: Dice) => {
    const one = at('damage').getByRole('group').filter({ has: form.page().locator('[data-part=die]') }).nth(n);
    await number(one, 'n', count);
    for (let i = 0; i < 9 && !new RegExp('\\D?' + d + '$').test((await part(one, 'die').innerText()).trim()); i++) await part(one, 'die').click();
    if (plus !== undefined) await number(one, 'plus', plus);
    if (type) { await part(one, 'type').click(); await id(one, 'damage:' + type).click(); }
  };
  if (act.damage) while (await rows.count() > hurt.length) await part(at('damage'), 'remove').last().click();
  for (const [n, dice] of hurt.entries()) { if (n >= await rows.count()) await part(at('damage'), 'add').click(); await lay(n, dice); }
  if (act.more) { const n = await rows.count(); await part(at('damage'), 'add').click(); await lay(n, act.more); }
  if (act.status) {
    await press(id(at('status'), act.status.id));
    if (act.status.resist !== undefined) await part(at('status'), 'resist').selectOption(act.status.resist);
    if (act.status.term) await press(id(at('status'), act.status.term));
  }
  if (act.times !== undefined) {
    const own = tray.locator('> div').filter({ has: tray.page().getByRole('button', { name: new RegExp('^' + act.name) }) }).first(), times = part(own, 'multi');
    for (let n = 0; n < 5 && (await times.innerText()).trim() !== '×' + act.times; n++) await times.click();
  }
}
