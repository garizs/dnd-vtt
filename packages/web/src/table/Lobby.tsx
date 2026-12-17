import { msg } from './i18n.ts';
import { useEffect, useState, type ReactNode } from 'react';
import { Check, Download, Eye, Flag, Gift, LogOut, Monitor, UserRoundCheck, Wifi, WifiOff, X } from 'lucide-react';
import { coord, type Applicant, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import { downloadResult } from './session-result.ts';
import './lobby.css';

type Props = { view: View; send: Send; images: Map<string, string>; disabled: boolean };
type Action =
  | { kind: 'restart' }
  | { kind: 'finish'; count: number }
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

function ReturnApplicant({ entry, heroes, send, disabled, preparing }: Pick<Props, 'send' | 'disabled'> & {
  entry: Applicant; heroes: Token[]; preparing: boolean;
}) {
  const [choice, choose] = useState('');
  const matches = entry.candidates!.flatMap(({ id, characterId }) => {
    const hero = heroes.find(t => t.id === id);
    return hero ? [{ hero, characterId }] : [];
  });
  const selected = matches.length === 1 ? matches[0] : matches.find(row => row.hero.id === choice);
  return <div className="lobby-row applicant" data-testid="lobby-request" data-request={entry.request}>
    <Identity person={entry}>
      {entry.borrow ? msg('Просит героя у мастера') : msg('Возврат по нику')}
    </Identity>
    <div className="lobby-actions">
      <button type="button" data-testid="lobby-reject" disabled={disabled}
        onClick={() => send({ type: 'decide', request: entry.request, accept: false })}><X />{msg('Отклонить')}</button>
    </div>
    <div className="lobby-confirm">
      <small>{msg('Сверьте номер на телефоне игрока')} <strong>{entry.verification}</strong></small>
      {!matches.length ? <small>{entry.borrow
        ? msg('Нет свободного листа. Для передачи сначала отзовите доступ прежнего игрока, затем попросите новую заявку.')
        : msg('Ник не найден в этой кампании. Уточните написание у игрока и отклоните заявку.')}</small>
        : <>
          <label>{matches.length === 1 ? msg('Лист для передачи') : msg('Несколько героев. Сверьте позицию и номер героя.')}
            <select data-testid="lobby-return-target" value={selected?.hero.id ?? ''} disabled={disabled || preparing}
              onChange={e => choose(e.target.value)}>
              {matches.length > 1 && <option value="">{msg('Выберите героя')}</option>}
              {matches.map(({ hero, characterId }) => <option key={hero.id} value={hero.id}>
                {label(hero)} · {characterId.slice(-6)}
              </option>)}
            </select>
          </label>
          <small>{msg('Прежний телефон потеряет доступ. Ход и ресурсы героя сохранятся.')}</small>
          <button type="button" data-testid="lobby-accept" disabled={disabled || preparing || !selected}
            onClick={() => selected && send({ type: 'decide', request: entry.request, accept: true, hero: selected.hero.id })}>
            <Check />{msg('Передать героя')}
          </button>
        </>}
    </div>
  </div>;
}

function Award({ hero, send, disabled, card }: Pick<Props, 'send' | 'disabled'> & {
  hero: Token; card: NonNullable<View['heroCards']>[string];
}) {
  const [open, setOpen] = useState(false);
  const [xp, setXp] = useState('');
  const [gp, setGp] = useState('');
  if (!card.money || card.xp == null || card.revision == null) return null;
  if (!open) return <button type="button" disabled={disabled} className="lobby-award"
    data-testid="lobby-reward" onClick={() => setOpen(true)}>
    <Gift />{msg('Выдать награду')}
  </button>;
  const fits = (amount: string, current: number) =>
    /^\d{0,10}$/.test(amount) && current + Number(amount) <= 1_000_000_000;
  const valid = fits(xp, card.xp) && fits(gp, card.money.gp);
  const close = () => { setOpen(false); setXp(''); setGp(''); };
  const blocked = disabled || !valid || !(Number(xp) || Number(gp));
  return <form className="lobby-grant" data-testid="lobby-grant" onSubmit={event => {
    event.preventDefault();
    if (!blocked && card.revision != null) {
      send({ type: 'reward', id: hero.id, revision: card.revision, xp: Number(xp), gp: Number(gp) }, close);
    }
  }}>
    <label>{msg('Добавить опыт')}
      <input inputMode="numeric" autoComplete="off" data-testid="reward-xp" maxLength={10}
        placeholder="0" value={xp} onChange={event => setXp(event.target.value.trim())} />
    </label>
    <label>{msg('Добавить золото')}
      <input inputMode="numeric" autoComplete="off" data-testid="reward-gp" maxLength={10}
        placeholder="0" value={gp} onChange={event => setGp(event.target.value.trim())} />
    </label>
    <small aria-live="polite">{valid
      ? msg`После выдачи у героя будет ${card.xp + Number(xp)} опыта и ${card.money.gp + Number(gp)} зм.`
      : msg('Нужны целые неотрицательные числа. Проверьте сумму.')}</small>
    <button type="button" onClick={close}>{msg('Отмена')}</button>
    <button type="submit" data-testid="reward-confirm" className="primary" disabled={blocked}>{msg('Выдать')}</button>
  </form>;
}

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
    if (action.kind === 'finish') {
      if (action.count !== view.activeTransfers) setAction(undefined);
    } else if (action.kind === 'restart') {
      if (!lobby?.requests.length) setAction(undefined);
    } else if (action.kind === 'recover') {
      if (!lobby?.requests.some(r => r.request === action.request && r.hero === action.hero)) setAction(undefined);
    } else if ((view.gmHeroes?.includes(action.id) && !lobby?.reserved?.includes(action.id)) || !view.tokens.some(t => t.id === action.id)) {
      setAction(undefined);
    } else if (action.kind === 'reseat' && action.hero &&
        (!view.gmHeroes?.includes(action.hero) || lobby?.sheetHeroes.includes(action.hero))) {
      setAction({ ...action, hero: '' });
    }
  }, [action, lobby, view.gmHeroes, view.tokens, view.activeTransfers]);
  if (!lobby) return null;
  const { moderated, requests, sheetHeroes } = lobby;
  const heroes = view.tokens.filter(t => t.kind === 'hero');
  const free = (t: Token) => view.gmHeroes?.includes(t.id) && !lobby.reserved?.includes(t.id);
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
        ? msg('Новая сессия сменит код и очистит заявки. Игроки смогут вернуться по нику без файла.')
        : view.invite ? msg('По коду доступен быстрый вход. Герои из файла ждут вашего одобрения.')
        : msg('Нажмите «Начать сессию», чтобы подтверждать все заявки. Для героев из файла допуск нужен всегда.')}</small>
      {action?.kind === 'restart' && requests.length > 0 &&
        confirm(msg('Сменить код и отменить все ожидающие заявки?'), msg('Сменить код'), start)}
    </>}
    {preparing && <small className="lobby-notice">{msg('Для допуска и пересадки вернитесь в активную локацию.')}</small>}

    {(moderated || requests.length > 0) && <h3 aria-live="polite">{msg('Заявки · ')}{requests.length}</h3>}
    {requests.map(entry => {
      if (entry.candidates) return <ReturnApplicant key={entry.request} {...{ entry, heroes, send, disabled, preparing }} />;
      const target = heroes.find(t => t.id === entry.hero);
      const recovering = entry.recovery && action?.kind === 'recover'
        && action.request === entry.request && action.hero === entry.hero;
      const decide = (accept: boolean) => send({ type: 'decide', request: entry.request, accept }, cancel);
      return <div key={entry.request} className="lobby-row applicant" data-testid="lobby-request" data-request={entry.request}>
        <Identity person={entry} src={entry.portrait || images.get(target?.portrait ?? '')}>
          {entry.nickname && <b>{msg`Ник ${entry.nickname} · заявка ${entry.verification}`}<br /></b>}
          {entry.sheet ? msg('Из листа') : msg('Быстрый вход')}
          {' · '}{entry.nextSession ? msg('Продолжение кампании') : entry.recovery ? msg('Восстановление') : entry.hero ? msg('Выбран герой') : msg('Новый герой')}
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

    {!!view.activeTransfers && <div className="lobby-summary">
      <div className="lobby-mode">
        <strong>{msg`Участников с листом · ${view.activeTransfers}`}</strong>
        <button type="button" data-testid="lobby-finish" disabled={disabled || preparing}
          onClick={() => setAction({ kind: 'finish', count: view.activeTransfers! })}>
          <Flag />{msg('Завершить сессию')}
        </button>
      </div>
      {action?.kind === 'finish' ? confirm(msg('Закрыть вход и сохранить итоги? Ход сохранится. Игрокам с листами останутся просмотр и скачивание.'),
        msg('Сохранить итоги'), () => send({ type: 'finishSession' }, cancel),
        disabled || preparing || action.count !== view.activeTransfers)
        : <small>{preparing ? msg('Вернитесь в активную локацию.')
          : msg('Выдайте награды до завершения встречи. Герои сохранят ресурсы и снаряжение.')}</small>}
    </div>}
    {!!view.sessionResults?.length && <div className="lobby-summary" data-testid="lobby-results">
      <strong>{msg('Последние итоги героев')}</strong>
      <small>{msg('Каждый файл предназначен для одного игрока. Откройте его в личном листе этого героя.')}</small>
      {view.sessionResults.map(result => <div className="lobby-row" key={result.transferId}>
        <div className="lobby-result">
          <strong>{result.name}</strong>
          <small>{msg`Хиты ${result.hp.current}/${result.hp.max} · Потрачено ячеек ${result.slotsUsed.reduce((sum, n) => sum + n, result.pactUsed)}`}</small>
          {result.xp != null && result.money && <small>{msg`Опыт ${result.xp} · Золото ${result.money.gp} зм`}</small>}
        </div>
        <button type="button" data-testid="lobby-result-download" aria-label={msg`Скачать итоги · ${result.name}`}
          onClick={() => downloadResult(result)}><Download />{msg('Скачать')}</button>
      </div>)}
    </div>}
    {heroes.length > 0 && <h3>{msg('Герои · ')}{heroes.length}<small>{msg('В сети · ')}{linked}</small></h3>}
    {heroes.map(hero => {
      const { id } = hero;
      const online = view.online?.includes(id);
      const idle = free(hero);
      const sheet = hasSheet(hero);
      const card = view.heroCards?.[id];
      const Status = idle ? Monitor : online ? Wifi : WifiOff;
      const reseat = action?.kind === 'reseat' && action.id === id ? action : undefined;
      const destination = choices.find(t => t.id === reseat?.hero);
      const blocked = disabled || preparing || !online;
      return <div key={id} className="lobby-row" data-testid="lobby-player" data-id={id}>
        <Identity person={hero} src={images.get(hero.portrait ?? '')}>
          {lobby.nicknames?.[id] && <b>{msg`Ник ${lobby.nicknames[id]}`}<br /></b>}
          <Status />{idle ? msg('У мастера') : online ? msg('В сети') : msg('Вне сети')} · {sheet ? msg('Лист') : msg('Быстрый герой')} · {coord(hero)}
        </Identity>
        {!idle && <div className="lobby-actions">
          {!sheet && <button type="button" data-testid="lobby-reseat" disabled={blocked || !choices.length}
            onClick={() => setAction({ kind: 'reseat', id, hero: '' })}>{msg('Пересадить')}</button>}
          <button type="button" className="plain" data-testid="lobby-revoke" disabled={disabled}
            onClick={() => setAction({ kind: 'revoke', id })}><LogOut />{msg('Отозвать доступ')}</button>
        </div>}
        {card && <Award hero={hero} send={send} card={card} disabled={disabled || preparing} />}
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
