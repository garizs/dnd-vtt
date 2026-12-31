import { sharesCell } from '@garizs/dnd-core/creature';
import { buildMob, dangerText, isMobRecipe } from '@garizs/dnd-core/mob';
import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import sharp from 'sharp';
import { z } from 'zod';
import { freeName, libraryInput, mobStart, type LibraryInput, type OwnMobItem, type StuckMob } from '@vtt/shared/table/library.ts';
import { colors } from '@vtt/shared/table/protocol.ts';
import { copyOfBook, editedPlain, fromNothing, healthOf, plainOf, reachOf, recipeOfEntry, type Start } from './mob-record.ts';
import { monsterDetails, monsterQuery, searchMonsters } from './srd/catalog.ts';

const base = '/api/table/library';
const query = z.strictObject({
  q: z.string().trim().max(480).optional(),
  kind: z.enum(['mob', 'portrait', 'handout']).optional(),
  recent: z.literal('1').optional(),
});
// SQLite's built-in case folding covers only ASCII.
const fold = (text: string) => text.normalize().toLowerCase().replaceAll('ё', 'е');
// The recipe is for the workshop alone: a list of a hundred mobs goes without it. before is the entry an earlier build has left, see mob-shelf.ts.
const summary = "id, json_remove(details, '$.recipe', '$.before') AS details, updatedAt, usedAt, preview";
const full = 'id, details, updatedAt, usedAt, image';
type Target = { Params: { id: string } };
/** The number a mob of a file had where it was saved. */
type Carried = { Querystring: { id?: string } };
const carried = z.uuid().optional();
function unpack({ details, ...rest }: Record<string, SQLOutputValue>) {
  const { before, ...known } = JSON.parse(String(details));
  // An entry of an earlier build made from the book says of whom, and how dangerous that one is.
  const book = known.kind === 'mob' && !known.cr && known.creature?.srd ? monsterDetails(known.creature.srd)?.summary : undefined;
  return { ...known, ...(book && { cr: book.cr, family: book.family, from: known.from ?? book.name, art: known.art ?? book.art }), ...rest };
}

/** An entry whole, the way it can be sent back: without what is only counted for the list. */
function opened(row: Record<string, SQLOutputValue>) {
  const { cr, family, ...item } = unpack(row);
  return item;
}

type Mob = Extract<LibraryInput, { kind: 'mob' }>;
type Kept = { details: Mob & { before?: object }; image: string | null };
/** An entry of an earlier build has only numbers and lines of attacks: this is the recipe they make. */
const startOf = (mob: Omit<Mob, 'image'>): Start => recipeOfEntry({ ...mob, image: null });
/** What is written down of a mob. With a recipe the plain numbers are counted from it, whatever the window has sent. A window that
 * knows no recipes has edited the plain ones: they are laid over the recipe the mob has. An entry of an earlier build becomes a recipe
 * with its first edit, from whichever window. A card of the book in the plain numbers means that the window is still open since then,
 * and everything of the mob is in it. */
