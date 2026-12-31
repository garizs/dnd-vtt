import { exhaustionLevel } from '@garizs/dnd-core/active';
import { adjustedDamage, applyDamageTypes, type Protection } from '@garizs/dnd-core/combat';
import { needsSource } from '@garizs/dnd-core/data/states';
import { conditionImmunity, effectLines } from '@garizs/dnd-core/influence';
import type { Ability, ActiveEffect, Condition } from '@garizs/dnd-core/mechanic';
import type { DamageType } from '@garizs/dnd-core/items';
import type { ConditionChange, ConditionView, Flag, FlagName, Guard, QuickEditorProps } from '@garizs/dnd-ui/table/QuickEditor';
import { sizeNames } from '@vtt/shared/table/bestiary.ts';
import { effectsOf } from '@vtt/shared/table/effects.ts';
import { figure, figureOf, sideOf, type Side, type Size } from '@vtt/shared/table/footprint.ts';
import { abilityShort } from '@vtt/shared/table/place-text.ts';
import { actionsOf, type ActionChange } from '@vtt/shared/table/actions.ts';
import type { Cell, Command, EffectChange, Token, View } from '@vtt/shared/table/protocol.ts';
import { stateNames } from '@vtt/shared/table/reveal.ts';
import { markArt } from '../table/battle.ts';
import { fateOf, onField, studyWhole } from '../table/battle-model.ts';
import { applications, effectDetail, hasOwnSign } from '../table/effect-display.ts';
import { terms, termOf } from '../table/effect-display.ts';
import { msg } from '../table/i18n.ts';
import { conditionsCommand } from './tune.ts';

/* Быстрая правка фигур. Для героя с уроном одного вида передаём также число до сопротивления.
 * Серверу оно нужно, если раньше сопротивления урон принимает защита. */

const every = (list: readonly boolean[]): Flag => list.every(Boolean) || (list.some(Boolean) ? 'mixed' : false);
/** What all of them have in common. */
function common<T>(list: readonly T[]): T | undefined {
  return list.every(one => one === list[0]) ? list[0] : undefined;
}

// ── Hit points ──

function guardOf({ immune, resistant, vulnerable }: Protection = {}): Guard | undefined {
  // Both at once is a half and then twice as much, no single sign tells it.
  return immune ? 'immune' : resistant && vulnerable ? undefined : resistant ? 'resist' : vulnerable ? 'weak' : undefined;
}
/** How all the chosen take each type. The server has put it into the view of the GM. */
export function guardsOf(tokens: readonly Token[]): Record<string, Guard> {
  const types = Object.keys(tokens[0]?.wards?.damage ?? {});
  return Object.fromEntries(types.flatMap(type => {
    const guard = common(tokens.map(t => guardOf(t.wards?.damage?.[type])));
    return guard ? [[type, guard]] : [];
  }));
}

export type HealthEdit = { kind: 'damage' | 'heal' | 'temp'; amount: number; type: string | null; half: boolean; critical?: boolean };
/** At zero hit points a critical hit is two failed death saves, PHB 2014 p. 197. Whoever is on his feet does not care. */
export const critMatters = (tokens: readonly Token[]): boolean => tokens.length > 0 && tokens.every(t => t.kind === 'hero' && !!t.health?.max && !t.health.current && fateOf(t) !== 'dead');
/** One command and one entry of the journal for each. Whoever has no hit points on the table is left out. */
export function healthCommands(view: View, tokens: readonly Token[], { kind, amount, type, half, critical }: HealthEdit): Command[] {
  const seen = !view.curtain && (view.activeId === undefined || view.activeId === view.locationId);
  // Nothing heals the dead, PHB 2014 p. 197. The refusal stops the rest, so they come last.
  const dead = (t: Token) => Number(kind === 'heal' && fateOf(t) === 'dead');
  return tokens.filter(t => t.health?.max).toSorted((a, b) => dead(a) - dead(b)).map((token): Command => {
    const base = { type: 'health' as const, id: token.id, revision: token.healthRevision ?? 0 };
    if (kind !== 'damage') return { ...base, change: { kind, amount } };
    const known = type ?? '', { total: raw } = applyDamageTypes([{ type: known, roll: { kind: 'fixed', total: amount } }], new Map(), { half });
    // Предел считает и сервер, ему нужен урон до защиты.
    const total = adjustedDamage(raw, token.wards?.damage?.[known] ?? {});
    return { ...base, change: { kind, amount: total, ...(type && { types: [type as DamageType] }), ...(type && { raw }), ...(critical && critMatters([token]) && { critical: true as const }) }, ...(seen && { showDamage: true }) };
  });
}

