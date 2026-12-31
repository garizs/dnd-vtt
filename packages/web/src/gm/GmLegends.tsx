import { Button } from '@garizs/dnd-ui/Button';
import { TextField } from '@garizs/dnd-ui/Fields';
import { Face } from '@garizs/dnd-ui/table/base';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useState, type ReactNode } from 'react';
import { lairTextLimit, maxLair } from '@vtt/shared/table/legends.ts';
import type { Command, Token, View } from '@vtt/shared/table/protocol.ts';
import { faceOf } from '../table/battle-model.ts';
import { msg } from '../table/i18n.ts';
import type { Part } from './GmTurn.tsx';
import './gm-panels.css';

export const lairCall = (view: View, id: string, act: string | null): Command => ({ type: 'lairAct', id, act, revision: view.initiative!.revision });
/** Count 20: the lair acts before whoever is slower. The words are the GM's, so nobody else reads them. */
export function LairCalls({ view, images, send, disabled }: Part): ReactNode {
  return view.gap?.lairs?.filter(({ done }) => !done).map(({ id, acts, reason }) => {
    const token = view.tokens.find(t => t.id === id), title = token && msg`Логово: ${token.name}`;
    return token && <section key={id} className="gm-mood" data-part="lair-call" data-id={id} aria-label={title}>
      <header><Face unit={faceOf(token, images)} size={32} /><b>{title}</b><span className="tb-unseen" role="img" aria-label={msg('Видите только вы')} data-hint={msg('Видите только вы')}><Sign id="eye-off" size={18} /></span></header>
      {reason && <small>{reason}</small>}
      <div role="group" aria-label={msg('Действия логова')}>{acts.map(act => <Button key={act.id} data-part="lair-act" data-id={act.id} disabled={disabled || !!act.reason}
        onClick={() => send(lairCall(view, id, act.id))}>{act.text}{act.reason && !reason && <small>{act.reason}</small>}</Button>)}</div>
      <Button data-part="lair-pass" disabled={disabled} onClick={() => send(lairCall(view, id, null))}>{msg('Пропустить')}</Button>
    </section>;
  });
}

/** The lair of one figure, a line for each act. It belongs to the figure: the same dragon met on the road has none. */
export function LairForm({ token, disabled, onSave }: { token: Token; disabled: boolean; onSave(command: Command): void }): ReactNode {
  const acts = token.lair ?? [], [open, setOpen] = useState(false), [line, write] = useState('');
  const save = (list: readonly string[]) => onSave({ type: 'lair', id: token.id, acts: [...list] }), words = acts.map(({ text }) => text), text = line.trim();
  const full = acts.length >= maxLair, known = words.includes(text);
  function add() {
    if (disabled || !text || full || known) return;
    save([...words, text]);
    write('');
  }
  return <div className="gm-lair" data-part="lair">
    <ToolButton data-part="lair-open" sign="lair" hint={msg('На счёте 20 мастер выбирает одно действие логова')} expanded={open} onClick={() => setOpen(!open)}>
      {acts.length ? msg`Логово · ${acts.length}` : msg('Логово')}</ToolButton>
    {open && <form aria-label={msg('Действия логова')} onSubmit={event => { event.preventDefault(); add(); }}>
      {acts.length > 0 && <ul role="list">{acts.map(({ id, text }) => <li key={id} data-id={id}><span>{text}</span>
        <ToolButton data-part="lair-drop" sign="close" signSize={16} hint={msg('Убрать')} label={msg`Убрать: ${text}`} disabled={disabled} onClick={() => save(words.filter(one => one !== text))} /></li>)}</ul>}
      <div><TextField data-part="lair-words" aria-label={msg('Что делает логово')} placeholder={msg('Что делает логово')} maxLength={lairTextLimit} autoComplete="off" value={line} onValueChange={write} />
        <Button type="submit" variant="primary" data-part="lair-add" disabled={disabled || !text || full || known}>{msg('Добавить')}</Button></div>
      {full && <small>{msg`${maxLair} из ${maxLair}`}</small>}
    </form>}
  </div>;
}
