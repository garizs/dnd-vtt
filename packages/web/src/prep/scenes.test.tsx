import { challenge } from '@garizs/dnd-core/challenge';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, maxSceneName, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { compileWalls } from '@vtt/shared/table/barriers.ts';
import { lessonsOf, type Piece, type SceneBoard } from '@vtt/shared/table/scenes.ts';
import { GmUi } from '../table/Ui.tsx';
import { Page } from './Prep.tsx';
import { leave, open, PrepQueue, type Step } from './queue.ts';
import { boardParts, kindsOf, partsOf, reckon, sideFor, tileLevels, type Fighter, type Part } from './difficulty.ts';
import { addStep, addWaveStep, assignStep, hideStep, minorStep, moveStep, namesOf, removeStep, removeWaveStep, roundStep, standWhy, undoStep, type Brush } from './scene-edits.ts';
import { dissolveStep, eyeSteps, factsStep, figureStep, groupSteps, healthStep, hideGroupStep, reshaped, showStep } from './figure-edits.ts';
import { FigurePanel } from './FigurePanel.tsx';
import { openParts, revealCommands } from '../gm/GmCard.tsx';
import { elsewhere, foesOf, freeSceneName, keptWhy, miniOf, moveCommand, sceneOf, scenesOf, startWhy } from './scene-list.ts';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const mob = (id: string, x: number, y: number, more: Partial<Token> = {}): Token => ({ id, kind: 'mob', name: 'Волк', color: colors[1], portrait: null, x, y, movement: { speed: 40, spent: 0 }, ...more });
const view = (more: Partial<View> = {}): View => ({ tokens: [], map: null, turn: null, locationId: 'a', activeId: 'home', prep: true, grid: defaultGrid, ...more });
const wolf: Brush = { hidden: false, mob: { name: 'Волк', color: colors[1], image: null, speed: 40, reach: 5, hp: 11, ac: 13, note: '' } as Brush['mob'] };
const at = (x: number, y: number) => ({ x, y });

/** The table: takes one command at a time and answers when it is told to. */
function table(first: View) {
  const sent: Command[] = [], queue = new PrepQueue(() => {});
  let now = first, waiting: { cmd: Command; done?: (id?: string) => void; fail?: (reason: string, words?: string) => void } | undefined;
  const update = () => queue.update({ view: now, ready: true, send(cmd, done, fail) {
    if (waiting) return fail?.('busy');
    sent.push(cmd);
    waiting = { cmd, done, fail };
  } });
  update();
  return {
    queue, sent, get view() { return now; },
    answer(next: Partial<View>, id?: string) {
      const { done } = waiting!;
      waiting = undefined;
      done?.(id);
      now = { ...now, ...next };
      update();
    },
    refuse(reason: string, words?: string) {
      const { fail } = waiting!;
      waiting = undefined;
      fail?.(reason, words);
    },
    become(next: Partial<View>) { now = { ...now, ...next }; update(); },
  };
}

it('двадцать щелчков подряд — двадцать мобов: на карте сразу, на стол по одному, ни один не потерян', () => {
  const t = table(view());
  for (let i = 0; i < 20; i++) t.queue.push(addStep('a', wolf, at(i % 10, i < 10 ? 2 : 3)));
  expect([t.sent.length, t.queue.size, t.queue.shown(t.view, 'a').length]).toEqual([1, 20, 20]);
  for (let i = 0; i < 20; i++) {
    const cmd = t.sent.at(-1) as Extract<Command, { type: 'add' }>;
    // Until the new view comes the figure is drawn once, not twice and not never.
    t.answer({ tokens: [...t.view.tokens, mob('m' + i, cmd.at.x, cmd.at.y)] }, 'm' + i);
    expect(t.queue.shown(t.view, 'a')).toHaveLength(20);
  }
  expect([t.sent.length, t.queue.size, t.queue.notice]).toEqual([20, 0, '']);
  expect(new Set(t.view.tokens.map(({ x, y }) => x + ',' + y)).size).toBe(20);
});

