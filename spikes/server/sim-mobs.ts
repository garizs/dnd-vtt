/** Двенадцать своих мобов мастера из плана симуляции. Собираются руками в «Моих мобах», в бой идут они сами, а не их книжные основы.
 * Числа из run/plans/веха-5-симуляция.md, раздел «Двадцать персонажей мастера». Опасность считает конструктор.
 * Прибавку характеристики к урону даёт заготовка действия: 1к8 сабли при Силе 16 на карточке 1к8 + 3. */
import type { OwnMob } from './prep-hand.ts';

/** Атаман засады: сабля дважды и нож, подсечка бонусным действием. */
export const pocked: OwnMob = { name: 'Рябой', ac: 15, hp: 52, scores: { str: 16, dex: 14, con: 14, wis: 11 }, saves: ['str', 'con'], note: 'Держится у дороги, отступает к вышке', acts: [
  { kit: 'strike', name: 'Сабля', damage: [[1, 8, 'slashing']], times: 2 },
  { kit: 'dagger', name: 'Нож', check: { mode: 'ranged' }, aim: { reach: 20, long: 60 }, damage: [[1, 4, 'piercing']], times: 1 },
  { kit: 'strike', name: 'Подсечка', price: 'bonus', check: { kind: 'save', versus: 'str' }, damage: [], status: { id: 'prone' } },
] };
/** Волк, чей укус ещё и жжёт солью. */
export const saltHound: OwnMob = { name: 'Соляной пёс', from: 'wolf', acts: [{ name: 'Укус', more: [1, 4, 'necrotic'] }] };
/** Стрелок на вышке: далеко и редко, но слепит. */
export const towerShot: OwnMob = { name: 'Стрелок', ac: 14, hp: 27, scores: { dex: 16 }, skills: ['stealth'], acts: [
  { kit: 'shot', name: 'Длинный лук', aim: { reach: 80, long: 320 }, damage: [[1, 8, 'piercing']] },
  { kit: 'shot', name: 'Соляной заряд', limit: { day: 2 }, aim: { reach: 80, long: 320 }, damage: [[1, 8, 'piercing']], status: { id: 'blinded', resist: '', term: 'turn' } },
] };
/** Страж горы: большой, с защитами, лучом, который возвращается не сразу, и легендарными действиями. */
export const golem: OwnMob = { name: 'Соляной голем', ac: 16, hp: 105, size: 'large', type: 'construct', scores: { str: 20, con: 18 }, guards: { poison: 'immune', thunder: 'weak' }, sturdy: ['poisoned', 'frightened'],
  traits: { nonmagical: true, legendary: 2 }, acts: [
    { kit: 'strike', name: 'Удар', damage: [[2, 8, 'bludgeoning']], times: 2 },
    { kit: 'breath', name: 'Луч', limit: { recharge: 5 }, aim: { shape: 'line', size: 60 }, check: { kind: 'save', versus: 'dex' }, damage: [[4, 8, 'radiant']] },
    { kit: 'burst', name: 'Шаг', limit: 'none', price: 'legendary', worth: 1, aim: { shape: 'self' } },
    { kit: 'burst', name: 'Обвал', limit: 'none', price: 'legendary', worth: 2, aim: { shape: 'cube', reach: 30, size: 15 }, check: { kind: 'save', versus: 'dex' }, damage: [[2, 6, 'bludgeoning']] },
  ] };
/** Заклинательница от Мудрости: ячейки, концентрация, ответ на чужое заклинание и ступень истощения раз в день. */
export const witch: OwnMob = { name: 'Соляная ведьма', ac: 13, hp: 58, type: 'fey', scores: { wis: 16, con: 14 }, traits: { antimagic: true }, caster: 'wis', slots: { 1: 4, 2: 3, 3: 2 },
  spells: [{ id: 'guiding-bolt' }, { id: 'hold-person' }, { id: 'invisibility' }, { id: 'counterspell' }],
  acts: [{ kit: 'curse', name: 'Жажда', limit: { day: 1 }, check: { kind: 'save', versus: 'con' }, damage: [], status: { id: 'exhaustion' } }] };
/** Тролль, который лечится быстрее книжного и боится холода. */
export const saltTroll: OwnMob = { name: 'Тролль-солевар', from: 'troll', traits: { regeneration: 15 }, guards: { cold: 'weak' } };
/** Медуза под своим именем: взгляд книги остаётся у копии. Портрет даёт сцена подготовки. */
export const saltMaid: OwnMob = { name: 'Соляная дева', from: 'medusa', hp: 136 };
/** Крошечный рой: летает, режет без броска и трижды в день. */
export const swarm: OwnMob = { name: 'Кристальный рой', ac: 14, hp: 10, size: 'tiny', speeds: { fly: 40 }, senses: { blindsight: 30 }, acts: [
  { kit: 'strike', name: 'Порез', price: 'free', limit: { day: 3 }, check: { kind: 'auto' }, damage: [[1, 4, 'slashing']] },
] };
/** Толпа: пыль конусом, раз в день, травит до конца хода. */
export const saltCultist: OwnMob = { name: 'Солепоклонник', from: 'cultist', acts: [
  { kit: 'breath', name: 'Соляная пыль', limit: { day: 1 }, aim: { shape: 'cone', size: 15 }, check: { kind: 'save', versus: 'con' }, damage: [], status: { id: 'poisoned', term: 'turn' } },
] };
/** Аболет, у которого к легендарным действиям книги добавлено своё. */
export const saltLord: OwnMob = { name: 'Хозяин Соли', from: 'aboleth', hp: 180, acts: [
  { kit: 'burst', name: 'Соляной столп', limit: 'none', price: 'legendary', worth: 2, aim: { shape: 'cylinder', reach: 60, size: 10 }, check: { kind: 'save', versus: 'dex' }, damage: [[3, 6, 'necrotic']] },
] };
/** Староста: нейтральна, пока мастер не решит иначе. */
export const veda: OwnMob = { name: 'Веда', from: 'commoner', note: 'Служит Хозяину', acts: [
  { kit: 'curse', name: 'Проклятие', limit: { day: 2 }, check: { kind: 'save', versus: 'wis' }, status: { id: 'frightened', term: 'save' } },
] };
/** Проводник дерётся за группу, водит его мастер. */
export const talk: OwnMob = { name: 'Тальк', from: 'scout', note: 'Знает короткую дорогу к соляному ходу' };
export const twelve: readonly OwnMob[] = [pocked, saltHound, towerShot, golem, witch, saltTroll, saltMaid, swarm, saltCultist, saltLord, veda, talk];
