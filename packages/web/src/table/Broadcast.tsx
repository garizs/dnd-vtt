import { msg } from './i18n.ts';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Eye, EyeOff, Monitor, ScanEye } from 'lucide-react';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import { Modal } from './Editor.tsx';
import './broadcast.css';

const text = {
  display: msg('Экран стола'),
  pause: msg('Приватная пауза'),
  resume: msg('Открыть игрокам'),
  openStatus: msg('Показ игрокам открыт'),
  closedStatus: msg('Пауза · ТВ и телефоны закрыты'),
  preview: msg('Предпросмотр экрана стола'),
  frame: msg('Кадр общего экрана 1920 × 1080'),
  future: msg('После открытия игроки увидят этот кадр. Пока на ТВ и телефонах заставка. Можно готовить сцену.'),
  current: msg('Этот кадр открыт игрокам на общем экране.'),
  transfer: msg('Откройте отдельное окно «Экран стола» и передайте его или выделенный экран ПК на ТВ.'),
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
function PreviewFrame({ children }: { children: ReactNode }) {
  const holder = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [target, setTarget] = useState<HTMLElement>();
  useEffect(() => {
    const element = holder.current;
    if (!element) return;
    const update = () => setScale(element.clientWidth / frameWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return <div className="broadcast-screen" ref={holder} data-testid="broadcast-preview-screen">
    {/* The static document contains only the mount point. A script-disabled frame
        displays canvas fallback content even when its bitmap is already painted. */}
    <iframe title={text.frame} width={frameWidth} height={frameHeight} srcDoc={frameDocument}
      tabIndex={-1} data-testid="broadcast-preview-frame"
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
  children: ReactNode;
};

export function Broadcast({ view, send, disabled, error, children }: BroadcastProps) {
  const [preview, setPreview] = useState(false);
  const closed = !!view.curtain;
  const preparing = view.activeId !== view.locationId;
  const liveName = view.locations?.find(scene => scene.id === view.activeId)?.name;
  const windows = view.displays ?? 0;
  const label = closed ? text.resume : text.pause;
  function toggle(fromPreview = false) {
    if (fromPreview && preparing && view.locationId) {
      send({ type: 'showScene', id: view.locationId }, () => setPreview(false));
      return;
    }
    send({ type: 'curtain', closed: !closed }, fromPreview && closed ? () => setPreview(false) : undefined);
  }
  function openWindow(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // With noopener the result is null even when the window opens successfully.
    window.open(event.currentTarget.href, '_blank', 'popup,noopener,noreferrer,width=1280,height=720');
  }

  return <>
    <div className={'broadcast-control' + (closed ? ' is-private' : '')}>
      <div className="broadcast-buttons">
        <a className="button primary" href={'/display#' + view.displayKey} target="_blank" rel="noopener noreferrer"
          data-testid="broadcast-open" onClick={openWindow}><Monitor />{text.display}<b title={text.windows}>{windows}</b></a>
        <button type="button" className="broadcast-pause" disabled={disabled} aria-pressed={closed}
          data-testid="broadcast-curtain" onClick={() => toggle()}>
          {closed ? <Eye /> : <EyeOff />}{label}
        </button>
        <button type="button" className="icon" title={text.preview} aria-label={text.preview}
          data-testid="broadcast-preview" onClick={() => setPreview(true)}><ScanEye /></button>
      </div>
      <small className="broadcast-status" role="status" data-testid="broadcast-status">
        <span aria-hidden="true" />{closed ? text.closedStatus : preparing ? msg('У игроков · ') + liveName : text.openStatus}
      </small>
    </div>
    {preview && <Modal title={text.preview} close={() => setPreview(false)}>
      <section className="broadcast-preview" data-testid="broadcast-dialog" onKeyDown={event => event.stopPropagation()}>
        <p className={'broadcast-scene-note' + (closed ? ' is-private' : '')} data-testid="broadcast-preview-status">
          {closed || preparing ? <EyeOff /> : <Eye />}{preparing
            ? msg('Предпросмотр локации «') + view.locationName + '». ' + (closed
              ? msg('После смены локации заставка останется до открытия игрокам.')
              : msg('Сейчас игроки в локации «') + liveName + '».')
            : closed ? text.future : text.current}
        </p>
        <PreviewFrame>{children}</PreviewFrame>
        <div className="broadcast-instructions">
          <p>{text.transfer} <strong>{text.separate}</strong></p>
          <div className="broadcast-window-note">
            <Monitor /><span><strong data-testid="broadcast-windows">{text.windows}: {windows}</strong>
              <small>{windows ? text.windowNote : text.noWindows + ' ' + text.windowNote}</small></span>
          </div>
        </div>
        {error && <small role="alert">{error}</small>}
        <div className="broadcast-preview-actions">
          <small>1920 × 1080</small>
          <button type="button" className={closed ? 'primary' : ''} disabled={disabled}
            data-testid="broadcast-preview-curtain" onClick={() => toggle(true)}>
            {closed || preparing ? <Eye /> : <EyeOff />}{preparing ? (closed ? msg('Сменить за заставкой') : msg('В игру')) : label}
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
