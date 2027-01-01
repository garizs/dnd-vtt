import type { GridGuess } from '../../../shared/src/grid/detect.ts';
import type { scaleGrid } from '../../../shared/src/table/calibration.ts';
import { maxAxis, type Grid } from '../../../shared/src/table/protocol.ts';
import { msg } from './i18n.ts';

export type CalibrationSource = {
  name: string;
  width: number;
  height: number;
  preview: string;
  initial?: Grid;
  warnings?: string[];
  uvtt?: boolean;
};

/** Looks for the lines printed on the picture, away from the screen. null: this browser cannot, or the picture cannot be read. */
export function findGrid({ name, width, height, preview }: Pick<CalibrationSource, 'name' | 'width' | 'height' | 'preview'>, signal: AbortSignal): Promise<GridGuess | null> {
  return new Promise(resolve => {
    let worker: Worker | undefined;
    const finish = (guess: GridGuess | null) => {
      worker?.terminate();
      signal.removeEventListener('abort', stop);
      resolve(guess);
    };
    const stop = () => finish(null);
    signal.addEventListener('abort', stop);
    async function look() {
      const blob = await (await fetch(preview, { signal })).blob();
      if (signal.aborted) return;
      worker = new Worker(new URL('../grid-worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => finish(data.ok ? data.guess : null);
      worker.onerror = stop;
      worker.postMessage({ id: 1, file: new File([blob], name, { type: blob.type }), original: { width, height } });
    }
    look().catch(stop);
  });
}

/** Why the grid cannot be laid on the picture. */
export function alignmentError(result: ReturnType<typeof scaleGrid>, feet: number) {
  if (!Number.isFinite(feet) || feet <= 0) return msg('Введите длину стороны больше нуля.');
  if (result.cellPx > 0 && result.cellPx < 1) return msg('На игровую клетку приходится меньше пикселя. Проверьте масштаб.');
  const { cols, rows } = result;
  if (Number.isFinite(cols) && Number.isFinite(rows) && cols > 0 && rows > 0 && (cols > maxAxis || rows > maxAxis)) {
    return msg`Поле ${cols} × ${rows} превышает предел ${maxAxis} × ${maxAxis}. Уменьшите игровую область сдвигом начала сетки или измените масштаб.`;
  }
  return msg('Проверьте шаг и сдвиг. На каждой стороне должна поместиться хотя бы одна игровая клетка.');
}
