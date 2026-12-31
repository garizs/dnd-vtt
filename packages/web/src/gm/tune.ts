import { insertByScore } from '@garizs/dnd-core/order';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { conditionsOf, fearSources, marked } from '@vtt/shared/table/effects.ts';
import { visibleToken } from '@vtt/shared/table/fog.ts';
import type { Figure } from '@vtt/shared/table/footprint.ts';
import { movementConditions, speedsOf, type MovementConditions, type MovementSpeeds } from '@vtt/shared/table/movement-speed.ts';
import { defaultGrid, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { slotLevels } from '@vtt/shared/table/slots.ts';
import { reshaped, type Facts } from '../prep/figure-edits.ts';
import { standWhy } from '../prep/scene-edits.ts';
import { onField } from '../table/battle-model.ts';

/* What the GM corrects by hand about one figure at the table. */

/** His phone keeps what the sheet counts. The table asks the sheet and does not write over it. */
export const hasSheet = (view: View, { id }: Token): boolean => !!view.lobby?.sheetHeroes.includes(id);

// ── The queue ──

/** The number written for one of them in the middle of a fight. Whoever has it takes the place it gives, nobody else moves. */
export function scoreCommand(view: View, id: string, total: number): Command | undefined {
  const { initiative } = view;
  if (!initiative) return;
  const heroes = new Set(view.tokens.filter(t => t.kind === 'hero').map(t => t.id));
  const { order, scores } = insertByScore({ order: initiative.order, round: initiative.round, scores: initiative.scores ?? {} }, [id], { [id]: total },
    one => ({ dex: initiative.dex?.[one] ?? 10, hero: heroes.has(one) }));
  return { type: 'initiative', order, scores, revision: initiative.revision };
}
/** This one acts now, whoever was next. For the one who acts already the turn begins anew. */
export const turnCommand = (view: View, id: string): Command => ({ type: 'turn', id, revision: view.initiative?.revision ?? null });

// ── The conditions form ──

/** The table takes them all at once: what is not named goes back as it is. */
export function conditionsCommand(view: View, token: Token, change: Pick<MovementConditions, 'dragging'>, speeds?: MovementSpeeds): Command {
  const conditions = { ...movementConditions.strip().parse(conditionsOf(marked(token)) ?? {}), ...change };
  if (!conditions.dragging) delete conditions.dragging;
  return { type: 'action', id: token.id, revision: actionsOf(token).revision, initiativeRevision: view.initiative?.revision ?? view.initiativeRevision ?? 0,
    change: { kind: 'conditions', conditions, fearSource: fearSources(token)[0] ?? null, ...(speeds && { speeds }) } };
}
/** 0: it cannot move that way. */
export function speedCommand(view: View, token: Token, mode: keyof MovementSpeeds, feet: number): Command {
  const { [mode]: _old, ...rest } = speedsOf(token);
  return conditionsCommand(view, token, {}, { ...rest, ...(feet && { [mode]: feet }) });
}

// ── A hero without a sheet ──

export const factsCommand = ({ id, name, color, movement }: Token, facts: Pick<Facts, 'name' | 'color' | 'portrait' | 'speed' | 'reach'>): Command =>
  ({ type: 'edit', id, name, color, speed: movement?.speed ?? 0, ...facts });
/** A string says why it does not fit there. */
export function shapeCommand(view: View, token: Token, change: Partial<Figure>): Command | string {
  const figure = reshaped(token, change);
  return standWhy(view, onField(view), { ...token, figure }, token) ?? { type: 'figure', id: token.id, revision: token.figureRevision ?? 0, figure };
}

/** The table spends and returns them one by one. */
export function slotCommands({ id, slots }: Token, level: number, left: number): Command[] {
  const now = slots?.levels.find(row => row.level === level)?.current ?? left, revision = slots?.revision ?? 0;
  return Array.from({ length: Math.abs(left - now) }, (_, i) => ({ type: 'slots', id, revision: revision + i, change: { kind: left < now ? 'spend' : 'restore', level } }));
}
export const slotMaxCommand = ({ id, slots }: Token, level: number, max: number): Command => ({ type: 'slots', id, revision: slots?.revision ?? 0,
  change: { kind: 'set', limits: Array.from({ length: slotLevels }, (_, i) => i + 1 === level ? max : slots?.levels.find(row => row.level === i + 1)?.max ?? 0) } });
export const slotsBack = ({ id, slots }: Token): Command | undefined =>
  slots?.levels.some(({ current, max }) => current < max) ? { type: 'slots', id, revision: slots.revision, change: { kind: 'restoreAll' } } : undefined;

/** The player of this hero sees no map: every cell under him is in the fog. */
export const inFog = (view: View, token: Token): boolean => token.kind === 'hero' && !token.away && view.activeId === view.locationId
  && !!view.online?.includes(token.id) && !visibleToken(view.fog, view.grid ?? defaultGrid, token);
