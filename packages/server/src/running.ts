import { closeSync, constants, openSync, readSync, writeSync } from 'node:fs';

const cell = 1024, remembered = 8;
const forgetAfter = 10 * 60_000;

type Begun = { key: string; what: string; at: number };
type Fallen = Begun & { times: number };

/** One record is one line of the file, padded with spaces. A name may be long, and a letter takes several bytes. */
function line(record?: Begun): Buffer {
  let text = record ? JSON.stringify(record) : '';
  for (let what = [...record?.what ?? '']; Buffer.byteLength(text) >= cell && what.length;) {
    what = what.slice(0, Math.floor(what.length * .9));
    text = JSON.stringify({ ...record, what: what.join('') });
  }
  const buffer = Buffer.alloc(cell, ' ');
  // The key is made by the program and always fits.
  buffer.write(text, 0, cell - 1);
  buffer.write('\n', cell - 1);
  return buffer;
}

/** The file may be anything: an older program, a disk that has lost its end, somebody else's work. */
function parse(text: string): Partial<Fallen> & Begun | undefined {
  try {
    const { key, what, at, times } = JSON.parse(text);
    if (typeof key === 'string' && typeof what === 'string' && Number.isFinite(at)) return { key, what, at, times };
  } catch { /* an empty line */ }
}

/** Remembers which command or link has been running when the table fell, in a file beside the database. The same one
 * twice, and the third time it is skipped. file: none for a database in memory, nothing is remembered there.
 * Every command passes here, so nothing is read after the start and nothing waits for the disk: the system keeps
 * what a dead process has written, and a power cut is not the fault of the command. */
export function createRunning(file?: string, now: () => number = Date.now, failed: (error: unknown) => void = () => {}): {
  /** Before anything is counted. key: the same for a repeat of the same command. what: how the GM reads it, «Мира · Заклинание». */
  begin(key: string, what: string): 'skipped' | undefined;
  /** Everybody has been shown the result. Without begin it does nothing. */
  end(): void;
  /** The last one skipped since the start. */
  readonly skipped?: { what: string; at: number };
  close(): void;
} {
  let fd: number | undefined;
  let current: string | undefined, skipped: { what: string; at: number } | undefined;
  let fallen: Fallen[] = [];
  // The time of work, not of the calendar: the game may go on in a week.
  const started = performance.now();

  /** Without the file the game goes on, only nothing new is remembered. */
  function tryFile(work: () => void) {
    try { work(); }
    catch (error) {
      failed(error);
      close();
    }
  }
  function close() {
    if (fd === undefined) return;
    const open = fd;
    fd = undefined;
    try { closeSync(open); } catch (error) { failed(error); }
  }
  function write(data: Buffer) {
    if (fd === undefined) return;
    const open = fd;
    tryFile(() => { writeSync(open, data, 0, data.length, 0); });
  }
  /** The first line and all the others at once. */
  const writeAll = () => write(Buffer.concat([line(), ...Array.from({ length: remembered }, (_, i) => line(fallen[i]))]));

  if (file !== undefined) tryFile(() => {
    fd = openSync(file, constants.O_RDWR | constants.O_CREAT);
    const buffer = Buffer.alloc(cell * (remembered + 1)), size = readSync(fd, buffer, 0, buffer.length, 0);
    if (!size) return writeAll();
    const [last, ...before] = Array.from({ length: remembered + 1 }, (_, i) => parse(buffer.toString('utf8', i * cell, (i + 1) * cell)));
    fallen = before.flatMap(one => one && Number.isInteger(one.times) && one.times! > 0 ? [one as Fallen] : []);
    if (last) {
      const { key, what, at } = last, times = (fallen.find(one => one.key === key)?.times ?? 0) + 1;
      fallen = [...fallen.filter(one => one.key !== key), { key, what, times, at }].slice(-remembered);
    }
    writeAll();
  });

  return {
    begin(key, what) {
      if (file === undefined) return;
      if (fallen.length && performance.now() - started > forgetAfter) {
        fallen = [];
        writeAll();
      }
      current = undefined;
      if (fallen.some(one => one.key === key && one.times >= 2)) {
        skipped = { what, at: now() };
        return 'skipped';
      }
      current = key;
      write(line({ key, what, at: now() }));
    },
    end() {
      if (current === undefined) return;
      const key = current;
      current = undefined;
      // The success of another command proves nothing about the one that has brought the table down.
      if (!fallen.some(one => one.key === key)) return write(line());
      fallen = fallen.filter(one => one.key !== key);
      writeAll();
    },
    get skipped() { return skipped; },
    close,
  };
}