function written(id: string, mob: Omit<Mob, 'image'>, old?: Kept) {
  const kept = old && isMobRecipe(old.details.recipe) ? old.details : undefined;
  const start = !mob.recipe && old && (!kept || mob.creature?.srd) ? startOf({ ...mob, creature: mob.creature ?? old.details.creature }) : undefined;
  const recipe = mob.recipe ?? start?.recipe ?? (kept && editedPlain(kept.recipe!, mob));
  if (!recipe) return mob;
  const { from = kept?.from ?? start?.from, art = kept?.art ?? start?.art } = mob, record = buildMob(recipe, { id, name: mob.name, ...(art && { art }) });
  // The reach follows the attacks. Another one, given by the GM in the field of an older window, stays until the attacks reach otherwise.
  const said = old && (mob.recipe ? old.details.reach : mob.reach), rule = reachOf(record);
  const own = said !== undefined && (said !== old!.details.reach || rule === reachOf(buildMob((kept ?? startOf(old!.details)).recipe!, { id, name: '' })));
  const before = kept ? kept.before : old && { ...old.details, portrait: old.image && createHash('sha256').update(old.image).digest('hex') };
  return { ...mob, recipe, ...(from && { from }), ...(art && { art }), ac: record.ac, hp: healthOf(record), speed: record.speeds.walk, reach: own ? said : rule, creature: plainOf(record),
    cr: dangerText(recipe), family: sharesCell(record) ? 'swarm' : record.type, ...(before && { before }) };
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
/** refused: what the GM reads instead of the answer of SQLite. changed: a mob is another one now, and its figures in the scenes under
 * preparation follow. It tells which of them could not. */
export function registerLibrary(app: FastifyInstance, db: DatabaseSync, gmKey: string, refused: (error: unknown) => unknown,
  changed: (id: string) => StuckMob[] = () => []): void {

  const guard = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    if (req.headers.authorization !== 'Bearer ' + gmKey) return reply.code(403).send();
  };
  const missing = (reply: FastifyReply) => reply.code(404).send({ message: 'Запись уже удалена.' });
  const stale = (reply: FastifyReply) => reply.code(409).send({ message: 'Запись изменилась. Откройте её заново.' });
  const options = { onRequest: guard,
    errorHandler: (error: unknown, _req: FastifyRequest, reply: FastifyReply) => { reply.send(refused(error)); } };
  /** The danger is counted, not written down by the GM: a mob saved before the table could count it has none or a former one.
   * Once, as the library is first opened: a table with a spoiled list of mobs must still start. */
  let counted = false;
  function countDanger() {
    if (counted) return;
    for (const { id, details } of db.prepare("SELECT id, details FROM gm_library WHERE json_extract(details, '$.kind') = 'mob'").all()) {
      const mob = JSON.parse(String(details)) as Mob & { cr?: string }, cr = isMobRecipe(mob.recipe) ? dangerText(mob.recipe) : mob.cr;
      if (cr !== mob.cr) db.prepare("UPDATE gm_library SET details=json_set(details, '$.cr', ?) WHERE id=?").run(cr!, id!);
    }
    counted = true;
  }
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
    countDanger();
    return db.prepare(`SELECT ${summary} FROM gm_library
      WHERE (? IS NULL OR json_extract(details, '$.kind') = ?) AND instr(search, ?) > 0
        AND (? IS NULL OR usedAt IS NOT NULL)
      ORDER BY ${recent ? 'usedAt' : 'updatedAt'} DESC, rowid DESC`)
      .all(kind ?? null, kind ?? null, fold(q ?? ''), recent ?? null).map(unpack);
  });
  app.get<Target>(base + '/:id', options, async (req, reply) => {
    const row = db.prepare(`SELECT ${full} FROM gm_library WHERE id=?`).get(req.params.id);
    return row ? opened(row) : missing(reply);
  });
  app.post<Target>(base + '/:id/use', options, async (req, reply) => {
    // Using a template changes its position in Recents without invalidating an open editor.
    const row = db.prepare(`UPDATE gm_library SET usedAt=max(?, (SELECT coalesce(max(usedAt),0)+1 FROM gm_library))
      WHERE id=? RETURNING ${full}`).get(Date.now(), req.params.id);
    return row ? opened(row) : missing(reply);
  });

  /** was: the number the mob had on the table it came from. The figures of a campaign brought along remember it. */
  async function save(req: FastifyRequest, reply: FastifyReply, id?: string, was?: string) {
    // The plain numbers beside a recipe are counted anew below. What an earlier build has put there must not keep the mob from being saved.
    const { creature, ...sent } = Object(req.body) as Record<string, unknown>, input = libraryInput.safeParse(sent.recipe || !creature ? sent : req.body);
    if (!input.success) return reply.code(400).send({ message: input.error.issues.some(({ path }) => path[0] === 'recipe')
      ? 'Моб повреждён: стол не понимает его защиты, особенности или действия. Ничего не сохранено.' : 'Проверьте имя, заметку и параметры карточки.' });
    const { image, ...plain } = input.data, preview = await thumbnail(input.data).catch(() => undefined);
    if (preview === undefined) return reply.code(400).send({ message: 'Не удалось прочитать JPEG.' });
    // Nothing is awaited from here on: a free number stays free. A taken one is of another entry, or of this very mob edited since.
    const back = was && plain.kind === 'mob' && !db.prepare('SELECT 1 FROM gm_library WHERE id=?').get(was) ? was : undefined, own = id ?? back ?? randomUUID();
    const past = id ? db.prepare('SELECT details, image FROM gm_library WHERE id=? AND updatedAt=?').get(id, req.headers['if-match'] ?? '') : undefined;
    if (id && !past) return db.prepare('SELECT 1 FROM gm_library WHERE id=?').get(id) ? stale(reply) : missing(reply);
    const details = plain.kind === 'mob' ? written(own, plain, past && { details: JSON.parse(String(past.details)), image: past.image as string | null }) : plain;
    const values = [JSON.stringify(details), fold(details.name + '\n' + details.note), preview, image, Date.now()];
    const row = id
      ? db.prepare(`UPDATE gm_library SET details=?, search=?, preview=?, image=?, updatedAt=max(?, updatedAt+1)
          WHERE id=? AND updatedAt=? RETURNING ${summary}`).get(...values, id, req.headers['if-match'] ?? '')
      : db.prepare(`INSERT INTO gm_library (details, search, preview, image, updatedAt, id)
          VALUES (?, ?, ?, ?, ?, ?) RETURNING ${summary}`).get(...values, own);
    if (!row) return stale(reply);
    const stuck = (id || back) && plain.kind === 'mob' ? changed(own) : [];
    return { ...unpack(row), ...(stuck.length && { stuck }) };
  }
  /** An entry as the workshop edits it. An earlier build has saved only numbers and lines of attacks: they become a recipe here,
   * and it is written down with the first edit. */
  function mobOf(id: string) {
    const row = db.prepare(`SELECT ${full} FROM gm_library WHERE id=? AND json_extract(details, '$.kind') = 'mob'`).get(id);
    if (!row) return;
    const mob = opened(row) as OwnMobItem;
    if (isMobRecipe(mob.recipe)) return mob;
    const { recipe, from, art } = startOf(mob);
    return { ...mob, recipe, ...(from && { from }), ...(art && { art }) };
  }
  app.get<Target>(base + '/mobs/:id', options, async (req, reply) => mobOf(req.params.id) ?? missing(reply));
  app.post(base + '/mobs', options, async (req, reply) => {
    const start = mobStart.safeParse(req.body);
    if (!start.success) return reply.code(400).send({ message: 'Проверьте, с кого сделать моба.' });
    const who = start.data, own = 'own' in who ? mobOf(who.own) : undefined;
    const made: Start & Partial<Pick<Mob, 'note' | 'image' | 'color'>> | undefined = 'book' in who ? copyOfBook(who.book) : 'own' in who ? own : fromNothing();
    if (!made) return missing(reply);
    const names = db.prepare("SELECT json_extract(details, '$.name') AS name FROM gm_library WHERE json_extract(details, '$.kind') = 'mob'").all().map(row => String(row.name));
    const { recipe, from, art, note = '', image = null, color = colors[4] } = made, id = randomUUID();
    const preview = own ? db.prepare('SELECT preview FROM gm_library WHERE id=?').get(own.id)!.preview! : null;
    const details = { ...written(id, { kind: 'mob', name: freeName(made.name, new Set(names)), note, color, recipe, ...(from && { from }), ...(art && { art }), speed: 0, reach: 0, hp: null, ac: null }), ...(own && { reach: own.reach }) };
    db.prepare('INSERT INTO gm_library (details, search, preview, image, updatedAt, id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(JSON.stringify(details), fold(details.name + '\n' + details.note), preview, image, Date.now(), id);
    return mobOf(id);
  });
  const upload = { ...options, bodyLimit: 3_510_000 };
  app.post<Carried>(base, upload, async (req, reply) => {
    const was = carried.safeParse(req.query.id);
    return was.success ? save(req, reply, undefined, was.data) : reply.code(400).send({ message: 'Проверьте имя, заметку и параметры карточки.' });
  });
  app.put<Target>(base + '/:id', upload, async (req, reply) => save(req, reply, req.params.id));
  app.delete<Target>(base + '/:id', options, async (req, reply) => {
    const result = db.prepare('DELETE FROM gm_library WHERE id=? AND updatedAt=?')
      .run(req.params.id, req.headers['if-match'] ?? '');
    return result.changes ? reply.code(204).send() : stale(reply);
  });
}
