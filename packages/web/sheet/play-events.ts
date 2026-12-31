import { concentrationOf } from '@garizs/dnd-core/active';
import { abilityShort } from '@garizs/dnd-core/derive';
import type { RollView } from '@garizs/dnd-ui/model';
import type { FieldFx, PastRoll, PastSign, PromptAnswer, Question } from '@garizs/dnd-ui/play';
import type { CombatEvent, CombatRoll } from '../../shared/src/table/combat-result.ts';
import type { OwnAnswer, Prompt } from '../../shared/src/table/prompts.ts';
import { fallen } from '../../shared/src/table/movement-speed.ts';
import type { View } from '../../shared/src/table/protocol.ts';
import { testId } from '../../shared/src/table/test-ids.ts';
import { faceOf, fateOf, saveDue, type Pictures } from '../src/table/battle-model.ts';
import { cardArt, refArt } from '../src/table/battle.ts';
import { damageName } from '../src/table/damage-type.ts';
import { heroOf } from '../src/table/hero-walk.ts';
import { msg } from '../src/table/i18n.ts';
import { answerWith, besides, holds, leaving, momentOf, namedChoice, priceOf, refusal, saves, title } from '../src/table/prompt-words.ts';
import { dieMs as die, facesOf, type Face } from '../src/table/roll-faces.ts';
import { decoyWord, dispelWord, freedWord, revivedWord, uiLabels, wonWord } from '../src/table/ui-labels.ts';

/* What has happened and what the table asks, in the terms of the battle screen. The server has already
 * decided what this player may know: what has not come is not drawn, and nothing is worked out here. */

type Row = CombatEvent['results'][number];
type Outcome = keyof typeof uiLabels.outcome;
type Sign = FieldFx extends infer F ? F extends FieldFx ? Omit<F, 'id' | 'delay'> : never : never;
/** Signs over the figures by figure, each with its delay from the beginning, and the roll of the plate. */
export type Played = { fx: ReadonlyMap<string, FieldFx[]>; roll?: RollView; until: number };

/** Milliseconds, a little longer than the animations of RolledDice and FieldEffect. */
const stagger = 45, shownDice = 12, stampLife = 1400, numberLife = 2000;
/** The word goes away before the damage takes its place. Several strikes come one after another, saves and healing at once. The last thing stays for a while. */
const word = stampLife, apart = 1000, reading = 1700, settled = 600, plateLife = 3000;
const fall = (faces: readonly unknown[] = []) => faces.length ? die + stagger * (Math.min(faces.length, shownDice) - 1) : 0;

/** How long a sign stays by itself. Dice lie until the end of the action. */
const lifeOf = ({ kind }: FieldFx) => kind === 'stamp' ? stampLife : kind === 'number' ? numberLife : Infinity;

/** Own dice lie on the table already, so nothing falls on the screen. */
const thrown = (roll?: CombatRoll) => roll?.kind === 'physical' || roll?.kind === 'digital' && roll.by === 'hand';
const byPlayer = () => ({ physical: true, note: msg('Свои кубики') });
/** How long the dice of a plate are in the air. */
const flight = (roll?: RollView) => roll?.physical ? 0 : fall(roll?.faces);

const local = (formula: string) => formula.replaceAll('d', msg('к'));
const words = (formula: string, faces: readonly Face[]) => faces.length ? local(formula) + ': ' + faces.map(face => face.v).join(', ') : '';

function checkView(label: string, roll: CombatRoll, contextKind: 'attack' | 'save' | 'check', outcome?: Outcome, word?: string): RollView {
  const faces = facesOf(roll), natural = roll.kind === 'digital' || roll.kind === 'physical' ? roll.natural : undefined;
  return {
    label, total: roll.total, contextKind, dice: roll.kind === 'digital' ? words(roll.formula, faces) : '',
    parts: natural === undefined ? [] : [{ label: msg('к20'), value: natural }], ...(faces.length && { faces }),
    ...((outcome || word) && { verdict: outcome ? uiLabels.outcome[outcome] : word }), ...(outcome === 'crit' && { crit: true }), ...(natural === 1 && { fumble: true }),
    ...(roll.kind === 'digital' && roll.again && { note: msg`${roll.again}: новая кость` }), ...(thrown(roll) && byPlayer()),
  };
}

