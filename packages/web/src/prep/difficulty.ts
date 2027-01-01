import { difficultyOf, harderTogether, type Difficulty } from '@garizs/dnd-core/difficulty';
import type { DifficultyView } from '@garizs/dnd-ui/table/Scenes';
import { useSyncExternalStore } from 'react';
import { sideOf } from '@vtt/shared/table/footprint.ts';
import { maxHeroes, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { kindOf, unnumbered, type Piece, type SceneBoard } from '@vtt/shared/table/scenes.ts';
import { msg } from '../table/i18n.ts';
import type { Born } from './scene-edits.ts';
import { pieceKind } from './scene-list.ts';

/* How hard the fight of a scene is for this group. Core counts, here are only the words. How much experience it is stays unsaid. */

/** Anybody who may be counted: a figure of the open scene or of a tile. */
export type Fighter = { id: string; kind: string; name: string; side: Piece['side']; cr?: string; minor?: boolean };
export type Part = { /** null: on the map from the start. */ wave: string | null; name: string; fighters: readonly Fighter[] };

// ── For whom ──
export type OwnGroup = { /** Rather than the heroes of the campaign. */ own: boolean; heroes: number; level: number };
const usual: OwnGroup = { own: false, heroes: 4, level: 1 }, key = 'vtt.prep-group', topLevel = 20;
const whole = (value: unknown, max: number, otherwise: number) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= max ? value as number : otherwise;
function readGroup(): OwnGroup {
  // Storage can be disabled, and tests run without a page.
  try {
    const { own, heroes, level } = JSON.parse(localStorage.getItem(key) ?? '{}') ?? {};
    return { own: own === true, heroes: whole(heroes, maxHeroes, usual.heroes), level: whole(level, topLevel, usual.level) };
  } catch { return usual; }
}
let group: OwnGroup | undefined;
const listeners = new Set<() => void>();
const now = () => group ??= readGroup();
/** The group the GM has named, for all the scenes. This computer remembers it. */
export function setGroup(change: Partial<OwnGroup>) {
  group = { ...now(), ...change };
  try { localStorage.setItem(key, JSON.stringify(group)); } catch { /* Until the page is closed. */ }
  listeners.forEach(changed => changed());
}
const listen = (changed: () => void) => { listeners.add(changed); return () => { listeners.delete(changed); }; };

export type Side = { levels: readonly number[]; /** Counted for the group the GM has named. */ own: boolean; heroes: { name: string; level: number }[]; /** Without a sheet nobody knows the level. */ bare: string[] };
export function sideFor({ party = [] }: Pick<View, 'party'>, chosen: OwnGroup): Side {
  const heroes = party.flatMap(({ name, level }) => level ? [{ name, level }] : []), bare = party.flatMap(({ name, level }) => level ? [] : [name]), own = chosen.own || !heroes.length;
  return { levels: own ? Array<number>(chosen.heroes).fill(chosen.level) : heroes.map(({ level }) => level), own, heroes, bare };
}
export function useGroup(view: View) {
  const chosen = useSyncExternalStore(listen, now, now);
  return { chosen, side: sideFor(view, chosen) };
}

// ── Who is against them ──
const waveName = (number: number) => msg`Волна ${number}`;
export const fighterOf = (token: Born, dangers: View['dangers']): Fighter =>
  ({ id: token.id, kind: kindOf(token), name: unnumbered(token.name), side: sideOf(token), cr: dangers?.[token.id] ?? token.cr, minor: !!token.minor });
export const partsOf = (tokens: readonly Token[], waves: readonly { id: string; number: number; tokens: readonly Token[] }[], dangers: View['dangers']): Part[] =>
  [{ id: null, name: msg('Сразу'), tokens }, ...waves.map(({ number, ...wave }) => ({ ...wave, name: waveName(number) }))].map(({ id, name, tokens }) => ({ wave: id, name, fighters: tokens.filter(t => t.kind === 'mob').map(t => fighterOf(t, dangers)) }));
export function boardParts({ pieces, waves = [] }: Pick<SceneBoard, 'pieces' | 'waves'>): Part[] {
  const of = (wave?: string) => pieces.filter(piece => piece.wave === wave).map((piece): Fighter => ({ id: piece.id, kind: pieceKind(piece), name: unnumbered(piece.name), side: piece.side, cr: piece.cr, minor: !!piece.minor }));
  return [{ wave: null, name: msg('Сразу'), fighters: of() }, ...waves.map(({ id, number }) => ({ wave: id, name: waveName(number), fighters: of(id) }))];
}

const words = [
  { name: msg('Пустяк'), about: msg('Группа почти ничего не потратит.') },
  { name: msg('Лёгкий'), about: msg('Пара ран и пара заклинаний, но в победе сомнений нет.') },
  { name: msg('Средний'), about: msg('Кому-то станет тяжело, понадобится лечение.') },
  { name: msg('Тяжёлый'), about: msg('Слабый герой может упасть, есть риск, что кто-то погибнет.') },
  { name: msg('Смертельный'), about: msg('Кто-то может погибнуть. Без хорошей игры группа проиграет.') },
] as const;
const times = (n: number) => '×' + String(n).replace('.', ',');
/** Why it is so: how many are counted and what the crowd adds. */
function reason({ foes, crowd }: Difficulty) {
  if (crowd > 1 && foes === 1) return msg`Враг один, но героев мало: ${times(crowd)}.`;
  if (crowd > 1) return msg`Врагов: ${foes}. Вместе они опаснее, чем порознь: ${times(crowd)}.`;
  return crowd < 1 ? msg`Врагов: ${foes}. На такую большую группу это меньше обычного: ${times(crowd)}.` : msg`Врагов: ${foes}.`;
}
const viewOf = ({ level, value, edges }: Pick<Difficulty, 'level' | 'value' | 'edges'>, why: string): DifficultyView => {
  // The deadly edge leaves a place for what is beyond it.
  const end = edges[3] * 1.35, { name, about } = words[level];
  return { level, name, share: Math.min(1, value / end), marks: edges.map(edge => edge / end), about: about + ' ' + why };
};

export type Verdict = Part & {
  /** undefined: nobody to count. */ value?: DifficultyView;
  foes: number; /** What to say in place of the word. */ none: string;
};
export type Reckoning = {
  parts: Verdict[]; /** All of them in a row are too much, although each one apart is not. */ together: boolean;
  /** Enemies nobody knows the danger of. */ unknown: string[]; /** Allies and neutral ones, by their names. */ friends: string[];
};
/** The map and each wave by themselves: they do not stand against the group at the same time. DMG 2014, p. 83. */
export function reckon(parts: readonly Part[], { levels }: Pick<Side, 'levels'>): Reckoning {
  const known: Difficulty[] = [], all = parts.flatMap(({ fighters }) => fighters), unknown = new Set<string>();
  const verdicts = parts.map((part): Verdict => {
    const foes = part.fighters.filter(({ side }) => side === 'enemy'), counted = foes.filter(({ minor }) => !minor), dangers = counted.flatMap(({ cr }) => cr === undefined ? [] : [cr]);
    for (const { cr, name } of counted) if (cr === undefined) unknown.add(name);
    const found = difficultyOf(levels, dangers);
    if (found) known.push(found);
    // Everybody is too weak to be counted: it is a trifle, not an empty field.
    const trifle = !found && foes.length > 0 && !counted.length;
    return { ...part, foes: foes.length, none: !foes.length ? msg('Врагов нет') : msg('Опасность неизвестна'),
      ...((found || trifle) && { value: found ? viewOf(found, reason(found)) : { level: 0 as const, name: words[0].name, share: 0, marks: [], about: msg('Все враги отмечены «Не считать».') } }) };
  });
  return { parts: verdicts, together: harderTogether(levels, known), unknown: [...unknown], friends: [...new Set(all.flatMap(({ side, name }) => side === 'enemy' ? [] : [name]))] };
}
const mostWaves = 3;
/** For a tile: what stands on the map, and the hardest of the waves in their order. */
export function tileLevels({ parts }: Reckoning) {
  const [{ value }, ...waves] = parts as [Verdict, ...Verdict[]], met = waves.flatMap(({ name, value }) => value ? [{ name, value }] : []);
  const hardest = new Set(met.toSorted((a, b) => b.value.level - a.value.level || b.value.share - a.value.share).slice(0, mostWaves));
  return { difficulty: value, waveLevels: met.filter(one => hardest.has(one)) };
}

export type Kind = { kind: string; name: string; cr?: string; ids: string[]; minor: boolean };
/** Enemies one line for a kind, the most dangerous first. */
export function kindsOf(parts: readonly Part[], worth: (cr: string) => number): Kind[] {
  const kinds = new Map<string, Kind>();
  for (const { id, kind, name, side, cr, minor } of parts.flatMap(({ fighters }) => fighters)) {
    if (side !== 'enemy') continue;
    const known = kinds.get(kind);
    if (!known) kinds.set(kind, { kind, name, cr, ids: [id], minor: !!minor });
    else {
      known.ids.push(id);
      known.minor &&= !!minor;
      known.cr ??= cr;
    }
  }
  const weight = ({ cr }: Kind) => cr === undefined ? -1 : worth(cr);
  return [...kinds.values()].sort((a, b) => weight(b) - weight(a) || a.name.localeCompare(b.name, 'ru'));
}
