import { permanentCompanion } from '@garizs/dnd-core/companions';
import { summonReveal } from '@vtt/shared/table/reveal.ts';
import { isDeepStrictEqual } from 'node:util';
import { spendMovement } from '@vtt/shared/table/movement-speed.ts';
import { reflectExhaustion } from './hero-exhaustion.ts';
import { customId } from '@garizs/dnd-core/engine/custom';
import { heroPredictions } from '@garizs/dnd-core/engine/heroPredictions';
import { heroActor, heroAfter } from '@garizs/dnd-core/engine/hero';
import { body, library, monster } from '@garizs/dnd-core/engine/library';
import { Run } from '@garizs/dnd-core/engine/runtime';
import { mods, planeOf, skips } from '@garizs/dnd-core/engine/sources';
import { withSites } from '@garizs/dnd-core/engine/sites';
import { value } from '@garizs/dnd-core/engine/value';
import { acts, stats as combatStats } from '@garizs/dnd-core/skills/kit/index';
import { actor, initial, type Actor, type State, type World } from '@garizs/dnd-core/engine/world';
import { sideOf, type Figure } from '@vtt/shared/table/footprint.ts';
import { colors, type Token } from '@vtt/shared/table/protocol.ts';
import { customActor, customBook } from './battle-custom.ts';
import { battleMap } from './battle-map.ts';
import type { Campaign, Scene } from './locations.ts';
import { saveCreatedSlots } from '@garizs/dnd-core/engine/heroSlots';
import { settleSizes } from './sizes.ts';
import { monsterDetails } from './srd/catalog.ts';
import type { Creature } from '@vtt/shared/table/bestiary.ts';
import { unnumbered } from '@vtt/shared/table/scenes.ts';
import { buildTag } from '@vtt/shared/table/reconcile.ts';
import { packSource, unpack } from './saved-hero.ts';

/** Книжные записи живут на сервере. На диск попадают только номера и отдельные экземпляры фигур. */
export const battleBook = library();
const catalogue = new Map([...battleBook.creatures.values()].map(t => [t.card!.creature.id, t]));
const pos = ({ x, y }: Token) => ({ x, y });
const apart = (t: Token, { position: p }: Actor) => Math.max(Math.abs(t.x - p.x), Math.abs(t.y - p.y));
const profileOf = (campaign: Campaign, id: string) => campaign.sheets?.[id];

export function onBoard(campaign: Campaign, token: Token, book = customBook(battleBook, [token])): Actor {
  const { id, stats } = token;
  const side = sideOf(token), position = pos(token);
  const binding = token.kind === 'hero' && profileOf(campaign, id);
  if (binding) {
    const character: unknown = binding.saved && JSON.parse(unpack(binding.saved.character));
    return heroActor(battleBook, id, binding.profile, { position, side, player: id, character });
  }
  const custom = customActor(book, token, side);
  if (custom) return custom;
  const printed = stats?.creature?.srd && catalogue.get(stats.creature.srd);
  if (printed) return monster(printed, id, side, position);
  const details = stats?.creature;
  return actor(id, {
    name: token.name, side, position, size: token.figure?.size ?? details?.size ?? 'medium',
    ...(token.kind === 'mob' ? { npc: true } : { player: id }),
    ...(details && { initiative: details.initiative, senses: { darkvision: details.darkvision } }),
    speed: { walk: token.movement?.speed ?? 0, ...details?.speeds, ...token.movement?.speeds },
    ...(stats?.ac != null && { ac: stats.ac }),
  });
}

/** Пространство, запасы и состояние, разделяемые между сценами, приходят с актуальной фигуры.
 * У формы свои показатели. Выданные действия и уже наложенные эффекты не собираем заново. */
