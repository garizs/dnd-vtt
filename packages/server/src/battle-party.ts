import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { endsWithBattle } from '@garizs/dnd-core/engine/turns';
import { detachSource } from '@garizs/dnd-core/engine/life';
import { customBook } from './battle-custom.ts';
import { battleBook } from './battle-world.ts';
import { freshTurn, initial, type Active, type Actor } from '@garizs/dnd-core/engine/world';
import type { Token } from '@vtt/shared/table/protocol.ts';
import type { Campaign, Scene } from './locations.ts';

type Rename = (id: string) => string;

/** В копии сцены меняются адреса существ. Само наложение сохраняет номер,
 * поэтому ссылка на концентрацию и отмена действия продолжают работать. */
function rebind(a: Active, rename: Rename) {
  a.source = rename(a.source);
  a.bearer = rename(a.bearer);
  if (a.summoned) a.summoned = rename(a.summoned);
  for (const row of a.expiry) {
    if (row.owner) row.owner = rename(row.owner);
    if (row.moving) row.moving = rename(row.moving);
    if (row.action) row.action = rename(row.action);
    if (row.site) {
      const placed = rename(row.site);
      // Действие ловушки находится по адресу заново собранного места.
      a.ref=a.ref.replace('/'+row.site+'/', '/'+placed+'/');
      a.origin=a.origin.replace('/'+row.site+'/', '/'+placed+'/');
      row.site=placed;
    }
  }
  if (a.kind === 'zone') {
    if (a.follows) a.follows = rename(a.follows);
    a.spare = a.spare.map(rename);
  }
  for (const key of Object.keys(a.choices)) a.choices[key] = a.choices[key]!.map(rename);
}
function travels(a: Active, heroes: Set<string>) {
  return heroes.has(a.bearer) && a.kind !== 'zone' && a.kind !== 'being' && !a.expiry.some(e => e.site);
}

/** Снимает то, что держала концентрация, которой у хозяина больше нет. Возвращает, было ли что снимать. */
export function loseFocus(state: NonNullable<Scene['engine']>): boolean {
  const gone = new Set<string>();
  for (const a of state.active) {
    const by = state.actors[a.source];
    if (a.focus && by && by.focus !== a.focus || a.parent && gone.has(a.parent)) gone.add(a.key);
  }
  if (gone.size) state.active = state.active.filter(a => !gone.has(a.key));
  return !!gone.size;
}

export function followActors(scene: Scene, rename: Rename) {
  if (!scene.engine) return;
  const heroes = new Set(scene.tokens.filter(t => t.kind === 'hero').map(t => t.id));
  for (const a of scene.engine.active) if (travels(a, heroes)) rebind(a, rename);
}

/** Пока герои расставляются, в прежний бой ещё можно вернуться: его короткие наложения
 * не снимаем, но на новой карте не показываем и к броску инициативы не считаем. */
export function arriving(campaign: Pick<Campaign, 'left'>, scene: Scene): Scene {
  const { left } = campaign, { engine } = scene;
  if (!left || !engine || left.fight === scene.id || !scene.initiativeCall) return scene;
  return { ...scene, engine: { ...engine, active: engine.active.filter(a => !left.effects.includes(a.key)) } };
}

/** Положение, видимость и бюджет хода остаются у каждой карты.
 * Здоровье, запасы, облик и действующие на героя эффекты общие. */
export function carryParty(from: Scene, into: Scene) {
  if (!from.engine) return;
  const heroes = new Map(into.tokens.filter(t => t.kind === 'hero').map(t => [t.id, t]));
  const ids = new Set(heroes.keys());
  const state = into.engine ?? initial([]);
  let changed = false;
  for (const [id, token] of heroes) {
    const own = from.engine.actors[id];
    if (!own) continue;
    const local = state.actors[id];
    const actor = structuredClone(own);
    actor.position = local?.position ?? { x: token.x, y: token.y };
    actor.turn = local?.turn ?? freshTurn();
    actor.initiative = local?.initiative ?? 0;
    if (local?.hiddenFrom) actor.hiddenFrom = local.hiddenFrom;
    else delete actor.hiddenFrom;
    if (!isDeepStrictEqual(local, actor)) {
      changed = true;
      state.actors[id] = actor;
    }
  }
  const active = from.engine.active.filter(a => travels(a, ids));
  if (!isDeepStrictEqual(state.active.filter(a => travels(a, ids)), active)) {
    state.active = [...state.active.filter(a => !travels(a, ids)), ...structuredClone(active)];
    changed = true;
  }
  // Концентрация у героя одна на все карты: кончилась на этой, кончилась и там.
  if (loseFocus(state)) changed = true;
  if (changed) {
    state.clock.sequence = Math.max(state.clock.sequence, from.engine.clock.sequence);
    into.engine = state;
    into.battleRevision = (into.battleRevision ?? 0) + 1;
  }
}

