import { RollPlate } from '@garizs/dnd-ui/Aim';
import { Toast } from '@garizs/dnd-ui/Arc';
import { UiRoot } from '@garizs/dnd-ui/Root';
import { StudyPanel } from '@garizs/dnd-ui/Study';
import { useState } from 'react';
import { actionsOf } from '../../shared/src/table/actions.ts';
import type { StudyWay } from '../../shared/src/table/field.ts';
import type { Token, View } from '../../shared/src/table/protocol.ts';
import type { Pictures } from '../src/table/battle-model.ts';
import type { Send } from '../src/table/connection.ts';
import { combatFeed } from '../src/table/DisplayFeed.ts';
import { heroOf } from '../src/table/hero-walk.ts';
import { msg } from '../src/table/i18n.ts';
import { uiLabels } from '../src/table/ui-labels.ts';
import type { News } from './play-feed.ts';
import { rollWaits, studyBlocked, studyOf } from './study.ts';

/** A roll made a moment before the window was opened still glows in it. */
const lately = 2000;
/** Whether the plate is about a study: it is shown in the window, which covers the usual place of the plate. */
export const studied = ({ plated }: Pick<News, 'plated'>) => !!plated?.results.some(row => row.opened);

/** What a tap on an enemy or on its portrait opens. spent: the action of the hero is gone. note: what the screen below says now, onNote: where a tap on it leads.
 * onWaiting: takes up the roll that has been put away. */
export function PlayLook({ view, images, token, send, disabled, offline, spent, news, note, onNote, onWaiting, onClose }: {
  view: View; images: Pictures; token: Token; send: Send; disabled: boolean; offline?: boolean; spent: boolean; news: News; note?: string | null; onNote?(): void; onWaiting(): void; onClose(): void;
}) {
  const [since] = useState(() => Date.now() - lately), me = heroOf(view), look = studyOf(news.told, news.told.tokens.find(t => t.id === token.id) ?? token, images);
  if (!look || !me) return null;
  const { events, received } = combatFeed(view), { roll, rolling } = news, plate = studied(news) ? roll : undefined, word = plate?.landed && plate.roll.verdict;
  // What the dice in the air have opened is not told yet.
  const last = rolling ? undefined : events.findLast(event => !event.undone && (received.get(event.id) ?? 0) >= since && event.results.some(row => row.id === token.id && row.opened));
  const blocked = offline ? msg('Нет связи') : studyBlocked(view, me, spent);
  return <UiRoot labels={uiLabels} surface="play" data-tone="dark" style={{ display: 'contents' }}>
    <StudyPanel {...look} blocked={blocked} onBlocked={blocked === rollWaits ? onWaiting : undefined} fresh={last?.results.find(row => row.id === token.id)?.opened} onClose={onClose}
      onRoll={way => { if (!disabled) send({ type: 'study', id: me.id, target: token.id, way: way as StudyWay, revision: actionsOf(me).revision, initiativeRevision: view.initiative?.revision ?? null }); }}
      outcome={<>{plate && <RollPlate corner {...plate} chosen={word ? { label: word } : undefined} />}<Toast text={note ?? null} onTap={onNote} /></>} />
  </UiRoot>;
}
