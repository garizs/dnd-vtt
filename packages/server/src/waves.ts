import { randomUUID } from 'node:crypto';
import { blockedStep } from '@vtt/shared/table/barriers.ts';
import { fits, footprint, sizeOf, sizeRank, span, tinyCapacity } from '@vtt/shared/table/footprint.ts';
import { spansWall } from '@vtt/shared/table/movement.ts';
import { defaultGrid, type Cell, type Command, type Token } from '@vtt/shared/table/protocol.ts';
import { maxWaves, numberWaves, type Wave } from '@vtt/shared/table/scenes.ts';
import { waitInWave } from './battle-party.ts';
import { deployment } from './figures.ts';
import { syncRoster, type Campaign, type Scene } from './locations.ts';
import { enroll } from './queue.ts';
import type { Reason } from './stage.ts';
import { terrainFor } from './terrain.ts';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

/** В какой волне этот моб. */
export const waveOf = (scene: Scene, id: string): Wave | undefined => scene.waves?.find(w => w.tokens.some(t => t.id === id));

/** Копия сцены, где фигуры — мобы поля и этой волны. Heroes choose their places later, so they hold none here. */
export function waveBoard(scene: Scene, wave: Wave): Scene {
  return { ...scene, tokens: [...scene.tokens.filter(t => t.kind === 'mob'), ...wave.tokens] };
}

/** Забрать своих с этой копии обратно. */
export function keepWave(wave: Wave, board: Scene): void {
  const own = new Set(wave.tokens.map(t => t.id));
  wave.tokens = board.tokens.filter(t => own.has(t.id));
}

/** Что ГМ меняет у моба, пока его нет на поле. */
export const waveEdits: ReadonlySet<Command['type']> = new Set<Command['type']>([
  'move', 'edit', 'figure', 'hide', 'reveal', 'health', 'remove',
]);

function discard(scene: Scene, wave: Wave) {
  scene.waves = scene.waves!.filter(w => w !== wave);
  if (!scene.waves.length) delete scene.waves;
}

// Straight steps first, so that a tie is always settled the same way.
const around = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]] as const;
const largeFirst = (a: Token, b: Token) => span(b) - span(a) || sizeRank(b) - sizeRank(a);

/** Ставит одного за другим на свою клетку или ближайшую, куда есть дорога. false — места нет. */
function landing(scene: Scene): (token: Token) => boolean {
  const grid = scene.grid ?? defaultGrid;
  const { cols, rows } = grid;
  const { ground } = terrainFor(scene, true);
  // PHB 2014 pp. 191–192. One grid for the whole wave, four tiny figures share a cell.
  // The hidden count like the rest, and nobody lands on a body.
  const taken = new Uint8Array(cols * rows);
  const units = (t: Token) => sizeOf(t) === 'tiny' && !t.defeated ? 1 : tinyCapacity;
  function occupy(token: Token) {
    for (const { x, y } of footprint(token)) taken[y * cols + x]! += units(token);
  }
  for (const token of scene.tokens) if (!token.away) occupy(token);
  const stands = (token: Token, at: Cell) => fits(token, grid, at)
    && footprint(token, at).every(({ x, y }) => taken[y * cols + x]! + units(token) <= tinyCapacity)
    // Heights and forbidden cells are a part of the ground.
    && !spansWall(token, at, grid, ground);
  return token => {
    const { x, y } = token;
    const offset = (at: Cell) => (at.x - x) ** 2 + (at.y - y) ** 2;
    const seen = new Uint8Array(cols * rows);
    seen[y * cols + x] = 1;
    // Figures don't close the way, only walls, windows and closed doors do.
    for (let ring: Cell[] = [{ x, y }]; ring.length;) {
      const [best] = ring.filter(at => stands(token, at)).sort((a, b) => offset(a) - offset(b));
      if (best) {
        Object.assign(token, best);
        occupy(token);
        return true;
      }
      const next: Cell[] = [];
      for (const from of ring) for (const [dx, dy] of around) {
        const to = { x: from.x + dx, y: from.y + dy }, index = to.y * cols + to.x;
        if (seen[index] || blockedStep(ground?.blocked, grid, from, to)) continue;
        seen[index] = 1;
        next.push(to);
      }
      ring = next;
    }
    return false;
  };
}

