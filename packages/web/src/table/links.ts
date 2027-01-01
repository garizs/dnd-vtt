import type { Token, View } from '../../../shared/src/table/protocol.ts';
import { msg } from './i18n.ts';

/* Who has lost the connection and whom the fight waits for. The server sends only how things are now,
 * the news is what this screen has seen change. */

export type LinkNews = { id: string; name: string; on: boolean };
export type Known = ReadonlyMap<string, boolean>;

/** A hero seen for the first time is remembered without a word, a silent one too: a GM who prepares alone would hear
 * about everybody. No list: the map is closed. No hero in it: the fog hides the hero here,
 * the program has just started and the phone has not come yet, or there has never been one. */
export function linkNews(known: Known | undefined, links: View['links']): { known: Known | undefined; news: LinkNews[] } {
  if (!links) return { known, news: [] };
  return {
    known: new Map([...known ?? [], ...links.map(({ id, on }) => [id, on] as const)]),
    news: links.filter(({ id, on }) => known?.has(id) && known.get(id) !== on),
  };
}

/** The name of a hero is never declined: the table knows neither its gender nor its case. */
export const waitText = ({ hold, waitingFor }: Pick<View, 'hold' | 'waitingFor'>): string | undefined => {
  const heroes = hold?.length ? hold : waitingFor;
  return heroes?.length ? msg`Ждём: ${heroes.map(hero => hero.name).join(', ')}` : undefined;
};

/** Somebody else rules this hero: the player keeps the sheet and has no turn. By whom is not told, the fight shows it. */
export const isRuled = ({ ruled }: Pick<View, 'ruled'>, { id }: Pick<Token, 'id'>): boolean => !!ruled?.includes(id);
export const ruledWord = msg('Вами владеет другой');