export function readActor(campaign: Campaign, scene: Scene, token: Token, book = customBook(battleBook, [token])): Actor {
  const previous = scene.engine?.actors[token.id];
  const shaped = scene.engine?.active.some(a => a.kind === 'form' && a.bearer === token.id);
  // Мастер меняет строку удара или всю запись прямо на поле. У фигуры
  // остаются её ход, уже потраченные ресурсы и наложения. Набор действий
  // и показатели тела берём из той же записи, что и у новой фигуры.
  const recipe = previous && !previous.summonedBy && !shaped && token.kind === 'mob'
    ? book.creatures.get('creature:' + customId(token.id)) ?? catalogue.get(token.stats?.creature?.srd ?? '') : undefined;
  const revised = recipe && previous && (recipe.species !== previous.species || !isDeepStrictEqual(recipe.known, previous.known));
  const u = structuredClone(revised ? { ...previous, ...body(recipe) } : previous ?? onBoard(campaign, token, book));
  const { id, health, movement, actions, stats, slots } = token;
  u.name = token.name;
  u.position = { ...u.position, ...pos(token) };
  u.side = sideOf(token);
  const sheet = profileOf(campaign, id);
  if (!sheet && token.kind === 'hero' && !u.summonedBy) u.manualSaves = true;
  else delete u.manualSaves;
  if (sheet && !sheet.saved) u.initiativeBonus = sheet.profile.initiative;
  if (token.kind === 'mob' && !u.summonedBy)
    u.initiativeBonus = token.stats?.creature?.initiative ?? token.record?.initiative;
  u.initiative = scene.initiative?.scores[id] ?? u.initiative;
  if (health) {
    u.hp = health.current;
    u.temp = health.temp;
    if ((!previous || revised) && (!u.build?.classes || token.kind === 'mob')) u.maxHp = health.max;
  }
  if (token.reach != null) u.reachOverride=token.reach;
  else delete u.reachOverride;
  if (token.defeated) u.dead = true;
  else if (u.dead && (u.hp > 0 || !health || u.diedAt == null)) { delete u.dead; delete u.diedAt; }
  const saves = profileOf(campaign, id)?.profile.deathSaves ?? token.deathSaves;
  if (saves) { u.success = saves.ok; u.failed = saves.fail; u.stable = saves.stable; }
  if (!shaped && !u.summonedBy && token.kind === 'mob') {
    if (stats?.ac != null) u.ac = stats.ac;
    if (stats?.creature) {
      u.speed = { ...u.speed, ...stats.creature.speeds };
      u.senses.darkvision = stats.creature.darkvision;
      u.size = stats.creature.size;
    }
  }
  // У героя с листом скорость из листа, у остальных её задаёт мастер на фигуре.
  if (!shaped && !u.summonedBy && movement && !sheet) u.speed.walk = movement.speed;
  if (!shaped && !u.summonedBy && token.figure?.size) u.size = token.figure.size;
  if (slots) for (const row of slots.levels) {
    if ((u.slots[row.level] ?? 0) <= row.max || row.current < row.max) u.slots[row.level] = row.current;
    u.slotMax[row.level] = row.max;
  }
  if (!previous) {
    if (!token.health && !sheet) u.noHp = true;
    if (actions?.action) u.turn.action = 0;
    if (actions?.bonus) u.turn.bonus = 0;
    if (actions?.interaction) u.turn.interaction = true;
    if (actions?.reaction) u.turn.reaction = 0;
    if (actions?.disengaged || actions?.action === 'disengage') u.turn.disengaged = true;
    u.turn.moved = movement?.spent ?? 0;
    if (movement?.odd) u.turn.odd = true;
    if (token.spent?.legendary !== undefined) u.turn.legendary = token.spent.legendary;
    if (token.hiddenFrom) u.hiddenFrom = [...token.hiddenFrom];
  }
  return u;
}

