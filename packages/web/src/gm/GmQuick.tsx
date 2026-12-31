import { environmentalConcentration } from '@garizs/dnd-core/engine/damage';
import type { Ability } from '@garizs/dnd-core/mechanic';
import { Art } from '@garizs/dnd-ui/Art';
import { Button } from '@garizs/dnd-ui/Button';
import { imageSource } from '@garizs/dnd-ui/drawings';
import { ToolButton, TwoStep } from '@garizs/dnd-ui/table/controls';
import { QuickEditor } from '@garizs/dnd-ui/table/QuickEditor';
import { UserRoundX } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BattleCard, Command } from '@vtt/shared/table/protocol.ts';
import { cardName } from '../table/battle.ts';
import { EffectSequence } from '../table/EffectSequence.tsx';
import { saveDue, unitOf } from '../table/battle-model.ts';
import { msg } from '../table/i18n.ts';
import { ru } from '../table/ru.ts';
import { keepEdits, useEdits } from './edits.ts';
import { sendAll } from './figures.ts';
import { GmCard } from './GmCard.tsx';
import { LevelButton } from './GmLevel.tsx';
import type { Part } from './GmTurn.tsx';
import { useScreenKeys } from './keys.ts';
import { LayWindow } from './LayWindow.tsx';
import { inFight } from './level.ts';
import {
  conditionCommands, conditionsView, critMatters, flagCommands, flagsOf, guardsOf, healthCommands, heldOn, placeBeside, saveCommands, savesOf, sideCommands, sideOfAll, sourcesOf, termNames,
  type HealthEdit } from './quick.ts';
import { offStage } from './tool.ts';
import { turnCommand } from './tune.ts';
import { turnBlocked } from './turn.ts';
import './gm-panels.css';

type Spot = { x: number; y: number };
type Shared = Part & { /** Why the table has refused the last command. */ error?: string };
/** The free room of the screen: under the queue and over the panel of the turn. The same numbers as inset of the map. */
const edge = { top: 112, bottom: 116, side: 10 };

/** Quick edits of the figures chosen on the map. at is the middle of the upper edge of the last one, in points of the screen. */
export function GmQuick({ picked, at, onPick, ...part }: Shared & { picked: readonly string[]; at: Spot; onPick(ids: string[]): void; /** The only one chosen is taken in the hand. */ onPush?(): void } & Replies) {
  // One panel at a time: the digits belong to it.
  return useEdits().targets ? null : <QuickPanel key={picked.join()} {...part} ids={picked} at={at} onGone={() => onPick([])} />;
}

/** The same edits for the targets of a decision, until the GM presses anything else. */
export function GmTargets(part: Shared) {
  const { targets } = useEdits(), close = () => keepEdits({ targets: null });
  useEffect(() => close, []);
  return targets && <QuickPanel key={targets.join()} {...part} ids={targets} onGone={close} onClose={close} />;
}

