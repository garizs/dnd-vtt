import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Creature } from '@garizs/dnd-core/mechanic';
import { buildMob, isMobRecipe, plainMobRecipe } from '@garizs/dnd-core/mob';
import { handKeys, type Creature as Plain, type FigureOrigin, type Hand, type HandKey, type MobTemplate } from '@vtt/shared/table/bestiary.ts';
import { figureOf } from '@vtt/shared/table/footprint.ts';
import { startingHealth } from '@vtt/shared/table/health.ts';
import type { StuckMob } from '@vtt/shared/table/library.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { same } from './changes.ts';
import { setFigure } from './figures.ts';
import type { Campaign, Scene } from './locations.ts';
import { dossierOf, healthOf, plainOf, reachOf } from './mob-record.ts';
import { srdDossier } from './srd/dossier.ts';
import { keepWave, waveBoard } from './waves.ts';

/* The GM's own mobs lie in the library, their figures in the scenes. A figure carries everything it plays by, and goes on without
 * the library. While a scene is only being prepared, an edit of the mob reaches its figures there. A fight keeps what it has begun with. */

/** What a mob looks like from outside, a figure or an entry. */
type Face = { name: string; color: string; note: string; portrait: string | null; ac: number | null; hp: number | null; speed: number; reach: number; plain?: Plain };
export type OwnMob = {
  id: string; version: number; face: Face; record: Creature;
  /** The same entry before it became a recipe: the figures of an earlier build are compared with it. */
  before?: Face;
};
const hashOf = (image: string | null) => image && createHash('sha256').update(image).digest('hex');
const faceOf = ({ name, color, note, ac, hp, speed, reach, creature }: MobTemplate, portrait: string | null): Face =>
  ({ name, color, note, portrait, ac, hp, speed, reach, plain: creature });
const recordFace = (record: Creature): Pick<Face, 'ac' | 'hp' | 'speed' | 'reach' | 'plain'> =>
  ({ ac: record.ac, hp: healthOf(record), speed: record.speeds.walk ?? 0, reach: reachOf(record), plain: plainOf(record) });

export type Shelf = ReturnType<typeof mobShelf>;
export function mobShelf(db: DatabaseSync) {
  const version = db.prepare('SELECT updatedAt FROM gm_library WHERE id=?'), whole = db.prepare('SELECT details, image, updatedAt FROM gm_library WHERE id=?');
  const known = new Map<string, { version: number; mob?: OwnMob }>();
  function read(id: string): OwnMob | undefined {
    const row = whole.get(id), details = row && JSON.parse(String(row.details)) as MobTemplate & { before?: MobTemplate & { portrait: string | null } };
    // An entry of an earlier build without a recipe is placed the way it always was.
    if (!details || details.kind !== 'mob' || !isMobRecipe(details.recipe)) return;
    const { name, color, note, art, before } = details, record = buildMob(plainMobRecipe(details.recipe), { id, name, ...(art && { art }) });
    return { id, version: Number(row.updatedAt), record, face: { ...recordFace(record), name, color, note, reach: details.reach, portrait: hashOf(row.image as string | null) },
      ...(before && { before: faceOf(before, before.portrait) }) };
  }
  return {
    /** The mob as it is now. Asked with every command for every kind on the maps, so only the number of the version is read each time. */
    find(id: string): OwnMob | undefined {
      // The library lies in a file of its own. Whatever is wrong with it, a fight goes on by the records of its figures.
      try { return find(id); } catch (error) { console.error('Не удалось прочитать своего моба из библиотеки.', error); }
    },
    image: (id: string) => (whole.get(id)?.image ?? null) as string | null,
  };
  function find(id: string): OwnMob | undefined {
    const now = version.get(id)?.updatedAt, old = known.get(id);
    if (now === undefined) { known.delete(id); return; }
    if (old?.version === now) return old.mob;
    const mob = read(id);
    known.set(id, { version: Number(now), mob });
    return mob;
  }
}

