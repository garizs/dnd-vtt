import { trialPath } from '../../shared/src/table/trial.ts';

/** Where the table of this window stands: '' for the real one, see server/src/trial.ts for the other. */
export const standOf = (pathname: string): string => pathname.startsWith(trialPath + '/') ? trialPath : '';
export const stand = typeof location === 'undefined' ? '' : standOf(location.pathname ?? '');
/** This window is «Испытать»: nothing of the campaign, of its saves and of the phones is here. */
export const trial = stand !== '';

export type Mode = 'gm' | 'play' | 'display' | 'home';

/** `/gm`, `/play`, `/display` (ТЗ, раздел 8); `/j/<code>` is the QR join link and opens the player mode. */
export function modeFromPath(pathname: string): Mode {
  const first = pathname.slice(standOf(pathname).length).split('/').filter(Boolean)[0];
  switch (first) {
    case 'gm':
      return 'gm';
    case 'play':
    case 'j':
      return 'play';
    case 'display':
      return 'display';
    default:
      return 'home';
  }
}