export function tableWorld(campaign: Campaign, scene: Scene, includeAway = false): World {
  const book = customBook(battleBook, scene.tokens);
  const actors = scene.tokens.filter(t => includeAway || !t.away || t.exiled).map(t => readActor(campaign, scene, t, book));
  const order = scene.initiative?.order.filter(id => actors.some(a => a.id === id));
  const state = initial(actors, order ?? []);
  if (scene.engine) {
    const { active, clock, ground } = scene.engine;
    // Цифры уже удалённого заклинателя нужны для оставленной на месте руны.
    for (const actor of Object.values(scene.engine.actors))
      if (actor.detached && !state.actors[actor.id]) state.actors[actor.id] = actor;
    // Срок «до конца хода источника» и потеря концентрации продолжают
    // действовать на временно убранного героя. Выбрать его целью нельзя.
    const absent = new Set(scene.tokens.filter(t => t.away && !t.exiled).map(t => t.id));
    state.active = active.filter(a => state.actors[a.source] && (state.actors[a.bearer] ||
      (a.kind === 'effect' || a.kind === 'spell') && absent.has(a.bearer)));
    state.clock = { ...clock, order: state.clock.order };
    if (ground) state.ground = ground;
  }
  for (const actor of actors) if (!scene.engine?.actors[actor.id]) {
    const p = campaign.sheets?.[actor.id]?.profile;
    if (p) heroPredictions(state,actor.id,p.resources);
  }
  state.clock.current = scene.turn ?? state.clock.order[0] ?? '';
  state.clock.round = scene.initiative?.round ?? state.clock.round;
  const opportunities: NonNullable<World['opportunities']> = {
    by: campaign.opportunities === false || campaign.strictness === 'off' ? 'off' : campaign.chaseBy ?? 'table',
    habits: Object.fromEntries(scene.tokens.flatMap(t => t.chase ? [[t.id, t.chase]] : [])),
    hidden: scene.tokens.filter(t => t.hidden || t.defeated || t.away).map(t => t.id),
  };
  return withSites({ book, state, opportunities, map: battleMap(scene, state, campaign.alternating, campaign.strictness !== 'off') }, scene.field ?? []);
}

/** Постоянного спутника стол узнаёт по умению, которое его дало: вместе с ним живут его хиты в листе героя. */
function calling(u: Actor, state: State) {
  const being = state.active.find(a => a.kind === 'being' && a.bearer === u.id);
  return [being?.origin, being?.ref].map(id => id?.split(':')[1] ?? '').find(permanentCompanion) ?? u.species ?? u.type;
}

/** Запись бестиария у появившегося в бою: по ней фигура получает рисунок, мастер карточку, а стол помнит, что выдаёт её вид. */
function printedAs(u: Actor): Creature | undefined {
  const printed = u.species && monsterDetails(u.species.replace(/^creature:/, ''))?.mob.creature;
  if (!printed) return;
  const { fly, swim, climb, burrow } = u.speed;
  return { ...printed, size: u.size as Creature['size'], darkvision: u.senses.darkvision ?? 0,
    speeds: { ...(fly && { fly }), ...(swim && { swim }), ...(climb && { climb }), ...(burrow && { burrow }) } };
}
/** whole — от кого отделилась половина. Мастер уже решил, как зовут целое и что о нём знают игроки, и деление этого не выдаёт. */
function piece(u: Actor, state: State, whole?: Token): Token {
  const side = u.side === 'party' || u.side === 'neutral' ? u.side : 'enemy', creature = printedAs(u);
  const figure: Figure = { side, size: u.size as Figure['size'], facing: 0 };
  return {
    id: u.id, kind: 'mob', name: whole ? unnumbered(whole.name) : u.name.slice(0, 32), x: u.position.x, y: u.position.y, figure,
    portrait: whole?.portrait ?? null, color: whole?.color ?? (side === 'party' ? colors[0] : colors[4]),
    ...(u.summonedBy && { master: { id: u.summonedBy, rule: calling(u, state), own: true }, reveal: summonReveal(side) }),
    ...(whole?.reveal && { reveal: { ...whole.reveal } }), ...(whole?.dossier && { dossier: { ...whole.dossier } }),
    ...(whole?.hidden && { hidden: true }), ...(whole?.group && { group: whole.group }),
    stats: { ac: u.ac ?? null, note: whole?.stats?.note ?? '', ...(creature && { creature }) },
  };
}

/** Удержание хранится у исполнителя, в профиль для файла и телефона попадает по его номеру. */
export function battleFocus(campaign: Campaign, id: string) {
  const state = campaign.scenes.find(s => s.id === campaign.activeId)?.engine;
  const u = state?.actors[id], binding = profileOf(campaign, id);
  if (!state || !u || !binding) return;
  const focus = u.focus && state.active.find(e => e.focus === u.focus && e.source === id && !e.hidden);
  if (!focus) return;
  const { concentration } = heroAfter(binding.profile, u, state.active.filter(e => !e.hidden));
  return { concentration, focus: focus && !concentration ? focus.origin : null };
}