it('не сохранилось: правка остаётся на месте, повтор посылает её и всё, что за ней', () => {
  const t = table(view({ tokens: [mob('w', 1, 1)] }));
  t.queue.push(hideStep('a', 'w', true), moveStep('a', 'w', at(4, 1)));
  t.refuse('save');
  expect([t.queue.stuck, t.queue.size]).toEqual(['save', 2]);
  expect(t.queue.shown(t.view, 'a')[0]).toMatchObject({ hidden: true, ...at(4, 1) });
  t.become({});
  expect(t.sent).toHaveLength(1);
  t.queue.retry();
  t.answer({ tokens: [mob('w', 1, 1, { hidden: true })] });
  expect(t.sent.map(cmd => cmd.type)).toEqual(['hide', 'hide', 'move']);
  // A refusal of one edit does not hold back the others.
  t.queue.push(removeStep('a', 'w'));
  t.refuse('occupied', 'Клетка занята.');
  expect([t.queue.notice, t.queue.stuck]).toEqual(['Клетка занята.', undefined]);
  t.become({});
  expect(t.sent.at(-1)).toEqual({ type: 'remove', id: 'w' });
});

it('сцену открыли другую в другом окне: чужую не правит, а возвращает свою', () => {
  const t = table(view({ locationId: 'b', tokens: [mob('w', 1, 1)] }));
  t.queue.push(hideStep('a', 'w', true));
  expect([t.sent.length, t.queue.stuck]).toEqual([0, 'moved']);
  t.queue.retry();
  expect(t.sent).toEqual([{ type: 'selectScene', id: 'a', prep: true }]);
  t.answer({ locationId: 'a' });
  expect(t.sent.at(-1)).toEqual({ type: 'hide', id: 'w', hidden: true });
  t.answer({ tokens: [mob('w', 1, 1, { hidden: true })] });
  t.queue.push(leave('a'));
  expect(t.sent.at(-1)).toEqual({ type: 'selectScene', id: 'home' });
  // Opened again before it has been left: there is nothing to do.
  const quick = table(view());
  quick.queue.push(leave('a'), open('a'));
  expect([quick.sent, quick.queue.size]).toEqual([[], 0]);
});

it('стрелки идут одним ходом, отмена берёт правку этой сцены, а не последнее дело боя', () => {
  const t = table(view({ tokens: [mob('w', 1, 1)], undo: { id: 'blow', label: 'Удар' }, sceneUndo: { id: 'mine', label: 'фигуру' } }));
  for (let x = 2; x < 8; x++) t.queue.push(moveStep('a', 'w', at(x, 1)));
  t.answer({ tokens: [mob('w', 2, 1)] });
  expect(t.sent).toMatchObject([{ at: at(2, 1) }, { at: at(7, 1), from: at(2, 1), relocate: true }]);
  t.answer({ tokens: [mob('w', 7, 1)] });
  t.queue.push(undoStep('a'));
  expect(t.sent.at(-1)).toEqual({ type: 'undo', id: 'mine' });
});

it('место: крупному нужны все клетки, стена и край мешают, номера как в бою', () => {
  const ogre = mob('o', 0, 0, { figure: { size: 'large', side: 'enemy', facing: 0 } }), wall = { from: at(5, 0), to: at(5, 4), kind: 'wall' as const };
  const board = view({ ground: { blocked: compileWalls([wall], defaultGrid) } });
  // PHB RU, с. 191: Большой занимает 2 × 2.
  expect([standWhy(board, [], ogre, at(4, 1)), standWhy(board, [], ogre, at(15, 0)), standWhy(board, [mob('w', 1, 1)], ogre, at(0, 0)), standWhy(board, [], ogre, at(2, 1))])
    .toEqual(['Фигура не помещается: мешает стена или обрыв', 'Фигура не помещается на карте', 'Место занято', undefined]);
  expect(standWhy(board, [], mob('w', 4, 1), at(4, 1))).toBeUndefined();
  const names = namesOf(view(), [mob('1', 0, 0), mob('2', 1, 0), mob('3', 2, 0, { hidden: true }), mob('4', 3, 0, { name: 'Страж' })]);
  expect([...names]).toEqual([['1', 'Волк 1'], ['2', 'Волк 2'], ['3', 'Волк 3']]);
  // The fog hides no worse than «Скрыть»: the third is the second of those the players see.
  const fog = paintFog(fillFog(defaultGrid, true), defaultGrid, { kind: 'brush', points: [at(1, 0)], radius: 0 }, false);
  expect([...namesOf(view({ fog }), [mob('1', 0, 0), mob('2', 1, 0), mob('3', 2, 0)])]).toEqual([['1', 'Волк 1'], ['3', 'Волк 2'], ['2', 'Волк 3']]);
  // In the shown scene the first two have their numbers already.
  const shown = [mob('1', 0, 0, { name: 'Волк 1' }), mob('2', 1, 0, { name: 'Волк 2' }), mob('3', 2, 0, { hidden: true })];
  expect([...namesOf(view(), shown), ...namesOf(view(), [...shown, mob('4', 3, 0)])]).toEqual([['3', 'Волк 3'], ['4', 'Волк 3'], ['3', 'Волк 4']]);
});

