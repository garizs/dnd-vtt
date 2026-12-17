import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import {
  Eye, EyeOff, Heart, KeyRound, Maximize2, Minus, Plus, RotateCcw, SlidersHorizontal,
  Swords, UserRoundCheck, type LucideIcon,
} from 'lucide-react';
import { sizeNames } from '@vtt/shared/table/bestiary.ts';
import { sizeOf } from '@vtt/shared/table/footprint.ts';
import { coord, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { msg } from './i18n.ts';
import { ru } from './ru.ts';
import './token-menu.css';

export type TokenMenuAction = 'damage' | 'heal' | 'conditions' | 'size' | 'visibility' | 'owner' | 'lobby' | 'turn' | 'revive';
type Props = {
  view: View; token: Token; x: number; y: number; disabled: boolean;
  close: () => void; onAction: (action: TokenMenuAction) => void;
};

const enabled = 'button[role=menuitem]:enabled';

// Open beside the cursor, flipping towards the board at an edge.
function place(anchor: number, size: number, viewport: number) {
  const limit = viewport - size - 8;
  const start = anchor + 4 <= limit ? anchor + 4 : anchor - size - 4;
  return Math.max(8, Math.min(start, limit)) + 'px';
}

export function TokenMenu({ view, token, x, y, disabled, close, onAction }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const hero = token.kind === 'hero';
  const locked = hero && view.activeId !== view.locationId ? ru.party : undefined;
  const blocked = disabled || !!view.paused || !!view.pendingMove;
  const label = token.name + ' · ' + coord(token);
  const hp = token.health;

  useLayoutEffect(() => {
    const box = ref.current!;
    box.showModal();
    function position() {
      const { width, height } = box.getBoundingClientRect();
      box.style.left = place(x, width, window.innerWidth);
      box.style.top = place(y, height, window.innerHeight);
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(box);
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      box.close();
    };
  }, [x, y]);
  useLayoutEffect(() => {
    const box = ref.current!;
    // A live update can disable or remove a focused action.
    if (!box.querySelector(enabled + ':focus')) box.querySelector<HTMLButtonElement>(enabled)?.focus();
  });

  function dismiss() {
    // Restore focus to the piece before another dialog takes it.
    ref.current?.close();
    close();
  }

  function key(event: KeyboardEvent<HTMLDialogElement>) {
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      dismiss();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(enabled));
    if (!items.length) return;
    const index = items.findIndex(item => item === document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }

  function item(action: TokenMenuAction, Icon: LucideIcon, title: string, reason?: string) {
    return <button type="button" role="menuitem" tabIndex={-1} className={'token-menu-' + action} data-testid={'token-menu-' + action}
      title={reason} disabled={blocked || !!reason} onClick={() => {
        dismiss();
        onAction(action);
      }}>
      <Icon aria-hidden="true" />{title}
    </button>;
  }

  // Revealing a creature during combat adds it to the queue. A separate
  // turn command would immediately take the turn from the active participant.
  const show = view.initiative && !token.defeated ? msg('Показать и включить в очередь') : ru.show;
  const turn = !view.turn ? msg('Начать бой с этой фигуры') : view.turn === token.id ? ru.restart : ru.turn;
  return <dialog ref={ref} className="token-menu" aria-label={label} data-testid="token-menu"
    onKeyDown={key}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); dismiss(); }}
    onContextMenu={e => { e.preventDefault(); if (e.target === e.currentTarget) dismiss(); }}
    onClick={e => { if (e.target === e.currentTarget) dismiss(); }}>
    <div role="menu" aria-label={label}>
      <div className="token-menu-name" aria-hidden="true">
        <strong title={token.name}>{token.name}</strong>
        {hp && <span>{msg('Хиты')} {hp.current}{!!hp.max && '/' + hp.max}{!!hp.temp && ' +' + hp.temp}</span>}
      </div>
      {hp?.max ? <>
        {item('damage', Minus, msg('Урон…'), locked)}
        {item('heal', Plus, msg('Лечение…'), locked)}
      </> : item('damage', Heart, msg('Задать хиты…'), locked)}
      {item('conditions', SlidersHorizontal, msg('Скорости и состояния…'), locked)}
      {item('size', Maximize2, msg('Размер · ') + sizeNames[sizeOf(token)] + '…')}
      {hero ? <>
        {item('owner', KeyRound, msg('Передать на телефон…'), locked)}
        {view.lobby && !view.gmHeroes?.includes(token.id) &&
          item('lobby', UserRoundCheck, msg('Управление доступом…'), locked)}
      </> : item('visibility', token.hidden ? Eye : EyeOff, token.hidden ? show : ru.ambush)}
      {token.defeated ? item('revive', RotateCcw, msg('Вернуть в бой'), locked)
        : !token.hidden && item('turn', Swords, turn, view.initiativeCall ? msg('Идёт сбор инициативы') : undefined)}
    </div>
  </dialog>;
}
