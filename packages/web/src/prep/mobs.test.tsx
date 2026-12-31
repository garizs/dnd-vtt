import { creature, creatures } from '@garizs/dnd-core/data/creatures';
import { blankMob, crOf, editBody, recipeOf, setDanger } from '@garizs/dnd-core/mob';
import { copyAct, editAct } from '@garizs/dnd-core/mob-acts';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { MonsterDetails } from '@vtt/shared/table/bestiary.ts';
import type { OwnMobItem } from '@vtt/shared/table/library.ts';
import { colors, type View } from '@vtt/shared/table/protocol.ts';
import type { Piece, SceneBoard } from '@vtt/shared/table/scenes.ts';
import { GmUi } from '../table/Ui.tsx';
import { prepUrl, readPrep, type PrepAddress } from './address.ts';
import { draftOf } from './act-draft.ts';
import { bookCard, ownCard } from './book-card.ts';
import { steps } from './book-list.ts';
import { applied, bodyOf, cleanName } from './MobBody.tsx';
import { MobLines } from './MobLines.tsx';
import { MobDanger, uncountedText, defenceLines, offenceLines } from './MobDanger.tsx';
import { mobsFile, mobsOf } from './mob-file.ts';
import { mobLibrary, mobSaves } from './mob-saves.ts';
import { ownOf, useMobFile, type OwnRow } from './own-mobs.ts';
import { nowhere, placesOf, standsIn, usedScenes } from './places.ts';
import { Page } from './Prep.tsx';
import { scenesOf } from './scene-list.ts';
import { PrepQueue } from './queue.ts';
import { Trial } from './Trial.tsx';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const view: View = { tokens: [], map: null, turn: null };
const page = (at: PrepAddress) => renderToStaticMarkup(<GmUi><Page at={at} view={view} disabled={false} images={new Map()} queue={new PrepQueue(() => {})} /></GmUi>);
const wolf = creature('wolf')!;
const own = (more: Partial<OwnMobItem> = {}): OwnMobItem => ({ id: 'm', kind: 'mob', name: 'Волк', color: colors[1], note: '', image: null, speed: 40, reach: 5, hp: 11, ac: 13, updatedAt: 1, usedAt: null,
  from: 'Волк', art: 'beast:wolf', recipe: recipeOf(wolf), ...more });
afterEach(() => mobSaves.forget('m'));

it('карточка нетронутой копии: те же числа, действия и особенности, что у книжного моба', () => {
  const summary = { id: 'wolf', name: 'Волк', art: 'beast:wolf', size: 'Средний', type: 'Зверь', cr: '1/4', ac: 13, hp: 11, page: 1 } as MonsterDetails['summary'];
  const { source, color, id, about, ...book } = bookCard({ summary, record: wolf, traits: (wolf.traits ?? []).map(({ name }) => ({ name, text: '' })), text: '' } as unknown as MonsterDetails);
  const { color: mine, id: other, about: said, ...copy } = ownCard(own());
  expect(copy).toEqual(book);
  expect([said, ownCard(applied(own(), { set: 'ac', value: 15 })).about]).toEqual(['Средний · Зверь · опасность 1/4', 'Средний · Зверь · опасность ≈ 1/2']);
  expect(ownCard(own({ recipe: blankMob() })).about).toBe('Средний · Гуманоид · опасность ≈ 1/8');
});

it('тело: числа из рецепта, хиты по правилу возвращаются, пустое имя не стирает прежнее', () => {
  const body = bodyOf(own());
  expect(body).toMatchObject({ type: 'beast', size: 'medium', ac: { value: 13 }, dice: { value: 2 }, hp: { value: 11, rule: 11 }, face: { name: 'Волк', art: 'beast:wolf' } });
  expect([body.speeds[0]!.number?.value, body.speeds[1]!.number, body.scores.map(({ score }) => score.value)]).toEqual([40, null, [12, 15, 12, 3, 12, 6]]);
  const tough = applied(own(), { set: 'hp', value: 30 });
  expect([bodyOf(tough).hp, bodyOf(applied(tough, { set: 'hp', value: null })).hp.value]).toEqual([{ value: 30, min: 1, max: 9999, rule: 11 }, 11]);
  const flying = applied(own(), { set: 'speed', id: 'fly', value: 60 });
  expect([ownCard(flying).speeds, applied(flying, { set: 'speed', id: 'fly', value: null }).recipe.speeds]).toEqual([[{ feet: 40 }, { name: 'Полёт', feet: 60 }], { walk: 40 }]);
  expect([applied(own(), { set: 'name', value: '  ' }).name, applied(own(), { set: 'name', value: ' Вожак ' }).name, cleanName('я'.repeat(50)).length]).toEqual(['Волк', 'Вожак', 32]);
  // Свой рисунок заменяет набранный из книги, и наоборот.
  expect(applied(own({ image: 'data:' }), { set: 'art', value: 'beast:bat' })).toMatchObject({ art: 'beast:bat', image: null });
});

