import { ownNumbers, saveBonus } from '@garizs/dnd-core/creature';
import { damageId } from '@garizs/dnd-core/damageTypes';
import { skills } from '@garizs/dnd-core/data/skills';
import type { Ability, CreatureType, Mechanic, Skill } from '@garizs/dnd-core/mechanic';
import { loreSkills, reveals, studyDc, woundOf } from '@garizs/dnd-core/study';
import type { CombatEvent } from '@vtt/shared/table/combat-result.ts';
import { studyPart, type Study, type StudyAct, type StudyBody, type StudyPart, type StudyWay } from '@vtt/shared/table/field.ts';
import { abilityShort } from '@vtt/shared/table/place-text.ts';
import type { Token, View, Command } from '@vtt/shared/table/protocol.ts';
import { sideOf } from '@vtt/shared/table/footprint.ts';
import { exactHealth } from '@vtt/shared/table/reveal.ts';
import { checkBonus } from '@garizs/dnd-core/creature';
import { creature } from '@garizs/dnd-core/data/creatures';
import { bookCreatures, type BookCreature } from '@garizs/dnd-core/book';
import { damageTypes } from '@garizs/dnd-core/items';
import { dossierOf } from './mob-record.ts';
import { srdDossier } from './srd/dossier.ts';
import { hushedCard, spokenName, kindTold, lessonsAbout, spokenLine } from './guise.ts';
import type { Campaign, Scene } from './locations.ts';
import type { Handlers } from './modules.ts';
import { traitsOf } from './srd/catalog.ts';
import { creatureCards, creatureTypeNames } from '@garizs/dnd-core/data/creatureCards';
import type { Audience } from './vision.ts';

/* What the group knows about its enemies. The rules of a roll are in study.ts of Core. Here the knowledge is kept,
 * a kind at a time, and everything the table can tell about a mob is put together in one place. */

const rows = new Map(bookCreatures.map(m => [m.id, m]));
const monsterFor = (t: Token) => t.stats?.creature?.srd ? rows.get(t.stats.creature.srd) : undefined;
const recordFor = (t: Token) => t.record ?? (t.stats?.creature?.srd ? creature(t.stats.creature.srd) : undefined);
const printedDossier = (t: Token, mob?: BookCreature) => t.record ? dossierOf(t.record) : mob && srdDossier(mob.id);
function creatureType(token: Token) {
  const type = token.stats?.creature?.type.trim().toLowerCase();
  return type ? Object.keys(creatureTypeNames).find(k => type === k || creatureTypeNames[k]!.toLowerCase() === type)
    : token.record?.type ?? monsterFor(token)?.type;
}

const printedNames = ({ id, attacks }: BookCreature, index: number) => [attacks[index]?.name, ...creatureCards[id]?.attacks[index]?.slice(1) ?? []]
  .filter(name => name !== undefined);
/** «Секира (только в облике гуманоида…)»: the players would learn whom they are fighting. A name of the GM's own stays as it is. */
export const spoken = (monster: BookCreature, name: string) =>
  monster.attacks.some((_, i) => printedNames(monster, i).includes(name)) ? name.replace(/ \([^)]*\)$/, '') : name;
/** The same for the attacks the GM shows to the players: «в облике волка» says it as well, and so does a word for its kind. */
export function spokenStats(token: Token): Token['stats'] {
  const { stats } = token, monster = monsterFor(token), creature = stats?.creature;
  return creature ? { ...stats, creature: { ...creature,
    attacks: creature.attacks.map(one => ({ ...one, name: spokenName(token, monster ? spoken(monster, one.name) : one.name) })) } } : stats;
}

const abilities: readonly Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
/** For the journal of the GM. */
const words: Record<StudyPart, string> = { ac: 'КД', hp: 'хиты', wound: 'раны', defence: 'защита', stats: 'характеристики',
  acts: 'действия', traits: 'особенности', mood: 'намерение' };

/** TCE RU p. 148. Every swarm of the SRD is one of beasts. A type of the GM's own is known to no skill. */
function loreType(token: Token): CreatureType | undefined {
  const type = recordFor(token)?.type ?? creatureType(token), known = type === 'swarm' ? 'beast' : type;
  return known && Object.hasOwn(loreSkills, known) ? known as CreatureType : undefined;
}
/** How this hero can learn about this creature: of several skills the best one. */
function waysOf(campaign: Campaign, hero: Token, target: Token): Study['ways'] {
  const own = campaign.sheets?.[hero.id]?.profile.skills;
  // Which skill knows of it would name its kind. While that is a secret the hero takes it for one of the people.
  const type = kindTold(target) ? loreType(target) : 'humanoid';
  const way = (key: StudyWay, skill: Skill) => ({ key, skill, bonus: own?.[skill] ?? 0 });
  const lore = type && loreSkills[type].map(skill => way('lore', skill)).reduce((best, one) => one.bonus > best.bonus ? one : best);
  return [...lore ? [lore] : [], way('perception', 'perception'), way('insight', 'insight')];
}

