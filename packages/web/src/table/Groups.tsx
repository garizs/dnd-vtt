import { msg } from './i18n.ts';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Eye, EyeOff, Pencil, Plus, Users } from 'lucide-react';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { fullyVisible } from '@vtt/shared/table/footprint.ts';
import { applyGroup, groupCollision, groupCommand, mobGroups, type GroupCommand } from '@vtt/shared/table/groups.ts';
import { coord, defaultGrid, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { Avatar } from './Board.tsx';
import { Modal } from './Editor.tsx';
import type { Send } from './connection.ts';
import './groups.css';

type Props = {
  view: View; images: Map<string, string>; send: Send; disabled: boolean; error?: string; selected?: string;
};
const ids = (tokens: Token[]) => tokens.map(t => t.id);
function draft(name: string | null, tokens: Token[]): GroupCommand {
  const members = ids(tokens);
  return { type: 'group', previous: name, expected: name ? members : [], name, members };
}

export function Groups({ view, images, send, disabled, error, selected }: Props) {
  const [panel, setPanel] = useState<'list' | GroupCommand>();
  const [warning, setWarning] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    if (panel === undefined) {
      if (opened.current) trigger.current?.focus();
      opened.current = false;
    } else {
      opened.current = true;
      (nameField.current ?? list.current)?.focus();
    }
    setWarning('');
  }, [panel]);
  const blocked = disabled || !view.locationId || !!view.pendingMove;
  const groups = mobGroups(view.tokens);
  const free = view.tokens.filter(t => t.kind === 'mob' && !t.group);
  const create = () => setPanel(draft(null, free.filter(t => t.id === selected)));
  const close = () => setPanel(undefined);
  const showList = () => setPanel('list');
  const grid = view.grid ?? defaultGrid;
  const open = panel && revealedCells(view.fog, grid);
  const fogged = (t: Token) => !fullyVisible(t, grid, open);
  function save(cmd: GroupCommand) {
    if (blocked) return;
    if (cmd.hidden !== undefined) {
      const cell = groupCollision(view.tokens, new Set(cmd.members), cmd.hidden);
      if (cell) {
        setWarning(msg('Клетка ') + coord(cell) + msg(' занята. Сначала переместите одну из фигур.'));
        return;
      }
    }
    setWarning('');
    send(cmd, close);
  }
  return <>
    <button type="button" className="groups-open" ref={trigger} disabled={blocked}
      onClick={() => groups.size || !free.length ? showList() : create()}>
      <Users />{msg('Группы')}
    </button>
    {panel && <Modal title={panel === 'list' ? msg('Группы') : panel.previous ? msg('Изменить группу') : msg('Новая группа')} close={close}>
      <div className="mob-groups">
        {panel === 'list' ? <>
          <div className="groups-list" tabIndex={-1} ref={list}>
            {Array.from(groups, ([name, tokens]) => {
              const hidden = tokens.filter(t => t.hidden).length;
              const mist = tokens.filter(fogged).length;
              const change = draft(name, tokens);
              return <section key={name} aria-label={name}>
                <div>
                  <strong>{name}</strong>
                  <small>{msg('Скрыто ')}{hidden}{msg(' из ')}{tokens.length}{mist > 0 && msg(' · В тумане ') + mist}</small>
                </div>
                {hidden > 0 && <button className="primary" aria-disabled={blocked}
                  onClick={() => save({ ...change, hidden: false })}><Eye />{msg('Показать')}</button>}
                {hidden < tokens.length && <button aria-disabled={blocked}
                  onClick={() => save({ ...change, hidden: true })}><EyeOff />{msg('Скрыть')}</button>}
                <button className="icon" aria-label={msg('Изменить группу · ') + name}
                  title={msg("Изменить группу")} onClick={() => setPanel(change)}><Pencil /></button>
              </section>;
            })}
          </div>
          {free.length
            ? <button onClick={create}><Plus />{msg('Новая группа')}</button>
            : <small>{groups.size ? msg('Все мобы распределены. Чтобы сменить группу, сначала исключите моба из прежней.')
              : msg('Сначала добавьте на карту хотя бы одного моба.')}</small>}
        </> : <GroupEditor {...{ view, images, blocked, save, fogged }} initial={panel}
          nameField={nameField} back={groups.size ? showList : close} />}
        {open && <small>{msg('Туман не снимается. Фигуры под ним останутся видны только мастеру.')}</small>}
        {(warning || error) && <small role="alert">{warning || error}</small>}
      </div>
    </Modal>}
  </>;
}