/** PHB 2014 p. 198: the former temporary hit points are no fewer and stay. */
const keptWord = (kept: number) => msg`Остаётся ${kept}`;
type Effect = { total: CombatRoll; parts?: Row['damageParts']; type?: string; gives?: 'heal' | 'temp'; kept?: number };
function effectView(label: string, { total: roll, parts = [], type, gives, kept }: Effect): RollView {
  const many = parts.length > 1 ? parts : undefined;
  const faces = many ? many.flatMap(part => facesOf(part.roll, part.type)) : facesOf(roll, type);
  const formula = roll.kind === 'digital' ? local(roll.formula) : undefined;
  return {
    label, total: roll.total, parts: [], dice: roll.kind === 'digital' ? words(roll.formula, faces) : '', effectKind: gives ?? 'damage',
    ...(faces.length && { faces }), ...(formula && { formula }), ...(type && { damageType: type }), ...(thrown(roll) && byPlayer()),
    ...(kept !== undefined && { verdict: keptWord(kept) }),
    ...(many && { groups: many.map(part => ({ label: damageName(part.type), type: part.type, count: facesOf(part.roll).length, total: part.roll.total,
      ...(part.roll.kind === 'digital' && { formula: local(part.roll.formula) }) })) }),
  };
}

const outcomeOf = ({ hit, critical }: Row): Outcome | undefined => hit === undefined ? undefined : !hit ? 'miss' : critical ? 'crit' : 'hit';
const savedAs = (saved?: boolean): Outcome | undefined => saved === undefined ? undefined : saved ? 'ok' : 'fail';
/** What the study of an enemy has given besides the parts that open by themselves. The intention is named by the GM, and that takes a while. */
const learned = ({ opened }: Row) => !opened ? undefined : opened.includes('mood') ? msg('Мастер ответит') : opened.length ? undefined : msg('Ничего нового');
const aidWord = (stable: boolean) => stable ? msg('Стабилен') : msg('Не вышло');
const hidWord = (hid: boolean, spotted?: true) => !hid ? msg('Заметили') : spotted ? msg('Спрятался не от всех') : msg('Спрятался');
const single = (types: Row['types']) => types?.length === 1 ? types[0]!.type : undefined;
/** The type of a common roll, as far as the targets have shown it. */
function commonType(rows: readonly Row[]) {
  const known = [...new Set(rows.flatMap(row => row.types ?? []).map(part => part.type))];
  return known.length === 1 ? known[0] : undefined;
}

type Step = 'attack' | 'check' | 'save' | 'effect' | 'after';
/** One roll goes to the plate: the hero's own, or what was thrown against the hero. All the others lie over the figures. */
function plateOf({ self }: View, event: CombatEvent, more: boolean): { step: Step; view: RollView } | undefined {
  const { actor, label, results, shared } = event;
  const own = actor === self;
  if (own && shared && !more) return { step: 'effect', view: effectView(label, { total: shared, type: commonType(results) }) };
  const [row] = results;
  if (!row || results.length > 1) return;
  const me = row.id === self, { attack, check, save, healing, damage, after } = row;
  if (more) return me && after?.save ? { step: 'after', view: checkView(label, after.save, 'save', savedAs(after.saved)) } : undefined;
  if (attack && (own || me)) return { step: 'attack', view: checkView(label, attack, 'attack', outcomeOf(row)) };
  if (check && own) return { step: 'check', view: checkView(label, check, 'check', undefined, freedAs(event) ?? learned(row)) };
  if (save && me) return { step: 'save', view: checkView(label, save, 'save', savedAs(row.saved)) };
  // Whatever else heals the same creature by the same act is in the amount, not in the dice.
  if (own && healing) return { step: 'effect', view: { ...effectView(label, { total: healing, gives: row.temporary ? 'temp' : 'heal', kept: row.kept }),
    total: Math.max(healing.total, row.amount ?? 0) } };
  if (own && damage) return { step: 'effect', view: { ...effectView(label, { total: damage, parts: row.damageParts, type: single(row.types) }),
    // The dice are thrown before the save: whoever has held out has taken nothing of them.
    ...(row.saved && !row.amount && !row.types?.length && { verdict: uiLabels.outcome.ok }) } };
}

/** Whether the hero has broken free. On the plate it takes the place of the caption when the die has stopped: the sign over the hero
 * is short, and at the edge of the map the pages of actions cover it. */
export function freedAs({ results: [row] }: CombatEvent): string | undefined {
  return row?.freed === undefined ? undefined : freedWord(row.freed);
}

/** What the plate says in the place of its caption when the dice have stopped. */
export const saidOf = (event: CombatEvent) => { const kept = event.results[0]?.kept; return freedAs(event) ?? (kept === undefined ? undefined : keptWord(kept)); };

