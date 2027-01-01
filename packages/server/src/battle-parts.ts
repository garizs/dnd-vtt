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
 * своя отмена и своё событие на экранах.
 * traits: что сработало само на смене хода. Строка и событие у каждого свои, а отменяется оно вместе с ходом. */
export type Part = { id: string; cause: Cause; actor?: string; main: boolean; notices: Notice[]; outcome?: CombatEvent; traits?: CombatEvent[] };

/** Номер не меняется при повторном расчёте: ответ и перезапуск не плодят те же события. */
export function partId(id: string, at: number) {
  if (!at) return id;
  const hash = createHash('sha256').update(id + ':' + at).digest('hex');
  return [hash.slice(0, 8), hash.slice(8, 12), '4' + hash.slice(13, 16), '8' + hash.slice(17, 20), hash.slice(20, 32)].join('-');
}

const own = ({ kind }: Pick<Episode, 'kind'>) => kind === 'move' || kind === 'action';
const loose = (notices: readonly Notice[]) => notices.filter(n => !n.trait);
/** Без опасных мест и ударов вслед: те и так стоят отдельно. */
const plain = (notices: readonly Notice[], episodes: readonly Episode[] = []) =>
  notices.filter((_, i) => !episodes.some(e => !own(e) && e.first <= i && i < e.end));
/** Сработавшее само, каждое отдельно. Хозяина и название говорит сам исполнитель, у скрытого наложения они помечены для мастера.
 * Сработало, но ничего не показало — строки не просит. */
const seen = new Set<Notice['kind']>(['hit', 'miss', 'save', 'check', 'damage', 'heal', 'move', 'fall', 'death', 'summon']);
function traitsOf(id: string, notices: readonly Notice[], eventOf: (notices: Notice[], id: string, actor: string, last: boolean) => CombatEvent | undefined): CombatEvent[] {
  const groups = new Map<number, Notice[]>();
  for (const n of notices) if (n.trait) groups.set(n.trait, [...groups.get(n.trait) ?? [], n]);
  return [...groups].flatMap(([at, said], i) => {
    const actor = said.find(n => n.kind === 'use')?.actor;
    const event = actor && said.some(n => seen.has(n.kind)) && eventOf(said, partId(id + ':trait', at), actor, i === groups.size - 1);
    if (!event) return [];
    event.cause = 'aura';
    return [event];
  });
}

export function partsOf({ record, notices, episodes }: Pick<Done, 'record' | 'notices' | 'episodes'>, issued: Command): Part[] {
  if (!episodes || episodes.length < 2) {
    const [only] = episodes ?? [], chain = only && !own(only) ? only : undefined;
    return [{ id: record.id, cause: chain ? chain.kind as Cause : issued.type, main: !chain, notices: chain ? [...notices] : loose(notices),
      actor: chain?.actor ?? record.command.actor }];
  }
  const first = episodes.findIndex(own);
  return episodes.map(({ kind, actor, first: from, end }, at): Part => ({
    id: partId(record.id, at), main: at === first, notices: own({ kind }) ? loose(notices.slice(from, end)) : notices.slice(from, end),
    actor: at === first ? record.command.actor : actor,
    cause: kind === 'chase' || kind === 'place' ? kind : at !== first && kind === 'move' ? 'walk' : issued.type,
  }));
}

/** Уже случившееся до вопроса, начиная с того, что ещё не показано, и начатое сейчас. */
export function waitingParts(open: PendingBattle, notices: Notice[], episodes: readonly Episode[] = []): CombatEvent[] {
  const told = open.told ?? 0;
  const rows = [...episodes.map(e => ({ ...e, closed: true })), { kind: undefined, actor: open.command.actor, first: episodes.at(-1)?.end ?? 0, end: notices.length, closed: false }];
  open.told = episodes.length;
  const events = rows.flatMap(({ kind, actor, first, end, closed }, at) => {
    if (closed && at < told) return [];
    const chain = kind === 'chase' || kind === 'place';
    const part = notices.slice(first, end);
    const event = waitingEvent(open, chain ? part : loose(part), partId(open.id, at), chain ? actor : open.command.actor, closed);
    if (event && chain) event.cause = kind;
    return event ?? [];
  });
  // Вопрос мог прийти посреди последнего из сработавших: оно покажется ещё раз, уже целиком.
  const before = open.toldTraits ?? 0;
  let ready = 0;
  const traits = traitsOf(open.id, plain(notices, episodes), (said, id, actor, last) => {
    if (!last) ready++;
    return waitingEvent(open, said, id, actor, !last);
  });
  open.toldTraits = ready;
  return [...events, ...traits.slice(before)];
}

/** Сработавшее само за всё действие, по порядку. */
export const traitEvents = (done: Done): CombatEvent[] => traitsOf(done.record.id, plain(done.notices, done.episodes),
  (said, id, actor) => battleEvent(done, { id, actor, main: false, notices: said.filter(n => !n.deathSave) }));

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
