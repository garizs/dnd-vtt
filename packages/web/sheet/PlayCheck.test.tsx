import type { RollInput } from '@garizs/dnd-core/mechanic';
import { planD20 } from '@garizs/dnd-core/plan';
import { UiRoot } from '@garizs/dnd-ui/Root';
import { useState, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Bad } from '@vtt/shared/table/field.ts';
import type { Prompt } from '@vtt/shared/table/prompts.ts';
import { colors, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { tokenView } from '../src/table/battle-model.ts';
import { uiLabels } from '../src/table/ui-labels.ts';
import { modeOf } from './play-modes.tsx';
import type { PlayMode } from '@garizs/dnd-ui/play/PlayScreen';
import { hideoutsOf } from './play-things.ts';
import { PlayCheck } from './PlayCheck.tsx';
import { LaterCheck, useQuestion } from './PlayPrompts.tsx';

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`, [mira, goblin] = [1, 2].map(uuid) as [string, string];
const hero = (more: Partial<Token> = {}): Token => ({ id: mira, name: 'Мира', kind: 'hero', portrait: null, color: colors[0], x: 0, y: 0, ...more });
const table = (more: Partial<View> = {}, own: Partial<Token> = {}): View => ({ self: mira, map: null, turn: mira, initiative: { order: [mira], round: 1, revision: 4 } as View['initiative'],
  tokens: [hero(own), { ...hero(), id: goblin, name: 'Гоблин', kind: 'mob' }], sheet: { revision: 0 } as View['sheet'], ...more });
const nothing = () => {}, draw = (what: ReactNode) => renderToStaticMarkup(<UiRoot labels={uiLabels}>{what}</UiRoot>), seen = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const request: Prompt = { battle: true, id: uuid(5), kind: 'check', asked: true, to: mira, label: 'Внимательность', at: 0, plan: planD20({ kind: 'check', label: 'Внимательность', bonus: 7 }), choices: [{ id: 'roll' }] };
const shield: Prompt = { battle: true, id: uuid(6), kind: 'reaction', to: mira, label: 'Щит', at: 1, strike: { total: 16, armor: 13 }, choices: [{ id: '0', label: 'Щит', slot: 1 }, { id: 'pass', pass: true }] };

type Question = ReturnType<typeof useQuestion>;
/** The question as the phone sees it, step by step: every step does something with what is shown and is drawn again. */
function phone(view: View, steps: ((question: Question) => void)[] = [], more: { send?(command: Command, done?: () => void): void; say?(text: string): void; bad?: Bad } = {}) {
  let last: Question;
  function Phone() {
    const [done, next] = useState(0);
    last = useQuestion(view, more.send ?? nothing, false, more.bad, { say: more.say });
    if (done < steps.length) { steps[done]!(last); next(done + 1); }
    return last?.mode?.kind === 'custom' ? last.mode.content : null;
  }
  return { html: draw(<Phone />), get question() { return last; } };
}
const propsOf = (question: Question) => (question!.mode as { content: ReactElement<{ onLater(): void; onRoll(): void }> }).content.props;

it('asks for the check of the GM by its name and with the bonus of the plan', () => {
  const { html } = phone(table({ prompts: [request] }));
  for (const words of ['ГМ просит проверку', 'Внимательность', '+7']) expect(seen(html)).toContain(words);
  expect(html).toContain('aria-label="Позже"');
  const save = { ...request, label: 'Спасбросок Ловкости', ability: 'dex' as const };
  expect(seen(phone(table({ prompts: [save] })).html)).toContain('Спасбросок Ловкости');
  // Own dice: the window asks at once.
  expect(phone(table({ prompts: [request] }, { dice: 'hand' })).html).toContain('data-slot');
});

it('says who asks above own dice, and takes the same question again after the GM has taken the answer back', () => {
  const { asked: _, ...own } = request;
  expect(phone(table({ prompts: [request] }, { dice: 'hand' })).html).toContain('ГМ просит · Внимательность');
  expect(phone(table({ prompts: [own] }, { dice: 'hand' })).html).not.toContain('ГМ просит');
  let last: Question;
  function Phone() {
    const [step, next] = useState(0), prompts = step === 1 ? undefined : [request];
    last = useQuestion(table({ prompts }), (_: Command, done?: () => void) => done?.(), false);
    if (!step) { propsOf(last).onRoll(); next(1); } else if (step === 1) next(2);
    return null;
  }
  draw(<Phone />);
  expect((last!.mode as { content: ReactElement<{ pending: boolean }> }).content.props.pending).toBe(false);
});

it('puts any other question before the check, even a later one', () => {
  const both = phone(table({ prompts: [request, shield] }));
  expect(both.question).toMatchObject({ id: shield.id, mode: { kind: 'ask' } });
  expect(phone(table({ prompts: [request, shield] }), [question => expect(question!.later).toBeUndefined()]).question!.kind).toBe('reaction');
});

it('puts the check away, leaves the aim alone and brings it back by a tap', () => {
  const view = table({ prompts: [request] }), away = phone(view, [question => propsOf(question).onLater()]);
  expect(away.question).toMatchObject({ later: { text: 'Внимательность' } });
  expect(away.question!.mode).toBeUndefined();
  const choosing = { kind: 'aim', aim: { title: 'Лук' }, yes: { label: 'Лук', onTap: nothing } } as unknown as PlayMode;
  expect(modeOf({ view, me: view.tokens[0]!, disabled: false, hand: 'right', reactions: [], ready: false, onEndTurn: nothing, choosing, question: away.question!.mode }).kind).toBe('aim');
  expect(phone(view, [question => propsOf(question).onLater(), question => question!.later!.open()]).question!.mode).toBeDefined();
  // Own dice are put away in the same manner.
  expect(phone(table({ prompts: [request] }, { dice: 'self' }), [question => propsOf(question).onLater()]).question!.later).toBeDefined();
});

it('shows every other request over the ones put away, and the plate brings all of them back', () => {
  const view = table({ prompts: [request] }), stealth = { ...request, id: uuid(7), label: 'Скрытность' }, later = (question: Question) => propsOf(question).onLater();
  const comes = (...more: Prompt[]) => { view.prompts = [request, ...more]; };
  const second = phone(view, [question => { later(question); comes(stealth); }]);
  expect(second.question).toMatchObject({ id: stealth.id });
  expect(second.question!.mode).toBeDefined();
  // What holds the fight still goes first, and nothing is forgotten behind it.
  comes();
  expect(phone(view, [question => { later(question); comes(stealth, shield); }]).question!.id).toBe(shield.id);
  comes(stealth);
  const both = phone(view, [later, later]);
  expect(both.question).toMatchObject({ later: { text: 'Броски: 2' } });
  expect(both.question!.mode).toBeUndefined();
  expect(draw(<LaterCheck {...both.question!.later!} />)).toContain('aria-label="Броски ждут: Внимательность, Скрытность"');
  const ids: string[] = [], back = (question: Question) => { ids.push(question!.id); later(question); };
  expect(phone(view, [later, later, question => question!.later!.open(), back, back]).question!.later).toBeDefined();
  expect(ids).toEqual([request.id, stealth.id]);
  // The second one is answered or gone: the first is still here.
  expect(phone(view, [later, later, () => comes()]).question).toMatchObject({ id: request.id, later: { text: 'Внимательность' } });
});

it('does not blame the dice of one request for those of another', () => {
  const stealth = { ...request, id: uuid(7), label: 'Скрытность' }, view = table({ prompts: [request, stealth] }, { dice: 'self' });
  type Own = { bad?: Bad; onAnswer(choice: string, roll: RollInput): void; onLater(): void };
  const own = (question: Question) => (question!.mode as { content: ReactElement<Own> }).content.props;
  const refused = (question: Question) => own(question).onAnswer('roll', { by: 'self', totals: [99] });
  expect(own(phone(view, [refused], { bad: { min: 8, max: 27 } }).question).bad).toBeDefined();
  expect(own(phone(view, [refused, question => own(question).onLater()], { bad: { min: 8, max: 27 } }).question).bad).toBeUndefined();
});

it('says that the GM has seen a secret roll, and nothing after an open one', () => {
  const said: string[] = [], sent: Command[] = [], send = (cmd: Command, done?: () => void) => { sent.push(cmd); done?.(); }, say = (text: string) => { said.push(text); };
  phone(table({ prompts: [request] }), [question => propsOf(question).onRoll()], { send, say });
  expect(said).toEqual([]);
  phone(table({ prompts: [{ ...request, quiet: true }] }), [question => propsOf(question).onRoll()], { send, say });
  expect(said).toEqual(['Мастер увидел бросок']);
  expect(sent).toEqual(Array(2).fill({ type: 'answerPrompt', id: mira, prompt: request.id, choice: 'roll' }));
});

it('offers between the fights to check, and to hide only where it is possible', () => {
  const pad = (onHide?: () => void) => {
    const mode = modeOf({ view: table({ initiative: undefined, turn: null }), me: hero(), disabled: false, hand: 'right', reactions: [], ready: false, onEndTurn: nothing,
      calm: { acting: false, onActs: nothing, onSheet: nothing, onCheck: nothing, onHide } });
    return mode.kind === 'custom' ? [...draw(mode.content).matchAll(/data-part="(\w+)"/g)].map(m => m[1]) : [];
  };
  expect(pad(nothing)).toEqual(['sheet', 'acts', 'hide', 'check']);
  expect(pad()).toEqual(['sheet', 'acts', 'check']);
  const grid = draw(<PlayCheck skills={[{ id: 'stealth', name: 'Скрытность', bonus: 9, proficient: true }, { id: 'arcana', name: 'Магия', bonus: -1 }]} onPick={nothing} onClose={nothing} />);
  for (const words of ['Скрытность +9', 'Магия −1']) expect(seen(grid)).toContain(words);
});

// PHB RU p. 177.
it('shows the cells where the hero can hide, and says that he has', () => {
  // Cells 1 and 4 of a map of 3 × 2.
  const grid = { cols: 3, rows: 2 } as View['grid'], mask = '48';
  expect(hideoutsOf(table({ grid, hideouts: mask }))).toEqual([{ x: 1, y: 0 }, { x: 1, y: 1 }]);
  expect(hideoutsOf(table({ grid }))).toEqual([]);
  expect(tokenView(table(), hero({ sneaking: true }), new Map()).statuses).toEqual([{ art: 'feature:base:hide', title: 'Скрыт' }]);
});