/** The own answer for the sheet without a map: the same plate, and in words all that the map tells with signs over the figures. */
export function answerView(view: View, label: string, row: OwnAnswer): { roll?: RollView; word?: string } {
  const { hit, critical, saved, stable, hid, spotted, freed, won, dispelled, damageParts = [] } = row, id = view.self ?? '';
  const types = damageParts.map(({ type, roll }) => ({ type, amount: roll.total })), outcome = outcomeOf({ id, hit, critical }) ?? savedAs(saved);
  const word = outcome ? uiLabels.outcome[outcome] : stable !== undefined ? aidWord(stable) : hid !== undefined ? hidWord(hid, spotted)
    : freed !== undefined ? freedWord(freed) : won !== undefined ? wonWord(won) : dispelled !== undefined ? dispelWord(dispelled) : learned({ id, ...row });
  const roll = plateOf(view, { id: '', actor: id, label, results: [{ ...row, id, types }] }, false)?.view;
  return { ...(roll && { roll: { ...roll, ...(word && { verdict: word }) } }), ...(word && { word }) };
}

/** Whose roll lies on the plate and against whom: it may be read when the turn has already passed on. */
export function captionOf({ self, tokens, atHand = [] }: View, { actor, label, results }: CombatEvent): string {
  const named = (id?: string) => [...tokens, ...atHand].find(token => token.id === id)?.name, [first] = results;
  if (actor !== self) return [named(actor), label].filter(Boolean).join(' · ');
  const target = first && first.id !== self && results.every(row => row.id === first.id) && named(first.id);
  return target ? label + ' → ' + target : label;
}

/** at: when the event came. more: the same event has been here before with an unanswered question,
 * so only what follows the answer is new. */
export function playEvent(view: View, event: CombatEvent, at: number, more = false): Played {
  const fx = new Map<string, FieldFx[]>(), { results } = event;
  if (event.undone) return { fx, until: at };
  const plate = plateOf(view, event, more), roll = plate?.view;
  /** How long the die of the plate turns. */
  const turning = roll?.physical ? 0 : die;
  let end = roll ? flight(roll) + plateLife : 0;
  /** Two rays at one figure: the second is thrown when the first has been read. */
  const free = new Map<string, number>();

  results.forEach((row, i) => {
    const nth = results.slice(0, i).filter(one => one.id === row.id).length;
    let t = Math.max(row.attack || row.hit !== undefined ? i * apart : 0, free.get(row.id) ?? 0), lies = false;
    function add(what: string, sign: Sign) {
      const one = { ...sign, id: [event.id, row.id, ...(nth ? [nth] : []), what].join('/'), ...(t && { delay: t }) } as FieldFx;
      fx.set(row.id, [...fx.get(row.id) ?? [], one]);
      end = Math.max(end, t + Math.min(lifeOf(one), die + reading));
      free.set(row.id, t + word);
    }
    function save(what: 'save' | 'after', { save: thrown, saved }: Pick<Row, 'save' | 'saved'>) {
      if (saved === undefined) return;
      if (plate?.step === what) {
        t += turning;
        add(what, { kind: 'stamp', outcome: saved ? 'ok' : 'fail', good: saved });
      } else {
        // The sign stays with the die until the damage, and that comes only after the die has stopped and been read.
        const face = facesOf(thrown).find(one => one.d === 20 && !one.dropped)?.v;
        add(what, { kind: 'save', ok: saved, ...(face !== undefined && { face }), ...(thrown && { total: thrown.total }) });
        lies = true;
        t += die;
      }
      t += word;
    }
    function hurt(what: string, types: Row['types'], amount = 0) {
      const parts = types?.length ? types : amount ? [{ amount }] : [];
      parts.forEach((part, n) => add(what + n, { kind: 'number', tone: 'damage', ...part }));
    }
    function follow() {
      const { after } = row;
      if (!after) return;
      save('after', after);
      hurt('after-damage', after.types, after.amount);
    }
    if (more) return follow();

    const { attack, hit, critical, decoy, saved, stable, hid, spotted, freed, won, dispelled, revived, amount, types, healing, temporary, kept, damage, damageParts = [] } = row, d20 = facesOf(attack);
    if (d20.length) {
      if (plate?.step === 'attack') t += turning;
      else {
        add('d20', { kind: 'dice', faces: d20 });
        lies = true;
        t += die;
      }
    }
    if (hit !== undefined) {
      add('hit', { kind: 'stamp', outcome: !hit ? 'miss' : critical ? 'crit' : 'hit', ...(decoy && { text: decoyWord(decoy) }), good: hit });
      if (!hit) return;
      t += word;
    }
    save('save', row);
    if (row.slain || row.full) {
      add('outcome', { kind: 'stamp', text: row.slain ? msg('Цель погибла') : msg('Все хиты'), good: !!row.full });
      return;
    }
    if (stable !== undefined) {
      if (plate?.step === 'check') t += turning;
      add('aid', { kind: 'stamp', text: aidWord(stable), good: stable });
    }
    if (hid !== undefined) {
      if (plate?.step === 'check') t += turning;
      add('hid', { kind: 'stamp', text: hidWord(hid, spotted), good: hid });
    }
    if (freed !== undefined) {
      if (plate?.step === 'check') t += turning;
      add('freed', { kind: 'stamp', text: freedWord(freed), good: freed });
    }
    if (won !== undefined) add('won', { kind: 'stamp', text: wonWord(won), good: won });
    if (dispelled !== undefined) {
      if (plate?.step === 'check') t += turning;
      add('dispelled', { kind: 'stamp', text: dispelWord(dispelled), good: dispelled });
    }
    if (revived) add('revived', { kind: 'stamp', text: revivedWord, good: true });
    if (plate?.step === 'effect') t = Math.max(t, flight(roll));
    else {
      const faces = healing ? facesOf(healing, 'healing') : damageParts.length ? damageParts.flatMap(part => facesOf(part.roll, part.type)) : facesOf(damage, single(types));
      // One throw over a figure is enough: after the die of the check comes the number itself.
      if (faces.length && !lies && !(event.actor === view.self && thrown(healing ?? damage))) {
        add('dice', { kind: 'dice', faces });
        t += fall(faces) + settled;
      }
    }
    if (healing) {
      // The plate says that the former ones stay, and a number over the figure would promise more.
      if (amount !== undefined && kept === undefined) add('heal', { kind: 'number', tone: temporary ? 'temp' : 'heal', amount });
    } else if (amount === 0 && !types?.length && hit === undefined && saved === undefined && stable === undefined) {
      add('damage0', { kind: 'number', tone: 'damage', amount });
    } else hurt('damage', types, amount);
    if (row.after) t += word;
    follow();
  });
  return { fx, ...(roll && { roll }), until: at + end };
}

