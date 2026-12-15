import type { Camera } from './protocol.ts';

type Size = { width: number; height: number };

export const fullMap: Camera = { x: 0.5, y: 0.5, zoom: 1 };
export const maxZoom = 8;

// The short axis can still fit after zooming, especially on a panoramic TV.
// Keep it centred and avoid exposing empty space past a scrollable edge.
function centre(value: number, viewport: number, board: number) {
  if (board <= viewport) return 0.5;
  const edge = viewport / (2 * board);
  return Math.min(1 - edge, Math.max(edge, value));
}

/** Drag distances are CSS pixels. The saved centre is a fraction of the map. */
export function panCamera(camera: Camera, viewport: Size, board: Size, dx = 0, dy = 0): Camera {
  if (!board.width || !board.height) return camera;
  return {
    x: centre(camera.x - dx / board.width, viewport.width, board.width),
    y: centre(camera.y - dy / board.height, viewport.height, board.height),
    zoom: camera.zoom,
  };
}

/** Keep the map point under the cursor fixed. Offsets start at the viewport centre. */
export function zoomCamera(camera: Camera, viewport: Size, board: Size, factor: number, dx = 0, dy = 0): Camera {
  const zoom = Math.min(maxZoom, Math.max(1, camera.zoom * factor));
  if (zoom === 1) return fullMap;
  const ratio = zoom / camera.zoom;
  const enlarged = { width: board.width * ratio, height: board.height * ratio };
  return panCamera({ ...camera, zoom }, viewport, enlarged, dx * (1 - ratio), dy * (1 - ratio));
}
