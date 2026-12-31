import { WallPicker } from '../table/WallPicker.tsx';
import { SharePicker } from '../table/SharePicker.tsx';
import { Button, Segmented } from '@garizs/dnd-ui/Button';
import { ActionStrip, ActHint, HeroPanel, TurnPanel } from '@garizs/dnd-ui/table/TurnPanel';
import { useEffect, useRef, useState } from 'react';
import { actionsOf, type ActionChange } from '@vtt/shared/table/actions.ts';
import { conditionsOf, fallen } from '@vtt/shared/table/effects.ts';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import { saveDue, unitOf, type Pictures } from '../table/battle-model.ts';
import type { Send } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';
import { isRuled } from '../table/links.ts';
import { waysOf } from '../table/movement-modes.ts';
import { GmCard } from './GmCard.tsx';
import { MoveFix } from './MoveFix.tsx';
import { offStage } from './tool.ts';
import { actingToken, awaited, canLead, moveView, passCommand } from './turn.ts';
import { battleFacts, battlePrice, byReaction, cardName, cardTile, type BattleHand } from '../table/battle.ts';

export type Part = { view: View; images: Pictures; send: Send; disabled: boolean };

const modes = [
  { value: 'disadvantage', label: msg('Помеха'), title: msg('Клавиша −') }, { value: 'normal', label: msg('Обычный'), title: msg('Остальное стол считает сам') },
  { value: 'advantage', label: msg('Преимущество'), title: msg('Клавиша +') },
] as const;
/** What a press on one of the three signs does: spends it, or gives it back. */
/** Своё впереди: общие приёмы есть у всех, их ищут в конце. */
const ownFirst = (cards: BattleHand['cards']) => [...cards.filter(c => c.category !== 'common'), ...cards.filter(c => c.category === 'common')];
const economy = { action: ['action', 'restoreAction'], bonus: ['bonus', 'restoreBonus'], reaction: ['reaction', 'restoreReaction'] } as const;

function useThrown(view: View, actor?: Token): Pick<Token, 'deathRoll' | 'deathTotal'> {
  const turn = actor && actor.id + ':' + view.initiative?.round, revision = actor?.healthRevision ?? 0;
  const began = useRef({ turn, revision });
  if (began.current.turn !== turn) began.current = { turn, revision };
  if (!actor || saveDue(view, actor) || !actor.deathWait && began.current.revision === revision) return {};
  const { deathRoll, deathTotal } = actor;
  return { deathRoll, deathTotal };
}

