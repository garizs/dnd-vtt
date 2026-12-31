import type { HeroLine, MomentKind, SaveAbout } from '@vtt/shared/table/saves.ts';
import { currentScene, type Campaign, type Scene } from './locations.ts';

/** self: the new row itself is marked, not the one before it. */
export type Moment = { kind: MomentKind; self?: true };

/** From the call for initiative to the end of the fight. */
export const fights = (scene?: Scene) => !!(scene?.initiative || scene?.initiativeCall);
const resting = ({ rest }: Campaign) => rest?.phase === 'gather' || rest?.phase === 'rest';
const heroesOf = (campaign: Campaign) => campaign.scenes.flatMap(s => s.tokens.filter(t => t.kind === 'hero'));

/** What of the things the GM returns to lies between two states. It is told by the states alone, so no new
 * command can be forgotten. When several fit, the first of this order wins. */
export function momentOf(before: Campaign, after: Campaign): Moment | undefined {
  const was = currentScene(before), shown = currentScene(after);
  const sheets = Object.entries(after.sheets ?? {});
  if (sheets.some(([id, { profile }]) => profile.level > (before.sheets?.[id]?.profile.level ?? Infinity))) return { kind: 'level' };
  if (fights(shown) && !fights(was)) return { kind: 'fight' };
  const scenes = new Set(after.scenes.map(s => s.id)), heroes = new Set(heroesOf(after).map(t => t.id));
  if (before.scenes.some(s => !scenes.has(s.id)) || heroesOf(before).some(t => !heroes.has(t.id))
      || Object.keys(before.sheets ?? {}).some(id => !after.sheets?.[id])) return { kind: 'delete' };
  if (before.activeId !== after.activeId) return { kind: 'scene' };
  if (resting(after) && !resting(before)) return { kind: 'rest' };
  if (was.initiative && !shown.initiative) return { kind: 'fought', self: true };
}

/** How a state reads in the list of saves. Only the GM sees it, so a hidden creature is named too. */
export function aboutOf(campaign: Campaign): SaveAbout {
  const scene = currentScene(campaign);
  const turn = scene.tokens.find(t => t.id === scene.turn)?.name;
  const heroes = scene.tokens.filter(t => t.kind === 'hero').map((token): HeroLine => {
    const profile = campaign.sheets?.[token.id]?.profile, { health } = token;
    return {
      id: token.id, name: token.name,
      ...profile && { level: profile.level },
      ...health?.max && { hp: { current: health.current ?? 0, max: health.max } },
      ...(token.defeated || scene.engine?.actors[token.id]?.dead) && { dead: true as const },
    };
  });
  return {
    scene: scene.name,
    ...scene.initiative && { round: scene.initiative.round },
    ...turn && { turn },
    ...scene.initiativeCall && { gather: true as const },
    heroes,
  };
}
