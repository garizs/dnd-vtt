import { msg } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  CircleSlash2, Copy, Dices, Eye, EyeOff, Maximize,
  Minimize, Pencil, Plus, QrCode, RotateCcw, Star, Swords, Trash2, Undo2, X,
} from 'lucide-react';
import { defaultGrid, coord, maxHeroes, sameCell, type Cell, type View, type Token } from '@vtt/shared/table/protocol.ts';
import { planMove, spansWall } from '@vtt/shared/table/movement.ts';
import { fits, footprint, sizeOf, span, tinyCapacity } from '@vtt/shared/table/footprint.ts';
import { spansExcluded } from '@vtt/shared/table/relief.ts';
import { FigureControls } from './FigureControls.tsx';
import { HeroCard } from './HeroCard.tsx';
import { SpeedControls } from './SpeedControls.tsx';
import { MovePreview } from './Movement.tsx';
import { MoveDecision, PendingMove } from './Opportunities.tsx';
import { TurnControls } from './TurnControls.tsx';
import { Board, Avatar } from './Board.tsx';
import { EnemyList } from './EnemyList.tsx';
import { CameraStage } from './Camera.tsx';
import { useSignals } from './Signals.tsx';
import { useTerrainTool } from './Terrain.tsx';
import { LightingPanel } from './Lighting.tsx';
import { Editor, loadImage, Modal } from './Editor.tsx';
import { MapTools } from './MapTools.tsx';
import { confirmDesktop, mode, room, useTable, type Send } from './connection.ts';
import { ru } from './ru.ts';
import './style.css';
import { GMInitiative, PhoneInitiative, DisplayInitiative } from './Initiative.tsx';
import { DisplayLobby } from './DisplayLobby.tsx';
import './display.css';
import { Collect } from './Collect.tsx';
import { PlayerScore } from './PlayerScore.tsx';
import { GMShow, DisplayShow } from './Presentation.tsx';
import { Lobby } from './Lobby.tsx';
import { WaitingForGM } from './WaitingForGM.tsx';
import { FigureLegend, PlayerSignals, SignalSettings } from './PlayerSignals.tsx';
import { Broadcast, Intermission } from './Broadcast.tsx';
import { RecoverPhone, TransferHero } from './Recovery.tsx';
import { Locations } from './Locations.tsx';
import { Soundtrack } from './Soundtrack.tsx';
import { HealthButton } from './Health.tsx';
import { useHealthPanel } from './HealthPanel.tsx';
import { useSessionFeed } from './SessionFeed.tsx';
import { TokenMenu, type TokenMenuAction } from './TokenMenu.tsx';
import { Casts } from './Casts.tsx';
import { CombatLog } from './CombatLog.tsx';
import { Dice } from './Dice.tsx';
import { DisplayRoll } from './DisplayRoll.tsx';
import { Slots } from './Slots.tsx';
import { useAreaTool } from './Areas.tsx';
import { useFogTool } from './Fog.tsx';
import { useMarkTool } from './Marks.tsx';
import { Groups } from './Groups.tsx';
import { Bestiary } from './Bestiary.tsx';
import { GMHints, ToolButton } from './GMHints.tsx';
import './gm.css';
import { CreatureCard } from './CreatureCard.tsx';
import { RevealControls } from './RevealControls.tsx';
import { catalog } from './catalog.ts';
import { monsterId, type MobTemplate } from '@vtt/shared/table/bestiary.ts';
import { About } from './About.tsx';
import { Campaigns } from './Campaigns.tsx';
import { Readiness } from './Readiness.tsx';

function InviteAddress({ view, send, disabled }: Pick<TableProps, 'view' | 'send' | 'disabled'>) {
  if (!view.addresses || !view.playUrl) return null;
  return <label className="invite-network">
    {msg('Сеть для подключения телефонов')}
    <select data-testid="invite-addresses" value={new URL(view.playUrl).origin} disabled={disabled}
      onChange={e => send({ type: 'selectAddress', origin: e.currentTarget.value })}>
      {view.addresses.map(a => <option key={a.origin} value={a.origin}>
        {a.label} · {new URL(a.origin).host}
      </option>)}
    </select>
    <small>{msg('Сменится только адрес в QR. Код и места игроков сохранятся.')}</small>
  </label>;
}

// A development server can run without the sibling sheet checkout. Keep the
// original quick join available there, as well as for old printed /j links.
function hasGameSheet() {
  return fetch('/sheet/index.html', { method: 'HEAD' }).then(res => res.ok, () => false);
}

function Invite({ url }: { url: string }) {
  const [qr, setQR] = useState('');
  useEffect(() => {
    let current = true;
    void hasGameSheet().then(available => {
      const target = available ? new URL('/sheet/?code=' + url.slice(-4), url).href : url;
      return QRCode.toDataURL(target, { width: 420, margin: 3 });
    }).then(value => { if (current) setQR(value); });
    return () => { current = false; };
  }, [url]);
  return <div className="invitation">
    <h2>{ru.invitation}</h2>
    {url.includes('//localhost:') ? <p>{ru.noNetwork}</p> :
      <>{qr && <img src={qr} alt={ru.qr} />}<p>{ru.qr}</p></>}
    <strong>{url.slice(-4)}</strong><small data-testid="invite-address">{new URL(url).origin}</small>
  </div>;
}

