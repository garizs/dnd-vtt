import { loseFocus } from './battle-party.ts';
import { isExhaustion } from '@garizs/dnd-core/data/states';
import type { ActiveEffect } from '@garizs/dnd-core/mechanic';
import { randomUUID } from 'node:crypto';
import { reviseActions } from '@vtt/shared/table/actions.ts';
import { fillFog, validateFog } from '@vtt/shared/table/fog.ts';
import { fits, onBody, span } from '@vtt/shared/table/footprint.ts';
import { defaultGrid, groupOf, maxHeroes, type Grid, type Token } from '@vtt/shared/table/protocol.ts';
import { buildTag } from '@vtt/shared/table/reconcile.ts';
import { hasRelief, reliefUnder, spansRelief, type Relief } from '@vtt/shared/table/relief.ts';
import { rescaling } from '@vtt/shared/table/rescale.ts';
import { numberWaves, type Wave } from '@vtt/shared/table/scenes.ts';
import { diff, revert, same, type Patch, type Reverting, type Undo } from './changes.ts';
import { clockOf } from './battle-flags.ts';
import { markAside, sendAside } from './aside.ts';
import { expected, leave, nearest, offstage, stands } from './entry.ts';
import { bindingFields, described, type Binding } from './fields.ts';
import type { TextsChange } from './hero-store.ts';
import { heroChange, heroTag, liveFields, takeBack, type HeroChange } from './hero-back.ts';
import { returnCompanions } from './followers.ts';
import { arrive, currentScene, fromFormer, insertScene, noteQueue, partyChanged, publicQueue, spawnCell, syncParty, syncRoster, underway, type Campaign, type Scene } from './locations.ts';
import { quietly } from './maps.ts';
import { keepsNumber, numbered } from './mob-names.ts';
import { endLabels } from './session-results.ts';
import type { RestRecord } from '@vtt/shared/table/rest.ts';
import { draftCampaign, resizeMask } from './terrain.ts';
import { asInJournal, followBack, followIn, forJournal } from './twins.ts';

/** One field of one owner, or a creature, a location or a sheet that appeared or left. */
export type Change =
  | { of: 'campaign' | 'scene' | 'token' | 'sheet'; scene?: string; id?: string; field: string; patch: Patch; size?: [number, number];
      /** The board of a draft has got cells of another size and everything on it has moved with the picture, see carry. */ scaled?: true;
      /** The number of the action budget, when the end of a fight has dropped it. */ budget?: number;
      /** Another number of a mob instead of one the players have not read, see mob-names.ts. */ unread?: true;
      /** Была ли цифра частью имени или её выдал стол. Старые записи этого не хранят. */
      previousNumber?: Token['dealt'] | null }
  | { of: 'creature'; scene: string; id: string; was?: Token; at?: number;
      /** The GM had put the hero aside. One who was only choosing a place is off the map too, and is awaited. */ aside?: true }
  | { of: 'location'; id: string; was?: Scene; at?: number }
  | { of: 'seat'; id: string; was?: Binding }
  /** The sheet itself, whole. What the table counts in it goes the usual way, field by field. */
  | HeroChange
  /** A rest writes the copy of the player and makes no new sheet. tag: the sheet after it. */
  | { of: 'copy'; id: string; tag: string; was: string }
  /** The level the GM has allowed. */
  | { of: 'grow'; id: string; from?: number; to?: number }
  /** The texts of the player lie outside of the campaign, and so does their way back: see returnTexts. */
  | TextsChange
  | { of: 'order'; from: string[]; to: string[] };
type FieldChange = Extract<Change, { field: string }>;
type Dict = Record<string, unknown>;
type Fight = Pick<Scene, 'turn' | 'initiative'>;

const groups: Record<string, string[]> = { place: ['x', 'y', 'away', 'exiled'], board: ['map', 'asset', 'grid'], fight: ['turn', 'initiative'] };
const pick = (owner: object, keys: string[]) => Object.fromEntries(keys.map(key => [key, (owner as Dict)[key]]));
// The journal keeps no empty values: what it doesn't name was absent.
function put(owner: object, keys: string[], from: object) {
  for (const key of keys) {
    const value = (from as Dict)[key];
    if (value === undefined) delete (owner as Dict)[key];
    else (owner as Dict)[key] = value;
  }
}
const waiting = (scene: Scene) => (scene.waves ?? []).flatMap(w => w.tokens);
const boardOf = (scene: Scene): Grid => scene.grid ?? defaultGrid;
// A hero's walking speed is the same in every scene. The load is dragged across one map.
const ownMovement = new Set(['spent', 'odd', 'byMode', 'been', 'mode', 'dragging', 'towing']);

/** Everything that differs, described field by field. `main` is the scene of the
 * command: what a hero shares between scenes is written down there and once. */
