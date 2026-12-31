import { fits, span } from '@vtt/shared/table/footprint.ts';
import { planMove, spansWall } from '@vtt/shared/table/movement.ts';
import { defaultGrid, sameCell, type Cell, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { visibleRelief, type Relief } from '@vtt/shared/table/relief.ts';
import type { Trial } from './ReliefAim.tsx';
import { obstacle } from './relief-draft.ts';
import { routeNote } from './ReliefInk.tsx';
import { routePortion } from './route-portion.ts';

/** What this hero sees of the map: the picture of the players and only those he sees himself. undefined: he is not on it. */
export function seenBy(view: View, hero: string | undefined): { actor: Token; view: View } | undefined {
  const { preview, heroSight, heroMasks } = view, actor = view.tokens.find(t => t.id === hero);
  if (!hero || !actor || !preview?.tokens.some(t => t.id === hero && t.kind === 'hero')) return;
  const seen = heroSight?.[hero], masks = heroMasks?.[hero];
  return { actor, view: seen ? { ...preview, tokens: preview.tokens.filter(t => seen.includes(t.id)), turn: preview.turn && seen.includes(preview.turn) ? preview.turn : null,
    sightMask: masks?.sightMask, brightMask: masks?.brightMask } : preview };
}
/** The relief as this viewer has it. */
export const reliefFor = (relief: Relief, board: Parameters<typeof visibleRelief>[1], fog: string | undefined): Relief => visibleRelief(relief, board, fog) ?? { heights: {}, edges: {} };

/** The way of a trial figure, or of a hero, over a relief that may not be applied yet. Nothing on the table changes. */
export function probe(view: View, draft: { side: number; from?: Cell; to?: Cell }, actor: Token | undefined, value: Relief) {
  const grid = view.grid ?? defaultGrid;
  const { side, from, to } = draft;
  const start = actor && { x: actor.x, y: actor.y } || from;
  const trial: Trial = { from: start, to, side: actor ? span(actor) : side };
  if (!start || !to) return { trial };
  // PHB 2014 pp. 191–192, SRD 5.1 p. 92. The anchor is the upper left
  // corner. The probe's nominal speed is irrelevant outside the turn order.
  const sample: Token = actor ?? {
    ...start, id: 'trial', kind: 'hero', name: '', portrait: null, color: '#68dcca',
    movement: { speed: 1, spent: 0 },
    figure: { size: side >= 4 ? 'gargantuan' : side === 3 ? 'huge' : side === 2 ? 'large' : 'medium',
      space: side >= 4 ? side : undefined, side: 'party', facing: 0 },
  };
  const ground = { ...view.ground, relief: value };
  const tokens = actor ? view.tokens : view.tokens.filter(t => !sameCell(t, start));
  const fog = actor ? view.fog : undefined;
  const plan = fits(sample, grid) && !spansWall(sample, start, grid, ground)
    ? planMove(tokens, sample, actor ? view.turn : null, to, false, grid, fog,
      { ground, alternating: view.alternating, strictness: view.strictness }) : undefined;
  const path = plan?.path;
  trial.cells = path?.cells;
  // Replay the same legal stopping points as the phone, including edited
  // (not yet applied) transitions and the selected hero's personal roster.
  if (actor && plan) trial.player = { actor, plan, view: { ...view, ground, self: actor.id } };
  const portion = trial.player && routePortion(trial.player.plan, trial.player.view, trial.player.actor);
  trial.hit = obstacle(value, start, to, trial.side, grid, fog)?.key;
  return { trial, plan, path, portion, note: routeNote(value, start, to, trial.side, grid, fog, trial.cells) };
}
