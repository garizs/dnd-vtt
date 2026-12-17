import { msg } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { Dices, Pencil, Swords } from 'lucide-react';
import type { CollectionView, InitiativeResult } from '@vtt/shared/table/collection.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { fullyVisible } from '@vtt/shared/table/footprint.ts';
import { sortInitiative } from '@vtt/shared/table/initiative.ts';
import { coord, defaultGrid, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { Avatar } from './Board.tsx';
import { Modal } from './Modal.tsx';
import { ToolButton } from './GMHints.tsx';
import { InitiativeInput, scoreDetail } from './PlayerScore.tsx';
import type { Send } from './connection.ts';
import { ru } from './ru.ts';
import './collect.css';

type Props = { view: View; images: Map<string, string>; send: Send; disabled: boolean; error: string };
type Edit = { token: Token; result?: InitiativeResult; bonus?: number };

export function Collect({ view, send, disabled, ...rest }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const call = view.initiativeCall;
  const available = view.tokens.filter(t => !t.hidden && !t.defeated);
  const readOnly = view.activeId !== view.locationId ? msg('Для сбора инициативы выберите «Показать игрокам» в этой локации.')
    : view.curtain ? msg('Для сбора инициативы откройте показ игрокам.') : '';
  useEffect(() => {
    if (!call || view.paused) setOpen(false);
  }, [call, view.paused]);
  useEffect(() => { setOpen(false); }, [view.locationId]);
  useEffect(() => {
    if (open) return () => trigger.current?.focus();
  }, [open]);
  if (view.initiative || (!call && !available.length)) return null;
  function show() {
    if (call) setOpen(true);
    else if (view.initiativeRevision !== undefined) {
      send({ type: 'collectInitiative', revision: view.initiativeRevision }, () => setOpen(true));
    }
  }
  return <>
    <ToolButton ref={trigger} data-testid="collect-open" className="wide collect-open"
      title={readOnly || msg('Получить броски с телефонов и задать результаты вручную до начала боя.')}
      disabled={disabled || (!call && (!!readOnly || view.initiativeRevision === undefined))}
      onClick={show}>
      <Dices />{call ? <>{msg('Сбор инициативы ')}<b>{Object.keys(call.entries).length}{msg(' из ')}{available.length}</b></>
        : msg('Собрать инициативу')}
    </ToolButton>
    {open && call && <CollectionDialog key={call.id} {...rest} close={() => setOpen(false)}
      {...{ view, call, send, disabled, readOnly, available }} />}
  </>;
}

function CollectionDialog({ view, call, images, send, disabled, error, close, readOnly, available }: Props & {
  call: CollectionView; close: () => void; readOnly: string; available: Token[];
}) {
  const [edit, setEdit] = useState<Edit>();
  const [confirm, setConfirm] = useState<number>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { if (!edit && confirm === undefined) trigger.current?.focus(); }, [edit, confirm]);
  const blocked = disabled || !!readOnly;
  const members = new Map(view.tokens.filter(t => !t.hidden).map(t => [t.id, t]));
  const scores = Object.fromEntries(Object.entries(call.entries).map(([id, result]) => [id, result.total]));
  const order = sortInitiative([...members.keys()], scores);
  const waiting = available.filter(t => !call.entries[t.id]);
  const grid = view.grid ?? defaultGrid;
  const cells = revealedCells(view.fog, grid);
  const finish = (start: boolean) =>
    send({ type: 'finishInitiative', call: call.id, revision: call.revision, start }, close);
  const current = edit && call.entries[edit.token.id];
  // A player's own submission may arrive while the GM is entering a physical score.
  const conflict = edit && (current?.id !== edit.result?.id || call.bonuses[edit.token.id] !== edit.bonus
    || !members.has(edit.token.id) || members.get(edit.token.id)?.defeated);
  return <>
    <Modal title={msg("Сбор инициативы")} close={close}>
      <div className="collect">
        <strong role="status">{msg('Готово ')}{available.length - waiting.length}{msg(' из ')}{available.length}</strong>
        <p>{readOnly || msg('Игроки могут бросить сами. Если закрыть окно, сбор продолжится.')}</p>
        <ol className="collect-list">
          {order.map((id, index) => {
            const token = members.get(id)!;
            const result = call.entries[id];
            const fogged = !fullyVisible(token, grid, cells);
            const seat = token.kind === 'mob' ? '' : view.gmHeroes?.includes(id) ? ru.atPC
              : view.online?.includes(id) ? ru.online : ru.offlineHero;
            return <li key={id} data-testid="collect-row" data-token-id={id}>
              <span className="initiative-position">{index + 1}</span>
              <Avatar token={token} images={images} />
              <div className="collect-token">
                <strong>{token.name}</strong>
                <small>{[coord(token), seat, fogged && msg('В тумане')].filter(Boolean).join(' · ')}</small>
              </div>
              {token.defeated ? <small>{msg('Повержен')}</small> : <>
                {result ? <div className="collect-score">
                  <strong data-testid="collect-result">{result.total}</strong>
                  <small>{scoreDetail(result)}</small>
                </div> : <small>{msg('Ждём')}</small>}
                <button type="button" className="icon" aria-label={(result ? msg('Исправить') : msg('Бросить или ввести')) + ' · ' + token.name}
                  title={result ? msg('Исправить результат') : msg('Бросить или ввести итог')}
                  data-testid="collect-edit" disabled={blocked} onClick={event => {
                    trigger.current = event.currentTarget;
                    setEdit({ token, result, bonus: call.bonuses[id] });
                  }}>{result ? <Pencil /> : <Dices />}</button>
              </>}
            </li>;
          })}
        </ol>
        {!available.length && <p>{msg('Для начала боя нужен хотя бы один участник, способный ходить.')}</p>}
        {error && <small role="alert">{error}</small>}
        <div className="actions">
          <button type="button" className="plain danger" data-testid="collect-cancel" disabled={blocked}
            onClick={() => finish(false)}>{msg('Отменить сбор')}</button>
          <button type="button" className="primary" data-testid="collect-start" disabled={blocked || !available.length}
            onClick={event => {
              if (!waiting.length) return finish(true);
              trigger.current = event.currentTarget;
              setConfirm(call.revision);
            }}><Swords />{msg('Начать по инициативе')}</button>
        </div>
      </div>
    </Modal>
    {edit && <Modal title={edit.token.name + ' · ' + coord(edit.token)} close={() => setEdit(undefined)}>
      {readOnly ? <p>{readOnly}</p> : conflict
        ? <p role="alert">{current ? msg('Уже записан итог ') + current.total + '.' : msg('Данные участника изменились.')}{msg(' Вернитесь к списку для правки.')}</p>
        : <InitiativeInput prefix="collect" initial={edit.result} bonus={edit.bonus} disabled={blocked} submit={roll => {
          send({ type: 'initiativeRoll', call: call.id, id: edit.token.id, previous: edit.result?.id ?? null, roll },
            () => setEdit(undefined));
        }} />}
      {error && <small role="alert">{error}</small>}
    </Modal>}
    {confirm !== undefined && <Modal title={msg("Начать бой сейчас?")} close={() => setConfirm(undefined)}>
      {readOnly ? <p>{readOnly}</p> : confirm !== call.revision
        ? <p role="alert">{msg('Список обновился. Проверьте результаты перед началом боя.')}</p>
        : <>
          <p>{msg('Участники без результата встанут в конец очереди. Порядок можно изменить во время боя.')}</p>
          <ul className="collect-missing">{waiting.map(t => <li key={t.id}>{t.name} · {coord(t)}</li>)}</ul>
          <button type="button" className="primary wide" data-testid="collect-confirm" disabled={blocked}
            onClick={() => finish(true)}>{msg('Начать бой')}</button>
        </>}
      <button type="button" className="plain wide" onClick={() => setConfirm(undefined)}>{msg('К списку')}</button>
      {error && <small role="alert">{error}</small>}
    </Modal>}
  </>;
}
