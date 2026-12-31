import { play } from './battle-play.ts';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { loadCampaign, type Campaign } from '../src/locations.ts';
import { ack, database, setup } from './table-fixture.ts';
import { parseCampaign } from '../src/validate-campaign.ts';
import { rollDice } from '@vtt/shared/table/dice.ts';
import { fillFog } from '@vtt/shared/table/fog.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, defaultGrid } from '@vtt/shared/table/protocol.ts';
import { buildTag } from '@vtt/shared/table/reconcile.ts';

function reject(...inputs: unknown[]) {
  for (const value of inputs) expect(() => parseCampaign(value)).toThrow(/Некорректная кампания/);
}

const stats = { str: 0, dex: 1, con: 2, int: 4, wis: 0, cha: 1 };
const profile: HeroProfile = {
  version: 1, characterId: 'wizard', name: 'Лия', level: 3, ac: 14, speed: 30, initiative: 1,
  hp: { current: 15, max: 20, temp: 1 },
  slots: { max: [4, 2, 0, 0, 0, 0, 0, 0, 0], used: [1, 1, 0, 0, 0, 0, 0, 0, 0] },
  pact: null, resources: [{ id: 'reserve', max: 1, used: 0, reset: 'long', unlimited: false }],
  attacksPerAction: 1, attacks: [], concentration: null,
  abilities: [{ id: 'surge#1', key: 'action-surge-1-use', addsAction: true, economy: 'free', perTurn: null, cost: { res: 'reserve', n: 1 } }],
  spells: [{
    id: 'blade-ward', classId: 'wizard', resourceId: null, level: 0, economy: 'action', concentration: false,
    save: null, attack: null, fixedSlot: null, feature: null, ritual: false, ritualOnly: false,
  }],
  checks: stats, saves: stats, skills: {
    acrobatics: 1, 'animal-handling': 0, arcana: 4, athletics: 0, deception: 1, history: 4,
    insight: 0, intimidation: 1, investigation: 4, medicine: 0, nature: 4, perception: 1,
    performance: 1, persuasion: 1, religion: 4, 'sleight-of-hand': 1, stealth: 1, survival: 0,
  },
};

it('round trips the SQLite journal with a linked sheet, independent locations and live expenditure', async () => {
  const file = database();
  const { app, gm, player, code } = await setup(file);
  const context = gm.view.locationId!;
  const id = ack(await player.send({
    type: 'join', code, name: profile.name, color: colors[0], speed: profile.speed, profile,
  })).id!;
  ack(await gm.send({ type: 'group', context, name: 'Стая', previous: null,
    members: gm.view.tokens.filter(t => t.kind === 'mob').map(t => t.id), expected: [] }));
  ack(await gm.send({ type: 'turn', id }));
  ack(await gm.send({ type: 'action', id, revision: 1, initiativeRevision: gm.view.initiative!.revision,
    change: { kind: 'dash' } }));
  ack(await gm.send({ type: 'health', id, revision: 0, change: { kind: 'damage', amount: 6 } }));
  ack(await player.send({ type: 'slots', id, revision: 0, change: { kind: 'spend', level: 2 } }));
  ack(await play(player, id, 'action-surge-1-use'));
  ack(await play(player, id, 'blade-ward'));
  ack(await player.send({ type: 'roll', visibility: 'gm',
    roll: { kind: 'digital', formula: 'd20 + 2d4 - 2', mode: 'advantage' } }));
  ack(await gm.send({ type: 'roll', visibility: 'public', roll: { kind: 'physical', total: -1 } }));
  ack(await gm.send({ type: 'mark', context, revision: 0, mapRevision: 0, change: { from: null, mark: {
    x: 0, y: 1, kind: 'door', label: 'Дверь', note: 'Тайник', revealed: true,
  } } }));
  ack(await gm.send({ type: 'fog', context, revision: 0, mapRevision: 0, mask: fillFog(defaultGrid, false) }));
  ack(await gm.send({ type: 'copyScene', context, id: context }));
  await app.close();
  const db = new DatabaseSync(file, { readOnly: true });
  const journal = db.prepare('SELECT snapshot FROM journal ORDER BY id').all();
  db.close();
  function portable(row: typeof journal[number]) {
    const { owners, ...snapshot } = JSON.parse(String(row.snapshot)) as Campaign;
    if (snapshot.sheets?.[id]) delete snapshot.sheets[id]!.operation;
    if (Object.keys(owners).length) reject({ ...snapshot, owners });
    return snapshot;
  }
  for (const row of journal) {
    const snapshot = portable(row);
    const parsed = parseCampaign(snapshot);
    expect(parsed).toStrictEqual({ ...snapshot, owners: {} });
  }
  const game = portable(journal.at(-1)!);
  const binding = game.sheets![id]!;
  binding.build = '00000000';
  expect(parseCampaign(game).sheets![id]!.build).toBe(buildTag(profile));
  expect(binding.build).toBe('00000000');
  reject({ ...game, sheets: { [randomUUID()]: binding } },
    { ...game, sheets: { [id]: { ...binding, operation: randomUUID() } } },
    { ...game, sheets: { [id]: { ...binding, profile: { ...profile, level: 99 } } } },
    { ...game, sheets: { [id]: { ...binding, profile: { ...profile, abilities: [] } } } });
  game.scenes[1]!.tokens.find(t => t.id === id)!.health!.current++;
  reject(game);
});

