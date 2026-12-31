import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { listenForCommands } from './console.mjs';

function prompt() {
  const input = new PassThrough();
  const signals = new EventEmitter();
  const open = vi.fn(), stop = vi.fn(), print = vi.fn();
  const lines = listenForCommands(open, stop, input, signals, print);
  return { input, signals, open, stop, print, lines };
}

it('пустая строка, пробелы и неизвестные команды не прерывают игру', async () => {
  const { input, open, stop, print, lines } = prompt();
  input.write('\r\n    \r\nневерный ввод\r\nM\r\n\r\nм\n  Ь  \n');
  expect(stop).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledTimes(3);
  expect(print).toHaveBeenCalledTimes(1);
  expect(print.mock.calls[0][0]).toContain('Ctrl+C');
  expect(print.mock.calls[0][0]).not.toContain('неверный ввод');
  const closed = once(lines, 'close');
  input.end();
  await closed;
  expect(stop).toHaveBeenCalledTimes(1);
});

it.each(['SIGINT', 'SIGTERM', 'SIGHUP', 'readline'])('штатное завершение ровно один раз · %s', event => {
  const { input, signals, open, stop, lines } = prompt();
  if (event === 'readline') lines.emit('SIGINT');
  else signals.emit(event);
  signals.emit('SIGINT');
  input.end('M\n');
  expect(open).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(signals.listenerCount('SIGINT')).toBe(0);
  expect(signals.listenerCount('SIGTERM')).toBe(0);
  expect(signals.listenerCount('SIGHUP')).toBe(0);
});
