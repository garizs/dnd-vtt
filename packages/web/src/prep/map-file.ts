import { useEffect, useRef, useState } from 'react';
import { scaleGrid, suggestAlignment, suggestedFeet } from '@vtt/shared/table/calibration.ts';
import { feetPerCell } from '@vtt/shared/table/distance.ts';
import { defaultGrid, type Grid } from '@vtt/shared/table/protocol.ts';
import { maxUvttBytes } from '@vtt/shared/table/uvtt.ts';
import { MapReadError, uploadMap } from '../table/connection.ts';
import { findGrid, type CalibrationSource } from '../table/find-grid.ts';
import { msg } from '../table/i18n.ts';

/* A picture or a file of another program becomes a map: it is sent, prepared by the table and laid out in cells by itself. */

const mib = 1024 * 1024;

// MapTiles uses the same upload ceiling for raster files and UVTT. The UVTT
// parser already supplies its own warnings alongside the extracted grid.
export function mapUploadStep(file: Pick<File, 'size' | 'name'>) {
  if (file.size > maxUvttBytes) return 'reject';
  if (file.size > 100 * mib && !/\.(dd2vtt|df2vtt|uvtt)$/i.test(file.name)) return 'confirm';
  return 'upload';
}

export const mapFiles = 'image/png,image/jpeg,image/webp,.uvtt,.dd2vtt,.df2vtt';
export type MapSource = CalibrationSource & { id: string; /** The scene lies on it, see View. */ picture?: string };
export type NewMap = { asset: string; grid: Grid; /** What the GM should look at. */ note?: string };
/** Said once, when the editor of the new scene opens. */
export const arrived = new Map<string, string>();

const looks = ({ color, opacity, thickness }: Grid) => ({ color, opacity, thickness });
/** The lines printed on the picture, or a guess when there are none. look: how the lines of the table are drawn. */
export async function gridFor(source: CalibrationSource, signal: AbortSignal, look: Grid = defaultGrid): Promise<Omit<NewMap, 'asset'>> {
  const guess = await findGrid(source, signal), found = suggestAlignment(source, guess ?? undefined), { method } = found;
  // Without printed cells there is nothing to measure in feet: a cell of the table is taken as it is. A divisor of the size of the picture
  // is no cell found on it either, only a step that fits without a remainder.
  const blank = method === 'none' || method === 'divisor', { grid } = scaleGrid(source, { ...found, ...looks(look) }, blank ? feetPerCell : suggestedFeet(undefined, method));
  if (!grid) throw new MapReadError(msg('Карту не удалось разделить на клетки: проверьте размер картинки.'));
  // Nothing on the picture tells the scale: docs/rules/terrain.md, «Сетка и масштаб», offers ten feet and leaves the choice to the GM.
  const { printedFeet: feet } = grid, cells = feet && feet / feetPerCell;
  const scale = feet && msg`Клетка рисунка принята за ${feet} футов, это ${cells} × ${cells} игровые. Если на карте 5 футов, поменяйте.`;
  const note = blank ? msg('Клеток на картинке не нашлось, сетка поставлена примерно: одна клетка — 5 футов. Если клетки там нарисованы, нажмите «Подогнать под рисунок».') : scale;
  return { grid, ...(note && { note }) };
}

type Busy = { name: string; percent?: number; state?: string };
/** done gets the map when it is ready to be laid. The file stays with the GM until then: nothing on the table has changed. */
export function useMapFile(done: (map: NewMap) => void) {
  const [busy, setBusy] = useState<Busy>(), [failure, fail] = useState(''), [large, hold] = useState<File>();
  const work = useRef<AbortController>(undefined), latest = useRef(done);
  latest.current = done;
  useEffect(() => () => work.current?.abort(), []);
  function cancel() {
    work.current?.abort();
    setBusy(undefined);
    hold(undefined);
    fail('');
  }
  async function read(file: File) {
    cancel();
    const stop = work.current = new AbortController(), { signal } = stop, { name } = file;
    setBusy({ name, percent: 0 });
    try {
      const source = await uploadMap(file, signal, share => { if (!signal.aborted) setBusy(share < 1 ? { name, percent: 100 * share } : { name, state: msg('Готовим карту…') }); });
      if (signal.aborted) return;
      setBusy({ name, state: msg('Ищем клетки…') });
      const { initial, warnings } = source, note = warnings?.join(' ');
      const found = initial ? { grid: initial, ...(note && { note }) } : await gridFor(source, signal);
      if (signal.aborted) return;
      setBusy(undefined);
      latest.current({ asset: source.id, ...found });
    } catch (reason) {
      if (signal.aborted) return;
      setBusy(undefined);
      fail(name + '. ' + (reason instanceof MapReadError ? reason.message : msg('Не удалось загрузить карту. Проверьте связь со столом.')));
    }
  }
  return {
    busy: busy && { ...busy, onCancel: cancel }, failure, large, cancel,
    proceed() { if (large) void read(large); },
    choose(file: File) {
      fail('');
      const step = mapUploadStep(file);
      if (step === 'reject') fail(msg`${file.name}. Файл больше 160 МиБ, такой стол не примет. Уменьшите картинку.`);
      else if (step === 'confirm') hold(file);
      else void read(file);
    },
  };
}
