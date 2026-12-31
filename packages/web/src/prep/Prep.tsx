import { Button } from '@garizs/dnd-ui/Button';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import type { Pictures } from '../table/battle-model.ts';
import type { Send } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';
import { ru } from '../table/ru.ts';
import { GmUi } from '../table/Ui.tsx';
import { closePrep, openPrep, usePrep } from './address.ts';
import { Bestiary } from './Bestiary.tsx';
import { Lobby } from './Lobby.tsx';
import { MobEditor } from './MobEditor.tsx';
import { MobLines } from './MobLines.tsx';
import { mobSaves } from './mob-saves.ts';
import { MobsPage } from './MobsPage.tsx';
import { useMobSaves } from './own-mobs.ts';
import { PrepLine } from './PrepLine.tsx';
import { tabOf, type PrepPart } from './PrepTop.tsx';
import { PrepQueue } from './queue.ts';
import { SceneEditor } from './SceneEditor.tsx';
import { ScenesPage } from './ScenesPage.tsx';
import './prep.css';

/* The preparation lies over the table in a window of its own: whatever is under it goes on, and no key or wheel gets there. */

/** The door to the preparation, in the corner of the screen: in a fight and between the fights. */
export function PrepDoor() {
  return <Button className="tb-tool gm-prep-open" data-testid={testId('prep-open')} onClick={() => openPrep()}><Sign id="wand" size={18} />{msg('Подготовка')}</Button>;
}

type Table = { images: Pictures; /** The edits on their way to the table. */ queue: PrepQueue };
export function Page({ images, queue, ...part }: PrepPart & Table): ReactNode {
  const tab = tabOf(part.at), { page, scene, mob, figure } = part.at;
  if (tab === 'bestiary') return <Bestiary {...part} />;
  if (tab === 'mobs') return mob ? <MobEditor key={mob} id={mob} {...part} /> : <MobsPage {...part} queue={queue} />;
  return page === 'scene' && scene ? <SceneEditor key={scene} id={scene} from={mob} figure={figure} {...part} images={images} queue={queue} /> : <ScenesPage {...part} queue={queue} />;
}

/** refusal: what the table has answered to a command of the lobby. The edits of the preparation have a line of their own. */
function Window({ error, refusal, send, ...part }: PrepPart & Table & { error: string; refusal: string; send: Send }) {
  const ref = useRef<HTMLDialogElement>(null), lobby = part.at.page === 'lobby', alert = error || lobby && refusal;
  useLayoutEffect(() => {
    const node = ref.current!;
    if (!node.open) node.showModal();
    // Not the first button: Enter would open the saves.
    node.focus();
    return () => node.close();
  }, []);
  return <dialog className="prep" ref={ref} tabIndex={-1} aria-label={lobby ? ru.players : msg('Подготовка')} data-testid={testId('prep-screen')} data-page={lobby ? 'lobby' : tabOf(part.at)}
    onCancel={event => { event.preventDefault(); if (event.target === ref.current) closePrep(); }} onKeyDown={event => event.stopPropagation()}>
    <GmUi screen="gm" className="prep-screen">
      {alert && <p className="prep-alert" role="alert">{alert}</p>}
      <PrepLine queue={part.queue} />
      <MobLines />
      {lobby ? <Lobby {...part} send={send} /> : <Page {...part} />}
    </GmUi>
  </dialog>;
}

/** The whole preparation, once for all the screens of the GM. The line of edits outlives the window: what the GM has done
 * last is saved while the preparation is closing. disabled: the table is busy or does not answer. */
export function Prep({ view, images, send, disabled, error, refusal }: { view: View; images: Pictures; send: Send; disabled: boolean; error: string; refusal: string }) {
  const at = usePrep(), [, changed] = useReducer((n: number) => n + 1, 0), [queue] = useState(() => new PrepQueue(changed)), mobs = useMobSaves();
  useEffect(() => queue.update({ view, send, ready: !disabled }));
  useEffect(() => {
    // The browser asks before it closes the tab with an edit that is not on the disk yet.
    const ask = (event: BeforeUnloadEvent) => { if (queue.size || mobSaves.unsaved()) event.preventDefault(); };
    addEventListener('beforeunload', ask);
    return () => {
      removeEventListener('beforeunload', ask);
      queue.close();
    };
  }, [queue]);
  if (at) return <Window at={at} error={error} refusal={refusal} send={send} view={view} images={images} disabled={disabled} queue={queue} />;
  return queue.stuck || mobs.troubled().length ? <GmUi screen="gm" className="prep-late"><PrepLine queue={queue} /><MobLines closed /></GmUi> : null;
}
