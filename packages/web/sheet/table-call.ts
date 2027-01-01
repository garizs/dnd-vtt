import { useEffect, useState } from 'react';
import type { Prompt } from '../../shared/src/table/prompts.ts';
import type { View } from '../../shared/src/table/protocol.ts';
import { holds } from '../src/table/prompt-words.ts';

/** After the answer: how long the next question or the roll may take to come, how long the map keeps the player for the
 * roll at most, and how long after it. The enemies go on rolling, and nobody has to watch all of it. */
const pause = 1200, longest = 5000, settled = 300;

/** A roll of anybody is told, or something has been taken in hand. */
export type MapBusy = 'roll' | 'aim' | undefined;
export type TableCall = {
  /** The number of the call the player is on, see TableBridge.asked. */
  asked?: number;
  /** The player has touched the sign of this question. */
  call(prompt: Prompt): void;
  /** He has put the question off, and goes back at once. */
  drop(): void;
  /** He has gone from the map to the sheet by himself, see TableBridge.leftMap. */
  left(): void;
};

/** A question that holds the table calls the player to the map from whatever he is doing, once: after that only the sign
 * calls again, or the map that has been closed over an unanswered question and is open again, unless the player had left
 * it himself. Anything else calls by its sign alone. Several questions in a row are one way there and one way back.
 * view: the last one of the table, a lost connection answers nothing. map: there is a map to answer on.
 * busy: what the map is busy with. */
export function useTableCall(view: View | undefined, map: boolean, busy: MapBusy): TableCall {
  const own = map ? view?.prompts?.filter(({ to }) => to === view.self) ?? [] : [];
  const [{ no, checks, heard, gone }, put] = useState<{ no: number; /** Come by the sign of the checks: all of them hold him on the map. */ checks?: boolean; heard: readonly string[];
    /** Of the heard: those the player has gone to the sheet from. */ gone: readonly string[] }>({ no: 0, heard: [], gone: [] });
  // A question that has left the table is forgotten: the GM may take the answer back, and it comes again. Without a view nothing has left.
  const stays = (one: string) => !view || !!view.prompts?.some(prompt => prompt.id === one);
  // So is one that the map was closed over: the player has been taken from it, and it calls again when the map is open.
  const kept = heard.filter(one => stays(one) && (map || gone.includes(one))), fresh = own.find(one => holds(one) && !kept.includes(one.id));
  // That visit is over with the last of them, or when the map is closed over it.
  const still = checks && (!view || map && own.some(one => !holds(one)));
  if (fresh) put({ no: no + 1, checks: still, heard: [...kept, fresh.id], gone: [] });
  else if (kept.length < heard.length || still !== checks) put({ no, checks: still, heard: kept, gone: gone.filter(stays) });
  const open = own.some(one => checks || holds(one));
  const [on, stay] = useState(false), [told, tell] = useState(false);
  if (open && !on) stay(true);
  if (told !== (on && !open && (told || !!busy))) tell(!told);
  const wait = busy === 'aim' ? undefined : busy ? longest : told ? settled : pause;
  useEffect(() => {
    if (!on || open || wait === undefined) return;
    const timer = window.setTimeout(() => stay(false), wait);
    return () => window.clearTimeout(timer);
  }, [on, open, wait]);
  return {
    asked: map && on && no ? no : undefined,
    call: prompt => put({ no: no + 1, checks: checks || !holds(prompt), heard: [...heard, prompt.id], gone: [] }),
    drop: () => { put({ no, heard, gone }); stay(false); },
    left: () => put({ no, heard, gone: heard }),
  };
}
