import { cardArt, fileForArt, noArt } from '@garizs/dnd-ui/drawings';
export { cardArt };
import { divisionOf, type Division } from '@garizs/dnd-core/engine/shares';
import { footprint } from '@garizs/dnd-core/engine/arena';
import { areaCells, areaPolygon } from '@garizs/dnd-core/geometry/areas';
import type { Ability } from '@garizs/dnd-core/mechanic';
import type { Fact, Price, TurnCost } from '@garizs/dnd-ui/model';
import type { AreaShape, TokenMark, TokenView } from '@garizs/dnd-ui/play';
import type { ActView } from '@garizs/dnd-ui/table/model';
import type { BattleCard, BattleForecast, BattlePick, BattlePlay, BattlePreview, BattlePrice, BattleTurn } from '../../../shared/src/table/battle.ts';
import type { AnswerPreview } from '../../../shared/src/table/prompts.ts';
import { defaultGrid, inBounds, sameCell, type Cell, type Token, type View } from '../../../shared/src/table/protocol.ts';
import { feetPerCell } from '../../../shared/src/table/distance.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Send } from './connection.ts';
import { msg } from './i18n.ts';
import { abilityNames } from './mechanic-row.ts';

const labels: Record<BattlePrice['kind'], string> = {
  interaction: msg('Предмет'), action: msg('Действие'), reaction: msg('Реакция'), attack: msg('Удар'), bonus: msg('Бонусное действие'),
  pool: msg('Запас'), hp: msg('Хиты'), hitDice: msg('Кость хитов'), slot: msg('Ячейка'), item: msg('Предмет'),
  feet: msg('фт'), legendary: msg('Легендарное действие'), effect: msg('Завершить'), exhaustion: msg('Истощение'),
};
const costOf = (kind: BattlePrice['kind']): TurnCost | undefined =>
  kind === 'attack' ? 'action' : kind === 'action' || kind === 'reaction' || kind === 'bonus' ? kind : undefined;
export function battlePrice(costs: readonly BattlePrice[]): Price | undefined {
  const all = costs.map((p): Price => {
    const kind = costOf(p.kind);
    if (kind) return { kind, text: '' };
    if (p.kind === 'slot' && p.level) return { kind: 'slot', level: p.level, source: p.pact ? 'pact' : 'ordinary' };
    return { kind: 'label', text: [p.count === 1 ? undefined : p.count, p.name ?? labels[p.kind]].filter(Boolean).join(' ') };
  });
  return all.length > 1 ? { kind: 'all', prices: all } : all[0];
}
/** Одно и то же дело: различаться может только способ, `part`. Круг, рука и цена в главном делают его другим. */
const deedOf = (c: BattleCard) => JSON.stringify([c.category, c.art, c.name, c.arm, c.weapon, c.item, c.source, c.level, c.costs.some(p => p.pact), cardTile(c).cost]);
/** Способы одного дела: их выбирают уже в прицеле, а кнопка на дуге одна. */
export function waysOf(cards: readonly BattleCard[], card: BattleCard): BattleCard[] {
  if (!card.art || !card.part) return [card];
  const key = deedOf(card), same = cards.filter(c => c.part && c.art === card.art && deedOf(c) === key);
  return new Set(same.map(c => c.part)).size === same.length ? same : [card];
}
/** По одной карточке на дело: одинаковые рисунки рядом ничего не говорят. Способ выбирают в прицеле. */
export const deedsOf = (cards: readonly BattleCard[]) => cards.filter(c => {
  const ways = waysOf(cards, c);
  return c === (ways.find(way => !way.reason) ?? ways[0]);
});
/** Имя на телефоне. Способ нужен в нём, только когда рядом есть такая же вторая карточка, а выбрать её в прицеле нельзя. */
export const titleOf = (cards: readonly BattleCard[], card: BattleCard) =>
  waysOf(cards, card).length > 1 || !cards.some(c => c !== card && c.name === card.name && c.part !== card.part && c.level === card.level) ? card.name : cardName(card);
