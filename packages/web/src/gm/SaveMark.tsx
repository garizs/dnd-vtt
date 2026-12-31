import { Button } from '@garizs/dnd-ui/Button';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import type { SignId } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import type { View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { trial } from '../mode.ts';
import { usePrep } from '../prep/address.ts';
import { msg } from '../table/i18n.ts';
import { GmUi } from '../table/Ui.tsx';
import { OpenCopies } from '../table/OpenCopies.tsx';
import { act, clock, diskName, gameOf, readSaves, tellNote, useNote, wordsOf } from './saves.ts';
import { Saves } from './Saves.tsx';
import './saves.css';

type Restarted = NonNullable<View['restarted']>;
/* The mark moves between the screen of the table and the preparation, and the page remembers for both of them. */
let heard = sessionStorage.getItem('gm.restart') ?? '', kept: Restarted | undefined, asked = false, begun = sessionStorage.getItem('gm.fresh') !== null;
const lineTime = 8000;

type Part = { view: View; disabled: boolean; /** It stands in a window over the screen, and its lines stay in there: on the page they would be under the window. */ over?: boolean };

/** «Сохранено 21:43» in the corner of every screen of the GM, and the way to the list of saves.
 * The preparation covers the screen and has the mark of its own: only the upper one is there, so nothing is told or asked twice. */
export function SaveMark(part: Part): ReactNode {
  return trial || usePrep() && !part.over ? null : <Told {...part} />;
}
function Told({ view, disabled, over }: Part) {
  const { saved } = view, game = gameOf(view), [line, dismiss] = useRestarted(view.restarted), note = useNote(game), [started, start] = useState(begun);
  // Another campaign on the table closes the list of this one.
  const [opened, setOpen] = useState<{ game: string; at: 'list' | 'second' }>(), open = opened?.game === game ? opened.at : undefined, mark = useRef<HTMLButtonElement>(null);
  if (!saved && !line && !note) return null;
  const fresh = saved?.fresh && !started, low = (line: ReactNode) => over ? line : createPortal(line, document.body);
  // The window gives the focus back to whatever had it, and the question about the disk will be gone.
  function show(at: 'list' | 'second') { mark.current?.focus({ preventScroll: true }); setOpen({ game, at }); }
  function begin() {
    begun = true;
    sessionStorage.setItem('gm.fresh', '');
    start(true);
  }
  return <>
    <GmUi className="gm-save">
      {saved && <Mark ref={mark} saved={saved} open={!!open} onOpen={() => show('list')} />}
      {saved?.offer && !fresh && <DiskOffer key={game} game={game} n={saved.n} disabled={disabled} onOther={() => show('second')} />}
      {saved && open && <Saves key={game} view={view} disabled={disabled} at={open === 'second' ? open : undefined} onClose={() => setOpen(undefined)} />}
    </GmUi>
    {/* Last on the page: whatever the styles measure the line from has to stand before it. */}
    {line && low(<GmUi className="gm-save gm-save-low"><RestartLine restarted={line} onClose={dismiss} /></GmUi>)}
    {!line && note && low(<GmUi className="gm-save gm-save-low"><NoteLine note={note} onClose={() => tellNote('')} /></GmUi>)}
    {fresh && low(<GmUi className="gm-save gm-save-low"><FreshCard view={view} disabled={disabled} onNew={begin} /></GmUi>)}
  </>;
}

type Saved = NonNullable<View['saved']>;
function lookOf({ at, busy, returning, bad, note }: Saved): { state: string; sign: SignId; word: string; label?: string; hint?: string } {
  if (returning) return { state: 'returning', sign: 'undo', word: msg('Возвращаемся…') };
  if (bad || note) return { state: bad ? 'bad' : 'note', sign: 'alert', word: msg('Сохранение: нужна помощь'), hint: bad || note };
  if (busy) return { state: 'busy', sign: 'clock', word: msg('Сохраняем…') };
  return at === undefined ? { state: 'wait', sign: 'clock', word: msg('Сохраняется') } : { state: 'ok', sign: 'check', word: clock(at), label: msg`Сохранено ${clock(at)}` };
}

function Mark({ saved, open, onOpen, ref }: { saved: Saved; open: boolean; onOpen(): void; ref: Ref<HTMLButtonElement> }) {
  const { state, sign, word, label, hint } = lookOf(saved);
  return <ToolButton ref={ref} className="gm-save-mark" data-testid={testId('saves-open')} data-state={state} aria-haspopup="dialog" expanded={open}
    sign={sign} signSize={16} label={label} hint={hint ?? msg('Каждое действие уже на диске')} onClick={onOpen}><span>{word}</span></ToolButton>;
}

/** Once: whoever has answered or gone to choose a folder is not asked again. */
function DiskOffer({ game, n, disabled, onOther }: { game: string; n: number; disabled: boolean; onOther(): void }) {
  const [disk, setDisk] = useState<string>(), [over, end] = useState(asked), [busy, work] = useState(false), [error, fail] = useState('');
  useEffect(() => {
    if (over || disk) return;
    const cancel = new AbortController();
    // Without a disk to name there is no question. The next copy asks again.
    readSaves(game, cancel.signal).then(({ disks }) => { if (!cancel.signal.aborted) setDisk(disks[0]?.path); }, () => {});
    return () => cancel.abort();
  }, [game, n, over, disk]);
  if (over || !disk) return null;
  const finish = () => { asked = true; end(true); };
  function answer(path: string | null) {
    if (busy) return;
    work(true); fail('');
    act({ game, kind: 'second', path }).then(finish, error => { work(false); fail(wordsOf(error)); });
  }
  return <OfferLine disk={disk} disabled={disabled || busy} error={error} onAnswer={answer} onOther={() => { finish(); onOther(); }} onLater={finish} />;
}

/** It lies over the map, so it can be put off without an answer. */
export function OfferLine({ disk, disabled, error, onAnswer, onOther, onLater }: { disk: string; disabled: boolean; error?: string; onAnswer(path: string | null): void; onOther(): void; onLater(): void }): ReactNode {
  return <section className="gm-save-offer" data-testid={testId('saves-offer')} aria-label={msg('Вторая папка')}>
    <p role="status">{msg`Хранить копии ещё и на диске ${diskName(disk)}? Сломается этот диск — кампания останется`}</p>
    <small>{msg('Туда попадут герои и заметки игроков')}</small>
    {error && <p className="gm-saves-error" role="alert">{error}</p>}
    <ToolButton className="gm-save-later" sign="close" signSize={18} hint={msg('Спросить в другой раз')} onClick={onLater} />
    <div>
      <Button variant="primary" data-id="yes" disabled={disabled} onClick={() => onAnswer(disk)}>{msg('Да')}</Button>
      <Button data-id="other" disabled={disabled} onClick={onOther}>{msg('Другая папка')}</Button>
      <Button data-id="no" disabled={disabled} onClick={() => onAnswer(null)}>{msg('Не нужно')}</Button>
    </div>
  </section>;
}

/** The same restart is told once. A skipped action stays until the GM closes it, even when the server has already forgotten it. */
function useRestarted(now: Restarted | undefined): [line: Restarted | undefined, dismiss: () => void] {
  const [line, show] = useState(kept), at = now?.at, skipped = now?.skipped;
  useEffect(() => {
    const key = at + ':' + (skipped ?? '');
    if (at === undefined || key === heard) return;
    heard = key;
    const next = { at, ...skipped && { skipped } };
    // An ordinary restart does not push away what is still unread.
    if (skipped) kept = next;
    show(kept ?? next);
  }, [at, skipped]);
  useEffect(() => {
    if (!line || line.skipped) return;
    const timer = window.setTimeout(() => show(undefined), lineTime);
    return () => clearTimeout(timer);
  }, [line]);
  return [line, () => {
    // The server names a skipped action for ten minutes more, and a reloaded page must not tell it again.
    if (heard) sessionStorage.setItem('gm.restart', heard);
    kept = undefined; show(undefined);
  }];
}

export function RestartLine({ restarted: { skipped }, onClose }: { restarted: Restarted; onClose(): void }): ReactNode {
  return <p className="gm-save-line" role="status" data-part="restarted">
    <span>{skipped ? msg`Действие роняет стол, поэтому пропущено: ${skipped}` : msg('Стол перезапустился, всё на месте')}</span>
    {skipped && <ToolButton sign="close" hint={msg('Закрыть')} onClick={onClose} />}
  </p>;
}

/** What the campaign on the table has come without. */
export function NoteLine({ note, onClose }: { note: string; onClose(): void }): ReactNode {
  return <p className="gm-save-line" role="status" data-part="opened"><span>{note}</span><ToolButton sign="close" hint={msg('Закрыть')} onClick={onClose} /></p>;
}

/** The first screen of an empty program. The first action takes it away, and so does the answer. */
export function FreshCard({ view, disabled, onNew }: { view: View; disabled: boolean; onNew(): void }): ReactNode {
  return <section className="gm-save-fresh" data-part="fresh" aria-label={msg('Кампания с другого компьютера')}>
    <p>{msg('Кампания уже есть на другом компьютере? Откройте папку с копиями')}</p>
    <OpenCopies view={view} disabled={disabled} onOpened={() => {}} />
    <Button data-id="new" onClick={onNew}>{msg('Начать новую')}</Button>
  </section>;
}