/** Приход: на поле и в очередь. Кому места нет, остаётся в волне и ждёт кнопки. */
function bring(campaign: Campaign, scene: Scene, wave: Wave): string[] {
  const land = landing(scene);
  const landed = new Set<Token>();
  for (const token of [...wave.tokens].sort(largeFirst)) if (land(token)) landed.add(token);
  // Equal totals keep the order of the wave, not of the sizes.
  const came = wave.tokens.filter(t => landed.has(t));
  scene.tokens.push(...came);
  wave.tokens = wave.tokens.filter(t => !landed.has(t));
  if (wave.tokens.length) wave.round = null;
  else {
    scene.waveTop = Math.max(scene.waveTop ?? 0, wave.number);
    discard(scene, wave);
  }
  const ids = came.map(t => t.id);
  enroll(campaign, scene, ids);
  return ids;
}

// Who has come by the button in this command. arriveWaves names them to the table
// together with those whose round has begun.
const called = new WeakMap<Scene, string[]>();

function editWave(scene: Scene, { wave: id, round, remove }: Cmd<'wave'>): Reason | { id: string } | undefined {
  if (id === null && !remove) {
    if ((scene.waves?.length ?? 0) >= maxWaves) return 'full';
    const wave: Wave = { id: randomUUID(), number: 0, round, tokens: [] };
    (scene.waves ??= []).push(wave);
    numberWaves(scene.waves, scene.waveTop);
    return { id: wave.id };
  }
  const wave = scene.waves?.find(w => w.id === id);
  if (!wave) return 'stale';
  if (remove) discard(scene, wave);
  else wave.round = round;
}

function assign(campaign: Campaign, scene: Scene, cmd: Cmd<'assignWave'>): Reason | undefined {
  const target = scene.waves?.find(w => w.id === cmd.wave);
  if (cmd.wave !== null && !target) return 'stale';
  // Like a removal: a strike that waits for an answer needs both sides on the map.
  const pending = scene.waiting;
  if (pending && cmd.ids.some(id => pending.command.actor === id || pending.asked.some(q => q.question.who === id))) return 'answer';
  const moving: Token[] = [];
  for (const id of cmd.ids) {
    // No wave means the map, both for where the mob is and for where it goes.
    const from = waveOf(scene, id);
    const mob = (from ?? scene).tokens.find(t => t.id === id);
    if (mob?.kind === 'hero') return 'access';
    if (!mob || from === target) return 'stale';
    if (id === scene.turn) return 'access';
    moving.push(mob);
  }
  if (!target) {
    // The same places as for a mob added by hand. Check everybody before anybody moves.
    const board: Scene = { ...scene, tokens: [...scene.tokens] };
    for (const mob of moving) {
      const places = deployment(board, mob, 1, campaign.strictness !== 'off');
      if (typeof places === 'string') return places;
      board.tokens.push(mob);
    }
  }
  if (target) {
    // Each wave is drawn on its own, so the cell may be somebody's there. Without room he waits where he was: the coming moves him apart.
    const own = new Set(moving), land = landing({ ...scene, tokens: waveBoard(scene, target).tokens.filter(t => !own.has(t)) });
    for (const mob of [...moving].sort(largeFirst)) land(mob);
    waitInWave(scene, moving.filter(mob => scene.tokens.includes(mob)));
  }
  const gone = new Set(moving);
  scene.tokens = scene.tokens.filter(t => !gone.has(t));
  for (const wave of scene.waves ?? []) wave.tokens = wave.tokens.filter(t => !gone.has(t));
  (target ?? scene).tokens.push(...moving);
  syncRoster(campaign, scene);
}

export function waveCommand(campaign: Campaign, scene: Scene,
  cmd: Cmd<'wave' | 'assignWave' | 'callWave'>): Reason | { id: string } | undefined {
  if (cmd.type === 'wave') return editWave(scene, cmd);
  if (cmd.type === 'assignWave') return assign(campaign, scene, cmd);
  const wave = scene.waves?.find(w => w.id === cmd.wave);
  // Nobody is in an empty one: there is nothing to call and nothing to tell the journal.
  if (!wave?.tokens.length) return 'stale';
  if (scene.waiting) return 'pending';
  called.set(scene, bring(campaign, scene, wave));
}

/** Все, чей раунд наступил. Возвращает номера тех, кто встал на поле. */
export function arriveWaves(campaign: Campaign, scene: Scene): string[] {
  const came = called.get(scene) ?? [];
  called.delete(scene);
  const { initiative } = scene;
  // While the table waits for an answer nobody comes. The next command brings them.
  if (!initiative || scene.waiting) return came;
  for (const wave of [...scene.waves ?? []]) {
    // The GM is still filling an empty one, there is nobody to come yet.
    if (wave.round !== null && wave.round <= initiative.round && wave.tokens.length) came.push(...bring(campaign, scene, wave));
  }
  return came;
}
