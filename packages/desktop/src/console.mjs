import { createInterface } from 'node:readline';

// Closing an automation pipe is EOF. Pressing Enter in the console is only a line.
export function listenForCommands(reopen, done, input = process.stdin, signals = process, print = console.log) {
  const lines = createInterface({ input });
  const stop = () => lines.close();
  signals.on('SIGINT', stop);
  signals.on('SIGTERM', stop);
  // The window was closed. Windows gives a few seconds after this signal.
  signals.on('SIGHUP', stop);
  lines.on('SIGINT', stop);
  lines.once('close', () => {
    input.unref?.();
    signals.off('SIGINT', stop);
    signals.off('SIGTERM', stop);
    signals.off('SIGHUP', stop);
    done();
  });
  lines.on('line', line => {
    const command = line.trim();
    if (/^[mмь]$/iu.test(command)) reopen();
    else if (command) print('Неизвестная команда. M и Enter — открыть стол. Ctrl+C — сохранить и остановить.');
  });
  return lines;
}
