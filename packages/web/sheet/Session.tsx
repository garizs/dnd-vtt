import { intent } from '../src/table/battle.ts';
import { no } from '@garizs/dnd-core/refusals';
import { type Character, type TableBridge, fitPortrait, forgetHome, installTableSession, keepSets, leaveTable, nameProblem, seatHero, sheetCopy, LoadHero, SaveHero, SeatFileCard, TableProvider, type TableFile, useCurrent, useStore, type TableCombatProps, type TableInvitationProps, type TableSessionProps, heroProfile as deriveProfile, derive, campaignCharacter, booksReason, type GameFile } from '@garizs/sheet-host';
import { msg } from '../src/table/i18n.ts';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react';
import { heroProfile } from '../../shared/src/table/profile.ts';
import { closedWord, inFight, isAside, type Place } from './closed-word.ts';
import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import { useModal, useNoWindows } from '@garizs/dnd-ui/Sheet';
import { lapsed, type Aiming, type SheetAim } from './sheet-aim.ts';
import { createShelf } from './hero-records.ts';
import { useTableCall, type MapBusy, type TableCall } from './table-call.ts';
import { createSeatedHero, type SeatedHero } from './seated-hero.ts';
import { useFightView } from './useFightView.ts';
import { classEmblem } from '../../shared/src/table/footprint.ts';
import { actionsOf } from '../../shared/src/table/actions.ts';
import type { Bad } from '../../shared/src/table/field.ts';
import { colors, nickname as nicknameRule, type Admission, type HeroChoice, type View } from '../../shared/src/table/protocol.ts';
import { heroFetch, installedSheet, tileSession, useTable, type Send } from '../src/table/connection.ts';
import { isPlayed, rememberCode } from '../src/table/played-codes.ts';
import { heroSeats, sitDown, standUp, type HeroSeat } from '../src/table/hero-seats.ts';
import { waitText } from '../src/table/links.ts';
import { addPlayerSeat, dropPlayerSeat, placeOfSeat, playerSeatKey } from '../src/table/player-seat.ts';
import { followSeat, savedSeats } from '../src/table/saved-seats.ts';
import { EndingWord, useEnding } from '../src/table/Ending.tsx';
import { ru } from '../src/table/ru.ts';
import { parseAddress } from '../../shared/src/table/address.ts';
import { testId } from '../../shared/src/table/test-ids.ts';
import { TableAddress } from './TableAddress.tsx';
import { GameDialog, GameOffer } from './GameTransfer.tsx';
import { HeroName, Landing, Nickname, ReturnHero } from './ReturnHero.tsx';
import { heroOf } from '../src/table/hero-walk.ts';
import { PlayerSignals } from '../src/table/PlayerSignals.tsx';
import { UiRoot } from '@garizs/dnd-ui/Root';
import { uiLabels } from '../src/table/ui-labels.ts';
import { SheetQuestion } from './SheetQuestion.tsx';
import { Rolls } from './Rolls.tsx';
import { DiceHabit } from './PlayDice.tsx';
import { PlayTable } from './PlayTable.tsx';
import { PlayRest, RestEntry } from './PlayRest.tsx';
import { PlayLevel } from './PlayLevel.tsx';
import './session.css';

const invite = new URLSearchParams(location.search).get('code')?.match(/^\d{4}$/)?.[0] ?? '';
const resumeKey = installedSheet ? 'sheet.remote.connected.v1' : 'sheet.connected.v1';
const addressKey = 'sheet.remote.address.v1';
const accessEnded = msg('Мастер закрыл это место. Войти снова можно по QR');
/** The table asks this hero for the initiative. */
function playerCall(view?: View) {
  if (!view?.initiativeCall || !view.self || view.paused || view.fogged) return;
  const me = view.tokens.find(t => t.id === view.self);
  if (me?.kind !== 'hero' || me.defeated || me.hidden) return;
  return true;
}

function savedAddress() {
  if (!installedSheet) return '';
  try { return parseAddress(localStorage.getItem(addressKey) ?? '')?.origin ?? ''; }
  catch { return ''; }
}
function remembered() {
  try { return localStorage.getItem(resumeKey) ?? ''; } catch { return ''; }
}
function remember(id: string) {
  try {
    if (id) localStorage.setItem(resumeKey, id);
    else localStorage.removeItem(resumeKey);
  } catch { /* A blocked browser store still permits this game. */ }
}
type Session = {
  view?: View; send: Send; images: Map<string, string>; disabled: boolean;
  error: string; ready: boolean; bound: boolean; active: boolean; busy: boolean;
  /** Why the table has not taken the own dice. */
  bad?: Bad;
  /** Offline with an unanswered command, which goes out again on return. */
  resending: boolean;
  /** The records of the player that have not reached the table yet. */
  unsent: boolean;
  /** Goes on behind a closed map, when the view is silent about it. */
  fighting: boolean;
  /** The fight has the screen, from the call to it till its last word is gone. */
  called: boolean;
  gathering: boolean;
  enterCombat: RefObject<(() => void) | null>;
  /** The player has sat down and has not seen the map yet, and now it is open. arrived: he is on it. */
  entering: boolean; arrived: () => void;
  focusInitiative?: () => void;
  /** The new battle screen is on. It shows the questions itself. Returns how to close it. */
  openScreen: () => () => void;
  /** Leads to the map and back again, for a question of the table. */
  tableCall: TableCall;
  /** What is on the map now: whoever has answered is not taken away from it yet. */
  tellBusy: (what: MapBusy) => void;
  /** Where the selected hero is played, and how to take him back from another phone. */
  place: Place; take: () => void;
  /** The code from the QR, as long as it is of the campaign that is on. */
  code: string;
  /** The table hears a way in from this phone now. */
  open: boolean; choices?: HeroChoice[];
  /** The table has let the player in, and the hero is not on the screen yet. problem: why he could not be opened. */
  landing?: { problem: string; again: () => void };
  /** The hero the table has now does not open here, and the sheet shows the one from before. problem: why. */
  stuck?: { problem: string; again: () => void };
  /** The player looks at his other heroes, and the one of the table waits for him. */
  aside: boolean; setAside: (on: boolean) => void;
  preview: (file: GameFile) => void;
  request: (borrow: boolean) => void;
  endpoint: string; unavailable: boolean; connect: (origin: string, file?: GameFile) => void; leave: () => void;
  /** The way in is given up. A phone that remembers a place goes on waiting for it. */
  cancel: () => void;
  /** The place this phone remembers, see placeOf. waiting: it waits for this place, and no other way in has been started. */
  resume: string; waiting: boolean;
  /** The GM has allowed a new level, and there is no fight. */
  level?: TableBridge['level'];
  /** What is being aimed on the map from a card of the sheet, and how to begin and to end it. */
  aiming?: Aiming; aimAt: (what: SheetAim) => void; endAim: (state: 'back' | 'done') => void;
  /** Why nothing can be aimed now: there is no map, or the places before a fight are being taken. */
  unaimed?: string;
  /** Counts the forms of the way in that are on the screen. */
  countForms: Dispatch<SetStateAction<number>>;
};
const Context = createContext<Session | null>(null);
export const useSession = () => useContext(Context)!;