// ── States ──

const tired = 'exhaustion', load = 'dragging';
const carried = (token: Token, id: string) => (token.effects ?? []).filter(e => e.conditions.some(c => c === id));
/** The state alone, without a spell that has brought it. Only this can get another source or term. */
const isMark = (e: ActiveEffect) => e.conditions.length === 1 && e.key === e.conditions[0];
const markOf = (token: Token, id: string) => carried(token, id).find(isMark);

function termIn(effect: ActiveEffect | undefined, view: View) {
  return effect && (effect.until.every(u => 'manual' in u) ? 'manual' : termOf(effect, view));
}
function immunity(token: Token, id: Condition): string | undefined {
  if (token.wards?.states?.includes(id)) return msg('Иммунитет');
  const why = conditionImmunity(effectsOf(token), token.id).get(id);
  return why && msg`Иммунитет: ${why.label}`;
}

/** Fourteen states, exhaustion and the load, for all the chosen at once. */
export function conditionsView(view: View, tokens: readonly Token[]): ConditionView[] {
  const nameIn = (id?: string) => view.tokens.find(t => t.id === id)?.name;
  const states = stateNames.map(([id, title]): ConditionView => {
    const causes = tokens.map(t => markOf(t, id) ?? carried(t, id)[0]), on = every(causes.map(Boolean));
    const source = on === true ? common(causes.map(e => nameIn(e?.from) && e!.from!)) : undefined;
    const term = on === true ? common(causes.map(e => termIn(e, view))) : undefined;
    const why = tokens.map(t => immunity(t, id)), blocked = why.every(Boolean) ? common(why) ?? msg('Иммунитет') : undefined;
    // The players do not see it, and the GM has to know that.
    const hidden = causes.some(e => e?.hide === 'gm');
    return { id, art: 'condition:' + id, name: hidden ? msg`${title}, скрыто от игроков` : title, on,
      ...(source && { source }), ...(term && { term }), ...(blocked && { blocked }) };
  });
  const level = common(tokens.map(t => exhaustionLevel(t.effects ?? [], t.id))), loads = tokens.map(t => t.movement?.dragging), size = common(loads);
  return [...states,
    { id: tired, art: 'condition:exhaustion', name: msg('Истощение'), on: level === undefined ? 'mixed' : level > 0, level: { value: level ?? 0, max: 6 } },
    { id: load, art: 'feature:base:grapple', name: msg('Тащит существо'), on: every(loads.map(Boolean)), ...(size && { source: size }),
      choice: { label: msg('Размер'), options: figure.shape.size.options.map(id => ({ id, name: sizeNames[id] })) } }];
}

/** Who could have caused a state. Whoever acts now is the likeliest one. */
export const sourcesOf = (view: View) => [...onField(view)].sort((a, b) => Number(b.id === view.turn) - Number(a.id === view.turn))
  .map(({ id, name }) => ({ id, name }));
export const termNames = terms.map(([id, name]) => ({ id, name }));

type Add = Extract<EffectChange, { kind: 'add' }>;
type Term = NonNullable<Add['until']>;
/** What of an earlier term a new mark can repeat. */
const kept = (until: ActiveEffect['until']): Term => until.flatMap((u): Term => 'manual' in u ? [{ manual: true }] : 'minutes' in u ? [{ minutes: u.minutes }]
  : 'rest' in u ? [{ rest: u.rest }] : 'skip' in u && (u.edge.of === 'target' || u.edge.of === 'source') ? [{ edge: { of: u.edge.of, at: u.edge.at }, skip: u.skip ? 1 : 0 }] : []);
