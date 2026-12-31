import { combinedRoll, type DamagePart } from '@garizs/dnd-core/combat';
import type { PlanGroup, RollInput, RollPlan, RollResult } from '@garizs/dnd-core/mechanic';
import { damageParts, keptFaces, resolveRoll, rollBounds, type RollRefusal } from '@garizs/dnd-core/plan';
import type { Question, Answer } from '@garizs/dnd-core/engine/world';
import type { OwnAnswer } from '@vtt/shared/table/prompts.ts';
import type { CombatRoll, CombatEvent } from '@vtt/shared/table/combat-result.ts';
import { rollDice, type RollMode } from '@vtt/shared/table/dice.ts';
import type { Bad } from '@vtt/shared/table/field.ts';


const signed = (n: number) => n > 0 ? '+' + n : n < 0 ? String(n) : '';

/** «2d6+4». pair: the second d20 of an advantage is a part of the mode and not of the text. */
function textOf({ dice, flat }: PlanGroup, pair = false) {
  const terms: { n: number; d: number }[] = [];
  for (const { d, negative } of pair ? dice.slice(1) : dice) {
    const last = terms.at(-1), one = negative ? -1 : 1;
    if (last?.d === d && last.n * one > 0) last.n += one;
    else terms.push({ n: one, d });
  }
  return terms.map(({ n, d }, i) => (n < 0 ? '-' : i ? '+' : '') + Math.abs(n) + 'd' + d).join('') + signed(flat);
}
const drawn = (group: PlanGroup, faces: readonly number[], mode: RollMode = 'normal') => {
  let i = 0;
  return rollDice({ kind: 'digital', formula: textOf(group, mode !== 'normal'), mode }, () => faces[i++]!);
};

/** A d20 thrown again shows the face that has stayed. A rerolled or raised die of damage has no place in the text of a formula: then the total speaks for itself. */
const facesOf = (plan: RollPlan, { faces }: RollResult) => plan.kind !== 'damage' ? faces && keptFaces(plan, faces)
  : plan.groups.every(({ dice }) => dice.every(die => !die.reroll && !die.min)) ? faces : undefined;

/** Damage by type, each with its own faces where they are known. */
function partsOf(plan: RollPlan, result: RollResult): DamagePart[] {
  const known = facesOf(plan, result);
  let at = 0;
  return damageParts(plan, result).map((part, i) => {
    const group = plan.groups[i]!, faces = known?.slice(at, at += group.dice.length);
    const roll = faces?.length ? drawn(group, faces) : undefined;
    return roll ? { type: part.type, roll: { ...roll, total: part.roll.total } } : part;
  });
}

/** What has been thrown, as every screen draws it. Known faces look the same whoever has thrown them. */
export function rollOf(plan: RollPlan, result: RollResult): CombatRoll {
  const damage = plan.kind === 'damage' ? combinedRoll(partsOf(plan, result)) : undefined;
  const faces = facesOf(plan, result), roll = faces && (damage ?? drawn(plan.groups[0]!, faces, plan.mode));
  if (roll?.kind === 'digital') return result.by === 'table' ? roll : { ...roll, by: 'hand' };
  const { natural } = result;
  return { kind: 'physical', total: damage?.total ?? result.total, ...(natural !== undefined && { natural }) };
}

/** What to tell whoever has named impossible dice: the limits, or the faces one of which has to be named. */
function badOf(plan: RollPlan, input: RollInput, why: RollRefusal): Bad {
  if (why.error === 'natural') return { faces: why.faces };
  if (why.error === 'range') return { min: why.min, max: why.max };
  // The die that is missing, or the one that has no such face. The dice of one part stand in the order of the plan.
  const missing = why.error === 'count' ? why.next?.die : 'faces' in input ? plan.groups.flatMap(g => g.dice)[why.at] : undefined;
  if (missing) return { min: 1, max: missing.d };
  const [min, max] = rollBounds(plan).total;
  return { min, max };
}

/** Own dice against the plan: PHB RU p. 173. The bonus comes from the plan and never from the sender. */
export function resolveInput(plan: RollPlan, input: RollInput): { roll: CombatRoll; result: RollResult } | { bad: Bad } {
  // Only the table itself throws for the table.
  const given: RollInput = 'faces' in input ? { by: 'hand', faces: input.faces } : input;
  const answer = resolveRoll(plan, given);
  return answer.ok ? { roll: rollOf(plan, answer.result), result: answer.result } : { bad: badOf(plan, given, answer) };
}

/** За занавесом игрок получает квитанцию только за собственные грани.
 * Повтор результата из журнала раскрыл бы цель и модификаторы противника. */
/** blow: удар, которым ответили на этот вопрос, если его уже бросил стол. */
export function ownRoll(who: string, q: Question, answer: Answer | undefined, event?: CombatEvent, blow?: CombatEvent): OwnAnswer | undefined {
  // Тайна проверки — её итог. Свой спасбросок от урона, введённого мастером, герой видит.
  if (q.who !== who || event?.secret && (q.kind !== 'roll' || q.purpose === 'check')) return;
  const own = event?.results.find(r => r.id === who);
  const struck = q.kind === 'reaction' && !blow?.secret && blow?.results.find(r => r.attack);
  if (struck) return { attack: struck.attack, hit: struck.hit, critical: struck.critical };
  if (q.kind === 'reaction' && own?.hit !== undefined)
    return { hit: own.hit, critical: own.critical };
  if (q.kind !== 'roll' || !q.plan || !answer) return;
  let input: RollInput;
  if (Array.isArray(answer) && answer.every(n => typeof n === 'number')) input = { by: 'table', faces: answer };
  else if (typeof answer === 'object' && 'by' in answer) input = answer;
  else return;
  const read = resolveRoll(q.plan, input);
  if (!read.ok) return;
  const roll = rollOf(q.plan, read.result);
  switch (q.purpose) {
    case 'attack': {
      const strike = event?.actor === who && event.results.find(r => r.attack);
      return { attack: roll, ...(strike && { hit: strike.hit, critical: strike.critical }) };
    }
    case 'damage': return { damage: roll, damageParts: partsOf(q.plan, read.result) };
    case 'heal': return { healing: roll };
    case 'save': {
      // Удар мог потребовать два спасброска: от самого действия и на концентрацию после урона.
      const row = [own?.after, own].find(r => r?.save && r.save.total === roll.total) ?? own;
      return { save: roll, saved: row?.saved };
    }
    case 'check': return { check: roll };
    default: return;
  }
}

