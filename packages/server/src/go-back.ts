import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { freshTurn, initial } from '@garizs/dnd-core/engine/world';
import { groupOf, maxHeroes, type Token } from '@vtt/shared/table/protocol.ts';
import { settleAside } from './aside.ts';
import { expected, leave, offstage } from './entry.ts';
import { bindingFields, campaignFields, dropAssets, everyone, sceneFields, tokenFields, type Asset } from './fields.ts';
import { currentScene, freshHero, partyChanged, syncParty, trimAside, type Campaign, type Scene } from './locations.ts';
import { baseOf, resting } from './rest.ts';

/* A return to a save: docs/rules/saves.md. The fight, the hit points and the sheets come from the save. The
 * phones, the name of the campaign and whoever has joined since stay as they are now: see `back` in fields.ts.
 * Nothing sent before the return may act after it, so every counter is above both of its former values. */

export type Back = {
  next: Campaign;
  /** The figure of a hero now → the one of the same sheet in the save. */
  moved: Record<string, string>;
  /** A question in the save → its new number. */
  renamed: Record<string, string>;
};

type Values = Record<string, unknown>;
type Fields = Record<string, object>;
/** A copy with other numbers. They are UUIDs and stand for nothing else, so the text is enough: a question is
 * known to the action that waits for it, and whatever learns to name a figure later is covered as well. */
function copyWith<T>(value: T, ids: Record<string, string>): T {
  let text = JSON.stringify(value);
  for (const [from, to] of Object.entries(ids)) text = text.replaceAll(from, to);
  return JSON.parse(text);
}

const countersOf = (fields: Fields) => Object.keys(fields).filter(key => 'counter' in fields[key]!);
const counters = { campaign: countersOf(campaignFields), scene: countersOf(sceneFields), token: countersOf(tokenFields), sheet: countersOf(bindingFields) };
const above = (numbers: number[]) => Math.max(0, ...numbers) + 1;
/** The next value of every counter any of them has. One that nobody has ever raised guards nothing new. */
function raised(owners: (object | undefined)[], keys: string[]): Record<string, number> {
  return Object.fromEntries(keys.flatMap(key => {
    const numbers = owners.flatMap(one => (one as Values | undefined)?.[key] as number | undefined ?? []);
    return numbers.length ? [[key, above(numbers)]] : [];
  }));
}
/** What a return leaves as it is now. */
function stayAsNow(next: object, now: object, fields: Fields, ids: Record<string, string>) {
  const to = next as Values, from = now as Values;
  for (const key of Object.keys(fields)) {
    if (!('back' in fields[key]!)) continue;
    if (from[key] === undefined) delete to[key];
    else to[key] = copyWith(from[key], ids);
  }
}

/** Позднейшие герои возвращаются за край поля. Время эффектов в Core хранится остатком. */
function lateHeroes(now: Campaign, next: Campaign, late: Token[], moved: Record<string, string>) {
  const state = currentScene(now).engine;
  const present = new Set([...next.scenes.flatMap(s => everyone(s).map(t => t.id)), ...late.map(h => h.id)]);
  const kept = state?.active.filter(a => late.some(h => h.id === a.bearer) && present.has(moved[a.source] ?? a.source)
    && a.kind !== 'zone' && a.kind !== 'being' && !a.expiry.some(e => e.site)) ?? [];
  return late.map(hero => {
    const copy = copyWith(freshHero(hero), moved);
    leave(copy);
    const unit = state?.actors[hero.id];
    if (state && unit) for (const scene of next.scenes) {
      const into = scene.engine ??= initial([]);
      const actor = copyWith(unit, moved);
      actor.turn = freshTurn();
      actor.initiative = 0;
      const own = kept.filter(a => a.bearer === hero.id && (!a.focus ||
        a.source === hero.id || into.actors[moved[a.source] ?? a.source]?.focus === a.focus));
      if (actor.focus && !kept.some(e => e.focus === actor.focus && e.source === hero.id)) delete actor.focus;
      into.actors[copy.id] = actor;
      const effects = copyWith(own, moved);
      for (const a of effects) for (const e of a.expiry) if (e.fromTurn !== undefined)
        e.fromTurn = into.clock.turn + Math.max(0, e.fromTurn - state.clock.turn);
      into.active.push(...effects);
      into.clock.sequence = Math.max(into.clock.sequence, state.clock.sequence);
    }
    return copy;
  });
}

