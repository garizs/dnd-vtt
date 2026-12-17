import { msg } from './i18n.ts';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronUp, Copy, Download, Eye, EyeOff, Grid2X2, MapPin, Music2, Plus, Trash2, X } from 'lucide-react';
import type { Grid, LocationInfo, View } from '@vtt/shared/table/protocol.ts';
import { parseYouTube, watchUrl } from '@vtt/shared/table/youtube.ts';
import { currentMap, type Send } from './connection.ts';
import { Modal } from './Modal.tsx';
import { ToolButton } from './GMHints.tsx';
import { Calibration } from './Calibration.tsx';
import { MapFile, useMapImport, type ImportedMap } from './MapTools.tsx';
import { MapChange, terrainLoss } from './MapChange.tsx';
import { clearPreload, preloadScene, type PreloadStatus } from './scene-preload.ts';
import './locations.css';

const text = {
  title: msg('Локации'),
  library: msg('Библиотека локаций'),
  show: msg('Показать игрокам'),
  create: msg('Новая локация'),
  copy: msg('Создать копию'),
  copyHint: msg('Копия откроется только у мастера. Расстановка сохранится, бой и расход действий сбросятся.'),
  name: msg('Название локации'),
  music: msg('Музыка · YouTube'),
  musicHint: msg('Музыка запускается на ПК мастера при показе локации. Нужен интернет. При приватной подготовке музыка не запускается.'),
  behindCurtain: msg('Локация сменится за заставкой. Откройте её отдельно кнопкой «Открыть игрокам».'),
  private: msg('Откройте локацию по имени. Смена карты заменит фон только здесь. Для отдельной сцены создайте новую локацию в этой же кампании.'),
};

type Props = { view: View; images: Map<string, string>; send: Send; disabled: boolean; error: string };
type Open = { id: string } | 'create';

