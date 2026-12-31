import { hitsOf, saveBonus } from '@garizs/dnd-core/creature';
import { buildMob, creatureTypes, editBody, hitDiceOf, type BodyEdit } from '@garizs/dnd-core/mob';
import { damageTypes, type DamageType } from '@garizs/dnd-core/items';
import type { Skill } from '@garizs/dnd-core/mechanic';
import { giftNumber, gifts, guardFrom, hasGift, numberIds, numberOf, setGift, setGiftNumber, setGuard, setLanguages, setNumber, setSkill, setSturdy, skillIds, sturdyIds, sturdyTo, type GiftId, type OwnNumber, type Sturdy } from '@garizs/dnd-core/mobTraits';
import { damageName } from '@garizs/dnd-core/damageTypes';
import { skills } from '@garizs/dnd-core/data/skills';
import { states } from '@garizs/dnd-core/data/states';
import { formatDice } from '@garizs/dnd-core/notation';
import { diceExpr } from '@garizs/dnd-core/plan';
import { BodyEditor, type BodyChange, type BodyView, type NumberView } from '@garizs/dnd-ui/table/MobBuilder';
import type { SignId } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useMemo, useRef, useState } from 'react';
import { sizeNames, typeArt } from '@vtt/shared/table/bestiary.ts';
import { healthLimit } from '@vtt/shared/table/health.ts';
import type { OwnMobItem } from '@vtt/shared/table/library.ts';
import { colors } from '@vtt/shared/table/protocol.ts';
import { catalog } from '../table/catalog.ts';
import { msg } from '../table/i18n.ts';
import { abilityNames } from '../table/mechanic-row.ts';
import { abilities, senseNames, speedNames } from './book-card.ts';
import { types } from './book-list.ts';
import { photoOf, pictureOf, swatches, usePhotos } from './portrait.ts';

/* The body of the GM's own mob: the left place of the editor. Every number is counted by Core, here they are only shown and passed on. */

export type MobEdit = (change: (mob: OwnMobItem) => OwnMobItem, key?: string) => void;
type Faces = { art: string; name: string }[];
const nameMax = 32, noteMax = 400;
const sizes = (Object.keys(sizeNames) as (keyof typeof sizeNames)[]).map(id => ({ id, name: sizeNames[id], short: sizeNames[id].charAt(0) }));
const kinds = types.filter(({ id }) => creatureTypes.some(type => type === id)).map(({ id, name }) => ({ id, name }));
const keys = <K extends string>(value: Readonly<Record<K, unknown>>) => Object.keys(value) as K[];

const signs: Record<GiftId, SignId> = { pack: 'paw', antimagic: 'sparkles', nonmagical: 'shield', magical: 'swords', regeneration: 'refresh', legendary: 'crown', resist: 'star' };
const numbers: Partial<Record<OwnNumber, string>> = { mastery: msg('Бонус мастерства'), passive: msg('Пассивная Внимательность'), initiative: msg('Инициатива') };
const numberName = (id: OwnNumber) => numbers[id] ?? msg`Спасбросок ${abilityNames[id.slice('saves.'.length) as keyof typeof abilityNames]}`;

const skillNames = [...skillIds].sort((a, b) => skills[a].name.localeCompare(skills[b].name, 'ru'));

