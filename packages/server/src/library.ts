import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import sharp from 'sharp';
import { z } from 'zod';
import { libraryInput, type LibraryInput } from '@vtt/shared/table/library.ts';
import { monsterDetails, monsterQuery, searchMonsters } from './srd/catalog.ts';

const base = '/api/table/library';
const query = z.strictObject({
  q: z.string().trim().max(480).optional(),
  kind: z.enum(['mob', 'portrait', 'handout']).optional(),
  recent: z.literal('1').optional(),
});
// SQLite's built-in case folding covers only ASCII.
const fold = (text: string) => text.normalize().toLowerCase().replaceAll('ё', 'е');
const summary = 'id, details, updatedAt, usedAt, preview';
const full = 'id, details, updatedAt, usedAt, image';
type Target = { Params: { id: string } };
function unpack({ details, ...rest }: Record<string, SQLOutputValue>) {
  return { ...JSON.parse(String(details)), ...rest };
}

async function thumbnail({ kind, image }: LibraryInput) {
  if (!image) return null;
  const encoded = image.slice('data:image/jpeg;base64,'.length);
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) throw Error();
  const side = kind === 'handout' ? 1920 : 256;
  const source = sharp(bytes, { limitInputPixels: side ** 2 });
  const info = await source.metadata();
  if (info.format !== 'jpeg' || info.width > side || info.height > side) throw Error();
  const preview = await source.autoOrient().resize(80, 80, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 74 }).toBuffer();
  return 'data:image/webp;base64,' + preview.toString('base64');
}

// This table lives in the catalogue DB. Never join it to a campaign's images
// or journal: only an explicit placement or presentation creates a game copy.
export function registerLibrary(app: FastifyInstance, db: DatabaseSync, gmKey: string): void {
  db.exec(`CREATE TABLE IF NOT EXISTS gm_library (
    id TEXT PRIMARY KEY, details TEXT NOT NULL, search TEXT NOT NULL,
    updatedAt INTEGER NOT NULL, usedAt INTEGER, preview TEXT, image TEXT
  )`);
  const guard = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    if (req.headers.authorization !== 'Bearer ' + gmKey) return reply.code(403).send();
  };
  const missing = (reply: FastifyReply) => reply.code(404).send({ message: 'Запись уже удалена.' });
  const stale = (reply: FastifyReply) => reply.code(409).send({ message: 'Запись изменилась. Откройте её заново.' });
  const options = { onRequest: guard };
  // Read-only catalogue. Only the chosen template enters a campaign snapshot.
  const srd = base + '/srd/monsters';
  app.get(srd, options, async (req, reply) => {
    const filter = monsterQuery.safeParse(req.query);
    if (!filter.success) return reply.code(400).send({ message: 'Проверьте запрос к бестиарию.' });
    return searchMonsters(filter.data.q);
  });
  app.get<Target>(srd + '/:id', options, async (req, reply) => monsterDetails(req.params.id) ?? missing(reply));
  app.get(base, options, async (req, reply) => {
    const filter = query.safeParse(req.query);
    if (!filter.success) return reply.code(400).send({ message: 'Проверьте параметры поиска.' });
    const { q, kind, recent } = filter.data;
    return db.prepare(`SELECT ${summary} FROM gm_library
      WHERE (? IS NULL OR json_extract(details, '$.kind') = ?) AND instr(search, ?) > 0
        AND (? IS NULL OR usedAt IS NOT NULL)
      ORDER BY ${recent ? 'usedAt' : 'updatedAt'} DESC, rowid DESC`)
      .all(kind ?? null, kind ?? null, fold(q ?? ''), recent ?? null).map(unpack);
  });
  app.get<Target>(base + '/:id', options, async (req, reply) => {
    const row = db.prepare(`SELECT ${full} FROM gm_library WHERE id=?`).get(req.params.id);
    return row ? unpack(row) : missing(reply);
  });
  app.post<Target>(base + '/:id/use', options, async (req, reply) => {
    // Using a template changes its position in Recents without invalidating an open editor.
    const row = db.prepare(`UPDATE gm_library SET usedAt=max(?, (SELECT coalesce(max(usedAt),0)+1 FROM gm_library))
      WHERE id=? RETURNING ${full}`).get(Date.now(), req.params.id);
    return row ? unpack(row) : missing(reply);
  });

  async function save(req: FastifyRequest, reply: FastifyReply, id?: string) {
    const input = libraryInput.safeParse(req.body);
    if (!input.success) return reply.code(400).send({ message: 'Проверьте имя, заметку и параметры карточки.' });
    const { image, ...details } = input.data;
    const preview = await thumbnail(input.data).catch(() => undefined);
    if (preview === undefined) return reply.code(400).send({ message: 'Не удалось прочитать JPEG.' });
    const values = [JSON.stringify(details), fold(details.name + '\n' + details.note), preview, image, Date.now()];
    const row = id
      ? db.prepare(`UPDATE gm_library SET details=?, search=?, preview=?, image=?, updatedAt=max(?, updatedAt+1)
          WHERE id=? AND updatedAt=? RETURNING ${summary}`).get(...values, id, req.headers['if-match'] ?? '')
      : db.prepare(`INSERT INTO gm_library (details, search, preview, image, updatedAt, id)
          VALUES (?, ?, ?, ?, ?, ?) RETURNING ${summary}`).get(...values, randomUUID());
    return row ? unpack(row) : stale(reply);
  }
  const upload = { ...options, bodyLimit: 3_510_000 };
  app.post(base, upload, async (req, reply) => save(req, reply));
  app.put<Target>(base + '/:id', upload, async (req, reply) => save(req, reply, req.params.id));
  app.delete<Target>(base + '/:id', options, async (req, reply) => {
    const result = db.prepare('DELETE FROM gm_library WHERE id=? AND updatedAt=?')
      .run(req.params.id, req.headers['if-match'] ?? '');
    return result.changes ? reply.code(204).send() : stale(reply);
  });
}