export function compare(before: Campaign, after: Campaign, main: string): Change[] {
  const changes: Change[] = [], written = forJournal(before, after);
  const met = new Set<string>();
  const rebuilt = new Map(Object.entries(after.sheets ?? {}).flatMap(([id, b]) => {
    const a = before.sheets?.[id], change = a && (a.n ?? 0) !== (b.n ?? 0) && heroChange(before, after, id);
    return change ? [[id, change] as const] : [];
  }));
  function fields(owner: Pick<FieldChange, 'of' | 'scene' | 'id' | 'size'>, a: object, b: object, shared = true) {
    const seen = new Set<string>();
    for (const [field, row] of Object.entries(described[owner.of])) {
      let undo: Undo = row.undo;
      if (!undo || (!shared && row.hero === 'party')) continue;
      // Of a new sheet only what the table counts goes on by itself. The rest returns together with the sheet.
      if (owner.id && rebuilt.has(owner.id) && !liveFields[owner.of]?.(field)) continue;
      if (typeof undo === 'object' && 'group' in undo) {
        const { group } = undo;
        if (seen.has(group)) continue;
        seen.add(group);
        const from = pick(a, groups[group]!), to = pick(b, groups[group]!);
        const scaled = group === 'board' && !!from.asset && from.asset === to.asset && !!quietly(before, a as Scene) && !!rescaling(boardOf(a as Scene), boardOf(b as Scene));
        if (!same(from, to)) changes.push({ ...owner, field: group, patch: { k: 'v', from, to }, ...(scaled && { scaled: true as const }) });
        continue;
      }
      if (!shared && row.hero === 'parts' && typeof undo === 'object' && 'parts' in undo) {
        undo = { parts: Object.fromEntries(Object.entries(undo.parts!).filter(([key]) => ownMovement.has(key))) };
      }
      const patch = diff(undo, (a as Dict)[field], (b as Dict)[field]);
      const budget = field === 'actions' && !(b as Token).actions ? (a as Token).actions?.revision : undefined;
      const unread = owner.of === 'token' && field === 'name' && numbered(a as Token, b as Token);
      const renumbered = owner.of === 'token' && field === 'name' && !same((a as Token).dealt, (b as Token).dealt);
      if (patch) changes.push({ ...owner, field, patch, budget, ...(unread && { unread }),
        ...(renumbered && { previousNumber: (a as Token).dealt ?? null }) });
    }
  }
  const old = new Map(before.scenes.map(s => [s.id, s]));
  for (const scene of [...after.scenes].sort((a, b) => Number(b.id === main) - Number(a.id === main))) {
    const prior = old.get(scene.id);
    if (!prior) { changes.push({ of: 'location', id: scene.id }); continue; }
    const { cols, rows } = boardOf(scene);
    fields({ of: 'scene', scene: scene.id, size: [cols, rows] }, prior, scene);
    const tokens = new Map(prior.tokens.map(t => [t.id, t]));
    for (const token of scene.tokens) {
      const was = tokens.get(token.id);
      if (!was) { changes.push({ of: 'creature', scene: scene.id, id: token.id }); continue; }
      const first = token.kind === 'mob' || !met.has(token.id);
      met.add(token.id);
      fields({ of: 'token', scene: scene.id, id: token.id }, written(was), written(token), first);
    }
    const now = new Set(scene.tokens.map(t => t.id));
    prior.tokens.forEach((was, at) => {
      if (!now.has(was.id)) changes.push({ of: 'creature', scene: scene.id, id: was.id, was, at, aside: before.aside?.includes(was.id) || undefined });
    });
  }
  const present = new Set(after.scenes.map(s => s.id));
  before.scenes.forEach((was, at) => { if (!present.has(was.id)) changes.push({ of: 'location', id: was.id, was, at }); });
  const from = before.scenes.map(s => s.id).filter(id => present.has(id)), to = after.scenes.map(s => s.id).filter(id => old.has(id));
  if (!same(from, to)) changes.push({ of: 'order', from, to });
  for (const id of new Set([...Object.keys(before.sheets ?? {}), ...Object.keys(after.sheets ?? {})])) {
    const a = before.sheets?.[id], b = after.sheets?.[id];
    if (a && b) {
      fields({ of: 'sheet', id }, a.profile, b.profile);
      const change = rebuilt.get(id), { saved } = a;
      if (change) changes.push(change);
      else if (saved && b.saved && saved.character !== b.saved.character) changes.push({ of: 'copy', id, tag: heroTag(b), was: saved.character });
      if (a.grow !== b.grow) changes.push({ of: 'grow', id, from: a.grow, to: b.grow });
    }
    else if (b) changes.push({ of: 'seat', id });
    // An answered request must never come back with the sheet.
    else if (a) { const { operation, ...was } = a; changes.push({ of: 'seat', id, was }); }
  }
  fields({ of: 'campaign' }, before, after);
  return changes;
}

/** What happened after the entry that is being undone. */
export type Later = {
  /** Whether the creature has acted since, by walking only or by more than that. */
  acted(id: string): 'move' | 'act' | undefined;
  /** Whether anything has touched this creature or this location since. */
  touched(id: string): boolean;
  /** Whether the hero has got a new sheet since, or a whole other self from a file or a save. */
  rebuilt(id: string): boolean;
  replaced(id: string): boolean;
};
export type Reverted = { draft: Campaign; changes: Change[]; kept: string[] };

const counters = (rows: typeof described.token) => Object.entries(rows).filter(([, row]) => row.counter);
const next = (value: unknown) => (typeof value === 'number' ? value : 0) + 1;
/** A command sent before the removal must not act on what returned. */
export function renewToken(token: Token, scene: Scene) {
  for (const [key, { who }] of counters(described.token)) {
    if (who === 'all' || who === token.kind) Object.assign(token, { [key]: next((token as unknown as Dict)[key]) });
  }
  if (token.slots) token.slots = { ...token.slots, revision: token.slots.revision + 1 };
  if (scene.turn || token.actions) reviseActions(token);
}
type Call = NonNullable<Scene['initiativeCall']>;

// После отмены старый ответ телефона недействителен. При этом отмена
// исходного сбора должна отличить свои правки от нового пустого сбора.
function renewCall(call: Call) {
  call.startedAs ??= call.id;
  call.id = randomUUID();
  call.revision++;
}
function sameCall({ id, startedAs = id, revision, ...content }: Call, expected: Call) {
  const { id: other, startedAs: original = other, revision: previous, ...then } = expected;
  return startedAs === original && same(content, then);
}
function renewScene(scene: Scene) {
  for (const [key] of counters(described.scene)) Object.assign(scene, { [key]: next((scene as unknown as Dict)[key]) });
  if (scene.initiativeCall) renewCall(scene.initiativeCall);
  if (scene.waiting) {
    scene.waiting.id = randomUUID();
    for (const q of scene.waiting.asked) q.id = randomUUID();
    for (const a of scene.waiting.steps ?? []) a.id = randomUUID();
  }
  for (const token of [...scene.tokens, ...waiting(scene)]) renewToken(token, scene);
  // Шаг, который ждёт мастера, сверяет свои счётчики ещё раз: он вернулся вместе со сценой.
  const open = scene.waiting?.issued;
  if (open?.type === 'move') {
    if (open.revision !== undefined) open.revision = scene.tokens.find(t => t.id === open.id)?.actions?.revision ?? 0;
    if (open.initiativeRevision !== undefined) open.initiativeRevision = scene.revision;
  }
}