export const cardName = (c: BattleCard) => c.part && !c.weapon && c.name !== c.part ? c.name + ' · ' + c.part : c.name;
/** Рисунок по одной ссылке на запись: у вопроса и у метки карточки нет. */
export const refArt = (ref?: string) => {
  const id = ref?.replace(/^\w+:/, '');
  return id && [ref!, 'spell:' + id, 'feature:' + id, 'feature:base:' + id, 'condition:' + id, 'item:' + id].find(key => !!fileForArt(key)) || undefined;
};
/** Рисунок того, что действует: пустого места вместо знака не бывает. */
export const markArt = (ref: string) => refArt(ref) ?? noArt;
export function cardTile(c: BattleCard): ActView {
  const slot = c.costs.find(p => p.kind === 'slot');
  const cost = c.costs.map(p => costOf(p.kind)).find(Boolean) ?? 'free';
  return { id: c.id, name: cardName(c), art: cardArt(c), cost, ...(c.reason && { reason: c.reason }),
    ...(slot?.level && { slot: { level: slot.level, source: slot.pact ? 'pact' : 'spell' } }),
    legendary: c.costs.find(p => p.kind === 'legendary')?.count };
}
const outline: Partial<Record<NonNullable<BattleCard['aim']['shape']>['s'], 'circle' | 'square' | 'cone' | 'line'>> = { sphere: 'circle', cylinder: 'circle', cube: 'square', cone: 'cone', line: 'line', wall: 'line' };
export function battleFacts(card: BattleCard, preview?: BattleForecast): Fact[] {
  const facts: Fact[] = (card.gives ?? []).map(g => g.kind === 'effects' && preview?.extra ? { ...g, parts: [...g.parts, ...preview.extra] }
    : g.kind === 'save' && g.ability in abilityNames ? { ...g, ability: abilityNames[g.ability as Ability] } : g);
  const { range, long, max, shape } = card.aim;
  if (range) facts.push({ kind: 'range', text: (long ? range + '/' + long : range) + msg(' фт') });
  if (shape?.size) facts.push({ kind: 'area', text: shape.size + msg(' фт'), ...(outline[shape.s] && { shape: outline[shape.s] }) });
  if (max && max > 1) facts.push({ kind: 'target', text: '×' + max });
  if (preview?.reason) facts.push({ kind: 'reason', text: preview.reason });
  return facts;
}
/** Начало стены — пересечение сетки. Размер и угол одинаковы у подсветки и команды. */
export function wallOutline(aim: BattleCard['aim'], pick: BattlePick) {
  const shape = aim.shape;
  if (aim.kind !== 'area' || !shape || shape.s !== 'wall' || !pick.point) return;
  const projected = footprint({ ...shape, crossing:true, direction:pick.direction }, pick.point);
  const { kind, origin, size, width, angle, hollow } = projected;
  return { kind, origin, size, width, angle: (angle + 360) % 360, ...(hollow && { hollow }) };
}
export function intent(turn: BattleTurn, card: BattleCard, pick: BattlePick): BattlePlay {
  const area = wallOutline(card.aim, pick);
  if (area) {
    const { point, direction, ...params } = pick;
    pick = { ...params, area };
  }
  const least = card.aim.shape?.least;
  if (least !== undefined) pick = { ...pick, size:card.aim.shape!.size };
  const { id, revision, initiativeRevision } = turn;
  return { type: 'battle', id, revision, initiativeRevision, card: card.id, pick: card.aim.spare ? { spare: [], ...pick } : pick };
}

