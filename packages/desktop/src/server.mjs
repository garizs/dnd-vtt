// In the application these imports resolve inside the unpacked runtime.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { createAwake } from './awake.mjs';
import { listenForCommands } from './console.mjs';
import { parseArgs } from 'node:util';
import { createApp } from '@vtt/server';
import { lanAddresses } from '@vtt/server/lan.ts';
import { readHttps, serveHttps } from './https.mjs';
import { defaultPort, startOnPort } from './ports.mjs';
import { createRepair } from './repair.mjs';
import { createWatch } from './watch.mjs';

/** watch is what the process of the table tells its watchman, see HostOptions, entered: the GM came in, ticket: see HostOptions as well. */
export async function openTable(db, port, address, secure, watch) {
  const { entered = () => console.log('Окно мастера открыто. Вход подтверждён.'), ticket, ...reports } = watch ?? {};
  const embedded = join(import.meta.dirname, 'www');
  const root = existsSync(embedded) ? embedded : join(import.meta.dirname, '../../web/dist');
  const host = await createApp({
    db, root, port, address, secureOrigin: secure?.origin, watch: watch && reports, onReady: entered, ticket,
  });
  if (secure) {
    try {
      const tls = await serveHttps(host.app, secure);
      host.app.server.once('close', () => tls.close());
    } catch (error) {
      await host.app.close();
      throw error;
    }
  }
  return host;
}

const announce = ({ origin, db, saved, secure, lan, requested }) => {
  console.log('Стол запущен. Адрес сервера без прав мастера', origin);
  if (requested === undefined && Number(new URL(origin).port) !== defaultPort) {
    console.log('Стол использует резервный порт. Актуальный адрес для игроков указан в приглашении.');
  }
  console.log('База партии', db);
  if (saved) console.log('Полная копия перед обновлением', saved);
  console.log(secure ? 'Стол доступен по HTTPS. Приглашение в окне мастера.'
    : lan.length ? 'Игроки могут присоединиться по QR в окне мастера.' : 'Локальный режим. Доступ только с этого ПК.');
  console.log('Копии игры — в окне мастера, по отметке «Сохранено».');
};
const keys = () => console.log('M и Enter — открыть стол мастера. Ctrl+C — сохранить игру и остановить сервер.');

/** A disposable campaign in this very process, for the checks of the EXE. */
async function testTable(home) {
  if (!process.connected) throw Error('Нужен локальный процесс проверки.');
  // Exercise the same QR path on an isolated, loopback-only test host.
  const lan = [{ ip: '127.0.0.1', iface: '' }];
  const db = join(mkdtempSync(join(home, 'browser-')), 'test.sqlite');
  const { app, origin, gm, launch } = await openTable(db, 0, lan);
  try {
    announce({ origin, db, lan, requested: 0 });
    keys();
    await new Promise(done => {
      listenForCommands(() => {}, done);
      // Only a disposable loopback campaign can send credentials to its test
      // parent. Never put the key in output, a URL returned by HTTP, or a file.
      process.send({ origin, gm, launch: launch() }, () => process.disconnect());
    });
  } finally {
    await app.close();
    console.log('Стол остановлен.');
  }
}

const fromSources = options => spawn(process.execPath, [join(import.meta.dirname, 'table.mjs')], options);

/** The window of the program. The caller holds the lock of the folder. The table is another process, and
 * spawnTable(options) starts it: the EXE runs itself once more. */
