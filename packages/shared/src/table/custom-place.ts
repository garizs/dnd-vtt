import { condition } from '@garizs/dnd-core/active';
import { parseDice } from '@garizs/dnd-core/dice';
import type { Dice, Effect, Hazard, Placed, Reach } from '@garizs/dnd-core/mechanic';
import type { CustomPlace } from './field.ts';

/* What the GM makes up, in the terms of Core. The screen shows its number and checks the formula the same way the server does. */

/** A formula as dice of the model, at most 50 in all. undefined: this is no damage. */
export function diceOf(text: string): (Dice | { fixed: number })[] | undefined {
  try {
    const { dice, flat } = parseDice(text), count = dice.reduce((sum, { n }) => sum + n, 0);
    if (dice.some(({ n, d }) => n < 1 || d < 2 || d > 1000) || count > 50 || Math.abs(flat) > 9999) return;
    if (!dice.length) return flat > 0 ? [{ fixed: flat }] : undefined;
    return dice.map(({ n, d }, i) => ({ n, d, ...(!i && flat && { plus: flat }) }));
  } catch { return; }
}
/** The GM's own place. It strikes for every cell and at the start of a turn, like the ready ones: docs/rules/combat.md, «Места на поле». A trap has
 * gone off on the step, and the start of a turn is nothing to it.
 * The formula has been checked: see the command. */
export function customPlaced({ name, art, damage, save, condition: state, difficult, heavy, closed, height, trap }: CustomPlace): Placed {
  const effects: Effect[] = [
    ...(damage ? [{ kind: 'damage' as const, parts: diceOf(damage.dice)!.map(dice => ({ dice, type: damage.type })) }] : []),
    ...(state ? [{ kind: 'apply' as const, effect: condition(state, [{ leave: true }]) }] : []),
  ];
  const hazard: Hazard = save
    ? { check: { kind: 'save', ability: save.ability, dc: { fixed: save.dc }, ...(save.half && { half: true }) }, outcome: { fail: effects } }
    : { outcome: { always: effects } };
  const inside: Reach = { ...(effects.length && { step: hazard, ...(!trap && { turnStart: hazard }) }), ...(difficult && { terrain: 'difficult' }), ...(heavy && { sight: 'blocked' }) };
  return { kind: 'zone', name, art, cells: { shape: 'cube', size: 5, ...(height !== undefined && { height }) }, occupies: false, until: [{ manual: true }],
    ...(Object.keys(inside).length && { inside }), ...(closed && { blocks: ['move'] }) };
}