type Card = Pick<Study, 'stats' | 'acts' | 'traits'>;
/** Of an act only what the creature does, never what is left of it. */
const actOf = ({ id, name, art, target, check, outcome, spell, lasts }: Mechanic): StudyAct => ({ id, name, art, target, check, outcome, spell, lasts });
/** The heavy part of a card, the same for every creature with these numbers. Nothing here depends on the figure itself. */
function cardOf(token: Token): Card {
  const monster = monsterFor(token), printed = printedDossier(token, monster), features = token.dossier?.features, mine = token.record?.traits ?? [];
  const card = monster && creatureCards[monster.id]?.text, acts = recordFor(token)?.acts.filter(act => !act.id.startsWith('base:')).map(actOf);
  const record = recordFor(token), stats = record && abilities.map(ability => ({ label: abilityShort[ability], score: record.scores[ability], save: saveBonus(record, ability) }));
  // What the GM has written over a printed card counts instead of it.
  const own = !card && !token.record || (token.dossier && (features || '') !== (printed?.features || ''));
  return { ...(stats && { stats }), ...((record || acts?.length) && { acts: acts ?? [] }),
    ...(!own ? { traits: card ? traitsOf(card) : mine.map(({ name, text = '' }) => ({ name, text })) } : features ? { traits: [{ name: features }] } : card ? { traits: [] } : {}) };
}
/** «Укусы (половина стаи)»: the blow itself is told without it. */
function spokenCard(token: Token, card: Card): Card {
  const monster = monsterFor(token);
  return monster && card.acts ? { ...card, acts: card.acts.map(act => ({ ...act, name: spoken(monster, act.name) })) } : card;
}
/** For the GM: what the record says beside the card. An attack the GM has taken away from the figure leaves its multiattack too. */
function bodyOf(token: Token, { acts = [] }: Card): StudyBody | undefined {
  const record = recordFor(token);
  if (!record) return;
  const { senses, passive, skills, languages } = record;
  const multi = record.multi?.map(way => way.filter(({ id }) => acts.some(act => act.id === id))).filter(way => way.length);
  return { senses, passive, skills, ...(languages && { languages }), ...(multi?.length && { multi }) };
}
/** The same card without Bonus.own, wherever a check stands in it: the players see an open number, not that the GM has made it up. */
const unmarked = (card: Card): Card => JSON.parse(JSON.stringify(card, (key, value: unknown) => key === 'own' && value === true ? undefined : value));

const defenceWords = { 'Сопротивление': 'resist', 'Иммунитет к урону': 'immune', 'Уязвимость': 'weak' } as const;
/** PHB RU p. 197. The badges carry what holds always, the words all the rest: «от немагических атак», states, the GM's own text. */
function defenceOf(token: Token): Pick<Study, 'defence' | 'guard'> {
  const monster = monsterFor(token);
  const defence = (recordFor(token)?.mods ?? []).flatMap(m => 'damage' in m && 'how' in m && !m.from
    ? (m.damage === 'all' ? damageTypes : m.damage).map(type => ({ type, how: m.how })) : []);
  const text = token.dossier ? token.dossier.defenses : printedDossier(token, monster)?.defenses;
  const guard = text?.split(' · ').filter(part => {
    const [, title, list] = /^(.+?) — (.+)$/.exec(part) ?? [], how = title && Object.hasOwn(defenceWords, title) && defenceWords[title as keyof typeof defenceWords];
    return !how || !list!.split(', ').every(word => defence.some(one => one.how === how && one.type === damageId(word)));
  }).join(' · ');
  return monster || token.record || text || defence.length ? { defence, ...(guard && { guard }) } : {};
}

/** Figures of one mob share one record, so its number in this process tells them from others. */
const numbers = new WeakMap<object, number>();
let last = 0;
function numberOf(record: object) {
  const known = numbers.get(record) ?? ++last;
  numbers.set(record, known);
  return known;
}

