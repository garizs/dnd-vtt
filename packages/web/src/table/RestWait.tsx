import { Button, IconButton } from '@garizs/dnd-ui/Button';
import { Face } from '@garizs/dnd-ui/Face';
import { MechanicCard } from '@garizs/dnd-ui/Mechanics';
import { SystemMessage } from '@garizs/dnd-ui/Notice';
import { Layer } from '@garizs/dnd-ui/Sheet';
import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import { useEffect, type ReactNode } from 'react';
import type { View } from '../../../shared/src/table/protocol.ts';
import type { HitDie, RestChange, RestKind } from '../../../shared/src/table/rest.ts';
import type { Pictures } from './battle-model.ts';
import { Camp } from './Camp.tsx';
import type { Send } from './connection.ts';
import { msg } from './i18n.ts';
import { foldRest, restSeen, seeRest, useFolded, useSeen } from './rest-fold.ts';
import { gainText, hoursText, outText, restCount, restFaces, restProgress, restSymbol, restTitle, stopText, waitingFor } from './rest-model.ts';
import './rest.css';

type Rest = NonNullable<View['rest']>;

const inWords: Record<RestKind, string> = { short: msg('короткий отдых'), long: msg('долгий отдых') };
const about: Record<RestKind, string> = { short: msg('1 час. Кости хитов и умения, которые возвращает короткий отдых'),
  long: msg('8 часов. Все хиты, ячейки и половина костей хитов') };
const putAside = msg('Свернуть');
const Sign = ({ kind }: { kind: RestKind }) => <span className="rest-sign"><SystemSymbol id={restSymbol[kind]} size={54} stroke={1.3} /></span>;

/** Which rest to call. Everybody else is only invited: nothing begins until they agree. */
export function RestAsk({ first = 'short', wait, down, blocked, error, disabled, onPick, onClose }: {
  /** The one asked about stands above. */
  first?: RestKind;
  /** Minutes until a new long rest. */
  wait?: number;
  /** PHB RU p. 186: a long rest needs at least 1 hit point at its start. */
  down?: boolean;
  /** Why nobody can rest now. */
  blocked?: string; error?: string; disabled: boolean; onPick(kind: RestKind): void; onClose(): void;
}) {
  const kinds: readonly RestKind[] = first === 'long' ? ['long', 'short'] : ['short', 'long'];
  const reason = (kind: RestKind) => blocked || (kind === 'long' && (wait ? msg`Через ${hoursText(wait)}` : down && outText({ why: 'down' }))) || null;
  return <MechanicCard open kind="action" mode="choose" title={msg('Отдых')} className="rest-ask" onClose={onClose}>
    <p>{msg('Отдыхает вся группа. Остальные получат приглашение.')}</p>
    {kinds.map(kind => <div key={kind} className="rest-ask-kind">
      <Button data-part="rest-call" data-id={kind} variant="secondary" disabled={disabled} reason={reason(kind)} onClick={() => onPick(kind)}>
        <SystemSymbol id={restSymbol[kind]} size={28} stroke={1.6} />
        <span><b>{restTitle(kind)}</b><small>{about[kind]}</small></span>
      </Button>
    </div>)}
    {error && <SystemMessage as="p" role="alert">{error}</SystemMessage>}
  </MechanicCard>;
}

/** Everybody who rests: the ready ones in full colour. Nothing is told about the others but their faces. */
function RestFaces({ rest, images }: { rest: Rest; images: Pictures }) {
  const left = new Set(restCount(rest).left.map(hero => hero.id));
  return <ul className="rest-faces">{restFaces(rest, images).map(({ id, name, art, image, color, fate, state }) => {
    const out = state === 'out', on = !out && !left.has(id);
    return <li key={id} data-id={id} data-state={state} data-on={on || undefined}>
      <span className="rest-face"><Face {...{ name, art, image, color, fate }} size={56} />
        {on && <i aria-hidden="true"><SystemSymbol id="system:check" size={15} stroke={3} /></i>}</span>
      <b>{name}</b><small>{out ? msg('без отдыха') : on ? msg('готов') : rest.phase === 'gather' ? msg('ждём') : msg('выбирает')}</small>
    </li>;
  })}</ul>;
}

