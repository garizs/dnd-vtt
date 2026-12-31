import { kindOf, type Piece, type SceneBoard } from '@vtt/shared/table/scenes.ts';
import { defaultGrid, maxSceneName, type Command, type LocationInfo, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { MiniView, SceneView } from '@garizs/dnd-ui/table/Scenes';
import type { FaceView } from '@garizs/dnd-ui/table/model';
import { msg } from '../table/i18n.ts';

/* Which scenes the page shows and what can be done with each. */

type Location = NonNullable<View['locations']>[number];
type Seen = Pick<View, 'locations' | 'activeId' | 'presentation' | 'prompts'>;
export type Scene = Location & {
  /** Where «Продолжить» leads: the copy the fight goes on in, or this very scene when the fight was begun right in it. */
  run?: string;
  state: SceneView['status']; /** It or its fight is on the screens. */ shown: boolean;
};
/** The fights are not scenes of their own: each of them belongs to the scene it was begun from. */
export function scenesOf({ locations = [], activeId }: Seen): Scene[] {
  return locations.filter(one => !one.template || !locations.some(({ id }) => id === one.template)).map(one => {
    const live = locations.find(({ template, status }) => template === one.id && status === 'live'), run = live?.id ?? (one.fight ? one.id : undefined);
    return { ...one, run, state: run ? 'live' : one.status === 'done' ? 'done' : 'draft', shown: activeId === one.id || locations.some(({ id, template }) => id === activeId && template === one.id) };
  });
}
/** The scene of the editor. The copy a fight goes on in is not in the list, but the card of its figure leads right into it. */
export function sceneOf(view: Seen, id: string): Scene | undefined {
  const copy = view.locations?.find(one => one.id === id && one.template), run = copy && (copy.status === 'live' || copy.fight) ? id : undefined;
  return scenesOf(view).find(one => one.id === id) ?? (copy && { ...copy, run, state: run ? 'live' : 'done', shown: view.activeId === id });
}

export const covered = ({ presentation }: Pick<View, 'presentation'>) => presentation ? msg('Сначала верните карту') : undefined;
/** mobs: undefined while nobody knows. */
export const startWhy = (view: Seen, { run }: Pick<Scene, 'run'>, mobs: number | undefined): string | undefined =>
  covered(view) ?? (!run && mobs === 0 ? msg('В сцене нет ни одного моба') : undefined);
export const keptWhy = ({ shown, run, id }: Scene): string | undefined => !shown ? undefined
  : run && run !== id ? msg('Бой этой сцены сейчас на экранах') : msg('Сцена сейчас на экранах');
/** A fight the players would be taken away from, one that is only gathering too. */
export const elsewhere = ({ locations = [], activeId }: Seen, { id, run }: Pick<Scene, 'id' | 'run'>): string | undefined =>
  locations.find(one => one.id === activeId && (one.fight || one.status === 'live') && one.id !== run && one.id !== id)?.name;

/** Two scenes of one name cannot be told apart: the table takes none. */
export function freeSceneName(locations: readonly Pick<LocationInfo, 'name'>[], base: string = msg('Новая сцена')): string {
  const known = new Set(locations.map(({ name }) => name.toLocaleLowerCase('ru')));
  for (let n = 1; ; n++) {
    const tail = n > 1 ? ' ' + n : '', name = base.slice(0, maxSceneName - tail.length) + tail;
    if (!known.has(name.toLocaleLowerCase('ru'))) return name;
  }
}
/** The neighbours change places. */
export function moveCommand(scenes: readonly Scene[], id: string, by: -1 | 1): Command | undefined {
  const at = scenes.findIndex(one => one.id === id), from = Math.min(at, at + by), [before, after] = [scenes[from], scenes[from + 1]];
  return at >= 0 && before && after ? { type: 'reorderScene', before: before.id, after: after.id } : undefined;
}

type Pictures = ReadonlyMap<string, string>;
const kindName = ({ name }: Pick<Token, 'name'>) => name.replace(/\s+\d+$/, '');
export const pieceKind = ({ name, origin, srd }: Pick<Piece, 'name' | 'origin' | 'srd'>) =>
  kindOf({ name, origin, ...(srd && { stats: { creature: { srd } } as Token['stats'] }) });
/** One face for each kind, the waves too. */
export function foesOf(pieces: readonly Piece[], pictures: Pictures): (FaceView & { count: number })[] {
  const kinds = new Map<string, FaceView & { count: number }>();
  for (const piece of pieces) {
    const kind = pieceKind(piece), known = kinds.get(kind), image = piece.portrait && pictures.get(piece.portrait);
    if (known) known.count++;
    else kinds.set(kind, { id: kind, name: kindName(piece), color: piece.color, side: piece.side, count: 1, ...(piece.art && { art: piece.art }), ...(image && { image }) });
  }
  return [...kinds.values()];
}
export function miniOf(board: SceneBoard | undefined, pictures: Pictures): MiniView {
  const { cols, rows, image, pieces = [] } = board ?? defaultGrid as typeof defaultGrid & Partial<SceneBoard>, src = image && pictures.get(image.key);
  return { cols, rows, ...(image && src && { image: { src, x: image.x, y: image.y, w: image.w, h: image.h } }),
    dots: pieces.filter(({ wave }) => !wave).map(({ id, color, x, y, span }) => ({ id, color, x, y, span })) };
}
export const picturesOf = (boards: readonly SceneBoard[]): string[] =>
  boards.flatMap(({ image, pieces }) => [...image ? [image.key] : [], ...pieces.flatMap(({ portrait }) => portrait ? [portrait] : [])]);
export const wavesOf = ({ pieces, waves }: SceneBoard) => waves?.length ?? new Set(pieces.flatMap(({ wave }) => wave ? [wave] : [])).size;
