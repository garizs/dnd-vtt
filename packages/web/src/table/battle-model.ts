import { concentrationOf, exhaustionLevel } from '@garizs/dnd-core/active';
import { lying, senseless } from '@garizs/dnd-core/data/states';
import type { Condition } from '@garizs/dnd-core/mechanic';
import { damageColor } from '@garizs/dnd-ui/damage';
import { patchSpot } from '@garizs/dnd-ui/Field';
import type { PatchView, Spot, ThingView, TokenMark, TokenView } from '@garizs/dnd-ui/play';
import type { SeatView } from '@garizs/dnd-ui/table/InitiativeTrack';
import type { FaceView, Health, MarkView, UnitView } from '@garizs/dnd-ui/table/model';
import { fallen, marked, statesOf } from '../../../shared/src/table/effects.ts';
import { contains, sideOf, sizeOf, span } from '../../../shared/src/table/footprint.ts';
import { sortInitiative } from '../../../shared/src/table/initiative.ts';
import type { Study } from '../../../shared/src/table/field.ts';
import type { Cell, Token, View } from '../../../shared/src/table/protocol.ts';
import { stateNames } from '../../../shared/src/table/reveal.ts';
import { markArt } from './battle.ts';
import { applications, effectDetail, hasOwnSign } from './effect-display.ts';
import { msg } from './i18n.ts';
import { sensedSign } from './unseen.ts';

/* What the server has sent, in the terms of the shared components. The server has already
 * hidden what this viewer may not know: a field that has not come leaves no trace here. */

export type Pictures = ReadonlyMap<string, string>;

/** Only the GM receives the counters of the scene. A public frame shown to the GM has none. */
const isMaster = (view: View) => view.fogRevision != null;
/** Everybody who has a place on the map. */
export const onField = (view: View): Token[] => view.tokens.filter(t => !t.away);

/** Copies of a mob differ by a number at the end of the name. Longer numbers belong to the name. */
export function nameOf({ kind, name }: Token): { name: string; tag?: string } {
  const copy = kind === 'mob' ? /^(.*\S)\s+(\d{1,3})$/.exec(name) : null;
  return copy ? { name: copy[1]!, tag: copy[2]! } : { name };
}

export function fateOf(token: Token): 'alive' | 'down' | 'stable' | 'dead' {
  if (token.defeated) return 'dead';
  if (token.kind !== 'hero') return 'alive';
  if (fallen(token)) {
    const { ok = 0, fail = 0, stable } = token.deathSaves ?? {};
    return fail >= 3 ? 'dead' : stable || ok >= 3 ? 'stable' : 'down';
  }
  // Nobody else receives the hit points of a hero or the count of the death saves, only these two words.
  return token.stable ? 'stable' : token.states?.includes(senseless) ? 'down' : 'alive';
}

/** A death save may be thrown: in a fight once, at the start of the hero's own turn, PHB RU p. 197, and while there are no turns at any moment.
 * An empty turn is not yet the peace: whose turn it is is not told while somebody unseen acts, the queue is there all the same.
 * Also for a hero who still stands at zero hit points: a zealot in rage, XGE RU p. 16. */
export function saveDue(view: View, hero: Token): boolean {
  const { health, defeated, deathWait } = hero, saves = view.sheet?.deathSaves ?? hero.deathSaves;
  return hero.kind === 'hero' && !defeated && !!health?.max && !health.current
    && (!view.initiative || view.turn === hero.id && !deathWait) && (!saves || saves.fail < 3 && saves.ok < 3 && !saves.stable);
}

/** The user's own picture, then the drawing of the kind, then the class. Without them the screen writes a letter. */
function pictureOf({ portrait, art, figure }: Token, images: Pictures): Pick<FaceView, 'image' | 'art'> {
  const image = portrait ? images.get(portrait) : undefined, drawing = art ?? (figure?.emblem && 'badge:' + figure.emblem);
  return { ...(image && { image }), ...(drawing && { art: drawing }) };
}

