import { Button } from '@garizs/dnd-ui/Button';
import { CellMarks } from '@garizs/dnd-ui/Field';
import { FigureBar, WaveTabs } from '@garizs/dnd-ui/table/MobPalette';
import { EditorBar } from '@garizs/dnd-ui/table/Scenes';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { Token as Figure } from '@garizs/dnd-ui/Token';
import { useEffect, useMemo, useRef, useState, type DragEvent as DropEvent, type PointerEvent as Press } from 'react';
import { flushSync } from 'react-dom';
import { span } from '@vtt/shared/table/footprint.ts';
import { colors, defaultGrid, defaultReach, exampleSpeed, maxSceneName, sameCell, type Cell, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { maxWaves } from '@vtt/shared/table/scenes.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { Beside } from '../gm/Beside.tsx';
import { GmCard } from '../gm/GmCard.tsx';
import { SaveMark } from '../gm/SaveMark.tsx';
import { TvFrame } from '../gm/GmTv.tsx';
import { anchorAt, draggedTo } from '../gm/plan.ts';
import { faceOf, onField, spot, tokenView, type Pictures } from '../table/battle-model.ts';
import { BattleStage, type StageHandle, type StagePoint } from '../table/BattleField.tsx';
import { PreviewFrame } from '../table/PreviewFrame.tsx';
import type { Send } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';
import { ReliefInk } from '../table/ReliefInk.tsx';
import { preloadScene } from '../table/scene-preload.ts';
import { reworded } from '../table/view-seat.ts';
import { closePrep, openPrep, openPrepAfter } from './address.ts';
import { typing } from './keys.ts';
import { point as pointAt } from './MobsPage.tsx';
import { eyeSteps } from './figure-edits.ts';
import { FigureMenu } from './FigureMenu.tsx';
import { FigurePanel } from './FigurePanel.tsx';
import { Palette, type Manner } from './Palette.tsx';
import { pictureOf } from './portrait.ts';
import { leave, open, type PrepQueue } from './queue.ts';
import { asks, lead, LeadWindow, type Asked } from './ShowScene.tsx';
import { partsOf } from './difficulty.ts';
import { SceneDifficulty } from './SceneDifficulty.tsx';
import { addStep, addWaveStep, assignStep, brushToken, cloneStep, coveredBy, hideStep, isBorn, minorStep, moveStep, namesOf, placedOf, redoStep, removeStep, removeWaveStep, renamed, renameStep, roundStep, standWhy, undoStep, type Brush } from './scene-edits.ts';
import { covered, sceneOf, startWhy } from './scene-list.ts';
import { Zones } from './tools/brushes.tsx';
import { Lamps } from './tools/light.tsx';
import { useTools } from './tools/useTools.tsx';

const arrows: Readonly<Record<string, Cell>> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
const walks = '[role="toolbar"], [role="tablist"], .tb-side, .tb-popover';
const twice = 400, wide = 900;
/** On a lower screen the tools stand in two columns. */
const tall = 880;
/** The bar over a figure keeps clear of the edges, of the tools and of the list. */
const barSide = 215, barTop = 58;
const picturesOf = (token: Token): Partial<{ image: string }> => token.portrait?.startsWith('data:') ? { image: token.portrait } : {};

/** One scene: its map and who stands where. The players see nothing of it, unless it is the very scene on their screens. */
export function SceneEditor({ id, from, figure: wanted, view: table, disabled, images, queue }: { id: string; /** The mob whose list of scenes has led here. */ from?: string; /** Whose panel has been asked for at the table. */ figure?: string; view: View; disabled: boolean; images: Pictures; queue: PrepQueue }) {
  // The map shows every edit at once. Its pieces are asked for by the view the table has sent, see reworded.
  const drawn = table.locationId === id ? queue.drawn(table, id) : table, view = useMemo(() => drawn === table ? table : reworded(table, { ...drawn }), [table, drawn]);
  const scene = sceneOf(view, id), there = view.locationId === id, known = !!scene;
  const stage = useRef<StageHandle>(null), field = useRef<HTMLDivElement>(null);
  const [picked, pick] = useState<string>(), [card, showCard] = useState<string>(), [eyes, setEyes] = useState(false), [asked, ask] = useState<Asked>();
  const [hand, setHand] = useState<{ id: string; brush?: Brush }>(), [manner, setManner] = useState<Manner>({ hidden: false, count: 1, unknown: false }), [pulled, pull] = useState<Brush>();
  const [hover, setHover] = useState<Cell>(), [just, setJust] = useState<Cell>(), [drag, setDrag] = useState<{ id: string; at: Cell }>(), [name, setName] = useState<{ was: string; now: string }>();
  /** The panel of the chosen figure instead of the list, and the menu of the right button. */
  const [tuning, tune] = useState(false), [menu, openMenu] = useState<{ id: string; x: number; y: number }>();
  /** The wave that is being arranged. Nobody of it is on the map yet. */
  const [tab, setTab] = useState<string | null>(null);
  /** Where the focus was when the arrows took the creature in the hand over the map. */
  const steered = useRef<Element>(null);
  const last = useRef<{ id: string; at: number }>(undefined), [narrow, setNarrow] = useState(() => globalThis.innerWidth <= wide), [low, setLow] = useState(() => globalThis.innerHeight < tall);
  useEffect(() => {
    if (!known) return;
    queue.push(open(id));
    return () => queue.push(leave(id));
  }, [id, known]);
  useEffect(() => {
    const resized = () => { setNarrow(innerWidth <= wide); setLow(innerHeight < tall); };
    addEventListener('resize', resized);
    return () => removeEventListener('resize', resized);
  }, []);

  // What this window has of the map by then is shown at once, when the scene goes to the players.
  const plan = there && view.activeId !== id ? scene?.preload : undefined, game = view.campaign?.id;
  useEffect(() => { if (plan && game) void preloadScene(game, plan, () => {}); }, [plan?.id, game]);

  // Until it has been open here once, nobody has switched it away.
  const been = useRef(false), opening = !there && (!been.current || queue.waits('open')), closed = there && view.activeId === id ? covered(view) : undefined, busy = !there || !!closed;
  const plain = there ? queue.shown(table, id) : [], standing = plain.filter(t => t.kind === 'mob' && !t.away), waves = there ? (view.waves ?? []).map(one => ({ ...one, tokens: [...queue.shown(table, id, one.id)] })) : [], wave = waves.find(one => one.id === tab);
  const names = namesOf({ ...view, waves }, plain), tokens = renamed(plain, names), coming = wave ? renamed(wave.tokens, names) : [], shown: View = { ...view, tokens: [...tokens, ...coming] };
  // Everybody drawn: a wave over the map as it will be. Its mobs stand among the mobs of the map, the heroes will have moved by then.
  const drawnAll = onField(shown), mapOnly = drawnAll.filter(t => !coming.includes(t)), beside = wave ? drawnAll.filter(t => t.kind === 'mob') : drawnAll;
  const mobs = drawnAll.filter(t => t.kind === 'mob'), here = wave ? [...coming] : mobs, chosen = mobs.find(t => t.id === picked), waveOf = (token: Token) => waves.find(one => one.tokens.some(t => t.id === token.id));
  /** Whom this figure must not stand on. */
  const among = (token: Token) => waveOf(token) ? beside : mapOnly;
  const brush = pulled ?? hand?.brush, figure = useMemo(() => brush && brushToken({ ...brush, ...manner }), [brush, manner]);
  const landing = (p: { x: number; y: number }, piece: Token) => anchorAt(view, piece, p, at => !standWhy(view, beside, piece, at));
  const carried = drag && mobs.find(t => t.id === drag.id);
  const ghost = carried ? { figure: carried, at: drag!.at } : figure && hover && !(just && sameCell(just, hover)) ? { figure, at: hover } : undefined;
  const wrong = ghost && standWhy(view, carried ? among(carried) : beside, ghost.figure, ghost.at);
  const figures = useMemo(() => drawnAll.map(t => tokenView(shown, drag?.id === t.id ? { ...t, ...drag.at } : t, images, { ...picturesOf(t), ...(t.id === picked && { selected: true }), ...(wave && !coming.includes(t) && { dim: true }) })),
    [view, queue.size, queue.shown(table, id), queue.shown(table, id, tab), tab, picked, drag, images]);
  const inset = narrow ? undefined : { top: 14, right: 330, bottom: 14, left: low ? 124 : 74 };

  // ── Edits ──
  const refuse = (text: string) => queue.say(text);
  const tools = useTools({ scene: id, view, queue, shown: view.activeId === id, closed, say: refuse }, { stage, take() { drop(); pick(undefined); } });
  function put(p: { x: number; y: number }, taken: Brush, done?: (id?: string) => void) {
    const ready = { ...taken, ...manner, ...(done && { count: 1 }) }, piece = brushToken(ready), at = landing(p, piece), reason = queue.waits('wave:new') ? msg('Заводим волну. Поставьте ещё раз.') : standWhy(view, beside, piece, at);
    if (closed || reason) return refuse(closed ?? reason!);
    // The cell under the mouse is taken by the very creature that has just been put there.
    setJust(at);
    queue.push(addStep(id, ready, at, wave?.id ?? null, done));
  }
  /** A picture let go over the map is a mob of its own: the name of the file, no numbers yet. The panel for them opens at once. */
  async function dropped(event: DropEvent) {
    const file = event.dataTransfer.files[0], over = document.elementFromPoint(event.clientX, event.clientY)?.closest('.bf-stage') ? stage.current?.at(event.clientX, event.clientY) : undefined;
    event.preventDefault();
    if (!file || !over || busy || eyes) return closed ? refuse(closed) : undefined;
    let image: string;
    try { image = await pictureOf(file); } catch { return refuse(msg('Не удалось открыть рисунок. Подойдёт PNG, JPEG или WebP до 20 МБ.')); }
    const name = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 32) || msg('Моб');
    tools.away();
    drop();
    latest.current.put(over, { mob: { kind: 'mob', name, image, color: colors[4], speed: exampleSpeed, reach: defaultReach, ac: null, hp: null, note: '' }, hidden: manner.hidden, count: 1 }, made => {
      if (!made) return;
      pick(made);
      tune(true);
    });
  }
  function move(token: Token, at: Cell) {
    if (sameCell(token, at)) return;
    const reason = closed ?? standWhy(view, among(token), token, at);
    if (reason) refuse(reason);
    else queue.push(moveStep(id, token.id, at));
  }
  const guarded = (step: () => void) => closed ? refuse(closed) : step();
  const hide = (token: Token) => guarded(() => queue.push(hideStep(id, token.id, !token.hidden)));
  const remove = (token: Token) => guarded(() => { queue.push(removeStep(id, token.id)); pick(undefined); });
  const copy = (token: Token) => guarded(() => queue.push(cloneStep(id, token.id, made => { if (made) pick(made); })));
  const waveName = (one?: { number: number }) => one ? msg`Волна ${one.number}` : msg('Сразу');
  /** From the map into the first wave, further along them and back to the map. The tab goes along. */
  const later = (token: Token) => guarded(() => {
    const from = waveOf(token), next = waves[from ? waves.indexOf(from) + 1 : 0], own = [...plain, ...from?.tokens ?? []].find(t => t.id === token.id)!;
    const reason = next ? undefined : standWhy(view, mapOnly, token, token);
    if (reason) return refuse(msg`Сразу на карту не встаёт. ${reason}`);
    queue.push(assignStep(id, own, next?.id ?? null));
    setTab(next?.id ?? null);
  });
  const openTab = (to: string | null) => { setTab(to); pick(undefined); setHover(undefined); };
  const undo = () => { if (there) queue.push(undoStep(id)); }, redo = () => { if (there) queue.push(redoStep(id)); };
  function drop() {
    steered.current = null;
    setHand(undefined);
    setHover(undefined);
  }
  const go = (next: Asked) => asks(view, next) ? ask(next) : lead(queue, next);

  /** The menu stands at the figure, wherever the hand is: a key has no place of its own. */
  function hold(held: string) {
    const token = mobs.find(t => t.id === held), box = field.current?.querySelector(`[data-token="${CSS.escape(held)}"]`)?.getBoundingClientRect();
    if (!token || isBorn(held)) return;
    pick(held);
    openMenu({ id: held, x: box?.right ?? innerWidth / 2, y: box?.top ?? innerHeight / 2 });
  }

  // ── The map ──
  /** Enter ends what is drawn on the map. A button pressed before that would take it for itself. */
  const onMap = () => { if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur(); };
  function point(p: StagePoint) {
    if (tools.busy) return onMap(), tools.point(p);
    if (hand) return hand.brush && put(p, hand.brush);
    const token = mobs.find(t => t.id === p.token && !isBorn(t.id)), now = performance.now();
    if (!token) return pick(undefined);
    if (last.current?.id === token.id && now - last.current.at < twice) {
      last.current = undefined;
      return showCard(token.id);
    }
    last.current = { id: token.id, at: now };
    pick(token.id);
  }
  function dragged(from: StagePoint, to: StagePoint, end: boolean) {
    if (tools.drag(from, to, end)) return onMap();
    const token = hand ? undefined : mobs.find(t => t.id === from.token && !isBorn(t.id)), given = to !== from && !to.outside;
    if (hand) {
      // A hand that has trembled over the cell still puts the creature there.
      if (end && given) point(to);
      else over(end ? null : to);
      return;
    }
    if (!token) return;
    const at = given ? draggedTo(view, token, from, to) : { x: token.x, y: token.y };
    if (!end) return setDrag(now => now?.id === token.id && sameCell(now.at, at) ? now : { id: token.id, at });
    setDrag(undefined);
    pick(token.id);
    move(token, at);
  }
  function over(p: { x: number; y: number } | null) {
    const at = p && figure ? landing(p, figure) : undefined;
    if (at && just && !sameCell(at, just)) setJust(undefined);
    setHover(now => now?.x === at?.x && now?.y === at?.y ? now : at);
  }
  /** A creature pulled out of the list by the mouse or a finger. It is put where it is let go. */
  function grab(coming: Promise<Brush | undefined>, event: Press) {
    const stop = new AbortController(), { signal } = stop, { pointerId } = event;
    let taken: Brush | undefined, end: { x: number; y: number } | undefined;
    tools.away();
    drop();
    pick(undefined);
    /** The list lies over the map and is not a place on it. */
    const place = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('.bf-stage') ? stage.current?.at(x, y) : undefined;
    const finish = () => { stop.abort(); pull(undefined); setHover(undefined); };
    window.addEventListener('pointermove', move => {
      if (move.pointerId !== pointerId || !taken) return;
      const p = place(move.clientX, move.clientY), piece = brushToken(taken);
      setHover(p && latest.current.landing(p, piece));
    }, { signal });
    window.addEventListener('pointerup', up => {
      if (up.pointerId !== pointerId) return;
      end = place(up.clientX, up.clientY);
      if (taken && end) latest.current.put(end, taken);
      // Let go before the creature has come from the library: it is put as soon as it comes.
      if (taken || !end) finish(); else stop.abort();
    }, { signal });
    window.addEventListener('pointercancel', finish, { signal });
    void coming.then(brush => {
      if (!brush || signal.aborted && !end) return finish();
      taken = brush;
      if (end) { latest.current.put(end, brush); finish(); } else pull(brush);
    });
  }
  function find(kind: string) {
    const first = placedOf(here).find(one => one.kind === kind)?.first;
    if (!first) return;
    drop();
    if (!isBorn(first.id)) pick(first.id);
    stage.current?.show(spot(first));
  }

  function leaveTo() {
    if (wanted) return closePrep();
    if (from) pointAt(from);
    openPrep({ page: from ? 'mobs' : 'scenes' });
  }

  // ── Keys ──
  function key(event: KeyboardEvent) {
    const target = event.target instanceof Element ? event.target : undefined;
    // A window or a panel over the editor and a field keep their keys.
    if (event.isComposing || event.altKey || document.querySelectorAll('dialog[open]').length > 1 || document.querySelector('dialog.prep .tb-popover')) return;
    if (typing(target)) {
      // The first Escape leaves the field. Without this it would close the whole preparation.
      if (event.key !== 'Escape' || target!.closest('[data-esc]')) return;
      event.preventDefault();
      return (target as HTMLElement).blur();
    }
    const { code } = event, step = arrows[event.key], plainKey = !event.ctrlKey && !event.metaKey && !event.shiftKey;
    const take = () => event.preventDefault();
    if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) {
      const held = target?.closest<HTMLElement>('[data-token]')?.dataset.token ?? chosen?.id;
      if (!held || eyes || tools.busy) return;
      take();
      event.stopPropagation();
      return hold(held);
    }
    if (hand?.brush && plainKey && !eyes && !closed) {
      // Without the mouse: the arrows carry the creature over the cells, Enter puts it down. Enter before the first arrow belongs to the list.
      if (step && !target?.closest('[role="toolbar"], [role="tablist"], .tb-popover')) {
        take();
        const { cols, rows } = view.grid ?? defaultGrid, broad = figure ? span(figure) : 1, from = hover ?? { x: Math.floor(cols / 2), y: Math.floor(rows / 2) };
        const within = (n: number, size: number) => Math.max(0, Math.min(size - broad, n));
        steered.current = document.activeElement;
        setJust(undefined);
        return setHover({ x: within(from.x + step.x, cols), y: within(from.y + step.y, rows) });
      }
      if (event.key === 'Enter' && hover && figure && steered.current && steered.current === document.activeElement) {
        take();
        event.stopPropagation();
        return put({ x: hover.x + span(figure) / 2, y: hover.y + span(figure) / 2 }, hand.brush);
      }
    }
    if (step) {
      if (!plainKey || !chosen || isBorn(chosen.id) || eyes || target?.closest(walks)) return;
      take();
      return move(chosen, { x: chosen.x + step.x, y: chosen.y + step.y });
    }
    if (event.repeat) return;
    if (event.ctrlKey || event.metaKey) {
      if (code !== 'KeyZ' && code !== 'KeyY') return;
      take();
      // While a line is being drawn, its last corner goes first.
      if (code === 'KeyZ' && !event.shiftKey && tools.back()) return;
      return code === 'KeyY' || event.shiftKey ? redo() : undo();
    }
    if (event.shiftKey) return;
    if (event.key === 'Escape') {
      if (target?.closest('[data-esc]')) return;
      // The highest closes first: the look of the players, the creature in the hand, the chosen figure, the editor.
      take();
      if (eyes) setEyes(false);
      else if (tools.stop()) return;
      else if (hand) drop();
      else if (tuning && chosen) tune(false);
      else if (picked) pick(undefined);
      else leaveTo();
    } else if (code === 'KeyG') { take(); tools.away(); setEyes(!eyes); }
    else if (eyes) return;
    else if (code === 'KeyB') { take(); if (hand) drop(); else { flushSync(tools.away); field.current?.querySelector<HTMLInputElement>('.prep-side input[type="search"]')?.focus(); } }
    else if (code === 'KeyH' && chosen && !isBorn(chosen.id)) { take(); hide(chosen); }
    else if ((event.key === 'Delete' || event.key === 'Enter' && !target?.closest('button, [type="file"]')) && tools.press(event.key)) take();
    else if (tools.letter(code)) take();
    else if (event.key === 'Delete' && chosen && !isBorn(chosen.id)) { take(); remove(chosen); }
  }
  useEffect(() => { if (there) been.current = true; }, [there]);
  useEffect(() => {
    // Come from the list of a mob: here it is.
    const same = (t: Token) => t.kind === 'mob' && t.origin?.id === from, first = there && from ? view.tokens.find(same) ?? view.waves?.flatMap(({ tokens }) => tokens).find(same) : undefined;
    if (!first) return;
    setTab(view.waves?.find(({ tokens }) => tokens.includes(first))?.id ?? null);
    pick(first.id);
  }, [there]);
  useEffect(() => {
    if (!there || !wanted || !view.tokens.some(t => t.id === wanted && t.kind === 'mob' && !t.away)) return;
    pick(wanted);
    tune(true);
  }, [there, wanted]);
  const latest = useRef({ key, put, landing });
  latest.current = { key, put, landing };
  useEffect(() => {
    // The preparation stops the keys on their way to the table under it, so the editor listens before that.
    const listen = (event: KeyboardEvent) => latest.current.key(event);
    document.addEventListener('keydown', listen, true);
    return () => document.removeEventListener('keydown', listen, true);
  }, []);

  const preview = there ? view.uncovered ?? view.preview : undefined, given = new Map(namesOf(view, view.tokens));
  // Who is «???» to the players stays so in their picture.
  for (const { id, reveal } of view.tokens) if (reveal?.name === false) given.delete(id);
  // A copy with the numbers of the fight. The pieces of the map are asked for by the frame itself.
  const frame = useMemo(() => preview && reworded(preview, { ...preview, tokens: renamed(preview.tokens, given) }), [preview]);
  if (!scene) return <main className="prep-none" data-testid={testId('prep-editor')}><p>{msg('Такой сцены больше нет.')}</p><Button variant="primary" onClick={() => openPrep({ page: 'scenes' }, true)}>{msg('К списку сцен')}</Button></main>;
  const own = mobs.find(t => t.id === card)?.origin?.id, held = menu && mobs.find(t => t.id === menu.id);
  const tuned = tuning && chosen && !isBorn(chosen.id) ? [...plain, ...waves.flatMap(({ tokens }) => tokens)].find(t => t.id === chosen.id) : undefined;
  const toMob = (mob: string) => { openPrepAfter({ page: 'mobs', mob, scene: id }); showCard(undefined); };
  const via: Send = (cmd, done) => queue.push({ scene: id, ask: () => cmd, done: made => done?.(made) });
  const undoable = there && (queue.size > 0 || !!view.sceneUndo), count = there ? waves.reduce((n, { tokens }) => n + tokens.length, standing.length) : undefined;
  const parts = partsOf(standing, waves, view.dangers);
  const called = name && name.was === scene.name && queue.waits('name:' + id) ? name.now : scene.name;
  return <div className="prep-editor" data-testid={testId('prep-editor')} data-eyes={eyes || undefined}>
    <EditorBar name={called} nameMax={maxSceneName} status={scene.run ? 'live' : 'draft'} onName={now => { setName({ was: scene.name, now }); queue.push(renameStep(id, now)); }}
      onBack={leaveTo} backName={wanted ? msg('К столу') : from && msg('Мои мобы')} onUndo={undoable ? undo : undefined} undoName={queue.size ? undefined : view.sceneUndo?.label} onRedo={there && view.sceneRedo ? redo : undefined}
      eyes={eyes} onEyes={on => { setEyes(on); drop(); tools.away(); }} onShow={view.activeId === id ? undefined : () => go({ way: 'show', scene })} showBlocked={covered(view)}
      onStart={() => go({ way: 'start', scene })} blocked={startWhy(view, scene, count)}>
      {(queue.stuck || queue.size > 0) && <span className="prep-saved" role="status" data-part="saved" data-state={queue.stuck ? 'bad' : 'busy'}>
        <Sign id={queue.stuck ? 'alert' : 'clock'} size={16} />{queue.stuck ? msg('Не сохранилось') : msg('Сохраняем…')}</span>}
      {there && <SceneDifficulty view={view} parts={parts} wave={wave?.id ?? null} blocked={closed} onMinor={(ids, on) => guarded(() => queue.push(minorStep(id, ids, on)))} />}
      <SaveMark over view={view} disabled={disabled} />
    </EditorBar>
    <div className="prep-bands">
      {!there && !opening && <p className="prep-band" role="alert" data-part="moved"><span>{msg('В другом окне открыли другую сцену. Править можно только открытую.')}</span>
        <Button variant="secondary" onClick={() => queue.push(open(id))}>{msg('Открыть эту')}</Button></p>}
      {there && view.activeId === id && <p className="prep-band" role="status" data-part="shown"><Sign id="tv" size={18} /><span>{closed ? msg('Эта сцена на экранах, но сейчас там картинка. Править её можно, когда вернёте карту.') : msg('Эту карту сейчас видят игроки. Правки появятся у них сразу.')}</span></p>}
      {scene.run && scene.run !== id && <p className="prep-band" role="status" data-part="run"><Sign id="swords" size={18} /><span>{msg('По этой сцене идёт бой. Он не изменится: правки пойдут в следующий запуск.')}</span></p>}
      {view.awaitingLocation && <p className="prep-band" role="status" data-part="waits"><Sign id="hourglass" size={18} /><span>{msg('Стол ждёт вашего решения.')}</span><Button variant="secondary" onClick={closePrep}>{msg('К столу')}</Button></p>}
    </div>
    <div className="prep-field" ref={field} onDragOver={event => { if (event.dataTransfer.types.includes('Files') && !(event.target as Element).closest?.('[type="file"]')) event.preventDefault(); }} onDrop={event => { if (!(event.target as Element).closest?.('[type="file"]')) void dropped(event); }}>
      {!there ? <p className="prep-wait prep-opening" role="status">{opening ? msg('Открываем сцену…') : ''}</p>
        : eyes ? <div className="prep-eyes" data-testid={testId('prep-eyes')}>{frame ? <PreviewFrame><TvFrame frame={frame} images={images} /></PreviewFrame>
          : <p className="prep-wait" role="status">{msg('Готовим кадр…')}</p>}</div>
        : <>
          <BattleStage view={view} images={images} tokens={figures} standing={drawnAll} gestures="mouse" fit="contain" inset={inset} handle={stage} className={hand || pulled || tools.busy ? 'prep-placing' : undefined}
            onPoint={point} onHover={p => tools.busy ? tools.hover(p) : over(p)} onDrag={dragged} onBack={() => { if (tools.stop()) return; if (hand) drop(); else pick(undefined); }} onHold={held => { if (tools.busy) return; if (hand) drop(); else hold(held); }}
            {...(tools.place && { pickedPlace: tools.place })} under={<>
              {tools.relief ?? (view.terrain?.relief && <ReliefInk value={view.terrain.relief} grid={view.grid ?? defaultGrid} />)}
              <Zones view={view} />
              {!tools.lit && <Lamps view={view} />}
            </>}
            over={ghost && <>
              <CellMarks cells={coveredBy(ghost.figure, ghost.at)} look={wrong ? 'hazard' : 'move'} />
              {!carried && <div className="prep-ghost"><Figure token={tokenView(shown, { ...ghost.figure, ...ghost.at }, images, { ...picturesOf(ghost.figure), health: undefined })} /></div>}
            </> || tools.over} />
          {chosen && !drag && !hand && !pulled && !isBorn(chosen.id) && <Beside stage={stage} at={{ x: chosen.x + span(chosen) / 2, y: chosen.y }}>
            {({ x, y }) => {
              const width = field.current?.clientWidth ?? innerWidth, side = Math.min(barSide, width / 2), right = width - (narrow ? 0 : 330) - side;
              return <FigureBar className="prep-bar" style={{ left: Math.max(side + (inset?.left ?? 0), Math.min(right, x)), top: Math.max(8, y - barTop) }} name={chosen.name} hidden={!!chosen.hidden}
                onHidden={() => hide(chosen)} wave={waves.length ? { name: waveName(waveOf(chosen)), onNext: () => later(chosen) } : undefined} onCopy={() => copy(chosen)} tuning={tuning} onTune={() => { if (!tuning) tools.away(); tune(!tuning); }} onInfo={() => showCard(chosen.id)} onRemove={() => remove(chosen)} />;
            }}
          </Beside>}
          {hand && <p className="prep-hint" role="status">{hand.brush ? msg`${hand.brush.mob.name}: нажимайте клетки или стрелки и Enter, Esc — хватит` : msg('Загружаем моба…')}</p>}
          {tools.rail}
          {tools.front}
          {tools.panel ?? (tuned && !hand && !pulled ? <FigurePanel key={tuned.id} scene={id} view={view} tokens={plain} token={tuned} face={{ ...faceOf(chosen!, images), ...picturesOf(chosen!), id: tuned.id }} later={wave && waveOf(tuned) ? waveName(waveOf(tuned)) : undefined}
            closed={closed} queue={queue} onClose={() => tune(false)} onLook={() => showCard(tuned.id)} /> : <Palette view={view} images={images} picked={hand?.id} manner={manner} onManner={setManner} onPlaced={find} onGrab={grab}
            placed={placedOf(here).map(({ kind, first, count }) => ({ ...faceOf(first, images), ...picturesOf(first), id: kind, tag: undefined, count }))}
            onPick={(picked, brush) => { steered.current = null; pick(undefined); setHover(undefined); setHand(picked ? { id: picked, brush } : undefined); }}>
            <WaveTabs data-testid={testId('prep-waves')} now={standing.length} waves={waves.map(({ id, number, round, tokens }) => ({ id, number, round, count: tokens.length }))} value={wave?.id ?? null} onChange={openTab}
              onAdd={() => guarded(() => waves.length < maxWaves ? queue.push(addWaveStep(id, made => { if (made) openTab(made); })) : refuse(msg`Волн не больше ${maxWaves}`))}
              onRound={(wave, round) => guarded(() => queue.push(roundStep(id, wave, round)))} onRemove={wave => guarded(() => { queue.push(removeWaveStep(id, wave)); openTab(null); })} />
          </Palette>)}
        </>}
    </div>
    {card && there && <GmCard view={shown} images={images} send={via} disabled={busy} id={card} onClose={() => showCard(undefined)}
      onEdit={own ? () => toMob(own) : undefined} change={make => guarded(() => queue.push(...eyeSteps(id, { ...view, tokens: [...plain], waves }, card, make)))} />}
    {held && <FigureMenu token={held} x={menu!.x} y={menu!.y} own={!!held.origin} wave={waves.length ? waveName(waveOf(held)) : undefined} onClose={() => openMenu(undefined)}
      onLook={() => showCard(held.id)} onTune={() => { tools.away(); tune(true); }} onHide={() => hide(held)} onCopy={() => copy(held)} onLater={() => later(held)} onMob={() => openPrep({ page: 'mobs', mob: held.origin!.id, scene: id })} onRemove={() => remove(held)} />}
    {asked && <LeadWindow view={view} asked={asked} queue={queue} onClose={() => ask(undefined)} />}
  </div>;
}