export interface Selection {
  card: string; pick: BattlePick; division?: Division;
  extent?: { ring: boolean; size: number };
}
export function shapeFor(card: BattleCard, extent?: Selection['extent']) {
  const { aim } = card, { shape } = aim;
  if (!shape || !extent) return card;
  if (shape.least !== undefined) return { ...card, aim:{ ...aim, shape:{ ...shape, size:Math.max(shape.least, Math.min(extent.size, shape.size)) } } };
  if (aim.kind !== 'area' || shape.s !== 'wall') return card;
  const fitted = extent.ring && shape.maxRing ? { ring: Math.min(extent.size, shape.maxRing) } : { size: Math.min(extent.size, shape.size) };
  return { ...card, aim: { ...aim, direction: !('ring' in fitted), shape: { ...shape, ...fitted } } };
}
export type AttackMode = NonNullable<BattlePick['mode']>;
export interface ExtentPicker {
  size: number; max: number; min?: number; maxRing?: number; ring?: boolean; label?: string; disabled?: boolean;
  onChange(ring: boolean, size: number): void;
}
export interface Pointer { token?: string; at?: Cell; place?: string }
/** Ответ в чужой ход: реакция моба, которую зовёт мастер, и отпущенная подготовка. */
export const byReaction = (c: BattleCard) => c.costs.some(p => p.kind === 'reaction');
export const byName = (a: BattleCard['aim']) => a.kind === 'target' || a.kind === 'object' || a.kind === 'either';
export function ready(a: BattleCard['aim'], pick: BattlePick) {
  if (a.kind === 'self' || (a.strike || a.loose) && pick.point) return true;
  if (byName(a)) return (pick.targets?.length ?? 0) >= (a.min ?? 1);
  if (a.kind === 'cells' || a.kind === 'path') return !!pick.cells?.length;
  return (a.fromSelf || !!pick.point) && (!a.direction || !!pick.direction);
}
export function pointPick(a: BattleCard['aim'], before: BattlePick, { token, at, place }: Pointer, preview = false): BattlePick | undefined {
  if (a.spare && token && ready(a,before)) {
    if (preview) return before;
    const saved = before.spare ?? [];
    if (saved.includes(token)) return { ...before, spare:saved.filter(id => id !== token) };
    if (typeof a.spare === 'number' && saved.length >= a.spare) return;
    return { ...before, spare:[...saved,token] };
  }
  if (byName(a)) {
    if ((a.strike || a.loose) && !token && at) return { point:{x:at.x,y:at.y}, ...(place && { place }) };
    if (!token || a.targets && !a.targets.includes(token)) return;
    const targets = before.targets ?? [];
    if (!a.repeat && targets.includes(token)) return preview ? before : { targets: targets.filter(t => t !== token) };
    if (a.max === 1 || !a.max) return { targets: [token] };
    if (targets.length >= a.max) return;
    return { targets: [...targets, token] };
  }
  if (!at) return;
  const point = { x: at.x, y: at.y };
  if (a.kind === 'cells' || a.kind === 'path') {
    const list = before.cells ?? [];
    if (list.some(p => sameCell(p, point))) return preview ? before : { cells: list.filter(p => !sameCell(p, point)) };
    if (list.length >= (a.max ?? a.shape?.size ?? 1)) return;
    return { cells: [...list, point] };
  }
  if (a.direction && (a.fromSelf || before.point)) return { ...(before.point && { point:before.point }), direction:point };
  return { point };
}
let queryNumber = 0;
type Asked<C> = C extends unknown ? Omit<C, 'query'> : never;
/** Что ответит стол на это действие или эту клетку. Ничего не тратит. */
export function usePreview(send: Send, cmd?: Asked<BattlePreview | AnswerPreview>) {
  const [reply, publish] = useState<{ key: string; value: BattleForecast }>();
  const latest = useRef(send);
  latest.current = send;
  const key = cmd && JSON.stringify(cmd);
  useEffect(() => {
    if (!cmd || !key) return;
    let current = true;
    const query = 'p' + ++queryNumber;
    const timer = setTimeout(() => {
      latest.current({ ...cmd, query }, (_, response) => {
        const value = response?.forecast;
        if (current && value?.query === query) publish({ key, value });
      });
    }, 40);
    return () => { current = false; clearTimeout(timer); };
  }, [key]);
  return reply?.key === key ? reply?.value : undefined;
}
function field(card: BattleCard, aim: BattlePick, me: Token, view: View) {
  const { shape, fromSelf } = card.aim, where = fromSelf ? me : aim.point;
  if (!shape || !where || shape.s === 'cells') return;
  const projected = wallOutline(card.aim,aim) ?? footprint({ ...shape, direction: aim.direction }, where);
  const points = areaPolygon(projected);
  const outline: AreaShape = points.length ? { polygon: points } : { circle: projected.origin, radius: projected.size / feetPerCell };
  return { shape: outline, cells: areaCells(projected, view.grid ?? defaultGrid) };
}
/** Клетки, которые займёт фигура с такой стороной. За край карты отметка не выходит. */
export const standing = (at: Cell, width: number, view: View): Cell[] => Array.from({ length: width * width }, (_, i) => ({ x: at.x + i % width, y: at.y + Math.floor(i / width) }))
  .filter(cell => inBounds(cell, view.grid ?? defaultGrid));
