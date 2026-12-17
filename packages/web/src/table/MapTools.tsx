import { msg } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { Grid2X2, ImagePlus, RotateCcw, X } from 'lucide-react';
import type { Grid, View } from '@vtt/shared/table/protocol.ts';
import { Calibration } from './Calibration.tsx';
import { MapChange, terrainLoss } from './MapChange.tsx';
import { LargeMapWarning, mapUploadStep } from './MapUpload.tsx';
import { currentMap, uploadMap, type Send } from './connection.ts';
import { ru } from './ru.ts';
import './map-tools.css';

type Props = { view: View; disabled: boolean; send: Send; error: string };
type Artwork = Awaited<ReturnType<typeof currentMap>>;
export type ImportedMap = Artwork & { current: boolean; revision: number };

export function MapFile({ label, location, disabled, loading, choose }: {
  label: string; location?: boolean; disabled: boolean; loading: boolean; choose: (file: File) => void;
}) {
  return <label className="button upload" tabIndex={disabled ? 0 : undefined}
    title={loading ? msg('Дождитесь загрузки или отмените её.')
    : disabled ? msg('Закройте другие инструменты карты и дождитесь связи со столом.')
    : location ? msg("Загрузить карту · PNG, JPG, WebP или Universal VTT")
    : msg('Сменить карту этой локации. Чтобы сохранить прежнюю сцену целиком, выберите «Новая локация».')}>
    <ImagePlus /><span>{loading ? msg('Готовим карту…') : label}</span>
    <input type="file" disabled={disabled} aria-label={location ? label + msg(' локации') : label}
      data-testid={location ? 'location-map-file' : 'map-file'}
      accept="image/png,image/jpeg,image/webp,.uvtt,.dd2vtt,.df2vtt" onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) choose(file);
      }} />
  </label>;
}

// Uploading only prepares a private asset. The toolbar commits its grid
// immediately on acceptance, the library keeps it in the editable scene draft.
export function useMapImport({ disabled, revision, compare, original }: {
  disabled: boolean; revision?: number; compare: boolean; original?: Artwork;
}) {
  const [source, setSource] = useState<ImportedMap>();
  const [pending, setPending] = useState<File>();
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState('');
  const request = useRef<AbortController | null>(null);
  const locked = disabled || loading || revision == null;
  useEffect(() => () => request.current?.abort(), []);

  function cancel() {
    request.current?.abort();
    setSource(undefined);
    setPending(undefined);
    setLoading(false);
    setFailure('');
  }

  async function open(file?: File) {
    if (locked || revision == null) return;
    request.current?.abort();
    request.current = new AbortController();
    const { signal } = request.current;
    setLoading(true);
    setFailure('');
    try {
      // Match the original by private asset id, never by name. Re-uploading
      // an existing map must not silently re-detect its pitch or reset scale.
      const [map, previous] = await Promise.all([
        file ? uploadMap(file, signal) : original ?? currentMap(signal),
        file && compare ? original ?? currentMap(signal) : undefined,
      ]);
      const current = !file || map.id === previous?.id;
      if (!signal.aborted) setSource({ ...map, revision, current, initial: current ? previous?.initial ?? map.initial : map.initial });
    } catch (reason) {
      if (!signal.aborted) setFailure(reason instanceof Error && !(reason instanceof TypeError) && reason.message
        ? reason.message : msg('Не удалось открыть карту. Проверьте связь со столом.'));
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }

  function choose(file: File) {
    if (locked) return;
    setFailure('');
    const step = mapUploadStep(file);
    if (step === 'reject') setFailure(msg('Размер файла превышает 160 МиБ.'));
    else if (step === 'confirm') setPending(file);
    else void open(file);
  }

  const warning = pending && <LargeMapWarning disabled={locked} close={cancel}
    proceed={() => { setPending(undefined); void open(pending); }} />;
  return { source, setSource, loading, failure, locked, warning, choose, open, cancel };
}

export function MapTools(props: Props) {
  const { locationId, mapRevision } = props.view;
  // A late response after switching away and back belongs to the old scene.
  return <SceneMapTools key={locationId + '/' + mapRevision} {...props} />;
}

function SceneMapTools({ view, disabled, send, error }: Props) {
  const [confirm, setConfirm] = useState<'reset' | Grid>();
  const [submitted, setSubmitted] = useState<ImportedMap>();
  const loss = terrainLoss(view.terrain);
  const reset = view.blank ? msg('Убрать фон') : ru.resetMap;
  const upload = useMapImport({
    disabled: disabled || !!view.paused, revision: view.mapRevision, compare: !!view.art,
  });
  const { source, locked, loading, failure } = upload;
  const notice = view.locationId !== view.activeId ? msg('Игроки увидят карту, когда вы откроете локацию.')
    : view.curtain ? msg('Карта останется за заставкой.') : msg('После подтверждения изменения сразу появятся на ТВ и телефонах.');

  function request(action: 'reset' | Grid) {
    if (loss && (action === 'reset' || !source?.current)) setConfirm(action);
    else save(action);
  }

  function save(action: 'reset' | Grid) {
    if (locked || view.mapRevision == null) return;
    setConfirm(undefined);
    if (action === 'reset') send({ type: 'map', image: null });
    else if (source) {
      setSubmitted(source);
      send({ type: 'calibrate', asset: source.id, grid: action, revision: source.revision }, upload.cancel);
    }
  }

  return <>
    <div className="map-tools" aria-busy={loading}>
      {(view.map || view.art) && <button type="button" data-testid="map-reset" disabled={locked}
        aria-label={reset} title={reset} onClick={() => request('reset')}>
        <RotateCcw /><span>{view.blank ? msg('Без фона') : ru.original}</span>
      </button>}
      {view.art && <button type="button" data-testid="map-calibrate" title={msg("Настроить сетку карты")}
        disabled={locked} onClick={() => void upload.open()}><Grid2X2 />{msg('Сетка')}</button>}
      <MapFile label={ru.loadMap} disabled={locked} loading={loading} choose={upload.choose} />
      {loading && <button type="button" className="icon" data-testid="map-upload-cancel"
        title={msg('Отменить загрузку')} aria-label={msg('Отменить загрузку')} onClick={upload.cancel}><X /></button>}
    </div>
    {upload.warning}
    {failure && <small className="map-error" role="alert" data-testid="map-error">
      {failure}<button type="button" className="icon" aria-label={ru.close} onClick={upload.cancel}><X /></button>
    </small>}
    {source && <Calibration source={source} disabled={locked} notice={notice} error={submitted === source || disabled ? error : ''}
      close={upload.cancel} save={request} />}
    {confirm && loss && <MapChange loss={loss} action={confirm === 'reset' ? reset : msg('Заменить карту')}
      disabled={locked} close={() => setConfirm(undefined)} confirm={() => save(confirm)} />}
  </>;
}