function revertFight(scene: Scene, from: Fight, to: Fight, report: () => void, alone: boolean) {
  const now = scene.initiative;
  // Joining or leaving moves the order too. Only a changed turn is worth a word then.
  const later = alone || from.turn !== to.turn ? report : () => {};
  const stays = scene.turn === to.turn && now?.round === to.initiative?.round;
  if (!from.initiative || !to.initiative || !now) {
    if (stays) put(scene, groups.fight!, from);
    else if (!same(pick(scene, groups.fight!), from)) later();
    return;
  }
  const { order, scores } = from.initiative, after = to.initiative;
  const initiative = { ...now, scores: revert({ record: 'value' }, now.scores, diff({ record: 'value' }, scores, after.scores)
    ?? { k: 'p', in: {} }, { later() {}, short() {}, refund: () => true }) as Record<string, number> };
  if (same(now.order, after.order)) initiative.order = [...order];
  else if (!same(order, after.order)) {
    // Somebody has joined or left since. Return only those this edit moved in or out.
    const added = new Set(after.order.filter(id => !order.includes(id)));
    const removed = order.filter(id => !after.order.includes(id));
    initiative.order = now.order.filter(id => !added.has(id));
    for (const id of removed) {
      const before = order.slice(0, order.indexOf(id)).findLast(other => initiative.order.includes(other));
      initiative.order.splice(before ? initiative.order.indexOf(before) + 1 : 0, 0, id);
    }
    if (!added.size && !removed.length && alone) later();
  }
  if (from.turn !== to.turn || from.initiative.round !== after.round) {
    // Временно изгнанный всё ещё в очереди (rosterIds), в том числе
    // чтобы держать запись заклинания до конца своего хода.
    if (stays && !scene.tokens.some(t => t.id === from.turn && t.away && !t.exiled)) { scene.turn = from.turn; initiative.round = from.initiative.round; }
    else later();
  }
  scene.initiative = initiative;
}

/** Mobs of the waves this entry has changed where they were, field by field. */
const editedIn = (patch: Patch) => new Map(patch.k !== 'p' ? [] : Object.values(patch.in).flatMap(wave => wave.k !== 'p' || wave.in.tokens?.k !== 'p' ? []
  : Object.entries(wave.in.tokens.in).flatMap(([id, mob]) => mob.k === 'p' ? [[id, mob.in] as const] : [])));

/** A wounded one whose maximum has become lower keeps the rest aside. An undo of a wound is about all of them. */
function countAll({ health, lowered }: Token) {
  if (!health || !lowered) return;
  health.current += lowered.above;
  lowered.above = 0;
}
function withinMaximum({ health, lowered }: Token) {
  if (!health || health.current <= health.max) return;
  if (lowered) lowered.above += health.current - health.max;
  health.current = health.max;
}

/** Undo is a new edit made on top of the present state. Nothing done since is
 * lost: hit points return as a difference, other values only where nobody has
 * changed them, and the GM learns by name what had to stay. */
