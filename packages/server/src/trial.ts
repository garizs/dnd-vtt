import { freshMovement } from '@vtt/shared/table/movement-speed.ts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { canPlace, fits, span } from '@vtt/shared/table/footprint.ts';
import { startingHealth } from '@vtt/shared/table/health.ts';
import { trialPath, type TrialStart } from '@vtt/shared/table/trial.ts';
import { defaultGrid, groupOf, type Token } from '@vtt/shared/table/protocol.ts';
import { freshKeys } from './fields.ts';
import { currentScene, loadCampaign, type Campaign, type Scene } from './locations.ts';
import { dossierOf } from './mob-record.ts';
import { originOf, startHand, type OwnMob } from './mob-shelf.ts';
import { ordered, rollFor } from './queue.ts';
import { renewed } from './rest.ts';
import { beginFight } from './start.ts';
import { registerTable, type Bench } from './table.ts';

/* «Испытать»: a mob of the library fights a copy of the group on a table of its own. That table is the very same program under
 * another address, and lives in memory: nothing of it can reach the library, the campaign, its saves, the phones or the TV. */

/** How far apart they stand: one move of an ordinary creature. */
const apart = 6;

function figureOf({ face, record, ...rest }: OwnMob, side: 'enemy' | 'party', name: string): Token {
  const token: Token = {
    id: randomUUID(), kind: 'mob', x: 0, y: 0, name, color: face.color as Token['color'], hidden: false, portrait: face.portrait,
    figure: { size: record.size, side, facing: 0 } as Token['figure'], origin: originOf({ face, record, ...rest }), record,
    movement: { speed: face.speed, spent: 0 }, reach: face.reach, health: startingHealth(face.hp), stats: { ac: face.ac, note: face.note, creature: face.plain }, dossier: dossierOf(record),
  };
  startHand(token);
  return token;
}

/** The heroes who play today, rested and under new numbers: the table keeps some of them by the number of the hero. */
function copiesOf(campaign: Campaign): { token: Token; sheet?: NonNullable<Campaign['sheets']>[string] }[] {
  return groupOf(currentScene(campaign).tokens, campaign.aside).map(hero => {
    const token: Token = structuredClone(hero), { profile, revision, build } = structuredClone(campaign.sheets?.[hero.id]) ?? {};
    token.id = randomUUID();
    for (const key of freshKeys) delete token[key];
    delete token.away;
    // Nobody but the GM is here: the dice a player throws by hand would only be another question.
    delete token.dice;
    token.movement = freshMovement(hero.movement!);
    // Whatever has lowered the maximum is over, as after a long rest.
    if (profile && token.health?.max) token.health = { ...token.health, max: profile.hp.max };
    return { token, ...(profile && { sheet: { profile, revision: revision!, ...(build !== undefined && { build }) } }) };
  });
}

/** Down the column from the middle, then the columns behind it. false: there is no room on the map. */
function seat(scene: Scene, token: Token, from: number, step: 1 | -1): boolean {
  const { cols, rows } = scene.grid ?? defaultGrid, middle = Math.floor((rows - span(token)) / 2);
  for (let x = from; x >= 0 && x < cols; x += step) for (let i = 0; i < 2 * rows; i++) {
    const at = { x, y: middle + (i % 2 ? -1 : 1) * Math.ceil(i / 2) };
    if (at.y < 0 || !fits(token, scene.grid ?? defaultGrid, at) || !canPlace(scene.tokens, token, at)) continue;
    Object.assign(token, at);
    scene.tokens.push(token);
    return true;
  }
  return false;
}

/** The mob against the group, in the first round and with the first move. Without a group it meets its double. */
export function trialOf(table: Campaign, mob: OwnMob): Campaign {
  const campaign = loadCampaign(), scene = campaign.scenes[0]!, { strictness, alternating, opportunities, chaseBy, dice } = table;
  Object.assign(campaign, { name: 'Проба', qr: false }, JSON.parse(JSON.stringify({ strictness, alternating, opportunities, chaseBy, dice })));
  Object.assign(scene, { name: 'Проба', blank: true, tokens: [] });
  const { cols } = scene.grid ?? defaultGrid, group = copiesOf(table), foe = figureOf(mob, 'enemy', mob.face.name), wide = span(foe);
  const line = Math.max(1, Math.floor((cols - wide - apart) / 2));
  if (!seat(scene, foe, Math.min(cols - wide, line + apart), 1)) throw Error('Такой моб не помещается на поле пробы.');
  for (const { token, sheet } of group) {
    if (!seat(scene, token, line - span(token) + 1, -1)) throw Error('Группа не помещается на поле пробы.');
    if (sheet) (campaign.sheets ??= {})[token.id] = sheet;
    renewed(campaign, scene, token);
  }
  if (!group.length && !seat(scene, figureOf(mob, 'party', mob.face.name.slice(0, 30) + ' 2'), Math.max(0, line - wide + 1), -1)) throw Error('Такой моб не помещается на поле пробы.');
  const scores = Object.fromEntries(Object.entries(rollFor(campaign, scene, scene.tokens)).map(([id, row]) => [id, row.total]));
  // The mob is what is tried, so it goes first whatever the others have thrown.
  scores[foe.id] = Math.max(...Object.values(scores)) + 1;
  const why = beginFight(campaign, scene, ordered(campaign, scene, scores), scores);
  if (why) throw Error('Бой для пробы не начался.');
  return campaign;
}

/** Everything a picture is needed for. */
const pictures = (campaign: Campaign) => new Set(campaign.scenes.flatMap(scene => scene.tokens.flatMap(({ portrait }) => portrait ? [portrait] : [])));

const start = z.strictObject({ mob: z.uuid() });
/** app: the host of the real table. Resolves once the second one stands beside it. */
export async function registerTrial(app: FastifyInstance, table: Bench, gm: string): Promise<void> {
  let own: Bench | undefined, key = '';
  await app.register(async scope => {
    // Nobody but the GM has anything to do here: no phone, no TV and no invitation. The window of the GM is on the computer of the table.
    scope.addHook('onRequest', async (req, reply) => {
      if (req.ip !== '127.0.0.1' || /^\/(play|display|j\/)/.test(req.url.slice(trialPath.length))) return reply.code(404).send();
    });
    key = registerTable(scope, ':memory:', 'http://127.0.0.1', undefined, undefined, bench => { own = bench; });
  }, { prefix: trialPath });
  const options = { onRequest: async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    if (req.headers.authorization !== 'Bearer ' + gm) return reply.code(403).send();
  } };
  app.post('/api/table/trial', options, async (req, reply) => {
    const asked = start.safeParse(req.body), mob = asked.success ? table.shelf.find(asked.data.mob) : undefined;
    if (!asked.success) return reply.code(400).send({ message: 'Проверьте, кого испытать.' });
    if (!mob) return reply.code(404).send({ message: 'Этот моб уже удалён.' });
    try {
      const campaign = trialOf(table.campaign(), mob), face = table.shelf.image(mob.id);
      const images = [...pictures(campaign)].flatMap((hash): [string, string][] => {
        const data = hash === mob.face.portrait && face ? face : table.picture(hash);
        return data ? [[hash, data]] : [];
      });
      own!.instead(campaign, images);
      return { key, twin: !currentScene(campaign).tokens.some(t => t.kind === 'hero') } satisfies TrialStart;
    } catch (error) {
      app.log.error(error);
      return reply.code(409).send({ message: error instanceof Error && /[а-я]/.test(error.message) ? error.message : 'Не удалось начать пробу.' });
    }
  });
}
