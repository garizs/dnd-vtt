import { Button } from '@garizs/dnd-ui/Button';
import { Popover, Switch, TableWindow, ToolButton } from '@garizs/dnd-ui/table/controls';
import { useState, type ReactNode, type RefObject } from 'react';
import type { Token } from '@vtt/shared/table/protocol.ts';
import type { StageHandle } from '../table/BattleField.tsx';
import { cellSize } from '../table/battle-camera.ts';
import { useDisplayWindow } from '../table/display-window.ts';
import { msg } from '../table/i18n.ts';
import { backWord, mapBack, ShowWindow, showWord } from '../table/Presentation.tsx';
import type { Part } from './GmTurn.tsx';
import { cameraCommand, cameraWhy, followCommand, myLook, onTv, wholeMap } from './show.ts';
import { offStage } from './tool.ts';

/** disabled: the table does not answer now. What a picture on the television closes, this menu says by itself. */
export type ShowProps = Part & { error: string; stage: RefObject<StageHandle | null>; /** Whose portrait the window of a picture begins with. */ selected?: Token };

/** «Показ»: the television from one place, in a fight too. */
export function ShowMenu({ view, images, send, disabled, error, stage, selected, onLarge }: ShowProps & { onLarge(): void }): ReactNode {
  const [open, setOpen] = useState(false), [picture, choosePicture] = useState(false), display = useDisplayWindow(view), screens = view.displays ?? 0;
  const look = cameraWhy(view), whole = wholeMap(view), foreign = view.activeId !== undefined && view.activeId !== view.locationId;
  const shown = !!view.presentation;
  function mine() {
    const { current } = stage;
    if (!current) return;
    const { x: left, y: top } = current.place({ x: 0, y: 0 });
    send(cameraCommand(view, myLook(view, { left, top, cell: cellSize * current.scale }, { width: innerWidth, height: innerHeight })));
  }
  return <div className="gm-show">
    <ToolButton className="gm-show-open" data-part="show-menu" sign={screens ? 'eye' : 'alert'} signSize={17} expanded={open} hint={screens ? msg('Что показать игрокам на ТВ') : msg('Ни один ТВ не подключён')}
      onClick={() => setOpen(!open)}>{msg('Показ')}<b>{screens}</b></ToolButton>
    <Popover open={open} className="gm-menu-list" data-part="show-list" label={msg('Показ')} onClose={() => setOpen(false)}>
      <p className="gm-menu-now" role="status"><b>{onTv(view)}</b><small>{screens ? msg`ТВ: ${screens}` : msg('ТВ ещё не открыт')}</small></p>
      <div>
        <ToolButton data-part="tv-open" sign="tv" hint={msg('Новое окно для ТВ. Перенесите его на телевизор и раскройте на весь экран')} onClick={display.open}>
          {screens ? msg('Открыть ещё один ТВ') : msg('Открыть ТВ')}</ToolButton>
        <ToolButton data-part="tv-large" sign="fit" hint={msg('Настоящий кадр ТВ крупно')} hotkey="V" onClick={() => { setOpen(false); onLarge(); }}>{msg('Кадр крупно')}</ToolButton>
      </div>
      {display.blocked && <p className="gm-menu-warn" role="alert">{msg('Экран не подключился. Возможно, браузер не дал открыть окно.')}{' '}
        <a href={display.link} target="_blank" rel="noopener noreferrer" onClick={display.tab}>{msg('Открыть ТВ во вкладке')}</a></p>}
      <Switch data-part="curtain" on={!!view.curtain} disabled={disabled} onChange={closed => send({ type: 'curtain', closed })}>
        {msg('Заставка')}</Switch>
      <div>
        <ToolButton data-part="picture" sign="photo" hint={msg('Портрет, письмо, улика, рисунок. Сначала увидите сами')} disabled={disabled}
          blocked={foreign ? offStage(view) : undefined} onClick={() => { setOpen(false); choosePicture(true); }}>{showWord(view)}…</ToolButton>
        {shown && <ToolButton data-part="map-back" sign="map" disabled={disabled}
          hint={view.curtain ? msg('Убрать изображение за заставкой. Пауза сохранится.') : msg('Вернуть на ТВ карту и возобновить ход.')} onClick={() => send(mapBack)}>{backWord}</ToolButton>}
      </div>
      <section aria-label={msg('Карта на ТВ')}>
        <small>{msg('Карта на ТВ')}</small>
        <div>
          <ToolButton data-part="my-look" hint={msg('Показать на ТВ то же, что сейчас у вас')} disabled={disabled} blocked={look} onClick={mine}>{msg('Мой вид')}</ToolButton>
          <ToolButton data-part="follow" pressed={!!view.camera?.follow} disabled={disabled} blocked={look}
            hint={msg('На ТВ следить за фигурой, чей сейчас ход. Если она скрыта, показать всю карту')} onClick={() => send(followCommand(view))}>{msg('Следить')}</ToolButton>
          <ToolButton data-part="whole-map" pressed={whole} disabled={disabled} blocked={look} hint={msg('Показать на ТВ всю карту')}
            onClick={() => { if (!whole) send(cameraCommand(view, null)); }}>{msg('Вся карта')}</ToolButton>
        </div>
        {look && <small data-tone="wait">{look}</small>}
      </section>
      {error && <p className="gm-menu-warn" role="alert">{error}</p>}
    </Popover>
    {picture && <ShowWindow {...{ view, images, send, error, selected }} disabled={disabled || foreign} onClose={() => choosePicture(false)} />}
  </div>;
}

/** The frame of the television over the whole screen of the GM. While another scene is being prepared, both of them. */
export function LargeTv({ now, draft, title, onClose }: { now: ReactNode; draft?: ReactNode; title: string; onClose(): void }): ReactNode {
  const [prep, setPrep] = useState(false), mine = prep && !!draft;
  return <TableWindow open wide className="gm-tv-window" title={mine ? msg('Подготовка: игроки этого не видят') : msg`Сейчас на ТВ: ${title}`} onClose={onClose}>
    {!!draft && <div className="gm-tv-tabs" role="group" aria-label={msg('Какой кадр')}>
      <Button data-id="now" pressed={!mine} onClick={() => setPrep(false)}>{msg('Сейчас на ТВ')}</Button>
      <Button data-id="draft" pressed={mine} onClick={() => setPrep(true)}>{msg('Подготовка')}</Button>
    </div>}
    <div data-part="large">{mine ? draft : now}</div>
  </TableWindow>;
}