export function revertChanges(current: Campaign, changes: Change[], main: string, since: Later): Reverted | 'full' {
  // Журнал прежней сборки: сбор и сцена из записи приводятся к нынешнему виду раньше, чем их с чем-то сравнят.
  for (const c of changes) {
    if (c.of === 'location' && c.was) fromFormer({ scenes: [c.was] });
    if (c.of !== 'scene' || c.field !== 'initiativeCall' || c.patch.k !== 'v') continue;
    fromFormer({ scenes: [c.patch.from, c.patch.to].map(initiativeCall => ({ id: c.scene, initiativeCall })) });
  }
  const draft = draftCampaign(current);
  const kept = new Set<string>();
  const sceneOf = (id?: string) => draft.scenes.find(s => s.id === id);
  const names = new Map(changes.flatMap(c => c.of === 'creature' && c.was ? [[c.id, c.was.name] as const] : []));
  for (const scene of [...current.scenes, currentScene(current)]) for (const t of scene.tokens) names.set(t.id, t.name);
  const nameOf = (id: string) => names.get(id) ?? 'Участник';
  // A sheet returns whole or not at all: the later one has been made from this one, even if it looks the same.
  // A rest makes no new sheet, and only the tag tells of it.
  const newer = changes.flatMap(c => c.of === 'hero' && current.sheets?.[c.id] && (since.rebuilt(c.id) || heroTag(current.sheets[c.id]!) !== c.tag)
    ? [nameOf(c.id) + ': лист изменили позже, сначала отмените поздние правки листа или отдых'] : []);
  if (newer.length) return { draft: current, changes: [], kept: newer };
  // Whatever has been drawn since lies in the new cells, and would be left at another place of the picture.
  const later = changes.find(c => c.of === 'scene' && c.scaled && since.touched(c.scene!));
  if (later) return { draft: current, changes: [], kept: ['После смены масштаба сцену правили: сначала отмените поздние правки'] };
  // The numbers of an older entry say nothing about the hero who has come in the place of that one. A rest has
  // also counted the sheet, so after any new one it stays with the hero.
  const rest = changes.flatMap(c => c.of === 'campaign' && c.field === 'rests' && c.patch.k === 'p'
    ? Object.values(c.patch.in).flatMap(p => p.k === 'v' && !p.from ? [p.to as RestRecord] : []) : [])[0];
  const settledSince = new Set(Object.keys(current.sheets ?? {}).filter(id => rest ? since.rebuilt(id) : since.replaced(id)));
  /** true: this part of the entry stays, and the GM is told. */
  const stays = (id: string | undefined) => {
    if (!id || !settledSince.has(id)) return false;
    kept.add(nameOf(id) + (rest ? ': лист изменили позже, отдых остался' : ': героя заменили позже, его числа остались'));
    return true;
  };
  const spent = new Set<string>();
  const on = (label?: string, id?: string): Reverting => ({
    later() { if (label) kept.add((id ? nameOf(id) + ': ' : '') + label + ' изменили позже'); },
    short() { kept.add(nameOf(id!) + ': часть награды уже потрачена, вернулось не всё'); },
    refund(move) {
      const acted = since.acted(id!);
      if (!acted || (acted === 'move' && !move)) return true;
      if (id && !move) spent.add(id);
      kept.add(nameOf(id!) + ': потраченное не вернулось, после этого были новые действия');
      return false;
    },
  });
  const apply = (owner: object, { of, field, patch, id }: FieldChange) => {
    const { undo, label } = described[of][field] ?? { undo: false };
    // Before version 3 the states of a figure had fields of their own. They are effects now,
    // so such a part of an old entry has nowhere to return.
    // The keys of a list are the numbers of its rows, not the names of the parts.
    const parts = undo && typeof undo === 'object' && 'parts' in undo && !('rows' in undo) && patch.k === 'p' ? undo.parts : undefined;
    if (!undo || (parts && Object.keys((patch as Extract<Patch, { k: 'p' }>).in).some(key => !(key in parts)))) {
      kept.add((id ? nameOf(id) + ': ' : '') + 'запись прежней версии, состояния не вернулись');
      if (!undo) return;
    }
    if (of === 'scene' && field === 'initiativeCall' && patch.k === 'v' && patch.to) {
      const call = (owner as Scene).initiativeCall;
      if (call && sameCall(call, patch.to as Call)) patch = { ...patch, to: call };
    }
    // Для номера броска и отметок прошедших ходов новая запись ожидаема.
    // О возвращении цены, места или здоровья уже говорит отмена самой фигуры.
    const back = (now: unknown) => revert(undo, now, patch, on(field === 'engine' ? undefined : label, id));
    const value = of === 'token' && field === 'effects' && (owner as Token).kind === 'hero'
      ? asInJournal(draft, (owner as Token).effects, list => back(list) as Token['effects']) : back((owner as Dict)[field]);
    if (value === undefined) delete (owner as Dict)[field];
    else (owner as Dict)[field] = value;
  };

  // A started scene appears already shown, so the same entry may take it off the screen.
  const showed = (id: string) => changes.some(c => c.of === 'campaign' && c.field === 'activeId' && c.patch.k === 'v' && c.patch.to === id);
  let occupied = false;
  for (const c of changes) {
    if (c.of !== 'location') continue;
    const scene = sceneOf(c.id);
    if (!c.was) {
      if (!scene) continue;
      if (since.touched(c.id) || (draft.activeId === c.id && !showed(c.id))) {
        kept.add('Сцену «' + scene.name + '» уже используют');
        occupied = true;
        continue;
      }
      draft.scenes = draft.scenes.filter(s => s !== scene);
      if (draft.selectedId === c.id) draft.selectedId = draft.activeId;
    // The former run doesn't come back beside the one that has replaced it and stays.
    } else if (!scene && !(occupied && c.was.template)) {
      const was = structuredClone(c.was);
      const taken = new Set(was.template ? [] : draft.scenes.filter(s => !s.template).map(s => s.name.toLowerCase()));
      for (let n = 1, name = was.name; taken.has(was.name.toLowerCase()); n++) was.name = name.slice(0, 40) + ' (' + (n + 1) + ')';
      renewScene(was);
      insertScene(draft, was, c.at);
    }
  }
  for (const c of changes) {
    if (c.of === 'order') {
      const known = draft.scenes.map(s => s.id).filter(id => c.to.includes(id));
      if (same(known, c.to.filter(id => known.includes(id)))) {
        const queue = c.from.flatMap(id => sceneOf(id) ?? []);
        draft.scenes = draft.scenes.map(s => c.to.includes(s.id) ? queue.shift()! : s);
      } else kept.add('Порядок сцен изменили позже');
    } else if (c.of === 'campaign') {
      if (occupied && (c.field === 'activeId' || c.field === 'selectedId')) continue;
      apply(draft, c);
    }
  }
  // The shown location could have been deleted since.
  for (const key of ['activeId', 'selectedId'] as const) if (!sceneOf(draft[key])) draft[key] = sceneOf(current[key])?.id ?? draft.scenes[0]!.id;
  // The fight has gone or come back together with its creatures.
  followBack(draft, current.scenes.filter(s => !sceneOf(s.id)));
  const shown = currentScene(draft);
  if (!current.scenes.some(s => s.id === shown.id)) followIn(draft, shown);
  // The figures return after the map and all at once: each is asked about the cell this entry gives back to it.
  type Place = Pick<Token, 'x' | 'y' | 'away' | 'exiled'>;
  const places = new Map(changes.flatMap(c => c.of === 'token' && c.field === 'place' ? [[c.scene + ':' + c.id, c.patch as { from: Place; to: Place }] as const] : []));
  const returning = (scene: Scene, t: Token): Token => {
    const place = places.get(scene.id + ':' + t.id);
    return place && same(pick(t, groups.place!), place.to) ? { ...t, x: place.from.x, y: place.from.y } : t;
  };
  const alone = !changes.some(c => c.of === 'creature' || c.of === 'token');
  const stayed = new Set<string>(), read: string[] = [], relaid = new Map<Scene, Scene['terrain']>();
  for (const c of changes) {
    if (c.of !== 'scene') continue;
    const scene = sceneOf(c.scene), board = current.scenes.find(s => s.id === c.scene);
    if (!scene || !board) { kept.add('Сцену удалили позже'); continue; }
    const { cols, rows } = boardOf(board);
    if (described.scene[c.field]?.geometry && c.size && (c.size[0] !== cols || c.size[1] !== rows)) {
      kept.add('Карту сменили позже, правки на прежней не вернулись');
    } else if (c.field === 'fight') {
      const { from, to } = c.patch as { from: Fight; to: Fight };
      revertFight(scene, from, to, () => kept.add('Ход уже ушёл дальше, очередь осталась как есть'), alone);
    } else if (c.field === 'board') {
      const { from, to } = c.patch as { from: object; to: object };
      if (!same(pick(scene, groups.board!), to)) kept.add('Карту сменили позже');
      else {
        const grid = (from as Scene).grid ?? defaultGrid;
        if (scene.tokens.every(t => t.away || fits(returning(scene, t), grid))) put(scene, groups.board!, from);
        else kept.add('Карта: фигуры не помещаются на прежнем поле');
      }
    } else if (c.field === 'prep' && !scene.prep && underway(scene)) {
      stayed.add(scene.id);
      kept.add('На карте «' + scene.name + '» уже идёт бой, герои остались на ней');
    } else {
      const { terrain } = scene, edited = c.field === 'waves' ? editedIn(c.patch) : undefined;
      if (edited) for (const mob of waiting(scene)) if (edited.get(mob.id)?.health && !edited.get(mob.id)!.lowered) countAll(mob);
      if (c.field === 'engine' && scene.engine && settledSince.size) {
        // После замены листа его боевые числа тоже принадлежат новой копии.
        // У общей записи возвращаем другую фигуру, не затрагивая заменённую.
        const before = scene.engine;
        const keep = Object.keys(before.actors).filter(id=>settledSince.has(id));
        const fields = c.patch.k==='p' ? c.patch.in : undefined;
        // Первая команда также заполняет сцену числами всех фигур, включая
        // не участвовавших в ней. Сам перенос чисел не является ходом фигуры.
        const actors = fields?.actors?.k === 'p' ? Object.entries(fields.actors.in) : [];
        const passive = actors.every(([id, patch]) => settledSince.has(id) ||
          (patch.k === 'v' && !patch.from && scene.tokens.some(t => t.id === id)));
        const targets = changes.filter(k=>k.of === 'token' && k.scene === scene.id);
        const replacedOnly = !fields?.active && !fields?.ground && passive &&
          targets.length && targets.every(k=>'id' in k && k.id && settledSince.has(k.id));
        if (!replacedOnly) {
          apply(scene,c);
          if (scene.engine) for (const id of keep) scene.engine.actors[id] = before.actors[id]!;
        }
      } else apply(scene, c);
      // A command sent before the undo must not act on a mob of a wave that has changed under it.
      if (edited) for (const mob of waiting(scene)) if (edited.has(mob.id)) renewToken(mob, scene);
      const relief = scene.terrain?.relief;
      if (c.field === 'terrain' && relief && scene.tokens.some(t => !t.away && spansRelief(relief, returning(scene, t), span(t)))) {
        scene.terrain = terrain;
        kept.add('Рельеф: на перепаде уже стоят фигуры');
      } else if (c.field === 'terrain') relaid.set(scene, terrain);
      if (c.field === 'initiativeCall' && scene.initiativeCall) {
        renewCall(scene.initiativeCall);
      }
    }
  }

  // The mobs of the waves go back in the same loop, so they are asked when all of it is done.
  for (const [scene, terrain] of relaid) {
    const relief = scene.terrain?.relief;
    if (!relief || !reliefUnder(relief, { tokens: waiting(scene) })) continue;
    scene.terrain = terrain;
    kept.add('Рельеф: на перепаде уже стоят мобы волны');
  }

  // The end of a fight has moved the clock. It goes back only together with that fight.
  for (const c of changes) {
    if (c.of !== 'scene' || c.field !== 'fight') continue;
    const { from, to } = c.patch as { from: Fight; to: Fight };
    if (from.initiative && !to.initiative && sceneOf(c.scene)?.turn !== from.turn) draft.clock = current.clock;
  }

  // A hero returns with the sheet or not at all.
  const refused = new Set<string>();
  const heroes = () => new Set(draft.scenes.flatMap(s => s.tokens.filter(t => t.kind === 'hero').map(t => t.id)));
  for (const c of changes) {
    if (c.of !== 'seat') continue;
    if (!c.was) { if (!heroes().has(c.id)) delete draft.sheets?.[c.id]; continue; }
    const { characterId } = c.was.profile;
    if (Object.values(draft.sheets ?? {}).some(s => s.profile.characterId === characterId)) {
      refused.add(c.id);
      kept.add(nameOf(c.id) + ': этот герой уже за столом');
    } else {
      // An entry of an earlier version also holds the marks of a finished game.
      const was = Object.fromEntries(Object.entries(structuredClone(c.was)).filter(([key]) => Object.hasOwn(bindingFields, key))) as Binding;
      (draft.sheets ??= {})[c.id] = { ...was, revision: was.revision + 1 };
    }
  }
  for (const c of changes) {
    if (c.of !== 'creature' || refused.has(c.id)) continue;
    const scene = sceneOf(c.scene);
    if (!scene) continue;
    const present = scene.tokens.find(t => t.id === c.id);
    if (!c.was) {
      if (!present) {
        // Спутник с тех пор ушёл с хозяином на другую карту.
        if (draft.scenes.some(s => s.tokens.some(t => t.id === c.id && t.kind === 'mob'))) kept.add(nameOf(c.id) + ': уже в игре, уберите фигуру отдельно');
        continue;
      }
      // Эта же запись увела его с прежней карты: он вернётся туда таким, какой он сейчас, см. returnCompanions.
      if (since.touched(c.id) && changes.some(o => o.of === 'creature' && o.id === c.id && o.was)) continue;
      if (since.touched(c.id)) kept.add(nameOf(c.id) + ': уже в игре, уберите фигуру отдельно');
      else {
        scene.tokens = scene.tokens.filter(t => t !== present);
        if (present.kind === 'hero') delete draft.sheets?.[c.id];
      }
    } else if (!present) {
      // Changed in its wave since, and stays there.
      if (waiting(scene).some(t => t.id === c.id)) continue;
      const token = structuredClone(c.was);
      if (token.kind === 'hero' && !heroes().has(c.id) && groupOf([token], c.aside ? [c.id] : []).length && groupOf(currentScene(draft).tokens, draft.aside).length >= maxHeroes) {
        delete draft.sheets?.[c.id];
        kept.add(nameOf(c.id) + ': за столом нет места');
        continue;
      }
      if (token.kind === 'hero' && scene.prep) leave(token);
      // The list of the absent has forgotten the removed hero, and only this entry knows.
      if (c.aside) markAside(draft, token, true, []);
      const late = expected(draft, token) && !offstage(scene);
      if (late) delete token.away;
      const at = token.away ? { x: token.x, y: token.y } : late ? spawnCell(scene, token) : nearest(scene, token);
      if (!at) { kept.add(nameOf(c.id) + ': на карте нет места'); continue; }
      if (!late && (at.x !== token.x || at.y !== token.y)) kept.add(nameOf(c.id) + ': прежняя клетка занята, фигура встала рядом');
      Object.assign(token, at);
      renewToken(token, scene);
      scene.tokens.splice(Math.min(c.at ?? scene.tokens.length, scene.tokens.length), 0, token);
    }
  }
  // Сначала размер и всё остальное, потом место: выросший «Мощью великана» на прежней клетке ещё не помещается.
  const standing = (c: typeof changes[number]) => c.of === 'token' && ['place', 'hidden', 'figure'].includes(c.field);
  for (const c of [...changes.filter(one => !standing(one)), ...changes.filter(standing)]) {
    if (c.of !== 'token' || ((rest || described.token[c.field]?.hero === 'party') && stays(c.id))) continue;
    // What a hero shares can be returned in any scene that still has the hero.
    const scene = sceneOf(c.scene) ?? (described.token[c.field]?.hero === 'party' ? currentScene(draft) : undefined);
    const token = scene?.tokens.find(t => t.id === c.id);
    if (!scene || !token) { kept.add(nameOf(c.id!) + ': фигуру убрали позже'); continue; }
    if (c.unread && c.patch.k === 'v' && keepsNumber(scene, token, c.patch.from)) { read.push(token.name); continue; }
    // The difference is taken from all the hit points of a wounded one, and not from what the lower maximum shows.
    if (c.field === 'health' && !changes.some(o => o.of === 'token' && o.id === c.id && o.field === 'lowered')) countAll(token);
    const before = { x: token.x, y: token.y, away: token.away, exiled: token.exiled, hidden: token.hidden, figure: token.figure };
    if (c.field === 'place') {
      const { from, to } = c.patch as { from: Place; to: Place };
      places.delete(scene.id + ':' + token.id);
      if (from.away && !from.exiled && !offstage(scene)) {
        if (!stayed.has(scene.id) && !token.away) kept.add(nameOf(c.id!) + ': герой уже на карте, место осталось прежним');
      // On a map that is a draft again it doesn't matter where the hero has walked since.
      } else if (same(pick(token, groups.place!), to) || (from.away && scene.prep)) put(token, groups.place!, from);
      else if (!same(pick(token, groups.place!), from)) on('место', c.id).later();
    } else apply(token, c);
    if (c.previousNumber !== undefined && c.patch.k === 'v' && token.name === c.patch.from) {
      if (c.previousNumber) token.dealt = c.previousNumber;
      else delete token.dealt;
    }
    if (c.budget && token.actions) token.actions = { ...token.actions, revision: Math.max(token.actions.revision, c.budget) };
    // A body that nobody has touched since lay there when this one was there, see onBody.
    const around = () => ({ ...scene, tokens: scene.tokens.filter(t => since.touched(t.id) || !onBody(token, t)).map(t => returning(scene, t)) });
    if (['place', 'hidden', 'figure'].includes(c.field) && !stands(around(), token)) {
      Object.assign(token, before);
      // Another figure of this entry may have come back to the very cell this one has to stay in.
      const at = c.field !== 'place' || stands(around(), token) ? undefined : nearest(around(), token);
      if (at) Object.assign(token, at);
      kept.add(nameOf(c.id!) + (at ? ': клетка занята, фигура встала рядом' : ': клетка занята, фигура осталась на месте'));
    }
  }
  for (const c of changes) {
    if (c.of !== 'sheet') continue;
    const binding = draft.sheets?.[c.id!];
    if (!binding || stays(c.id)) continue;
    apply(binding.profile, c);
    // The profile keeps the hit points the hero came with, never above the maximum that has returned.
    const { hp } = binding.profile;
    hp.current = Math.min(hp.current, hp.max);
    binding.build = buildTag(binding.profile);
  }
  for (const c of changes) {
    const binding = 'id' in c && c.id ? draft.sheets?.[c.id] : undefined;
    if (!binding) continue;
    if (c.of === 'hero') takeBack(draft, sceneOf(main) ?? currentScene(draft), c);
    // After anything else the copy is already newer.
    else if (c.of === 'copy' && !stays(c.id)) { if (heroTag(current.sheets![c.id]!) === c.tag) binding.saved!.character = c.was; }
    else if (c.of === 'grow') {
      if (binding.grow === c.to) {
        if (c.from === undefined) delete binding.grow;
        else binding.grow = c.from;
      } else kept.add(nameOf(c.id) + (c.to !== undefined && binding.profile.level >= c.to
        ? ': уровень уже взят, отмените запись «Новый уровень» этого героя' : ': разрешение на уровень изменили позже'));
    }
  }
  if (rest) {
    // For whoever has kept the rest it has been, and not later than now: the clock has gone back.
    const at = current.rests?.findIndex(r => r.id === rest.id) ?? -1, heroes = rest.heroes.filter(id => settledSince.has(id));
    if (at >= 0 && heroes.length && !draft.rests?.some(r => r.id === rest.id)) {
      draft.rests = (draft.rests ?? []).toSpliced(at, 0, { ...rest, heroes, at: Math.min(rest.at, clockOf(draft)) });
    }
  }

  // Запись о часах боя могла вернуть и задержанных.
  fromFormer(draft);
  returnCompanions(current, draft, since.touched);
  const source = settle(current, draft, main, spent, text => kept.add(text));
  if (!source) return 'full';
  const made = compare(current, draft, source);
  // The number was all there is to return, and the GM has to know why nothing has.
  if (!made.length) for (const name of read) kept.add(name + ': номер остался, игроки его уже прочли');
  return { draft, changes: made, kept: [...kept] };
}

