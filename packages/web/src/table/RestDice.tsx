import type { RollInput, RollPlan } from '@garizs/dnd-core/mechanic';
import * as rules from '@garizs/dnd-core/plan';
import { DiceEntry } from '@garizs/dnd-ui/DiceEntry';
import { useMemo } from 'react';
import type { HitDie, RestChange } from '../../../shared/src/table/rest.ts';
import { msg } from './i18n.ts';

export type OwnRoll = NonNullable<Extract<RestChange, { kind: 'die' }>['roll']>;

/** song: the die a bard adds to the first one of this rest, PHB RU p. 54. */
export function hitDicePlan(die: HitDie, song?: HitDie): RollPlan {
  const one = (label: string, d: HitDie) => ({ label, dice: { n: 1, d }, ...(song && { source: label }) }), title = msg('Кость хитов');
  return rules.planDamage(title, [one(title, die), ...(song ? [one(msg('Песнь отдыха'), song)] : [])]);
}
/** The table wants the faces: Constitution is added where the rest is counted. */
export function facesOf(input: RollInput): OwnRoll {
  const [face = 0, song] = 'faces' in input ? input.faces : 'sums' in input ? input.sums : input.totals;
  return { face, ...(song !== undefined && { song }) };
}

/** The player's own hit die. The table can always throw it instead. */
export function RestDice({ die, song, disabled, error, onRoll, onClose }: {
  die: HitDie; song?: HitDie; disabled: boolean; error?: string; onRoll(roll?: OwnRoll): void; onClose(): void;
}) {
  const plan = useMemo(() => hitDicePlan(die, song), [die, song]);
  return <DiceEntry {...{ plan, rules, error, onClose }} mode="hand" pending={disabled} onSubmit={input => onRoll(facesOf(input))} onTable={() => onRoll()} />;
}
