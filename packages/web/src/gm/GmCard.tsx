import { handmade } from '@garizs/dnd-core/creature';
import { damageName } from '@garizs/dnd-core/damageTypes';
import { parseDice } from '@garizs/dnd-core/dice';
import { formatDice } from '@garizs/dnd-core/notation';
import type { RevealPart, StatBlockView } from '@garizs/dnd-ui/table/StatBlock';
import { ExamineWindow } from '@garizs/dnd-ui/table/StatBlock';
import { useEffect, useState, type ReactNode } from 'react';
import { sizeNames, type MonsterDetails } from '@vtt/shared/table/bestiary.ts';
import { sizeOf, span } from '@vtt/shared/table/footprint.ts';
import type { StudyPart } from '@vtt/shared/table/field.ts';
import { defaultReach, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { lessonsOf } from '@vtt/shared/table/scenes.ts';
import { lineOf } from '../../sheet/study.ts';
import { studyWhole, unitOf, type Pictures } from '../table/battle-model.ts';
import { catalog } from '../table/catalog.ts';
import { ownSave, ownWords } from '../table/own-numbers.ts';
import { msg } from '../table/i18n.ts';
import { trial } from '../mode.ts';
import { openPrepAfter } from '../prep/address.ts';
import { linesOf, multiOf } from '../prep/book-card.ts';
import { sendAll } from './figures.ts';
import { LevelButton } from './GmLevel.tsx';
import { LairForm } from './GmLegends.tsx';
import type { Part } from './GmTurn.tsx';
import { HeroTune, MobTune } from './HeroTune.tsx';
import './gm-panels.css';

const speedNames = { fly: msg('Полёт'), swim: msg('Плавание'), climb: msg('Лазание'), burrow: msg('Копание') } as const;

/** What the table knows about a figure, in the words of the shared card. */
export function cardOf(view: View, token: Token, images: Pictures, book?: MonsterDetails): StatBlockView {
  const { health = { kind: 'words', text: msg('Хиты не указаны') }, ac, marks, ...face } = unitOf(view, token, images);
  const { creature, note } = token.stats ?? {}, hero = view.heroCards?.[token.id], speeds = creature?.speeds ?? token.movement?.speeds ?? {};
  const senses = [hero && msg`Инициатива ${(hero.initiative < 0 ? '−' : '+') + Math.abs(hero.initiative)}`, hero?.passivePerception != null && msg`Пассивное Восприятие ${hero.passivePerception}`,
    (hero?.darkvision ?? creature?.darkvision) ? msg`Тёмное зрение ${hero?.darkvision ?? creature?.darkvision} фт` : ''].filter(v => !!v) as string[];
  // Everything the table itself plays by. A creature that is not on the map yet has only its record.
  const { stats = [], defence = [], guard, acts, traits = [], own = {}, body = book?.record } = studyWhole(view, token.id) ?? {}, numbers = ownWords(own, !!body);
  // The darkvision of the figure is the word of the GM, the table lights the map by it.
  const lines = body ? linesOf({ ...body, senses: { ...body.senses, darkvision: creature?.darkvision ?? body.senses.darkvision } }, own) : { senses };
  const rows: StatBlockView['acts'] = acts?.map((act, i) => {
    const { key, detail, ...line } = lineOf(act, i, token.art);
    return { ...line, id: key, facts: detail, ...(handmade(act) && { own: true }) };
  }) ?? (creature?.attacks ?? []).map(({ name, hit, damage, reach = defaultReach }, i) => ({
    id: String(i), title: name, art: token.art ?? 'item:longsword', price: { kind: 'attack', bonus: hit },
    effects: damage ? [{ kind: 'damage', formula: formatDice(parseDice(damage)) }] : [], facts: { kind: 'range', text: msg`${reach} фт` },
  }));
  return {
    ...face, ...(ac !== undefined && { ac }), health, conditions: marks, ...lines, scores: stats.map(({ label, score, save }) => ({ id: label, name: label, score, save, ...(ownSave(own, label) && { own: true }) })),
    ...(numbers.length && { numbers }), ...(own.hp !== undefined && health.kind === 'exact' && health.max === own.hp && { ownHealth: true }),
    guards: defence.map(({ type, how }) => ({ art: 'damage:' + type, name: damageName(type), how })), ...(guard && { guard }),
    about: hero ? [msg`Уровень ${hero.level}`, sizeNames[hero.size ?? sizeOf(token)], hero.size && hero.size !== sizeOf(token) && msg`на карте: ${sizeNames[sizeOf(token)]}`].filter(Boolean).join(' · ') : [sizeNames[creature?.size ?? sizeOf(token)], creature?.type, book && msg`опасность ${book.summary.cr}`].filter(Boolean).join(' · '),
    speeds: [{ feet: token.movement?.speed ?? 0 }, ...(Object.keys(speedNames) as (keyof typeof speedNames)[])
      .flatMap(mode => speeds[mode] ? [{ name: speedNames[mode], feet: speeds[mode] }] : [])],
    acts: body ? [...multiOf({ multi: body.multi, acts: acts ?? book?.record.acts ?? [] }), ...rows] : rows,
    // The sheet lists what acts there and the table does not count. What has a mark is among the states already.
    traits: hero ? (hero.effectLabels ?? []).filter(({ mark }) => !mark).map(({ name, detail }) => ({ name, text: detail ?? '' })) : traits.map(({ name, text = '' }) => ({ name, text })),
    ...(note && { note }), ...(book && { source: { title: msg`SRD 5.1, с. ${book.summary.page} · CC BY 4.0`, text: book.text } }),
  };
}

const flags = { ac: 'ac', defence: 'defenses', acts: 'attacks', traits: 'features', conditions: 'conditions' } as const;
/** Whether this one figure has been shown with the old switches. «Ранен» tells of the wounds too, only roughly. */
function shownOn({ reveal: r, guise, portrait }: Token, part: RevealPart): boolean {
  if (part === 'name') return r?.name !== false;
  // Under somebody else's name the drawing stays with the GM until this very eye is opened.
  if (part === 'portrait') return r?.portrait ?? !(guise && !portrait && r?.name !== false);
  if (part === 'hp') return r?.health === 'exact';
  if (part === 'wound') return r?.health === 'bar' || r?.health === 'status';
  return part !== 'stats' && !!r?.[flags[part]];
}
const parts = ['name', 'portrait', 'ac', 'hp', 'wound', 'defence', 'stats', 'acts', 'traits', 'conditions'] as const satisfies readonly RevealPart[];
const learnt = ({ known }: View, token: Token): readonly StudyPart[] => lessonsOf(token).flatMap(key => known?.[key] ?? []);
/** What the players see of a mob now: learnt about its kind or shown on this figure. */
export const openParts = (view: View, token: Token): Partial<Record<RevealPart, boolean>> =>
  Object.fromEntries(parts.map(part => [part, shownOn(token, part) || learnt(view, token).some(one => one === part)]));
/** The group knows a kind, not a figure. The name, the portrait and the state belong to the figure alone. */
export function revealCommands(view: View, token: Token, part: RevealPart, on: boolean): Command[] {
  const set = (value: Token['reveal']): Command => ({ type: 'reveal', id: token.id, revision: token.revealRevision ?? 0, reveal: { ...token.reveal, ...value } });
  if (part === 'name' || part === 'portrait' || part === 'conditions') return [set({ [part]: on })];
  const known = learnt(view, token), [kind] = lessonsOf(token) as [string];
  if (on) return known.includes(part) ? [] : [{ type: 'known', kind, parts: [...view.known?.[kind] ?? [], part] }];
  const closed: Token['reveal'] = part === 'hp' || part === 'wound' ? { health: 'hidden' } : part === 'stats' ? {} : { [flags[part]]: false };
  const lessons = lessonsOf(token).filter(key => view.known?.[key]?.some(one => one === part));
  return [...lessons.map(key => ({ type: 'known' as const, kind: key, parts: view.known![key]!.filter(one => one !== part) })), ...(shownOn(token, part) ? [set(closed)] : [])];
}

/** The longest line of the GM about a state: see dossier in reveal.ts. */
const wordsLimit = 160;
/** What the eye shows stays as it is, and so do the other texts of the card. */
export const wordsCommand = ({ id, revealRevision = 0, reveal, dossier }: Token, conditions: string): Command =>
  ({ type: 'reveal', id, revision: revealRevision, reveal: { ...reveal }, dossier: { ...dossier, conditions } });

/** The card of any figure over the map. */
export function GmCard({ view, images, send, disabled, id, onClose, onEdit, change, children }: Part & { id: string; onClose(): void; /** The way to the editor of this mob. */ onEdit?(): void;
  /** Another way to the table: a line of edits makes the commands itself when their turn comes. */ change?(make: (view: View, token: Token) => Command[]): void; children?: ReactNode }) {
  const token = view.tokens.find(t => t.id === id), srd = token?.stats?.creature?.srd;
  const [book, setBook] = useState<MonsterDetails>();
  useEffect(() => {
    if (!srd) return;
    let live = true;
    // Without the text of the book the card still shows everything the table plays by.
    catalog.get(srd).then(value => { if (live) setBook(value); }, () => {});
    return () => { live = false; };
  }, [srd]);
  // A press on an eye takes the focus from the words: they leave first, and the eye waits for the card with the next revision.
  // The answer comes before that card. A refusal has no answer here: the screen says why, and nothing is waited for.
  const revision = token?.revealRevision ?? 0, [sent, setSent] = useState<{ revision: number; taken?: boolean }>();
  const saving = sent?.revision === revision && (disabled || !!sent.taken);
  useEffect(() => setSent(undefined), [revision]);
  const [late, setLate] = useState<{ part: RevealPart; on: boolean }>();
  useEffect(() => {
    if (!late || saving) return;
    setLate(undefined);
    if (token && !disabled) sendAll(send, revealCommands(view, token, late.part, late.on));
  }, [late, saving]);
  if (!token) return null;
  const show = (part: RevealPart, on: boolean) => {
    if (change) change((view, token) => revealCommands(view, token, part, on));
    else if (saving) setLate({ part, on });
    else if (!disabled) sendAll(send, revealCommands(view, token, part, on));
  };
  const write = (text: string) => {
    if (change) return change((_, token) => [wordsCommand(token, text)]);
    if (disabled) return;
    setSent({ revision });
    send(wordsCommand(token, text), () => setSent(now => now && { ...now, taken: true }));
  };
  const page = book?.summary.id === srd ? book : undefined, mob = token.kind === 'mob';
  // At the table the way to his own mob is the same wherever the card has been opened from.
  const own = change || trial ? undefined : token.origin?.id, edit = onEdit ?? (own ? () => { openPrepAfter({ page: 'mobs', mob: own }); onClose(); } : undefined);
  const name = page && !token.origin ? page.summary.name : token.name.replace(/\s+\d+$/, '');
  return <ExamineWindow open view={cardOf(view, token, images, page)} span={span(token)} onClose={onClose} onEdit={edit}
    {...(mob && { note: msg`Для всех: ${name}`, reveal: openParts(view, token), onReveal: show, words: { value: token.dossier?.conditions ?? '', limit: wordsLimit, onWords: write } })}>
    {mob ? <>{children}{!change && <MobTune {...{ view, token, disabled, onClose }} prep={!trial} onSend={commands => sendAll(send, commands)} />}{!trial && <LairForm token={token} disabled={disabled} onSave={command => { if (change) change(() => [command]); else send(command); }} />}</>
      : <>{children}{view.heroDesk?.[id] && <LevelButton view={view} id={id} send={send} disabled={disabled} />}
        {!change && <HeroTune {...{ view, token, disabled, onClose }} onSend={commands => sendAll(send, commands)} />}</>}</ExamineWindow>;
}
