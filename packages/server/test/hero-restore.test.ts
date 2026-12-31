import { masterView } from '../src/battle-flags.ts';
import { expect, it } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { undescribed } from '../src/fields.ts';
import { heroTag } from '../src/hero-back.ts';
import { restoreHero } from '../src/heroes.ts';
import { currentScene, type Campaign } from '../src/locations.ts';
import { compare, revertChanges } from '../src/revert.ts';
import { packSource } from '../src/saved-hero.ts';
import { parseCampaign } from '../src/validate-campaign.ts';
import { portableCampaign } from '../src/archive.ts';
import { battle, copyOf, fromFile, profile, token } from './battle-fixture.ts';
import { ack, database, lastSave } from './table-fixture.ts';

const thing = (uid: string, name: string): NonNullable<HeroProfile['inventory']>[number] =>
  ({ uid, baseId: null, magicId: null, custom: { name }, qty: 1, equipped: false, attuned: false });
const packs = { inventory: [thing('rope', 'Верёвка')], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 };
const own: HeroProfile = { ...profile, ...packs };
/** Герой после точки: уровень, меч, другие ячейки. */
const later: HeroProfile = { ...own, level: 6, ac: 18, hp: { current: 30, max: 70, temp: 0 }, xp: 500, inventory: [...packs.inventory, thing('sword', 'Меч')],
  slots: { max: [4, 2, 0, 0, 0, 0, 0, 0, 0], used: [2, 0, 0, 0, 0, 0, 0, 0, 0] } };

/** Сохранение, где у героя 48 из 60 и яд на десять раундов, и нынешняя кампания, где он уже другой. */
async function saved({ fight = false, aid = false } = {}) {
  const path = database(), game = await battle({ path, nickname: 'Сова', more: packs }), { gm, player, hero, health, put, turn } = game;
  ack(await health(hero, { kind: 'damage', amount: 12 }));
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { condition: 'poisoned' }, until: [{ minutes: 1 }] } }));
  const point = lastSave(path);
  ack(await gm.send({ type: 'time', minutes: 10 }));
  ack(await player.send(fromFile(hero, later)));
  await put(hero, 6, 6);
  if (fight) await turn(hero);
  if (aid) {
    ack(await gm.send({ type:'effect', change:{ kind:'add', from:game.friend, targets:[hero], what:{ known:'aid', slot:2 } } }));
    ack(await health(hero, { kind:'temp', amount:1 }));
  }
  const now = lastSave(path), shown = currentScene(point);
  const old = { binding: point.sheets![hero]!, token: shown.tokens.find(t => t.id === hero)!, scene: point.activeId, engine: shown.engine!, clock: point.clock ?? 0 };
  return { ...game, now, old };
}
const figure = (campaign: Campaign, id: string) => currentScene(campaign).tokens.find(t => t.id === id)!;
/** Кампания цела: её можно записать, выгрузить и открыть. */
const sound = (campaign: Campaign) => {
  const written = JSON.parse(JSON.stringify(campaign)) as Campaign;
  expect(undescribed(written)).toEqual([]);
  parseCampaign(JSON.parse(JSON.stringify(portableCampaign(written))));
};
const others = (campaign: Campaign, hero: string) => currentScene(campaign).tokens.filter(t => t.id !== hero);

it('вне боя возвращаются лист, хиты, ячейки, эффекты и место, остальные не меняются', async () => {
  const { now, old, hero } = await saved(), draft = structuredClone(now);
  expect(restoreHero(draft, hero, old)).toBeUndefined();
  const binding = draft.sheets![hero]!, { x, y } = old.token;
  expect(figure(draft, hero)).toMatchObject({ x, y, health: { current: 48, max: 60, temp: 0 }, slots: { levels: [{ level: 1, max: 4, current: 4 }] } });
  expect(binding.profile).toMatchObject({ level: 5, ac: 12, xp: 10, inventory: packs.inventory });
  expect(binding.n).toBeGreaterThan(now.sheets![hero]!.n!);
  expect(binding.revision).toBeGreaterThan(now.sheets![hero]!.revision);
  expect(heroTag(binding)).toBe(heroTag(old.binding));
  // Минута яда идёт заново: часы ушли на десять минут.
  const [poison] = masterView(currentScene(draft), hero)!;
  expect(poison).toMatchObject({ conditions:['poisoned'], until:[{ rounds:10 }] });
  expect(now.clock).toBeGreaterThan(old.clock);
  expect(currentScene(draft).engine!.active[0]!.created).toBe(currentScene(draft).engine!.clock.turn);
  expect(others(draft, hero)).toEqual(others(now, hero));
  expect(draft.owners).toEqual(now.owners);
  sound(draft);
});

it('разрешение выше, чем на один уровень от вернувшегося, гаснет, на следующий остаётся', async () => {
  const { now, old, hero } = await saved();
  for (const [given, left] of [[8, undefined], [7, undefined], [6, 6]] as const) {
    const draft = structuredClone(now);
    draft.sheets![hero]!.grow = given;
    expect(restoreHero(draft, hero, old)).toBeUndefined();
    expect(draft.sheets![hero]!.grow).toBe(left);
  }
});

