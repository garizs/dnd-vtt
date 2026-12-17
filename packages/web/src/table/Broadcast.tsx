import { msg } from './i18n.ts';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Expand, Eye, EyeOff, Monitor, Pin, PinOff, ScanEye, X } from 'lucide-react';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import { Modal } from './Editor.tsx';
import { ToolButton } from './GMHints.tsx';
import './broadcast.css';

const text = {
  display: msg('Открыть ТВ'),
  pause: msg('Приватная пауза'),
  resume: msg('Открыть игрокам'),
  closedStatus: msg('Пауза · заставка'),
  preview: msg('Глазами игроков'),
  pin: msg('Закрепить мини-превью ТВ'),
  unpin: msg('Свернуть мини-превью ТВ'),
  enlarge: msg('Увеличить текущий кадр ТВ'),
  live: msg('Сейчас на ТВ'),
  draft: msg('Подготовка'),
  up: msg('Переместить превью над панелью'),
  down: msg('Переместить превью под панель'),
  frame: msg('Кадр общего экрана 1920 × 1080'),
  future: msg('После открытия игроки увидят этот кадр. Пока на ТВ и телефонах заставка. Можно готовить сцену.'),
  current: msg('Этот кадр открыт игрокам на общем экране.'),
  transfer: msg('«Открыть ТВ» запускает отдельное окно. Перенесите его на телевизор или выберите для трансляции.'),
  separate: msg('Оставьте интерфейс мастера на своём экране.'),
  windows: msg('Окна экрана стола на ПК'),
  noWindows: msg('Если окно не появилось, разрешите всплывающие окна.'),
  windowNote: msg('Это число окон ПК. Трансляцию на ТВ проверьте в своей программе.'),
  intermission: msg('Небольшая пауза'),
  soon: msg('Скоро продолжим'),
};

const frameWidth = 1920;
const frameHeight = 1080;
const frameDocument = '<!doctype html><html lang="ru"><head><meta charset="utf-8"></head><body style="margin:0;width:1920px;height:1080px;overflow:hidden"><div id="broadcast-preview-root" data-testid="broadcast-preview-content" style="width:100%;height:100%"></div></body></html>';

