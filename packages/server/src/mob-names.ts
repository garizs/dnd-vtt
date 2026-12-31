import type { Token } from '@vtt/shared/table/protocol.ts';
import { freeNumber, mobNames, unnumbered } from '@vtt/shared/table/scenes.ts';
import { everyone } from './fields.ts';
import { currentScene, type Campaign, type Scene } from './locations.ts';
import { sight } from './vision.ts';

const fights = (scene?: Scene) => !!(scene?.initiative || scene?.initiativeCall);
const isMob = (t: Token) => t.kind === 'mob';
/** Whether the screen of the group shows it. Under the fog or in the dark it hides no worse than a hidden one. Asked only when it matters. */
function openIn(campaign: Campaign, scene: Scene | undefined) {
  let seen: Set<string> | undefined;
  return (t: Token) => !!scene && !t.hidden && (seen ??= sight(campaign, scene, { role: 'display' }).visible).has(t.id);
}

/** Одинаковые мобы показанной сцены получают номера, как их рисует редактор. Call before the step is saved: the numbers belong to it.
 * A hidden one, one under the fog and a wave never show in the numbers of the others: the players must not guess them from a hole. Without a fight a hidden
 * mob keeps the plain name until it is revealed. The beginning of a fight numbers everybody, and whoever joins later takes the next number
 * of those the players know. Whoever has been seen without a number keeps the plain name in the next fight, unless another has it by then. The fight is over: a number nobody has read is worth nothing, and goes as soon as another of its kind comes out. */
export function numberMobs(before: Campaign, now: Campaign): void {
  const scene = currentScene(now), prior = before.scenes.find(s => s.id === scene.id);
  // The copy of a fight is a scene nobody has played.
  for (const one of now.scenes) if (!fights(one) && !before.scenes.some(s => s.id === one.id)) forget(one);
  if (!fights(prior) || !fights(scene)) nameShown(before, now, scene, prior);
  for (const one of now.scenes) {
    const was = before.scenes.find(s => s.id === one.id);
    if (fights(one) && fights(was)) joinNumbers(one, was!, openIn(now, one), openIn(before, was));
  }
  const open = openIn(now, scene);
  for (const mob of scene.tokens) if (isMob(mob) && !mob.named && open(mob)) {
    mob.named = true;
    delete mob.dealt;
  }
}

function nameShown(before: Campaign, now: Campaign, scene: Scene, prior: Scene | undefined) {
  const begun = fights(scene), was = openIn(before, prior), shown = openIn(now, scene), known = new Map(prior?.tokens.flatMap(t => isMob(t) && was(t) ? [[t.id, t.name] as const] : []));
  const mobs = scene.tokens.filter(isMob);
  // The number of whoever has been seen is no secret, so it goes before the numbers nobody has read.
  const hidden = mobs.filter(t => !shown(t)).sort((a, b) => Number(!!b.named) - Number(!!a.named));
  // Whom the players have seen comes first: «Волк» becomes «Волк 1», and the one that has come out is «Волк 2».
  const open = mobs.filter(shown).sort((a, b) => Number(known.has(b.id)) - Number(known.has(a.id)));
  const fresh = open.filter(t => known.get(t.id) !== t.name);
  if (!begun && before.activeId === now.activeId && !fresh.length) return;
  if (!begun) forget(scene, new Set(fresh.map(t => same(baseOf(t)))));
  for (const mob of returnedTwins(scene, prior, shown, was)) mob.name = plainOf(mob);
  const secret = [...hidden, ...(scene.waves ?? []).flatMap(w => w.tokens)], names = mobNames(open, secret);
  for (const mob of open) deal(mob, names.get(mob.id) ?? mob.name);
  if (!begun) return;
  const first = new Set(open.filter(t => numberOf(t) === 1).map(t => same(baseOf(t))));
  for (const mob of secret) {
    const name = names.get(mob.id) ?? mob.name, base = same(baseOf(mob));
    if (name === mob.name) continue;
    // The players know it as plain «Волк», and nobody they see is the first of the kind: it stays so.
    if (mob.named && !first.has(base)) { first.add(base); continue; }
    deal(mob, name);
    // Nobody has read the new number, whatever they have read before.
    delete mob.named;
  }
}

