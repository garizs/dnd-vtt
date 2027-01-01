import { no } from '@garizs/dnd-core/refusals';
import { msg } from './i18n.ts';
import { modeFromPath, stand, trial } from '../mode.ts';
import { createCombatFeeds } from './DisplayFeed.ts';
import { useEffect, useRef, useState } from 'react';
import type { Bad } from '../../../shared/src/table/field.ts';
import type { Admission, Command, HeroChoice, Response, View } from '../../../shared/src/table/protocol.ts';
import { operationId } from '../../sheet/operation.ts';
import { saveAdmission } from './saved-seats.ts';
import type { CalibrationSource } from './find-grid.ts';
import { checkRepair } from './repair-watch.ts';
import { forgetKey, type HeroSeat } from './hero-seats.ts';
import { loadPlayerSeat, newSeatKey, playerSeatKey, savePlayerSeat, seatKeys, withKey, withoutKey } from './player-seat.ts';
import { askedOf } from './prompt-words.ts';
import { commandRefusals, ru } from './ru.ts';
import { firstTry, inOrder, nextTry, type Next, type Tries } from './seat-tries.ts';
import type { LogEntry } from '../../../shared/src/table/game-log.ts';
import { replyMessage } from '../../../shared/src/table/reply-message.ts';
import { replyLimit } from './reply-limit.ts';
import { remoteTiles, tileSession, tileSessions } from './view-seat.ts';
export { tileSession };

export const installedSheet = import.meta.env.VITE_STANDALONE_SHEET === 'true';
const launch = installedSheet ? undefined : /^\/gm\/open\/([a-f0-9]{48})$/.exec(location.pathname)?.[1];
const pathMode = modeFromPath(location.pathname);
export const mode = installedSheet || pathMode === 'home' ? 'play' : pathMode;
export const room = /^\/j\/(\d{4})/.exec(location.pathname)?.[1] ?? '';
const sheet = installedSheet || location.pathname.startsWith('/sheet/');
// The windows of one tab share the storage, and the key of the trial is another one.
const storageKey = 'rehearsal.' + (trial ? 'trial' : mode);
let key = mode === 'play' ? '' : launch ?? location.hash.slice(1);
if (launch || (mode !== 'play' && location.hash)) history.replaceState(null, '', launch ? '/gm' : location.pathname);
// A link with a key put into the address line of the same window changes only the part after #, and the page is not loaded anew by itself.
if (mode !== 'play' && typeof addEventListener === 'function') addEventListener('hashchange', () => { if (location.hash.length > 1) location.reload(); });
// The GM has one key, and it never outlives the tab. The TV also opens from a bookmark, without a key, and
// keeps those of all the campaigns it has shown, see player-seat.ts.
function rememberWindow(value: string) {
  key = value;
  try { (mode === 'display' ? localStorage : sessionStorage).setItem(storageKey, key); }
  catch { /* The current tab still works without persistent storage. */ }
}
if (mode !== 'play') {
  try {
    if (mode === 'display') {
      const saved = localStorage.getItem(storageKey) ?? '';
      rememberWindow(key ? withKey(saved, key) : saved);
    } else if (!key) key = sessionStorage.getItem(storageKey) ?? '';
    else if (!launch) rememberWindow(key);
  } catch { /* Storage disabled. */ }
}

// A mounted Master means the server accepted the ticket and delivered its
// private view. Never report a successful launch for the generic /gm shell.
let reported = false;
export function confirmDesktop() {
  if (!launch || reported || !key || key === launch) return;
  reported = true;
  void fetch('/api/table/desktop-ready', {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'X-Table-Launch': launch },
    credentials: 'omit', cache: 'no-store', redirect: 'error',
  }).catch(() => { /* A missing receipt must not close a working table. */ });
}

/** onFail is called once, with the reason of the refusal, with 'busy' when the command has not been sent (the table is
 * busy or out of reach), or with 'lost' when it has been sent and no answer will come.
 * With onFail an ordinary refusal writes no error: the sender says its own words, the ones given or none. */
export type Send = (cmd: Command, onSuccess?: (id?: string, reply?: Extract<Response, { type: 'ack' }>) => void,
  onFail?: (reason: string, words?: string) => void) => void;

/** The one command waiting for its answer. The server commits requestId with
 * the change, so the same frame can go out again after a lost connection: it
 * either runs for the first time or returns the answer of the first attempt.
 * Revisions inside the command reject it if the table has moved on meanwhile.
 * entry: the key of the place this entry asks for. The server knows a repeated entry by it. dice: it names the player's own dice.
 * No socket: the entry waits for a connection and has not been sent yet. */
