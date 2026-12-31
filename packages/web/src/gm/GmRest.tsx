import { Button } from '@garizs/dnd-ui/Button';
import { TextField } from '@garizs/dnd-ui/Fields';
import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import { Face } from '@garizs/dnd-ui/table/base';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { RestKind } from '@vtt/shared/table/rest.ts';
import { msg } from '../table/i18n.ts';
import { restCount, restNames, restOpen, useRestEnd } from '../table/rest-show.ts';
import { GmUi } from '../table/Ui.tsx';
import type { Part } from './GmTurn.tsx';
import { restAside, restCommand, restLate, restNote, restRows, type RestRow } from './rest.ts';
import './gm-rest.css';

type Rest = NonNullable<View['rest']>;
const lasts = 6000;
const symbols = { short: 'system:coffee', long: 'system:moon' } as const satisfies Record<RestKind, string>;
const hints: Record<RestRow['acts'][number]['key'], string> = {
  ready: msg('Отметить за игрока. Стол посчитает отдых по общим правилам, если игрок не выберет сам'),
  wait: msg('Снять отметку. Группа будет ждать ответа игрока'),
  out: msg('Отдых пройдёт без этого героя'),
  done: msg('Стол посчитает отдых этого героя по общим правилам'),
};

/** Who rests and who is still awaited, over the map. It opens by itself with every new rest. */
export function GmRest({ view, images, send, disabled }: Part): ReactNode {
  const { rest } = view, fresh = useRestEnd(rest, lasts), [folded, fold] = useState<string>();
  if (!rest) return null;
  if (restOpen(rest)) return <GmUi className="gm-rest" data-part="rest" data-phase={rest.phase}>
    {folded === rest.id
      ? <Button className="gm-rest-fold" data-part="unfold" expanded={false} onClick={() => fold(undefined)}>
        <SystemSymbol id={symbols[rest.kind]} size={20} /><span>{progress(rest)}</span><Sign id="up" size={18} /></Button>
      : <RestPanel key={rest.id} {...{ view, images, send, disabled, rest }} onFold={() => fold(rest.id)} />}
  </GmUi>;
  return fresh ? <RestWord rest={rest} /> : null;
}

/** The end of it. Why there was no rest the GM knows better than anybody, unless the players have changed their minds. */
export function RestWord({ rest: { phase, kind, stopped } }: { rest: Rest }): ReactNode {
  const word = phase === 'over' ? kind === 'long' ? msg('Отдых окончен, прошло 8 часов') : msg('Отдых окончен, прошёл 1 час')
    : stopped === 'empty' ? msg('Все передумали отдыхать') : undefined;
  return word ? <GmUi className="gm-rest" data-part="rest" data-phase={phase}>
    <p className="gm-rest-word" role="status"><SystemSymbol id={symbols[kind]} size={20} />{word}</p></GmUi> : null;
}

function progress(rest: Rest) {
  const { ready, all } = restCount(rest), name = restNames[rest.kind];
  return rest.phase === 'gather' ? msg`${name}: готовы ${ready} из ${all}` : msg`${name}: закончили ${ready} из ${all}`;
}

function RestPanel({ view, images, send, disabled, rest, onFold }: Part & { rest: Rest; onFold(): void }) {
  const [stopping, stop] = useState(false), opener = useRef<HTMLButtonElement>(null), was = useRef(false);
  // Whoever has closed the reasons goes on from the same button.
  useEffect(() => {
    if (was.current && !stopping) opener.current?.focus({ preventScroll: true });
    was.current = stopping;
  }, [stopping]);
  const gather = rest.phase === 'gather', { ready, all } = restCount(rest), aside = restAside(view), off = disabled || !!view.paused, note = restNote(view), late = restLate(view), [told, tell] = useState(false);
  function act(change: Parameters<typeof restCommand>[1]) {
    const cmd = restCommand(view, change);
    if (cmd && !off) send(cmd);
  }
  const go = gather ? 'begin' : 'finish', refuse = gather ? msg('Отклонить') : msg('Прервать');
  return <section className="gm-rest-panel" aria-label={restNames[rest.kind]}>
    <header>
      <SystemSymbol id={symbols[rest.kind]} size={24} />
      <div>
        <h3>{restNames[rest.kind]}</h3>
        <small role="status">{gather ? msg`Готовы ${ready} из ${all}` : msg`Закончили ${ready} из ${all}`}{gather && rest.by && msg`. Предлагает ${rest.by}`}</small>
      </div>
      <ToolButton data-part="fold" sign="down" hint={msg('Свернуть')} onClick={onFold} />
    </header>
    {aside && <p className="gm-rest-aside">{aside}</p>}
    <ul role="list">{restRows(view, images).map(({ face, state, note, acts }) => <li key={face.id} data-id={face.id} data-state={state}>
      <Face unit={face} size={32} />
      <span className="gm-rest-who"><b data-hint={face.name}>{face.name}</b><small>{state === 'done' && <Sign id="check" size={13} stroke={3} />}{note}</small></span>
      {acts.length > 0 && <span className="gm-rest-acts">{acts.map(({ key, label }) => <ToolButton key={key} data-part="seat" data-id={key} hint={hints[key]}
        label={label + ': ' + face.name} disabled={off} onClick={() => act({ hero: face.id, as: key })}>{label}</ToolButton>)}</span>}
    </li>)}</ul>
    {stopping ? <StopForm word={refuse} disabled={off} onStop={why => act({ stop: why })} onClose={() => stop(false)} /> : <footer>
      <ToolButton variant="primary" data-part={go} sign={gather ? 'play' : 'check'} hint={note ?? (gather ? msg('Начать с готовыми') : msg('Закончить отдых'))}
        disabled={off} blocked={restCommand(view, go) ? undefined : gather ? msg('Пока никто не готов') : msg('Отдыхать некому')}
        onClick={() => act(go)}>{gather ? msg('Начать с готовыми') : msg('Закончить отдых')}</ToolButton>
      <Button ref={opener} variant="secondary" data-part="refuse" expanded={false} disabled={off} onClick={() => stop(true)}>{refuse}</Button>
      {late && (note ? <Button className="gm-rest-late" data-part="late" expanded={told} onClick={() => tell(!told)}>{late}<Sign id={told ? 'close' : 'info'} size={15} /></Button> : <small>{late}</small>)}
      {told && note && <small>{note}</small>}
    </footer>}
  </section>;
}

const reasons = [msg('Здесь опасно'), msg('Не сейчас'), msg('Вас прервали')];

/** The words the players will read. A ready one goes at once, the first press has already asked. */
export function StopForm({ word, disabled, onStop, onClose }: { word: string; disabled: boolean; onStop(why: string): void; onClose(): void }) {
  const [why, write] = useState('');
  return <form className="gm-rest-stop" data-part="stop" aria-label={word} onSubmit={event => { event.preventDefault(); if (!disabled) onStop(why); }}
    onKeyDown={event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}>
    <small>{msg('Увидят игроки')}</small>
    <div role="group" aria-label={msg('Готовые слова')}>{reasons.map(reason => <Button key={reason} data-part="reason" disabled={disabled} onClick={() => onStop(reason)}>{reason}</Button>)}</div>
    <div>
      <TextField data-part="why" aria-label={msg('Своими словами')} placeholder={msg('Своими словами')} maxLength={200} autoComplete="off" autoFocus value={why} onValueChange={write} />
      <Button type="submit" variant="danger" data-part="send" disabled={disabled}>{word}</Button>
      <ToolButton data-part="back" sign="close" hint={msg('Назад')} hotkey="Esc" onClick={onClose} />
    </div>
  </form>;
}