const lookOf = ({ color, note, portrait }: Face): FigureOrigin['look'] => ({ color, note, portrait });
export const originOf = ({ id, version, face, record }: OwnMob): FigureOrigin =>
  ({ id, version, look: { ...lookOf(face)!, ...(face.reach !== reachOf(record) && { reach: face.reach }) } });

/** Nobody has begun to play here. A started scene is a copy with its template named, and stays the fight it was. */
const prepared = ({ initiative, initiativeCall, waiting, template }: Scene) => !initiative && !initiativeCall && !waiting && !template;

const number = / \d+$/;
/** The number of a figure named after its mob: «Волк 2» is still «Волк». undefined: the name is another one. */
function numberOf(name: string, mob: string): string | undefined {
  if (name === mob) return '';
  const [suffix = ''] = number.exec(name) ?? [], base = name.slice(0, name.length - suffix.length);
  return suffix && (base === mob || mob.startsWith(base) && name.length >= 31) ? suffix : undefined;
}

type Values = Record<HandKey, unknown>;
/** The keys of the plain creature. A figure without one has nothing of its own there. */
const bodyKeys = ['size', 'type', 'initiative', 'darkvision', 'speeds'] as const satisfies readonly HandKey[];
const isBody = (key: HandKey) => (bodyKeys as readonly HandKey[]).includes(key);
const bodyOf = (plain: Plain | undefined) => Object.fromEntries(bodyKeys.map(key => [key, plain?.[key]])) as Pick<Values, typeof bodyKeys[number]>;
const cardOf = ({ defenses, features }: NonNullable<Token['dossier']> = {}) => ({ defenses: defenses || undefined, features: features || undefined });
const valuesOf = ({ name, color, portrait, reach, stats, health, movement, dossier }: Token): Values => ({ name, color, portrait, reach, note: stats?.note ?? '',
  ac: stats?.ac ?? null, hp: health?.max ?? null, speed: movement?.speed, ...bodyOf(stats?.creature), card: cardOf(dossier) });

/** The mob this figure was last renewed by. A figure of an earlier build has no record: its entry before the recipe says it. */
function lastOf({ record, origin }: Token, mob?: OwnMob): Face | undefined {
  const look = origin?.look ?? (mob && lookOf(mob.face));
  return record ? look && { ...recordFace(record), ...look, name: record.name } : mob?.before;
}
function mobValues({ plain, ...face }: Face, { record }: Token): Values {
  return { ...face, ...bodyOf(plain), card: cardOf(record ? dossierOf(record) : plain?.srd ? srdDossier(plain.srd) : {}) };
}
const follows = (key: HandKey, value: unknown, mob: Values) => key === 'name' ? numberOf(value as string, mob.name as string) !== undefined : same(value, mob[key]);
const written = (value: unknown) => JSON.stringify(value) ?? '';

/** The marks of a figure that has none yet: just placed, or saved by an earlier build. Only here they are told by the difference. */
function differing(token: Token, last: Face): Hand {
  const values = valuesOf(token), mob = mobValues(last, token), body = token.stats?.creature && last.plain;
  return Object.fromEntries(handKeys.flatMap(key => isBody(key) && !body || follows(key, values[key], mob) ? [] : [[key, written(values[key])]]));
}
const keep = (token: Token, hand: Hand) => {
  const kept = Object.keys(hand) as HandKey[];
  token.hand = hand;
  token.origin = { ...token.origin!, kept: kept.length ? kept : undefined };
};
/** What the GM has changed in the window before placing the mob stays with the figure. */
export function startHand(token: Token): void {
  const last = token.record && lastOf(token);
  if (last) keep(token, differing(token, last));
}
/** After a command of the GM: what it has changed on the figure is marked. The number of the mob put back by hand takes the mark off. */
export function byHand(was: Token, token: Token): void {
  if (!token.origin) {
    delete token.hand;
    delete token.lowered;
    return;
  }
  const before = valuesOf(was), after = valuesOf(token), last = was.record && lastOf(was), mob = last && mobValues(last, was);
  const changed = handKeys.filter(key => !(isBody(key) && !token.stats?.creature) && !same(before[key], after[key]));
  if (!changed.length) return;
  const hand = token.hand ??= last ? differing(was, last) : {};
  for (const key of changed) {
    if (mob && follows(key, after[key], mob)) delete hand[key];
    else hand[key] = written(after[key]);
  }
}

