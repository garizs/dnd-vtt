import type { View } from '@vtt/shared/table/protocol.ts';

/** What keeps the QR off the TV while the GM has asked for it. The curtain has room for it, a picture has none,
 * and the screen of a fight leaves the whole width to the map. */
export function qrWaits(view: View): 'picture' | 'fight' | undefined {
  if (view.curtain) return undefined;
  if (view.presentation) return 'picture';
  const shown = view.live ?? view.preview;
  return shown?.initiative || shown?.muster ? 'fight' : undefined;
}