function SheetLink() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    void hasGameSheet().then(setAvailable);
  }, []);
  if (!available) return null;
  return <a className="button sheet-link" href={'/sheet/' + (room ? '?code=' + room : '')}>{msg('Играть из листа персонажа')}</a>;
}

type TableProps = { view: View; images: Map<string, string>; send: Send; disabled: boolean; error: string };
const title = (view: View) => view.locationName ?? (view.map ? ru.custom : ru.scene);

function Display({ view, images, hideInvite, offline }: Pick<TableProps, 'view' | 'images'> & { hideInvite?: boolean; offline?: boolean }) {
  if (view.presentation) return <DisplayShow view={view} images={images} />;
  return <main className="display">
    {view.initiative && view.turn && <DisplayInitiative view={view} images={images} />}
    <CameraStage view={view}><Board view={view} images={images} /></CameraStage>
    {!hideInvite && view.invite && <DisplayLobby view={view} images={images}>
      <Invite key={view.invite} url={view.invite} />
    </DisplayLobby>}
    {!offline && <DisplayRoll view={view} />}
  </main>;
}

function Master({ view, images, send, disabled, error }: TableProps) {
  useEffect(confirmDesktop, []);
  const [id, select] = useState<string>();
  const [at, place] = useState<Cell>();
  const [waypoints, setWaypoints] = useState<Cell[]>([]);
  const [modal, setModal] = useState<'add' | 'hero' | 'edit' | 'invite' | 'check' | 'remove'>();
  const [dropped, setDropped] = useState<{ img: HTMLImageElement; name: string }>();
  const [copy, setCopy] = useState<Token>();
  const [bestiary, setBestiary] = useState(false);
  const [template, setTemplate] = useState<MobTemplate>();
  const [catalogError, setCatalogError] = useState('');
  const dropRequest = useRef(0);
  const catalogButton = useRef<HTMLButtonElement>(null);
  const [fileError, setFileError] = useState(false);
  const current = view.tokens.find(t => t.id === id);
  const preparing = view.activeId !== view.locationId;
  const lockedHero = preparing && current?.kind === 'hero';
  const hp = useHealthPanel(view, true, send, disabled, error);
  const sessionFeed = useSessionFeed(view);
  const live = view.live ?? view.preview;
  const [menu, setMenu] = useState<{ id: string; x: number; y: number }>();
  const speedButton = useRef<HTMLButtonElement>(null);
  const figureButton = useRef<HTMLButtonElement>(null);
  const ownerButton = useRef<HTMLButtonElement>(null);
  const active = view.tokens.find(t => t.id === view.turn);
  const { pendingMove: pending, awaitingLocation } = view;
  const area = useAreaTool(view, send, disabled);
  const fog = useFogTool(view, send, disabled || !!area.placement);
  const marks = useMarkTool(view, send, disabled || !!area.placement || !!fog.placement);
  const terrain = useTerrainTool(view, send, disabled || !!(area.placement || fog.placement || marks.placement));
  const placing = !!(area.placement || fog.placement || marks.placement || terrain.placement);
  const signals = useSignals(view, send, disabled || placing);
  const drawing = placing || signals.active;
  const browsing = bestiary && !drawing && !view.paused && !pending;
  const interactive = !drawing && !browsing && !pending && !view.paused && !modal;
  useEffect(() => {
    if (!interactive || !current) setMenu(undefined);
  }, [interactive, current?.id]);
  useEffect(() => {
    if (!browsing) setBestiary(false);
    return () => { dropRequest.current++; };
  }, [browsing, view.locationId, view.mapRevision]);
  const actor = drawing ? undefined : pending ? active : current;
  const destination = drawing ? undefined : pending?.at ?? at;
  const plan = actor ? planMove(view.tokens, actor, view.turn, destination, true, view.grid, undefined,
    { ground: view.ground, alternating: view.alternating, strictness: view.strictness,
      waypoints: pending ? pending.waypoints : waypoints }) : undefined;
  const preview = !pending && current && plan && at && (!sameCell(current, at) || waypoints.length > 0);
  function cancelPlan() { place(undefined); setWaypoints([]); }
  useEffect(cancelPlan, [view.mapRevision, view.turn]);
  useEffect(() => { if (!current) setWaypoints([]); }, [id]);
  const first = current && !current.hidden && !current.defeated ? current
    : view.tokens.find(t => t.kind === 'hero' && !t.defeated) ?? view.tokens.find(t => !t.hidden && !t.defeated);
  useEffect(() => {
    close();
    setBestiary(false);
    setFileError(false);
    choose(view.turn ?? undefined);
  }, [view.locationId]);
  useEffect(() => {
    if (!modal && view.turn) choose(view.turn);
    else if (current) place(undefined);
  }, [view.turn]);
  useEffect(() => {
    if (pending && !modal) choose(pending.id);
  }, [pending?.request, modal]);
  const { cols, rows } = view.grid ?? defaultGrid;
  const occupied = new Uint8Array(cols * rows);
  for (const t of view.tokens) for (const p of footprint(t)) {
    const i = p.y * cols + p.x;
    occupied[i] = Math.min(tinyCapacity, occupied[i]! + (sizeOf(t) === 'tiny' ? 1 : tinyCapacity));
  }
  function free(candidate: Token, p: Cell) {
    const capacity = sizeOf(candidate) === 'tiny' ? tinyCapacity : 1;
    return fits(candidate, { cols, rows }, p)
      && !spansExcluded(view.ground?.relief, p, span(candidate))
      && footprint(candidate, p).every(cell => occupied[cell.y * cols + cell.x]! < capacity)
      && (view.strictness === 'off' || !spansWall(candidate, p, { cols, rows }, view.ground));
  }
  function* openCells(candidate?: Token): Generator<Cell, undefined> {
    for (let i = 0; i < rows * cols; i++) {
      const p = { x: i % cols, y: Math.floor(i / cols) };
      if (candidate ? free(candidate, p) : !occupied[i] && !spansExcluded(view.ground?.relief, p)) yield p;
    }
  }
  const available = openCells().next().value;
  const heroLimit = view.tokens.filter(t => t.kind === 'hero').length >= maxHeroes;
  function addAtCell(kind: 'add' | 'hero') {
    const dest = (!current && at) || available;
    if (!dest) return;
    if (spansExcluded(view.ground?.relief, dest)) {
      setCatalogError(msg('Выберите клетку внутри игрового поля.'));
      return;
    }
    select(undefined);
    setBestiary(false);
    place(dest);
    setModal(kind);
  }
  const close = () => { setModal(undefined); setDropped(undefined); setCopy(undefined); setTemplate(undefined); };
  function browse() {
    if (current) choose();
    setCatalogError('');
    setBestiary(true);
  }
  function exitCatalog() {
    setBestiary(false);
    requestAnimationFrame(() => catalogButton.current?.focus());
  }
  function placeMonster(mob: MobTemplate, dest = at) {
    if (disabled) return;
    const candidate: Token = {
      id: '', x: 0, y: 0, kind: 'mob', name: mob.name, color: mob.color, portrait: null,
      figure: { size: mob.creature?.size ?? 'medium', side: 'enemy', facing: 0 },
    };
    dest ??= openCells(candidate).next().value;
    if (!dest || !free(candidate, dest)) {
      setCatalogError(msg('Выберите свободное место для всей миниатюры.'));
      return;
    }
    select(undefined);
    place(dest);
    setTemplate(mob);
    setBestiary(false);
    setModal('add');
  }
  async function dropMonster(id: string, dest: Cell) {
    if (!browsing || disabled || !monsterId.safeParse(id).success) return;
    const request = ++dropRequest.current;
    setCatalogError('');
    try {
      const { mob } = await catalog.get(id);
      if (request === dropRequest.current) placeMonster(mob, dest);
    } catch {
      if (request === dropRequest.current) setCatalogError(msg('Не удалось загрузить существо. Повторите выбор.'));
    }
  }
  function duplicate(original: Token) {
    const base = original.name.replace(/ \d+$/, '').slice(0, 28);
    let n = 2;
    while (view.tokens.some(t => t.name === base + ' ' + n)) n++;
    const distance = (p: Cell) => Math.abs(p.x - original.x) + Math.abs(p.y - original.y);
    let nearest: Cell | undefined;
    for (const p of openCells(original)) {
      if (!nearest || distance(p) < distance(nearest)) nearest = p;
      if (distance(nearest) <= 1) break;
    }
    if (!nearest) return setCatalogError(msg('Для копии такого размера нет свободного места.'));
    place(nearest);
    select(undefined);
    setCopy({ ...original, name: base + ' ' + n });
    setModal('add');
  }
  async function drop(file: File, dest: Cell) {
    setFileError(false);
    try {
      const img = await loadImage(file);
      setDropped({ img, name: file.name.replace(/\.[^.]+$/, '').slice(0,32) });
      select(undefined);
      place(dest);
      setModal('add');
    } catch { setFileError(true); }
  }
  function choose(next?: string) { setMenu(undefined); setCatalogError(''); select(next); cancelPlan(); }
  function tokenMenu(id: string, x: number, y: number) {
    if (!interactive || disabled) return;
    choose(id);
    setMenu({ id, x, y });
  }
  function passTurn(token: Token) {
    send({ type: 'turn', id: token.id, revision: view.initiative?.revision ?? null }, cancelPlan);
  }
  function menuAction(action: TokenMenuAction) {
    if (!current || !interactive || disabled) return;
    switch (action) {
      case 'damage': case 'heal': return hp.open(current, { digit: '', heal: action === 'heal' });
      case 'visibility': return toggle(current);
      case 'turn': return passTurn(current);
      case 'revive': return send({ type: 'defeat', id: current.id, defeated: false });
      case 'conditions': return speedButton.current?.click();
      case 'owner': return ownerButton.current?.click();
      case 'size': {
        const trigger = figureButton.current;
        if (!trigger) return;
        if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
        requestAnimationFrame(() => {
          const panel = trigger.getAttribute('aria-controls');
          if (panel) document.getElementById(panel)?.querySelector('select')?.focus();
        });
        return;
      }
      case 'lobby':
        setModal('invite');
        requestAnimationFrame(() => {
          const row = document.querySelector<HTMLElement>('.lobby-row[data-id="' + CSS.escape(current.id) + '"]');
          if (!row) return;
          row.tabIndex = -1;
          row.focus();
          row.scrollIntoView({ block: 'nearest' });
        });
        return;
    }
  }
  function move(dest: Cell, dragged?: string) {
    const actor = dragged ? view.tokens.find(t => t.id === dragged) : current;
    if (!actor) return place(dest);
    if (actor !== current) choose(actor.id);
    if (sameCell(actor, dest) && (!waypoints.length || actor !== current)) return cancelPlan();
    if (view.turn || view.ground?.relief ||
        ((view.ground?.blocked || actor.fearSource) && planMove(view.tokens, actor, null, dest, true, view.grid, undefined, view).reason)) place(dest);
    else send({ type: 'move', id: actor.id, from: { x: actor.x, y: actor.y }, turn: null, at: dest });
  }
  function toggle(t: Token) { send({ type: 'hide', id: t.id, hidden: !t.hidden }); }
  function undoLast() {
    if (view.undo) send({ type: 'undo', id: view.undo.id }, () => choose());
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (menu) return;
      if (browsing) {
        if (!e.defaultPrevented && e.key === 'Escape' && !document.querySelector('dialog[open]')) exitCatalog();
        return;
      }
      if (e.ctrlKey && e.code === 'KeyZ' && !e.altKey && !e.shiftKey && !e.repeat && !e.defaultPrevented
          && !marks.placement && !area.placement && !modal && !disabled && !view.paused && (view.undo || terrain.placement || fog.placement || signals.active) && !document.querySelector('dialog[open]')
          && !(e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable]'))) {
        e.preventDefault();
        if (terrain.placement) terrain.undo();
        else if (signals.active) signals.undo();
        else if (fog.placement) fog.undo();
        else undoLast();
        return;
      }
      if (modal || pending || view.paused || disabled || document.querySelector('dialog[open]') || e.ctrlKey || e.altKey || e.metaKey || e.repeat
        || e.defaultPrevented) return;
      if (area.placement) {
        if (e.key === 'Escape') area.close();
        return;
      }
      if (fog.placement) {
        if (e.key === 'Escape') fog.close();
        return;
      }
      if (marks.placement) {
        if (e.key === 'Escape') marks.close();
        return;
      }
      if (terrain.placement?.tool === 'relief' && e.key === 'Escape') return terrain.close();
      if (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable]')) return;
      if (terrain.placement) {
        if (e.key === 'Escape') terrain.close();
        if (e.key === 'Delete') terrain.remove();
        return;
      }
      if (signals.active) {
        if (e.key === 'Escape' || e.code === 'KeyR') signals.close();
        return;
      }
      if (e.code === 'KeyB') {
        e.preventDefault();
        browse();
        return;
      }
      if (e.code === 'KeyW') {
        e.preventDefault();
        terrain.open();
        return;
      }
      if (e.code === 'KeyR') {
        e.preventDefault();
        signals.open();
        return;
      }
      if (e.code === 'KeyM') {
        e.preventDefault();
        marks.open();
        return;
      }
      if (e.code === 'KeyF') {
        e.preventDefault();
        fog.open();
        return;
      }
      const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
      if (current && !lockedHero && digit && (e.shiftKey || /^\d$/.test(e.key))) {
        e.preventDefault();
        hp.open(current, { digit, heal: e.shiftKey });
        return;
      }
      if (e.key === 'Escape') choose();
      if (current?.kind === 'mob' && ['h', /* i18n-data */ 'р'].includes(e.key.toLowerCase())) toggle(current);
      if (!lockedHero && current && e.key === 'Delete') setModal('remove');
    }
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  });
  const alert = error && <small role="alert">{error}</small>;
  const turnBlocked = disabled || !!view.paused || !!pending;
  const startHint = !first ? msg('Добавьте или откройте хотя бы одну неповерженную фигуру.')
    : pending ? ru.pending : msg`Сразу передать ход участнику «${first.name}». Для бросков сначала соберите инициативу.`;
  const undoHint = view.paused ? msg('Чтобы отменить действие, сначала верните карту.')
    : drawing ? msg('Завершите работу с инструментом карты, чтобы отменить действие на столе.')
    : view.undo ? msg('Отменить ') + view.undo.label + ' · Ctrl+Z' : msg('Нет действий для отмены · Ctrl+Z');
  const editingRelief = terrain.placement?.tool === 'relief' ? terrain.placement : undefined;
  return <main className={editingRelief ? 'gm gm-relief' : 'gm'}>
    <GMHints />
    {editingRelief && <header className="relief-top">
      <div className="brand"><Dices /><h1>{ru.title}</h1></div>
      <span className="relief-location" title={title(view)}>{title(view)}</span>
      {editingRelief.toolbar}
    </header>}
    <header className="top">
      <div className="brand"><Dices /><h1>{ru.title}</h1><Campaigns view={view} disabled={disabled} /></div>
      <span className="spacer" />
      <ToolButton className="icon" data-testid="undo" onClick={undoLast}
        disabled={disabled || !view.undo || drawing || view.paused} aria-label={undoHint} title={undoHint}>
        <Undo2 />
      </ToolButton>
      <Dice view={view} send={send} disabled={disabled || !!view.paused} error={error} />
      <ToolButton data-testid="invite-open" disabled={view.paused} onClick={() => setModal('invite')}
        title={view.paused ? msg('Верните карту, чтобы пригласить игроков.')
          : msg('Подключить игроков по QR или коду, принять заявки и завершить сессию.')}>
        <QrCode />{ru.invite}{!!view.activeTransfers && msg(' · Сессия')}
        <b>{view.lobby?.requests.length ? msg('Ждут ') + view.lobby.requests.length : view.online?.length}</b>
      </ToolButton>
      <Broadcast view={view} send={send} disabled={disabled} error={error}
        publication={!preparing && <GMShow view={view} images={images} selected={current} send={send} disabled={disabled} error={error} />}
        live={view.curtain ? <Intermission phone={false} handout={false} />
          : live && <Display key={live.locationId} view={live} images={images} />}>
        {view.preview && <Display view={view.preview} images={images} hideInvite={view.curtain} />}
      </Broadcast>
    </header>
    <section className="workspace">
      <header className="scene" inert={view.paused}>
        <Locations {...{ view, images, send, error }} disabled={disabled || drawing} />
        {awaitingLocation && <button className="primary" data-testid="move-awaiting-location" disabled={disabled || view.paused}
          title={view.locations?.find(location => location.id === awaitingLocation)?.name}
          onClick={() => send({ type: 'selectScene', id: awaitingLocation })}>{msg('К запросу движения')}</button>}
        <span className="spacer" />
        {!placing && signals.controls}
        {!signals.active && !marks.placement && !fog.placement && !area.placement && terrain.controls}
        {!signals.active && !terrain.placement && !fog.placement && !area.placement && marks.controls}
        {!signals.active && !terrain.placement && !marks.placement && fog.controls}
        {!signals.active && !terrain.placement && !marks.placement && !fog.placement && area.controls}
        <MapTools {...{ view, send, error }} disabled={disabled || drawing} />
      </header>
      {fileError && <small role="alert">{ru.badImage}</small>}
      {catalogError && <small role="alert">{catalogError}</small>}
      <div className="table-area">
        <CameraStage key={view.locationId + ':' + view.mapRevision} {...{ view, send, disabled }} inert={view.paused || !!pending}>
          <Board {...{ view, images, plan }} signals={signals.board}
          tokenMenu={interactive && !disabled ? tokenMenu : undefined}
          dragHero={interactive && !disabled && view.locationId === view.activeId
            ? id => send({ type: 'drag', id }) : undefined}
          at={destination} selected={actor?.id} select={browsing ? undefined : choose}
          target={browsing ? dest => { place(dest); setCatalogError(''); } : move}
          drop={browsing || editingRelief ? undefined : drop} dropMonster={browsing ? dropMonster : undefined}
          placement={area.placement} fogPlacement={fog.placement} markPlacement={marks.placement} terrainPlacement={terrain.placement} />
        </CameraStage>
        {view.soundtrack && <Soundtrack key={view.soundtrack.videoId + ':' + view.soundtrack.start} music={view.soundtrack} />}
      </div>
      {signals.active ? signals.panel : preview && !view.paused ? <MovePreview actor={current} view={view} at={at} gm plan={plan}
        disabled={disabled} send={send} setWaypoints={setWaypoints} cancel={cancelPlan} /> :
        <footer>{drawing ? <span>{terrain.placement?.tool === 'relief' ? msg('Рельеф · Ctrl+Z — отменить') : terrain.placement ? msg('Стены и местность · Ctrl+Z — отменить') : marks.placement ? msg('Метки') : fog.placement ? msg('Туман · Ctrl+Z — отменить правку') : msg('Примерка')}{msg(' · Esc — выйти')}</span> : hp.undoButton ?? <span>{pending ? msg('Выберите реакции справа или разрешите пройти без них.')
          : current?.health?.max && !lockedHero ? msg('Введите число. Enter — урон, Shift + Enter — лечение.')
          : current ? ru.gmHint : msg('Выберите клетку для фигуры. Удерживайте кнопку для подсказки.')}</span>}
          {sessionFeed}
        </footer>}
    </section>
    {browsing ? <aside className="panel catalog-panel">
      <Bestiary disabled={disabled || !occupied.some(n => n < tinyCapacity)} close={exitCatalog} choose={placeMonster}
        manual={() => addAtCell('add')} canCreate={!!available} />
    </aside> : terrain.panel ?? marks.panel ?? fog.panel ?? area.panel ?? <aside className="panel gm-roster" inert={view.paused}>
      <section className="gm-turn" aria-label={msg('Управление боем')}>
      {active && view.initiative
        ? <GMInitiative view={view} send={send} images={images} disabled={turnBlocked} />
        : !view.initiativeCall && <div className="turn"><Swords /><small>{ru.free}</small>
          <ToolButton className="combat-start" data-testid="combat-start" title={startHint} disabled={turnBlocked || !first}
            onClick={() => first && send({ type: 'turn', id: first.id, revision: null }, () => choose(first.id))}>{ru.startCombat}</ToolButton>
        </div>}
      <Collect view={view} images={images} send={send} disabled={turnBlocked} error={error} />
      </section>
      <div className="roster-scroll" key={view.locationId}>
      <CombatLog {...{ view, disabled, send, error }} edit={token => { choose(token.id); hp.open(token); }} />
      <Casts {...{ view, disabled, send, error }} />
      <LightingPanel view={view} at={at ?? current} send={send} disabled={turnBlocked} />
      {pending && active ? <MoveDecision key={pending.request} actor={active} pending={pending}
        tokens={view.tokens} images={images} send={send} disabled={disabled}>
        <HealthButton token={active} disabled={disabled || (preparing && active.kind === 'hero')} open={() => hp.open(active)} />
        {!preparing && <TransferHero hero={active} send={send} disabled={disabled} playUrl={view.playUrl}
          online={!!view.online?.includes(active.id)} error={error} />}
      </MoveDecision> : <>
        <header className="roster-title"><h2>{ru.everyone}</h2><b>{view.tokens.length}</b>
          <span className="spacer" />
          <Groups key={view.locationId} view={view} images={images} send={send} error={error} selected={current?.id}
            disabled={disabled || !!view.paused || !!pending} /></header>
        <div className="roster-add">
          <ToolButton className="primary" data-testid="bestiary-open" ref={catalogButton}
            disabled={disabled || drawing} title={drawing ? msg('Сначала закройте инструмент карты.')
              : msg('Выбрать из бестиария, взять свой шаблон или создать вручную · B')} aria-keyshortcuts="B" onClick={browse}>
            <Plus />{ru.add}{at && !current && ' · ' + coord(at)}</ToolButton>
          <ToolButton disabled={disabled || !available || heroLimit || preparing}
            title={preparing ? ru.party : heroLimit ? ru.full : !available ? msg('Нет свободных клеток.') : ru.createHero}
            onClick={() => addAtCell('hero')}><Plus />{ru.hero}</ToolButton>
        </div>
        <div className="list">
          {!view.tokens.length && <p>{preparing ? msg('Выберите клетку и добавьте существо. Когда всё готово, нажмите «Показать игрокам».')
            : msg('Выберите клетку для фигуры. Через «Пригласить» игроки подключат своих героев.')}</p>}
          {view.tokens.map(t => <div className={'row' + (t.id === id ? ' chosen' : '')} key={t.id} data-token-id={t.id}>
            <button className="person" onClick={() => choose(id === t.id ? undefined : t.id)}
              aria-haspopup="menu" onKeyDown={event => {
                if (!interactive || disabled || !(event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) return;
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                tokenMenu(t.id, rect.left, rect.bottom);
              }} onContextMenu={event => {
                if (!interactive || disabled) return;
                event.preventDefault();
                event.currentTarget.focus({ preventScroll: true });
                const rect = event.currentTarget.getBoundingClientRect();
                tokenMenu(t.id, event.clientX || rect.left, event.clientY || rect.bottom);
              }}>
              <Avatar token={t} images={images} view={view} />
            <span><strong title={t.name}>{t.name}</strong><small>{coord(t)}
                {t.kind === 'hero' && ' · ' + (view.gmHeroes?.includes(t.id) ? ru.atPC : view.online?.includes(t.id) ? ru.online : ru.offlineHero)}
                {t.stats?.ac != null && ' · ' + ru.ac + ' ' + t.stats.ac}
                {t.defeated && msg(' · Повержен')}
              </small></span>
            </button>
            <Slots token={t} send={send} disabled={disabled || preparing || !!view.paused} error={error} />
            <HealthButton token={t} disabled={disabled || (preparing && t.kind === 'hero')}
              open={() => { choose(t.id); hp.open(t); }} />
            {t.kind === 'mob' && <button className="icon" title={t.hidden ? ru.show : ru.hide} onClick={() => toggle(t)}>
              {t.hidden ? <EyeOff /> : <Eye />}</button>}
          </div>)}
        </div>
        {current && <section className="details">
          <header><h3>{current.name}</h3><span className="spacer" />
            {current.kind === 'hero' && !preparing && <TransferHero key={current.id} openRef={ownerButton} hero={current} send={send} disabled={disabled} playUrl={view.playUrl}
              online={!!view.online?.includes(current.id)} error={error} />}
            {current.kind === 'mob' && <button className="icon" title={ru.copy} disabled={!available && sizeOf(current) !== 'tiny'} onClick={() => duplicate(current)}><Copy /></button>}
            <button className="icon" title={ru.close} onClick={() => choose()}><X /></button></header>
          <HeroCard token={current} view={view} />
          <div className="health-actions">
            <HealthButton token={current} disabled={disabled || lockedHero} open={() => hp.open(current)} />
            {current.kind === 'hero' && <button className="inspiration" data-testid="gm-inspiration"
              aria-pressed={!!current.inspiration} disabled={disabled || lockedHero || !!view.paused}
              onClick={() => send({ type: 'inspiration', id: current.id, active: !current.inspiration,
                revision: current.inspirationRevision ?? 0 })}>
              <Star fill={current.inspiration ? 'currentColor' : 'none'} />
              {current.inspiration ? ru.revokeInspiration : ru.grantInspiration}
            </button>}
            <button className={'defeat-button' + (current.health?.current === 0 ? ' at-zero' : '')}
              data-testid="defeat" disabled={disabled || lockedHero} aria-pressed={!!current.defeated}
              title={lockedHero ? ru.party : current.defeated ? msg('Вернуть участника в очередь') : msg('Отметить поверженным и пропускать ход')}
              onClick={() => send({ type: 'defeat', id: current.id, defeated: !current.defeated })}>
              {current.defeated ? <RotateCcw /> : <CircleSlash2 />}{current.defeated ? msg('Вернуть в бой') : msg('Повержен')}
            </button>
          </div>
          {current.defeated ? <p className="defeated-note">{msg('Ход пропускается. Миниатюра остаётся на карте.')}</p>
            : plan && <TurnControls key={view.locationId + ':' + current.id} actor={current} view={view} plan={plan}
              send={send} disabled={disabled || lockedHero} error={error} gm />}
          <SpeedControls openRef={speedButton} key={'speed-' + view.locationId + ':' + current.id} actor={current} view={view} send={send}
            disabled={disabled || lockedHero || !!view.paused || !!pending} error={error} />
          <FigureControls openRef={figureButton} key={view.locationId} token={current} send={send} disabled={disabled || !!view.paused || !!pending} />
          {current.kind === 'mob' && <RevealControls key={'reveal-' + current.id} token={current} send={send} disabled={disabled || !!view.paused} />}
          {current.kind === 'mob' && <CreatureCard key={current.id} token={current} view={view} send={send} disabled={disabled} />}
          {current.stats?.note && <p>{current.stats.note}</p>}
          <div className="actions">
            {current.hidden ? <button onClick={() => toggle(current)}><Eye />{ru.show}</button>
              : !current.defeated && !view.initiativeCall && <button onClick={() => passTurn(current)}
                title={active === current ? msg('Обновить движение и действия текущей фигуры. Очередь не сдвинется.')
                  : active ? msg('Сразу передать ход этой фигуре, пропустив остальных.') : msg('Начать бой с этой фигуры.')}>
                <Swords />{active === current ? ru.restart : ru.turn}</button>}
            <button disabled={lockedHero} onClick={() => setModal('edit')} title={lockedHero ? ru.party : ru.edit}><Pencil />{ru.edit}</button>
            <button disabled={lockedHero} className="icon danger" title={lockedHero ? ru.party : ru.remove} onClick={() => setModal('remove')}><Trash2 /></button>
          </div>
        </section>}
        {!view.curtain && view.invite && <button className="wide plain" onClick={() => send({ type: 'invite', open: false })}>{ru.hideQR}</button>}
      </>}
      </div>
    </aside>}
    {hp.dialog}
    {menu && current?.id === menu.id && interactive && <TokenMenu token={current} view={view} x={menu.x} y={menu.y}
      disabled={disabled} close={() => setMenu(undefined)} onAction={menuAction} />}
    {modal === 'invite' && <Modal title={ru.players} close={close}>
      <InviteAddress {...{ view, send, disabled }} />
      <Lobby view={view} send={send} images={images} disabled={disabled} />
      {alert}
      {!view.curtain && !view.paused && <>
        {view.invite && <Invite key={view.invite} url={view.invite} />}
        <button className="primary wide" disabled={disabled} onClick={() => send({ type: 'invite', open: !view.invite })}>
          {view.invite ? ru.stop : ru.start}</button>
      </>}
      <button className="plain wide" data-testid="readiness-open" onClick={() => setModal('check')}>{msg('Проверить связь и файлы')}</button>
      <small className="session-stop-note">{msg('Конец боя оставляет стол открытым. Чтобы закрыть приложение после встречи, нажмите Ctrl+C в окне сервера.')}</small>
      <About />
    </Modal>}
    {modal === 'check' && <Modal title={msg("Проверка перед игрой")} close={close}>
      <InviteAddress {...{ view, send, disabled }} />
      <Readiness playUrl={view.playUrl} />
      <button className="plain wide" onClick={() => setModal('invite')}>{msg('К приглашению')}</button>
    </Modal>}
    {modal === 'hero' && at && <Modal title={ru.createHero} close={close}>
      <p>{ru.heroHint}</p>
      <Editor heroAt={at} disabled={disabled} send={send} done={newId => { choose(newId); close(); }} />
      {alert}
    </Modal>}
    {(modal === 'add' || modal === 'edit') && <Modal title={modal === 'add' ? msg('Новое существо') : ru.edit} close={close}>
      <Editor inCombat={!!active || !!view.initiativeCall} token={copy ?? current} template={template} dropped={dropped} at={modal === 'add' ? at : undefined} disabled={disabled}
        src={images.get((copy ?? current)?.portrait ?? '')} send={send} done={newId => { choose(newId ?? id); close(); }} />
      {alert}
    </Modal>}
    {modal === 'remove' && current && <Modal title={ru.confirm} close={close}>
      <p>{current.name} · {coord(current)} {current.kind === 'hero' && ru.kick}</p>
      <button className="wide danger" onClick={() => send({ type: 'remove', id: current.id }, () => { choose(); close(); })}>{ru.remove}</button>
    </Modal>}
  </main>;
}

