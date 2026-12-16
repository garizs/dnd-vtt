import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const defaultPort = 8080;

function preferred(file) {
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 7) return defaultPort;
    const value = readFileSync(file, 'utf8').trim();
    if (/^[1-9]\d{3,4}$/.test(value) && Number(value) >= 1024 && Number(value) <= 65535) return Number(value);
  } catch { /* First launch or unreadable preference. */ }
  return defaultPort;
}

function remember(file, port) {
  const next = file + '.' + randomUUID();
  writeFileSync(next, String(port) + '\n', { flag: 'wx' });
  try { renameSync(next, file); }
  catch (error) {
    unlinkSync(next);
    throw error;
  }
}

// The launcher's profile lock is already held. Bind the real server directly,
// without probing another listener or releasing a temporary port before use.
export async function startOnPort(home, requested, httpsPort, start) {
  if (requested !== undefined) return start(requested);
  const file = join(home, 'http-port.txt');
  const saved = preferred(file);
  for (const port of new Set([saved, defaultPort, 0])) {
    if (port === httpsPort) continue;
    let host;
    try { host = await start(port); }
    catch (error) {
      // Never retry a TLS, database, permission or profile-lock failure.
      if (!port || error.code !== 'EADDRINUSE' || error.syscall !== 'listen' || error.port !== port) throw error;
      continue;
    }
    const bound = Number(new URL(host.origin).port);
    if (bound !== saved) {
      try { remember(file, bound); }
      catch { console.warn('Не удалось сохранить порт. При следующем запуске адрес стола может измениться.'); }
    }
    return host;
  }
}
