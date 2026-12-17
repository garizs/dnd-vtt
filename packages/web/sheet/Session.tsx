import { msg } from '../src/table/i18n.ts';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Character } from '@sheet/rules/character';
import { contextualRollMode } from '@sheet/rules/rollcontext';
import { useStore, useCurrent, installTableSession, commitTableResources } from '@sheet/state/store';
import { TableProvider, type TableCombatProps, type TableInvitationProps, type TableSessionProps } from '@sheet/table/bridge';
import { heroProfile as deriveProfile } from '@sheet/table/profile';
import { campaignCharacter, installGameFile, type GameFile } from '@sheet/table/transfer';
import { projectResources } from '@sheet/table/resources';
import { heroProfile, type HeroProfile } from '@vtt/shared/table/profile.ts';
import { flushReceipt, lastReceipt, localBuild, needsResourceChoice, rememberReceipt } from './checkpoint.ts';
import { classEmblem } from '@vtt/shared/table/footprint.ts';
import { actionsOf, canStandUp, standCost } from '@vtt/shared/table/actions.ts';
import { effectiveSpeed, incapacitated } from '@vtt/shared/table/movement-speed.ts';
import { immobilizingConditions } from '@vtt/shared/table/reveal.ts';
import { colors, nickname as nicknameRule, type View, type WaitingRoom } from '@vtt/shared/table/protocol.ts';
import { installedSheet, useTable, type Send } from '../src/table/connection.ts';
import { savedSeats } from '../src/table/saved-seats.ts';
import { ru } from '../src/table/ru.ts';
import { parseAddress } from '@vtt/shared/table/address.ts';
import { TableAddress } from './TableAddress.tsx';
import { GameDialog, GameOffer, GameResult } from './GameTransfer.tsx';
import { Nickname, ReturnHero } from './ReturnHero.tsx';
import { PlayerScore, playerCall } from '../src/table/PlayerScore.tsx';
import { FigureLegend, PlayerSignals, SignalSettings } from '../src/table/PlayerSignals.tsx';
import { WaitingForGM } from '../src/table/WaitingForGM.tsx';
import { TableMap } from './TableMap.tsx';
import { Spell } from './Spell.tsx';
import { Rolls } from './Rolls.tsx';
import { Abilities } from './Abilities.tsx';
import './session.css';

const invite = new URLSearchParams(location.search).get('code')?.match(/^\d{4}$/)?.[0] ?? '';
const resumeKey = installedSheet ? 'sheet.remote.connected.v1' : 'sheet.connected.v1';
const addressKey = 'sheet.remote.address.v1';
const accessEnded = msg('Место больше недоступно. На этом устройстве управление героем отключено. Если вы сменили телефон, продолжайте игру на новом.');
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
  pin?: string; waiting?: WaitingRoom; proposed?: HeroProfile; canSave: boolean;
  conflict?: { table: Character; accept: () => void };
  scoreCard: RefObject<HTMLElement | null>;
  enterCombat: RefObject<(() => void) | null>;
  focusInitiative?: () => void;
  preview: (file: GameFile) => void;
  request: (borrow: boolean) => void;
  endpoint: string; unavailable: boolean; connect: (origin: string) => void; leave: (save: boolean) => void;
};
const Context = createContext<Session | null>(null);
export const useSession = () => useContext(Context)!;

function GameImport() {
  const { active, ready, view, busy, waiting, pin, preview, request } = useSession();
  const selected = useCurrent();
  if (active && (!ready || view || busy || waiting || pin)) return null;
  return <GameOffer code={invite} compact={!!selected} preview={preview} request={request} />;
}

function Invitation({ enter, inCombat }: TableInvitationProps) {
  const { bound, view, disabled, enterCombat, focusInitiative, error, leave } = useSession();
  const ended = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (error === accessEnded) ended.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  useLayoutEffect(() => {
    enterCombat.current = enter;
    return () => { enterCombat.current = null; };
  }, [enterCombat, enter]);
  if (error === accessEnded) return <div className="session-banner" data-testid="sheet-access-ended" ref={ended}>
    <span role="alert">{error}</span>
    <button onClick={() => leave(false)}>{msg('Понятно')}</button>
  </div>;
  if (view?.sessionFinished && !view.sessionResult && !view.sheet) {
    return <div className="session-banner" data-testid="game-result-waiting" role="status">{error}</div>;
  }
  if (!installedSheet && invite && !bound && !inCombat) return <GameImport />;
  if (inCombat || !bound || !view || disabled) return null;
  if (focusInitiative && view.self) {
    const result = view.initiativeCall?.entries[view.self];
    return <div className="session-banner">
      <span role="status"><b>{result ? msg('Инициатива принята · ') + result.total : msg('Мастер собирает инициативу')}</b>
        <small>{view.locationName}</small></span>
      <button className={result ? undefined : 'primary'} data-testid="sheet-score-enter" onClick={focusInitiative}>
        {msg('Открыть «Бой»')}
      </button>
    </div>;
  }
  if (!view.initiative) return null;
  return <div className="session-banner">
    <span role="status"><b>{msg('Идёт бой')}</b><small>{view.locationName}{msg(' · раунд ')}{view.initiative.round}</small></span>
    <button className="primary" data-testid="sheet-enter" onClick={enter}>{msg('Вернуться в бой')}</button>
  </div>;
}

