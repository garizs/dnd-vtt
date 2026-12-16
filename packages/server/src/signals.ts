import { randomUUID } from 'node:crypto';
import { clearLine } from '@vtt/shared/table/distance.ts';
import { visibleToken } from '@vtt/shared/table/fog.ts';
import { contains } from '@vtt/shared/table/footprint.ts';
import { defaultGrid, type Cell, type View } from '@vtt/shared/table/protocol.ts';
import { currentScene, type Campaign, type Scene } from './locations.ts';

// There is one temporary pointer per table. It must never enter a journal,
// become an undo step, follow the party to another map, or wait behind a curtain.
export function createSignals(publish: () => void) {
  let timer: NodeJS.Timeout | undefined;
  let active: { location: string; revision: number; signal: NonNullable<View['signal']> } | undefined;
  const last = new Map<string, number>();
  function clear() {
    clearTimeout(timer);
    active = undefined;
  }
  function reset() { clear(); last.clear(); }
  function point(scene: Scene, points: Cell[], from?: string) {
    if (!clearLine(points, scene.grid ?? defaultGrid, scene.fog)) return 'access';
    // Never consult hidden tokens when processing a phone's request.
    if (!from && points.some(p => scene.tokens.some(t => contains(t, p)
        && !visibleToken(scene.fog, scene.grid ?? defaultGrid, t))
      && !scene.tokens.some(t => contains(t, p) && visibleToken(scene.fog, scene.grid ?? defaultGrid, t)))) return 'access';
    if (from) {
      const now = Date.now();
      for (const [id, previous] of last) if (now - previous >= 800) last.delete(id);
      if (last.has(from)) return 'access';
      last.set(from, now);
    }
    clear();
    active = { location: scene.id, revision: scene.mapRevision ?? 0, signal: { id: randomUUID(), points, from } };
    timer = setTimeout(() => { clear(); publish(); }, points.length === 1 ? 4000 : 10000);
    timer.unref();
  }
  function current(campaign: Campaign) {
    if (!active) return;
    const scene = currentScene(campaign);
    const { location, revision, signal } = active;
    const grid = scene.grid ?? defaultGrid;
    const authorVisible = !signal.from || scene.tokens.some(t =>
      t.id === signal.from && visibleToken(scene.fog, grid, t));
    if (location !== scene.id || (scene.mapRevision ?? 0) !== revision || campaign.curtain || campaign.presentation
        || !authorVisible || !clearLine(signal.points, grid, scene.fog)) {
      clear();
      return;
    }
    return signal;
  }
  return { current, point, reset };
}
