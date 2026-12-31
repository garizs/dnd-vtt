import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import { Face } from '@garizs/dnd-ui/table/base';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { tvRow } from '@garizs/dnd-ui/table/TvParts';
import type { CSSProperties, ReactNode } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { Pictures } from '../table/battle-model.ts';
import { Camp } from '../table/Camp.tsx';
import { useEnding } from '../table/Ending.tsx';
import { msg } from '../table/i18n.ts';
import { restFaces } from '../table/rest-model.ts';
import { restNames, restOpen, useRestEnd } from '../table/rest-show.ts';
import { GmUi } from '../table/Ui.tsx';
import './tv-rest.css';

const lasts = 5000;

/** The rest of the group on the shared screen: a camp instead of the map. A fight and the word at its end come first. */
export function TvRest({ view, images }: { view: View; images: Pictures }): ReactNode {
  const { rest } = view, busy = !!(useEnding(view) || view.initiative || view.initiativeCall || view.muster), fresh = useRestEnd(rest, lasts, busy);
  if (!rest || busy) return null;
  // Nothing is said about a rest that has not taken place.
  return restOpen(rest) || (fresh && rest.phase === 'over') ? <RestScreen rest={rest} images={images} /> : null;
}

/** The heroes stand as wide and have names as large as before a fight. */
export function rowOf(heroes: readonly { name: string }[]) {
  const { count, cell, name } = tvRow(heroes.map(hero => hero.name));
  return { '--tv-heroes': count, '--tv-cell': cell, '--tv-name': name } as CSSProperties;
}

/** Who has agreed, then who has finished, then how much time has passed. Numbers and reasons never come here. */
export function RestScreen({ rest, images }: { rest: NonNullable<View['rest']>; images: Pictures }) {
  const { kind, phase, heroes } = rest, gather = phase === 'gather';
  const title = phase === 'over' ? kind === 'long' ? msg('Прошло 8 часов') : msg('Прошёл 1 час') : gather ? restNames[kind] : msg('Группа отдыхает');
  return <GmUi screen="tv" className="tv-rest" data-part="rest" data-phase={phase}>
    <Camp rest={kind} frame="wide" />
    <section>
      <span className="tv-rest-sign"><SystemSymbol id={kind === 'long' ? 'system:moon' : 'system:coffee'} /></span>
      <h1 role="status">{title}</h1>
      {restOpen(rest) && <>
        <ul role="list" style={rowOf(heroes)}>
          {restFaces(rest, images).map(({ state, name, ...face }) => {
            const done = state === 'done' || (gather && state === 'ready');
            return <li key={face.id} data-id={face.id} data-state={state} data-done={done || undefined}>
              <span className="tv-rest-face"><Face unit={{ ...face, name }} size={116} />{done && <i><Sign id="check" stroke={3} /></i>}</span>
              <b>{name}</b>
              {state === 'out' && <small>{msg('без отдыха')}</small>}
            </li>;
          })}
        </ul>
      </>}
    </section>
  </GmUi>;
}