export function faceOf(token: Token, images: Pictures): FaceView {
  return { id: token.id, ...nameOf(token), color: token.color, ...pictureOf(token, images), fate: fateOf(token), side: sideOf(token) };
}

const wounds = { whole: msg('Цел'), wounded: msg('Ранен'), defeated: msg('Повержен') };
export function healthOf(view: View, token: Token): Health | undefined {
  // Of the others the hits of an own companion alone are sent.
  if (isMaster(view) || token.id === view.self || token.health && token.master && token.master.id === view.self) {
    // Zero of an unknown maximum comes from an old save and means nothing.
    if (!token.health?.max) return;
    const { current, max, temp } = token.health;
    return { kind: 'exact', current, max, ...(temp && { temp }) };
  }
  const hp = token.kind === 'mob' ? token.enemy?.hp : undefined;
  switch (hp?.mode) {
    case 'bar': return { kind: 'share', share: hp.percent / 100 };
    case 'exact': return { kind: 'exact', current: hp.current, max: hp.max };
    case 'status': return { kind: 'words', text: wounds[hp.value] };
    default: return;
  }
}

/** The owner and the GM know the effects, everybody else only the states. Zero hit points are not listed: fateOf shows them. */
const heldBy = (token: Token): Condition[] => token.effects ? statesOf(marked(token))
  : (token.states ?? []).filter(id => id !== senseless || !['down', 'stable'].includes(fateOf(token)));

export function marksOf(token: Token): { art: string; title: string }[] {
  const states = heldBy(token);
  const tired = token.effects ? exhaustionLevel(token.effects, token.id) : 0;
  return [
    ...stateNames.flatMap(([id, title]) => states.includes(id) ? [{ art: 'condition:' + id, title }] : []),
    // Of somebody else only the state is known, not how deep it is.
    ...(tired ? [{ art: 'condition:exhaustion', title: msg`Истощение ${tired}` }] : token.exhausted ? [{ art: 'condition:exhaustion', title: msg('Истощение') }] : []),
  ];
}

/** What a hero has switched on himself, next to the states. Like any other effect of a hero it is known to the owner and the GM. */
export const switchedOf = (view: View, token: Token): MarkView[] => [
  ...(view.heroCards?.[token.id]?.effectLabels ?? []).flatMap(({ name, detail, art, mark }) => mark && art ? [{ art, name, ...(detail && { detail }) }] : []),
];

function spellMarks(view: View, token: Token, onMap = false): MarkView[] {
  const master = isMaster(view);
  // Of somebody else only what the party has laid. A state it brings has a sign of its own.
  if (!master && token.id !== view.self) return (token.laid ?? []).flatMap(e => e.conditions.length || !hasOwnSign(e) ? [] : [{ art: markArt(e.art), name: e.name, detail: effectDetail(view, e) }]);
  const result: MarkView[] = [], shown = new Map<string, MarkView>();
  for (const { main, focus } of applications(token.effects ?? [])) {
    // The GM's queue already has a separate sign of concentration.
    // A part of the same spell has no sign of its own next to it: «Мерцание» и «Эфирный план».
    if (token.effects!.some(e => e !== main && e.on === main.on && main.key.startsWith(e.key + ':'))) continue;
    // What only holds a called creature here says nothing: whose it is one sees by its master, and by the end it is gone.
    if (main.key === token.master?.rule && !main.conditions.length && !main.mods.length && !main.signs?.length) continue;
    if (!hasOwnSign(main) || (master && focus && !onMap) || (!master && main.hide === 'gm')) continue;
    const detail = [focus && msg('Концентрация'), effectDetail(view, main)].filter(Boolean).join(' · ');
    // Two parts of one spell from one hand are one sign: «Слизистая погибель» and the stunning it brings. Every term stays in the words.
    const key = [main.art, main.name, main.from].join('|'), same = shown.get(key), mark = same ?? { art: markArt(main.art), name: main.name, detail };
    if (same) same.detail = [...new Set([same.detail, detail])].join(' / ');
    else result.push(mark);
    shown.set(key, mark);
  }
  return result;
}