it('мои мобы: отбор по типу и словам, копия стоит рядом, сцены считаются вместе с волнами', () => {
  const row = (name: string, family: string, from?: string) => ({ id: name, name, family, from }) as OwnRow;
  const rows = [row('Волк (10)', 'beast'), row('Ёж', 'beast', 'Крыса'), row('Волк (2)', 'beast'), row('Страж', 'construct'), row('Волк', 'beast')];
  const names = (query: string, kind: string | null = null) => ownOf(rows, { query, kind }).map(({ name }) => name);
  expect([names('волк'), names('еж'), names('крыса'), names('', 'construct'), names('дракон')]).toEqual([['Волк', 'Волк (2)', 'Волк (10)'], ['Ёж'], ['Ёж'], ['Страж'], []]);
  // «Rat» находит книга, а моб сделан из Крысы. Посчитанная опасность отбирается как напечатанная.
  expect(ownOf(rows, { query: 'rat', kind: null }, new Set(['Крыса'])).map(({ name }) => name)).toEqual(['Ёж']);
  const strong = [{ ...row('А', 'beast'), cr: '≈ 2' }, { ...row('Б', 'beast'), cr: '1/2' }, { ...row('В', 'beast'), cr: '≈ 5' }];
  expect([steps.indexOf('2'), steps.indexOf('1/2'), steps.length - 1].map(top => ownOf(strong, { query: '', kind: null, top }).map(({ name }) => name))).toEqual([['А', 'Б'], ['Б'], ['А', 'Б', 'В']]);
});

it('список сцен у моба: волны считаются, бой не вторая сцена, прежние числа только у боя, после копии и удаления верно', () => {
  const origin = { id: 'm', version: 1 }, board = (id: string, ...pieces: Partial<Piece>[]) => [id, { id, pieces } as SceneBoard] as const, where = (id: string, more: object = {}) => ({ id, name: id, music: null, ...more });
  const boards = new Map([board('cave', { origin }, { origin }, { origin, wave: 'w' }), board('run', { origin, stale: true }, { origin }), board('road', { origin: { id: 'x', version: 1 } }, {}), board('copy', { origin }), board('past', { origin })]);
  const seen = { locations: [where('cave', { name: 'Пещера' }), where('run', { template: 'cave', status: 'live', fight: true }), where('road'), where('copy', { name: 'Пещера 2' }), where('past', { template: 'cave', status: 'done' })], activeId: 'run' };
  const places = placesOf(scenesOf(seen), boards, 'm');
  expect(places).toEqual([{ id: 'cave', name: 'Пещера', count: 3, live: true, run: 'run', stale: true }, { id: 'copy', name: 'Пещера 2', count: 1 }]);
  expect([standsIn(places, 'copy'), standsIn(places, 'road'), standsIn(places, nowhere), standsIn([], nowhere), standsIn(places, null)]).toEqual([true, false, false, true, true]);
  expect(usedScenes(seen, boards).map(({ id }) => id)).toEqual(['cave', 'road', 'copy']);
  // Переименовали одну, удалили другую: список идёт из самих сцен.
  const later = { ...seen, locations: seen.locations.filter(({ id }) => id !== 'copy').map(one => one.id === 'cave' ? { ...one, name: 'Грот' } : one) };
  expect(placesOf(scenesOf(later), boards, 'm').map(({ name }) => name)).toEqual(['Грот']);
  // Бой начали прямо в сцене.
  expect(placesOf([{ id: 'run', name: 'Мост', run: 'run' }], boards, 'm')).toEqual([{ id: 'run', name: 'Мост', count: 2, live: true, run: 'run', stale: true }]);
});

