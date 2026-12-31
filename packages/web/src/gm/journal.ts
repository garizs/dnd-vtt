import type { DieFace } from '@garizs/dnd-ui/model';
import type { LogMark, LogTarget, LogView } from '@garizs/dnd-ui/table/LogFeed';
import type { FaceView, MarkView } from '@garizs/dnd-ui/table/model';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import { parseFormula } from '@vtt/shared/table/dice.ts';
import { wentBack, type LogEntry } from '@vtt/shared/table/game-log.ts';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import { faceOf, type Pictures } from '../table/battle-model.ts';
import { combatFeed } from '../table/DisplayFeed.ts';
import { msg } from '../table/i18n.ts';
import { isCell, overCell } from '../table/unseen.ts';
import { byHand } from './details.ts';

type Row = CombatEvent['results'][number];
type After = NonNullable<Row['after']>;

/** A fallen one keeps its usual face here: the entry tells about the moment before. */
function person(view: View, images: Pictures, id: string, name?: string): FaceView {
  // A companion that has fallen apart is not on the map, and the entries keep its face.
  const token = view.tokens.find(t => t.id === id) ?? view.log?.findLast(entry => entry.faces?.some(face => face.id === id))?.faces!.find(face => face.id === id) as Token | undefined;
  if (!token) return { id, name: name ?? msg('Участник'), color: 'var(--mobile-secondary)' };
  const { fate: _now, ...face } = faceOf(token, images);
  return face;
}

/** Faces of the dice, without the plain numbers of the formula. A total rolled by hand has none. */
function facesOf(roll: CombatRoll | undefined, type?: string): (DieFace & { type?: string })[] {
  if (roll?.kind !== 'digital') return [];
  const terms = parseFormula(roll.formula, roll.mode)?.terms;
  return roll.groups.flatMap(({ sign, values, dropped }, i) => {
    const d = terms?.[i]?.sides;
    return d ? values.map((v, j) => ({ d, v, ...(dropped === j && { dropped: true }), ...(sign < 0 && { negative: true }), ...(type && { type }) })) : [];
  });
}

function markOf({ hit, critical, agreed, saved: failed, stable, passed, dispelled, revived }: Row): LogMark | undefined {
  if (critical) return 'crit';
  if (hit !== undefined) return hit ? 'hit' : 'miss';
  const saved = agreed ? undefined : failed, done = saved ?? stable ?? passed ?? dispelled ?? revived;
  return done === undefined ? undefined : done ? 'ok' : 'fail';
}

/** The event keeps no armor class. The one the target has now is shown only while it agrees with
 * what happened: «Щит» and a changed armor would tell a lie. */
export function armorOf(view: View, { id, attack, hit, critical }: Row): number | undefined {
  if (!attack || hit === undefined) return;
  const token = view.tokens.find(t => t.id === id);
  const ac = token?.kind === 'hero' ? view.heroCards?.[id]?.ac : token?.stats?.ac;
  if (ac == null) return;
  const natural = attack.kind === 'digital' ? attack.natural : undefined;
  return critical || natural === 1 || attack.total >= ac === hit ? ac : undefined;
}

/** A touch that takes no hit points by itself writes no zero: «Заражение», PHB RU, с. 226. */
const parts = ({ types, amount, hit }: Pick<Row, 'types' | 'amount'> & { hit?: boolean }) =>
  types?.length ? types.map(({ type, amount }) => ({ amount, type })) : amount !== undefined && !(hit && !amount) ? [{ amount }] : [];

const states = {
  prone: { art: 'condition:prone', name: msg('Сбит с ног') },
  spared: { art: 'condition:unconscious', name: msg('Без сознания, стабилен') },
} satisfies Record<string, MarkView>;

function followed(unit: FaceView, after: After): LogTarget {
  const d20 = facesOf(after.save), dealt = parts(after);
  return {
    unit, ...(d20.length && { d20 }), ...(after.save && { total: after.save.total }), ...(after.dc !== undefined && { need: after.dc }),
    ...(after.saved !== undefined && { mark: after.saved ? 'ok' as const : 'fail' as const }), ...(dealt.length && { parts: dealt }),
    ...(after.prone && { status: states.prone }), ...(after.absorbed && { absorbed: after.absorbed }), ...(after.pending && { pending: left(after.pending) }),
  };
}

/** A blow at a cell where nobody stood was thrown all the same, and the GM sees with what. */
const nobody = (id: string): FaceView => ({ id, name: msg('Пустая клетка'), color: 'var(--mobile-secondary)', art: 'condition:blinded' });