/** One figure after an edit of its mob. The place, the wounds, the states, whether it is hidden and everything the GM has changed
 * on this very figure stay. Refused: the figure is as before, whole. */
function renew(scene: Scene, token: Token, mob: OwnMob, strict: boolean, image: () => string | null): StuckMob['why'] | undefined {
  const { record, face } = mob, old = lastOf(token, mob);
  if (!old) return;
  const { plain = plainOf(record) } = face, own = token.stats?.creature, was = old.plain;
  // The attacks of a figure without a record are a list the GM has rewritten here by hand. A record would put them away.
  if (!token.record && (own?.srd !== was?.srd || !same(own?.attacks, was?.attacks))) return 'edited';
  const hand = token.record && token.hand || differing(token, old), free = (key: HandKey) => !Object.hasOwn(hand, key);
  const size = own && !free('size') ? own.size : plain.size;
  if (size !== figureOf(token).size) {
    const { figure, figureRevision, stats, size: grown } = token, { side, facing, emblem } = figureOf(token);
    if (setFigure(scene, token, { size, side, facing, ...(emblem && { emblem }) }, strict)) {
      Object.assign(token, { figure, figureRevision, stats, size: grown });
      return 'size';
    }
  }
  if (free('name')) {
    // A name that has come back by an undo is of the mob as it was called then. Its own digits are no number: «Страж 7» is whole.
    const suffix = numberOf(token.name, token.origin?.look?.name ?? old.name) ?? number.exec(token.name)?.[0] ?? '';
    token.name = face.name.slice(0, 32 - suffix.length).trimEnd() + suffix;
  }
  if (free('color')) token.color = face.color as Token['color'];
  if (free('portrait') && token.portrait !== face.portrait) token.portrait = image();
  if (free('reach')) token.reach = face.reach;
  if (free('speed') && token.movement) token.movement.speed = face.speed;
  if (free('hp') && face.hp !== (token.health?.max ?? null)) {
    lift(token, face.hp!);
    token.healthRevision = (token.healthRevision ?? 0) + 1;
  }
  const kept = own ? Object.fromEntries(bodyKeys.flatMap(key => free(key) ? [] : [[key, own[key]]])) : {};
  token.stats = { ac: free('ac') ? face.ac : token.stats?.ac ?? null, note: free('note') ? face.note : token.stats?.note ?? '', creature: { ...plain, ...kept, size } };
  const { conditions, ...words } = token.dossier ?? {};
  if (free('card') && !same(words, dossierOf(record))) {
    token.dossier = { ...dossierOf(record), ...(conditions && { conditions }) };
    token.revealRevision = (token.revealRevision ?? 0) + 1;
  }
  token.record = record;
  const { look, ...origin } = originOf(mob), borne = !free('name') && (token.origin?.look?.name ?? old.name);
  token.origin = { ...origin, look: { ...look!, ...(borne && { name: borne }) } };
  keep(token, hand);
}
/** Another maximum. Whole stays whole, and a wounded one keeps the hit points it has, even those the new maximum has no room for. */
function lift(token: Token, max: number) {
  const { health, lowered } = token;
  delete token.lowered;
  if (!health) { token.health = startingHealth(max); return; }
  const { current, temp } = health, of = lowered?.of ?? health.max;
  // Whoever has fallen since lies where it is.
  const hits = current && current + (lowered?.above ?? 0), whole = hits >= of;
  token.health = { max, current: whole ? max : Math.min(hits, max), temp };
  if (!whole && hits >= max) token.lowered = { above: hits - max, of };
}

