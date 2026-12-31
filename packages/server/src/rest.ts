import { heldPools, restoredEarly } from '@garizs/dnd-core/featureTimers';
import { restCompanions } from './companion-health.ts';
import { roundsLeft } from '@garizs/dnd-core/active';
import { canRestInside, refugeId } from '@garizs/dnd-core/data/refuge';
import { heroHitDice } from '@garizs/dnd-core/engine/hero';
import { battleBook, tableWorld, putWorld } from './battle-world.ts';
import { clockOf } from './battle-flags.ts';
import { battleSeat } from './battle-cards.ts';
import { playBattle, type Decision } from './battle-run.ts';
import { sings } from '@garizs/dnd-core/data/restActs';
import { isPrediction } from '@garizs/dnd-core/engine/heroPredictions';
import { foreteller, newOmens } from '@garizs/dnd-core/data/portent';
import { isExhaustion } from '@garizs/dnd-core/data/states';
import { baseRest, hitDieRoll, longRestWait, restExcess, restMinutes, type RestBody } from '@garizs/dnd-core/rest';
import { preparationExcess } from '@garizs/dnd-core/spellAccess';
import { dawn, dawnDie } from '@garizs/dnd-core/data/artificerCharges';
import { cosmic } from '@garizs/dnd-core/data/rollAid';
import { randomInt, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Health } from '@vtt/shared/table/health.ts';
import { canUseMode } from '@vtt/shared/table/movement-speed.ts';
import { attunementChange } from '@garizs/dnd-core/items';
import { keepsIssued } from '@garizs/dnd-core/weapons';
import { heroProfile, type HeroProfile } from '@vtt/shared/table/profile.ts';
import type { Command, Token, View } from '@vtt/shared/table/protocol.ts';
import { profileMovement } from '@vtt/shared/table/reconcile.ts';
import type { GuestRest, HitDie, RestChange, RestDie, RestGain, RestHero, RestKind, RestMark, RestRecord, RestView, SheetRest } from '@vtt/shared/table/rest.ts';
import { slotLevels } from '@vtt/shared/table/slots.ts';
import { maxMarks, maxRests } from './fields.ts';
import { currentScene, syncParty, type Campaign, type Scene } from './locations.ts';
import type { Ctx, Done, Handlers } from './modules.ts';
import type { Phones } from './presence.ts';
import { copyFor, keepsBlade, validSource } from './saved-hero.ts';
import { acceptBuild, numbered, refreshActor } from './session-results.ts';
import { artOf } from './srd/art.ts';
import type { Reason } from './stage.ts';
import type { Audience } from './vision.ts';

/* A rest of the whole group outside a fight, PHB RU p. 186. The heroes agree, throw hit dice and choose.
 * Everything chosen waits here as plain data and is applied to all of them in one save, together with the
 * time. An interrupted rest is simply forgotten: nothing has been taken from anybody. The sheet counts its
 * own rest, the table checks that it is no better than a rest can be (restExcess, preparationExcess). */

/** The sheet's result as it waits: the player's copy of the hero is already packed, see saved-hero.ts. */
export type KeptRest = Omit<SheetRest, 'character'> & { character?: string };
export type Rester = {
  id: string; state: 'wait' | 'ready' | 'done' | 'out';
  /** Marked by the GM, or led by the GM from the start. */
  byGm?: true;
  /** That mark is the table's own: no phone is on the line. Whoever comes back chooses again, so what has been chosen stays. */
  away?: true;
  /** The GM has let this hero sleep twice in a day. The answer is still the player's. */
  allowed?: true;
  /** What this bard sings with. */
  song?: HitDie;
  dice?: RestDie[];
  /** The die of the song this hero has added to the first hit die. */
  sung?: RestDie;
  result?: KeptRest | GuestRest;
  /** The result was for other numbers and has been dropped. */
  stale?: true;
  /** After the end. */
  gains?: RestGain[];
};
export type OpenRest = Pick<RestView, 'id' | 'phase' | 'stopped' | 'text'> & {
  kind: RestKind;
  /** The hero who has called. Absent: the GM. */
  by?: string;
  heroes: Rester[];
};

/** A hero without a sheet may have more classes than the table knows about. */
const guestDice = 20;
/** The table does not know the Constitution of a hero without a sheet: the limit takes the best there is (PHB 2014 p. 173). */
const bestCon = 10;
const titles: Record<RestKind, string> = { short: 'Короткий отдых', long: 'Долгий отдых' };
const spans: Record<RestKind, string> = { short: '1 час', long: '8 часов' };
const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

const open = (rest: OpenRest | undefined): rest is OpenRest => rest?.phase === 'gather' || rest?.phase === 'rest';
const fighting = ({ initiative, initiativeCall }: Scene) => !!initiative || !!initiativeCall;
/** An unanswered question may still change the numbers. */
const asking = ({ waiting }: Scene) => !!waiting;
const heroesOf = (campaign: Campaign) => currentScene(campaign).tokens.filter(t => t.kind === 'hero');
/** The phone may come back. Whether it is on the line now, only Phones knows. */
const hasPhone = (campaign: Campaign, id: string) => Object.values(campaign.owners).includes(id) && !campaign.aside?.includes(id);
/** Whom the GM has put aside rests by the common rules, with a phone on the line too: nobody waits for that one. */
function expecting({ aside }: Campaign, phones: Phones): Phones {
  const there = (ask: (id: string) => boolean) => (id: string) => !aside?.includes(id) && ask(id);
  return aside ? { here: there(phones.here), linked: there(phones.linked), seen: there(phones.seen) } : phones;
}

