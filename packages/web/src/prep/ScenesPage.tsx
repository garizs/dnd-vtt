import { Button } from '@garizs/dnd-ui/Button';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { SceneCard } from '@garizs/dnd-ui/table/Scenes';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useMemo, useState } from 'react';
import { maxSceneName } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { Landscape } from '../table/Board.tsx';
import { msg } from '../table/i18n.ts';
import { openPrep } from './address.ts';
import { boardParts, reckon, tileLevels, useGroup } from './difficulty.ts';
import { mapsOf, useBoards, usePictures } from './pictures.ts';
import { NewScene } from './NewScene.tsx';
import { PrepTop, type PrepPart } from './PrepTop.tsx';
import type { PrepQueue } from './queue.ts';
import { asks, lead, LeadWindow, type Asked } from './ShowScene.tsx';
import { covered, foesOf, keptWhy, miniOf, moveCommand, picturesOf, scenesOf, startWhy, wavesOf, type Scene } from './scene-list.ts';

/** Every scene of the campaign. What is chosen here leaves the scene the GM has open alone. */
export function ScenesPage({ queue, ...part }: PrepPart & { queue: PrepQueue }) {
  const { view } = part;
  const { boards, error, again } = useBoards(view, !queue.size), pictures = usePictures(useMemo(() => picturesOf([...boards?.values() ?? []]), [boards]));
  const { side } = useGroup(view);
  const [asked, ask] = useState<Asked>(), [gone, setGone] = useState<string>(), [making, make] = useState(false);
  const scenes = scenesOf(view), back = view.listUndo?.cause === 'deleteScene' ? view.listUndo : undefined;
  const go = (next: Asked) => asks(view, next) ? ask(next) : lead(queue, next);
  function tile(scene: Scene, i: number) {
    const { id, name, state, shown, music, note } = scene, board = boards?.get(id), foes = board && foesOf(board.pieces, pictures), mini = miniOf(board, pictures);
    return <SceneCard key={id} data-testid={testId('prep-scene')} nameMax={maxSceneName} blocked={startWhy(view, scene, board?.pieces.length)} showBlocked={covered(view)} kept={keptWhy(scene)}
      scene={{ id, name, status: state, shown, map: { ...mini, ...(board?.ground === 'drawn' && { ground: <Landscape /> }) }, foes, ...(board && { waves: wavesOf(board), ...tileLevels(reckon(boardParts(board), side)) }), ...(music && { music: msg('Музыка сцены') }), ...(note && { note }) }}
      end={scenes.length < 2 ? 'only' : !i ? 'first' : i === scenes.length - 1 ? 'last' : undefined}
      onOpen={() => openPrep({ page: 'scene', scene: id })} onStart={() => go({ way: 'start', scene })} onShow={() => go({ way: 'show', scene })}
      onName={name => queue.push({ ask: ({ locations }) => { const now = locations?.find(one => one.id === id); return now && now.name !== name ? { type: 'updateScene', id, name, music: now.music } : undefined; } })}
      onCopy={() => queue.push({ ask: ({ locations }) => locations?.some(one => one.id === id) ? { type: 'copyScene', id, prep: true } : undefined })}
      onMove={by => queue.push({ ask: view => moveCommand(scenesOf(view), id, by) })}
      onDelete={() => queue.push({ key: 'delete:' + id, ask: ({ locations }) => locations?.some(one => one.id === id) ? { type: 'deleteScene', id } : undefined, done: () => setGone(name) })} />;
  }
  return <>
    <PrepTop {...part}>
      <ToolButton className="prep-new" data-testid={testId('prep-new-scene')} variant="primary" sign="plus" hint={making ? msg('Закрыть') : msg('Новая сцена. Игроки её не видят')} aria-expanded={making} onClick={() => { setGone(undefined); make(!making); }}>{msg('Новая сцена')}</ToolButton>
    </PrepTop>
    {gone && back && <p className="prep-gone" role="status" data-testid={testId('prep-gone')}><Sign id="trash" size={18} /><span>{msg`Сцена «${gone}» удалена.`}</span>
      <Button variant="secondary" data-part="return" onClick={() => queue.push({ key: 'return', ask: ({ listUndo }) => listUndo?.id === back.id ? { type: 'undo', id: back.id } : undefined, done: () => setGone(undefined) })}>{msg('Вернуть')}</Button></p>}
    <main className="prep-scenes" aria-label={msg('Сцены')} aria-busy={!boards && !error}>
      {making && <NewScene queue={queue} maps={mapsOf(scenes, boards, pictures)} onClose={() => make(false)} />}
      {error && <div className="prep-wait"><p role="alert">{msg('Не удалось прочитать, кто стоит в сценах. Проверьте связь со столом.')}</p><Button variant="secondary" onClick={again}>{msg('Повторить')}</Button></div>}
      {!boards && !error ? <p className="prep-wait" role="status">{msg('Открываем сцены…')}</p>
        : scenes.length ? <div className="prep-scene-grid">{scenes.map(tile)}</div>
        : <div className="prep-none"><p>{msg('Сцен ещё нет. Заведите первую: игроки её не увидят, пока вы не нажмёте «Показать» или «Начать».')}</p></div>}
    </main>
    {asked && <LeadWindow view={view} asked={asked} queue={queue} onClose={() => ask(undefined)} />}
  </>;
}
