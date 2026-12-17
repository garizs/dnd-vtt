import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { loadCampaign } from './locations.ts';
import { backgroundPoint, pointList } from './point-store.ts';

// Leave a minute for writing and checking the point on a busy table.
export const copyInterval = 4 * 60_000;
const failure = 'Не удалось сохранить резервную копию. Проверьте место и доступ или выберите другую папку.';
const action = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('copy') }),
  z.strictObject({ kind: z.literal('folder'), path: z.string().trim().max(1024) }),
  z.strictObject({ kind: z.literal('restore'), id: z.string().regex(/^[a-f0-9]{64}$/) }),
]);
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export function localBackupPath(path: string) {
  return isAbsolute(path) && !/^(?:\/|\\){2}|[\p{Cc}]/u.test(path)
    && (process.platform !== 'win32' || /^[a-z]:[\\/][^:]*$/i.test(path));
}

export class GamePoints {
  readonly file: string;
  readonly game: string;
  readonly config: string;
  readonly defaultFolder: string;
  readonly interval: number;
  folder: string;
  warning?: string;
  private timer?: NodeJS.Timeout;
  private task?: Promise<void>;
  private dirty = false;
  private closing = false;
  private urgent = false;

  constructor(file: string, game: string, interval = copyInterval) {
    this.file = file;
    this.game = game;
    this.interval = interval;
    this.config = file + '.points-dir';
    this.defaultFolder = join(dirname(file), 'autosaves', game);
    this.folder = this.defaultFolder;
    if (existsSync(this.config)) {
      try {
        const folder = readFileSync(this.config, 'utf8');
        if (!localBackupPath(folder) || basename(folder) !== game) throw Error();
        this.folder = folder;
      } catch { this.warning = 'Не удалось прочитать настройку. Копии сохраняются рядом с базой.'; }
    }
  }

  resume(db: DatabaseSync) {
    // A crash may precede the timer. Compare both id and content in case the
    // table was rolled back and has since reused a journal number.
    const current = db.prepare('SELECT id, snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
    if (!current) return;
    const { points, latestHash, warning } = pointList(this.folder, this.game);
    if (warning || current.id !== points[0]?.version || hash(String(current.snapshot)) !== latestHash) this.changed();
  }

  status() {
    const { points, bytes, warning } = pointList(this.folder, this.game);
    return { folder: this.folder, points, bytes, pending: this.dirty, busy: !!this.task, warning: this.warning ?? warning };
  }

  changed(action?: string) {
    this.dirty = true;
    if (action === 'finishSession') this.urgent = true;
    if (this.closing) return;
    if (this.urgent && !this.task) void this.flush();
    else if (!this.timer) {
      // Do not reset this timer on later writes.
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.flush();
      }, this.interval).unref();
    }
  }

  async flush() {
    if (this.task) await this.task;
    if (this.dirty && !this.task) await this.perform({ kind: 'copy' });
  }

  async close() {
    this.closing = true;
    clearTimeout(this.timer);
    await this.flush();
    if (this.dirty && this.warning) console.error(this.warning, this.folder);
  }

  async perform(command: z.infer<typeof action>) {
    if (this.task) return { message: 'Дождитесь завершения копирования.' };
    let restored: string | undefined;
    let message: string | undefined;
    const { file, game } = this;
    const run = async () => {
      if (command.kind === 'restore') {
        const empty = { ...loadCampaign(), name: 'Пустая кампания', curtain: true, open: false };
        empty.scenes[0]!.tokens = [];
        const result = await backgroundPoint({ ...command, file, game, folder: this.folder, empty: JSON.stringify(empty) });
        restored = result.restored;
        message = result.warning;
        return;
      }
      let folder = this.folder;
      if (command.kind === 'folder') {
        // The caller supplies a local parent, never a manifest path, file
        // name or relative traversal. Isolate profiles using the same disk.
        if (command.path && !localBackupPath(command.path)) {
          message = 'Укажите полный путь к папке на этом компьютере.';
          return;
        }
        folder = command.path
          ? join(resolve(command.path), 'DndVtt-автокопии', hash(resolve(file)).slice(0, 16), game)
          : this.defaultFolder;
      }
      this.dirty = this.urgent = false;
      clearTimeout(this.timer);
      this.timer = undefined;
      const result = await backgroundPoint({ kind: 'copy', file, game, folder });
      if (result.warning) {
        this.dirty = true;
        message = this.warning = result.warning;
        return;
      }
      if (folder !== this.folder) {
        const stage = this.config + '.' + randomUUID();
        try {
          if (folder === this.defaultFolder) {
            if (existsSync(this.config)) unlinkSync(this.config);
          } else {
            writeFileSync(stage, folder, { flag: 'wx', flush: true });
            renameSync(stage, this.config);
          }
        } catch {
          if (existsSync(stage)) unlinkSync(stage);
          message = 'Копия готова. Не удалось запомнить папку для следующего запуска. Освободите место на диске стола.';
        }
        this.folder = folder;
      }
      this.warning = message;
    };
    this.task = run().catch(() => {
      if (command.kind !== 'restore') this.dirty = true;
      message = this.warning = failure;
    }).finally(() => {
      this.task = undefined;
      if (this.dirty && !this.closing) this.changed();
    });
    await this.task;
    return { message, restored };
  }
}

export function registerPoints(app: FastifyInstance, path: string,
  guard: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>, active: () => GamePoints | undefined) {
  app.route({
    method: ['GET', 'POST'], url: path, onRequest: guard, bodyLimit: 4096,
    handler: async (req, reply) => {
      // Even a leaked master credential must not permit filesystem operations
      // from another computer. The real launcher always uses IPv4 loopback.
      if (req.ip !== '127.0.0.1') return reply.code(403).send();
      await guard(req, reply);
      if (reply.sent) return;
      const points = active();
      if (!points) return reply.code(409).send({ message: 'Откройте кампанию с сохранением на диск.' });
      if (req.method === 'GET') return points.status();
      const cmd = action.safeParse(req.body);
      if (!cmd.success) return reply.code(400).send({ message: 'Проверьте папку и выбранную копию.' });
      const result = await points.perform(cmd.data);
      if (result.message) return reply.code(409).send({ message: result.message });
      return { ...points.status(), restored: result.restored };
    },
  });
}
