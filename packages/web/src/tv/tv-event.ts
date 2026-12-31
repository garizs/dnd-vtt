import type { FieldFx } from '@garizs/dnd-ui/play';
import type { TvEvent, TvOutcome } from '@garizs/dnd-ui/table/TvParts';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import type { Roll } from '@vtt/shared/table/dice.ts';
import type { DisplayImpact, View } from '@vtt/shared/table/protocol.ts';
import { faceOf, type Pictures } from '../table/battle-model.ts';
import type { playback } from '../table/DisplaySequence.ts';
import type { Telling } from '../table/told.ts';
import { msg } from '../table/i18n.ts';
import { facesOf } from '../table/roll-faces.ts';
import { deathSaveWord, decoyWord, dispelWord, freedWord, revivedWord, wonWord } from '../table/ui-labels.ts';
import { isCell } from '../table/unseen.ts';

/* One step of an action in the terms of the shared screen. The server has already decided what may be
 * known: a creature sends no faces and, on a natural 20 or 1, no total. Nothing is worked out here. */

export type TvStep = Omit<NonNullable<ReturnType<typeof playback>>, 'full'>;
type Row = CombatEvent['results'][number];

/** A roll of one for everybody is shown as a crowd. Where each target has a roll of its own, they come one after another. */
const crowded = ({ kind, after, event }: TvStep, count: number) =>
  count > 1 && !after && (kind === 'save' || kind === 'undone' || kind === 'damage' && !!event.shared);

/** Whom this step is about. The rest of the targets keep their turn. */
export function aimed(step: TvStep): string[] {
  const { event: { results }, targets } = step;
  return (crowded(step, results.length) ? results : targets).map(row => row.id);
}

type Check = { roll?: CombatRoll; outcome?: TvOutcome; word?: string; /** What the save is for, when the name of the action does not say it. */ reason?: string };
/** The roll that has led here: under the damage the last one before it stays on the screen. */
function checkOf(row: Row, { kind, after }: TvStep): Check {
  const { hit, critical, attack, check, decoy, freed, won, dispelled, revived } = row;
  if (row.slain) return { outcome: 'fail', word: msg('Цель погибла') };
  if (row.full) return { outcome: 'ok', word: msg('Хиты полны') };
  if (freed !== undefined) return { roll: check, outcome: freed ? 'ok' : 'fail', word: freedWord(freed) };
  if (won !== undefined) return { outcome: won ? 'ok' : 'fail', word: wonWord(won) };
  if (dispelled !== undefined) return { roll: check, outcome: dispelled ? 'ok' : 'fail', word: dispelWord(dispelled) };
  if (revived) return { outcome: 'ok', word: revivedWord };
  const strike: Check = { roll: attack, outcome: hit === undefined ? undefined : !hit ? 'miss' : critical ? 'crit' : 'hit', ...(decoy && { word: decoyWord(decoy) }) };
  if (kind === 'attack') return strike;
  const { save, saved } = after ? row.after ?? {} : row, marks = after ? undefined : row.marks;
  if (after && row.after?.focus && saved !== undefined) return { roll: save, outcome: saved ? 'ok' : 'fail', reason: msg('Концентрация'), word: saved ? msg('Удержана') : msg('Потеряна') };
  if (save || saved !== undefined) return { roll: save, outcome: saved === undefined ? undefined : saved ? 'ok' : 'fail', ...(marks && { word: deathSaveWord(marks) }) };
  return after ? {} : strike;
}

type Effect = Pick<TvEvent, 'dice' | 'damage' | 'heal' | 'temp'>;
const dealt = (types: Row['types'], amount: number | undefined, type?: string): TvEvent['damage'] =>
  types?.length ? types : amount === undefined ? undefined : [{ amount, ...(type && { type }) }];