/** The whole screen of waiting: an invitation, an agreement, somebody who has already chosen, or a hero without
 * a rest. Closing it answers nothing. */
export function RestWait({ rest, self, images, disabled, notice, onJoin, onLeave, onBack, onHide }: {
  rest: Rest; self: string; images: Pictures; disabled: boolean;
  /** Why the buttons are locked, or what the table has refused. */
  notice?: string;
  onJoin(): void; onLeave(): void;
  /** Whoever has said «Готово» may choose again. Absent: there has been nothing to choose. */
  onBack?(): void; onHide(): void;
}) {
  const own = rest.heroes.find(hero => hero.id === self), state = own?.state ?? 'out', gather = rest.phase === 'gather';
  const called = gather && state === 'wait', names = waitingFor(rest, self), kind = inWords[rest.kind];
  const title = !called || rest.by === own?.name ? restTitle(rest.kind) : rest.by ? msg`${rest.by} предлагает ${kind}` : msg`Мастер предлагает ${kind}`;
  const note = state === 'out' ? outText(own ?? {}) ?? (gather || own?.byGm ? msg('Мастер решил отдыхать без вас.') : msg('Отдых начался без вас.'))
    : own?.byGm ? msg('Мастер отметил вас. Можно выбрать самому.') : undefined;
  return <section className="rest-page" data-part="rest-wait" data-kind={rest.kind} data-phase={rest.phase} data-state={state}>
    <IconButton className="rest-fold" label={putAside} onClick={onHide}><SystemSymbol id="system:chevron-down" size={24} /></IconButton>
    <div className="rest-scroll" data-scroll="">
      <Sign kind={rest.kind} />
      <h2>{title}</h2>
      {state === 'out' && <b className="rest-out">{msg('Без отдыха')}</b>}
      {note && <p className="rest-word">{note}</p>}
      <p className="rest-count" role="status">{restProgress(rest)}</p>
      <RestFaces rest={rest} images={images} />
      {!called && names && <p className="rest-left">{msg`Ждём: ${names}`}</p>}
    </div>
    <footer className="rest-acts">
      {notice && <SystemMessage as="p" role="alert">{notice}</SystemMessage>}
      {called && <>
        <Button data-part="rest-join" variant="primary" disabled={disabled} onClick={onJoin}>{msg('Отдыхаю')}</Button>
        <Button onClick={onHide}>{msg('Не сейчас')}</Button>
      </>}
      {gather && state === 'ready' && <>
        {own?.byGm && <Button data-part="rest-join" variant="primary" disabled={disabled} onClick={onJoin}>{msg('Выберу сам')}</Button>}
        <Button data-part="rest-leave" disabled={disabled} onClick={onLeave}>{msg('Передумал')}</Button>
      </>}
      {!gather && state === 'done' && onBack && <Button data-part="rest-back" disabled={disabled} onClick={onBack}>
        {own?.byGm ? msg('Выбрать самому') : msg('Вернуться к выбору')}</Button>}
      {state === 'out' && <Button onClick={onHide}>{msg('Закрыть')}</Button>}
    </footer>
  </section>;
}

/** What the rest has given to its owner. */
function RestOver({ rest, out, resource, epilogue, onClose }: {
  rest: Rest; out: boolean; resource?(id: string): string | undefined; epilogue?: string; onClose(): void;
}) {
  const { gains = [] } = rest;
  return <section className="rest-page" data-part="rest-over" data-kind={rest.kind}>
    <div className="rest-scroll" data-scroll="">
      <Sign kind={rest.kind} />
      <h2>{rest.kind === 'long' ? msg('Долгий отдых окончен') : msg('Короткий отдых окончен')}</h2>
      {out && <p className="rest-word">{msg('Вы остались без отдыха.')}</p>}
      {gains.length ? <ul className="rest-gains">{gains.map((gain, i) => <li key={i} data-gain={gain.what}>{gainText(gain, resource)}</li>)}</ul>
        : !out && !epilogue && <p className="rest-word">{msg('Ничего не изменилось.')}</p>}
      {epilogue && <p className="rest-word">{epilogue}</p>}
    </div>
    <footer className="rest-acts"><Button data-part="rest-next" variant="primary" onClick={onClose}>{msg('Дальше')}</Button></footer>
  </section>;
}

