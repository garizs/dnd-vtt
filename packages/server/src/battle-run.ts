import { randomInt, randomUUID } from 'node:crypto';
import { resolve } from '@garizs/dnd-core/engine/battle';
import { applyChanges, type Change } from '@garizs/dnd-core/engine/changes';
import { request } from '@garizs/dnd-core/engine/use';
import { Invalid, Run, validAnswer, type Episode } from '@garizs/dnd-core/engine/runtime';
import type { Answer, Command, Notice, Question, State, World } from '@garizs/dnd-core/engine/world';
import { throwing, type Throwing } from './throwing.ts';

/** Серверная запись. Номер вопроса на проводе не содержит ключа броска или номера скрытой цели. */
export type Asked = { id: string; at: number; question: Question };
export type OpenBattle = {
  id: string;
  by: string;
  command: Command;
  sequence: number;
  answers: Record<string, Answer>;
  asked: Asked[];
  /** Для отката одного ответа храним его ключ и ключи сделанных следом автоматических бросков. */
  steps?: { id: string; keys: string[] }[];
  answered: { by: string; who: string; byHand?: true }[];
};
export type Decision =
  | { kind: 'reject'; reason: 'stale' | 'invalid' | 'access' | 'roll' | 'answer' | 'range' | 'unseen' | 'blocked' | 'dead' }
  | { kind: 'ask'; pending: OpenBattle; notices: Notice[]; episodes?: Episode[] }
  | { kind: 'done'; state: State; changes: Change[]; notices: Notice[]; record: OpenBattle; episodes?: Episode[] };

/** Служебный хвост без единого события (отметка очереди, открытая ловушка, слово мастеру)
 * принадлежит тому, что случилось перед ним: пустой строки в журнале не нужно. */
const tidy = (list: Episode[] | undefined, notices: Notice[]) => list?.reduce<Episode[]>((out, part) => {
  const last = out.at(-1);
  const silent = notices.slice(part.first, part.end).every(n => n.kind === 'reveal' || n.kind === 'tell');
  if (last && silent && (part.first === part.end || part.changes.every(c => c.kind === 'clock'))) out[out.length - 1] = { ...last, end: part.end, changes: [...last.changes, ...part.changes] };
  else out.push(part);
  return out;
}, []);

export type BattleAccess = {
  /** Номер занятого места. Ключ нужен только при подключении, здесь его нет. */
  by: string;
  controls: (id: string) => boolean;
  /** Чьи кости во время этой попытки бросает стол. */
  digital: (id: string) => boolean;
};

/** Размер того, кто встанет, вопроса не меняет: заданный до обновления программы остаётся тем же. */
const plain = (q: Question) => JSON.stringify(q.kind === 'point' ? { ...q, width: undefined } : q);
const sameQuestion = (a: Question, b: Question) => plain(a) === plain(b);
const dice = (q: Extract<Question, { kind: 'roll' }>): number[] => {
  throwing.publish({ title: q.title, who: q.who } satisfies Throwing);
  return q.plan?.groups.flatMap(g => g.dice.map(d => randomInt(1,d.d + 1))) ??
    Array.from({ length: q.count }, () => randomInt(1, q.sides + 1));
};

/** Ни одно промежуточное изменение не попадает в мир. Вопросы одного пакета независимы.
 * Цифровые кости заносим в те же ответы до следующего пересчёта. */
function run(world: World, attempt: OpenBattle, access: BattleAccess): Decision {
  // Защита сетевого обработчика от неисправной цепочки автоматических вопросов.
  const maximumAutomaticRounds = 512;
  for (let i = 0; i < maximumAutomaticRounds; i++) {
    const result = resolve(world, attempt.command, attempt.answers);
    if (result.kind === 'invalid') return { kind: 'reject', reason: result.code ?? 'invalid' };
    if (result.kind === 'done') {
      const { changes, notices } = result, episodes = tidy(result.episodes, notices);
      return { kind: 'done', state: applyChanges(world.state, changes), changes, notices, episodes, record: { ...attempt, asked: [] } };
    }
    const questions: Asked[] = [];
    let rerun = false;
    for (const question of result.questions) {
      if (Object.hasOwn(attempt.answers, question.key)) return { kind: 'reject', reason: 'invalid' };
      const previous = attempt.asked.find(a => a.question.key === question.key);
      if (previous && sameQuestion(previous.question, question)) {
        questions.push(previous);
      } else if (question.kind === 'roll' && access.digital(question.who)) {
        attempt.answers[question.key] = dice(question);
        rerun = true;
      } else questions.push({ id: randomUUID(), at: Date.now(), question });
    }
    attempt.asked = questions;
    if (!rerun) return questions.length ? { kind: 'ask', pending: attempt, notices: result.notices, episodes: tidy(result.episodes, result.notices) } : { kind: 'reject', reason: 'invalid' };
  }
  return { kind: 'reject', reason: 'invalid' };
}

/** Независимая запись (проверка мастера или посторонняя фигура) не должна
 * поменять ни один прежний вопрос, включая уже отвеченные кости. Сравниваем
 * шаги повторного расчёта до и после записи, без единой новой грани. */