function GameImport() {
  const { active, open, view, busy, preview, request, code, aside, setAside, leave } = useSession();
  const selected = useCurrent(), [joining, setJoining] = useState(false);
  // It stays while the table is being called: the form sends the hero itself.
  if (joining && selected) return <GameDialog title={msg('Подключиться к столу')} close={() => setJoining(false)}><Join key={selected.id} c={selected} /></GameDialog>;
  if (aside) return <section className="session-card">
    <p>{msg('Герой этого телефона сидит за столом.')}</p>
    <button type="button" className="primary" data-testid={testId('sheet-to-seat')} onClick={() => {
      // Nobody else is on the screen: the hero of the table opens, or the page says why he is not here.
      setAside(false);
      useStore.getState().select(null);
    }}>{msg('Вернуться к нему')}</button>
    <button type="button" data-testid={testId('sheet-disconnect')} onClick={leave}>{msg('Отключиться')}</button>
  </section>;
  if (active && (!open || view || busy)) return null;
  return <GameOffer code={code} compact={!!selected} preview={preview} request={request} join={selected ? () => setJoining(true) : undefined}
    create={selected ? undefined : () => { useStore.getState().createCharacter(); }} />;
}

/** The table is open, but not to this hero on this phone: why, and what the player can do about it.
 * enter: the ways into the campaign that is on now. */
function Away({ enter }: { enter?: ReactNode }) {
  const { place, busy, error, take, code } = useSession(), word = closedWord(undefined, place);
  // Whoever has scanned a fresh code means this campaign.
  const [entering, setEntering] = useState(!!code);
  // The player may be far down the sheet, and from now on nothing written in it reaches the table.
  const banner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { banner.current?.scrollIntoView({ block: 'nearest' }); }, [place]);
  return <>
    <div className="session-banner" data-testid={testId('sheet-away')} data-place={place} ref={banner}>
      <span role="status">{word}{place === 'taken' && error !== word && <small role="alert">{error}</small>}</span>
      {place === 'taken' && <button type="button" className="primary" data-testid={testId('sheet-take')} disabled={busy} onClick={take}>{msg('Вернуть сюда')}</button>}
      {place === 'elsewhere' && enter && !entering && <button type="button" data-testid={testId('sheet-enter-campaign')} onClick={() => setEntering(true)}>
        {msg('Войти в эту кампанию')}
      </button>}
    </div>
    {place === 'elsewhere' && entering && enter}
  </>;
}
/** There is no map to open or to turn the phone for: the words of the table stand in its place. */
const mapless = (view: View) => !!view.paused || isAside(view);
/** An installed sheet brings its own hero, a page of the table takes him from a file or by the nickname. */
const enterWith = ({ c, sheet }: TableCombatProps) => installedSheet ? <Join key={c.id} c={c} sheet={sheet} /> : <GameImport />;

/** The sheet is of the former hero, and none of its edits is taken: the player has to know it on any page. */
function Stuck({ problem, again }: { problem: string; again: () => void }) {
  return <div className="session-banner" data-testid={testId('sheet-stuck')}>
    <span role="alert"><b>{msg('Герой со стола не открылся, здесь прежний')}</b><small>{problem}</small></span>
    <button type="button" onClick={again}>{msg('Повторить')}</button>
  </div>;
}

/** The table takes this choice with the map closed as well, so the sheet has it beside the d20. */
function DiceMode() {
  const { view, send, disabled } = useSession(), me = view && heroOf(view);
  return me ? <UiRoot className="dice-setting" labels={uiLabels}><DiceHabit {...{ me, send, disabled }} /></UiRoot> : null;
}

function Invitation({ enter, inCombat, ...hero }: TableInvitationProps) {
  const { active, bound, view, disabled, enterCombat, entering, arrived, focusInitiative, error, place, leave, waiting, aside, stuck } = useSession();
  const ended = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (error === accessEnded) ended.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  useLayoutEffect(() => {
    enterCombat.current = enter;
    return () => { enterCombat.current = null; };
  }, [enterCombat, enter]);
  // An open window or the editor is not taken from under the finger: the map comes when it is closed.
  const free = useNoWindows(entering);
  useEffect(() => {
    if (!free) return;
    arrived();
    enter();
  }, [free]);
  if (error === accessEnded) return <div className="session-banner" data-testid={testId('sheet-access-ended')} ref={ended}>
    <span role="alert">{error}</span>
    <button data-testid={testId('sheet-access-ok')} onClick={leave}>{msg('Понятно')}</button>
  </div>;
  if (place !== 'here') return <Away enter={enterWith(hero)} />;
  if (!installedSheet && (invite || aside) && !bound && !inCombat) return <GameImport />;
  // The sheet of the home is open while the one of the table is on his way: nobody should mistake it for him.
  if (installedSheet && active && waiting && !bound && !inCombat) return <div className="session-banner" data-testid={testId('sheet-at-home')}>
    <span role="status">{msg('Герой за столом ещё не загрузился. Открыт домашний лист, его правки за стол не попадут.')}</span>
  </div>;
  if (inCombat || !bound || !view) return null;
  if (stuck) return <Stuck {...stuck} />;
  const closed = closedWord(view, place), waits = waitText(view);
  if (closed && closed !== waits) return <div className="session-banner" data-testid={testId('sheet-closed')}><span role="status">{closed}</span></div>;
  if (disabled) return null;
  if (focusInitiative && view.self) {
    const result = view.initiativeCall?.entries[view.self];
    return <div className="session-banner" data-testid={testId('sheet-banner')}>
      <span role="status"><b>{result ? msg('Инициатива принята · ') + result.total : msg('Мастер собирает инициативу')}</b></span>
      <button className={result ? undefined : 'primary'} data-testid={testId('sheet-score-enter')} onClick={focusInitiative}>
        {msg('Открыть «Бой»')}
      </button>
    </div>;
  }
  if (!view.initiative) return null;
  return <div className="session-banner" data-testid={testId('sheet-banner')}>
    <span role="status"><b>{msg('Идёт бой')}</b><small>{msg`Раунд ${view.initiative.round}`}</small>
      {waits && <small>{waits}</small>}</span>
    <button className="primary" data-testid={testId('sheet-enter')} onClick={enter}>{msg('Вернуться в бой')}</button>
  </div>;
}

