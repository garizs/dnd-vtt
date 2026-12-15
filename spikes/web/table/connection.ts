import { useEffect, useRef, useState } from 'react';
import type { Command, Response, View } from '../../src/table/protocol.ts';
import { ru } from './ru.ts';

export const mode = location.pathname === '/gm' ? 'gm' : location.pathname === '/display' ? 'display' : 'play';
export const room = /^\/j\/(\d{4})/.exec(location.pathname)?.[1] ?? '';
const storageKey = 'rehearsal.' + mode;
let key = mode === 'play' ? '' : location.hash.slice(1);
if (location.hash) history.replaceState(null, '', location.pathname);
function remember(value: string) {
  key = value;
  try {
    const storage = mode === 'play' ? localStorage : sessionStorage;
    storage.setItem(storageKey, key);
  } catch { /* The current tab still works without persistent storage. */ }
}
try {
  const storage = mode === 'play' ? localStorage : sessionStorage;
  if (key) remember(key);
  else key = storage.getItem(storageKey) ?? '';
} catch { /* Storage disabled. */ }

export type Send = (cmd: Command, onSuccess?: (id?: string) => void) => void;

export function useTable() {
  const [view, setView] = useState<View>();
  const [pin, setPin] = useState<string>();
  const [status, setStatus] = useState<'connecting' | 'offline' | 'ready' | 'guest'>('connecting');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const images = useRef(new Map<string, string>());
  const socket = useRef<WebSocket | null>(null);
  const after = useRef<Parameters<Send>[1]>(undefined);
  useEffect(() => {
    let stopped = false;
    let attempts = 0;
    let timer: number;
    function connect() {
      clearTimeout(timer);
      setPin(undefined);
      setBusy(false);
      after.current = undefined;
      const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/table');
      socket.current = ws;
      ws.onopen = () => {
        if (socket.current !== ws) return;
        attempts = 0;
        if (key) ws.send(JSON.stringify({ type: 'login', key }));
        else setStatus('guest');
      };
      ws.onmessage = event => {
        if (socket.current !== ws) return;
        const message: Response = JSON.parse(event.data);
        switch (message.type) {
          case 'image':
            images.current.set(message.hash, message.data);
            break;
          case 'view':
            setView(message.view);
            setPin(undefined);
            setStatus('ready');
            break;
          case 'reject':
            if (message.reason === 'login') {
              remember('');
              setView(undefined);
              setStatus('guest');
              images.current.clear();
            }
            setError(message.reason === 'code' ? ru.wrongCode : message.reason === 'save' ? ru.saveError : ru[message.reason]);
            setBusy(false);
            after.current = undefined;
            break;
          case 'ack':
            setPin(message.pin);
            if (message.key) remember(message.key);
            after.current?.(message.id);
            after.current = undefined;
            setBusy(false);
            setError('');
        }
      };
      ws.onclose = () => {
        if (stopped || socket.current !== ws) return;
        setPin(undefined);
        setStatus('offline');
        setBusy(false);
        after.current = undefined;
        timer = window.setTimeout(connect, Math.min(300 * 2 ** attempts++, 2500));
      };
    }
    function resume() {
      if (document.hidden) return;
      // Reopen stale mobile sockets even if the OS has not reported a disconnect.
      if (socket.current?.readyState !== WebSocket.OPEN || (mode === 'play' && key)) {
        socket.current?.close();
        setStatus('connecting');
        connect();
      }
    }
    function disconnect() {
      // A browser may keep the old WebSocket open after losing its network.
      // Close it now so stale movements cannot be queued for the next connection.
      setStatus('offline');
      setPin(undefined);
      socket.current?.close();
    }
    connect();
    window.addEventListener('offline', disconnect);
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('offline', disconnect);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
      socket.current?.close();
    };
  }, []);
  const send: Send = (cmd, onSuccess) => {
    if (busy || socket.current?.readyState !== WebSocket.OPEN || (status !== 'ready' && status !== 'guest')) return;
    setError('');
    if (cmd.type === 'recover' || cmd.type === 'cancelRecovery') setPin(undefined);
    setBusy(true);
    after.current = onSuccess;
    // A click on the former board may arrive just after the party changes location.
    socket.current.send(JSON.stringify({ ...cmd, context: view?.locationId }));
  };
  return { view, status, send, busy, error, setError, images: images.current, pin };
}