function GroupEditor({ view, images, initial, blocked, nameField, fogged, save, back }: Pick<Props, 'view' | 'images'> & {
  initial: GroupCommand; blocked: boolean; nameField: React.RefObject<HTMLInputElement | null>;
  fogged: (t: Token) => boolean; save: (cmd: GroupCommand) => void; back: () => void;
}) {
  const [name, setName] = useState(initial.name ?? '');
  const [members, setMembers] = useState(new Set(initial.members));
  const [hidden, setHidden] = useState<boolean>();
  const available = view.tokens.filter(t => t.kind === 'mob' && (!t.group || t.group === initial.previous));
  const all = members.size === available.length;
  const request = groupCommand.safeParse({ ...initial, name, members: [...members], hidden });
  const result = request.success && applyGroup(view.tokens, request.data);
  const problem = result === 'invalid' ? msg('На карте уже есть группа с таким названием.')
    : result === 'stale' || result === 'access' ? msg('Состав изменился. Откройте группу заново.')
    : name.trim() && members.size && !request.success ? msg('Проверьте название группы.') : '';
  function submit(event: FormEvent) {
    event.preventDefault();
    if (request.success && !problem) save(request.data);
  }
  return <form className="group-editor" onSubmit={submit}>
    <label>{msg('Название группы')}
      <input ref={nameField} required maxLength={48} value={name} placeholder={msg("Засада у моста")}
        onChange={event => setName(event.target.value)} />
    </label>
    <div className="actions">
      <strong>{msg('Выбрано ')}{members.size}{msg(' из ')}{available.length}</strong>
      <button type="button" className="plain" onClick={() => setMembers(new Set(all ? [] : ids(available)))}>
        {all ? msg('Снять выбор') : msg('Выбрать всех')}
      </button>
    </div>
    <div className="group-members" role="group" aria-label={msg("Состав группы")}>
      {available.map(token => <label key={token.id} className="check">
        <input type="checkbox" checked={members.has(token.id)} onChange={event => {
          const copy = new Set(members);
          if (event.target.checked) copy.add(token.id);
          else copy.delete(token.id);
          setMembers(copy);
        }} />
        <span aria-hidden="true"><Avatar token={token} images={images} /></span>
        <span>{token.name}<small>{coord(token)}{token.hidden && msg(' · Скрыт')}{fogged(token) && msg(' · В тумане')}</small></span>
      </label>)}
    </div>
    <div className="group-visibility" role="group" aria-label={msg("Видимость выбранных мобов")}>
      <button type="button" aria-pressed={hidden === undefined} onClick={() => setHidden(undefined)}>{msg('Не менять видимость')}</button>
      <button type="button" aria-pressed={hidden === true} onClick={() => setHidden(true)}><EyeOff />{msg('Скрыть')}</button>
      <button type="button" aria-pressed={hidden === false} onClick={() => setHidden(false)}><Eye />{msg('Показать')}</button>
    </div>
    {problem && <small role="alert">{problem}</small>}
    <div className="actions">
      <button type="button" onClick={back}>{msg('Назад')}</button>
      {initial.previous && <button type="button" className="plain danger" title={msg("Фигуры и их видимость сохранятся")}
        aria-disabled={blocked} onClick={() => save({ ...initial, name: null, members: [] })}>{msg('Распустить')}</button>}
      <button className="primary" type="submit" disabled={!request.success || !!problem} aria-disabled={blocked}>
        <Check />{msg('Сохранить')}
      </button>
    </div>
  </form>;
}
