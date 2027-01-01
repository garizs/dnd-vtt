import { useEffect, useReducer } from 'react';
import type { Verdict, View } from '../../../shared/src/table/protocol.ts';
import { msg } from './i18n.ts';
import './ending.css';

const words: Record<Verdict, string> = { victory: msg('Победа'), defeat: msg('Поражение') };
/** As long as the server keeps it. */
const lasts = 8000;
/** The clock of a phone may differ from the one of the host, so the word is counted from the moment this page
 * has heard it. Every part of the page takes the same moment. */
let last = { id: '', until: 0 };

/** The word over the end of a fight, while it lasts. */
export function useEnding(view?: Pick<View, 'ending'>): string | undefined {
  const ending = view?.ending, [, again] = useReducer((n: number) => n + 1, 0);
  if (ending && ending.id !== last.id) last = { id: ending.id, until: Date.now() + lasts };
  const until = ending ? last.until : 0, on = until > Date.now();
  useEffect(() => {
    if (!on) return;
    const timer = window.setTimeout(again, until - Date.now() + 20);
    return () => window.clearTimeout(timer);
  }, [on, until]);
  return on ? words[ending!.verdict] : undefined;
}

/** Lies over the screen of a phone and lets every press through. small: a plate that leaves the map of the GM in sight. */
export function EndingWord({ word, small }: { word?: string; small?: boolean }) {
  return word ? <p className="fight-word" data-ui="" data-part="ending" data-small={small || undefined} role="status"><b>{word}</b></p> : null;
}
