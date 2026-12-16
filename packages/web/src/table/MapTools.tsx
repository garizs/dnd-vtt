import { msg } from './i18n.ts';
import { useState } from 'react';
import { Grid2X2, ImagePlus, RotateCcw, X } from 'lucide-react';
import type { Grid, View } from '@vtt/shared/table/protocol.ts';
import { Calibration, type CalibrationSource } from './Calibration.tsx';
import { MapChange, terrainLoss } from './MapChange.tsx';
import { LargeMapWarning, mapUploadStep } from './MapUpload.tsx';
import { currentMap, uploadMap, type Send } from './connection.ts';
import { ru } from './ru.ts';
import './map-tools.css';

type Props = { view: View; disabled: boolean; send: Send; error: string };

export function MapTools(props: Props) {
  const { locationId, mapRevision } = props.view;
  // A map change unmounts both the draft and the owner of any pending
  // request. Even a late response after switching away and back is ignored.
  return <SceneMapTools key={locationId + '/' + mapRevision} {...props} />;
}

function SceneMapTools({ view, disabled, send, error }: Props) {
  const [source, setSource] = useState<CalibrationSource & { id: string; current: boolean }>();
  const [pending, setPending] = useState<File>();
  const [confirm, setConfirm] = useState<'reset' | Grid>();
  const loss = terrainLoss(view.terrain);
  const reset = view.blank ? msg('Убрать фон') : ru.resetMap;
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const locked = disabled || loading || view.paused || view.mapRevision == null;
  const notice = view.locationId !== view.activeId ? msg('Игроки увидят карту, когда вы откроете локацию.')
    : view.curtain ? msg('Карта останется за заставкой.') : msg('После подтверждения изменения сразу появятся на ТВ и телефонах.');

  async function open(file?: File) {
    if (locked) return;
    setLoading(true);
    setFailure('');
    setSubmitted(false);
    try {
      if (file) {
        // Re-uploading the same file preserves the terrain just like recalibration.
        const [map, previous] = await Promise.all([
          uploadMap(file), view.art && loss ? currentMap().catch(() => undefined) : undefined,
        ]);
        setSource({ ...map, current: map.id === previous?.id });
      } else {
        const map = await currentMap();
        setSource({ ...map, current: true, initial: view.grid ?? map.initial });
      }
    } catch (reason) {
      setFailure(reason instanceof Error && reason.message ? reason.message : msg('Не удалось открыть карту.'));
    } finally { setLoading(false); }
  }

  function request(action: 'reset' | Grid) {
    if (loss && (action === 'reset' || !source?.current)) setConfirm(action);
    else save(action);
  }

  function save(action: 'reset' | Grid) {
    if (locked || view.mapRevision == null) return;
    setConfirm(undefined);
    if (action === 'reset') send({ type: 'map', image: null });
    else if (source) {
      setSubmitted(true);
      send({ type: 'calibrate', asset: source.id, grid: action, revision: view.mapRevision }, () => setSource(undefined));
    }
  }

  return <>
    <div className="map-tools" aria-busy={loading}>
      {(view.map || view.art) && <button type="button" data-testid="map-reset" disabled={locked}
        aria-label={reset} title={reset} onClick={() => request('reset')}>
        <RotateCcw /><span>{view.blank ? msg('Без фона') : ru.original}</span>
      </button>}
      {view.art && <button type="button" data-testid="map-calibrate" title={msg("Настроить сетку карты")}
        disabled={locked} onClick={() => void open()}><Grid2X2 />{msg('Сетка')}</button>}
      <label className="button upload" title={msg("Загрузить карту · PNG, JPG, WebP или Universal VTT")}>
        <ImagePlus /><span>{loading ? msg('Готовим карту…') : ru.loadMap}</span>
        <input type="file" disabled={locked} aria-label={ru.loadMap} data-testid="map-file"
          accept="image/png,image/jpeg,image/webp,.uvtt,.dd2vtt,.df2vtt" onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            setFailure('');
            const step = mapUploadStep(file);
            if (step === 'reject') setFailure(msg('Размер файла превышает 160 МиБ.'));
            else if (step === 'confirm') setPending(file);
            else void open(file);
          }} />
      </label>
    </div>
    {pending && <LargeMapWarning disabled={locked} close={() => setPending(undefined)}
      proceed={() => { setPending(undefined); void open(pending); }} />}
    {failure && <small className="map-error" role="alert" data-testid="map-error">
      {failure}<button type="button" className="icon" aria-label={ru.close} onClick={() => setFailure('')}><X /></button>
    </small>}
    {source && <Calibration source={source} disabled={locked} notice={notice} error={submitted || disabled ? error : ''}
      close={() => setSource(undefined)} save={request} />}
    {confirm && loss && <MapChange loss={loss} action={confirm === 'reset' ? reset : msg('Заменить карту')}
      disabled={locked} close={() => setConfirm(undefined)} confirm={() => save(confirm)} />}
  </>;
}
