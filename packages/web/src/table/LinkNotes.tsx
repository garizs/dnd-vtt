import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { msg } from './i18n.ts';
import { linkNews, type Known, type LinkNews } from './links.ts';
import './link-notes.css';

const lasts = 8000, most = 3;
type Note = LinkNews & { key: number; until: number };

/** Whose phone has just gone or come back, over the screen of the GM and of the TV. The server sends no moment of it,
 * so a line is counted from the time this page has seen the change. */
export function LinkNotes({ view: { links }, tv }: { view: View; tv?: boolean }): ReactNode {
  const known = useRef<Known>(undefined), count = useRef(0), [notes, show] = useState<readonly Note[]>([]);
  useEffect(() => {
    const seen = linkNews(known.current, links), until = Date.now() + lasts;
    known.current = seen.known;
    if (!seen.news.length) return;
    const fresh = seen.news.map(news => ({ ...news, until, key: ++count.current }));
    show(now => [...now, ...fresh].slice(-most));
  }, [links]);
  const until = notes[0]?.until;
  useEffect(() => {
    if (until === undefined) return;
    const timer = window.setTimeout(() => show(now => now.filter(note => note.until > Date.now())), Math.max(0, until - Date.now()) + 20);
    return () => window.clearTimeout(timer);
  }, [until]);
  // The place is always there, otherwise a screen reader would miss the first line.
  return <div className="link-notes" data-ui="" data-tv={tv || undefined} role="status" data-testid={testId('link-notes')}>
    {links && notes.map(({ key, id, name, on }) => <p key={key} data-testid={testId('link-note')} data-id={id} data-on={on}>
      <Sign id={on ? 'check' : 'offline'} />{on ? msg`${name} снова с нами` : msg`${name}: нет связи`}</p>)}
  </div>;
}
