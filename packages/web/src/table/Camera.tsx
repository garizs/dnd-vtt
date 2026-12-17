import { msg } from './i18n.ts';
import { useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Check, Focus, Hand, Maximize, Minus, Monitor, MonitorUp, Plus } from 'lucide-react';
import { displayCamera, fullMap, maxZoom, panCamera, zoomCamera } from '@vtt/shared/table/camera.ts';
import { defaultGrid, type Camera, type View } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import { ToolButton } from './GMHints.tsx';
import './camera.css';

type Props = { view: View; send?: Send; disabled?: boolean; inert?: boolean; children: ReactNode };
type Drag = { id: number; x: number; y: number; start: Camera; latest?: Camera };

// Native scrolling keeps tile visibility, hit tests and drag distances in
// the same CSS pixels. Read both bounds once per input or actual resize.
function position(stage: HTMLDivElement, camera: Camera, dx = 0, dy = 0) {
  const frame = stage.getBoundingClientRect();
  const map = stage.firstElementChild!.getBoundingClientRect();
  if (!map.width || !map.height) return camera;
  const next = panCamera(camera, frame, map, dx, dy);
  stage.scrollTo(next.x * map.width - frame.width / 2, next.y * map.height - frame.height / 2);
  return next;
}

export function CameraStage({ view, send, disabled, inert, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [local, setLocal] = useState(fullMap);
  const [hand, setHand] = useState(false);
  const master = !!send;
  const camera = master ? local : displayCamera(view, view.grid ?? defaultGrid);
  const panning = hand && camera.zoom > 1;

  const centre = useEffectEvent(() => {
    const stage = ref.current;
    if (!stage) return;
    if (drag.current && (inert || drag.current.start.zoom !== camera.zoom)) drag.current = null;
    const next = position(stage, drag.current?.latest ?? camera);
    if (drag.current) drag.current.latest = next;
    else if (master && (next.x !== camera.x || next.y !== camera.y)) setLocal(next);
  });
  useLayoutEffect(() => { centre(); }, [master, camera.x, camera.y, camera.zoom, inert]);
  useLayoutEffect(() => {
    const stage = ref.current!;
    const observer = new ResizeObserver(() => centre());
    observer.observe(stage);
    observer.observe(stage.firstElementChild!);
    return () => observer.disconnect();
  }, []);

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
  const wheelZoom = useEffectEvent((factor: number, event: WheelEvent) => zoom(factor, event));
  useLayoutEffect(() => {
    const stage = ref.current!;
    if (!master || inert) return;
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || event.buttons || !event.deltaY) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1);
      wheelZoom(2 ** (-Math.max(-300, Math.min(300, delta)) / 300), event);
    }
    stage.addEventListener('wheel', wheel, { passive: false });
    return () => stage.removeEventListener('wheel', wheel);
  }, [master, inert]);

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
      // No React work for intermediate pointer coordinates. Commit once,
      // including pointer cancellation and release outside the map.
      from.latest = position(event.currentTarget, from.start, event.clientX - from.x, event.clientY - from.y);
    }}
    onLostPointerCapture={event => {
      const from = drag.current;
      if (from?.id !== event.pointerId) return;
      drag.current = null;
      if (from.latest) setLocal(from.latest);
    }}>
    {children}
  </div>;
  if (!send) return stage;

  const blocked = disabled || inert || view.paused || view.curtain || !view.locationId ||
    view.activeId !== view.locationId || view.cameraRevision == null;
  const reason = view.curtain ? msg('Сначала откройте показ игрокам')
    : view.activeId !== view.locationId ? msg('Телевизор показывает другую локацию. Сначала выведите эту в игру.')
    : blocked ? msg('Дождитесь возобновления игры и связи со столом.') : undefined;
  const following = !!view.camera?.follow;
  const shared = !reason && !following && view.camera?.zoom === local.zoom && view.camera.x === local.x && view.camera.y === local.y;
  function broadcast(next: Camera | null) {
    if (!blocked && view.cameraRevision != null) send?.({ type: 'camera', camera: next, revision: view.cameraRevision });
  }
  return <div className="camera-master" inert={inert}>
    <div className="camera-controls" role="group" aria-label={msg("Камера карты")}>
      <ToolButton data-testid="camera-out" title={local.zoom === 1 ? msg('Карта уже видна целиком.') : msg('Отдалить карту у мастера')}
        aria-label={msg('Отдалить карту')} disabled={local.zoom === 1}
        onClick={() => zoom(1 / 1.5)}><Minus /></ToolButton>
      <button type="button" className="camera-fit" data-testid="camera-fit" title={msg("Вписать карту у мастера")}
        aria-label={msg("Вписать карту у мастера")} onClick={() => { setLocal(fullMap); setHand(false); }}>
        <Maximize />{Math.round(local.zoom * 100)}%
      </button>
      <ToolButton data-testid="camera-in" title={local.zoom === maxZoom ? msg('Достигнут максимальный масштаб.') : msg('Приблизить карту у мастера')}
        aria-label={msg('Приблизить карту')} disabled={local.zoom === maxZoom}
        onClick={() => zoom(1.5)}><Plus /></ToolButton>
      <ToolButton data-testid="camera-pan" aria-label={msg("Двигать карту")} aria-pressed={panning} disabled={local.zoom === 1}
        title={local.zoom === 1 ? msg('Сначала приблизьте карту у мастера.') : msg("Двигать карту мышью или стрелками · Shift или средняя кнопка без смены инструмента")}
        onClick={() => setHand(!hand)} onKeyDown={event => {
          if (local.zoom === 1) return;
          const dx = event.key === 'ArrowLeft' ? 1 : event.key === 'ArrowRight' ? -1 : 0;
          const dy = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0;
          if (!dx && !dy) return;
          event.preventDefault();
          const frame = ref.current!.getBoundingClientRect();
          const map = ref.current!.firstElementChild!.getBoundingClientRect();
          setLocal(panCamera(local, frame, map, dx * frame.width / 5, dy * frame.height / 5));
        }}><Hand /></ToolButton>
      <span className="spacer" />
      <ToolButton className="camera-send" data-testid="camera-send" disabled={blocked || local.zoom === 1 || shared}
        title={reason ?? (local.zoom === 1 ? msg('Сначала приблизьте карту. Для общего плана нажмите «Вся карта на ТВ».')
          : shared ? msg('Этот ракурс уже на экране стола') : msg('Передать текущий ракурс на экран стола'))}
        onClick={() => broadcast(local)}>
        {shared ? <Check /> : <MonitorUp />}{msg('Мой вид на ТВ')}
      </ToolButton>
      <ToolButton data-testid="camera-follow" aria-pressed={following} disabled={blocked}
        title={reason ?? (following ? msg('Отключить слежение и показать всю карту на ТВ')
          : msg('На ТВ следить за фигурой, чей сейчас ход. Если она скрыта, показать всю карту'))}
        onClick={() => broadcast(following ? null : { ...fullMap, follow: true, zoom: local.zoom > 1 ? local.zoom : 2 })}>
        <Focus />{msg('Следить на ТВ')}
      </ToolButton>
      <ToolButton data-testid="camera-reset" disabled={blocked || !view.camera}
        title={reason ?? (!view.camera ? msg('На ТВ уже видна вся карта.') : msg('Показать на ТВ всю карту, сохранив ракурс мастера'))} onClick={() => broadcast(null)}>
        <Monitor />{msg('Вся карта на ТВ')}
      </ToolButton>
    </div>
    {stage}
  </div>;
}