function Join({ c, sheet, game, replacing }: {
  c: Character; sheet?: TableCombatProps['sheet']; game?: GameFile; replacing?: boolean;
}) {
  const { active, connect, ready, busy, error, send, view, leave, pin, waiting, endpoint, unavailable } = useSession();
  const [address, setAddress] = useState(endpoint);
  const target = installedSheet ? parseAddress(address)?.origin : '';
  const [code, setCode] = useState(invite);
  const [nickname, setNickname] = useState(() => {
    const known = !game && !installedSheet ? savedSeats().find(row => row.characterId === c.id) : undefined;
    return known?.nickname ?? c.name.trim().slice(0, 32);
  });
  const [color, setColor] = useState<(typeof colors)[number]>(colors[0]);
  const [submit, setSubmit] = useState<'join' | 'recover'>();
  const [importError, setImportError] = useState('');
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!error || !active) return;
    if (unavailable) setSubmit(undefined);
    const frame = requestAnimationFrame(() => notice.current?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, [error, unavailable, active]);
  const derived = useMemo(() => {
    try {
      const profile = heroProfile.safeParse(deriveProfile(c, sheet, !installedSheet));
      if (profile.success) return { profile: profile.data, character: installedSheet ? undefined : campaignCharacter(c) };
      return { problem: msg('Проверьте характеристики и ресурсы перед подключением.') };
    } catch (err) { return { problem: (err as Error).message }; }
  }, [c, sheet]);
  const { profile } = derived;
  useEffect(() => {
    if (!submit || !ready || !profile || view || busy) return;
    setSubmit(undefined);
    if (submit === 'recover') return send({ type: 'recover', profile });
    send({
      type: 'join', code, name: profile.name, speed: profile.speed, profile, color,
      emblem: classEmblem.safeParse(c.classes[0]?.classId).data,
      source: derived.character ? { nickname, exportedAt: game?.exportedAt ?? c.updatedAt, character: derived.character } : undefined,
      portrait: c.portrait && /^data:image\/jpeg;base64,\/9j\//.test(c.portrait) && c.portrait.length <= 160000
        ? c.portrait : null,
    });
  }, [submit, ready, profile, view, busy, send, color, code, c.classes, c.portrait, nickname, derived.character, game?.exportedAt, c.updatedAt]);
  if (view?.paused) return <div className="session-card" role="status">
    <b>{msg('Вы за столом')}</b>
    <p>{error}{msg(' Подключение сохранено.')}</p>
    <button onClick={() => leave(false)}>{msg('Отключиться')}</button>
  </div>;
  if (view) return <div className="session-card">
    <b>{msg('Это место связано с другим героем')}</b>
    <p>{msg('Выберите в списке героя, с которым подключались к этому столу.')}</p>
    <button onClick={() => leave(false)}>{msg('Отключиться')}</button>
  </div>;
  if (active && waiting) return <WaitingForGM waiting={waiting} send={send} disabled={busy || !ready} />;
  if (active && pin) return <div className="session-card" role="status">
    <b>{msg('Покажите код мастеру')}</b>
    <div className="session-pin" data-testid="sheet-pin">{pin}</div>
    {error && <p role="alert">{msg('Передача не удалась. Сверьте с мастером героя и версию листа.')}</p>}
    <p>{msg('Мастер выберет «')}{c.name}{msg('» и введёт код в течение двух минут. Вы продолжите с того же хода. На прежнем телефоне игра отключится.')}</p>
    <button disabled={busy} onClick={() => { if (profile) send({ type: 'recover', profile }); }}>{msg('Получить новый код')}</button>
    <button disabled={busy} onClick={() => send({ type: 'cancelRecovery' }, () => leave(false))}>{msg('Отмена')}</button>
  </div>;
  const canJoin = !!profile && code.length === 4 && !busy && !submit && target != null
    && (installedSheet || nicknameRule.safeParse(nickname).success);
  function join(action: 'join' | 'recover' = 'join') {
    if (!profile || target == null || busy || submit || (action === 'join' && !canJoin)) return;
    // Selecting a file only previews it. Persist the approved local copy on
    // confirmation, before opening the socket for this particular transfer.
    if (game) {
      try { installGameFile(game); }
      catch (err) { setImportError((err as Error).message); return; }
    }
    setSubmit(action);
    connect(target);
  }
  return <div className="session-card" data-testid={game ? 'game-preview' : undefined}>
    <p>{!installedSheet
      ? msg('Проверьте героя и ник. При отправке стол сохранит игровую часть листа для следующих встреч. Заметки останутся на телефоне. Вход подтвердит мастер.')
      : msg('Подключитесь к Wi-Fi мастера. Он увидит боевые данные этого героя. Заметки останутся у вас.')}</p>
    {replacing && <p className="warn-box">{msg('В этом браузере уже есть такой герой. При отправке заявки его игровая копия обновится из файла.')}</p>}
    {profile && <div className="session-profile">
      <div className="session-name">
        <strong>{profile.name}</strong>{game && <span>{msg`Уровень ${profile.level}`}</span>}
        <span role="status">{msg('Цвет')} · {ru.colors[colors.indexOf(color)]}</span>
      </div>
      <span>{msg('Хиты')} {profile.hp.current}/{profile.hp.max}{profile.hp.temp > 0 ? ' +' + profile.hp.temp : ''}</span><span>{msg('КД ')}{profile.ac}</span>
      <span>{msg('Инициатива ')}{profile.initiative >= 0 ? '+' : ''}{profile.initiative}</span>
      <span>{profile.speed}{msg(' фт')}</span>
      {profile.money && <span>{msg`Золото ${profile.money.gp} зм · Опыт ${profile.xp}`}</span>}
    </div>}
    <div className="session-colors" role="group" aria-label={msg("Цвет миниатюры")}>
      {colors.map((value, i) => <button key={value} type="button" aria-label={msg('Цвет ') + (i + 1)}
        title={ru.colors[i]} aria-pressed={color === value} onClick={() => setColor(value)}>
        <span aria-hidden="true" style={{ background: value }}>{color === value ? '✓' : ''}</span>
      </button>)}
    </div>
    {!installedSheet && <Nickname value={nickname} change={setNickname} />}
    {installedSheet && <TableAddress address={address} setAddress={setAddress} setCode={setCode}
      disabled={(active && !unavailable) || busy || !!submit} />}
    <label>{msg('Код с экрана стола')}
      <input type="text" inputMode="numeric" enterKeyHint="go" data-testid="sheet-code" autoComplete="off" maxLength={4} value={code}
        onKeyDown={event => { if (event.key === 'Enter' && !event.repeat && !event.nativeEvent.isComposing) join(); }}
        placeholder="0000" onChange={event => setCode(event.target.value.replace(/\D/g, ''))} />
    </label>
    {(derived.problem || importError || error) && <p ref={notice} role="alert">{derived.problem || importError ||
      (!installedSheet && error === ru.stale
        ? msg('Эта копия героя устарела. Откройте новый QR-код стола и выберите «Продолжить по нику».')
        : error)}</p>}
    <button className="primary" data-testid="sheet-join" disabled={!canJoin}
      onClick={() => join()}>{submit ? msg('Подключаемся…') : unavailable ? msg('Повторить подключение')
        : game ? msg('Отправить заявку') : msg('Подключиться')}</button>
    {installedSheet && <button data-testid="sheet-recover" disabled={!profile || busy || !!submit || target == null}
      onClick={() => join('recover')}>{msg('Продолжить с другого телефона')}</button>}
    {active && (!ready || installedSheet) && <button data-testid="sheet-cancel" disabled={busy}
      onClick={() => { setSubmit(undefined); leave(false); }}>{installedSheet && ready ? msg('Изменить адрес') : msg('Отмена')}</button>}
  </div>;
}

