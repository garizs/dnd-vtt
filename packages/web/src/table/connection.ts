import { msg } from './i18n.ts';
import { modeFromPath } from '../mode.ts';
import { createCombatFeeds } from './DisplayFeed.ts';
import { useEffect, useRef, useState } from 'react';
import type { Admission, Command, Response, View, WaitingRoom } from '../../../shared/src/table/protocol.ts';
import { operationId } from '../../sheet/operation.ts';
import { saveAdmission } from './saved-seats.ts';
import type { CalibrationSource } from './Calibration.tsx';
import { loadPlayerSeat, playerSeatKey, savePlayerSeat } from './player-seat.ts';
import { ru } from './ru.ts';
import { replyMessage } from '../../../shared/src/table/reply-message.ts';

export const installedSheet = import.meta.env.VITE_STANDALONE_SHEET === 'true';
const launch = installedSheet ? undefined : /^\/gm\/open\/([a-f0-9]{48})$/.exec(location.pathname)?.[1];
const pathMode = modeFromPath(location.pathname);
export const mode = installedSheet || pathMode === 'home' ? 'play' : pathMode;
export const room = /^\/j\/(\d{4})/.exec(location.pathname)?.[1] ?? '';
const sheet = installedSheet || location.pathname.startsWith('/sheet/');
const storageKey = 'rehearsal.' + mode;
let key = mode === 'play' ? '' : launch ?? location.hash.slice(1);
if (launch || (mode !== 'play' && location.hash)) history.replaceState(null, '', launch ? '/gm' : location.pathname);
function rememberWindow(value: string) {
  key = value;
  try { sessionStorage.setItem(storageKey, key); }
  catch { /* The current tab still works without persistent storage. */ }
}
if (mode !== 'play') {
  try {
    if (!key) key = sessionStorage.getItem(storageKey) ?? '';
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

export type Send = (cmd: Command, onSuccess?: (id?: string) => void) => void;

export async function readiness(id?: string, action?: 'cancel') {
  const cancel = !!id && action === 'cancel';
  const response = await fetch('/api/table/readiness' + (id ? '/' + id : ''), {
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
  return fetch(path, { ...init, headers, cache: 'no-store', redirect: 'error' });
}

export type BackupAction = { kind: 'copy' } | { kind: 'folder'; path: string } | { kind: 'restore'; id: string };
export type BackupInfo = {
  folder: string; bytes: number; busy: boolean; pending: boolean; warning?: string; restored?: string;
  points: { id: string; version: number; time: string; bytes: number }[];
};

export async function campaignBackups(version: number, action?: BackupAction, signal?: AbortSignal): Promise<BackupInfo> {
  if (mode !== 'gm' || !key) throw Error(msg('Откройте окно мастера на компьютере со столом.'));
  const headers = new Headers({ Authorization: 'Bearer ' + key, 'If-Match': String(version) });
  if (action) headers.set('Content-Type', 'application/json');
  const response = await fetch('/api/table/campaigns/backups', {
    method: action ? 'POST' : 'GET', headers, cache: 'no-store', redirect: 'error',
    body: action && JSON.stringify(action), signal: signal ?? AbortSignal.timeout(90_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(data?.points)) {
    throw Error(replyMessage(data) ?? msg('Не удалось проверить копии. Откройте стол на компьютере мастера.'));
  }
  return data;
}

type CampaignAction = { kind: 'create' | 'edit'; name: string; rules: string } | { kind: 'select'; id: string }
  | { kind: 'import'; file: File } | { kind: 'export' };

export async function campaignAction(view: View, action: CampaignAction): Promise<void> {
  if (!view.campaign || mode !== 'gm') throw Error(msg('Откройте окно мастера.'));
  const headers = new Headers({ Authorization: 'Bearer ' + key, 'If-Match': String(view.campaign.version) });
  const binary = action.kind === 'import';
  headers.set('Content-Type', binary ? 'application/zip' : 'application/json');
  const suffix = binary ? '/import' : action.kind === 'export' ? '/export' : '';
  const response = await fetch('/api/table/campaigns' + suffix, {
    method: 'POST', headers, cache: 'no-store', body: binary ? action.file : JSON.stringify(action),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw Error(response.status === 413 ? msg('Архив больше 256 МиБ.') : replyMessage(data) ?? msg('Не удалось изменить кампанию.'));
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

type Source = CalibrationSource & { id: string };
export class MapReadError extends Error {}

async function readMap(url: string, file?: File, signal?: AbortSignal): Promise<Source> {
  const headers = new Headers({ Authorization: 'Bearer ' + key });
  if (file) headers.set('Content-Type', 'application/octet-stream');
  const result = await fetch(url, { method: file ? 'POST' : 'GET', body: file, headers, cache: 'no-store', signal });
  if (!result.ok) {
    const message = result.status === 400 ? replyMessage(await result.json().catch(() => null)) : undefined;
    throw new MapReadError(message ?? (result.status === 413 ? msg('Размер файла превышает 160 МиБ.') : msg('Не удалось загрузить карту.')));
  }
  const source = await result.json().catch(() => { throw new MapReadError(msg('Не удалось прочитать данные карты. Откройте её заново.')); });
  return { ...source, name: file?.name ?? msg('Карта локации'), uvtt: !!source.uvtt };
}
export const uploadMap = (file: File, signal?: AbortSignal) =>
  readMap('/api/table/maps' + (/\.(dd2vtt|df2vtt|uvtt)$/i.test(file.name) ? '/uvtt' : ''), file, signal);
export const currentMap = (signal?: AbortSignal) => readMap('/api/table/maps/current', undefined, signal);

// Bind each remote view to the socket that delivered it. A late tile request
// from a previous character must never carry the new table's credential.
// An opaque id for pending tile requests. Never expose a socket or credentials.
const tileSessions = new WeakMap<View, object>();
export function tileSession(view: View) { return tileSessions.get(view); }
const remoteTiles = new WeakMap<View, { origin: string; key: string }>();
export async function getTile(view: View, level: number, col: number, row: number, signal: AbortSignal) {
  if (!view.art) return;
  const seat = remoteTiles.get(view);
  if (installedSheet && !seat) return;
  const url = (seat?.origin ?? '') + ['/api/table/tiles', view.art.id, level, col, row].join('/');
  const request: RequestInit & { targetAddressSpace?: 'local' | 'loopback' } = {
    headers: { Authorization: 'Bearer ' + (seat?.key ?? key) },
    cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal,
  };
  if (installedSheet && seat?.origin.startsWith('http:')) {
    request.targetAddressSpace = ['127.0.0.1', 'localhost'].includes(new URL(seat.origin).hostname) ? 'loopback' : 'local';
  }
  const response = await fetch(url, request);
  if (response.ok) return response.blob();
  if (response.status >= 500) throw Error(msg('Не удалось загрузить фрагмент карты.'));
}

export function useTable(enabled = true, character = '', endpoint = '', attempt = 0) {
  const [view, setView] = useState<View>();
  const [admission, setAdmission] = useState<Admission>();
  const [pin, setPin] = useState<string>();
  const [waiting, setWaiting] = useState<WaitingRoom>();
  const [status, setStatus] = useState<'connecting' | 'offline' | 'ready' | 'guest'>('connecting');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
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
  const images = useRef(new Map<string, string>());
  const socket = useRef<WebSocket | null>(null);
  // Replies share the current socket. Never retry a game command: the server
  // may have committed it even when its acknowledgement was lost.
  const expectReply = useRef<(() => void) | undefined>(undefined);
  const after = useRef<Parameters<Send>[1]>(undefined);
  // React may batch two clicks before "busy" has rendered. Reserve the socket synchronously.
  const sending = useRef(false);
  useEffect(() => {
    setAdmission(undefined);
    if (!enabled || (installedSheet && !endpoint)) {
      setView(undefined);
      setPin(undefined);
      setWaiting(undefined);
      // Idle is not a failed attempt. The first click must retain its pending
      // join while the socket effect is starting.
      setStatus('connecting');
      setBusy(false);
      setError('');
      images.current.clear();
      return;
    }
    const origin = installedSheet ? endpoint : location.origin;
    // The address and hero belong to this effect. A late IndexedDB read from
    // another visit cannot change the credential sent through this socket.
    const seat = mode === 'play' ? playerSeatKey(sheet ? character : undefined, installedSheet ? origin : undefined) : undefined;
    let credential = seat ? '' : key;
    // A return by nickname starts without a selected local sheet. Never
    // silently log in to the last seat instead of submitting that request.
    const returning = sheet && !installedSheet && !character;
    const restored = seat && !returning ? loadPlayerSeat(seat).then(saved => { credential = saved; }) : undefined;
    function remember(value: string) {
      credential = value;
      if (returning) return;
      if (seat) void savePlayerSeat(seat, value);
      else rememberWindow(value);
    }
    if (sheet) {
      setView(undefined);
      setStatus('connecting');
      setError('');
      images.current.clear();
    }
    let stopped = false;
    let attempts = 0;
    let timer: number;
    let timeout: number;
    let connected = false;
    let generation = 0;
    async function failure() {
      const failed = generation;
      sending.current = false;
      expectReply.current = undefined;
      clearTimeout(timeout);
      setPin(undefined);
      setWaiting(undefined);
      setStatus('offline');
      setBusy(false);
      after.current = undefined;
      // A refused socket on cold start can close before IndexedDB has opened.
      // Decide whether to retry only once we know this phone has a seat.
      if (restored) await restored;
      if (stopped || generation !== failed) return;
      // Do not repeatedly prompt for LAN permission on a failed first join.
      // An accepted seat can reconnect after a transient loss of Wi-Fi.
      if (!installedSheet || connected || credential) timer = window.setTimeout(connect, Math.min(300 * 2 ** attempts++, 2500));
    }
    function connect() {
      generation++;
      clearTimeout(timer);
      clearTimeout(timeout);
      sending.current = false;
      expectReply.current = undefined;
      setPin(undefined);
      setWaiting(undefined);
      setBusy(false);
      after.current = undefined;
      let ws: WebSocket;
      try {
        ws = new WebSocket(origin.replace(/^http/, 'ws') + '/api/table');
      } catch {
        setError(msg('Браузер заблокировал подключение. Проверьте доступ к локальной сети или используйте защищённый адрес стола.'));
        failure();
        return;
      }
      socket.current = ws;
      const tileId = {};
      const receiveCombat = createCombatFeeds(mode);
      let awaitingApproval = false;
      const player = mode === 'play';
      // A silent network can leave either the handshake or an OPEN socket
      // hanging. Retire it immediately, without waiting for the close handshake.
      function limit(ms: number) {
        clearTimeout(timeout);
        timeout = window.setTimeout(() => {
          if (stopped || socket.current !== ws) return;
          socket.current = null;
          ws.close();
          void failure();
        }, ms);
      }
      let awaitingView = false;
      if (player) {
        // Keep the longer permission window on the first interactive join.
        // A known seat gets a fresh retry inside the 3 s resumption budget.
        limit(connected || credential ? 1250 : 12_000);
        if (restored && !credential && !connected) void restored.then(() => {
          if (socket.current === ws && credential && ws.readyState === WebSocket.CONNECTING) limit(1250);
        });
        // A new join may include a portrait and a full profile. During
        // play keep room for a second connection within the 3 s budget.
        expectReply.current = () => limit(connected ? 1500 : 4500);
      }
      ws.onopen = async () => {
        if (restored) await restored;
        if (stopped || socket.current !== ws || ws.readyState !== WebSocket.OPEN) return;
        clearTimeout(timeout);
        setError('');
        setWaiting(undefined);
        if (credential) {
          if (player) {
            awaitingView = true;
            limit(1500);
          }
          ws.send(JSON.stringify({ type: 'login', key: credential }));
        } else {
          attempts = 0;
          setStatus('guest');
        }
      };
      ws.onmessage = event => {
        if (socket.current !== ws || ws.readyState !== WebSocket.OPEN) return;
        const message: Response = JSON.parse(event.data);
        switch (message.type) {
          case 'image':
            if (awaitingView) limit(1500);
            images.current.set(message.hash, message.data);
            break;
          case 'view':
            if (awaitingView) clearTimeout(timeout);
            awaitingView = false;
            attempts = 0;
            connected = true;
            tileSessions.set(message.view, tileId);
            if (message.view.live) tileSessions.set(message.view.live, tileId);
            if (seat) remoteTiles.set(message.view, { origin, key: credential });
            // When the GM edits another location, load the live TV frame
            // with the display credential. Never extend the GM tile grant
            // across scenes or expose the credential in the projected data.
            if (mode === 'gm' && message.view.live && message.view.displayKey) {
              remoteTiles.set(message.view.live, { origin: '', key: message.view.displayKey });
            }
            receiveCombat(message.view);
            setView(message.view);
            setPin(undefined);
            setWaiting(undefined);
            setStatus('ready');
            break;
          case 'reject':
            clearTimeout(timeout);
            awaitingView = false;
            sending.current = false;
            setWaiting(undefined);
            if (message.reason === 'login') {
              connected = false;
              remember('');
              setAdmission(undefined);
              setView(undefined);
              setStatus('guest');
              images.current.clear();
            }
            setError(awaitingApproval && message.reason === 'access' ? msg('Мастер отклонил заявку. Уточните у него, какое место выбрать.')
              : awaitingApproval && message.reason === 'stale' ? msg('Место больше недоступно. Подайте новую заявку.')
              : message.reason === 'code' ? ru.wrongCode : message.reason === 'save' ? ru.saveError : ru[message.reason]);
            awaitingApproval = false;
            setBusy(false);
            after.current = undefined;
            break;
          case 'ack':
            if (message.drag) break;
            if (player && (message.key || awaitingView)) {
              awaitingView = true;
              limit(1500);
            } else clearTimeout(timeout);
            sending.current = false;
            setPin(message.pin);
            awaitingApproval = !!message.waiting;
            setWaiting(message.waiting);
            if (message.key) remember(message.key);
            if (message.admission && message.key && message.id && sheet && !installedSheet) {
              saveAdmission(message.id, message.key, message.admission);
              if (returning) setAdmission(message.admission);
            }
            const onSuccess = after.current;
            after.current = undefined;
            setBusy(false);
            setError('');
            onSuccess?.(message.id);
        }
      };
      ws.onclose = () => {
        if (stopped || socket.current !== ws) return;
        failure();
      };
    }
    function resume() {
      if (document.hidden) return;
      // Reopen stale mobile sockets even if the OS has not reported a disconnect.
      if (socket.current?.readyState !== WebSocket.OPEN || (mode === 'play' && credential)) {
        attempts = 0;
        socket.current?.close();
        setStatus('connecting');
        connect();
      }
    }
    function restorePage(event: PageTransitionEvent) {
      if (event.persisted) resume();
    }
    function disconnect() {
      // A browser may keep the old WebSocket open after losing its network.
      // Close it now so stale movements cannot be queued for the next connection.
      setStatus('offline');
      setPin(undefined);
      setWaiting(undefined);
      socket.current?.close();
      if (mode === 'play') {
        clearTimeout(timeout);
        expectReply.current = undefined;
        sending.current = false;
        after.current = undefined;
        setBusy(false);
      }
    }
    connect();
    window.addEventListener('offline', disconnect);
    window.addEventListener('online', resume);
    window.addEventListener('pageshow', restorePage);
    document.addEventListener('visibilitychange', resume);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(timeout);
      window.removeEventListener('offline', disconnect);
      window.removeEventListener('online', resume);
      window.removeEventListener('pageshow', restorePage);
      expectReply.current = undefined;
      document.removeEventListener('visibilitychange', resume);
      socket.current?.close();
      socket.current = null;
    };
  }, [enabled, character, endpoint, attempt]);
  const send: Send = (cmd, onSuccess) => {
    // A fast drag can start, drop and release before any acknowledgement.
    // Never let these two control frames consume the pending move callback.
    if (cmd.type === 'drag') {
      if (mode === 'gm' && status === 'ready' && socket.current?.readyState === WebSocket.OPEN) {
        socket.current.send(JSON.stringify({ ...cmd, context: view?.locationId }));
      }
      return;
    }
    if (busy || sending.current || socket.current?.readyState !== WebSocket.OPEN || (status !== 'ready' && status !== 'guest')) return;
    sending.current = true;
    setError('');
    if (cmd.type === 'recover' || cmd.type === 'cancelRecovery') setPin(undefined);
    setBusy(true);
    after.current = onSuccess;
    expectReply.current?.();
    // A click on the former board may arrive just after the party changes location.
    // The server commits this identifier with the state change. A repeated
    // frame after a lost reply must carry the same identifier.
    const requestId = status !== 'ready' ? undefined
      : cmd.type === 'act' || cmd.type === 'cast' ? cmd.operation : operationId();
    socket.current.send(JSON.stringify({ ...cmd, context: view?.locationId, requestId }));
  };
  return { view, status, send, busy, error, setError, images: images.current, pin, waiting, admission };
}