export function GmTurn({ view, images, send, disabled, traveler, hand, aim = hand, secret, onSecret, asPlayer, onAsPlayer }: Part & {
  hand: BattleHand; /** Что в прицеле: карточка хода или реакция другого моба. */ aim?: BattleHand; traveler?: Token; secret: boolean; onSecret(): void; asPlayer: boolean; onAsPlayer(on: boolean): void;
}) {
  const actor = actingToken(view) ?? traveler, thrown = useThrown(view, actor);
  const [over, hover] = useState<string | null>(null), [card, showCard] = useState(false), [fixing, fix] = useState(false);
  useEffect(() => { hover(null); fix(false); showCard(false); }, [actor?.id]);
  if (!actor || (!view.initiative && !traveler)) return null;
  const { id } = actor, state = actionsOf(actor), closed = offStage(view), waits = awaited(view), next = passCommand(view);
  const act = (change: ActionChange) => send({ type: 'action', id, revision: state.revision, initiativeRevision: view.initiative!.revision, change });
  const pass = () => { if (!disabled && next) send(next); };
  const base = {
    // A closed panel is dimmed and says why. Only an answer of the server leaves it as it was.
    blocked: closed, busy: disabled && !closed,
    unit: unitOf(view, actor, images), move: moveView(actor), secret, onSecret,
    economy: { action: state.action ? 'spent' : 'ready', bonus: state.bonus ? 'spent' : 'ready', reaction: state.reaction ? 'spent' : 'ready' } as const,
    onOpen: () => showCard(true), onMove: () => fix(!fixing),
    // The unconscious lies until it wakes, PHB RU p. 292.
    onStand: conditionsOf(actor)?.unconscious ? undefined : () => act({ kind: 'stand' }),
    onEconomy: (kind: keyof typeof economy) => act({ kind: economy[kind][state[kind] ? 1 : 0] }),
  };
  const windows = <>
    {fixing && <MoveFix key={id + ':' + state.revision} spent={actor.movement?.spent ?? 0} ways={actor.movement ? waysOf(view, actor) : []} disabled={disabled} onWay={send}
      onSave={spent => { act({ kind: 'movement', spent }); fix(false); }} onClose={() => fix(false)} />}
    {card && <GmCard {...{ view, images, send, disabled }} id={id} onClose={() => showCard(false)} />}
  </>;
  const told = hand.cards.find(c => c.id === over) ?? aim.card;
  const sight = told && <div className="gm-above"><div className="gm-sight" data-part="sight">
    <ActHint name={cardName(told)} price={battlePrice(told.costs)} facts={battleFacts(told, told === aim.card ? aim.forecast : undefined)}
      warnings={told.reason ? [told.reason] : undefined} />
    {aim.card && <div className="gm-sight-tools" data-part="sight-tools">
      {aim.ways && <Segmented data-part="mode" label={msg('Бросок атаки')} value={aim.ways.mode} disabled={disabled} options={modes} onChange={aim.ways.onMode} />}
      {aim.division && <SharePicker {...aim.division} />}
      {aim.wall && <WallPicker {...aim.wall} />}
      <Button disabled={disabled || !aim.can || !!waits} onClick={() => aim.commit()}>{msg('Применить')}</Button>
      <Button onClick={aim.drop}>{msg('Назад')}</Button>
    </div>}
  </div></div>;
  if (actor.kind === 'hero' && !asPlayer) {
    const { deathSaves, slots } = actor, led = view.gmHeroes?.includes(id) || view.without?.includes(id), offline = !led && !view.online?.includes(id);
    return <div className="gm-bench" data-part="bench">
      {sight}
      <HeroPanel key={id} {...base} busy={base.busy || !!waits} offline={offline} onSkip={pass} onTakeOver={canLead(actor) ? () => onAsPlayer(true) : undefined}
        status={waits ? msg('Ждём ответа') : led ? msg('Ведёте вы') : undefined}
        slots={slots?.levels.map(({ level, current, max }) => ({ level, source: 'spell', left: current, max }))}
        {...thrown} onDeathSave={saveDue(view, actor) ? () => send({ type: 'health', id, revision: actor.healthRevision ?? 0, change: { kind: 'deathSave' } }) : undefined}
        death={fallen(actor) ? { ok: deathSaves?.ok ?? 0, fail: deathSaves?.fail ?? 0 } : undefined} />
      {windows}
    </div>;
  }
  const basic = (c: BattleHand['cards'][number]) => c.category === 'common' && c.aim.kind === 'self';
  const actions = { chosen: hand.card?.id, onAct: (key: string) => hand.take(key, true), onHint: hover, onInfo: hover };
  return <div className="gm-bench" data-part="bench">
    {sight}
    {traveler ? <ActionStrip key={id} unit={base.unit} acts={hand.cards.map(cardTile)} {...actions} busy={disabled || !!closed || !!waits} /> :
      <TurnPanel key={id} {...base} {...actions} acts={ownFirst(hand.cards.filter(c => !basic(c))).map(cardTile)} basics={hand.cards.filter(basic).map(cardTile)}
        asPlayer={actor.kind !== 'hero' ? undefined : isRuled(view, actor) ? { note: msg('Героем владеет другой') } : { onReturn: () => onAsPlayer(false) }}
        next={{ ready: !hand.cards.some(c => !c.reason && !byReaction(c)), blocked: waits }} onNext={pass} />}
    {windows}
  </div>;
}