type Flight = { socket?: WebSocket; frame: string; type: Command['type']; repeat: boolean; entry?: string; dice: boolean;
  done?: Parameters<Send>[1]; fail?: Parameters<Send>[2] };
/** Takes the unanswered command off the line without its answer. Cleared first, so it is told only once. */
function giveUp(flight: { current: Flight | undefined }, reason: string) {
  const fail = flight.current?.fail;
  flight.current = undefined;
  fail?.(reason);
}
/** What a button asks of the connection itself. */
type Line = { /** A key is waiting for its answer, the socket is not free. */ trying: () => boolean; hold: (key: string) => void; take: () => void;
  /** An entry from the screen of another phone after its connection is lost. It does not come back there by itself. */
  enter: (command: Flight) => void };
/** Own dice are named in a window, and it stays open with the bounds when they are refused. */
const namesDice = (cmd: Command): boolean => cmd.type === 'answerPrompt' ? !!cmd.roll : cmd.type === 'initiativeRoll' ? cmd.roll.kind === 'hand'
  : cmd.type === 'health' && cmd.change.kind === 'deathSave' && !!cmd.change.roll;
// These change nothing on the server. A late ping or route check is only noise.
const momentary = new Set<Command['type']>(['signal', 'checkRoute']);

export async function readiness(id?: string, action?: 'cancel') {
  const cancel = !!id && action === 'cancel';
  const response = await fetch(stand + '/api/table/readiness' + (id ? '/' + id : ''), {
    method: cancel ? 'DELETE' : id ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + key },
    cache: 'no-store', redirect: 'error', keepalive: cancel, signal: AbortSignal.timeout(6000),
  });
  if (cancel) return;
  if (!response.ok) throw Error(response.status === 404 ? msg('Срок проверки истёк.') : msg('Проверка недоступна.'));
  return response.json();
}

export async function libraryFetch(path: string, init: RequestInit = {}) {
  if (mode !== 'gm' || !/^\/api\/table\/library(?:[/?]|$)/.test(path)) throw Error(msg('Откройте окно мастера.'));
  const headers = new Headers(init.headers);
  headers.set('Authorization', 'Bearer ' + key);
  return fetch(stand + path, { ...init, headers, cache: 'no-store', redirect: 'error' });
}

/** The saves of the campaign, its scenes and the hero in a file. Only the window of the GM knows the key, and it stays here. */
export async function masterFetch(path: string, init: RequestInit = {}): Promise<globalThis.Response> {
  if (mode !== 'gm' || !key || !/^\/api\/table\/(?:saves|scenes|trial|campaigns\/backups|hero\/file)(?:[/?]|$)/.test(path)) {
    throw Error(msg('Откройте окно мастера на компьютере со столом.'));
  }
  const headers = new Headers(init.headers);
  headers.set('Authorization', 'Bearer ' + key);
  return fetch(stand + path, { ...init, headers, cache: 'no-store', redirect: 'error' });
}