/** The same event for the window of the own dice, which lies over the plate and the signs: every sign over the hero in a row, or over
 * the only one the hero has thrown against. undefined: it tells this player nothing of a roll. */
export function pastOf(view: View, event: CombatEvent): PastRoll | undefined {
  const { results, shared, ...rest } = event, own = event.actor === view.self, mine = results.filter(row => row.id === view.self);
  if (event.undone || !own && !mine.length) return;
  // An area tells of several creatures at once. What it has done to the own hero is what the next question comes from.
  const about: CombatEvent = mine.length ? { ...rest, results: mine } : { ...rest, ...(shared && { shared }), results: shared ? results : results.slice(-1) };
  const { fx, roll } = playEvent(view, about, 0), [over = []] = fx.size === 1 ? fx.values() : [];
  // The total of the plate belongs to the first word: a hit, a save, a check.
  let total = roll?.contextKind ? roll.total : undefined;
  const signs = over.flatMap((sign): PastSign[] => {
    if (sign.kind === 'number') return [{ amount: sign.amount, tone: sign.tone, ...(sign.type && { type: sign.type }) }];
    if (sign.kind === 'save') return [{ outcome: sign.ok ? 'ok' : 'fail', good: sign.ok, ...(sign.total !== undefined && { total: sign.total }) }];
    if (sign.kind !== 'stamp') return [];
    const { outcome, text, good } = sign, said = { good, ...(outcome && { outcome }), ...(text && { text }), ...(total !== undefined && { total }) };
    total = undefined;
    return [said];
  });
  if (total !== undefined) signs.unshift({ total, ...(roll!.verdict && { text: roll!.verdict }) });
  if (!signs.length && roll) signs.push({ amount: roll.total, tone: roll.effectKind === 'heal' ? 'heal' : 'damage', ...(roll.damageType && { type: roll.damageType }) });
  return signs.length ? { label: captionOf(view, about), signs } : undefined;
}

