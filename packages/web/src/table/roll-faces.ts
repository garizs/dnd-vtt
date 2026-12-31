import type { DieFace } from '@garizs/dnd-ui/model';
import type { CombatRoll } from '../../../shared/src/table/combat-result.ts';
import { parseFormula } from '../../../shared/src/table/dice.ts';

export type Face = DieFace & { type?: string };

/** How long one die turns, a little longer than the animations of RolledDice and FieldEffect. Milliseconds. */
export const dieMs = 800;

/** Only confirmed faces. A physical result and the sum of a creature have none. */
export function facesOf(roll: CombatRoll | undefined, type?: string): Face[] {
  if (roll?.kind !== 'digital') return [];
  const terms = parseFormula(roll.formula)?.terms;
  return roll.groups.flatMap(({ sign, values, dropped }, i) => {
    const d = terms?.[i]?.sides;
    return d ? values.map((v, j) => ({ d, v, ...(dropped === j && { dropped: true }), ...(sign < 0 && { negative: true }), ...(type && { type }) })) : [];
  });
}
