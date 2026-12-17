import { msg } from './i18n.ts';
import type { Terrain } from '@vtt/shared/table/terrain.ts';
import { Modal } from './Modal.tsx';

export function terrainLoss(terrain?: Terrain) {
  const walls = terrain?.walls.length ? msg('стены и проёмы') : '';
  const brush = terrain?.difficult && /[^0]/.test(terrain.difficult) ? msg('трудную местность') : '';
  const relief = terrain?.relief ? msg('рельеф и границы поля') : '';
  return [walls, brush, relief].filter(Boolean).join(msg(', а также '));
}

type Props = { loss: string; action: string; disabled: boolean; close: () => void; confirm: () => void };

export function MapChange({ loss, action, disabled, close, confirm }: Props) {
  return <Modal title={action + '?'} close={close}>
    <p role="alert" data-testid="map-change-warning">{msg('Вы удалите ')}{loss}{msg(' с текущей карты.')}</p>
    <p>{msg('Чтобы сохранить разметку, сначала создайте копию в «Локациях».')}</p>
    <div className="actions">
      <button type="button" onClick={close}>{msg('Отмена')}</button>
      <button type="button" className="danger" disabled={disabled} data-testid="map-change-confirm"
        onClick={confirm}>{action}</button>
    </div>
  </Modal>;
}
