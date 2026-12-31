import { useLayoutEffect, useMemo, useRef } from 'react';
import type { Token, View } from '../../../shared/src/table/protocol.ts';

/* The table sends a blow together with all it has done. A screen that throws the dice shows the figures as they were until
 * the dice have stopped. This is only for the eye: every command goes on using what the table has sent. */

/** What a roll decides about a creature. Where it stands is no secret of the dice. */
function asBefore(token: Token, { health, defeated, states, stable, exhausted, effects, deathSaves, deathWait, chance, raging, enemy, sneaking }: Token): Token {
  return { ...token, health, defeated, states, stable, exhausted, effects, deathSaves, deathWait, chance, raging, enemy, sneaking };
}
/** What is known about the creatures. The wounds of whoever waits are the ones from before the blow. */
function studiesOf(view: View, before: ReadonlyMap<string, View>): View['studies'] {
  const studies = { ...view.studies };
  for (const [id, { studies: was }] of before) if (studies[id] && was?.[id]) studies[id] = { ...studies[id], hp: was[id].hp, wound: was[id].wound };
  return studies;
}
/** before: who still waits for the dice, with the view these dice have been thrown in. studied: the view a study has been thrown in,
 * until then nothing it has opened is known. */
export function heldView(view: View, before: ReadonlyMap<string, View>, studied?: View): View {
  const tokens = view.tokens.map(token => {
    const was = before.get(token.id)?.tokens.find(one => one.id === token.id);
    return was ? asBefore(token, was) : token;
  });
  // The marks of a hero from a sheet come with the sheet.
  const own = view.self === undefined ? undefined : before.get(view.self);
  return { ...view, tokens, ...((studied ?? view).studies && { studies: studiesOf(studied ?? view, before) }), ...(own && view.sheet && { sheet: { ...view.sheet, deathSaves: own.sheet?.deathSaves, raging: own.sheet?.raging } }) };
}

/** One throw that is being shown. ids: whose outcome is not told yet. study: neither is what it has opened. */
export type Telling = { key: string; ids: readonly string[]; study?: boolean };

/** The view as far as it has been told. tellings: the oldest first. A screen opened later has not seen what was before,
 * so it has nothing to hold back. */
export function useToldView(view: View, tellings: readonly Telling[]): View {
  const last = useRef<View>(undefined), known = useRef<ReadonlyMap<string, View>>(new Map());
  known.current = new Map(tellings.flatMap(({ key }) => {
    const before = known.current.get(key) ?? last.current;
    return before ? [[key, before]] : [];
  }));
  useLayoutEffect(() => { last.current = view; }, [view]);
  const waiting = new Map<string, string>();
  for (const { key, ids } of tellings) if (known.current.has(key)) for (const id of ids) if (!waiting.has(id)) waiting.set(id, key);
  const names = JSON.stringify([...waiting]), study = tellings.find(one => one.study && known.current.has(one.key))?.key;
  return useMemo(() => names === '[]' && !study ? view
    : heldView(view, new Map((JSON.parse(names) as [string, string][]).map(([id, key]) => [id, known.current.get(key)!])), study ? known.current.get(study) : undefined), [view, names, study]);
}
