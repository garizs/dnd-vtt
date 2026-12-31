import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import { Face } from '@garizs/dnd-ui/table/base';
import { useEffect, useReducer, type ReactNode } from 'react';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import { faceOf, type Pictures } from '../table/battle-model.ts';
import { useEnding } from '../table/Ending.tsx';
import { msg } from '../table/i18n.ts';
import { GmUi } from '../table/Ui.tsx';
import { rowOf } from './TvRest.tsx';
import './tv-level.css';

type Leveled = NonNullable<View['leveled']>;
/** As long as the server keeps it: the word over the end of a fight comes first. */
const patience = 12_000, lasts = 4000;
/** The clock of the TV may differ from the one of the host, so everything is counted from the moment this page has heard
 * of it. shown: when the portraits have come out, 0 while they wait. One for the page: the same news is never told twice. */
let last: { news?: Leveled; heard: number; shown: number } = { heard: 0, shown: 0 };

/** Whom to show now. busy: something more important is on the screen. */
export function useLeveled({ leveled }: Pick<View, 'leveled'>, busy: boolean): Leveled | undefined {
  const [, again] = useReducer((n: number) => n + 1, 0), now = Date.now();
  if (leveled && leveled.id !== last.news?.id) last = { news: leveled, heard: now, shown: 0 };
  if (last.news && !last.shown && !busy && now < last.heard + patience) last.shown = now;
  // Interrupted, they do not come back.
  if (last.shown && busy) last.shown = -Infinity;
  const { news, shown } = last, until = shown + lasts, on = !!shown && until > now;
  useEffect(() => {
    if (!on) return;
    const timer = window.setTimeout(again, until - Date.now() + 20);
    return () => window.clearTimeout(timer);
  }, [on, until]);
  return on ? news : undefined;
}

/** The portraits of the heroes with a new level flash over the map or over the camp. */
export function TvLevel({ view, images }: { view: View; images: Pictures }): ReactNode {
  const busy = !!(useEnding(view) || view.initiative || view.initiativeCall || view.muster), news = useLeveled(view, busy);
  return news ? <LevelScreen heroes={news.heroes} images={images} /> : null;
}

export function LevelScreen({ heroes, images }: { heroes: Leveled['heroes']; images: Pictures }) {
  return <GmUi screen="tv" className="tv-level" data-part="level">
    <section role="status">
      <h1>{msg('Новый уровень')}</h1>
      <ul role="list" style={rowOf(heroes)}>
        {heroes.map(({ from, to, ...hero }) => <li key={hero.id} data-id={hero.id}>
          <span className="tv-level-face"><Face unit={{ ...faceOf({ ...hero, kind: 'hero', x: 0, y: 0 } as Token, images), side: undefined }} size={132} /></span>
          <b>{hero.name}</b>
          <strong>{from} <i><SystemSymbol id="system:arrow-right"/></i> {to}</strong>
        </li>)}
      </ul>
    </section>
  </GmUi>;
}
