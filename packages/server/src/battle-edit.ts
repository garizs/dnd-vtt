import { isDeepStrictEqual } from 'node:util';
import { orderFor, ownerView } from './battle-flags.ts';
import { Run } from '@garizs/dnd-core/engine/runtime';
import { canSee } from '@garizs/dnd-core/engine/sources';
import { studyPlan } from './study.ts';
import { ref } from '@garizs/dnd-core/engine/book';
import type { Command as Request, Expiry, Manual, World } from '@garizs/dnd-core/engine/world';
import { dash, disengage, ready } from '@garizs/dnd-core/skills/heroes/common';
import { currentScene, type Campaign, type Scene } from './locations.ts';
import { zoneAt } from './places.ts';
import { inBounds, defaultGrid, type Command, type EffectChange } from '@vtt/shared/table/protocol.ts';
import type { BattleSeat } from './battle-prompts.ts';

type Denied = { kind: 'reject'; reason: 'stale' | 'invalid' | 'access' | 'dead' | 'down' | 'party' | 'blocked' | 'deathSave' | 'sceneChanged' };
const refuse = (reason: Denied['reason']): Denied => ({ kind: 'reject', reason });
const adjust = (actor: string, change: Manual): Request => ({ type: 'manual', actor, change });

function effect(world: World, d: EffectChange): Request | Denied {
  const { active, clock } = world.state;
  if (d.kind !== 'add') {
    const key = d.kind === 'end' ? d.uids[0] : d.uid;
    const row = key && active.find(a => a.key === key || a.focus === key);
    const owner = row && (row.focus === key || !world.state.actors[row.bearer] ? row.source : row.bearer);
    if (!owner || !row) return refuse('stale');
    if (d.kind === 'shake') return row.focus && key === row.focus && world.state.actors[row.source]?.focus === key
      ? adjust(row.source, { op: 'shake' }) : refuse('stale');
    if (d.kind === 'hide') return adjust(owner, { op: 'hide', key: d.uid, hidden: d.hidden });
    if (d.kind === 'end') return new Set(d.uids).size === d.uids.length ? adjust(owner, { op: 'end', keys: d.uids }) : refuse('invalid');
    return refuse('invalid');
  }
  const { from, targets, what } = d;
  if (new Set(targets).size !== targets.length || targets.some(id => !world.state.actors[id])) return refuse('invalid');
  if (from && !world.state.actors[from] || !from && (d.concentration || d.until?.some(t => 'edge' in t && t.edge.of === 'source')))
    return refuse('invalid');
  const source = from ?? targets[0]!;
  if ('exhaustion' in what) return adjust(source, { op: 'exhaustion', targets, level: what.exhaustion });
  const id = 'condition' in what ? what.condition : what.known;
  const key = id.includes(':') ? id : ('known' in what ? 'spell:' : 'effect:') + id;
  const expiry = d.until?.flatMap((t): Expiry[] => {
    if ('edge' in t) return [{ owner: t.edge.of === 'source' ? source : undefined,
      fromTurn: clock.turn + t.skip, edge: t.edge.at === 'turnStart' ? 'start' : 'end' }];
    if ('rest' in t) return [{ rest: t.rest }];
    if ('minutes' in t) return [{ owner: source, edge: 'start', rounds: t.minutes * 10 }];
    return [];
  });
  const retry = d.save && { ability: d.save.ability, dc: d.save.dc, edge: d.save.at === 'turnStart' ? 'start' as const : 'end' as const };
  const choices = 'chosen' in what && what.chosen ? Object.fromEntries(Object.entries(what.chosen).map(([k,v]) => [k,[v]])) : undefined;
  return adjust(source, { op: 'apply', targets, ref: key, expiry, focus: from ? d.concentration : false, hidden: d.hidden,
    retry, slot: 'slot' in what ? what.slot : undefined, choices });
}