export function Locations({ view, images, send, disabled, error }: Props) {
  const [open, setOpen] = useState<Open>();
  const [dirty, setDirty] = useState(false);
  const [progress, setProgress] = useState<PreloadStatus>();
  const locations = view.locations ?? [];
  const loading = progress && locations.find(location => location.preload?.id === progress.id);
  const pending = progress && !progress.failed && progress.done < progress.total;
  function cancelPreload() {
    clearPreload();
    setProgress(undefined);
  }
  useEffect(() => clearPreload, []);
  useEffect(() => { if (progress && !loading) cancelPreload(); }, [progress, loading]);
  const current = locations.find(location => location.id === view.locationId);
  const editing = typeof open === 'object' ? locations.find(location => location.id === open.id) : undefined;
  const changed = !!editing && editing.id !== view.locationId;
  const selectedRow = useRef<HTMLDivElement>(null);
  useEffect(() => { selectedRow.current?.scrollIntoView({ block: 'nearest' }); }, [editing?.id]);
  const preparing = !!current && current.id !== view.activeId;
  const showHint = view.curtain ? text.behindCurtain : msg('Перейти на эту локацию на ТВ и телефонах');
  const unavailable = disabled ? msg('Завершите работу с инструментом карты и дождитесь связи со столом.') : undefined;

  function canDiscard() {
    return !dirty || window.confirm(msg('Продолжить без сохранения изменений локации?'));
  }

  function prepare(location: LocationInfo) {
    if (editing?.id !== location.id && !canDiscard()) return;
    if (location.id === view.locationId) setOpen({ id: location.id });
    else send({ type: 'selectScene', id: location.id }, () => setOpen({ id: location.id }));
  }

  function reorder(index: number) {
    const before = locations[index], after = locations[index + 1];
    if (before && after) send({ type: 'reorderScene', before: before.id, after: after.id });
  }

  return <>
    <div className={'location-control' + (preparing ? ' is-preparing' : '')} data-testid="location-control">
      <div className="location-current">
        <h2 title={current?.name} data-testid="location-name">{current?.name ?? msg('Локация')}</h2>
        {preparing && <small><EyeOff />{msg('Приватная подготовка')}</small>}
        {loading && (loading.id !== view.activeId || pending) && <small role="status" className="location-progress"
          title={loading.name} data-testid="location-progress">{preloadLabel(progress)} · {loading.name}</small>}
      </div>
      <ToolButton className="location-open" data-testid="locations-open" disabled={disabled}
        title={unavailable ?? msg('Открыть существующую локацию, её карту, сетку и музыку.')}
        onClick={() => setOpen(current ? { id: current.id } : 'create')}><MapPin />{text.title}</ToolButton>
      {!preparing && <ToolButton className="location-add" data-testid="location-add" disabled={disabled}
        title={unavailable ?? msg('Подготовить новую сцену в текущей кампании. Игроки останутся на прежней карте.')}
        onClick={() => setOpen('create')}><Plus />{text.create}</ToolButton>}
      {preparing ? <ToolButton className="primary location-publish" disabled={disabled}
        title={unavailable ?? showHint} data-testid="location-show" onClick={() => send({ type: 'showScene', id: current.id })}>
        <Eye />{text.show}
      </ToolButton> : current?.music && <ToolButton className="icon location-music" disabled={disabled}
        aria-label={msg("Настроить музыку локации")} title={unavailable ?? msg('Изменить музыку локации')}
        data-testid="location-music" onClick={() => setOpen({ id: current.id })}><Music2 /></ToolButton>}
    </div>
    {open && <Modal title={text.library} close={() => { if (canDiscard()) setOpen(undefined); }}>
      <div className="locations-dialog" data-testid="locations-dialog" onKeyDown={event => event.stopPropagation()}>
        <p className="locations-intro"><strong>{view.campaign?.name}</strong> · {text.private}</p>
        <div className="locations-layout">
          <section className="locations-browser" aria-label={msg("Список локаций")}>
            <button type="button" className="location-new" disabled={disabled || open === 'create'} data-testid="location-new"
              onClick={() => { if (canDiscard()) setOpen('create'); }}><Plus />{text.create}</button>
            <strong>{msg('Открыть локацию')}</strong>
            <div className="locations-list" data-testid="locations-list">
              {locations.map((location, index) => <div className={'location-row' + (editing?.id === location.id ? ' is-selected' : '')}
                ref={editing?.id === location.id ? selectedRow : undefined}
                data-testid="location-row" data-location-id={location.id} key={location.id}>
                {locations.length > 1 && <div className="location-order">
                  <button type="button" className="icon" disabled={disabled || index === 0}
                    title={msg("Переместить выше")} aria-label={msg('Переместить выше · ') + location.name}
                    data-testid="location-up" onClick={() => reorder(index - 1)}><ChevronUp /></button>
                  <button type="button" className="icon" disabled={disabled || index === locations.length - 1}
                    title={msg("Переместить ниже")} aria-label={msg('Переместить ниже · ') + location.name}
                    data-testid="location-down" onClick={() => reorder(index)}><ChevronDown /></button>
                </div>}
                <button type="button" className="location-prepare" disabled={disabled}
                  aria-pressed={view.locationId === location.id} title={msg('Подготовить: ') + location.name}
                  data-testid="location-prepare" onClick={() => prepare(location)}>
                  <span className="location-row-name">{location.name}</span>
                  <span className="location-badges">
                    {view.locationId === location.id && <span className="location-badge master"><MapPin />{msg('У мастера')}</span>}
                    {view.activeId === location.id && <span className="location-badge players">
                      {view.curtain ? <EyeOff /> : <Eye />}{view.curtain ? msg('За заставкой') : msg('У игроков')}
                    </span>}
                    {view.locationId !== location.id && view.activeId !== location.id && <span>{msg('Подготовить')}</span>}
                    {location.music && <Music2 className="location-has-music" aria-label={msg("Есть музыка")} />}
                  </span>
                </button>
                {(view.activeId !== location.id || (pending && loading === location)) && <div className="location-row-actions">
                  {view.activeId !== location.id && <button type="button" className="location-row-show"
                    disabled={disabled || dirty} title={dirty ? msg('Сначала сохраните изменения') : text.show + ': ' + location.name + (view.curtain ? msg(' · за заставкой') : '')}
                    aria-label={text.show + ': ' + location.name} data-testid="location-row-show"
                    onClick={() => send({ type: 'showScene', id: location.id }, () => setOpen(undefined))}><Eye />{msg('В игру')}</button>}
                  {location.preload && view.campaign && <PreloadButton name={location.name} disabled={disabled || dirty}
                    progress={loading === location ? progress : undefined} cancel={cancelPreload}
                    start={() => void preloadScene(view.campaign!.id, location.preload!, setProgress)} />}
                </div>}
              </div>)}
            </div>
            {locations.some(l => l.preload && l.id !== view.activeId) && <small className="location-preload-hint">
              {msg('Можно заранее загрузить обзор одной карты. Игроки и ТВ получат её только при показе. Новая загрузка заменит предыдущую.')}
            </small>}
            <small>{msg('«Подготовить» откроет сцену только у мастера. «В игру» переведёт на неё всю группу.')}</small>
          </section>
          <section className="locations-settings" aria-label={open === 'create' ? text.create : msg('Настройки локации')}>
            {changed && <button type="button" className="plain" disabled={disabled}
              onClick={() => prepare(editing)}>{msg('Выбранная локация изменилась. Вернуться к «')}{editing.name}»</button>}
            {open === 'create' || editing ? <LocationForm key={editing?.id ?? 'create'} location={editing}
              locations={locations} view={view} disabled={disabled || changed} send={send} onDirty={setDirty}
              legacy={editing?.id === view.locationId && view.map ? images.get(view.map) : undefined}
              copied={id => { if (id) setOpen({ id }); }}
              created={() => setOpen(undefined)} updated={() => setOpen(undefined)}
              deleted={() => setOpen(view.activeId ? { id: view.activeId } : 'create')} /> :
              <p>{msg('Локация больше недоступна. Выберите другую или создайте новую.')}</p>}
          </section>
        </div>
        {view.curtain && <p className="locations-curtain"><EyeOff />{text.behindCurtain}</p>}
        {error && <small role="alert" data-testid="locations-error">{error}</small>}
      </div>
    </Modal>}
  </>;
}