function putActor(campaign: Campaign, state: State, token: Token, u: Actor, max: number, disengaged: boolean, dashes: number) {
  token.x = u.position.x;
  token.y = u.position.y;
  if (u.noHp) {
    if (token.health) token.healthRevision = (token.healthRevision ?? 0) + 1;
    delete token.health;
  } else if (token.health || u.maxHp || u.summonedBy) {
    const health = { current: u.hp, max, temp: u.temp };
    if (!isDeepStrictEqual(token.health, health)) {
      token.health = health;
      token.healthRevision = (token.healthRevision ?? 0) + 1;
    }
  }
  if (u.dead) token.defeated = true;
  else delete token.defeated;
  if (u.hiddenFrom?.length) token.hiddenFrom = [...u.hiddenFrom];
  else delete token.hiddenFrom;
  const walked = !!token.movement && u.turn.moved !== token.movement.spent;
  if (token.movement && u.turn.moved > token.movement.spent) spendMovement(token,u.turn.moved - token.movement.spent);
  token.movement = { ...token.movement, speed: u.speed.walk ?? 0, spent: u.turn.moved };
  const { fly, swim, climb, burrow } = u.speed;
  if (fly || swim || climb || burrow) token.movement.speeds = {
    ...(fly !== undefined && {fly}), ...(swim !== undefined && {swim}), ...(climb !== undefined && {climb}), ...(burrow !== undefined && {burrow}),
  };
  else delete token.movement.speeds;
  if (u.turn.odd) token.movement.odd = true;
  else delete token.movement.odd;
  if (token.movement.byMode && token.movement.spent !== Object.values(token.movement.byMode).reduce((n, v) => n + (v ?? 0), 0)) delete token.movement.byMode;
  const old = token.actions;
  const category = (ref?: string) => {
    const skill = ref && battleBook.of('skill', ref);
    return skill && 'act' in skill ? skill.act : undefined;
  };
  const action = !u.turn.action && category(state.clock.marks.findLast(m =>
    m.action && m.by === u.id && m.turn === state.clock.turn)?.ref);
  const paid = action === acts.dash;
  const actions: NonNullable<Token['actions']> = {
    action: u.turn.action ? null : action === acts.disengage ? 'disengage' : action === acts.dash ? 'dash' : 'used', bonus: !u.turn.bonus, reaction: !u.turn.reaction,
    ...(u.turn.interaction && { interaction: true }), ...(disengaged && { disengaged: true }),
    ...(paid && dashes > 1 && { dashes }), ...(!paid && dashes && { dashed: dashes }), revision: old?.revision ?? 0,
  };
  if ((old || state.clock.order.length || actions.action || actions.bonus || actions.reaction || actions.interaction) &&
      (walked || !isDeepStrictEqual(old, actions))) token.actions = { ...actions, revision: actions.revision + 1 };
  const levels = Object.entries(u.slotMax).flatMap(([lvl, max]) => max ?
    [{ level: +lvl, max, current: Math.min(max, u.slots[lvl] ?? 0) }] : []).sort((a, b) => a.level - b.level);
  if ((levels.length || token.slots) && !isDeepStrictEqual(token.slots?.levels, levels))
    token.slots = { levels, revision: (token.slots?.revision ?? 0) + 1 };
  const binding = profileOf(campaign, token.id);
  if (binding) {
    const p = heroAfter(binding.profile, u, state.active);
    p.concentration = null;
    p.hp = { current: u.hp, max, temp: u.temp };
    if (!u.hp || u.success || u.failed || u.stable) p.deathSaves = { ok: u.success, fail: u.failed, ...(u.stable && { stable: true }) };
    else delete p.deathSaves;
    if (!isDeepStrictEqual(p, binding.profile)) {
      binding.profile = p;
      binding.revision++;
    }
    reflectExhaustion(binding, u.exhaustion);
  } else if (token.kind === 'hero') {
    if (!u.hp || u.success || u.failed || u.stable) token.deathSaves = { ok: u.success, fail: u.failed, ...(u.stable && { stable: true }) };
    else delete token.deathSaves;
  }
}

