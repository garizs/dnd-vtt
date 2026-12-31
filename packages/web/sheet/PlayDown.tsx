import type { FieldFx, Hand } from '@garizs/dnd-ui/play';
import { DownPanel } from '@garizs/dnd-ui/Moments';
import { DiceRow, prefersReducedMotion, RollSum } from '@garizs/dnd-ui/RolledDice';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Token } from '../../shared/src/table/protocol.ts';
import type { Send } from '../src/table/connection.ts';
import type { deathOf } from './play-events.ts';
import { ownMode } from './PlayDice.tsx';

/** How long the die that has brought the hero back is told over the figure, and when a die has landed that nobody draws. */
const risenMs = 4500, landing = 900;
const throwOf = (id: string, revision: number) => ['death', id, revision].join('/');
/** total: with everything added to the face, when that is another number. */
export type Fall = { faces: { d: 20; v: number }[]; total?: number; animate: boolean; onLanded(): void };

/** The last death save. The table throws it and sends the face, the marks and what has become of the hero. flying: the name of
 * the throw until its die has stopped, nothing of what it has decided is shown before. signs: for a hero without the panel,
 * who is back on their feet or has not fallen at zero, the map tells of the die. */
export function useDeathRoll(token: Token): { fall?: Fall; signs?: FieldFx[]; flying?: string } {
  const { id, deathRoll, deathTotal: total, health, healthRevision = 0 } = token;
  const mode = ownMode(token);
  const first = useRef(healthRevision), [landed, land] = useState(healthRevision), [old, age] = useState(healthRevision);
  // One array for one throw: the dice roll again for a new one.
  const faces = useMemo((): Fall['faces'] | undefined => deathRoll === undefined ? undefined : [{ d: 20, v: deathRoll }], [deathRoll, healthRevision]);
  // A screen opened later shows the die where it lies.
  const thrown = !!faces && healthRevision !== first.current, recent = thrown && old !== healthRevision;
  const name = throwOf(id, healthRevision), animate = thrown && landed !== healthRevision && !mode && !prefersReducedMotion();
  useEffect(() => {
    if (!recent) return;
    // The panel with the die may be covered by a question.
    const timers = [window.setTimeout(() => land(healthRevision), landing), window.setTimeout(() => age(healthRevision), risenMs)];
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, [recent, healthRevision]);
  if (!faces) return {};
  const up = health?.current;
  // The die that has raised the hero has been seen on the panel, so only its face is left.
  const signs: FieldFx[] = up ? [{ id: name + '/face', kind: 'stamp', text: String(deathRoll), good: true }, { id: name + '/up', kind: 'number', tone: 'heal', amount: up }]
    : [{ id: name, kind: 'dice', faces, total }];
  return {
    fall: { faces, total, animate, onLanded: () => land(healthRevision) }, ...(animate && { flying: name }),
    ...(recent && !(up && animate) && { signs }),
  };
}
/** Кость умирающего проходит через тот же вопрос, что и остальные спасброски.
 * Повторное нажатие до следующего изменения здоровья не даёт второй попытки. */
export function useLifeSave({ id, healthRevision: revision = 0 }: Token, send: Send, disabled: boolean) {
  const sent = useRef(-1);
  return () => {
    if (disabled || sent.current === revision) return;
    send({ type: 'health', id, revision, change: { kind: 'deathSave' } }, () => { sent.current = revision; });
  };
}

/** Zero hit points: one decision and two scales. onRoll is absent while there is nothing to throw for. */
export function PlayDown({ death, fall, hero, hand, onRoll }: {
  death: NonNullable<ReturnType<typeof deathOf>>; fall?: Fall; hero: { name: string; art?: string; image?: string; color: string }; hand: Hand; onRoll(): void;
}) {
  const { state, ok, fail } = death, face = fall?.faces[0]?.v;
  return <>
    <DownPanel {...hero} ok={ok} fail={fail} fate={state === 'dead' || state === 'stable' ? state : 'down'} hand={hand} onRoll={state === 'roll' && !fall?.animate ? onRoll : undefined} />
    {fall && <span className="play-table-fall" data-part="death-roll"><DiceRow faces={fall.faces} animate={fall.animate} onLanded={fall.onLanded} />
      {face !== undefined && <RollSum face={face} total={fall.total} rolling={fall.animate} />}</span>}
  </>;
}
