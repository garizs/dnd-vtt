import type { Ability, Condition } from '@garizs/dnd-core/mechanic';
import { needsSource } from '@garizs/dnd-core/data/states';
import type { Command, EffectChange } from '@vtt/shared/table/protocol.ts';
import { stateNames } from '@vtt/shared/table/reveal.ts';
import { terms } from '../table/effect-display.ts';
import { msg } from '../table/i18n.ts';

/* What the GM lays on the figures by hand: a state, exhaustion or what a spell leaves. The numbers are the table's. */

type Add = Extract<EffectChange, { kind: 'add' }>;
type Edge = NonNullable<Add['save']>['at'];
export type LaySpell = {
  key: string; id: string; name: string; en: string; level: number; art: string; concentration: boolean;
  /** Stronger with a higher slot. */ slot: boolean;
  /** Its own term is counted by the turns of whoever casts. */ sourceTurn: boolean;
  /** The states it brings. */ states: readonly string[];
  /** One of several things the spell can leave. */ variant?: { of: string; id: string };
  select?: { of: string; name: string; options: readonly { id: string; name: string }[] };
  /** The save printed in the spell. Without an edge it waits for damage. */
  retry?: { ability: Ability; edge?: 'start' | 'end'; hurt: boolean };
};
export type Lay = {
  what: { state: string } | { spell: LaySpell }; targets: readonly string[]; from: string | null;
  /** One of the terms, own: as the spell says. */ term: string; level: number; slot: number; choice: string;
  held: boolean; saving: boolean; ability: Ability; at: Edge; /** What is typed. */ dc: string; hidden: boolean;
};
export const tired = 'exhaustion', ownTerm = 'own', highestSlot = 6;
export const isTired = ({ what }: Lay): boolean => 'state' in what && what.state === tired;
export const spellOf = ({ what }: Lay): LaySpell | undefined => 'spell' in what ? what.spell : undefined;
const untilOf = ({ term }: Lay) => terms.find(([id]) => id === term)?.[2];

/** Everything the choice settles by itself. The figures, the source and the secrecy stay as they were. */
export function chosen(what: Lay['what'], { targets, from, hidden }: Pick<Lay, 'targets' | 'from' | 'hidden'>): Lay {
  const spell = 'spell' in what ? what.spell : undefined, retry = spell?.retry;
  return { what, targets, from, hidden, term: spell ? ownTerm : 'manual', level: 1, slot: spell?.level ?? 0, choice: spell?.select?.options[0]?.id ?? '',
    held: !!spell?.concentration, saving: !!retry, ability: retry?.ability ?? 'con', at: retry?.edge === 'start' ? 'turnStart' : 'turnEnd', dc: '' };
}
/** With its own term a spell is held as printed. Another term leaves it to the GM. */
export const alwaysHeld = (lay: Lay): boolean => !untilOf(lay) && !!spellOf(lay)?.concentration;
export const isHeld = (lay: Lay): boolean => !!lay.from && (alwaysHeld(lay) || lay.held);

const numberOf = (dc: string) => /^\d{1,2}$/.test(dc) && +dc >= 1 && +dc <= 60 ? +dc : undefined;
/** Why it cannot be laid yet. */
export function layProblem(lay: Lay): string | undefined {
  const { targets, from, saving, dc, what } = lay, spell = spellOf(lay), until = untilOf(lay);
  if (!targets.length) return msg('Выберите цель');
  if (isTired(lay)) return;
  if (!from && (until ? until.some(u => 'edge' in u && u.edge.of === 'source') : spell?.sourceTurn)) return msg('Срок идёт по ходу источника: выберите источник');
  const states = 'state' in what ? [what.state] : what.spell.states;
  if (from && targets.includes(from) && stateNames.some(([id]) => states.includes(id) && needsSource(id as Condition))) return msg('Источник: кто-то другой');
  // The save of a spell stays as printed without a number: the table takes it from the sheet or asks the GM.
  if (saving && numberOf(dc) === undefined && !(spell?.retry && !dc)) return msg('Сложность от 1 до 60');
}

/** A string says why nothing is sent. */
export function layCommand(lay: Lay): Command | string {
  const problem = layProblem(lay);
  if (problem) return problem;
  const { targets, from, level, slot, choice, saving, ability, at, hidden } = lay, spell = spellOf(lay), until = untilOf(lay), dc = numberOf(lay.dc);
  const base = { kind: 'add' as const, targets: [...targets] };
  // One effect with a level, neither a term nor a source, PHB 2014 p. 291.
  if (isTired(lay)) return { type: 'effect', change: { ...base, what: { exhaustion: level } } };
  const picks = { ...(spell?.select && { [spell.select.of]: choice }), ...(spell?.variant && { [spell.variant.of]: spell.variant.id }) };
  const what: Add['what'] = spell ? { known: spell.id, ...(spell.slot && { slot }), ...(Object.keys(picks).length && { chosen: picks }) }
    : { condition: (lay.what as { state: Condition }).state };
  return { type: 'effect', change: { ...base, what, ...(from && { from }), ...(until && { until }), ...(isHeld(lay) && { concentration: true as const }),
    ...(saving && dc !== undefined && { save: { ability, at, dc } }), ...(hidden && { hidden: true as const }) } };
}

const plain = (text: string) => text.toLowerCase().replaceAll(/* i18n-data */ 'ё', /* i18n-data */ 'е');
/** «благ», «bless» and the circle narrow the list together. */
export function found<T extends { name: string; en?: string }>(list: readonly T[], query: string): readonly T[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return list.filter(({ name, en = '' }) => words.every(word => plain(name + ' ' + en).includes(word)));
}