const down = 'condition:prone';
/** A state that a spell with the same drawing has already told of has no second sign beside it: «Опутан» and «Опутан паутиной». */
const bareStates = (token: Token, spells: readonly MarkView[]) => marksOf(token).filter(({ art }) => !spells.some(mark => mark.art === art));

const armorOf = (view: View, token: Token) =>
  isMaster(view) ? token.stats?.ac ?? view.heroCards?.[token.id]?.ac : token.enemy?.ac;

/** What only the GM keeps an eye on. */
function duties(view: View, token: Token): Partial<UnitView> {
  if (!isMaster(view)) return {};
  const { effects = [], id } = token, hold = concentrationOf(effects, id), question = view.prompts?.find(p => p.to === id);
  return {
    ...(hold && { concentration: { art: hold.art, name: hold.name, detail: effectDetail(view, hold) } }),
    ...(token.actions?.reaction && { reaction: 'spent' }),
    ...(token.hidden && { hidden: true }),
    // Before the fight it is only a mark of the GM, the effect comes with the first turn.
    ...((effects.some(e => e.key === 'surprised') || view.initiativeCall?.surprised?.includes(id)) && { surprised: true }),
    ...(question && { waiting: msg`Ждём ответа: ${question.label}` }),
  };
}

export function unitOf(view: View, token: Token, images: Pictures): UnitView {
  // Everybody is told whose phone is silent. A short break is not in the list, and without a phone there is no entry.
  const silent = view.links?.some(link => link.id === token.id && !link.on);
  const health = healthOf(view, token), ac = armorOf(view, token);
  const spells = spellMarks(view, token), marks = [...bareStates(token, spells).map(({ art, title }) => ({ art, name: title })), ...switchedOf(view, token), ...spells];
  return {
    ...faceOf(token, images), ...(health && { health }), ...(ac != null && { ac }),
    ...(marks.length && { marks }), ...duties(view, token),
    ...(silent && { offline: msg('Нет связи') }),
  };
}

/** Two in one place stand across from each other, each a bit wider than half of it: any larger, their rings and bars would touch. */
const paired = .58;
/** Where a figure is drawn. Several in one place never cover each other: a swarm in the space of a hero, SRD 5.1 «Swarm», and whoever
 * has died there. The place is the same on every screen that knows the same figures. A lone tiny one stands in the middle of its cell. */
function placeOf(view: View, token: Token): { at: Spot; span: number } {
  const { x, y } = token, tiny = (t: Token) => sizeOf(t) === 'tiny', own = tiny(token) ? .5 : span(token), room = span(token);
  const mates = onField(view).filter(t => t.x === x && t.y === y && span(t) === room), n = mates.findIndex(t => t.id === token.id);
  if (mates.length < 2 || n < 0) return { at: { x: x + (room - own) / 2, y: y + (room - own) / 2 }, span: own };
  if (mates.length === 2 && !mates.every(tiny)) {
    const size = Math.min(own, paired * room);
    return { at: { x: x + n * (room - size), y: y + n * (room - size) }, span: size };
  }
  const row = Math.ceil(Math.sqrt(mates.length)), size = room / row;
  return { at: { x: x + n % row * size, y: y + Math.floor(n / row) * size }, span: size };
}

export function tokenView(view: View, token: Token, images: Pictures, more?: Partial<TokenView>): TokenView {
  const health = healthOf(view, token), prone = heldBy(token).includes(lying);
  // Lying has a sign of its own on the map.
  const spells = spellMarks(view, token, true).filter(mark => mark.art !== down);
  const states = [...bareStates(token, spells).filter(mark => mark.art !== down), ...switchedOf(view, token).map(({ art, name }) => ({ art, title: name })),
    ...spells.map(({ art, name, detail }) => ({ art, title: [name, detail].filter(Boolean).join(' · ') }))];
  // Only the owner is told about it, and only about oneself.
  const found = sensedSign(view, token.id);
  if (found) states.push(found);
  const statuses = token.sneaking ? [...states, { art: 'feature:base:hide', title: msg('Скрыт') }] : states;
  // Zero is where every figure looks until somebody turns it.
  const facing = token.figure?.facing;
  return {
    ...faceOf(token, images), side: sideOf(token), ...placeOf(view, token), ...(facing && { facing }), ...(health && { health }),
    ...(prone && { prone }), ...(token.hidden && { hidden: true }), ...(token.id === view.turn && { active: true }),
    ...(token.id === view.self && { mine: true }), ...(statuses.length && { statuses }), ...more,
  };
}

