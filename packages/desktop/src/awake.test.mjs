import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { createAwake } from './awake.mjs';

/** Помощник понарошку: что запустили, что ему написали, закрыт ли ввод. */
function setup(platform) {
  const children = [], lines = [];
  const run = vi.fn(() => {
    const stdin = Object.assign(new EventEmitter(), { write: vi.fn(), end: vi.fn() });
    const child = Object.assign(new EventEmitter(), { stdin, unref: vi.fn() });
    children.push(child);
    return child;
  });
  return { awake: createAwake(run, platform, line => lines.push(line)), run, children, lines };
}
const failure = 'Не удалось удержать компьютер от сна. Отключите сон в настройках';

it.each([
  ['win32', 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-']],
  ['linux', 'systemd-inhibit', ['--what=idle:sleep', '--who=Стол', '--why=Идёт игра', 'cat']],
  ['darwin', 'caffeinate', ['-di', 'cat']],
])('%s: один помощник на всю игру, конец игры закрывает его ввод', (platform, command, args) => {
  const { awake, run, children, lines } = setup(platform);
  awake.set(false);
  expect(run).not.toHaveBeenCalled();
  awake.set(true);
  awake.set(true);
  expect(run).toHaveBeenCalledExactlyOnceWith(command, args,
    { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, detached: platform !== 'win32' });
  const [first] = children;
  const script = first.stdin.write.mock.calls.map(([text]) => text).join('');
  if (platform === 'win32') {
    expect(script).toContain('SetThreadExecutionState(0x80000003)');
    // Строка одна: PowerShell выполняет ввод построчно.
    expect(script.indexOf('\n')).toBe(script.length - 1);
  } else expect(script).toBe('');
  expect(first.stdin.end).not.toHaveBeenCalled();
  awake.set(false);
  expect(first.stdin.end).toHaveBeenCalledOnce();
  first.emit('exit', 0);

  awake.set(true);
  expect(run).toHaveBeenCalledTimes(2);
  awake.close();
  expect(children[1].stdin.end).toHaveBeenCalledOnce();
  // Последнее слово стола приходит и после остановки.
  awake.set(true);
  expect(run).toHaveBeenCalledTimes(2);
  expect(lines).toEqual([]);
});

it.each(['error', 'exit'])('помощник не работает (%s): одна строка, больше не пробуем', event => {
  const { awake, run, children, lines } = setup('linux');
  awake.set(true);
  children[0].emit(event, Error('ENOENT'));
  children[0].emit('exit', 1);
  awake.set(false);
  awake.set(true);
  expect(run).toHaveBeenCalledOnce();
  expect(lines).toEqual([failure]);
});

it('настоящий процесс: живёт, пока открыт ввод, а без программы — одна строка', async () => {
  const lines = [], started = [];
  const cat = (_, __, options) => {
    const child = spawn(process.execPath, ['-e', 'process.stdin.resume()'], options);
    started.push(child);
    return child;
  };
  const awake = createAwake(cat, 'linux', line => lines.push(line));
  awake.set(true);
  await once(started[0], 'spawn');
  const ended = once(started[0], 'exit');
  awake.set(false);
  expect(await ended).toEqual([0, null]);
  expect(lines).toEqual([]);
  createAwake((_, args, options) => spawn('no-such-program', args, options), 'linux', line => lines.push(line)).set(true);
  await vi.waitFor(() => expect(lines).toEqual([failure]));
});
