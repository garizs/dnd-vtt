import type { View } from '../../shared/src/table/protocol.ts';
import { msg } from '../src/table/i18n.ts';
import { waitText } from '../src/table/links.ts';

/** Where the hero of this phone is played: at the table that is open, nowhere until his campaign is back, or on another phone. */
export type Place = 'here' | 'elsewhere' | 'taken';

/** The GM has put the own hero aside: no map, no turn, the sheet goes on. */
export const isAside = ({ self, aside }: Pick<View, 'self' | 'aside'>): boolean => !!self && !!aside?.includes(self);

/** Whether this view tells of a fight or of the gathering for one. Behind the curtain there is no queue in it, and the
 * sheet alone says that a fight is on, see sheetPart of the server. A gathering there is not told of at all. */
export const inFight = (view?: Pick<View, 'initiative' | 'initiativeCall' | 'muster' | 'sheet'>): boolean =>
  !!(view?.initiative || view?.initiativeCall || view?.muster || view?.sheet?.fights);

/** Why there is no map, or what the fight waits for. Not an error: the sheet works. */
export function closedWord(view: Pick<View, 'self' | 'aside' | 'curtain' | 'fogged' | 'paused' | 'hold'> | undefined, place: Place): string | undefined {
  if (place === 'elsewhere') return msg('Идёт другая кампания');
  if (place === 'taken') return msg('Герой открыт на другом телефоне');
  if (!view) return;
  if (isAside(view)) return msg('Мастер убрал героя с карты');
  if (view.curtain) return msg('Карта закрыта');
  if (view.fogged) return msg('Героя пока нет на карте');
  if (view.paused) return msg('Смотрите на общий экран');
  return waitText(view);
}
