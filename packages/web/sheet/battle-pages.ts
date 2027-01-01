import { createElement } from 'react';
import { WallPicker } from '../src/table/WallPicker.tsx';
import { SharePicker } from '../src/table/SharePicker.tsx';
import type { AimChoice } from '@garizs/dnd-ui/Aim';
import type { ActionPage, ActionTile } from '@garizs/dnd-ui/play';
import type { PlayMode } from '@garizs/dnd-ui/PlayBattle';
import type { BattleCard } from '../../shared/src/table/battle.ts';
import { reasons } from '../../shared/src/table/dice.ts';
import type { Token, View } from '../../shared/src/table/protocol.ts';
import { battlePrice, battleFacts, cardArt, cardTile, byName, deedsOf, titleOf, waysOf, type BattleHand } from '../src/table/battle.ts';
import { msg } from '../src/table/i18n.ts';
import { uiLabels } from '../src/table/ui-labels.ts';

export const stableKey = (c: BattleCard) => JSON.stringify([c.category, c.art, c.arm, c.item, c.source, c.part, c.level]);
const tile = (c: BattleCard, name: string): ActionTile => ({
  key: c.id, name, art: cardArt(c), reason: c.reason, cost: cardTile(c).cost,
  // Тот же клинок, но бросить: у броска две дальности.
  ...(c.category === 'attack' && c.aim.long !== undefined && { mark: '↗' }),
  ...(c.costs.some(k => k.pact) && { mark: msg('Договор') }),
});
/** Разбивка готовых вариантов на те же страницы дуги. Ключ команды одноразовый,
 * для постоянной главной кнопки запоминается источник, оружие и вариант. */
export function handPages(cards: BattleCard[], favourite?: string) {
  const pages: ActionPage[] = [
    { key: 'atk', name: msg('Атаки'), symbol: 'system:swords' },
    { key: 'com', name: msg('Общие'), symbol: 'system:walk' },
  ];
  const acts: Record<string, ActionTile[]> = { atk: [], com: [] };
  for (const c of deedsOf(cards)) {
    const key = c.category === 'common' ? 'com' : c.category === 'spell' && c.level ? String(c.level) :
      c.category === 'item' ? 'items' : 'atk';
    if (!acts[key]) acts[key] = [];
    acts[key].push(tile(c, titleOf(cards, c)));
  }
  for (const level of Object.keys(acts).map(Number).filter(Number.isInteger).sort((a, b) => a - b))
    pages.push({ key: String(level), level, name: msg`Заклинания ${level} круга` });
  if (acts.items) pages.push({ key: 'items', name: msg('Предметы'), art: acts.items[0]!.art });
  for (const page of pages) page.empty = acts[page.key]!.every(t => !!t.reason);
  const main = cards.find(c => stableKey(c) === favourite) ?? cards.find(c => c.category === 'attack' && !c.reason) ??
    cards.find(c => c.category === 'attack') ?? cards.find(c => c.category === 'creature' && !c.reason);
  return { pages, acts, main: main && tile(main, titleOf(cards, main)) };
}

/** How the d20 of this aim is going to be thrown: the table counts it, the player reads why and may only hide it. */
function dieOf({ card, forecast }: BattleHand, seen?: { secret: boolean; onSecret(on: boolean): void }) {
  if (!seen || !card?.gives?.some(g => g.kind === 'attack')) return;
  const rows = forecast ? [forecast, ...forecast.targets.length === 1 ? forecast.targets : []] : [], shared = forecast?.targets ?? [];
  const all = (key: 'adv' | 'dis') => shared.length > 0 && shared.every(t => t[key]);
  const mode = forecast?.dis || all('dis') ? 'disadvantage' as const : all('adv') ? 'advantage' as const : 'normal' as const;
  const why = reasons(rows.flatMap(row => row.why ?? []));
  return { value: seen.secret ? 'secret' as const : 'normal' as const, mode, why, ways: ['normal', 'secret'] as const, counted: true as const, onPick: (way: string) => seen.onSecret(way === 'secret') };
}

