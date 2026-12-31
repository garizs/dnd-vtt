import { msg } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@garizs/dnd-ui/Button';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { embedUrl, watchUrl, type YouTubeTrack } from '@vtt/shared/table/youtube.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { GmUi } from './Ui.tsx';
import './soundtrack.css';

// Keep the YouTube document on its own origin, outside the GM's JS and storage.
// Only mount when the player can actually be seen, including after a modal closes.
function Video({ src }: { src: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [start, setStart] = useState(false);
  useEffect(() => {
    if (start) return;
    let visible = false;
    function check() {
      if (visible && !document.hidden && !document.querySelector('dialog[open]')) setStart(true);
    }
    const observer = new IntersectionObserver(entries => {
      visible = entries[0]!.intersectionRatio > .5;
      check();
    }, { threshold: .51 });
    observer.observe(host.current!);
    const dialogs = new MutationObserver(check);
    dialogs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
    document.addEventListener('visibilitychange', check);
    return () => {
      observer.disconnect();
      dialogs.disconnect();
      document.removeEventListener('visibilitychange', check);
    };
  }, [start]);
  return <div className="music-frame" ref={host}>
    {start ? <iframe title={msg("YouTube · музыка локации")} src={src} allow="autoplay; encrypted-media; picture-in-picture"
      referrerPolicy="strict-origin-when-cross-origin" /> : <Sign id="music" size={26} />}
  </div>;
}

/** The music of the scene, on both screens of the GM. */
export function Soundtrack({ music }: { music: YouTubeTrack }) {
  const [off, setOff] = useState(false);
  const [attempt, setAttempt] = useState(0);
  return <GmUi style={{ display: 'contents' }}>{off
    ? <Button className="music-resume" data-testid={testId('soundtrack-resume')} onClick={() => setOff(false)}><Sign id="play" size={18} />{msg('Включить музыку')}</Button>
    : <aside className="soundtrack" data-testid={testId('soundtrack')}>
      <header>
        <Sign id="music" size={18} /><strong>{msg('Музыка локации')}</strong>
        <ToolButton sign="refresh" signSize={17} hint={msg("Запустить заново")} onClick={() => setAttempt(n => n + 1)} />
        <ToolButton data-testid={testId('soundtrack-stop')} sign="close" signSize={17} hint={msg("Остановить музыку")} onClick={() => setOff(true)} />
      </header>
      <Video key={attempt} src={embedUrl(music)} />
      <p>{msg('Если звука нет, нажмите ▶ в плеере.')}</p>
      <a href={watchUrl(music)} target="_blank" rel="noopener noreferrer" onClick={() => setOff(true)}>{msg('Открыть на YouTube ')}<Sign id="link" size={14} /></a>
    </aside>}</GmUi>;
}