/** A creature concentrates on one thing and has one level of exhaustion. What returns beside
 * a newer one leaves again, and whatever it held leaves with it: see releaseEffects. */
function keepNewer(token: Token, old: Token | undefined, report: (text: string) => void) {
  for (const [single, label] of [[(e: ActiveEffect) => e.concentration === e.uid, 'концентрацию'], [isExhaustion, 'истощение']] as const) {
    const rows = token.effects?.filter(single) ?? [];
    if (rows.length < 2) continue;
    const newer = rows.find(e => old?.effects?.some(known => known.uid === e.uid)) ?? rows[0];
    token.effects = token.effects!.filter(e => !rows.includes(e) || e === newer);
    report(token.name + ': ' + label + ' изменили позже');
  }
}

/** A mob is in one place: on the map, otherwise in the wave where it was last.
 * A wave that has lost all its mobs this way has already come. */
function settleWaves(scene: Scene, prior: Scene | undefined, roster: ReadonlyMap<string, Token>) {
  if (!scene.waves) return;
  const board = boardOf(scene);
  const former = new Map(prior?.waves?.flatMap(w => w.tokens.map(t => [t.id, w.id] as const)));
  const home = new Map<string, string>();
  for (const { id: wave, tokens } of scene.waves) for (const { id } of tokens) {
    if (!home.has(id) || former.get(id) === wave) home.set(id, wave);
  }
  scene.waves = scene.waves.filter(wave => {
    const size = wave.tokens.length;
    wave.tokens = wave.tokens.filter(t => !roster.has(t.id) && home.get(t.id) === wave.id);
    for (const t of wave.tokens) {
      t.x = Math.max(0, Math.min(t.x, board.cols - span(t)));
      t.y = Math.max(0, Math.min(t.y, board.rows - span(t)));
      if (!t.effects?.length) delete t.effects;
      withinMaximum(t);
    }
    return !size || wave.tokens.length > 0;
  });
  // A wave made since keeps its number: the GM already knows it by that one.
  const later = ({ id }: Wave) => Number(!prior?.waves?.some(w => w.id === id));
  numberWaves(scene.waves.toSorted((a, b) => later(a) - later(b)), scene.waveTop);
  scene.waves.sort((a, b) => a.number - b.number);
  if (!scene.waves.length) delete scene.waves;
}