const fitting: ReadonlySet<TokenMark | undefined> = new Set<TokenMark>(['target', 'harmed', 'possible', 'locked', 'spared']);
/** Whoever is meant in the cell. While something is aimed it is whoever the marks call a target, and not the one who strikes from the same
 * space, then whoever it is meant for but does not reach. Of equal ones it is the figure under the pointer (hit), then a living one, then
 * the nearest: a browser stretches a tap to the nearest button, so hit may also stand in another cell. */
export function figureIn(standing: readonly Token[], pieces: readonly TokenView[], cell: Cell, p: Spot, hit?: string, aiming = true): string | undefined {
  const drawn = new Map(pieces.map(t => [t.id, t]));
  const here = standing.flatMap(t => {
    const piece = drawn.get(t.id), half = (piece?.span ?? 1) / 2;
    if (!piece || !contains(t, cell)) return [];
    const { mark, fate, at } = piece, rank = !aiming ? 0 : fitting.has(mark) ? 0 : mark === 'far' ? 1 : 2;
    return [{ id: t.id, order: [rank, +(t.id !== hit), +(fate === 'dead'), Math.hypot(at.x + half - p.x, at.y + half - p.y)] }];
  });
  return here.sort((a, b) => a.order.reduce((was, n, i) => was || n - b.order[i]!, 0))[0]?.id;
}

/** Before the fight the GM sees everybody in the order of the results so far. Nobody else is told them. */
function orderOf(view: View): { order: readonly string[]; scores?: Record<string, number> } {
  if (view.initiative) return view.initiative;
  const call = isMaster(view) ? view.initiativeCall : undefined;
  if (!call) return { order: [] };
  const present = view.tokens.filter(t => !t.defeated && !view.aside?.includes(t.id)), heroes = new Set(present.filter(t => t.kind === 'hero').map(t => t.id));
  const scores = Object.fromEntries(Object.entries(call.entries).map(([id, { total }]) => [id, total]));
  return { scores, order: sortInitiative(present.map(t => t.id), scores, id => ({ dex: call.dex?.[id] ?? 10, hero: heroes.has(id) })) };
}

export function seatsOf(view: View, images: Pictures, more?: (id: string) => Partial<SeatView>): SeatView[] {
  const { order, scores } = orderOf(view), tokens = new Map(view.tokens.map(t => [t.id, t]));
  // Whoever already lay there when the others rolled is not in this fight. Nobody has numbers in one begun without the rolls.
  const lay = ({ id, defeated }: Token) => !!defeated && Object.keys(scores ?? {}).length > 0 && scores![id] === undefined;
  const seats = order.flatMap((id): SeatView[] => {
    const token = tokens.get(id);
    return token && !(isMaster(view) && lay(token)) ? [{
      ...unitOf(view, token, images), ...(id === view.turn && { now: true }), ...(token.exiled && { gone: msg('нет на поле') }),
      ...(isMaster(view) && { initiative: scores?.[id] ?? null }), ...more?.(id),
    }] : [];
  });
  // Whose neighbour the unseen creature is in the queue would already be a hint.
  return view.initiative && view.masterTurn ? [{ id: 'master', kind: 'master', name: '', color: '', now: true }, ...seats] : seats;
}

export const lairSeat = 'lair';
/** The lair acts on count 20, after everybody who has as much: a row of its own, for the GM alone. */
export function withLair({ initiative, lairRow }: View, seats: SeatView[]): SeatView[] {
  if (!initiative || !lairRow) return seats;
  const later = new Set(initiative.order.slice(lairRow.place)), at = seats.findIndex(({ id }) => later.has(id));
  return seats.toSpliced(at < 0 ? seats.length : at, 0, { id: lairSeat, kind: 'lair', name: msg('Логово'), color: 'var(--mobile-gold)', ...(lairRow.now && { now: true }) });
}

