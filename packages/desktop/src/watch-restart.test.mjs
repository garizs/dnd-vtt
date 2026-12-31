import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { folder, gmKey, master, real } from './watch-fixture.mjs';

/** The GM is answered a moment before the table notes that the act is over. A kill in between counts against the act, and the third
 * one alike would be skipped (running.ts). Here nobody is to blame, so the note comes first: the first line of the file is blank. */
const settled = home => vi.waitFor(() => {
  const notes = readdirSync(home).filter(name => name.endsWith('.running'));
  expect(notes).not.toHaveLength(0);
  for (const name of notes) expect(readFileSync(join(home, name), 'utf8').split('\n')[0].trim()).toBe('');
}, { timeout: 20_000, interval: 10 });

it('настоящий стол убит пять раз: тот же адрес, тот же ключ, подтверждённое на месте', async () => {
  const home = folder();
  const { watch, lines, children, told, notices } = real(home);
  const { origin } = await watch.open(0);
  expect(told).toEqual(['long', 'checked', 'idle', 'ready']);
  const key = gmKey(home);
  let gm = await master(origin, home), closed = !!gm.view.curtain;
  for (let i = 1; i <= 5; i++) {
    closed = !closed;
    expect(!!(await gm.send({ type: 'curtain', closed })).curtain).toBe(closed);
    await settled(home);
    const returned = once(notices, 'Стол снова работает.', { signal: AbortSignal.timeout(60_000) });
    children.at(-1).kill('SIGKILL');
    await returned;
    expect(lines.filter(line => line === 'Стол снова работает.')).toHaveLength(i);
    expect((await fetch(origin + '/api/health')).status).toBe(200);
    gm = await master(origin, home);
    expect(!!gm.view.curtain).toBe(closed);
  }
  gm.close();
  expect(gmKey(home)).toBe(key);
  expect(new URL(await watch.link()).origin).toBe(origin);
  await watch.stop();
  expect(children.at(-1).exitCode).toBe(0);
}, 240_000);