function preloadLabel({ failed, done, total }: PreloadStatus) {
  return failed ? msg('Не загружено') : done === total ? msg('Обзор готов') : msg`Загрузка ${done}/${total}`;
}

function PreloadButton({ name, disabled, progress, cancel, start }: {
  name: string; disabled: boolean; progress?: PreloadStatus; cancel: () => void; start: () => void;
}) {
  const ready = progress && !progress.failed && progress.done === progress.total;
  const active = progress && !progress.failed && !ready;
  const label = active ? msg('Отменить загрузку') : ready ? msg('Убрать из памяти') : progress?.failed ? msg('Повторить загрузку') : msg('Загрузить обзор');
  return <>
    <button className="plain location-preload" type="button" data-testid="location-preload"
      aria-label={label + ' · ' + name} title={label + ' · ' + name} disabled={!active && !ready && disabled}
      onClick={active || ready ? cancel : start}>
      {active ? <><X />{msg('Отмена')}</> : ready ? <><X />{msg('Убрать')}</> : progress?.failed ? msg('Повторить') : <><Download />{msg('Загрузить')}</>}
    </button>
    {progress && <small role="status" data-testid="location-preload-status">{preloadLabel(progress)}</small>}
  </>;
}

type FormProps = {
  location?: LocationInfo;
  locations: LocationInfo[];
  view: View;
  legacy?: string;
  disabled: boolean;
  send: Send;
  onDirty: (dirty: boolean) => void;
  created: (id?: string) => void;
  copied: (id?: string) => void;
  updated: () => void;
  deleted: () => void;
};

// Reuse the server's small calibration preview. An old response must not
// replace a different map after a selection change or another GM's edit.
function useArtwork(key?: string) {
  const [result, setResult] = useState<{ key: string; map: Awaited<ReturnType<typeof currentMap>> }>();
  useEffect(() => {
    if (!key) return;
    const request = new AbortController();
    void currentMap(request.signal).then(map => { if (!request.signal.aborted) setResult({ key, map }); }).catch(() => {
      // Keep the form usable. Opening the grid explicitly retries the request.
    });
    return () => request.abort();
  }, [key]);
  return result?.key === key ? result?.map : undefined;
}

