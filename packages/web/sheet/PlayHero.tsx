import { PlayCard, type TableBridge, type TableCombatProps } from '@garizs/sheet-host';
import { Button } from '@garizs/dnd-ui/Button';
import { TableButton } from '@garizs/dnd-ui/Offline';
import type { Hand } from '@garizs/dnd-ui/play';
import { actionsOf } from '../../shared/src/table/actions.ts';
import { isProne } from '../../shared/src/table/effects.ts';
import type { Token, View } from '../../shared/src/table/protocol.ts';
import type { Send } from '../src/table/connection.ts';
import { saveDue } from '../src/table/battle-model.ts';
import { msg } from '../src/table/i18n.ts';
import { canChangeWay, waysOf } from '../src/table/movement-modes.ts';
import { SignalSettings } from '../src/table/PlayerSignals.tsx';
import { deathOf } from './play-events.ts';
import { marksOf } from './play-marks.ts';
import { PlayHabits } from './PlayDice.tsx';

/** The card of the hero: what is done rarely and the habits of this phone. */
export function PlayHero({ c, sheet, me, view, send, disabled, hand, level, onHand, onSave, onSheet, onClose }: TableCombatProps & {
  me: Token; view: View; send: Send; disabled: boolean; hand: Hand; /** The GM has given a new one. */ level?: TableBridge['level']; onHand(): void; /** The death save. */ onSave(): void; /** In a fight to the sheet. Between fights, when the sheet has a button of its own, to where the hit points and the marks are edited by hand. */ onSheet(): void; onClose(): void;
}) {
  const down = !!deathOf(view), { initiative } = view;
  const ways = !down && !me.away && me.movement && canChangeWay(view, me) ? waysOf(view, me) : [];
  const free = !!initiative && view.turn === me.id && !down && view.pendingMove?.id !== me.id;
  return <PlayCard c={c} sheet={sheet} info={{ hero: true }} onClose={onClose}>
    <div className="play-table-hero">
      {level && <Button variant="primary" data-part="level" onClick={() => { onClose(); level.open(); }}>{msg`Повысить уровень · ${level.from} → ${level.to}`}</Button>}
      {!down && saveDue(view, me) && <TableButton disabled={disabled} onClick={() => { onClose(); onSave(); }}>{msg('Спасбросок от смерти')}</TableButton>}
      <Button onClick={onSheet}>{initiative || view.muster ? msg('Открыть лист') : msg('Хиты и отметки')}</Button>
      <Button pressed={hand === 'left'} onClick={onHand}>{msg('Под левую руку')}</Button>
      {/* PHB 2014 p. 190. Free, in one's own turn. */}
      {free && !isProne(me) && <TableButton disabled={disabled} onClick={() => {
        send({ type: 'action', id: me.id, revision: actionsOf(me).revision, initiativeRevision: initiative.revision, change: { kind: 'prone' } });
        onClose();
      }}>{msg('Лечь')}</TableButton>}
      {ways.length > 1 && <div className="play-table-ways" role="group" data-part="way" aria-label={msg('Вид движения')}>{ways.map(({ mode, label, chosen, command }) =>
        <TableButton key={mode} data-id={mode} pressed={chosen} disabled={disabled} onClick={() => { if (!chosen) send(command); onClose(); }}>{label}</TableButton>)}</div>}
      {marksOf(view, me).map(({ key, label, hint, command }) => <TableButton key={key} data-part={'mark-' + key} disabled={disabled} title={hint} onClick={() => {
        send(command);
        onClose();
      }}>{label}</TableButton>)}
      <PlayHabits {...{ me, send, disabled }} />
      <SignalSettings />
    </div>
  </PlayCard>;
}
