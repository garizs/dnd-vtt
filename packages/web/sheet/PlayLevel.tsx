import { derive, levelBegun, LevelUp, useStore, type Character, type CommitHero, type TableBridge } from '@garizs/sheet-host';
import { Button } from '@garizs/dnd-ui/Button';
import { Face } from '@garizs/dnd-ui/Face';
import { UiRoot } from '@garizs/dnd-ui/Root';
import { Layer } from '@garizs/dnd-ui/Sheet';
import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, type ReactNode } from 'react';
import type { View } from '../../shared/src/table/protocol.ts';
import { faceOf, type Pictures } from '../src/table/battle-model.ts';
import type { Send } from '../src/table/connection.ts';
import { heroOf } from '../src/table/hero-walk.ts';
import { msg } from '../src/table/i18n.ts';
import { useSeen } from '../src/table/rest-fold.ts';
import { uiLabels } from '../src/table/ui-labels.ts';
import '../src/table/rest.css';
import './play-level.css';

/* What this phone remembers: the player has seen this level and said «Позже». Only the window stays away, the mark does not. */
const key = 'sheet.level.later.v1';
let put: Record<string, number> | undefined;
function putOff(): Record<string, number> {
  if (put) return put;
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (saved && typeof saved === 'object') return put = saved as Record<string, number>;
  } catch { /* A private window remembers it as long as the page. */ }
  return put = {};
}
export const postponed = (hero: string): number | undefined => putOff()[hero];
export function postpone(hero: string, level?: number) {
  const { [hero]: _old, ...others } = putOff();
  put = level === undefined ? others : { ...others, [hero]: level };
  try { localStorage.setItem(key, JSON.stringify(put)); } catch { /* The same. */ }
}

/** Whether the word about a new level comes by itself. A closed map says nothing about the fight behind it, a question and
 * a rest go first. busy: something else that has to be over. */
export function askLevel({ view, later, busy }: { view: View; later?: number; busy: boolean }): boolean {
  const { sheet, rest } = view;
  if (busy || !sheet?.grow || sheet.grow <= sheet.level || sheet.grow === later) return false;
  if (view.initiative || view.initiativeCall || view.muster || view.curtain || view.paused || view.fogged) return false;
  return rest?.phase !== 'gather' && rest?.phase !== 'rest' && !view.prompts?.some(prompt => prompt.to === view.self);
}

/** What has become of the level allowed before. */
export function levelFate(before: number | undefined, sheet: Pick<NonNullable<View['sheet']>, 'level' | 'grow'>): 'taken' | 'revoked' | undefined {
  if (before === undefined) return;
  return sheet.level >= before ? 'taken' : sheet.grow === undefined ? 'revoked' : undefined;
}

type Steps = Pick<NonNullable<TableBridge['level']>, 'from' | 'to'>;
const Steps = ({ from, to }: Steps) => <><span>{from}</span><i><SystemSymbol id="system:arrow-right"/></i><b>{to}</b></>;

/** The mark by the portrait on the map between fights. */
export const LevelSign = ({ from, to, open }: NonNullable<TableBridge['level']>) => <Button className="play-later play-level-sign" data-part="level"
  aria-label={msg`Новый уровень ${from} → ${to}`} onClick={open}><SystemSymbol id="system:level-up" size={18} /><span>{from + ' → ' + to}</span></Button>;

/** «Уровень повышен!» over the whole screen. Closing it is «Позже». */
export function LevelNews({ face, from, to, onRaise, onLater }: Steps & { face?: ReactNode; onRaise(): void; onLater(): void }) {
  return <Layer className="play-screen rest-screen level-screen" aria-label={msg('Новый уровень')} data-part="level-news" data-tone="dark" onClose={onLater}>
    <section className="rest-page">
      <div className="rest-scroll" data-scroll="">
        <span className="level-face">{face}</span>
        <h2>{msg('Уровень повышен!')}</h2>
        <p className="level-steps" aria-label={msg`Был ${from}, стал ${to}`}><Steps from={from} to={to} /></p>
      </div>
      <footer className="rest-acts">
        <Button data-part="level-raise" variant="primary" onClick={onRaise}>{msg('Повысить')}</Button>
        <Button data-part="level-later" className="level-later" onClick={onLater}>{msg('Позже')}</Button>
      </footer>
    </section>
  </Layer>;
}

/** Tells the GM whether the player is choosing. The table forgets it in a while without this phone, so after a break it is
 * told again. Never an error for the player. */
