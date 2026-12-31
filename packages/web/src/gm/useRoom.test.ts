import { expect, it } from 'vitest';
import type { Prompt } from '@vtt/shared/table/prompts.ts';
import { askedAbout } from './useRoom.ts';

const prompt = (id: string, to: string, at: number, more: Partial<Prompt> = {}): Prompt => ({ id, to, at, kind: 'save', label: 'Огненный шар', choices: [{ id: 'roll' }], ...more });

it('карта отступает ради того, о ком спросили, того, кто ходит, и того, кто бьёт', () => {
  expect(askedAbout({ turn: 'Мира' })).toEqual([]);
  expect(askedAbout({ turn: 'Мира', prompts: [prompt('a', 'Огр', 1, { kind: 'mood' })] })).toEqual([]);
  expect(askedAbout({ turn: 'Огр', prompts: [prompt('b', 'Тор', 2), prompt('a', 'Мира', 1, { by: 'Огр' })] })).toEqual(['Мира', 'Огр', 'Тор']);
  // The lair waits between two turns, a silent telephone during one.
  expect(askedAbout({ turn: 'Мира', gap: { key: 'k', lairs: [{ id: 'Дракон', acts: [] }] } })).toEqual(['Мира']);
  expect(askedAbout({ turn: 'Огр', hold: [{ id: 'Мира', name: 'Мира' }] as never })).toEqual(['Огр', 'Мира']);
});