/** The mob has been edited since, or a mark of the GM has been taken off. */
const late = ({ origin, record, hand }: Token, mob: OwnMob) => !record || !hand || origin!.version !== mob.version || !!origin!.kept?.some(key => !Object.hasOwn(hand, key));
/** Every figure of the GM's own mobs in the scenes under preparation, by the library as it is now. Called with any change of the game,
 * so an undo, a copy of a scene, a return to a save and a campaign opened after a month all end up with the present mob.
 * image puts the picture of the entry into the campaign. Returns those that could not follow. */
export function renewMobs(campaign: Campaign, { find, image }: Shelf, put: (data: string | null) => string | null): StuckMob[] {
  const stuck: StuckMob[] = [], strict = campaign.strictness !== 'off';
  for (const scene of campaign.scenes) {
    if (!prepared(scene)) continue;
    const go = (board: Scene, tokens: readonly Token[]) => {
      for (const token of tokens) {
        const mob = token.origin && find(token.origin.id);
        if (!mob || !late(token, mob)) continue;
        const why = renew(board, token, mob, strict, () => put(image(mob.id)));
        if (why) stuck.push({ mob: mob.id, scene: scene.id, place: scene.name, name: token.name, why });
      }
    };
    go(scene, scene.tokens);
    for (const wave of scene.waves ?? []) {
      const board = waveBoard(scene, wave);
      go(board, wave.tokens);
      keepWave(wave, board);
    }
  }
  return stuck;
}

/** What the fight is played by. A new name, colour, note or picture is no reason to touch it. */
const played = ({ record }: Pick<OwnMob, 'record'>) => { const { id, name, art, ...numbers } = record; return numbers; };
/** The figure of a fight that has begun plays by former numbers of its mob. */
export function outdated(scene: Scene, token: Token, { find }: Pick<Shelf, 'find'>): boolean {
  const mob = !prepared(scene) && token.origin && find(token.origin.id);
  return !!mob && (token.record ? !same(played({ record: token.record }), played(mob)) : !!mob.before && token.origin!.version !== mob.version);
}
/** «Обновить» in a fight that has begun: every figure of this mob there, in the waves too. stuck: those that stay as they were. undefined: there was nobody to renew. */
export function renewInFight(scene: Scene, id: string, { find, image }: Shelf, put: (data: string | null) => string | null, strict: boolean): { renewed: number; stuck: Pick<StuckMob, 'name' | 'why'>[] } | undefined {
  const mob = find(id), stuck: Pick<StuckMob, 'name' | 'why'>[] = [];
  let met = 0;
  const go = (board: Scene, tokens: readonly Token[]) => {
    for (const token of tokens) {
      if (token.origin?.id !== id || !mob || !outdated(scene, token, { find })) continue;
      met++;
      const why = renew(board, token, mob, strict, () => put(image(id)));
      if (why) stuck.push({ name: token.name, why });
      // What it has not cast yet is counted from the new number of its slots.
      const rows = token.slots?.levels.flatMap(row => { const max = mob.record.slots?.[row.level - 1] ?? 0; return max ? [{ ...row, max, current: Math.min(row.current, max) }] : []; });
      if (!why && rows) token.slots = { levels: rows, revision: token.slots!.revision + 1 };
    }
  };
  go(scene, scene.tokens);
  for (const wave of scene.waves ?? []) {
    const board = waveBoard(scene, wave);
    go(board, wave.tokens);
    keepWave(wave, board);
  }
  return met ? { renewed: met - stuck.length, stuck } : undefined;
}
/** Whether there is anybody to renew: the usual answer is no, and then nothing is copied. */
export const behind = (campaign: Campaign, { find }: Shelf): boolean => campaign.scenes.some(scene => prepared(scene)
  && [...scene.tokens, ...(scene.waves ?? []).flatMap(w => w.tokens)].some(token => {
    const mob = token.origin && find(token.origin.id);
    return !!mob && late(token, mob);
  }));
