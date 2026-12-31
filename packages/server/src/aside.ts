import { expected, leave, offstage } from './entry.ts';
import { arrive, syncRoster, trimAside, type Campaign, type Scene } from './locations.ts';
import type { Handlers } from './modules.ts';
import { enroll } from './queue.ts';

/* «Не с нами»: the player is not here, and the hero stays in the campaign with everything the hero has, off
 * every map and out of every queue. campaign.aside is the only list of them. A command, a phone that has come
 * back and a return to a save change the list, settleAside puts the scenes in order after it. */

/** Crosses the hero off the list or puts the hero on it. false: there was nothing to change. */
export function markAside(campaign: Campaign, { id, name }: { id: string; name: string }, on: boolean, notes: string[]): boolean {
  const { aside = [] } = campaign;
  if (aside.includes(id) === on) return false;
  campaign.aside = on ? [...aside, id] : aside.filter(other => other !== id);
  // From now on it is the decision of the GM, whatever a return has done before.
  const late = campaign.latecomers?.filter(other => other !== id);
  if (late?.length) campaign.latecomers = late;
  else delete campaign.latecomers;
  notes.push(on ? name + ': не с нами' : name + ' снова с нами');
  return true;
}

/** Nobody of the list stands on a map, waits in a queue or in a gathering. An own turn ends like any other. */
export function sendAside(campaign: Campaign, notes: string[] = []): void {
  if (!campaign.aside) return;
  // A hero removed by this very step may still be in the other scenes. syncParty takes that one off the list.
  trimAside(campaign, new Set(campaign.scenes.flatMap(s => s.tokens.filter(t => t.kind === 'hero').map(t => t.id))));
  const aside = new Set(campaign.aside);
  for (const scene of campaign.scenes) {
    const leaving = scene.tokens.filter(t => aside.has(t.id) && !t.away);
    leaving.forEach(leave);
    const { initiativeCall: call } = scene;
    if (call) {
      const surprised = call.surprised?.filter(id => !aside.has(id));
      if (surprised?.length) call.surprised = surprised;
      else delete call.surprised;
      // A hero who has not taken a place yet may be on the list of the gathering all the same.
      const thrown = Object.keys(call.entries).filter(id => aside.has(id));
      for (const id of thrown) delete call.entries[id];
      if (leaving.length || thrown.length) call.revision++;
    }
    if (!leaving.length) continue;
    // Nobody is there to throw for the check the GM has asked for. What holds the fight stays with the GM.
    syncRoster(campaign, scene, false, notes);
  }
}

/** Late for a fight: the table rolls, and the hero enters by the result (PHB 2014 p. 189).
 * Without any rolls the hero comes last. Before a started fight everybody rolls alone. */
export function joinFight(campaign: Campaign, scene: Scene, ids: string[]) {
  if (Object.keys(scene.initiative?.scores ?? {}).length) enroll(campaign, scene, ids);
}

/** The places in every scene follow campaign.aside. Works on a draft without a command and without a commit,
 * and changes nothing when nobody has to go or to come. false: somebody has no room on a map. */
export function settleAside(campaign: Campaign, notes: string[] = []): boolean {
  sendAside(campaign, notes);
  for (const scene of campaign.scenes) {
    if (offstage(scene)) continue;
    const coming = scene.tokens.filter(t => expected(campaign, t)).map(t => t.id);
    if (!coming.length) continue;
    if (!arrive(campaign, scene)) return false;
    joinFight(campaign, scene, coming);
  }
  return true;
}

export const handlers: Handlers = {
  // The phone of the hero may be on the line: the GM decides who plays. The scenes are put in order by the commit.
  aside({ id, on }, { campaign, scene, token, notes }) {
    if (token?.kind !== 'hero') return 'access';
    if (on && scene.waiting) {
      const { command, asked } = scene.waiting;
      if (command.type === 'move' && command.actor === id) return 'pending';
      if (command.actor === id || asked.some(q => q.question.who === id)) return 'answer';
    }
    if (!markAside(campaign, token, on, notes)) return 'stale';
  },
};