function targetsOf(view: View, images: Pictures, { participants, results }: CombatEvent): LogTarget[] {
  return results.flatMap(row => {
    const unit = isCell(row.id) ? nobody(row.id) : person(view, images, row.id, participants?.find(p => p.id === row.id)?.name);
    const { after, healing, temporary, kept, absorbed, spared, pending } = row, roll = row.attack ?? row.save ?? row.check;
    const d20 = facesOf(roll), mark = markOf(row), need = row.attack ? armorOf(view, row) : row.dc, dealt = row.hit === false || pending || kept !== undefined ? []
      // For the GM: how many have come back, not how many were thrown.
      : parts(healing && !temporary && row.applied !== undefined ? { amount: row.applied } : row);
    return [{
      unit, ...(d20.length && { d20 }), ...(roll && { total: roll.total }), ...(need !== undefined && { need }), ...(mark && { mark }),
      ...(dealt.length && { parts: dealt }), ...(healing && (temporary ? { temp: true } : { heal: true })), ...(absorbed && { absorbed }),
      ...(spared && { status: states.spared }), ...(pending && { pending: left(pending) }),
    }, ...(after ? [followed(unit, after)] : [])];
  });
}

const damageDice = ({ shared, sharedParts, results }: CombatEvent) => [
  ...(sharedParts?.length ? sharedParts.flatMap(({ type, roll }) => facesOf(roll, type)) : facesOf(shared)),
  ...results.flatMap(({ damageParts, damage, healing, after }) => [
    ...(damageParts?.length ? damageParts.flatMap(({ type, roll }) => facesOf(roll, type)) : facesOf(healing ?? damage)),
    ...facesOf(after?.damage),
  ]),
];

/** What is left to the GM, after the hand: a record may only say that it is left. */
const left = (pending?: string) => pending && (byHand(pending) || msg('Последствие вручную'));
/** The one who rolls outside a strike: «Лада · 1к20+5 = 17». */
function rollNote({ roll }: LogEntry) {
  if (!roll) return;
  const thrown = roll.formula === undefined ? msg`${roll.author} · ${roll.total}` : msg`${roll.author} · ${roll.formula.replaceAll('d', msg('к'))} = ${roll.total}`;
  return roll.kind === 'digital' ? thrown : thrown + msg(', вручную');
}

/** Commands that arrange the fight. What happens in it is told by the others. */
const service: ReadonlySet<string | undefined> = new Set([
  'turn', 'initiative', 'finishInitiative', 'placeHero', 'surprise', 'opportunities',
]);
type Sign = NonNullable<LogView['sign']>;
const signs: Partial<Record<string, Sign>> = {
  move: 'run', walk: 'run', advance: 'next', turn: 'flag', initiative: 'users',
  finishInitiative: 'dice', initiativeRoll: 'dice', roll: 'dice', placeHero: 'pin-done', surprise: 'surprised',
  action: 'refresh', slots: 'refresh', adjust: 'refresh', act: 'bolt', creatureAct: 'bolt', aura: 'bolt', lairAct: 'lair', legendStay: 'run', cast: 'sparkles', resolveCast: 'sparkles', throwCast: 'dice',
  hero: 'bolt', study: 'search', sneak: 'eye-off', askCheck: 'ask', check: 'dice', mood: 'note', known: 'eye',
  firstAid: 'hand', health: 'heart', inspiration: 'star', defeat: 'grave', effect: 'mark', time: 'clock', rest: 'clock', callWave: 'wave', undo: 'undo', return: 'undo', heroBack: 'undo',
};
const healthSigns: Partial<Record<string, Sign>> = { damage: 'hurt', heal: 'heal', temp: 'temp', deathSave: 'grave' };
/** A blow, a healing or a wound looks the same whoever has dealt it and with what. */
function signOf({ cause, change, outcome }: Told): Sign | undefined {
  if (cause === 'undo') return signs.undo;
  const rows = outcome ? overCell(outcome).results : [];
  if (cause === 'creatureAttack' || rows.some(row => row.attack || row.hit !== undefined)) return 'swords';
  if (rows.some(row => row.healing)) return rows.every(row => !row.healing || row.temporary) ? 'temp' : 'heal';
  // An own roll comes as an answer: what it was thrown for says the event.
  if (outcome?.request) return signs.askCheck;
  if (rows.some(row => row.opened)) return signs.study;
  if (rows.some(row => row.hid !== undefined)) return signs.sneak;
  return (cause === 'health' && change && healthSigns[change]) || (cause ? signs[cause] : undefined);
}