const effect = (change: EffectChange): Command => ({ type: 'effect', change });

/** A string says why nothing is sent. */
export function conditionCommands(view: View, tokens: readonly Token[], id: string, { on, level, source, term }: ConditionChange): Command[] | string {
  if (id === tired) {
    // PHB 2014 p. 291. One effect with a level.
    const to = on ? level ?? 1 : 0, targets = tokens.filter(t => exhaustionLevel(t.effects ?? [], t.id) !== to).map(t => t.id);
    return targets.length ? [effect({ kind: 'add', targets, what: { exhaustion: to } })] : [];
  }
  if (id === load) {
    const dragging = on ? (source ?? 'medium') as Size : undefined;
    return tokens.filter(t => t.movement?.dragging !== dragging).map(token => conditionsCommand(view, token, { dragging }));
  }
  const condition = id as Condition, what = { condition };
  if (!on) {
    const uids = tokens.flatMap(t => carried(t, id).map(e => e.uid));
    return uids.length ? [effect({ kind: 'end', uids })] : [];
  }
  if (source === undefined && term === undefined) {
    const targets = tokens.filter(t => !carried(t, id).length).map(t => t.id);
    return targets.length ? [effect({ kind: 'add', targets, what })] : [];
  }
  // Another source or term is another mark in place of the former one.
  const over: string[] = [], groups = new Map<string, Add>();
  for (const token of tokens) {
    const old = markOf(token, id), from = source === undefined ? old?.from : source ?? undefined;
    const until = term === undefined ? old && kept(old.until) : terms.find(([key]) => key === term)?.[2];
    if (from === token.id && needsSource(condition)) return msg('Источник: кто-то другой');
    if (!from && until?.some(u => 'edge' in u && u.edge.of === 'source')) return msg('Нужен источник');
    if (old) over.push(old.uid);
    const key = JSON.stringify([from, until]), group = groups.get(key);
    if (group) group.targets.push(token.id);
    else groups.set(key, { kind: 'add', targets: [token.id], what, ...(from && { from }), ...(until?.length && { until }) });
  }
  return [...(over.length ? [effect({ kind: 'end', uids: over })] : []), ...[...groups.values()].map(effect)];
}

/** Spells and other effects that are not a mere state: what they do, by whom, how long. */
export function heldOn(view: View, token: Token) {
  return applications((token.effects ?? []).filter(hasOwnSign)).map(({ main, focus, parts }) => {
    const { uid, art, name } = main, hold = !!focus;
    const does = parts.flatMap(e => e === focus ? [] : effectLines(e)).filter(line => line !== name).join(', ');
    const title = hold ? msg`Концентрация: ${name}` : name;
    return { uid, art: markArt(art), name, hold, hint: [title, does, effectDetail(view, main)].filter(Boolean).join(' · ') };
  });
}

// ── Saves ──

/** The players are asked together and throw for themselves. Every mob is thrown for at once, and only the GM sees it, PHB 2014 p. 179. */
export function saveCommands(tokens: readonly Token[], save: Ability): Command[] {
  const ask = (ids: string[]): Command => ({ type: 'askCheck', ids, save, dc: null, secret: false });
  const heroes = tokens.filter(t => !mob(t)).map(t => t.id);
  return [...(heroes.length ? [ask(heroes)] : []), ...tokens.filter(mob).map(({ id }) => ask([id]))];
}
export const savesOf = (view: View, tokens: readonly Token[]): QuickEditorProps['saves'] => {
  const known = tokens.length === 1 ? studyWhole(view, tokens[0]!.id)?.stats : undefined;
  return (Object.keys(abilityShort) as Ability[]).map(id => {
    const name = abilityShort[id], value = known?.find(({ label }) => label === name)?.save;
    return { id, name, ...(value !== undefined && { value }) };
  });
};

// ── Marks ──

