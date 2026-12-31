import { randomInt } from 'node:crypto';
import { expect, it, vi, type Mock } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import type { StudyPart } from '@vtt/shared/table/field.ts';
import type { Command } from '@vtt/shared/table/protocol.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { ack, connect, database, setup } from './table-fixture.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { answer, play } from './battle-play.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
const refused = (reason: string) => ({ type: 'reject', reason });
type Way = Extract<Command, { type: 'study' }>['way'];

/** У Лии Выживание, Внимательность и Проницательность +4, История и Природа 0. */
async function table(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle({ kind: 'wolf', ...options });
  const { gm, player, hero, foe, turn } = game, context = gm.view.locationId;
  const study = (way: Way, target = foe, by: Client = player) => by.send({ type: 'study', id: hero, target, way, context,
    revision: actionsOf(token(gm, hero)).revision, initiativeRevision: gm.view.initiative?.revision ?? null });
  return { ...game, context, study,
    /** Новый ход героя и бросок с этой гранью. */
    learn: async (way: Way, face: number, target = foe) => { await turn(hero); dice(face); ack(await study(way, target)); return gm.view.outcome!.results[0]!; },
    add: async (kind: string, x: number, y: number, more: object = {}) =>
      ack(await gm.send({ ...monsterDetails(kind)!.mob, type: 'add', hidden: false, at: { x, y }, ...more } as Command)).id!,
    known: (kind: string, parts: StudyPart[]) => gm.send({ type: 'known', kind, parts }),
    undo: async (title: string) => ack(await gm.send({ type: 'undo', id: gm.view.log!.findLast(e => e.title === title)!.id })),
    note: () => gm.view.log!.at(-1)!.notes };
}
const parts = (client: Client, id: string) => Object.keys(client.view.studies![id]!).filter(key => !['ways', 'kind', 'speed', 'none', 'like'].includes(key)).sort();

// TCE RU, с. 148: зверь ПО 1/4, Сл 10. Ступени +5 и +10 — examine.md.
it('осмотр стоит действия и открывает ровно то, что выпало: 9, 10, 15 и 20', async () => {
  const { gm, tv, player, guest, hero, foe, turn, study, learn, note } = await table();
  expect(player.view.studies![foe]).toEqual({ kind: 'Зверь', ways: [{ key: 'lore', skill: 'survival', bonus: 4 },
    { key: 'perception', skill: 'perception', bonus: 4 }, { key: 'insight', skill: 'insight', bonus: 4 }] });
  expect(await learn('lore', 5)).toMatchObject({ id: foe, dc: 10, passed: false, opened: [], check: { total: 9 } });
  expect([parts(player, foe), actionsOf(token(gm, hero)).action, note()]).toEqual([[], 'used', ['Лия: Выживание, 9 против 10, провал']]);
  expect(await study('lore')).toMatchObject({ type: 'reject' });

  expect(await learn('lore', 6)).toMatchObject({ passed: true, opened: ['ac', 'defence'] });
  expect(player.view.studies![foe]).toMatchObject({ ac: 13, defence: [] });
  expect(await learn('lore', 11)).toMatchObject({ opened: ['stats', 'acts'] });
  expect(note()).toEqual(['Лия: Выживание, 15 против 10, открыто: характеристики, действия']);
  expect(player.view.studies![foe]).toMatchObject({ speed: 40, stats: [{ label: 'СИЛ', score: 12, save: 1 }, { label: 'ЛОВ', score: 15, save: 2 }, {}, {}, {}, {}],
    acts: [{ id: 'bite', name: 'Укус', check: { bonus: { fixed: 4 } } }] });
  expect(parts(guest, foe)).toEqual(['ac', 'acts', 'defence', 'stats']);
  expect(await learn('lore', 16)).toMatchObject({ opened: ['traits', 'hp', 'wound'] });
  expect(player.view.studies![foe]).toMatchObject({ hp: { current: 11, max: 11 }, wound: 'whole',
    traits: [{ name: 'Острый слух и нюх' }, { name: 'Тактика стаи', text: expect.stringContaining('с преимуществом') }] });
  // Второй раз то же самое: нового нет, действие потрачено.
  expect(await learn('lore', 16)).toMatchObject({ passed: true, opened: [] });
  expect([note(), actionsOf(token(gm, hero)).action]).toEqual([['Лия: Выживание, 20 против 10, ничего нового'], 'used']);

  // Свой итог видит бросавший, сложность и исход — только мастер, знание о виде — все.
  expect(player.view.outcome!.results).toEqual([{ id: foe, check: expect.objectContaining({ total: 20 }), opened: [] }]);
  for (const field of ['"dc"', '"passed"', '"known"']) expect(JSON.stringify(player.view.outcome), field).not.toContain(field);
  expect([guest.view.outcome, tv.view.outcome]).toEqual([undefined, undefined]);
  expect([tv.view.studies, gm.view.studies![foe]!.ways]).toEqual([undefined, []]);
  await turn(foe);
  expect(await study('lore')).toEqual(refused('access'));
});

