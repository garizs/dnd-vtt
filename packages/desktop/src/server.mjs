// In the application these imports resolve inside the unpacked runtime.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { listenForCommands } from './console.mjs';
import { parseArgs } from 'node:util';
import { createApp } from '@vtt/server';
import { lanAddresses } from '@vtt/server/lan.ts';
import { beforeUpdate, markStarted } from './backups.mjs';
import { readHttps, serveHttps } from './https.mjs';
import { defaultPort, startOnPort } from './ports.mjs';

export async function openTable(db, port, address, secure) {
  const embedded = join(import.meta.dirname, 'www');
  const root = existsSync(embedded) ? embedded : join(import.meta.dirname, '../../web/dist');
  const host = await createApp({
    db, root, port, address, secureOrigin: secure?.origin,
    onReady: () => console.log('Окно мастера открыто. Вход подтверждён.'),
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

export async function run(home, args) {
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
    const result = await recover(home, values.from);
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
  const test = values['test-browser'];
  if (test && !process.connected) throw Error('Нужен локальный процесс проверки.');
  const requested = test ? 0 : values.port === undefined ? undefined : Number(values.port);
  if (requested !== undefined && (!Number.isInteger(requested) || requested < 0 || requested > 65535)) throw Error('Некорректный порт.');
  // Exercise the same QR path on an isolated, loopback-only test host.
  const lan = test ? [{ ip: '127.0.0.1', iface: '' }] : values.local ? [] : lanAddresses();
  const secure = test || values.local ? undefined : readHttps(home);
  const db = test ? join(mkdtempSync(join(home, 'browser-')), 'test.sqlite') : join(home, 'rehearsal.sqlite');
  const saved = !test && await beforeUpdate(home);
  const { app, origin, gm, launch, waiting } = await startOnPort(home, requested, secure?.port,
    port => openTable(db, port, lan, secure));
  try {
    if (!test) markStarted(home);
    console.log('Стол запущен. Адрес сервера без прав мастера', origin);
    if (requested === undefined && Number(new URL(origin).port) !== defaultPort) {
      console.log('Стол использует резервный порт. Актуальный адрес для игроков указан в приглашении.');
    }
    console.log('База партии', db);
    if (saved) console.log('Резервная копия перед обновлением', saved);
    console.log(secure ? 'Стол доступен по HTTPS. Приглашение в окне мастера.'
      : lan.length ? 'Игроки могут присоединиться по QR в окне мастера.' : 'Локальный режим. Доступ только с этого ПК.');
    console.log('Копии игры и восстановление — в меню кампании.');
    console.log('M и Enter — открыть стол мастера. Ctrl+C — сохранить игру и остановить сервер.');
    const show = () => {
      if (test) return;
      const url = launch();
      console.log('Открываем стол мастера в системном браузере…');
      // Pass only a local path with a one-use ticket. A Windows URL handler
      // can discard the fragment, and never needs the actual GM credential.
      const child = spawn(join(process.env.SystemRoot, 'explorer.exe'), [url], {
        windowsHide: true, stdio: 'ignore',
      });
      child.on('error', () => console.error('Не удалось открыть браузер. Нажмите M и Enter для повтора.'));
      child.unref();
      setTimeout(() => {
        if (waiting(url)) console.log('Вход ещё не подтверждён. Проверьте окно браузера. Для повтора введите M и нажмите Enter.');
      }, 15_000).unref();
    };
    await new Promise(done => {
      listenForCommands(show, done);
      // Only a disposable loopback campaign can send credentials to its test
      // parent. Never put the key in output, a URL returned by HTTP, or a file.
      if (test) process.send({ origin, gm, launch: launch() }, () => process.disconnect());
      else if (!values['no-browser']) show();
    });
  } finally {
    await app.close();
    console.log('Стол остановлен.');
  }
}