/** The day is counted by the clock of the table. Nobody knows what has been before the first long rest here. */
function respiteFor(campaign: Campaign, scene: Scene, token: Token) {
  const site = token.effects?.map(refugeId).find(Boolean);
  const place = site && scene.field?.find(one => one.uid === site);
  if (place) return canRestInside(place.what.respite, roundsLeft({ since: place.since, until: place.what.until },
    { round: clockOf(campaign, scene), turn: scene.turn ?? '', n: 1 }));
}

function resetOmens(pool: HeroProfile['resources'][number], scene:Scene, id:string) {
  if (!foreteller(pool)) return;
  pool.used = 0;
  // Если данные героя уже создали оба предсказания после отдыха, вторая
  // пара костей не нужна. У прежнего профиля могли остаться только числа.
  const faces = scene.engine?.active.filter(a=>a.bearer===id && isPrediction(a)).map(a=>a.power ?? 0);
  pool.portents = faces?.length === pool.max ? newOmens(pool,faces) :
    newOmens(pool, Array.from({ length: pool.max }, () => randomInt(1, 21)));
  delete pool.foretold;
}

const waitOf = (campaign: Campaign, id: string) =>
  longRestWait(campaign.rests?.findLast(r => r.kind === 'long' && (r.heroes.includes(id) || r.id === campaign.sheets?.[id]?.slept))?.at, clockOf(campaign));
/** Why this rest would give the hero nothing. PHB RU p. 186: at least 1 hit point at the start of a long one, once in 24 hours. */
function barrier(campaign: Campaign, token: Token, kind: RestKind): Required<Pick<RestHero, 'why'>> & Pick<RestHero, 'wait'> | undefined {
  if (token.defeated || currentScene(campaign).engine?.actors[token.id]?.dead) return { why: 'dead' };
  if (kind === 'short') return;
  if (token.health?.max && !token.health.current) return { why: 'down' };
  const wait = waitOf(campaign, token.id);
  return wait ? { why: 'soon', wait } : undefined;
}
const refusals = { dead: 'dead', down: 'down', soon: 'rested' } as const satisfies Record<NonNullable<RestHero['why']>, Reason>;

// ── The numbers of a hero ──

function bodyOf(campaign: Campaign, token: Token, profile?: HeroProfile): RestBody {
  const max = Array<number>(slotLevels).fill(0), used = [...max];
  for (const row of token.slots?.levels ?? []) {
    max[row.level - 1] = row.max;
    used[row.level - 1] = row.max - row.current;
  }
  return { level: profile?.level ?? 1, hp: token.health ?? { current: 0, max: 0, temp: 0 }, slots: { max, used },
    pact: profile?.pact ?? null, resources: profile?.resources ?? [], exhaustion: currentScene(campaign).engine?.actors[token.id]?.exhaustion ?? profile?.travel?.conditions?.exhaustion ?? 0 };
}
/** What the thrown dice have healed. PHB RU p. 54: the song adds its die once, to whoever has spent at least one. */
const healed = ({ dice = [], sung }: Rester, con: number) =>
  dice.reduce((sum, { face, respite }, i) => sum + hitDieRoll(face, con, i ? 0 : (sung?.face ?? 0) + (respite ?? 0)).healing, 0);

/** PHB RU p. 54. The largest die among the bards who rest together. */
const songOf = ({ heroes }: OpenRest) => Math.max(0, ...heroes.map(r => r.state === 'out' ? 0 : r.song ?? 0)) as HitDie | 0;

export const baseOf = (revision: number, token: Token): SheetRest['base'] =>
  ({ sheet: revision, health: token.healthRevision ?? 0, slots: token.slots?.revision ?? 0 });
/** Only the sheet that shares its things learns the exhaustion from the table, see reflectExhaustion. */
const sharesState = (profile: HeroProfile) => !!profile.inventory;

/** The result of the sheet, checked against what a rest can give. Money and experience belong to the table. */
function accept(campaign: Campaign, token: Token, row: Rester, kind: RestKind, { character, ...result }: SheetRest): KeptRest | Reason {
  const binding = campaign.sheets![token.id]!, known = binding.profile;
  if (!isDeepStrictEqual(result.base, baseOf(binding.revision, token))) return 'stale';
  const { inspiration, deathSaves, money, xp, inventory, ...sent } = result.profile;
  if (sent.characterId !== known.characterId || sent.name !== known.name || sent.level !== known.level) return 'access';
  if (known.inventory && (!inventory || !keepsIssued(known.inventory, inventory) || attunementChange(known.inventory, inventory) === false)) return 'invalid';
  const profile = heroProfile.safeParse({ ...numbered(sent, known), ...(known.inventory && { inventory, money: known.money, xp: known.xp }) });
  if (!profile.success) return 'invalid';
  const { hp, slots, pact, resources, travel } = profile.data;
  if (kind === 'short') {
    const pairs = (p: HeroProfile) => p.resources.filter(r => r.copy || foreteller(r) || r.id === cosmic.pool)
      .map(r => [r.id, r.copy, r.used, r.portents, r.omen]).sort();
    if (!isDeepStrictEqual(pairs(known), pairs(profile.data))) return 'range';
  }
  const before = bodyOf(campaign, token, known), after: RestBody = { level: known.level, hp, slots, pact, resources,
    exhaustion: sharesState(known) ? travel?.conditions?.exhaustion ?? 0 : before.exhaustion };
  // Лист уже прошёл отдых. Пока часы стола не продвинулись, сохраняем трату.
  // В том числе когда срок истекает в середине короткого отдыха.
  const held = heldPools(token.effects);
  if (held.size) {
    const left = heldPools(token.effects, { round: clockOf(campaign), minutes: restMinutes[kind] });
    if (restoredEarly(left, resources)) return 'range';
    for (const row of resources) if (held.has(row.id)) row.used = row.max;
  }
  if (restExcess(before, after, kind, healed(row, known.mods?.con ?? bestCon))) return 'range';
  if (preparationExcess(known, profile.data, kind)) return 'prepared';
  if (!binding.saved) return keepsBlade(binding, profile.data) ? { ...result, profile: profile.data } : 'invalid';
  // The copy that brings the hero to another phone has to have the same rest in it.
  if (!character || !validSource(character, known.characterId) || !keepsBlade(binding, profile.data, character)) return 'invalid';
  return { ...result, profile: profile.data, character: copyFor(binding, character) };
}

