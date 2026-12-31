import { createHash } from 'node:crypto';
import { applyChanges } from '@garizs/dnd-core/engine/changes';
import type { Episode } from '@garizs/dnd-core/engine/runtime';
import type { Notice, State } from '@garizs/dnd-core/engine/world';
import type { CombatEvent } from '@vtt/shared/table/combat-result.ts';
import type { Command } from '@vtt/shared/table/protocol.ts';
import type { Decision } from './battle-run.ts';
import { battleEvent, waitingEvent } from './battle-event.ts';
import type { PendingBattle } from './battle-table.ts';
import { putWorld } from './battle-world.ts';
import type { Cause } from './commands.ts';
import type { Campaign } from './locations.ts';
import { draftCampaign } from './terrain.ts';

type Done = Extract<Decision, { kind: 'done' }>;
/** Одно последствие действия: шаг, удар вслед, опасная клетка. У каждого своя строка журнала,
 * своя отмена и своё событие на экранах. */
export type Part = { id: string; cause: Cause; actor?: string; main: boolean; notices: Notice[]; outcome?: CombatEvent };

/** Номер не меняется при повторном расчёте: ответ и перезапуск не плодят те же события. */
export function partId(id: string, at: number) {
  if (!at) return id;
  const hash = createHash('sha256').update(id + ':' + at).digest('hex');
  return [hash.slice(0, 8), hash.slice(8, 12), '4' + hash.slice(13, 16), '8' + hash.slice(17, 20), hash.slice(20, 32)].join('-');
}

const own = ({ kind }: Episode) => kind === 'move' || kind === 'action';
export function partsOf({ record, notices, episodes }: Pick<Done, 'record' | 'notices' | 'episodes'>, issued: Command): Part[] {
  if (!episodes || episodes.length < 2) {
    const [only] = episodes ?? [], chain = only && !own(only) ? only : undefined;
    return [{ id: record.id, cause: chain ? chain.kind as Cause : issued.type, main: !chain, notices: [...notices],
      actor: chain?.actor ?? record.command.actor }];
  }
  const first = episodes.findIndex(own);
  return episodes.map(({ kind, actor, first: from, end }, at): Part => ({
    id: partId(record.id, at), main: at === first, notices: notices.slice(from, end),
    actor: at === first ? record.command.actor : actor,
    cause: kind === 'chase' || kind === 'place' ? kind : at !== first && kind === 'move' ? 'walk' : issued.type,
  }));
}

/** Уже случившееся до вопроса, начиная с того, что ещё не показано, и начатое сейчас. */
export function waitingParts(open: PendingBattle, notices: Notice[], episodes: readonly Episode[] = []): CombatEvent[] {
  const told = open.told ?? 0;
  const rows = [...episodes.map(e => ({ ...e, closed: true })), { kind: undefined, actor: open.command.actor, first: episodes.at(-1)?.end ?? 0, end: notices.length, closed: false }];
  open.told = episodes.length;
  return rows.flatMap(({ kind, actor, first, end, closed }, at) => {
    if (closed && at < told) return [];
    const chain = kind === 'chase' || kind === 'place';
    const event = waitingEvent(open, notices.slice(first, end), partId(open.id, at), chain ? actor : open.command.actor, closed);
    if (event && chain) event.cause = kind;
    return event ?? [];
  });
}

export function partEvent(done: Done, part: Part): CombatEvent | undefined {
  const event = battleEvent(done, part);
  if (event && (part.cause === 'chase' || part.cause === 'place')) event.cause = part.cause;
  return event;
}

/** Кампания после каждого последствия. Всё, что стол сделал сам (начало очереди, найденная ловушка,
 * места в кампании), принадлежит самому действию: до него считаем вперёд, после него от итога назад. */
export function steps(before: Campaign, after: Campaign, scene: string, start: State, episodes: readonly Episode[], main: number): Campaign[] {
  const states = [start], clone = structuredClone<State>;
  for (const { changes } of episodes) states.push(applyChanges(states.at(-1)!, changes));
  const result: Campaign[] = Array(episodes.length).fill(after);
  const put = (from: Campaign, was: State, now: State) => {
    const draft = draftCampaign(from), table = draft.scenes.find(s => s.id === scene)!;
    // Кто исчез позже, до того стоял на карте с тем же лицом.
    for (const t of before.scenes.find(s => s.id === scene)?.tokens ?? [])
      if (now.actors[t.id] && !table.tokens.some(other => other.id === t.id)) table.tokens.push(structuredClone(t));
    putWorld(draft, table, clone(was), clone(now));
    return draft;
  };
  for (let at = 0, ground = before; at < main; at++) ground = result[at] = put(ground, states[at]!, states[at + 1]!);
  for (let at = episodes.length - 2; at >= Math.max(0, main); at--) result[at] = put(result[at + 1]!, states[at + 2]!, states[at + 1]!);
  return result;
}