it('узнали одного — знают весь вид: второй волк, новый бой, перезапуск. Другой вид закрыт', async () => {
  const path = database(), game = await table({ path }), { gm, player, hero, foe, learn, add, known, undo, turn } = game;
  const second = await add('wolf', 5, 4), goblin = await add('goblin', 6, 6);
  await learn('lore', 11);
  const { stats, acts, defence, ...rest } = player.view.studies![foe]!;
  // Тяжёлое идёт один раз на одинаковых.
  expect(player.view.studies![second]).toEqual({ ...rest, like: foe });
  expect([!!stats && !!acts && !!defence, parts(player, goblin)]).toEqual([true, []]);
  expect(JSON.stringify(player.view.studies![goblin])).not.toMatch(/score|bonus":\{|"ac"/);
  await turn(null);
  expect(await known('srd:wolf', ['ac', 'mood'])).toEqual(refused('invalid'));
  expect(await game.guest.send({ type: 'known', kind: 'srd:wolf', parts: ['hp'] })).toEqual(refused('access'));

  // Мастер закрыл КД, отмена вернула.
  ack(await known('srd:wolf', ['defence', 'stats']));
  expect([parts(player, foe), gm.view.known]).toEqual([['defence', 'stats'], { 'srd:wolf': ['defence', 'stats'] }]);
  await undo('Знание о враге');
  expect(parts(player, foe)).toEqual(['ac', 'acts', 'defence', 'stats']);

  ack(await gm.send({ type: 'remove', id: foe }));
  await game.app.close();
  const { app, gm: again } = await setup(path), phone = await connect(app);
  ack(await phone.send({ type: 'login', key: game.login.key! }));
  expect(parts(phone, second)).toEqual(['ac', 'acts', 'defence', 'stats']);
  ack(await again.send({ type: 'turn', id: hero }));
  expect(parts(phone, second)).toEqual(['ac', 'acts', 'defence', 'stats']);
});

it('отмена осмотра возвращает и действие, и знание', async () => {
  const { gm, player, hero, foe, learn, undo } = await table();
  await learn('perception', 6);
  expect([parts(player, foe), actionsOf(token(gm, hero)).action]).toEqual([['ac', 'wound'], 'used']);
  await undo('Осмотр');
  expect([parts(player, foe), actionsOf(token(gm, hero)).action, gm.view.known]).toEqual([[], null, undefined]);
});

// SRD 5.1, с. 306: иммунитет к яду, «от немагических атак без адамантина» — только словами.
it('защита: безусловное значками, с условием словами. Открытое мастером прежним способом видно и здесь', async () => {
  const { gm, player, foe, known, add } = await table({ kind: 'gargoyle' });
  expect(gm.view.studies![foe]).toMatchObject({ kind: 'Элементаль', ac: 15, hp: { current: 52, max: 52 }, wound: 'whole', speed: 30, ways: [] });
  ack(await known('srd:gargoyle', ['defence']));
  expect(player.view.studies![foe]).toMatchObject({ defence: [{ type: 'poison', how: 'immune' }], guard:
    'Сопротивление — дробящий, колющий и рубящий от немагических атак без адамантина · Иммунитет к состояниям — истощён, окаменел, отравлен' });
  // Моба без записи и типа знать нечем, и характеристик у стола нет.
  const own = await add('wolf', 6, 6, { name: 'Гость', creature: undefined, dossier: undefined, hp: 20, reveal: { health: 'status', ac: true } });
  expect(player.view.studies![own]).toMatchObject({ ac: 13, wound: 'whole', none: ['defence', 'stats', 'acts', 'traits'], ways: [{ key: 'perception' }, { key: 'insight' }] });
  ack(await gm.send({ type: 'health', id: own, revision: token(gm, own).healthRevision ?? 0, change: { kind: 'damage', amount: 16 } }));
  expect([player.view.studies![own]!.wound, gm.view.studies![own]!.wound]).toEqual(['hurt', 'barely']);
});

// Проницательность: Сл 10 + Харизма врага, у волка −2.
it('намерение называет мастер: бой не ждёт, после хода врага ответ исчезает', async () => {
  const { gm, tv, player, guest, hero, foe, turn, learn, study } = await table();
  expect(await learn('insight', 3)).toMatchObject({ dc: 8, passed: false, opened: [] });
  expect(gm.view.prompts).toBeUndefined();
  for (const _ of [1, 2]) expect(await learn('insight', 4)).toMatchObject({ dc: 8, passed: true, opened: ['mood'] });
  expect(gm.view.prompts).toMatchObject([{ kind: 'mood', to: foe, by: hero, label: 'Намерение', choices: [{ id: 'done' }] }]);
  expect([player.view.prompts, tv.view.prompts]).toEqual([undefined, undefined]);
  const mood = (text: string | null, id = foe) => gm.send({ type: 'mood', id, text });
  expect(await mood('Устал', hero)).toEqual(refused('access'));
  ack(await gm.send({ type: 'advance', id: hero, revision: gm.view.initiative!.revision }));
  ack(await mood('Хочет сбежать'));
  expect([gm.view.prompts, player.view.studies![foe]!.mood, guest.view.studies![foe]!.mood]).toEqual([undefined, 'Хочет сбежать', 'Хочет сбежать']);
  await turn(foe);
  expect(player.view.studies![foe]!.mood).toBe('Хочет сбежать');
  await turn(hero);
  expect([player.view.studies![foe]!.mood, token(gm, foe).mood]).toEqual([undefined, undefined]);

  // Вне боя бесплатно, и ответ стоит, пока мастер его не снимет.
  await turn(null);
  dice(15);
  ack(await study('insight'));
  ack(await mood(null));
  expect(gm.view.prompts).toBeUndefined();
  ack(await mood('Голоден'));
  expect(player.view.studies![foe]!.mood).toBe('Голоден');
  ack(await mood(null));
  expect(player.view.studies![foe]!.mood).toBeUndefined();
});

it('ответ о намерении помечен тому, кто спросил, и каждому из спросивших', async () => {
  const path = database(), game = await table({ path }), { gm, tv, player, guest, hero, friend, foe, turn, learn, undo } = game;
  const mood = (text: string) => gm.send({ type: 'mood', id: foe, text }), asked = () => [player, guest].map(client => client.view.moods?.[foe] !== undefined);
  await learn('insight', 15);
  expect([gm, tv, player, guest].map(client => client.view.moods)).toEqual([undefined, undefined, undefined, undefined]);
  ack(await mood('Ждёт'));
  expect([asked(), tv.view.moods, guest.view.studies![foe]!.mood]).toEqual([[true, false], undefined, 'Ждёт']);
  const first = player.view.moods![foe]!;
  await undo('Намерение врага');
  expect([asked(), gm.view.prompts]).toEqual([[false, false], [expect.objectContaining({ kind: 'mood', to: foe, by: hero })]]);

  // Второй спросил раньше, чем мастер ответил первому: карточка одна, ответ обоим.
  await turn(friend);
  dice(20);
  ack(await guest.send({ type: 'study', id: friend, target: foe, way: 'insight', context: game.context, revision: actionsOf(token(gm, friend)).revision,
    initiativeRevision: gm.view.initiative!.revision }));
  expect(gm.view.prompts).toMatchObject([{ kind: 'mood', to: foe, by: friend }]);
  ack(await mood('Ждёт'));
  expect([asked(), player.view.moods![foe]! > first]).toEqual([[true, true], true]);

  // Новый вопрос снимает прежний ответ. Мастер вправе промолчать или назвать снова.
  await learn('insight', 15);
  ack(await gm.send({ type: 'mood', id: foe, text: null }));
  expect([gm.view.prompts, player.view.moods]).toEqual([undefined, undefined]);
  await learn('insight', 15);
  ack(await mood('Ждёт'));
  const { moods } = player.view;
  expect(moods![foe]).toBeGreaterThan(first);
  // Спрятанный враг уносит и слова, и отметку.
  ack(await gm.send({ type: 'hide', id: foe, hidden: true }));
  expect([player.view.studies, player.view.moods]).toEqual([undefined, undefined]);
  ack(await gm.send({ type: 'hide', id: foe, hidden: false }));

  await game.app.close();
  const { app, gm: again } = await setup(path), phone = await connect(app);
  ack(await phone.send({ type: 'login', key: game.login.key! }));
  expect(phone.view.moods).toEqual(moods);
  ack(await again.send({ type: 'turn', id: foe }));
  ack(await again.send({ type: 'turn', id: hero }));
  expect([phone.view.moods, token(again, foe).moodTo]).toEqual([undefined, undefined]);
});

it('осмотр своими кубиками; о том, кого не видно, не узнать ничего', async () => {
  const { gm, player, hero, foe, turn, study, add } = await table();
  const hidden = await add('goblin', 7, 7, { hidden: true });
  await turn(hero);
  expect([await study('lore', hidden), player.view.studies![hidden]]).toEqual([refused('access'), undefined]);
  expect(await study('lore', hero)).toEqual(refused('access'));
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  ack(await study('lore'));
  const prompt = player.view.prompts![0]!;
  // Телефон после броска возвращается к осмотру этого врага.
  expect(prompt).toMatchObject({ kind: 'study', label: 'Выживание', target: foe, plan: { groups: [{ flat: 4 }] } });
  expect(prompt).not.toHaveProperty('dc');
  ack(await player.send({ type: 'answerPrompt', id: hero, prompt: prompt.id, choice: 'roll', context: gm.view.locationId, roll: { by: 'hand', faces: [11] } }));
  expect(parts(player, foe)).toEqual(['ac', 'acts', 'defence', 'stats']);
});

// Р-13. PHB RU, с. 292: парализованный проваливает спасброски Силы и Ловкости.
it('просьба о спасброске: герою вопрос, парализованному провал, мобу бросок, который видит мастер', async () => {
  const { gm, tv, player, guest, hero, friend, foe } = await table();
  const ask = (rest: object) => gm.send({ type: 'askCheck', ids: [hero, friend], dc: 37, secret: false, ...rest } as Command);
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [friend], what: { condition: 'paralyzed' }, from: hero } } as Command));
  ack(await ask({ save: 'dex' }));
  expect(gm.view.prompts).toMatchObject([{ kind: 'save', asked: true, to: hero, dc: 37, ability: 'dex', plan: { kind: 'save', groups: [{ flat: 3 }] } }]);
  expect(gm.view.log!.findLast(e => e.notes)!.notes).toEqual(['Ивар: спасбросок · Ловкость, провал без броска']);
  expect([player.view.prompts?.length, guest.view.prompts]).toEqual([1, undefined]);
  expect(JSON.stringify([player.traffic, guest.traffic, tv.traffic], (key, value) => key === 'battle' ? undefined : value)).not.toMatch(/"dc"|[:,[]37[,}\]]/);
  for (const wrong of [{}, { save: 'dex', skill: 'stealth' }]) expect(await ask(wrong)).toEqual(refused('invalid'));

  // Волк: Ловкость +2.
  expect(await ask({ ids: [foe], skill: 'stealth' })).toEqual(refused('access'));
  expect(await ask({ ids: [foe, hero], save: 'dex' })).toEqual(refused('access'));
  const before = [player, guest, tv].map(c => c.traffic.length);
  dice(9);
  ack(await ask({ ids: [foe], save: 'dex', dc: 11 }));
  expect(gm.view.outcome).toMatchObject({ actor: foe, label: 'Спасбросок · Ловкость', results: [{ id: foe, save: { total: 11 } }] });
  [player, guest, tv].forEach((client, i) => expect(JSON.stringify(client.traffic.slice(before[i]))).not.toContain('Спасбросок'));
});