const mob = (token: Token) => token.kind === 'mob', shown = ({ reveal }: Token) => !!reveal?.health && reveal.health !== 'hidden';
/** At whoever leaves its reach the hero strikes by itself, or its player is asked. */
const strikesBack = ({ chase }: Token) => chase !== 'ask';
/** Only what belongs to every one of the chosen. */
export function flagsOf(view: View, tokens: readonly Token[]): QuickEditorProps['flags'] {
  const standing = tokens.filter(t => !t.defeated);
  return {
    ...(tokens.every(mob) && { visible: every(tokens.map(t => !t.hidden)), health: every(tokens.map(shown)) }),
    ...(view.initiative && standing.length && { reaction: every(standing.map(t => !actionsOf(t).reaction)) }),
    ...(!tokens.some(mob) && { inspired: every(tokens.map(t => !!t.inspiration)), auto: every(tokens.map(strikesBack)) }),
    defeated: every(tokens.map(t => !!t.defeated)),
  };
}
export function flagCommands(view: View, tokens: readonly Token[], name: FlagName, on: boolean): Command[] {
  switch (name) {
    case 'visible': return tokens.filter(t => mob(t) && !!t.hidden === on).map(({ id }) => ({ type: 'hide', id, hidden: !on }));
    case 'health': return tokens.filter(t => mob(t) && shown(t) !== on).map(({ id, reveal, revealRevision = 0 }) =>
      ({ type: 'reveal', id, revision: revealRevision, reveal: { ...reveal, health: on ? 'bar' : 'hidden' } }));
    case 'reaction': return !view.initiative ? [] : tokens.filter(t => !t.defeated && actionsOf(t).reaction === on)
      .map(t => actionCommand(view, t, { kind: on ? 'restoreReaction' : 'reaction' }));
    case 'inspired': return tokens.filter(t => !mob(t) && !!t.inspiration !== on).map(({ id, inspirationRevision = 0 }) =>
      ({ type: 'inspiration', id, revision: inspirationRevision, active: on }));
    case 'defeated': return tokens.filter(t => !!t.defeated !== on).map(({ id }) => ({ type: 'defeat', id, defeated: on }));
    case 'auto': return tokens.filter(t => !mob(t) && strikesBack(t) !== on).map(({ id }) => ({ type: 'habit', id, chase: on ? 'auto' : 'ask' }));
  }
}
export const sideOfAll = (tokens: readonly Token[]): Side | 'mixed' => common(tokens.map(sideOf)) ?? 'mixed';
export const sideCommands = (tokens: readonly Token[], side: Side): Command[] => tokens.filter(t => sideOf(t) !== side).map(token =>
  ({ type: 'figure', id: token.id, revision: token.figureRevision ?? 0, figure: { ...figureOf(token), side } }));

/** The server leads the figure in a straight line and stops it before a wall or somebody else, PHB 2014 p. 195. */
export const pushCommand = ({ id }: Token, at: Cell): Command => ({ type: 'push', id, at });

// ── The place of the panel ──

export type Box = { left: number; top: number; right: number; bottom: number };
/** To the right of the figure, else to the left, under it or over it: wherever the panel fits without covering it.
 * room is what the queue, the journal and the panel of the turn leave free. */
export function placeBeside(at: Box, { width, height }: { width: number; height: number }, room: Box): { x: number; y: number } {
  const gap = 12, within = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  const middle = within((at.left + at.right - width) / 2, room.left, room.right - width), level = within(at.top, room.top, room.bottom - height);
  if (at.right + gap + width <= room.right) return { x: Math.max(room.left, at.right + gap), y: level };
  if (at.left - gap - width >= room.left) return { x: Math.min(room.right, at.left - gap) - width, y: level };
  if (at.bottom + gap + height <= room.bottom) return { x: middle, y: Math.max(room.top, at.bottom + gap) };
  if (at.top - gap - height >= room.top) return { x: middle, y: Math.min(room.bottom, at.top - gap) - height };
  // Nowhere: the side with more room.
  return { x: at.left + at.right > room.left + room.right ? room.left : Math.max(room.left, room.right - width), y: level };
}
const actionCommand = (view: View, actor: Token, change: ActionChange): Command =>
  ({ type: 'action', id: actor.id, revision: actionsOf(actor).revision, initiativeRevision: view.initiative!.revision, change });
