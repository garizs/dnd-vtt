import { msg } from './i18n.ts';

const names = new Map([
  ['acid', msg('Кислота')], ['bludgeoning', msg('Дробящий')], ['cold', msg('Холод')],
  ['fire', msg('Огонь')], ['force', msg('Силовое поле')], ['lightning', msg('Электричество')],
  ['necrotic', msg('Некротический')], ['piercing', msg('Колющий')], ['poison', msg('Яд')],
  ['psychic', msg('Психический')], ['radiant', msg('Излучение')], ['slashing', msg('Рубящий')],
  ['thunder', msg('Звук')],
]);
export const damageName = (type: string) => names.get(type) ?? type;
