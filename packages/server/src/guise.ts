import type { Token } from '@vtt/shared/table/protocol.ts';
import { lessonsOf, unnumbered } from '@vtt/shared/table/scenes.ts';
import type { StudyAct } from '@vtt/shared/table/field.ts';
import { bookNames, fold, traitsOf } from './srd/catalog.ts';
import type { Scene } from './locations.ts';
import { bookCreatures } from '@garizs/dnd-core/book';
import { disguised } from '@garizs/dnd-core/creature';
import { creatureCards, creatureTypeNames } from '@garizs/dnd-core/data/creatureCards';

/* A mob under somebody else's name. The GM calls an oni «Лесник», and nothing of what the players get may say otherwise:
 * neither the word for its kind, nor the drawing, nor what the group has learnt about such creatures before. */

/** «Раненый гоблин» still says who it is. */
const byId = new Map(bookCreatures.map(b => [b.id, b]));
const monsterFor = (t: Pick<Token, 'kind' | 'stats'>) =>
  t.kind === 'mob' && t.stats?.creature?.srd ? byId.get(t.stats.creature.srd) : undefined;

const tells = (name: string, own: string) => (' ' + fold(name) + ' ').includes(' ' + fold(own) + ' ');
/** The GM has given it a name that is not the one of its kind. An entry of the GM's own is called as the GM has called it there. */
export function renamedMob(token: Pick<Token, 'kind' | 'name' | 'origin' | 'record' | 'stats'>): boolean {
  if (token.kind !== 'mob') return false;
  const { name, origin, record } = token, own = origin?.look?.name ?? record?.name, base = unnumbered(name);
  // A long name loses its end when it gets a number.
  if (own) return !tells(name, own) && base !== own.slice(0, base.length || 1);
  const book = monsterFor(token);
  return !!book && !bookNames(book).some(word => tells(name, word));
}
/** Nobody has opened it yet: the eye at the picture says «видно» in so many words. */
export const guised = (token: Token): boolean => token.reveal?.portrait !== true && renamedMob(token);
/** Neither a drawing nor the word for the kind goes to the players. */
export const masked = (token: Token): boolean => token.reveal?.name === false || token.reveal?.portrait === false || guised(token) || disguised(token.effects);
/** A picture of the GM's own says nothing about the kind, so an open eye at it does not name the kind either. */
export const kindTold = (token: Token): boolean => !masked(token) && !(token.portrait && renamedMob(token));

/** Under what the group keeps what it has learnt. While the kind is secret it is learnt about this very guise. */
export const lessonsAbout = (token: Token): string[] => lessonsOf({ ...token, guise: !kindTold(token) });

/** «Паучье» is said of a «паук»: the ending changes, and so may the letters before it. An id is in English and does not bend. */
const akin = (word: string, own: string) => own.length > 2 && word.length <= own.length + 3
  && word.startsWith(/[a-z]/.test(own) ? own : own.slice(0, Math.max(3, Math.floor(own.length * .7))));
const says = (text: string, own: readonly string[]) => fold(text).split(' ').some(word => own.some(one => akin(word, one)));
/** Every word that names the kind of this mob: in the book, in the library of the GM, and its type. */
function kindWords(token: Token): string[] {
  const book = monsterFor(token), plain = token.stats?.creature?.type.trim().toLowerCase();
  const type = plain ? Object.keys(creatureTypeNames).find(k => k === plain || creatureTypeNames[k]!.toLowerCase() === plain)
    : token.record?.type ?? book?.type ?? (token.kind === 'hero' ? 'humanoid' : undefined);
  return fold([...book ? bookNames(book) : [], token.origin?.look?.name, token.record?.name, plain, type, type && creatureTypeNames[type]].filter(Boolean).join(' ')).split(' ');
}
/** «Слабости вампира»: whoever has this trait in the book is named by it. A copy under a name of the GM's own keeps the trait. */
const telling = new Set<string>();
{
  const owners = new Map<string, boolean>();
  for (const m of bookCreatures) for (const { name } of traitsOf(creatureCards[m.id]!.text)) {
    const title = fold(name);
    owners.set(title, (owners.get(title) ?? true) && says(name, fold(bookNames(m).join(' ')).split(' ')));
  }
  for (const [title, all] of owners) if (all) telling.add(title);
}
/** What names the kind is closed like an unknown name. */
const hushed = (name: string, own: readonly string[]) => says(name, own) ? '???' : name;
/** The same for traits, one or a line of the card with « · » between them. */
const hushedTraits = (line: string, own: readonly string[]) => line.split(' · ').map(one => telling.has(fold(one)) ? '???' : hushed(one, own)).join(' · ');
/** What a blow is called on the card the GM has opened to the players. */
export const spokenName = (token: Token, name: string): string => kindTold(token) ? name : hushed(name, kindWords(token));
/** A line of the card for the players: whole once the kind is told. */
export const spokenLine = (token: Token, text: string): string => kindTold(token) ? text : hushedTraits(text, kindWords(token));
export function spokenDossier(token: Token): Token['dossier'] {
  const { dossier } = token, { defenses, features } = dossier ?? {};
  return dossier && { ...dossier, ...(defenses && { defenses: spokenLine(token, defenses) }), ...(features && { features: spokenLine(token, features) }) };
}