it('страницы: мои мобы и бестиарий не смешаны, редактор показывает основу, отмену и сохранение', () => {
  const mobs = page({ page: 'mobs' });
  expect(mobs).toContain('Среди моих');
  expect(mobs).toContain('data-testid="prep-new-mob"');
  expect(mobs).not.toContain('Создать на основе');
  mobSaves.take(own({ name: 'Длинное имя моба на тридцать два' }));
  expect(readPrep(prepUrl('https://table/gm?prep=mobs', { page: 'mobs', mob: 'm', scene: 's' }).slice(3))).toEqual({ page: 'mobs', mob: 'm', scene: 's' });
  const editor = page({ page: 'mobs', mob: 'm' });
  for (const text of ['data-testid="prep-mob-editor"', 'Мои мобы', 'data-state="ok"', 'Длинное имя моба на тридцать два', 'data-part="body"', 'data-part="acts"', 'Укус', '1/4']) expect(editor).toContain(text);
  expect(editor).toMatch(/<button[^>]*data-part="undo"[^>]*disabled|<button[^>]*disabled[^>]*data-part="undo"/);
  expect(page({ page: 'mobs', mob: 'm', scene: 's' })).toContain('К сцене');
  mobSaves.edit('m', mob => applied(mob, { set: 'ac', value: 16 }));
  const edited = page({ page: 'mobs', mob: 'm' });
  expect(edited).toContain('data-state="busy"');
  expect(edited).toContain('≈ 1/2');
  expect(renderToStaticMarkup(<GmUi><MobLines /></GmUi>)).not.toContain('prep-mob-line');
});

it('«Испытать» стоит в редакторе, над боем есть путь к мобу', () => {
  mobSaves.take(own());
  expect(page({ page: 'mobs', mob: 'm' })).toContain('data-testid="prep-try"');
  const trial = renderToStaticMarkup(<GmUi><Trial id="m" name="Волк" onClose={() => {}} /></GmUi>);
  for (const words of ['К мобу', 'Волк', 'Собираем бой']) expect(trial).toContain(words);
  expect(trial).not.toContain('<iframe');
});

it('тело: защиты, особенности, навыки и свои числа; возврат к правилам убирает пометку', () => {
  const edit = (...changes: Parameters<typeof applied>[1][]) => changes.reduce(applied, own()), { guards, sturdy, traits, skills, numbers } = bodyOf(own());
  expect([guards.length, sturdy.length, traits.map(({ name, on }) => name + (on ? ' +' : ''))]).toEqual([13, 15, ['Стая +', 'Против магии', 'От немагического оружия', 'Магическое оружие', 'Регенерация', 'Легендарные действия', 'Легендарное сопротивление']]);
  expect([skills!.filter(({ number }) => number).map(({ id }) => id), numbers!.filter(({ quiet }) => !quiet).map(({ id }) => id)]).toEqual([['perception', 'stealth'], ['mastery', 'passive', 'initiative']]);
  const more = bodyOf(edit({ set: 'guard', id: 'fire', how: 'weak' }, { set: 'sturdy', id: 'exhaustion', on: true }, { set: 'trait', id: 'regeneration', on: true }, { set: 'traitNumber', id: 'regeneration', value: 12 },
    { set: 'number', id: 'saves.dex', value: 9 }, { set: 'number', id: 'skills.stealth', value: 11 }, { set: 'languages', value: 'Всеобщий' }));
  expect([more.guards.find(({ id }) => id === 'fire')!.how, more.sturdy.at(-1)!.on, more.traits.find(({ id }) => id === 'regeneration')!.number!.value, more.languages]).toEqual(['weak', true, 12, 'Всеобщий']);
  expect([more.numbers!.find(({ id }) => id === 'saves.dex')!.number, more.skills!.find(({ id }) => id === 'stealth')!.number]).toMatchObject([{ value: 9, rule: 2 }, { value: 11, rule: 4 }]);
  // The tile of the ability knows it too, and a number of one's own is not a training.
  expect([more, bodyOf(edit({ set: 'trained', id: 'dex', on: true }, { set: 'number', id: 'saves.dex', value: 9 })), bodyOf(own())].map(body => body.scores.find(({ id }) => id === 'dex')))
    .toMatchObject([{ save: 9, trained: false, saveRule: 2 }, { save: 9, trained: true, saveRule: 4 }, { trained: false }]);
  const marked = edit({ set: 'number', id: 'saves.dex', value: 9 }, { set: 'number', id: 'initiative', value: 5 }, { set: 'hp', value: 40 }), card = ownCard(marked);
  expect([card.scores!.filter(({ own }) => own).map(({ save }) => save), card.numbers, card.ownHealth]).toEqual([[9], ['Инициатива +5 ✎'], true]);
  expect(applied(applied(applied(marked, { set: 'number', id: 'saves.dex', value: null }), { set: 'number', id: 'initiative', value: null }), { set: 'hp', value: null }).recipe).toEqual(own().recipe);
});

