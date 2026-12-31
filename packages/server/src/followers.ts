import { initial, freshTurn } from '@garizs/dnd-core/engine/world';
import { turnOf } from '@garizs/dnd-core/engine/initiative';
import { freshMovement } from '@vtt/shared/table/movement-speed.ts';
import { sideOf } from '@vtt/shared/table/footprint.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { carryParty, clearFigures } from './battle-party.ts';
import { freshKeys } from './fields.ts';
import type { Campaign, Scene } from './locations.ts';

/* Скакун, зверь и защитник идут туда же, куда хозяин. Герой есть на каждой карте, спутник только на одной:
 * на той, что видит группа. Хиты, запасы и срок он уносит с собой, место, ход и скрытность остаются у карты. */

/** Свой ли это спутник героя с такой карты, и может ли он уйти: павший, враждебный и неподвижный остаются. */
function goes(scene: Scene, token: Token, heroes: ReadonlySet<string>): boolean {
  const { master } = token, unit = scene.engine?.actors[token.id];
  return !!master && heroes.has(master.id) && !master.gone && !master.loose && !token.defeated && sideOf(token) !== 'enemy'
    && !!unit && !unit.dead && Object.values(unit.speed).some(feet => !!feet)
    && scene.engine!.active.some(a => a.kind === 'being' && a.bearer === token.id && a.source === master.id);
}
export const heroesOf = ({ tokens }: Scene) => new Set(tokens.filter(t => t.kind === 'hero').map(t => t.id));
/** Спутник героя: в копию сцены он не попадает, он один, как сам герой. */
export const companionsOf = (scene: Scene): Token[] => {
  const heroes = heroesOf(scene);
  return scene.tokens.filter(t => goes(scene, t, heroes));
};
/** Есть ли у него свой ход, решает запись, которая его призвала. */
export const takesTurn = ({ engine }: Scene, id: string) => !engine || turnOf(engine, id) !== 'none';

/** Спутники уходят с одной карты на другую. Там они за краем, пока не встанет хозяин: см. arrive.
 * keep: карта та же, под другим номером, и стоят они там же. */
export function moveCompanions(from: Scene, into: Scene, keep = false): void {
  if (from === into) return;
  const heroes = heroesOf(into), mates = companionsOf(from).filter(t => heroes.has(t.master!.id));
  if (!mates.length) return;
  const { engine } = from, ids = new Set(mates.map(t => t.id));
  const state = into.engine ??= initial([]);
  // Отмена могла вернуть прежнего на эту карту. Верен тот, кто был в игре.
  into.tokens = into.tokens.filter(t => !ids.has(t.id));
  state.active = state.active.filter(a => !ids.has(a.bearer));
  for (const mate of mates) {
    const token: Token = { ...structuredClone(mate), movement: freshMovement(mate.movement!) };
    for (const key of [...freshKeys, 'spent'] as const) delete token[key];
    delete token.exiled;
    if (!keep) token.away = true;
    into.tokens.push(token);
    const { hiddenFrom, ...unit } = structuredClone(engine!.actors[mate.id]!);
    state.actors[mate.id] = { ...unit, turn: freshTurn(), initiative: 0 };
  }
  state.active.push(...structuredClone(engine!.active.filter(a => ids.has(a.bearer) && a.kind !== 'zone' && !a.expiry.some(e => e.site))));
  state.clock.sequence = Math.max(state.clock.sequence, engine!.clock.sequence);
  into.battleRevision = (into.battleRevision ?? 0) + 1;
  from.tokens = from.tokens.filter(t => !ids.has(t.id));
  clearFigures(from, mates);
  // С прежней карты ушёл спутник, а не его хозяин: связь с ним и концентрация у героя целы.
  carryParty(into, from);
}

/** После смены карты. */
export function followHeroes(before: Campaign, draft: Campaign): void {
  if (before.activeId === draft.activeId) return;
  const left = draft.scenes.find(s => s.id === before.activeId), shown = draft.scenes.find(s => s.id === draft.activeId);
  if (left && shown) moveCompanions(left, shown);
}

/** Отмена перехода. Кого на новой карте не трогали, того запись вернула на прежнее место сама.
 * Раненый там или призванный позже приходит с нынешними числами и встаёт у хозяина. */
export function returnCompanions(current: Campaign, draft: Campaign, touched: (id: string) => boolean): void {
  const left = current.scenes.find(s => s.id === current.activeId), shown = draft.scenes.find(s => s.id === draft.activeId);
  if (!left || !shown || shown.id === left.id) return;
  const mates = companionsOf(left), ids = new Set(mates.map(t => t.id)), there = draft.scenes.find(s => s.id === left.id);
  if (!mates.length) return;
  const came = new Set(mates.filter(t => touched(t.id) || !shown.tokens.some(now => now.id === t.id)).map(t => t.id));
  const live = structuredClone(left);
  live.tokens = live.tokens.filter(t => !ids.has(t.id) || came.has(t.id));
  moveCompanions(live, shown);
  if (!there) return;
  there.tokens = there.tokens.filter(t => !ids.has(t.id));
  clearFigures(there, mates);
  carryParty(shown, there);
}
