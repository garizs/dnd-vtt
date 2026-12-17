import { z } from 'zod';

// Input and workload limits for the table, not character or combat rules.
export const formulaLimit = 64;
export const physicalLimit = 9999;
const maxDice = 50;
const maxSides = 1000;
const maxModifier = 9999;
export const mode = z.enum(['normal', 'advantage', 'disadvantage']);
export type RollMode = z.infer<typeof mode>;
type Term = { sign: number; count: number; sides?: number };

// PHB 2014 pp. 6–7 (dice notation). Accept Cyrillic к as well as Latin d.
// The sticky pattern consumes the whole expression, one signed term at a time.
export function parseFormula(input: string, mode: RollMode = 'normal') {
  if (input.length > formulaLimit) return;
  const text = input.trim().toLowerCase().replaceAll('к', 'd').replaceAll('−', '-');
  const term = /([+-]?) *(?:(\d*)d(\d+)|(\d+)) */y;
  const terms: Term[] = [];
  let dice = 0;
  let d20s = 0;
  let formula = '';
  while (term.lastIndex < text.length) {
    const match = term.exec(text);
    if (!match || (terms.length && !match[1])) return;
    const sign = match[1] === '-' ? -1 : 1;
    formula += sign < 0 ? '-' : terms.length ? '+' : '';
    if (match[3]) {
      const count = Number(match[2] || 1);
      const sides = Number(match[3]);
      dice += count;
      if (!count || dice > maxDice || sides < 2 || sides > maxSides) return;
      if (sides === 20) d20s += count;
      terms.push({ sign, count, sides });
      formula += count + 'd' + sides;
    } else {
      const count = Number(match[4]);
      if (count > maxModifier) return;
      terms.push({ sign, count });
      formula += count;
    }
  }
  const singleD20 = d20s === 1 && terms.some(t => t.sides === 20 && t.sign === 1);
  if (!dice || (mode !== 'normal' && !singleD20)) return;
  return { formula, terms, singleD20 };
}

const digital = z.strictObject({
  kind: z.literal('digital'), formula: z.string().max(formulaLimit), mode,
}).refine(roll => !!parseFormula(roll.formula, roll.mode));
const physical = z.strictObject({
  kind: z.literal('physical'), total: z.int().min(-physicalLimit).max(physicalLimit),
});
export const rollCommand = z.object({
  type: z.literal('roll'),
  targetId: z.uuid().optional(),
  visibility: z.enum(['public', 'gm']),
  roll: z.discriminatedUnion('kind', [digital, physical]),
});
export type RollCommand = z.infer<typeof rollCommand>;

type Group = { sign: number; values: number[]; dropped?: number };
type DigitalResult = z.infer<typeof digital> & { total: number; groups: Group[]; natural?: number };
export type Roll = {
  targetId?: string;
  id: string; authorId?: string; author: string; visibility: RollCommand['visibility']; at: number;
} & (DigitalResult | z.infer<typeof physical>);

// PHB 2014 p. 173 / SRD 5.1 p. 76, Advantage and Disadvantage.
// Only the d20 is rolled twice. Keep both faces and mark which one was discarded.
export function rollDice(request: z.infer<typeof digital>, face: (sides: number) => number): DigitalResult | undefined {
  const parsed = parseFormula(request.formula, request.mode);
  if (!parsed) return;
  let total = 0;
  let natural: number | undefined;
  const groups = parsed.terms.map(({ sign, count, sides }) => {
    const values = sides ? Array.from({ length: count }, () => face(sides)) : [count];
    let dropped: number | undefined;
    if (sides === 20 && parsed.singleD20) {
      if (request.mode !== 'normal') {
        values.push(face(sides));
        const keepFirst = request.mode === 'advantage' ? values[0]! >= values[1]! : values[0]! <= values[1]!;
        dropped = keepFirst ? 1 : 0;
      }
      natural = values[dropped === 0 ? 1 : 0];
    }
    values.forEach((value, index) => { if (index !== dropped) total += sign * value; });
    return { sign, values, dropped };
  });
  return { kind: 'digital', formula: parsed.formula, mode: request.mode, total, groups, natural };
}