/** Heroes and counters of figures are the same in every scene, so the largest is looked for in all of them. */
function raiseFigures(now: Campaign, next: Campaign, at: (id: string) => string) {
  const former = new Map<string, Token[]>(), figures = new Map<string, Token[]>();
  const file = (to: Map<string, Token[]>, id: string, token: Token) => { to.set(id, [...to.get(id) ?? [], token]); };
  for (const t of now.scenes.flatMap(everyone)) file(former, at(t.id), t);
  for (const t of next.scenes.flatMap(everyone)) file(figures, t.id, t);
  for (const [id, copies] of figures) {
    const all = [...copies, ...former.get(id) ?? []], up = raised(all, counters.token);
    const slots = above(all.flatMap(t => t.slots?.revision ?? [])), actions = above(all.flatMap(t => t.actions?.revision ?? []));
    for (const token of copies) {
      Object.assign(token, up);
      if (token.slots) token.slots.revision = slots;
      if (token.actions) token.actions.revision = actions;
    }
  }
}

function raiseScene(scene: Scene, prior: Scene | undefined) {
  Object.assign(scene, raised([scene, prior], counters.scene));
  const { initiativeCall: call } = scene;
  if (call) Object.assign(call, { id: randomUUID(), revision: above([call.revision, prior?.initiativeCall?.revision ?? 0]) });
}

/** The draft of a rest names the numbers of the sheet it was counted from. True: they are the ones of the hero here. */
function draftsOf(campaign: Campaign) {
  const heroes = new Map(currentScene(campaign).tokens.map(t => [t.id, t]));
  return (campaign.rest?.heroes ?? []).flatMap(({ id, result }) => {
    const binding = campaign.sheets?.[id], token = heroes.get(id);
    return result && 'base' in result && binding && token ? [{ id, result, base: baseOf(binding.revision, token) }] : [];
  });
}

/** Whom the GM has put aside leaves the maps of the save, and whoever is back since then takes a place there.
 * Without room the hero stays off the map: the GM returns him by the button, and learns there why not. */
function placed(campaign: Campaign): Campaign {
  for (;;) {
    const draft = structuredClone(campaign);
    if (settleAside(draft)) return draft;
    const [lost] = draft.scenes.filter(s => !offstage(s)).flatMap(s => s.tokens.filter(t => expected(draft, t)));
    (campaign.aside ??= []).push(lost!.id);
  }
}

/** The rules that join several fields. In a save that needs nothing they change nothing. */
function settle(campaign: Campaign): Campaign {
  const next = placed(campaign);
  next.scenes.forEach((scene, i) => {
    // A turn passed on has consequences of its own, and a hero is the same one everywhere.
    if (partyChanged(campaign.scenes[i]!, scene)) syncParty(next, scene);
  });
  return next;
}

/** Who is the same in both. The sheet tells it, not the number of the figure: a hero can have come in anew.
 * moved: the figure now → the one in the save. late: who has joined since and has a sheet or a phone. They stay, off the map. */
export function whoStays(now: Campaign, saved: Campaign): { moved: Record<string, string>; late: Token[] } {
  const byCharacter = new Map(Object.entries(saved.sheets ?? {}).map(([id, { profile }]) => [profile.characterId, id]));
  const moved: Record<string, string> = {};
  for (const [id, { profile }] of Object.entries(now.sheets ?? {})) {
    const to = byCharacter.get(profile.characterId);
    if (to && to !== id) moved[id] = to;
  }
  const heroes = new Set(currentScene(saved).tokens.filter(t => t.kind === 'hero').map(t => t.id)), seated = new Set(Object.values(now.owners));
  return { moved, late: currentScene(now).tokens.filter(t =>
    t.kind === 'hero' && !heroes.has(moved[t.id] ?? t.id) && (now.sheets?.[t.id] || seated.has(t.id))) };
}