/** Выбранное место на карте: одна клетка, место всего тела или названные клетки. bad: стол туда не пустит. */
export function placeOf(aim: BattleCard['aim'], pick: BattlePick, forecast: BattleForecast | undefined, view: View) {
  const one = (aim.kind === 'point' || aim.strike || aim.loose) && pick.point;
  return { cells: one ? standing(one, forecast?.width ?? aim.width ?? 1, view) : pick.cells ?? [], bad: forecast?.legal === false };
}
export function useBattleHand(view: View, me: Token | undefined, send: Send, disabled: boolean, hover?: Pointer, secret = false) {
  const [selection, change] = useState<Selection>();
  /** The word of the GM about the roll of the attack in the hand: the table counts the rest by itself. */
  const [lean, setLean] = useState<{ card: string; mode: AttackMode }>();
  function select(next?: Selection) {
    change(prev => next && prev?.card === next.card && prev.extent && !next.extent ? { ...next, extent:prev.extent } : next);
  }
  const turn = view.battle?.find(t => t.id === me?.id);
  const cards = turn?.cards ?? [];
  const source = cards.find(c => c.id === selection?.card);
  const card = useMemo(() => source && shapeFor(source,selection?.extent), [source,selection?.extent]);
  const draft: BattlePick = card ? selection!.pick : {};
  const shape = source?.aim.shape;
  const wall: ExtentPicker | undefined = card && card.aim.kind === 'area' && shape?.s === 'wall' && (shape.maxRing || shape.size > 5) ? {
    size:card.aim.shape!.ring ?? card.aim.shape!.size, max:shape.size, maxRing:shape.maxRing, ring:!!card.aim.shape!.ring,
    disabled, onChange:(ring:boolean,size:number) => {
      const {direction,...rest} = draft;
      change({card:card.id,pick:ring?rest:draft,extent:{ring,size}});
    },
  } : undefined;
  const range: ExtentPicker | undefined = card && shape?.least !== undefined && shape.least < shape.size ? { size:card.aim.shape!.size, min:shape.least, max:shape.size,
    label:shape.s === 'sphere' || shape.s === 'cylinder' ? msg('Радиус') : msg('Сторона'), disabled,
    onChange:(_:boolean,size:number) => change({ card:card.id, pick:draft, extent:{ ring:false, size } }) } : undefined;
  const extents = wall ?? range;
  const ids = draft.targets ?? [];
  const pool = card?.aim.shares;
  const share = pool && ids.length ? divisionOf(pool,ids,selection?.division) : undefined;
  const pick = share ? { ...draft, shares:share.shares } : draft;
  const division = pool && ids.length && card ? { total:pool, ids, view, division:selection?.division,
    onChange: (next: Division) => select({ card:card.id, pick:draft, division:next }), disabled } : undefined;
  const drop = () => { select(undefined); setLean(undefined); };
  useEffect(() => { if (!card && selection) drop(); }, [card, selection]);
  const strikes = !!card?.gives?.some(g => g.kind === 'attack'), mode = strikes && lean?.card === card!.id ? lean.mode : 'normal';
  const ways = strikes ? { mode, onMode: (mode: AttackMode) => setLean({ card: card!.id, mode }) } : undefined;
  const told = (pick: BattlePick): BattlePick => mode === 'normal' ? pick : { ...pick, mode };
  const can = !!card && ready(card.aim, pick) && (!share || share.valid);
  function locate(p: Pointer): Pointer {
    const at = p.at;
    if (!card?.aim.strike || p.token || !at) return p;
    const place = view.field?.find(s => s.strike?.some(c => sameCell(c, at)));
    return place ? { ...p, place:place.uid } : p;
  }
  const pending = !can && hover && card && pointPick(card.aim, pick, locate(hover), true) || pick;
  const forecast = usePreview(send, turn && card && !disabled && ready(card.aim, pending) ? { ...intent(turn, card, told(pending)), type: 'battlePreview' } : undefined);
  const overlay = useMemo(() => card && me && field(card, pending, me, view), [card, me, view, pending]);
  const place = card && placeOf(card.aim, pending, forecast, view);
  const marks = new Map<string, TokenMark>(), odds = new Map<string, TokenView['odds']>(), covers = new Map<string, 2 | 5>();
  if (card) {
    if (byName(card.aim)) for (const id of card.aim.targets ?? []) marks.set(id, 'possible');
    for (const id of pending.targets ?? []) marks.set(id, 'target');
    for (const t of forecast?.targets ?? []) {
      marks.set(t.id, 'target');
      if (t.cover) covers.set(t.id, t.cover);
      if (t.chance != null) odds.set(t.id, { percent: Math.round(t.chance * 100), mode: t.adv ? 'advantage' : t.dis ? 'disadvantage' : 'normal' });
    }
    for (const id of pick.spare ?? []) marks.set(id, 'spared');
  }
  function commit(choice = pick, action = card) {
    if (!action || action.reason || !turn || disabled || !ready(action.aim, choice)) return;
    send({ ...intent(turn, action, told(choice)), ...(secret && { private: true as const }) }, drop);
  }
  function take(id: string, immediate = false) {
    const c = cards.find(c => c.id === id);
    if (!c || c.reason || disabled) return;
    if (immediate && c.aim.kind === 'self' && !c.aim.spare) return commit({}, c);
    if (id === card?.id) return drop();
    select({ card: id, pick: {} });
  }
  function point(pointer: Pointer, quick = false) {
    if (disabled || !card) return;
    if (pointer.token && card.aim.spare && can && !pick.spare?.includes(pointer.token)
      && !forecast?.targets.some(t => t.id === pointer.token)) return false;
    const aim = pointPick(card.aim, pick, locate(pointer));
    if (!aim) return false;
    if (quick && ready(card.aim, aim) && !card.aim.shares && !card.aim.spare && !card.aim.repeat && !(card.aim.max && card.aim.max > 1) &&
        card.aim.kind !== 'cells' && card.aim.kind !== 'path') commit(aim);
    else select({ card: card.id, pick: aim, division: selection?.division });
    return true;
  }
  return { turn, cards, card, pick, division, wall: extents, ways, can, marks, odds, covers, forecast, overlay, place, select, take, point, commit, drop };
}
export type BattleHand = ReturnType<typeof useBattleHand>;