it('клетка занята или показана другая карта: герой стоит, где стоял', async () => {
  const { now, old, hero, foe } = await saved(), { x, y } = old.token;
  const busy = structuredClone(now);
  Object.assign(figure(busy, foe), { x, y });
  expect(restoreHero(busy, hero, old)).toBeUndefined();
  const elsewhere = structuredClone(now);
  expect(restoreHero(elsewhere, hero, { ...old, scene: undefined })).toBeUndefined();
  for (const draft of [busy, elsewhere]) expect(figure(draft, hero)).toMatchObject({ x: 6, y: 6, health: { current: 48 } });
});

it('в бою хиты, эффекты, траты, место и очередь нынешние, вещи и сборка прежние', async () => {
  const { now, old, hero } = await saved({ fight: true }), draft = structuredClone(now);
  expect(restoreHero(draft, hero, old)).toBeUndefined();
  const after = figure(draft, hero);
  expect(after).toMatchObject({ x: 6, y: 6, health: { current: 30, max: 60, temp: 0 }, slots: { levels: [{ level: 1, max: 4, current: 2 }] } });
  expect(currentScene(draft).engine!.active).toEqual(currentScene(now).engine!.active);
  expect([currentScene(draft).turn, currentScene(draft).initiative]).toEqual([currentScene(now).turn, currentScene(now).initiative]);
  expect(draft.sheets![hero]!.profile).toMatchObject({ level: 5, ac: 12, inventory: packs.inventory });
  expect(others(draft, hero)).toEqual(others(now, hero));
  sound(draft);
});

// PHB RU, с. 257. В бою сборка берётся из сохранения, а наложения из текущей сцены.
it('при возврате уровня в бою максимум включает нынешнюю Подмогу ровно один раз', async () => {
  const { now, old, hero } = await saved({ fight: true, aid:true });
  const aid = structuredClone(currentScene(now).engine!.active);
  expect(aid).toHaveLength(1);
  expect(figure(now,hero).health).toEqual({ current:35, max:75, temp:1 });
  expect(restoreHero(now, hero, old)).toBeUndefined();
  expect(figure(now, hero).health).toEqual({ current: 35, max: 65, temp: 1 });
  expect(currentScene(now).engine!.active).toEqual(aid);
  sound(now);
});

it('герой под другим номером фигуры и с другим ником возвращается к нынешним', async () => {
  const { now, old, hero } = await saved(), draft = structuredClone(now), former = '00000000-0000-4000-8000-000000000001';
  const engine = structuredClone(old.engine);
  engine.actors[former] = { ...engine.actors[hero]!, id:former };
  delete engine.actors[hero];
  for (const e of engine.active) {
    if (e.source === hero) e.source = former;
    if (e.bearer === hero) e.bearer = former;
  }
  expect(restoreHero(draft, hero, { ...old, token: { ...old.token, id: former }, engine, binding: { ...old.binding, saved: { ...old.binding.saved!, nickname: 'Филин' } } })).toBeUndefined();
  expect(masterView(currentScene(draft), hero)).toMatchObject([{ on: hero, conditions: ['poisoned'] }]);
  expect(draft.sheets![hero]!.saved!.nickname).toBe('Сова');
  sound(draft);
});

it('знак класса возвращается вместе с листом', async () => {
  const { now, old, hero } = await saved(), draft = structuredClone(now), sign = { size: 'medium', side: 'party' } as const;
  figure(draft, hero).figure = { ...sign, facing: 90, emblem: 'wizard' };
  expect(restoreHero(draft, hero, { ...old, token: { ...old.token, figure: { ...sign, facing: 0, emblem: 'cleric' } } })).toBeUndefined();
  expect(figure(draft, hero).figure).toEqual({ ...sign, facing: 90, emblem: 'cleric' });
  sound(draft);
});

it('возврат отменяется целиком', async () => {
  const { now, old, hero } = await saved(), draft = structuredClone(now), main = now.activeId;
  expect(restoreHero(draft, hero, old)).toBeUndefined();
  const after = JSON.parse(JSON.stringify(draft)) as Campaign, changes = JSON.parse(JSON.stringify(compare(now, after, main)));
  const result = revertChanges(after, changes, main, { acted: () => undefined, touched: () => false, rebuilt: () => false, replaced: () => false });
  if (typeof result === 'string') throw Error(result);
  expect(result.kept).toEqual([]);
  const { health, x, y, name } = figure(now, hero), back = figure(result.draft, hero);
  expect(back).toMatchObject({ health, x, y, name });
  expect(back.slots!.levels).toEqual(figure(now, hero).slots!.levels);
  expect(currentScene(result.draft).engine?.active).toEqual(currentScene(now).engine?.active);
  expect([heroTag(result.draft.sheets![hero]!), result.draft.sheets![hero]!.profile.inventory]).toEqual([heroTag(now.sheets![hero]!), later.inventory]);
});

it('вопрос без ответа, чужой герой и сохранение без копии листа: отказ', async () => {
  const { now, old, hero, friend, foe } = await saved();
  const asked = structuredClone(now);
  currentScene(asked).waiting = { actor:hero } as never;
  const other = { ...old.binding, profile: { ...old.binding.profile, characterId: 'mira' }, saved: { exportedAt: 1, character: packSource(copyOf({ ...own, characterId: 'mira' }, '').character) } };
  const { saved: _copy, ...bare } = old.binding;
  expect([restoreHero(asked, hero, old), restoreHero(structuredClone(now), friend, old), restoreHero(structuredClone(now), foe, old),
    restoreHero(structuredClone(now), hero, { ...old, binding: other }), restoreHero(structuredClone(now), hero, { ...old, binding: bare })])
    .toEqual(['answer', 'stale', 'stale', 'invalid', 'invalid']);
});
