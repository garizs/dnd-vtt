import { Button } from '@garizs/dnd-ui/Button';
import { TextField } from '@garizs/dnd-ui/Fields';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import { dayOf, type FoundCampaign, type Passed, type SaveAnswer } from '@vtt/shared/table/saves.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { act, gameOf, heroesOf, momentWord, placeOf, tellNote, wordsOf } from '../gm/saves.ts';
import { msg } from './i18n.ts';
import '../gm/saves.css';

/** The campaigns in a folder with copies, from another computer or from the second folder of this one. Lives inside GmUi. */
export function OpenCopies({ view, disabled, onOpened, focus }: { view: View; disabled: boolean; onOpened(): void; focus?: boolean }): ReactNode {
  const game = gameOf(view), [path, setPath] = useState(''), [{ found, unread }, setAnswer] = useState<SaveAnswer>({});
  const [busy, work] = useState<string>(), [error, fail] = useState('');
  const running = useRef(false), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  /** key names the button that waits. */
  async function once(key: string, run: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    work(key); fail('');
    // The card may go as soon as the campaign is in the list, and the refusal still has to be read.
    try { await run(); } catch (error) { if (here.current) fail(wordsOf(error)); else tellNote(wordsOf(error)); }
    finally { running.current = false; work(undefined); }
  }
  const find = () => once('find', async () => {
    // What was there before must not pass for what is in the other folder.
    setAnswer({});
    setAnswer(await act({ game, kind: 'find', path: path.trim() }));
  });
  const open = ({ id, path }: FoundCampaign) => once(path + id, async () => {
    await act({ game, kind: 'apart', id, path });
    onOpened();
  });
  const off = disabled || !!view.saved?.returning || !!busy;
  return <div className="gm-copies">
    <form className="gm-copies-find" onSubmit={event => { event.preventDefault(); if (path.trim() && !off) void find(); }}>
      <TextField label={msg('Папка с копиями')} data-testid={testId('campaign-folder')} autoComplete="off" spellCheck={false} maxLength={1024} autoFocus={focus}
        help={msg('Полный путь к папке, выбранной для копий, или к «DndVtt-автокопии» в ней')} value={path} onValueChange={setPath} />
      <Button type="submit" variant="primary" disabled={off || !path.trim()} pending={busy === 'find'}>{msg('Найти')}</Button>
    </form>
    {error && <p className="gm-saves-error" role="alert">{error}</p>}
    {found && <FoundList found={found} today={dayOf(Date.now())} busy={busy} off={off} onOpen={open} />}
    {unread && <p className="gm-copies-unread">{unread}</p>}
    {busy && <p className="gm-copies-wait" role="status">{busy === 'find' ? msg('Ищем копии…') : msg('Открываем кампанию. С большими картами это до нескольких минут…')}</p>}
  </div>;
}

const passedWord: Record<Passed, string> = {
  last: msg('Последняя копия повреждена, это предыдущая'),
  some: msg('Одна из копий в папке повреждена, это последняя целая'),
  newer: msg('В папке есть копии более новой версии программы. Чтобы открыть их, запустите новую версию'),
};
export function FoundList({ found, today, busy, off, onOpen }: {
  found: readonly FoundCampaign[]; today: string; busy?: string; off: boolean; onOpen(campaign: FoundCampaign): void;
}): ReactNode {
  return <ul role="list" aria-label={msg('Найденные кампании')}>{found.map(campaign => {
    const { path, id, name, at, about, count, passed } = campaign, heroes = heroesOf(campaign);
    return <li key={path + id}>
      <div>
        <b>{name}</b>
        <small>{momentWord(at, today)}{about?.scene && ' · ' + placeOf(about)}</small>
        {passed?.map(why => <small key={why} data-tone="note">{passedWord[why]}</small>)}
        {heroes && <small>{heroes}</small>}
        {/* Folders are called by numbers there: they tell something only about two of one name. */}
        <small>{msg`Копий: ${count}`}{found.some(one => one !== campaign && one.name === name) && ' · ' + path}</small>
      </div>
      <Button data-testid={testId('campaign-found')} data-id={id} aria-label={msg`Открыть: ${name}`} disabled={off} pending={busy === path + id} onClick={() => onOpen(campaign)}>{msg('Открыть')}</Button>
    </li>;
  })}</ul>;
}
