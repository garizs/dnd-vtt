import { expect, it } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { footprint, sizeOf, span } from '@vtt/shared/table/footprint.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { answer, play } from './battle-play.ts';
import { rowOf } from './spell-fixture.ts';
import { ack, database, lastSave, setup, withoutIds } from './table-fixture.ts';

// Размер на поле. Считает его Core, здесь проверяем, что стол не теряет и не удваивает ответ: PHB 191–192, 284.
const slots: HeroProfile['slots'] = { max: [4, 3, 3, 1, 0, 0, 0, 0, 0], used: Array(9).fill(0) };
const grown = { options: { 'choice:enlarge-reduce': ['option:enlarge-reduce-enlarge'] } };
const at = ({ x, y }: Token) => [x, y];
const undo = (gm: Client) => gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id });

async function table(path?: string) {
  const game = await battle({ path, more: { slots, spells: [...profile.spells, rowOf('enlarge-reduce', 7, 'wizard'), rowOf('polymorph', 7, 'wizard')] } });
  const { gm, tv, player, guest, hero } = game, screens = [gm, tv, player, guest];
  return { ...game, screens, sizes: () => screens.map(s => span(token(s, hero))),
    async grow(to = hero) {
      ack(await play(player, hero, 'enlarge-reduce', { targets: [to], ...grown }));
      for (let n = 0; n < 5 && gm.view.prompts?.length; n++) {
        const q = gm.view.prompts[0]!, by = q.to === hero ? player : q.to === game.friend ? guest : gm;
        ack(await answer(by, by.view.prompts![0]!.choices.find(c => /Согласиться/.test(c.label ?? ''))?.id ?? by.view.prompts![0]!.choices[0]!.id));
      }
    } };
}

it('увеличенный герой занимает четыре клетки на всех экранах, на них никого не поставить, а после он снова на одной', async () => {
  const { gm, tv, player, hero, friend, foe, sizes, grow, put } = await table();
  await grow();
  // Справа вплотную гоблин, поэтому герой раздался влево.
  expect([sizes(), at(token(gm, hero)), at(token(tv, hero))]).toEqual([[2, 2, 2, 2], [1, 4], [1, 4]]);
  // Свой размер у фигуры остаётся, мастер видит и то и другое.
  expect([token(gm, hero).size, sizeOf({ figure: token(gm, hero).figure })]).toEqual(['large', 'medium']);
  expect(footprint(token(player, hero))).toHaveLength(4);
  const { x, y } = token(gm, friend);
  expect(await gm.send({ type: 'move', id: friend, turn: gm.view.turn, relocate: true, from: { x, y }, at: { x: 2, y: 5 } })).toMatchObject({ type: 'reject', reason: 'occupied' });
  await put(friend, 1, 6);
  expect(at(token(gm, foe))).toEqual([3, 4]);
  const uid = token(player, hero).effects!.find(e => e.concentration)!.uid;
  ack(await player.send({ type: 'releaseFocus', id: hero, context: player.view.locationId, uid }));
  expect([sizes(), token(gm, hero).size]).toEqual([[1, 1, 1, 1], undefined]);
  await put(friend, 2, 5);
});

it('между стенами хода расти некуда: размер прежний, остальное действует, а мастеру и хозяину сказано почему', async () => {
  const { gm, player, hero, sizes, grow } = await table();
  for (const y of [4, 5]) ack(await gm.send({ type: 'terrain', context: gm.view.locationId, revision: gm.view.terrainRevision ?? 0, mapRevision: gm.view.mapRevision ?? 0,
    change: { kind: 'draw', material: 'wall', points: [{ x: 0, y }, { x: 9, y }] } }));
  await grow();
  expect([sizes(), at(token(gm, hero))]).toEqual([[1, 1, 1, 1], [2, 4]]);
  for (const screen of [gm, player]) expect(token(screen, hero).effects!.flatMap(e => e.signs ?? []).map(s => s.say)).toContain('не хватило места, размер прежний');
});

it('выросший ходит всеми четырьмя клетками: стена поперёк них не пускает, без неё шаг проходит', async () => {
  const { gm, player, hero, grow, step } = await table();
  await grow();
  const wall = { kind: 'draw' as const, material: 'wall' as const, points: [{ x: 0, y: 5 }, { x: 1, y: 5 }] };
  ack(await gm.send({ type: 'terrain', context: gm.view.locationId, revision: gm.view.terrainRevision ?? 0, mapRevision: gm.view.mapRevision ?? 0, change: wall }));
  expect(await step()).toMatchObject({ type: 'reject' });
  ack(await undo(gm));
  ack(await step());
  expect([at(token(gm, hero)), at(token(player, hero)), span(token(player, hero))]).toEqual([[0, 4], [0, 4], 2]);
});