it('rejects foreign fields and references at each archive boundary', () => {
  const game = { ...loadCampaign(), name: 'Лето', rules: 'Правило 1\nПравило 2' };
  const scene = game.scenes[0]!;
  const board = (changes: object) => ({ ...game, scenes: [{ ...scene, ...changes }] });
  const asset = 'a'.repeat(64);
  const area = { kind: 'sphere', origin: { x: 16, y: 9 }, size: 15, width: 5, angle: 0 };
  const valid = board({ asset, grid: defaultGrid, area });
  expect(parseCampaign(valid)).toEqual(JSON.parse(JSON.stringify(valid)));
  reject(null, {}, { ...game, edition: '2024' }, { ...game, name: ' ' }, { ...game, name: 'a\nb' },
    { ...game, name: 'a'.repeat(81) },
    { ...game, rules: 'а'.repeat(2001) }, { ...game, key: 'private' }, { ...game, scenes: [] },
    { ...game, activeId: randomUUID() }, { ...game, selectedId: randomUUID() },
    { ...game, sheets: { ['__proto__']: {} } }, { ...game, scenes: [scene, scene] },
    board({ asset }), board({ grid: defaultGrid }), board({ asset, grid: defaultGrid, map: asset }),
    board({ map: '../image' }), board({ fog: 'ff' }), board({ pendingMove: {} }), board({ casts: [] }),
    board({ area: { ...area, origin: { x: 17, y: 9 } } }), board({ area: { ...area, extra: 1 } }));
});

it('opens a save that still remembers the reward of a fight, and lets go of it', () => {
  const game = loadCampaign(), old = { ...game, spoils: { id: randomUUID(), xp: { each: 50, ids: [] } } };
  expect(parseCampaign(old)).toEqual(parseCampaign(game));
});

it('checks initiative, hidden layers, groups, marks, HP and slot capacities', () => {
  const game = loadCampaign();
  const scene = game.scenes[0]!;
  const [a, b, c] = scene.tokens;
  const first = a!, second = b!, hidden = { ...c!, x: first.x, y: first.y };
  const order = [first.id, second.id];
  const initiative = { order, round: 1, scores: { [first.id]: 5 } };
  const mark = { kind: 'door', x: 0, y: 0, label: '', note: '', revealed: false };
  const board = (changes: object) => ({ ...game, scenes: [{ ...scene, turn: first.id, initiative, ...changes }] });
  expect(parseCampaign(board({ tokens: [first, second, hidden] })).scenes[0]!.tokens).toHaveLength(3);
  reject(board({ turn: hidden.id }), board({ initiative: null }), board({ initiative: { ...initiative, round: 0 } }),
    board({ initiative: { ...initiative, order: [first.id, first.id] } }),
    board({ initiative: { ...initiative, scores: { [hidden.id]: 1 } } }), board({ marks: [mark, mark] }),
    board({ marks: [{ ...mark, y: 9 }] }), board({ marks: [{ ...mark, revealed: true }] }),
    board({ tokens: [{ ...first, group: 'Волки' }, { ...second, group: 'волки' }] }),
    board({ tokens: [first, second, { ...hidden, hidden: false }] }));
  // Two in one cell are a state of the table itself: a question or a fall has stopped one in the space of the other.
  const shared = [first, second, { ...hidden, hidden: false }];
  const queue = { ...initiative, order: [...order, hidden.id] };
  expect(parseCampaign(board({ tokens: shared, initiative: queue })).scenes[0]!.tokens.map(({ x, y }) => ({ x, y }))).toEqual(shared.map(({ x, y }) => ({ x, y })));
  const token = (changes: object) => board({ tokens: [{ ...first, ...changes }, second] });
  const level = { level: 1, current: 1, max: 1 };
  const hero = (levels: object[]) => token({ kind: 'hero', stats: undefined, slots: { revision: 1, levels } });
  expect(parseCampaign(hero([level])).scenes[0]!.tokens[0]!.kind).toBe('hero');
  reject(token({ defeated: true }), token({ x: 16 }), token({ movement: null }), token({ portrait: 'local' }),
    token({ health: { current: 12, max: 9, temp: 0 } }), hero([level, level]), hero([{ ...level, current: 2 }]));
});

it('replays digital rolls including canonical formulas longer than the input limit', () => {
  const game = loadCampaign();
  const result = rollDice({ kind: 'digital', formula: Array(21).fill('d6').join('+'), mode: 'normal' }, () => 4)!;
  const roll = { ...result, author: 'ГМ', id: randomUUID(), at: 1, visibility: 'public' };
  const withRoll = (changes: object) => ({ ...game, rolls: [{ ...roll, ...changes }] });
  expect(parseCampaign(withRoll({})).rolls![0]!.total).toBe(84);
  reject(withRoll({ total: 7 }), withRoll({ formula: '1d20' }), withRoll({ natural: 1 }),
    withRoll({ groups: [{ sign: 1, values: [7] }, ...result.groups.slice(1)], total: 87 }));
});