it('легендарного моба собирают с нуля: число действий за раунд, цена действия, сопротивление', () => {
  const plain = applied(own({ recipe: blankMob() }), { set: 'name', value: 'Король' }), act = plain.recipe.acts[0]!.act.id;
  expect(draftOf(plain.recipe, act)!.price).toBeUndefined();
  const legend = ([{ set: 'trait', id: 'legendary', on: true }, { set: 'traitNumber', id: 'legendary', value: 5 }, { set: 'trait', id: 'resist', on: true }] as const).reduce(applied, plain);
  expect(bodyOf(legend).traits.flatMap(({ id, number }) => number ? [[id, number.value]] : [])).toEqual([['legendary', 5], ['resist', 3]]);
  expect(draftOf(legend.recipe, act)!.price).toMatchObject({ value: 1 });
  const priced = { ...legend, recipe: editAct(legend.recipe, act, { cost: 'legendary', price: 2 }) }, card = ownCard(priced);
  expect([card.traits!.map(({ name }) => name), card.acts!.find(({ id }) => id === act)!.group]).toEqual([['Легендарное сопротивление', 'Легендарные действия'], 'legendary']);
  // Снял легендарность: действие осталось и снова обычное.
  expect(draftOf(applied(priced, { set: 'trait', id: 'legendary', on: false }).recipe, act)!.cost).toBe('action');
});

it('хоумбрю без запретов: нули, огромные числа и моб без действий рисуются и считаются', () => {
  const empty = own({ name: 'Ж'.repeat(32), recipe: { ...blankMob(), acts: [], ac: 0, dice: 0 } }), huge = own({ recipe: { ...own().recipe, ac: 999, dice: 999, scores: { str: 99, dex: 0, con: 99, int: 0, wis: 0, cha: 0 } } });
  mobSaves.take(empty);
  expect(page({ page: 'mobs', mob: 'm' })).toContain('data-testid="prep-mob-danger"');
  expect([ownCard(empty).acts, crOf(empty.recipe).cr, bodyOf(huge).ac.value, Number(crOf(huge.recipe).cr) > 10]).toEqual([[], '0', 999, true]);
});

it('разбор опасности называет надбавки и неучтённое словами', () => {
  expect(defenceLines({ cr: '5', share: 0, hp: 230, ac: 21, factor: 1.5, regeneration: 10, armor: { magic: 2, saves: 4 } }).map(({ value, notes }) => [value, ...notes]))
    .toEqual([['230', '× 1,5 за защиту от обычного оружия', '+30 за регенерацию в трёх раундах'], ['21', '+2 против магии', '+4 за спасброски с мастерством']]);
  expect(offenceLines({ cr: '1', share: 0, damage: 7, by: 'attack', number: 5, pack: 1 }).map(({ name, value, notes }) => [name, value, ...notes])).toEqual([['Урон за раунд', '7'], ['Бонус атаки', '+5', '+1 за стаю']]);
  expect(uncountedText([{ kind: 'act', name: 'Рывок' }, { kind: 'weak', name: 'fire' }, { kind: 'legendary' }])).toEqual(['Действия: Рывок', 'Уязвимость: огонь', 'Легендарные действия']);
  // Свободный удар посчитан, защита архимага от заклинаний названа.
  const two = copyAct(blankMob(), 'strike-1'), burst = crOf(editAct(two.recipe, two.id, { cost: 'free', parts: [{ id: 'part-1', n: 20, d: 6, plus: 0, mod: false, type: 'fire' }] })).danger;
  expect([burst.offence.damage, uncountedText(burst.uncounted)]).toEqual([73, []]);
  expect(uncountedText(crOf(recipeOf(creature('archmage')!)).danger.uncounted)).toContain('Защита от урона: от заклинаний, от немагических атак');
});

