/**
 * Electron shell for the GM (ТЗ, раздел 9 «Локальный режим», этап 5).
 * Placeholder: starts the server in-process and opens /gm. The table screen is NOT an
 * Electron window — it opens in Chrome/Edge and is cast to the TV (Electron cannot cast).
 * Not wired into the build yet; the Electron binary is not downloaded in CI.
 */
import { app, BrowserWindow, shell } from 'electron';
import { createApp } from '@vtt/server';

const PORT = 8080;

async function start(): Promise<void> {
  const server = createApp();
  await server.listen({ port: PORT, host: '0.0.0.0' });
  await app.whenReady();
  const win = new BrowserWindow({ width: 1366, height: 768 });
  await win.loadURL(`http://localhost:${PORT}/gm`);
}

/** «Открыть экран стола»: opens /display in the system browser, from where the GM casts the tab. */
export function openTableScreen(): Promise<void> {
  return shell.openExternal(`http://localhost:${PORT}/display`);
}

void start();
