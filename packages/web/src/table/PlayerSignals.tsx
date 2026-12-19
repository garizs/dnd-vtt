import { msg } from './i18n.ts';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Bell, ChevronDown, Hourglass, Shapes, Swords, Wifi, WifiOff } from 'lucide-react';
import type { View } from '../../../shared/src/table/protocol.ts';
import { emblems } from './HeroSymbol.tsx';
import { participants } from './Initiative.tsx';
import './player-signals.css';

const storage = 'dnd.player.signals.v1';
const names = { alerts: msg('Показывать ход и очередь'), tone: msg('Звук в начале хода'), wake: msg('Не гасить экран') };
type Options = Record<keyof typeof names, boolean>;
type Status = 'ready' | 'offline' | 'connecting' | 'guest';
const Settings = createContext<{
  options: Options; toggle: (name: keyof Options) => void; held: boolean;
} | null>(null);

function saved(): Options {
  try {
    const parsed = JSON.parse(localStorage.getItem(storage) ?? '{}');
    return { alerts: parsed.alerts === true, tone: parsed.tone === true, wake: parsed.wake !== false };
  } catch { return { alerts: false, tone: false, wake: true }; }
}

// The browser may release the lock itself or finish a request after the
// tab has already gone into the background. Never retain that stale lock.
function useScreen(active: boolean) {
  const [visible, show] = useState(!document.hidden);
  const [held, hold] = useState(false);
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let generation = 0;
    function release() {
      generation++;
      if (lock) void lock.release().catch(() => {});
      lock = undefined;
      hold(false);
    }
    function hide() { show(false); release(); }
    async function sync() {
      if (document.hidden) return hide();
      show(true);
      if (!active || !navigator.wakeLock || lock) return;
      const request = ++generation;
      try {
        const sentinel = await navigator.wakeLock.request('screen');
        if (request !== generation || document.hidden) return void sentinel.release().catch(() => {});
        lock = sentinel;
        hold(!sentinel.released);
        sentinel.addEventListener('release', () => {
          if (lock === sentinel) { lock = undefined; hold(false); }
        }, { once: true });
      } catch { /* Requires a secure context and sufficient battery. */ }
    }
    void sync();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', sync);
      release();
    };
  }, [active]);
  return { visible, held };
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
  const { visible, held } = useScreen(playing && options.wake);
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
  const next = view?.self && !mine && view.initiative && participants(view).next?.id === view.self;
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
  return <Settings.Provider value={view ? { options, toggle, held } : null}>
    {children}
    {view && <span className="player-link" data-testid="player-link" data-status={status} role="status" aria-label={label}>
      {online ? <Wifi /> : <><WifiOff />{label}</>}
    </span>}
    {foreground && notice && notice === cue && view?.initiative && (mine
      ? <button type="button" className="player-now" data-testid="player-now" onClick={() => announce('')}>
          <span className="player-now-badge"><Swords /></span>
          <span>{msg('Раунд ')}{view.initiative.round}</span>
          <strong role="alert">{msg('Твой ход')}</strong>
          <span>{msg('Коснись, чтобы продолжить')}</span>
        </button>
      : <div className="player-next" role="status" data-testid="player-next"><Hourglass />{msg('Ты следующий')}</div>)}
  </Settings.Provider>;
}

export function FigureLegend({ view }: { view: View }) {
  const visible = new Set(view.tokens.flatMap(t => !t.hidden && t.figure?.emblem ? [t.figure.emblem] : []));
  return <details className="player-signals" data-testid="figure-legend">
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
  const { options, toggle, held } = settings;
  return <details className="player-signals" data-testid="player-signals">
    <summary><Bell />{msg('Сигналы хода')}<span>{options.alerts ? msg('Вкл.') : msg('Выкл.')}</span><ChevronDown /></summary>
    {(['alerts', 'tone', 'wake'] as const).map(name => name === 'tone' && !options.alerts ? null :
      <label key={name}>
        <input type="checkbox" data-testid={'player-option-' + name} checked={options[name]}
          disabled={name === 'wake' && !navigator.wakeLock} onChange={() => toggle(name)} />
        {name === 'alerts' && typeof navigator.vibrate === 'function' ? msg('Ход, очередь и вибрация') : names[name]}
      </label>)}
    {options.wake && <small>{held ? msg('Экран включён, пока открыта игра.')
      : msg('Браузер не удерживает экран. Он может погаснуть.')}</small>}
  </details>;
}