/** Чем один способ дороже другого: «3» единицы у метамагии, ничего у простого заклинания. */
const extraOf = (c: BattleCard) => c.costs.filter(p => p.kind === 'pool').reduce((n, p) => n + (p.count ?? 1), 0);
/** Способы того, что целят: дротики или вдвое дальше, исцелить или снять болезнь, удар или лечение. */
function wayRow({ cards, card, pick, can, select }: BattleHand, refuse?: (why: string) => void): AimChoice | undefined {
  const ways = card ? waysOf(cards, cards.find(c => c.id === card.id)!) : [];
  if (!card || ways.length < 2) return;
  const least = Math.min(...ways.map(extraOf));
  // Between fights nothing takes time. The sign stands there only when it is what tells one way from another.
  const paced = new Set(ways.map(c => c.time)).size > 1, spends = (c: BattleCard) => { const { cost } = cardTile(c); return cost === 'free' && paced && c.time || cost; };
  return { key: 'way', label: card.name, folded: card.aim.kind !== 'self' && (can || ways.some(c => extraOf(c) > least)),
    items: ways.map(c => ({ key: c.id, name: c.part!, art: cardArt(c), cost: spends(c), pressed: c.id === card.id, ...(c.reason && { reason: c.reason }), ...(extraOf(c) > least && { mark: String(extraOf(c)) }) })),
    onPick(id) {
      const next = ways.find(c => c.id === id)!;
      if (next.reason) return refuse?.(next.reason);
      // Выбранное остаётся, если новый способ до него достаёт.
      const same = next.aim.kind === card.aim.kind && (pick.targets ?? []).every(t => next.aim.targets?.includes(t));
      select({ card: id, pick: same ? pick : {} });
    } };
}

export function choosing(view: View, hand: BattleHand, read: (key: string) => void, seen?: Parameters<typeof dieOf>[1], refuse?: (why: string) => void): PlayMode | undefined {
  const { card, pick, can, forecast } = hand;
  if (!card) return;
  const { aim } = card, roll = dieOf(hand, seen), ways = wayRow(hand, refuse), title = titleOf(hand.cards, hand.cards.find(c => c.id === card.id) ?? card);
  const selected = [...(pick.targets ?? []), ...forecast?.targets.map(t => t.id) ?? []];
  const names = [...new Set(selected)].map(id => view.tokens.find(t => t.id === id)).filter((t): t is Token => !!t);
  const prompt = byName(aim) ? msg('Кого?') : aim.direction && (aim.fromSelf || pick.point) ? msg('Направление') : msg('Куда?');
  const trouble = forecast?.legal === false ? forecast.reason ?? msg('Сейчас нельзя') : undefined;
  const ask = trouble || (!can ? prompt : undefined), about = names.map(t => t.name).join(', ');
  // Один выбранный и так обведён на карте, числом говорят лишь о нескольких.
  const many = byName(aim) && (aim.max ?? 1) > 1, spared = pick.spare?.length ?? 0;
  const count = spared ? { n: spared, ...(typeof aim.spare === 'number' && { of: aim.spare }), label: msg('Не заденет'), spared: true }
    : many ? { n: pick.targets?.length ?? 0, of: aim.max, label: msg('Цели') }
    : aim.shape && forecast?.targets.length ? { n: forecast.targets.length, label: msg('Цели') } : undefined;
  const choices = hand.cards.filter(c => c.category === 'spell' && c.art === card.art && c.part === card.part &&
    c.source === card.source && c.level && c.level > (card.level ?? 0) && !c.reason);
  const upper = choices.sort((a, b) => a.level! - b.level!)[0];
  const first = card.category === 'spell' && hand.cards.find(c => c.category === card.category && c.art === card.art &&
    c.part === card.part && c.source === card.source && c.level !== card.level && !c.reason);
  const next = upper ?? first;
  return { kind: 'aim', onCancel: hand.drop, aim: {
    title, onTitle: () => read(card.id), 
    // Запас, названный как само умение, второй раз под тем же именем не стоит.
    price: battlePrice((forecast?.costs.length ? forecast.costs : card.costs).filter(p => p.name !== card.name || (p.count ?? 1) > 1)),
    facts: battleFacts(card, trouble ? undefined : forecast).filter(fact => !(many && typeof fact === 'object' && fact.kind === 'target')), ask: ask || null, ...(about && { about }), ...(count && { count }), ...(ways && { choices: [ways] }), ...(roll && { roll }),
    ...(hand.division && { extra:createElement(SharePicker,hand.division) }),
    ...(hand.wall && { extra:createElement(WallPicker,hand.wall) }),
    ...(next && { onUpcast: () => hand.select({ card: next.id, pick }) }),
  }, yes: { art: cardArt(card), label: uiLabels.applyNamed(title), disabled: !can || !!trouble, onTap: () => hand.commit() } };
}
