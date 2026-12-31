import type { FastifyInstance, FastifyRequest } from 'fastify';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { shownMovement } from '@vtt/shared/table/movement-speed.ts';
import { sideOf, span } from '@vtt/shared/table/footprint.ts';
import { defaultGrid, groupOf, inBounds, type Command, type Response, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { Piece, SceneBoard } from '@vtt/shared/table/scenes.ts';
import { masterView } from './battle-flags.ts';
import { everyone } from './fields.ts';
import { kindTold } from './guise.ts';
import type { Campaign, Scene } from './locations.ts';
import type { MapTiles } from './map-tiles.ts';
import { pictureOf } from './maps.ts';
import { crOfFigure } from './mob-record.ts';
import { outdated, type Shelf } from './mob-shelf.ts';
import { isSheetOrigin } from './player-origin.ts';
import { artOf } from './srd/art.ts';
import { markSurprised, musterView, placeHero, settleRun, startScene } from './start.ts';
import type { Audience as Seat } from './vision.ts';
import { arriveWaves, waveCommand } from './waves.ts';

export type Reason = Extract<Response, { type: 'reject' }>['reason'];
type StageCommand = Extract<Command, {
  type: 'zone' | 'wave' | 'assignWave' | 'callWave' | 'startScene' | 'placeHero' | 'surprise';
}>;
const types: ReadonlySet<Command['type']> = new Set<StageCommand['type']>([
  'zone', 'wave', 'assignWave', 'callWave', 'startScene', 'placeHero', 'surprise',
]);
export const isStage = (cmd: Command): cmd is StageCommand => types.has(cmd.type);

function paintZone(scene: Scene, { layer, on, shape, mapRevision }: Extract<Command, { type: 'zone' }>): Reason | undefined {
  const grid = scene.grid ?? defaultGrid;
  if (mapRevision !== (scene.mapRevision ?? 0)) return 'stale';
  if (!shape.points.every(p => inBounds(p, grid)) || (shape.kind === 'rect' && shape.points.length !== 2)) return 'invalid';
  const mask = paintFog(scene[layer] ?? fillFog(grid, false), grid, shape, on);
  if (/[^0]/.test(mask)) scene[layer] = mask;
  else delete scene[layer];
}

/** Подготовка сцены, волны и расстановка. The number goes to the sender with the acknowledgement. */
export function stageCommand(campaign: Campaign, scene: Scene, seat: Seat, cmd: StageCommand): Reason | { id: string } | undefined {
  if (seat.role !== 'gm' && cmd.type !== 'placeHero') return 'access';
  if (cmd.type === 'startScene') return startScene(campaign, cmd.id);
  if (cmd.context !== scene.id) return 'sceneChanged';
  switch (cmd.type) {
    case 'zone': return paintZone(scene, cmd);
    case 'placeHero': return placeHero(campaign, scene, seat, cmd);
    case 'surprise': return markSurprised(campaign, scene, cmd);
    default: return waveCommand(campaign, scene, cmd);
  }
}

/** A record is heavy and the screens do not need it: what it can do comes in studies and creatureActs. */
export function forScreen(t: Token): Token {
  const { record, origin, hand, lowered, named, dealt, ...token } = t;
  // Даже ведущему не нужны номера личных вещей, с которыми можно прекратить связь.
  if (token.effects?.some(e => e.unbind)) token.effects = token.effects.map(e => e.unbind ? { ...e, chosen: undefined } : e);
  return { ...token, ...shownMovement(t), ...(origin && { origin: { id: origin.id, version: origin.version } }), ...(record && { mine: true as const }),
    ...(token.kind === 'mob' && !kindTold({ ...token, record, origin }) && { guise: true as const }) };
}

export function stageView(campaign: Campaign, scene: Scene, seat: Seat): Partial<View> {
  const muster = musterView(campaign, scene, seat);
  if (seat.role !== 'gm') return { muster };
  const { entry, cover, prep, template, status } = scene;
  // A scene that is prepared has no heroes: they come from the one the players are in.
  const party = groupOf(campaign.scenes.find(({ id }) => id === campaign.activeId)?.tokens ?? [], campaign.aside)
    .map(({ id, name }) => ({ name, level: campaign.sheets?.[id]?.profile.level }));
  const dangers = Object.fromEntries(everyone(scene).flatMap(t => { const cr = t.kind === 'mob' && crOfFigure(t); return cr ? [[t.id, cr]] : []; }));
  const waves = scene.waves?.map(w => ({ ...w, tokens: w.tokens.map(t => ({ ...forScreen(t), effects: masterView(scene, t.id), art: artOf(t) })) }));
  return { muster, entry, cover, waves, prep, template, sceneStatus: status, picture: pictureOf(scene), partySize: party.length, party, dangers };
}

/** После любой команды, для каждой сцены. Возвращает номера пришедших мобов. */
export function settleStage(campaign: Campaign, scene: Scene): string[] {
  const came = [...arriveWaves(campaign, scene)];
  settleRun(campaign, scene);
  return came;
}

const pieceOf = (t: Token, stale: boolean, wave?: string): Piece => ({
  id: t.id, name: t.name, x: t.x, y: t.y, span: span(t), color: t.color, side: sideOf(t), hidden: t.hidden || undefined, wave,
  srd: t.stats?.creature?.srd, origin: forScreen(t).origin, art: artOf(t), portrait: t.portrait ?? undefined,
  cr: crOfFigure(t), minor: t.minor, stale: stale || undefined,
});
/** Where the picture of the map lies, in cells. A map of the first versions fills the field. */
function imageOf({ asset, map, grid }: Scene, maps: MapTiles): SceneBoard['image'] {
  const { cols, rows, cellPx = 1, offsetX = 0, offsetY = 0 } = grid ?? { ...defaultGrid }, size = asset && maps.info(asset);
  if (asset && size) return { key: asset, x: -offsetX / cellPx, y: -offsetY / cellPx, w: size.width / cellPx, h: size.height / cellPx };
  return map ? { key: map, x: 0, y: 0, w: cols, h: rows } : undefined;
}

export function registerStage(app: FastifyInstance, state: () => Campaign, gmKey: string, currentMaps: () => MapTiles, picture: (hash: string) => unknown, shelf: Pick<Shelf, 'find'>): void {
  const master = (req: FastifyRequest) => req.headers.authorization === 'Bearer ' + gmKey && !isSheetOrigin(req);
  // Asked for by the preparation screen only, so that no action at the table carries it.
  app.get('/api/table/scenes', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!master(req)) return reply.code(403).send();
    const maps = currentMaps();
    return state().scenes.map((scene): SceneBoard => {
      const { id, grid, tokens, waves, blank } = scene, { cols, rows } = grid ?? defaultGrid, image = imageOf(scene, maps);
      return { id, cols, rows, waves: waves?.map(({ id, number }) => ({ id, number })), ground: image ? 'map' : blank ? 'bare' : 'drawn', image, pieces: [
        ...tokens.filter(t => t.kind === 'mob').map(t => pieceOf(t, outdated(scene, t, shelf))),
        ...(waves ?? []).flatMap(w => w.tokens.map(t => pieceOf(t, outdated(scene, t, shelf), w.id))),
      ] };
    });
  });
  // A map or a portrait of any scene of this campaign, small enough for thirty tiles at once. Kept by its content: the browser asks once.
  app.get<{ Params: { key: string } }>('/api/table/scenes/pictures/:key', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!master(req)) return reply.code(403).send();
    const { key } = req.params, scenes = state().scenes;
    if (scenes.some(s => s.asset === key)) return reply.type('image/webp').send(await currentMaps().thumb(key));
    const known = scenes.some(s => s.map === key || everyone(s).some(t => t.kind === 'mob' && t.portrait === key));
    const [, type, data] = /^data:(image\/\w+);base64,(.+)$/s.exec(String(known ? picture(key) : '')) ?? [];
    return data ? reply.type(type!).send(Buffer.from(data, 'base64')) : reply.code(404).send();
  });
}
