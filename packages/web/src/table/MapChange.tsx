import type { Terrain } from '@vtt/shared/table/terrain.ts';
import { Modal } from './Modal.tsx';

export function terrainLoss(terrain?: Terrain) {
  const walls = terrain?.walls.length ? 'стены и проёмы' : '';
  const brush = terrain?.difficult && /[^0]/.test(terrain.difficult) ? 'трудную местность' : '';
  return [walls, brush].filter(Boolean).join(', а также ');
}

type Props = { loss: string; action: string; disabled: boolean; close: () => void; confirm: () => void };

export function MapChange({ loss, action, disabled, close, confirm }: Props) {
  return <Modal title={action + '?'} close={close}>
    <p role="alert" data-testid="map-change-warning">Вы удалите {loss} с текущей карты.</p>
    <p>Чтобы сохранить разметку, сначала создайте копию в «Локациях».</p>
    <div className="actions">
      <button type="button" onClick={close}>Отмена</button>
      <button type="button" className="danger" disabled={disabled} data-testid="map-change-confirm"
        onClick={confirm}>{action}</button>
    </div>
  </Modal>;
}
