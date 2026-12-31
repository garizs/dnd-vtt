import { fullMap, maxZoom } from '@vtt/shared/table/camera.ts';
import { defaultGrid, type Camera, type Command, type View } from '@vtt/shared/table/protocol.ts';
import { msg } from '../table/i18n.ts';
import { restOpen } from '../table/rest-show.ts';
import { qrWaits } from '../table/qr-place.ts';
import { offStage } from './tool.ts';

/* The television as the GM leads it: what is on it, where it looks and why it cannot be turned now. */

const placeName = (view: View) => view.locations?.find(scene => scene.id === (view.activeId ?? view.locationId))?.name;

/** What the group sees now, in one line. */
export function onTv(view: View): string {
  if (view.curtain) return view.qr ? msg('Заставка и QR') : msg('Заставка');
  if (view.presentation) return view.presentation.caption ? msg`Картинка «${view.presentation.caption}»` : msg('Картинка');
  if (restOpen(view.rest)) return msg('Отдых группы');
  const name = placeName(view), map = name ? msg`Карта «${name}»` : msg('Карта');
  return view.qr && !qrWaits(view) ? map + msg(' и QR') : map;
}

/** Why the map on the television cannot be turned now. */
export const cameraWhy = (view: View): string | undefined => view.curtain ? msg('Заставка') : offStage(view) ?? (restOpen(view.rest) ? msg('Идёт отдых') : undefined);

/** The map of the television at 1920 x 1080, without the strip of the name. */
const tv = { width: 1920, height: 1004 };
/** The look of the GM for the television: everything the GM sees is there, as close as it can be. All in points of the window.
 * left, top: the corner of the map, cell: how wide one is. */
export function myLook({ grid = defaultGrid }: Pick<View, 'grid'>, { left, top, cell }: { left: number; top: number; cell: number }, window: { width: number; height: number }): Camera {
  const { cols, rows } = grid, whole = Math.min(tv.width / cols, tv.height / rows);
  const zoom = Math.min(maxZoom, Math.max(1, Math.min(tv.width / window.width, tv.height / window.height) * cell / whole));
  const share = (at: number, cells: number) => Math.min(1, Math.max(0, at / (cells * cell)));
  return zoom === 1 ? fullMap : { x: share(window.width / 2 - left, cols), y: share(window.height / 2 - top, rows), zoom };
}

export const cameraCommand = (view: View, camera: Camera | null): Command => ({ type: 'camera', camera, revision: view.cameraRevision ?? 0 });
/** The figure whose turn it is stays in the middle. Pressed once more, the whole map comes back. */
export const followCommand = (view: View): Command =>
  cameraCommand(view, view.camera?.follow ? null : { ...fullMap, follow: true, zoom: view.camera && view.camera.zoom > 1 ? view.camera.zoom : 2 });
/** The television keeps the whole map unless the GM has chosen a look. */
export const wholeMap = ({ camera }: Pick<View, 'camera'>) => !camera || !camera.follow && camera.zoom === 1;