it('волны: моб встаёт в открытую, переходит в другую и обратно, занятое место называют', () => {
  const wave = (id: string, ...tokens: Token[]) => ({ id, number: Number(id.slice(1)), round: null as number | null, tokens }), first = view({ tokens: [mob('a', 1, 1)], waves: [wave('w1', mob('b', 2, 1)), wave('w2')] });
  const t = table(first), ids = (wave?: string) => t.queue.shown(t.view, 'a', wave).map(({ id }) => id.startsWith('new:') ? 'new' : id);
  t.queue.push(addStep('a', wolf, at(4, 1), 'w1'));
  expect([ids(), ids('w1'), ids('w2')]).toEqual([['a'], ['b', 'new'], []]);
  expect(t.sent.at(-1)).toMatchObject({ type: 'add', wave: 'w1', name: 'Волк' });
  t.answer({ waves: [wave('w1', mob('b', 2, 1), mob('c', 4, 1)), wave('w2')] }, 'c');
  t.queue.push(assignStep('a', mob('c', 4, 1), 'w2'));
  expect([ids('w1'), ids('w2')]).toEqual([['b'], ['c']]);
  expect(t.sent.at(-1)).toEqual({ type: 'assignWave', ids: ['c'], wave: 'w2' });
  t.answer({ waves: [wave('w1', mob('b', 2, 1)), wave('w2', mob('c', 1, 1))] });
  // The mobs of a wave are arranged like all the others, and among those of the map.
  t.queue.push(moveStep('a', 'b', at(1, 1)));
  expect([t.sent.length, t.queue.notice]).toEqual([2, 'Место занято']);
  t.queue.push(assignStep('a', mob('c', 1, 1), null));
  expect([t.sent.length, t.queue.notice, ids()]).toEqual([2, 'Сразу на карту не встаёт. Место занято', ['a']]);
  t.queue.push(roundStep('a', 'w1', 4), removeWaveStep('a', 'w2'));
  expect(t.queue.drawn(t.view, 'a').waves).toMatchObject([{ id: 'w1', round: 4 }]);
  t.answer({ waves: [{ ...wave('w1', mob('b', 2, 1)), round: 4 }, wave('w2', mob('c', 1, 1))] });
  expect(t.sent.slice(2)).toEqual([{ type: 'wave', wave: 'w1', round: 4 }, { type: 'wave', wave: 'w2', round: null, remove: true }]);
  t.answer({ waves: Array.from({ length: 32 }, (_, i) => wave('x' + i)) });
  t.queue.push(addWaveStep('a', () => {}));
  expect([t.sent.length, t.queue.notice]).toEqual([4, 'Волн не больше 32']);
});

