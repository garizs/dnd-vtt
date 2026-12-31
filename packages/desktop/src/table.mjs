// The table itself: the server and its databases. The watchman, start.mjs or the EXE, starts this process
// with one message and starts it again when it falls. It never runs by itself.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { lanAddresses } from '@vtt/server/lan.ts';
import { copiedName, named, noAnswer, sqliteCode, troubleOf } from '@vtt/server/rebuild.ts';
import { beforeUpdate, markStarted, tidyBackups } from './backups.mjs';
import { readHttps } from './https.mjs';
import { lockProfile } from './lock.mjs';
import { openTable } from './server.mjs';

if (!process.connected) throw Error('Запустите программу без --table.');

// Linux sends Ctrl+C and the end of the terminal to both processes. The watchman decides what they mean.
process.on('SIGINT', () => {});
process.on('SIGHUP', () => {});

let opening, host, serving = false, leaving = false, works = 0, broken = false;

const send = message => new Promise(done => {
  if (process.connected) process.send(message, () => done());
  else done();
});

/** Heavy work on the main thread, which cannot answer pings. The answer ends it. */
function long(bytes) {
  works++;
  void send({ type: 'long', bytes });
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (!--works) void send({ type: 'idle' });
  };
}

/** Leaves with everything written. The exit frees the lock. */
async function leave() {
  if (leaving) return;
  leaving = true;
  // Nothing is open yet, and a full copy of the databases may take minutes.
  if (!serving) process.exit(0);
  let code = 0;
  try {
    await opening;
    await host?.app.close();
  } catch (error) {
    code = 1;
    console.error('Стол закрылся с ошибкой.', error.message);
  }
  process.exit(code);
}

const advice = {
  ENOSPC: 'Освободите место на диске и запустите стол снова. ',
  EACCES: 'Проверьте права доступа к папке приложения. ',
  EPERM: 'Проверьте права доступа к папке приложения. ',
};

/** Whatever is not about the file leaves it whole, a full disk first of all: the page offers to try again before any copy. */
const troubleAt = (error, file) => troubleOf(error, 'home', file, true)
  ?? { kind: 'loop', game: 'home', file, message: (sqliteCode(error) === 13 ? advice.ENOSPC : advice[error.code] ?? '') + error.message };
async function brokenBy(error, file) {
  const trouble = troubleAt(error, file);
  if (trouble.name || trouble.kind !== 'damaged' && trouble.kind !== 'missing') return trouble;
  return named(trouble, await copiedName(file, trouble.game).catch(() => undefined));
}

async function open({ home, port, local, restarted, saved, ticket }) {
  const file = join(home, 'rehearsal.sqlite');
  try {
    // The table of a killed watchman may still be closing. Two writers never meet.
    await lockProfile(home, 'table', 30_000);
    const secure = local ? undefined : readHttps(home);
    const sizes = readdirSync(home).filter(name => name.startsWith('rehearsal.sqlite')).map(name => statSync(join(home, name)).size);
    const done = long(sizes.reduce((sum, size) => sum + size, 0));
    if (saved === undefined) {
      saved = await beforeUpdate(home) ?? null;
      // Before the first write: with the databases there, a second check would take a new program for an updated one.
      await send({ type: 'checked', saved });
    }
    serving = true;
    host = await openTable(file, port, local ? [] : lanAddresses(), secure, {
      ticket, restarted, updated: !!saved, long,
      broken(trouble) {
        broken = true;
        void send({ type: 'broken', trouble }).then(leave);
      },
      online: n => void send({ type: 'online', n }),
      // The answer to whoever has pressed goes out first.
      fall: () => void setTimeout(() => process.exit(1), 200),
      skipped: () => void send({ type: 'skipped' }),
      entered: () => void send({ type: 'entered' }),
    });
    // Already while it was being opened, and it is closing.
    if (broken) return;
    markStarted(home);
    tidyBackups(home);
    done();
    void send({ type: 'ready', origin: host.origin });
  } catch (error) {
    // An antivirus lets the file go in a moment. The watchman starts the table once more.
    if (!restarted && noAnswer(error.cause ?? error)) process.exit(1);
    await send(error.code === 'EADDRINUSE' && error.syscall === 'listen' ? { type: 'busy', port: error.port }
      : { type: 'broken', trouble: await brokenBy(error, file) });
    void leave();
  }
}

process.on('message', message => {
  if (message.type === 'open') opening ??= open(message);
  if (message.type === 'ping') void send({ type: 'pong' });
  if (message.type === 'link' && host) void send({ type: 'link', url: host.launch() });
  if (message.type === 'stop') void leave();
});
// The watchman is gone: close as usual, another one may already be waiting for the lock.
process.once('disconnect', leave);
