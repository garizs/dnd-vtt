import { skills } from '@garizs/dnd-core/skills/kit/index';
import { abilities } from '@garizs/dnd-core/character';
import type { Answer, Question, World } from '@garizs/dnd-core/engine/world';
import type { RollInput, RollPlan } from '@garizs/dnd-core/mechanic';
import type { Bad } from '@vtt/shared/table/field.ts';
import type { BattleForecast } from '@vtt/shared/table/battle.ts';
import { resolve } from '@garizs/dnd-core/engine/battle';
import { overlaps, spanOf } from '@garizs/dnd-core/geometry/grid';
import { legendary, type AnswerPreview, type Choice, type Prompt } from '@vtt/shared/table/prompts.ts';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import { resumeBattle, type Asked, type BattleAccess, type Decision, type OpenBattle } from './battle-run.ts';

export type BattleSeat = BattleAccess & {
  visible: (id: string) => boolean;
  hidden?: (id: string) => boolean;
  enemyDice?: (id: string) => boolean;
  seesSite?: (id:string) => boolean;
  caption?: (command: OpenBattle['command']) => string | undefined;
  near?: (actor: string, id: string) => boolean;
  effect?: (who: string, key: string) => string | undefined;
  action?: (key: string) => string | undefined;
  asHero?: (id: string) => ReadonlySet<string> | undefined;
  name?: (id: string) => string | undefined;
  /** Слова о чужом умении, как их слышит это место. */
  aloud?: <T extends object>(who: string, key: string | undefined, said: T) => T;
  atPlace?: (id: string, point: { x: number; y: number }) => string | undefined;
};
type Reply = Extract<Command, { type: 'answerPrompt' }>;
type Roll = Extract<Question, { kind: 'roll' }> & { plan?: RollPlan };
type ReadRoll = (q: Roll, roll: RollInput) => { answer: Answer } | { bad: Bad };
type Choices = Extract<Question, { kind: 'choose' | 'target' | 'reaction' }>;

/** Нумеруем только доступные варианты. Позиция скрытой цели в списке не выдаёт её присутствия. */
function options(q: Choices, seat: BattleSeat) {
  return q.options.filter(o => q.kind !== 'target' || seat.visible(o.id));
}

const fixedIds = (q: Choices) => q.knockout || q.who === 'gm' && q.kind === 'target' || q.kind === 'reaction' && q.options.some(o => o.id === 'strike' || o.id === 'release');
function choices(q: Choices, seat: BattleSeat): Choice[] {
  const buttons = options(q, seat).map((o, i): Choice => {
    const costs = o.costs ?? [];
    const slot = costs.find(c => c.kind === 'slot')?.level;
    const pool = costs.find(c => c.kind === 'pool'), legend = costs.find(c => c.kind === 'legendary');
    return {
      id: fixedIds(q) ? o.id : String(i), label: seat.name?.(o.id) ?? o.name, ...(q.kind === 'target' && { at: o.id }),
      ...(slot !== undefined && { slot }),
      ...('armor' in o && typeof o.armor === 'number' && { armor:o.armor }),
      ...(costs.some(c => c.kind === 'reaction') && { reaction: true }),
      ...(pool && { pay: { id: String(i), name: pool.name ?? o.name, n: pool.count } }),
      ...(legend && { pay: { id: legendary, name: 'Легендарное действие', n: legend.count, mark: 'crown' as const } }),
      ...(o.note && { does: o.note }), ...(o.signs && { signs: o.signs }), ...(o.art && { art: o.art }), ...(o.card && { card: o.card }),
    };
  });
  // Ход уже закончен: отказаться значит просто идти дальше.
  if (q.min === 0) buttons.push({ id: 'pass', pass: true, ...(buttons.some(b => b.pay?.id === legendary) && { label: 'Пропустить' }) });
  return buttons;
}

function rollTitle(command: OpenBattle['command'], q: Roll, seat: BattleSeat) {
  if (command.type === 'manual' && command.change.op === 'check') {
    const { skill } = command.change;
    return Object.values(skills).find(s => s.id === skill)?.name ?? q.title;
  }
  if (q.deathSave) return 'Спасбросок от смерти';
  if (q.purpose === 'save') return 'Спасбросок';
  const say = (text: string) => seat.aloud?.(q.who, command.type === 'use' ? command.skill : q.source, { label: text }).label ?? text;
  if (q.who === command.actor) return say(seat.caption?.(command) ?? q.title);
  return say(q.title);
}

/** Открываем только имя участника и объявленное действие. Названия спасбросков,
 * скрытых источников и наложений остаются в адресованном вопросе. */