export const cleanName = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, nameMax).trim();
/** Trained or not, and the number by the rules if the GM has set another one. */
function savedBy(recipe: OwnMobItem['recipe'], id: (typeof abilities)[number]) {
  const kept = recipe.saves[id], { rule } = numberOf(recipe, `saves.${id}`);
  return rule === undefined ? { trained: kept !== undefined } : { trained: typeof kept === 'object' && !!kept.was, saveRule: rule };
}
export function bodyOf({ id, name, color, art, image, note, recipe }: OwnMobItem, typed = name): BodyView {
  const record = buildMob(recipe, { id, name }), dice = hitDiceOf(recipe), drawing = art ?? typeArt(recipe.type);
  const feet = (value: number | undefined) => value === undefined ? null : { value, min: 0, max: 999, by: 5 };
  const number = (key: OwnNumber): NumberView => ({ ...numberOf(recipe, key), min: -999, max: 999 });
  return {
    face: { id, name: typed, color, ...(drawing && { art: drawing }), ...(image && { image }) }, note, type: recipe.type, types: kinds, size: recipe.size, sizes,
    ac: { value: recipe.ac, min: 0, max: 999 }, dice: { value: recipe.dice, min: 0, max: 999 },
    // A number printed in the book is not the GM's own, though the dice give another one.
    hp: { value: hitsOf(record), min: 1, max: healthLimit, ...((!recipe.hp || recipe.hp.own) && { rule: hitsOf({ hp: { dice } }) }) }, hpText: formatDice(diceExpr(dice)),
    speeds: [{ id: 'walk', name: msg('Ходьба'), number: feet(recipe.speeds.walk ?? 0) }, ...keys(speedNames).map(id => ({ id, name: speedNames[id], number: feet(recipe.speeds[id]) }))],
    senses: keys(senseNames).map(id => ({ id, name: senseNames[id], number: feet(recipe.senses[id]) })),
    scores: abilities.map(id => ({ id, name: abilityNames[id], score: { value: recipe.scores[id], min: 0, max: 99 }, save: saveBonus(record, id), ...savedBy(recipe, id) })),
    skills: skillNames.map(id => ({ id, name: skills[id].name, number: recipe.skills[id] ? number(`skills.${id}`) : null, twice: recipe.skills[id] === 2 })),
    numbers: numberIds.map(id => ({ id, name: numberName(id), number: number(id), ...(id.startsWith('saves.') && numberOf(recipe, id).rule === undefined && { quiet: true }), ...(id === 'passive' && { plain: true }) })),
    guards: damageTypes.map(id => ({ id, name: damageName(id), how: guardFrom(recipe, id) })),
    sturdy: sturdyIds.map(id => ({ id, name: id === 'exhaustion' ? msg('Истощение') : states[id].name, art: 'condition:' + id, on: sturdyTo(recipe, id) })),
    traits: gifts.map(({ id, name, about }) => {
      const counted = giftNumber(recipe, id);
      return { id, name, about, sign: signs[id], on: hasGift(recipe, id), ...(counted && { number: { min: 1, ...counted, ...(id === 'regeneration' && { by: 5 }) } }) };
    }),
    languages: recipe.languages ?? '',
  };
}
/** One change of the body. The picture is read apart: a file takes time. */
export function applied(mob: OwnMobItem, change: BodyChange): OwnMobItem {
  switch (change.set) {
    case 'name': return { ...mob, name: cleanName(change.value) || mob.name };
    case 'note': return { ...mob, note: change.value.slice(0, noteMax) };
    case 'color': return { ...mob, color: colors.find(color => color === change.value) ?? mob.color };
    case 'art': return { ...mob, art: change.value, image: null };
    case 'image': return change.file ? mob : { ...mob, image: null };
    case 'ac': case 'dice': return change.value === null ? mob : { ...mob, recipe: editBody(mob.recipe, { set: change.set, value: change.value }) };
    case 'hp': case 'speed': case 'sense': case 'size': case 'type': case 'score': case 'trained': return { ...mob, recipe: editBody(mob.recipe, change as BodyEdit) };
    case 'guard': return { ...mob, recipe: setGuard(mob.recipe, change.id as DamageType, change.how) };
    case 'sturdy': return { ...mob, recipe: setSturdy(mob.recipe, change.id as Sturdy, change.on) };
    case 'trait': return { ...mob, recipe: setGift(mob.recipe, change.id as GiftId, change.on) };
    case 'traitNumber': return change.value === null ? mob : { ...mob, recipe: setGiftNumber(mob.recipe, change.id as GiftId, change.value) };
    case 'skill': return { ...mob, recipe: setSkill(mob.recipe, change.id as Skill, change.level) };
    case 'number': return { ...mob, recipe: setNumber(mob.recipe, change.id as OwnNumber, change.value) };
    case 'languages': return { ...mob, recipe: setLanguages(mob.recipe, change.value) };
    // The picture itself is in the library, see below.
    case 'photo': return mob;
  }
}

/** Every drawing of the bestiary once, by the name of the first creature that wears it. */
let faces: Faces | undefined;
function useFaces(): Faces {
  const [list, setList] = useState(faces);
  useEffect(() => {
    if (list) return;
    let live = true;
    catalog.list('').then(rows => {
      const known = new Map<string, string>();
      for (const { art, name } of rows) if (art && !known.has(art)) known.set(art, name);
      faces = [...known].map(([art, name]) => ({ art, name }));
      if (live) setList(faces);
      // Without them there is still a file of one's own.
    }, () => {});
    return () => { live = false; };
  }, []);
  return list ?? [];
}

export function MobBody({ mob, onEdit, fresh }: { mob: OwnMobItem; onEdit: MobEdit; fresh: boolean }) {
  const [typed, type] = useState(mob.name), [error, setError] = useState(''), faces = useFaces(), photos = usePhotos();
  // Several spaces, or one at the end of a word, are not the languages yet.
  const [tongues, speak] = useState(mob.recipe.languages ?? ''), latest = useRef(0);
  useEffect(() => { speak(now => now.trim() === (mob.recipe.languages ?? '').trim() ? now : mob.recipe.languages ?? ''); }, [mob.recipe.languages]);
  // The field keeps what is typed, an empty one too. Taken back or changed elsewhere, it shows the mob again.
  useEffect(() => { type(now => cleanName(now) === mob.name ? now : mob.name); }, [mob.name]);
  const body = useMemo(() => ({ ...bodyOf(mob, typed), languages: tongues, photos }), [mob, typed, tongues, photos]);
  /** Of two pictures chosen one after another the last one stays, whichever has been read sooner. */
  function picture(read: Promise<string>, failed: string) {
    const mine = latest.current;
    read.then(image => { if (mine === latest.current) onEdit(mob => ({ ...mob, image })); }, () => { if (mine === latest.current) setError(failed); });
  }
  function change(change: BodyChange) {
    setError('');
    if (change.set === 'image' || change.set === 'art' || change.set === 'photo') latest.current++;
    if (change.set === 'image' && change.file) return picture(pictureOf(change.file), msg('Не удалось открыть рисунок. Подойдёт PNG, JPEG или WebP до 20 МБ.'));
    if (change.set === 'photo') return picture(photoOf(change.value), msg('Не удалось взять портрет из библиотеки. Попробуйте ещё раз.'));
    if (change.set === 'languages') speak(change.value.slice(0, noteMax));
    if (change.set === 'name') type(change.value.slice(0, nameMax));
    onEdit(mob => applied(mob, change), change.set === 'name' || change.set === 'note' || change.set === 'languages' ? change.set : undefined);
  }
  return <div className="prep-mob-body" data-part="body" onBlur={() => type(now => cleanName(now) ? now : mob.name)}>
    {error && <p className="prep-alert" role="alert">{error}</p>}
    {!cleanName(typed) && <p className="prep-empty-name" role="status">{msg`Имя пустое: пока останется «${mob.name}».`}</p>}
    <BodyEditor body={body} colors={swatches} faces={faces} autoFocus={fresh} onChange={change} />
  </div>;
}
