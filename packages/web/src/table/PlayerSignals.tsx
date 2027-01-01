import { msg } from './i18n.ts';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { IconButton } from '@garizs/dnd-ui/Button';
import { Bell, ChevronDown, Hourglass, Shapes, Swords, WifiOff, X } from 'lucide-react';
import { advanceInitiative } from '../../../shared/src/table/initiative.ts';
import type { View } from '../../../shared/src/table/protocol.ts';
import { testId } from '../../../shared/src/table/test-ids.ts';
import { holdPlan, refusal, wentDark, type Hold } from './awake.ts';
import type { useTable } from './connection.ts';
import { emblems } from './HeroSymbol.tsx';
import { quietVideo } from './quiet-video.ts';
import './player-signals.css';

const storage = 'dnd.player.signals.v1', toldKey = 'dnd.screen.told.v1';
const darkWord = msg('Экран этого телефона может гаснуть сам. Android: Настройки, Экран, Тайм-аут экрана. iPhone: Настройки, Экран и яркость, Автоблокировка.');
const names = { alerts: msg('Показывать ход и очередь'), tone: msg('Звук в начале хода'), wake: msg('Не гасить экран') };
type Options = Record<keyof typeof names, boolean>;
type Status = ReturnType<typeof useTable>['status'];
const Settings = createContext<{
  options: Options; toggle: (name: keyof Options) => void; screen: string;
} | null>(null);

function saved(): Options {
  try {
    const parsed = JSON.parse(localStorage.getItem(storage) ?? '{}');
    return { alerts: parsed.alerts === true, tone: parsed.tone === true, wake: parsed.wake !== false };
  } catch { return { alerts: false, tone: false, wake: true }; }
}

/** Whose turn comes after this one, without those who are down. */
function nextIn({ tokens, initiative, turn }: View) {
  if (!initiative || !turn || !initiative.order.includes(turn)) return;
  const standing = new Set(tokens.filter(t => !t.defeated).map(t => t.id)), out = new Set(initiative.order.filter(id => !standing.has(id)));
  return advanceInitiative({ ...initiative, scores: initiative.scores ?? {} }, turn, out).turn;
}

/** 0 while the page is away, a new number after each return. The phone may fall asleep before React has drawn
 * the absence, and without the number whatever the browser had let go would never be asked for again. */
function useReturns(leave: () => void) {
  const [since, show] = useState(document.hidden ? 0 : 1);
  const left = useRef(leave);
  left.current = leave;
  useEffect(() => {
    let here = !document.hidden, count = 1;
    show(here ? count : 0);
    function hide() {
      if (!here) return;
      here = false;
      left.current();
      show(0);
    }
    function sync() {
      if (document.hidden) return hide();
      if (here) return;
      here = true;
      show(++count);
    }
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', sync);
    };
  }, []);
  return since;
}

// The browser may release the lock itself or finish a request after the
// tab has already gone into the background. Never retain that stale lock.
function useLock(active: boolean, since: number) {
  const [state, set] = useState<'held' | 'refused'>();
  useEffect(() => {
    if (!active) return;
    let lock: WakeLockSentinel | undefined, over = false;
    navigator.wakeLock.request('screen').then(sentinel => {
      if (over) return void sentinel.release().catch(() => {});
      lock = sentinel;
      set(sentinel.released ? undefined : 'held');
      sentinel.addEventListener('release', () => {
        // Leaving the page always ends the lock. On a page in sight it is the phone that takes it back.
        if (!over) set(document.hidden ? undefined : 'refused');
      }, { once: true });
    }, () => { if (!over) set('refused'); /* Requires sufficient battery. */ });
    return () => {
      over = true;
      void lock?.release().catch(() => {});
      set(undefined);
    };
  }, [active, since]);
  return state;
}