export function rolling(open: OpenBattle & { issued: Command }, seat: BattleSeat) {
  const { command, issued } = open, gm = seat.by === 'gm';
  if (!gm && issued.type === 'battle' && issued.private && seat.by !== open.by) return [];
  return open.asked.flatMap(({ question: q }) => {
    if (!gm && 'gm' in q && q.gm) return [];
    if (q.kind !== 'roll' || seat.digital(q.who) || !seat.visible(q.who)) return [];
    if (!gm && ((issued.type === 'askCheck' || issued.type === 'health' || q.purpose === 'other' || q.purpose === 'check' ||
        q.deathSave || q.purpose === 'save' && seat.enemyDice?.(q.who)) && !seat.controls(q.who) ||
        q.effect && !seat.controls(q.who) || !seat.visible(command.actor) && q.purpose !== 'save')) return [];
    return [{ id: q.who, label: rollTitle(command, q, seat) }];
  });
}

/** Чьего ответа ждёт бой: игроку видно, почему ничего не происходит. О закрытых действиях стол молчит. */
export function awaited(open: OpenBattle & { issued: Command }, heroes: readonly { id: string; name: string; kind?: string }[], seat: BattleSeat): Pick<View, 'waitingFor' | 'waitingForGM'> {
  const { issued, asked } = open;
  if (issued.type === 'battle' && issued.private && open.by !== seat.by || issued.type === 'askCheck' && issued.secret) return {};
  const others = asked.map(a => a.question).filter(q => q.gm || !seat.controls(q.who));
  const names = heroes.filter(t => t.kind === 'hero' && others.some(q => !q.gm && q.who === t.id)).map(({ id, name }) => ({ id, name }));
  return { ...(names.length && { waitingFor: names }),
    ...(others.some(q => q.gm || !names.some(({ id }) => id === q.who)) && { waitingForGM: true as const }) };
}

const drawing = (key?: string) => key && /^(skill|spell):/.test(key) ? key.replace(/^skill:/, 'feature:') : undefined;
export function battlePrompts(open: (OpenBattle & { issued?: Command }) | undefined, seat: BattleSeat): Prompt[] {
  if (!open) return [];
  return (open?.asked ?? []).flatMap(({ id, at, question: q }: Asked): Prompt[] => {
    const cause = q.kind === 'roll' ? q.cause : undefined;
    return promptsOf(open, seat, { id, at, question: q }).map(prompt => seat.aloud?.(cause?.actor ?? q.who, cause?.source ?? q.source, prompt) ?? prompt);
  });
}
function promptsOf(open: OpenBattle & { issued?: Command }, seat: BattleSeat, { id, at, question: q }: Asked): Prompt[] {
  if (!seat.controls(q.who) || 'gm' in q && q.gm && seat.by !== 'gm') return [];
  if (open?.issued?.type === 'battle' && open.issued.private && seat.by !== 'gm' && open.by !== seat.by && q.who === open.issued.id) return [];
  const attacker = 'attacker' in q && typeof q.attacker === 'string' ? q.attacker : undefined;
  const direct = attacker ?? open.command.actor;
  const by = direct && direct !== q.who && seat.visible(direct) && !(open?.issued?.type === 'battle' && open.issued.private)
    ? direct : undefined;
  const art = drawing(q.source);
  // Имя фигуры в заголовок ставит только стол: неопознанного игрок и здесь видит как «???».
  const about = 'target' in q && q.target && seat.visible(q.target) && seat.name?.(q.target);
  const common = { battle: true as const, id, at, to: q.who, label: about ? q.title + ' · ' + about : q.title, kind: q.kind, ...(art && { art }), ...(by && { by }) };
  switch (q.kind) {
    case 'roll': {
      const { plan }: Roll = q;
      const ability = abilities.find(a => a === q.ability);
      const privateRoll = open?.issued?.type === 'battle' && open.issued.private;
      const effect = q.effect && seat.effect?.(q.who, q.effect);
      if (q.effect && !effect && seat.by !== 'gm') return [];
      const held = q.focus && seat.controls(q.who) && seat.action?.(q.focus);
      // Чем бьют из завесы, не говорят ни имя, ни рисунок.
      const known = q.cause && (seat.by === 'gm' || !privateRoll && seat.visible(q.cause.actor) && (!q.cause.site || seat.seesSite?.(q.cause.site) || open.command.type==='move' && q.who===q.cause.actor && q.who===open.command.actor));
      const label = effect || held || (!q.cause ? rollTitle(open.command,q,seat) : known ? q.cause.name : 'Удар из завесы');
      // Приём чудовища называют словом, а запись о нём остаётся у мастера: у вопроса будет его лицо.
      const drawn = known && !effect && !held && q.cause!.source?.startsWith('spell:') && q.cause!.source;
      const requested = open.issued?.type === 'askCheck' ? open.issued : undefined;
      const dc = seat.by === 'gm' ? requested ? requested.dc : q.dc : undefined;
      const targets = direct === q.who && 'targets' in open.command && open.command.targets;
      const target = targets && targets.length === 1 && targets[0];
      const study = open.issued?.type === 'study' && open.issued;
      return [{ ...common, ...(drawn && { art: drawn }), label, kind: study ? 'study' : q.purpose, ...(held && { focus: true as const, art: drawing(q.focus) }),
        ...(study ? { target: study.target } : target && seat.visible(target) && { target }),
        ...(requested && { asked:true as const, ...(requested.secret && { quiet:true as const }) }),
        ...(seat.by === 'gm' && (privateRoll || 'gm' in q && q.gm || seat.hidden?.(q.who) || seat.enemyDice?.(q.who)) && { secret:true as const }), ...(dc != null && { dc }), ...(ability && { ability }), ...(plan && { plan }), choices: [{ id: 'roll' }] }];
    }
    case 'number': return [{ ...common, choices: [], input: { kind:'number', min:q.min, max:q.max } }];
    case 'point': return [{ ...common, choices: [], input: { kind: 'point', from: q.from, range: q.range, ...(q.width && { width: q.width }) } }];
    case 'target': case 'choose': case 'reaction': {
      const items = choices(q, seat);
      const n = items.filter(c => !c.pass).length;
      const limit = q.repeat && n ? q.max : Math.min(q.max, n);
      // Когда все допустимые ответы требуют знания скрытых целей, выбор остаётся мастеру.
      if (limit < q.min) return [];
      const blow = q.knockout ? { kind: 'knockout', label: seat.visible(q.knockout) && seat.name?.(q.knockout) || '???', event: open?.id } : {};
      const strike = (by || seat.by === 'gm') && (q as Choices & { strike?:Prompt['strike'] }).strike;
      return [{ ...common, ...blow, ...(strike && { strike }), choices: items, ...(q.max > 1 && {
        input: { kind: 'choices', min: q.min, max: limit, repeat: q.repeat },
      }) }];
    }
  }
}