const four = { levels: [3, 3, 3, 3] };
it('сложность: поле и волны отдельно, слабые и союзники не считаются, неизвестных называют, опыта в словах нет', () => {
  const foe = (cr: string | undefined, more: Partial<Fighter> = {}): Fighter => ({ id: cr + JSON.stringify(more), kind: 'k' + cr, name: 'Моб ' + cr, side: 'enemy', cr, minor: false, ...more }), part = (wave: string | null, ...fighters: Fighter[]): Part => ({ wave, name: wave ?? 'Сразу', fighters });
  // DMG 2014, с. 82: пороги четверых на 3 уровне 300, 600, 900, 1600. Огр 450, двое по 200 с множителем 1,5 — 600.
  const names = (...parts: Part[]) => reckon(parts, four).parts.map(({ value, none }) => value?.name ?? none);
  expect(names(part(null, foe('2')), part('1', foe('1'), foe('1', { id: 'y' })), part('2'))).toEqual(['Лёгкий', 'Средний', 'Врагов нет']);
  expect(names(part(null, foe('2'), foe('1/8', { minor: true }), foe('10', { side: 'party' })))).toEqual(['Лёгкий']);
  expect(names(part(null, foe('1/8', { minor: true })), part('1', foe(undefined)), part('2', foe('10', { side: 'neutral' })))).toEqual(['Пустяк', 'Опасность неизвестна', 'Врагов нет']);
  const many = Array.from({ length: 30 }, (_, i) => foe('1/4', { id: 'g' + i })), all = reckon([part(null, ...many), part('1', foe(undefined), foe('5'))], four);
  expect(all).toMatchObject({ together: true, unknown: ['Моб undefined'], friends: [] });
  expect(reckon([part(null, foe('2'), foe('3', { side: 'party', name: 'Тальк' })), part('1', foe('0', { side: 'neutral', name: 'Веда' }), foe('0', { id: 'z', side: 'neutral', name: 'Веда' }))], four).friends).toEqual(['Тальк', 'Веда']);
  // Тридцать по 50 с множителем 4 — 6000 против 1600.
  expect(all.parts[0]).toMatchObject({ foes: 30, value: { level: 4, name: 'Смертельный', share: 1 } });
  expect(all.parts.map(({ value }) => value!.about).join(' ')).not.toMatch(/опыт|XP|6000/i);
  expect(tileLevels(reckon([part(null), part('1', foe('1')), part('2', foe('5')), part('3', foe('2')), part('4', foe('4'))], four))).toMatchObject({ difficulty: undefined, waveLevels: [{ name: '2' }, { name: '3' }, { name: '4' }] });
  expect(kindsOf([part(null, ...many.slice(0, 2), foe('5')), part('1', foe('1/4', { minor: true }), foe('3', { side: 'party' }))], cr => challenge(cr)!.xp).map(({ kind, ids, minor }) => [kind, ids.length, minor])).toEqual([['k5', 1, false], ['k1/4', 3, false]]);
});

it('для кого: герои кампании, герой без листа назван, без уровней и по выбору своя группа', () => {
  const own = { own: false, heroes: 5, level: 4 }, party = [{ name: 'Лия', level: 3 }, { name: 'Ивар' }];
  expect(sideFor({ party }, own)).toEqual({ levels: [3], own: false, heroes: [{ name: 'Лия', level: 3 }], bare: ['Ивар'] });
  expect(sideFor({ party }, { ...own, own: true })).toMatchObject({ levels: [4, 4, 4, 4, 4], own: true });
  expect([sideFor({}, own), sideFor({ party: [{ name: 'Ивар' }] }, own)]).toMatchObject([{ own: true, bare: [] }, { own: true, levels: [4, 4, 4, 4, 4], bare: ['Ивар'] }]);
  // One hero alone and six of them: the same ogre, DMG 2014, p. 83.
  const ogre: Part = { wave: null, name: '', fighters: [{ id: 'o', kind: 'o', name: 'Огр', side: 'enemy', cr: '2' }] };
  expect(reckon([ogre], { levels: [3] }).parts[0]!.value!.about).toContain('Враг один, но героев мало: ×1,5.');
  expect([1, 6].map(n => reckon([ogre], { levels: Array<number>(n).fill(3) }).parts[0]!.value!.name)).toEqual(['Смертельный', 'Пустяк']);
});

it('сложность сразу, до ответа стола: новый моб уже в ней, «Не считать» помнит вид, и на плитке то же', () => {
  const t = table(view({ tokens: [mob('a', 1, 1)], dangers: { a: '1/4' } })), now = () => partsOf(t.queue.shown(t.view, 'a'), [], t.view.dangers)[0]!.fighters;
  t.queue.push(minorStep('a', ['a'], true));
  expect(t.sent).toEqual([{ type: 'minorMobs', ids: ['a'], on: true }]);
  t.queue.push(addStep('a', { ...wolf, cr: '1/4' }, at(3, 1)));
  expect(now()).toMatchObject([{ cr: '1/4', minor: true }, { cr: '1/4', minor: true, side: 'enemy', name: 'Волк' }]);
  const piece = (more: Partial<Piece>): Piece => ({ id: 'p', name: 'Волк 2', x: 1, y: 1, span: 1, color: colors[1], side: 'enemy', cr: '1/4', ...more });
  expect(boardParts({ pieces: [piece({}), piece({ wave: 'w2', minor: true })], waves: [{ id: 'w1', number: 1 }, { id: 'w2', number: 3 }] })).toMatchObject([{ wave: null, fighters: [{ name: 'Волк', minor: false }] }, { name: 'Волна 1', fighters: [] }, { name: 'Волна 3', fighters: [{ minor: true }] }]);
});

