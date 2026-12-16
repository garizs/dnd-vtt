import { msg } from './i18n.ts';
import { useEffect, useState, type ReactNode } from 'react';
import { Check, Eye, LogOut, Monitor, UserRoundCheck, Wifi, WifiOff, X } from 'lucide-react';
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

// The GM may prepare a different location behind the curtain. Opening the
// curtain never publishes that draft or starts a new admission session.
function PausedLobby({ view, send, disabled }: Omit<Props, 'images'>) {
  const active = view.locations?.find(location => location.id === view.activeId)?.name
    ?? (view.activeId && view.activeId === view.locationId ? view.locationName : undefined);
  if (view.paused || view.presentation) return <div className="lobby-paused" role="status">
    <strong>{msg('Вход приостановлен')}</strong>
    <small>{msg('Завершите показ изображения и верните карту, чтобы пригласить игроков.')}</small>
  </div>;
  return <div className="lobby-paused" data-testid="lobby-paused">
    <strong role="status">{msg('Приватная пауза · вход приостановлен')}</strong>
    <small>{!view.invite ? msg('Откройте локацию на ТВ и телефонах, затем нажмите «Начать сессию», чтобы принимать заявки.')
      : view.lobby?.moderated ? msg('После паузы на ТВ появится QR-код. Вы сможете одобрять заявки.')
      : msg('После паузы на ТВ появится QR-код. Игроки смогут войти без одобрения.')}</small>
    {active ? <button className="primary" type="button" data-testid="lobby-resume"
      disabled={disabled} onClick={() => send({ type: 'curtain', closed: false })}>
      <Eye />{msg`Открыть игрокам «${active}»`}
    </button> : <small>{msg('Сначала проверьте активную локацию в разделе «Локации».')}</small>}
    {view.invite && <button type="button" disabled={disabled} data-testid="lobby-stop"
      onClick={() => send({ type: 'invite', open: false })}>{msg('Оставить вход закрытым после паузы')}</button>}
  </div>;
}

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
      <button type="button" onClick={cancel}>{msg('Отмена')}</button>
      <button type="button" className="danger" data-testid="lobby-confirm" disabled={blocked}
        onClick={apply}>{button}</button>
    </div>;
  }

  const start = () => send({ type: 'startSession' }, cancel);
  return <section className="lobby" data-testid="lobby" aria-label={msg("Зал ожидания")}>
    {view.curtain || view.paused || view.presentation ? <PausedLobby {...{ view, send, disabled }} /> : <>
      <div className="lobby-mode">
        <strong>{!view.invite ? msg('Вход закрыт') : moderated ? msg('Вход с одобрением') : msg('Вход по коду')}</strong>
        <button type="button" data-testid="lobby-start" disabled={disabled}
          onClick={() => requests.length ? setAction({ kind: 'restart' }) : start()}>
          <UserRoundCheck />{msg('Начать сессию')}
        </button>
      </div>
      <small>{moderated
        ? msg('Новая сессия откроет вход с новым кодом и очистит очередь. Подключённые игроки останутся за столом.')
        : view.invite ? msg('По коду игроки входят сразу. Начните сессию, чтобы сменить код и подтверждать вход до конца кампании.')
        : msg('Чтобы одобрять заявки, нажмите «Начать сессию». Кнопка «Открыть вход» пустит игроков по коду без одобрения.')}</small>
      {action?.kind === 'restart' && requests.length > 0 &&
        confirm(msg('Сменить код и отменить все ожидающие заявки?'), msg('Сменить код'), start)}
    </>}
    {preparing && <small className="lobby-notice">{msg('Для допуска и пересадки вернитесь в активную локацию.')}</small>}

    {moderated && <h3 aria-live="polite">{msg('Заявки · ')}{requests.length}</h3>}
    {requests.map(entry => {
      const target = heroes.find(t => t.id === entry.hero);
      const recovering = entry.recovery && action?.kind === 'recover'
        && action.request === entry.request && action.hero === entry.hero;
      const decide = (accept: boolean) => send({ type: 'decide', request: entry.request, accept }, cancel);
      return <div key={entry.request} className="lobby-row applicant" data-testid="lobby-request" data-request={entry.request}>
        <Identity person={entry} src={entry.portrait || images.get(target?.portrait ?? '')}>
          {entry.sheet ? msg('Из листа') : msg('Быстрый вход')}
          {' · '}{entry.recovery ? msg('Восстановление') : entry.hero ? msg('Выбран герой') : msg('Новый герой')}
        </Identity>
        {target && <span className="lobby-destination">{msg('Герой на карте · ')}{label(target)}</span>}
        {recovering ? confirm(msg('Подтвердите смену владельца. Прежний телефон потеряет доступ к герою.'),
          msg('Передать героя'), () => decide(true), disabled || preparing)
          : <div className="lobby-actions">
            <button type="button" data-testid="lobby-accept" disabled={disabled || preparing}
              onClick={() => entry.recovery
                ? setAction({ kind: 'recover', request: entry.request, hero: entry.hero })
                : decide(true)}><Check />{msg('Принять')}</button>
            <button type="button" data-testid="lobby-reject" disabled={disabled}
              onClick={() => decide(false)}><X />{msg('Отклонить')}</button>
          </div>}
      </div>;
    })}

    {heroes.length > 0 && <h3>{msg('Герои · ')}{heroes.length}<small>{msg('В сети · ')}{linked}</small></h3>}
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
          <Status />{idle ? msg('У мастера') : online ? msg('В сети') : msg('Вне сети')} · {sheet ? msg('Лист') : msg('Быстрый герой')} · {coord(hero)}
        </Identity>
        {!idle && <div className="lobby-actions">
          {!sheet && <button type="button" data-testid="lobby-reseat" disabled={blocked || !choices.length}
            onClick={() => setAction({ kind: 'reseat', id, hero: '' })}>{msg('Пересадить')}</button>}
          <button type="button" className="plain" data-testid="lobby-revoke" disabled={disabled}
            onClick={() => setAction({ kind: 'revoke', id })}><LogOut />{msg('Отозвать доступ')}</button>
        </div>}
        {!idle && action?.kind === 'revoke' && action.id === id &&
          confirm(msg('Телефон потеряет доступ. Герой останется на карте под управлением мастера.'),
            msg('Отозвать'), () => send({ type: 'revoke', id }, cancel))}
        {!idle && !sheet && reseat && <div className="lobby-confirm">
          <label>{msg('Передать телефону другого героя')}
            <select data-testid="lobby-target" value={destination?.id ?? ''} disabled={blocked}
              onChange={e => setAction({ kind: 'reseat', id, hero: e.target.value })}>
              <option value="">{msg('Выберите свободного героя')}</option>
              {choices.map(t => <option key={t.id} value={t.id}>{label(t)}</option>)}
            </select>
          </label>
          <small>{hero.name}{msg(' останется под управлением мастера.')}</small>
          <button type="button" onClick={cancel}>{msg('Отмена')}</button>
          <button type="button" data-testid="lobby-assign" disabled={blocked || !destination}
            onClick={() => destination && send({ type: 'reseat', id, hero: destination.id }, cancel)}>{msg('Передать')}</button>
        </div>}
      </div>;
    })}
    {heroes.length > 0 && <small>{msg('Пересадка доступна для телефонов в сети. Можно выбрать свободного героя у мастера. Оба героя должны быть без листа.')}</small>}
  </section>;
}