/** A page of the GM's journal before this entry, oldest first. Empty when there is nothing older. */
export const logPage = async (before?: number): Promise<LogEntry[]> => {
  if (mode !== 'gm') throw Error(msg('Откройте окно мастера.'));
  const response = await fetch(stand + '/api/table/log' + (before === undefined ? '' : '?before=' + before), {
    headers: { Authorization: 'Bearer ' + key }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw Error(msg('Не удалось загрузить журнал.'));
  return response.json();
};

type CampaignAction = { kind: 'create' | 'edit'; name: string; rules: string } | { kind: 'select'; id: string }
  | { kind: 'import'; file: File } | { kind: 'export' };

/** The file of a campaign of the list is broken, and there is a copy to go on from. of: the campaign, id: the copy.
 * maybeWhole: only the disk has refused, and another try comes first. */
export type Repair = { of: string; name: string; id: string; at: number; maybeWhole?: true };
export class RepairError extends Error {
  readonly repair: Repair;
  constructor(message: string, repair: Repair) {
    super(message);
    this.repair = repair;
  }
}

export async function campaignAction(view: View, action: CampaignAction): Promise<void> {
  if (!view.campaign || mode !== 'gm') throw Error(msg('Откройте окно мастера.'));
  const headers = new Headers({ Authorization: 'Bearer ' + key, 'If-Match': String(view.campaign.version) });
  const binary = action.kind === 'import';
  headers.set('Content-Type', binary ? 'application/zip' : 'application/json');
  const suffix = binary ? '/import' : action.kind === 'export' ? '/export' : '';
  const response = await fetch(stand + '/api/table/campaigns' + suffix, {
    method: 'POST', headers, cache: 'no-store', body: binary ? action.file : JSON.stringify(action),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const message = response.status === 413 ? msg('Архив больше 256 МиБ.') : replyMessage(data) ?? msg('Не удалось изменить кампанию.');
    throw data?.repair ? new RepairError(message, data.repair as Repair) : Error(message);
  }
  if (action.kind === 'export') {
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.download = view.campaign.name.replace(/[\\/:*?"<>|]/g, '-') + '.zip';
    link.href = url;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

type Source = CalibrationSource & { id: string; picture?: string };
export class MapReadError extends Error {}

/** fetch says nothing about how much of a file has gone. progress: from 0 to 1. */
function posted(url: string, file: File, headers: Headers, progress: (share: number) => void, signal?: AbortSignal): Promise<globalThis.Response> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest(), fail = () => reject(Error(msg('Нет связи со столом.')));
    request.open('POST', url);
    headers.forEach((value, name) => request.setRequestHeader(name, value));
    request.upload.onprogress = ({ loaded, total }) => { if (total) progress(loaded / total); };
    request.upload.onload = () => progress(1);
    request.onload = () => resolve(new globalThis.Response(request.responseText, { status: request.status }));
    request.onerror = request.onabort = fail;
    signal?.addEventListener('abort', () => request.abort(), { once: true });
    if (signal?.aborted) fail();
    else request.send(file);
  });
}
async function readMap(url: string, file?: File, signal?: AbortSignal, progress?: (share: number) => void): Promise<Source> {
  const headers = new Headers({ Authorization: 'Bearer ' + key });
  if (file) headers.set('Content-Type', 'application/octet-stream');
  const result = file && progress ? await posted(url, file, headers, progress, signal)
    : await fetch(url, { method: file ? 'POST' : 'GET', body: file, headers, cache: 'no-store', signal });
  if (!result.ok) {
    const message = result.status === 400 ? replyMessage(await result.json().catch(() => null)) : undefined;
    throw new MapReadError(message ?? (result.status === 413 ? msg('Размер файла превышает 160 МиБ.') : msg('Не удалось загрузить карту.')));
  }
  const source = await result.json().catch(() => { throw new MapReadError(msg('Не удалось прочитать данные карты. Откройте её заново.')); });
  return { ...source, name: file?.name ?? msg('Карта локации'), uvtt: !!source.uvtt };
}
export const uploadMap = (file: File, signal?: AbortSignal, progress?: (share: number) => void) =>
  readMap(stand + '/api/table/maps' + (/\.(dd2vtt|df2vtt|uvtt)$/i.test(file.name) ? '/uvtt' : ''), file, signal, progress);
export const currentMap = (signal?: AbortSignal) => readMap(stand + '/api/table/maps/current', undefined, signal);

/** The installed sheet stands on a public address, and the table is in the network of the house. */
function nearby(origin: string, init: RequestInit): RequestInit & { targetAddressSpace?: 'local' | 'loopback' } {
  if (!installedSheet || !origin.startsWith('http:')) return init;
  return { ...init, targetAddressSpace: ['127.0.0.1', 'localhost'].includes(new URL(origin).hostname) ? 'loopback' : 'local' };
}
/** The texts, books and files of the own hero, at the table that has sent this view and with the key of its socket.
 * path: what follows /api/table/hero. view: the very object that has come, or see reworded. */
export async function heroFetch(view: View, path = '', init: RequestInit = {}): Promise<globalThis.Response> {
  const seat = remoteTiles.get(view);
  if (!seat?.key) throw Error(no.wait);
  const headers = new Headers(init.headers);
  headers.set('Authorization', 'Bearer ' + seat.key);
  if (init.body) headers.set('Content-Type', 'application/json');
  // By this the table will not put the diary of one campaign into another.
  if (view.sheet?.root) headers.set('x-hero-root', view.sheet.root + ' ' + view.sheet.epoch);
  return fetch(seat.origin + '/api/table/hero' + path, nearby(seat.origin, {
    ...init, headers, signal: init.signal ?? AbortSignal.timeout(20_000), cache: 'no-store', redirect: 'error', credentials: 'omit',
  }));
}
export async function getTile(view: View, level: number, col: number, row: number, signal: AbortSignal) {
  if (!view.art) return;
  const seat = remoteTiles.get(view);
  if (installedSheet && !seat) return;
  const url = (seat?.origin ?? stand) + ['/api/table/tiles', view.art.id, level, col, row].join('/');
  const response = await fetch(url, nearby(seat?.origin ?? '', {
    headers: { Authorization: 'Bearer ' + (seat?.key ?? key) },
    cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal,
  }));
  if (response.ok) return response.blob();
  if (response.status >= 500) throw Error(msg('Не удалось загрузить фрагмент карты.'));
}

/** entering: the player comes in with a file, see silent. It only matters when the line opens: once the hero is here,
 * the same line goes on without it.
 * heroes: where the heroes of this phone sit, for the hour when the one it shows has to wait for his campaign.
 * moved: the campaign has just been changed under this line. Asked before every round of the keys. */
export function useTable(enabled = true, character = '', endpoint = '', attempt = 0, entering = false,
  heroes?: { readonly current: (moved: boolean) => HeroSeat[] }) {
  const [view, setView] = useState<View>();
  const [admission, setAdmission] = useState<Admission>();
  const [choices, setChoices] = useState<HeroChoice[]>();
  // elsewhere: the GM has opened another campaign. taken: the hero is played on another phone.
  const [status, setStatus] = useState<'connecting' | 'offline' | 'ready' | 'guest' | 'elsewhere' | 'taken'>('connecting');
  // The open campaign is that of another hero of this phone. This line ends here, he needs one of his own.
  const [found, setFound] = useState<HeroSeat>();
  const [error, setError] = useState('');
  // Why the table has not taken the player's own dice. The window of the dice names the bounds itself.
  const [bad, setBad] = useState<Bad>();
  // It belongs to the question it was said about. The GM may have answered that one for the player.
  const question = askedOf(view?.prompts)?.id;
  useEffect(() => setBad(undefined), [question]);
  const [busy, setBusy] = useState(false);
  // The connection is down with a command still unanswered.
  const [resending, setResending] = useState(false);
  // A drag warning only applies to the position where the player attempted
  // the move. Discard it after the GM drops the token or the lease expires.
  const hero = view?.self ? view.tokens.find(t => t.id === view.self) : undefined;
  useEffect(() => {
    setError(message => message === ru.dragging ? '' : message);
  }, [hero?.id, hero?.x, hero?.y, view?.locationId]);
  useEffect(() => {
    if (error !== ru.dragging) return;
    const timer = window.setTimeout(() => setError(message => message === ru.dragging ? '' : message), 5000);
    return () => window.clearTimeout(timer);
  }, [error]);
  // A refusal is about the map the player was looking at. Once it is closed, the screen says why it is closed.
  const shut = mode !== 'gm' && !!view?.paused;
  useEffect(() => { if (shut) setError(''); }, [shut]);
  const images = useRef(new Map<string, string>());
  const socket = useRef<WebSocket | null>(null);
  const expectReply = useRef<((size: number) => void) | undefined>(undefined);
  // React may batch two clicks before "busy" has rendered. Reserve the socket synchronously.
  const flight = useRef<Flight | undefined>(undefined);
  const forecasts = useRef(new Map<string, Parameters<Send>[1]>());
  const line = useRef<Line | undefined>(undefined);
  useEffect(() => {
    setAdmission(undefined);
    setFound(undefined);
    // A command of the previous seat must never be repeated from this one.
    giveUp(flight, 'lost');
    setResending(false);
    if (!enabled || (installedSheet && !endpoint)) {
      setView(undefined);
      setChoices(undefined);
      // Idle is not a failed attempt. The first click must retain its pending
      // join while the socket effect is starting.
      setStatus('connecting');
      setBusy(false);
      setError('');
      images.current.clear();
      return;
    }
    const origin = installedSheet ? endpoint : location.origin + stand;
    // The address and hero belong to this effect. A late IndexedDB read from
    // another visit cannot change the credential sent through this socket.
    const seat = mode === 'play' ? playerSeatKey(sheet ? character : undefined, installedSheet ? origin : undefined) : undefined;
    // Every key this device has here, the newest first, and the one it sits with or tries now.
    let saved = seat ? '' : key;
    let credential = seatKeys(saved)[0] ?? '';
    // A return by nickname starts without a selected local sheet. Never
    // silently log in to the last seat instead of submitting that request.
    const returning = sheet && !installedSheet && !character;
    // A key left by an earlier attempt with this file would open the place, but only the answer to an entry says
    // how the table knows the hero. Until it is here, the kept keys are not shown.
    const silent = () => entering && !credential;
    const restored = seat && !returning ? loadPlayerSeat(seat).then(found => {
      saved = found;
      if (!entering) credential = seatKeys(found)[0] ?? '';
    }) : undefined;
    function store(keys: string) {
      if (keys === saved) return;
      saved = keys;
      if (returning) return;
      if (seat) void savePlayerSeat(seat, keys);
      else rememberWindow(keys);
    }
    /** This key opens the campaign that is on now, so it goes first the next time as well. */
    function remember(value: string) {
      credential = value;
      store(mode === 'gm' ? value : withKey(saved, value));
    }
    if (sheet) {
      setView(undefined);
      setStatus('connecting');
      setError('');
      images.current.clear();
    }
    let stopped = false;
    let attempts = 0;
    /** Connections in a row that have not opened. */
    let unopened = 0;
    let timer: number;
    let timeout: number;
    let connected = false;
    let generation = 0;
    let tries: Tries = { keys: [] };
    let awaitingView = false;
    // The places of the other heroes in the last round.
    let others: HeroSeat[] = [];
    // The GM has closed the place of this hero, and the campaign is still the same: nobody comes instead of him.
    let closed = false;
    // The hero is played on another phone. This one keeps its key and waits for the button or for the page to be
    // shown again: if both kept coming back by themselves, they would throw each other out for ever.
    let taken = false;
    let taking = false;
    let login: (value: string, take?: true) => void;
    function interrupt() {
      if (!flight.current?.repeat) giveUp(flight, 'lost');
      setResending(!!flight.current?.socket);
      setBusy(false);
      expectReply.current = undefined;
    }
    /** Without waiting for the close handshake: nothing that this socket still says matters any more. */
    function drop() {
      const ws = socket.current;
      socket.current = null;
      ws?.close();
    }
    async function failure() {
      const failed = generation;
      // The table may be down because its file is damaged: then its address answers with a page of its own.
      if (!installedSheet) checkRepair();
      clearTimeout(timer);
      // The table has not heard of this entry. The player still has the form and presses the button again.
      const unsent = !!flight.current && !flight.current.socket;
      if (unsent) giveUp(flight, 'busy');
      interrupt();
      clearTimeout(timeout);
      setChoices(undefined);
      awaitingView = false;
      const waits = taken && !flight.current;
      setStatus(waits ? 'taken' : 'offline');
      if (waits) {
        if (taking || unsent) setError(msg('Нет связи со столом. Проверьте Wi-Fi и нажмите ещё раз.'));
        taking = false;
        return;
      }
      // A refused socket on cold start can close before IndexedDB has opened.
      // Decide whether to retry only once we know this phone has a seat.
      if (restored) await restored;
      if (stopped || generation !== failed) return;
      // Do not repeatedly prompt for LAN permission on a failed first join.
      // An accepted seat can reconnect after a transient loss of Wi-Fi.
      // An entry without an answer has been on its way, so the permission is there.
      if (!installedSheet || connected || credential || flight.current) timer = window.setTimeout(connect, Math.min(300 * 2 ** attempts++, 2500));
    }
    function connect() {
      generation++;
      clearTimeout(timer);
      clearTimeout(timeout);
      interrupt();
      awaitingView = false;
      setChoices(undefined);
      let ws: WebSocket;
      try {
        ws = new WebSocket(origin.replace(/^http/, 'ws') + '/api/table');
      } catch {
        setError(msg('Браузер заблокировал подключение. Проверьте доступ к локальной сети или используйте защищённый адрес стола.'));
        failure();
        return;
      }
      socket.current = ws;
      forecasts.current.clear();
      const tileId = {};
      const receiveCombat = createCombatFeeds(mode);
      const player = mode === 'play';
      // A silent network can leave either the handshake or an OPEN socket
      // hanging. Retire it immediately, without waiting for the close handshake.
      function limit(ms: number) {
        clearTimeout(timeout);
        timeout = window.setTimeout(() => {
          if (stopped || socket.current !== ws) return;
          drop();
          void failure();
        }, ms);
      }
      if (player) {
        // Keep the longer permission window on the first interactive join.
        // A known seat gets a fresh retry inside the 3 s resumption budget. After a long loss of Wi-Fi the browser itself
        // holds every new connection back for up to 5 s: whoever gives up earlier never gets through.
        const patience = Math.min(1250 * 2 ** unopened++, 6000);
        limit(connected || credential || flight.current ? patience : 12_000);
        if (restored && !credential && !connected) void restored.then(() => {
          if (socket.current === ws && credential && ws.readyState === WebSocket.CONNECTING) limit(patience);
        });
        // A new join may include a portrait and a full profile. During
        // play keep room for a second connection within the 3 s budget.
        expectReply.current = size => limit(replyLimit(connected && !flight.current?.entry, size));
      }
      // Nothing has been asked with a key through this socket yet.
      let fresh = true;
      let refusal = '';
      login = (value, take) => {
        fresh = false;
        credential = value;
        awaitingView = true;
        if (player) limit(1500);
        ws.send(JSON.stringify({ type: 'login', key: value, take }));
      };
      /** Between the rounds the last key shown may be of another hero: the table can answer to it by itself.
       * true: it is him the table has a place for now. */
      function turned() {
        const seated = others.find(({ key }) => key === credential);
        if (!seated) return false;
        clearTimeout(timeout);
        awaitingView = false;
        tries = { keys: tries.keys };
        setFound(seated);
        return true;
      }
      /** The keys of a new round. */
      function round(moved: boolean): Tries {
        const own = seatKeys(saved);
        setFound(undefined);
        // The own keys are those of the seat itself. A line opened under another name of this hero, see held in
        // Session.tsx, knows only the last of them: there the rest of his campaigns come as those of another hero.
        const seats = closed ? [] : (heroes?.current(moved) ?? []).filter(row => own.includes(row.key) || row.seat !== seat);
        others = seats.filter(({ key }) => !own.includes(key));
        return { keys: inOrder(own, seats.map(({ key }) => key)), others: others.map(({ key }) => key) };
      }
      /** One step of the round: the next key, or what to show when none of them fits. */
      function step(next: Next) {
        tries = next.tries;
        if (next.send) return login(next.send);
        fresh = false;
        attempts = 0;
        setBusy(false);
        if (next.rest === 'elsewhere') return setStatus('elsewhere');
        connected = false;
        credential = '';
        setAdmission(undefined);
        setStatus('guest');
      }
      function begin() {
        if (taking) return login(credential, true);
        if (silent()) return step(firstTry([]));
        const first = round(false);
        step(firstTry(first.keys, first.others));
      }
      /** The unanswered command goes out again, or an entry that has waited for the connection for the first time. */
      function repeat(waiting: Flight) {
        if (!waiting.socket) {
          // Refused, it leaves the player where he was: there is no earlier attempt to ask the keys about.
          fresh = false;
          if (waiting.entry) store(withKey(saved, waiting.entry));
          setStatus('taken');
        }
        waiting.socket = ws;
        setResending(false);
        setBusy(true);
        expectReply.current?.(waiting.frame.length);
        ws.send(waiting.frame);
      }
      function clear() {
        setView(undefined);
        images.current.clear();
        // Between two campaigns, for as long as the keys are being tried.
        setStatus(now => now === 'ready' ? 'connecting' : now);
      }
      ws.onopen = async () => {
        if (restored) await restored;
        if (stopped || socket.current !== ws || ws.readyState !== WebSocket.OPEN) return;
        clearTimeout(timeout);
        unopened = 0;
        setError('');
        setChoices(undefined);
        // An entry goes before any key. Its first attempt may have been accepted: then the server knows the key
        // it carries and answers as to somebody who has come back.
        if (flight.current?.entry) repeat(flight.current);
        else begin();
      };
      ws.onmessage = event => {
        if (socket.current !== ws || ws.readyState !== WebSocket.OPEN) return;
        const message: Response = JSON.parse(event.data);
        switch (message.type) {
          case 'image':
            if (awaitingView && player) limit(1500);
            images.current.set(message.hash, message.data);
            break;
          case 'view':
            if (awaitingView) clearTimeout(timeout);
            awaitingView = false;
            attempts = 0;
            if (turned()) break;
            connected = true;
            taken = taking = closed = false;
            // The key that has opened the table ends the round.
            if (credential) remember(credential);
            tries = { keys: seatKeys(saved) };
            tileSessions.set(message.view, tileId);
            if (message.view.live) tileSessions.set(message.view.live, tileId);
            if (mode !== 'gm') remoteTiles.set(message.view, { origin, key: credential });
            // When the GM edits another location, load the live TV frame
            // with the display credential. Never extend the GM tile grant
            // across scenes or expose the credential in the projected data.
            if (mode === 'gm' && message.view.live && message.view.displayKey) {
              remoteTiles.set(message.view.live, { origin: '', key: message.view.displayKey });
            }
            receiveCombat(message.view);
            setView(message.view);
            setChoices(undefined);
            setStatus('ready');
            // Only after the private view: the seat is confirmed and current.
            if (flight.current && flight.current.socket !== ws) repeat(flight.current);
            break;
          case 'reject': {
            clearTimeout(timeout);
            awaitingView = false;
            const sent = flight.current?.socket === ws ? flight.current : undefined, { reason } = message;
            // An undo that has returned nothing names what has to go back first.
            const words = message.kept?.length ? msg`Отменить нельзя. ${message.kept.join('. ')}`
              : message.who?.length ? msg`На новом поле не хватает места: ${message.who.join(', ')}. Уберите кого-нибудь или возьмите поле побольше.`
              : reason === 'code' ? ru.wrongCode : reason === 'save' ? ru.saveError
              : (sent && commandRefusals[sent.type]?.[reason]) || ru[reason];
            if (sent?.entry && fresh) {
              // A repeated entry. The first attempt may have been accepted all the same: since then the hero has been
              // opened on another phone or the GM has changed the campaign. Its key knows, and it is the first one.
              // With a file the player presses the button again.
              giveUp(flight, 'lost');
              setResending(false);
              refusal = words;
              setError(words);
              begin();
              break;
            }
            // About the place and not about the command. To an entry 'campaign' is an answer: the code is of another one.
            if (reason === 'taken' || reason === 'login' || (reason === 'campaign' && credential && !sent?.entry)) {
              // What was meant for the former table is not repeated, through whichever socket it went, and must not
              // hold back the forms of the entry. An entry without an answer still goes out again.
              if (!flight.current?.entry) {
                giveUp(flight, 'lost');
                setResending(false);
              }
              // The answer to that command is still on its way and would be taken for an answer to a key.
              // Ask everything through a new socket.
              if (sent) return restart();
              // The server has said it itself, the list on the screen was of the former campaign.
              const pushed = !tries.left;
              if (pushed) setChoices(undefined);
              clear();
              if (reason === 'taken') {
                if (turned()) break;
                taken = true;
                taking = false;
                attempts = 0;
                remember(credential);
                tries = { keys: seatKeys(saved) };
                setStatus('taken');
                setBusy(false);
                break;
              }
              taken = taking = false;
              if (pushed) {
                closed = reason === 'login';
                tries = round(reason === 'campaign');
              }
              const next = nextTry(tries, credential, reason);
              if (reason === 'login') {
                store(withoutKey(saved, credential));
                forgetKey(credential);
              }
              // The server keeps a socket for the campaign of the last key. A dead one has no campaign.
              if (next.rest === 'elsewhere' && reason === 'login') return restart();
              step(next);
              if (next.rest === 'guest') setError(refusal || ru.login);
              break;
            }
            if (sent) {
              flight.current = undefined;
              setResending(false);
            }
            if (sent?.entry) store(withoutKey(saved, sent.entry));
            // Whatever has kept the hero from coming back here, the button may be pressed again.
            taking = false;
            if (taken) setStatus('taken');
            setChoices(undefined);
            setBad(message.bad);
            // With onFail the words are said by whoever has sent the command. The GM's line of the restart names what
            // is skipped, see SaveMark.tsx.
            if (!sent?.fail && (!message.bad || !sent?.dice) && !(mode === 'gm' && reason === 'skipped')) setError(words);
            setBusy(false);
            // Last, so that what it says and shows is not written over.
            sent?.fail?.(reason, words);
            break;
          }
          case 'ack': {
            if (message.drag) break;
            // Neither the command in flight nor the busy screen has anything to do with this answer.
            if (message.forecast) {
              const { query } = message.forecast;
              const show = forecasts.current.get(query);
              forecasts.current.delete(query);
              show?.(undefined, message);
              break;
            }
            if (message.key || awaitingView) taken = taking = false;
            if (player && (message.key || awaitingView)) {
              awaitingView = true;
              limit(1500);
            } else clearTimeout(timeout);
            setChoices(message.choices);
            if (message.key) remember(message.key);
            if (message.admission && message.key && message.id && sheet && !installedSheet) {
              saveAdmission(message.id, message.key, message.admission);
              if (returning) setAdmission(message.admission);
            }
            // The answer to a login leaves the unanswered command waiting.
            const answered = flight.current?.socket === ws ? flight.current : undefined;
            if (answered) flight.current = undefined;
            setBusy(false);
            setError('');
            setBad(undefined);
            if (answered?.entry && message.choices) {
              // Only names to choose from, there is no place yet. A repeated entry has gone before the former
              // places, now it is their turn.
              store(withoutKey(saved, answered.entry));
              if (fresh) begin();
            }
            answered?.done?.(message.id, message);
          }
        }
      };
      ws.onclose = () => {
        if (stopped || socket.current !== ws) return;
        failure();
      };
    }
    function restart() {
      attempts = 0;
      drop();
      connect();
    }
    function resume() {
      if (document.hidden) return;
      // Reopen stale mobile sockets even if the OS has not reported a disconnect.
      if (socket.current?.readyState !== WebSocket.OPEN || (mode === 'play' && credential)) {
        setStatus('connecting');
        restart();
      }
    }
    // The Wi-Fi may come back to both phones of one hero at once. The one that plays has to be the first.
    function online() {
      if (!taken) resume();
    }
    function restorePage(event: PageTransitionEvent) {
      if (event.persisted) resume();
    }
    function disconnect() {
      if (taken) {
        // The network coming back changes nothing on this screen, and the socket may have closed before this event.
        // Settle everything now.
        drop();
        void failure();
        return;
      }
      // A browser may keep the old WebSocket open after losing its network.
      // Close it now. The unanswered command goes out again with the next one.
      setStatus('offline');
      setChoices(undefined);
      socket.current?.close();
      if (mode === 'play') {
        clearTimeout(timeout);
        interrupt();
      }
    }
    line.current = {
      trying: () => awaitingView,
      hold: value => store(withKey(saved, value)),
      take() {
        if (!taken || taking) return;
        taking = true;
        setError('');
        if (socket.current?.readyState === WebSocket.OPEN) login(credential, true);
        else connect();
        // Without a permission for the network the attempt is over already.
        if (taking) setBusy(true);
      },
      enter(command) {
        if (!taken) {
          command.fail?.('busy');
          return setBusy(false);
        }
        flight.current = command;
        connect();
        if (flight.current) setBusy(true);
      },
    };
    connect();
    window.addEventListener('offline', disconnect);
    window.addEventListener('online', online);
    window.addEventListener('pageshow', restorePage);
    document.addEventListener('visibilitychange', resume);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(timeout);
      window.removeEventListener('offline', disconnect);
      window.removeEventListener('online', online);
      window.removeEventListener('pageshow', restorePage);
      expectReply.current = undefined;
      giveUp(flight, 'lost');
      line.current = undefined;
      document.removeEventListener('visibilitychange', resume);
      socket.current?.close();
      socket.current = null;
    };
  }, [enabled, character, endpoint, attempt]);
  const send: Send = (cmd, onSuccess, onFail) => {
    // A fast drag can start, drop and release before any acknowledgement.
    // Never let these two control frames consume the pending move callback.
    // A question about chances does not wait for a strike either, and must not hold one back.
    if (cmd.type === 'battlePreview' || cmd.type === 'answerPreview') {
      if (status === 'ready' && socket.current?.readyState === WebSocket.OPEN) {
        // Соседний ответ не может разблокировать ход или заменить прогноз для другой клетки.
        forecasts.current.clear();
        forecasts.current.set(cmd.query, onSuccess);
        socket.current.send(JSON.stringify({ ...cmd, context: view?.locationId }));
      }
      return;
    }
    if (cmd.type === 'drag') {
      if (mode === 'gm' && status === 'ready' && socket.current?.readyState === WebSocket.OPEN) {
        socket.current.send(JSON.stringify({ ...cmd, context: view?.locationId }));
      }
      return;
    }
    const entry = cmd.type === 'join' || cmd.type === 'returnHero' ? newSeatKey() : undefined;
    const ws = socket.current?.readyState === WebSocket.OPEN ? socket.current : undefined;
    if (busy || flight.current || status === 'connecting' || status === 'offline' || (!ws && !(entry && status === 'taken'))) return onFail?.('busy');
    // Without a table here only a way in has any sense, and only between the keys.
    if (line.current?.trying() || (!entry && (status === 'elsewhere' || status === 'taken'))) return onFail?.('busy');
    setError('');
    setBad(undefined);
    setBusy(true);
    // A click on the former board may arrive just after the party changes location.
    // A guest has no seat to keep the answer for: an entry is known by the key it carries.
    const requestId = status !== 'ready' ? undefined : operationId();
    const frame = JSON.stringify({ ...cmd, ...(entry && { key: entry }), context: view?.locationId, requestId });
    const command: Flight = { socket: ws, frame, type: cmd.type, repeat: !!entry || (!!requestId && !momentary.has(cmd.type)), entry, dice: namesDice(cmd), done: onSuccess, fail: onFail };
    if (!ws) return line.current?.enter(command);
    // Written down before it is sent. The page may be closed before the answer, and the place is there already.
    if (entry) line.current?.hold(entry);
    flight.current = command;
    expectReply.current?.(frame.length);
    ws.send(frame);
  };
  /** Play the hero here again, whatever other phone holds it. */
  const take = () => line.current?.take();
  // The key this view has come with.
  const credential = view && remoteTiles.get(view)?.key;
  return { view, credential, status, found, send, busy, resending, error, bad, setError, images: images.current, admission, choices, take };
}