function Join({ c, sheet, game }: { c: Character; sheet?: TableCombatProps['sheet']; game?: GameFile }) {
  const { active, connect, open, ready, busy, error, send, view, place, landing, leave, cancel, endpoint, unavailable, code: invited, resume, waiting, countForms } = useSession();
  const [address, setAddress] = useState(endpoint);
  const target = installedSheet ? parseAddress(address)?.origin : '';
  const [code, setCode] = useState(invited);
  // A name the table does not take is mended in this form. Till then it stands there whole.
  const misnamed = !!nameProblem(c.name), [typed, setTyped] = useState<string>();
  const name = misnamed ? typed ?? c.name : c.name;
  const nameless = !misnamed ? undefined : name.trim() ? nameProblem(name) : msg('Напишите имя героя.');
  // What is wrong with the name is said by the name, the rest of the hero is checked without it.
  const hero = useMemo(() => nameless ? { ...c, name: '' } : name === c.name ? c : { ...c, name: name.trim() }, [c, name, nameless]);
  const [known] = useState(() => !game && !installedSheet ? savedSeats().find(row => row.characterId === c.id)?.nickname : undefined);
  const suggested = known ?? name.trim().slice(0, 32).trimEnd();
  // Until the player writes a nickname of his own, it follows the name.
  const [signed, setNickname] = useState<string>(), nickname = signed ?? suggested;
  const [color, setColor] = useState<(typeof colors)[number]>(colors[0]);
  const [submit, setSubmit] = useState(false);
  // The phone waits for its place by itself, and nothing has been started here: there is nothing to give up.
  const idle = waiting && !submit, own = heroIn(resume) === c.id;
  useEffect(() => {
    countForms(n => n + 1);
    return () => countForms(n => n - 1);
  }, [countForms]);
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!error || !active) return;
    if (unavailable) setSubmit(false);
    const frame = requestAnimationFrame(() => notice.current?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, [error, unavailable, active]);
  const derived = useMemo(() => {
    try {
      // The table would take him, and then no phone could open him.
      const lacks = booksReason(hero);
      if (lacks) return { problem: lacks };
      const profile = heroProfile.safeParse(deriveProfile(hero, sheet, true));
      // The profile has no effects in its numbers, the table counts them on top. The player checks what his sheet says.
      if (profile.success) return { profile: { ...profile.data, transferId: game?.transferId }, shown: sheet ?? derive(hero), character: campaignCharacter(hero), short: sheetCopy(hero).short };
      return { problem: msg('Проверьте характеристики и ресурсы перед подключением.') };
    } catch (err) { return { problem: (err as Error).message }; }
  }, [hero, sheet, game]);
  const { profile, shown } = derived;
  useEffect(() => {
    if (!submit || !open || !profile || nameless || view || busy) return;
    setSubmit(false);
    send({
      type: 'join', code, name: profile.name, speed: profile.speed, profile, color,
      emblem: classEmblem.safeParse(c.classes[0]?.classId).data,
      source: derived.character ? { nickname, exportedAt: game?.exportedAt ?? c.updatedAt, character: derived.character,
        // The table says it to the GM before he gives a level.
        ...(derived.short && { short: true }),
        ...(nickname === suggested && { suggested: true }) } : undefined,
      portrait: c.portrait && /^data:image\/jpeg;base64,\/9j\//.test(c.portrait) && c.portrait.length <= 160000
        ? c.portrait : null,
    });
  }, [submit, open, profile, nameless, view, busy, send, color, code, c.classes, c.portrait, nickname, suggested, derived.character, game?.exportedAt, c.updatedAt]);
  if (landing) return <Landing {...landing} leave={cancel} />;
  if (view) return <div className="session-card">
    <b data-testid={testId('sheet-other-hero')}>{msg('Это место связано с другим героем')}</b>
    <p>{msg('Выберите в списке героя, с которым подключались к этому столу.')}</p>
    <button onClick={leave}>{msg('Отключиться')}</button>
  </div>;
  const canJoin = !!profile && !nameless && code.length === 4 && !busy && !submit && target != null
    && nicknameRule.safeParse(nickname).success;
  // The place of the hero is said above the form, here is only what has been refused.
  const problem = derived.problem || (error !== closedWord(undefined, place) ? error : '');
  function join() {
    if (!canJoin || target == null) return;
    setSubmit(true);
    connect(target, game && { ...game, character: hero });
  }
  return <div className="session-card session-join" data-testid={game ? testId('game-preview') : undefined}>
    {installedSheet && <p>{msg('Подключитесь к Wi-Fi мастера. Домой герой вернётся файлом, этот лист останется прежним')}</p>}
    {misnamed && <HeroName value={name} change={setTyped} problem={nameless} />}
    {profile && shown && <div className="session-profile" data-testid={testId('sheet-profile')}>
      <div className="session-name">
        <strong>{nameless ? name : profile.name}</strong>{game && <span>{msg`Уровень ${profile.level}`}</span>}
        <span role="status">{msg('Цвет')} · {ru.colors[colors.indexOf(color)]}</span>
      </div>
      <span data-testid={testId('sheet-profile-hp')}>{msg('Хиты')} {profile.hp.current}/{profile.hp.max}{profile.hp.temp > 0 ? ' +' + profile.hp.temp : ''}</span><span>{msg('КД ')}{shown.ac.value}</span>
      <span data-testid={testId('sheet-profile-initiative')}>{msg('Инициатива ')}{shown.initiative.value >= 0 ? '+' : ''}{shown.initiative.value}</span>
      <span>{shown.speed.value}{msg(' фт')}</span>
      {profile.money && <span>{msg`Золото ${profile.money.gp} зм`}</span>}
    </div>}
    <div className="session-colors" role="group" aria-label={msg("Цвет миниатюры")}>
      {colors.map((value, i) => <button key={value} type="button" data-testid={testId('sheet-color')} data-index={i} aria-label={msg('Цвет ') + (i + 1)}
        title={ru.colors[i]} aria-pressed={color === value} onClick={() => setColor(value)}>
        <span aria-hidden="true" style={{ background: value }}>{color === value && <SystemSymbol id="system:fixed"/>}</span>
      </button>)}
    </div>
    <Nickname value={nickname} change={setNickname} />
    {installedSheet && <TableAddress address={address} setAddress={setAddress} setCode={setCode}
      disabled={(active && !unavailable && !waiting) || busy || !!submit} />}
    <label>{msg('Код с экрана стола')}
      <input type="text" inputMode="numeric" enterKeyHint="go" data-testid={testId('sheet-code')} autoComplete="off" maxLength={4} value={code}
        onKeyDown={event => { if (event.key === 'Enter' && !event.repeat && !event.nativeEvent.isComposing) join(); }}
        placeholder="0000" onChange={event => setCode(event.target.value.replace(/\D/g, ''))} />
    </label>
    {problem && <p ref={notice} role="alert">{problem}</p>}
    <button className="primary" data-testid={testId('sheet-join')} disabled={!canJoin} onClick={join}>
      {submit ? msg('Подключаемся…') : unavailable ? msg('Повторить подключение') : game ? msg('Войти') : msg('Подключиться')}</button>
    {active && !idle && place === 'here' && (!ready || installedSheet || (!!resume && !game)) && <button data-testid={testId('sheet-cancel')} disabled={busy}
      onClick={() => {
        setSubmit(false);
        // The hero is waited for at his own table again, and the form names it.
        if (own) setAddress(savedAddress() || address);
        cancel();
      }}>{installedSheet && ready && !own ? msg('Изменить адрес') : msg('Отмена')}</button>}
  </div>;
}