const marks = (count: number, one: string, two: string, three: string) => [undefined, one, two, three][count];
/** What has changed, for the entry whose command alone does not say it. */
function changed({ cause, change, amount, hp, death, about, actor, on = [] }: Told): string | undefined {
  if (death) {
    const { roll, ok, fail, end } = death;
    const result = [marks(ok, msg('успех'), msg('два успеха'), msg('три успеха')), marks(fail, msg('провал'), msg('два провала'), msg('три провала')),
      end === 'up' ? msg('приходит в себя') : end === 'stable' ? msg('стабилен') : end === 'dead' && msg('смерть')].filter(Boolean).join(', ');
    return msg`Спасбросок от смерти: ${roll}` + (result && ', ' + result);
  }
  if (hp) {
    const { from, to } = hp;
    if (!from) return msg`Хиты: ${to.current} из ${to.max}`;
    if (from.current !== to.current) return msg`Хиты: ${from.current} → ${to.current}`;
    if (from.max !== to.max) return msg`Максимум хитов: ${from.max} → ${to.max}`;
    return from.temp !== to.temp ? msg`Временные хиты: ${from.temp} → ${to.temp}` : undefined;
  }
  if (amount !== undefined) return change === 'damage' ? msg`Урон ${amount}` : change === 'heal' ? msg`Лечение ${amount}` : msg`Временные хиты: ${amount}`;
  if (!about) return;
  if (cause === 'resolveCast') return change === 'show' ? msg`${about}: область показана` : msg`${about}: решено`;
  if (cause === 'without') return msg`Без игрока: ${about}`;
  if (cause !== 'effect') return about;
  // One creature is named, several are shown by their portraits. Whose face the entry begins with is not named again.
  const [one] = on, only = on.length === 1 && one!.id !== actor ? one!.name : undefined;
  if (change === 'add') return only ? msg`${about} → ${only}` : about;
  const what = change === 'end' ? msg`Снято «${about}»` : change === 'hide' ? msg`Скрыто «${about}»` : msg`Открыто «${about}»`;
  return only ? what + ' · ' + only : what;
}

type Told = Pick<LogEntry, 'id' | 'kind' | 'title'> & Partial<LogEntry>;
/** origin: the command an undoing goes back to. A strike with a cause of its own happens by itself:
 * the GM has not made it for the hero. */
function told(view: View, images: Pictures, entry: Told, origin = entry.cause): LogView {
  const { id, cause, title, round, actor, name, by, locked, undone, past, kept, answers = [], notes, roll, outcome, on = [] } = entry;
  // «Только бой» shows it too: without it the fight seems to go on from the last entry the game has left behind.
  // So does one hero taken back in the fight: his window has promised that it is seen here.
  const kind = cause === 'return' || origin === 'heroBack' && round !== undefined ? 'fight' : entry.kind;
  const who = actor ? person(view, images, actor, name ?? outcome?.participants?.find(p => p.id === actor)?.name) : undefined;
  const hero = !!actor && view.tokens.some(t => t.id === actor && t.kind === 'hero');
  // An undoing repeats the event it has undone. Its dice shown again would look like one more strike.
  const event = cause === 'undo' || !outcome ? undefined : overCell(outcome), dice = event ? damageDice(event) : [], told = event ? targetsOf(view, images, event) : [];
  // One hint for the whole action stands once, under everybody.
  const targets = told.map(one => one.pending && one.pending === left(event?.pending) ? { ...one, pending: undefined } : one);
  const what = changed({ ...entry, cause: origin }) ?? outcome?.label;
  if (!targets.length && (on.length > 1 || origin === 'cast')) targets.push(...on.map(({ id, name }) => ({ unit: person(view, images, id, name) })));
  const why = [...new Set(event?.results.flatMap(({ why = [], after }) => [...why, ...after?.why ?? []]))];
  const sign = kind === 'fight' || origin === 'known' ? signOf(entry) : undefined;
  // Whose sheet it is, the first line says. The sign does not stay at the end of a row without its word.
  const lines = notes?.map((line, i) => (i && name && line.startsWith(name + ': ') ? line.slice(name.length + 2) : line).replace(/([+−]) /g, '$1\u00a0'));
  // A changed sheet brings a dozen lines. In one row nobody would read them.
  const list = lines && lines.length > 2 ? '\n' + lines.join('\n') : lines?.join(' · ');
  const note = [past && msg('До возврата'), rollNote(entry as LogEntry), ...why, event?.rider, list].filter(Boolean).join(' · ').replaceAll(' · \n', '\n').trim();
  // The attack and the damage are two questions to the same person.
  const replies = [...new Set(// An answer without a word of its own is seen in what has come of it.
    answers.flatMap(({ name, label, byGm, byHand }) => {
      const said = label ?? (byHand ? msg('вручную') : undefined);
      return said || byGm ? [name + ': ' + [said, byGm && msg('ответил ГМ')].filter(Boolean).join(' · ')] : [];
    }))];
  return {
    id, kind, title: what ? prefixOf(title) + what : title, ...(cause === 'walk' && { follows: true }),
    ...(event?.art ? { art: event.art } : sign && { sign }), ...(event?.cause === 'chase' && { chase: true }), ...(kind === 'fight' && service.has(origin) && { service: true }),
    ...(round !== undefined && { round }), ...(who && { who }), ...(by === 'gm' && hero && !outcome?.cause && { by: msg('ГМ') }),
    ...((outcome?.private && !outcome.named || roll?.visibility === 'gm') && { secret: true }),
    ...(dice.length && { dice }), ...(targets.length && { targets }), ...(note && { note }), ...(event?.pending && { pending: left(event.pending) }),
    ...(replies.length && { answers: replies }),
    ...(outcome?.waiting && !undone && { waiting: true }), ...(undone && { undone }), ...(locked && { locked }), ...(kept?.length && { kept }),
  };
}
/** «Отмена · Атака» goes on telling what was undone. */
const prefixOf = (title: string) => title.includes(' · ') ? title.slice(0, title.indexOf(' · ') + 3) : '';

