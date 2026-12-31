import { commandFor } from './battle-play.ts';
import { randomInt } from 'node:crypto';
import { expect, it, vi, type Mock } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { uncaptioned, type HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors } from '@vtt/shared/table/protocol.ts';
import { buildTag } from '@vtt/shared/table/reconcile.ts';
import { ack, connect } from './table-fixture.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
const refused = (reason: string) => ({ type: 'reject', reason });
const sturdy = { hp: 40, ac: 13 };

/** Ход героя с листом, и команды за него от ГМа. */
async function lead(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle({ foe: sturdy, ...options }), { gm, hero, foe } = game;
  await game.turn(hero);
  const play = (name: string, targets: string[], secret=false) => gm.send({
    ...commandFor(gm, hero, name, { targets }), ...(secret && { private: true as const }),
  });
  return {
    ...game,
    act: (name = 'bow', targets = [foe], secret = false) => play(name, targets, secret),
    cast: (name = 'sacred-flame') => play(name, [foe], false),
    hp: (id = foe) => token(gm, id).health!.current,
  };
}
const seen = (client: Client) => JSON.stringify(client.traffic);

it('ГМ бьёт за героя: правила и цена те же, в журнале записан ГМ, отмена возвращает действие', async () => {
  const { gm, player, tv, guest, act, hp, hero, foe } = await lead();
  const offered = gm.view.battle!.find(r => r.id === hero)!;
  expect(offered.cards.some(c => c.arm === 'bow' && !c.reason)).toBe(true);
  // Моб стоит вплотную: помеха, два к20. SRD 5.1, с. 94–96: 10 + 9 против КД 13, 1к8 + 4.
  dice(10, 10, 5);
  ack(await act());
  expect(hp()).toBe(31);
  expect(gm.view.log!.at(-1)).toMatchObject({ by: 'gm', actor: hero, cause: 'battle', outcome: { results: [{ id: foe, hit: true, amount: 9 }] } });
  expect(token(player).actions?.action).toBe('used');
  expect(player.view.outcome).toMatchObject({ actor: hero, results: [{ id: foe, damage: { total: 9 } }] });
  expect(player.view.outcome!.results[0]).not.toHaveProperty('applied');
  expect(await act()).toEqual(refused('access'));
  for (const client of [player, tv, guest]) expect(seen(client)).not.toContain(offered.cards[0]!.id);
  expect(JSON.stringify([gm.view.preview, gm.view.live])).not.toContain(offered.cards[0]!.id);
  ack(await gm.send({ type: 'undo', id: gm.view.outcome!.id }));
  expect([hp(), token(player).actions?.action]).toEqual([40, null]);
});

it('ГМ колдует за героя: спасбросок моба бросает стол, вопроса нет', async () => {
  const { gm, cast, hp, hero } = await lead();
  random.mockReturnValue(3);
  ack(await cast());
  random.mockReset();
  // SRD 5.1, с. 176: на 5 уровне 2к8.
  expect(gm.view.prompts).toBeUndefined();
  expect(hp()).toBe(34);
  expect(gm.view.log!.at(-1)).toMatchObject({ by: 'gm', actor: hero, cause: 'battle' });
});

it('ГМ тратит ячейку и запас героя, проверяет их профиль стола, а не присланные числа', async () => {
  const wound = { ...profile.spells[0]!, id: 'inflict-wounds', level: 1, attack: 9, save: null };
  // A critical hit must not fell the foe here: the table would ask what to do with it.
  const { gm, player, act, cast, hero, bench } = await lead({ foe: { hp: 400, ac: 13 }, more: {
    resources: [{ ...profile.resources[0]!, id: 'action-surge' }],
    abilities: [{ ...profile.abilities[0]!, cost: { res: 'action-surge', n: 1 } }],
    spells: [...profile.spells, wound], slots: { max: [1, 0, 0, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) } } });
  const request = commandFor(gm, hero, wound.id, { targets: [gm.view.tokens.find(t => t.kind === 'mob')!.id] });
  ack(await cast(wound.id));
  expect(token(player).slots!.levels).toEqual([{ level: 1, max: 1, current: 0 }]);
  const surge = commandFor(gm, hero, 'action-surge-1-use');
  ack(await gm.send(surge));
  expect([bench.campaign().sheets![hero]!.profile.resources[0]!.used, player.view.sheet!.resources[0]!.used]).toEqual([1, 1]);
  expect(await gm.send(surge)).toEqual(refused('stale'));
  // «Всплеск действий» дал ещё одно действие, а ячейки больше нет.
  expect(await gm.send(request)).toEqual(refused('stale'));
  expect(gm.view.battle!.find(r => r.id === hero)!.cards.some(c => c.art === wound.id && !c.reason)).toBe(false);
  ack(await act());
  expect(token(gm, hero).actions?.action).toBe('used');
});

it('моб, которого видит только ГМ, не становится целью героя', async () => {
  const { gm, player, tv, act, cast, foe } = await lead();
  ack(await gm.send({ type: 'hide', id: foe, hidden: true }));
  const from = [player.traffic.length, tv.traffic.length];
  expect(await act()).toEqual(refused('access'));
  expect(await cast()).toEqual(refused('access'));
  expect(await act('action-surge-1-use', [foe])).toEqual(refused('access'));
  expect([player.traffic.length, tv.traffic.length]).toEqual(from);
  expect(player.view.sheet!.resources[0]!.used).toBe(0);
});

