import { FreePad } from '@garizs/dnd-ui/Moments';
import { EndTurnButton } from '@garizs/dnd-ui/Arc';
import type { ActionTile, Hand, Question } from '@garizs/dnd-ui/play';
import type { PlayMode } from '@garizs/dnd-ui/PlayBattle';
import type { ReactNode } from 'react';
import type { Token, View } from '../../shared/src/table/protocol.ts';
import { goAnswer } from '../src/table/hero-walk.ts';
import { msg } from '../src/table/i18n.ts';
import { isRuled, ruledWord, waitText } from '../src/table/links.ts';
import type { deathOf } from './play-events.ts';
import { PlayDown, type Fall } from './PlayDown.tsx';
export type Moment = {
  view: View; me: Token; disabled: boolean; hand: Hand;
  question?: PlayMode;
  /** The gathering before the fight, ready to be shown. */
  muster?: ReactNode;
  down?: { death: NonNullable<ReturnType<typeof deathOf>>; fall?: Fall; hero: { name: string; art: string; image?: string; color: string }; onRoll(): void; /** A hero who has nothing left to do here: the player goes to the sheet, and a new hero comes from there. */ onSheet?(): void };
  /** What may follow the hero's own hit. */
  reactions: readonly ActionTile[];
  choosing?: PlayMode;
  /** The way chosen is risky or burning and waits for a word. */
  way?: { question: Question; onAnswer(go: boolean): void };
  /** There is no fight: the hero walks by a touch. acting: the arc is open. onSheet, onItems: pages of the sheet. */
  calm?: { acting: boolean; onActs(open: boolean): void; onSheet(): void; onItems?(): void; onCheck?(): void; /** Only where the hero can hide. */ onHide?(): void };
  /** The action and the bonus action are spent. */
  ready: boolean;
  onEndTurn(): void;
};

/** What the screen is busy with. The first that is happening wins, a question of the table goes before all. */
export function modeOf({ view, me, disabled, hand, question, muster, down, reactions, choosing, way, calm, ready, onEndTurn }: Moment): PlayMode {
  const mine = !!view.initiative && view.turn === me.id;
  if (question) return question;
  if (view.waitingForGM) return { kind: 'wait', text: msg('Ждём мастера') };
  if (view.waitingFor?.length) return { kind: 'wait', text: waitText({ waitingFor: view.waitingFor }) };
  if (muster) return { kind: 'custom', content: muster };
  if (isRuled(view, me)) return { kind: 'wait', text: ruledWord };
  // What can be done right now goes before everything it may change.
  if (down) return { kind: 'custom', content: <>
    <PlayDown {...down} hand={hand} />
    {!mine && down.onSheet && (down.death.state === 'dead' || down.death.state === 'stable') && <FreePad hand={hand} onSheet={down.onSheet} />}
    {mine && <EndTurnButton ready={down.death.state !== 'roll'} disabled={disabled} hand={hand} onTap={onEndTurn} />}
  </> };
  if (view.hold?.length) return { kind: 'wait', text: waitText(view) };
  // In somebody else's turn only a reaction is chosen.
  if (choosing) return choosing;
  if (!mine && !calm) return { kind: 'watch', reactions };
  if (way) return { kind: 'ask', ask: { question: way.question,
    answers: [goAnswer(way.question)], decline: { label: msg('Остаться') },
    onAnswer: key => way.onAnswer(key !== null) } };
  if (calm) return calm.acting ? { kind: 'turn', ready: false, onClose: () => calm.onActs(false) }
    : { kind: 'custom', content: <FreePad hand={hand} onSheet={calm.onSheet} onItems={calm.onItems} onActs={() => calm.onActs(true)} onHide={calm.onHide} onCheck={calm.onCheck} /> };
  return { kind: 'turn', ready };
}
