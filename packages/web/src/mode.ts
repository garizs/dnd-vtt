export type Mode = 'gm' | 'play' | 'display' | 'home';

/** `/gm`, `/play`, `/display` (ТЗ, раздел 8); `/j/<code>` is the QR join link and opens the player mode. */
export function modeFromPath(pathname: string): Mode {
  const first = pathname.split('/').filter(Boolean)[0];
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