/** What makes two names one: a long name loses its end when it gets a number. */
const same = (base: string) => base.slice(0, 28).trimEnd();
/** «Страж 7», when the mob itself is called so, is a name and no number. */
const baseOf = ({ name, origin, record }: Token) => name === (origin?.look?.name ?? record?.name) ? name : unnumbered(name);
const numberOf = (t: Token) => Number(t.name.slice(baseOf(t).length)) || 1;
const digits = (name: string) => Number(/\s(\d+)$/.exec(name)?.[1]);
/** The name without the number, whole again if the number has cut it. */
const plainOf = (t: Token) => t.dealt && same(t.dealt.of) === same(baseOf(t)) ? t.dealt.of : baseOf(t);
/** The number is from the table and nobody has read it. */
const unread = (t: Token) => isMob(t) && !t.named && !!t.dealt && digits(t.name) === t.dealt.n;

/** The numbers nobody has read go, the names stay. kinds: only of the mobs called so. */
function forget(scene: Scene, kinds?: ReadonlySet<string>) {
  for (const mob of everyone(scene)) if (unread(mob) && (!kinds || kinds.has(same(baseOf(mob))))) mob.name = plainOf(mob);
}

/** A number from the table. One the mob has already may be the GM's own. */
export function deal(mob: Token, name: string): void {
  if (name === mob.name) return;
  mob.dealt = { of: plainOf(mob), n: digits(name) };
  mob.name = name;
}
/** The GM calls it so himself, with the very number the table has given before as well. */
export function nameByHand(token: Token, name: string): void {
  if (name !== token.name && digits(name) === token.dealt?.n) delete token.dealt;
  token.name = name;
}

/** Those an undo has brought back while their number went to another whom the players see. */
function returnedTwins(scene: Scene, prior: Scene | undefined, open: (t: Token) => boolean, was: (t: Token) => boolean): Token[] {
  const before = (t: Token) => !!prior?.tokens.some(o => o.id === t.id && was(o)), mobs = scene.tokens.filter(isMob);
  // Who sees whom is long to count, so the names go first.
  return mobs.filter(t => t.named && mobs.some(o => o !== t && o.name === t.name && open(o) && before(o)) && open(t) && !before(t));
}

/** Another number instead of one the players have not read. The journal marks it, see keepsNumber. */
export const numbered = (was: Token, now: Token) => isMob(now) && !was.named && was.name !== now.name && same(baseOf(was)) === same(baseOf(now));
/** Whether an undo leaves the number as it is: the players have read this one, or the former one has become the number of another. */
export const keepsNumber = (scene: Scene, mob: Token, former: unknown) => !!mob.named || scene.tokens.some(t => t !== mob && isMob(t) && t.named && t.name === former);

/** Newcomers of a fight that goes on. Whoever has been seen keeps the number, hidden again or not. */
function joinNumbers(scene: Scene, prior: Scene, open: (t: Token) => boolean, was: (t: Token) => boolean) {
  // An older save does not say who has been seen.
  const seen = new Set(prior.tokens.flatMap(t => isMob(t) && !t.named && was(t) ? [t.id] : []));
  const mobs = everyone(scene).filter(isMob), here = new Set(scene.tokens);
  const twins = new Set(returnedTwins(scene, prior, open, was));
  const read = mobs.filter(t => (t.named || seen.has(t.id)) && !twins.has(t));
  const known = new Set(read), fresh = mobs.filter(t => here.has(t) && !known.has(t) && open(t)), secret = mobs.filter(t => !known.has(t) && !fresh.includes(t));
  for (const key of new Set(fresh.map(t => same(baseOf(t))))) {
    const group = fresh.filter(t => same(baseOf(t)) === key), like = (t: Token) => same(baseOf(t)) === key, others = read.filter(like);
    // The only one of its name, digits and all: the GM has called it so.
    if (!others.length && group.length === 1 && !secret.some(like)) continue;
    let next = others.length ? Math.max(...others.map(numberOf)) + 1 : 1;
    const taken = new Set(read.map(t => t.name));
    for (const mob of group) {
      const base = plainOf(mob);
      if (!others.length && group.length === 1) mob.name = base;
      else deal(mob, freeNumber(base, next++, taken));
      taken.add(mob.name);
    }
  }
  const taken = new Set([...read, ...fresh].map(t => t.name));
  for (const mob of secret) {
    if (taken.has(mob.name)) deal(mob, freeNumber(plainOf(mob), 2, new Set([...taken, ...secret.map(t => t.name)])));
    taken.add(mob.name);
  }
}
