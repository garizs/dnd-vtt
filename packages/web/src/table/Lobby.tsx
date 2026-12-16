import { useEffect, useState, type ReactNode } from 'react';
import { Check, LogOut, Monitor, UserRoundCheck, Wifi, WifiOff, X } from 'lucide-react';
import { coord, type Applicant, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import './lobby.css';

type Props = { view: View; send: Send; images: Map<string, string>; disabled: boolean };
type Action =
  | { kind: 'restart' }
  | { kind: 'recover'; request: string; hero?: string }
  | { kind: 'revoke'; id: string }
  | { kind: 'reseat'; id: string; hero: string };

function Identity({ person, src, children }: {
  person: Pick<Applicant, 'name' | 'color'>; src?: string; children: ReactNode;
}) {
  return <div className="lobby-identity">
    <span style={{ color: person.color }} aria-hidden>
      {src ? <img alt="" src={src} /> : person.name[0]?.toUpperCase()}
    </span>
    <div><strong>{person.name}</strong><small>{children}</small></div>
  </div>;
}

const label = (hero: Token) => hero.name + ' · ' + coord(hero);

export function Lobby({ view, send, images, disabled }: Props) {
  const [action, setAction] = useState<Action>();
  const { lobby } = view;
  // A confirmation belongs to the current assignment. Never bring it back
  // when an unassigned hero later receives a different phone.
  useEffect(() => {
    if (!action) return;
    if (action.kind === 'restart') {
      if (!lobby?.requests.length) setAction(undefined);
    } else if (action.kind === 'recover') {
      if (!lobby?.requests.some(r => r.request === action.request && r.hero === action.hero)) setAction(undefined);
    } else if (view.gmHeroes?.includes(action.id) || !view.tokens.some(t => t.id === action.id)) {
      setAction(undefined);
    } else if (action.kind === 'reseat' && action.hero &&
        (!view.gmHeroes?.includes(action.hero) || lobby?.sheetHeroes.includes(action.hero))) {
      setAction({ ...action, hero: '' });
    }
  }, [action, lobby, view.gmHeroes, view.tokens]);
  if (!lobby) return null;
  const { moderated, requests, sheetHeroes } = lobby;
  const heroes = view.tokens.filter(t => t.kind === 'hero');
  const free = (t: Token) => view.gmHeroes?.includes(t.id);
  const hasSheet = (t: Token) => sheetHeroes.includes(t.id);
  const choices = heroes.filter(t => free(t) && !hasSheet(t));
  const preparing = view.locationId !== view.activeId;
  const linked = heroes.filter(t => view.online?.includes(t.id)).length;
  const cancel = () => setAction(undefined);

  function confirm(text: string, button: string, apply: () => void, blocked = disabled) {
    return <div className="lobby-confirm">
      <small>{text}</small>
      <button type="button" onClick={cancel}>Отмена</button>
      <button type="button" className="danger" data-testid="lobby-confirm" disabled={blocked}
        onClick={apply}>{button}</button>
    </div>;
  }

  const start = () => send({ type: 'startSession' }, cancel);
  return <section className="lobby" data-testid="lobby" aria-label="Зал ожидания">
    <div className="lobby-mode">
      <strong>{!view.invite ? 'Вход закрыт' : moderated ? 'Вход с одобрением' : 'Вход по коду'}</strong>
      <button type="button" data-testid="lobby-start" disabled={disabled}
        onClick={() => requests.length ? setAction({ kind: 'restart' }) : start()}>
        <UserRoundCheck />Начать сессию
      </button>
    </div>
    <small>{moderated
      ? 'Новая сессия откроет вход с новым кодом и очистит очередь. Подключённые игроки останутся за столом.'
      : 'По коду игроки входят сразу. Начните сессию, чтобы сменить код и подтверждать вход до конца кампании.'}</small>
    {action?.kind === 'restart' && requests.length > 0 &&
      confirm('Сменить код и отменить все ожидающие заявки?', 'Сменить код', start)}
    {preparing && <small className="lobby-notice">Для допуска и пересадки вернитесь в активную локацию.</small>}

    {moderated && <h3 aria-live="polite">Заявки · {requests.length}</h3>}
    {requests.map(entry => {
      const target = heroes.find(t => t.id === entry.hero);
      const recovering = entry.recovery && action?.kind === 'recover'
        && action.request === entry.request && action.hero === entry.hero;
      const decide = (accept: boolean) => send({ type: 'decide', request: entry.request, accept }, cancel);
      return <div key={entry.request} className="lobby-row applicant" data-testid="lobby-request" data-request={entry.request}>
        <Identity person={entry} src={entry.portrait || images.get(target?.portrait ?? '')}>
          {entry.sheet ? 'Из листа' : 'Быстрый вход'}
          {' · '}{entry.recovery ? 'Восстановление' : entry.hero ? 'Выбран герой' : 'Новый герой'}
        </Identity>
        {target && <span className="lobby-destination">Герой на карте · {label(target)}</span>}
        {recovering ? confirm('Подтвердите смену владельца. Прежний телефон потеряет доступ к герою.',
          'Передать героя', () => decide(true), disabled || preparing)
          : <div className="lobby-actions">
            <button type="button" data-testid="lobby-accept" disabled={disabled || preparing}
              onClick={() => entry.recovery
                ? setAction({ kind: 'recover', request: entry.request, hero: entry.hero })
                : decide(true)}><Check />Принять</button>
            <button type="button" data-testid="lobby-reject" disabled={disabled}
              onClick={() => decide(false)}><X />Отклонить</button>
          </div>}
      </div>;
    })}

    {heroes.length > 0 && <h3>Герои · {heroes.length}<small>В сети · {linked}</small></h3>}
    {heroes.map(hero => {
      const { id } = hero;
      const online = view.online?.includes(id);
      const idle = free(hero);
      const sheet = hasSheet(hero);
      const Status = idle ? Monitor : online ? Wifi : WifiOff;
      const reseat = action?.kind === 'reseat' && action.id === id ? action : undefined;
      const destination = choices.find(t => t.id === reseat?.hero);
      const blocked = disabled || preparing || !online;
      return <div key={id} className="lobby-row" data-testid="lobby-player" data-id={id}>
        <Identity person={hero} src={images.get(hero.portrait ?? '')}>
          <Status />{idle ? 'У мастера' : online ? 'В сети' : 'Вне сети'} · {sheet ? 'Лист' : 'Быстрый герой'} · {coord(hero)}
        </Identity>
        {!idle && <div className="lobby-actions">
          {!sheet && <button type="button" data-testid="lobby-reseat" disabled={blocked || !choices.length}
            onClick={() => setAction({ kind: 'reseat', id, hero: '' })}>Пересадить</button>}
          <button type="button" className="plain" data-testid="lobby-revoke" disabled={disabled}
            onClick={() => setAction({ kind: 'revoke', id })}><LogOut />Отозвать доступ</button>
        </div>}
        {!idle && action?.kind === 'revoke' && action.id === id &&
          confirm('Телефон потеряет доступ. Герой останется на карте под управлением мастера.',
            'Отозвать', () => send({ type: 'revoke', id }, cancel))}
        {!idle && !sheet && reseat && <div className="lobby-confirm">
          <label>Передать телефону другого героя
            <select data-testid="lobby-target" value={destination?.id ?? ''} disabled={blocked}
              onChange={e => setAction({ kind: 'reseat', id, hero: e.target.value })}>
              <option value="">Выберите свободного героя</option>
              {choices.map(t => <option key={t.id} value={t.id}>{label(t)}</option>)}
            </select>
          </label>
          <small>{hero.name} останется под управлением мастера.</small>
          <button type="button" onClick={cancel}>Отмена</button>
          <button type="button" data-testid="lobby-assign" disabled={blocked || !destination}
            onClick={() => destination && send({ type: 'reseat', id, hero: destination.id }, cancel)}>Передать</button>
        </div>}
      </div>;
    })}
    {heroes.length > 0 && <small>Пересадка доступна для телефонов в сети. Можно выбрать свободного героя у мастера. Оба героя должны быть без листа.</small>}
  </section>;
}
