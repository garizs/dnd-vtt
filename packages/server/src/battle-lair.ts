import { lairPlace, lairRound, lairTired, spendLair } from '@garizs/dnd-core/creatureTurn';
import type { LairAct } from '@vtt/shared/table/legends.ts';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import { banned } from '@garizs/dnd-core/engine/sources';
import { Run } from '@garizs/dnd-core/engine/runtime';
import { tableWorld } from './battle-world.ts';
import type { Campaign, Scene } from './locations.ts';
import type { Handlers } from './modules.ts';

/** Логово на счёт 20 (MTF RU, с. 144). Действия мастер задаёт сам. */


export type Gap = { lair?: string[]; done?: string[]; lairRound?: number };

const present = (_campaign: Campaign, t: Token) => t.kind === 'mob' && !t.away && !t.defeated;
export const lairOf = (token: Token): LairAct[] =>
  token.lair ?? token.record?.lair?.map(({ id, name, manual }) => ({ id, text: manual?.reason ?? name })) ?? [];

export function openGap(campaign: Campaign, scene: Scene, was: Pick<Scene, 'turn' | 'initiative'>): void {
  const { initiative, turn } = scene, last = scene.gap?.lairRound;
  delete scene.gap;
  if (!initiative || !turn) return;
  const { order, scores, round } = initiative, mobs = scene.tokens.filter(t => present(campaign, t));
  const lairs = mobs.filter(t => lairOf(t).length).map(t => t.id);
  const before = was.initiative && was.turn ? was.initiative.order.indexOf(was.turn) : null;
  const passed = !lairs.length ? undefined : lairRound(lairPlace(order, scores), before, order.indexOf(turn), round, round !== (was.initiative?.round ?? round));
  const lair = passed === undefined || passed === last ? [] : lairs;
  const at = passed ?? last;
  if (lair.length || at !== undefined) scene.gap = { ...(lair.length && { lair }), ...(at !== undefined && { lairRound: at }) };
}

function dull(campaign: Campaign, scene: Scene, token: Token, id?: string): string | undefined {
  if (scene.gap?.done?.includes(token.id)) return 'Уже действовало';
  if (banned(new Run(tableWorld(campaign, scene)), token.id, 'action')) return 'Недееспособен';
  if (id !== undefined && lairTired(token.spent, scene.gap!.lairRound!, id)) return 'Было в прошлом раунде';
}

export const handlers: Handlers = {
  lair({ acts }, { token }) {
    if (token?.kind !== 'mob') return 'access';
    // The same words keep their number, so the rule about two rounds in a row survives an edit.
    const was = new Map(lairOf(token).map(({ id, text }) => [text, id])), taken = new Set(was.values());
    // A new line does not take the number of a deleted one that has just been used.
    if (token.spent?.lair) taken.add(token.spent.lair.id);
    let n = 0;
    const fresh = () => { do n++; while (taken.has('lair:' + n)); return 'lair:' + n; };
    token.lair = [...new Set(acts)].map(text => ({ id: was.get(text) ?? fresh(), text }));
  },
  lairAct({ act, revision }, { campaign, scene, token, notes }) {
    const { gap } = scene;
    if (token?.kind !== 'mob') return 'access';
    if (scene.revision !== revision || !gap?.lair?.includes(token.id) || !present(campaign, token)) return 'stale';
    const row = lairOf(token).find(({ id }) => id === act);
    if (act !== null && !row) return 'invalid';
    if (gap.done?.includes(token.id) || row && dull(campaign, scene, token, row.id)) return 'access';
    if (row) token.spent = spendLair(token.spent, gap.lairRound!, row.id);
    scene.gap = { ...gap, done: [...gap.done ?? [], token.id] };
    notes.push(row ? 'Логово: ' + row.text : 'Логово молчит');
  },
};

/** For the GM alone. */
export function view(campaign: Campaign, scene: Scene): Pick<View, 'gap' | 'lairRow'> {
  const { gap, initiative, turn } = scene, tokenOf = (id: string) => scene.tokens.find(t => t.id === id && present(campaign, t));
  if (!initiative) return {};
  const owners = scene.tokens.filter(t => present(campaign, t) && lairOf(t).length).map(t => t.id);
  const now = gap?.lair?.some(id => tokenOf(id) && !gap.done?.includes(id));
  const lairRow = owners.length ? { place: lairPlace(initiative.order, initiative.scores), ids: owners, ...(now && { now: true as const }) } : undefined;
  const lairs = gap?.lair?.flatMap(id => tokenOf(id) ?? []).map(token => {
    const why = dull(campaign, scene, token), done = gap.done?.includes(token.id);
    return { id: token.id, ...(done && { done: true as const }), ...(why && { reason: why }), acts: lairOf(token).map(row => {
      const reason = dull(campaign, scene, token, row.id);
      return { ...row, ...(reason && { reason }) };
    }) };
  });
  return { ...(lairRow && { lairRow }), ...(lairs?.length && { gap: { key: [initiative.round, turn].join(':'), lairs } }) };
}