/** Keeps the screen on: by the browser's own lock, and at a plain address, where there is none, by a silent video in a fight. */
function useScreen({ options, fight, playing }: { options: Options; fight: boolean; playing: boolean }) {
  const native = !!navigator.wakeLock;
  const [touched, touch] = useState(false), [failed, fail] = useState(false), [running, run] = useState(false);
  const [told, remember] = useState(() => { try { return localStorage.getItem(toldKey) !== null; } catch { return false; } });
  const [word, say] = useState(false);
  const video = useRef<HTMLVideoElement>(null), finger = useRef(performance.now());
  const since = useReturns(() => {
    const still = performance.now() - finger.current;
    // A computer has no screen timeout of this kind, there it was another tab.
    if (fight && !told && wentDark({ plan, refused: lock === 'refused', still }) && matchMedia('(pointer: coarse)').matches) say(true);
  });
  const visible = since > 0;
  const plan: Hold = fight || playing ? holdPlan({ options, fight, visible, native, touched, failed }) : 'off';
  const lock = useLock(plan === 'native', since);

  function play(tapped: boolean) {
    const node = video.current;
    if (!node?.paused) return;
    node.play().then(() => touch(true), (error: DOMException) => {
      const answer = refusal(error.name, tapped);
      if (answer === 'touch') touch(false);
      else if (answer === 'failed') fail(true);
    });
  }
  useEffect(() => {
    // Unlocking the phone took a finger, and a hold that has only begun has not failed yet.
    finger.current = performance.now();
    if (plan === 'video') play(false);
    else if (plan !== 'touch') {
      video.current?.pause();
      run(false); // The switched off setting takes the video away together with its events.
    }
  }, [plan, since]);
  useEffect(() => {
    if (plan !== 'video' || running) return;
    // A call or another sound has stopped it. The shortest screen timeout is three times longer than this.
    const again = window.setInterval(() => play(false), 5000);
    return () => window.clearInterval(again);
  }, [plan, running]);
  useEffect(() => {
    function tap(event: Event) {
      finger.current = performance.now();
      // A press is not yet a consent to sound. The end of a touch is one in some browsers and not after a scroll, so only a click is final.
      if (native || event.type === 'pointerdown') return;
      if (plan === 'touch' || plan === 'video') play(event.type === 'click' && event.isTrusted);
      else touch(true);
    }
    const kinds = ['pointerdown', 'touchend', 'click'];
    for (const kind of kinds) window.addEventListener(kind, tap, { capture: true, passive: true });
    return () => { for (const kind of kinds) window.removeEventListener(kind, tap, { capture: true }); };
  }, [native, plan]);
  useEffect(() => { if (failed && fight && options.wake && !told) say(true); }, [failed, fight, options.wake]);

  return {
    visible,
    /** Shown once on this phone. Only what the player could really see counts as said. */
    word: word && visible,
    heard() {
      remember(true);
      try { localStorage.setItem(toldKey, '1'); } catch { /* This session only. */ }
    },
    close: () => say(false),
    state: native ? lock === 'held' ? msg('Экран включён, пока открыта игра.') : msg('Браузер не удерживает экран. Он может погаснуть.')
      : failed || told ? darkWord
      : running ? msg('Экран включён, пока идёт бой.')
      // A call or another sound may have stopped the video, and a touch starts it again.
      : plan !== 'off' ? msg('Экран удержится после первого касания.')
      : msg('Экран удержится в бою, после первого касания.'),
    // Without the attribute "loop" and not muted: with either of them the phone goes to sleep all the same.
    video: !native && options.wake && <video ref={video} playsInline disableRemotePlayback preload="auto" aria-hidden="true" tabIndex={-1}
      data-part="screen-video" style={{ position: 'fixed', left: 0, bottom: 0, width: 1, height: 1, pointerEvents: 'none' }}
      onPlaying={() => run(true)} onPause={() => run(false)} onEnded={() => play(false)}
      onTimeUpdate={e => { const node = e.currentTarget; if (node.currentTime > node.duration / 2) node.currentTime = 0; }}>
      <source src={quietVideo.mp4} type="video/mp4" />
      <source src={quietVideo.webm} type="video/webm" onError={() => fail(true)} />
    </video>,
  };
}

