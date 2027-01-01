import { resultSigns } from '@garizs/dnd-core/influence';
import type { Carry, Ability, Amount, Effect, Mechanic, Placed } from '@garizs/dnd-core/mechanic';
import { exhaustion } from '@garizs/dnd-core/data/states';
import { formatDice, saveWord } from '@garizs/dnd-core/notation';
import { diceExpr } from '@garizs/dnd-core/plan';
import { fileForArt } from '@garizs/dnd-ui/drawings';
import type { EffectPart, Fact } from '@garizs/dnd-ui/model';
import type { MarkView } from '@garizs/dnd-ui/table/model';
import { feetPerCell } from '../../../shared/src/table/distance.ts';
import type { StudyAct } from '../../../shared/src/table/field.ts';
import type { Area, SpellNumbers } from '../../../shared/src/table/protocol.ts';
import { msg } from './i18n.ts';

/* An act of a creature as a line of its card, from the record of Core: the drawing, the dice, the numbers. The same
 * for the panel of the GM and for the player who studies the enemy. Nothing here says what is left of it or what it costs. */

type RowSource = Pick<StudyAct, 'id' | 'art' | 'target' | 'check' | 'outcome' | 'spell' | 'lasts'>;
/** How it is aimed, in feet. */
type Sight = { kind: 'creature'; reach: number; long?: number; spots?: Carry; points?: true } | { kind: 'area'; shape: Area['kind']; size: number; width?: number; variable?: true; terrain?: { change: number }; reach: number }
  | { kind: 'cell'; reach: number } | { kind: 'self' };

/** What happens to whoever it has caught. */
type Then = { facts?: Fact; status: MarkView };

export const abilityNames: Record<Ability, string> = { str: msg('СИЛ'), dex: msg('ЛОВ'), con: msg('ТЕЛ'), int: msg('ИНТ'), wis: msg('МДР'), cha: msg('ХАР') };
export const shapeNames: Record<Area['kind'], string> = {
  cone: msg('Конус'), cube: msg('Куб'), sphere: msg('Сфера'), cylinder: msg('Цилиндр'), line: msg('Линия'),
};
const isShape = (shape: unknown): shape is Area['kind'] => typeof shape === 'string' && Object.hasOwn(shapeNames, shape);
export const areaText = (kind: Area['kind'], size: number) => msg`${shapeNames[kind]} ${size} фт`;

/** How it is aimed. undefined: the map has no sight of this kind. */
export function sightOf({ target }: Pick<Mechanic, 'target'>): Exclude<Sight, { kind: 'cell' }> | undefined {
  switch (target.kind) {
    case 'self': return { kind: 'self' };
    case 'creature': return { kind: 'creature', reach: target.reach, ...(target.long && { long: target.long }), ...(target.spots && { spots: target.spots }), ...(target.points && { points: true as const }) };
    case 'area': return isShape(target.shape) ? { kind: 'area', shape: target.shape, size: target.size,
      ...(target.variable && { variable: true }), ...(target.terrain && { terrain: target.terrain }),
      ...(target.shape === 'line' && { width: target.width ?? feetPerCell }), reach: target.reach } : undefined;
    default: return;
  }
}

const textOf = (dice: Amount) => 'fixed' in dice ? String(dice.fixed) : 'n' in dice ? formatDice(diceExpr(dice)) : undefined;
/** What the act does when it works. The rest of the outcome belongs to those who were lucky. */
const mainOf = ({ check, outcome }: Pick<RowSource, 'check' | 'outcome'>): readonly Effect[] =>
  (check?.kind === 'attack' ? outcome.hit : check?.kind === 'save' ? outcome.fail : outcome.always) ?? [];

export const partsOf = (effects: readonly Effect[]): EffectPart[] => effects.flatMap((effect): EffectPart[] => {
  if (effect.kind === 'share' && 'fixed' in effect.pool) return [{ kind: effect.give, formula: String(effect.pool.fixed) }];
  if (effect.kind === 'heal' || effect.kind === 'temp') {
    const formula = effect.kind === 'heal' && ('of' in effect.dice && effect.dice.of === 'hpMax' && effect.dice.who === 'target' && !effect.dice.plus && (effect.dice.times ?? 1) === 1) ? msg('все хиты') : textOf(effect.dice);
    return formula && !effect.to ? [{ kind: effect.kind, formula }] : [];
  }
  return effect.kind !== 'damage' || effect.to ? [] : effect.parts.flatMap(({ dice, type }) => {
    const formula = textOf(dice);
    return formula ? [{ kind: 'damage', formula, ...(typeof type === 'string' && { type }) }] : [];
  });
});
/** «If the target is Large or smaller» is shown like everything else: whom it concerns the blow itself decides. */
const opened = (effects: readonly Effect[]): readonly Effect[] => effects.flatMap(e => e.kind === 'if' ? opened(e.then) : [e]);
function statusOf(list: readonly Effect[]): MarkView | undefined {
  const effects = opened(list), effect = effects.find(e => e.kind === 'exhaust' || (e.kind === 'apply' && !e.to && !e.effect.hide));
  if (effect?.kind === 'exhaust') return { art: exhaustion(1).art, name: msg`Истощение +${effect.levels}` };
  return effect?.kind === 'apply' ? { art: effect.effect.art, name: effect.effect.name } : undefined;
}
function saveOf(check: Mechanic['check']): Fact | undefined {
  return check?.kind === 'save' && 'fixed' in check.dc ? { kind: 'save', ability: saveWord(check, a => abilityNames[a]), dc: check.dc.fixed } : undefined;
}
/** What follows the blow besides its damage. */
function thenOf(effects: readonly Effect[]): Then | undefined {
  const own = statusOf(effects), second = opened(effects).find(e => e.kind === 'check');
  if (own || second?.kind !== 'check') return own && { status: own };
  const fail = second.outcome.fail ?? [], [part] = partsOf(fail);
  const status = statusOf(fail) ?? (part?.type ? { art: 'damage:' + part.type, name: part.formula } : undefined);
  return status && { facts: saveOf(second.check), status };
}