function sharedEffect(roll: CombatRoll, rows: readonly Row[]): Effect {
  // Somebody without protection has taken the whole roll. Its parts are the parts of the roll.
  const whole = rows.find(({ types }) => types?.length && types.reduce((sum, part) => sum + part.amount, 0) === roll.total);
  const known = new Set(rows.flatMap(row => row.types ?? []).map(part => part.type)), type = known.size === 1 ? [...known][0] : undefined;
  return { dice: facesOf(roll, type), damage: dealt(whole?.types, roll.total, type) };
}
function effectOf(row: Row, { after, event }: TvStep): Effect {
  if (row.hit === false) return {};
  if (row.healing && !after) return { dice: facesOf(row.healing), [row.temporary ? 'temp' : 'heal']: row.amount ?? row.healing.total };
  const { damage, amount, types } = after ? row.after ?? {} : row, parts = after ? undefined : row.damageParts;
  const type = types?.length === 1 ? types[0]!.type : undefined;
  // Until the GM has settled the damage, only the roll is known.
  const roll = damage ?? (after ? undefined : event.shared);
  return {
    dice: parts?.length ? parts.flatMap(part => facesOf(part.roll, part.type)) : facesOf(roll, type),
    damage: dealt(types, amount ?? roll?.total, type),
  };
}

export function tvEvent(view: View, images: Pictures, frame: TvStep): TvEvent {
  const { event, kind, targets } = frame, tokens = new Map(view.tokens.map(token => [token.id, token]));
  const rows = event.results.filter(row => tokens.has(row.id) || isCell(row.id)), crowd = crowded(frame, rows.length);
  const row = crowd ? undefined : rows.find(({ id }) => targets.some(target => target.id === id));
  const actor = tokens.get(event.actor), target = row && tokens.get(row.id);
  const check = row && checkOf(row, frame), d20 = facesOf(check?.roll);
  const shows = kind === 'damage' || kind === 'healing' || kind === 'undone';
  const effect = !shows ? undefined : row ? effectOf(row, frame) : event.shared && sharedEffect(event.shared, rows);
  // What is settled is shown at once, even if the rest of the action still waits for somebody.
  const outcome = event.undone ? undefined : check?.outcome;
  return {
    // The same id while one strike goes from the roll to the damage: the dice stay where they lie.
    id: [event.id, rows.length > 1 && row?.id, frame.after && 'after'].filter(Boolean).join('/'),
    title: event.label, ...(event.art && { art: event.art }),
    ...(actor && { who: faceOf(actor, images) }),
    ...(target && { target: faceOf(target, images) }), ...(crowd && { targets: rows.length }),
    ...(d20.length && { d20 }), ...(check?.roll && { total: check.roll.total }),
    ...(check?.reason && { reason: check.reason }), ...(outcome && { outcome, ...(check?.word && { word: check.word }) }),
    ...(effect?.dice?.length && { dice: effect.dice }), ...(effect?.damage && { damage: effect.damage }),
    ...(effect?.heal !== undefined && { heal: effect.heal }), ...(effect?.temp !== undefined && { temp: effect.temp }),
    ...(event.undone && { undone: true }), ...(event.waiting && !event.undone && !outcome && { waiting: true }),
  };
}

/** One step from its beginning to its end. The same event has several of them. */
export const stepKey = ({ event, kind, after, targets }: TvStep) => [event.id, kind, after && 'after', ...targets.map(target => target.id)].join('/');
/** In a crowd the die of a save turns over the figure itself, whether its face is known or not, and the panel has none. */
export const overhead = (step: TvStep) => {
  const { kind, targets, event: { results } } = step;
  return kind === 'save' && crowded(step, results.length) && results.some(({ id, saved }) => id === targets[0]?.id && saved !== undefined);
};
/** Whether dice are thrown in this step, in the panel or over a figure. What they decide may not be told before they stop. */
export const thrown = (step: TvStep, { d20, dice }: TvEvent) =>
  overhead(step) || !!(step.kind === 'attack' || step.kind === 'save' || step.kind === 'check' ? d20 : dice)?.length || !!(step.whole && d20?.length);

