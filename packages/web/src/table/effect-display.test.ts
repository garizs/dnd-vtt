import type { ActiveEffect, Until } from '@garizs/dnd-core/mechanic';
import { describe, expect, it } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { effectViews } from '../../sheet/PlayEffects.tsx';
import { heldOn } from '../gm/quick.ts';
import { seatsOf, tokenView, unitOf } from './battle-model.ts';
import { termOf } from './effect-display.ts';
import { marked } from './effect-fixture.ts';

const mira: Token = { id: 'mira', name: 'Мира', kind: 'hero', x: 0, y: 0, portrait: null, color: colors[0] };
const norin: Token = { ...mira, id: 'norin', name: 'Норин', x: 1 };
const wolf: Token = { ...mira, id: 'wolf', name: 'Волк', kind: 'mob', x: 2 };
const since = { round: 1, turn: 'norin', n: 1 };
const bless: ActiveEffect = marked('spell:bless', { uid: 'bless', on: 'mira', from: 'norin', since, until: [{ minutes: 1 }], concentration: 'hold' });
const hold: ActiveEffect = { key: 'concentration', name: 'Благословение', art: 'spell:bless', mods: [], conditions: [], until: [{ minutes: 1 }],
  uid: 'hold', concentration: 'hold', on: 'norin', from: 'norin', since, power: 1, rule: 'bless' };
const poisoned: ActiveEffect = marked('condition:poisoned', { uid: 'poison', on: 'mira', from: 'wolf', since });

const table = (effects: ActiveEffect[], more: Partial<View> = {}): View => ({
  map: null, turn: 'wolf', clock: 3, initiative: { order: ['mira', 'norin', 'wolf'], round: 3, revision: 1 },
  tokens: [mira, norin, wolf].map(t => ({ ...t, effects: effects.filter(e => e.on === t.id) })), ...more,
});
describe('what acts on a creature', () => {
  it('В-44. На себе одна строка для концентрации и прибавки, отдельная для чужого заклинания', () => {
    const self = { ...bless, on: 'norin' };
    const another = { ...bless, on: 'norin', from: 'mira', uid: 'other', concentration: 'else' };
    const scene = table([self, hold, another], { fogRevision: 0 }), phone = { ...scene, fogRevision: undefined, self: 'norin' };
    const hero = scene.tokens[1]!, pictures = new Map<string, string>();
    const list = effectViews(phone, hero);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ key: 'hold', tone: 'own', left: '8 раундов' });
    expect(list[0]!.signs).toMatchObject([{ add: '+1к4', say: 'броски атаки +1к4' }, { add: '+1к4', word: 'спасброски' }]);
    expect(list[1]).toMatchObject({ from: 'Мира', tone: 'good' });
    const rows = heldOn(scene, hero);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ uid: 'hold', hold: true, hint: expect.stringContaining('+1к4') });
    const marks = [
      { art: 'spell:bless', name: 'Благословение', detail: 'Концентрация · 8 раундов' },
      { art: 'spell:bless', name: 'Благословение', detail: 'Мира · 8 раундов' },
    ];
    for (const view of [scene, phone]) {
      expect(tokenView(view, hero, pictures).statuses).toEqual(marks.map(m => ({ art: m.art, title: m.name + ' · ' + m.detail })));
    }
    expect(unitOf(scene, hero, pictures).concentration?.detail).toBe('8 раундов');
    expect(unitOf(scene, hero, pictures).marks).toEqual(marks.slice(1));
    expect(seatsOf(phone, pictures).find(t => t.id === hero.id)?.marks).toEqual(marks);
    const cleared = { ...hero, effects: [] };
    expect(tokenView(phone, cleared, pictures).statuses).toBeUndefined();
    expect(unitOf(phone, cleared, pictures).marks).toBeUndefined();
    for (const other of [table([]), table([], { self: 'mira' })]) {
      expect(tokenView(other, hero, pictures).statuses).toBeUndefined();
      expect(unitOf(other, hero, pictures).marks).toBeUndefined();
    }
  });

  it('6.8. Два союзника наложили одно и то же. Каждый срок рядом со своим источником', () => {
    const second = { ...bless, uid: 'other', from: 'lada', since: { ...since, round: 6 }, concentration: 'second' };
    const scene = table([bless, second], { clock: 8, self: 'mira' });
    scene.tokens.push({ ...mira, id: 'lada', name: 'Лада' });
    const target = scene.tokens[0]!;
    expect(effectViews(scene, target)).toMatchObject([
      { key: bless.uid, from: 'Норин', left: '3 раунда' }, { key: second.uid, from: 'Лада', left: '8 раундов' },
    ]);
    expect(heldOn(scene, target).map(e => e.hint)).toEqual([expect.stringContaining('Норин · 3 раунда'), expect.stringContaining('Лада · 8 раундов')]);
    expect(unitOf(scene, target, new Map()).marks?.map(e => e.detail)).toEqual(['Норин · 3 раунда', 'Лада · 8 раундов']);
  });

  it('Две части одного заклинания от одной руки показаны одним знаком, сроки обеих в подписи', () => {
    const sick = { ...bless, uid: 'sick', concentration: undefined }, stun = { ...sick, uid: 'stun', key: 'stun', until: [{ minutes: 3 }] };
    const scene = table([sick, stun], { self: 'mira' });
    expect(unitOf(scene, scene.tokens[0]!, new Map()).marks).toHaveLength(1);
    expect(unitOf(scene, scene.tokens[0]!, new Map()).marks![0]!.detail).toContain(' / ');
  });
});

