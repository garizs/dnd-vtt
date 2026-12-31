import { planD20 } from '@garizs/dnd-core/plan';
import { exhaustionDisadvantage } from '@garizs/dnd-core/character';
import { combineRollMode } from '@garizs/dnd-core/dice';
import { AimPanel } from '@garizs/dnd-ui/Aim';
import { CornerActions } from '@garizs/dnd-ui/Arc';
import { InitiativeWait } from '@garizs/dnd-ui/Moments';
import type { Hand } from '@garizs/dnd-ui/play';
import { PlaceHint } from '@garizs/dnd-ui/Prompt';
import { RolledDie } from '@garizs/dnd-ui/RolledDice';
import { Stepper } from '@garizs/dnd-ui/table/controls';
import { useState } from 'react';
import { guestBonus, type InitiativeResult } from '../../../shared/src/table/collection.ts';
import type { Bad } from '../../../shared/src/table/field.ts';
import { reasons, type RollMode } from '../../../shared/src/table/dice.ts';
import { conditionsOf } from '../../../shared/src/table/movement-speed.ts';
import type { Command, Token, View } from '../../../shared/src/table/protocol.ts';
import { ownMode, PlayDice } from '../../sheet/PlayDice.tsx';
import type { Send } from './connection.ts';
import { msg } from './i18n.ts';
import { ownSeat } from './muster.ts';
import './muster-seat.css';

const signed = (n: number) => (n < 0 ? '−' : '+') + Math.abs(n);
const ways = ['normal', 'advantage', 'disadvantage'] as const;

/** The face that counted. A total written by hand has none. */
export const countedFace = ({ faces, mode }: InitiativeResult) =>
  faces?.length ? mode === 'disadvantage' ? Math.min(...faces) : Math.max(...faces) : undefined;

/** PHB 2014 p. 291. Exhaustion hampers ability checks from its first level, and initiative is one. */
const hampered = (token?: Token) => !!token && exhaustionDisadvantage('check', conditionsOf(token)?.exhaustion);

/** Before the fight, on the phone: a place on the map, then the initiative, then the others are awaited. */
export function MusterSeat({ view, send, disabled, bad, hand = 'right' }: {
  view: View; send: Send; disabled: boolean; hand?: Hand; /** Why the own dice have not been taken. */ bad?: Bad;
}) {
  const [chosen, choose] = useState<RollMode>('normal'), [bonus, setBonus] = useState(0), [open, show] = useState(false);
  const seat = ownSeat(view), { muster, initiativeCall: call } = view;
  if (!seat || !muster) return null;
  const { id, state, total } = seat;
  if (state === 'place') return <>
    <PlaceHint text={msg('Где встанете?')} />
    <CornerActions hand={hand} main={{ art: 'die:D20', label: msg('Выберите место'), disabled: true, onTap: () => {} }} />
  </>;
  if (state === 'ready') {
    const own = call?.entries[id], face = own && countedFace(own);
    const wait = muster.heroes.some(hero => hero.state !== 'ready') ? msg('Ждём остальных') : msg('Бой начинает мастер');
    return <>
      <section className="play-check play-muster-total" data-part="initiative" aria-label={msg('Инициатива')}>
        <small>{msg('Инициатива')}</small>
        {total !== undefined && <h2>{face !== undefined && <RolledDie face={{ d: 20, v: face }} />}{total}</h2>}
        <small aria-hidden="true">{wait}</small>
      </section>
      <InitiativeWait hand={hand} text={wait} />
    </>;
  }
  const me = view.tokens.find(t => t.id === id), own = ownMode(me), known = call?.bonuses[id], preset = call?.modes?.[id], weak = preset === undefined ? hampered(me) : preset === 'disadvantage';
  const mode = combineRollMode(chosen, preset === 'advantage', weak), why = preset !== undefined ? reasons(call?.whys?.[id] ?? []) : hampered(me) ? [{ mode: 'disadvantage' as const, text: msg('Истощение') }] : undefined;
  const roll = (dice: Extract<Command, { type: 'initiativeRoll' }>['roll']) => send({ type: 'initiativeRoll', call: muster.call, id, previous: null,
    roll: { ...dice, ...(known === undefined && { bonus }) } });
  const byTable = () => roll({ kind: 'digital', mode });
  return <>
    {known === undefined && <section className="play-check play-muster-bonus" data-part="bonus">
      <small>{msg('Бонус')}</small>
      <Stepper label={msg('Бонус')} value={bonus} min={-guestBonus} max={guestBonus} show={signed(bonus)} disabled={disabled} onChange={setBonus} />
    </section>}
    <AimPanel title={msg('Инициатива')} hand={hand} facts={known === undefined ? undefined : [signed(known)]}
      roll={{ value: chosen, mode, why, ways, onPick: one => choose(one as RollMode) }} />
    <CornerActions hand={hand} main={{ art: 'die:D20', label: msg('Бросить инициативу'), disabled,
      onTap: () => { if (own) show(true); else byTable(); } }} />
    {own && <PlayDice plan={planD20({ kind: 'initiative', label: msg('Инициатива'), mode, bonus: known ?? bonus })} mode={own} art="die:D20" open={open} pending={disabled} bad={bad}
      onRoll={input => roll({ kind: 'hand', input, mode })} onTable={byTable} onClose={() => show(false)} />}
  </>;
}