/** Nobody fights: the group first, then whoever else stands on the map. A hero off the map is still one of the group, one put aside is not. */
export const partyOf = (view: View, images: Pictures, more?: (id: string) => Partial<SeatView>): SeatView[] =>
  [...view.tokens.filter(t => t.kind === 'hero' && !view.aside?.includes(t.id)), ...view.tokens.filter(t => t.kind !== 'hero' && !t.away)].map(token => ({ ...unitOf(view, token, images), ...more?.(token.id) }));

/** The middle of a figure, in cells. */
export const spot = (token: Token): Spot => ({ x: token.x + span(token) / 2, y: token.y + span(token) / 2 });

/** Whoever has seen how a disguised spell was cast knows the place, the rest do not: the GM sees both. His own creatures he remembers himself. */
export function secretText({ tokens }: Pick<View, 'tokens'>, known: readonly string[] = []): string {
  const heroes = tokens.filter(t => t.kind === 'hero' && !t.away), knowing = heroes.filter(t => known.includes(t.id)), names = knowing.map(t => t.name).join(', ');
  if (names && knowing.length === heroes.length) return msg('Герои знают');
  return names ? msg`Скрыто от игроков, кроме: ${names}` : msg('Скрыто от игроков');
}

/** The places on the field. A zone and a wall cover cells, a thing stands on its own. picked: the one the GM has chosen. */
export function placesOf(view: View, picked?: string): { patches: PatchView[]; things: ThingView[] } {
  const patches: PatchView[] = [], things: ThingView[] = [], spots: Spot[] = [];
  const standing = onField(view).filter(t => fateOf(t) !== 'dead');
  for (const { uid: id, kind, name, art, at, width = 1, cells, heavy, dark, secret, known, from, burning } of view.field ?? []) {
    const common = { id, name, art, ...(secret && { secret: secretText(view, known) }), ...(id === picked && { picked: true }) };
    if (kind === 'thing') {
      const owner = view.tokens.find(t => t.id === from), shared = cells.some(cell => standing.some(t => contains(t, cell)));
      things.push({ ...common, at, color: owner?.color ?? 'var(--ui-side-neutral)', ...(width > 1 && { width }), ...(shared && { shared }) });
    } else if (cells.length) {
      // The view does not name the damage, its drawing does. Without one the patch keeps a quiet colour.
      const type = /^damage:(\w+)$/.exec(art)?.[1], spot = patchSpot(cells, spots);
      spots.push(spot);
      patches.push({ ...common, cells, spot, ...(type && { color: damageColor(type) }), ...(heavy && { heavy }), ...(dark && { dark }) });
      if (burning?.length) {
        const fire = patchSpot(burning, spots);
        spots.push(fire);
        patches.push({ ...common, id: id + '-fire', name: msg`Горит: ${name}`, art: 'damage:fire', cells: burning, spot: fire, color: damageColor('fire') });
      }
    }
  }
  // «Изгнание», «Лабиринт»: the shadow in the cell where the figure will stand again. Whoever sees the spell sees its drawing.
  for (const token of view.tokens) if (token.exiled) {
    const why = [...token.laid ?? [], ...token.effects ?? []].find(e => e.away), width = span(token);
    things.push({ id: token.id, name: msg`Вернётся сюда: ${token.name}`, art: why?.art ?? token.art ?? 'condition:incapacitated', at: { x: token.x, y: token.y }, color: token.color,
      ghost: true, ...(width > 1 && { width }) });
  }
  return { patches, things };
}

/** All that is open about a creature. Thirty goblins come with one card between them. */
export function studyWhole({ studies }: Pick<View, 'studies'>, id: string): Study | undefined {
  const own = studies?.[id], twin = own?.like === undefined ? undefined : studies![own.like];
  if (!own || !twin) return own;
  const { defence, guard, stats, acts, traits, body } = twin;
  return { ...own, defence, guard, stats, acts, traits, body };
}
