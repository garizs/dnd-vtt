import { msg } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Music2, Play, RotateCcw, Square } from 'lucide-react';
import { embedUrl, watchUrl, type YouTubeTrack } from '@vtt/shared/table/youtube.ts';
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
      referrerPolicy="strict-origin-when-cross-origin" /> : <Music2 />}
  </div>;
}

export function Soundtrack({ music }: { music: YouTubeTrack }) {
  const [off, setOff] = useState(false);
  const [attempt, setAttempt] = useState(0);
  if (off) return <button className="music-resume" onClick={() => setOff(false)}><Play />{msg('Включить музыку')}</button>;
  return <aside className="soundtrack" data-testid="soundtrack">
    <header>
      <Music2 /><strong>{msg('Музыка локации')}</strong><span className="spacer" />
      <button className="icon" title={msg("Запустить заново")} onClick={() => setAttempt(n => n + 1)}><RotateCcw /></button>
      <button className="icon" title={msg("Остановить музыку")} onClick={() => setOff(true)}><Square /></button>
    </header>
    <Video key={attempt} src={embedUrl(music)} />
    <p>{msg('Если звука нет, нажмите ▶ в плеере.')}</p>
    <a href={watchUrl(music)} target="_blank" rel="noopener noreferrer" onClick={() => setOff(true)}>
      {msg('Открыть на YouTube ')}<ExternalLink />
    </a>
  </aside>;
}