const where = (id: string, more: object = {}) => ({ id, name: id, music: null, ...more });
it('список: бой при своей сцене, продолжить ведёт в него, удалить показанное нельзя', () => {
  const list = [where('home'), where('crypt'), where('run', { name: 'crypt', template: 'crypt', status: 'live', fight: true }), where('old', { status: 'done' }), where('gone', { template: 'old', status: 'done' }), where('here', { fight: true })];
  const seen = { locations: list, activeId: 'run' }, scenes = scenesOf(seen), of = (id: string) => scenes.find(one => one.id === id)!;
  expect(scenes.map(({ id, state, run, shown }) => [id, state, run, shown])).toEqual([['home', 'draft', undefined, false], ['crypt', 'live', 'run', true],
    ['old', 'done', undefined, false], ['here', 'live', 'here', false]]);
  expect([keptWhy(of('crypt')), keptWhy(of('old'))]).toEqual(['Бой этой сцены сейчас на экранах', undefined]);
  expect([elsewhere(seen, of('old')), elsewhere(seen, of('crypt'))]).toEqual(['crypt', undefined]);
  // The card of a figure leads into the copy the fight goes on in, though the list does not have it.
  expect(['run', 'gone', 'crypt', 'nobody'].map(id => { const one = sceneOf(seen, id); return one && [one.id, one.state, one.run, one.shown]; }))
    .toEqual([['run', 'live', 'run', true], ['gone', 'done', undefined, false], ['crypt', 'live', 'run', true], undefined]);
  // While the heroes are taking their places it is a fight already.
  const gathering = { ...seen, locations: list.map(one => ({ ...one, fight: undefined })) };
  expect(elsewhere(gathering, of('old'))).toBe('crypt');
  expect([startWhy(seen, of('old'), 0), startWhy(seen, of('old'), undefined), startWhy(seen, of('crypt'), 0)]).toEqual(['В сцене нет ни одного моба', undefined, undefined]);
  expect(startWhy({ ...seen, presentation: { caption: '' } as View['presentation'] }, of('old'), 3)).toContain('верните карту');
  expect([moveCommand(scenes, 'crypt', -1), moveCommand(scenes, 'crypt', 1), moveCommand(scenes, 'home', -1), moveCommand(scenes, 'here', 1)])
    .toEqual([{ type: 'reorderScene', before: 'home', after: 'crypt' }, { type: 'reorderScene', before: 'crypt', after: 'old' }, undefined, undefined]);
  expect(freeSceneName([{ name: 'новая сцена' }, { name: 'Новая сцена 2' }])).toBe('Новая сцена 3');
  expect(freeSceneName([{ name: 'ы'.repeat(maxSceneName) }], 'ы'.repeat(60))).toHaveLength(maxSceneName);
});

it('плитка: враги по видам, волны считаются, но на карте их нет', () => {
  const piece = (id: string, name: string, more: Partial<Piece> = {}): Piece => ({ id, name, x: 1, y: 1, span: 1, color: colors[1], side: 'enemy', ...more });
  const pieces = [piece('1', 'Волк 1', { srd: 'wolf', portrait: 'p' }), piece('2', 'Волк 2', { srd: 'wolf' }), piece('3', 'Огр', { wave: 'w', span: 2 })];
  const board: SceneBoard = { id: 'a', cols: 20, rows: 10, ground: 'map', image: { key: 'm', x: 0, y: 0, w: 20, h: 10 }, pieces }, pictures = new Map([['p', 'blob:1'], ['m', 'blob:2']]);
  expect(foesOf(pieces, pictures)).toMatchObject([{ name: 'Волк', count: 2, image: 'blob:1' }, { name: 'Огр', count: 1 }]);
  expect(miniOf(board, pictures)).toMatchObject({ cols: 20, image: { src: 'blob:2' }, dots: [{ id: '1' }, { id: '2' }] });
  expect(miniOf(board, new Map()).image).toBeUndefined();
});

