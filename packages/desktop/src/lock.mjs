import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

const hash = data => createHash('sha256').update(data).digest('hex').slice(0, 24);

// The system frees both kinds at the death of the process. A socket file on Linux would outlive it.
const names = {
  // The same name as in launcher.cjs: a table from the sources never joins the EXE on one folder.
  win32: home => String.raw`\\.\pipe\DndVtt-` + hash(resolve(home).toLowerCase()),
  linux: home => '\0DndVtt-' + hash(realpathSync(home)),
};

/** One owner of each part of a folder. A taken lock is waited for, then it is an error with the code EADDRINUSE. */
export async function lockProfile(home, part = '', wait = 0) {
  const name = names[process.platform];
  if (!name) {
    if (!part) console.warn('На этой системе нет защиты от второго запуска. Не открывайте стол дважды.');
    return { close: async () => {} };
  }
  const path = name(home) + (part && '-' + part);
  const until = performance.now() + wait;
  for (;;) {
    const server = createServer(socket => socket.destroy());
    try {
      await new Promise((ok, fail) => server.once('error', fail).listen(path, ok));
      return { close: () => new Promise(done => server.close(() => done())) };
    } catch (error) {
      if (error.code !== 'EADDRINUSE' || performance.now() >= until) throw error;
      await pause(100);
    }
  }
}
