import { maxUvttBytes } from '@vtt/shared/table/uvtt.ts';
import { Modal } from './Modal.tsx';

const mib = 1024 * 1024;

// MapTiles uses the same upload ceiling for raster files and UVTT. The UVTT
// parser already supplies its own warnings alongside the extracted grid.
export function mapUploadStep(file: Pick<File, 'size' | 'name'>) {
  if (file.size > maxUvttBytes) return 'reject';
  if (file.size > 100 * mib && !/\.(dd2vtt|df2vtt|uvtt)$/i.test(file.name)) return 'confirm';
  return 'upload';
}

export function LargeMapWarning({ close, proceed, disabled }: {
  close: () => void; proceed: () => void; disabled: boolean;
}) {
  return <Modal title="Загрузить большую карту?" close={close}>
    <p data-testid="map-size-warning">Файл больше 100 МиБ. Обработка может занять много времени и памяти на ПК мастера.</p>
    <div className="actions">
      <button type="button" onClick={close}>Отмена</button>
      <button type="button" className="primary" data-testid="map-size-confirm" disabled={disabled} onClick={proceed}>
        Загрузить карту
      </button>
    </div>
  </Modal>;
}
