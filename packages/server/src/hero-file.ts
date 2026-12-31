import { canJoin } from '@garizs/dnd-core/engine/hero';
import { restoreCompanions } from './companion-health.ts';
import { randomUUID } from 'node:crypto';
import { classEmblem } from '@vtt/shared/table/footprint.ts';
import { colors, groupOf, maxHeroes, type Command, type Token } from '@vtt/shared/table/protocol.ts';
import { offstage } from './entry.ts';
import type { Binding } from './fields.ts';
import { changesOf, seenOf, validCopy } from './hero-accept.ts';
import { currentScene, spawnCell, syncParty, syncRoster, type Campaign, type Scene } from './locations.ts';
import type { Ctx, Done } from './modules.ts';
import { enroll } from './queue.ts';
import { packSource, restoreBlade, unpack } from './saved-hero.ts';
import { moveSeat, type Join } from './seats.ts';
import { bindSheet, numbered, refreshActor } from './session-results.ts';
import type { Reason } from './stage.ts';

/* A hero comes whole from a file: in the place of the present one, or beside him as one more. The GM is not asked, he
 * sees it in the journal. */

type FileCommand = Extract<Command, { type: 'heroFile' }>;

export const keepCopy = ({ nickname, exportedAt, character, short }: NonNullable<Join['source']>) =>
  ({ nickname, exportedAt, short, character: packSource(character) });

const firstClass = (character: string) => (JSON.parse(character) as { classes: ({ classId?: unknown } | null)[] }).classes[0]?.classId;
/** The sign of his first class on the map and in the queue, the same as the sheet joins with. Not every class has one. */
const emblemOf = (character: string) => classEmblem.safeParse(firstClass(character)).data;

type Newcomer = Omit<Join, 'type' | 'code'> & { type?: Command['type']; code?: string; reach?: number };
/** One more hero in this scene, of a player or of the GM. portrait: the hash of the picture. */
export function addPlayer(draft: Campaign, next: Scene, cmd: Newcomer, id: string, portrait: string | null): 'full' | 'level' | undefined {
  if (cmd.profile && !canJoin(cmd.profile)) return 'level';
  if (groupOf(next.tokens, draft.aside).length >= maxHeroes) return 'full';
  const at = offstage(next) ? { x: 0, y: 0, away: true as const } : spawnCell(next);
  if (!at) return 'full';
  const { profile, source } = cmd;
  next.tokens.push({
    id, kind: 'hero', ...(profile ? bindSheet(draft, id, profile) : { movement: { speed: cmd.speed, spent: 0 } }),
    ...at, name: cmd.name, color: cmd.color,
    ...((profile?.size === 'small' || cmd.emblem) && {
      figure: { size: profile?.size ?? 'medium', side: 'party', facing: 0, emblem: cmd.emblem },
    }),
    portrait, ...(cmd.reach !== undefined && { reach: cmd.reach }),
  });
  if (source) draft.sheets![id]!.saved = keepCopy(source);
  if (profile) {
    restoreBlade(draft.sheets![id]!);
    restoreCompanions(draft, id, next, true);
    refreshActor(draft, next, id, true);
  }
  // Late for a started fight: the table rolls, the hero enters by the result. Without any rolls he comes last.
  if (Object.keys(next.initiative?.scores ?? {}).length) enroll(draft, next, [id]);
}

/** Nobody becomes another in the middle of a fight, nor while the table waits for his answer, wherever that is. */
function fighting(campaign: Campaign) {
  const { initiative, initiativeCall } = currentScene(campaign);
  return !!(initiative || initiativeCall) || campaign.scenes.some(s => !!s.waiting);
}

