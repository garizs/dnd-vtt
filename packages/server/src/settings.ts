import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { Settings } from './desk.ts';
import { defaultLimit } from './point-store.ts';

/** What the GM sets about the saves of all campaigns, and what is wrong with the file now. */
export type { Settings };
const gigabyte = 1024 ** 3, mostGone = 200;
const failure = 'Настройки сохранений не записались. Проверьте место и доступ к папке с кампанией.';
const broken = 'Настройки сохранений не прочитались, взяты обычные: предел 5 ГБ, вторая папка не выбрана. Проверьте их в «Где хранятся».';
const shape = z.object({
  table: z.string().regex(/^[0-9a-f]{16}$/),
  limit: z.number().min(gigabyte).max(1000 * gigabyte),
  second: z.string().min(1).max(1024).nullable().optional(),
  gone: z.array(z.string().regex(/^[0-9a-f]{64}$/)).default([]),
});

const place = (main: string) => join(dirname(main), 'saves.json');
/** Nothing is written, for whoever works while the table is down. spoilt: the file is there and cannot be read. */
export function lookSettings(main: string): { known?: z.infer<typeof shape>; spoilt: boolean } {
  try { return { known: shape.parse(JSON.parse(readFileSync(place(main), 'utf8'))), spoilt: false }; }
  catch (error) { return { spoilt: (error as NodeJS.ErrnoException).code !== 'ENOENT' }; }
}

/** saves.json beside the first database. An unreadable one is put aside by settle(), and the table opens as usual. Until then nothing
 * is written: the table may not open at all, and the page in its place has to know that the second folder is not known. */
export function openSettings(main: string): { settings: Settings & { warning?: string }; settle(): void } {
  const memory = main === ':memory:', path = place(main), { known, spoilt } = memory ? { spoilt: false } : lookSettings(main);
  const settings: Settings & { warning?: string } = {
    table: known?.table ?? randomBytes(8).toString('hex'), limit: known?.limit ?? defaultLimit, second: known?.second, gone: known?.gone ?? [],
    save() {
      if (memory) return;
      const { table, limit, second } = settings, gone = settings.gone = settings.gone.slice(-mostGone), draft = path + '.partial';
      try {
        writeFileSync(draft, JSON.stringify({ table, limit, second, gone }), { flush: true });
        renameSync(draft, path);
        settings.warning = undefined;
      } catch {
        try { rmSync(draft, { force: true }); } catch { /* The disk has gone altogether. */ }
        return failure;
      }
    },
  };
  return { settings, settle() {
    if (known) return;
    if (spoilt) try { renameSync(path, path + '.broken'); } catch { /* Then save() tells that the file cannot be written. */ }
    settings.warning = settings.save() ?? (spoilt ? broken : undefined);
  } };
}
export function readSettings(main: string): Settings & { warning?: string } {
  const { settings, settle } = openSettings(main);
  settle();
  return settings;
}
