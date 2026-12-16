import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronUp, Copy, Download, Eye, EyeOff, ImagePlus, MapPin, Music2, Plus, Trash2, X } from 'lucide-react';
import type { LocationInfo, View } from '@vtt/shared/table/protocol.ts';
import { parseYouTube, watchUrl } from '@vtt/shared/table/youtube.ts';
import type { Send } from './connection.ts';
import { mapImage, Modal } from './Editor.tsx';
import { MapChange, terrainLoss } from './MapChange.tsx';
import { clearPreload, preloadScene, type PreloadStatus } from './scene-preload.ts';
import './locations.css';

const text = {
  title: 'Локации',
  library: 'Библиотека локаций',
  show: 'Показать игрокам',
  create: 'Новая локация',
  copy: 'Создать копию',
  copyHint: 'Копия откроется только у мастера. Расстановка сохранится, бой и расход действий сбросятся.',
  name: 'Название локации',
  music: 'Музыка · YouTube',
  musicHint: 'Музыка запускается на ПК мастера при показе локации. Нужен интернет. При приватной подготовке музыка не запускается.',
  behindCurtain: 'Локация сменится за заставкой. Откройте её отдельно кнопкой «Открыть игрокам».',
  private: 'Подготовьте карту, название и музыку заранее. Выберите название для настройки у мастера или нажмите «В игру», чтобы перейти всей группой.',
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
  const showHint = view.curtain ? text.behindCurtain : 'Перейти на эту локацию на ТВ и телефонах';

  function canDiscard() {
    return !dirty || window.confirm('Продолжить без сохранения изменений локации?');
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
        <h2 title={current?.name} data-testid="location-name">{current?.name ?? 'Локация'}</h2>
        {preparing && <small><EyeOff />Приватная подготовка</small>}
        {loading && (loading.id !== view.activeId || pending) && <small role="status" className="location-progress"
          title={loading.name} data-testid="location-progress">{preloadLabel(progress)} · {loading.name}</small>}
      </div>
      <button type="button" className="location-open" data-testid="locations-open" disabled={disabled}
        onClick={() => setOpen(current ? { id: current.id } : 'create')}><MapPin />{text.title}</button>
      {preparing ? <button type="button" className="primary location-publish" disabled={disabled}
        title={showHint} data-testid="location-show" onClick={() => send({ type: 'showScene', id: current.id })}>
        <Eye />{text.show}
      </button> : current && <button type="button" className="icon location-music" disabled={disabled}
        aria-label="Настроить музыку локации" title={current.music ? 'Изменить музыку локации' : 'Добавить музыку локации'}
        data-testid="location-music" onClick={() => setOpen({ id: current.id })}><Music2 /></button>}
    </div>
    {open && <Modal title={text.library} close={() => { if (canDiscard()) setOpen(undefined); }}>
      <div className="locations-dialog" data-testid="locations-dialog" onKeyDown={event => event.stopPropagation()}>
        <p className="locations-intro">{text.private}</p>
        <div className="locations-layout">
          <section className="locations-browser" aria-label="Список локаций">
            <div className="locations-list" data-testid="locations-list">
              {locations.map((location, index) => <div className={'location-row' + (editing?.id === location.id ? ' is-selected' : '')}
                ref={editing?.id === location.id ? selectedRow : undefined}
                data-testid="location-row" data-location-id={location.id} key={location.id}>
                {locations.length > 1 && <div className="location-order">
                  <button type="button" className="icon" disabled={disabled || index === 0}
                    title="Переместить выше" aria-label={'Переместить выше · ' + location.name}
                    data-testid="location-up" onClick={() => reorder(index - 1)}><ChevronUp /></button>
                  <button type="button" className="icon" disabled={disabled || index === locations.length - 1}
                    title="Переместить ниже" aria-label={'Переместить ниже · ' + location.name}
                    data-testid="location-down" onClick={() => reorder(index)}><ChevronDown /></button>
                </div>}
                <button type="button" className="location-prepare" disabled={disabled}
                  aria-pressed={view.locationId === location.id} title={'Подготовить: ' + location.name}
                  data-testid="location-prepare" onClick={() => prepare(location)}>
                  <span className="location-row-name">{location.name}</span>
                  <span className="location-badges">
                    {view.locationId === location.id && <span className="location-badge master"><MapPin />У мастера</span>}
                    {view.activeId === location.id && <span className="location-badge players">
                      {view.curtain ? <EyeOff /> : <Eye />}{view.curtain ? 'За заставкой' : 'У игроков'}
                    </span>}
                    {view.locationId !== location.id && view.activeId !== location.id && <span>Подготовить</span>}
                    {location.music && <Music2 className="location-has-music" aria-label="Есть музыка" />}
                  </span>
                </button>
                {(view.activeId !== location.id || (pending && loading === location)) && <div className="location-row-actions">
                  {view.activeId !== location.id && <button type="button" className="location-row-show"
                    disabled={disabled || dirty} title={dirty ? 'Сначала сохраните изменения' : text.show + ': ' + location.name + (view.curtain ? ' · за заставкой' : '')}
                    aria-label={text.show + ': ' + location.name} data-testid="location-row-show"
                    onClick={() => send({ type: 'showScene', id: location.id }, () => setOpen(undefined))}><Eye />В игру</button>}
                  {location.preload && view.campaign && <PreloadButton name={location.name} disabled={disabled || dirty}
                    progress={loading === location ? progress : undefined} cancel={cancelPreload}
                    start={() => void preloadScene(view.campaign!.id, location.preload!, setProgress)} />}
                </div>}
              </div>)}
            </div>
            {locations.some(l => l.preload && l.id !== view.activeId) && <small className="location-preload-hint">
              Можно заранее загрузить обзор одной карты. Игроки и ТВ получат её только при показе. Новая загрузка заменит предыдущую.
            </small>}
            <button type="button" className="location-new" disabled={disabled || open === 'create'} data-testid="location-new"
              onClick={() => { if (canDiscard()) setOpen('create'); }}><Plus />{text.create}</button>
          </section>
          <section className="locations-settings" aria-label={open === 'create' ? text.create : 'Настройки локации'}>
            {changed && <button type="button" className="plain" disabled={disabled}
              onClick={() => prepare(editing)}>Выбранная локация изменилась. Вернуться к «{editing.name}»</button>}
            {open === 'create' || editing ? <LocationForm key={editing?.id ?? 'create'} location={editing}
              locations={locations} activeId={view.activeId} disabled={disabled || changed} send={send} onDirty={setDirty}
              currentMap={editing?.id === view.locationId && view.map ? images.get(view.map) : undefined}
              tiled={editing?.id === view.locationId && !!view.art}
              loss={editing?.id === view.locationId ? terrainLoss(view.terrain) : ''}
              copied={id => { if (id) setOpen({ id }); }}
              created={() => setOpen(undefined)} updated={() => setOpen(undefined)}
              deleted={() => setOpen(view.activeId ? { id: view.activeId } : 'create')} /> :
              <p>Локация больше недоступна. Выберите другую или создайте новую.</p>}
          </section>
        </div>
        {view.curtain && <p className="locations-curtain"><EyeOff />{text.behindCurtain}</p>}
        {error && <small role="alert" data-testid="locations-error">{error}</small>}
      </div>
    </Modal>}
  </>;
}

function preloadLabel({ failed, done, total }: PreloadStatus) {
  return failed ? 'Не загружено' : done === total ? 'Обзор готов' : `Загрузка ${done}/${total}`;
}

function PreloadButton({ name, disabled, progress, cancel, start }: {
  name: string; disabled: boolean; progress?: PreloadStatus; cancel: () => void; start: () => void;
}) {
  const ready = progress && !progress.failed && progress.done === progress.total;
  const active = progress && !progress.failed && !ready;
  const label = active ? 'Отменить загрузку' : ready ? 'Убрать из памяти' : progress?.failed ? 'Повторить загрузку' : 'Загрузить обзор';
  return <>
    <button className="plain location-preload" type="button" data-testid="location-preload"
      aria-label={label + ' · ' + name} title={label + ' · ' + name} disabled={!active && !ready && disabled}
      onClick={active || ready ? cancel : start}>
      {active ? <><X />Отмена</> : ready ? <><X />Убрать</> : progress?.failed ? 'Повторить' : <><Download />Загрузить</>}
    </button>
    {progress && <small role="status" data-testid="location-preload-status">{preloadLabel(progress)}</small>}
  </>;
}

type FormProps = {
  location?: LocationInfo;
  locations: LocationInfo[];
  activeId?: string;
  currentMap?: string;
  tiled: boolean;
  loss: string;
  disabled: boolean;
  send: Send;
  onDirty: (dirty: boolean) => void;
  created: (id?: string) => void;
  copied: (id?: string) => void;
  updated: () => void;
  deleted: () => void;
};

function LocationForm({
  location, locations, activeId, currentMap, tiled, loss, disabled, send, onDirty, created, copied, updated, deleted,
}: FormProps) {
  const [name, setName] = useState(location?.name ?? '');
  const [music, setMusic] = useState(location?.music ? watchUrl(location.music) : '');
  const [confirm, setConfirm] = useState(false);
  const [confirmMap, setConfirmMap] = useState(false);
  const [saved, setSaved] = useState(false);
  const [map, setMap] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [mapError, setMapError] = useState(false);
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  const inputId = useId();
  const trimmed = name.trim();
  const duplicate = locations.some(item => item.id !== location?.id && item.name.toLowerCase() === trimmed.toLowerCase());
  const track = music.trim() ? parseYouTube(music.trim()) : null;
  const badMusic = !!music.trim() && !track;
  const valid = !!trimmed && trimmed.length <= 48 && !duplicate && !badMusic && !loading && !mapError;
  const preview = map ?? currentMap;
  const chooseLabel = preview || tiled ? 'Заменить карту' : 'Добавить карту';
  const dirty = loading || mapError || !!map || trimmed !== (location?.name ?? '')
    || badMusic || track?.videoId !== location?.music?.videoId || track?.start !== location?.music?.start;
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);

  async function chooseMap(file: File) {
    const current = ++request.current;
    setLoading(true);
    setMapError(false);
    setMap(undefined);
    setSaved(false);
    try {
      const image = await mapImage(file);
      if (current === request.current) setMap(image);
    } catch {
      if (current === request.current) setMapError(true);
    } finally {
      if (current === request.current) setLoading(false);
    }
  }

  function clearMap() {
    request.current++;
    setMap(undefined);
    setLoading(false);
    setMapError(false);
    setSaved(false);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || disabled) return;
    if (location && map && map !== currentMap && loss) return setConfirmMap(true);
    save();
  }

  function save() {
    setConfirmMap(false);
    if (location) send({ type: 'updateScene', id: location.id, name: trimmed, music: track, map }, () => {
      if (location.id === activeId) updated();
      else { setSaved(true); setMap(undefined); }
    });
    else send({ type: 'createScene', name: trimmed, music: track, map }, created);
  }

  return <form className="location-form" data-testid="location-form" aria-busy={loading} onSubmit={submit}>
    <div className="location-form-heading">
      <MapPin /><h3>{location ? 'Настройки локации' : text.create}</h3>
      {location && <button type="button" className="location-copy" disabled={disabled || dirty}
        data-testid="location-copy" title={dirty ? 'Сначала сохраните изменения' : text.copyHint}
        onClick={() => send({ type: 'copyScene', id: location.id }, copied)}><Copy />{text.copy}</button>}
    </div>
    <section className="location-map" aria-label="Карта локации">
      <div className={'location-map-preview' + (loading ? ' is-loading' : '')} data-testid="location-map-preview">
        {preview ? <img src={preview} alt="Предпросмотр карты локации" data-testid="location-map-image" /> :
          <span><MapPin />{tiled ? 'Загруженная карта' : 'Карта по умолчанию'}</span>}
        {map && <small>Новая карта</small>}
      </div>
      <div className="location-map-controls">
        <label className="button upload"><ImagePlus />{chooseLabel}
          <input type="file" accept="image/png,image/jpeg,image/webp" disabled={disabled || loading}
            aria-label={chooseLabel + ' локации'} data-testid="location-map-file"
            onChange={event => {
              const file = event.target.files?.[0];
              if (file) void chooseMap(file);
              event.target.value = '';
            }} />
        </label>
        <small role={loading ? 'status' : undefined}>{loading ? 'Готовим карту…' : 'JPG, PNG, WebP · до 20 МБ · кадр 16:9'}</small>
        {(map || loading || mapError) && <button type="button" className="plain" disabled={disabled}
          data-testid="location-map-clear" onClick={clearMap}><X />{currentMap || tiled ? 'Отменить замену' : 'Убрать файл'}</button>}
      </div>
    </section>
    {mapError && <small role="alert" className="location-map-error" data-testid="location-map-error">
      Не удалось открыть карту. Выберите JPG, PNG или WebP до 20 МБ или уберите файл.
    </small>}
    <label htmlFor={inputId + '-name'}>{text.name}
      <input id={inputId + '-name'} required maxLength={48} value={name} autoComplete="off"
        autoFocus={!location} disabled={disabled} data-testid="location-name-input" aria-invalid={duplicate || undefined}
        aria-describedby={duplicate ? inputId + '-duplicate' : undefined} placeholder="Например, Старая таверна"
        onChange={event => { setName(event.target.value); setSaved(false); }} />
    </label>
    {duplicate && <small role="alert" id={inputId + '-duplicate'}>Локация с таким названием уже есть.</small>}
    <label htmlFor={inputId + '-music'}>{text.music}<span className="location-music-field">
      <input id={inputId + '-music'} type="text" inputMode="url" value={music} autoComplete="off"
        disabled={disabled} placeholder="Ссылка на видео · необязательно" data-testid="location-music-input"
        aria-invalid={badMusic || undefined} aria-describedby={inputId + (badMusic ? '-music-error' : '-music-hint')}
        onChange={event => { setMusic(event.target.value); setSaved(false); }} />
      {music && <button type="button" className="icon" disabled={disabled} aria-label="Убрать музыку"
        title="Убрать музыку" data-testid="location-music-clear" onClick={() => { setMusic(''); setSaved(false); }}><X /></button>}
    </span></label>
    {badMusic && <small role="alert" id={inputId + '-music-error'}>Вставьте ссылку на видео YouTube.</small>}
    <p className="location-music-hint" id={inputId + '-music-hint'}><Music2 />{text.musicHint}</p>
    <button type="submit" className="primary wide" disabled={!valid || disabled} data-testid="location-save">
      {location ? 'Сохранить' : 'Добавить в библиотеку'}
    </button>
    {confirmMap && loss && <MapChange loss={loss} action="Заменить карту" disabled={!valid || disabled}
      close={() => setConfirmMap(false)} confirm={save} />}
    <small className="location-saved" role="status">{saved ? 'Изменения сохранены' : !location ? 'Новая локация откроется только у мастера.'
      : dirty && location.id !== activeId ? 'Сохраните изменения перед показом игрокам.' : '\u00a0'}</small>
    {location && location.id !== activeId && <div className="location-delete">
      {confirm ? <div className="location-confirm" data-testid="location-delete-confirm">
        <p>Удалить «{location.name}»? Восстановить локацию после удаления не получится.</p>
        <div><button type="button" disabled={disabled} onClick={() => setConfirm(false)}>Отмена</button>
          <button type="button" className="danger" disabled={disabled} data-testid="location-delete-submit"
            onClick={() => send({ type: 'deleteScene', id: location.id }, deleted)}><Trash2 />Удалить</button></div>
      </div> : <button type="button" className="plain danger" disabled={disabled} data-testid="location-delete"
        onClick={() => setConfirm(true)}><Trash2 />Удалить локацию</button>}
    </div>}
  </form>;
}