const everything: ReadonlySet<StudyPart> = new Set(studyPart.options);
/** What the group has learnt about the kind, and what the GM has shown on this figure by hand. */
function openOf(campaign: Campaign, token: Token): Set<StudyPart> {
  const { ac, defenses, attacks, features, health } = token.reveal ?? {};
  return new Set([...lessonsAbout(token).flatMap(key => campaign.known?.[key] ?? []), ...ac ? ['ac' as const] : [], ...defenses ? ['defence' as const] : [], ...attacks ? ['acts' as const] : [],
    ...features ? ['traits' as const] : [], ...health === 'exact' ? ['hp' as const] : health === 'bar' ? ['wound' as const] : []]);
}
/** Every number the table has about this mob, and the names of the parts it has nothing for. */
function tellOf(token: Token, card: Card) {
  const { stats, health, defeated, movement } = token, hp = exactHealth(health);
  const parts = {
    ...(stats?.ac != null && { ac: stats.ac }), ...(hp && { hp: { current: hp.current, max: hp.max } }),
    ...(defeated ? { wound: 'down' as const } : hp && { wound: woundOf(hp.current, hp.max) }),
    ...defenceOf(token), ...card,
  };
  return { ...parts, speed: movement?.speed, none: everythingOf.filter(part => parts[part] === undefined) };
}
const everythingOf = studyPart.options.filter(part => part !== 'mood');
const heavy = ['defence', 'guard', 'stats', 'acts', 'traits', 'body'] as const;
const sections: ReadonlySet<StudyPart> = new Set(['defence', 'stats', 'acts', 'traits']);

/** A creature called up in a fight has a figure only, its kind is known to the engine: the numbers of the book are read by it. */
function calledUp(scene: Scene, token: Token): Token {
  const record = token.master && !token.record && !token.stats?.creature ? creature(scene.engine?.actors[token.id]?.species?.split(':').at(-1) ?? '') : undefined;
  return record ? { ...token, record } : token;
}

/** What this seat knows about every mob it can see. The GM knows everything and has nothing to roll. Thirty goblins are told once. */
export function view(campaign: Campaign, scene: Scene, seat: Audience, visible: ReadonlySet<string>): Partial<View> {
  if (seat.role === 'display') return {};
  const gm = seat.role === 'gm', hero = seat.role === 'play' ? scene.tokens.find(t => t.id === seat.id) : undefined;
  const cards = new Map<string, Card>(), told = new Map<string, string>(), studies: Record<string, Study> = {}, moods: Record<string, number> = {};
  // The GM arranges a wave before it comes, and looks at its mobs like at those on the map.
  for (const stood of gm ? [...scene.tokens, ...(scene.waves ?? []).flatMap(w => w.tokens)] : scene.tokens) {
    if (stood.kind !== 'mob' || !gm && !visible.has(stood.id)) continue;
    const own = !!hero && stood.master?.id === hero.id && !stood.master.loose && sideOf(stood) === 'party', token = gm || own ? calledUp(scene, stood) : stood;
    const { stats, dossier, reveal, mood, moodTo } = token, named = gm || kindTold(token), same = JSON.stringify([named, stats, dossier, token.origin?.look?.name, token.record && numberOf(token.record)]);
    const card = cards.get(same) ?? (gm ? cardOf(token) : unmarked(named ? cardOf(token) : hushedCard(spokenCard(token, cardOf(token)), token))), open = gm || own ? everything : openOf(campaign, token);
    cards.set(same, card);
    // An effect the GM keeps back must not show in the defences either.
    const { none, speed, guard, ...parts } = tellOf(gm ? token : { ...token, effects: token.effects?.filter(e => e.hide !== 'gm') }, card);
    const type = creatureType(token), kind = named && type ? creatureTypeNames[type] : undefined;
    // A number that is not written down yet looks closed like any other: the GM filling it in must not show. A section has nothing to lock.
    const blank = none.filter(part => open.has(part) || sections.has(part));
    // Своего призванного зверя хозяин ведёт сам: изучать нечего.
    const study: Study = { ways: hero && !own ? waysOf(campaign, hero, token) : [], ...(kind && { kind }), ...(mood && { mood }), ...(blank.length && { none: blank }), ...(gm && token.record?.own && { own: ownNumbers(token.record) }) };
    for (const part of everythingOf) if (open.has(part) && parts[part] !== undefined) Object.assign(study, { [part]: parts[part] });
    if (open.has('defence') && guard) study.guard = gm ? guard : spokenLine(token, guard);
    const body = gm && bodyOf(token, card);
    if (body) study.body = body;
    if (speed !== undefined && (open.has('stats') || reveal?.speeds)) study.speed = speed;
    // «Ранен» of the old card does not say how badly.
    if (!study.wound && reveal?.health === 'status' && parts.wound) study.wound = parts.wound === 'bad' || parts.wound === 'barely' ? 'hurt' : parts.wound;
    const whole = Object.fromEntries(heavy.flatMap(part => study[part] === undefined ? [] : [[part, study[part]]]));
    // A creature whose kind is a secret is not told to be like one that has it.
    const text = JSON.stringify([named, whole]), first = Object.keys(whole).length ? told.get(text) : undefined;
    if (first) {
      for (const part of heavy) delete study[part];
      study.like = first;
    } else told.set(text, token.id);
    studies[token.id] = study;
    if (mood && hero && moodTo?.heroes.includes(hero.id)) moods[token.id] = moodTo.at;
  }
  return { ...(Object.keys(studies).length && { studies }), ...(Object.keys(moods).length && { moods }) };
}

