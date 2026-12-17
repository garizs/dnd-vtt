import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

// Only the new isolated profile is disposable. Never delete build outputs, logs
// or screenshots outside it. Retain failures for inspection.
export function scratch(parent, prefix) {
  const dir = resolve(process.env.DND_VTT_SCRATCH || parent);
  mkdirSync(dir, { recursive: true });
  const root = realpathSync(dir);
  if (basename(prefix) !== prefix || !prefix) throw Error('Недопустимое имя временного профиля.');
  const path = mkdtempSync(join(root, prefix));
  const identity = lstatSync(path, { bigint: true });
  process.once('exit', code => {
    if (code || process.env.DND_VTT_KEEP_PROFILE === '1') return;
    try {
      const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
      if (!current) return;
      if (!current.isDirectory() || current.isSymbolicLink() || current.ino !== identity.ino ||
          current.dev !== identity.dev || dirname(realpathSync(path)) !== root || realpathSync(path) !== path) {
        throw Error('Изменился путь или владелец каталога.');
      }
      rmSync(path, { recursive: true, maxRetries: 3, retryDelay: 200 });
    } catch (error) {
      console.warn('Не удалось убрать временный профиль', path, error.message);
    }
  });
  return path;
}
