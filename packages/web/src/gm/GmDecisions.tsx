import * as rules from '@garizs/dnd-core/plan';
import { DiceEntry } from '@garizs/dnd-ui/DiceEntry';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { DecisionQueue } from '@garizs/dnd-ui/table/GmPanels';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Prompt } from '@vtt/shared/table/prompts.ts';
import { msg } from '../table/i18n.ts';
import { decisionsOf, enterDice, ownDice, pickTargets, rollAnswer, type PickedSlots } from './decisions.ts';
import { keepEdits } from './edits.ts';
import { sendAll } from './figures.ts';
import { GmTargets } from './GmQuick.tsx';
import type { Part } from './GmTurn.tsx';
import { Moods, moodsOf } from './MoodForm.tsx';
import { BattleInput, needsMap, type AnswerMap } from '../table/BattleInput.tsx';
import './gm-panels.css';

/** The question as it was when the window opened: every view brings a new plan, and the window would take it for another roll. */
type Entry = { prompt: Prompt; mode: 'hand' | 'self'; /** Something has been sent, so a refusal is about it. */ sent: boolean };

/** Everything the fight waits for: answers of the players, strikes at somebody who walks away, spells the table cannot settle.
 * Nothing is spent until somebody has answered. What the server has refused is told by the message over the whole window. */
export function GmDecisions({ view, images, send, disabled, error, map }: Part & { error: string; map?: AnswerMap }) {
  const [slots, setSlots] = useState<PickedSlots>({});
  const { items, answer, pick } = useMemo(() => decisionsOf({ ...view, prompts: view.prompts?.filter(p => !needsMap(p)) }, images, slots), [view, images, slots]);
  const [now, tick] = useState(Date.now), waiting = items.length > 0, seen = useRef(new Map<string, number>());
  useEffect(() => {
    if (!waiting) return;
    tick(Date.now());
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waiting]);
  const [entry, enter] = useState<Entry>(), asked = !!entry && !!view.prompts?.some(({ id }) => id === entry.prompt.id);
  useEffect(() => {
    if (!entry || asked) return;
    // A hit asks for the damage at once: the same hand goes on.
    const { prompt: { event, to }, sent } = entry, next = sent && event ? view.prompts?.find(p => p.event === event && p.to === to) : undefined;
    const mode = next && ownDice(view, next);
    enter(mode ? { prompt: next, mode, sent: false } : undefined);
  }, [entry, asked, view]);
  if (!waiting && !map?.prompt && !moodsOf(view).length) return null;
  const since = (id: string) => {
    if (!seen.current.has(id)) seen.current.set(id, Date.now());
    return seen.current.get(id)!;
  };
  function choose(item: string, choice: string) {
    const picked = pick(item, choice);
    if (picked) return setSlots(picked);
    const reply = answer(item, choice), targets = items.find(one => one.id === item)?.targets;
    const prompt = choice === enterDice ? view.prompts?.find(({ id }) => id === item) : undefined, mode = prompt && ownDice(view, prompt);
    if (prompt && mode) return enter({ prompt, mode, sent: false });
    if (choice === pickTargets && targets) keepEdits({ targets: targets.map(t => t.id).filter(id => view.tokens.some(t => t.id === id)) });
    else if (reply && !disabled) sendAll(send, reply.commands);
  }
  const back = view.prompts?.some(({ kind }) => kind !== 'mood') && view.undo, undo = back && <ToolButton data-part="undo" sign="undo" signSize={18} label={msg('Отменить действие')} hint={msg`Отменить ${back.label}`}
    disabled={disabled} onClick={() => send({ type: 'undo', id: back.id })}>{msg('Отменить')}</ToolButton>;
  return <section className="gm-decide" data-part="decisions" aria-label={msg('Ждёт решения')}>
    <Moods {...{ view, images, send, disabled }} />
    {map?.prompt && <BattleInput key={map.prompt.id} prompt={map.prompt} {...{ view, send, images, disabled, map }} />}
    {/* The way back stands in the header of the queue: under it the button would lie on the map. */}
    {waiting ? <div className="gm-decide-queue"><DecisionQueue items={items.map(item => item.since ? item : { ...item, since: since(item.id) })} now={now} onChoose={choose} />{undo}</div> : undo}
    <GmTargets {...{ view, images, send, disabled, error }} />
    {entry && asked && <DiceEntry plan={entry.prompt.plan!} mode={entry.mode} rules={rules} pending={disabled} error={entry.sent ? error : null} onClose={() => enter(undefined)}
      onSubmit={roll => { enter({ ...entry, sent: true }); send(rollAnswer(entry.prompt, roll)); }} onTable={() => { enter({ ...entry, sent: true }); send(rollAnswer(entry.prompt)); }} />}
  </section>;
}