function GamePreview({ game, close }: { game: GameFile; close: () => void }) {
  return <GameDialog title={msg('Проверка героя')} close={close}><Join c={game.character} game={game} /></GameDialog>;
}

/** The hero of the table is on his way to this page. The player sees why he is not here yet, and is not kept. */
function Waiting() {
  const { place, error, landing, leave, setAside } = useSession();
  return <main className="session-waiting" data-testid={testId('sheet-waiting')}>
    {place !== 'here' ? <Away enter={installedSheet ? undefined : <GameImport />} />
      : landing?.problem ? <Landing {...landing} leave={leave} />
      : <section className="session-card"><p role={error ? 'alert' : 'status'}>{error === readOnlyWarning ? msg('Нет связи со столом. Подключаемся снова.') : error || msg('Открываем героя…')}</p>
        {error === accessEnded && <button type="button" className="primary" data-testid={testId('sheet-access-ok')} onClick={leave}>{msg('Понятно')}</button>}
      </section>}
    <button type="button" data-testid={testId('sheet-to-list')} onClick={() => setAside(true)}>{msg('К списку героев')}</button>
  </main>;
}

function SessionDialog({ close, showMap, c, sheet }: TableSessionProps) {
  const { view, bound, error, leave, unsent, place, resume, waiting, stuck } = useSession();
  const away = place !== 'here', joining = place === 'elsewhere' || (!bound && !away);
  // His own sheet waits for a table that is silent: only «Отключиться» gives the place up.
  const silent = joining && !away && waiting && heroIn(resume) === c.id;
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirm, setConfirm] = useState(false);
  useModal(dialog, () => { if (confirm) cancelExit(); else close(); });
  const disconnect = useRef<HTMLButtonElement>(null), asked = useRef(false);
  // The question stands in the place of the button, so on a low screen it is seen at once.
  useEffect(() => {
    if (!confirm && asked.current) disconnect.current?.focus();
    asked.current = confirm;
  }, [confirm]);
  const cancelExit = () => setConfirm(false);
  return <dialog className="sheet-session-dialog" ref={dialog} aria-labelledby="sheet-session-title" data-testid={testId('sheet-session')}
    onCancel={e => {
      if (e.target !== e.currentTarget) return;
      e.preventDefault();
      if (confirm) cancelExit(); else close();
    }}>
    <div className="session-heading">
      <h2 id="sheet-session-title" data-testid={testId('sheet-session-title')}>{bound && !away ? msg('За столом') : view || away ? msg('Игровой стол') : msg('Подключиться к столу')}</h2>
      <button className="ghost" data-testid={testId('sheet-close-session')} aria-label={msg('Закрыть')} onClick={close}><SystemSymbol id="system:close"/></button>
    </div>
    {away && <Away />}
    {stuck && <Stuck {...stuck} />}
    {joining && <Join key={c.id} c={c} sheet={sheet} />}
    {(!joining || away || silent) && <section className="session-card">
      {!joining && <div className="session-name"><strong>{c.name}</strong></div>}
      {!joining && !away && !confirm && closedWord(view, place) && <p>{closedWord(view, place)}</p>}
      {!joining && !away && error && error !== stuck?.problem && <p role="alert">{error}</p>}
      {bound && !confirm && <div className="list session-file"><SaveHero c={c} /><LoadHero done={close} /></div>}
      {!joining && !away && !confirm && !(view && !view.initiative && mapless(view)) && <button className="primary" data-testid={testId('sheet-show-map')} onClick={showMap}>
        {view?.initiative ? msg('Вернуться в бой') : msg('Открыть карту')}
      </button>}
      {!confirm ? <button ref={disconnect} data-testid={testId('sheet-disconnect')} onClick={() => setConfirm(true)}>{msg('Отключиться')}</button> : <div className="session-leave" role="group" aria-label={msg('Выход из-за стола')}>
        <p>{unsent ? msg('Последние записи ещё не дошли до стола. Они уйдут сами, когда вы вернётесь с этого телефона')
          : msg('Герой останется за столом. Вернуться можно по нику с любого телефона')}</p>
        <button className="primary" data-testid={testId('sheet-exit')} onClick={leave}>{msg('Выйти')}</button>
        <button autoFocus onClick={cancelExit}>{msg('Отмена')}</button>
      </div>}
    </section>}
  </dialog>;
}

/** Earlier versions kept here the numbers of the hero at the table and the versions of his files. */
function sweep() {
  try {
    for (const key of Object.keys(localStorage)) if (/^sheet\.(confirmed|files|rest\.draft)\.v1/.test(key)) localStorage.removeItem(key);
    indexedDB.deleteDatabase('dnd-vtt-files');
  } catch { /* A blocked browser store has nothing to sweep. */ }
}

const readOnlyWarning = msg('Нет связи. Подключаемся снова, пока можно только смотреть.');

/** What has opened the table: a file, the hero of this phone or a nickname. */
type Sent = 'file' | 'sheet' | 'nick';
/** The place of a hero among the keys of this phone. An exported hero keeps his character ID, and a key of an earlier
 * export must not open the table for the next one. */
const placeOf = (id: string, transferId?: string) => transferId ? id + '/' + transferId : id;
const heroIn = (place: string) => place.split('/')[0]!;
/** Earlier versions of the sheet have remembered the number of the hero alone, and have kept him here. */
function rememberedPlace() {
  const place = remembered(), hero = useStore.getState().chars[place];
  return hero ? placeOf(hero.id, hero.transferId) : place;
}
const notUsed = msg('Герой уже за столом и открыт таким, каким был в игре. Взять его из файла можно после боя: меню героя, «Открыть файл»');