it('сохранение, отмена и другая карта размер не теряют и не удваивают', async () => {
  const path = database(), { app, gm, hero, sizes, grow } = await table(path), home = gm.view.activeId!;
  await grow();
  const stood = at(token(gm, hero));
  ack(await undo(gm));
  expect([sizes(), at(token(gm, hero))]).toEqual([[1, 1, 1, 1], [2, 4]]);
  await grow();
  expect([sizes(), at(token(gm, hero))]).toEqual([[2, 2, 2, 2], stood]);
  const cave = ack(await gm.send({ type: 'createScene', name: 'Пещера', music: null })).id!;
  ack(await gm.send({ type: 'showScene', id: cave }));
  expect(sizes()).toEqual([2, 2, 2, 2]);
  ack(await gm.send({ type: 'showScene', id: home }));
  expect([sizes(), at(token(gm, hero))]).toEqual([[2, 2, 2, 2], stood]);
  await app.close();
  const again = await setup(path);
  expect([token(again.gm, hero).size, span(token(again.tv, hero)), at(token(again.gm, hero))]).toEqual(['large', 2, stood]);
  expect(lastSave(path).scenes.find(s => s.id === home)!.engine!.actors[hero]!.size).toBe('medium');
  // Конец боя снимает минутное заклинание, и вместе с ним уходит рост.
  ack(await again.gm.send({ type: 'turn', id: hero }));
  expect(span(token(again.gm, hero))).toBe(2);
  ack(await again.gm.send({ type: 'turn', id: null }));
  expect([token(again.gm, hero).size, token(again.gm, hero).effects, at(token(again.gm, hero))]).toEqual([undefined, undefined, stood]);
});

it('мастер меняет свой размер увеличенной фигуры: увеличение считается от нового', async () => {
  const { gm, foe, grow, put } = await table();
  await put(foe, 6, 4);
  await grow(foe);
  const goblin = token(gm, foe);
  expect([goblin.figure!.size, sizeOf(goblin)]).toEqual(['small', 'medium']);
  ack(await gm.send({ type: 'figure', id: foe, revision: goblin.figureRevision ?? 0, figure: { ...goblin.figure!, size: 'medium' } }));
  expect([token(gm, foe).figure!.size, sizeOf(token(gm, foe)), span(token(gm, foe))]).toEqual(['medium', 'large', 2]);
});

it('чужой облик крупнее: медведь стоит на четырёх клетках, потом снова герой на одной', async () => {
  const { gm, player, guest, friend, hero, tv } = await table();
  ack(await play(player, hero, 'polymorph', { targets: [friend], form: 'creature:brown-bear' }));
  for (let n = 0; n < 5 && guest.view.prompts?.length; n++) ack(await answer(guest, guest.view.prompts[0]!.choices.find(c => /Согласиться/.test(c.label ?? ''))?.id ?? guest.view.prompts[0]!.choices[0]!.id));
  expect([gm, tv, guest].map(s => span(token(s, friend)))).toEqual([2, 2, 2]);
  ack(await player.send({ type: 'releaseFocus', id: hero, context: player.view.locationId, uid: token(player, hero).effects!.find(e => e.concentration)!.uid }));
  expect([gm, tv, guest].map(s => span(token(s, friend)))).toEqual([1, 1, 1]);
});

it('половины желе нарисованы по бестиарию и на размер меньше, а имя и рисунок неопознанного игрокам не открывают', async () => {
  const split = async (told: boolean) => {
    const game = await battle({ kind: 'ochre-jelly', foe: { at: { x: 6, y: 4 }, ...(!told && { name: 'Слизь', reveal: { name: false } }) } }), { gm, tv, player, foe, health } = game;
    ack(await health(foe, { kind: 'damage', amount: 5, types: ['slashing'] }));
    for (let n = 0; n < 5 && gm.view.prompts?.length; n++) ack(await answer(gm, gm.view.prompts[0]!.choices.find(c => !c.pass)!.id));
    return { gm, tv, player, halves: (s: Client) => s.view.tokens.filter(t => t.kind === 'mob') };
  };
  const open = await split(true);
  for (const screen of [open.gm, open.tv, open.player]) expect(open.halves(screen).map(t => [t.art, span(t)])).toEqual([['spell:acid-splash', 1], ['spell:acid-splash', 1]]);
  expect(open.halves(open.gm).map(t => t.stats?.creature?.srd)).toEqual(['ochre-jelly', 'ochre-jelly']);
  const kept = await split(false);
  expect(kept.halves(kept.gm).map(t => t.name.replace(/ \d$/, ''))).toEqual(['Слизь', 'Слизь']);
  for (const screen of [kept.tv, kept.player]) {
    expect(kept.halves(screen).map(t => [t.name, t.art, t.portrait])).toEqual([['???', undefined, null], ['???', undefined, null]]);
    expect(withoutIds(JSON.stringify(screen.view))).not.toMatch(/желе|jelly|Слизь|acid-splash/i);
  }
});
