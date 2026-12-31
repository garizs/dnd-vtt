// The program from the sources, with the same watchman as the EXE:
// node packages/desktop/src/start.mjs --home <folder> [--port N] [--local] [--no-browser]
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { lockProfile } from './lock.mjs';
import { run } from './server.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--home');
const [, folder] = at < 0 ? [] : args.splice(at, 2);
try {
  if (!folder) throw Error('Укажите папку игры: --home <папка>.');
  const home = resolve(folder);
  mkdirSync(home, { recursive: true });
  const lock = await lockProfile(home);
  try { await run(home, args); }
  finally { await lock.close(); }
} catch (error) {
  console.error(error.code === 'EADDRINUSE'
    ? 'Стол уже запущен или порт занят. В первом окне нажмите M и Enter для входа или Ctrl+C для сохранения и остановки.'
    : 'Не удалось запустить стол. ' + error.message);
  process.exitCode = 1;
}