export function setHealth(campaign: Campaign, scene: Scene, token: Token, { current, max, temp }: Health) {
  const health = { current, max, temp };
  if (!token.health?.max || isDeepStrictEqual(health, token.health)) return;
  const world = tableWorld(campaign, scene, true), u = world.state.actors[token.id];
  if (!u) return;
  const seat = battleSeat(campaign, scene, world, { role: 'gm' }, new Set());
  const saves = !current ? { success: u.success, failed: u.failed, stable: u.stable } : {};
  const result = playBattle(world, { type: 'manual', actor: token.id, change: { op: 'health', ...health, ...saves } }, seat);
  if (result.kind !== 'done') throw Error('Не удалось перенести здоровье героя.');
  putWorld(campaign, scene, world.state, result.state);
}

/** The build of the sheet with everything the sheet has spent. What acts on the hero and the way already gone stay. */
export function takeBuild(campaign: Campaign, scene: Scene, token: Token, profile: HeroProfile) {
  const movement = profileMovement(profile, token.movement);
  if (movement.mode && !canUseMode({ ...token, movement }, movement.mode)) delete movement.mode;
  const levels = profile.slots.max.flatMap((max, i) => max ? [{ level: i + 1, max, current: max - profile.slots.used[i]! }] : []);
  acceptBuild(campaign, scene, token, { profile, token: { ...token, movement, slots: { revision: token.slots!.revision + 1, levels } } });
}

function applySheet(campaign: Campaign, scene: Scene, token: Token, kind: RestKind, { profile: sent }: KeptRest) {
  const binding = campaign.sheets![token.id]!, known = binding.profile;
  const { concentration: _concentration, ...profile } = sent;
  if (kind === 'long') profile.resources.forEach(r=>resetOmens(r,scene,token.id));
  // Asleep nobody holds a spell. The sheet knows who does not sleep at all.
  // TCE RU, с. 21, 23. За столом нет события рассвета. После долгого отдыха бросает один раз сервер.
  for (const pool of profile.resources) if (pool.copy) {
    const old = known.resources.find(r => r.id === pool.id && r.copy === pool.copy);
    if (old) pool.used = kind === 'long' && old.used ? dawn(old.used, randomInt(1, dawnDie + 1)) : old.used;
  }
  // Death saves go on through a short rest at zero hit points.
  const saves = known.deathSaves && { deathSaves: known.deathSaves };
  takeBuild(campaign, scene, token, { ...profile, concentration: null, ...saves });
  const max = token.health?.max ?? sent.hp.max;
  setHealth(campaign, scene, token, { ...sent.hp, max, current: Math.min(max, sent.hp.current) });
  binding.revision++;
}

/** The common rules for whoever has not chosen: no sheet, no phone, no answer. */
function applyBase(campaign: Campaign, scene: Scene, token: Token, kind: RestKind, row: Rester) {
  const binding = campaign.sheets?.[token.id], profile = binding?.profile;
  const heal = row.result && 'heal' in row.result ? row.result.heal : healed(row, profile?.mods?.con ?? 0);
  const next = baseRest(bodyOf(campaign, token, profile), kind, heal);
  if (token.slots) token.slots = { revision: token.slots.revision + 1,
    levels: token.slots.levels.map(slot => ({ ...slot, current: slot.max - next.slots.used[slot.level - 1]! })) };
  if (profile) {
    if (profile.pact) profile.pact.used = next.pact!.used;
    const used = new Map(next.resources.map(r => [r.id, r.used])), held = heldPools(token.effects);
    for (const row of profile.resources) {
      if (held.has(row.id)) continue;
      row.used = row.copy && kind === 'long' && row.used ? dawn(row.used, randomInt(1, dawnDie + 1)) : used.get(row.id)!;
      if (kind === 'long') {
        resetOmens(row,scene,token.id);
        if (row.id === cosmic.pool) row.omen = randomInt(1, cosmic.die + 1);
      }
    }
    // What the sheet counts itself and the rest has ended. The numbers after it come with the next word of the phone.
    const lasting = profile.effectLabels?.filter(({ rest }) => !rest || (kind === 'short' && rest === 'long'));
    if (lasting?.length) profile.effectLabels = lasting;
    else delete profile.effectLabels;
    binding.revision++;
  }
  setHealth(campaign, scene, token, next.hp);
}

/** A hero of the trial, see trial.ts: as after a long rest, and nothing acts on him. Nobody is asked and nothing is written down. */
export function renewed(campaign: Campaign, scene: Scene, token: Token) {
  for (const key of ['effects', 'defeated', 'deathSaves'] as const) delete token[key];
  const profile = campaign.sheets?.[token.id]?.profile;
  if (profile) { delete profile.deathSaves; profile.concentration = null; }
  applyBase(campaign, scene, token, 'long', { id: token.id, state: 'done' });
}