const stamp = (saved: number) => saved ? ' от ' + new Date(saved).toLocaleString('ru-RU',
  { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

/** The number of the figure, the place on the map and whose hero he is stay. Everything else is as in the file. */
function replace({ campaign, scene, notes, image, texts }: Ctx, token: Token, binding: Binding, cmd: FileCommand): Reason | undefined {
  const { profile: known, saved, n = 0, grow, rested, slept } = binding, { profile: sent, character, books, short } = cmd;
  if (sent.characterId !== known.characterId) return 'invalid';
  const { id, figure } = token, was = seenOf(token, known, campaign), died = scene.engine?.actors[id]?.dead;
  const size = sent.size && sent.size !== known.size ? sent.size : figure?.size ?? 'medium';
  // With the same first class the sign stays as the GM has it.
  const emblem = saved && firstClass(unpack(saved.character)) === firstClass(character) ? figure?.emblem : emblemOf(character);
  const { slots, ...values } = bindSheet(campaign, id, numbered(sent, known)), next = campaign.sheets![id]!;
  Object.assign(token, values, {
    name: sent.name, portrait: image(cmd.portrait), slots: { ...slots, revision: (token.slots?.revision ?? 0) + 1 },
    healthRevision: (token.healthRevision ?? 0) + 1, inspirationRevision: (token.inspirationRevision ?? 0) + 1,
    ...((size !== (figure?.size ?? 'medium') || emblem !== figure?.emblem) && {
      figure: { side: 'party', facing: 0, ...figure, size, emblem }, figureRevision: (token.figureRevision ?? 0) + 1,
    }),
  });
  delete token.raging;
  delete token.rageClock;
  delete token.rageDC;
  delete token.fought;
  // As after a save: only the permission for the next level stays, two levels at once are never taken.
  Object.assign(next, { n: n + 1, ...(grow === sent.level + 1 && { grow }), ...(rested && { rested }), ...(slept && { slept }), saved: {
    ...(saved?.nickname !== undefined && { nickname: saved.nickname }), exportedAt: cmd.saved, character: packSource(character),
    ...(books && { books }), ...(short && { short }),
  } });
  restoreCompanions(campaign, id, scene, true);
  restoreBlade(next);
  refreshActor(campaign, scene, id, true);
  const gone = scene.engine?.actors[id]?.dead;
  if (gone) token.defeated = true;
  else if (died) delete token.defeated;
  if (!syncParty(campaign, scene)) return 'full';
  if (!texts(id, sent.characterId, cmd.texts)) return 'texts';
  notes.push(`${sent.name}: герой из файла${stamp(cmd.saved)}`, ...changesOf(known, next.profile, was, seenOf(token, next.profile, campaign)).map(line => `${sent.name}: ${line}`));
}

/** One more hero, and the player goes over to him. The former one stays without a phone, the nickname still opens him. */
function copy({ campaign, scene, notes, image, texts }: Ctx, token: Token, cmd: FileCommand): Reason | { id: string } {
  const { profile, character, books, short, saved } = cmd, { sheets = {} } = campaign;
  if (Object.values(sheets).some(s => s.profile.characterId === profile.characterId)) return 'duplicateHero';
  const id = randomUUID(), used = new Set(scene.tokens.filter(t => t.kind === 'hero').map(t => t.color));
  const reason = addPlayer(campaign, scene, {
    type: 'join', code: '', name: profile.name, speed: profile.speed, color: colors.find(color => !used.has(color)) ?? token.color,
    profile, emblem: emblemOf(character),
  }, id, image(cmd.portrait));
  if (reason) return reason;
  const nickname = sheets[token.id]?.saved?.nickname;
  campaign.sheets![id]!.saved = { ...(nickname !== undefined && { nickname }), exportedAt: saved, character: packSource(character),
    ...(books && { books }), ...(short && { short }) };
  // PHB 186. Ночь, которую герой файла провёл за этим столом, провёл и он.
  const slept = campaign.rests?.findLast(r => r.kind === 'long' && cmd.rests?.includes(r.id));
  if (slept) campaign.sheets![id]!.slept = slept.id;
  restoreCompanions(campaign, id, scene, true);
  restoreBlade(campaign.sheets![id]!);
  refreshActor(campaign, scene, id);
  moveSeat(campaign, token.id, id);
  syncRoster(campaign, scene, false, notes);
  if (!texts(id, profile.characterId, cmd.texts)) return 'texts';
  notes.push(`${profile.name}: копия героя из файла${stamp(saved)}. Прежний свободен`);
  return { id };
}

export function heroFromFile(cmd: FileCommand, ctx: Ctx): Done {
  const { campaign, seat, token, books } = ctx, { profile, character } = cmd;
  if (seat.role !== 'play' || !token) return 'access';
  if (fighting(campaign)) return 'fight';
  if (!canJoin(profile)) return 'level';
  if (!profile.inventory || !profile.money || profile.xp === undefined || !validCopy(character, profile)) return 'invalid';
  if (cmd.books && !books(cmd.books)) return 'invalid';
  if (cmd.way === 'copy') return copy(ctx, token, cmd);
  const binding = campaign.sheets?.[token.id];
  if (!binding) return 'access';
  return replace(ctx, token, binding, cmd) ?? { id: String(campaign.sheets![token.id]!.n) };
}