/** Whose the words of this entry are, said about who: of whoever has laid it on him, else of whoever alone knows it, else his own.
 * 'gone': the one who has laid it has left the table, and nobody can tell any more what his name was. */
export function ownerOf(scenes: readonly Scene[], who: string, key?: string): Token | 'gone' | undefined {
  const tokens = scenes.flatMap(s => s.tokens), find = (id: string) => tokens.find(t => t.id === id), own = find(who);
  if (!key) return own;
  const laid = scenes.flatMap(s => s.engine?.active ?? []).find(a => a.bearer === who && (a.provenance ?? a.source) !== who && (a.ref === key || a.origin === key));
  if (laid) return find(laid.provenance ?? laid.source) ?? 'gone';
  const knows = (id: string) => scenes.some(s => s.engine?.actors[id]?.known.includes(key));
  return knows(who) ? own : tokens.find(t => t.kind === 'mob' && t.id !== who && masked(t) && knows(t.id)) ?? own;
}
/** The same for a question or an answer: every word of it, and the drawing whose name tells. */
export function spokenWords<T>(owner: ReturnType<typeof ownerOf>, said: T): T {
  if (owner === 'gone' || !owner || owner.kind === 'hero' || kindTold(owner)) return said;
  const own = kindWords(owner), clean = (value: unknown, key?: string): unknown => Array.isArray(value) ? value.map(one => clean(one))
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).flatMap(([k, v]) => k === 'art' && says(String(v), own) ? [] : [[k, clean(v, k)]]))
    : typeof value === 'string' && key && words.has(key) ? hushedTraits(value, own) : value;
  return clean(said) as T;
}
const words: ReadonlySet<string> = new Set(['label', 'name', 'does', 'say', 'word', 'note']);

const ids: ReadonlySet<string> = new Set(['id', 'key', 'mechanic', 'immuneTo']);
/** An act keeps its numbers. The sentences of the book and whom it takes would say who does it. A spell is called the same whoever casts it. */
function hushedAct({ art, ...act }: StudyAct, own: readonly string[]): StudyAct {
  const quiet: StudyAct = JSON.parse(JSON.stringify(act, (key, value: unknown) => {
    if (key === 'only' && !Array.isArray(value)) return;
    if (Array.isArray(value)) return value.filter(one => one?.kind !== 'ask');
    if (act.spell || typeof value !== 'string') return value;
    return key === 'name' ? hushed(value, own) : ids.has(key) && says(value, own) ? 'act' : value;
  }));
  return { ...quiet, ...(art && (act.spell || !says(art, own)) && { art }) };
}
/** The printed sentences call the creature by its name, so of a trait only the title is left, without the shape it needs. */
export function hushedCard<Card extends { acts?: StudyAct[]; traits?: readonly { name: string; text?: string }[] }>(card: Card, token: Token): Card {
  const own = kindWords(token), { acts, traits } = card;
  return { ...card, ...(acts && { acts: acts.map(act => hushedAct(act, own)) }),
    // A line of the GM's own comes without a text.
    ...(traits && { traits: traits.map(({ name, text }) => ({ name: hushedTraits(text === undefined ? name : name.replace(/ \([^)\d]*\)/g, ''), own) })) }) };
}
