import { Button } from '@garizs/dnd-ui/Button';
import { Part, SidePanel, Tip } from '@garizs/dnd-ui/table/EditorPanels';
import { maxSceneNote } from '@vtt/shared/table/protocol.ts';
import { parseYouTube, watchUrl } from '@vtt/shared/table/youtube.ts';
import { msg } from '../../table/i18n.ts';
import { aboutStep } from '../ground-edits.ts';
import type { PrepTool, ToolPart } from './tool.ts';
import { Typed } from './Typed.tsx';

/** The music that starts together with the scene and what the GM has written down for himself. */
export function useAbout({ scene, view, queue }: ToolPart): PrepTool {
  const now = view.locations?.find(({ id }) => id === scene), music = now?.music ?? null;
  return {
    buttons: [{ id: 'about', sign: 'music', name: msg('Музыка и заметка'), hotkey: 'N' }], at: 'about',
    panel: <SidePanel className="prep-side" data-part="about" title={msg('Музыка и заметка')} key={scene}>
      <Part title={msg('Музыка')} data-part="music">
        <Typed label={msg('Ссылка на YouTube')} value={music ? watchUrl(music) : ''} max={300} placeholder="https://youtu.be/…" wrong={text => !text.trim() || parseYouTube(text) ? undefined : msg('Нужна ссылка на одно видео YouTube.')}
          onSave={text => queue.push(aboutStep(scene, { music: parseYouTube(text) }))} />
        <Tip>{music ? msg('Заиграет на вашем компьютере, когда вы покажете сцену или начнёте бой.') : msg('Вставьте ссылку на видео. Музыка играет только на вашем компьютере.')}</Tip>
        {music && <div className="tb-side-buttons"><a href={watchUrl(music)} target="_blank" rel="noopener noreferrer">{msg('Послушать')}</a>
          <Button data-part="silence" variant="secondary" onClick={() => queue.push(aboutStep(scene, { music: null }))}>{msg('Убрать музыку')}</Button></div>}
      </Part>
      <Part title={msg('Заметка себе')} data-part="note">
        <Typed area label={msg('Что не забыть')} value={now?.note ?? ''} max={maxSceneNote} onSave={note => queue.push(aboutStep(scene, { note }))} />
        <Tip>{msg('Видна только вам: здесь и на плитке сцены.')}</Tip>
      </Part>
    </SidePanel>,
  };
}