it('редактор: шапка, предел имени, причина у «Начать», полоса на показанной сцене и пропавшая сцена', () => {
  const show = (scene: string, more: Partial<View>) => renderToStaticMarkup(<GmUi><Page at={{ page: 'scene', scene }} view={view({ locations: [where('a', { name: 'Склеп' }), where('home')], ...more })}
    disabled={false} images={new Map()} queue={new PrepQueue(() => {})} /></GmUi>);
  const empty = show('a', { terrainRevision: 0, fogRevision: 0 });
  expect(empty).toContain('maxLength="48"');
  expect(empty).toContain('Название будет на ТВ');
  expect(empty).toContain('В сцене нет ни одного моба');
  expect(empty).not.toContain('видят игроки. Правки');
  expect(show('a', { activeId: 'a' })).toContain('Эту карту сейчас видят игроки');
  expect(show('a', { locationId: 'home' })).toContain('Открываем сцену…');
  expect(show('b', {})).toContain('Такой сцены больше нет');
  const full = show('a', { terrainRevision: 0, fogRevision: 0, tokens: [mob('w', 1, 1)], waves: [{ id: 'w1', number: 1, round: null, tokens: [mob('x', 2, 1)] }], dangers: { w: '1/4', x: '3' }, party: [{ name: 'Лия', level: 1 }] });
  expect(full).toContain('data-testid="prep-waves"');
  expect(full).toContain('aria-label="Сложность. Сразу: Тяжёлый"');
  expect(full).not.toContain('В сцене нет ни одного моба');
});

it('фигура: размер, сторона и поворот не затирают друг друга, крупной мешает сосед', () => {
  const one = table(view({ tokens: [mob('a', 1, 1), mob('b', 2, 1)] }));
  one.queue.push(figureStep('a', 'b', { side: 'neutral' }), figureStep('a', 'b', { facing: 90 }), figureStep('a', 'b', { facing: 135 }));
  expect(one.queue.shown(one.view, 'a').find(({ id }) => id === 'b')!.figure).toMatchObject({ side: 'neutral', facing: 135 });
  one.answer({ tokens: [mob('a', 1, 1), mob('b', 2, 1, { figureRevision: 1, figure: { size: 'medium', side: 'neutral', facing: 0 } })] });
  expect(one.sent).toEqual([{ type: 'figure', id: 'b', revision: 0, figure: { size: 'medium', side: 'neutral', facing: 0 } }, { type: 'figure', id: 'b', revision: 1, figure: { size: 'medium', side: 'neutral', facing: 135 } }]);
  expect(figureStep('a', 'a', { size: 'large' }).ask(one.view)).toBe('Место занято');
  expect(reshaped(mob('c', 0, 0), { size: 'gargantuan' })).toMatchObject({ space: 4 });
  expect(reshaped(mob('c', 0, 0, { figure: { size: 'gargantuan', side: 'enemy', facing: 0, space: 8 } }), { size: 'huge' })).not.toHaveProperty('space');
});

it('хиты, портрет и слова: остальное у фигуры остаётся, у моба волны тоже', () => {
  const late = mob('w', 3, 3, { health: { current: 11, max: 11, temp: 2 }, healthRevision: 4, stats: { ac: 13, note: 'Рычит' }, reveal: { name: false, portrait: false }, dossier: { defenses: 'Огонь', features: '', conditions: '' } });
  const now = view({ waves: [{ id: 'w1', number: 1, round: 2, tokens: [late] }] });
  expect(healthStep('a', 'w', 30, 5).ask(now)).toEqual({ type: 'health', id: 'w', revision: 4, change: { kind: 'set', max: 30, current: 5, temp: 2 } });
  expect(healthStep('a', 'w', null).ask(now)).toMatchObject({ change: { kind: 'clear' } });
  expect(factsStep('a', 'w', { portrait: null }).ask(now)).toEqual({ type: 'edit', id: 'w', name: 'Волк', color: colors[1], speed: 40, portrait: null });
  expect(factsStep('a', 'w', { ac: 15 }).ask(now)).toMatchObject({ stats: { ac: 15, note: 'Рычит' } });
  expect(showStep('a', 'w', {}, { features: 'Стая' }).ask(now)).toMatchObject({ type: 'reveal', reveal: { name: false }, dossier: { defenses: 'Огонь', features: 'Стая' } });
});