function Phone({ view, images, send, disabled, error }: TableProps) {
  const me = view.tokens.find(t => t.id === view.self)!;
  const active = view.tokens.find(t => t.id === view.turn);
  const [editing, edit] = useState(false);
  const [zoom, setZoom] = useState(true);
  const [at, place] = useState<Cell>();
  const hp = useHealthPanel(view, false, send, disabled, error);
  const [waypoints, setWaypoints] = useState<Cell[]>([]);
  function cancelPlan() { place(undefined); setWaypoints([]); }
  const signals = useSignals(view, send, disabled);
  const pending = view.pendingMove;
  const allowed = !me.defeated && (!view.initiative || active === me);
  useEffect(cancelPlan, [me.x, me.y, view.turn, me.defeated, pending?.request, view.art?.id, view.locationId]);
  const destination = pending?.at ?? at;
  const plan = planMove(view.tokens, me, view.turn, destination, false, view.grid, view.fog,
    { ground: view.ground, strictness: view.strictness, alternating: view.alternating, waypoints: pending ? pending.waypoints : waypoints });
  return <main className="phone">
    <header><button className="portraitButton" title={ru.look} onClick={() => edit(true)}>
      <Avatar token={me} images={images} view={view} /><h2>{me.name}</h2><Pencil />
    </button>
      <Dice {...{ view, send, disabled, error }} />
      <Slots token={me} {...{ send, disabled, error }} />
      <HealthButton token={me} disabled={disabled} open={() => hp.open(me)} />
    </header>
    {me.inspiration && <button className="inspiration" data-testid="spend-inspiration" title={ru.inspirationHint}
      disabled={disabled} onClick={() => send({ type: 'inspiration', id: me.id, active: false,
        revision: me.inspirationRevision ?? 0 })}><Star fill="currentColor" />{ru.spendInspiration}</button>}
    {view.initiativeCall && !me.defeated ? <PlayerScore view={view} send={send} disabled={disabled} />
      : active && view.initiative ? <PhoneInitiative view={view} send={send} images={images} disabled={disabled || !!pending} />
      : <div className="turn"><Swords />{view.initiative ? msg('Ход мастера') : ru.free}</div>}
    <div className="scroller"><Board view={view} images={images} selected={me.id} at={signals.active ? undefined : destination}
      signals={signals.board} zoom={zoom} plan={allowed && !signals.active ? plan : undefined}
      target={allowed && !pending && !signals.active ? p => place(sameCell(p, me) && !waypoints.length ? undefined : p) : undefined} /></div>
    <footer><span><span className="phone-location">{title(view)}</span> · {coord(me)}</span>
      {signals.controls}
      <EnemyList key={view.locationId} view={view} images={images} />
      <button className="plain" onClick={() => setZoom(!zoom)}>{zoom ? <Minimize /> : <Maximize />}{zoom ? ru.overview : ru.closer}</button>
    </footer>
    {!me.defeated && !signals.active && <TurnControls actor={me} view={view} plan={plan} send={send} disabled={disabled || !!pending} />}
    {signals.active ? signals.panel : pending ? <PendingMove actor={me} pending={pending} send={send} disabled={disabled} />
      : me.defeated ? <p className="defeated-note">{msg('Вы повержены. Мастер может вернуть вас в бой.')}</p>
      : allowed ? at && (!sameCell(at, me) || waypoints.length > 0) ? <MovePreview actor={me} view={view} plan={plan} at={at} send={send} disabled={disabled}
      setWaypoints={setWaypoints} cancel={cancelPlan} /> : <p>{ru.phoneHint} {active ? ru.reach : ru.freeHint}</p>
      : <p>{ru.waiting}</p>}
    {hp.undoButton}
    <FigureLegend view={view} />
    <SignalSettings />
    {hp.dialog}
    {editing && <Modal title={ru.look} close={() => edit(false)}>
      <Editor lockSpeed={!!view.initiative} token={me} src={images.get(me.portrait ?? '')} send={send} disabled={disabled} done={() => edit(false)} />
      {error && <small role="alert">{error}</small>}
    </Modal>}
  </main>;
}