// An actual TV viewport keeps vw/vh and fixed-position display layers faithful.
// React still owns the content; this document opens no connection of its own.
function PreviewFrame({ children, mini }: { children: ReactNode; mini?: boolean }) {
  const holder = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [target, setTarget] = useState<HTMLElement>();
  useEffect(() => {
    const element = holder.current;
    if (!element) return;
    const update = () => setScale(Math.min(element.clientWidth / frameWidth, element.clientHeight / frameHeight));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return <div className="broadcast-screen" ref={holder} data-testid={mini ? 'broadcast-mini-screen' : 'broadcast-preview-screen'}>
    {/* The static document contains only the mount point. A script-disabled frame
        displays canvas fallback content even when its bitmap is already painted. */}
    <iframe title={text.frame} width={frameWidth} height={frameHeight} srcDoc={frameDocument}
      tabIndex={-1} data-testid={mini ? 'broadcast-mini-frame' : 'broadcast-preview-frame'}
      style={{ transform: `scale(${scale})` }} onLoad={event => {
        const frame = event.currentTarget.contentDocument;
        if (!frame) return;
        for (const style of document.querySelectorAll('style, link[rel="stylesheet"]')) {
          frame.head.append(style.cloneNode(true));
        }
        setTarget(frame.getElementById('broadcast-preview-root') ?? undefined);
      }} />
    {target && createPortal(children, target)}
  </div>;
}

type BroadcastProps = {
  view: View;
  send: Send;
  disabled: boolean;
  error: string;
  live: ReactNode;
  publication: ReactNode;
  children: ReactNode;
};

type Mode = 'draft' | 'live';

export function Broadcast({ view, send, disabled, error, children, live, publication }: BroadcastProps) {
  const [preview, setPreview] = useState<Mode>();
  const [dock, setDock] = useState<HTMLElement | null>(null);
  const [top, setTop] = useState(false);
  const pin = useRef<HTMLButtonElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement>(null);
  const closed = !!view.curtain;
  const preparing = !view.presentation && view.activeId !== view.locationId;
  const liveName = view.locations?.find(scene => scene.id === view.activeId)?.name ?? '';
  const publicContent = closed ? text.closedStatus : view.presentation ? msg('Изображение · пауза')
    : view.invite ? msg('Карта и QR') : msg('Карта');
  const liveLabel = !closed && !view.presentation ? publicContent + ' · ' + liveName : publicContent;
  const windows = view.displays ?? 0;
  const [opening, setOpening] = useState<{ previous: number }>();
  const [blocked, setBlocked] = useState(false);
  const displayLink = '/display#' + view.displayKey;
  useEffect(() => {
    if (!opening) return;
    if (windows > opening.previous) {
      setOpening(undefined);
      setBlocked(false);
      return;
    }
    // noopener always returns null. A display handshake, not a window
    // reference or a preview iframe, confirms that an extra viewer joined.
    const timer = window.setTimeout(() => setBlocked(true), 4000);
    return () => window.clearTimeout(timer);
  }, [opening, windows]);
  const label = closed ? text.resume : text.pause;
  const changeScene = preview === 'draft' && preparing;
  const close = () => setPreview(undefined);
  function inspect(mode: Mode) {
    const current = document.activeElement;
    returnTo.current = current instanceof HTMLElement && current !== document.body ? current : open.current;
    setPreview(mode);
  }
  useEffect(() => {
    if (preview || !returnTo.current) return;
    const target = returnTo.current;
    returnTo.current = null;
    (target.isConnected ? target : open.current)?.focus({ preventScroll: true });
  }, [preview]);
  function unpin() {
    setDock(null);
    pin.current?.focus();
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.code !== 'KeyG' || event.repeat || event.defaultPrevented || event.isComposing ||
        event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest(
        'input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"], [role="listbox"]',
      )) return;
      if (open.current?.closest('[inert]') ||
          document.querySelector('dialog[open], [aria-modal="true"], [role="menu"], [aria-haspopup][aria-expanded="true"]')) return;
      event.preventDefault();
      open.current?.click();
    }
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  function sceneNote() {
    if (preview === 'live' && closed) {
      return preparing ? msg`На ТВ заставка. После открытия игроки вернутся в локацию «${liveName}».`
        : msg('На ТВ заставка. Телефоны на паузе.');
    }
    if (view.presentation) return closed ? msg('После открытия на ТВ появится изображение. Телефоны останутся на паузе.')
      : msg('На ТВ изображение. Телефоны на паузе.');
    if (changeScene) return msg('Предпросмотр локации «') + view.locationName + '». ' + (closed
      ? msg('После смены локации заставка останется до открытия игрокам.')
      : msg`Сейчас игроки в локации «${liveName}».`);
    return closed ? text.future : preparing ? liveLabel : text.current;
  }

  function toggle(fromPreview = false) {
    if (fromPreview && changeScene && view.locationId) {
      send({ type: 'showScene', id: view.locationId }, close);
      return;
    }
    send({ type: 'curtain', closed: !closed }, fromPreview && closed ? close : undefined);
  }
  function openWindow(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setOpening({ previous: windows });
    setBlocked(false);
    // With noopener the result is null even when the window opens successfully.
    window.open(event.currentTarget.href, '_blank', 'popup,noopener,noreferrer,width=1280,height=720');
  }

  return <>
    <div className={'broadcast-control' + (closed ? ' is-private' : '')} role="group" aria-label={msg('Общий экран')}>
      <small className="broadcast-status" role="status" data-testid="broadcast-status" title={liveLabel}>
        <span>{msg('Экранов · ')}<strong data-testid="broadcast-count">{windows}</strong></span>
        <span data-testid={view.presentation ? 'presentation-status' : undefined}>{preparing ? liveLabel : publicContent}</span>
      </small>
      <div className="broadcast-buttons">
        <a className="button" href={displayLink} target="_blank" rel="noopener noreferrer"
          title={msg('Открыть отдельное окно стола для телевизора. Перенесите его на второй экран.')}
          data-testid="broadcast-open" onClick={openWindow}><Monitor />{text.display}</a>
        <button type="button" ref={open} className="broadcast-watch" aria-label={text.preview}
          title={msg('Посмотреть кадр у себя. Игроки не увидят изменений · G')}
          aria-keyshortcuts="G" aria-haspopup="dialog" data-testid="broadcast-preview" onClick={() => inspect('draft')}>
          <ScanEye />{msg('Просмотр')}<kbd>G</kbd>
        </button>
        <button ref={pin} type="button" className="icon" title={dock ? text.unpin : text.pin} aria-label={dock ? text.unpin : text.pin}
          data-testid="broadcast-pin" aria-pressed={!!dock} onClick={event => setDock(dock ? null : event.currentTarget.closest('.gm'))}>
          {dock ? <PinOff /> : <Pin />}
        </button>
        {publication}
        <ToolButton className="broadcast-pause" disabled={disabled} aria-pressed={closed}
          title={closed ? view.presentation ? msg('Открыть на ТВ подготовленное изображение. Ходы останутся на паузе.')
            : msg`Убрать заставку и вернуть игроков в «${liveName}».`
            : msg('Скрыть карту за заставкой на ТВ и телефонах. Игроки не смогут действовать.')}
          data-testid="broadcast-curtain" onClick={() => toggle()}>
          {closed ? <Eye /> : <EyeOff />}{label}
        </ToolButton>
      </div>
    </div>
    {blocked && <Modal title={msg('Экран не подключился')} close={() => { setBlocked(false); setOpening(undefined); }}>
      <p data-testid="broadcast-blocked">{msg('Если окно не появилось, разрешите всплывающие окна для этого стола или откройте ТВ во вкладке. Перенесите на телевизор только её.')}</p>
      <a className="button primary" href={displayLink} target="_blank" rel="noopener noreferrer"
        onClick={() => { setBlocked(false); setOpening({ previous: windows }); }}>{msg('Открыть ТВ во вкладке')}</a>
    </Modal>}
    {dock && createPortal(
      <aside className="broadcast-mini" aria-label={text.live} data-testid="broadcast-mini" data-position={top ? 'top' : 'bottom'}
        onKeyDown={event => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          unpin();
        }}>
        <header>
          <Monitor /><strong title={liveLabel}>{liveLabel}</strong>
          <button type="button" title={top ? text.down : text.up} aria-label={top ? text.down : text.up}
            data-testid="broadcast-mini-move" onClick={() => setTop(!top)}>{top ? <ArrowDown /> : <ArrowUp />}</button>
          <button type="button" title={text.unpin} aria-label={text.unpin}
            data-testid="broadcast-mini-close" onClick={unpin}><X /></button>
        </header>
        <div className="broadcast-thumb">
          {/* Keep the dock's grid track during inspection, with only one TV tree running. */}
          {!preview && <PreviewFrame mini>{live}</PreviewFrame>}
          <button type="button" title={text.enlarge} aria-label={text.enlarge} aria-haspopup="dialog"
            data-testid="broadcast-mini-open" onClick={() => inspect('live')}><Expand /></button>
        </div>
      </aside>, dock)}
    {preview && <Modal title={text.preview} close={close}>
      <section className="broadcast-preview" data-testid="broadcast-dialog" data-mode={preview}
        onKeyDown={event => event.stopPropagation()}>
        <div className="broadcast-preview-heading">
          <p className={'broadcast-scene-note' + (closed ? ' is-private' : '')} data-testid="broadcast-preview-status">
            {closed || changeScene ? <EyeOff /> : <Eye />}{sceneNote()}
          </p>
          {(closed || preparing) && <div className="broadcast-modes" role="group" aria-label={msg('Кадр для просмотра')}>
            <button type="button" data-testid="broadcast-preview-draft" aria-pressed={preview === 'draft'}
              onClick={() => setPreview('draft')}>{text.draft}</button>
            <button type="button" data-testid="broadcast-preview-live" aria-pressed={preview === 'live'}
              onClick={() => setPreview('live')}>{text.live}</button>
          </div>}
        </div>
        <PreviewFrame>{preview === 'live' ? live : children}</PreviewFrame>
        <div className="broadcast-instructions">
          <p>{text.transfer} <strong>{text.separate}</strong></p>
          <div className="broadcast-window-note">
            <Monitor /><span><strong data-testid="broadcast-windows">{text.windows}: {windows}</strong>
              <small>{windows ? text.windowNote : text.noWindows + ' ' + text.windowNote}</small></span>
          </div>
        </div>
        {error && <small role="alert">{error}</small>}
        <div className="broadcast-preview-actions">
          <button type="button" onClick={close} data-testid="broadcast-back">{msg('Вернуться к столу мастера')}</button>
          <button type="button" className={closed ? 'primary' : ''} disabled={disabled}
            data-testid="broadcast-preview-curtain" onClick={() => toggle(true)}>
            {closed || changeScene ? <Eye /> : <EyeOff />}{changeScene ? (closed ? msg('Сменить за заставкой') : msg('В игру')) : label}
          </button>
        </div>
      </section>
    </Modal>}
  </>;
}

export function Intermission({ phone, handout }: { phone: boolean; handout: boolean }) {
  return <main className={'intermission' + (phone ? ' intermission-phone' : '')} data-testid="intermission">
    <div className="intermission-content" role="status">
      <svg className="intermission-mark" viewBox="0 0 120 120" fill="none" aria-hidden="true">
        <path d="M60 7 106 34v52l-46 27L14 86V34Z" />
        <path d="m60 28 27 32-27 32-27-32Z" />
        <path d="M60 7v21m46 6L87 60l19 26M60 92v21M14 86l19-26-19-26M33 60h54" />
        <circle cx="60" cy="60" r="5" />
      </svg>
      <div className="intermission-rule" aria-hidden="true"><i /></div>
      <h1>{handout ? msg('Игра на паузе') : text.intermission}</h1>
      <p>{handout ? msg('Посмотрите на общий экран') : text.soon}</p>
    </div>
  </main>;
}