it('моб файлом туда и обратно, чужой и битый файл отвергнуты словами', () => {
  const mobs = [own({ image: 'data:image/jpeg;base64,/9j/4AAQ', note: 'Заметка' }), own({ name: 'С нуля', recipe: blankMob(), from: undefined, art: undefined })], text = JSON.stringify(mobsFile(mobs));
  expect(mobsOf('\uFEFF' + text).map(({ name, note, image, color, art, from, recipe }) => ({ name, note, image, color, art, from, recipe }))).toEqual(mobs.map(({ name, note, image, color, art, from, recipe }) => ({ name, note, image, color, art, from, recipe })));
  // Кроме номера, по которому моба знают сцены, о библиотеке в файле ничего нет.
  expect(Object.keys(JSON.parse(text).mobs[0])).toEqual(['id', 'name', 'note', 'color', 'image', 'art', 'from', 'recipe']);
  const broken = JSON.parse(text);
  broken.mobs[1].recipe.ac = 'много';
  const why = (text: string) => { try { mobsOf(text); return 'взят'; } catch (e) { return (e as Error).message; } };
  expect([why(text.slice(0, 80)), why('{"character":{}}'), why('null'), why('{"format":"dnd-mobs","version":2,"mobs":[]}'), why('{"format":"dnd-mobs","version":1,"mobs":[]}'), why(JSON.stringify(broken)), why('{"format":"dnd-mobs","version":1,"mobs":[7]}')]).toEqual([
    'Файл повреждён или это не файл с мобами.', 'В этом файле нет мобов этого стола.', 'В этом файле нет мобов этого стола.', 'Файл сохранён более новой версией стола. Обновите программу.', 'В файле нет ни одного моба.',
    'Моб «С нуля» в файле повреждён. Ничего не загружено.', 'Моб номер 1 в файле повреждён. Ничего не загружено.']);
});

it('моб из файла просит свой прежний номер, а файл прежней сборки берётся без него', async () => {
  const id = 'b3f0c1de-7a52-4c1b-9f0e-2d6a5e8c4b17', stuck = [{ mob: id, scene: 's', place: 'Пещера', name: 'Волк 2', why: 'size' as const }];
  const list = vi.spyOn(mobLibrary, 'list').mockResolvedValue([{ id: 'другой', name: 'Волк' }] as OwnRow[]), mob = vi.spyOn(mobLibrary, 'mob').mockResolvedValue(own({ note: 'Другой волк' }));
  const create = vi.spyOn(mobLibrary, 'create').mockImplementation(async (mob, was) => ({ ...mob, id: was ?? 'new', ...(was && { stuck }) }) as never);
  let file!: ReturnType<typeof useMobFile>;
  const Probe = () => { file = useMobFile(); return null; }, first = vi.fn();
  renderToStaticMarkup(<Probe />);
  const { mobs: [wolf, old], ...rest } = JSON.parse(JSON.stringify(mobsFile([own({ id }), own({ name: 'Старый' })])));
  delete old.id;
  await file.take(new File([JSON.stringify({ ...rest, mobs: [wolf, old, { ...old, id: 'не номер' }] })], 'Мои мобы.json'), first);
  expect(create.mock.calls.map(([mob, was]) => [mob.name, 'id' in mob, was])).toEqual([['Волк (2)', false, id], ['Старый', false, undefined], ['Старый (2)', false, undefined]]);
  expect([first.mock.calls, mobSaves.stuck()]).toEqual([[[id]], stuck]);
  mobSaves.dismiss();
  for (const spy of [list, create, mob]) spy.mockRestore();
});