describe('the rest of a term', () => {
  const left = (until: Until[], view: Partial<View> = {}, more: Partial<ActiveEffect> = {}) =>
    termOf({ ...poisoned, until, ...more }, table([], view));
  it.each([
    [{ minutes: 0.1 }, 1, '1 раунд'], [{ minutes: 0.3 }, 1, '3 раунда'], [{ minutes: 1 }, 1, '1 минута'], [{ minutes: 1 }, 2, '9 раундов'],
    [{ minutes: 1 }, 11, 'меньше раунда'], [{ minutes: 10 }, 1, '10 минут'], [{ minutes: 10 }, 80, '3 минуты'], [{ minutes: 60 }, 1, '1 час'],
    [{ minutes: 80 }, 1, '1 час 20 минут'], [{ minutes: 480 }, 1, '8 часов'], [{ manual: true }, 1, 'до снятия'],
    [{ rest: 'short' }, 1, 'до короткого отдыха'], [{ rest: 'long' }, 1, 'до долгого отдыха'],
  ] as [Until, number, string][])('%o on round %i', (until, clock, text) => expect(left([until], { clock })).toBe(text));

  it('names whose turn a boundary belongs to', () => {
    expect(left([{ edge: { of: 'target', at: 'turnEnd' }, skip: 0 }])).toBe('до конца хода: Мира');
    expect(left([{ edge: { of: 'source', at: 'turnEnd' }, skip: 1 }], { turn: 'mira' })).toBe('до конца хода: Волк');
    expect(left([{ edge: { of: 'source', at: 'turnStart' }, skip: 0 }], {}, { since: { ...since, round: 3 } })).toBe('до начала следующего хода: Волк');
    // Imposed in this very turn, it skips the end of it. A round later the same turn is the last one.
    const next: Until[] = [{ edge: { of: 'source', at: 'turnEnd' }, skip: 1 }];
    expect(left(next, {}, { since: { round: 3, turn: 'wolf', n: 1 } })).toBe('до конца следующего хода: Волк');
    expect(left(next, {}, { since: { round: 2, turn: 'wolf', n: 1 } })).toBe('до конца хода: Волк');
    // The phone does not learn who it is.
    expect(left(next, {}, { from: undefined })).toBe('до конца хода: источник');
  });
});
