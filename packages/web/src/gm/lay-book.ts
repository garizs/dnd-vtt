import type { Ability } from '@garizs/dnd-core/mechanic';
import { ref } from '@garizs/dnd-core/engine/book';
import { impositions } from '@garizs/dnd-core/engine/impose';
import { english } from '@garizs/dnd-core/mob-spell-cards';
import { entries } from '@garizs/dnd-core/skills/index';
import { refArt } from '../table/battle.ts';
import type { LaySpell } from './lay.ts';

/** Heroes of this version cast no higher. */
const highest = 6;

/** Every spell that leaves something on a creature, one row for each thing it can leave. The whole book of Core is behind
 * this file: the window loads it when it opens. */
export const laySpells: readonly LaySpell[] = entries.flatMap((entry): LaySpell[] => {
  if (entry.kind !== 'spell' || entry.level > highest) return [];
  const all = impositions(entry), rows = new Map<string, LaySpell>();
  for (const { main: { what }, part, select, slot, retry, sourceTurn } of all) {
    // The table knows a variant by what it leaves and takes the first of them, engine/impose.ts.
    if (rows.has(what.id)) continue;
    const many = all.length > 1;
    rows.set(what.id, {
      key: many ? entry.id + '#' + what.id : entry.id, id: entry.id, name: many ? entry.name + ' · ' + part.name : entry.name, en: english(entry.id), level: entry.level,
      art: refArt(ref(entry)) ?? refArt(ref(what)) ?? 'feature:base:help', concentration: !!entry.concentration, slot, sourceTurn,
      states: (what.sort === 'state' ? [what] : what.with ?? []).map(({ id }) => id),
      ...(many && { variant: { of: ref(entry), id: what.id } }),
      ...(select && { select: { of: ref(select), name: select.name, options: select.from.map(({ id, name }) => ({ id, name })) } }),
      ...(retry && { retry: { ...retry, ability: retry.ability as Ability } }),
    });
  }
  return [...rows.values()];
}).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name, 'ru'));
