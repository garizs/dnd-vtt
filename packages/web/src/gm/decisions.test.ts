import { resolveRoll } from '@garizs/dnd-core/plan';
import type { RollInput, RollPlan } from '@garizs/dnd-core/mechanic';
import { expect, it } from 'vitest';
import type { Choice, Prompt } from '@vtt/shared/table/prompts.ts';
import { colors, command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { decisionsOf, enterDice, ownDice, rollAnswer } from './decisions.ts';

const token = (id: string, kind: Token['kind'], more: Partial<Token> = {}): Token => ({
  id, name: id, kind, portrait: null, color: colors[0], x: 3, y: 2, movement: { speed: 30, spent: 0 }, health: { current: 9, max: 9, temp: 0 }, ...more,
});
const table = (tokens: Token[], more: Partial<View>): View => ({
  tokens, map: null, turn: 'Мира', fogRevision: 0, areaRevision: 4, online: ['Мира'], initiative: { order: tokens.map(t => t.id), round: 1, revision: 5 }, ...more,
});
const heroes = [token('Мира', 'hero'), token('Тор', 'hero'), token('Лиа', 'hero')];
const names = (view: View, item = 0) => decisionsOf(view, new Map()).items[item]!.choices.map(c => c.name);
const sent = (view: View, choice: string) => {
  const { items, answer } = decisionsOf(view, new Map());
  return answer(items[0]!.id, choice)?.commands;
};

const asked = (choices: Choice[], more: Partial<Prompt> = {}): View =>
  table(heroes, { prompts: [{ id: 'q', kind: 'reaction', to: 'Тор', label: 'Атака оружием', at: 1000, choices, ...more }] });

it('offers both answers and the refusal, and answers for the player', () => {
  const view = asked([{ id: 'one', label: 'Щит', slot: 1, armor: 18 }, { id: 'pact', label: 'Щит', slot: 'pact', armor: 18 }, { id: 'pass', pass: true }],
    { strike: { total: 16, armor: 13 } });
  // One button for the same answer, and the slots beside it: the chosen one is its price.
  expect(names(view)).toEqual(['', '', 'Щит', 'Не отвечать']);
  expect(decisionsOf(view, new Map()).items[0]!.choices).toMatchObject([{ id: 'slot:one', tone: 'yes', price: { kind: 'slot', level: 1 } }, { id: 'slot:pact', price: { kind: 'label', text: 'ячейка договора' } },
    { id: 'one', tone: 'yes', price: { kind: 'slot', level: 1 } }, { tone: 'no' }]);
  const picked = decisionsOf(view, new Map()).pick('q', 'slot:pact')!, next = decisionsOf(view, new Map(), picked);
  expect([sent(view, 'slot:pact'), next.pick('q', 'pact')]).toEqual([undefined, null]);
  expect(next.items[0]!.choices).toMatchObject([{ id: 'slot:one' }, { id: 'slot:pact', tone: 'yes' }, { id: 'pact', name: 'Щит', price: { text: 'ячейка договора' } }, {}]);
  expect(decisionsOf(view, new Map()).items[0]).toMatchObject({ title: '16 ▸ 13 → 18', since: 1000, who: { id: 'Тор' }, facts: [false, { text: 'Нет связи' }] });
  expect(sent(view, 'pact')).toEqual([{ type: 'answerPrompt', id: 'Тор', prompt: 'q', choice: 'pact' }]);
  expect(sent(view, 'other')).toBeUndefined();
});

it('Мастер различает переносы по имени новой цели и отвечает за нужную', () => {
  const view = asked([{ id: 'one', label: 'Перенаправить атаку', at: 'Мира' },
    { id: 'two', label: 'Перенаправить атаку', at: 'Лиа' }, { id: 'pass', pass: true }]);
  expect(names(view)).toEqual(['Мира · Перенаправить атаку', 'Лиа · Перенаправить атаку', 'Не отвечать']);
  expect(sent(view, 'two')).toEqual([{ type: 'answerPrompt', id: 'Тор', prompt: 'q', choice: 'two' }]);
});

it('names a save with its difficulty and a check of the GM apart from it', () => {
  const save = asked([{ id: 'roll' }], { kind: 'save', ability: 'wis', dc: 11, to: 'Мира' });
  expect(decisionsOf(save, new Map()).items[0]).toMatchObject({ title: 'Спасбросок МДР, Сл 11', facts: [false, false] });
  expect(names(save)).toEqual(['Бросить за игрока']);
  // A check asked for by the GM is no saving throw, and a secret one says so.
  const plan = { kind: 'check', label: 'Внимательность', mode: 'normal', critFrom: 20, groups: [{ label: 'Внимательность', flat: 4, dice: [{ d: 20 }] }] } as const;
  const check = asked([{ id: 'roll' }], { kind: 'check', label: 'Внимательность', dc: 13, to: 'Мира', quiet: true, plan: structuredClone(plan) as never });
  expect(decisionsOf(check, new Map()).items[0]).toMatchObject({ title: 'Внимательность, Сл 13', hidden: { hint: 'Игрок итога не узнает', word: 'итог' }, facts: [{ text: 'к20 +4' }, false] });
});

it('asks the hero who strikes at the one that leaves', () => {
  const view = asked([{ id: 'strike', label: 'Ударить' }, { id: 'pass', pass: true }], { kind: 'reaction', label: 'Короткий меч', by: 'Гоблин' });
  const { items, answer } = decisionsOf({ ...view, tokens: [...heroes, token('Гоблин', 'mob')] }, new Map());
  expect(items[0]).toMatchObject({ title: 'Удар вслед · Короткий меч', note: 'Гоблин уходит', who: { id: 'Тор' }, choices: [{ id: 'strike', name: 'Ударить', tone: 'yes' }, { id: 'pass', name: 'Пропустить', tone: 'no' }] });
  expect(answer('q', 'pass')?.commands).toEqual([{ type: 'answerPrompt', id: 'Тор', prompt: 'q', choice: 'pass' }]);
});

it('lets the GM enter the own dice for a mob, or leave them to the table', () => {
  const plan: RollPlan = { kind: 'attack', label: 'Укус', mode: 'normal', critFrom: 20, groups: [{ label: 'Укус', flat: 4, dice: [{ d: 20 }] }] };
  const id = '0f5a1c9e-3d0b-4f7e-9a51-6f2f5b0d8c11', wolf = token(id, 'mob', { name: 'Волк' });
  const prompt: Prompt = { id, kind: 'roll', to: id, label: 'Укус', at: 1000, plan, choices: [{ id: 'roll' }] };
  const view = (mobDice?: View['mobDice']) => table([...heroes, wolf], { prompts: [prompt], ...(mobDice && { mobDice }) });
  expect([names(view()), names(view('table')), names(view('hand'))]).toEqual([['Бросить'], ['Бросить'], ['Ввести', 'Кинет стол']]);
  // The window opens by itself, nothing goes to the table before the dice are named.
  expect([sent(view('hand'), enterDice), ownDice(view('self'), prompt)]).toEqual([undefined, 'self']);
  expect(sent(view('hand'), 'roll')).toEqual([rollAnswer(prompt)]);
  const own: RollInput = { by: 'hand', faces: [17] };
  expect(command.safeParse(rollAnswer(prompt, own))).toMatchObject({ success: true, data: { choice: 'roll', roll: own } });
  expect(resolveRoll(plan, own)).toMatchObject({ ok: true, result: { total: 21 } });
  // The damage names its own dice, and the card shows who is struck.
  const damage: RollPlan = { ...plan, kind: 'damage', crit: true, groups: [{ label: 'Укус', type: 'piercing', flat: 3, dice: [{ d: 4 }, { d: 4 }] }] };
  expect(decisionsOf(table([...heroes, wolf], { prompts: [{ ...prompt, kind: 'damage', plan: damage, target: 'Мира', secret: true }] }), new Map()).items[0]).toMatchObject({
    title: 'Урон · Укус', hidden: { hint: 'Видите только вы' }, targets: [{ id: 'Мира' }], facts: [{ text: '2к4 +3 колющий · Крит' }, false] });
  // The same plain dice are thrown for healing and for what is neither.
  for (const [kind, label] of [['heal', 'Лечение ран'], ['other', 'Перезарядка']] as const)
    expect(decisionsOf(table([...heroes, wolf], { prompts: [{ ...prompt, kind, label, plan: { ...damage, crit: undefined } }] }), new Map()).items[0]!.title).toBe(label);
  // The hero throws in the way its player has chosen, and the GM may still throw for the player.
  const hero = table([token('Мира', 'hero', { dice: 'hand' })], { prompts: [{ ...prompt, to: 'Мира' }], mobDice: 'table' });
  expect(names(hero)).toEqual(['Ввести', 'Бросить за игрока']);
});