function GamePreview({ game, close }: { game: GameFile; close: () => void }) {
  const { bound, enterCombat, waiting, pin } = useSession();
  const stored = useStore(s => s.chars[game.character.id]);
  // Reopening the same file must show the actual resource balance, not the
  // initial values the player exported before joining the table.
  const hero = stored?.transferId === game.transferId ? stored : game.character;
  // The selected character is mounted in a sibling tree. Wait until its
  // layout effects have registered the map navigation callback.
  useEffect(() => {
    if (!bound) return;
    close();
    enterCombat.current?.();
  }, [bound, enterCombat, close]);
  if (bound) return null;
  return <GameDialog title={waiting || pin ? msg('Вход за стол') : msg('Проверка героя')} close={close}>
    <Join c={hero} game={game} replacing={!!stored && stored.transferId !== game.transferId} />
  </GameDialog>;
}

function resourceSummary(c: Character) {
  const used = c.slotsUsed.reduce((n, count) => n + count, c.pactUsed);
  const details = immobilizingConditions.filter(([key]) => c.conditions.includes(key)).map(([, label]) => label);
  return [msg`Хиты ${c.hp.current}${c.hp.temp ? ' +' + c.hp.temp : ''} · потрачено ячеек ${used}`,
    c.inspiration && msg('Вдохновение'), c.conditions.includes('prone') && msg('Лёжа'), ...details,
    c.concentration && msg('Концентрация'), c.toggles.rage && msg('Ярость')].filter(Boolean).join(' · ');
}

