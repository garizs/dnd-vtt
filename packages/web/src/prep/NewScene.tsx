import { MapPicker, type MapChoice } from '@garizs/dnd-ui/table/EditorPanels';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useRef } from 'react';
import type { Command, Grid } from '@vtt/shared/table/protocol.ts';
import { msg } from '../table/i18n.ts';
import { openPrep } from './address.ts';
import { arrived, mapFiles, useMapFile } from './map-file.ts';
import { MapQuestion } from './MapQuestion.tsx';
import type { PrepQueue } from './queue.ts';
import { freeSceneName } from './scene-list.ts';
import { bare } from './tools/grid.tsx';

type Ground = { calibration?: { asset: string; grid: Grid; revision: number }; from?: string };
export function makeScene(queue: PrepQueue, ground: Ground, note?: string) {
  if (queue.waits('make')) return;
  queue.push({ key: 'make', ask: ({ locations = [] }): Command => ({ type: 'createScene', name: freeSceneName(locations), music: null, prep: true, ...ground }), done(scene) {
    if (!scene) return;
    if (note) arrived.set(scene, note);
    openPrep({ page: 'scene', scene });
  } });
}

/** What the new scene will lie on. Until something is chosen there is no scene. */
export function NewScene({ queue, maps, onClose }: { queue: PrepQueue; maps: readonly MapChoice[]; onClose(): void }) {
  const file = useMapFile(({ asset, grid, note }) => makeScene(queue, { calibration: { asset, grid, revision: 0 } }, note)), making = queue.waits('make');
  const latest = useRef(onClose);
  latest.current = () => { if (file.busy) file.cancel(); else onClose(); };
  useEffect(() => {
    // The preparation closes by the same key, so it is heard on its way there.
    const listen = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.target instanceof Element && event.target.matches('input:not([type="file"])') || document.querySelectorAll('dialog[open]').length > 1) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current();
    };
    document.addEventListener('keydown', listen, true);
    return () => document.removeEventListener('keydown', listen, true);
  }, []);
  return <section className="prep-new-map" aria-label={msg('Карта новой сцены')} aria-busy={making || !!file.busy}>
    {file.failure && <p className="prep-alert" role="alert">{file.failure}</p>}
    {making && <p className="prep-wait" role="status"><Sign id="clock" size={16} />{msg('Заводим сцену…')}</p>}
    <MapPicker maps={[{ id: bare, name: msg('Без карты') }, ...maps]} accept={mapFiles} busy={file.busy} blocked={making} onFile={file.choose}
      onMap={id => makeScene(queue, id === bare ? {} : { from: id })} />
    {file.large && <MapQuestion asked={{ kind: 'large', name: file.large.name, go: file.proceed }} onClose={file.cancel} />}
  </section>;
}
