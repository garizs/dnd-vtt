import { canPlace, fits, footprint, span } from '@vtt/shared/table/footprint.ts';
import { visibleToken } from '@vtt/shared/table/fog.ts';
import { spansWall } from '@vtt/shared/table/movement.ts';
import { defaultGrid, sameCell, type Cell, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { spansRelief } from '@vtt/shared/table/relief.ts';
import { kindOf, maxWaves, mobNames } from '@vtt/shared/table/scenes.ts';
import { addCommand, mobToken, type Taken } from '../gm/figures.ts';
import { relocateCommand } from '../gm/plan.ts';
import { onField } from '../table/battle-model.ts';
import { msg } from '../table/i18n.ts';
import type { Step } from './queue.ts';

/* What the editor does with the figures of a scene. Every edit is a step of the line in queue.ts. */

/** Whoever has not got a number of the table yet. */
const born = 'new:';
export const isBorn = (id: string) => id.startsWith(born);
let made = 0;

export type Brush = Taken & { art?: string; /** «1/4» */ cr?: string; /** How many at once, the others stand around the first. */ count?: number; /** The players see «???» and no portrait. */ unknown?: boolean };
const stranger = { name: false, portrait: false } as const;
export const brushToken = (brush: Brush): Token => ({ ...mobToken(brush), portrait: brush.mob.image ?? null, ...(brush.art && { art: brush.art }), ...(brush.unknown && { reveal: stranger }) });

/** Why a figure cannot stand there: the same reasons the table has. PHB RU, с. 191. */
export function standWhy(view: Pick<View, 'grid' | 'ground' | 'terrain' | 'strictness'>, tokens: readonly Token[], figure: Token, at: Cell): string | undefined {
  const grid = view.grid ?? defaultGrid, relief = view.ground?.relief ?? view.terrain?.relief;
  if (!fits(figure, grid, at)) return msg('Фигура не помещается на карте');
  if (!canPlace(tokens, figure, at)) return msg('Место занято');
  if (span(figure) > 1 && (relief && spansRelief(relief, at, span(figure)) || view.strictness !== 'off' && spansWall(figure, at, grid, view.ground))) return msg('Фигура не помещается: мешает стена или обрыв');
}

type Board = Pick<View, 'tokens' | 'waves'>;
const mobsOf = (tokens: readonly Token[]) => tokens.filter(t => t.kind === 'mob');
const waveWith = ({ waves }: Board, id: string) => waves?.find(({ tokens }) => tokens.some(t => t.id === id));
/** On the map or in a wave. */
export const mobIn = (view: Board, id: string) => [...view.tokens, ...(view.waves ?? []).flatMap(({ tokens }) => tokens)].find(t => t.id === id && t.kind === 'mob');
/** Whom a figure must not stand on: a wave has its places among the mobs of the map, the heroes will have moved by then. */
const beside = (view: View, wave: string | null | undefined): Token[] => wave ? [...mobsOf(view.tokens), ...view.waves?.find(({ id }) => id === wave)?.tokens ?? []] : onField(view);
export const besideOf = (view: View, id: string) => beside(view, waveWith(view, id)?.id);

/** The danger of a figure the table has not got yet: afterwards the table tells it itself. */
export type Born = Token & { cr?: string };
/** wave: null puts it on the map at once. */
export function addStep(scene: string, brush: Brush, at: Cell, wave: string | null = null, done?: Step['done']): Step {
  const figure = brushToken(brush), standing: Born = { ...figure, ...at, id: born + ++made, cr: brush.cr, ...(brush.origin && { origin: brush.origin }) }, kind = kindOf(standing);
  const { mob: { name, color, image, speed, reach, hp, ac, note, creature }, hidden, origin, count = 1 } = brush, more = { ...(count > 1 && { count }), ...(brush.unknown && { reveal: stranger }) };
  return {
    scene, ...(done && { done }), apply(tokens, list) {
      if (list !== wave) return tokens;
      // One more of those who are not counted, see minorMobs of the table.
      const alike = tokens.filter(t => t.kind === 'mob' && kindOf(t) === kind);
      return [...tokens, alike.length && alike.every(t => t.minor) ? { ...standing, minor: true } : standing];
    },
    ask(view) {
      if (wave !== null && !view.waves?.some(({ id }) => id === wave)) return msg('Этой волны больше нет');
      // The scene has its fight already: the newcomer throws for its place there. A wave throws when it comes. Otherwise the plain name goes, and the table numbers it, see mobNames.
      const joins = wave === null && (view.initiative || view.initiativeCall) ? addCommand(view, brush, at) : undefined;
      return joins ? typeof joins === 'string' ? joins : { ...joins, ...more } : standWhy(view, beside(view, wave), figure, at)
        ?? { type: 'add', name, color, portrait: image, speed, reach, hp, ac, note, creature, at, hidden, ...more, ...(origin && { origin }), ...(wave !== null && { wave }) };
    },
  };
}
export const moveStep = (scene: string, id: string, at: Cell): Step => ({
  scene, key: 'move:' + id, apply: tokens => tokens.map(t => t.id === id ? { ...t, ...at } : t),
  ask(view) {
    const token = mobIn(view, id);
    return !token || sameCell(token, at) ? undefined : standWhy(view, besideOf(view, id), token, at) ?? relocateCommand(view, token, at);
  },
});
export const hideStep = (scene: string, id: string, hidden: boolean): Step => ({
  scene, key: 'hide:' + id, apply: tokens => tokens.map(t => t.id === id ? { ...t, hidden } : t),
  ask(view) {
    const token = mobIn(view, id);
    return token && !!token.hidden !== hidden ? { type: 'hide', id, hidden } : undefined;
  },
});
export const removeStep = (scene: string, id: string): Step => ({
  scene, key: 'remove:' + id, apply: tokens => tokens.filter(t => t.id !== id), ask: view => mobIn(view, id) && { type: 'remove', id },
});
export const cloneStep = (scene: string, id: string, done: (id?: string) => void): Step => ({
  scene, ask: view => mobIn(view, id) && { type: 'cloneMob', mob: id }, done,
});
/** Those the GM does not count in the difficulty of the fight. */
export function minorStep(scene: string, ids: readonly string[], on: boolean): Step {
  const named = new Set(ids);
  return {
    scene, key: 'minor:' + ids.join(), apply: tokens => tokens.map(t => named.has(t.id) ? { ...t, minor: on || undefined } : t),
    ask(view) {
      const left = ids.filter(id => { const token = mobIn(view, id); return token && !!token.minor !== on; });
      return left.length ? { type: 'minorMobs', ids: left, on } : undefined;
    },
  };
}

/** A new wave waits for the button until the GM names a round. */
export const addWaveStep = (scene: string, done: (id?: string) => void): Step => ({
  scene, key: 'wave:new', ask: ({ waves = [] }) => waves.length < maxWaves ? { type: 'wave', wave: null, round: null } : msg`Волн не больше ${maxWaves}`, done,
});
const waveNow = (view: Board, id: string) => view.waves?.find(wave => wave.id === id);
export const roundStep = (scene: string, wave: string, round: number | null): Step => ({
  scene, key: 'wave:' + wave, paint: view => ({ ...view, waves: view.waves?.map(one => one.id === wave ? { ...one, round } : one) }),
  ask(view) {
    const now = waveNow(view, wave);
    return now && now.round !== round ? { type: 'wave', wave, round } : undefined;
  },
});
export const removeWaveStep = (scene: string, wave: string): Step => ({
  scene, key: 'wave-gone:' + wave, paint: view => ({ ...view, waves: view.waves?.filter(({ id }) => id !== wave) }), ask: view => waveNow(view, wave) && { type: 'wave', wave, round: null, remove: true },
});
/** Another time for this mob: with a wave, or on the map from the start. */
export const assignStep = (scene: string, token: Token, wave: string | null): Step => ({
  scene, key: 'when:' + token.id, apply: (tokens, list) => { const rest = tokens.filter(({ id }) => id !== token.id); return list === wave ? [...rest, token] : rest.length < tokens.length ? rest : tokens; },
  ask(view) {
    const now = mobIn(view, token.id), from = waveWith(view, token.id)?.id ?? null;
    if (!now || from === wave) return;
    if (wave !== null) return waveNow(view, wave) ? { type: 'assignWave', ids: [token.id], wave } : msg('Этой волны больше нет');
    const why = standWhy(view, onField(view), now, now);
    return why ? msg`Сразу на карту не встаёт. ${why}` : { type: 'assignWave', ids: [token.id], wave };
  },
});
/** The last edit of this scene, whatever goes on in a fight elsewhere. */
export const undoStep = (scene: string): Step => ({ scene, ask: ({ sceneUndo }) => sceneUndo && { type: 'undo', id: sceneUndo.id } });
export const redoStep = (scene: string): Step => ({ scene, ask: ({ sceneRedo }) => sceneRedo && { type: 'undo', id: sceneRedo.id } });
export const renameStep = (scene: string, name: string): Step => ({
  key: 'name:' + scene, ask({ locations }) {
    const now = locations?.find(({ id }) => id === scene);
    return now && now.name !== name ? { type: 'updateScene', id: scene, name, music: now.music } : undefined;
  },
});

/** The names as the players will see them: «Волк 1», «Волк 2». One under the fog is as good as hidden. In a fight they are given already. */
export function namesOf(view: Pick<View, 'initiative' | 'waves' | 'fog' | 'grid'>, tokens: readonly Token[]): ReadonlyMap<string, string> {
  if (view.initiative) return new Map();
  const mobs = tokens.filter(t => t.kind === 'mob'), open = new Set(mobs.filter(t => visibleToken(view.fog, view.grid ?? defaultGrid, t)));
  return mobNames([...open], [...mobs.filter(t => !open.has(t)), ...(view.waves ?? []).flatMap(w => w.tokens)]);
}
export const renamed = (tokens: readonly Token[], names: ReadonlyMap<string, string>) => tokens.map(t => names.has(t.id) ? { ...t, name: names.get(t.id)! } : t);

/** «Волк × 3» above the list: one for each kind, a press shows the first of them. */
export function placedOf(tokens: readonly Token[]): { kind: string; first: Token; count: number }[] {
  const kinds = new Map<string, { kind: string; first: Token; count: number }>();
  for (const token of tokens) {
    if (token.kind !== 'mob') continue;
    const kind = kindOf(token), known = kinds.get(kind);
    if (known) known.count++;
    else kinds.set(kind, { kind, first: token, count: 1 });
  }
  return [...kinds.values()];
}
export const coveredBy = (figure: Token, at: Cell) => footprint(figure, at);