// ── What it has given ──

/** active: the names of everything that acts on the hero. The phone warns of the same, see endedNames in the sheet. */
type Was = { body: RestBody; active: string[]; spells: string; /** Spent hit dice by their size. */ dice: Record<string, number> };
const snapshot = (campaign: Campaign, token: Token, actor = currentScene(campaign).engine?.actors[token.id]): Was => {
  const profile = campaign.sheets?.[token.id]?.profile, own = (currentScene(campaign).engine?.active ?? []).filter(e => !e.hidden && e.bearer === token.id);
  const named = (e: { ref: string }) => battleBook.get(e.ref)?.name, spell = (e: { origin: string }) => battleBook.get(e.origin)?.name;
  /** The chosen part of a spell that acts itself, like the claws of a changed body: the spell alone is told. */
  const part = (e: (typeof own)[number]) => named(e) !== spell(e) && own.some(whole => whole.origin === e.origin && whole.cast === e.cast && whole.source === e.source && named(whole) === spell(e));
  const active = [
    ...(token.effects ?? []).flatMap(e => e.hide === 'gm' || isExhaustion(e) ? [] : [e.name]),
    ...(profile?.effectLabels ?? []).flatMap(e => e.total ? [] : [e.name]),
    ...own.flatMap(e => part(e) ? [] : named(e) ?? []), ...(token.health?.temp ? ['Временные хиты'] : []),
  ];
  return structuredClone({ body: bodyOf(campaign, token, profile), active: [...new Set(active)], dice: actor ? heroHitDice(actor) : {},
    spells: (profile?.spells ?? []).map(s => [s.classId, s.id, s.resourceId].join(':')).sort().join() });
};
function gainsOf(before: Was, after: Was): RestGain[] {
  const { hp, slots, pact, resources, exhaustion } = after.body, was = before.body;
  const left = new Map(resources.map(r => [r.id, r.used])), active = new Set(after.active);
  return [
    ...(hp.max && hp.current !== was.hp.current ? [{ what: 'hp' as const, from: was.hp.current, to: hp.current, max: hp.max }] : []),
    ...was.slots.used.flatMap((used, i) => used > slots.used[i]! ? [{ what: 'slot' as const, level: i + 1, n: used - slots.used[i]! }] : []),
    ...Object.entries(before.dice).flatMap(([die, used]) => used > (after.dice[die] ?? used) ? [{ what: 'dice' as const, die: +die, n: used - after.dice[die]! }] : []),
    ...(pact && was.pact && was.pact.used > pact.used ? [{ what: 'pact' as const, n: was.pact.used - pact.used }] : []),
    ...was.resources.flatMap(({ id, used }) => used > (left.get(id) ?? used) ? [{ what: 'resource' as const, id, n: used - left.get(id)! }] : []),
    ...(exhaustion < was.exhaustion ? [{ what: 'exhaustion' as const, from: was.exhaustion, to: exhaustion }] : []),
    ...(before.spells !== after.spells ? [{ what: 'spells' as const }] : []),
    ...before.active.filter(name => !active.has(name)).map(name => ({ what: 'ended' as const, name })),
  ];
}
/** For the journal of the GM: «Лев: хиты 12 → 38, ячейки I +2, истощение 1». */
function gainLine({ name, health }: Token, gains: readonly RestGain[], out: boolean): string {
  const slots = gains.flatMap(g => g.what === 'slot' ? [roman[g.level - 1] + ' +' + g.n] : []), ended = gains.flatMap(g => g.what === 'ended' ? ['«' + g.name + '»'] : []);
  const dice = gains.flatMap(g => g.what === 'dice' ? [`к${g.die} +${g.n}`] : []);
  const hp = gains.find(g => g.what === 'hp'), pact = gains.find(g => g.what === 'pact'), tired = gains.find(g => g.what === 'exhaustion');
  const parts = [
    out && 'без отдыха', hp && `хиты ${hp.from} → ${hp.to}`, slots.length && 'ячейки ' + slots.join(', '), pact && 'ячейки договора +' + pact.n, dice.length && 'кости хитов ' + dice.join(', '),
    gains.some(g => g.what === 'resource') && 'запасы вернулись', tired && (tired.to ? 'истощение ' + tired.to : 'истощение прошло'),
    gains.some(g => g.what === 'spells') && 'новая подготовка заклинаний', ended.length && 'закончилось: ' + ended.join(', '),
  ].filter(Boolean);
  return name + ': ' + (parts.length ? parts.join(', ') : health?.max ? 'без перемен' : 'хиты на столе не заданы');
}

// ── The course of a rest ──

const newRow = (campaign: Campaign, token: Token, { kind, phase }: OpenRest): Rester =>
  ({ id: token.id, state: phase !== 'gather' || barrier(campaign, token, kind) ? 'out' : 'wait' });
/** Whoever is absent holds nobody and rests by the common rules. An answer given before stays. */
function excuse({ phase, heroes }: OpenRest, absent: (id: string) => boolean): boolean {
  const rows = heroes.filter(r => r.state === (phase === 'gather' ? 'wait' : 'ready') && absent(r.id));
  for (const row of rows) Object.assign(row, { state: phase === 'gather' ? 'ready' : 'done', byGm: true, away: true });
  return rows.length > 0;
}
/** Everybody who was awaited has answered. Whom the GM has marked has nothing to choose, unless the phone says otherwise. */
function start(rest: OpenRest) {
  rest.phase = 'rest';
  for (const row of rest.heroes) {
    if (row.state === 'wait') row.state = 'out';
    else if (row.state === 'ready' && row.byGm) row.state = 'done';
  }
}
/** Whom the day keeps awake, the GM may still allow. Until that is decided, neither the first one let in
 * nor an absent hero, marked ready by the table itself, begins without the others. */
