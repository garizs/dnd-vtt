import { Button } from '@garizs/dnd-ui/Button';
import { useEffect, useLayoutEffect, useState } from 'react';
import { Maximize, Minimize, X } from 'lucide-react';
import type { Bad } from '@vtt/shared/table/field.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { deathOf } from '../../sheet/play-events.ts';
import { marksOf } from '../../sheet/play-marks.ts';
import { useDeathRoll } from '../../sheet/PlayDown.tsx';
import { GmPause } from '../gm/GmPause.tsx';
import { GmRest } from '../gm/GmRest.tsx';
import { GmScreen } from '../gm/GmScreen.tsx';
import { trial } from '../mode.ts';
import { Prep } from '../prep/Prep.tsx';
import { TvScreen } from '../tv/TvScreen.tsx';
import { Avatar } from './Board.tsx';
// First of the table's own: it clears the address of what only the start needs.
import { mode, room, useTable, type Send } from './connection.ts';
import { Dice } from './Dice.tsx';
import { DisplayLobby, Intermission } from './DisplayLobby.tsx';
import { Editor } from './Editor.tsx';
import { EndingWord, useEnding } from './Ending.tsx';
import { Covered, Entry, hasGameSheet } from './Entry.tsx';
import { useHealthPanel } from './HealthPanel.tsx';
import { GuestWindow } from './GuestWindow.tsx';
import { heroOf } from './hero-walk.ts';
import { msg } from './i18n.ts';
import { LinkNotes } from './LinkNotes.tsx';
import { canChangeWay, waysOf } from './movement-modes.ts';
import { MovementModeSelect } from './MovementModeSelect.tsx';
import { rememberCode } from './played-codes.ts';
import { FigureLegend, PlayerSignals, SignalSettings } from './PlayerSignals.tsx';
import { PlayGuest, type GuestPart } from './PlayGuest.tsx';
import { SheetQuestion } from '../../sheet/SheetQuestion.tsx';
import { DisplayShow } from './Presentation.tsx';
import { foldRest } from './rest-fold.ts';
import { RestGuest } from './RestGuest.tsx';
import { called } from './return-request.ts';
import { ru } from './ru.ts';
import { Slots } from './Slots.tsx';
import './style.css';
import './display.css';

type TableProps = { view: View; images: Map<string, string>; send: Send; disabled: boolean; error: string; bad?: Bad };

function Display({ view, images, offline }: Pick<TableProps, 'view' | 'images'> & { offline?: boolean }) {
  if (view.presentation) return <DisplayShow view={view} images={images} />;
  return <TvScreen {...{ view, images, offline }} invite={view.invite && <DisplayLobby view={view} images={images} />} />;
}