/** The state after a return. saved is of the present version already, curtain: whether it was down before the
 * table let it down for the return. 'full': too many heroes together. Neither now nor saved changes. */
export function goBack(now: Campaign, saved: Campaign, has: (asset: Pick<Asset, 'id' | 'kind'>) => boolean, curtain: boolean): Back | 'full' {
  const { moved, late } = whoStays(now, saved), at = (id: string) => moved[id] ?? id;
  const heroes = new Set(currentScene(saved).tokens.filter(t => t.kind === 'hero').map(t => t.id));
  if (groupOf(currentScene(saved).tokens, saved.aside).length + groupOf(late, now.aside).length > maxHeroes) return 'full';

  // A phone that was off the line must not answer out of the game that is gone, and a screen that remembers
  // its answer must not lock the same question.
  const renamed = Object.fromEntries(saved.scenes.flatMap(s => s.waiting?.asked ?? []).map(q => [q.id, randomUUID() as string]));
  // The same for an action that waits. It may have ended in the game that is gone, and then its number is the one of an entry
  // of the journal and of an event every screen has shown.
  const acts = Object.fromEntries(saved.scenes.flatMap(s => s.waiting ? [[s.waiting.id, randomUUID() as string]] : []));
  const next = copyWith(saved, { ...renamed, ...acts }), drafts = draftsOf(next).filter(({ result, base }) => isDeepStrictEqual(result.base, base));

  // A rest that had ended before the save is no news: the screens would tell its end once more.
  if (!resting(next)) delete next.rest;
  stayAsNow(next, now, campaignFields, moved);
  // An earlier return has put them aside, not the GM. Where they already play, they are where they were.
  next.aside = next.aside?.filter(id => !next.latecomers?.includes(id) || !heroes.has(id) || saved.aside?.includes(id));
  for (const hero of lateHeroes(now, next, late, moved)) {
    heroes.add(hero.id);
    for (const scene of next.scenes) scene.tokens.push(structuredClone(hero));
    const binding = now.sheets?.[hero.id];
    if (binding) (next.sheets ??= {})[hero.id] = structuredClone(binding);
    if (next.aside?.includes(hero.id)) continue;
    (next.aside ??= []).push(hero.id);
    if (!next.latecomers?.includes(hero.id)) (next.latecomers ??= []).push(hero.id);
  }
  // The order of the keys stays: the last one plays.
  for (const [key, id] of Object.entries(next.owners)) if (!heroes.has(id)) delete next.owners[key];
  trimAside(next, heroes);
  for (const key of ['hold', 'without'] as const) {
    const list = next[key]?.filter(id => heroes.has(id));
    if (list?.length) next[key] = list;
    else delete next[key];
  }

  Object.assign(next, raised([next, now], counters.campaign));
  for (const scene of next.scenes) raiseScene(scene, now.scenes.find(s => s.id === scene.id));
  raiseFigures(now, next, at);
  const present = new Map(Object.entries(now.sheets ?? {}).map(([id, binding]) => [at(id), binding]));
  for (const [id, binding] of Object.entries(next.sheets ?? {})) {
    const was = present.get(id);
    // A hero who is only in the save has nothing now to keep, and comes back with the marks of that time.
    if (was) stayAsNow(binding, was, bindingFields, moved);
    Object.assign(binding, raised([binding, was], counters.sheet));
    delete binding.operation;
  }

  if (curtain || saved.curtain) next.curtain = true;
  else delete next.curtain;
  delete next.presentation;
  dropAssets(next, has);

  const done = settle(next);
  // Last of all: the players must not lose what they have chosen because of the new numbers.
  const fresh = new Set(drafts.map(({ id }) => id));
  for (const { id, result, base } of draftsOf(done)) if (fresh.has(id)) result.base = base;
  return { next: done, moved, renamed };
}