/** The turn an event belongs to: what came before it is over. */
export const turnOf = ({ locationId, turn, initiative }: View) => [locationId, turn, initiative?.round].join();
/** Whose roll lies on the plate: the last one that has not left yet. It leaves for whatever is shown after it and for the
 * own turn, which begins with a clean screen. While the table asks this player, it is the roll the question is about,
 * however long the answer takes, and no other: beside «Щит?» an old blow reads as the new one. */
export function platedAt<T extends { event: CombatEvent; played: Played; at?: number; moment?: string }>(shown: readonly T[], view: View, now: number): T | undefined {
  const { self, prompts, turn } = view, asked = prompts?.find(one => one.to === self && holds(one));
  const last = shown.findLast(({ event, played }) => played.roll && (asked ? event.id === asked.event : played.until > now));
  if (!last || asked) return last;
  const begun = !!turn && turn === self && last.moment !== undefined && last.moment !== turnOf(view);
  const next = shown.slice(shown.indexOf(last) + 1).some(({ event, played, at = 0 }) => event.id !== last.event.id && !event.undone && played.fx.size > 0 && at > (last.at ?? 0));
  return begun || next ? undefined : last;
}

export const flightOf = ({ roll }: Pick<Played, 'roll'>) => flight(roll);
/** While the dice of the plate are in the air, only what does not depend on them stands over the figures. */
export const inTheAir = (played: Played): Played => ({ ...played, fx: new Map([...played.fx].map(([id, list]) => [id, list.filter(one => !one.delay)])) });
/** The dice have stopped, on time or later: a busy phone lets them fly longer. What they decide is counted from this
 * moment and not from the beginning. */
export function landedAt(played: Played, from: number, now: number): Played {
  const flight = flightOf(played), rest = (one: FieldFx): FieldFx => ({ ...one, delay: Math.max(0, (one.delay ?? 0) - flight) });
  return { ...played, fx: new Map([...played.fx].map(([id, list]) => [id, list.map(rest)])), until: played.until + now - from - flight };
}

const begins = ({ delay = 0 }: FieldFx) => delay;
/** A new throw or a number takes the place of all that stood over the figure. Only a word stands beside its die. */
const leaves = (one: FieldFx, list: readonly FieldFx[]) => Math.min(begins(one) + lifeOf(one),
  ...list.filter(next => next.kind !== 'stamp' && begins(next) > begins(one)).map(begins));

/** What stands over the figures at a moment, and when that changes. The signs come and go one by one, so none is
 * given before its time and none keeps a place for later. */
export function signsAt({ fx }: Played, passed: number): { fx: Map<string, FieldFx[]>; next: number } {
  let next = Infinity;
  const now = [...fx].flatMap(([id, list]): [string, FieldFx[]][] => {
    const left = list.filter(one => {
      const from = begins(one), to = leaves(one, list), turn = passed < from ? from : to;
      if (turn > passed) next = Math.min(next, turn);
      return passed >= from && passed < to;
    });
    return left.length ? [[id, left.map(one => ({ ...one, delay: undefined }))]] : [];
  });
  return { fx: new Map(now), next };
}

/** Whose hit points and state still wait for the dice, and until when. They change together with the last number over the
 * figure, without a number as soon as its die has stopped. flying: so do the dice of the plate. */
export function untoldAt({ fx }: Played, passed: number, flying: boolean): { ids: string[]; next: number } {
  const times = [...fx].map(([id, list]) => {
    const numbers = list.filter(one => one.kind === 'number');
    return { id, at: Math.max(...(numbers.length ? numbers : list).map(one => begins(one) + (one.kind === 'save' || one.kind === 'dice' ? die : 0))) };
  }).filter(({ at }) => flying ? at > 0 : passed < at);
  return { ids: times.map(({ id }) => id), next: flying ? Infinity : Math.min(...times.map(({ at }) => at)) };
}

/** The hero at zero hit points. The table counts the marks and decides when a save is due: once, at the start of the
 * own turn, PHB RU p. 197. For a hero from a sheet it keeps them with the sheet. */
export function deathOf(view: View): { state: 'wait' | 'roll' | 'stable' | 'dead'; ok: number; fail: number } | null {
  const me = heroOf(view), saves = view.sheet?.deathSaves ?? me?.deathSaves, { ok = 0, fail = 0 } = saves ?? {};
  if (!me || !me.defeated && !fallen(me)) return null;
  const fate = fateOf({ ...me, deathSaves: saves });
  return { ok, fail, state: fate === 'dead' || fate === 'stable' ? fate : saveDue(view, me) ? 'roll' : 'wait' };
}

