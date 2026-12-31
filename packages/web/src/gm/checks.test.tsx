import { creature } from '@garizs/dnd-core/data/creatures';
import { buildMob, editBody, recipeOf } from '@garizs/dnd-core/mob';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Study } from '@vtt/shared/table/field.ts';
import type { OwnMobItem } from '@vtt/shared/table/library.ts';
import type { Prompt } from '@vtt/shared/table/prompts.ts';
import { colors, command, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { ownCard } from '../prep/book-card.ts';
import { marked } from '../table/effect-fixture.ts';
import { GmUi } from '../table/Ui.tsx';
import { askCommand } from './AskTool.tsx';
import { decisionsOf } from './decisions.ts';
import { cardOf, GmCard, openParts, revealCommands, wordsCommand } from './GmCard.tsx';
import { MoodForm, moodCommand, readyMoods } from './MoodForm.tsx';
import { saveCommands, savesOf } from './quick.ts';
import { passCommand, turnBlocked } from './turn.ts';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`, [lev, mira, wolf] = [1, 2, 3].map(uuid) as [string, string, string];
const token = (id: string, name: string, more: Partial<Token> = {}): Token => ({ id, name, kind: 'hero', portrait: null, color: colors[0], x: 0, y: 0, ...more });
const beast = (more: Partial<Token> = {}) => token(wolf, 'Волк 2', { kind: 'mob', stats: { ac: 13, note: '' }, health: { current: 5, max: 11, temp: 0 }, ...more });
const view = (more: Partial<View> = {}, mob: Partial<Token> = {}): View => ({ tokens: [token(lev, 'Лев'), token(mira, 'Мира'), beast(mob)], map: null, turn: lev,
  initiative: { order: [lev, mira, wolf], round: 1, revision: 4 } as View['initiative'], ...more });
const prompt = (kind: Prompt['kind'], more: Partial<Prompt> = {}): Prompt => ({ id: uuid(7), kind, to: lev, label: 'Щит', at: 0, choices: [], ...more });
const valid = (cmd: Command) => command.safeParse({ ...cmd, context: uuid(9) }).success;

it('does not hold the turn for a check or an intention, but for everything else', () => {
  const quiet = [prompt('check', { asked: true }), prompt('mood', { to: wolf })];
  expect(turnBlocked(view({ prompts: quiet }))).toBeUndefined();
  expect(passCommand(view({ prompts: quiet }))).toMatchObject({ type: 'advance', id: lev });
  expect(turnBlocked(view({ prompts: [...quiet, prompt('reaction')] }))).toBe('Ждём ответа');
  expect(passCommand(view({ prompts: [...quiet, prompt('reaction')] }))).toBeUndefined();
});

it('asks the heroes together and throws for every mob by itself', () => {
  const v = view(), commands = saveCommands(v.tokens, 'dex');
  expect(commands).toEqual([{ type: 'askCheck', ids: [lev, mira], save: 'dex', dc: null, secret: false }, { type: 'askCheck', ids: [wolf], save: 'dex', dc: null, secret: false }]);
  expect(commands.every(valid)).toBe(true);
  expect(valid(askCommand({ heroes: [lev], skill: 'perception', dc: 15, secret: true }))).toBe(true);
  const known = view({ studies: { [wolf]: { ways: [], stats: [{ label: 'ЛОВ', score: 15, save: 2 }] } as Study } });
  expect(savesOf(known, [known.tokens[2]!]).slice(0, 2)).toEqual([{ id: 'str', name: 'СИЛ' }, { id: 'dex', name: 'ЛОВ', value: 2 }]);
  expect(savesOf(known, known.tokens).every(one => one.value === undefined)).toBe(true);
});

it('opens a part of the kind for the whole group, and closes what one figure has shown', () => {
  const known = view({ known: { 'name:Волк': ['ac'] } }), mob = known.tokens[2]!;
  expect(openParts(known, mob)).toMatchObject({ ac: true, hp: false, name: true });
  expect(revealCommands(known, mob, 'hp', true)).toEqual([{ type: 'known', kind: 'name:Волк', parts: ['ac', 'hp'] }]);
  expect(revealCommands(known, mob, 'ac', false)).toEqual([{ type: 'known', kind: 'name:Волк', parts: [] }]);
  // Shown with the old switch as well: both have to be closed.
  const both = view({ known: { 'name:Волк': ['ac', 'hp'] } }, { reveal: { health: 'exact', ac: true }, revealRevision: 3 }), shown = both.tokens[2]!;
  expect(revealCommands(both, shown, 'hp', false)).toEqual([{ type: 'known', kind: 'name:Волк', parts: ['ac'] },
    { type: 'reveal', id: wolf, revision: 3, reveal: { health: 'hidden', ac: true } }]);
  expect(openParts(view({}, { reveal: { defenses: true } }), beast({ reveal: { defenses: true } }))).toMatchObject({ defence: true, acts: false });
  expect(revealCommands(known, mob, 'name', false)).toEqual([{ type: 'reveal', id: wolf, revision: 0, reveal: { name: false } }]);
});

it('opens the state of one figure alone, and writes the words of the GM without losing the rest', () => {
  const dossier = { defenses: 'Иммунитет', features: 'Стая', conditions: 'Дрожит' };
  const known = view({ known: { 'name:Волк': ['ac'] } }, { reveal: { name: false }, revealRevision: 2, dossier }), mob = known.tokens[2]!;
  expect(openParts(known, mob).conditions).toBe(false);
  const [open, ...rest] = revealCommands(known, mob, 'conditions', true);
  expect(open).toEqual({ type: 'reveal', id: wolf, revision: 2, reveal: { name: false, conditions: true } });
  expect(rest).toEqual([]);
  const shown = beast({ reveal: { name: false, conditions: true } });
  expect(openParts(known, shown).conditions).toBe(true);
  expect(revealCommands(known, shown, 'conditions', false)).toEqual([{ type: 'reveal', id: wolf, revision: 0, reveal: { name: false, conditions: false } }]);
  expect(wordsCommand(mob, 'Окутан инеем')).toEqual({ type: 'reveal', id: wolf, revision: 2, reveal: { name: false }, dossier: { ...dossier, conditions: 'Окутан инеем' } });
  // An old figure has neither texts nor eyes yet.
  expect(valid(wordsCommand(beast(), '')) && valid(wordsCommand(beast(), 'я'.repeat(160))) && valid(open!)).toBe(true);
});

it('fills the card of a mob with what the table plays by, the twin of another one too', () => {
  const whole = { ways: [], stats: [{ label: 'СИЛ', score: 12, save: 1 }], defence: [{ type: 'fire', how: 'resist' }], guard: 'Не спит', traits: [{ name: 'Острый слух', text: 'Преимущество.' }], acts: [] } as unknown as Study;
  const other = uuid(4), told = view({ studies: { [other]: whole, [wolf]: { ways: [], like: other } as Study } });
  expect(cardOf(told, told.tokens[2]!, new Map())).toMatchObject({ scores: [{ name: 'СИЛ', score: 12, save: 1 }], guards: [{ art: 'damage:fire', how: 'resist' }], guard: 'Не спит', traits: [{ name: 'Острый слух' }] });
});

it('tells the senses, skills, languages and the multiattack of a mob in the words of its own card, with the live darkvision', () => {
  const recipe = editBody(recipeOf(creature('vampire-spawn')!), { set: 'sense', id: 'blindsight', value: 60 }), record = buildMob(recipe, { id: wolf, name: 'Волк' });
  const { senses, passive, skills, languages, multi, acts } = record, other = uuid(4);
  const whole = { ways: [], body: { senses, passive, skills, languages, multi }, acts } as unknown as Study, told = view({ studies: { [other]: whole, [wolf]: { ways: [], like: other } as Study } });
  const mine = ownCard({ id: wolf, kind: 'mob', name: 'Волк', color: colors[3], recipe } as unknown as OwnMobItem), figure = told.tokens.find(t => t.id === wolf)!;
  const bare = { ...figure, stats: undefined }, shown = cardOf(told, bare, new Map());
  expect(shown).toMatchObject({ senses: mine.senses, skills: mine.skills, languages: mine.languages });
  expect([shown.acts[0], shown.senses]).toEqual([mine.acts[0], ['Тёмное зрение 60 фт', 'Слепое зрение 60 фт', 'Пассивная Внимательность 13']]);
  expect(shown.acts[0]!.title).toBe('Мультиатака');
  const seen = { ...bare, stats: { ac: 13, note: '', creature: { size: 'medium', type: 'зверь', initiative: 2, darkvision: 120, speeds: {}, attacks: [] } } } as typeof figure;
  expect(cardOf(told, seen, new Map()).senses![0]).toBe('Тёмное зрение 120 фт');
});

it('asks what a creature is up to apart from the queue of decisions', () => {
  const asked = prompt('mood', { to: wolf, by: lev, label: 'Намерение', choices: [{ id: 'done', label: 'Без ответа' }] }), v = view({ prompts: [asked, prompt('check', { id: uuid(8) })] });
  expect(decisionsOf(v, new Map()).items.map(({ id }) => id)).toEqual([uuid(8)]);
  const page = renderToStaticMarkup(<GmUi screen="gm"><MoodForm view={v} images={new Map()} send={() => {}} disabled={false} prompt={asked} /></GmUi>);
  for (const words of ['Намерение: Волк 2', 'Атакует: Лев', 'Атакует: Мира', 'Хочет сбежать', 'Без ответа']) expect(page).toContain(words);
  expect(page).toContain('maxLength="120"');
  expect(readyMoods(view({ tokens: [token(lev, 'Л'.repeat(200))] }))[0]).toHaveLength(120);
  expect(moodCommand(asked, ' Ждёт ')).toEqual({ type: 'mood', id: wolf, text: 'Ждёт' });
  expect(valid(moodCommand(asked, 'Ждёт'))).toBe(true);
});

it('shows in the card of a hero the rage and the form among the states, the other captions below', () => {
  const effectLabels = [{ name: 'Песнь клинка', detail: 'осталось 1 мин', art: 'feature:bladesinging-bladesong', mark: true as const }, { name: 'С эффектами', detail: 'КД +3' }];
  const told = view({ fogRevision: 0, tokens: [token(lev, 'Лев', { effects: [marked('skill:rage', { uid: 'r', on: lev })] })], heroCards: { [lev]: { level: 5, ac: 14, effectLabels } } as unknown as View['heroCards'] });
  expect(cardOf(told, told.tokens[0]!, new Map())).toMatchObject({ conditions: [{ name: 'Песнь клинка', detail: 'осталось 1 мин' }, { art: 'feature:rage', name: 'Ярость' }],
    traits: [{ name: 'С эффектами', text: 'КД +3' }] });
});

it('leads from the card to the editor of his own mob, wherever the card has been opened from', () => {
  const card = (mob: Partial<Token>, change?: () => void) => renderToStaticMarkup(<GmUi screen="gm"><GmCard view={view({}, mob)} images={new Map()} send={() => {}} disabled={false} id={wolf} onClose={() => {}} change={change} /></GmUi>);
  const own = { origin: { id: uuid(8), version: 1 } } as Partial<Token>;
  expect(card(own)).toContain('Изменить моба');
  expect(card({})).not.toContain('Изменить моба');
  // The preparation opens the editor in its own way.
  expect(card(own, () => {})).not.toContain('Изменить моба');
});
