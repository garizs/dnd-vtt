import { createHash } from 'node:crypto';
import type { Command, HeroChoice } from '@vtt/shared/table/protocol.ts';
import { currentScene, type Campaign } from './locations.ts';
import { fold } from './saved-hero.ts';

/* Who plays whom. A phone has the key of its seat, a player the nickname. No other file reads or orders
 * the keys in campaign.owners. */

export type Join = Extract<Command, { type: 'join' }>;
type Owners = Pick<Campaign, 'owners'>;

/** How many phones may keep a key of one hero. */
export const maxKeys = 4;
/** What the campaign holds instead of the key: SHA-256. Whoever reads a save cannot sit down with it. */
export const printOf = (key: string): string => createHash('sha256').update(key).digest('hex');
const keysOf = ({ owners }: Owners, hero: string) => Object.keys(owners).filter(k => owners[k] === hero);

export function seatOf({ owners }: Owners, key: string): string | undefined {
  const print = printOf(key);
  // A key comes from the network and may be the name of any property.
  return Object.hasOwn(owners, print) ? owners[print] : undefined;
}
/** The last key of the hero is the one that plays. */
export const holds = (campaign: Owners, hero: string, key: string): boolean => keysOf(campaign, hero).at(-1) === printOf(key);

/** From now on this phone plays. The others keep their keys, up to maxKeys, and can take the hero back.
 * true: another phone has played until now. */
export function giveSeat(campaign: Owners, hero: string, key: string): boolean {
  const print = printOf(key), last = keysOf(campaign, hero).at(-1);
  // The order of the keys is the order they were written in.
  delete campaign.owners[print];
  campaign.owners[print] = hero;
  for (const k of keysOf(campaign, hero).slice(0, -maxKeys)) delete campaign.owners[k];
  return last !== undefined && last !== print;
}
/** The phones go over to another hero, in the same order. false: nobody has this one. */
export function moveSeat(campaign: Owners, from: string, to: string): boolean {
  const keys = keysOf(campaign, from);
  for (const k of keys) campaign.owners[k] = to;
  return keys.length > 0;
}
/** Nobody plays this hero any more: neither a phone nor whoever knows the nickname. false: nobody has. */
export function freeSeat(campaign: Campaign, hero: string): boolean {
  const keys = keysOf(campaign, hero), saved = campaign.sheets?.[hero]?.saved, named = saved?.nickname !== undefined;
  for (const k of keys) delete campaign.owners[k];
  if (named) delete saved!.nickname;
  return keys.length > 0 || named;
}

const same = (a: string, b: string) => fold(a.trim()) === fold(b.trim());
/** Heroes a new phone can play. A sheet the table keeps no copy of comes only with its own file. */
function choices(campaign: Campaign, test: (hero: HeroChoice, nickname?: string) => boolean): HeroChoice[] {
  return currentScene(campaign).tokens.flatMap(({ id, kind, name, color }) => {
    const binding = campaign.sheets?.[id];
    if (kind !== 'hero' || (binding && !binding.saved)) return [];
    const hero: HeroChoice = { id, name, color, ...(binding && { level: binding.profile.level }) };
    return test(hero, binding?.saved?.nickname) ? [hero] : [];
  });
}
/** Whoever knows the nickname of the player may open the hero. Nobody has it: then the name of the hero. */
export function byNick(campaign: Campaign, name: string): HeroChoice[] {
  const found = choices(campaign, (_, nickname) => nickname !== undefined && same(nickname, name));
  return found.length ? found : choices(campaign, hero => same(hero.name, name));
}
/** Without a phone and without a nickname. After a restore nobody has a phone, and the first to come must
 * not see somebody else's hero here. */
export function freeHeroes(campaign: Campaign): HeroChoice[] {
  const busy = new Set(Object.values(campaign.owners));
  return choices(campaign, (hero, nickname) => !busy.has(hero.id) && nickname === undefined);
}
/** For the GM. */
export const nicknames = (campaign: Campaign): Record<string, string> =>
  Object.fromEntries(Object.entries(campaign.sheets ?? {}).flatMap(([id, { saved }]) =>
    saved?.nickname === undefined ? [] : [[id, saved.nickname]]));
