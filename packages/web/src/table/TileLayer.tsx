import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import { buildLevels, chooseLevel, visibleTiles, type PyramidInfo } from '@vtt/shared/tiles/pyramid.ts';
import { getTile, tileSession } from './connection.ts';
import { preloadedTile } from './scene-preload.ts';
import { loadTile } from './tile-load.ts';
import './tile-layer.css';

const tileSize = 1024;
type Tile = { level: number; col: number; row: number; style: CSSProperties; clip: string };

function inFrame(layer: HTMLElement, scroller: HTMLElement | null, info: PyramidInfo): Tile[] {
  const win = layer.ownerDocument.defaultView!;
  const board = layer.getBoundingClientRect();
  // TV preview is a full-size document in a scaled iframe.
  const frame = win.frameElement;
  const scale = frame ? frame.getBoundingClientRect().width / win.innerWidth : 1;
  const clip = scroller?.getBoundingClientRect();
  const viewport = win.visualViewport;
  const vx = viewport?.offsetLeft ?? 0, vy = viewport?.offsetTop ?? 0;
  const left = Math.max(board.left, clip?.left ?? 0, vx);
  const top = Math.max(board.top, clip?.top ?? 0, vy);
  const right = Math.min(board.right, clip?.right ?? Infinity, vx + (viewport?.width ?? win.innerWidth));
  const bottom = Math.min(board.bottom, clip?.bottom ?? Infinity, vy + (viewport?.height ?? win.innerHeight));
  if (right <= left || bottom <= top || !scale) return [];

  const sx = board.width / info.width, sy = board.height / info.height;
  const level = chooseLevel(info, Math.max(sx, sy) * win.devicePixelRatio * scale * (viewport?.scale ?? 1));
  const layerInfo = info.levels[level]!;
  const span = tileSize / layerInfo.scale;
  // visibleTiles includes the final pixel. A tile just touching the edge stays unloaded.
  const x = Math.floor((left - board.left) / sx), y = Math.floor((top - board.top) / sy);
  const width = Math.ceil((right - board.left) / sx) - 1 - x;
  const height = Math.ceil((bottom - board.top) / sy) - 1 - y;
  return visibleTiles(info, level, { x, y, width, height }).map(({ col, row }) => {
    // The server crops at the calibrated offset and gives any rounding remainder to the last tile.
    const w = col === layerInfo.cols - 1 ? info.width - col * span : span;
    const h = row === layerInfo.rows - 1 ? info.height - row * span : span;
    const x = 100 * col * span / info.width, y = 100 * row * span / info.height;
    const tw = 100 * w / info.width, th = 100 * h / info.height;
    return { level, col, row, clip: `inset(${y}% ${100 - x - tw}% ${100 - y - th}% ${x}%)`,
      style: { left: x + '%', top: y + '%', width: tw + '%', height: th + '%' } };
  });
}

function TileImage({ view, tile, overview }: { view: View; tile: Tile; overview?: string }) {
  const [src, setSrc] = useState<string>();
  const image = useRef<string | undefined>(undefined);
  const session = tileSession(view);
  // The object URL belongs to the tile in this projection, not to the socket.
  useLayoutEffect(() => () => {
    if (image.current) URL.revokeObjectURL(image.current);
    image.current = undefined;
  }, []);
  useLayoutEffect(() => {
    if (image.current) return;
    return loadTile(window,
      signal => preloadedTile(view, tile) ?? getTile(view, tile.level, tile.col, tile.row, signal),
      blob => {
        image.current = URL.createObjectURL(blob);
        setSrc(image.current);
      });
  }, [session]); // The tile key already covers the map generation and coordinates.
  if (src) return <img alt="" src={src} style={tile.style} />;
  // At a finer zoom fill only the missing tile, so transparent detailed tiles
  // don't show a second copy of the artwork underneath.
  return overview ? <img alt="" src={overview} style={{ inset: 0, width: '100%', height: '100%', clipPath: tile.clip }} /> : null;
}

export function TileLayer({ view }: { view: View }) {
  const ref = useRef<HTMLDivElement>(null);
  const generation = JSON.stringify([view.campaign?.id, view.locationId, view.art!.id, view.grid]);
  const [visible, setVisible] = useState<{ generation: string; tiles: Tile[] }>();
  const [overview, setOverview] = useState<{ generation: string; url: string }>();
  useLayoutEffect(() => {
    const layer = ref.current!;
    const preview = preloadedTile(view);
    const url = preview && URL.createObjectURL(preview);
    setOverview(url ? { generation, url } : undefined);
    const win = layer.ownerDocument.defaultView!;
    const scroller = layer.closest<HTMLElement>('.scroller');
    // A scroll inside the sheet's shadow tree never reaches the window.
    const localScroll = layer.getRootNode() === win.document ? null : scroller;
    const { cols, rows, cellPx } = view.grid!;
    const width = Math.round(cols * cellPx), height = Math.round(rows * cellPx);
    const info: PyramidInfo = { name: view.art!.id, width, height, tileSize, format: 'webp',
      levels: buildLevels(width, height, tileSize) };
    let animation = 0;
    function update() {
      animation = 0;
      const tiles = inFrame(layer, scroller, info);
      setVisible(previous => previous?.generation === generation && previous.tiles.length === tiles.length &&
        previous.tiles.every((t, i) => t.level === tiles[i]!.level && t.col === tiles[i]!.col && t.row === tiles[i]!.row)
        ? previous : { generation, tiles });
    }
    function schedule() {
      if (!animation) animation = win.requestAnimationFrame(update);
    }
    const resize = new ResizeObserver(schedule);
    resize.observe(layer);
    if (scroller) resize.observe(scroller);
    // Closing a sheet conflict can move the map into view without scrolling
    // or resizing it. Recompute the visible tiles when its viewport returns.
    const visibility = scroller ? new win.IntersectionObserver(schedule, { threshold: [0, 1] }) : undefined;
    if (scroller) visibility?.observe(scroller);
    const transform = new MutationObserver(schedule);
    if (win.frameElement) transform.observe(win.frameElement, { attributes: true, attributeFilter: ['style'] });
    win.addEventListener('scroll', schedule, true);
    localScroll?.addEventListener('scroll', schedule);
    win.addEventListener('resize', schedule);
    win.visualViewport?.addEventListener('resize', schedule);
    win.visualViewport?.addEventListener('scroll', schedule);
    schedule(); // Let the phone center on its hero before choosing the first tiles.
    return () => {
      if (url) URL.revokeObjectURL(url);
      win.cancelAnimationFrame(animation);
      resize.disconnect();
      visibility?.disconnect();
      transform.disconnect();
      win.removeEventListener('scroll', schedule, true);
      localScroll?.removeEventListener('scroll', schedule);
      win.removeEventListener('resize', schedule);
      win.visualViewport?.removeEventListener('resize', schedule);
      win.visualViewport?.removeEventListener('scroll', schedule);
    };
  }, [generation]);

  // Remove the old projection in the very render that changes fog, before requesting new bytes.
  return <div ref={ref} className="tile-layer" aria-hidden="true">
    {visible?.generation === generation && visible.tiles.map(tile =>
      <TileImage key={`${generation}/${tile.level}/${tile.col}/${tile.row}`} tile={tile} view={view}
        overview={overview?.generation === generation ? overview.url : undefined} />)}
  </div>;
}