/** Вызывается только на черновике после последнего принятого ответа. */
export function putWorld(campaign: Campaign, scene: Scene, before: State, state: State) {
  const world = withSites({ book: customBook(battleBook, scene.tokens), state, map: battleMap(scene, state, campaign.alternating, campaign.strictness !== 'off') }, scene.field ?? []);
  const preview = new Run(world, {}, true), grounded = new Run({ ...world, map: { ...world.map, aloft: () => false } }, {}, true);
  const onMap = new Map(scene.tokens.map(t => [t.id, t]));
  // Разделившийся уходит с поля той же командой, а половины встают на его место или рядом.
  const gone = scene.tokens.filter(t => t.kind === 'mob' && before.actors[t.id] && !state.actors[t.id] && !before.actors[t.id]!.summonedBy);
  const parted = (u: Actor) => gone.toSorted((a, b) => apart(a, u) - apart(b, u))[0];
  for (const [id, u] of Object.entries(state.actors)) {
    if (u.detached) continue;
    const existing = onMap.get(id);
    const max = value(world, combatStats.maxHp, id).value ?? u.hpOverride ?? u.maxHp;
    if (existing && isDeepStrictEqual(before.actors[id], u) && (!existing.health || existing.health.max === max)
        && isDeepStrictEqual(before.active.filter(a => a.bearer === id), state.active.filter(a => a.bearer === id))) continue;
    const token = existing ?? piece(u, state, u.summonedBy ? undefined : parted(u));
    if (!existing) scene.tokens.push(token);
    putActor(campaign, state, token, u, max, !!u.turn.disengaged || !u.position.z && skips(grounded, id, 'opportunity'), mods(preview, id, ['dash']).length);
    // PHB 229, 238. Ушедшего на другой план на поле нет, а очередь его помнит.
    if (planeOf(preview, id) !== 'material') token.away = token.exiled = true;
    else if (token.exiled) { delete token.away; delete token.exiled; }
    if (!isDeepStrictEqual(before.actors[id]?.createdSlots, u.createdSlots)) {
      const binding = profileOf(campaign,id);
      if (binding) binding.build = buildTag(binding.profile);
      if (binding?.saved) {
        const character = JSON.parse(unpack(binding.saved.character));
        if (saveCreatedSlots(character, u)) binding.saved.character = packSource(JSON.stringify(character));
      }
    }
  }
  scene.tokens = scene.tokens.filter(t => !Object.hasOwn(before.actors, t.id) || Object.hasOwn(state.actors, t.id));
  if (scene.initiative) {
    scene.turn = state.clock.current || null;
    scene.initiative = { order: [...state.clock.order], round: state.clock.round,
      scores: Object.fromEntries(state.clock.order.flatMap(id => {
        // Не брошенную инициативу нулём не подменяем.
        const { initiative, dead } = state.actors[id]!, known = scene.initiative!.scores;
        return initiative && !dead || known[id] !== undefined ? [[id, initiative] as const] : [];
      })) };
  }
  // Временно отсутствующие герои и волны не участвуют в расчёте и не теряют свой снимок.
  if (scene.engine) {
    const absent = new Set([...scene.tokens.filter(t => t.away && !t.exiled), ...scene.waves?.flatMap(w => w.tokens) ?? []].map(t => t.id));
    for (const id of Object.keys(before.actors)) absent.delete(id);
    for (const id of absent) {
      const actor = scene.engine.actors[id];
      if (actor) state.actors[id] = actor;
    }
    const handled = new Set(before.active.map(a => a.key));
    for (const active of scene.engine.active) {
      if (handled.has(active.key)) continue;
      if (state.actors[active.bearer] && !before.actors[active.source] && !absent.has(active.source)) {
        if (!state.active.some(e => e.key === active.key)) state.active.push(active);
        continue;
      }
      if (!absent.has(active.bearer) && !absent.has(active.source)) continue;
      if (active.focus && state.actors[active.source]?.focus !== active.focus) continue;
      if (state.actors[active.source] && state.actors[active.bearer]) state.active.push(active);
    }
  }
  if (!isDeepStrictEqual(before.active.filter(a => a.kind === 'zone'), state.active.filter(a => a.kind === 'zone')))
    scene.fieldRevision = (scene.fieldRevision ?? 0) + 1;
  scene.engine = state;
  settleSizes(scene);
  scene.battleRevision = (scene.battleRevision ?? 0) + 1;
  delete scene.waiting;
}