export function carryQuestions(before: World, after: World, open: OpenBattle): boolean {
  const sequence = after.state.clock.sequence, was = before.state.clock.sequence;
  // Номер решения стоит в начале ключа. После отмены мир мог уйти от номера, под которым вопрос записан.
  const shift = (key: string, from: number, to: number) => key.startsWith(from + 1 + '/') ? to + 1 + key.slice(String(from + 1).length) : key;
  const kept = (key: string) => shift(key, was, open.sequence), renamed = (key: string) => shift(key, open.sequence, sequence);
  const old: Record<string, Answer> = {}, next: Record<string, Answer> = {};
  for (let i = 0; i <= Object.keys(open.answers).length; i++) {
    const earlier = resolve(before, open.command, old);
    const later = resolve(after, open.command, next);
    if (earlier.kind !== 'ask' || later.kind !== 'ask' || earlier.questions.length !== later.questions.length) return false;
    let added = false;
    for (const q of earlier.questions) {
      const key = shift(q.key, was, sequence);
      if (!later.questions.some(p => sameQuestion({ ...q, key }, p))) return false;
      const answer = open.answers[kept(q.key)];
      if (answer === undefined) continue;
      old[q.key] = next[key] = answer;
      added = true;
    }
    if (added) continue;
    if (Object.keys(old).length !== Object.keys(open.answers).length ||
      !open.asked.every(a => earlier.questions.some(q => sameQuestion({ ...q, key: kept(q.key) }, a.question)))) return false;
    open.answers = next;
    for (const step of open.steps ?? []) step.keys = step.keys.map(renamed);
    for (const a of open.asked) a.question.key = renamed(a.question.key);
    open.sequence = sequence;
    return true;
  }
  return false;
}

/** Метод используется только после проверки разрешённой серверной правки своей фигуры. */
export function approvedCorrection(world: World, command: Extract<Command, { type: 'manual' }>, access: BattleAccess): Decision {
  if (!access.controls(command.actor)) return { kind: 'reject', reason: 'access' };
  return run(world, { id: randomUUID(), by: access.by, command, sequence: world.state.clock.sequence,
    answers: {}, asked: [], answered: [] }, access);
}

export function playBattle(world: World, command: Command, access: BattleAccess): Decision {
  const { by } = access;
  const actor = command.type === 'use' && command.by || command.actor;
  if (!access.controls(actor) || (command.type === 'manual' || command.type === 'enroll' || command.type === 'start' || command.type === 'stop' ||
      command.type === 'rest' && command.all) && by !== 'gm') return { kind: 'reject', reason: 'access' };
  if (command.type === 'use') {
    try {
      const f = request(new Run(world), command);
      if (!access.controls(f.by)) return { kind: 'reject', reason: 'access' };
    } catch (error) {
      if (error instanceof Invalid) return { kind: 'reject', reason: error.code ?? 'invalid' };
      throw error;
    }
  }
  return run(world, { id: randomUUID(), by, command, sequence: world.state.clock.sequence,
    answers: {}, asked: [], answered: [] }, access);
}

/** Отвечаем на один выданный сервером вопрос. Прежняя попытка остаётся нетронутой,
 * в том числе при отказе движка или ошибке записи. */
export function resumeBattle(world: World, pending: OpenBattle, access: BattleAccess, id: string,
  who: string, answer: Answer | 'table', hand = false): Decision {
  const entry = pending.asked.find(a => a.id === id);
  if (!entry || pending.sequence !== world.state.clock.sequence) return { kind: 'reject', reason: 'stale' };
  const q = entry.question;
  if (who !== q.who || !access.controls(who) || 'gm' in q && q.gm && access.by !== 'gm') return { kind: 'reject', reason: 'access' };
  const current = resolve(world, pending.command, pending.answers);
  if (current.kind !== 'ask' || !current.questions.some(next => sameQuestion(q, next))) return { kind: 'reject', reason: 'stale' };
  const value = answer === 'table' && q.kind === 'roll' ? dice(q) : answer;
  if (!validAnswer(q, value)) return { kind: 'reject', reason: q.kind === 'roll' ? 'roll' : 'answer' };
  const result = run(world, { ...pending, answers: { ...pending.answers, [q.key]: value },
    answered: [...pending.answered, { by: access.by, who, ...(hand && { byHand: true }) }] }, access);
  if (result.kind === 'ask') {
    const keys = Object.keys(result.pending.answers).filter(key => !Object.hasOwn(pending.answers, key));
    result.pending.steps = [...pending.steps ?? [], { id: randomUUID(), keys }];
  }
  return result;
}

/** Отменяем только последний ответ до завершения действия. Номера вопросов
 * новые, чтобы запоздавший пакет не принял за игрока тот же выбор второй раз. */
export function previousAnswer(world: World, open: OpenBattle, ticket: string): boolean {
  const last = open.steps?.at(-1);
  if (!last || last.id !== ticket || open.sequence !== world.state.clock.sequence) return false;
  const answers = { ...open.answers };
  for (const key of last.keys) delete answers[key];
  const result = resolve(world, open.command, answers);
  if (result.kind !== 'ask' || !result.questions.length) return false;
  open.answers = answers;
  open.asked = result.questions.map(question => ({ id: randomUUID(), at: Date.now(), question }));
  open.steps?.pop();
  open.answered.pop();
  return true;
}
