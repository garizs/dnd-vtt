/** Общая сцена большого боя. Игроки жмут кнопки на своих телефонах, мастер ходит за врагов на своём экране.
 * Сценарий говорит только, кто и чем бьёт: карточки, цели и вопросы берутся с экранов, числа с сервера. */
import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright';
import sharp from 'sharp';
import { monsterDetails } from '../../packages/server/src/srd/catalog.ts';
import { span } from '@vtt/shared/table/footprint.ts';
import { lineOfSight } from '@vtt/shared/table/effect-path.ts';
import { planMove } from '@vtt/shared/table/movement.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { conditionsOf, incapacitated } from '@vtt/shared/table/movement-speed.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import type { BattleCard } from '@vtt/shared/table/battle.ts';
import type { Prompt } from '@vtt/shared/table/prompts.ts';
import type { CombatResult, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import type { LogEntry } from '@vtt/shared/table/game-log.ts';
import type { Cell, Token, View } from '@vtt/shared/table/protocol.ts';
import { asGm, callToFight, curtain, endFight, enterMap, joinByFile, makeCampaign, makeHero, makeLocation, openGuest, openHome, openPhone, shot, takeToGame,
  tapCell, turnPhone, until, ShortDone, type Phone, type Place, type Stand } from './hero-live.ts';
import { gridOf } from './find.ts';
import { dice as faces, throwDie } from './hero-live-dice.ts';
import type { LiveHero } from './hero-live-heroes.ts';
import { battle, said } from './hud.ts';
import { wideOf } from './prep-hand.ts';
import { heroBadge } from './sheet-page.ts';

// ── Герои ──

const dice: Record<string, number> = { barbarian: 12, fighter: 10, paladin: 10, ranger: 10, sorcerer: 6, wizard: 6 };
type Rank = readonly [classId: string, subclassId: string | null, level: number];
interface Making {
  base?: Record<string, number>; asi?: Record<string, number>; race?: string; items?: readonly (string | object)[];
  /** Известные и подготовленные заклинания первого класса. */ spells?: readonly string[]; choices?: Record<string, string[]>; more?: object;
}
/** Готовый файл героя. Хиты полные: средние по кости, PHB RU с. 15. */
export function heroOf(key: string, name: string, ranks: readonly Rank[], making: Making = {}): LiveHero {
  const { base = { str: 14, dex: 14, con: 14, int: 10, wis: 12, cha: 10 }, asi = {}, race = 'human', items = [], spells = [], choices = {}, more } = making;
  const con = Math.floor(((base.con ?? 10) + (asi.con ?? 0) + (race === 'human' ? 1 : 0) - 10) / 2);
  let current = 0;
  ranks.forEach(([id, , level], i) => {
    const d = dice[id] ?? 8;
    current += (i ? 0 : d - (d / 2 + 1)) + level * (d / 2 + 1 + con);
  });
  const id = ranks[0]![0], raise = Object.entries(asi);
  return { key, name, marks: [], text: JSON.stringify({
    v: 1, id: 'live-' + key, name, created: true, createdAt: 1_790_000_000_000, updatedAt: 1_790_000_000_000, raceId: race, backgroundId: 'acolyte', base,
    classes: ranks.map(([classId, subclassId, level]) => ({ classId, subclassId, level, hpRolls: [] })), hp: { current, temp: 0, maxOverride: null },
    asi: Object.fromEntries(raise.map(([ability, n], i) => [id + ':' + [4, 8, 12][i], { kind: 'asi', abilities: { [ability]: n } }])), choices,
    spells: spells.map(spell => ({ id: spell, classId: id, prepared: true })),
    inventory: items.map((item, i) => ({ uid: 'i' + i, magicId: null, custom: null, qty: 1, equipped: true, attuned: false, ...(typeof item === 'string' ? { baseId: item } : item) })),
    ...more,
  }) };
}

// ── Бой ──

/** Куда приложить: ближний враг, несколько врагов, раненый друг, сам или названная клетка. */
type Whom = 'foe' | 'friend' | 'self' | Cell | Cell[] | ((view: View, me: Token) => Cell | undefined);
export interface Deed {
  /** Рисунок или начало названия карточки. */ use: string | RegExp; arm?: string; level?: number; to?: Whom; count?: number;
  /** Точный номер карточки из руки. */ id?: string;
  /** Подойти к клетке до этого. */ from?: Cell; shot?: string;
  /** Ближайшие к20 стола выпадут так: чтобы очарование удалось, а не когда повезёт. */ d20?: number[];
}
export type Answer = (q: Prompt, view: View) => string | 'pass' | undefined;
export interface Fight { stand: Stand; phones: Map<string, Phone>; /** Кто делает дело, когда хода ни у кого нет. */ led?: string; /** Клетки нынешнего дела: вопрос «куда» внутри него про то же место. */ spots?: readonly Cell[]; /** Что не удалось сделать, со словами экрана. */ gaps: string[]; answer?: Answer; /** Что случается, пока вопрос ещё открыт: снимок, перезапуск. */ before?: (q: Prompt, f: Fight) => Promise<unknown>; said: string[]; started: number }

const near = (a: Token, b: Pick<Token, 'x' | 'y'> & Partial<Token>) => {
  const [m, n] = [span(a), 'id' in b ? span(b as Token) : 1];
  return Math.max(a.x - (b.x + n - 1), b.x - (a.x + m - 1), a.y - (b.y + n - 1), b.y - (a.y + m - 1), 0);
};
const sideOf = (t: Token) => t.figure?.side ?? (t.kind === 'hero' ? 'party' : 'foe');
export const viewOf = (f: Fight) => f.stand.gm.ear.view!;
export const tokenOf = (f: Fight, name: string) => viewOf(f).tokens.find(t => t.name === name)!;
export const actingOf = (f: Fight) => viewOf(f).tokens.find(t => t.id === (f.led ?? viewOf(f).turn))!;
const foes = (f: Fight, me: Token) => viewOf(f).tokens.filter(t => sideOf(t) !== sideOf(me) && !t.defeated).sort((a, b) => near(me, a) - near(me, b));

export function say(f: Fight, text: string) {
  f.said.push(text);
  console.log(((performance.now() - f.started) / 1000).toFixed(0).padStart(4) + ' с  ' + text);
}
const gap = (f: Fight, text: string) => { if (!f.gaps.includes(text)) f.gaps.push(text); say(f, '!! ' + text); };

export interface Setting extends Place { heroes: readonly (readonly [LiveHero, Cell])[]; /** Без листа: имя и скорость. */ guests?: readonly (readonly [string, Cell])[]; answer?: Answer; before?: Fight['before'] }
/** Короткая сцена из полного боя: один герой, один враг, один ход. Чей ход, говорит who. */
export interface Short { hero: string; enemy: string; who: 'hero' | 'enemy'; deeds: Deed[]; near: boolean }
export const short: Short | undefined = process.env.DND_SHORT ? JSON.parse(process.env.DND_SHORT) : undefined;
/** Из расстановки остаются двое. near: враг встаёт вплотную, идти к нему не надо. */
export function shortened<T extends Setting>(setting: T, { hero, enemy, near }: Short): T {
  const heroes = setting.heroes.filter(([h]) => h.name === hero), name = (kind: string) => monsterDetails(kind)?.mob.name;
  const [found] = (setting.enemies ?? []).filter(([kind]) => kind === enemy || name(kind) === enemy);
  if (!heroes.length) throw Error(`В этой сцене нет героя «${hero}». Есть: ${setting.heroes.map(([h]) => h.name).join(', ')}`);
  if (!found) throw Error(`В этой сцене нет врага «${enemy}». Есть: ${(setting.enemies ?? []).map(([kind]) => name(kind) ?? kind).join(', ')}`);
  const [, at] = heroes[0]!, [kind, far] = found, own = setting.own?.filter(mob => mob.name === kind), size = wideOf(kind, own);
  const beside = { x: at.x + size < setting.cols ? at.x + 1 : at.x - size, y: Math.min(at.y, setting.rows - size) };
  return { ...setting, heroes, guests: [], own, waves: [], enemies: [[kind, near ? beside : far]] };
}
/** Бой на этом стенде: чьи телефоны, чего не вышло, что сказано. */
export const openFight = (stand: Stand, { answer, before }: Pick<Setting, 'answer' | 'before'> = {}): Fight =>
  ({ stand, phones: new Map(), gaps: [], answer, before, said: [], started: performance.now() });
/** Герои собраны дома, пришли своими файлами за стол. */
export async function bringHeroes(f: Fight, heroes: readonly LiveHero[]) {
  const { stand } = f, files = await Promise.all(heroes.map(async hero => {
    const home = await openHome(stand, hero);
    await makeHero(home);
    return takeToGame(stand, home);
  }));
  for (const [i, hero] of heroes.entries()) {
    const phone = await openPhone(stand, hero);
    await joinByFile(stand, phone, files[i]!, hero.key);
    f.phones.set(hero.name, phone);
  }
  await Promise.all(stand.homes.splice(0).map(home => home.page.close()));
}
/** Мастер зовёт в бой, каждый встаёт пальцем на свою клетку. Кто уже стоит на этой карте, клетки не выбирает. */
export async function takePlaces(f: Fight, location: string, places: readonly (readonly [name: string, cell?: Cell])[]) {
  await callToFight(f.stand, location);
  for (const [name, cell] of places) {
    const phone = f.phones.get(name)!, there = () => !cell || viewOf(f).tokens.some(t => t.name === name && t.x === cell.x && t.y === cell.y);
    await turnPhone(phone, true);
    await enterMap(phone);
    for (let n = 1; n < 4 && !there(); n++) {
      await phone.page.waitForTimeout(250);
      await touchCell(phone, cell!);
      await until(name + ' на своём месте', there, 1500).catch(() => {
        say(f, `${name}: касание ${n} не поставило героя на ${cell!.x}:${cell!.y}`);
        return shot(f.stand, phone, 'место ' + n);
      });
    }
    if (!there()) gap(f, `${name} не встал на ${cell!.x}:${cell!.y}`);
  }
}
/** Инициатива с телефона: бросает стол или сам игрок, смотря как он выбрал. */
export async function rollInitiative(f: Fight, name: string) {
  const phone = f.phones.get(name)!, { page, ear } = phone, box = page.locator('[data-dice-entry]'), done = page.locator('[data-part=initiative]');
  await page.getByRole('button', { name: 'Бросить инициативу', exact: true }).tap();
  await done.or(box).first().waitFor();
  if (await box.isVisible()) {
    const { self, initiativeCall: call } = ear.view!, mode = call?.modes?.[self!] ?? 'normal';
    await throwOwn(f, phone, { label: 'Инициатива', to: self!, 
      plan: { mode, groups: [{ flat: call?.bonuses[self!] ?? 0, dice: Array.from({ length: mode === 'normal' ? 1 : 2 }, () => ({ d: 20 })) }] } });
  }
  await done.waitFor();
}
export async function beginFight(f: Fight) {
  await f.stand.gm.page.locator('[data-part=muster]').getByRole('button', { name: 'Начать бой', exact: true }).click();
  await until('бой начался', () => viewOf(f).initiative);
  say(f, 'Бой начался: ' + orderOf(f).join(', '));
}
/** Закончить ход с того экрана, откуда им ходят. */
export const endTurn = async (f: Fight) => { await finish(f, actingOf(f)); };
/** Мастер передаёт ход сразу нужной фигуре: короткой сцене незачем ждать очереди. */
export async function turnTo(f: Fight, name: string) {
  const { id } = tokenOf(f, name);
  if (viewOf(f).turn !== id) await asGm(f.stand, line => line.send({ type: 'turn', id }));
  // Прежний ход кончился, и на это отвечают: руной, легендарным действием, спасброском.
  for (let n = 0; n < 8 && viewOf(f).turn !== id; n++) {
    await until('ход у ' + name, () => viewOf(f).turn === id || viewOf(f).prompts?.length);
    await settle(f);
  }
  await until('ход у ' + name, () => viewOf(f).turn === id);
}
/** Очередь, как её видят за столом. Кто лежал уже до бросков, в ней числится без числа, и экраны его не рисуют: seatsOf в battle-model.ts. */
export const orderOf = (f: Fight) => {
  const { order = [], scores = {} } = viewOf(f).initiative ?? {}, rolled = Object.keys(scores).length > 0;
  return order.flatMap(id => { const token = tokenById(f, id); return token?.defeated && rolled && scores[id] === undefined ? [] : [token?.name ?? '?']; });
};
/** Кампания, поле, занавес, телефоны с героями, инициатива. */
export async function gather(stand: Stand, setting: Setting): Promise<Fight> {
  const { heroes, guests = [], answer, before, ...place } = short ? shortened(setting, short) : setting;
  const f = openFight(stand, { answer, before });
  await stand.gm.page.setViewportSize({ width: 1366, height: 768 });
  await makeCampaign(stand, 'Бой · ' + place.name);
  // Герои приходят на привал и лишь оттуда в бой: иначе они уже стоят на поле и места не выбирают.
  await makeLocation(stand, { name: 'Привал', cols: 10, rows: 7 }, true);
  const xs = [...heroes, ...guests].map(([, c]) => c.x), ys = [...heroes, ...guests].map(([, c]) => c.y);
  await makeLocation(stand, { entry: [{ x: Math.min(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.max(...ys) }], ...place });
  await curtain(stand, false);
  await bringHeroes(f, heroes.map(([hero]) => hero));
  for (const [name] of guests) f.phones.set(name, await openGuest(stand, name));
  const places = [...heroes.map(([hero, at]) => [hero.name, at] as const), ...guests];
  await takePlaces(f, place.name, places);
  for (const [name] of places) await rollInitiative(f, name);
  await beginFight(f);
  if (short) {
    await rounds(f, 1, Object.fromEntries(viewOf(f).tokens.map(t => [t.name, [(t.kind === 'hero') === (short.who === 'hero') ? short.deeds : []]])));
    await sheet(f, 'короткая сцена');
    verdict(f);
    throw new ShortDone();
  }
  return f;
}

// ── Руки мастера посреди боя ──

/** Фигура выбрана щелчком, над ней быстрые правки. */
export async function choose(f: Fight, name: string) {
  const { page } = f.stand.gm, quick = page.locator('[data-part=quick]'), token = tokenOf(f, name), half = (span(token) - 1) / 2;
  if (!token) throw Error(`Фигуры «${name}» на поле нет`);
  await page.keyboard.press('Escape');
  await quick.waitFor({ state: 'detached' });
  await clickCell(f, { x: token.x + half, y: token.y + half });
  await quick.waitFor({ timeout: 4000 });
  return { quick, token, now: () => tokenById(f, token.id) };
}
const putDown = async (f: Fight) => { await f.stand.gm.page.keyboard.press('Escape'); await f.stand.gm.page.locator('[data-part=quick]').waitFor({ state: 'detached' }); };
/** Сменить сторону: союзник, противник, нейтральный. */
export async function sideTo(f: Fight, name: string, side: 'party' | 'enemy' | 'neutral') {
  const { quick, now } = await choose(f, name);
  await press(f.stand.gm.page, quick.locator(`[data-id=${side}]`), 'Сторона');
  await until(`${name} на стороне: ${side}`, () => now()?.figure?.side === side, 5000);
  await putDown(f);
}
/** Открыть скрытого или спрятать стоящего. */
export async function showMob(f: Fight, name: string, on = true) {
  const { quick, now } = await choose(f, name);
  await press(f.stand.gm.page, quick.locator('[data-id=visible]'), 'Виден игрокам');
  await until(`${name} ${on ? 'открыт' : 'скрыт'}`, () => !now()?.hidden === on, 5000);
  await putDown(f);
}
/** Урон или лечение рукой мастера: цифры и кнопка. */
export async function amount(f: Fight, name: string, kind: 'damage' | 'heal' | 'temp', n: number) {
  const { quick, token, now } = await choose(f, name), { page } = f.stand.gm;
  for (const digit of String(n)) await page.keyboard.press(digit);
  await press(page, quick.locator(`[data-part=${kind}]`), kind);
  await until(`${name}: ${kind} ${n}`, () => now()?.healthRevision !== token.healthRevision, 5000);
  await putDown(f);
}
/** Застигнут врасплох: Alt и щелчок по портрету в очереди, пока идёт сбор. */
export async function surprise(f: Fight, ...names: string[]) {
  const { page } = f.stand.gm;
  for (const name of names) {
    const { id } = tokenOf(f, name), caught = () => !!viewOf(f).initiativeCall?.surprised?.includes(id), was = caught();
    await page.locator(`[data-part=queue] [data-id="${id}"]`).first().click({ modifiers: ['Alt'] });
    await until(name + (was ? ' больше не застигнут' : ' застигнут врасплох'), () => caught() !== was, 5000);
  }
}
/** Волна по кнопке мастера, раньше своего круга. */
export async function callWave(f: Fight, n: number) {
  const { page } = f.stand.gm, wave = viewOf(f).waves?.find(one => one.number === n);
  if (!wave) throw Error(`Волны ${n} впереди нет`);
  const own = page.locator(`[data-part=waves] [data-id="${wave.id}"], [data-id="${wave.id}"]`).first();
  if (!await own.isVisible()) await press(page, page.locator('[data-part=waves]').first(), 'Волны');
  await press(page, own, 'Волна ' + n);
  await until(`волна ${n} пришла`, () => !viewOf(f).waves?.some(one => one.id === wave.id), 5000);
}
/** Ctrl+Z столько раз подряд. Возвращает названия отменённого, с последнего. */
export async function undoLast(f: Fight, times = 1): Promise<string[]> {
  const { page } = f.stand.gm, gone: string[] = [];
  await page.keyboard.press('Escape');
  for (let n = 0; n < times; n++) {
    const last = viewOf(f).undo as { id: string; label?: string } | undefined;
    if (!last) throw Error(`Отменять больше нечего, отменено ${n} из ${times}`);
    gone.push(viewOf(f).log?.find(e => e.id === last.id)?.title ?? last.label ?? last.id);
    await page.keyboard.press('Control+z');
    await until('отмена: ' + gone.at(-1), () => viewOf(f).undo?.id !== last.id, 5000);
  }
  return gone;
}

/** Все экраны одним листом: мастер и ТВ сверху, телефоны снизу. */
export async function sheet(f: Fight, name: string) {
  const { stand } = f, w = 960, parts = [];
  for (const screen of [stand.gm, stand.tv, ...f.phones.values()]) parts.push(await sharp(await shot(stand, screen, name)).resize({ width: w }).toBuffer({ resolveWithObject: true }));
  let left = 0, top = 0, row = 0;
  const layers = parts.map(({ data, info }) => {
    if (left) { const at = { input: data, left: w, top }; top += Math.max(row, info.height); left = 0; return at; }
    left = w; row = info.height;
    return { input: data, left: 0, top };
  });
  if (left) top += row;
  const path = stand.shots + '/' + name + '.webp';
  await sharp({ create: { width: w * 2, height: top, channels: 3, background: '#10151c' } }).composite(layers).webp({ quality: 78 }).toFile(path);
  return path;
}

/** Чары, которые обходят названных, называют своих. Один ответ на обычный вопрос. */
const spares = (q: Prompt) => q.label === 'Кого не задеть';
/** Руна, которая усыпляет того, кто кончил ход: на своего её не будят. */
const harms = (q: Prompt) => q.kind === 'reaction' && !!q.art?.endsWith(':rune-stone');
const words = (q: Prompt) => `${q.label}${q.target ? ' → ' + q.target.slice(0, 4) : ''} [${q.kind}] ${q.choices.map(c => c.pass ? '—' : c.label ?? c.id).join(' / ')}`;
/** Отвечает на всё, чего ждёт стол, там, где это спросили: игрок на телефоне, мастер в своей очереди. */
export async function settle(f: Fight) {
  const failed = new Map<string, number>();
  const { stand: { gm } } = f, open = () => gm.ear.view!.prompts?.filter(q => q.kind !== 'mood') ?? [];
  for (let n = 0; n < 60; n++) {
    if (!open().length) await gm.page.waitForTimeout(140);
    const q = open()[0];
    if (!q) return;
    await f.before?.(q, f);
    const side = (id?: string | null) => { const t = gm.ear.view!.tokens.find(t => t.id === id); return t && sideOf(t); };
    const picked = f.answer?.(q, gm.ear.view!) ?? (harms(q) && side(q.by) === side(q.to) ? 'pass' : undefined) ?? (q.kind === 'target' ? q.choices.find(c => side(c.at) && (/^(Исцел|Леч)/.test(q.label) ? side(c.at) === side(q.to) : side(c.at) !== side(gm.ear.view!.turn)))?.id : undefined), pass = q.choices.find(c => c.pass);
    const choice = picked === 'pass' ? pass : q.choices.find(c => c.id === picked) ?? q.choices.find(c => !c.pass) ?? pass;
    // Мастер видит вопрос чуть раньше телефона: отвечать за игрока ещё рано.
    // За спутника отвечает хозяин, за героя, которым владеет другой, — мастер.
    const to = gm.ear.view!.tokens.find(t => t.id === q.to), who = gm.ear.view!.ruled?.includes(q.to ?? '') ? undefined : to?.kind === 'hero' ? to.id : to?.master?.id;
    const mine = who ? [...f.phones.values()].find(p => p.ear.view?.self === who) : undefined, asked = () => mine?.ear.view?.prompts?.some(one => one.id === q.id);
    if (mine) await until('вопрос дошёл до телефона', () => asked() || !open().some(one => one.id === q.id), 3000).catch(() => {});
    if (!open().some(one => one.id === q.id)) continue;
    const phone = asked() ? mine : undefined;
    const friends = spares(q) ? q.choices.filter(c => side(c.at) === side(q.to)).map(c => c.id) : undefined, tries = failed.get(q.id) ?? 0;
    say(f, `   ? ${gm.ear.view!.tokens.find(t => t.id === q.to)?.name ?? 'мастер'}: ${words(q)} → ${friends ? q.choices.filter(c => friends.includes(c.id)).map(c => c.label).join(', ') || 'никого' : choice?.pass ? 'нет' : choice?.label ?? choice?.id ?? q.input?.kind}`);
    try {
      if (phone) await onPhone(f, phone, q, choice?.id, friends, tries);
      else await atDesk(f, q, choice?.id, friends, tries);
      await until('ответ принят: ' + words(q), () => !open().some(one => one.id === q.id), 6000);
    } catch (error) {
      gap(f, `Вопрос не отвечается с экрана (${phone ? 'телефон' : 'мастер'}): ${words(q)} · ${(error as Error).message.split('\n')[0]}`);
      await shot(f.stand, phone ?? gm, 'вопрос завис');
      failed.set(q.id, tries + 1);
      // Второй раз тот же вопрос не отвечается: мастер снимает незаконченное действие, как сделал бы за столом.
      if (tries) {
        const { combatUndo } = viewOf(f);
        if (!combatUndo) throw Error('Вопрос не снять: ' + words(q));
        await asGm(f.stand, line => line.send({ type: 'undo', id: combatUndo }));
        say(f, '   Мастер снял незаконченное действие');
        return;
      }
      const id = q.input ? q.input.kind : choice?.id ?? pass?.id;
      if (id && open().some(one => one.id === q.id)) await asGm(f.stand, line => line.send({ type: 'answerPrompt', id: q.to as string, prompt: q.id, choice: id,
        ...(q.input?.kind === 'number' && { n: q.input.max }), ...(q.input?.kind === 'point' && { point: freeNear(f, q.input.from, q.input.range)[1] }),
        ...(q.input?.kind === 'choices' && { choices: q.choices.filter(c => !c.pass).slice(0, Math.max(1, q.input.min)).map(c => c.id) }) } as never)).catch(e => gap(f, 'И в обход экрана тоже: ' + (e as Error).message));
    }
  }
  gap(f, 'Вопросы не кончаются: ' + open().map(words).join('; '));
}
/** Куда можно поставить призванного, ближние первыми: сперва места, где поместится и крупный, потом одиночные клетки. Клетка самого призывателя занята.
 * Дело уже показало место: считаем от него. */
const freeNear = (f: Fight, from: Cell, range?: number) => roomNear(viewOf(f), from, range, f.spots?.[0]);
function roomNear(view: View, { x, y }: Cell, range = 60, near: Cell = { x, y }): Cell[] {
  const { tokens } = view, { cols, rows } = gridOf(view), taken = (at: Cell) => tokens.some(t => !t.away && at.x >= t.x && at.x < t.x + span(t) && at.y >= t.y && at.y < t.y + span(t));
  const far = Math.max(1, Math.floor(range / 5)), list: Cell[] = [];
  for (let dx = -far; dx <= far; dx++) for (let dy = -far; dy <= far; dy++) list.push({ x: x + dx, y: y + dy });
  const open = (c: Cell) => lineOfSight(view, { x, y }, c, true);
  const hop = (at: Cell) => Math.hypot(at.x - near.x, at.y - near.y);
  const room = (w: number) => list.filter(at => at.x >= 0 && at.y >= 0 && at.x + w <= cols && at.y + w <= rows && Array.from({ length: w * w }, (_, i) => ({ x: at.x + i % w, y: at.y + Math.floor(i / w) })).every(c => !taken(c) && open(c))).sort((a, b) => hop(a) - hop(b));
  const wide = room(2);
  return [...wide, ...room(1).filter(at => !wide.some(w => w.x === at.x && w.y === at.y))];
}
/** Первая из клеток, до которой дотянется палец: ближнюю часто накрывает табличка самого вопроса. */
async function openCell({ page, ear }: Pick<Phone, 'page' | 'ear'>, list: readonly Cell[]): Promise<Cell | undefined> {
  const field = page.getByTestId(testId('next-field')), box = (await field.locator('> div').first().boundingBox())!, { cols, rows } = gridOf(ear.view!), { width, height } = page.viewportSize()!;
  const spots = list.map(({ x, y }) => ({ x: box.x + (x + .5) * box.width / cols, y: box.y + (y + .5) * box.height / rows }));
  return list[await field.evaluate((el, { spots, width, height }) => spots.findIndex(({ x, y }) => x > 4 && y > 4 && x < width - 4 && y < height - 4 && el.contains(el.ownerDocument.elementFromPoint(x, y))), { spots, width, height })];
}
async function input(f: Fight, box: ReturnType<Phone['page']['locator']>, q: Prompt, tap: 'tap' | 'click', cell: (at: readonly Cell[]) => Promise<unknown>, chosen?: readonly string[], skip = 0) {
  // Первая клетка могла не подойти крупному: второй раз показывают другую.
  if (q.input?.kind === 'point') {
    const list = freeNear(f, q.input.from, q.input.range);
    if (!list.length) throw Error('Свободной клетки в пределах дальности нет');
    await cell(list.slice(Math.min(skip, list.length - 1)));
    await shot(f.stand, tap === 'tap' ? [...f.phones.values()].find(p => p.ear.view?.prompts?.some(one => one.id === q.id)) ?? f.stand.gm : f.stand.gm, 'куда');
  }
  const limit = q.input?.kind === 'choices' ? q.input.max : 1;
  if (q.input?.kind === 'choices') for (const c of chosen ? q.choices.filter(c => chosen.includes(c.id)).slice(0, limit) : q.choices.filter(c => !c.pass).slice(0, Math.max(1, q.input.min)))
    await box.getByRole('button', { name: c.label ?? '' }).first()[tap]();
  if (chosen && !chosen.length) return box.getByRole('button', { name: 'Пропустить' }).first()[tap]();
  await box.getByRole('button', { name: q.input ? 'Применить' : /./ }).first()[tap]();
}
async function onPhone(f: Fight, phone: Phone, q: Prompt, choice?: string, chosen?: readonly string[], skip = 0) {
  const { page } = phone, field = battle(page), hand = page.locator('[data-dice-entry]'), pass = q.choices.find(c => c.pass)?.id === choice;
  if (q.input) return input(f, page.locator('[data-part=battle-input]'), q, 'tap', async list => touchCell(phone, await openCell(phone, list) ?? list[0]!), chosen, skip);
  const main = field.locator('[data-main]').first();
  await main.or(hand).first().waitFor({ timeout: 6000 });
  if (await hand.isVisible()) return throwOwn(f, phone, q);
  if (pass) return field.getByTestId(testId('prompt-pass')).tap({ timeout: 4000 });
  const option = field.locator(`[data-key="${choice}"]`).first();
  if (await option.isVisible()) await option.tap({ timeout: 4000 });
  await main.tap({ timeout: 4000 });
  if (q.plan && (phone.ear.view!.tokens.find(t => t.id === q.to)?.dice ?? 'table') !== 'table') { await page.waitForTimeout(300); gap(f, `${phone.owner.name} кидает сам, а бросил стол: ${q.label} [${q.kind}] ${JSON.stringify(phone.ear.sent).slice(0, 300)}`); }
}
/** Сумма, какая могла выпасть, и грань к20 в ней. Стол сам не пропустит такую, какой не бывает. */
type Heap = { mode: NonNullable<Prompt['plan']>['mode']; groups: readonly { flat?: number; dice: readonly { d: number; negative?: boolean }[] }[] };
function ownSum({ groups, mode }: Heap, die: (d: number) => number) {
  let natural: number | undefined;
  const sum = groups.reduce((sum, g) => sum + (g.flat ?? 0) + (mode === 'normal' || g !== groups[0] ? g.dice : g.dice.slice(1)).reduce((n, d) => {
    const face = die(d.d);
    natural ??= face;
    return n + (d.negative ? -1 : 1) * face;
  }, 0), 0);
  return { sum: Math.max(0, sum), natural };
}
/** Свои кубики: грани нажимают по одной, сумму набирают цифрами. Сами грани берутся там же, где у стола. */
async function throwOwn(f: Fight, { page, owner }: Phone, q: Pick<Prompt, 'label' | 'to'> & { plan?: Heap }) {
  const die = (d: number) => throwDie(d, { title: q.label, ...(q.to && { who: q.to }) }, () => 1 + Math.floor(Math.random() * d));
  const box = page.locator('[data-dice-entry]'), way = await box.getAttribute('data-dice-entry');
  if (way === 'hand') {
    for (let n = 0; n < 40 && await box.isVisible() && !await box.locator('[data-done]:not([disabled])').isVisible(); n++) {
      const faces = box.locator('[data-face-key]:visible'), count = await faces.count();
      if (!count) break;
      await faces.nth(die(count) - 1).tap({ timeout: 3000 });
    }
  } else {
    const { sum, natural } = ownSum(q.plan!, die), marks = box.locator('[data-natural]');
    for (const d of String(sum)) await box.locator(`[data-digit="${d}"]`).tap({ timeout: 3000 });
    // Рядом с к20 есть другие кости: игрок называет, была ли на нём 1 или 20.
    if (await marks.count()) {
      const named = box.locator(`[data-natural="${natural}"]`);
      await (await named.count() ? named : box.locator('[data-natural="0"]')).tap({ timeout: 3000 });
    }
  }
  say(f, `   ${owner.name} кидает сам: ${q.label}`);
  await box.locator('[data-done]').tap({ timeout: 4000 });
}
async function atDesk(f: Fight, q: Prompt, choice?: string, chosen?: readonly string[], skip = 0) {
  const { page } = f.stand.gm;
  if (q.input) return input(f, page.locator('[data-part=battle-input]'), q, 'click', async list => clickCell(f, await openCell(f.stand.gm, list) ?? list[0]!), chosen, skip);
  const row = page.locator(`[data-part=decisions] li[data-id="${q.id}"]`), place = page.locator('[data-part=battle-input]');
  await row.or(place).first().waitFor({ timeout: 6000 });
  // Вопрос о местности стоит рядом с картой, а не в очереди.
  if (!await row.isVisible()) return place.getByRole('button', { name: q.choices.find(c => c.id === choice)?.label ?? 'Пропустить' }).first().click({ timeout: 4000 });
  if (await row.getAttribute('data-open') === null) await row.locator('button').first().click({ timeout: 4000 });
  await row.locator(`button[data-id="${choice}"]`).click({ timeout: 4000 });
}
/** Клетка на поле мастера. */
export async function clickCell(f: Fight, { x, y }: Cell) {
  const { page, ear } = f.stand.gm, field = page.getByTestId(testId('next-field')), { cols, rows } = gridOf(ear.view!);
  const spot = async () => { const box = (await field.locator('> div').first().boundingBox())!; return [box.x + (x + .5) * box.width / cols, box.y + (y + .5) * box.height / rows] as const; };
  let at = await spot();
  // Клетку закрыла панель или край экрана: мастер отъезжает колесом, как за столом.
  for (let n = 0; n < 4 && !await field.evaluate((node, [x, y]) => node.contains(node.ownerDocument.elementFromPoint(x, y)), at); n++) {
    const { width, height } = page.viewportSize()!;
    await page.mouse.move(width / 2, height / 3);
    await page.mouse.wheel(0, 180);
    await page.waitForTimeout(350);
    at = await spot();
  }
  await page.mouse.click(...at);
}

const fits = (c: BattleCard, d: Deed) => d.id ? c.id === d.id : (typeof d.use === 'string' ? c.art === d.use || c.weapon === d.use || c.name.startsWith(d.use) : d.use.test(c.name + ' ' + (c.part ?? '')))
  && (d.level === undefined || c.level === d.level) && (!d.arm || c.arm === d.arm);
const middle = (t: Token): Cell => ({ x: t.x, y: t.y });
/** Куда бросить область, чтобы задеть врагов и не задеть своих. */
export const amid = (reach: number) => (view: View, me: Token): Cell | undefined => {
  const { cols, rows } = gridOf(view), cells = Array.from({ length: cols * rows }, (_, i) => ({ x: i % cols, y: Math.floor(i / cols) }));
  const worth = (at: Cell) => view.tokens.filter(t => !t.defeated && near(t, at) < reach).reduce((n, t) => n + (sideOf(t) === sideOf(me) ? -5 : 1), 0);
  return cells.map(at => ({ at, n: worth(at) })).sort((a, b) => b.n - a.n)[0]?.at;
};
/** Свободное место рядом с собой, где поместится и крупный. */
export const beside = (view: View, me: Token): Cell | undefined => roomNear(view, me, 10)[0];
/** Клетки, которых надо коснуться, чтобы карточка легла куда сказано. */
function touches(f: Fight, me: Token, card: BattleCard, to: Whom = 'foe', count = 1): Cell[] | undefined {
  const { aim } = card, view = viewOf(f);
  if (aim.kind === 'self' && !aim.direction) return [];
  const all = foes(f, me), hurt = (t: Token) => (t.health?.current ?? 0) / (t.health?.max ?? 1);
  const friends = view.tokens.filter(t => sideOf(t) === sideOf(me)).sort((a, b) => hurt(a) - hurt(b));
  const pool = to === 'friend' ? friends : to === 'self' ? [me] : all;
  if (typeof to === 'function') { const at = to(view, me); return at && [at]; }
  if (typeof to === 'object') return [to].flat();
  if (aim.targets) {
    const able = pool.filter(t => aim.targets!.includes(t.id));
    if (!able.length) return;
    const n = Math.min(Math.max(count, aim.min ?? 1), aim.max ?? 1);
    return aim.repeat ? Array.from({ length: Math.max(n, aim.max ?? 1) }, (_, i) => middle(able[i % Math.min(able.length, count)]!)) : able.slice(0, n).map(middle);
  }
  // Точка это место, куда встают: клетка самого врага занята, берут свободную рядом с ним.
  if (aim.kind === 'point' && to === 'foe') return roomNear(view, me, aim.range, all[0]).slice(0, 1);
  const at = pool.find(t => aim.range === undefined || near(me, t) * 5 <= aim.range) ?? (aim.fromSelf || aim.direction ? pool[0] : undefined);
  if (!at) return;
  const point = middle(at), side = { x: point.x, y: Math.min(gridOf(view).rows - 1, point.y + 1) };
  return aim.direction && !aim.fromSelf ? [point, side] : aim.kind === 'cells' || aim.kind === 'path' ? [point, side].slice(0, Math.max(1, aim.min ?? 1)) : [point];
}
/** Телефон, с которого ходит фигура: свой у героя, хозяина у спутника. Героя, которым владеет другой, и чужих водит мастер. */
export function phoneOf(f: Fight, id: string): Phone | undefined {
  const all = [...f.phones.values()], own = all.find(p => p.ear.view?.self === id);
  if (own) return viewOf(f).ruled?.includes(id) ? undefined : own;
  return all.find(p => p.ear.view?.battle?.some(t => t.id === id));
}
/** То же, но мастер видит новый ход чуть раньше телефона хозяина. */
async function driverOf(f: Fight, me: Token) {
  const owner = [...f.phones.values()].find(p => p.ear.view?.self && p.ear.view.self === me.master?.id);
  if (owner && viewOf(f).turn === me.id) await until('ход виден хозяину', () => owner.ear.view?.turn === me.id, 3000).catch(() => {});
  return phoneOf(f, me.id);
}
/** Чей значок стоит у игрока в углу: герой или спутник, которым он сейчас ходит. */
export const cornerOf = async (phone: Phone) => (await heroBadge(battle(phone.page)).getAttribute('aria-label') ?? '').split(',')[0]!;
/** Дело между боями, со своего телефона и вне очереди: ритуал, долгое наложение, призыв. */
export async function calmDeed(f: Fight, name: string, d: Deed): Promise<boolean> {
  const phone = f.phones.get(name);
  if (!phone) throw Error(`Телефона у «${name}» нет`);
  if (viewOf(f).initiative) throw Error(name + ': идёт бой, вне очереди дел нет');
  await turnPhone(phone, true);
  await enterMap(phone);
  const acts = battle(phone.page).getByRole('button', { name: 'Действия', exact: true });
  if (await acts.isVisible()) await acts.tap();
  f.led = tokenOf(f, name).id;
  try { return await deed(f, d); } finally { f.led = undefined; }
}
const handOf = (f: Fight, id: string) => (phoneOf(f, id)?.ear.view ?? viewOf(f)).battle?.find(t => t.id === id);

/** Строка журнала мастера: её сверяют с книгой. */
function told(f: Fight, { title, about, amount, change, on, outcome }: LogEntry): string {
  const roll = (r?: CombatRoll) => r && (r.kind === 'sum' ? '' + r.total : JSON.stringify(r).replace(/"/g, '').slice(0, 130));
  const one = (r: CombatResult) => [tokenById(f, r.id)?.name, r.attack && 'удар ' + roll(r.attack), r.hit !== undefined && (r.critical ? 'крит' : r.hit ? 'попал' : 'мимо'),
    r.save && 'спас ' + roll(r.save), r.dc !== undefined && 'Сл ' + r.dc, r.saved !== undefined && (r.saved ? 'устоял' : 'провал'),
    r.damage && 'кости ' + roll(r.damage), r.healing && 'лечение ' + roll(r.healing), r.amount !== undefined && 'итог ' + r.amount, r.why?.join(', ')].filter(Boolean).join(', ');
  return [title, change, about, amount, on?.map(t => t.name).join('+'), outcome?.results.map(one).join(' | ')].filter(Boolean).join(' · ').slice(0, 520);
}

/** Карточки после последнего события: мастер и телефон видят один ход. */
async function fresh(f: Fight, id: string) {
  const at = () => viewOf(f).battle?.find(t => t.id === id)?.revision;
  for (let n = 0; n < 40; n++) {
    const now = at();
    await f.stand.gm.page.waitForTimeout(90);
    if (now === at() && handOf(f, id)?.revision === now) return handOf(f, id);
  }
  return handOf(f, id);
}
/** Палец или мышь в середину кнопки, как у человека: кнопка на глазах, стоит на месте и ничем не закрыта. */
async function press(page: Page, button: Locator, what: string) {
  await button.waitFor({ timeout: 5000 });
  await button.scrollIntoViewIfNeeded({ timeout: 2000 });
  let last = '';
  const box = await until(what + ' стоит на месте', async () => { const now = await button.boundingBox(), text = JSON.stringify(now), still = text === last; last = text; return still && now; }, 4000);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const over = await button.evaluate((el, { x, y }) => { const top = el.ownerDocument.elementFromPoint(x, y); return top && !el.contains(top) && !top.contains(el) ? top.tagName + '.' + top.getAttribute('class') : ''; }, at);
  if (over) throw Error(`${what}: сверху лежит ${over}`);
  if (page.viewportSize()!.width < 1000) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
}

/** Клетка под пальцем. Если её закрыла табличка или край, карту сперва сдвигают двумя пальцами. */
export async function touchCell(phone: Phone, cell: Cell) {
  const { page, ear } = phone, world = page.getByTestId(testId('next-field')).locator('> div').first(), { cols, rows } = gridOf(ear.view!), { width, height } = page.viewportSize()!;
  for (let n = 0; n < 4; n++) {
    const box = (await world.boundingBox())!, x = box.x + (cell.x + .5) * box.width / cols, y = box.y + (cell.y + .5) * box.height / rows;
    const free = x > 4 && y > 4 && x < width - 4 && y < height - 4 && await page.getByTestId(testId('next-field')).evaluate((el, at) => el.contains(el.ownerDocument.elementFromPoint(at.x, at.y)), { x, y });
    if (free) return tapCell(phone, cell);
    await drag(page, width * .45 - x, height * .42 - y);
    await page.waitForTimeout(250);
  }
  throw Error(`Клетка ${cell.x}:${cell.y} закрыта, карта не сдвигается`);
}
async function drag(page: Page, dx: number, dy: number) {
  const cdp = await page.context().newCDPSession(page), { width, height } = page.viewportSize()!;
  const wish = { x: Math.min(width - 120, Math.max(60, width * .4 - dx / 2)), y: Math.min(height - 60, Math.max(60, height * .45 - dy / 2)) };
  // Оба пальца ложатся на карту, а не на ленту ходов или табличку.
  const spots = [wish, ...[.45, .35, .55, .25, .65].flatMap(y => [.4, .25, .55, .12].map(x => ({ x: width * x, y: height * y })))];
  const from = await page.getByTestId(testId('next-field')).evaluate((el, spots) => spots.find(({ x, y }) => [0, 60].every(at => el.contains(el.ownerDocument.elementFromPoint(x + at, y)))), spots) ?? wish;
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', k?: number) => cdp.send('Input.dispatchTouchEvent', { type,
    touchPoints: k === undefined ? [] : [0, 60].map((at, id) => ({ id, x: from.x + at + dx * k, y: from.y + dy * k })) });
  await touch('touchStart', 0);
  for (let i = 1; i <= 8; i++) await touch('touchMove', i / 8);
  await touch('touchEnd');
  await cdp.detach();
}

/** Плитка карточки на дуге: листает страницы круга и «+6», пока её не видно. */
async function seekTile(page: Page, id: string): Promise<Locator> {
  const field = battle(page), tile = field.locator(`[data-key="${id}"]`).first(), pages = field.getByRole('navigation').locator('[data-key]'), more = field.locator('[data-more]');
  const leaf = async () => { for (let i = 0; !await tile.isVisible() && await more.isVisible() && i < 4; i++) { await more.tap({ timeout: 4000 }); await page.waitForTimeout(260); } };
  await leaf();
  for (let i = 0; !await tile.isVisible() && i < await pages.count(); i++) { await pages.nth(i).tap({ timeout: 4000 }); await page.waitForTimeout(260); await leaf(); }
  return tile;
}
/** Дело, на которое стол обязан ответить отказом: погашенная карточка сама говорит почему, и ничего не тратится. */
export async function refused(f: Fight, d: Deed, why: string) {
  const me = actingOf(f), phone = (await driverOf(f, me))!, card = (await fresh(f, me.id))?.cards.find(c => fits(c, d)), before = handOf(f, me.id)?.revision;
  if (card?.reason !== why) return gap(f, `${me.name}: ${d.use} — ждали отказа «${why}», а на карточке: ${card ? card.reason ?? 'можно' : 'карточки нет'}`);
  await press(phone.page, await seekTile(phone.page, card.id), card.name);
  await said(phone.page, why).waitFor({ timeout: 3000 }).catch(() => gap(f, `${me.name}: ${card.name} — причина отказа не видна на телефоне`));
  await shot(f.stand, phone, 'отказ');
  if (handOf(f, me.id)?.revision !== before) gap(f, `${me.name}: ${card.name} — отказ что-то потратил`);
  else say(f, `${me.name}: ${card.name}, отказ: ${why}`);
}

/** Одно дело с экрана: карточка, цель, кнопка, ответы. false: сделать нельзя, причина записана. */
export async function deed(f: Fight, d: Deed, walked = false): Promise<boolean> {
  const { gm } = f.stand;
  const me = actingOf(f), phone = await driverOf(f, me);
  if (d.from) await walk(f, d.from);
  await until('карточки ' + me.name, () => handOf(f, me.id), 8000);
  const turn = (await fresh(f, me.id))!, same = turn.cards.filter(c => fits(c, d)), card = same.find(c => !c.reason);
  if (!card) { gap(f, `${me.name}: ${d.use} — ${same[0]?.reason ?? 'нет такой карточки'}`); return false; }
  let cells = touches(f, me, card, d.to, d.count);
  const title = card.name + (card.part && !card.weapon ? ' · ' + card.part : '') + (card.level ? ` [${card.level}]` : '');
  // Цель далеко: игрок сперва подходит, насколько хватит шага, и берёт карточку снова.
  const named = typeof d.to === 'function' && cells?.length === 1 ? viewOf(f).tokens.find(t => t.x === cells![0]!.x && t.y === cells![0]!.y && t.id !== me.id) : undefined;
  const far = named ? !!card.aim.targets && !card.aim.targets.includes(named.id) : !cells && (d.to ?? 'foe') === 'foe';
  if (far && !walked && viewOf(f).initiative && card.aim.range) {
    await approach(f, Math.max(1, Math.floor(card.aim.range / 5)), named);
    if (actingOf(f).x !== me.x || actingOf(f).y !== me.y) return deed(f, d, true);
  }
  if (!cells || far) { say(f, `${me.name}: ${title}, ${named ? named.name + ' далеко' : 'некого'}`); return false; }
  const before = turn.revision, turnOf = viewOf(f).turn, logged = new Set(viewOf(f).log?.map(e => e.id));
  // Вне боя заговор не тратит ничего, и номер руки прежний: о нём говорит только журнал.
  const went = () => handOf(f, me.id)?.revision !== before || !!viewOf(f).prompts?.length || viewOf(f).turn !== turnOf || !viewOf(f).initiative && !!viewOf(f).log?.some(e => !logged.has(e.id));
  say(f, `${me.name}: ${title}`);
  if (d.d20) faces({ 20: d.d20 });
  try {
    if (phone) {
      const { page } = phone, field = battle(page), tile = await seekTile(page, card.id), pages = field.getByRole('navigation').locator('[data-key]'), more = field.locator('[data-more]');
      // Способы одного дела стоят одной кнопкой: берут её, а нужный способ уже в прицеле.
      if (await tile.isVisible()) await press(page, tile, title);
      else {
        for (const one of turn.cards.filter(c => c !== card && c.art === card.art && c.name === card.name && c.level === card.level)) {
          const same = field.locator(`[data-key="${one.id}"]`).first();
          for (let i = 0; !await same.isVisible() && i < await pages.count(); i++) { await pages.nth(i).tap({ timeout: 4000 }); await page.waitForTimeout(260); if (!await same.isVisible() && await more.isVisible()) { await more.tap({ timeout: 4000 }); await page.waitForTimeout(260); } }
          if (await same.isVisible()) { await press(page, same, title); break; }
        }
        const way = field.locator(`[data-part=aim-way] [data-key="${card.id}"]`);
        await way.waitFor({ timeout: 3000 }).catch(() => field.locator('[data-part=aim-way-now]').tap({ timeout: 2000 }));
        await press(page, way, title);
      }
      const yes = field.locator('[data-main][data-yes]');
      await yes.waitFor({ timeout: 5000 });
      for (const at of cells) await touchCell(phone, at);
      await until('кнопка готова: ' + title, async () => await yes.isEnabled() && await yes.getAttribute('aria-disabled') !== 'true', 5000);
      if (d.shot) await shot(f.stand, phone, d.shot);
      await press(page, yes, 'Главная кнопка');
    } else {
      await press(gm.page, gm.page.locator(`[data-part=bench] [data-id="${card.id}"]`).first(), title);
      for (const at of cells) if (!went()) await clickCell(f, at);
      const apply = gm.page.locator('[data-part=sight-tools]').getByRole('button', { name: 'Применить' });
      if (d.shot) await shot(f.stand, gm, d.shot);
      await until('стол принял', went, 1200).catch(() => apply.waitFor({ timeout: 2000 }));
      if (!went()) await press(gm.page, apply, 'Применить');
    }
    await until('стол принял: ' + title, went, 8000);
  } catch (error) {
    const told = await (phone ? battle(phone.page) : gm.page).locator('[data-part=aim], [data-part=sight]').first().innerText({ timeout: 800 }).catch(() => '');
    gap(f, `${me.name}: ${title} не прошло с экрана: ${(error as Error).message.split('\n')[0]} · клетки ${cells.map(c => c.x + ':' + c.y)} · ${told.replace(/\s+/g, ' ').slice(0, 160)} · ${(phone ?? gm).ear.said} · ${(phone ?? gm).ear.sent}`);
    await shot(f.stand, phone ?? gm, 'не прошло');
    if (phone) await battle(phone.page).locator('[data-cancel]').first().tap({ timeout: 1500 }).catch(e => say(f, 'Отмена: ' + (e as Error).message.replace(/\s+/g, ' ').slice(0, 900)));
    else await gm.page.keyboard.press('Escape');
    return false;
  }
  f.spots = cells;
  await settle(f);
  f.spots = undefined;
  const news = () => (viewOf(f).log ?? []).filter(e => !logged.has(e.id));
  await until('запись в журнале', () => news().length, 1500).catch(() => say(f, '      В журнале об этом ничего'));
  for (const e of news().reverse().slice(-10)) say(f, '      ' + told(f, e));
  return true;
}
/** Дойти до клетки: игрок пальцем, фигуру мастера двигает его строка. */
export async function walk(f: Fight, to: Cell): Promise<boolean> {
  const me = actingOf(f), view = viewOf(f), phone = await driverOf(f, me);
  if (me.x === to.x && me.y === to.y) return true;
  const plan = planMove(view.tokens, me, view.turn, to, true, view.grid, undefined, { ground: view.ground, strictness: view.strictness, alternating: view.alternating, field: view.field });
  if (plan.reason || !plan.path) return false;
  // Вопрос, который ждал кого-то ещё до шага, не значит, что фигура пошла.
  const asked = new Set(view.prompts?.map(({ id }) => id));
  const moved = () => { const now = viewOf(f).tokens.find(t => t.id === me.id); return !now || now.x !== me.x || now.y !== me.y || !!viewOf(f).prompts?.some(({ id }) => !asked.has(id)); };
  try {
    if (phone) {
      await touchCell(phone, to);
      // Свободная клетка принимает шаг сразу, опасная сперва спрашивает.
      const ask = battle(phone.page).locator('[data-part=ask]');
      await until('шаг или вопрос', async () => moved() || await ask.isVisible(), 4000);
      if (!moved()) await press(phone.page, battle(phone.page).locator('[data-main]').first(), 'Идти');
    } else await asGm(f.stand, line => line.send({ type: 'move', id: me.id, from: { x: me.x, y: me.y }, at: to, turn: line.view.turn, revision: actionsOf(me).revision,
      initiativeRevision: line.view.initiative!.revision, preview: { path: plan.path!.cells, cost: plan.path!.cost, risk: false }, confirmRisk: true } as never));
    await until(me.name + ' дошёл', moved, 6000);
    say(f, `${me.name} идёт ${me.x}:${me.y} → ${to.x}:${to.y}`);
  } catch (error) { gap(f, `${me.name} не дошёл до ${to.x}:${to.y}: ${(error as Error).message.split('\n')[0]}`); await shot(f.stand, phone ?? f.stand.gm, 'не дошёл'); }
  await settle(f);
  return true;
}
/** Подойти к врагу настолько, насколько хватит шага. */
export async function approach(f: Fight, reach = 1, to?: Token) {
  const me = actingOf(f), view = viewOf(f), all = to ? [to] : foes(f, me), foe = all[0];
  if (!foe || near(me, foe) <= reach) return;
  const { reachable } = planMove(view.tokens, me, view.turn, undefined, true, view.grid, undefined, { ground: view.ground, strictness: view.strictness, alternating: view.alternating, field: view.field });
  // Ближнего могли обступить: идём к тому, до кого есть место.
  const far = (c: Cell) => Math.min(...all.map(t => near({ ...me, ...c }, t))), best = [...reachable.values()].map(p => p.cells.at(-1)!).filter(Boolean).sort((a, b) => Math.abs(far(a) - reach) - Math.abs(far(b) - reach) || Math.max(Math.abs(a.x - me.x), Math.abs(a.y - me.y)) - Math.max(Math.abs(b.x - me.x), Math.abs(b.y - me.y)))[0];
  if (best && Math.abs(far(best) - reach) < near(me, foe) - reach) await walk(f, best);
}
/** Ход без указаний: подойти и бить, пока есть чем. */
export async function strikeAll(f: Fight) {
  const me = actingOf(f);
  for (let n = 0; n < 6 && viewOf(f).turn === me.id && !tokenById(f, me.id)?.defeated; n++) {
    const cards = () => handOf(f, me.id)?.cards.filter(c => !c.reason && (c.category === 'attack' || c.weapon || c.category === 'creature')) ?? [];
    await fresh(f, me.id);
    // Враг бьёт всем набором, если есть кого: одиночный удар тратит то же действие.
    const mob = me.kind !== 'hero';
    if (mob && !n && !foes(f, me).some(t => near(me, t) <= 1)) { await approach(f); await fresh(f, me.id); }
    const whole = mob && !n && foes(f, actingOf(f)).some(t => near(actingOf(f), t) <= 1) && handOf(f, me.id)?.cards.find(c => c.name === 'Мультиатака' && !c.reason);
    if (whole && await deedCard(f, whole.id)) continue;
    let card = cards().find(c => touches(f, tokenById(f, me.id)!, c)?.length);
    if (!card && !n) { await approach(f); await fresh(f, me.id); card = cards().find(c => touches(f, tokenById(f, me.id)!, c)?.length); }
    if (!card) return;
    const { id } = card;
    if (!await deedCard(f, id)) return;
  }
}
const tokenById = (f: Fight, id: string) => viewOf(f).tokens.find(t => t.id === id);
const deedCard = (f: Fight, id: string) => {
  const card = handOf(f, actingOf(f).id)!.cards.find(c => c.id === id)!;
  return deed(f, { use: card.name, id });
};

export type Plan = Record<string, readonly (readonly Deed[] | ((f: Fight) => Promise<unknown>))[]>;
/** Круги боя. У кого есть план, тот ходит по нему, остальные подходят и бьют. */
export async function rounds(f: Fight, count: number, plan: Plan = {}, each?: (f: Fight, who: Token, round: number) => Promise<unknown>) {
  const turns = new Map<string, number>(), first = viewOf(f).initiative!.round ?? 1;
  for (let guard = 0; guard < 400; guard++) {
    await settle(f);
    const view = viewOf(f), round = view.initiative?.round ?? 0, me = actingOf(f);
    if (!view.initiative || round >= first + count) return;
    if (!foes(f, me).length) { say(f, 'Врагов не осталось'); return; }
    await lairActs(f);
    // Очарованный до недееспособности и лежащий без хитов хода не делают. Их дело остаётся на следующий ход.
    const idle = me.health?.current === 0 || incapacitated(conditionsOf(me)), n = turns.get(me.id) ?? 0, script = idle ? async () => {} : plan[me.name]?.[n];
    if (!idle) turns.set(me.id, n + 1);
    say(f, `— Круг ${round}, ${me.name} (${me.health?.current ?? '?'}/${me.health?.max ?? '?'})${idle ? ', действовать не может' : ''}`);
    // Ошибка одного хода не останавливает бой: записана, снята, идём дальше.
    await stays(f, me, async () => {
      if (typeof script === 'function') await script(f);
      else if (script) for (const d of script) { if (viewOf(f).turn === me.id) await stays(f, me, () => deed(f, d)); }
      else if (!me.defeated) await strikeAll(f);
    });
    await stays(f, me, async () => { await each?.(f, me, round); });
    await settle(f);
    if (viewOf(f).turn === me.id && viewOf(f).initiative) await finish(f, me);
  }
}
async function stays(f: Fight, me: Token, run: () => Promise<unknown>) {
  try { await run(); } catch (error) {
    gap(f, `${me.name}: ${(error as Error).message.split('\n')[0]}`);
    await shot(f.stand, phoneOf(f, me.id) ?? f.stand.gm, 'ошибка хода').catch(() => {});
  }
}
/** Конец хода. На нём стол может спросить: легендарное действие, спасбросок. Ход уходит после ответа. */
async function finish(f: Fight, me: Token) {
  const { gm } = f.stand, phone = await driverOf(f, me), { revision } = viewOf(f).initiative!, over = () => viewOf(f).initiative?.revision !== revision;
  try {
    if (phone) await press(phone.page, phone.page.getByRole('button', { name: 'Конец хода', exact: true }), 'Конец хода');
    else await press(gm.page, gm.page.locator('[data-part=bench]').getByRole('button', { name: 'Следующий ход' }).first(), 'Следующий ход');
    for (let n = 0; n < 8 && !over(); n++) {
      await until('ход закончен', () => over() || viewOf(f).prompts?.length, 8000);
      await settle(f);
    }
    if (!over()) throw Error('Ход остался у ' + me.name);
  } catch (error) {
    gap(f, `${me.name}: ход не заканчивается: ${(error as Error).message.split('\n')[0]}`);
    await shot(f.stand, phone ?? gm, 'ход не кончается');
    // Дальше ход ведёт мастер: одна застрявшая кнопка не отменяет остальной бой.
    await asGm(f.stand, line => line.send({ type: 'advance', id: me.id, revision: line.view.initiative!.revision }));
    await until('ход закончен мастером', over, 8000);
  }
}
/** Мастер записывает действия логова в карточке существа: на счёте 20 стол спросит, какое сработало. */
export async function lairOf(f: Fight, name: string, acts: readonly string[]) {
  const { gm } = f.stand, { page } = gm, { id } = tokenOf(f, name);
  await page.locator(`[data-part=queue] [data-id="${id}"]`).first().dblclick();
  await press(page, page.locator('[data-part=lair-open]'), 'Логово');
  for (const [i, act] of acts.entries()) {
    await page.locator('[data-part=lair-words]').fill(act);
    await press(page, page.locator('[data-part=lair-add]'), 'Добавить');
    await until('логово записано', () => tokenOf(f, name).lair?.length === i + 1);
  }
  await shot(f.stand, gm, 'логово в карточке');
  await page.keyboard.press('Escape');
}
/** Счёт 20: логово действует раньше тех, кто медленнее. Одно и то же два круга подряд нельзя. */
async function lairActs(f: Fight) {
  const { page } = f.stand.gm, wait = () => viewOf(f).gap?.lairs?.find(l => !l.done);
  if (!wait()) return;
  const act = page.locator('[data-part=lair-act]:not([disabled]):not([aria-disabled=true])').first();
  try {
    await act.waitFor({ timeout: 4000 });
    say(f, 'Логово: ' + await act.innerText());
    await shot(f.stand, f.stand.gm, 'логово ждёт');
    await press(page, act, 'Действие логова');
    await until('логово сработало', () => !wait());
  } catch (error) { gap(f, 'Логово: ' + (error as Error).message.split('\n')[0]); await shot(f.stand, f.stand.gm, 'логово'); }
}
/** Свои кубики: игрок сам выбирает в карточке героя, кто кидает. */
export async function ownDice(f: Fight, name: string, mode: 'hand' | 'self' | 'table') {
  const phone = f.phones.get(name)!, me = () => phone.ear.view!.tokens.find(t => t.id === phone.ear.view!.self);
  // Значок героя есть только на лежащем телефоне у открытой карты.
  await turnPhone(phone, true);
  await enterMap(phone);
  await heroBadge(battle(phone.page)).tap();
  await phone.page.locator(`[data-dice-mode=${mode}]`).tap();
  await until(name + ' кидает: ' + mode, () => me()?.dice === mode);
  await shot(f.stand, phone, 'свои кубики');
  await phone.page.getByRole('button', { name: 'Закрыть', exact: true }).first().tap();
}

/** Отдых после боя: мастер зовёт, каждый жмёт «Отдыхать» на своём телефоне, раненые бросают кость хитов. */
export async function rest(f: Fight, kind: 'short' | 'long') {
  const { stand: { gm, tv } } = f, phase = () => tv.ear.view?.rest?.phase;
  // Мастер объявляет победу, только если врагов не осталось.
  if (viewOf(f).initiative) await endFight(f.stand, viewOf(f).tokens.some(t => t.kind !== 'hero' && sideOf(t) !== 'party' && !t.defeated) ? 'plain' : 'victory');
  const before = new Map([...f.phones].map(([name]) => [name, tokenOf(f, name).health!.current]));
  await gm.page.locator('[data-part=rest-open]').click();
  await gm.page.locator(`[data-part=rest-offer][data-id=${kind}]`).click();
  await until('отдых предложен', () => viewOf(f).rest);
  // Погибший не отдыхает: его телефон только показывает, кого ждут.
  const alive = [...f.phones].filter(([name]) => !viewOf(f).rest!.heroes.find(h => h.id === tokenOf(f, name).id)?.why), pages = alive.map(([, p]) => p.page);
  for (const page of pages) await page.locator('[data-part=rest-join]').tap();
  await until('группа отдыхает', () => phase() === 'rest');
  await shot(f.stand, tv, kind === 'short' ? 'короткий отдых' : 'долгий отдых');
  if (kind === 'short') for (const [name, phone] of alive) {
    const { current, max } = tokenOf(f, name).health!, die = phone.page.locator('[data-id^=d]:visible').first();
    if (current && current < max && await die.isVisible()) await die.tap();
    await until(name + ' видит кость', () => !current || current >= max || phone.ear.view?.rest?.dice?.length);
  }
  await shot(f.stand, [...f.phones.values()][0]!, 'отдых');
  for (const page of pages) { const done = page.locator('[data-part=rest-done]'); if (await done.isVisible()) await done.tap(); }
  // На отдыхе спрашивают умения: инфузии изобретателя, замена заклинаний.
  await settle(f);
  await until('отдых окончен', () => !phase() || phase() === 'over', 30_000);
  await shot(f.stand, [...f.phones.values()].at(-1)!, 'итог отдыха');
  for (const { page } of f.phones.values()) { const next = page.getByRole('button', { name: 'Дальше', exact: true }); if (await next.isVisible()) await next.tap(); }
  for (const [name] of f.phones) say(f, `${name}: хиты ${before.get(name)} → ${tokenOf(f, name).health!.current}`);
}
/** Итог: что не вышло. Пустой список значит, что всё сделано с экранов. */
export function verdict(f: Fight) {
  console.log(f.gaps.length ? 'Не вышло:\n' + f.gaps.map(g => ' • ' + g).join('\n') : 'Всё сделано с экранов');
  assert.deepEqual(f.gaps, [], 'Есть несделанное');
}