function SessionDialog({ close, showMap, c, sheet }: TableSessionProps) {
  const { view, bound, error, leave, busy, waiting, pin, canSave } = useSession();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const box = dialog.current!;
    box.showModal();
    return () => box.close();
  }, []);
  const [confirm, setConfirm] = useState(false);
  const disconnect = useRef<HTMLButtonElement>(null);
  function cancelExit() {
    setConfirm(false);
    disconnect.current?.focus();
  }
  const storageError = useStore(s => s.storageError);
  return <dialog className="sheet-session-dialog" ref={dialog} aria-labelledby="sheet-session-title" data-testid="sheet-session"
    onCancel={e => {
      if (e.target !== e.currentTarget) return;
      e.preventDefault();
      if (confirm) cancelExit(); else close();
    }}>
    <div className="session-heading">
      <h2 id="sheet-session-title">{bound ? msg('За столом') : waiting || pin || view ? msg('Игровой стол') : msg('Подключиться к столу')}</h2>
      <button className="ghost" data-testid="sheet-close-session" aria-label={msg('Закрыть')} onClick={close}>✕</button>
    </div>
    {!bound ? <Join key={c.id} c={c} sheet={sheet} /> : <section className="session-card">
      <div className="session-name"><strong>{c.name}</strong></div>
      <p>{view?.locationName ?? msg('Подключение сохранено.')}</p>
      {error && <p role="alert">{error}</p>}
      {!confirm && <button className="primary" data-testid="sheet-show-map" onClick={showMap}>
        {view?.initiative ? msg('Вернуться в бой') : msg('Открыть карту')}
      </button>}
      <button ref={disconnect} aria-expanded={confirm} data-testid="sheet-disconnect" onClick={() => setConfirm(!confirm)}>
        {msg('Отключиться')}
      </button>
      {confirm && <div className="session-leave" role="group" aria-label={msg('Выход из сессии')}>
        <p>{storageError ?? (!canSave ? msg('При выходе останется последняя сохранённая версия героя.')
          : msg('Подтверждённые ресурсы сохраняются в этом листе. Позиция и ход остаются на ПК мастера.'))}</p>
        {canSave && <button className="primary" disabled={busy} onClick={() => leave(true)}>{msg('Сохранить и выйти')}</button>}
        {(!canSave || storageError) && <button disabled={busy} onClick={() => leave(false)}>{msg('Выйти без новых изменений')}</button>}
        <button onClick={cancelExit}>{msg('Отмена')}</button>
      </div>}
    </section>}
  </dialog>;
}

const readOnlyWarning = msg('Нет связи. Подтверждённые данные доступны для чтения.');

function Combat(props: TableCombatProps) {
  const session = useSession();
  const { view, bound, error, disabled, leave, proposed, send, busy, ready, conflict } = session;
  const selected = useStore(s => s.rollMode);
  const set = useStore(s => s.setRollMode);
  if (!bound || !view) return null;
  const me = view.tokens.find(t => t.id === view.self);
  const disconnected = !ready && !!view.initiative;
  return <section className="session-card" data-testid="sheet-connected">
    <div className="session-heading"><b>{view.locationName ?? msg('За столом')}</b></div>
    <div className="map-alerts" data-offline={disconnected || undefined}>
    {disconnected && <p role="alert" data-testid="hud-disconnected">{readOnlyWarning}</p>}
    {error && (!disconnected || error !== readOnlyWarning) && <p role="alert">{error}</p>}
    {incapacitated(me?.movement?.conditions) && <p role="status" data-testid="sheet-incapacitated">{ru.incapacitated}</p>}
    {conflict && <div className="session-conflict" data-testid="sheet-resource-conflict">
      <b>{msg('Лист изменился вне стола')}</b>
      <p>{msg('За столом · ')}{resourceSummary(conflict.table)}<br />{msg('В листе · ')}{resourceSummary(props.c)}</p>
      <p>{msg('На телефоне и у мастера разный остаток ресурсов. Можно принять все значения со стола или выйти с локальными данными.')}</p>
      <button className="primary" disabled={!ready || busy} onClick={conflict.accept}>{msg('Принять ресурсы со стола')}</button>
      <button onClick={() => leave(false)}>{msg('Оставить свои и выйти')}</button>
    </div>}
    {proposed && view.sheet && me?.slots && <div className="session-conflict" data-testid="sheet-conflict">
      <b>{msg('На телефоне другая версия героя')}</b>
      <p>{msg('За столом · ')}{view.sheet.level}{msg(' ур. · Хиты ')}{me.health?.current}/{me.health?.max}<br />
        {msg('В листе · ')}{proposed.level}{msg(' ур. · Хиты ')}{proposed.hp.current}/{proposed.hp.max}</p>
      <p>{msg('После боя можно обновить параметры и способности. Текущие хиты и потраченные ресурсы останутся со стола.')}</p>
      <button className="primary" disabled={!!view.initiative || !ready || busy}
        onClick={() => send({ type: 'updateProfile', id: me.id, revision: view.sheet!.revision,
          slotRevision: me.slots!.revision, healthRevision: me.healthRevision ?? 0, profile: proposed })}>
        {msg('Обновить параметры за столом')}
      </button>
    </div>}
    {session.focusInitiative && <PlayerScore ref={session.scoreCard} view={view} send={send} disabled={disabled}
      sheetMode={{ selected, set, ...contextualRollMode(selected, {
        character: props.c, sheet: props.sheet, kind: 'check', ability: 'dex',
      }) }} />}
    </div>
    {!view.paused && view.self && <TableMap {...session} view={view} error="" />}
    {!view.initiative && <><FigureLegend view={view} /><SignalSettings /></>}
  </section>;
}