/** The drawing of an answer by its id. A new answer without one gets a die or a question for the GM. */
const drawings: Readonly<Partial<Record<string, string>>> = {
  kill: 'damage:slashing', spare: 'condition:unconscious', kept: 'condition:concentration', lost: 'condition:incapacitated', roll: 'die:D20',
};
const noDrawing = 'feature:base:help';

/** kind only tells how to draw. One that is not known here is shown in the words of the table. */
export function questionOf(view: View, prompt: Prompt, images: Pictures = new Map()): { question: Question; answers: PromptAnswer[]; decline?: { label: string; testId?: string } } {
  const { strike, plan, ability, label } = prompt, kind = momentOf(prompt), group = plan?.groups[0], effects = heroOf(view)?.effects ?? [];
  const others = prompt.choices.filter(choice => !choice.pass), own = kind === 'response' && !!label, no = prompt.choices.find(choice => choice.pass);
  const decline = no && { decline: { label: strike ? msg('Принять удар') : no.label ?? refusal(prompt), testId: testId('prompt-pass') } };
  const sign = refArt(prompt.art);
  const answers = (words: string, art?: string): PromptAnswer[] => others.map(choice => {
    const price = priceOf(choice, view.sheet?.pact?.level), name = namedChoice(choice, view.tokens);
    return { key: choice.id, label: own ? others.length > 1 && name ? label + ' · ' + name : label : name ?? words, art: choice.card ? cardArt(choice.card) : choice.art ?? art ?? drawings[choice.id] ?? sign ?? noDrawing, testId: testId('prompt-choice'),
      ...(choice.reaction && { reaction: true }), ...(price && { price }), ...(choice.does && { does: choice.does }), ...(choice.signs && { signs: choice.signs }), ...(choice.at && { mark: view.tokens.find(t => t.id === choice.at)?.name }), ...(choice.armor !== undefined && { ac: choice.armor }) };
  });
  if (kind === 'response' && strike) return {
    // Together with a natural 20 the total would give away the bonus.
    question: { kind: 'hit', ac: strike.armor, ...(!strike.critical && strike.total !== undefined && { total: strike.total }) },
    answers: answers(msg('Ответить'), sign), ...decline,
  };
  // The drawing of what asks: the server names it, or it is a state on the hero, or the place he has stepped into.
  const holding = kind === 'concentration', art = sign ?? (holding ? concentrationOf(effects, prompt.to)?.art : [...effects, ...view.field ?? []].find(e => e.name === label)?.art);
  const dice = plan ? besides(plan).map(({ d, negative }) => ({ d, ...(negative && { negative }) })) : [];
  // Whose move has raised the question. His own miss shows whom the hero has struck at.
  const face = view.tokens.find(token => token.id === (prompt.by ?? prompt.target) && token.id !== view.self), by = face && { by: faceOf(face, images) };
  // The die is on the button already: without a drawing of its own the question shows who asks.
  if ((holding || kind === 'save') && plan && group) return {
    question: { kind: 'roll', art: art ?? by?.by.art ?? 'die:D20', ...(label && { from: holding ? msg`Концентрация · ${label}` : label }), bonus: group.flat,
      ...(dice.length && { dice }), mode: plan.mode, ...(ability && { ability: abilityShort(ability) }) },
    answers: answers([msg('Бросить'), ability && saves[ability]].filter(Boolean).join('. '), 'die:D20'), ...decline,
  };
  // PHB RU p. 195. A blow at whoever leaves takes the reaction.
  const ready = kind === 'ready', chase = kind === 'chase';
  if (chase || ready) {
    const options = chase && others.length > 1, event = chase && leaving(face?.name), sign = ready ? refArt(prompt.art) : 'feature:base:opportunity-attack';
    return {
      question: { kind: 'choice', ...(event ? { text: options ? title(prompt, face?.name) : event, ...(!options && { more: answerWith(kind, label) }), ...by } : { text: answerWith(kind, label), ...by }), ...(sign && { art: sign }) },
      answers: answers(msg('Ответить'), sign ?? 'feature:base:ready'), ...decline,
    };
  }
  // The face stands for the name, and the picked answer names itself in the second line.
  const text = title(prompt), list = answers(plan ? msg('Бросить') : msg('Ответить'), kind === 'reaction' ? sign : undefined);
  // One answer is what the title has already named: its drawings are enough.
  if (list.length === 1 && list[0]!.signs) list[0]!.label = text;
  return { question: { kind: 'choice', text, ...by, ...(art && { art }) }, answers: list, ...decline };
}