/** Чем выбранный моб может ответить в чужой ход. */
type Replies = { reactions?: readonly BattleCard[]; onReact?(id: string): void };
function QuickPanel({ view, images, send, disabled, error, ids, at, onPush, reactions = [], onReact, onGone, onClose }: Shared & Replies & {
  ids: readonly string[]; at?: Spot; onPush?(): void;
  /** The figures have left the map. */ onGone(): void; onClose?(): void;
}) {
  const [amount, setAmount] = useState(''), [half, setHalf] = useState(false), [critical, setCritical] = useState(false), [asked, ask] = useState(false), [card, showCard] = useState(false), [laying, lay] = useState(false);
  const [notice, say] = useState(''), { type } = useEdits(), box = useRef<HTMLDivElement>(null);
  const tokens = ids.flatMap(id => view.tokens.find(t => t.id === id) ?? []), last = tokens.at(-1), one = tokens.length === 1 ? last : undefined;
  const mobs = tokens.every(t => t.kind === 'mob');

  function place() {
    const panel = box.current, screen = panel?.closest('.gm-screen');
    const figure = last && screen?.querySelector(`.bf-stage [data-token="${CSS.escape(last.id)}"]`)?.getBoundingClientRect();
    if (!panel || !screen || !figure) return;
    // A walking figure is still on its way, at is where it comes.
    const left = at ? at.x - figure.width / 2 : figure.left, top = at ? at.y : figure.top;
    const [rail, queue, journal] = ['.gm-rail-side', '.gm-decide', '.gm-side'].map(part => screen.querySelector(part)?.getBoundingClientRect());
    const body = { left, top, right: left + figure.width, bottom: top + figure.height };
    const room = { left: Math.max(rail?.right ?? 0, queue?.right ?? 0) + edge.side, top: edge.top, right: (journal?.left ?? innerWidth) - edge.side, bottom: innerHeight - edge.bottom };
    // Too tall for the screen, it goes on in a second column and never lies on the panel of the turn.
    panel.removeAttribute('data-wide');
    panel.toggleAttribute('data-wide', panel.offsetHeight > room.bottom - room.top);
    panel.style.removeProperty('--gm-between');
    const { x: beside, y } = placeBeside(body, { width: panel.offsetWidth, height: panel.offsetHeight }, room);
    // Two columns with no room for both at one side stand around the figure.
    const around = panel.hasAttribute('data-wide') && beside < body.right && beside + panel.offsetWidth > body.left, first = panel.firstElementChild as HTMLElement;
    if (around) panel.style.setProperty('--gm-between', body.right - body.left + 24 + 'px');
    const x = around ? Math.max(room.left, body.left - 12 - first.offsetWidth) : beside;
    panel.style.setProperty('--gm-x', x + 'px');
    panel.style.setProperty('--gm-y', y + 'px');
  }
  const latest = useRef({ place, onClose });
  latest.current = { place, onClose };
  useLayoutEffect(place);
  useEffect(() => {
    // The camera moves outside React and tells about it by «scroll».
    const moved = () => latest.current.place();
    const pressed = ({ button, target }: PointerEvent) => {
      if (button === 0 && target instanceof Element && !target.closest('.gm-quick, .tb-shield, dialog')) latest.current.onClose?.();
    };
    document.addEventListener('scroll', moved, true);
    window.addEventListener('resize', moved);
    document.addEventListener('pointerdown', pressed, true);
    return () => {
      document.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', moved);
      document.removeEventListener('pointerdown', pressed, true);
    };
  }, []);

  function run(commands: Command[] | string, done?: () => void) {
    if (disabled) return false;
    say(typeof commands === 'string' ? commands : '');
    if (typeof commands === 'string' || !commands.length) return false;
    sendAll(send, commands, done);
    return true;
  }
  function apply(kind: HealthEdit['kind']) {
    const number = Number(amount), uncounted = tokens.filter(t => !t.health?.max).map(t => t.name).join(', ');
    // Zero takes temporary points away.
    if (disabled || !amount || (!number && kind !== 'temp')) return;
    const sent = run(healthCommands(view, tokens, { kind, amount: number, type, half, critical }));
    if (uncounted) say(msg`Нет хитов: ${uncounted}`);
    if (!sent) return;
    setAmount('');
    setHalf(false);
    setCritical(false);
  }
  useScreenKeys(event => {
    if (event.ctrlKey || event.metaKey || event.altKey || !tokens.length) return;
    const digit = /^\d$/.test(event.key) ? event.key : /^Digit(\d)$/.exec(event.code)?.[1];
    if (digit) setAmount(now => (now + digit).replace(/^0+(?=\d)/, '').slice(0, 3));
    else if (event.key === 'Backspace') setAmount(now => now.slice(0, -1));
    else if (event.key === 'Enter') {
      // Otherwise the button pressed last with the mouse is pressed once more.
      event.preventDefault();
      apply(event.shiftKey ? 'heal' : 'damage');
    } else if (event.key === 'Delete' && mobs) ask(true);
    else if (event.key === 'Escape') onClose?.();
  });
  if (!last) return null;

  const remove = () => { run(tokens.map(({ id }) => ({ type: 'remove', id })), onGone); };
  const blocked = offStage(view);
  const held = one ? heldOn(view, one) : [], health = { type: 'health' as const, id: last.id, revision: last.healthRevision ?? 0 };
  const concentration = held.find(e => e.hold);
  const waiting = one && view.prompts?.some(p => p.to === one.id && p.kind === 'concentration');
  // Beside what lies there already: the panel has no room for one more row.
  const put = <ToolButton data-part="lay" sign="plus" hint={msg('Наложить состояние или заклинание: от кого, на сколько, со спасброском')} blocked={blocked} aria-haspopup="dialog" onClick={() => lay(true)}>{msg('Наложить')}</ToolButton>;
  return <div ref={box} className="gm-quick" data-part="quick">
    {asked ? <div className="gm-ask" data-part="remove-ask" role="alertdialog" aria-label={msg('Убрать с карты?')}>
      <span>{msg`Убрать с карты: ${one ? one.name : tokens.length}?`}</span>
      <Button variant="danger" data-part="remove-yes" autoFocus disabled={disabled} onClick={remove}>{msg('Убрать')}</Button>
      <Button data-part="remove-no" onClick={() => ask(false)}>{msg('Оставить')}</Button>
    </div> : <QuickEditor units={tokens.map(t => unitOf(view, t, images))} blocked={blocked}
      onFall={feet => {
        const others = tokens.slice(0, -1).map(t => ({ id: t.id, revision: t.healthRevision ?? 0 }));
        if (run([{ type: 'fall', feet, id: last.id, revision: last.healthRevision ?? 0, others }])) setAmount('');
      }}
      amount={amount} onAmount={setAmount} half={half} onHalf={setHalf} critical={critical} onCritical={critMatters(tokens) ? setCritical : undefined} type={type} onType={type => keepEdits({ type })} guards={guardsOf(tokens)} onApply={apply}
      conditions={{ conditions: conditionsView(view, tokens), sources: sourcesOf(view), terms: termNames, onChange: (id, change) => run(conditionCommands(view, tokens, id, change)) }}
      saves={savesOf(view, tokens)} savesAsk={!mobs} onSave={id => run(saveCommands(tokens, id as Ability))} flags={flagsOf(view, tokens)} onFlag={(name, on) => run(flagCommands(view, tokens, name, on))}
      side={sideOfAll(tokens)} onSide={side => run(sideCommands(tokens, side))}
      onOpen={one && (() => showCard(true))} onRemove={mobs ? remove : undefined} keepHealth={view.lobby?.sheetHeroes.includes(last.id)}
      onExact={one && (exact => run([{ ...health, change: exact ? { kind: 'set', ...exact } : { kind: 'clear' } }]))} />}
    {held.length > 0 && !asked && <div className="gm-held" role="group" aria-label={msg('Наложения')}>
      {held.map(({ uid, art, name, hold, hint }) => <TwoStep key={uid} data-id={uid} hint={hint} label={hint} ask={msg`Нажмите ещё раз, чтобы снять: ${name}`} blocked={blocked}
        onConfirm={() => run([{ type: 'effect', change: { kind: 'end', uids: [uid] } }])}>
        {imageSource(art) ? <Art art={art} size={26} /> : <small>{name}</small>}{hold && <Art className="gm-held-sign" art="condition:concentration" size={14} />}
      </TwoStep>)}
      {concentration && <ToolButton data-part="shake" disabled={disabled} blocked={blocked ?? (waiting ? msg('Ждём спасбросок') : undefined)}
        hint={msg('Проверить концентрацию без урона: качка, волна, толчок')}
        onClick={() => run([{ type: 'effect', change: { kind: 'shake', uid: concentration.uid } }])}>
        {msg`Концентрация · Сл ${environmentalConcentration}`}</ToolButton>}
      {put}
    </div>}
    {one && !asked && <EffectSequence token={one} view={view} gm send={send} disabled={disabled || !!blocked} />}
    {!asked && <div className="gm-quick-acts">
      {!held.length && put}
      {one && <>
      {reactions.map(card => <ToolButton key={card.id} data-part="react" data-id={card.id} sign="refresh" hint={msg`Реакция: ${cardName(card)}`}
        disabled={disabled} blocked={blocked ?? card.reason} onClick={() => onReact?.(card.id)}>{cardName(card)}</ToolButton>)}
      {onPush && <ToolButton data-part="push" sign="forward" hint={msg('Толкнуть по прямой: каждая опасная клетка бьёт, ударов вслед нет')}
        blocked={turnBlocked(view)} onClick={onPush}>{msg('Толкнуть')}</ToolButton>}
      {/* In a fight the save waits for his own turn, on the panel below. */}
      {!view.initiative && saveDue(view, one) && <ToolButton data-part="death-save" hint={msg('Бросить спасбросок от смерти за игрока')} disabled={disabled} blocked={blocked}
        onClick={() => run([{ ...health, change: { kind: 'deathSave' } }])}><Art art="die:D20" size={20} />{msg('От смерти')}</ToolButton>}
      {view.initiative && !one.defeated && !one.away && <ToolButton data-part="pass-turn" sign={view.turn === one.id ? 'refresh' : 'next'} disabled={disabled} blocked={turnBlocked(view)}
        hint={view.turn === one.id ? msg('Вернуть движение и действия. Очередь не сдвинется') : msg('Сразу передать ход этой фигуре, пропустив остальных')}
        onClick={() => run([turnCommand(view, one.id)])}>{view.turn === one.id ? msg('Ход заново') : msg('Дать ход')}</ToolButton>}
      {one.kind === 'hero' && <ToolButton data-part="aside" hint={msg('Убрать героя с карты и из очереди. Он останется в кампании')} blocked={blocked}
        onClick={() => run([{ type: 'aside', id: one.id, on: true }], onGone)}><UserRoundX size={20} aria-hidden="true" />{ru.aside}</ToolButton>}
      {/* In a fight nobody grows, and the panel has no room to spare. */}
      {one.kind === 'hero' && !inFight(view) && <LevelButton view={view} id={one.id} send={send} disabled={disabled} />}
      </>}
    </div>}
    {notice && <p className="gm-quick-notice" role="status">{notice}</p>}
    {laying && <LayWindow {...{ view, images, send, disabled, blocked, error, ids }} onClose={() => lay(false)} />}
    {card && <GmCard {...{ view, images, send, disabled }} id={last.id} onClose={() => showCard(false)} />}
  </div>;
}