/** Why there has been no rest, told once on this phone. */
export function stopNews(rest: Rest, id: string): string | undefined {
  if (restSeen(id)) return;
  seeRest(id);
  return stopText(rest);
}

/** A rest from the invitation to its end, the same for a hero with a sheet and without one. Stands over
 * everything but a question of the table, and never over a fight. */
export function RestScreen({ view, images, send, disabled, notice, song, resource, epilogue, choice, onBack, say }: {
  view: View; images: Pictures; send: Send; disabled: boolean; notice?: string;
  /** What this bard adds for everybody during a short rest. */
  song?: HitDie;
  resource?(id: string): string | undefined;
  /** One more line under what the rest has given. */
  epilogue?: string;
  /** Hit dice and everything else chosen while resting. It lives on behind a folded screen, because it may
   * have to answer by itself. shown: it can open windows of its own. */
  choice(shown: boolean): ReactNode;
  onBack?(): void; say(text: string): void;
}) {
  const { rest, self } = view, own = rest?.heroes.find(hero => hero.id === self), folded = useFolded();
  // Two heroes can be open in one browser.
  const id = rest ? rest.id + ':' + self : '', seen = useSeen(id), off = rest?.phase === 'off';
  useEffect(() => {
    const news = off && stopNews(rest, id);
    if (news) say(news);
  }, [id, off]);
  if (!rest || !own || off || view.initiative || view.initiativeCall || view.muster) return null;

  const tell = (change: RestChange) => send({ type: 'rest', id: own.id, change });
  const choosing = rest.phase === 'rest' && own.state === 'ready';
  // The camp stays on its place from the invitation to the end. It is dark, so the page is dark in a light sheet too.
  const label = restTitle(rest.kind), screen = (close: () => void, content: ReactNode) =>
    <Layer className="play-screen rest-screen" aria-label={label} data-part="rest" data-phase={rest.phase} data-tone="dark" onClose={close}>
      <Camp rest={rest.kind} quiet={choosing} />
      {content}
    </Layer>;
  const asked = !!view.prompts?.some(prompt => prompt.to === self);
  if (rest.phase === 'over') {
    const close = () => seeRest(id);
    return seen || asked ? null : screen(close, <RestOver {...{ rest, resource, epilogue }} out={own.state === 'out'} onClose={close} />);
  }
  // New numbers of the hero open the choice again for a moment, and the phone answers by itself.
  const at = [id, rest.phase, rest.stale ? 'done' : own.state].join(':'), hide = () => foldRest(at);
  if (asked || folded === at) return <>
    {choosing && <div hidden>{choice(false)}</div>}
    {!asked && own.state !== 'out' && <Button className="rest-strip" data-part="rest-strip" data-state={own.state} onClick={() => foldRest()}>
      <SystemSymbol id={restSymbol[rest.kind]} size={20} />
      <span>{own.state === 'wait' ? msg`Ждут вас: ${inWords[rest.kind]}` : choosing ? msg`${label}: ваш выбор` : `${label}. ${restProgress(rest)}`}</span>
    </Button>}
  </>;
  return screen(hide, choosing ? <section className="rest-page" data-part="rest-choice" data-kind={rest.kind}>
    <header className="rest-head">
      <SystemSymbol id={restSymbol[rest.kind]} size={26} stroke={1.6} /><h2>{label}</h2><small role="status">{restProgress(rest)}</small>
      <IconButton label={putAside} onClick={hide}><SystemSymbol id="system:chevron-down" size={24} /></IconButton>
    </header>
    {notice && <SystemMessage as="p" role="alert" className="rest-alert">{notice}</SystemMessage>}
    <div className="rest-body" data-scroll="">{choice(true)}</div>
  </section> : <RestWait {...{ rest, images, disabled, notice }} self={own.id} onHide={hide} onBack={onBack}
    onJoin={() => tell({ kind: 'join', rest: rest.id, ...(rest.kind === 'short' && song && { song }) })}
    onLeave={() => tell({ kind: 'leave', rest: rest.id })} />);
}