/** An action that waits for an answer has no entry yet: the journal writes it when it is over. */
const open = (view: View, log: readonly LogEntry[]): Told[] => combatFeed(view).events
  .filter(event => event.waiting && !event.undone && !log.some(entry => entry.id === event.id))
  .map(event => ({ id: event.id, kind: 'fight', title: event.label, actor: event.actor, round: view.initiative?.round, outcome: event,
    locked: msg('Сначала ответьте') }));

/** The answers to one request are one card, where the last of them stands: a row for each hero, undone by itself. */
function together(log: readonly LogEntry[], cards: readonly LogView[]): LogView[] {
  const groups = new Map<string, number[]>();
  log.forEach(({ cause, outcome }, i) => { if (cause !== 'undo' && outcome?.request) groups.set(outcome.request, [...groups.get(outcome.request) ?? [], i]); });
  const lists = [...groups.values()].filter(list => list.length > 1), last = new Map(lists.map(list => [list.at(-1)!, list.map(i => cards[i]!)]));
  const gone = new Set(lists.flatMap(list => list.slice(0, -1)));
  return cards.flatMap((card, i) => {
    const list = last.get(i);
    if (!list) return gone.has(i) ? [] : [card];
    const { id, kind, round, title, sign, secret } = card, note = [...new Set(list.flatMap(one => one.note ?? []))].join(' · ');
    const answers = [...new Set(list.flatMap(one => one.answers ?? []))];
    return [{ id, kind, title, ...(round !== undefined && { round }), ...(sign && { sign }), ...(secret && { secret }), ...(note && { note }), ...(answers.length && { answers }),
      ...(list.every(one => one.undone) && { undone: true }),
      targets: list.flatMap(({ id, targets = [], undone, locked }) => targets.map(row => ({ ...row, own: { id, ...(undone && { undone }), ...(locked && { locked }) } }))) }];
  });
}

/** The journal of the GM, oldest first. log is longer than view.log once older entries have been asked for. */
export function journalOf(view: View, images: Pictures, log: readonly LogEntry[] = view.log ?? []): LogView[] {
  const entries = new Map(log.map(entry => [entry.id, entry]));
  const origin = (entry: LogEntry): string => {
    const undone = entry.undoes === undefined ? undefined : entries.get(entry.undoes);
    return undone ? origin(undone) : entry.cause;
  };
  return [...together(log, log.map(entry => told(view, images, entry, origin(entry)))), ...open(view, log).map(entry => told(view, images, entry))];
}

/** The view brings only the last entries. Everything read before stays, as long as there is no gap between them. */
export function mergeLog(kept: readonly LogEntry[], fresh: readonly LogEntry[]): LogEntry[] {
  const first = fresh[0], last = fresh.at(-1), end = kept.at(-1);
  if (!first || !last) return [];
  // The other campaign, a restored copy, or a break in the connection longer than the list.
  if (!end || end.n > last.n || end.n + 1 < first.n || kept.some(e => e.n === first.n && e.id !== first.id)) return [...fresh];
  // The game has gone back to a save: other entries belong to it now, and an undoing left behind undoes nothing.
  if (wentBack(fresh, end.n)) return [...fresh];
  const older = kept.filter(e => e.n < first.n), taken = new Set<string>();
  const all = [...older, ...fresh];
  // The mark of an entry outside the view is counted as the server does: an undone undo gives its entry back.
  for (const { id, undoes, past } of all.toReversed()) if (undoes && !past && !taken.has(id)) taken.add(undoes);
  return all.map(entry => {
    if (entry.n >= first.n || entry.past || !!entry.undone === taken.has(entry.id)) return entry;
    const { undone: _was, ...plain } = entry;
    return taken.has(entry.id) ? { ...plain, undone: true } : plain;
  });
}
