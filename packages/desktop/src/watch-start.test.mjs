import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { expect, it, onTestFinished } from 'vitest';
import { folder, master, real, taken } from './watch-fixture.mjs';

it('занятый порт: новая программа — не обновление, настоящее обновление — одна копия', async () => {
  const home = folder(), port = await taken();
  const fresh = real(home).watch;
  await expect(fresh.open(port)).rejects.toMatchObject({ code: 'EADDRINUSE', port });
  expect((await fresh.open(0)).saved).toBeNull();
  expect(readdirSync(home)).not.toContain('backups');
  await fresh.stop();
  writeFileSync(join(home, 'current-build.txt'), 'прежняя сборка');
  const updated = real(home).watch;
  await expect(updated.open(port)).rejects.toMatchObject({ code: 'EADDRINUSE', port });
  const { saved } = await updated.open(0);
  expect(readdirSync(join(home, 'backups')).map(name => join(home, 'backups', name))).toEqual([saved]);
}, 120_000);

/** The whole program: start.mjs in a process of its own. */
function program(home) {
  const child = spawn(process.execPath, [join(import.meta.dirname, 'start.mjs'), '--home', home, '--local', '--no-browser', '--port', '0'],
    { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  let errors = '';
  const output = createInterface({ input: child.stdout }).on('line', line => lines.push(line));
  child.stderr.setEncoding('utf8').on('data', text => { errors += text; });
  const closed = once(child, 'close').then(([code]) => code);
  onTestFinished(async () => { child.stdin.destroy(); await closed; });
  return {
    child, lines, closed, errors: () => errors,
    async origin() {
      const signal = AbortSignal.timeout(60_000);
      while (!lines.at(-1)?.includes('Ctrl+C')) await once(output, 'line', { signal });
      expect(lines.at(-1)).toContain('Ctrl+C');
      return lines[0].match(/^Стол запущен\. Адрес сервера без прав мастера (http:\/\/127\.0\.0\.1:\d+)$/)[1];
    },
  };
}

it('сторожа убили: стол закрылся сам, следующий запуск продолжает ту же игру; вторая программа на папке — отказ', async () => {
  const home = folder();
  const first = program(home);
  const gm = await master(await first.origin(), home);
  const closed = !gm.view.curtain;
  await gm.send({ type: 'curtain', closed });
  const double = program(home);
  expect(await double.closed).toBe(1);
  expect(double.errors()).toContain('Стол уже запущен');
  first.child.kill('SIGKILL');
  // It opens only after the first table has closed: they share a lock.
  const second = program(home);
  const again = await master(await second.origin(), home);
  expect(!!again.view.curtain).toBe(closed);
  again.close();
  second.child.stdin.end();
  expect(await second.closed).toBe(0);
  expect(second.lines.at(-1)).toBe('Стол остановлен.');
  expect(second.errors()).toBe('');
}, 240_000);