/** The address line of the browser takes a fifth of a phone lying on its side. Not every browser gives it away. */
function FullScreen() {
  const [on, turn] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const change = () => turn(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  if (!document.fullscreenEnabled) return null;
  return <Button aria-pressed={on} onClick={() => void (on ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}>
    {on ? <Minimize /> : <Maximize />}{on ? msg('Выйти из полного экрана') : msg('Полный экран')}</Button>;
}

/** What the sheet would keep for the hero of a guest: free dice, slots, the look and the marks of the turn. Lies over the map of the fight. */
function GuestTools({ view, images, send, disabled, error, close, part }: TableProps & { close(): void; /** Straight to the look or the dice, and from there back to the map. */ part: GuestPart }) {
  const look = part === 'look';
  const me = heroOf(view)!, [editing, edit] = useState(look), leave = () => look ? close() : edit(false), ways = !me.away && me.movement && canChangeWay(view, me) ? waysOf(view, me) : [];
  const alert = error && <small role="alert">{error}</small>;
  if (part === 'dice') return <Dice {...{ view, send, disabled, error }} onClose={close} />;
  if (editing) return <GuestWindow key="look" title={ru.look} close={leave}>
    <Editor lockSpeed={!!view.initiative} token={me} src={images.get(me.portrait ?? '')} send={send} disabled={disabled} done={leave} />
    {alert}
  </GuestWindow>;
  return <GuestWindow title={me.name} close={close}>
    <div className="guest-marks">
      <Button data-testid={testId('hero-look')} onClick={() => edit(true)}><Avatar token={me} images={images} />{ru.look}</Button>
      <Dice {...{ view, send, disabled, error }} />
      <Slots token={me} {...{ send, disabled, error }} />
      {ways.length > 1 && <MovementModeSelect {...{ actor: me, view, send, disabled }} />}
      {marksOf(view, me).map(({ key, label, hint, command }) => <Button key={key} disabled={disabled} title={hint}
        data-testid={key === 'inspiration' ? testId('spend-inspiration') : undefined} onClick={() => send(command)}>{label}</Button>)}
      <FullScreen />
    </div>
    <FigureLegend view={view} />
    <SignalSettings />
    {alert}
  </GuestWindow>;
}

/** A hero with a sheet has come back by his nickname through the page that has none. His spells and things are there,
 * so the phone goes over to the sheet with the same nickname. */
function useSheetWay(view?: View) {
  const lost = mode === 'play' && !!view?.sheet;
  useEffect(() => {
    const { code, nickname } = called;
    if (!lost || !code || !nickname) return;
    void hasGameSheet().then(ok => { if (ok) location.replace('/sheet/?' + new URLSearchParams({ code, nick: nickname, return: '' })); });
  }, [lost]);
}

/** The phone of a hero without a sheet: one screen in a fight and between the fights. */
function PhoneScreen(props: TableProps & { offline?: boolean }) {
  const { view } = props, word = useEnding(view), hp = useHealthPanel(view, props.send, props.disabled, props.error);
  // The die that has raised the hero is seen to its end.
  const [resting, rest] = useState(false), camp = view.rest?.phase === 'gather' || view.rest?.phase === 'rest';
  const { flying, signs } = useDeathRoll(heroOf(view)!), fight = !!(view.initiative || view.initiativeCall || view.muster || word || deathOf(view) || flying || signs);
  // The fight takes the screen from the window of the hit points. The last change can still be taken back.
  useLayoutEffect(() => { if (fight) hp.close(); }, [fight]);
  return <>
    <PlayGuest {...props} view={view} hp={hp} tools={(close, part) => <GuestTools {...props} close={close} part={part} />}
      onRest={() => { if (camp) foldRest(); else rest(true); }} />
    <RestGuest view={view} images={props.images} send={props.send} disabled={props.disabled} asking={resting} ask={rest} />
    <EndingWord word={word} />
  </>;
}

/** The screen of the GM, in a fight and between the fights. */
function MasterScreen(props: TableProps) {
  const { view, images, send, disabled } = props, word = useEnding(view.live ?? view.preview);
  return <>
    <GmScreen {...props} />
    <GmPause view={view} send={send} disabled={disabled} />
    {/* The group may rest while the GM looks at a fight left in another scene. */}
    <GmRest view={view} images={images} send={send} disabled={disabled} />
    <EndingWord word={word} small />
  </>;
}

export function App() {
  const { view, send, status, busy, images, error, bad, setError, choices, take } = useTable();
  const offline = status === 'offline' || status === 'connecting';
  const [played, play] = useState(false);
  if (view && !played) play(true);
  useSheetWay(view);
  useEffect(() => { if (played && mode === 'play') rememberCode(room); }, [played]);
  const message = offline ? ru[status] : error;
  const props = { images, send, disabled: busy || offline, error: message, bad };
  useEffect(() => { document.title = ru[mode] + ' · ' + ru.title; }, []);
  return <PlayerSignals view={mode === 'play' ? view : undefined} status={status}>
    {view ? <div inert={offline} data-testid={testId('table-screen')} data-offline={offline || undefined}>
      {mode === 'gm' ? <><MasterScreen key={view.campaign?.id} view={view} {...props} />{!trial && <Prep key={'prep:' + view.campaign?.id} view={view} images={images} send={send} disabled={props.disabled} error={offline ? message : ''} refusal={error} />}</>
        : mode === 'display' ? view.paused ? <Intermission view={view} images={images} />
          : <Display key={view.locationId} view={view} offline={offline} {...props} />
        : view.fogged || view.paused || view.aside ? <>
          <Covered view={view} images={images} />
          {view.rest && <RestGuest view={view} {...props} />}
          {/* The table goes on asking behind the curtain: the guest answers here, as the one with a sheet does in it. */}
          <SheetQuestion {...{ view, send, bad }} disabled={props.disabled} map={false} onMap={false} onCall={() => {}} />
        </> : <PhoneScreen key={view.locationId} view={view} offline={offline} {...props} />}
      {/* Stays behind a picture and the curtain: taken off, it would forget who had been here. */}
      {mode !== 'play' && <LinkNotes view={view} tv={mode === 'display'} />}
    </div> : <Entry {...{ status, send, error, choices, take, played }} disabled={props.disabled} />}
    {message && <div className="toast" data-screen={mode} role="alert" data-testid={testId('notice')}>{message}{!offline && <button className="icon" data-testid={testId('notice-close')} onClick={() => setError('')}><X /></button>}</div>}
  </PlayerSignals>;
}