it('из игрока и ГМа проходит первый, второй узнаёт, что числа устарели', async () => {
  for (const first of ['player', 'gm'] as const) {
    const { gm, player, foe, hero, hp } = await lead();
    const late = commandFor(gm, hero, 'bow', { targets: [foe] });
    const phone = commandFor(player, hero, 'bow', { targets: [foe] });
    dice(10, 10, 5);
    ack(first === 'player' ? await player.send(phone) : await gm.send(late));
    const second = first === 'player' ? await gm.send(late) : await player.send(phone);
    expect(second).toEqual(refused('stale'));
    expect([hp(), gm.view.log!.filter(entry => entry.cause === 'battle').length]).toEqual([31, 1]);
  }
});

it('не в ход героя, под заставкой и с чужой сцены отказ', async () => {
  const { gm, player, foe, turn, hero } = await lead();
  const asGM = commandFor(gm, hero, 'bow', { targets: [foe] });
  const asHero = commandFor(player, hero, 'bow', { targets: [foe] });
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(await gm.send(asGM)).toEqual(refused('paused'));
  ack(await gm.send({ type: 'curtain', closed: false }));
  await turn(foe);
  expect(gm.view.battle?.find(b => b.id === hero)?.cards.some(c => c.arm === 'bow' && !c.reason)).toBeFalsy();
  expect([await gm.send(asGM), await player.send(asHero)]).toEqual([refused('stale'), refused('stale')]);
  await turn(hero);
  ack(await gm.send({ type: 'createScene', name: 'Подвал', music: null }));
  expect(token(gm, hero)).toBeDefined();
  expect(await gm.send({ ...asGM, context: gm.view.locationId })).toEqual(refused('party'));
  expect(token(player).actions?.action).toBeNull();
});

it('за героя без листа ГМ ходит общими действиями', async () => {
  const { gm, friend, turn } = await lead();
  await turn(friend);
  ack(await gm.send({ type: 'action', id: friend, change: { kind: 'dash' }, revision: actionsOf(token(gm, friend)).revision, initiativeRevision: gm.view.initiative!.revision }));
  expect(actionsOf(token(gm, friend)).action).toBe('dash');
  expect(gm.view.log!.at(-1)).toMatchObject({ by: 'gm', actor: friend });
});

it('тайный бросок ГМа за героя не узнаёт и сам игрок', async () => {
  const melee: HeroProfile['attacks'][number] = { ...profile.attacks[0]!, id: 'blade', reach: 5, range: undefined };
  const { gm, player, tv, act, answer, foe } = await lead({ foe: { hp: 3, ac: 13 }, more: { attacks: [melee] } });
  const from = player.traffic.length;
  dice(10, 5);
  ack(await act('blade', [foe], true));
  // «Оглушить» спрашивают у того, кто бросал. PHB RU с. 198.
  expect(gm.view.prompts).toMatchObject([{ kind: 'knockout' }]);
  expect(player.view.prompts).toBeUndefined();
  expect(await answer('kill')).toEqual(refused('stale'));
  ack(await answer('kill', gm));
  expect(gm.view.outcome).toMatchObject({ private: true, results: [{ id: foe, amount: 9 }] });
  expect(gm.view.log!.at(-1)).toMatchObject({ by: 'gm', outcome: { private: true } });
  for (const client of [player, tv]) expect(client.traffic.slice(from).some(m => m.type === 'view' && !!m.view.outcome)).toBe(false);
});

it('подписи не меняют сборку, а герой прежней сборки получает их при возврате за стол', async () => {
  const captioned: HeroProfile = { ...profile, attacks: [{ ...profile.attacks[0]!, name: 'Длинный лук', art: 'item:longbow' }],
    abilities: [{ ...profile.abilities[0]!, name: 'Всплеск действий', art: 'feature:action-surge-1-use', replacesAttack: true, aim: { range: 'self', harmful: false } }],
    spells: [{ ...profile.spells[0]!, name: 'Священное пламя', range: 60, aoe: { type: 'sphere', size: 5 },
      dice: [{ level: 0, parts: [{ formula: '2к8', kind: 'damage', type: 'radiant' }] }] }] };
  expect(buildTag(captioned)).toBe(buildTag(profile));
  expect(uncaptioned(captioned)).toEqual(profile);
  const { app, gm, code, hero, act, bench } = await lead();
  ack(await act());
  const enter = async (profile: HeroProfile) => {
    const phone = await connect(app);
    expect(ack(await phone.send({ type: 'join', code, name: profile.name, speed: profile.speed, color: colors[0], profile })).id).toBe(hero);
    return phone;
  };
  const phone = await enter(captioned);
  expect(bench.campaign().sheets![hero]!.profile).toMatchObject({ attacks: captioned.attacks, abilities: captioned.abilities, spells: captioned.spells });
  expect(token(phone).actions?.action).toBe('used');
  // Прежний телефон подписей не присылает и не стирает.
  await enter(profile);
  expect(bench.campaign().sheets![hero]!.profile.attacks).toEqual(captioned.attacks);
  expect(bench.campaign().sheets![hero]!.profile.abilities).toEqual(captioned.abilities);
});
