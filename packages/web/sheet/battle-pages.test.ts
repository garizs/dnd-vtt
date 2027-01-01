import { expect, it, vi } from 'vitest';
import type { BattleCard } from '@vtt/shared/table/battle.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import { deedsOf, titleOf, waysOf, type BattleHand } from '../src/table/battle.ts';
import { choosing, handPages } from './battle-pages.ts';

const action = { kind: 'action', count: 1 } as const, points = (count: number) => ({ kind: 'pool', name: 'Единицы чародейства', count }) as const;
const ball = (id: string, part: string, more: Partial<BattleCard> = {}): BattleCard => ({ id, name: 'Огненный шар', art: 'fireball', part, category: 'spell', source: 'sorcerer', level: 3,
  costs: [action], aim: { kind: 'area', shape: { s: 'sphere', size: 20 } }, ...more });
const cards = [ball('plain', 'Взорвать'), ball('hard', 'Помеха на спасбросок', { costs: [action, points(3)] }), ball('higher', 'Взорвать', { level: 4 }),
  { id: 'push', name: 'Толчок', art: 'shove', part: 'Толкнуть', category: 'common', costs: [action], aim: { kind: 'target', targets: ['orc'] } } satisfies BattleCard];
const handOf = (card: BattleCard, more: Partial<BattleHand> = {}) => ({ cards, card, pick: {}, can: false, commit() {}, drop() {}, select() {}, ...more }) as unknown as BattleHand;
const aimOf = (hand: BattleHand, refuse?: (why: string) => void) => { const mode = choosing({ tokens: [{ id: 'orc', name: 'Орк' }] } as unknown as View, hand, () => {}, undefined, refuse); if (mode?.kind !== 'aim') throw Error('не прицел'); return mode.aim; };

it('способы одного заклинания стоят одной кнопкой, круги остаются на своих страницах', () => {
  const { acts } = handPages(cards);
  expect(acts['3']!.map(t => [t.key, t.name])).toEqual([['plain', 'Огненный шар']]);
  expect(acts['4']!.map(t => t.key)).toEqual(['higher']);
  // Глагол у имени, у которого нет второго способа, ничего не говорит.
  expect(acts.com!.map(t => t.name)).toEqual(['Толчок']);
  expect(waysOf(cards, cards[0]!).map(c => c.id)).toEqual(['plain', 'hard']);
  // Одинаковые и по способу карточки прячут друг за друга ничего: обе остаются на дуге с полным именем.
  const twins = [ball('a', 'Взорвать'), ball('b', 'Взорвать')];
  expect(handPages(twins).acts['3']).toHaveLength(2);
  expect(titleOf([...twins, ball('c', 'Иначе')], twins[0]!)).toBe('Огненный шар · Взорвать');
});

it('два вида касания — одна рука на дуге, у гостя тоже', () => {
  const touch = (id: string, part: string, kind: 'target' | 'object'): BattleCard => ({ id, name: 'Коснуться', art: 'touch', part, category: 'common', costs: [{ kind: 'interaction', count: 1 }], aim: { kind, targets: ['orc'] } });
  expect(deedsOf([touch('one', 'Коснуться существа', 'target'), touch('thing', 'Коснуться предмета', 'object')]).map(c => c.id)).toEqual(['one']);
});

it('способ меняют в прицеле: точка остаётся, цена подписана, недоступный называет причину', () => {
  const select = vi.fn(), refuse = vi.fn(), pick = { point: { x: 3, y: 4 } };
  const [ways] = aimOf(handOf(cards[0]!, { pick, can: true, select })).choices!;
  expect(ways).toMatchObject({ key: 'way', folded: true, items: [{ name: 'Взорвать', pressed: true }, { name: 'Помеха на спасбросок', mark: '3', pressed: false }] });
  ways!.onPick('hard');
  expect(select).toHaveBeenCalledWith({ card: 'hard', pick });
  const spent = { ...cards[1]!, reason: 'Нет единиц' }, [row] = aimOf(handOf(cards[0]!, { cards: [cards[0]!, spent], select }), refuse).choices!;
  row!.onPick('hard');
  expect(refuse).toHaveBeenCalledWith('Нет единиц');
  expect(select).toHaveBeenCalledTimes(1);
});

it('у каждого способа его цена: в бою из карточки, между боями та, что отличает его от соседнего', () => {
  const pick = (id: string, part: string, time?: 'action' | 'bonus', costs: BattleCard['costs'] = []): BattleCard =>
    ({ id, name: 'Рука', art: 'hand', part, category: 'skill', costs, aim: { kind: 'object', range: 30 }, ...(time && { time }) });
  const costs = (...list: BattleCard[]) => aimOf(handOf(list[0]!, { cards: list })).choices![0]!.items.map(one => one.cost);
  expect(costs(pick('a', 'Вскрывает', 'action'), pick('b', 'Вскрывает, быстро', 'bonus'))).toEqual(['action', 'bonus']);
  expect(costs(pick('a', 'Вскрывает', 'action'), pick('b', 'В сумке', 'action'))).toEqual(['free', 'free']);
  const paid = [{ kind: 'bonus' as const, count: 1 }];
  expect(costs(pick('a', 'Вскрывает', undefined, paid), pick('b', 'В сумке', undefined, paid))).toEqual(['bonus', 'bonus']);
});

it('цель названа только голосом, о нескольких говорит число', () => {
  const one = aimOf(handOf(cards[3]!, { can: true, pick: { targets: ['orc'] } }));
  expect(one).toMatchObject({ title: 'Толчок', ask: null, about: 'Орк' });
  expect(one.count).toBeUndefined();
  const rays: BattleCard = { ...cards[3]!, id: 'rays', aim: { kind: 'target', targets: ['orc'], max: 3, repeat: true } };
  expect(aimOf(handOf(rays, { cards: [rays], pick: { targets: ['orc'] } })).count).toMatchObject({ n: 1, of: 3 });
});