/** Rules that join several fields, checked once after all of them are back. */
function settle(current: Campaign, draft: Campaign, main: string, spent: ReadonlySet<string>, report: (text: string) => void) {
  // A location that has returned still has the heroes the GM has put aside since.
  sendAside(draft);
  for (const scene of draft.scenes) {
    const prior = current.scenes.find(s => s.id === scene.id);
    const board = boardOf(scene);
    // Heroes stand on the map the group sees and stay off a draft.
    if (scene.prep && scene.id !== draft.activeId) scene.tokens.filter(t => t.kind === 'hero').forEach(leave);
    else if ((scene.prep || (scene.tokens.some(t => expected(draft, t)) && !offstage(scene))) && !arrive(draft, scene)) return;
    const roster = new Map(scene.tokens.map(t => [t.id, t]));
    settleWaves(scene, prior, roster);
    for (const layer of ['entry', 'cover'] as const) {
      const mask = scene[layer];
      if (!mask) continue;
      // Painted since on a board of another size.
      const fitting = validateFog(mask, board) ? mask : prior && resizeMask(mask, boardOf(prior), board);
      if (fitting && /[^0]/.test(fitting)) scene[layer] = fitting;
      else delete scene[layer];
    }
    if (scene.fog !== prior?.fog && scene.fog) {
      const all = fillFog(board, true);
      const fog = Array.from(all, (digit, i) => (Number.parseInt(digit, 16) & Number.parseInt(scene.fog![i] ?? '0', 16)).toString(16)).join('');
      if (fog === all) delete scene.fog; else scene.fog = fog;
    }
    if (scene.terrain && scene.terrain !== prior?.terrain) {
      const { difficult, relief: { quick, ...rest } = { heights: {}, edges: {} }, ...terrain } = scene.terrain;
      const relief: Relief = rest;
      // A quick stroke belongs to an edge that is still drawn.
      if (quick) relief.quick = Object.fromEntries(Object.entries(quick).filter(([edge]) => edge in rest.edges));
      scene.terrain = { ...terrain, ...(difficult && /[^0]/.test(difficult) && { difficult }), ...(hasRelief(relief) && { relief }) };
    }
    if (scene.lighting) for (const id of Object.keys(scene.lighting.darkvision)) if (roster.get(id)?.kind !== 'hero') delete scene.lighting.darkvision[id];
    for (const token of scene.tokens) {
      const old = prior?.tokens.find(t => t.id === token.id);
      if (!token.effects?.length) delete token.effects;
      keepNewer(token, old, report);
      const { movement, health } = token;
      if (movement?.byMode && Object.values(movement.byMode).reduce((sum, n) => sum + n, 0) !== movement.spent) delete movement.byMode;
      withinMaximum(token);
      const actor = scene.engine?.actors[token.id];
      // Отмена перемещения не проходит сквозь фигуру, которая заняла клетку позже.
      const still = old?.x === token.x && old.y === token.y && same(actor, prior?.engine?.actors[token.id]);
      if (actor && !still) {
        actor.position = { ...actor.position, x:token.x, y:token.y };
        // Цена на фигуре и в снимке исполнителя не может расходиться. Тот,
        // кто уже действовал снова, сохраняет прежнюю оплату (§ 6).
        const paid = prior?.engine?.actors[token.id];
        if (paid && spent.has(token.id)) {
          actor.slots = paid.slots;
          actor.stock = paid.stock;
          actor.turn = paid.turn;
          actor.pact = paid.pact;
          actor.createdSlots = paid.createdSlots;
        }
      }
      if (actor && health) {
        actor.hp = health.current;
        actor.temp = health.temp;
        // Поздние отметки смерти неприменимы, если отменили само падение.
        if (actor.hp > 0 && !old?.health?.current) {
          delete token.defeated;
          actor.success = actor.failed = 0;
          delete actor.dead;
          delete actor.diedAt;
          delete actor.stable;
          delete actor.stableUntil;
        }
      }
      if (!old || token.kind !== 'hero' || !health || same(health, old.health)) continue;
      const binding = draft.sheets?.[token.id];
      if (binding) binding.profile.hp = { ...health };
      if (!health.current) {
        const owner = binding?.profile ?? token;
        owner.deathSaves ??= { ok:actor?.success ?? 0, fail:actor?.failed ?? 0, ...(actor?.stable && {stable:true}) };
        continue;
      }
      delete (draft.sheets?.[token.id]?.profile ?? token).deathSaves;
      delete token.deathWait;
      if (token.chance === 'fell') delete token.chance;
    }
    // A hidden creature must not raise the public number of the queue.
    const able = (s: Scene) => s.tokens.filter(t => !t.hidden).map(t => [t.id, !!t.defeated]);
    syncRoster(draft, scene, !!prior && !same(able(prior), able(scene)));
  }

  // Вернувшееся наложение держала концентрация, а хозяин с тех пор сосредоточился на другом: две сразу не держат (PHB, с. 203).
  for (const { engine } of draft.scenes) if (engine) loseFocus(engine);

  // Raise every counter that guards what has changed, before heroes are copied.
  const changed = (s: Scene) => { const prior = current.scenes.find(old => old.id === s.id); return !!prior && partyChanged(prior, s); };
  // Отменяли на этой сцене, значит, хиты и запасы героев верны в ней, а не в той, где герой ждал в стороне.
  const source = draft.scenes.find(s => s.id === main && changed(s)) ?? draft.scenes.find(changed)
    // A location that has just returned holds the heroes as they were back then.
    ?? draft.scenes.find(s => s.id === main && current.scenes.some(old => old.id === main)) ?? currentScene(draft);
  // Изменение концентрации обновляет ревизию листа, даже если его хиты и запасы прежние.
  const prior = current.scenes.find(s => s.id === source.id)?.engine;
  for (const token of source.tokens) {
    const binding = draft.sheets?.[token.id];
    if (binding && prior?.actors[token.id]?.focus !== source.engine?.actors[token.id]?.focus) binding.revision++;
  }
  const done = new Set<string>();
  for (const c of compare(current, draft, source.id)) {
    if (!('field' in c)) continue;
    const scene = draft.scenes.find(s => s.id === c.scene);
    const prior = current.scenes.find(s => s.id === c.scene);
    if (c.field === 'fight' && scene && prior && publicQueue(prior) === publicQueue(scene)) continue;
    const row = Object.entries(described[c.of]).find(([key, { undo }]) => key === c.field
      || undo && typeof undo === 'object' && 'group' in undo && undo.group === c.field)?.[1];
    const mark = [c.of, c.scene, c.id, c.of === 'sheet' || row?.revises].join();
    if (done.has(mark)) continue;
    done.add(mark);
    if (c.of === 'sheet') draft.sheets![c.id!]!.revision++;
    if (!row?.revises || !scene) continue;
    if (c.of === 'scene') Object.assign(scene, { [row.revises]: next((scene as unknown as Dict)[row.revises]) });
    const token = c.of === 'token' && scene.tokens.find(t => t.id === c.id);
    if (!token) continue;
    if (row.revises === 'slots') token.slots = { levels: token.slots?.levels ?? [], revision: next(token.slots?.revision) };
    else if (row.revises !== 'actions') Object.assign(token, { [row.revises]: next((token as unknown as Dict)[row.revises]) });
    else if (scene.turn || token.actions) reviseActions(token);
  }
  if (!syncParty(draft, source)) return;
  endLabels(draft);
  for (const scene of draft.scenes) noteQueue(current.scenes.find(s => s.id === scene.id), scene);
  if (!draft.curtain) draft.soundtrack = currentScene(draft).music;
  return source.id;
}
