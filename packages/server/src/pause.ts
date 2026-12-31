import type { ActionChange } from '@vtt/shared/table/actions.ts';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import { battleSeat } from './battle-cards.ts';
import { tableWorld } from './battle-world.ts';
import { currentScene, type Campaign, type Scene } from './locations.ts';
import type { Handlers } from './modules.ts';
import type { Phones } from './presence.ts';
import type { Audience } from './vision.ts';

/* A lost phone does not stop a fight. The fight waits only while it is the turn of that hero or a question
 * for that hero is open, and goes on by itself when the phone is back. campaign.hold is whom it waits for,
 * campaign.without is for whom the GM acts meanwhile. Both outlive a restart, who is on the line does not. */

type Kinds = ReadonlySet<Command['type']>;
/** What the GM does for a hero instead of the player. The first such step is already «go on without waiting». */
const leads: Kinds = new Set<Command['type']>(['battle', 'action', 'advance', 'study', 'check', 'answerPrompt']);
/** Of these a change that only the GM can make: it puts the record of the hero right and is not a step. */
const corrections: ReadonlySet<ActionChange['kind']> = new Set<ActionChange['kind']>(['conditions', 'movement', 'upright',
  'restoreAction', 'restoreBonus', 'restoreReaction', 'restoreInteract']);
/** The same out of the own turn of the hero: the GM notes what has already happened at the table. */
const marks: ReadonlySet<ActionChange['kind']> = new Set<ActionChange['kind']>(['reaction', 'prone']);
/** What the players put off while the fight waits. An answer, hit points, things and a free roll go on. */
const waits: Kinds = new Set<Command['type']>(['move', 'battle', 'action', 'advance', 'study', 'check']);

/** Whom the shown fight needs now, whether or not they are here. A hero once, a question before a turn. */
export function due(campaign: Campaign): { id: string; why: 'turn' | 'question' }[] {
  const { initiative, tokens, turn, waiting, engine } = currentScene(campaign);
  if (!initiative) return [];
  const heroes = new Map(tokens.filter(t => t.kind === 'hero').map(t => [t.id, t]));
  const asked: string[] = [];
  for (const { question } of waiting?.issued.type === 'askCheck' ? [] : waiting?.asked ?? []) {
    const visited = new Set<string>();
    for (let id: string | undefined = question.who; id && !visited.has(id); id = engine?.actors[id]?.controller) {
      visited.add(id);
      if (heroes.has(id)) { asked.push(id); break; }
    }
  }
  const found = new Map<string, 'turn' | 'question'>(asked.map(id => [id, 'question']));
  let owner = turn;
  const visited = new Set<string>();
  while (owner && !visited.has(owner) && engine?.actors[owner]?.controller) {
    visited.add(owner);
    owner = engine.actors[owner]!.controller!;
  }
  const actor = owner && heroes.get(owner);
  if (actor && !actor.defeated && !found.has(actor.id)) found.set(actor.id, 'turn');
  return [...found].map(([id, why]) => ({ id, why }));
}

/** For whom this command of the GM has acted or answered. A correction, a transfer and the queue are not a turn, and a
 * secret question was never one to the player. before: the scene without this command, which has closed the question. */
export function leadOf(cmd: Command | undefined, by: string, before: Scene): string | undefined {
  if (!cmd || by !== 'gm' || !('id' in cmd) || !cmd.id) return;
  const { turn, waiting } = before;
  if (cmd.type === 'action' && (corrections.has(cmd.change.kind) || (turn !== cmd.id && marks.has(cmd.change.kind)))) return;
  if (cmd.type === 'answerPrompt' && waiting?.issued.type === 'askCheck' && waiting.issued.secret) return;
  if (leads.has(cmd.type) || (cmd.type === 'move' && !cmd.relocate) || (cmd.type === 'health' && cmd.change.kind === 'deathSave')) return cmd.id;
}

