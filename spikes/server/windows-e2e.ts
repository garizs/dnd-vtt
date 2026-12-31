/** The program for Windows before GitHub builds it: the same files packed into one executable for Linux, and the same
 * tools/windows/browser.mjs plays with it. The EXE itself, sharp.dll and the pipe of Windows are checked only there.
 *   node run/fight.mjs 3 windows-e2e "зачем" */
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { DATA, ensureDir } from './paths.ts';

const tools = resolve(import.meta.dirname, '../../tools/windows'), out = resolve(DATA, 'windows-e2e');
rmSync(out, { recursive: true, force: true });
ensureDir(out);
const run = (...args: string[]) => {
  const { status, error } = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (error) throw error;
  if (status) process.exit(status);
};
run(resolve(tools, 'build.mjs'), '--trial', out);
run(resolve(tools, 'browser.mjs'), resolve(out, 'DndVtt-linux-x64'));
