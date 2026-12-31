import { creatureTypeNames } from '@garizs/dnd-core/data/creatureTypes';
import type { Ability, Amount, DamageType, Effect, Hazard, Outcome, Placed, Reach } from '@garizs/dnd-core/mechanic';
import { formatDice } from '@garizs/dnd-core/notation';
import { diceExpr } from '@garizs/dnd-core/plan';

/* A place on the field in words: for the note of the GM and for the hint of a tile. Every number comes from the rule itself. */

export type Touching = 'appear' | 'swept' | 'step' | 'enter' | 'turnStart' | 'turnEnd';
export const touches = ['step', 'enter', 'turnStart', 'turnEnd'] as const;

const hazardsOf = (reach: Reach | undefined): Hazard[] => Object.values(reach ?? {}).filter((v): v is Hazard => typeof v === 'object' && 'outcome' in v);
/** The number written into the place itself. */
export function writtenDc({ inside, near }: Placed): number | undefined {
  for (const { check } of [...hazardsOf(inside), ...hazardsOf(near)]) if (check && 'dc' in check && 'fixed' in check.dc) return check.dc.fixed;
}

const moments: Record<Touching, string> = { appear: 'появление', swept: 'наехала', step: 'каждая клетка', enter: 'первый вход за ход', turnStart: 'начало хода', turnEnd: 'конец хода' };
export const abilityShort: Record<Ability, string> = { str: 'СИЛ', dex: 'ЛОВ', con: 'ТЕЛ', int: 'ИНТ', wis: 'МДР', cha: 'ХАР' };
const by: Record<DamageType, string> = {
  acid: 'кислотой', bludgeoning: 'дробящего урона', cold: 'холодом', fire: 'огнём', force: 'силовым полем', lightning: 'электричеством',
  necrotic: 'некротической энергией', piercing: 'колющего урона', poison: 'ядом', psychic: 'психической энергией', radiant: 'излучением',
  slashing: 'рубящего урона', thunder: 'звуком',
};
const listed = (words: string[]) => words.length < 2 ? words.join('') : words.slice(0, -1).join(', ') + ' и ' + words.at(-1);
const upper = (text: string) => text[0]!.toUpperCase() + text.slice(1);

const saidDice = (dice: Amount) => 'fixed' in dice ? String(dice.fixed) : 'n' in dice ? formatDice(diceExpr(dice)) : 'по правилу';
/** One consequence in words. What the table does not count by itself keeps the words of the rule. */
function saying(e: Effect): string {
  switch (e.kind) {
    case 'damage': return e.parts.map(({ dice, type }) => [saidDice(dice), typeof type === 'string' ? by[type] : ''].join(' ').trim()).join(' и ');
    case 'heal': return [saidDice(e.dice), 'лечения'].join(' ');
    case 'apply': return `«${e.effect.name}»`;
    case 'exhaust': return e.until ? 'истощение, пока держится заклинание' : 'истощение';
    case 'end': return e.what === 'concentration' ? 'концентрация сорвана' : 'решает мастер';
    case 'move': return e.how === 'in' ? 'затягивает внутрь' : e.how === 'out' ? 'выталкивает наружу' : 'fixed' in e.feet && (e.how === 'pull' || e.how === 'push') ? `${e.how === 'pull' ? 'подтягивает' : 'отталкивает'} на ${e.feet.fixed} фт` : 'решает мастер';
    case 'around': return `${e.size} фт вокруг, ${outcomeText(e)}`;
    case 'ask': return e.text;
    default: return 'решает мастер';
  }
}
function outcomeText({ check, outcome, also, held, whole, only }: Hazard): string {
  const say = (key: keyof Outcome) => outcome[key]?.length ? outcome[key].map(saying).join(', ') : '';
  const fail = say('fail'), success = say('success'), half = check && 'half' in check && check.half;
  const save = check?.kind === 'save' ? `спасбросок ${abilityShort[check.ability]}${'fixed' in check.dc ? ', Сл ' + check.dc.fixed : ''}` : check && 'проверка';
  return [whole && 'если внутри целиком', only?.focused && 'если концентрируется', only?.flying && 'если летит', say('always'), save, fail && 'при провале ' + fail, half ? 'при успехе половина' : success && 'при успехе ' + success,
    held && 'уже пойманному без спасброска ' + held.map(saying).join(', '), also && 'и ' + outcomeText(also)].filter(Boolean).join(', ');
}
/** «Каждая клетка и начало хода: 10к10 огнём». */
function reachText(reach: Reach): string[] {
  const alike = new Map<string, { when: string[]; what: string }>();
  for (const at of ['appear', 'swept', ...touches] as const) {
    const hazard = reach[at];
    if (!hazard) continue;
    const what = outcomeText(hazard), found = alike.get(what) ?? { when: [], what };
    found.when.push((hazard.manual ? 'по решению ГМа' : at === 'enter' && hazard.everyEntry ? 'каждый вход' : moments[at]) + (hazard.ownTurn ? ' (только свой)' : ''));
    alike.set(what, found);
  }
  const slow = reach.while?.flatMap(mod => 'stat' in mod && mod.stat === 'speed' && mod.times !== undefined ? 'скорость × ' + String(mod.times).replace('.', ',') : []) ?? [];
  return [...[...alike.values()].map(({ when, what }) => listed(when) + ': ' + what), ...slow,
    ...(reach.price ? [`фут пути стоит ${reach.price}`] : reach.terrain ? ['трудная местность'] : []), ...(reach.sight ? [reach.sight === 'dim' ? 'слабо заслоняет' : 'сильно заслоняет'] : []),
    ...(reach.light ? [{ bright: 'яркий свет', dim: 'тусклый свет', dark: 'темнота' }[reach.light]] : [])];
}
/** All a place does, in one line. budget: the damage it still has to deal before it goes. */
export function placeText({ inside, near, blocks, stops, charges, drift, lockBonus }: Placed, budget?: number): string | undefined {
  const parts = [...(lockBonus ? [`Сл замков +${lockBonus}`] : []), ...(inside ? reachText(inside) : []), ...(near ? reachText(near).map(text => `в ${near.feet} футах вокруг, ${text}`) : []),
    ...(drift ? [`в начале хода заклинателя отходит от него на ${drift.feet} фт`] : []), ...(blocks?.includes('move') ? [stops?.type ? 'не войти: ' + stops.type.map(type => creatureTypeNames[type]).join(', ') : stops?.notType ? 'не войти никому, кроме: ' + stops.notType.map(type => creatureTypeNames[type]).join(', ') : 'не пройти'] : []), ...(charges ? [charges > 1 ? `сработает ещё ${charges} раза` : 'сработает один раз'] : []), ...(budget !== undefined ? [`исчезнет, нанеся ещё ${budget} урона`] : [])];
  return parts.length ? parts.map(upper).join('. ') : undefined;
}
