import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import { fullyVisible } from '@vtt/shared/table/footprint.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { defaultGrid, maxHeroes, type Command, type Response, type View } from '@vtt/shared/table/protocol.ts';
import { sameBuild } from '@vtt/shared/table/reconcile.ts';
import { currentScene, type Campaign } from './locations.ts';
import { checkTransfer, resultFor, suspendedCombat } from './session-results.ts';

export type Join = Extract<Command, { type: 'join' }>;
type Pending = { request: string; join: Join; hero?: string; recovery?: boolean; nextSession?: boolean };
type Refusal = Extract<Response, { type: 'reject' }>['reason'];

// The waiting room is deliberately ephemeral. No unapproved art, credentials,
// profile or selection becomes part of an image store, journal or archive.
export function createLobby(send: (socket: WebSocket, response: Response) => void) {
  const queue = new Map<WebSocket, Pending>();

  function choices(campaign: Campaign) {
    const scene = currentScene(campaign);
    const taken = new Set(Object.values(campaign.owners));
    const grid = scene.grid ?? defaultGrid;
    const open = revealedCells(scene.fog, grid);
    return scene.tokens.filter(t => t.kind === 'hero' && !taken.has(t.id) && !campaign.sheets?.[t.id]
        && !t.hidden && t.reveal?.name !== false && fullyVisible(t, grid, open))
      .map(({ id, name, color }) => ({ id, name, color }));
  }

  function wait(campaign: Campaign, socket: WebSocket, item: Pending) {
    queue.set(socket, item);
    send(socket, { type: 'ack', waiting: {
      choices: item.join.profile ? [] : choices(campaign),
      hero: item.join.profile ? undefined : item.hero, recovery: item.recovery,
    } });
  }

  function request(campaign: Campaign, socket: WebSocket, join: Join): Refusal | undefined {
    if (queue.size >= 2 * maxHeroes) return 'full';
    const profile = join.profile;
    const conflict = profile && checkTransfer(campaign, profile);
    if (conflict) return conflict;
    const entry = profile && Object.entries(campaign.sheets ?? {})
      .find(([, s]) => s.profile.characterId === profile.characterId);
    const nextSession = entry && !!resultFor(campaign, entry[0]);
    if (entry && profile && (!nextSession || suspendedCombat(campaign, entry[0]))
        && !sameBuild(entry[1].profile, profile)) return 'differentBuild';
    wait(campaign, socket, { request: randomUUID(), join, hero: entry?.[0], recovery: !!entry, nextSession });
  }

  function choose(campaign: Campaign, socket: WebSocket, hero: string | null): Refusal | undefined {
    const entry = queue.get(socket);
    if (!entry || entry.join.profile) return 'access';
    if (hero && !choices(campaign).some(t => t.id === hero)) return 'stale';
    // A GM's click on the old row must not approve a different hero.
    wait(campaign, socket, { ...entry, request: randomUUID(), hero: hero ?? undefined });
  }

  function deny(socket: WebSocket, reason: Refusal) {
    if (queue.delete(socket) && socket.readyState === 1) send(socket, { type: 'reject', reason });
  }

  function clear(reason: Refusal) {
    for (const socket of queue.keys()) deny(socket, reason);
  }

  function refresh(campaign: Campaign) {
    if (!queue.size) return;
    if (!campaign.open) return clear('code');
    if (campaign.curtain || campaign.presentation) return clear('paused');
    const available = new Set(choices(campaign).map(t => t.id));
    for (const [socket, { hero, join, recovery }] of queue) {
      if (socket.readyState !== 1) queue.delete(socket);
      else if (join.profile && checkTransfer(campaign, join.profile)) deny(socket, 'stale');
      else if (hero && !recovery && !available.has(hero)) deny(socket, 'stale');
      else if (recovery && hero && campaign.sheets?.[hero]?.profile.characterId !== join.profile?.characterId) deny(socket, 'stale');
      else if (!hero && join.profile && Object.values(campaign.sheets ?? {})
        .some(s => s.profile.characterId === join.profile!.characterId)) deny(socket, 'stale');
    }
  }

  function view(campaign: Campaign): View['lobby'] {
    return {
      moderated: !!campaign.moderated, sheetHeroes: Object.keys(campaign.sheets ?? {}),
      requests: Array.from(queue.values(), ({ request, hero, join, recovery, nextSession }) => ({
        request, name: join.name, color: join.color, portrait: join.portrait, sheet: !!join.profile, hero, recovery,
        nextSession: nextSession || undefined,
      })),
    };
  }

  return {
    view, request, choose, refresh, deny, clear,
    has: (socket: WebSocket) => queue.has(socket),
    remove: (socket: WebSocket) => queue.delete(socket),
    find: (id: string) => [...queue].find(([s, v]) => s.readyState === 1 && v.request === id),
    taken(hero: string) {
      for (const [socket, item] of queue) if (item.hero === hero) deny(socket, 'stale');
    },
  };
}