export function App() {
  const { view, send, status, busy, images, error, setError, pin, waiting } = useTable();
  const offline = status === 'offline' || status === 'connecting';
  const message = offline ? ru[status] : error;
  const props = { images, send, disabled: busy || offline, error: message };
  useEffect(() => { document.title = ru[mode] + ' · ' + ru.title; }, []);
  return <PlayerSignals view={mode === 'play' ? view : undefined} status={status}>
    {view ? <div inert={offline}>
      {mode === 'gm' ? <Master key={view.campaign?.id} view={view} {...props} />
        : view.fogged ? <main className="entry"><h2>{msg('Миниатюра в тумане')}</h2><p>{msg('Мастер откроет вашу позицию на карте. Подключение сохранено.')}</p></main>
        : view.paused ? <Intermission phone={mode === 'play'} handout={!view.curtain} /> : mode === 'display'
        ? <Display key={view.locationId} view={view} offline={offline} {...props} /> : <Phone key={view.locationId} view={view} {...props} />}
    </div> : <main className="entry">
      <div className="brand"><Dices /><h1>{ru.title}</h1></div>
      {waiting ? <WaitingForGM waiting={waiting} send={send} disabled={props.disabled} /> : mode === 'play' ? <>
        <SheetLink />
        <RecoverPhone send={send} disabled={props.disabled} pin={pin} error={error} />
        <h2>{ru.look}</h2>{!room && <p>{ru.joinHint}</p>}
        <Editor code={room} {...props} done={() => {}} />
      </> : !offline && <p>{mode === 'gm' ? ru.openGM : ru.openTV}</p>}
    </main>}
    {message && <div className="toast" role="alert">{message}{!offline && <button className="icon" onClick={() => setError('')}><X /></button>}</div>}
  </PlayerSignals>;
}
