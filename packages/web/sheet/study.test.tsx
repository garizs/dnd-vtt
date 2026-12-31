import type { StudyPart } from '@garizs/dnd-ui/play';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import type { CombatEvent } from '@vtt/shared/table/combat-result.ts';
import type { Study } from '@vtt/shared/table/field.ts';
import { colors, command, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { createCombatFeeds } from '../src/table/DisplayFeed.ts';
import { heldView } from '../src/table/told.ts';
import { PlayLook } from './PlayLook.tsx';
import { playEvent } from './play-events.ts';
import type { News } from './play-feed.ts';
import { studyBlocked, studyOf } from './study.ts';

type Panel = ComponentProps<typeof import('@garizs/dnd-ui/Study')['StudyPanel']>;
/** What the window has been given last. */
const box: { panel?: Panel } = vi.hoisted(() => ({}));
vi.mock('@garizs/dnd-ui/Study', async importOriginal => {
  const real = await importOriginal<typeof import('@garizs/dnd-ui/Study')>();
  return { ...real, StudyPanel: (props: Panel) => { box.panel = props; return real.StudyPanel(props); } };
});

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`, [mira, wolf, twin, call] = [1, 2, 3, 4].map(uuid) as [string, string, string, string];
const figure = (id: string, name: string, more: Partial<Token> = {}): Token => ({ id, name, kind: 'mob', portrait: null, color: colors[0], x: 0, y: 0, art: 'beast:wolf', ...more });
const ways: Study['ways'] = [{ key: 'lore', skill: 'nature', bonus: 5 }, { key: 'perception', skill: 'perception', bonus: 3 }, { key: 'insight', skill: 'insight', bonus: -1 }];
const bite: NonNullable<Study['acts']>[number] = { id: 'bite', name: 'Укус', target: { kind: 'creature', count: 1, reach: 5, who: 'enemy', sight: false },
  check: { kind: 'attack', mode: 'melee', bonus: { fixed: 4 } }, outcome: { hit: [{ kind: 'damage', parts: [{ dice: { n: 2, d: 4, flat: 2 }, type: 'piercing' }] },
    { kind: 'check', check: { kind: 'save', ability: 'str', dc: { fixed: 11 } }, outcome: { fail: [{ kind: 'apply', effect: { key: 'prone', name: 'Сбит с ног', art: 'condition:prone', mods: [], conditions: ['prone'], until: [] } }] } }] } };
const table = (studies: Record<string, Partial<Study>>, more: Partial<View> = {}): View => ({ self: mira, map: null, turn: mira,
  initiative: { order: [mira, wolf], round: 1, revision: 7 } as View['initiative'], tokens: [figure(mira, 'Мира', { kind: 'hero' }), figure(wolf, 'Волк 1'), figure(twin, 'Волк 2', { states: ['poisoned'] })],
  studies: Object.fromEntries(Object.entries(studies).map(([id, study]) => [id, { ways, ...study }])), ...more });
const quiet = (told: View, more: Partial<News> = {}): News => ({ told, fx: new Map(), rolling: false, recent: [], ...more });

function draw(view: View, id = wolf, more: Partial<Parameters<typeof PlayLook>[0]> = {}) {
  const markup = renderToStaticMarkup(<PlayLook view={view} images={new Map()} token={view.tokens.find(t => t.id === id)!} send={() => {}} disabled={false} spent={false} news={quiet(view)} onWaiting={() => {}} onClose={() => {}} {...more} />);
  /** Without the ways: their bonuses are the hero's own. */
  const enemy = markup.slice(0, markup.indexOf('class="ui-study-ways"')), text = enemy.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  const part = (name: string) => new RegExp(`<[^>]*data-part="${name}"[^>]*>`).exec(enemy)?.[0];
  return { markup, enemy, text, part };
}

it('keeps what nobody has learnt under locks, without a number and without a letter', () => {
  const { enemy, text, part, markup } = draw(table({ [wolf]: {} }));
  expect(text.replace('Волк 1', '')).not.toMatch(/\d/);
  expect(enemy.match(/class="ui-study-lock"/g)).toHaveLength(4);
  for (const name of ['ac', 'hp', 'defence', 'stats', 'acts', 'traits']) expect(part(name)).not.toContain('data-known');
  expect(enemy).toMatch(/wolf/);
  for (const words of ['Природа, +5', 'Внимательность, +3', 'Проницательность, −1']) expect(markup).toContain(`aria-label="${words}"`);
});

it('shows what is open and says in words what the badges cannot', () => {
  const { text, part, enemy } = draw(table({ [wolf]: { ac: 13, defence: [{ type: 'poison', how: 'immune' }], guard: 'Сопротивление — от немагических атак', none: ['stats'], wound: 'bad', acts: [bite] } }));
  expect(text).toContain('Сопротивление — от немагических атак');
  expect(text).toContain('Тяжело ранен');
  expect(enemy).toContain('aria-label="КД 13"');
  expect(part('ac')).toContain('data-known');
  // The table itself does not know it: a lock would promise something.
  expect(part('stats')).toBeUndefined();
  expect(text).not.toContain('Характеристики');
  expect(part('traits')).not.toContain('data-known');
  for (const word of ['Укус', '2к4', 'Сбит с ног', '5 фт']) expect(text).toContain(word);
});

it('tells the same about a second wolf, but its own wounds and states', () => {
  const view = table({ [wolf]: { hp: { current: 11, max: 11 }, wound: 'whole', defence: [], acts: [bite], traits: [{ name: 'Тактика стаи', text: 'Вместе' }] }, [twin]: { hp: { current: 3, max: 11 }, wound: 'bad', like: wolf } });
  const { study } = studyOf(view, view.tokens[2]!, new Map())!, { study: first } = studyOf(view, view.tokens[1]!, new Map())!;
  expect([study.acts, study.traits, study.defence]).toEqual([first.acts, first.traits, first.defence]);
  expect([study.hp!.current, study.wound, study.conditions?.map(one => one.title)]).toEqual([3, 'Тяжело ранен', ['Отравлен']]);
  expect(study).not.toHaveProperty('like');
});

it('says in one line what the GM has put into words about the states, without a state twice', () => {
  const eyed = figure(wolf, 'Волк 1', { states: ['poisoned'], enemy: { conditions: 'Отравлен · Истощение · Окутан инеем · дрожит' } }), view = table({ [wolf]: {} });
  view.tokens = view.tokens.map(t => t.id === wolf ? eyed : t);
  expect(studyOf(view, eyed, new Map())!.study.conditions).toEqual([{ art: 'condition:poisoned', title: 'Отравлен' }, { art: '', title: 'Истощение · Окутан инеем · дрожит' }]);
  const { enemy, part } = draw(view);
  expect(part('conditions')).toContain('data-known');
  expect(enemy).toContain('<span>Истощение · Окутан инеем · дрожит</span>');
});

it('opens nothing before the dice have stopped, then the part comes with a glow', () => {
  const event = (opened: StudyPart[]): CombatEvent => ({ id: 'roll' + opened.join(), actor: mira, label: 'Природа', results: [{ id: wolf, check: { kind: 'digital', formula: '1d20 + 5', total: 17, natural: 12, groups: [{ sign: 1, values: [12] }] }, opened }] });
  function after(opened: StudyPart[]) {
    const before = table({ [wolf]: {} }), outcome = event(opened), now = table({ [wolf]: { ac: 13 } }, { outcome }), inbox = createCombatFeeds('play');
    inbox(before);
    inbox(now);
    const { roll } = playEvent(now, outcome, 0), plate = (landed: boolean): News['roll'] => ({ roll: roll!, animate: !landed, landed, land() {}, chosen: { label: 'Природа' } });
    return { flying: draw(now, wolf, { news: quiet(heldView(now, new Map(), before), { rolling: true, plated: outcome, roll: plate(false) }) }),
      landed: draw(now, wolf, { news: quiet(now, { plated: outcome, roll: plate(true) }) }) };
  }
  const { flying, landed } = after(['ac']);
  expect(flying.enemy).toContain('aria-label="КД неизвестен"');
  expect(flying.part('ac')).not.toContain('data-fresh');
  expect(landed.enemy).toContain('aria-label="КД 13"');
  expect(landed.part('ac')).toContain('data-fresh');
  expect(landed.markup).not.toMatch(/Ничего нового|Мастер ответит|Сл /);
  const words = (opened: StudyPart[]) => { const { flying, landed } = after(opened); return [flying, landed].map(one => /play-roll-chosen/.test(one.markup) && /Ничего нового|Мастер ответит/.exec(one.markup)?.[0]); };
  expect(words([])).toEqual([false, 'Ничего нового']);
  expect(words(['mood'])).toEqual([false, 'Мастер ответит']);
});

it('does not let the wounds outrun the dice of a blow', () => {
  const before = table({ [wolf]: { wound: 'whole', ac: 13 } }), now = table({ [wolf]: { wound: 'barely', ac: 14 } });
  expect(heldView(now, new Map([[wolf, before]])).studies![wolf]).toMatchObject({ wound: 'whole', ac: 14 });
});

it('locks all the ways with one reason, and the window stays open', () => {
  const view = table({ [wolf]: { ac: 13 } }), hero = view.tokens[0]!, why = (more: Partial<View>, own: Partial<Token> = {}, spent = false) => studyBlocked({ ...view, ...more }, { ...hero, ...own }, spent);
  expect(why({})).toBeNull();
  expect(why({ turn: wolf })).toBe('Не ваш ход');
  expect(why({}, {}, true)).toBe('Действие потрачено');
  expect(why({ initiative: null, turn: null }, {}, true)).toBeNull();
  expect(why({}, { states: ['unconscious'] })).toBe('Без сознания');
  const { markup, enemy } = draw({ ...view, turn: wolf });
  expect(enemy).toContain('aria-label="КД 13"');
  expect(markup.match(/Не ваш ход<\/small>/g)).toHaveLength(1);
  expect(markup.match(/data-way="\w+"[^>]*disabled=""/g)).toHaveLength(3);
});

it('makes the waiting roll a button, and no other reason', () => {
  const prompts = [{ id: call, kind: 'study', to: mira, target: wolf, label: 'Внимательность', at: 0, choices: [{ id: 'roll' }] }], onWaiting = vi.fn();
  const view = table({ [wolf]: {}, [twin]: {} }, { prompts });
  // The table waits for the same roll, whichever enemy is looked at.
  for (const id of [wolf, twin]) {
    expect(draw(view, id, { onWaiting }).markup).toMatch(/<button[^>]*data-part="blocked"[^>]*>.*?Бросок ждёт/);
    box.panel!.onBlocked!();
  }
  expect(onWaiting).toHaveBeenCalledTimes(2);
  for (const { markup } of [draw(view, wolf, { offline: true }), draw({ ...view, prompts: undefined, turn: wolf }), draw({ ...view, prompts: undefined })])
    expect(markup).not.toContain('data-part="blocked"');
});

it('asks the table with the numbers of this very turn', () => {
  const view = table({ [wolf]: {} }), sent: Command[] = [];
  draw(view, wolf, { send: cmd => { sent.push(cmd); }, disabled: true });
  box.panel!.onRoll('lore');
  expect(sent).toEqual([]);
  draw(view, wolf, { send: cmd => { sent.push(cmd); } });
  box.panel!.onRoll('lore');
  expect(sent).toEqual([{ type: 'study', id: mira, target: wolf, way: 'lore', revision: 0, initiativeRevision: 7 }]);
  expect(command.safeParse({ ...sent[0], context: call }).success).toBe(true);
});