/** Heroes with a phone that is not on the line. Without a phone, or away from the game today, a hero belongs to the GM. */
function absentees({ owners, aside }: Campaign, phones: Phones): string[] {
  return [...new Set(Object.values(owners))].filter(id => !phones.here(id) && !aside?.includes(id));
}

const same = (a: readonly string[] = [], b: readonly string[] = []) => a.length === b.length && a.every((id, i) => id === b[i]);

/** After any step and any change of the line. Replaces the two lists of the draft and touches nothing else.
 * lead: for whom the GM has just acted. true: one of the lists has changed. */
export function settlePause(before: Campaign, draft: Campaign, phones: Phones, lead?: string): boolean {
  const shown = currentScene(draft);
  let hold: string[] = [], without: string[] = [];
  if (shown.initiative) {
    const absent = absentees(draft, phones), owned = new Set(Object.values(draft.owners));
    // Whoever is not here when the fight begins is led by the GM from the first turn.
    const goes = before.activeId === draft.activeId && !!currentScene(before).initiative;
    without = goes ? (draft.without ?? []).filter(id => owned.has(id) && !phones.here(id)) : absent;
    if (lead && absent.includes(lead) && !without.includes(lead)) without = [...without, lead];
    hold = due(draft).map(row => row.id).filter(id => absent.includes(id) && !without.includes(id));
    // The GM leads a hero whom somebody else rules, with a phone or without it.
    if (hold.length) {
      const { ruled } = battleSeat(draft, shown, tableWorld(draft, shown), { role: 'gm' }, new Set());
      hold = hold.filter(id => !ruled(id));
    }
  }
  for (const [key, list] of Object.entries({ hold, without }) as ['hold' | 'without', string[]][]) {
    if (list.length) draft[key] = list;
    else delete draft[key];
  }
  return !same(before.hold, hold) || !same(before.without, without);
}

/** This action of a player waits together with the fight. */
export const stopped = ({ hold }: Campaign, cmd: Command): boolean => !!hold?.length && (waits.has(cmd.type) || (cmd.type === 'hero' && !!cmd.pay));

/** hold belongs to the shown scene: a preview of another one waits for nobody. The GM hears of it everywhere. */
export function pauseView(campaign: Campaign, scene: Scene, seat: Audience): Partial<View> {
  const { hold, without, aside, activeId } = campaign, gm = seat.role === 'gm';
  const own = gm ? aside : seat.role === 'play' && aside?.includes(seat.id) ? [seat.id] : undefined;
  const view: Partial<View> = { ...(gm && without && { without }), ...(own?.length && { aside: own }) };
  if (!hold || (!gm && scene.id !== activeId)) return view;
  const why = new Map(due(campaign).map(row => [row.id, row.why])), { tokens } = currentScene(campaign);
  return { ...view, hold: tokens.filter(t => hold.includes(t.id)).map(({ id, name }) => ({ id, name, ...(gm && { why: why.get(id) }) })) };
}

/** Heroes with a phone. A short break changes nothing here, so nobody gets a frame because of it. After a start
 * a phone that has not come yet is left out until the delay is over. */
export function linksView(campaign: Campaign, phones: Phones): View['links'] {
  const owned = new Set(Object.values(campaign.owners));
  const links = currentScene(campaign).tokens.flatMap(({ id, name }) => {
    const on = phones.seen(id);
    return !owned.has(id) || (!on && (phones.here(id) || campaign.aside?.includes(id))) ? [] : [{ id, name, on }];
  });
  return links.length ? links : undefined;
}

export const handlers: Handlers = {
  // Whom the fight waits for after that is counted by settlePause, like after any other command.
  without({ ids }, { campaign, seat, phones }) {
    const { initiative, tokens } = currentScene(campaign);
    if (seat.role !== 'gm' || !initiative) return 'access';
    const absent = new Set(absentees(campaign, phones));
    if (!ids.every(id => absent.has(id) && tokens.some(t => t.id === id))) return 'stale';
    campaign.without = [...new Set([...campaign.without ?? [], ...ids])];
  },
};