it('точно такой же моб из файла второй раз не заводится, тёзка с другими числами встаёт рядом', async () => {
  const shelf = [own({ id: 'в' }), own({ id: 'р', name: 'Рой', recipe: blankMob(), from: undefined, art: undefined }), own({ id: 'я', name: 'Рябой' })], made: string[] = [];
  const list = vi.spyOn(mobLibrary, 'list').mockImplementation(async () => shelf.map(({ id, name }) => ({ id, name })) as OwnRow[]);
  const mob = vi.spyOn(mobLibrary, 'mob').mockImplementation(async id => shelf.find(one => one.id === id)!);
  const create = vi.spyOn(mobLibrary, 'create').mockImplementation(async input => {
    const id = 'новый ' + made.push(input.name);
    shelf.push({ ...input, id, updatedAt: 1, usedAt: null } as OwnMobItem);
    return { ...input, id } as never;
  });
  let file!: ReturnType<typeof useMobFile>;
  const Probe = () => { file = useMobFile(); return null; }, first = vi.fn();
  renderToStaticMarkup(<Probe />);
  const all = new File([JSON.stringify(mobsFile(shelf))], 'Мои мобы.json'), names = () => shelf.map(({ name }) => name);
  // Одного удалили: вернулся один он.
  const pocked = shelf.pop()!;
  await file.take(all, first);
  expect([made, first.mock.calls]).toEqual([['Рябой'], [['новый 1']]]);
  expect(JSON.stringify(mobsFile([{ ...shelf.at(-1)!, id: pocked.id }]))).toBe(JSON.stringify(mobsFile([pocked])));
  await file.take(all, first);
  expect([names(), first.mock.calls.at(-1)]).toEqual([['Волк', 'Рой', 'Рябой'], ['в']]);
  // Волка на полке поправили: прежний из файла встаёт рядом один раз, поправленный цел.
  shelf[0] = own({ id: 'в', recipe: { ...shelf[0]!.recipe, scores: { ...shelf[0]!.recipe.scores, str: 20 } } });
  for (let i = 0; i < 2; i++) await file.take(all, first);
  expect(names()).toEqual(['Волк', 'Рой', 'Рябой', 'Волк (2)']);
  expect(shelf[0]!.recipe.scores.str).toBe(20);
  for (const spy of [list, mob, create]) spy.mockRestore();
});

it('файл с незнакомым состоянием или чужим значением внутри моба не взят целиком', () => {
  const clean = JSON.stringify(mobsFile([own({ name: 'Первый' }), own()])), broken = (change: (recipe: any) => void) => {
    const file = JSON.parse(clean);
    change(file.mobs[1].recipe);
    return () => mobsOf(JSON.stringify(file));
  };
  for (const mod of [{ conditionImmune: ['dazed'] }, { conditionImmune: 3 }, { damage: 5, how: 'resist' }, { damage: [5], how: 'resist' }]) expect(broken(({ mods }) => mods.push(mod)), JSON.stringify(mod)).toThrow('Моб «Волк» в файле повреждён. Ничего не загружено.');
  expect(broken(recipe => { recipe.wards = [{ how: 'resist', from: 'spells', damage: [5] }]; })).toThrow('повреждён');
  expect(broken(recipe => { recipe.traits[0].acts = 5; })).toThrow('повреждён');
  expect(broken(({ acts }) => { acts[0].act.target.only = { condition: ['zz'] }; })).toThrow('повреждён');
  expect(broken(({ acts }) => { acts[0].act.upcast = 5; })).toThrow('повреждён');
  // Книжные мобы и хоумбрю проходят, как прежде.
  const huge = own({ recipe: { ...own().recipe, ac: 999, dice: 999, scores: { str: 99, dex: 0, con: 99, int: 0, wis: 0, cha: 0 } } }), all = [...Object.values(creatures).map(one => own({ recipe: recipeOf(one) })), own({ recipe: { ...blankMob(), acts: [], ac: 0, dice: 0 } }), huge];
  expect(mobsOf(JSON.stringify(mobsFile(all))).length).toBe(all.length);
});

it('своя опасность голубая и с карандашом над редактором, в карточке и в файле', () => {
  const lich = own({ recipe: setDanger(editBody(recipeOf(creature('lich')!), { set: 'ac', value: 10 }), '21') }), { danger, ...counted } = lich.recipe;
  const meter = (recipe: OwnMobItem['recipe']) => renderToStaticMarkup(<GmUi><MobDanger recipe={recipe} onEdit={() => {}} /></GmUi>);
  expect([danger, ownCard(lich).about, /data-own="true"/.test(meter(lich.recipe)), /data-own/.test(meter(counted))]).toEqual(['21', expect.stringMatching(/опасность 21 ✎$/), true, false]);
  const file = JSON.stringify(mobsFile([lich]));
  expect(mobsOf(file)[0]).toMatchObject({ recipe: { danger: '21' } });
  expect(() => mobsOf(file.replace('"danger":"21"', '"danger":"31"'))).toThrow('повреждён');
});