function Turn({ sheet, c, interactionOnly }: TableCombatProps & { interactionOnly?: boolean }) {
  const { view, disabled: busy, send } = useSession();
  const token = view?.tokens.find(t => t.id === view.self);
  if (!view?.initiative || !token) return null;
  const disabled = busy || incapacitated(token.movement?.conditions);
  const actions = actionsOf(token);
  const mine = view.turn === token.id;
  const extra = c.turn?.extraActions ?? 0;
  const action = extra > 0 ? null : actions.action;
  const interaction = mine && <button data-testid="sheet-interact" title={ru.interact} aria-pressed={!!actions.interaction}
      disabled={disabled || token.defeated || !!actions.interaction || view.pendingMove?.id === token.id}
      onClick={() => send({ type: 'action', id: token.id, revision: actions.revision,
        initiativeRevision: view.initiative!.revision, change: { kind: 'interact' } })}>
      {interactionOnly ? msg('Взаимодействие с предметом') : ru.object}{actions.interaction ? ' ✓' : ''}
    </button>;
  if (interactionOnly) return interaction || null;
  const buttons = [
    ['action', msg('Действие'), action], ['bonus', msg('Бонус'), actions.bonus],
    ['reaction', msg('Реакция'), actions.reaction], ['dash', msg('Рывок'), action],
    ['disengage', msg('Отход'), action], [actions.prone ? 'stand' : 'prone', actions.prone ? msg('Встать') : msg('Лечь'), actions.prone && !canStandUp(token)],
  ] as const;
  return <><div className="session-turn" role="group" aria-label={msg('Действия в бою')}>{buttons.map(([kind, label, used]) => <button key={kind}
    title={kind === 'stand' ? (used ? msg('Недостаточно движения') : msg('Встать за ') + standCost(effectiveSpeed(token)) + msg(' фт')) : undefined}
    disabled={disabled || token.defeated || !!used || view.pendingMove?.id === token.id || (!mine && kind !== 'reaction')}
    onClick={() => send({ type: 'action', id: token.id, revision: actions.revision,
      initiativeRevision: view.initiative!.revision, change: { kind } })}>
    {label}{kind === 'stand' ? ' · ' + standCost(effectiveSpeed(token)) + msg(' фт') : used && (kind === 'action' || kind === 'bonus' || kind === 'reaction' || used === kind) ? ' ✓' : ''}
  </button>)}
    {interaction}
    {actions.ready && <button className="session-release" title={ru.releaseHint} data-testid="sheet-release"
      disabled={disabled || token.defeated || actions.reaction || actions.ready === 'released' || view.pendingMove?.id === token.id}
      onClick={() => send({ type: 'action', id: token.id, revision: actions.revision,
        initiativeRevision: view.initiative!.revision, change: { kind: 'release' } })}>
      {ru.readyAction} · {actions.ready === 'released' ? ru.released : actions.reaction ? ru.noReaction : ru.releaseAction}
    </button>}
  </div>
    {mine && <div role="status" className="tip" data-testid="sheet-turn-acts">
      {[
        c.turn?.attacks ? msg('Атаки ') + c.turn.attacks + msg(' из ') + sheet.attacksPerAction : '',
        c.turn?.pool ? c.turn.pool.label + msg(' · осталось ') + c.turn.pool.left : '',
        extra ? msg('Доп. действий ') + extra : '',
      ].filter(Boolean).join(' · ')}
    </div>}
    <FigureLegend view={view} />
    <SignalSettings />
  </>;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const selected = useCurrent();
  const [game, setGame] = useState<GameFile>();
  const [resume, setResume] = useState(remembered);
  const [endpoint, setEndpoint] = useState(savedAddress);
  const [active, enable] = useState(!!resume && (!installedSheet || !!endpoint));
  const [seat, setSeat] = useState(resume);
  const [returning, setReturning] = useState<'return' | 'borrow' | 'connected'>();
  const [attempt, retry] = useState(0);
  const local = useStore(s => s.chars[seat]);
  // An exported hero keeps its original character ID across game nights.
  // A credential from a previous export must never skip the new admission.
  const credentialId = local?.transferId ? seat + '/' + local.transferId : seat;
  const { view, send: dispatch, images, busy, error, setError, status, pin, waiting, admission } =
    useTable(active, returning ? '' : credentialId, endpoint, attempt);
  const unavailable = installedSheet && active && status === 'offline' && !view;
  const [last, setLast] = useState<View>();
  const ready = status === 'ready' || status === 'guest';
  // The phone chooses the hero. A stale or unrelated view must not bind
  // another character, even if the server sends the ID of a real local hero.
  const hero = seat;
  const candidate = view?.sheet ? view : status === 'guest' ? undefined : last;
  const confirmed = candidate?.sheet?.characterId === hero && candidate.sheet.transferId === local?.transferId ? candidate : undefined;
  const storageError = useStore(s => s.storageError);
  // Join unmounts when the player closes the dialog. Keep the exact immutable
  // version behind the outgoing profile until its private view is applied.
  const [submitted, setSubmitted] = useState<{ local: Character; before?: View }>();
  const send: Send = (command, done) => {
    if (command.type === 'updateProfile' && local && !installedSheet) {
      try { command = { ...command, character: campaignCharacter(local) }; }
      catch (e) { setError((e as Error).message); return; }
    }
    if (command.type === 'join' || command.type === 'recover' || command.type === 'updateProfile' || command.type === 'inventory') {
      if (local && command.profile?.characterId === hero) setSubmitted({ local, before: view });
    } else if (command.type === 'withdraw' || command.type === 'cancelRecovery') setSubmitted(undefined);
    dispatch(command, done);
  };
  const bound = !!active && !!local && local.id === selected?.id && !!confirmed?.sheet;
  // The final file is private to this export. It can arrive even when the
  // board (and therefore the live sheet) is no longer visible to the player.
  const result = active && local?.id === selected?.id && local?.transferId && view?.sessionResult?.transferId === local.transferId
    && view.sessionResult.characterId === hero ? view.sessionResult : undefined;
  const finished = !!result || (bound && !!view?.sessionFinished);
  const scoreCard = useRef<HTMLElement>(null);
  const enterCombat = useRef<(() => void) | null>(null);
  const focusInitiative = bound && playerCall(view) ? () => {
    if (!scoreCard.current) enterCombat.current?.();
    requestAnimationFrame(() => {
      scoreCard.current?.focus({ preventScroll: true });
      scoreCard.current?.scrollIntoView({ block: 'center' });
    });
  } : undefined;
  const me = confirmed?.tokens.find(t => t.id === confirmed.self);
  useEffect(() => {
    if (!active) return;
    if (view?.sheet && view.sheet.characterId === hero && view.sheet.transferId === local?.transferId) {
      setLast(view);
      setResume(view.sheet.characterId);
      if (installedSheet) {
        try { localStorage.setItem(addressKey, endpoint); } catch { /* Current tab only. */ }
      }
      remember(view.sheet.characterId);
    } else if (status === 'guest' && resume) {
      setLast(undefined);
      setResume('');
      remember('');
    }
  }, [view, status, resume, active, hero, endpoint, local?.transferId]);
  const build = useMemo(() => local && active ? localBuild(local) : undefined, [local, active]);
  const projection = useMemo(() => {
    if (local && confirmed?.sheet && confirmed.self && me) {
      try {
        return { current: projectResources(local, {
          ...confirmed.sheet, self: confirmed.self, turn: confirmed.turn, inCombat: !!confirmed.initiative, token: me,
        }) };
      } catch (e) { return { conflict: (e as Error).message }; }
    }
    return {};
  }, [local, confirmed, me]);
  const { current } = projection;
  // A GM condition or new equipment can change the build itself. Only use
  // the previous receipt when applying the confirmed fields reproduces the
  // server's new build exactly. The timestamp still protects offline edits.
  const projectedChange = current && build && confirmed?.sheet?.inventory && confirmed.sheet.build !== build.tag
    && localBuild(current)?.tag === confirmed.sheet.build;
  const receipt = confirmed?.self && confirmed.sheet
    ? lastReceipt(hero, confirmed.self, confirmed.sheet.build, {
      transferId: local?.transferId, previous: projectedChange ? build.tag : undefined,
    }) : undefined;
  const proposed = build && confirmed?.sheet && confirmed.sheet.build !== build.tag && receipt?.local !== build.tag
    && !projectedChange ? build.profile : undefined;
  const diverged = !!(current && local && !proposed && needsResourceChoice(local, current, receipt, submitted?.local));
  const canSave = bound && !!current && !proposed && !!build && !diverged;
  const canReadResult = finished && !!local && (!!result || (!local.transferId && canSave && !!view?.sheet?.inventory));
  const disabled = !canSave || !ready || busy || !view?.sheet || finished;
  const warning = (proposed && error) || projection.conflict || (view?.sessionFinished && !view.sessionResult && !view.sheet
    ? msg('Чтобы скачать итоги, попросите мастера снова показать карту и открыть вашу позицию.')
    : canReadResult ? '' :
    finished ? msg('Сессия завершена. Сверьте данные героя, чтобы открыть итоги.') :
    bound && !build ? msg('Проверьте параметры героя в автономном листе.') :
    view?.fogged ? msg('Миниатюра в тумане. Мастер откроет вашу позицию на карте.') :
    view?.paused ? msg('Мастер приостановил показ стола.') :
    active && status === 'offline' ? installedSheet && !confirmed
      ? error || msg('Не удалось подключиться. Проверьте общий Wi-Fi, адрес ПК и разрешение браузера на доступ к локальной сети. Если браузер запрещает HTTP, нужен защищённый адрес стола.')
      : readOnlyWarning :
    active && status === 'guest' && error === ru.login && !view && local?.id === selected?.id ? accessEnded : error);
  useLayoutEffect(() => {
    if (!bound || !local) return;
    return installTableSession({
      id: local.id,
      read: () => {
        if (disabled || !current) throw Error(warning || msg('Дождитесь ответа стола.'));
        return current;
      },
      change: (before, after) => {
        if (disabled || !me || !view) throw Error(msg('Дождитесь ответа стола.'));
        changeResource(before, after, view, send);
      },
    });
  }, [bound, local, me, current, disabled, view, send, warning]);

  function checkpoint() {
    if (!bound || !local || !current || !build || proposed || !view?.self || !view.sheet || view !== confirmed) return;
    // Sending an inventory update also schedules a render. Do not retire the
    // baseline until the server actually sends a different private view.
    if (submitted?.before === view) return;
    const next = commitTableResources(local, current);
    if (!next) return;
    if (submitted) setSubmitted(undefined);
    if (next === local && receipt?.updatedAt === next.updatedAt && receipt.local === build.tag) return;
    const tag = next === local ? build.tag : localBuild(next)?.tag;
    if (tag) rememberReceipt(next, view.self, view.sheet.build, tag, !useStore.getState().storageError);
  }
  // Only a private view is authoritative. Neither optimistic clicks nor a
  // stand-alone acknowledgement or a cached pre-disconnect view spend resources.
  useLayoutEffect(() => {
    if (!diverged) checkpoint();
  }, [bound, local, current, build, proposed, view, confirmed, diverged, submitted]);
  useLayoutEffect(() => {
    if (local && !storageError) flushReceipt(local);
  }, [local, storageError]);

  function leave(save: boolean) {
    if (save) {
      if (busy || !canSave) return;
      if (useStore.getState().storageError) useStore.getState().retrySave();
      if (useStore.getState().storageError) return;
      if (local) flushReceipt(local);
    }
    remember('');
    setReturning(undefined);
    enable(false);
    setSubmitted(undefined);
    setLast(undefined);
    setResume('');
  }
  return <Context.Provider value={{ view, disabled, images, ready, busy, active, bound, error: warning, send, pin, waiting, proposed,
    canSave, conflict: diverged && view?.sheet && current ? { table: current, accept: checkpoint } : undefined,
    preview: file => {
      // Disconnect an idle guest socket (for example, a revoked seat)
      // before binding the connection to the new file.
      if (active) leave(false);
      setGame(file);
    },
    request: borrow => {
      setSubmitted(undefined);
      setLast(undefined);
      setSeat('');
      setReturning(borrow ? 'borrow' : 'return');
      enable(true);
    },
    scoreCard, enterCombat, focusInitiative, endpoint, unavailable, connect: origin => {
      if (installedSheet && parseAddress(origin)?.origin !== origin) return;
      if (unavailable) retry(n => n + 1);
      setSubmitted(undefined);
      setReturning(undefined);
      setEndpoint(origin);
      setSeat(useStore.getState().currentId ?? '');
      enable(true);
    }, leave }}>
    {bound && <Rolls key={hero} />}
    {bound && <Abilities key={'acts-' + hero} />}
    {!installedSheet && game && <GamePreview game={game} close={() => setGame(undefined)} />}
    {returning && returning !== 'connected' &&
      <ReturnHero invite={invite} borrow={returning === 'borrow'} admission={admission} view={view}
        waiting={waiting} send={send} busy={busy} ready={ready} error={warning}
        close={() => leave(false)} select={hero => {
          setSeat(hero.id);
          setReturning('connected');
          requestAnimationFrame(() => enterCombat.current?.());
        }} />}
    {canReadResult && local &&
      <GameResult key={result?.transferId ?? hero} result={result} character={current ?? local}
        nickname={savedSeats().find(row => row.characterId === hero && (!view?.self || row.hero === view.self))?.nickname} exit={() => {
        leave(false);
        useStore.getState().select(null);
      }} />}
    <PlayerSignals view={bound ? view : undefined} status={status}>
      <TableProvider value={{
        Combat, Session: SessionDialog, Invitation, focusInitiative,
        GameImport: installedSheet ? undefined : GameImport,
        fighting: bound && !!confirmed?.initiative,
        status: !active ? undefined : waiting || pin ? 'waiting' : !ready ? 'offline'
          : !bound || proposed || diverged ? 'attention' : view?.paused ? 'paused' : 'connected',
        ...(bound ? { Turn, Spell, project: (c: Character) => !proposed && !diverged && current?.id === c.id ? current : c } : {}),
      }}>{children}</TableProvider>
    </PlayerSignals>
  </Context.Provider>;
}