export function correction(world: World, campaign: Campaign, s: Scene, seat: BattleSeat, cmd: Command): Request | Denied {
  const gm = seat.by === 'gm';
  if (cmd.type === 'place') {
    if (!gm) return refuse('access');
    if (cmd.context !== s.id) return refuse('sceneChanged');
    if (cmd.revision !== (s.fieldRevision ?? 0)) return refuse('stale');
    const edit = cmd.change, board = s.grid ?? defaultGrid;
    if (edit.kind === 'put') return refuse('invalid');
    if (edit.kind === 'trigger') {
      const key = zoneAt(s, edit.uid)?.key ?? s.field?.find(p => p.uid === edit.uid)?.uid;
      if (!key || !world.state.actors[edit.who] || world.state.actors[edit.who]?.detached) return refuse('invalid');
      return adjust(edit.who, { op: 'trigger', key });
    }
    const zone = zoneAt(s, edit.uid);
    if (!zone || !world.state.actors[zone.source]) return refuse('stale');
    const { key, source } = zone;
    if ('at' in edit && !inBounds(edit.at, board)) return refuse('invalid');
    switch (edit.kind) {
      case 'remove': return adjust(source, { op: 'end', keys: [key] });
      case 'secret': return adjust(source, { op: 'zone', key, hidden: edit.on });
      case 'move': return adjust(source, { op: 'zone', key, at: edit.at });
      case 'cells': {
        if (!edit.cells.length) return adjust(source, { op: 'end', keys: [key] });
        if (!edit.cells.every(c => inBounds(c, board))) return refuse('invalid');
        const cells = [...new Map(edit.cells.map(c => [c.y * board.cols + c.x, c])).values()];
        return adjust(source, { op: 'zone', key, cells });
      }
      case 'ignite': return adjust(source, { op: 'zone', key, ignite: edit.at });
      case 'hit': return adjust(source, { op: 'zone', key, hit: { amount: edit.amount, damageType: edit.type, at: edit.at } });
      default: return refuse('invalid');
    }
  }
  if (cmd.type === 'askCheck') {
    if (!gm || s.id !== campaign.activeId) return refuse('access');
    if (!!cmd.skill === !!cmd.save) return refuse('invalid');
    const targets = [...new Set(cmd.ids)];
    if (targets.some(id => !s.tokens.some(t => t.id === id && !t.away && (t.kind === 'hero' || !cmd.skill && targets.length === 1))))
      return refuse('access');
    return adjust(targets[0]!, { op: 'check', targets, skill: cmd.skill, save: cmd.save, dc: cmd.dc ?? undefined, secret: cmd.secret });
  }
  if (cmd.type === 'effect') {
    if (!gm) return refuse('access');
    // Герой живёт на показанной карте. На чужой копии правка потерялась бы вместе с ней.
    const { change } = cmd, on = change.kind === 'add' ? change.targets : world.state.active.flatMap(a =>
      (change.kind === 'end' ? change.uids : [change.uid]).flatMap(uid => uid === a.key ? [a.bearer] : uid === a.focus ? [a.source, a.bearer] : []));
    if (s.id !== campaign.activeId && on.some(id => s.tokens.some(t => t.id === id && t.kind === 'hero'))) return refuse('party');
    return effect(world, change);
  }
  if (cmd.type === 'time') return gm && !s.initiative && !currentScene(campaign).initiative
    ? adjust(world.state.clock.current || Object.keys(world.state.actors)[0] || '', { op: 'time', minutes: cmd.minutes }) : refuse('access');
  if (!('id' in cmd) || !cmd.id || !seat.controls(cmd.id)) return refuse('access');
  const id = cmd.id, token = s.tokens.find(t => t.id === id), actor = world.state.actors[id];
  if (!token || !actor) return refuse('access');
  if (s.id !== campaign.activeId && token.kind === 'hero') return refuse('party');
  const manual = (change: Manual) => adjust(id, change);
  switch (cmd.type) {
    case 'study': {
      if (token.kind !== 'hero' || token.away || token.defeated || s.turn && s.turn !== id) return refuse('access');
      if (cmd.revision !== (token.actions?.revision ?? 0) || cmd.initiativeRevision !== (s.initiative ? s.revision : null)) return refuse('stale');
      const target = s.tokens.find(t => t.id === cmd.target);
      if (target?.kind !== 'mob' || target.away || !seat.visible(target.id) || !canSee(new Run(world, {}, true), id, target.id)) return refuse('access');
      const plan = studyPlan(campaign, token, target, cmd.way);
      if (!plan) return refuse('invalid');
      return manual({ op: 'check', ...(s.initiative && { action: true as const }), targets: [id], ...plan });
    }
    case 'check':
      if (token.kind !== 'hero' || token.away || token.defeated || s.initiative) return refuse('access');
      if (!actor.noHp && !actor.hp) return refuse('down');
      return manual({ op: 'check', targets: [id], skill: cmd.skill });
    case 'push':
      if (!gm) return refuse('access');

      return manual({ op: 'push', at: cmd.at });
    case 'adjust': {
      if (cmd.change.kind !== 'endConcentration' || !cmd.context || !actor.focus) return refuse('access');
      if (campaign.sheets?.[id]?.revision !== cmd.revision) return refuse('stale');
      if (!world.state.active.some(a => a.source === id && a.focus === actor.focus && !a.hidden)) return refuse('access');
      return { type: 'dropFocus', actor: id };
    }
    case 'effectOrder': {
      if (cmd.context !== s.id) return refuse('sceneChanged');
      const shown = gm ? undefined : ownerView(s, id, new Set([id]));
      const group = orderFor(s, id, shown)?.find(g => isDeepStrictEqual(g, cmd.before));
      if (!group) return refuse('stale');
      const at = group.uids.indexOf(cmd.earlier);
      if (at < 1) return refuse('invalid');
      return manual({ op: 'earlier', key: cmd.earlier, previous: group.uids[at - 1]! });
    }
    case 'releaseFocus':
      if (!cmd.context) return refuse('sceneChanged');
      if (!actor.focus || cmd.uid !== actor.focus || !world.state.active.some(a => a.source === id && a.focus === cmd.uid && !a.hidden))
        return refuse('stale');
      return { type: 'dropFocus', actor: id };
    case 'fall': {
      if (!gm || s.id !== campaign.activeId) return refuse('access');
      for (const t of [cmd, ...cmd.others]) {
        const u = s.tokens.find(item => item.id === t.id);
        if (!u || u.away || !u.health) return refuse('access');
        if ((u.healthRevision ?? 0) !== t.revision) return refuse('stale');
      }
      return manual({ op: 'fall', feet: cmd.feet, others: cmd.others.map(t => t.id) });
    }
    case 'health': {
      const { change: c, deathSaves: death } = cmd;
      if (cmd.showDamage && (!gm || c.kind !== 'damage')) return refuse('access');
      if (cmd.revision !== (token.healthRevision ?? 0)) return refuse('stale');
      if (!gm && actor.dead) return refuse('dead');
      if (death && (!campaign.sheets?.[id] || c.kind !== 'set' || c.current)) return refuse('invalid');
      if (c.kind === 'set') {
        if (!gm && campaign.sheets?.[id] && c.max !== token.health?.max) return refuse('access');
        return manual({ op: 'health', current: c.current, temp: c.temp, max: c.max, failed: death?.fail, success: death?.ok, stable: death?.stable });
      }
      if (c.kind === 'clear') return campaign.sheets?.[id] ? refuse('access') : manual({ op: 'clearHealth' });
      if (!token.health?.max) return refuse('invalid');
      if (c.kind === 'deathSave') {
        if (token.kind !== 'hero' || actor.dead || actor.stable || actor.hp) return refuse('invalid');
        // PHB 2014, с. 197. В бою бросок один, в начале хода, и стол делает его сам.
        if (s.initiative) return refuse('deathSave');
        if (c.face !== undefined || c.roll || c.total !== undefined) return refuse('invalid');
        return manual({ op: 'deathSave' });
      }
      if (actor.dead) return refuse('dead');
      if (c.kind === 'damage') {
        if (c.critical && (token.kind !== 'hero' || actor.hp) || c.raw !== undefined && (!gm || c.types?.length !== 1)) return refuse('invalid');
        return manual({ op: 'damage', n: c.raw ?? c.amount, critical: c.critical, damageType: c.types?.length === 1 ? c.types[0] : undefined });
      }
      return manual({ op: c.kind, n: c.amount });
    }
    case 'slots': {
      if (token.kind !== 'hero' || cmd.change.kind === 'set' && campaign.sheets?.[id]) return refuse('access');
      if (cmd.revision !== (token.slots?.revision ?? 0)) return refuse('stale');
      const c = cmd.change;
      if (c.kind === 'set') return manual({ op: 'slots', limits: c.limits });
      if (c.kind === 'restoreAll') return manual({ op: 'slots' });
      const slot = actor.slots[c.level];
      if (slot === undefined || (c.kind === 'restore' ? slot >= (actor.slotMax[c.level] ?? 0) : slot < 1)) return refuse('access');
      return manual({ op: 'slot', level: c.level, left: slot + (c.kind === 'restore' ? 1 : -1) });
    }
    case 'action': {
      const c = cmd.change, own = s.turn === id;
      if (!s.initiative && c.kind !== 'conditions') return refuse('access');
      if (cmd.initiativeRevision !== s.revision || cmd.revision !== (token.actions?.revision ?? 0)) return refuse('stale');
      if (!gm && !actor.hp && !actor.noHp) return refuse('down');
      if (!gm && (actor.dead || (c.kind === 'reaction' ? actor.turn.reaction < 1 : !own))) return refuse('access');
      switch (c.kind) {
        case 'conditions': {
          if (!gm || c.speeds && campaign.sheets?.[id]) return refuse('access');
          const flags = ['grappled', 'restrained', 'paralyzed', 'stunned', 'unconscious', 'petrified'] as const;
          return manual({ op: 'conditions', ...(c.speeds && {speeds:c.speeds}), states: flags.map(key => ({ ref: 'effect:' + key, active: !!c.conditions[key] })),
            fear: c.fearSource ?? undefined, exhaustion: c.conditions.exhaustion ?? 0 });
        }
        case 'ready': case 'dash': case 'disengage': {
          if (!own) return refuse('access');
          const record = c.kind === 'ready' ? ready : c.kind === 'dash' ? dash : disengage;
          return { type: 'use', actor: id, skill: ref(record) };
        }
        case 'prone': return own || gm ? manual({ op: 'apply', ref: 'effect:prone' }) : refuse('access');
        case 'stand': return own ? manual({ op: 'stand' }) : refuse('access');
        case 'reaction':
          // Мастер вправе отметить уже состоявшийся расход даже у оглушённой цели.
          if (gm && actor.turn.reaction > 0) return manual({ op:'budget', what:'reaction', left:0 });
          return manual({ op:'pay', what:'reaction' });
        case 'action': return manual({ op: 'pay', what: c.kind });
        case 'bonus':
          if (c.does && !gm) return refuse('access');
          return manual({ op: 'pay', what: 'bonus', use: c.does && ref(c.does === 'dash' ? dash : disengage) });
        case 'forgoStrike': return actor.turn.attacks ? manual({ op: 'pay', what: 'attack' }) : refuse('access');
        case 'interact':
          if (!own || actor.turn.interaction) return refuse('access');
          // Предмет трогает тот, кто способен действовать (PHB 2014, с. 190). Мастер вправе отметить и за остальных.
          return manual(gm ? { op: 'budget', what: 'interaction', left: 0 } : { op: 'pay', what: 'interaction' });
        case 'upright': return gm ? manual({ op: 'stand', force: true }) : refuse('access');
        case 'movement': return gm ? manual({ op: 'budget', what: 'moved', left: c.spent }) : refuse('access');
        case 'restoreAction': case 'restoreBonus': case 'restoreReaction': case 'restoreInteract': {
          const what = ({ restoreAction: 'action', restoreBonus: 'bonus', restoreReaction: 'reaction', restoreInteract: 'interaction' } as const)[c.kind];
          return gm ? manual({ op: 'budget', what, left: 1 }) : refuse('access');
        }
        default: return refuse('invalid');
      }
    }
    default: return refuse('invalid');
  }
}
