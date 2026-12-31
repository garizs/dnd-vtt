import { figureOf, type Figure } from '@vtt/shared/table/footprint.ts';
import { groupCollision, mobGroups } from '@vtt/shared/table/groups.ts';
import { coord, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { Dossier, Reveal } from '@vtt/shared/table/reveal.ts';
import { msg } from '../table/i18n.ts';
import type { Step } from './queue.ts';
import { besideOf, mobIn, standWhy } from './scene-edits.ts';

/* What the GM sets on one figure of a scene, on the map or in a wave. Every edit is a step of the line in queue.ts. */

/** name tells the edits of one figure apart: only the same one of them takes the place of the last. */
const edit = (scene: string, id: string, name: string, patch: (token: Token) => Token, command: (token: Token, view: View) => Command | string | undefined): Step => ({
  scene, key: name + ':' + id, apply: tokens => tokens.map(t => t.id === id ? patch(t) : t),
  ask(view) { const token = mobIn(view, id); return token && command(token, view); },
});

/** space is only there for the largest ones. */
export function reshaped(token: Token, change: Partial<Figure>): Figure {
  const { emblem, space, ...next } = { ...figureOf(token), ...change };
  return { ...next, ...(emblem && { emblem }), ...(next.size === 'gargantuan' && { space: space ?? 4 }) };
}
export const figureStep = (scene: string, id: string, change: Partial<Figure>): Step => edit(scene, id, 'figure-' + Object.keys(change).join(), t => ({ ...t, figure: reshaped(t, change) }), (token, view) => {
  const figure = reshaped(token, change);
  return standWhy(view, besideOf(view, id), { ...token, figure }, token) ?? { type: 'figure', id, revision: token.figureRevision ?? 0, figure };
});

export type Facts = Partial<Pick<Token, 'name' | 'color'> & { portrait: string | null; speed: number; reach: number; ac: number | null; note: string }>;
/** Whatever is not named stays as it is. */
export const factsStep = (scene: string, id: string, facts: Facts): Step => edit(scene, id, 'facts-' + Object.keys(facts).join(), ({ stats, movement, ...t }) => ({
  ...t, name: facts.name ?? t.name, color: facts.color ?? t.color, ...(facts.portrait !== undefined && { portrait: facts.portrait }), ...(facts.reach !== undefined && { reach: facts.reach }),
  movement: movement && { ...movement, speed: facts.speed ?? movement.speed }, ...(stats && { stats: { ...stats, ...(facts.ac !== undefined && { ac: facts.ac }), ...(facts.note !== undefined && { note: facts.note }) } }),
}), ({ name, color, movement, stats, figureRevision = 0 }) => ({
  type: 'edit', id, name: facts.name ?? name, color: facts.color ?? color, speed: facts.speed ?? movement?.speed ?? 0, ...(facts.portrait !== undefined && { portrait: facts.portrait }), ...(facts.reach !== undefined && { reach: facts.reach }),
  ...((facts.ac !== undefined || facts.note !== undefined) && { figureRevision, stats: { ac: facts.ac !== undefined ? facts.ac : stats?.ac ?? null, note: facts.note ?? stats?.note ?? '', ...(stats?.creature && { creature: stats.creature }) } }),
}));

/** max null: the hits are not counted. */
export const healthStep = (scene: string, id: string, max: number | null, current = max ?? 0): Step => {
  const next = (t: Token) => max === null ? undefined : { ...t.health, max, current: Math.min(current, max), temp: t.health?.temp ?? 0 };
  return edit(scene, id, 'health', t => ({ ...t, health: next(t) }), token => {
    const { healthRevision: revision = 0 } = token, health = next(token);
    return health ? { type: 'health', id, revision, change: { kind: 'set', max: health.max, current: health.current, temp: health.temp } } : token.health && { type: 'health', id, revision, change: { kind: 'clear' } };
  });
};

/** What the players see of this very figure, and the GM's own words for them. undefined takes a setting away: nobody has decided about it. */
export const showStep = (scene: string, id: string, reveal: Reveal, dossier?: Dossier): Step => {
  const next = (now?: Reveal): Reveal => Object.fromEntries(Object.entries({ ...now, ...reveal }).filter(([, value]) => value !== undefined));
  return edit(scene, id, 'show-' + Object.keys({ ...reveal, ...dossier }).join(),
    t => ({ ...t, reveal: next(t.reveal), ...(dossier && { dossier: { ...t.dossier, ...dossier } }) }),
    ({ revealRevision: revision = 0, ...t }) => ({ type: 'reveal', id, revision, reveal: next(t.reveal), ...(dossier && { dossier: { ...t.dossier, ...dossier } }) }));
};

/** «Не опознан». Switched off it opens the name and leaves the portrait undecided: the kind of a mob under somebody else's name
 * stays with the GM until the eye at its portrait is opened, see guise.ts of the server. */
export const unknownStep = (scene: string, id: string, on: boolean): Step => showStep(scene, id, { name: !on, portrait: on ? false : undefined });

/** The eyes of the card. A kind the group has learnt about is shown on every such mob, one that comes later too. */
export function eyeSteps(scene: string, view: View, id: string, make: (view: View, token: Token) => Command[]): Step[] {
  const token = mobIn(view, id);
  return token ? make(view, token).map(now => ({
    scene,
    // The commands of one press follow each other: the first of what is still left.
    ask(view) { const token = mobIn(view, id); return token && make(view, token)[0]; },
    apply: tokens => now.type !== 'reveal' ? tokens : tokens.map(t => t.id === id ? { ...t, reveal: now.reveal, dossier: now.dossier ?? t.dossier } : t),
    paint: view => now.type === 'known' ? { ...view, known: { ...view.known, [now.kind]: now.parts } } : view,
  })) : [];
}

// ── Groups: only those on the map, a wave has its own name ──
const groupOf = ({ tokens }: Pick<View, 'tokens'>, name: string) => (mobGroups(tokens).get(name) ?? []).map(t => t.id);
/** name null: out of the group it is in. A mob goes from one group to another in two steps, the table takes nobody away from a group. */
export function groupSteps(scene: string, token: Token, name: string | null): Step[] {
  const { id } = token, leave: Step = {
    scene, key: 'leave:' + id, apply: tokens => tokens.map(t => t.id === id ? { ...t, group: undefined } : t),
    ask(view) {
      const now = mobIn(view, id)?.group;
      if (!now || now === name) return;
      const expected = groupOf(view, now), members = expected.filter(one => one !== id);
      return { type: 'group', previous: now, expected, name: members.length ? now : null, members };
    },
  };
  return name === null ? [leave] : [...(token.group ? [leave] : []), {
    scene, key: 'join:' + id, apply: tokens => tokens.map(t => t.id === id ? { ...t, group: name } : t),
    ask(view) {
      const expected = groupOf(view, name);
      return expected.includes(id) || !view.tokens.some(t => t.id === id) ? undefined : { type: 'group', previous: expected.length ? name : null, expected, name, members: [...expected, id] };
    },
  }];
}
export const hideGroupStep = (scene: string, name: string, hidden: boolean): Step => ({
  scene, key: 'group-hide:' + name, apply: tokens => tokens.map(t => t.group === name ? { ...t, hidden } : t),
  ask(view) {
    const members = groupOf(view, name), taken = groupCollision(view.tokens, new Set(members), hidden);
    return taken ? msg`Клетка ${coord(taken)} занята. Сначала переместите одну из фигур.` : members.length ? { type: 'group', previous: name, expected: members, name, members, hidden } : undefined;
  },
});
export const dissolveStep = (scene: string, name: string): Step => ({
  scene, key: 'dissolve:' + name, apply: tokens => tokens.map(t => t.group === name ? { ...t, group: undefined } : t),
  ask(view) { const expected = groupOf(view, name); return expected.length ? { type: 'group', previous: name, expected, name: null, members: [] } : undefined; },
});