/** A blocked browser store throws at the very touch. */
const phoneStore = {
  getItem(key: string) { try { return localStorage.getItem(key); } catch { return null; } },
  setItem: (key: string, text: string) => localStorage.setItem(key, text),
  removeItem: (key: string) => localStorage.removeItem(key),
};
type Brought = NonNullable<ReturnType<Parameters<typeof createSeatedHero>[0]['brought']>>;
/** Everything that does not travel with the records: the sets of spells made without the table and the picture it has not taken. */
async function moveHome(home: Character, seated: Character, commit: SeatedHero['commit']): Promise<string | undefined> {
  const portrait = home.portrait && !seated.portrait ? await fitPortrait(home.portrait).catch(() => undefined) : undefined;
  if (keepSets(seated, home) === seated && !portrait) return;
  return commit(c => {
    const { spellSets, supplement } = keepSets(c, home);
    Object.assign(c, { ...(spellSets && { spellSets }), ...(supplement && { supplement }), ...(portrait && { portrait }) });
  });
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const selected = useStore(s => s.currentId);
  const [game, setGame] = useState<GameFile>();
  // The file the player comes in with.
  const [entry, setEntry] = useState<GameFile>();
  const [arrived, arrive] = useState<{ sent: Sent; admission?: Admission }>();
  const [resume, setResume] = useState(rememberedPlace);
  const [endpoint, setEndpoint] = useState(savedAddress);
  const [active, enable] = useState(!!resume && (!installedSheet || !!endpoint));
  // The place this connection is opened for, see placeOf. Empty: the player is coming in by a nickname.
  const [seat, setSeat] = useState(resume);
  // The place this phone waits for while the player tries another way in.
  const [former, setFormer] = useState('');
  // An installed sheet may be trying the address of another table meanwhile.
  const waiting = !!resume && seat === resume && (!installedSheet || endpoint === (savedAddress() || endpoint));
  const [returning, setReturning] = useState<'return' | 'borrow'>(), [nick, setNick] = useState('');
  // The form has opened with the page, and nobody has touched anything here yet.
  const [straight, setStraight] = useState(false);
  const [attempt, retry] = useState(0);
  const line = JSON.stringify([active, seat, endpoint, attempt]);
  const [opened, setOpened] = useState(line);
  const origin = installedSheet ? endpoint : undefined;
  const heroes = useRef((_moved: boolean): HeroSeat[] => []);
  useLayoutEffect(() => {
    // The player is coming in, or he has chosen this hero himself and nothing has changed since then.
    heroes.current = moved => entry || returning || arrived || (seat !== resume && !moved) ? []
      : heroSeats().filter(row => placeOfSeat(row.seat, origin) !== undefined);
  });
  const table = useTable(active, seat, endpoint, attempt, !!entry, heroes);
  const { send: dispatch, images, busy, resending, error, bad, take, credential } = table;
  // For one frame after the player has turned to another hero the answers are still about the former one.
  useEffect(() => setOpened(line), [line]);
  const { view, status, choices, found } = opened === line ? table
    : { view: undefined, status: 'connecting' as const, choices: undefined, found: undefined };
  const unavailable = installedSheet && active && status === 'offline' && !view;
  const [last, setLast] = useState<View>();
  const ready = status === 'ready' || status === 'guest';
  // The phone chooses the hero. A stale or unrelated view must not bind
  // another character, even if the server sends the ID of a real local hero.
  const hero = heroIn(seat), seated = useStore(s => s.seated?.id === hero ? s.chars[hero] : undefined);
  // Nobody else is on the screen: the hero of the table opens there as soon as he comes.
  const mine = selected ? selected === hero : !!hero;
  // Shown again, the page asks the table anew. In between it is where it was.
  const [at, settle] = useState<Place>('here');
  const now = !active ? 'here' : status === 'elsewhere' || status === 'taken' ? status : status === 'connecting' ? at : 'here';
  if (now !== at) settle(now);
  const place = mine ? now : 'here';
  // The phone has played by the code in its address, and now another campaign is on: that one has a code of its own.
  const [old, expire] = useState(false), spent = status === 'elsewhere' && (last || isPlayed(invite)) ? true : status === 'ready' ? false : old;
  if (spent !== old) expire(spent);
  const code = spent ? '' : invite;
  // The GM has closed the place this phone plays at. The table says it once: a phone that has slept and is back on the
  // line, or has sent something since, hears nothing more. So it is kept until the player goes on or another place opens.
  const [closedSeat, endSeat] = useState<string>();
  const over = status === 'guest' && error === ru.login && !view && mine ? seat : view?.sheet ? undefined : closedSeat;
  if (active && over !== closedSeat) endSeat(over);
  const ended = active && mine && over === seat;
  const candidate = view?.sheet ? view : ended || status === 'guest' ? undefined : last;
  const confirmed = hero && candidate?.sheet?.characterId === hero ? candidate : undefined;
  const fight = useFightView(confirmed);
  const send: Send = (command, done, fail) => {
    if (command.type !== 'join' && command.type !== 'returnHero') return dispatch(command, done, fail);
    const sent: Sent = command.type === 'returnHero' ? 'nick' : entry ? 'file' : 'sheet';
    dispatch(command, (id, reply) => {
      if (reply?.key) {
        const { key, admission } = reply;
        arrive({ sent, admission });
        // The page without the sheet knows this place by a name of its own.
        if (sent === 'nick' && !admission) void addPlayerSeat(playerSeatKey(), key).then(() => location.assign('/play'));
      }
      done?.(id, reply);
    }, fail);
  };
  /** The hero of the table in the memory of this page. Created once: it is told everything the table says. */
  const [, redraw] = useState(0);
  const latest = useRef<{ send: Send; brought: Brought | undefined }>({ send: dispatch, brought: undefined });
  const [door] = useState(() => createSeatedHero({
    send: (...args) => latest.current.send(...args), fetch: heroFetch,
    shown: () => { const { seated, chars } = useStore.getState(); return seated ? chars[seated.id] : undefined; },
    show: seatHero, fit: portrait => fitPortrait(portrait), brought: () => latest.current.brought, shelf: createShelf(phoneStore), changed: () => redraw(n => n + 1),
    wait: (ms, run) => { const timer = window.setTimeout(run, ms); return () => clearTimeout(timer); },
  }));
  const bound = !!active && mine && !!confirmed?.sheet && !!seated && !!door.root;
  // Put aside by the GM, the hero is in no fight, even if the others are.
  const fighting = bound && !!fight?.initiative && !isAside(confirmed!);
  const [screen, setScreen] = useState(false);
  // The window of a new level belongs to the hero it was opened for. A closed place or another hero ends it, a broken
  // connection does not: the hero stays bound.
  const levelHero = bound ? confirmed!.sheet!.root ?? hero : undefined;
  const [levelFor, setLevelFor] = useState<string>();
  if (levelFor !== undefined && levelFor !== levelHero) setLevelFor(undefined);
  const levelOpen = levelFor !== undefined && levelFor === levelHero;
  const setLevelOpen = (on: boolean) => setLevelFor(on ? levelHero : undefined);
  const [aside, setAside] = useState(false);
  const openScreen = useCallback(() => { setScreen(true); return () => setScreen(false); }, []);
  const enterCombat = useRef<(() => void) | null>(null);
  const focusInitiative = bound && playerCall(view) ? () => enterCombat.current?.() : undefined;
  const me = confirmed?.tokens.find(t => t.id === confirmed.self);
  useEffect(() => {
    if (!active) return;
    if (view?.sheet && hero && view.sheet.characterId === hero) {
      setLast(view);
      rememberCode(invite);
      setResume(seat);
      if (credential && view.self) sitDown({ seat: playerSeatKey(seat, origin), key: credential, hero: view.self });
      if (installedSheet) {
        try { localStorage.setItem(addressKey, endpoint); } catch { /* Current tab only. */ }
      }
      remember(seat);
    } else if (status === 'guest' && waiting && !entry && !returning) {
      setLast(undefined);
      setResume('');
      remember('');
    }
  }, [view, status, waiting, active, seat, hero, endpoint, entry, returning]);
  // The map of the fight stays under the word of the GM, then the usual one comes back.
  const word = useEnding(bound ? fight : undefined);
  // Between fights the same map is there while the hero stands on it, and under a curtain it says why it is closed.
  const stands = fight?.tokens.find(t => t.id === fight.self);
  const calm = !!fight && !fight.paused && !fight.initiativeCall && !!stands?.movement && !stands.away;
  const battle = bound && place === 'here' && !isAside(confirmed!) && !!(fight?.initiative || fight?.muster || word || calm);
  // Behind the curtain nothing is asked on the map: the question comes to the sheet itself.
  const [telling, tellBusy] = useState<MapBusy>(), answerable = battle && !confirmed!.paused, tableCall = useTableCall(bound ? confirmed : undefined, answerable, telling);
  // Not a word about a new level in a fight, nor while its last word is on the screen.
  // The table says so itself: a phone opened behind the curtain has not seen the fight.
  const called = bound && !isAside(confirmed!) && !!(fight?.initiative || fight?.initiativeCall || fight?.muster || word);
  // The word of the former fight may still be on the screen: the sheet has to see the new call under it.
  const gathering = called && !!(fight?.initiativeCall || fight?.muster);
  const quiet = !!word || !!confirmed?.sheet?.fights || !!fight && !isAside(confirmed!) && !!(fight.initiativeCall || fight.muster);
  const { level: from = 0, grow: to = 0 } = confirmed?.sheet ?? {};
  const level = useMemo(() => bound && !quiet && to > from ? { from, to, open: () => setLevelOpen(true) } : undefined, [bound, quiet, from, to, levelHero]);
  const disabled = !bound || !ready || busy || !view?.sheet;
  const [aiming, setAiming] = useState<Aiming>(), scene = view?.locationId;
  const unaimed = !battle || !fight ? closedWord(confirmed, place) ?? ru.paused : gathering && !fight.initiative ? msg('Мастер собирает инициативу') : undefined;
  const aimAt = (what: SheetAim) => setAiming(last => ({ no: (last?.no ?? 0) + 1, state: 'on', location: scene, what }));
  const endAim = useCallback((state: 'back' | 'done') => setAiming(last => last?.state === 'on' ? { ...last, state } : last), []);
  // The map is closed or another one is open: the card is there again and says why.
  const lost = aiming?.state === 'on' && (!battle || !!view && scene !== aiming.location);
  useEffect(() => {
    if (!lost) return;
    endAim('back');
    if (battle) useStore.getState().notify({ text: lapsed });
  }, [lost]);
  const away = place === 'here' ? undefined : closedWord(undefined, place);
  const offline = active && status === 'offline';
  const warning = ended ? accessEnded : (away && (error || away)) || (confirmed && !battle && door.problem) || (
    offline ? installedSheet && !confirmed
      ? error || msg('Не удалось подключиться. Проверьте общий Wi-Fi, адрес ПК и разрешение браузера на доступ к локальной сети. Если браузер запрещает HTTP, нужен защищённый адрес стола.')
      : readOnlyWarning : error);

  // The hero this device has of its own. A page of the table gives him away and keeps nothing, a sheet installed
  // on the phone sends only what the table has never had.
  const home = useStore(s => s.seated?.id === hero ? s.seated.home : s.chars[hero]);
  const file = useRef<GameFile>(undefined);
  if (entry) file.current = entry;
  useLayoutEffect(() => {
    const own = installedSheet ? home : home ?? (file.current?.character.id === hero ? file.current.character : undefined);
    latest.current = { send: dispatch, brought: own && { hero: own, all: !installedSheet && own === home } };
  });
  const closed = ended ? accessEnded : away ?? (!ready || !view ? readOnlyWarning : undefined), here = active && confirmed && !entry && !returning ? confirmed : undefined;
  const told = useRef<Parameters<SeatedHero['see']>[0]>(undefined);
  useLayoutEffect(() => {
    // An edit made in the sheet after that is refused with the same words.
    if (here || ended) door.see(told.current = here ? { view: here, fight, line: view ? tileSession(view) : undefined, closed } : { ...told.current, closed });
  }, [door, here, ended, fight, view, closed]);
  useEffect(sweep, []);
  // What the player writes goes to the table by itself.
  useEffect(() => { door.see(); }, [door, seated]);
  useEffect(() => {
    const flush = () => { if (document.hidden) door.flush(); };
    document.addEventListener('visibilitychange', flush);
    return () => document.removeEventListener('visibilitychange', flush);
  }, [door]);
  const commit = useCallback<SeatedHero['commit']>((...args) => door.commit(...args), [door]);
  useLayoutEffect(() => seated ? installTableSession({ id: seated.id, commit }) : undefined, [seated?.id, commit]);

  // Everything this device had of the hero is at the table: from now on he lives there alone. Heroes who do not
  // sit at a table are not touched. What could not be sent stays here till the next time.
  const moving = !installedSheet && bound && ready && !!home && home !== seated, kept = moving && door.kept;
  const [moved, setMoved] = useState<Character>();
  useEffect(() => {
    if (!kept || !home) return;
    if (moved === home) return forgetHome(home.id);
    let late = false;
    void moveHome(home, seated!, commit).then(refusal => { if (!late && refusal === undefined) setMoved(home); });
    return () => { late = true; };
  }, [kept, home, moved]);
  // The sheet has rolled the d20 on its own card, possibly through several
  // renders. Read the state at the moment the dice land. The server keeps the
  // limit of one save per turn, a change of counters could not tell it apart.
  const live = useRef({ disabled, me, warning, send, view });
  useLayoutEffect(() => { live.current = { disabled, me, warning, send, view }; });
  const [deathSave] = useState(() => (face: number, total: number) => {
    const { disabled, me, warning, send } = live.current;
    if (disabled || !me) return useStore.getState().notify({ text: warning || msg(no.wait) });
    send({ type: 'health', id: me.id, revision: me.healthRevision ?? 0, change: { kind: 'deathSave', face, total } });
  });

  const [manual] = useState<NonNullable<TableBridge['manual']>>(() => (change: Parameters<NonNullable<TableBridge['manual']>>[0]) => {
    const { disabled, me, warning, send } = live.current;
    if (disabled || !me) return useStore.getState().notify({ text: warning || msg(no.wait) });
    const id = me.id, revision = me.healthRevision ?? 0;
    if (change.op === 'deathSave') return send({ type: 'health', id, revision, change: { kind: 'deathSave' } });
    if (change.op === 'health') {
      const { max, current, temp, success, failed, stable } = change;
      return send({ type: 'health', id, revision, change: { kind: 'set', max, current, temp },
        ...(!current && { deathSaves: { ok: success ?? 0, fail: failed ?? 0, stable } }) });
    }
    send({ type: 'health', id, revision, change: { kind: change.op, amount: change.n,
      ...(change.op === 'damage' && change.critical && { critical: true as const }) } });
  });
  const [mark] = useState(() => (kind: 'action' | 'bonus' | 'reaction') => {
    const { disabled, me, warning, send, view } = live.current;
    if (disabled || !me || !view?.initiative) return useStore.getState().notify({ text: warning || msg(no.wait) });
    send({ type: 'action', id: me.id, revision: actionsOf(me).revision, initiativeRevision: view.initiative.revision, change: { kind } });
  });

  /** The table has let the player in, and the map has not been shown to him yet: it opens by itself, at once or with the
   * curtain. Undefined till the first view: a page that was here before waits for the map only if it is closed now. */
  const [entered, enterMap] = useState<boolean>(), shut = !!confirmed?.paused || !!confirmed && isAside(confirmed);
  // A file of the hero who is in this campaign already: the player says what to do with it.
  const [known, setKnown] = useState<GameFile>();
  // Whether a file has to wait. While the map is closed the sheet alone tells whether the fight goes on, and the last map
  // stands for what it is silent about: a gathering, and the fight of the others when the own hero is put aside.
  const battling = inFight(confirmed) || !!(fight?.initiativeCall || fight?.muster) || !!fight?.initiative && isAside(fight);
  useEffect(() => {
    if (!arrived || !view?.self || !view.sheet) return;
    const { sent, admission } = arrived;
    if (view.sheet.characterId !== (entry?.character.id ?? admission?.characterId ?? hero)) return;
    arrive(undefined);
    setFormer('');
    // The hero of the table opens as he is, and nothing of the file gets there by itself.
    if (sent === 'file' && admission?.character) {
      file.current = undefined;
      setKnown(entry);
    } else enterMap(true);
    setLast(view);
    if (!seat) {
      // The keys are kept under the hero who has just been found, see saveAdmission.
      setSeat(placeOf(view.sheet.characterId, admission?.transferId ?? view.sheet.transferId));
    }
    setEntry(undefined);
    setGame(undefined);
    setReturning(undefined);
    setAside(false);
  }, [entry, arrived, view, seat, hero]);
  // What the player has to know about the hero who opens. It waits until he is on the screen: choosing him puts away
  // every notice.
  const [hint, setHint] = useState<{ hero: string; text: string }>();
  useEffect(() => {
    if (!hint || !bound || selected !== hint.hero) return;
    setHint(undefined);
    useStore.getState().notify({ text: hint.text });
  }, [hint, bound, selected]);
  // No window about a file comes in a fight: the player goes to his place.
  useEffect(() => {
    if (!known || !bound || !battling) return;
    setKnown(undefined);
    enterMap(true);
    setHint({ hero, text: notUsed });
  }, [known, bound, battling, hero]);
  // Not a check the GM has asked for: it may wait for ever and holds nobody, see engaged of the server.
  const asked = !!confirmed?.prompts?.some(({ to, kind }) => to === confirmed.self && kind !== 'check');
  const exchange: TableFile | undefined = seated && mine ? {
    blocked: closed ?? (battling ? ru.fight : asked ? msg('Сначала ответьте на вопрос') : undefined), names: view?.tokens.filter(t => t.kind === 'hero').map(t => t.name) ?? [], take: door.file,
  } : undefined;
  // Somebody the player has not turned away from comes on the screen.
  useEffect(() => {
    if (seated && !selected && !aside && active) useStore.getState().select(seated.id);
  }, [seated?.id, selected, aside, active]);
  useEffect(() => { if (bound) enterMap(was => was ?? shut); }, [bound]);
  // The GM has come back to the campaign where this phone plays another hero. He opens by himself, as he would have
  // with his own campaign alone. A way in that has been started is not interrupted: he waits until the file is put away.
  useEffect(() => {
    if (!found || game || entry || returning || arrived) return;
    const next = placeOfSeat(found.seat, origin);
    begin();
    setFormer('');
    if (next === undefined) return retry(n => n + 1);
    // His own line begins with the key that fits.
    void addPlayerSeat(found.seat, found.key);
    if (mine && next !== seat) {
      useStore.getState().select(null);
      enterMap(true);
    }
    setSeat(next);
    setResume(next);
    remember(next);
  }, [found, game, entry, returning, arrived]);

  // The key of this place opens another hero now: the player has gone over to the copy from a file, and the answer may
  // have been lost with the page. The phone goes after him. While a command waits for its answer, its line is kept.
  const named = view?.sheet && credential && hero && view.sheet.characterId !== hero && !entry && !returning && !arrived && !busy && !resending
    ? placeOf(view.sheet.characterId, view.sheet.transferId) : undefined;
  useEffect(() => {
    if (!named) return;
    const { self, sheet, tokens } = view!, key = credential!;
    let late = false;
    // The page may be closed at any moment, so the key is written down for him before anything else is changed.
    void addPlayerSeat(playerSeatKey(named, origin), key).then(() => {
      if (late) return;
      const from = heroSeats().find(row => row.key === key)?.hero, name = tokens.find(t => t.id === self)?.name;
      if (from && self && name) followSeat(from, { hero: self, characterId: sheet!.characterId, name });
      if (self) sitDown({ seat: playerSeatKey(named, origin), key, hero: self });
      // He has done it from a page of the sheet, and stays there.
      if (mine) useStore.getState().select(null);
      if (name) setHint({ hero: sheet!.characterId, text: msg`Теперь вы играете за «${name}». Прежний герой остался в кампании.` });
      setFormer('');
      setSeat(named);
      setResume(named);
      remember(named);
      void dropPlayerSeat(playerSeatKey(seat, origin), key);
    });
    return () => { late = true; };
  }, [named, credential, seat, mine]);

  /** Another way in, from the beginning: of the hero next, if the phone knows him already. */
  function begin(next = '') {
    // The remembered place of another hero is waited for even while the table is silent about it.
    setFormer(hero => hero || (now !== 'here' ? seat : resume !== next ? resume : ''));
    endSeat(undefined);
    setReturning(undefined);
    setEntry(undefined);
    arrive(undefined);
    setAside(false);
    enterMap(false);
    settle('here');
  }
  /** The way in by a nickname, or to a free hero. */
  function request(borrow: boolean, straight = false) {
    begin();
    setStraight(straight);
    setSeat('');
    setReturning(borrow ? 'borrow' : 'return');
    enable(true);
  }
  // The player has asked for his hero on the page without the sheet already, see Ways. The address says it once: opened
  // again, the page asks nothing. A phone that remembers its place goes there without a nickname.
  useEffect(() => {
    const address = new URL(location.href);
    if (installedSheet || !address.searchParams.has('return')) return;
    // The page without the sheet has already heard the nickname.
    setNick(address.searchParams.get('nick') ?? '');
    address.searchParams.delete('return');
    address.searchParams.delete('nick');
    history.replaceState(history.state, '', address);
    if (!resume || address.searchParams.has('nick')) request(false, true);
  }, []);
  function leave() {
    if (seat) standUp(playerSeatKey(seat, origin));
    close();
  }
  /** Nothing is waited for any more. */
  function close() {
    door.leave();
    leaveTable();
    setKnown(undefined);
    file.current = undefined;
    remember('');
    begin();
    setFormer('');
    enable(false);
    setLast(undefined);
    setResume('');
  }
  function cancel() {
    // Only the player who disconnects and the GM who closes the place make the phone forget it.
    const hero = resume || former;
    if (!hero) return close();
    begin();
    // The file may be the one this very hero has come from, then his keys are tried again.
    if (entry) retry(n => n + 1);
    // The other way in may have led to another table.
    if (installedSheet) setEndpoint(savedAddress() || endpoint);
    setSeat(hero);
    setFormer('');
  }
  // A way in lives as long as its form. The player has closed it without «Отмена», the table has let nobody in:
  // the phone waits for the place it remembers again, whichever hero he opens next.
  const [forms, countForms] = useState(0);
  const abandoned = active && !!resume && !waiting && !forms && !entry && !returning && !arrived && !busy && !resending && !view;
  useEffect(() => { if (abandoned) cancel(); }, [abandoned]);
  const texts = useMemo(() => ({ state: place === 'here' || door.records === 'saved' ? door.records : place, past: door.past }), [place, door.records]);
  const open = ready || status === 'elsewhere' || status === 'taken';
  const landing = arrived || (hero && confirmed && !seated && door.problem) ? { problem: door.problem, again: door.again } : undefined;
  const stuck = bound && ready && place === 'here' && door.problem ? { problem: door.problem, again: door.again } : undefined;
  const Waits = active && !!hero && waiting && !seated && !aside && !game && !entry && !returning
    && (installedSheet ? !selected : !selected || selected === hero) ? Waiting : undefined;
  const outside = !fighting && seated && mine && !view?.initiative && !view?.muster
    ? view?.battle?.find(t => t.id === view.self) : undefined;
  return <Context.Provider value={{ view, disabled, images, ready, busy, resending, active, bound, error: warning, bad, send, unsent: door.records !== 'saved',
    place, take, code, open, choices, landing, stuck, cancel, aside: seated ? selected ? selected !== hero : aside : aside, setAside,
    resume, waiting, countForms, level,
    aiming, aimAt, endAim, unaimed,
    preview: file => {
      // Disconnect an idle guest socket (for example, a revoked seat)
      // before binding the connection to the new file.
      if (active && now === 'here') cancel();
      setGame(file);
    },
    request,
    fighting, called, gathering, enterCombat, entering: !!entered && bound && !!selected && !shut, arrived: () => enterMap(false), focusInitiative, openScreen, tableCall, tellBusy, endpoint, unavailable, connect: (origin, file) => {
      if (installedSheet && parseAddress(origin)?.origin !== origin) return;
      // A file always comes over a line of its own: the table has to say how it knows the hero.
      if (unavailable || file) retry(n => n + 1);
      const own = file?.character ?? useStore.getState().chars[useStore.getState().currentId ?? ''], next = own ? placeOf(own.id, file?.transferId ?? own.transferId) : '';
      begin(next);
      setEndpoint(origin);
      setEntry(file);
      setSeat(next);
      enable(true);
    }, leave }}>
    {bound && place === 'here' && <SheetQuestion view={confirmed!} {...{ send, disabled, bad }} map={answerable} onMap={screen} onCall={tableCall.call} />}
    {bound && <Rolls key={hero} />}
    {!installedSheet && game && <GamePreview game={game} close={() => {
      setGame(undefined);
      if (entry || arrived) cancel();
    }} />}
    {returning && <ReturnHero key={returning} nick={straight ? nick : ''} invite={code} borrow={returning === 'borrow'} straight={straight} send={send} choices={choices}
      disabled={busy || !open} error={warning} landing={landing} close={cancel} />}
    <EndingWord word={word} />
    <PlayerSignals view={bound ? view : undefined} status={status}>
      <TableProvider value={{
        Session: SessionDialog, Invitation, focusInitiative,
        ...(seated && mine && { outside: { cards: outside?.cards ?? [], use(id: string, done: () => void) {
          const card = outside?.cards.find(c => c.id === id);
          if (outside && card && !card.reason && !disabled) send(intent(outside, card, {}), done);
        } } }),
        GameImport: installedSheet ? undefined : GameImport,
        fighting, called, gathering, asked: tableCall.asked, leftMap: tableCall.left, ended, Waiting: Waits, ...(seated && mine && { seated: true, commit, texts, file: exchange }),
        level,
        status: !active ? undefined : now !== 'here' ? 'paused' : !ready ? 'offline'
          : !bound || door.problem ? 'attention' : view?.paused ? 'paused' : 'connected',
        stuck: !!stuck,
        Battle: battle ? PlayTable : undefined,
        aiming: aiming && { no: aiming.no, state: aiming.state, back: () => endAim('back') },
        ...(bound && disabled && { stopped: busy && ready ? '' : warning || msg(no.wait) }),
        ...(bound ? { manual, deathSave, Rest: RestEntry, DiceMode, ...(fighting && { mark }) } : {}),
      }}>
        {children}
        {known && bound && !battling && <SeatFileCard hero={known.character} saved={known.exportedAt} noTexts={known.noTexts} nights={known.nights} seat={exchange!} cancel={msg('Играть без файла')}
          onClose={() => { setKnown(undefined); enterMap(true); }} onDone={() => { setKnown(undefined); enterMap(true); }} />}
        {bound && view?.rest && <PlayRest {...{ view, images, send, disabled }} c={seated!} notice={warning} />}
        {/* The last view stays without a connection, and so does everything chosen. */}
        {bound && <PlayLevel key={levelHero} {...{ images, send, commit, quiet }} asks={!!known} view={confirmed!} ready={!!view && ready} c={seated!} open={levelOpen} setOpen={setLevelOpen} />}
      </TableProvider>
    </PlayerSignals>
  </Context.Provider>;
}
