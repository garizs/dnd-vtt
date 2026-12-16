import { msg } from './i18n.ts';
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Check, Focus, Hand, Maximize, Minus, Monitor, MonitorUp, Plus } from 'lucide-react';
import { displayCamera, fullMap, maxZoom, panCamera, zoomCamera } from '@vtt/shared/table/camera.ts';
import { defaultGrid, type Camera, type View } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import './camera.css';

type Props = { view: View; send?: Send; disabled?: boolean; inert?: boolean; children: ReactNode };
type Drag = { id: number; x: number; y: number; start: Camera };

export function CameraStage({ view, send, disabled, inert, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [local, setLocal] = useState(fullMap);
  const [hand, setHand] = useState(false);
  const master = !!send;
  const camera = master ? local : displayCamera(view, view.grid ?? defaultGrid);
  const panning = hand && camera.zoom > 1;

  // Use real board dimensions and native scrolling so TileLayer, cell hit tests
  // and the token's drag distance all use the same CSS pixels.
  useLayoutEffect(() => {
    const stage = ref.current!;
    const board = stage.firstElementChild!;
    function centre() {
      const frame = stage.getBoundingClientRect();
      const map = board.getBoundingClientRect();
      if (!map.width || !map.height) return;
      const next = panCamera(camera, frame, map);
      stage.scrollTo(next.x * map.width - frame.width / 2, next.y * map.height - frame.height / 2);
      if (master && (next.x !== camera.x || next.y !== camera.y)) setLocal(next);
    }
    centre();
    const observer = new ResizeObserver(centre);
    observer.observe(stage);
    observer.observe(board);
    return () => observer.disconnect();
  }, [master, camera.x, camera.y, camera.zoom]);

  function zoom(factor: number, event?: WheelEvent) {
    const stage = ref.current!;
    const frame = stage.getBoundingClientRect();
    const board = stage.firstElementChild!.getBoundingClientRect();
    if (!board.width || !board.height) return;
    const dx = event ? event.clientX - frame.left - frame.width / 2 : 0;
    const dy = event ? event.clientY - frame.top - frame.height / 2 : 0;
    const next = zoomCamera(local, frame, board, factor, dx, dy);
    if (next.zoom === 1) setHand(false);
    setLocal(next);
  }
  useLayoutEffect(() => {
    const stage = ref.current!;
    if (!master || inert) return;
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || event.buttons || !event.deltaY) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1);
      zoom(2 ** (-Math.max(-300, Math.min(300, delta)) / 300), event);
    }
    stage.addEventListener('wheel', wheel, { passive: false });
    return () => stage.removeEventListener('wheel', wheel);
  }, [master, inert, local]);

  const stage = <div ref={ref} className="stage scroller camera-stage" inert={inert}
    style={{ '--camera-zoom': camera.zoom } as CSSProperties} data-pan={panning}
    onPointerDownCapture={event => {
      if (!master || !event.isPrimary || camera.zoom === 1 ||
          !(event.button === 1 || (event.button === 0 && (panning || event.shiftKey)))) return;
      event.preventDefault();
      event.stopPropagation();
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: local };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const from = drag.current;
      if (!from || from.id !== event.pointerId) return;
      const frame = event.currentTarget.getBoundingClientRect();
      const board = event.currentTarget.firstElementChild!.getBoundingClientRect();
      setLocal(panCamera(from.start, frame, board, event.clientX - from.x, event.clientY - from.y));
    }}
    onLostPointerCapture={() => { drag.current = null; }}>
    {children}
  </div>;
  if (!send) return stage;

  const blocked = disabled || inert || view.paused || view.curtain || !view.locationId ||
    view.activeId !== view.locationId || view.cameraRevision == null;
  const reason = view.curtain ? msg('Сначала откройте показ игрокам')
    : view.activeId !== view.locationId ? msg('Доступно в текущей локации игроков') : undefined;
  const following = !!view.camera?.follow;
  const shared = !reason && !following && view.camera?.zoom === local.zoom && view.camera.x === local.x && view.camera.y === local.y;
  function broadcast(next: Camera | null) {
    if (!blocked && view.cameraRevision != null) send?.({ type: 'camera', camera: next, revision: view.cameraRevision });
  }
  return <div className="camera-master" inert={inert}>
    <div className="camera-controls" role="group" aria-label={msg("Камера карты")}>
      <button type="button" data-testid="camera-out" title={msg("Отдалить карту")} disabled={local.zoom === 1}
        onClick={() => zoom(1 / 1.5)}><Minus /></button>
      <button type="button" className="camera-fit" data-testid="camera-fit" title={msg("Вписать карту у мастера")}
        aria-label={msg("Вписать карту у мастера")} onClick={() => { setLocal(fullMap); setHand(false); }}>
        <Maximize />{Math.round(local.zoom * 100)}%
      </button>
      <button type="button" data-testid="camera-in" title={msg("Приблизить карту")} disabled={local.zoom === maxZoom}
        onClick={() => zoom(1.5)}><Plus /></button>
      <button type="button" data-testid="camera-pan" aria-pressed={panning} disabled={local.zoom === 1}
        title={msg("Двигать карту мышью или стрелками · Shift или средняя кнопка без смены инструмента")}
        onClick={() => setHand(!hand)} onKeyDown={event => {
          const dx = event.key === 'ArrowLeft' ? 1 : event.key === 'ArrowRight' ? -1 : 0;
          const dy = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0;
          if (!dx && !dy) return;
          event.preventDefault();
          const frame = ref.current!.getBoundingClientRect();
          const map = ref.current!.firstElementChild!.getBoundingClientRect();
          setLocal(panCamera(local, frame, map, dx * frame.width / 5, dy * frame.height / 5));
        }}><Hand /></button>
      <span className="spacer" />
      <button type="button" className="camera-send" data-testid="camera-send" disabled={blocked || local.zoom === 1 || shared}
        title={reason ?? (shared ? msg('Этот ракурс уже на экране стола') : msg('Передать текущий ракурс на экран стола'))}
        onClick={() => broadcast(local)}>
        {shared ? <Check /> : <MonitorUp />}{msg('Мой вид на ТВ')}
      </button>
      <button type="button" data-testid="camera-follow" aria-pressed={following} disabled={blocked}
        title={reason ?? (following ? msg('Отключить слежение и показать всю карту на ТВ')
          : msg('На ТВ следить за фигурой, чей сейчас ход. Если она скрыта, показать всю карту'))}
        onClick={() => broadcast(following ? null : { ...fullMap, follow: true, zoom: local.zoom > 1 ? local.zoom : 2 })}>
        <Focus />{msg('Следить на ТВ')}
      </button>
      <button type="button" data-testid="camera-reset" disabled={blocked || !view.camera}
        title={reason ?? msg('Показать на ТВ всю карту, сохранив ракурс мастера')} onClick={() => broadcast(null)}>
        <Monitor />{msg('Вся карта на ТВ')}
      </button>
    </div>
    {stage}
  </div>;
}
