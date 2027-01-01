import type { TokenView } from '@garizs/dnd-ui/play';
import { creatureTypeNames } from '@garizs/dnd-core/data/creatureTypes';
import type { CombatEvent } from '../../../shared/src/table/combat-result.ts';
import { span } from '../../../shared/src/table/footprint.ts';
import { colors, type Cell, type Token, type View } from '../../../shared/src/table/protocol.ts';
import { refArt } from './battle.ts';
import { msg } from './i18n.ts';

/* What stands on the map without a figure: a cell struck at blindly, and a friend found by touch. Whether anybody is in
 * the cell this screen does not know, so an empty one and a miss are drawn alike. */

const prefix = 'cell:';
export const isCell = (id: string) => id.startsWith(prefix);
export const cellId = ({ x, y }: Cell) => prefix + x + ',' + y;

/** The cell stands in for whoever could have been there. Whoever has been hit in it learns of the blow by name. */
export function overCell(event: CombatEvent): CombatEvent {
  const { blind, results } = event;
  if (!blind || results.length) return event;
  const { at, ...row } = blind;
  return { ...event, results: [{ ...row, id: cellId(at) }] };
}

/** Places for the signs over cells. ids: those aimed at. */
export function cellViews(fx: ReadonlyMap<string, TokenView['fx']>, ids: Iterable<string> = []): TokenView[] {
  const aimed = new Set(ids);
  return [...new Set([...aimed, ...fx.keys()])].filter(isCell).map(id => {
    const [x = 0, y = 0] = id.slice(prefix.length).split(',').map(Number), signs = fx.get(id);
    return { id, name: '', color: 'transparent', side: 'neutral', at: { x, y }, ghost: 'cell', ...(aimed.has(id) && { mark: 'target' }), ...(signs?.length && { fx: signs }) };
  });
}

/** Friends at arm's length whom the hero does not see: a name and a cell, and that is all the table has told. */
export const feltOf = ({ atHand = [] }: Pick<View, 'atHand'>): Token[] => atHand.map(({ figure, ...friend }) =>
  ({ ...friend, kind: 'hero', portrait: null, color: colors[0], ...(figure && { figure: { ...figure, side: 'party', facing: 0 } }) }));
export const feltView = (friend: Token): TokenView => ({ id: friend.id, name: friend.name, color: 'var(--mobile-action)', side: 'party', at: { x: friend.x, y: friend.y },
  span: span(friend), ghost: 'touch' });

/** What a sense of the hero has found where he sees nobody: the kind and the place, never who it is. */
const kindName = (kind: keyof typeof creatureTypeNames) => { const name = msg(creatureTypeNames[kind]); return name[0]!.toUpperCase() + name.slice(1); };
export const sensedViews = ({ sensed = [] }: Pick<View, 'sensed'>): TokenView[] => sensed.filter(one => !one.id).map(({ kind, name, x, y, figure }, i) => ({ id: 'sensed:' + i, name: kind ? kindName(kind) : name,
  color: 'var(--mobile-action)', side: 'neutral', at: { x, y }, span: figure ? span({ figure: { ...figure, side: 'neutral', facing: 0 } }) : 1, ghost: 'touch' }));
/** The same on a figure he sees: a sign with its kind. */
export const sensedSign = ({ sensed = [] }: Pick<View, 'sensed'>, id: string) => { const one = sensed.find(found => found.id === id); return one?.kind && { art: refArt(one.art) ?? 'feature:base:search', title: kindName(one.kind) }; };