export async function run(home, args, spawnTable = fromSources) {
  const { values } = parseArgs({ args, options: {
    port: { type: 'string' },
    local: { type: 'boolean' },
    recover: { type: 'boolean' },
    from: { type: 'string' },
    'no-browser': { type: 'boolean' },
    'self-test': { type: 'boolean' },
    'test-browser': { type: 'boolean' },
  } });
  if (values.from !== undefined && !values.recover) throw Error('Параметр --from используется вместе с --recover.');
  if (values.recover) {
    const { recover } = await import('./backups.mjs');
    let result;
    try { result = await recover(home, values.from); }
    catch (error) {
      // Nobody was starting the table.
      console.error(error.message);
      process.exitCode = 1;
      return;
    }
    if (result.skipped) console.warn('При восстановлении пропущены повреждённые копии.');
    console.log('Проверенная копия', new Date(result.time).toLocaleString('ru-RU'), '· версия', result.version);
    console.log('Кампания восстановлена отдельно', result.restored);
    console.log('Рабочие данные сохранены. См. раздел «Восстановление» в памятке «Запуск.txt».');
    return;
  }
  if (values['self-test']) {
    const { verify } = await import('./verify.mjs');
    await verify(join(mkdtempSync(join(home, 'check-')), 'test.sqlite'));
    return;
  }
  if (values['test-browser']) return testTable(home);
  const requested = values.port === undefined ? undefined : Number(values.port);
  if (requested !== undefined && (!Number.isInteger(requested) || requested < 0 || requested > 65535)) throw Error('Некорректный порт.');
  const local = !!values.local;
  const lan = local ? [] : lanAddresses();
  const secure = local ? undefined : readHttps(home);
  const host = lan.length && !secure ? '0.0.0.0' : '127.0.0.1';
  let entries = 0, announced = false;
  /** The address of the repair page for the GM. The table opens with it too, so the same tab goes on. */
  let ticket;
  const awake = createAwake();
  const watch = createWatch({
    spawn(port, more) {
      const child = spawnTable({ stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true });
      child.send?.({ type: 'open', home, port, local, ticket, ...more }, () => {});
      return child;
    },
    repair(port, trouble) {
      ticket ??= randomBytes(24).toString('hex');
      return createRepair({ port, hosts: [host], home, trouble, ticket, secure, say: line => console.log(line), async retry() {
        const result = await watch.retry();
        if (!result || result.trouble) return;
        ticket = undefined;
        if (!announced) tell(result);
      } });
    },
    pick: start => startOnPort(home, requested, secure?.port, start),
    say: line => console.log(line),
    online: n => awake.set(n > 0),
    entered() {
      entries++;
      console.log('Окно мастера открыто. Вход подтверждён.');
    },
  });
  function tell({ origin, saved }) {
    announced = true;
    announce({ origin, db: join(home, 'rehearsal.sqlite'), saved, secure, lan, requested });
    keys();
  }
  const first = await startOnPort(home, requested, secure?.port, port => watch.open(port));
  if (first.trouble) {
    console.log('Причина и копии — на странице мастера.');
    keys();
  } else tell(first);
  const show = async () => {
    const before = entries;
    const url = await watch.link();
    if (!url) return;
    // Only the EXE has a system browser of its own. Elsewhere it is a developer's window.
    if (process.platform !== 'win32' || spawnTable === fromSources) return console.log('Откройте в браузере на этом компьютере', url);
    console.log('Открываем стол мастера в системном браузере…');
    // Pass only a local path with a one-use ticket. A Windows URL handler
    // can discard the fragment, and never needs the actual GM credential.
    const child = spawn(join(process.env.SystemRoot, 'explorer.exe'), [url], {
      windowsHide: true, stdio: 'ignore',
    });
    child.on('error', () => console.error('Не удалось открыть браузер. Нажмите M и Enter для повтора.'));
    child.unref();
    // The page of a table that does not open has nobody to let in.
    if (!ticket) setTimeout(() => {
      if (entries === before) console.log('Вход ещё не подтверждён. Проверьте окно браузера. Для повтора введите M и нажмите Enter.');
    }, 15_000).unref();
  };
  try {
    await new Promise(done => {
      listenForCommands(show, done);
      if (!values['no-browser']) show();
    });
  } finally {
    awake.close();
    await watch.stop();
    console.log('Стол остановлен.');
  }
}
