import type { RollPlan } from '@garizs/dnd-core/mechanic';
import { planD20, planDamage } from '@garizs/dnd-core/plan';
import { UiRoot } from '@garizs/dnd-ui/Root';
import { useState, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Bad } from '@vtt/shared/table/field.ts';
import type { Prompt } from '@vtt/shared/table/prompts.ts';
import { colors, command, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { createCombatFeeds } from '../src/table/DisplayFeed.ts';
import { signsUnder } from '../src/table/figure-signs.tsx';
import { MusterSeat } from '../src/table/MusterSeat.tsx';
import { uiLabels } from '../src/table/ui-labels.ts';
import { badText, OwnRoll, PlayDice, PlayHabits, useSamePlan } from './PlayDice.tsx';
import { SheetQuestion } from './SheetQuestion.tsx';
import { useDeathRoll, useLifeSave } from './PlayDown.tsx';
import { useQuestion } from './PlayPrompts.tsx';

type Entry = ComponentProps<typeof import('@garizs/dnd-ui/DiceEntry')['DiceEntry']>;
/** What the window has been given last. */
const box: { entry?: Entry } = vi.hoisted(() => ({}));
vi.mock('@garizs/dnd-ui/DiceEntry', async importOriginal => {
  const real = await importOriginal<typeof import('@garizs/dnd-ui/DiceEntry')>();
  return { ...real, DiceEntry: (props: Entry) => { box.entry = props; return real.DiceEntry(props); } };
});
beforeEach(() => { delete box.entry; });

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`, [mira, goblin, lev, call] = [1, 2, 3, 4].map(uuid) as [string, string, string, string];
const hero = (more: Partial<Token> = {}): Token => ({ id: mira, name: 'Мира', kind: 'hero', portrait: null, color: colors[0], x: 0, y: 0, ...more });
const table = (own: Partial<Token>, more: Partial<View> = {}): View => ({ self: mira, map: null, turn: mira, tokens: [hero(own),
  { ...hero(), id: goblin, name: 'Гоблин', kind: 'mob' }, { ...hero(), id: lev, name: 'Лев' }], ...more });
const nothing = () => {};
const draw = (what: ReactNode) => renderToStaticMarkup(<UiRoot labels={uiLabels}>{what}</UiRoot>);
const seen = (markup: string) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const slots = (markup: string) => [...markup.matchAll(/aria-label="([^"]*)" data-slot="\d+"|data-slot="\d+"[^>]*aria-label="([^"]*)"/g)].map(m => m[1] ?? m[2]);
/** Where the commands go, read as the server reads them. */
function desk() {
  const sent: Command[] = [];
  return { sent, send: (cmd: Command) => { expect(command.safeParse({ ...cmd, context: call }).error).toBeUndefined(); sent.push(cmd); } };
}

const attack = planD20({ kind: 'attack', label: 'Короткий меч', bonus: 9 });
const damage = (crit: boolean) => planDamage('Короткий меч', [{ label: 'Короткий меч', type: 'piercing', dice: { n: 1, d: 4 } }, { label: 'Клинок', type: 'psychic', dice: { n: 3, d: 6 } }], crit);
const entry = (plan: RollPlan, more: Partial<ComponentProps<typeof PlayDice>> = {}) =>
  draw(<PlayDice plan={plan} mode="hand" open pending={false} onRoll={nothing} onTable={nothing} onClose={nothing} {...more} />);

// PHB RU pp. 173, 196.
it('asks for exactly the dice of the plan', () => {
  expect(slots(entry(attack))).toHaveLength(1);
  const blessed = entry(planD20({ kind: 'attack', label: 'Короткий меч', bonus: 9, disadvantage: true, dice: [{ d: 4, source: 'Благословение' }] }));
  expect(slots(blessed)).toHaveLength(3);
  for (const word of ['Благословение', 'Кинет стол']) expect(seen(blessed)).toContain(word);
  const crit = entry(damage(true));
  expect(crit.match(/data-heap="\d"/g)).toHaveLength(2);
  // Six dice are still entered one by one, more of them as a sum.
  expect(slots(crit)).toHaveLength(8);
  expect(seen(crit)).toContain('Крит');
  expect(entry(attack, { open: false })).not.toContain('data-slot');
});

it('names the bounds of a refusal', () => {
  expect(badText({ min: 10, max: 29 })).toBe('От 10 до 29');
  expect(badText({ min: -4, max: 3 })).toBe('От −4 до 3');
  expect(badText({ faces: [1, 20] })).toBe('Что на к20?');
  expect(seen(entry(attack, { bad: { min: 10, max: 29 } }))).toContain('От 10 до 29');
});

it('keeps the same plan for the window while its contents are the same', () => {
  const given = new Set<RollPlan>(), named = new Set<string>();
  function Views() {
    const [n, next] = useState(0), plan = useSamePlan(structuredClone(n < 3 ? attack : damage(false)), 'Гоблин · Удар');
    if (n < 4) next(n + 1);
    given.add(plan);
    named.add(plan.label);
    return null;
  }
  draw(<Views />);
  expect([given.size, [...named]]).toEqual([2, ['Гоблин · Удар']]);
});

const ask = (more: Partial<Prompt>): Prompt => ({ id: uuid(5), kind: 'roll', to: mira, label: 'Короткий меч', at: 0, event: 'blow', target: goblin, choices: [{ id: 'roll' }], ...more });
function question(view: View, send: (cmd: Command) => void = nothing, bad?: Bad) {
  let mode: ReturnType<typeof useQuestion>;
  function Phone() {
    mode = useQuestion(view, send, false, bad);
    return mode?.mode.kind === 'custom' ? mode.mode.content : null;
  }
  const markup = draw(<Phone />);
  return { kind: mode!?.mode.kind, markup };
}

it('opens the window for any question with a plan, and only for own dice', () => {
  const save = ask({ kind: 'save', label: 'Дребезги', ability: 'con', by: goblin, plan: planD20({ kind: 'save', label: 'Спасбросок', bonus: 3 }) });
  for (const dice of [undefined, 'table'] as const) expect(question(table({ dice }, { prompts: [save] }))).toEqual({ kind: 'ask', markup: expect.not.stringContaining('data-slot') });
  expect(box.entry).toBeUndefined();
  const { kind, markup } = question(table({ dice: 'hand' }, { prompts: [save] }), nothing, { min: 4, max: 23 });
  expect(kind).toBe('custom');
  expect(slots(markup)).toHaveLength(1);
  for (const words of ['Гоблин · Дребезги · Спасбросок', 'От 4 до 23']) expect(seen(markup)).toContain(words);
  expect(question(table({ dice: 'self' }, { prompts: [ask({ kind: 'whatever', plan: attack })] })).markup).toContain('data-dice-entry="self"');
  // Nothing is thrown for this one.
  expect(question(table({ dice: 'hand' }, { prompts: [ask({ kind: 'knockout', choices: [{ id: 'kill', label: 'Добить' }] })] })).kind).toBe('ask');
});

it('gives the closed dice back to the window of the study, and names the enemy when the table has taken them', () => {
  const study = ask({ kind: 'study', label: 'Внимательность', event: undefined, plan: planD20({ kind: 'check', label: 'Внимательность', bonus: 3 }) });
  const seen: [open: boolean, back: boolean][] = [], taken: Prompt[] = [];
  function Phone() {
    const [step, next] = useState(0), asked = useQuestion(table({ dice: 'hand' }, { prompts: [study] }), (_, done) => done?.(), false, undefined, { onAnswered: prompt => taken.push(prompt) });
    const { props } = (asked!.mode as { content: ReactElement<ComponentProps<typeof OwnRoll>> }).content;
    if (step < 3) {
      seen.push([props.open, !!asked!.back]);
      if (!step) props.onShow(false);
      else if (step === 1) asked!.back!();
      else props.onAnswer('roll', { by: 'hand', faces: [11] });
      next(step + 1);
    }
    return null;
  }
  draw(<Phone />);
  expect(seen).toEqual([[true, false], [false, true], [true, false]]);
  expect(taken).toEqual([study]);
});

it('answers with the dice or lets the table throw, and calls the damage after the own attack a hit', () => {
  const { sent, send } = desk(), own = (prompt: Prompt) => question(table({ dice: 'hand' }, { prompts: [prompt] }), send);
  const wound = ask({ kind: 'damage', id: uuid(6), plan: damage(false) });
  // Healing and an area are asked about without any attack.
  own(wound);
  expect(box.entry!.plan.label).toBe('Короткий меч');
  own(ask({ plan: attack }));
  box.entry!.onSubmit({ by: 'hand', faces: [14] });
  box.entry!.onTable();
  const base = { type: 'answerPrompt', id: mira, prompt: uuid(5), choice: 'roll' };
  expect(sent).toEqual([{ ...base, roll: { by: 'hand', faces: [14] } }, base]);
  own(wound);
  expect(box.entry!.plan.label).toBe('Попал · Короткий меч');
  own({ ...wound, target: lev });
  expect(box.entry!.plan.label).toBe('Короткий меч');
});

/** The question on the page of the sheet while the map is closed. */
const PlayerPrompt = (props: Pick<ComponentProps<typeof SheetQuestion>, 'view' | 'send' | 'disabled'>) => <SheetQuestion {...props} map={false} onMap={false} onCall={nothing} />;

it('asks about a blow at whoever leaves', () => {
  const chase = ask({ kind: 'reaction', by: goblin, event: undefined, target: undefined, choices: [{ id: 'strike', label: 'Ударить' }, { id: 'pass', pass: true }] });
  const props = { send: nothing, disabled: false }, view = (more: Partial<Prompt> = {}) => table({ dice: 'hand' }, { prompts: [{ ...chase, ...more }] });
  const markup = seen(draw(<PlayerPrompt view={view()} {...props} />));
  for (const words of ['Гоблин уходит · Короткий меч', 'Ударить', 'Пропустить']) expect(markup).toContain(words);
  expect(seen(draw(<PlayerPrompt view={view({ by: undefined })} {...props} />))).toContain('Враг уходит · Короткий меч');
});

it('asks the same on the page of the sheet', () => {
  const view = table({ dice: 'hand' }, { prompts: [ask({ plan: attack })] }), props = { send: nothing, disabled: false };
  expect(slots(draw(<PlayerPrompt view={view} {...props} />))).toHaveLength(1);
  expect(draw(<PlayerPrompt view={{ ...view, tokens: [hero()] }} {...props} />)).toContain('Бросить');
});

it('asks there first about what holds the fight, even if it has come later', () => {
  const check = ask({ kind: 'check', asked: true, label: 'Внимательность', event: undefined, target: undefined }), props = { send: nothing, disabled: false };
  const held = ask({ id: 'held', kind: 'save', focus: true, label: 'Благословение', event: undefined, target: undefined });
  const text = seen(draw(<PlayerPrompt view={table({}, { prompts: [check, held] })} {...props} />));
  expect(text).toContain('Концентрация · Благословение');
  expect(text).not.toContain('Внимательность');
  // A check does not hold the table: only its sign is there.
  expect(seen(draw(<PlayerPrompt view={table({}, { prompts: [check] })} {...props} />))).toContain('Внимательность');
});

it('shows and sends the habits of the player', () => {
  const pressed = (own: Partial<Token>) => [...draw(<PlayHabits me={hero(own)} send={nothing} disabled={false} />).matchAll(/<button[^>]*aria-pressed="true"[^>]*>/g)]
    .map(([tag]) => /data-(?:dice-mode|id)="(\w+)"/.exec(tag)![1]);
  expect(pressed({})).toEqual(['table', 'auto']);
  expect(pressed({ dice: 'self', chase: 'ask' })).toEqual(['self', 'ask']);
});

// PHB RU p. 203: the damage asks about the concentration at once, and its window lies over the map with the outcome.
it('в окне следующего броска виден исход прошлого, и так два раза подряд', () => {
  const save = { kind: 'physical', total: 11 } as const, feed = createCombatFeeds('play');
  const gas = ask({ id: uuid(7), kind: 'save', label: 'Ядовитый газ', ability: 'con', event: undefined, target: undefined, plan: planD20({ kind: 'save', label: 'Спасбросок', bonus: 2 }) });
  const hold = { ...gas, id: uuid(8), focus: true as const, label: 'Паутина' };
  const past = (more: Partial<View>) => {
    const view = table({ dice: 'self' }, more), page = (feed(view), question(view).markup);
    return /data-part="past-roll".*?<\/section>/s.exec(page)?.[0].replace(/<[^>]*>/g, ' ').replace(/^[^>]*>|\s+/g, ' ').trim();
  };
  expect(past({ prompts: [gas] })).toBeUndefined();
  // The blast has caught two heroes, and only what it has done to this one is told.
  expect(past({ prompts: [hold], outcome: { id: 'breath', actor: goblin, label: 'Дыхание', shared: { kind: 'sum', total: 18 }, results: [
    { id: lev, saved: true, amount: 9, types: [{ type: 'fire', amount: 9 }] },
    { id: mira, asked: true, save, saved: false, amount: 18, types: [{ type: 'fire', amount: 18 }] }] } })).toBe('Только что Гоблин · Дыхание 11 Не устоял −18');
  expect(past({ prompts: [gas], outcome: { id: 'held', actor: mira, label: 'Паутина', results: [{ id: mira, asked: true, save: { ...save, total: 14 }, saved: true }] } }))
    .toBe('Только что Паутина 14 Устоял');
  // Somebody else's blow takes nothing away, and what the GM has taken back is not told any more.
  expect(past({ prompts: [gas], outcome: { id: 'blow', actor: goblin, label: 'Сабля', results: [{ id: lev, attack: { kind: 'sum', total: 17 }, hit: true }] } })).toContain('Паутина 14');
  expect(past({ prompts: [gas], outcome: { id: 'held', actor: mira, label: 'Паутина', results: [], undone: true } })).toContain('Дыхание 11');
});

it('прошлое, которое на карте уже прочитали, следующее окно не повторяет', () => {
  const feed = createCombatFeeds('play'), save = ask({ kind: 'save', label: 'Дребезги', ability: 'con', plan: planD20({ kind: 'save', label: 'Спасбросок', bonus: 3 }) });
  vi.useFakeTimers();
  try {
    feed(table({ dice: 'hand' }, { outcome: { id: 'old', actor: mira, label: 'Рапира', results: [{ id: goblin, attack: { kind: 'physical', total: 17 }, hit: true, amount: 7 }] } }));
    const markup = (wait: number) => {
      vi.advanceTimersByTime(wait);
      const view = table({ dice: 'hand' }, { prompts: [save] });
      feed(view);
      return seen(question(view).markup);
    };
    expect(markup(1000)).toMatch(/Рапира → Гоблин 17 Попал −7/);
    expect(markup(4000)).not.toContain('Рапира');
  } finally { vi.useRealTimers(); }
});

// PHB RU p. 197. The save goes through the common question: one press asks, the die of the player answers.
it('asks for the own die of a death save like for any other, once, and it does not fall on the screen again', () => {
  const { sent, send } = desk(), press = (own: Partial<Token>) => {
    let save!: ReturnType<typeof useLifeSave>;
    function Phone() { save = useLifeSave(hero({ healthRevision: 4, ...own }), (cmd, done) => { send(cmd); done?.(cmd, { type: 'ack' }); }, false); return null; }
    draw(<Phone />);
    return save;
  };
  const save = press({ dice: 'hand' });
  save();
  save();
  expect(sent).toEqual([{ type: 'health', id: mira, revision: 4, change: { kind: 'deathSave' } }]);
  const asked = { ...ask({ kind: 'save', label: 'Спасбросок от смерти', event: undefined, target: undefined, plan: planD20({ kind: 'death', label: 'Спасбросок от смерти' }) }), battle: true as const };
  const view = table({ health: { current: 0, max: 9, temp: 0 }, dice: 'hand' }, { prompts: [asked] });
  expect(slots(question(view).markup)).toHaveLength(1);
  expect(box.entry).toMatchObject({ open: true, plan: { kind: 'death' } });

  let told!: ReturnType<typeof useDeathRoll>;
  function Phone() {
    const [revision, next] = useState(4);
    told = useDeathRoll(hero({ dice: 'hand', healthRevision: revision, ...(revision === 5 && { deathRoll: 12 }) }));
    if (revision === 4) next(5);
    return null;
  }
  draw(<Phone />);
  expect(told).toMatchObject({ fall: { faces: [{ d: 20, v: 12 }], animate: false } });
  expect(told.flying).toBeUndefined();
});

it('takes the initiative from own dice, and the bonus only from a guest', () => {
  const { sent, send } = desk();
  const seat = (bonuses: Record<string, number>) => draw(<MusterSeat send={send} disabled={false} view={table({ dice: 'hand' }, { turn: null,
    initiativeCall: { id: call, revision: 0, entries: {}, bonuses }, muster: { call, heroes: [{ id: mira, name: 'Мира', color: colors[0], portrait: null, state: 'roll' }] } })} />);
  seat({ [mira]: 3 });
  expect(box.entry).toMatchObject({ open: false, plan: { kind: 'initiative', groups: [{ flat: 3, dice: [{ d: 20 }] }] } });
  box.entry!.onSubmit({ by: 'hand', faces: [14] });
  seat({});
  box.entry!.onSubmit({ by: 'self', totals: [14] });
  box.entry!.onTable();
  expect(sent).toMatchObject([{ call, id: mira, roll: { kind: 'hand', input: { by: 'hand', faces: [14] }, mode: 'normal' } },
    { roll: { kind: 'hand', input: { by: 'self', totals: [14] }, bonus: 0 } }, { roll: { kind: 'digital', mode: 'normal', bonus: 0 } }]);
  expect((sent[0] as { roll: object }).roll).not.toHaveProperty('bonus');
});

// PHB RU pp. 49, 173. Two dice: the table has counted everything the hero has.
it('takes the advantage of the hero on initiative from the table', () => {
  const { sent, send } = desk();
  const page = (mode: 'normal' | 'advantage') => draw(<MusterSeat send={send} disabled={false} view={table({ dice: 'hand' }, { turn: null,
    initiativeCall: { id: call, revision: 0, entries: {}, bonuses: { [mira]: 3 }, modes: { [mira]: mode } }, muster: { call, heroes: [{ id: mira, name: 'Мира', color: colors[0], portrait: null, state: 'roll' }] } })} />);
  expect(page('advantage')).toMatch(/data-roll-mode="advantage"/);
  expect(box.entry!.plan.groups[0]!.dice).toHaveLength(2);
  box.entry!.onTable();
  expect(sent).toMatchObject([{ id: mira, roll: { kind: 'digital', mode: 'advantage' } }]);
  expect(page('normal')).toMatch(/data-roll-mode="normal"/);
  expect(box.entry!.plan.groups[0]!.dice).toHaveLength(1);
});

it('tells who else is throwing now', () => {
  const sign = signsUnder(table({}, { rolling: [{ id: mira, label: 'Рапира' }, { id: lev, label: 'Лук' }] }), new Set([lev, goblin]));
  expect(sign(mira)).toBeUndefined();
  expect(seen(draw(sign(lev)))).toContain('Бросает');
  expect(seen(draw(sign(goblin)))).toContain('Ждём ответа');
  const edge = table({}, { rolling: [{ id: lev, label: 'Лук' }] });
  expect(draw(signsUnder({ ...edge, tokens: edge.tokens.map(token => ({ ...token, x: 0 })) })(lev))).toContain('data-side="left"');
});

// На открытой карте спрашивает она сама, в листе только метка. Карта закрыта: вопрос целиком в листе.
it('в листе от вопроса метка, а без карты он сам, проверка же всегда ждёт меткой', () => {
  const held: Prompt = { id: call, kind: 'save', to: mira, label: 'Дребезги', ability: 'con', at: 0, plan: planD20({ kind: 'save', label: 'Дребезги', bonus: 2 }), choices: [{ id: 'roll' }] };
  const check: Prompt = { ...held, id: goblin, kind: 'check', asked: true, label: 'Внимательность', ability: undefined }, props = { send: nothing, disabled: false, onCall: nothing };
  const sheet = (prompts: Prompt[], map: boolean, onMap = false, own: Partial<Token> = {}) => draw(<SheetQuestion view={table(own, { prompts })} {...props} {...{ map, onMap }} />);
  const sign = /data-part="question-sign"/, whole = /data-part="question-sign"|Бросить/;
  expect(sheet([held], true)).toMatch(sign);
  expect(seen(sheet([held], true))).toContain('Вопрос стола');
  expect(sheet([held], true)).toContain('Вопрос стола: Дребезги');
  expect(sheet([held], true, true)).not.toMatch(whole);
  expect(seen(sheet([held], false, true))).toMatch(/Дребезги.*Спасбросок Телосложения.*Бросить/);
  expect(slots(sheet([held], false, true, { dice: 'hand' }))).toHaveLength(1);
  for (const map of [true, false]) for (const own of [{}, { dice: 'hand' as const }]) {
    const markup = sheet([check], map, false, own);
    expect(markup).toMatch(sign);
    expect([seen(markup), slots(markup).length]).toEqual([expect.stringContaining('Внимательность'), 0]);
  }
});

it('не называет проверку навыка спасброском, пока карта закрыта', () => {
  const card = (kind: string) => seen(draw(<PlayerPrompt view={table({ dice: 'hand' }, { prompts: [ask({ kind, ability: 'wis', event: undefined, target: undefined, choices: [{ id: 'strike', label: 'Да' }] })] })} send={nothing} disabled={false} />));
  expect(card('save')).toContain('Спасбросок Мудрости');
  expect(card('check')).not.toContain('Спасбросок');
});
