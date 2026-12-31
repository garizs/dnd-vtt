import type { FaceView } from '@garizs/dnd-ui/table/model';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import { faceOf, type Pictures } from '../table/battle-model.ts';
import { msg } from '../table/i18n.ts';

/* The new level as the GM gives it. Who may grow and what comes of it is decided by the server and by the player. */

export const afterFight = msg('После боя');
/** Said before the press: the player will not be able to choose anything there. */
export const noBooks = msg('Нужен новый файл из дома: данных книги нет');
/** The GM may prepare one scene while the group fights in another. */
export const inFight = (view: View): boolean => [view, view.live].some(shown => !!(shown?.initiative || shown?.initiativeCall || shown?.muster));

export type LevelRow = { face: FaceView; level: number; /** Allowed, or possible now. */ to: number; state: 'can' | 'given' | 'choosing' | 'top'; short?: true; aside?: true };
/** Every hero with a sheet, in the order of the list. */
export function levelRows(view: View, images: Pictures): LevelRow[] {
  return view.tokens.flatMap((token): LevelRow[] => {
    const desk = view.heroDesk?.[token.id];
    if (!desk) return [];
    const { level, grow, choosing, short } = desk;
    return [{ face: { ...faceOf(token, images), side: undefined }, level, to: grow ?? level + 1,
      // PHB RU p. 15: there is nothing above level 20.
      state: grow !== undefined ? choosing ? 'choosing' : 'given' : level >= 20 ? 'top' : 'can',
      ...(short && { short }), ...(view.aside?.includes(token.id) && { aside: true as const }) }];
  });
}

export const levelCommand = (kind: 'grant' | 'revoke', ...heroes: string[]): Command => ({ type: 'level', change: { kind, heroes } });

type Desk = NonNullable<View['heroDesk']>[string];
/** The hero has reached the level he was allowed. Taken back or undone is no news. */
export const reached = (before: Desk | undefined, now: Desk | undefined): boolean =>
  before?.grow !== undefined && !!now && before.level < before.grow && now.level >= before.grow;