function LocationForm({
  location, locations, view, legacy, disabled, send, onDirty, created, copied, updated, deleted,
}: FormProps) {
  const [name, setName] = useState(location?.name);
  const [music, setMusic] = useState(location?.music ? watchUrl(location.music) : '');
  const [confirm, setConfirm] = useState(false);
  const [confirmMap, setConfirmMap] = useState(false);
  const [saved, setSaved] = useState(false);
  const [map, setMap] = useState<ImportedMap & { grid: Grid }>();
  const { activeId } = view;
  const selected = !!location && location.id === view.locationId;
  const tiled = selected && view.art;
  const loss = selected ? terrainLoss(view.terrain) : '';
  const revision = location ? view.mapRevision : 0;
  const original = useArtwork(tiled ? tiled.id + '/' + revision : undefined);
  const upload = useMapImport({ disabled, revision, compare: !!tiled, original });
  const { loading, failure, source, locked } = upload;
  const stale = !!map && revision !== map.revision;
  const live = !!location && location.id === activeId && !view.curtain;
  const notice = live ? msg('При сохранении локации карта сразу изменится на ТВ и телефонах.')
    : location && location.id === activeId ? text.behindCurtain
      : msg('После сохранения карта откроется только у вас. Можно будет расставить фигуры.');
  const inputId = useId();
  const title = name ?? map?.name.replace(/\.[^.]+$/, '').trim().slice(0, 48) ?? '';
  const trimmed = title.trim();
  const duplicate = locations.some(item => item.id !== location?.id && item.name.toLowerCase() === trimmed.toLowerCase());
  const track = music.trim() ? parseYouTube(music.trim()) : null;
  const badMusic = !!music.trim() && !track;
  const valid = !!trimmed && trimmed.length <= 48 && !duplicate && !badMusic && !loading && !failure && !stale;
  const preview = map?.preview ?? original?.preview ?? legacy;
  const grid = map?.grid ?? (tiled ? view.grid : undefined);
  const chooseLabel = preview || tiled ? msg('Заменить карту') : msg('Добавить карту');
  const dirty = loading || !!failure || !!map || trimmed !== (location?.name ?? '')
    || badMusic || track?.videoId !== location?.music?.videoId || track?.start !== location?.music?.start;
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);

  function accept(grid: Grid) {
    if (!source || locked) return;
    setMap({ ...source, grid });
    setSaved(false);
    upload.cancel();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || disabled) return;
    if (map && !map.current && loss) return setConfirmMap(true);
    save();
  }

  function save() {
    setConfirmMap(false);
    if (!valid || disabled) return;
    const calibration = map && { asset: map.id, grid: map.grid, revision: map.revision };
    const fields = { name: trimmed, music: track, calibration };
    if (location) send({ type: 'updateScene', id: location.id, ...fields }, () => {
      if (map || location.id === activeId) updated();
      else setSaved(true);
    });
    else send({ type: 'createScene', ...fields }, created);
  }

  return <>
    {upload.warning}
    {source && <Calibration source={source} disabled={locked || source.revision !== revision} notice={notice}
      error={source.revision !== revision ? msg('Карта уже изменилась. Закройте сетку и откройте карту заново.') : undefined}
      close={upload.cancel} save={accept} />}
    {confirmMap && loss && <MapChange loss={loss} action={msg("Заменить карту")} disabled={!valid || disabled}
      close={() => setConfirmMap(false)} confirm={save} />}
    <form className="location-form" data-testid="location-form" aria-busy={loading} onSubmit={submit}>
      <div className="location-form-heading">
        <MapPin /><h3>{location ? msg('Настройки локации') : text.create}</h3>
        {location && <button type="button" className="location-copy" disabled={disabled || dirty}
          data-testid="location-copy" title={dirty ? msg('Сначала сохраните изменения') : text.copyHint}
          onClick={() => send({ type: 'copyScene', id: location.id }, copied)}><Copy />{text.copy}</button>}
      </div>
      <section className="location-map" aria-label={msg("Карта локации")}>
        <div className={'location-map-preview' + (loading ? ' is-loading' : '')} data-testid="location-map-preview">
          {preview ? <img src={preview} alt={msg("Предпросмотр карты локации")} data-testid="location-map-image" /> :
            <span><MapPin />{tiled ? msg('Загруженная карта') : msg('Карта по умолчанию')}</span>}
        </div>
        <div className="location-map-controls">
          <MapFile label={chooseLabel} location disabled={locked} loading={loading} choose={upload.choose} />
          {!loading && !failure && (map || tiled) && <button type="button" className="plain" disabled={locked || stale}
            data-testid="location-map-edit" onClick={() => map ? upload.setSource({ ...map, initial: map.grid }) : void upload.open()}>
            <Grid2X2 />{msg('Настроить сетку')}
          </button>}
          {grid && <small data-testid="location-map-grid">{(map ?? original)?.uvtt && 'UVTT · '}{msg`Поле ${grid.cols} × ${grid.rows}`}</small>}
          <small role={loading ? 'status' : undefined}>{loading ? msg('Готовим карту…')
            : map ? msg`${map.width} × ${map.height} пикс. · черновик` : msg('JPG, PNG, WebP, UVTT · до 160 МиБ')}</small>
          {(map || loading || failure) && <button type="button" className="plain"
            data-testid="location-map-clear" onClick={() => {
              if (!loading && !failure) setMap(undefined);
              upload.cancel();
            }}><X />{loading ? msg('Отменить загрузку') : failure ? msg('Закрыть ошибку') :
              legacy || tiled ? msg('Отменить изменения карты') : msg('Убрать файл')}</button>}
        </div>
      </section>
      {(failure || stale) && <small role="alert" className="location-map-error" data-testid="location-map-error">
        {failure || msg('Карта уже изменилась. Отмените изменения карты или загрузите файл заново.')}
      </small>}
      <label htmlFor={inputId + '-name'}>{text.name}
        <input id={inputId + '-name'} required maxLength={48} value={title} autoComplete="off"
          autoFocus={!location} disabled={disabled} data-testid="location-name-input" aria-invalid={duplicate || undefined}
          aria-describedby={duplicate ? inputId + '-duplicate' : undefined} placeholder={msg("Например, Старая таверна")}
          onChange={event => { setName(event.target.value); setSaved(false); }} />
      </label>
      {duplicate && <small role="alert" id={inputId + '-duplicate'}>{msg('Локация с таким названием уже есть.')}</small>}
      <label htmlFor={inputId + '-music'}>{text.music}<span className="location-music-field">
        <input id={inputId + '-music'} type="text" inputMode="url" value={music} autoComplete="off"
          disabled={disabled} placeholder={msg("Ссылка на видео · необязательно")} data-testid="location-music-input"
          aria-invalid={badMusic || undefined} aria-describedby={inputId + (badMusic ? '-music-error' : '-music-hint')}
          onChange={event => { setMusic(event.target.value); setSaved(false); }} />
        {music && <button type="button" className="icon" disabled={disabled} aria-label={msg("Убрать музыку")}
          title={msg("Убрать музыку")} data-testid="location-music-clear" onClick={() => { setMusic(''); setSaved(false); }}><X /></button>}
      </span></label>
      {badMusic && <small role="alert" id={inputId + '-music-error'}>{msg('Вставьте ссылку на видео YouTube.')}</small>}
      <p className="location-music-hint" id={inputId + '-music-hint'}><Music2 />{text.musicHint}</p>
      <button type="submit" className="primary wide" disabled={!valid || disabled} data-testid="location-save">
        {map && live ? msg('Сохранить и показать игрокам') : location ? msg('Сохранить') : msg('Создать и подготовить приватно')}
      </button>
      <small className="location-saved" role="status">{map ? notice : saved ? msg('Изменения сохранены') : !location ? msg('Новая локация откроется только у мастера.')
        : dirty && location.id !== activeId ? msg('Сохраните изменения перед показом игрокам.') : '\u00a0'}</small>
      {location && location.id !== activeId && <div className="location-delete">
        {confirm ? <div className="location-confirm" data-testid="location-delete-confirm">
          <p>{msg('Удалить «')}{location.name}{msg('»? Восстановить локацию после удаления не получится.')}</p>
          <div><button type="button" disabled={disabled} onClick={() => setConfirm(false)}>{msg('Отмена')}</button>
            <button type="button" className="danger" disabled={disabled} data-testid="location-delete-submit"
              onClick={() => send({ type: 'deleteScene', id: location.id }, deleted)}><Trash2 />{msg('Удалить')}</button></div>
        </div> : <button type="button" className="plain danger" disabled={disabled} data-testid="location-delete"
          onClick={() => setConfirm(true)}><Trash2 />{msg('Удалить локацию')}</button>}
      </div>}
    </form>
  </>;
}
