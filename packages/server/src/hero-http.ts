import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { maxTextKeys, textKey } from '@vtt/shared/table/hero.ts';
import type { Binding } from './fields.ts';
import { isBooks, maxBooks, type HeroStore } from './hero-store.ts';
import { currentScene, type Campaign } from './locations.ts';
import { unpack } from './saved-hero.ts';
import { holds, seatOf } from './seats.ts';
import { restMarks } from './rest.ts';
import { heroFile } from './session-results.ts';

/* The phone of a hero reads and writes the own texts and books here: under the curtain, during a picture and in
 * the turn of another as well. Nobody else has a path to them, the GM neither:
 * the file he can save of a hero comes without them. No answer and no line of the server's
 * log repeats what the player has written. */

/** Whose numbers these are. The first campaign has the same name on every computer, hence the hero beside it. */
export const rootOf = (campaign: string, hero: string): string => campaign + '/' + hero;

const count = z.int().nonnegative();
const texts = z.strictObject({ set: z.record(textKey, z.strictObject({ text: z.string(), n: count }))
  .refine(set => Object.keys(set).length <= maxTextKeys) });
const books = z.strictObject({ data: z.string() });
const invalid = { message: 'Стол не понял запрос. Обновите страницу.' };
const tooLong = { message: 'Записи не помещаются у стола. Сократите дневник или заметки к вещам.' };
const tooBig = { message: 'Книги героя слишком большие для стола.' };
const noFile = { message: 'У стола нет листа этого героя.' };
const notSaved = { message: 'Стол не смог это сохранить. На компьютере мастера проверьте место на диске.' };

export function registerHeroes(app: FastifyInstance, { campaign, game, gm, elsewhere, closed, portrait, store }: {
  /** The key of the GM. */
  gm: string;
  campaign(): Campaign; game(): { id: string; name: string; epoch: string }; elsewhere(key: string): boolean;
  /** The key of the GM or of a TV. */
  closed(key: string): boolean;
  portrait(hash: string): string | undefined; store: HeroStore;
}): void {
  type Place = { id: string; hero: string; binding: Binding; root: string; epoch: string };
  /** The hero whose phone asks. undefined: the refusal has been sent. */
  function place(req: FastifyRequest, reply: FastifyReply): Place | undefined {
    const refuse = (code: number, body?: object) => void reply.code(code).send(body);
    const key = /^Bearer ([0-9a-f]{48})$/.exec(req.headers.authorization ?? '')?.[1];
    if (!key) return refuse(401);
    if (closed(key)) return refuse(403);
    const now = campaign(), id = seatOf(now, key);
    if (!id) return elsewhere(key) ? refuse(409, { other: true }) : refuse(401);
    if (!holds(now, id, key)) return refuse(409, { taken: true });
    // A hero without a sheet, or one the GM has taken back while the phone kept its key.
    const binding = now.sheets?.[id];
    if (!binding) return refuse(404);
    const { id: name, epoch } = game(), root = rootOf(name, id);
    // The key also fits a separate campaign made from a save of this one. The diary of one must not end up in the other.
    if (req.method === 'PUT' && req.headers['x-hero-root'] !== root + ' ' + epoch) return refuse(409, { other: true });
    return { id, hero: binding.profile.characterId, binding, root, epoch };
  }
  const path = '/api/table/hero';
  const common = {
    async onRequest(req: FastifyRequest, reply: FastifyReply) {
      reply.header('Cache-Control', 'no-store');
      if (!place(req, reply)) return reply;
    },
    errorHandler(error: FastifyError & { errcode?: number }, req: FastifyRequest, reply: FastifyReply) {
      const { statusCode = 500, code } = error;
      if (statusCode === 413) return reply.code(413).send(req.routeOptions.url === path + '/texts' ? tooLong : tooBig);
      if (statusCode < 500) return reply.code(statusCode).send(invalid);
      // The name of the trouble is enough. Nothing that could hold a text goes to the log.
      console.error('Запрос листа не выполнен:', code ?? error.name, error.errcode ?? '');
      return reply.code(503).send(notSaved);
    },
  };
  /** Everything after the first look is one synchronous step: while the body was on its way, the GM may have opened another campaign. */
  function handle<T>(run: (at: Place, req: FastifyRequest, reply: FastifyReply) => T) {
    return async (req: FastifyRequest, reply: FastifyReply) => {
      const at = place(req, reply);
      return at ? run(at, req, reply) : reply;
    };
  }
  const bad = (reply: FastifyReply) => reply.code(400).send(invalid);

  app.get(path, common, handle((at, req, reply) => {
    const { id, hero, binding: { n = 0, saved }, root, epoch } = at;
    if (!saved) return reply.code(404).send();
    const known = (req.query as { books?: unknown }).books;
    const data = saved.books && saved.books !== known ? store.books(saved.books) : undefined;
    const picture = currentScene(campaign()).tokens.find(t => t.id === id)?.portrait;
    return {
      root, epoch, campaign: game().name, n, from: saved.exportedAt, character: unpack(saved.character),
      books: saved.books && saved.books === known ? 'same' : data === undefined ? undefined : { hash: saved.books, data },
      portrait: picture ? portrait(picture) : undefined, texts: store.texts(hero),
    };
  }));
  // The only path of the GM here: a hero as a file, without the records of his player.
  app.get(path + '/file', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (req.headers.authorization !== 'Bearer ' + gm) return reply.code(401).send();
    const { id } = req.query as { id?: unknown }, now = campaign();
    const file = typeof id === 'string' ? heroFile(now, id, { books: store.books, portrait, rests: restMarks(now, id) }) : undefined;
    return file ?? reply.code(404).send(noFile);
  });
  app.get(path + '/texts', common, handle(({ hero, root, epoch }) => ({ root, epoch, texts: store.texts(hero) })));
  app.get(path + '/texts/past', common, handle(({ hero }, req, reply) => {
    const key = textKey.safeParse((req.query as { key?: unknown }).key);
    return key.success ? { days: store.past(hero, key.data) } : bad(reply);
  }));
  app.put(path + '/texts', { ...common, bodyLimit: 2 * 1024 * 1024 }, handle(({ hero }, req, reply) => {
    const body = texts.safeParse(req.body);
    if (!body.success) return bad(reply);
    const result = store.write(hero, body.data.set);
    if (result === 'full') return reply.code(413).send(tooLong);
    const { texts: saved, stale } = result;
    return Object.keys(stale).length ? reply.code(409).send({ texts: stale, saved }) : { texts: saved };
  }));
  app.put(path + '/books', { ...common, bodyLimit: 2 * maxBooks }, handle((_at, req, reply) => {
    const body = books.safeParse(req.body);
    if (!body.success) return bad(reply);
    if (Buffer.byteLength(body.data.data) > maxBooks) return reply.code(413).send(tooBig);
    return isBooks(body.data.data) ? { hash: store.addBooks(body.data.data) } : bad(reply);
  }));
}