const agreed = (campaign: Campaign, { kind, heroes }: OpenRest) => heroes.some(r => r.state === 'ready') && !heroes.some(r => r.state === 'wait')
  && !((heroes.some(r => r.allowed) || heroes.every(r => r.state !== 'ready' || r.away))
    && heroesOf(campaign).some(t => barrier(campaign, t, kind)?.why === 'soon' && heroes.some(r => r.id === t.id && r.state === 'out' && !r.byGm)));
const finished = ({ phase, heroes }: OpenRest) => phase === 'rest' && heroes.some(r => r.state === 'done') && !heroes.some(r => r.state === 'ready');
function close(rest: OpenRest, stopped: NonNullable<OpenRest['stopped']>, text?: string) {
  Object.assign(rest, { phase: 'off', stopped, ...(text && { text }) });
  rest.heroes = rest.heroes.map(({ id, state }) => ({ id, state }));
}

/** The end for all at once: numbers, effects, mobs and the time. */
export function conclude(campaign: Campaign, rest: OpenRest, notes: string[], answered?: Extract<Decision, { kind: 'done' }>): Reason | undefined {
  const shown = currentScene(campaign), { id, kind } = rest;
  if (!answered && asking(shown)) return 'answer';
  // What the lost phone has not finished is not a choice.
  const rows = new Map(rest.heroes.map(({ away, result, ...row }): [string, Rester] => [row.id, { ...row, ...(!away && result && { result }) }]));
  const heroes = heroesOf(campaign).filter(t => rows.has(t.id));
  const who = heroes.filter(t => rows.get(t.id)!.state !== 'out').map(t => t.id);
  // TCE RU, с. 75. Если хотя бы один отдыхает снаружи, его час проходит и для тех, кто внутри.
  const periods = who.map(id => respiteFor(campaign, shown, heroes.find(t => t.id === id)!)?.minutes ?? restMinutes[kind]);
  const minutes = kind === 'short' && periods.length ? Math.max(...periods) : restMinutes[kind];
  const world = tableWorld(campaign, shown, true);
  const before = new Map(heroes.map(t => [t.id, snapshot(campaign, t, world.state.actors[t.id])]));
  const focus = kind === 'long' ? who.filter(id => {
    const sent = rows.get(id)?.result;
    return !sent || !('profile' in sent) || !sent.profile.concentration && !sent.profile.effectLabels?.some(e => e.concentration);
  }) : [];
  const dice = Object.fromEntries(who.flatMap(id => {
    const thrown = rows.get(id)?.dice;
    const actor = world.state.actors[id];
    return thrown?.length && actor && Object.keys(heroHitDice(actor)).length ? [[id, thrown.map(d => d.die)]] : [];
  }));
  const actor = who[0];
  if (!actor) return 'access';
  const seat = battleSeat(campaign, shown, world, { role: 'gm' }, new Set());
  const stockOnly = shown.tokens.filter(t => t.kind === 'mob' && !t.defeated && world.state.actors[t.id]).map(t => t.id);
  const request = { type: 'rest' as const, actor, rest: kind, minutes, targets: [...who, ...stockOnly], stockOnly, focus, getUp: who, dice };
  const result = answered ?? playBattle(world, request, seat);
  if (result.kind === 'reject') return 'invalid';
  if (result.kind === 'ask') {
    shown.waiting = { ...result.pending, issued: { type: 'rest', change: { kind: 'finish', rest: rest.id } } };
    return;
  }
  // Заряды каждой копии восстанавливаем от остатка до отдыха, пока в Core
  // ещё нет отдельного события рассвета по часам кампании (TCE RU, с. 21, 23).
  const copied = new Map(who.map(id => [id, campaign.sheets?.[id]?.profile.resources.filter(r => r.copy)]));
  putWorld(campaign, shown, world.state, result.state);
  for (const [id, charges] of copied) for (const old of charges ?? []) {
    const pool = campaign.sheets?.[id]?.profile.resources.find(r => r.id === old.id && r.copy === old.copy);
    if (pool) pool.used = old.used;
  }
  campaign.clock = clockOf(campaign) + minutes * 10;
  for (const token of heroes) {
    const row = rows.get(token.id)!;
    if (row.state === 'out') continue;
    const actor = result.state.actors[token.id];
    const spent = actor && heroHitDice(actor);
    if (row.result && 'profile' in row.result) applySheet(campaign, shown, token, kind, row.result);
    else applyBase(campaign, shown, token, kind, row);
    if (kind === 'long') restCompanions(campaign, token);
    refreshActor(campaign, shown, token.id, false, spent);
  }
  syncParty(campaign, shown);
  const rests = [...campaign.rests ?? [], { id, kind, at: clockOf(campaign), heroes: who }];
  const forgotten = new Set(rests.splice(0, Math.max(0, rests.length - maxRests)).map(r => r.id));
  campaign.rests = rests;
  for (const binding of Object.values(campaign.sheets ?? {})) if (binding.rested) {
    // A mark whose rest is not among the rests means one taken back.
    binding.rested = binding.rested.filter(mark => !forgotten.has(mark.id));
    if (!binding.rested.length) delete binding.rested;
  }
  for (const hero of who) {
    const binding = campaign.sheets?.[hero], { dice = [], sung, result } = rows.get(hero)!;
    if (!binding) continue;
    const kept = result && 'profile' in result ? result : undefined;
    const mark: RestMark = { id, kind, dice, ...(sung && { song: sung }), ...(kept && { own: kept.own }) };
    binding.rested = [...binding.rested ?? [], mark].slice(-maxMarks);
    if (kept?.character && binding.saved) binding.saved.character = kept.character;
  }

  notes.push(`${titles[kind]}, ${spans[kind]}`);
  rest.phase = 'over';
  rest.heroes = heroes.map(token => {
    const { state, byGm, dice, sung } = rows.get(token.id)!, gains = gainsOf(before.get(token.id)!, snapshot(campaign, token));
    notes.push(gainLine(token, gains, state === 'out'));
    return { id: token.id, state, ...(byGm && { byGm }), ...(dice && { dice }), ...(sung && { sung }), ...(gains.length && { gains }) };
  });
}

