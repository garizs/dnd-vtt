import { Button } from '@garizs/dnd-ui/Button';
import { SystemSymbol, type SystemSymbolId } from '@garizs/dnd-ui/SystemSymbol';
import { Popover, ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { ChevronsUp } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { RestKind } from '@vtt/shared/table/rest.ts';
import { msg } from '../table/i18n.ts';
import { restOpen } from '../table/rest-show.ts';
import { LevelMark, LevelPanel } from './GmLevel.tsx';
import type { Part } from './GmTurn.tsx';
import { afterFight, inFight, levelRows } from './level.ts';
import { startOf } from './muster.ts';
import { callCommand, restAside } from './rest.ts';
import { offStage } from './tool.ts';
import './gm-table.css';

const rests: { kind: RestKind; symbol: SystemSymbolId; word: string }[] = [
  { kind: 'short', symbol: 'system:coffee', word: msg('Короткий, 1 час') }, { kind: 'long', symbol: 'system:moon', word: msg('Долгий, 8 часов') },
];

const times = [{ minutes: 1, word: msg('1 минута') }, { minutes: 10, word: msg('10 минут') }, { minutes: 60, word: msg('1 час') }];

/** Between the fights, where the panel of a turn stands in a fight: what the whole group does next. disabled: the table does not answer now. */
export function GmParty({ view, images, send, disabled }: Part): ReactNode {
  const [open, setOpen] = useState<'rest' | 'level' | 'time'>(), close = () => setOpen(undefined);
  if (view.initiative || view.muster || view.initiativeCall) return null;
  const start = startOf(view), rows = levelRows(view, images), fight = inFight(view), aside = restAside(view);
  const paused = view.paused ? offStage(view) : undefined, path = view.pendingMove && msg('Сначала перемещение');
  const noRest = paused ?? (fight ? afterFight : undefined), stop = start && (start.blocked ?? paused ?? path);
  const heroes = view.tokens.filter(t => t.kind === 'hero');
  return <div className="gm-bench" data-part="bench">
    <div className="gm-party-news" role="status">{heroes.map(({ id, name }) => <span key={id} data-id={id}><b>{name}</b><LevelMark view={view} id={id} /></span>)}</div>
    <section className="gm-party" data-part="party" aria-label={msg('Между боями')}>
      {start && <span data-part="start-scene"><ToolButton variant="primary" data-part="start" sign="swords" hint={start.then} disabled={disabled} blocked={stop}
        onClick={() => send({ type: 'startScene', id: start.id })}>{msg('Начать бой')}</ToolButton></span>}
      {heroes.length > 0 && !restOpen(view.rest) && <div data-part="rest-call">
        <ToolButton data-part="rest-open" sign="moon" hint={msg('Предложить отдых группе')} expanded={open === 'rest'} disabled={disabled} blocked={noRest} onClick={() => setOpen(open === 'rest' ? undefined : 'rest')}>{msg('Отдых')}</ToolButton>
        <Popover open={open === 'rest' && !noRest} side="above" className="gm-party-list" label={msg('Предложить отдых группе')} onClose={close}>
          {rests.map(({ kind, symbol, word }) => <Button key={kind} data-part="rest-offer" data-id={kind} disabled={disabled} onClick={() => send(callCommand(kind), close)}><SystemSymbol id={symbol} size={20} />{word}</Button>)}
          {aside && <small>{aside}</small>}
        </Popover>
      </div>}
      {/* A level is given while the handout is on the TV too. */}
      {rows.length > 0 && <div data-part="level-call">
        <ToolButton data-part="level-open" hint={msg('Повысить одного героя или всех сразу')} expanded={open === 'level'} disabled={disabled} blocked={fight ? afterFight : undefined}
          onClick={() => setOpen(open === 'level' ? undefined : 'level')}><ChevronsUp size={20} />{msg('Новый уровень')}</ToolButton>
        <Popover open={open === 'level' && !fight} side="above" className="gm-party-levels" label={msg('Новый уровень')} onClose={close}>
          <LevelPanel rows={rows} send={send} disabled={disabled} />
        </Popover>
      </div>}
      {heroes.length > 0 && !restOpen(view.rest) && <div data-part="time-call">
        <ToolButton data-part="time-open" sign="hourglass" hint={msg('Время идёт для всех: наложения, чей срок вышел, закончатся')} expanded={open === 'time'} disabled={disabled} blocked={noRest}
          onClick={() => setOpen(open === 'time' ? undefined : 'time')}>{msg('Прошло время')}</ToolButton>
        <Popover open={open === 'time' && !noRest} side="above" className="gm-party-list" label={msg('Сколько прошло')} onClose={close}>
          {times.map(({ minutes, word }) => <Button key={minutes} data-part="time-pass" data-id={String(minutes)} disabled={disabled} onClick={() => send({ type: 'time', minutes }, close)}><Sign id="clock" size={20} />{word}</Button>)}
        </Popover>
      </div>}
      {stop && <small data-part="why">{stop}</small>}
    </section>
  </div>;
}
