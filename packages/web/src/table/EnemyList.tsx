import { msg } from './i18n.ts';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, List, X } from 'lucide-react';
import { sizeOf } from '../../../shared/src/table/footprint.ts';
import { coord, type Token, type View } from '../../../shared/src/table/protocol.ts';
import { Avatar } from './Board.tsx';
import { EnemyCard } from './EnemyCard.tsx';

type Props = { view: View; images: Map<string, string> };
const quadrants = [msg('слева вверху'), msg('справа вверху'), msg('слева внизу'), msg('справа внизу')];

function Picker({ view, images, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const outside = useRef(false);
  const last = useRef<HTMLButtonElement>(null);
  const [selection, select] = useState<string>();
  const [query, search] = useState('');
  // Use only the live player projection. A token entering fog must disappear
  // from the underlying list and from any open detail at the same time.
  const visible = view.tokens.filter(t => !t.hidden);
  const mobs = visible.filter(t => t.kind === 'mob');
  const current = mobs.find(t => t.id === selection);
  const tiny = new Map<string, Token[]>();
  for (const token of visible) {
    if (sizeOf(token) !== 'tiny') continue;
    const cell = coord(token);
    const group = tiny.get(cell) ?? [];
    group.push(token);
    tiny.set(cell, group);
  }
  const fold = (s: string) => s.trim().toLowerCase().replaceAll(/* i18n-data */ 'ё', /* i18n-data */ 'е');
  const matches = mobs.filter(t => !query || fold(t.name + ' ' + coord(t)).includes(fold(query)))
    .sort((a, b) => a.y - b.y || a.x - b.x);

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    if (current || !last.current) return;
    if (selection) select(undefined);
    (last.current.isConnected ? last.current : dismiss.current)?.focus({ preventScroll: true });
    last.current = null;
  }, [selection, current]);
  return <>
    <dialog ref={dialog} className="enemy-list" data-testid="enemy-list" aria-label={msg("Существа на карте")}
      onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}
      onPointerDown={e => { outside.current = e.target === e.currentTarget; }}
      onClick={e => { if (outside.current && e.target === e.currentTarget) close(); }}>
      <header>
        <h2>{msg('Существа')}</h2>
        <button type="button" className="icon" data-testid="enemy-list-close" aria-label={msg("Закрыть список")}
          ref={dismiss} onClick={close}><X /></button>
      </header>
      {(mobs.length > 8 || query) && <input type="search" value={query} onChange={e => search(e.target.value)}
        placeholder={msg("Имя или клетка")} aria-label={msg("Найти по имени или клетке")} />}
      <div className="enemy-list-rows">
        {matches.map(token => {
          const group = tiny.get(coord(token));
          const place = group && group.length > 1 && quadrants[group.indexOf(token)];
          return <button type="button" key={token.id} data-testid="enemy-list-row" data-enemy-id={token.id}
            aria-haspopup="dialog" onClick={e => { last.current = e.currentTarget; select(token.id); }}>
            <Avatar token={token} images={images} />
            <span><strong>{token.name}</strong>
              <small>{coord(token)}{place && ' · ' + place}{token.defeated && msg(' · Повержен')}</small>
            </span>
            <ChevronRight />
          </button>;
        })}
        {!matches.length && <span role="status">{mobs.length ? msg('Совпадений нет.') : msg('На карте нет видимых существ.')}</span>}
      </div>
    </dialog>
    {current && <EnemyCard token={current} images={images} close={() => select(undefined)} />}
  </>;
}

export function EnemyList({ view, images }: Props) {
  const [host, setHost] = useState<HTMLElement | ShadowRoot>();
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    setHost(undefined);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  return <>
    <button type="button" ref={trigger} className="enemy-list-open" data-testid="enemy-list-open"
      aria-label={msg("Существа на карте")} title={msg("Существа на карте")} aria-haspopup="dialog" aria-expanded={!!host}
      onClick={e => {
        // Keep the sheet's theme inside its shadow root, outside the map footer.
        const root = e.currentTarget.getRootNode();
        setHost(root instanceof ShadowRoot ? root : document.body);
      }}><List /><span>{msg('Существа')}</span></button>
    {host && createPortal(<Picker view={view} images={images} close={close} />, host)}
  </>;
}
