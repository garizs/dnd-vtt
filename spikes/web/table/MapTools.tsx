import { useState } from 'react';
import { Grid2X2, ImagePlus, RotateCcw, X } from 'lucide-react';
import type { View } from '../../src/table/protocol.ts';
import { Calibration, type CalibrationSource } from './Calibration.tsx';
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
  const [source, setSource] = useState<CalibrationSource & { id: string }>();
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const locked = disabled || loading || view.paused || view.mapRevision == null;
  const notice = view.locationId !== view.activeId ? 'Игроки увидят карту, когда вы откроете локацию.'
    : view.curtain ? 'Карта останется за заставкой.' : 'После подтверждения изменения сразу появятся на ТВ и телефонах.';

  async function open(file?: File) {
    if (locked) return;
    setLoading(true);
    setFailure('');
    setSubmitted(false);
    try {
      if (file) setSource(await uploadMap(file));
      else {
        const map = await currentMap();
        setSource({ ...map, initial: view.grid ?? map.initial });
      }
    } catch (reason) {
      setFailure(reason instanceof Error && reason.message ? reason.message : 'Не удалось открыть карту.');
    } finally { setLoading(false); }
  }

  return <>
    <div className="map-tools" aria-busy={loading}>
      {(view.map || view.art) && <button type="button" data-testid="map-reset" disabled={locked}
        aria-label={view.blank ? 'Убрать фон' : ru.resetMap}
        title={view.blank ? 'Убрать фон' : ru.resetMap} onClick={() => send({ type: 'map', image: null })}>
        <RotateCcw /><span>{view.blank ? 'Без фона' : ru.original}</span>
      </button>}
      {view.art && <button type="button" data-testid="map-calibrate" title="Настроить сетку карты"
        disabled={locked} onClick={() => void open()}><Grid2X2 />Сетка</button>}
      <label className="button upload" title="Загрузить карту · PNG, JPG, WebP или Universal VTT">
        <ImagePlus /><span>{loading ? 'Готовим карту…' : ru.loadMap}</span>
        <input type="file" disabled={locked} aria-label={ru.loadMap} data-testid="map-file"
          accept="image/png,image/jpeg,image/webp,.uvtt,.dd2vtt,.df2vtt" onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void open(file);
          }} />
      </label>
    </div>
    {failure && <small className="map-error" role="alert" data-testid="map-error">
      {failure}<button type="button" className="icon" aria-label={ru.close} onClick={() => setFailure('')}><X /></button>
    </small>}
    {source && <Calibration source={source} disabled={locked} notice={notice} error={submitted || disabled ? error : ''}
      close={() => setSource(undefined)} save={grid => {
        if (locked || view.mapRevision == null) return;
        setSubmitted(true);
        send({ type: 'calibrate', asset: source.id, grid, revision: view.mapRevision }, () => setSource(undefined));
      }} />}
  </>;
}
