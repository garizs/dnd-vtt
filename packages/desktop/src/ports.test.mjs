import { existsSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { startOnPort } from './ports.mjs';

const busy = port => Object.assign(Error('busy'), { code: 'EADDRINUSE', syscall: 'listen', port });
const listening = port => ({ origin: 'http://127.0.0.1:' + (port || 51234) });

function fixture(saved) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'Порт стола '));
  onTestFinished(() => dir.remove());
  const file = join(dir.path, 'http-port.txt');
  if (saved !== undefined) writeFileSync(file, String(saved));
  const start = (bind, requested, tls) => startOnPort(dir.path, requested, tls, bind);
  return { file, start };
}

it('prefers 8080 on first run and remembers the real OS-selected fallback across restarts', async () => {
  const { file, start } = fixture();
  const bind = vi.fn(listening);
  expect(await start(bind)).toEqual(listening(8080));
  expect(existsSync(file)).toBe(false);
  bind.mockClear().mockRejectedValueOnce(busy(8080));
  expect(await start(bind)).toEqual(listening(51234));
  expect(bind.mock.calls).toEqual([[8080], [0]]);
  expect(readFileSync(file, 'utf8').trim()).toBe('51234');
  bind.mockClear();
  expect(await start(bind)).toEqual(listening(51234));
  expect(bind.mock.calls).toEqual([[51234]]);
});

it('recovers if the saved port is now occupied, including a second conflict on 8080', async () => {
  const { file, start } = fixture(51235);
  const bind = vi.fn(listening).mockRejectedValueOnce(busy(51235)).mockRejectedValueOnce(busy(8080));
  await start(bind);
  expect(bind.mock.calls).toEqual([[51235], [8080], [0]]);
  expect(readFileSync(file, 'utf8').trim()).toBe('51234');
  bind.mockClear().mockRejectedValueOnce(busy(51234));
  await start(bind);
  expect(bind.mock.calls).toEqual([[51234], [8080]]);
  expect(readFileSync(file, 'utf8').trim()).toBe('8080');
});

it.each([0, 8080, 9090])('honours explicit --port %i without replacing the automatic port', async port => {
  const { file, start } = fixture(51235);
  const bind = vi.fn(listening);
  expect(await start(bind, port)).toEqual(listening(port));
  bind.mockRejectedValueOnce(busy(port));
  await expect(start(bind, port)).rejects.toMatchObject({ port });
  expect(bind.mock.calls).toEqual([[port], [port]]);
  expect(readFileSync(file, 'utf8')).toBe('51235');
});

it('leaves the HTTPS port for TLS and propagates a busy TLS listener', async () => {
  const { file, start } = fixture(8443);
  const bind = vi.fn(listening);
  await start(bind, undefined, 8443);
  expect(bind.mock.calls).toEqual([[8080]]);
  bind.mockClear().mockRejectedValueOnce(busy(8443));
  await expect(start(bind, undefined, 8443)).rejects.toMatchObject({ port: 8443 });
  expect(bind.mock.calls).toEqual([[8080]]);
  expect(readFileSync(file, 'utf8').trim()).toBe('8080');
});

it('never retries a duplicate profile, permission error or unrelated startup failure', async () => {
  const { start, file } = fixture();
  for (const error of [
    { code: 'EADDRINUSE', syscall: 'listen', address: 'some-pipe' },
    { code: 'EACCES', syscall: 'listen', port: 8080 },
    { code: 'SQLITE_BUSY' },
  ]) {
    const bind = vi.fn().mockRejectedValue(error);
    await expect(start(bind)).rejects.toBe(error);
    expect(bind).toHaveBeenCalledOnce();
    expect(existsSync(file)).toBe(false);
  }
});

it('discards malformed and out-of-range automatic preferences', async () => {
  for (const value of ['', '0', '-1', '80', '65536', '1e4', '8090x', '99999'.repeat(100)]) {
    const { start } = fixture(value);
    expect(await start(listening)).toEqual(listening(8080));
  }
});