/** Whoever has come, left, died or got other numbers since. Nothing here ends the rest: a press or followPhones does. */
function refresh(campaign: Campaign, rest: OpenRest) {
  const heroes = new Map(heroesOf(campaign).map(t => [t.id, t])), known = new Set(rest.heroes.map(r => r.id));
  rest.heroes = [...rest.heroes.filter(r => heroes.has(r.id)), ...[...heroes.values()].filter(t => !known.has(t.id)).map(t => newRow(campaign, t, rest))];
  rest.heroes = rest.heroes.map((row): Rester => {
    const token = heroes.get(row.id)!, stop = barrier(campaign, token, rest.kind), out = { id: row.id, state: 'out' as const };
    if (row.state === 'out') return rest.phase === 'gather' && !row.byGm && !stop ? newRow(campaign, token, rest) : row;
    // The day has been checked at the start, and the GM may have allowed more.
    if (stop && (stop.why !== 'soon' || (rest.phase === 'gather' && !row.allowed && (!row.byGm || row.away)))) return out;
    const { result } = row, binding = campaign.sheets?.[row.id];
    if (!result || !('base' in result) || (binding && isDeepStrictEqual(result.base, baseOf(binding.revision, token)))) return row;
    const { result: _, ...rows } = row;
    return { ...rows, state: row.away ? row.state : 'ready', stale: true };
  });
  if (rest.phase === 'gather' && agreed(campaign, rest)) start(rest);
}

/** After any command and after an undo. A fight breaks a rest, PHB RU p. 186. */
export function settleRest(campaign: Campaign, notes: string[]): void {
  const { rest } = campaign;
  if (!rest) return;
  if (fighting(currentScene(campaign))) {
    if (!open(rest)) { delete campaign.rest; return; }
    close(rest, 'fight');
    notes.push(titles[rest.kind] + ' прерван: начался бой');
  } else if (open(rest)) refresh(campaign, rest);
  // Everybody has left the table.
  if (!rest.heroes.length) delete campaign.rest;
}

/** Is there anything for followPhones to do. */
export const resting = (campaign: Campaign) => open(campaign.rest);
/** Who is on the line moves the rest on its own, after any change of the line and any step of the table.
 * true: there is something to save. A closed program or a dead router loses everybody at once. Then nobody has
 * left, and the rest stands still until the first phone is back or the GM decides. */
export function followPhones(campaign: Campaign, notes: string[], lines: Phones): boolean {
  const { rest } = campaign, phones = expecting(campaign, lines);
  if (!open(rest) || currentScene(campaign).waiting?.issued.type === 'rest') return false;
  const seats = rest.heroes.filter(r => r.state !== 'out' && hasPhone(campaign, r.id));
  const still = seats.length > 0 && !seats.some(r => phones.linked(r.id));
  const absent = (id: string) => !phones.here(id) && !(still && hasPhone(campaign, id));
  const back = rest.heroes.filter(r => r.away && phones.linked(r.id));
  for (const row of back) {
    row.state = rest.phase === 'gather' ? 'wait' : 'ready';
    delete row.byGm;
    delete row.away;
  }
  let moved = excuse(rest, absent) || back.length > 0;
  if (still) return moved;
  if (rest.phase === 'gather' && agreed(campaign, rest)) {
    start(rest);
    excuse(rest, absent);
    moved = true;
  }
  // A question of the table keeps the last step back: its answer leads here again.
  if (finished(rest) && !conclude(campaign, rest, notes)) moved = true;
  return moved;
}

type Of<K extends RestChange['kind']> = Extract<RestChange, { kind: K }>;
/** Ends the rest when the last one is ready. */
const after = (campaign: Campaign, rest: OpenRest, notes: string[]): Done =>
  (finished(rest) ? conclude(campaign, rest, notes) : undefined) ?? { id: rest.id };

function call(campaign: Campaign, hero: Token | undefined, { what, song }: Of<'call'>, notes: string[], phones: Phones): Done {
  if (!hero && song) return 'range';
  if (open(campaign.rest)) {
    if (campaign.rest.kind !== what) return 'pending';
    return hero ? join(campaign, campaign.rest, hero, song, notes) : { id: campaign.rest.id };
  }
  if (asking(currentScene(campaign))) return 'answer';
  const rest: OpenRest = { id: randomUUID(), kind: what, phase: 'gather', ...(hero && { by: hero.id }), heroes: [] };
  rest.heroes = heroesOf(campaign).map(t => newRow(campaign, t, rest));
  if (!rest.heroes.length) return 'access';
  campaign.rest = rest;
  excuse(rest, id => id !== hero?.id && !phones.here(id));
  return join(campaign, rest, hero, song, notes);
}

