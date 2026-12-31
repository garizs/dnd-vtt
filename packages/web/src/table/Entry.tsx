import { Button } from '@garizs/dnd-ui/Button';
import { TextField } from '@garizs/dnd-ui/Fields';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Dices, ScrollText, UserCheck } from 'lucide-react';
import { nickname as nameRule, type HeroChoice, type View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import type { Pictures } from './battle-model.ts';
import { mode, room, type Send, type useTable } from './connection.ts';
import { Editor } from './Editor.tsx';
import { msg } from './i18n.ts';
import { isPlayed } from './played-codes.ts';
import { useReturn } from './return-request.ts';
import { ru } from './ru.ts';
import { GmUi, TableUi } from './Ui.tsx';
import { WayRow } from './WayRow.tsx';
import './guest-window.css';
import '../tv/tv-lobby.css';
import './entry.css';

type Status = ReturnType<typeof useTable>['status'];

// A development server can run without the sibling sheet checkout. Keep the
// original quick join available there, as well as for old printed /j links.
export function hasGameSheet() {
  return fetch('/sheet/index.html', { method: 'HEAD' }).then(res => res.ok, () => false);
}

type Way = { send: Send; disabled: boolean; error: string; choices?: HeroChoice[] };
const named = (value: string) => nameRule.safeParse(value).success;

/** The list has been asked for from the end of a long page. */
const reveal = (list: HTMLElement | null) => list?.scrollIntoView({ block: 'nearest' });

/** Every way in from a phone without a sheet. The code is asked once for all of them, and comes with the address of the QR. */
export function Ways({ sheet, code: known = room, ...way }: Way & { sheet: boolean; code?: string }): ReactNode {
  const { send, disabled, error, choices } = way, [code, setCode] = useState(known), [name, setName] = useState(''), [missing, miss] = useState<'code' | 'name'>();
  const { list, free, late, request, choose, back } = useReturn({ code, send, disabled, error, choices }), field = useRef<HTMLInputElement>(null), nick = useRef<HTMLInputElement>(null);
  // Corrected, the code is no longer wrong, though the table has not said so yet.
  const [corrected, correct] = useState(false), wrong = error === ru.wrongCode;
  useEffect(() => { if (wrong) { correct(false); field.current?.focus(); } }, [wrong]);
  // No room for one more hero. The way that is left comes into sight and stays marked.
  const [full, fill] = useState(false), spare = useRef<HTMLElement>(null);
  useEffect(() => { if (error === ru.full) fill(true); }, [error]);
  useEffect(() => { if (full) spare.current?.querySelector('[data-main]')?.scrollIntoView({ block: 'center' }); }, [full]);
  function ask(what: 'code' | 'name') {
    miss(what);
    (what === 'code' ? field : nick).current?.focus();
  }
  const noCode = () => ask('code'), ready = code.length === 4;
  return <div className="entry-ways">
    <section className="entry-card entry-code" data-wrong={wrong || undefined}>
      <TextField ref={field} label={ru.code} data-testid={testId('return-code')} value={code} inputMode="numeric" autoComplete="off" maxLength={4} placeholder="0000"
        error={missing === 'code' ? msg('Введите четыре цифры кода с экрана стола.') : wrong && !corrected ? error : undefined}
        onValueChange={value => { miss(undefined); correct(true); setCode(value.replace(/\D/g, '')); }} />
      {!known && <p>{ru.joinHint}</p>}
    </section>
    {list ? <section className="entry-card entry-back" data-testid={testId('return-access')} ref={reveal}>
      {!list.length ? <h2 role="status">{msg('Свободных героев нет')}</h2> : <>
        <h2>{free ? msg('Свободные герои') : msg('Кто из них ваш?')}</h2>
        {late && <p role="status">{msg('Этого героя только что заняли. Выберите другого.')}</p>}
        {free && list.some(hero => hero.level !== undefined) && <TextField label={msg('Ваш ник за столом')} help={msg('Вернёт к герою с любого телефона')}
          data-testid={testId('return-owner')} value={name} maxLength={32} autoComplete="nickname" onValueChange={setName} />}
        <ul className="entry-heroes">{list.map(({ id, name: hero, color, level }) => <li key={id}>
          {/* A hero with a sheet needs a player: without a nickname anybody could take it again. */}
          <Button data-testid={testId('return-choice')} data-id={id} disabled={disabled || (free && level !== undefined && !named(name))}
            onClick={() => choose(id, free && named(name) ? name : undefined)}>
            <i style={{ background: color }} /><strong>{hero}</strong>{level !== undefined && <small>{msg`${level} уровень`}</small>}
          </Button>
        </li>)}</ul>
      </>}
      <Button variant="secondary" data-testid={testId('return-back')} onClick={back}>{msg('Назад')}</Button>
    </section> : <form className="entry-card entry-back" noValidate onSubmit={e => {
      e.preventDefault();
      if (!ready) noCode();
      else if (!named(name)) ask('name');
      else if (!disabled) request({ nickname: name });
    }}>
      <h2>{msg('Уже играю')}</h2>
      <div className="entry-line">
        <TextField ref={nick} label={msg('Ник или имя героя')} data-testid={testId('return-name')} value={name} maxLength={32} autoComplete="nickname" enterKeyHint="go"
          error={missing === 'name' ? msg('Впишите ник, под которым играли, или имя героя.') : undefined} onValueChange={value => { miss(undefined); setName(value); }} />
        <Button type="submit" variant="secondary" data-testid={testId('return-confirm')} disabled={disabled}>{msg('Вернуться')}</Button>
      </div>
    </form>}
    <section className="entry-card entry-new" ref={spare}>
      <h2>{msg('Впервые здесь')}</h2>
      <Editor code={code} noCode={noCode} send={send} disabled={disabled} done={() => {}} />
      <WayRow icon={<UserCheck />} data-testid={testId('return-free')} disabled={disabled} title={msg('Взять свободного героя')}
        main={full} note={full ? msg('За столом уже восемь героев, новому места нет') : msg('Готовый, за него никто не играет')} onClick={() => ready ? request({ free: true }) : noCode()} />
      {sheet && <WayRow icon={<ScrollText />} href={'/sheet/' + (code ? '?code=' + code : '')} title={msg('Герой с листом')} note={msg('Из файла или новый: броски и заклинания на телефоне')} />}
    </section>
  </div>;
}

/** Everything a window without a view may show: the way in, or why the table is closed to it now.
 * played: this page has sat at a table since it was opened. */
export function Entry({ status, take, played, ...way }: Way & { status: Status; take(): void; played?: boolean }): ReactNode {
  const offline = status === 'offline' || status === 'connecting', phone = mode === 'play';
  // The table was heard last in this state. A lost connection changes nothing here, and what has been typed stays.
  const [last, settle] = useState(status);
  if (!offline && last !== status) settle(status);
  const [sheet, setSheet] = useState(false);
  useEffect(() => { if (phone) void hasGameSheet().then(setSheet); }, [phone]);
  // Whoever opens the code of this campaign means this one. A code that has been played by is of the campaign left behind.
  const code = last === 'elsewhere' && (played || isPlayed(room)) ? '' : room, [asked, open] = useState(false), opened = asked || !!code;
  const taken = phone && last === 'taken', elsewhere = last === 'elsewhere';
  const ways = phone && (last === 'guest' || taken || (elsewhere && opened));
  const page = <main className="entry" data-testid={testId('entry')} data-status={last} data-tv={mode === 'display' || undefined}>
    {(phone || !elsewhere) && <div className="brand"><Dices /><h1>{phone ? msg('Вход за стол') : ru.title}</h1></div>}
    {elsewhere && !phone && <h1 role="status">{msg('Сейчас открыта другая кампания')}</h1>}
    {elsewhere && phone && <section className="entry-card" data-tone="note">
      <h2 role="status">{msg('Сейчас открыта другая кампания')}</h2>
      <p>{msg('Телефон вернётся за стол сам')}</p>
      {!opened && <Button data-testid={testId('entry-open')} onClick={() => open(true)}>{msg('Войти в эту кампанию')}</Button>}
    </section>}
    {taken && <section className="entry-card" data-tone="note">
      <h2 role="status">{msg('Герой открыт на другом телефоне')}</h2>
      <Button variant="primary" data-testid={testId('entry-take')} disabled={way.disabled} onClick={take}>{msg('Вернуть сюда')}</Button>
    </section>}
    {taken && <h2 className="entry-other">{msg('Войти другим героем')}</h2>}
    {ways && <Ways sheet={sheet} code={code} {...way} />}
    {!phone && !elsewhere && !offline && <p data-testid={testId('entry-hint')}>{mode === 'gm' ? ru.openGM : ru.openTV}</p>}
  </main>;
  if (phone) return <TableUi surface="play" className="entry-page guest-window">{page}</TableUi>;
  // Another window of the GM and a TV without a key have nothing but a line of words.
  return <GmUi screen={mode === 'display' ? 'tv' : 'gm'} className="intermission tv-pause" data-part="pause">{page}</GmUi>;
}

/** The phone of a hero without a sheet while there is no map to show. */
export function Covered({ view, images }: { view: View; images: Pictures }): ReactNode {
  const hero = view.tokens.find(t => t.id === view.self), portrait = hero?.portrait && images.get(hero.portrait);
  const word = view.self && view.aside?.includes(view.self) ? msg('Мастер убрал вашего героя с карты')
    : view.curtain ? msg('Вы за столом. Мастер скоро откроет карту') : view.fogged ? msg('Ваш герой пока не виден на карте')
    : msg('Посмотрите на общий экран');
  return <TableUi surface="play" className="entry-page"><main className="entry-covered" data-testid={testId(view.fogged && !view.curtain ? 'hero-fogged' : 'intermission')}>
    {hero && <>
      <span className="avatar hero" style={{ color: hero.color, borderColor: hero.color }}>{portrait ? <img alt="" src={portrait} /> : hero.name[0]?.toUpperCase()}</span>
      <h1>{hero.name}</h1>
    </>}
    <p role="status">{word}</p>
  </main></TableUi>;
}