function useChoosing(choosing: boolean, { id, asked, send, ready, view }: { id?: string; asked: boolean; send: Send; ready: boolean; view: View }) {
  /** What the table knows. undefined: the connection has been lost since. */
  // Opened anew in the middle of the choice, this page does not know what the one before it has said.
  const known = useRef<boolean | undefined>(asked ? undefined : false), asking = useRef(false), [turn, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!ready) {
      if (known.current) known.current = undefined;
      return;
    }
    if (!id || known.current === choosing || asking.current) return;
    asking.current = true;
    let timer: number | undefined;
    const done = (on: boolean | undefined) => {
      asking.current = false;
      known.current = on;
      again();
    };
    // Another command is on its way: it is asked again soon. Any other refusal is final: the leave itself has gone.
    send({ type: 'level', id, change: { kind: 'choosing', on: choosing } }, () => done(choosing), reason => {
      if (reason === 'busy') timer = window.setTimeout(() => done(known.current), 400);
      else done(reason === 'lost' ? undefined : choosing);
    });
    return () => {
      if (timer === undefined) return;
      window.clearTimeout(timer);
      asking.current = false;
    };
  }, [choosing, id, ready, view, turn]);
}

/** The new level on the phone. The GM allows it, the player goes through the usual window of the sheet, and only then the
 * hero grows. In a fight there is nothing of it on the screen, and what has been chosen waits.
 * view: the last one of the table, kept without a connection too. ready: the table answers. */
export function PlayLevel({ view, images, c, quiet, asks = false, ready, open, setOpen, commit, send }: {
  view: View; images: Pictures; c: Character; /** A fight or its last word. */ quiet: boolean; /** The file of the hero is asked about first. */ asks?: boolean; ready: boolean;
  open: boolean; setOpen(on: boolean): void; commit: CommitHero; send: Send;
}): ReactNode {
  const { sheet, rest, self } = view, me = heroOf(view), hero = sheet!.root ?? sheet!.characterId, { level, grow } = sheet!, given = !!grow && grow > level;
  const [, redraw] = useReducer((n: number) => n + 1, 0), before = useMemo(() => derive(c), [c]);
  // What the rest has given is read first.
  const read = useSeen(rest ? rest.id + ':' + self : ''), over = rest?.phase === 'over' && !read && rest.heroes.some(one => one.id === self);
  const news = !open && askLevel({ view, later: postponed(hero), busy: quiet || over || asks });

  /** The own level is on its way: the window closes by itself with the answer. */
  const sending = useRef(false);
  const raise: CommitHero = async mutate => {
    sending.current = true;
    try { return await commit(mutate); } finally { sending.current = false; }
  };
  // The page has been closed in the middle of the choice: the window comes back with it.
  useLayoutEffect(() => { if (given && !open && !asks && levelBegun(c)) setOpen(true); }, []);
  // «Бард · уровень 4» is no news in a fight or on the cells where the hero gets ready for it, and no truth when the GM has taken the level back.
  const gathering = !!view.muster || !!view.initiativeCall;
  useEffect(() => { useStore.getState().forgetNotice('level'); }, [quiet, gathering, level]);
  useChoosing(open && given && !quiet, { id: me?.id, asked: given, send, ready, view });
  const was = useRef<{ grow?: number; seen: boolean }>({ seen: false });
  useEffect(() => {
    // Taken back and given once more, the same level is news again.
    if (!given && postponed(hero) !== undefined) postpone(hero);
    if (quiet) return;
    const { grow: allowed, seen } = was.current, fate = given ? undefined : levelFate(allowed, { level });
    was.current = { grow: given ? grow : undefined, seen: open || news };
    if (given || !fate) return;
    if (open && !sending.current) setOpen(false);
    if (fate === 'revoked' && seen) useStore.getState().notify({ about: 'level', text: msg('Мастер отозвал новый уровень') });
  }, [given, grow, level, quiet, open, news, hero]);

  return <>
    {news && <UiRoot labels={uiLabels} style={{ display: 'contents' }}>
      <LevelNews from={level} to={grow!} onRaise={() => setOpen(true)} onLater={() => { postpone(hero, grow); redraw(); }}
        face={me && <Face {...faceOf(me, images)} side={undefined} size={132} />} />
    </UiRoot>}
    {/* The cards of a fight turn for a phone held sideways: the name and the buttons on the left, the choice on the right. */}
    {open && <UiRoot surface="play" style={{ display: 'contents' }}>
      <LevelUp c={c} before={before} commit={raise} hidden={quiet} onClose={() => { postpone(hero, grow); setOpen(false); }} />
    </UiRoot>}
  </>;
}
