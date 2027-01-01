import { no } from '@garizs/dnd-core/refusals';
import {
  campaignCharacter, derive, fitTableRest, projectTableRest, readRestDraft, restSong, TableRest, tableRestPlan, tableRestResult, useStore,
  type Character, type TableCombatProps,
} from '@garizs/sheet-host';
import { UiRoot } from '@garizs/dnd-ui/Root';
import { useEffect, useMemo, useState } from 'react';
import type { View } from '../../shared/src/table/protocol.ts';
import type { HitDie, RestChange, RestDie, RestKind } from '../../shared/src/table/rest.ts';
import type { Pictures } from '../src/table/battle-model.ts';
import type { Send } from '../src/table/connection.ts';
import { heroOf } from '../src/table/hero-walk.ts';
import { msg } from '../src/table/i18n.ts';
import { foldRest } from '../src/table/rest-fold.ts';
import { RestDice, type OwnRoll } from '../src/table/RestDice.tsx';
import { RestAsk, RestScreen } from '../src/table/RestWait.tsx';
import { uiLabels } from '../src/table/ui-labels.ts';
import { inFight } from './closed-word.ts';
import { useSession } from './Session.tsx';

type Result = ReturnType<typeof tableRestResult>;
type Rest = NonNullable<View['rest']>;
const none: readonly RestDie[] = [];
const songIn = (rest: Pick<Rest, 'kind'>, c: Character) => rest.kind === 'short' ? restSong(derive(c)) : undefined;

/** «Отдых» of the sheet while it is at the table. If somebody has already called, the invitation opens instead. */
export function RestEntry({ sheet, kind, onClose }: TableCombatProps & { kind: RestKind; onClose(): void }) {
  const { view, disabled, busy, error, send } = useSession(), rest = view?.rest, me = view && heroOf(view);
  const gathering = rest?.phase === 'gather' || rest?.phase === 'rest';
  useEffect(() => {
    if (!gathering) return;
    foldRest();
    onClose();
  }, [gathering]);
  if (gathering) return null;
  // Behind the curtain the map is silent about the fight, the sheet is not.
  const blocked = inFight(view) ? no.peace
    : !me ? error || msg('Стол сейчас не на связи.') : undefined;
  return <UiRoot labels={uiLabels} style={{ display: 'contents' }}>
    <RestAsk first={kind} wait={view?.restWait} down={!!me?.health?.max && !me.health.current} blocked={blocked}
      error={blocked ? undefined : error || (disabled && !busy ? msg('Нет связи со столом.') : undefined)} disabled={disabled} onClose={onClose}
      onPick={what => { const song = what === 'short' ? restSong(sheet) : undefined;
        if (me) send({ type: 'rest', id: me.id, change: { kind: 'call', what, ...(song && { song }) } }, onClose); }} />
  </UiRoot>;
}

/** The own choices of the sheet, counted by the same rules as at home. */
function Choice({ c, rest, disabled, onDie, onResult }: {
  c: Character; rest: Rest; disabled: boolean; onDie(die: HitDie): void; onResult(result: Result, done: boolean): void;
}) {
  const sheet = useMemo(() => derive(c), [c]);
  return <TableRest c={c} sheet={sheet} kind={rest.kind} rest={rest.id} dice={rest.dice ?? none} song={rest.song}
    done={false} stale={!!rest.stale} disabled={disabled} onDie={onDie} onResult={onResult} />;
}

/** The rest of a hero with a sheet, from the invitation to what it has given. c: the hero with the numbers of
 * the table. Until the common end nothing changes in the sheet, everything chosen is seen only here. */
export function PlayRest({ view, images, send, disabled, c, notice }: {
  view: View; images: Pictures; send: Send; disabled: boolean; c: Character; notice?: string;
}) {
  const { rest } = view, me = heroOf(view), [own, throwOwn] = useState<HitDie>();
  // A half-named die belongs to the moment in which it has been taken.
  const moment = [rest?.id, rest?.phase, rest?.heroes.find(hero => hero.id === view.self)?.state, rest?.dice?.length].join();
  useEffect(() => throwOwn(undefined), [moment]);
  if (!rest || !me || !view.sheet) return null;

  const tell = (change: RestChange, done?: () => void) => send({ type: 'rest', id: me.id, change }, done);
  const roll = (die: HitDie, faces?: OwnRoll) => tell({ kind: 'die', rest: rest.id, die, ...(faces && { roll: faces }) }, () => throwOwn(undefined));
  const base = { sheet: view.sheet.revision, health: me.healthRevision ?? 0, slots: me.slots?.revision ?? 0 };
  function answer({ profile, own, hero }: Result, done: boolean) {
    // The copy of the table has to have the same rest in it.
    tell({ kind: 'result', rest: rest!.id, done, result: { base, profile, own, character: campaignCharacter(hero) } });
  }
  /** Not ready any more: the same choice as before, which the table waits for once again. */
  function back() {
    const { id, kind, dice = none, song } = rest!, sheet = derive(c);
    try {
      const plan = fitTableRest(c, sheet, readRestDraft(id, tableRestPlan(c, sheet, kind)).plan);
      answer(tableRestResult(c, projectTableRest(c, plan, dice, song).next, id), false);
    } catch (error) { useStore.getState().notify({ text: (error as Error).message }); }
  }
  return <UiRoot labels={uiLabels} style={{ display: 'contents' }}>
    <RestScreen {...{ view, images, send, disabled, notice }} song={rest.phase === 'gather' ? songIn(rest, c) : undefined}
      resource={id => derive(c).resources.find(row => row.id === id)?.name}
      say={text => useStore.getState().notify({ text })} onBack={back}
      choice={shown => <>
        <Choice {...{ c, rest, disabled }} onResult={answer} onDie={die => me.dice && me.dice !== 'table' ? throwOwn(die) : roll(die)} />
        {shown && own && <RestDice die={own} song={rest.sings} disabled={disabled} error={notice} onRoll={faces => roll(own, faces)} onClose={() => throwOwn(undefined)} />}
      </>} />
  </UiRoot>;
}