/** Годится ли клетка: тот же расчёт, что и у ответа, но без записи. */
export function previewAnswer(world: World, open: OpenBattle & { issued?: Command }, seat: BattleSeat, { prompt, point, query }: AnswerPreview): BattleForecast {
  const said = { query, legal: false, costs: [], targets: [] }, q = open.asked.find(a => a.id === prompt)?.question;
  if (q?.kind !== 'point' || !battlePrompts(open, seat).some(p => p.id === prompt)) return said;
  if (!world.map.walkable(point, q.who)) return { ...said, reason: 'Место недоступно' };
  const result = resolve(world, open.command, { ...open.answers, [q.key]: point });
  if (result.kind !== 'invalid') return { ...said, legal: true };
  // Кого не видно, тот и прицелом себя не выдаёт: об отказе скажет сам ответ.
  const place = { ...point, width: q.width ?? 1 }, here = Object.values(world.state.actors).filter(a => !a.detached && overlaps({ x: a.position.x, y: a.position.y, width: spanOf(a.size as Parameters<typeof spanOf>[0]) }, place));
  return here.length && !here.some(a => seat.visible(a.id)) ? { ...said, legal: true } : { ...said, reason: result.reason };
}

export function battleReply(world: World, open: OpenBattle & {issued?:Command}, seat: BattleSeat, reply: Reply, read: ReadRoll):
  Decision | { kind: 'reject'; reason: 'roll'; bad: Bad } {
  const q = open.asked.find(a => a.id === reply.prompt)?.question;
  if (!q || seat.by !== 'gm' && ('gm' in q && q.gm ||
      open.issued?.type==='battle' && open.issued.private &&
      !battlePrompts(open,seat).some(p=>p.id===reply.prompt) && seat.controls(q.who)))
    return {kind:'reject',reason:'stale'};
  if (q.who !== reply.id || !seat.controls(q.who) || !battlePrompts(open, seat).some(p => p.id === reply.prompt)) return { kind: 'reject', reason: 'access' };
  const invalid = { kind: 'reject', reason: 'answer' } as const;
  const { choice, roll, point, n } = reply;
  const supplied = [roll, point, n, reply.choices].filter(x => x !== undefined).length;
  let answer: Answer;
  switch (q.kind) {
    case 'roll': {
      if (choice !== 'roll' || supplied !== Number(!!roll) || roll?.by === 'table') return invalid;
      if (!roll) answer = 'table';
      else {
        const result = read(q, roll);
        if ('bad' in result) return { kind: 'reject', reason: 'roll', bad: result.bad };
        answer = result.answer;
      }
      break;
    }
    case 'point':
      if (choice !== 'point' || supplied !== 1 || !point || !world.map.walkable(point, q.who)) return invalid;
      answer = point;
      break;
    case 'number':
      if (choice !== 'number' || supplied !== 1 || n === undefined) return invalid;
      answer = n;
      break;
    case 'target': case 'choose': case 'reaction': {
      if (supplied !== Number(choice === 'choices') || (choice === 'choices') !== (reply.choices !== undefined)) return invalid;
      if (choice === 'pass' && q.min !== 0) return invalid;
      const visible = options(q, seat);
      const selected: string[] = [];
      for (const index of reply.choices ?? (choice === 'pass' ? [] : [choice])) {
        const item = fixedIds(q) ? visible.find(o => o.id === index) : visible[Number(index)];
        if (!item || !fixedIds(q) && index !== String(Number(index))) return invalid;
        selected.push(item.id);
      }
      answer = selected;
      break;
    }
  }
  return resumeBattle(world, open, seat, reply.prompt, reply.id, answer, !!roll);
}