function join(campaign: Campaign, rest: OpenRest, hero: Token | undefined, song: HitDie | undefined, notes: string[]): Done {
  if (hero) {
    const row = rest.heroes.find(r => r.id === hero.id);
    const stop = row?.state === 'out' && barrier(campaign, hero, rest.kind);
    if (stop) return refusals[stop.why];
    if (!row || row.state === 'out') return 'access';
    if (rest.phase !== 'gather') return { id: rest.id };
    if (song) {
      if (rest.kind !== 'short' || !sings(campaign.sheets?.[hero.id]?.profile.abilities ?? [], song)) return 'range';
      row.song = song;
    }
    row.state = 'ready';
    delete row.byGm;
  }
  if (agreed(campaign, rest)) start(rest);
  return after(campaign, rest, notes);
}

function throwDie(campaign: Campaign, rest: OpenRest, hero: Token, row: Rester, { die, roll }: Of<'die'>): Done {
  if (rest.kind !== 'short') return 'access';
  if (hero.health?.max && !hero.health.current) return 'down';
  const dice = row.dice ?? [];
  if (dice.length >= (campaign.sheets?.[hero.id]?.profile.level ?? guestDice)) return 'range';
  const actor = tableWorld(campaign, currentScene(campaign), true).state.actors[hero.id];
  if (actor && Object.keys(heroHitDice(actor)).length) {
    const pool = actor.stock['hitDice:' + die];
    if (!pool || dice.filter(d => d.die === die).length >= pool.max - pool.used) return 'range';
  }
  if (roll && roll.face > die) return 'range';
  const song = !dice.length && songOf(rest);
  if (roll?.song && (!song || roll.song > song)) return 'range';
  if (song) row.sung = { die: song, face: roll?.song ?? randomInt(1, song + 1) };
  // TCE RU, с. 75. Первая кость уже показывает всё лечение, пока есть выбор, тратить ли следующую.
  const respite = !dice.length && respiteFor(campaign, currentScene(campaign), hero)?.healing;
  row.dice = [...dice, { die, face: roll?.face ?? randomInt(1, die + 1), ...(respite && { respite }) }];
  // A result without this die would lose it.
  row.state = 'ready';
  delete row.byGm;
  delete row.result;
  return { id: rest.id };
}

function takeResult(campaign: Campaign, rest: OpenRest, hero: Token, row: Rester, { result, done }: Of<'result'>, notes: string[]): Done {
  const binding = campaign.sheets?.[hero.id];
  if (!!binding !== 'profile' in result) return 'invalid';
  if ('heal' in result) {
    if (result.heal > healed(row, bestCon)) return 'range';
    row.result = result;
  } else {
    const kept = accept(campaign, hero, row, rest.kind, result);
    if (typeof kept === 'string') return kept;
    row.result = kept;
  }
  row.state = done ? 'done' : 'ready';
  delete row.byGm;
  delete row.stale;
  return after(campaign, rest, notes);
}

function seatHero(campaign: Campaign, rest: OpenRest, { hero: id, as }: Of<'seat'>, notes: string[], phones: Phones): Done {
  const row = rest.heroes.find(r => r.id === id), hero = heroesOf(campaign).find(t => t.id === id);
  if (!row || !hero) return 'stale';
  if (as === 'wait') {
    if (rest.phase !== 'gather') return 'stale';
    Object.assign(row, { state: 'wait' });
    delete row.byGm;
    delete row.away;
    refresh(campaign, rest);
    return { id: rest.id };
  }
  // Late by a moment: the player has already answered, and that answer is better than the common rules.
  if (as !== 'out' && !(as === 'ready' && row.away) && (row.state === 'done' || (rest.phase === 'gather' && row.state === 'ready'))) return after(campaign, rest, notes);
  // The GM may allow a second long rest in a day, but nobody sleeps off death.
  const stop = barrier(campaign, hero, rest.kind);
  if (as !== 'out' && stop && stop.why !== 'soon') return refusals[stop.why];
  if (as === 'out') delete row.allowed;
  else if (stop) row.allowed = true;
  if (stop && as === 'ready' && row.state === 'out' && phones.linked(id)) {
    // Allowed is not decided: whoever is here chooses alone, as in any other rest.
    row.state = rest.phase === 'gather' ? 'wait' : 'ready';
    delete row.byGm;
    return { id: rest.id };
  }
  Object.assign(row, { state: as === 'out' ? 'out' : rest.phase === 'gather' ? 'ready' : 'done', byGm: true });
  // To rest or not is up to the GM. Finished in the place of a lost phone, the hero still chooses when it is back.
  if (as === 'done' && !phones.linked(id)) row.away = true;
  else {
    // The GM decides by the common rules, whatever the phone has prepared. The thrown dice stay thrown.
    delete row.away;
    delete row.result;
    delete row.stale;
  }
  if (as === 'out') { delete row.dice; delete row.sung; }
  if (rest.phase === 'gather' && agreed(campaign, rest)) start(rest);
  return after(campaign, rest, notes);
}