it('глаза осмотра: два нажатия подряд открывают оба раздела на всех таких мобах, а закрытый закрыт у всех', () => {
  const wolves = [mob('a', 1, 1), mob('b', 2, 1)], one = table(view({ tokens: wolves })), [kind] = lessonsOf(wolves[0]!) as [string];
  const eye = (part: 'ac' | 'acts', on: boolean) => one.queue.push(...eyeSteps('a', one.queue.drawn(one.view, 'a'), 'a', (v, token) => revealCommands(v, token, part, on)));
  eye('ac', true);
  eye('acts', true);
  expect(wolves.map(t => { const { ac, acts } = openParts(one.queue.drawn(one.view, 'a'), t); return [ac, acts]; })).toEqual([[true, true], [true, true]]);
  one.answer({ known: { [kind]: ['ac'] } });
  expect(one.sent.at(-1)).toEqual({ type: 'known', kind, parts: ['ac', 'acts'] });
  one.answer({ known: { [kind]: ['ac', 'acts'] } });
  eye('ac', false);
  expect(one.sent.at(-1)).toEqual({ type: 'known', kind, parts: ['acts'] });
});

it('группа: из прежней моб выходит сам, последний её распускает, скрыть можно всех разом', () => {
  const now = view({ tokens: [mob('a', 1, 1, { group: 'Засада' }), mob('b', 2, 1), mob('c', 3, 1, { group: 'Мост' })] });
  const [leave, join] = groupSteps('a', now.tokens[0]!, 'Мост') as [Step, Step];
  expect(leave.ask(now)).toEqual({ type: 'group', previous: 'Засада', expected: ['a'], name: null, members: [] });
  expect(join.ask(now)).toEqual({ type: 'group', previous: 'Мост', expected: ['c'], name: 'Мост', members: ['c', 'a'] });
  expect(groupSteps('a', now.tokens[1]!, 'Лес')[0]!.ask(now)).toEqual({ type: 'group', previous: null, expected: [], name: 'Лес', members: ['b'] });
  expect(hideGroupStep('a', 'Мост', true).ask(now)).toMatchObject({ previous: 'Мост', members: ['c'], hidden: true });
  expect(dissolveStep('a', 'Мост').ask(now)).toMatchObject({ name: null, members: [] });
});

it('ставит нескольких разом и неопознанными', () => {
  expect(addStep('a', { ...wolf, count: 3, unknown: true }, at(1, 1)).ask(view())).toMatchObject({ type: 'add', name: 'Волк', count: 3, reveal: { name: false, portrait: false } });
  expect(addStep('a', wolf, at(1, 1)).ask(view())).not.toHaveProperty('count');
});

it('панель фигуры: всё на месте, у своего моба чисел нет, у моба волны нет групп', () => {
  const panel = (token: Token, later?: string) => renderToStaticMarkup(<GmUi><FigurePanel scene="a" view={view({ tokens: [token] })} tokens={[token]} token={token} later={later} face={{ id: token.id, name: 'Волк', color: token.color }} queue={new PrepQueue(() => {})} onClose={() => {}} onLook={() => {}} /></GmUi>);
  const plain = panel(mob('a', 1, 1, { group: 'Засада', figure: { size: 'gargantuan', side: 'enemy', facing: 45, space: 6 } }));
  for (const text of ['Засада · 1', '6 × 6', '45°', 'Громадный', 'Нейтральные', 'Без эмблемы', 'Не опознан', 'Хиты не заданы', 'КД', 'Распустить']) expect(plain).toContain(text);
  expect(panel(mob('a', 1, 1, { origin: { id: 'x', version: 1 } as unknown as Token['origin'] }))).not.toContain('data-part="numbers"');
  expect(panel(mob('a', 1, 1), 'Волна 1')).toContain('Придёт позже: Волна 1');
});
