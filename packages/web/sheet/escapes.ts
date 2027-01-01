import { formatDice } from '@garizs/dnd-core/notation';
import type { Token } from '../../shared/src/table/protocol.ts';
import { msg } from '../src/table/i18n.ts';
import { abilityNames } from '../src/table/mechanic-row.ts';

/* How the hero can break free, in words. The table does not tell the player how hard it is. Read by the guest without a sheet too. */

type Escape = NonNullable<Token['escapes']>[number];
/** undefined: the GM decides what is thrown. Empty: nothing is, the action is the whole price. */
export function abilitiesIn({ abilities, die }: Escape) {
  const names = abilities?.map(id => abilityNames[id]).join(msg(' или '));
  return names && die ? names + ' +' + formatDice({ flat: 0, dice: [{ n: 1, d: die }] }) : names;
}
/** The line under the effect itself. */
export function wayOut(escape: Escape): string {
  const abilities = abilitiesIn(escape);
  return abilities ? msg`Вырваться: ${abilities}` : msg('Вырваться');
}
