import { Face } from '@garizs/dnd-ui/table/base';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { Send } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';
import { afterFight, inFight, levelCommand, noBooks, reached, type LevelRow } from './level.ts';
import './gm-level.css';

const words = { can: '', given: msg('уровень дан'), choosing: msg('выбирает'), top: '' } as const satisfies Record<LevelRow['state'], string>;
const steps = ({ level, to, state }: LevelRow) => state === 'top' ? msg('20 уровень, выше не бывает') : level + ' → ' + to;

export function LevelPanel({ rows, send, disabled }: { rows: LevelRow[]; send: Send; disabled: boolean }) {
  const able = rows.filter(row => row.state === 'can').map(row => row.face.id);
  return <div className="gm-level-panel" data-part="level-panel">
    <ul role="list">{rows.map(row => {
      const { face, state, short, aside } = row, given = state === 'given' || state === 'choosing', act = given ? msg('Отозвать') : msg('Повысить');
      const note = [words[state], aside && msg('не с нами')].filter(Boolean).join(', ');
      return <li key={face.id} data-id={face.id} data-state={state}>
        <Face unit={face} size={30} />
        <span className="gm-level-who"><b data-hint={face.name}>{face.name}</b><small>{steps(row)}{note && <em>{' · ' + note}</em>}</small>
          {short && state !== 'top' && <small data-part="short">{noBooks}</small>}</span>
        {state !== 'top' && <ToolButton data-part={given ? 'level-revoke' : 'level-grant'} label={act + ': ' + face.name} disabled={disabled}
          hint={given ? msg('Игрок не успел повысить уровень: разрешение можно забрать') : msg('Игрок увидит «Уровень повышен!» и выберет всё сам')}
          onClick={() => send(levelCommand(given ? 'revoke' : 'grant', face.id))}>{act}</ToolButton>}
      </li>;
    })}</ul>
    {able.length > 1 && <ToolButton variant="primary" data-part="level-all" disabled={disabled} hint={msg('Все герои, у которых уровень ещё не дан')}
      onClick={() => send(levelCommand('grant', ...able))}>{msg('Повысить всех')}</ToolButton>}
  </div>;
}

const lasts = 8000;
/** «готово» for a while after the hero has grown. A page opened later has nothing to tell. */
function useReached(desk: Parameters<typeof reached>[1]): boolean {
  const last = useRef(desk), [fresh, tell] = useState(false);
  useEffect(() => {
    const news = reached(last.current, desk);
    last.current = desk;
    tell(news);
    if (!news) return;
    const timer = window.setTimeout(() => tell(false), lasts);
    return () => window.clearTimeout(timer);
  }, [desk?.level, desk?.grow]);
  return fresh;
}

/** What a hero does with the new level, in his row of the list. */
export function LevelMark({ view, id }: { view: View; id: string }): ReactNode {
  const desk = view.heroDesk?.[id], done = useReached(desk);
  if (!desk || desk.grow === undefined && !done) return null;
  const state = desk.grow === undefined ? 'done' : desk.choosing ? 'choosing' : 'given';
  return <em className="gm-level-mark" data-part="level-mark" data-state={state}>
    {state === 'done' ? msg('готово') : state === 'choosing' ? msg('выбирает') : msg('новый уровень')}</em>;
}

/** The new level of one hero, in the window of his examination. */
export function LevelButton({ view, id, send, disabled }: { view: View; id: string; send: Send; disabled: boolean }): ReactNode {
  const desk = view.heroDesk?.[id], done = useReached(desk);
  if (!desk) return null;
  const { level, grow, choosing, short } = desk, given = grow !== undefined;
  if (!given && level >= 20) return null;
  return <div className="gm-level-one" data-part="level-one">
    <ToolButton data-part={given ? 'level-revoke' : 'level-grant'} disabled={disabled} blocked={!given && inFight(view) ? afterFight : undefined}
      hint={given ? msg('Забрать разрешение, пока игрок не закончил') : msg('Игрок увидит «Уровень повышен!» и выберет всё сам')}
      onClick={() => send(levelCommand(given ? 'revoke' : 'grant', id))}>
      {given ? msg('Отозвать новый уровень') : msg`Повысить уровень · ${level} → ${level + 1}`}</ToolButton>
    {choosing ? <small>{msg('Выбирает')}</small> : done ? <small>{msg('Готово')}</small> : !given && inFight(view) ? <small>{afterFight}</small> : null}
    {short && <small data-part="short">{noBooks}</small>}
  </div>;
}
