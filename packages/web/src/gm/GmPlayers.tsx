import { Button } from '@garizs/dnd-ui/Button';
import { NumericField, SelectField } from '@garizs/dnd-ui/Fields';
import { Face } from '@garizs/dnd-ui/table/base';
import { TableWindow, ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { openPrep } from '../prep/address.ts';
import { msg } from '../table/i18n.ts';
import { qrWaits } from '../table/qr-place.ts';
import { Readiness } from '../table/Readiness.tsx';
import { ru } from '../table/ru.ts';
import { downloadResult, resultFileName } from '../table/session-result.ts';
import type { Part } from './GmTurn.tsx';
import { saveHero } from './hero-file.ts';
import { goldOf, playerRows, stillAsked, vacantOf, type PlayerRow, type Question } from './players.ts';
import './gm-players.css';

type Act = Omit<Part, 'images'>;
/** disabled: the table does not answer now. A picture and the curtain close nothing here. */
export type PlayersProps = Part & { error: string; onClose(): void };

/** The button among the tools of a fight. It opens the lobby, a page over the table. */
export function PlayersTool({ view }: Pick<PlayersProps, 'view'>): ReactNode {
  const online = view.online?.length ?? 0;
  return <ToolButton className="tb-tool-sign tb-rail-tool gm-players-open" data-testid={testId('invite-open')} sign="users" signSize={21}
    label={ru.players + ', ' + msg`На связи · ${online}`} hint={ru.players + '. ' + msg('Позвать игроков по QR или коду и посмотреть, кто за столом')}
    onClick={() => openPrep({ page: 'lobby' })}><b>{online}</b></ToolButton>;
}

/** «Проверка перед игрой»: the files of the campaign, the disk and the way to a phone. */
export function CheckWindow({ view, send, disabled, error, footer, onClose }: Act & { error: string; footer?: ReactNode; onClose(): void }): ReactNode {
  return <TableWindow open title={msg('Проверка перед игрой')} footer={footer} onClose={onClose}>
    {error && <p className="gm-players-error" role="alert">{error}</p>}
    <Address {...{ view, send, disabled }} />
    <Readiness playUrl={view.playUrl} />
  </TableWindow>;
}

export function Address({ view, send, disabled }: Act): ReactNode {
  if (!view.addresses || !view.playUrl) return null;
  return <div className="gm-players-net">
    <SelectField label={msg('Сеть для подключения телефонов')} help={msg('Сменится только адрес в QR. Код и места игроков сохранятся.')}
      data-testid={testId('invite-addresses')} value={new URL(view.playUrl).origin} disabled={disabled} onValueChange={origin => send({ type: 'selectAddress', origin })}>
      {view.addresses.map(({ origin, label }) => <option key={origin} value={origin}>{label} · {new URL(origin).host}</option>)}
    </SelectField>
  </div>;
}

/** Puts the QR on the TV and takes it away. Coming in does not depend on it. */
export function InviteSwitch({ view, send, disabled }: Act): ReactNode {
  const waits = qrWaits(view);
  return <>
    <Button variant="primary" data-testid={testId('invite-toggle')} data-open={!!view.qr || undefined} disabled={disabled}
      onClick={() => send({ type: 'qr', show: !view.qr })}>{view.qr ? ru.hideQR : ru.showQR}</Button>
    {waits && <small className="gm-players-note" role="status">{waits === 'picture' ? msg('На ТВ, когда вернёте карту')
      : msg('На ТВ после боя')}</small>}
  </>;
}

/** Why nobody can be moved now. The GM looks at another scene, and the heroes stand in the one the players see. */
export const elsewhereOf = (view: View): string | undefined => view.locationId !== view.activeId ? msg('Сначала сцена игроков') : undefined;

export function Players({ view, images, send, disabled }: Part): ReactNode {
  const [question, setQuestion] = useState<Question>(), opener = useRef<HTMLElement>(null), was = useRef(false);
  const rows = playerRows(view, images), asked = stillAsked(question, view, rows), open = !!asked;
  useEffect(() => { if (question && question !== asked) setQuestion(asked); });
  // Whoever has closed the question goes on from the same button. Without the connection it is off, then from the row.
  useEffect(() => {
    if (was.current && !open) {
      if (opener.current?.matches(':disabled')) toRow();
      opener.current?.focus({ preventScroll: true });
    }
    was.current = open;
  }, [open]);
  if (!view.lobby) return null;
  const elsewhere = elsewhereOf(view);
  const ask = (kind: Question['kind'], { id, holder }: PlayerRow, button: HTMLElement) => {
    opener.current = button;
    setQuestion(asked?.kind === kind && asked.id === id ? undefined : { kind, id, holder });
  };
  function toRow() {
    const row = opener.current?.closest('li');
    if (!row) return;
    row.tabIndex = -1;
    opener.current = row;
  }
  /** The button of an answered question may leave with the seat, the row stays. */
  function done() {
    toRow();
    setQuestion(undefined);
  }
  return <section className="gm-players-list" data-testid={testId('lobby')} aria-label={msg('Герои за столом')} onKeyDown={event => {
    if (event.key !== 'Escape' || !open) return;
    // The window under the question stays.
    event.preventDefault();
    event.stopPropagation();
    setQuestion(undefined);
  }}>
    <h3>{msg`Герои · ${rows.length}`}<small>{msg`На связи · ${rows.filter(({ online }) => online).length}`}</small></h3>
    {!rows.length && <p>{msg('Пока никого. Покажите игрокам QR или назовите код.')}</p>}
    {elsewhere && rows.length > 0 && <p className="gm-players-note">{msg('Вернитесь к сцене, которую видят игроки, чтобы дать золото, пересадить игрока или убрать героя с карты')}{' '}
      <Button data-part="there" disabled={disabled} onClick={() => send({ type: 'selectScene', id: view.activeId! })}>{msg('К сцене игроков')}</Button></p>}
    <ul role="list">{rows.map(row => <Player key={row.id} row={row} asked={asked?.id === row.id ? asked : undefined} {...{ view, send, disabled, elsewhere }}
      onAsk={(kind, button) => ask(kind, row, button)} onAnswer={setQuestion} onDone={done} />)}</ul>
    {!!view.sessionResults?.length && <PastResults results={view.sessionResults} disabled={disabled} />}
  </section>;
}

function Player({ row, view, send, disabled, elsewhere, asked, onAsk, onAnswer, onDone }: Act & {
  row: PlayerRow; elsewhere?: string; asked?: Question; onAsk(kind: Question['kind'], button: HTMLElement): void; onAnswer(next?: Question): void; onDone(): void;
}): ReactNode {
  const { id, face, nick, seat, aside, state, sign, purse } = row, part = { send, disabled, onClose: () => onAnswer(undefined), onDone };
  const [saving, setSaving] = useState(false), [failed, setFailed] = useState('');
  async function save() {
    setSaving(true);
    setFailed('');
    await saveHero(id, face.name).catch(e => setFailed((e as Error).message));
    setSaving(false);
  }
  return <li className="gm-player" data-testid={testId('lobby-player')} data-id={id} data-seat={seat} data-aside={aside || undefined}>
    <Face unit={face} size={36} />
    <span className="gm-player-who">
      <b data-hint={face.name}>{face.name}</b>
      <small>
        {nick && <>{msg`Ник ${nick}`}<br /></>}
        <span className="gm-player-state">{sign && <Sign id={sign} size={14} />}{state}</span>{' · '}{row.origin}
        {row.place && <>{' · '}<span>{row.place}</span></>}
      </small>
    </span>
    <span className="gm-player-acts">
      {row.home && <ToolButton data-testid={testId('lobby-home')} disabled={disabled || saving}
        hint={msg('Герой целиком, с хитами и вещами этой минуты. Дневник и заметки сохраняет сам игрок со своего телефона')} onClick={() => void save()}>{msg('Сохранить в файл')}</ToolButton>}
      {purse && <ToolButton data-testid={testId('lobby-reward')} hint={msg('Монеты сразу попадут в кошелёк героя')} expanded={asked?.kind === 'gold'}
        disabled={disabled} blocked={elsewhere} onClick={event => onAsk('gold', event.currentTarget)}>{msg('Дать золото')}</ToolButton>}
      {row.reseat && <ToolButton data-testid={testId('lobby-reseat')} hint={msg('Дать этому телефону другого героя')} expanded={asked?.kind === 'reseat'}
        disabled={disabled} blocked={elsewhere} onClick={event => onAsk('reseat', event.currentTarget)}>{msg('Пересадить')}</ToolButton>}
      <ToolButton data-testid={testId('lobby-aside')} data-on={aside} disabled={disabled} blocked={elsewhere}
        hint={aside ? msg('Вернуть героя на карту. В бою он бросит инициативу') : msg('Игрока нет. Герой уйдёт с карты и из очереди, но останется в кампании')}
        onClick={() => send({ type: 'aside', id, on: !aside })}>{aside ? ru.asideBack : ru.aside}</ToolButton>
      {row.close && <Button data-testid={testId('lobby-revoke')} expanded={asked?.kind === 'revoke'} disabled={disabled}
        onClick={event => onAsk('revoke', event.currentTarget)}>{msg('Закрыть место')}</Button>}
    </span>
    {failed && <div className="gm-player-ask"><small role="alert">{failed}</small></div>}
    {asked?.kind === 'gold' && purse && <GoldForm {...part} disabled={disabled || !!elsewhere} id={id} purse={purse} />}
    {asked?.kind === 'revoke' && <CloseSeat {...part} id={id} />}
    {asked?.kind === 'reseat' && <Reseat {...part} disabled={disabled || !!elsewhere} row={row} view={view} hero={asked.hero} onPick={hero => onAnswer({ ...asked, hero })} />}
  </li>;
}

/** disabled closes only what sends. «Отмена» sends nothing and works without the table, like Esc. */
type Answer = Pick<Act, 'send' | 'disabled'> & { onClose(): void; onDone(): void };
/** A question under the last visible row would open below the edge of the list. */
const reveal = (question: HTMLElement | null) => question?.scrollIntoView({ block: 'nearest' });

export function GoldForm({ id, purse, send, disabled, onClose }: Omit<Answer, 'onDone'> & { id: string; purse: NonNullable<PlayerRow['purse']> }): ReactNode {
  const [text, write] = useState(''), { gp, note } = goldOf(text, purse.money.gp), off = disabled || !gp;
  return <form className="gm-player-ask" ref={reveal} data-testid={testId('lobby-grant')} onSubmit={event => {
    event.preventDefault();
    if (!off) send({ type: 'reward', id, revision: purse.revision, xp: 0, gp }, onClose);
  }}>
    <NumericField label={msg('Золотых монет')} data-testid={testId('reward-gp')} autoComplete="off" autoFocus maxLength={10} placeholder="0"
      value={text} onValueChange={value => write(value.trim())} />
    <small aria-live="polite">{note}</small>
    <Button onClick={onClose}>{msg('Отмена')}</Button>
    <Button type="submit" variant="primary" data-testid={testId('reward-confirm')} disabled={off}>{msg('Выдать')}</Button>
  </form>;
}

/** The second press of «Закрыть место». What it does has to be read before, by a finger too. */
export function CloseSeat({ id, send, disabled, onClose, onDone }: Answer & { id: string }): ReactNode {
  return <div className="gm-player-ask" ref={reveal}>
    <small>{msg('Телефон отключится. Героя вместе с его записями сможет взять любой игрок')}</small>
    <Button onClick={onClose}>{msg('Отмена')}</Button>
    <Button variant="danger" data-testid={testId('lobby-confirm')} disabled={disabled} onClick={() => send({ type: 'revoke', id }, onDone)}>{msg('Закрыть место')}</Button>
  </div>;
}

export function Reseat({ row: { id, face, online }, view, hero = '', send, disabled, onPick, onClose, onDone }: Answer & {
  row: PlayerRow; view: View; hero?: string; onPick(hero: string): void;
}): ReactNode {
  const off = disabled || !online;
  return <div className="gm-player-ask" ref={reveal}>
    <SelectField label={msg('Какого героя дать этому телефону')} data-testid={testId('lobby-target')} value={hero} disabled={off} onValueChange={onPick}>
      <option value="">{msg('Выберите свободного героя')}</option>
      {vacantOf(view).map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
    </SelectField>
    <small>{msg`${face.name}: дальше ведёте вы`}</small>
    <Button onClick={onClose}>{msg('Отмена')}</Button>
    <Button variant="primary" data-testid={testId('lobby-assign')} disabled={off || !hero} onClick={() => send({ type: 'reseat', id, hero }, onDone)}>{msg('Пересадить')}</Button>
  </div>;
}

function PastResults({ results, disabled }: { results: NonNullable<View['sessionResults']>; disabled: boolean }): ReactNode {
  return <div className="gm-players-past" data-testid={testId('lobby-results')}>
    <h3>{msg('Итоги прежних игр')}</h3>
    <p>{msg('Запись чисел на конец игры, герой из неё не открывается. Герой целиком — «Сохранить в файл» в его строке выше.')}</p>
    <ul role="list">{results.map(result => <li key={result.transferId} className="gm-player">
      <span className="gm-player-who">
        <b data-hint={result.name}>{result.name}</b>
        <small>{msg`Хиты ${result.hp.current}/${result.hp.max} · Потрачено ячеек ${result.slotsUsed.reduce((sum, n) => sum + n, result.pactUsed)}`}
          {result.money && ' · ' + msg`Золото ${result.money.gp} зм`}</small>
      </span>
      <span className="gm-player-acts"><Button data-testid={testId('lobby-result-download')} aria-label={msg`Скачать итоги · ${result.name}`}
        disabled={disabled} onClick={() => downloadResult(result, resultFileName(result.name))}>{msg('Скачать')}</Button></span>
    </li>)}</ul>
  </div>;
}
