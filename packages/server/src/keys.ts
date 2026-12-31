import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { z } from 'zod';

/* What opens the table: the key of the GM, the address in the QR, and the TV key and the code of each campaign.
 * They outlive the program, so they are on the disk. A database would carry them into every copy and archive,
 * therefore they have a file of their own beside it, and no copy takes that file. */

/** The way into one campaign. */
export type Door = { display: string; code: string };
export type Keys = {
  readonly gm: string;
  /** The network chosen by the GM. It may be gone by now. */
  readonly address: string | undefined;
  /** A campaign without a door gets one. No two campaigns share a code. */
  door(campaign: string): Door;
  /** The campaign with this TV key or code. */
  owner(value: string): string | undefined;
  choose(address: string): void;
};

const key = z.string().regex(/^[0-9a-f]{48}$/);
const stored = z.object({
  v: z.literal(1), gm: key, address: z.string().min(1).max(200).optional(),
  campaigns: z.record(z.string(), z.object({ display: key, code: z.string().regex(/^\d{4}$/) })),
});
const secret = () => randomBytes(24).toString('hex');

/** db is the file with the list of campaigns. Nothing here stops the table: without the file it works from memory. */
export function openKeys(db: string): Keys {
  const file = db === ':memory:' ? undefined : db + '.keys.json';
  let saved: z.infer<typeof stored> | undefined;
  if (file && existsSync(file)) {
    try { saved = stored.parse(JSON.parse(readFileSync(file, 'utf8'))); }
    catch { console.error('Не удалось прочитать ключи стола. Созданы новые, откройте окно мастера и ТВ заново.', file); }
  }
  const gm = saved?.gm ?? secret(), doors = new Map<string, Door>(Object.entries(saved?.campaigns ?? {}));
  let address = saved?.address;

  function save() {
    if (!file) return;
    const next = file + '.tmp';
    try {
      // The mode is only given to a new file.
      rmSync(next, { force: true });
      writeFileSync(next, JSON.stringify({ v: 1, gm, address, campaigns: Object.fromEntries(doors) } satisfies typeof saved),
        { mode: 0o600, flush: true });
      renameSync(next, file);
    } catch {
      console.error('Не удалось сохранить ключи стола. После перезапуска откройте окно мастера и ТВ заново.', file);
      try { rmSync(next, { force: true }); } catch { /* The next save tries again. */ }
    }
  }
  function owner(value: string) {
    for (const [id, { display, code }] of doors) if (value === display || value === code) return id;
    return undefined;
  }
  if (!saved) save();
  return {
    gm, owner,
    get address() { return address; },
    door(campaign) {
      const known = doors.get(campaign);
      if (known) return known;
      let code: string;
      do { code = String(randomInt(10000)).padStart(4, '0'); } while (owner(code));
      const door = { display: secret(), code };
      doors.set(campaign, door);
      save();
      return door;
    },
    choose(next) {
      if (next === address) return;
      address = next;
      save();
    },
  };
}
