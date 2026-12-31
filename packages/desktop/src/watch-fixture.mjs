import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { createWatch } from './watch.mjs';

export const stdio = ['ignore', 'inherit', 'inherit', 'ipc'];

/** A port that another program holds until the end of the test. */
export async function taken() {
  const other = createServer();
  onTestFinished(() => new Promise(done => other.close(done)));
  await once(other.listen(0, '127.0.0.1'), 'listening');
  return other.address().port;
}

export function folder() {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'Стол со сторожем '));
  onTestFinished(() => dir.remove());
  return dir.path;
}
export const gmKey = home => JSON.parse(readFileSync(join(home, 'rehearsal.sqlite.keys.json'), 'utf8')).gm;

/** The GM window: enters with the key from the disk, answers with the view after each command. */
export async function master(origin, home) {
  const ws = new WebSocket(origin.replace('http:', 'ws:') + '/api/table');
  await once(ws, 'open', { signal: AbortSignal.timeout(20_000) });
  const send = command => new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(Error('Нет ответа на ' + command.type)), 20_000);
    let done = false;
    ws.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.type === 'reject') fail(Error(message.reason));
      if (message.type === 'ack') done = true;
      if (!done || message.type !== 'view') return;
      clearTimeout(timer);
      ok(message.view);
    };
    ws.send(JSON.stringify(command));
  });
  return { view: await send({ type: 'login', key: gmKey(home) }), send, close: () => ws.close() };
}

/** The watchman with table.mjs itself. */
export function real(home) {
  const lines = [], children = [], told = [], notices = new EventEmitter();
  const watch = createWatch({
    spawn(port, more) {
      const child = spawn(process.execPath, [join(import.meta.dirname, 'table.mjs')], { stdio });
      children.push(child);
      child.on('message', message => told.push(message.type));
      child.send({ type: 'open', home, port, local: true, ...more });
      return child;
    },
    repair: (port, trouble) => { throw Error(trouble.message); },
    say(line) { lines.push(line); notices.emit(line); },
    limits: { falls: 99, delays: [0] },
  });
  onTestFinished(() => watch.stop());
  return { watch, lines, children, told, notices };
}
