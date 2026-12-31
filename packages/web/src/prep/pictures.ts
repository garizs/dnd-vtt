import type { MapChoice } from '@garizs/dnd-ui/table/EditorPanels';
import { useEffect, useRef, useState } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { SceneBoard } from '@vtt/shared/table/scenes.ts';
import { masterFetch } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';

/* What only the page of scenes asks for: where everybody stands, small maps and portraits. */

export async function sceneBoards(signal: AbortSignal): Promise<SceneBoard[]> {
  const response = await masterFetch('/api/table/scenes', { signal });
  if (!response.ok) throw Error(msg('Не удалось прочитать сцены.'));
  return response.json();
}

/** A picture is named by its content, so one that has come never changes. */
const ready = new Map<string, string>(), asked = new Map<string, Promise<void>>();
const most = 200;
async function load(key: string) {
  const response = await masterFetch('/api/table/scenes/pictures/' + key);
  if (!response.ok) throw Error();
  ready.set(key, URL.createObjectURL(await response.blob()));
}
/** Pictures by their keys. One that has not come yet is not there: its place shows the colour of the figure or the bare field. */
export function usePictures(keys: readonly string[]): ReadonlyMap<string, string> {
  const [, came] = useState(0), list = [...new Set(keys)], wanted = list.join(' ');
  useEffect(() => {
    let live = true;
    if (ready.size > most) for (const [key, url] of ready) if (!list.includes(key)) {
      URL.revokeObjectURL(url);
      ready.delete(key);
    }
    for (const key of list) {
      if (ready.has(key)) continue;
      let job = asked.get(key);
      if (!job) {
        // Not remembered when it fails: the next visit asks again.
        job = load(key).catch(() => {}).finally(() => asked.delete(key));
        asked.set(key, job);
      }
      void job.then(() => { if (live) came(n => n + 1); });
    }
    return () => { live = false; };
  }, [wanted]);
  return ready;
}

/** The last answer: coming back from the editor draws the tiles at once. It belongs to one campaign. */
let kept: { campaign?: string; boards: ReadonlyMap<string, SceneBoard> } | undefined;

/** still: no edit is on its way, so what the table tells is the last word. */
export function useBoards(view: View, still: boolean, wanted = true, /** Something else they depend on. */ also?: unknown) {
  const campaign = view.campaign?.id, [boards, setBoards] = useState(kept?.campaign === campaign ? kept?.boards : undefined);
  const [error, setError] = useState(false), [attempt, again] = useState(0), first = useRef(true);
  const last = view.log?.at(-1)?.id, list = view.locations?.map(({ id }) => id).join(' ');
  useEffect(() => {
    if (!wanted) return;
    const stop = new AbortController();
    // Several edits in a row ask once.
    const timer = setTimeout(() => sceneBoards(stop.signal).then(found => {
      const boards = new Map(found.map(board => [board.id, board]));
      kept = { campaign, boards };
      setBoards(boards);
      setError(false);
    }, () => { if (!stop.signal.aborted) setError(true); }), first.current ? 0 : 200);
    first.current = false;
    return () => { clearTimeout(timer); stop.abort(); };
  }, [last, list, campaign, still, attempt, wanted, also]);
  return { boards, error, again: () => again(n => n + 1) };
}

/** The maps a scene can take: only those with a picture of their own. The page of scenes has them already, small. */
export const mapsOf = (scenes: readonly { id: string; name: string }[], boards: ReadonlyMap<string, SceneBoard> | undefined, pictures: ReadonlyMap<string, string>): MapChoice[] => scenes.flatMap(({ id, name }) => {
  const image = boards?.get(id)?.image, src = image && pictures.get(image.key);
  return image ? [{ id, name, ...(src && { src }) }] : [];
});
