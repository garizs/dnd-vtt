import { answer, play } from './battle-play.ts';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { buildTag } from '@vtt/shared/table/reconcile.ts';
import { exportCampaign, importCampaign } from '../src/archive.ts';
import { pointList, runPointJob } from '../src/point-store.ts';
import { ack, connect, database, edit, lastSave, setup } from './table-fixture.ts';
import { battle, type Client } from './battle-fixture.ts';

type Card = HeroProfile['abilities'][number];
/** Как карточку записала прежняя сборка: отметки replacesAttack нет. */
const card = (key: string, name: string): Card => ({ id: key + '#0', key, name, economy: 'action', cost: null, perTurn: null, addsAction: false, grants: 0 });
const cards = [card('base:grapple', 'Захват'), card('base:shove', 'Толчок'), card('sun-soul-radiant-sun-bolt', 'Луч сияющего солнца')];

/** Бой начат прежней сборкой, ход героя, программа закрыта. */
async function saved() {
  const path = database(), { app, login, hero, foe, turn } = await battle({ path, more: { attacksPerAction: 2, abilities: cards }, foe: { hp: 100, ac: 15 } });
  await turn(hero);
  await app.close();
  return { path, key: login.key!, hero, foe };
}
/** Действует игрок с телефона или ГМ за него: номера состояний у каждого из своего вида. */
function acting(by: Client, hero: string, foe: string, gm: Client) {
  return {
    strike: () => play(by, hero, 'bow', { targets: [foe] }),
    use: async ({ name }: Card) => {
      const result = await play(by, hero, name!, { targets: [foe] });
      if (result.type === 'ack' && gm.view.prompts?.[0]?.to === foe) ack(await answer(gm, /Акробатика|Атлетика/i));
      if (result.type === 'ack' && by.view.prompts?.[0]?.to === hero) ack(await answer(by, /ничком|сбить/i));
      return result;
    },
  };
}

// PHB 2014 p. 195, XGE p. 43.
it('герой, севший за стол до обновления, после обычного возврата телефона бьёт и хватает в любом порядке', async () => {
  for (const own of cards) for (const first of ['strike', 'use'] as const) {
    const { path, key, hero, foe } = await saved(), before = lastSave(path).sheets![hero]!.profile;
    const { app, gm } = await setup(path), phone = await connect(app);
    // Телефон возвращается сам, по сохранённому ключу. Профиля он не присылает.
    ack(await phone.send({ type: 'login', key }));
    const { strike, use } = acting(phone, hero, foe, gm), spent = () => 2 - lastSave(path).scenes[0]!.engine!.actors[hero]!.turn.attacks;
    const ability = async () => {
      ack(await use(own));
    };
    if (first === 'strike') ack(await strike()); else await ability();
    expect(spent(), own.name).toBe(1);
    if (first === 'strike') await ability(); else ack(await strike());
    expect(spent(), own.name).toBe(2);
    expect(await use(own)).toMatchObject({ type: 'reject' });
    expect(await strike()).toMatchObject({ type: 'reject' });
    expect(spent()).toBe(2);
    await app.close();
    const after = lastSave(path).sheets![hero]!.profile;
    expect(buildTag(after)).toBe(buildTag(before));
    expect(after).toMatchObject({ hp: before.hp, resources: before.resources, slots: before.slots });
  }
}, 60_000);

it('прежняя сборка закрыта после удара: счёт атак остаётся, захват занимает вторую, отмена возвращает её', async () => {
  const { path, key, hero, foe } = await saved();
  const earlier = await setup(path), before = await connect(earlier.app);
  ack(await before.send({ type: 'login', key }));
  ack(await acting(before, hero, foe, earlier.gm).strike());
  await earlier.app.close();
  const { app, gm } = await setup(path), phone = await connect(app);
  ack(await phone.send({ type: 'login', key }));
  const { use } = acting(phone, hero, foe, gm), spent = () => 2 - lastSave(path).scenes[0]!.engine!.actors[hero]!.turn.attacks;
  expect(spent()).toBe(1);
  ack(await use(cards[0]!));
  expect(spent()).toBe(2);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(spent()).toBe(1);
  ack(await use(cards[1]!));
  expect([spent(), (await use(cards[0]!)).type]).toEqual([2, 'reject']);
});

it('возврат к сохранению прежней сборки: второй удар идёт на захват', async () => {
  const { path, key, hero, foe } = await saved(), job = { file: path, game: 'home', folder: join(dirname(path), 'old-points', 'home'), empty: '{}' };
  runPointJob({ kind: 'copy', ...job, rows: [{ kind: 'auto' }] });
  const { id } = pointList(job.folder, 'home').points[0]!;
  const { app, gm, bench } = await setup(join(runPointJob({ kind: 'restore', ...job, id }).restored!, 'rehearsal.sqlite')), phone = await connect(app);
  ack(await phone.send({ type: 'login', key }));
  const { strike, use } = acting(phone, hero, foe, gm);
  ack(await strike());
  ack(await use(cards[0]!));
  expect(bench.campaign().scenes[0]!.engine!.actors[hero]!.turn).toMatchObject({ action: 0, attacks: 0 });
});

it('герой прежней сборки из ZIP хватает вместо второй атаки, когда за него действует ГМ', async () => {
  const { path, hero, foe } = await saved(), other = database();
  await (await setup(other)).app.close();
  const from = new DatabaseSync(path), to = new DatabaseSync(other);
  const campaign = await importCampaign(exportCampaign(from, lastSave(path)), to);
  from.close();
  to.close();
  edit(other, draft => {
    for (const key of Object.keys(draft)) delete (draft as unknown as Record<string, unknown>)[key];
    Object.assign(draft, campaign, { curtain: false });
  });
  const { gm, bench } = await setup(other), { strike, use } = acting(gm, hero, foe, gm);
  expect(bench.campaign().sheets![hero]!.profile.abilities[0]).not.toHaveProperty('replacesAttack');
  ack(await strike());
  ack(await use(cards[0]!));
  expect(bench.campaign().scenes[0]!.engine!.actors[hero]!.turn).toMatchObject({ action: 0, attacks: 0 });
  expect(await use(cards[0]!)).toMatchObject({ type: 'reject' });
});
