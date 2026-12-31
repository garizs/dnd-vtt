// A stand-in for table.mjs: the same words to the watchman, and a fault chosen by the test in the first argument.
// The third one is its answer to the check before an update, in JSON.
import { createServer } from 'node:net';

const [, , fault, ms, saved] = process.argv;
const send = message => process.send(message);
const block = time => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, time);
const server = createServer(socket => socket.destroy());

process.on('message', async ({ type, port }) => {
  if (type === 'open') {
    if (saved) await new Promise(done => process.send({ type: 'checked', saved: JSON.parse(saved) }, done));
    if (fault === 'die') process.exit(1);
    if (fault === 'stuck') for (;;);
    if (fault === 'broken') return process.send({ type: 'broken', trouble: { kind: 'damaged', game: 'home', file: 'x', message: 'Проверка починки.' } }, () => process.exit());
    server.once('error', error => process.send({ type: 'busy', port: error.port }, () => process.exit()));
    server.listen(port, '127.0.0.1', () => {
      send({ type: 'ready', origin: 'http://127.0.0.1:' + server.address().port });
      if (fault === 'brief') setTimeout(() => process.exit(1), Number(ms));
      if (fault === 'skipped') process.send({ type: 'skipped' }, () => process.exit(1));
      if (fault === 'long') send({ type: 'long', bytes: 0 });
      if (fault === 'long' || fault === 'silent') setImmediate(() => {
        block(Number(ms));
        if (fault === 'long') send({ type: 'idle' });
      });
      if (fault === 'loop') for (;;);
    });
  }
  if (type === 'ping') send({ type: 'pong' });
  if (type === 'link') send({ type: 'link', url: 'http://127.0.0.1/gm/open/' + process.pid });
  if (type === 'stop' && fault !== 'deaf') process.exit(0);
});
process.once('disconnect', () => process.exit());
