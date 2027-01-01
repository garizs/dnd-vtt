import { useEffect, useId, useRef, useState } from 'react';
import { nickname as nameRule, type HeroChoice } from '../../shared/src/table/protocol.ts';
import { testId } from '../../shared/src/table/test-ids.ts';
import type { Send } from '../src/table/connection.ts';
import { msg } from '../src/table/i18n.ts';
import { useReturn } from '../src/table/return-request.ts';
import { savedSeats } from '../src/table/saved-seats.ts';
import { GameDialog } from './GameTransfer.tsx';
import './ReturnHero.css';

export function Nickname({ value, change }: { value: string; change: (value: string) => void }) {
  return <label className="game-nickname">{msg('Ваш ник за столом')}
    <input type="text" data-testid={testId('sheet-nickname')} maxLength={32} value={value} autoComplete="nickname"
      onChange={e => change(e.target.value)} placeholder={msg('Например, Сова')} />
    <small>{msg('Вернёт к герою с любого телефона')}</small>
  </label>;
}

/** The hero has a name the table does not take. It is mended here for the table, his own sheet and the file keep theirs. */
export function HeroName({ value, change, problem }: { value: string; change: (value: string) => void; problem?: string }) {
  const note = useId();
  return <>
    <label className="game-nickname">{msg('Имя героя')}
      <input type="text" data-testid={testId('sheet-hero-name')} value={value} autoComplete="off" aria-invalid={!!problem} aria-describedby={note}
        onChange={e => change(e.target.value)} />
    </label>
    <p id={note} className="game-name-note" role={problem ? 'alert' : undefined}>{problem ?? msg('Имя подходит.')}</p>
  </>;
}

/** The table has let the player in, and the hero is on the way to this phone. problem: he could not be put here. */
export function Landing({ problem, again, leave }: { problem: string; again: () => void; leave: () => void }) {
  return <section className="session-card" data-testid={testId('sheet-landing')}>
    {problem ? <p role="alert">{problem}</p> : <p role="status">{msg('Открываем героя…')}</p>}
    {problem && <button type="button" className="primary" onClick={again}>{msg('Повторить')}</button>}
    {problem && <button type="button" onClick={leave}>{msg('Отключиться')}</button>}
  </section>;
}

const named = (value: string) => nameRule.safeParse(value).success;

/** The way back to a hero of this campaign from any phone, or to a free hero of the GM. Nobody has to allow it.
 * invite: the code from the QR. straight: the page has opened with this form, so the nickname is the first thing in it. */
export function ReturnHero({ invite, nick = '', borrow, straight, send, choices, disabled, error, landing, close }: {
  invite: string; /** Written on the page before this one: it is asked with at once. */ nick?: string; borrow: boolean; straight?: boolean; send: Send; choices?: HeroChoice[]; disabled: boolean; error: string;
  landing?: { problem: string; again: () => void }; close: () => void;
}) {
  const [code, setCode] = useState(invite);
  const [known] = useState(() => [...new Set(savedSeats().map(row => row.nickname))]);
  const [name, setName] = useState(borrow ? '' : nick || (known[0] ?? ''));
  const names = useId(), field = useRef<HTMLInputElement>(null);
  // The window itself begins with its cross.
  useEffect(() => { if (straight) field.current?.focus(); }, []);
  const { asked, list, late, request, choose, back } = useReturn({ code, send, disabled, error, choices });
  const ready = !disabled && code.length === 4;
  // The code has come with the QR, so there is nothing to ask the player about.
  useEffect(() => {
    if (borrow && invite && !asked && ready) request({ free: true });
    if (nick && invite && !asked && ready && named(nick)) request({ nickname: nick });
  }, [borrow, invite, asked, ready]);

  return <GameDialog title={borrow ? msg('Свободные герои') : msg('Вернуться к герою')} close={close}>
    {landing ? <Landing {...landing} leave={close} /> : list ? <section className="session-card" data-testid={testId('return-access')}>
      <p role="status">{!list.length ? msg('Свободных героев нет') : late ? msg('Этого героя только что заняли. Выберите другого.')
        : borrow ? msg('Выберите любого') : msg('Кто из них ваш?')}</p>
      {borrow && list.some(hero => hero.level !== undefined) && <label className="game-nickname">{msg('Ваш ник за столом')}
        <input type="text" data-testid={testId('return-owner')} value={name} maxLength={32} autoComplete="nickname"
          onChange={e => setName(e.target.value)} placeholder={msg('Например, Сова')} />
        <small>{named(name) ? msg('По нику вы вернётесь к этому герою с любого телефона.') : msg('Впишите ник, чтобы взять героя с листом. По нику вы вернётесь к нему с любого телефона.')}</small>
      </label>}
      {!!list.length && <ul className="return-heroes">{list.map(({ id, name: hero, color, level }) => <li key={id}>
        {/* A hero with a sheet needs a player: without a nickname anybody could take it again. */}
        <button type="button" data-testid={testId('return-choice')} data-id={id} disabled={disabled || (borrow && level !== undefined && !named(name))}
          onClick={() => choose(id, borrow && named(name) ? name : undefined)}>
          <i aria-hidden="true" style={{ background: color }} /><strong>{hero}</strong>
          {level !== undefined && <small>{msg`${level} уровень`}</small>}
        </button>
      </li>)}</ul>}
      {error && !disabled && <p role="alert">{error}</p>}
      <button type="button" data-testid={testId('return-back')} onClick={back}>{msg('Назад')}</button>
    </section> : <form className="session-card return-form" onSubmit={e => {
      e.preventDefault();
      if (ready && (borrow || named(name))) request(borrow ? { free: true } : { nickname: name });
    }}>
      {borrow && <p>{msg('За свободных героев сейчас никто не играет')}</p>}
      {!borrow && <label className="game-nickname">{msg('Ник или имя героя')}
        <input ref={field} type="text" data-testid={testId('return-name')} value={name} maxLength={32} autoComplete="nickname" list={names}
          onChange={e => setName(e.target.value)} placeholder={msg('Например, Сова')} />
        <datalist id={names}>{known.map(nick => <option key={nick} value={nick} />)}</datalist>
      </label>}
      <label>{msg('Код с экрана стола')}
        <input type="text" data-testid={testId('return-code')} value={code} inputMode="numeric" autoComplete="off" enterKeyHint="go" maxLength={4}
          onChange={e => setCode(e.target.value.replace(/\D/g, ''))} placeholder="0000" />
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" data-testid={testId(borrow ? 'return-free' : 'return-confirm')} className="primary" disabled={!ready || (!borrow && !named(name))}>
        {borrow ? msg('Показать свободных героев') : msg('Вернуться')}
      </button>
    </form>}
  </GameDialog>;
}
