/** Сверка экранов без браузера: чистые правила о том, что прислал стол. Их проверяет sim-checks.test.ts. */
import { statesOf } from '@vtt/shared/table/effects.ts';
import { footprint } from '@vtt/shared/table/footprint.ts';
import { visibleCell, visibleToken } from '@vtt/shared/table/fog.ts';
import { defaultGrid, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { enemyFor, stateNames } from '@vtt/shared/table/reveal.ts';

/** Какие шаги играть: все, один или от и до. */
export function chosenSteps(all: readonly string[], words?: string): Set<string> {
  if (!words) return new Set(all);
  const [from, to = from] = words.split('-').map(word => word.trim()), a = all.indexOf(from!), b = all.indexOf(to!);
  if (a < 0 || b < a) throw Error(`Шагов «${words}» в этом куске нет. Есть от ${all[0]} до ${all.at(-1)}`);
  return new Set(all.slice(a, b + 1));
}

/** Счётчики правок только растут, отмена сама остаётся в журнале и в списке отменённого, а последний удар экран показывает один раз.
 * Остального отмена не оставляет, и сюда ничего не добавляют, не проверив: пропущенное поле выглядело бы как чистая отмена. */
const grows = /(?:^|[.])(?:revision|\w+Revision|log|undo|combatUndo|sceneUndo|outcome|impacts)(?:[.]|$)/;
/** Номер карточки на проводе стол каждый раз выдаёт новый. */
const drawn = /battle[.]\d+[.]cards[.]\d+[.]id$/;
/** Поля, в которых расходятся два состояния, кроме счётчиков. */
export function unlike(before: unknown, after: unknown, path = ''): string[] {
  if (before === after || grows.test(path) || drawn.test(path)) return [];
  const short = (value: unknown) => (JSON.stringify(value) ?? 'нет').slice(0, 80);
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return [`${path}: ${short(before)} → ${short(after)}`];
  const [a, b] = [before, after] as Record<string, unknown>[];
  return [...new Set([...Object.keys(a!), ...Object.keys(b!)])].flatMap(key => unlike(a![key], b![key], path ? path + '.' + key : key));
}

const place = ({ x, y }: Token) => x + ':' + y;
/** Чего на экране игроков не бывает: фигуры скрытой или под туманом, имени неопознанной, волны до её прихода, целой карты под туманом,
 * мобов и названия сцены, которую мастер ещё готовит. words — всё, что написано на экране. */
export function hiddenHeard(gm: View, seen: View, words = ''): string[] {
  const text = JSON.stringify(seen) + ' ' + words, waves = gm.waves?.flatMap(({ tokens }) => tokens) ?? [];
  const elsewhere = gm.activeId !== undefined && gm.activeId !== gm.locationId;
  // Сцену, где бой уже начинали, игроки видели: в ней секрет только то, что скрыто.
  const ahead = elsewhere && !gm.sceneStatus;
  // Спутника героя игроки знают и под туманом: он есть в карточках хозяина. Союзника вплотную стол называет герою сам, см. friendsAtHand.
  const known = ({ id, figure, master }: Token) => figure?.side === 'party' && !!master || seen.atHand?.some(near => near.id === id);
  const covered = (token: Token) => token.hidden || !known(token) && (ahead || gm.fog !== undefined && !visibleToken(gm.fog, gm.grid ?? defaultGrid, token));
  const secret = [...gm.tokens.filter(token => token.kind === 'mob' && covered(token)), ...waves];
  const unknown = gm.tokens.filter(token => !secret.includes(token) && !token.hidden && token.reveal?.name === false);
  // Пока мастер в другой сцене, на виду фигуры той, что у игроков, и подпись показанной картинки.
  const shown = elsewhere ? [...gm.live?.tokens ?? [], ...seen.tokens].filter(({ id }) => !secret.some(token => token.id === id)) : [];
  const caption = elsewhere ? gm.presentation?.caption ?? '' : '';
  const open = [...[...gm.tokens.filter(token => !secret.includes(token) && !unknown.includes(token)), ...shown].map(({ name }) => name), caption];
  /** «Волк 2» в засаде не секрет, пока рядом стоит «Волк 1». */
  const own = ({ name }: Token) => !open.some(other => other?.includes(name.replace(/ \d+$/, '')));
  // Название бывает коротким и ищется целым словом: «Ход» не слышен в «Ходок».
  const title = ahead && gm.locationName, told = !!title && [gm.live?.locationName, gm.campaign?.name, caption].some(other => other?.includes(title));
  const titled = !!title && !told && text.split(title).some((after, i, parts) => i > 0 && !/[\p{L}\d]$/u.test(parts[i - 1]!) && !/^[\p{L}\d]/u.test(after));
  return [...secret.filter(({ id }) => text.includes(id)).map(({ name }) => `слышна скрытая фигура «${name}»`),
    ...[...secret, ...unknown].filter(own).filter(({ name }) => text.includes(name.replace(/ \d+$/, ''))).map(({ name }) => `видно имя «${name}»`),
    ...(titled ? [`видно название сцены «${title}»`] : []),
    // О тумане показанной сцены говорит сам экран, а мастер, только пока он в ней же.
    ...(seen.map && (seen.fog !== undefined || !elsewhere && gm.fog !== undefined) ? ['целая карта под туманом'] : [])];
}
/** Кусок рисунка сцены, из которой мастер уже ушёл: стол его законно не отдал, экран его не ждёт. Рисунок, что на экране сейчас, обязан быть. */
export const lateTile = (noise: string, seen?: View) => {
  const id = /\b404\b.*\/api\/table\/tiles\/([^/]+)\//.exec(noise)?.[1];
  return !!id && !!seen && id !== seen.art?.id;
};
type Row = NonNullable<Token['effects']>[number];
type Condition = Row['conditions'][number];
/** Состояния без тех, что входят в другие: стол не шлёт игрокам, что парализованный недееспособен. */
const main = (list: readonly Condition[] = []) => statesOf({ id: '', kind: 'mob', effects: [...new Set(list)].map(id => ({ key: id, uid: id, on: '', name: id, art: '', conditions: [id], mods: [], power: 0, since: { round: 0, turn: '', n: 0 }, until: [] })) } as unknown as Token);
const named = (list: readonly Condition[]) => stateNames.flatMap(([id, name]) => list.includes(id) ? [name] : []).join(', ') || 'ничего';
const shownHealth = (hp?: NonNullable<Token['enemy']>['hp']) => !hp ? 'ничего' : hp.mode === 'exact' ? hp.current + '/' + hp.max : hp.mode === 'bar' ? hp.percent + '%' : { whole: 'цел', wounded: 'ранен', defeated: 'повержен' }[hp.value];
/** Должна ли фигура мастера быть на этом экране. В бою игроки видят только освещённое и не за стеной: это говорит маска самого экрана. */
function owed(gm: View, seen: View, token: Token): boolean {
  const grid = gm.grid ?? defaultGrid;
  if (!visibleToken(gm.fog, grid, token)) return false;
  if (token.away || !gm.initiative) return !token.away || !!token.exiled;
  // Ушедшего на Эфирный план и невидимку, на которого глядит глаз заклинания, маска не объясняет.
  if (token.effects?.some(({ away }) => away)) return false;
  if (token.id === seen.self || token.kind === 'hero' && !seen.self) return true;
  return !token.effects?.some(e => e.conditions.includes('invisible')) && footprint(token).some(cell => visibleCell(seen.sightMask, grid, cell));
}
/** Эффекты своей фигуры: стол шлёт хозяину те же записи, а от вражеского умения только состояние под другим номером. */
function effectsApart(mine: Token, token: Token): string[] {
  const open = mine.effects?.filter(e => e.hide !== 'gm') ?? [], ids = new Set(open.map(({ uid }) => uid)), shown = new Set(token.effects?.map(({ uid }) => uid));
  const masked = ({ key }: Row) => open.some(e => (e.conditions as string[]).includes(key));
  return [...(token.effects ?? []).filter(e => !ids.has(e.uid) && !masked(e)).map(({ name }) => `на ${mine.name} «${name}», а у мастера этого нет`),
    ...open.filter(e => e.from === mine.id && !shown.has(e.uid)).map(({ name }) => `на ${mine.name} нет «${name}», а у мастера есть`)];
}
/** Чем экран игрока или ТВ отличается от экрана мастера: кто на карте, места, хиты, эффекты, состояния, круг, очередь и ход. */
export function disagreements(gm: View, seen?: View): string[] {
  if (!seen || seen.paused || seen.presentation || gm.activeId !== undefined && gm.activeId !== gm.locationId) return [];
  const own = new Map(gm.tokens.map(token => [token.id, token])), there = new Map(seen.tokens.map(token => [token.id, token])), found: string[] = [];
  const name = (id: string) => own.get(id)?.name ?? '?', row = (ids: readonly string[]) => ids.map(name).join(', ') || 'пусто';
  for (const token of seen.tokens) {
    const mine = own.get(token.id);
    if (!mine) { found.push(`лишняя фигура «${token.name}»`); continue; }
    if (place(token) !== place(mine)) found.push(`${mine.name} стоит на ${place(token)}, а у мастера на ${place(mine)}`);
    if (!token.defeated !== !mine.defeated) found.push(`${mine.name} ${token.defeated ? 'повержен' : 'не повержен'}, а у мастера наоборот`);
    // Хиты числами стол шлёт только хозяину, остальным о мобе говорит то, что открыл мастер.
    const hits = ({ current, max, temp }: NonNullable<Token['health']>) => `${current}/${max}${temp ? ' и временных ' + temp : ''}`;
    if (token.health && mine.health && hits(token.health) !== hits(mine.health)) found.push(`у ${mine.name} хиты ${hits(token.health)}, а у мастера ${hits(mine.health)}`);
    const [told, due] = [shownHealth(token.enemy?.hp), shownHealth(enemyFor(mine)?.hp)];
    if (told !== due) found.push(`о хитах ${mine.name} сказано «${told}», а по мастеру «${due}»`);
    const [seenStates, dueStates] = [main(token.states), main(mine.effects?.filter(e => e.hide !== 'gm').flatMap(e => e.conditions))];
    if (seenStates.join() !== dueStates.join()) found.push(`состояния ${mine.name}: ${named(seenStates)}, а у мастера ${named(dueStates)}`);
    if (token.id === seen.self) found.push(...effectsApart(mine, token));
    for (const laid of token.laid ?? []) if (!mine.effects?.some(({ uid, hide }) => uid === laid.uid && hide !== 'gm')) found.push(`на ${mine.name} «${laid.name}», а у мастера этого нет`);
  }
  for (const token of gm.tokens) if (!there.has(token.id) && owed(gm, seen, token)) found.push(`${token.name} не виден, а у мастера стоит на ${place(token)}`);
  if ((seen.initiative?.round ?? 0) !== (gm.initiative?.round ?? 0)) found.push(`круг ${seen.initiative?.round ?? 'нет'}, а у мастера ${gm.initiative?.round ?? 'нет'}`);
  // Герой, которого ждут на карте, свою фигуру получает, а в очереди его ещё нет.
  const order = seen.initiative?.order ?? [], due = (gm.initiative?.order ?? []).filter(id => { const token = there.get(id); return token && (!token.away || token.exiled); });
  if (order.join() !== due.join()) found.push(`очередь ${row(order)}, а у мастера ${row(due)}`);
  const turn = gm.turn && there.has(gm.turn) ? gm.turn : null;
  if ((seen.turn ?? null) !== turn) found.push(`ход не того: ${seen.turn ? name(seen.turn) : 'ничей'}, а у мастера ${turn ? name(turn) : 'ничей'}`);
  return found;
}