type Look = Extract<Command, { type: 'study' }>;
export function studyPlan(campaign: Campaign, hero: Token, target: Token, way: StudyWay) {
  const skill = waysOf(campaign, hero, target).find(t => t.key === way)?.skill;
  if (!skill) return;
  const c = recordFor(target);
  return { skill, dc: studyDc(way, { cr: c?.cr, cha: c && checkBonus(c, 'cha') }) };
}

export const handlers: Handlers = {
  /** The whole list for one kind. An empty one is forgotten knowledge. */
  known({ kind, parts }, { campaign }) {
    if (parts.includes('mood')) return 'invalid';
    const { [kind]: was, ...rest } = campaign.known ?? {}, list = studyPart.options.filter(part => parts.includes(part));
    if (list.length) campaign.known = { ...rest, [kind]: list };
    else if (Object.keys(rest).length) campaign.known = rest;
    else delete campaign.known;
  },
  mood({ text }, { scene, token }) {
    if (token?.kind !== 'mob') return 'access';
    const heroes = token.mood ? undefined : token.moodTo?.heroes;
    if (text) token.mood = text;
    else delete token.mood;
    if (text && heroes?.length) token.moodTo = { at: Date.now(), heroes };
    else delete token.moodTo;
  },
};

/** What a hero has learnt without a check: «Охотничьи чувства», XGE RU, с. 55. False: it has been open already, or nobody has written it down. */
export function openLesson(campaign: Campaign, target: Token, part: Exclude<StudyPart, 'mood'>): boolean {
  if (target.kind !== 'mob') return false;
  const [kind] = lessonsAbout(target) as [string], had = campaign.known?.[kind] ?? [], fresh = !openOf(campaign, target).has(part);
  if (!had.includes(part)) campaign.known = { ...campaign.known, [kind]: studyPart.options.filter(one => had.includes(one) || one === part) };
  return fresh && !tellOf(target, cardOf(target)).none.includes(part);
}

/** The dice have fallen. Only the GM learns how hard it was, everybody else sees what has been opened. */
export function studied(campaign: Campaign, scene: Scene, cmd: Look, event: CombatEvent, notes: string[]) {
  const { id: to, way } = cmd, hero = scene.tokens.find(t => t.id === to), target = scene.tokens.find(t => t.id === cmd.target);
  const row = event.results.find(r => r.id === to), roll = row?.check;
  if (!target || !hero || !row || !roll) return;
  const plan = studyPlan(campaign, hero, target, way);
  if (!plan) return;
  const { dc, skill } = plan, label = skills[skill].name;
  const passed = roll.total >= dc, [kind] = lessonsAbout(target) as [string], opened: StudyPart[] = [];
  if (way === 'insight') {
    if (passed) {
      opened.push('mood');
      // One card for the GM, however many have asked, and one answer for all of them.
      const previous = target.mood ? [] : target.moodTo?.heroes ?? [];
      delete target.mood;
      target.moodTo = { at: Date.now(), heroes: [...new Set([...previous, to])] };
    }
  } else {
    const parts = reveals(way, roll.total, dc), had = campaign.known?.[kind] ?? [], open = openOf(campaign, target);
    const { none } = tellOf(target, cardOf(target));
    if (parts.some(part => !had.includes(part))) campaign.known = { ...campaign.known, [kind]: studyPart.options.filter(part => had.includes(part) || parts.includes(part as never)) };
    // What the table itself has no number for is not news.
    opened.push(...parts.filter(part => !open.has(part) && !none.includes(part)));
  }
  notes.push([scene.tokens.find(t => t.id === to)!.name + ': ' + label, roll.total + ' против ' + dc + ((roll.kind === 'physical' || roll.kind === 'digital' && roll.by) ? ' вручную' : ''),
    !passed ? 'провал' : opened.length ? 'открыто: ' + opened.map(part => words[part]).join(', ') : 'ничего нового'].join(', '));
  Object.assign(row, { id: target.id, dc, passed, opened });
  event.label = label;
}