it('своего призванного зверя хозяин не изучает и видит его числа, группа видит его хиты и защиту', async () => {
  const { gm, player, guest, tv, hero, turn } = await battle({ kind: 'wolf', more: { slots: { max: [4, 3, 2, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) },
    spells: [...profile.spells, { ...profile.spells[0]!, id: 'conjure-animals', level: 3, save: null }] } });
  await turn(hero);
  ack(await play(player, hero, 'conjure-animals', { point: { x: 3, y: 6 } }));
  for (let n = 0; n < 9 && player.view.prompts?.length; n++) { const [ask] = player.view.prompts; ack(await answer(player, ask!.choices[0]!.id)); }
  const pet = gm.view.tokens.find(t => t.master?.id === hero)!;
  expect(player.view.studies![pet.id]).toMatchObject({ ways: [], ac: pet.stats!.ac, hp: { current: pet.health!.max, max: pet.health!.max } });
  // Числа вида из книги: у «Волка» ли он выбран или другой зверь, хозяин читает его действия.
  expect(player.view.studies![pet.id]!.acts!.length).toBeGreaterThan(0);
  expect(player.view.studies![pet.id]!.stats).toHaveLength(6);
  // Числа своего спутника открыты группе.
  expect(token(guest, pet.id).enemy).toMatchObject({ hp: { mode: 'exact' }, ac: pet.stats!.ac });
  expect(JSON.stringify(tv.view.studies ?? {})).toBe('{}');
  // В его ход у хозяина та же дуга: spec/04-screens.md, «Призванное существо».
  ack(await play(player, hero, /Приказ/));
  await turn(pet.id);
  expect(player.view.battle?.find(row => row.id === pet.id)?.cards.some(card => card.art === 'mob:bite' && !card.reason), JSON.stringify(player.view.battle?.map(b => [b.id === pet.id, b.cards.map(c => [c.name, c.reason])]))).toBe(true);
});