function changeResource(before: Character, after: Character, view: View, send: Send) {
  const token = view.tokens.find(t => t.id === view.self)!;
  const id = token.id;
  const revision = view.sheet!.revision;
  // A rest or a compound ability must never be reduced to its first changed field.
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const diff = (Object.keys({ ...before, ...after }) as (keyof Character)[]).filter(k => !same(before[k], after[k]));
  if (!diff.length) return;
  const only = (...keys: (keyof Character)[]) => diff.every(k => keys.includes(k));
  if (only('inventory', 'money') && view.sheet?.inventory && token.slots) {
    // Recompute mechanics from the candidate equipment. The command carries
    // a sanitised profile only, without item notes or other local fields.
    const parsed = heroProfile.safeParse(deriveProfile(after, undefined, true));
    if (!parsed.success || !parsed.data.inventory || !parsed.data.money) throw Error(msg('Проверьте снаряжение и количество монет.'));
    return send({ type: 'inventory', id, revision, healthRevision: token.healthRevision ?? 0,
      slotRevision: token.slots.revision, inventory: parsed.data.inventory, money: parsed.data.money, profile: parsed.data });
  }
  if (diff.includes('conditions')) throw Error(msg('За столом состояния отмечает мастер. Для положения лёжа используйте кнопки хода.'));
  if (only('inspiration')) {
    if (after.inspiration || !token.inspiration) throw Error(ru.inspirationGM);
    return send({ type: 'inspiration', id, active: false, revision: token.inspirationRevision ?? 0 });
  }
  const atZero = after.hp.current === 0;
  if ((diff.includes('hp') || diff.includes('deathSaves')) && after.hp.maxOverride === before.hp.maxOverride
      && only('hp', 'deathSaves', 'concentration', 'concentrationSlot', 'toggles')
      && (atZero ? !after.concentration && !after.toggles.rage &&
        same({ ...before.toggles, rage: false }, { ...after.toggles, rage: false })
        : only('hp', 'deathSaves') && (!diff.includes('deathSaves') || before.hp.current === 0))) {
    return send({ type: 'health', id, revision: token.healthRevision ?? 0,
      deathSaves: atZero ? after.deathSaves : undefined,
      change: { kind: 'set', max: token.health!.max, current: after.hp.current, temp: after.hp.temp } });
  }
  if (only('concentration', 'concentrationSlot') && before.concentration && !after.concentration) {
    return send({ type: 'adjust', id, revision, change: { kind: 'endConcentration' } });
  }
  if (only('toggles') && before.toggles.rage && same({ ...before.toggles, rage: false }, after.toggles)) {
    return send({ type: 'adjust', id, revision, change: { kind: 'endRage' } });
  }
  if (only('slotsUsed') && after.slotsUsed.length === before.slotsUsed.length) {
    const levels = after.slotsUsed.flatMap((v, i) => v !== before.slotsUsed[i] ? [i] : []);
    if (levels.length === 1) {
      const i = levels[0]!;
      const delta = after.slotsUsed[i]! - before.slotsUsed[i]!;
      if (Math.abs(delta) === 1) return send({ type: 'slots', id, revision: token.slots!.revision,
        change: { kind: delta > 0 ? 'spend' : 'restore', level: i + 1 } });
    }
  }
  if (only('pactUsed')) {
    const delta = after.pactUsed - before.pactUsed;
    if (delta === 1 || delta === -1) return send({ type: 'adjust', id, revision, change: { kind: 'pact', delta } });
  }
  if (only('used')) {
    const changed = Object.keys({ ...before.used, ...after.used }).filter(k => before.used[k] !== after.used[k]);
    if (changed.length === 1) {
      const resource = changed[0]!;
      const delta = (after.used[resource] ?? 0) - (before.used[resource] ?? 0);
      if (delta === 1 || delta === -1) return send({ type: 'adjust', id, revision, change: { kind: 'counter', resource, delta } });
    }
  }
  throw Error(msg('Для этой правки сначала сохраните итоги и выйдите из сессии.'));
}
