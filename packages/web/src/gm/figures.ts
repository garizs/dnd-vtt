import type { MobTemplate, Origin } from '@vtt/shared/table/bestiary.ts';
import { canPlace, fits } from '@vtt/shared/table/footprint.ts';
import { defaultGrid, type Cell, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { onField } from '../table/battle-model.ts';
import type { Send } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';

/** The connection takes one command at a time: the next one leaves after the answer to the last.
 * A refusal stops the rest, and the GM reads why. */
export function sendAll(send: Send, [first, ...rest]: readonly Command[], done?: () => void) {
  if (first) send(first, () => sendAll(send, rest, done));
  else done?.();
}

const mobsOf = (tokens: readonly Token[]) => tokens.filter(t => t.kind === 'mob');
/** One press gives all of them the same state: somebody is still seen — hide everybody. */
export const allHidden = (tokens: readonly Token[]) => mobsOf(tokens).every(t => t.hidden);
export function hideCommands(tokens: readonly Token[]): Command[] {
  const hidden = !allHidden(tokens);
  return mobsOf(tokens).filter(t => !t.hidden === hidden).map(({ id }) => ({ type: 'hide', id, hidden }));
}

/** A creature taken from the list, to be put on the map with the next press. */
export type Taken = { mob: MobTemplate; hidden: boolean; /** Where it comes from, when it is the GM's own. */ origin?: Origin };
/** The figure it will be, for its size and its card. */
export const mobToken = ({ mob: { name, color, creature, speed, reach, hp, ac, note }, hidden }: Pick<Taken, 'mob' | 'hidden'>): Token => ({
  id: 'taken', kind: 'mob', name, color, portrait: null, x: 0, y: 0, ...(hidden && { hidden }), movement: { speed, spent: 0 }, reach,
  ...(hp !== null && { health: { current: hp, max: hp, temp: 0 } }), stats: { ac, note, creature },
  ...(creature && { figure: { size: creature.size, side: 'enemy', facing: 0 } }),
});
/** Two goblins of one name cannot be told apart in the queue. */
function freeName({ tokens }: View, name: string) {
  const known = new Set(tokens.map(t => t.name)), base = name.slice(0, 28);
  if (!known.has(name)) return name;
  let n = 2;
  while (known.has(base + ' ' + n)) n++;
  return base + ' ' + n;
}
/** Joins the fight at once: the table rolls its initiative. A string says why it cannot stand there. */
export function addCommand(view: View, taken: Taken, at: Cell): Command | string {
  const figure = mobToken(taken), { mob, hidden, origin } = taken, { color, image, speed, reach, hp, ac, note, creature } = mob;
  if (!fits(figure, view.grid ?? defaultGrid, at)) return msg('Не помещается');
  if (!canPlace(onField(view), figure, at)) return msg('Место занято');
  // Without a fight the table numbers them itself, and a hidden namesake does not show in the number.
  const name = view.initiative || view.initiativeCall ? freeName(view, mob.name) : mob.name;
  return { type: 'add', name, color, portrait: image, speed, reach, hp, ac, note, creature, at, hidden, roll: true, ...(origin && { origin }) };
}