export function copyBattle(from: Scene, into: Scene, rename: Rename) {
  if (!from.engine) return;
  const all = [...into.tokens, ...into.waves?.flatMap(w => w.tokens) ?? []];
  const copies = new Map(all.map(t => [t.id, t]));
  const actors: Actor[] = [];
  for (const u of Object.values(from.engine.actors)) {
    const token = copies.get(rename(u.id));
    if (!token) continue;
    const actor = structuredClone(u);
    actor.id = token.id;
    actor.turn = freshTurn();
    actor.initiative = 0;
    if (token.kind === 'mob') {
      actor.slots = { ...actor.slotMax };
      for (const supply of Object.values(actor.stock)) supply.used = 0;
      if (actor.pact) actor.pact.left = actor.pact.max;
    }
    if (actor.summonedBy) actor.summonedBy = rename(actor.summonedBy);
    if (actor.controller) actor.controller = rename(actor.controller);
    if (actor.mount) actor.mount = rename(actor.mount);
    if (actor.hiddenFrom) actor.hiddenFrom = actor.hiddenFrom.map(rename);
    for (const item of actor.items) {
      if (item.owner) item.owner = rename(item.owner);
      if (item.maker) item.maker = rename(item.maker);
    }
    actors.push(actor);
  }
  const state = initial(actors);
  state.clock.sequence = from.engine.clock.sequence;
  for (const a of from.engine.active) {
    if (a.kind === 'zone' || endsWithBattle(a) || a.expiry.some(e => e.site && !into.field?.some(p => p.uid===rename(e.site!)))) continue;
    const on = copies.get(rename(a.bearer));
    if (!on) continue;
    const effect = structuredClone(a);
    if (on.kind === 'mob' || a.expiry.some(e=>e.site)) rebind(effect, rename);
    state.active.push(effect);
  }
  into.engine = state;
  into.battleRevision = 1;
}

/** Ушедший в резерв уносит надетое на себя. Связи с картой при его уходе
 * снимаются той же операцией, что при исчезновении источника. */
export function waitInWave(scene: Scene, tokens: readonly Token[]) {
  if (!scene.engine) return;
  const book = customBook(battleBook, scene.tokens);
  for (const t of tokens) {
    const state = scene.engine;
    const actor = state.actors[t.id];
    if (!actor) continue;
    const own = state.active.filter(a => a.bearer === t.id && a.source === t.id && !a.focus && a.kind !== 'zone'
      && !a.expiry.some(e => e.site));
    const next = detachSource(state, t.id, book, () => randomUUID());
    const reserve = structuredClone(actor);
    delete reserve.focus;
    next.actors[t.id] = reserve;
    next.active.push(...own);
    scene.engine = next;
  }
}

/** Удалённые вручную фигуры не продолжают ход, не остаются в очереди и не
 * сохраняют концентрацию. Обычное отравление живёт свой срок и без источника. */
export function clearFigures(scene: Scene, removed: readonly Token[]) {
  const state = scene.engine;
  // Источник наложения мог стоять и на другой карте.
  removed = removed.filter(t => state?.actors[t.id] || state?.active.some(a => a.source === t.id));
  if (!state || !removed.length) return;
  const book = customBook(battleBook, [...scene.tokens, ...removed]);
  let after = state;
  for (const token of removed)
    after = detachSource(after, token.id, book, () => randomUUID());
  const dismissed = new Set(Object.keys(state.actors).filter(id => !after.actors[id]));
  scene.tokens = scene.tokens.filter(t => !dismissed.has(t.id));
  if (scene.initiative) {
    scene.initiative.order = scene.initiative.order.filter(id => !dismissed.has(id));
    if (scene.turn && dismissed.has(scene.turn)) scene.turn = after.clock.current || null;
    for (const id of dismissed) delete scene.initiative.scores[id];
  }
  scene.engine = after;
  scene.battleRevision = (scene.battleRevision ?? 0) + 1;
}