/** Whose hit points and state this screen has not told yet: the steps still to come and the one whose dice are in the air. */
export function untold(steps: readonly TvStep[], rolling: boolean): Telling[] {
  const actions = new Map<string, string[]>();
  steps.forEach(({ event, targets }, i) => actions.set(event.id, [...actions.get(event.id) ?? [], ...(i || rolling ? targets.map(target => target.id) : [])]));
  return [...actions].map(([key, ids]) => ({ key, ids }));
}

/** What appears over the figures during this step, by figure. rolling: its dice are still in the air. */
export function fieldFx(frame: TvStep, rolling = false): Map<string, FieldFx[]> {
  const { event, kind, targets, after } = frame, { results } = event, over = new Map<string, FieldFx[]>();
  // The panel crosses out what has been taken back.
  if (kind === 'undone') return over;
  const add = (id: string, ...fx: FieldFx[]) => { over.set(id, [...over.get(id) ?? [], ...fx]); };
  const name = (id: string, what: string) => [event.id, id, after && 'after', what].filter(Boolean).join('/');

  if (crowded(frame, results.length)) {
    // Everybody rolls over the own figure, and whoever has rolled keeps the outcome until the end.
    const last = kind === 'save' ? results.findIndex(row => row.id === targets[0]?.id) : results.length - 1;
    for (const { id, save, saved } of results.slice(0, last + 1)) if (saved !== undefined) {
      const face = facesOf(save).find(one => one.d === 20 && !one.dropped)?.v;
      add(id, { id: name(id, 'save'), kind: 'save', ok: saved, ...(face !== undefined && { face }), ...(save && { total: save.total }) });
    }
  } else if (!rolling && (kind === 'attack' || kind === 'save' || kind === 'check')) {
    for (const { id } of targets) {
      const row = results.find(one => one.id === id), { outcome, word, reason } = row ? checkOf(row, frame) : {};
      // Without its reason the word says nothing, and over a figure there is no room for both.
      const text = reason ? undefined : word;
      if (outcome) add(id, { id: name(id, kind), kind: 'stamp', outcome, ...(text && { text }), good: outcome !== 'miss' && outcome !== 'fail' });
    }
  }
  if (rolling) return over;
  if (kind === 'healing') for (const { id, amount, temporary } of targets) {
    if (amount !== undefined) add(id, { id: name(id, 'heal'), kind: 'number', tone: temporary ? 'temp' : 'heal', amount });
  }
  // Without an amount the hit points have not been touched yet, and the outcome of the save stays. A number takes its place.
  if (kind === 'damage') for (const { id, amount, types } of targets) if (amount !== undefined) {
    over.set(id, (dealt(types, amount) ?? []).map(({ amount: part, type }, i) =>
      ({ id: name(id, 'damage' + i), kind: 'number', tone: 'damage', amount: part, ...(type && { type }) })));
  }
  return over;
}

/** An open roll outside any action. */
export function rollEvent(view: View, images: Pictures, roll: Roll): TvEvent {
  const seen = (id?: string) => view.tokens.find(token => token.id === id && !token.hidden);
  const who = seen(roll.authorId), target = seen(roll.targetId), faces = facesOf(roll);
  return {
    id: roll.id, title: roll.author,
    ...(who && { who: faceOf(who, images) }), ...(target && { target: faceOf(target, images) }),
    ...(faces.length && { d20: faces }), total: roll.total,
  };
}

/** Damage the GM has dealt by hand and chosen to show, or its withdrawal. */
export const impactFx = (impact: DisplayImpact): FieldFx => 'amount' in impact
  ? { id: impact.id, kind: 'number', tone: 'damage', amount: impact.amount }
  : { id: impact.id, kind: 'stamp', text: msg('Отменено'), good: false };
