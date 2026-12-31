import { Button, Segmented } from '@garizs/dnd-ui/Button';
import { Switch, TableWindow } from '@garizs/dnd-ui/table/controls';
import { FightOver } from '@garizs/dnd-ui/table/FightTools';
import { useEffect, useState } from 'react';
import { conditionsOf, fallen } from '@vtt/shared/table/effects.ts';
import { sideOf } from '@vtt/shared/table/footprint.ts';
import { coord, type Token, type Verdict, type View } from '@vtt/shared/table/protocol.ts';
import type { RestKind } from '@vtt/shared/table/rest.ts';
import { trial } from '../mode.ts';
import { msg } from '../table/i18n.ts';
import type { Part } from './GmTurn.tsx';
import { callCommand } from './rest.ts';
import { offStage } from './tool.ts';
import { awaited, turnBlocked } from './turn.ts';

const out = (hero: Token) => hero.defeated || fallen(hero) || !!conditionsOf(hero)?.unconscious;

/** The side that has nobody left. Whoever hides still fights, and a wave to come is not the end. */
export function sideOut(view: View): 'foes' | 'party' | undefined {
  if (!view.initiative || awaited(view)) return;
  const here = view.tokens.filter(t => !t.away), foes = here.filter(t => t.kind === 'mob' && sideOf(t) === 'enemy'), party = here.filter(t => t.kind === 'hero');
  if (foes.length && !view.waves?.some(w => w.tokens.length) && foes.every(t => t.defeated)) return 'foes';
  if (party.length && party.every(out)) return 'party';
}

type Props = Omit<Part, 'images'> & { error: string; open: boolean; onOpen(open: boolean): void };
const verdicts: { verdict?: Verdict; word: string; when?: 'foes' | 'party' }[] = [
  { verdict: 'victory', word: msg('Победа'), when: 'foes' }, { verdict: 'defeat', word: msg('Поражение'), when: 'party' }, { word: msg('Без итога') },
];

const rests: { value: 'none' | RestKind; label: string }[] = [
  { value: 'none', label: msg('Без отдыха') }, { value: 'short', label: msg('Короткий, 1 час') }, { value: 'long', label: msg('Долгий, 8 часов') },
];

/** The table never ends a fight by itself: it says that one side has nobody left, and the GM chooses the word. */
export function GmEnd({ view, send, disabled, error, open, onOpen }: Props) {
  const side = sideOut(view), [stayed, stay] = useState<typeof side>();
  useEffect(() => { if (!side) stay(undefined); }, [side]);
  if (open) return <EndWindow {...{ view, send, disabled, error }} side={side} onClose={() => onOpen(false)} />;
  return side && side !== stayed && !view.paused ? <FightOver className="gm-over" data-part="over" fallen={side} onEnd={() => onOpen(true)} onStay={() => stay(side)} /> : null;
}

/** Which word the players see, who leaves the map with the fight, and whether the group is offered a rest at once. */
export function EndWindow({ view, send, disabled, error, side, onClose }: Omit<Props, 'open' | 'onOpen'> & { side?: 'foes' | 'party'; onClose(): void }) {
  const [sweep, setSweep] = useState(true), [own, choose] = useState<Readonly<Record<string, boolean>>>({}), [rest, offer] = useState<'none' | RestKind>('none');
  const mobs = view.tokens.filter(t => t.kind === 'mob'), leaves = (t: Token) => own[t.id] ?? (sweep && !!t.defeated), wait = turnBlocked(view);
  function end(verdict?: Verdict) {
    const remove = mobs.filter(leaves).map(t => t.id);
    send({ type: 'turn', id: null, revision: view.initiative!.revision, ...(remove.length && { remove }), ...(verdict && { verdict }) }, () => {
      onClose();
      // A fight breaks a rest, so the group is asked only when the table has ended it.
      if (rest !== 'none') send(callCommand(rest));
    });
  }
  return <TableWindow open title={msg('Закончить бой')} data-part="end-window" onClose={onClose}
    footer={<>{verdicts.map(({ verdict, word, when }) => <Button key={word} variant={when && when === side ? 'primary' : 'secondary'}
      data-part="end-with" data-id={verdict ?? 'plain'} disabled={disabled || !!wait} onClick={() => end(verdict)}>{word}</Button>)}</>}>
    {trial && <p className="gm-end-about">{msg('Проба')}</p>}
    {(wait || error) && <p role="alert">{wait || error}</p>}
    {mobs.length > 0 && <>
      <Switch data-part="sweep" on={sweep} onChange={on => { setSweep(on); choose({}); }}>{msg('Убрать поверженных')}</Switch>
      <div className="gm-end-mobs" role="group" aria-label={msg('Убрать с карты')}>
        {mobs.map(t => <Switch key={t.id} data-part="leaves" data-id={t.id} on={leaves(t)} onChange={on => choose({ ...own, [t.id]: on })}>
          {t.name}<small>{[coord(t), t.hidden && msg('Скрыт'), t.defeated && msg('Повержен')].filter(Boolean).join(' · ')}</small></Switch>)}
      </div>
    </>}
    {!offStage(view) && view.tokens.some(t => t.kind === 'hero') && <div className="gm-end-rest"><b aria-hidden="true">{msg('Предложить отдых')}</b>
      <Segmented data-part="rest" label={msg('Предложить отдых')} value={rest} options={rests} onChange={offer} /></div>}
  </TableWindow>;
}