const ofGm: ReadonlySet<RestChange['kind']> = new Set<RestChange['kind']>(['call', 'seat', 'begin', 'finish', 'stop']);
function command(cmd: Extract<Command, { type: 'rest' }>, { campaign, seat, notes, phones: lines }: Ctx): Done {
  const { change } = cmd, gm = seat.role === 'gm', phones = expecting(campaign, lines);
  if (seat.role === 'display' || (gm ? !ofGm.has(change.kind) : change.kind !== 'call' && ofGm.has(change.kind))) return 'access';
  const hero = seat.role === 'play' ? heroesOf(campaign).find(t => t.id === seat.id) : undefined;
  if (!gm && !hero) return 'access';
  if (fighting(currentScene(campaign))) return 'access';
  const { rest } = campaign;
  // An undo could have changed the numbers since.
  if (open(rest)) refresh(campaign, rest);
  if (change.kind === 'call') return call(campaign, hero, change, notes, phones);
  // Последний игрок нажал «Готово» в ту же секунду, что и мастер: он хотел того же.
  if (change.kind === 'finish' && rest?.phase === 'over' && rest.id === change.rest) return { id: rest.id };
  if (!open(rest) || rest.id !== change.rest) return 'stale';
  switch (change.kind) {
    case 'join': return join(campaign, rest, hero!, change.song, notes);
    case 'seat': return seatHero(campaign, rest, change, notes, phones);
    case 'stop':
      notes.push(titles[rest.kind] + (rest.phase === 'gather' ? ' отклонён' : ' прерван') + (change.why ? ': ' + change.why : ''));
      close(rest, rest.phase === 'gather' ? 'gm' : 'broken', change.why);
      return { id: rest.id };
    case 'begin':
      if (rest.phase !== 'gather') return 'stale';
      // Not ready is whoever is here and silent.
      excuse(rest, id => !phones.here(id));
      if (!rest.heroes.some(r => r.state === 'ready')) return 'access';
      start(rest);
      return after(campaign, rest, notes);
    case 'finish':
      if (rest.phase !== 'rest') return 'stale';
      for (const row of rest.heroes) if (row.state === 'ready') {
        Object.assign(row, { state: 'done', byGm: true });
        delete row.result;
      }
      return finished(rest) ? after(campaign, rest, notes) : 'access';
  }
  const row = rest.heroes.find(r => r.id === hero!.id);
  if (!row) return 'access';
  if (change.kind === 'leave') {
    if (rest.phase !== 'gather') return 'stale';
    if (row.state !== 'ready') return { id: rest.id };
    row.state = 'wait';
    delete row.byGm;
    delete row.song;
    if (rest.by && !rest.heroes.some(r => r.state === 'ready' && !r.byGm)) close(rest, 'empty');
    return { id: rest.id };
  }
  if (rest.phase !== 'rest') return 'stale';
  if (row.state === 'out') {
    const stop = barrier(campaign, hero!, rest.kind);
    return stop ? refusals[stop.why] : 'access';
  }
  return change.kind === 'die' ? throwDie(campaign, rest, hero!, row, change) : takeResult(campaign, rest, hero!, row, change, notes);
}
export const handlers: Handlers = { rest: command };

// ── What the screens receive ──

/** The rest for this seat. The faces are everybody's. Dice, reasons and what it has given are for the owner and,
 * in short, for the GM. What the sheet has sent goes to nobody. */
export function restView(campaign: Campaign, _scene: Scene, seat: Audience, _visible: ReadonlySet<string>): Partial<View> {
  const { rest } = campaign, gm = seat.role === 'gm', self = seat.role === 'play' ? seat.id : undefined;
  // One who has changed the sheet since keeps a rest the others have given back.
  const gone = (r: RestRecord | undefined) => !r || (self && !r.heroes.includes(self) && rest!.heroes.some(h => h.id === self && h.state !== 'out'));
  const wait = self && waitOf(campaign, self), restWait = wait ? { restWait: wait } : {};
  // One that has been taken back is no longer over, it has never been.
  if (!rest || (rest.phase === 'over' && gone(campaign.rests?.find(r => r.id === rest.id)))) return restWait;
  const { id, kind, phase, stopped, text } = rest, tokens = new Map(currentScene(campaign).tokens.map(t => [t.id, t]));
  const by = rest.by && tokens.get(rest.by)?.name, own = rest.heroes.find(r => r.id === self);
  const sings = own && kind === 'short' && phase === 'rest' && own.state !== 'out' && !own.dice?.length && songOf(rest);
  const heroes = rest.heroes.flatMap((row): RestHero[] => {
    const token = tokens.get(row.id);
    if (!token) return [];
    const { name, color, portrait, figure } = token, art = artOf(token) ?? (figure?.emblem && 'badge:' + figure.emblem);
    const why = open(rest) && row.state === 'out' ? barrier(campaign, token, kind) : undefined;
    return [{ id: row.id, name, color, portrait, ...(art && { art }), state: row.state,
      ...((gm || row === own) && { ...(row.byGm && { byGm: true as const }), ...why }), ...(gm && row.dice && { dice: row.dice.length }) }];
  });
  return { ...restWait, rest: { id, kind, phase, ...(by && { by }), heroes, ...(stopped && { stopped }), ...(text && { text }),
    ...(own?.dice && { dice: own.dice }), ...(own?.sung && { song: own.sung }), ...(sings && { sings }), ...(own?.stale && { stale: true as const }), ...(own?.gains && { gains: own.gains }) } };
}

/** The finished rests of this hero for the phone. Whatever is no longer among the rests has been undone. */
export function restMarks(campaign: Campaign, id: string): RestMark[] | undefined {
  const known = new Set(campaign.rests?.filter(r => r.heroes.includes(id)).map(r => r.id));
  return campaign.sheets?.[id]?.rested?.map(mark => known.has(mark.id) ? mark : { ...mark, undone: true });
}