export const drawn = (...arts: (string | false | undefined)[]) => arts.find(art => !!art && !!fileForArt(art)) || 'feature:base:use-object';
/** The record names no drawing, but the registry goes by the same names: a spell, a weapon, a beast's blow, a breath. */
function artOf({ id, art, spell, target, check }: RowSource, type?: string, face?: string): string {
  const name = id.split(':')[0]!, shape = target.kind === 'area' && target.from === 'self' && target.shape;
  return drawn(art, name === 'base' && 'feature:' + id, spell && 'spell:' + name, 'item:' + name, 'item:' + name.split('-').reverse().join('-'),
    'beastact:' + name, 'beastact:' + name.replace(/s$/, ''), shape && `feature:trait:breath-weapon/${type}/${shape}`, type && 'damage:' + type,
    check?.kind === 'attack' && (check.mode === 'ranged' ? 'item:shortbow' : 'item:longsword'), face);
}

function rangeOf(aim: Sight | undefined): (Fact | false)[] {
  // XGE RU, с. 163. Для точек внутри готовой области ноль отсчитывается от каждой её клетки.
  if (aim?.kind === 'creature' && aim.points && aim.reach === 0) return [];
  if (aim?.kind === 'creature') return [{ kind: 'range', text: aim.long ? msg`${aim.reach}/${aim.long} фт` : msg`${aim.reach} фт` }];
  if (aim?.kind === 'cell') return [{ kind: 'range', text: msg`${aim.reach} фт` }];
  if (aim?.kind !== 'area') return [];
  return [{ kind: 'area', text: areaText(aim.shape, aim.size) }, aim.reach > 0 && { kind: 'range', text: msg`${aim.reach} фт` }];
}

/** What hurts there: the blow at once, or whatever happens to those inside. Once, however many occasions there are. */
const blowOf = ({ orders = [], inside = {}, near }: Placed) =>
  // «Терновая стена», PHB RU, с. 283: появление колет, вход потом режет. При наложении важно первое.
  orders[0] ?? inside.appear ?? inside.step ?? inside.enter ?? inside.turnStart ?? inside.turnEnd ?? near?.enter ?? near?.turnStart ?? near?.turnEnd;
export function harmOf(what: Placed): readonly Effect[] {
  const { hit, fail, always } = blowOf(what)?.outcome ?? {};
  return hit ?? fail ?? always ?? [];
}

/** For the GM alone: the shapes of a shapechanger that have this act. */
export const formNote = (forms: readonly string[]): Fact => ({ kind: 'note', text: msg`Облик: ${forms.join(', ').toLowerCase()}` });

/** act: with the slot in it already. face: the creature's own drawing, when nothing else fits. magic: the numbers of whoever casts,
 * for a record that has none of its own. */
export function mechanicRow(act: RowSource, face?: string, magic?: SpellNumbers): {
  art: string; effects: EffectPart[]; /** The rest of what it does. */ status?: MarkView; then?: Then;
  facts: (Fact | false | undefined)[]; /** Its concentration. */ held?: Fact; main: readonly Effect[];
} {
  // Данные старого формата здесь нужны для карточки справочника и редактора.
  const { lasts } = act, raw = act.outcome.always ?? [];
  const place = act.spell && raw.find(e => e.kind === 'place');
  const burst = raw.find(e => e.kind === 'around' && e.who === 'called');
  const blow = burst?.kind === 'around' ? burst : act;
  const check = place ? blowOf(place.what)?.check : blow.check;
  const save = saveOf(check) ?? (check?.kind === 'save' && magic?.dc
    ? { kind: 'save' as const, ability: saveWord(check, a => abilityNames[a]), dc: magic.dc } : undefined);
  const main = place ? harmOf(place.what) : mainOf(blow), effects = partsOf(main), attack = check?.kind === 'attack';
  const status = attack || place ? undefined : statusOf(main), then = attack ? thenOf(main) : undefined;
  return {
    art: artOf(act, effects[0]?.type ?? undefined, face), effects, main, ...(status && { status }), ...(then && { then }),
    facts: [attack && 'fixed' in check.bonus && { kind: 'attack', bonus: check.bonus.fixed }, save,
      save && check?.kind === 'save' && check.half && effects.length > 0 && { kind: 'note', text: msg('½ при успехе') },
      // Бафф говорит, что он даёт, теми же знаками, что у игрока. Состояние уже названо в status.
      ...(effects.length ? [] : resultSigns(blow, act.target.kind === 'self').filter(sign => sign.kind !== 'state' || sign.off).slice(0, 4).map((sign): Fact => ({ kind: 'sign', sign }))), ...rangeOf(sightOf(act))],
    ...(lasts?.some(until => 'concentration' in until) && { held: { kind: 'concentration', text: msg('Концентрация') } }),
  };
}
