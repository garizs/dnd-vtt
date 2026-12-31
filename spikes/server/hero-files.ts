/** What the two files of one hero must agree on: his own, saved from the sheet, and the one the GM gives out.
 * The GM's file has no records of the player and keeps the numbers of the moment apart. */
type Numbers = { hp: { current: number; temp: number }; money: object; xp: number; slotsUsed: number[] };
type Saved = { character: Numbers & {
  id: string; name: string; classes: object[]; spells: object[]; inventory: { uid: string; qty: number }[];
}; live?: Numbers };

export function heroNumbers({ character, live }: Saved) {
  const { id, name, classes, spells, inventory } = character, { hp, money, xp, slotsUsed } = live ?? character;
  // The table keeps a hero in rows of its own order.
  return { id, name, classes, spells, hp: { current: hp.current, temp: hp.temp }, money, xp, slotsUsed,
    things: inventory.map(({ uid, qty }) => [uid, qty]) };
}
/** A file is new each time it is saved, the hero in it is the same. */
export function sameHero<T extends { file: string; saved: number }>({ file: _file, saved: _saved, ...hero }: T) { return hero; }