/** Between the pages of actions and the arc for either hand. Everything but the cross lets a touch through to the field. */
function ScreenWord({ heard, close }: { heard(): void; close(): void }) {
  useEffect(() => {
    heard();
    function key(event: KeyboardEvent) { if (event.key === 'Escape') close(); }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  return <div className="player-next" role="status" data-part="screen-word" style={{
    display: 'block', top: 'calc(env(safe-area-inset-top) + 82px)', width: 'clamp(220px, 100vw - 480px, 420px)', boxSizing: 'border-box',
    padding: '8px 4px 8px 12px', whiteSpace: 'normal', fontSize: 13, lineHeight: 1.35,
  }}>
    <IconButton label={msg('Закрыть')} onClick={close} style={{
      float: 'right', display: 'grid', placeItems: 'center', width: 44, height: 44, minHeight: 44, margin: '-8px 0 0', padding: 0,
      border: 0, background: 'none', color: 'inherit', pointerEvents: 'auto',
    }}><X /></IconButton>
    {darkWord}
  </div>;
}

function chime(audio: AudioContext) {
  for (const [i, hz] of [523, 784].entries()) {
    const start = audio.currentTime + i * .12;
    const note = audio.createOscillator(), gain = audio.createGain();
    note.frequency.value = hz;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(.09, start + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, start + .38);
    note.connect(gain).connect(audio.destination);
    note.start(start);
    note.stop(start + .4);
  }
}

export function PlayerSignals({ view, status, children }: { view?: View; status: Status; children: ReactNode }) {
  const [options, change] = useState(saved);
  const playing = !!view?.self && !view.paused && status === 'ready';
  // The last view stays while there is no connection: a phone gone dark would not come back by itself.
  // Heroes taking their places are collecting the initiative too, and it can be collected without any places.
  const fight = !!view?.self && !!(view.initiative || view.initiativeCall);
  const screen = useScreen({ options, fight, playing }), { visible } = screen;
  const audio = useRef<AudioContext | null>(null);
  const sound = !!view && options.alerts && options.tone;
  function unlock() {
    try {
      audio.current ??= new AudioContext();
      if (audio.current.state !== 'running') void audio.current.resume().catch(() => {});
    } catch { /* Visual alerts still work without audio. */ }
  }
  useEffect(() => {
    if (!sound) return;
    // Browsers require a fresh user gesture after a cold launch.
    window.addEventListener('click', unlock);
    return () => {
      window.removeEventListener('click', unlock);
      void audio.current?.close().catch(() => {});
      audio.current = null;
    };
  }, [sound]);
  function toggle(name: keyof Options) {
    const updated = { ...options, [name]: !options[name] };
    if (updated.alerts && updated.tone) unlock();
    change(updated);
    try { localStorage.setItem(storage, JSON.stringify(updated)); } catch { /* This session only. */ }
  }

  const mine = view?.self && view.turn === view.self;
  const next = view?.self && !mine && view.initiative && nextIn(view) === view.self;
  const cue = view?.initiative && (mine || next) && !view.initiativeCall
    ? [view.locationId, view.self, view.initiative.round, view.turn, mine ? 'now' : 'next'].join('/') : '';
  const [notice, announce] = useState('');
  const last = useRef('');
  // A repeated snapshot, a resource edit or a reconnection is not a new turn.
  const foreground = playing && visible;
  useEffect(() => {
    announce('');
    if (!foreground) return;
    if (!options.alerts || !cue) { last.current = cue; return; }
    if (cue === last.current) return;
    const start = window.setTimeout(() => {
      if (document.hidden) return;
      last.current = cue;
      announce(cue);
      if (mine) {
        try { navigator.vibrate?.([90, 60, 90]); } catch { /* Unsupported or blocked. */ }
        if (audio.current?.state === 'running') {
          try { chime(audio.current); } catch { /* Audio output became unavailable. */ }
        }
      }
    }, 0);
    const end = window.setTimeout(() => announce(''), 6000);
    return () => { clearTimeout(start); clearTimeout(end); };
  }, [foreground, cue, mine, options.alerts]);
  useLayoutEffect(() => {
    if (!notice) return;
    const dismiss = () => announce('');
    function key(event: KeyboardEvent) { if (event.key === 'Escape') dismiss(); }
    // The smaller banner is transparent to input. A tap on a control below
    // it both clears the banner and activates the original control.
    if (!mine) window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('keydown', key);
    };
  }, [notice, mine]);

  const online = status === 'ready';
  const label = online ? msg('Стол на связи') : status === 'connecting' ? msg('Подключение к столу') : msg('Нет связи со столом');
  return <Settings.Provider value={view ? { options, toggle, screen: screen.state } : null}>
    {children}
    {view?.self && screen.video}
    {view && <span className="player-link" data-testid={testId('player-link')} data-status={status} role="status" aria-label={label}>
      {!online && <><WifiOff />{label}</>}
    </span>}
    {foreground && notice && notice === cue && view?.initiative && (mine
      ? <button type="button" className="player-now" data-testid={testId('player-now')} onClick={() => announce('')}>
          <span className="player-now-badge"><Swords /></span>
          <span>{msg('Раунд ')}{view.initiative.round}</span>
          <strong role="alert">{msg('Твой ход')}</strong>
        </button>
      : <div className="player-next" role="status" data-testid={testId('player-next')}><Hourglass />{msg('Ты следующий')}</div>)}
    {view?.self && screen.word && !notice && <ScreenWord heard={screen.heard} close={screen.close} />}
  </Settings.Provider>;
}

export function FigureLegend({ view }: { view: View }) {
  const visible = new Set(view.tokens.flatMap(t => !t.hidden && t.figure?.emblem ? [t.figure.emblem] : []));
  return <details className="player-signals" data-testid={testId('figure-legend')}>
    <summary><Shapes />{msg('Значки на карте')}<span /><ChevronDown /></summary>
    <small>{msg('Знак слева внизу обозначает сторону. Белая стрелка показывает, куда смотрит фигура.')}</small>
    <div className="legend-keys">
      <span className="piece-key" data-side="party"><i aria-hidden="true" />{msg('Союзник')}</span>
      <span className="piece-key" data-side="enemy"><i aria-hidden="true" />{msg('Противник')}</span>
      <span className="piece-key" data-side="neutral"><i aria-hidden="true" />{msg('Нейтральный')}</span>
    </div>
    {!!visible.size && <>
      <small>{msg('Класс показан справа сверху на карте и рядом с портретом в очереди.')}</small>
      <div className="legend-keys">{[...visible].map(id => {
        const [Icon, name] = emblems[id];
        return <span key={id}><Icon aria-hidden="true" />{name}</span>;
      })}</div>
    </>}
  </details>;
}

export function SignalSettings() {
  const settings = useContext(Settings);
  if (!settings) return null;
  const { options, toggle, screen } = settings;
  return <details className="player-signals" data-testid={testId('player-signals')}>
    <summary><Bell />{msg('Сигналы хода')}<span>{options.alerts ? msg('Вкл.') : msg('Выкл.')}</span><ChevronDown /></summary>
    {(['alerts', 'tone', 'wake'] as const).map(name => name === 'tone' && !options.alerts ? null :
      <label key={name}>
        <input type="checkbox" data-testid={testId(`player-option-${name}`)} checked={options[name]}
          onChange={() => toggle(name)} />
        {name === 'alerts' && typeof navigator.vibrate === 'function' ? msg('Ход, очередь и вибрация') : names[name]}
      </label>)}
    {options.wake && <small data-testid={testId('player-screen')}>{screen}</small>}
  </details>;
}
